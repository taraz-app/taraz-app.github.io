// ─── رابطِ کاربریِ «دفترِ مشترک» ───────────────────────────────────────────
//
// این ماژول فقط *پوسته* است: دکمه‌ها، فرم‌ها و پیام‌ها. منطق در
// `js/sharedsync.js` (و الگوریتم در `js/sharedsync-core.js`) است.
//
// جریانِ کار:
//   ۱) «ساختنِ دفترِ مشترک» ⇒ یک «رمزِ مشترک» می‌سازد و فایلِ مشترک را
//      در درایو می‌سازد.
//   ۲) «پذیرفتن» ⇒ طرفِ دوم فایل را از درایو می‌گیرد (یا کدِ آن را می‌گذارد)
//      و با همان رمزِ مشترک بازش می‌کند.
//   ۳) از آن به بعد، هر تغییرِ محلی در بخشِ مشترک خودکار push می‌شود و
//      هر چرخهٔ polling، تغییراتِ طرفِ مقابل را می‌گیرد.
//
// نکتهٔ امنیتی: «رمزِ مشترک» فقط پیچیدگیِ کلیدِ داده را می‌سازد؛ هیچ سروری
// در کار نیست و کلید هرگز از دستگاهِ اول بیرون نمی‌رود.

import { toast } from './utils.js';
import { t as tr } from './i18n.js';
import { icon } from './icons.js';
import { openModal, closeModal } from './modal.js';
import { render } from './view.js';
import * as shared from './sharedsync.js';
import {
  sharedDriveTransport,
  currentAccessToken,
  freshAccessToken,
  currentAccountEmail,
  switchGoogleAccount,
  GOOGLE_PICKER_API_KEY,
  GOOGLE_PROJECT_NUMBER,
  shareDriveFileWithEmail,
  listSharedGrantees,
  revokeSharedGrantee,
} from './sync.js';
import { pickSharedFile } from './sharedpicker.js';

// ─── وضعیتِ UI ────────────────────────────────────────────────────────────
let busy = false;

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// ─── ترجمهٔ خطاهای همگام‌سازی به زبانِ آدم ────────────────────────────────
// خطای خام (مثل «read:Drive list 403») به کاربر کمکی نمی‌کند؛ اینجا
// معنی‌اش را می‌گوییم.
function syncErrorHint(e) {
  const s = String(e || '');
  if (!s) return '';
  if (/403/.test(s)) {
    return tr('دسترسی به فایلِ مشترک داده نشد (۴۰۳). حسابِ گوگلِ این برنامه باید همان حسابی باشد که فایل به آن به اشتراک گذاشته شده.');
  }
  if (/401/.test(s)) return tr('نشستِ گوگل منقضی شده؛ یک‌بار دیگر وارد شو.');
  if (/remote-file-missing/.test(s)) {
    return tr('فایلِ مشترک در درایو پیدا نشد. اگر دسترسی‌ات را حذف کرده‌اند، از سازنده بخواه دوباره به اشتراک بگذارد.');
  }
  if (/wrong-pass|decrypt/.test(s)) return tr('رمزِ مشترک درست نیست یا فایل عوض شده.');
  if (/locked/.test(s)) return tr('اول رمزِ مشترک را وارد کن تا همگام‌سازی انجام شود.');
  if (/network|Failed to fetch|fetch failed/i.test(s)) return tr('ارتباط با درایو برقرار نشد.');
  return s;
}

// ─── پیامِ وضعیت ──────────────────────────────────────────────────────────
function statusLine() {
  const s = shared.status();
  if (!s.enabled) return tr('دفترِ مشترک خاموش است');
  const parts = [];
  parts.push(s.unlocked ? tr('باز') : tr('قفل'));
  parts.push(tr('{n} رکوردِ مشترک', { n: s.records }));
  if (s.conflicts) parts.push(tr('{n} تعارض', { n: s.conflicts }));
  if (s.pendingPush) parts.push(tr('در انتظارِ فرستادن'));
  else if (s.lastSyncAt) {
    let hh = '';
    try {
      hh = new Date(s.lastSyncAt).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
    } catch (e) {}
    parts.push(hh ? tr('همگام شد: {t}', { t: hh }) : tr('همگام شد'));
  }
  if (s.lastError) parts.push(tr('خطا: {e}', { e: syncErrorHint(s.lastError) }));
  return parts.join(' · ');
}

// راهنمای «چرا چیزی نمی‌آید؟» — برای وقتی که رکوردِ مشترکی وجود ندارد
function emptyBookHint(s) {
  if (!s.enabled || s.records > 0) return '';
  return (
    '<div class="hint" style="margin-top:8px">' +
    esc(
      tr(
        'هنوز هیچ رکوردِ مشترکی نیست. یادت باشد: برای اینکه یک خرج در دفترِ مشترکِ بین‌دستگاهی بیاید، باید تگِ «این خرج مشترک است» رویش باشد — و برای زدنِ این تگ، اعضای خانواده باید اضافه شده باشند.'
      )
    ) +
    '</div>'
  );
}

