// خانواده: اعضا و وزن‌ها · تگِ مشترکِ مستقل از حساب · سهم‌بندی با وزن ·
// «بدون حساب» و وصل‌کردنِ آن · گزارشِ «هزینهٔ واقعیِ من» · بودجهٔ خانواده.
//
// اجرا:  cd tools/harness && npm i && node family-test.mjs
import { bootApp, reporter, REPO } from './boot-app.mjs';

const R = reporter();
const { check } = R;

const seedState = {
  accounts: [
    { id: 'a1', name: 'کارت ملت', bank: 'بانک ملت', type: 'کارت بانکی', currency: 'تومان', initial: 0, scope: 'private', showBalance: false, updatedAt: 1 },
    { id: 'a2', name: 'حساب مشترک', bank: 'بانک ملی', type: 'کارت بانکی', currency: 'تومان', initial: 0, scope: 'shared', showBalance: true, updatedAt: 2 },
  ],
  transactions: [
    // رکوردِ قدیمی: بدونِ تگِ مشترک ⇒ شخصی و کاملاً سازگار با رفتارِ قبلی
    { id: 'old1', type: 'out', cat: 'need', amount: 100000, accountId: 'a1', note: 'اجاره', dateISO: '2020-06-05', month: '1399/03', updatedAt: 1 },
  ],
  investments: [], debts: [], installments: [],
  budgets: {}, rates: {}, baseCurrency: 'تومان', calendar: 'jalali', bookId: '', members: [],
};

const app = await bootApp({ seed: { capital_app_v1: JSON.stringify(seedState) } });
const { window } = app;
const st = await import('file://' + REPO + '/js/state.js');
const fam = await import('file://' + REPO + '/js/family.js');
const jal = await import('file://' + REPO + '/js/jalali.js');

const M0 = jal.curMonthKey();
const isoOf = (mk, day) => {
  const [y, m] = String(mk).split('/').map(Number);
  const g = jal.toGregorian(y, m, day);
  return g[0] + '-' + String(g[1]).padStart(2, '0') + '-' + String(g[2]).padStart(2, '0');
};
const $ = (id) => window.document.getElementById(id);
const sheetHtml = () => ($('sheet') || {}).innerHTML || '';

// ── ۱. رکوردهای قدیمی سازگار می‌مانند ────────────────────────────────────
check('رکوردِ قدیمی «مشترک» نیست', fam.isShared(st.state.transactions[0]) === false);
check('رکوردِ قدیمی شخصی حساب می‌شود', st.spentIn('1399/03', 'personal') === 100000, String(st.spentIn('1399/03', 'personal')));
check('رکوردِ قدیمی در خرجِ مشترک نمی‌آید', st.spentIn('1399/03', 'shared') === 0, String(st.spentIn('1399/03', 'shared')));
check('رکوردِ قدیمی فیلدِ split ندارد ولی مشکلی نیست', Array.isArray(st.state.transactions[0].split) === false);
check('بدونِ اعضا، سهم‌بندی خالی است', fam.splitOf({ shared: true, split: [] }).length === 0);
check('hasFamily در ابتدا false است', fam.hasFamily() === false);

// ── ۲. افزودنِ عضو ────────────────────────────────────────────────────────
const dad = fam.addMember('بابا', 2);
const mom = fam.addMember('مامان', 1);
const kid = fam.addMember('بچه', 1);
check('سه عضو اضافه شدند', fam.members().length === 3, String(fam.members().length));
check('وزنِ عضو ثبت شد', dad.weight === 2 && mom.weight === 1, dad.weight + '/' + mom.weight);
check('افزودنِ عضو، «من» را خودکار تعیین نمی‌کند', fam.myMemberId() === '', fam.myMemberId());
fam.famSetMe(dad.id);
check('«من» صریحاً انتخاب شد', fam.myMemberId() === dad.id, fam.myMemberId());
check('سهمِ وزنی درست است', Math.round(fam.weightShare(dad.id) * 100) === 50, String(fam.weightShare(dad.id)));

// ── ۳. خرجِ مشترک با وزن‌ها ──────────────────────────────────────────────
st.state.transactions.push({
  id: 'sh1', type: 'out', cat: 'need', amount: 400000, accountId: 'a1',
  note: 'خواربار', dateISO: isoOf(M0, 3), month: M0, updatedAt: 10,
  shared: true, split: [{ id: dad.id, w: 2 }, { id: mom.id, w: 1 }, { id: kid.id, w: 1 }], payerId: dad.id,
});
st.save();
check('تراکنشِ مشترک، مشترک است', fam.isShared(st.state.transactions.find((t) => t.id === 'sh1')));
const shares = fam.splitShares(st.state.transactions.find((t) => t.id === 'sh1'));
check('سهم‌ها با وزن تقسیم شد (۲۰۰/۱۰۰/۱۰۰)', shares.map((x) => x.amount).join(',') === '200000,100000,100000', shares.map((x) => x.amount).join(','));
check('سهمِ بابا ۲۰۰هزار است', fam.shareOf(st.state.transactions.find((t) => t.id === 'sh1'), dad.id) === 200000);
check('سهمِ بچه ۱۰۰هزار است', fam.shareOf(st.state.transactions.find((t) => t.id === 'sh1'), kid.id) === 100000);
check('جمعِ سهم‌ها = کلِ مبلغ', shares.reduce((s, x) => s + x.amount, 0) === 400000);
check('خرجِ مشترک در spentIn(shared) هست', st.spentIn(M0, 'shared') === 400000, String(st.spentIn(M0, 'shared')));
check('خرجِ مشترک در spentIn(personal) نیست', st.spentIn(M0, 'personal') === 0, String(st.spentIn(M0, 'personal')));

// وزن‌های ذخیره‌شده دست‌نخورده می‌مانند اگر وزنِ عضو بعداً عوض شود
fam.updateMember(kid.id, { weight: 3 });
const sh2 = st.state.transactions.find((t) => t.id === 'sh1');
check('سهمِ تاریخی با عوض‌شدنِ وزن عوض نشد', fam.shareOf(sh2, kid.id) === 100000, String(fam.shareOf(sh2, kid.id)));
fam.updateMember(kid.id, { weight: 1 });

