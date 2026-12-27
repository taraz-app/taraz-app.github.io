// ─── مدلِ دامنهٔ «دفتر مشترک» (مستقل از هر transport) ──────────────────────
//
// این ماژول هیچ وابستگی‌ای به DOM، رمزنگاری یا درایو ندارد؛ فقط داده می‌گیرد
// و داده می‌دهد. به همین دلیل می‌شود آن را مستقیم در Node تست کرد و بعداً
// transportِ دیگری (backend، WebSocket، …) هم به آن وصل شود بدون آنکه منطقِ
// داده عوض شود.
//
// ── مدلِ رکورد ────────────────────────────────────────────────────────────
// هر چیزِ مشترک یک «رکورد» است:
//
//   {
//     id:       'tx:abc'      ← شناسهٔ یکتا + نوع (namespaced)
//     kind:     'tx' | 'acct' | 'member' | 'plan'
//     data:     { ... }       ← فیلدهای خودِ رکورد (فقط چیزهای مشترک)
//     fv:       { f: {u, w} } ← مهرِ هر فیلد: u=زمان، w=شناسهٔ دستگاه
//     del:      {u, w, t}|null← tombstone (حذف) — مهرِ خودش را دارد
//     alt:      { f: [{v,u,w}] } ← مقادیرِ بازنده در تعارض (چیزی گم نمی‌شود)
//     updatedAt:<ms>         ← maxِ مهرها (برای نمایش و مرتب‌سازی)
//     rev:      <int>         ← شمارندهٔ نوشتن‌های واقعی
//   }
//
// چرا مهرِ «به‌ازایِ هر فیلد» و نه فقط برای رکورد؟
//   چون دو نفر ممکن است هم‌زمان دو فیلدِ *متفاوت*ِ یک تراکنش را عوض کنند
//   (یکی مبلغ، یکی یادداشت). با مهرِ رکوردی، یکی از دو تغییر گم می‌شد.
//   با مهرِ فیلدی، هر دو حفظ می‌شوند.
//
// ── مدلِ تعارض (صریح، تست‌شده و بدون از‌دست‌رفتنِ تغییر) ────────────────
//   • ادغام «سه‌طرفه» است: local × remote × base (base = آخرین نسخه‌ای که دو
//     طرف روی آن توافق داشتند). اگر فقط یک طرف فیلدی را عوض کرده باشد همان
//     برنده است ⇒ هیچ تغییری گم نمی‌شود.
//   • اگر هر دو طرف یک فیلدِ یکسان را عوض کرده باشند ⇒ تعارضِ واقعی است:
//     برنده با (زمان، دستگاه) انتخاب می‌شود و **مقدارِ بازنده در `alt`
//     نگه داشته می‌شود** ⇒ هیچ داده‌ای برای همیشه گم نمی‌شود و کاربر
//     می‌تواند آن را ببیند و برگرداند.
//   • حذف = tombstone با مهرِ خودش. tombstone برنده است مگر آنکه طرفِ مقابل
//     *بعد از آن* رکورد را واقعاً عوض کرده باشد (و آن‌وقت رکورد زنده می‌شود).
//   • ادغام «idempotent» و «commutative» است: ادغام دوبارهٔ همان دو ورودی
//     همان نتیجه را می‌دهد و ترتیبِ ورودی‌ها نتیجه را عوض نمی‌کند.
//     به همین دلیل نیازی به CAS/ETag (که در Drive v3 مستند نیست) نداریم:
//     هر دستگاه کپیِ خودش را نگه می‌دارد و هر چرخه، unionِ کامل را
//     دوباره می‌نویسد؛ پس هیچ تغییری برای همیشه گم نمی‌شود.
//
// ── چه چیزی «مشترک» است؟ ────────────────────────────────────────────────
//   • تراکنش‌هایی که `shared: true` دارند (همهٔ انواع: خرج، درآمد، انتقال،
//     فاکتور، برگشتِ پول …).
//   • حساب‌هایی که `scope === 'shared'` دارند.
//   • طرح‌هایی (اقساط) که `shared: true` دارند — سهم‌بندی در سطحِ طرح.
//   • اعضای خانواده (`members`) تا سهم‌ها و اسم‌ها برای هر دو طرف یکی باشد.
//
// ── چه چیزی «شخصی» است و هرگز وارد فایلِ مشترک نمی‌شود؟ ─────────────────
//   • یادداشتِ شخصیِ تراکنش (`reflect`)، قرض‌ها و بدهی‌ها (`debtId`)،
//     بودجه‌ها، نرخ‌های شخصی، سرمایه‌گذاری‌ها، سلامت، یادآورها و هر چیزِ
//     شخصیِ دیگر.