// ─── جعبهٔ تعارض‌ها ───────────────────────────────────────────────────────
// هر تعارض یعنی «هر دو طرف یک فیلد را عوض کرده‌اند». مقدارِ بازنده در
// «alt»ِ همان رکورد نگه داشته می‌شود ⇒ چیزی گم نمی‌شود، فقط باید کاربر
// بداند که دو نسخه وجود داشته.
function conflictBox(s) {
  const list = s.conflictList || [];
  if (!list.length) return '';
  const items = list
    .map((c) => {
      const field = esc(c.field || '*');
      const mine = esc(fmtVal(c.local));
      const theirs = esc(fmtVal(c.remote));
      const won = c.winner === 'local' ? tr('نسخهٔ تو') : tr('نسخهٔ طرفِ مقابل');
      return (
        '<li class="small"><b>' + esc(field) + '</b> — ' +
        tr('نسخهٔ تو: {a} · نسخهٔ طرفِ مقابل: {b}', { a: mine, b: theirs }) +
        ' (' + esc(won) + ')</li>'
      );
    })
    .join('');
  return (
    '<div class="field"><label>' + esc(tr('تعارض‌ها')) + '</label>' +
    '<ul class="small muted" style="margin:6px 0;padding-inline-start:18px">' + items + '</ul>' +
    '<div class="hint">' + esc(tr('مقدارِ هر دو نسخه در دفترِ مشترک نگه داشته شده؛ هیچ‌چیز پاک نشده.')) + '</div></div>'
  );
}

// نمایشِ کوتاهِ یک مقدار
function fmtVal(v) {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'object') {
    try {
      return JSON.stringify(v).slice(0, 40);
    } catch (e) {
      return String(v);
    }
  }
  return String(v);
}

// ─── سیاستِ «اشتراک‌گذاریِ دوباره» ────────────────────────────────────────
//
// پرسشِ واقعی: «طرفِ مقابل می‌تواند این دفتر را با کسِ سوم به اشتراک
// بگذارد؟» پاسخِ ما: فقط سازنده این را تعیین می‌کند.
//
// چه کسی «سازنده» است؟ خودِ گوگل می‌گوید (صاحبانِ فایل) ⇒ گیرنده نمی‌تواند
// خودش را سازنده جا بزند. سیاست داخلِ پاکتِ رمز‌شده می‌رود ⇒ از راهِ فایل
// به طرفِ مقابل می‌رسد.
function policyBox(s) {
  const owner = !!s.isOwner;
  const allowed = !!s.reshare;
  if (owner) {
    return (
      '<div class="field"><label>' + esc(tr('اشتراک‌گذاریِ دوباره')) + '</label>' +
      '<div class="hint">' +
      esc(
        allowed
          ? tr('طرفِ مقابل می‌تواند این دفتر را با کسِ دیگری هم به اشتراک بگذارد.')
          : tr('طرفِ مقابل نمی‌تواند این دفتر را با کسِ دیگری به اشتراک بگذارد.')
      ) +
      '</div>' +
      '<button class="btn block" style="margin-top:6px" onclick="sharedReshareToggle()">' +
      esc(allowed ? tr('ممنوع کردن') : tr('اجازه دادن')) +
      '</button>' +
      '<div class="hint" style="margin-top:6px">' +
      esc(tr('اگر گیرنده قبلاً کسِ دیگری را اضافه کرده باشد، با «مدیریتِ دسترسی‌ها» دسترسیِ او را هم بردار.')) +
      '</div></div>'
    );
  }
  return (
    '<div class="field"><label>' + esc(tr('اشتراک‌گذاریِ دوباره')) + '</label>' +
    '<div class="hint">' +
    esc(
      allowed
        ? tr('سازنده اجازه داده که این دفتر را با کسِ دیگری هم به اشتراک بگذاری.')
        : tr('سازنده اجازه نداده که این دفتر را با کسِ دیگری به اشتراک بگذاری.')
    ) +
    '</div></div>'
  );
}

// ─── صفحهٔ اصلیِ دفترِ مشترک ─────────────────────────────────────────────
export function openSharedPanel() {
  const s = shared.status();
  const body = s.enabled
    ? `
      <div class="field">
        <label>${tr('وضعیت')}</label>
        <div class="hint" id="shStatus">${esc(statusLine())}</div>
      </div>
      ${s.unlocked ? '' : `
      <div class="field">
        <label>${tr('رمزِ مشترک')}</label>
        <input class="input" id="shPass" type="password" dir="ltr" autocomplete="off">
      </div>
      <button class="btn primary block" onclick="sharedUnlockDo()">${tr('باز کردن')}</button>`}
      ${s.unlocked ? `
      <button class="btn primary block" onclick="sharedSyncNow()">${tr('همگام‌سازیِ همین حالا')}</button>
      <button class="btn block" style="margin-top:8px" onclick="openSharedPass()">${tr('نمایشِ رمزِ مشترک')}</button>
      ${s.isOwner || s.reshare ? `<button class="btn block" style="margin-top:8px" onclick="openSharedInvite()">${tr('اشتراک‌گذاری با دیگری')}</button>` : ''}
      <button class="btn block" style="margin-top:8px" onclick="openSharedAccess()">${tr('مدیریتِ دسترسی‌ها')}</button>
      <button class="btn block" style="margin-top:8px" onclick="sharedCopyLink()">${tr('رونوشتِ لینکِ فایل')}</button>` : ''}
      ${policyBox(s)}
      ${conflictBox(s)}
      ${emptyBookHint(s)}
      <button class="btn danger block" style="margin-top:8px" onclick="openSharedDisable()">${tr('خروج از دفترِ مشترکِ این دستگاه')}</button>
    `
    : `
      <p class="hint">${tr('دفترِ مشترک یعنی بخشی از حساب و تراکنش‌ها روی چند دستگاه مشترک باشد. هیچ سروری در کار نیست؛ همه‌چیز در درایوِ خودت می‌ماند.')}</p>
      <button class="btn primary block" onclick="openSharedCreate()">${tr('ساختنِ دفترِ مشترک')}</button>
      <button class="btn block" style="margin-top:8px" onclick="openSharedAdopt()">${tr('پذیرفتنِ دفترِ مشترکِ دیگری')}</button>
    `;

  openModal(
    '<button class="x" onclick="closeModal()" aria-label="' + esc(tr('بستن')) + '">' + icon('x') + '</button>' +
    '<h2>👥 ' + esc(tr('دفترِ مشترک')) + '</h2>' + body
  );
}

