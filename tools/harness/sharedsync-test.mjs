// ─── تستِ همگام‌سازیِ دفترِ مشترک ─────────────────────────────────────────
//
// این تست، transport را شبیه‌سازی می‌کند (یک «درایوِ» ساده در حافظه) و دو
// دستگاهِ مستقل را در برابر هم می‌گذارد. الگوریتمِ اصلی همان
// `js/sharedsync-core.js` است که خودِ برنامه هم از آن استفاده می‌کند ⇒
// یک پیاده‌سازی، یک حقیقت.
//
// هدف‌ها:
//   • چرخهٔ کامل: ساخت ← نوشتن ← خواندن ← ادغام ← نشاندن روی state
//   • polling: تغییرِ دستگاهِ دوم در چرخهٔ بعدیِ دستگاهِ اول دیده می‌شود
//   • قطعِ شبکه: خطا ⇒ چیزی از دست نمی‌رود و چرخهٔ بعدی جبران می‌کند
//   • تعارض: مقدارِ بازنده در alt می‌ماند و گزارش می‌شود
//   • tombstone: حذف از یک دستگاه به دستگاهِ دیگر می‌رسد
//   • رمزنگاری: فایلِ مشترک بدونِ رمزِ مشترک خوانده نمی‌شود
//   · دادهٔ شخصی هرگز به فایلِ مشترک نمی‌رود
//
// اجرا:  cd tools/harness && node sharedsync-test.mjs
import { reporter } from './boot-app.mjs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const M = await import(pathToFileURL(path.join(REPO, 'js/sharedmodel.js')).href);
const V = await import(pathToFileURL(path.join(REPO, 'js/sharedvault.js')).href);
const CORE = await import(pathToFileURL(path.join(REPO, 'js/sharedsync-core.js')).href);

const R = reporter();
const { check } = R;

// ── شبیه‌سازِ «درایو» ────────────────────────────────────────────────────
// هر «دفتر» یک فضای جداست (هر کاربر درایوِ خودش را دارد).
function makeDrive() {
  const files = new Map(); // id → {content}
  let nextId = 1;
  return {
    files,
    transport(visibleIds) {
      return {
        async find() {
          for (const id of visibleIds) if (files.has(id)) return id;
          return null;
        },
        async read(id) {
          const f = files.get(id);
          if (!f) throw new Error('404');
          return JSON.parse(f.content);
        },
        async write(id, content) {
          const json = typeof content === 'string' ? content : JSON.stringify(content);
          if (id && files.has(id)) {
            files.set(id, { content: json });
            return { fileId: id };
          }
          const nid = 'file-' + nextId++;
          files.set(nid, { content: json });
          visibleIds.push(nid);
          return { fileId: nid };
        },
      };
    },
  };
}

// حالتِ برنامهٔ ساده
function baseState(over = {}) {
  return Object.assign({
    accounts: [],
    transactions: [],
    investments: [],
    debts: [],
    installments: [],
    budgets: {},
    rates: {},
    baseCurrency: 'تومان',
    calendar: 'jalali',
    bookId: 'b1',
    members: [],
    familyNotices: [],
    updatedAt: 1000,
  }, over);
}
const mkTx = (over = {}) => Object.assign({
  id: 't1', amount: 1000, accountId: 'a1', note: '', dateISO: '2026-01-01',
  time: '10:00', type: 'out', cat: 'need', shared: true, split: [],
  payerId: '', forId: '', sub: '', tags: [], reflect: '', month: '1404/10', updatedAt: 1000,
}, over);

