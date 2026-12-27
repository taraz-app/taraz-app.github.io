import { esc, fmt, fmtShort, store, toast, uid, todayISO, haptic, toFa, infoTip, amountWords, pctSign, decSep, calcEval, nowHM, celebrate } from './utils.js';
import { icon } from './icons.js';
import { hasGeminiKey, readInvoiceImage, readPaperTxImage, readAnyImage, readSmsText, readCardImage, textDetectorOk, lastJpegB64 } from './scan.js';
import { parseBankSms, countTxBlocks } from './sms.js';
import { rememberScan, listScans, loadScan, deleteScan } from './scanhist.js';
import { cardHtml, cardDigits, luhnOk, bankByBin, bankByName, fmtCardNo, allBanks, allExchanges } from './cards.js';
import { apickHtml, apickSetExclude, acctVisual, acctBalText } from './acctpick.js';
import { jalaliNow, monthOfISO, fmtDate, monthLabel, curMonthKey, shiftMonth, bookNow, bookCalendar } from './jalali.js';
import { jalaliMonths, gregMonths } from './i18n.js';
import { closeModal, openModal, openSubModal, closeSubModal, askConfirm } from './modal.js';
import { render } from './view.js';
import {
  ACCT_TYPES,
  CATS,
  KNOWN_BANKS,
  accountById,
  accountCurrent,
  addCustomCurrency,
  allCurrencies,
  curName,
  isBigUnit,
  catById,
  loanFlow,
  catCeiling,
  catCarried,
  catSpent,
  isInvoice,
  isTransfer,
  pocketItems,
  runningBalanceByTxId,
  save,
  sortTxs,
  state,
  accountGroups, activeAccounts, archivedAccounts,
  displayTxs,
  institutionOf, baseCur, rateOf, incomeIn,
  isRefundTx, isReversed, refundedToman, refundedInTxUnit, invoiceLineRemain,
  allocShares, accountRate } from './state.js';
import { t as tr } from './i18n.js';
import { titleChipsHtml, subChipsHtml, lookupTitle, learnTitle, subsFor, subLabel, subTotals } from './subs.js';
import { pickSub } from './subsui.js';
import { members, hasFamily, memberById, myMemberId, memberName, colorOf, splitOf, splitShares, shareOf, isShared, hasActiveSharedAccount, addFamilyNotice, splitMemberRowHtml, splitSumHtml, splitNamesText } from './family.js';
import { accountOwnerId, payerOf } from './state.js';

const LAST_ACCT_KEY = 'capital_last_account';
const LAST_TRANSFER_KEY = 'capital_last_transfer';

function rememberAccount(id) {
  if (id) store.set(LAST_ACCT_KEY, id);
}

// آخرین مبدأ/مقصدِ انتقال: دفعهٔ بعد همان دو حساب پیش‌فرض می‌شوند (نه دو حساب اولِ لیست)
function rememberTransfer(from, to) {
  if (from && to && from !== to) store.set(LAST_TRANSFER_KEY, JSON.stringify({ from, to, at: Date.now() }));
}

function lastTransferPair() {
  try {
    const p = JSON.parse(store.get(LAST_TRANSFER_KEY) || 'null');
    const ok = (id) => {
      const a = id && accountById(id);
      return a && !a.archived ? id : '';
    };
    return { from: ok(p && p.from), to: ok(p && p.to) };
  } catch (e) {
    return { from: '', to: '' };
  }
}

function lastAccountId() {
  const id = store.get(LAST_ACCT_KEY);
  if (id && accountById(id)) return id;
  const act = activeAccounts();
  return act[0] ? act[0].id : '';
}

const CUSTOM_CUR = '__custom__';

// گزینه‌های واحد پول + گزینه «سایر» برای افزودن دستی
function currencyOptions(selected) {
  return (
    allCurrencies()
      .map((c) => `<option value="${esc(c)}" ${c === selected ? 'selected' : ''}>${esc(curName(c))}</option>`)
      .join('') + `<option value="${CUSTOM_CUR}">${tr('سایر (افزودن دستی…)')}</option>`
  );
}

export function toggleCustomCurrency(prefix) {
  const sel = document.getElementById(prefix + 'Cur');
  const wrap = document.getElementById(prefix + 'CurCustomWrap');
  if (!sel || !wrap) return;
  wrap.style.display = sel.value === CUSTOM_CUR ? '' : 'none';
  if (sel.value === CUSTOM_CUR) {
    const inp = document.getElementById(prefix + 'CurCustom');
    if (inp) inp.focus();
  }
}

// خواندن واحد پول انتخاب‌شده؛ اگر دستی بود، به لیست واحدها هم اضافه می‌شود
function readCurrencyChoice(prefix) {
  const sel = document.getElementById(prefix + 'Cur');
  if (!sel) return baseCur();
  if (sel.value !== CUSTOM_CUR) return sel.value;
  const inp = document.getElementById(prefix + 'CurCustom');
  const name = (inp ? inp.value : '').trim();
  if (!name) return null;
  addCustomCurrency(name);
  return name;
}

let editingTxId = null;
let txReturnTo = ''; // فراخوانیِ صفحه‌ای که فرم از آن باز شده؛ بعد از ذخیره/حذف همان‌جا برمی‌گردیم
let editingAcctId = null;
// دامنهٔ حساب: شخصی (فقط صاحبش) یا اشتراکی (خانواده می‌بیند و خرج ثبت می‌کند)
let acctScope = 'private';
let acctShowBal = false;
// ذخیرهٔ معوقِ حساب وقتی دامنه‌اش عوض می‌شود (تا اول پیش‌نمایشِ اثر نشان داده شود)
let pendingAcctSave = null;
let editingInvId = null;
let editingTransferPair = null;
let transferStoredRates = {};
let txMode = 'simple';
let draftLines = [];
let txSub = '';
let paperDraft = [];

// بلوک زیرشاخه (مرحلهٔ ۲) + خط خلاصهٔ «پاکت › زیرشاخه»
function txSubBlockHtml(cat, sub) {
  return subChipsHtml(cat, sub, 'setTxSub');
}
let txSubSuggested = false;
// حالتِ «مشترک»: سهم‌کنندگان و وزنشان + پرداخت‌کننده
let txShared = false;
let txSplit = [];
let txPayer = '';

// برچسب‌های تفریح: 'social' (با دیگران) · 'play' (بازی: خودت بازیگر بودی)
let txTags = [];
export const FUN_TAGS = [
  { id: 'social', emoji: '👥', get label() { return tr('با دیگران'); } },
  { id: 'play', emoji: '🎲', get label() { return tr('بازی'); } },
];
export function funTagsHtml(tags, onPick) {
  return `<div class="funtags">${FUN_TAGS.map((t) => `<button type="button" class="chip ${tags.includes(t.id) ? 'on' : ''}" data-tag="${t.id}" onclick="${onPick}(this)">${t.emoji} ${t.label}</button>`).join('')}${infoTip(tr('بازی یعنی خودت بازیگر بودی — ساختی، یاد گرفتی، حرکت کردی، بازی کردی — نه فقط تماشا و خرید.'))}</div>`;
}
function toggleTag(list, id) {
  const i = list.indexOf(id);
  if (i >= 0) list.splice(i, 1); else list.push(id);
  return list;
}
export function setTxTag(btn) {
  toggleTag(txTags, btn.dataset.tag);
  btn.classList.toggle('on', txTags.includes(btn.dataset.tag));
}
// «مطمئن نیستی؟» — آزمون چهارسؤالی تفریح/هدررفت، فقط وقتی کاربر خودش بخواهد
export const QUIZ = [
  { id: 'q1', get t() { return tr('بعدش حس خوبی داشتی، نه پشیمانی؟'); } },
  { id: 'q2', get t() { return tr('از قبل انتخابش کرده بودی، نه این‌که پیش آمد؟'); } },
  { id: 'q3', get t() { return tr('خودت وسطش بودی یا با کسی بودی — نه فقط تماشا و خرید؟'); } },
  { id: 'q4', get t() { return tr('بدون قرض و بدون دست‌زدن به سهم پاکت دیگر بود؟'); } },
];
export function hesitHtml(cat, onPick) {
  if (cat !== 'fun' && cat !== 'waste') return '';
  return `<div class="hesit"><button type="button" class="link" onclick="toggleQuiz(this,'${onPick}')">${tr('مطمئن نیستی تفریح است یا اتلاف؟')}</button><div class="quiz" style="display:none"></div></div>`;
}
let quizAns = {};
export function toggleQuiz(btn, onPick) {
  const box = btn.nextElementSibling;
  if (!box) return;
  if (box.style.display !== 'none') { box.style.display = 'none'; return; }
  quizAns = {};
  box.dataset.pick = onPick;
  box.innerHTML = QUIZ.map((q) => `<div class="qrow"><span>${q.t}</span><div class="seg"><button type="button" onclick="quizAnswer('${q.id}',1,this)">${tr('بله')}</button><button type="button" onclick="quizAnswer('${q.id}',0,this)">${tr('نه')}</button></div></div>`).join('') + '<div class="qres"></div>';
  box.style.display = '';
}
export function quizAnswer(id, v, btn) {
  quizAns[id] = v;
  const seg = btn.parentElement;
  [...seg.children].forEach((b) => b.classList.remove('on'));
  btn.classList.add('on');
  const box = seg.closest('.quiz');
  const res = box.querySelector('.qres');
  if (Object.keys(quizAns).length < QUIZ.length) { res.innerHTML = ''; return; }
  const yes = Object.values(quizAns).reduce((a, b) => a + b, 0);
  const sug = yes >= 3 ? 'fun' : 'waste';
  const txt = yes >= 3 ? tr('بیشتر شبیه تفریح است — لذتی که انتخاب شده و چیزی را خراب نکرده.') : tr('بیشتر شبیه اتلاف است — نه از قصد بود، نه چیزی ازش ماند. اسمش را که بنویسی، نصف راه رفته است.');
  const c = CATS.find((x) => x.id === sug);
  res.innerHTML = `${txt} <button type="button" class="btn sm" style="margin-inline-start:6px;border-color:${c.color};color:${c.color}" onclick="${box.dataset.pick}('${sug}')">${tr('بگذار در')} ${c.label}</button>`;
}
export function quizPickTx(cat) {
  const b = document.querySelector(`#txCats .chip[data-cat="${cat}"]`);
  if (b) setTxCat(b);
}
export function quizPickQa(cat) {
  qaSetCat(cat);
}
function catSummaryHtml(cat, sub) {
  const c = CATS.find((x) => x.id === cat);
  if (!c) return '';
  let live = '';
  if (sub) {
    const mk = curMonthKey();
    const cur = (subTotals(mk, cat).rows.find((r) => r.sub === sub) || {}).amount || 0;
    const prev = (subTotals(shiftMonth(mk, -1), cat).rows.find((r) => r.sub === sub) || {}).amount || 0;
    if (cur || prev) live = `<div class="cat-live">${tr('این ماه')} <b>${fmtShort(cur)}</b>${prev ? ` · ${tr('ماه قبل')} ${fmtShort(prev)} ${cur > prev * 1.1 ? '<span class="val red">↑</span>' : cur < prev * 0.9 ? '<span class="val green">↓</span>' : ''}` : ''}</div>`;
  }
  return `<div class="cat-line"><span class="dot" style="background:${c.color}"></span>${esc(c.label)} <span class="sep">›</span> ${sub ? esc(subLabel(sub)) : '<span class="q">?</span>'}${txSubSuggested ? `<span class="sugg">${icon('sparkle')} ${tr('پیشنهاد از قبل')}</span>` : ''}</div>${live}`;
}
function paintTxSub(cat) {
  const sw = document.getElementById('txSubWrap');
  if (sw) { sw.innerHTML = txSubBlockHtml(cat, txSub) + (cat === 'fun' ? funTagsHtml(txTags, 'setTxTag') : '') + hesitHtml(cat, 'quizPickTx'); sw.style.display = ''; }
  paintCatSummary();
}
function paintCatSummary() {
  const active = document.querySelector('#txCats .chip.on');
  const el = document.getElementById('txCatSummary');
  if (el) el.innerHTML = catSummaryHtml(active ? active.dataset.cat : 'need', txSub);
}
function catChipsHtml(selected, onclickName, extraArg) {
  // پاکت قرض/امانت فقط از بخش «طلب و بدهی» پر می‌شود؛ در فرم تراکنش نمایش داده نمی‌شود
  return CATS.filter((c) => !c.loan).map((c) => {
    const on = c.id === selected;
    const extra = extraArg ? ",'" + extraArg + "'" : '';
    return `<button type="button" class="chip ${on ? 'on' : ''}" data-cat="${c.id}"
      style="${on ? 'background:' + c.color : ''}"
      onclick="${onclickName}(this${extra})">
      ${icon('cat_' + c.id)} ${c.label}
    </button>`;
  }).join('');
}

function nearlyZero(n) {
  return Math.abs(n) < 0.000001;
}

export function openTxForm(tx, opts) {
  txTouched = [];
  txReturnTo = (opts && opts.back) || '';
  if (tx && isTransfer(tx)) {
    openTransferForm(tx);
    return;
  }
  // کارمزدِ انتقال جدا ویرایش نمی‌شود؛ از فرمِ خودِ انتقال مدیریت می‌شود
  if (tx && tx.nobal && tx.pair) {
    openTransferForm(tx);
    return;
  }
  // سندِ برگشتِ پول از شیتِ خودش مدیریت می‌شود (دیدنِ خرید، ویرایش، لغو)
  if (tx && tx.refund) {
    openRefundDetail(tx);
    return;
  }
  if (tx && tx.planId) {
    import('./installments.js').then((m) => m.openPlanDetail(tx.planId));
    toast(tr('این تراکنش از بخش اقساط ساخته شده؛ همان‌جا ویرایشش کن'));
    return;
  }
  if (tx && tx.debtId) {
    // تراکنشِ وصل به طلب/بدهی از خودِ آن بخش ویرایش می‌شود تا هماهنگ بماند
    const d = (state.debts || []).find((x) => x.id === tx.debtId);
    if (d) {
      import('./debts.js').then((m) => m.openDebtForm(d));
      toast(tr('این تراکنش از بخش طلب/بدهی ساخته شده؛ همان‌جا ویرایشش کن'));
      return;
    }
  }

  if (activeAccounts().length === 0) {
    openModal(`
      <h2>${tr('ابتدا یک حساب بساز')}</h2>
      <div class="empty"><span class="ib lg muted">${icon('card')}</span>${tr('برای ثبت تراکنش باید حداقل یک حساب یا کارت تعریف کنی.')}</div>
      <button class="btn primary block" onclick="closeModal();switchTab('accounts');openAccountForm()">${tr('ساخت حساب')}</button>`);
    return;
  }
  // تراکنش جدید → فرم سریع دو مرحله‌ای (مگر اینکه فرم کامل خواسته شده باشد)
  if (!tx && !(opts && opts.full)) {
    openQuickTx(opts || {});
    return;
  }

  editingTxId = tx ? tx.id : null;
  const isEdit = !!tx;
  const pre = (opts && opts.prefill) || {};
  const type = tx ? tx.type : pre.type || 'out';
  const presetCat = !tx && (pre.cat || (opts && opts.cat)) ? pre.cat || opts.cat : null;

  txMode = tx && isInvoice(tx) ? 'invoice' : 'simple';
  draftLines = tx && isInvoice(tx) ? tx.lines.map((l) => Object.assign({}, l, { amount: l.disc > 0 && l.gross > 0 ? l.gross : l.amount })) : [];
  txSub = tx && !isInvoice(tx) ? tx.sub || '' : (pre.sub || '');
  txTags = tx && Array.isArray(tx.tags) ? tx.tags.slice() : [];
  txShared = !!(tx && tx.shared);
  txSplit = tx && Array.isArray(tx.split)
    ? tx.split.map((x) => ({
        id: x.id,
        w: Math.max(0, Number(x.w) || 0),
        fixed: x.fixed != null && Number(x.fixed) > 0 ? Number(x.fixed) : null,
      }))
    : [];
  txPayer = (tx && tx.payerId) || '';

  const selectedAccountId = tx ? tx.accountId : pre.accountId || lastAccountId();
  const selectedAccount = accountById(selectedAccountId);
  const amountCur = selectedAccount ? selectedAccount.currency : baseCur();
  const defaultCat = tx && !isInvoice(tx) ? (tx.cat === 'loan' ? 'need' : tx.cat) : presetCat || 'need';
  const pickedCat = tx || presetCat || pre.cat ? defaultCat : null; // تراکنش تازه: پاکت هنوز انتخاب نشده
  const showReflect = !!(pickedCat === 'waste' && type === 'out' && txMode === 'simple');

  openModal(`
    <button class="x" onclick="cancelTxForm()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${isEdit ? (txMode === 'invoice' ? tr('ویرایش فاکتور') : tr('ویرایش تراکنش')) : tr('تراکنش جدید')}</h2>
    <div id="txStep1">
    <div class="seg" id="txTypeSeg" style="margin-bottom:10px">
      <button class="${type === 'out' ? 'on out' : ''}" data-t="out" onclick="setTxType(this)">${tr('خرج')} −</button>
      <button class="${type === 'in' ? 'on' : ''}" data-t="in" onclick="setTxType(this)">${tr('درآمد +')}</button>
    </div>
    <div class="seg" id="txModeSeg" style="margin-bottom:14px;${type === 'in' ? 'display:none' : ''}">
      <button class="${txMode === 'simple' ? 'on' : ''}" data-m="simple" onclick="setTxMode(this)">${tr('خرج ساده')}</button>
      <button class="${txMode === 'invoice' ? 'on' : ''}" data-m="invoice" onclick="setTxMode(this)">${tr('فاکتور')}</button>
    </div>
    <div id="txScanWrap" style="${isEdit ? 'display:none' : ''}">
      <input id="scanCam" type="file" accept="image/*" capture="environment" style="display:none" onchange="onScanPhoto(this)">
      <input id="scanGal" type="file" accept="image/*" style="display:none" onchange="onScanPhoto(this)">
      <div id="txScanRow" style="margin-bottom:12px;${type === 'in' ? 'display:none' : ''}">
        <button type="button" class="btn block" onclick="toggleScanPick()">${icon('scan')} ${tr('خواندن از عکس یا متن')} <span class="small muted">· ${tr('فاکتور، لیست یا پیامک بانک')}</span></button>
        <div class="row scan-pick" id="scanPick" style="display:none;margin-top:8px">
          <button type="button" class="btn sm" style="flex:1" onclick="startScan('cam')">${icon('camera')} ${tr('دوربین')}</button>
          <button type="button" class="btn sm" style="flex:1" onclick="startScan('gal')">${icon('folder')} ${tr('گالری')}</button>
          <button type="button" class="btn sm" style="flex:1" onclick="openScanText()">${icon('doc')} ${tr('متن پیامک')}</button>
        </div>
        <div id="scanHist"></div>
        <div id="scanVerdict"></div>
      </div>
    </div>
    <div class="field"><label>${tr('عنوان')}</label>
      <input class="input" id="txNote" placeholder="${txMode === 'invoice' ? tr('مثلاً: فروشگاه رفاه') : tr('مثلاً: خرید هفتگی')}" value="${tx ? esc(tx.note || '') : esc(pre.note || '')}" oninput="onTxNoteInput(this)">
      <div id="txTitleChips" style="margin-top:8px;${type === 'in' || txMode === 'invoice' ? 'display:none' : ''}">${titleChipsHtml(defaultCat, 'pickTxTitle')}</div>
    </div>
    <div class="field"><label id="txAmountLbl">${txMode === 'invoice' ? tr('مبلغ کل فاکتور') : tr('مبلغ')} (${esc(curName(amountCur))})</label>
      <input class="input" id="txAmount" type="number" step="any" inputmode="decimal" min="0" placeholder="${tr('مثلاً 250000')}" value="${tx ? tx.amount : pre.amount || ''}" oninput="onTxAmountInput()">
    </div>
    <div id="txUnitWrap" style="${txMode === 'invoice' ? 'display:none' : ''}">
      <div class="row">
        <div class="col field"><label>${tr('قیمت واحد')}</label>
          <input class="input" id="txUnitPrice" type="number" step="any" inputmode="decimal" min="0" placeholder="${tr('مثلاً 80000')}" value="${tx && tx.unitPrice ? tx.unitPrice : ''}" oninput="syncTxUnitTotal('p')">
        </div>
        <div class="col field"><label>${tr('مقدار')}</label>
          <input class="input" id="txQty" type="number" step="any" inputmode="decimal" min="0" placeholder="${tr('مثلاً ۲.۵')}" value="${tx && tx.qty ? tx.qty : ''}" oninput="syncTxUnitTotal('q')">
        </div>
      </div>
      <div class="field"><label>${tr('واحد (اختیاری)')}</label>
        <input class="input" id="txUnit" placeholder="${tr('عدد / کیلو / گرم')}" value="${tx && tx.unit ? esc(tx.unit) : ''}">
      </div>
    </div>
    <div class="field"><label>${tr('از کدام حساب؟')}</label>
      <div id="txAccountWrap">${txAccountPickerHtml(selectedAccountId)}</div>
    </div>
    <button type="button" class="btn block ${txShared ? 'primary on' : ''}" id="txSharedBtn" style="margin:-2px 0 12px;${type === 'in' ? 'display:none' : ''}" onclick="txSharedToggle()">${icon('user')} ${tr('این خرج مشترک است')} <span class="small muted">· ${tr('سهمش بین اعضای خانواده پخش شود')}</span></button>
    <div id="txFamWrap" style="margin:-6px 0 12px">${txFamilyBlockHtml()}</div>
    <button type="button" class="btn block" id="txInstallBtn" style="margin:-2px 0 12px;${type === 'in' || isEdit ? 'display:none' : ''}" onclick="txToInstallmentPlan()">${icon('calendar')} ${tr('قسطی است')} <span class="small muted">· ${tr('این خرید را با اقساط ثبت کن')}</span></button>
    <div class="row" style="flex-wrap:nowrap">
      <div class="field col" style="min-width:0"><label>${tr('تاریخ')}</label>
        <input class="input" id="txDate" type="date" value="${tx ? tx.dateISO : pre.dateISO || todayISO()}">
      </div>
      <div class="field" style="flex:0 0 34%"><label>${tr('ساعت (اختیاری)')}</label>
        <input class="input" id="txTime" type="time" dir="ltr" value="${tx ? tx.time || '' : ''}" placeholder="${tr('الان')}">
      </div>
    </div>
    <div id="txInvoiceWrap" style="${txMode === 'invoice' ? '' : 'display:none'}">
      <div id="txLines"></div>
      <div id="txRemain" class="hint" style="margin:8px 0 10px"></div>
      <div class="row" style="margin-bottom:12px">
        <button type="button" class="btn sm" style="flex:1" onclick="addTxLine()">${icon('plus')} ${tr('قلم')}</button>
        <button type="button" class="btn sm" style="flex:1" onclick="addRemainderLine()">${tr('مانده را «سایر» کن')}</button>
      </div>
    </div>
    <button type="button" class="btn primary block" id="txNextBtn" onclick="txNext()">${type === 'in' ? (isEdit ? tr('ذخیره تغییرات') : tr('ثبت')) : tr('ادامه') + ' ←'}</button>
    ${isEdit && isReversed(tx) ? `<div class="hint" style="margin-top:8px;color:var(--green)">${icon('refund')} ${tr('پولِ این خرید کامل برگشته؛ دیگر خرج حساب نمی‌شود.')}</div>` : ''}
    ${isEdit && canRefund(tx) ? `<button class="btn block" style="margin-top:8px" onclick="openRefundForm('${tx.id}')">${icon('refund')} ${refundedToman(tx) > 0 ? tr('برگشتِ پول (ادامه)') : tr('پولش برگشت')}</button>` : ''}
    ${isEdit && isInvoice(tx) && canRefund(tx) ? `<button class="btn block" style="margin-top:8px" onclick="openLineRefund('${tx.id}')">${icon('receipt')} ${tr('پس دادنِ یک قلم از این فاکتور')}</button>` : ''}
    ${isEdit ? `<button class="btn danger block" style="margin-top:8px" onclick="delTx('${tx.id}')">${txMode === 'invoice' ? tr('حذف این فاکتور') : tr('حذف این تراکنش')}</button>` : ''}
    </div>
    <div id="txStep2" style="display:none">
      <button type="button" class="sback" onclick="txBack()">${icon('chevR')} ${tr('act.back')}</button>
      <div class="tx-recap" id="txRecap"></div>
      <div id="txLineCats"></div>
    <div class="field catbox" id="txCatWrap" style="${type === 'in' || txMode === 'invoice' ? 'display:none' : ''}">
      <label>${tr('پاکت')} ${infoTip(tr('ضروریات: اجاره، خوراک، قبض. آزادی مالی: پس‌انداز و سرمایه‌گذاری. تفریح: هر چیزی که فقط برای لذت است. نیکوکاری: کمک و هدیه. هدررفت: خرجی که بعدش پشیمان شدی.'))}</label>
      <div class="chips ${pickedCat ? 'picked' : ''}" id="txCats">${catChipsHtml(pickedCat, 'setTxCat')}<button type="button" class="chip change" onclick="txCatsExpand()">${icon('edit')} ${tr('تغییر')}</button></div>
      <div id="txSubWrap" class="subbox" style="${pickedCat ? '' : 'display:none'}">${pickedCat ? txSubBlockHtml(pickedCat, txSub) + (pickedCat === 'fun' ? funTagsHtml(txTags, 'setTxTag') : '') + hesitHtml(pickedCat, 'quizPickTx') : ''}</div>
      <div id="txCatSummary" class="cat-sum">${pickedCat ? catSummaryHtml(pickedCat, txSub) : ''}</div>
    </div>
    <div class="field" id="txReflectWrap" style="${showReflect ? '' : 'display:none'}">
      <label>${tr('اگر این خرج را نمی‌کردی، چه می‌شد؟')}</label>
      <textarea class="input" id="txReflect" placeholder="${tr('مثلاً: می‌توانستم همان پول را پس‌انداز کنم...')}">${tx && tx.reflect ? esc(tx.reflect) : ''}</textarea>
    </div>
      <button type="button" class="btn block" id="txInstallBtn2" style="margin-bottom:10px;${type === 'in' || isEdit ? 'display:none' : ''}" onclick="txToInstallmentPlan()">${icon('calendar')} ${tr('قسطی است')} <span class="small muted">· ${tr('این خرید را با اقساط ثبت کن')}</span></button>
      <button class="btn primary block" onclick="saveTx()">${isEdit ? tr('ذخیره تغییرات') : tr('ثبت')}</button>
    </div>
  `);
  { const ai = document.getElementById('txAmount'); if (ai) ai.dataset.cur = amountCur; } // ارزِ مبدأ برای تبدیل هنگام تغییر حساب
  if (txMode === 'invoice') {
    if (!draftLines.length) addTxLine(presetCat || 'need');
    else renderTxLines();
  } else if (type === 'in') {
    applyTxModeUi();
  }
}

