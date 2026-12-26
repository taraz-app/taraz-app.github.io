// تقسیمِ سهمِ خرجِ مشترک: وزنی و مبلغِ ثابت · snapshotِ مستقلِ هر رکورد ·
// سهم‌بندیِ طرح در سطحِ طرح (همهٔ قسط‌ها، حتی پرداخت‌شده‌ها) ·
// تبدیلِ صریحِ واحدِ مبلغِ ثابت (واحدِ حساب ⇄ واحدِ پایه).
//
// اجرا:  cd tools/harness && npm i && node split-test.mjs
import { bootApp, reporter, REPO } from './boot-app.mjs';

const R = reporter();
const { check } = R;

const seedState = {
  accounts: [
    { id: 'a1', name: 'کارت ملت', bank: 'بانک ملت', type: 'کارت بانکی', currency: 'تومان', initial: 0, scope: 'private', showBalance: false, updatedAt: 1 },
    { id: 'au', name: 'حساب دلار', bank: 'بانک ملت', type: 'کارت بانکی', currency: 'دلار', initial: 0, scope: 'private', showBalance: false, updatedAt: 2 },
  ],
  transactions: [],
  investments: [], debts: [], installments: [],
  budgets: {}, rates: { 'دلار': 1000 }, baseCurrency: 'تومان', calendar: 'jalali', bookId: '', members: [],
};

const app = await bootApp({ seed: { capital_app_v1: JSON.stringify(seedState) } });
const { window } = app;
const st = await import('file://' + REPO + '/js/state.js');
const fam = await import('file://' + REPO + '/js/family.js');
const forms = await import('file://' + REPO + '/js/forms.js');
const inst = await import('file://' + REPO + '/js/installments.js');
const jal = await import('file://' + REPO + '/js/jalali.js');

const M0 = jal.curMonthKey();
const isoOf = (mk, day) => {
  const [y, m] = String(mk).split('/').map(Number);
  const g = jal.toGregorian(y, m, day);
  return g[0] + '-' + String(g[1]).padStart(2, '0') + '-' + String(g[2]).padStart(2, '0');
};
const $ = (id) => window.document.getElementById(id);
const sheetHtml = () => ($('sheet') || {}).innerHTML || '';
const subHtml = () => app.subHtml();
const sum = (list) => list.reduce((s, x) => s + x.amount, 0);

const dad = fam.addMember('بابا', 2);
const mom = fam.addMember('مامان', 1);
const kid = fam.addMember('بچه', 1);
fam.famSetMe(dad.id);

// ── ۱. تقسیمِ وزنی: رفتارِ پیشین دست‌نخورده ────────────────────────────────
{
  const t = { id: 'w1', type: 'out', cat: 'need', amount: 400000, accountId: 'a1', note: 'خواربار', dateISO: isoOf(M0, 3), month: M0, updatedAt: 10, shared: true, split: [{ id: dad.id, w: 2 }, { id: mom.id, w: 1 }, { id: kid.id, w: 1 }] };
  st.state.transactions.push(t);
  const sh = fam.splitShares(t);
  check('تقسیمِ وزنی: ۲۰۰/۱۰۰/۱۰۰ هزار', sh.map((x) => x.amount).join(',') === '200000,100000,100000', sh.map((x) => x.amount).join(','));
  check('جمعِ سهم‌ها = کلِ مبلغ', sum(sh) === 400000, String(sum(sh)));
}

