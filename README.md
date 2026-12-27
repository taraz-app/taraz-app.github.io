# Taraz (تراز) — Personal Finance PWA

[فارسی](./README.fa.md) · Live: <https://taraz-app.github.io/>

Taraz is an offline‑first personal budgeting app built as a static Progressive Web App. No backend, no accounts, no tracking: your data lives on your device (optionally end‑to‑end encrypted) and can be synced through your own Google Drive.

It is designed around the **envelope (“pocket”) method** — every month’s budget is split into a few pockets and the app tells you, at a glance, whether you are still on plan.

---

## Features

### Budget & pockets
- Monthly budget with carry‑over of the previous month’s remainder.
- Five spending pockets with target shares: **Essentials 60%**, **Investing 20%**, **Fun 15%**, **Giving 5%**, plus **Waste** (target 0% — for honesty with yourself).
- A separate **Loans / Lending** pocket that sits *outside* income and spending, so lending money or getting repaid never distorts your monthly picture.
- Home screen “spendable” card: what is left this month and how much per day until month end.
- Quick‑start checklist for new users (create account → set budget → first expense).

### Transactions
- Quick numeric keypad for entering an expense in two taps; amount is grouped with commas and read back in words (“1.5 million toman”).
- Full form: expense / income, pocket, account, date, **time**, note.
- **A time on every transaction**: transfers between accounts (withdrawal, deposit and fee together), installment and down‑payment payments, the loan disbursement, refunds, cancelling an installment purchase, debt payments and receipts, quick keypad entry, and the rows of the photo/SMS review screen. Leaving the time empty stamps the moment of saving; a time read from a bank SMS can be corrected in the review screen. Rows within a day are ordered by time, and the time (in Persian digits) shows in the list, the account ledger, the pocket ledger, the plan details and the payment history.
- **Invoices**: one transaction with many line items (name, quantity, unit, unit price), each item assignable to its own pocket; the app checks that lines add up to the total.
- **Transfers** between accounts, including cross‑currency transfers with a per‑transfer rate.
- **Purchase refunds**: item never arrived, or the order was cancelled? Tap “Money came back” on that transaction and enter the amount, the account and the date. The purchase stays where it is (badged “Refunded”) and a refund row appears on the day the money landed; spending and the pocket drop by **exactly the refunded amount**, a refund never counts as income, and “Cancel this refund” puts everything back. Partial refunds work too (e.g. half the amount), and on an invoice the amount is spread across the line items proportionally.
- **Multi-item installment purchases**: a purchase can have several items, each with its own cash price and pocket. Every installment and the down payment (and the markup) are shared between the pockets in proportion to the item prices, and each installment record is a real **invoice**, so reports, pockets and the monthly pocket ledger stay exact. In the transaction form, “Installment purchase” carries the current expense (single item or invoice) into the plan without deducting the full amount from the account at once. In the plan details, “Items” lets you review/edit them, and “One item” on a paid installment refunds just that item (only that item’s spending and pocket are reduced). Lowering an item’s price reduces its share of the remaining installments. Older plans without items keep working exactly as before.
- **Cancelling an installment purchase**: changed your mind, or returned the goods? Tap “Cancel” in the plan details and enter the amount, the account and the date. One refund record is saved per paid installment on its own day (the amount is shared proportionally, so each month’s spending is corrected exactly) and the remaining installments are called off: they leave the installment balance, the due list, the reminders and the month‑by‑month plan. The installments you already paid stay in the history, “Restore plan” puts everything back, and each row also has its own “Refund” button for a partial return.
- Swipe a row to delete or edit, long‑press to repeat; “what if you hadn’t spent this?” reflection note for Waste items.
- **Photo import** (optional, uses your own Google Gemini API key): photograph a handwritten list or a receipt and get transactions/invoice lines pre‑filled for review. Requests go to Google directly first and fall back to the app’s bridge; both routes are tried on every attempt, and the error message says which one refused and why. Settings → “Read receipts from photos” → “Test connection” reports the state of both routes.
- **Bank SMS import**: paste several bank SMS messages (or pull them from the clipboard) and each one becomes an editable row in the same review screen the photo flow uses. Structured Iranian bank SMS (Melli, Tejarat, Mellat, Sepah, Pasargad, Saman, Saderat, Parsian, Refah, Keshavarzi, Shahr, Ayandeh, Post Bank, Resalat, Day, Maskan and BluBank — `برداشت:`/`حساب:`/`سپرده:`/`مانده:`/`نوع عملیات:` lines, `+`/`-`/`−` amount signs, `0810-21:55` stamps) are read by the built‑in parser: exact, instant, offline. Free‑form text goes to the AI with a Gemini key, and falls back to the local parser if the call fails.
- **Bank card scan to create an account**: tap “Bank card” in the scan sheet, then photograph the card (read on-device and offline where the phone supports it, otherwise with your Gemini key) or type the 16-digit number. The bank name, the “bank card” type and the last four digits are filled in automatically, and an invalid number gets a warning. The full number is never stored.
- Per‑account ledger with running balance; per‑pocket ledger per month.