// ── حالتِ مشترک: سهم‌کنندگان، وزن‌ها و پرداخت‌کننده ─────────────────────────
// انتخابگرِ حساب: در حالتِ مشترک همهٔ حساب‌ها می‌آیند (حتی حسابِ شخصیِ خودم) و
// «بدون حساب» هم ممکن است؛ در حالتِ شخصی فقط حساب‌های شخصی می‌آیند.
function txAccountPickerHtml(selected) {
  return apickHtml({
    id: 'txAccount',
    selected: selected || '',
    // «بدون حساب» فقط در حالتِ مشترک، آن هم فقط وقتی حسابِ مشترکِ فعال نداریم
    allowNone: txShared && !hasActiveSharedAccount(),
    noneLabel: tr('بدون حساب'),
    onchange: 'txAccountChanged()',
  });
}

// بلوکِ خانواده در فرمِ تراکنش: پرداخت‌کننده (از کدام جیب) و مصرف‌کننده (برای چه کسی)
function txMemberOptions(sel) {
  return members()
    .map((m) => `<option value="${m.id}" ${m.id === sel ? 'selected' : ''}>${esc(m.name)}${m.id === myMemberId() ? ' · ' + tr('من') : ''}</option>`)
    .join('');
}

// خلاصهٔ حالتِ مشترک داخلِ فرم
function txSharedBlockHtml() {
  if (!txShared) return '';
  const names = splitNamesText(txSplit);
  const acc = accountById((document.getElementById('txAccount') || {}).value);
  return `<div class="row" style="justify-content:space-between;align-items:center;gap:8px">
    <div style="font-weight:600">${icon('user')} ${tr('سهم‌کنندگان')}</div>
    <button type="button" class="btn sm" onclick="txOpenSplitSheet()">${tr('تغییر')}</button>
  </div>
  <div class="small muted" style="margin-top:6px">${tr('سهم: {n}', { n: names || tr('هنوز کسی انتخاب نشده') })}</div>
  <div class="small muted">${tr('از حساب: {a}', { a: acc ? esc(acc.name) : tr('بدون حساب') })}</div>`;
}

// بلوکِ کاملِ «این خرج برای خانواده».
// پرداخت‌کننده از روی حسابِ انتخابی معلوم می‌شود (صاحبِ حساب)؛ فقط وقتی
// هیچ حسابی نیست (خرجِ مشترکِ بدونِ حساب) پرسیده می‌شود که چه کسی پرداخت کرده.
function txFamilyBlockHtml() {
  if (!hasFamily()) return '';
  const acc = accountById((document.getElementById('txAccount') || {}).value);
  const owner = acc ? accountOwnerId(acc) : '';
  const payer = owner || txPayer || myMemberId() || '';
  const shared = txSharedBlockHtml();
  if (!txShared) {
    // خرجِ شخصی: فقط وقتی پرداخت‌کننده کسِ دیگری است، یادآوری می‌کنیم
    if (!payer || payer === myMemberId()) return '';
    return `<div class="small muted" style="margin:-6px 0 12px">${tr('پرداخت‌کننده: {n}', { n: esc(memberName(payer)) })}</div>`;
  }
  const askPayer = !acc;
  return `<div class="card" style="padding:12px">
    <div style="font-weight:600;margin-bottom:8px;display:flex;align-items:center;gap:6px">${icon('user')} ${tr('این خرج برای خانواده')}</div>
    ${txShared ? `<div style="margin-bottom:10px">${shared}</div>` : ''}
    ${askPayer ? `<div class="field" style="margin-bottom:0"><label>${tr('پرداخت‌کننده')}</label>
      <select class="input" id="txPayerPick" onchange="txPayerPickChanged()">${txMemberOptions(payer)}</select>
      <div class="hint">${tr('این خرج به هیچ حسابی وصل نیست؛ بگو چه کسی پرداخت کرده تا خودش مطلع شود و حسابش را وصل کند.')}</div>
    </div>` : `<div class="small muted">${tr('پرداخت‌کننده: {n}', { n: esc(payer ? memberName(payer) : tr('—')) })}</div>`}
    ${acc ? `<div class="small muted">${tr('از حساب: {a}', { a: esc(acc.name) })}</div>` : ''}
  </div>`;
}

