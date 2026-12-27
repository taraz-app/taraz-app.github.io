// ─── تستِ مدلِ دامنهٔ دفترِ مشترک ─────────────────────────────────────────
//
// این تست عمداً DOM ندارد: `js/sharedmodel.js` هیچ وابستگی‌ای به مرورگر
// ندارد، پس مستقیم در Node اجرا می‌شود و سریع است.
//
// پوشش:
//   • استخراجِ subsetِ مشترک (تراکنش/حساب/طرح/عضو) و جداییِ دادهٔ شخصی
//   • همهٔ انواعِ split (وزنی، ثابت، ترکیبی، سهمِ صفر) و حفظِ دقیقِ آن
//   • حسابِ مشترک و تراکنشِ مشترک (استقلالِ این دو)
//   • tombstone: حذف، زنده‌شدنِ دوباره، و پخش‌شدنِ حذف
//   • ادغامِ سه‌طرفه: فقط یک طرف عوض کرده / هر دو طرف عوض کرده‌اند
//   • خواصِ ادغام: idempotent، commutative، بدون از‌دست‌رفتنِ تغییر
//   • نشتِ دادهٔ شخصی به فایلِ مشترک (reflect، debtId، …)
//
// اجرا:  cd tools/harness && node shared-test.mjs
import { reporter } from './boot-app.mjs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const REPO = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const M = await import(pathToFileURL(path.join(REPO, 'js/sharedmodel.js')).href);

const R = reporter();
const { check } = R;

// ── ابزارِ ساختِ داده ───────────────────────────────────────────────────
let seq = 0;
const mkMember = (id, name, weight = 1) => ({ id, name, weight, createdAt: 1000 });
const mkTx = (over = {}) => Object.assign({
  id: 'tx' + (++seq),
  amount: 1000,
  accountId: 'a1',
  note: '',
  dateISO: '2026-01-01',
  time: '10:00',
  type: 'out',
  cat: 'need',
  shared: true,
  split: [],
  payerId: '',
  forId: '',
  sub: '',
  tags: [],
  reflect: '',
  month: '1404/10',
  updatedAt: 1000,
}, over);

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

// ساختِ رکوردِ دستی با مهرِ فیلدی (برای تست‌های ادغام)
const rec = (id, kind, data, opts = {}) => {
  const u = opts.u || 100;
  const w = opts.w || 'w1';
  const fv = {};
  for (const k of Object.keys(data)) fv[k] = { u: opts.fu && opts.fu[k] !== undefined ? opts.fu[k] : u, w: opts.fw && opts.fw[k] !== undefined ? opts.fw[k] : w };
  return {
    id, kind,
    updatedAt: opts.updatedAt || u,
    rev: opts.rev || 1,
    writerId: w,
    del: opts.del || null,
    data,
    fv,
    alt: opts.alt,
  };
};

// ─────────────────────────────────────────────────────────────────────────
// ۱) استخراجِ subsetِ مشترک
// ─────────────────────────────────────────────────────────────────────────
{
  const st = baseState({
    accounts: [
      { id: 'a_priv', name: 'کارت من', currency: 'تومان', initial: 0, scope: 'private', updatedAt: 1 },
      { id: 'a_sh', name: 'حساب مشترک', currency: 'تومان', initial: 500, scope: 'shared', updatedAt: 2 },
    ],
    transactions: [
      mkTx({ id: 't_priv', shared: false, amount: 500, reflect: 'یادداشت شخصی' }),
      mkTx({ id: 't_sh', shared: true, amount: 300, accountId: 'a_sh', reflect: 'یادداشتِ مشترک' }),
      mkTx({ id: 't_sh_privacct', shared: true, amount: 700, accountId: 'a_priv' }),
    ],
    installments: [
      { id: 'p1', kind: 'loan', mode: 'equal', title: 'وام', shared: true, split: [{ id: 'm1', w: 1, fixed: 0 }], payerId: 'm1', rows: [] },
      { id: 'p2', kind: 'loan', mode: 'equal', title: 'وام خصوصی', shared: false, rows: [] },
    ],
    members: [mkMember('m1', 'بابا', 2), mkMember('m2', 'ماما', 1)],
  });

  const ex = M.extractShared(st);
  check('تراکنشِ غیرمشترک از subset بیرون می‌ماند', !ex['tx:t_priv']);
  check('تراکنشِ مشترک در subset هست', !!ex['tx:t_sh']);
  check('حسابِ خصوصی در subset نیست', !ex['acct:a_priv']);
  check('حسابِ مشترک در subset هست', !!ex['acct:a_sh']);
  check('طرحِ مشترک در subset هست', !!ex['plan:p1']);
  check('طرحِ غیرمشترک در subset نیست', !ex['plan:p2']);
  check('اعضا در subset هستند', !!ex['member:m1'] && !!ex['member:m2']);

  // دادهٔ شخصی نباید نشت کند
  check('reflect شخصی به فایلِ مشترک نمی‌رود', ex['tx:t_sh'].data.reflect === undefined);
  check('تراکنشِ غیرمشترک کلاً در subset نیست', ex['tx:t_priv'] === undefined);
  check('debtId به فایلِ مشترک نمی‌رود', ex['tx:t_sh'].data.debtId === undefined);
  check('month محاسبه‌شده صادر نمی‌شود', ex['tx:t_sh'].data.month === undefined);
  check('updatedAt داخلِ data صادر نمی‌شود', ex['tx:t_sh'].data.updatedAt === undefined);
  check('id داخلِ data صادر نمی‌شود', ex['tx:t_sh'].data.id === undefined);

  // واحدِ مبلغ از حساب می‌آید
  check('واحدِ مبلغ از حسابِ تراکنش خوانده می‌شود', ex['tx:t_sh'].data.cur === 'تومان');
  const st2 = baseState({
    accounts: [{ id: 'a_usd', name: 'دلار', currency: 'دلار', initial: 0, scope: 'shared' }],
    transactions: [mkTx({ id: 't_usd', shared: true, accountId: 'a_usd' })],
    baseCurrency: 'تومان',
  });
  check('واحدِ غیرپایه هم درست می‌آید', M.extractShared(st2)['tx:t_usd'].data.cur === 'دلار');

  // نرخ‌های لازم
  const st3 = baseState({
    accounts: [{ id: 'a_usd', name: 'دلار', currency: 'دلار', initial: 0, scope: 'shared' }],
    transactions: [mkTx({ id: 't_usd', shared: true, accountId: 'a_usd' })],
    rates: { 'دلار': 1000, 'یورو': 1200 },
  });
  const rates = M.sharedRates(st3);
  check('نرخِ ارزِ مشترک صادر می‌شود', rates['دلار'] === 1000);
  check('نرخِ ارزِ نامرتبط صادر نمی‌شود', rates['یورو'] === undefined);
}

