# Stage 3 — what changed, kept current for the final review

One line per change, newest last, with the check or measurement that proves it. This file exists
because the final review is one pass over the whole surface, not one per pass.

## 2.7.0 — the client half of conflicts
- `baseRev` map (`kt-row-revs-v1:<account>`), `markedAt` at tap, `reconcileReports`/`conflictRow`/`conflictDiff`, a `decide('conflict')` rule, the settings conflict card. Checks I162–I166.

## 2.7.1 — FIX-029
- I167 (boot refuses a scope-changed account), I168 (init boundaries), I152 five limits closed, V3 in the gate.

## 0013 (applied 11:19Z) — a stale base is refused and reported
- `kt_apply` filters the batch: a stale base on a changed field is held back and reported; an older attendance mark is ignored; a missing base behaves exactly as before. §5 records it.

## 2.7.2 — FIX-030
- The boot starts no side effect and writes nothing once the account moved: reload ticket, firstRun ticket, init catch after a scope check. I170, I171.

## 0014 (applied 11:47Z) — a conflict report is not a read path
- `kt__conflict_guard` runs the same checks the write would before any entry is built; the entry carries only the fields the op wrote; attendance is compared by `(meetingId, studentId)`; a stale base missing server keys is a conflict; a delete on a stale base is refused. I172–I175, each proven red by mutation. Hole was live 28 minutes; reproduced first, then closed.

## 2.7.3 — the card reads a partial server copy
- `conflictDiff` diffs only the fields the server sent; the card names `missing-keys` and `edited-after-delete`.

## I176 — the network failing tells the truth
- A cold start with the network failing at the browser level: the bar names the edits waiting on the device and nothing claims a save, offline and again when the connection returns with the backend still down. Proven red by making the bar lie.

## 0015 (applied 12:39Z) — a conflict report returns only what the role may read
- One hidden-list definition (`kt__hidden_fields`) used by `kt_pull` and `kt_apply`; the comparison, the missing-key test and the payload skip hidden fields; the older-mark path runs the guard and looks the mark up on the matched row; the guard is revoked from `authenticated`. I177–I179 proven red. Hole was live 52 minutes; reproduced first, then closed. §5 records the approval, the CI run and the re-measurement.

## P0001 save-refusal UI (measured, no code change)
- On production, a probe admin whose profile was deactivated mid-edit: the bar says «السيرفر رفض 1 تعديل», settings names the server's own reason «حسابك مش متربط بخادم. كلّم أمين الخدمة.», the edit stays in a list with «حاول تاني» / «تجاهل», and the row was not written. Screenshot: `/downloads/cloud-browser-20261221-124641.png`.

## 2.7.4 — a scan does not wait on the network
- `commitQueued` and `flushPending` return at once when the device says it is offline, leaving the work in the queue instead of waiting out the 15 s network timeout. Check I180, proven red.
- Cards PDF: the per-card label reads «كارنيه الخدمة» instead of «كارنيه المخدوم» (`cards-render.js:140`, the only place the PDF produces that string). Rendered sheet inspected at 200 dpi: `/downloads/card-label.png`.

## 0016 (written, NOT applied) — a scanned card is proved by its token hash
- The card carries the id and the token; the device hashes the token and sends only the hash with the attendance op. `kt_apply` resolves it, refuses an unknown card or another student's card, and takes the student id from the resolution. The key never reaches the device. I181–I182 proven red. Awaiting review; the client half waits for the server semantics.


## 2.7.5 — the offline save retries itself, and the door tells the truth
- The offline fast path returns before the catch block, so it never armed the retry timer: a device whose `navigator.onLine` was wrong (some Android builds, a network handover) would have sat on queued work until an `online` event that never comes. Both fast paths now arm `scheduleRetry()` (backoff 2 s, 5 s, 15 s, 60 s, 300 s, re-arming while anything is pending). Check I183, proven red.
- The scan screen said «تم تسجيل الحضور» for a mark that was only on the device. It now reports `queued` — «اتسجل على الجهاز» / «هيوصل السيرفر أول ما النت يرجع» — while still counting the mark. Check I184, proven red.
- FIX-034 (Muse, by mutation): deleting `phone` from the `kt_servants` hidden list passed the gate because nothing pinned the lists. I185 now writes both lists out — the eight student fields and the three servant fields — so any change to what a role may read has to be deliberate. Proven red by removing `phone`.

## The sweep: what else is callable that should not be (measured 21 Dec, live)

`revoke … from public` does not remove the explicit grants Supabase's default privileges create for
`anon` and `authenticated`, so 0016's three helpers were not the only question. Every function in
`public` was checked with `has_function_privilege`. Executable by `anon`: 17 functions. Executable by
`authenticated`: 37.

- `kt__token_hash(text)`, `kt__hidden_fields(text,text)`, `kt__conflict_guard(jsonb,text,jsonb)` — anon yes, authenticated yes. What an anon caller gets: a hash of any string it supplies, the list of field names a role does not receive, and a guard that raises `not authenticated` before answering anything. No row data from any of them. **Revoked from both in 0017.**
- `kt__bump_rev()`, `kt__test_marker_guard()` — anon yes, authenticated yes, but both are trigger functions and Postgres refuses a direct call («can only be called as triggers»). Nothing to get. Left alone and recorded here rather than revoked for tidiness.
- `kt__role()`, `kt__sid()`, `kt__is_test()`, `kt__locked()`, `kt__placed()`, `kt__scope()`, `kt__placement_text()`, `kt__score()` — pure functions over JSON the caller supplies, or the caller's own profile row; the RLS policies call two of them as the querying user, so they must stay granted. Intended.
- `kt__student_by_token(text)` — authenticated only, granted deliberately at `supabase/schema.sql:1182` for the student page. Intended.
- `kt_apply`, `kt_pull`, `kt_me`, `kt_admin_*`, `kt_exam_*`, `kt_student_home`, `kt_notif_read`, `kt_push_*`, `kt_register_tokens`, `kt_stage_*` — each carries its own guard inside (session, role, token, or staging role). Intended.

