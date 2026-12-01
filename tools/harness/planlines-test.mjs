// خریدِ قسطیِ چندقلمی: اقلام با قیمتِ نقدی، پخشِ هر قسط/سود/پیش‌پرداخت به نسبتِ
// اقلام، سندِ فاکتوریِ هر قسط، پاکتِ هر قلم، برگشتِ پولِ یک قلم، کم‌کردنِ قیمت و
// درِ «قسطی است» از فرمِ تراکنش — و دست‌نخورده ماندنِ طرح‌های تک‌قلمی/قدیمی.
//
// اجرا:  cd tools/harness && npm i && node planlines-test.mjs
import { bootApp, reporter, REPO } from './boot-app.mjs';

const R = reporter();
const { check } = R;

const seedState = {
  accounts: [
    { id: 'a1', name: 'کارت ملت', bank: 'بانک ملت', bankId: 'mellat', type: 'کارت بانکی', currency: 'تومان', initial: 0, last4: '1234', updatedAt: 1 },
    { id: 'a2', name: 'حساب ملی', bank: 'بانک ملی', bankId: 'melli', type: 'کارت بانکی', currency: 'تومان', initial: 0, last4: '4321', updatedAt: 2 },
  ],
  transactions: [], investments: [], debts: [], installments: [],
  budgets: {}, rates: {}, baseCurrency: 'تومان', calendar: 'jalali', bookId: '',
};

const app = await bootApp({ seed: { capital_app_v1: JSON.stringify(seedState) } });
const { window } = app;
const SOAK = (ms) => new Promise((r) => setTimeout(r, ms));
const st = await import('file://' + REPO + '/js/state.js');
const forms = await import('file://' + REPO + '/js/forms.js');
const inst = await import('file://' + REPO + '/js/installments.js');
const jal = await import('file://' + REPO + '/js/jalali.js');
const { toFa, fmt } = await import('file://' + REPO + '/js/utils.js');

const M0 = jal.curMonthKey();
const M1 = jal.shiftMonth(M0, 1);
const M2 = jal.shiftMonth(M0, 2);
const isoOf = (mk, day) => {
  const [y, m] = String(mk).split('/').map(Number);
  const g = jal.toGregorian(y, m, day);
  return g[0] + '-' + String(g[1]).padStart(2, '0') + '-' + String(g[2]).padStart(2, '0');
};
const TODAY = jal.isoToday();
const $ = (id) => window.document.getElementById(id);
const val = (id) => String(($(id) || {}).value == null ? '' : $(id).value);
const setVal = (id, v) => { const el = $(id); if (el) el.value = v; return !!el; };
const sheet = () => app.sheetHtml();
const txs = () => st.state.transactions;
const near = (a, b, eps = 0.02) => Math.abs(Number(a) - Number(b)) <= eps;
const rowTx = (p, rowId) => {
  const r = (p.rows || []).find((x) => x.id === rowId);
  return (r && txs().find((t) => t.id === r.txId)) || null;
};

st.state.budgets[M0] = { amount: 90000000, updatedAt: Date.now() };
st.state.budgets[M1] = { amount: 90000000, updatedAt: Date.now() };
st.state.budgets[M2] = { amount: 90000000, updatedAt: Date.now() };
st.save();

// ── ۱. فرمِ خریدِ قسطی: اقلام و پخشِ نسبت‌ها ───────────────────────────────
const PER = 12000000; // هر قسط (۳ قسط + ۲ میلیون پیش‌پرداخت = ۳۸ میلیون، ۳ میلیون بیشتر از نقدی ۳۵ میلیونی)
inst.openPlanForm();
check('دکمهٔ + تبِ اقساط فقط فرمِ وام را باز می‌کند', !$('plKind') && !!$('plPrincipal'), sheet().slice(0, 0));
check('فرمِ وام بخشِ اقلام را نشان نمی‌دهد', ($('plPurchaseBox') || {}).style.display === 'none');