export function txSharedToggle() {
  if (!hasFamily()) {
    toast(
      tr(
        'برای «مشترک» کردنِ خرج باید اعضای خانواده را اضافه کرده باشی. بدونِ آن، این خرج واردِ دفترِ مشترکِ بین‌دستگاهی نمی‌شود.'
      )
    );
    import('./family.js').then((m) => m.openMembersSheet());
    return;
  }
  txShared = !txShared;
  if (txShared) {
    if (!txSplit.length) txSplit = members().map((m) => ({ id: m.id, w: Number(m.weight) || 1, fixed: null }));
    if (!txPayer) txPayer = myMemberId() || (members()[0] || {}).id || '';
  } else {
    // مشترک خاموش شد: اگر «بدون حساب» مانده بود، یک حسابِ شخصی بردار
    const sel = document.getElementById('txAccount');
    if (sel && !sel.value) {
      const alt = activeAccounts().filter((a) => a.scope !== 'shared')[0];
      if (alt) {
        sel.value = alt.id;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }
  }
  txPaintShared();
}

// تگِ مشترک مستقل از نوعِ حساب است: انتخابِ حسابِ اشتراکی، خرج را خودکار «مشترک»
// نمی‌کند؛ فقط یک یادآوری می‌دهد که اگر خرج برای خانواده بود، «مشترک» را بزن.
export function txAccountChanged() {
  const a = accountById((document.getElementById('txAccount') || {}).value);
  if (a && a.scope === 'shared' && !txShared) {
    toast(tr('این حساب مشترک است. اگر این خرج مالِ خانواده بود، «مشترک» را بزن.'));
  }
  // پرداخت‌کننده از روی حسابِ انتخابی معلوم می‌شود: صاحبِ حساب
  const owner = accountOwnerId(a);
  if (owner) txPayer = owner;
  else if (!txPayer) txPayer = myMemberId() || (members()[0] || {}).id || '';
  syncTxAmountLabel();
  txPaintShared();
}

// تغییرِ پرداخت‌کننده در فرمِ تراکنش (فقط در حالتِ «بدون حساب» پرسیده می‌شود)
export function txPayerPickChanged() {
  const el = document.getElementById('txPayerPick');
  if (el) txPayer = el.value || '';
  txPaintShared();
}

// راهنمای مالکِ حساب (چه کسی این حساب را دارد)
export function acctOwnerHint() {
  const el = document.getElementById('aOwner');
  const hint = document.getElementById('aOwnerHint');
  if (!el || !hint) return;
  const id = el.value;
  hint.textContent = id
    ? tr('خرج‌های این حساب در پاکتِ {n} می‌نشینند و پولش از جیبِ او حساب می‌شود.', { n: esc(memberName(id)) })
    : tr('نامشخص: خرج‌های این حساب به «من» نسبت داده می‌شوند.');
}

export function txPaintShared() {
  const wrap = document.getElementById('txFamWrap');
  if (wrap) wrap.innerHTML = txFamilyBlockHtml();
  const btn = document.getElementById('txSharedBtn');
  if (btn) {
    btn.classList.toggle('primary', txShared);
    btn.classList.toggle('on', txShared);
  }
  const aw = document.getElementById('txAccountWrap');
  if (aw) {
    const cur = (document.getElementById('txAccount') || {}).value || '';
    aw.innerHTML = txAccountPickerHtml(cur);
  }
}

// ── واحدهای شیتِ تقسیمِ سهمِ تراکنش ─────────────────────────────────────────
// واحدِ نمایش = واحدِ حسابِ انتخابی؛ ذخیره = واحدِ پایه (تومان). تبدیل صریح است.
function txSplitAcc() {
  const sel = document.getElementById('txAccount');
  return accountById((sel || {}).value) || null;
}
function txSplitRate() {
  return accountRate(txSplitAcc());
}
function txSplitCur() {
  const a = txSplitAcc();
  return a ? a.currency : baseCur();
}
// مبلغِ تراکنش (واحدِ حساب) — پیش‌نمایشِ تقسیم بر پایهٔ آن است
function txSplitAmount() {
  const el = document.getElementById('txAmount');
  return Math.max(0, Number((el || {}).value) || 0);
}
function txFixedToBase(v) {
  return Math.round(Math.max(0, Number(v) || 0) * txSplitRate() * 100) / 100;
}
function txFixedToView(v) {
  const r = txSplitRate();
  return r > 0 ? Math.round((Number(v) || 0) / r * 100) / 100 : Number(v) || 0;
}
function txSplitEntry(id) {
  let e = txSplit.find((x) => x.id === id);
  if (!e) {
    e = { id, w: 0, fixed: null };
    txSplit.push(e);
  }
  return e;
}

// شیتِ تقسیمِ خرجِ مشترک
export function txOpenSplitSheet() {
  const ms = members();
  if (!ms.length) {
    toast(tr('اول اعضای خانواده را اضافه کن'));
    return;
  }
  if (!txSplit.length) txSplit = ms.map((m) => ({ id: m.id, w: Number(m.weight) || 1, fixed: null }));
  openSubModal(`
    <button class="x" onclick="txCloseSplitSheet()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${tr('سهمِ خرجِ مشترک')}</h2>
    <div class="small muted" style="margin:-6px 0 10px">${tr('روشِ هر کس را انتخاب کن: وزنی (نسبت) یا مبلغِ ثابت. سهمِ ثابت اول از کل کم می‌شود و باقیمانده با وزن پخش می‌شود.')}</div>
    <div id="txSplitRows">${txSplitRowsHtml()}</div>
    <div id="txSplitSum"></div>
    <div class="row" style="gap:6px;margin-top:4px">
      <button type="button" class="btn sm" style="flex:1" onclick="txSplitEqual()">${tr('برابر')}</button>
      <button type="button" class="btn sm" style="flex:1" onclick="txSplitMine()">${tr('فقط خودم')}</button>
      <button type="button" class="btn sm" style="flex:1" onclick="txSplitClearFixed()">${tr('حذفِ سهمِ ثابت')}</button>
    </div>
    <div class="field" style="margin-top:12px"><label>${tr('پرداخت‌کننده')}</label>
      <select class="input" id="txPayerSel" onchange="txPayerChanged(this.value)">
        ${ms.map((m) => `<option value="${m.id}" ${m.id === txPayer ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
      </select>
    </div>
    <button class="btn primary block" onclick="txCloseSplitSheet()">${tr('ثبت')}</button>
  `);
  txSplitPaint();
}

export function txCloseSplitSheet() {
  closeSubModal();
  txPaintShared();
}

function txSplitRowsHtml() {
  return members()
    .map((m) => {
      const e = txSplit.find((x) => x.id === m.id);
      // سهمِ ثابتِ صفر یعنی «مبلغِ ثابت ندارد» ⇒ وزنی
      const fixed = e && e.fixed != null && Number(e.fixed) > 0 ? Number(e.fixed) : null;
      const mode = fixed != null ? 'fixed' : 'weight';
      const val = mode === 'fixed' ? txFixedToView(fixed) : e ? Number(e.w) || 0 : 0;
      return splitMemberRowHtml('tx', m, mode, val, '');
    })
    .join('');
}

// بازسازیِ ردیف‌ها (وقتی روشِ یک نفر عوض می‌شود، مقدارِ ورودی هم عوض می‌شود)
function txSplitRepaint() {
  const wrap = document.getElementById('txSplitRows');
  if (wrap) wrap.innerHTML = txSplitRowsHtml();
  txSplitPaint();
}

// تازه‌کردنِ یک ردیف بدونِ دست‌زدن به بقیه (تا تایپ در فیلد قطع نشود)
function txSplitRowRefresh(id) {
  const e = txSplitEntry(id);
  const inp = document.getElementById('txSplitIn_' + id);
  if (inp) inp.value = e.fixed != null ? txFixedToView(e.fixed) : Number(e.w) || 0;
  const row = document.getElementById('txSplitRow_' + id);
  if (row) {
    const btns = row.querySelectorAll('.sp-seg button');
    if (btns[0]) btns[0].classList.toggle('on', e.fixed == null);
    if (btns[1]) btns[1].classList.toggle('on', e.fixed != null);
  }
}

// پیش‌نمایشِ زندهٔ سهمِ نهاییِ هر نفر + جمعِ سهمِ ثابت و باقیمانده
function txSplitPaint() {
  const totalBase = txSplitAmount() * txSplitRate();
  const alloc = allocShares(txSplit, totalBase);
  const cur = curName(txSplitCur());
  for (const m of members()) {
    const el = document.getElementById('txSplitLive_' + m.id);
    if (!el) continue;
    const s = alloc.shares.find((x) => x.id === m.id);
    if (!s) {
      el.textContent = tr('بدونِ سهم');
      continue;
    }
    const amt = txFixedToView(s.amount);
    const pct = totalBase > 0 ? Math.round((s.amount / totalBase) * 100) : 0;
    const money = `${fmt(amt)} ${cur}`;
    el.textContent =
      s.fixed != null
        ? tr('ثابت · {a} · {p}٪', { a: money, p: toFa(pct) })
        : tr('{a} · {p}٪', { a: money, p: toFa(pct) });
  }
  const sum = document.getElementById('txSplitSum');
  if (sum) {
    const fixedTxt = `${fmt(txFixedToView(alloc.fixedTotal))} ${cur}`;
    const remainTxt = `${fmt(txFixedToView(alloc.remainder))} ${cur}`;
    const warn =
      alloc.over > 0
        ? tr('مجموعِ سهمِ ثابت ({a}) از کلِ مبلغ ({b}) بیشتر است؛ سهم‌ها به نسبت کم می‌شوند.', {
            a: fixedTxt,
            b: `${fmt(txFixedToView(totalBase))} ${cur}`,
          })
        : '';
    sum.innerHTML = splitSumHtml(fixedTxt, remainTxt, warn);
  }
}

export function txSplitSet(id, v) {
  const e = txSplitEntry(id);
  const n = Math.max(0, Number(v) || 0);
  if (e.fixed != null) e.fixed = txFixedToBase(n);
  else e.w = n;
  txPaintShared();
  txSplitPaint();
}

// عوض‌کردنِ روشِ سهمِ یک نفر: وزنی ⇄ مبلغِ ثابت
export function txSplitMode(id, mode) {
  const e = txSplitEntry(id);
  if (mode === 'fixed') {
    if (e.fixed == null) {
      // پیش‌فرض: سهمِ وزنیِ فعلیِ او (تا عدد از پاکت درنیاید)
      const alloc = allocShares(txSplit, txSplitAmount() * txSplitRate());
      const s = alloc.shares.find((x) => x.id === id);
      e.fixed = s ? s.amount : 0;
    }
  } else {
    e.fixed = null;
    if (!(Number(e.w) > 0)) e.w = 1;
  }
  txSplitRowRefresh(id);
  txPaintShared();
  txSplitPaint();
}

// برداشتنِ همهٔ سهمِ ثابت‌ها (برگشت به تقسیمِ وزنی)
export function txSplitClearFixed() {
  for (const e of txSplit) e.fixed = null;
  txSplitRepaint();
  txPaintShared();
}

export function txSplitEqual() {
  txSplit = members().map((m) => ({ id: m.id, w: 1, fixed: null }));
  txSplitRepaint();
  txPaintShared();
}

export function txSplitMine() {
  const me = myMemberId() || (members()[0] || {}).id || '';
  txSplit = me ? [{ id: me, w: 1, fixed: null }] : [];
  txSplitRepaint();
  txPaintShared();
}

export function txPayerChanged(v) {
  txPayer = v || '';
  txPaintShared();
}

export function syncTxAmountLabel() {
  const sel = document.getElementById('txAccount');
  const a = accountById(sel.value);
  const lbl = document.getElementById('txAmountLbl');
  if (!lbl) return;
  const cur = a ? a.currency : baseCur();
  // تغییر حساب به ارز دیگر: عدد را تبدیل کن یا لااقل هشدار بده (۳۰۰ هزار تومان نباید بی‌صدا ۳۰۰ هزار دلار شود)
  const amtInp = document.getElementById('txAmount');
  const prevCur = (amtInp && amtInp.dataset.cur) || '';
  const val = parseFloat(amtInp && amtInp.value);
  if (amtInp && prevCur && prevCur !== cur && val > 0) {
    const from = rateOf(prevCur);
    const to = rateOf(cur);
    if (from && to) {
      const conv = Math.round((val * from) / to * 100) / 100;
      amtInp.value = conv;
      toast(tr('مبلغ از {a} به {b} تبدیل شد: {v}', { a: curName(prevCur), b: curName(cur), v: fmt(conv) }));
    } else {
      toast(tr('حساب مقصد ارز دیگری دارد ({b})؛ مبلغ را دوباره وارد کن', { b: curName(cur) }));
      amtInp.value = '';
    }
    amtInp.dispatchEvent(new Event('input'));
  }
  lbl.textContent = (txMode === 'invoice' ? tr('مبلغ کل فاکتور') : tr('مبلغ')) + ' (' + curName(cur) + ')';
  ['txAmount', 'txUnitPrice'].forEach((id) => {
    const inp = document.getElementById(id);
    if (inp) {
      inp.dataset.cur = cur;
      if (inp.value) inp.value = inp.value; // بازنویسی «به حروف»
    }
  });
}

// حل سه‌گانهٔ قیمت واحد × مقدار = مبلغ: دو فیلدی که کاربر آخر بار تایپ کرده ثابت می‌مانند، سومی حساب می‌شود
function roundN(x) {
  return Math.round(x * 10000) / 10000;
}
function solveTriple(vals, touched, editing) {
  // vals = {p,q,a} اعداد؛ touched = ترتیب آخرین فیلدهای دست‌خورده (جدیدترین آخر)
  const keys = ['p', 'q', 'a'];
  const known = keys.filter((k) => vals[k] > 0);
  let target = null;
  if (editing && known.length === 2 && !(vals[editing] > 0)) return null; // کاربر دارد همین فیلد را پاک می‌کند؛ بازنویسی نکن
  if (known.length === 3) {
    const recent = touched.slice(-2);
    const cand = keys.filter((k) => recent.indexOf(k) < 0);
    if (cand.length === 1) target = cand[0];
    else if (touched.length) target = keys.filter((k) => k !== touched[touched.length - 1] && k !== 'a')[0];
    else target = 'a';
  } else if (known.length === 2) target = keys.filter((k) => !(vals[k] > 0))[0];
  if (!target || target === editing) return null;
  let v = 0;
  if (target === 'a') v = vals.p * vals.q;
  else if (target === 'p') v = vals.a / vals.q;
  else v = vals.a / vals.p;
  if (!isFinite(v) || v <= 0) return null;
  return { key: target, value: target === 'a' ? Math.round(v * 100) / 100 : roundN(v) };
}
let txTouched = [];
function touch(list, k) {
  const i = list.indexOf(k);
  if (i >= 0) list.splice(i, 1);
  list.push(k);
  if (list.length > 3) list.shift();
}
function markCalc(ids, calcId) {
  ids.forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.classList.toggle('calc', id === calcId);
  });
}

export function onTxAmountInput() {
  if (txMode === 'invoice') {
    updateInvoiceRemain();
    return;
  }
  touch(txTouched, 'a');
  syncTxUnitTotal('a');
}

export function syncTxUnitTotal(src) {
  if (txMode !== 'simple') return;
  if (src === 'p' || src === 'q') touch(txTouched, src);
  const P = document.getElementById('txUnitPrice');
  const Q = document.getElementById('txQty');
  const A = document.getElementById('txAmount');
  if (!P || !Q || !A) return;
  const r = solveTriple({ p: parseFloat(P.value) || 0, q: parseFloat(Q.value) || 0, a: parseFloat(A.value) || 0 }, txTouched, src);
  if (!r) return;
  const el = r.key === 'a' ? A : r.key === 'p' ? P : Q;
  if (String(el.value) !== String(r.value)) el.value = String(r.value);
  markCalc(['txAmount', 'txUnitPrice', 'txQty'], el.id);
  if (r.key === 'a') updateInvoiceRemain();
}

export function setTxMode(btn) {
  txMode = btn.dataset.m === 'invoice' ? 'invoice' : 'simple';
  document.querySelectorAll('#txModeSeg button').forEach((b) => b.classList.remove('on'));
  btn.classList.add('on');
  applyTxModeUi();
}

function applyTxModeUi() {
  const typeBtn = document.querySelector('#txTypeSeg button.on');
  const isOut = typeBtn && typeBtn.dataset.t === 'out';
  if (!isOut) txMode = 'simple';
  const inv = isOut && txMode === 'invoice';
  const modeSeg = document.getElementById('txModeSeg');
  if (modeSeg) modeSeg.style.display = isOut ? '' : 'none';
  const scanWrap = document.getElementById('txScanWrap');
  if (scanWrap && !editingTxId) scanWrap.style.display = '';
  const invScan = document.getElementById('txScanRow');
  if (invScan) invScan.style.display = isOut ? '' : 'none';
  const tc = document.getElementById('txTitleChips');
  if (tc) tc.style.display = !isOut || inv ? 'none' : '';
  const nb = document.getElementById('txNextBtn');
  if (nb) nb.textContent = !isOut ? (editingTxId ? tr('ذخیره تغییرات') : tr('ثبت')) : tr('ادامه') + ' ←';
  if (!isOut) txBack();
  ['txInstallBtn', 'txInstallBtn2'].forEach((id) => {
    const ci = document.getElementById(id);
    if (ci) ci.style.display = !isOut || editingTxId ? 'none' : '';
  });
  const unitWrap = document.getElementById('txUnitWrap');
  const catWrap = document.getElementById('txCatWrap');
  const invWrap = document.getElementById('txInvoiceWrap');
  if (unitWrap) unitWrap.style.display = inv ? 'none' : '';
  if (catWrap) catWrap.style.display = !isOut || inv ? 'none' : '';
  if (invWrap) invWrap.style.display = inv ? '' : 'none';
  const reflect = document.getElementById('txReflectWrap');
  if (inv && reflect) reflect.style.display = 'none';
  syncTxAmountLabel();
  if (inv) {
    if (!draftLines.length) addTxLine();
    else renderTxLines();
  }
}

export function setTxType(btn) {
  const t = btn.dataset.t;
  document.querySelectorAll('#txTypeSeg button').forEach((b) => b.classList.remove('on', 'out'));
  btn.classList.add('on');
  if (t === 'out') btn.classList.add('out');
  if (t === 'in') {
    txMode = 'simple';
    document.querySelectorAll('#txModeSeg button').forEach((b) => {
      b.classList.toggle('on', b.dataset.m === 'simple');
    });
  }
  applyTxModeUi();
  if (t === 'in') {
    const rw = document.getElementById('txReflectWrap');
    if (rw) rw.style.display = 'none';
  } else if (txMode === 'simple') {
    const active = document.querySelector('#txCats .chip.on');
    const rw = document.getElementById('txReflectWrap');
    if (rw) rw.style.display = active && active.dataset.cat === 'waste' ? '' : 'none';
  }
}

// دو صفحه‌ای: ۱) مشخصات اصلی  ۲) پاکت و زیرشاخه
export function txNext() {
  const typeBtn = document.querySelector('#txTypeSeg button.on');
  const isOut = typeBtn && typeBtn.dataset.t === 'out';
  if (!isOut) { saveTx(); return; }
  const note = ((document.getElementById('txNote') || {}).value || '').trim();
  const acc = accountById((document.getElementById('txAccount') || {}).value);
  const dateTxt = fmtDate((document.getElementById('txDate') || {}).value || todayISO());
  const recap = document.getElementById('txRecap');
  const lineBox = document.getElementById('txLineCats');
  const catWrap = document.getElementById('txCatWrap');
  let amount;
  if (txMode === 'invoice') {
    if (!validateInvoiceLines()) return;
    amount = parseFloat(document.getElementById('txAmount').value);
    if (recap) recap.innerHTML = `<div class="t1">${esc(note || tr('فاکتور'))}</div><div class="t2">${toFa(draftLines.length)} ${tr('قلم')} · ${fmt(amount)} ${esc(curName(acc ? acc.currency : baseCur()))}${acc ? ' · ' + esc(acc.name) : ''} · ${dateTxt}</div>`;
    renderLineCats();
    if (lineBox) lineBox.style.display = '';
    if (catWrap) catWrap.style.display = 'none';
  } else {
    const p = parseFloat((document.getElementById('txUnitPrice') || {}).value) || 0;
    const q = parseFloat((document.getElementById('txQty') || {}).value) || 0;
    amount = p > 0 && q > 0 ? p * q : parseFloat((document.getElementById('txAmount') || {}).value);
    if (!amount || amount <= 0) {
      toast(tr('مبلغ را درست وارد کن'));
      const a = document.getElementById('txAmount'); if (a) a.focus();
      return;
    }
    if (recap) recap.innerHTML = `<div class="t1">${esc(note || tr('خرج'))}</div><div class="t2">${fmt(amount)} ${esc(curName(acc ? acc.currency : baseCur()))}${acc ? ' · ' + esc(acc.name) : ''} · ${dateTxt}</div>`;
    if (lineBox) lineBox.style.display = 'none';
    if (catWrap) catWrap.style.display = '';
  }
  const s1 = document.getElementById('txStep1'), s2 = document.getElementById('txStep2');
  if (s1) s1.style.display = 'none';
  if (s2) s2.style.display = '';
  const sheet = document.getElementById('sheet'); if (sheet) sheet.scrollTop = 0;
}
// اعتبارسنجی اقلام فاکتور (مشترک بین «ادامه» و «ثبت»)
function validateInvoiceLines() {
  readDraftLinesFromDom();
  const amount = parseFloat(document.getElementById('txAmount').value);
  if (!amount || amount <= 0) { toast(tr('مبلغ کل فاکتور را بنویس')); return false; }
  if (!draftLines.length) { toast(tr('حداقل یک قلم اضافه کن')); return false; }
  for (const l of draftLines) {
    if (!(parseFloat(l.unitPrice) > 0) && Number(l.amount) > 0) {
      l.qty = l.qty && parseFloat(l.qty) > 0 ? l.qty : '1';
      l.unitPrice = String(Number(l.amount) / parseFloat(l.qty));
    }
    if (!(parseFloat(l.unitPrice) > 0) || !(parseFloat(l.qty) > 0)) { toast(tr('برای هر قلم، دست‌کم دو تا از قیمت واحد، مقدار و مبلغ را بنویس')); return false; }
    if (!String(l.name || '').trim()) { toast(tr('نام هر قلم را بنویس')); return false; }
  }
  const sum = lineSum();
  if (!nearlyZero(amount - sum)) { toast(tr('جمع اقلام باید با مبلغ کل یکی باشد')); return false; }
  return true;
}
export function txBack() {
  const s1 = document.getElementById('txStep1'), s2 = document.getElementById('txStep2');
  if (s2) s2.style.display = 'none';
  if (s1) s1.style.display = '';
}
export function txCatsExpand() {
  const w = document.getElementById('txCats');
  if (w) w.classList.remove('picked');
}
export function setTxCat(btn) {
  document.querySelectorAll('#txCats .chip').forEach((c) => {
    c.classList.remove('on');
    c.style.background = '';
  });
  btn.classList.add('on');
  const wrap = document.getElementById('txCats');
  if (wrap) wrap.classList.add('picked');
  const sw0 = document.getElementById('txSubWrap');
  if (sw0) sw0.style.display = '';
  btn.style.background = CATS.find((c) => c.id === btn.dataset.cat).color;
  const rw = document.getElementById('txReflectWrap');
  if (rw) rw.style.display = btn.dataset.cat === 'waste' && txMode === 'simple' ? '' : 'none';
  const cat = btn.dataset.cat;
  if (!subsFor(cat).some((x) => x.id === txSub)) txSub = '';
  if (!txSubKeep) txSubSuggested = false;
  paintTxSub(cat);
  const tc = document.getElementById('txTitleChips');
  if (tc) tc.innerHTML = titleChipsHtml(cat, 'pickTxTitle');
}
let txSubKeep = false;
export function setTxSub(btn) {
  const active = document.querySelector('#txCats .chip.on');
  pickSub(btn, active ? active.dataset.cat : 'need', (sub) => { txSub = sub; txSubSuggested = false; paintCatSummary(); });
}
// چیپ عنوان: عنوان + زیرشاخه + آخرین مبلغ (قابل اصلاح) پر می‌شود
export function pickTxTitle(btn) {
  const note = document.getElementById('txNote');
  if (note) note.value = btn.dataset.title || '';
  const m = lookupTitle(btn.dataset.title);
  const sub = btn.dataset.sub || (m && m.sub) || '';
  const cat = m && m.cat;
  if (cat) {
    const chip = document.querySelector('#txCats .chip[data-cat="' + cat + '"]');
    if (chip && !chip.classList.contains('on')) setTxCat(chip);
  }
  txSub = sub;
  txSubSuggested = !!sub;
  if (m && Array.isArray(m.tags) && m.tags.length && !txTags.length) txTags = m.tags.slice();
  const active = document.querySelector('#txCats .chip.on');
  paintTxSub(active ? active.dataset.cat : 'need');
  const amt = Number(btn.dataset.amt) || (m && m.amt) || 0;
  const a = document.getElementById('txAmount');
  if (a && !a.value && amt) {
    a.value = String(amt);
    a.dispatchEvent(new Event('input', { bubbles: true }));
    a.focus();
    try { a.select(); } catch (e) {}
  }
  haptic(4);
}
// عنوان تایپ‌شده → پاکت/زیرشاخهٔ یادگرفته‌شده (اگر کاربر هنوز دست نزده)
export function onTxNoteInput(el) {
  const m = lookupTitle(el.value);
  if (!m) return;
  if (m.sub && !txSub) {
    txSub = m.sub;
    txSubSuggested = true;
    txSubKeep = true;
    const active = document.querySelector('#txCats .chip.on');
    if (active && active.dataset.cat !== m.cat) {
      const chip = document.querySelector('#txCats .chip[data-cat="' + m.cat + '"]');
      if (chip) setTxCat(chip);
    }
    txSubKeep = false;
    paintTxSub(m.cat);
  }
}

function readDraftLinesFromDom() {
  draftLines.forEach((l) => {
    const name = document.getElementById('lnName_' + l.id);
    const price = document.getElementById('lnPrice_' + l.id);
    const qty = document.getElementById('lnQty_' + l.id);
    const unit = document.getElementById('lnUnit_' + l.id);
    if (name) l.name = name.value;
    if (price) l.unitPrice = price.value;
    if (qty) l.qty = qty.value;
    if (unit) l.unit = unit.value;
    const rf = document.getElementById('lnReflect_' + l.id);
    if (rf) l.reflect = rf.value;
    const amtIn = document.getElementById('lnAmt_' + l.id);
    if (amtIn) l.amount = parseFloat(amtIn.value) || 0;
    const dc = document.getElementById('lnDisc_' + l.id);
    if (dc) l.disc = dc.value;
    const p = parseFloat(l.unitPrice) || 0;
    const q = parseFloat(l.qty) || 0;
    if (p > 0 && q > 0 && !(l.amount > 0)) l.amount = Math.round(p * q * 100) / 100;
  });
}

// تخفیف لایهٔ جدا بعد از «مقدار × فی = ناخالص» است: مبلغ نهایی = ناخالص × (۱ − ٪)
function discPct(l) {
  const d = parseFloat(l && l.disc);
  return d > 0 && d <= 100 ? d : 0;
}
function lineNet(l) {
  const gross = Number(l.amount) || 0;
  const d = discPct(l);
  return d ? Math.round(gross * (1 - d / 100) * 100) / 100 : gross;
}
function lineSum() {
  return draftLines.reduce((s, l) => s + lineNet(l), 0);
}
export function toggleLineDisc(id) {
  readDraftLinesFromDom();
  const l = draftLines.find((x) => x.id === id);
  if (!l) return;
  l._discOpen = !(l._discOpen || discPct(l) > 0);
  if (!l._discOpen) l.disc = '';
  renderTxLines();
  if (l._discOpen) { const el = document.getElementById('lnDisc_' + id); if (el) el.focus(); }
}
function discHint(l) {
  const d = discPct(l);
  const gross = Number(l.amount) || 0;
  if (!d || !gross) return '';
  return tr('تخفیف {d} = {a} · نهایی {n}', { d: toFa(d) + '٪', a: fmt(gross - lineNet(l)), n: fmt(lineNet(l)) });
}

function updateInvoiceRemain() {
  const box = document.getElementById('txRemain');
  if (!box) return;
  const total = parseFloat((document.getElementById('txAmount') || {}).value) || 0;
  const sum = lineSum();
  const rem = total - sum;
  if (!total) {
    box.innerHTML = tr('اول مبلغ کل فاکتور را بنویس.');
    return;
  }
  if (nearlyZero(rem)) {
    box.innerHTML = ('<b style="color:var(--green)">' + tr('جمع اقلام با مبلغ کل یکی است') + ' ✓</b>');
    return;
  }
  if (rem > 0) {
    box.innerHTML = (tr('مانده برای تخصیص:') + ' <b>') + fmt(rem) + ('</b> — ' + tr('یا یک قلم دیگر بزن، یا «مانده را سایر کن».'));
    return;
  }
  box.innerHTML = '<span style="color:var(--red)">' + tr('جمع اقلام {a} از مبلغ کل {b} بیشتر است.', { a: fmt(sum), b: fmt(total) }) + '</span>';
}

export function renderTxLines() {
  const box = document.getElementById('txLines');
  if (!box) return;
  if (!draftLines.length) {
    box.innerHTML = ('<div class="small muted" style="margin-bottom:8px">' + tr('هنوز قلمی نیست.') + '</div>');
    updateInvoiceRemain();
    return;
  }
  box.innerHTML = draftLines
    .map((l) => {
      const amt = Number(l.amount) || 0;
      const cat = l.cat || 'need';
      return `<div class="inv-line" data-id="${l.id}">
        <div class="field" style="margin-bottom:8px"><label>${tr('نام قلم')}</label>
          <input class="input" id="lnName_${l.id}" placeholder="${tr('مثلاً شیر')}" value="${esc(l.name || '')}" oninput="syncTxLine('${l.id}')">
        </div>
        <div class="row">
          <div class="col field"><label>${tr('قیمت واحد')}</label>
            <input class="input${l._calc === 'p' ? ' calc' : ''}" id="lnPrice_${l.id}" type="number" step="any" inputmode="decimal" min="0" value="${l.unitPrice || ''}" oninput="syncTxLine('${l.id}','p')">
          </div>
          <div class="col field"><label>${tr('مقدار')}</label>
            <input class="input${l._calc === 'q' ? ' calc' : ''}" id="lnQty_${l.id}" type="number" step="any" inputmode="decimal" min="0" value="${l.qty || ''}" oninput="syncTxLine('${l.id}','q')">
          </div>
        </div>
        <div class="row">
          <div class="col field"><label>${tr('واحد')}</label>
            <input class="input" id="lnUnit_${l.id}" placeholder="${tr('عدد / کیلو')}" value="${esc(l.unit || '')}" oninput="syncTxLine('${l.id}')">
          </div>
          <div class="col field"><label>${tr('مبلغ این قلم')}</label>
            <input class="input${l._calc === 'a' ? ' calc' : ''}" id="lnAmt_${l.id}" type="number" step="any" inputmode="decimal" min="0" value="${amt || ''}" oninput="syncTxLine('${l.id}','a')">
          </div>
        </div>
        ${l._discOpen || discPct(l) > 0 ? `<div class="row"><div class="col field"><label>${tr('تخفیف ٪')}</label>
            <input class="input" id="lnDisc_${l.id}" type="number" step="any" inputmode="decimal" min="0" max="100" dir="ltr" value="${discPct(l) || ''}" oninput="syncTxLine('${l.id}')"></div>
          <div class="col small muted" id="lnDiscHint_${l.id}" style="align-self:center;padding-top:14px">${discHint(l)}</div></div>` : ''}
        <div id="lnTitles_${l.id}" style="margin-top:-2px;margin-bottom:8px">${l.name ? '' : titleChipsHtml(cat, 'pickLineTitle_' + l.id)}</div>
        <div class="row" style="gap:8px">
          <button type="button" class="btn sm ${discPct(l) > 0 ? 'primary' : ''}" style="margin:0" onclick="toggleLineDisc('${l.id}')">٪ ${discPct(l) > 0 ? tr('تخفیف') + ' ' + toFa(discPct(l)) + '٪' : tr('تخفیف')}</button>
          <button type="button" class="btn sm danger" style="margin:0;flex:1" onclick="removeTxLine('${l.id}')">${tr('حذف این قلم')}</button>
        </div>
      </div>`;
    })
    .join('');
  for (const l of draftLines) window['pickLineTitle_' + l.id] = (btn) => pickLineTitle(l.id, btn);
  updateInvoiceRemain();
}

export function addTxLine(catId) {
  readDraftLinesFromDom();
  draftLines.push({
    id: uid(),
    name: '',
    unitPrice: '',
    qty: '',
    unit: '',
    amount: 0,
    cat: typeof catId === 'string' ? catId : '',
  });
  renderTxLines();
}

export function removeTxLine(id) {
  readDraftLinesFromDom();
  draftLines = draftLines.filter((l) => l.id !== id);
  renderTxLines();
}

export function syncTxLine(id, src) {
  const l = draftLines.find((x) => x.id === id);
  if (!l) return;
  const name = document.getElementById('lnName_' + id);
  const price = document.getElementById('lnPrice_' + id);
  const qty = document.getElementById('lnQty_' + id);
  const unit = document.getElementById('lnUnit_' + id);
  const amtIn = document.getElementById('lnAmt_' + id);
  if (name) l.name = name.value;
  if (price) l.unitPrice = price.value;
  if (qty) l.qty = qty.value;
  if (unit) l.unit = unit.value;
  if (amtIn) l.amount = parseFloat(amtIn.value) || 0;
  const dc = document.getElementById('lnDisc_' + id);
  if (dc) l.disc = dc.value;
  l._touched = l._touched || [];
  if (src === 'p' || src === 'q' || src === 'a') touch(l._touched, src);
  const rf = document.getElementById('lnReflect_' + id);
  if (rf) l.reflect = rf.value;
  if (name && !l._catTouched) {
    const m = lookupTitle(l.name);
    if (m && m.cat) {
      l.cat = m.cat;
      l.sub = m.sub || '';
      l._suggested = true;
    }
  }
  const r = solveTriple({ p: parseFloat(l.unitPrice) || 0, q: parseFloat(l.qty) || 0, a: Number(l.amount) || 0 }, l._touched, src);
  if (r) {
    if (r.key === 'a') l.amount = r.value;
    else if (r.key === 'p') l.unitPrice = String(r.value);
    else l.qty = String(r.value);
    l._calc = r.key;
    const el = document.getElementById((r.key === 'a' ? 'lnAmt_' : r.key === 'p' ? 'lnPrice_' : 'lnQty_') + id);
    if (el && String(el.value) !== String(r.value)) el.value = String(r.value);
    markCalc(['lnAmt_' + id, 'lnPrice_' + id, 'lnQty_' + id], el ? el.id : '');
  }
  const dh = document.getElementById('lnDiscHint_' + id);
  if (dh) dh.textContent = discHint(l);
  updateInvoiceRemain();
}

export function setLineSub(btn, lineId) {
  const l = draftLines.find((x) => x.id === lineId);
  if (!l) return;
  pickSub(btn, l.cat || 'need', (sub) => { l.sub = sub; l._suggested = false; paintLineCard(lineId); });
}
// pickLineTitle_<id> به‌صورت پویا روی window ست می‌شود (renderTxLines)
export function pickLineTitle(lineId, btn) {
  const l = draftLines.find((x) => x.id === lineId);
  if (!l) return;
  readDraftLinesFromDom();
  l.name = btn.dataset.title || '';
  l.sub = btn.dataset.sub || l.sub || '';
  { const m = lookupTitle(l.name); if (m && m.cat && !l._catTouched) { l.cat = m.cat; l._suggested = true; } }
  const amt = Number(btn.dataset.amt) || 0;
  if (amt && !(parseFloat(l.unitPrice) > 0)) {
    l.unitPrice = String(amt);
    l.qty = l.qty || '1';
  }
  renderTxLines();
  const q = document.getElementById('lnQty_' + lineId);
  if (q) q.focus();
}
export function setLineCat(btn, lineId) {
  const l = draftLines.find((x) => x.id === lineId);
  if (!l) return;
  l.cat = btn.dataset.cat;
  l._catTouched = true;
  l._suggested = false;
  if (!subsFor(l.cat).some((x) => x.id === l.sub)) l.sub = '';
  paintLineCard(lineId);
}
export function lineCatsExpand(lineId) {
  const w = document.getElementById('lnCats_' + lineId);
  if (w) w.classList.remove('picked');
}
// صفحهٔ ۲ فاکتور: هر قلم فقط با نامش؛ اول پاکت، بعد زیرشاخه
function lineCardHtml(l) {
  const c = l.cat ? CATS.find((x) => x.id === l.cat) : null;
  const g = (parseFloat(l.unitPrice) || 0) * (parseFloat(l.qty) || 0) || Number(l.amount) || 0;
  const amt = discPct(l) ? Math.round(g * (1 - discPct(l) / 100) * 100) / 100 : g;
  return `<div class="line-card" id="lnCard_${l.id}">
    <div class="lc-head"><span class="lc-name">${esc(l.name || tr('قلم'))}</span><span class="lc-amt">${fmt(amt)}</span></div>
    <div class="chips ${l.cat ? 'picked' : ''}" id="lnCats_${l.id}">${catChipsHtml(l.cat || null, 'setLineCat', l.id)}<button type="button" class="chip change" onclick="lineCatsExpand('${l.id}')">${icon('edit')} ${tr('تغییر')}</button></div>
    ${l.cat ? `<div class="subbox" id="lnSub_${l.id}">${subChipsHtml(l.cat, l.sub || '', 'setLineSub', l.id)}</div>
    <div class="cat-sum"><div class="cat-line"><span class="dot" style="background:${c.color}"></span>${esc(c.label)} <span class="sep">›</span> ${l.sub ? esc(subLabel(l.sub)) : '<span class="q">?</span>'}${l._suggested ? `<span class="sugg">${icon('sparkle')} ${tr('پیشنهاد از قبل')}</span>` : ''}</div></div>` : ''}
    ${l.cat === 'waste' ? `<div class="field" style="margin:10px 0 0"><label>${tr('اگر این خرج را نمی‌کردی، چه می‌شد؟')}</label>
      <input class="input" id="lnReflect_${l.id}" value="${esc(l.reflect || '')}" oninput="syncLineReflect('${l.id}')"></div>` : ''}
  </div>`;
}
function paintLineCard(lineId) {
  const l = draftLines.find((x) => x.id === lineId);
  const el = document.getElementById('lnCard_' + lineId);
  if (l && el) el.outerHTML = lineCardHtml(l);
}
export function renderLineCats() {
  const box = document.getElementById('txLineCats');
  if (box) box.innerHTML = draftLines.map(lineCardHtml).join('');
}
export function syncLineReflect(id) {
  const l = draftLines.find((x) => x.id === id);
  const rf = document.getElementById('lnReflect_' + id);
  if (l && rf) l.reflect = rf.value;
}

let lastScanFile = null;
// از تب تراکنش‌ها: فرم کامل باز شود و مستقیم انتخاب دوربین/گالری نشان داده شود
export function openScanFromList() {
  if (activeAccounts().length === 0) {
    toast(tr('اول یک حساب بساز'));
    return;
  }
  openTxForm(null, { full: true });
  setTimeout(() => toggleScanPick(), 30);
}
export function toggleScanPick() {
  if (!hasGeminiKey()) {
    toast(tr('اول در تنظیمات کلید عکس را بگذار'));
    return;
  }
  const p = document.getElementById('scanPick');
  if (p) p.style.display = p.style.display === 'none' ? '' : 'none';
  const h = document.getElementById('scanHist');
  if (h) { if (p && p.style.display !== 'none') paintScanHist(); else h.innerHTML = ''; }
}
// آخرین خوانده‌شده‌ها: بدون تماس دوباره با مدل
async function paintScanHist() {
  const h = document.getElementById('scanHist');
  if (!h) return;
  const list = await listScans();
  if (!document.getElementById('scanHist')) return;
  if (!list.length) { h.innerHTML = ''; return; }
  h.innerHTML = `<div class="small muted" style="margin-top:8px">${tr('آخرین خوانده‌شده‌ها')} ${infoTip(tr('نتیجه و عکس فشرده فقط روی همین دستگاه می‌ماند (آخرین ۵ مورد). «همان داده» بدون فرستادن به هوش مصنوعی پر می‌کند؛ «دوباره بخوان» عکس را دوباره می‌فرستد.'))}</div>
    <div class="sgroup">${list.map((r) => `<div class="srow" style="cursor:default;gap:8px">
      ${r.thumb ? `<img src="${r.thumb}" alt="" style="width:40px;height:40px;object-fit:cover;border-radius:8px;flex:0 0 40px">` : `<span class="ib sm">${icon('receipt')}</span>`}
      <span class="smid"><span class="st1">${r.kind === 'invoice' ? (esc(r.title) || tr('فاکتور')) : tr('لیست تراکنش')}</span><span class="st2">${fmtDate(new Date(r.at).toISOString().slice(0, 10))} · ${toFa(r.n)} ${tr('قلم')}</span></span>
      <button type="button" class="btn sm primary" onclick="useScan('${r.id}',0)">${tr('همان داده')}</button>
      <button type="button" class="btn sm ghost" onclick="useScan('${r.id}',1)" title="${tr('دوباره بخوان')}">${icon('refresh')}</button>
      <button type="button" class="btn sm ghost" style="color:var(--red)" onclick="dropScan('${r.id}')">${icon('trash')}</button>
    </div>`).join('')}</div>`;
}
// فرم تراکنش «باز» است؟ فقط بودنِ #txAmount کافی نیست: closeModal شیت را خالی نمی‌کند،
// پس فرمِ بسته هم در DOM می‌ماند و اگر این را نبینیم نتیجهٔ اسکن در فرمِ پنهان نوشته می‌شود
function txFormVisible() {
  const ov = document.getElementById('overlay');
  return !!document.getElementById('txAmount') && !!ov && ov.classList.contains('show');
}
function applyScanResult(res) {
  if (res.kind === 'invoice') {
    if (!txFormVisible()) openTxForm(null, { full: true });
    paperDraft = [];
    applyInvoiceScan(res.invoice);
    scanVerdict('invoice');
    toast(tr('خوانده شد — قبل از ثبت چک کن'));
  } else {
    applyPaperRows(res.list);
    openPaperReview('invoice');
  }
}
export async function useScan(id, again) {
  const rec = await loadScan(id);
  if (!rec) { toast(tr('این مورد در دسترس نیست')); return; }
  if (!again) { applyScanResult(rec.res); return; }
  if (!rec.jpegBlob) { toast(tr('عکس این مورد ذخیره نشده')); return; }
  lastScanFile = rec.jpegBlob;
  toast(tr('در حال خواندن عکس…'));
  try {
    const res = await readAnyImage(rec.jpegBlob, activeAccounts().map((a) => a.name));
    rememberScan(res, lastJpegB64(), rec.jpegBlob);
    applyScanResult(res);
  } catch (e) {
    toast((e && e.message) || tr('خواندن عکس نشد'));
  }
}
export async function dropScan(id) {
  await deleteScan(id);
  paintScanHist();
}
// ورودیِ داخل فرم اول؛ اگر فرم باز نباشد، ورودیِ دائمیِ دکمهٔ شناور (index.html)
export function startScan(kind) {
  const gal = kind === 'gal';
  const inp = document.getElementById(gal ? 'scanGal' : 'scanCam')
    || document.getElementById(gal ? 'fabScanGal' : 'fabScanCam');
  if (inp) inp.click();
}
function scanVerdict(kind) {
  const el = document.getElementById('scanVerdict');
  if (!el) return;
  const p = document.getElementById('scanPick');
  if (p) p.style.display = 'none';
  el.innerHTML = kind
    ? `<div class="scan-verdict">${icon('check')} <span>${kind === 'invoice' ? tr('به‌عنوان فاکتور خوانده شد') : tr('به‌عنوان لیست تراکنش خوانده شد')}</span><button type="button" class="link-btn" onclick="rescanAs('${kind === 'invoice' ? 'list' : 'invoice'}')">${kind === 'invoice' ? tr('نه، لیست تراکنش است') : tr('نه، فاکتور است')}</button></div>`
    : '';
}
export async function onScanPhoto(inp) {
  const file = inp && inp.files && inp.files[0];
  if (inp) inp.value = '';
  if (!file) return;
  lastScanFile = file;
  toast(tr('در حال خواندن عکس…'));
  try {
    const res = await readAnyImage(file, activeAccounts().map((a) => a.name));
    rememberScan(res, lastJpegB64(), file);
    applyScanResult(res); // فرمِ مرتبط بعد از خواندنِ عکس بالا می‌آید، نه قبل از عکس گرفتن
  } catch (e) {
    if (e && e.message === 'NO_KEY') toast(tr('اول در تنظیمات کلید عکس را بگذار'));
    else toast((e && e.message) || tr('خواندن عکس نشد'));
  }
}
// خواندن دوباره با تفسیر مقابل (کاربر گفت تشخیص اشتباه بود)
export async function rescanAs(kind) {
  if (!lastScanFile) return;
  toast(tr('در حال خواندن عکس…'));
  try {
    if (kind === 'invoice') {
      const data = await readInvoiceImage(lastScanFile);
      paperDraft = [];
      if (!document.getElementById('txAmount')) openTxForm(null, { full: true });
      applyInvoiceScan(data);
      scanVerdict('invoice');
    } else {
      const rows = await readPaperTxImage(lastScanFile, activeAccounts().map((a) => a.name));
      applyPaperRows(rows);
      openPaperReview('invoice');
    }
  } catch (e) {
    toast((e && e.message) || tr('خواندن عکس نشد'));
  }
}
// ── ورودیِ متنی: پیامک‌های بانک را کپی کن، همان لیستِ قابلِ ویرایشِ عکس را تحویل بگیر ──
let lastScanText = '';

export function openScanText(prefill) {
  const keyOk = hasGeminiKey();
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${tr('پیامک‌های بانک را بچسبان')}</h2>
    <p class="small muted" style="margin:-2px 0 10px">${tr('چند پیامک را پشت هم کپی کن (هر پیامک یک خط). هر کدام یک ردیفِ قابلِ ویرایش می‌شود — درست مثلِ وقتی که عکس می‌گیری.')}</p>
    <textarea class="input" id="scanTxt" rows="8" placeholder="${tr('برداشت 1,500,000 ریال از حساب 6395-****-1234 در 1405/06/17 ساعت 14:35 مانده 12,000,000 ریال')}" oninput="scanTxtHint()">${esc(prefill || lastScanText || '')}</textarea>
    <div class="chips" style="margin-top:8px">
      <button type="button" class="chip" onclick="pasteScanText()">${icon('copy')} ${tr('از کلیپ‌بورد')}</button>
      <button type="button" class="chip" onclick="scanTxtClear()">${icon('trash')} ${tr('پاک کردن')}</button>
    </div>
    <div class="hint" id="scanTxtHint" style="margin:10px 0 12px">${keyOk ? tr('پیامکِ قالب‌دارِ بانک (ملی، تجارت، ملت و…) را پارسرِ خودِ برنامه دقیق و فوری می‌خواند؛ متنِ آزاد را هوش مصنوعی.') : tr('با پارسرِ خودِ برنامه خوانده می‌شود: پیامکِ بانک ملی، تجارت، ملت، بلوبانک و… بدون اینترنت هم دقیق خوانده می‌شوند.')}</div>
    <button class="btn primary block" onclick="submitScanText()">${icon('scan')} ${tr('خواندن و ساخت لیست')}</button>
  `);
  const el = document.getElementById('scanTxt');
  if (el) setTimeout(() => { try { el.focus(); } catch (e) {} }, 90);
}

// همان لحظه که تایپ می‌کنی بگوییم چند تراکنش دیده شد
export function scanTxtHint() {
  const el = document.getElementById('scanTxt');
  const box = document.getElementById('scanTxtHint');
  if (!el || !box) return;
  const txt = String(el.value || '').trim();
  if (!txt) {
    box.innerHTML = hasGeminiKey() ? tr('پیامکِ قالب‌دارِ بانک (ملی، تجارت، ملت و…) را پارسرِ خودِ برنامه دقیق و فوری می‌خواند؛ متنِ آزاد را هوش مصنوعی.') : tr('با پارسرِ خودِ برنامه خوانده می‌شود: پیامکِ بانک ملی، تجارت، ملت، بلوبانک و… بدون اینترنت هم دقیق خوانده می‌شوند.');
    return;
  }
  const n = parseBankSms(txt).length;
  box.innerHTML = n
    ? tr('{n} تراکنش در متن دیده شد.', { n: toFa(n) })
    : tr('پارسرِ محلی چیزی پیدا نکرد؛ اگر پیامک بانکی است، هوش مصنوعی ممکن است بتواند بخواند.');
}

export function scanTxtClear() {
  const el = document.getElementById('scanTxt');
  if (el) { el.value = ''; scanTxtHint(); try { el.focus(); } catch (e) {} }
  lastScanText = '';
}

export async function pasteScanText() {
  const el = document.getElementById('scanTxt');
  if (!el) return;
  try {
    const txt = (await navigator.clipboard.readText()) || '';
    if (!txt.trim()) { toast(tr('کلیپ‌بورد خالی است')); return; }
    el.value = (el.value.trim() ? el.value.replace(/\s+$/, '') + '\n' : '') + txt.trim();
    scanTxtHint();
    haptic(4);
  } catch (e) {
    toast(tr('مرورگر اجازهٔ خواندنِ کلیپ‌بورد نداد؛ داخل کادر بچسبان'));
  }
}

function acceptTextRows(rows, how) {
  // متنِ خوانده‌شده دیگر لازم نیست؛ اگر بماند دفعهٔ بعد شیت با پیامک‌های قبلی پر
  // باز می‌شود و کاربر فکر می‌کند پیامکِ تازه‌اش خوانده نشده.
  lastScanText = '';
  applyPaperRows(rows);
  openPaperReview();
  toast(how === 'ai'
    ? tr('{n} تراکنش خوانده شد — قبل از ثبت چک کن', { n: toFa(rows.length) })
    : how === 'fallback'
      ? tr('هوش مصنوعی نرسید؛ {n} تراکنش با پارسرِ خودِ برنامه خوانده شد', { n: toFa(rows.length) })
      : tr('{n} تراکنش از متن خوانده شد — ویرایش کن و ثبت کن', { n: toFa(rows.length) }));
}

export async function submitScanText() {
  const el = document.getElementById('scanTxt');
  const text = String((el && el.value) || '').trim();
  if (!text) { toast(tr('اول متن پیامک را بچسبان')); haptic(30); return; }
  lastScanText = text;
  const accts = activeAccounts().map((a) => a.name);
  const local = parseBankSms(text);
  const blocks = countTxBlocks(text);
  // پیامکِ قالب‌دارِ بانک (ملی/تجارت/…) را پارسرِ خودِ برنامه دقیق‌تر و بی‌صبرِ اینترنت می‌خواند؛
  // فقط وقتی سراغِ هوش مصنوعی می‌رویم که متن آزاد باشد یا پارسر کمتر از پیامک‌ها گرفته باشد.
  if (local.length && local.length >= blocks) { acceptTextRows(local, 'local'); return; }
  if (hasGeminiKey()) {
    toast(tr('در حال خواندن متن…'));
    try {
      const rows = await readSmsText(text, accts);
      // اگر پارسرِ محلی ردیفِ بیشتری پیدا کرده بود، همان کامل‌تر است
      if (local.length > rows.length) { acceptTextRows(local, 'local'); return; }
      rememberScan({ kind: 'list', list: rows }, '', null);
      acceptTextRows(rows, 'ai');
      return;
    } catch (e) {
      if (local.length) { acceptTextRows(local, 'fallback'); return; }
      if (!(e && e.message === 'NO_KEY')) { toast((e && e.message) || tr('خواندن متن نشد')); return; }
    }
  }
  if (!local.length) { toast(tr('در این متن تراکنشی پیدا نشد')); haptic(30); return; }
  acceptTextRows(local, 'local');
}

function applyPaperRows(rows) {
  paperDraft = rows.map((r) => ({
    id: uid(),
    type: r.type === 'in' ? 'in' : 'out',
    amount: r.amount,
    cat: r.type === 'in' || r.kind === 'invoice' ? null : r.cat || 'need',
    note: r.note || '',
    accountId: matchAccountId(r.account) || lastAccountId(),
    dateISO: r.date || todayISO(),
    time: r.time || '',
    kind: r.kind === 'invoice' ? 'invoice' : '',
    qty: r.qty || 0,
    unit: r.unit || '',
    unitPrice: r.unitPrice || 0,
    lines: r.kind === 'invoice' ? r.lines || [] : [],
  }));
}

const GENERIC_ACCT_WORD = /^(بانک|مؤسسه|موسسه|حساب|کارت|شعبه|شبا|شماره)$/;

function matchAccountId(name) {
  const raw = String(name || '').trim();
  const n = raw.replace(/\s+/g, '');
  if (!n) return lastAccountId();
  const digits = n.replace(/\D/g, '');
  for (const a of state.accounts) {
    const an = String(a.name || '').replace(/\s+/g, '');
    if (an && (an === n || an.indexOf(n) >= 0 || n.indexOf(an) >= 0)) return a.id;
    if (a.last4 && (n.indexOf(String(a.last4)) >= 0 || digits.indexOf(String(a.last4)) >= 0)) return a.id;
  }
  // برچسبِ پیامک مثل «ملی 2000» یا «تجارت 2623»: نامِ بانک را با نام یا بانکِ حساب‌ها جور کن
  const words = raw.split(/[\s·،,|()\-]+/).filter((w) => w.length >= 3 && !/\d/.test(w) && !GENERIC_ACCT_WORD.test(w));
  if (words.length) {
    for (const a of state.accounts) {
      const an = String(a.name || '').replace(/\s+/g, '');
      const ab = String(a.bank || '').replace(/\s+/g, '');
      if (an && words.some((w) => an.indexOf(w) >= 0)) return a.id;
      if (ab && words.some((w) => ab.indexOf(w) >= 0)) return a.id;
    }
  }
  return lastAccountId();
}

export function openPaperReview(altKind) {
  if (!paperDraft.length) {
    toast(tr('چیزی برای ثبت نیست'));
    return;
  }
  const rows = paperDraft
    .map((r) => {
      const cat = r.cat || 'need';
      return `<div class="inv-line" data-id="${r.id}">
        <div class="seg" style="margin-bottom:10px">
          <button type="button" class="${r.type === 'out' ? 'on out' : ''}" data-t="out" onclick="setPaperType(this,'${r.id}')">${tr('خرج')} −</button>
          <button type="button" class="${r.type === 'in' ? 'on' : ''}" data-t="in" onclick="setPaperType(this,'${r.id}')">${tr('درآمد +')}</button>
        </div>
        <div class="field"><label>${tr('مبلغ')}</label>
          <input class="input" id="pAmt_${r.id}" type="number" step="any" inputmode="decimal" min="0" value="${r.amount || ''}">
        </div>
        <div class="field" id="pCatWrap_${r.id}" style="${r.type === 'in' ? 'display:none' : ''}"><label>${tr('پاکت')}</label>
          <div class="chips">${catChipsHtml(cat, 'setPaperCat', r.id)}</div>
        </div>
        <div class="field"><label>${tr('حساب')}</label>
          ${apickHtml({ id: 'pAcct_' + r.id, selected: r.accountId, compact: true })}
        </div>
        <div class="field"><label>${tr('توضیح')}</label>
          <input class="input" id="pNote_${r.id}" value="${esc(r.note || '')}" placeholder="${tr('مثلاً نان')}">
        </div>
        <div class="row" style="flex-wrap:nowrap">
          <div class="field col" style="min-width:0"><label>${tr('تاریخ')}</label>
            <input class="input" id="pDate_${r.id}" type="date" value="${r.dateISO || todayISO()}">
          </div>
          <div class="field" style="flex:0 0 34%"><label>${tr('ساعت (اختیاری)')}</label>
            <input class="input" id="pTime_${r.id}" type="time" dir="ltr" value="${r.time || ''}" placeholder="${tr('الان')}">
          </div>
        </div>
        <button type="button" class="btn sm danger block" onclick="removePaperRow('${r.id}')">${tr('حذف این مورد')}</button>
      </div>`;
    })
    .join('');
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${tr('چک کن، بعد ثبت کن')}</h2>
    <p class="small muted" style="margin-top:-6px">${paperDraft.length} ${tr('مورد خوانده شد. اگر چیزی غلط است همین‌جا درستش کن. بعد از ثبت هم در لیست قابل ویرایش است.')}</p>
    ${altKind ? `<div class="scan-verdict">${icon('check')} <span>${tr('به‌عنوان لیست تراکنش خوانده شد')}</span><button type="button" class="link-btn" onclick="rescanAs('invoice')">${tr('نه، فاکتور است')}</button></div>` : ''}
    ${rows}
    <button class="btn primary block" onclick="savePaperTxs()">${tr('ثبت همه')}</button>
  `);
}

function readPaperDraftFromDom() {
  paperDraft.forEach((r) => {
    const amt = document.getElementById('pAmt_' + r.id);
    const acct = document.getElementById('pAcct_' + r.id);
    const note = document.getElementById('pNote_' + r.id);
    const date = document.getElementById('pDate_' + r.id);
    const time = document.getElementById('pTime_' + r.id);
    if (amt) r.amount = parseFloat(amt.value) || 0;
    if (acct) r.accountId = acct.value;
    if (note) r.note = note.value.trim();
    if (date) r.dateISO = date.value || todayISO();
    if (time) r.time = String(time.value || '').slice(0, 5);
  });
}

export function setPaperType(btn, id) {
  const r = paperDraft.find((x) => x.id === id);
  if (!r) return;
  r.type = btn.dataset.t === 'in' ? 'in' : 'out';
  if (r.type === 'in') r.cat = null;
  else if (!r.cat) r.cat = 'need';
  const wrap = btn.parentElement;
  if (wrap) {
    wrap.querySelectorAll('button').forEach((b) => b.classList.remove('on', 'out'));
  }
  btn.classList.add('on');
  if (r.type === 'out') btn.classList.add('out');
  const catWrap = document.getElementById('pCatWrap_' + id);
  if (catWrap) catWrap.style.display = r.type === 'in' ? 'none' : '';
}

export function setPaperCat(btn, id) {
  const r = paperDraft.find((x) => x.id === id);
  if (!r) return;
  r.cat = btn.dataset.cat;
  const wrap = btn.parentElement;
  if (wrap) {
    wrap.querySelectorAll('.chip').forEach((c) => {
      c.classList.remove('on');
      c.style.background = '';
    });
  }
  btn.classList.add('on');
  const found = CATS.find((c) => c.id === r.cat);
  if (found) btn.style.background = found.color;
}

export function removePaperRow(id) {
  readPaperDraftFromDom();
  paperDraft = paperDraft.filter((r) => r.id !== id);
  if (!paperDraft.length) {
    closeModal();
    toast(tr('همه موارد حذف شد'));
    return;
  }
  openPaperReview();
}

export function savePaperTxs() {
  readPaperDraftFromDom();
  paperDraft = paperDraft.filter((r) => r.amount > 0);
  if (!paperDraft.length) {
    toast(tr('چیزی برای ثبت نیست'));
    return;
  }
  for (const r of paperDraft) {
    if (!accountById(r.accountId)) r.accountId = lastAccountId();
    if (!accountById(r.accountId)) {
      toast(tr('اول یک حساب بساز'));
      return;
    }
  }
  const stamp = Date.now();
  let n = 0;
  for (const r of paperDraft) {
    const dateISO = r.dateISO || todayISO();
    const type = r.type === 'in' ? 'in' : 'out';
    const invoice = type === 'out' && r.kind === 'invoice' && r.lines && r.lines.length;
    const lines = invoice
      ? r.lines.map((l) => ({
          id: l.id || uid(),
          name: String(l.name || '').trim() || tr('قلم'),
          unitPrice: Number(l.unitPrice) || Number(l.amount) || 0,
          qty: Number(l.qty) || 1,
          unit: String(l.unit || tr('عدد')).trim() || tr('عدد'),
          amount: lineNet({ amount: (Number(l.unitPrice) || Number(l.amount) || 0) * (Number(l.qty) || 1), disc: l.disc }),
          gross: (Number(l.unitPrice) || Number(l.amount) || 0) * (Number(l.qty) || 1),
          disc: discPct(l),
          cat: l.cat || 'need',
        }))
      : [];
    const amount = invoice ? lines.reduce((s, l) => s + l.amount, 0) : r.amount;
    state.transactions.push({
      id: uid(),
      amount,
      accountId: r.accountId,
      note: r.note || '',
      dateISO,
      time: r.time || nowHM(),
      type,
      cat: invoice ? null : type === 'out' ? r.cat || 'need' : null,
      reflect: '',
      month: monthOfISO(dateISO),
      updatedAt: stamp + n,
      kind: invoice ? 'invoice' : '',
      lines,
      unitPrice: invoice ? 0 : r.unitPrice || 0,
      qty: invoice ? 0 : r.qty || 0,
      unit: invoice ? '' : r.unit || '',
    });
    rememberAccount(r.accountId);
    n += 1;
  }
  paperDraft = [];
  save();
  closeModal();
  render();
  toast(n + (' ' + tr('مورد ذخیره شد')));
}

export function applyInvoiceScan(data) {
  txMode = 'invoice';
  draftLines = (data.lines || []).map((l) => ({
    id: l.id || uid(),
    name: l.name,
    unitPrice: l.unitPrice,
    qty: l.qty,
    unit: l.unit || tr('عدد'),
    amount: l.amount,
    disc: l.disc || '',
    cat: l.cat || 'need',
  }));
  document.querySelectorAll('#txModeSeg button').forEach((b) => {
    b.classList.toggle('on', b.dataset.m === 'invoice');
  });
  applyTxModeUi();
  const amt = document.getElementById('txAmount');
  if (amt && data.total) amt.value = String(data.total);
  const note = document.getElementById('txNote');
  if (note && data.store && !note.value) note.value = data.store;
  const dateEl = document.getElementById('txDate');
  if (dateEl && data.date) dateEl.value = data.date;
  const timeEl = document.getElementById('txTime');
  if (timeEl && data.time) timeEl.value = data.time;
  renderTxLines();
}

export function addRemainderLine() {
  readDraftLinesFromDom();
  const total = parseFloat((document.getElementById('txAmount') || {}).value) || 0;
  const rem = total - lineSum();
  if (rem <= 0) {
    toast(tr('مانده‌ای نمانده'));
    return;
  }
  draftLines.push({
    id: uid(),
    name: tr('سایر'),
    unitPrice: rem,
    qty: 1,
    unit: tr('قلم'),
    amount: rem,
    cat: 'need',
  });
  renderTxLines();
}

// «قسطی است»: این خرید را با جدولِ اقساط ثبت کن. خودِ تراکنش ذخیره نمی‌شود
// (وگرنه کل مبلغ یک‌جا از حساب می‌رفت و با هر قسط دوباره حساب می‌شد)؛ فقط عنوان،
// حساب و اقلام به فرمِ خریدِ قسطی می‌روند تا مدت/پیش‌پرداخت/مبلغ قسط را بنویسی.
export function txToInstallmentPlan() {
  const typeBtn = document.querySelector('#txTypeSeg button.on');
  if (!typeBtn || typeBtn.dataset.t !== 'out') { toast(tr('فقط خرج را می‌شود قسطی کرد')); return; }
  const title = ((document.getElementById('txNote') || {}).value || '').trim();
  const accountId = (document.getElementById('txAccount') || {}).value || '';
  const dateISO = (document.getElementById('txDate') || {}).value || todayISO();
  let lines = [];
  const goStep2 = () => {
    const s2 = document.getElementById('txStep2');
    if (s2 && s2.style.display === 'none') { txNext(); return true; }
    return false;
  };
  if (txMode === 'invoice') {
    readDraftLinesFromDom();
    lines = draftLines
      .map((l) => ({
        id: uid(),
        name: String(l.name || '').trim(),
        amount: Math.round(lineNet(l) * 100) / 100,
        qty: parseFloat(l.qty) || 1,
        unitPrice: parseFloat(l.unitPrice) || lineNet(l),
        unit: String(l.unit || '').trim(),
        cat: l.cat || 'need',
        sub: l.sub || '',
      }))
      .filter((l) => l.amount > 0);
    if (!lines.length) { toast(tr('اول دست‌کم یک قلم با مبلغ بنویس')); return; }
    const missing = lines.find((l) => !l.cat);
    if (missing) {
      goStep2();
      toast(tr('پاکت «{n}» را انتخاب کن، بعد دوباره «قسطی است» را بزن', { n: missing.name || tr('قلم') }));
      return;
    }
  } else {
    const p = parseFloat((document.getElementById('txUnitPrice') || {}).value) || 0;
    const q = parseFloat((document.getElementById('txQty') || {}).value) || 0;
    const amount = p > 0 && q > 0 ? p * q : parseFloat((document.getElementById('txAmount') || {}).value) || 0;
    if (!(amount > 0)) { toast(tr('مبلغ را درست وارد کن')); return; }
    const chip = document.querySelector('#txCats .chip.on');
    if (!chip) {
      goStep2();
      toast(tr('پاکت این خرج را انتخاب کن، بعد دوباره «قسطی است» را بزن'));
      return;
    }
    lines = [{
      id: uid(),
      name: title || tr('خریدِ قسطی'),
      amount: Math.round(amount * 100) / 100,
      qty: q > 0 ? q : 1,
      unitPrice: p > 0 ? p : amount,
      unit: ((document.getElementById('txUnit') || {}).value || '').trim(),
      cat: chip.dataset.cat,
      sub: txSub || '',
    }];
  }
  import('./installments.js').then((m) => m.openPlanForm(null, { prefill: { lines, title: title || tr('خریدِ قسطی'), accountId, dateISO, cat: lines[0].cat } }));
  toast(tr('اقلام به جدولِ اقساط رفتند؛ مدت و پیش‌پرداخت را بنویس') + ' ←');
}

export function saveTx() {
  const onBtn = document.querySelector('#txTypeSeg button.on');
  if (!onBtn) {
    toast(tr('نوع تراکنش را انتخاب کن'));
    return;
  }
  const type = onBtn.dataset.t;
  if (type !== 'in' && type !== 'out') {
    toast(tr('این مورد را از فرم انتقال ویرایش کن'));
    return;
  }
  const accountId = document.getElementById('txAccount').value;
  const note = document.getElementById('txNote').value.trim();
  const dateISO = document.getElementById('txDate').value || todayISO();
  const month = monthOfISO(dateISO);
  const stamp = Date.now();
  rememberAccount(accountId);

  const invoice = type === 'out' && txMode === 'invoice';
  let amount;
  let cat = null;
  let reflect = '';
  let unitPrice = 0;
  let qty = 0;
  let unit = '';
  let lines = [];
  let kind = '';

  if (invoice) {
    if (!validateInvoiceLines()) return;
    amount = parseFloat(document.getElementById('txAmount').value);
    // در صفحهٔ ۲: هر قلم باید پاکت داشته باشد
    if (document.getElementById('txStep2') && document.getElementById('txStep2').style.display === 'none') { txNext(); return; }
    const missing = draftLines.find((l) => !l.cat);
    if (missing) {
      toast(tr('پاکت «{n}» را انتخاب کن', { n: missing.name || tr('قلم') }));
      const card = document.getElementById('lnCard_' + missing.id);
      if (card) { card.classList.add('shake'); card.scrollIntoView({ block: 'center', behavior: 'smooth' }); setTimeout(() => card.classList.remove('shake'), 600); }
      return;
    }
    kind = 'invoice';
    lines = draftLines.map((l) => ({
      id: l.id || uid(),
      name: String(l.name || '').trim(),
      unitPrice: parseFloat(l.unitPrice),
      qty: parseFloat(l.qty),
      unit: String(l.unit || '').trim(),
      amount: lineNet({ amount: parseFloat(l.unitPrice) * parseFloat(l.qty), disc: l.disc }),
      gross: parseFloat(l.unitPrice) * parseFloat(l.qty),
      disc: discPct(l),
      cat: l.cat || 'need',
      sub: l.sub || '',
      reflect: (l.cat || 'need') === 'waste' ? String(l.reflect || '').trim() : '',
    }));
    for (const l of lines) learnTitle(l.name, l.cat, l.sub, l.qty > 0 ? l.amount / l.qty : l.unitPrice);
  } else {
    const p = parseFloat((document.getElementById('txUnitPrice') || {}).value) || 0;
    const q = parseFloat((document.getElementById('txQty') || {}).value) || 0;
    unit = ((document.getElementById('txUnit') || {}).value || '').trim();
    if (p > 0 && q > 0) {
      amount = p * q;
      unitPrice = p;
      qty = q;
      const amtEl = document.getElementById('txAmount');
      if (amtEl) amtEl.value = String(amount);
    } else {
      amount = parseFloat(document.getElementById('txAmount').value);
      unitPrice = 0;
      qty = 0;
      unit = '';
    }
    if (!amount || amount <= 0) {
      toast(tr('مبلغ را درست وارد کن'));
      return;
    }
    const activeCat = document.querySelector('#txCats .chip.on');
    if (type === 'out' && !activeCat) {
      toast(tr('پاکت این خرج را انتخاب کن'));
      const cw = document.getElementById('txCatWrap');
      if (cw) { cw.classList.add('shake'); cw.scrollIntoView({ block: 'center', behavior: 'smooth' }); setTimeout(() => cw.classList.remove('shake'), 600); }
      return;
    }
    cat = type === 'out' ? activeCat.dataset.cat : null;
    const rf = document.getElementById('txReflect');
    reflect = type === 'out' && cat === 'waste' && rf ? rf.value.trim() : '';
    if (type === 'out' && note) learnTitle(note, cat, txSub, amount, cat === 'fun' ? txTags : []);
  }

  // ساعت: نوشته‌شده → همان؛ خالی → برای ثبت جدید «الان»، برای ویرایش ساعت قبلی
  const timeIn = ((document.getElementById('txTime') || {}).value || '').slice(0, 5);
  const prevTx = editingTxId ? state.transactions.find((x) => x.id === editingTxId) : null;
  const time = timeIn || (prevTx && prevTx.time) || nowHM();
  if (txShared && !txSplit.some((x) => x.w > 0 || (x.fixed != null && Number(x.fixed) > 0))) {
    toast(tr('سهم‌کننده انتخاب کن'));
    const sb = document.getElementById('txSharedBtn');
    if (sb) {
      sb.classList.add('shake');
      sb.scrollIntoView({ block: 'center', behavior: 'smooth' });
      setTimeout(() => sb.classList.remove('shake'), 600);
    }
    return;
  }

  const payload = {
    amount,
    accountId,
    note,
    dateISO,
    time,
    type,
    cat,
    shared: txShared ? true : false,
    // سهمِ ثابت هم به واحدِ پایه ذخیره می‌شود (پیش‌تر از این به واحدِ حساب بود)
    split: txShared
      ? txSplit
          .filter((x) => x.w > 0 || (x.fixed != null && Number(x.fixed) > 0))
          .map((x) => ({ id: x.id, w: Number(x.w) || 0, fixed: x.fixed != null ? Number(x.fixed) : null }))
      : [],
    payerId: (() => {
      // پرداخت‌کننده از روی حسابِ انتخابی معلوم می‌شود (صاحبِ حساب)؛ فقط
      // وقتی ذخیره می‌شود که با مالکِ حساب فرق کند — وگرنه از خودِ حساب فهمیده
      // می‌شود (و اگر «من» عوض شود، همراهِ خودش عوض می‌شود)
      const owner = accountOwnerId(accountById(accountId));
      const p = owner || txPayer || myMemberId();
      return owner && p === owner ? '' : p;
    })(),
    // «برای چه کسی» دیگر پرسیده نمی‌شود ⇒ رکوردهای تازه forId ندارند.
    // رکوردهای قدیمی (که forId داشتند) همان‌طور که هستند حفظ می‌شوند.
    forId: prevTx && prevTx.forId ? prevTx.forId : '',
    sub: type === 'out' && !invoice ? txSub || '' : '',
    tags: type === 'out' && !invoice && cat === 'fun' ? txTags.slice() : [],
    reflect,
    month,
    updatedAt: stamp,
    kind,
    lines,
    unitPrice,
    qty,
    unit,
  };

  let savedTx = null;
  if (editingTxId) {
    const t = state.transactions.find((x) => x.id === editingTxId);
    if (!t || isTransfer(t)) {
      toast(tr('این انتقال را از فرم مخصوصش ویرایش کن'));
      return;
    }
    Object.assign(t, payload);
    savedTx = t;
    toast(tr('ویرایش شد'));
  } else {
    savedTx = Object.assign({ id: uid() }, payload);
    state.transactions.push(savedTx);
    toast(invoice ? (tr('فاکتور ثبت شد') + ' ✓') : (tr('ثبت شد') + ' ✓'));
  celebrate();
  }
  // خرجِ مشترکِ بدونِ حساب ⇒ به همان عضو اطلاع می‌دهیم تا حسابش را وصل کند
  if (savedTx && savedTx.shared && !savedTx.accountId && savedTx.payerId) {
    addFamilyNotice(savedTx.payerId, savedTx.id, savedTx.amount, savedTx.note || '');
  }
  haptic(10);
  save();
  closeModal();
  render();
  returnAfterTx();
}
// بستن فرم بدون ذخیره: اگر از صفحه‌ای باز شده بود (دفترچه، گزارش سه‌سطحی) به همان برمی‌گردد
export function cancelTxForm() {
  closeModal();
  returnAfterTx();
}
// برگشت به صفحه‌ای که تراکنش از آن باز شده بود (دفترچهٔ پاکت، گزارش سه‌سطحی، …)
function returnAfterTx() {
  const back = txReturnTo;
  txReturnTo = '';
  if (!back) return;
  try { new Function(back)(); } catch (e) { /* صفحهٔ مبدأ دیگر معتبر نیست */ }
}

/* ═══════════════════ فرم سریع دو مرحله‌ای ═══════════════════ */
const qa = { amount: '', expr: '', type: 'out', cat: 'need', accountId: '', dateISO: '', note: '', sub: '' };

// عدد به حروف کوتاه (برای تأیید مبلغ زیر صفحه‌کلید)
// حذف صفرهای اضافی فقط در بخش اعشاری («۵۰» دست‌نخورده می‌ماند)
function acctLabel(a) {
  const inst = institutionOf(a);
  return inst && inst !== a.name ? inst + ' · ' + a.name : a.name;
}

// opts اختیاری است: دکمهٔ «ثبت تراکنش» در لیستِ خالی (render.js) آن را بی‌آرگومان صدا می‌زند
export function openQuickTx(opts = {}) {
  const rep = (opts && opts.repeatOf) || null;
  qa.expr = '';
  qa.amount = rep ? String(rep.amount || '') : opts.amount ? String(opts.amount) : '';
  qa.type = rep ? (rep.type === 'in' ? 'in' : 'out') : 'out';
  qa.cat = rep && rep.cat && rep.cat !== 'loan' ? rep.cat : opts.cat || 'need';
  qa.accountId = (rep && accountById(rep.accountId) ? rep.accountId : '') || lastAccountId();
  qa.dateISO = todayISO();
  qa.note = rep ? rep.note || '' : '';
  qa.sub = rep ? rep.sub || '' : '';
  qa.tags = rep && Array.isArray(rep.tags) ? rep.tags.slice() : [];
  editingTxId = null;
  txMode = 'simple';
  draftLines = [];
  const acct = accountById(qa.accountId);
  const cur = acct ? acct.currency : baseCur();

  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <div class="seg" id="qaType" style="margin:0 44px var(--sp-2) 0">
      <button type="button" class="${qa.type === 'out' ? 'on out' : ''}" data-t="out" onclick="qaSetType('out')">${tr('خرج')}</button>
      <button type="button" class="${qa.type === 'in' ? 'on in' : ''}" data-t="in" onclick="qaSetType('in')">${tr('درآمد')}</button>
    </div>
    <div class="qa-amount">
      <div class="qa-expr" id="qaExpr"></div>
      <div class="kbd-display zero" id="qaDisp">${toFa(0)}</div>
      <div class="qa-words" id="qaWords"></div>
      <div class="cur" id="qaCur">${esc(curName(cur))}</div>
    </div>
    <div id="qaCatsWrap" style="${qa.type === 'in' ? 'display:none' : ''}">
      <div class="qa-cats" id="qaCats"></div>
      <div id="qaTitles" class="qa-titles"></div>
      <div id="qaFun"></div>
    </div>
    <div class="kbd calc" id="qaKbd">
      ${[[1, 2, 3, '÷'], [4, 5, 6, '×'], [7, 8, 9, '−'], ['fn', 0, 'del', '+']].map((row) => row.map((k) => {
        if (k === 'fn') return `<button type="button" class="fn" id="qaFnKey" onclick="qaFn()">${isBigUnit(cur) ? toFa('000') : decSep()}</button>`;
        if (k === 'del') return `<button type="button" class="fn del" onclick="qaKey('del')" aria-label="${tr('پاک کردن')}">${icon('back')}</button>`;
        if (typeof k === 'string') return `<button type="button" class="op" onclick="qaOp('${k}')">${k}</button>`;
        return `<button type="button" onclick="qaKey('${k}')">${toFa(k)}</button>`;
      }).join('')).join('')}
      <button type="button" class="op eq off" id="qaEq" onclick="qaEq()">=</button>
    </div>
    <div class="qa-meta">
      <button type="button" class="btn sm" id="qaAcctBtn" onclick="qaPickAccount()"><span class="qa-ic" id="qaAcctIc">${qaAcctIcon(acct)}</span><b id="qaAcctName">${acct ? esc(acctLabel(acct)) : '—'}</b></button>
      <button type="button" class="btn sm" onclick="qaMore()">${icon('edit')}<b>${tr('یادداشت، تاریخ، فاکتور…')}</b></button>
    </div>
    <div class="qa-submit">
      <button type="button" class="btn primary" onclick="qaSave()">${icon('check')} ${tr('ثبت')}</button>
    </div>
  `);
  qaRenderCats();
  qaPaint();
}

function qaRenderCats() {
  const wrap = document.getElementById('qaCats');
  if (!wrap) return;
  wrap.innerHTML = CATS.filter((c) => !c.loan)
    .map(
      (c) => `<button type="button" class="qa-cat ${qa.cat === c.id ? 'on' : ''}" style="--c:${c.color}" onclick="qaSetCat('${c.id}')">
        <span class="ib" style="color:${c.color}">${icon('cat_' + c.id)}</span><span>${c.label}</span></button>`
    )
    .join('');
  const on = wrap.querySelector('.on');
  if (on && on.scrollIntoView) try { on.scrollIntoView({ inline: 'center', block: 'nearest' }); } catch (e) {}
  qaRenderTitles();
  const fw = document.getElementById('qaFun');
  if (fw) fw.innerHTML = qa.type === 'out' ? (qa.cat === 'fun' ? funTagsHtml(qa.tags || [], 'qaTag') : '') + hesitHtml(qa.cat, 'quizPickQa') : '';
}
export function qaTag(btn) {
  qa.tags = toggleTag(qa.tags || [], btn.dataset.tag);
  btn.classList.toggle('on', qa.tags.includes(btn.dataset.tag));
}
function qaRenderTitles() {
  const box = document.getElementById('qaTitles');
  if (!box) return;
  box.innerHTML = qa.type === 'out' ? titleChipsHtml(qa.cat, 'qaPickTitle') : '';
  if (qa.note) {
    const on = [...box.querySelectorAll('.tchip')].find((b) => b.dataset.title === qa.note);
    if (on) on.classList.add('on');
  }
}
export function qaPickTitle(btn) {
  const same = qa.note === btn.dataset.title;
  qa.note = same ? '' : btn.dataset.title || '';
  qa.sub = same ? '' : btn.dataset.sub || '';
  const m = lookupTitle(qa.note);
  if (!same && m && Array.isArray(m.tags) && m.tags.length) qa.tags = m.tags.slice();
  if (!same && m && m.cat && m.cat !== qa.cat) {
    qa.cat = m.cat;
    qaRenderCats();
  } else {
    const fw = document.getElementById('qaFun');
    if (fw && qa.cat === 'fun') fw.innerHTML = funTagsHtml(qa.tags || [], 'qaTag') + hesitHtml(qa.cat, 'quizPickQa');
  }
  if (!same && !qa.amount) {
    const amt = Number(btn.dataset.amt) || (m && m.amt) || 0;
    if (amt) qa.amount = String(amt);
  }
  haptic(4);
  qaRenderTitles();
  qaPaint();
}

function qaPaint() {
  const disp = document.getElementById('qaDisp');
  const words = document.getElementById('qaWords');
  if (!disp) return;
  const ex = document.getElementById('qaExpr');
  if (ex) ex.textContent = qa.expr ? qa.expr.replace(/[\d.]+/g, (n) => fmt(Number(n))) : '';
  const eq = document.getElementById('qaEq');
  if (eq) eq.classList.toggle('off', !qa.expr);
  const n = Number(qa.amount) || 0;
  disp.textContent = qa.amount ? fmt(n) + (qa.amount.endsWith('.') ? decSep() : /\.\d*0$/.test(qa.amount) ? '' : '') : toFa(0);
  if (qa.amount && /\.(\d*)$/.test(qa.amount) && !qa.amount.endsWith('.')) {
    // نمایش دقیق اعشار تایپ‌شده (fmt ممکن است صفرهای انتهایی را حذف کند)
    const [ip, dp] = qa.amount.split('.');
    disp.textContent = fmt(Number(ip)) + decSep() + toFa(dp);
  }
  disp.classList.toggle("zero", !n);
  if (words) words.textContent = amountWords(n).replace(/\s\S+$/, '');
  // عدد بلند: فقط فونت کوچک می‌شود؛ ارتفاع کادر ثابت است تا صفحه‌کلید زیر دست جابه‌جا نشود
  disp.style.fontSize = '';
  let fs = 40, guard = 0;
  while (disp.scrollWidth > disp.clientWidth + 1 && fs > 20 && guard++ < 20) { fs -= 2; disp.style.fontSize = fs + 'px'; }
}

export function qaKey(k) {
  if (k === 'del' && !qa.amount && qa.expr) {
    // برگرداندن آخرین عملگر: عدد قبلی دوباره قابل ویرایش می‌شود
    const m = qa.expr.match(/^(.*?)([\d.]+)\s*[+\-*/]\s*$/);
    if (m) { qa.expr = m[1]; qa.amount = m[2]; }
    else qa.expr = '';
    haptic(4); qaPaint(); return;
  }
  if (k === 'del') qa.amount = qa.amount.slice(0, -1);
  else if (k === '000') { if (qa.amount && !qa.amount.includes('.')) qa.amount += '000'; }
  else if (k === '.') { if (!qa.amount.includes('.')) qa.amount = (qa.amount || '0') + '.'; }
  else {
    const dec = qa.amount.split('.')[1];
    if (dec != null && dec.length >= 8) return;
    qa.amount += k;
  }
  qa.amount = qa.amount.replace(/^0+(?=\d)/, '').slice(0, 16);
  haptic(4);
  qaPaint();
}
// ماشین‌حساب: عملگر → عدد فعلی به عبارت می‌رود؛ «=» یا ثبت → محاسبه
const OPS = { '+': '+', '−': '-', '×': '*', '÷': '/' };
export function qaOp(sym) {
  const op = OPS[sym] || sym;
  if (!qa.amount && !qa.expr) return;
  if (!qa.amount) { qa.expr = qa.expr.replace(/[+\-*/]\s*$/, '') + ' ' + op + ' '; }
  else { qa.expr += qa.amount + ' ' + op + ' '; qa.amount = ''; }
  haptic(4);
  qaPaint();
}
export function qaEq() {
  if (!qa.expr) return;
  const v = calcEval((qa.expr + (qa.amount || '')).replace(/[+\-*/]\s*$/, ''));
  qa.expr = '';
  if (!isNaN(v) && v >= 0) qa.amount = String(v);
  else toast(tr('عبارت درست نیست'));
  haptic(6);
  qaPaint();
}
// کلید تابعی کیبورد: «۰۰۰» برای واحدهای بزرگ (تومان)، «.» برای بقیه
function qaCurrency() {
  const a = accountById(qa.accountId);
  return (a && a.currency) || baseCur();
}
export function qaFn() {
  qaKey(isBigUnit(qaCurrency()) ? '000' : '.');
}
function qaPaintFnKey() {
  const b = document.getElementById('qaFnKey');
  if (b) b.textContent = isBigUnit(qaCurrency()) ? toFa('000') : decSep();
}

export function qaSetType(t) {
  qa.type = t;
  document.querySelectorAll('#qaType button').forEach((b) => {
    b.classList.toggle('on', b.dataset.t === t);
    b.classList.toggle('out', b.dataset.t === 'out' && t === 'out');
    b.classList.toggle('in', b.dataset.t === 'in' && t === 'in');
  });
  const cw = document.getElementById('qaCatsWrap');
  if (cw) cw.style.display = t === 'in' ? 'none' : '';
  qaRenderTitles();
}

export function qaSetCat(id) {
  qa.cat = id;
  haptic(4);
  qaRenderCats();
}

export function qaPickAccount() {
  // چرخش بین حساب‌ها اگر کم باشند؛ در غیر این صورت انتخاب از لیست
  const list = activeAccounts();
  if (list.length <= 1) return;
  const wrap = document.getElementById('qaAcctBtn');
  const row = (a) => {
    const v = acctVisual(a);
    return `<button type="button" class="srow" style="min-height:46px" onclick="qaChooseAccount('${a.id}')">
        <span class="sic ${v.light ? 'logo' : ''}" style="background:${v.brand}">${v.html}</span>
        <span class="smid"><span class="st1">${esc(a.name)}</span><span class="st2">${esc(tr(a.type))} · ${esc(acctBalText(a))} ${esc(curName(a.currency))}</span></span>
        <span class="sval">${a.id === qa.accountId ? icon('check') : ''}</span></button>`;
  };
  const gs = accountGroups(list);
  const grouped = gs.length > 1 || (gs[0] && gs[0].key !== '__none');
  const html = `<div class="card" style="margin:0 0 var(--sp-2);padding:var(--sp-2);max-height:40vh;overflow:auto" id="qaAcctList">${gs
    .map(
      (g) =>
        (grouped
          ? `<div class="small muted" style="display:flex;align-items:center;gap:6px;padding:8px 8px 4px;font-weight:700">${icon(g.key === '__none' ? 'folder' : 'bank')} ${esc(g.label)}</div>`
          : '') + g.accts.map(row).join('')
    )
    .join('')}</div>`;
  const existing = document.getElementById('qaAcctList');
  if (existing) { existing.remove(); return; }
  if (wrap) wrap.parentElement.insertAdjacentHTML('beforebegin', html);
}

// آیکن دکمهٔ حساب در کیبوردِ ثبت سریع: لوگوی بانک/صرافی، وگرنه آیکن نوع حساب
function qaAcctIcon(a) {
  if (!a) return icon('card');
  const v = acctVisual(a);
  return v.light ? v.html : `<span class="qa-ic-tile" style="background:${v.brand}">${v.html}</span>`;
}

export function qaChooseAccount(id) {
  qa.accountId = id;
  const a = accountById(id);
  const nm = document.getElementById('qaAcctName');
  const ic = document.getElementById('qaAcctIc');
  const cu = document.getElementById('qaCur');
  if (ic) ic.innerHTML = qaAcctIcon(a);
  if (nm && a) nm.textContent = acctLabel(a);
  if (cu && a) cu.textContent = curName(a.currency);
  if (a && isBigUnit(a.currency) && qa.amount.includes('.')) qa.amount = String(Math.round(Number(qa.amount) || 0) || '');
  qaPaintFnKey();
  qaPaint();
  const l = document.getElementById('qaAcctList');
  if (l) l.remove();
}

// رفتن به فرم کامل با حفظ چیزهایی که تا اینجا وارد شده
export function qaMore() {
  openTxForm(null, {
    full: true,
    prefill: { amount: Number(qa.amount) || '', type: qa.type, cat: qa.cat, sub: qa.sub, accountId: qa.accountId, note: qa.note, dateISO: qa.dateISO },
  });
}

export function qaSave() {
  if (qa.expr) qaEq();
  const amount = Number(qa.amount) || 0;
  if (amount <= 0) {
    toast(tr('مبلغ را وارد کن'));
    haptic(30);
    return;
  }
  const dateISO = qa.dateISO || todayISO();
  rememberAccount(qa.accountId);
  state.transactions.push({
    id: uid(),
    amount,
    accountId: qa.accountId,
    note: qa.note || '',
    dateISO,
    time: qa.time || nowHM(),
    type: qa.type,
    cat: qa.type === 'out' ? qa.cat : null,
    sub: qa.type === 'out' ? qa.sub || '' : '',
    tags: qa.type === 'out' && qa.cat === 'fun' ? (qa.tags || []).slice() : [],
    reflect: '',
    month: monthOfISO(dateISO),
    updatedAt: Date.now(),
    kind: '',
    lines: [],
    unitPrice: 0,
    qty: 0,
    unit: '',
  });
  if (qa.type === 'out' && qa.note) learnTitle(qa.note, qa.cat, qa.sub, amount, qa.cat === 'fun' ? qa.tags || [] : []);
  haptic(10);
  save();
  closeModal();
  render();
  toast((tr('ثبت شد') + ' ✓'));
  celebrate();
}

// ── برگشتِ پولِ یک خرید ───────────────────────────────────────────────────
// کالا نرسیده / سفارش لغو شده و فروشنده پول را پس داده. تراکنشِ خرید سرِ جایش
// می‌ماند و یک سندِ برگشت در همان روزی که پول در حساب نشسته اضافه می‌شود؛ از خرجِ
// ماه و از پاکت، فقط به اندازهٔ همان مبلغ کم می‌شود (نه بیشتر، نه همهٔ خرید).
const REFUND_REASONS = ['کالا نرسید', 'کالا معیوب بود', 'سفارش لغو شد', 'اشتباه ثبت شده بود'];
let refundingTxId = '';
let editingRefundId = '';

function txById(id) { return state.transactions.find((x) => x.id === id) || null; }
function acctRate(id) { const a = accountById(id); return rateOf(a ? a.currency : baseCur()) || 1; }
// مبلغِ یک سندِ برگشت به پولِ حسابِ خرید (تا با مبلغِ خودِ خرید مقایسه شود)
function inTxUnit(t, pRate) { return ((t.amount || 0) * acctRate(t.accountId)) / pRate; }

// روی چه تراکنشی می‌شود «پولش برگشت» زد؟ خرجِ واقعی — نه انتقال، قرض، کارمزد و طلب/بدهی
export function canRefund(t) {
  // قسطِ خریدِ قسطی هم برگشت‌پذیر است (پولش برگشته یا از خرید منصرف شده‌ای)؛
  // ردیف‌های طرحِ وام با پاکت قرض/امانت به همان دلیلِ همیشگی خرج حساب نمی‌شوند
  return !!(t && t.type === 'out' && !isTransfer(t) && !t.nobal && !t.debtId &&
    t.cat !== 'loan' && !isReversed(t));
}
// چقدر از این خرید هنوز برنگشته است (به پولِ حسابِ همان خرید)
export function refundRemaining(t) {
  if (!t) return 0;
  return Math.max(0, Math.round(((t.amount || 0) - refundedToman(t) / acctRate(t.accountId)) * 100) / 100);
}

export function openRefundForm(txId, refundId) {
  const t = txById(txId);
  if (!t) { toast(tr('این تراکنش پیدا نشد')); return; }
  if (!canRefund(t) && !refundId) { toast(tr('برای این تراکنش نمی‌شود برگشتِ پول ثبت کرد')); return; }
  refundingTxId = txId;
  editingRefundId = refundId || '';
  const prev = refundId ? txById(refundId) : null;
  const pRate = acctRate(t.accountId);
  const pa = accountById(t.accountId);
  const cur = curName(pa ? pa.currency : baseCur());
  const backBefore = Math.max(0, refundedToman(t) / pRate - (prev ? inTxUnit(prev, pRate) : 0));
  const remain = Math.max(0, Math.round(((t.amount || 0) - backBefore) * 100) / 100);
  const value = prev ? Math.round(inTxUnit(prev, pRate) * 100) / 100 : remain;
  const half = Math.round((remain / 2) * 100) / 100;
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${icon('refund')} ${prev ? tr('ویرایشِ برگشتِ پول') : tr('برگشتِ پول')}</h2>
    <div class="grid2" style="margin-bottom:12px">
      <div class="stat"><div class="lbl">${tr('خرید')}</div><div class="val red">${fmtShort(t.amount || 0)}</div><div class="small muted">${esc(t.note || (isInvoice(t) ? tr('tx.invoice') : tr('tx.expense')))} · ${fmtDate(t.dateISO)}</div></div>
      <div class="stat"><div class="lbl">${tr('برگشت‌خورده')}</div><div class="val ${remain > 0 ? '' : 'green'}">${fmtShort(Math.max(0, (t.amount || 0) - remain))}</div><div class="small muted">${remain > 0 ? (tr('مانده') + ' ' + fmtShort(remain)) : tr('کامل برگشت خورده')}</div></div>
    </div>
    <div class="field"><label>${tr('چقدر برگشت؟')} (${esc(cur)}) ${infoTip(tr('دقیقاً همان مبلغی که به حسابت برگشته؛ به همان اندازه از خرج و از پاکتِ این خرید کم می‌شود.'))}</label>
      <input class="input" id="rfAmount" type="number" step="any" inputmode="decimal" value="${value}" onfocus="this.select()" oninput="refundPreview()">
      <div class="chips" style="margin-top:8px">
        <button type="button" class="chip" onclick="setRfAmount('${remain}')">${tr('کلِّ مبلغ')} · ${esc(fmtShort(remain))}</button>
        <button type="button" class="chip" onclick="setRfAmount('${half}')">${tr('نصف')} · ${esc(fmtShort(remain / 2))}</button>
        <button type="button" class="chip" onclick="setRfAmount('')">${icon('edit')} ${tr('مبلغ دلخواه')}</button>
      </div>
      <div class="hint" id="rfHint" style="margin-top:8px"></div>
    </div>
    <div class="field"><label>${tr('به کدام حساب برگشت؟')} ${infoTip(tr('می‌تواند با حسابِ خرید فرق کند؛ پول هر جا نشسته همان‌جا ثبت می‌شود.'))}</label>
      ${apickHtml({ id: 'rfAcc', selected: prev ? prev.accountId : t.accountId, title: tr('به کدام حساب برگشت؟') })}</div>
    <div class="row" style="flex-wrap:nowrap">
      <div class="field col" style="min-width:0"><label>${tr('تاریخِ برگشت')}</label><input class="input" id="rfDate" type="date" value="${prev ? prev.dateISO : todayISO()}"></div>
      <div class="field" style="flex:0 0 34%"><label>${tr('ساعت (اختیاری)')}</label><input class="input" id="rfTime" type="time" dir="ltr" value="${prev ? prev.time || '' : ''}" placeholder="${tr('الان')}"></div>
    </div>
    <div class="field"><label>${tr('دلیل (اختیاری)')}</label>
      <div class="chips" style="margin-bottom:8px">${REFUND_REASONS.map((r) => `<button type="button" class="chip" onclick="setRfReason('${r}')">${tr(r)}</button>`).join('')}</div>
      <input class="input" id="rfNote" value="${prev ? esc(prev.note || '') : ''}" placeholder="${tr('مثلاً: کالا نرسید')}">
    </div>
    <button class="btn primary block" onclick="saveRefund()">${icon('check')} ${prev ? tr('ذخیره تغییرات') : tr('ثبتِ برگشت')}</button>
    <p class="small muted" style="margin-top:10px">${tr('تراکنشِ خرید سرِ جایش می‌ماند؛ یک ردیفِ «برگشت» هم در همان روزی که پول نشسته اضافه می‌شود. از خرج و پاکت فقط به اندازهٔ مبلغی که نوشتی کم می‌شود.')}</p>
  `);
  refundPreview();
}

export function setRfAmount(v) {
  const el = document.getElementById('rfAmount');
  if (!el) return;
  el.value = v === '' || v == null ? '' : String(v);
  if (v === '' || v == null) { try { el.focus(); } catch (e) {} }
  refundPreview();
}
export function setRfReason(r) {
  const el = document.getElementById('rfNote');
  if (!el) return;
  el.value = tr(r);
  try { el.focus(); } catch (e) {}
}

// «بعد از این برگشت چه می‌شود؟» — همان لحظه که مبلغ را می‌نویسی
export function refundPreview() {
  const el = document.getElementById('rfAmount');
  const box = document.getElementById('rfHint');
  const t = txById(refundingTxId);
  if (!el || !box || !t) return;
  const pRate = acctRate(t.accountId);
  const pa = accountById(t.accountId);
  const cur = curName(pa ? pa.currency : baseCur());
  const prev = editingRefundId ? txById(editingRefundId) : null;
  const backBefore = Math.max(0, refundedToman(t) / pRate - (prev ? inTxUnit(prev, pRate) : 0));
  const remain = Math.max(0, (t.amount || 0) - backBefore);
  const v = parseFloat(el.value) || 0;
  if (!v) { box.innerHTML = esc(tr('مبلغِ برگشت را بنویس؛ می‌تواند کمتر از کلِّ خرید باشد.')); return; }
  if (v > remain + 1e-6) {
    box.innerHTML = `<span style="color:var(--red)">${tr('از مبلغِ خرید بیشتر است؛ حداکثر')} <b>${esc(fmt(Math.round(remain * 100) / 100))}</b> ${esc(cur)}</span>`;
    return;
  }
  const c = catById(t.cat);
  const pocketTxt = isInvoice(t) ? tr('پاکتِ قلم‌های فاکتور') : (c ? c.label : tr('tx.expense'));
  const still = Math.max(0, Math.round((remain - v) * 100) / 100);
  box.innerHTML = still > 0
    ? tr('{v} برمی‌گردد و {s} از این خرید خرج می‌ماند؛ به همان اندازه از «{p}» کم می‌شود.', { v: esc(fmt(v)), s: esc(fmt(still)), p: esc(pocketTxt) })
    : tr('کلِّ این خرید برگشت می‌خورد و دیگر خرج حساب نمی‌شود؛ از «{p}» بیرون می‌رود.', { p: esc(pocketTxt) });
}

export function saveRefund() {
  const t = txById(refundingTxId);
  if (!t) { closeModal(); return; }
  const pRate = acctRate(t.accountId);
  const v = parseFloat((document.getElementById('rfAmount') || {}).value);
  if (!v || v <= 0) { toast(tr('مبلغ را درست وارد کن')); return; }
  const prev = editingRefundId ? txById(editingRefundId) : null;
  const backBefore = Math.max(0, refundedToman(t) / pRate - (prev ? inTxUnit(prev, pRate) : 0));
  const remain = Math.max(0, (t.amount || 0) - backBefore);
  if (v > remain + 1e-6) { toast(tr('مبلغِ برگشت از خودِ خرید بیشتر است')); return; }
  const accId = (document.getElementById('rfAcc') || {}).value || t.accountId;
  const dateISO = (document.getElementById('rfDate') || {}).value || todayISO();
  const time = String(((document.getElementById('rfTime') || {}).value || '')).slice(0, 5) || (prev && prev.time) || nowHM();
  const note = String(((document.getElementById('rfNote') || {}).value || '')).trim();
  const amount = Math.round(((v * pRate) / acctRate(accId)) * 100) / 100; // به پولِ حسابی که پول در آن نشسته
  if (prev) {
    Object.assign(prev, { amount, accountId: accId, dateISO, time, month: monthOfISO(dateISO), note, updatedAt: Date.now() });
  } else {
    state.transactions.push({
      id: uid(),
      refund: true,
      refundOf: t.id,
      type: 'in',
      cat: null,
      amount,
      accountId: accId,
      dateISO,
      time,
      month: monthOfISO(dateISO),
      note,
      updatedAt: Date.now(),
    });
  }
  rememberAccount(accId);
  save();
  closeModal();
  render();
  haptic(10);
  toast((prev ? tr('برگشت ویرایش شد') : tr('برگشت ثبت شد')) + ' ✓');
  returnAfterTx();
}

// پس دادنِ پولِ یک قلم: سندِ برگشت با refundLine به همان قلم بسته می‌شود، پس فقط
// همان قلم از خرج و پاکتِ خودش کم می‌شود (هم برای فاکتورِ عادی، هم برای قسط).
let lineRefundCtx = null;
let lineRefundPlan = '';
export function openLineRefund(txId, opts) {
  const t = txById(txId);
  if (!t || !isInvoice(t)) { toast(tr('این فاکتور اقلام ندارد')); return; }
  const rem = invoiceLineRemain(t);
  const opts2 = t.lines.map((l) => ({ l, left: rem.get(l.id) || 0 })).filter((x) => x.left > 0.005);
  if (!opts2.length) { toast(tr('همهٔ اقلامِ این فاکتور برگشت خورده‌اند')); return; }
  lineRefundCtx = { txId: t.id, lineId: opts2[0].l.id };
  lineRefundPlan = (opts && opts.planId) || '';
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${icon('refund')} ${tr('پس دادنِ یک قلم')}</h2>
    <div class="hint" style="margin-bottom:10px">${tr('فقط همان قلم از خرج و پاکتِ خودش کم می‌شود؛ بقیهٔ اقلام و بقیهٔ اقساط سرِ جایشان می‌مانند.')}</div>
    <div class="field"><label>${tr('کدام قلم برگشت؟')}</label>
      <select class="input" id="piLine" onchange="piLineChanged()">
        ${opts2.map((x) => `<option value="${x.l.id}">${esc(x.l.name || tr('قلم'))} · ${esc(fmtShort(x.left))}</option>`).join('')}
      </select></div>
    <div class="field"><label>${tr('چقدر برگشت؟')}</label>
      <input class="input" id="piAmount" type="number" step="any" inputmode="decimal" value="${Math.round(rem.get(opts2[0].l.id) * 100) / 100}">
      <div class="hint" id="piHint" style="margin-top:6px"></div></div>
    <div class="field"><label>${tr('به کدام حساب برگشت؟')}</label>
      ${apickHtml({ id: 'piAcc', selected: t.accountId, compact: true, title: tr('به کدام حساب برگشت؟') })}</div>
    <div class="row" style="flex-wrap:nowrap">
      <div class="field col" style="min-width:0"><label>${tr('تاریخِ برگشت')}</label><input class="input" id="piDate" type="date" value="${todayISO()}"></div>
      <div class="field" style="flex:0 0 34%"><label>${tr('ساعت (اختیاری)')}</label><input class="input" id="piTime" type="time" dir="ltr" value="" placeholder="${tr('الان')}"></div>
    </div>
    <button class="btn primary block" onclick="saveLineRefund()">${icon('check')} ${tr('ثبتِ برگشتِ همین قلم')}</button>
  `);
  piLineChanged();
}
export function piLineChanged() {
  const ctx = lineRefundCtx;
  const t = ctx && txById(ctx.txId);
  const sel = document.getElementById('piLine');
  if (!ctx || !t || !sel) return;
  ctx.lineId = sel.value;
  const left = invoiceLineRemain(t).get(ctx.lineId) || 0;
  const amt = document.getElementById('piAmount');
  if (amt) amt.value = String(Math.round(left * 100) / 100);
  const h = document.getElementById('piHint');
  if (h) h.textContent = tr('حداکثر {v} از این قلم مانده است.', { v: fmt(left) });
}
export function saveLineRefund() {
  const ctx = lineRefundCtx;
  const t = ctx && txById(ctx.txId);
  if (!ctx || !t) { closeModal(); return; }
  const left = invoiceLineRemain(t).get(ctx.lineId) || 0;
  const amt = parseFloat((document.getElementById('piAmount') || {}).value);
  if (!(amt > 0)) { toast(tr('مبلغِ برگشت را بنویس')); return; }
  if (amt > left + 1e-6) { toast(tr('از ماندهٔ همین قلم بیشتر است')); return; }
  const accId = (document.getElementById('piAcc') || {}).value || t.accountId;
  const dateISO = (document.getElementById('piDate') || {}).value || todayISO();
  const time = String(((document.getElementById('piTime') || {}).value || '')).slice(0, 5) || nowHM();
  const line = (t.lines || []).find((l) => l.id === ctx.lineId);
  const pRate = acctRate(t.accountId);
  const aRate = acctRate(accId);
  state.transactions.push({
    id: uid(),
    refund: true,
    refundOf: t.id,
    refundLine: ctx.lineId,
    type: 'in',
    cat: null,
    amount: Math.round(((amt * pRate) / aRate) * 100) / 100,
    accountId: accId,
    dateISO,
    time,
    month: monthOfISO(dateISO),
    note: tr('پس دادنِ {n}', { n: (line && line.name) || tr('قلم') }),
    updatedAt: Date.now(),
  });
  rememberAccount(accId);
  save();
  closeModal();
  render();
  haptic(10);
  toast(tr('برگشتِ همین قلم ثبت شد') + ' ✓');
  const back = lineRefundPlan;
  lineRefundPlan = '';
  if (back) {
    const p = state.installments.find((x) => x.id === back);
    if (p) { p.updatedAt = Date.now(); save(); }
    import('./installments.js').then((m) => m.openPlanDetail(back));
  }
}

