// ─── گاوصندوقِ دفترِ مشترک ─────────────────────────────────────────────────
//
// این گاوصندوق از گاوصندوقِ شخصی (`js/securestore.js`) جداست و کلیدِ دادهٔ
// خودش را دارد. دلیل:
//   • کلیدِ شخصی نباید هرگز به دستِ طرفِ دوم برسد؛
//   • فایلِ مشترک فقط «بخشِ مشترک» را دارد، پس کلیدِ جدا باعث می‌شود حتی
//     اگر کسی به فایلِ مشترک دسترسی پیدا کند، به داده‌های شخصی نرسد.
//
// ساختارِ پاکت (مشابهِ پاکتِ v2 ولی مستقل):
// {
//   v: 1,
//   kind: 'capital-shared-v1',
//   wraps: [ {kind:'pass', salt, iter, nonce, ct} ],  ← کلیدِ داده با «رمزِ مشترک» پیچیده شده
//   data: { nonce, ct },                             ← کتابِ مشترک رمزشده
//   meta: { createdAt, updatedAt }
// }
//
// «رمزِ مشترک» همان چیزی است که دو نفر با هم توافق می‌کنند؛ هیچ سروری در
// کار نیست و کلید هرگز از دستگاهِ اول بیرون نمی‌رود — فقط پیچیدگیِ آن
// با رمزِ مشترک ساخته می‌شود.
//
// ماژول هم یک APIِ «تک‌نمونه‌ای» (برای خودِ برنامه) دارد و هم یک APIِ
// «نمونه‌محور» (`createVault()` ⇒ یک شیءِ مستقل) تا در تست بتوان دو
// «دستگاه» را در یک پردازه شبیه‌سازی کرد.

import {
  generateDataKey,
  encryptData,
  decryptData,
  wrapDataKey,
  unwrapDataKey,
  b64,
} from './crypto.js';
import { SHARED_FILE_KIND, SHARED_VERSION, emptyBook } from './sharedmodel.js';

export const SHARED_VAULT_VERSION = 1;

// ─── ن��ونهٔ مستقلِ گاوصندوق ─────────────────────────────────────────────
export class SharedVault {
  constructor() {
    this.dk = null; // CryptoKey
    this.wrap = null; // {kind, salt, iter, nonce, ct}
    this.passCache = null; // «رمزِ مشترک» (برای نمایش دوباره به طرفِ دیگر)
    this.passEnc = null; // همان رمز، رمزشده زیرِ کلیدِ داده
  }

  get unlocked() {
    return !!this.dk;
  }

  // ساختِ گاوصندوقِ تازه با یک «رمزِ مشترک»
  async create(passphrase) {
    if (!passphrase) throw new Error('passphrase required');
    const dk = await generateDataKey();
    const wrap = await wrapDataKey(dk, passphrase, 'pass');
    // «رمزِ مشترک» خودش هم زیرِ کلیدِ داده رمز می‌شود تا بتوان آن را بعداً
    // به طرفِ دیگر نشان داد، بدونِ اینکه متنِ ساده جایی بنشیند.
    const passEnc = await encryptData(dk, JSON.stringify(passphrase));
    const env = {
      v: SHARED_VAULT_VERSION,
      kind: SHARED_FILE_KIND,
      wraps: [wrap],
      data: await encryptData(dk, JSON.stringify(emptyBook())),
      pass: passEnc,
      meta: { createdAt: Date.now(), updatedAt: Date.now() },
    };
    this.dk = dk;
    this.wrap = wrap;
    this.passCache = passphrase;
    this.passEnc = passEnc;
    return env;
  }

  // بازکردنِ گاوصندوق با رمزِ مشترک ⇒ کتابِ مشترک
  async unlock(env, passphrase) {
    if (!env || !env.wraps) throw new Error('no-vault');
    const wrap = env.wraps.find((w) => w.kind === 'pass');
    if (!wrap) throw new Error('no-usable-wrap');
    let dk;
    try {
      dk = await unwrapDataKey(wrap, passphrase);
    } catch (e) {
      throw new Error('wrong-pass');
    }
    const text = await decryptData(dk, env.data);
    const book = JSON.parse(text);
    this.dk = dk;
    this.wrap = wrap;
    this.passCache = passphrase;
    this.passEnc = env.pass || null;
    return book;
  }