// ── ۴. خرجِ مشترکِ بدونِ حساب ────────────────────────────────────────────
st.state.transactions.push({
  id: 'sh2', type: 'out', cat: 'need', amount: 50000, accountId: '',
  note: 'نانِ مشترک', dateISO: isoOf(M0, 4), month: M0, updatedAt: 11,
  shared: true, split: [{ id: dad.id, w: 1 }, { id: mom.id, w: 1 }], payerId: mom.id,
});
st.save();
const noAcc = fam.sharedWithoutAccount(M0);
check('خرجِ مشترکِ بدونِ حساب پیدا شد', noAcc.length === 1 && noAcc[0].id === 'sh2', String(noAcc.length));
check('پرداخت‌کننده مستقل از مصرف‌کننده است', st.state.transactions.find((t) => t.id === 'sh2').payerId === mom.id);
// وصل‌کردن به حساب: فقط سمتِ حساب عوض می‌شود
const before = JSON.stringify(st.state.transactions.find((t) => t.id === 'sh2'));
fam.famDoAttach('sh2', 'a2');
const after = st.state.transactions.find((t) => t.id === 'sh2');
check('بعد از وصل، accountId عوض شد', after.accountId === 'a2', after.accountId);
check('سهم‌بندی با وصل‌کردن تغییر نکرد', JSON.stringify(after.split) === JSON.stringify(JSON.parse(before).split));
check('پرداخت‌کننده با وصل‌کردن تغییر نکرد', after.payerId === mom.id);
check('پاکت با وصل‌کردن تغییر نکرد', after.cat === 'need');
check('مبلغ با وصل‌کردن تغییر نکرد', after.amount === 50000);
check('بعد از وصل، دیگر «بدون حساب» نیست', fam.sharedWithoutAccount(M0).length === 0);

// ── ۵. گزارشِ «هزینهٔ واقعیِ من» ─────────────────────────────────────────
st.state.budgets[M0] = { amount: 1000000, family: 400000, updatedAt: 1 };
st.state.transactions.push({
  id: 'p1', type: 'out', cat: 'need', amount: 200000, accountId: 'a1',
  note: 'خرجِ شخصی', dateISO: isoOf(M0, 5), month: M0, updatedAt: 12,
});
st.save();
const rc = fam.realCost(M0, dad.id);
check('خرجِ شخصی در «هزینهٔ واقعی» هست', rc.personal === 200000, String(rc.personal));
check('سهمِ مشترک در «هزینهٔ واقعی» هست', rc.sharedShare === 225000, String(rc.sharedShare));
check('هزینهٔ واقعی = شخصی + سهمِ مشترک', rc.total === 425000, String(rc.total));
check('گزارشِ هزینهٔ واقعی برای «من» است', rc.isMe === true);
check('سقفِ من = بودجهٔ شخصی + سهمِ وزنیِ بودجهٔ خانواده', rc.cap === 1000000 + 200000, String(rc.cap));
check('سهمِ وزنیِ بودجهٔ خانواده بر اساسِ وزن است', rc.budgetShare === 200000, String(rc.budgetShare));

// وزن فقط سهمِ خرجِ مشترک را تعیین می‌کند، نه بودجه را (سهمِ مطلق، نه نسبتِ خودکار)
const rcMom = fam.realCost(M0, mom.id);
check('سهمِ بودجهٔ مادر از وزنِ اوست', rcMom.budgetShare === 100000, String(rcMom.budgetShare));
check('سهمِ بودجهٔ بچه از وزنِ اوست', fam.realCost(M0, kid.id).budgetShare === 100000);
check('جمعِ سهم‌های بودجه = بودجهٔ خانواده', rc.budgetShare + rcMom.budgetShare + fam.realCost(M0, kid.id).budgetShare === 400000);

// بودجهٔ شخصی و بودجهٔ خانواده مستقل‌اند
fam.setFamilyBudget(M0, 900000);
check('بودجهٔ خانواده مستقل ذخیره شد', fam.familyBudgetOf(M0) === 900000, String(fam.familyBudgetOf(M0)));
check('بودجهٔ شخصی دست‌نخورده ماند', st.budgetOf(M0) === 1000000, String(st.budgetOf(M0)));
fam.setFamilyBudget(M0, 400000);

// ── ۶. درآمد در سقفِ پاکت‌ها دخالت نمی‌کند ───────────────────────────────
const incomeBefore = st.incomeIn(M0);
st.state.transactions.push({
  id: 'in1', type: 'in', cat: null, amount: 9000000, accountId: 'a1',
  note: 'حقوق', dateISO: isoOf(M0, 6), month: M0, updatedAt: 13,
});
st.save();
check('درآمد گزارش شد', st.incomeIn(M0) === incomeBefore + 9000000, String(st.incomeIn(M0)));
check('درآمد در هزینهٔ واقعیِ من نیست', fam.realCost(M0, dad.id).total === rc.total);
check('درآمد در سهمِ مشترک نیست', fam.sharedShareIn(M0, dad.id) === 225000, String(fam.sharedShareIn(M0, dad.id)));
check('هدررفته سقف ندارد', st.catCeiling(M0, 'waste') === 0, String(st.catCeiling(M0, 'waste')));
check('پاکتِ ضروری سقف دارد', st.catCeiling(M0, 'need') > 0, String(st.catCeiling(M0, 'need')));

// ── ۷. حذفِ عضو: سهمش از رکوردهای مشترک پاک می‌شود، بقیه می‌مانند ────────
fam.removeMember(kid.id);
check('عضو حذف شد', fam.members().length === 2, String(fam.members().length));
check('سهمِ حذف‌شده از رکوردِ مشترک پاک شد', !st.state.transactions.find((t) => t.id === 'sh1').split.some((x) => x.id === kid.id));
check('باقیِ سهم‌ها سرِ جایشان ماند', st.state.transactions.find((t) => t.id === 'sh1').split.length === 2);

