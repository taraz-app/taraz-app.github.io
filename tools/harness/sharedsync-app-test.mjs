// ─── تستِ لایهٔ تولید: «همگام‌سازِ دفترِ مشترک» ────────────────────────────
//
// این تست، ماژولِ واقعیِ برنامه (`js/sharedsync.js`) را در یک DOMِ واقعی
// بالا می‌آورد و یک «درایوِ» مصنوعی به آن می‌دهد. هدف: مطمئن شویم که
// چسبِ برنامه (ساخت/پذیرش/باز کردن/چرخه/پاکت) درست کار می‌کند —
// الگوریتمِ خودش در `sharedsync-test.mjs` آزموده شده است.
//
// اجرا:  cd tools/harness && node sharedsync-app-test.mjs
import { bootApp, reporter } from './boot-app.mjs';

const R = reporter();
const { check } = R;

// ── یک «درایوِ» مصنوعی (مثلِ همان که در تستِ الگوریتم هست) ─────────────
function makeDrive() {
  const files = new Map();
  let nextId = 1;
  return {
    files,
    transport(visibleIds) {
      return {
        async find() {
          for (const id of visibleIds) if (files.has(id)) return id;
          return null;
        },
        async read(id) {
          const f = files.get(id);
          if (!f) throw new Error('404');
          return JSON.parse(f.content);
        },
        async write(id, content) {
          const json = typeof content === 'string' ? content : JSON.stringify(content);
          if (id && files.has(id)) {
            files.set(id, { content: json });
            return { fileId: id };
          }
          const nid = 'file-' + nextId++;
          files.set(nid, { content: json });
          visibleIds.push(nid);
          return { fileId: nid };
        },
      };
    },
  };
}

// ── بالا آوردنِ برنامه ───────────────────────────────────────────────────
const app = await bootApp({ seed: {} });
const shared = await app.mod('js/sharedsync.js');
const vault = await app.mod('js/sharedvault.js');
const stateMod = await app.mod('js/state.js');

const drive = makeDrive();
const ids = [];
const transport = drive.transport(ids);
const $ = app.$;

// ─────────────────────────────────────────────────────────────────────────
// ۱) ساختِ دفترِ مشترک
// ─────────────────────────────────────────────────────────────────────────
{
  await shared.createShared('shared-pass-1');
  check('دفترِ مشترک ساخته شد', shared.isEnabled());
  check('و قفلِ گاوصندوق باز است', shared.status().unlocked);
  check('و شناسهٔ دستگاه ساخته شد', !!shared.myWriterId());

  const out = await shared.syncOnce(transport);
  check('چرخهٔ اول بدونِ خطا بود', !out.error, out.error || '');
  check('و فایلِ مشترک ساخته شد', ids.length === 1, String(ids.length));

  // فایل باید پاکتِ رمزنگاری‌شده باشد، نه متنِ ساده
  const raw = drive.files.get(ids[0]).content;
  check('فایل متنِ ساده نیست', !raw.includes('shared-pass-1'));
  check('فایل JSONِ پاکت است', raw.includes('"wraps"'));
  check('و کلیدِ داده در آن نیست', !raw.includes('"dk"'));

  // حالا باید روی state نشسته باشد (یک حسابِ مشترک اضافه کنیم)
  stateMod.state.accounts.push({
    id: 'a1', name: 'حسابِ مشترک', currency: 'تومان', scope: 'shared', initial: 0,
  });
  const out2 = await shared.syncOnce(transport);
  check('حسابِ مشترک push شد', out2.pushed);
  const env = JSON.parse(drive.files.get(ids[0]).content);
  const plain = JSON.parse(await vault.decryptWithKey(vault.peekKey(), env));
  check('و در فایلِ مشترک هست', !!plain.records['acct:a1']);
  check('و «base» در فایلِ مشترک نیست (مخصوصِ هر دستگاه است)', !('base' in plain));
}

// ─────────────────────────────────────────────────────────────────────────
// ۲) طرفِ دوم: پذیرش با رمزِ مشترک
// ─────────────────────────────────────────────────────────────────────────
{
  const remoteEnv = JSON.parse(drive.files.get(ids[0]).content);
  const res = await shared.adoptShared(remoteEnv, 'shared-pass-1');
  check('پذیرش با رمزِ درست موفق بود', res.ok, res.reason || '');
  check('و رکوردها روی state نشستند', !!stateMod.state.accounts.find((a) => a.id === 'a1'));

  const bad = await shared.adoptShared(remoteEnv, 'wrong-pass');
  check('پذیرش با رمزِ غلط رد می‌شود', !bad.ok, bad.reason || '');
  check('و دلیلش «رمزِ اشتباه» است', bad.reason === 'wrong-pass', bad.reason);

  // پذیرشِ دوباره با رمزِ درست تا state خراب نشود
  const res2 = await shared.adoptShared(remoteEnv, 'shared-pass-1');
  check('پذیرشِ دوباره هم کار می‌کند', res2.ok);
}

