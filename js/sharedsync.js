// ─── همگام‌سازیِ دفترِ مشترک ───────────────────────────────────────────────
//
// این ماژول «چسب» بین مدلِ دامنه (`sharedmodel.js`)، گاوصندوقِ مشترک
// (`sharedvault.js`) و درایو است. الگوریتمِ خالص در `sharedsync-core.js` است و
// اینجا فقط کارهای وابسته به برنامه انجام می‌شود:
//   • نگه‌داشتنِ کتاب و پاکت در حافظه و روی دستگاه
//   • رمزکردن/رمزگشاییِ نسخهٔ دوردست
//   • زمان‌بندیِ polling
//
// قواعدِ کلیدی:
//   • فایلِ مشترک در درایو جداست: `capital-shared-v1.json` (جدا از فایلِ
//     شخصی `capital-app-data.json`) و کلیدِ رمزنگاریِ خودش را دارد.
//   • به CAS/ETag نیازی نیست (در Drive v3 مستند نیست): چون هر چرخه، unionِ
//     کامل دوباره نوشته می‌شود، حتی اگر دو دستگاه هم‌زمان بنویسند، در
//     چرخهٔ بعدی هر دو نسخه را می‌بینند و ادغام می‌کنند.

import { store } from './utils.js';
import { state, replaceState } from './state.js';
import { emptyBook, SHARED_FILE_KIND, SHARED_VERSION } from './sharedmodel.js';
import { syncBook } from './sharedsync-core.js';
import * as vault from './sharedvault.js';

export const SHARED_DRIVE_FILENAME = 'capital-shared-v1.json';
const LOCAL_KEY = 'capital_shared_book';
const VAULT_KEY = 'capital_shared_vault';
const WRITER_KEY = 'capital_shared_writer';
const FILE_KEY = 'capital_shared_file_id';
const POLL_MS = 45000;

// وضعیتِ محلی
let book = null; // کتابِ مشترکِ محلی (رکوردها + base + rates)
let envelope = null; // پاکتِ رمزنگاری‌شدهٔ محلی
let writerId = '';
let driveFileId = '';
let pollTimer = null;
let inFlight = false;
let lastSyncAt = 0;
let lastError = '';
let pendingPush = false;
let conflictLog = [];
let onConflict = () => {};

// ─── شناسهٔ دستگاه ────────────────────────────────────────────────────────
export function myWriterId() {
  if (writerId) return writerId;
  writerId = store.get(WRITER_KEY) || '';
  if (!writerId) {
    writerId = vault.makeWriterId();
    store.set(WRITER_KEY, writerId);
  }
  return writerId;
}

export function setOnConflict(fn) {
  onConflict = typeof fn === 'function' ? fn : () => {};
}

// ─── وضعیتِ عمومی ─────────────────────────────────────────────────────────
export function isEnabled() {
  return !!book;
}
export function status() {
  return {
    enabled: !!book,
    unlocked: vault.isUnlocked(),
    records: book ? Object.keys(book.records || {}).length : 0,
    lastSyncAt,
    lastError,
    pendingPush,
    conflicts: conflictLog.length,
    conflictList: conflictLog.slice(),
    fileId: driveFileId,
  };
}

// ─── ذخیرهٔ محلیِ کتاب و پاکت ────────────────────────────────────────────
function saveLocal() {
  if (book) store.set(LOCAL_KEY, JSON.stringify(book));
  if (envelope) store.set(VAULT_KEY, JSON.stringify(envelope));
}
export function loadLocalBook() {
  try {
    const raw = store.get(LOCAL_KEY);
    if (raw) book = JSON.parse(raw);
  } catch (e) {
    book = null;
  }
  try {
    const raw = store.get(VAULT_KEY);
    if (raw) envelope = JSON.parse(raw);
  } catch (e) {
    envelope = null;
  }
  driveFileId = store.get(FILE_KEY) || '';
  return book;
}

// ─── ساختِ دفترِ مشترکِ تازه ──────────────────────────────────────────────
// یک «رمزِ مشترک» می‌سازد که هر دو طرف باید آن را بدانند.
export async function createShared(passphrase) {
  envelope = await vault.createVault(passphrase);
  book = emptyBook();
  book.records = {};
  book.base = {};
  book.rates = {};
  await sealAndSave();
  return true;
}

// پذیرشِ یک پاکتِ دوردست (طرفِ دوم فایل را از درایو گرفته و رمز را وارد
// می‌کند) ⇒ کتابِ محلی از روی آن ساخته می‌شود.
//
// نکتهٔ مهم: رکوردها باید *قبل* از هر ادغامی روی حالتِ برنامه بنشینند.
// وگرنه «reconcile» آن‌ها را «حذف‌شدهٔ محلی» می‌فهمد و tombstone می‌سازد.
export async function adoptShared(remoteEnvelope, passphrase) {
  const res = await vault.tryUnlock(remoteEnvelope, passphrase);
  if (!res.ok) return { ok: false, reason: res.reason };
  envelope = remoteEnvelope;
  book = res.book && res.book.records ? res.book : emptyBook();
  if (!book.records) book.records = {};
  if (!book.base) book.base = {};
  const { applyShared } = await import('./sharedmodel.js');
  const rep = applyShared(state, book.records);
  if (rep.added || rep.updated || rep.removed) replaceState(state, { markDirty: false });
  await sealAndSave();
  return { ok: true, report: rep };
}