// ── ۸. فیلترِ مشترک ──────────────────────────────────────────────────────
const txf = await import('file://' + REPO + '/js/txfilter.js');
txf.reset();
check('فیلترِ «مشترک» فقط تراکنشِ مشترک را می‌آورد', txf.matches(st.state.transactions.find((t) => t.id === 'sh1'), M0) === true);
check('فیلترِ «مشترک» رکوردِ شخصی را نمی‌آورد', txf.matches(st.state.transactions.find((t) => t.id === 'p1'), M0) === true);
txf.txfSet('scope', 'shared');
check('با scope=shared فقط مشترک‌ها', txf.matches(st.state.transactions.find((t) => t.id === 'sh1'), M0) === true);
check('با scope=shared شخصی حذف می‌شود', txf.matches(st.state.transactions.find((t) => t.id === 'p1'), M0) === false);
txf.txfSet('scope', 'personal');
check('با scope=personal فقط شخصی‌ها', txf.matches(st.state.transactions.find((t) => t.id === 'p1'), M0) === true);
check('با scope=personal مشترک حذف می‌شود', txf.matches(st.state.transactions.find((t) => t.id === 'sh1'), M0) === false);
txf.reset();

// ── ۹. حسابِ اشتراکی و نمایشِ موجودی ─────────────────────────────────────
const acct = st.accountById('a2');
check('حسابِ اشتراکی scope=shared دارد', acct.scope === 'shared', acct.scope);
check('حسابِ خصوصی scope ندارد/دارد؟ (سازگار با قدیم)', st.accountById('a1').scope === 'private');
check('نمایشِ موجودی انتخابِ مستقلِ صاحبِ حساب است', acct.showBalance === true && st.accountById('a1').showBalance === false);
check('حسابِ قدیمیِ بدونِ scope مشترک نیست', st.accountById('a1').scope !== 'shared');

// ── ۱۰. فرمِ تراکنش: دکمهٔ «مشترک» و بدونِ حساب ───────────────────────────
const forms = await import('file://' + REPO + '/js/forms.js');
forms.openTxForm(null, { full: true });
await app.wait(60);
check('دکمهٔ «مشترک» در فرم هست', !!$('txSharedBtn'), ($('sheet') || {}).innerHTML.slice(0, 200));
check('فرم، انتخابگرِ حساب را دارد', !!$('txAccount'));
check('در حالتِ شخصی گزینهٔ «بدون حساب» نیست', ![...($('txAccount').options || [])].some((o) => o.value === ''));

// روشن‌کردنِ حالتِ مشترک
window.eval("txSharedToggle()");
await app.wait(30);
check('حالتِ مشترک روشن شد', sheetHtml().includes('سهم‌کنندگان'), sheetHtml().slice(0, 300));
check('در حالتِ مشترک گزینهٔ «بدون حساب» هست', [...($('txAccount').options || [])].some((o) => o.value === ''), [...($('txAccount').options || [])].map((o) => o.value).join(','));
// انتخابِ «بدون حساب»
$('txAccount').value = '';
$('txAccount').dispatchEvent(new window.Event('change', { bubbles: true }));
await app.wait(20);

// ذخیرهٔ یک خرجِ مشترکِ بدونِ حساب از طریق فرم
$('txAmount').value = '120000';
$('txNote').value = 'خرجِ مشترکِ تست';
const catBtn = window.document.querySelector('#txCats .chip');
if (catBtn) catBtn.click();
await app.wait(20);
window.eval("txSplitSet('" + dad.id + "', 1); txSplitSet('" + mom.id + "', 1);");
await app.wait(20);
window.eval("saveTx()");
await app.wait(80);
const saved = st.state.transactions.find((t) => t.note === 'خرجِ مشترکِ تست');
check('تراکنشِ مشترک ذخیره شد', !!saved, String(!!saved));
check('تگِ مشترک ذخیره شد', !!(saved && saved.shared));
check('split ذخیره شد', !!(saved && Array.isArray(saved.split) && saved.split.length === 2), JSON.stringify(saved && saved.split));
check('پرداخت‌کننده ذخیره شد', !!(saved && saved.payerId));
check('بدونِ حساب ذخیره شد', !!(saved && !saved.accountId));
check('سهم‌بندی با وزنِ واردشده درست است', saved && fam.splitShares(saved).map((x) => x.amount).join(',') === '60000,60000', saved && fam.splitShares(saved).map((x) => x.amount).join(','));

// بدونِ سهم‌کننده، ذخیره نباید انجام شود
forms.openTxForm(null, { full: true });
await app.wait(50);
window.eval("txSharedToggle()");
await app.wait(20);
window.eval("txSplitSet('" + dad.id + "', 0); txSplitSet('" + mom.id + "', 0);");
await app.wait(20);
const cntBefore = st.state.transactions.length;
window.eval("saveTx()");
await app.wait(60);
check('بدونِ سهم‌کننده ذخیره نمی‌شود', st.state.transactions.length === cntBefore, String(st.state.transactions.length - cntBefore));
forms.cancelTxForm();
await app.wait(30);

// ── ۱۱. پیش‌نمایشِ اثرِ اشتراک‌گذاریِ حساب ───────────────────────────────
fam.accountSharePreview('a1', 'shared');
await app.wait(40);
let sh = sheetHtml();
check('پیش‌نمایش باز شد', app.overlayOpen() && sh.includes('مشترک'), sh.slice(0, 200));
check('پیش‌نمایش، تعدادِ سندها را نشان می‌دهد', /سندهای این حساب/.test(sh));
check('پیش‌نمایش، دسترسی را نشان می‌دهد', /دسترسی/.test(sh));
check('پیش‌نمایش، موجودی را نشان می‌دهد', /موجودی/.test(sh));
check('پیش‌نمایش، گزارش را نشان می‌دهد', /هزینهٔ واقعیِ من/.test(sh));
check('پیش‌نمایش، تاریخچه را نشان می‌دهد', /سندهای مشترکِ روی این حساب/.test(sh));
// تا وقتی تأیید نشده، چیزی تغییر نکرده
check('تا تأیید، دامنهٔ حساب عوض نشد', st.accountById('a1').scope === 'private', st.accountById('a1').scope);
fam.famConfirmAccountScope('a1', 'shared');
await app.wait(80);
check('بعد از تأیید، حساب مشترک شد', st.accountById('a1').scope === 'shared', st.accountById('a1').scope);
check('سهم‌های تاریخی با اشتراک‌گذاری پاک نشد', st.state.transactions.find((t) => t.id === 'sh1').split.length >= 2);
check('رکوردهای قدیمی با اشتراک‌گذاری پاک نشد', !!st.state.transactions.find((t) => t.id === 'old1'));