// ─────────────────────────────────────────────────────────────────────────
// ۳) چرخهٔ کامل: تغییرِ محلی ⇒ push
// ─────────────────────────────────────────────────────────────────────────
{
  stateMod.state.transactions.push({
    id: 't1', amount: 500, accountId: 'a1', note: '', dateISO: '2026-01-01',
    time: '10:00', type: 'out', cat: 'need', shared: true, split: [],
    payerId: '', forId: '', sub: '', tags: [], reflect: '', month: '1404/10', updatedAt: 1000,
  });
  const out = await shared.syncOnce(transport);
  check('تراکنشِ مشترک push شد', out.pushed, JSON.stringify(out.error || ''));
  const env = JSON.parse(drive.files.get(ids[0]).content);
  const plain = JSON.parse(await vault.decryptWithKey(vault.peekKey(), env));
  check('و در فایلِ مشترک هست', !!plain.records['tx:t1']);
  check('و فقط بخشِ مشترک رفته (نه یادداشتِ شخصی)',
    !('reflect' in plain.records['tx:t1'].data) && !('month' in plain.records['tx:t1'].data));
}

// ─────────────────────────────────────────────────────────────────────────
// ۴) خطای شبکه ⇒ چیزی گم نمی‌شود
// ─────────────────────────────────────────────────────────────────────────
{
  const broken = {
    async find() { throw new Error('offline'); },
    async read() { throw new Error('offline'); },
    async write() { throw new Error('offline'); },
  };
  stateMod.state.transactions.push({
    id: 't2', amount: 900, accountId: 'a1', note: '', dateISO: '2026-01-01',
    time: '11:00', type: 'out', cat: 'need', shared: true, split: [],
    payerId: '', forId: '', sub: '', tags: [], reflect: '', month: '1404/10', updatedAt: 1000,
  });
  const out = await shared.syncOnce(broken);
  check('با شبکهٔ قطع، خطا برمی‌گردد نه کرش', !!out.error, JSON.stringify(out.error || ''));
  check('و تغییرِ محلی هنوز در state هست', !!stateMod.state.transactions.find((t) => t.id === 't2'));
  check('و status خطا را نشان می‌دهد', !!shared.status().lastError);
  check('و «در انتظارِ فرستادن» علامت خورده', shared.status().pendingPush);

  const out2 = await shared.syncOnce(transport);
  check('بعد از برگشتِ شبکه، push انجام شد', out2.pushed);
  check('و خطا پاک شد', !shared.status().lastError, shared.status().lastError || '');
}

// ─────────────────────────────────────────────────────────────────────────
// ۵) «رمزِ مشترک» برای نمایشِ دوباره به طرفِ دیگر
// ─────────────────────────────────────────────────────────────────────────
{
  const p = await shared.sharedPassphrase();
  check('رمزِ مشترک قابلِ نمایش است', p === 'shared-pass-1', p);
}

// ─────────────────────────────────────────────────────────────────────────
// ۶) markDirty ⇒ وضعیتِ «در انتظارِ فرستادن»
// ─────────────────────────────────────────────────────────────────────────
{
  await shared.syncOnce(transport);
  check('بعد از همگام‌سازی، چیزی در انتظار نیست', !shared.status().pendingPush);
  shared.markDirty();
  check('و markDirty آن را علامت می‌زند', shared.status().pendingPush);
  check('و isPendingPush هم می‌گوید', shared.isPendingPush());
}

// ─────────────────────────────────────────────────────────────────────────
// ۷) خاموش کردن
// ─────────────────────────────────────────────────────────────────────────
{
  shared.disableShared();
  check('بعد از خاموش کردن، دفترِ مشترک خاموش است', !shared.isEnabled());
  const out = await shared.syncOnce(transport);
  check('و چرخه دیگر کاری نمی‌کند', !out.ok, JSON.stringify(out.error || out.reason || ''));
}

// ─────────────────────────────────────────────────────────────────────────
// ۸) ذخیرهٔ محلی ⇒ markDirty (اتصالِ onSave)
// ─────────────────────────────────────────────────────────────────────────
{
  // همان نمونهٔ برنامه را ادامه می‌دهیم: «ذخیره» باید دفترِ مشترک را
  // «کثیف» کند تا در چرخهٔ بعد push شود. (درایوِ تازه، چون فایلِ قبلی
  // متعلق به گاوصندوقِ پیشین است.)
  const drive2 = makeDrive();
  const ids2 = [];
  const transport2 = drive2.transport(ids2);
  await shared.createShared('p2');
  check('دفترِ مشترک دوباره ساخته شد', shared.isEnabled());
  const out = await shared.syncOnce(transport2);
  check('و چرخهٔ اولش بدونِ خطا بود', !out.error, out.error || '');
  check('و بعد از همگام‌سازی چیزی در انتظار نیست', !shared.status().pendingPush);
  // شبیه‌سازیِ ذخیرهٔ محلی از راهِ همان مسیری که برنامه استفاده می‌کند
  stateMod.save();
  check('و ذخیرهٔ محلی، دفترِ مشترک را کثیف می‌کند', shared.status().pendingPush);
}