// ─── ساختنِ دفترِ مشترک ───────────────────────────────────────────────────
export function openSharedCreate() {
  openModal(
    '<button class="x" onclick="openSharedPanel()" aria-label="' + esc(tr('بستن')) + '">' + icon('x') + '</button>' +
    '<h2>✨ ' + esc(tr('ساختنِ دفترِ مشترک')) + '</h2>' +
    '<p class="hint">' + esc(tr('یک «رمزِ مشترک» انتخاب کن و آن را به طرفِ دیگر بده. با آن رمز، او می‌تواند همین دفتر را باز کند. رمز را جایی امن نگه دار؛ با آن، هرکس به فایل دسترسی داشته باشد می‌تواند داده‌های مشترک را ببیند.')) + '</p>' +
    '<div class="field"><label>' + esc(tr('رمزِ مشترک')) + '</label>' +
    '<input class="input" id="shNewPass" type="password" dir="ltr" autocomplete="new-password"></div>' +
    '<div class="field"><label>' + esc(tr('تکرارِ رمزِ مشترک')) + '</label>' +
    '<input class="input" id="shNewPass2" type="password" dir="ltr" autocomplete="new-password"></div>' +
    '<div class="hint" id="shCreateErr" style="display:none;color:#fb7185"></div>' +
    '<button class="btn primary block" style="margin-top:12px" onclick="sharedCreateDo()">' + esc(tr('ساختن')) + '</button>'
  );
  setTimeout(() => {
    const i = document.getElementById('shNewPass');
    if (i) i.focus();
  }, 80);
}

export async function sharedCreateDo() {
  if (busy) return;
  const a = String((document.getElementById('shNewPass') || {}).value || '');
  const b = String((document.getElementById('shNewPass2') || {}).value || '');
  const err = document.getElementById('shCreateErr');
  const fail = (msg) => {
    if (err) {
      err.style.display = '';
      err.textContent = msg;
    }
  };
  if (!a) return fail(tr('رمزِ مشترک را وارد کن'));
  if (a !== b) return fail(tr('دو رمز یکی نیستند'));
  if (a.length < 4) return fail(tr('رمزِ مشترک خیلی کوتاه است'));

  busy = true;
  try {
    await shared.createShared(a);
    await shared.syncOnce(sharedDriveTransport());
    // polling را روشن کن: تا وقتی این صدا زده نشود، همگام‌سازیِ خودکار
    // اصلاً شروع نمی‌شود (قبلاً فقط هنگامِ بوتِ برنامه بررسی می‌شد و آن‌وقت
    // که دفتر هنوز ساخته نشده بود، برای همیشه خاموش می‌ماند).
    startSharedAuto();
    toast(tr('دفترِ مشترک ساخته شد') + ' ✓');
    openSharedPanel();
  } catch (e) {
    fail(tr('ساختن انجام نشد: {e}', { e: String((e && e.message) || e) }));
  } finally {
    busy = false;
  }
}

// ─── پذیرفتنِ دفترِ مشترکِ طرفِ دیگر ──────────────────────────────────────
export function openSharedAdopt() {
  openModal(
    '<button class="x" onclick="openSharedPanel()" aria-label="' + esc(tr('بستن')) + '">' + icon('x') + '</button>' +
    '<h2>🤝 ' + esc(tr('پذیرفتنِ دفترِ مشترک')) + '</h2>' +
    '<p class="hint">' + esc(tr('فایلِ مشترک باید در درایوِ تو باشد. اگر طرفِ دیگر آن را برایت فرستاده، با «نمایش با گوگل» بازش کن و بعد از باز کردن، این‌جا «پذیرفتن» را بزن.')) + '</p>' +
    '<div class="field"><label>' + esc(tr('رمزِ مشترک')) + '</label>' +
    '<input class="input" id="shAdoptPass" type="password" dir="ltr" autocomplete="off"></div>' +
    '<div class="hint" id="shAdoptFile" style="display:none"></div>' +
    '<div class="hint" id="shAdoptErr" style="display:none;color:#fb7185"></div>' +
    '<button class="btn primary block" style="margin-top:12px" onclick="sharedAdoptDo()">' + esc(tr('پذیرفتن')) + '</button>' +
    '<button class="btn block" style="margin-top:8px" onclick="sharedAdoptPick()">' + esc(tr('انتخابِ فایل از درایو')) + '</button>' +
    '<div class="hint" id="shAdoptAccount" style="margin-top:8px"></div>' +
    '<div class="hint" style="margin-top:8px">' + esc(tr('با scopeِ «drive.file» باید فایل را یک‌بار به این اپ بدهی: همین‌جا انتخابش کن. فایل باید در «اشتراک‌شده با من» در درایوی تو باشد.')) + '</div>'
  );
  setTimeout(() => {
    const i = document.getElementById('shAdoptPass');
    if (i) i.focus();
    showAdoptAccount();
  }, 80);
}

