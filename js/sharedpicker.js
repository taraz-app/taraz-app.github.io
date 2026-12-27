// ─── انتخابِ فایلِ مشترک از درایو (Google Picker) ────────────────────────
//
// چرا این ماژول لازم است:
// با scopeِ `drive.file`، اپ فقط فایل‌هایی را می‌بیند که کاربر «به اپ داده»
// است. یعنی وقتی طرفِ دوم می‌خواهد دفترِ مشترکِ ساخته‌شدهٔ طرفِ اول را
// بپذیرد، تا وقتی فایل را با توکنِ خودش به اپ ندهد، اصلاً دیده نمی‌شود.
//
// یک راه برای «دادنِ دسترسی» هست:
//   Google Picker (این ماژول) — کاربر خودش فایل را انتخاب می‌کند.
//
// نکتهٔ مهم: دادنِ دسترسی با ایمیل (permission) به‌تنهایی کافی نیست؛
// گیرنده باید فایل را با توکنِ خودش به اپ هم بدهد. ضمناً توکن باید از
// همان حسابی باشد که فایل برایش به اشتراک گذاشته شده — وگرنه ۴۰۳ می‌گیری.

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