// زدن روی ردیفِ برگشت: چه خریدی، چقدر، و لغو/ویرایش
export function openRefundDetail(tx) {
  const orig = txById(tx.refundOf);
  const a = accountById(tx.accountId);
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${icon('refund')} ${tr('برگشتِ پول')}</h2>
    <div class="item" style="background:var(--bg2);border-radius:14px;margin-bottom:12px">
      <div class="ic" style="background:var(--green-soft);color:var(--green)">${icon('refund')}</div>
      <div class="mid">
        <div class="t1">${fmt(tx.amount || 0)} ${esc(curName(a ? a.currency : baseCur()))}</div>
        <div class="t2">${fmtDate(tx.dateISO)}${tx.time ? ' · ' + toFa(tx.time) : ''}${a ? ' · ' + esc(a.name) : ''}${tx.note ? ' · ' + esc(tx.note) : ''}</div>
      </div>
    </div>
    ${orig ? `<div class="hint" style="margin-bottom:12px">${tr('به خریدِ «{n}» در {d} وصل است؛ به همان اندازه از خرج و پاکتش کم شده.', { n: esc(orig.note || tr('tx.expense')), d: esc(fmtDate(orig.dateISO)) })}</div>` : ''}
    <div class="row" style="margin-bottom:8px">
      ${orig ? `<button class="btn sm" style="flex:1" onclick="openTxForm(findTx('${orig.id}'))">${tr('دیدنِ خرید')}</button>` : ''}
      ${orig ? `<button class="btn sm" style="flex:1" onclick="openRefundForm('${orig.id}','${tx.id}')">${icon('edit')} ${tr('ویرایش')}</button>` : ''}
    </div>
    <button class="btn danger block" onclick="cancelRefund('${tx.id}')">${tr('لغوِ این برگشت')}</button>
    <p class="small muted" style="margin-top:10px">${tr('با لغو، پول از حساب کم می‌شود و خرید دوباره مثلِ قبل خرج حساب می‌شود.')}</p>
  `);
}

export function cancelRefund(id) {
  const tx = txById(id);
  if (!tx || !tx.refund) return;
  askConfirm(tr('این برگشت لغو شود؟ خرید دوباره کامل خرج حساب می‌شود.'), () => {
    state.transactions = state.transactions.filter((x) => x.id !== id);
    save();
    render();
    closeModal();
    toast(tr('برگشت لغو شد'));
  });
}

function pairTransactions(idOrPair) {
  const t = state.transactions.find((x) => x.id === idOrPair || x.pair === idOrPair);
  if (!t) return [];
  const group = t.pair ? state.transactions.filter((x) => x.pair === t.pair) : [t];
  // سندِ برگشتِ پول به خریدِ اصلی وصل است؛ با حذفِ خرید، برگشت‌هایش هم بی‌معنی می‌شوند
  const ids = new Set(group.map((x) => x.id));
  for (const x of state.transactions) {
    if (x.refund && ids.has(x.refundOf) && !ids.has(x.id)) { group.push(x); ids.add(x.id); }
  }
  return group;
}

export function delTx(id) {
  const group = pairTransactions(id);
  const hasRefund = group.some((x) => x.refund);
  const isRefundRow = group.length === 1 && group[0].refund;
  const isPair = group.length > 1 && !hasRefund;
  const inv = group.length === 1 && isInvoice(group[0]);
  askConfirm(
    isRefundRow ? tr('این برگشتِ پول حذف شود؟ خرید دوباره کامل خرج حساب می‌شود.')
    : hasRefund ? tr('این تراکنش با برگشتِ پولش حذف شود؟')
    : isPair ? tr('این انتقال (هر دو طرف) حذف شود؟')
    : inv ? tr('این فاکتور و همه اقلامش حذف شود؟')
    : tr('این تراکنش حذف شود؟'),
    () => {
    const ids = new Set(group.map((x) => x.id));
    // اگر تراکنش قسط بود، ردیفش هم به حالت پرداخت‌نشده برگردد
    for (const g of group) {
      if (g.planId && g.planRowId && state.installments) {
        const p = state.installments.find((x) => x.id === g.planId);
        const r = p && (p.rows || []).find((x) => x.id === g.planRowId);
        if (r) { r.paidISO = null; r.txId = null; p.updatedAt = Date.now(); }
      }
    }
    state.transactions = state.transactions.filter((t) => !ids.has(t.id));
    save();
    render();
    returnAfterTx();
    toast(tr('حذف شد'));
  });
}

export function openAccountForm(a, presetBank) {
  editingAcctId = a ? a.id : null;
  const isEdit = !!a;
  acctScope = a && a.scope === 'shared' ? 'shared' : 'private';
  acctShowBal = !!(a && a.showBalance);
  if (!a && presetBank) a = { bank: presetBank, name: '', type: ACCT_TYPES[0], currency: baseCur(), initial: '' , __preset: true };
  if (a && a.__preset) { editingAcctId = null; }
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${isEdit && !a.__preset ? tr('ویرایش حساب') : tr('حساب جدید')}</h2>
    <div class="field"><label>${tr('بانک / صرافی / مؤسسه')}</label>
      <input class="input" id="aBank" list="bankList" placeholder="${tr('مثلاً بانک ملت، نوبیتکس، نقد')}" value="${a ? esc(a.bank || '') : ''}" autocomplete="off" oninput="this.dataset.auto='';acctCardPreview()">
      <datalist id="bankList">${[...new Set([...state.accounts.map((x) => x.bank).filter(Boolean), ...allBanks().map((b) => b.name), ...allExchanges(), ...KNOWN_BANKS])]
        .map((b) => `<option value="${esc(b)}"></option>`)
        .join('')}</datalist>
      <div class="small muted" style="margin-top:6px">${tr('حساب‌های یک مؤسسه در صفحهٔ حساب‌ها یک‌کاسه نشان داده می‌شوند.')}</div>
    </div>
    <div class="field"><label>${tr('نام حساب / کارت')}</label>
      <input class="input" id="aName" placeholder="${tr('مثلاً کارت حقوق، حساب پس‌انداز')}" value="${a ? esc(a.name) : ''}" oninput="acctCardPreview()">
    </div>
    <div class="field"><label>${tr('نوع')}</label>
      <select class="input" id="aType" onchange="acctCardPreview()">
        ${ACCT_TYPES.map((t) => `<option value="${t}" ${a && a.type === t ? 'selected' : ''}>${tr(t)}</option>`).join('')}
      </select>
    </div>
    <div class="field"><label>${tr('واحد پول')}</label>
      <select class="input" id="aCur" onchange="toggleCustomCurrency('a')">
        ${currencyOptions(a ? a.currency : baseCur())}
      </select>
    </div>
    <div class="field" id="aCurCustomWrap" style="display:none"><label>${tr('نام واحد پول جدید')}</label>
      <input class="input" id="aCurCustom" placeholder="${tr('مثلاً روبل، ین، بیت‌کوین')}">
      <div class="small muted" style="margin-top:6px">${tr('این واحد به لیست اضافه می‌شود و دفعه بعد در گزینه‌ها هست.')}</div>
    </div>
    <div class="field"><label>${tr('شماره کارت (اختیاری)')} ${infoTip(tr('فقط برای تشخیص بانک و پیش‌نمایش کارت. شمارهٔ کامل ذخیره نمی‌شود؛ فقط ۴ رقم آخر و نام بانک می‌ماند.'))}</label>
      <input class="input" id="aCard" inputmode="numeric" dir="ltr" autocomplete="off" maxlength="19" placeholder="${a && a.last4 ? '•••• •••• •••• ' + esc(a.last4) : '6037 9900 0000 0000'}" oninput="acctCardInput(this)">
      <div class="row" style="gap:8px;margin-top:8px">
        <button type="button" class="chip" onclick="startCardCapture('cam')">${icon('camera')} ${tr('اسکن از عکس')}</button>
        <button type="button" class="chip" onclick="startCardCapture('gal')">${icon('image')} ${tr('از گالری')}</button>
      </div>
      <div class="small" id="aCardHint" style="margin-top:6px;min-height:1em"></div>
      <div id="aCardPreview" style="margin-top:8px">${a && (a.last4 || a.type === 'کارت بانکی') ? cardHtml({ last4: a.last4, name: a.name, bank: a.bank, bankId: a.bankId }) : ''}</div>
    </div>
    <div class="field"><label>${tr('این حساب')}</label>
      <div class="seg" id="aScopeSeg">
        <button class="${acctScope === 'private' ? 'on' : ''}" data-s="private" onclick="acctScopeChanged(this)">${tr('شخصی')}</button>
        <button class="${acctScope === 'shared' ? 'on' : ''}" data-s="shared" onclick="acctScopeChanged(this)">${tr('اشتراکی با خانواده')}</button>
      </div>
      <div class="small muted" style="margin-top:6px" id="aScopeHint">${acctScope === 'shared' ? tr('بقیهٔ اعضای خانواده این حساب را می‌بینند و می‌توانند ازش خرج ثبت کنند.') : tr('این حساب فقط مالِ توست؛ بقیهٔ خانواده آن را نمی‌بینند.')}</div>
      ${isEdit && !a.__preset ? `<button type="button" class="btn sm ghost block" style="margin-top:8px" onclick="acctScopePreview()">${icon('info')} ${tr('پیش‌نمایشِ اثرِ این تغییر')}</button>` : ''}
    </div>
    ${hasFamily() ? `<div class="field"><label>${tr('این حساب مالِ کیست؟')}</label>
      <select class="input" id="aOwner" onchange="acctOwnerHint()">
        <option value="">${tr('نامشخص')}</option>
        ${members().map((m) => `<option value="${m.id}" ${a && a.ownerId === m.id ? 'selected' : ''}>${esc(m.name)}${m.id === myMemberId() ? ' · ' + tr('من') : ''}</option>`).join('')}
      </select>
      <div class="small muted" style="margin-top:6px" id="aOwnerHint"></div>
    </div>` : ''}
    <div class="field" id="aBalWrap" style="${acctScope === 'shared' ? '' : 'display:none'}">
      <label class="srow" style="cursor:pointer">
        <span class="smid"><span class="st1">${tr('موجودی برای بقیه')}</span><span class="st2">${tr('اگر خاموش باشد، بقیه فقط خرج‌های این حساب را می‌بینند، نه موجودی‌اش را.')}</span></span>
        <span class="switch ${acctShowBal ? 'on' : ''}" onclick="event.preventDefault();acctShowBalToggle(this)"></span>
      </label>
    </div>
    <div class="field"><label>${tr('موجودی اولیه')}</label>
      <input class="input" id="aInit" type="number" step="any" inputmode="decimal" placeholder="${toFa(0)}" value="${a ? a.initial : ''}">
    </div>
    <button class="btn primary block" onclick="saveAccount()">${isEdit && !a.__preset ? tr('ذخیره') : tr('افزودن حساب')}</button>
    ${isEdit && !a.__preset ? `<div class="row" style="margin-top:8px;gap:8px">
      <button class="btn block" style="flex:1;margin:0" onclick="archiveAccount('${a.id}')">${icon(a.archived ? 'refresh' : 'archive')} ${a.archived ? tr('بازگرداندن از بایگانی') : tr('بایگانی')}</button>
      <button class="btn danger block" style="flex:1;margin:0" onclick="delAccount('${a.id}')">${tr('حذف این حساب')}</button>
    </div>` : ''}
  `);
}