// ─── حسابِ فعال (ریشهٔ خطای ۴۰۳) ────────────────────────────────────────
// خیلی وقت‌ها ۴۰۳ به این دلیل است که مرورگر با یک حسابِ گوگل لاگین است ولی
// برنامه با حسابِ دیگری. اینجا حسابِ واقعیِ برنامه را نشان می‌دهیم تا
// کاربر بتواند همان را با حسابِ درایو تطبیق دهد یا عوضش کند.
function showAdoptAccount() {
  const box = document.getElementById('shAdoptAccount');
  if (!box) return;
  const email = currentAccountEmail();
  if (!email) {
    box.innerHTML =
      '<span style="color:#fb7185">' +
      esc(tr('هشدار: برنامه به حسابِ گوگل وصل نیست. قبل از انتخابِ فایل، یک‌بار وارد شو.')) +
      '</span>';
    return;
  }
  box.innerHTML =
    esc(tr('حسابِ گوگلِ این برنامه: {e}', { e: email })) +
    ' <a href="#" onclick="sharedAdoptSwitchAccount();return false;" style="color:#60a5fa">' +
    esc(tr('تغییرِ حساب')) +
    '</a>' +
    '<br>' +
    esc(tr('همین حساب باید در کروم هم وارد باشد و فایل باید به همین حساب به اشتراک گذاشته شده باشد.'));
}

export function sharedAdoptSwitchAccount() {
  // هشدار: همگام‌سازیِ شخصی هم با حسابِ جدید انجام می‌شود
  try {
    const ok = window.confirm(
      tr('با تغییرِ حساب، همگام‌سازیِ شخصیِ برنامه هم به همان حساب می‌رود. ادامه می‌دهی؟')
    );
    if (!ok) return;
  } catch (e) {}
  try {
    switchGoogleAccount();
  } catch (e) {
    toast(tr('تغییرِ حساب انجام نشد'));
  }
}

export async function sharedAdoptDo() {
  if (busy) return;
  const pass = String((document.getElementById('shAdoptPass') || {}).value || '');
  const err = document.getElementById('shAdoptErr');
  const fail = (msg) => {
    if (err) {
      err.style.display = '';
      err.textContent = msg;
    }
  };
  if (!pass) return fail(tr('رمزِ مشترک را وارد کن'));

  busy = true;
  try {
    const transport = sharedDriveTransport();
    // اگر فایل از قبل انتخاب/باز شده، همان را می‌گیریم؛ وگرنه در درایو می‌گردیم
    let fileId = window.__sharedPickedFileId || '';
    window.__sharedPickedFileId = '';
    if (!fileId) fileId = await transport.find();
    if (!fileId) return fail(tr('فایلِ مشترک در درایو پیدا نشد'));
    // دسترسیِ تازه لازم است: همین حالا که فایل انتخاب شد، گوگل اجازهٔ
    // دسترسی را ساخت و توکنِ قبلی آن را نمی‌بیند.
    await freshAccessToken();
    let env;
    try {
      env = await transport.read(fileId);
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (/403/.test(msg)) {
        const who = currentAccountEmail();
        return fail(
          who
            ? tr('دسترسی به فایل داده نشد (۴۰۳). فایل باید به همین حساب به اشتراک گذاشته شده باشد: {e}. اگر فایل برای حسابِ دیگری است، «تغییرِ حساب» را بزن.', { e: who })
            : tr('دسترسی به فایل داده نشد (۴۰۳). مطمئن شو با همان حسابی وارد شده‌ای که فایل به آن به اشتراک گذاشته شده و فایل در «اشتراک‌شده با من» در درایوی تو هست.')
        );
      }
      if (/401/.test(msg)) {
        return fail(tr('نشستِ گوگل منقضی شده. یک‌بار دیگر وارد شو.'));
      }
      throw e;
    }
    const res = await shared.adoptShared(env, pass);
    if (!res.ok) return fail(tr('رمزِ مشترک درست نبود'));
    // شناسهٔ همین فایل را نگه می‌داریم تا چرخه‌های بعدی دنبالِ فایلِ
    // دیگری نگردند (و دفتر دو نسخه نشود).
    shared.setFileId(fileId);
    await shared.syncOnce(transport);
    // همانِ بالا: بعد از پذیرفتن هم باید polling روشن شود.
    startSharedAuto();
    toast(tr('دفترِ مشترک پذیرفته شد') + ' ✓');
    openSharedPanel();
  } catch (e) {
    fail(tr('پذیرفتن انجام نشد: {e}', { e: String((e && e.message) || e) }));
  } finally {
    busy = false;
  }
}

// ─── انتخابِ فایلِ مشترک از درایو (Google Picker) ────────────────────────
// دلیلِ وجودِ این دکمه: با scopeِ `drive.file`، اپ فایلی را نمی‌بیند که
// کاربر به آن دسترسی نداده باشد. Picker همان «دادنِ دسترسی» را انجام می‌دهد.
export async function sharedAdoptPick() {
  if (busy) return;
  const err = document.getElementById('shAdoptErr');
  const hint = document.getElementById('shAdoptFile');
  const fail = (msg) => {
    if (err) {
      err.style.display = '';
      err.textContent = msg;
    }
  };
  // توکنِ تازه: Picker با توکنِ کهنه می‌خواهد داخلِ iframe خودش OAuth
  // باز کند و گوگل با صفحهٔ ۴۰۳ ردش می‌کند.
  const token = await freshAccessToken();
  if (!token) return fail(tr('اول با حسابِ گوگل وارد شو'));
  if (!GOOGLE_PICKER_API_KEY) {
    // این تنها چیزی است که «انتخاب از درایو» را نیاز دارد: یک «کلید API»
    // از نوع Browser در کنسولِ گوگل (متغیرِ GOOGLE_PICKER_API_KEY در
    // `js/sync.js`).
    return fail(tr('انتخاب از درایو هنوز فعال نیست: کلیدِ API لازم است.'));
  }
  busy = true;
  try {
    const id = await pickSharedFile({
      token,
      apiKey: GOOGLE_PICKER_API_KEY,
      appId: GOOGLE_PROJECT_NUMBER,
      title: tr('فایلِ دفترِ مشترک را انتخاب کن'),
    });
    if (!id) return; // انصراف
    if (hint) {
      hint.style.display = '';
      hint.textContent = tr('فایل انتخاب شد. حالا رمزِ مشترک را وارد کن و «پذیرفتن» را بزن.');
    }
    // شناسه را نگه می‌داریم تا هنگامِ «پذیرفتن» استفاده شود
    window.__sharedPickedFileId = id;
  } catch (e) {
    fail(tr('انتخاب انجام نشد: {e}', { e: String((e && e.message) || e) }));
  } finally {
    busy = false;
  }
}