export const SHARED_VERSION = 1;
export const SHARED_FILE_KIND = 'capital-shared-v1';

// شناسهٔ رکورد: نوع + ':' + شناسهٔ اصلی. پیشوندِ نوع از برخوردِ شناسه‌ها
// جلوگیری می‌کند و «نوع» را هم در خودِ شناسه حمل می‌کند.
export function recId(kind, id) {
  return kind + ':' + id;
}
export function kindOf(id) {
  return String(id || '').split(':')[0] || '';
}
export function rawId(id) {
  const s = String(id || '');
  const i = s.indexOf(':');
  return i < 0 ? s : s.slice(i + 1);
}

// ─── مهرها (version stamp) ────────────────────────────────────────────────
// مهر = { u: زمانِ میلی‌ثانیه, w: شناسهٔ دستگاه }. مقایسه: اول زمان، بعد
// شناسهٔ دستگاه ⇒ ترتیبِ کلی و قطعی ⇒ انتخابِ برنده همیشه یکسان است.
export function stamp(u, w) {
  return { u: Number(u) || 0, w: String(w || '') };
}
export function cmpStamp(a, b) {
  const au = (a && a.u) || 0;
  const bu = (b && b.u) || 0;
  if (au !== bu) return au > bu ? 1 : -1;
  const aw = String((a && a.w) || '');
  const bw = String((b && b.w) || '');
  if (aw === bw) return 0;
  return aw > bw ? 1 : -1;
}
export function newerStamp(a, b) {
  return cmpStamp(a, b) >= 0 ? a : b;
}

// ─── فیلدهایی که از هر نوع رکورد به فایلِ مشترک می‌روند ───────────────────
// فهرستِ سفید (نه سیاه): هر چیزی که اینجا نباشد شخصی است و صادر نمی‌شود.
const TX_FIELDS = [
  'amount', 'accountId', 'note', 'dateISO', 'time', 'type', 'cat', 'shared',
  'split', 'payerId', 'forId', 'sub', 'tags', 'kind', 'lines', 'unitPrice',
  'qty', 'unit', 'planId', 'planTag', 'refund', 'refundOf', 'pair', 'nobal',
  'interest', 'cur',
];
const ACCT_FIELDS = [
  'name', 'bank', 'type', 'currency', 'initial', 'scope', 'showBalance',
  'ownerId', 'last4', 'bankId', 'archived',
];
const PLAN_FIELDS = [
  'kind', 'mode', 'title', 'accountId', 'cat', 'sub', 'note', 'shared', 'split',
  'payerId', 'rows', 'rate', 'principal', 'startISO', 'cashPrice', 'lines',
  'badDebt', 'disburseAccountId', 'disburseTime', 'disburseTxId', 'createdISO',
  'incomeMode', 'cancelled',
];
const MEMBER_FIELDS = ['name', 'weight', 'createdAt'];

// فیلدهایی که «محاسبه‌شده» یا «شخصی» هستند و نباید صادر شوند.
const DERIVED = new Set(['month', 'updatedAt', 'id', 'reflect', 'debtId']);

function pick(obj, fields) {
  const out = {};
  for (const f of fields) {
    if (DERIVED.has(f)) continue;
    if (obj && obj[f] !== undefined) out[f] = obj[f];
  }
  return out;
}
export { pick };