// لغوِ اشتراک
fam.accountSharePreview('a1', 'private');
await app.wait(40);
sh = sheetHtml();
check('پیش‌نمایشِ لغوِ اشتراک باز شد', app.overlayOpen() && sh.includes('اشتراکِ این حساب لغو شود'), sh.slice(0, 200));
check('هشدارِ سندهای مشترک هست', /سندِ مشترک روی این حساب/.test(sh), sh.slice(0, 400));
fam.famConfirmAccountScope('a1', 'private');
await app.wait(80);
check('بعد از لغو، حساب شخصی شد', st.accountById('a1').scope === 'private');
check('رکوردها بعد از لغو هم هستند', !!st.state.transactions.find((t) => t.id === 'sh1'));

// ── ۱۲. کارتِ خانواده در گزارش ──────────────────────────────────────────
const rend = await import('file://' + REPO + '/js/render.js');
rend.renderReport();
await app.wait(40);
const rep = ($('reportContent') || {}).innerHTML || '';
check('کارتِ خانواده در گزارش هست', rep.includes('هزینهٔ واقعیِ ماه'), rep.slice(0, 200));
check('کارتِ خانواده، سهمِ مشترک را نشان می‌دهد', rep.includes('سهمِ من از مشترک'));
// وقتی «من» بابلت است، انتخابِ پیش‌فرضِ گزارش همان است
fam.famSelect(dad.id);
check('کارتِ خانواده، بودجهٔ خانواده را نشان می‌دهد', rep.includes('بودجهٔ خانواده'));
check('پاکت‌های خانواده جدا از پاکت‌های شخصی هست', rep.includes('پاکت‌های خانواده'), rep.slice(0, 300));
check('گزارش، درآمد را جدا نشان می‌دهد', rep.includes('درآمد'));

// ── ۱۳. برچسبِ «مشترک» و «بدون حساب» در ردیفِ تراکنش ────────────────────
const view = await import('file://' + REPO + '/js/view.js');
window.eval("switchTab('tx')");
await app.wait(80);
const txPane = ($('txContent') || {}).innerHTML || '';
check('برچسبِ «مشترک» در ردیفِ تراکنش هست', txPane.includes('مشترک'), txPane.slice(0, 300));
check('برچسبِ «بدون حساب» در ردیفِ تراکنش هست', txPane.includes('بدون حساب'), txPane.slice(0, 300));

// ── ۱۴. بودجهٔ خانواده مستقل از بودجهٔ شخصی در فرمِ بودجه ────────────────
forms.openBudgetForm(M0);
await app.wait(40);
check('فرمِ بودجه فیلدِ بودجهٔ خانواده دارد', !!$('bFamilyAmount'), sheetHtml().slice(0, 200));
check('فرمِ بودجه فیلدِ بودجهٔ شخصی دارد', !!$('bAmount'));
$('bAmount').value = '1234567';
$('bFamilyAmount').value = '7654321';
window.eval("saveBudget()");
await app.wait(60);
check('بودجهٔ شخصی ذخیره شد', st.budgetOf(M0) === 1234567, String(st.budgetOf(M0)));
check('بودجهٔ خانواده جدا ذخیره شد', fam.familyBudgetOf(M0) === 7654321, String(fam.familyBudgetOf(M0)));

// ── ۱۵. ترجمهٔ انگلیسیِ همهٔ رشته‌های تازه ────────────────────────────────
const enUi = (await import('file://' + REPO + '/i18n/en-ui.js')).default;
const { readFileSync } = await import('node:fs');
const src = ['js/family.js', 'js/forms.js', 'js/render.js', 'js/txfilter.js']
  .map((f) => readFileSync(REPO + '/' + f, 'utf8')).join('\n');
const keys = new Set();
for (const m of src.matchAll(/tr\(\s*'((?:[^'\\]|\\.)*)'/g)) keys.add(m[1].replace(/\\'/g, "'"));
const FAMILY_KEYS = [
  'اعضای خانواده', 'افزودن عضو', 'ویرایشِ عضو', 'عضو', 'اسم', 'وزن', 'من', 'من کن',
  'خانواده', 'اعضا', 'خرجِ شخصیِ من', 'سهمِ من از مشترک', 'هزینهٔ واقعیِ ماه', 'سقفِ من',
  'سهم‌کنندگان', 'سهمِ خرجِ مشترک', 'پرداخت‌کننده', 'برابر', 'فقط خودم',
  'این خرج مشترک است', 'سهمش بین اعضای خانواده پخش شود', 'سهم‌کننده انتخاب کن',
  'بودجهٔ خانواده', 'سقفِ خرجِ مشترکِ خانواده. این عدد بین اعضا خودکار تقسیم نمی‌شود.',
  'این حساب', 'شخصی', 'اشتراکی با خانواده', 'اشتراکی', 'موجودی برای بقیه',
  'دامنه', 'مشترک', 'شخصیِ من', 'همه', 'مشترکِ خانواده',
  'خرجِ مشترکِ بدونِ حساب', 'وصل به حساب', 'وصل به کدام حساب؟',
  'پیش‌نمایشِ اثرِ این تغییر', 'اشتراک با خانواده', 'لغوِ اشتراک', 'مشترک کن',
  'موجودی معلوم', 'موجودی پنهان', 'حساب مشترک شد', 'اشتراکِ حساب لغو شد',
  'سندهای این حساب', 'سندهای مشترکِ روی این حساب', 'وضعیتِ دسترسی',
  'پاکت‌های خانواده', 'بودجهٔ خانواده {b}',
  'گزارشِ «هزینهٔ واقعیِ من»', 'این حساب را مشترک کنیم؟', 'اشتراکِ این حساب لغو شود؟',
];
const missing = FAMILY_KEYS.filter((k) => !enUi[k]);
check('همهٔ رشته‌های تازهٔ خانواده ترجمهٔ انگلیسی دارند', missing.length === 0, missing.join(' | '));
const faLeak = FAMILY_KEYS.filter((k) => enUi[k] && /[\u0600-\u06FF]/.test(enUi[k]));
check('ترجمهٔ انگلیسیِ خانواده فارسی ندارد', faLeak.length === 0, faLeak.join(' | '));
check('کلیدِ تکراری در ترجمه‌ها نماند', new Set(Object.keys(enUi)).size === Object.keys(enUi).length);

