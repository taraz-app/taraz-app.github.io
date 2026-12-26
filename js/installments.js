// ─── اقساط: وام بانکی و خرید قسطی ───────────────────────────────────────────
// هر «طرح» یک جدول اقساط آزاد دارد؛ فرم فقط جدول اولیه را می‌سازد و بعد
// هر ردیف (تاریخ، مبلغ، سود، جریمه) قابل ویرایش است — حتی بعد از پرداخت.
//
// اتصال به حساب‌ها:
//   • وام: واریز اصل → تراکنش «قرض/امانت» (خارج از بودجه) به حساب دریافت
//   • پرداخت هر قسط / پیش‌پرداخت → تراکنش خرج از حساب، در پاکت انتخابی (داخل بودجه)
//   • ویرایش/حذف ردیف پرداخت‌شده → تراکنشش هماهنگ می‌شود
import { icon } from './icons.js';
import { esc, fmt, fmtShort, toFa, toast, uid, todayISO, nowHM, haptic, infoTip } from './utils.js';
import { fmtDate, monthOfISO, toJalali, toGregorian, monthLabel, curMonthKey } from './jalali.js';
import { addBookMonths } from './jalali.js';
import { closeModal, openModal, askConfirm } from './modal.js';
import { render } from './view.js';
import { save, state, accountById, CATS, LOAN_CAT, baseCur, curName, rateOf, refundedToman, refundedInTxUnit, isReversed, invoiceLineRemain } from './state.js';
import { t as tr } from './i18n.js';
import { apickHtml } from './acctpick.js';
import { subChipsHtml, subsFor, subLabel } from './subs.js';
import { pickSub } from './subsui.js';
import {
  hasFamily, setPlanShared, isPlanShared, getPlanSplit, getPlanPayer, resetPlanSplit,
  planSharedToggle, paintPlanShared, plOpenSplitSheet, plCloseSplitSheet,
  plSplitSet, plSplitEqual, plSplitMine, plPayerChanged,
  planSplitNamesText,
} from './family.js';

export function allPlans() {
  const plans = state.installments || [];
  migrateTitles(plans);
  return plans;
}
// یک‌بار: عنوان تراکنش اقساط قدیمی («قسط ۳ وام بانک») → نام طرح + نشان
let migrated = false;
function migrateTitles(plans) {
  if (migrated || !plans.length || state.instTitlesV2) return;
  migrated = true;
  let changed = false;
  for (const p of plans) {
    for (const r of p.rows || []) {
      if (!r.txId) continue;
      const t = state.transactions.find((x) => x.id === r.txId);
      if (!t) continue;
      const tag = rowTag(p, r);
      if (t.note !== p.title || t.planTag !== tag) {
        t.note = p.title;
        t.planTag = tag;
        changed = true;
      }
    }
  }
  state.instTitlesV2 = true;
  if (changed) save();
}
export function findPlan(id) {
  return allPlans().find((p) => p.id === id);
}

const addJMonths = addBookMonths;

function daysUntil(iso) {
  if (!iso) return null;
  const a = new Date(todayISO() + 'T12:00:00');
  const b = new Date(iso + 'T12:00:00');
  return Math.round((b - a) / 86400000);
}

// ── محاسبات ──
export function rowTotal(r) {
  return (Number(r.amount) || 0) + (Number(r.interest) || 0) + (Number(r.penalty) || 0);
}
export function planStats(p) {
  const rows = p.rows || [];
  // انصراف از خریدِ قسطی: اقساطِ باقی‌مانده دیگر تعهد نیستند (ردیف‌ها برای تاریخچه می‌مانند)
  const cancelled = !!p.cancelled;
  const paid = rows.filter((r) => r.paidISO);
  const unpaid = cancelled ? [] : rows.filter((r) => !r.paidISO);
  const total = rows.reduce((s, r) => s + rowTotal(r), 0);
  const paidSum = paid.reduce((s, r) => s + rowTotal(r), 0);
  const remain = unpaid.reduce((s, r) => s + rowTotal(r), 0);
  const remainAll = rows.filter((r) => !r.paidISO).reduce((s, r) => s + rowTotal(r), 0);
  const interestAll = rows.reduce((s, r) => s + (Number(r.interest) || 0), 0);
  const interestPaid = paid.reduce((s, r) => s + (Number(r.interest) || 0), 0);
  const penaltyPaid = paid.reduce((s, r) => s + (Number(r.penalty) || 0), 0);
  const next = unpaid.slice().sort((a, b) => a.dueISO.localeCompare(b.dueISO))[0] || null;
  const overdue = cancelled ? 0 : unpaid.filter((r) => daysUntil(r.dueISO) < 0).length;
  return { rows, paid, unpaid, total, paidSum, remain, remainAll, interestAll, interestPaid, penaltyPaid, next, overdue, cancelled, refunded: planRefunded(p), done: cancelled || (unpaid.length === 0 && rows.length > 0) };
}
// جمعِ پولِ برگشتیِ قسط‌های پرداخت‌شدهٔ این طرح (به تومان، برای نمایش)
export function planRefunded(p) {
  let s = 0;
  for (const r of (p && p.rows) || []) {
    if (!r.txId) continue;
    const t = state.transactions.find((x) => x.id === r.txId);
    if (t) s += refundedToman(t);
  }
  return s;
}
// جمع ماندهٔ همهٔ طرح‌های باز (تعهدات)
export function totalRemaining() {
  return allPlans().reduce((s, p) => s + planStats(p).remain, 0);
}
// اقساطی که تا n روز آینده سررسید دارند یا عقب‌افتاده‌اند
export function dueRows(within = 3) {
  const out = [];
  for (const p of allPlans()) {
    if (p.cancelled) continue;
    for (const r of p.rows || []) {
      if (r.paidISO) continue;
      const n = daysUntil(r.dueISO);
      if (n !== null && n <= within) out.push({ plan: p, row: r, days: n });
    }
  }
  return out.sort((a, b) => a.row.dueISO.localeCompare(b.row.dueISO));
}
export function overdueInstallments() {
  return dueRows(0).length;
}
// جمع اقساط (پرداخت‌شده + نشده) سررسید در یک ماه جلالی
export function monthInstallments(mk) {
  let sum = 0;
  for (const p of allPlans()) {
    if (p.cancelled) continue;
    for (const r of p.rows || []) if (monthOfISO(r.dueISO) === mk) sum += rowTotal(r);
  }
  return sum;
}

// ── تراکنش‌های وصل‌شده ──
function removeTx(id) {
  if (!id) return;
  state.transactions = state.transactions.filter((t) => t.id !== id);
}
// با حذف/لغوِ پرداختِ یک قسط، سندِ برگشتِ پولش هم بی‌معنی می‌شود
function refundsOfRow(txId) {
  if (!txId) return [];
  return state.transactions.filter((x) => x.refund && x.refundOf === txId);
}
function dropRefundsOfRow(txId) {
  const ids = refundsOfRow(txId).map((x) => x.id);
  if (ids.length) state.transactions = state.transactions.filter((x) => !ids.includes(x.id));
  return ids.length;
}
function upsertTx(existingId, payload) {
  let t = existingId ? state.transactions.find((x) => x.id === existingId) : null;
  if (t) Object.assign(t, payload);
  else {
    t = Object.assign({ id: uid() }, payload);
    state.transactions.push(t);
  }
  return t.id;
}
// برچسب کوتاه برای نشانِ تراکنش: «قسط ۳/۱۲»، «پیش‌پرداخت»، «سود»
export function rowTag(p, r) {
  if (r.kind === 'down') return tr('پیش‌پرداخت');
  if (r.kind === 'interest') return tr('سود');
  const inst = (p.rows || []).filter((x) => x.kind !== 'down' && x.kind !== 'interest');
  const n = inst.indexOf(r) + 1;
  return tr('قسط') + ' ' + toFa(n) + '/' + toFa(inst.length) + (r.penalty ? ' · ' + tr('با جریمه') : '');
}
function rowLabel(p, r) {
  if (r.kind === 'down') return (tr('پیش‌پرداخت') + ' ') + p.title;
  if (r.kind === 'interest') return (tr('سود') + ' ') + p.title;
  const list = (p.rows || []).filter((x) => x.kind !== 'down' && x.kind !== 'interest');
  const isRestOf = (i) => i > 0 && list[i].part && list[i - 1].part && list[i - 1].dueISO === list[i].dueISO;
  let n = 0, me = 0, isRest = false;
  for (let i = 0; i < list.length; i++) {
    if (!isRestOf(i)) n++;
    if (list[i] === r) { me = n; isRest = isRestOf(i); break; }
  }
  return (tr('قسط') + ' ') + toFa(me) + (isRest ? ' (' + tr('مانده') + ')' : '') + ' ' + p.title;
}
// مبلغِ هر قلم در یک سندِ قسط: به نسبتِ قیمتِ نقدیِ اقلام؛ باقی‌ماندهٔ گرد‌شدن به قلمِ
// آخر می‌رود تا جمعِ اقلام دقیقاً برابرِ همان قسط باشد (نه یک ریال بیشتر/کمتر).
export function planRowLines(p, total) {
  const lines = (p && p.lines) || [];
  const base = lines.reduce((s, l) => s + (Number(l.amount) || 0), 0);
  const T = Math.round((Number(total) || 0) * 100) / 100;
  if (!lines.length || !(base > 0) || !(T > 0)) return [];
  let left = T;
  return lines.map((l, i) => {
    // هر قلم سهمش را می‌گیرد ولی هرگز بیشتر از باقی‌مانده؛ قلمِ آخر هر چه مانده
    const want = i === lines.length - 1 ? left : Math.round((T * ((Number(l.amount) || 0) / base)) * 100) / 100;
    const share = Math.min(left, Math.max(0, Math.round(want * 100) / 100));
    left = Math.round((left - share) * 100) / 100;
    return {
      id: l.id || uid(),
      name: l.name || '',
      qty: 1,
      unitPrice: share,
      amount: share,
      gross: share,
      disc: 0,
      unit: l.unit || '',
      cat: l.cat || 'need',
      sub: l.sub || '',
      reflect: '',
      planLine: true,
    };
  }).filter((l) => l.amount > 0);
}
function syncRowTx(p, r) {
  const acc = accountById(r.accountId || p.accountId);
  if (!r.paidISO || r.noTx || !acc || rowTotal(r) <= 0) {
    removeTx(r.txId);
    r.txId = null;
    return;
  }
  const note = p.title; // عنوان یکسان برای همهٔ اقساط یک طرح؛ شمارهٔ قسط در نشان (badge) نمایش داده می‌شود
  const lines = p.kind === 'purchase' ? planRowLines(p, rowTotal(r)) : [];
  r.txId = upsertTx(r.txId, {
    amount: rowTotal(r),
    accountId: acc.id,
    note,
    dateISO: r.paidISO,
    time: r.paidTime || '',
    month: monthOfISO(r.paidISO),
    type: 'out',
    // سندِ قسطِ خریدِ قسطی = فاکتور؛ پاکت از خودِ اقلام می‌آید
    cat: lines.length ? null : (p.cat || 'need'),
    sub: lines.length ? '' : (p.sub || ''),
    reflect: '',
    kind: lines.length ? 'invoice' : 'simple',
    lines: lines.length ? lines : null,
    updatedAt: Date.now(),
    planId: p.id,
    planRowId: r.id,
    planTag: rowTag(p, r),
    // قسطِ مشترک: تگ از خودِ طرح می‌آید و سهم‌بندی هم در سطحِ طرح است
    // (همهٔ قسط‌ها — حتی پرداخت‌شده‌ها — یک روشِ تقسیم دارند)
    shared: p.shared ? true : false,
    split: [],
    payerId: p.shared ? (p.payerId || '') : '',
  });
}
function syncDisburseTx(p) {
  const acc = accountById(p.disburseAccountId);
  if (p.kind !== 'loan' || !acc || !(p.principal > 0)) {
    removeTx(p.disburseTxId);
    p.disburseTxId = null;
    return;
  }
  if (!p.disburseTime) p.disburseTime = nowHM(); // ساعتِ واریزِ اصلِ وام
  p.disburseTxId = upsertTx(p.disburseTxId, {
    amount: p.principal,
    accountId: acc.id,
    note: (tr('دریافت وام') + ' ') + p.title,
    dateISO: p.startISO || todayISO(),
    time: p.disburseTime || '',
    month: monthOfISO(p.startISO || todayISO()),
    type: 'in',
    cat: LOAN_CAT,
    reflect: '',
    kind: 'simple',
    lines: null,
    updatedAt: Date.now(),
    planId: p.id,
  });
}
function syncAllTx(p) {
  syncDisburseTx(p);
  for (const r of p.rows || []) syncRowTx(p, r);
  p.updatedAt = Date.now();
}

