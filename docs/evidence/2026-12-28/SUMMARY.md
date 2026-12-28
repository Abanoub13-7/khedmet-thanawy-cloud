# B1 evidence — measured numbers

Generated 2026-12-28T10:46:55.949Z against https://khedmet-thanawy-cloud.vercel.app/ with 159.0.8154.58.
Account: `test-admin@khedmet.test` (role test_admin). Read-only: the harness navigates and renders, it never submits.
App version served: `v1-2.11.61-cloud`.

## How the numbers were produced

- Network and CPU are set through the browser devtools protocol, not estimated.
- **cold** — cold: first open, nothing cached, no service worker: 400 kbps down, 400 kbps up, 150 ms RTT, CPU throttled 4x, browser cache disabled.
- **warm** — warm: service worker + IndexedDB already populated: 1638 kbps down, 800 kbps up, 100 ms RTT, CPU throttled 4x, browser cache enabled.
- "ready" = the moment the app sets `__ktAppReady` (data loaded, first view rendered).
- "settled" = the last DOM mutation in the active view, plus a 400 ms quiet window.
- "transfer" is bytes over the network as the browser reports them. **0 KB means every file came from the
  service-worker cache**: the bytes are not sent again, but they are still parsed and run.
- Per-view numbers are the in-app render of that view after boot (`go(view)` to first paint).
  All eleven views ship in one document, so there is no separate network load per view.

## Boot

| viewport | profile | runs | ready (median) | settled (median) | transfer | requests | long tasks |
|---|---|---|---|---|---|---|---|
| phone 360×640 | cold | 3 | 20.18 s | 21.34 s | 858 KB | 99 | 3 |
| phone 360×640 | warm | 3 | 1.62 s | 2.77 s | 0 KB | 99 | 3 |
| tablet 768×1024 | cold | 3 | 20.15 s | 21.32 s | 858 KB | 99 | 3 |
| tablet 768×1024 | warm | 3 | 2.05 s | 3.27 s | 0 KB | 99 | 3 |
| desktop 1280×800 | cold | 3 | 20.12 s | 21.32 s | 858 KB | 99 | 4 |
| desktop 1280×800 | warm | 3 | 2.13 s | 3.40 s | 0 KB | 99 | 3 |

### Every boot run, as measured

| viewport | profile | run | DCL | load | ready | settled | transfer KB | requests | SW | watchdog banner |
|---|---|---|---|---|---|---|---|---|---|---|
| phone | cold | 1 | 18.98 s | 19.03 s | 20.24 s | 21.41 s | 858 | 99 | yes | no |
| phone | cold | 2 | 19.09 s | 19.15 s | 20.18 s | 21.34 s | 858 | 99 | yes | no |
| phone | cold | 3 | 18.88 s | 18.94 s | 19.59 s | 20.83 s | 876 | 99 | yes | no |
| phone | warm | 1 | 1.15 s | 1.20 s | 2.01 s | 3.16 s | 0 | 99 | yes | no |
| phone | warm | 2 | 1.18 s | 1.24 s | 1.61 s | 2.77 s | 0 | 99 | yes | no |
| phone | warm | 3 | 1.20 s | 1.26 s | 1.62 s | 2.77 s | 0 | 99 | yes | no |
| tablet | cold | 1 | 18.97 s | 19.04 s | 20.32 s | 21.71 s | 858 | 99 | yes | no |
| tablet | cold | 2 | 18.97 s | 19.03 s | 19.62 s | 20.87 s | 876 | 99 | yes | no |
| tablet | cold | 3 | 19.05 s | 19.09 s | 20.15 s | 21.32 s | 858 | 99 | yes | no |
| tablet | warm | 1 | 1.13 s | 1.19 s | 1.75 s | 3.14 s | 0 | 99 | yes | no |
| tablet | warm | 2 | 1.45 s | 1.51 s | 2.05 s | 3.27 s | 0 | 99 | yes | no |
| tablet | warm | 3 | 1.50 s | 1.57 s | 2.23 s | 3.38 s | 0 | 99 | yes | no |
| desktop | cold | 1 | 18.99 s | 19.07 s | 20.24 s | 21.39 s | 858 | 99 | yes | no |
| desktop | cold | 2 | 18.86 s | 18.91 s | 19.85 s | 21.07 s | 876 | 99 | yes | no |
| desktop | cold | 3 | 18.93 s | 18.97 s | 20.12 s | 21.32 s | 858 | 99 | yes | no |
| desktop | warm | 1 | 1.21 s | 1.27 s | 2.13 s | 3.56 s | 0 | 99 | yes | no |
| desktop | warm | 2 | 1.46 s | 1.51 s | 2.05 s | 3.21 s | 0 | 99 | yes | no |
| desktop | warm | 3 | 1.65 s | 1.72 s | 2.23 s | 3.40 s | 0 | 99 | yes | no |

