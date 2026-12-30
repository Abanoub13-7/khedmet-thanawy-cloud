# Two checks that need a note: the return resync, and the return reload

Written 29 Dec 2026, next to I462–I466. Everything here is about a check that can pass
while measuring the wrong thing, which is the failure mode this gate exists to prevent.

## I462 — the observation window must be shorter than the backoff it is racing

The check: a servant returns to the app with an edit waiting on the device, and the edit must
reach the server without a tap on «حاول الآن». The confound: `data-service.js` retries a failed
send on its own timer, so a send inside the observation window could come from the timer and the
check would be green while measuring the retry, not the return.

That was originally handled by timing alone — the case waits until `retryTries >= 2`, which
leaves the next automatic attempt at `BACKOFF_MS[2]` = 15,000 ms, and then observes for a few
seconds. Sound, but the relation was invisible and unasserted: change the backoff and the check
keeps passing, now measuring the timer.

So the relation is asserted:

- the case reports its observation window (`WINDOW_MS = 4000`, and the poll loop is derived from
  it rather than from a bare count);
- the step reads `BACKOFF_MS` out of `data-service.js`, takes the entry for the `tries` it
  actually observed at the moment of the return, and requires that entry to be **greater than**
  the window;
- both numbers are in the check's detail: `nextTimerMs` and `windowMs`.

Both mutations, for the record:

| mutation | result |
|---|---|
| remove `retry(true)` from save-state's `onReturn` | I462 red — nothing is sent on the return |
| `BACKOFF_MS[2]` 15000 → 3000 | I462 red on `timerOutsideWindow`, everything else unchanged |

The second is the one that keeps the first meaningful. Without it, the first mutation's red only
proves that *something* sends, not that the return does.

## I463–I466 — the reload guards

`cloud-auth.js` now reloads a page that booted from a saved copy when it comes back to the
foreground with the network reachable, because the `online` event that was supposed to do it can
be lost while the app is in the background. Four checks, one per property:

| check | property | mutation that turns it red |
|---|---|---|
| I463 | it reloads, and what another device changed is on screen | remove the return hook (this is also the pre-fix state) |
| I464 | it does not reload with ops queued; the queue goes up instead | remove the pending-ops guard |
| I465 | it does not reload with a draft or an open dialog | remove the draft guard; remove the dialog guard (separately) |
| I466 | it reloads once, not in a loop | remove the once-per-page flag |

I466 is the one that matters most. A reload that lands back on a saved copy is still
`from-snapshot` and still "online", so without the flag it reloads again. That is not
hypothetical: a stub that made the client's auth state disagree with `getSession()` produced
**37 navigations in 14 seconds** while this work was being done, with no exception and nothing in
the console. The guard is a `sessionStorage` flag set before reloading and cleared only by a real
online boot.

## Booting the app against a fake cloud, and two git traps

The recipe that works is in `/workspace/FAKE-CLOUD-BOOT.md` for the session that wrote it; the
parts that belong in the repository:

- **Seed a real session, never stub `getSession()`.** A client whose auth state says signed-out
  while `getSession()` says signed-in makes `cloud-auth.js` see `SIGNED_OUT`, call `hardReload()`,
  and loop. Put the session in `sb-<projectRef>-auth-token` in localStorage before the page
  scripts run and override nothing.
- **Table reads must answer with an array.** `/rest/v1/<table>` is PostgREST; `db.js:232` does
  `(r.data || []).map(...)`. Answering a table read with `{}` fails the boot with
  «فشلت العملية ولم يُحفظ أي تغيير. [(r.data || []).map is not a function]», which points at the
  transaction rather than at the fake.
- **Assert the navigation count.** A boot that reloads itself returns a page, answers requests and
  throws nothing; `page.on('framenavigated')` is the only cheap signal. Two is normal (the goto
  and the app's own reload); tens is a loop.
- **`git status` lies in this checkout.** The stat cache hides edited files — the same problem
  `tools/gate/check-version-unified.mjs` describes in its own header. A version bump can be
  invisible to `git status` and to `git add`, so a patch built from the diff silently omits it.
  `touch` the files, then `git add -A`, then check the diff stat before trusting it.
- **`git checkout -- <file>` restores the staged copy, not HEAD.** After any `git add`, a revert
  puts back what you staged, not what you started from — so a mutation run can silently undo the
  change you were testing. Use `git checkout HEAD -- <file>`, and keep a copy of the fixed file
  somewhere else before mutating.