### Report
- Monthly verdict (“on plan”, “slightly off plan”, “X went over its share”) computed from how far actual spending drifts from the pocket targets.
- Bullet chart per pocket: light bar = share of budget, dark bar = actual, red segment past the target line.
- Installments paid this month and loan flows are shown separately.
- **Family card**: per member — their own spending, how much of it came from their own pocket, how much the others paid for them, and how much they paid for the others. The budget is personal only: the “family budget” and the “family packet” are gone. Weights only decide who splits shared spending. Income is reported on its own and never feeds the pocket ceilings.
- **Everyone has only their own pockets**: on each device the pocket card belongs to that device’s “me”; another member’s pockets are never shown there.
- **Packets are personal**: every member has their own four packets (needs, charity, investing, fun) — there is no separate “family packet”. Each packet splits the shared money three ways: **from my own pocket**, **from someone else’s pocket** (they paid for me) and **for the others** (I paid for them — the hidden cost). The bar chart shows those three parts side by side, with the ceiling as a marker.
- **What a packet is charged**: a packet’s number is what was deducted from it — your own consumption **plus** the share of the others that you paid for. So spending 10 for your spouse still comes out of your own packet and eats into your ceiling, while the part somebody else paid for you is shown as theirs, not yours.
- **The payer comes from the account, the consumers come from the weights**: money leaves the pocket of the owner of the account you picked — it is never asked. Who consumed the expense is not asked either: in a shared expense the **member weights** decide who consumed how much (weight 0 = didn’t consume at all). So “I paid for my spouse” lands in *her* packet as a real entry and in *mine* as money that left my pocket — never as a neutral transfer.
- **Family totals**: *goods* (every record once, full amount) next to *value* (goods plus the shares the others consumed) and *added value*. One toman split between two people is goods once and value twice — that gap is the point of the report, not a bug.