// ─── باز کردن با رمزِ مشترک ──────────────────────────────────────────────
export async function sharedUnlockDo() {
  if (busy) return;
  const pass = String((document.getElementById('shPass') || {}).value || '');
  if (!pass) {
    toast(tr('رمزِ مشترک را وارد کن'));
    return;
  }
  busy = true;
  try {
    const res = await shared.unlockShared(pass);
    if (!res.ok) {
      toast(tr('رمزِ مشترک درست نبود'));
      return;
    }
    await shared.syncOnce(sharedDriveTransport());
    toast(tr('باز شد') + ' ✓');
    openSharedPanel();
  } catch (e) {
    toast(tr('باز کردن انجام نشد: {e}', { e: String((e && e.message) || e) }));
  } finally {
    busy = false;
  }
}

// ─── اشتراک‌گذاری با طرفِ دیگر ────────────────────────────────────────────
// با scopeِ `drive.file`، دادنِ دسترسی به فایل با ایمیل کافی نیست؛
// طرفِ دیگر باید فایل را با توکنِ خودش هم به اپ بدهد (Picker یا «باز کردن
// با»). ولی بدونِ همین permission، فایل اصلاً در درایوِ او دیده نمی‌شود
// ⇒ پس اول این کار، بعد آن راه‌ها.
export function openSharedInvite() {
  const s = shared.status();
  if (!s.fileId) {
    toast(tr('اول یک‌بار «همگام‌سازیِ همین حالا» را بزن تا فایل ساخته شود'));
    return;
  }
  openModal(
    '<button class="x" onclick="openSharedPanel()" aria-label="' + esc(tr('بستن')) + '">' + icon('x') + '</button>' +
    '<h2>📤 ' + esc(tr('اشتراک‌گذاری با دیگری')) + '</h2>' +
    '<p class="hint">' + esc(tr('ایمیلِ طرفِ دیگر را بنویس. فایلِ مشترک در درایوِ او به اشتراک گذاشته می‌شود و گوگل برایش ایمیل می‌فرستد. بعدش یک پیامِ آماده هم می‌سازیم که «رمزِ مشترک» داخلش هست — همان را بفرست.')) + '</p>' +
    '<div class="field"><label>' + esc(tr('ایمیلِ طرفِ دیگر')) + '</label>' +
    '<input class="input" id="shInviteEmail" type="email" dir="ltr" autocomplete="off" placeholder="name@example.com"></div>' +
    '<div class="hint" id="shInviteErr" style="display:none;color:#fb7185"></div>' +
    '<div class="hint" id="shInviteOk" style="display:none;color:#34d399"></div>' +
    '<button class="btn primary block" style="margin-top:12px" onclick="sharedInviteDo()">' + esc(tr('اشتراک‌گذاری')) + '</button>' +
    '<div class="hint" style="margin-top:10px">' + esc(tr('نکته: با scopeِ «drive.file»، ایمیل به‌تنهایی کافی نیست. طرفِ دیگر باید فایل را یک‌بار با «انتخاب از درایو» به این اپ هم بدهد.')) + '</div>'
  );
}

// متنِ دعوت‌نامه. «رمزِ مشترک» داخلش هست ⇒ همان چیزی است که طرفِ دیگر
// باید وارد کند. از ایمیلِ خودِ کاربر فرستاده می‌شود (mailto) چون
// `emailMessage` در APIِ درایو با scopeِ drive.file قابلِ اتکا نیست.
export function buildInviteMessage(passphrase, fileId) {
  const appUrl =
    (typeof location !== 'undefined' && location.origin ? location.origin : 'https://taraz-app.github.io') + '/';
  const link = 'https://drive.google.com/file/d/' + fileId + '/view';
  return {
    subject: tr('دعوت به دفترِ مشترکِ تراز'),
    body: tr(
      'سلام،\n\nمن با تو یک «دفترِ مشترک» در تراز ساخته‌ام تا خرج‌های مشترکمان بین گوشی‌هایمان خودکار همگام شود.\n\nرمزِ مشترک: {p}\n\nبرای وصل شدن:\n۱) تراز را باز کن: {u}\n۲) با حسابِ گوگلِ خودت وارد شو\n۳) پروفایل ← «دفترِ مشترک» ← «پذیرفتنِ دفترِ مشترکِ دیگری»\n۴) «انتخابِ فایل از درایو» ← فایلِ {f} را انتخاب کن\n۵) رمزِ بالا را وارد کن و «پذیرفتن» را بزن\n\nفایلِ مشترک برایت در درایو فرستاده شده (گوگل برایت ایمیل فرستاده). اگر در درایویت نیست، این لینک را باز کن: {l}\n\nفقط بخشِ مشترکِ خرج‌ها بین ما همگام می‌شود؛ داده‌های شخصیِ تو هیچ‌جا نمی‌رود.',
      { p: passphrase, u: appUrl, f: 'capital-shared-v1.json', l: link }
    ),
  };
}

