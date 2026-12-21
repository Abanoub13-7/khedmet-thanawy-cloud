# Queue inventory — bytes and decisions

Two tables, one file, so both can be attacked together. Table A lists every path that removes queue
bytes. Table B lists every path that changes queue state, or that decides work is safely stored —
the second table exists because every defect found after the first inventory lived in a state path,
not in a deletion path.

A path is only listed as proven when a named check fails if its proof is missing, and that check was
made red by a mutation aimed at the proof itself.

## A. Paths that remove queue bytes

| # | path | what it removes | authorising condition | what proves it | check |
|---|------|-----------------|-----------------------|----------------|-------|
| A1 | `quarantinePending` (localStorage) | the pending key | the payload does not parse as a queue | the copy is written and read back byte-equal; a failed copy blocks every delete | I128 |
| A2 | `loadQueue` merge, success | the localStorage pending key | the merged queue is in IndexedDB | count + per-op fingerprint + seq read back from IDB; blocked when a copy failed | I114, I139 |
| A3 | `loadQueue`, corrupt IndexedDB record | nothing (it copies out first) | the record is not a queue shape | the side copy is written under the pending-key namespace and read back; if it fails, nothing is overwritten | I129, I137 |
| A4 | confirmed send, localStorage | the pending key | the send returned success | release is logged as `uploaded` with `verified`; a failed send leaves the bytes | I130 |
| A5 | confirmed send, IndexedDB | the queue record | the send returned success | same gate, same log | I130 |
| A6 | `dropPending` | pending keys, rejected and dropped records | an explicit user request | `userAsked`; a bare call removes nothing and is logged as a refusal | I131, I132 |
| A7 | `clearLegacyQueue` (settings) | the unscoped legacy key and its copies | the user pressed clear | `userAsked` | I132 |
| A8 | `discardCorruptInPlace` (settings) | the corrupt pending key | the user pressed discard, after they can download it | `userAsked` | I132 |
| A9 | `clearCorrupt` | the quarantined copies, both namespaces | the user pressed clear | `userAsked`; a bare call removes nothing and is logged | I133, I137 |
| A10 | sign-out, role change | nothing | — | the queue stays on the device and the dialog says so | I82 |

Every one of these goes through `releaseQueueBytes`, and check I134 enforces that by grepping the file
for removals outside it.

## B. Paths that change queue state, or decide work is stored

| # | path | what it changes | authorising condition | what proves it | check |
|---|------|-----------------|-----------------------|----------------|-------|
| B1 | quarantine, localStorage | copies the bytes out, then removes the original | the payload does not parse | copy read back byte-equal before the original is released | I128 |
| B2 | quarantine, IndexedDB | copies the record out, sets `idbQueueCorrupt` | the record is not a queue shape | copy read back equal, in the namespace `corruptKeys()` lists; a failed copy leaves the record untouched and blocked | I129, I137 |
| B2b | the same inspection, run while the app is open | `idbQueueCorrupt`, `corruptBlocked`, `corruptInfo` | **every flush, whatever the cache holds**, not only at open (the earlier claim that this covered the write path was wrong) | the record is read and classified; a corrupt one is copied out, blocked and never overwritten | I142 |
| B2c | `persistQueue`, before any `queueSet` | refuses the write over an unclassified record | a record already exists in IndexedDB | the record is read and classified first; if it is corrupt the bytes are copied out, saving stops, and nothing is written over them | I146 |
| B3 | settle, `clearCorrupt` | `corruptBlocked`, `corruptInfo` | whatever is in place **in both stores** right now | it re-reads localStorage and consults `idbQueueCorrupt`; the block stays closed while an IDB corruption is unresolved, and opens in the same call that clears it | I135, I136, I138 |
| B4 | merge read-back | releases the localStorage source | the merged queue is fully in IndexedDB | op count, per-op fingerprint and seq must match exactly; a partial write keeps the source and reports the failure | I139 |
| B5 | upload release | removes the queue bytes | the send succeeded | the send's own `sent` list drives the release; the log records `uploaded` | I130 |
| B6 | `dropPending` | clears queue and rejected records | the user asked | `userAsked`, logged | I131, I132 |
| B7 | `setAccountScope` | clears the in-memory rejected list, the corrupt flags (**including `idbQueueCorrupt`**), the storage flags, the snapshot state, and the queue cache; bumps the scope generation | the account scope changed | the flag is cleared at the switch itself, before any later load could hide it; the queue cache is dropped and the new account's own key is loaded; a second account cannot read, upload or delete the first one's queue | I89, I143, I150 |
| B8 | sign-out | nothing | — | the dialog reports the pending count from `pendingInfo()` | I82 |
| B9 | snapshot write (`snapshotAttempt` → `saveSnapshot`) | writes the cold-open copy, `snapshotState`, and `snapshotError` | a load or a commit happened, and the account scope has not changed while it was in flight | `snapshotSave` returns `ok` after reading the record back; the rotation to `prev` only copies a record that is itself good; on failure the callers record `snapshotError`, tell the user once, and keep working on the server as the truth; a result that arrives after a scope change is discarded | I141 |

