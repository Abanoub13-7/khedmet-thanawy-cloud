/* tools/gate/checks/flows2.mjs — L6: the dialog and panel states people are shown.
 *
 * Backup and restore, the storage panel in Settings, the notification list and the offline
 * status line. These are the places where the app makes a claim to the user ("restored",
 * "connected", "3 unread", "ready offline"), so each check measures the claim against the
 * state that produced it. Nothing here fires a real restore or writes to a real store.
 */
import { createRun, makeSandbox, load, eq, truthy, falsy, contains } from '../lib/harness.mjs';

function makeEl(id) {
  return {
    id, value: '', innerHTML: '', textContent: '', hidden: false, open: false, dataset: {}, style: {}, children: [], handlers: {},
    addEventListener(t, f) { (this.handlers[t] = this.handlers[t] || []).push(f); },
    removeEventListener() {}, appendChild(c) { this.children.push(c); return c; }, remove() {},
    setAttribute(k, v) { this['attr_' + k] = v; }, getAttribute(k) { return this['attr_' + k] != null ? this['attr_' + k] : null; },
    querySelector() { return null; }, querySelectorAll() { return []; }, closest() { return null; }, focus() {},
    insertAdjacentHTML() {}, showModal() { this.open = true; }, close() { this.open = false; },
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    click() { (this.handlers.click || []).forEach(fn => fn({ target: this })); },
  };
}

function makeDoc(seed = {}) {
  const els = Object.assign({}, seed);
  const get = id => (els[id] = els[id] || makeEl(id));
  return {
    els, readyState: 'complete', hidden: false,
    getElementById: get, createElement: () => makeEl('created'),
    querySelector: () => null, querySelectorAll: () => [],
    body: get('body'), head: get('head'), documentElement: get('html'),
    addEventListener() {}, removeEventListener() {},
  };
}

const tick = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };

/* ---------------------------------------------------------------- backup rig
 * The whole dialog is drivable without touching a store: snapshotPersisted feeds the export,
 * replaceAll/readAll are the two calls a restore makes, and the meta map is where the safety
 * copy and the "last backup" row live.
 */
function backupRig({ store, meta = {}, setMetaLands = true } = {}) {
  const calls = [];
  const doc = makeDoc();
  const sb = makeSandbox({ document: doc, toast: () => {} });
  sb.KTData = {
    snapshotPersisted: async () => ({ data: JSON.parse(JSON.stringify(store.data)), meta: { migration: { status: 'complete', at: '2026-12-01T00:00:00.000Z' } } }),
    replaceAll: async (state, meta, opts) => { calls.push('replaceAll'); const keepLog = JSON.parse(JSON.stringify(store.data.auditLog || [])); store.data = JSON.parse(JSON.stringify(state)); store.data.auditLog = keepLog; const e = opts && opts.restore && opts.restore.entry; if (e) { const cp = JSON.parse(JSON.stringify(e)); const i = store.data.auditLog.findIndex(r => r && r.id === cp.id); if (i >= 0) store.data.auditLog[i] = cp; else store.data.auditLog.push(cp); } return {}; },
    readAll: async () => JSON.parse(JSON.stringify(store.data)),
  };
  sb.KTDB = {
    DB_NAME: 'khedmet-thanawy', DB_VERSION: 3,
    setMeta: async (k, v) => { calls.push('setMeta:' + k); if (setMetaLands) meta[k] = JSON.parse(JSON.stringify(v)); },
    getMeta: async k => (meta[k] == null ? undefined : JSON.parse(JSON.stringify(meta[k]))),
    getMetaAnywhere: async k => (meta[k] == null ? undefined : JSON.parse(JSON.stringify(meta[k]))),
  };
  sb.migrate = d => d;                       /* toState: التطبيع الحقيقي له فحصه، وهنا مسار الملف */
  sb.KTMeeting = { thresholdsOk: () => true };
  load(sb, 'backup-service.js');
  return { sb, B: sb.KTBackup, store, meta, calls, doc };
}

const seedData = () => ({
  version: 7,
  servants: [{ id: 'V1', name: 'خادم أول', active: true }],
  students: [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true }, { id: 'S2', name: 'مينا', grade: 'أولى ثانوي', active: true }],
  meetings: [{ id: 'M1', date: '2026-12-25', name: 'اجتماع', status: 'upcoming', lifecycle: 'preparing', segments: [{ id: 'G1', title: 'الدرس' }], classAssignments: [] }],
  attendance: [{ id: 'A1', meetingId: 'M1', studentId: 'S1', status: 'present' }],
  auditLog: [], outreach: [], rounds: [{ id: 'R1', name: 'جولة', from: '2026-12-01', to: '2026-12-14', status: 'closed' }],
  roundItems: [{ id: 'RI1', roundId: 'R1', studentId: 'S1', servantId: 'V1', status: 'visited' }],
  settings: { followupTemplate: 'مساء الخير يا {اسم المخدوم}' },
});