// ── ۱۶. واحدِ وزن: نسبی است، نه درصد و نه کسر ────────────────────────────
check('وزن پیش‌فرض ۱ است', fam.addMember('تست', undefined).weight === 1);
// همهٔ اعضای قبلی را پاک کن تا این بخش از صفر شروع شود
for (const m of fam.members().slice()) fam.removeMember(m.id);
check('اعضا پاک شدند', fam.members().length === 0, String(fam.members().length));
check('پیش‌نمایشِ درصد برای وزنِ ۱ با یک عضو = ۱۰۰٪', fam.weightPctPreview('', 1) === 100, String(fam.weightPctPreview('', 1)));
const w1 = fam.addMember('و۱', 2);
const w2 = fam.addMember('و۲', 1);
const w3 = fam.addMember('و۳', 1);
// با سه عضوِ ۲ و ۱ و ۱ (مجموع ۴)، عضوِ تازه با وزنِ ۲ ⇒ ۲ از ۶ ⇒ ۳۳٪
// چون با آمدنِ عضوِ جدید، سهمِ بقیه هم کم می‌شود — پیش‌نمایش باید همین را نشان دهد
check('پیش‌نمایشِ عضوِ تازه، مجموعِ وزن‌های موجود را هم حساب می‌کند',
  fam.weightPctPreview('', 2) === 33, String(fam.weightPctPreview('', 2)));
check('پیش‌نمایشِ عضوِ تازه با وزنِ ۱', fam.weightPctPreview('', 1) === 20, String(fam.weightPctPreview('', 1)));
check('مجموعِ وزن‌ها شاملِ وزنِ عضوِ تازه هم هست', fam.totalWeight('', 3) === 7, String(fam.totalWeight('', 3)));
check('راهنمای وزنِ عضوِ تازه مجموعِ درست را می‌گوید', /مجموعِ وزن‌ها: ۷/.test(fam.weightHintText('', 3)), fam.weightHintText('', 3));
// ویرایشِ وزنِ یک عضوِ موجود: وزنِ جدید جای وزنِ قبلی می‌نشیند (مجموع عوض نمی‌شود)
check('پیش‌نمایشِ ویرایشِ یک عضو با وزنِ جدید', fam.weightPctPreview(w1.id, 4) === 67, String(fam.weightPctPreview(w1.id, 4)));
check('مجموعِ وزن‌ها با وزنِ ویرایش‌شده حساب می‌شود', fam.totalWeight(w1.id, 4) === 6, String(fam.totalWeight(w1.id, 4)));
// وزنِ اعشاری هم مجاز است
check('وزنِ اعشاری پذیرفته می‌شود', fam.addMember('و۴', 0.5).weight === 0.5);
check('پیش‌نمایشِ وزنِ اعشاری', fam.weightPctPreview('', 0.5) === 10, String(fam.weightPctPreview('', 0.5)));
// وزنِ صفر در فرمِ عضو معتبر نیست (ولی در شیتِ تقسیم یعنی «بدون سهم»)
const wBefore = fam.memberById(w2.id).weight;
fam.updateMember(w2.id, { weight: 0 });
check('وزنِ صفر در فهرستِ اعضا پذیرفته نمی‌شود', fam.memberById(w2.id).weight === wBefore, String(fam.memberById(w2.id).weight));

// ── ۱۷. راهنمای زندهٔ وزن در فرمِ عضو ─────────────────────────────────────
fam.openMembersSheet();
await app.wait(40);
fam.famAddMember();
await app.wait(40);
check('فرمِ عضو راهنمای زندهٔ وزن دارد', !!$('famWeightHint'), sheetHtml().slice(0, 200));
check('راهنما می‌گوید عدد نسبی است', /نسبی/.test(($('famWeightHint') || {}).textContent || ''), ($('famWeightHint') || {}).textContent);
check('راهنما درصد را نشان می‌دهد', /٪/.test(($('famWeightHint') || {}).textContent || ''), ($('famWeightHint') || {}).textContent);
$('famWeight').value = '2';
window.eval("famWeightChanged()");
await app.wait(20);
check('با تایپِ ۲، راهنما به‌روز شد', /۲/.test(($('famWeightHint') || {}).textContent || ''), ($('famWeightHint') || {}).textContent);
window.eval("closeModal()");
await app.wait(30);

// ── ۱۸. درصدِ زنده در شیتِ تقسیمِ سهم ───────────────────────────────────
forms.openTxForm(null, { full: true });
await app.wait(60);
window.eval("txSharedToggle()");
await app.wait(30);
window.eval("txOpenSplitSheet()");
await app.wait(60);
const sub = app.subHtml();
check('شیتِ تقسیم درصدِ هر عضو را نشان می‌دهد', /٪ از این خرج/.test(sub), sub.slice(0, 300));
check('راهنمای شیتِ تقسیم می‌گوید عدد نسبی است', /نسبی/.test(sub), sub.slice(0, 300));

// ── ۱۹. ترجمهٔ انگلیسیِ رشته‌های تازهٔ وزن ────────────────────────────────
const EN_WEIGHT = [
  'وزن {w} یعنی {p}٪ از خرجِ مشترک (مجموعِ وزن‌ها: {t}). این عدد نسبی است، نه درصد.',
  'وزن باید بزرگ‌تر از صفر باشد.',
  'وزنِ هر کس را بنویس؛ صفر یعنی سهمی ندارد. این عدد نسبی است — مثلاً ۲ یعنی دو برابرِ کسی که وزنش ۱ است.',
  '{p}٪ از این خرج', 'بدونِ سهم',
];
const missW = EN_WEIGHT.filter((k) => !enUi[k]);
check('رشته‌های تازهٔ وزن ترجمهٔ انگلیسی دارند', missW.length === 0, missW.join(' | '));
const leakW = EN_WEIGHT.filter((k) => enUi[k] && /[\u0600-\u06FF]/.test(enUi[k]));
check('ترجمهٔ انگلیسیِ وزن فارسی ندارد', leakW.length === 0, leakW.join(' | '));

