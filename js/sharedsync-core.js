// ─── هستهٔ همگام‌سازیِ دفترِ مشترک (مستقل از DOM و transport) ──────────────
//
// این ماژول «الگوریتم» را نگه می‌دارد و هیچ وابستگی‌ای به DOM، localStorage یا
// درایو ندارد. همین ماژول هم در برنامه (با transportِ درایو) و هم در تست
// (با transportِ شبیه‌سازی‌شده) اجرا می‌شود ⇒ یک پاده‌سازی، یک حقیقت.
//
// الگوریتمِ هر چرخه:
//   ۱) خواندنِ نسخهٔ دوردست (اگر transport داشته باشیم)
//   ۲) رمزگشاییِ نسخهٔ دوردست
//   ۳) projection از حالتِ برنامه → «نمایِ مشترکِ» محلی
//   ۴) reconcile: مهرِ زدنِ تغییراتِ محلی و ساختنِ tombstone برای حذف‌ها
//   ۵) ادغامِ سه‌طرفه (local × remote × base)
//   ۶) نشاندنِ نتیجه روی حالتِ برنامه
//   ۷) نوشتنِ unionِ کامل به دوردست (اگر با نسخهٔ خوانده‌شده فرق کند)
//   ۸) به‌روزرسانیِ کتابِ محلی و «پایه»
//
// ─── پایه (base) چیست و چرا این‌قدر مهم است؟ ────────────────────────────
// «پایه» = آخرین تصویری از دفترِ مشترک که *این دستگاه* از طرفِ مقابل دیده
// بود. با داشتنِ پایه می‌شود فهمید که «این فیلد را هر دو طرف عوض کرده‌اند»
// (تعارضِ واقعی) یا فقط یکی عوض کرده (تغییرِ عادی).
//
// پایه باید «تصویرِ دوردست» باشد، نه «آنچه ما نوشتیم»:
//   • اگر پایه را روی خروجیِ push بگذاریم، یعنی ادعا کنیم طرفِ مقابل هم
//     تغییراتِ ما را پذیرفته — در حالی که شاید هنوز ندیده باشد! آن‌وقت
//     تعارضِ واقعی (هر دو طرف یک فیلد را عوض کرده‌اند) هرگز گزارش نمی‌شود.
//   • اگر پایه را روی «تصویرِ دوردست» بگذاریم، در چرخهٔ بعد می‌توانیم تفاوتِ
//     «تغییرِ من» و «تغییرِ او» را از هم جدا کنیم: local−base = تغییرِ من،
//     remote−base = تغییرِ او.
//
// نکتهٔ دوم: پایه ذاتاً مخصوصِ هر دستگاه است ⇒ در فایلِ مشترک نوشته نمی‌شود
// (فایل فقط «union» را نگه می‌دارد). گیرندهٔ فایل، پایه‌اش را از روی همان
// رکوردهایی که گرفته می‌سازد.
//
// ─── چرا «union/replay» و نه CAS؟ ─────────────────────────────────────────
// درایو v3 نه ETag دارد نه compare-and-swap. پس دو دستگاه ممکن است هم‌زمان
// بنویسند و یکی نوشتهٔ دیگری را بپوشاند. راه‌حل: هر نوشتن، *کلِ* unionِ
// چیزهایی است که آن دستگاه می‌داند (نه فقط تغییراتِ خودش). اگر نوشتنِ
// دیگری چیزی را پاک کند، دستگاهِ دوم در چرخهٔ بعد آن را دوباره می‌نویسد.
//
// نکتهٔ کلیدی: حتی اگر شبکه قطع باشد، گام‌های ۳ تا ۶ باید انجام شود تا
// تغییراتِ محلی «مهر» بخورند و در کتابِ محلی بمانند؛ وگرنه با برگشتِ
// شبکه گم می‌شدند.

import {
  extractShared,
  sharedRates,
  reconcile,
  mergeRecords,
  mergeRates,
  applyShared,
  normalizePolicy,
} from './sharedmodel.js';