// ── یک «دستگاه» ─────────────────────────────────────────────────────────
function makeDevice(id) {
  const dev = {
    id,
    state: baseState(),
    book: M.emptyBook(),
    envelope: null,
    writerId: 'w_' + id,
    isOwner: true, // نقشِ سازنده (در تستِ سیاست عوضش می‌کنیم)
    vault: new V.SharedVault(), // هر دستگاه گاوصندوقِ مستقلِ خودش را دارد
  };

  dev.create = async function (passphrase) {
    dev.envelope = await dev.vault.create(passphrase);
    dev.book = M.emptyBook();
  };

  // طرفِ دوم «پذیرش» می‌کند: پاکتِ دوردست را با رمزِ مشترک باز می‌کند و
  // همان کلیدِ داده را می‌گیرد ⇒ هر دو یک کلید دارند و همدیگر را می‌خوانند.
  dev.adopt = async function (remoteEnvelope, passphrase) {
    let book2 = null;
    try {
      book2 = await dev.vault.unlock(remoteEnvelope, passphrase);
    } catch (e) {
      return { ok: false, reason: String((e && e.message) || e) };
    }
    dev.envelope = remoteEnvelope;
    dev.book = book2 && book2.records ? book2 : M.emptyBook();
    if (!dev.book.records) dev.book.records = {};
    if (!dev.book.base) dev.book.base = {};
    // رکوردها باید قبل از ادغام روی state بنشینند وگرنه «حذفِ محلی» فهمیده می‌شوند
    M.applyShared(dev.state, dev.book.records);
    return { ok: true };
  };

  dev.sync = async function (transport) {
    const out = await CORE.syncBook({
      book: dev.book,
      state: dev.state,
      transport: transport || null,
      writerId: dev.writerId,
      now: Date.now(),
      fileId: dev.fileId || '',
      isOwner: !!dev.isOwner,
      decrypt: async (env) => {
        const dk = dev.vault.peekKey ? dev.vault.peekKey() : dev.vault.dk;
        return JSON.parse(await dev.vault.decryptWithKey(dk, env));
      },
      seal: async (payload) => {
        dev.envelope = await dev.vault.seal(payload);
        return dev.envelope;
      },
    });
    dev.fileId = out.fileId;
    return out;
  };
  return dev;
}

// ─────────────────────────────────────────────────────────────────────────
// ۱) گاوصندوق: رمزِ اشتباه ⇒ خطا
// ─────────────────────────────────────────────────────────────────────────
{
  const env = await V.createVault('رمز-درست');
  check('پاکت ساخته شد', !!(env && env.wraps && env.data));
  const ok = await V.tryUnlock(env, 'رمز-درست');
  check('با رمزِ درست باز می‌شود', ok.ok);
  const bad = await V.tryUnlock(env, 'رمز-غلط');
  check('با رمزِ غلط باز نمی‌شود', !bad.ok);
  check('دلیلش «رمزِ اشتباه» است', bad.reason === 'wrong-pass', bad.reason);
  check('پاکت سالم شناسایی می‌شود', V.inspectEnvelope(env).ok);
  check('پاکتِ خراب شناسایی می‌شود', !V.inspectEnvelope({ wraps: [] }).ok);
  check('پاکتِ با kindِ نادرست رد می‌شود', !V.inspectEnvelope({ kind: 'x', wraps: [{}], data: {} }).ok);
}

// ─────────────────────────────────────────────────────────────────────────
// ۲) محتوای فایلِ مشترک رمز شده است (نه متنِ ساده)
// ─────────────────────────────────────────────────────────────────────────
{
  const dev = makeDevice('A');
  dev.state = baseState({
    accounts: [{ id: 'a1', name: 'مشترک', currency: 'تومان', scope: 'shared', initial: 0 }],
    transactions: [mkTx({ id: 't1', amount: 500, note: 'خروجیِ محرمانه' })],
  });
  await dev.create('pass-1');
  const drive = makeDrive();
  const ids = [];
  await dev.sync(drive.transport(ids));
  const raw = drive.files.get(ids[0]).content;
  check('فایلِ مشترک متنِ خام نیست', !raw.includes('خروجیِ محرمانه'));
  check('فایلِ مشترک JSONِ پاکت است', raw.includes('"wraps"'));
  check('و کلیدِ داده در آن نیست', !raw.includes('"dk"'));
}