// ─────────────────────────────────────────────────────────────────────────
// ۲) انواعِ split
// ─────────────────────────────────────────────────────────────────────────
{
  const kinds = [
    { name: 'وزنی', split: [{ id: 'm1', w: 2, fixed: 0 }, { id: 'm2', w: 1, fixed: 0 }] },
    { name: 'ثابت', split: [{ id: 'm1', w: 0, fixed: 300 }] },
    { name: 'ترکیبی', split: [{ id: 'm1', w: 1, fixed: 100 }, { id: 'm2', w: 3, fixed: 0 }] },
    { name: 'سهمِ صفر', split: [{ id: 'm1', w: 0, fixed: 0 }, { id: 'm2', w: 1, fixed: 0 }] },
    { name: 'تک‌نفره', split: [{ id: 'm1', w: 1, fixed: 0 }] },
  ];
  for (const k of kinds) {
    const st = baseState({
      accounts: [{ id: 'a1', name: 'مشترک', currency: 'تومان', scope: 'shared', updatedAt: 1 }],
      transactions: [mkTx({ id: 'k', shared: true, split: k.split })],
      members: [mkMember('m1', 'بابا'), mkMember('m2', 'ماما')],
    });
    const ex = M.extractShared(st);
    const got = ex['tx:k'].data.split;
    check('split ' + k.name + ' دقیقاً حفظ می‌شود',
      JSON.stringify(got) === JSON.stringify(k.split), JSON.stringify(got));
  }

  // split خالی در تراکنشِ مشترک یعنی «هنوز تقسیم نشده» و همچنان صادر می‌شود
  const st0 = baseState({
    accounts: [{ id: 'a1', name: 'مشترک', currency: 'تومان', scope: 'shared' }],
    transactions: [mkTx({ id: 't0', shared: true, split: [] })],
  });
  check('split خالی هم صادر می‌شود', Array.isArray(M.extractShared(st0)['tx:t0'].data.split));
}

// ─────────────────────────────────────────────────────────────────────────
// ۳) استقلالِ حسابِ مشترک و تراکنشِ مشترک
// ─────────────────────────────────────────────────────────────────────────
{
  const st = baseState({
    accounts: [{ id: 'a_priv', name: 'خصوصی', currency: 'تومان', scope: 'private' }],
    transactions: [mkTx({ id: 't1', shared: true, accountId: 'a_priv' })],
  });
  const ex = M.extractShared(st);
  check('تراکنشِ مشترک روی حسابِ خصوصی باز هم در subset است', !!ex['tx:t1']);
  check('اما حسابِ خصوصی در subset نیست', !ex['acct:a_priv']);

  const st2 = baseState({
    accounts: [{ id: 'a_sh', name: 'مشترک', currency: 'تومان', scope: 'shared' }],
    transactions: [mkTx({ id: 't2', shared: false, accountId: 'a_sh' })],
  });
  const ex2 = M.extractShared(st2);
  check('حسابِ مشترک در subset هست', !!ex2['acct:a_sh']);
  check('اما تراکنشِ غیرمشترک روی آن نیست', !ex2['tx:t2']);
}