### Family & shared spending
- **Members** with a weight each (default 1): the weight decides how a shared expense is split between people, and can be changed at any time without rewriting history (a stored share never changes). The weight is a *relative* number, not a percentage — 2 means twice as much as 1, and the form shows the resulting percentage live as you type.
- **Two ways to split, per person**: in the split sheet each member is either **weighted** (their share follows the weights) or **fixed** (a set amount). The fixed amounts come off the total first; whatever is left is split by weight among the members who have no fixed amount, and the rounding lands on the last share so the shares always add up to exactly the total. If the fixed amounts add up to more than the total, the sheet says so and the shares are scaled down.
- **Every record keeps its own split**: the split of a shared expense is a snapshot taken when it is saved. Changing a member’s weight later only changes the default for *new* expenses and plans — it never rewrites what an old record was worth. (Older shared records that had no split at all get that snapshot once, automatically.)
- **You are one of the members**: the app asks which member owns this device (“this is me”). Nobody is auto-selected, so adding your spouse first can’t accidentally make them you. Personal spending and the personal budget belong to that member only — for the others you see just their share of the shared spending, since the rest lives in their own private file.
- **The shared tag is independent of the account**: a shared expense can sit on the payer’s personal account, on a truly shared account, or on **no account at all** — but “no account” is only offered when there is no active shared account. In that case you are asked who paid and **that person gets notified** that the transaction isn’t linked to an account yet. It is labelled “without an account” and can later be linked to any account; linking only fixes the money side — the split, the payer, the pocket and the percentages stay exactly as they were.
- **The payer is not necessarily the consumer**: who paid (from the account) is recorded separately from who shares the cost (the weights).
- **Installments can be shared too**: the installment-plan form has a “these installments are shared” switch. Turning it on tags every installment of that plan (and its down payment) exactly like any other shared expense. The split lives **on the plan**, so every installment of that plan — even the ones already paid — uses the same split, and changing it changes them all. The same weighted-or-fixed choice is available here, and the live preview is based on one installment. **The loan principal is income and is never shared** — only the installments and the down payment are shared spending.
- **Accounts can be shared with the family** (any number of them at once). Showing the *balance* to the others is a separate, independent choice of the account owner. Before anything changes, a preview spells out what happens to the account, the history, the access, the balance and the reports — and no historical share is ever deleted.
- **A shared view of the history**: filter transactions by “shared (family)” or “personal (mine)”.
- Records from before the family feature existed stay personal and behave exactly as before.

### Shared book (multi-device)
- **"Shared part only"**: only accounts with `scope==='shared'`, shared transactions, shared plans and members sync between devices. Personal notes and each person's private data **never** enter the shared file (field whitelist in `js/sharedmodel.js`).
- **Serverless**: the shared file (`capital-shared-v1.json`) stays in the Drive of whoever created it; every polling cycle reads and writes it. Encryption: a random data key wrapped with PBKDF2 from the "shared passphrase"; the passphrase itself is encrypted inside the envelope under that key so it can be shown to the other side again after unlocking.
- **Flow**: the first side creates the shared book and picks a shared passphrase ⇒ the file is shared with the other person's email ⇒ the passphrase is sent to them ⇒ they grant the file to the app once (Google Picker) and enter the passphrase.
- **`drive.file` caveat**: email permission alone is not enough — the recipient must grant the file to the app **once** with their own token (Google Picker). Enabling the Picker needs one Browser API key.
- **Who may re-share**: only the creator may decide whether the other person can share the book with a third party. The setting lives inside the encrypted shared file, so it travels with the book, and only the creator's device can change it. "Creator" is not self-declared — the app asks Google who owns the Drive file (`files.get(fields=owners)`), which the recipient cannot forge. Default: re-sharing is **off**. Note the limit: the recipient holds the file *and* the shared passphrase, so this is a policy enforced by the app, not a cryptographic wall; Google offers no way to lock sharing on My Drive files (only Shared Drives with `writersCanShare=false` do that). The creator always sees the full access list under **Manage access** and can revoke anyone at any time.
- **What reaches the other device**: only transactions tagged “this expense is shared” (`tx.shared`), shared accounts (`scope==='shared'`), shared installment plans and members. Tagging an expense as shared requires family members to exist (the split needs them), so a shared book with no family members stays empty — the panel now says so explicitly.
- **Automatic sync**: polling starts the moment a shared book is created or adopted (it used to start only at app boot, so a book created during the session never synced on its own — only the manual “Sync now” button worked). A local save also pushes immediately (debounced 2.5 s) instead of waiting for the next 45 s poll, and a self-healing check restarts polling if it ever stops.
- **Which file is synced**: the recipient's app remembers the exact file id it picked with the Picker. Earlier it searched Drive by name on every cycle, which could land on a different file (or none) and fork the book into two copies that never meet. A non-owner also never creates a new shared file now — it reports “shared file not found” instead.
- **Managing access**: the creator can open **Manage access** in the shared panel to see everyone the file is shared with and remove a person's access (`permissions.list` → `permissions.delete`). Only the file's owner can do this — the Drive API gives a non-owner no way to revoke their own access (`permissions.list` returns 403 for them). A participant who wants out therefore uses **Leave the shared book on this device**, which removes the local copy and stops syncing; for a complete removal the owner deletes the permission, or the recipient removes the file in Drive.
- **Account mismatch ⇒ 403**: the Picker and the Drive API both run with the app's OAuth token, but the Picker page itself runs under the *browser's* Google session. If Chrome is signed in as account A while the app is signed in as account B, picking the shared file fails with `403 — That's an error…`. The adopt panel now shows the app's Google account and offers a **Switch account** button (which sends `pick=1`, so Google shows the account chooser). Fix = sign Chrome in as the same account, or switch the app's account to the one the file was shared with.

