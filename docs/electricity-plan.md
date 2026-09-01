# Electricity plan — كهرباء الديوانية

Status: **planned, nothing written.** This is the design agreed before any code — schema,
triggers, RLS, the image work it forces, and the build order.

The diwaniya pays an electricity bill. Today it exists nowhere in the app: somebody reads the
meter, works out the bill in their head, and either logs a صرف row for it or forgets to. This
gives that a home — a monthly meter reading with the bill computed from it, photos of the meter
as the receipt, and the money landing in الصرف so the books stay true.

---

## 1. What the group decided

Three questions were settled before any of this was written down, because each one changes the
schema rather than just the screen:

| Question                       | Answer                                                           |
| ------------------------------ | ---------------------------------------------------------------- |
| What gets typed in each month? | The **meter reading**. Usage is derived from the previous month. |
| Does the bill reach الصرف?     | **Yes** — saving a reading writes a `spending` row.              |
| Who may record one?            | **القايد only.** Every member reads.                             |

### Why the meter reading and not the usage

Typing the usage directly is one fewer field and one less table relationship. It was rejected
because of the photo: a picture of the meter shows `٤٥٬٢٣٠`, and if the app only ever stores
`٣٨٠ kWh` then the photo is evidence of nothing — there is no number in the app to check it
against. Storing the reading makes the photo verifiable by anybody, later, without trusting
whoever did the subtraction.

It is also self-correcting. A skipped month is not lost data: the next reading still contains it,
and the usage simply spans two months. A typo shows up as an impossible jump rather than
disappearing into a plausible-looking usage figure.

```
Sep   meter 45,230  ─┐
                     ├─▶  usage 380 kWh  ×  rate 0.029  =  11.020 د.ب
Aug   meter 44,850  ─┘
```

### Why it writes to الصرف

This is real money leaving the fund. A tracker that does not touch the books means the books are
wrong by exactly the electricity bill every month, and the ميزانية screen quietly under-reports.
The alternative — a «ضيفه للصرف» button — was rejected as easy to forget and easy to
double-tap.

### Why القايد only

`spending` was locked to admin in `20260620212415_restrict_spending_to_admin`. This produces a
`spending` row, so letting any member write one would route around that decision through a side
door. Contrast `food_places`, which was just opened to everybody — that one costs nothing if a
member gets it wrong.

---

## 2. Schema

### `public.electricity_readings`

One row per month, keyed the way `fund_months` is keyed — a `date` pinned to the first of the
month, not a `YYYY-MM` string.

| column                      | type            | notes                                      |
| --------------------------- | --------------- | ------------------------------------------ |
| `id`                        | `uuid` pk       |                                            |
| `month`                     | `date` unique   | first of month; the natural key            |
| `meter_reading`             | `numeric(12,3)` | the cumulative number on the meter, `>= 0` |
| `rate`                      | `numeric(10,5)` | BHD per kWh — five decimals, fils-level    |
| `usage_kwh`                 | `numeric(12,3)` | **derived**, trigger-written, nullable     |
| `amount`                    | `numeric(10,3)` | **derived**, `usage × rate`, nullable      |
| `spending_id`               | `uuid`          | FK → `spending(id)` `on delete set null`   |
| `note`                      | `text`          |                                            |
| `created_by`                | `uuid`          | `default auth.uid()`, FK → `profiles(id)`  |
| `created_at` / `updated_at` | `timestamptz`   |                                            |

`meter_reading` and `rate` are the only inputs. `usage_kwh` and `amount` are server-computed and
must be **excluded from the column-level INSERT/UPDATE grant**, exactly as `requests.status` and
`requests.threshold` are — otherwise a client can write a bill that does not follow from the
meter, and the whole point of deriving it is gone.

`rate` is stored per row rather than in `diwaniya` config because it changes, and a past month's
bill must keep the rate it was actually billed at. A rate correction should change one month, not
rewrite history.

### `public.electricity_photos`

Separate table, not an array column — «I can take multiple pics a month» is a 1:N, and the
photos need their own ownership and lifecycle.

| column        | type          | notes                                               |
| ------------- | ------------- | --------------------------------------------------- |
| `id`          | `uuid` pk     |                                                     |
| `reading_id`  | `uuid`        | FK → `electricity_readings(id)` `on delete cascade` |
| `object_path` | `text`        | storage object key                                  |
| `url`         | `text`        | the long-lived signed url, **minted once**          |
| `created_by`  | `uuid`        | `default auth.uid()`                                |
| `created_at`  | `timestamptz` |                                                     |

The mint-once rule is not optional and is explained at length in `src/lib/storage/avatars.ts`:
Supabase's CDN caches a signed url keyed by the full url including its token, so minting per
render misses the cache every single time. Same rule here.

### Bucket `meters`

Private, 2 MiB, `image/jpeg,image/png,image/webp`, keys `<uid>/<random>.webp`. Storage RLS
mirrors `avatars`: any member may SELECT, writes are folder-scoped to the uploader. Defined in
**both** a migration and `config.toml`, like `avatars`, so local and prod agree regardless of
deploy order.

Note the split: the storage policy is folder-scoped (anyone could technically write into their
own folder), but `electricity_photos` INSERT is القايد-only. The table is the gate; an orphan
object in the bucket references nothing and is invisible.

---

## 3. The three cases that decide the design

These are the reason the trigger is not a one-liner.

### 3.1 The first reading has no predecessor

There is nothing to subtract from, so there is no usage and no bill. The row is a **baseline**:
`usage_kwh` and `amount` stay NULL and **no `spending` row is written**.

