# خدمة ثانوي — خريطة المشروع (Project Map)

**App:** خدمة ثانوي — النسخة السحابية (Khedmet Thanawy — cloud edition)
**Repo:** `Abanoub13-7/khedmet-thanawy-cloud` (public, branch `main`)
**Live:** https://khedmet-thanawy-cloud.vercel.app
**Version at time of writing:** app `2.6.1`, service worker `v1-2.6.1-cloud`, commit `70ac79e`
**Verified:** the live site's `service-worker.js`, `index.html` and `cloud-config.js` are byte-identical to this commit (curl diff, 2026-12-18).
**Written:** 2026-12-18. Owner: engineering quality.

> Read this before touching any file. Update it in the same commit as any structural change.
> Anything marked **⚠ RISK** is a known way this app breaks. Anything marked **DRIFT** is a real thing that exists outside this repo.

---

## 0. How to use this document

1. Find the file you want to change in §3.
2. Read its row: what it depends on, who depends on it, and which section covers its subsystem.
3. Read §12 (risky coupling) for the traps around that file.
4. Read `docs/INVARIANTS.md` and state, in the change note, which invariants the change touches and how you kept them.
5. Run the quality gate (§15, proposed) before deploying.

---

## 1. What the app is

A single-page, static, offline-capable Arabic (RTL) PWA that a Coptic church's secondary-stage service (خدمة ثانوي) uses to run its weekly meeting:

- **Servants** (خدام) sign in with an email/password created by hand in Supabase, take attendance (buttons or QR scan of a printed card), see the meeting's segment distribution (التوزيعة), and follow up absent students on WhatsApp one by one.
- **The service admin** (أمين الخدمة) additionally manages students/servants, approves the distribution, finalizes and locks meetings, prints PDFs (meeting plans, reports, CR80 student cards), runs contests and online exams, and owns backups.
- **Students** open `student.html#t=<token>` from the QR on their card, with no login, and see only their own attendance, exam results and open exams.

**No backend code of its own.** Everything server-side is Postgres + PostgREST + Realtime + one Edge Function inside Supabase; the browser talks to it with `@supabase/supabase-js` (vendored as `supabase.min.js`) using a public anon key. Business rules live in PL/pgSQL functions (`kt_*`).

**No build step.** No `package.json`, no bundler, no transpiler, no test runner in the repo. The repo root *is* the deployable artifact; Vercel serves it statically (`.vercel/project.json` → project `prj_PCmWAD6WWZ9x0XFq8QM7kvCxo1SF`).

**No framework, no modules.** 59 classic `<script defer>` tags in one global namespace (`window`). Order of those tags is a dependency graph — see §4.

---

## 2. Numbers that matter

| Thing | Value | Where |
| --- | --- | --- |
| Files in repo (excl. `.git`) | 146 | — |
| `index.html` | 874 lines, 20 stylesheets, 59 scripts, last line `<!--kt-app-end-->` | `index.html:872` |
| Client data schema version | `DATA_VERSION = 7` | `app.js:5` |
| DB adapter "schema version" | `DB_VERSION = 3` (backup compat only) | `db.js:15` |
| Service worker cache version | `v1-2.6.1-cloud` | `service-worker.js:12` |
| Precache list | 86 entries, all present in repo | `service-worker.js:17-56` |
| Navigation network timeout | 4500 ms | `service-worker.js:16` |
| Boot watchdog (app.js) | 7000 ms | `app.js:444` |
| Boot watchdog (inline, index.html) | 12000 ms | `index.html:57` |
| Session check timeout | 9000 ms | `cloud-auth.js:122` |
| Profile (`kt_me`) timeout | 15000 ms | `cloud-auth.js:130` |
| Write chunk size to server | 1,500,000 bytes | `db.js:40` |
| Realtime echo mute after own write | 6000 ms | `db.js:41` |
| `kt_pull` cache window | 1500 ms | `db.js:101` |
| Card size (CR80) | 85.6 × 53.98 mm | `qr-attendance.js:115` |
| Card QR box | 92 pt incl. 2-module quiet zone | `qr-attendance.js:240` |
| PDF page (A4) | 595.28 × 841.89 pt | `pdf.js:8` |

---

## 3. File inventory

### 3.1 Entry points

| File | Role | Depends on | Depended on by |
| --- | --- | --- | --- |
| `index.html` | The whole servant app shell: inline recovery watchdog, login gate mount point, 10 `.view` sections, all dialogs, icon sprite, 59 script tags, `<!--kt-app-end-->` sentinel | every script below | service worker (shell doc) |
| `student.html` | Public student page shell (no SW registration, no login) | `supabase.min.js`, `cloud-config.js`, `student.js`, `student.css` | QR on the printed card |
| `manifest.webmanifest` | PWA manifest, `start_url: ./index.html` | — | browsers |
| `service-worker.js` | Precache + fetch routing + push handlers + cache-version constant | — | `ui.js` registers it |
| `cloud-config.js` | Supabase URL + anon key (the only environment config in the app) | — | `db.js`, `student.js` |