export function acctScopeChanged(btn) {
  acctScope = btn && btn.dataset.s === 'shared' ? 'shared' : 'private';
  document.querySelectorAll('#aScopeSeg button').forEach((b) => b.classList.toggle('on', b === btn));
  const w = document.getElementById('aBalWrap');
  if (w) w.style.display = acctScope === 'shared' ? '' : 'none';
  const h = document.getElementById('aScopeHint');
  if (h) h.textContent = acctScope === 'shared'
    ? tr('بقیهٔ اعضای خانواده این حساب را می‌بینند و می‌توانند ازش خرج ثبت کنند.')
    : tr('این حساب فقط مالِ توست؛ بقیهٔ خانواده آن را نمی‌بینند.');
}

export function acctShowBalToggle(el) {
  acctShowBal = !acctShowBal;
  if (el) el.classList.toggle('on', acctShowBal);
}

// پیش‌نمایشِ اثرِ تغییرِ دامنهٔ حساب (چه اتفاقی برای حساب، تاریخچه، دسترسی،
// موجودی و گزارش‌ها می‌افتد) — قبل از هر تغییری نشان داده می‌شود.
export function acctScopePreview() {
  if (!editingAcctId) return;
  const cur = accountById(editingAcctId);
  if (!cur) return;
  const from = cur.scope === 'shared' ? 'shared' : 'private';
  const to = acctScope === 'shared' ? 'shared' : 'private';
  if (from === to) {
    toast(tr('تغییری در دامنهٔ حساب نیست'));
    return;
  }
  import('./family.js').then((m) => m.accountSharePreview(editingAcctId, to));
}