// ─────────────────────────────────────────────────────────────────────────
// ۳) چرخهٔ کاملِ دو دستگاه
// ─────────────────────────────────────────────────────────────────────────
{
  const drive = makeDrive();
  const idsA = [];
  const idsB = [];

  const A = makeDevice('A');
  A.state = baseState({
    accounts: [{ id: 'a1', name: 'حساب مشترک', currency: 'تومان', scope: 'shared', initial: 0 }],
    transactions: [mkTx({ id: 't1', amount: 500, split: [{ id: 'm1', w: 1, fixed: 0 }] })],
    members: [{ id: 'm1', name: 'بابا', weight: 1, createdAt: 1 }],
  });
  await A.create('shared-pass');
  const tA = drive.transport(idsA);
  const r1 = await A.sync(tA);
  check('الف فایلِ مشترک را ساخت', r1.fileId && idsA.length === 1, JSON.stringify(r1.fileId));
  check('و رکوردها روی state نشستند', r1.report.updated >= 1, JSON.stringify(r1.report));

  // ب به همان فایل دسترسی دارد (مثلِ وقتی مالک، فایل را به او داده)
  idsB.push(idsA[0]);
  const B = makeDevice('B');
  const tB = drive.transport(idsB);
  const remoteEnv = await tB.read(idsA[0]);
  const ad = await B.adopt(remoteEnv, 'shared-pass');
  check('ب پاکتِ الف را پذیرفت', ad.ok, ad.reason || '');
  const r2 = await B.sync(tB);
  check('ب بدونِ خطا همگام شد', !r2.error, r2.error || '');
  check('ب تراکنشِ الف را گرفت', B.state.transactions.find((t) => t.id === 't1').amount === 500);
  check('ب حسابِ مشترک را گرفت', !!B.state.accounts.find((a) => a.id === 'a1'));
  check('ب عضو را گرفت', !!B.state.members.find((m) => m.id === 'm1'));

  // ب یک تراکنشِ تازه می‌سازد ⇒ الف در چرخهٔ بعدی می‌بیند
  B.state.transactions.push(mkTx({ id: 't9', amount: 700, split: [{ id: 'm1', w: 1, fixed: 0 }] }));
  const r3 = await B.sync(tB);
  check('ب تغییرش را push کرد', r3.pushed, JSON.stringify(r3));
  const r4 = await A.sync(tA);
  check('الف تراکنشِ تازهٔ ب را گرفت', A.state.transactions.find((t) => t.id === 't9').amount === 700);
  check('و الف هم push کرد', r4.pushed, JSON.stringify(r4.pushed));

  // الف یک تراکنش را ویرایش می‌کند ⇒ ب می‌بیند
  A.state.transactions.find((t) => t.id === 't1').amount = 555;
  await A.sync(tA);
  await B.sync(tB);
  check('ب ویرایشِ الف را گرفت', B.state.transactions.find((t) => t.id === 't1').amount === 555);

  // الف یک تراکنش را حذف می‌کند ⇒ tombstone ⇒ ب پاکش می‌کند
  A.state.transactions = A.state.transactions.filter((t) => t.id !== 't1');
  await A.sync(tA);
  await B.sync(tB);
  check('ب تراکنشِ حذف‌شده را ندارد', !B.state.transactions.find((t) => t.id === 't1'));
  check('و تراکنشِ دیگر را دارد', !!B.state.transactions.find((t) => t.id === 't9'));
}

// ─────────────────────────────────────────────────────────────────────────
// ۴) قطعِ شبکه ⇒ چیزی گم نمی‌شود
// ─────────────────────────────────────────────────────────────────────────
{
  const drive = makeDrive();
  const idsA = [];
  const A = makeDevice('A');
  A.state = baseState({
    accounts: [{ id: 'a1', name: 'مشترک', currency: 'تومان', scope: 'shared' }],
    transactions: [mkTx({ id: 't1', amount: 500 })],
  });
  await A.create('p');
  await A.sync(drive.transport(idsA));

  // شبکه قطع می‌شود
  const broken = {
    async find() { throw new Error('offline'); },
    async read() { throw new Error('offline'); },
    async write() { throw new Error('offline'); },
  };
  A.state.transactions.push(mkTx({ id: 't2', amount: 900 }));
  const r = await A.sync(broken);
  check('با شبکهٔ قطع، خطا برمی‌گردد نه کرش', !!r.error, JSON.stringify(r.error));
  check('و تغییرِ محلی هنوز در state هست', !!A.state.transactions.find((t) => t.id === 't2'));
  check('و در کتابِ محلی هم هست (مهر خورده)', !!A.book.records['tx:t2']);

  // شبکه برمی‌گردد ⇒ تغییرِ از‌دست‌رفته push می‌شود
  const r2 = await A.sync(drive.transport(idsA));
  check('بعد از برگشتِ شبکه، push انجام شد', r2.pushed);
  const content = JSON.parse(drive.files.get(idsA[0]).content);
  const plain = JSON.parse(await A.vault.decryptWithKey(A.vault.dk, content));
  // دو تراکنش + حسابِ مشترک = سه رکورد
  const keys = Object.keys(plain.records).sort();
  check('و تعدادِ رکوردها درست است', keys.length === 3, String(keys.length));
  check('و هر سه رکورد درست‌اند',
    keys.join(',') === 'acct:a1,tx:t1,tx:t2', keys.join(','));
}