inst.openPlanForm(null, { prefill: { title: 'خرید خانه', accountId: 'a1', dateISO: isoOf(M0, 5), lines: [
  { id: 'L1', name: 'یخچال', amount: 20000000, qty: 1, unitPrice: 20000000, cat: 'need', sub: 'home' },
  { id: 'L2', name: 'مبل', amount: 10000000, qty: 1, unitPrice: 10000000, cat: 'fun', sub: 'shopping' },
] } });
check('پیش‌فرض از روی اقلام، فرمِ خریدِ قسطی می‌شود', !!$('plLines') && !!$('plCash'), sheet().slice(0, 0));
check('اقلامِ پیش‌فرض در فرم نشستند', /یخچال/.test(sheet()) && /مبل/.test(sheet()));
check('قیمت نقدی از جمعِ اقلام پر و قفل شد', near(val('plCash'), 30000000) && $('plCash').readOnly, val('plCash'));

// قلمِ سوم از خودِ فرم و تغییرِ پاکتِ یک قلم
inst.plAddLine('need');
// شناسهٔ قلمِ تازه: از آخرین کارتِ رندر‌شده
const cards = window.document.querySelectorAll('#plLines .inv-line');
const newId = cards.length ? cards[cards.length - 1].getAttribute('data-id') : '';
check('قلمِ سوم به فرم اضافه شد', cards.length === 3 && !!newId, String(cards.length));
setVal('pllName_' + newId, 'فرش');
setVal('pllPrice_' + newId, '5000000');
setVal('pllQty_' + newId, '1');
inst.plSyncLine(newId, 'p');
check('قیمت × مقدار = مبلغِ قلم', near(val('pllAmt_' + newId), 5000000), val('pllAmt_' + newId));
setVal('pllCat_' + newId, 'need');
inst.plLineCatChanged(newId);
check('قیمت نقدی با قلم سوم به‌روز شد', near(val('plCash'), 35000000), val('plCash'));

setVal('plTitle', 'خرید خانه');
setVal('plCat', 'need');
setVal('plCount', '3');
setVal('plPer', String(PER));
setVal('plDown', '2000000');
setVal('plFirst', isoOf(M1, 5));
setVal('plBuyDate', isoOf(M0, 5));
inst.plRecalc();
const TOTAL = 2000000 + 3 * PER;
check('خلاصه، کلِ بازپرداخت و مازادِ نسبت به نقدی را نشان می‌دهد',
  near(TOTAL, 38000000) && /بیشتر می‌پردازی/.test(($('plSummary') || {}).textContent || '') && /۳٬۰۰۰٬۰۰۰/.test(($('plSummary') || {}).textContent || ''),
  ($('plSummary') || {}).textContent);

const before = txs().length;
inst.savePlan();
const plan = st.state.installments.find((x) => x.title === 'خرید خانه');
check('طرحِ خریدِ قسطی ساخته شد', !!plan, JSON.stringify(st.state.installments.map((x) => x.title)));
check('اقلام روی طرح ذخیره شدند', !!plan && plan.lines.length === 3, plan && String(plan.lines.length));
check('قیمت نقدیِ طرح = جمعِ اقلام', !!plan && near(plan.cashPrice, 35000000), plan && plan.cashPrice);

const instRows = (plan.rows || []).filter((r) => r.kind === 'pay');
const downRow = (plan.rows || []).find((r) => r.kind === 'down');
check('پیش‌پرداخت + سه قسط ساخته شد', instRows.length === 3 && !!downRow, String((plan.rows || []).length));

// ── ۲. پیش‌پرداخت: یک حرکتِ واقعی، تقسیم‌شده بین اقلام ────────────────────
const downTx = rowTx(plan, downRow.id);
check('سندِ پیش‌پرداخت ساخته شد', !!downTx && near(downTx.amount, 2000000), downTx && String(downTx.amount));
check('پیش‌پرداخت هم فاکتور است (به نسبتِ اقلام)', !!downTx && downTx.kind === 'invoice' && downTx.lines.length === 3, downTx && String(downTx.lines && downTx.lines.length));
check('سهمِ اقلامِ پیش‌پرداخت = ۲ میلیون و جمعش دقیق', !!downTx && near(downTx.lines.reduce((s, l) => s + l.amount, 0), 2000000), downTx && downTx.lines.map((l) => l.amount).join('+'));
check('هیچ قلمی در پیش‌پرداخت از بقیه بیشتر نیست (۲۰/۱۰/۵ میلیون)',
  !!downTx && near(downTx.lines[0].amount, 2000000 * 20 / 35) && near(downTx.lines[2].amount, 2000000 * 5 / 35),
  downTx && downTx.lines.map((l) => l.amount).join('+'));

