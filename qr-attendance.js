/* خدمة ثانوي — حضور بالـ QR + كارنيه المخدوم (v2)
   - كل مخدوم له رمز سري طويل (examToken، 128 بت عشوائية) بيتولّد في التطبيق ويتحفظ في سجله.
     الـ QR المطبوع على الكارنيه = لينك صفحة المخدوم «student.html#t=<الرمز>»: نفس الكارنيه يسجّل الحضور
     (الخادم يمسحه من التطبيق) ويفتح للمخدوم صفحته هو بس (نتيجته وامتحاناته) من غير تسجيل دخول.
   - الصيغة القديمة «KT1:<id>» لسه مقبولة في الماسح، وتُستخدم كاحتياطي لو الرمز لسه ما اتولّدش.
   - كارنيهات PDF (QR مرسوم كمستطيلات متجهة) + ماسح بالكاميرا يعمل بدون إنترنت (BarcodeDetector ثم jsQR كبديل لـ iOS)
   - المسح يسجّل «حاضر» بنفس مسار الحفظ المعتمد في attendance.js (بوابة الاجتماع + سجل التدقيق + trySave)
   - ملف المخدوم: حضور + افتقاد + عيد ميلاد + أرقام. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const D = () => root.KTData.state;
  /* الصورة وتعديل البيانات لأمين الخدمة بس — نفس شرط السيرفر، عشان الواجهة ما تعرضش حاجة هتُرفض */
  const canAdmin = () => !!(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin());
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const PREFIX = 'KT1:';
  const TOKEN_RE = /^[A-Za-z0-9_\-]{16,80}$/;
  const reduced = () => root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  /* النص السفلي في ضهر الكارنيه: تغييره يكون هنا فقط */
  const GRADES = ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'];

  /* ---------- الكود ---------- */
  /* الكارنيه بيطبع لينك صفحة المخدوم بالرمز السري؛ لو الرمز لسه ما اتولّدش يرجع صيغة الرقم القديمة (حضور فقط) */
  function payload(s) {
    /* مصدر واحد في cards-render.js: نفس الدالة اللي السيرفر بيطبع بيها */
    return root.KTCardsRender.payloadFor(s, location.href);
  }
  /* يرجع {id} أو {token} أو null */
  function parse(text) {
    /* نفس دالة الماسح المشتركة، عشان السيرفر والعميل ما يختلفوش تاني */
    return root.KTCardsRender.parseScan(text);
  }

  /* ---------- الرمز السري لكل مخدوم ---------- */
  function genToken() {
    const u = new Uint8Array(16); crypto.getRandomValues(u);
    let bin = ''; u.forEach(b => { bin += String.fromCharCode(b); });
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  /* يولّد الرموز الناقصة ويحفظها — بيتندب من فعل الطبع (previewCards) بس، لقايمة اللي
     بيتطبعوا. أمين الخدمة بس هو اللي يقدر يكتب المخدومين على السيرفر. */
  async function ensureTokens(list, opts) {
    opts = opts || {};
    if (root.KTRole && root.KTRole.get && !(root.KTRole.isAdmin && root.KTRole.isAdmin())) return false;
    const st = D(); const targets = (list || (st.students || [])).filter(x => x && x.active !== false);
    const missing = targets.filter(x => !TOKEN_RE.test(String(x.examToken || '')));
    if (!missing.length) return true;
    if (!root.isSecureContext || !crypto.getRandomValues) { if (!opts.quiet && root.toast) toast('المتصفح ده مش بيدعم توليد الرموز الآمنة'); return false; }
    missing.forEach(x => { x.examToken = genToken(); });
    const ok = await trySave();
    if (!ok) { missing.forEach(x => { delete x.examToken; }); return false; }
    registerTokens(missing).catch(() => {});
    if (!opts.quiet && root.toast) toast('اتولّدت رموز الكارنيهات لـ ' + missing.length + ' مخدوم');
    return true;
  }
  /* تسجيل الرموز على السيرفر (جدول البحث بتاع صفحة المخدوم). idempotent: يتكرر بأمان. */
  /* التسجيل بيحصل على فعل الطبع نفسه، لقايمة الأسماء اللي بتتطبع، وكل اللي مالهوش صف
     رمز على السيرفر بيتسجّل — مش اللي اتولّد دلوقتي بس. السيرفر إدخال بس، فإعادة الطبع
     ما بتكتبش فوق رمز شغّال ولا بتفكّ تعطيله، ومفيش حالة معلّقة في الذاكرة بتضيع بالـreload.
     تحذير: previewCards بتنادي registerTokens جوه try/catch بتسكت عن الخطأ، فالكارنيه ممكن
     يطبع ورمزه مسجّلش على السيرفر — الطبعة مش ضمان إن التسجيل نجح. */
  async function registerTokens(list) {
    const items = (list || []).filter(x => x && TOKEN_RE.test(String(x.examToken || ''))).map(x => ({ id: x.id, t: x.examToken }));
    if (!items.length) return true;
    if (!root.KTDB || typeof root.KTDB.registerTokens !== 'function') return false;
    try {
      await root.KTDB.registerTokens(items);
      return true;
    }
    catch (e) {
      /* النص القديم كان بيوعد بحاجتين مش صحيحين بعد ما اتشال باتش الفتح: تحديث الصفحة، والتكرار
         التلقائي. التسجيل بيحصل على فعل الطبع، فاللي بيرجّعه فعلًا هو إعادة طباعة الكارنيه. */
      if (root.toast) toast('الرموز محفوظة على الجهاز، بس تسجيلها على السيرفر فشل (غالبًا الاتصال أو الجلسة). أول ما الاتصال يرجع اطبع الكارنيه تاني — الطبعة هي اللي بتسجّل الرموز. ولو فضلت المشكلة، سجّل دخولك تاني.');
      return false;
    }
  }
  /* مفيش توليد رموز على فتح التطبيق. كان فيه مستمع kt:ready بيولّد رمزًا لأي مخدوم رمزه
     مش بالشكل المتوقع ويحفظه، من غير ما حد يدوس حاجة — يعني مخدوم رمزه قديم أو مستورد
     كان رمزه بيتغيّر لوحده والكارنيه المطبوع بتاعه يبطل. التوليد بقى على فعل الطبع بس
     (previewCards تحت)، والناقص بيتولّد لحظة الطبع قبل ما الـPDF يترسم. */
  /* يضمن أن لكل مخدوم id (المخدومون المستوردون/القدامى عندهم id أصلًا؛ هذه شبكة أمان فقط) */
  function ensureIds() {
    let n = 0; (D().students || []).forEach(s => { if (!s.id) { s.id = (typeof uid === 'function' ? uid('S') : 'S-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)); n++; } });
    return n;
  }
  function matrix(text) {
    const q = root.qrcode(0, 'M'); q.addData(text, 'Byte'); q.make();
    const n = q.getModuleCount(); const rows = [];
    for (let r = 0; r < n; r++) { const row = []; for (let c = 0; c < n; c++) row.push(q.isDark(r, c)); rows.push(row); }
    return rows;
  }
  function svgQr(text, color) {
    const m = matrix(text), n = m.length; let d = '';
    m.forEach((row, r) => { let c = 0; while (c < n) { if (row[c]) { let e = c; while (e < n && row[e]) e++; d += `M${c} ${r}h${e - c}v1h-${e - c}z`; c = e; } else c++; } });
    return `<svg class="qr-svg" viewBox="-2 -2 ${n + 4} ${n + 4}" shape-rendering="crispEdges" aria-hidden="true"><rect x="-2" y="-2" width="${n + 4}" height="${n + 4}" fill="#fff"/><path d="${d}" fill="${color || '#0B1B3A'}"/></svg>`;
  }

  /* ---------- كارنيهات PDF ---------- */
  /* الرسم نفسه في cards-render.js: نفس الكود بيرسم هنا وفي الدالة السحابية،
     فمقاس الكارنيه وعلامات القص وترتيب الضهر مصدرهم واحد. */
  let __cardsApi = null;
  function cardsApi() {
    if (!__cardsApi) {
      __cardsApi = root.KTCardsRender.make({
        k: root.PlanPDF.kit, C: root.PlanPDF.COLORS,
        PW: root.PlanPDF.PAGE_W, PH: root.PlanPDF.PAGE_H,
        matrix, payload, PlanPDF: root.PlanPDF,
      });
    }
    return __cardsApi;
  }
  function cardsSheet(students, opts) { return cardsApi().cardsSheet(students, opts); }
  function cardsPdf(students, opts) {
    const r = cardsApi().bytes(students, opts);
    return { layout: r.layout, bytes: r.bytes, name: r.name, blob: new Blob([r.bytes], { type: 'application/pdf' }) };
  }

  /* ---------- تسجيل الحضور من المسح ---------- */
  let queue = Promise.resolve();
  function activeMeeting() { const id = root.KTAttendance && KTAttendance.currentMeetingId(); return id ? D().meetings.find(m => m.id === id) : null; }
  function meetingCounts(m) {
    if (!m) return { present: 0, total: 0 };
    const st = D(); const present = st.attendance.filter(a => a.meetingId === m.id && a.status === 'present').length;
    const total = st.students.filter(s => s.active !== false && (!m.grade || s.grade === m.grade)).length;
    return { present, total };
  }
  /* بصمة الكارنيه: SHA-256 للرمز اللي اتقرأ من الكارت. الرمز نفسه ما بيتخزنش على الجهاز ولا
     بيتبعت للسيرفر — البصمة هي اللي بتتحط مع عملية الحضور (0016)، والسيرفر بيقارنها برمز
     المخدوم المخزَّن. ده اللي بيخلّي كارنيه مخدوم ما يبقاش مفتاح دخول على جهاز خادم. */
  async function hashToken(tok) {
    try {
      const buf = await root.crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(tok)));
      return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
    } catch (_) { return ''; }
  }

  /* النتيجة: {kind:'ok'|'queued'|'pending'|'refused'|'dup'|'unknown'|'inactive'|'blocked'|'nomeeting'|'invalid', student?, reason?, from?} */
  function process(text) {
    const next = queue.then(() => doScan(text)); queue = next.catch(() => {}); return next;
  }
  async function doScan(text) {
    const p = parse(text);
    if (!p) return { kind: 'invalid' };
    const st = D();
    const s = p.id ? st.students.find(x => x.id === p.id) : st.students.find(x => x.examToken && x.examToken === p.token);
    /* من 2.7.7 الكارنيه بيشيل id المخدوم مع الرمز؛ الكروت المطبوعة قبل كده شايلة الرمز لوحده،
       والخادم ما بياخدش examToken أصلًا فمش قادر يحدد صاحبها من الجهاز. */
    const th = p.token ? await hashToken(p.token) : '';
    /* رمز مقروء وبصمته ما اتحسبتش: مفيش دليل، فما بنسجلش حضورًا بلا إثبات ونقول إنه مسحة */
    if (p.token && !th) return { kind: 'noProof' };
    /* وضع مخصص (مثلًا تكوين فرق المسابقة): نفس الماسح ونفس الكارنيه، والمعالجة من الجهة اللي فتحته */
    if (S.custom) { if (!s) return { kind: 'unknown' }; if (s.active === false) return { kind: 'inactive', student: s }; try { return await S.custom.handler(s); } catch (e) { return { kind: 'saveFail', student: s }; } }
    const m = activeMeeting();
    if (!m) return { kind: 'nomeeting', student: s || null };
    const gate = KTMeeting.attendanceGate(m);
    if (!gate.editable) return { kind: 'blocked', student: s || null, reason: gate.reason };
    /* كارنيه قديم: مفيش صاحب معروف على الجهاز، فالسيرفر هو اللي يحدده من البصمة */
    if (!s) {
      if (!th) return { kind: 'unknown' };
      return serverResolve(m, th);
    }
    const sid = s.id;
    if (s.active === false) return { kind: 'inactive', student: s };
    const ex = st.attendance.find(a => a.meetingId === m.id && a.studentId === sid);
    if (ex && ex.status === 'present') return { kind: 'dup', student: s };
    const from = ex ? ex.status : null;
    const markedAt = new Date().toISOString();
    const prev = ex ? JSON.parse(JSON.stringify(ex)) : null;
    const auditLen = (st.auditLog || []).length;
    const aid = ex ? ex.id : uid('A');
    /* الكتابة في مكان واحد (KTMeeting.recordAttendance): الصف وقت المسح، وما بنكتبوش فوق صف محفوظ */
    KTMeeting.recordAttendance(st, { id: aid, meetingId: m.id, studentId: sid, status: 'present', at: markedAt });
    KTMeeting.syncLifecycle(m, st);
    KTMeeting.logAttendanceChange(m, st, [{ studentId: sid, from, to: 'present' }]);
    /* الدليل بيتحفظ مع العملية قبل أي إرسال، وبيتشال أول ما تخرج من الطابور.
       لو الدليل نفسه ما اتخزنش على الجهاز، المسحة ما تتسجلش: عملية من غير إثبات بتبقى
       تسجيل حضور يدوي على السيرفر، وده مش اللي حصل. */
    const data = root.KTData || {};
    if (th && typeof data.noteScanHash === 'function' && data.noteScanHash(aid, th) === false) {
      if (prev) { const i = st.attendance.findIndex(a => a && a.id === prev.id); if (i >= 0) st.attendance[i] = prev; }
      else { const i = st.attendance.findIndex(a => a && a.id === aid); if (i >= 0) st.attendance.splice(i, 1); }
      if (st.auditLog) st.auditLog.length = Math.min(st.auditLog.length, auditLen);
      try { refreshAll(); } catch (e) { /* العرض فقط */ }
      return { kind: 'noProof' };
    }
    /* المسح ما يستناش الشبكة — ولا خمس ثواني ولا ميلي ثانية.
       كل مسحة كانت بتستنى إرسال الدفعة، وعلى جهاز في قاعة مفيش فيها شبكة ده ٥ ثواني لكل طالب:
       فصل من عشرين طالب بيقف عند الباب دقيقة ونص. العلامة بتتكتب في الطابور على الجهاز (ده
       اللي بيحفظها)، والحكم النهائي بيوصل على الشاشة بعد كده: مقبول، مستني على الجهاز،
       أو مرفوض بكلام السيرفر. تلات حالات، مش اتنين. */
    const seq = (S.seq = (S.seq || 0) + 1);
    const startedAt = Date.now();
    /* العلامة بتتكتب على الجهاز الأول (queueNow بترجع بعد ما الكتابة تتأكد)، والبعد بعدها
       في الخلفية. «اتسجل على الجهاز» مش وعد — لو الكتابة ما تمتش، المسحة بتقول saveFail. */
    let q = null;
    try { q = (typeof data.queueNow === 'function') ? await data.queueNow() : null; } catch (e) { q = null; }
    if (!q || q.notStored) { try { refreshAll(); } catch (e) { } return { kind: 'saveFail', student: s, from }; }
    const saveP = Promise.resolve(trySave()).catch(() => null);
    settleScan(saveP, { aid, s, from, prev, auditLen, startedAt, data, st, seq });
    try { refreshAll(); } catch (e) { /* العرض فقط */ }
    return { kind: 'checking', student: s, from };
  }

  /* الحكم النهائي للمسحة بيوصل بعد ما الشاشة تكون اتحركت، فبيرسم نفسه عليها لما يوصل:
     رفض السيرفر بكلامه، أو مستني على الجهاز، أو اتسجل. ولو مسحة أحدث بقت على الشاشة،
     الحكم القديم ما بيكتبش فوقها. */
  function settleScan(saveP, ctx) {
    const { aid, s, from, prev, auditLen, startedAt, data, st, seq } = ctx;
    saveP.then(ok => {
      if (S.seq !== seq) return;
      const rej = (typeof data.rejectionFor === 'function') ? data.rejectionFor(aid, startedAt) : null;
      if (rej) {
        if (prev) { const i = st.attendance.findIndex(a => a && a.id === prev.id); if (i >= 0) st.attendance[i] = prev; }
        else { const i = st.attendance.findIndex(a => a && a.id === aid); if (i >= 0) st.attendance.splice(i, 1); }
        if (st.auditLog) st.auditLog.length = Math.min(st.auditLog.length, auditLen);
        if (typeof data.dropScanHash === 'function') data.dropScanHash(aid);
        try { refreshAll(); } catch (e) { }
        const out = { kind: 'refused', student: s, reason: (rej && rej.reason) || '' };
        try { showResult(out); feedback('err'); } catch (e) { }
        return;
      }
      const stillQueued = (typeof data.pendingHas === 'function') ? data.pendingHas('attendance', aid) : false;
      const pend = (typeof data.pendingInfo === 'function') ? data.pendingInfo() : null;
      let out;
      if (!pend || pend.notStored) out = { kind: 'saveFail', student: s, from };
      else if (stillQueued) out = { kind: 'queued', student: s, from, pending: pend.count || 0 };
      else out = { kind: 'ok', student: s, from };
      try { showResult(out); feedback(out.kind === 'ok' ? 'ok' : 'dup'); } catch (e) { }
      try {
        if (out.kind === 'ok' || out.kind === 'queued') {
          S.recent = S.recent.filter(r => r.id !== s.id);
          S.recent.unshift({ id: s.id, name: s.name });
          S.recent = S.recent.slice(0, 6); renderRecent();
        }
        updateCounter();
      } catch (e) { }
    }).catch(() => { });
  }

  /* مسحة على كارنيه قديم: العملية بتتحط في الطابور بالبصمة وبلا studentId، والشاشة تقول
     «مستني تأكيد السيرفر» لحد ما يرد. لو ردّ وقبل، بنقرأ الحضور اللي اتكتب عشان نعرف
     مين صاحب الكارنيه ونعرض اسمه؛ ولو رفض، سبب السيرفر بيظهر زي ما هو. */
  async function serverResolve(m, th) {
    const data = root.KTData || {};
    if (typeof data.queueScan !== 'function') return { kind: 'unknown' };
    if (typeof data.scanSeen === 'function' && data.scanSeen(m.id, th)) return { kind: 'dup' };
    const id = uid('A');
    const rec = { id, meetingId: m.id, status: 'present', markedAt: new Date().toISOString() };
    if (typeof data.noteScanHash === 'function' && data.noteScanHash(id, th) === false) return { kind: 'noProof' };
    const startedAt = Date.now();
    const r = await data.queueScan({ n: 'attendance', k: 'put', id, rec });
    /* تلات حالات مختلفة، وكل واحدة ليها كلمة على الشاشة:
       مرفوض (السيرفر قال لأ، والبصمة بتتشال)، مستني (نت/جلسة/تعارض: العملية في الطابور بدليلها)،
       ومقبول (السيرفر كتب). الخلط بينهم هو اللي كان بيخلي فشل الشبكة يبان رفضًا. */
    const rej = (typeof data.rejectionFor === 'function') ? data.rejectionFor(id, startedAt) : null;
    if (rej) {
      if (typeof data.dropScanHash === 'function') data.dropScanHash(id);
      return { kind: 'refused', reason: rej.reason || '' };
    }
    if (r && r.notStored) return { kind: 'saveFail' };
    if (r && (r.ok === false || r.pending)) return { kind: 'pending', pending: (r && r.pending) || 0 };
    let stu = null;
    try {
      await data.reload();
      const row = (D().attendance || []).find(a => a && a.id === id);
      stu = row ? (D().students || []).find(x => x.id === row.studentId) || null : null;
      refreshAll();
    } catch (_) { /* الاسم مش أساس القبول: السيرفر كتب، والشاشة تقول كده */ }
    return stu ? { kind: 'ok', student: stu, from: null } : { kind: 'ok', noName: true };
  }

  /* ---------- صوت واهتزاز ---------- */
  let actx = null;
  function tone(freqs, dur, vol) {
    try {
      actx = actx || new (root.AudioContext || root.webkitAudioContext)(); if (actx.state === 'suspended') actx.resume();
      let t = actx.currentTime;
      freqs.forEach(f => { const o = actx.createOscillator(), g = actx.createGain(); o.type = 'sine'; o.frequency.value = f; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol || 0.25, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + dur + 0.02); t += dur * 0.85; });
    } catch (e) { /* بدون صوت */ }
  }
  const buzz = p => { try { if (navigator.vibrate) navigator.vibrate(p); } catch (e) { /* */ } };
  /* التغذية الحسية (صوت + اهتزاز) بتحصل لما الحضور يتسجّل فعلًا. المسحة المتكررة لنفس الكارت
     بتفضل ظاهرة على الشاشة وفي قايمة الأسماء (بعلامة مكرر)، لكن من غير اهتزاز ولا صوت:
     اللي ماسك الموبايل ما يحسّش إنه بيتسجّل تاني، والعدّاد ما بيتحركش. */
  function feedback(kind) {
    if (kind === 'dup' || kind === 'tdup') return;
    if (kind === 'ok') { tone([880, 1320], 0.14); buzz(60); }
    else { tone([260, 200], 0.18, 0.22); buzz([120, 60, 120]); }
  }

  /* ---------- شاشة المسح ---------- */
  const S = { el: null, stream: null, raf: 0, detector: null, canvas: null, ctx: null, last: { text: '', at: 0 }, recent: [], hideT: 0, open: false, camOk: false, noCam: false };
  const ICON_CHECK = '<svg class="qs-check" viewBox="0 0 52 52" aria-hidden="true"><circle class="qs-ring" cx="26" cy="26" r="23" fill="none"/><path class="qs-tick" d="M15 27l8 8 15-17" fill="none"/></svg>';
  const ICON_DUP = '<svg class="qs-check" viewBox="0 0 52 52" aria-hidden="true"><circle class="qs-ring" cx="26" cy="26" r="23" fill="none"/><path class="qs-tick" d="M26 14v15M26 36v1" fill="none"/></svg>';
  const ICON_X = '<svg class="qs-check" viewBox="0 0 52 52" aria-hidden="true"><circle class="qs-ring" cx="26" cy="26" r="23" fill="none"/><path class="qs-tick" d="M18 18l16 16M34 18L18 34" fill="none"/></svg>';

  function build() {
    if (S.el) return S.el;
    const el = document.createElement('div'); el.id = 'qrScanner'; el.className = 'qs'; el.hidden = true; el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'مسح كود الحضور');
    el.innerHTML = `
      <video class="qs-video" playsinline muted autoplay></video>
      <div class="qs-shade"></div>
      <div class="qs-top">
        <button type="button" class="qs-btn" id="qsClose" aria-label="إغلاق"><svg class="ico" aria-hidden="true"><use href="#i-x"/></svg></button>
        <div class="qs-meet" style="display:none" hidden><span class="qs-meet-k">الاجتماع</span><select id="qsMeeting" aria-label="الاجتماع"></select></div>
        <button type="button" class="qs-btn" id="qsTorch" aria-label="الفلاش" hidden><svg class="ico" aria-hidden="true"><use href="#i-bolt"/></svg></button>
      </div>
      <div class="qs-counter" id="qsCounter" aria-live="polite"></div>
      <button type="button" class="qs-finish" id="qsFinish" aria-label="إنهاء المسح وتسجيل الغياب"><svg class="ico" aria-hidden="true" viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><b>إنهاء المسح</b><small id="qsFinishSub"></small></button>
      <div class="qs-frame" aria-hidden="true"><i></i><i></i><i></i><i></i><b class="qs-line"></b></div>
      <div class="qs-hint" id="qsHint">وجّه الكاميرا ناحية كود الكارنيه</div>
      <div class="qs-msg" id="qsMsg" hidden></div>
      <div class="qs-bottom">
        <div class="qs-result" id="qsResult" hidden></div>
        <div class="qs-recent" id="qsRecent"></div>
        <button type="button" class="qs-manual" id="qsManual">تسجيل يدوي بالاسم</button>
      </div>`;
    document.body.appendChild(el); S.el = el;
    $('qsClose').addEventListener('click', close);
    $('qsManual').addEventListener('click', () => { if (S.custom) { const f = S.custom.onManual; close(); if (f) f(); return; } close(); if (typeof go === 'function') go('attendance'); });
    $('qsTorch').addEventListener('click', toggleTorch);
    $('qsFinish').addEventListener('click', () => { if (S.custom) { const f = S.custom.onFinish; close(); if (f) f(); return; } finishScan(); });
    $('qsMeeting').addEventListener('change', e => { const src = $('meetingSelect'); if (src) { src.value = e.target.value; src.dispatchEvent(new Event('change', { bubbles: true })); } else KTAttendance.setMeeting(e.target.value); updateCounter(); });
    el.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
    document.addEventListener('visibilitychange', () => { if (document.hidden && S.open) stopCamera(); else if (!document.hidden && S.open && !S.noCam) startCamera(); });
    return el;
  }
  function fillMeetings() {
    const sel = $('qsMeeting'), src = $('meetingSelect'); if (!sel) return;
    sel.innerHTML = src ? src.innerHTML : ''; sel.value = KTAttendance.currentMeetingId() || (src && src.value) || '';
  }
  function updateCounter() {
    const el = $('qsCounter'); if (!el) return;
    if (S.custom) { el.innerHTML = S.custom.counter(); el.classList.remove('blocked'); const fb0 = $('qsFinish'); if (fb0) { fb0.disabled = false; fb0.querySelector('b').textContent = S.custom.finishLabel || 'تم'; $('qsFinishSub').textContent = ''; } return; }
    const fb1 = $('qsFinish'); if (fb1) fb1.querySelector('b').textContent = 'إنهاء المسح';
    const m = activeMeeting(); const c = meetingCounts(m);
    if (!m) { el.innerHTML = '<span>اختر اجتماعًا للبدء</span>'; return; }
    const g = KTMeeting.attendanceGate(m);
    el.innerHTML = `<b>${c.present}</b><span>حاضر من ${c.total}</span>` + (g.editable ? '' : `<em>التسجيل غير متاح</em>`);
    el.classList.toggle('blocked', !g.editable);
    const fb = $('qsFinish'); if (fb) { const p = finishPlan(m); fb.disabled = !g.editable; $('qsFinishSub').textContent = g.editable ? p.absent.length + ' غياب' : ''; }
  }
  function setMsg(html, kind) { const m = $('qsMsg'); if (!html) { m.hidden = true; return; } m.hidden = false; m.className = 'qs-msg ' + (kind || ''); m.innerHTML = html; }

  /* ---------- إنهاء المسح: الممسوحون حاضرون والباقي غائب تلقائيًا (بعد تأكيد) ----------
     لا نغيّر من سُجِّل حاضرًا أو معتذرًا من قبل: المعتذر يبقى معتذرًا، والغائب المسجَّل يبقى غائبًا.
     الغياب الجديد لطلبة نطاق الخادم في الاجتماع ده بس (KTRole.canSee، مكافئ kt__scope على
     السيرفر — I29): في اجتماع مقسّم بالفصول، كتابة غياب طلبة فصول تانية بتترفض الدفعة كلها
     على السيرفر فمبيتسجلش أي غياب. الحاضر والمعتذر والغائب المسجَّل بره النطاق (زائر اتمسح
     بالـ QR مثلًا) يفضلوا في قوائم العرض والعدّ زي ما هم ومبيتمسّوش، واللي ملوش سجل بره
     النطاق مبيتسجلوش غياب هنا — غيابه مسؤولية خادم فصله أو أمين الخدمة.
     لو KTRole مش محمّل أو الهوية لسه مش معروفة، النطاق مش معروف فمبنبعتش غياب لحد
     (fail-closed) بدل ما نبعت دفعة السيرفر هيرفضها كلها. */
  const inFinishScope = (m, s) => !!(root.KTRole && typeof root.KTRole.canSee === 'function' && root.KTRole.canSee(m, s));
  const hasFinishScope = m => !!(root.KTRole && typeof root.KTRole.scopeGrades === 'function' && root.KTRole.scopeGrades(m).length);
  function finishPlan(m) {
    const out = { present: [], excused: [], absentAlready: [], absent: [], unrecordedOutOfScope: [] };
    if (!m) return out;
    const st = D(); const rec = KTMeeting.recordsOf(m, st);
    KTMeeting.expectedStudents(m, st).forEach(s => {
      const v = rec.get(s.id);
      if (v === 'present') out.present.push(s); else if (v === 'excused') out.excused.push(s); else if (v === 'absent') out.absentAlready.push(s);
      else if (inFinishScope(m, s)) out.absent.push(s); else out.unrecordedOutOfScope.push(s);
    });
    return out;
  }
  async function finishScan(opts) {
    opts = opts || {}; const m = activeMeeting();
    if (!m) { if (root.toast) root.toast('اختر اجتماعًا أولًا'); return { ok: false, reason: 'nomeeting' }; }
    const gate = KTMeeting.attendanceGate(m);
    if (!gate.editable) { if (root.toast) root.toast(gate.reason || 'التسجيل غير متاح لهذا الاجتماع'); return { ok: false, reason: 'blocked' }; }
    if (root.KTAttendance && KTAttendance.hasPending && KTAttendance.hasPending() && KTAttendance.currentMeetingId() === m.id) {
      if (root.askDialog) await askDialog({ title: 'احفظ الحضور أولًا', message: 'في تغييرات في كشف الحضور لسه ما اتحفظتش. احفظها الأول وبعدين أنهِ المسح.', okText: 'حسنًا', hideCancel: true });
      return { ok: false, reason: 'pending' };
    }
    const plan = finishPlan(m);
    if (!plan.absent.length && !hasFinishScope(m)) {
      /* نطاق فاضي: مش «الكل متسجل»، الخادم أصلًا ملوش طلبة يسجّلهم في الاجتماع ده */
      if (root.toast) root.toast('مش متوزّع على فصل في الاجتماع ده، فمفيش مخدومين تسجّلهم فيه. التوزيعة بيحددها أمين الخدمة.');
      return { ok: false, reason: 'noscope', absent: 0, present: plan.present.length };
    }
    if (!plan.absent.length && !opts.skipConfirm) {
      if (root.toast) root.toast(plan.unrecordedOutOfScope.length ? 'مفيش غياب يتسجل في نطاقك' : 'كل المخدومين متسجلين، مفيش غياب يتسجل');
      return { ok: true, absent: 0, present: plan.present.length };
    }
    if (!opts.skipConfirm && root.askDialog) {
      const names = plan.absent.slice(0, 8).map(s => s.name); if (plan.absent.length > 8) names.push('و ' + (plan.absent.length - 8) + ' آخرين');
      const ok = await askDialog({
        title: plan.present.length ? 'إنهاء المسح وتسجيل الغياب' : 'لم تمسح أي مخدوم',
        message: `${plan.present.length} حاضر. هيتسجل غياب ${plan.absent.length} مخدوم لم يُمسحوا:` + (plan.excused.length ? ` (${plan.excused.length} معتذر هيفضلوا معتذرين)` : ''),
        items: names, okText: 'تسجيل الغياب', cancelText: 'رجوع للمسح', danger: !plan.present.length
      });
      if (!ok) return { ok: false, reason: 'cancel' };
    }
    const st = D(); const changes = [];
    plan.absent.forEach(s => {
      const ex = st.attendance.find(a => a.meetingId === m.id && a.studentId === s.id);
      const from = ex ? ex.status : null;
      const markedAt = new Date().toISOString();
      KTMeeting.recordAttendance(st, { id: uid('A'), meetingId: m.id, studentId: s.id, status: 'absent', at: markedAt });
      changes.push({ studentId: s.id, from, to: 'absent' });
    });
    KTMeeting.syncLifecycle(m, st);
    KTMeeting.logAttendanceChange(m, st, changes);
    const saved = await trySave();
    if (!saved) { if (root.toast) root.toast('تعذر حفظ الغياب، حاول تاني'); return { ok: false, reason: 'saveFail' }; }
    try { refreshAll(); } catch (e) { /* العرض فقط */ }
    close();
    if (root.toast) root.toast(`تم: ${plan.present.length} حاضر و ${plan.absent.length} غائب`);
    return { ok: true, present: plan.present.length, absent: plan.absent.length, excused: plan.excused.length };
  }

  async function open(opts) {
    opts = opts || {}; ensureIds(); build(); S.custom = opts.custom || null; S.recent = []; S.last = { text: '', at: 0 };
    S.el.setAttribute('aria-label', S.custom ? (S.custom.title || 'مسح كود') : 'مسح كود الحضور'); $('qsManual').textContent = S.custom ? (S.custom.manualLabel || 'إضافة يدوي بالاسم') : 'تسجيل يدوي بالاسم';
    if (!opts.keepMeeting && root.KTAttendance && !KTAttendance.currentMeetingId()) { /* يترك الاختيار الافتراضي */ }
    S.open = true; S.el.hidden = false; document.body.classList.add('qs-open'); fillMeetings(); updateCounter(); renderRecent();
    $('qsResult').hidden = true; setMsg('');
    S.noCam = !!opts.noCamera;
    if (S.noCam) { $('qsHint').textContent = 'وضع المعاينة: بدون كاميرا'; return; }
    await startCamera();
  }
  function close() {
    S.open = false; S.custom = null; stopCamera(); if (S.el) S.el.hidden = true; document.body.classList.remove('qs-open'); clearTimeout(S.hideT);
  }
  function camError(e) {
    const n = e && e.name;
    if (!root.isSecureContext) return ['الكاميرا تعمل فقط على رابط آمن (https). افتح التطبيق من الرابط الآمن.', 'insecure'];
    if (n === 'NotAllowedError' || n === 'SecurityError' || n === 'PermissionDeniedError') return ['الكاميرا مقفولة. فعّلها من إعدادات المتصفح للموقع ثم اضغط «إعادة المحاولة».', 'denied'];
    if (n === 'NotFoundError' || n === 'OverconstrainedError' || n === 'DevicesNotFoundError') return ['لا توجد كاميرا متاحة على هذا الجهاز.', 'nocam'];
    if (n === 'NotReadableError' || n === 'TrackStartError') return ['الكاميرا مستخدمة في تطبيق آخر. أغلقه ثم أعد المحاولة.', 'busy'];
    return ['تعذر تشغيل الكاميرا. يمكنك التسجيل اليدوي بالاسم.', 'err'];
  }
  async function startCamera() {
    stopCamera(); setMsg('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !root.isSecureContext) { const [t, k] = camError({ name: 'SecurityError' }); retryMsg(t, k); return; }
    $('qsHint').textContent = 'جارٍ تشغيل الكاميرا…';
    try {
      let stream;
      try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }); }
      catch (e) { if (e && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false }); else throw e; }
      if (!S.open) { stream.getTracks().forEach(t => t.stop()); return; }
      S.stream = stream; const v = S.el.querySelector('video'); v.srcObject = stream; v.setAttribute('playsinline', ''); v.muted = true;
      try { await v.play(); } catch (e) { /* يبدأ تلقائيًا */ }
      S.camOk = true; $('qsHint').textContent = 'وجّه الكاميرا ناحية كود الكارنيه';
      const tr = stream.getVideoTracks()[0]; const caps = tr && tr.getCapabilities ? tr.getCapabilities() : {}; $('qsTorch').hidden = !caps.torch;
      if ('BarcodeDetector' in root) { try { S.detector = new BarcodeDetector({ formats: ['qr_code'] }); } catch (e) { S.detector = null; } }
      S.canvas = S.canvas || document.createElement('canvas'); S.ctx = S.canvas.getContext('2d', { willReadFrequently: true });
      loop();
    } catch (e) { const [t, k] = camError(e); retryMsg(t, k); }
  }
  function retryMsg(t, k) {
    $('qsHint').textContent = ''; setMsg(`<p>${esc(t)}</p><div class="qs-msg-acts">${k === 'insecure' || k === 'nocam' ? '' : '<button type="button" class="qs-act" id="qsRetry">إعادة المحاولة</button>'}<button type="button" class="qs-act ghost" id="qsMsgManual">تسجيل يدوي</button></div>`, 'err');
    const r = $('qsRetry'); if (r) r.addEventListener('click', startCamera);
    $('qsMsgManual').addEventListener('click', () => { if (S.custom) { const f = S.custom.onManual; close(); if (f) f(); return; } close(); if (typeof go === 'function') go('attendance'); });
  }
  function stopCamera() {
    cancelAnimationFrame(S.raf); S.raf = 0; S.camOk = false;
    if (S.stream) { S.stream.getTracks().forEach(t => t.stop()); S.stream = null; }
    const v = S.el && S.el.querySelector('video'); if (v) v.srcObject = null;
  }
  let torchOn = false;
  async function toggleTorch() {
    const tr = S.stream && S.stream.getVideoTracks()[0]; if (!tr) return; torchOn = !torchOn;
    try { await tr.applyConstraints({ advanced: [{ torch: torchOn }] }); $('qsTorch').classList.toggle('on', torchOn); } catch (e) { torchOn = false; }
  }
  let lastTick = 0, busy = false;
  function loop() {
    S.raf = requestAnimationFrame(async t => {
      if (!S.stream) return;
      if (t - lastTick > 110 && !busy) {
        lastTick = t; busy = true;
        try { const text = await readFrame(); if (text) onCode(text); } catch (e) { /* إطار فاشل */ }
        busy = false;
      }
      if (S.stream) loop();
    });
  }
  async function readFrame() {
    const v = S.el.querySelector('video'); if (!v || v.readyState < 2 || !v.videoWidth) return '';
    if (S.detector) { try { const r = await S.detector.detect(v); if (r && r.length) return r[0].rawValue || ''; return ''; } catch (e) { S.detector = null; } }
    const scale = Math.min(1, 720 / v.videoWidth), w = Math.round(v.videoWidth * scale), h = Math.round(v.videoHeight * scale);
    S.canvas.width = w; S.canvas.height = h; S.ctx.drawImage(v, 0, 0, w, h);
    const img = S.ctx.getImageData(0, 0, w, h); const r = root.jsQR && root.jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' });
    return r ? r.data : '';
  }
  function onCode(text) {
    const now = Date.now();
    if (text === S.last.text && now - S.last.at < 3500) { S.last.at = now; return; }   /* نفس الكود ما زال أمام الكاميرا */
    S.last = { text, at: now };
    handleScan(text);
  }
  async function handleScan(text) {
    /* الكارنيه بيتقرأ قبل أي كتابة: الشاشة بتقول «بنتحقق» لحد ما السيرفر يرد */
    if (parse(text)) showPending();
    const res = await process(text);
    /* 'checking': الحكم لسه ما وصلش — الشاشة سايبة «بنتحقق»، والحكم بيرسم نفسه لما يوصل */
    if (res.kind !== 'checking') showResult(res);
    if (res.kind !== 'checking') feedback(res.kind === 'ok' || res.kind === 'queued' || res.kind === 'pending' || res.kind === 'tok' ? 'ok' : res.kind === 'dup' || res.kind === 'tdup' ? 'dup' : 'err');
    if (res.student && (res.kind === 'ok' || res.kind === 'queued' || res.kind === 'dup' || res.kind === 'tok' || res.kind === 'tdup')) {
      S.recent = S.recent.filter(r => r.id !== res.student.id); S.recent.unshift({ id: res.student.id, name: res.student.name, dup: res.kind === 'dup' || res.kind === 'tdup' }); S.recent = S.recent.slice(0, 6); renderRecent();
    }
    updateCounter(); return res;
  }
  /* الحالة اللي بين القراءة وتأكيد السيرفر: مفيش «تم» قبل ما السيرفر يقولها */
  function showPending() {
    const box = $('qsResult'); if (!box) return; clearTimeout(S.hideT);
    box.className = 'qs-result dup'; box.hidden = false;
    box.innerHTML = `<div class="qs-status">${ICON_DUP}<div><b>بنتحقق من الكارنيه…</b><small>مفيش حضور بيتسجل قبل ما السيرفر يأكد الكارنيه</small></div></div>`;
    void box.offsetWidth; box.classList.add('in');
  }
  function initial(s) { return esc((String(s.name || '').trim().split(/\s+/)[0] || '؟').slice(0, 1)); }
  function showResult(res) {
    const box = $('qsResult'); clearTimeout(S.hideT);
    const s = res.student; let cls = 'ok', icon = ICON_CHECK, title = '', sub = '', who = '';
    if (s) who = `<div class="qs-av ${s.gender === 'ولد' ? 'boy' : s.gender === 'بنت' ? 'girl' : ''}">${s.photo ? `<img alt="" src="${esc(s.photo)}">` : initial(s)}</div><div class="qs-who"><strong>${esc(s.name)}</strong><span>${esc([s.grade, s.education && s.education !== 'عام' ? 'تعليم ' + s.education : ''].filter(Boolean).join(' · '))}</span></div>`;
    switch (res.kind) {
      case 'queued': title = 'اتسجل على الجهاز'; sub = 'هيوصل السيرفر أول ما النت يرجع — الحضور مش متسجل عليه غير لما يأكد'; break;
      case 'pending': cls = 'dup'; icon = ICON_DUP; title = 'مستني تأكيد السيرفر'; sub = 'الكارنيه اتقرأ — الحضور مش متسجل غير لما السيرفر يأكده'; break;
      case 'refused': cls = 'err'; icon = ICON_X; title = 'السيرفر رفض المسحة'; sub = res.reason || 'الحضور مش متسجل'; break;
      case 'noProof': cls = 'err'; icon = ICON_X; title = 'تعذر التحقق من الكارنيه'; sub = 'المتصفح مش قادر يحسب بصمة الكارنيه، والحضور مش هيتسجل من غيرها. جرّب تسجيل يدوي.'; break;
      case 'ok': title = 'تم تسجيل الحضور'; sub = res.noName ? 'السيرفر أكد الكارنيه — اسم المخدوم هيظهر بعد التحديث' : res.from === 'absent' ? 'كان مسجلًا غائبًا وتم تصحيحه إلى حاضر' : res.from === 'excused' ? 'كان مسجلًا بعذر وتم تصحيحه إلى حاضر' : ''; break;
      case 'dup': cls = 'dup'; icon = ICON_DUP; title = 'مسجّل بالفعل'; sub = 'تم تسجيل حضوره في هذا الاجتماع قبل كده'; break;
      case 'tok': title = 'اتضاف للفريق'; sub = res.team || ''; break;
      case 'tdup': cls = 'dup'; icon = ICON_DUP; title = 'موجود في الفريق بالفعل'; sub = res.team || ''; break;
      case 'tfull': cls = 'err'; icon = ICON_X; title = 'الفريق وصل للحد الأقصى'; sub = (res.team || '') + (res.max ? ' (' + res.max + ' أعضاء)' : ''); break;
      case 'tother': cls = 'err'; icon = ICON_X; title = 'موجود في فريق تاني'; sub = 'الفريق: ' + (res.other || ''); break;
      case 'blocked': cls = 'err'; icon = ICON_X; title = 'التسجيل غير متاح'; sub = res.reason || ''; break;
      case 'nomeeting': cls = 'err'; icon = ICON_X; title = 'اختر اجتماعًا أولًا'; sub = 'اختر الاجتماع من أعلى الشاشة'; break;
      case 'inactive': cls = 'err'; icon = ICON_X; title = 'المخدوم غير نشط'; sub = 'فعّل المخدوم من ملفه أولًا'; break;
      case 'unknown': cls = 'err'; icon = ICON_X; title = 'كود غير معروف'; sub = 'هذا الكود غير موجود في قاعدة بيانات الخدمة'; break;
      case 'saveFail': cls = 'err'; icon = ICON_X; title = 'تعذر الحفظ'; sub = 'لم يُسجَّل الحضور. حاول مرة أخرى'; break;
      default: cls = 'err'; icon = ICON_X; title = 'ده مش كارنيه خدمة ثانوي'; sub = 'امسح كود الكارنيه الخاص بالخدمة';
    }
    box.className = 'qs-result ' + cls; box.hidden = false;
    box.innerHTML = `<div class="qs-status">${icon}<div><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</div></div>${who ? `<div class="qs-student">${who}</div>` : ''}${res.kind === 'tother' && S.custom && S.custom.move ? '<button type="button" class="qs-act" id="qsMove">انقله لهذا الفريق</button>' : ''}${s ? '<button type="button" class="qs-act ghost" id="qsOpenProfile">فتح ملف المخدوم</button>' : ''}`;
    void box.offsetWidth; box.classList.add('in');
    const mv = $('qsMove'); if (mv) mv.addEventListener('click', async () => { mv.disabled = true; const r2 = await S.custom.move(s); showResult(r2); feedback(r2.kind === 'tok' ? 'ok' : 'err'); if (r2.kind === 'tok') { S.recent = S.recent.filter(r => r.id !== s.id); S.recent.unshift({ id: s.id, name: s.name, dup: false }); renderRecent(); } updateCounter(); });
    const b = $('qsOpenProfile'); if (b) b.addEventListener('click', () => { if (S.custom) return; close(); openProfile(s.id); });
    if (S.noHide) return;
    S.hideT = setTimeout(() => { box.classList.remove('in'); box.classList.add('out'); setTimeout(() => { box.hidden = true; box.classList.remove('out'); }, 300); }, res.kind === 'ok' ? 4200 : 6000);
  }
  function renderRecent() {
    const el = $('qsRecent'); if (!el) return;
    el.innerHTML = S.recent.map(r => `<span class="qs-chip ${r.dup ? 'dup' : ''}">${esc(KTText.name(r).split(/\s+/).slice(0, 2).join(' '))}</span>`).join('');
  }

  /* ---------- ملف المخدوم ---------- */
  function ageText(b) { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(b || ''); if (!m) return ''; const t = new Date(); let a = t.getFullYear() - +m[1]; if (t.getMonth() + 1 < +m[2] || (t.getMonth() + 1 === +m[2] && t.getDate() < +m[3])) a--; return a >= 0 && a < 80 ? a + ' سنة' : ''; }
  function dateAr(s) { const P = root.PlanPDF; return P && s ? P.dateLongAr(s) : ''; }
  const STAT = { present: ['حاضر', 'ok'], absent: ['غائب', 'bad'], excused: ['بعذر', 'warn'], unrecorded: ['لم يُسجَّل', 'mute'] };
  function profileDialog() {
    let d = $('qrProfileDialog'); if (d) return d;
    d = document.createElement('dialog'); d.id = 'qrProfileDialog'; d.className = 'modal qp-modal';
    d.innerHTML = '<div id="qpBody"></div>'; document.body.appendChild(d);
    d.addEventListener('click', e => { if (e.target === d) d.close(); });
    return d;
  }
  /* ----- v3.14: نقط المسابقات والشارات، كل الأرقام، الصورة ----- */
  const fmtN = n => { const v = Math.round(Number(n) * 10) / 10; return Number.isInteger(v) ? String(v) : v.toFixed(1); };
  function contestSection(st, s) {
    try {
      if (!root.KTContest) return '';
      const cs = root.KTContest.list(st).filter(c => c && c.id); if (!cs.length) return '';
      const items = cs.map(c => { root.KTContest.normalize && root.KTContest.normalize(c); if (root.KTContest.isTeams && root.KTContest.isTeams(c) && !root.KTContest.teamOf(c, s.id)) return ''; const res = root.KTContest.compute(c, st); const r = res.rows.find(x => x.student.id === s.id); if (!r) return ''; const aw = root.KTContestCert ? root.KTContestCert.awards(c, res).filter(a => a.holders.some(h => h.id === s.id)) : [];
        const badges = aw.map(a => `<span class="qp-badge" title="${esc(a.title)}">${root.KTContestCert.badgeSvg(a, 34)}<em>${esc(a.title)}</em></span>`).join('');
        return `<div class="qp-ct"><div class="qp-ct-h"><strong>${esc(c.name)}</strong><span class="qp-rank r${r.rank <= 3 && r.total > 0 ? r.rank : 0}">${r.total > 0 ? 'المركز ' + r.rank : 'بدون نقط'}</span></div><div class="qp-ct-n"><b>${fmtN(r.total)}</b> نقطة<small> · حضور ${fmtN(r.att)}${r.bonus ? ' · التزام ' + fmtN(r.bonus) : ''}${r.exam ? ' · اختبارات ' + fmtN(r.exam) : ''}</small></div>${badges ? `<div class="qp-badges">${badges}</div>` : ''}</div>`; }).filter(Boolean);
      return items.length ? `<section class="qp-sec"><h3>المسابقات والشارات</h3>${items.join('')}</section>` : '';
    } catch (e) { return ''; }
  }
  function phonesSection(s) {
    const rows = []; const C = root.KTContacts;
    if (s.whatsappNumber) rows.push(['واتساب المخدوم', s.whatsappNumber]);
    if (s.contactNumber && !s.sameWhatsappContact) rows.push(['رقم التواصل', s.contactNumber]);
    (s.additionalPhones || []).forEach(p => { if (!p || !p.number) return; let lab = 'رقم إضافي'; try { lab = (C.isSelfPhone(p) ? 'رقم المخدوم' : C.ownerLabel(p)) + ((!C.isSelfPhone(p) && C.relationFor(p.ownerType, p.relationship)) ? ' (' + C.relationFor(p.ownerType, p.relationship) + ')' : ''); } catch (e) { } rows.push([lab, p.number]); });
    if (!rows.length) return '';
    return `<section class="qp-sec"><h3>التواصل وأرقام الأهل</h3>${rows.map(p => `<div class="qp-o"><span>${esc(p[0])}</span><b dir="ltr">${esc(p[1])}</b><a class="qp-call" href="tel:${esc(String(p[1]).replace(/[^\d+]/g, ''))}" aria-label="اتصال">اتصال</a></div>`).join('')}</section>`;
  }
  function lastContact(st, id) { return root.KTFollowup ? KTFollowup.lastLine(st, id) : 'لسه ماتواصلناش معاه من التطبيق.'; }
  function resizePhoto(file) { return new Promise((res, rej) => { const img = new Image(), u = URL.createObjectURL(file); img.onload = async () => { try { const r = root.KTFace ? (root.KTFace.cropSquareCapped ? await root.KTFace.cropSquareCapped(img, 320, 0.82) : await root.KTFace.cropSquare(img, 320, 0.82)) : null; if (r) { URL.revokeObjectURL(u); resizePhoto.lastFace = r.face; return res(r.dataUrl); } } catch (e) {} const S = 320, side = Math.min(img.width, img.height), cv = document.createElement('canvas'); cv.width = cv.height = S; cv.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, S, S); URL.revokeObjectURL(u); resizePhoto.lastFace = false; res(root.KTFace && root.KTFace.capCanvas ? root.KTFace.capCanvas(cv).dataUrl : cv.toDataURL('image/jpeg', 0.82)); }; img.onerror = () => { URL.revokeObjectURL(u); rej(new Error('الصورة مش مقروءة')); }; img.src = u; }); }
  function openProfile(id) {
    const st = D(), s = st.students.find(x => x.id === id); if (!s) return;
    const dlg = profileDialog();
    const reg = KTMeeting.regularity(st, { mode: 'last', n: 8, studentId: id }); const row = reg.allRows.find(r => r.student.id === id);
    const hist = row ? row.history.slice().reverse() : [];
    const cat = row ? ({ perfect: ['مواظب جدًا', 'ok'], regular: ['منتظم', 'ok'], follow: ['يحتاج متابعة', 'warn'], irregular: ['غير منتظم', 'bad'] }[row.category] || null) : null;
    const outs = (st.outreach || []).filter(o => o.studentId === id).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || ''))).slice(0, 5);
    const OL = (root.KTOutreach && KTOutreach.STATUS_LABELS) || {};
    const bd = s.birthDate; const bdOk = /^\d{4}-\d{2}-\d{2}$/.test(bd || '');
    let next = null; if (bdOk && root.KTBirthday && KTBirthday.nextOccurrence) { try { const p = KTBirthday.usable(s); next = p ? KTBirthday.nextOccurrence(p) : null; } catch (e) { next = null; } }
    const streak = row ? (function () { let b = 0, c = 0; (row.history || []).forEach(h => { if (h.status === 'present') { c++; b = Math.max(b, c); } else if (h.status !== 'excused') c = 0; }); return b; })() : 0;
    const pctTxt = row && row.pct != null ? Math.round(row.pct) + '%' : '—';
    /* رابط ٢ بالعكس: آخر جولة اشتغل عليها المخدوم ده، ومنها نرجع للجولة نفسها */
    const lastItem = (st.roundItems || []).filter(x => x.studentId === id).sort((a, b) => String(b.at || '').localeCompare(String(a.at || '')))[0];
    const lastRound = lastItem ? (st.rounds || []).find(r => r.id === lastItem.roundId) : null;
    $('qpBody').innerHTML = `
      <div class="qp-head"><button type="button" class="close-btn" id="qpClose" aria-label="إغلاق"><svg class="ico" aria-hidden="true"><use href="#i-x"/></svg></button>
        <div class="qp-av ${s.gender === 'ولد' ? 'boy' : s.gender === 'بنت' ? 'girl' : ''}">${s.photo ? `<img alt="" src="${esc(s.photo)}">` : initial(s)}${canAdmin() ? `<button type="button" class="qp-cam admin-only" id="qpPhoto" aria-label="تغيير الصورة"><svg class="ico" aria-hidden="true" focusable="false"><use href="#i-plus"/></svg></button><input type="file" id="qpPhotoIn" accept="image/*" hidden>` : ''}${s.photo && canAdmin() ? `<button type="button" class="qp-cam qp-del" id="qpPhotoDel" aria-label="حذف الصورة"><svg class="ico" aria-hidden="true" focusable="false"><use href="#i-x"/></svg></button>` : ''}</div>
        <div class="qp-id"><h2>${esc(s.name)}</h2><div class="qp-chips"><span class="chip">${esc(s.grade || '')}</span>${s.education ? `<span class="chip">تعليم ${esc(s.education)}</span>` : ''}${s.active === false ? '<span class="chip orange">غير نشط</span>' : ''}${cat ? `<span class="qp-cat ${cat[1]}">${cat[0]}</span>` : ''}</div></div>
        <div class="qp-qr" title="كود الكارنيه">${svgQr(payload(s))}</div></div>
      <div class="qp-stats"><div><b>${pctTxt}</b><span>نسبة الحضور</span></div><div><b>${row ? row.present : 0}</b><span>حاضر</span></div><div><b>${row ? row.absent : 0}</b><span>غائب</span></div><div><b>${row ? row.excused : 0}</b><span>بعذر</span></div></div>
      <div class="qp-sub">${hist.length ? `أطول حضور متتالي في آخر ${hist.length} اجتماعات: <b>${streak}</b> · ` : ''}${esc(lastContact(st, id))}</div>
      ${lastRound ? `<div class="qp-sub qp-last-round">آخر جولة: <button type="button" class="fu-go" id="qpRound">${esc(lastRound.name)}</button></div>` : ''}
      ${contestSection(st, s)}
      <section class="qp-sec"><h3>آخر الاجتماعات</h3>${hist.length ? `<div class="qp-hist">${hist.map(h => { const t = STAT[h.status] || STAT.unrecorded; return `<div class="qp-h ${t[1]}" title="${esc(h.name)}"><i></i><span>${esc((h.date || '').slice(5).replace('-', '/'))}</span><em>${t[0]}</em></div>`; }).join('')}</div>` : '<p class="muted small">لا توجد اجتماعات مُنهاة محسوبة بعد.</p>'}</section>
      <section class="qp-sec"><h3>عيد الميلاد</h3>${bdOk ? `<p>${esc(dateAr(bd))}${ageText(bd) ? ' · ' + ageText(bd) : ''}</p>${next ? `<p class="muted small">${next.daysUntil === 0 ? 'عيد ميلاده النهاردة' : 'بعد ' + next.daysUntil + ' يوم'}</p>` : ''}` : '<p class="muted small">تاريخ الميلاد غير مسجّل.</p>'}</section>
      <section class="qp-sec"><div class="fu-h3row"><h3>الافتقاد والتواصل</h3><button type="button" class="fu-go" id="qpFollow">تواصل وسجّل</button></div>${root.KTFollowup ? KTFollowup.timelineHtml(st, id, 8) : ''}</section>
      ${phonesSection(s)}
      <div class="qp-acts"><button type="button" class="secondary-btn admin-only" id="qpCard">كارنيه PDF</button><button type="button" class="secondary-btn admin-only" id="qpEdit">تعديل البيانات</button></div>`;
    if (!dlg.open) dlg.showModal();
    $('qpClose').addEventListener('click', () => dlg.close());
    /* صورة المخدوم لأمين الخدمة بس: السيرفر بيرفضها من الخادم (kt__protect_student_fields)
       وkt_pull بيشيلها من بياناته أصلًا، فالزر ما ينفعش يتعرض له ويوعد بحاجة هتُرفض.
       الزر ما بيترسمش للخادم، والحارس ده لو العنصر اتزرع في DOM بأي طريق. */
    const photoBtn = $('qpPhoto');
    if (photoBtn) photoBtn.addEventListener('click', () => $('qpPhotoIn').click());
    const delBtn = $('qpPhotoDel');
    if (delBtn) delBtn.addEventListener('click', async () => {
      /* I53: حذف صورة المخدوم لأمين الخدمة بس — الزر أصلًا ما بيترسمش للخادم،
         والحارس ده لو العنصر اتزرع في DOM بأي طريق. السيرفر كمان بيحمي photo
         في kt__protect_student_fields فحفظ الخادم ما يقدرش يمسحها. */
      if (!(root.KTRole && root.KTRole.isAdmin())) { if (typeof toast === 'function') toast('حذف الصورة لأمين الخدمة بس'); return; }
      try {
        const yes = typeof askDialog === 'function' ? await askDialog({ title: 'حذف الصورة', message: 'حذف صورة «' + s.name + '»؟ هيرجع الحرف الأول مكانها في كل الصفحات.', okText: 'حذف الصورة', cancelText: 'إلغاء', danger: true }) : true;
        if (!yes) return;
        const prev = s.photo; delete s.photo;
        if (typeof trySave === 'function' && !(await trySave())) { s.photo = prev; return; }
        if (typeof refreshAll === 'function') { try { refreshAll(); } catch (e2) {} }
        try { const V = root.KTDrive; if (V && V.configured()) { const x = V.cfg(); x.pending = true; if (V.put) V.put(x); setTimeout(() => V.auto('photo'), 4000); } } catch (e3) {}
        if (typeof toast === 'function') toast('اتحذفت الصورة');
        openProfile(id);
      } catch (er) { if (typeof toast === 'function') toast(er.message || 'تعذر حذف الصورة'); }
    });
    const photoIn = $('qpPhotoIn');
    if (photoIn) photoIn.addEventListener('change', async e => { const f = e.target.files && e.target.files[0]; if (!f) return; if (!canAdmin()) { if (typeof toast === 'function') toast('تغيير الصورة لأمين الخدمة بس'); return; } try { const prev = s.photo; s.photo = await resizePhoto(f); if (typeof trySave === 'function' && !(await trySave())) { s.photo = prev; return; } if (typeof refreshAll === 'function') { try { refreshAll(); } catch (e2) {} } if (typeof toast === 'function') toast(resizePhoto.lastFace ? 'اتحفظت الصورة وقرّبت على الوجه' : 'اتحفظت الصورة (مفيش وجه واضح، اتقصت من النص)'); openProfile(id); } catch (er) { if (typeof toast === 'function') toast(er.message || 'تعذر حفظ الصورة'); } });
    $('qpFollow').addEventListener('click', () => { if (root.KTFollowup) KTFollowup.open(id, {}); });
    const roundLink = $('qpRound');
    if (roundLink && lastRound) roundLink.addEventListener('click', () => { dlg.close(); if (root.KTLink) root.KTLink.openRound(lastRound.id); });
    $('qpEdit').addEventListener('click', () => { if (!canAdmin()) { if (typeof toast === 'function') toast('تعديل البيانات لأمين الخدمة بس'); return; } dlg.close(); if (typeof openStudentForm === 'function') openStudentForm(id); });
    $('qpCard').addEventListener('click', () => { dlg.close(); previewCards([s]); });
  }

  /* ---------- نافذة الكارنيهات ---------- */
  /* ورقة معايرة: كارنيه واحد في نص A4، بنفس دالة الرسم — مش صفحة تانية بحسابها */
  function previewTestCard() {
    if (!(root.KTRole && root.KTRole.guardExport())) return; /* I53 */
    return KTMeetingsUI.showPdfPreview('ورقة معايرة الكارنيه', () => {
      const layout = cardsSheet([], { test: true, sample: 'اسم المخدوم' });
      const bytes = root.PlanPDF.toPdfBytes(layout);
      return { layout, bytes, name: 'ورقة-معايرة-كارنيه.pdf', blob: new Blob([bytes], { type: 'application/pdf' }) };
    }, { noPrint: true });
  }
  /* نفس سقف الدالة السحابية (api/cards.js): المعاينة ما توعدش بملف أكبر من اللي بيرجع. */
  const MAX_CARDS = 200;
  function tooManyCards(n) {
    return 'اختارت ' + n + ' مخدوم — الحد الأقصى ' + MAX_CARDS + ' في المرة الواحدة. اطبعهم على دفعتين: اختار ' + MAX_CARDS + ' الأول، وبعدين الباقي.';
  }
  async function previewCards(list, opts) {
    if (!(root.KTRole && root.KTRole.guardExport())) return; /* I53: الكارنيه عليه رمز المخدوم السري */
    if (!list.length) { toast('اختر مخدومًا واحدًا على الأقل'); return; }
    if (list.length > MAX_CARDS) { toast(tooManyCards(list.length)); return; }
    /* نفس رفض السيرفر بالحرف: المعاينة ما توعدش بكارنيه للي من غير اسم */
    const nameless = list.filter(s => !String(s.name || '').trim()).length;
    if (nameless) { toast('في ' + nameless + ' مخدوم من غير اسم، مش هينفع يتعمل لهم كارنيه. اكتب اسمهم الأول أو شيلهم من الاختيار.'); return; }
    try { if (!await ensureTokens(list, { quiet: true })) toast('الرموز مش جاهزة — الكارنيهات هتطبع بالصيغة القديمة (رقم المخدوم). جرّب توليدها من جديد.'); } catch (e) { /* يطبع بالاحتياطي */ }
    /* التسجيل على الطبع لقايمة اللي بيتطبعوا (السيرفر إدخال بس) */
    try { await registerTokens(list); } catch (e) { }
    const t = `كارنيهات QR — ${list.length} مخدوم`;
    /* المعاينة من نفس التخطيط هنا، والملف اللي بيتنزّل بيتولد على السيرفر بنفس الكود
       (api/cards.js). لو السيرفر وقع، بنرجّع الملف المحلي — نفس الكود ونفس المقاس —
       وبنقول للمستخدم بصراحة إنه اتعمل على الجهاز. */
    return KTMeetingsUI.showPdfPreview(t, () => {
      const local = cardsPdf(list, opts);
      const ids = list.map(s => String(s.id));
      const serverRender = async () => {
        let token = '';
        try { const sess = await root.KTDB.session(); token = (sess && sess.access_token) || ''; } catch (_) { token = ''; }
        if (!token) throw new Error('الجلسة انتهت. سجّل دخولك تاني.');
        const res = await fetch('/api/cards', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
          body: JSON.stringify({ ids }),
        });
        if (!res.ok) {
          let msg = 'تعذر تجهيز الكارنيهات.';
          try { const j = await res.json(); if (j && j.error) msg = j.error; } catch (_) { /* تجاهل */ }
          const err = new Error(msg);
          err.deliberate = res.status >= 400 && res.status < 500;   /* رسالة مقصودة: ما نعملهاش احتياطي */
          throw err;
        }
        return { blob: await res.blob(), name: local.name, local: false };
      };
      return {
        layout: local.layout, name: local.name, blob: local.blob,
        serverFetch: async () => {
          try {
            return await serverRender();
          } catch (e) {
            if (e && e.deliberate) throw e;
            toast('السيرفر مش متاح دلوقتي — الكارنيهات بتتجهّز على الجهاز بنفس المقاس.');
            return { blob: local.blob, name: local.name, local: true };
          }
        },
      };
    }, { noPrint: true });
  }
  function cardsDialog() {
    if (!(root.KTRole && root.KTRole.guardExport())) return; /* I53 */
    let d = $('qrCardsDialog');
    if (!d) {
      d = document.createElement('dialog'); d.id = 'qrCardsDialog'; d.className = 'modal qc-modal';
      d.innerHTML = `<div class="modal-head"><div><span class="eyebrow">الحضور بالـ QR</span><h2>كارنيهات المخدومين</h2></div><button type="button" class="close-btn" id="qcClose" aria-label="إغلاق"><svg class="ico" aria-hidden="true"><use href="#i-x"/></svg></button></div>
        <p class="muted small">كل كارنيه عليه كود سري خاص بالمخدوم: نفس الكارنيه يسجّل حضوره ويفتح له صفحته (نتيجته وامتحاناته) من غير دخول. الكود لا يحمل اسمًا ولا أي بيانات. الورقة A4 فيها 10 كارنيهات، وبعد كل صفحة ضهرها. اطبع «وجهين» وقلب من الحافة الطويلة.</p>
        <div class="form-grid"><label>الصف<select id="qcGrade"><option value="">كل الصفوف</option>${GRADES.map(g => `<option>${g}</option>`).join('')}</select></label>
        <label>بحث بالاسم<input id="qcSearch" type="search" placeholder="اكتب حرف من الاسم" autocomplete="off"></label></div>
        <div class="qc-list-head"><label class="checkbox-label"><input type="checkbox" id="qcAll" checked> تحديد الكل (المعروض)</label><span id="qcCount" class="muted small"></span></div>
        <div id="qcList" class="qc-list"></div>
        <div class="modal-actions wrap"><button type="button" class="secondary-btn" id="qcCancel">إغلاق</button><button type="button" class="secondary-btn" id="qcTest">ورقة معايرة (كارنيه واحد)</button><button type="button" class="primary-btn" id="qcGo">معاينة وتصدير PDF</button></div>`;
      document.body.appendChild(d);
      /* الاختيار عايش بره الصفوف المرسومة، ومفتاحه رقم المخدوم: إعادة رسم القائمة
         (تصفية صف، بحث بالاسم) ما تلمسش اللي اتاختار. الأول كان كل صف بيتولد «معلَّم»،
         فأي إعادة رسم كانت بتمسح اختياره. */
      const picked = new Set(D().students.filter(s => s.active !== false).map(s => s.id));
      const visibleList = () => {
        const g = $('qcGrade').value;
        const q = String(($('qcSearch') && $('qcSearch').value) || '').trim().toLowerCase();
        return D().students
          .filter(s => s.active !== false && (!g || s.grade === g) && (!q || String(s.name || '').toLowerCase().includes(q)))
          .sort((a, b) => GRADES.indexOf(a.grade) - GRADES.indexOf(b.grade) || String(a.name).localeCompare(String(b.name), 'ar'));
      };
      const render = () => {
        const list = visibleList();
        $('qcList').innerHTML = list.map(s => `<label class="qc-row"><input type="checkbox" value="${esc(s.id)}" ${picked.has(s.id) ? 'checked' : ''}><span>${esc(s.name)}</span><em>${esc(s.grade || '')}</em></label>`).join('') || '<p class="muted small">لا يوجد مخدومون مطابقين.</p>';
        const allOn = list.length > 0 && list.every(s => picked.has(s.id));
        $('qcAll').checked = allOn;
        count();
      };
      const count = () => {
        const n = picked.size, shown = visibleList().length;
        $('qcCount').textContent = n + ' كارنيه (' + Math.ceil(n / 10) + ' ورقة وجهين)'
          + (shown !== n ? ' — المعروض ' + shown : '')
          + (n > MAX_CARDS ? ' — الحد الأقصى ' + MAX_CARDS + ' في المرة: اطبعهم على دفعتين' : '');
      };
      d._render = render;
      $('qcGrade').addEventListener('change', render);
      if ($('qcSearch')) $('qcSearch').addEventListener('input', render);
      /* «تحديد الكل» بيشتغل على المعروض بس، وما بيسقطش اللي متحدد برّه التصفية */
      $('qcAll').addEventListener('change', e => {
        visibleList().forEach(s => { if (e.target.checked) picked.add(s.id); else picked.delete(s.id); });
        render();
      });
      $('qcList').addEventListener('change', e => {
        const id = e.target && e.target.value; if (!id) return;
        if (e.target.checked) picked.add(id); else picked.delete(id);
        const allOn = visibleList().every(s => picked.has(s.id));
        $('qcAll').checked = allOn;
        count();
      });
      $('qcClose').addEventListener('click', () => d.close()); $('qcCancel').addEventListener('click', () => d.close());
      $('qcTest').addEventListener('click', () => { d.close(); previewTestCard(); });
      $('qcGo').addEventListener('click', () => {
        const ids = new Set(picked);
        const list = D().students.filter(s => ids.has(s.id)).sort((a, b) => GRADES.indexOf(a.grade) - GRADES.indexOf(b.grade) || String(a.name).localeCompare(String(b.name), 'ar'));
        d.close(); previewCards(list);
      });
    }
    ensureIds(); d._render(); if (!d.open) d.showModal();
  }

  function wire() {
    const sb = $('qrScanBtn'); if (sb) sb.addEventListener('click', () => open());
    const cb = $('qrCardsBtn'); if (cb) cb.addEventListener('click', cardsDialog);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();

  root.KTQR = { payload, parse, matrix, svgQr, cardsSheet, cardsPdf, ensureIds, ensureTokens, registerTokens, process, handleScan, openScanner: open, closeScanner: close, finishScan, finishPlan, openProfile, openCards: cardsDialog, previewCards, _state: S };
})(window);

