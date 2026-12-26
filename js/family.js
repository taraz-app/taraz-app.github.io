// ─── خانواده: اعضا، سهمِ خرجِ مشترک، و گزارشِ «هزینهٔ واقعیِ من» ─────────────
// هر عضو یک وزن دارد (پیش‌فرض ۱). وزن تعیین می‌کند خرجِ مشترک بین چه کسانی و با
// چه نسبتی پخش شود. بودجه ربطی به وزن ندارد: بودجه فقط شخصی است و هرکس
// خودش می‌گذارد (بودجهٔ خانواده و «پاکتِ خانواده» حذف شده‌اند).
//
// اعضا در state.members می‌مانند (مثل بقیهٔ داده‌ها)؛ «منِ این دستگاه» یک انتخابِ
// محلی است (کلیدِ محلی) تا بین دستگاه‌ها جابه‌جا نشود.

import {
  state, save, spentIn, budgetOf, targetOf, profileFor, txAmountToman,
  accountById, activeAccounts, sortTxs, institutionOf, accountCurrent,
  CATS, catSpent, myMemberId, setMyMemberId, splitOf, splitShares, shareOf,
  isShared, payerOf, consumersOf, memberShareOf, memberShareRatio, spendItems,
  accountOwnerId, famMembers, weightShareOf, allocShares, accountRate, baseCur, curName,
} from './state.js';
import { uid, store, esc, toFa, fmt, fmtShort, toast } from './utils.js';
import { t as tr } from './i18n.js';
import { curMonthKey } from './jalali.js';
import { openModal, closeModal, openSubModal, closeSubModal } from './modal.js';
import { icon } from './icons.js';

// در فرمِ افزودن/ویرایشِ عضو: آیا این عضو «خودِ کاربر» است؟
let famFormIsMe = false;
export const MEMBER_COLORS = ['#3d8bfd', '#22c55e', '#f59e0b', '#a78bfa', '#ef4444', '#14b8a6', '#ec4899', '#64748b'];

// ── اعضا ─────────────────────────────────────────────────────────────────────
export function members() {
  return state.members || [];
}
export function hasFamily() {
  return members().length > 0;
}
export function memberById(id) {
  return members().find((m) => m.id === id) || null;
}
export function memberName(id) {
  const m = memberById(id);
  return m ? m.name : '';
}
export { myMemberId, setMyMemberId, splitOf, splitShares, shareOf, isShared };
export function myMember() {
  return memberById(myMemberId());
}
export function colorOf(id) {
  const i = members().findIndex((m) => m.id === id);
  return MEMBER_COLORS[(i < 0 ? 0 : i) % MEMBER_COLORS.length];
}

// افزودنِ عضو. «من» (صاحبِ این دستگاه) خودکار انتخاب نمی‌شود: کاربر خودش
// تعیین می‌کند کدام عضو خودش است — وگرنه ممکن است اولین عضوی که اضافه می‌کند
// اشتباهاً «من» شود.
export function addMember(name, weight, isMe) {
  const m = {
    id: uid(),
    name: String(name || '').trim() || tr('عضو'),
    weight: Number(weight) > 0 ? Number(weight) : 1,
    createdAt: Date.now(),
  };
  state.members = members().concat([m]);
  if (isMe) setMyMemberId(m.id);
  save();
  return m;
}

export function updateMember(id, patch) {
  const m = memberById(id);
  if (!m) return null;
  if (patch && patch.name != null) {
    const n = String(patch.name).trim();
    if (n) m.name = n;
  }
  if (patch && patch.weight != null && Number(patch.weight) > 0) m.weight = Number(patch.weight);
  m.updatedAt = Date.now();
  save();
  return m;
}

// حذفِ عضو: از سهمِ رکوردهای مشترک هم پاک می‌شود (باقی‌مانده‌ها وزنشان را نگه می‌دارند)
export function removeMember(id) {
  state.members = members().filter((m) => m.id !== id);
  for (const t of state.transactions || []) {
    if (!t || !t.shared || !Array.isArray(t.split)) continue;
    const s = t.split.filter((x) => x && x.id !== id);
    if (s.length !== t.split.length) {
      t.split = s;
      t.updatedAt = Date.now();
    }
  }
  // سهمِ طرح‌های اقساط هم پاک می‌شود (قسط‌ها از خودِ طرح سهم می‌گیرند)
  for (const p of state.installments || []) {
    if (!p || !p.shared || !Array.isArray(p.split)) continue;
    const s = p.split.filter((x) => x && x.id !== id);
    if (s.length !== p.split.length) {
      p.split = s;
      p.updatedAt = Date.now();
    }
  }
  if (myMemberId() === id) setMyMemberId('');
  save();
}

// سهمِ وزنیِ یک عضو از کل (فقط برای نمایش و مقایسه؛ نه برای بودجه)
export function weightShare(memberId) {
  return weightShareOf(memberId);
}

// مجموعِ وزنِ اعضا (با در نظر گرفتنِ وزنی که در فرم در حالِ ویرایش است)
export function totalWeight(editId, newWeight) {
  const ms = members();
  let tot = 0;
  for (const m of ms) {
    const w = m.id === editId ? Math.max(0, Number(newWeight) || 0) : Number(m.weight) || 0;
    tot += w;
  }
  // عضوِ تازه (editId خالی) هنوز در فهرست نیست ⇒ وزنش را اضافه می‌کنیم
  if (!editId) tot += Math.max(0, Number(newWeight) || 0);
  return tot;
}

// درصدِ سهمِ یک عضو از خرجِ مشترک، با وزنی که کاربر در فرم می‌نویسد.
// editId خالی ⇒ عضوِ جدیدی که هنوز اضافه نشده.
export function weightPctPreview(editId, newWeight) {
  const w0 = Math.max(0, Number(newWeight) || 0);
  const ms = members();
  const base = ms.reduce((s, m) => s + (Number(m.weight) || 0), 0);
  const tot = editId ? totalWeight(editId, w0) : base + w0;
  if (tot <= 0) return 0;
  return Math.round((w0 / tot) * 100);
}

// توضیحِ زندهٔ زیرِ فیلدِ وزن: وزنِ نسبی چه درصدی می‌شود
export function weightHintText(editId, newWeight) {
  const w0 = Number(newWeight);
  if (!(w0 > 0)) return tr('وزن باید بزرگ‌تر از صفر باشد.');
  const pct = weightPctPreview(editId, w0);
  const tot = editId ? totalWeight(editId, w0) : totalWeight(null, w0);
  return tr('وزن {w} یعنی {p}٪ از خرجِ مشترک (مجموعِ وزن‌ها: {t}). این عدد نسبی است، نه درصد.', {
    w: toFa(w0), p: toFa(pct), t: toFa(Math.round(tot * 100) / 100),
  });
}

// ── خرجِ مشترک و سهم‌بندی (در state.js است و از اینجا هم در دسترس است) ───────

// سهمِ یک عضو از همهٔ خرج‌های مشترکِ یک ماه (به تومان)
export function sharedShareIn(mk, memberId) {
  let sum = 0;
  for (const t of state.transactions || []) {
    if (!t || t.month !== mk || t.type !== 'out' || !isShared(t)) continue;
    sum += shareOf(t, memberId);
  }
  return sum;
}

// ── بودجه ───────────────────────────────────────────────────────────────────
// بودجه فقط شخصی است: هرکس بودجه و پاکت‌های خودش را دارد.
// (بودجهٔ خانواده و «پاکتِ خانواده» حذف شده‌اند.)