So the sweep found exactly the three 0017 already covers. Nothing was added to it, and nothing else is
left to guess at.

## Do the stage checks measure an effect, or do they read a line?

The gate never touches production: every check below runs offline. Classified mechanically from the file
each check lives in:

- **static — reads SQL or JS text (15):** I161, I165, I171, I172, I173, I174, I175, I177, I178, I179, I181, I182, I184, I185, I187.
- **unit — runs the real module against a fake DB (9):** I160, I162, I163, I164, I168, I170, I180, I183, I186.
- **browser — real app, real service worker, real DOM (3):** I166, I167, I176.

Read that plainly: **most of this stage's checks are shape checks.** They pin that a guard is called, a
list is written out, a branch exists — not that the database refuses what it should. The effect-level
evidence in this stage came from the manual rollback proofs and live measurements recorded in §5, not
from the gate. Three of those shape checks (I172, I182, I185) passed while the thing they described was
broken, which is why the distinction is written down. Moving a check from shape to effect — a unit check
against the real function, a contract check against the exported schema — is the first item for the
closeout.

## Open and owed (the closeout review builds on this section)
- **FIX-033** (Muse): the two questions above — the offline save's retry, and the scan screen's wording. Both answered from the code and fixed in 2.7.5. If Muse's row means something else by FIX-033, the number is wrong here and the two items are what I fixed.
- **FIX-034**: closed by I185, above.
- **The 42703 window.** The 0012 body mapped `auditLog` to `kt_auditlog` inside its revs loop; `kt_auditlog` has no `rev` column, so any `kt_apply` call carrying an `auditLog` put raised `42703 column "rev" does not exist` and failed the whole save. It was live from the moment 0012 was applied until 0013 was applied at 11:19Z, which dropped the mapping. The exact 0012 apply time was never written into §5 — that is a defect in the record itself, not only in the function, and it is why this section exists.
- **The version-gate decision.** Refusing a stale base was deliberately kept out of 0012 and shipped in 0013 with the client that sends a base, because production was serving 2.6.99, which sends none: enforcing it first would have refused every write. The rule that follows: a migration that changes what a client must send lands with the client that sends it, or behind a version gate. 0013, 0014 and 0015 all hold to it.
- **Staging drift.** Staging serves `v1-2.6.28-cloud` while production serves `v1-2.6.99-cloud`, and the deploy cap stops both from moving. Staging has not verified anything since 2.6.28, so every check in this stage rests on the gate and on production measurements, not on a staging run. Nothing in this stage was verified on staging.
- **Owed visual re-checks** (cannot be closed by a check): the conflict card and the QR scan screen, both needing a real screen after the deploy lands. Production still serves 2.6.99; 2.7.4-2.7.9 are merged but undeployed, and the deploy cap stops both production and staging from moving.
- **Owed behaviour, not yet measured:** a successful flush after the connection returns (the harness proves a failing network never claims success, not that a flush drains), and the true airplane-mode cold start on the owner's own phone.
- **QR, both halves.** 0016 and 0017 are applied (21 Dec 2026) and recorded in §5 of `docs/INVARIANTS.md` with their measurements. The client half landed in 2.7.7-2.7.9: the card carries the id with the token, the scanner hashes what it read and keeps only the hash, the hash rides on the attendance op as `th`, an old token-only card is queued with the hash and no `studentId` so the server names the student, the screen shows «بنتحقق» until the server answers, and a refusal is shown with the server's own words and the local row reverted. Proven live: an op with only `th` resolved to the right student (1 row written, rolled back), and another student's card was refused with `P0001: الكارنيه مش بتاع المخدوم اللي في السجل`. Proven in a browser: I193, I194, I199.
- **FIX-037**: `kt__student_by_token(text)` measured live — anon false, authenticated true, service_role true. No revoke needed; it is not an anon token oracle.
- **FIX-038** (2.7.9): `trySave` returned true on a permanent rejection, so every caller announced success on top of the refusal toast, and `exam-ui` cleared the student's draft on a save the server refused. Fixed: `trySave` returns false on a permanent rejection or a conflict, the conflict surfaces at save time, every caller consumes the result, and I195 pins the per-file inventory so a new caller cannot be added silently. I199 drives the real exam save button: rejected keeps the draft and shows the failure, accepted clears it. `doScan`/`serverResolve` now judge their own op (`rejectionFor`), tell pending from refused from failed, refuse to record an unprovable scan (`noProof`), and the scan hash is stored per account and reset on account switch.
- **Drafts (3.6) are not started.** The model to generalise is the exam draft (`exam-ui.js`: `draftKey`, `persistDraft`, `clearDraft`, cleared only when `saved` is true). One store keyed `(kind, id)`, debounced, local only, never uploaded. Decisions still needed before code: whether a draft is dropped on sign-out (the queue's rule forbids deleting without the user's request or a verified copy, and a draft has no verified copy), and which surfaces come first.
- **Polish (recorded, not built)**: a refused save should reopen the edit with the user's text.

