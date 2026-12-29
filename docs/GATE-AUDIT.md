# The gate's own trustworthiness

A check that can be satisfied by the commit it guards is not a gate. Tonight produced five
separate instances of that class, so this file records the question, the method, and what has
actually been examined. Where a check is only examined by reading it, that is said.

## The question, asked of every check

> Can this check pass while the behaviour it guards is broken, or while the change it forbids is
> present?

Three ways the answer is yes, all seen tonight:

1. **It reads source text.** The check looks for a name, a string or a declaration, so a flag that
   is set in the wrong place, or a call that does nothing, passes. Example: I456 looked for
   `durable[` and a `postMessage`, so a flag named `sent`, set after the send, walked past it.
2. **It can be regenerated into agreement.** The check compares the tree against a file the same
   commit writes. Example: the old I9 compared hashes against `tools/gate/shell-manifest.json`,
   which `--update-manifest` rewrites — so a shell file could change at the old VERSION and the
   check would pass.
3. **It does not run where it is invoked.** A check can be right, wired, and still never execute:
   the file it lives in is excluded from the environment that calls it, the workflow step is
   missing, or the layer is referenced only by its own header. Tonight's example: a `buildCommand`
   calling a script under `/tools`, which `.vercelignore` removes before the build runs.
4. **Its assertion cannot fail.** Two values that are never equal in the same format, or a count
   that hides a swap. Example: the first version of the install test compared absolute
   `'/students-ui.js'` against a bare `'students-ui.js'`, and a count of 61 against 61, so a lazy
   file could be precached and a shell file dropped in the same run.

## Method

- For each check: what does it read — the artifact, a source file, a name, or a file the same
  commit can rewrite? Then: what mutation would leave it green?
- Where a mutation leaves it green, the check becomes behavioural (runs the real code against a
  fake) or is relabelled to say what it actually reads.
- A relabel is a real outcome, not a consolation: "source text: the call, not what showOffline
  shows" stops the next person trusting it wrongly.

## Examined and fixed (this batch and the two before it)

| check | what it read | why that was not enough | now |
|---|---|---|---|
| I9 (manifest hash) | `shell-manifest.json` | the same commit can regenerate it | **new check**: compares HEAD against the **merge-base with main**; if VERSION is unchanged, no covered file may differ. The manifest check stays, but it is no longer the only one |
| I9 (coverage) | SHELL + index + worker | the lazy view files and student.* live in the same version-tied cache | covered set now includes the lazy map's files and `student.{html,js,css}` |
| I446 | SHELL list vs index.html | passes while the install loop drops files | runs `sw-install.test.mjs`: fires install against a fake cache, requires the requested set to equal SHELL and to contain no lazy file, and requires the files to land in the **named** cache |
| I456 | source text (`durable[`) | a flag named `sent` set after the send passed it | I457 runs lazy.js against a fake controller: open, two controllerchanges, a post every time |
| I453 | wiring strings | a wrong message type would still match | relabelled: the behaviour is I457 |
| I454 | `VIEW_FILES` regex | a regex is not a refusal | relabelled: the refusals are I455, which runs the worker against hostile messages |
| I448 / I449 | call-site arguments | a fallback that does nothing still matches | relabelled, and both now name I450/I451 as the behavioural pair that clicks the real buttons |
| I452 | working file | the working tree can lie; the blob cannot | reads the committed blob, every tracked file, NUL and UTF-8, plus size checks for assets |

## The external detector

`tools/gate/check-deployed.mjs` asks the live site what it is serving. If the deployed bundle
claims the same VERSION as this tree, its bytes must match. A fetch error never fails anything, and
it is a **detector, not a net**: it reports after a deploy rather than blocking one. A blocker that
depends on a network call and on a file existing in the build environment can freeze a release; a
detector that is wrong costs a notification.

It is not wired into the build path. `.vercelignore` lists `/tools`, and Vercel applies that before
running a build command — so a `buildCommand` calling this script would fail every deploy with
MODULE_NOT_FOUND, including a hotfix. The version rule that *is* enforced lives in the gate (I9).

## Caveats, written down with the design

- **A shallow clone is handled by the check itself.** It fetches `origin main`, then `--unshallow`,
  then `--deepen=500`, and only a fetch that fails makes it fail — no checkout setting to remember.
- **Squashed merges are fine.** The merge-base is the base commit of the PR, which survives a
  squash; the check does not care which commit introduced the version.
- **A force-push rewrites history**, and there the external deploy check is the net.
- **A bump followed by further commits in the same PR is green**, which is intended: the version
  differs from the merge-base, so everything that moved moved with a bump.

## Not examined yet

The suite registers **245 static checks**. Three of them run behaviour rather than reading text:
I446 (fires the worker's install against a fake cache), I455 (runs the worker against hostile
messages) and I457 (runs lazy.js against a fake controller). Two more read the artifact or history
rather than source text: I452 (the committed blob) and I9 (the merge-base). Everything else in the
245 is source text or structure. This file records the ones examined tonight; the rest have been
read for their class but not individually mutated. The next
pass takes them by category — precache and version, lazy loading, offline paths, data writes —
and writes a row per check, including the rows where the answer is that the check is fine.
Recording "fine" is the point: a gate nobody has audited is a gate everyone over-trusts.