// داده‌های فرمِ حساب (بدون ذخیره) — برای ذخیرهٔ معوق هم استفاده می‌شود
function collectAccountForm() {
  const name = document.getElementById('aName').value.trim();
  const currency = readCurrencyChoice('a');
  const data = {
    name,
    bank: (document.getElementById('aBank').value || '').trim(),
    type: document.getElementById('aType').value,
    currency,
    initial: parseFloat(document.getElementById('aInit').value) || 0,
    scope: acctScope === 'shared' ? 'shared' : 'private',
    showBalance: acctScope === 'shared' ? acctShowBal : false,
    ownerId: (document.getElementById('aOwner') || {}).value || '',
    updatedAt: Date.now(),
  };
  // شمارهٔ کامل ذخیره نمی‌شود: فقط ۴ رقم آخر + شناسهٔ بانک
  const cd = cardDigits(document.getElementById('aCard').value);
  if (cd) {
    data.last4 = cd.slice(-4);
    const b = bankByBin(cd) || bankByName(data.bank);
    data.bankId = b ? b.id : '';
  } else if (!editingAcctId) {
    data.last4 = '';
    const b = bankByName(data.bank);
    data.bankId = b ? b.id : '';
  } else {
    const b = bankByName(data.bank);
    if (b) data.bankId = b.id;
  }
  return data;
}

// اعمالِ ذخیرهٔ معوقِ حساب (بعد از تأییدِ پیش‌نمایشِ اثر)
export function applyPendingAccountSave() {
  if (!pendingAcctSave || !editingAcctId) return false;
  const a = accountById(editingAcctId);
  if (!a) return false;
  Object.assign(a, pendingAcctSave);
  pendingAcctSave = null;
  save();
  closeModal();
  render();
  return true;
}

// بایگانی: حساب از فهرست‌ها و انتخاب‌گرها کنار می‌رود، اما تراکنش‌ها و گزارش‌های گذشته دست‌نخورده می‌مانند
export function archiveAccount(id, force) {
  const a = accountById(id);
  if (!a) return;
  if (a.archived) {
    a.archived = false;
    a.updatedAt = Date.now();
    save();
    closeModal();
    render();
    toast(tr('حساب برگشت'));
    return;
  }
  const bal = accountCurrent(a);
  if (Math.abs(bal) > 1e-9 && !force) {
    openModal(`
      <div style="text-align:center;padding:10px 4px">
        <span class="ib lg" style="margin-bottom:12px;color:var(--orange)">${icon('archive')}</span>
        <p style="font-size:15px;margin:0 0 6px">${tr('این حساب هنوز {m} مانده دارد.', { m: fmt(bal) + ' ' + esc(curName(a.currency)) })}</p>
        <p class="small muted" style="margin:0 0 18px">${tr('حساب بایگانی‌شده در جمع ثروت حساب نمی‌شود. بهتر است اول مانده را به حساب دیگری منتقل کنی.')}</p>
        <div class="row">
          <button class="btn" style="flex:1" onclick="openAccountForm(findAccount('${id}'))">${tr('انصراف')}</button>
          <button class="btn primary" style="flex:1" onclick="archiveAccount('${id}',1)">${tr('با همین مانده بایگانی شود')}</button>
        </div>
      </div>`);
    return;
  }
  a.archived = true;
  a.updatedAt = Date.now();
  save();
  closeModal();
  render();
  toast(tr('بایگانی شد'));
}