### 3.2 Boot and shell

| File | Role | Notes |
| --- | --- | --- |
| `main.js` | 4-line entry: `KTAttendance.wire()`, `KTSettings.wire()`, `bootApp()` | Runs after its dependencies; `motion.js` and `resume.js` load after it |
| `app.js` | Business core: constants (`GRADES`, `DATA_VERSION`), `uid()`, `migrate()`, `ensureWeekly()`, `go()` router, dashboard/students/reports render, `trySave()`, `bootApp()`, cross-tab refresh hook | The single largest source of shared globals |
| `ui.js` | Wraps `go`/`renderDashboard`/`renderReports` with page titles, charts, unsaved-change guard; registers the service worker (idle, 2 s) | Registers SW → **loads after `app.js`** |
| `shell.js` | Mobile "more" bottom sheet, nav state sync | UI only |
| `resume.js` | Restores view/tab/scroll/dialog after reload (24 h, ids only, no personal data) | sessionStorage |
| `offline-ui.js` | "No internet" badge, persistent-storage request, asks the SW whether the cache is complete | talks to SW via `postMessage` |
| `motion.js` | Number count-up on the dashboard; no-ops under `prefers-reduced-motion` | display only |
| `dialogs.js` | `askDialog()` / `askForm()` — every confirm in the app goes through one queue | replaces `window.confirm` |
| `pw-eye.js` | One password show/hide component used by the login gate, app lock and dialogs | display only |

### 3.3 Data layer

| File | Role | Notes |
| --- | --- | --- |
| `db.js` | **Supabase-backed drop-in replacement for IndexedDB.** Implements `DB.transaction/getAll/put/delete/index` over `kt_pull` + `kt_apply`; owns RPC wrappers, realtime subscription, local-only safety backup store | The most load-bearing file in the app |
| `data-service.js` | Working state (`KTData.state`), diffing against last-persisted snapshot, one atomic commit, **offline pending queue**, migration/first-run, full replace, diagnostics | Header comment still says "IndexedDB is the only permanent store" — **stale** |
| `save-state.js` | Small "waiting for network — N edits saved on this device" bar with a retry button | reads `KTData.pendingInfo()` |
| `backup-service.js` | Full backup JSON (`khedmet-thanawy/backup`, schema 3) + restore + digests | admin only |
| `drive-backup.js` | Uploads the backup to a user-deployed Google Apps Script; claims "delivered" only on matching size+hash | admin only, config in localStorage |
| `data-hub.js` | Settings → one "data & backups" section that calls the modules above | no logic of its own |
| `people-service.js` | Import/export people JSON (`khedmet-thanawy/people` v1) with preview-then-confirm | admin |
| `xlsx-import.js` / `xlsx-export.js` | Real XLSX read/write with `DecompressionStream` / hand-built zip, no libraries | students page |
| `contacts.js` | Egyptian phone normalisation, wa.me links, message templates (pure) | used by outreach |

### 3.4 Auth and roles

| File | Role |
| --- | --- |
| `cloud-auth.js` | Replaces `KTData.init`: session check → login gate → `kt_me` → role → `KTData.init`; offline fallback with cached profile; realtime start; sign-out handling; the "cloud account" card in settings |
| `roles.js` | Client role object: `isAdmin()`, `scopeGrades()`, `placedIn()`, `canSee()`, `myPart()`, admin-button hiding, push wiring. **Display only** |
| `manager-pin.js` | Soft manager PIN + one-time "proof" tokens for reopen/legacy-approval (`KTManager.consumeProof`) | 
| `app-lock.js` | 4–8 digit UI lock screen; explicitly not encryption |
| `notifications.js` | In-app bell + "my tasks" card; web push subscribe/enable (Edge Function `kt-push` + VAPID) |
| `team-ui.js` | Admin: link a Supabase account to a servant (`kt_admin_link`), servant activity log |

### 3.5 Attendance, meetings, plans

| File | Role | Notes |
| --- | --- | --- |
| `attendance.js` | Roster screen: per-student status, bulk apply, unsaved `pending` map, `save()` → memory mutation → `trySave()` | Holds the only copy of unsaved attendance |
| `meeting-service.js` | Meeting entity + lifecycle (`preparing → distribution_ready → in_progress → completed`), distribution hash/approval, `attendanceGate`, finalize, reopen, legacy approval, audit log, regularity maths | Pure logic, no saving |
| `meetings-ui.js` | Tabs bar for a meeting (details/distribution/attendance/report), approve/finalize/reopen/audit UI | calls `trySave` |
| `meetings-pro.js` | Presentation layer over the meeting pages (progress ring, avatars) | display only |
| `plan.js` | Servants CRUD + distribution editor + plan PDF export | depends on `app.js` globals and `pdf.js` |
| `regularity-ui.js` | "Regularity" screen over `KTMeeting.regularity()` | read only |
| `weekly-dashboard.js` | Home weekly summary (attendance %, needs-follow-up, upcoming birthdays) | read only |