// ─────────────────────────────────────────────────────────────────────────
// ۴) reconcile: تشخیصِ تغییر، حذف و زنده‌شدن
// ─────────────────────────────────────────────────────────────────────────
{
  const cur = { 'tx:a': { kind: 'tx', data: { amount: 100 } } };
  const known = {
    'tx:a': rec('tx:a', 'tx', { amount: 100 }, { u: 10, w: 'w1', rev: 3 }),
    'tx:b': rec('tx:b', 'tx', { amount: 200 }, { u: 20, w: 'w1', rev: 1 }),
  };
  const out = M.reconcile(cur, known, { writerId: 'w2', now: 100 });

  check('رکوردِ بدونِ تغییر دست‌نخورده می‌ماند', out['tx:a'].updatedAt === 10 && out['tx:a'].rev === 3);
  check('رکوردِ حذف‌شدهٔ محلی tombstone می‌شود', !!out['tx:b'].del);
  check('tombstone نویسنده و rev درست دارد', out['tx:b'].writerId === 'w2' && out['tx:b'].rev === 2);

  // تغییرِ محلی ⇒ فقط همان فیلد مهر می‌خورد
  const cur2 = { 'tx:a': { kind: 'tx', data: { amount: 150 } } };
  const out2 = M.reconcile(cur2, known, { writerId: 'w2', now: 200 });
  check('تغییرِ محلی مهر می‌خورد', out2['tx:a'].updatedAt === 200 && out2['tx:a'].rev === 4);
  check('دادهٔ تغییریافته ثبت می‌شود', out2['tx:a'].data.amount === 150);
  check('مهرِ فیلدِ تغییریافته تازه است', out2['tx:a'].fv.amount.u === 200);

  // رکوردِ تازه
  const out3 = M.reconcile({ 'tx:c': { kind: 'tx', data: {} } }, {}, { writerId: 'w2', now: 300 });
  check('رکوردِ تازه rev=1 می‌گیرد', out3['tx:c'].rev === 1 && out3['tx:c'].updatedAt === 300);

  // tombstoneِ ازپیش‌موجود نباید دوباره مهر بخورد
  const knownDel = { 'tx:d': rec('tx:d', 'tx', { amount: 5 }, { u: 50, w: 'w1', rev: 2, del: { u: 50, w: 'w1', t: 50 } }) };
  const out4 = M.reconcile({}, knownDel, { writerId: 'w2', now: 400 });
  check('tombstoneِ موجود دست‌نخورده می‌ماند', out4['tx:d'].del.u === 50 && out4['tx:d'].updatedAt === 50);

  // زنده‌شدنِ دوباره (undo)
  const out5 = M.reconcile({ 'tx:d': { kind: 'tx', data: { amount: 7 } } }, knownDel, { writerId: 'w2', now: 500 });
  check('رکوردِ حذف‌شده که برگشت زنده می‌شود', !out5['tx:d'].del && out5['tx:d'].updatedAt === 500);
  check('و rev جلو می‌رود', out5['tx:d'].rev === 3);
}

// ─────────────────────────────────────────────────────────────────────────
// ۵) ادغامِ سه‌طرفه — سطحِ رکورد
// ─────────────────────────────────────────────────────────────────────────
{
  const base = { 'tx:a': rec('tx:a', 'tx', { amount: 100, note: 'a' }, { u: 10, w: 'w1' }) };

  // فقط محلی عوض کرده
  const l = { 'tx:a': rec('tx:a', 'tx', { amount: 150, note: 'a' }, { u: 20, w: 'w2', fu: { amount: 20, note: 10 } }) };
  const r = { 'tx:a': rec('tx:a', 'tx', { amount: 100, note: 'a' }, { u: 10, w: 'w1' }) };
  let m = M.mergeRecords(l, r, base);
  check('تغییرِ یک‌طرفه حفظ می‌شود', m.records['tx:a'].data.amount === 150);
  check('و تعارضی گزارش نمی‌شود', m.conflicts.length === 0);

  // فقط طرفِ مقابل عوض کرده
  m = M.mergeRecords(r, l, base);
  check('تغییرِ یک‌طرفه از سمتِ مقابل هم حفظ می‌شود', m.records['tx:a'].data.amount === 150);

  // هر دو طرف فیلدهای متفاوت را عوض کرده‌اند ⇒ ادغامِ فیلد‌به‌فیلد
  const l2 = { 'tx:a': rec('tx:a', 'tx', { amount: 150, note: 'a' }, { u: 20, w: 'w2', fu: { amount: 20, note: 10 } }) };
  const r2 = { 'tx:a': rec('tx:a', 'tx', { amount: 100, note: 'b' }, { u: 30, w: 'w3', fu: { amount: 10, note: 30 } }) };
  m = M.mergeRecords(l2, r2, base);
  check('تغییرِ فیلدِ متفاوتِ هر طرف حفظ می‌شود (amount از محلی)',
    m.records['tx:a'].data.amount === 150);
  check('و (note از مقابل)', m.records['tx:a'].data.note === 'b');
  check('و تعارضی گزارش نمی‌شود', m.conflicts.length === 0);

  // هر دو طرف یک فیلدِ یکسان را عوض کرده‌اند ⇒ تعارضِ واقعی
  const l3 = { 'tx:a': rec('tx:a', 'tx', { amount: 150, note: 'a' }, { u: 20, w: 'w2', fu: { amount: 20, note: 10 } }) };
  const r3 = { 'tx:a': rec('tx:a', 'tx', { amount: 999, note: 'a' }, { u: 30, w: 'w3', fu: { amount: 30, note: 10 } }) };
  m = M.mergeRecords(l3, r3, base);
  check('تعارضِ واقعی گزارش می‌شود', m.conflicts.length === 1);
  check('فیلدِ تعارضی مشخص است', m.conflicts[0].field === 'amount');
  check('برنده، تازه‌ترین مهر است', m.records['tx:a'].data.amount === 999);
  check('و بقیهٔ فیلدها سالم می‌ماند', m.records['tx:a'].data.note === 'a');
  check('مقدارِ بازنده گم نمی‌شود (در alt نگه داشته می‌شود)',
    !!(m.records['tx:a'].alt && m.records['tx:a'].alt.amount &&
       m.records['tx:a'].alt.amount.some((a) => a.v === 150)));

  // برنده با مهر برابر ⇒ writerId تصمیم می‌گیرد (قطعی و هم‌سان بین دو دستگاه)
  const la = { 'tx:a': rec('tx:a', 'tx', { amount: 1 }, { u: 20, w: 'wB' }) };
  const ra = { 'tx:a': rec('tx:a', 'tx', { amount: 2 }, { u: 20, w: 'wA' }) };
  const m1 = M.mergeRecords(la, ra, base);
  const m2 = M.mergeRecords(ra, la, base);
  check('مهرِ برابر با writerId شکسته می‌شود (نه با ترتیبِ ورودی)',
    m1.records['tx:a'].data.amount === 1 && m2.records['tx:a'].data.amount === 1,
    m1.records['tx:a'].data.amount + '/' + m2.records['tx:a'].data.amount);
}

