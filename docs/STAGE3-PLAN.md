# Stage 3 plan — conflicts, delete-vs-edit, QR, pre-save drafts

Status: **plan only.** No code written, nothing applied to the database. The migration below is
written so it can be read and approved; it is not run anywhere.

## 1. What exists today, measured

- Every table is `(id text primary key, data jsonb, updated_at timestamptz)`. `kt__apply` sets
  `updated_at = now()` on every put, so **a server-side modified-at already exists per row** — but it
  is never returned to the client, so the client cannot use it as a base version.
- `kt_apply(ops jsonb)` returns `void`. The client sends a batch and learns only success or failure.
- Attendance rows carry `recordedAt`/`recordedBy` stamped by the server **at apply time**, not when
  the servant tapped. The client never sends a mark time. So **the original event time does not exist
  today**: a mark made at 18:00 offline and uploaded at 21:00 is stored as 21:00. This is the single
  fact that decides most of the attendance policy below.
- Settings blobs (`contests`, `exams`, `outreachQueue`, templates) live as one `kt_settings.value`
  per key. A write replaces the whole blob, so two admins editing different contests overwrite each
  other with no trace.
- Each scan on the QR screen awaits `trySave()` → `commitQueued()` → a network call with a 15 s
  timeout (`db.js:157 NET_TIMEOUT`). Offline, that is up to 15 s per scan, sequentially.
- A servant's session never receives `examToken` (`SERVANT_STRIP_FIELDS`), and the scan resolves a
  token-only card by matching `examToken` in local state — so on a servant's device a token-only
  card cannot resolve at all today.

## 2. Server side — the migration I would apply (not applied)

Three additions, in one migration, each independently reversible.

```sql
-- 0040_row_revisions_and_marked_at.sql
begin;

-- (a) a per-row revision the server owns and stamps on every apply
alter table public.kt_students   add column if not exists rev bigint not null default 0;
alter table public.kt_servants   add column if not exists rev bigint not null default 0;
alter table public.kt_meetings   add column if not exists rev bigint not null default 0;
alter table public.kt_attendance add column if not exists rev bigint not null default 0;
alter table public.kt_outreach   add column if not exists rev bigint not null default 0;

create or replace function public.kt__bump_rev() returns trigger
language plpgsql as $$
begin
  new.rev := coalesce(old.rev, 0) + 1;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['kt_students','kt_servants','kt_meetings','kt_attendance','kt_outreach'] loop
    execute format('drop trigger if exists %I_rev on public.%I', t, t);
    execute format('create trigger %I_rev before update on public.%I for each row execute function public.kt__bump_rev()', t, t);
  end loop;
end $$;

-- (b) the original event time for attendance: when the servant actually tapped, and who says so
alter table public.kt_attendance add column if not exists marked_at timestamptz;
alter table public.kt_attendance add column if not exists marked_at_source text;  -- 'client' | 'server'

-- (c) kt_apply reports what it did per op, so the client can reconcile instead of guessing
--     (the return type changes from void to jsonb; existing callers that ignore the body are unaffected)
create or replace function public.kt_apply(ops jsonb) returns jsonb
language plpgsql security definer set search_path to 'public' as $$
begin
  perform public.kt__apply(ops, true);
  return public.kt__last_apply_report();
end $$;

commit;
```

