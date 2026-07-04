# The Diwaniya — Feature Catalog

Roles: 👤 = any member · 👑 = **القايد** (admin) · 🔌 = capability-gated Web API (graceful fallback).
Single closed group of ~10 friends. Arabic (ar-BH, Bahraini dialect), RTL, mobile-only PWA.

---

## 0. Access & shell

- **Auth — email OTP only.** Enter email → 6-digit code sent to email (via Resend) → verify → in.
  **Self-registration is OFF.** Only emails the القايد has invited can log in.
- **Install-PWA gate (enforced).** After login, if the app is **not** running standalone, the user
  is shown an **Install** screen and cannot proceed until installed (iOS: Share → Add to Home
  Screen instructions; Android/Chrome: `beforeinstallprompt`). 🔌
- **Bottom tab bar:** البيت · الدفعات · **+ FAB** · المزيد · الملف. Center FAB opens the Create sheet.
- **Light / dark theme** ("مجلس الليل"), toggled in Profile, persisted.
- **Dev floating menu** (dev builds only) — see §11.
- **Loading UX:** every screen streams behind **Suspense** with **Boneyard** skeletons; data via
  Solid `createResource`. No blank/janky loads.

---

## 1. Home (البيت) 👤

Animated wordmark + greeting · notifications bell (unread dot) · **fund pot card** (collected/target,
days left, % bar, "٧ من ١٠ دفعوا") · 4 quick actions (ادفع/صوّت/اطلب/مناسبة) · **الكبار هالشهر**
(the drawn major members + surcharge) · next event · recent spending.

## 2. Payments (الدفعات والتقسيم) 👤 / 👑

- **Your dues hero** → **ادفع الحين** opens the **Pay sheet**.
- **Pay sheet:** shows the القايد-configured **Benefit details** — collector name, IBAN, phone —
  so the member pays externally (BenefitPay/transfer), then taps **"دفعت"** to mark a _claim_.
- **Split breakdown:** base split + major surcharge × N = expected fund total (all admin-configurable).
- **Member status list:** دفع✓ / باقي per member, with ·كبير and ·أنت tags.
- 👑 **القايد confirms payments** (marks each member paid/unpaid for the month); a member's "دفعت"
  is a pending claim until confirmed. Money state is admin-authoritative.

## 3. Spending (المصروفات) 👤

- Segmented **صرف (actual) / مخطط (planned)** toggle.
- Month total vs budget + 6-month bar chart · category cards · transactions list (title, payer,
  date, amount, category).
- **Log spending flow** (Create sheet → سجّل مصروف): title, amount, category, date, optional note → record.
- **Planned spending:** items promoted from approved **Requests**; each can be **marked purchased**,
  which converts it into an actual spending entry.

## 4. Events (المناسبات) 👤

Next-event hero (date/time, attendee avatars, **أنا جاي✓ / معتذر** RSVP) · upcoming list.
**Create event** (Create sheet): title, date/time, place (can attach Diwaniya location), notes.

## 5. Votes (التصاويت) 👤

Formal majority decisions. **Options** vote (icon+label+% bars, shows صوتك) or **yes/no** (إيه✓/لا).
Deadline + status (مفتوح · باقي يومين); closed votes show winner. Majority threshold admin-configurable.
**Create vote** via Create sheet.

## 6. Requests (الطلبات) 👤

Propose a purchase (title, reason, est. cost) → members **approve (▲)** → at threshold it's
**موافَق✓** and promoted to **planned spending**. Approval threshold admin-configurable.

## 7. Instant Vote (تصويت سريع) 👤 ⭐ new

Quick "wch place do we eat from?" poll — distinct from formal Votes.

- Options pulled from the **Food directory** (or ad-hoc) · short/no deadline.
- **Random pick** mode: spin/select a place at random for the group.
- Result feeds an order decision (and can be attached to an Event/spending).

## 8. Food directory (دليل المطاعم) 👤 ⭐ new

The places nearby we order from. Each place: name, category (مشاوي/كرك/برجر…), area, **phone**,
WhatsApp, maps link, notes. 👑 القايد curates entries; everyone browses & one-taps to call/WhatsApp.
Feeds Instant Vote options.

## 9. More (المزيد) hub 👤

- **الفلوس:** المصروفات · الإنفاق المخطط · الميزانية (Budget) · دوران الكبار (Rotation)
- **الديوانية:** المناسبات · الطلبات · التصاويت · **تصويت سريع** · **دليل المطاعم** · الأعضاء (١٠)
- **أخرى:** التذكيرات · الموقع (location share sheet)
- 👑 **القايد (Admin) section** — see §10.

## 10. القايد — Admin section 👑 ⭐ new

Visible only to admins (JWT `app_metadata.is_admin`):

- **Invite members** (email) — self-reg is off; القايد invites; revoke/remove members.
- **Rotation settings** — major **count** (e.g. 3), **surcharge amount** (+30), and run/redo the
  monthly **draw** (random among employed members).
- **Split & fund settings** — base split (60), member count, fund target, vote majority, approval threshold.
- **Benefit / collection details** — collector name, IBAN, phone (shown in the Pay sheet).
- **Diwaniya details** — name, **location** (name/address/lat-lng), employment flags per member.
- **Mark payments** paid/unpaid for the month; confirm claims.

## 11. Dev floating menu (dev only) ⭐ new

Next.js-style floating dev panel, **tree-shaken out of production**. Toggles for testing:

- Jump to any route/screen; open any sheet (Create, Location, Pay, Install).
- Simulate **role** (member ↔ القايد), **payment state** (has due / paid / pending claim),
  **install state** (standalone on/off), **push permission**, theme.
- Toggle **feature flags** and seed/mock states.

## 12. Notifications & reminders (التذكيرات) 👤 🔌

Grouped اليوم/قبل, unread dots, "علّم الكل مقروء". Types: payment due, vote closing, event tomorrow,
request approved, rotation drawn.

- **Web Push** (🔌, installed-only on iOS) — dispatched server-side via the `send-push` Edge Function.
- **Badging API** (🔌) — unread count on the app icon; cleared on read.

## 13. Profile (الملف) 👤

Avatar + name + "موظف · من ربع التأسيس" + كبير-this-month badge · 3 stat cards · settings
(edit profile, dark mode toggle, notification/push settings, members, help) · logout · version.

---

## Permissions summary

| Action                                                      | 👤 Member | 👑 القايد |
| ----------------------------------------------------------- | --------- | --------- |
| View everything in the group                                | ✓         | ✓         |
| Create request / vote / event / instant-vote / log spending | ✓         | ✓         |
| Approve requests, cast ballots, RSVP, mark "دفعت" (claim)   | ✓         | ✓         |
| Confirm payments paid/unpaid                                | —         | ✓         |
| Run rotation draw, set rotation/split/fund settings         | —         | ✓         |
| Invite/remove members                                       | —         | ✓         |
| Edit Diwaniya details, Benefit info, Food directory         | —         | ✓         |