### 3.6 QR, cards, student page, exams

| File | Role | Notes |
| --- | --- | --- |
| `qr-attendance.js` | QR payload/parse, per-student secret token generation, **CR80 card sheet PDF**, camera scanner (BarcodeDetector → jsQR), scan→attendance via the same `trySave` path, student profile dialog | ~670 lines; four responsibilities in one file |
| `qr-gen.js` | Vendored QR encoder (qrcode-generator port, ~2.3k lines) → `qrcode()`, `matrix()`, SVG | library, do not edit |
| `jsqr.js` | Vendored jsQR decoder (~10k lines) | library, do not edit |
| `pico.js` + `face-crop.js` + `assets/facefinder.bin` | On-device face detection for avatar cropping | privacy: images never leave the device |
| `student.js` | Public student page: token → `kt_student_home`, exam runner (server-timed), review, rank; exam-run state in localStorage | separate from the app |
| `exam-ui.js` | Admin exam builder + results + per-question review + reset | exams stored in `settings.exams` |
| `contest-service.js` / `contest-ui.js` / `contest-cert.js` | Contest scoring, leaderboard, A4-landscape certificates + badges | |

### 3.7 Other feature modules

`students-ui.js` (students list/table/grid, filters), `students.css`, `settings-ui.js` (settings sections), `outreach-service.js` + `outreach-ui.js` (one-by-one WhatsApp follow-up with a send log), `birthday-service.js` + `birthday-ui.js` + `birthday-pro.js` (birthday tab reusing the outreach session), `followup.js` (unified follow-up timeline), `coptic-calendar.js` + `coptic-ui.js` (Coptic date, feasts, fasts), `synaxarium.js` + `synaxarium/synaxarium-*.js` (366 days of synaxarium, per-month lazy files + index), `reports-pdf.js` (paged report builder on top of `pdf.js`), `pdf.js` (Arabic shaping + PDF writer), `pdf-assets.js` + `pdf-loader.js` (font/logo assets loaded lazily), `supabase.min.js` (vendored SDK).

### 3.8 Styles

`style.css`, `redesign.css`, `design-system.css`, `identity.css` (visual identity v3), then per-feature: `meetings.css`, `meetings-pro.css`, `students.css`, `outreach.css`, `outreach-pro.css`, `birthday.css`, `birthday-pro.css`, `contest.css`, `exam.css`, `app-lock.css`, `drive-backup.css`, `data-hub.css`, `followup.css`, `coptic.css`, `synaxarium.css`, `pw-eye.css`; `student.css` for the public page only.

### 3.9 SQL (run by hand in Supabase, in this order)

| File | Contents |
| --- | --- |
| `supabase-setup.sql` | 8 JSONB tables + `kt_staging`, unique index on (meeting, student), `kt_pull`, `kt_apply`, staging RPCs, RLS read for any authenticated user, realtime publication |
| `supabase-patch-1.0.4.sql` | `kt_apply` redefinition (earlier iteration) |
| `supabase-patch-1.1.0.sql` | Roles: `kt_profiles`, `kt_notifications`, `kt_pulse`; `kt__role/sid/scope/placed/locked/actor_name/servant_check`; `kt__apply` with server-side stamping and placement notifications; scoped `kt_pull`; admin account RPCs; RLS narrowed to admin |
| `supabase-patch-2.0.0.sql` (= `supabase-patch-2.0.0-028196cd.sql`, same content) | Student tokens, `kt_student_home`, exam start/submit/results/answers/reset, token brute-force counter |

### 3.10 Tests and tools (already in repo, not wired to anything)

`test/*.mjs` — 12 ad-hoc Playwright scripts (`playwright-core` + `/usr/bin/google-chrome`), each a standalone `node test/x.mjs` with its own `ok/!!! FAIL` lines and screenshots into `/tmp/stu-shots`; `test/sql-exam-lifecycle.py` for the exam SQL; `test/synaxarium-harness.html`; `tools/synaxarium-build.mjs`, `tools/synaxarium-verify.mjs`.
They are run by hand, some read `/tmp/base/*.js` copies, and nothing runs them on commit. See `docs/INVARIANTS.md` §Gate.

### 3.11 Docs in repo