// ─── مقایسهٔ مقدارها (deep، بدون وابستگی) ─────────────────────────────────
export function sameVal(a, b) {
  if (a === b) return true;
  if (a === null || b === null || a === undefined || b === undefined) return false;
  if (typeof a !== typeof b) return false;
  if (typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!sameVal(a[i], b[i])) return false;
    return true;
  }
  const ka = Object.keys(a).sort();
  const kb = Object.keys(b).sort();
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i]) return false;
    if (!sameVal(a[ka[i]], b[ka[i]])) return false;
  }
  return true;
}
export function sameData(a, b) {
  return sameVal(a || {}, b || {});
}

// ─── ۱) استخراجِ subsetِ مشترک از حالتِ برنامه ─────────────────────────────
// کدام تراکنش «مشترک» است؟ تگِ `shared` مستقل از نوعِ حساب است.
export function isSharedTx(t) {
  return !!(t && t.shared === true);
}
export function isSharedAcct(a) {
  return !!(a && a.scope === 'shared');
}
export function isSharedPlan(p) {
  return !!(p && p.shared === true);
}

// از حالتِ برنامه، «نمایِ مشترک» را بیرون می‌کشد.
// خروجی: { [recId]: {kind, data} }
export function extractShared(state) {
  const out = {};
  const st = state || {};
  const baseCur = st.baseCurrency || '';

  for (const t of st.transactions || []) {
    if (!isSharedTx(t) || !t.id) continue;
    const acct = (st.accounts || []).find((x) => x && x.id === t.accountId);
    const data = pick(t, TX_FIELDS);
    // واحدِ مبلغ: واحدِ حساب، و اگر حساب نبود ⇒ واحدِ پایهٔ همین دفتر.
    // اگر تراکنش از قبل واحدی دارد (یعنی از دفترِ مشترک آمده) همان را
    // نگه می‌داریم؛ وگرنه هر چرخهٔ همگام‌سازی «ویرایشِ phantom» می‌ساخت و
    // مقدارِ طرفِ مقابل را بی‌دلیل بازنویسی می‌کرد.
    if (data.cur === undefined) data.cur = (acct && acct.currency) || baseCur || '';
    out[recId('tx', t.id)] = { kind: 'tx', data };
  }
  for (const a of st.accounts || []) {
    if (!isSharedAcct(a) || !a.id) continue;
    out[recId('acct', a.id)] = { kind: 'acct', data: pick(a, ACCT_FIELDS) };
  }
  for (const p of st.installments || []) {
    if (!isSharedPlan(p) || !p.id) continue;
    out[recId('plan', p.id)] = { kind: 'plan', data: pick(p, PLAN_FIELDS) };
  }
  for (const m of st.members || []) {
    if (!m || !m.id) continue;
    out[recId('member', m.id)] = { kind: 'member', data: pick(m, MEMBER_FIELDS) };
  }
  return out;
}

// نرخ‌های لازم برای خواندنِ مبالغِ مشترک (واحدِ حساب‌های مشترک).
// نرخ، دادهٔ شخصی نیست؛ بدونِ آن مبلغِ مشترک روی دستگاهِ دوم بی‌معنا می‌شود.
export function sharedRates(state) {
  const out = {};
  const st = state || {};
  const need = new Set();
  for (const a of st.accounts || []) if (isSharedAcct(a) && a.currency) need.add(a.currency);
  for (const t of st.transactions || []) {
    if (!isSharedTx(t)) continue;
    const a = (st.accounts || []).find((x) => x && x.id === t.accountId);
    const c = (a && a.currency) || st.baseCurrency || '';
    if (c) need.add(c);
  }
  for (const c of need) {
    const r = (st.rates || {})[c];
    if (typeof r === 'number' && r > 0) out[c] = r;
  }
  return out;
}