// ── ۳. هر قسط = فاکتور، سهم‌ها دقیق، پاکتِ هر قلم ──────────────────────────
const r1 = instRows[0];
const r1tx = rowTx(plan, r1.id);
check('ردیفِ پرداخت‌نشده تراکنش ندارد', !r1tx);
inst.payRow(plan.id, r1.id, { dateISO: isoOf(M1, 5), time: '12:30' });
const t1 = rowTx(plan, r1.id);
check('قسطِ پرداخت‌شده سند گرفت', !!t1 && near(t1.amount, PER), t1 && String(t1.amount));
check('سندِ قسط فاکتور است، نه تراکنشِ ساده', !!t1 && t1.kind === 'invoice' && t1.lines.length === 3, t1 && String(t1.kind));
check('جمعِ اقلامِ قسط دقیقاً برابرِ مبلغِ قسط است', !!t1 && near(t1.lines.reduce((s, l) => s + l.amount, 0), PER, 0.005), t1 && t1.lines.reduce((s, l) => s + l.amount, 0));
check('سود هم به نسبتِ قیمتِ اقلام پخش شده', !!t1 && near(t1.lines[0].amount, PER * 20 / 35) && near(t1.lines[1].amount, PER * 10 / 35) && near(t1.lines[2].amount, PER * 5 / 35), t1 && t1.lines.map((l) => l.amount).join('+'));
check('پاکتِ هر قلم سرِ جایش است', !!t1 && t1.lines[0].cat === 'need' && t1.lines[1].cat === 'fun' && t1.lines[1].sub === 'shopping', t1 && t1.lines.map((l) => l.cat).join(','));
check('تراکنشِ قسط پاکتِ کلی ندارد (پاکت از اقلام)', !!t1 && !t1.cat);

// خرجِ ماه و پاکت‌ها = فقط سهمِ همان قلم‌ها (نه کلِ خرید یک‌جا)
const needM1 = st.catSpent(M1, 'need');
const funM1 = st.catSpent(M1, 'fun');
check('خرجِ پاکتِ ضروریاتِ ماه = سهمِ قلم‌های ضروری', near(needM1, PER * 25 / 35), needM1);
check('خرجِ پاکتِ تفریحِ ماه = سهمِ قلمِ تفریح', near(funM1, PER * 10 / 35), funM1);
check('جمعِ خرجِ ماه هیچ رقمی دوبار حساب نشده', near(st.spentIn(M0), 2000000, 0.02) && near(st.spentIn(M1), PER, 0.02), st.spentIn(M0) + ' / ' + st.spentIn(M1));

// موجودی: فقط پیش‌پرداخت + یک قسط از حساب کم شده (نه کلِ خرید)
check('موجودی حساب فقط به اندازهٔ پیش‌پرداخت + قسطِ پرداخت‌شده کم شده', near(st.accountCurrent(st.state.accounts[0]), -(2000000 + PER)), st.accountCurrent(st.state.accounts[0]));

// دفترچهٔ پاکت: قلم‌ها با نامِ خودشان می‌آیند
const items = st.pocketItems(M1, 'need');
check('قلم‌های فاکتور در دفترچهٔ پاکت با نامِ خودشان‌اند', items.some((x) => x.title === 'یخچال') && items.some((x) => x.title === 'فرش'), items.map((x) => x.title).join(','));
check('نام پاکتِ خریدِ یک‌جا در دفترچه نیست', !items.some((x) => x.title === 'خرید خانه'));