## Per-view render (after boot)

| view | phone first open | tablet first open | desktop first open | phone re-open | tablet re-open | desktop re-open |
|---|---|------|------|---
| dashboard | 19 ms | 19 ms | 22 ms | 22 ms | 29 ms | 30 ms |
| students | 34 ms | 43 ms | 55 ms | 42 ms | 31 ms | 29 ms |
| attendance | 38 ms | 23 ms | 28 ms | 34 ms | 30 ms | 35 ms |
| plans | 28 ms | 34 ms | 30 ms | 29 ms | 34 ms | 34 ms |
| servants | 31 ms | 37 ms | 28 ms | 26 ms | 27 ms | 33 ms |
| regularity | 26 ms | 37 ms | 38 ms | 32 ms | 30 ms | 34 ms |
| outreach | 32 ms | 34 ms | 24 ms | 31 ms | 30 ms | 37 ms |
| contests | 30 ms | 25 ms | 32 ms | 31 ms | 31 ms | 30 ms |
| reports | 54 ms | 30 ms | 30 ms | 30 ms | 32 ms | 37 ms |
| settings | 31 ms | 32 ms | 29 ms | 58 ms | 39 ms | 36 ms |
| promotion | 28 ms | 57 ms | 28 ms | 18 ms | 25 ms | 26 ms |

## Screenshots, and what each one shows

Folders ending in `-nobanner` were taken with the test-account banner hidden by CSS.
That banner belongs to the test account, not to the owner, and at 1280 px wide it
sits on top of the sidebar, so the honest desktop picture needs it out of the way.
Everything else in those shots is untouched.

Counted from the DOM at the moment of the shot, not written from memory.