export async function sharedInviteDo() {
  if (busy) return;
  const email = String((document.getElementById('shInviteEmail') || {}).value || '').trim();
  const err = document.getElementById('shInviteErr');
  const ok = document.getElementById('shInviteOk');
  const fail = (msg) => {
    if (err) {
      err.style.display = '';
      err.textContent = msg;
    }
    if (ok) ok.style.display = 'none';
  };
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(tr('ایمیل درست نیست'));
  const s = shared.status();
  if (!s.fileId) return fail(tr('فایلِ مشترک هنوز ساخته نشده'));
  // سیاستِ سازنده: اگر اجازه نداده، اصلاً به سراغِ درایو نمی‌رویم.
  if (!shared.canReshare()) {
    return fail(tr('سازنده اجازه نداده که این دفتر با کسِ دیگری به اشتراک گذاشته شود.'));
  }

  busy = true;
  try {
    // ۱) فایل به اشتراک گذاشته می‌شود ⇒ گوگل خودش برای طرفِ دیگر ایمیل می‌فرستد
    await shareDriveFileWithEmail(s.fileId, email);
    if (err) err.style.display = 'none';

    // ۲) پیامِ کامل (با رمزِ مشترک) آماده می‌شود تا کاربر بفرستد
    const pass = (await shared.sharedPassphrase()) || '';
    const msg = buildInviteMessage(pass, s.fileId);
    const mailto =
      'mailto:' +
      encodeURIComponent(email) +
      '?subject=' +
      encodeURIComponent(msg.subject) +
      '&body=' +
      encodeURIComponent(msg.body);

    openModal(
      '<button class="x" onclick="openSharedPanel()" aria-label="' + esc(tr('بستن')) + '">' + icon('x') + '</button>' +
      '<h2>📤 ' + esc(tr('دعوت آماده است')) + '</h2>' +
      '<p class="hint">' + esc(tr('فایل در درایوِ او به اشتراک گذاشته شد و گوگل برایش ایمیل فرستاد. این پیام هم رمزِ مشترک را دارد؛ بفرستش تا با رمز وصل شود.')) + '</p>' +
      '<textarea class="input" id="shInviteMsg" readonly style="min-height:190px;font-size:12px;line-height:1.7" dir="auto"></textarea>' +
      '<div class="row" style="margin-top:12px;gap:8px">' +
      '<button type="button" class="btn primary" style="flex:1" onclick="sharedInviteMail()">' + esc(tr('باز کردنِ ایمیل')) + '</button>' +
      '<button type="button" class="btn" style="flex:1" onclick="sharedInviteCopy()">' + esc(tr('رونوشتِ پیام')) + '</button>' +
      '</div>' +
      '<div class="hint" id="shInviteMsgErr" style="display:none;color:#fb7185"></div>' +
      '<div class="hint" style="margin-top:10px">' + esc(tr('اگر ایمیل باز نشد، پیام را رونوشت کن و خودت بفرست.')) + '</div>'
    );
    const ta = document.getElementById('shInviteMsg');
    if (ta) ta.value = msg.body;
    window.__sharedInviteMailto = mailto;
    toast(tr('به اشتراک گذاشته شد') + ' ✓');
  } catch (e) {
    fail(tr('اشتراک‌گذاری انجام نشد: {e}', { e: String((e && e.message) || e) }));
  } finally {
    busy = false;
  }
}

// باز کردنِ ایمیلِ کاربر با متنِ آماده
export function sharedInviteMail() {
  const url = window.__sharedInviteMailto;
  if (!url) return;
  try {
    window.location.href = url;
  } catch (e) {
    const err = document.getElementById('shInviteMsgErr');
    if (err) {
      err.style.display = '';
      err.textContent = tr('ایمیل باز نشد؛ پیام را رونوشت کن.');
    }
  }
}

// رونوشتِ متنِ دعوت
export function sharedInviteCopy() {
  const ta = document.getElementById('shInviteMsg');
  const text = ta ? ta.value : '';
  if (!text) return;
  const done = () => toast(tr('پیام رونوشت شد') + ' ✓');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
  } else fallbackCopy(text, done);
}

// رونوشتِ لینکِ فایلِ مشترک (برای فرستادن به طرفِ دیگر)
export function sharedCopyLink() {
  const s = shared.status();
  if (!s.fileId) {
    toast(tr('اول یک‌بار «همگام‌سازیِ همین حالا» را بزن تا فایل ساخته شود'));
    return;
  }
  const link = 'https://drive.google.com/file/d/' + s.fileId + '/view';
  const done = () => toast(tr('لینک رونوشت شد') + ' ✓');
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(link).then(done).catch(() => fallbackCopy(link, done));
  } else fallbackCopy(link, done);
}

function fallbackCopy(text, done) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    done();
  } catch (e) {
    toast(tr('رونوشت نشد'));
  }
}

// ─── نمایشِ رمزِ مشترک (برای دادن به طرفِ دیگر) ───────────────────────────
export async function openSharedPass() {
  const pass = await shared.sharedPassphrase();
  openModal(
    '<button class="x" onclick="openSharedPanel()" aria-label="' + esc(tr('بستن')) + '">' + icon('x') + '</button>' +
    '<h2>🔑 ' + esc(tr('رمزِ مشترک')) + '</h2>' +
    '<p class="hint">' + esc(tr('این رمز را به طرفِ دیگر بده تا بتواند همین دفترِ مشترک را باز کند.')) + '</p>' +
    '<div class="field"><input class="input" id="shShowPass" readonly dir="ltr" value="' + esc(pass) + '"></div>' +
    '<button class="btn block" style="margin-top:8px" onclick="sharedCopyPass()">' + esc(tr('رونوشت')) + '</button>'
  );
}