// ── ژنراتور جدول ──
// mode: 'equal' (اقساط مساوی، سود داخل قسط) | 'periodic' (اصل ماهانه + سود هر n ماه) | 'purchase'
function buildRows(o) {
  const rows = [];
  const count = Math.max(1, Math.round(o.count || 1));
  if (o.mode === 'purchase' && o.down > 0) {
    // پیش‌پرداخت همیشه پرداخت‌شده است؛ فقط این‌که تراکنش بسازد (از حساب کم کند) یا نه
    rows.push({ id: uid(), kind: 'down', dueISO: o.startISO, amount: o.down, interest: 0, penalty: 0, paidISO: o.startISO, noTx: !o.downPaid });
  }
  const firstISO = o.firstISO || addJMonths(o.startISO, 1);
  const per = Number(o.per) || 0;
  const perInt = o.mode === 'equal' ? Number(o.perInterest) || 0 : 0;
  for (let i = 0; i < count; i++) {
    const due = addJMonths(firstISO, i);
    rows.push({ id: uid(), kind: 'pay', dueISO: due, amount: per, interest: perInt, penalty: 0, paidISO: null });
    if (o.mode === 'periodic' && o.every > 0 && (i + 1) % o.every === 0 && o.periodInterest > 0) {
      rows.push({ id: uid(), kind: 'interest', dueISO: due, amount: 0, interest: o.periodInterest, penalty: 0, paidISO: null });
    }
  }
  return rows;
}

// ── فرم ساخت / ویرایش مشخصات ──
let editingId = null;
const F = { kind: 'loan', mode: 'equal' };
window.plFirstTouched = false;
// با تغییر تاریخ دریافت/خرید، اولین قسط (اگر دستی عوض نشده) یک ماه بعد از آن می‌شود
export function plStartChanged(iso) {
  const f = document.getElementById('plFirst');
  if (!f || !iso || window.plFirstTouched) return;
  f.value = addJMonths(iso, 1);
}

// پاکت قسط پیش‌فرض ندارد: کاربر باید انتخاب کند. «بدهی بد» = پاکت آزادی مالی (بستن بدهی، پس‌انداز معکوس است)
function catOptions(sel) {
  const bad = sel === 'invest:bad';
  return `<option value="" ${!sel ? 'selected' : ''}>${tr('پاکت را انتخاب کن…')}</option>` + CATS.filter((c) => !c.loan)
    .map((c) => `<option value="${c.id}" ${c.id === sel && !bad ? 'selected' : ''}>${c.label}</option>`)
    .join('') + `<option value="invest:bad" ${bad ? 'selected' : ''}>${tr('بدهی بد → آزادی مالی')}</option>`;
}

/* ── اقلامِ خریدِ قسطی ───────────────────────────────────────────────────────
   هر قلم یک «قیمت نقدی» دارد و جمعشان همان قیمت نقدیِ خرید است. مبلغ هر قسط
   (و پیش‌پرداخت) به نسبتِ همین قیمت‌ها بین اقلام و پاکت‌هایشان پخش می‌شود؛ پس
   سود/مازاد هم خودکار به همان نسبت تقسیم می‌شود. سندِ هر قسط یک «فاکتور» است. */
let plLines = [];
function plNum(x) { const n = Number(x); return isFinite(n) ? n : 0; }
function plLineSum(lines) { return (lines || []).reduce((s, l) => s + plNum(l.amount), 0); }
function plLineLive() { return plLines.filter((l) => plNum(l.amount) > 0); }
function plSubOptions(cat, sel) {
  return `<option value="">${tr('بدون زیرشاخه')}</option>` +
    subsFor(cat || 'need').map((x) => `<option value="${x.id}" ${x.id === sel ? 'selected' : ''}>${subLabel(x.id)}</option>`).join('');
}
function plCatSelect(l) {
  const cat = l.cat || 'need';
  return CATS.filter((c) => !c.loan).map((c) => `<option value="${c.id}" ${c.id === cat ? 'selected' : ''}>${c.label}</option>`).join('');
}
function plLineCard(l) {
  const cat = l.cat || 'need';
  return `<div class="inv-line" data-id="${l.id}">
    <div class="field" style="margin-bottom:8px"><label>${tr('نام قلم')}</label>
      <input class="input" id="pllName_${l.id}" placeholder="${tr('مثلاً یخچال')}" value="${esc(l.name || '')}" oninput="plSyncLine('${l.id}')"></div>
    <div class="row">
      <div class="col field"><label>${tr('قیمت واحد')}</label>
        <input class="input" id="pllPrice_${l.id}" type="number" step="any" inputmode="decimal" min="0" value="${l.unitPrice || ''}" oninput="plSyncLine('${l.id}','p')"></div>
      <div class="col field"><label>${tr('مقدار')}</label>
        <input class="input" id="pllQty_${l.id}" type="number" step="any" inputmode="decimal" min="0" value="${l.qty || ''}" oninput="plSyncLine('${l.id}','q')"></div>
    </div>
    <div class="row">
      <div class="col field"><label>${tr('واحد')}</label>
        <input class="input" id="pllUnit_${l.id}" placeholder="${tr('عدد / کیلو')}" value="${esc(l.unit || '')}"></div>
      <div class="col field"><label>${tr('مبلغ این قلم (نقدی)')}</label>
        <input class="input" id="pllAmt_${l.id}" type="number" step="any" inputmode="decimal" min="0" value="${l.amount || ''}" oninput="plSyncLine('${l.id}','a')"></div>
    </div>
    <div class="row">
      <div class="col field"><label>${tr('پاکت')}</label>
        <select class="input" id="pllCat_${l.id}" onchange="plLineCatChanged('${l.id}')">${plCatSelect(l)}</select></div>
      <div class="col field"><label>${tr('زیرشاخه')}</label>
        <select class="input" id="pllSub_${l.id}" onchange="plSyncLine('${l.id}')">${plSubOptions(cat, l.sub || '')}</select></div>
    </div>
    <button type="button" class="btn sm danger" style="margin:2px 0 0" onclick="plRemoveLine('${l.id}')">${tr('حذف این قلم')}</button>
  </div>`;
}
export function plRenderLines() {
  const box = document.getElementById('plLines');
  if (!box) return;
  box.innerHTML = plLines.length
    ? plLines.map(plLineCard).join('')
    : `<div class="small muted" style="margin-bottom:8px">${tr('هنوز قلمی نیست؛ اگر این خرید چند کالا دارد هر کدام را با قیمت نقدی‌اش اضافه کن.')}</div>`;
  plHint();
}
function plHint() {
  const box = document.getElementById('plLinesHint');
  if (!box) return;
  const n = plLineLive().length;
  const sum = plLineSum(plLines);
  box.innerHTML = n
    ? tr('{n} قلم · جمعِ نقدی {v}', { n: toFa(n), v: '<b>' + esc(fmt(sum)) + '</b>' }) + ' — ' + esc(tr('مبلغ هر قسط به نسبتِ همین قیمت‌ها بین اقلام و پاکت‌ها پخش می‌شود (سود هم به همان نسبت).'))
    : '';
  plCashSync();
}
function plCashSync() {
  const cash = document.getElementById('plCash');
  if (!cash) return;
  if (plLines.length) {
    const sum = plLineSum(plLines);
    cash.value = sum ? String(Math.round(sum * 100) / 100) : '';
    cash.readOnly = true;
  } else {
    cash.readOnly = false;
  }
}
export function plAddLine(catId) {
  readPlLines();
  const l = { id: uid(), name: '', unitPrice: '', qty: '', unit: '', amount: 0, cat: typeof catId === 'string' ? catId : 'need', sub: '' };
  plLines.push(l);
  plRenderLines();
  const el = document.getElementById('pllName_' + l.id);
  if (el) el.focus();
}
export function plRemoveLine(id) {
  readPlLines();
  plLines = plLines.filter((l) => l.id !== id);
  plRenderLines();
  plRecalc();
}
function readPlLines() {
  plLines.forEach((l) => {
    const g = (sfx) => document.getElementById('pll' + sfx + '_' + l.id);
    const name = g('Name'), price = g('Price'), qty = g('Qty'), unit = g('Unit'), amt = g('Amt'), cat = g('Cat'), sub = g('Sub');
    if (name) l.name = name.value;
    if (price) l.unitPrice = price.value;
    if (qty) l.qty = qty.value;
    if (unit) l.unit = unit.value;
    if (amt) l.amount = parseFloat(amt.value) || 0;
    if (cat) l.cat = cat.value;
    if (sub) l.sub = sub.value;
  });
}
export function plSyncLine(id, src) {
  const l = plLines.find((x) => x.id === id);
  if (!l) return;
  const g = (sfx) => document.getElementById('pll' + sfx + '_' + id);
  if (g('Name')) l.name = g('Name').value;
  if (g('Price')) l.unitPrice = g('Price').value;
  if (g('Qty')) l.qty = g('Qty').value;
  if (g('Unit')) l.unit = g('Unit').value;
  if (g('Amt')) l.amount = parseFloat(g('Amt').value) || 0;
  if (g('Cat')) l.cat = g('Cat').value;
  if (g('Sub')) l.sub = g('Sub').value;
  // قیمت × مقدار = مبلغ (فقط وقتی یکی از آن دو عوض شود؛ مبلغ همیشه قابلِ نوشتن است)
  if (src === 'p' || src === 'q') {
    const pr = parseFloat(l.unitPrice) || 0;
    const q = parseFloat(l.qty) || 0;
    if (pr > 0 && q > 0) {
      l.amount = Math.round(pr * q * 100) / 100;
      const amt = g('Amt');
      if (amt) amt.value = String(l.amount);
    }
  }
  plHint();
}
export function plLineCatChanged(id) {
  const l = plLines.find((x) => x.id === id);
  if (!l) return;
  const sel = document.getElementById('pllCat_' + id);
  if (sel) l.cat = sel.value;
  if (!subsFor(l.cat || 'need').some((x) => x.id === l.sub)) l.sub = '';
  const sub = document.getElementById('pllSub_' + id);
  if (sub) sub.innerHTML = plSubOptions(l.cat, l.sub || '');
}