// ─────────────────────────────────────────────────────────────────────────
// ۵) تعارضِ هم‌زمان ⇒ گزارش + نگه‌داشتنِ مقدارِ بازنده
// ─────────────────────────────────────────────────────────────────────────
{
  const drive = makeDrive();
  const idsA = [];
  const idsB = [];
  const A = makeDevice('A');
  const B = makeDevice('B');
  A.state = baseState({
    accounts: [{ id: 'a1', name: 'مشترک', currency: 'تومان', scope: 'shared' }],
    transactions: [mkTx({ id: 't1', amount: 500, note: 'اول' })],
  });
  await A.create('p');
  await A.sync(drive.transport(idsA));
  idsB.push(idsA[0]);
  const tB = drive.transport(idsB);
  await B.adopt(await tB.read(idsA[0]), 'p');
  await B.sync(tB);

  // هر دو طرف، هم‌زمان و بدونِ دیدنِ هم، یک فیلد را عوض می‌کنند
  A.state.transactions.find((t) => t.id === 't1').amount = 111;
  B.state.transactions.find((t) => t.id === 't1').amount = 222;
  await A.sync(drive.transport(idsA));
  await B.sync(tB);

  // حالا یکی دیگر همگام می‌کند ⇒ تعارض دیده می‌شود
  const r = await A.sync(drive.transport(idsA));
  check('تعارض گزارش شد', r.conflicts.length >= 1, JSON.stringify(r.conflicts));
  const c = r.conflicts.find((x) => x.field === 'amount');
  check('فیلدِ تعارضی «amount» است', !!c);
  check('و هر دو مقدار در گزارش هست', !!c && c.local !== undefined && c.remote !== undefined);

  // مقدارِ بازنده در alt می‌ماند ⇒ گم نمی‌شود
  const rec = A.book.records['tx:t1'];
  check('مقدارِ بازنده در alt نگه داشته شد', !!(rec.alt && rec.alt.amount && rec.alt.amount.length),
    JSON.stringify(rec.alt));
}

// ─────────────────────────────────────────────────────────────────────────
// ۶) حسابِ مشترک و تراکنشِ مشترک مستقل‌اند
// ─────────────────────────────────────────────────────────────────────────
{
  const drive = makeDrive();
  const idsA = [];
  const idsB = [];
  const A = makeDevice('A');
  const B = makeDevice('B');
  A.state = baseState({
    accounts: [
      { id: 'a_priv', name: 'خصوصی', currency: 'تومان', scope: 'private' },
      { id: 'a_sh', name: 'مشترک', currency: 'تومان', scope: 'shared' },
    ],
    transactions: [
      mkTx({ id: 't_sh', shared: true, accountId: 'a_sh', amount: 300 }),
      mkTx({ id: 't_priv', shared: false, accountId: 'a_priv', amount: 900 }),
    ],
  });
  await A.create('p');
  await A.sync(drive.transport(idsA));
  idsB.push(idsA[0]);
  const tB = drive.transport(idsB);
  await B.adopt(await tB.read(idsA[0]), 'p');
  await B.sync(tB);

  check('حسابِ مشترک منتقل شد', !!B.state.accounts.find((a) => a.id === 'a_sh'));
  check('حسابِ خصوصی منتقل نشد', !B.state.accounts.find((a) => a.id === 'a_priv'));
  check('تراکنشِ مشترک منتقل شد', !!B.state.transactions.find((t) => t.id === 't_sh'));
  check('تراکنشِ خصوصی منتقل نشد', !B.state.transactions.find((t) => t.id === 't_priv'));
}

