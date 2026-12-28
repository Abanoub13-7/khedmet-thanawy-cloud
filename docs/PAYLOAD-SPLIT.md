# B2 — payload split

The app shipped one 93 KB document with **70 deferred scripts (661 KB of JS)** that all had to
download and execute before anything rendered, and a service worker that precached **95 files,
2,541 KB** on first open. On a slow phone that is the wait the owner complains about.

This batch splits the payload in two: a **boot set** that is fetched on first paint, and **per-view
modules** that are fetched the first time their view is opened. Nothing is removed and nothing is
rewritten — every file still ships, it just stops being on the critical path.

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
(**400 kbps down/up, 150 ms RTT, CPU 4x, browser cache disabled, no service worker**), three runs
each, medians of one run per side recorded here. Same account (`test-admin@khedmet.test`), same
harness (`tools/evidence/harness.mjs`, the B1 instrument), same viewport (360×640, dpr 2).

| | before (`c15c60a`) | after (this branch) |
|---|---|---|
| cold: app ready | **53.9 s** | **30.5 s** |
| cold: settled | 55.1 s | 31.9 s |
| cold: bytes over the network | **2,474 KB** | **1,313 KB** |
| warm: app ready (service worker) | 2.14 s | 1.38–2.24 s |

The local server does not compress, so both columns are uncompressed: compare the two, not either
one against the Vercel figure in `docs/evidence/2026-12-28/`.

## View-by-view equivalence

Every view was compared against the pre-split build by DOM, not by eye: text length, the full list
of button labels, and the rendered screenshot.

Identical: dashboard, students (including the admin-only «الامتحانات» button), plans, servants,
regularity, outreach (including the rounds tab's buttons), contests, reports, settings, promotion.

**One view differs and is not yet explained: attendance.** With the same empty test account the
pre-split build shows «0% · تم التسجيل · لا يوجد مخدومون في هذا الكشف», and the split build shows
the roster toolbar («كشف أولى ثانوي · ابدأ جولة من الغائبين · الكل حاضر»). The view is rendered
twice (once at boot, once after its modules arrive) and the second pass lands in a different state.
That must be resolved before this is a PR.

## Not done yet

- The offline proof per view (visited once online, then opened with no network) — built, not yet run.
- The update-path proof (old cache + new version) — not built.
- PR: not opened. Nothing merged.