export function openPlanForm(p, opts) {
  editingId = p ? p.id : null;
  const pre = (!p && opts && opts.prefill) || {};
  plSub = p ? p.sub || '' : '';
  window.plFirstTouched = false;
  const act = state.accounts.filter((x) => !x.archived);
  if (!act.length) {
    toast(tr('اول یک حساب بساز'));
    return;
  }
  F.kind = p ? p.kind : (pre.lines && pre.lines.length ? 'purchase' : 'loan');
  F.mode = p ? p.mode || 'equal' : 'equal';
  const kind = F.kind;
  const isPur = kind === 'purchase';
  plLines = p && Array.isArray(p.lines)
    ? p.lines.map((l) => Object.assign({}, l))
    : (pre.lines || []).map((l) => Object.assign({ id: uid(), name: '', qty: '', unit: '', unitPrice: '', amount: 0, cat: 'need', sub: '' }, l));
  const acc = p ? p.accountId : pre.accountId || act[0].id;
  // طرحِ اقساط می‌تواند مشترک باشد: سهمش بین اعضای خانواده پخش می‌شود
  // (سهم‌بندیِ طرحِ قبلی نباید به این طرح نشت کند)
  resetPlanSplit();
  setPlanShared(!!(p && p.shared), p);
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${p ? tr('ویرایش مشخصات') : isPur ? tr('خریدِ قسطی') : tr('وام جدید')}</h2>
    ${isPur ? `<div class="hint" style="margin-bottom:10px">${tr('اقلام را با قیمتِ نقدی بنویس؛ هر قسط و پیش‌پرداخت به همان نسبت بین اقلام و پاکت‌ها پخش می‌شود و سندِ هر قسط یک فاکتور است.')}</div>` : ''}
    <div class="field"><label>${tr('عنوان')}</label>
      <input class="input" id="plTitle" placeholder="${isPur ? tr('مثلاً خرید خانه') : tr('مثلاً وام مسکن')}" value="${p ? esc(p.title) : esc(pre.title || '')}"></div>

    <div id="plLoanBox" style="${kind === 'loan' ? '' : 'display:none'}">
      <div class="row">
        <div class="col field"><label>${tr('مبلغ دریافتی (اصل وام)')}</label>
          <input class="input" id="plPrincipal" type="number" inputmode="numeric" placeholder="${tr('مثلاً 100000000')}" value="${p && p.principal ? p.principal : ''}"></div>
        <div class="col field"><label>${tr('تاریخ دریافت')}</label>
          <input class="input" id="plStart" type="date" value="${p ? p.startISO : todayISO()}" onchange="plStartChanged(this.value)"></div>
        <div class="col field" style="flex:0 0 30%"><label>${tr('ساعت (اختیاری)')}</label>
          <input class="input" id="plStartTime" type="time" dir="ltr" value="${p && p.disburseTime ? p.disburseTime : ''}" placeholder="${tr('الان')}"></div>
      </div>
      <div class="field"><label>${tr('واریز اصل وام به حساب')} ${infoTip(tr('فقط اگر همین الان وام گرفته‌ای و هنوز موجودی‌اش را در حساب وارد نکرده‌ای، حساب را انتخاب کن. برای وام‌های قدیمی که پولش الان در حساب‌هایت هست «ثبت نشود» بماند وگرنه دوبار حساب می‌شود.'))}</label>
        ${apickHtml({ id: 'plDisburseAcc', selected: (p && p.disburseAccountId) || '', allowNone: true, noneLabel: tr('ثبت نشود — پول قبلاً در حسابم هست'), onchange: 'plRecalc()', title: tr('واریز اصل وام به کدام حساب؟') })}
        <div class="hint" id="plDisburseHint" style="margin-top:6px;display:none"></div>
      </div>
    </div>

    ${(p && p.lines && p.lines.length) ? `<div class="hint" style="margin-bottom:10px">${icon('receipt')} ${tr('اقلام این خرید')} (${toFa(p.lines.length)} ${tr('قلم')}) — ${tr('از جزئیاتِ طرح، دکمهٔ «اقلام»')}</div>` : ''}
    <div class="field"><label>${isPur ? tr('هر قسط از کدام حساب و پاکت؟ (پاکتِ پیش‌فرض)') : tr('هر قسط از کدام حساب و پاکت؟')} ${infoTip(tr('پرداخت قسط خرجِ واقعی ماه است و از بودجهٔ همان پاکت کم می‌شود.'))}</label>
      <div class="row">
        ${apickHtml({ id: 'plAcc', selected: acc, compact: true, wrapClass: 'col', title: tr('هر قسط از کدام حساب؟') })}
        <select class="input col" id="plCat" onchange="plCatChanged()">${catOptions(p ? (p.badDebt ? 'invest:bad' : p.cat) : (pre.cat || ''))}</select>
      </div>
      <div id="plSubWrap" style="margin-top:8px">${p && p.cat ? subChipsHtml(p.cat, p.sub || '', 'plPickSub') : ''}</div>
    </div>

    <button type="button" class="btn block ${isPlanShared() ? 'primary on' : ''}" id="plSharedBtn" style="margin:-2px 0 12px" onclick="planSharedToggle()">${icon('user')} ${tr('این قسط‌ها مشترک است')} <span class="small muted">· ${tr('سهمش بین اعضای خانواده پخش شود')}</span></button>
    <div id="plSharedWrap" style="margin:-6px 0 12px"></div>

    ${p ? '' : `
    <div class="divider"></div>
    <h3 style="margin-bottom:10px;display:flex;align-items:center">${tr('جدول اقساط')} ${infoTip(tr('این فقط نقطهٔ شروع است؛ بعداً هر ردیف را جدا می‌توانی عوض کنی (مبلغ، تاریخ، سود، جریمه).'))}</h3>
    <div id="plModeBox" style="${kind === 'loan' ? '' : 'display:none'}">
      <div class="seg" style="margin-bottom:12px">
        <button type="button" class="${F.mode === 'equal' ? 'on' : ''}" onclick="plSetMode('equal')">${tr('اقساط مساوی')}</button>
        <button type="button" class="${F.mode === 'periodic' ? 'on' : ''}" onclick="plSetMode('periodic')">${tr('اصل ماهانه + سود دوره‌ای')}</button>
      </div>
    </div>
    <div id="plPurchaseBox" style="${isPur ? '' : 'display:none'}">
      <div class="field"><label>${tr('اقلام این خرید')}</label>
        <div id="plLines"></div>
        <button type="button" class="btn sm" style="margin:2px 0 8px" onclick="plAddLine()">${icon('plus')} ${tr('افزودن قلم')}</button>
        <div class="hint" id="plLinesHint"></div>
      </div>
      <div class="field"><label>${tr('قیمت نقدی (اختیاری، برای مقایسه)')}</label>
        <input class="input" id="plCash" type="number" inputmode="numeric" placeholder="${tr('مثلاً 40000000')}" value="${p && p.cashPrice ? p.cashPrice : ''}" oninput="plRecalc()"></div>
      <div class="row">
        <div class="col field"><label>${tr('پیش‌پرداخت')}</label>
          <input class="input" id="plDown" type="number" inputmode="numeric" placeholder="0"></div>
        <div class="col field"><label>${tr('تاریخ خرید')}</label>
          <input class="input" id="plBuyDate" type="date" value="${pre.dateISO || todayISO()}" onchange="plStartChanged(this.value)"></div>
      </div>
      <label class="row" style="gap:8px;align-items:center;margin:-4px 0 12px;font-size:var(--fs-sm)"><input type="checkbox" id="plDownPaid" checked> ${tr('پیش‌پرداخت را الان از حساب کم کن')} ${infoTip(tr('پیش‌پرداخت در هر حالت «پرداخت‌شده» ثبت می‌شود. اگر قبلاً پرداختش کرده‌ای و از موجودی فعلی‌ات رفته، تیک را بردار تا دوباره از حساب کم نشود.'))}</label>
    </div>
    <div class="row">
      <div class="col field"><label>${tr('مدت (ماه)')}</label>
        <input class="input" id="plCount" type="number" inputmode="numeric" placeholder="${tr('مثلاً 36')}" oninput="plRecalc()"></div>
      <div class="col field" id="plRateBox" style="${kind === 'loan' ? '' : 'display:none'}"><label>${tr('نرخ سود سالانه ٪ (اختیاری)')}</label>
        <input class="input" id="plRate" type="number" inputmode="decimal" step="any" placeholder="${tr('مثلاً 23')}" oninput="plRecalc(true)"></div>
    </div>
    <div class="field"><label><span id="plPerLbl">${kind === 'loan' && F.mode === 'periodic' ? tr('اصل هر ماه') : tr('مبلغ هر قسط')}</span>${kind === 'loan' ? infoTip(tr('با نرخ سود پیشنهاد می‌شود؛ عدد قرارداد بانک را هر وقت خواستی جایگزین کن.')) : ''}</label>
      <input class="input" id="plPer" type="number" inputmode="numeric" placeholder="${tr('مثلاً 15000000')}" oninput="plPerTouched=true;plRecalc()"></div>
    <div id="plEqualBox" style="${kind === 'loan' && F.mode === 'equal' ? '' : 'display:none'}">
      <div class="field"><label>${tr('سودِ داخل هر قسط')} ${infoTip(tr('با نرخ سود خودکار پر می‌شود (تقسیم ساده). مثلاً قسط ۱۵ میلیون که ۲ میلیونش سود است.'))}</label>
        <input class="input" id="plPerInt" type="number" inputmode="numeric" placeholder="${tr('مثلاً 2000000')}" oninput="plIntTouched=true;plRecalc()"></div>
    </div>
    <div id="plPeriodicBox" style="${kind === 'loan' && F.mode === 'periodic' ? '' : 'display:none'}">
      <div class="row">
        <div class="col field"><label>${tr('سود هر دوره')}</label>
          <input class="input" id="plPeriodInt" type="number" inputmode="numeric" placeholder="${tr('مثلاً 24000000')}" oninput="plIntTouched=true;plRecalc()"></div>
        <div class="col field"><label>${tr('هر چند ماه یک‌بار؟')}</label>
          <input class="input" id="plEvery" type="number" inputmode="numeric" value="12" oninput="plRecalc()"></div>
      </div>
    </div>
    <div class="field" id="plFirstBox"><label>${tr('تاریخ اولین قسط')} ${infoTip(tr('پیش‌فرض: همان روزِ ماه بعد از تاریخ دریافت/خرید. اگر قرارداد چیز دیگری می‌گوید عوضش کن؛ بقیهٔ قسط‌ها هر ماه همین روز می‌افتند.'))}</label>
      <input class="input" id="plFirst" type="date" value="${addJMonths(todayISO(), 1)}" onchange="plFirstTouched=true"></div>
    <div class="field"><label>${tr('قسط‌های پرداخت‌شدهٔ قبلی')} ${infoTip(tr('برای وام‌های در جریان. این‌ها فقط تیک می‌خورند؛ تراکنشی ساخته نمی‌شود و از حسابی کم نمی‌شود — چون آن پرداخت‌ها قبلاً از موجودی فعلی‌ات رفته‌اند.'))}</label>
      <input class="input" id="plPrepaid" type="number" inputmode="numeric" value="0" oninput="plRecalc()"></div>
    <div class="hint" id="plSummary" style="margin-bottom:12px"></div>`}

    <div class="field"><label>${tr('توضیح (اختیاری)')}</label>
      <input class="input" id="plNote" value="${p ? esc(p.note || '') : ''}"></div>
    <button class="btn primary block" onclick="savePlan()">${p ? tr('ذخیره') : tr('ساخت جدول اقساط')}</button>
    ${p ? `<button class="btn danger block" style="margin-top:8px" onclick="delPlan('${p.id}')">${tr('حذف کامل این طرح')}</button>` : ''}
  `);
  if (isPur) { plRenderLines(); plCashSync(); }
  if (!p) plRecalc();
  paintPlanShared();
}

// سازگاری: کلیدِ «وام/خرید قسطی» از فرم برداشته شد (خریدِ قسطی از فرمِ تراکنش می‌آید)،
// ولی این تابع می‌ماند تا کدهای قدیمی و آزمون‌ها نشکنند.
export function plSetKind(k) {
  F.kind = k;
  const seg = document.getElementById('plKind');
  if (seg) seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.k === k));
  const show = (id, on) => {
    const el = document.getElementById(id);
    if (el) el.style.display = on ? '' : 'none';
  };
  show('plLoanBox', k === 'loan');
  show('plModeBox', k === 'loan');
  show('plPurchaseBox', k === 'purchase');
  show('plRateBox', k === 'loan');
  plPerTouched = false;
  plIntTouched = false;
  show('plEqualBox', k === 'loan' && F.mode === 'equal');
  show('plPeriodicBox', k === 'loan' && F.mode === 'periodic');
  const t = document.getElementById('plTitle');
  if (t) t.placeholder = k === 'loan' ? tr('مثلاً وام مسکن') : tr('مثلاً خرید خانه');
  plRecalc();
}

export function plSetMode(m) {
  F.mode = m;
  document.querySelectorAll('#plModeBox .seg button').forEach((b, i) => b.classList.toggle('on', (i === 0 && m === 'equal') || (i === 1 && m === 'periodic')));
  const eq = document.getElementById('plEqualBox');
  const pe = document.getElementById('plPeriodicBox');
  if (eq) eq.style.display = m === 'equal' ? '' : 'none';
  if (pe) pe.style.display = m === 'periodic' ? '' : 'none';
  const l = document.getElementById('plPerLbl');
  if (l) l.textContent = m === 'periodic' ? tr('اصل هر ماه') : tr('مبلغ هر قسط');
  plPerTouched = false;
  plIntTouched = false;
  plRecalc();
}
function v(id) {
  const el = document.getElementById(id);
  return el ? Number(el.value) || 0 : 0;
}
let plPerTouched = false;
let plIntTouched = false;
function setVal(id, val) {
  const el = document.getElementById(id);
  if (el) el.value = val ? String(Math.round(val / 1000) * 1000) : '';
}
// فرمول ساده: سود کل = اصل × نرخ سالانه × (ماه ÷ ۱۲)؛ قسط = (اصل + سود) ÷ ماه
export function plRecalc(fromRate) {
  const box = document.getElementById('plSummary');
  if (!box) return;
  const count = v('plCount');
  const rate = v('plRate');
  const principal0 = v('plPrincipal');
  // پیشنهاد خودکار از نرخ (تا وقتی کاربر دستی چیزی ننوشته)
  if (F.kind === 'loan' && count > 0 && principal0 > 0 && rate > 0) {
    const totalInt = principal0 * (rate / 100) * (count / 12);
    if (F.mode === 'equal') {
      if (!plPerTouched || fromRate) setVal('plPer', (principal0 + totalInt) / count);
      if (!plIntTouched || fromRate) setVal('plPerInt', totalInt / count);
    } else {
      const every = v('plEvery') || 12;
      if (!plPerTouched || fromRate) setVal('plPer', principal0 / count);
      if (!plIntTouched || fromRate) setVal('plPeriodInt', principal0 * (rate / 100) * (every / 12));
    }
  }
  const per = v('plPer');
  if (F.kind === 'purchase') plCashSync();
  if (!count || !per) {
    box.textContent = tr('مدت و مبلغ قسط را بنویس تا خلاصه را ببینی.');
    return;
  }
  let principal = 0, interest = 0, extra = '', markup = 0;
  if (F.kind === 'purchase') {
    const down = v('plDown');
    principal = down + count * per; // کل بازپرداخت خرید قسطی = پیش‌پرداخت + اقساط
    extra = down ? ' (' + tr('پیش‌پرداخت') + ' ' + fmtShort(down) + ' + ' : ' (';
    extra += toFa(count) + ' × ' + fmtShort(per) + ')';
    const cash = v('plCash');
    if (cash > 0 && principal > cash) markup = principal - cash;
    const ln = plLineLive().length;
    if (ln) extra += '<br>' + tr('{n} قلم؛ سود و پیش‌پرداخت به نسبتِ قیمتِ اقلام بین پاکت‌ها پخش می‌شود.', { n: toFa(ln) });
  } else if (F.mode === 'equal') {
    const pi = v('plPerInt');
    principal = count * (per - pi);
    interest = count * pi;
  } else {
    const every = v('plEvery') || 12;
    principal = count * per;
    interest = Math.floor(count / every) * v('plPeriodInt');
  }
  const pre = v('plPrepaid');
  const yrs = count / 12;
  const eff = F.kind === 'loan' && principal > 0 && yrs > 0 ? (interest / principal / yrs) * 100 : 0;
  const total = principal + interest;
  box.innerHTML =
    `${tr('کل بازپرداخت:')} <b>${fmt(total)}</b>${extra}` +
    (interest ? `<br>${tr('از این مبلغ {a} سود است', { a: '<b style="color:var(--orange)">' + fmt(interest) + '</b>' })}${eff ? ' (≈ ' + toFa(eff.toFixed(1).replace('.0', '')) + tr('٪ در سال') + ')' : ''}` : '') +
    (markup ? `<br>${tr('نسبت به نقدی {a} بیشتر می‌پردازی.', { a: '<b style="color:var(--orange)">' + fmt(markup) + '</b>' })}` : '') +
    (F.kind === 'loan' && principal0 > 0 && Math.abs(principal - principal0) > count ? `<br><span style="color:var(--orange)">${tr('جمع اصلِ اقساط ({a}) با مبلغ وام ({b}) یکی نیست؛ اگر عمدی نیست مبلغ قسط را چک کن.', { a: fmtShort(principal), b: fmtShort(principal0) })}</span>` : '') +
    (pre > 0 ? `<br>${toFa(pre)} ${tr('قسط اول پرداخت‌شده تیک می‌خورد؛ ماندهٔ فعلی')} ≈ <b>${fmt(Math.max(0, total - pre * per))}</b>.` : '');
  const dh = document.getElementById('plDisburseHint');
  const da = document.getElementById('plDisburseAcc');
  if (dh && da) {
    const old = pre > 0 || (document.getElementById('plStart') && document.getElementById('plStart').value < todayISO());
    const warn = !!da.value && old;
    dh.style.display = warn ? '' : 'none';
    dh.style.color = warn ? 'var(--red)' : '';
    dh.textContent = warn ? tr('توجه: این وام مربوط به گذشته است؛ با انتخاب حساب، مبلغ وام دوباره به موجودی اضافه می‌شود. اگر پول از قبل در حسابت هست «ثبت نشود» را انتخاب کن.') : '';
  }
}

let plSub = '';
export function plPickSub(btn) {
  const cat = (document.getElementById('plCat').value || 'need').split(':')[0];
  pickSub(btn, cat, (sub) => { plSub = sub; });
}
export function plCatChanged() {
  plSub = '';
  const wrap = document.getElementById('plSubWrap');
  const v = document.getElementById('plCat').value;
  if (v === 'invest:bad') plSub = 'prepay';
  if (wrap) wrap.innerHTML = v ? subChipsHtml(v.split(':')[0], plSub, 'plPickSub') : '';
}
export function savePlan() {
  const title = (document.getElementById('plTitle').value || '').trim();
  if (!title) return toast(tr('عنوان را بنویس'));
  const accountId = document.getElementById('plAcc').value;
  const catRaw = document.getElementById('plCat').value;
  const isPur = F.kind === 'purchase';
  if (isPur) readPlLines();
  const lines = isPur ? plLines.map((l) => ({
    id: l.id || uid(),
    name: String(l.name || '').trim(),
    unitPrice: plNum(l.unitPrice),
    qty: plNum(l.qty) || 1,
    unit: String(l.unit || '').trim(),
    amount: Math.round(plNum(l.amount) * 100) / 100,
    cat: l.cat || 'need',
    sub: l.sub || '',
  })) : [];
  const live = lines.filter((l) => l.amount > 0);
  if (!catRaw && !(isPur && live.length)) return toast(tr('پاکت قسط را انتخاب کن'));
  const badDebt = catRaw === 'invest:bad';
  const cat = catRaw ? catRaw.split(':')[0] : (live[0] ? live[0].cat : 'need');
  const note = (document.getElementById('plNote').value || '').trim();
  const stamp = Date.now();
  // حالتِ مشترک: تگ + سهم‌بندی + پرداخت‌کننده
  // سهمِ ثابت هم به واحدِ پایه ذخیره می‌شود (پیش‌تر از این به واحدِ حساب بود)
  const planShared = isPlanShared();
  const planSplit = planShared
    ? getPlanSplit()
        .filter((x) => x.w > 0 || (x.fixed != null && Number(x.fixed) > 0))
        .map((x) => ({ id: x.id, w: Number(x.w) || 0, fixed: x.fixed != null ? Number(x.fixed) : null }))
    : [];
  const planPayer = planShared ? (getPlanPayer() || '') : '';
  if (planShared && !planSplit.length) return toast(tr('سهم‌کننده انتخاب کن'));

  if (editingId) {
    const p = findPlan(editingId);
    if (!p) return;
    Object.assign(p, { title, accountId, cat, badDebt, sub: plSub || '', note, updatedAt: stamp,
      shared: planShared ? true : false, split: planSplit, payerId: planPayer });
    if (p.kind === 'loan') {
      p.principal = v('plPrincipal');
      p.startISO = document.getElementById('plStart').value || p.startISO;
      p.disburseTime = String((document.getElementById('plStartTime') || {}).value || '').slice(0, 5) || p.disburseTime || '';
      p.disburseAccountId = document.getElementById('plDisburseAcc').value || '';
    } else if (!(p.lines && p.lines.length)) {
      // طرحِ بدونِ اقلام: همان رفتارِ قدیمی؛ «قیمت نقدی» فقط برای مقایسه است
      const cashIn = v('plCash');
      if (cashIn) p.cashPrice = cashIn;
    }
    syncAllTx(p);
    save();
    closeModal();
    render();
    toast(tr('ذخیره شد'));
    openPlanDetail(p.id);
    return;
  }

  const count = v('plCount');
  const per = v('plPer');
  if (!count || count > 600) return toast(tr('مدت را به ماه وارد کن'));
  if (!per) return toast(tr('مبلغ هر قسط را بنویس'));
  const kind = F.kind;
  const p = { id: uid(), kind, mode: F.mode, title, accountId, cat, badDebt, sub: plSub || '', note, createdISO: todayISO(), updatedAt: stamp, rows: [],
    shared: planShared ? true : false, split: planSplit, payerId: planPayer };
  if (kind === 'loan') p.rate = v('plRate') || 0;
  else {
    const cash = live.length ? plLineSum(live) : v('plCash') || 0;
    p.cashPrice = cash;
    if (live.length) p.lines = live; // بدونِ اقلام: همان رفتارِ قدیمی (تراکنشِ ساده)
  }
  if (kind === 'loan') {
    p.principal = v('plPrincipal');
    p.startISO = document.getElementById('plStart').value || todayISO();
    p.disburseTime = String((document.getElementById('plStartTime') || {}).value || '').slice(0, 5) || nowHM();
    p.disburseAccountId = document.getElementById('plDisburseAcc').value || '';
    const perInt = F.mode === 'equal' ? v('plPerInt') : 0;
    p.rows = buildRows({
      mode: F.mode,
      count,
      per: F.mode === 'equal' ? per - perInt : per,
      perInterest: perInt,
      periodInterest: v('plPeriodInt'),
      every: v('plEvery') || 12,
      firstISO: document.getElementById('plFirst').value || addJMonths(p.startISO, 1),
      startISO: p.startISO,
    });
  } else {
    p.startISO = document.getElementById('plBuyDate').value || todayISO();
    p.rows = buildRows({
      mode: 'purchase',
      count,
      per,
      down: v('plDown'),
      downPaid: document.getElementById('plDownPaid').checked,
      startISO: p.startISO,
      firstISO: document.getElementById('plFirst').value || addJMonths(p.startISO, 1),
    });
  }
  // اقساط از قبل پرداخت‌شده: فقط تیک، بدون تراکنش
  let pre = v('plPrepaid');
  for (const r of p.rows) {
    if (pre <= 0) break;
    if (r.kind === 'down') continue;
    r.paidISO = r.dueISO;
    r.noTx = true;
    pre--;
  }
  allPlans().push(p);
  syncAllTx(p);
  save();
  closeModal();
  render();
  haptic(10);
  toast((tr('طرح اقساط ساخته شد') + ' ✓'));
  openPlanDetail(p.id);
}

export function delPlan(id) {
  const p = findPlan(id);
  if (!p) return;
  const linked = (p.rows || []).some((r) => r.txId) || p.disburseTxId;
  askConfirm(linked ? tr('این طرح و همهٔ تراکنش‌های وصل‌شده (واریز، اقساط و برگشتِ پول) حذف شود؟') : tr('این طرح حذف شود؟'), () => {
    state.transactions = state.transactions.filter((x) => !(x.refund && x.cancelOf === p.id));
    removeTx(p.disburseTxId);
    for (const r of p.rows || []) { dropRefundsOfRow(r.txId); removeTx(r.txId); }
    state.installments = allPlans().filter((x) => x.id !== id);
    save();
    closeModal();
    render();
    toast(tr('حذف شد'));
  });
}

// ── پرداخت / لغو پرداخت یک ردیف ──
export function payRow(planId, rowId, opts) {
  const p = findPlan(planId);
  const r = p && (p.rows || []).find((x) => x.id === rowId);
  if (!r) return;
  r.paidISO = (opts && opts.dateISO) || todayISO();
  if (opts && opts.accountId) r.accountId = opts.accountId;
  r.paidTime = (opts && opts.time) || r.paidTime || nowHM();
  r.noTx = false;
  syncRowTx(p, r);
  p.updatedAt = Date.now();
  save();
  render();
  haptic(10);
  toast(rowLabel(p, r) + (' ' + tr('پرداخت شد') + ' ✓'));
  if (document.getElementById('plDetail')) openPlanDetail(planId);
}
export function unpayRow(planId, rowId) {
  const p = findPlan(planId);
  const r = p && (p.rows || []).find((x) => x.id === rowId);
  if (!r) return;
  if (refundsOfRow(r.txId).length) {
    askConfirm(tr('این قسط سندِ برگشتِ پول دارد. با لغوِ پرداخت، برگشت هم پاک می‌شود و پول به حساب برنمی‌گردد. ادامه بدهی؟'), () => {
      dropRefundsOfRow(r.txId);
      unpayRow(planId, rowId);
    });
    return;
  }
  r.paidISO = null;
  r.paidTime = '';
  r.noTx = false;
  syncRowTx(p, r);
  p.updatedAt = Date.now();
  save();
  render();
  toast(tr('پرداخت لغو شد'));
  openPlanDetail(planId);
}

// پرداخت با انتخاب حساب/تاریخ (شیت کوچک)
export function openPayRow(planId, rowId) {
  const p = findPlan(planId);
  const r = p && (p.rows || []).find((x) => x.id === rowId);
  if (!r) return;
  const acc = r.accountId || p.accountId;
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${rowLabel(p, r)}</h2>
    <div class="stat" style="margin-bottom:12px"><div class="lbl">${tr('مبلغ پرداخت')}</div><div class="val">${fmt(rowTotal(r))} <span class="small muted">${curName(baseCur())}</span></div>
      ${r.interest || r.penalty ? `<div class="sub">${tr('اصل')} ${fmt(r.amount)}${r.interest ? (' + ' + tr('سود') + ' ') + fmt(r.interest) : ''}${r.penalty ? (' + ' + tr('جریمه') + ' ') + fmt(r.penalty) : ''}</div>` : ''}</div>
    <div class="field"><label>${tr('از کدام حساب؟')}</label>${apickHtml({ id: 'prAcc', selected: acc, compact: true })}</div>
    <div class="row" style="flex-wrap:nowrap">
      <div class="field col" style="min-width:0"><label>${tr('تاریخ پرداخت')}</label><input class="input" id="prDate" type="date" value="${r.paidISO || todayISO()}"></div>
      <div class="field" style="flex:0 0 34%"><label>${tr('ساعت (اختیاری)')}</label><input class="input" id="prTime" type="time" dir="ltr" value="${r.paidTime || ''}" placeholder="${tr('الان')}"></div>
    </div>
    <div class="field"><label>${tr('جریمهٔ دیرکرد (اختیاری)')}</label><input class="input" id="prPenalty" type="number" inputmode="numeric" value="${r.penalty || ''}" placeholder="0"></div>
    <div class="field"><label>${tr('مبلغ پرداختی')} ${infoTip(tr('اگر کمتر از کل قسط بنویسی، همین مقدار پرداخت‌شده ثبت می‌شود و باقی‌مانده به‌عنوان ردیفی جدا با همان سررسید می‌ماند تا بعداً بپردازی.'))}</label><input class="input" id="prAmount" type="number" inputmode="numeric" value="${rowTotal(r)}"></div>
    <button class="btn primary block" onclick="confirmPayRow('${p.id}','${r.id}')">${icon('check')} ${tr('ثبت پرداخت')}</button>
  `);
}
export function confirmPayRow(planId, rowId) {
  const p = findPlan(planId);
  const r = p && (p.rows || []).find((x) => x.id === rowId);
  if (!r) return;
  r.penalty = v('prPenalty');
  const total = rowTotal(r);
  const paid = v('prAmount');
  if (!(paid > 0)) return toast(tr('مبلغ پرداختی را وارد کن'));
  if (paid > total + 0.5) return toast(tr('بیشتر از مبلغ قسط است؛ اگر لازم است اول ردیف را ویرایش کن'));
  if (paid < total - 0.5) splitRow(p, r, paid);
  closeModal();
  payRow(planId, rowId, { accountId: document.getElementById('prAcc').value, dateISO: document.getElementById('prDate').value, time: String((document.getElementById('prTime') || {}).value || '').slice(0, 5) });
}