// ─── ۲) تبدیلِ «نمایِ محلی» به رکوردهای دارای مهر ─────────────────────────
// cur = آنچه برنامه الان در حالت دارد؛ known = آنچه دفترِ مشترک می‌شناسد.
// تغییرِ محلی (ویرایش یا حذف) اینجا مهر می‌خورد؛ فیلدهای دست‌نخورده مهرِ
// قبلیِ خود را نگه می‌دارند ⇒ لازم نیست کلِ رکورد دوباره مهر بخورد.
export function reconcile(cur, known, { writerId, now } = {}) {
  const out = {};
  const ts = now || Date.now();
  const w = writerId || 'w_unknown';

  for (const id of Object.keys(known || {})) {
    const rec = known[id];
    const c = cur ? cur[id] : null;
    if (!c) {
      // از دفترِ مشترک ناپدید شده ⇒ حذفِ محلی ⇒ tombstone
      if (rec.del) {
        out[id] = rec; // tombstoneِ موجود دست‌نخورده
      } else {
        out[id] = Object.assign({}, rec, {
          updatedAt: ts,
          rev: (rec.rev || 0) + 1,
          writerId: w,
          del: stamp(ts, w) && { u: ts, w, t: ts },
        });
      }
      continue;
    }
    if (rec.del) {
      // رکوردی که قبلاً حذف شده بود دوباره در برنامه ظاهر شده ⇒ زنده شد
      out[id] = Object.assign({}, rec, {
        updatedAt: ts,
        rev: (rec.rev || 0) + 1,
        writerId: w,
        del: null,
        data: c.data,
        fv: fvOf(c.data, ts, w),
      });
      continue;
    }
    // فیلد‌به‌فیلد: کدام فیلدها نسبت به نسخهٔ شناخته‌شده عوض شده‌اند؟
    const oldData = rec.data || {};
    const oldFv = rec.fv || {};
    const fv = Object.assign({}, oldFv);
    const data = Object.assign({}, oldData);
    let changed = false;
    for (const k of Object.keys(c.data)) {
      if (!sameVal(c.data[k], oldData[k])) {
        fv[k] = { u: ts, w };
        data[k] = c.data[k];
        changed = true;
      } else if (!oldFv[k]) {
        // مقدار یکی است ولی مهر ندارد ⇒ مهر تازه می‌گیرد (اولینِ بعد از ادغام)
        fv[k] = { u: ts, w };
        changed = true;
      }
    }
    // فیلدی که دیگر در حالت نیست ⇒ «پاک شده» ⇒ مقدارِ null با مهرِ تازه
    for (const k of Object.keys(oldData)) {
      if (c.data[k] === undefined && oldData[k] !== undefined && oldData[k] !== null) {
        fv[k] = { u: ts, w };
        data[k] = null;
        changed = true;
      }
    }
    if (!changed) {
      out[id] = rec;
      continue;
    }
    out[id] = {
      id,
      kind: c.kind || rec.kind,
      updatedAt: ts,
      rev: (rec.rev || 0) + 1,
      writerId: w,
      del: null,
      data,
      fv,
      alt: rec.alt,
    };
  }

  for (const id of Object.keys(cur || {})) {
    if (out[id]) continue;
    const c = cur[id];
    out[id] = {
      id,
      kind: c.kind,
      updatedAt: ts,
      rev: 1,
      writerId: w,
      del: null,
      data: c.data,
      fv: fvOf(c.data, ts, w),
    };
  }
  return out;
}

// مهرِ اولیه برای همهٔ فیلدهای یک رکوردِ تازه
function fvOf(data, ts, w) {
  const fv = {};
  for (const k of Object.keys(data || {})) fv[k] = { u: ts, w };
  return fv;
}

// ─── ۳) ادغام ─────────────────────────────────────────────────────────────
function maxStampOf(rec) {
  let best = null;
  const fv = (rec && rec.fv) || {};
  for (const k of Object.keys(fv)) {
    const s = fv[k];
    if (!best || cmpStamp(s, best) > 0) best = s;
  }
  if (rec && rec.del && (!best || cmpStamp(rec.del, best) > 0)) best = rec.del;
  return best;
}
function stampOf(rec, field) {
  return (rec && rec.fv && rec.fv[field]) || null;
}

// نگه‌داشتنِ مقدارِ بازنده تا چیزی گم نشود
function pushAlt(alt, field, value, st) {
  const list = alt[field] || (alt[field] = []);
  for (const a of list) {
    if (a && sameVal(a.v, value) && cmpStamp(a, st) === 0) return alt;
  }
  list.push({ v: value, u: st.u, w: st.w });
  return alt;
}