// ─────────────────────────────────────────────────────────────────────────
// ۶) خواصِ ادغام: idempotent و commutative
// ─────────────────────────────────────────────────────────────────────────
{
  const base = {
    'tx:a': rec('tx:a', 'tx', { amount: 100, note: 'a' }, { u: 10, w: 'w1' }),
    'tx:b': rec('tx:b', 'tx', { amount: 200, note: 'b' }, { u: 12, w: 'w1' }),
  };
  const l = {
    'tx:a': rec('tx:a', 'tx', { amount: 150, note: 'a' }, { u: 20, w: 'w2', fu: { amount: 20, note: 10 } }),
    'tx:c': rec('tx:c', 'tx', { amount: 300 }, { u: 21, w: 'w2' }),
  };
  const r = {
    'tx:b': rec('tx:b', 'tx', { amount: 250, note: 'b' }, { u: 30, w: 'w3', fu: { amount: 30, note: 12 } }),
    'tx:d': rec('tx:d', 'tx', { amount: 400 }, { u: 31, w: 'w3' }),
  };

  const m1 = M.mergeRecords(l, r, base);
  const m2 = M.mergeRecords(r, l, base);
  const keys = (o) => Object.keys(o.records).sort().join(',');
  check('ادغامِ رفت‌وبرگشتی همان مجموعهٔ رکوردها را می‌دهد', keys(m1) === keys(m2));
  const val = (m, id, k) => m.records[id] && m.records[id].data[k];
  check('مقدارها هم یکی می‌شوند (commutative)',
    val(m1, 'tx:a', 'amount') === val(m2, 'tx:a', 'amount') &&
    val(m1, 'tx:b', 'amount') === val(m2, 'tx:b', 'amount'));

  // idempotent: ادغام دوبارهٔ خروجی با ورودی
  const again = M.mergeRecords(m1.records, r, base);
  check('ادغام دوبارهٔ همان داده نتیجه را عوض نمی‌کند',
    again.records['tx:a'].data.amount === m1.records['tx:a'].data.amount &&
    again.records['tx:b'].data.amount === m1.records['tx:b'].data.amount);

  // هیچ تغییری گم نمی‌شود
  check('تغییرِ محلی گم نشد', m1.records['tx:a'].data.amount === 150);
  check('تغییرِ مقابل گم نشد', m1.records['tx:b'].data.amount === 250);
  check('رکوردِ تازهٔ محلی آمد', m1.records['tx:c'].data.amount === 300);
  check('رکوردِ تازهٔ مقابل آمد', m1.records['tx:d'].data.amount === 400);
}

// ─────────────────────────────────────────────────────────────────────────
// ۶‌ب) ادغامِ سه‌طرفه: هم‌زمانیِ دو طرف روی دو فیلدِ متفاوت (بدون base)
// ─────────────────────────────────────────────────────────────────────────
{
  // وقتی base نداریم، مهرِ هر فیلد تصمیم می‌گیرد — باز هم چیزی گم نمی‌شود
  const l = { 'tx:a': rec('tx:a', 'tx', { amount: 150, note: 'a' }, { u: 20, w: 'w2', fu: { amount: 20, note: 10 } }) };
  const r = { 'tx:a': rec('tx:a', 'tx', { amount: 100, note: 'b' }, { u: 30, w: 'w3', fu: { amount: 10, note: 30 } }) };
  const m = M.mergeRecords(l, r, null);
  check('بدونِ base هم هر دو فیلد حفظ می‌شوند',
    m.records['tx:a'].data.amount === 150 && m.records['tx:a'].data.note === 'b');
}