// پرداخت جزئی: ردیف فعلی به اندازهٔ مبلغ پرداختی کوچک می‌شود (اول اصل، بعد سود، بعد جریمه)
// و باقی‌مانده به‌عنوان ردیفی جدید با همان سررسید، درست بعد از آن می‌نشیند
function splitRow(p, r, paid) {
  let left = paid;
  const take = (x) => { const t = Math.min(x || 0, left); left -= t; return t; };
  const pa = take(r.amount), pi = take(r.interest), pp = take(r.penalty);
  const rest = { id: uid(), kind: r.kind, dueISO: r.dueISO, amount: (r.amount || 0) - pa, interest: (r.interest || 0) - pi, penalty: (r.penalty || 0) - pp, paidISO: null, part: true };
  r.amount = pa; r.interest = pi; r.penalty = pp; r.part = true;
  const i = p.rows.indexOf(r);
  p.rows.splice(i + 1, 0, rest);
}

// ── ویرایش یک ردیف ──
export function openRowEdit(planId, rowId) {
  const p = findPlan(planId);
  const r = rowId ? (p.rows || []).find((x) => x.id === rowId) : null;
  openModal(`
    <button class="x" onclick="openPlanDetail('${planId}')" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${r ? tr('ویرایش ردیف') : tr('ردیف جدید')}</h2>
    <div class="field"><label>${tr('نوع')}</label>
      <select class="input" id="rwKind">
        <option value="pay" ${!r || r.kind === 'pay' ? 'selected' : ''}>${tr('قسط')}</option>
        <option value="interest" ${r && r.kind === 'interest' ? 'selected' : ''}>${tr('سود (جداگانه)')}</option>
        <option value="down" ${r && r.kind === 'down' ? 'selected' : ''}>${tr('پیش‌پرداخت')}</option>
      </select></div>
    <div class="row">
      <div class="col field"><label>${tr('اصل')}</label><input class="input" id="rwAmount" type="number" inputmode="numeric" value="${r ? r.amount || '' : ''}"></div>
      <div class="col field"><label>${tr('سود')}</label><input class="input" id="rwInterest" type="number" inputmode="numeric" value="${r ? r.interest || '' : ''}"></div>
      <div class="col field"><label>${tr('جریمه')}</label><input class="input" id="rwPenalty" type="number" inputmode="numeric" value="${r ? r.penalty || '' : ''}"></div>
    </div>
    <div class="field"><label>${tr('سررسید')}</label><input class="input" id="rwDue" type="date" value="${r ? r.dueISO : todayISO()}"></div>
    <div class="row" style="flex-wrap:nowrap">
      <div class="field col" style="min-width:0"><label>${tr('تاریخ پرداخت (خالی = پرداخت نشده)')}</label><input class="input" id="rwPaid" type="date" value="${r && r.paidISO ? r.paidISO : ''}"></div>
      <div class="field" style="flex:0 0 34%"><label>${tr('ساعت (اختیاری)')}</label><input class="input" id="rwPaidTime" type="time" dir="ltr" value="${r && r.paidTime ? r.paidTime : ''}" placeholder="${tr('الان')}"></div>
    </div>
    <div class="field"><label>${tr('حساب پرداخت')}</label>${apickHtml({ id: 'rwAcc', selected: (r ? r.accountId || p.accountId : p.accountId) || '', compact: true })}</div>
    <button class="btn primary block" onclick="saveRow('${planId}','${r ? r.id : ''}')">${tr('ذخیره')}</button>
    ${r ? `<button class="btn danger block" style="margin-top:8px" onclick="delRow('${planId}','${r.id}')">${tr('حذف این ردیف')}</button>` : ''}
  `);
}
export function saveRow(planId, rowId) {
  const p = findPlan(planId);
  if (!p) return;
  let r = rowId ? p.rows.find((x) => x.id === rowId) : null;
  if (!r) {
    r = { id: uid() };
    p.rows.push(r);
  }
  r.kind = document.getElementById('rwKind').value;
  r.amount = v('rwAmount');
  r.interest = v('rwInterest');
  r.penalty = v('rwPenalty');
  r.dueISO = document.getElementById('rwDue').value || r.dueISO || todayISO();
  r.paidISO = document.getElementById('rwPaid').value || null;
  const rwTime = String((document.getElementById('rwPaidTime') || {}).value || '').slice(0, 5);
  r.paidTime = r.paidISO ? (rwTime || r.paidTime || nowHM()) : '';
  r.accountId = document.getElementById('rwAcc').value;
  if (r.paidISO) r.noTx = false;
  p.rows.sort((a, b) => a.dueISO.localeCompare(b.dueISO));
  for (const x of p.rows) syncRowTx(p, x); // شماره‌گذاری نشان‌ها بعد از مرتب‌سازی درست بماند
  p.updatedAt = Date.now();
  save();
  render();
  toast(tr('ذخیره شد'));
  openPlanDetail(planId);
}
export function delRow(planId, rowId) {
  const p = findPlan(planId);
  if (!p) return;
  const r = p.rows.find((x) => x.id === rowId);
  if (r) { dropRefundsOfRow(r.txId); removeTx(r.txId); }
  p.rows = p.rows.filter((x) => x.id !== rowId);
  for (const x of p.rows) syncRowTx(p, x); // شماره‌ها بعد از حذف به‌روز شوند
  p.updatedAt = Date.now();
  save();
  render();
  openPlanDetail(planId);
}