**How the conflict decisions would use it.** `kt__apply` would, for each put, read the row's `rev`
and compare it with `op->'baseRev'` (the revision the client's op was built on):

- `baseRev` equal to the row's `rev` → apply, bump, report `{id, rev}`.
- `baseRev` older, and the fields the op touches are unchanged on the server → apply (a field-level
  merge), bump, report.
- `baseRev` older and the same fields changed on the server → **do not apply silently**: report
  `{id, rev, conflict: 'field'}`. The client moves the op to the review list with both values.
- `baseRev` missing (older client) → apply as today and report `{id, rev, conflict: 'unknown-base'}`,
  so the review list shows that it was blind.

For attendance the rule is different and simpler, because a mark is a state, not an edit: apply the
row whose `marked_at` is **later**, regardless of arrival order. The server keeps `marked_at` and
rejects an older mark with `{id, ignored: 'older-mark'}`. That is what makes "last state wins by
event time" true rather than "last upload wins".

**Clock trust.** `marked_at` comes from the device, so it is clamped server-side: if it is in the
future or older than 30 days, the server stores its own `now()` and sets `marked_at_source='server'`.
The UI can show that the time was not the device's.

**Not applied.** Applying it needs the owner's go-ahead, and it should go out in a maintenance window
because the trigger and the `kt_apply` signature change touch every write path. Rollback is one
migration: drop the triggers, drop the columns, restore `kt_apply` returning `void`.

## 3. Client side, per item

### 3.1 Attendance — last state wins by event time
- The attendance op carries `markedAt` (set at the tap) and `baseRev` (the row's rev, or 0 for new).
- Offline, `markedAt` is the tap time, so a batch uploaded hours later still carries the truth.
- Two servants marking the same student in the same meeting: the later `markedAt` wins; the earlier
  one is dropped by the server with `ignored: 'older-mark'` and shown in the review list as
  "تم تجاهل تعديل أقدم" with both times, so nobody thinks their tap was lost.

### 3.2 Student records — merge for servants, review for admins
- A servant's op only ever carries the fields a servant may change (phone, address, notes, follow-up
  fields). The server merges those fields and leaves the rest, as today.
- Admin vs admin: a field changed on the server since the op's base goes to the review list with both
  values and who changed it, instead of overwriting.

### 3.3 Settings blobs — split, then version
- `contests` and `exams` become their own row stores (`kt_contests`, `kt_exams`) with ids, so two
  admins editing different contests stop colliding at all. This is the structural fix; a base version
  on one blob only narrows the window.
- `outreachQueue` and the template blobs stay as settings and get `baseRev`; an overwrite built on a
  stale base is refused and shown for review rather than applied.
- Cost: a migration that reads the two blobs, writes rows, and leaves the blobs in place for one
  release so a rollback does not lose them.

### 3.4 Delete versus edit
- A delete carries `baseRev` too. If the row was edited after that base, the delete is refused with
  `conflict: 'edited-after-delete'` and lands in the rejected list with the reason in Arabic and the
  option to delete anyway (a second, explicit op with the fresh base) or to keep the edit.
- The reverse — an edit whose base is older than a delete the server already applied — is refused as
  `conflict: 'deleted'` and shown the same way. Today both of these are silent overwrites.

### 3.5 QR: a servant device, and the 15 seconds

**Decided 21 Dec 2026 (server half written as migration 0016, not applied).** The card will carry the
student id and the token; the scanning device hashes the token immediately and keeps only the hash, so
a servant's device never holds a student's login key. The attendance op carries `th` (the hash), and
`kt_apply` resolves it server-side, refuses an unknown card or a card belonging to a different
student, and takes the student id from the resolution so the scope check runs on the real student.
The 15-second wait is already fixed in 2.7.4: a device that reports itself offline returns at once and
leaves the work in the queue.


- **The token problem.** Two options, and I recommend the first:
  1. **Server-side resolution at upload (no card change).** The scan records `{id, t}`; when the
     batch is applied, `kt__apply` resolves `t` against the students' tokens server-side and rejects
     an unknown token with a clear reason. The servant device never holds an `examToken`, and
     existing printed cards keep working.
  2. A separate `attendanceToken` delivered to servants. Cleaner long-term (a token whose only power
     is marking attendance), but it means new cards, so it is a printing cost, not just code.
- **The 15 seconds.** The scan path must not wait on the network. When the device is offline the save
  should queue locally and return immediately: `commitQueued` already writes the queue first, so the
  fix is to skip the send attempt when `navigator.onLine === false` and let the retry/backoff do the
  sending. That also fixes the general offline latency, not just scanning.

### 3.6 Pre-save state (drafts)
- One IndexedDB store `drafts`, keyed `(kind, id)`: attendance detection in progress, a distribution
  draft, contest marks, and any open form. Written debounced on change, cleared on a successful save.
- The exam draft is the model that already works; this generalises it.
- Drafts are local only, never uploaded, and dropped on sign-out with the queue's own rules (nothing
  deleted without the user's request or a verified copy).

### 3.7 Open polish items (recorded, not built)

- **A refused save should reopen the edit with the user's text.** Today the dialog closes and the typed
  text lives only in the rejected list, where the user has to find it. Better: after a refusal, reopen
  the form with their values and the server's reason beside the field in dispute. Recorded 21 Dec 2026
  on the owner's instruction — polish, not a defect, and not to be built until the stage closes.

## 4. What I need from the owner before writing code

1. Go-ahead for the migration, and a window: it changes `kt_apply`'s return type and adds triggers to
   five tables.
2. QR: option 1 (server-side resolution, no reprint) or option 2 (attendance token, reprint). I
   recommend 1 now, 2 when cards are next printed anyway.
3. Whether admin-vs-admin review is wanted as a screen of its own or inside the existing rejected
   card. I would put it in the existing card, one row per conflict.

## 5. Order of work once approved

1. Migration + `kt__apply` conflict reporting + the client carrying `baseRev`/`markedAt` (one batch,
   behind a version gate so an old client keeps working).
2. Attendance policy and the delete-vs-edit refusals, with the review rows.
3. QR: offline-fast save, then the token resolution.
4. Settings split, then drafts.

Each step lands with a gate check that fails when the conflict is resolved silently, proven red first.