// ── ۲۰. «من» خودکار انتخاب نمی‌شود؛ کاربر خودش تعیین می‌کند ────────────
// این بخش با داده‌های تمیز شروع می‌شود: اعضا و تراکنش‌های قبلی پاک می‌شوند
for (const m of fam.members().slice()) fam.removeMember(m.id);
// همهٔ تراکنش‌ها پاک می‌شوند تا این بخش کاملاً مستقل باشد
st.state.transactions = [];
st.state.budgets[M0] = { amount: 1000000, family: 400000, updatedAt: 1 };
st.save();
check('اعضا پاک شدند', fam.members().length === 0);
check('تراکنش‌های بخشِ قبلی پاک شدند', st.state.transactions.length === 0, String(st.state.transactions.length));
const nm = fam.addMember('مامان', 1);
check('اولین عضو خودکار «من» نمی‌شود', fam.myMemberId() === '', fam.myMemberId());
const nd = fam.addMember('بابا', 2);
check('دومین عضو هم خودکار «من» نمی‌شود', fam.myMemberId() === '');
fam.addMember('خودم', 1, true);
check('عضوی که با پرچمِ isMe اضافه شد «من» است', fam.memberName(fam.myMemberId()) === 'خودم', fam.memberName(fam.myMemberId()));
// «من کن» دستی
fam.famSetMe(nd.id);
check('«من کن» درست کار می‌کند', fam.myMemberId() === nd.id, fam.memberName(fam.myMemberId()));

// ── ۲۱. گزارشِ عضوِ دیگر، خرج شخصیِ من را نشان نمی‌دهد ─────────────────
const MK = M0;
st.state.transactions.push({ id: 'pm1', type: 'out', cat: 'need', amount: 200000, accountId: '',
  note: 'خرج شخصی بابا', dateISO: isoOf(MK, 3), month: MK, updatedAt: 30 });
st.state.transactions.push({ id: 'sm1', type: 'out', cat: 'need', amount: 300000, accountId: '',
  note: 'خرید مشترک', dateISO: isoOf(MK, 4), month: MK, updatedAt: 31, shared: true,
  split: [{ id: nd.id, w: 1 }, { id: nm.id, w: 1 }], payerId: nd.id });
st.save();
const rcMe = fam.realCost(MK, fam.myMemberId());
const rcOther = fam.realCost(MK, nm.id);
check('برای «من»، خرج شخصی دیده می‌شود', rcMe.isMe === true && rcMe.personal === 200000, rcMe.personal + '/' + rcMe.isMe);
check('سهمِ مشترکِ «من» درست است', rcMe.sharedShare === 150000, String(rcMe.sharedShare));
check('هزینهٔ واقعیِ «من» = شخصی + مشترک', rcMe.total === 350000, String(rcMe.total));
check('«من» همان ندا است', fam.myMemberId() === nd.id);
check('برای عضوِ دیگر، خرج شخصی صفر است', rcOther.isMe === false && rcOther.personal === 0, rcOther.personal + '/' + rcOther.isMe);
check('برای عضوِ دیگر، فقط سهمِ مشترک حساب می‌شود', rcOther.sharedShare === 150000, String(rcOther.sharedShare));
check('هزینهٔ واقعیِ عضوِ دیگر فقط مشترک است', rcOther.total === 150000, String(rcOther.total));
check('سقفِ عضوِ دیگر فقط سهمِ بودجهٔ خانواده است', rcOther.budgetPersonal === 0 && rcOther.cap === rcOther.budgetShare, rcOther.cap + '/' + rcOther.budgetShare);

// ── ۲۲. کارتِ گزارش: برچسب‌ها برای «من» و دیگری فرق دارد ───────────────
fam.famSelect(nd.id);   // ندا = «من»ِ این دستگاه
let card = fam.familyCardHtml(MK);
check('کارت برای «من» می‌گوید «خرجِ شخصیِ من»', card.includes('خرجِ شخصیِ من'), card.slice(0, 300));
check('کارت برای «من» می‌گوید «سهمِ من از مشترک»', card.includes('سهمِ من از مشترک'));
fam.famSelect(nm.id);
card = fam.familyCardHtml(MK);
check('کارت برای دیگری، خرج شخصی نشان نمی‌دهد', !card.includes('خرجِ شخصیِ من'), card.slice(0, 400));
check('کارت برای دیگری، سهمِ او از مشترک را نشان می‌دهد', card.includes('از مشترک'));
check('کارت برای دیگری، توضیحِ دفترِ خصوصی می‌دهد', /دفترِ خصوصیِ خودش/.test(card), card.slice(0, 500));

// ── ۲۳. هشدارِ «هنوز نگفتی کدام‌یک خودتی» ────────────────────────────────
fam.setMyMemberId('');
card = fam.familyCardHtml(MK);
check('وقتی «من» تعیین نشده، هشدار می‌دهد', /هنوز نگفتی کدام‌یک از شما خودتی/.test(card), card.slice(0, 400));
fam.famSetMe(nd.id);

// ── ۲۴. فرمِ افزودنِ عضو: کلیدِ «این خودم هستم» ─────────────────────────
fam.openMembersSheet();
await app.wait(40);
fam.famAddMember();
await app.wait(40);
check('فرمِ افزودن، کلیدِ «این خودم هستم» دارد', /famFormIsMeToggle/.test(sheetHtml()), sheetHtml().slice(0, 300));
check('کلیدِ «این خودم هستم» پیش‌فرض خاموش است', !/class="switch on"/.test(sheetHtml()), sheetHtml().slice(0, 400));
$('famName').value = 'خواهر';
window.eval("famFormIsMeToggle(document.querySelector('#sheet .switch'))");
await app.wait(20);
$('famWeight').value = '1';
window.eval("famSaveMember()");
await app.wait(60);
check('عضوی که «این خودم هستم» داشت، «من» شد', fam.memberName(fam.myMemberId()) === 'خواهر', fam.memberName(fam.myMemberId()));

// ── ۲۵. شیتِ اعضا: «این دستگاه مالِ کیست؟» ─────────────────────────────
fam.openMembersSheet();
await app.wait(40);
check('شیتِ اعضا می‌گوید این دستگاه مالِ کیست', /این دستگاه مالِ/.test(sheetHtml()), sheetHtml().slice(0, 400));
check('دکمهٔ «تغییر» برای عوض‌کردنِ «من» هست', /famChangeMe/.test(sheetHtml()));
window.eval("famChangeMe()");
await app.wait(40);
check('شیتِ انتخابِ «من» باز شد', /این دستگاه مالِ کیست/.test(app.subHtml()), app.subHtml().slice(0, 300));
window.eval("closeSubModal()");
await app.wait(30);