function mergeOne(id, l, r, b, conflicts) {
  const ld = !!l.del;
  const rd = !!r.del;

  // ── هر دو حذف کرده‌اند ──
  if (ld && rd) {
    const win = cmpStamp(l.del, r.del) >= 0 ? l : r;
    return win === l ? l : r;
  }

  // ── یکی حذف کرده، یکی زنده است ──
  if (ld || rd) {
    const delRec = ld ? l : r;
    const liveRec = ld ? r : l;
    const delStamp = delRec.del;
    const liveStamp = maxStampOf(liveRec);
    const liveNewer = liveStamp && cmpStamp(liveStamp, delStamp) > 0;
    if (!liveNewer) {
      // حذف برنده است (طرفِ مقابل بعد از حذف چیزی را عوض نکرده)
      return delRec;
    }
    // طرفِ مقابل بعد از حذف، رکورد را واقعاً عوض کرده ⇒ رکورد زنده می‌شود
    conflicts.push({
      id,
      kind: l.kind || r.kind,
      field: '*',
      reason: 'delete-vs-edit',
      local: { deletedAt: l.del ? l.del.u : 0, updatedAt: l.updatedAt, writerId: l.writerId },
      remote: { deletedAt: r.del ? r.del.u : 0, updatedAt: r.updatedAt, writerId: r.writerId },
    });
    // زنده‌شدن ⇒ مهرِ «زنده‌شدن» از مهرِ حذف تازه‌تر است
    const resStamp = { u: Math.max(delStamp.u, liveStamp.u) + 1, w: liveRec.writerId };
    return mergeFields(id, l, r, b, conflicts, { resurrect: resStamp });
  }

  // ── هر دو زنده ──
  return mergeFields(id, l, r, b, conflicts, null);
}