// بازکردنِ دفترِ مشترکِ محلی با رمزِ مشترک (بعد از بستنِ برنامه)
export async function unlockShared(passphrase) {
  if (!envelope) return { ok: false, reason: 'no-vault' };
  const res = await vault.tryUnlock(envelope, passphrase);
  if (!res.ok) return { ok: false, reason: res.reason };
  try {
    const raw = store.get(LOCAL_KEY);
    if (raw) book = JSON.parse(raw);
  } catch (e) {}
  if (!book) book = res.book || emptyBook();
  return { ok: true };
}

export function lockShared() {
  vault.lock();
}

export function disableShared() {
  book = null;
  envelope = null;
  vault.lock();
  driveFileId = '';
  store.set(LOCAL_KEY, '');
  store.set(VAULT_KEY, '');
  store.set(FILE_KEY, '');
  stopPolling();
}

// ─── رمزکردن و ذخیرهٔ کتاب ───────────────────────────────────────────────
async function sealAndSave() {
  if (!book || !envelope) return;
  try {
    // «base» مخصوصِ این دستگاه است و در فایلِ مشترک نوشته نمي‌شود؛
    // فقط unionِ رکوردها و نرخ‌ها به درایو مي‌رود.
    envelope = await vault.sealVault(payloadOf(book.records, book.rates));
  } catch (e) {
    lastError = 'seal:' + String((e && e.message) || e);
    return;
  }
  saveLocal();
}

// payloadِ فایلِ مشترک
function payloadOf(recs, rates) {
  return {
    v: book.v,
    kind: book.kind,
    records: recs || {},
    rates: rates || {},
    updatedAt: Date.now(),
  };
}

// «رمزِ مشترک» براي نمايشِ دوباره به طرفِ ديگر
export async function sharedPassphrase() {
  if (!envelope) return '';
  const p = await vault.readPassphrase(envelope);
  return p || '';
}

// ─── چرخهٔ همگام‌سازی ─────────────────────────────────────────────────────
// transport = { find, read, write }  (مثلاً sharedDriveTransport از js/sync.js)
export async function syncOnce(transport, opts = {}) {
  if (!book) return { ok: false, reason: 'no-book' };
  if (inFlight) return { ok: false, reason: 'busy' };
  if (!vault.isUnlocked()) return { ok: false, reason: 'locked' };
  inFlight = true;
  try {
    const out = await syncBook({
      book,
      state,
      transport: transport || null,
      writerId: myWriterId(),
      now: Date.now(),
      fileId: driveFileId,
      decrypt: async (env) => {
        const dk = vault.peekKey();
        if (!dk) throw new Error('locked');
        const text = await vault.decryptWithKey(dk, env);
        return JSON.parse(text);
      },
      seal: async (payload) => {
        // «پایه» (base) مخصوصِ این دستگاه است و در فایلِ مشترک نوشته
        // نمی‌شود؛ فقط unionِ رکوردها و نرخ‌ها می‌رود.
        envelope = await vault.sealVault(payload);
        saveLocal();
        return envelope;
      },
    });

    if (out.fileId && out.fileId !== driveFileId) {
      driveFileId = out.fileId;
      store.set(FILE_KEY, driveFileId);
    }
    if (out.report && (out.report.added || out.report.updated || out.report.removed)) {
      replaceState(state, { markDirty: false });
    }
    await sealAndSave();

    if (out.conflicts && out.conflicts.length) {
      conflictLog = out.conflicts.slice(-50);
      try {
        onConflict(conflictLog);
      } catch (e) {}
    } else if (opts.clearConflicts) {
      conflictLog = [];
    }

    lastSyncAt = Date.now();
    if (out.error) {
      lastError = out.error;
      pendingPush = true;
    } else {
      lastError = '';
      pendingPush = false;
    }
    return { ok: !out.error, ...out };
  } catch (e) {
    lastError = String((e && e.message) || e);
    pendingPush = true;
    return { ok: false, reason: lastError };
  } finally {
    inFlight = false;
  }
}

// ─── polling ──────────────────────────────────────────────────────────────
export function startPolling(transport, ms) {
  stopPolling();
  pollTimer = setInterval(() => {
    if (typeof document !== 'undefined' && document.hidden) return;
    syncOnce(transport, { clearConflicts: true });
  }, ms || POLL_MS);
  return pollTimer;
}
export function stopPolling() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

// ─── تغییراتِ محلی ⇒ علامتِ «نیاز به push» ───────────────────────────────
export function markDirty() {
  pendingPush = true;
}
export function isPendingPush() {
  return pendingPush;
}

export { emptyBook, SHARED_FILE_KIND, SHARED_VERSION };
