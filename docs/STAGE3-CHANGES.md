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

## Owed / open
- The conflict card and the QR flow have not been seen on a real screen: production still serves 2.6.99 and the deploy window is closed. Visual re-checks are the first thing after the deploy lands.
- Polish (recorded, not built): a refused save should reopen the edit with the user's text.