| viewport | view | starts with | text chars | table rows | cards | buttons | empty state | file |
|---|---|---|---|---|---|---|---|---|
| phone | dashboard | كنيسة الملكة والأنبا إبرام · التحدي خدمة ثانوي | 1708 | 0 | 3 | 15 | yes | `shots/phone/dashboard.png` |
| phone | students | قاعدة بيانات الخدمة المخدومون ابدأ بإضافة أول مخدوم | 510 | 0 | 0 | 22 | yes | `shots/phone/students.png` |
| phone | attendance | الاجتماعات تسجيل الحضور اضغط حالة المخدوم مباشرة، أو | 715 | 0 | 0 | 20 | yes | `shots/phone/attendance.png` |
| phone | plans | تنظيم الاجتماعات الاجتماعات الاجتماع كيان واحد: بياناته وتوزيعة | 1321 | 0 | 0 | 32 | no | `shots/phone/plans.png` |
| phone | servants | فريق الخدمة إدارة الخدام سجّل الخدام ليظهروا في | 261 | 0 | 0 | 1 | yes | `shots/phone/servants.png` |
| phone | regularity | تحليل الحضور متابعة الانتظام يعتمد فقط على الاجتماعات | 550 | 0 | 0 | 8 | no | `shots/phone/regularity.png` |
| phone | outreach | رسائل فردية خاصة التواصل والافتقاد اختر المخدومين واكتب | 1678 | 0 | 0 | 17 | yes | `shots/phone/outreach.png` |
| phone | contests | منافسة بين المخدومين المسابقات نقط المخدومين بتتحسب من | 241 | 0 | 0 | 1 | yes | `shots/phone/contests.png` |
| phone | reports | متابعة الانتظام التقارير ملخص الحضور والغياب حسب الفترة، | 796 | 0 | 0 | 5 | no | `shots/phone/reports.png` |
| phone | settings | إعدادات التطبيق الإعدادات الحساب الحساب مسجل دخول: test-admin@khedmet.test | 2466 | 0 | 0 | 25 | yes | `shots/phone/settings.png` |
| phone | promotion | مرة واحدة في السنة ترقية السنة الترقية بتنفّذ | 1243 | 0 | 0 | 1 | yes | `shots/phone/promotion.png` |
| tablet | dashboard | كنيسة الملكة والأنبا إبرام · التحدي خدمة ثانوي | 1708 | 0 | 3 | 15 | yes | `shots/tablet/dashboard.png` |
| tablet | students | قاعدة بيانات الخدمة المخدومون ابدأ بإضافة أول مخدوم | 518 | 0 | 0 | 22 | yes | `shots/tablet/students.png` |
| tablet | attendance | الاجتماعات تسجيل الحضور اضغط حالة المخدوم مباشرة، أو | 715 | 0 | 0 | 20 | yes | `shots/tablet/attendance.png` |
| tablet | plans | تنظيم الاجتماعات الاجتماعات الاجتماع كيان واحد: بياناته وتوزيعة | 1321 | 0 | 0 | 32 | no | `shots/tablet/plans.png` |
| tablet | servants | فريق الخدمة إدارة الخدام سجّل الخدام ليظهروا في | 261 | 0 | 0 | 1 | yes | `shots/tablet/servants.png` |
| tablet | regularity | تحليل الحضور متابعة الانتظام يعتمد فقط على الاجتماعات | 550 | 0 | 0 | 8 | no | `shots/tablet/regularity.png` |
| tablet | outreach | رسائل فردية خاصة التواصل والافتقاد اختر المخدومين واكتب | 1678 | 0 | 0 | 17 | yes | `shots/tablet/outreach.png` |
| tablet | contests | منافسة بين المخدومين المسابقات نقط المخدومين بتتحسب من | 241 | 0 | 0 | 1 | yes | `shots/tablet/contests.png` |
| tablet | reports | متابعة الانتظام التقارير ملخص الحضور والغياب حسب الفترة، | 796 | 0 | 0 | 5 | no | `shots/tablet/reports.png` |
| tablet | settings | إعدادات التطبيق الإعدادات الحساب الحساب مسجل دخول: test-admin@khedmet.test | 2466 | 0 | 0 | 25 | yes | `shots/tablet/settings.png` |
| tablet | promotion | مرة واحدة في السنة ترقية السنة الترقية بتنفّذ | 1243 | 0 | 0 | 1 | yes | `shots/tablet/promotion.png` |
| desktop | dashboard | كنيسة الملكة والأنبا إبرام · التحدي خدمة ثانوي | 1724 | 0 | 3 | 15 | yes | `shots/desktop-nobanner/dashboard.png` |
| desktop | students | قاعدة بيانات الخدمة المخدومون ابدأ بإضافة أول مخدوم | 518 | 0 | 0 | 22 | yes | `shots/desktop-nobanner/students.png` |
| desktop | attendance | الاجتماعات تسجيل الحضور اضغط حالة المخدوم مباشرة، أو | 715 | 0 | 0 | 20 | yes | `shots/desktop-nobanner/attendance.png` |
| desktop | plans | تنظيم الاجتماعات الاجتماعات الاجتماع كيان واحد: بياناته وتوزيعة | 1321 | 0 | 0 | 32 | no | `shots/desktop-nobanner/plans.png` |
| desktop | servants | فريق الخدمة إدارة الخدام سجّل الخدام ليظهروا في | 261 | 0 | 0 | 1 | yes | `shots/desktop-nobanner/servants.png` |
| desktop | regularity | تحليل الحضور متابعة الانتظام يعتمد فقط على الاجتماعات | 550 | 0 | 0 | 8 | no | `shots/desktop-nobanner/regularity.png` |
| desktop | outreach | رسائل فردية خاصة التواصل والافتقاد اختر المخدومين واكتب | 1678 | 0 | 0 | 17 | yes | `shots/desktop-nobanner/outreach.png` |
| desktop | contests | منافسة بين المخدومين المسابقات نقط المخدومين بتتحسب من | 241 | 0 | 0 | 1 | yes | `shots/desktop-nobanner/contests.png` |
| desktop | reports | متابعة الانتظام التقارير ملخص الحضور والغياب حسب الفترة، | 796 | 0 | 0 | 5 | no | `shots/desktop-nobanner/reports.png` |
| desktop | settings | إعدادات التطبيق الإعدادات الحساب الحساب مسجل دخول: test-admin@khedmet.test | 2466 | 0 | 0 | 25 | yes | `shots/desktop-nobanner/settings.png` |
| desktop | promotion | مرة واحدة في السنة ترقية السنة الترقية بتنفّذ | 1243 | 0 | 0 | 1 | yes | `shots/desktop-nobanner/promotion.png` |