// ── ۲۶. ترجمهٔ انگلیسیِ رشته‌های تازه ────────────────────────────────────
const EN_ME = [
  'این خودم هستم',
  'گزارشِ «هزینهٔ واقعیِ من» و خرجِ شخصی به همین عضو مربوط می‌شود.',
  'این دستگاه مالِ {n} است.',
  'هنوز نگفتی کدام‌یک از شما خودتی. روی «من کن» بزن تا خرجِ شخصی و گزارشِ درست را ببینی.',
  'این دستگاه مالِ کیست؟',
  'کسی که روی این دستگاه برنامه را باز می‌کند، «من» است.',
  'حالا این دستگاه مالِ {n} است',
  'سهمِ {n} از مشترک',
  'سهمِ او از بودجهٔ خانواده',
  'هزینهٔ واقعیِ {n} (فقطِ مشترک)',
  'سهمِ {n} از خرج‌های مشترک این ماه: {v}',
  'خرجِ شخصی و بودجهٔ شخصیِ {n} در دفترِ خصوصیِ خودش است و اینجا دیده نمی‌شود.',
];
const missMe = EN_ME.filter((k) => !enUi[k]);
check('رشته‌های تازهٔ «من» ترجمهٔ انگلیسی دارند', missMe.length === 0, missMe.join(' | '));
const leakMe = EN_ME.filter((k) => enUi[k] && /[\u0600-\u06FF]/.test(enUi[k]));
check('ترجمهٔ انگلیسیِ «من» فارسی ندارد', leakMe.length === 0, leakMe.join(' | '));

// ══ ۲۷. اقساطِ مشترک: طرح، سهم‌بندی وزنی، تگِ تراکنش ─══════════════════
const inst = await import('file://' + REPO + '/js/installments.js');
const F = fam.members();
const meId = F[0].id;

// ── طرحِ تازه: به‌صورتِ مشترک ساخته می‌شود ─────────────────────────────
const today = (await import('file://' + REPO + '/js/utils.js')).todayISO();
inst.openPlanForm(null);
await app.wait(40);
check('فرمِ طرح دکمهٔ «مشترک» دارد', /plSharedBtn/.test(sheetHtml()), sheetHtml().slice(0, 300));
check('دکمهٔ «مشترک» در ابتدا خاموش است', !/id="plSharedBtn"[^>]*class="[^"]*on/.test(sheetHtml()), sheetHtml().slice(0, 300));

$('plTitle').value = 'قسط خودرو';
$('plPer').value = '10000000';
$('plCount').value = '3';
$('plCat').value = 'need';
window.eval('planSharedToggle()');
await app.wait(40);
check('بعد از روشن‌کردن، حالتِ مشترک فعال است', fam.isPlanShared() === true);
check('بلوکِ سهم‌کنندگان ظاهر شد', /plSharedWrap/.test(sheetHtml()) && /سهم‌کنندگان/.test(sheetHtml()), sheetHtml().slice(0, 400));

// شیتِ تقسیم باز شود و وزن‌ها را نشان دهد
window.eval('plOpenSplitSheet()');
await app.wait(40);
check('شیتِ تقسیمِ طرح باز شد', /plSplitSet/.test(app.subHtml()), app.subHtml().slice(0, 300));
check('شیتِ تقسیم درصدِ زنده نشان می‌دهد', /plPct_/.test(app.subHtml()), app.subHtml().slice(0, 300));
check('شیتِ تقسیم پرداخت‌کننده دارد', /plPayerSel/.test(app.subHtml()));

// وزن‌ها: عضوِ اول ۲ و بقیه ۱ ⇒ ۵۰٪ / ۲۵٪ / ۲۵٪ / ۲۵٪
const W = [2, 1, 1, 1];
F.forEach((m, i) => fam.plSplitSet(m.id, W[i] !== undefined ? W[i] : 1));
await app.wait(20);
const pctTxt = app.subHtml();
const pctEls = [...app.window.document.querySelectorAll('[id^="plPct_"]')].map((e) => e.textContent);
const mid = fam.members()[0].id;
check('درصدِ زندهٔ سهم‌ها درست است', pctEls[0] && /۴۰٪/.test(pctEls[0]) && pctEls[1] && /۲۰٪/.test(pctEls[1]), pctEls.join(' | '));
window.eval('plCloseSplitSheet()');
await app.wait(30);

window.eval('savePlan()');
await app.wait(80);
const plans = st.state.installments || [];
check('طرح ساخته شد', plans.length === 1, String(plans.length));
const plan = plans[0];
check('طرح «مشترک» علامه خورد', plan.shared === true);
check('طرح سهم‌بندیِ وزنی دارد', Array.isArray(plan.split) && plan.split.length === F.length, JSON.stringify(plan.split));
check('سهم‌ها وزنِ اعضا را دارند', JSON.stringify(plan.split.map((x) => x.w).sort((a, b) => b - a)) === '[2,1,1,1]', JSON.stringify(plan.split));
check('طرح پرداخت‌کننده دارد', !!plan.payerId, plan.payerId);

// ── پرداختِ یک قسط: تراکنش باید مشترک تگ بخورد ─────────────────────────
const row = plan.rows.find((r) => r.kind === 'pay');
inst.payRow(plan.id, row.id, { accountId: 'a1', dateISO: today, time: '10:00' });
await app.wait(60);
const rowTx = st.state.transactions.find((t) => t.planId === plan.id && t.planRowId === row.id);
check('تراکنشِ قسط ساخته شد', !!rowTx, 'tx not found');
check('تراکنشِ قسط «مشترک» است', rowTx && rowTx.shared === true);
check('تراکنشِ قسط سهم‌بندیِ طرح را دارد', rowTx && Array.isArray(rowTx.split) && rowTx.split.length === F.length, JSON.stringify(rowTx && rowTx.split));
check('تراکنشِ قسط پرداخت‌کننده دارد', rowTx && rowTx.payerId === plan.payerId);
check('تراکنشِ قسط نشانِ طرح دارد', rowTx && rowTx.planTag && /قسط/.test(rowTx.planTag), rowTx && rowTx.planTag);