// ─────────────────────────────────────────────────────────────────────────
// ۷) tombstone و حذف
// ─────────────────────────────────────────────────────────────────────────
{
  const base = { 'tx:a': rec('tx:a', 'tx', { amount: 100 }, { u: 10, w: 'w1' }) };
  const l = { 'tx:a': rec('tx:a', 'tx', { amount: 100 }, { u: 20, w: 'w2', del: { u: 20, w: 'w2', t: 20 } }) };
  const r = { 'tx:a': rec('tx:a', 'tx', { amount: 100 }, { u: 10, w: 'w1' }) };

  // طرفِ مقابل دست‌نخورده ⇒ حذف می‌برد
  let m = M.mergeRecords(l, r, base);
  check('حذفِ محلی وقتی مقابل دست‌نخورده است می‌برد', !!m.records['tx:a'].del);

  // طرفِ مقابل بعد از حذف، رکورد را عوض کرده ⇒ تعارضِ حذف/ویرایش
  const r2 = { 'tx:a': rec('tx:a', 'tx', { amount: 123 }, { u: 30, w: 'w3', fu: { amount: 30 } }) };
  m = M.mergeRecords(l, r2, base);
  check('حذف در برابر ویرایشِ بعدتر ⇒ ویرایش برنده است', !m.records['tx:a'].del);
  check('و تعارض گزارش می‌شود', m.conflicts.length === 1 && m.conflicts[0].reason === 'delete-vs-edit');

  // هر دو حذف کرده‌اند
  const l3 = { 'tx:a': rec('tx:a', 'tx', { amount: 100 }, { u: 40, w: 'w2', del: { u: 40, w: 'w2', t: 40 } }) };
  m = M.mergeRecords(l3, l, base);
  check('حذفِ دوطرفه ⇒ حذف', !!m.records['tx:a'].del && m.conflicts.length === 0);

  // tombstone باید در دفترِ مشترک بماند تا حذف پخش شود
  check('tombstone در رکوردها می‌ماند', 'tx:a' in m.records);

  // حذفِ تازه‌تر در برابر ویرایشِ قدیمی‌تر ⇒ حذف برنده است
  const lNew = { 'tx:a': rec('tx:a', 'tx', { amount: 100 }, { u: 30, w: 'w2', fu: { amount: 10 }, del: { u: 30, w: 'w2', t: 30 } }) };
  const rOld = { 'tx:a': rec('tx:a', 'tx', { amount: 123 }, { u: 20, w: 'w3', fu: { amount: 20 } }) };
  m = M.mergeRecords(lNew, rOld, base);
  check('ویرایشِ قدیمی‌تر از حذف ⇒ حذف برنده است', !!m.records['tx:a'].del);

  // ویرایشِ تازه‌تر از حذف ⇒ رکورد زنده می‌شود (پیش‌تر هم تست شد)
}

// ─────────────────────────────────────────────────────────────────────────
// ۸) applyShared روی حالتِ برنامه
// ─────────────────────────────────────────────────────────────────────────
{
  const st = baseState({
    accounts: [{ id: 'a1', name: 'حساب من', currency: 'تومان', scope: 'shared', initial: 0, updatedAt: 1 }],
    transactions: [mkTx({ id: 't1', shared: true, amount: 100, split: [{ id: 'm1', w: 1, fixed: 0 }] })],
    members: [mkMember('m1', 'بابا')],
  });

  const recs = {
    'tx:t1': rec('tx:t1', 'tx', { amount: 250, shared: true, split: [{ id: 'm1', w: 1, fixed: 0 }], cur: 'تومان' }, { u: 20, w: 'w2', rev: 2 }),
    'tx:t2': rec('tx:t2', 'tx', { amount: 500, shared: true, split: [], cur: 'تومان' }, { u: 21, w: 'w2' }),
    'acct:a2': rec('acct:a2', 'acct', { name: 'حساب تازه', currency: 'تومان', scope: 'shared' }, { u: 22, w: 'w2' }),
    'member:m2': rec('member:m2', 'member', { name: 'ماما', weight: 1 }, { u: 23, w: 'w2' }),
    'plan:p1': rec('plan:p1', 'plan', { kind: 'loan', title: 'وام', shared: true, split: [] }, { u: 24, w: 'w2' }),
  };

  const rep = M.applyShared(st, recs);
  check('تراکنشِ موجود به‌روزرسانی می‌شود', st.transactions.find((t) => t.id === 't1').amount === 250);
  check('تراکنشِ تازه اضافه می‌شود', st.transactions.find((t) => t.id === 't2').amount === 500);
  check('حسابِ تازه اضافه می‌شود', st.accounts.find((a) => a.id === 'a2').scope === 'shared');
  check('عضوِ تازه اضافه می‌شود', st.members.find((m) => m.id === 'm2').name === 'ماما');
  check('طرحِ تازه اضافه می‌شود', st.installments.find((p) => p.id === 'p1').title === 'وام');
  check('گزارشِ added درست است', rep.added === 4, String(rep.added));

  // حذف با tombstone
  const st2 = baseState({
    accounts: [],
    transactions: [mkTx({ id: 't1', shared: true })],
    members: [mkMember('m1', 'بابا'), mkMember('m2', 'ماما')],
  });
  const recs2 = {
    'tx:t1': rec('tx:t1', 'tx', { amount: 100 }, { u: 30, w: 'w2', rev: 3, del: { u: 30, w: 'w2', t: 30 } }),
    'member:m2': rec('member:m2', 'member', { name: 'ماما' }, { u: 30, w: 'w2', rev: 3, del: { u: 30, w: 'w2', t: 30 } }),
  };
  const rep2 = M.applyShared(st2, recs2);
  check('تراکنشِ tombstoneشده از حالت پاک می‌شود', !st2.transactions.find((t) => t.id === 't1'));
  check('عضوِ tombstoneشده از حالت پاک می‌شود', !st2.members.find((m) => m.id === 'm2'));
  check('سهمِ عضوِ حذف‌شده از split پاک می‌شود', rep2.removedMembers.includes('m2'));

  const st3 = baseState({
    transactions: [mkTx({ id: 't1', shared: true, split: [{ id: 'm1', w: 1, fixed: 0 }, { id: 'm2', w: 1, fixed: 0 }] })],
    members: [mkMember('m1', 'بابا'), mkMember('m2', 'ماما')],
  });
  // فقط عضو tombstone شود تا تراکنش زنده بماند و split آن بررسی شود
  M.applyShared(st3, { 'member:m2': recs2['member:m2'] });
  const t1 = st3.transactions.find((t) => t.id === 't1');
  check('سهمِ حذف‌شده از splitِ تراکنش هم پاک می‌شود', !!t1 && t1.split.length === 1 && t1.split[0].id === 'm1');
}