export function sharedCopyPass() {
  const el = document.getElementById('shShowPass');
  if (!el) return;
  el.select();
  try {
    if (navigator.clipboard) navigator.clipboard.writeText(el.value);
    toast(tr('رونوشت شد') + ' ✓');
  } catch (e) {
    toast(tr('رونوشت نشد؛ دستی انتخاب کن'));
  }
}

// ─── همگام‌سازیِ فوری ─────────────────────────────────────────────────────
export async function sharedSyncNow() {
  if (busy) return;
  busy = true;
  try {
    const out = await shared.syncOnce(sharedDriveTransport());
    if (out && out.error) toast(tr('همگام‌سازی انجام نشد: {e}', { e: out.error }));
    else toast(tr('همگام شد') + ' ✓');
    render();
    openSharedPanel();
  } catch (e) {
    toast(tr('همگام‌سازی انجام نشد: {e}', { e: String((e && e.message) || e) }));
  } finally {
    busy = false;
  }
}

// ─── عوض‌کردنِ سیاستِ اشتراک‌گذاریِ دوباره (فقط سازنده) ───────────────────
export async function sharedReshareToggle() {
  if (busy) return;
  const s = shared.status();
  if (!s.isOwner) {
    toast(tr('فقط سازنده می‌تواند این را عوض کند'));
    return;
  }
  const next = !s.reshare;
  const res = shared.setReshare(next);
  if (!res.ok) {
    toast(tr('عوض‌کردنِ سیاست انجام نشد: {e}', { e: res.reason || '?' }));
    return;
  }
  busy = true;
  try {
    // سیاست باید به طرفِ مقابل برسد ⇒ یک همگام‌سازیِ کامل
    const out = await shared.syncOnce(sharedDriveTransport());
    if (out && out.ok === false) {
      toast(tr('سیاست عوض شد ولی هنوز به طرفِ مقابل نرسید: {e}', { e: out.reason || out.error || '?' }));
    } else {
      toast(next ? tr('اجازه داده شد') + ' ✓' : tr('ممنوع شد') + ' ✓');
    }
  } catch (e) {
    toast(tr('سیاست عوض شد ولی فرستادن نشد: {e}', { e: String((e && e.message) || e) }));
  } finally {
    busy = false;
  }
  openSharedPanel();
}

// ─── مدیریتِ دسترسی‌ها (سمتِ صاحبِ فایل) ──────────────────────────────────
//
// چه کسی می‌تواند دسترسیِ کسِ دیگر را بگیرد؟ فقط صاحبِ فایل. گیرنده هیچ
// راهی در APIِ درایو ندارد که permissionِ خودش را حذف کند.
export function openSharedAccess() {
  const s = shared.status();
  if (!s.fileId) {
    toast(tr('فایلِ مشترک هنوز ساخته نشده'));
    return;
  }
  openModal(
    '<button class="x" onclick="openSharedPanel()" aria-label="' + esc(tr('بستن')) + '">' + icon('x') + '</button>' +
    '<h2>🔑 ' + esc(tr('مدیریتِ دسترسی‌ها')) + '</h2>' +
    '<div class="hint" id="shAccessHint">' + esc(tr('در حال خواندن…')) + '</div>' +
    '<div id="shAccessList"></div>' +
    '<button class="btn block" style="margin-top:12px" onclick="openSharedPanel()">' + esc(tr('بستن')) + '</button>'
  );
  refreshSharedAccess();
}

