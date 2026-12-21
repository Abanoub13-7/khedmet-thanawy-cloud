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
| B2b | the same inspection, run while the app is open | `idbQueueCorrupt`, `corruptBlocked`, `corruptInfo` | the queue looks empty but the store is IndexedDB — checked before every flush, not only at open | the record is read and classified; a corrupt one is copied out, blocked and never overwritten | I142 |
| B3 | settle, `clearCorrupt` | `corruptBlocked`, `corruptInfo` | whatever is in place **in both stores** right now | it re-reads localStorage and consults `idbQueueCorrupt`; the block stays closed while an IDB corruption is unresolved, and opens in the same call that clears it | I135, I136, I138 |
| B4 | merge read-back | releases the localStorage source | the merged queue is fully in IndexedDB | op count, per-op fingerprint and seq must match exactly; a partial write keeps the source and reports the failure | I139 |
| B5 | upload release | removes the queue bytes | the send succeeded | the send's own `sent` list drives the release; the log records `uploaded` | I130 |
| B6 | `dropPending` | clears queue and rejected records | the user asked | `userAsked`, logged | I131, I132 |
| B7 | `setAccountScope` | clears the in-memory rejected list, corrupt flags, storage flags **and the queue cache** | the account scope changed | the queue cache is dropped and the new account's own key is loaded; the second account cannot read, upload or delete the first one's queue | I89, I143 |
| B8 | sign-out | nothing | — | the dialog reports the pending count from `pendingInfo()` | I82 |
| B9 | snapshot write (`snapshotAttempt` → `saveSnapshot`) | writes the cold-open copy, `snapshotState`, and `snapshotError` | a load or a commit happened | `snapshotSave` returns `ok`; on failure the callers record `snapshotError`, tell the user once that the device copy could not be saved, and keep working on the server as the truth | I141 |

## A note on the shape of these decisions

Table B is a list of decisions, and three of the defects in this family came from the same move:
a decision was taken and the proof that it happened was swallowed, assumed, or checked for shape
instead of completeness. There should probably be one place that decides "this was stored", the way
`releaseQueueBytes` decides "these bytes may go" — one function that takes the proof as an argument
and refuses the decision without it, rather than each caller remembering to check. That is a design
change, not a fix, so it is written down here rather than built now.

## Still unproven

- **A corruption that appears between two flushes.** It is now caught before every flush and at open
  (B2b), but a corrupt record that appears while the app is idle and never flushes again is only seen
  at the next open. I do not think that can lose work — the bytes are still on disk and nothing
  overwrites them until a write is attempted — but it is not proven.
- **A failed snapshot on a device that then goes offline.** The user is told the device copy could
  not be saved, and the server is the truth while they are online; what the cold open shows after a
  failed snapshot and then losing the network is not covered by a check.