// ── اعلان‌های خانواده ─────────────────────────────────────────────────────
// مثلاً «این تراکنشِ مشترک به هیچ حسابی وصل نیست» ⇒ به همان عضو اطلاع می‌دهیم
// تا حسابش را وصل کند. (همگام‌سازی کلِ وضعیت است، پس اعلان با وضعیت می‌رود.)
export function addFamilyNotice(memberId, txId, amount, note) {
  if (!memberId || !txId) return;
  state.familyNotices = (state.familyNotices || []).filter((n) => n.txId !== txId);
  state.familyNotices.push({ id: uid(), memberId, txId, amount: amount || 0, note: note || '', at: Date.now() });
  save();
}
export function familyNoticesFor(memberId) {
  if (!memberId) return [];
  return (state.familyNotices || []).filter((n) => n.memberId === memberId);
}
export function removeFamilyNotice(txId) {
  const before = (state.familyNotices || []).length;
  state.familyNotices = (state.familyNotices || []).filter((n) => n.txId !== txId);
  if (state.familyNotices.length !== before) save();
}
// آیا حسابِ مشترکِ فعال داریم؟ (اگر داریم، خرجِ مشترک باید از همان حساب برود)
export function hasActiveSharedAccount() {
  return activeAccounts().some((a) => a.scope === 'shared');
}

// ── گزارشِ پاکت‌ها برای یک عضو ───────────────────────────────────────────────
// هر سند دو چهره دارد: «از کدام جیب» (پرداخت‌کننده) و «برای چه کسی» (مصرف‌کننده).
// برای هر پاکت:
//   consumed      مصرفِ من: سهمِ من از خرج‌هایی که خوردم (چه از جیبِ خودم، چه از جیبِ دیگران)
//   personal      سهمِ من از خرج‌های شخصیِ خودم
//   shared        سهمِ من از خرج‌های مشترک
//   fromSelf      سهمِ مصرفِ من که از جیبِ خودم پرداخت شد
//   fromOthers    سهمِ مصرفِ من که دیگران پرداخت کردند (مهمانیِ خانواده)
//   paidForOthers سهمِ دیگران که از جیبِ من پرداخت شد (هزینهٔ پنهان)
//   fromPocket    کلِ پولی که از جیبِ من در این پاکت رفت = fromSelf + paidForOthers
export function memberPocket(mk, memberId) {
  const cats = CATS.filter((c) => !c.loan);
  const pk = {};
  for (const c of cats) {
    pk[c.id] = {
      id: c.id, consumed: 0, personal: 0, shared: 0, charge: 0,
      fromSelf: 0, fromOthers: 0, paidForOthers: 0, fromPocket: 0, ceiling: 0,
    };
  }
  for (const t of state.transactions || []) {
    if (!t || t.month !== mk || t.type !== 'out') continue;
    const payer = payerOf(t);
    const sharedTx = isShared(t);
    for (const it of spendItems(t)) {
      const p = pk[it.cat];
      if (!p) continue;
      for (const c of consumersOf(t, it.amount)) {
        if (c.id === memberId) {
          p.consumed += c.amount;
          if (sharedTx) p.shared += c.amount;
          else p.personal += c.amount;
          if (payer === memberId) p.fromSelf += c.amount;
          else p.fromOthers += c.amount;
        } else if (payer === memberId) {
          p.paidForOthers += c.amount;
        }
      }
    }
  }
  const total = {
    id: 'total', consumed: 0, personal: 0, shared: 0, charge: 0,
    fromSelf: 0, fromOthers: 0, paidForOthers: 0, fromPocket: 0, ceiling: 0,
  };
  for (const c of cats) {
    const p = pk[c.id];
    p.fromPocket = p.fromSelf + p.paidForOthers;
    // آنچه از این پاکت کم می‌شود: مصرفِ من + سهمِ دیگران که از جیبِ من دادم
    p.charge = p.consumed + p.paidForOthers;
    p.ceiling = memberCeiling(mk, memberId, c.id);
    total.consumed += p.consumed;
    total.personal += p.personal;
    total.shared += p.shared;
    total.charge += p.charge;
    total.fromSelf += p.fromSelf;
    total.fromOthers += p.fromOthers;
    total.paidForOthers += p.paidForOthers;
    total.fromPocket += p.fromPocket;
    total.ceiling += p.ceiling;
  }
  return { packets: pk, total, memberId, isMe: !!memberId && memberId === myMemberId() };
}

// کلِ بودجهٔ یک عضو = بودجهٔ شخصیِ خودش (بودجهٔ خانواده حذف شده است)
// سقفِ هر پاکت = سهمِ همان پاکت از این عدد، پس خطِ سقف روی نمودار دقیقاً
// روی همان درصد (۶۰٪، ۲۰٪، ۱۵٪، ۵٪) می‌افتد
export function memberBudgetTotal(mk, memberId) {
  return memberId && memberId === myMemberId() ? budgetOf(mk) : 0;
}

// سقفِ پاکتِ یک عضو: سهمِ پاکت از بودجهٔ شخصیِ خودش
export function memberCeiling(mk, memberId, catId) {
  const target = targetOf(catId, mk);
  if (!target) return 0;
  let sharedCeil = Math.round((memberBudgetTotal(mk, memberId) * target) / 100);
  if (catId === 'fun') {
    const cap = profileFor(mk).funCap || 0;
    if (cap > 0 && sharedCeil > cap) sharedCeil = cap;
  }
  return sharedCeil;
}

// ماتریسِ جریانِ پول: از کدام جیب → برای چه کسی
export function familyFlow(mk) {
  const cells = {};
  const byPayer = {};
  const byConsumer = {};
  let total = 0;
  for (const t of state.transactions || []) {
    if (!t || t.month !== mk || t.type !== 'out') continue;
    const payer = payerOf(t);
    for (const it of spendItems(t)) {
      for (const c of consumersOf(t, it.amount)) {
        if (!cells[payer]) cells[payer] = {};
        cells[payer][c.id] = (cells[payer][c.id] || 0) + c.amount;
        byPayer[payer] = (byPayer[payer] || 0) + c.amount;
        byConsumer[c.id] = (byConsumer[c.id] || 0) + c.amount;
        total += c.amount;
      }
    }
  }
  return { cells, byPayer, byConsumer, total };
}

// ── گزارشِ «هزینهٔ واقعیِ من» ────────────────────────────────────────────────
// مصرفِ من = خرجِ شخصیِ من + سهمِ من از خرجِ مشترک
// سقفِ من  = بودجهٔ شخصیِ من
// هزینهٔ واقعیِ یک عضو در ماه.
// خرجِ شخصی فقط مالِ «من» (صاحبِ این دستگاه) است؛ خرجِ شخصیِ بقیهٔ اعضا در
// دفترِ خصوصیِ خودشان است و اینجا دیده نمی‌شود. برای بقیه فقط سهمشان از
// خرجِ مشترک معلوم است.
export function realCost(mk, memberId) {
  const me = myMemberId();
  const isMe = !!me && me === memberId;
  const pk = memberPocket(mk, memberId);
  const t = pk.total;
  return {
    personal: t.personal,
    sharedShare: t.shared,
    consumed: t.consumed,
    charge: t.charge,
    fromSelf: t.fromSelf,
    fromOthers: t.fromOthers,
    paidForOthers: t.paidForOthers,
    // «هزینهٔ واقعیِ من» = پولی که از جیبِ من رفت (مصرفِ خودم + سهمِ دیگران که من دادم)
    total: t.fromPocket,
    budgetPersonal: isMe ? budgetOf(mk) : 0,
    cap: t.ceiling,
    isMe,
    pct: t.ceiling > 0 ? Math.round((t.charge / t.ceiling) * 100) : null,
    hidden: t.paidForOthers,
  };
}