`README.md`, `README-SUPABASE.md`, `README-patch-1.5.0-synaxarium.txt`, `PATCH-README.txt`, `DELETE-list.txt`, `ملاحظة-بالعربي.txt`, `اقرأني-2.0.0 … 2.5.2.txt`. They are release notes written per batch; they are not a specification and they disagree with the code in places (§13).

---

## 4. Load and boot sequence

**Static load (browser):** `index.html` head → inline recovery watchdog (12 s) → 20 stylesheets → body → 59 `defer` scripts in tag order → `DOMContentLoaded` → `main.js` runs last.

**Order that actually matters** (a tag moved above its dependency silently breaks the dependent):

```
supabase.min.js → cloud-config.js → db.js → data-service.js → cloud-auth.js → roles.js
  → contacts/people/xlsx/outreach/birthday/meeting services → manager-pin → backup
  → app.js (defines go, uid, trySave, migrate, ensureWeekly, GRADES, db)
  → qr-gen → attendance → plan → reports-pdf → … → qr-attendance → students-ui
  → notifications → team-ui → synaxarium → ui.js (wraps go, registers SW)
  → shell → save-state → main.js → motion.js → resume.js
```

`data-service.js` and `app.js` both grab `KTData.state` / define `db` at parse time, so `db.js` and `data-service.js` must execute before `app.js`. `main.js` boots the app, so it must come after every module whose `wire()` it calls; only `motion.js` and `resume.js` load after it. `roles.js` reaches into `KTMeeting` and `go` when `KTRole.set()` runs (after boot), not at parse time.

**Boot, step by step**

1. `cloud-auth.js` replaces `KTData.init` (`cloud-auth.js:117`).
2. Config check → if `cloud-config.js` is unset, show the config gate and stop.
3. `KTDB.session()` with a 9 s timeout.
   - No session → login gate (`showGate('login')`). On success, continue.
   - Network error **and** a cached profile in `localStorage['kt-me-cache-v1']` → offline mode.
4. `KTDB.me()` (15 s) → `{role, servantId, name, email}`; `'legacy'` if patch 1.1.0 is not applied (treated as admin); `null` → "account not linked" gate.
5. `KTRole.set(me)` → body classes `role-admin` / `role-servant`, `KTDB.setRole()`.
6. `KTData.setAccountScope(session.user.id)` — **must happen before any read or flush**, otherwise a previous account's queue could be uploaded.
7. `origInit` → `db.open()` (requires a session) → admin: migration/first-run/`ensureWeekly`; servant: read-only `reload()`.
8. Pending queue flushed if present; `afterLoad` maintenance only for admin.
9. `bootStatus('ready')` → `refreshAll()` → `go(routeViewFromHash())` → `kt:ready` event (triggers notifications and the cloud card; it does not mint card tokens).
10. Realtime starts (`startSync`) only in online mode: `kt_pulse`, `kt_notifications` and (admin) table channels; plus a 5-minute safety re-sync and a visibility-change re-sync.

**Failure paths:** any throw before `__ktAppReady` shows the inline recovery panel; `bootWatchdog(7000)` in `app.js` shows "no server response" unless the login gate is open (`window.__ktGateOpen`).

---

## 5. Data model

### 5.1 Client stores (the "IndexedDB" API surface, actually RPC-backed)

`servants`, `students`, `meetings`, `attendance`, `auditLog`, `outreach`, `settings` (key/value), `metadata` (key/value). `settings` and `metadata` are key/value; the rest are arrays of records keyed by `id`. Indexes declared in `db.js:18-31` are only used to emulate `index().getAll(query)` (exact match), not for performance.

### 5.2 Server tables (all JSONB-in-a-row)

| Table | Columns | Notes |
| --- | --- | --- |
| `kt_servants`, `kt_students`, `kt_meetings`, `kt_attendance`, `kt_auditlog`, `kt_outreach` | `id text pk`, `data jsonb`, `updated_at` | One row per app record, `data` is the record verbatim |
| `kt_settings`, `kt_metadata` | `key text pk`, `value jsonb`, `updated_at` | `metadata` holds `lastSave`, `dataVersion`, `migration` |
| `kt_staging` | `batch uuid, seq int, ops jsonb` | Chunked large writes, executed atomically by `kt_stage_commit` |
| `kt_profiles` | `user_id uuid pk`, `email`, `role ('admin'|'servant')`, `servant_id`, `display_name`, `active` | A login without a profile can read and write nothing |
| `kt_notifications` | `id uuid`, `user_id`, `kind`, `title`, `body`, `meeting_id`, `read_at` | Unique index: one unread per (user, kind, meeting) |
| `kt_pulse` | single row `id=1`, `at` | Bumped on every write; servants cannot read the data tables, so this is how they learn "something changed" |
| `kt_student_tokens` | `student_id pk`, `token unique`, `disabled`, `last_used_at` | The QR secret (128-bit, base64url) |
| `kt_token_failures` | `at` | Global brute-force counter (40/min → `busy`) |
| `kt_exam_attempts` | `id`, `student_id`, `exam_id`, `started_at`, `submitted_at`, `answers`, `score`, `max_score` | Unique (student, exam) = one attempt |