// ── ۲. سهمِ ثابت: اول ثابت، باقیمانده با وزن ────────────────────────────────
{
  const t = { id: 'f1', type: 'out', cat: 'need', amount: 1000000, accountId: 'a1', note: 'خرج ثابت', dateISO: isoOf(M0, 4), month: M0, updatedAt: 11, shared: true, split: [{ id: dad.id, w: 2, fixed: 300000 }, { id: mom.id, w: 1 }, { id: kid.id, w: 1 }] };
  st.state.transactions.push(t);
  const sh = fam.splitShares(t);
  check('سهمِ ثابت اول از کل کم می‌شود', sh[0].amount === 300000, String(sh[0].amount));
  check('باقیمانده با وزن پخش می‌شود (۳۵۰/۳۵۰)', sh[1].amount === 350000 && sh[2].amount === 350000, sh.map((x) => x.amount).join(','));
  check('جمعِ سهم‌ها = کلِ مبلغ', sum(sh) === 1000000, String(sum(sh)));
  check('نسبتِ سهمِ مامان درست است', st.memberShareRatio(t, mom.id) === 0.35, String(st.memberShareRatio(t, mom.id)));
  check('مصرف‌کننده‌ها هم سهمِ ثابت را دارند', st.memberShareOf(t, dad.id) === 300000, String(st.memberShareOf(t, dad.id)));
}

// ── ۳. سهمِ ثابت بیشتر از کل ⇒ به نسبت کم می‌شود ───────────────────────────
{
  const alloc = st.allocShares([{ id: dad.id, w: 0, fixed: 800000 }, { id: mom.id, w: 0, fixed: 500000 }], 1000000);
  check('مقدارِ اضافه گزارش می‌شود', alloc.over === 300000, String(alloc.over));
  check('سهمِ ثابت‌ها به نسبت کم می‌شود', alloc.shares[0].amount === 615384.62 && alloc.shares[1].amount === 384615.38, alloc.shares.map((x) => x.amount).join(','));
  check('جمعِ سهم‌ها = کلِ مبلغ', sum(alloc.shares) === 1000000, String(sum(alloc.shares)));
}

// ── ۴. گردکردن: مجموعِ سهم‌ها همیشه برابرِ کل ───────────────────────────────
{
  const alloc = st.allocShares([{ id: dad.id, w: 1 }, { id: mom.id, w: 1 }, { id: kid.id, w: 1 }], 100000);
  check('سه سهمِ مساوی: گردکردن روی سهمِ آخر', alloc.shares.map((x) => x.amount).join(',') === '33333.33,33333.33,33333.34', alloc.shares.map((x) => x.amount).join(','));
  check('جمع = کل', sum(alloc.shares) === 100000, String(sum(alloc.shares)));
  const mixed = st.allocShares([{ id: dad.id, w: 0, fixed: 33333.33 }, { id: mom.id, w: 1 }, { id: kid.id, w: 1 }], 100000);
  check('ترکیبِ ثابت و وزنی هم جمع = کل', sum(mixed.shares) === 100000, String(sum(mixed.shares)));
  check('باقیماندهٔ وزنی درست است', mixed.remainder === 66666.67, String(mixed.remainder));
  check('جمعِ سهمِ ثابت درست است', mixed.fixedTotal === 33333.33, String(mixed.fixedTotal));
}

// ── ۵. سهمِ ثابتِ صفر یعنی «مبلغِ ثابت ندارد» ⇒ وزنی ──────────────────────
{
  const alloc = st.allocShares([{ id: dad.id, w: 0, fixed: 0 }, { id: mom.id, w: 1 }], 100000);
  check('سهمِ ثابتِ صفر وزنی حساب می‌شود', alloc.shares[0].fixed === null && alloc.shares[0].amount === 100000, JSON.stringify(alloc.shares[0]));
}

// ── ۶. مهاجرت: رکوردِ مشترکِ قدیمی snapshotِ مستقل می‌گیرد ───────────────
{
  // یک رکوردِ قدیمی که «split» ندارد (مثلِ داده‌های پیش از این نسخه)
  st.state.transactions.push({ id: 'legacy1', type: 'out', cat: 'need', amount: 100000, accountId: 'a1', note: 'قدیمی', dateISO: isoOf(M0, 5), month: M0, updatedAt: 12, shared: true });
  check('رکوردِ قدیمی اولاً split نداشت', Array.isArray(st.state.transactions.find((t) => t.id === 'legacy1').split) === false);
  const changed = st.ensureSplitSnapshots();
  const legacy = st.state.transactions.find((t) => t.id === 'legacy1');
  check('مهاجرت رکوردِ قدیمی را snapshot کرد', Array.isArray(legacy.split) && legacy.split.length === 3, JSON.stringify(legacy.split));
  check('snapshot وزنِ روزِ ثبت را دارد', legacy.split.find((x) => x.id === dad.id).w === 2, JSON.stringify(legacy.split));
  check('مهاجرت تغییر را اعلام کرد', changed === true);
  check('مهاجبت دوباره کاری نمی‌کند', st.ensureSplitSnapshots() === false);
}