// ── ۴. برگشتِ پولِ «یک قلم» از همین قسط ────────────────────────────────────
const needBefore = st.catSpent(M1, 'need');
inst.openItemRefund(plan.id, r1.id);
await SOAK(200); // شیت از ماژولِ تراکنش‌ها می‌آید (import پویا)
check('شیتِ پس‌دادنِ یک قلم باز شد', !!$('piLine') && !!$('piAmount'), sheet().slice(0, 0));
const optCount = window.document.querySelectorAll('#piLine option').length;
check('گزینه‌ها فقط اقلامِ همان قسط‌اند', optCount === 3, String(optCount));
setVal('piLine', t1.lines[0].id);
forms.piLineChanged();
check('حداکثرِ همان قلم در همان قسط پیشنهاد شد', near(val('piAmount'), t1.lines[0].amount), val('piAmount'));
setVal('piAmount', '3000000');
setVal('piDate', isoOf(M1, 20));
setVal('piTime', '09:05');
forms.saveLineRefund();
const lineRef = txs().find((x) => x.refund && x.refundLine === t1.lines[0].id);
check('سندِ برگشت با نشانیِ همان قلم ثبت شد', !!lineRef && lineRef.refundOf === t1.id && near(lineRef.amount, 3000000), lineRef && String(lineRef.amount));
check('ساعت و تاریخِ برگشت همان است که نوشتم', !!lineRef && lineRef.time === '09:05' && lineRef.dateISO === isoOf(M1, 20), lineRef && lineRef.time);
check('خرجِ همان قلم به اندازهٔ برگشت کم شد', near(st.catSpent(M1, 'need'), needBefore - 3000000), st.catSpent(M1, 'need'));
check('سهمِ بقیهٔ قلم‌ها دست نخورد', near(st.catSpent(M1, 'fun'), funM1), st.catSpent(M1, 'fun'));
const lm = st.invoiceLineRemain(t1);
check('ماندهٔ همان قلم دقیق است', near(lm.get(t1.lines[0].id), t1.lines[0].amount - 3000000), lm.get(t1.lines[0].id));
check('ماندهٔ بقیهٔ اقلام کامل است', near(lm.get(t1.lines[1].id), t1.lines[1].amount), lm.get(t1.lines[1].id));
check('برگشتِ یک قلم کلِ فاکتور را «برگشت‌خورده» نمی‌کند', !st.isReversed(t1) && near(st.spendRatio(t1), 1 - 3000000 / PER), st.spendRatio(t1));
check('دفترچهٔ پاکت مبلغِ کم‌شدهٔ همان قلم را نشان می‌دهد', near((st.pocketItems(M1, 'need').find((x) => x.title === 'یخچال') || {}).amount || 0, t1.lines[0].amount - 3000000), JSON.stringify((st.pocketItems(M1, 'need').find((x) => x.title === 'یخچال') || {}).amount));

// سقف: بیشتر از ماندهٔ همان قلم نمی‌شود
inst.openItemRefund(plan.id, r1.id);
await SOAK(200);
setVal('piLine', t1.lines[0].id);
forms.piLineChanged();
setVal('piAmount', String(t1.lines[0].amount));
forms.saveLineRefund();
check('برگشتِ بیشتر از ماندهٔ قلم رد می‌شود', txs().filter((x) => x.refund && x.refundLine).length === 1 && /بیشتر است/.test(app.toasts().join(' ')), app.toasts().join('|'));
window.closeModal();

// برگشتِ کاملِ همان قلم: از خرج بیرون می‌رود ولی بقیهٔ فاکتور می‌ماند
inst.openItemRefund(plan.id, r1.id);
await SOAK(200);
setVal('piLine', t1.lines[0].id);
forms.piLineChanged();
forms.saveLineRefund();
const lm2 = st.invoiceLineRemain(t1);
check('برگشتِ کاملِ یک قلم، فقط همان قلم را صفر می‌کند', lm2.get(t1.lines[0].id) === 0 && lm2.get(t1.lines[2].id) > 0, [...lm2.values()].join(','));