The UI has to say this out loud — «أول قراءة، من الشهر الياي نحسب» — because a baseline rendered
as `٠٫٠٠٠ د.ب` reads as a month where electricity was free.

### 3.2 Editing an earlier month changes the next month's usage

Usage is a difference, so any write ripples forward exactly one row. The trigger recomputes **the
touched month and the month after it** — a bounded two-row cascade, not a full-table recompute,
and not a stale number left sitting there.

The same applies to DELETE: removing a month makes the following month's usage span the gap, so
it recomputes too.

### 3.3 Meter rollover / a lower reading

A reading below its predecessor yields negative usage and therefore a negative bill. That is
either a typo or a meter that rolled over, and the app cannot tell which. It is **rejected** with
a clear Arabic message rather than stored — a negative صرف row would corrupt the fund totals, and
silently clamping to zero would hide a real data-entry mistake.

If a genuine rollover ever happens it can be handled by editing the baseline; it is rare enough
not to earn a schema column until it actually occurs.

---

## 4. Trigger work

| Trigger                       | When                                                | Does                                                                             |
| ----------------------------- | --------------------------------------------------- | -------------------------------------------------------------------------------- |
| `electricity_compute`         | `BEFORE INSERT OR UPDATE` on `electricity_readings` | derives `usage_kwh` / `amount` from the preceding row; raises on a lower reading |
| `electricity_sync_spending`   | `AFTER INSERT OR UPDATE`                            | upserts the `spending` row, stores `spending_id`                                 |
| `electricity_recompute_next`  | `AFTER INSERT OR UPDATE OR DELETE`                  | recomputes the following month (§3.2)                                            |
| `electricity_delete_spending` | `AFTER DELETE`                                      | deletes the linked `spending` row                                                |

All `security definer` with `set search_path = ''`, `revoke execute` from `public`/`anon`/
`authenticated`, per the pattern every other trigger in this repo follows.

The spending row is an **upsert keyed on `spending_id`**, never a blind insert — editing a
reading twice must not leave two صرف rows for one month.

`spending` is admin-only by RLS; the trigger is `security definer` so it writes regardless, which
is correct — the gate is on who may write the _reading_.

### The `electricity` spending category

`spending.category` is free text in the DB with a client-side enum for input, and the display
schema already tolerates unknown categories, so nothing breaks server-side. The client needs:

- `electricity` added to `SPENDING_CATEGORIES` in `src/features/spending/schema.ts`
- label `كهرباء`
- an icon — lucide `zap`

Category icons live in the design system's `iconography.map`, so **that is a
`design/design-system.json` edit first**, code second, per the governance rule.

---

## 5. The refactor this forces

Compression, WebP conversion and the signed-upload dance currently live _inside_
`src/lib/storage/avatars.ts`. A second image-upload path is the moment that stops being fine —
one adapter is a hypothetical seam, two is a real one.

Extract:

- **`src/lib/images/compress.ts`** — `compressToWebp(file)`, holding the pica pipeline, the
  `toCanvas`-not-`toBlob` workaround and the blob-type guard (all three are load-bearing; see the
  commit that introduced them).
- **`src/lib/storage/uploadImage.ts`** — bucket-agnostic validate → signed upload → mint-once
  url, parameterised by bucket and size/mime limits.

`avatars.ts` becomes a thin caller and keeps its own docstring about folder ownership. Meters uses
the same seam with a different bucket.

**This depends on the avatar compression PR landing first.** Doing it before that lands would
mean extracting a module and then immediately rewriting its contents.

---

## 6. UI

Route `/electricity`, its own lazy chunk, linked from `/more` under **الديوانية**.

**The screen.** Current month as the hero: the bill as a `statLarge` amount (Reem Kufi,
Arabic-Indic, three decimals — via `lib/format`, never raw), with usage and rate beneath it as
`label` text. Then the history, newest first: month, usage, rate, amount, and photo thumbnails.
Suspense skeleton + ErrorBoundary with retry, per the house rules.

**Recording (القايد).** A bottom sheet — meter reading, rate **prefilled from last month** (it
rarely changes, and retyping it invites typos), an optional note, and photos. Two ways in, both
offered: camera capture (`capture="environment"`) and gallery multi-select.

**Photos.** Thumbnails in the month's row; tapping one opens the `PhotoViewer` — already a
design-system component from the member-photo work, so it comes for free.

**Voice.** Warm Bahraini per the design system: «قراءة الميتر»، «سجّل القراءة»، «أول قراءة، من
الشهر الياي نحسب»، «الرقم أقل من الشهر اللي طاف — تأكد من القراءة».

---

## 7. Build order

1. **Migration + RLS + triggers**, then `pnpm db:types`, then the Zod schemas 1:1 with the tables.
   No UI. Testable on its own with `supabase db reset` and a few inserts — including the three
   §3 cases.
2. **Extract the shared image pipeline** (§5). Blocked on the avatar compression PR.
3. **Screen + record sheet.**
4. **Photos + viewer wiring.**
5. **`/more` entry**, and the `electricity` category (design system first).

Each is a PR on its own; 1 is the only one that touches the database.

---

## 8. Deliberately not in scope

- **Tiered EWA rates.** Bahrain bills in bands; the group enters one flat rate per month, as
  asked. Tiering is a different feature and a different schema.
- **Water.** Same bill in real life, but a different meter and a different rate. If it is wanted,
  it is a `utility` column on the same table rather than a second copy of all of this — worth
  knowing before the table is written, not worth building now.
- **Splitting the bill per member.** It comes out of the fund, which everyone already pays into.
- **OCR of the meter photo.** Tempting and bad: a misread digit becomes a wrong bill with a
  photo that appears to confirm it.
