/* خدمة ثانوي — طبقة البيانات (data-service.js)
 *
 * التصميم:
 *  - IndexedDB هي المصدر الدائم الوحيد للبيانات.
 *  - يحتفظ التطبيق بنسخة عاملة في الذاكرة (KTData.state) لسرعة العرض والتجميع.
 *  - KTData.commit() تقارن الذاكرة بآخر حالة محفوظة وتكتب الفروق فقط (إضافة/تعديل/حذف)
 *    في معاملة واحدة تشمل كل المخازن المتأثرة: إما أن تُحفظ كلها أو لا يُحفظ شيء.
 *  - عند فشل الحفظ تُعاد الذاكرة من القاعدة (KTData.reload()) فلا تبقى حالة غير محفوظة مخفية.
 *  - الترحيل من localStorage (المفتاح القديم khedmet-thanawy-v1) يتم مرة واحدة وبمعاملة واحدة.
 *
 * منطق الأعمال (تطبيع السجلات، إنشاء اجتماعات الجمعة...) يبقى في app.js ويُمرَّر عبر hooks.
 */
(function (root) {
  'use strict';
  const DB = root.KTDB;

  const LEGACY_KEY = 'khedmet-thanawy-v1';
  const ENTITY_STORES = ['servants', 'students', 'meetings', 'attendance', 'auditLog', 'outreach', 'rounds', 'roundItems'];
  const ALL_DATA_STORES = [...ENTITY_STORES, 'settings'];
  const INITIAL_DATA_URL = 'data/initial-data.json';
  const CHANNEL = 'khedmet-thanawy-sync';

  /* الحالة الحية. تُعدَّل في مكانها فقط (لا يُعاد إسنادها) حتى تبقى كل الإشارات إليها صالحة. */
  const state = { version: 0, students: [], meetings: [], attendance: [], servants: [], auditLog: [], outreach: [], rounds: [], roundItems: [], settings: {} };

  let hooks = { normalize: null, afterLoad: null, dataVersion: 5 };
  let snap = freshSnap();
  let queue = Promise.resolve();
  let channel = null;
  let externalHandler = null;
  let lastInit = null;
  let lastSaveAt = null;

  class KTMigrationError extends Error {
    constructor(message, cause) { super(message); this.name = 'KTMigrationError'; this.cause = cause; }
  }

  function freshSnap() { return { servants: new Map(), students: new Map(), meetings: new Map(), attendance: new Map(), auditLog: new Map(), outreach: new Map(), rounds: new Map(), roundItems: new Map(), settings: new Map() }; }
  const ser = v => JSON.stringify(v);
  const nowIso = () => new Date().toISOString();

  function settingsRows(obj) { return Object.keys(obj || {}).map(k => ({ key: k, value: obj[k] })); }
  function rowsToSettings(rows) { const o = {}; (rows || []).forEach(r => { o[r.key] = r.value; }); return o; }

  function snapshotFromState() {
    const s = freshSnap();
    ENTITY_STORES.forEach(n => state[n].forEach(r => s[n].set(r.id, ser(r))));
    settingsRows(state.settings).forEach(r => s.settings.set(r.key, ser(r)));
    return s;
  }

  function assignState(d) {
    state.version = d.version;
    state.students = d.students; state.meetings = d.meetings; state.attendance = d.attendance;
    state.servants = d.servants; state.auditLog = d.auditLog || []; state.outreach = d.outreach || []; state.settings = d.settings || {};
    state.rounds = d.rounds || []; state.roundItems = d.roundItems || [];
  }

  /* ---------- قراءة كل شيء من القاعدة (معاملة قراءة واحدة = لقطة متسقة) ---------- */
  async function readAll() {
    return DB.transaction([...ALL_DATA_STORES, 'metadata'], 'readonly', async s => {
      const out = {};
      for (const n of ENTITY_STORES) out[n] = await DB.reqP(s[n].getAll());
      out.settings = rowsToSettings(await DB.reqP(s.settings.getAll()));
      const dv = await DB.reqP(s.metadata.get('dataVersion'));
      out.version = dv ? dv.value : hooks.dataVersion;
      return out;
    });
  }

  /* حارس القراءة: السيرفر مايمسحش الشاشة.
     لو الرد سليم الشكل لكن كل المخازن فاضية والذاكرة فيها سجلات، ده مش «قاعدة فاضية»
     ده عطل — بنرفض ونحتفظ باللي في الذاكرة بدل ما نعرض تطبيق فاضي. */
  function emptyPullError() {
    const err = new Error('pull: server returned zero rows while the app holds data');
    err.ktEmptyPull = true;
    err.friendly = 'السيرفر رجّع صفر سجلات، فما عرضناش تطبيق فاضي. البيانات اللي على الشاشة ما اتمسحتش. جرّب تحديث الصفحة، ولو المشكلة فضلت راجع حالة المشروع على Supabase.';
    return err;
  }
  async function reload() {
    const t = scopeTicket();
    const d = await readAll();
    /* القراءة ممكن تطول، والحساب ممكن يتبدّل في النص: حالة حساب A ما تتحطش تحت B،
       واللقطة ما تتكتبش على uid الحساب الجديد */
    if (!scopeStill(t)) return state;
    const had = ENTITY_STORES.some(n => (state[n] || []).length > 0);
    const empty = ENTITY_STORES.every(n => (d[n] || []).length === 0);
    if (had && empty) throw emptyPullError();
    assignState(d);
    snap = snapshotFromState();
    const ls = await DB.getMeta('lastSave');
    if (!scopeStill(t)) return state;
    lastSaveAt = ls || null;
    await snapshotAttempt('pull');
    return state;
  }

  /* ---------- الحفظ التفاضلي ---------- */
  /* لقطة ثابتة (immutable) لما سيُحفظ: كل عملية تُنفَّذ بشكل متزامن في لحظة واحدة، فلا تتخللها أي تعديلات على الذاكرة.
     - puts: نسخ عميقة (structuredClone) من السجلات المتغيّرة، فلا تتأثر بتعديلات الذاكرة أثناء المعاملة غير المتزامنة.
     - next: خريطة التجزئة (JSON) لكل السجلات كما كانت لحظة الالتقاط تمامًا؛ تصبح snap فقط بعد نجاح المعاملة.
       هكذا أي تعديل يحدث أثناء الحفظ يبقى مختلفًا عن snap فيُكتشف ويُحفظ في الحفظ التالي. */
  /* الحذف ما بيتولّدش من فرق الحالة.
     صف ناقص من الذاكرة مش دليل إن المستخدم مسحه: الذاكرة ممكن تكون لسه ما شافتش الصف
     (فتح على جهاز تاني، لقطة قديمة، قراءة ناقصة). قبل كده أي فرق زي ده كان بيتحوّل
     لعملية حذف على السيرفر عند أول حفظ عادي — يعني جولة موجودة تتمسح من غير ما حد يمسحها.
     دلوقتي الحذف لازم نيّة صريحة: ضغطة معناها حذف. */
  const delIntents = new Set();
  /* FIX-058: الاستعادة الصريحة (ملف نسخة احتياطية) هي الوحيدة اللي مسموح لها تعيد
     إنشاء صف اتمسح على جهاز تاني؛ عملياتها بتحمل restore=true والسيرفر بيمسح الأثر. */
  let restoreMode = false;
  function setRestoreMode(on) { restoreMode = !!on; }
  const intentKey = (n, id) => n + '|' + String(id);
  function markDelete(n, ids) {
    (Array.isArray(ids) ? ids : [ids]).forEach(id => { if (id != null) delIntents.add(intentKey(n, id)); });
    return delIntents.size;
  }
  function hasIntent(n, id) { return delIntents.has(intentKey(n, id)); }
  function clearIntents(diff) {
    ENTITY_STORES.forEach(n => (diff.dels[n] || []).forEach(id => delIntents.delete(intentKey(n, id))));
    (diff.dels.settings || []).forEach(k => delIntents.delete(intentKey('settings', k)));
  }
  /* ---------- كروت التعارض ----------
     من لحظة التعارض، الصف في الذاكرة هو نسخة السيرفر بالحرف (adoptServer تحت)، وقيمة المستخدم
     المرفوضة عايشة في الكارت بس — مصدر واحد، مش نسختين بيتنافسوا على الذاكرة. فمفيش حاجة
     «متحجزة» في الفرق، ومفيش قيمة تتبعت لوحدها في حفظ تاني، ومفيش حاجة تضيع مع إعادة فتح.
     اللي بنحتاجه من الكارت وقت أي تعديل جديد على نفس الصف: رقم نسخته (يبقى أساس التعديل
     الجديد) ومعرّفه (يتشال في نفس الحفظة). */
  function cardsByKey() {
    const map = new Map();
    readRejected().forEach(r => {
      const c = (r && r.kind === 'conflict') ? r.conflict : null;
      if (!c || !c.store || c.id == null) return;
      map.set(String(c.store) + '|' + String(c.id), { id: r.id, conflict: { store: String(c.store), id: String(c.id), rev: c.rev } });
    });
    return map;
  }
  /* تعديل الاجتماع اللي مصدره تسجيل الحضور نفسه (lifecycle وattendanceCompletedAt) مش شغل
     المستخدم، فما بيتحسبش في «n معلّق»: الخادم بيكتبه مع الحضور. */
  function onlyLifecycleChanged(prevJ, nextJ) {
    try {
      const strip = t => { const c = Object.assign({}, JSON.parse(t)); delete c.lifecycle; delete c.attendanceCompletedAt; return c; };
      return ser(strip(prevJ)) === ser(strip(nextJ));
    } catch (_) { return false; }
  }

  function computeDiff() {
    const diff = { puts: {}, dels: {}, count: 0, next: freshSnap(), skipped: 0, replaced: [], delRows: {} };
    const cards = cardsByKey();
    ENTITY_STORES.forEach(n => {
      const cur = diff.next[n]; const puts = []; const dels = [];
      state[n].forEach(r => {
        /* صف واحد بلا معرّف ما يقفلش التطبيق: بيتخطى في الحفظ وبيتسجل، بدل ما يرمي
           خطأ في نص التشغيل (حصل 20 ديسمبر 2025 مع صف سجل من غير data.id). */
        if (!r || r.id == null) { diff.skipped++; try { console.warn('سجل بلا معرّف في ' + n + ' — اتخطى في الحفظ'); } catch (_) { } return; }
        if (cur.has(r.id)) throw new Error('معرّف مكرر في ' + n + ': ' + r.id);
        const j = ser(r); cur.set(r.id, j);
        /* الصف اللي عليه كارت: أي فرق فيه بعد كده هو تعديل جديد بقرار المستخدم — بيتبعت على
           نسخة التعارض والكارت بيتشال معاه. القيمة المرفوضة نفسها مش في الذاكرة أصلًا. */
        if (snap[n].get(r.id) !== j) {
          const card = cards.get(n + '|' + String(r.id));
          if (card) diff.replaced.push(card);
          if (n === 'meetings' && onlyLifecycleChanged(snap[n].get(r.id), j)) (diff.derived = diff.derived || new Set()).add(String(r.id));
          puts.push(structuredClone(r));
        }
      });
      snap[n].forEach((_, id) => {
        if (cur.has(id) || !hasIntent(n, id)) return;
        const card = cards.get(n + '|' + String(id));
        if (card) diff.replaced.push(card);
        dels.push(id);
        try { (diff.delRows[n] = diff.delRows[n] || {})[id] = JSON.parse(snap[n].get(id)); } catch (_) { }
      });
      /* نيّة حذف لصف لسه ما وصلش اللقطة (حفظته لسه في الطابور): لازم تتحوّل لعملية حذف
         برضه. من غيرها الرفع القديم بيفضل في الطابور والسيرفر بيرجّع العلامة اللي المستخدم
         مسحها — نفس العطل، بس على جهاز مقطوع. */
      if (delIntents.size) {
        delIntents.forEach(k => {
          const bar = k.indexOf('|');
          if (bar < 0 || k.slice(0, bar) !== n) return;
          const id = k.slice(bar + 1);
          if (cur.has(id) || snap[n].has(id) || dels.indexOf(id) >= 0) return;
          dels.push(id);
        });
      }
      diff.puts[n] = puts; diff.dels[n] = dels; diff.count += puts.length + dels.length;
    });
    const curS = diff.next.settings; const sPuts = []; const sDels = [];
    settingsRows(state.settings).forEach(r => { const j = ser(r); curS.set(r.key, j); if (snap.settings.get(r.key) !== j) sPuts.push(structuredClone(r)); });
    snap.settings.forEach((_, k) => { if (!curS.has(k) && hasIntent('settings', k)) sDels.push(k); });
    diff.puts.settings = sPuts; diff.dels.settings = sDels; diff.count += sPuts.length + sDels.length;
    return diff;
  }

  async function doCommit() {
    const diff = computeDiff();
    if (!diff.count) return { written: 0, sent: [] };
    const touched = ALL_DATA_STORES.filter(n => diff.puts[n].length || diff.dels[n].length);
    const stamp = nowIso();
    await DB.transaction([...touched, 'metadata'], 'readwrite', async s => {
      for (const n of touched) {
        for (const id of diff.dels[n]) await DB.reqP(s[n].delete(id));
      }
      /* الحذف أولًا ثم الكتابة: يتجنب تعارض الفهرس الفريد عند استبدال سجل بآخر بنفس (اجتماع، مخدوم) */
      for (const n of touched) {
        for (const r of diff.puts[n]) await DB.reqP(s[n].put(r));
      }
      await DB.reqP(s.metadata.put({ key: 'lastSave', value: stamp }));
      await DB.reqP(s.metadata.put({ key: 'dataVersion', value: hooks.dataVersion }));
    });
    snap = diff.next;          /* ما كُتب فعلًا (لقطة لحظة الالتقاط) وليس الحالة الحالية للذاكرة */
    clearIntents(diff);        /* النيّة استُهلكت بعد ما الحذف اتنفّذ فعلًا */
    if (root.KTRole && !root.KTRole.isAdmin() && diff.puts.attendance && diff.puts.attendance.length) {
      /* الخادم: السيرفر بيختم اسم المسجِّل. بنجيب الختم ونحطه في الذاكرة عشان يظهر فورًا من غير ما يتحسب تعديل جديد */
      try {
        const fresh = await readAll();
        const byId = new Map((fresh.attendance || []).map(r => [r.id, r]));
        diff.puts.attendance.forEach(p => {
          const f = byId.get(p.id); const cur = state.attendance.find(r => r.id === p.id);
          if (f && cur && f.recordedBy) {
            ['recordedBy', 'recordedByUid', 'recordedAt'].forEach(k => { if (f[k] !== undefined) cur[k] = f[k]; });
            diff.next.attendance.set(p.id, ser(cur));
          }
        });
      } catch (_) { /* العرض بس؛ الحفظ تم */ }
    }
    lastSaveAt = stamp;
    notifyOthers();
    await snapshotAttempt('save');
    return { written: diff.count, sent: diffToOps(diff) };
  }

  /* يحفظ كل تغييرات الذاكرة. طلبات الحفظ تُنفَّذ بالتتابع. يرمي خطأً إن فشل (بعد التراجع الكامل في القاعدة). */
  function commit() {
    const p = queue.then(doCommit);
    queue = p.catch(() => {});
    return p;
  }

  /* حفظ ثم، عند الفشل، إعادة الذاكرة إلى ما هو محفوظ فعلًا. يعيد الخطأ لمن استدعى ليعرضه. */
  async function commitOrRollback() {
    try { return await commit(); }
    catch (e) { try { await queue.catch(() => {}); await reload(); } catch (_) { /* تجاهل */ } throw e; }
  }

  /* ---------- طابور الحفظ المحلي: التغيير ما يضيعش لو النت قطع ----------
     الفكرة: الذاكرة (state) فيها التغيير، و snap فيها آخر حاجة اتأكد إنها اتحفظت.
     لو الحفظ فشل، بنكتب الفرق (نفس اللي كان هيتكتب) في localStorage، وبنسيب الذاكرة زي ما هي.
     أول ما النت يرجع — أو أول ما التطبيق يفتح تاني — بنعيد نفس العمليات.
     إعادة الإرسال آمنة: كل صف بيتكتب بمفتاحه (id)، فالتكرار بيحط نفس القيمة، والحذف المكرر مش بيأثر. */
  /* الطابور مربوط بالحساب: على موبايل مشترك، حساب تاني ما يرفعش شغل حساب قبله.
     المفتاح القديم (من غير حساب) بيترحّل مرة واحدة لمفتاح الحساب الحالي، وبيتمسح عند تسجيل الخروج. */
  const PENDING_KEY_BASE = 'kt-pending-writes-v1';
  let accountScope = '';
  function pendingKey() { return accountScope ? PENDING_KEY_BASE + ':' + accountScope : PENDING_KEY_BASE; }
  /* ---------- بوابة واحدة لكل حذف لبايتات الطابور ----------
     مفيش حذف مباشر لبايتات الطابور في أي مكان تاني: كل مسار بيعدّي من هنا.
     الشرط: البايتات ما تتمسحش إلا لو (أ) فيه نسخة متحققة في مكان تاني، أو (ب) المستخدم طلب الحذف بنفسه.
     ولو الحفظ الجانبي فشل (blocked) ما فيش حذف خالص — البايتات الأصلية تفضل مكانها.
     كل محاولة بتتسجل، والفحوص بتقرا السجل ده. */
  const queueDeletions = [];
  /* ---------- نقطة الاختناق للقرارات ----------
     كل قرار «اتحفظ» أو «ده يتمسح» أو «القفل يتفتح» بيعدّي من هنا، والدليل وسيط إجباري.
     من غير دليل مطابق القرار بيترفض — مش بيترجع صح افتراضي. */
  const decisionLog = [];
  const PROOF_RULES = {
    /* صف تعارض من غير نسخة الطرف التاني مش قرار: المستخدم ما يقدرش يقرر حاجة ما شفهاش */
    conflict: p => p && p.from === 'server-report' && p.server != null && p.client != null,
    /* الدليل لازم يقول من فين جاله: قراءة راجعة من المخزن، مش مجرد إن نداء الكتابة رجع */
    stored: p => p && p.ok === true && p.from === 'read-back',
    removed: p => p && (p.verified === true || p.userAsked === true),  /* نسخة متحققة أو طلب مستخدم */
    unlocked: p => p && p.classified === true && p.corrupt === false && p.from === 'read',
  };
  function decide(kind, proof, detail) {
    const rule = PROOF_RULES[kind];
    const rec = { at: nowIso(), kind, ok: false, why: '', detail: detail || '' };
    if (!rule) { rec.why = 'unknown-kind'; decisionLog.push(rec); return false; }
    if (!rule(proof)) { rec.why = 'no-proof'; decisionLog.push(rec); return false; }
    rec.ok = true; decisionLog.push(rec); return true;
  }
  function decisionTrace() { return decisionLog.slice(); }
  function releaseQueueBytes(target, opts) {
    /* البوابة دي بتحذف بايتات: تذكرة على الدخول، وإعادة فحص قبل الحذف نفسه.
       الحذف المؤجل بعد تبديل الحساب كان بيمسح تحت حساب تاني (REV-047). */
    const t = scopeTicket();
    const o = opts || {};
    const rec = { at: nowIso(), store: (target && target.store) || '', key: (target && target.key) || '', reason: o.reason || '', ok: false, why: '' };
    if (o.blocked === true) { rec.why = 'blocked'; queueDeletions.push(rec); return Promise.resolve(rec); }
    /* القرار نفسه من نقطة الاختناق: من غير دليل مطابق مفيش حذف */
    if (!decide('removed', { verified: o.verified === true, userAsked: o.userAsked === true }, rec.store + ' ' + rec.key)) {
      rec.why = 'no-proof'; queueDeletions.push(rec); return Promise.resolve(rec);
    }
    if (!scopeStill(t)) { rec.why = 'scope-changed'; queueDeletions.push(rec); return Promise.resolve(rec); }
    if (rec.store === 'idb') {
      const p = Promise.resolve(root.KTDB.queueDel(rec.key)).then(() => { rec.ok = true; queueDeletions.push(rec); return rec; },
        e => { rec.why = String((e && e.message) || e); queueDeletions.push(rec); return rec; });
      return p;
    }
    try { localStorage.removeItem(rec.key); rec.ok = true; } catch (e) { rec.why = String((e && e.message) || e); }
    queueDeletions.push(rec);
    return Promise.resolve(rec);
  }
  function queueDeletionLog() { return queueDeletions.slice(); }
  function setAccountScope(id) {
    const next = id ? String(id) : '';
    if (next === accountScope) return;
    /* كل حاجة في الذاكرة مربوطة بالحساب: قائمة مرفوض، أعلام تخزين، ونسخة تالفة.
       من غير التصفير ده حساب تاني بيشوف مرفوضات الحساب الأول (مراجعة Muse REV-033). */
    rejectedMemory = null; rejectedStoreFailed = false; rejectedStoreNotified = false;
    corruptInfo = null; corruptNotified = false; corruptBlocked = false;
    pendingStoreFailed = false; pendingStoreFailedNotified = false;
    lastSaveError = null;
    /* نيّات الحذف كمان ملك الحساب اللي اتقالت فيه: نيّة معلّقة على حساب قديم ما تتحوّلش
       لعملية حذف تحت الحساب الجديد لو الصف غاب من الذاكرة بعد تبديل النطاق. */
    delIntents.clear();
    /* مفيش ترحيل: طابور قديم غير مربوط بحساب ما يترفعش لحساب بيدخل بعده على جهاز مشترك.
       بيفضل مكانه زي ما هو، وبيتعرض في الإعدادات (legacyPending)، وما بيتمسحش. */
    accountScope = next;
    scopeGen++;
    /* بصمات المسح بتاعة الحساب القديم ما تفضلش مقروءة تحت الجديد */
    scanHashes = readScanHashes();
    idbQueueCorrupt = false;              /* الفساد ملك الحساب اللي اتلقى فيه */
    snapshotState = null; snapshotError = null; snapshotNotified = false;
    /* الطابور نفسه كمان: نسخة الذاكرة بتاعة الحساب القديم ما تفضلش مقروءة أو قابلة للرفع
       تحت الحساب الجديد. بنصفّرها ونقرا طابور الحساب الجديد من مفتاحه. */
    queueCache = null; queueLoaded = false; queueMigrated = null;
    if (idbQueue()) { try { loadQueue().catch(() => { queueLoaded = true; }); } catch (_) { queueLoaded = true; } }
    notifyPending();
  }
  /* الطابور القديم اللي ملهوش حساب: بيتعرض، وما بيتبعتش، وما بيتمسحش */
  function legacyPending() {
    const copies = legacyCorruptKeys().length;
    let raw = null;
    try { raw = localStorage.getItem(PENDING_KEY_BASE); } catch (_) { return { count: 0, at: null, corrupt: false, empty: false, copies }; }
    /* مفيش طابور قديم لكن فيه نسخ تالفة منه: النسخ دي لسه محتاجة طريق (تنزيل/مسح) */
    if (!raw) return copies ? { count: 0, at: null, corrupt: false, empty: true, copies } : null;
    try {
      const o = JSON.parse(raw);
      const ops = o && Array.isArray(o.ops) ? o.ops : null;
      if (!ops) return { count: 0, at: null, corrupt: true, empty: false, copies };
      /* طابور فاضي مش طابور تالف: ما نعلّقش بانر «تالف» على حاجة مالهاش محتوى */
      return { count: ops.length, at: (o && o.at) || null, corrupt: false, empty: ops.length === 0, copies };
    } catch (_) { return { count: 0, at: null, corrupt: true, empty: false, copies }; }
  }
  function dropPending(opts) {
    if (!(opts && opts.userAsked)) {
      /* مفيش حذف من غير طلب صريح — والرفض بيتسجل زي أي محاولة حذف */
      releaseQueueBytes({ store: 'ls', key: pendingKey() }, { reason: 'user-drop' });
      releaseQueueBytes({ store: 'idb', key: queueKey() }, { reason: 'user-drop' });
      return { removed: false, why: 'no-proof' };
    }
    if (queueBackend === 'idb') { queueCache = null; try { persistQueue(); } catch (_) { } }
    try {
      releaseQueueBytes({ store: 'ls', key: pendingKey() }, { reason: 'user-drop', userAsked: true });
      releaseQueueBytes({ store: 'ls', key: PENDING_KEY_BASE }, { reason: 'user-drop', userAsked: true });
      /* قوائم المرفوض: مش بايتات طابور، لكنها شايلة عمليات مرفوضة بذاتها — بتخرج من البوابة برضه */
      releaseQueueBytes({ store: 'ls', key: rejectedKey() }, { reason: 'user-drop', userAsked: true });
      releaseQueueBytes({ store: 'ls', key: REJECTED_KEY_BASE }, { reason: 'user-drop', userAsked: true });
      releaseQueueBytes({ store: 'ls', key: droppedKey() }, { reason: 'user-drop', userAsked: true });
      releaseQueueBytes({ store: 'ls', key: REJECTED_DROPPED_BASE }, { reason: 'user-drop', userAsked: true });
    } catch (_) { }
  }
  let lastSaveError = null;
  /* سبب آخر فشل إرسال: 'auth' جلسة، 'transient' نت/سيرفر، 'permanent' رفض. الشريط
     بيقول السبب الحقيقي بدل ما يقول «مستني النت» على كل حاجة. */
  let lastFailKind = null;
  let opSeq = 0;
  let corruptInfo = null, corruptNotified = false;

  /* فساد الطابور مش «مفيش طابور»: البايتات اللي كانت على الجهاز بتتحفظ جانبًا،
     وبنقول للمستخدم مرة واحدة، والحفظ الجديد ما بيكتبش فوقها. */
  let corruptBlocked = false;
  /* فساد قائم في مخزن IDB نفسه: القفل بيفضل مقفول لحد ما البايتات دي تتحل */
  let idbQueueCorrupt = false;
  let scopeGen = 0;                       /* جيل النطاق: أي تغيير حساب في النص بيبطل العمل الجاري */
  /* ---------- قاعدة النطاق عبر الـawait ----------
     أي دالة async بتقرا أو بتكتب الطابور: بتاخد تذكرة مرة واحدة على الدخول (الجيل + المفاتيح)،
     وبعد كل await بتتأكد إن الجيل ما اتغيّرش قبل أي كتابة أو تخزين في الكاش. لو اتغيّر، العملية
     بتترفض بالكامل — مش بتكتب شغل حساب تحت حساب تاني. */
  function accountScopeId() { return accountScope; }
  function scopeTicket() { return { gen: scopeGen, scope: accountScope, qKey: queueKey(), pKey: pendingKey() }; }
  function scopeStill(t) { return !!t && t.gen === scopeGen && t.scope === accountScope; }
  function staleScope() { const e = new Error('scope-changed'); e.staleScope = true; return e; }
  async function afterScope(t) { if (!scopeStill(t)) throw staleScope(); return true; }
  /* البايتات تالفة ولا لأ — الوجود لوحده مش دليل. القفل والمسح الاتنين بيعتمدوا على الفحص ده،
     وإلا تنظيف نسخة جانبية بيقفل الحفظ ويحط طابور سليم تحت زر مسح (مراجعة Muse REV-035). */
  function queueLooksCorrupt(raw) {
    if (raw == null) return false;
    try { const o = JSON.parse(String(raw)); return !o || !Array.isArray(o.ops); } catch (_) { return true; }
  }
  /* المفاتيح المسموح للواجهة تقراها أو تمسحها: نسخ الحساب الحالي، أو نسخ الطابور غير المربوط */
  function keyInScope(k) {
    const key = String(k || '');
    /* نسخ الفساد بتيجي من المخزنين: مفتاح الطابور (localStorage) ومفتاح IDB.
       الاتنين للحساب الحالي بس — مفتاح حساب تاني ما يتقريش ولا يتمسح من هنا. */
    return key.indexOf(pendingKey() + ':corrupt:') === 0
      || key.indexOf(PENDING_KEY_BASE + ':corrupt:') === 0
      || key.indexOf(queueKey() + ':corrupt:') === 0;
  }
  function quarantinePending(raw, why) {
    const at = nowIso();
    const dest = pendingKey() + ':corrupt:' + at.replace(/[:.]/g, '-');
    let moved = false, readBack = null;
    try { localStorage.setItem(dest, String(raw)); readBack = localStorage.getItem(dest); moved = readBack === String(raw); } catch (_) { /* مساحة أو منع تخزين: ما نمسحش الأصل */ }
    if (moved) releaseQueueBytes({ store: 'ls', key: pendingKey() }, { reason: 'quarantine', verified: true });
    else corruptBlocked = true;          /* البايتات لسه مكانها: ممنوع أي كتابة فوقها، وممنوع أي حذف */
    corruptInfo = { at, bytes: String(raw || '').length, movedTo: moved ? dest : '', keptInPlace: !moved, why: String(why || '') };
    if (!corruptNotified) {
      corruptNotified = true;
      try {
        if (root.toast) root.toast(moved
          ? 'الطابور المحفوظ على الجهاز اتلف، وحفظناه جانبًا بدل ما يتمسح. راجع التعديلات المعلّقة.'
          : 'الطابور المحفوظ على الجهاز اتلف، ومقدرناش نحفظ نسخة منه — مش هنكتب فوقه. نزّله أو امسحه من الإعدادات.');
      } catch (_) { }
    }
  }
  /* نسخ الطابور التالف المحفوظة على الجهاز — بتتعرض بعد إعادة التحميل كمان، مش في الذاكرة بس */
  /* نسخ الطابور التالف بتاعة الحساب الحالي بس: جهاز مشترك ما يعرضش ولا يمسح نسخة حساب تاني
     (مراجعة Muse REV-034، البند 1). نسخ الطابور غير المربوط ليها مسارها في بطاقة «شغل قديم». */
  function corruptKeys() {
    /* نسخ الفساد بتتحفظ تحت مفتاح الطابور (pendingKey) في المخزنين، وده النطاق اللي بيتعرض ويتشال.
       بنقبل كمان النسخ القديمة اللي اتحفظت تحت queueKey — عشان ما يفضلش بايت محفوظ بلا مالك ولا مخرج. */
    const prefixes = [pendingKey() + ':corrupt:', queueKey() + ':corrupt:'];
    const out = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && prefixes.some(x => k.indexOf(x) === 0) && out.indexOf(k) < 0) out.push(k);
      }
    } catch (_) { }
    return out;
  }
  function legacyCorruptKeys() {
    const prefix = PENDING_KEY_BASE + ':corrupt:';
    const out = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.indexOf(prefix) === 0) out.push(k);
      }
    } catch (_) { }
    return out;
  }
  function readCorrupt(key) {
    if (!keyInScope(key)) return null;
    try { return localStorage.getItem(String(key)); } catch (_) { return null; }
  }
  function clearCorrupt(keys, opts) {
    const wanted = keys && keys.length ? keys : corruptKeys();
    const userAsked = !!(opts && opts.userAsked);
    /* نسخ الطابور التالفة هي بايتات طابور محفوظة — بتخرج من نفس البوابة زي أي بايت تاني،
       ومش بتتمسح غير لما المستخدم يطلب (وممكن ينزّلها الأول من الإعدادات). */
    wanted.filter(keyInScope).forEach(k => releaseQueueBytes({ store: 'ls', key: k }, { reason: 'corrupt-copy', userAsked }));
    /* حالة القفل بتتظبط في كل نداء، سواء اتمسح حاجة أو لأ (I69): القفل بيشاور على اللي
       في مكانه دلوقتي. لو البايتات التالفة لسه مكانها → مقفول، ولو اللي في المكان سليم → مفتوح.
       ده لازم يحصل قبل أي return، وإلا القفل يفضل معلّق على حالة قديمة. */
    let raw = null;
    try { raw = localStorage.getItem(pendingKey()); } catch (_) { }
    const lsCorrupt = queueLooksCorrupt(raw);
    /* الحسم بيشمل المخزنين: فساد IDB بيفضل مقفول حتى لو localStorage سليم أو فاضي */
    if (lsCorrupt || idbQueueCorrupt) {
      corruptBlocked = true;
      corruptInfo = Object.assign({}, corruptInfo || {}, { keptInPlace: true, why: idbQueueCorrupt ? 'idb queue corrupt' : (corruptInfo && corruptInfo.why) || 'localStorage queue corrupt' });
    } else { corruptBlocked = false; corruptInfo = null; corruptNotified = false; }
    /* البايتات التالفة في IDB بتتشال بس بطلب المستخدم، ومن نفس البوابة، والقفل بيتفتح بعدها */
    if (userAsked && idbQueueCorrupt) {
      /* مش بنمسح على قديمة العلم: بنقرا السجل الحالي ونصنّفه من جديد.
         لو بقى طابورًا سليمًا (مثلًا دمج ناجح كتب فوقه) ما بنمسحوش — بنصفّر العلم بس. */
      const t = scopeTicket();
      const key = t.qKey;
      Promise.resolve(root.KTDB.queueGet(key)).then(rec => {
        if (!scopeStill(t)) return null;
        const corruptNow = !!rec && !Array.isArray(rec.ops);
        if (decide('unlocked', { classified: true, corrupt: corruptNow, from: 'read' }, 'idb clear')) {
          idbQueueCorrupt = false;
          if (!queueLooksCorrupt(raw)) { corruptBlocked = false; corruptInfo = null; corruptNotified = false; }
          notifyPending();
          return null;
        }
        if (!corruptNow) { idbQueueCorrupt = false; notifyPending(); return null; }
        return releaseQueueBytes({ store: 'idb', key }, { reason: 'user-clear-idb-corrupt', userAsked: true }).then(r => {
          /* الحذف المؤجل بيكمّل بعد ما الدالة خلصت: لو النطاق اتحرك في النص، تصفير الأعلام هنا
             بيفتح قفل فساد حساب تاني ويخلي الكتابة تدوس على سجله التالف. */
          if (!scopeStill(t)) return null;
          if (r && r.ok) {
            idbQueueCorrupt = false;
            if (!queueLooksCorrupt(raw)) { corruptBlocked = false; corruptInfo = null; corruptNotified = false; }
            notifyPending();
          }
        });
      }).catch(() => { });
    }
    notifyPending();
    /* «اتمسح» معناه إن بايتات في نطاق الحساب ده اتمسح فعلًا — مش إن حد طلب حذف مفتاح مش بتاعه */
    const inScope = wanted.filter(keyInScope).length;
    return { removed: userAsked && inScope > 0, why: userAsked ? '' : 'no-proof', blocked: corruptBlocked, idbCorrupt: idbQueueCorrupt };
  }

  /* البايتات التالفة اللي في مكانها: تنزيلها ومسحها — والمسح هو اللي بيرفع القفل */
  function blockedRaw() { try { return localStorage.getItem(pendingKey()); } catch (_) { return null; } }
  function discardCorruptInPlace() {
    const raw = blockedRaw();
    /* ما نمسحش طابور سليم أبدًا: لو البايتات مش تالفة، بنرفع القفل ونسيب الشغل مكانه */
    if (!queueLooksCorrupt(raw)) {
      corruptBlocked = false; corruptInfo = null; corruptNotified = false;
      notifyPending();
      return false;
    }
    releaseQueueBytes({ store: 'ls', key: pendingKey() }, { reason: 'user-discard', userAsked: true });
    corruptBlocked = false; corruptInfo = null; corruptNotified = false;
    notifyPending();
    return true;
  }
  /* ---------- مخزن الطابور: IndexedDB أولًا، وlocalStorage مسار احتياطي ----------
     القراءة متزامنة من نسخة في الذاكرة، والكتابة بتتكتب على IDB بالخلفية.
     لو IDB مش متاح أو الترحيل فشل، الطابور بيفضل على localStorage زي قبل كده — التطبيق ما بيقفش. */
  let queueCache = null, queueBackend = 'localStorage', queueMigrated = null, migrateNotified = false, queueLoaded = false;
  let persistChain = Promise.resolve();
  const queueKey = () => 'queue:' + (accountScope || 'unbound');
  const idbQueue = () => !!(root.KTDB && typeof root.KTDB.queueGet === 'function' && typeof root.KTDB.queueSet === 'function');

  function adoptQueue(o) {
    if (!o || !Array.isArray(o.ops)) return null;
    opSeq = Math.max(opSeq, Number(o.seq) || 0, ...o.ops.map(x => Number(x && x.seq) || 0));
    if (!o.ops.length) return null;
    return Object.assign({}, o, { ops: normalizeOps(o.ops, o.at) });
  }

  /* فحص سجل IDB في أي وقت: بيكتشف الفساد اللي بيظهر بعد الفتح، وبيحفظ نسخة منه جانبًا قبل أي كتابة.
     بيرجّع { corrupt: bool } — وبيستخدمه loadQueue وflushPending. */
  async function inspectQueueStore() {
    const t = scopeTicket();
    if (!idbQueue()) return { corrupt: false };
    let stored = null;
    try { stored = await root.KTDB.queueGet(t.qKey); } catch (_) { return { corrupt: false }; }
    if (!scopeStill(t)) return { corrupt: false, stale: true };
    if (!stored) return { corrupt: false };
    if (Array.isArray(stored.ops)) return { corrupt: false };
    const at = nowIso();
    const dest = t.pKey + ':corrupt:' + at.replace(/[:.]/g, '-');
    let kept = '';
    try { localStorage.setItem(dest, JSON.stringify(stored)); kept = localStorage.getItem(dest) === JSON.stringify(stored) ? dest : ''; } catch (_) { }
    if (!scopeStill(t)) return { corrupt: true, stale: true };
    idbQueueCorrupt = true;
    corruptBlocked = true;
    corruptInfo = { at, bytes: JSON.stringify(stored).length, movedTo: kept, keptInPlace: !kept, why: 'idb queue corrupt (seen while open)' };
    if (!kept) { corruptInfo.why = 'idb queue corrupt (seen while open, copy failed)'; }
    if (!corruptNotified) {
      corruptNotified = true;
      try { if (root.toast) root.toast('الطابور المحفوظ في تخزين الجهاز اتلف، وحفظناه جانبًا بدل ما يتمسح.'); } catch (_) { }
    }
    notifyPending();
    return { corrupt: true, kept };
  }

  /* أول قراءة بعد فتح التطبيق: IDB، ثم أي طابور قديم في localStorage — الاتنين بيتدمجوا،
     لأن التطبيق ممكن يفتح من اللقطة (ومسار اللقطة مش بيمر على init)، فيتكتب تعديل في localStorage
     وIDB فيه شغل تاني. من غير الدمج ده التعديل يفضل يتيم للأبد وما يت uploadش. */
  async function loadQueue() {
    const t = scopeTicket();
    if (!idbQueue()) { queueBackend = 'localStorage'; queueLoaded = true; const q = readLegacyQueue(); notifyPending(); return q; }
    queueBackend = 'idb';
    /* ١) اللي في IDB */
    let stored = null, storedCorrupt = null;
    try { stored = await root.KTDB.queueGet(t.qKey); } catch (_) { stored = null; }
    if (!scopeStill(t)) return null;                 /* الحساب اتغيّر في النص: ما نكمّلش */
    if (stored && (!Array.isArray(stored.ops) || typeof stored !== 'object')) storedCorrupt = stored;
    /* ٢) اللي في localStorage، ولو تالف بيتحفظ جانبًا بدل ما يتمسح أو يتجاهل */
    let legacy = null, legacyCorrupt = null;
    let raw = null;
    try { raw = localStorage.getItem(t.pKey); } catch (_) { raw = null; }
    if (raw) {
      try {
        const o = JSON.parse(raw);
        if (o && Array.isArray(o.ops)) legacy = o; else legacyCorrupt = 'shape';
      } catch (e) { legacyCorrupt = String((e && e.message) || e); }
      if (legacyCorrupt) { quarantinePending(raw, 'idb-load: ' + legacyCorrupt); legacy = null; }
    }
    if (storedCorrupt) {
      /* سجل IDB تالف: بنحفظ شكله في نفس مكان المحجوز، وما بنكتبش فوقه قبل ما يتحفظ */
      const at = nowIso();
      /* تحت مفتاح الطابور مش مفتاح IDB: ده اللي بيخلي النسخة تتعرض وتتشال زي نسخ localStorage */
      const dest = t.pKey + ':corrupt:' + at.replace(/[:.]/g, '-');
      let kept = '';
      try { localStorage.setItem(dest, JSON.stringify(storedCorrupt)); kept = localStorage.getItem(dest) === JSON.stringify(storedCorrupt) ? dest : ''; } catch (_) { }
      if (!kept) {
        /* البايتات التالفة ما اتحفظتش في مكان تاني: ممنوع نكتب فوقها */
        corruptBlocked = true; idbQueueCorrupt = true;
        corruptInfo = { at, bytes: JSON.stringify(storedCorrupt).length, movedTo: '', keptInPlace: true, why: 'idb queue corrupt, copy failed' };
        queueLoaded = true; queueCache = null; queueBackend = 'idb';
        if (!corruptNotified) { corruptNotified = true; try { if (root.toast) root.toast('الطابور المحفوظ اتلف ومقدرناش نحفظ نسخة منه — مش هنكتب فوقه. نزّله أو امسحه من الإعدادات.'); } catch (_) { } }
        notifyPending();
        return null;
      }
      idbQueueCorrupt = true;
      corruptInfo = { at, bytes: JSON.stringify(storedCorrupt).length, movedTo: kept, keptInPlace: !kept, why: 'idb queue corrupt' };
      if (!corruptNotified) {
        corruptNotified = true;
        try { if (root.toast) root.toast('الطابور المحفوظ في تخزين الجهاز اتلف، وحفظناه جانبًا بدل ما يتمسح.'); } catch (_) { }
      }
      stored = null;
    }
    const fromIdb = stored && Array.isArray(stored.ops) ? adoptQueue(stored) : null;
    const fromLegacy = legacy ? adoptQueue(legacy) : null;
    const merged = (fromIdb || fromLegacy) ? mergeQueueSources(fromIdb, fromLegacy) : [];
    if (!merged.length) { queueCache = null; queueLoaded = true; queueMigrated = { ok: true, ops: 0, merged: 0 }; notifyPending(); return null; }
    const next = { at: (fromIdb && fromIdb.at) || (fromLegacy && fromLegacy.at) || nowIso(), ops: merged, seq: opSeq };
    try {
      await afterScope(t);
      await root.KTDB.queueSet(t.qKey, next);
      await afterScope(t);
      const check = await root.KTDB.queueGet(t.qKey);
      /* حدّ الـawait ده كمان: التحقق نفسه راح لسجل ممكن يكون بقى بتاع حساب تاني في النص.
         من غير الفحص ده الإفراج عن النسخة القديمة وتصفير القفل وكتابة الكاش بيقعوا تحت الحساب الجديد. */
      if (!scopeStill(t)) return null;
      /* التحقق لازم يثبت إن كل عملية مدمجة وصلت: العدد + بصمة كل عملية + الترتيب.
         «فيه مصفوفة» مش دليل — كتابة ناقصة كانت بتعدّي ويتشال المصدر بعدها. */
      if (!check || !Array.isArray(check.ops)) throw new Error('verify-failed: shape');
      if (check.ops.length !== next.ops.length) throw new Error('verify-failed: count ' + check.ops.length + '/' + next.ops.length);
      const got = check.ops.map(o => opPrint(o) + '#' + (Number(o.seq) || 0)).join('\n');
      const want = next.ops.map(o => opPrint(o) + '#' + (Number(o.seq) || 0)).join('\n');
      if (got !== want) throw new Error('verify-failed: ops differ');
      /* البايتات القديمة بتتمسح من البوابة: لازم نسخة متحققة، وما تكونش محجوزة */
      releaseQueueBytes({ store: 'ls', key: t.pKey }, { reason: 'merged', verified: true, blocked: corruptBlocked });
      idbQueueCorrupt = false;            /* السجل بقى طابورًا سليمًا متحققًا بعد الكتابة */
      decide('unlocked', { classified: !!check, corrupt: !Array.isArray(check && check.ops), from: 'read' }, 'merge read-back');
      queueCache = adoptQueue(next); queueBackend = 'idb'; queueLoaded = true;
      queueMigrated = { ok: true, ops: merged.length, merged: fromLegacy ? fromLegacy.ops.length : 0 };
    } catch (e) {
      /* الحساب اتغيّر في النص: العملية بتترفض. ما نتبنّاش طابور A تحت B،
         وما نعلنش فشل تخزين على جهاز حساب تاني — ده كان نفس تسريب I143 من باب الـcatch. */
      if (!scopeStill(t)) { queueLoaded = true; notifyPending(); return null; }
      /* فشل الكتابة: الطابور القديم بيفضل شغال زي ما هو، وما بنمسحش حاجة */
      queueCache = adoptQueue(next);
      queueBackend = fromLegacy || !fromIdb ? 'localStorage' : 'idb';
      queueLoaded = true;
      queueMigrated = { ok: false, reason: String((e && e.message) || e), ops: merged.length };
      if (queueBackend === 'idb') { pendingStoreFailed = true; }
      if (!migrateNotified) {
        migrateNotified = true;
        try { if (root.toast) root.toast('تعذر نقل التعديلات المعلقة لتخزين الجهاز الجديد — لسه محفوظة زي ما هي.'); } catch (_) { }
      }
    }
    notifyPending();
    return queueCache;
  }
  /* المسار القديم: قراءة واحدة من localStorage مع الحجر لو تالف */
  function readLegacyQueue() {
    let raw;
    try { raw = localStorage.getItem(pendingKey()); } catch (_) { return null; }
    if (!raw) return null;
    try {
      const o = JSON.parse(raw);
      if (!o || !Array.isArray(o.ops)) throw new Error('shape');
      opSeq = Math.max(opSeq, Number(o.seq) || 0, ...o.ops.map(x => Number(x && x.seq) || 0));
      if (!o.ops.length) return null;
      return Object.assign({}, o, { ops: normalizeOps(o.ops, o.at) });
    } catch (e) { quarantinePending(raw, e && e.message); return null; }
  }

  function readPending() {
    if (queueBackend === 'idb') {
      if (queueCache && queueCache.ops && queueCache.ops.length) return queueCache;
      /* IDB فاضي (أو لسه ما اتقراش): الطابور القديم لو موجود يظهر فورًا، ويترحّل في loadQueue.
         ده اللي بيمنع إن شغل محفوظ على الجهاز يبان صفر في أول رسم. */
      return readLegacyQueue();
    }
    return readLegacyQueue();
  }

  /* الكتابة على IDB بالخلفية، وبنتابع فشلها زي فشل localStorage بالظبط */
  function persistQueue() {
    const t = scopeTicket();
    const key = t.qKey, value = queueCache;
    persistChain = persistChain.then(async () => {
      if (!scopeStill(t)) return;                 /* الحساب اتغيّر: مفيش كتابة تحت حساب تاني */
      try {
        /* قبل أي كتابة فوق سجل موجود: يتصنّف. سجل تالف ما يتكتبش فوقه — بتتحفظ نسخة منه ويقفل الحفظ. */
        const before = await root.KTDB.queueGet(key).catch(() => null);
        if (!scopeStill(t)) return;             /* الحساب اتغيّر أثناء التصنيف: مفيش حكم ولا كتابة */
        if (before && !Array.isArray(before.ops)) {
          const at = nowIso();
          /* وجهة النسخة مفتاح A نفسه (t.pKey): pendingKey() هنا كان بيكتب فساد A تحت بادئة B */
          const dest = t.pKey + ':corrupt:' + at.replace(/[:.]/g, '-');
          let kept = '';
          try { localStorage.setItem(dest, JSON.stringify(before)); kept = localStorage.getItem(dest) === JSON.stringify(before) ? dest : ''; } catch (_) { }
          idbQueueCorrupt = true; corruptBlocked = true;
          corruptInfo = { at, bytes: JSON.stringify(before).length, movedTo: kept, keptInPlace: !kept, why: 'idb queue corrupt (write refused)' };
          notifyPending();
          throw new Error('queue store corrupt');
        }
        if (value) {
          if (!scopeStill(t)) return;
          await root.KTDB.queueSet(key, value);
          if (!scopeStill(t)) return;
          /* التحقق: بنقرا اللي اتكتب فعلًا ونقارنه باللي بعتناه — الدليل من القراءة مش من النداء */
          const back = await root.KTDB.queueGet(key).catch(() => null);
          if (!scopeStill(t)) return;           /* التحقق رجع بعد تبديل الحساب: مفيش قرار ولا تصفير أعلام */
          const print = q => (q && Array.isArray(q.ops)) ? q.ops.map(o => opPrint(o) + '#' + (Number(o.seq) || 0)).join('\n') : null;
          const okBack = !!back && print(back) === print(value);
          if (!decide('stored', { ok: okBack, from: 'read-back' }, 'queue ' + key)) throw new Error('queue write not verified');
        }
        else {
          await releaseQueueBytes({ store: 'idb', key }, { reason: 'uploaded', verified: true });
          if (!scopeStill(t)) return;           /* الحذف رجع بعد تبديل الحساب: ما نلمسش أعلام الحساب الجديد */
        }
        pendingStoreFailed = false;
      } catch (e) {
        if (!scopeStill(t)) return;             /* فشل تحت حساب اتغيّر: ما نعلّقش لافتة على الحساب الجديد */
        pendingStoreFailed = true;
        try { console.warn('[data-service] تعذر حفظ الطابور في IndexedDB:', e && e.message); } catch (_) { }
        if (!pendingStoreFailedNotified) {
          pendingStoreFailedNotified = true;
          try { if (root.toast) root.toast('مفيش مساحة على الجهاز لحفظ التعديلات المؤقتة. لو قفلت التطبيق قبل ما النت يرجع، التعديلات هتضيع.'); } catch (_) { }
        }
      }
      notifyPending();
    }).catch(() => { });
    return persistChain;
  }
  function awaitQueuePersist() { return persistChain; }
  function queueBackendInfo() { return { backend: queueBackend, migrated: queueMigrated }; }
  let pendingStoreFailed = false, pendingStoreFailedNotified = false;
  function writePending(o) {
    if (o) o = Object.assign({}, o, { seq: Math.max(opSeq, Number(o.seq) || 0) });
    else clearRetry();                       /* الطابور فضى: مفيش داعي لمحاولة مجدولة */
    /* طابور تالف ما اتحفظش نسخة منه: الكتابة فوقه بتمسح البايتات الأصلية، فبنرفض لحد ما المستخدم يقرر */
    if (o && corruptBlocked) { pendingStoreFailed = true; notifyPending(); return; }
    if (queueBackend === 'idb') {
      queueCache = o || null;
      persistQueue();
      notifyPending();
      return;
    }
    try {
      if (!o) releaseQueueBytes({ store: 'ls', key: pendingKey() }, { reason: 'uploaded', verified: true });
      else localStorage.setItem(pendingKey(), JSON.stringify(o));
      pendingStoreFailed = false;
    }
    catch (e) {
      /* مساحة المتصفح ممتلئة أو التخزين ممنوع: الطابور في الذاكرة بس، ولو الصفحة اتقفلت الشغل يضيع.
         ده مش تفصيلة نتجاهلها — بنسجّلها وبنبلّغ المستخدم مرة واحدة. */
      pendingStoreFailed = true;
      try { console.warn('[data-service] تعذر حفظ طابور الحفظ على الجهاز:', e && e.message); } catch (_) { }
      if (!pendingStoreFailedNotified) {
        pendingStoreFailedNotified = true;
        try { if (root.toast) root.toast('مفيش مساحة على الجهاز لحفظ التعديلات المؤقتة. لو قفلت التطبيق قبل ما النت يرجع، التعديلات هتضيع.'); } catch (_) { }
      }
    }
    notifyPending();
  }
  function diffToOps(diff) {
    const ops = [];
    ALL_DATA_STORES.forEach(n => {
      /* الحذف بياخد نسخة الصف معاه: بعد doCommit اللقطة ما بقتش شايلاه، والكارت محتاج نسخة
         المستخدم عشان يعرضها وقاعدة الإثبات ما ترفضوش. */
      (diff.dels[n] || []).forEach(id => ops.push({ n, k: 'del', id, rec: (diff.delRows && diff.delRows[n] && diff.delRows[n][id]) || null }));
      (diff.puts[n] || []).forEach(r => {
        const op = { n, k: 'put', rec: r, id: r.id != null ? r.id : r.key };
        /* مش شغل المستخدم: بيتكتب على السيرفر، بس ما بيكبّرش عدد اللي مستني */
        if (n === 'meetings' && diff.derived && diff.derived.has(String(r.id))) op.derived = true;
        ops.push(op);
      });
    });
    return ops;
  }
  const opKey = o => o.n + '|' + (o.id != null ? o.id : '');
  /* العمليات بتتطابق بالقيمة مش بالمفتاح: عملية أحدث لنفس الصف من نافذة تانية
     ليها نفس المفتاح وقيمة مختلفة، ومسحها بالمفتاح كان بيضيّع الأحدث لما الأقدم ينجح. */
  function sameOpValue(a, b) {
    if (!a || !b || a.n !== b.n || a.k !== b.k || String(a.id) !== String(b.id)) return false;
    if (a.k === 'del') return true;
    return ser(a.rec || null) === ser(b.rec || null);
  }
  function opPrint(o) { return opKey(o) + '|' + (o && o.k === 'del' ? 'del' : ser((o && o.rec) || null)); }
  /* دمج بدون تكرار بالبصمة (المفتاح + القيمة): بيحافظ على عمليتين مختلفتين لنفس الصف */
  function queueMerge(keepOps, addOps) {
    const out = [], seen = new Set();
    const push = o => { if (!o || !o.n) return; const k = opPrint(o); if (seen.has(k)) return; seen.add(k); out.push(o); };
    (keepOps || []).forEach(push);
    (addOps || []).forEach(push);
    return out;
  }
  /* قبل أي كتابة على الطابور: نعيد قراءته ونضم اللي اتضاف أثناء العملية (نافذة تانية) */
  function withCurrentQueue(keepOps, extraOps) {
    const cur = readPending();
    return queueMerge(keepOps, [...((cur && cur.ops) || []), ...(extraOps || [])]);
  }
  /* الحفظ الناجح ما بيمسحش الطابور كله: بيمسح بس العمليات اللي اتبعتت فعلًا بنفس قيمتها.
     عملية لسه ما اتبعتتش، أو أحدث لنفس الصف، بتفضل مكانها. */
  function clearSentOps(sentOps) {
    const p = readPending();
    if (!p) { if (!corruptBlocked) pendingStoreFailed = false; pruneScanHashes(); return 0; }
    const sent = (sentOps || []).filter(Boolean);
    if (!sent.length) return p.ops.length;
    const left = p.ops.filter(q => !sent.some(s => opKey(s) === opKey(q) && sameOpValue(s, q)));
    writePending(left.length ? { at: p.at, ops: left, error: null, tries: 0 } : null);
    pruneScanHashes();
    return left.length;
  }
  /* دمج الطابور القديم مع الجديد: بنفصل بالبصمة (المفتاح + القيمة)، والترتيب بالتسلسل.
     الدمج بالمفتاح وحده كان بيبلع قيمة أحدث لنفس الصف جت من نافذة تانية (مراجعة Muse REV-033):
     عمليتان مختلفتان لنفس الصف بتفضلان مع بعض، والأحدث تسلسلًا بيتبعت الأخير فيفوز على السيرفر. */
  /* هوية العملية: كل عملية ليها opId ثابت، ووقت إنشائها، والحساب اللي عملها، والأساس اللي اتبنت عليه.
     الأساس بصمة للصف وقت التعديل — بيسجّل إيه اللي العملية اتبنت عليه، ومش بديل عن رقم نسخة من السيرفر. */
  let opIdCounter = 0;
  function newOpId() {
    opIdCounter++;
    return 'op-' + Date.now().toString(36) + '-' + opIdCounter.toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }
  function hashStr(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }
  function baseVersionFor(o) {
    if (!o || !o.n || !o.id) return 'none';
    const arr = state[o.n];
    const row = Array.isArray(arr) ? arr.find(x => x && x.id === o.id) : null;
    if (!row) return 'absent';
    try { return hashStr(ser(row)); } catch (_) { return 'unhashable'; }
  }
  /* عمليات قديمة اتكتبت قبل الهوية: بنكمّلها مرة واحدة عشان ما يبقاش فيه نص الطابور بلا هوية */
  function normalizeOps(ops, at) {
    return (ops || []).map(o => {
      if (!o || !o.n) return o;
      if (o.opId && o.createdAt && o.actor && o.baseVersion) return o;
      return Object.assign({}, o, {
        opId: o.opId || newOpId(),
        createdAt: o.createdAt || at || nowIso(),
        actor: o.actor || (accountScope || 'anon'),
        baseVersion: o.baseVersion || 'unknown',
        baseRev: o.baseRev != null ? o.baseRev : baseRevFor(o),
      });
    });
  }
  /* اتحاد طابورين (IDB + localStorage) بالترتيب الزمني: الأقدم أولًا والأحدث آخرًا.
     mergeOps بيختم اللي جاي في الوسيط التاني كأنه تعديل جديد، فلو استخدمناها هنا
     التعديل الأقدم في localStorage كان بيتحط بعد الأحدث في IDB ويطمسه على السيرفر. */
  function mergeQueueSources(a, b) {
    const all = [...(a ? a.ops : []), ...(b ? b.ops : [])].filter(o => o && o.n);
    const byPrint = new Map();
    all.forEach(o => {
      const k = opPrint(o);
      const prev = byPrint.get(k);
      if (!prev) { byPrint.set(k, o); return; }
      const older = String(o.createdAt || '') < String(prev.createdAt || '') ? o.createdAt : prev.createdAt;
      const newer = String(o.createdAt || '') >= String(prev.createdAt || '') ? o : prev;
      byPrint.set(k, Object.assign({}, newer, { createdAt: older || newer.createdAt, opId: prev.opId || newer.opId }));
    });
    const list = [...byPrint.values()];
    list.sort((x, y) => String(x.createdAt || '').localeCompare(String(y.createdAt || '')) || ((Number(x.seq) || 0) - (Number(y.seq) || 0)));
    opSeq = Math.max(opSeq, ...list.map(o => Number(o.seq) || 0));
    list.forEach(o => { o.seq = ++opSeq; });      /* الترتيب بقى زمني، والتسلسل بيتحسب على الترتيب ده */
    return list;
  }
  function mergeOps(oldOps, newOps) {
    const map = new Map();
    const put = (o, stamp) => {
      if (!o || !o.n) return;
      const k = opPrint(o);
      const prev = map.get(k);
      if (prev && !stamp) return;
      if (!stamp) { map.set(k, o); return; }
      /* نفس الصف اتعدل تاني: القيمة الأحدث بتفوز، لكن وقت الإنشاء الأقدم بيفضل — ده اللي بيقول التعديل مستني من إمتى */
      map.set(k, Object.assign({}, o, {
        seq: ++opSeq,
        opId: (prev && prev.opId) || o.opId || newOpId(),
        createdAt: (prev && prev.createdAt) || o.createdAt || nowIso(),
        actor: o.actor || (prev && prev.actor) || (accountScope || 'anon'),
        baseVersion: (prev && prev.baseVersion) || o.baseVersion || baseVersionFor(o),
        /* الأساس محفوظ من أول مرة: إعادة بناء العملية ما تغيّرش النسخة اللي اتبنت عليها */
        baseRev: (prev && prev.baseRev != null) ? prev.baseRev : (o.baseRev != null ? o.baseRev : baseRevFor(o)),
      }));
    };
    (oldOps || []).forEach(o => put(o, false));
    (newOps || []).forEach(o => put(o, true));
    return [...map.values()].sort((a, b) => (a.seq || 0) - (b.seq || 0));
  }
  /* نرجّع الشغل المستني للذاكرة بعد أي إعادة تحميل، عشان يظهر للمستخدم ولينتظر الإرسال */
  /* بنرجّع عمليات الطابور للذاكرة، لكن بس للصفوف اللي الذاكرة فيها لسه = آخر حالة محفوظة.
     لو الذاكرة فيها تعديل محلي أحدث من اللي في الطابور، التعديل الأحدث هو اللي يفضل. */
  function stateRowIsPersisted(n, id) {
    const arr = state[n]; if (!Array.isArray(arr)) return false;
    const i = arr.findIndex(r => r && r.id === id);
    if (i < 0) return true;                       // مش موجود في الذاكرة
    const persisted = snap[n] ? snap[n].get(id) : undefined;
    if (persisted === undefined) return false;    // جديد محليًا
    return ser(arr[i]) === persisted;             // الذاكرة = المحفوظ ⇒ التعديل المحلي مش أحدث
  }
  function opsToState(ops) {
    /* الصفوف اللي الطابور نفسه أنشأها في النداء ده: العمليات اللي بعدها لنفس الصف بتتطبق،
       وإلا أول عملية كانت بتفوز على الأحدث لمجرد إن الصف مش موجود في اللقطة المحفوظة. */
    const touched = new Set();
    (ops || []).forEach(op => {
      if (!op || !op.n) return;
      if (op.n === 'settings') {
        const key = op.k === 'put' && op.rec ? op.rec.key : op.id;
        const persisted = snap.settings ? snap.settings.get(key) : undefined;
        const cur = ser({ key, value: state.settings[key] });
        if (persisted !== undefined && cur !== persisted) return;   // فيه تعديل محلي أحدث
        if (op.k === 'put' && op.rec) state.settings[op.rec.key] = op.rec.value;
        else if (op.k === 'del') delete state.settings[op.id];
        return;
      }
      const arr = state[op.n]; if (!Array.isArray(arr)) return;
      const mark = op.n + '|' + op.id;
      if (!touched.has(mark) && !stateRowIsPersisted(op.n, op.id)) return;   // تعديل محلي أحدث: مانلمسوش
      touched.add(mark);
      if (op.k === 'del') { const i = arr.findIndex(r => r && r.id === op.id); if (i >= 0) arr.splice(i, 1); return; }
      if (!op.rec) return;
      const i = arr.findIndex(r => r && r.id === op.rec.id);
      if (i >= 0) arr[i] = op.rec; else arr.push(op.rec);
    });
  }
  function pendingInfo() {
    const p = readPending();
    const rj = readRejected();
    const last = rj.length ? rj[rj.length - 1] : null;
    return {
      count: p ? p.ops.length : 0,
      /* «n معلّق» بيعدّ الحاجات اللي المستخدم عملها، مش العمليات: ثلاث علامات = ٣ مش ٧.
         عملية واحدة لكل صف (نفس الصف اتعدل مرتين = صف واحد)، والعمليات المشتقة مش محسوبة. */
      records: (() => { const set = new Set(); ((p && p.ops) || []).forEach(o => { if (o && !o.derived) set.add(String(o.n) + '|' + String(o.id)); }); return set.size; })(),
      marks: (() => { const set = new Set(); ((p && p.ops) || []).forEach(o => { if (o && !o.derived && o.n === 'attendance') set.add(String(o.id)); }); return set.size; })(),
      at: p ? p.at : null, error: p ? p.error : null, lastError: lastSaveError, reason: lastFailKind, notStored: pendingStoreFailed,
      lastErrorStatus: (() => { const c = lastSaveError && lastSaveError.cause; return Number((c && (c.status || c.code)) || 0) || 0; })(),
      lastErrorText: String(((lastSaveError && lastSaveError.cause && lastSaveError.cause.message) || (lastSaveError && lastSaveError.message) || '')).slice(0, 120),
      rejected: rj.length, rejectedDropped: readDropped(),
      lastRejected: last ? { label: last.label || opLabel(last.op), reason: last.reason, at: last.at } : null,
      corrupt: corruptInfo, corruptKeys: corruptKeys(), blocked: corruptBlocked, legacy: legacyPending(),
      snapshot: snapshotState, snapshotError, idbCorrupt: idbQueueCorrupt, backend: queueBackend, migrated: queueMigrated
    };
  }
  function notifyPending() {
    try { root.dispatchEvent(new CustomEvent('kt:pending', { detail: pendingInfo() })); } catch (_) { /* تجاهل */ }
  }

  /* ---------- تصنيف فشل الإرسال ----------
     مؤقت (نت/سيرفر مشغول): نعيد المحاولة.
     جلسة (توكن منتهي): نوقف ونطلب تسجيل دخول، وما بنرميش شغل.
     دائم (السيرفر رفض العملية نفسها): إعادة المحاولة مش هتنجح أبدًا — لازم تتعزل عن الطابور
     وإلا كل تعديل جديد بيتزنق وراها للأبد. */
  function classifySaveError(e) {
    const code = String((e && e.code) || '');
    const cause = (e && e.cause) || null;
    const pg = String((cause && (cause.code || cause.status)) || '');
    const text = String((cause && cause.message) || (e && e.message) || '');
    /* PGRST301/PGRST302 = توكن منتهي أو توقيع غلط: جلسة، مش رفض ولا «مستني النت».
       الشكل ده اتأكد على السيرفر الحقيقي (21 ديسمبر، FIX-016): توكن منتهي بيرجع PGRST301. */
    if (code === 'auth' || pg === '401' || pg === '403' || pg === 'PGRST301' || pg === 'PGRST302') return 'auth';
    /* مفيش جلسة على الجهاز أصلًا: مش «انتهت» ومش «مستني النت». ليها رسالتها، والتصنيف بيمنع
       إعادة المحاولة اللي مش هتنجح غير بعد ما يسجّل دخول. */
    if (code === 'no-session') return 'no-session';
    if (Number(cause && cause.status) === 401 || Number(cause && cause.status) === 403) return 'auth';
    if (code === 'network' || code === 'tx' || code === 'tx_failed') return 'transient';
    /* أخطاء القاعدة المحددة: فئة الكود (SQLSTATE) بتقول نوع المشكلة، مش الموقف — فالفئة
       بتقرر مصير العملية. 22 قيمة غير صالحة، 23 قيد متعارض، 42 صياغة/وصول (42P10 مثالها:
       «مفيش قيد فريد مطابق لـ ON CONFLICT»). كلها رفض دائم للعملية نفسها: إعادة المحاولة
       بتبعت نفس الحمولة فبترجع بنفس الخطأ. واللي بيتحل بإعادة المحاولة فعلًا مكتوب صريح
       تحت (40 تعارض تزامن، و53/57/58/XX انقطاع خدمة) عشان ما نقفلش عملية كانت هتنجح.
       الحارس على الطول 5 لأن cause.code ممكن يكون كود HTTP (3 أرقام) مش SQLSTATE. */
    const sqlstate = pg.length === 5 ? pg : '';
    const pgClass = sqlstate.slice(0, 2);
    if (pgClass === '40' || pgClass === '53' || pgClass === '57' || pgClass === '58' || pgClass === 'XX') return 'transient';
    if (pgClass === '22' || pgClass === '23' || pgClass === '42' || pg === 'P0001' || pg === '42501') return 'permanent';
    /* PGRST204 = عمود مش موجود في المخطط: العميل بيبعت حقل السيرفر ما يعرفهوش. نفس الحمولة
       بترجع بنفس الخطأ، فبتتعزل بدل ما تحبس الطابور. */
    if (pg === 'PGRST204') return 'permanent';
    if (code === 'constraint') return 'permanent';
    if (code === 'server' && /مش مسموح|مُنهى|منهى|غير موجود|غير صالح|مفيش صلاحية|مرفوض|مش متربط|لازم يكون/.test(text)) return 'permanent';
    /* السيرفر رد برد فعل مش معروفة: نعزلها بدل ما نحبس الطابور كله عليها (نفس شكل قفل
       الاجتماع). الانقطاع والشبكة والـ5xx بيفضلوا مؤقت — دول مش ذنب العملية. */
    const status = Number(cause && cause.status) || 0;
    const transport = /fetch|network|timeout|abort|offline|failed to/i.test(text) || status === 0 || status >= 500 || status === 404 || status === 408 || status === 429;
    return transport ? 'transient' : 'permanent';
  }
  /* سبب الرفض بكلام السيرفر نفسه لو عربي، وإلا جملة واضحة من غير أي كود */
  function serverReason(e) {
    const cause = (e && e.cause) || null;
    const raw = String((cause && cause.message) || (e && e.message) || '').trim();
    const inner = /\[([^\]]+)\]/.exec(raw);
    const text = (inner ? inner[1] : raw).trim();
    if (/[\u0600-\u06FF]/.test(text)) return text;
    const pg = String((cause && cause.code) || '');
    if (pg === '23505') return 'فيه سجل بنفس المفتاح على السيرفر.';
    if (pg === '42501') return 'مفيش صلاحية على السيرفر للعملية دي.';
    if (pg === 'P0001') return 'السيرفر رفض التعديل ده.';
    /* الفئات اللي بتتقرا غلط لو سبناها «السيرفر رفض التعديل ده»: المستخدم لازم يعرف إن
       المشكلة في القاعدة أو في القيمة، مش في شغله، وإن تعديله اتعزل لوحده. */
    const cls = pg.length === 5 ? pg.slice(0, 2) : '';
    if (cls === '42') return 'السيرفر رفض العملية بسبب خطأ في إعداد قاعدة البيانات (' + pg + ') — العملية دي اتعزلت لوحدها والباقي محفوظ.';
    if (cls === '22') return 'السيرفر رفض القيمة نفسها (' + pg + ') — صحّح البيانات وجرّب تاني.';
    if (cls === '23') return 'السيرفر رفض لأن القيمة بتتعارض مع قيد على السجل (' + pg + ').';
    return 'السيرفر رفض التعديل ده.';
  }

  /* ---------- الطابور المرفوض ----------
     العملية اللي السيرفر بيرفضها بشكل دائم ما ترجعش للطابور (كانت بتزنقه للأبد)، وما بترميش:
     بتتنقل هنا، والمستخدم بيشوفها ويقرر «حاول تاني» أو «تجاهل». */
  const REJECTED_KEY_BASE = 'kt-rejected-writes-v1';
  const REJECTED_DROPPED_BASE = 'kt-rejected-dropped-v1';
  const REJECTED_MAX = 50;
  let rejectedSeq = 0;
  const rejectedKey = () => accountScope ? REJECTED_KEY_BASE + ':' + accountScope : REJECTED_KEY_BASE;
  /* رفض/تعارض العملية دي بعينها — الشاشة بتحكم على عمليتها، مش على عدّاد عام */
  function rejectionFor(opId, sinceMs) {
    if (opId == null) return null;
    const rj = readRejected();
    for (let i = rj.length - 1; i >= 0; i--) {
      const e = rj[i];
      if (!e || !e.op || String(e.op.id) !== String(opId)) continue;
      /* الرفض لازم يكون بعد ما العملية دي اتعملت: صف قديم لنفس المعرّف (معرّف اتعاد استخدامه)
         ما يرفضش مسحة جديدة. من غير وقت، الصف القديم كان بيمسك أول واحد بيشوفه. */
      if (sinceMs != null) {
        const at = Date.parse(e.at || '');
        if (!isFinite(at) || at < sinceMs) continue;
      }
      return e;
    }
    return null;
  }
  function readRejected() {
    if (rejectedStoreFailed && rejectedMemory) return rejectedMemory.slice();
    try { const raw = localStorage.getItem(rejectedKey()); const a = raw ? JSON.parse(raw) : []; return Array.isArray(a) ? a : []; }
    catch (_) { return []; }
  }
  /* القائمة محدودة الحجم. لو زادت، بنشيل الأقدم — بس بنعدّه وبنقوله للمستخدم،
     عشان ما يبقاش فيه شغل اتشال من غير ما حد يعرف (الإفصاح أهم من الصمت). */
  const droppedKey = () => accountScope ? REJECTED_DROPPED_BASE + ':' + accountScope : REJECTED_DROPPED_BASE;
  function readDropped() { try { return Number(localStorage.getItem(droppedKey()) || 0) || 0; } catch (_) { return 0; } }
  function writeDropped(n) {
    /* الرقم ده عدّاد للّمات اللي اتشالت، مش بايتات شغل: حذفه مش حذف طابور */
    try { if (n > 0) localStorage.setItem(droppedKey(), String(n)); else localStorage.removeItem(droppedKey()); } catch (_) { }
  }
  let rejectedStoreFailed = false, rejectedStoreNotified = false, rejectedMemory = null;
  function writeRejected(list) {
    const all = list || [];
    const a = all.slice(-REJECTED_MAX);
    rejectedMemory = a;              /* نسخة الجلسة: القائمة ما تضيعش من قدام المستخدم لو التخزين رفض */
    try {
      const over = all.length - a.length;
      if (over > 0) writeDropped(readDropped() + over);
      /* المفتاح فاضي (مفيش عمليات جواه) — حذف مفتاح فاضي مش حذف بايتات */
      if (!a.length) localStorage.removeItem(rejectedKey());
      else localStorage.setItem(rejectedKey(), JSON.stringify(a));
      rejectedStoreFailed = false;
    } catch (e) {
      /* التخزين ممتلئ أو ممنوع: ده مش تفصيلة تتجاهل — القائمة معروضة من الذاكرة، وبنقول إنها مش محفوظة */
      rejectedStoreFailed = true;
      try { console.warn('[data-service] تعذر حفظ قائمة المرفوض على الجهاز:', e && e.message); } catch (_) { }
      if (!rejectedStoreNotified) {
        rejectedStoreNotified = true;
        try { if (root.toast) root.toast('تعذر حفظ قائمة التعديلات المرفوضة على الجهاز — هي معروضة دلوقتي بس، وهتضيع لو قفلت التطبيق.'); } catch (_) { }
      }
    }
    notifyPending();
  }
  function rejectedDropped() { return readDropped(); }
  function rejectedInfo() {
    /* الصف بيحمل نوعه ونسخة الطرف التاني: من غيرهم الشاشة تقدر تقول «فيه تعارض» بس
       ما تقدرش تقول إيه اللي اختلف — والمستخدم ما يقدرش يقرر. */
    return readRejected().map(r => ({
      id: r.id, at: r.at, label: r.label || opLabel(r.op), reason: r.reason,
      store: (r.op && r.op.n) || '', recId: (r.op && r.op.id) || '', tries: r.tries || 0,
      kind: r.kind || 'rejected', conflict: r.conflict || null,
    }));
  }
  /* النسخة اللي السيرفر بعتها مع التعارض بتتسجّل وقت القرار بس — مش وقت الرفض.
     لو سجّلناها وقت الرفض، العميل يبقى «شايف» نسخة ما قرهاش، وأول حفظ بعد كده يتبعت
     فوق نسخة السيرفر كأنها أساس حديث. */
  function noteConflictRevs(rows) {
    noteRevs((rows || []).map(r => (r && r.conflict)
      ? { store: r.conflict.store, id: r.conflict.id, rev: r.conflict.rev }
      : null).filter(x => x && x.rev != null));
  }
  /* «خلّي نسخته»: نسخة السيرفر هي الصح — الذاكرة واللقطة ياخدوا قيم السيرفر للحقول المتنازع
     عليها، وإلا الصف يفضل شايل قيمة السيرفر ما خدهاش والفرق يبعتها تاني من غير ما حد يطلب. */
  function adoptServer(c) {
    const n = c.store, id = String(c.id);
    const arr = state[n];
    if (!Array.isArray(arr) || !c.theirs || typeof c.theirs !== 'object') return;
    const i = arr.findIndex(r => r && String(r.id) === id);
    if (i < 0) return;
    arr[i] = Object.assign({}, arr[i], c.theirs);
    markPersisted([{ n, k: 'put', rec: arr[i], id: arr[i].id }]);
  }
  /* قيمة الكارت ترجع للذاكرة زي ما كانت وقت الرفض (نسخة المستخدم كاملة) */
  function setRow(n, rec) {
    const arr = state[n];
    if (!Array.isArray(arr) || !rec || rec.id == null) return;
    const i = arr.findIndex(r => r && String(r.id) === String(rec.id));
    if (i >= 0) arr[i] = structuredClone(rec); else arr.push(structuredClone(rec));
  }
  function dropRow(n, id) {
    const arr = state[n];
    if (!Array.isArray(arr)) return;
    const i = arr.findIndex(r => r && String(r.id) === String(id));
    if (i >= 0) arr.splice(i, 1);
  }
  /* keepMine: الصف بيتشال من القايمة بس، من غير ما نسحب قيم السيرفر فوق تعديل المستخدم —
     ده مسار «تعديل جديد على صف مستني قرار»، وقيمته هي اللي المفروض تتبعت. */
  function dropRejected(ids, opts) {
    const set = new Set(ids || []);
    const list = readRejected();
    const drop = list.filter(r => set.has(r.id));
    noteConflictRevs(drop);
    if (!(opts && opts.keepMine)) drop.forEach(r => { if (r && r.kind === 'conflict' && r.conflict) adoptServer(r.conflict); });
    writeRejected(list.filter(r => !set.has(r.id)));
    return readRejected().length;
  }
  /* «خلّي نسختي»: نسجّل نسخة السيرفر اللي جت مع التعارض كأساس، وبنرجّع الصف «تعديل مش محفوظ»
     عشان الحفظ العادي هو اللي يبعته — على نسخة السيرفر مش على أساس قديم.
     الكتابة اليدوية في الطابور كانت بتضيع: doCommit بيحسب اللي هيتبعت من الفرق بين الذاكرة
     واللقطة، وبعد التعارض مفيش فرق، فالعملية كانت تقعد في الطابور من غير ما تتبعت أبدًا. */
  function requeueRejected(ids) {
    const set = new Set(ids || []);
    const list = readRejected();
    /* «خلّي نسختي» مش موجودة في كارت الصف اللي اتمسح على جهاز تاني: إعادة إنشاء صف محتاجة
       استعادة صريحة من أمين الخدمة (kt_apply بيرفض restore من غير دوره)، والزرار ما يوعدش بيها. */
    const move = list.filter(r => set.has(r.id) && !(r && r.conflict && r.conflict.why === 'deleted-on-another-device'));
    if (!move.length) return 0;
    noteConflictRevs(move);
    const queued = [];
    move.forEach(r => {
      if (r && r.kind === 'conflict' && r.conflict) {
        const c = r.conflict;
        /* «خلّي نسختي»: قيمة الكارت ترجع للذاكرة، واللقطة تفضل على نسخة السيرفر — فالفرق يبان
           ويتبعت على نسخة التعارض، ولو السيرفر رفضها تاني بيتعمل كارت جديد بنفس القيمة. */
        if (r.op && r.op.k === 'del') {
          delIntents.add(intentKey(c.store, c.id));
          dropRow(c.store, c.id);
          /* الصف اتشال من اللقطة لما الحذف اتنفّذ على الجهاز؛ بنرجّعه للقطة بس (مش للذاكرة)
             عشان الحذف يتولد تاني من فرق حقيقي — والذاكرة تفضل من غير الصف زي ما المستخدم عايز. */
          if (r.op.rec && snap[c.store]) snap[c.store].set(String(c.id), ser(r.op.rec));
        }
        else if (r.op && r.op.rec) { setRow(c.store, r.op.rec); }
        return;
      }
      /* رفض صلاحية: مفيش نسخة سيرفر تتناقش، فالعملية ترجع للطابور زي الأول */
      if (r && r.op) queued.push(r.op);
    });
    if (queued.length) {
      const cur = readPending();
      writePending({ at: (cur && cur.at) || nowIso(), ops: mergeOps(cur ? cur.ops : [], queued), error: null, tries: 0 });
    }
    writeRejected(list.filter(r => !set.has(r.id)));
    return move.length;
  }
  /* واجهة واحدة للشاشة: «حاول تاني» / «خلّي نسختي». التعارض بيتبعت من الفرق (commitQueued)،
     ورفض الصلاحية بيتبعت من الطابور (flushPending) — والاتنين من غير ما الشاشة تعرف الفرق. */
  async function retryRejected(ids) {
    const t = scopeTicket();
    const moved = requeueRejected(ids);
    if (!moved) return { ok: true, moved: 0, pending: 0, rejected: (readRejected() || []).length };
    const a = await commitQueued();
    /* الحساب ممكن يتبدّل في نص الإرسال: النتيجة تخص الحساب اللي بدأ */
    if (!scopeStill(t)) return { ok: false, kind: 'scope', scopeChanged: true, moved };
    const b = await flushPending();
    if (!scopeStill(t)) return { ok: false, kind: 'scope', scopeChanged: true, moved };
    const r = (a && ((a.conflicts || 0) > 0 || a.kind === 'conflict')) ? a : (b || a);
    return Object.assign({}, r, { moved });
  }
  /* اللقطة ترجع لقيم السيرفر في الحقول المتنازع عليها، والذاكرة تفضل بقيمة المستخدم — فالفرق يبان */
  function resetSnapshotToServer(c) {
    const n = c.store, id = String(c.id);
    if (!snap[n] || !c.theirs || typeof c.theirs !== 'object') return;
    let base = {};
    try { const cur = snap[n].get(id); base = cur ? JSON.parse(cur) : {}; } catch (_) { base = {}; }
    snap[n].set(id, ser(Object.assign({}, base, c.theirs)));
  }
  /* اسم مقروء للسجل، عشان الشاشة تقول «المخدوم فلان» مش معرّف داخلي */
  function opLabel(op) {
    if (!op || !op.n) return 'تعديل';
    const rec = op.rec || {};
    const name = rec.name || rec.title || '';
    const del = op.k === 'del';
    switch (op.n) {
      case 'students': return (del ? 'حذف المخدوم ' : 'المخدوم ') + (name || op.id);
      case 'servants': return (del ? 'حذف الخادم ' : 'الخادم ') + (name || op.id);
      case 'meetings': return (del ? 'حذف الاجتماع ' : 'الاجتماع ') + (name || rec.date || op.id);
      case 'attendance': return (del ? 'حذف حضور ' : 'حضور ') + (rec.date || rec.meetingId || op.id);
      case 'settings': return (del ? 'حذف إعداد ' : 'إعداد ') + (rec.key || op.id);
      default: return (name || op.id || 'تعديل') + ' — ' + op.n;
    }
  }
  function deadLetter(ops, err) {
    const list = readRejected();
    const at = nowIso();
    ops.forEach(op => { list.push({ id: 'rj-' + (++rejectedSeq) + '-' + Date.now().toString(36), at, label: opLabel(op), reason: serverReason(err), op, tries: 1 }); });
    writeRejected(list);
  }
  /* ---------- أرقام نسخ الصفوف كما رآها الخادم ----------
     kt_apply (من 0012) بيرجّع revs:[{store,id,rev}] بعد كل كتابة. مفيش مصدر تاني للعميل:
     kt_pull مش بيرجّع rev. فبنحفظ آخر رقم شفناه لكل صف في خريطة مربوطة بالحساب، والتعديل الجاي
     بيحمل baseRev = اللي شفناه (صفر لو الصف جديد بالنسبة لنا). */
  const ROWREVS_KEY_BASE = 'kt-row-revs-v1';
  const ROWREVS_MAX = 4000;
  const revKey = () => accountScope ? ROWREVS_KEY_BASE + ':' + accountScope : ROWREVS_KEY_BASE;
  let revCache = null, revCacheScope = null;
  function readRevs() {
    if (revCache && revCacheScope === accountScope) return revCache;
    let obj = {};
    try { const raw = localStorage.getItem(revKey()); const p = raw ? JSON.parse(raw) : {}; obj = (p && typeof p === 'object' && !Array.isArray(p)) ? p : {}; }
    catch (_) { obj = {}; }
    revCache = obj; revCacheScope = accountScope; return obj;
  }
  function writeRevs(obj) {
    const keys = Object.keys(obj);
    /* الخريطة محدودة: الأقدم بيسقط، وما بيسقطش صف لسه بيتعدل (الترتيب ترتيب إدخال) */
    if (keys.length > ROWREVS_MAX) keys.slice(0, keys.length - ROWREVS_MAX).forEach(k => delete obj[k]);
    revCache = obj; revCacheScope = accountScope;
    try { localStorage.setItem(revKey(), JSON.stringify(obj)); } catch (_) { }
  }
  const revIdOf = (store, id) => store + '|' + String(id);
  function revOf(store, id) { const v = readRevs()[revIdOf(store, id)]; return Number.isFinite(Number(v)) ? Number(v) : 0; }
  function noteRevs(revs) {
    if (!Array.isArray(revs) || !revs.length) return 0;
    const obj = Object.assign({}, readRevs());
    let n = 0;
    revs.forEach(r => { if (!r || !r.store || r.id == null) return; obj[revIdOf(r.store, r.id)] = Number(r.rev) || 0; n++; });
    if (n) writeRevs(obj);
    return n;
  }
  const baseRevFor = o => (!o || !o.n || o.id == null) ? 0 : revOf(o.n, o.id);

  /* ---------- بصمة الكارنيه الممسوح ----------
     SHA-256 للرمز اللي اتقرأ من الكارت، مش الرمز نفسه. بتتحفظ لوحدها على الجهاز عشان العملية
     تفضل شايلة الدليل لو الصفحة اتقفلت قبل الرفع، وبتتشال أول ما العملية تخرج من الطابور
     (اتبعتت أو اترفضت) — فمش بتلزق على تعديل يعمله حد بعد كده على نفس الصف. */
  const SCAN_HASH_BASE = 'kt-scan-hash-v1';
  /* البصمة ملك الحساب اللي مسح: جهاز مشترك بين خادمين ما يورّثش دليل مسحة حد تاني */
  const scanHashKey = () => accountScope ? SCAN_HASH_BASE + ':' + accountScope : SCAN_HASH_BASE;
  function readScanHashes() {
    try { const o = JSON.parse(localStorage.getItem(scanHashKey()) || '{}'); return o && typeof o === 'object' ? o : {}; } catch (_) { return {}; }
  }
  let scanHashes = readScanHashes();
  function writeScanHashes() {
    /* بنكتب {} بدل ما نشيل المفتاح: حذف بايتات الطابور من مكان واحد بس (releaseQueueBytes).
       الرد مهم: لو الكتابة فشلت، البصمة في الذاكرة بس وهتضيع مع قفل الصفحة — والمسحة تبقى
       بلا دليل على السيرفر. اللي بيستدعي لازم يعرف ويرفض المسحة بدل ما يبعت عملية ناقصة. */
    try { localStorage.setItem(scanHashKey(), JSON.stringify(scanHashes)); return true; } catch (_) { return false; }
  }
  function noteScanHash(id, hash) { if (id == null || !hash) return false; scanHashes[String(id)] = String(hash); return writeScanHashes(); }
  function dropScanHash(id) { if (id == null) return; const k = String(id); if (!(k in scanHashes)) return; delete scanHashes[k]; writeScanHashes(); }
  function scanHashOf(id) { return id == null ? '' : (scanHashes[String(id)] || ''); }
  /* اللي خرج من الطابور مبقاش محتاج بصمة */
  function pruneScanHashes() {
    const p = readPending();
    const live = new Set(((p && p.ops) || []).filter(o => o && o.n === 'attendance').map(o => String(o.id)));
    let changed = false;
    Object.keys(scanHashes).forEach(k => { if (!live.has(k)) { delete scanHashes[k]; changed = true; } });
    if (changed) writeScanHashes();
  }
  /* مسحة على كارنيه قديم شايل الرمز لوحده: الجهاز ما يعرفش مين صاحبه، فالعملية بتتحط في الطابور
     بالبصمة وبلا studentId، والسيرفر هو اللي يحدد صاحب الكارنيه قبل ما يكتب (0016). */
  /* هل العملية دي لسه في الطابور؟ الحكم على المسحة نفسها، مش على وجود بصمتها: البصمة بتتشال
     أول ما العملية تخرج من الطابور (اتبعتت أو اترفضت)، فغيابها مش دليل فشل. */
  function pendingHas(store, id) {
    if (!store || id == null) return false;
    const p = readPending();
    return !!((p && p.ops) || []).some(o => o && o.n === store && String(o.id) === String(id));
  }
  function scanSeen(meetingId, hash) {
    if (!meetingId || !hash) return false;
    const p = readPending();
    return !!((p && p.ops) || []).some(o => o && o.n === 'attendance' && o.rec
      && String(o.rec.meetingId) === String(meetingId) && scanHashOf(o.id) === String(hash));
  }

  /* تحويل عملية من شكل الطابور لشكل طبقة القاعدة */
  function toBuffer(op) {
    if (!op || !op.n) return null;
    const baseRev = op.baseRev != null ? (Number(op.baseRev) || 0) : baseRevFor(op);
    if (op.k === 'del') return { s: op.n, o: 'del', id: String(op.id), baseRev };
    const rec = op.rec || {};
    const kv = op.n === 'settings' || op.n === 'metadata';
    const out = kv ? { s: op.n, o: 'put', id: String(rec.key), v: rec.value === undefined ? null : rec.value }
                   : { s: op.n, o: 'put', id: String(rec.id), d: rec };
    out.baseRev = baseRev;
    /* وقت التسجيل الحقيقي: وقت الضغطة مش وقت الرفع، فبيتبعت مع العملية نفسها */
    if (op.n === 'attendance') { const m = rec.markedAt || op.markedAt; if (m) out.markedAt = m; }
    /* دليل الكارنيه: بصمة الرمز اللي اتقرأ من الكارت، مش الرمز نفسه. السيرفر بيفكّها ويقارنها
       برمز المخدوم المخزَّن قبل أي كتابة (0016)، فالمسحة بتبقى مثبتة من غير ما مفتاح دخول
       المخدوم يلمس جهاز الخادم ولا الطابور. */
    if (op.n === 'attendance') { const th = scanHashOf(rec.id != null ? rec.id : op.id); if (th) out.th = th; }
    return out;
  }

  /* الزيادة على كل عملية قبل الإرسال. العملية اللي جاية من الطابور عندها baseRev محفوظ
     (الأساس اللي اتبنت عليه) وما بنغيّرهوش؛ اللي جاية من مسار المعاملة المباشر بتاخد
     أحدث رقم شفناه للسيرفر. */
  function decorateOp(op) {
    if (!op || !op.s) return null;
    const out = {};
    if (op.baseRev == null) out.baseRev = revOf(op.s, op.id);
    if (op.s === 'attendance' && op.markedAt == null && op.d && op.d.markedAt) out.markedAt = op.d.markedAt;
    /* دليل الكارنيه على المسار المباشر كمان (مش الطابور بس): db.js بينده decorateOp على كل عملية
       قبل kt_apply، فالبصمة بتركب هنا وعلى toBuffer في نفس اللحظة اللي بتتحسب فيها baseRev. */
    if (op.s === 'attendance') { const th = scanHashOf(op.id); if (th) out.th = th; }
    if (restoreMode && op.o === 'put') out.restore = 'true';
    return out;
  }

  /* ---------- التوفيق من تقرير kt_apply ----------
     التقرير بيقول لكل عملية put رقم نسختها بعد الكتابة، وأي تعارض مع نسخة حد تاني.
     القرار هنا بيعدّي من نقطة الاختناق: صف تعارض من غير نسخة الطرف التاني بيترفض. */
  /* الحقول اللي بين نسختي ونسخته فرق حقيقي فيها. نسخة السيرفر بتيجي جزئية (حقول العملية بس)،
     والفرق بيتقاس على اللي بعته العملية مش على كل حقول نسختي. */
  function conflictFieldKeys(mine, theirs, partial) {
    const a = mine || {}, b = theirs || {};
    const keys = new Set(partial ? Object.keys(b) : [...Object.keys(a), ...Object.keys(b)]);
    const out = [];
    keys.forEach(k => { if (CONFLICT_IGNORED.has(k)) return; if (ser(a[k]) === ser(b[k])) return; out.push(k); });
    return out;
  }
  function conflictReason(entry, mine) {
    /* FIX-058: الصف اللي اتمسح على جهاز تاني مش «حقل مختلف» — السبب لازم يقول الحقيقة */
    if (entry && entry.why === 'deleted-on-another-device') {
      return 'الصف ده اتمسح على جهاز تاني، فالتعديل اللي كان مستني على الجهاز ده ما اتحفظش — الصف ما رجعش.';
    }
    /* الجملة القديمة كانت بتقول إن حد تاني عدّل الحقل — على كل حالة: على صف ناقص مفاتيح، وعلى
       صف مفيش فيه فرق ظاهر، وعلى تعديل المستخدم بعد ما نسخته بقت قديمة. والسيرفر ما بيبعتش اسم
       اللي عدّل أصلًا، فالجملة كانت بتخترع فاعل. دلوقتي السبب بيقول الحالة، والحقول في التفصيل. */
    if (entry && entry.why === 'missing-keys') return 'نسخة السيرفر فيها حقول مش في نسختك.';
    const fields = conflictFieldKeys(mine, (entry && entry.server) || null, !!(entry && entry.partial));
    if (fields.length) return 'نسختك أقدم من نسخة السيرفر.';
    return 'نسختك أقدم من نسخة السيرفر، ومفيش حاجة باينة اتغيرت.';
  }
  /* صف اللقطة: الحذف مالوش rec، والكارت محتاج نسخة المستخدم عشان يعرضها ويقدر يقرر */
  function snapshotRow(n, id) {
    try { const raw = snap[n] && snap[n].get(String(id)); return raw ? JSON.parse(raw) : null; } catch (_) { return null; }
  }
  function conflictRow(op, entry) {
    const label = opLabel(op);
    /* الحذف: نسختي هي الصف اللي كان عندي قبل المسح — من غيرها الصف ما كانش بيتسجل أصلًا
       (قاعدة الإثبات بترفض صف تعارض من غير نسختين)، فحذف اترفض على السيرفر كان بيضيع في صمت. */
    const mine = (op && op.rec) || (op && op.k === 'del' ? snapshotRow(op.n, op.id) : null);
    const server = (entry && entry.server) || null;
    if (!decide('conflict', { from: 'server-report', server: server, client: mine }, label)) return false;
    const list = readRejected();
    list.push({
      id: 'cf-' + (++rejectedSeq) + '-' + Date.now().toString(36), at: nowIso(), label, kind: 'conflict',
      reason: conflictReason(entry, mine), op, tries: 1,
      conflict: {
        store: (entry && entry.store) || (op && op.n) || '',
        id: String((entry && entry.id != null) ? entry.id : (op && op.id)),
        mine, theirs: server,
        /* السيرفر بيرجّع حقول العملية بس، والسبب بيقول ليه: حقل مختلف ولا مفتاح ناقص ولا حذف على أساس قديم */
        partial: !!(entry && entry.partial),
        why: (entry && entry.why) || '',
        who: (entry && (entry.by || entry.actor)) || '',
        at: (entry && entry.at) || '',
        /* نسخة الصف على السيرفر وقت الرفض: أساس «خلّي نسختي» وأي تعديل جديد على الصف */
        rev: (entry && entry.rev != null) ? Number(entry.rev) : null,
      },
    });
    writeRejected(list);
    const st = (entry && entry.store) || (op && op.n) || '';
    const sid = String((entry && entry.id != null) ? entry.id : (op && op.id));
    if (entry && entry.why === 'deleted-on-another-device') {
      /* الصف مش موجود على السيرفر خلاص، ونسخة السيرفر جاية فاضية: مفيش حاجة نتبنّاها.
         الحقيقة إن الصف مش موجود — فالذاكرة واللقطة الاتنين يشيلوه، وإلا العميل يفضل شايل
         صف عمره ما هيتحفظ، و«خلّي نسختي» تبقى زرار بيوعد بحاجة مش موجودة. */
      dropRow(st, sid);
      markPersisted([{ n: st, k: 'del', id: sid }]);
    } else {
      /* الذاكرة تاخد نسخة السيرفر في الحقول المتنازع عليها من لحظة الرفض: هي الحقيقة اللي على
         السيرفر، ونسخة المستخدم محفوظة في الكارت. من غير كده الصف يفضل شايل قيمة ما اتحفظتش،
         وأي إعادة فتح أو سحب بيمسحها في صمت. */
      adoptServer({ store: st, id: sid, theirs: server });
    }
    return true;
  }
  /* أسماء الحقول بالعربي لصف التعارض: المستخدم لازم يشوف «العنوان» مش «address» */
  const CONFLICT_FIELD_LABELS = {
    name: 'الاسم', phone: 'التليفون', whatsappNumber: 'واتساب', additionalPhones: 'تليفونات إضافية',
    address: 'العنوان', notes: 'ملاحظات', grade: 'المرحلة', active: 'نشط', status: 'الحضور',
    followup: 'المتابعة', followupNote: 'ملاحظة المتابعة', birthDate: 'تاريخ الميلاد', gender: 'النوع',
    servantId: 'الخادم', meetingId: 'الاجتماع', studentId: 'المخدوم', date: 'التاريخ', slot: 'الميعاد',
    title: 'العنوان', key: 'الإعداد', value: 'القيمة', type: 'النوع', lifecycle: 'الحالة',
    phoneOwner: 'صاحب الرقم', phoneNeedsReview: 'الرقم محتاج مراجعة', contactNumber: 'رقم التواصل',
    contactSchema: 'شكل أرقام التواصل', legacyPhone: 'الرقم القديم', legacyPhoneOwner: 'صاحب الرقم القديم',
    sameWhatsappContact: 'نفس رقم الواتساب', birthDateLegacy: 'تاريخ الميلاد القديم', noWhatsapp: 'بدون واتساب',
    education: 'التعليم', photo: 'الصورة', examToken: 'رمز الامتحان', skill: 'الفصل',
  };
  const conflictValue = v => {
    if (v === undefined) return '—';
    if (v === null) return '—';
    if (typeof v === 'boolean') return v ? 'نعم' : 'لا';
    if (typeof v === 'object') { try { return JSON.stringify(v).slice(0, 120); } catch (_) { return '…'; } }
    return String(v);
  };
  /* الفرق بين نسختي ونسخته، حقلًا بحقل. حقول الختم (من سجّل/إمتى) مش قرار المستخدم فمش بتتعرض. */
  const CONFLICT_IGNORED = new Set(['markedAt', 'recordedAt', 'recordedBy', 'recordedByUid', 'updatedAt', 'rev']);
  function conflictDiff(row) {
    const c = row && row.conflict;
    if (!c) return [];
    const a = c.mine || {}, b = c.theirs || {};
    /* الصف اللي اتمسح على جهاز تاني: مفيش نسخة سيرفر نعرضها، بس نسخته هو موجودة في
       c.mine. الكارت لازم يعرضها قبل «تمام»، وإلا القرار بيتاخد وهو مش شايف اللي بيسيبه. */
    const keys = conflictFieldKeys(a, b, c.partial);
    const use = keys.length ? keys : (Object.keys(b).length ? keys : Object.keys(a));
    return use.map(k => ({
      field: k, label: CONFLICT_FIELD_LABELS[k] || k, mine: conflictValue(a[k]), theirs: conflictValue(b[k]),
    }));
  }

  /* بيرجّع اللي اتسجل من النسخ واللي اتحوّل لصفوف تعارض (بالمفتاح) عشان المستدعي يستثنيهم */
  function reconcileReport(ops, report) {
    const out = { revs: 0, conflicts: 0, rows: [], ops: [] };
    if (!report || typeof report !== 'object') return out;
    out.revs = noteRevs(report.revs);
    const list = Array.isArray(report.conflicts) ? report.conflicts : [];
    /* نسخة التعارض ما بتتسجّلش هنا: بتتسجّل وقت قرار المستخدم (noteConflictRevs). */
    if (!list.length) return out;
    const byKey = new Map();
    list.forEach(c => { if (c && c.id != null) byKey.set(String(c.store || '') + '|' + String(c.id), c); });
    (ops || []).forEach(op => {
      if (!op || !op.n) return;
      const c = byKey.get(String(op.n) + '|' + String(op.id));
      if (!c) return;
      if (conflictRow(op, c)) { out.conflicts++; out.rows.push(opPrint(op)); out.ops.push(op); }
    });
    return out;
  }
  /* كل تقارير آخر إرسال: النسخ بتتسجل، والتعارضات بتتحول لصفوف */
  function reconcileReports(ops) {
    const take = (root.KTDB && typeof root.KTDB.takeApplyReports === 'function') ? root.KTDB.takeApplyReports.bind(root.KTDB) : null;
    const reports = take ? take() : [];
    let revs = 0, conflicts = 0; const rows = []; const held = [];
    reports.forEach(x => { const r = reconcileReport(ops, x && x.report); revs += r.revs; conflicts += r.conflicts; rows.push(...r.rows); held.push(...(r.ops || [])); });
    return { revs, conflicts, rows, held, reports: reports.length };
  }
  /* بعد ما نرسل عمليات لوحدها، لازم اللقطة (snap) تعرف إنها اتحفظت، وإلا هتتبعت تاني */
  function markPersisted(ops) {
    (ops || []).forEach(op => {
      if (!op || !op.n) return;
      if (op.n === 'settings') {
        if (!snap.settings) return;
        const key = op.k === 'put' && op.rec ? op.rec.key : op.id;
        if (op.k === 'put' && op.rec) snap.settings.set(key, ser({ key, value: op.rec.value })); else snap.settings.delete(key);
        return;
      }
      if (!snap[op.n]) return;
      if (op.k === 'del') snap[op.n].delete(op.id);
      else if (op.rec) snap[op.n].set(op.rec.id, ser(op.rec));
    });
  }
  /* إرجاع أثر العملية المرفوضة في الذاكرة لآخر حالة محفوظة فعلًا على السيرفر.
     من غير ده الفرق (diff) بيفضل شايلها، فكل حفظ جديد بيتبعت ويرجع مرفوض للأبد.
     لو نفس الصف اتغيّر بعديها بعملية تانية (أحدث)، ما بنلمسوش: الأحدث هو اللي هيتبعت. */
  const canon = v => v == null ? '' : JSON.stringify(sortKeys(v));
  function sortKeys(v) {
    if (Array.isArray(v)) return v.map(sortKeys);
    if (!v || typeof v !== 'object') return v;
    const o = {};
    Object.keys(v).sort().forEach(k => { o[k] = sortKeys(v[k]); });
    return o;
  }
  function revertOp(op) {
    if (!op || !op.n) return false;
    const n = op.n;
    if (n === 'settings') {
      const key = op.k === 'put' && op.rec ? op.rec.key : String(op.id);
      const cur = (state.settings && Object.prototype.hasOwnProperty.call(state.settings, key)) ? { key, value: state.settings[key] } : null;
      const want = op.k === 'put' ? { key, value: op.rec ? op.rec.value : null } : null;
      if (canon(cur) !== canon(want)) return false;
      const base = snap.settings && snap.settings.get(key);
      if (base) state.settings[key] = JSON.parse(base).value;
      else delete state.settings[key];
      return true;
    }
    const arr = state[n];
    if (!Array.isArray(arr)) return false;
    const i = arr.findIndex(r => r && r.id === op.id);
    const cur = i >= 0 ? arr[i] : null;
    const want = op.k === 'del' ? null : (op.rec || null);
    if (canon(cur) !== canon(want)) return false;
    const base = snap[n] && snap[n].get(op.id);
    if (base) { const b = JSON.parse(base); if (i >= 0) arr[i] = b; else arr.push(b); }
    else if (i >= 0) arr.splice(i, 1);
    return true;
  }

  async function sendOps(ops) {
    const buffer = (ops || []).map(toBuffer).filter(Boolean);
    if (!buffer.length) return;
    if (typeof DB.applyOps !== 'function') throw new Error('applyOps غير متاح');
    await DB.applyOps(buffer);
  }
  /* عزل العملية المرفوضة: نقسم الدفعة نصين ونجرّب، لحد ما نوصل لعملية واحدة لوحدها.
     الترتيب النسبي للعمليات الناجحة بيفضل زي ما هو (يسار قبل يمين) — مش بنعيد ترتيب حاجة. */
  /* إرسال دفعة مع تصنيف الخطأ. العزل كله بيعتمد على التصنيف: الانقطاع أو الجلسة
     المنتهية مش رفض دائم، ولازم يوقف العزل بدل ما يحوّل الشغل السليم لمرفوض. */
  async function trySend(ops) {
    try { await sendOps(ops); return { ok: true }; }
    catch (e) { return { ok: false, kind: classifySaveError(e), error: e }; }
  }
  async function isolateRejected(ops, depth, cap) {
    if (!ops.length) return { good: [], bad: [], aborted: '' };
    if (ops.length === 1) {
      const one = await trySend(ops);
      if (one.ok) return { good: ops, bad: [], aborted: '' };
      if (one.kind === 'permanent') return { good: [], bad: ops, aborted: '' };
      return { good: [], bad: [], aborted: one.kind, error: one.error };   /* مش رفض: العملية ترجع للطابور */
    }
    /* السقف بيتحسب من حجم الدفعة نفسها، لأن لازم نوصل لعملية واحدة قبل ما نحكم عليها.
       السقف الثابت القديم (6) كان بيحكم على دفعة فيها لحد 64 عملية إنها مرفوضة من غير تجربة. */
    const limit = cap || Math.ceil(Math.log2(ops.length)) + 1;
    if (depth >= limit) {
      const good = [], bad = [];
      for (const op of ops) {
        const one = await isolateRejected([op], depth + 1, limit);
        good.push(...one.good); bad.push(...one.bad);
        if (one.aborted) return { good, bad, aborted: one.aborted, error: one.error };
      }
      return { good, bad, aborted: '' };
    }
    const mid = Math.ceil(ops.length / 2);
    const left = ops.slice(0, mid), right = ops.slice(mid);
    const first = await trySend(left);
    if (first.ok) {
      const r = await isolateRejected(right, depth + 1, limit);
      return { good: left.concat(r.good), bad: r.bad, aborted: r.aborted, error: r.error };
    }
    /* الدفعة كلها فشلت بسبب مش رفض دائم: مفيش معنى نعزل، والشغل كله يرجع للطابور */
    if (first.kind !== 'permanent') return { good: [], bad: [], aborted: first.kind, error: first.error };
    const l = await isolateRejected(left, depth + 1, limit);
    if (l.aborted) return { good: l.good, bad: l.bad, aborted: l.aborted, error: l.error };
    const r = await isolateRejected(right, depth + 1, limit);
    return { good: l.good.concat(r.good), bad: l.bad.concat(r.bad), aborted: r.aborted, error: r.error };
  }

  /* ---------- قفل بين التبويبات، وإعادة محاولة مجدولة ----------
     القفل: Web Locks لو موجودة، وإلا قفل في الذاكرة — عشان تبويبين ما يرفعوش نفس الطابور في نفس اللحظة. */
  let lockBusy = false, lockDepth = 0;
  async function withQueueLock(fn) {
    /* إعادة الدخول: commitQueued بينده flushPending جواه، فما ينفعش يستنى القفل اللي هو ماسكه */
    if (lockDepth > 0) { lockDepth++; try { return await fn(); } finally { lockDepth--; } }
    const locks = root.navigator && root.navigator.locks;
    if (locks && typeof locks.request === 'function') {
      /* مهم: لو fn نفسها رمت، ما نعيدهاش. قفل بينفّذ العملية مرتين أسوأ من مفيش قفل.
         بنميّز «القفل مش متاح» (نكمّل بالقفل المحلي) من «العملية فشلت» (الخطأ بيطلع زي ما هو). */
      let ran = false;
      try {
        return await locks.request('kt-queue', async () => {
          ran = true;
          lockDepth = 1;
          try { return await fn(); } finally { lockDepth = 0; }
        });
      } catch (e) {
        if (ran) throw e;
      }
    }
    if (lockBusy) { await new Promise(r => setTimeout(r, 150)); return withQueueLock(fn); }
    lockBusy = true; lockDepth = 1;
    try { return await fn(); } finally { lockBusy = false; lockDepth = 0; }
  }

  const BACKOFF_MS = [2000, 5000, 15000, 60000, 300000];
  let retryTimer = null, retryTries = 0;
  function retryState() { return { scheduled: !!retryTimer, tries: retryTries }; }
  function clearRetry() { if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; } retryTries = 0; }
  /* إعادة المحاولة بتبدأ من حدث online، لكن ما تقفش عليه: مؤقت بيكمل لوحده ما دام فيه معلّق */
  /* المتصفح بيقول «مفيش نت»؟ ده مؤشر، مش حكم. محاولة فاشلة بتكلّف ثانية، ورفض المحاولة
     بيكلّف الخادم ليلته. فبنجرّب دايمًا — بمهلة أقصر لو المتصفح شايف نفسه أوفلاين، عشان ما
     نعلّقش المسح ١٥ ثانية على كل علامة على جهاز مش متصل فعلًا. */
  async function attemptSend(fn) {
    /* المحاولة دايمًا، وبالمهلة الكاملة. كان فيه تقصير لـ٥ ثواني لما المتصفح يقول «مفيش نت»،
       وده اللي خلّى دفعة ٤٢ تعديل على شبكة موبايل تفشل بمهلة قبل ما تخلص — والخطأ وقتها
       «مستني النت» تاني. المتصفح اللي بيغلط في onLine مش سبب كافٍ نقصّر بسببه مهلة الإرسال. */
    return fn();
  }

  function scheduleRetry() {
    if (retryTimer) return;
    const wait = BACKOFF_MS[Math.min(retryTries, BACKOFF_MS.length - 1)];
    retryTimer = setTimeout(async () => {
      retryTimer = null;
      if (!readPending()) { retryTries = 0; return; }
      let r = null;
      try { r = await flushPending(); } catch (_) { r = null; }
      if (r && (r.kind === 'auth' || r.kind === 'no-session')) { retryTries = 0; return; }   /* مستني دخول: التكرار ما بيفيدش */
      if (readPending()) { retryTries++; scheduleRetry(); } else { retryTries = 0; }
    }, wait);
    if (retryTimer && typeof retryTimer.unref === 'function') retryTimer.unref();   /* ما يمسكش العملية مفتوحة */
  }

  /* مقبض للفحص فقط: يتأكد إن القفل ما بيعيدش تنفيذ عملية رمت */
  const __withQueueLock = fn => withQueueLock(fn);
  /* مقبض للفحص فقط: الطابور نفسه — الفحص بيسأل «إيه اللي هيتسجل على السيرفر» مش «إيه اللي ظاهر» */
  const __pendingOps = () => ((readPending() || { ops: [] }).ops || []).map(o => ({ s: o.n, o: o.k || 'put', id: o.id, rec: o.rec || null, derived: !!o.derived }));
  /* يحفظ، ولو فشل بيحفظ الشغل في الطابور بدل ما يرميه. ما بيرميش خطأً على فشل الشبكة. */
  /* عملية مسحة جاهزة (كارنيه قديم مش معروف على الجهاز): بتتحط في الطابور وبعدين بنمر على نفس
     مسار الإرسال، فالرفض والتصنيف والطابور كله بيمشي من مكان واحد. */
  async function queueScan(op) {
    if (!op || op.n !== 'attendance' || !op.id) return { ok: false, pending: 0, kind: 'invalid' };
    const t = scopeTicket();
    const cur = readPending();
    if (!scopeStill(t)) return { ok: false, kind: 'scope', scopeChanged: true, pending: (readPending() || { ops: [] }).ops.length };
    writePending({ at: (cur && cur.at) || nowIso(), ops: mergeOps(cur ? cur.ops : [], [op]), error: null, tries: cur ? (cur.tries || 0) : 0 });
    await awaitQueuePersist();
    if (!scopeStill(t)) return { ok: false, kind: 'scope', scopeChanged: true, pending: (readPending() || { ops: [] }).ops.length };
    if (pendingStoreFailed) return { ok: false, notStored: true, kind: 'storage', pending: (readPending() || { ops: [] }).ops.length };
    return commitQueued();
  }

  /* قفل كتابة الطابور وحده، منفصل عن قفل الإرسال: المسح محتاج يضمن إن العلامة على الجهاز
     قبل ما يقول «اتسجل على الجهاز»، ومن غير ما يستنى إرسال شغّال (لحد ٥ ثواني على جهاز مقطوع). */
  let writeLock = Promise.resolve();
  function withWriteLock(fn) { const p = writeLock.then(fn, fn); writeLock = p.then(() => { }, () => { }); return p; }

  /* العلامة على الجهاز قبل أي كلام: بيكتب الطابور بس، وبيرجع بعد ما الكتابة تتأكد.
     البعث بعده في الخلفية — «اتسجل على الجهاز» مش وعد، ده اللي حصل فعلًا. */
  function queueNow() {
    return withWriteLock(async () => {
      const t = scopeTicket();
      const diff = computeDiff();
      takeOverCards(diff);          /* نفس معالجة commitQueued: الأساس من الكارت والكارت يتشال */
      const cur = readPending();
      if (!diff.count) return { ok: !pendingStoreFailed, notStored: pendingStoreFailed, pending: (cur ? cur.ops.length : 0), written: 0 };
      writePending({ at: (cur && cur.at) || nowIso(), ops: mergeOps(cur ? cur.ops : [], diffToOps(diff)), error: null, tries: cur ? (cur.tries || 0) : 0 });
      await awaitQueuePersist();
      const p2 = readPending();
      const pending = p2 ? p2.ops.length : 0;
      if (!scopeStill(t)) return { ok: false, kind: 'scope', scopeChanged: true, pending };
      return { ok: !pendingStoreFailed, notStored: pendingStoreFailed, pending, written: 0 };
    });
  }

  /* تعديل جديد على صف عليه كارت: الأساس من الكارت (نسخة السيرفر اللي جت مع التعارض)، والكارت
     بيتشال في نفس الحفظة — فمفيش كارت بيفضل بيتهم المستخدم بعد ما تعديله اتحفظ.
     keepMine: الذاكرة فيها تعديل المستخدم الجديد، فما نسحبش قيم السيرفر فوقه قبل الإرسال.
     كل مسار بيحسب فرق (commitQueued وqueueNow) لازم يعدّي من هنا، وإلا تعديل على صف عليه كارت
     يتبعت على أساس قديم والكارت يفضل مكانه. */
  function takeOverCards(diff) {
    if (!diff || !diff.replaced || !diff.replaced.length) return 0;
    noteConflictRevs(diff.replaced);
    dropRejected(diff.replaced.map(h => h.id), { keepMine: true });
    return diff.replaced.length;
  }

  function commitQueued() { return withQueueLock(commitQueuedInner); }
  async function commitQueuedInner() {
    const t = scopeTicket();
    /* ١) التعديل الجديد يتسجل في الطابور قبل أي محاولة إرسال، مدموجًا مع اللي قبله.
          (قبل كده كان بيبعت القديم الأول، وإعادة تطبيقه على الذاكرة كانت بترجّع الصف لقيمة أقدم.) */
    const diff = computeDiff();
    /* المستخدم عدّل صف مستني قرار: تعديله الجديد بياخد مكان المرفوض — صف الرفض بيتشال (وبيسجّل
       نسخة السيرفر اللي جت مع التعارض)، فالعملية الجديدة تتبعت على الأساس الصح مش على القديم. */
    takeOverCards(diff);
    if (diff.count) {
      const cur = readPending();
      writePending({ at: (cur && cur.at) || nowIso(), ops: mergeOps(cur ? cur.ops : [], diffToOps(diff)), error: null, tries: cur ? (cur.tries || 0) : 0 });
      /* ما نعلنش «معلّق» قبل ما الكتابة تخلص: قفل فوري بعد كده كان بيضيّع العملية */
      await awaitQueuePersist();
      if (!scopeStill(t)) return { ok: false, kind: 'scope', scopeChanged: true, written: 0, pending: (readPending() || { ops: [] }).ops.length };
      if (pendingStoreFailed) { const q = readPending(); return { ok: false, notStored: true, kind: 'storage', written: 0, pending: q ? q.ops.length : 0 }; }
    }
    /* ٢) نحاول نرفع كل حاجة؛ لو نجح، بنمسح اللي اتبعت بس — مش الطابور كله.
       الشغل اتكتب على الجهاز فوق، فمحاولة فاشلة مش بتضيّع حاجة. */
    try {
      const r = await attemptSend(commit);
      /* الحساب ممكن يتبدّل أثناء الإرسال: ما نمسحش ولا نكتب في طابور الحساب الجديد بعمليات A */
      if (!scopeStill(t)) return { ok: false, kind: 'scope', scopeChanged: true, written: (r && r.written) || 0, pending: (readPending() || { ops: [] }).ops.length };
      lastSaveError = null; lastFailKind = null;
      /* أرقام النسخ بتتسجل، وأي تعارض في التقرير بيتحول لصف في قائمة المرفوض قبل ما نمسح الطابور */
      const rec = reconcileReports((r && r.sent) || []);
      const left = clearSentOps((r && r.sent) || []);
      /* الطابور ما اتكتبش على الجهاز (مساحة/منع): ده مش حفظ، حتى لو السيرفر خد الدفعة */
      if (pendingStoreFailed) return { ok: false, notStored: true, kind: 'storage', written: (r && r.written) || 0, pending: left, conflicts: rec.conflicts };
      /* التعارض مش نجاح: العملية اللي اتعارضت اترفضت على السيرفر لحد ما المستخدم يختار */
      return { ok: (rec.conflicts || 0) === 0, kind: (rec.conflicts || 0) ? 'conflict' : '', written: (r && r.written) || 0, pending: left, conflicts: rec.conflicts };
    } catch (e) {
      lastSaveError = e;
      const kind = classifySaveError(e);
      lastFailKind = kind;
      /* الرفض الدائم مش «مستني النت»: بنعزل العملية المرفوضة فورًا بنفس مسار flushPending،
         فالشغل السليم بيفضل ماشي والمرفوض بيتعرض بسببه بدل ما الطابور يتزنق للأبد. */
      if (kind === 'permanent') {
        if (!scopeStill(t)) return { ok: false, kind: 'scope', scopeChanged: true, written: 0, pending: (readPending() || { ops: [] }).ops.length };
        try {
          const f = await flushPending();
          if (!scopeStill(t)) return { ok: false, kind: 'scope', scopeChanged: true, written: (f && f.written) || 0, pending: (readPending() || { ops: [] }).ops.length };
          const p = readPending();
          return { ok: false, written: (f && f.written) || 0, pending: p ? p.ops.length : 0, rejected: (f && f.rejected) || 0, kind: 'permanent', error: e, reason: serverReason(e) };
        } catch (_) { /* نكمّل: الطابور زي ما هو */ }
      }
      if (!scopeStill(t)) return { ok: false, kind: 'scope', scopeChanged: true, written: 0, pending: (readPending() || { ops: [] }).ops.length };
      const p = readPending();
      notifyPending();
      if (pendingStoreFailed) return { ok: false, notStored: true, kind: 'storage', written: 0, pending: p ? p.ops.length : 0, error: e };
      if (kind !== 'auth' && kind !== 'no-session' && p && p.ops.length) scheduleRetry();     /* فيه معلّق: نعيد المحاولة لوحده */
      return { ok: false, written: 0, pending: p ? p.ops.length : 0, kind, error: e, reason: serverReason(e) };
    }
  }

  /* إعادة إرسال اللي في الطابور (بتتنادى لوحدها عند رجوع النت وعند فتح التطبيق) */
  /* أي نتيجة من flushPending لازم تقول إن الطابور مش على الجهاز، مش تستخبى ورا pending */
  function withStorage(r) {
    if (!pendingStoreFailed) return r;
    /* kind:'storage' بيغلب: أهم حاجة إن الشغل مش على الجهاز، مش سبب فشل السيرفر */
    return Object.assign({}, r, { ok: false, notStored: true, kind: 'storage' });
  }
  function flushPending() { return withQueueLock(flushPendingInner); }
  async function flushPendingInner() {
    const t = scopeTicket();
    /* فساد ظهر بعد الفتح: قبل أي إرسال، لو الطابور باين فاضي والمخزن هو IDB، نتأكد إن السجل فعلًا
       فاضي مش تالف — وإلا كان هيعدّي كأنه مفيش شغل. */
    if (idbQueue()) { try { await inspectQueueStore(); } catch (_) { } }
    if (!scopeStill(t)) return { ok: false, kind: 'scope', scopeChanged: true, written: 0, pending: (readPending() || { ops: [] }).ops.length, rejected: 0 };
    const p = readPending();
    if (!p) return withStorage({ ok: true, written: 0, pending: 0, rejected: 0 });
    opsToState(p.ops);                        // بس للصفوف اللي ملهاش تعديل محلي أحدث
    try {
      const r = await attemptSend(commit);
      /* الإرسال ممكن يطول، والحساب ممكن يتبدّل في النص: الطابور اللي هنمسح منه مش طابور A */
      if (!scopeStill(t)) return { ok: false, kind: 'scope', scopeChanged: true, written: (r && r.written) || 0, pending: (readPending() || { ops: [] }).ops.length, rejected: 0 };
      lastSaveError = null; lastFailKind = null;
      const rec = reconcileReports((r && r.sent) || []);
      const left = clearSentOps((r && r.sent) || []);
      return withStorage({ ok: left === 0 && (rec.conflicts || 0) === 0, kind: (rec.conflicts || 0) ? 'conflict' : '', written: (r && r.written) || 0, pending: left, rejected: rec.conflicts });
    } catch (e) {
      lastSaveError = e; lastFailKind = classifySaveError(e);
      const kind = classifySaveError(e);
      /* جلسة منتهية: وقوف وطلب دخول، وما بنرميش أي شغل */
      if (!scopeStill(t)) return { ok: false, kind: 'scope', scopeChanged: true, written: 0, pending: (readPending() || { ops: [] }).ops.length, rejected: 0 };
      if (kind === 'auth' || kind === 'no-session') {
        const merged = mergeOps(withCurrentQueue(p.ops, diffToOps(computeDiff())), []);
        if (merged.length) writePending({ at: p.at, ops: merged, error: String(e && e.message || e), tries: (p.tries || 0) + 1 });
        else writePending(null);
        return withStorage({ ok: false, written: 0, pending: merged.length, rejected: 0, kind, error: e });
      }
      /* مؤقت: الطابور يفضل زي ما هو، وأي عملية اتضافت أثناء المحاولة بتفضل معاه */
      if (kind !== 'permanent') {
        const merged = mergeOps(withCurrentQueue(p.ops, diffToOps(computeDiff())), []);
        if (merged.length) writePending({ at: p.at, ops: merged, error: String(e && e.message || e), tries: (p.tries || 0) + 1 });
        else writePending(null);
        /* فشل الإرسال عند الفتح كمان بيعيد المحاولة لوحده، مش بس فشل الحفظ */
        if (kind !== 'auth' && kind !== 'no-session' && merged.length) scheduleRetry();
        return withStorage({ ok: false, written: 0, pending: merged.length, rejected: 0, kind, error: e });
      }
      /* دائم: نعزل العملية المرفوضة، ننقلها للطابور المرفوض، ونكمّل الباقي */
      const split = await isolateRejected(p.ops, 0);
      /* العزل بيسأل السيرفر عملية عملية: ممكن يطول والحساب يتبدّل. النتيجة تخص A، فما تنكتبش تحت B. */
      if (!scopeStill(t)) return { ok: false, kind: 'scope', scopeChanged: true, written: split.good.length, pending: (readPending() || { ops: [] }).ops.length, rejected: 0 };
      const why = split.bad.length ? serverReason(e) : '';
      /* العملية اللي السيرفر شافها تعارض ما اتحفظتش عنده، فما تتسجّلش كأنها محفوظة */
      const rec2 = reconcileReports(split.good);
      const conflicted = new Set(rec2.rows);
      const goodPersisted = split.good.filter(o => !conflicted.has(opPrint(o)));
      if (goodPersisted.length) markPersisted(goodPersisted);
      split.bad.forEach(revertOp);              /* أثر العملية المرفوضة يرجع لآخر حالة على السيرفر */
      /* العملية اللي اتأكد إنها مرفوضة بتروح للمرفوض. اللي ما اتأكدتش (انقطاع أثناء العزل)
         بترجع للطابور زي أي شغل مستني — مش مرفوض. */
      if (split.bad.length) deadLetter(split.bad, e);
      const judged = new Set([...split.good, ...split.bad].map(opPrint));
      const unjudged = p.ops.filter(o => !judged.has(opPrint(o)));
      const diff = computeDiff();
      /* اللي اتحكم عليه (اترفع أو اترفض) بيتشال من النسخة اللي على الجهاز كمان،
         مش من اللقطة القديمة بس — وإلا القراءة الجديدة بترجّعه للطابور */
      const merged = mergeOps(withCurrentQueue(unjudged, diffToOps(diff)), []).filter(o => !judged.has(opPrint(o)));
      writePending(merged.length ? { at: p.at, ops: merged, error: null, tries: 0 } : null);
      if (split.aborted) {
        /* الانقطاع وقّف العزل: السليم اللي اترفع بيتسجل، والباقي معلّق، وما فيش حكم بالرفض */
        return withStorage({ ok: false, written: split.good.length, pending: merged.length, rejected: split.bad.length, kind: split.aborted, error: split.error, reason: why });
      }
      /* العملية المرفوضة بترجع للمستخدم بسببها، فالحفظ ده مش «تم» حتى لو الباقي اترفع */
      const refused = split.bad.length;
      if (merged.length) {
        try {
          const r2 = await commit();
          if (!scopeStill(t)) return { ok: false, kind: 'scope', scopeChanged: true, written: ((r2 && r2.written) || 0) + split.good.length, pending: (readPending() || { ops: [] }).ops.length, rejected: 0 };
          /* split.good اتبعتت واحدة واحدة بالفعل — تتحسب مرسلة، وإلا تفضل في الطابور للأبد */
          clearSentOps([...((r2 && r2.sent) || []), ...split.good]);
          const left = readPending();
          lastSaveError = null; lastFailKind = null;
          return withStorage({ ok: refused === 0 && !(left && left.ops.length), written: ((r2 && r2.written) || 0) + split.good.length, pending: left ? left.ops.length : 0, rejected: refused, kind: refused ? 'permanent' : '', reason: why });
        } catch (e2) {
          lastSaveError = e2; lastFailKind = classifySaveError(e2);
          const again = mergeOps(withCurrentQueue(merged, diffToOps(computeDiff())), []);
          writePending(again.length ? { at: p.at, ops: again, error: String(e2 && e2.message || e2), tries: (p.tries || 0) + 1 } : null);
          return withStorage({ ok: false, written: split.good.length, pending: again.length, rejected: refused, kind: classifySaveError(e2), error: e2 });
        }
      }
      lastSaveError = null; lastFailKind = null;
      return withStorage({ ok: refused === 0, written: split.good.length, pending: 0, rejected: refused, kind: refused ? 'permanent' : '', reason: why });
    }
  }

  /* تعديل خارجي (نافذة تانية): القراءة من القاعدة، وبعدها المعلّق يترجع فوقها ويترفع.
     قبل كده كان reload لوحده: الذاكرة تنسى المعلّق، وأول حفظ ناجح يمسح طابور ما اتبعتش. */
  async function reconcile() {
    const t = scopeTicket();
    const p = readPending();
    await reload();
    /* القراءة من القاعدة بتاخد وقت: لو الحساب اتبدّل، عمليات A ما تتحطش في حالة B */
    if (!scopeStill(t)) return { ok: false, kind: 'scope', scopeChanged: true, pending: 0 };
    if (!p) return { ok: true, pending: 0 };
    opsToState(p.ops);
    try {
      const f = await flushPending();
      /* النتيجة نتيجة إرسال A: ما ترجعش لحساب تاني كأنها نتيجته */
      if (!scopeStill(t)) return { ok: false, kind: 'scope', scopeChanged: true, pending: 0 };
      return f;
    } catch (e) { return { ok: false, pending: p.ops.length, error: e }; }
  }

  /* ---------- لقطة آخر مزامنة (الفتح البارد بدون إنترنت) ---------- */
  let snapshotState = null;    /* {at, role, appVersion, dataVersion, counts, which} */
  /* فشل كتابة نسخة الجهاز: مش بيوقف الحفظ (السيرفر هو الحقيقة)، لكنه بيتقال للمستخدم مرة،
     وبيبان في التشخيص — نسخة قديمة بصمت هي بالظبط اللي بتخلي الفتح من غير نت يبان كأنه ضيّع شغل. */
  let snapshotError = null, snapshotNotified = false;
  async function snapshotAttempt(why) {
    const gen = scopeGen;
    let r = null;
    try { r = await saveSnapshot(why); }
    catch (e) { r = { ok: false, reason: String((e && e.message) || e) }; }
    /* الحساب اتغيّر في النص: النتيجة دي مش بتاعة الحساب الحالي، ما نسجلهاش عليه */
    if (gen !== scopeGen) return { ok: false, reason: 'scope-changed' };
    if (decide('stored', { ok: !!(r && r.ok), from: 'read-back' }, 'snapshot ' + (why || 'save'))) { snapshotError = null; snapshotNotified = false; return r; }
    snapshotError = { at: nowIso(), why: why || 'save', reason: (r && r.reason) || 'unknown' };
    if (!snapshotNotified) {
      snapshotNotified = true;
      try { if (root.toast) root.toast('مقدرناش نحفظ نسخة الجهاز. الشغل محفوظ على السيرفر، بس الفتح من غير نت هيعرض نسخة أقدم.'); } catch (_) { }
    }
    notifyPending();
    return r;
  }
  function currentRole() {
    try { const me = root.KTRole && root.KTRole.get ? root.KTRole.get() : null; return me && me.role ? String(me.role) : ''; } catch (_) { return ''; }
  }
  function snapshotData() {
    return {
      version: state.version,
      students: state.students, meetings: state.meetings, attendance: state.attendance,
      servants: state.servants, auditLog: state.auditLog, outreach: state.outreach, settings: state.settings,
      rounds: state.rounds, roundItems: state.roundItems,
    };
  }
  /* بتتكتب بعد كل سحب ناجح وبعد كل حفظ ناجح: الحالي بيتنقل للاحتياطي قبل الكتابة */
  async function saveSnapshot(why) {
    const uid = accountScope, role = currentRole();
    if (!uid || !role) return { ok: false, reason: 'no-context' };
    if (!root.KTDB || typeof root.KTDB.snapshotSave !== 'function') return { ok: false, reason: 'unsupported' };
    const raw = snapshotData();
    const data = (typeof root.KTDB.stripForRole === 'function') ? root.KTDB.stripForRole(role, raw) : raw;
    const counts = {};
    ENTITY_STORES.forEach(n => { counts[n] = (data[n] || []).length; });
    /* ختم اللقطة بيقول عمر البيانات نفسها: بعد سحب بنستخدم وقت السحب، وبعد حفظ بنستخدم دلوقتي */
    const pulled = (why === 'pull' && root.KTDB && typeof root.KTDB.lastPullAt === 'function') ? root.KTDB.lastPullAt() : 0;
    const at = pulled ? new Date(pulled).toISOString() : nowIso();
    let me = null;
    try { me = root.KTRole && root.KTRole.get ? root.KTRole.get() : null; } catch (_) { me = null; }
    const t = scopeTicket();
    const r = await root.KTDB.snapshotSave({
      uid, role, me: me || null, at, appVersion: (root.KT_VERSION || (root.KTCloudConfig && root.KTCloudConfig.version) || ''),
      dataVersion: hooks.dataVersion, counts, data,
    });
    if (!scopeStill(t)) return { ok: false, reason: 'scope-changed' };
    if (r && r.ok) snapshotState = { at, role, appVersion: '', dataVersion: hooks.dataVersion, counts, which: 'current' };
    return r;
  }
  /* الفتح من اللقطة: الذاكرة بتبني منها، واللقطة بتبقى معروفة للمستخدم بتاريخها */
  function openFromSnapshot(rec) {
    if (!rec || !rec.data) return false;
    assignState(rec.data);
    snap = snapshotFromState();
    lastSaveAt = rec.at || null;
    snapshotState = { at: rec.at || null, role: rec.role || '', appVersion: rec.appVersion || '', dataVersion: rec.dataVersion, counts: rec.counts || null, which: rec.which || '' };
    return true;
  }
  function snapshotNow() { return snapshotState; }

  /* مسح الطابور القديم غير المربوط ونسخه التالفة — دالة واحدة تستخدمها الإعدادات والفحص */
  function clearLegacyQueue() {
    const copies = legacyCorruptKeys();
    let hadRaw = false;
    try { hadRaw = !!localStorage.getItem(PENDING_KEY_BASE); } catch (_) { }
    if (hadRaw) releaseQueueBytes({ store: 'ls', key: PENDING_KEY_BASE }, { reason: 'user-clear-legacy', userAsked: true });
    copies.forEach(k => releaseQueueBytes({ store: 'ls', key: k }, { reason: 'user-clear-legacy', userAsked: true }));
    notifyPending();
    return { hadRaw, copies: copies.length };
  }

  /* الفتح من اللقطة بنفس خطوات init: الذاكرة من اللقطة، ثم المعلّق فوقها، ثم hooks، ثم القناة.
     الرجوع المبكر قبل كده كان بيخلي شغل أوفلاين قديم يختفي من الشاشة (مراجعة Muse REV-036). */
  async function initFromSnapshot(rec, h) {
    const t = scopeTicket();
    if (h) hooks = Object.assign(hooks, h || {});
    if (!openFromSnapshot(rec)) throw new Error('snapshot: unreadable');
    /* الفتح من اللقطة لازم يقرا الطابور الحقيقي (IDB + أي قديم في localStorage) قبل أي حاجة،
       وإلا المعلّق يبان صفر والتعديل الجديد يتكتب في المخزن الغلط بتسلسل من الأول. */
    try { await loadQueue(); } catch (_) { queueLoaded = true; }
    /* التحميل ده بيمر على الـawait: لو الحساب اتبدّل في النص، طابور الحساب الجديد ما يتطبّقش
       على لقطة الحساب الأول، والـdiff المختلط ما يتكتبش في طابوره. */
    if (!scopeStill(t)) return { source: 'scope-changed', snapshot: { at: rec.at || null, role: rec.role || '', which: rec.which || '' }, migration: { status: 'scope-changed' }, warnings: [] };
    /* المعلّق يترجع فوق اللقطة قبل أي رسم: ده اللي بيمنع إن شغل أوفلاين يبان كأنه ضاع */
    const p = readPending();
    if (p) {
      try { opsToState(p.ops); } catch (_) { /* أفضل جهد: العرض أهم */ }
    }
    setupChannel();
    if (hooks.afterLoad) {
      /* الفتح ده أوفلاين بحكم تعريفه: مفيش إرسال ولا انتظار شبكة. أي تغيير بيدخل الطابور */
      try {
        const changed = hooks.afterLoad(state);
        if (changed) {
          const diff = computeDiff();
          if (diff.count) {
            if (!scopeStill(t)) return { source: 'scope-changed', snapshot: { at: rec.at || null, role: rec.role || '', which: rec.which || '' }, migration: { status: 'scope-changed' }, warnings: [] };
            const cur = readPending();
            writePending({ at: (cur && cur.at) || nowIso(), ops: mergeOps(cur ? cur.ops : [], diffToOps(diff)), error: null, tries: cur ? (cur.tries || 0) : 0 });
            await awaitQueuePersist();
            if (!scopeStill(t)) return { source: 'scope-changed', snapshot: { at: rec.at || null, role: rec.role || '', which: rec.which || '' }, migration: { status: 'scope-changed' }, warnings: [] };
          }
        }
      } catch (_) { /* أوفلاين */ }
    }
    lastInit = { source: 'snapshot', snapshot: { at: rec.at || null, role: rec.role || '', which: rec.which || '' }, migration: { status: 'snapshot' } };
    return lastInit;
  }

  /* ---------- التزامن بين تبويبات المتصفح ---------- */
  function notifyOthers() { try { if (channel) channel.postMessage({ type: 'changed', at: Date.now() }); } catch (_) { /* تجاهل */ } }
  function setupChannel() {
    try {
      if (typeof BroadcastChannel === 'undefined' || channel) return;
      channel = new BroadcastChannel(CHANNEL);
      channel.onmessage = ev => {
        if (!ev.data || ev.data.type !== 'changed') return;
        /* تعديل خارجي = النسخة الدافئة بقت قديمة، حتى لو التوقيت لسه ما خلصش */
        try { if (root.KTDB && root.KTDB.invalidateWarm) root.KTDB.invalidateWarm(); } catch (_) { }
        if (externalHandler) externalHandler();
      };
    } catch (_) { channel = null; }
  }

  /* ---------- البيانات الأولية الاختيارية ---------- */
  async function fetchInitialData() {
    try {
      const res = await fetch(INITIAL_DATA_URL, { cache: 'no-store' });
      if (!res.ok) return null;
      const j = await res.json();
      if (!j || typeof j !== 'object') return null;
      return { students: Array.isArray(j.students) ? j.students : [], servants: Array.isArray(j.servants) ? j.servants : [] };
    } catch (_) { return null; }
  }

  /* ---------- قراءة وفحص البيانات القديمة (localStorage) ---------- */
  function readLegacyRaw() {
    try { return localStorage.getItem(LEGACY_KEY); } catch (_) { return null; }
  }
  function parseLegacy(raw) {
    let d;
    try { d = JSON.parse(raw); } catch (e) { return { ok: false, reason: 'ملف البيانات القديم ليس JSON صالحًا' }; }
    if (!d || typeof d !== 'object' || Array.isArray(d)) return { ok: false, reason: 'بنية البيانات القديمة غير معروفة' };
    for (const k of ['students', 'meetings', 'attendance']) {
      if (!Array.isArray(d[k])) return { ok: false, reason: 'الحقل «' + k + '» مفقود أو ليس قائمة' };
    }
    return { ok: true, data: d };
  }

  /* ---------- كتابة حالة كاملة داخل معاملة واحدة (تُستخدم في الترحيل والاستعادة والتهيئة) ---------- */
  /* الافتراضي «ما تمسحش». كل مستدعي بيقول نيته صريح: الإقلاع والترحيل false،
     والاستعادة/إعادة الضبط true. أي نداء جديد ينسى المعامل يبقى آمن بدل ما يمسح. */
  async function writeFull(s, d, { clearFirst = false, restore = null } = {}) {
    /* سجل العمليات ملحق فقط (REV-164): أي كتابة كاملة — استعادة أو تصفير — ما بتمسحوش
       وما بتستبدلوش بسجلات الملف. السطر الوحيد اللي بيتكتب هو سطر الاستعادة نفسه،
       ومُعرّفه من محتواه مش من الثانية اللي حصل فيها. الحارس على السيرفر بيرفض مسح
       السجل أصلًا، فكل كتابة كانت بتحاول تمسحه كانت بتفشل عند الإرسال. */
    /* سجل الجهاز قبل الكتابة: التحقق بعده بيقارن بيه بدل ما يقارن بعدد سجلات الملف،
       لأن الكتابة بتحتفظ بالسجل وبتضيف سطر واحد. من غيره كل استعادة ناجحة كانت
       بتتقال عليها «فشلت الاستعادة». */
    /* لو المخزن ما بيوفرش getAll فالتحقق ما يقدرش يقارن السجل، وده ما ينفعش يعدي
       بصمت: استعادة مش قادرة تتحقق من نفسها لازم تفشل بصوت عالي، مش تعلن نجاح. */
    if (clearFirst && (!s.auditLog || typeof s.auditLog.getAll !== 'function')) {
      throw new Error('writeFull: مش قادر أقرا سجل العمليات قبل الكتابة، فالتحقق بعدها ما يقدرش يتأكد إن السطر اتكتب.');
    }
    const logBefore = clearFirst ? (await DB.reqP(s.auditLog.getAll())).map(r => r && r.id) : null;
    if (clearFirst) for (const n of ALL_DATA_STORES) { if (n === 'auditLog') continue; await DB.reqP(s[n].clear()); }
    for (const n of ENTITY_STORES) {
      if (clearFirst && n === 'auditLog') continue;
      for (const r of (d[n] || [])) await DB.reqP(s[n].put(r));
    }
    if (restore && restore.entry) await DB.reqP(s.auditLog.put(restore.entry));
    for (const r of settingsRows(d.settings)) await DB.reqP(s.settings.put(r));
    await DB.reqP(s.metadata.put({ key: 'dataVersion', value: hooks.dataVersion }));
    return { logBefore };
  }
  const countsOf = d => ({ servants: d.servants.length, students: d.students.length, meetings: d.meetings.length, attendance: d.attendance.length, auditLog: (d.auditLog || []).length, outreach: (d.outreach || []).length, rounds: (d.rounds || []).length, roundItems: (d.roundItems || []).length, settings: Object.keys(d.settings || {}).length });

  /* exact=true: مطابقة تامة — للاستعادة وإعادة الضبط، اللي بيمسحوا الأول فمفيش زيادة.
     exact=false: كل صف متوقّع موجود، والزيادة مسموحة — للإقلاع، اللي بقى بيكتب بدون مسح،
     فصفوف قديمة على الجهاز بتفضل مكانها وما تخلّيش الترحيل يفشل. */
  async function verifyAgainst(d, opts) {
    const o = opts || {};
    const exact = o.exact !== false;
    /* logBefore: الكتابة دي بتمسح وبتحتفظ بسجل العمليات (REV-164)، فمقارنة السجل بعدد
       سجلات الملف غلط من الأساس. المقارنة بتبقى دقيقة: السجل بعد الكتابة = سجل الجهاز
       اللي كان قبلها + سطر الاستعادة وحده، لا أكتر ولا أقل. سطر ضاع أو سطر زاد بيترصد،
       وهو ده الغرض من التحقق أصلًا. */
    const logBefore = o.logBefore || null;
    const logEntry = o.logEntry || null;
    const got = await readAll();
    const exp = countsOf(d), act = countsOf(got);
    for (const k of Object.keys(exp)) {
      if (logBefore && k === 'auditLog') continue;
      if (exact ? exp[k] !== act[k] : act[k] < exp[k]) return { ok: false, detail: k + ': ' + exp[k] + ' ≠ ' + act[k] };
    }
    /* مطابقة المعرّفات أيضًا وليس الأعداد فقط */
    for (const n of ENTITY_STORES) {
      if (logBefore && n === 'auditLog') continue;
      const ids = new Set(got[n].map(r => r.id));
      for (const r of (d[n] || [])) if (!ids.has(r.id)) return { ok: false, detail: 'سجل مفقود في ' + n + ': ' + r.id };
      if (logBefore && exact) {
        const want = new Set((d[n] || []).map(r => r.id));
        const extra = [...ids].filter(id => !want.has(id));
        if (extra.length) return { ok: false, detail: 'سجل زائد بعد المسح في ' + n + ': ' + extra.slice(0, 3).join(', ') };
      }
    }
    if (logBefore) {
      const expected = new Set(logBefore);
      if (logEntry && logEntry.id) expected.add(logEntry.id);
      const stored = got.auditLog || [];
      const ids = stored.map(r => r.id);
      const missing = [...expected].filter(id => !ids.includes(id));
      const extra = ids.filter(id => !expected.has(id));
      if (missing.length) return { ok: false, detail: 'سجل العمليات: سطر مفقود بعد الكتابة (' + missing.slice(0, 3).join(', ') + ')' };
      if (extra.length) return { ok: false, detail: 'سجل العمليات: سطر مش متوقع بعد الكتابة (' + extra.slice(0, 3).join(', ') + ')' };
      if (logEntry && logEntry.id) {
        const row = stored.find(r => r.id === logEntry.id) || {};
        if (row.eventType !== logEntry.eventType || row.timestamp !== logEntry.timestamp) return { ok: false, detail: 'سجل العمليات: سطر الاستعادة اتكتب بمحتوى مختلف' };
      }
    }
    return { ok: true };
  }

  /* ---------- التهيئة والترحيل ---------- */
  const ALLOWED_TERMINAL = ['complete', 'fresh-install', 'skipped-existing-db', 'legacy-invalid'];

  async function init(h) {
    const t = scopeTicket();
    hooks = Object.assign(hooks, h || {});
    setupChannel();
    const info = { source: 'indexeddb', migration: null, warnings: [] };
    try { await DB.open(); }
    catch (e) { throw e; }
    /* الطابور بيتقرا من IDB قبل أي قراءة أو إرسال، والترحيل من localStorage بيحصل هنا مرة واحدة */
    try { await loadQueue(); }
    catch (_) {
      /* الفشل ده ممكن يكون بعد تبديل حساب: الأعلام ما تتظبطش على الحساب الجديد */
      if (!scopeStill(t)) return { source: 'scope-changed', migration: { status: 'scope-changed' }, warnings: [] };
      queueBackend = 'localStorage';
    }
    /* تحميل الطابور بيمر على الـawait: لو الحساب اتبدّل، اللي بعده يخص حساب تاني */
    if (!scopeStill(t)) return { source: 'scope-changed', migration: { status: 'scope-changed' }, warnings: [] };
    const stop = () => ({ source: 'scope-changed', migration: { status: 'scope-changed' }, warnings: [] });
    const mig = await DB.getMeta('migration');
    if (!scopeStill(t)) return stop();
    const status = mig && mig.status;

    if (root.KTRole && !root.KTRole.isAdmin()) {
      /* الخادم: قراءة بس. مفيش ترحيل ولا كتابة أولية (دي لأمين الخدمة) */
      await reload();
      if (!scopeStill(t)) return stop();
      info.migration = mig || { status: 'servant-readonly' };
    } else if (status && ALLOWED_TERMINAL.includes(status)) {
      await reload();
      if (!scopeStill(t)) return stop();
      info.migration = mig;
    } else {
      const counts = await DB.countsAll();
      /* الأعداد رجعت بعد تبديل محتمل: أي كتابة بعدها كانت هتقع تحت حساب تاني */
      if (!scopeStill(t)) return stop();
      const hasData = ENTITY_STORES.some(n => counts[n] > 0);
      /* قاعدة فيها بيانات بلا علامة ترحيل (ولم تبدأ كتابتها هذه الخدمة): لا نلمسها ولا نكتب فوقها أبدًا */
      const ownPartial = status === 'in-progress' || status === 'verification-failed';
      if (hasData && !ownPartial) {
        const rec = { status: 'skipped-existing-db', at: nowIso(), note: 'قاعدة IndexedDB تحتوي بيانات بالفعل؛ لم تُستورد البيانات القديمة تلقائيًا.' };
        if (!scopeStill(t)) return stop();
        await DB.setMeta('migration', rec);
        if (!scopeStill(t)) return stop();
        await reload();
        if (!scopeStill(t)) return stop();
        info.migration = rec;
      } else {
        info.migration = await firstRun();
        /* الإنشاء الأول بيكتب بيانات وعلامة ترحيل: ما يكتبش تحت حساب تاني */
        if (!scopeStill(t)) return stop();
        info.source = info.migration.source;
        await reload();
        if (!scopeStill(t)) return stop();
      }
    }

    /* الترحيل والتحميل بيمروا على عدة awaits: قبل أي إرسال أو كتابة، نتأكد إن النطاق هو نفسه */
    if (!scopeStill(t)) return { source: 'scope-changed', migration: { status: 'scope-changed' }, warnings: [] };
    /* فيه شغل محفوظ على الجهاز ولسه ما اترفعش؟ نرجّعه للذاكرة ونحاول نبعته */
    if (readPending()) { try { await flushPending(); } catch (_) { /* يفضل في الطابور */ } }
    if (!scopeStill(t)) return { source: 'scope-changed', migration: { status: 'scope-changed' }, warnings: [] };

    if (hooks.afterLoad) {
      const changed = hooks.afterLoad(state);
      if (changed) await commit();
      if (!scopeStill(t)) return { source: 'scope-changed', migration: { status: 'scope-changed' }, warnings: [] };
    }
    lastInit = info;
    return info;
  }

  /* مفيش معامل «امسح» هنا خالص: المسح مش قرار إقلاع. الضغطة الصريحة (إعادة الضبط/الاستعادة)
     هي الوحيدة اللي بتمسح، وده في replaceAll. */
  async function firstRun() {
    const t = scopeTicket();
    const initial = await fetchInitialData();
    /* السحب ممكن يطول: أي كتابة بعد كده لازم تتأكد إن النطاق هو اللي بدأ بيه */
    if (!scopeStill(t)) return { status: 'scope-changed', at: nowIso(), source: 'fresh' };
    const raw = readLegacyRaw();

    /* ---- لا بيانات قديمة: تثبيت جديد ---- */
    if (!raw) {
      const d = hooks.normalize({ students: [], meetings: [], attendance: [], servants: [], settings: {} }, { initial, legacyVersion: 0, fresh: true });
      const rec = { status: 'fresh-install', at: nowIso(), source: 'fresh', initialDataLoaded: !!initial, counts: countsOf(d) };
      if (!scopeStill(t)) return { status: 'scope-changed', at: nowIso(), source: 'fresh' };
      await DB.transaction([...ALL_DATA_STORES, 'metadata'], 'readwrite', async s => {
        /* بدون مسح: الـ clear هنا مش محلي، بيتحوّل لعملية {o:'clear'} على كل مخزن في kt_apply،
           يعني مسح كل صفوف الجدول على السيرفر. الإقلاع مش مستخدم بيدوس، فما يمسحش. */
        await writeFull(s, d, { clearFirst: false });
        await DB.reqP(s.metadata.put({ key: 'migration', value: rec }));
      });
      return rec;
    }

    /* ---- بيانات قديمة موجودة ---- */
    const parsed = parseLegacy(raw);
    if (!parsed.ok) {
      /* لا نفقد النسخة التالفة: نحفظها في IndexedDB ونُبقي localStorage كما هو، ثم نبدأ ببيانات أولية */
      const d = hooks.normalize({ students: [], meetings: [], attendance: [], servants: [], settings: {} }, { initial, legacyVersion: 0, fresh: true });
      const rec = { status: 'legacy-invalid', at: nowIso(), source: 'fresh', reason: parsed.reason, initialDataLoaded: !!initial, counts: countsOf(d),
        note: 'تعذر ترحيل البيانات القديمة. حُفظت نسخة منها داخل قاعدة البيانات ولم تُحذف من المتصفح.' };
      if (!scopeStill(t)) return { status: 'scope-changed', at: nowIso(), source: 'fresh' };
      await DB.transaction([...ALL_DATA_STORES, 'metadata'], 'readwrite', async s => {
        /* نفس القاعدة في الفرع ده كمان: الإقلاع ما بيمسحش. الفرع ده بيوصل له جهاز عليه
           علامة «in-progress» وملف قديم تالف — بالظبط الحالة اللي كان المسح بيحصل فيها. */
        await writeFull(s, d, { clearFirst: false });
        await DB.reqP(s.metadata.put({ key: 'legacyRaw', value: { key: LEGACY_KEY, raw, savedAt: nowIso(), valid: false } }));
        await DB.reqP(s.metadata.put({ key: 'migration', value: rec }));
      });
      return rec;
    }

    const legacy = parsed.data;
    let d;
    try { d = hooks.normalize(legacy, { initial, legacyVersion: legacy.version || 1, fresh: false }); }
    catch (e) { throw new KTMigrationError('فشل تحويل البيانات القديمة. لم يتم حذف أي شيء، وبياناتك ما زالت في المتصفح.', e); }

    const rec = { status: 'complete', at: nowIso(), source: 'localStorage', legacyKey: LEGACY_KEY, legacyVersion: legacy.version || 1, counts: countsOf(d), verified: false };
    if (!scopeStill(t)) return { status: 'scope-changed', at: nowIso(), source: 'fresh' };
    try {
      await DB.transaction([...ALL_DATA_STORES, 'metadata'], 'readwrite', async s => {
        await DB.reqP(s.metadata.put({ key: 'migration', value: { status: 'in-progress', at: rec.at } }));
        /* نفس السبب: المسح هنا كان بيمسح الجداول على السيرفر، وأي علامة «in-progress» باقية
           كانت بتخلي كل جهاز يعيد المسح. الكتابة بقت إضافة بدون حذف. */
        await writeFull(s, d, { clearFirst: false });
        /* نسخة قابلة للاسترجاع من البيانات القديمة، داخل القاعدة الجديدة (والأصل يبقى في localStorage) */
        await DB.reqP(s.metadata.put({ key: 'legacyRaw', value: { key: LEGACY_KEY, raw, savedAt: nowIso(), valid: true } }));
        await DB.reqP(s.metadata.put({ key: 'migration', value: rec }));
      });
    } catch (e) {
      throw new KTMigrationError('تعذر ترحيل البيانات إلى قاعدة البيانات الجديدة (لم يحدث أي تغيير، وبياناتك القديمة سليمة في المتصفح). السبب: ' + (e && e.message || 'غير معروف'), e);
    }
    const v = await verifyAgainst(d, { exact: false });
    if (!v.ok) {
      await DB.setMeta('migration', { status: 'verification-failed', at: nowIso(), detail: v.detail, counts: rec.counts });
      throw new KTMigrationError('فشل التحقق بعد الترحيل (' + v.detail + '). بياناتك القديمة لم تُحذف، وسيُعاد الترحيل عند فتح التطبيق مرة أخرى.');
    }
    rec.verified = true;
    await DB.setMeta('migration', rec);
    return rec;
  }

  /* ---------- استبدال كامل للحالة (الاستعادة / إعادة الضبط) — معاملة واحدة ---------- */
  async function replaceAll(d, extraMeta, opts) {
    const entry = (opts && opts.restore && opts.restore.entry) || null;
    const run = async () => {
      const wrote = await DB.transaction([...ALL_DATA_STORES, 'metadata'], 'readwrite', async s => {
        const w = await writeFull(s, d, { clearFirst: true, restore: (opts && opts.restore) || null });
        const stamp = nowIso();
        await DB.reqP(s.metadata.put({ key: 'lastSave', value: stamp }));
        for (const k of Object.keys(extraMeta || {})) await DB.reqP(s.metadata.put({ key: k, value: extraMeta[k] }));
        return w;
      });
      const v = await verifyAgainst(d, { logBefore: wrote && wrote.logBefore, logEntry: entry });
      if (!v.ok) throw new Error('فشل التحقق بعد الكتابة: ' + v.detail);
      await reload();
      notifyOthers();
      return countsOf(d);
    };
    const p = queue.then(run);
    queue = p.catch(() => {});
    try { return await p; }
    catch (e) { try { await queue.catch(() => {}); await reload(); } catch (_) { /* تجاهل */ } throw e; }
  }

  /* لقطة من البيانات المحفوظة فعلًا (من IndexedDB لا من الذاكرة) — تُستخدم في النسخ الاحتياطي */
  async function snapshotPersisted() {
    await queue.catch(() => {});
    const d = await readAll();
    const meta = {};
    meta.migration = await DB.getMeta('migration');
    return { data: d, meta };
  }

  async function resetToInitial() {
    const initial = await fetchInitialData();
    const d = hooks.normalize({ students: [], meetings: [], attendance: [], servants: [], settings: {} }, { initial, legacyVersion: 0, fresh: true });
    const c = await replaceAll(d, { migration: { status: 'fresh-install', at: nowIso(), source: 'reset', initialDataLoaded: !!initial, counts: countsOf(d) } });
    return { counts: c, initialDataLoaded: !!initial };
  }

  /* ---------- معلومات التشخيص ---------- */
  async function diagnostics() {
    /* connected معناها «مخزن الجهاز فتح»، مش «السحابة شغالة». الكارت كان بيقول «حالة السحابة:
       متصلة» على أساسها، وده اللي خلّى الشاشة تقول متصل والشريط يقول مستني النت في نفس اللحظة. */
    const out = { connected: false, dbName: DB.DB_NAME, dbVersion: DB.DB_VERSION, dataVersion: hooks.dataVersion };
    try {
      const pi = pendingInfo();
      out.pending = pi.count || 0;
      out.pendingReason = pi.reason || '';
      out.lastErrorText = pi.lastErrorText || '';
      out.lastErrorStatus = pi.lastErrorStatus || 0;
      out.lastAttemptAt = lastSaveAt || null;
      try { const sess = await DB.session(); out.session = !!(sess && sess.user); } catch (_) { out.session = false; }
      await DB.open(); out.connected = DB.isOpen();
      out.counts = await DB.countsAll();
      out.migration = await DB.getMeta('migration');
      out.lastSave = await DB.getMeta('lastSave');
      out.lastBackup = await DB.getMeta('lastBackup');
      out.storage = await DB.estimate();
      out.safetyBackup = await DB.getMeta('safetyBackup');
      out.hasLegacy = !!readLegacyRaw();
    } catch (e) { out.error = e && e.message; }
    return out;
  }

  root.KTData = {
    LEGACY_KEY, ENTITY_STORES, INITIAL_DATA_URL, KTMigrationError,
    state, init, reload, reconcile, commit, commitOrRollback, commitQueued, queueNow, queueScan, flushPending, pendingInfo,
    accountScopeId,
    noteScanHash, dropScanHash, scanHashOf, scanSeen, pendingHas, pruneScanHashes, rejectionFor, snapshotNow, saveSnapshot, openFromSnapshot, initFromSnapshot, clearLegacyQueue, loadQueue, __withQueueLock, mergeQueueSources, queueDeletionLog, inspectQueueStore, snapshotAttempt, decide, decisionTrace, awaitQueuePersist, queueBackendInfo, scheduleRetry, clearRetry, retryState, setAccountScope, dropPending, legacyPending, corruptKeys, legacyCorruptKeys, readCorrupt, clearCorrupt, blockedRaw, discardCorruptInPlace, replaceAll, snapshotPersisted, classifySaveError, serverReason, rejectedInfo, rejectedDropped, dropRejected, requeueRejected, retryRejected, resetToInitial, diagnostics,
    readAll, fetchInitialData, countsOf, settingsRows, readLegacyRaw, conflictDiff, revOf, noteRevs, reconcileReport, decorateOp, setRestoreMode,
    onExternalChange: fn => { externalHandler = fn; },
    getInitInfo: () => lastInit,
    lastSaveAt: () => lastSaveAt,
    markDelete, writeFull, __pendingOps, __onlyLifecycleChanged: onlyLifecycleChanged,
    saveState: () => { const pi = pendingInfo(); return { confirmed: !!lastSaveAt, at: lastSaveAt, pending: pi.count, notStored: pi.notStored, backend: pi.backend }; }
  };
})(typeof window !== 'undefined' ? window : globalThis);