// خرج‌های مشترکِ ثبت‌شده بدونِ حساب (پولی که هنوز به هیچ حسابی وصل نیست)
export function sharedWithoutAccount(mk) {
  return (state.transactions || []).filter(
    (t) => t && t.month === mk && isShared(t) && t.type === 'out' && !t.accountId
  );
}

// ── کمک‌کننده‌های مشترک برای طرح‌های اقساط ─────────────────────────────────
// طرحِ اقساط می‌تواند «مشترک» باشد: هر قسط (و پیش‌پرداخت) به‌عنوانِ خرجِ
// مشترک ثبت می‌شود و سهمش بین اعضا با وزنشان پخش می‌شود.
export function planSplitOf(p) {
  // همان منطقِ splitOf — فقط از طرح می‌خواند تا منبعِ حقیقت یکی بماند
  return splitOf(p);
}

// نامِ سهم‌کنندگانِ طرح با روشِ سهمشان (برای نمایش)
export function planSplitNamesText(p) {
  const sh = planSplitOf(p).filter((x) => memberName(x.id));
  if (!sh.length) return tr('هنوز کسی انتخاب نشده');
  return sh
    .map((x) => {
      const how = x.fixed != null ? `${tr('ثابت')} ${fmtShort(x.fixed)}` : toFa(x.w);
      return `${memberName(x.id)} (${how})`;
    })
    .join(' · ');
}

// سهم‌های طرح (مبلغ به تومان) — مثلِ splitShares ولی برای مبلغِ دلخواه
export function planSplitShares(p, amountToman) {
  const sh = planSplitOf(p);
  if (!sh.length) return [];
  const amount = amountToman || 0;
  return allocShares(sh, amount).shares.map((s) => ({ id: s.id, amount: s.amount, w: s.w, fixed: s.fixed }));
}

// درصدِ هر سهم‌کننده از طرح (۰ تا ۱۰۰) — برای نمایشِ زنده
export function planSplitPct(p, id) {
  const sh = planSplitOf(p);
  const r = sh.find((x) => x.id === id);
  if (!r) return 0;
  if (r.fixed != null) return 0; // سهمِ ثابت درصدِ ثابتی ندارد
  const tot = sh.reduce((s, x) => s + (x.fixed != null ? 0 : x.w), 0);
  if (!tot) return 0;
  return Math.round((r.w / tot) * 1000) / 10;
}

// وزن‌های پیش‌فرضِ یک طرحِ تازه
export function defaultPlanSplit() {
  return members().map((m) => ({ id: m.id, w: Number(m.weight) || 1, fixed: null }));
}

// مدیریتِ حالتِ مشترک در فرمِ طرح
let planShared = false;
let planSplit = [];
let planPayer = '';
export function setPlanShared(on, p) {
  planShared = !!on;
  if (planShared) {
    if (!planSplit.length)
      planSplit =
        p && Array.isArray(p.split) && p.split.length
          ? p.split.map((x) => ({
              id: x.id,
              w: Math.max(0, Number(x.w) || 0),
              fixed: x.fixed != null && Number(x.fixed) > 0 ? Number(x.fixed) : null,
            }))
          : defaultPlanSplit();
    if (!planPayer) planPayer = (p && p.payerId) || myMemberId() || (members()[0] || {}).id || '';
  }
}
export function isPlanShared() { return planShared; }
export function getPlanSplit() { return planSplit; }
export function getPlanPayer() { return planPayer; }
// شروعِ فرمِ طرح: سهم‌بندیِ طرحِ قبلی نباید به طرحِ تازه نشت کند
// (طرحِ تازه باید از وزن‌های پیش‌فرضِ اعضا شروع کند)
export function resetPlanSplit() {
  planSplit = [];
  planPayer = '';
}

// کلیدِ «مشترک» در فرمِ طرح
export function planSharedToggle() {
  if (!hasFamily()) {
    toast(tr('اول اعضای خانواده را اضافه کن'));
    openMembersSheet();
    return;
  }
  setPlanShared(!planShared);
  paintPlanShared();
}

// به‌روزرسانیِ رابطِ حالتِ مشترکِ طرح
export function paintPlanShared() {
  const btn = document.getElementById('plSharedBtn');
  if (btn) {
    btn.classList.toggle('primary', planShared);
    btn.classList.toggle('on', planShared);
  }
  const wrap = document.getElementById('plSharedWrap');
  if (wrap) wrap.innerHTML = planSharedBlockHtml();
}

// خلاصهٔ حالتِ مشترک داخلِ فرمِ طرح
export function planSharedBlockHtml() {
  if (!planShared) return '';
  const names = splitNamesText(planSplit);
  const payer = planPayer ? memberName(planPayer) : '';
  return `<div class="card" style="padding:12px">
    <div class="row" style="justify-content:space-between;align-items:center;gap:8px">
      <div style="font-weight:600">${icon('user')} ${tr('سهم‌کنندگان')}</div>
      <button type="button" class="btn sm" onclick="plOpenSplitSheet()">${tr('تغییر')}</button>
    </div>
    <div class="small muted" style="margin-top:6px">${tr('سهم: {n}', { n: names || tr('هنوز کسی انتخاب نشده') })}</div>
    <div class="small muted">${tr('پرداخت‌کننده: {n}', { n: payer || tr('—') })}</div>
    <div class="hint" style="margin-top:8px">${tr('همهٔ قسط‌های این طرح و پیش‌پرداختش مشترک حساب می‌شوند و همه یک روشِ تقسیم دارند. اصلِ وام درآمدِ توست و مشترک نمی‌شود.')}</div>
  </div>`;
}

// ── واحدهای شیتِ تقسیمِ طرح ─────────────────────────────────────────────────
// واحدِ نمایش = واحدِ حسابِ طرح؛ ذخیره = واحدِ پایه (تومان). تبدیل صریح است.
function plSplitAcc() {
  const el = document.getElementById('plAcc');
  return accountById((el || {}).value) || null;
}
function plSplitRate() {
  return accountRate(plSplitAcc());
}
function plSplitCur() {
  const a = plSplitAcc();
  return a ? a.currency : baseCur();
}
// مبلغِ هر قسط (واحدِ حساب) — پیش‌نمایشِ تقسیم بر پایهٔ آن است
function plSplitAmount() {
  const el = document.getElementById('plPer');
  return Math.max(0, Number((el || {}).value) || 0);
}
function plFixedToBase(v) {
  return Math.round(Math.max(0, Number(v) || 0) * plSplitRate() * 100) / 100;
}
function plFixedToView(v) {
  const r = plSplitRate();
  return r > 0 ? Math.round((Number(v) || 0) / r * 100) / 100 : Number(v) || 0;
}
function plSplitEntry(id) {
  let e = planSplit.find((x) => x.id === id);
  if (!e) {
    e = { id, w: 0, fixed: null };
    planSplit.push(e);
  }
  return e;
}