// ── ۷. تغییرِ وزن، رکوردهای ذخیره‌شده را عوض نمی‌کند ──────────────────────
{
  const legacy = st.state.transactions.find((t) => t.id === 'legacy1');
  const before = fam.shareOf(legacy, kid.id);
  fam.updateMember(kid.id, { weight: 10 });
  const after = fam.shareOf(legacy, kid.id);
  check('سهمِ رکوردِ قدیمی با عوض‌شدنِ وزن عوض نشد', before === after && before === 25000, before + '→' + after);
  // ولی پیش‌فرضِ تراکنش‌های تازه وزنِ جدید را می‌گیرد
  st.state.transactions.push({ id: 'fresh1', type: 'out', cat: 'need', amount: 100000, accountId: 'a1', note: 'تازه', dateISO: isoOf(M0, 6), month: M0, updatedAt: 13, shared: true, split: fam.defaultPlanSplit ? fam.defaultPlanSplit() : [] });
  const fresh = st.state.transactions.find((t) => t.id === 'fresh1');
  check('سهمِ رکوردِ تازه وزنِ جدید را دارد', Math.abs(fam.shareOf(fresh, kid.id) - 76923.08) < 0.1, String(fam.shareOf(fresh, kid.id)));
  fam.updateMember(kid.id, { weight: 1 });
}

// ── ۸. واحدِ مبلغِ ثابت: ذخیره به واحدِ پایه، تبدیلِ صریح ─────────────────
{
  // ۱ دلار = ۱۰۰۰ تومان ⇒ مبلغِ ۱۰۰ دلار = ۱۰۰٬۰۰۰ تومان
  const t = { id: 'u1', type: 'out', cat: 'need', amount: 100, accountId: 'au', note: 'خرید دلاری', dateISO: isoOf(M0, 7), month: M0, updatedAt: 14, shared: true, split: [{ id: dad.id, w: 0, fixed: 20000 }, { id: mom.id, w: 1 }] };
  st.state.transactions.push(t);
  const sh = fam.splitShares(t);
  check('مبلغِ ثابت به واحدِ پایه درست است', sh[0].amount === 20000, String(sh[0].amount));
  check('باقیمانده به واحدِ پایه درست است', sh[1].amount === 80000, String(sh[1].amount));
  check('جمع = کل به واحدِ پایه', sum(sh) === 100000, String(sum(sh)));
}

