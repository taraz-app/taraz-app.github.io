// ─── انتخابِ فایلِ مشترک از درایو (Google Picker) ────────────────────────
//
// چرا این ماژول لازم است:
// با scopeِ `drive.file`، اپ فقط فایل‌هایی را می‌بیند که کاربر «به اپ داده»
// است. یعنی وقتی طرفِ دوم می‌خواهد دفترِ مشترکِ ساخته‌شدهٔ طرفِ اول را
// بپذیرد، تا وقتی فایل را با توکنِ خودش به اپ ندهد، اصلاً دیده نمی‌شود.
//
// سه راه برای «دادنِ دسترسی» وجود دارد:
//   ۱) Google Picker  (این ماژول) — کاربر خودش فایل را انتخاب می‌کند.
//   ۲) «باز کردن با»  — کاربر از برنامهٔ Drive فایل را با این اپ باز می‌کند؛
//      Drive شناسهٔ فایل را در `?state=` می‌گذارد (نگاه کن به `pendingFileId`).
//   ۳) پیدا کردنِ خودکار با نام — فقط وقتی فایل قبلاً به اپ داده شده باشد.
//
// نکته: دادنِ دسترسی با ایمیل (permission) به‌تنهایی کافی نیست؛ recipient
// باید فایل را با توکنِ خودش به اپ هم بدهد.

const PICKER_SRC = 'https://apis.google.com/js/api.js';

let pickerPromise = null;

// بارگذاریِ اسکریپتِ Picker (یک‌بار برای همیشه)
export function loadPicker() {
  if (typeof window === 'undefined') return Promise.reject(new Error('no-window'));
  if (window.google && window.google.picker) return Promise.resolve(window.google.picker);
  if (pickerPromise) return pickerPromise;
  pickerPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = PICKER_SRC;
    s.async = true;
    s.onload = () => {
      if (window.google && window.google.picker) return resolve(window.google.picker);
      // گوگل می‌گوید کتابخانهٔ Picker باید صریحاً صدا زده شود:
      //   gapi.load('picker', callback)
      // اگر خودکار لود نشده بود، همین الان صدایش می‌زنیم.
      if (window.gapi && typeof window.gapi.load === 'function') {
        try {
          window.gapi.load('picker', {
            callback: function () {
              if (window.google && window.google.picker) resolve(window.google.picker);
              else {
                pickerPromise = null;
                reject(new Error('picker-unavailable'));
              }
            },
            onerror: function () {
              pickerPromise = null;
              reject(new Error('picker-load-failed'));
            },
          });
          return;
        } catch (e) {
          /* به مسیرِ خطا می‌ریم */
        }
      }
      pickerPromise = null;
      reject(new Error('picker-unavailable'));
    };
    s.onerror = () => {
      pickerPromise = null;
      reject(new Error('picker-load-failed'));
    };
    (document.head || document.documentElement).appendChild(s);
  });
  return pickerPromise;
}

// نمایشِ Picker و برگرداندنِ شناسهٔ فایلِ انتخابی.
// ورودی: { token, apiKey, appId, title }
// خروجی: Promise<string|null>  (null ⇒ کاربر انصراف داد)
export function pickSharedFile({ token, apiKey, appId, title } = {}) {
  if (!token) return Promise.reject(new Error('no-token'));
  return loadPicker().then(
    (picker) =>
      new Promise((resolve, reject) => {
        let view;
        try {
          view = new picker.DocsView(picker.ViewId.DOCS)
            .setIncludeFolders(false)
            .setSelectFolderEnabled(false);
          // تازه‌ترین‌ها بالا ⇒ فایلِ مشترک زود پیدا شود.
          // (مسیرِ ثابت در نسخه‌های مختلف فرق دارد ⇒ اگر نبود، بی‌خیال)
          try {
            const sb = picker.DocsView && picker.DocsView.DocsViewSortBy;
            if (sb && sb.MODIFIED_DESC) view.setSortBy(sb.MODIFIED_DESC);
          } catch (e) {}
          const builder = new picker.PickerBuilder()
            .setDeveloperKey(apiKey || '')
            .setOAuthToken(token)
            .setTitle(title || '')
            .addView(view)
            // با کلیدِ محدودشده (referrer) لازم است؛ بدونش خطای
            // «API developer key is invalid» می‌گیریم
            .setOrigin(window.location.origin)
            .setCallback((data) => {
              const A = picker.Action || {};
              if (data.action === A.PICKED) {
                const doc = data.docs && data.docs[0];
                resolve(doc && doc.id ? doc.id : null);
              } else if (data.action === A.CANCEL) {
                resolve(null);
              }
              // ACTION.GO_BACK و ACTION.MAXIMIZED نادیده گرفته می‌شوند
            });
          if (appId) builder.setAppId(appId);
          builder.build().setVisible(true);
        } catch (e) {
          reject(e);
        }
      })
  );
}

// ─── مسیرِ «باز کردن با» ─────────────────────────────────────────────────
// وقتی کاربر فایلِ مشترک را از Drive با این اپ باز می‌کند، Drive یک پارامترِ
// `state` می‌فرستد. قالبش JSON و رمزگذاری‌شده است:
//   {"ids":["FILE_ID"],"action":"open","userId":"123","resourceKeys":{…}}
// (برای فایل‌های گوگل به‌جای `ids`، کلیدِ `exportIds` می‌آید.)
// پس نمی‌شود `state` را مستقیم به‌عنوان شناسهٔ فایل خواند.
let pendingFileId = '';
export function readPendingFileId() {
  const id = pendingFileId;
  pendingFileId = '';
  return id;
}

// بیرون‌کشیدنِ شناسهٔ فایل از پارامترِ `state` (JSON یا شناسهٔ خام)
export function parseStateFileId(state) {
  const raw = String(state || '').trim();
  if (!raw) return '';
  // حالتِ اول: JSON
  try {
    const o = JSON.parse(raw);
    if (o && typeof o === 'object') {
      const ids = o.ids || o.exportIds || o.id || o.fileId;
      if (Array.isArray(ids) && ids.length) return String(ids[0] || '');
      if (typeof ids === 'string' && ids) return ids.split(',')[0];
    }
  } catch (e) {}
  // حالتِ دوم: شناسهٔ خام (حالتِ دستی/آزمایشی)
  if (/^[A-Za-z0-9_-]{5,}$/.test(raw)) return raw;
  return '';
}

export function consumeFileIdFromUrl() {
  if (typeof window === 'undefined' || !window.location) return '';
  let sp = null;
  try {
    sp = new URLSearchParams(window.location.search);
  } catch (e) {
    return '';
  }
  const id = parseStateFileId(sp.get('state')) || parseStateFileId(sp.get('fileId'));
  if (!id) return '';
  // URL را پاک می‌کنیم تا بارِ بعدی دوباره پردازش نشود
  try {
    const q = new URLSearchParams(window.location.search);
    q.delete('state');
    q.delete('fileId');
    const rest = q.toString();
    window.history.replaceState(
      null,
      '',
      window.location.pathname + (rest ? '?' + rest : '') + window.location.hash
    );
  } catch (e) {}
  pendingFileId = id;
  return id;
}