// شیتِ تقسیمِ سهمِ طرح
export function plOpenSplitSheet() {
  const ms = members();
  if (!ms.length) {
    toast(tr('اول اعضای خانواده را اضافه کن'));
    return;
  }
  if (!planSplit.length) planSplit = defaultPlanSplit();
  openSubModal(`
    <button class="x" onclick="plCloseSplitSheet()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${tr('سهمِ خرجِ مشترک')}</h2>
    <div class="small muted" style="margin:-6px 0 10px">${tr('روشِ هر کس را انتخاب کن: وزنی (نسبت) یا مبلغِ ثابت. سهمِ ثابت اول از کل کم می‌شود و باقیمانده با وزن پخش می‌شود.')}</div>
    <div id="plSplitRows">${plSplitRowsHtml()}</div>
    <div id="plSplitSum"></div>
    <div class="row" style="gap:6px;margin-top:4px">
      <button type="button" class="btn sm" style="flex:1" onclick="plSplitEqual()">${tr('برابر')}</button>
      <button type="button" class="btn sm" style="flex:1" onclick="plSplitMine()">${tr('فقط خودم')}</button>
      <button type="button" class="btn sm" style="flex:1" onclick="plSplitClearFixed()">${tr('حذفِ سهمِ ثابت')}</button>
    </div>
    <div class="field" style="margin-top:12px"><label>${tr('پرداخت‌کننده')}</label>
      <select class="input" id="plPayerSel" onchange="plPayerChanged(this.value)">
        ${ms.map((m) => `<option value="${m.id}" ${m.id === planPayer ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
      </select>
    </div>
    <button class="btn primary block" onclick="plCloseSplitSheet()">${tr('ثبت')}</button>
  `);
  plSplitPaint();
}

export function plCloseSplitSheet() {
  closeSubModal();
  paintPlanShared();
}

function plSplitRowsHtml() {
  return members()
    .map((m) => {
      const e = planSplit.find((x) => x.id === m.id);
      // سهمِ ثابتِ صفر یعنی «مبلغِ ثابت ندارد» ⇒ وزنی
      const fixed = e && e.fixed != null && Number(e.fixed) > 0 ? Number(e.fixed) : null;
      const mode = fixed != null ? 'fixed' : 'weight';
      const val = mode === 'fixed' ? plFixedToView(fixed) : e ? Number(e.w) || 0 : 0;
      return splitMemberRowHtml('pl', m, mode, val, '');
    })
    .join('');
}

// بازسازیِ ردیف‌ها (وقتی روشِ یک نفر عوض می‌شود، مقدارِ ورودی هم عوض می‌شود)
function plSplitRepaint() {
  const wrap = document.getElementById('plSplitRows');
  if (wrap) wrap.innerHTML = plSplitRowsHtml();
  plSplitPaint();
}

// تازه‌کردنِ یک ردیف بدونِ دست‌زدن به بقیه (تا تایپ در فیلد قطع نشود)
function plSplitRowRefresh(id) {
  const e = plSplitEntry(id);
  const inp = document.getElementById('plSplitIn_' + id);
  if (inp) inp.value = e.fixed != null ? plFixedToView(e.fixed) : Number(e.w) || 0;
  const row = document.getElementById('plSplitRow_' + id);
  if (row) {
    const btns = row.querySelectorAll('.sp-seg button');
    if (btns[0]) btns[0].classList.toggle('on', e.fixed == null);
    if (btns[1]) btns[1].classList.toggle('on', e.fixed != null);
  }
}

// پیش‌نمایشِ زندهٔ سهمِ نهاییِ هر نفر + جمعِ سهمِ ثابت و باقیمانده
function plSplitPaint() {
  const totalBase = plSplitAmount() * plSplitRate();
  const alloc = allocShares(planSplit, totalBase);
  const cur = curName(plSplitCur());
  for (const m of members()) {
    const el = document.getElementById('plSplitLive_' + m.id);
    if (!el) continue;
    const s = alloc.shares.find((x) => x.id === m.id);
    if (!s) {
      el.textContent = tr('بدونِ سهم');
      continue;
    }
    const amt = plFixedToView(s.amount);
    const pct = totalBase > 0 ? Math.round((s.amount / totalBase) * 100) : 0;
    const money = `${fmt(amt)} ${cur}`;
    el.textContent =
      s.fixed != null
        ? tr('ثابت · {a} · {p}٪', { a: money, p: toFa(pct) })
        : tr('{a} · {p}٪', { a: money, p: toFa(pct) });
  }
  const sum = document.getElementById('plSplitSum');
  if (sum) {
    const fixedTxt = `${fmt(plFixedToView(alloc.fixedTotal))} ${cur}`;
    const remainTxt = `${fmt(plFixedToView(alloc.remainder))} ${cur}`;
    const warn =
      alloc.over > 0
        ? tr('مجموعِ سهمِ ثابت ({a}) از مبلغِ هر قسط ({b}) بیشتر است؛ سهم‌ها به نسبت کم می‌شوند.', {
            a: fixedTxt,
            b: `${fmt(plFixedToView(totalBase))} ${cur}`,
          })
        : '';
    sum.innerHTML = splitSumHtml(fixedTxt, remainTxt, warn);
  }
}

export function plSplitSet(id, v) {
  const e = plSplitEntry(id);
  const n = Math.max(0, Number(v) || 0);
  if (e.fixed != null) e.fixed = plFixedToBase(n);
  else e.w = n;
  paintPlanShared();
  plSplitPaint();
}

// عوض‌کردنِ روشِ سهمِ یک نفر: وزنی ⇄ مبلغِ ثابت
export function plSplitMode(id, mode) {
  const e = plSplitEntry(id);
  if (mode === 'fixed') {
    if (e.fixed == null) {
      // پیش‌فرض: سهمِ وزنیِ فعلیِ او (تا عدد از پاکت درنیاید)
      const alloc = allocShares(planSplit, plSplitAmount() * plSplitRate());
      const s = alloc.shares.find((x) => x.id === id);
      e.fixed = s ? s.amount : 0;
    }
  } else {
    e.fixed = null;
    if (!(Number(e.w) > 0)) e.w = 1;
  }
  plSplitRowRefresh(id);
  paintPlanShared();
  plSplitPaint();
}

// برداشتنِ همهٔ سهمِ ثابت‌ها (برگشت به تقسیمِ وزنی)
export function plSplitClearFixed() {
  for (const e of planSplit) e.fixed = null;
  plSplitRepaint();
  paintPlanShared();
}

export function plSplitEqual() {
  planSplit = members().map((m) => ({ id: m.id, w: 1, fixed: null }));
  plSplitRepaint();
  paintPlanShared();
}

export function plSplitMine() {
  const me = myMemberId() || (members()[0] || {}).id || '';
  planSplit = me ? [{ id: me, w: 1, fixed: null }] : [];
  plSplitRepaint();
  paintPlanShared();
}

export function plPayerChanged(v) {
  planPayer = v || '';
  paintPlanShared();
}

// ── شیتِ تقسیمِ سهم (مشترکِ تراکنش و طرح) ────────────────────────────────────
// هر عضو یا «وزنی» است (سهمش از وزن می‌آید) یا «سهمِ ثابت» دارد (مبلغِ معین).
// سهمِ ثابت اول از کل کم می‌شود و باقیمانده با وزنِ بقیه پخش می‌شود.
// prefix نامِ تابع‌های سراسری است ('tx' یا 'pl').
export function splitMemberRowHtml(prefix, m, mode, val, liveText) {
  return `<div class="sp-row" id="${prefix}SplitRow_${m.id}">
    <span class="ib" style="background:${colorOf(m.id)}22;color:${colorOf(m.id)}">${icon('user')}</span>
    <div class="sp-main">
      <div class="sp-name">${esc(m.name)}</div>
      <div class="small muted" id="${prefix}SplitLive_${m.id}">${liveText || ''}</div>
    </div>
    <div class="sp-ctl">
      <div class="seg sp-seg">
        <button type="button" class="${mode === 'fixed' ? '' : 'on'}" onclick="${prefix}SplitMode('${m.id}','weight')">${tr('وزن')}</button>
        <button type="button" class="${mode === 'fixed' ? 'on' : ''}" onclick="${prefix}SplitMode('${m.id}','fixed')">${tr('ثابت')}</button>
      </div>
      <input class="input sp-in" id="${prefix}SplitIn_${m.id}" type="number" step="any" min="0" inputmode="decimal" value="${val}" oninput="${prefix}SplitSet('${m.id}', this.value)">
    </div>
  </div>`;
}

// خلاصهٔ زندهٔ تقسیم: سهمِ ثابت، باقیماندهٔ وزنی و هشدارِ بیشتر از کل
export function splitSumHtml(fixedTxt, remainTxt, warnTxt) {
  return `<div class="sp-sum">
    <div class="sp-sum-row"><span>${tr('سهمِ ثابت')}</span><b>${fixedTxt}</b></div>
    <div class="sp-sum-row"><span>${tr('باقیمانده (با وزن)')}</span><b>${remainTxt}</b></div>
    ${warnTxt ? `<div class="sp-warn">${icon('info')}<span>${warnTxt}</span></div>` : ''}
  </div>`;
}

// خلاصهٔ کوتاهِ روشِ تقسیم (برای فرمِ تراکنش و طرح): «بابا ۳۰۰ هزار ثابت · مامان وزنی»
export function splitNamesText(entries) {
  const sh = splitOf({ shared: true, split: entries || [] });
  const names = sh
    .filter((x) => memberName(x.id))
    .map((x) => `${memberName(x.id)} ${x.fixed != null ? tr('ثابت') : toFa(x.w)}`);
  return names.join(' · ');
}

// ── مدیریتِ اعضا (شیت) ───────────────────────────────────────────────────────
function memberRow(m) {
  const isMe = myMemberId() === m.id;
  return `<div class="card" style="padding:12px;margin-bottom:8px">
    <div class="row" style="align-items:center;gap:10px">
      <span class="ib" style="background:${colorOf(m.id)}22;color:${colorOf(m.id)}">${icon('user')}</span>
      <div style="flex:1;min-width:0">
        <div style="font-weight:600">${esc(m.name)} ${isMe ? `<span class="badge" style="color:var(--accent)">${tr('من')}</span>` : ''}</div>
        <div class="small muted">${tr('وزن {w} · سهم {p} از مشترک', { w: toFa(m.weight), p: toFa(Math.round(weightShare(m.id) * 100)) + '٪' })}</div>
      </div>
      <button class="btn sm" onclick="famEditMember('${m.id}')">${tr('act.edit')}</button>
      <button class="btn sm ghost" onclick="famRemoveMember('${m.id}')">${icon('trash')}</button>
    </div>
    <div class="row" style="margin-top:8px;gap:6px">
      ${isMe ? '' : `<button class="btn sm ghost" onclick="famSetMe('${m.id}')">${tr('من کن')}</button>`}
    </div>
  </div>`;
}

export function openMembersSheet() {
  const ms = members();
  const meId = myMemberId();
  const meName = memberName(meId) || tr('—');
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${tr('اعضای خانواده')}</h2>
    <div class="small muted" style="margin:-6px 0 12px">${tr('وزنِ هر کس تعیین می‌کند خرجِ مشترک بین چه کسانی و با چه نسبتی پخش شود.')}</div>
    ${meId
      ? `<div class="hint" style="display:flex;align-items:center;gap:8px;justify-content:space-between;margin-bottom:10px">
          <span>${icon('user')} ${tr('این دستگاه مالِ {n} است.', { n: esc(meName) })}</span>
          <button type="button" class="btn sm ghost" onclick="famChangeMe()">${tr('تغییر')}</button>
        </div>`
      : `<div class="hint" style="margin-bottom:10px;color:var(--orange)">${icon('info')} ${tr('هنوز نگفتی کدام‌یک از شما خودتی. روی «من کن» بزن تا خرجِ شخصی و گزارشِ درست را ببینی.')}</div>`}
    ${ms.length ? ms.map(memberRow).join('') : `<div class="empty"><span class="ib lg muted">${icon('user')}</span>${tr('هنوز عضوی اضافه نشده')}</div>`}
    <button class="btn primary block" onclick="famAddMember()">${icon('plus')} ${tr('افزودن عضو')}</button>
    <div class="hint" style="margin-top:10px">${tr('با اضافه‌شدنِ اولین عضو، دکمهٔ «مشترک» در فرمِ تراکنش و گزارشِ «هزینهٔ واقعیِ من» روشن می‌شود.')}</div>
  `);
}

export function famAddMember() {
  window.__famEditId = '';
  famFormIsMe = false;
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${tr('افزودن عضو')}</h2>
    <div class="field"><label>${tr('اسم')}</label>
      <input class="input" id="famName" placeholder="${tr('مثلاً: مادر')}">
    </div>
    <div class="field"><label>${tr('وزن')}</label>
      <input class="input" id="famWeight" type="number" step="any" min="0" inputmode="decimal" value="1" oninput="famWeightChanged()">
      <div class="hint" id="famWeightHint">${weightHintText('', 1)}</div>
    </div>
    <div class="field">
      <label class="srow" style="cursor:pointer">
        <span class="smid"><span class="st1">${tr('این خودم هستم')}</span><span class="st2">${tr('گزارشِ «هزینهٔ واقعیِ من» و خرجِ شخصی به همین عضو مربوط می‌شود.')}</span></span>
        <span class="switch ${famFormIsMe ? 'on' : ''}" onclick="event.preventDefault();famFormIsMeToggle(this)"></span>
      </label>
    </div>
    <button class="btn primary block" onclick="famSaveMember()">${tr('ثبت')}</button>
  `);
}

// کلیدِ «این خودم هستم»
export function famFormIsMeToggle(el) {
  famFormIsMe = !famFormIsMe;
  if (el) el.classList.toggle('on', famFormIsMe);
}

// به‌روزرسانیِ زندهٔ راهنمای وزن (هنگام تایپ)
export function famWeightChanged() {
  const el = document.getElementById('famWeightHint');
  if (!el) return;
  const w = Number((document.getElementById('famWeight') || {}).value);
  el.textContent = weightHintText(window.__famEditId || '', w);
}

export function famSaveMember() {
  const name = String((document.getElementById('famName') || {}).value || '').trim();
  if (!name) {
    toast(tr('اسم را بنویس'));
    return;
  }
  const w = Number((document.getElementById('famWeight') || {}).value) || 1;
  addMember(name, w, famFormIsMe);
  closeModal();
  openMembersSheet();
  import('./view.js').then((m) => m.render());
}

export function famEditMember(id) {
  const m = memberById(id);
  if (!m) return;
  window.__famEditId = id;
  famFormIsMe = myMemberId() === id;
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${tr('ویرایشِ عضو')}</h2>
    <div class="field"><label>${tr('اسم')}</label>
      <input class="input" id="famName" value="${esc(m.name)}">
    </div>
    <div class="field"><label>${tr('وزن')}</label>
      <input class="input" id="famWeight" type="number" step="any" min="0" inputmode="decimal" value="${m.weight}" oninput="famWeightChanged()">
      <div class="hint" id="famWeightHint">${weightHintText(m.id, m.weight)}</div>
    </div>
    <div class="field">
      <label class="srow" style="cursor:pointer">
        <span class="smid"><span class="st1">${tr('این خودم هستم')}</span><span class="st2">${tr('گزارشِ «هزینهٔ واقعیِ من» و خرجِ شخصی به همین عضو مربوط می‌شود.')}</span></span>
        <span class="switch ${famFormIsMe ? 'on' : ''}" onclick="event.preventDefault();famFormIsMeToggle(this)"></span>
      </label>
    </div>
    <button class="btn primary block" onclick="famSaveEdit('${m.id}')">${tr('ثبت')}</button>
  `);
}