// ── ۹. رابطِ فرمِ تراکنش: وزنی ⇄ مبلغِ ثابت ──────────────────────────────
{
  forms.openTxForm(null, { full: true });
  await app.wait(60);
  $('txAmount').value = '1000000';
  $('txAccount').value = 'a1';
  $('txAccount').dispatchEvent(new window.Event('change', { bubbles: true }));
  await app.wait(30);
  window.eval('txSharedToggle()');
  await app.wait(30);
  window.eval('txOpenSplitSheet()');
  await app.wait(60);
  const html = subHtml();
  check('شیتِ تقسیم کلیدِ وزنی/ثابت دارد', /txSplitMode/.test(html) && /ثابت/.test(html), html.slice(0, 300));
  check('شیتِ تقسیم خلاصهٔ زنده دارد', /txSplitSum/.test(html));
  check('پیش‌نمایشِ سهمِ زنده هست', /txSplitLive_/.test(html));
  // همه وزنی: بابا ۲، مامان ۱، بچه ۱
  window.eval(`txSplitSet('${dad.id}', 2); txSplitSet('${mom.id}', 1); txSplitSet('${kid.id}', 1);`);
  await app.wait(30);
  const live0 = (window.document.getElementById('txSplitLive_' + dad.id) || {}).textContent || '';
  check('پیش‌نمایشِ زنده درصد را نشان می‌دهد', /۵۰٪/.test(live0), live0);
  // بابا را «ثابت» کن ⇒ سهمِ وزنیِ فعلیِ او (۵۰۰٬۰۰۰) می‌شود مبلغِ ثابت
  window.eval(`txSplitMode('${dad.id}', 'fixed')`);
  await app.wait(30);
  const live1 = (window.document.getElementById('txSplitLive_' + dad.id) || {}).textContent || '';
  check('با عوض‌کردنِ روش، سهمِ فعلی ثابت می‌شود', /ثابت/.test(live1) && /۵۰۰٬۰۰۰/.test(live1), live1);
  // مبلغِ ثابت را کم کن ⇒ بقیه بین مامان و بچه پخش می‌شود
  window.eval(`txSplitSet('${dad.id}', 300000)`);
  await app.wait(30);
  const live2 = (window.document.getElementById('txSplitLive_' + mom.id) || {}).textContent || '';
  check('باقیمانده با وزن پخش شد', /۳۵۰٬۰۰۰/.test(live2), live2);
  const sumHtml = (window.document.getElementById('txSplitSum') || {}).innerHTML || '';
  check('خلاصه، سهمِ ثابت و باقیمانده را نشان می‌دهد', /سهمِ ثابت/.test(sumHtml) && /باقیمانده/.test(sumHtml), sumHtml.slice(0, 300));
  // هشدارِ بیشتر از کل
  window.eval(`txSplitSet('${dad.id}', 1200000)`);
  await app.wait(30);
  const warnHtml = (window.document.getElementById('txSplitSum') || {}).innerHTML || '';
  check('هشدارِ «بیشتر از کل» می‌آید', /بیشتر است/.test(warnHtml), warnHtml.slice(0, 300));
  check('هشدار، نسبت‌کم‌شدنِ سهم‌ها را می‌گوید', /به نسبت کم می‌شوند/.test(warnHtml), warnHtml.slice(0, 300));
  // برگشت به وزنی
  window.eval(`txSplitMode('${dad.id}', 'weight')`);
  await app.wait(30);
  const live3 = (window.document.getElementById('txSplitLive_' + dad.id) || {}).textContent || '';
  check('برگشت به وزنی، سهمِ ثابت را برمی‌دارد', !/ثابت/.test(live3), live3);
  // ذخیرهٔ نهایی: وزنی
  window.eval(`txSplitSet('${dad.id}', 2); txSplitSet('${mom.id}', 1); txSplitSet('${kid.id}', 1);`);
  await app.wait(20);
  window.eval('txCloseSplitSheet()');
  await app.wait(30);
  $('txNote').value = 'خرجِ تستِ ثابت';
  const catBtn = window.document.querySelector('#txCats .chip');
  if (catBtn) catBtn.click();
  await app.wait(20);
  window.eval('saveTx()');
  await app.wait(80);
  const saved = st.state.transactions.find((t) => t.note === 'خرجِ تستِ ثابت');
  check('تراکنشِ مشترک ذخیره شد', !!saved, String(!!saved));
  check('سهمِ وزنی ذخیره شد', saved && saved.split.length === 3 && saved.split.every((x) => x.fixed == null), JSON.stringify(saved && saved.split));
  forms.cancelTxForm();
  await app.wait(30);
}

