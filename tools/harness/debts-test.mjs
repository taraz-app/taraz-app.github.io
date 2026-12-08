// واحد پولِ طلب/بدهی: انتخابِ واحد مستقل از حساب (بدونِ حساب هم)، ذخیره روی خودِ مورد،
// تبدیل هنگام اتصال به حسابِ دیگر، هشدارِ نرخِ ثبت‌نشده، و سازگاریِ رکوردهای قدیمی.
//
// اجرا:  cd tools/harness && npm i && node debts-test.mjs
import { bootApp, reporter, REPO } from './boot-app.mjs';

const R = reporter();
const { check } = R;

const seedState = {
  accounts: [
    { id: 'a1', name: 'کارت ملت', bank: 'بانک ملت', bankId: 'mellat', type: 'کارت بانکی', currency: 'تومان', initial: 0, last4: '1234', updatedAt: 1 },
    { id: 'a2', name: 'حساب دلاری', bank: '', type: 'سایر', currency: 'دلار', initial: 0, updatedAt: 2 },
  ],
  transactions: [], investments: [], debts: [], installments: [],
  budgets: {}, rates: { 'دلار': 100000 }, baseCurrency: 'تومان', calendar: 'jalali', bookId: '',
};

const app = await bootApp({ seed: { capital_app_v1: JSON.stringify(seedState) } });
const { window } = app;
const st = await import('file://' + REPO + '/js/state.js');
const debts = await import('file://' + REPO + '/js/debts.js');
const jal = await import('file://' + REPO + '/js/jalali.js');
const $ = (id) => window.document.getElementById(id);
const val = (id) => String(($(id) || {}).value == null ? '' : $(id).value);
const setVal = (id, v) => { const el = $(id); if (el) el.value = v; return !!el; };
const sheet = () => app.sheetHtml();
const txs = () => st.state.transactions;
const near = (a, b, eps = 0.02) => Math.abs(Number(a) - Number(b)) <= eps;
const M0 = jal.curMonthKey();
const isoOf = (mk, day) => {
  const [y, m] = String(mk).split('/').map(Number);
  const g = jal.toGregorian(y, m, day);
  return g[0] + '-' + String(g[1]).padStart(2, '0') + '-' + String(g[2]).padStart(2, '0');
};

// ── ۱. بدونِ حساب: واحد قابلِ تغییر است ───────────────────────────────────
debts.openDebtForm();
check('فرم کادرِ واحد پول دارد', !!$('dCur'), sheet().slice(0, 0));
check('گزینه‌های واحد پول پر است', window.document.querySelectorAll('#dCur option').length > 5, String(window.document.querySelectorAll('#dCur option').length));
setVal('dAccount', '');
window.syncDebtAmountLabel();
setVal('dCur', 'دلار');
debts.debtCurChanged();
check('واحد به دلار عوض شد', val('dCur') === 'دلار', val('dCur'));
check('برچسبِ مبلغ با واحدِ تازه', /دلار/.test(($('dAmountLbl') || {}).textContent || ''), ($('dAmountLbl') || {}).textContent);
setVal('dPerson', 'علی');
setVal('dAmount', '1500');
setVal('dDate', isoOf(M0, 10));
setVal('dDue', isoOf(M0, 20));
debts.saveDebt();
const d1 = st.state.debts.find((x) => x.person === 'علی');
check('مورد با واحدِ دلار ذخیره شد', !!d1 && d1.currency === 'دلار', d1 && d1.currency);
check('بدونِ حساب، تراکنشی ساخته نشد', d1 && !d1.txId && txs().length === 0, String(txs().length));
check('واحدِ نمایشی همان دلار است', !!d1 && debts.debtCurrency(d1) === 'دلار', d1 && debts.debtCurrency(d1));
{
  debts.renderDebts();
  const html = ($('debtsContent') || {}).innerHTML || '';
  check('کارتِ بدهی واحدِ دلار را نشان می‌دهد', /دلار/.test(html), html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 90));
  check('معادلِ تومانیِ ردیف با نرخِ روز نشان داده می‌شود', /≈/.test(html), html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 120));
}

// ── ۲. واحدِ دلاری + اتصال به حسابِ تومانی: تبدیل با نرخ ──────────────────
debts.openDebtForm(d1);
check('فرمِ ویرایش همان واحد را نشان می‌دهد', val('dCur') === 'دلار', val('dCur'));
setVal('dAccount', 'a1');
window.syncDebtAmountLabel();
check('انتخاب حساب، واحدِ دستی را خراب نمی‌کند', val('dCur') === 'دلار', val('dCur'));
check('معادلِ حساب پیش از ذخیره نشان داده می‌شود', /۱۵۰٬۰۰۰٬۰۰۰/.test(($('dCurConvHint') || {}).innerHTML || ''), ($('dCurConvHint') || {}).innerHTML);
debts.saveDebt();
const d1b = st.state.debts.find((x) => x.id === d1.id);
const open1 = txs().find((t) => t.debtId === d1.id && t.type === 'out');
check('تراکنشِ قرض به واحدِ حساب (تومان) ساخته شد', !!open1 && near(open1.amount, 150000000), open1 && String(open1.amount));
check('مبلغِ خودِ مورد همچنان دلاری ماند', near(d1b.amount, 1500) && d1b.currency === 'دلار', d1b.amount + ' ' + d1b.currency);
check('پاکتِ تراکنش قرض است', !!open1 && open1.cat === 'loan');