export function famSaveEdit(id) {
  const name = String((document.getElementById('famName') || {}).value || '').trim();
  const w = Number((document.getElementById('famWeight') || {}).value);
  updateMember(id, { name, weight: w > 0 ? w : undefined });
  if (famFormIsMe && myMemberId() !== id) setMyMemberId(id);
  closeModal();
  openMembersSheet();
  import('./view.js').then((m) => m.render());
}

export function famRemoveMember(id) {
  const m = memberById(id);
  if (!m) return;
  const n = (state.transactions || []).filter(
    (t) => isShared(t) && Array.isArray(t.split) && t.split.some((x) => x && x.id === id)
  ).length;
  const msg = n
    ? tr('{n} خرجِ مشترک سهمِ {name} داشت؛ با حذفش سهمش از آن‌ها می‌رود.', { n: toFa(n), name: m.name })
    : tr('{name} از اعضای خانواده حذف شود؟', { name: m.name });
  openModal(`
    <div style="text-align:center;padding:10px 4px">
      <span class="ib lg red" style="margin-bottom:12px">${icon('trash')}</span>
      <p style="font-size:15px;margin:0 0 18px">${esc(msg)}</p>
      <div class="row">
        <button class="btn" style="flex:1" onclick="openMembersSheet()">${tr('انصراف')}</button>
        <button class="btn danger" style="flex:1" onclick="famDoRemove('${m.id}')">${tr('بله، حذف کن')}</button>
      </div>
    </div>`);
}