// تغییر نام مؤسسه برای همهٔ حساب‌های یک گروه (اگر با گروه دیگری هم‌نام شود، ادغام می‌شوند)
export function openRenameInstitution(key) {
  const accts = state.accounts.filter((a) => institutionOf(a) === key);
  if (!accts.length) return;
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${tr('نام مؤسسه')}</h2>
    <div class="field">
      <input class="input" id="riName" list="bankList" value="${esc(key)}" autocomplete="off">
      <datalist id="bankList">${[...new Set([...state.accounts.map((x) => x.bank).filter(Boolean), ...allBanks().map((b) => b.name), ...allExchanges(), ...KNOWN_BANKS])]
        .map((b) => `<option value="${esc(b)}"></option>`)
        .join('')}</datalist>
      <div class="small muted" style="margin-top:6px">${tr('روی {n} حساب این گروه اعمال می‌شود.', { n: toFa(accts.length) })}</div>
    </div>
    <button class="btn primary block" onclick="saveRenameInstitution('${esc(key).replace(/'/g, '&#39;')}')">${tr('ذخیره')}</button>
  `);
  const inp = document.getElementById('riName');
  if (inp) { inp.focus(); try { inp.select(); } catch (e) {} }
}
export function saveRenameInstitution(key) {
  const name = ((document.getElementById('riName') || {}).value || '').trim();
  if (!name) { toast(tr('نام مؤسسه را بنویس')); return; }
  if (name === key) { closeModal(); return; }
  const now = Date.now();
  for (const a of state.accounts) {
    if (institutionOf(a) !== key) continue;
    a.bank = name;
    if (!a.last4) { const b = bankByName(name); a.bankId = b ? b.id : ''; }
    a.updatedAt = now;
  }
  save();
  closeModal();
  render();
  toast(tr('ذخیره شد'));
}

// شماره کارت: گروه‌بندی ۴تایی، تشخیص بانک از BIN، بررسی لون، پیش‌نمایش زنده
export function acctCardInput(inp) {
  const d = cardDigits(inp.value);
  inp.value = d.replace(/(.{4})(?=.)/g, '$1 ');
  const bankIn = document.getElementById('aBank');
  const b = bankByBin(d);
  if (b && bankIn && (!bankIn.value.trim() || bankIn.dataset.auto === '1')) { bankIn.value = b.name; bankIn.dataset.auto = '1'; }
  const hint = document.getElementById('aCardHint');
  if (hint) {
    if (d.length === 16 && !luhnOk(d)) { hint.textContent = tr('این شماره معتبر به نظر نمی‌رسد؛ یک رقمش را چک کن.'); hint.style.color = 'var(--red)'; }
    else if (d.length >= 6 && !b) { hint.textContent = tr('بانک این شماره را نمی‌شناسم؛ نام بانک را خودت بنویس.'); hint.style.color = 'var(--muted)'; }
    else if (d.length === 16) { hint.textContent = '✓ ' + (b ? b.name : ''); hint.style.color = 'var(--green)'; }
    else hint.textContent = '';
  }
  acctCardPreview();
}
export function acctCardPreview() {
  const pv = document.getElementById('aCardPreview');
  if (!pv) return;
  const d = cardDigits((document.getElementById('aCard') || {}).value);
  const name = (document.getElementById('aName') || {}).value || '';
  const bank = (document.getElementById('aBank') || {}).value || '';
  const type = (document.getElementById('aType') || {}).value;
  const prevLast4 = (document.getElementById('aCard') || {}).placeholder.match(/\d{4}$/);
  if (!d && type !== 'کارت بانکی' && !prevLast4) { pv.innerHTML = ''; return; }
  pv.innerHTML = cardHtml(d ? { number: d, name, bank } : { last4: prevLast4 ? prevLast4[0] : '', name, bank });
}
// ── اسکنِ کارتِ بانکی → حسابِ تازه ──────────────────────────────────────
// بدون هوش مصنوعی هم کار می‌کند: عکس اول با متن‌یابِ خودِ گوشی (آفلاین) خوانده
// می‌شود، و اگر مرورگر آن را نداشت کاربر ۱۶ رقم را می‌نویسد؛ بانک از ۶ رقمِ اول
// (BIN) و اعتبارِ شماره با الگوریتمِ لون بررسی می‌شود. هوش مصنوعی فقط وقتی کلید باشد.
function cardReaderNote() {
  if (textDetectorOk()) return tr('عکسِ کارت روی خودِ گوشی خوانده می‌شود.');
  if (hasGeminiKey()) return tr('عکسِ کارت با کلیدِ هوش مصنوعی خوانده می‌شود.');
  return tr('برای خواندنِ خودکارِ عکس، در تنظیمات کلید بگذار؛ یا ۱۶ رقم را بنویس تا بانک و ۴ رقمِ آخر خودکار پر شود.');
}

export function openCardScan(msg, prefill) {
  const d0 = cardDigits(prefill || '');
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${tr('کارت بانکی')}</h2>
    <p class="small muted" style="margin:-2px 0 12px">${tr('عکسِ کارت را بگیر یا شمارهٔ ۱۶ رقمی را بنویس؛ بانک و ۴ رقمِ آخر خودکار پر می‌شود.')}</p>
    <div class="row" style="gap:8px;margin-bottom:12px">
      <button type="button" class="btn block" style="flex:1" onclick="startCardCapture('cam')">${icon('camera')} ${tr('عکس از کارت')}</button>
      <button type="button" class="btn block" style="flex:1" onclick="startCardCapture('gal')">${icon('image')} ${tr('از گالری')}</button>
    </div>
    <div class="field"><label>${tr('شمارهٔ کارت')}</label>
      <input class="input" id="cardKp" inputmode="numeric" dir="ltr" autocomplete="off" maxlength="19" placeholder="6037 9900 0000 0000" value="${d0.replace(/(.{4})(?=.)/g, '$1 ')}" oninput="cardKpInput(this)">
      <div class="small" id="cardKpHint" style="margin-top:6px;min-height:1em;color:var(--muted)">${esc(msg || '')}</div>
      <div id="cardKpPreview" style="margin-top:8px"></div>
    </div>
    <button class="btn primary block" onclick="addAccountFromCard()">${icon('plus')} ${tr('افزودن حساب')}</button>
    <div class="small muted" style="margin-top:10px">${cardReaderNote()}</div>
  `);
  cardKpInput(document.getElementById('cardKp'), true);
}

// ورودیِ پنهانِ عکسِ کارت در index.html است تا از هر شیتی کار کند
export function startCardCapture(kind) {
  const inp = document.getElementById(kind === 'gal' ? 'cardScanGal' : 'cardScanCam');
  if (!inp) { toast(tr('دوربین در دسترس نیست')); return; }
  haptic(6);
  inp.click();
}

function accountFormOpen() {
  const ov = document.getElementById('overlay');
  return !!document.getElementById('aCard') && !!ov && ov.classList.contains('show');
}

export async function onCardPhoto(inp) {
  const file = inp && inp.files && inp.files[0];
  if (inp) inp.value = '';
  if (!file) return;
  toast(tr('در حال خواندن کارت…'));
  let res = null;
  try {
    res = await readCardImage(file);
  } catch (e) {
    const msg = (e && e.code === 'NO_CARD_READER')
      ? tr('شماره از عکس خوانده نشد؛ ۱۶ رقم را بنویس')
      : ((e && e.message) || tr('شماره از عکس خوانده نشد'));
    // داخلِ فرمِ حساب فقط پیام می‌دهیم؛ شیتِ کارت را روی فرم باز نمی‌کنیم
    if (accountFormOpen()) { toast(msg); return; }
    openCardScan(msg, (document.getElementById('cardKp') || {}).value);
    return;
  }
  applyCardDigits(res.digits, { source: res.source, bank: res.bank, ok: res.ok });
}

function fillCardField(inp, digits) {
  const d = cardDigits(digits);
  inp.value = d.replace(/(.{4})(?=.)/g, '$1 ');
  inp.dataset.auto = '1';
  acctCardInput(inp);
  const ty = document.getElementById('aType');
  if (ty && d.length === 16) ty.value = ACCT_TYPES[0];
  const nm = document.getElementById('aName');
  const bankIn = document.getElementById('aBank');
  if (nm && !nm.value.trim() && bankIn && bankIn.value.trim()) {
    nm.value = tr('کارت') + ' ' + bankIn.value.trim().replace(/^(بانک|مؤسسه)\s+/, '');
    nm.dispatchEvent(new Event('input'));
  }
  acctCardPreview();
}

// شمارهٔ خوانده‌شده را یا در فرمِ بازِ حساب می‌گذارد یا فرمِ حسابِ تازه می‌سازد
export function applyCardDigits(digits, info) {
  const d = cardDigits(digits);
  if (!d) { toast(tr('شماره‌ای پیدا نشد')); return; }
  const ok = d.length === 16 && luhnOk(d);
  const msg = !ok
    ? tr('شماره پیدا شد ولی معتبر نیست؛ رقم‌ها را چک کن')
    : info && info.source === 'ai'
      ? tr('شماره از عکس خوانده شد — چک کن و ذخیره کن')
      : info && info.source === 'device'
        ? tr('شمارهٔ کارت خوانده شد — چک کن و ذخیره کن')
        : tr('فرمِ حساب پر شد — نام و موجودی را چک کن و ذخیره کن');
  if (accountFormOpen()) {
    fillCardField(document.getElementById('aCard'), d);
    toast(msg);
    return;
  }
  const b = bankByBin(d);
  openAccountForm(null, (info && info.bank) || (b ? b.name : ''));
  const inp = document.getElementById('aCard');
  if (inp) fillCardField(inp, d);
  const hint = document.getElementById('aCardHint');
  if (hint && !ok) { hint.textContent = msg; hint.style.color = 'var(--red)'; }
  toast(msg);
}

export function cardKpInput(inp, keepMsg) {
  if (!inp) return;
  const d = cardDigits(inp.value);
  inp.value = d.replace(/(.{4})(?=.)/g, '$1 ');
  const hint = document.getElementById('cardKpHint');
  const b = bankByBin(d);
  if (hint && !keepMsg) {
    if (d.length === 16 && !luhnOk(d)) { hint.textContent = tr('این شماره معتبر به نظر نمی‌رسد؛ یک رقمش را چک کن.'); hint.style.color = 'var(--red)'; }
    else if (d.length === 16) { hint.textContent = '✓ ' + (b ? b.name : tr('بانک را نمی‌شناسم؛ در فرمِ بعدی خودت بنویس')); hint.style.color = 'var(--green)'; }
    else if (d.length >= 6 && !b) { hint.textContent = tr('بانک این شماره را نمی‌شناسم؛ نام بانک را خودت بنویس.'); hint.style.color = 'var(--muted)'; }
    else if (d.length >= 6) { hint.textContent = b.name; hint.style.color = 'var(--muted)'; }
    else hint.textContent = '';
  }
  const pv = document.getElementById('cardKpPreview');
  if (pv) pv.innerHTML = d ? cardHtml({ number: d }) : '';
}

export function addAccountFromCard() {
  const d = cardDigits(((document.getElementById('cardKp') || {}).value) || '');
  if (d.length !== 16) { toast(tr('۱۶ رقمِ شمارهٔ کارت را بنویس')); haptic(30); return; }
  if (!luhnOk(d)) { toast(tr('این شماره معتبر به نظر نمی‌رسد؛ یک رقمش را چک کن.')); haptic(30); return; }
  applyCardDigits(d, { source: 'typed' });
}

export function saveAccount() {
  const name = document.getElementById('aName').value.trim();
  if (!name) {
    toast(tr('نام حساب را بنویس'));
    return;
  }
  // تغییرِ دامنهٔ حساب ⇒ اول پیش‌نمایشِ اثر (حساب/تاریخچه/دسترسی/موجودی/گزارش)
  if (editingAcctId) {
    const cur = accountById(editingAcctId);
    const from = cur && cur.scope === 'shared' ? 'shared' : 'private';
    const to = acctScope === 'shared' ? 'shared' : 'private';
    if (from !== to) {
      pendingAcctSave = collectAccountForm();
      import('./family.js').then((m) => m.accountSharePreview(editingAcctId, to));
      return;
    }
  }
  const currency = readCurrencyChoice('a');
  if (!currency) {
    toast(tr('نام واحد پول را بنویس'));
    return;
  }
  const data = collectAccountForm();
  // شمارهٔ کامل ذخیره نمی‌شود: فقط ۴ رقم آخر + شناسهٔ بانک
  const cd = cardDigits(document.getElementById('aCard').value);
  if (cd) {
    data.last4 = cd.slice(-4);
    const b = bankByBin(cd) || bankByName(data.bank);
    data.bankId = b ? b.id : '';
  } else if (!editingAcctId) {
    data.last4 = '';
    const b = bankByName(data.bank);
    data.bankId = b ? b.id : '';
  } else {
    const b = bankByName(data.bank);
    if (b) data.bankId = b.id;
  }
  if (editingAcctId) {
    Object.assign(accountById(editingAcctId), data);
  } else {
    state.accounts.push(Object.assign({ id: uid() }, data));
  }
  save();
  closeModal();
  render();
}

export function openAccountLedger(id) {
  const a = accountById(id);
  if (!a) return;
  rememberAccount(id);
  const bal = accountCurrent(a);
  const txs = sortTxs(displayTxs(state.transactions.filter((t) => t.accountId === id)));
  const after = runningBalanceByTxId();
  const rows =
    txs.length === 0
      ? `<div class="empty" style="padding:22px 8px"><span class="ib lg muted">${icon('list')}</span>${tr('گردشی برای این حساب ثبت نشده.')}</div>`
      : txs
          .map((t) => {
            const transfer = isTransfer(t);
            const inv = isInvoice(t);
            const cat = t.type === 'out' && !inv ? catById(t.cat) : null;
            const title = t.note
              ? esc(t.note)
              : transfer
                ? tr('انتقال بین حساب‌ها')
                : inv
                  ? tr('فاکتور')
                  : t.type === 'in'
                    ? tr('درآمد')
                    : cat
                      ? cat.label
                      : tr('خرج');
            const sign = t.type === 'in' || t.type === 'transferIn' ? '+' : '−';
            const amtClass = transfer ? 'transfer' : t.type;
            const bal = after[t.id];
            const balTxt = bal == null ? '' : `<div class="bal">${tr('مانده')} ${fmt(bal)}</div>`;
            return `<div class="item" onclick="openTxForm(findTx('${t.id}'))">
              <div class="mid">
                <div class="t1">${title}${inv ? (' <span class="badge">' + tr('فاکتور') + '</span>') : ''}</div>
                <div class="t2">${fmtDate(t.dateISO)}${t.time ? ' · ' + toFa(t.time) : ''}${transfer ? (' · ' + tr('انتقال')) : inv ? ' · ' + (t.lines || []).length + (' ' + tr('قلم')) : cat ? ' · ' + cat.label : ''}</div>
              </div>
              <div class="amt-col">
                <div class="amt ${amtClass}">${sign}${fmt(t.amount)}</div>
                ${balTxt}
              </div>
            </div>`;
          })
          .join('');
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${esc(a.name)}</h2>
    <div class="stat" style="background:var(--bg2);margin-bottom:12px">
      <div class="lbl">${tr('موجودی')}</div>
      <div class="val ${bal >= 0 ? 'green' : 'red'}">${fmt(bal)} ${esc(curName(a.currency))}</div>
      <div class="sub">${esc(a.type)}${a.last4 ? ' · •••• ' + a.last4 : ''}</div>
    </div>
    <div class="row" style="margin-bottom:12px">
      <button class="btn sm primary" style="flex:1" onclick="closeModal();openTxForm()">+ ${tr('تراکنش')}</button>
      <button class="btn sm" style="flex:1" onclick="openAccountForm(findAccount('${a.id}'))">${icon('edit')} ${tr('ویرایش حساب')}</button>
    </div>
    <div style="max-height:48vh;overflow:auto">${rows}</div>
  `);
}

export function openPocketLedger(catId, mk) {
  const c = catById(catId);
  if (!c) return;
  mk = mk || curMonthKey();
  const spent = catSpent(mk, catId);
  const ceil = catCeiling(mk, catId);
  const carried = catCarried(mk, catId);
  const over = c.target === 0 ? spent > 0 : ceil > 0 && spent > ceil;
  const left = Math.max(0, ceil - spent);
  const items = pocketItems(mk, catId);
  const rows =
    items.length === 0
      ? `<div class="empty" style="padding:22px 8px"><span class="em">${c.emoji}</span>${tr(c.loan ? 'گردشی در این پاکت برای {m} ثبت نشده.' : 'خرجی در این پاکت برای {m} ثبت نشده.', { m: monthLabel(mk) })}</div>`
      : items
          .map((it) => {
            const a = accountById(it.accountId);
            const backBadge = it.reversed
              ? ' <span class="badge" style="color:var(--green)">' + tr('برگشت خورد') + '</span>'
              : it.refunded
                ? ' <span class="badge">' + tr('{amt} برگشت', { amt: fmtShort(it.refunded) }) + '</span>'
                : '';
            const payerBadge = it.forOthers
              ? ' <span class="badge" style="color:var(--orange)">' + tr('برای دیگران') + '</span>'
              : it.paidByOther
                ? ' <span class="badge">' + tr('پرداخت‌کننده: {n}', { n: esc(memberName(it.payerId) || '—') }) + '</span>'
                : '';
            return `<div class="item" onclick="openTxForm(findTx('${it.txId}'),{back:&quot;openPocketLedger('${catId}','${mk}')&quot;})">
              <div class="mid">
                <div class="t1">${esc(it.title)}${it.invoice ? (' <span class="badge">' + tr('فاکتور') + '</span>') : ''}${backBadge}${payerBadge}</div>
                <div class="t2">${fmtDate(it.dateISO)}${it.time ? ' · ' + toFa(it.time) : ''} · ${a ? esc(a.name) : '—'}${it.reversed ? ' · ' + tr('خرج حساب نمی‌شود') : ''}</div>
              </div>
              <div class="amt ${it.inflow ? 'in' : 'out'}"${it.reversed ? ' style="opacity:.5;text-decoration:line-through"' : ''}>${it.inflow ? '+' : '−'}${fmt(it.reversed ? (it.gross || 0) : it.amount)}${a && a.currency !== baseCur() ? ` <small class="muted">${esc(curName(a.currency))}</small><div class="small muted" style="font-weight:400">≈ ${fmtShort(it.amount * rateOf(a.currency))}</div>` : ''}</div>
            </div>`;
          })
          .join('');
  if (c.loan) {
    const f = loanFlow(mk);
    openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${c.emoji} ${c.label}</h2>
    <p class="small muted">${tr('پولی که قرض می‌دهی یا می‌گیری خرج یا درآمد واقعی نیست؛ این‌جا جدا نگه داشته می‌شود و وارد پاکت‌های دیگر و بودجهٔ ماه نمی‌شود.')}</p>
    <div class="grid2" style="margin-bottom:12px">
      <div class="stat"><div class="lbl">${tr('داده‌ام (قرض دادن / پس دادن)')}</div><div class="val red">${fmtShort(f.out)}</div></div>
      <div class="stat"><div class="lbl">${tr('گرفته‌ام (قرض گرفتن / برگشت طلب)')}</div><div class="val green">${fmtShort(f.in)}</div></div>
    </div>
    <div class="row" style="margin-bottom:12px">
      <button class="btn sm primary" style="flex:1" onclick="closeModal();switchTab('debts');openDebtForm()">+ ${tr('ثبت طلب / بدهی')}</button>
      <button class="btn sm" style="flex:1" onclick="closeModal();switchTab('debts')">${tr('فهرست طلب و بدهی')}</button>
    </div>
    <div style="max-height:44vh;overflow:auto">${rows}</div>
  `);
    return;
  }
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${c.emoji} ${c.label}</h2>
    <div class="stat" style="background:var(--bg2);margin-bottom:12px">
      <div class="lbl">${monthLabel(mk)} · ${tr('سهم')} ${toFa(c.target)}${pctSign()}</div>
      <div class="val ${over ? 'red' : 'green'}">${fmt(spent)} ${curName(baseCur())}</div>
      <div class="sub">${ceil ? (tr('سقف') + ' ') + fmt(ceil) + (over ? (' · ' + tr('از سقف رد شد')) : (' · ' + tr('مانده') + ' ') + fmt(left)) : tr('بودجه این ماه ثبت نشده')}</div>
      ${carried ? `<div class="sub">${tr('شامل {amt} ماندهٔ همین پاکت از ماه قبل', { amt: fmt(carried) })}</div>` : ''}
    </div>
    <div class="row" style="margin-bottom:12px">
      <button class="btn sm primary" style="flex:1" onclick="openTxForm(null,{cat:'${c.id}'})">+ ${tr('خرج در این پاکت')}</button>
      <button class="btn sm" style="flex:1" onclick="openCatReport('${c.id}','${mk}')">${icon('chart')} ${tr('به تفکیک زیرشاخه')}</button>
    </div>
    <div style="max-height:48vh;overflow:auto">${rows}</div>
  `);
}

export function delAccount(id, confirmed) {
  const n = state.transactions.filter((t) => t.accountId === id).length;
  const a = accountById(id);
  if (n && !confirmed) {
    // مرحلهٔ ۱: بگو چه چیزی از دست می‌رود؛ مرحلهٔ ۲ (askConfirm) تأیید نهایی
    openModal(`
      <div style="text-align:center;padding:10px 4px">
        <span class="ib lg red" style="margin-bottom:12px">${icon('trash')}</span>
        <p style="font-size:15px;margin:0 0 6px">${tr('حساب «{a}» حذف شود؟', { a: esc(a ? a.name : '') })}</p>
        <p class="small muted" style="margin:0 0 18px">${tr('{n} تراکنش این حساب هم برای همیشه حذف می‌شوند و از گزارش‌ها می‌روند. این کار غیرقابل برگشت است.', { n: toFa(n) })}</p>
        <div class="row">
          <button class="btn" style="flex:1" onclick="openAccountForm(findAccount('${id}'))">${tr('انصراف')}</button>
          <button class="btn danger" style="flex:1" onclick="delAccount('${id}',1)">${tr('ادامه')}</button>
        </div>
      </div>`);
    return;
  }
  askConfirm(n ? tr('مطمئنی؟ حساب و {n} تراکنشش برای همیشه حذف می‌شوند.', { n: toFa(n) }) : tr('این حساب حذف شود؟'), () => {
    for (const d of state.debts || []) {
      if (d.accountId === id) {
        d.accountId = '';
        d.txId = null;
        d.settleTxId = null;
        d.updatedAt = Date.now();
      }
    }
    const pairs = new Set(
      state.transactions.filter((t) => t.accountId === id && t.pair).map((t) => t.pair)
    );
    state.accounts = state.accounts.filter((a) => a.id !== id);
    state.transactions = state.transactions.filter((t) => {
      if (t.accountId === id) return false;
      if (t.pair && pairs.has(t.pair)) return false;
      return true;
    });
    save();
    render();
    toast(tr('حذف شد'));
  });
}

export function openInvestForm(inv) {
  editingInvId = inv ? inv.id : null;
  const isEdit = !!inv;
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2 style="display:flex;align-items:center">${isEdit ? tr('ویرایش دارایی') : tr('دارایی جدید')}${infoTip(tr('این بخش فقط برای ردیابی «ارزش دارایی» است. خرجِ خریدِ آن را جداگانه در تراکنش‌ها (پاکت آزادی مالی) ثبت کن.'), 'lg')}</h2>
    <div class="field"><label>${tr('نام دارایی')}</label>
      <input class="input" id="iName" placeholder="${tr('مثلاً طلا، زمین، ماشین')}" value="${inv ? esc(inv.name) : ''}">
    </div>
    <div class="row">
      <div class="col field"><label>${tr('مقدار')}</label>
        <input class="input" id="iQty" type="number" step="any" inputmode="decimal" min="0" placeholder="${tr('مثلاً ۵')}" value="${inv ? inv.qty : ''}">
      </div>
      <div class="col field"><label>${tr('واحد')}</label>
        <input class="input" id="iUnit" placeholder="${tr('گرم / متر / عدد')}" value="${inv ? esc(inv.unit || '') : ''}">
      </div>
    </div>
    <div class="field"><label>${tr('واحد پول')}</label>
      <select class="input" id="iCur" onchange="toggleCustomCurrency('i')">
        ${currencyOptions(inv ? inv.currency : baseCur())}
      </select>
    </div>
    <div class="field" id="iCurCustomWrap" style="display:none"><label>${tr('نام واحد پول جدید')}</label>
      <input class="input" id="iCurCustom" placeholder="${tr('مثلاً روبل، ین، بیت‌کوین')}">
      <div class="small muted" style="margin-top:6px">${tr('این واحد به لیست اضافه می‌شود و دفعه بعد در گزینه‌ها هست.')}</div>
    </div>
    <div class="row">
      <div class="col field"><label>${tr('قیمت خرید (هر واحد)')}</label>
        <input class="input" id="iBuy" type="number" step="any" inputmode="decimal" min="0" placeholder="${toFa(0)}" value="${inv ? inv.buy : ''}">
      </div>
      <div class="col field"><label>${tr('قیمت امروز (هر واحد)')}</label>
        <input class="input" id="iPriceNow" type="number" step="any" inputmode="decimal" min="0" placeholder="${toFa(0)}" value="${inv ? inv.cur : ''}">
      </div>
    </div>
    <div style="height:12px"></div>
    <button class="btn primary block" onclick="saveInvest()">${isEdit ? tr('ذخیره') : tr('افزودن دارایی')}</button>
  `);
}

export function saveInvest() {
  const name = document.getElementById('iName').value.trim();
  if (!name) {
    toast(tr('نام دارایی را بنویس'));
    return;
  }
  const qty = parseFloat(document.getElementById('iQty').value);
  if (!qty || qty <= 0) {
    toast(tr('مقدار را درست وارد کن'));
    return;
  }
  const currency = readCurrencyChoice('i');
  if (!currency) {
    toast(tr('نام واحد پول را بنویس'));
    return;
  }
  const data = {
    name,
    qty,
    unit: document.getElementById('iUnit').value.trim(),
    currency,
    buy: parseFloat(document.getElementById('iBuy').value) || 0,
    cur: parseFloat(document.getElementById('iPriceNow').value) || 0,
    updatedAt: Date.now(),
  };
  if (editingInvId) {
    Object.assign(state.investments.find((x) => x.id === editingInvId), data);
  } else {
    state.investments.push(Object.assign({ id: uid() }, data));
  }
  save();
  closeModal();
  render();
}

export function delInvest(id) {
  askConfirm(tr('این دارایی حذف شود؟'), () => {
    state.investments = state.investments.filter((i) => i.id !== id);
    save();
    render();
    toast(tr('حذف شد'));
  });
}