**Constraints that encode business rules**

- `kt_attendance_meeting_student` unique index on `(data->>'meetingId', data->>'studentId')` — one attendance row per student per meeting, regardless of client bugs.
- `kt_profiles_servant_uni` — one login per servant.
- `kt_exam_attempts_student_exam` — no retake without an admin reset.

### 5.3 Record shapes (the fields that other code depends on)

```
student   { id, name, gender, grade, education, birthDate, birthDateLegacy, address, notes,
            active, createdAt, photo?, whatsappNumber, contactNumber, sameWhatsappContact,
            noWhatsapp, additionalPhones[], phone, phoneOwner, contactSchema, examToken }
servant   { id, name, phone, photo, skill, notes, active, createdAt }
meeting   { id, date 'YYYY-MM-DD', slot, name, grade, type 'weekly'|'manual'|'legacy',
            status 'upcoming'|'completed'|'cancelled',
            lifecycle 'preparing'|'distribution_ready'|'in_progress'|'completed'|'legacy_review'|'legacy_approved',
            startTime, endTime, notes, segments[], classAssignments[],
            distributionApprovedAt/By/Hash, attendanceCompletedAt, finalizedAt/By, finalSummary{expectedIds[]...},
            reopenedAt/By, reopeningReason, reopenCount, reopenActive, reopenBaseline, legacyReview }
attendance{ id, meetingId, studentId, status 'present'|'absent'|'excused',
            recordedBy?, recordedByUid?, recordedAt? }   // the last three are stamped by the server only
auditLog  { id, meetingId, meetingName, meetingDate, eventType, previousValues, newValues,
            reason, timestamp, actor }
outreach  { id, studentId, batchId, createdAt, status, kind, ... }
settings  { segmentTemplate, weeklyStart, regularitySettings, exams[], contests[], customOccasions,
            birthdayTemplates, ... }
```

`settings.exams` holds exam definitions **including correct answers**; servants never receive `settings` (empty object from `kt_pull`), which is how answer leakage is prevented.

---

## 6. Persistence and sync

### 6.1 Read path

`KTData.readAll()` opens a read-only transaction over 8 stores → `db.transaction` sees ≥3 stores → one `kt_pull` → `assignState` + snapshot. For a servant, `kt_pull` returns only students in the union of grades they are scoped to, attendance for those students, no audit log, no outreach, no settings, and personal fields stripped (`phone`, `whatsappNumber`, `contactNumber`, `additionalPhones`, `birthDate`, `address`, `notes`, …).

### 6.2 Write path

`trySave()` (app.js) → `KTData.commitQueued()`:

1. `computeDiff()` compares memory with the last-persisted snapshot (`snap`), producing `puts`/`dels` per store. Duplicate ids throw.
2. The diff is converted to ops (`{s,o:'put'|'del',id,d|v}`) and **written to the pending queue first**, merged per row with newer values winning.
3. `commit()` → `DB.transaction(...,'readwrite')` buffers ops → `flush()`:
   - ≤ 1.5 MB: one `kt_apply(ops)` call — atomic, all or nothing.
   - larger: `kt_stage_begin` → `kt_stage_chunk` × n → `kt_stage_commit` (admin only).
4. On success the queue is cleared. On failure the error is kept, the queue stays, and the UI shows "saved on this device, waiting for network".

`kt__apply` re-checks every op against the caller's role (`kt__servant_check`), stamps attendance with the servant's name/uid/time when the status actually changed, notifies servants newly placed in a distribution, and bumps `kt_pulse`.

### 6.3 Offline queue

- Key: `kt-pending-writes-v1:<auth user id>` (legacy unscoped key migrated once).
- Shape: `{at, ops[], error, tries}`; ops carry a `seq`.
- Flushed on: app open, `online` event, "try now" button, visibility change (paint only).
- Cleared on: a successful commit clears only the ops it actually sent (same key and same value); **sign-out and account switch freeze it** under its account and resume when the same account signs in again (invariant I1).
- If `localStorage` is full, the queue lives in memory only and the user is warned once.

### 6.4 Cross-device and cross-tab

- Supabase Realtime on `kt_pulse` + `kt_notifications` (+ data tables for admin) → 700 ms debounced `BroadcastChannel` message → `KTData.reload()` + `refreshAll()`.
- Own writes are muted for 6 s per table (`ownWriteAt`) to avoid echo loops.
- 5-minute interval + `visibilitychange` re-sync as a safety net for missed events.

---

## 7. Service worker and cache behaviour