// ── انصراف از خریدِ قسطی: پولِ پرداخت‌شده‌ها برمی‌گردد، بقیهٔ اقساط لغو می‌شوند ──
// مثلِ برگشتِ یک تراکنش: پولِ واقعی در حساب می‌نشیند و خرجِ همان ماه کم می‌شود؛ فقط
// این‌جا برای هر قسطِ پرداخت‌شده یک سندِ برگشت ساخته می‌شود تا حسابِ هر ماه دقیق بماند.
let cancellingPlanId = '';
const CANCEL_REASONS = ['انصراف از خرید', 'کالا را پس دادم', 'فروشنده لغو کرد', 'کالا موجود نبود'];

function cancelRoom(p) {
  const st = planStats(p);
  const rows = st.paid.filter((r) => {
    const t = r.txId && state.transactions.find((x) => x.id === r.txId);
    return !!t && (t.amount || 0) - refundedInTxUnit(t) > 0.5;
  });
  // سقفِ هر قسط به پولِ همان تراکنش (مثلِ شیتِ برگشتِ یک تراکنش)
  const caps = rows.map((r) => {
    const t = state.transactions.find((x) => x.id === r.txId);
    return t ? Math.max(0, Math.round(((t.amount || 0) - refundedInTxUnit(t)) * 100) / 100) : 0;
  });
  return { st, rows, caps, total: caps.reduce((a, b) => a + b, 0) };
}