function mergeFields(id, l, r, b, conflicts, opts) {
  const resurrect = (opts && opts.resurrect) || null;
  const data = {};
  const fv = {};
  const alt = {};
  const lfv = l.fv || {};
  const rfv = r.fv || {};
  const ld = l.data || {};
  const rd = r.data || {};
  const keys = new Set([...Object.keys(ld), ...Object.keys(rd)]);

  for (const k of keys) {
    const lHas = Object.prototype.hasOwnProperty.call(ld, k);
    const rHas = Object.prototype.hasOwnProperty.call(rd, k);
    const lv = lHas ? ld[k] : undefined;
    const rv = rHas ? rd[k] : undefined;
    const ls = lfv[k] || null;
    const rs = rfv[k] || null;

    // «حذفِ فیلد» با مقدارِ null نمایش داده می‌شود؛ مهرِ آن در fv است.
    const lDel = lHas && lv === null;
    const rDel = rHas && rv === null;

    if (!lHas && !rHas) continue;

    if (!lHas) {
      // فقط طرفِ مقابل این فیلد را دارد
      if (rs) {
        data[k] = rv;
        fv[k] = rs;
      } else {
        data[k] = rv;
        fv[k] = { u: r.updatedAt || 0, w: r.writerId };
      }
      continue;
    }
    if (!rHas) {
      // فقط محلی این فیلد را دارد (شاید حذفش کرده باشد)
      data[k] = lv;
      fv[k] = ls || { u: l.updatedAt || 0, w: l.writerId };
      continue;
    }

    if (sameVal(lv, rv)) {
      data[k] = lv;
      fv[k] = newerStamp(ls, rs) || ls || rs;
      continue;
    }

    // مقدارها فرق دارند ⇒ یکی تازه‌تر است
    const lsx = ls || { u: 0, w: '' };
    const rsx = rs || { u: 0, w: '' };
    const c = cmpStamp(lsx, rsx);
    const bHas = b && b.data ? Object.prototype.hasOwnProperty.call(b.data, k) : false;
    const bVal = bHas ? b.data[k] : undefined;

    if (c === 0) {
      // مهرِ یکسان ولی مقدارِ متفاوت: حالتِ نادر؛ مقدارِ محلی می‌ماند
      data[k] = lv;
      fv[k] = lsx;
      continue;
    }

    if (c > 0) {
      // محلی تازه‌تر است
      data[k] = lv;
      fv[k] = lsx;
      // اگر مقابل فیلد را حذف کرده بود، آن حذف «بازنده» است و نگهش می‌داریم
      const rChanged = !bHas || !sameVal(rv, bVal);
      if (rChanged && !rDel) pushAlt(alt, k, rv, rsx);
      if (rDel) pushAlt(alt, k, null, rsx);
    } else {
      // طرفِ مقابل تازه‌تر است
      data[k] = rv;
      fv[k] = rsx;
      const lChanged = !bHas || !sameVal(lv, bVal);
      if (lChanged && !lDel) pushAlt(alt, k, lv, lsx);
      if (lDel) pushAlt(alt, k, null, lsx);
    }

    // گزارشِ تعارض: هر دو طرف از base فاصله گرفته‌اند ⇒ تعارضِ واقعی
    if (bHas) {
      const lChanged2 = !sameVal(lv, bVal);
      const rChanged2 = !sameVal(rv, bVal);
      if (lChanged2 && rChanged2) {
        conflicts.push({
          id,
          kind: l.kind || r.kind,
          field: k,
          reason: 'both-edited',
          local: lv,
          remote: rv,
          winner: c > 0 ? 'local' : 'remote',
        });
      }
    }
  }

  // مقادیرِ جاافتاده از قبلی (alt) هم نگه داشته می‌شوند
  const lAlt = (l.alt && l.alt) || {};
  const rAlt = (r.alt && r.alt) || {};
  for (const k of new Set([...Object.keys(lAlt), ...Object.keys(rAlt)])) {
    const list = (alt[k] && alt[k].slice()) || [];
    for (const src of [lAlt[k] || [], rAlt[k] || []]) {
      for (const a of src) {
        if (!a) continue;
        let dup = false;
        for (const x of list) {
          if (sameVal(x.v, a.v) && cmpStamp(x, a) === 0) { dup = true; break; }
        }
        if (!dup) list.push({ v: a.v, u: a.u, w: a.w });
      }
    }
    if (list.length) alt[k] = list;
  }

  const updatedAt = Math.max(l.updatedAt || 0, r.updatedAt || 0, resurrect ? resurrect.u : 0);
  const rev = Math.max(l.rev || 0, r.rev || 0);
  const win = cmpStamp(maxStampOf(l) || { u: 0, w: '' }, maxStampOf(r) || { u: 0, w: '' }) >= 0 ? l : r;
  return {
    id,
    kind: l.kind || r.kind,
    updatedAt,
    rev,
    writerId: win.writerId,
    del: null,
    data,
    fv,
    alt,
  };
}

// ادغامِ دو دفترِ مشترک. خروجی: {records, conflicts}
// base = آخرین نسخه‌ای که دو طرف رویش توافق داشتند (می‌تواند خالی باشد).
export function mergeRecords(local, remote, base) {
  const out = {};
  const conflicts = [];
  const ids = new Set([...Object.keys(local || {}), ...Object.keys(remote || {})]);
  for (const id of ids) {
    const l = local ? local[id] : null;
    const r = remote ? remote[id] : null;
    if (l && !r) {
      out[id] = l;
      continue;
    }
    if (!l && r) {
      out[id] = r;
      continue;
    }
    if (sameData(l.data, r.data) && !!l.del === !!r.del) {
      out[id] = cmpStamp(maxStampOf(l) || { u: 0, w: '' }, maxStampOf(r) || { u: 0, w: '' }) >= 0 ? l : r;
      continue;
    }
    out[id] = mergeOne(id, l, r, base ? base[id] : null, conflicts);
  }
  return { records: out, conflicts };
}

// ادغامِ نرخ‌ها (LWW ساده با مهرِ زمانی)
export function mergeRates(local, remote) {
  const out = Object.assign({}, remote || {});
  for (const c of Object.keys(local || {})) {
    const l = local[c];
    const r = out[c];
    if (!r || (l.u || 0) >= (r.u || 0)) out[c] = l;
  }
  return out;
}