// ─────────────────────────────────────────────────────────────────────────
// ۹) چرخهٔ کامل: دستگاهِ الف و ب
// ─────────────────────────────────────────────────────────────────────────
{
  // حالتِ اولیهٔ الف: یک تراکنشِ مشترک
  const A = baseState({
    accounts: [{ id: 'a1', name: 'مشترک', currency: 'تومان', scope: 'shared', initial: 0, updatedAt: 1 }],
    transactions: [mkTx({ id: 't1', shared: true, amount: 100, accountId: 'a1', split: [{ id: 'm1', w: 1, fixed: 0 }] })],
    members: [mkMember('m1', 'بابا'), mkMember('m2', 'ماما')],
  });

  // الف دفترِ مشترک را می‌سازد
  let book = M.emptyBook();
  const knownA = book.records;
  const recA = M.reconcile(M.extractShared(A), knownA, { writerId: 'wA', now: 1000 });
  book.records = recA;
  check('الف دو رکورد می‌سازد (تراکنش + حساب + …)', Object.keys(recA).length >= 3, String(Object.keys(recA).length));

  // ب وصل می‌شود: دفترِ الف را می‌گیرد و روی حالتِ خودش می‌نشاند
  const B = baseState({ members: [mkMember('m1', 'بابا'), mkMember('m2', 'ماما')] });
  M.applyShared(B, book.records);
  check('ب تراکنشِ الف را گرفت', B.transactions.find((t) => t.id === 't1').amount === 100);
  check('ب حسابِ مشترکِ الف را گرفت', B.accounts.find((a) => a.id === 'a1').scope === 'shared');

  // ب یک تراکنشِ تازه می‌سازد
  B.transactions.push(mkTx({ id: 't9', shared: true, amount: 700, accountId: 'a1', split: [{ id: 'm2', w: 1, fixed: 0 }] }));
  const recB = M.reconcile(M.extractShared(B), book.records, { writerId: 'wB', now: 2000 });

  // الف دفترِ ب را می‌گیرد
  const m = M.mergeRecords(book.records, recB, book.records);
  check('ادمغام بین‌دستگاهی بدونِ تعارض', m.conflicts.length === 0, JSON.stringify(m.conflicts));
  book.records = m.records;
  M.applyShared(A, book.records);
  check('الف تراکنشِ تازهٔ ب را گرفت', A.transactions.find((t) => t.id === 't9').amount === 700);
  check('الف تعدادِ درستِ تراکنش دارد', A.transactions.length === 2);

  // الف تراکنشِ مشترک را حذف می‌کند ⇒ tombstone ⇒ ب هم پاک می‌کند
  A.transactions = A.transactions.filter((t) => t.id !== 't1');
  const recA2 = M.reconcile(M.extractShared(A), book.records, { writerId: 'wA', now: 3000 });
  check('الف حذف را tombstone کرد', !!recA2['tx:t1'].del);
  book.records = M.mergeRecords(book.records, recA2, book.records).records;
  M.applyShared(B, book.records);
  check('ب تراکنشِ حذف‌شده را از دست داد', !B.transactions.find((t) => t.id === 't1'));
  check('ب تراکنشِ دیگر را نگه داشت', !!B.transactions.find((t) => t.id === 't9'));

  // حذفِ عضو ⇒ سهم‌ها پاک می‌شوند
  A.members = A.members.filter((m2) => m2.id !== 'm2');
  const recA3 = M.reconcile(M.extractShared(A), book.records, { writerId: 'wA', now: 4000 });
  book.records = M.mergeRecords(book.records, recA3, book.records).records;
  M.applyShared(B, book.records);
  check('ب عضوِ حذف‌شده را ندارد', !B.members.find((m2) => m2.id === 'm2'));
  check('و سهمِ او از splitِ تراکنشِ باقی‌مانده پاک شد',
    (B.transactions.find((t) => t.id === 't9').split || []).length === 0);
}