export function famDoRemove(id) {
  removeMember(id);
  closeModal();
  openMembersSheet();
  import('./view.js').then((m) => m.render());
}

export function famSetMe(id) {
  setMyMemberId(id);
  openMembersSheet();
  import('./view.js').then((m) => m.render());
  toast(tr('حالا این دستگاه مالِ {n} است', { n: memberName(id) }));
}

// انتخابِ «من» از بینِ اعضا
export function famChangeMe() {
  const ms = members();
  if (!ms.length) return;
  openSubModal(`
    <button class="x" onclick="closeSubModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${tr('این دستگاه مالِ کیست؟')}</h2>
    <div class="small muted" style="margin:-6px 0 12px">${tr('کسی که روی این دستگاه برنامه را باز می‌کند، «من» است.')}</div>
    ${ms.map((x) => `<button type="button" class="item" style="width:100%;text-align:right;cursor:pointer" onclick="famSetMe('${x.id}');closeSubModal()">
        <div class="ib" style="background:${colorOf(x.id)}22;color:${colorOf(x.id)}">${icon('user')}</div>
        <div class="mid"><div class="t1">${esc(x.name)}</div><div class="t2">${tr('وزن {w}', { w: toFa(x.weight) })}</div></div>
        ${x.id === myMemberId() ? `<span class="badge" style="color:var(--accent)">${tr('من')}</span>` : ''}
      </button>`).join('')}
  `);
}

