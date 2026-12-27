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
  GOOGLE_PICKER_API_KEY,
  GOOGLE_PROJECT_NUMBER,
  shareDriveFileWithEmail,
} from './sync.js';
import { pickSharedFile, readPendingFileId } from './sharedpicker.js';

// ─── وضعیتِ UI ────────────────────────────────────────────────────────────
let busy = false;

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// ─── پیامِ وضعیت ──────────────────────────────────────────────────────────
function statusLine() {
  const s = shared.status();
  if (!s.enabled) return tr('دفترِ مشترک خاموش است');
  const parts = [];
  if (s.unlocked) parts.push(tr('باز'));
  else parts.push(tr('قفل'));
  parts.push(tr('{n} رکوردِ مشترک', { n: s.records }));
  if (s.conflicts) parts.push(tr('{n} تعارض', { n: s.conflicts }));
  if (s.pendingPush) parts.push(tr('در انتظارِ فرستادن'));
  else if (s.lastSyncAt) parts.push(tr('همگام شد'));
  if (s.lastError) parts.push(tr('خطا: {e}', { e: s.lastError }));
  return parts.join(' · ');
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
      <button class="btn block" style="margin-top:8px" onclick="openSharedInvite()">${tr('اشتراک‌گذاری با دیگری')}</button>
      <button class="btn block" style="margin-top:8px" onclick="sharedCopyLink()">${tr('رونوشتِ لینکِ فایل')}</button>` : ''}
      ${conflictBox(s)}
      <button class="btn danger block" style="margin-top:8px" onclick="sharedDisableDo()">${tr('خاموش کردنِ دفترِ مشترک')}</button>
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
    '<div class="hint" style="margin-top:8px">' + esc(tr('با scopeِ «drive.file» باید فایل را یک‌بار به این اپ بدهی: یا همین‌جا انتخابش کن، یا از برنامهٔ درایو با «باز کردن با» این اپ بازش کن.')) + '</div>'
  );
  setTimeout(() => {
    const i = document.getElementById('shAdoptPass');
    if (i) i.focus();
  }, 80);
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
    let fileId = readPendingFileId() || window.__sharedPickedFileId || '';
    window.__sharedPickedFileId = '';
    if (!fileId) fileId = await transport.find();
    if (!fileId) return fail(tr('فایلِ مشترک در درایو پیدا نشد'));
    const env = await transport.read(fileId);
    const res = await shared.adoptShared(env, pass);
    if (!res.ok) return fail(tr('رمزِ مشترک درست نبود'));
    await shared.syncOnce(transport);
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
  const token = currentAccessToken();
  if (!token) return fail(tr('اول با حسابِ گوگل وارد شو'));
  if (!GOOGLE_PICKER_API_KEY) {
    // این تنها چیزی است که «انتخاب از درایو» را نیاز دارد: یک «کلید API»
    // از نوع Browser در کنسولِ گوگل. تا وقتی این کلید در `js/sync.js`
    // (متغیرِ GOOGLE_PICKER_API_KEY) نوشته نشده، راهِ دوم («باز کردن با»)
    // هم به پیکربندیِ کنسول نیاز دارد.
    return fail(
      tr('انتخاب از درایو هنوز فعال نیست: کلیدِ API لازم است. به‌جایش فایلِ مشترک را از برنامهٔ درایو با «باز کردن با» این اپ باز کن.')
    );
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
    '<p class="hint">' + esc(tr('ایمیلِ طرفِ دیگر را بنویس تا فایلِ مشترک در درایوِ او دیده شود. بعد از آن باید «رمزِ مشترک» را هم به او بدهی.')) + '</p>' +
    '<div class="field"><label>' + esc(tr('ایمیلِ طرفِ دیگر')) + '</label>' +
    '<input class="input" id="shInviteEmail" type="email" dir="ltr" autocomplete="off" placeholder="name@example.com"></div>' +
    '<div class="hint" id="shInviteErr" style="display:none;color:#fb7185"></div>' +
    '<div class="hint" id="shInviteOk" style="display:none;color:#34d399"></div>' +
    '<button class="btn primary block" style="margin-top:12px" onclick="sharedInviteDo()">' + esc(tr('اشتراک‌گذاری')) + '</button>' +
    '<div class="hint" style="margin-top:10px">' + esc(tr('نکته: با scopeِ «drive.file»، ایمیل به‌تنهایی کافی نیست. طرفِ دیگر باید فایل را یک‌بار با «انتخاب از درایو» یا «باز کردن با» به این اپ هم بدهد.')) + '</div>'
  );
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

  busy = true;
  try {
    await shareDriveFileWithEmail(s.fileId, email);
    if (err) err.style.display = 'none';
    if (ok) {
      ok.style.display = '';
      ok.textContent = tr('فایل برای {e} در درایو به اشتراک گذاشته شد.', { e: email });
    }
    toast(tr('به اشتراک گذاشته شد') + ' ✓');
  } catch (e) {
    fail(tr('اشتراک‌گذاری انجام نشد: {e}', { e: String((e && e.message) || e) }));
  } finally {
    busy = false;
  }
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

// ─── خاموش کردنِ دفترِ مشترک ─────────────────────────────────────────────
export function openSharedDisable() {
  openModal(
    '<button class="x" onclick="openSharedPanel()" aria-label="' + esc(tr('بستن')) + '">' + icon('x') + '</button>' +
    '<h2>⚠️ ' + esc(tr('خاموش کردنِ دفترِ مشترک')) + '</h2>' +
    '<p class="hint">' + esc(tr('دفترِ مشترک روی این دستگاه خاموش می‌شود. داده‌هایی که تا الان در این دستگاه بوده می‌مانند و از این به بعد دیگر با طرفِ دیگر همگام نمی‌شوند.')) + '</p>' +
    '<button class="btn danger block" onclick="sharedDisableDo()">' + esc(tr('خاموش کن')) + '</button>' +
    '<button class="btn block" style="margin-top:8px" onclick="openSharedPanel()">' + esc(tr('انصراف')) + '</button>'
  );
}

export function sharedDisableDo() {
  shared.disableShared();
  toast(tr('دفترِ مشترک خاموش شد'));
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
  window.sharedUnlockDo = sharedUnlockDo;
  window.openSharedPass = openSharedPass;
  window.sharedCopyPass = sharedCopyPass;
  window.openSharedInvite = openSharedInvite;
  window.sharedInviteDo = sharedInviteDo;
  window.sharedCopyLink = sharedCopyLink;
  window.sharedSyncNow = sharedSyncNow;
  window.openSharedDisable = openSharedDisable;
  window.sharedDisableDo = sharedDisableDo;
}