export function openPlanCancel(id) {
  const p = findPlan(id);
  if (!p) return;
  const { st, rows, total } = cancelRoom(p);
  if (!rows.length && !st.unpaid.length) { toast(tr('چیزی برای لغو یا برگشت نیست')); return; }
  cancellingPlanId = id;
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${icon('refund')} ${tr('انصراف از خریدِ قسطی')}</h2>
    <div class="grid2" style="margin-bottom:12px">
      <div class="stat"><div class="lbl">${tr('پرداخت‌شده')}</div><div class="val red">${fmtShort(st.paidSum)}</div><div class="small muted">${tr('قابلِ برگشت')}: ${fmtShort(total)}</div></div>
      <div class="stat"><div class="lbl">${tr('اقساطِ لغونشده')}</div><div class="val">${fmtShort(st.remain)}</div><div class="small muted">${tr('{n} ردیف', { n: toFa(st.unpaid.length) })}</div></div>
    </div>
    <div class="field"><label>${tr('چقدر برگشت؟')} (${esc(curName(baseCur()))}) ${infoTip(tr('بین قسط‌های پرداخت‌شده به نسبت پخش می‌شود؛ برای هر قسط یک سندِ برگشت ثبت می‌شود تا خرجِ همان ماه دقیق درست شود.'))}</label>
      <input class="input" id="pcAmount" type="number" step="any" inputmode="decimal" value="${Math.round(total * 100) / 100}" onfocus="this.select()" oninput="pcPreview()">
      <div class="chips" style="margin-top:8px">
        <button type="button" class="chip" onclick="setPcAmount('${Math.round(total * 100) / 100}')">${tr('همهٔ پرداختی')} · ${esc(fmtShort(total))}</button>
        ${st.interestPaid > 0 ? `<button type="button" class="chip" onclick="setPcAmount('${Math.max(0, Math.round((total - st.interestPaid) * 100) / 100)}')">${tr('به‌جز سود')} · ${esc(fmtShort(Math.max(0, total - st.interestPaid)))}</button>` : ''}
        <button type="button" class="chip" onclick="setPcAmount('')">${icon('edit')} ${tr('مبلغ دلخواه')}</button>
      </div>
      <div class="hint" id="pcHint" style="margin-top:8px"></div>
    </div>
    <div class="field"><label>${tr('به کدام حساب برگشت؟')}</label>${apickHtml({ id: 'pcAcc', selected: p.accountId, compact: true, title: tr('به کدام حساب برگشت؟') })}</div>
    <div class="row" style="flex-wrap:nowrap">
      <div class="field col" style="min-width:0"><label>${tr('تاریخِ برگشت')}</label><input class="input" id="pcDate" type="date" value="${todayISO()}"></div>
      <div class="field" style="flex:0 0 34%"><label>${tr('ساعت (اختیاری)')}</label><input class="input" id="pcTime" type="time" dir="ltr" value="" placeholder="${tr('الان')}"></div>
    </div>
    <div class="field"><label>${tr('دلیل (اختیاری)')}</label>
      <div class="chips" style="margin-bottom:8px">${CANCEL_REASONS.map((r) => `<button type="button" class="chip" onclick="setPcReason('${r}')">${tr(r)}</button>`).join('')}</div>
      <input class="input" id="pcNote" placeholder="${tr('مثلاً: انصراف از خرید')}">
    </div>
    <button class="btn primary block" onclick="savePlanCancel()">${icon('check')} ${tr('ثبتِ انصراف و برگشتِ پول')}</button>
    <p class="small muted" style="margin-top:10px">${tr('اقساطِ باقی‌مانده لغو می‌شوند و دیگر در ماندهٔ اقساط، سررسیدها و یادآوری‌ها نمی‌آیند. قسط‌های پرداخت‌شده سرِ جایشان می‌مانند و سندِ برگشتشان در روزِ خودش دیده می‌شود.')}</p>
  `);
  pcPreview();
}

export function setPcAmount(v) {
  const el = document.getElementById('pcAmount');
  if (!el) return;
  el.value = v === '' || v == null ? '' : String(v);
  if (v === '' || v == null) { try { el.focus(); } catch (e) {} }
  pcPreview();
}
export function setPcReason(r) {
  const el = document.getElementById('pcNote');
  if (!el) return;
  el.value = tr(r);
  try { el.focus(); } catch (e) {}
}
export function pcPreview() {
  const p = findPlan(cancellingPlanId);
  const el = document.getElementById('pcAmount');
  const box = document.getElementById('pcHint');
  if (!p || !el || !box) return;
  const { st, rows, total } = cancelRoom(p);
  const v = parseFloat(el.value) || 0;
  if (!rows.length) { box.innerHTML = esc(tr('قسطِ پرداخت‌شده‌ای نیست؛ فقط اقساطِ باقی‌مانده لغو می‌شوند.')); return; }
  if (!v) { box.innerHTML = esc(tr('مبلغِ برگشت را بنویس؛ می‌تواند کمتر از پرداختی باشد (مثلاً فروشنده جریمه کم کرده).')); return; }
  if (v > total + 0.5) {
    box.innerHTML = `<span style="color:var(--red)">${tr('از پرداختی‌ها بیشتر است؛ حداکثر')} <b>${esc(fmt(total))}</b></span>`;
    return;
  }
  box.innerHTML = tr('{v} برمی‌گردد و از خرجِ ماهِ همان قسط‌ها کم می‌شود؛ {n} ردیفِ باقی‌مانده لغو می‌شود.', { v: esc(fmt(v)), n: toFa(st.unpaid.length) });
}

export function savePlanCancel() {
  const p = findPlan(cancellingPlanId);
  if (!p) { closeModal(); return; }
  const { st, rows, caps, total } = cancelRoom(p);
  const v = parseFloat((document.getElementById('pcAmount') || {}).value);
  if (rows.length && !(v > 0)) { toast(tr('مبلغِ برگشت را بنویس')); return; }
  if (v > total + 0.5) { toast(tr('مبلغِ برگشت از پرداختی‌ها بیشتر است')); return; }
  const accId = (document.getElementById('pcAcc') || {}).value || p.accountId;
  const dateISO = (document.getElementById('pcDate') || {}).value || todayISO();
  const time = String(((document.getElementById('pcTime') || {}).value || '')).slice(0, 5) || nowHM();
  const note = String(((document.getElementById('pcNote') || {}).value || '')).trim();
  // پخشِ مبلغ بین قسط‌ها به نسبتِ جایِ باقی‌ماندهٔ هر قسط (سقف: خودِ آن قسط)
  const shares = new Array(rows.length).fill(0);
  let left = Math.max(0, v);
  for (let guard = 0; guard < 4 && left > 0.005; guard++) {
    const idx = rows.map((r, i) => i).filter((i) => caps[i] - shares[i] > 0.005);
    if (!idx.length) break;
    const roomSum = idx.reduce((s2, i) => s2 + (caps[i] - shares[i]), 0);
    let given = 0;
    idx.forEach((i, k) => {
      const want = k === idx.length - 1 ? left - given : Math.round(((left * (caps[i] - shares[i])) / roomSum) * 100) / 100;
      const take = Math.min(caps[i] - shares[i], Math.max(0, want));
      shares[i] += take;
      given += take;
    });
    left = Math.max(0, left - given);
  }
  const acc = accountById(accId);
  const accRate = rateOf(acc ? acc.currency : baseCur()) || 1;
  let made = 0;
  rows.forEach((r, i) => {
    const share = Math.round(shares[i] * 100) / 100;
    if (!(share > 0)) return;
    const t = state.transactions.find((x) => x.id === r.txId);
    if (!t) return;
    const tRate = rateOf((accountById(t.accountId) || {}).currency) || 1;
    state.transactions.push({
      id: uid(),
      refund: true,
      refundOf: t.id,
      cancelOf: p.id,
      type: 'in',
      cat: null,
      amount: Math.round(((share * tRate) / accRate) * 100) / 100,
      accountId: accId,
      dateISO,
      time,
      month: monthOfISO(dateISO),
      note: note || tr('انصراف از خریدِ قسطی'),
      updatedAt: Date.now(),
    });
    made++;
  });
  p.cancelled = { at: Date.now(), dateISO, reason: note };
  p.updatedAt = Date.now();
  save();
  render();
  closeModal();
  haptic(10);
  toast(tr('انصراف ثبت شد') + (made ? (' · ' + tr('{n} سندِ برگشت', { n: toFa(made) })) : '') + ' ✓');
  openPlanDetail(p.id);
}

// برگشت از انصراف: سندِ برگشت‌های همان انصراف پاک می‌شوند و اقساط برمی‌گردند
export function uncancelPlan(id) {
  const p = findPlan(id);
  if (!p || !p.cancelled) return;
  askConfirm(tr('انصراف لغو شود؟ اقساطِ باقی‌مانده برمی‌گردند و سندِ برگشتِ پولِ این انصراف پاک می‌شود.'), () => {
    state.transactions = state.transactions.filter((x) => !(x.refund && x.cancelOf === p.id));
    delete p.cancelled;
    p.updatedAt = Date.now();
    save();
    render();
    toast(tr('طرح دوباره فعال شد'));
    openPlanDetail(p.id);
  });
}

// «برگشتِ پول» برای یک قسطِ پرداخت‌شده: همان شیتِ برگشتِ تراکنش‌ها
export function rowRefund(planId, rowId) {
  const p = findPlan(planId);
  const r = p && (p.rows || []).find((x) => x.id === rowId);
  if (!r || !r.txId) { toast(tr('این ردیف تراکنش ندارد')); return; }
  import('./forms.js').then((m) => m.openRefundForm(r.txId));
}

// ── اقلامِ خریدِ قسطی: دیدن/جابه‌جایی/کم‌کردن در قیمتِ اقلام، پس دادنِ یک قلم ──
// اگر قلمی را فروشنده پس گرفته، مبلغش در «کم‌کردن» می‌نشیند و از همین حالا روی
// تقسیمِ اقساطِ باقی‌مانده اثر می‌گذارد؛ سندِ برگشتِ هر قسط هم دستی زده می‌شود.
export function openPlanItems(planId) {
  const p = findPlan(planId);
  if (!p) return;
  plLines = (p.lines || []).map((l) => Object.assign({}, l));
  if (!plLines.length) plLines = [{ id: uid(), name: '', unitPrice: '', qty: '', unit: '', amount: 0, cat: p.cat || 'need', sub: p.sub || '' }];
  const post = (p.rows || []).reduce((s, r) => s + rowTotal(r), 0);
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${icon('receipt')} ${tr('اقلامِ «{n}»', { n: esc(p.title) })}</h2>
    <div class="hint" style="margin-bottom:10px">${tr('قیمت‌ها نقدی‌اند؛ سود و پیش‌پرداخت و هر قسط به نسبتِ همین قیمت‌ها بین اقلام و پاکت‌ها پخش می‌شود. کم‌کردنِ قیمتِ یک قلم، سهمِ آن را از اقساطِ بعدی کم می‌کند؛ پس دادنِ پولِ یک قلم را از دکمهٔ همان قسط بزن.')}</div>
    <div id="plLines"></div>
    <button type="button" class="btn sm" style="margin:2px 0 8px" onclick="plAddLine()">${icon('plus')} ${tr('افزودن قلم')}</button>
    <div class="hint" id="plLinesHint" style="margin-bottom:12px"></div>
    <div class="hint" style="margin-bottom:12px">${tr('جمعِ بازپرداخت')} <b>${esc(fmt(post))}</b> · ${tr('قیمت نقدیِ اقلام')} <b>${esc(fmtShort(plLineSum(plLines)))}</b></div>
    <button class="btn primary block" onclick="savePlanItems('${p.id}')">${tr('ذخیرهٔ اقلام')}</button>
  `);
  plRenderLines();
}
// کم‌کردنِ مبلغِ اقلام از اقساطِ باقی‌مانده: به نسبتِ مبلغِ هر ردیف، اول از اصل
// و بعد از سود/جریمه؛ ردیف‌های پرداخت‌شده و ردیفِ پیش‌پرداخت دست نمی‌خورند.
// اگر کم‌کردن از باقی‌ماندهٔ اقساط بیشتر شود، بقیه‌اش به پیش‌پرداخت برمی‌گردد.
function reduceRemainingRows(p, amount) {
  let left = Math.max(0, Math.round(amount * 100) / 100);
  const rows = (p.rows || []).filter((r) => !r.paidISO && r.kind !== 'down');
  const room = rows.reduce((s, r) => s + rowTotal(r), 0);
  if (!(room > 0)) return reduceDownRow(p, left);
  const budget = Math.round(Math.min(left, room) * 100) / 100;
  let pot = budget;
  // سهم هر ردیف از همان اول قطعی می‌شود؛ برداشت‌ها از همان سهم است (نه از سهمِ بقیه)
  const shares = rows.map((r, k) => {
    if (k === rows.length - 1) return Math.round(pot * 100) / 100;
    const s2 = Math.round(budget * (rowTotal(r) / room) * 100) / 100;
    pot = Math.round((pot - s2) * 100) / 100;
    return s2;
  });
  rows.forEach((r, k) => {
    let take = shares[k];
    if (!(take > 0)) return;
    const fromAmount = Math.min(r.amount || 0, take);
    r.amount = Math.round(((r.amount || 0) - fromAmount) * 100) / 100;
    take = Math.round((take - fromAmount) * 100) / 100;
    const fromInt = Math.min(r.interest || 0, take);
    r.interest = Math.round(((r.interest || 0) - fromInt) * 100) / 100;
    take = Math.round((take - fromInt) * 100) / 100;
    const fromPen = Math.min(r.penalty || 0, take);
    r.penalty = Math.round(((r.penalty || 0) - fromPen) * 100) / 100;
  });
  left = Math.round((left - budget) * 100) / 100;
  if (left > 0.005) reduceDownRow(p, left);
  return Math.round((amount - left) * 100) / 100;
}
// پیش‌پرداختِ پرداخت‌نشده (تیک‌نخورده) هم اگر کم‌کردن از اقساط بیشتر بود کم می‌شود
function reduceDownRow(p, amount) {
  const d = (p.rows || []).find((r) => r.kind === 'down' && !r.paidISO);
  if (!d || !(amount > 0)) return 0;
  d.amount = Math.max(0, Math.round(((d.amount || 0) - amount) * 100) / 100);
  return amount;
}

