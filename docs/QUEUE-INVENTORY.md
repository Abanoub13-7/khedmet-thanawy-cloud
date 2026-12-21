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
| B3 | settle, `clearCorrupt` | `corruptBlocked`, `corruptInfo` | whatever is in place **in both stores** right now | it re-reads localStorage and consults `idbQueueCorrupt`; the block stays closed while an IDB corruption is unresolved, and opens in the same call that clears it | I135, I136, I138 |
| B4 | merge read-back | releases the localStorage source | the merged queue is fully in IndexedDB | op count, per-op fingerprint and seq must match exactly; a partial write keeps the source and reports the failure | I139 |
| B5 | upload release | removes the queue bytes | the send succeeded | the send's own `sent` list drives the release; the log records `uploaded` | I130 |
| B6 | `dropPending` | clears queue and rejected records | the user asked | `userAsked`, logged | I131, I132 |
| B7 | `setAccountScope` | clears the in-memory rejected list, corrupt flags and storage flags | the account scope changed | it clears on every change, and I89 checks the second account sees none of the first one's state | I89 |
| B8 | sign-out | nothing | — | the dialog reports the pending count from `pendingInfo()` | I82 |
| B9 | snapshot write (`saveSnapshot`) | writes the cold-open copy and `snapshotState` | a load or a commit happened | `snapshotSave` returns `ok` and `snapshotState` only moves on success — but **both callers swallow a failure**, so a stale cold-open copy is silent | none (see below) |

## Still unproven

- **B9, the snapshot write.** The decision "the cold-open copy is current" has a proof inside
  `saveSnapshot` (the `ok` from `snapshotSave`), but `init` and `reload` ignore it. Nothing tells the
  user that their offline copy is older than their data, and no check fails when it is. This is the
  one path in either table with no check, and it is deliberate to say so rather than list it as covered.
- **A3/B2, an IDB corruption that appears while the app is already open.** The detection runs in
  `loadQueue`, which runs at open and after a merge. A record that goes corrupt during a session is
  only noticed on the next open.
- **A10/B8, sign-out on a shared device.** Nothing deletes the queue on sign-out by design, and the
  dialog says so; what is unproven is that the *next* account cannot see it — that is guarded by the
  account-scoped keys (`kt-pending-writes-v1:<uid>`) and checked for the unscoped legacy key (I98),
  not by a check on the scoped key of a previous account.