// ─── یک چرخهٔ کامل ───────────────────────────────────────────────────────
// transport: { find() -> fileId|null, read(fileId) -> envelope, write(fileId, envelope) -> {fileId} }
//   یا null (حالتِ آفلاین: فقط کتابِ محلی به‌روز می‌شود)
// decrypt: (envelope) => Promise<book>
// seal:    (payload) => Promise<envelope>   payload = {v, kind, records, rates, updatedAt}
export async function syncBook(opts) {
  const {
    book,             // کتابِ محلی: { v, kind, records, base, rates }
    state,            // حالتِ برنامه
    transport,         // یا null
    writerId,
    now,
    fileId,           // شناسهٔ فایلِ شناخته‌شده (اگر داریم)
    decrypt,          // (envelope) => book  (برای رمزگشاییِ نسخهٔ دوردست)
    seal,             // (payload) -> envelope  (برای رمزکردنِ نسخهٔ ارسالی)
    isOwner,          // آیا این دستگاه، سازندهٔ دفتر است؟ (سیاست را می‌نویسد)
  } = opts;

  const out = {
    ok: true,
    fileId: fileId || '',
    report: null,
    conflicts: [],
    pushed: false,
    remoteRead: false,
    error: '',
  };

  if (!book) {
    out.ok = false;
    out.error = 'no-book';
    return out;
  }

  // ── ۱) خواندنِ نسخهٔ دوردست ──
  // remoteState:
  //   'ok'    → فایل را خواندیم و رمزگشایی هم شد
  //   'none'  → فایلی نبود (تازه می‌سازیم)
  //   'error' → خواندن یا رمزگشایی شکست خورد (نباید چیزی بنویسیم!)
  //   'local' → اصلاً transport نداریم (حالتِ کاملاً آفلاین)
  let remoteEnvelope = null;
  let remoteState = transport ? 'none' : 'local';
  if (transport) {
    try {
      if (!out.fileId) {
        const found = await transport.find();
        if (found) out.fileId = found;
      }
      if (out.fileId) {
        remoteEnvelope = await transport.read(out.fileId);
        out.remoteRead = true;
      }
    } catch (e) {
      out.error = 'read:' + String((e && e.message) || e);
      remoteState = 'error';
      remoteEnvelope = null;
    }
  }

  // ── ۲) رمزگشاییِ نسخهٔ دوردست ──
  let remoteBook = null;
  if (remoteEnvelope) {
    try {
      remoteBook = decrypt ? await decrypt(remoteEnvelope) : remoteEnvelope;
      if (!remoteBook || !remoteBook.records) remoteBook = null;
      else remoteState = 'ok';
    } catch (e) {
      out.error = 'decrypt:' + String((e && e.message) || e);
      remoteState = 'error';
      remoteBook = null;
    }
  }

  // ── ۳) projection + مهرِ تغییراتِ محلی (همیشه، حتی آفلاین) ──
  const cur = extractShared(state);
  const stamped = reconcile(cur, book.records || {}, { writerId, now: now || Date.now() });

  // ── ۴) ادغامِ سه‌طرفه ──
  //    پایه = آخرین تصویری که از طرفِ مقابل دیده بودیم.
  //    اگر پایه‌ای نداریم (دستگاهِ تازه‌ وصل شده) ولی رکوردی داریم، پایه را
  //    از روی همان رکوردهای خودمان می‌سازیم: چیزی که داریم، پایهٔ ماست.
  let base = book.base || {};
  if (!Object.keys(base).length && Object.keys(book.records || {}).length) {
    base = book.records;
  }
  let merged = stamped;
  let conflicts = [];
  if (remoteBook) {
    const m = mergeRecords(stamped, remoteBook.records, base);
    merged = m.records;
    conflicts = m.conflicts;
  }

  // ── ۵) نشاندن روی حالتِ برنامه ──
  const report = applyShared(state, merged);
  out.report = report;

  // ── ۶) نرخ‌ها (قبل از نوشتن، تا نسخهٔ ارسالی نرخِ درست را داشته باشد) ──
  const rates = remoteBook
    ? mergeRates(book.rates || {}, remoteBook.rates)
    : mergeRates(book.rates || {}, sharedRates(state));

  // ── ۶٫۱) سیاستِ اشتراک‌گذاریِ دوباره ──
  //    فقط دستگاهِ سازنده می‌تواند این سیاست را عوض کند. بقیه آن را از
  //    نسخهٔ دوردست می‌گیرند (fail-closed: نبودِ سیاست ⇒ «ممنوع»).
  const localPolicy = normalizePolicy(book.policy);
  let policy = localPolicy;
  if (!isOwner) {
    if (remoteBook) policy = normalizePolicy(remoteBook.policy);
  }

  // ── ۷) نوشتن به دوردست ──
  //    «union/replay»: نسخهٔ ارسالی = کلِ unionِ ادغام‌شده (نه فقط تغییراتِ
  //    خودمان) و در *هر* چرخه دوباره نوشته می‌شود. دلیلش این است که درایو
  //    v3 نه ETag دارد نه compare-and-swap؛ پس دو دستگاه ممکن است هم‌زمان
  //    بنویسند و یکی نوشتهٔ دیگری را بپوشاند. چون هر دستگاه کلِ unionِ
  //    خودش را هر بار می‌نویسد، در چرخهٔ بعدِ آن دستگاه، رکوردِ گم‌شده دوباره
  //    برمی‌گردد ⇒ همگرایی بدونِ سرور.
  //
  //    اگر نتوانستیم دوردست را بخوانیم، هیچ چیزی نمی‌نویسیم (نوشتن روی
  //    نسخه‌ای که ندیده‌ایم می‌تواند دادهٔ طرفِ مقابل را پاک کند).
  let pushOk = false;
  // گیرنده نباید فایلِ تازه بسازد: اگر فایلِ مشترک پیدا نشد (یا دسترسی
  // نبود)، ساختنِ نسخهٔ جدا باعث می‌شود دو دفترِ جدا از هم داشته باشیم و
  // تغییرها هرگز به هم نرسند. فقط سازنده می‌تواند فایل بسازد.
  const mayCreate = isOwner !== false;
  if (transport && remoteState !== 'error' && remoteState === 'none' && !mayCreate) {
    out.error = 'remote-file-missing';
  }
  if (transport && remoteState !== 'error' && !(remoteState === 'none' && !mayCreate)) {
    try {
      const payload = {
        v: book.v,
        kind: book.kind,
        records: merged,
        rates: rates || {},
        policy: policy,
        updatedAt: now || Date.now(),
      };
      const envelope = seal ? await seal(payload) : payload;
      const written = await transport.write(out.fileId, envelope);
      if (written && written.fileId) out.fileId = written.fileId;
      pushOk = true;
      out.pushed = true;
    } catch (e) {
      out.error = 'write:' + String((e && e.message) || e);
    }
  }

  // ── ۸) به‌روزرسانیِ کتابِ محلی و پایه ──
  book.records = merged;
  book.rates = rates;
  book.policy = policy;
  //    پایه = آخرین تصویرِ *دوردست* (نه آنچه ما نوشتیم!). اگر نتوانستیم
  //    دوردست را بخوانیم، پایهٔ قبلی دست‌نخورده می‌ماند تا تعارض‌ها درست تشخیص
  //    داده شوند.
  if (remoteState === 'ok') {
    book.base = remoteBook.records;
  } else if (remoteState === 'none' || remoteState === 'local') {
    //    فایل را ما می‌سازیم ⇒ پس از نوشتن، تصویرِ مشترک همان unionِ ماست.
    book.base = merged;
  }
  book.updatedAt = now || Date.now();

  out.conflicts = conflicts;
  return out;
}