export function savePlanItems(planId) {
  const p = findPlan(planId);
  if (!p) return;
  readPlLines();
  const lines = plLines.map((l) => ({
    id: l.id || uid(),
    name: String(l.name || '').trim(),
    amount: Math.round(plNum(l.amount) * 100) / 100,
    cat: l.cat || 'need',
    sub: l.sub || '',
  })).filter((l) => l.name || l.amount > 0);
  if (!lines.length) { toast(tr('دست‌کم یک قلم را با قیمت بنویس')); return; }
  if (lines.some((l) => !l.name)) { toast(tr('نام هر قلم را بنویس')); return; }
  const oldCash = plLineSum(p.lines || []);
  p.lines = lines;
  const newCash = plLineSum(lines);
  // ارزان‌تر شدنِ اقلام = همان مبلغ از اقساطِ باقی‌مانده (به نسبت) کم می‌شود؛
  // قسط‌های پرداخت‌شده دست نمی‌خورند (پولشان داده شده).
  const cut = Math.round((oldCash - newCash) * 100) / 100;
  let shaved = 0;
  if (cut > 0.005 && !p.cancelled) shaved = reduceRemainingRows(p, cut);
  for (const r of p.rows || []) syncRowTx(p, r);
  p.cashPrice = newCash;
  p.updatedAt = Date.now();
  save();
  closeModal();
  render();
  haptic(10);
  toast(tr('اقلام ذخیره شد') + ' ✓' + (shaved > 0.005 ? ' · ' + tr('{v} از اقساطِ باقی‌مانده کم شد', { v: fmtShort(shaved) }) : ''));
  openPlanDetail(p.id);
}

// یک قلم از همان قسطِ پرداخت‌شده پس داده شد: شیتِ برگشتِ قلم از فرمِ تراکنش‌ها می‌آید
// (یک پیاده‌سازی برای فاکتورِ عادی و قسط)، ولی بعد از ثبت به جزئیاتِ همین طرح برمی‌گردیم.
export function openItemRefund(planId, rowId) {
  const p = findPlan(planId);
  const r = p && (p.rows || []).find((x) => x.id === rowId);
  const t = r && state.transactions.find((x) => x.id === r.txId);
  if (!p || !r || !t) { toast(tr('این ردیف تراکنش ندارد')); return; }
  if (!t.lines || !t.lines.length) { toast(tr('این قسط اقلام ندارد')); return; }
  import('./forms.js').then((m) => m.openLineRefund(t.id, { planId: p.id }));
  if (document.getElementById('plDetail')) closeModal();
}

// ── جزئیات یک طرح ──
export function openPlanDetail(id) {
  const p = findPlan(id);
  if (!p) return;
  const st = planStats(p);
  const pct = st.total > 0 ? Math.round((st.paidSum / st.total) * 100) : 0;
  let payN = 0;
  const rows = st.rows
    .slice()
    .sort((a, b) => a.dueISO.localeCompare(b.dueISO))
    .map((r) => {
      if (r.kind === 'pay') payN++;
      const n = daysUntil(r.dueISO);
      const late = !r.paidISO && n < 0;
      const soon = !r.paidISO && n >= 0 && n <= 3;
      const lbl = r.kind === 'down' ? tr('پیش‌پرداخت') : r.kind === 'interest' ? tr('سود دوره') : (tr('قسط') + ' ') + toFa(payN);
      const sub = r.paidISO
        ? (tr('پرداخت شد') + ' ') + fmtDate(r.paidISO) + (r.paidTime ? ' · ' + toFa(r.paidTime) : '') + (r.noTx ? (' · ' + tr('بدون تراکنش')) : '')
        : late
          ? ('<span style="color:var(--red)">' + tr('عقب‌افتاده') + ' · ') + fmtDate(r.dueISO) + '</span>'
          : (soon ? '<span style="color:var(--orange)">' : '') + (tr('سررسید') + ' ') + fmtDate(r.dueISO) + (soon ? '</span>' : '');
      const parts = [];
      if (r.interest) parts.push((tr('سود') + ' ') + fmtShort(r.interest));
      if (r.penalty) parts.push((tr('جریمه') + ' ') + fmtShort(r.penalty));
      if (p.lines && p.lines.length) parts.push(toFa(p.lines.length) + ' ' + tr('قلم'));
      const rt = state.transactions.find((x) => x.id === r.txId);
      const rBack = rt ? refundedInTxUnit(rt) : 0;
      const rFull = rt && isReversed(rt);
      // پاکتِ قرض/امانت خرج نیست، پس برگشتِ پول هم معنا ندارد
      const canBack = !!rt && rt.cat !== LOAN_CAT && !rFull;
      if (rBack > 0) parts.push((tr('برگشت') + ' ') + fmtShort(rBack));
      if (rFull) parts.push(tr('خرج حساب نمی‌شود'));
      return `<div class="item" style="min-height:56px;${r.paidISO ? 'opacity:.7' : ''}">
        <div class="ic" style="background:${r.paidISO ? 'var(--green-soft)' : late ? 'var(--red-soft)' : 'var(--card2)'};color:${r.paidISO ? 'var(--green)' : late ? 'var(--red)' : 'var(--muted)'}">${icon(r.paidISO ? 'check' : r.kind === 'interest' ? 'coin' : 'calendar')}</div>
        <div class="mid" onclick="openRowEdit('${p.id}','${r.id}')">
          <div class="t1">${lbl}${parts.length ? ' <span class="badge">' + parts.join(' · ') + '</span>' : ''}</div>
          <div class="t2">${sub}</div>
        </div>
        <div class="amt-col">
          <div class="amt ${r.paidISO ? '' : 'out'}"${rFull ? ' style="text-decoration:line-through;opacity:.65"' : ''}>${fmt(rowTotal(r))}</div>
          ${r.paidISO
            ? (canBack
              ? `<button class="btn sm" style="margin-top:4px;color:var(--green)" onclick="rowRefund('${p.id}','${r.id}')">${icon('refund')} ${tr('برگشت')}</button>
                 ${(p.lines && p.lines.length) ? `<button class="btn sm" style="margin-top:4px;color:var(--orange)" onclick="openItemRefund('${p.id}','${r.id}')">${tr('یک قلم')}</button>` : ''}
                 <button class="btn sm" style="margin-top:4px" onclick="unpayRow('${p.id}','${r.id}')">${tr('لغو پرداخت')}</button>`
              : `<button class="btn sm" style="margin-top:4px" onclick="unpayRow('${p.id}','${r.id}')">${tr('لغو')}</button>`)
            : `<button class="btn sm primary" style="margin-top:4px" onclick="openPayRow('${p.id}','${r.id}')">${tr('پرداخت')}</button>`}
        </div>
      </div>`;
    })
    .join('');
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <div id="plDetail">
    <h2>${esc(p.title)} <span class="badge">${p.kind === 'loan' ? tr('وام') : tr('خرید قسطی')}</span>${p.shared ? ` <span class="badge" style="color:var(--blue)">${icon('user')} ${tr('مشترک')}</span>` : ''}${st.cancelled ? ` <span class="badge" style="color:var(--red)">${tr('انصراف داده شد')}</span>` : ''}</h2>
    ${p.shared ? `<div class="hint" style="margin-bottom:10px;display:flex;gap:8px;align-items:center;justify-content:space-between">
      <span>${tr('سهمِ خانواده: {n}', { n: planSplitNamesText(p) })}</span>
      <button class="btn sm" style="flex:0 0 auto" onclick="openPlanForm(findPlan('${p.id}'))">${icon('edit')} ${tr('تغییر')}</button>
    </div>` : ''}
    ${st.cancelled ? `<div class="small" style="color:var(--red);margin-bottom:8px">${tr('از این خرید منصرف شده‌ای؛ اقساطِ باقی‌مانده لغو شدند')}${st.refunded ? (' · ' + tr('{v} برگشت داده شد', { v: fmtShort(st.refunded) })) : ''}</div>` : ''}
    <div class="grid2" style="margin-bottom:10px">
      <div class="stat"><div class="lbl">${st.cancelled ? tr('لغوشده') : tr('مانده')}</div><div class="val ${st.cancelled ? 'muted' : 'red'}">${fmtShort(st.cancelled ? st.remainAll : st.remain)}</div></div>
      <div class="stat"><div class="lbl">${tr('پرداختی')}</div><div class="val green">${fmtShort(st.paidSum)}${st.refunded ? ` <span class="small" style="color:var(--green)">(−${fmtShort(st.refunded)})</span>` : ''}</div></div>
    </div>
    <div class="pbar" style="margin:4px 0 6px"><div style="width:${pct}%"></div></div>
    <div class="small muted" style="display:flex;justify-content:space-between;margin-bottom:12px"><span>${tr('{a} از {b} قسط', { a: toFa(st.paid.length), b: toFa(st.rows.length) })}</span>${st.interestAll ? `<span>${tr('سود')} ${fmtShort(st.interestPaid)} ${tr('از')} ${fmtShort(st.interestAll)}</span>` : ''}<span>${toFa(pct)}${'٪'}</span></div>
    ${(p.lines && p.lines.length) ? `<div class="item" style="background:var(--bg2);border-radius:12px;margin-bottom:10px;cursor:pointer" onclick="openPlanItems('${p.id}')">
      <div class="ic" style="background:var(--orange-soft);color:var(--orange)">${icon('receipt')}</div>
      <div class="mid">
        <div class="t1">${tr('اقلام این خرید')} <span class="badge" style="color:var(--orange)">${toFa(p.lines.length)} ${tr('قلم')}</span></div>
        <div class="t2">${tr('قیمت نقدی')} ${fmtShort(plLineSum(p.lines))}${p.cashPrice && Math.abs(p.cashPrice - plLineSum(p.lines)) > 0.5 ? ' · ' + tr('ثبت‌شده') + ' ' + fmtShort(p.cashPrice) : ''} · ${tr('هر قسط به نسبتِ اقلام پخش می‌شود')}</div>
      </div>
      <div class="amt-col"><button class="btn sm" onclick="event.stopPropagation();openPlanItems('${p.id}')">${icon('edit')} ${tr('اقلام')}</button></div>
    </div>` : ''}
    ${p.kind === 'purchase' && !(p.lines && p.lines.length) ? `<div class="hint" style="margin-bottom:10px;display:flex;gap:8px;align-items:center;justify-content:space-between">
      <span>${tr('می‌خواهی این خرید چند قلم داشته باشد تا هر قسط بین پاکت‌ها پخش شود؟')}</span>
      <button class="btn sm" style="flex:0 0 auto" onclick="openPlanItems('${p.id}')">${icon('receipt')} ${tr('اقلام')}</button>
    </div>` : ''}
    <div class="row" style="margin-bottom:12px">
      <button class="btn sm" style="flex:1" onclick="openRowEdit('${p.id}','')">${icon('plus')} ${tr('ردیف')}</button>
      <button class="btn sm" style="flex:1" onclick="openPlanForm(findPlan('${p.id}'))">${icon('edit')} ${tr('مشخصات')}</button>
      <button class="btn sm" style="flex:1;color:${st.cancelled ? 'var(--muted)' : 'var(--red)'}" onclick="${st.cancelled ? `uncancelPlan('${p.id}')` : `openPlanCancel('${p.id}')`}">${icon(st.cancelled ? 'refresh' : 'refund')} ${st.cancelled ? tr('بازگرداندن طرح') : (p.kind === 'loan' ? tr('تسویه/انصراف') : tr('انصراف'))}</button>
    </div>
    <div style="max-height:52vh;overflow:auto">${rows || ('<div class="empty">' + tr('ردیفی نیست.') + '</div>')}</div>
    </div>
  `);
}

// ── کارت هر طرح در صفحهٔ طلب و بدهی ──
function planCard(p) {
  const st = planStats(p);
  const pct = st.total > 0 ? Math.round((st.paidSum / st.total) * 100) : 0;
  const nxt = st.next;
  const n = nxt ? daysUntil(nxt.dueISO) : null;
  const late = !st.done && n !== null && n < 0;
  const soon = !st.done && n !== null && n >= 0 && n <= 7;
  const when = st.cancelled
    ? (st.refunded ? tr('انصراف داده شد') + ' · ' + tr('{v} برگشت', { v: fmtShort(st.refunded) }) : tr('انصراف داده شد'))
    : st.done
    ? tr('تسویه شد')
    : nxt
      ? n < 0 ? toFa(-n) + (' ' + tr('روز عقب‌افتاده')) : n === 0 ? tr('امروز') : n <= 7 ? toFa(n) + (' ' + tr('روز دیگر')) : fmtDate(nxt.dueISO)
      : '';
  const t2 = [p.kind === 'loan' ? tr('وام') : tr('خرید قسطی'), tr('{a} از {b}', { a: toFa(st.paid.length), b: toFa(st.rows.length) })]
    .concat(st.cancelled ? [tr('انصراف داده شد')] : [])
    .concat(nxt && !st.done ? [(tr('قسط بعدی') + ' ') + fmtShort(rowTotal(nxt))] : [])
    .join(' · ');
  return `
    <div class="item" style="${st.done ? 'opacity:.62' : ''}">
      <div class="ic" style="background:${st.cancelled ? 'var(--red-soft)' : late ? 'var(--red-soft)' : st.done ? 'var(--green-soft)' : 'var(--orange-soft)'};color:${st.cancelled ? 'var(--red)' : late ? 'var(--red)' : st.done ? 'var(--green)' : 'var(--orange)'}">${icon(st.cancelled ? 'refund' : p.kind === 'loan' ? 'bank' : 'gift')}</div>
      <div class="mid" onclick="openPlanDetail('${p.id}')">
        <div class="t1">${esc(p.title)}${p.shared ? ` <span class="badge" style="color:var(--blue)">${icon('user')} ${tr('مشترک')}</span>` : ''}</div>
        <div class="t2">${t2}</div>
        <div class="pbar" style="height:4px;margin:8px 0 0"><div style="width:${pct}%;background:${late ? 'var(--red)' : 'var(--accent)'}"></div></div>
      </div>
      <div class="amt-col">
        <div class="amt ${st.done ? '' : 'out'}">${st.done ? fmtShort(st.total) : fmtShort(st.remain)}</div>
        <div class="bal">${st.cancelled ? tr('انصراف') : st.done ? tr('پرداخت‌شده') : tr('مانده')}</div>
        ${nxt && !st.done && n <= 7 ? `<button class="btn sm ${late ? 'primary' : ''}" style="margin-top:6px" onclick="openPayRow('${p.id}','${nxt.id}')">${tr('پرداخت')}</button>` : `<button class="btn sm" style="margin-top:6px" onclick="openPlanDetail('${p.id}')">${tr('جزئیات')}</button>`}
      </div>
    </div>
    ${late ? '<div class="small" style="color:var(--red);margin:-4px 0 10px 52px">' + when + '</div>' : ''}
    ${soon ? ('<div class="small" style="color:var(--orange);margin:-4px 0 10px 52px">' + tr('سررسید') + ' ') + when + '</div>' : ''}`;
}

// ── برنامهٔ ماه‌به‌ماه اقساط پیش رو ──
export function upcomingByMonth() {
  const cur = curMonthKey();
  const map = new Map();
  for (const p of allPlans()) {
    if (p.cancelled) continue;
    for (const r of p.rows || []) {
      if (r.paidISO) continue;
      let mk = monthOfISO(r.dueISO);
      const late = mk < cur || (mk === cur && daysUntil(r.dueISO) < 0);
      if (mk < cur) mk = cur; // عقب‌افتاده‌ها در ماه جاری جمع می‌شوند
      if (!map.has(mk)) map.set(mk, { mk, sum: 0, items: [], late: 0 });
      const m = map.get(mk);
      const amt = rowTotal(r);
      m.sum += amt;
      if (late) m.late += amt;
      m.items.push({ plan: p, row: r, amt, late });
    }
  }
  const months = [...map.values()].sort((a, b) => a.mk.localeCompare(b.mk));
  months.forEach((m) => m.items.sort((a, b) => a.row.dueISO.localeCompare(b.row.dueISO)));
  return months;
}

export function openInstSchedule() {
  const months = upcomingByMonth();
  const remain = totalRemaining();
  const cur = curMonthKey();
  const max = Math.max(1, ...months.map((m) => m.sum));
  const body = months.length
    ? months
        .map((m, i) => {
          const w = Math.round((m.sum / max) * 100);
          const isCur = m.mk === cur;
          return `<details class="sched-m" ${i < 2 ? 'open' : ''}>
            <summary>
              <div class="sched-head">
                <div class="sched-t"><b>${monthLabel(m.mk)}</b>${isCur ? ` <span class="badge">${tr('این ماه')}</span>` : ''}<span class="small muted">${toFa(m.items.length)} ${tr('قسط')}</span></div>
                <div class="sched-sum ${m.late ? 'red' : ''}">${fmtShort(m.sum)}</div>
              </div>
              <div class="sched-bar"><i style="width:${w}%"></i>${m.late ? `<i class="late" style="width:${Math.round((m.late / max) * 100)}%"></i>` : ''}</div>
            </summary>
            ${m.items
              .map(
                (it) => `<div class="entry" onclick="closeModal();openPlanDetail('${it.plan.id}')">
                <span class="ib sm ${it.late ? 'red' : ''}">${icon(it.plan.kind === 'loan' ? 'bank' : 'receipt')}</span>
                <div style="flex:1;min-width:0"><div class="t1">${esc(rowLabel(it.plan, it.row))}</div>
                <div class="t2">${fmtDate(it.row.dueISO)}${it.late ? ` · <span style="color:var(--red)">${tr('عقب‌افتاده')}</span>` : ''}</div></div>
                <div class="amt">${fmt(it.amt)}</div>
              </div>`
              )
              .join('')}
          </details>`;
        })
        .join('')
    : `<div class="empty">${tr('قسط پرداخت‌نشده‌ای نداری.')}</div>`;
  const next3 = months.slice(0, 3).reduce((s, m) => s + m.sum, 0);
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${tr('اقساط پیش رو')}</h2>
    <div class="grid3" style="margin:8px 0 12px">
      <div class="stat"><div class="lbl">${tr('ماندهٔ کل')}</div><div class="val">${fmtShort(remain)}</div></div>
      <div class="stat"><div class="lbl">${tr('۳ ماه آینده')}</div><div class="val">${fmtShort(next3)}</div></div>
      <div class="stat"><div class="lbl">${tr('تا پایان')}</div><div class="val">${months.length ? toFa(months.length) + ' ' + tr('ماه') : '—'}</div></div>
    </div>
    ${body}
  `);
}