// ── ۱۰. ذخیرهٔ سهمِ ثابت در فرم (تبدیلِ واحد) ─────────────────────────────
{
  forms.openTxForm(null, { full: true });
  await app.wait(60);
  $('txAccount').value = 'au';
  $('txAccount').dispatchEvent(new window.Event('change', { bubbles: true }));
  await app.wait(40);
  $('txAmount').value = '100';
  window.eval('txSharedToggle()');
  await app.wait(30);
  window.eval('txOpenSplitSheet()');
  await app.wait(50);
  window.eval(`txSplitMode('${dad.id}', 'fixed')`);
  await app.wait(20);
  window.eval(`txSplitSet('${dad.id}', 20)`); // ۲۰ دلار
  await app.wait(30);
  window.eval(`txSplitSet('${mom.id}', 1); txSplitSet('${kid.id}', 1);`);
  await app.wait(20);
  window.eval('txCloseSplitSheet()');
  await app.wait(30);
  $('txNote').value = 'خرجِ دلاری';
  const catBtn2 = window.document.querySelector('#txCats .chip');
  if (catBtn2) catBtn2.click();
  await app.wait(20);
  window.eval('saveTx()');
  await app.wait(80);
  const saved = st.state.transactions.find((t) => t.note === 'خرجِ دلاری');
  check('تراکنشِ دلاری ذخیره شد', !!saved, String(!!saved));
  check('مبلغِ ثابت به واحدِ پایه ذخیره شد (۲۰ دلار = ۲۰٬۰۰۰ تومان)', saved && saved.split.find((x) => x.id === dad.id).fixed === 20000, JSON.stringify(saved && saved.split));
  const sh = fam.splitShares(saved);
  check('سهمِ ثابتِ بابا ۲۰٬۰۰۰ تومان', sh.find((x) => x.id === dad.id).amount === 20000, String(sh.find((x) => x.id === dad.id).amount));
  check('بقیه بین مامان و بچه پخش شد', sh.find((x) => x.id === mom.id).amount === 40000 && sh.find((x) => x.id === kid.id).amount === 40000, sh.map((x) => x.amount).join(','));
  forms.cancelTxForm();
  await app.wait(30);
}

// ── ۱۱. طرحِ اقساط: سهم در سطحِ طرح است و همهٔ قسط‌ها یک روش دارند ──────
{
  inst.openPlanForm(null);
  await app.wait(60);
  $('plTitle').value = 'قسطِ مشترکِ تست';
  $('plPer').value = '10000000';
  $('plCount').value = '3';
  $('plCat').value = 'need';
  window.eval('planSharedToggle()');
  await app.wait(40);
  window.eval('plOpenSplitSheet()');
  await app.wait(40);
  const html = subHtml();
  check('شیتِ تقسیمِ طرح کلیدِ وزنی/ثابت دارد', /plSplitMode/.test(html) && /ثابت/.test(html), html.slice(0, 300));
  window.eval(`plSplitSet('${dad.id}', 2); plSplitSet('${mom.id}', 1); plSplitSet('${kid.id}', 1);`);
  await app.wait(20);
  window.eval('plCloseSplitSheet()');
  await app.wait(30);
  window.eval('savePlan()');
  await app.wait(100);
  const plan = (st.state.installments || [])[0];
  check('طرح ساخته شد', !!plan, String((st.state.installments || []).length));
  check('سهمِ طرح در سطحِ طرح ذخیره شد', plan && plan.split.length === 3, JSON.stringify(plan && plan.split));

  // یک قسط را پرداخت کن ⇒ سندش از سهمِ طرح می‌خواند
  const row = plan.rows.find((r) => r.kind === 'pay');
  inst.payRow(plan.id, row.id, { accountId: 'a1', dateISO: isoOf(M0, 8), time: '10:00' });
  await app.wait(80);
  const rowTx = st.state.transactions.find((t) => t.planId === plan.id && t.planRowId === row.id);
  check('سندِ قسط ساخته شد', !!rowTx);
  check('سندِ قست سهمِ خودش را ندارد (منبعِ حقیقت: طرح)', rowTx && Array.isArray(rowTx.split) && rowTx.split.length === 0, JSON.stringify(rowTx && rowTx.split));
  const rowShares = fam.splitShares(rowTx);
  check('سهمِ قسط از طرح خوانده شد', rowShares.map((x) => x.amount).join(',') === '5000000,2500000,2500000', rowShares.map((x) => x.amount).join(','));

  // حالا سهمِ طرح را عوض کن ⇒ سهمِ قسطِ پرداخت‌شده هم عوض می‌شود
  plan.split = [{ id: dad.id, w: 0, fixed: 1000000 }, { id: mom.id, w: 1 }, { id: kid.id, w: 1 }];
  st.save();
  const rowShares2 = fam.splitShares(rowTx);
  check('تغییرِ سهمِ طرح، سهمِ قسطِ پرداخت‌شده را هم عوض کرد', rowShares2.map((x) => x.amount).join(',') === '1000000,4500000,4500000', rowShares2.map((x) => x.amount).join(','));

  // حذفِ عضو، سهمِ او را از طرح هم پاک می‌کند
  fam.removeMember(kid.id);
  check('حذفِ عضو، سهمش را از طرح هم پاک کرد', !plan.split.some((x) => x.id === kid.id), JSON.stringify(plan.split));
}