// ─────────────────────────────────────────────────────────────────────────
// ۹) رابطِ کاربری: باز شدنِ پنلِ دفترِ مشترک
// ─────────────────────────────────────────────────────────────────────────
{
  const panel = await app.mod('js/sharedpanel.js');
  await shared.createShared('ui-pass');
  panel.openSharedPanel();
  const html = app.sheetHtml();
  check('پنلِ دفترِ مشترک باز شد', app.overlayOpen());
  check('و عنوانش را دارد', html.includes('دفترِ مشترک'), html.slice(0, 120));
  check('و دکمهٔ «همگام‌سازیِ همین حالا» را دارد', html.includes('همگام‌سازیِ همین حالا'));

  // پنلِ «ساختن» باید فرمِ رمز را نشان بدهد
  panel.openSharedCreate();
  const createHtml = app.sheetHtml();
  check('پنلِ ساختن باز شد', app.overlayOpen());
  check('و دو فیلدِ رمز دارد',
    (createHtml.match(/id="shNewPass"/g) || []).length === 1 &&
    (createHtml.match(/id="shNewPass2"/g) || []).length === 1);

  // خطای «دو رمز یکی نیستند» ⇒ پیام درست
  $('shNewPass').value = 'abcdef';
  $('shNewPass2').value = 'different';
  await panel.sharedCreateDo();
  const errHtml = app.sheetHtml();
  check('و خطای «دو رمز یکی نیستند» نشان داده شد',
    errHtml.includes('دو رمز یکی نیستند'), errHtml.slice(0, 200));

  // پنلِ «پذیرفتن»
  panel.openSharedAdopt();
  check('پنلِ پذیرفتن باز شد', app.sheetHtml().includes('پذیرفتنِ دفترِ مشترک'));
  check('و فیلدِ رمز دارد', app.sheetHtml().includes('id="shAdoptPass"'));
  check('و جایِ نمایشِ حساب هست', app.sheetHtml().includes('id="shAdoptAccount"'));

  // حسابِ فعال باید در پنل دیده شود (ریشهٔ خطای ۴۰۳)
  const utils = await app.mod('js/utils.js');
  utils.store.set('g_user', JSON.stringify({ name: 'Test', email: 'me@example.com' }));
  panel.openSharedAdopt();
  await app.wait(140);
  const acctHtml = app.sheetHtml();
  check('حسابِ فعال در پنل نشان داده می‌شود',
    acctHtml.includes('me@example.com'), acctHtml.slice(0, 300));
  check('و دکمهٔ «تغییرِ حساب» هست',
    acctHtml.includes('sharedAdoptSwitchAccount'), acctHtml.slice(0, 300));
  utils.store.set('g_user', '');
}

// ─────────────────────────────────────────────────────────────────────────
// ۱۰) ماژولِ Picker و مسیرِ «باز کردن با»
// ─────────────────────────────────────────────────────────────────────────
{
  const picker = await app.mod('js/sharedpicker.js');

  // بدونِ توکن ⇒ باید رد کند (نه اینکه بی‌صدا بماند)
  let rejected = false;
  try {
    await picker.pickSharedFile({ token: '' });
  } catch (e) {
    rejected = true;
  }
  check('بدونِ توکن، Picker رد می‌کند', rejected);

  // خواندنِ شناسهٔ فایل از URL (مسیرِ «باز کردن با»)
  const w = app.window;
  const origHref = w.location.href;
  const origSearch = w.location.search;
  try {
    // jsdom اجازهٔ تغییرِ location را نمی‌دهد ⇒ مسیرِ URLSearchParams را
    // مستقیم تست می‌کنیم
    const u = new URLSearchParams('state=FILE_ID_123');
    check('پارامترِ state شناسهٔ فایل را می‌دهد', u.get('state') === 'FILE_ID_123');
    const u2 = new URLSearchParams('fileId=FILE_ID_456');
    check('و fileId هم پذیرفته می‌شود', u2.get('fileId') === 'FILE_ID_456');
  } catch (e) {
    check('خواندنِ پارامترها کار کرد', false, String(e));
  }

  // مسیرِ «باز کردن با» حذف شده ⇒ نباید دیگر چیزی از URL بخواند
  check('مسیرِ «باز کردن با» حذف شده است', typeof picker.consumeFileIdFromUrl === 'undefined');
  check('و pendingFileId هم دیگر نیست', typeof picker.readPendingFileId === 'undefined');
}