// ─── ۴) نوشتنِ دفترِ مشترک روی حالتِ برنامه ────────────────────────────────
// رکوردهای زنده در جای خودشان می‌نشینند؛ tombstoneها رکورد را از حالتِ
// برنامه برمی‌دارند (ولی در دفترِ مشترک می‌مانند تا حذف پخش شود).
//
// مقدارِ `null` در data یعنی «این فیلد حذف شده» ⇒ در حالتِ برنامه کلیدِ
// مربوطه پاک می‌شود (نه اینکه null بگیرد).
function applyData(obj, data) {
  for (const k of Object.keys(data || {})) {
    if (data[k] === null) delete obj[k];
    else obj[k] = data[k];
  }
}

export function applyShared(state, records) {
  const report = { added: 0, updated: 0, removed: 0, removedMembers: [], restored: 0 };
  const st = state;
  if (!st) return report;

  const goneMembers = [];

  // ۱) اعضا
  const members = st.members || [];
  const keptMembers = [];
  for (const m of members) {
    const rec = records[recId('member', m.id)];
    if (rec && rec.del) {
      goneMembers.push(m.id);
      report.removed++;
      continue;
    }
    if (rec) {
      const changed = !sameData(pick(m, MEMBER_FIELDS), rec.data);
      applyData(m, rec.data);
      if (changed) report.updated++;
    }
    keptMembers.push(m);
  }
  st.members = keptMembers;

  // ۲) حساب‌ها
  const accounts = st.accounts || [];
  const keptAccounts = [];
  for (const a of accounts) {
    const rec = records[recId('acct', a.id)];
    if (rec && rec.del) {
      report.removed++;
      continue;
    }
    if (rec) {
      const changed = !sameData(pick(a, ACCT_FIELDS), rec.data);
      applyData(a, rec.data);
      if (changed) report.updated++;
    }
    keptAccounts.push(a);
  }
  st.accounts = keptAccounts;

  // ۳) طرح‌ها
  const plans = st.installments || [];
  const keptPlans = [];
  for (const p of plans) {
    const rec = records[recId('plan', p.id)];
    if (rec && rec.del) {
      report.removed++;
      continue;
    }
    if (rec) {
      const changed = !sameData(pick(p, PLAN_FIELDS), rec.data);
      applyData(p, rec.data);
      if (changed) report.updated++;
    }
    keptPlans.push(p);
  }
  st.installments = keptPlans;

  // ۴) تراکنش‌ها
  const txs = st.transactions || [];
  const keptTxs = [];
  for (const t of txs) {
    const rec = records[recId('tx', t.id)];
    if (rec && rec.del) {
      report.removed++;
      continue;
    }
    if (rec) {
      const changed = !sameData(pick(t, TX_FIELDS), rec.data);
      applyData(t, rec.data);
      if (changed) report.updated++;
    }
    keptTxs.push(t);
  }
  st.transactions = keptTxs;

  // ۵) رکوردهایی که در دستگاهِ ما نبودند ولی در دفترِ مشترک هستند
  const txById = new Map((st.transactions || []).map((t) => [t.id, t]));
  const acctById = new Map((st.accounts || []).map((a) => [a.id, a]));
  const planById = new Map((st.installments || []).map((p) => [p.id, p]));
  const memberById = new Map((st.members || []).map((m) => [m.id, m]));

  for (const id of Object.keys(records)) {
    const rec = records[id];
    if (!rec || rec.del) continue;
    const raw = rawId(id);
    if (rec.kind === 'tx') {
      if (!txById.has(raw)) {
        const nt = { id: raw };
        applyData(nt, rec.data);
        st.transactions.push(nt);
        report.added++;
      }
    } else if (rec.kind === 'acct') {
      if (!acctById.has(raw)) {
        const na = { id: raw };
        applyData(na, rec.data);
        st.accounts.push(na);
        report.added++;
      }
    } else if (rec.kind === 'plan') {
      if (!planById.has(raw)) {
        const np = { id: raw };
        applyData(np, rec.data);
        st.installments.push(np);
        report.added++;
      }
    } else if (rec.kind === 'member') {
      if (!memberById.has(raw)) {
        const nm = { id: raw };
        applyData(nm, rec.data);
        st.members.push(nm);
        report.added++;
      }
    }
  }

  // ۶) عضوِ حذف‌شده از سهمِ رکوردهای مشترک هم پاک می‌شود (مثل removeMember)
  if (goneMembers.length) {
    const gone = new Set(goneMembers);
    for (const t of st.transactions || []) {
      if (!t || !t.shared || !Array.isArray(t.split)) continue;
      const s = t.split.filter((x) => x && !gone.has(x.id));
      if (s.length !== t.split.length) t.split = s;
    }
    for (const p of st.installments || []) {
      if (!p || !p.shared || !Array.isArray(p.split)) continue;
      const s = p.split.filter((x) => x && !gone.has(x.id));
      if (s.length !== p.split.length) p.split = s;
    }
    report.removedMembers = goneMembers;
  }

  return report;
}