#### Picker setup (one-time, by the project owner)
1. Open the `802769209005` project in the [Google Cloud Console](https://console.cloud.google.com/).
2. Enable the **Google Picker API** — direct link:
   `https://console.cloud.google.com/apis/library/picker.googleapis.com?project=802769209005`
   (in the API library, search for "Picker", not "Drive"; in the new console it sits under **Google Workspace**.)
3. **APIs & Services → Credentials → Create credentials → API key**:
   - Application restrictions: **Browser**
   - HTTP referrers: `https://taraz-app.github.io/*` **and `https://docs.google.com/*`**
     (the second one is essential: the Picker renders in an iframe on docs.google.com, and without it you get "API developer key is invalid")
   - API restrictions: **Google Picker API** + **Google Drive API**
4. Put the key in `GOOGLE_PICKER_API_KEY` in `js/sync.js`.
5. Bump the version in `js/utils.js`, `index.html` (`?v=`), both READMEs and `sw.js` (`CACHE`), then deploy.

### Assets
- **Accounts**: bank cards, cash, crypto, online wallets, grouped by institution; multi‑currency with per‑currency rates; opening balance; last‑4 digits. Each account is personal or shared with the family.
- **Picking an account in every form**: a mosaic of all accounts at the same tile size as before (bank logo + name + balance) that you swipe left and right to browse and tap to choose; the selected account sits first and the rest follow by how often you use them. The “All accounts” tile opens the full sheet with search (name/bank/last‑4) and grouping by institution. In an account‑to‑account transfer the source account does not appear in the destination list (and vice versa), and if a change would make the two sides the same, the other side moves to a different account automatically.
- **Investments**: gold, property, car, crypto or anything with a quantity, buy price and current price; profit/loss overall and per asset.
- **Debts & loans**: money you lent or borrowed, with due dates, partial payments (each payment is its own transaction), settlement to any account, reminders for upcoming/overdue items. Each item keeps its own currency (a dollar loan needs no account at all); picking an account suggests that account’s unit, a unit you chose by hand stays, and the account is posted with the day’s rate.
- **Installment plans**: bank loans (equal installments or monthly principal + periodic interest) and installment purchases (down payment + n × instalment vs. cash price). Editable schedule per row (amount, date, interest, penalty), one‑tap “paid” that creates the real transaction, overdue tracking, interest reporting, optional disbursement of the loan principal into an account.
- Net worth (cash + investments) and obligations (open debts + unpaid installments) overview.

### Currency
- Any base currency (default: Iranian toman); ~25 built‑in currencies plus custom ones.
- Short‑form numbers on summary cards (2.4 million / 850K) with correct roll‑up; full numbers inside transactions.
- Base currency can be changed later; budgets and rates are converted.

### Language & calendar
- **Persian (RTL) and English (LTR)**; picked automatically from the device language or set manually in Settings.
- Persian or Latin numerals, localized units (million/thousand), logical‑property CSS so the whole layout mirrors correctly.
- **Solar Hijri (Jalali) or Gregorian** calendar display; budget months always follow the Jalali month boundaries, and in Gregorian mode the month is shown as a date range.

### Security & privacy
- Optional **end‑to‑end encryption** (AES‑256‑GCM, PBKDF2‑derived keys). The data key is wrapped by your password and by a **12‑word recovery phrase**; without one of them nobody — including Google — can read the file.
- **Biometric unlock** (WebAuthn platform authenticator: fingerprint / Face ID) as a convenience on top of the password.
- Password change and device‑merge flows when several devices use different passwords.
- “Hide amounts” toggle for using the app in public.
- **Backup**: export all data as JSON and restore it later (Settings → Backup).
- [Privacy Policy](./privacy.html) · [Terms of Service](./terms.html) (also linked from Settings → About).

### Sync & offline
- Installable PWA with a service worker; works fully offline.
- Optional **Google Drive sync** (`appDataFolder`, file `capital-app-data.json`): last‑writer‑wins by `updatedAt`, encrypted at rest when encryption is on.
- Native reminders (Notifications API) for debts and installments due soon.

### Appearance
- Five themes: Light (default), Night, Ocean, Forest, Sunset.
- Compact, thumb‑friendly layout; the same list component is used for accounts, debts and installments.

---

## Running locally

Everything is static. ES modules do not load over `file://`, so serve the folder:

```bash
python3 -m http.server 8080
# open http://localhost:8080
```



## Project layout

| Path | Role |
| --- | --- |
| `index.html`, `css/app.css` | Shell and styles |
| `js/boot.js` → `js/app.js` | Loads language, then starts the app (tabs, FAB, shell) |
| `js/i18n.js`, `i18n/*.js` | Translation layer; `fa` / `en` dictionaries |
| `js/state.js` | Data model, calculations, currencies |
| `js/render.js` | Home, transactions, report, assets views |
| `js/forms.js` | Transaction / invoice / transfer / account / asset / budget forms |
| `js/debts.js`, `js/installments.js` | Debts and installment plans |
| `js/prefs.js` | Settings, security wizard, themes, rates |
| `js/crypto.js`, `js/securestore.js` | Encryption and key management |
| `js/sync.js` | Google sign‑in and Drive sync |
| `js/scan.js` | Photo import via Gemini |
| `js/sms.js` | Bank SMS parser: prose and `key: value` formats (text input) |
| `js/jalali.js` | Jalali ↔ Gregorian conversion and formatting |
| `js/utils.js` | Formatting, money inputs, storage helpers |
| `sw.js`, `manifest.webmanifest` | Offline cache and install metadata |

## Data model (short)

- `transactions[]` — `{id,type:'out'|'in'|'transferOut'|'transferIn',cat,amount,accountId,dateISO,note,lines?,debtId?,planId?, shared?, split?:[{id,w,fixed?}], payerId?}`
- `accounts[]` — `{…, scope:'private'|'shared', showBalance?}`
- `members[]` — `{id,name,weight}`
- `investments[]`, `budgets{ 'yyyy/mm': {amount} }`, `rates{ cur: rate }`
- `debts[]` — `{…, currency, payments:[{id,amount,dateISO,accountId,txId}]}`
- `installments[]` — `{kind:'loan'|'purchase', mode, shared?, split?:[{id,w,fixed?}], rows:[{dueISO,amount,interest,penalty,paidISO,txId}]}`

All amounts are stored in the account’s own currency; the base currency is used only for totals.
`split[].w` is the member’s weight, `split[].fixed` is their **fixed share in base-currency units** (`null` = weighted). A transaction keeps its own split; the installments of a plan read the plan’s split.

## Version

Current: `2.68.0` (root) / `2.68.0-test` (test build). The version string is in `js/utils.js` (`APP_VERSION`) and shown in Settings → About.

## License

Personal project; all rights reserved unless stated otherwise.