// ─────────────────────────────────────────────────────────────────────────
// ۱۰) مقایسهٔ دو دفتر و ابزارهای کمکی
// ─────────────────────────────────────────────────────────────────────────
{
  const a = { 'tx:1': rec('tx:1', 'tx', { amount: 1 }, { u: 1, w: 'w' }) };
  const b = { 'tx:1': rec('tx:1', 'tx', { amount: 1 }, { u: 99, w: 'w2' }) };
  check('دو دفترِ هم‌محتوا برابرند (مهر نباید مهم باشد)', M.recordsEqual(a, b));
  check('ولی «سخت» متفاوت‌اند (مهر فرق دارد)', !M.recordsIdentical(a, b));
  check('«سخت» برای دو دفترِ کاملاً یکسان true است', M.recordsIdentical(a, JSON.parse(JSON.stringify(a))));
  const c = { 'tx:1': rec('tx:1', 'tx', { amount: 2 }, { u: 1, w: 'w' }) };
  check('محتوای متفاوت ⇒ نابرابر', !M.recordsEqual(a, c));
  const d = { 'tx:1': rec('tx:1', 'tx', { amount: 1 }, { u: 1, w: 'w', del: { u: 5, w: 'w', t: 5 } }) };
  check('tombstone با دفترِ زنده برابر نیست', !M.recordsEqual(a, d));

  check('recId شناسه را namespaced می‌کند', M.recId('tx', 'abc') === 'tx:abc');
  check('kindOf نوع را برمی‌گرداند', M.kindOf('tx:abc') === 'tx');
  check('rawId شناسهٔ خام را برمی‌گرداند', M.rawId('tx:abc') === 'abc');
  check('rawId روی شناسهٔ بدونِ دونقطه کار می‌کند', M.rawId('abc') === 'abc');

  check('sameVal روی آرایه‌های تودرتو درست است', M.sameVal([1, { a: [2, 3] }], [1, { a: [2, 3] }]));
  check('sameVal تفاوتِ عمقی را می‌فهمد', !M.sameVal([1, { a: [2, 3] }], [1, { a: [2, 4] }]));

  check('cmpStamp زمان را مقایسه می‌کند', M.cmpStamp({ u: 2, w: 'a' }, { u: 1, w: 'z' }) === 1);
  check('cmpStamp برابریِ کامل را می‌فهمد', M.cmpStamp({ u: 2, w: 'a' }, { u: 2, w: 'a' }) === 0);
  check('cmpStamp با writerId می‌شکند', M.cmpStamp({ u: 2, w: 'b' }, { u: 2, w: 'a' }) === 1);

  const eb = M.emptyBook();
  check('دفترِ خالی ساختارِ درست دارد', eb.v === M.SHARED_VERSION && eb.kind === M.SHARED_FILE_KIND);
  check('دفترِ خالی رکوردی ندارد', Object.keys(eb.records).length === 0);
}

// ─────────────────────────────────────────────────────────────────────────
// ۱۱) حذفِ فیلد (null) و نشتِ null به حالتِ برنامه
// ─────────────────────────────────────────────────────────────────────────
{
  // فیلدی که محلی پاک کرده ⇒ مقدارِ null با مهرِ تازه
  const known = { 'tx:a': rec('tx:a', 'tx', { amount: 100, note: 'یادداشت' }, { u: 10, w: 'w1' }) };
  const cur = { 'tx:a': { kind: 'tx', data: { amount: 100 } } };
  const out = M.reconcile(cur, known, { writerId: 'w2', now: 200 });
  check('فیلدِ پاک‌شده مقدارِ null می‌گیرد', out['tx:a'].data.note === null);
  check('و مهرِ تازه دارد', out['tx:a'].fv.note.u === 200);
  check('و مقدارِ بقیه سالم است', out['tx:a'].data.amount === 100);

  // null نباید به حالتِ برنامه نشت کند ⇒ کلید باید پاک شود
  const st = baseState({
    transactions: [mkTx({ id: 't1', shared: true, amount: 100, note: 'یادداشت' })],
  });
  M.applyShared(st, { 'tx:t1': rec('tx:t1', 'tx', { amount: 100, note: null }, { u: 20, w: 'w2' }) });
  const t1 = st.transactions.find((t) => t.id === 't1');
  check('کلیدِ پاک‌شده از حالتِ برنامه حذف می‌شود', !('note' in t1), JSON.stringify(t1.note));
  check('و بقیهٔ فیلدها می‌مانند', t1.amount === 100);

  // حذفِ فیلد در برابر ویرایشِ طرفِ مقابل
  const l = { 'tx:a': rec('tx:a', 'tx', { amount: 100, note: null }, { u: 20, w: 'w2', fu: { amount: 10, note: 20 } }) };
  const r = { 'tx:a': rec('tx:a', 'tx', { amount: 100, note: 'متنِ تازه' }, { u: 30, w: 'w3', fu: { amount: 10, note: 30 } }) };
  const m = M.mergeRecords(l, r, { 'tx:a': rec('tx:a', 'tx', { amount: 100, note: 'یادداشت' }, { u: 10, w: 'w1' }) });
  check('ویرایشِ تازه‌تر، حذفِ فیلدِ محلی را می‌برد', m.records['tx:a'].data.note === 'متنِ تازه');
}