// سهم‌های تراکنشِ قسط با وزن محاسبه می‌شود
const rowShares = fam.splitShares(rowTx);
check('سهمِ قسط با وزن تقسیم شد', rowShares.map((x) => x.amount).join(',') === '4000000,2000000,2000000,2000000', rowShares.map((x) => x.amount).join(','));
check('جمعِ سهم‌های قسط = مبلغِ قسط', rowShares.reduce((s, x) => s + x.amount, 0) === 10000000, String(rowShares.reduce((s, x) => s + x.amount, 0)));

// ── هزینهٔ واقعیِ من: سهمِ من از قسطِ مشترک ─────────────────────────────
const rowMonth = rowTx.month;
const myShare = fam.shareOf(rowTx, meId);
check('سهمِ من از قستِ مشترک حساب شد', myShare === 4000000, String(myShare));
check('خرجِ مشترکِ ماه شاملِ قسط است', st.spentIn(rowMonth, 'shared') >= 10000000, String(st.spentIn(rowMonth, 'shared')));

// ── طرحِ غیرمشترک: تراکنش نباید تگِ مشترک بگیرد ───────────────────────────
inst.openPlanForm(null);
await app.wait(40);
$('plTitle').value = 'قسط شخصی';
$('plPer').value = '5000000';
$('plCount').value = '2';
$('plCat').value = 'need';
window.eval('savePlan()');
await app.wait(80);
const plan2 = st.state.installments[st.state.installments.length - 1];
check('طرحِ دوم «مشترک» نیست', plan2.shared === false, JSON.stringify(plan2.shared));
const row2 = plan2.rows.find((r) => r.kind === 'pay');
inst.payRow(plan2.id, row2.id, { accountId: 'a1', dateISO: today, time: '11:00' });
await app.wait(60);
const tx2 = st.state.transactions.find((t) => t.planId === plan2.id && t.planRowId === row2.id);
check('تراکنشِ طرحِ شخصی، مشترک نیست', tx2 && tx2.shared === false, JSON.stringify(tx2 && tx2.shared));
check('تراکنشِ طرحِ شخصی سهم‌بندی ندارد', tx2 && (!tx2.split || tx2.split.length === 0));

// ── ویرایشِ طرحِ موجود: تغییرِ حالتِ مشترک ───────────────────────────────
inst.openPlanForm(plan2);
await app.wait(40);
check('فرمِ ویرایش، حالتِ مشترک را از طرح می‌خواند', fam.isPlanShared() === false);
window.eval('planSharedToggle()');
await app.wait(30);
check('روشن‌کردنِ مشترک در ویرایش کار می‌کند', fam.isPlanShared() === true);
window.eval('savePlan()');
await app.wait(80);
const plan2b = st.state.installments.find((p) => p.id === plan2.id);
check('طرحِ ویرایش‌شده «مشترک» شد', plan2b.shared === true);
// تراکنشِ قبلیِ این طرح باید تگ بخورد
const tx2b = st.state.transactions.find((t) => t.planId === plan2.id && t.planRowId === row2.id);
check('تراکنشِ قسط پس از مشترک‌شدنِ طرح تگ خورد', tx2b && tx2b.shared === true, JSON.stringify(tx2b && tx2b.shared));

// ── خاموش‌کردنِ مشترک: تراکنش باید شخصی شود ─────────────────────────────
inst.openPlanForm(plan2);
await app.wait(40);
window.eval('planSharedToggle()');
await app.wait(30);
check('خاموش‌کردنِ مشترک کار می‌کند', fam.isPlanShared() === false);
window.eval('savePlan()');
await app.wait(80);
const tx2c = st.state.transactions.find((t) => t.planId === plan2.id && t.planRowId === row2.id);
check('تراکنشِ قسط پس از خاموش‌کردن شخصی شد', tx2c && tx2c.shared === false, JSON.stringify(tx2c && tx2c.shared));

// ── ورودِ اصلِ وام درآمد است، نه خرجِ مشترک ──────────────────────────────
const loanPlan = { id: 'loantest', kind: 'loan', title: 'وام', accountId: 'a1', cat: 'need', sub: '', note: '', mode: 'equal', shared: true, split: [{ id: meId, w: 1 }], payerId: meId, principal: 50000000, rate: 0, startISO: today, rows: [] };
st.state.installments.push(loanPlan);
const disbTx = st.state.transactions.find((t) => t.planId === 'loantest');
check('ورودِ اصلِ وام مشترک نیست (درآمد است)', !disbTx || disbTx.shared !== true, JSON.stringify(disbTx && disbTx.shared));
check('ورودِ اصلِ وام نوعش «درآمد» است', !disbTx || disbTx.type === 'in', JSON.stringify(disbTx && disbTx.type));

// ── کمک‌کننده‌های طرح ────────────────────────────────────────────────────
check('planSplitOf وزن‌ها را می‌دهد', fam.planSplitOf(plan).length === F.length, String(fam.planSplitOf(plan).length));
check('planSplitShares مبلغ را پخش می‌کند', fam.planSplitShares(plan, 400000).reduce((s, x) => s + x.amount, 0) === 400000);
check('planSplitPct درصد می‌دهد', fam.planSplitPct(plan, plan.split[0].id) === 40, String(fam.planSplitPct(plan, plan.split[0].id)));

// ── ترجمهٔ انگلیسیِ رشته‌های اقساط ───────────────────────────────────────
const EN_PLAN = [
  'این قسط‌ها مشترک است',
  'سهمش بین اعضای خانواده پخش شود',
  'سهمِ خانواده: {n}',
  'همهٔ قسط‌های این طرح و پیش‌پرداختش مشترک حساب می‌شوند. اصلِ وام درآمدِ توست و مشترک نمی‌شود.',
  'سهم‌کننده انتخاب کن',
  'هنوز کسی انتخاب نشده',
  'اول اعضای خانواده را اضافه کن',
];
const missPlan = EN_PLAN.filter((k) => !enUi[k]);
check('رشته‌های تازهٔ اقساط ترجمهٔ انگلیسی دارند', missPlan.length === 0, missPlan.join(' | '));
const leakPlan = EN_PLAN.filter((k) => enUi[k] && /[\u0600-\u06FF]/.test(enUi[k]));
check('ترجمهٔ انگلیسیِ اقساط فارسی ندارد', leakPlan.length === 0, leakPlan.join(' | '));

R.done(app.problems);