- Cache name: `khedmet-thanawy-cloud-shell-<VERSION>`; only caches of that prefix are deleted on activate.
- **Install:** fetch all 86 `SHELL` entries with `cache: 'reload'`; **any failure aborts the install** (so a typo in the list, or a 404, means the update never lands and the old version keeps running). Then verify `index.html` in the cache contains `kt-app-end`.
- **Activate:** delete other versions, `clients.claim()`, and if an old cache existed, message open pages → "new version" bar.
- **Navigation to `/`, `/index.html`, or empty path:** network-first with a 4.5 s timeout; the response is cached only if it contains `kt-app-end`; fallback to the cached doc (only if complete), then to an inline recovery page.
- **Navigation to anything else** (e.g. `student.html`): network only; never the cached shell. Offline → recovery page. (This is the fix from commit `70ac79e`.)
- **Other same-origin GETs:** cache-first with background refresh; `res.type === 'basic'` required before caching; `/data/` is never cached; cross-origin is never touched.
- **Push:** `push` → `showNotification`; `notificationclick` → focus an existing client and post `kt-open-meeting`, else open `./`.
- **`kt-status` message:** reports how many of `SHELL + OPTIONAL` are cached (shown in settings).

Consequence of the design: **HTML is network-first, assets are cache-first.** For one load after a deploy a client can run new HTML against old JS unless `VERSION` is bumped and the new cache is installed before the user navigates.

---

## 8. Auth, roles, and who is allowed to do what

### 8.1 Sign-in

Email + password against Supabase Auth, created manually in the Supabase dashboard (`README-SUPABASE.md`). Session persists in the browser. A profile row in `kt_profiles` is required; no profile → gate "account not linked".

### 8.2 Client role (`roles.js`)

| Capability | admin | servant |
| --- | --- | --- |
| See all students incl. phone/address/birthdate | yes | no (server strips the fields) |
| Edit students/servants/settings | yes | hidden + server-rejected |
| Approve distribution / finalize / reopen / delete | yes | hidden + server-rejected |
| Record attendance | any meeting | only where placed, only for students in the meeting's server scope, only before finalize |
| See audit log / outreach | yes | no |
| QR card printing / exam admin / backups | yes | no |

`roles.js` is cosmetic. The real gate is `kt__servant_check` + `kt_pull` filtering. **The two disagree about grade scope** — see §12.1.

### 8.3 Sign-out

`KTDB.signOut()` → Supabase `SIGNED_OUT` event → drop cached profile (`kt-me-cache-v1`), drop account scope, **drop the pending queue**, stop the sync timer, toast, then reload (rate-limited to once per 20 s via `sessionStorage['kt-signout-at']`). The settings button calls `signOut()` and then `location.reload()` itself.

---

## 9. QR, student page, and cards

**Token:** 16 random bytes → base64url (22 chars), stored on the student as `examToken` and mirrored to `kt_student_tokens` by `kt_register_tokens`. Generated by the admin's client on the print action (`ensureTokens`, called from `previewCards` before the PDF renders), never on app open.

**Payload printed on the card:** an **absolute URL** `new URL('student.html#t=' + token, location.href).href`. Fallback for a student without a token: `KT1:<studentId>` (attendance only, no page).

**Scan path:** camera (`BarcodeDetector`, else jsQR) → `parse()` accepts both forms → student lookup by token or id → `KTMeeting.attendanceGate` → set `present` in memory → `syncLifecycle` → `logAttendanceChange` → `trySave()` → `refreshAll()`. Duplicate scans return `dup` without writing.

**Student page:** `#t=<token>` → `kt_student_home(token)` (anon RPC) → name, grade, attendance counters + last 8 meetings, open exams for their grade, results. Exam runner: `kt_exam_start` → `kt_exam_submit`, server clock and server scoring; `kt_exam_save` autosaves answers; local copy in `localStorage` is a resume aid only.

**Cards PDF:** `qr-attendance.js:cardsSheet()` → `PlanPDF` kit → `toPdfBytes()`.
- Grid is computed, not hardcoded: `COLS = floor((PW − 2·MIN_M + GX) / (CARD_W + GX))`, `ROWS` likewise → 2 × 5 = 10 cards per A4 page.
- Card 85.6 × 53.98 mm; gap 6 mm horizontal / 4 mm vertical; min margin 5 mm; 0.88 mm (2.5 pt) bleed on front and back; cut lines and edge ticks.
- QR: 92 pt box including a 2-module quiet zone, drawn as vector rectangles on the foreground layer.
- Backs are mirrored horizontally by default (long-edge duplex); a single-card calibration sheet is available.

---

## 10. Meetings and attendance rules