## The choke point

Three decisions now go through one function, `decide(kind, proof, detail)`, with the proof as a
required argument: `stored` (a write landed), `removed` (bytes may go), `unlocked` (the corrupt
block may open, on a fresh classification). A decision without its proof is refused and logged, and
`decisionTrace()` is what the checks read. The call sites are `persistQueue`, `loadQueue` (the merge
unlock), `snapshotAttempt`, `releaseQueueBytes` and `clearCorrupt`. `setAccountScope` is **not** one of them: it drops the
previous account's state rather than deciding anything about a record, and asserting an unlock there
was exactly the constant-proof defect I149 now catches.
I148 proves a decision without its proof is refused; I149 proves no call site can satisfy it with a
constant, for every kind: the proof must be an inline object and at least one of its values must be
computed from a read. A proof made only of literals (`{ok: true, from: 'read-back'}`) is refused, and
so is a proof held in a variable.

## The scope rule

Every async path that reads or writes the queue takes a ticket on entry — the scope generation and
the two keys — and re-checks it after every await before any write or cache assignment; if the
generation moved, the operation is refused rather than writing one account's work under another.
`scopeTicket()` / `scopeStill()` / `afterScope()` are the helpers.

I152 is the rule rather than a list: it discovers the async functions that read or write the queue,
requires a ticket on entry, a re-check (or `afterScope`) after every await, and forbids re-deriving
the key (`pendingKey()`/`queueKey()`) after entry. Functions that legitimately sit outside the rule
(`scopeTicket` itself, `setAccountScope`, the synchronous readers and writers, the retry timer, the
boot paths) are named in the check with the reason each is outside it; an unnamed function that
touches the queue fails the check.

The behavioural checks switch the account at one named await boundary each and assert zero effect on
the other account and that A's ops stay in A's record: I151 (first read), I153 (merge write), I154
(verify read), I155 (persist classification, including where the quarantine copy is written), I157
(the deferred clear), I158 (the send, with a permanent rejection), I159 (the snapshot boot, during
its queue load) and I160 (the boot in `init`, before its pending send).

The discovery covers functions however they are declared (`function`, `async function`,
`const x = async`) and treats a queue *read* or a corruption/storage/loaded flag as touching the
queue, not only a write. The allow list holds **six** entries, and every one is evaluated on each
run with its predicate — none of them is a written sentence:

- `scopeTicket`, `readPending`, `writePending`, `dropPending`: their body must contain no `await`
  **and** no call to an async helper without one (a fire-and-forget call to a self-ticketed helper
  such as `persistQueue` or `flushPending` is allowed, because the ticket is taken at the call
  itself). Adding `commit();` to `readPending` fails the check.
- `setAccountScope`: `scopeGen++` and `accountScope = next` must sit at statement level in the body —
  brace depth one, no `if`/`for`/`while`/`?`/`&&` on the line. Putting the bump inside
  `if (false) { … }`, on one line or on three, fails the check.
- `scheduleRetry`: its only queue touch must be a call to `flushPending`, which takes its own ticket;
  the check verifies the body contains no direct queue write.

`init` and `initFromSnapshot` are inside the rule, not exempt.

`tools/gate/check-version-unified.mjs` is a step in the gate itself (`L0 version`, V1 for the
working tree and V2 for `HEAD`), so a non-unified tree fails CI on the push, whatever the pusher's
local hooks; `tools/gate/install-hooks.sh` installs the same script as an optional pre-push hook for
local convenience. It reads the four version sources and refuses when they disagree. It exists because a commit went out with `VERSION` still
at the previous number: this filesystem's stat cache hid the bumped files from `git status`, so the
version gate has to read the files, not the index. I161 proves it fails on a stale service-worker
version, a stale about line and a missing `APP_VERSION`.

## A note on the shape of these decisions

Table B is a list of decisions, and three of the defects in this family came from the same move:
a decision was taken and the proof that it happened was swallowed, assumed, or checked for shape
instead of completeness. That is why the choke point above now exists: the proof is an argument, not
a habit.

## Still unproven

- **The snapshot proof is weaker than a content comparison.** `snapshotSave` verifies the stored
  snapshot by `at`, `role`, `dataVersion` and the per-store counts — not by comparing the stored
  rows with the rows it meant to write. It is recorded here as weaker rather than claimed as a
  content proof.
- **A corruption that appears while the app is idle and never writes or flushes again.** It is
  caught before every flush and before every write (B2b, B2c), so nothing can overwrite it unnoticed,
  but a session that sits idle and is then closed is only classified at the next open. It cannot lose
  work in that window — nothing writes — but it is not proven by a check.
- **A failed snapshot on a device that then goes offline.** The user is told the device copy could
  not be saved, and the server is the truth while they are online; what the cold open shows after a
  failed snapshot and then losing the network is not covered by a check.