  // «رمزِ مشترک» را برمی‌گرداند تا بتوان دوباره به طرفِ دیگر نشانش داد.
  // اگر پاکت آن را نداشته باشد (پاکتِ قدیمی)، برمی‌گردد null.
  async readPassphrase(env) {
    const blob = (env && env.pass) || this.passEnc;
    if (!blob) return this.passCache || null;
    try {
      const dk = this.dk;
      if (!dk) return this.passCache || null;
      const text = await decryptData(dk, blob);
      const p = JSON.parse(text);
      this.passCache = p;
      return p;
    } catch (e) {
      return this.passCache || null;
    }
  }

  // رمزکردنِ کتابِ مشترک با کلیدِ باز
  async seal(book) {
    if (!this.dk) throw new Error('locked');
    const out = {
      v: SHARED_VAULT_VERSION,
      kind: SHARED_FILE_KIND,
      wraps: [this.wrap],
      data: await encryptData(this.dk, JSON.stringify(book)),
      meta: { createdAt: Date.now(), updatedAt: Date.now() },
    };
    // «رمزِ مشترک» همراهِ پاکت می‌ماند تا بشود دوباره آن را نشان داد.
    if (this.passEnc) out.pass = this.passEnc;
    return out;
  }

  // رمزگشاییِ یک پاکت با کلیدِ بازِ همین نمونه
  async decryptWithKey(dk, env) {
    if (!env || !env.data) throw new Error('no-data');
    return decryptData(dk, env.data);
  }

  lock() {
    this.dk = null;
    this.wrap = null;
  }
}

// ─── APIِ تک‌نمونه‌ای (همان چیزی که خودِ برنامه استفاده می‌کند) ──────────
const single = new SharedVault();

export function createVault(passphrase) {
  return single.create(passphrase);
}
export function unlockVault(env, passphrase) {
  return single.unlock(env, passphrase);
}
export function sealVault(book) {
  return single.seal(book);
}
export function isUnlocked() {
  return single.unlocked;
}
export function lock() {
  single.lock();
}
export function peekKey() {
  return single.dk;
}
export function decryptWithKey(dk, env) {
  return single.decryptWithKey(dk, env);
}
export function readPassphrase(env) {
  return single.readPassphrase(env);
}

// ─── بررسیِ ساختارِ پاکتِ دوردست ──────────────────────────────────────────
// پاکتِ نامعتبر نباید state برنامه را خراب کند؛ فقط «اشتراکِ ناسازگار» گزارش
// می‌شود و برنامه به حالتِ عادی ادامه می‌دهد.
export function inspectEnvelope(env) {
  if (!env || typeof env !== 'object') return { ok: false, reason: 'not-json' };
  if (env.kind && env.kind !== SHARED_FILE_KIND) return { ok: false, reason: 'wrong-kind' };
  if (!env.wraps || !Array.isArray(env.wraps) || !env.wraps.length) return { ok: false, reason: 'no-wraps' };
  if (!env.data || !env.data.nonce || !env.data.ct) return { ok: false, reason: 'no-data' };
  return { ok: true, version: env.v || 0, updatedAt: (env.meta && env.meta.updatedAt) || 0 };
}

// آیا این پاکت با رمزِ مشترک باز می‌شود؟ (برای پیش‌نمایشِ «اتصال»)
export async function tryUnlock(env, passphrase) {
  try {
    const book = await single.unlock(env, passphrase);
    return { ok: true, book };
  } catch (e) {
    return { ok: false, reason: String((e && e.message) || e) };
  }
}

// کتابِ مشترکِ خالی
export function newBook() {
  return emptyBook();
}

// ─── کمکی: ساختِ کلیدِ تصادفیِ دستگاه ───────────────────────────────────
// هر دستگاه یک شناسهٔ یکتا دارد تا در تعارض‌ها شکستنِ مهر قطعی باشد.
export function makeWriterId() {
  const bytes = new Uint8Array(8);
  (globalThis.crypto || window.crypto).getRandomValues(bytes);
  return 'w_' + b64(bytes).replace(/[^A-Za-z0-9]/g, '').slice(0, 12);
}

export { SHARED_VERSION, SHARED_FILE_KIND };