- `ensureWeekly()` creates one `weekly` meeting per Friday, id `W-YYYY-MM-DD`, ±8 weeks, keyed by `slot` so renaming a date never duplicates. Admin only.
- Lifecycle is derived: any attendance → `in_progress`; approved distribution → `distribution_ready`; `completed` / `legacy_approved` are terminal and lock the meeting.
- `attendanceGate`: locked when completed/legacy-approved or cancelled; **not editable before `startTime`** (a meeting without a start time is editable from 00:00).
- Attendance save mutates `KTData.state` then commits one atomic batch: attendance rows + meeting lifecycle + audit entry.
- "Not recorded" (لم يسجل) is not absence: no row is created, and finalize refuses while any expected student has no status.
- `finalizeChecks` blocks: unapproved/stale distribution, not started, unrecorded students, orphan rows, duplicate rows, invalid status, cancelled meeting.
- Reopen requires a manager PIN proof, a reason ≥ 3 chars, and snapshots a baseline so the refinalize can record exactly what changed.
- Regularity counts only `completed` / `legacy_approved` meetings; excused counts in the denominator, not the numerator.

---

## 11. Secondary subsystems (one line each)

- **Reports/PDF** (`reports-pdf.js`): paged tables on top of `pdf.js`; "draft" watermark when the meeting is not approved.
- **PDF engine** (`pdf.js`): Arabic shaping (contextual forms + lam-alef ligatures), bidi reordering, per-glyph advances, embedded subset font, real text (selectable), `ActualText`; also used for cards, certificates, plans.
- **Contests** (`contest-service/ui/cert`): points from attendance + streaks + manual test scores, stored in `settings.contests`.
- **Outreach/birthdays/follow-up**: one-by-one WhatsApp messages via `wa.me`, every send logged in `outreach`; no bulk sends, no recipient lists shown to anyone.
- **Coptic calendar / synaxarium**: pure computation + 13 lazily loaded month files.
- **App lock / manager PIN**: UI-only soft locks, documented as such.
- **Backups**: full JSON + Google Drive via Apps Script, hash-verified; the only backup path, because the Supabase free plan has no automatic backups.

---

## 12. Risky coupling (ranked)

**12.1 Client and server disagree about a servant's grade scope** — `roles.js:59-63` returns **all grades** for any servant ("1.1.1: كل الخدام يشوفوا ويسجّلوا كل الصفوف"), while `kt__scope()` in `supabase-patch-1.1.0.sql:69` returns only the grades in `classAssignments` (or all grades only when the meeting has no `classAssignments` at all and the servant is in a segment). If a meeting assigns classes, a servant sees students from other grades and every save for them is rejected server-side. Fixing one side without the other silently re-breaks the other.

**12.2 One rejected op poisons the whole offline queue** — `kt_apply` is atomic per batch and `commitQueued` treats *every* error as "offline" (`data-service.js:270`). A permanently rejected op (out-of-scope student, locked meeting, `no_profile`) stays in the queue and makes every later flush fail, so valid work is never uploaded and the user only sees "waiting for network". There is no dead-letter path and no error surfacing beyond the counter.

**12.3 Ordering survives a reload** (fixed in 2.6.75, FIX-015 stage 0) — the queue stores its `seq` and `opSeq` resumes from the largest stored value, so a reload no longer restarts ordering at 1.

**12.4 Sign-out freezes unsent work** (fixed in 2.6.75, FIX-015 stage 0) — `dropPending()` is no longer called on `SIGNED_OUT`, an account switch or a sign-in. The queue stays under its account-suffixed key, is never migrated to the next account, and the sign-out dialog names how many edits are still unsent (invariant I1).

**12.5 The service worker version is a single manual constant** — every precached file change needs `VERSION` bumped; nothing enforces it. Miss it and the deploy is invisible (assets cache-first), or you get one skewed load (new HTML, old JS). Also: the `SHELL` list must stay exactly in sync with what `index.html` loads and with the files in the repo — a missing file aborts the install, a stale entry 404s and aborts it too.

**12.6 `<!--kt-app-end-->` is a load-bearing comment** — it must remain the last thing in `index.html`. Any minifier, formatter or "clean up the HTML" step that strips comments makes install fail (old version sticks) or makes every cached doc look incomplete.

**12.7 The card QR is an absolute URL built from the current origin** — `qr-attendance.js:26` uses `location.href`. Printing cards from a preview deployment, localhost or a renamed domain produces cards that point at the wrong host, and they are physical objects.

**12.8 `settings` is both configuration and feature data** — `exams` (with answers), `contests`, `segmentTemplate`, `regularitySettings`, `customOccasions`, `birthdayTemplates` all live in one key/value store that is (a) sent whole to admins on every pull, (b) cleared wholesale by `writeFull`, and (c) excluded for servants. Adding a feature by writing to `settings` inherits all three behaviours.