// ── ۵. کم‌کردنِ قیمتِ یک قلم: اقساطِ باقی‌مانده به نسبت کم می‌شوند ─────────
const remainBefore = inst.planStats(plan).remain;
const paidRowTotal = inst.rowTotal(instRows[0]);
inst.openPlanItems(plan.id);
check('صفحهٔ اقلام فرمِ خودش را دارد', !!$('plLines') && window.document.querySelectorAll('#plLines .inv-line').length === 3, sheet().slice(0, 0));
const cards2 = window.document.querySelectorAll('#plLines .inv-line');
const fridgeId = cards2[0].getAttribute('data-id');
setVal('pllAmt_' + fridgeId, '15000000');
inst.plSyncLine(fridgeId, 'a');
inst.savePlanItems(plan.id);
const p2 = st.state.installments.find((x) => x.id === plan.id);
check('قیمتِ قلمِ کم‌شده ذخیره شد', near(p2.lines[0].amount, 15000000), p2.lines[0].amount);
check('قیمت نقدیِ طرح با اقلام هماهنگ شد', near(p2.cashPrice, 30000000), p2.cashPrice);
check('قسط‌های باقی‌مانده به اندازهٔ کم‌شدن، کمتر شدند', near(inst.planStats(p2).remain, remainBefore - 5000000, 0.05), inst.planStats(p2).remain + ' / ' + remainBefore);
check('قسطِ پرداخت‌شده دست نخورد', near(inst.rowTotal(instRows[0]), paidRowTotal), inst.rowTotal(instRows[0]));
check('قسطِ بعدی هنوز تراکنش ندارد', !rowTx(p2, instRows[1].id));
inst.payRow(p2.id, instRows[1].id, { dateISO: isoOf(M2, 5) });
const t2b = rowTx(p2, instRows[1].id);
check('سندِ قسطِ دوم هم فاکتور است', !!t2b && t2b.kind === 'invoice' && t2b.lines.length === 3, t2b && String(t2b.kind));
check('سهمِ اقلامِ قسطِ دوم با قیمت‌های تازه هماهنگ است', !!t2b && near(t2b.lines[0].amount, inst.rowTotal(instRows[1]) * 15 / 30), t2b && t2b.lines[0].amount);
check('جمعِ اقلامِ قسطِ دوم دقیقاً مبلغِ قسط است', !!t2b && near(t2b.lines.reduce((s, l) => s + l.amount, 0), inst.rowTotal(instRows[1]), 0.005), t2b && t2b.lines.reduce((s, l) => s + l.amount, 0));

// ── ۶. طرحِ تک‌قلمی/بدونِ اقلام: هیچ تغییری نمی‌کند ────────────────────────
const legacy = {
  id: 'legacy1', kind: 'purchase', mode: 'purchase', title: 'گوشی', accountId: 'a1', cat: 'need', badDebt: false, sub: '',
  note: '', createdISO: TODAY, updatedAt: Date.now(), cashPrice: 12000000, disburseTxId: null, disburseAccountId: '', principal: 0,
  rows: [
    { id: 'lg0', kind: 'down', dueISO: isoOf(M0, 2), amount: 2000000, interest: 0, penalty: 0, paidISO: isoOf(M0, 2), noTx: true },
    { id: 'lg1', kind: 'pay', dueISO: isoOf(M1, 2), amount: 3000000, interest: 0, penalty: 0, paidISO: null },
  ],
};
st.state.installments.push(legacy);
st.save();
inst.payRow('legacy1', 'lg1', { dateISO: isoOf(M1, 2), time: '10:00' });
const lgTx = rowTx(legacy, 'lg1');
check('طرحِ قدیمی همچنان تراکنشِ ساده می‌سازد', !!lgTx && lgTx.kind === 'simple' && !lgTx.lines, lgTx && String(lgTx.kind));
check('طرحِ قدیمی پاکتِ کلی را نگه می‌دارد', !!lgTx && lgTx.cat === 'need');
check('طرحِ قدیمی اقلام نمی‌گیرد', !legacy.lines);
inst.openPlanForm(legacy);
inst.savePlan();
check('ویرایشِ مشخصاتِ طرحِ قدیمی اقلام نمی‌سازد', !legacy.lines && near(legacy.cashPrice, 12000000), legacy.cashPrice);

