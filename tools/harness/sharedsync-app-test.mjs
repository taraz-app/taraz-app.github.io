// ─── تستِ لایهٔ تولید: «همگام‌سازِ دفترِ مشترک» ────────────────────────────
//
// این تست، ماژولِ واقعیِ برنامه (`js/sharedsync.js`) را در یک DOMِ واقعی
// بالا می‌آورد و یک «درایوِ» مصنوعی به آن می‌دهد. هدف: مطمئن شویم که
// چسبِ برنامه (ساخت/پذیرش/باز کردن/چرخه/پاکت) درست کار می‌کند —
// الگوریتمِ خودش در `sharedsync-test.mjs` آزموده شده است.
//
// اجرا:  cd tools/harness && node sharedsync-app-test.mjs
import { bootApp, reporter } from './boot-app.mjs';

const R = reporter();
const { check } = R;

// ── یک «درایوِ» مصنوعی (مثلِ همان که در تستِ الگوریتم هست) ─────────────
function makeDrive() {
  const files = new Map();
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

// ── بالا آوردنِ برنامه ───────────────────────────────────────────────────
const app = await bootApp({ seed: {} });
const shared = await app.mod('js/sharedsync.js');
const vault = await app.mod('js/sharedvault.js');
const stateMod = await app.mod('js/state.js');

const drive = makeDrive();
const ids = [];
const transport = drive.transport(ids);

// ─────────────────────────────────────────────────────────────────────────
// ۱) ساختِ دفترِ مشترک
// ─────────────────────────────────────────────────────────────────────────
{
  await shared.createShared('shared-pass-1');
  check('دفترِ مشترک ساخته شد', shared.isEnabled());
  check('و قفلِ گاوصندوق باز است', shared.status().unlocked);
  check('و شناسهٔ دستگاه ساخته شد', !!shared.myWriterId());

  const out = await shared.syncOnce(transport);
  check('چرخهٔ اول بدونِ خطا بود', !out.error, out.error || '');
  check('و فایلِ مشترک ساخته شد', ids.length === 1, String(ids.length));

  // فایل باید پاکتِ رمزنگاری‌شده باشد، نه متنِ ساده
  const raw = drive.files.get(ids[0]).content;
  check('فایل متنِ ساده نیست', !raw.includes('shared-pass-1'));
  check('فایل JSONِ پاکت است', raw.includes('"wraps"'));
  check('و کلیدِ داده در آن نیست', !raw.includes('"dk"'));

  // حالا باید روی state نشسته باشد (یک حسابِ مشترک اضافه کنیم)
  stateMod.state.accounts.push({
    id: 'a1', name: 'حسابِ مشترک', currency: 'تومان', scope: 'shared', initial: 0,
  });
  const out2 = await shared.syncOnce(transport);
  check('حسابِ مشترک push شد', out2.pushed);
  const env = JSON.parse(drive.files.get(ids[0]).content);
  const plain = JSON.parse(await vault.decryptWithKey(vault.peekKey(), env));
  check('و در فایلِ مشترک هست', !!plain.records['acct:a1']);
  check('و «base» در فایلِ مشترک نیست (مخصوصِ هر دستگاه است)', !('base' in plain));
}

// ─────────────────────────────────────────────────────────────────────────
// ۲) طرفِ دوم: پذیرش با رمزِ مشترک
// ─────────────────────────────────────────────────────────────────────────
{
  const remoteEnv = JSON.parse(drive.files.get(ids[0]).content);
  const res = await shared.adoptShared(remoteEnv, 'shared-pass-1');
  check('پذیرش با رمزِ درست موفق بود', res.ok, res.reason || '');
  check('و رکوردها روی state نشستند', !!stateMod.state.accounts.find((a) => a.id === 'a1'));

  const bad = await shared.adoptShared(remoteEnv, 'wrong-pass');
  check('پذیرش با رمزِ غلط رد می‌شود', !bad.ok, bad.reason || '');
  check('و دلیلش «رمزِ اشتباه» است', bad.reason === 'wrong-pass', bad.reason);

  // پذیرشِ دوباره با رمزِ درست تا state خراب نشود
  const res2 = await shared.adoptShared(remoteEnv, 'shared-pass-1');
  check('پذیرشِ دوباره هم کار می‌کند', res2.ok);
}

// ─────────────────────────────────────────────────────────────────────────
// ۳) چرخهٔ کامل: تغییرِ محلی ⇒ push
// ─────────────────────────────────────────────────────────────────────────
{
  stateMod.state.transactions.push({
    id: 't1', amount: 500, accountId: 'a1', note: '', dateISO: '2026-01-01',
    time: '10:00', type: 'out', cat: 'need', shared: true, split: [],
    payerId: '', forId: '', sub: '', tags: [], reflect: '', month: '1404/10', updatedAt: 1000,
  });
  const out = await shared.syncOnce(transport);
  check('تراکنشِ مشترک push شد', out.pushed, JSON.stringify(out.error || ''));
  const env = JSON.parse(drive.files.get(ids[0]).content);
  const plain = JSON.parse(await vault.decryptWithKey(vault.peekKey(), env));
  check('و در فایلِ مشترک هست', !!plain.records['tx:t1']);
  check('و فقط بخشِ مشترک رفته (نه یادداشتِ شخصی)',
    !('reflect' in plain.records['tx:t1'].data) && !('month' in plain.records['tx:t1'].data));
}

// ─────────────────────────────────────────────────────────────────────────
// ۴) خطای شبکه ⇒ چیزی گم نمی‌شود
// ─────────────────────────────────────────────────────────────────────────
{
  const broken = {
    async find() { throw new Error('offline'); },
    async read() { throw new Error('offline'); },
    async write() { throw new Error('offline'); },
  };
  stateMod.state.transactions.push({
    id: 't2', amount: 900, accountId: 'a1', note: '', dateISO: '2026-01-01',
    time: '11:00', type: 'out', cat: 'need', shared: true, split: [],
    payerId: '', forId: '', sub: '', tags: [], reflect: '', month: '1404/10', updatedAt: 1000,
  });
  const out = await shared.syncOnce(broken);
  check('با شبکهٔ قطع، خطا برمی‌گردد نه کرش', !!out.error, JSON.stringify(out.error || ''));
  check('و تغییرِ محلی هنوز در state هست', !!stateMod.state.transactions.find((t) => t.id === 't2'));
  check('و status خطا را نشان می‌دهد', !!shared.status().lastError);
  check('و «در انتظارِ فرستادن» علامت خورده', shared.status().pendingPush);

  const out2 = await shared.syncOnce(transport);
  check('بعد از برگشتِ شبکه، push انجام شد', out2.pushed);
  check('و خطا پاک شد', !shared.status().lastError, shared.status().lastError || '');
}

// ─────────────────────────────────────────────────────────────────────────
// ۵) «رمزِ مشترک» برای نمایشِ دوباره به طرفِ دیگر
// ─────────────────────────────────────────────────────────────────────────
{
  const p = await shared.sharedPassphrase();
  check('رمزِ مشترک قابلِ نمایش است', p === 'shared-pass-1', p);
}

// ─────────────────────────────────────────────────────────────────────────
// ۶) markDirty ⇒ وضعیتِ «در انتظارِ فرستادن»
// ─────────────────────────────────────────────────────────────────────────
{
  await shared.syncOnce(transport);
  check('بعد از همگام‌سازی، چیزی در انتظار نیست', !shared.status().pendingPush);
  shared.markDirty();
  check('و markDirty آن را علامت می‌زند', shared.status().pendingPush);
  check('و isPendingPush هم می‌گوید', shared.isPendingPush());
}

// ─────────────────────────────────────────────────────────────────────────
// ۷) خاموش کردن
// ─────────────────────────────────────────────────────────────────────────
{
  shared.disableShared();
  check('بعد از خاموش کردن، دفترِ مشترک خاموش است', !shared.isEnabled());
  const out = await shared.syncOnce(transport);
  check('و چرخه دیگر کاری نمی‌کند', !out.ok, JSON.stringify(out.error || out.reason || ''));
}

// ─────────────────────────────────────────────────────────────────────────
// ۸) ذخیرهٔ محلی ⇒ markDirty (اتصالِ onSave)
// ─────────────────────────────────────────────────────────────────────────
{
  // همان نمونهٔ برنامه را ادامه می‌دهیم: «ذخیره» باید دفترِ مشترک را
  // «کثیف» کند تا در چرخهٔ بعد push شود. (درایوِ تازه، چون فایلِ قبلی
  // متعلق به گاوصندوقِ پیشین است.)
  const drive2 = makeDrive();
  const ids2 = [];
  const transport2 = drive2.transport(ids2);
  await shared.createShared('p2');
  check('دفترِ مشترک دوباره ساخته شد', shared.isEnabled());
  const out = await shared.syncOnce(transport2);
  check('و چرخهٔ اولش بدونِ خطا بود', !out.error, out.error || '');
  check('و بعد از همگام‌سازی چیزی در انتظار نیست', !shared.status().pendingPush);
  // شبیه‌سازیِ ذخیرهٔ محلی از راهِ همان مسیری که برنامه استفاده می‌کند
  stateMod.save();
  check('و ذخیرهٔ محلی، دفترِ مشترک را کثیف می‌کند', shared.status().pendingPush);
}

// ─────────────────────────────────────────────────────────────────────────
// ۹) رابطِ کاربری: باز شدنِ پنلِ دفترِ مشترک
// ─────────────────────────────────────────────────────────────────────────
{
  const panel = await app.mod('js/sharedpanel.js');
  const $ = app.$;
  await shared.createShared('ui-pass');
  panel.openSharedPanel();
  const html = app.sheetHtml();
  check('پنلِ دفترِ مشترک باز شد', app.overlayOpen());
  check('و عنوانش را دارد', html.includes('دفترِ مشترک'), html.slice(0, 120));
  check('و دکمهٔ «همگام‌سازیِ همین حالا» را دارد', html.includes('همگام‌سازیِ همین حالا'));

  // پنلِ «ساختن» باید فرمِ رمز را نشان بدهد
  panel.openSharedCreate();
  const createHtml = app.sheetHtml();
  check('پنلِ ساختن باز شد', app.overlayOpen());
  check('و دو فیلدِ رمز دارد',
    (createHtml.match(/id="shNewPass"/g) || []).length === 1 &&
    (createHtml.match(/id="shNewPass2"/g) || []).length === 1);

  // خطای «دو رمز یکی نیستند» ⇒ پیام درست
  $('shNewPass').value = 'abcdef';
  $('shNewPass2').value = 'different';
  await panel.sharedCreateDo();
  const errHtml = app.sheetHtml();
  check('و خطای «دو رمز یکی نیستند» نشان داده شد',
    errHtml.includes('دو رمز یکی نیستند'), errHtml.slice(0, 200));

  // پنلِ «پذیرفتن»
  panel.openSharedAdopt();
  check('پنلِ پذیرفتن باز شد', app.sheetHtml().includes('پذیرفتنِ دفترِ مشترک'));
  check('و فیلدِ رمز دارد', app.sheetHtml().includes('id="shAdoptPass"'));
}

// ─────────────────────────────────────────────────────────────────────────
// ۱۰) ماژولِ Picker و مسیرِ «باز کردن با»
// ─────────────────────────────────────────────────────────────────────────
{
  const picker = await app.mod('js/sharedpicker.js');

  // بدونِ توکن ⇒ باید رد کند (نه اینکه بی‌صدا بماند)
  let rejected = false;
  try {
    await picker.pickSharedFile({ token: '' });
  } catch (e) {
    rejected = true;
  }
  check('بدونِ توکن، Picker رد می‌کند', rejected);

  // خواندنِ شناسهٔ فایل از URL (مسیرِ «باز کردن با»)
  const w = app.window;
  const origHref = w.location.href;
  const origSearch = w.location.search;
  try {
    // jsdom اجازهٔ تغییرِ location را نمی‌دهد ⇒ مسیرِ URLSearchParams را
    // مستقیم تست می‌کنیم
    const u = new URLSearchParams('state=FILE_ID_123');
    check('پارامترِ state شناسهٔ فایل را می‌دهد', u.get('state') === 'FILE_ID_123');
    const u2 = new URLSearchParams('fileId=FILE_ID_456');
    check('و fileId هم پذیرفته می‌شود', u2.get('fileId') === 'FILE_ID_456');
  } catch (e) {
    check('خواندنِ پارامترها کار کرد', false, String(e));
  }

  // «باز کردن با» ⇒ شناسه در pending می‌نشیند و یک‌بار مصرف می‌شود
  // (تابع به window دسترسی دارد ⇒ با یک موقتِ کوچک تست می‌کنیم)
  const savedHref = w.location.href;
  try {
    w.history.replaceState(null, '', '/?state=PICKED_X');
    const id = picker.consumeFileIdFromUrl();
    check('شناسهٔ فایل از URL خوانده شد', id === 'PICKED_X', String(id));
    check('و pending شد', picker.readPendingFileId() === 'PICKED_X');
    check('و یک‌بار مصرف می‌شود', picker.readPendingFileId() === '');
    check('و از URL پاک شد', !String(w.location.search).includes('state='), w.location.search);
  } catch (e) {
    check('مسیرِ «باز کردن با» کار کرد', false, String(e));
  } finally {
    try {
      w.history.replaceState(null, '', savedHref);
    } catch (e) {}
  }
}

R.done(app.problems);