**12.9 Admin reads bypass `kt_pull`** — `db.selectAll` reads tables directly for admins (`db.js:109`), servants go through `kt_pull`. Two read paths, one of which must keep RLS policies correct (`kt_read_admin`) while the other must keep the scope logic correct. Changing one is invisible to the other.

**12.10 Attendance is held only in memory until "save"** — `attendance.js` `pending` map; leaving the view, switching meetings, or a reload loses it (a `beforeunload` prompt is the only guard). The QR scanner writes immediately, the roster does not: two different durability models for the same data.

**12.11 `data-service.js` and `app.js` headers describe an IndexedDB app** — they are the Supabase edition. Anyone trusting the comments will design the wrong fix (e.g. "just use a transaction"). Same for `roles.js`'s "1.1.1 all grades" comment versus the server.

**12.12 Deep dependency on `app.js` globals** — `db`, `go`, `esc`, `toast`, `trySave`, `uid`, `today`, `GRADES`, `normAr`, `refreshAll` are globals used by ~25 files. Renaming or moving any of them breaks files that never import anything. `trySave` in particular is the only save path for the whole app.

**12.13 Two independent "guard" mechanisms can both be no-ops** — `roles.js:88-102` wraps `go` and `KTMeeting.attendanceGate` and then returns the original result unchanged. It looks like enforcement and enforces nothing; only the server stops a servant. Anyone "fixing" it client-side will create a false sense of safety.

**12.14 `kt_apply` accepts `clear`** — a single op can empty a table. Only admin reaches it today, and it is used by restore/first-run, but nothing on the server limits it to a confirmed restore flow.

**12.15 Lazy PDF assets** — `pdf.js` throws "أصول PDF لسه ما اتحمّلتش" until `pdf-loader.js` finishes; every export path must await the assets. Cards, certificates, plans and reports all share this.

**12.16 Student page and app share `cloud-config.js` but not the service worker** — `student.html` is deliberately outside the shell cache; adding it to `SHELL` (a natural "let's make it offline too" change) re-creates the 2.6.1 bug class.

---

## 13. Drift and unknowns (things the repo does not contain)

1. **SQL that the client calls but the repo does not define:** `kt_push_save`, `kt_push_remove` (push subscriptions) and `kt_exam_active`, `kt_exam_save`, `kt_exam_review`, `kt_exam_rank` (student page). They exist in the deployed database only. `student.js` degrades gracefully if they are missing; the push card shows an error.
2. **An Edge Function `kt-push`** is invoked from `db.js:386` for the VAPID public key. Not in the repo, no source, no deploy notes.
3. **The deployed schema is not reproducible from the repo.** `supabase-setup.sql` + `1.1.0` + `2.0.0` do not produce the current database; there is no dump, no migration log, no version table.
4. **`data/initial-data.json`** is fetched at first run (`data-service.js:20`) and does not exist → always `null`. Harmless today, but it is a silent 404 on every fresh install.
5. **No `package.json`, no CI, no lockfile.** The 12 Playwright scripts are the only automated tests and nothing runs them; `test/note.mjs` even reads files from `/tmp/base/`.
6. **Release notes (`اقرأني-*.txt`) stop at 2.5.2**, while the code is at 2.6.1.
7. **Two identical copies of the 2.0.0 patch** (`supabase-patch-2.0.0.sql` and `supabase-patch-2.0.0-028196cd.sql`) — editing one and running the other is an easy mistake.
8. **Deploy mechanism is undocumented.** The live site matches the repo commit byte-for-byte, so it is served from this repo, but there is no note on whether a push to `main` deploys or someone uploads files.

---

## 14. Symptom → where to look

| Symptom | Look at |
| --- | --- |
| Blank page / stuck on splash | `service-worker.js` (install/navigation), `index.html:1-58` inline watchdog, `app.js:435` `bootWatchdog` |
| "No connection" but the network is fine | `kt_pull` scope/RLS, `cloud-config.js`, Supabase project paused |
| "Saved on device, waiting for network" that never clears | pending queue (§6.3), §12.2 |
| Servant cannot save attendance | `kt__servant_check`, `kt__scope`, §12.1 |
| Attendance lost | `attendance.js` `pending` map, `beforeunload`, §12.10 |
| Card QR opens the wrong page | `payload()` origin, §12.7 |
| Card size wrong on print | `cardsSheet()` constants, §9 |
| Old version after deploy | `VERSION` not bumped, §12.5 |
| `student.html` opens the platform | non-shell navigation branch, §7 |
| Exam answers visible | `settings.exams` reaching a servant device |

---

## 15. Quality gate (proposed — not built)

See `docs/INVARIANTS.md` §4 for the proposal: what it covers, how it runs, and how it is enforced before a deploy. Nothing in this section is implemented yet.

---

*End of map. Keep it true or it is worse than nothing.*