// تبِ اقساط: دکمهٔ جدید فقط وام؛ خریدِ قسطی از فرمِ تراکنش
window.closeModal();
const instHtml = inst.installmentsSection();
check('تبِ اقساط دکمهٔ «وام جدید» دارد', /وام جدید/.test(instHtml) && /openPlanForm\(\)/.test(instHtml), instHtml.slice(0, 0));
check('بخشِ اقساط هنوز همهٔ طرح‌ها را نشان می‌دهد', /خرید خانه/.test(instHtml) && /گوشی/.test(instHtml));
check('دکمهٔ «وام / خرید قسطی جدید» برداشته شد', !/وام \/ خرید قسطی جدید/.test(instHtml));
// ── ۷. «قسطی است» از فرمِ تراکنش ──────────────────────────────────────────
const txCountBefore = txs().length;
forms.openTxForm(null, { full: true });
check('دکمهٔ «قسطی است» در فرمِ خرجِ ساده هست', !!$('txInstallBtn') && $('txInstallBtn').style.display !== 'none', sheet().slice(0, 0));
setVal('txNote', 'فروشگاه رفاه');
setVal('txAmount', '12000000');
const outBtn = window.document.querySelector('#txTypeSeg button[data-t="out"]');
if (outBtn) forms.setTxType(outBtn);
const chip = window.document.querySelector('#txCats .chip[data-cat="fun"]');
if (chip) window.setTxCat(chip);
window.txToInstallmentPlan();
await SOAK(400); // import پویا + رندرِ شیت

check('«قسطی است» فرمِ خریدِ قسطی را با همان عنوان باز کرد', val('plTitle') === 'فروشگاه رفاه' && !!$('plLines'), val('plTitle'));
check('سندِ تراکنش ذخیره نشد (حساب کم نشد)', txs().length === txCountBefore, String(txs().length - txCountBefore));
const preCard = window.document.querySelector('#plLines .inv-line');
const preCardId = preCard ? preCard.getAttribute('data-id') : '';
check('قلمِ تک‌قلمی با پاکتِ انتخابی و مبلغِ همان تراکنش آمد',
  !!preCard && near(val('pllAmt_' + preCardId), 12000000) && val('pllCat_' + preCardId) === 'fun',
  val('pllAmt_' + preCardId) + ' / ' + val('pllCat_' + preCardId));
check('پاکتِ فرم هم همان است', val('plCat') === 'fun', val('plCat'));
setVal('plCount', '2');
setVal('plPer', '6500000');
setVal('plFirst', isoOf(M1, 10));
inst.savePlan();
const pre2 = st.state.installments.find((x) => x.title === 'فروشگاه رفاه');
check('طرحِ تک‌قلمی هم سندِ فاکتوری می‌گیرد', !!pre2 && !!pre2.lines);
inst.payRow(pre2.id, pre2.rows[0].id, { dateISO: isoOf(M1, 10) });
const pt = rowTx(pre2, pre2.rows[0].id);
check('تک‌قلمی: فاکتورِ یک‌قلمی با همان پاکت', !!pt && pt.kind === 'invoice' && pt.lines.length === 1 && pt.lines[0].cat === 'fun', pt && JSON.stringify(pt.lines));

// بدونِ اقلام/مبلغ، «قسطی است» اعتراض می‌کند و چیزی نمی‌سازد
forms.openTxForm(null, { full: true });
setVal('txAmount', '');
window.txToInstallmentPlan();
check('بدونِ مبلغ، «قسطی است» چیزی نمی‌سازد', !!$('txAmount') && /مبلغ/.test(app.toasts().join(' ')), app.toasts().join('|'));

// ── ۸. انصراف از خرید: برگشت به نسبتِ همان اقلام ─────────────────────────
window.closeModal();
const nBefore = txs().length;
const plan3 = pre2;
const funBeforeCancel = st.catSpent(M1, 'fun');
inst.openPlanCancel(plan3.id);
check('شیتِ انصراف باز شد', !!$('pcAmount'), sheet().slice(0, 0));
setVal('pcAmount', String(pt.amount));
inst.savePlanCancel();
const back = txs().filter((x) => x.refund && x.cancelOf === plan3.id);
check('انصراف برای قسطِ پرداخت‌شده سندِ برگشت ساخت', back.length === 1 && near(back[0].amount, pt.amount), String(back.length));
check('پاکتِ همان قلم دقیقاً به اندازهٔ همان قسط برنگشت', near(st.catSpent(M1, 'fun'), funBeforeCancel - pt.amount), st.catSpent(M1, 'fun') + ' / ' + (funBeforeCancel - pt.amount));