// ─── ۵) مقایسهٔ دو دفتر ────────────────────────────────────────────────────
// برابریِ «معنایی»: فقط محتوا مقایسه می‌شود، نه مهرها. برای تصمیمِ
// «آیا چیزی برای نوشتن هست؟» همین کافی است و جلوی pushهای بی‌مورد را می‌گیرد.
export function recordsEqual(a, b) {
  const ka = Object.keys(a || {}).sort();
  const kb = Object.keys(b || {}).sort();
  if (ka.length !== kb.length) return false;
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i]) return false;
    const x = a[ka[i]];
    const y = b[ka[i]];
    if (!!x.del !== !!y.del) return false;
    if (!sameData(x.data, y.data)) return false;
    if (!sameData(x.alt || {}, y.alt || {})) return false;
  }
  return true;
}

// برابریِ «سخت»: محتوا به‌علاوهٔ مهرها. برای همگام‌سازیِ دقیق (و برای
// تشخیصِ اینکه فایلِ دوردست همان چیزی است که ما داریم یا نه).
export function recordsIdentical(a, b) {
  if (!recordsEqual(a, b)) return false;
  for (const id of Object.keys(a || {})) {
    const x = a[id];
    const y = b[id];
    if (!sameData(x.fv || {}, y.fv || {})) return false;
  }
  return true;
}

// ─── ۶) یک دفترِ خالیِ تازه ───────────────────────────────────────────────
// ─── سیاستِ اشتراک‌گذاریِ دوباره ─────────────────────────────────────────
//
// «آیا طرفِ مقابل اجازه دارد این دفتر را با کسِ سوم به اشتراک بگذارد؟»
//
// این سیاست داخلِ همان پاکتِ رمز‌شده می‌رود ⇒ از راهِ فایلِ مشترک به هر
// دو طرف می‌رسد. تنها «دستگاهِ سازنده» می‌تواند آن را عوض کند (نشانهٔ
// سازندگی فقط روی همان دستگاه است و هرگز در فایل نمی‌رود).
//
// نکتهٔ صادقانه: این یک سیاستِ *داخلِ برنامه* است، نه دیوارِ رمزنگاری.
// گیرنده هم به فایل دسترسیِ نوشتن دارد و هم رمزِ مشترک را می‌داند، پس
// در صورتِ خواست می‌تواند بیرون از برنامه هم فایل را دستکاری کند. در
// مقابل، گوگل هم برای فایل‌های «My Drive» راهی برای قفل‌کردنِ اشتراک
// به غیرِ صاحب نمی‌دهد (تنها در Shared Drive ها با writersCanShare=false
// ممکن است) ⇒ بهترینِ در دسترس همین است.
export const DEFAULT_POLICY = { reshare: false };

export function normalizePolicy(p) {
  const o = p && typeof p === 'object' ? p : {};
  return { reshare: o.reshare === true };
}

export function emptyBook() {
  return {
    v: SHARED_VERSION,
    kind: SHARED_FILE_KIND,
    records: {},
    base: {},
    rates: {},
    policy: { reshare: false },
    updatedAt: 0,
  };
}
