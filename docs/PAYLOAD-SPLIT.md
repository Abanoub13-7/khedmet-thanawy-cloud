# B2 — payload split

The app shipped one 93 KB document with **70 deferred scripts (661 KB of JS)** that all had to
download and execute before anything rendered, and a service worker that precached **95 files,
2,541 KB** on first open. On a slow phone that is the wait the owner complains about.

This batch splits the payload in two: a **boot set** that is fetched on first paint, and **per-view
modules** that are fetched the first time their view is opened. Nothing is removed and nothing is
rewritten — every file still ships, it just stops being on the critical path.

**What this buys is time to first paint, not bytes.** `KTLoad.afterBoot()` fetches every view's
files in idle time *after* the first paint, so a session still downloads the same app; the device
ends up with everything, later. Every byte figure below is bytes before first paint, and should be
read that way. The honest one-line summary is: the same download, reordered so the first screen
does not wait for the other ten.

## Mechanism

- `lazy.js` (new, eager, ~4 KB) holds the map: view → files. `KTLoad.need(view)` loads them in
  order and resolves when the last one is in; `KTLoad.showLoading` / `showOffline` render the two
  states the user can see. `KTLoad.afterBoot()` fetches the dashboard's own extras in idle time.
- `index.html` now carries **32** scripts instead of 70. The 35 removed ones are exactly the map's
  files; a gate check (I442) fails if the two ever disagree, so a file cannot silently come back.
- `app.js` `go(view)` asks `KTLoad` first: a view whose files are not on the device gets them, then
  renders. The dashboard is the one exception — it renders immediately and its extras (Coptic
  calendar, synaxarium, weekly summary) fill in when they arrive.
- `service-worker.js` precaches the boot set only. Every other file is still cached — the worker
  already caches any same-origin GET at runtime — so a view opened once works offline afterwards.
- Five modules that listen for `kt:ready` (`exam-ui`, `coptic-ui`, `birthday-ui`, `data-hub`,
  `drive-backup`, plus `rounds-ui`, `team-ui`, `weekly-dashboard`, `pdf-loader`) now also run when
  they load *after* that event. A gate check (I442) fails if a lazily loaded module waits for an
  event that has already fired.

## What the split costs

Opening a view for the first time now fetches its files, so the first open of a heavy view is
slower than the second. With no connection, a view that was never opened says so in Arabic instead
of showing an empty screen:

> الشاشة دي لسه ما نزلتش على الجهاز ده. افتحها مرة والنت شغال، وبعد كده هتفتح من غير نت زي باقي الشاشات.

## Measured, same profile on both sides

Both sides served from a local static server under the identical devtools profile
(**400 kbps down/up, 150 ms RTT, CPU 4x, browser cache disabled, no service worker**),
360×640 at dpr 2, same account (`test-admin@khedmet.test`), same harness
(`tools/evidence/harness.mjs`, the B1 instrument). Two cold and two warm runs on the new side,
one of each on the old side.

| | before (`c15c60a`) | after (this branch) |
|---|---|---|
| cold: app ready | **53.8 s** | **30.6 s** (30.67, 30.47) |
| cold: bytes before first paint | **2,474 KB** | **1,314 KB** (1,314, 1,314) |
| cold: requests | 100 | 100 |
| warm: app ready (service worker) | 1.95 s | **1.38–1.90 s** |
| warm: bytes over the network | 0 KB | 0 KB |

Cold is **43% less time to first paint and 47% fewer bytes before first paint**; warm is
unchanged within noise, which is what it should be — the service worker already had everything.
The rest of the files are fetched after paint, so the session total is the same app, later.

The local server does not compress, so both columns are uncompressed: compare the two, not either
one against the Vercel figures in `docs/evidence/2026-12-28/`.

## Offline, proven per view

`tools/evidence/offline-proof.mjs`. For each view: a fresh browser profile, open the app online,
open the view once (that is when its files reach the cache), then **cut the network entirely**
(devtools offline, not a throttle), reload the app, and open the view again.