// بدونِ پاکت: «قسطی است» کاربر را به صفحهٔ ۲ می‌برد و چیزی نمی‌سازد
window.closeModal();
forms.openTxForm(null, { full: true });
setVal('txNote', 'بدونِ پاکت');
setVal('txAmount', '5000000');
const outBtnx = window.document.querySelector('#txTypeSeg button[data-t="out"]');
if (outBtnx) forms.setTxType(outBtnx);
const nPlanBefore = st.state.installments.length;
window.txToInstallmentPlan();
check('بدونِ پاکت، «قسطی است» به انتخابِ پاکت راهنمایی می‌کند', $('txStep2').style.display !== 'none' && st.state.installments.length === nPlanBefore, $('txStep2').style.display);

// ── ۹. پس دادنِ یک قلم از یک فاکتورِ معمولی (بی‌ارتباط با اقساط) ───────────
window.closeModal();
const inv = { id: 'inv1', type: 'out', kind: 'invoice', cat: null, sub: '', accountId: 'a1', amount: 9000000, note: 'سوپرمارکت', dateISO: isoOf(M1, 18), time: '11:00', month: M1, updatedAt: Date.now(), lines: [
  { id: 'il1', name: 'برنج', unitPrice: 5000000, qty: 1, unit: 'کیلو', amount: 5000000, gross: 5000000, disc: 0, cat: 'need', sub: 'grocery', reflect: '' },
  { id: 'il2', name: 'شیرینی', unitPrice: 4000000, qty: 1, unit: '', amount: 4000000, gross: 4000000, disc: 0, cat: 'fun', sub: 'eatout', reflect: '' },
] };
txs().push(inv); st.save();
const needBefore2 = st.catSpent(M1, 'need');
const funBefore2 = st.catSpent(M1, 'fun');
forms.openLineRefund(inv.id);
check('فاکتورِ معمولی هم شیتِ برگشتِ یک قلم دارد', !!$('piLine') && window.document.querySelectorAll('#piLine option').length === 2, String(window.document.querySelectorAll('#piLine option').length));
setVal('piLine', 'il2');
forms.piLineChanged();
check('حداکثرِ قلمِ انتخابی پیشنهاد شد', near(val('piAmount'), 4000000), val('piAmount'));
setVal('piAmount', '1500000');
forms.saveLineRefund();
check('برگشتِ یک قلمِ فاکتور فقط همان پاکت را کم کرد', near(st.catSpent(M1, 'fun'), funBefore2 - 1500000) && near(st.catSpent(M1, 'need'), needBefore2), st.catSpent(M1, 'fun') + ' / ' + st.catSpent(M1, 'need'));
check('سندِ برگشتِ فاکتور به همان قلم بسته است', txs().some((x) => x.refund && x.refundOf === inv.id && x.refundLine === 'il2'));

// ── ۱۰. ترجمه: رشته‌های تازه انگلیسی دارند ────────────────────────────────
const { t: tt } = await import('file://' + REPO + '/js/i18n.js');
const en = (await import('file://' + REPO + '/i18n/en-ui.js')).default;
const mustEn = ['قسطی است', 'پس دادنِ یک قلم', 'اقلام ذخیره شد', 'ذخیرهٔ اقلام', 'افزودن قلم', 'کدام قلم برگشت؟', 'این خرید را با اقساط ثبت کن'];
check('رشته‌های تازه در دیکشنری انگلیسی هست', mustEn.every((k) => !!en[k] && !/[\u0600-\u06FF]/.test(en[k])), mustEn.filter((k) => !en[k] || /[\u0600-\u06FF]/.test(en[k])).join(','));

R.done(app.problems);