// ── ۱۲. رابطِ شیتِ طرح: پیش‌نمایش و خلاصه ────────────────────────────────
{
  inst.openPlanForm(null);
  await app.wait(60);
  $('plTitle').value = 'قسطِ دومِ تست';
  $('plPer').value = '1000000';
  $('plCount').value = '2';
  $('plCat').value = 'need';
  window.eval('planSharedToggle()');
  await app.wait(40);
  window.eval('plOpenSplitSheet()');
  await app.wait(40);
  window.eval(`plSplitSet('${dad.id}', 2); plSplitSet('${mom.id}', 1);`);
  await app.wait(20);
  const liveP = (window.document.getElementById('plSplitLive_' + dad.id) || {}).textContent || '';
  check('پیش‌نمایشِ طرح درصد را نشان می‌دهد', /۶۷٪/.test(liveP), liveP);
  window.eval(`plSplitMode('${dad.id}', 'fixed')`);
  await app.wait(30);
  const liveF = (window.document.getElementById('plSplitLive_' + dad.id) || {}).textContent || '';
  check('پیش‌نمایشِ طرح، سهمِ ثابت را نشان می‌دهد', /ثابت/.test(liveF), liveF);
  const sumP = (window.document.getElementById('plSplitSum') || {}).innerHTML || '';
  check('خلاصهٔ طرح، باقیمانده را نشان می‌دهد', /باقیمانده/.test(sumP), sumP.slice(0, 300));
  window.eval('plCloseSplitSheet()');
  await app.wait(20);
  window.eval('closeModal()');
  await app.wait(30);
}

// ── ۱۳. تغییرِ واحدِ پایه، سهمِ ثابت را هم تبدیل می‌کند ──────────────────
{
  const before = st.state.transactions.find((t) => t.id === 'u1').split.find((x) => x.id === dad.id).fixed;
  check('سهمِ ثابتِ اولیه ۲۰٬۰۰۰ است', before === 20000, String(before));
  // تبدیلِ واحدِ پایه: تومان ⇄ دلار (rate = ۱ دلار = ۱۰۰۰ تومان ⇒ newRate = ۱/۱۰۰۰)
  st.changeBaseCurrency('دلار', 1000);
  const after = st.state.transactions.find((t) => t.id === 'u1').split.find((x) => x.id === dad.id).fixed;
  check('سهمِ ثابت با واحدِ پایه تبدیل شد', Math.abs(after - 20) < 0.01, String(after));
  st.changeBaseCurrency('تومان', 0.001);
  const back = st.state.transactions.find((t) => t.id === 'u1').split.find((x) => x.id === dad.id).fixed;
  check('برگشت به تومان، سهم را برمی‌گرداند', Math.abs(back - 20000) < 1, String(back));
}

R.done(app.problems);