Result: **11 of 11 views opened offline with the same content they had online** — dashboard,
students, attendance, plans, servants, regularity, outreach, contests, reports, settings,
promotion. Text lengths matched run for run (e.g. dashboard 1208 online and 1208 offline, plans
1323/1323, outreach 1691/1691).

**The case that would have been a blank screen**: a view never opened before the connection went
away. Proven twice, with two different views (contests, then students), in a profile where only the
dashboard had ever loaded: the view shows the Arabic note telling the servant to open it once with
a connection, and shows nothing else. No blank screen, no silent failure.

## Update path, proven

`tools/evidence/update-proof.mjs`. Two builds of the same tree are staged, `2.11.62` and `2.11.63`,
each carrying a marker inside `lazy.js` (`KT_BUILD`). The old build is served, the app is opened
until the service worker is installed and the cache is full, then the server starts serving the new
build on the same origin and the page is reloaded three times. Each load records the document's
version and the modules' marker:

| load | document | modules | caches |
|---|---|---|---|
| 1. old version, first open | 2.11.62 | build-62 | 1 |
| 2. old version, second open | 2.11.62 | build-62 | 1 |
| 3. new version, first reload | 2.11.62 | build-62 | 2 |
| 4. new version, second reload | **2.11.63** | **build-63** | 1 |
| 5. new version, third reload | 2.11.63 | build-63 | 1 |

**No load ever mixed a page from one version with modules from another**, which is the failure the
old cache could have caused. The device runs the old version for exactly one load after a bump —
that is the service worker's deliberate "an old copy draws better than a blank screen" rule — and
then runs the new version, with the old cache gone.

## View-by-view equivalence

Every view was compared against the pre-split build by DOM, not by eye: text length, the full list
of button labels, and the rendered screenshot.

Identical: dashboard, students (including the admin-only «الامتحانات» button), plans, servants,
regularity, outreach (including the rounds tab's buttons), contests, reports, settings, promotion.

**Attendance was the one view that differed, and it is fixed.** It first came out showing the
roster toolbar instead of «0% · تم التسجيل · لا يوجد مخدومون في هذا الكشف», because the ring and
that empty state are drawn by `meetings-pro.js`, which was on the plans map only. With it added to
the attendance map the view is identical to the pre-split build, and the whole eleven-view DOM
comparison comes back with no differences.


## Does the background sweep slow the first minute of use?

`lazy.js` fetches the rest of the map in idle time after the app is ready. On a slow connection that
is a download the servant did not ask for, so it was measured rather than assumed
(`tools/evidence/interaction-cost.mjs`). Same profile as everything else (400 kbps, 150 ms RTT, CPU
4x, cache off), 60 students seeded in memory, the tap made **2.5 s after the app is ready** — the
moment the sweep is mid-flight. Sweep suppressed through `navigator.connection.saveData`, which is
the switch the product itself honours, not a test-only flag.

| | sweep running | sweep suppressed |
|---|---|---|
| open «المخدومون» (tap to rendered) | **510 ms / 559 ms** | **1,159 ms / 1,255 ms** |
| type in the member search (key to painted) | 372 / 302 ms | 282 / 318 ms |
| lazy files fetched before the tap | 29 | 5 |

Two runs each, both shown. The sweep **halves the cost of the first view open** (about 0.5 s instead
of 1.2 s) because the screen's files are already there when the servant taps; the search keystroke is
the same within noise. The cost of the sweep is bandwidth, not responsiveness — and that bandwidth is
what makes the app work offline afterwards.

Decision: the sweep stays on. It is skipped when the device reports save-data, and it runs in idle
time so it never delays first paint.

## Not done in this batch

- The full gate: the static layer is green here (230 checks plus the 5 new I442 ones); the browser
  layer runs last and does not fit inside this sandbox's 120 s command limit, so its verdict comes
  from CI on the PR.
- Nothing merged, no deploy. That decision is the owner's.