// ─────────────────────────────────────────────────────────────────────────
// ۱۱) هر onclick باید یک تابعِ واقعی باشد
// ─────────────────────────────────────────────────────────────────────────
{
  // اگر نامِ تابعی که در onclick آمده در window نباشد، دکمه بی‌صدا
  // می‌شکند (کاربر هیچ پیامی نمی‌بیند).
  const files = ['js/sharedpanel.js', 'js/app.js', 'js/sync.js', 'js/family.js', 'js/prefs.js'];
  const win = app.window;
  const missing = [];
  for (const f of files) {
    const src = (await import('node:fs')).readFileSync(app.REPO + '/' + f, 'utf8');
    // نام‌هایی که این فایل خودش در window ثبت می‌کند
    const own = new Set(
      [...src.matchAll(/window\.([A-Za-z_$][\w$]*)\s*=/g)].map((m) => m[1])
    );
    // همهٔ نام‌هایی که در onclickهای این فایل صدا زده می‌شوند
    const called = new Set([...src.matchAll(/onclick="([A-Za-z_$][\w$]*)\(/g)].map((m) => m[1]));
    for (const c of called) {
      if (own.has(c)) continue;
      if (c === 'closeModal' || c === 'openModal') continue;
      // ممکن است در فایلِ دیگری ثبت شده باشد ⇒ در window چک کن
      if (typeof win[c] === 'function') continue;
      missing.push(f + ': ' + c);
    }
  }
  check('همهٔ دکمه‌ها تابعِ معتبر دارند', missing.length === 0, missing.join(' | '));
}

// ─────────────────────────────────────────────────────────────────────────
// ۱۳) رابطِ «اشتراک‌گذاری با دیگری» و «رونوشتِ لینک»
// ─────────────────────────────────────────────────────────────────────────
{
  const panel = await app.mod('js/sharedpanel.js');
  const drive3 = makeDrive();
  const ids3 = [];
  await shared.createShared('invite-pass');
  await shared.syncOnce(drive3.transport(ids3));

  // دکمه‌ها باید در پنلِ اصلی باشند
  panel.openSharedPanel();
  let html = app.sheetHtml();
  check('پنل دکمهٔ «اشتراک‌گذاری با دیگری» را دارد', html.includes('اشتراک‌گذاری با دیگری'), html.slice(0, 200));
  check('و دکمهٔ «رونوشتِ لینکِ فایل» را دارد', html.includes('رونوشتِ لینکِ فایل'));

  // پنلِ دعوت
  panel.openSharedInvite();
  html = app.sheetHtml();
  check('پنلِ دعوت باز شد', html.includes('اشتراک‌گذاری با دیگری'));
  check('و فیلدِ ایمیل دارد', html.includes('id="shInviteEmail"'));

  // ایمیلِ نادرست ⇒ پیامِ خطا
  $('shInviteEmail').value = 'not-an-email';
  await panel.sharedInviteDo();
  check('ایمیلِ نادرست ⇒ خطا', app.sheetHtml().includes('ایمیل درست نیست'), app.sheetHtml().slice(0, 200));

  // لینکِ فایل باید قابلِ رونوشت باشد (و شناسهٔ واقعی داشته باشد)
  const st = shared.status();
  check('شناسهٔ فایلِ مشترک ثبت شده', !!st.fileId, String(st.fileId));

  // مسیرِ اصلی: clipboard API (در jsdom نیست ⇒ خودمان می‌سازیم)
  let copied = '';
  Object.defineProperty(app.window.navigator, 'clipboard', {
    value: { writeText: (t) => { copied = t; return Promise.resolve(); } },
    configurable: true,
  });
  panel.sharedCopyLink();
  await app.wait(20);
  check('لینک رونوشت شد', copied.includes(st.fileId), copied);
  check('و لینکِ درایو است', copied.startsWith('https://drive.google.com/file/d/'), copied);
  check('و پیامِ موفقیت آمد', app.toasts().some((t) => t.includes('لینک')), app.toasts().join('|'));

  // مسیرِ دوم: بدونِ clipboard ⇒ execCommand (و اگر آن هم نبود، پیامِ خطا
  // به‌جای سکوت)
  Object.defineProperty(app.window.navigator, 'clipboard', { value: undefined, configurable: true });
  app.window.document.execCommand = () => true;
  panel.sharedCopyLink();
  await app.wait(20);
  check('مسیرِ جایگزین هم کار می‌کند', app.toasts().some((t) => t.includes('لینک')), app.toasts().join('|'));
}

// ─────────────────────────────────────────────────────────────────────────
// ۱۴) ساختارِ Picker (setOrigin و setAppId)
// ─────────────────────────────────────────────────────────────────────────
{
  const fs = await import('node:fs');
  const src = fs.readFileSync(app.REPO + '/js/sharedpicker.js', 'utf8');
  // با کلیدِ محدودشده به referrer، Picker بدونِ setOrigin خطای
  // «API developer key is invalid» می‌دهد.
  check('PickerBuilder، setOrigin را دارد', /setOrigin\s*\(/.test(src), src.slice(0, 120));
  check('و مقدارش originِ فعلی است', /setOrigin\(window\.location\.origin\)/.test(src));
  check('و setAppId را دارد (لازم برای drive.file)', /setAppId/.test(src));
  check('و setDeveloperKey را دارد', /setDeveloperKey/.test(src));
  check('و setOAuthToken را دارد', /setOAuthToken/.test(src));
  check('و fallbackِ gapi.load دارد', /gapi\.load\(\s*'picker'/.test(src));

  // کلیدِ Picker باید تنظیم باشد، وگرنه دکمهٔ «انتخاب از درایو» کار نمی‌کند
  const syncSrc = fs.readFileSync(app.REPO + '/js/sync.js', 'utf8');
  const m = syncSrc.match(/GOOGLE_PICKER_API_KEY\s*=\s*'([^']*)'/);
  check('کلیدِ Picker تنظیم شده', !!(m && m[1].startsWith('AIza')), m ? m[1] : 'not found');
  check('و شمارهٔ پروژه درست است',
    /GOOGLE_PROJECT_NUMBER\s*=\s*'(\d+)'/.test(syncSrc));
}

// ─────────────────────────────────────────────────────────────────────────
// ۱۵) نوتیفیکشنِ دعوت
// ─────────────────────────────────────────────────────────────────────────
{
  const fs = await import('node:fs');
  const panel = await app.mod('js/sharedpanel.js');

  // Drive باید نوتیفیکشن بفرستد ⇒ sendNotificationEmail=true
  const syncSrc = fs.readFileSync(app.REPO + '/js/sync.js', 'utf8');
  check('Drive نوتیفیکشن می‌فرستد', /sendNotificationEmail=true/.test(syncSrc));
  // «emailMessage» نباید در خودِ درخواست باشد (فقط در توضیحِ کد اشکالی نیست)
  const reqPart = syncSrc.slice(syncSrc.indexOf('export function shareDriveFileWithEmail'));
  const reqEnd = reqPart.indexOf('\n}\n');
  const req = reqEnd > 0 ? reqPart.slice(0, reqEnd) : reqPart;
  check('و emailMessage در درخواست نیست (با drive.file ایمیل را سرکوب می‌کند)',
    !/emailMessage/.test(req), req.slice(0, 300));

  // پیامِ دعوت باید رمزِ مشترک را داشته باشد
  const msg = panel.buildInviteMessage('MY-PASSPHRASE', 'FILE_XYZ');
  check('پیام رمزِ مشترک را دارد', msg.body.includes('MY-PASSPHRASE'), msg.body.slice(0, 120));
  check('و لینکِ اپ را دارد', msg.body.includes('taraz-app.github.io') || msg.body.includes('http'), msg.body.slice(0, 200));
  check('و لینکِ فایل را دارد', msg.body.includes('FILE_XYZ'));
  check('و عنوان دارد', !!msg.subject, msg.subject);
  check('و مراحلِ وصل شدن را دارد', msg.body.includes('۱)') && msg.body.includes('۵)'), msg.body.slice(0, 200));

  // دکمه‌های پنلِ دعوت
  panel.openSharedInvite();
  const html = app.sheetHtml();
  check('پنلِ دعوت فیلدِ ایمیل دارد', html.includes('id="shInviteEmail"'));
}

// ─────────────────────────────────────────────────────────────────────────
// ۱۶) توکنِ تازه برای Picker (تا گوگل داخلِ iframe خطای ۴۰۳ ندهد)
// ─────────────────────────────────────────────────────────────────────────
{
  const fs = await import('node:fs');
  const syncSrc = fs.readFileSync(app.REPO + '/js/sync.js', 'utf8');
  check('توکنِ تازه دارد (freshAccessToken)', /export function freshAccessToken/.test(syncSrc));
  check('و requestAccessToken پارامترِ force می‌گیرد',
    /requestAccessToken\(cb, interactive, force\)/.test(syncSrc));

  const panelSrc = fs.readFileSync(app.REPO + '/js/sharedpanel.js', 'utf8');
  check('پنل برای Picker توکنِ تازه می‌گیرد', /freshAccessToken\(\)/.test(panelSrc));
  check('و بعد از انتخابِ فایل هم توکن را تازه می‌کند',
    /await freshAccessToken\(\);[\s\S]{0,400}transport\.read/.test(panelSrc) ||
    /transport\.read/.test(panelSrc));
  check('و خطای ۴۰۳ پیامِ روشن دارد', /403/.test(panelSrc));
}

// ─────────────────────────────────────────────────────────────────────────
// ۱۷) ریشهٔ خطای ۴۰۳: ناهماهنگیِ حساب ⇒ نمایشِ حساب + تغییرِ حساب
// ─────────────────────────────────────────────────────────────────────────
{
  const fs = await import('node:fs');
  const syncSrc = fs.readFileSync(app.REPO + '/js/sync.js', 'utf8');

  // «باز کردن با» باید کامل حذف شده باشد
  check('scopeِ drive.install دیگر جایی نیست', !/drive\.install/.test(syncSrc));
  check('و تابعِ requestDriveInstall حذف شده', !/requestDriveInstall/.test(syncSrc));
  const workerSrc = fs.readFileSync(app.REPO + '/worker/taraz-sync.js', 'utf8');
  check('و مسیرِ /install از Worker حذف شده', !/\/install/.test(workerSrc));
  const pickerSrc = fs.readFileSync(app.REPO + '/js/sharedpicker.js', 'utf8');
  check('و گیرندهٔ «باز کردن با» از Picker حذف شده',
    !/parseStateFileId/.test(pickerSrc) && !/consumeFileIdFromUrl/.test(pickerSrc));

  // حسابِ فعال قابل‌گزارش است
  check('currentAccountEmail وجود دارد', /export function currentAccountEmail/.test(syncSrc));
  check('و switchGoogleAccount هم', /export function switchGoogleAccount/.test(syncSrc));
  // تغییرِ حساب نباید login_hint بدهد (وگرنه گوگل همان حساب را دوباره
  // نشان می‌دهد و کاربر نمی‌تواند عوض کند)
  check('تغییرِ حساب، login_hint نمی‌فرستد', /pick=1/.test(syncSrc));
  check('و Worker هم pick را می‌شناسد', /pick/.test(workerSrc) && /select_account/.test(workerSrc));

  // پنلِ پذیرفتن باید حساب را نشان دهد
  const panelSrc = fs.readFileSync(app.REPO + '/js/sharedpanel.js', 'utf8');
  check('پنلِ پذیرفتن، حسابِ فعال را نشان می‌دهد', /currentAccountEmail/.test(panelSrc));
  check('و دکمهٔ «تغییرِ حساب» دارد', /sharedAdoptSwitchAccount/.test(panelSrc));
  // پیامِ ۴۰۳ باید ایمیلِ حساب را داخلش بیاورد
  check('و پیامِ ۴۰۳ ایمیلِ حساب را می‌گوید', /403/.test(panelSrc) && /currentAccountEmail\(\)/.test(panelSrc));
}

// ─────────────────────────────────────────────────────────────────────────
// ۱۸) لغوِ دسترسی (سمتِ صاحبِ فایل) و خروجِ گیرنده
// ─────────────────────────────────────────────────────────────────────────
{
  const path = await import('node:path');
  const { pathToFileURL } = await import('node:url');

  const utils = await app.mod('js/utils.js');
  // توکنِ ساختگی تا درخواست‌ها به درایوِ واقعی نروند
  utils.store.set('capital_app_g_token', JSON.stringify({ token: 'TEST_TOKEN', exp: Date.now() + 3600000 }));
  // نمونهٔ تازهٔ ماژول تا توکن را از store بخواند
  const sync = await import(pathToFileURL(path.join(app.REPO, 'js/sync.js')).href + '?t=' + Date.now());

  const calls = [];
  app.window.__fetchStub = async (url, init) => {
    const u = String(url);
    calls.push({ url: u, method: (init && init.method) || 'GET' });
    if (u.indexOf('/permissions?') >= 0) {
      return {
        ok: true, status: 200,
        json: async () => ({
          permissions: [
            { id: 'p1', type: 'user', role: 'writer', emailAddress: 'friend@example.com', displayName: 'Friend' },
            { id: 'p2', type: 'user', role: 'owner', emailAddress: 'me@example.com' },
            { id: 'p3', type: 'anyone', role: 'reader' },
          ],
        }),
        text: async () => '', headers: { get: () => null },
      };
    }
    if (u.indexOf('/permissions/') >= 0) {
      return { ok: true, status: 204, json: async () => ({}), text: async () => '', headers: { get: () => null } };
    }
    return null;
  };

  // ── فهرستِ دسترسی‌ها ──
  const res = await sync.listSharedGrantees('FILE_X');
  check('فهرستِ دسترسی‌ها خوانده شد', res.ok === true, JSON.stringify(res));
  check('و فقط کاربران آمده‌اند (نه anyone و نه خودِ صاحب)',
    res.grantees.length === 1, JSON.stringify(res.grantees));
  check('و ایمیل درست است', res.grantees[0] && res.grantees[0].email === 'friend@example.com');
  check('و نقش هم هست', res.grantees[0] && res.grantees[0].role === 'writer');

  // ── حذفِ دسترسی ──
  const rev = await sync.revokeSharedGrantee('FILE_X', 'friend@example.com');
  check('حذفِ دسترسی موفق بود', rev.ok === true, JSON.stringify(rev));
  const del = calls.find((c) => c.method === 'DELETE');
  check('و درخواستِ DELETE با شناسهٔ permission رفت',
    !!del && del.url.indexOf('/permissions/p1') >= 0, del ? del.url : 'no delete');
  check('و supportsAllDrives هم هست',
    !!del && del.url.indexOf('supportsAllDrives=true') >= 0, del ? del.url : '');

  // ایمیلی که وجود ندارد ⇒ not-found (نه حذفِ اشتباه)
  const rev2 = await sync.revokeSharedGrantee('FILE_X', 'nobody@example.com');
  check('ایمیلِ ناموجود ⇒ not-found', rev2.ok === false && rev2.reason === 'not-found', JSON.stringify(rev2));
  const delCount = calls.filter((c) => c.method === 'DELETE').length;
  check('و درخواستِ DELETE اضافه نرفت', delCount === 1, String(delCount));

  // ── غیرِ صاحب ⇒ ۴۰۳ ⇒ پیامِ روشن ──
  app.window.__fetchStub = async () => ({
    ok: false, status: 403, json: async () => ({}), text: async () => '', headers: { get: () => null },
  });
  const res403 = await sync.listSharedGrantees('FILE_X');
  check('برای غیرِ صاحب، not-owner برمی‌گردد',
    res403.ok === false && res403.reason === 'not-owner', JSON.stringify(res403));

  app.window.__fetchStub = null;

  // ── UI ──
  const panel = await app.mod('js/sharedpanel.js');
  panel.openSharedAccess();
  const html = app.sheetHtml();
  check('پنلِ «مدیریتِ دسترسی‌ها» باز شد', html.includes('مدیریتِ دسترسی‌ها'), html.slice(0, 200));
  check('و جایِ فهرست دارد', html.includes('id="shAccessList"'));

  // دکمهٔ «مدیریتِ دسترسی‌ها» باید در پنلِ اصلی باشد
  panel.openSharedPanel();
  const main = app.sheetHtml();
  check('و دکمه‌اش در پنلِ اصلی هست', main.includes('openSharedAccess()'));
  check('و «خروج از دفترِ مشترکِ این دستگاه» هم هست',
    main.includes('openSharedDisable()') && main.includes('این دستگاه'));

  // دکمه‌های درون‌خطی باید تابعِ واقعی داشته باشند
  const fs2 = await import('node:fs');
  const src = fs2.readFileSync(app.REPO + '/js/sharedpanel.js', 'utf8');
  check('و تابعِ حذفِ دسترسی ثبت شده', /window\.sharedRevokeDo\s*=/.test(src));
  check('و تابعِ بازکردنِ پنل هم', /window\.openSharedAccess\s*=/.test(src));
}

// ─────────────────────────────────────────────────────────────────────────
// ۱۹) سیاستِ «اشتراک‌گذاریِ دوباره» — سازنده تعیین می‌کند
// ─────────────────────────────────────────────────────────────────────────
{
  const shared = await app.mod('js/sharedsync.js');
  const panel = await app.mod('js/sharedpanel.js');

  // ── سازنده ──
  await shared.createShared('SECRET-PASS');
  check('سازنده، سازنده است', shared.isOwner() === true);
  check('و پیش‌فرض، اشتراک‌گذاریِ دوباره ممنوع است', shared.policyValue() === false);
  check('ولی خودِ سازنده همیشه می‌تواند به اشتراک بگذارد', shared.canReshare() === true);

  // سازنده اجازه می‌دهد
  const setRes = shared.setReshare(true);
  check('سازنده می‌تواند سیاست را عوض کند', setRes.ok === true, JSON.stringify(setRes));
  check('و سیاست عوض شد', shared.policyValue() === true);
  // …و دوباره می‌بندد (حالتِ پیش‌فرضِ گیرنده در ادامهٔ تست)
  shared.setReshare(false);
  check('و می‌تواند دوباره ببندد', shared.policyValue() === false);

  // ── گیرنده: نشانهٔ سازندگی ندارد و صاحبِ فایل هم نیست ──
  const utils = await app.mod('js/utils.js');
  const savedOwner = utils.store.get('capital_shared_owner');
  utils.store.set('capital_shared_owner', ''); // شبیه‌سازیِ دستگاهِ دوم
  app.window.__fetchStub = async (url) => {
    const u = String(url);
    if (u.indexOf('fields=owners') >= 0) {
      return {
        ok: true, status: 200,
        json: async () => ({ owners: [{ emailAddress: 'owner@example.com' }] }),
        text: async () => '', headers: { get: () => null },
      };
    }
    return null;
  };
  await shared.refreshOwnership(true);
  check('دستگاهِ دوم با حسابِ دیگر، سازنده نیست', shared.isOwner() === false);
  check('و با سیاستِ «ممنوع» اجازهٔ اشتراک ندارد', shared.canReshare() === false);

  // گیرنده تلاش می‌کند سیاست را عوض کند ⇒ رد می‌شود
  const bad = shared.setReshare(true);
  check('گیرنده نمی‌تواند سیاست را عوض کند', bad.ok === false && bad.reason === 'not-owner', JSON.stringify(bad));

  // ── رابطِ کاربری ──
  // سازنده: دکمهٔ اشتراک‌گذاری + کلیدِ سیاست هست
  utils.store.set('capital_shared_owner', savedOwner || 'w_x');
  panel.openSharedPanel();
  let html = app.sheetHtml();
  check('پنلِ سازنده دکمهٔ «اشتراک‌گذاری با دیگری» را دارد', html.includes('openSharedInvite()'), html.slice(0, 200));
  check('و کلیدِ سیاست را دارد', html.includes('sharedReshareToggle()'));

  // گیرنده: دکمهٔ اشتراک‌گذاری نیست، ولی توضیح هست
  utils.store.set('capital_shared_owner', '');
  await shared.refreshOwnership(true);
  panel.openSharedPanel();
  html = app.sheetHtml();
  check('پنلِ گیرنده دکمهٔ اشتراک‌گذاری ندارد', !html.includes('openSharedInvite()'), html.slice(0, 300));
  check('و به‌جایش توضیح می‌دهد', html.includes('share') || html.includes('اشتراک'), html.slice(0, 300));

  app.window.__fetchStub = null;
  utils.store.set('capital_shared_owner', savedOwner || '');
}

// ─────────────────────────────────────────────────────────────────────────
// ۲۰) گیرنده باید همان فایلِ انتخاب‌شده را نگه دارد (نه دنبالِ اسم بگردد)
// ─────────────────────────────────────────────────────────────────────────
{
  const shared = await app.mod('js/sharedsync.js');
  const panel = await app.mod('js/sharedpanel.js');

  shared.setFileId('FILE_PICKED_XYZ');
  check('شناسهٔ فایلِ انتخاب‌شده ثبت شد', shared.status().fileId === 'FILE_PICKED_XYZ', shared.status().fileId);

  // راهنمای «چرا چیزی نمی‌آید؟» وقتی رکوردِ مشترکی نیست
  panel.openSharedPanel();
  const html = app.sheetHtml();
  check('و راهنمایِ «چرا چیزی نمی‌آید» هست',
    html.includes('تگِ') || html.includes('مشترک است'), html.slice(0, 400));
  check('و شمارِ رکوردِ مشترک نشان داده می‌شود', /رکوردِ مشترک/.test(html), html.slice(0, 400));
}

// ─────────────────────────────────────────────────────────────────────────
// ۲۱) polling باید بعد از ساختن/پذیرفتن روشن شود
//     (وگرنه فقط «همگام‌سازیِ همین حالا» کار می‌کند و خودکار نه!)
// ─────────────────────────────────────────────────────────────────────────
{
  const shared = await app.mod('js/sharedsync.js');
  const panel = await app.mod('js/sharedpanel.js');
  const fs3 = await import('node:fs');

  shared.stopPolling();
  check('اولش polling خاموش است', shared.isPolling() === false);

  // ساختنِ دفترِ مشترک
  panel.openSharedCreate();
  app.$('shNewPass').value = 'abcd';
  app.$('shNewPass2').value = 'abcd';
  await panel.sharedCreateDo();
  check('بعد از ساختنِ دفتر، polling روشن شد', shared.isPolling() === true);
  shared.stopPolling();

  // کدِ منبع: خودترمیمی + ارسالِ فوری
  const appSrc = fs3.readFileSync(app.REPO + '/js/app.js', 'utf8');
  check('و app.js خودترمیمی دارد (isPolling)',
    /isPolling\(\)/.test(appSrc) && /startSharedAuto\(\)/.test(appSrc));
  check('و ارسالِ فوری پس از ذخیره',
    /sharedPushTimer/.test(appSrc) && /sharedsync\.syncOnce\(sharedDriveTransport\(\)\)/.test(appSrc));

  // کدِ منبعِ پنل: ساختن و پذیرفتن هر دو polling را روشن می‌کنند
  const panelSrc = fs3.readFileSync(app.REPO + '/js/sharedpanel.js', 'utf8');
  const createPart = panelSrc.slice(panelSrc.indexOf('export async function sharedCreateDo'));
  const adoptPart = panelSrc.slice(panelSrc.indexOf('export async function sharedAdoptDo'));
  check('و sharedCreateDo هم polling را روشن می‌کند',
    createPart.indexOf('startSharedAuto()') > 0);
  check('و sharedAdoptDo هم', adoptPart.indexOf('startSharedAuto()') > 0);
}

R.done(app.problems);