async function refreshSharedAccess() {
  const hint = document.getElementById('shAccessHint');
  const list = document.getElementById('shAccessList');
  if (hint) hint.textContent = tr('در حال خواندن…');
  if (list) list.innerHTML = '';
  const s = shared.status();
  const res = await listSharedGrantees(s.fileId);
  if (!hint || !list) return;
  if (!res.ok) {
    if (res.reason === 'not-owner') {
      hint.innerHTML =
        esc(tr('تو صاحبِ این فایل نیستی ⇒ گوگل اجازهٔ دیدنِ فهرستِ دسترسی‌ها را نداد. حذفِ دسترسی فقط از دستِ صاحبِ فایل برمی‌آید.')) +
        '<br>' +
        esc(tr('اگر طرفِ دیگر دفتر را پذیرفته و می‌خواهی قطع کنی، از او بخواه «خروج از دفترِ مشترک» را بزند.'));
    } else {
      hint.textContent = tr('خواندنِ دسترسی‌ها ممکن نشد: {e}', { e: res.reason || '?' });
    }
    return;
  }
  const mine = currentAccountEmail();
  const rows = res.grantees
    .map(function (g) {
      const isMe = mine && String(g.email).toLowerCase() === String(mine).toLowerCase();
      const role = g.role === 'writer' ? tr('ویرایش‌کننده') : g.role === 'reader' ? tr('فقط‌خوان') : esc(g.role);
      const label = (g.name ? esc(g.name) + ' — ' : '') + esc(g.email);
      const badge = isMe
        ? ' <span class="muted small">(' + esc(tr('خودت')) + ')</span>'
        : '';
      const btn = isMe
        ? ''
        : '<button class="btn danger" style="margin-top:6px" onclick="sharedRevokeDo(\'' +
          String(g.email).replace(/'/g, "\'") +
          '\')">' + esc(tr('حذفِ دسترسی')) + '</button>';
      return (
        '<div class="field"><div><b>' + label + '</b>' + badge +
        '<div class="muted small">' + role + '</div>' + btn + '</div></div>'
      );
    })
    .join('');
  if (!rows) {
    hint.textContent = tr('این فایل هنوز با هیچ‌کس به اشتراک گذاشته نشده.');
    return;
  }
  hint.innerHTML = esc(tr('این کسانی هستند که به فایلِ مشترک دسترسی دارند:')) + '</div>';
  list.innerHTML = rows;
}

// حذفِ دسترسیِ یک نفر (سمتِ صاحبِ فایل)
export async function sharedRevokeDo(email) {
  if (busy) return;
  const s = shared.status();
  if (!s.fileId) {
    toast(tr('فایلِ مشترک هنوز ساخته نشده'));
    return;
  }
  let ok = true;
  try {
    ok = window.confirm(tr('دسترسیِ {e} به فایلِ مشترک حذف شود؟ آن دیگر نمی‌تواند دفتر را ببیند یا تغییر بدهد.', { e: email }));
  } catch (e) {}
  if (!ok) return;
  busy = true;
  try {
    const res = await revokeSharedGrantee(s.fileId, email);
    if (res.ok) {
      toast(tr('دسترسی حذف شد') + ' ✓');
      refreshSharedAccess();
    } else if (res.reason === 'not-owner') {
      toast(tr('حذفِ دسترسی فقط از دستِ صاحبِ فایل برمی‌آید'));
    } else if (res.reason === 'not-found') {
      toast(tr('این دسترسی دیگر وجود ندارد'));
    } else {
      toast(tr('حذفِ دسترسی انجام نشد: {e}', { e: res.reason || '?' }));
    }
  } catch (e) {
    toast(tr('حذفِ دسترسی انجام نشد: {e}', { e: String((e && e.message) || e) }));
  } finally {
    busy = false;
  }
}

// ─── خاموش کردنِ دفترِ مشترک ─────────────────────────────────────────────
export function openSharedDisable() {
  openModal(
    '<button class="x" onclick="openSharedPanel()" aria-label="' + esc(tr('بستن')) + '">' + icon('x') + '</button>' +
    '<h2>⚠️ ' + esc(tr('خروج از دفترِ مشترکِ این دستگاه')) + '</h2>' +
    '<p class="hint">' + esc(tr('دفترِ مشترک روی این دستگاه خاموش می‌شود. داده‌هایی که تا الان در این دستگاه بوده می‌مانند و از این به بعد دیگر با طرفِ دیگر همگام نمی‌شوند.')) + '</p>' +
    '<div class="hint">' + esc(tr('نکته: با این کار، دسترسیِ گوگلِ طرفِ مقابل روی فایل باقی می‌ماند (گوگل اجازه نمی‌دهد غیرِ صاحب، permission را حذف کند). برای حذفِ کامل، یا از «مدیریتِ دسترسی‌ها» استفاده کن (اگر صاحبِ فایل هستی) یا از درایو «حذفِ دسترسی» را بزن.')) + '</div>' +
    '<button class="btn danger block" onclick="sharedDisableDo()">' + esc(tr('خاموش کن')) + '</button>' +
    '<button class="btn block" style="margin-top:8px" onclick="openSharedPanel()">' + esc(tr('انصراف')) + '</button>'
  );
}

export function sharedDisableDo() {
  shared.disableShared();
  toast(tr('از دفترِ مشترک خارج شدی') + ' ✓');
  closeModal();
  render();
}

// ─── شروعِ همگام‌سازیِ خودکار ─────────────────────────────────────────────
// این تابع از `js/app.js` صدا زده می‌شود: اگر دفترِ مشترک روشن باشد، polling
// شروع می‌شود و هر تغییرِ محلی باعثِ pushِ فوری می‌شود.
export function startSharedAuto() {
  const t = sharedDriveTransport();
  shared.startPolling(t);
}

// ─── ثبتِ توابع در پنجره (برای onclick‌های درون‌خطی) ─────────────────────
if (typeof window !== 'undefined') {
  window.openSharedPanel = openSharedPanel;
  // نام‌های جایگزین (همان‌ها، با نامِ قدیمی) تا onclick نشکند
  window.sharedShowPass = openSharedPass;
  window.sharedAdoptOpen = openSharedAdopt;
  window.sharedCreateOpen = openSharedCreate;
  window.sharedDisableOpen = openSharedDisable;
  window.openSharedCreate = openSharedCreate;
  window.sharedCreateDo = sharedCreateDo;
  window.openSharedAdopt = openSharedAdopt;
  window.sharedAdoptDo = sharedAdoptDo;
  window.sharedAdoptPick = sharedAdoptPick;
  window.sharedAdoptSwitchAccount = sharedAdoptSwitchAccount;
  window.sharedUnlockDo = sharedUnlockDo;
  window.openSharedPass = openSharedPass;
  window.sharedCopyPass = sharedCopyPass;
  window.openSharedInvite = openSharedInvite;
  window.sharedInviteDo = sharedInviteDo;
  window.sharedInviteMail = sharedInviteMail;
  window.sharedInviteCopy = sharedInviteCopy;
  window.sharedCopyLink = sharedCopyLink;
  window.sharedSyncNow = sharedSyncNow;
  window.openSharedDisable = openSharedDisable;
  window.sharedDisableDo = sharedDisableDo;
  window.openSharedAccess = openSharedAccess;
  window.sharedRevokeDo = sharedRevokeDo;
  window.sharedReshareToggle = sharedReshareToggle;
}