export async function runFlows2() {
  const r = createRun('L6 dialogs');
  const runA = async (id, label, fn) => {
    let ok = false, detail = '';
    try {
      const res = await fn();
      if (res && typeof res === 'object' && 'ok' in res) { ok = !!res.ok; detail = res.detail || ''; }
      else ok = res !== false;
    } catch (e) { ok = false; detail = 'threw: ' + (e && e.message ? e.message : String(e)); }
    r.results.push({ id, label, ok, detail });
    return ok;
  };

  /* ---------------------------------------------------------------- BACKUP */

  await runA('I400', 'the file the backup makes is the file it reads back, with the same counts and its digests intact', async () => {
    const rig = backupRig({ store: { data: seedData() } });
    const b = await rig.B.createBackup();
    const text = JSON.stringify(b, null, 2);
    const p = rig.B.parseText(text);
    const c = rig.B.countsOf(seedData());
    const sameCounts = p.ok && ['students', 'servants', 'meetings', 'attendance', 'rounds', 'roundItems', 'outreach', 'auditLog'].every(k => p.counts[k] === c[k]);
    /* الملف ما يدّعيش عدد غير اللي جواه: العدد اللي بيتعرض في الدايلوج لازم يطابق محتواه */
    const fileCounts = JSON.stringify(b.counts) === JSON.stringify(rig.B.countsOf(b.data));
    const hasDigests = b.digests && typeof b.digests.students === 'string' && b.digests.students.length === 64;
    /* البصمات بتتحسب على نفس المحتوى اللي في الملف */
    const again = await rig.B.digestsOf(p.data);
    const stable = JSON.stringify(again) === JSON.stringify(b.digests);
    return { ok: p.ok && sameCounts && fileCounts && hasDigests && stable, detail: JSON.stringify({ ok: p.ok, kind: p.kind, sameCounts, fileCounts, hasDigests, stable, counts: p.counts, file: b.counts, err: p.error }) };
  });

  await runA('I401', 'a backup edited after it was made is refused before any store is touched', async () => {
    const store = { data: seedData() };
    const rig = backupRig({ store });
    const b = await rig.B.createBackup();
    b.data.students[0].name = 'اسم متغيّر';
    const p = rig.B.parseText(JSON.stringify(b));
    let err = null;
    try { await rig.B.restore(p); } catch (e) { err = e; }
    const refused = !!err && /تالف|عُدِّل/.test(err.message) && err.untouched === true;
    const untouched = rig.calls.filter(c => c === 'replaceAll').length === 0 && store.data.students[0].name === 'أحمد';
    return { ok: refused && untouched, detail: JSON.stringify({ refused, untouched, msg: err && err.message.slice(0, 120), calls: rig.calls }) };
  });

  await runA('I402', 'a file that is not this app\'s backup is refused by name, and a newer one asks for an update instead of pretending', async () => {
    const rig = backupRig({ store: { data: seedData() } });
    const notJson = rig.B.parseText('this is not json');
    const foreign = rig.B.parseText(JSON.stringify({ format: 'someone/else', data: {} }));
    const newer = rig.B.parseText(JSON.stringify({ format: 'khedmet-thanawy/backup', backupSchemaVersion: 99, data: {} }));
    const missing = rig.B.parseText(JSON.stringify({ format: 'khedmet-thanawy/backup', backupSchemaVersion: 3 }));
    const ok = notJson.ok === false && /JSON/.test(notJson.error)
      && foreign.ok === false && /someone\/else/.test(foreign.error)
      && newer.ok === false && newer.unsupported === true && /أحدث/.test(newer.error)
      && missing.ok === false && /data/.test(missing.error)
      && rig.calls.length === 0;
    return { ok, detail: JSON.stringify({ notJson: notJson.error, foreign: foreign.error, newer: newer.error, unsupported: newer.unsupported, missing: missing.error }) };
  });

  await runA('I403', 'a restore that fails after the write puts the old data back and says so, and the store ends exactly as it began', async () => {
    const store = { data: seedData() };
    const rig = backupRig({ store });
    const strip = o => { const c = JSON.parse(JSON.stringify(o)); delete c.auditLog; return JSON.stringify(c); };
    const before = strip(rig.B.canonParts(store.data));
    const b = await rig.B.createBackup();
    const other = seedData();
    other.students = [{ id: 'S9', name: 'مخدوم جديد', grade: 'أولى ثانوي', active: true }];
    const p = rig.B.parseText(JSON.stringify(Object.assign({}, b, { data: other, digests: await rig.B.digestsOf(other) })));
    let err = null;
    try { await rig.B.restore(p, { __failAfterWrite: true }); } catch (e) { err = e; }
    const after = strip(rig.B.canonParts(store.data));
    const restored = !!err && err.recovered === true && err.recoveryVerified === true && /أُعيدت بياناتك/.test(err.message);
    /* البيانات بترجع زي ما كانت؛ السجل ملحق فبقى فيه سطرين (الاستعادة والرجوع). */
    const sameData = before === after;
    const logLines = (store.data.auditLog || []).filter(r => r && r.eventType === 'restore').length;
    return { ok: restored && sameData && logLines === 2, detail: JSON.stringify({ restored, sameData, logLines, msg: err && err.message.slice(0, 140), calls: rig.calls }) };
  });

  await runA('I404', 'the safety copy is taken before the write, and a safety copy that does not land stops the restore', async () => {
    const store = { data: seedData() };
    const meta = {};
    const rig = backupRig({ store, meta });
    const b = await rig.B.createBackup();
    const p = rig.B.parseText(JSON.stringify(b));
    await rig.B.restore(p);
    const order = rig.calls.filter(c => c === 'setMeta:safetyBackup' || c === 'replaceAll');
    const before = order[0] === 'setMeta:safetyBackup' && order[1] === 'replaceAll';
    const saved = !!meta.safetyBackup && meta.safetyBackup.reason === 'before-restore' && !!meta.safetyBackup.backup;

    const blind = backupRig({ store: { data: seedData() }, meta: {}, setMetaLands: false });
    let err = null;
    try { await blind.B.createSafetyBackup('before-restore'); } catch (e) { err = e; }
    const stops = !!err && /نسخة الأمان/.test(err.message) && blind.calls.filter(c => c === 'replaceAll').length === 0;
    return { ok: before && saved && stops, detail: JSON.stringify({ before, order, saved, stops, msg: err && err.message }) };
  });

  await runA('I405', 'the backup names every section it will replace, so the dialog cannot promise a smaller change than it makes', async () => {
    const rig = backupRig({ store: { data: seedData() } });
    const c = rig.B.countsOf(seedData());
    const keys = ['servants', 'students', 'meetings', 'attendance', 'distributions', 'auditLog', 'outreach', 'rounds', 'roundItems', 'settings'];
    const missing = keys.filter(k => c[k] == null);
    const right = c.students === 2 && c.meetings === 1 && c.attendance === 1 && c.distributions === 1 && c.rounds === 1 && c.roundItems === 1 && c.settings === 1;
    return { ok: missing.length === 0 && right, detail: JSON.stringify({ missing, counts: c }) };
  });

  /* ---------------------------------------------------------------- SETTINGS */

  const settingsRig = async (diag, extra = {}) => {
    const doc = makeDoc();
    doc.querySelector = sel => (/kt-version/.test(sel) ? { getAttribute: () => 'v1-2.11.49-cloud' } : null);
    const sb = makeSandbox({ document: doc, toast: () => {}, ...extra });
    sb.KTData = { diagnostics: async () => diag, state: { students: [{ id: 'S1' }], servants: [], meetings: [], attendance: [] } };
    /* دوال الصفحة العامة اللي الشاشة بتستعملها (ui.js): التهريب والتواريخ */
    sb.esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    sb.fmtDateTime = iso => (iso ? String(iso).slice(0, 16).replace('T', ' ') : '—');
    sb.fmtBytes = n => (n == null ? 'غير متاح' : String(n) + ' B');
    sb.KTDB = { session: async () => null };
    sb.KTManager = { MIN_LEN: 4, validateRecord: () => '', isConfigured: () => false, get: () => null };
    sb.KTTeamUI = undefined; sb.KTBirthdayUI = undefined; sb.KTDataHub = undefined;
    sb.KTDrafts = { list: () => [], legacyLeft: () => 0 };
    sb.navigator = Object.assign({}, sb.navigator, { onLine: true });
    load(sb, 'settings-ui.js');
    sb.KTSettings.render();
    await tick();
    return { sb, doc, html: () => doc.els.storageInfo.innerHTML };
  };

  await runA('I406', 'the storage panel never says the cloud is connected without a session, and shows the failure it got', async () => {
    const offline = await settingsRig({ connected: true, session: false, counts: {}, migration: { status: 'complete' } });
    const noSession = /حالة السحابة[\s\S]{0,200}?غير متصلة/.test(offline.html()) && /مفيش جلسة/.test(offline.html());

    const failing = await settingsRig({ connected: true, session: true, lastErrorText: 'السيرفر رفض العملية.', counts: {}, migration: { status: 'complete' } });
    const showsError = /غير متصلة/.test(failing.html()) && /السيرفر رفض العملية/.test(failing.html());

    const fine = await settingsRig({ connected: true, session: true, lastErrorText: '', counts: {}, migration: { status: 'complete' } });
    const connected = /حالة السحابة[\s\S]{0,200}?متصلة/.test(fine.html()) && !/غير متصلة/.test(fine.html());
    return { ok: noSession && showsError && connected, detail: JSON.stringify({ noSession, showsError, connected }) };
  });

  await runA('I407', 'the panel shows the version the app carries and says plainly when no backup has ever been made', async () => {
    const none = await settingsRig({ connected: true, session: true, counts: {}, migration: { status: 'complete' }, lastBackup: null });
    const noBackup = /آخر نسخة احتياطية/.test(none.html()) && /لم تُنشأ بعد/.test(none.html());
    const version = /v1-2\.11\.49-cloud/.test(none.html());

    const made = await settingsRig({ connected: true, session: true, counts: {}, migration: { status: 'complete' }, lastBackup: { at: '2026-12-26T20:00:00.000Z' } });
    const withBackup = !/لم تُنشأ بعد/.test(made.html()) && /آخر نسخة احتياطية/.test(made.html());
    return { ok: noBackup && version && withBackup, detail: JSON.stringify({ noBackup, version, withBackup }) };
  });

  /* ---------------------------------------------------------------- NOTIFICATIONS */

  const notifRig = async (rows, opts = {}) => {
    const doc = makeDoc();
    const calls = [];
    let current = rows.map(x => Object.assign({}, x));
    const sb = makeSandbox({ document: doc, toast: () => {} });
    sb.KTData = { state: { meetings: [], roundItems: [], rounds: [] } };
    sb.KTRole = { isServant: () => false, isAdmin: () => true, servantId: () => '' };
    sb.KTDB = {
      notifList: async (n) => { calls.push({ op: 'list', n }); return current.map(x => Object.assign({}, x)); },
      notifRead: async (ids) => {
        calls.push({ op: 'read', ids: (ids || []).slice() });
        current = current.map(x => ((ids || []).indexOf(x.id) >= 0 ? Object.assign({}, x, { read_at: '2026-12-26T21:00:00.000Z' }) : x));
        return true;
      },
    };
    if (opts.dismissed) sb.localStorage.setItem('kt_notif_dismissed', JSON.stringify(opts.dismissed));
    load(sb, 'notifications.js');
    await sb.KTNotify.refresh(true);
    return { sb, N: sb.KTNotify, doc, calls, current: () => current };
  };

  await runA('I408', 'the unread count is exactly the unread rows the list holds, and marking read moves it by the rows that were read', async () => {
    const rows = [
      { id: 'n1', title: 'جولة جديدة', body: 'عليك 3 مخدومين', created_at: '2026-12-26T20:00:00.000Z', read_at: null },
      { id: 'n2', title: 'اجتماع', body: 'توزيعة', created_at: '2026-12-26T19:00:00.000Z', read_at: null },
      { id: 'n3', title: 'قديم', body: 'اتقرأ', created_at: '2026-12-25T19:00:00.000Z', read_at: '2026-12-25T20:00:00.000Z' },
    ];
    const rig = await notifRig(rows);
    const before = rig.N.unreadCount();
    const listBefore = rig.N.list().filter(n => !n.read_at).length;
    await rig.N.markRead(['n1']);
    const after = rig.N.unreadCount();
    const readCall = rig.calls.filter(c => c.op === 'read')[0] || {};
    const ok = before === 2 && listBefore === 2 && after === 1
      && JSON.stringify(readCall.ids) === JSON.stringify(['n1'])
      && rig.calls.filter(c => c.op === 'read').length === 1;
    return { ok, detail: JSON.stringify({ before, listBefore, after, readCall, calls: rig.calls }) };
  });

  await runA('I409', 'a notification the user swiped away stops counting as unread but is still in the list', async () => {
    const rows = [
      { id: 'n1', title: 'أ', body: '', created_at: '2026-12-26T20:00:00.000Z', read_at: null },
      { id: 'n2', title: 'ب', body: '', created_at: '2026-12-26T19:00:00.000Z', read_at: null },
    ];
    const rig = await notifRig(rows, { dismissed: ['n2'] });
    const unread = rig.N.unreadCount();
    const listed = rig.N.list().map(n => n.id);
    const ok = unread === 1 && JSON.stringify(listed) === JSON.stringify(['n1', 'n2']);
    return { ok, detail: JSON.stringify({ unread, listed }) };
  });

  /* ---------------------------------------------------------------- OFFLINE */

  await runA('I410', 'the offline line tells the truth in each browser state: not ready yet, missing files, or ready with a count', async () => {
    const mk = (swState) => {
      const doc = makeDoc();
      const el = makeEl('offStatus');
      doc.els.offStatus = el;
      const sb = makeSandbox({ document: doc, toast: () => {} });
      sb.navigator = Object.assign({}, sb.navigator, { serviceWorker: swState });
      load(sb, 'offline-ui.js');
      return { sb, el };
    };
    /* مفيش تحكم: مش جاهز، وبيقول السبب */
    const none = mk({ controller: null, addEventListener() {}, removeEventListener() {} });
    await none.sb.KTOffline.fill(none.el);
    const notReady = /لسه مش جاهز/.test(none.el.textContent) && /متصل بالنت/.test(none.el.textContent);

    /* فيه تحكم وبيرد إن ناقص ملفين */
    const partial = mk({
      controller: { postMessage() { setTimeout(() => partial.sb.__reply({ data: { type: 'kt-status', missing: ['a.js', 'b.js'], cached: 10, total: 12 } }), 0); } },
      addEventListener(t, fn) { this['on' + t] = fn; },
      removeEventListener() {},
    });
    partial.sb.__reply = e => partial.sb.navigator.serviceWorker['onmessage'](e);
    await partial.sb.KTOffline.fill(partial.el);
    const missing = /ناقص 2 ملف/.test(partial.el.innerHTML);

    /* كله محفوظ */
    const ready = mk({
      controller: { postMessage() { setTimeout(() => ready.sb.__reply({ data: { type: 'kt-status', missing: [], cached: 12, total: 12 } }), 0); } },
      addEventListener(t, fn) { this['on' + t] = fn; },
      removeEventListener() {},
    });
    ready.sb.__reply = e => ready.sb.navigator.serviceWorker['onmessage'](e);
    await ready.sb.KTOffline.fill(ready.el);
    const allThere = /جاهز: 12 من 12/.test(ready.el.innerHTML);

    return { ok: notReady && missing && allThere, detail: JSON.stringify({ notReady, missing, allThere, noneText: none.el.textContent, partial: partial.el.innerHTML, ready: ready.el.innerHTML }) };
  });


  /* FIX-063: ملف حديث ناقص قسم كان بيتقرا كأن القسم فاضي، والاستعادة بتمسحه. */
  await runA('I420', 'a modern backup missing a section is refused by name, while an empty section and a legacy file stay valid', async () => {
    const rig = backupRig({ store: { data: seedData() } });
    const b = await rig.B.createBackup();
    const cut = JSON.parse(JSON.stringify(b)); delete cut.data.rounds;
    const missing = rig.B.parseText(JSON.stringify(cut));
    const emptyOk = rig.B.parseText(JSON.stringify(Object.assign({}, b, { data: Object.assign({}, b.data, { rounds: [], roundItems: [], outreach: [], auditLog: [] }) })));
    const legacy = rig.B.parseText(JSON.stringify({ students: [], meetings: [{ id: 'M1', segments: [{ id: 'G1' }, { id: 'G2' }] }], attendance: [], servants: [], settings: {} }));
    const oldV1 = rig.B.parseText(JSON.stringify({ format: 'khedmet-thanawy/backup', backupSchemaVersion: 1, data: { students: [], meetings: [], attendance: [] } }));
    /* بناء 2.9 ما كانش بيكتب الجولات، وملفه ما يترفضش. نفس الملف من 2.10 يترفض. */
    /* الملف اللي 2.9.11 كانت بتكتبه فعلًا: إصدار 3 وبصمات على ستة مخازن، من غير الجولات */
    const six = { servants: 'a'.repeat(64), students: 'b'.repeat(64), meetings: 'c'.repeat(64), attendance: 'd'.repeat(64), auditLog: 'e'.repeat(64), outreach: 'f'.repeat(64), settings: 'g'.repeat(64) };
    const old29 = rig.B.parseText(JSON.stringify({ format: 'khedmet-thanawy/backup', backupSchemaVersion: 3, appVersion: '2.9.11', digests: six, data: { students: [], meetings: [], attendance: [], servants: [], auditLog: [], outreach: [], settings: {} } }));
    const new210 = rig.B.parseText(JSON.stringify({ format: 'khedmet-thanawy/backup', backupSchemaVersion: 3, appVersion: '2.10.1', data: { students: [], meetings: [], attendance: [], servants: [], settings: {} } }));
    /* ومن غير بصمات، ملف بيعلن إصدار حديث وناقص قسم يترفض كمان */
    return {
      ok: missing.ok === false && /جولات الافتقاد/.test(missing.error) && !/rounds/.test(missing.error) && /ناقص/.test(missing.error)
        && emptyOk.ok === true && legacy.ok === true && oldV1.ok === true
        && old29.ok === true && new210.ok === false && rig.calls.length === 0
        && /جولات الافتقاد/.test(missing.error) && !/roundItems/.test(missing.error),
      detail: JSON.stringify({ missing: missing.error, emptyOk: emptyOk.ok, legacy: legacy.ok, oldV1: oldV1.ok, old29: old29.ok, new210: new210.ok, calls: rig.calls }),
    };
  });

  /* FIX-063: الدايلوج نفسه لازم يسمّي كل قسم في countsOf — قسم جديد ما ينفعش يفضل مخفي.
     الفحص بيمشي على نفس المسار اللي المستخدم بيمشيه: ملف بينزل على input «استعادة نسخة». */
  await runA('I421', 'the restore dialog renders a row for every section countsOf carries, so a new store cannot stay hidden', async () => {
    const rig = backupRig({ store: { data: seedData() } });
    const b = await rig.B.createBackup();
    const sb = makeSandbox({ document: rig.doc, toast: () => {} });
    sb.KTData = { state: seedData(), readAll: async () => seedData(), on: () => {}, off: () => {}, setRestoreMode: () => {} };
    sb.KTBackup = rig.B;
    sb.KTAttendance = { hasPending: () => false };
    sb.KTDB = rig.sb.KTDB;
    sb.KTRole = { isAdmin: () => true, guardExport: () => true };
    sb.askDialog = async () => false;
    sb.KTManager = { requireIfSet: async () => true, isSet: () => false };
    sb.fmtDateTime = x => String(x || '');
    sb.esc = x => String(x == null ? '' : x);
    load(sb, 'settings-ui.js');
    sb.KTSettings.wire();
    const input = rig.doc.els['importBackupInput'];
    const file = { name: 'backup.json', size: JSON.stringify(b).length, text: async () => JSON.stringify(b) };
    (input.handlers.change || []).forEach(fn => fn({ target: { files: [file] } }));
    for (let i = 0; i < 12; i++) await new Promise(res => setTimeout(res, 0));
    const html = (rig.doc.els['restoreBox'] && rig.doc.els['restoreBox'].innerHTML) || '';
    const labels = { students: 'المخدومون', servants: 'الخدام', meetings: 'الاجتماعات', attendance: 'سجلات الحضور', distributions: 'فقرات التوزيعات', settings: 'الإعدادات', auditLog: 'سجل العمليات', outreach: 'سجلات التواصل والافتقاد', rounds: 'جولات الافتقاد', roundItems: 'بنود الجولات' };
    const keys = Object.keys(rig.B.countsOf(seedData()));
    const missing = keys.filter(k => !html.includes(labels[k]));
    return { ok: missing.length === 0 && /pi-table/.test(html), detail: JSON.stringify({ keys: keys.length, missing, table: /pi-table/.test(html), boxLen: html.length }) };
  });
  /* Muse row 287: الأقسام العشرة بتتعرض دايمًا، واللي مش في الملف بيتعرض بعدد الحالي اللي
     هيتمسح. الفحص بيمشي المسار الحقيقي: ملف قديم بيتقرا بـparseText، وباين منه presence
     الأقسام، وباني الصفوف بياخدها زي ما الدايلوج بيعمل بالظبط. */
  await runA('I428', 'a backup missing a section shows the current count that will be wiped, not a hidden row and not a zero', async () => {
    const rig = backupRig({ store: { data: seedData() } });
    const legacy = rig.B.parseText(JSON.stringify({ students: [], meetings: [{ id: 'M1', segments: [{ id: 'G1' }, { id: 'G2' }] }], attendance: [], servants: [], settings: {} }));
    const sb = makeSandbox({ document: rig.doc, toast: () => {} });
    sb.KTData = { state: seedData(), readAll: async () => seedData(), on: () => {}, off: () => {}, setRestoreMode: () => {} };
    sb.KTBackup = rig.B;
    sb.KTAttendance = { hasPending: () => false };
    sb.KTDB = rig.sb.KTDB;
    sb.KTRole = { isAdmin: () => true, guardExport: () => true };
    sb.askDialog = async () => false;
    sb.KTManager = { requireIfSet: async () => true, isSet: () => false };
    sb.fmtDateTime = x => String(x || '');
    sb.esc = x => String(x == null ? '' : x);
    load(sb, 'settings-ui.js');
    const cur = { students: 5, servants: 2, meetings: 3, attendance: 9, distributions: 6, settings: 4, auditLog: 7, outreach: 6, rounds: 2, roundItems: 11 };
    const rows = sb.KTSettings._restoreRows(legacy.counts, cur, legacy.present);
    const byLabel = Object.fromEntries(rows.map(r => [r[0], r]));
    const keyOf = { 'جولات الافتقاد': 'rounds', 'بنود الجولات': 'roundItems', 'سجلات التواصل والافتقاد': 'outreach', 'سجل العمليات': 'auditLog' };
    const absent = Object.keys(keyOf).filter(l => byLabel[l] && byLabel[l][3] === false);
    const carriesCurrent = Object.keys(keyOf).every(l => byLabel[l] && Number(byLabel[l][2]) === cur[keyOf[l]]);
    const presentShown = ['المخدومون', 'الخدام', 'الاجتماعات', 'سجلات الحضور', 'الإعدادات'].every(l => byLabel[l] && byLabel[l][3] === true);
    /* التوزيعات بتتحسب من meetings[].segments: الملف فيه قطعتين، فلازم تتعرض 2 ومش
       «مش في الملف». فحص بيعدّ الصفوف بس كان بيعدّي على القسم ده وهو غلط. */
    const dist = byLabel['فقرات التوزيعات'] || [];
    const distOk = dist[3] === true && Number(dist[1]) === 2 && Number(dist[2]) === cur.distributions;
    return { ok: legacy.ok === true && rows.length === 10 && absent.length === 4 && carriesCurrent && presentShown && distOk, detail: JSON.stringify({ rows: rows.length, absent: absent.length, carriesCurrent, presentShown, dist: { inFile: dist[3], copy: dist[1], current: dist[2], wantCurrent: cur.distributions }, distOk, hasPresent: !!legacy.present }) };
  });

  /* Muse row 287: استرجاع نسخة الأمان وإعادة الضبط بيستبدلوا كل حاجة، فالتأكيد لازم يسمّي
     الأقسام العشرة وعدد كل واحد منها. الفحص بيدوس الزرار الحقيقي وبياخد items اللي
     الدايلوج استلمها — الشكل اللي الدايلوج بيتبني منه، مش نص مرسوم. */
  const SECTIONS = { students: 'المخدومون', servants: 'الخدام', meetings: 'الاجتماعات', attendance: 'سجلات الحضور', distributions: 'فقرات التوزيعات', settings: 'الإعدادات', auditLog: 'سجل العمليات', outreach: 'سجلات التواصل والافتقاد', rounds: 'جولات الافتقاد', roundItems: 'بنود الجولات' };

  /* كل قسم بقى بند لوحده في الدايلوج، فالسطر بيتقرا بالاسم. */
  const sectionItem = (items, label) => (items || []).find(l => String(l).startsWith(label + ':')) || '';
  const numAfter = (line, prefix) => {
    const i = line.indexOf(prefix);
    if (i === -1) return null;
    const m = /^(\d+)/.exec(line.slice(i + prefix.length).trim());
    return m ? Number(m[1]) : null;
  };
  const labelOf = k => SECTIONS[k];

  await runA('I429', 'the safety-copy restore confirmation gives every section its own row and says plainly when the copy does not carry one', async () => {
    const partial = seedData();
    delete partial.rounds; delete partial.roundItems;
    const rig = backupRig({ store: { data: partial } });
    await rig.B.createSafetyBackup('before-restore');
    const cur = seedData();
    cur.students.push({ id: 'S3', name: 'كيرلس', grade: 'ثانية ثانوي', active: true });
    const seen = [];
    const sb = makeSandbox({ document: rig.doc, toast: () => {} });
    sb.KTData = { state: cur, readAll: async () => cur, on: () => {}, off: () => {}, setRestoreMode: () => {} };
    sb.KTBackup = rig.B;
    sb.KTAttendance = { hasPending: () => false, forgetAll: () => {} };
    sb.KTDB = rig.sb.KTDB;
    sb.KTRole = { isAdmin: () => true, guardExport: () => true };
    sb.askDialog = async (o) => { seen.push(o); return false; };
    sb.KTManager = { requireIfSet: async () => true, isSet: () => false };
    sb.fmtDateTime = x => String(x || '');
    sb.esc = x => String(x == null ? '' : x);
    load(sb, 'settings-ui.js');
    sb.KTSettings.wire();
    rig.doc.els['restoreSafetyBtn'].click();
    for (let i = 0; i < 10; i++) await new Promise(res => setTimeout(res, 0));
    const items = (seen[0] || {}).items || [];
    const wantBackup = rig.B.countsOf(partial), wantCurrent = rig.B.countsOf(cur);
    const rows = Object.keys(SECTIONS).filter(k => sectionItem(items, labelOf(k)));
    const wrong = [];
    for (const k of Object.keys(SECTIONS)) {
      const line = sectionItem(items, labelOf(k));
      const gotCur = numAfter(line, 'حالتك الحالية:');
      const absent = /مش في النسخة/.test(line);
      const gotCopy = absent ? null : numAfter(line, labelOf(k) + ':');
      const shouldAbsent = k === 'distributions' ? !(partial.meetings || []).some(m => (m.segments || []).length > 0) : !(k in partial);
      if (gotCur !== wantCurrent[k]) wrong.push(k + ': current ' + gotCur + ' != ' + wantCurrent[k]);
      if (shouldAbsent && !absent) wrong.push(k + ': the copy does not carry it but the row does not say so');
      if (!shouldAbsent && gotCopy !== wantBackup[k]) wrong.push(k + ': copy ' + gotCopy + ' != ' + wantBackup[k]);
    }
    /* التوزيعات: القسم اللي بيتمسح أوضح حاجة لازم يتعرض بعدده، مش «مش في النسخة». */
    const distLine = sectionItem(items, SECTIONS.distributions);
    const distOk = !/مش في النسخة/.test(distLine) && numAfter(distLine, SECTIONS.distributions + ':') === wantBackup.distributions && wantBackup.distributions > 0;
    if (!distOk) wrong.push('distributions: ' + distLine);
    const ok = seen.length === 1 && rows.length === 10 && wrong.length === 0 && distOk;
    return { ok, detail: JSON.stringify({ dialogs: seen.length, rows: rows.length, wrong: wrong.slice(0, 4), distLine, wantDist: wantBackup.distributions, sample: items.slice(0, 2), absentShown: /مش في النسخة/.test(items.join(' ')) }) };
  });

  await runA('I430', 'the reset confirmation gives every section its own row with the count that will be wiped', async () => {
    const rig = backupRig({ store: { data: seedData() } });
    const cur = seedData();
    cur.students.push({ id: 'S3', name: 'كيرلس', grade: 'ثانية ثانوي', active: true });
    cur.rounds.push({ id: 'R2', name: 'جولة تانية', from: '2026-12-15', to: '2026-12-28', status: 'open' });
    const seen = [];
    const sb = makeSandbox({ document: rig.doc, toast: () => {} });
    sb.KTData = { state: cur, readAll: async () => cur, on: () => {}, off: () => {}, setRestoreMode: () => {} };
    sb.KTBackup = rig.B;
    sb.KTAttendance = { hasPending: () => false, forgetAll: () => {} };
    sb.KTDB = rig.sb.KTDB;
    sb.KTRole = { isAdmin: () => true, guardExport: () => true };
    sb.askDialog = async (o) => { seen.push(o); return false; };
    sb.KTManager = { requireIfSet: async () => true, isSet: () => false };
    sb.fmtDateTime = x => String(x || '');
    sb.esc = x => String(x == null ? '' : x);
    load(sb, 'settings-ui.js');
    sb.KTSettings.wire();
    rig.doc.els['resetDataBtn'].click();
    for (let i = 0; i < 10; i++) await new Promise(res => setTimeout(res, 0));
    const items = (seen[0] || {}).items || [];
    const want = rig.B.countsOf(cur);
    const rows = Object.keys(SECTIONS).filter(k => sectionItem(items, labelOf(k)));
    const wrong = Object.keys(SECTIONS).filter(k => numAfter(sectionItem(items, labelOf(k)), labelOf(k) + ':') !== want[k]);
    const ok = seen.length === 1 && rows.length === 10 && wrong.length === 0 && want.students === 3;
    return { ok, detail: JSON.stringify({ dialogs: seen.length, rows: rows.length, wrong: wrong.slice(0, 4), sample: items.slice(0, 2) }) };
  });

  /* Muse (FIX-064 round): رسالة اختلاف البصمة كانت بتسمّي المفاتيح بالإنجليزي
     (students, settings) لمستخدم بيتكلم عربي. الفحص بيمشي مسار الاستعادة الحقيقي:
     ملف سليم، بياناته اتعدلت بعد الإنشاء، فالبصمة ما بقتش مطابقة. */
  await runA('I433', 'the digest-mismatch refusal names the sections in Arabic, not the store keys', async () => {
    const rig = backupRig({ store: { data: seedData() } });
    const b = await rig.B.createBackup();
    const tampered = JSON.parse(JSON.stringify(b));
    tampered.data.students.push({ id: 'S9', name: 'دخيل', grade: 'أولى ثانوي', active: true });
    const p = rig.B.parseText(JSON.stringify(tampered));
    let err = null;
    try { await rig.B.restore(p); } catch (e) { err = String((e && e.message) || e); }
    const msg = err || '';
    const saysArabic = /المخدومون/.test(msg);
    const leaksKey = /\bstudents\b|\bsettings\b/.test(msg);
    const ok = p.ok === true && !!err && saysArabic && !leaksKey && /اختلاف في/.test(msg);
    return { ok, detail: JSON.stringify({ parsed: p.ok, threw: !!err, saysArabic, leaksKey, msg: msg.slice(0, 140) }) };
  });

  await runA('I427', 'a modern backup missing a section is refused whether or not the file carries digests, and servants/settings are guarded too', async () => {
    const rig = backupRig({ store: { data: seedData() } });
    const b = await rig.B.createBackup();
    const six = { servants: 'a'.repeat(64), students: 'b'.repeat(64), meetings: 'c'.repeat(64), attendance: 'd'.repeat(64), auditLog: 'e'.repeat(64), outreach: 'f'.repeat(64), settings: 'g'.repeat(64) };
    /* (أ) قسم غايب والبصمات موجودة وبصمته موجودة جواها */
    const withDigest = JSON.parse(JSON.stringify(b));
    delete withDigest.data.rounds;
    const a = rig.B.parseText(JSON.stringify(withDigest));
    /* (ب) قسم غايب، مفيش بصمات، والملف بيعلن 2.10 */
    const noDigest = rig.B.parseText(JSON.stringify({ format: 'khedmet-thanawy/backup', backupSchemaVersion: 3, appVersion: '2.10.1', data: { students: [], meetings: [], attendance: [], servants: [], settings: {} } }));
    /* (ج) الخدام غايبين على ملف حديث — بيتغطوا كمان */
    const noServants = rig.B.parseText(JSON.stringify({ format: 'khedmet-thanawy/backup', backupSchemaVersion: 3, appVersion: '2.10.1', data: { students: [], meetings: [], attendance: [], settings: {}, auditLog: [], outreach: [], rounds: [], roundItems: [] } }));
    /* (د) الإعدادات غايبة على ملف حديث */
    const noSettings = rig.B.parseText(JSON.stringify({ format: 'khedmet-thanawy/backup', backupSchemaVersion: 3, appVersion: '2.10.1', data: { students: [], meetings: [], attendance: [], servants: [], auditLog: [], outreach: [], rounds: [], roundItems: [] } }));
    /* (و) بصمات موجودة بس من غير بصمة القسم الغايب، والملف 2.10+: الشرطين مستقلين،
       فإصدار التطبيق لوحده كفاية للرفض. ده بالظبط اللي الكود القديم كان بيقبله. */
    const partialDigest = rig.B.parseText(JSON.stringify({ format: 'khedmet-thanawy/backup', backupSchemaVersion: 3, appVersion: '2.10.1', digests: six, data: { students: [], meetings: [], attendance: [], servants: [], settings: {}, auditLog: [], outreach: [], roundItems: [] } }));
    /* (هـ) ملف قديم وملف بأقسام فاضية لازم يعدّوا */
    const legacy = rig.B.parseText(JSON.stringify({ students: [], meetings: [], attendance: [], servants: [], settings: {} }));
    const emptyArrays = rig.B.parseText(JSON.stringify({ format: 'khedmet-thanawy/backup', backupSchemaVersion: 3, appVersion: '2.10.1', data: { students: [], meetings: [], attendance: [], servants: [], settings: {}, auditLog: [], outreach: [], rounds: [], roundItems: [] } }));
    return {
      ok: a.ok === false && /جولات الافتقاد/.test(a.error)
        && noDigest.ok === false && /جولات الافتقاد/.test(noDigest.error)
        && noServants.ok === false && /الخدام/.test(noServants.error)
        && noSettings.ok === false && /الإعدادات/.test(noSettings.error)
        && partialDigest.ok === false && /جولات الافتقاد/.test(partialDigest.error)
        && legacy.ok === true && emptyArrays.ok === true,
      detail: JSON.stringify({ digest: a.ok, nodigest: noDigest.ok, servants: noServants.ok, settings: noSettings.ok, partial_digest: partialDigest.ok, legacy: legacy.ok, empty_arrays: emptyArrays.ok }),
    };
  });

  /* REV-164 (condition 2): مُعرّف سطر الاستعادة من محتواه. إعادة المحاولة بعد مهلة
     مجهولة بنفس الملف لازم تكتب سطر واحد، واستعادتين في نفس الثانية لملفين مختلفين
     لازم يكونوا سطرين مختلفين. الفحص بيمشي restore الحقيقي مرتين. */
  await runA('I435', "the restore entry's id comes from the content, so a retry writes one line and two different restores in the same second do not collide", async () => {
    const rig = backupRig({ store: { data: seedData() } });
    const b = await rig.B.createBackup();
    const p = rig.B.parseText(JSON.stringify(b));
    const r1 = await rig.B.restore(p, { fileName: 'backup-a.json' });
    const logAfter1 = rig.store.data.auditLog || [];
    const id1 = (logAfter1[logAfter1.length - 1] || {}).id;
    const r2 = await rig.B.restore(p, { fileName: 'backup-a.json' });
    const logAfter2 = rig.store.data.auditLog || [];
    const id2 = (logAfter2[logAfter2.length - 1] || {}).id;
    const other = JSON.parse(JSON.stringify(b));
    other.data.students = [{ id: 'S7', name: 'تاني', grade: 'أولى ثانوي', active: true }];
    const po = rig.B.parseText(JSON.stringify(Object.assign({}, other, { digests: await rig.B.digestsOf(other.data) })));
    const r3 = await rig.B.restore(po, { fileName: 'backup-b.json' });
    const logAfter3 = rig.store.data.auditLog || [];
    const id3 = (logAfter3[logAfter3.length - 1] || {}).id;
    const ok = !!id1 && id1 === id2 && id3 && id3 !== id1 && logAfter2.length === logAfter1.length && r1.verified === true && r2.verified === true && r3.verified === true;
    return { ok, detail: JSON.stringify({ id1, id2, sameOnRetry: id1 === id2, id3, differsForOtherContent: id3 !== id1, logLen1: logAfter1.length, logLen2: logAfter2.length, verified: [r1.verified, r2.verified, r3.verified] }) };
  });

  /* REV-164 (condition 3): التحقق بعد الكتابة بيستثني سجل العمليات، وبيتحقق من السطر
     نفسه بدل ما يقارن محتواه بالملف — وإلا استعادة ناجحة تتقال عليها «فشلت». */
  await runA('I436', 'a restore that appended its audit line still verifies as successful, and the line is there exactly once', async () => {
    const rig = backupRig({ store: { data: seedData() } });
    const b = await rig.B.createBackup();
    const p = rig.B.parseText(JSON.stringify(b));
    let err = null, res = null;
    try { res = await rig.B.restore(p, { fileName: 'backup-a.json' }); } catch (e) { err = String((e && e.message) || e); }
    const log = rig.store.data.auditLog || [];
    const restoreLines = log.filter(r => r && r.eventType === 'restore');
    const ok = !err && res && res.verified === true && restoreLines.length === 1 && !!restoreLines[0].id && restoreLines[0].fileName === 'backup-a.json';
    return { ok, detail: JSON.stringify({ err, verified: res && res.verified, lines: restoreLines.length, id: restoreLines[0] && restoreLines[0].id, fileName: restoreLines[0] && restoreLines[0].fileName }) };
  });

  /* REV-164: استعادة التزمت كتابتها وبعدين فشل التحقق — الحدثان حصلوا، والسجل بيقول
     الاتنين: سطر الاستعادة وسطر إنها اترجعت. السجل ملحق، فمفيش حذف ولا إعادة كتابة. */
  await runA('I437', 'a restore that fails verification keeps its line and appends a second one saying it was rolled back', async () => {
    const rig = backupRig({ store: { data: seedData() } });
    const b = await rig.B.createBackup();
    const p = rig.B.parseText(JSON.stringify(b));
    let err = null;
    try { await rig.B.restore(p, { fileName: 'backup-a.json', __failAfterWrite: true }); } catch (e) { err = String((e && e.message) || e); }
    const log = rig.store.data.auditLog || [];
    const lines = log.filter(r => r && r.eventType === 'restore');
    const first = lines.find(r => !r.rolledBack) || {};
    const rolled = lines.find(r => r.rolledBack) || {};
    const ok = !!err && /فشلت الاستعادة/.test(err) && lines.length === 2 && !!first.id && rolled.restores === first.id && rolled.id !== first.id;
    return { ok, detail: JSON.stringify({ err: err && err.slice(0, 80), lines: lines.length, firstId: first.id, rolledId: rolled.id, restores: rolled.restores, reason: rolled.reason && rolled.reason.slice(0, 60) }) };
  });

  return r;
}
