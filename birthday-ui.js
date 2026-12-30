/* خدمة ثانوي — واجهة أعياد الميلاد (birthday-ui.js) — v2.3
 *
 * 1) تبويب «أعياد الميلاد» داخل التواصل والافتقاد: عدّادات، فترة وفلاتر، تحديد مخدوم/مجموعة، حالة التواصل، معاينة، بدء الإرسال.
 *    الإرسال يعيد استخدام نفس جلسة التواصل الحالية (KTOutreachUI.startSession) بنفس التأكيدات والسجل (مخزن outreach)؛ لا نظام إرسال منفصل.
 * 2) إدارة قوالب الرسائل (نافذة تُفتح من التبويب ومن الإعدادات).
 * 3) بطاقة صغيرة في لوحة التحكم (تظهر فقط عند وجود أعياد ميلاد اليوم أو خلال 7 أيام).
 * 4) إعداد «الخادم المسؤول عن التواصل» (هوية فقط؛ لا رقم هاتف ولا تأثير على حساب واتساب المُرسِل).
 * 5) تقرير أعياد الميلاد داخل التقارير (عرض + PDF + طباعة + CSV).
 * المنطق النقي في birthday-service.js. يعتمد على دوال app.js العامة: esc, toast, trySave, askDialog, openStudentForm, go, download, downloadBlob. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const S = () => root.KTData.state, B = () => root.KTBirthday, O = () => root.KTOutreach, C = () => root.KTContacts;
  const GRADES = ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'], EDUS = ['عام', 'صناعي', 'زراعي', 'تجاري'];
  const optHtml = (v, t, cur) => `<option value="${esc(v)}"${String(cur) === String(v) ? ' selected' : ''}>${esc(t)}</option>`;
  const whoFor = (s, occ) => {
    const who = B().recordedBy(S().outreach, s.id, occ);
    return who ? `<span class="chip navy" title="سجّلها ${esc(who)}">سجّلها ${esc(who)}</span>` : '';
  };
  const chipFor = st => `<span class="chip ${B().CONTACT_CHIP[st]}">${esc(B().CONTACT_LABELS[st])}</span>`;
  const ageText = n => n === 1 ? 'سنة' : (n >= 3 && n <= 10 ? n + ' سنوات' : n + ' سنة');
  const fmtDT = iso => (root.KTReportsPDF ? root.KTReportsPDF.fmtDateTime(iso) : iso);
  const nowTag = () => B().todayLocal();

  /* =====================================================================
     1) تبويب أعياد الميلاد
     ===================================================================== */
  const F = { range: 'upcoming', from: '', to: '', q: '', grade: '', edu: '', contact: '', servantId: null, tplId: '', text: '', inactive: false };
  let selected = new Set(), busy = false, previewKey = '', mounted = false;
  const keyOf = i => i.student.id + '|' + i.occurrence;

  function rangeBounds() {
    const t = nowTag(), mb = B().monthBounds(t);
    switch (F.range) {
      case 'today': return { from: t, to: t };
      case 'upcoming': return { from: t, to: B().addDays(t, 7) };
      case 'month': return mb;
      case 'recent': return { from: B().addDays(t, -7), to: B().addDays(t, -1) };
      default: return { from: F.from || t, to: F.to || t };
    }
  }
  function currentItems() {
    const rb = rangeBounds(), r = B().occurrencesBetween(S().students, rb.from, rb.to, { today: nowTag(), includeInactive: F.inactive });
    if (!r.ok) return { ok: false, error: r.error, items: [] };
    const q = typeof normAr === 'function' ? normAr(F.q) : F.q.toLowerCase(), qd = C().digitsKey(F.q);
    const items = r.items.filter(i => {
      const s = i.student;
      if (F.grade && s.grade !== F.grade) return false;
      if (F.edu && (F.edu === '__none' ? !!s.education : s.education !== F.edu)) return false;
      if (F.contact && B().contactStatus(S().outreach, s.id, i.occurrence) !== F.contact) return false;
      if (q || qd) { const byName = q && normAr(s.name).includes(q), byPh = qd.length > 0 && [s.whatsappNumber, s.contactNumber].some(n => C().digitsKey(n).includes(qd)); if (!byName && !byPh) return false; }
      return true;
    });
    return { ok: true, items, rb };
  }
  const servantList = () => S().servants.filter(v => v.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));

  const tplText = () => F.text;

  function ensureTemplateDefault() {
    if (!F.tplId || !B().getTemplate(S().settings, F.tplId)) { F.tplId = B().defaultTemplateId(S().settings); F.text = B().getTemplate(S().settings, F.tplId).text; }
  }

  const dayDiff = (a, b) => Math.round((Date.UTC(+a.slice(0, 4), +a.slice(5, 7) - 1, +a.slice(8, 10)) - Date.UTC(+b.slice(0, 4), +b.slice(5, 7) - 1, +b.slice(8, 10))) / 86400000);
  const whenChip = (occ, t) => { const d = dayDiff(occ, t); return d === 0 ? '<span class="bd-when t">النهاردة</span>' : d === 1 ? '<span class="bd-when s">بكرة</span>' : d === 2 ? '<span class="bd-when s">بعد يومين</span>' : d > 0 ? `<span class="bd-when s">بعد ${d} يوم</span>` : d === -1 ? '<span class="bd-when p">امبارح</span>' : `<span class="bd-when p">من ${-d} يوم</span>`; };
  function heroHtml(sm, t) {
    const n = sm.today.length, nxt = sm.upcoming[0];
    const colors = ['#E0584C', '#C9973A', '#4EA6D8', '#7BC47F', '#F3D488', '#B58CE0'];
    const conf = Array.from({ length: 22 }, (_, i) => `<i style="--x:${(i * 4.7 + 2) % 98}%;--c:${colors[i % colors.length]};--d:${4 + (i % 5) * .7}s;--dl:${(i % 7) * .55}s;--dx:${(i % 2 ? 1 : -1) * (10 + (i % 4) * 8)}px"></i>`).join('');
    const cake = '<svg viewBox="0 0 80 80" aria-hidden="true"><ellipse cx="40" cy="72" rx="30" ry="5" fill="rgba(0,0,0,.25)"/><rect x="12" y="44" width="56" height="26" rx="6" fill="#F3E6C6"/><path d="M12 52c6 7 10-3 14 4s9-6 14 3 9-7 14 2 10-5 14 2V50a6 6 0 0 0-6-6H18a6 6 0 0 0-6 6z" fill="#C9973A"/><rect x="18" y="32" width="44" height="14" rx="5" fill="#fff"/><path d="M18 40c5 6 8-2 12 3s8-5 12 2 8-5 12 1 6-3 6-3v-5a5 5 0 0 0-5-5H23a5 5 0 0 0-5 5z" fill="#E0584C" opacity=".9"/><rect x="38.5" y="20" width="3" height="13" rx="1.5" fill="#4EA6D8"/><path class="bd-flame" d="M40 8c4 5 5 8 0 12-5-4-4-7 0-12z" fill="#FFB84D"/></svg>';
    let title, sub, names = '';
    if (n) { title = n === 1 ? 'عيد ميلاد سعيد!' : 'أعياد ميلاد سعيدة!'; sub = n === 1 ? 'النهاردة عيد ميلاد خادم من مخدومينا، ابعتله تهنئة.' : `النهاردة ${n} من مخدومينا عيد ميلادهم، ابعتلهم تهنئة.`; names = `<div class="bd-today-names">${sm.today.slice(0, 6).map(i => `<span><em>${esc(String(i.student.name).trim().slice(0, 1))}</em>${esc(String(i.student.name).trim().split(/\s+/).slice(0, 2).join(' '))}</span>`).join('')}${n > 6 ? `<span>+${n - 6}</span>` : ''}</div>`; }
    else if (nxt) { const d = dayDiff(nxt.occurrence, t); title = 'أعياد الميلاد'; sub = `أقرب عيد ميلاد: <b>${esc(nxt.student.name)}</b> ${d === 1 ? 'بكرة' : 'بعد ' + d + ' يوم'}.`; }
    else { title = 'أعياد الميلاد'; sub = 'مفيش أعياد ميلاد خلال الأسبوع الجاي.'; }
    return `<section class="bd-hero ${n ? '' : 'is-quiet'}" aria-label="أعياد الميلاد"><div class="bd-confetti" aria-hidden="true">${conf}</div><span class="bd-balloon b1" aria-hidden="true"></span><span class="bd-balloon b2" aria-hidden="true"></span><span class="bd-balloon b3" aria-hidden="true"></span><span class="bd-eyebrow">صفحة أعياد الميلاد</span><div class="bd-cake">${cake}</div><h2>${title}</h2><p class="bd-sub">${sub}</p>${names}</section>`;
  }
  function render() {
    const host = $('bdRoot'); if (!host) return;
    ensureTemplateDefault();
    const t = nowTag(), sm = B().summary(S().students, t, { includeInactive: F.inactive });
    const cur = currentItems();
    const card = (k, n, l, cls) => `<button type="button" class="bd-stat ${cls || ''} ${F.range === k ? 'on' : ''}" data-range="${k}"><strong>${n}</strong><span>${l}</span></button>`;
    const res = cur.ok ? cur.items : [];
    const visKeys = new Set(res.map(keyOf)); selected.forEach(k => { if (!visKeys.has(k)) selected.delete(k); });
    const groups = []; res.forEach(i => { let g = groups[groups.length - 1]; if (!g || g.date !== i.occurrence) { g = { date: i.occurrence, items: [] }; groups.push(g); } g.items.push(i); });
    const selItems = res.filter(i => selected.has(keyOf(i)));
    const pvItem = selItems.find(i => keyOf(i) === previewKey) || selItems[0] || null; previewKey = pvItem ? keyOf(pvItem) : '';

    host.innerHTML = `
      ${heroHtml(sm, t)}
      <div class="bd-stats" role="group" aria-label="ملخص أعياد الميلاد">
        ${card('today', sm.today.length, 'اليوم', 'hot')}${card('upcoming', sm.upcoming.length + sm.today.length, 'خلال 7 أيام')}${card('month', sm.month.length, 'هذا الشهر')}${card('recent', sm.recent.length, 'فاتت (آخر 7 أيام)')}
      </div>
      ${sm.noDate || sm.needsReview ? `<p class="muted small bd-note">${sm.noDate ? `${sm.noDate} مخدوم بلا تاريخ ميلاد` : ''}${sm.noDate && sm.needsReview ? ' · ' : ''}${sm.needsReview ? `${sm.needsReview} بتاريخ قديم/ناقص يحتاج استكمالًا` : ''} — لا تظهر أعيادهم هنا لأن عيد الميلاد لا يُفترض دون تاريخ كامل.${sm.needsReview ? ' <button type="button" class="mini-btn" id="bdReviewBtn">مراجعة</button>' : ''}</p>` : ''}
      <details class="panel bd-filter"><summary>الفترة والتصفية والبحث <small class="muted">${cur.ok ? `${esc(B().dmy(cur.rb.from))} ← ${esc(B().dmy(cur.rb.to))}` : ''}</small></summary><div class="bd-fbody">
        <div class="bd-grid">
          <label class="stack-label">الفترة<select id="bdRange">${optHtml('today', 'اليوم', F.range)}${optHtml('upcoming', 'القادمة (7 أيام)', F.range)}${optHtml('month', 'الشهر الحالي', F.range)}${optHtml('recent', 'فاتت (آخر 7 أيام)', F.range)}${optHtml('custom', 'فترة مخصصة…', F.range)}</select></label>
          ${F.range === 'custom' ? `<label class="stack-label">من<input id="bdFrom" type="date" value="${esc(F.from || rangeBounds().from)}"></label><label class="stack-label">إلى<input id="bdTo" type="date" value="${esc(F.to || rangeBounds().to)}"></label>` : ''}
          <label class="stack-label">المرحلة / الصف<select id="bdGrade">${optHtml('', 'الكل', F.grade)}${GRADES.map(g => optHtml(g, g, F.grade)).join('')}</select></label>
          <label class="stack-label">الفصل / نوع التعليم<select id="bdEdu">${optHtml('', 'الكل', F.edu)}${EDUS.map(g => optHtml(g, g, F.edu)).join('')}${optHtml('__none', 'غير محدد', F.edu)}</select></label>
          <label class="stack-label">حالة التواصل<select id="bdContact">${optHtml('', 'الكل', F.contact)}${['none', 'opened', 'confirmed'].map(k => optHtml(k, B().CONTACT_LABELS[k], F.contact)).join('')}</select></label>
        </div>
        <label class="search-box"><span class="search-ico" aria-hidden="true"><svg class="ico" aria-hidden="true" focusable="false"><use href="#i-search"/></svg></span><input id="bdSearch" type="search" placeholder="ابحث بالاسم أو رقم الواتساب" autocomplete="off" value="${esc(F.q)}"></label>
        <label class="checkbox-label bd-inactive"><input id="bdInactive" type="checkbox" ${F.inactive ? 'checked' : ''}> إظهار غير النشطين</label>
        ${cur.ok ? '' : `<div class="pi-error" role="alert">${esc(cur.error)}</div>`}
      </div></details>
      <section class="panel">
        <div class="bd-listhead"><h3>أعياد الميلاد</h3><span class="chip gold">${res.length}</span></div>
        <p class="muted small" style="margin:0 0 8px">حدّد مخدومًا أو أكثر ثم جهّز رسائل التهنئة. لكل مخدوم محادثة منفصلة.</p>
        <div class="out-bulk"><button type="button" class="soft-btn" id="bdSelAll">تحديد الكل (المعروض)</button><button type="button" class="soft-btn" id="bdSelNone2">تحديد من لم يُتواصل معهم</button><button type="button" class="soft-btn" id="bdSelClear">إلغاء التحديد</button></div>
        <div class="results-line" aria-live="polite">المعروض: ${res.length} · المحدد: ${selItems.length}</div>
        <div id="bdList" class="bd-list">${groups.length ? groups.map(g => `<div class="bd-day ${g.date === t ? 'is-today' : ''}"><h4><span class="bd-dnum">${+g.date.slice(8, 10)}</span>${esc(B().dayMonthAr(g.date))} — ${esc(B().weekdayAr(g.date))}${g.date === t ? ' <span class="chip">النهاردة</span>' : ''} <small>(${g.items.length})</small></h4>${g.items.map(rowHtml).join('')}</div>`).join('') : '<div class="empty-hint">لا توجد أعياد ميلاد في هذه الفترة وفق التصفية الحالية.</div>'}</div>
      </section>
      <section class="panel">
        <div class="section-heading"><div><h3>الرسالة</h3><p>اختر قالبًا أو عدّل النص؛ <b dir="ltr">{اسم_المخدوم}</b> يُستبدل باسم كل مخدوم.</p></div></div>
        <div class="bd-grid">
          <label class="stack-label">القالب<select id="bdTpl">${B().listTemplates(S().settings).map(x => optHtml(x.id, x.name + (x.id === B().defaultTemplateId(S().settings) ? ' (افتراضي)' : ''), F.tplId)).join('')}</select></label>
        </div>
        <label class="stack-label" for="bdText">نص الرسالة<textarea id="bdText" rows="7" maxlength="3000">${esc(F.text)}</textarea></label>
        <div class="out-tools"><button type="button" class="mini-btn" id="bdManageTpl">إدارة القوالب</button><button type="button" class="mini-btn" id="bdResetText">استعادة نص القالب</button><span class="muted small">${F.text.length} حرف</span></div>
        <h4 class="sub-h">معاينة الرسالة</h4>
        <div class="out-preview-bar"><label class="stack-label" for="bdPreviewSel">معاينة لكل مخدوم<select id="bdPreviewSel" ${selItems.length ? '' : 'disabled'}>${selItems.length ? selItems.map(i => optHtml(keyOf(i), i.student.name, previewKey)).join('') : '<option>لا يوجد مخدوم محدد — معاينة تجريبية</option>'}</select></label></div>
        <div class="wa-stage"><pre id="bdPreview" class="out-preview" dir="auto">${esc(previewText(pvItem))}</pre></div>
        <p class="muted small">المعاينة شكل تقريبي؛ فتح واتساب لا يعني أن الرسالة أُرسلت. الإرسال يتم من حساب واتساب النشط على جهازك، وتؤكد أنت إتمامه يدويًا.</p>
        <div class="out-start"><span class="muted small">المحددون: <b>${selItems.length}</b></span><button type="button" class="primary-btn bd-start" id="bdStart" ${selItems.length && F.text.trim() ? '' : 'disabled'}>تجهيز رسائل التهنئة</button></div>
      </section>
      <details class="panel pi-det" id="bdReviewBox"><summary>مخدومون بتاريخ ميلاد قديم أو ناقص (${needsReviewList().length})</summary>
        <p class="muted small">كان حقل «تاريخ الميلاد» في الإصدارات السابقة نصًا حرًّا (مثل «5/25»). لم يُغيَّر شيء؛ لا يُعدّ عيد الميلاد معروفًا إلا بتاريخ كامل. افتح المخدوم واختر التاريخ الكامل (النص القديم يُحفظ تلقائيًا).</p>
        <div class="bd-review">${needsReviewList().map(s => `<div class="out-row bd-rv"><div class="out-main"><strong>${esc(s.name)}</strong><small>القيمة المسجلة: <bdi>${esc(s.birthDate)}</bdi></small></div><button type="button" class="mini-btn admin-only" data-fixbd="${esc(s.id)}">استكمال التاريخ</button></div>`).join('') || '<div class="empty-hint compact">لا يوجد.</div>'}</div>
      </details>`;
    wire(host);
    if (root.KTOutreachUI && root.KTOutreachUI.hasSession()) { const b = $('bdStart'); if (b) b.disabled = true; }
  }
  const needsReviewList = () => S().students.filter(s => (F.inactive || s.active !== false) && ['legacy', 'invalid'].includes(B().classify(s.birthDate, nowTag()).kind));

  function rowHtml(i) {
    const s = i.student, st = B().contactStatus(S().outreach, s.id, i.occurrence), k = keyOf(i), wa = C().whatsappStatus(s);
    const action = st === 'confirmed' ? '' : st === 'opened' ? `<button type="button" class="mini-btn" data-confirm="${esc(k)}">تأكيد الإرسال</button>` : `<button type="button" class="mini-btn" data-manual="${esc(k)}">تسجيل يدوي</button>`;
    const nm = String(s.name || '').trim(), isT = i.occurrence === nowTag();
    return `<label class="out-row bd-row bd-card ${isT ? 'is-today' : ''} ${s.active === false ? 'inactive' : ''}"><input type="checkbox" data-bk="${esc(k)}" ${selected.has(k) ? 'checked' : ''} aria-label="تحديد ${esc(s.name)}">
      <span class="bd-av" aria-hidden="true">${(window.KTFace && KTFace.photoImg(s)) || esc(nm.slice(0, 1) || '؟')}<span class="bd-age">${esc(String(i.age))}</span></span>
      <div class="bd-main">${(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin()) ? `<button type="button" class="bd-open" data-bdprofile="${esc(s.id)}"><strong>${esc(s.name)}</strong></button>` : `<strong>${esc(s.name)}</strong>`}${whenChip(i.occurrence, nowTag())}<small>وُلد <bdi>${esc(B().dmy(i.birthDate))}</bdi> · سيُتم ${esc(ageText(i.age))}${s.active === false ? ' · غير نشط' : ''}</small><small>${esc([s.grade, s.education ? 'تعليم ' + s.education : ''].filter(Boolean).join(' · '))}</small></div>
      <div class="bd-foot out-wa">${s.whatsappNumber ? `<span dir="ltr" class="out-num">${esc(s.whatsappNumber)}</span>` : ''}${wa.status !== 'valid' ? `<span class="chip orange">${esc(wa.label)}</span>` : ''}${chipFor(st)}${(st === 'confirmed' ? whoFor(s, i.occurrence) : '')}<div class="out-act">${action}</div></div></label>`;
  }
  function previewText(item) {
    const tpl = tplText(); if (!tpl.trim()) return 'اكتب نص الرسالة لتظهر المعاينة هنا.';
    const st = item ? item.student : { name: 'مينا', grade: 'أولى ثانوي', education: 'عام' };
    return (item ? '' : '(معاينة تجريبية باسم «مينا»)\n\n') + B().renderFor(tpl, st).text;
  }

  /* ---------- تسجيل المتابعة يدويًا / تأكيد ما فُتح ---------- */
  function splitKey(k) { const i = k.indexOf('|'); return { sid: k.slice(0, i), occ: k.slice(i + 1) }; }
  function itemByKey(k) { const { sid, occ } = splitKey(k); const s = S().students.find(x => x.id === sid); if (!s) return null; const bd = B().usable(s, nowTag()); return bd ? { student: s, occurrence: occ, birthDate: bd.iso, age: Number(occ.slice(0, 4)) - bd.y } : null; }
  /* مين بيسجّل: الحساب اللي داخل دلوقتي، مش اختيار من قائمة. الخادم من صف حسابه
     (kt_me) والاسم من سجل الخدام — فالسجل بيقول الحقيقة ومحدش ينسب عمل حد لنفسه. */
  function servantInfo() {
    const me = (root.KTRole && root.KTRole.get && root.KTRole.get()) || null;
    return B().servantInfoOf(me, S().servants || []);
  }
  /* حساب من غير خادم مربوط ما يسجّلش متابعة: بدل ما نخزّن اسم فاضي */
  function needServant() {
    const info = servantInfo();
    if (!info.servantId) { toast('حسابك مش مربوط بخادم، فمش هينفع نسجّل باسمك. كلّم مدير النظام يربطه.'); return null; }
    return info;
  }
  function tplInfo() {
    const t = B().getTemplate(S().settings, F.tplId), same = t && t.text.trim() === F.text.trim();
    return { templateId: t ? t.id : '', templateName: t ? (t.name + (same ? '' : ' (معدّل)')) : '', messageSource: same ? 'template' : 'custom' };
  }
  const extraFor = (occ, age) => Object.assign({ kind: B().KIND, birthdayDate: occ, birthdayAge: age }, servantInfo(), tplInfo());

  async function manualRecord(k) {
    if (busy) return; const it = itemByKey(k); if (!it) return; if (!needServant()) return; busy = true;
    try {
      if (B().contactStatus(S().outreach, it.student.id, it.occurrence) === 'confirmed' && !await askDialog({ title: 'تم تسجيله بالفعل', message: 'سُجِّلت متابعة «' + it.student.name + '» لهذا العيد من قبل.', items: ['تسجيل متابعة أخرى يضيف سجلًا جديدًا ولا يمسح السابق.'], okText: 'سجّل مرة أخرى', cancelText: 'إلغاء' })) return;
      if (!await askDialog({ title: 'تسجيل المتابعة يدويًا', message: 'هل تواصلت مع «' + it.student.name + '» في عيد ميلاده (مثلًا بمكالمة أو رسالة من خارج التطبيق)؟', items: ['هذا تسجيل منك أنت؛ لا يتحقق منه التطبيق.'], okText: 'نعم، سجّل', cancelText: 'إلغاء' })) return;
      const rec = O().makeRecord(it.student, '', '', O().newBatchId(), 'prepared', Object.assign(extraFor(it.occurrence, it.age), { messageSource: 'manual', templateId: '', templateName: '' }));
      O().setStatus(rec, 'sent_confirmed'); S().outreach.push(rec);
      if (await trySave()) toast('تم تسجيل المتابعة'); render();
    } finally { busy = false; }
  }
  async function confirmOpened(k) {
    if (busy) return; const it = itemByKey(k); if (!it) return;
    if (!needServant()) return;
    busy = true;
    try {
      const rec = B().recordsFor(S().outreach, it.student.id, it.occurrence).find(r => r.status === 'opened'); if (!rec) { render(); return; }
      if (!await askDialog({ title: 'تأكيد الإرسال', message: 'هل أرسلت رسالة التهنئة إلى «' + it.student.name + '» من واتساب؟', items: ['التطبيق لا يعرف إن أُرسلت الرسالة أو وصلت؛ هذا تأكيد منك.'], okText: 'نعم، أرسلتها', cancelText: 'لم أرسلها بعد' })) return;
      O().setStatus(rec, 'sent_confirmed');
      if (await trySave()) toast('تم تسجيل المتابعة'); render();
    } finally { busy = false; }
  }

  /* ---------- بدء الإرسال عبر جلسة التواصل الحالية ---------- */
  async function startSend() {
    if (busy || !root.KTOutreachUI || root.KTOutreachUI.hasSession()) return; busy = true;
    try {
      const chosen = selectedItems(); if (!chosen.length) return;
      if (!needServant()) return;
      /* مخدوم واحد = محادثة واحدة؛ إن تكرر في فترة متعددة السنوات نأخذ أقرب عيد */
      const seen = new Set(), uniq = chosen.filter(i => !seen.has(i.student.id) && seen.add(i.student.id));
      let items = uniq;
      const dup = uniq.filter(i => B().contactStatus(S().outreach, i.student.id, i.occurrence) === 'confirmed');
      if (dup.length) {
        const who = i => { const by = B().recordedBy(S().outreach, i.student.id, i.occurrence); return by ? i.student.name + ' — سجّلها ' + by : i.student.name; };
        const again = await askDialog({ title: 'تم التواصل مع بعضهم', message: dup.length + ' من المحددين سُجِّلت متابعتهم لعيد ميلادهم بالفعل (' + dup.slice(0, 4).map(who).join('، ') + (dup.length > 4 ? '…' : '') + ').', items: ['«استبعادهم» يمنع تكرار الرسالة بالخطأ.', '«إعادة التواصل» يضيف رسالة جديدة لهم ولا يمسح السجل السابق.'], okText: 'إعادة التواصل معهم', cancelText: 'استبعادهم' });
        if (!again) { const d = new Set(dup.map(i => i.student.id)); items = uniq.filter(i => !d.has(i.student.id)); }
        if (!items.length) { toast('لا يوجد من يمكن مراسلته بعد الاستبعاد'); return; }
      }
      const byStudent = new Map(items.map(i => [i.student.id, i]));
      const tpl = F.text, info = Object.assign({}, servantInfo(), tplInfo());
      busy = false;
      const ok = await root.KTOutreachUI.startSession({
        students: items.map(i => i.student).sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar')), template: tpl,
        meta: { kind: 'birthday', title: 'تهنئات أعياد الميلاد', dialogTitle: 'بدء إرسال التهاني',
          extraFor: st => { const i = byStudent.get(st.id); return Object.assign({ kind: B().KIND, birthdayDate: i.occurrence, birthdayAge: i.age }, info); },
          infoFor: st => { const i = byStudent.get(st.id); return [['عيد الميلاد', B().dmy(i.occurrence) + ' (سيُتم ' + ageText(i.age) + ')']]; } }
      });
      if (ok) selected = new Set();
      render();
    } finally { busy = false; }
  }
  const selectedItems = () => (currentItems().items || []).filter(i => selected.has(keyOf(i)));

  function wire(host) {
    const on = (id, ev, fn) => { const e = $(id); if (e) e.addEventListener(ev, fn); };
    host.querySelectorAll('[data-range]').forEach(b => b.addEventListener('click', () => { F.range = b.dataset.range; selected = new Set(); render(); }));
    on('bdRange', 'change', e => { F.range = e.target.value; if (F.range === 'custom') { const rb = rangeBounds(); F.from = F.from || rb.from; F.to = F.to || rb.to; } selected = new Set(); render(); });
    on('bdFrom', 'change', e => { F.from = e.target.value; render(); }); on('bdTo', 'change', e => { F.to = e.target.value; render(); });
    on('bdGrade', 'change', e => { F.grade = e.target.value; render(); }); on('bdEdu', 'change', e => { F.edu = e.target.value; render(); }); on('bdContact', 'change', e => { F.contact = e.target.value; render(); });
    on('bdInactive', 'change', e => { F.inactive = e.target.checked; render(); });
    on('bdSearch', 'input', e => { F.q = e.target.value; const pos = e.target.selectionStart; render(); const el = $('bdSearch'); if (el) { el.focus(); try { el.setSelectionRange(pos, pos); } catch (_) { /* تجاهل */ } } });
    on('bdSelAll', 'click', () => { currentItems().items.forEach(i => selected.add(keyOf(i))); render(); });
    on('bdSelNone2', 'click', () => { selected = new Set(currentItems().items.filter(i => B().contactStatus(S().outreach, i.student.id, i.occurrence) === 'none').map(keyOf)); render(); });
    on('bdSelClear', 'click', () => { selected = new Set(); render(); });
    on('bdTpl', 'change', e => { F.tplId = e.target.value; F.text = B().getTemplate(S().settings, F.tplId).text; render(); });
    on('bdServant', 'change', e => { F.servantId = e.target.value; });
    on('bdText', 'input', e => { F.text = e.target.value; const pv = $('bdPreview'); const sel = selectedItems(); const it = sel.find(i => keyOf(i) === previewKey) || sel[0] || null; if (pv) pv.textContent = previewText(it); const b = $('bdStart'); if (b) b.disabled = !(sel.length && F.text.trim()) || (root.KTOutreachUI && root.KTOutreachUI.hasSession()); });
    on('bdResetText', 'click', () => { F.text = B().getTemplate(S().settings, F.tplId).text; render(); });
    on('bdPreviewSel', 'change', e => { previewKey = e.target.value; const it = itemByKey(previewKey); if ($('bdPreview')) $('bdPreview').textContent = previewText(it); });
    on('bdManageTpl', 'click', openTemplates);
    on('bdStart', 'click', startSend);
    on('bdReviewBtn', 'click', () => { const d = $('bdReviewBox'); if (d) { d.open = true; d.scrollIntoView({ block: 'center' }); } });
    const list = $('bdList');
    if (list) list.addEventListener('change', e => { const k = e.target && e.target.dataset && e.target.dataset.bk; if (!k) return; e.target.checked ? selected.add(k) : selected.delete(k); render(); const again = document.querySelector('[data-bk="' + k.replace(/"/g, '') + '"]'); if (again) again.focus({ preventScroll: true }); });
    if (list) list.addEventListener('click', e => {
      const m = e.target.closest('[data-manual]'), c = e.target.closest('[data-confirm]'), pr = e.target.closest('[data-bdprofile]');
      /* رابط ٦: من عيد الميلاد لصفحة المخدوم — ومنها الرسالة. الزر جوه label،
         فبنمنع التحديد (checkbox) اللي كان هيحصل من الضغطة. */
      if (pr) { e.preventDefault(); e.stopPropagation(); if (root.KTLink) root.KTLink.openStudent(pr.dataset.bdprofile); return; }
      if (m) { e.preventDefault(); manualRecord(m.dataset.manual); } else if (c) { e.preventDefault(); confirmOpened(c.dataset.confirm); }
    });
    host.querySelectorAll('[data-fixbd]').forEach(b => b.addEventListener('click', () => openStudentForm(b.dataset.fixbd)));
  }

  /* =====================================================================
     2) إدارة القوالب
     ===================================================================== */
  function renderTemplates() {
    const def = B().defaultTemplateId(S().settings);
    $('bdTplList').innerHTML = B().listTemplates(S().settings).map(t => `<article class="bd-tpl ${t.id === def ? 'is-default' : ''}" data-tid="${esc(t.id)}">
      <div class="bd-tpl-head"><strong>${esc(t.name)}</strong>${t.id === def ? '<span class="chip green">افتراضي</span>' : ''}${t.builtin ? '<span class="chip">جاهز</span>' : '<span class="chip gold">قالبي</span>'}${t.edited ? '<span class="chip navy">معدّل</span>' : ''}</div>
      <pre class="bd-tpl-text" dir="auto">${esc(B().renderFor(t.text, { name: 'مينا' }).text)}</pre>
      <div class="out-act"><button type="button" class="mini-btn" data-tact="edit">تعديل</button>${t.id === def ? '' : '<button type="button" class="mini-btn" data-tact="default">تعيين افتراضي</button>'}${t.builtin ? (t.edited ? '<button type="button" class="mini-btn" data-tact="reset">استعادة الأصل</button>' : '') : '<button type="button" class="mini-btn" data-tact="del">حذف</button>'}</div></article>`).join('');
  }
  function openTemplates() { renderTemplates(); const d = $('bdTemplatesDialog'); if (!d.open) d.showModal(); }
  function openEditor(id) {
    const t = id ? B().getTemplate(S().settings, id) : null;
    $('bdTplEditTitle').textContent = t ? 'تعديل القالب' : 'قالب جديد'; $('bdTplId').value = t ? t.id : '';
    $('bdTplName').value = t ? t.name : ''; $('bdTplText').value = t ? t.text : ''; $('bdTplError').textContent = ''; editorPreview();
    $('bdTplEditDialog').showModal();
  }
  function editorPreview() {
    const txt = $('bdTplText').value; $('bdTplLen').textContent = txt.length ? txt.length + ' حرف' : '';
    const tv = C().templateVariables(txt); $('bdTplPreview').textContent = txt.trim() ? B().renderFor(txt, { name: 'مينا' }).text : 'اكتب نص الرسالة لتظهر المعاينة هنا.';
    $('bdTplError').textContent = tv.unsupported.length ? 'متغيرات غير مدعومة ستظهر كما هي: ' + tv.unsupported.join('، ') : '';
  }
  async function saveEditor(e) {
    e.preventDefault();
    try { B().saveTemplate(S().settings, { id: $('bdTplId').value, name: $('bdTplName').value, text: $('bdTplText').value }); }
    catch (err) { $('bdTplError').textContent = err.message; return; }
    if (!await trySave()) return;
    $('bdTplEditDialog').close(); toast('تم حفظ القالب'); renderTemplates(); afterTemplatesChange();
  }
  async function templateAction(act, id) {
    try {
      if (act === 'edit') { openEditor(id); return; }
      if (act === 'default') { B().setDefaultTemplate(S().settings, id); }
      else if (act === 'reset') { if (!await askDialog({ title: 'استعادة النص الأصلي', message: 'سيعود هذا القالب إلى نصه الأصلي وتُفقد تعديلاتك عليه.', okText: 'استعادة', cancelText: 'إلغاء' })) return; B().resetBuiltin(S().settings, id); }
      else if (act === 'del') { const t = B().getTemplate(S().settings, id); if (!await askDialog({ title: 'حذف القالب', message: 'حذف القالب «' + (t ? t.name : '') + '»؟', items: ['السجلات السابقة التي استخدمته تبقى كما هي.'], okText: 'حذف', danger: true })) return; B().deleteTemplate(S().settings, id); }
    } catch (err) { toast(err.message); return; }
    if (await trySave()) { renderTemplates(); afterTemplatesChange(); }
  }
  function afterTemplatesChange() { if (!B().getTemplate(S().settings, F.tplId)) { F.tplId = ''; } render(); }

  /* =====================================================================
     3) بطاقة لوحة التحكم
     ===================================================================== */
  function renderDashboard() {
    const el = $('bdDashCard'); if (!el) return;
    const sm = B().summary(S().students, nowTag()), n = sm.today.length, up = sm.upcoming.length;
    if (!n && !up) { el.hidden = true; el.innerHTML = ''; return; }
    el.hidden = false;
    const names = sm.today.slice(0, 3).map(i => esc(i.student.name)).join('، ') + (n > 3 ? ' و' + (n - 3) + ' آخرين' : '');
    el.innerHTML = `<div class="bd-dash-ico" aria-hidden="true"></div><div class="bd-dash-body"><strong>${n ? `أعياد ميلاد اليوم (${n})` : 'لا أعياد ميلاد اليوم'}</strong><small>${n ? names : ''}${n && up ? ' · ' : ''}${up ? `خلال 7 أيام: ${up}` : ''}</small></div><button type="button" class="soft-btn" id="bdDashGo">فتح أعياد الميلاد</button>`;
    $('bdDashGo').onclick = () => { F.range = n ? 'today' : 'upcoming'; root.go('outreach'); root.KTOutreachUI.openTab('birthdays'); };
  }

  /* =====================================================================
     4) إعداد الخادم المسؤول (هوية فقط)
     ===================================================================== */
  /* اختيار «الخادم المسؤول» اتشال: التسجيل بيتم باسم الحساب اللي داخل دلوقتي. */
  function renderSettings() { return; }
  /* =====================================================================
     5) تقرير أعياد الميلاد
     ===================================================================== */
  const R = { from: '', to: '', grade: '', education: '', servantId: '', contact: '', includeInactive: false };
  let lastReport = null;
  function defaultRange() { const mb = B().monthBounds(nowTag()); if (!R.from) R.from = mb.from; if (!R.to) R.to = mb.to; }

  const MON_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  function repBody(rep) {
    if (!rep.rows.length) return `<div class="panel empty-hint">لا توجد أعياد ميلاد في هذه الفترة بالفلاتر الحالية.</div>`;
    const rows = rep.rows, n = rows.length, cnt = k => rows.filter(r => r.contact === k).length;
    const done = cnt('confirmed'), opened = cnt('opened'), none = cnt('none'), pctDone = Math.round(done / n * 100);
    const next = rows.filter(r => r.daysUntil >= 0).sort((x, y) => x.daysUntil - y.daysUntil)[0];
    const busiest = rep.groups.reduce((m, g) => g.rows.length > m.rows.length ? g : m, rep.groups[0]);
    const avgAge = Math.round(rows.reduce((z, r) => z + r.age, 0) / n * 10) / 10;
    const byGrade = GRADES.map(g => ({ g, n: rows.filter(r => r.grade === g).length })).filter(x => x.n);
    const maxG = Math.max(1, ...byGrade.map(x => x.n));
    const kpi = (l, v, sub, i, cls) => `<div class="br-kpi ${cls || ''}" style="--i:${i}"><small>${l}</small><strong>${v}</strong><span>${sub}</span></div>`;
    const nextTxt = next ? (next.daysUntil === 0 ? 'اليوم' : next.daysUntil === 1 ? 'بكرة' : 'بعد ' + next.daysUntil + ' يوم') : '—';
    const day = (g, gi) => { const d = String(g.date).split('-'), isToday = g.date === nowTag();
      return `<section class="br-day ${isToday ? 'today' : ''}" style="--i:${gi}"><div class="br-date"><b>${+d[2]}</b><span>${MON_AR[+d[1] - 1]}</span></div><div class="br-day-body"><h4>${esc(g.weekday)}${isToday ? ' <span class="chip gold">اليوم</span>' : ''} <small>(${g.rows.length})</small></h4>
        ${g.rows.map(r => `<div class="br-row"><div class="br-av">${(window.KTFace && KTFace.photoImg(KTFace.byId(r.studentId))) || esc((r.name || '؟').trim().charAt(0))}</div><div class="br-who"><strong>${esc(r.name)}</strong>${r.active ? '' : ' <span class="chip orange">غير نشط</span>'}<small>${esc(r.grade)}${r.education ? ' · ' + esc(r.education) : ''} · يتم ${esc(ageText(r.age))}</small></div><span class="chip ${B().CONTACT_CHIP[r.contact]}">${esc(r.contactLabel)}</span></div>`).join('')}</div></section>`; };
    return `<div class="br-head"><h3>تقرير أعياد الميلاد</h3><p>الفترة: <bdi>${esc(B().dmy(rep.from))}</bdi> إلى <bdi>${esc(B().dmy(rep.to))}</bdi> · أُنشئ: ${esc(fmtDT(rep.generatedAt))}</p></div>
      <div class="br-kpis">${kpi('عدد أعياد الميلاد', `<span data-count="${n}">${n}</span>`, rep.groups.length + ' يوم', 0)}${kpi('أقرب عيد ميلاد', nextTxt, next ? esc(next.name) : 'لا قادم في الفترة', 1)}${kpi('أكثر الأيام ازدحامًا', `<span data-count="${busiest.rows.length}">${busiest.rows.length}</span>`, esc(B().dayMonthAr(busiest.date)), 2)}${kpi('متوسط العمر', avgAge, 'سنة', 3)}</div>
      <div class="br-two"><div class="rp-card"><h4>متابعة التهنئة <small>${pctDone}% تم تأكيدها</small></h4>
        <div class="br-stack" role="img" aria-label="حالة التواصل"><i class="c" style="width:${done / n * 100}%"></i><i class="o" style="width:${opened / n * 100}%"></i><i class="n" style="width:${none / n * 100}%"></i></div>
        <div class="br-legend"><span><i class="c"></i>تم التواصل: <b>${done}</b></span><span><i class="o"></i>فُتحت المحادثة: <b>${opened}</b></span><span><i class="n"></i>لم يُتواصل: <b>${none}</b></span></div></div>
        <div class="rp-card"><h4>حسب الصف <small>عدد أعياد الميلاد</small></h4>${byGrade.map((x, i) => `<div class="br-gr" style="--i:${i}"><div class="br-gr-h"><span>${esc(x.g)}</span><b>${x.n}</b></div><div class="ts-track"><div class="ts-fill" style="width:${x.n / maxG * 100}%"></div></div></div>`).join('') || '<div class="rp-none">—</div>'}</div></div>
      <div class="br-days">${rep.groups.map(day).join('')}</div>
      ${rep.excluded.noDate || rep.excluded.needsReview ? `<p class="muted small">غير مشمولين: ${rep.excluded.noDate} بلا تاريخ ميلاد، ${rep.excluded.needsReview} بتاريخ قديم/ناقص.</p>` : ''}`;
  }
  function renderReport() {
    const host = $('bdReportRoot'); if (!host) return; defaultRange();
    const rep = B().buildReport(S(), R, nowTag()); lastReport = rep;
    const servants = new Map(); S().servants.filter(v => v.active !== false).forEach(v => servants.set(v.id, v.name));
    S().outreach.forEach(r => { if (r.kind === 'birthday' && r.servantId && !servants.has(r.servantId)) servants.set(r.servantId, r.servantName || r.servantId); });
    host.innerHTML = `
      <section class="panel report-filters bd-rep-filters">
        <label>من تاريخ<input id="brFrom" type="date" value="${esc(R.from)}"></label>
        <label>إلى تاريخ<input id="brTo" type="date" value="${esc(R.to)}"></label>
        <label>المرحلة / الصف<select id="brGrade">${optHtml('', 'الكل', R.grade)}${GRADES.map(g => optHtml(g, g, R.grade)).join('')}</select></label>
        <label>الفصل / نوع التعليم<select id="brEdu">${optHtml('', 'الكل', R.education)}${EDUS.map(g => optHtml(g, g, R.education)).join('')}${optHtml('__none', 'غير محدد', R.education)}</select></label>
        <label>الخادم المسؤول<select id="brServant">${optHtml('', 'الكل', R.servantId)}${[...servants].map(([id, n]) => optHtml(id, n, R.servantId)).join('')}</select></label>
        <label>حالة التواصل<select id="brContact">${optHtml('', 'الكل', R.contact)}${['none', 'opened', 'confirmed'].map(k => optHtml(k, B().CONTACT_LABELS[k], R.contact)).join('')}</select></label>
        <label class="checkbox-label"><input id="brInactive" type="checkbox" ${R.includeInactive ? 'checked' : ''}> إظهار غير النشطين</label>
      </section>
      ${rep.ok ? `
      <div class="plan-actions bd-rep-actions"><button type="button" class="secondary-btn" id="brPreview">معاينة PDF</button><button type="button" class="primary-btn" id="brPdf">تصدير PDF</button><button type="button" class="secondary-btn" id="brPrint">طباعة</button><button type="button" class="secondary-btn" id="brCsv">تصدير CSV</button></div>
      <div id="bdRepSheet" class="bd-rep2">${repBody(rep)}</div>

      <p class="muted small">ملف CSV يُفتح في Excel مباشرة (ترميز UTF-8). الخادم المسؤول وحالة التواصل مأخوذان من سجل التواصل في عيد الميلاد نفسه؛ لا توجد علاقة دائمة بين مخدوم وخادم في البيانات.</p>` : `<div class="pi-error" role="alert">${esc(rep.error)}</div>`}`;
    const on = (id, ev, fn) => { const e = $(id); if (e) e.addEventListener(ev, fn); };
    on('brFrom', 'change', e => { R.from = e.target.value; renderReport(); }); on('brTo', 'change', e => { R.to = e.target.value; renderReport(); });
    on('brGrade', 'change', e => { R.grade = e.target.value; renderReport(); }); on('brEdu', 'change', e => { R.education = e.target.value; renderReport(); });
    on('brServant', 'change', e => { R.servantId = e.target.value; renderReport(); }); on('brContact', 'change', e => { R.contact = e.target.value; renderReport(); });
    on('brInactive', 'change', e => { R.includeInactive = e.target.checked; renderReport(); });
    on('brPreview', 'click', () => { if (root.KTRole && root.KTRole.guardExport()) root.KTMeetingsUI.showPdfPreview('تقرير أعياد الميلاد', () => root.KTReportsPDF.birthdayReport(lastReport)); }); /* I53 */
    on('brPdf', 'click', () => { if (!(root.KTRole && root.KTRole.guardExport())) return; try { /* I53 */ const r = root.KTReportsPDF.birthdayReport(lastReport); downloadBlob(r.blob, r.name); toast('تم تصدير الملف: ' + r.name); } catch (e) { console.error(e); toast('تعذر إنشاء ملف PDF'); } });
    on('brPrint', 'click', printReport);
    on('brCsv', 'click', () => { if (!(root.KTRole && root.KTRole.guardExport())) return; download( /* I53 */'تقرير-أعياد-الميلاد-' + lastReport.from + '-إلى-' + lastReport.to + '.csv', B().reportCsv(lastReport), 'text/csv;charset=utf-8'); toast('تم تصدير الملف'); });
  }
  async function printReport() {
    if (!(root.KTRole && root.KTRole.guardExport())) return; /* I53: الطباعة تصدير */
    try {
      const r = root.KTReportsPDF.birthdayReport(lastReport), canvases = await root.PlanPDF.renderCanvases(r.layout, 3), area = $('printArea'); area.textContent = '';
      canvases.forEach(c => { const i = new Image(); i.alt = ''; i.src = c.toDataURL('image/png'); area.appendChild(i); });
      const cleanup = () => { area.textContent = ''; root.removeEventListener('afterprint', cleanup); }; root.addEventListener('afterprint', cleanup);
      await Promise.all([...area.querySelectorAll('img')].map(i => i.decode ? i.decode().catch(() => {}) : Promise.resolve())); setTimeout(() => root.print(), 50);
    } catch (e) { console.error(e); toast('تعذرت الطباعة من هذا المتصفح. صدّر الملف ثم اطبعه.'); }
  }
  function setReportTab(t) {
    $('attReportPane').hidden = t !== 'attendance'; $('bdReportPane').hidden = t !== 'birthdays';
    document.querySelectorAll('#repTabs .tab').forEach(b => b.classList.toggle('active', b.dataset.rtab === t));
    const csv = $('exportCsvBtn'); if (csv) csv.hidden = t !== 'attendance';
    if (t === 'birthdays') renderReport();
  }

  /* =====================================================================
     ربط عام
     ===================================================================== */
  function refresh(force) {
    if (!mounted) return;
    renderDashboard(); renderSettings();
    const inTab = $('outBirthdayPane') && !$('outBirthdayPane').hidden && typeof activeView !== 'undefined' && activeView === 'outreach';
    if (inTab || force) render();
    if ($('bdReportPane') && !$('bdReportPane').hidden && typeof activeView !== 'undefined' && activeView === 'reports') renderReport();
  }
  function wireOnce() {
    if (mounted) return; mounted = true;
    document.querySelectorAll('#repTabs .tab').forEach(b => b.addEventListener('click', () => setReportTab(b.dataset.rtab)));
    $('bdOpenTemplatesSettings').addEventListener('click', openTemplates);
    $('bdTplClose').addEventListener('click', () => $('bdTemplatesDialog').close()); $('bdTplDone').addEventListener('click', () => $('bdTemplatesDialog').close());
    $('bdTplNew').addEventListener('click', () => openEditor(''));
    $('bdTplList').addEventListener('click', e => { const b = e.target.closest('[data-tact]'); if (!b) return; templateAction(b.dataset.tact, b.closest('[data-tid]').dataset.tid); });
    $('bdTplForm').addEventListener('submit', saveEditor);
    $('bdTplEditClose').addEventListener('click', () => $('bdTplEditDialog').close()); $('bdTplEditCancel').addEventListener('click', () => $('bdTplEditDialog').close());
    $('bdTplText').addEventListener('input', editorPreview);
    $('bdTplInsertName').addEventListener('click', () => { const ta = $('bdTplText'), a = ta.selectionStart == null ? ta.value.length : ta.selectionStart, b = ta.selectionEnd == null ? a : ta.selectionEnd, v = '{اسم_المخدوم}'; ta.value = ta.value.slice(0, a) + v + ta.value.slice(b); ta.focus(); ta.selectionStart = ta.selectionEnd = a + v.length; editorPreview(); });
  }
  const onReady = () => { wireOnce(); refresh(); };
  root.addEventListener('kt:ready', onReady);
  if (window.__ktAppReady) onReady();   /* اتحمّل بعد ما التطبيق بقى جاهز */
  root.KTBirthdayUI = { refresh, render, renderDashboard, renderReport, setReportTab, openTemplates, _F: F, _R: R, _selected: () => selected, _selectedItems: selectedItems };
})(window);