// ── پیش‌نمایشِ اثرِ اشتراک‌گذاری / لغوِ اشتراکِ حساب ─────────────────────────
// قبل از تغییر وضعیت نشان می‌دهد چه اتفاقی برای حساب، تاریخچه، دسترسی، موجودی و
// گزارش‌ها می‌افتد. سهم‌های تاریخی هیچ‌وقت پاک نمی‌شوند.
export function accountSharePreview(acctId, toScope) {
  const a = accountById(acctId);
  if (!a) return;
  const from = a.scope === 'shared' ? 'shared' : 'private';
  const to = toScope === 'shared' ? 'shared' : 'private';
  if (from === to) return;
  const txs = (state.transactions || []).filter((t) => t && t.accountId === acctId);
  const sharedTxs = txs.filter((t) => isShared(t));
  const bal = accountCurrent(a);
  const ms = members();
  const share = to === 'shared';
  const rows = [
    [tr('حساب'), a.name],
    [tr('وضعیتِ دسترسی'), share ? tr('اشتراکی با خانواده') : tr('شخصی')],
    [tr('سندهای این حساب'), toFa(txs.length)],
    [tr('سندهای مشترکِ روی این حساب'), toFa(sharedTxs.length)],
    [tr('موجودی'), fmtShort(bal) + (share ? (a.showBalance ? tr(' · برای بقیه دیده می‌شود') : tr(' · برای بقیه پنهان است')) : '')],
    [tr('گزارشِ «هزینهٔ واقعیِ من»'), share
      ? tr('از این پس خرج‌های این حساب هم در دفترِ مشترکِ خانواده دیده می‌شود.')
      : tr('سندهای قبلی این حساب سرِ جایشان می‌مانند؛ فقط از این پس بقیهٔ خانواده آن را نمی‌بینند.')],
  ];
  const warn = [];
  if (share && !ms.length) warn.push(tr('هنوز عضوی برای خانواده تعریف نشده؛ اول اعضا را اضافه کن.'));
  if (share && txs.length && !sharedTxs.length) warn.push(tr('سندهای این حساب شخصی‌اند و به تگِ مشترک تغییر نمی‌کنند.'));
  if (!share && sharedTxs.length) warn.push(tr('{n} سندِ مشترک روی این حساب هست؛ با لغوِ اشتراک، دسترسیِ خانواده به آن‌ها در فایلِ مشترک از بین می‌رود ولی رکوردها پاک نمی‌شوند.', { n: toFa(sharedTxs.length) }));
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${share ? tr('این حساب را مشترک کنیم؟') : tr('اشتراکِ این حساب لغو شود؟')}</h2>
    <div class="bullets" style="margin:10px 0">
      ${rows.map((r) => `<div class="bl"><span>${esc(r[0])}</span><b>${esc(r[1])}</b></div>`).join('')}
    </div>
    ${warn.length ? `<div class="hint" style="color:var(--orange)">${warn.map((w) => esc(w)).join('<br>')}</div>` : ''}
    <div class="row" style="margin-top:14px">
      <button type="button" class="btn" style="flex:1" onclick="closeModal()">${tr('انصراف')}</button>
      <button type="button" class="btn primary" style="flex:1" onclick="famConfirmAccountScope('${acctId}','${to}')">${share ? tr('مشترک کن') : tr('لغوِ اشتراک')}</button>
    </div>
  `);
}

// دکمهٔ سریعِ اشتراک/لغوِ اشتراکِ یک حساب (همیشه با پیش‌نمایشِ اثر)
export function famShareToggle(acctId) {
  const a = accountById(acctId);
  if (!a) return;
  const to = a.scope === 'shared' ? 'private' : 'shared';
  accountSharePreview(acctId, to);
}

// اعمالِ نهاییِ تغییرِ دامنهٔ حساب (پس از تأیید)
export function famConfirmAccountScope(acctId, toScope) {
  const a = accountById(acctId);
  if (!a) return;
  // اگر از فرمِ حساب آمده، همان ذخیرهٔ معوق اعمال می‌شود (نام، نوع، موجودیِ اولیه …)
  import('./forms.js').then((m) => {
    if (m.applyPendingAccountSave && m.applyPendingAccountSave()) {
      toast(a.scope === 'shared' ? tr('حساب مشترک شد') : tr('اشتراکِ حساب لغو شد'));
      return;
    }
    a.scope = toScope === 'shared' ? 'shared' : 'private';
    if (a.scope !== 'shared') a.showBalance = false;
    a.updatedAt = Date.now();
    save();
    closeModal();
    import('./view.js').then((v) => v.render());
    toast(a.scope === 'shared' ? tr('حساب مشترک شد') : tr('اشتراکِ حساب لغو شد'));
  });
}

// ── کارتِ پاکت‌های یک عضو ────────────────────────────────────────────────────
// نمودارِ ستونیِ انباشته: هر ستون سه تکه دارد —
//   ▓ از جیبِ خودم   (مصرفِ خودم، پولِ خودم)
//   ▒ از جیبِ دیگران (مصرفِ خودم، پولِ دیگران)
//   ░ برای دیگران    (پولِ خودم، مصرفِ دیگران — هزینهٔ پنهان)
// خطِ عمودی = سقفِ پاکت.
function pocketStackBar(p, scale, mc) {
  const w = (v) => Math.max(0, Math.min(100, (v / scale) * 100));
  const parts = [];
  if (p.fromSelf > 0) parts.push(`<div class="ps s-self" style="width:${w(p.fromSelf).toFixed(2)}%"></div>`);
  if (p.fromOthers > 0) parts.push(`<div class="ps s-oth" style="width:${w(p.fromOthers).toFixed(2)}%"></div>`);
  if (p.paidForOthers > 0) parts.push(`<div class="ps s-for" style="width:${w(p.paidForOthers).toFixed(2)}%"></div>`);
  // میله در فارسی از راست پر می‌شود و در انگلیسی از چپ ⇒ جای خطِ سقف باید
  // از همان لبه باشد (inset-inline-start خودکار با زبان هماهنگ می‌شود)
  const tick = p.ceiling > 0 ? `<div class="ps-tick" style="inset-inline-start:${w(p.ceiling).toFixed(2)}%"></div>` : '';
  return `<div class="pstack" style="--mc:${mc}">${parts.join('')}${tick}</div>`;
}

export function memberPocketCardHtml(mk, memberId, opts) {
  const m = memberById(memberId);
  if (!m) return '';
  const pk = memberPocket(mk, memberId);
  const cats = CATS.filter((c) => !c.loan);
  const rows = cats
    .map((c) => ({ c, p: pk.packets[c.id] }))
    .filter((r) => r.p.consumed > 0 || r.p.paidForOthers > 0 || r.p.ceiling > 0 || r.c.target > 0);
  if (!rows.length) return '';
  const maxV = Math.max(1, ...rows.map((r) => Math.max(r.p.charge, r.p.ceiling)));
  // مقیاسِ میله = کلِ بودجهٔ این عضو ⇒ خطِ سقفِ هر پاکت دقیقاً روی سهمِ خودش
  // از بودجه می‌افتد (ضروریات ۶۰٪، آزادیِ مالی ۲۰٪، تفریح ۱۵٪، نیکوکاری ۵٪)
  const budgetTotal = memberBudgetTotal(mk, memberId);
  const scale = budgetTotal > 0 ? budgetTotal : maxV * 1.06;
  const body = rows
    .map(({ c, p }) => {
      const over = c.target > 0 && p.ceiling > 0 && p.charge > p.ceiling;
      const left = p.ceiling > 0 ? Math.max(0, p.ceiling - p.charge) : 0;
      const sub = [];
      const lblConsume = pk.isMe ? tr('مصرفِ من') : tr('مصرفِ {n}', { n: esc(m.name) });
      const lblSelf = pk.isMe ? tr('از جیبِ خودم') : tr('از جیبِ خودش');
      if (p.consumed !== p.charge) sub.push(`<span>${lblConsume} <b>${fmtShort(p.consumed)}</b></span>`);
      sub.push(`<span class="muted">${lblSelf} <b>${fmtShort(p.fromSelf)}</b></span>`);
      if (p.fromOthers > 0) sub.push(`<span class="muted">${tr('از جیبِ دیگران')} <b>${fmtShort(p.fromOthers)}</b></span>`);
      if (p.paidForOthers > 0) sub.push(`<span class="warn">${tr('برای دیگران')} <b>${fmtShort(p.paidForOthers)}</b></span>`);
      return `<button type="button" class="pkrow ${over ? 'over' : ''}" onclick="openCatReport('${c.id}','${mk}')">
        <div class="pkrow-head">
          <span class="pkrow-name">${c.emoji} ${esc(c.label)}</span>
          <span class="pkrow-amt">${fmtShort(p.charge)}${p.ceiling ? `<span class="muted small"> / ${fmtShort(p.ceiling)}</span>` : ''}</span>
        </div>
        ${pocketStackBar(p, scale, colorOf(memberId))}
        <div class="pkrow-sub">${sub.join(' · ')}</div>
        ${p.ceiling > 0 ? `<div class="pkrow-sub">${over ? `<span class="red">${tr('از سقف رد شد')}</span>` : `<span class="muted">${tr('مانده')} ${fmtShort(left)}</span>`}</div>` : ''}
      </button>`;
    })
    .join('');
  const budget = budgetOf(mk);
  const hasCap = rows.some((r) => r.p.ceiling > 0);
  return `<div class="card">
    <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:6px">
      <h3 style="margin:0;display:flex;align-items:center">${icon('cat_need')} ${pk.isMe ? tr('پاکت‌های من') : tr('پاکت‌های {n}', { n: esc(m.name) })}</h3>
      <button class="btn sm ghost" onclick="openBudgetForm('${mk}')">${budget ? tr('act.budget') : tr('act.setBudget')}</button>
    </div>
    ${budgetTotal > 0 ? `<div class="small muted" style="margin-bottom:6px">${tr('میله نسبت به کلِ بودجهٔ {n} است', { n: fmtShort(budgetTotal) })}</div>` : ''}
    <div class="pklegend" style="--mc:${colorOf(memberId)}">
      <span><i class="sw s-self"></i>${tr('از جیبِ خودم')}</span>
      <span><i class="sw s-oth"></i>${tr('از جیبِ دیگران')}</span>
      <span><i class="sw s-for"></i>${tr('برای دیگران')}</span>
      ${hasCap ? `<span><i class="sw s-cap"></i>${tr('سقفِ پاکت')}</span>` : ''}
    </div>
    <div class="pkrows">${body}</div>
    ${opts && opts.extra ? opts.extra : ''}
  </div>`;
}

// ── خروجی‌های «بدون حساب»: دیدن و وصل‌کردن به حساب ──────────────────────────
export function famOpenNoAccount(mk) {
  const list = sharedWithoutAccount(mk);
  if (!list.length) {
    toast(tr('خرجِ مشترکِ بدونِ حسابی نیست'));
    return;
  }
  const rows = list
    .map((t) => {
      const payer = t.payerId ? memberName(t.payerId) : tr('—');
      return `<div class="item">
        <div class="ib" onclick="openTxForm(findTx('${t.id}'))">${icon('arrowOut')}</div>
        <div class="mid" onclick="openTxForm(findTx('${t.id}'))">
          <div class="t1">${esc(t.note || tr('tx.expense'))}</div>
          <div class="t2">${tr('پرداخت‌کننده: {n}', { n: esc(payer) })} · ${fmtShort(t.amount || 0)}</div>
        </div>
        <div class="amt-col">
          <button class="btn sm" onclick="famAttachAccount('${t.id}')">${tr('وصل به حساب')}</button>
        </div>
      </div>`;
    })
    .join('');
  openModal(`
    <button class="x" onclick="closeModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${tr('خرجِ مشترکِ بدونِ حساب')}</h2>
    <div class="small muted" style="margin:-6px 0 12px">${tr('این خرج‌ها ثبت شده‌اند ولی به هیچ حسابی وصل نیستند. وصل‌کردنشان فقط حساب را درست می‌کند؛ سهم‌بندی و پرداخت‌کننده عوض نمی‌شود.')}</div>
    ${rows}
  `);
}

// وصل‌کردنِ یک خرجِ بدونِ حساب به یک حساب — سهم‌بندی/پرداخت‌کننده/پاکت دست‌نخورده
export function famAttachAccount(txId) {
  const t = (state.transactions || []).find((x) => x.id === txId);
  if (!t) return;
  const accts = activeAccounts();
  if (!accts.length) {
    toast(tr('اول یک حساب بساز'));
    return;
  }
  openSubModal(`
    <button class="x" onclick="closeSubModal()" aria-label="${tr('بستن')}">${icon('x')}</button>
    <h2>${tr('وصل به کدام حساب؟')}</h2>
    <div class="small muted" style="margin:-6px 0 12px">${tr('فقط موجودی و حسابِ این خرج درست می‌شود.')}</div>
    ${accts.map((a) => `<button type="button" class="item" style="width:100%;text-align:right;cursor:pointer" onclick="famDoAttach('${t.id}','${a.id}')">
        <div class="ib">${icon('card')}</div>
        <div class="mid"><div class="t1">${esc(a.name)}</div><div class="t2">${esc(institutionOf(a) || tr(a.type))}${a.scope === 'shared' ? ' · ' + tr('اشتراکی') : ''}</div></div>
      </button>`).join('')}
  `);
}

export function famDoAttach(txId, acctId) {
  removeFamilyNotice(txId);
  const t = (state.transactions || []).find((x) => x.id === txId);
  if (!t) return;
  const a = accountById(acctId);
  if (!a) return;
  const prev = t.accountId;
  t.accountId = acctId;
  t.updatedAt = Date.now();
  save();
  closeSubModal();
  closeModal();
  import('./view.js').then((m) => m.render());
  toast(tr('به حسابِ {n} وصل شد', { n: a.name }));
}

// ارزشِ خانواده: «کالا» (هر سند یک‌بار با مبلغِ کامل) در برابرِ «فایده»
// (هر تومان به‌اضافهٔ سهم‌هایی که دیگران از آن خوردند).
export function familyValue(mk) {
  const fl = familyFlow(mk);
  let added = 0;
  for (const m of members()) added += memberPocket(mk, m.id).total.fromOthers;
  return { goods: fl.total, added, value: fl.total + added };
}

// جدولِ کوتاهِ اعضا: مصرفِ هرکس، از جیبِ خودش، از جیبِ دیگران، و پولی که برای دیگران داده
export function familyMembersTableHtml(mk) {
  const ms = members();
  if (ms.length < 2) return '';
  const rows = ms
    .map((m) => {
      const t = memberPocket(mk, m.id).total;
      const me = m.id === myMemberId();
      return `<tr>
        <th style="color:${colorOf(m.id)}">${me ? tr('خودم') : esc(m.name)}</th>
        <td><b>${fmtShort(t.charge)}</b></td>
        <td>${fmtShort(t.consumed)}</td>
        <td>${fmtShort(t.fromSelf)}</td>
        <td>${t.fromOthers ? `<span class="muted">${fmtShort(t.fromOthers)}</span>` : '·'}</td>
        <td>${t.paidForOthers ? `<span class="warn">${fmtShort(t.paidForOthers)}</span>` : '·'}</td>
      </tr>`;
    })
    .join('');
  return `<div class="card">
    <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:6px">
      <h3 style="margin:0;display:flex;align-items:center">${icon('user')} ${tr('خرجِ هر عضو')}</h3>
    </div>
    <div class="memtabwrap"><table class="memtab">
      <thead><tr>
        <th></th>
        <th>${tr('از پاکت کم شد')}</th>
        <th>${tr('مصرف')}</th>
        <th>${tr('از جیبِ خودش')}</th>
        <th>${tr('از جیبِ دیگران')}</th>
        <th>${tr('برای دیگران')}</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
  </div>`;
}

// ── کارتِ خانواده در گزارش ───────────────────────────────────────────────────
export function familyCardHtml(mk) {
  const ms = members();
  if (!ms.length) {
    // نقطهٔ ورودِ خانواده: یک نوارِ باریک، نه کارتِ بزرگ
    return `<div class="hint" style="display:flex;align-items:center;gap:8px;justify-content:space-between">
      <span>${icon('user')} ${tr('اعضای خانواده را اضافه کن تا خرجِ مشترک تقسیم شود.')}</span>
      <button type="button" class="btn sm" onclick="openMembersSheet()">${tr('افزودن عضو')}</button>
    </div>`;
  }
  const me = myMemberId();
  const noAcc = sharedWithoutAccount(mk);
  const notices = familyNoticesFor(me);
  const noticeHtml = notices.length
    ? `<div class="ins" style="margin-top:8px">${icon('alert')}<span>${tr('{n} تراکنشِ مشترکِ بدونِ حساب ثبت شده؛ حسابت را وصل کن.', { n: toFa(notices.length) })}</span>
        <button type="button" class="btn sm" onclick="famOpenNoAccount('${mk}')">${tr('وصل کردن')}</button></div>`
    : '';
  // اگر هنوز «من» تعیین نشده، یادآوریِ مهم
  const noMe = !me
    ? `<div class="hint" style="margin-top:8px;color:var(--orange)">${icon('info')} ${tr('هنوز نگفتی کدام‌یک از شما خودتی. روی «من کن» بزن تا خرجِ شخصی و گزارشِ درست را ببینی.')}</div>`
    : '';
  return `<div class="card">
    <div class="row" style="justify-content:space-between;align-items:center;margin-bottom:8px">
      <h3 style="margin:0;display:flex;align-items:center">${icon('user')} ${tr('خانواده')}</h3>
      <button class="btn sm ghost" onclick="openMembersSheet()">${tr('اعضا')}</button>
    </div>
    ${noMe}
    ${noticeHtml}
    ${ms.length > 1 ? (() => {
      const fv = familyValue(mk);
      return `<div class="famstats">
        <div class="stat"><div class="lbl">${tr('کالا')}</div><div class="val">${fmtShort(fv.goods)}</div></div>
        <div class="stat"><div class="lbl">${tr('فایده')}</div><div class="val green">${fmtShort(fv.value)}</div></div>
        <div class="stat"><div class="lbl">${tr('افزوده')}</div><div class="val blue">${fmtShort(fv.added)}</div></div>
      </div>`;
    })() : ''}
    ${noAcc.length ? `<button type="button" class="btn sm ghost" style="margin-top:8px" onclick="famOpenNoAccount('${mk}')">${icon('info')} ${tr('{n} خرجِ مشترکِ بدونِ حساب ({v})', { n: toFa(noAcc.length), v: fmtShort(noAcc.reduce((s, t) => s + (t.amount || 0), 0)) })}</button>` : ''}
  </div>`;
}