// ── ۳. حسابِ هم‌واحد: بدونِ تبدیل ─────────────────────────────────────────
const d2 = { id: 'd2', person: 'سارا', amount: 800, kind: 'out', currency: 'دلار', accountId: 'a2', payments: [], createdISO: isoOf(M0, 11), dueISO: isoOf(M0, 25), note: '', updatedAt: Date.now() };
st.state.debts.push(d2);
st.save();
debts.openDebtForm(d2);
debts.saveDebt();
const tx2 = txs().find((t) => t.debtId === 'd2');
check('حسابِ دلاری: مبلغ بدونِ تبدیل ثبت می‌شود', !!tx2 && near(tx2.amount, 800), tx2 && String(tx2.amount));
check('نوعِ تراکنشِ بدهیِ من «درآمد» است', !!tx2 && tx2.type === 'in');

// ── ۴. پرداختِ جزئی: مبلغِ پرداخت هم به واحدِ حساب می‌رود ──────────────────
debts.settleDebt('d2');
setVal('spAmount', '400');
setVal('spDate', isoOf(M0, 15));
setVal('spAcc', 'a2');
debts.addDebtPayment('d2');
const payTx = txs().find((t) => t.debtId === 'd2' && t.type === 'out');
check('پرداختِ جزئی به واحدِ حسابِ خودش ثبت شد', !!payTx && near(payTx.amount, 400), payTx && String(payTx.amount));
check('مانده به واحدِ خودِ مورد است', near(debts.debtRemaining(d2), 400), debts.debtRemaining(d2));

// ── ۵. نرخِ ثبت‌نشده: هشدار و بدونِ تراکنش ────────────────────────────────
st.state.debts.push({ id: 'd3', person: 'رضا', amount: 300, kind: 'in', currency: 'یورو', accountId: 'a1', payments: [], createdISO: isoOf(M0, 12), dueISO: isoOf(M0, 28), note: '', updatedAt: Date.now() });
st.save();
const d3 = st.state.debts.find((x) => x.id === 'd3');
let before = txs().length;
debts.openDebtForm(d3);
check('هشدارِ نرخ برای واحدِ بدونِ نرخ دیده می‌شود', ($('dCurRateHint') || {}).style.display !== 'none' && /نرخ/.test(($('dCurRateHint') || {}).textContent || ''), ($('dCurRateHint') || {}).textContent);
debts.saveDebt();
check('بدونِ نرخ تراکنشی ساخته نمی‌شود', txs().length === before, String(txs().length - before));
check('مورد سرِ جایش می‌ماند', !!st.state.debts.find((x) => x.id === 'd3'));
check('پیامِ روشن برای گذاشتنِ نرخ می‌آید', app.toasts().some((t) => /نرخ/.test(t)), app.toasts().join(' | '));
check('فرم باز می‌ماند تا کاربر نرخ را بگذارد', !!$('dAmount'));

// ── ۶. سازگاری: رکوردِ قدیمی بدونِ currency از حساب پیروی می‌کند ──────────
st.state.debts.push({ id: 'd4', person: 'قدیمی', amount: 500000, kind: 'in', accountId: 'a1', payments: [], createdISO: isoOf(M0, 5), dueISO: isoOf(M0, 19), note: '', updatedAt: Date.now() });
st.save();
const d4 = st.state.debts.find((x) => x.id === 'd4');
check('رکوردِ قدیمی واحدِ حساب را می‌گیرد', debts.debtCurrency(d4) === 'تومان', debts.debtCurrency(d4));
debts.openDebtForm(d4);
check('فرمِ رکوردِ قدیمی واحدِ حساب را انتخاب‌شده نشان می‌دهد', val('dCur') === 'تومان', val('dCur'));
debts.saveDebt();
check('با ذخیره، واحد روی رکورد نوشته می‌شود', st.state.debts.find((x) => x.id === 'd4').currency === 'تومان');

// ── ۷. واحدِ دستی (خارج از فهرست): «سایر» + نام دلخواه ───────────────────
debts.openDebtForm();
setVal('dAccount', '');
window.syncDebtAmountLabel();
setVal('dCur', '__custom__');
debts.debtCurChanged();
check('انتخابِ «سایر» کادرِ نام را باز می‌کند', ($('dCurCustomWrap') || {}).style.display === '', ($('dCurCustomWrap') || {}).style.display);
setVal('dCurCustom', 'لیره');
debts.debtCurChanged();
check('برچسبِ مبلغ واحدِ دستی را می‌گیرد', /لیره/.test(($('dAmountLbl') || {}).textContent || ''), ($('dAmountLbl') || {}).textContent);
setVal('dPerson', 'مریم');
setVal('dAmount', '900');
setVal('dDate', isoOf(M0, 14));
setVal('dDue', isoOf(M0, 29));
debts.saveDebt();
const d5 = st.state.debts.find((x) => x.person === 'مریم');
check('واحدِ دستی روی مورد ذخیره شد', !!d5 && d5.currency === 'لیره', d5 && d5.currency);
check('واحدِ دستی به فهرستِ واحدها اضافه شد', st.allCurrencies().includes('لیره'));
debts.openDebtForm(d5);
check('فرمِ ویرایش همان واحدِ دستی را انتخاب‌شده نشان می‌دهد', val('dCur') === 'لیره', val('dCur'));
check('واحدِ دستیِ ثبت‌شده دیگر کادرِ دستی نمی‌خواهد', ($('dCurCustomWrap') || {}).style.display === 'none', ($('dCurCustomWrap') || {}).style.display);
check('نامِ واحدِ دستی در فهرستِ گزینه‌ها هست', /لیره/.test(($('dCur') || {}).innerHTML || ''));

R.done(app.problems);