export function renderInstallments() {
  const box = document.getElementById('installmentsContent');
  if (!box) return;
  const plans = allPlans().slice().sort((a, b) => {
    const sa = planStats(a), sb = planStats(b);
    if (sa.done !== sb.done) return sa.done ? 1 : -1;
    return (sa.next ? sa.next.dueISO : '9').localeCompare(sb.next ? sb.next.dueISO : '9');
  });
  const remain = totalRemaining();
  const paidAll = allPlans().reduce((s, p) => s + planStats(p).paidSum, 0);
  let html = '';
  if (plans.length) {
    html += `<div class="hero" role="button" tabindex="0" style="cursor:pointer" onclick="openInstSchedule()">
      <div style="min-width:0"><div class="lbl">${icon('calendar')} ${tr('ماندهٔ اقساط')}</div>
      <div class="hero-num">${fmtShort(remain)}</div>
      <div class="sub">${tr('پرداختی')} ${fmtShort(paidAll)} · <span style="text-decoration:underline dotted">${tr('ماه‌به‌ماه')}</span></div></div>
      <span class="ib lg ${overdueInstallments() ? 'red' : ''}">${icon('calendar')}</span>
    </div>`;
    html += plans.map(planCard).join('');
  } else {
    html += `<div class="empty"><span class="ib lg muted">${icon('calendar')}</span>${tr('هنوز طرحی نداری.')}<br>${tr('وام را از همین‌جا بساز؛ خریدِ قسطی را از فرمِ تراکنش با دکمهٔ «قسطی است» ثبت کن.')}<button type="button" class="btn sm primary" onclick="openPlanForm()">${icon('plus')} ${tr('ثبت وام')}</button><button type="button" class="btn sm" onclick="openTxForm()">${icon('receipt')} ${tr('خریدِ قسطی')}</button></div>`;
  }
  box.innerHTML = html;
}

export function installmentsSection() {
  const plans = allPlans().slice().sort((a, b) => {
    const sa = planStats(a), sb = planStats(b);
    if (sa.done !== sb.done) return sa.done ? 1 : -1;
    return (sa.next ? sa.next.dueISO : '9') .localeCompare(sb.next ? sb.next.dueISO : '9');
  });
  const remain = totalRemaining();
  return `<div class="divider"></div>
    <div class="card-head"><h3>${icon('calendar')} ${tr('اقساط')}</h3>${plans.length ? `<button type="button" class="small muted" style="background:none;border:0;font:inherit;color:inherit;text-decoration:underline dotted" onclick="openInstSchedule()">${tr('ماندهٔ کل')} ${fmtShort(remain)}</button>` : ''}</div>
    ${plans.length ? plans.map(planCard).join('') : `<div class="empty" style="padding:var(--sp-4)">${tr('وام یا خرید قسطی نداری.')}</div>`}
    <button class="btn block" style="margin-bottom:12px" onclick="openPlanForm()">${icon('plus')} ${tr('وام جدید')}</button>`;
}

// ── کارت یادآوری خانه ──
export function installmentHomeCard() {
  const due = dueRows(3);
  if (!due.length) return '';
  const first = due[0];
  const more = due.length - 1;
  const lateN = due.filter((x) => x.days < 0).length;
  return `<div class="card" style="border-color:${lateN ? 'var(--red-soft)' : 'var(--orange-soft)'}">
    <div class="row" style="align-items:center;gap:var(--sp-3)">
      <span class="ib ${lateN ? 'red' : 'orange'}">${icon('bell')}</span>
      <div style="flex:1;min-width:0">
        <div class="t1">${rowLabel(first.plan, first.row)} · ${fmtShort(rowTotal(first.row))}</div>
        <div class="t2">${first.days < 0 ? '<span style="color:var(--red)">' + toFa(-first.days) + (' ' + tr('روز عقب‌افتاده') + '</span>') : first.days === 0 ? tr('امروز سررسید است') : toFa(first.days) + (' ' + tr('روز دیگر'))}${more ? ' · ' + toFa(more) + (' ' + tr('مورد دیگر')) : ''}</div>
      </div>
    </div>
    <div class="row" style="margin-top:var(--sp-3)">
      <button class="btn sm primary" style="flex:1" onclick="openPayRow('${first.plan.id}','${first.row.id}')">${icon('check')} ${tr('پرداخت شد')}</button>
      <button class="btn sm" style="flex:1" onclick="${more ? "switchTab('installments')" : `openPlanDetail('${first.plan.id}')`}">${more ? tr('همه') : tr('جزئیات')}</button>
    </div>
  </div>`;
}