// ─────────────────────────────────────────────────────────────────────────
// ۱۲) تصمیمِ طراحی: `plan.split` اتمیک است، نه رویدادی
// ─────────────────────────────────────────────────────────────────────────
// «سهمِ خانواده» یک آرایهٔ کامل است ({id, w, fixed} برای هر عضو). اگر دو
// دستگاه هم‌زمان «سهمِ علی» و «سهمِ مری» را عوض کنند، ادغامِ عنصربه‌عنصر
// یک آرایهٔ نیم‌کاره می‌سازد که بدهیِ خانواده را غلط حساب می‌کند.
// تصمیم: `split` و `rows` مثلِ بقیهٔ فیلدها «اتمیک» می‌مانند — یکی برنده
// است و نسخهٔ بازنده در `alt` می‌ماند تا چیزی پاک نشود.
{
  const baseSplit = [
    { id: 'm1', w: 1, fixed: null },
    { id: 'm2', w: 1, fixed: null },
  ];
  const baseRec = rec('plan:p1', 'plan', { title: 'وام', shared: true, split: baseSplit }, { u: 10, w: 'w1' });

  // دستگاهِ الف: فقط سهمِ علی را عوض کرد
  const lSplit = [ { id: 'm1', w: 2, fixed: null }, { id: 'm2', w: 1, fixed: null } ];
  // دستگاهِ ب: فقط سهمِ مری را عوض کرد
  const rSplit = [ { id: 'm1', w: 1, fixed: null }, { id: 'm2', w: 3, fixed: null } ];

  const l = rec('plan:p1', 'plan', { title: 'وام', shared: true, split: lSplit }, { u: 20, w: 'wA' });
  const r = rec('plan:p1', 'plan', { title: 'وام', shared: true, split: rSplit }, { u: 30, w: 'wB' });
  const m = M.mergeRecords({ 'plan:p1': l }, { 'plan:p1': r }, { 'plan:p1': baseRec });

  const win = m.records['plan:p1'];
  check('ادغامِ `split` یکی را برنده می‌کند', win.data.split === lSplit || win.data.split === rSplit);
  check('و آرایهٔ نیم‌کاره نمی‌سازد', win.data.split.length === 2, JSON.stringify(win.data.split));

  // نسخهٔ بازنده باید در `alt` بماند تا کاربر بتواند ببیندش
  const altList = (win.alt && win.alt.split) || [];
  check('نسخهٔ بازنده در `alt` نگه داشته شد', altList.length === 1, JSON.stringify(win.alt));
  check('و دقیقاً یکی از دو آرایه است',
    altList.length === 1 && (M.sameVal(altList[0].v, lSplit) || M.sameVal(altList[0].v, rSplit)));

  // و تعارض گزارش شود
  check('و تعارض گزارش شد',
    m.conflicts.length === 1 && m.conflicts[0].field === 'split' && m.conflicts[0].reason === 'both-edited',
    JSON.stringify(m.conflicts));

  // اگر فقط یک طرف عوض کرده بود ⇒ بدونِ تعارض، همان برنده
  const onlyL = M.mergeRecords({ 'plan:p1': l }, { 'plan:p1': baseRec }, { 'plan:p1': baseRec });
  check('وقتی فقط یک طرف عوض کرده، تعارضی نیست', onlyL.conflicts.length === 0);
  check('و مقدارِ همان طرف می‌ماند', onlyL.records['plan:p1'].data.split === lSplit);

  // ویرایشِ یک فیلدِ دیگر نباید `split` را دست بزند
  // (در واقعیت، مهرِ `split` دست‌نخورده می‌ماند — همان‌طور که reconcile
  //  مهرِ قبلیِ فیلدهای دست‌نخورده را نگه می‌دارد)
  const other = rec('plan:p1', 'plan', { title: 'وامِ تازه', shared: true, split: baseSplit },
    { u: 40, w: 'wB', fu: { title: 40, shared: 40, split: 10 }, fw: { title: 'wB', shared: 'wB', split: 'w1' } });
  const m2 = M.mergeRecords({ 'plan:p1': l }, { 'plan:p1': other }, { 'plan:p1': baseRec });
  check('ویرایشِ `title` به `split` دست نمی‌زند', m2.records['plan:p1'].data.split === lSplit);
  check('و `title` تازه می‌آید', m2.records['plan:p1'].data.title === 'وامِ تازه');
}

R.done();