export function editInvestPrice(id) {
  const inv = state.investments.find((i) => i.id === id);
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${tr('به‌روزرسانی قیمت')}</h2>
    <p class="muted small" style="margin-top:-6px">${esc(inv.name)} — ${inv.qty} ${esc(inv.unit || '')}</p>
    <div class="field"><label>${tr('قیمت امروز (هر {u})', { u: esc(inv.unit || tr('واحد')) })}</label>
      <input class="input" id="pNew" type="number" step="any" inputmode="decimal" min="0" value="${inv.cur}">
    </div>
    <button class="btn primary block" onclick="savePrice('${id}')">${tr('ذخیره قیمت')}</button>
  `);
}

export function savePrice(id) {
  const inv = state.investments.find((i) => i.id === id);
  inv.cur = parseFloat(document.getElementById('pNew').value) || 0;
  inv.updatedAt = Date.now();
  save();
  closeModal();
  render();
  toast((tr('قیمت به‌روز شد') + ' ✓'));
}

export function openBudgetForm(mk) {
  mk = mk || curMonthKey();
  const b = state.budgets[mk];
  const [sy, sm] = mk.split('/').map(Number);
  const cur = bookNow();
  const years = [];
  for (let y = cur[0] - 2; y <= cur[0] + 2; y++) years.push(y);
  const greg = false;
  const names = bookCalendar() === 'gregorian' ? gregMonths() : jalaliMonths();
  const monthOpts = greg
    ? ''
    : names.map(
        (name, i) => `<option value="${i + 1}" ${i + 1 === sm ? 'selected' : ''}>${name}</option>`
      ).join('');
  const yearOpts = years
    .map((y) => `<option value="${y}" ${y === sy ? 'selected' : ''}>${y}</option>`)
    .join('');
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${b ? tr('ویرایش بودجه') : tr('ثبت بودجه')}</h2>
    <p class="muted small" style="margin-top:-6px">${tr('ماه موردنظر را انتخاب کن (مقدار پیش‌فرض، ماه فعلی است).')}</p>
    <div class="row">
      <div class="col field"><label>${tr('ماه')}</label>
        <select class="input" id="bMonth">${monthOpts}</select>
      </div>
      <div class="col field" ${greg ? 'style="display:none"' : ''}><label>${tr('سال')}</label>
        <select class="input" id="bYear">${yearOpts}</select>
      </div>
    </div>
    <div class="field"><label>${tr('مبلغ بودجه')} (${curName(baseCur())})</label>
      <input class="input" id="bAmount" type="number" step="any" inputmode="decimal" min="0" placeholder="${tr('مثلاً 15000000')}" value="${b ? b.amount : ''}">
      ${avgIncomeChipsHtml(mk)}
      <div class="hint">${tr('بودجهٔ شخصیِ توست؛ سقفِ پاکت‌های تو از همین ساخته می‌شود.')}</div>
    </div>
    <button class="btn primary block" onclick="saveBudget()">${b ? tr('ذخیره تغییرات') : tr('ذخیره بودجه')}</button>
  `);
}

// میانگین درآمد n ماه قبل (برای درآمد نامنظم): چیپ‌ها مبلغ را در فیلد می‌گذارند
function avgIncome(mk, n) {
  const first = state.transactions.reduce((m, t) => (t.month && (!m || t.month < m) ? t.month : m), '');
  let sum = 0, cnt = 0;
  for (let i = 1; i <= n; i++) {
    const k = shiftMonth(mk, -i);
    if (first && k < first) break;
    sum += incomeIn(k);
    cnt++;
  }
  return cnt ? Math.round(sum / cnt) : 0;
}
function avgIncomeChipsHtml(mk) {
  const items = [3, 6, 12].map((n) => ({ n, v: avgIncome(mk, n) })).filter((x) => x.v > 0);
  if (!items.length) return '';
  return `<div class="chips" style="margin-top:6px;align-items:center">${items.map((x) => `<button type="button" class="chip" onclick="setBudgetAmount(${x.v})">${tr('میانگین {n} ماه', { n: toFa(x.n) })} · ${fmtShort(x.v)}</button>`).join('')}${infoTip(tr('اگر درآمدت نامنظم است، بودجه را روی میانگین چند ماه بگذار (حدود ۷۵٪ میانگین ۱۲ ماه، امن‌تر است) و مازاد ماه‌های خوب را در حسابی جدا نگه دار تا ماه‌های کم را پر کند.'))}</div>`;
}
export function setBudgetAmount(v) {
  const el = document.getElementById('bAmount');
  if (!el) return;
  el.value = String(v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}
export function saveBudget() {
  const amount = parseFloat(document.getElementById('bAmount').value);
  if (!amount || amount <= 0) {
    toast(tr('مبلغ بودجه را وارد کن'));
    return;
  }
  const mv = document.getElementById('bMonth').value;
  const m = mv.includes('/') ? parseInt(mv.split('/')[1], 10) : parseInt(mv, 10);
  const y = mv.includes('/') ? parseInt(mv.split('/')[0], 10) : parseInt(document.getElementById('bYear').value, 10);
  const mk = y + '/' + String(m).padStart(2, '0');
  state.budgets[mk] = { amount, updatedAt: Date.now() };
  save();
  closeModal();
  render();
  toast((tr('بودجه ذخیره شد') + ' ✓'));
}

export function openRateEdit(cur) {
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${tr('نرخ روز')} ${esc(curName(cur))}</h2>
    <p class="muted small" style="margin-top:-6px">${tr('هر ۱ واحد {a} چند {b} است؟ (فقط برای محاسبه دارایی کل؛ در انتقال‌ها استفاده نمی‌شود)', { a: esc(curName(cur)), b: curName(baseCur()) })}</p>
    <div class="field"><label>${curName(baseCur())} ${tr('به ازای هر واحد')}</label>
      <input class="input" id="rVal" type="number" step="any" inputmode="decimal" min="0" value="${state.rates[cur] || ''}">
    </div>
    <button class="btn primary block" onclick="saveRate('${cur}')">${tr('ذخیره نرخ')}</button>
  `);
}

export function saveRate(cur) {
  const v = parseFloat(document.getElementById('rVal').value);
  if (!v || v <= 0) {
    toast(tr('نرخ را وارد کن'));
    return;
  }
  state.rates[cur] = v;
  save();
  closeModal();
  render();
  toast((tr('نرخ ذخیره شد') + ' ✓'));
}

export function saveRateFrom(cur) {
  const el = document.getElementById('rate_' + cur);
  const v = parseFloat(el ? el.value : '');
  if (!v || v <= 0) {
    toast(tr('نرخ معتبر وارد کن'));
    return;
  }
  state.rates[cur] = v;
  save();
  render();
  toast((tr('نرخ ذخیره شد') + ' ✓'));
}

export function openTransferForm(tx) {
  const act = activeAccounts();
  if (act.length < 2) {
    toast(tr('برای انتقال، حداقل دو حساب بساز'));
    return;
  }
  const pair = tx && tx.pair ? tx.pair : null;
  const out = pair ? state.transactions.find((t) => t.pair === pair && t.type === 'transferOut') : null;
  const inn = pair ? state.transactions.find((t) => t.pair === pair && t.type === 'transferIn') : null;
  editingTransferPair = pair;
  const memo = pair ? { from: '', to: '' } : lastTransferPair();
  const fromId = out ? out.accountId : memo.from || act[0].id;
  const toId = inn
    ? inn.accountId
    : memo.to && memo.to !== fromId
      ? memo.to
      : act.find((a) => a.id !== fromId)?.id || act[1].id;
  transferStoredRates = {};
  if (out) {
    const fa = accountById(out.accountId);
    const ta = inn ? accountById(inn.accountId) : null;
    if (fa && out.fromRate) transferStoredRates[fa.currency] = out.fromRate;
    if (ta && out.toRate) transferStoredRates[ta.currency] = out.toRate;
  }
  const fa2 = accountById(fromId);
  const ta2 = accountById(toId);
  const sameCurInit = !!(fa2 && ta2 && fa2.currency === ta2.currency);
  const feeOld = pair ? state.transactions.find((x) => x.pair === pair && x.nobal) : null;
  const feePocketInit = (feeOld && feeOld.cat) || 'waste';
  openModal(`<button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2 style="display:flex;align-items:center">${pair ? tr('ویرایش انتقال') : tr('انتقال بین حساب‌ها')}${infoTip(tr('انتقال هزینه یا درآمد نیست و در گزارش‌ها حساب نمی‌شود.'), 'lg')}</h2>
    <div class="field"><label>${tr('از حساب')}</label>${apickHtml({ id: 'trFrom', selected: fromId, exclude: toId ? [toId] : [], onchange: "transferAccountsChanged('trFrom')", title: tr('انتقال از کدام حساب؟') })}</div>
    <div class="field"><label>${tr('به حساب')}</label>${apickHtml({ id: 'trTo', selected: toId, exclude: fromId ? [fromId] : [], onchange: "transferAccountsChanged('trTo')", title: tr('انتقال به کدام حساب؟') })}</div>
    <div class="field"><label>${tr('مبلغ از حساب مبدأ')}</label><input class="input" id="trAmount" type="number" step="any" inputmode="decimal" min="0" placeholder="${tr('مبلغ به واحد حساب مبدأ')}" value="${out ? out.amount : ''}" oninput="updateTransferPreview()"></div>
    <div class="field" id="trAmountToWrap" style="display:${sameCurInit ? '' : 'none'}"><label>${tr('مبلغ واریز به مقصد (اختیاری)')}</label><input class="input" id="trAmountTo" type="number" step="any" inputmode="decimal" min="0" placeholder="${tr('خالی = برابر با مبلغ برداشت')}" value="${inn && sameCurInit ? inn.amount : ''}" oninput="updateTransferPreview()"></div>
    <div class="field" id="trFeePocketWrap" style="display:${sameCurInit ? '' : 'none'}"><label>${tr('کیف کارمزد (اگر واریز کمتر از برداشت باشد)')}</label><select class="input" id="trFeePocket" onchange="updateTransferPreview()">${CATS.filter((c) => !c.loan).map((c) => `<option value="${c.id}">${esc(c.label)}</option>`).join('')}</select></div>
    <div id="trBalance" class="small muted" style="margin:-8px 0 12px"></div>
    <div id="trRates"></div>
    <div id="trPreview" class="hint" style="margin-bottom:12px;display:none"></div>
    <div class="field"><label>${tr('توضیح (اختیاری)')}</label><input class="input" id="trNote" placeholder="${tr('مثلاً انتقال به کارت خرید')}" value="${esc((out && out.note) || (inn && inn.note) || '')}"></div>
    <div class="row" style="flex-wrap:nowrap">
      <div class="field col" style="min-width:0"><label>${tr('تاریخ')}</label><input class="input" id="trDate" type="date" value="${(out && out.dateISO) || (inn && inn.dateISO) || todayISO()}"></div>
      <div class="field" style="flex:0 0 34%"><label>${tr('ساعت (اختیاری)')}</label><input class="input" id="trTime" type="time" dir="ltr" value="${(out && out.time) || (inn && inn.time) || ''}" placeholder="${tr('الان')}"></div>
    </div>
    <button class="btn primary block" onclick="saveTransfer()">${pair ? tr('ذخیره انتقال') : tr('ثبت انتقال')}</button>
    ${pair ? '<button class="btn danger block" style="margin-top:8px" onclick="delTx(\'' + (out || inn).id + ('\')">' + tr('حذف این انتقال') + '</button>') : ''}
  `);
  document.getElementById('trFeePocket').value = feePocketInit;
  renderTransferRates();
  renderTransferBalance();
  updateTransferPreview();
}

// موجودی قابل برداشت از حساب مبدأ؛ هنگام ویرایش، مبلغ قبلیِ همین انتقال به موجودی برگردانده می‌شود
function transferSourceAvailable(fromId) {
  const acct = accountById(fromId);
  if (!acct) return 0;
  let bal = accountCurrent(acct);
  if (editingTransferPair) {
    const out = state.transactions.find(
      (t) => t.pair === editingTransferPair && t.type === 'transferOut'
    );
    if (out && out.accountId === fromId) bal += out.amount || 0;
  }
  return bal;
}

function renderTransferBalance() {
  const el = document.getElementById('trBalance');
  const fromEl = document.getElementById('trFrom');
  if (!el || !fromEl) return;
  const acct = accountById(fromEl.value);
  if (!acct) {
    el.textContent = '';
    return;
  }
  const avail = Math.max(0, transferSourceAvailable(acct.id));
  el.innerHTML = `${tr('موجودی قابل برداشت از')} ${esc(acct.name)}: <b style="color:var(--text)">${fmt(avail)} ${esc(curName(acct.currency))}</b>`;
}

function renderTransferRates() {
  const wrap = document.getElementById('trRates');
  const fromEl = document.getElementById('trFrom');
  const toEl = document.getElementById('trTo');
  if (!wrap || !fromEl || !toEl) return;
  const from = accountById(fromEl.value);
  const to = accountById(toEl.value);

  // فیلد «واریز به مقصد» و «کیف کارمزد» فقط برای انتقال‌های هم‌ارز (کارمزد در راه)
  const toWrap = document.getElementById('trAmountToWrap');
  if (toWrap) toWrap.style.display = from && to && from.currency === to.currency ? '' : 'none';
  const feeWrap = document.getElementById('trFeePocketWrap');
  if (feeWrap) feeWrap.style.display = from && to && from.currency === to.currency ? '' : 'none';

  // مقادیری که کاربر همین الان در فرم وارد کرده را بر اساس ارز نگه می‌داریم
  const typed = {};
  ['From', 'To'].forEach((w) => {
    const el = document.getElementById('trRate' + w);
    if (el && el.dataset.cur && el.value) typed[el.dataset.cur] = el.value;
  });

  const rateField = (which, acct) => {
    const cur = acct.currency;
    const val =
      typed[cur] !== undefined
        ? typed[cur]
        : transferStoredRates[cur] !== undefined
          ? transferStoredRates[cur]
          : state.rates[cur] || '';
    return `<div class="field"><label>${tr('نرخ {a} برای این انتقال ({b} به ازای هر واحد)', { a: esc(curName(cur)), b: curName(baseCur()) })}</label>
      <input class="input" id="trRate${which}" data-cur="${esc(cur)}" type="number" step="any" inputmode="decimal" min="0" placeholder="${tr('مثلاً 90000')}" value="${val}" oninput="updateTransferPreview()">
    </div>`;
  };

  let html = '';
  if (from && to && from.currency !== to.currency) {
    if (from.currency !== baseCur()) html += rateField('From', from);
    if (to.currency !== baseCur()) html += rateField('To', to);
  }
  if (html) {
    html =
      html;
  }
  wrap.innerHTML = html;
}

// حسابِ مبدأ در فهرستِ مقصد نمی‌آید و برعکس. طرفی که کاربر همین الان عوض کرده
// دست‌نخورده می‌ماند؛ اگر طرفِ دیگر یکی شده باشد، همان جابه‌جا می‌شود (انگار جایشان عوض شده).
export function syncTransferExcludes(changedId) {
  const fromEl = document.getElementById('trFrom');
  const toEl = document.getElementById('trTo');
  if (!fromEl || !toEl) return;
  const cut = (id) => {
    const other = id === 'trTo' ? fromEl.value : toEl.value;
    apickSetExclude(id, other ? [other] : []);
  };
  if (changedId === 'trTo') { cut('trFrom'); cut('trTo'); }
  else { cut('trTo'); cut('trFrom'); }
}

export function transferAccountsChanged(changedId) {
  syncTransferExcludes(changedId);
  renderTransferRates();
  renderTransferBalance();
  updateTransferPreview();
}

function readTransferRates(from, to) {
  const read = (which) => {
    const el = document.getElementById('trRate' + which);
    return parseFloat(el ? el.value : '') || 0;
  };
  const fromRate = from.currency === baseCur() ? 1 : read('From');
  const toRate = to.currency === baseCur() ? 1 : read('To');
  return { fromRate, toRate };
}

export function updateTransferPreview() {
  const fromEl = document.getElementById('trFrom');
  const toEl = document.getElementById('trTo');
  const amtEl = document.getElementById('trAmount');
  const box = document.getElementById('trPreview');
  if (!fromEl || !toEl || !amtEl || !box) return;
  const from = accountById(fromEl.value);
  const to = accountById(toEl.value);
  const amount = parseFloat(amtEl.value) || 0;
  if (!from || !to || !amount) {
    box.style.display = 'none';
    return;
  }
  box.style.display = '';
  const avail = transferSourceAvailable(from.id);
  if (amount > avail + 1e-9) {
    box.innerHTML = `<span style="color:var(--red)">${tr('مبلغ از موجودی حساب مبدأ بیشتر است. حداکثر برداشت:')} <b>${fmt(Math.max(0, avail))} ${esc(from.currency)}</b></span>`;
    return;
  }
  if (from.currency === to.currency) {
    const toInp = document.getElementById('trAmountTo');
    const raw = toInp ? String(toInp.value).trim() : '';
    const dest = raw ? parseFloat(raw) : NaN;
    if (dest > 0 && dest < amount) {
      const pkEl = document.getElementById('trFeePocket');
      const pkCat = (pkEl && catById(pkEl.value)) || catById('waste');
      box.innerHTML = `${tr('واریز به مقصد:')} <b>${fmt(dest)} ${esc(curName(to.currency))}</b><br><span style="color:var(--orange)">${tr('کارمزد:')} <b>${fmt(amount - dest)}</b> — ${tr('خودکار هزینه ({x}) ثبت می‌شود', { x: pkCat ? pkCat.label : '' })}</span>`;
      return;
    }
    if (dest > amount) {
      box.innerHTML = `${tr('واریز به مقصد:')} <b>${fmt(dest)} ${esc(curName(to.currency))}</b> <span class="small muted">${tr('(بیش از برداشت؛ کارمزدی ثبت نمی‌شود)')}</span>`;
      return;
    }
    box.innerHTML = `${tr('واریز به مقصد:')} <b>${fmt(amount)} ${esc(curName(to.currency))}</b> ${tr('(بدون تبدیل)')}`;
    return;
  }
  const { fromRate, toRate } = readTransferRates(from, to);
  if (!fromRate || !toRate) {
    box.textContent = tr('نرخ تبدیل این انتقال را در فیلد بالا وارد کن.');
    return;
  }
  const toman = amount * fromRate;
  const dest = toman / toRate;
  box.innerHTML = `${tr('ارزش انتقال:')} <b>${fmt(toman)} ${curName(baseCur())}</b><br>${tr('واریز به مقصد:')} <b>${fmt(dest)} ${esc(curName(to.currency))}</b><br><span class="small muted">${tr('نرخ این انتقال —')} ${esc(from.currency)}: ${fmt(fromRate)} ${baseCur()} · ${esc(curName(to.currency))}: ${fmt(toRate)} ${baseCur()}</span>`;
}

// کارمزد انتقال: تراکنش هزینهٔ متصل به pair (در موجودی حساب لحاظ نمی‌شود؛ در جیب ضایعات شمرده می‌شود)
function syncTransferFee(pair, ctx) {
  let feeTx = state.transactions.find((t) => t.pair === pair && t.type === 'out' && t.nobal);
  if (ctx.fee > 1e-9) {
    if (!feeTx) {
      feeTx = { id: uid(), pair, type: 'out' };
      state.transactions.push(feeTx);
    }
    Object.assign(feeTx, {
      amount: ctx.fee,
      accountId: ctx.from,
      cat: ctx.pocket || 'waste', // کیف کارمزد: از انتخاب کاربر در فرم (پیش‌فرض ضایعات)
      reflect: (ctx.pocket || 'waste') === 'waste' ? 'fee' : null, // زیردستهٔ «کارمزد و جریمهٔ قابل‌اجتناب» فقط وقتی ضایعات است
      nobal: true,
      note: tr('کارمزد انتقال'),
      dateISO: ctx.dateISO,
      time: ctx.time || '',
      month: ctx.month,
      updatedAt: ctx.stamp,
    });
  } else if (feeTx) {
    state.transactions = state.transactions.filter((t) => t !== feeTx);
  }
}

export function saveTransfer() {
  const from = document.getElementById('trFrom').value;
  const to = document.getElementById('trTo').value;
  const amount = parseFloat(document.getElementById('trAmount').value);
  if (from === to) {
    toast(tr('حساب مبدأ و مقصد باید متفاوت باشند'));
    return;
  }
  if (!amount || amount <= 0) {
    toast(tr('مبلغ معتبر وارد کن'));
    return;
  }
  const available = transferSourceAvailable(from);
  if (amount > available + 1e-9) {
    toast((tr('مبلغ از موجودی حساب مبدأ بیشتر است؛ حداکثر') + ' ') + fmt(Math.max(0, available)));
    return;
  }
  const fromAcct = accountById(from);
  const toAcct = accountById(to);
  const sameCurrency = fromAcct.currency === toAcct.currency;
  let fromRate = 1;
  let toRate = 1;
  if (!sameCurrency) {
    const rates = readTransferRates(fromAcct, toAcct);
    fromRate = rates.fromRate;
    toRate = rates.toRate;
    if (!fromRate || fromRate <= 0 || !toRate || toRate <= 0) {
      toast(tr('نرخ تبدیل این انتقال را وارد کن'));
      return;
    }
  }
  let destinationAmount;
  if (sameCurrency) {
    const toInp = document.getElementById('trAmountTo');
    const raw = toInp ? String(toInp.value).trim() : '';
    if (raw) {
      destinationAmount = parseFloat(raw);
      if (!isFinite(destinationAmount) || destinationAmount <= 0) {
        toast(tr('مبلغ واریز معتبر وارد کن'));
        return;
      }
    } else {
      destinationAmount = amount; // کادر خالی = برابر با برداشت
    }
  } else {
    destinationAmount = (amount * fromRate) / toRate;
  }
  // کارمزد در راه: فقط انتقال هم‌ارز و وقتی واریز کمتر از برداشت است
  const fee = sameCurrency ? Math.max(0, amount - destinationAmount) : 0;
  const feePocketEl = document.getElementById('trFeePocket');
  const feePocket = feePocketEl ? feePocketEl.value : 'waste';
  const dateISO = document.getElementById('trDate').value || todayISO();
  const month = monthOfISO(dateISO);
  // ساعتِ انتقال: خالی بماند، ساعتِ قبلیِ همان انتقال یا همین لحظه
  const timeIn = String(((document.getElementById('trTime') || {}).value || '')).slice(0, 5);
  const prevPairTx = editingTransferPair ? state.transactions.find((t) => t.pair === editingTransferPair && t.time) : null;
  const time = timeIn || (prevPairTx && prevPairTx.time) || nowHM();
  const note = document.getElementById('trNote').value.trim();
  const stamp = Date.now();

  if (editingTransferPair) {
    let out = state.transactions.find((t) => t.pair === editingTransferPair && t.type === 'transferOut');
    let inn = state.transactions.find((t) => t.pair === editingTransferPair && t.type === 'transferIn');
    if (!out) {
      out = { id: uid(), pair: editingTransferPair, type: 'transferOut', cat: null };
      state.transactions.push(out);
    }
    if (!inn) {
      inn = { id: uid(), pair: editingTransferPair, type: 'transferIn', cat: null };
      state.transactions.push(inn);
    }
    Object.assign(out, { amount, accountId: from, note, dateISO, time, month, updatedAt: stamp, type: 'transferOut', cat: null, fromRate, toRate });
    Object.assign(inn, {
      amount: destinationAmount,
      accountId: to,
      note: note || tr('انتقال بین حساب‌ها'),
      dateISO,
      time,
      month,
      updatedAt: stamp,
      type: 'transferIn',
      cat: null,
      fromRate,
      toRate,
    });
    syncTransferFee(editingTransferPair, { fee, pocket: feePocket, from, dateISO, time, month, stamp });
    toast((tr('انتقال ویرایش شد') + ' ✓'));
  } else {
    const pair = uid();
    state.transactions.push({
      id: uid(),
      pair,
      amount,
      accountId: from,
      note,
      dateISO,
      time,
      month,
      type: 'transferOut',
      cat: null,
      updatedAt: stamp,
      fromRate,
      toRate,
    });
    state.transactions.push({
      id: uid(),
      pair,
      amount: destinationAmount,
      accountId: to,
      note: note || tr('انتقال بین حساب‌ها'),
      dateISO,
      time,
      month,
      type: 'transferIn',
      cat: null,
      updatedAt: stamp,
      fromRate,
      toRate,
    });
    syncTransferFee(pair, { fee, pocket: feePocket, from, dateISO, time, month, stamp });
    toast((tr('انتقال با موفقیت ثبت شد') + ' ✓'));
  }
  rememberTransfer(from, to);
  editingTransferPair = null;
  save();
  closeModal();
  render();
}

export function pieSVG(slices, size) {
  size = size || 180;
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 6;
  const total = slices.reduce((s, x) => s + x.v, 0);
  if (total <= 0) {
    return `<svg width="${size}" height="${size}"><circle cx="${cx}" cy="${cy}" r="${r}" fill="#1b2435"/><text x="${cx}" y="${cy}" fill="#8b98ab" font-size="13" text-anchor="middle" dominant-baseline="middle">${tr('بدون داده')}</text></svg>`;
  }
  const positive = slices.filter((s) => s.v > 0);
  if (positive.length === 1) {
    const s = positive[0];
    return `<svg width="${size}" height="${size}" style="display:block;margin:0 auto"><circle cx="${cx}" cy="${cy}" r="${r}" fill="${s.color}"/><circle cx="${cx}" cy="${cy}" r="${r * 0.55}" fill="#141b29"/></svg>`;
  }
  let a = -Math.PI / 2;
  let paths = '';
  for (const s of slices) {
    if (s.v <= 0) continue;
    const sweep = (s.v / total) * Math.PI * 2;
    const x0 = cx + r * Math.cos(a);
    const y0 = cy + r * Math.sin(a);
    const a1 = a + sweep;
    const x1 = cx + r * Math.cos(a1);
    const y1 = cy + r * Math.sin(a1);
    const large = sweep > Math.PI ? 1 : 0;
    paths += `<path d="M ${cx} ${cy} L ${x0} ${y0} A ${r} ${r} 0 ${large} 1 ${x1} ${y1} Z" fill="${s.color}"/>`;
    a = a1;
  }
  return `<svg width="${size}" height="${size}" style="display:block;margin:0 auto">${paths}<circle cx="${cx}" cy="${cy}" r="${r * 0.55}" fill="#141b29"/></svg>`;
}