// ─────────────────────────────────────────────────────────────────────────
// ۷) split و انواعِ تراکنش در رفت‌وبرگشت سالم می‌مانند
// ─────────────────────────────────────────────────────────────────────────
{
  const drive = makeDrive();
  const idsA = [];
  const idsB = [];
  const A = makeDevice('A');
  const B = makeDevice('B');
  const splits = [
    { id: 'w', split: [{ id: 'm1', w: 2, fixed: 0 }, { id: 'm2', w: 1, fixed: 0 }] },
    { id: 'f', split: [{ id: 'm1', w: 0, fixed: 300 }] },
    { id: 'mix', split: [{ id: 'm1', w: 1, fixed: 100 }, { id: 'm2', w: 3, fixed: 0 }] },
  ];
  A.state = baseState({
    accounts: [{ id: 'a1', name: 'مشترک', currency: 'تومان', scope: 'shared' }],
    transactions: splits.map((s) => mkTx({ id: s.id, amount: 1000, split: s.split })),
    members: [{ id: 'm1', name: 'بابا', weight: 1, createdAt: 1 }, { id: 'm2', name: 'ماما', weight: 1, createdAt: 1 }],
  });
  await A.create('p');
  await A.sync(drive.transport(idsA));
  idsB.push(idsA[0]);
  const tB = drive.transport(idsB);
  await B.adopt(await tB.read(idsA[0]), 'p');
  await B.sync(tB);
  for (const s of splits) {
    const got = B.state.transactions.find((t) => t.id === s.id);
    check('splitِ «' + s.id + '» دقیقاً رسید', !!got && JSON.stringify(got.split) === JSON.stringify(s.split),
      JSON.stringify(got && got.split));
  }

  // انواعِ دیگرِ تراکنش هم باید بگذرند
  const kinds = [
    { id: 'inc', type: 'in', cat: 'need' },
    { id: 'tin', type: 'transferIn' },
    { id: 'tout', type: 'transferOut' },
    { id: 'inv', kind: 'invoice', lines: [{ id: 'l1', name: 'کالا', unitPrice: 100, qty: 2, amount: 200 }], unitPrice: 100, qty: 2, unit: 'عدد' },
  ];
  for (const k of kinds) {
    A.state.transactions.push(mkTx(Object.assign({ shared: true }, k)));
  }
  await A.sync(drive.transport(idsA));
  await B.sync(tB);
  for (const k of kinds) {
    check('نوعِ تراکنشِ «' + (k.kind || k.type) + '» رسید', !!B.state.transactions.find((t) => t.id === k.id));
  }
  const inv = B.state.transactions.find((t) => t.id === 'inv');
  check('فاکتور با خطوطش رسید', !!(inv && inv.lines && inv.lines.length === 1 && inv.lines[0].name === 'کالا'));
}

// ─────────────────────────────────────────────────────────────────────────
// ۸) دادهٔ شخصی هرگز به فایلِ مشترک نمی‌رود
// ─────────────────────────────────────────────────────────────────────────
{
  const drive = makeDrive();
  const idsA = [];
  const A = makeDevice('A');
  A.state = baseState({
    accounts: [{ id: 'a1', name: 'مشترک', currency: 'تومان', scope: 'shared' }],
    transactions: [mkTx({ id: 't1', shared: true, amount: 500, reflect: 'یادداشتِ شخصیِ محرمانه' })],
  });
  await A.create('p');
  await A.sync(drive.transport(idsA));
  const raw = drive.files.get(idsA[0]).content;
  check('یادداشتِ شخصی در فایلِ مشترک نیست', !raw.includes('محرمانه'));
  const rawPlain = JSON.stringify(M.extractShared(A.state));
  check('و در projectionِ مشترک هم نیست', !rawPlain.includes('محرمانه'));
}

// ─────────────────────────────────────────────────────────────────────────
// ۹) writerId هر دستگاه یکتاست ⇒ تعارض قطعی شکسته می‌شود
// ─────────────────────────────────────────────────────────────────────────
{
  const w1 = V.makeWriterId();
  const w2 = V.makeWriterId();
  check('شناسهٔ دستگاه ساخته می‌شود', /^w_[A-Za-z0-9]+$/.test(w1), w1);
  check('و هر دستگاه متفاوت است', w1 !== w2);
}

// ─────────────────────────────────────────────────────────────────────────
// ۱۰) همگام‌سازیِ بی‌حجم (آفلاین) ⇒ کتابِ محلی سالم می‌ماند
// ─────────────────────────────────────────────────────────────────────────
{
  const dev = makeDevice('A');
  dev.state = baseState({
    accounts: [{ id: 'a1', name: 'مشترک', currency: 'تومان', scope: 'shared' }],
    transactions: [mkTx({ id: 't1', amount: 500 })],
  });
  await dev.create('p');
  const r = await dev.sync(null);
  check('بدونِ transport هم کار می‌کند', !r.error, r.error || '');
  check('و رکوردها در کتابِ محلی آمدند', !!dev.book.records['tx:t1']);
  check('و هیچ pushای انجام نشد', !r.pushed);
}

