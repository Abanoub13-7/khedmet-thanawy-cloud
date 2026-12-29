/* خدمة ثانوي — النسخة السحابية: طبقة التخزين (db.js)
 *
 * نفس واجهة KTDB بتاعة النسخة العادية حرفيًا، بس بدل IndexedDB البيانات كلها على Supabase:
 * أي خادم يسجّل حضور أو يضيف مخدوم، باقي الخدام يشوفوه فورًا.
 *  - القراءة الكبيرة (فتح التطبيق/المزامنة) = طلب واحد kt_pull.
 *  - الكتابة بتتجمّع داخل المعاملة وتتبعت كوحدة واحدة kt_apply (كلها أو لا شيء).
 *  - الدفعات الكبيرة (استيراد/استعادة نسخة) بتتنقل على مراحل وتتنفذ ذريًا على السيرفر.
 *  - المزامنة اللحظية: أي تغيير من خادم تاني يوصل هنا ويحدّث الشاشة لوحدها.
 * الإعداد (رابط المشروع + المفتاح العام) في cloud-config.js. تسجيل الدخول في cloud-auth.js.
 */
(function (root) {
  'use strict';

  /* ===== حراسة النصوص عند حدود العرض =====
     سجل واحد فيه اسم مش نص كان بيوقّع شاشات كاملة (s.name.trim is not a function).
     أي قراءة لنص من سجل بتعدّي من هنا: القيمة الغلط بتتحوّل لنص معروض أو لبديل واضح،
     وعمرها ما بترمي استثناء، والسجل الأصلي ما بيتغيّرش. */
  function ktStr(v) {
    if (v == null) return '';
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    if (Array.isArray(v)) return v.filter(function (x) { return x != null; }).map(ktStr).join(' ').trim();
    return '';
  }
  function ktText(v, fallback) { var t = ktStr(v).trim(); return t || (fallback == null ? '' : fallback); }
  function ktName(rec) { return ktText(rec && rec.name, 'بدون اسم'); }
  function ktNameBad(rec) { var v = rec && rec.name; return !(typeof v === 'string' && v.trim()); }
  root.KTText = { str: ktStr, text: ktText, name: ktName, badName: ktNameBad };

  const DB_NAME = 'khedmet-thanawy-cloud';
  const DB_VERSION = 3;   // محفوظ للتوافق مع صيغة النسخ الاحتياطية (dbSchemaVersion)

  /* تعريف المخازن كما في النسخة العادية (الفهارس تُستخدم لمحاكاة index().getAll فقط) */
  const STORES = {
    servants:   { keyPath: 'id',  indexes: [{ name: 'name', keyPath: 'name' }, { name: 'active', keyPath: 'active' }] },
    students:   { keyPath: 'id',  indexes: [{ name: 'name', keyPath: 'name' }, { name: 'grade', keyPath: 'grade' }, { name: 'active', keyPath: 'active' }] },
    meetings:   { keyPath: 'id',  indexes: [{ name: 'date', keyPath: 'date' }, { name: 'type', keyPath: 'type' }, { name: 'status', keyPath: 'status' }] },
    attendance: { keyPath: 'id',  indexes: [
      { name: 'meetingId', keyPath: 'meetingId' },
      { name: 'studentId', keyPath: 'studentId' },
      { name: 'meetingStudent', keyPath: ['meetingId', 'studentId'], unique: true }
    ] },
    settings:   { keyPath: 'key' },
    metadata:   { keyPath: 'key' },
    auditLog:   { keyPath: 'id',  indexes: [{ name: 'meetingId', keyPath: 'meetingId' }, { name: 'timestamp', keyPath: 'timestamp' }, { name: 'eventType', keyPath: 'eventType' }] },
    outreach:   { keyPath: 'id',  indexes: [{ name: 'studentId', keyPath: 'studentId' }, { name: 'batchId', keyPath: 'batchId' }, { name: 'createdAt', keyPath: 'createdAt' }, { name: 'status', keyPath: 'status' }] },
    rounds:     { keyPath: 'id',  indexes: [{ name: 'status', keyPath: 'status' }, { name: 'from', keyPath: 'from' }] },
    roundItems: { keyPath: 'id',  indexes: [{ name: 'roundId', keyPath: 'roundId' }, { name: 'servantId', keyPath: 'servantId' }, { name: 'studentId', keyPath: 'studentId' }, { name: 'status', keyPath: 'status' }] }
  };
  const STORE_NAMES = Object.keys(STORES);
  const STORE_TABLE = {
    servants: 'kt_servants', students: 'kt_students', meetings: 'kt_meetings',
    attendance: 'kt_attendance', auditLog: 'kt_auditlog', outreach: 'kt_outreach',
    rounds: 'kt_rounds', roundItems: 'kt_round_items',
    settings: 'kt_settings', metadata: 'kt_metadata'
  };
  const KV_STORES = { settings: true, metadata: true };

  const CHUNK_BYTES = 1500000;   /* حجم الدفعة الواحدة للسيرفر (~1.5 ميجا نص) */
  const OWN_WRITE_MUTE_MS = 6000;

  let client = null;
  let versionChangeHandler = null;

  class KTDBError extends Error {
    constructor(message, cause, code) { super(message); this.name = 'KTDBError'; this.cause = cause; this.code = code || 'db_error'; }
  }

  function wrap(err, fallback, code) {
    if (err instanceof KTDBError) return err;
    const msg = err && err.message ? String(err.message) : '';
    /* PGRST301/PGRST302 هي أخطاء التوكن في PostgREST (منتهي/توقيع غلط)، وشكلها الحقيقي
       اتأكد على السيرفر في 21 ديسمبر (FIX-016): من غيرها كانت الجلسة المنتهية تتقرا «مستني النت». */
    if (code === 'auth' || /jwt|token|authenticated|401|403|PGRST30[12]/i.test(msg + ' ' + String((err && err.code) || ''))) return new KTDBError('انتهت الجلسة أو مفيش صلاحية. سجّل دخولك من جديد.', err, 'auth');
    if (/fetch|network|Failed to fetch|NetworkError|timeout/i.test(msg)) return new KTDBError('مفيش اتصال بالسيرفر. اتأكد من النت وحاول تاني.', err, 'network');
    if (/duplicate key|23505/.test(msg)) return new KTDBError('تعذر الحفظ بسبب سجل مكرر أو متعارض. لم يتم تغيير أي بيانات.', err, 'constraint');
    const detail = msg && code !== 'tx' ? ' [' + msg.slice(0, 140) + ']' : '';
    return new KTDBError((fallback || 'حدث خطأ أثناء حفظ البيانات على السيرفر.') + detail, err, code);
  }

  /* نداء دالة الحسابات: رسالة السيرفر العربي بتوصل زي ما هي، مش "خطأ 400". */
  async function adminFn(body) {
    const c = await open();
    /* النداء بيتعمل بـfetch مباشرة مش functions.invoke: invoke بيرمي أي رد غير 2xx
       كـ"Edge Function returned a non-2xx status code" وبياكل جسم الاستجابة، فالأمين
       ما كانش يشوف «الإيميل ده مستخدم بالفعل» ولا «الحساب اتفعّل خلاص». */
    const cfg = root.KTCloudConfig && root.KTCloudConfig.normalized ? root.KTCloudConfig.normalized() : null;
    if (!cfg) throw new KTDBError('إعداد الاتصال بالسحابة ناقص.', null, 'config');
    let token = '';
    try { const g = await c.auth.getSession(); token = (g && g.data && g.data.session && g.data.session.access_token) || ''; } catch (_) { token = ''; }
    let r;
    try {
      r = await fetch(cfg.url + '/functions/v1/kt-admin-users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: cfg.anonKey, Authorization: 'Bearer ' + (token || cfg.anonKey) },
        body: JSON.stringify(body),
      });
    } catch (e) { throw wrap(e, 'مشكلة في الاتصال بدالة الحسابات.', 'network'); }
    let data = null;
    try { data = await r.json(); } catch (_) { data = null; }
    if (!r.ok) {
      const m = data && data.error ? String(data.error) : ('تعذر تنفيذ الطلب (' + r.status + ').');
      throw new KTDBError(m, null, 'server');
    }
    if (data && data.error) throw new KTDBError(String(data.error), null, 'server');
    return data || {};
  }

  /* الاحتياط القديم لو احتاجنا نرجع لـfunctions.invoke — مش مستخدم دلوقتي. */
  async function adminFnLegacy(body) {
    const c = await open();
    let r;
    try { r = await c.functions.invoke('kt-admin-users', { body }); }
    catch (e) { throw wrap(e, 'مشكلة في الاتصال بدالة الحسابات.', 'network'); }
    /* supabase-js بيرمي أي استجابة غير 2xx كـerror، ورسالة السيرفر العربية بتكون جوه
       جسم الاستجابة نفسه — من غير القراءة دي الأمين بيشوف "Edge Function returned a
       non-2xx status code" بدل «الإيميل ده مستخدم بالفعل» أو «استخدم نسيت كلمة السر». */
    let msg = r && r.error && r.error.context && r.error.context.error;
    if (!msg && r && r.error && r.error.context && typeof r.error.context.json === 'function') {
      try {
        const body = await r.error.context.clone().json();
        if (body && body.error) msg = String(body.error);
      } catch (_) { /* جسم مش JSON — نكمل بالرسالة العامة */ }
    }
    if (msg) throw new KTDBError(String(msg), r.error, 'server');
    if (r && r.error) throw wrap(r.error, 'دالة الحسابات (kt-admin-users) مش شغالة. اتأكد إنها اتنشرت في Supabase.', 'server');
    if (r && r.data && r.data.error) throw new KTDBError(String(r.data.error), null, 'server');
    return (r && r.data) || {};
  }

  function configProblem() {
    const c = root.KTCloudConfig;
    if (!c || !c.ok()) return 'النسخة السحابية محتاجة إعداد أولًا: حط رابط المشروع والمفتاح العام في ملف cloud-config.js (الخطوات في README-SUPABASE.md).';
    if (!root.supabase || typeof root.supabase.createClient !== 'function') return 'مكتبة الاتصال (supabase.min.js) مش موجودة جنب التطبيق.';
    return null;
  }

  async function ensureClient() {
    if (client) return client;
    const prob = configProblem();
    if (prob) throw new KTDBError(prob, null, 'config');
    const c = root.KTCloudConfig.normalized();
    client = root.supabase.createClient(c.url, c.anonKey, { auth: { persistSession: true, autoRefreshToken: true } });
    return client;
  }

  /* مفيش جلسة ≠ الجلسة انتهت. الاتنين محتاجين دخول، لكن واحدة منهم بس معناها إن حاجة بايظة.
     الفرق من رد قراءة الجلسة نفسها: خطأ من الـSDK = جلسة منتهية أو مرفوضة، ومفيش خطأ = مفيش جلسة
     على الجهاز أصلًا. ده ما بيعملش أي طلب شبكة: «مفيش جلسة» ما ينفعش يتقرر من السيرفر وهو مش موجود. */
  async function open() {
    const c = await ensureClient();
    let sess = null, sessErr = null;
    try {
      const r = await c.auth.getSession();
      sess = r && r.data && r.data.session ? r.data.session : null;
      sessErr = (r && r.error) || null;
    } catch (e) { sess = null; sessErr = e; }
    if (!sess) {
      if (sessErr) throw new KTDBError('انتهت الجلسة أو مفيش صلاحية. سجّل دخولك من جديد.', sessErr, 'auth');
      throw new KTDBError('محتاج تسجيل دخول الأول.', null, 'no-session');
    }
    return c;
  }

  function close() { /* لا يوجد اتصال محلي يُغلق */ }

  /* ---------- استدعاء السيرفر ---------- */
  /* أي طلب للشيرفر له سقف زمني. من غير السقف ده، اتصال بيتعلّق (الراديو بينام والسوكيت مفتوح)
     بيسيب الـ await للأبد: لا رد ولا خطأ، فالشاشة تفضل واقفة على شاشة الافتتاح من غير أي رسالة. */
  const NET_TIMEOUT = 15000;
  /* المتصفح لما بيقول «مفيش نت» إحنا بنحاول برضه (طلب فاشل أرخص من شغل ما بيروحش)،
     بس بمهلة قصيرة: جهاز مش متصل فعلًا ما يستناش 15 ثانية على كل علامة. */
  const OFFLINE_NET_TIMEOUT = 5000;
  let netTimeoutMs = NET_TIMEOUT;
  function setNetTimeout(ms) { netTimeoutMs = (ms && ms > 0) ? Math.min(NET_TIMEOUT, Math.max(1000, ms)) : NET_TIMEOUT; }
  function withNetTimeout(p, what) {
    const budget = netTimeoutMs;
    return new Promise((res, rej) => {
      const t = setTimeout(() => {
        const e = new Error((what || 'request') + ': timeout after ' + budget + 'ms');
        e.ktTimeout = true;
        rej(e);
      }, budget);
      Promise.resolve(p).then(v => { clearTimeout(t); res(v); }, e => { clearTimeout(t); rej(e); });
    });
  }
  async function rpc(name, args) {
    const c = await open();
    let r;
    try { r = await withNetTimeout(c.rpc(name, args || {}), 'rpc:' + name); }
    catch (e) { throw wrap(e, 'مشكلة في الاتصال بالسيرفر.', 'network'); }
    if (r.error) throw wrap(r.error, 'السيرفر رفض العملية.', 'server');
    /* السحب نفسه نجح: ده اللي بيثبت إن بيانات جديدة بتنزل فعلًا. مش أي نداء ناجح: المزامنة الدورية
       نداء صغير بيرد على لينك متقطّع، وتاب زي ده كان هيتجدّد في كل رجوع — وهي الشكوى نفسها اللي
       الشغل ده بدأ منها. وصفحة وقعت على نسخة محفوظة والشبكة «شغالة» وهي ميتة ما بتحصلش على سحب
       ناجح، فالعلامة تفضل محروقة والحلقة تفضل ممنوعة لحد ما السحب يعدّي فعلًا. */
    if (name === 'kt_pull') { try { if (root.__ktServerAnswered) root.__ktServerAnswered(); } catch (_) { } }
    return r.data;
  }

  /* الخادم وأمين الاختبار مبيقراوش الجداول مباشرة (محمية): كل القراءة بتعدّي من kt_pull
     المفلترة على السيرفر (لأمين الاختبار: المعلّم بس). أمين الخدمة بس بيقرأ مباشرة،
     وRLS بيخفي عنه المعلّم ومفاتيح test: (migration 0002). */
  let myRole = null;
  let pullCache = null;
  /* 0035: أسماء المخدومين اللي ليهم صورة في نطاق الدور الحالي. الذاكرة بس — مش في السجلات
     ولا في اللقطة ولا في كاش الـservice worker، فمفيش بايت صورة بيتحمل غير لما حد يضغط. */
  let photoIds = new Set();
  async function pulledStore(store) {
    const now = Date.now();
    if (!pullCache || now - pullCache.at > 1500) { const p = rpc('kt_pull'); p.catch(() => { if (pullCache && pullCache.p === p) pullCache = null; }); pullCache = { at: now, p }; }
    const d = await pullCache.p;
    return KV_STORES[store]
      ? Object.keys((d && d[store]) || {}).map(k => ({ key: k, value: d[store][k] }))
      : ((d && d[store]) || []).map(r => structuredClone(r));
  }

  /* مخازن جولات الافتقاد (2.10.0): لو النسخة اتنشرت قبل ما migration 0019 يتنفّذ، الجدول
     لسه مش موجود. القراءة المباشرة بتاعت الأمين كانت هتقع والتطبيق كله يفتح فاضي — بدل كده
     المخزن الجديد بيرجع فاضي، والميزة بتقول إن مفيش جولات لحد ما الترحيل يتنفّذ. */
  const ROUND_STORES = { rounds: true, roundItems: true };
  const missingTable = e => /42P01|does not exist|schema cache/i.test(String((e && (e.message || e.code)) || e || ''));

  async function selectAll(store) {
    if (myRole && myRole !== 'admin') return pulledStore(store);
    /* الـ metadata موجودة جوّه السحب المبكر: نقراها من هناك بدل رحلة تانية */
    if (KV_STORES[store] && warmFresh() && warmData[store] && typeof warmData[store] === 'object') {
      return Object.keys(warmData[store]).map(k => ({ key: k, value: warmData[store][k] }));
    }
    const c = await open();
    const t = STORE_TABLE[store];
    const cols = KV_STORES[store] ? 'key,value' : 'id,data';
    let r;
    try { r = await withNetTimeout(c.from(t).select(cols).order(KV_STORES[store] ? 'key' : 'id'), 'read:' + store); }
    catch (e) { throw wrap(e, 'مشكلة في الاتصال بالسيرفر.', 'network'); }
    if (r.error) {
      if (ROUND_STORES[store] && missingTable(r.error)) { try { console.warn('store not migrated yet: ' + store); } catch (_) { /* تجاهل */ } return []; }
      throw wrap(r.error, 'تعذرت قراءة البيانات من السيرفر.', 'server');
    }
    return (r.data || []).map(row => KV_STORES[store] ? { key: row.key, value: row.value } : row.data);
  }

  async function selectCount(store) {
    if (myRole && myRole !== 'admin') return (await pulledStore(store)).length;
    const c = await open();
    let r;
    try { r = await withNetTimeout(c.from(STORE_TABLE[store]).select(KV_STORES[store] ? 'key' : 'id', { count: 'exact', head: true }), 'count:' + store); }
    catch (e) { throw wrap(e, 'مشكلة في الاتصال بالسيرفر.', 'network'); }
    if (r.error) throw wrap(r.error, 'تعذرت قراءة البيانات من السيرفر.', 'server');
    return r.count || 0;
  }

  /* سحب مبكر: يبدأ في نفس لحظة فحص الحساب بدل ما يستنى دوره.
     نفس الرد بيستخدمه kt_pull بعد كده، فبدل ثلاث رحلات ورا بعض بقى رحلة واحدة
     بالتوازي مع فحص الحساب. الرد مربوط بالجلسة (JWT) مش بنتيجة kt_me،
     فحجب بيانات الخادم (servant strip) بيفضل زي ما هو بالحرف. */
  let warmPromise = null, warmData = null;
  let warmAt = 0, lastPullMs = 0;
  const WARM_TTL_MS = 120000;   /* دقيقتين: الإبطال عند التعديل الخارجي هو الحماية الحقيقية، مش التوقيت */
  function warmFresh() { return !!warmData && (Date.now() - warmAt) < WARM_TTL_MS; }
  function invalidateWarm() { warmData = null; warmPromise = null; warmAt = 0; pullCache = null; }
  function startWarmPull() {
    if (!warmPromise && !warmFresh()) {
      warmPromise = rpc('kt_pull').then(d => { warmData = d; warmAt = Date.now(); lastPullMs = warmAt; warmPromise = null; return d; })
        .catch(e => { warmPromise = null; throw e; });
      /* السحب المبكر بيتنفّذ قبل ما أي حد يستناه، فرفضه كان بيطلع «unhandled rejection» في
         الشاشة: رسالة التطبيق نفسها بتتحوّل لخطأ سكربت في السجل، واللي بيقرا السجل يفتكر
         إن فيه عطل في الشاشة. المستهلك الحقيقي (pullAll) لسه شايف الرفض زي ما هو. */
      warmPromise.catch(() => { });
    }
    return warmPromise || Promise.resolve(warmData);
  }

  /* سحب كل المخازن في طلب واحد وترجيعها بشكل {مخزن: [سجلات]}
     حارس: أي رد مش شكل {مخزن: سجلات} كان بيتحوّل لمخازن فاضية، فالتطبيق يفتح فاضي
     من غير أي رسالة. دلوقتي الرد الغلط بيترمي كخطأ واضح، ومستحيل يبقى «بيانات فاضية». */
  async function pullAll() {
    /* النسخة الدافئة بتنفع بس وهي طازة: من غير كده فتح الصفحة من زمان بيفضل يخدم بيانات الفتح للأبد */
    const d = (warmFresh() && warmData) || await (warmPromise || rpc('kt_pull').then(x => {
      /* السحب الجديد بيحدّث النسخة الدافئة كمان، وإلا كل إعادة تحميل بعد التوقيت كانت رحلة جديدة */
      lastPullMs = Date.now(); warmData = x; warmAt = lastPullMs; return x;
    }));
    if (!d || typeof d !== 'object' || Array.isArray(d)) {
      throw wrap(new Error('pull: response is not an object'), 'تعذر قراءة البيانات من السيرفر: الرد مش صالح.', 'server');
    }
    const present = STORE_NAMES.filter(n => Object.prototype.hasOwnProperty.call(d, n));
    if (!present.length) {
      throw wrap(new Error('pull: response has none of the expected stores'), 'تعذر قراءة البيانات من السيرفر: الرد فاضي.', 'server');
    }
    /* أرقام النسخ بتيجي مع نفس السحب (kt_pull، migration 0034). من غيرها العميل بيعرف نسخة
       الصفوف اللي كتبها هو بس، فأول تعديل على صف عدّله جهاز تاني بيتبعت على أساس ٠ ويترفض
       كأن حد تاني عدّله في نفس اللحظة. السحب اللي من غير revs (سيرفر قديم) بيمشي زي ما هو. */
    try {
      const rv = d.revs;
      if (rv && typeof rv === 'object' && !Array.isArray(rv) && root.KTData && typeof root.KTData.noteRevs === 'function') {
        const list = [];
        Object.keys(rv).forEach(k => {
          const bar = k.indexOf('|');
          if (bar < 1) return;
          const rev = Number(rv[k]);
          if (!Number.isFinite(rev)) return;
          list.push({ store: k.slice(0, bar), id: k.slice(bar + 1), rev });
        });
        if (list.length) root.KTData.noteRevs(list);
      }
    } catch (_) { /* النسخ مش شرط لنجاح السحب */ }
    /* أسماء اللي ليهم صورة (kt_pull، migration 0035). السحب اللي من غير photoIds (سيرفر قديم)
       بيسيب المجموعة فاضية، فاللي مش معروف إن ليه صورة ما بيتعاملش كأنه قابل للفتح. */
    try {
      const ids = Array.isArray(d.photoIds) ? d.photoIds : [];
      photoIds = new Set(ids.map(String));
    } catch (_) { photoIds = new Set(); }
    const out = {};
    STORE_NAMES.forEach(n => {
      if (KV_STORES[n]) out[n] = Object.keys((d && d[n]) || {}).map(k => ({ key: k, value: d[n][k] }));
      else out[n] = (d && d[n]) || [];
    });
    return out;
  }

  /* ---------- كتابة ذرية ---------- */
  /* الزيادة اللي طبقة البيانات بتحطها على كل عملية قبل ما تسافر: رقم النسخة اللي التعديل اتبنى
     عليها (baseRev)، ووقت الضغطة للحضور (markedAt). db.js ما بيعرفش حاجة عن النسخ، فبيسأل. */
  function decorate(op) {
    try {
      const extra = (root.KTData && typeof root.KTData.decorateOp === 'function') ? root.KTData.decorateOp(op) : null;
      if (extra && typeof extra === 'object') Object.assign(op, extra);
    } catch (_) { /* الزيادة مش شرط لنجاح الكتابة */ }
    return op;
  }
  const ownWriteAt = {};   /* جدول → وقت آخر كتابة منا (لتجاهل صدى المزامنة) */
  function markOwn(buffer) { buffer.forEach(op => { ownWriteAt[STORE_TABLE[op.s]] = Date.now(); }); ownWriteAt.kt_pulse = Date.now(); invalidateWarm(); }

  /* عميل staging (نطاق فيه staging): الكتابة لحساب الاختبار بس، عشان محدش
     يجرّب على بيانات حقيقية من نسخة التجربة. العزل نفسه على السيرفر. */
  const isStagingHost = () => /(^|[.-])staging([.-]|$)/.test(String((root.location && root.location.hostname) || ''));
  /* تقارير kt_apply الأخيرة (من 0012): {ok, ops, revs:[{store,id,rev}]}. قارئ واحد بياخد
     اللي لسه ما اتقراش. من غيرها العميل ما يعرفش رقم نسخة أي صف، فما يقدرش يبني أساس تعديله. */
  const lastApplyReports = [];
  function takeApplyReports() { return lastApplyReports.splice(0, lastApplyReports.length); }
  async function flush(buffer) {
    if (isStagingHost() && myRole !== 'test_admin') {
      throw new KTDBError('نسخة staging: الكتابة مقفولة لغير حساب الاختبار (test_admin). سجّل دخولك بحساب الاختبار أو ارجع للنسخة الحقيقية.', null, 'server');
    }
    markOwn(buffer);
    const text = JSON.stringify(buffer);
    if (text.length <= CHUNK_BYTES) {
      const rep = await rpc('kt_apply', { ops: buffer });
      lastApplyReports.push({ at: Date.now(), ops: buffer.length, report: rep || null });
      while (lastApplyReports.length > 20) lastApplyReports.shift();
      return rep;
    }
    /* دفعة كبيرة (استيراد/استعادة): مراحل ثم تنفيذ ذري على السيرفر */
    const batch = await rpc('kt_stage_begin');
    try {
      let seq = 0, part = [], size = 2;
      for (const op of buffer) {
        const s = JSON.stringify(op).length + 1;
        if (part.length && size + s > CHUNK_BYTES) { await rpc('kt_stage_chunk', { batch, seq: seq++, ops: part }); part = []; size = 2; }
        part.push(op); size += s;
      }
      if (part.length) await rpc('kt_stage_chunk', { batch, seq: seq++, ops: part });
      await rpc('kt_stage_commit', { batch });
    } catch (e) {
      try { await rpc('kt_stage_abort', { batch }); } catch (_) { /* تجاهل */ }
      throw e;
    }
  }

  /* ---------- طلبات وهمية بنفس شكل IDBRequest عشان reqP تشتغل زي ما هي ---------- */
  function fakeReq(promise) {
    const r = {};
    Promise.resolve(promise).then(
      v => { r.result = v; if (r.onsuccess) r.onsuccess({ target: r }); },
      e => { r.error = e; if (r.onerror) r.onerror({ target: r }); }
    );
    return r;
  }
  function reqP(req) {
    return new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
  }

  function keyOf(store, rec) { return KV_STORES[store] ? rec.key : rec.id; }
  function indexVal(rec, kp) {
    if (Array.isArray(kp)) return kp.map(k => rec[k]);
    return rec[kp];
  }
  function idxMatch(rec, kp, query) {
    const v = indexVal(rec, kp);
    return JSON.stringify(v) === JSON.stringify(query);
  }

  /* مخزن وهمي داخل معاملة: القراءة من لقطة kt_pull (لو موجودة) أو من السيرفر، والكتابة تتجمّع وتُرسل ذريًا في آخر المعاملة */
  function makeStore(store, mode, buffer, pre) {
    const def = STORES[store];
    const ro = mode !== 'readwrite';
    const rows = pre ? (pre[store] || []) : null;
    return {
      getAll: () => rows ? fakeReq(rows.map(r => structuredClone(r))) : fakeReq(selectAll(store)),
      get: (k) => rows ? fakeReq((rows.find(r => keyOf(store, r) === k) || undefined)) : fakeReq(selectAll(store).then(list => list.find(r => keyOf(store, r) === k))),
      count: () => rows ? fakeReq(rows.length) : fakeReq(selectCount(store)),
      put: (rec) => {
        if (ro) return fakeReq(Promise.reject(new KTDBError('محاولة كتابة في معاملة قراءة.', null, 'tx')));
        const op = KV_STORES[store] ? { s: store, o: 'put', id: String(rec.key), v: rec.value === undefined ? null : rec.value }
                                    : { s: store, o: 'put', id: String(rec.id), d: rec };
        buffer.push(decorate(op));
        return fakeReq(Promise.resolve(keyOf(store, rec)));
      },
      delete: (k) => {
        if (ro) return fakeReq(Promise.reject(new KTDBError('محاولة كتابة في معاملة قراءة.', null, 'tx')));
        buffer.push(decorate({ s: store, o: 'del', id: String(k) }));
        return fakeReq(Promise.resolve(undefined));
      },
      clear: () => {
        if (ro) return fakeReq(Promise.reject(new KTDBError('محاولة كتابة في معاملة قراءة.', null, 'tx')));
        buffer.push({ s: store, o: 'clear' });
        return fakeReq(Promise.resolve(undefined));
      },
      index: (ixName) => {
        const ix = (def.indexes || []).find(i => i.name === ixName);
        const kp = ix ? ix.keyPath : ixName;
        return {
          getAll: (query) => {
            const src = rows ? Promise.resolve(rows) : selectAll(store);
            return fakeReq(src.then(list => list.filter(r => query === undefined || idxMatch(r, kp, query))));
          }
        };
      }
    };
  }

  /* تنفيذ دالة داخل "معاملة": الكتابة تُجمَّع وتُرسل كلها في طلب ذري واحد بعد نجاح fn.
     لو fn رمت خطأً لا يُرسل أي شيء (نفس دلالة التراجع). */
  async function transaction(storeNames, mode, fn) {
    const names = Array.isArray(storeNames) ? storeNames : [storeNames];
    let pre = null;
    if (mode !== 'readwrite' && names.length >= 3) {
      try { pre = await pullAll(); }
      catch (e) { throw wrap(e, 'تعذر تحميل البيانات من السيرفر.', 'tx'); }
    }
    const buffer = [];
    const stores = {};
    names.forEach(n => { stores[n] = makeStore(n, mode, buffer, pre); });
    let result;
    try { result = await fn(stores, null); }
    catch (e) { throw wrap(e, 'فشلت العملية ولم يُحفظ أي تغيير.', 'tx_failed'); }
    if (mode === 'readwrite' && buffer.length) {
      try { await flush(buffer); }
      catch (e) { throw wrap(e, 'فشل حفظ البيانات ولم يُحفظ أي تغيير.', 'tx_failed'); }
    }
    return result;
  }

  /* ---------- عمليات مساعدة على مخزن واحد ---------- */
  const getAll   = (store) => transaction(store, 'readonly', s => reqP(s[store].getAll()));
  const get      = (store, key) => transaction(store, 'readonly', s => reqP(s[store].get(key)));
  const count    = (store) => transaction(store, 'readonly', s => reqP(s[store].count()));
  const put      = (store, value) => transaction(store, 'readwrite', s => reqP(s[store].put(value)));
  const del      = (store, key) => transaction(store, 'readwrite', s => reqP(s[store].delete(key)));
  const clear    = (store) => transaction(store, 'readwrite', s => reqP(s[store].clear()));
  const getAllByIndex = (store, index, query) => transaction(store, 'readonly', s => reqP(s[store].index(index).getAll(query)));
  const bulkPut  = (store, values) => transaction(store, 'readwrite', async s => { for (const v of values) await reqP(s[store].put(v)); return values.length; });

  /* نسخة الأمان (فيها كل الصور) بتتخزن على الجهاز بس، مش على السحابة:
     لو اتخزنت في kt_metadata كل خادم هيحمّلها مع كل مزامنة وهتضاعف حجم القاعدة. */
  const LOCAL_META = { safetyBackup: true };

  /* ---------- لقطة آخر مزامنة: أساس الفتح البارد بدون إنترنت ----------
     المصدر المعلن لقوايم الحجب هو ده. بوابة I100 بتقارنه بحقول kt_pull في supabase/schema.sql
     في الاتجاهين، فأي تغيير في السيرفر بيفشل البوابة بدل ما يسرّب حقل للقطة خادم. */
  const SERVANT_STRIP_FIELDS = ['examToken', 'photo', 'address', 'notes', 'additionalPhones', 'legacyPhone', 'legacyPhoneOwner', 'birthDateLegacy'];
  const SERVANT_SETTINGS_KEYS = ['followupTemplate', 'outreachQueue', 'outreachLastTemplate', 'outreachServantId',
    'birthdayTemplates', 'birthdayDefaultTemplateId', 'groupMsgs', 'groupSent', 'customOccasions', 'showSaints',
    'weeklyStart', 'regularitySettings', 'segmentTemplate'];
  const SNAP_KEY = uid => 'snapshot:' + String(uid);
  /* مخزن اللقطة: IndexedDB في التطبيق، وبيتبدل في الفحوص بمخزن في الذاكرة */
  let snapStore = null;
  const snapGet = async k => (snapStore ? snapStore.get(k) : localGet(k));
  const snapSet = async (k, v) => (snapStore ? snapStore.set(k, v) : localSet(k, v));
  function __setSnapshotStore(s) { snapStore = s || null; }

  /* ---------- مخزن الطابور (IndexedDB): الطابور ما يعتمدش على localStorage ---------- */
  let queueStore = null;
  const qGet = async k => (queueStore ? queueStore.get(k) : localGet(k));
  const qSet = async (k, v) => (queueStore ? queueStore.set(k, v) : localSet(k, v));
  const qDel = async k => (queueStore ? queueStore.del(k) : localDel(k));
  function __setQueueStore(s) { queueStore = s || null; }
  const SNAP_MAX_BYTES = 4 * 1024 * 1024;
  const snapBytes = json => { try { return new TextEncoder().encode(json).length; } catch (_) { return json.length * 2; } };
  /* الشكل جزء من الصلاحية: لقطة فيها students كنص أو مخزن ناقص مش «لقطة»، والاحتياطي هو اللي يتستخدم */
  /* المعرّف لازم يكون قيمة حقيقية: '' و {} و false كانوا بيعدّوا بـ!= null،
     والتكرار أخطر من كده: Map بتسقط صف، و computeDiff بيرمي «معرّف مكرر» فكل حفظ بعد الفتح يفشل. */
  const snapIdOk = id => (typeof id === 'string' && id.trim().length > 0) || (typeof id === 'number' && isFinite(id));
  const snapRowOk = r => !!r && typeof r === 'object' && !Array.isArray(r) && snapIdOk(r.id);
  const snapRowsOk = a => {
    if (!Array.isArray(a)) return false;
    const seen = new Set();
    for (const r of a) {
      if (!snapRowOk(r)) return false;
      const k = String(r.id);
      if (seen.has(k)) return false;                 /* معرّف مكرر = حفظ بيفشل بعد الفتح */
      seen.add(k);
    }
    return true;
  };
  const snapShapeOk = d => !!d && typeof d === 'object' && !Array.isArray(d)
    && snapRowsOk(d.students) && snapRowsOk(d.meetings) && snapRowsOk(d.attendance) && snapRowsOk(d.servants)
    && (d.outreach === undefined || snapRowsOk(d.outreach))
    && (d.auditLog === undefined || snapRowsOk(d.auditLog))
    && (d.settings === undefined || (!!d.settings && typeof d.settings === 'object' && !Array.isArray(d.settings)))
    && Number(d.version) > 0;
  /* اللقطة لازم تكون متسقة مع نفسها (نسخة البيانات جواها = اللي مكتوبة في غلافها)،
     ولو التطبيق عارف النسخة اللي متوقعها بيفرضها كمان */
  const snapGood = (r, uid, expectVersion) => !!(r && String(r.uid) === String(uid) && r.role
    && Number(r.dataVersion) > 0 && Number(r.data && r.data.version) === Number(r.dataVersion)
    && (!expectVersion || Number(r.dataVersion) === Number(expectVersion))
    && snapShapeOk(r.data));

  /* الحجب بيحصل على العميل كمان، مش بس على السيرفر: الطبقتين مستقلتين عن بعض */
  function stripForRole(role, data) {
    const out = Object.assign({}, data || {});
    if (String(role) === 'admin') return out;
    if (Array.isArray(out.students)) {
      out.students = out.students.map(r => {
        if (!r || typeof r !== 'object') return r;
        const c = Object.assign({}, r);
        SERVANT_STRIP_FIELDS.forEach(f => { delete c[f]; });
        return c;
      });
    }
    if (out.settings && typeof out.settings === 'object') {
      const keep = {};
      SERVANT_SETTINGS_KEYS.forEach(k => { if (Object.prototype.hasOwnProperty.call(out.settings, k)) keep[k] = out.settings[k]; });
      out.settings = keep;
    }
    return out;
  }

  async function snapshotSave(rec) {
    if (!rec || !rec.uid) return { ok: false, reason: 'no-uid' };
    const key = SNAP_KEY(rec.uid);
    let json = '';
    try { json = JSON.stringify(rec); } catch (e) { return { ok: false, reason: 'serialize' }; }
    const bytes = snapBytes(json);
    if (bytes > SNAP_MAX_BYTES) return { ok: false, reason: 'too-big', bytes };
    try {
      const cur = await snapGet(key);
      /* لو الدور اتغيّر، الاحتياطي القديم بيتمسح: لقطة أمين فيها examToken ما يصحّش تفضل على جهاز بقى خادم */
      if (cur && String(cur.role) !== String(rec.role)) {
        /* لو مسح الاحتياطي القديم فشل، ما بنكتبش الجديدة: أحسن من نجاح بيقول تم وبيتسيب بيانات دور قديم */
        try { await snapSet(key + ':prev', null); } catch (e) { return { ok: false, reason: 'prev-not-cleared', error: e }; }
      }
      /* التدوير بيحصل للنسخة السليمة بس: نسخة حالية تالفة ما تدورش فوق احتياطي سليم.
         (كان التدوير بيكتب cur التالف فوق prev السليم قبل ما الكتابة الجديدة تتحقق.) */
      else if (cur && snapGood(cur, rec.uid, rec.dataVersion || 0)) await snapSet(key + ':prev', cur);
      await snapSet(key, rec);
      /* التحقق: بنقرا اللي اتكتب فعلًا قبل ما نقول إنه اتحفظ */
      const back = await snapGet(key);
      /* المقارنة على المحتوى مش على الختم: نفس الوقت والدور ممكن يخبّوا كتابة ناقصة */
      const sameCounts = JSON.stringify((back && back.counts) || null) === JSON.stringify(rec.counts || null);
      if (!back
        || String(back.at || '') !== String(rec.at || '')
        || String(back.role || '') !== String(rec.role || '')
        || Number(back.dataVersion || 0) !== Number(rec.dataVersion || 0)
        || !sameCounts) {
        return { ok: false, reason: 'verify-failed' };
      }
      return { ok: true, bytes };
    } catch (e) { return { ok: false, reason: 'storage', error: e }; }
  }
  /* الحالي، ولو مش مقروء أو ضاع، الاحتياطي — بنفس الحساب والدور */
  async function snapshotLoad(uid, opts) {
    if (!uid) return { rec: null, which: '' };
    let cur = null;
    try { cur = await snapGet(SNAP_KEY(uid)); } catch (_) { cur = null; }
    const expect = opts && opts.dataVersion ? opts.dataVersion : 0;
    if (!(opts && opts.forcePrev) && snapGood(cur, uid, expect)) return { rec: cur, which: 'current' };
    let prev = null;
    try { prev = await snapGet(SNAP_KEY(uid) + ':prev'); } catch (_) { prev = null; }
    if (snapGood(prev, uid, expect)) return { rec: prev, which: 'prev' };
    return { rec: null, which: '' };
  }
  async function snapshotInfo(uid) {
    const r = await snapshotLoad(uid);
    return r.rec ? { at: r.rec.at, role: r.rec.role, appVersion: r.rec.appVersion, dataVersion: r.rec.dataVersion, counts: r.rec.counts || null, which: r.which } : null;
  }
  function localDb() {
    return new Promise((res, rej) => {
      const r = indexedDB.open('khedmet-thanawy-cloud-local', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('kv'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }
  async function localGet(key) {
    const d = await localDb();
    return new Promise((res, rej) => { const q = d.transaction('kv').objectStore('kv').get(key); q.onsuccess = () => { d.close(); res(q.result); }; q.onerror = () => { d.close(); rej(q.error); }; });
  }
  async function localDel(key) {
    const d = await localDb();
    return new Promise((res, rej) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').delete(key); t.oncomplete = () => { d.close(); res(); }; t.onerror = () => { d.close(); rej(t.error); }; });
  }
  async function localSet(key, value) {
    const d = await localDb();
    return new Promise((res, rej) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(value, key); t.oncomplete = () => { d.close(); res(); }; t.onerror = () => { d.close(); rej(t.error); }; });
  }
  async function getMeta(key) {
    if (LOCAL_META[key]) { try { return await localGet(key); } catch (_) { return undefined; } }
    /* لو السحب المبكر شغال، مفتاح الـ metadata بييجي معاه في نفس الرد — مش رحلة تانية */
    {
      let d = warmData;
      if (!d && warmPromise) { try { d = await warmPromise; } catch (_) { d = null; } }
      const bag = d && d.metadata;
      if (bag && typeof bag === 'object' && Object.prototype.hasOwnProperty.call(bag, key)) return bag[key];
    }
    const r = await get('metadata', key); return r ? r.value : undefined;
  }
  async function setMeta(key, value) {
    if (LOCAL_META[key]) return localSet(key, value);
    return put('metadata', { key, value });
  }
  /* مفتاح بيتكتب محليًا: نقراه من المحلي، ولو مفيش (جهاز جديد أو نسخة قديمة كانت بتكتبه على السحابة)
     نروح للسحابة بدل ما نقول «مفيش نسخة أمان» وفيه واحدة. */
  async function getMetaAnywhere(key) {
    if (!LOCAL_META[key]) return getMeta(key);
    const local = await getMeta(key);
    if (local !== undefined && local !== null) return local;
    try { const r = await get('metadata', key); return r ? r.value : undefined; } catch (_) { return undefined; }
  }

  async function countsAll() {
    const out = {};
    for (const n of STORE_NAMES) out[n] = await count(n);
    return out;
  }

  async function destroy() {
    for (const n of STORE_NAMES) await clear(n);
  }

  async function estimate() { return null; }

  /* ---------- المزامنة اللحظية ---------- */
  let rtChannel = null;
  let notifyBc = null;
  let notifyTimer = null;
  /* إشعار مُهربّ (700ms) عشان سيل التعديلات المتتالية ما يعملش سلسلة إعادة تحميل */
  function notifyChanged() {
    clearTimeout(notifyTimer);
    notifyTimer = setTimeout(() => {
      try {
        if (!('BroadcastChannel' in root)) return;
        if (!notifyBc) notifyBc = new BroadcastChannel('khedmet-thanawy-sync');
        notifyBc.postMessage({ type: 'changed', at: Date.now() });
      } catch (_) { /* تجاهل */ }
    }, 700);
  }
  async function startRealtime() {
    const c = await ensureClient();
    if (rtChannel || typeof c.channel !== 'function') return;
    let ch = c.channel('kt-cloud-sync');
    Object.keys(STORE_TABLE).forEach(s => {
      const t = STORE_TABLE[s];
      ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, () => {
        const last = ownWriteAt[t] || 0;
        if (Date.now() - last < OWN_WRITE_MUTE_MS) return;   /* صدى كتابتنا إحنا */
        notifyChanged();
      });
    });
    /* نبضة المزامنة (الخدام مبيقروش الجداول، فبيعرفوا بالتغيير من هنا) + الإشعارات الشخصية */
    ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: 'kt_pulse' }, () => {
      pullCache = null;
      if (Date.now() - (ownWriteAt.kt_pulse || 0) < OWN_WRITE_MUTE_MS) return;
      notifyChanged();
    });
    ch = ch.on('postgres_changes', { event: '*', schema: 'public', table: 'kt_notifications' }, () => {
      try { root.dispatchEvent(new CustomEvent('kt:notif')); } catch (_) { /* تجاهل */ }
    });
    ch.subscribe();
    rtChannel = ch;
  }

  root.KTDB = {
    DB_NAME, DB_VERSION, STORES, STORE_NAMES, KTDBError,
    SERVANT_STRIP_FIELDS, SERVANT_SETTINGS_KEYS, stripForRole, snapshotSave, snapshotLoad, snapshotInfo, invalidateWarm, warmFresh, lastPullAt: () => lastPullMs, __setSnapshotStore,
    queueGet: qGet, queueSet: qSet, queueDel: qDel, __setQueueStore,
    open, close, transaction, reqP, destroy, estimate, countsAll,
    getAll, get, count, put, del, clear, getAllByIndex, bulkPut, getMeta, setMeta, getMetaAnywhere, startWarmPull,
    /* 0035: الصورة بتيجي عند الطلب — طلب واحد لمخدوم واحد، وبترجع فاضية لو الخادم رفض أو
       الصورة مش موجودة، وساعتها المعاينة ما بتفتحش والكارت بيفضل زي ما هو. */
    hasPhoto: id => photoIds.has(String(id)),
    fetchPhoto: async id => {
      try {
        const res = await rpc('kt_student_photo', { p_id: String(id) });
        return (res && res.ok && typeof res.photo === 'string') ? res.photo : '';
      } catch (_) { return ''; }
    },
    /* تنفيذ دفعة عمليات جاهزة (بنستخدمها لعزل عملية مرفوضة عن الطابور) */
    applyOps: (buffer) => flush(buffer),
    setNetTimeout, OFFLINE_NET_TIMEOUT,
    takeApplyReports,
    isOpen: () => !!client,
    onVersionChange: fn => { versionChangeHandler = fn; },

    /* واجهات إضافية للنسخة السحابية (تستخدمها cloud-auth.js) */
    cloud: true,
    configProblem,
    ensureClient,
    session: async () => {
      const c = await ensureClient();
      try { const r = await c.auth.getSession(); return (r && r.data && r.data.session) || null; }
      catch (_) { return null; }
    },
    signIn: async (email, password) => {
      const c = await ensureClient();
      const r = await c.auth.signInWithPassword({ email: String(email || '').trim(), password: String(password || '') });
      if (r.error) throw wrap(r.error, 'تعذر تسجيل الدخول.', 'auth');
      return r.data.session;
    },
    signOut: async () => { const c = await ensureClient(); try { await c.auth.signOut(); } catch (_) { /* تجاهل */ } },
    /* استعادة كلمة السر: Supabase بيبعت اللينك على الإيميل، والرد واحد سواء الإيميل
       مسجّل أو لأ — عشان الشاشة ما تقولش لحد مين عنده حساب. */
    resetPassword: async (email) => {
      const c = await ensureClient();
      try {
        const { error } = await c.auth.resetPasswordForEmail(String(email || '').trim(), { redirectTo: location.origin + '/' });
        return { ok: !error, error: error && error.message };
      } catch (e) { return { ok: false, error: String((e && e.message) || e) }; }
    },
    onAuthState: (fn) => ensureClient().then(c => c.auth.onAuthStateChange((ev, sess) => { try { fn(ev, sess); } catch (_) { /* تجاهل */ } })),
    startRealtime,
    notifyChanged,

    /* ---- الأدوار والإشعارات (باتش 1.1.0) ---- */
    setRole: r => { myRole = r || null; pullCache = null; },
    getRole: () => myRole,
    rpc,
    /* بيرجع ملف الحساب {role, servantId, name, email} أو null لو الحساب مش متربط. 'legacy' لو باتش SQL لسه ما اتشغّلش */
    me: async () => {
      try { return await rpc('kt_me'); }
      catch (e) {
        const m = String((e && e.cause && (e.cause.message || e.cause.code)) || (e && e.message) || '');
        if (/kt_me|PGRST202|schema cache|could not find the function/i.test(m)) return 'legacy';
        throw e;
      }
    },
    notifList: async (limit) => {
      const c = await open();
      const r = await c.from('kt_notifications').select('id,kind,title,body,meeting_id,round_id,created_at,read_at').order('created_at', { ascending: false }).limit(limit || 30);
      if (r.error) throw wrap(r.error, 'تعذرت قراءة الإشعارات.', 'server');
      return r.data || [];
    },
    pushKey: async () => {
      const c = await open();
      let r; try { r = await c.functions.invoke('kt-push', { body: { action: 'pubkey' } }); } catch (e) { throw wrap(e, 'مشكلة في الاتصال بدالة التنبيهات.', 'network'); }
      if (r.error || !r.data || !r.data.publicKey) throw wrap(r.error || {}, 'دالة التنبيهات (kt-push) مش شغالة. اتأكد إنها اتنشرت في Supabase.', 'server');
      return r.data.publicKey;
    },
    /* حساب الاختبار مالوش تنبيهات ولا رموز مخدومين (السيرفر بيرفض كمان) */
    pushSave: async (endpoint, p256dh, auth) => { if (myRole === 'test_admin') return; return rpc('kt_push_save', { p_endpoint: endpoint, p_p256dh: p256dh, p_auth: auth, p_ua: (navigator.userAgent || '').slice(0, 280) }); },
    pushRemove: async (endpoint) => rpc('kt_push_remove', { p_endpoint: endpoint }),
    notifRead: async (ids) => rpc('kt_notif_read', { p_ids: ids && ids.length ? ids : null }),
    /* تسجيل رموز المخدومين لأمين الخدمة بس — نفس شرط السيرفر. حارس هنا كمان عشان
       أي نداء من دور تاني يترفض قبل ما يروح للشبكة، مش بعدها. بيرمي مش بيرجّع صفر:
       صفر رقم عمليات مسجّلة، وميناديش يقرا الرفض كإنه نجاح بعدّاد. */
    /* test_admin: واجهته واجهة أمين كاملة (isAdmin/guardExport)، والسيرفر بيستبعد صفوف الاختبار
       أصلًا — فنداء التسجيل مالوش لازم هناك، ورميه كان بيطلّع toast فشل في كل طبعة على staging.
       باقي الأدوار بترمي بدل ما ترجّع صفر، عشان المتصل ما يقراش الرفض على إنه نجاح. */
    registerTokens: async (items) => {
      if (myRole === 'test_admin') return 0;
      if (myRole !== 'admin') throw new Error('تسجيل رموز المخدومين لأمين الخدمة بس');
      return rpc('kt_register_tokens', { p_items: items });
    },
    examResults: async (examId) => rpc('kt_exam_results', { p_exam_id: examId }),
    examAnswers: async (attemptId) => rpc('kt_exam_answers', { p_attempt_id: attemptId }),
    examReset: async (attemptId) => rpc('kt_exam_reset', { p_attempt_id: attemptId }),
    adminList: async () => rpc('kt_admin_list'),
    adminLink: async (email, servantId) => rpc('kt_admin_link', { p_email: email, p_servant_id: servantId }),
    adminUnlink: async (userId) => rpc('kt_admin_unlink', { p_user_id: userId }),
    /* إنشاء/تعطيل حساب خادم: الدالة kt-admin-users على السيرفر هي اللي بتكلم Auth Admin API.
       المفتاح الإداري جوه بيئة الدالة بس — المتصفح بيبعت توكن المستخدم وخلاص. */
    adminDisableAccount: async (userId) => adminFn({ action: 'disable', userId }),
    adminEnableAccount: async (userId) => adminFn({ action: 'enable', userId }),
    adminInviteAccount: async (email, servantId) => adminFn({ action: 'invite', email, servantId }),
    adminResendInvite: async (userId) => adminFn({ action: 'resend', userId }),
    adminRemoveAccount: async (userId) => adminFn({ action: 'remove', userId }),
    adminCreateAdmin: async (email) => adminFn({ action: 'create-admin', email })
  };
})(typeof window !== 'undefined' ? window : globalThis);