// ─────────────────────────────────────────────────────────────────────────
// ۱۳) سیاستِ «اشتراک‌گذاریِ دوباره»: فقط سازنده می‌تواند آن را عوض کند
// ─────────────────────────────────────────────────────────────────────────
{
  const A = makeDevice('A'); // سازنده
  const B = makeDevice('B'); // گیرنده
  A.isOwner = true;
  B.isOwner = false;
  const drive = { fileId: null, env: null };
  const transport = {
    find: async () => drive.fileId,
    read: async () => drive.env,
    write: async (id, env) => {
      drive.env = env;
      drive.fileId = 'F1';
      return { fileId: 'F1' };
    },
  };
  const peek = async (dev) => JSON.parse(await V.decryptWithKey(dev.vault.dk, drive.env));

  await A.create('p');
  await A.sync(transport);
  let remote = await peek(A);
  check('سیاست داخلِ فایلِ مشترک هست', !!(remote && remote.policy), JSON.stringify(remote && remote.policy));
  check('و پیش‌فرض «ممنوع» است', remote.policy && remote.policy.reshare === false);

  await B.adopt(drive.env, 'p');
  await B.sync(transport);
  check('گیرنده هم «ممنوع» را می‌بیند', B.book.policy && B.book.policy.reshare === false);

  // ── سازنده اجازه می‌دهد ──
  A.book.policy = { reshare: true };
  await A.sync(transport);
  remote = await peek(A);
  check('سازنده می‌تواند اجازه بدهد', remote.policy && remote.policy.reshare === true);

  // ── گیرنده می‌بیند که اجازه هست ──
  await B.sync(transport);
  check('گیرنده اجازه را از فایل می‌گیرد', B.book.policy && B.book.policy.reshare === true);

  // ── گیرنده تلاش می‌کند سیاست را عوض کند ⇒ بی‌اثر ──
  B.book.policy = { reshare: false };
  await B.sync(transport);
  remote = await peek(A);
  check('گیرنده نمی‌تواند سیاست را عوض کند',
    remote.policy && remote.policy.reshare === true, JSON.stringify(remote.policy));

  // ── سازنده دوباره ممنوع می‌کند ──
  A.book.policy = { reshare: false };
  await A.sync(transport);
  await B.sync(transport);
  remote = await peek(A);
  check('سازنده می‌تواند دوباره ممنوع کند', remote.policy && remote.policy.reshare === false);
  check('و گیرنده همان را می‌بیند', B.book.policy && B.book.policy.reshare === false);

  // ── گیرنده تلاش می‌کند اجازه بدهد ⇒ بی‌اثر ──
  B.book.policy = { reshare: true };
  await B.sync(transport);
  remote = await peek(A);
  check('گیرنده نمی‌تواند اجازه بدهد',
    remote.policy && remote.policy.reshare === false, JSON.stringify(remote.policy));
}

// ─────────────────────────────────────────────────────────────────────────
// ۱۴) گیرنده هرگز فایلِ تازه نمی‌سازد (وگرنه دو دفترِ جدا می‌شوند)
// ─────────────────────────────────────────────────────────────────────────
{
  const A = makeDevice('A');
  A.isOwner = true;
  const B = makeDevice('B');
  B.isOwner = false;
  const drive = { fileId: null, env: null, writes: 0 };
  const transport = {
    find: async () => drive.fileId,
    read: async () => drive.env,
    write: async (id, env) => {
      drive.writes++;
      drive.env = env;
      drive.fileId = 'F1';
      return { fileId: 'F1' };
    },
  };

  // گیرنده فایلی پیدا نمی‌کند ⇒ نباید نسخهٔ خودش را بسازد
  const out = await B.sync(transport);
  check('گیرنده فایلِ تازه نمی‌سازد', drive.writes === 0, String(drive.writes));
  check('و خطای روشن می‌دهد', out.error === 'remote-file-missing', out.error || '');

  // سازنده می‌تواند فایل بسازد
  await A.create('p');
  const out2 = await A.sync(transport);
  check('سازنده فایل را می‌سازد', drive.writes === 1, String(drive.writes));
  check('و خطایی ندارد', !out2.error, out2.error || '');
}

R.done();
