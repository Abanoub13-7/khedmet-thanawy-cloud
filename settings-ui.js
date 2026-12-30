/* خدمة ثانوي — واجهة الإعدادات (settings-ui.js)
 * أقسام: إدارة بيانات الأشخاص (استيراد/تصدير) · النسخ الاحتياطي الكامل والاستعادة · إعادة الضبط · حالة التخزين.
 * لا تصل هذه الواجهة إلى IndexedDB مباشرة؛ كل شيء عبر KTData / KTPeople / KTBackup. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  let peopleParsed = null;     // نتيجة KTPeople.parseText
  let restoreParsed = null;    // نتيجة KTBackup.parseText
  let restoreFileName = '';    // اسم الملف المختار، بيتسجل في سطر الاستعادة
  let busy = false;

  const fmtDateTime = iso => { if (!iso) return '—'; const d = new Date(iso); if (isNaN(d)) return '—'; return d.toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' }); };
  const fmtBytes = n => n == null ? '—' : n < 1024 ? n + ' بايت' : n < 1048576 ? (n / 1024).toFixed(1) + ' ك.ب' : (n / 1048576).toFixed(2) + ' م.ب';
  const setBusy = (btn, on, label) => { if (!btn) return; if (on) { btn.dataset.l = btn.textContent; btn.textContent = label || 'جارٍ التنفيذ…'; btn.disabled = true; } else { btn.textContent = btn.dataset.l || btn.textContent; btn.disabled = false; } };
  const errText = e => (e && e.message) || 'حدث خطأ غير متوقع.';

  /* ===================== إدارة بيانات الأشخاص ===================== */
  function exportPeople(which) {
    if (!(root.KTRole && root.KTRole.guardExport())) return; /* I53 */
    const obj = KTPeople.buildExport(which);
    const n = (obj.students ? obj.students.length : 0) + (obj.servants ? obj.servants.length : 0);
    if (!n) { toast('لا توجد سجلات لتصديرها'); return; }
    const name = which === 'both' ? 'الخدام-والمخدومين' : which === 'students' ? 'المخدومين' : 'الخدام';
    download(`خدمة-ثانوي-${name}-${today()}.json`, JSON.stringify(obj, null, 2));
    toast(`تم تصدير ${n} سجل (${name})`);
  }

  function resetPeopleBox() { peopleParsed = null; const b = $('peopleImportBox'); b.hidden = true; b.innerHTML = ''; $('peopleImportInput').value = ''; if ($('peopleImportXlsxInput')) $('peopleImportXlsxInput').value = ''; }

  async function onPeopleFile(e) {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    const box = $('peopleImportBox'); box.hidden = false; box.innerHTML = '<div class="empty-hint">جارٍ قراءة الملف…</div>';
    let r;
    if (/\.xlsx$/i.test(f.name) || e.target.id === 'peopleImportXlsxInput') {
      try { r = await KTXlsxImport.parseBuffer(await f.arrayBuffer(), KTData.state.students); } catch (err) { box.innerHTML = `<div class="pi-error">تعذر قراءة الملف: ${esc(errText(err))}</div>`; return; }
    } else {
      let text;
      try { text = await readFileText(f); } catch (err) { box.innerHTML = `<div class="pi-error">تعذر قراءة الملف: ${esc(errText(err))}</div>`; return; }
      r = KTPeople.parseText(text);
    }
    if (!r.ok) { peopleParsed = null; box.innerHTML = `<div class="pi-error"><b>ملف غير صالح</b><br>${esc(r.error)}</div><div class="pi-actions"><button type="button" class="secondary-btn" id="piCancel">إغلاق</button></div>`; $('piCancel').onclick = resetPeopleBox; return; }
    peopleParsed = r.file;
    renderPeoplePreview(f.name);
  }

  function renderPeoplePreview(fileName) {
    const f = peopleParsed, box = $('peopleImportBox');
    const nS = f.students ? f.students.length : 0, nV = f.servants ? f.servants.length : 0;
    box.innerHTML = `
      <div class="pi-file"><b>${esc(fileName)}</b><span>${f.students ? `مخدومون: ${nS}` : ''}${f.students && f.servants ? ' · ' : ''}${f.servants ? `خدام: ${nV}` : ''}${f.exportedAt ? ' · تصدير: ' + esc(fmtDateTime(f.exportedAt)) : ''}</span></div>
      <fieldset class="pi-group"><legend>القوائم المراد استيرادها</legend>
        ${f.students ? `<label class="checkbox-label"><input type="checkbox" id="piStudents" checked> المخدومون (${nS})</label>` : ''}
        ${f.servants ? `<label class="checkbox-label"><input type="checkbox" id="piServants" checked> الخدام (${nV})</label>` : ''}
      </fieldset>
      <fieldset class="pi-group"><legend>طريقة الاستيراد — اختر واحدة في كل مرة</legend>
        <label class="mode-opt"><input type="radio" name="peopleMode" value="merge"><span><b>دمج وتحديث</b><small>يضيف الجدد، ويحدّث المطابقين بالمعرّف، ويُبقي كل من ليس في الملف. الحضور والتوزيعات لا تُمس.</small></span></label>
        <label class="mode-opt danger"><input type="radio" name="peopleMode" value="replace"><span><b>استبدال</b><small>تصبح القائمة المختارة مطابقة للملف. من ليس في الملف ولا له سجل حضور/توزيعات يُحذف، ومن له سجل يُحوَّل «غير نشط» ويُحفظ تاريخه.</small></span></label>
      </fieldset>
      <label class="checkbox-label pi-opt"><input type="checkbox" id="piMatchName" checked> عند غياب المعرّف (id) في سجل الملف: طابِقه بالاسم (والصف للمخدومين) بدل إضافته مكررًا</label>
      <div id="piResult" class="pi-result"><div class="empty-hint">اختر طريقة الاستيراد لعرض المعاينة.</div></div>
      <div class="pi-actions"><button type="button" class="secondary-btn" id="piCancel">إلغاء</button><button type="button" class="primary-btn" id="piApply" disabled>تنفيذ الاستيراد</button></div>`;
    box.querySelectorAll('input').forEach(i => i.addEventListener('change', recomputePeople));
    $('piCancel').onclick = resetPeopleBox;
    $('piApply').onclick = applyPeople;
  }

  function peopleOptions() {
    const mode = (document.querySelector('input[name="peopleMode"]:checked') || {}).value || '';
    const collections = [];
    if ($('piStudents') && $('piStudents').checked) collections.push('students');
    if ($('piServants') && $('piServants').checked) collections.push('servants');
    return { mode, collections, matchByName: $('piMatchName').checked };
  }

  function statCard(cls, n, label) { return `<div class="pi-stat ${cls}"><strong>${n}</strong><span>${label}</span></div>`; }

  function recomputePeople() {
    const o = peopleOptions(), res = $('piResult'), apply = $('piApply');
    apply.disabled = true;
    if (!o.mode) { res.innerHTML = '<div class="empty-hint">اختر طريقة الاستيراد لعرض المعاينة.</div>'; return; }
    if (!o.collections.length) { res.innerHTML = '<div class="empty-hint">اختر قائمة واحدة على الأقل.</div>'; return; }
    const plan = KTPeople.buildPlan(peopleParsed, o, KTData.state);
    let html = '';
    Object.keys(plan.collections).forEach(kind => {
      const c = plan.collections[kind];
      const label = kind === 'students' ? 'المخدومون' : 'الخدام';
      html += `<h4>${label}</h4><div class="pi-stats">${statCard('new', c.new.length, 'جديد')}${statCard('upd', c.update.length, 'مطابق وسيُحدَّث')}${statCard('same', c.unchanged.length, 'مطابق بلا تغيير')}` +
        (o.mode === 'replace' ? statCard('arch', c.archive.length, 'سيصبح غير نشط (له تاريخ)') + statCard('del', c.remove.length, 'سيُحذف') : '') + '</div>';
      if (c.update.length) {
        html += '<details class="pi-det"><summary>تفاصيل التحديثات (' + c.update.length + ')</summary><ul>' + c.update.slice(0, 40).map(u => `<li>${esc(u.previousName)}${u.previousName !== u.name ? ' ← ' + esc(u.name) : ''}: ${u.fields.map(esc).join('، ')}</li>`).join('') + (c.update.length > 40 ? '<li>…</li>' : '') + '</ul></details>';
      }
      if (c.remove.length) html += '<details class="pi-det"><summary>سيُحذفون (' + c.remove.length + ')</summary><ul>' + c.remove.slice(0, 40).map(u => `<li>${esc(u.name)}</li>`).join('') + '</ul></details>';
      if (c.archive.length) html += '<details class="pi-det"><summary>سيصبحون غير نشطين مع حفظ تاريخهم (' + c.archive.length + ')</summary><ul>' + c.archive.slice(0, 40).map(u => `<li>${esc(u.name)}</li>`).join('') + '</ul></details>';
    });
    const errs = plan.errors;
    if (errs.length) html += `<div class="pi-error"><b>أخطاء في الملف (${errs.length}) — لن يُنفَّذ الاستيراد حتى تُصحَّح:</b><ul>${errs.slice(0, KTPeople.MAX_ERRORS_SHOWN).map(m => `<li>${esc(m)}</li>`).join('')}</ul>${errs.length > KTPeople.MAX_ERRORS_SHOWN ? '<small>… وأخطاء أخرى</small>' : ''}</div>`;
    const warn = [];
    Object.values(plan.collections).forEach(c => { c.conflicts.forEach(m => warn.push(m)); c.warnings.forEach(m => warn.push(m)); });
    if (warn.length) html += `<div class="pi-warn"><b>تنبيهات (${warn.length})</b><ul>${warn.slice(0, 30).map(m => `<li>${esc(m)}</li>`).join('')}</ul></div>`;
    res.innerHTML = html;
    const nothing = !errs.length && plan.totals.new + plan.totals.update + plan.totals.archive + plan.totals.remove === 0;
    if (nothing) res.insertAdjacentHTML('beforeend', '<div class="empty-hint">لا توجد تغييرات: الملف مطابق للبيانات الحالية.</div>');
    apply.disabled = errs.length > 0 || nothing;
  }

  async function applyPeople() {
    if (busy) return;
    const o = peopleOptions();
    if (!o.mode) { toast('اختر طريقة الاستيراد أولًا'); return; }
    const plan = KTPeople.buildPlan(peopleParsed, o, KTData.state);
    if (plan.errors.length) { toast('صحّح أخطاء الملف أولًا'); return; }
    const t = plan.totals;
    if (o.mode === 'replace') {
      const items = [];
      Object.keys(plan.collections).forEach(kind => {
        const c = plan.collections[kind], l = kind === 'students' ? 'المخدومين' : 'الخدام';
        items.push(`${l}: إضافة ${c.new.length}، تحديث ${c.update.length}، حذف ${c.remove.length}، تحويل إلى غير نشط ${c.archive.length}.`);
      });
      items.push('سجلات الحضور والتوزيعات التاريخية لا تُحذف. من لهم تاريخ يبقون «غير نشطين» بدل الحذف.');
      items.push('لا يمكن التراجع إلا من نسخة احتياطية. يُنصح بتنزيل نسخة احتياطية كاملة أولًا.');
      if (!await askDialog({ title: '⚠ تأكيد الاستبدال', message: 'سيتم استبدال القائمة المختارة بمحتوى الملف. هل أنت متأكد؟', items, okText: 'نعم، استبدل', cancelText: 'إلغاء', danger: true })) return;
    }
    busy = true; setBusy($('piApply'), true, 'جارٍ الاستيراد…');
    try {
      /* نسخة أمان داخلية قبل أي استبدال */
      if (o.mode === 'replace') { try { await KTBackup.createSafetyBackup('before-people-replace'); } catch (e) { console.warn(e); } }
      const totals = await KTPeople.applyImport(peopleParsed, o);
      KTAttendance.forgetAll ? KTAttendance.forgetAll() : KTAttendance.discardPending();
      resetPeopleBox(); refreshAll(); render();
      toast(`تم الاستيراد: ${totals.new} جديد، ${totals.update} محدَّث${totals.remove ? '، ' + totals.remove + ' محذوف' : ''}${totals.archive ? '، ' + totals.archive + ' غير نشط' : ''}`);
    } catch (e) {
      console.error(e); refreshAll();
      $('piResult').insertAdjacentHTML('afterbegin', `<div class="pi-error"><b>فشل الاستيراد ولم يتغير شيء:</b> ${esc(errText(e))}</div>`);
      toast('فشل الاستيراد، لم يتم تغيير أي بيانات');
    } finally { busy = false; const b = $('piApply'); if (b) setBusy(b, false); }
  }

  /* ===================== النسخ الاحتياطي الكامل ===================== */
  async function exportFullBackup() {
    if (!(root.KTRole && root.KTRole.guardExport())) return; /* I53: النسخة الكاملة تصدير بيانات */
    try { const b = await KTBackup.exportDownload(); toast(`تم تجهيز النسخة الاحتياطية (${b.counts.students} مخدوم، ${b.counts.attendance} حضور)`); render(); }
    catch (e) { console.error(e); toast('تعذر إنشاء النسخة الاحتياطية: ' + errText(e)); }
  }

  /* قراءة ملف بأكثر من طريقة: ملفات جوجل درايف على أندرويد أحيانًا بترفض f.text() لكن FileReader بيقراها */
  async function readFileText(f) {
    const tries = [
      () => f.text(),
      () => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error || new Error('FileReader')); r.readAsText(f, 'utf-8'); }),
      async () => new TextDecoder('utf-8').decode(await f.arrayBuffer())
    ];
    let last;
    for (const t of tries) { try { const x = await t(); if (typeof x === 'string') return x.replace(/^\uFEFF/, ''); } catch (e) { last = e; } }
    throw last || new Error('لم يتم قراءة الملف');
  }

  function resetRestoreBox() { restoreParsed = null; restoreFileName = ''; const b = $('restoreBox'); b.hidden = true; b.innerHTML = ''; $('importBackupInput').value = ''; }

  async function onRestoreFile(e) {
    const f = e.target.files && e.target.files[0]; if (!f) return;
    const box = $('restoreBox'); box.hidden = false; box.innerHTML = '<div class="empty-hint">جارٍ فحص النسخة الاحتياطية…</div>';
    let text; try { text = await readFileText(f); } catch (err) { box.innerHTML = `<div class="pi-error"><b>تعذر قراءة الملف من الموبايل.</b> ${esc(errText(err))}<br><small>لو الملف على جوجل درايف: نزّله على الموبايل الأول (نقاط ثلاث ← تنزيل)، واختاره من «التنزيلات» أو من تطبيق الملفات، وجرب تاني. لم يتم تغيير أي بيانات.</small></div><div class="pi-actions"><button type="button" class="secondary-btn" id="rsCancel">إغلاق</button></div>`; $('rsCancel').onclick = resetRestoreBox; return; }
    if (!text || !text.trim()) { box.innerHTML = `<div class="pi-error"><b>الملف فاضي.</b> (${esc(f.name)} · ${f.size || 0} بايت) غالبًا درايف لسه ما نزّلهوش كامل. نزّله على الموبايل وجرب تاني.</div><div class="pi-actions"><button type="button" class="secondary-btn" id="rsCancel">إغلاق</button></div>`; $('rsCancel').onclick = resetRestoreBox; return; }
    const r = KTBackup.parseText(text);
    if (!r.ok) {
      restoreParsed = null;
      box.innerHTML = `<div class="pi-error"><b>${r.unsupported ? 'إصدار غير مدعوم' : 'نسخة احتياطية غير صالحة'}</b><br><span style="white-space:pre-line">${esc(r.error)}</span><br><small>لم يتم تغيير أي بيانات.</small></div><div class="pi-actions"><button type="button" class="secondary-btn" id="rsCancel">إغلاق</button></div>`;
      $('rsCancel').onclick = resetRestoreBox; return;
    }
    restoreParsed = r; restoreFileName = f.name || '';
    const cur = KTBackup.countsOf(KTData.state);
    const row = (l, a, b, inFile) => inFile === false
      ? `<tr><td>${l}</td><td class="muted">مش في الملف</td><td><b>${b}</b> <span class="muted">هيتمسح</span></td></tr>`
      : `<tr><td>${l}</td><td>${a}</td><td>${b}</td></tr>`;
    box.innerHTML = `
      <div class="pi-file"><b>${esc(f.name)}</b><span>${r.kind === 'legacy' ? 'نسخة قديمة — ستُحوَّل تلقائيًا' : 'نسخة كاملة'} · ${r.info.createdAt ? 'أُنشئت: ' + esc(fmtDateTime(r.info.createdAt)) : ''}${r.info.appVersion ? ' · إصدار التطبيق: ' + esc(String(r.info.appVersion)) : ''}</span></div>
      <table class="pi-table"><thead><tr><th>المحتوى</th><th>في النسخة</th><th>الحالي</th></tr></thead><tbody>
        ${restoreRows(r.counts, cur, r.present).map(x => row(x[0], x[1], x[2], x[3])).join('')}
      </tbody></table>
      ${r.warnings.length ? `<div class="pi-warn"><b>تنبيهات</b><ul>${r.warnings.map(m => `<li>${esc(m)}</li>`).join('')}</ul></div>` : ''}
      <p class="muted" style="font-size:12px;margin:10px 0 0">عند الاستعادة تُحفظ نسخة أمان من بياناتك الحالية على هذا الجهاز تلقائيًا، ويمكنك أيضًا تنزيلها كملف.</p>
      <div class="pi-actions"><button type="button" class="secondary-btn" id="rsCancel">إلغاء</button><button type="button" class="secondary-btn" id="rsSafetyDl">تنزيل نسخة أمان الآن</button><button type="button" class="danger-btn" id="rsApply">استعادة النسخة</button></div>`;
    $('rsCancel').onclick = resetRestoreBox;
    $('rsSafetyDl').onclick = async () => { if (!(root.KTRole && root.KTRole.guardExport())) return; /* I53: نسخة الأمان نسخة كاملة */ try { const b = await KTBackup.createBackup(); KTBackup.triggerDownload('نسخة-أمان-خدمة-ثانوي-' + today() + '.json', JSON.stringify(b, null, 2)); toast('تم تنزيل نسخة الأمان'); } catch (err) { toast('تعذر تنزيل نسخة الأمان'); } };
    $('rsApply').onclick = applyRestore;
  }

  /* FIX-063: صف لكل قسم في countsOf - الاستعادة بتستبدل كل حاجة، فالدايلوج لازم يسمّي
     كل حاجة. أي قسم جديد يدخل countsOf بيظهر هنا لوحده، ما ينفعش يفضل مخفي. */
  const RESTORE_LABELS = { students: 'المخدومون', servants: 'الخدام', meetings: 'الاجتماعات', attendance: 'سجلات الحضور', distributions: 'فقرات التوزيعات', settings: 'الإعدادات', auditLog: 'سجل العمليات', outreach: 'سجلات التواصل والافتقاد', rounds: 'جولات الافتقاد', roundItems: 'بنود الجولات' };
  /* FIX-063 (Muse row 287): الاستعادة بتستبدل كل حاجة، فالدايلوج لازم يقول كل حاجة. الأقسام
     العشرة بتتعرض دايمًا — اللي مش في الملف بيتعرض «مش في الملف» جنب عدد الحالي اللي هيتمسح،
     بدل ما القسم يختفي من الجدول كأنه مش موجود أصلًا. */
  function restoreRows(backupCounts, currentCounts, present) {
    const b = backupCounts || {}, c = currentCounts || {};
    return Object.keys(RESTORE_LABELS).map(k => {
      /* presence من الملف نفسه، مش من counts اللي اتملت بالافتراضات */
      const inFile = present ? !!present[k] : Object.prototype.hasOwnProperty.call(b, k);
      return [RESTORE_LABELS[k], inFile ? b[k] : null, (c[k] === undefined ? 0 : c[k]), inFile];
    });
  }

  async function applyRestore() {
    if (busy || !restoreParsed) return;
    busy = true; const btn = $('rsApply'); setBusy(btn, true, 'جارٍ التنفيذ…');
    try {
      const items = [`سيتم أخذ نسخة أمان من بياناتك الحالية على هذا الجهاز قبل التغيير.`,
        `سيتم استبدال كل البيانات الحالية بمحتوى النسخة: ${restoreParsed.counts.students} مخدوم، ${restoreParsed.counts.meetings} اجتماع، ${restoreParsed.counts.attendance} سجل حضور.`,
        `الاستعادة بتستبدل كل حاجة: أي جولة، أو سجل تواصل، أو سطر في سجل العمليات مش موجود في الملف بيتمسح.`];
      if (KTAttendance.hasPending()) items.push('سيتم تجاهل تغييرات الحضور غير المحفوظة.');
      if (!await askDialog({ title: '⚠ تأكيد استعادة النسخة', message: 'هل تريد استعادة هذه النسخة الاحتياطية؟', items, okText: 'نعم، استعد', cancelText: 'إلغاء', danger: true })) {
        toast('اتلغت الاستعادة — مفيش أي تغيير في بياناتك'); return;
      }
      busy = true; setBusy(btn, true, 'جارٍ الاستعادة…');
      if (!await requireManagerIfSet('استعادة نسخة احتياطية', 'الاستعادة تستبدل كل بيانات الاجتماعات المُنهاة وسجل التدقيق.')) {
        toast('الاستعادة محتاجة تأكيد الرمز أو الكلمة — اتلغت، ومفيش أي تغيير'); return;
      }
      /* نسخة الأمان بعد التأكيد، مش قبله: محاولة يلغها المستخدم ما ينفعش تمسح النسخة اللي قبلها */
      setBusy(btn, true, 'جارٍ إنشاء نسخة الأمان…');
      const safety = await KTBackup.createSafetyBackup('before-restore');
      setBusy(btn, true, 'جارٍ الاستعادة…');
      const r = await KTBackup.restore(restoreParsed, { safety, fileName: restoreFileName });
      KTAttendance.forgetAll ? KTAttendance.forgetAll() : KTAttendance.discardPending();
      resetRestoreBox(); refreshAll(); render();
      toast(`تمت الاستعادة والتحقق: ${r.counts.students} مخدوم، ${r.counts.attendance} حضور`);
      /* بعد الاستعادة الكاملة: نسخة على جوجل درايف فورًا (لو الدرايف متظبط) */
      try { if (root.KTDrive && !root.KTDrive.autoDisabled && root.KTDrive.configured()) { const u = await root.KTDrive.upload('restore'); toast(u.status === 'verified' ? 'اترفعت نسخة من البيانات المستعادة على الدرايف' : u.status === 'unconfirmed' ? 'النسخة اتبعتت للدرايف بس مقدرتش أتأكد إنها وصلت' : u.status === 'failed' ? 'الاستعادة تمت، بس رفع النسخة على الدرايف فشل. جرب «ارفع دلوقتي»' : ''); } } catch (_) { /* تجاهل */ }
    } catch (e) {
      console.error(e); try { refreshAll(); } catch (_) { /* تجاهل */ }
      /* السبب لازم يظهر: في الكارت، وفي التنبيه نفسه — مش «فشلت» وبس */
      const reason = String(errText(e) || '').replace(/\s+/g, ' ').trim();
      const b = $('restoreBox');
      if (b) { b.hidden = false; b.insertAdjacentHTML('afterbegin', `<div class="pi-error"><b>فشلت الاستعادة.</b> ${esc(reason)}</div>`); }
      toast('فشلت الاستعادة — ' + (reason.length > 90 ? reason.slice(0, 90) + '…' : reason));
    } finally { busy = false; const b2 = $('rsApply'); if (b2) setBusy(b2, false); }
  }

  /* Muse row 287 (after the bridge's review): قسم مش في النسخة بيتكتب «مش في النسخة» بدل
     صفر — الصفر بيتقري «النسخة فيها صفر»، وده مش اللي المستخدم قصده. وكل قسم في بند لوحده
     عشان يبان على شاشة موبايل 360px بدل سطر طويل بيتكسر. */
  function backupPresence(backup) {
    if (backup && backup.present && typeof backup.present === 'object') return backup.present;
    const d = (backup && backup.data) || {};
    const out = {};
    Object.keys(RESTORE_LABELS).forEach(k => { out[k] = d[k] !== undefined; });
    /* التوزيعات مش مفتاح في data: بتتحسب من meetings[].segments. من غير السطر ده،
       نسخة قديمة من غير present كانت بتقول «مش في النسخة» على القسم اللي بيتمسح
       أوضح حاجة. */
    out.distributions = Array.isArray(d.meetings) && d.meetings.some(m => Array.isArray(m.segments) && m.segments.length > 0);
    return out;
  }

  function sectionLine(k, backupCounts, currentCounts, present) {
    const b = backupCounts || {}, c = currentCounts || {};
    const inCopy = present ? !!present[k] : Object.prototype.hasOwnProperty.call(b, k);
    const cur = c[k] === undefined ? 0 : c[k];
    return RESTORE_LABELS[k] + ': ' + (inCopy ? b[k] : 'مش في النسخة') + ' · حالتك الحالية: ' + cur;
  }

  function restoreSafetyRows(backup, currentCounts) {
    const present = backupPresence(backup);
    const counts = (backup && backup.counts) || {};
    return Object.keys(RESTORE_LABELS).map(k => sectionLine(k, counts, currentCounts, present));
  }

  function currentSectionRows(counts) {
    const c = counts || {};
    return Object.keys(RESTORE_LABELS).map(k => RESTORE_LABELS[k] + ': ' + (c[k] === undefined ? 0 : c[k]));
  }

  async function restoreSafety() {
    const rec = await KTBackup.getSafetyBackup();
    if (!rec) { toast('لا توجد نسخة أمان'); return; }
    const now = KTBackup.countsOf(KTData.state);
    const rows = restoreSafetyRows(rec.backup, now);
    if (!await askDialog({ title: 'استرجاع نسخة الأمان', message: `استرجاع نسخة الأمان المحفوظة بتاريخ ${fmtDateTime(rec.createdAt)}. كل قسم: اللي في النسخة، وحالتك الحالية جنبه.`, items: [...rows, 'سيتم حفظ حالتك الحالية كنسخة أمان جديدة أولًا.'], okText: 'استرجاع', cancelText: 'إلغاء', danger: true })) return;
    if (!await requireManagerIfSet('استرجاع نسخة الأمان', 'يستبدل هذا الإجراء بياناتك الحالية.')) return;
    try { await KTBackup.restoreSafetyBackup(); KTAttendance.forgetAll ? KTAttendance.forgetAll() : KTAttendance.discardPending(); refreshAll(); render(); toast('تم استرجاع نسخة الأمان'); }
    catch (e) { console.error(e); toast('تعذر الاسترجاع: ' + errText(e)); }
  }

  /* ===================== إعادة الضبط ===================== */
  async function resetData() {
    const before = KTBackup.countsOf(KTData.state);
    if (!await askDialog({ title: 'إعادة ضبط البيانات', message: 'سيتم حذف الاجتماعات والحضور والتوزيعات وأي تعديلات من هذا الجهاز، ثم تحميل البيانات الأولية للمخدومين والخدام (إن وُجد ملفها). اللي هيتأثر دلوقتي، قسم قسم:', items: [...currentSectionRows(before), 'لا يمكن التراجع إلا من نسخة احتياطية.', 'تُحفظ نسخة أمان داخل التطبيق قبل المسح ويمكن استرجاعها من هذه الصفحة.'], okText: 'متابعة', cancelText: 'إلغاء', danger: true })) return;
    if (!await requireManagerIfSet('إعادة ضبط البيانات', 'سيُحذف كل شيء بما فيه سجل التدقيق ورمز المدير.')) return;
    if (!await askDialog({ title: 'تأكيد أخير', message: 'هل صدّرت نسخة احتياطية قبل إعادة الضبط؟', okText: 'نعم، أعد الضبط', cancelText: 'إلغاء', danger: true })) return;
    try {
      await KTBackup.createSafetyBackup('before-reset');
      const r = await KTData.resetToInitial();
      KTAttendance.forgetAll ? KTAttendance.forgetAll() : KTAttendance.discardPending(); refreshAll(); render();
      toast(r.initialDataLoaded ? 'تمت إعادة البيانات الأولية' : 'تمت إعادة الضبط (لا يوجد ملف بيانات أولية، القوائم فارغة)');
    } catch (e) { console.error(e); refreshAll(); toast('تعذرت إعادة الضبط، لم يتغير شيء: ' + errText(e)); }
  }

  /* إصدار التطبيق من ميتا kt-version (نفس رقم نسخة الـ Service Worker، والبوابة بتتحقق من ده) */
  function shellVersion() {
    try { const m = document.querySelector('meta[name="kt-version"]'); return (m && m.getAttribute('content')) || '؟'; }
    catch (_) { return '؟'; }
  }

  /* ===================== حالة التخزين ===================== */
  /* diagnostics() بيقرا من السحابة. من غير نت الوعد ما بيخلصش خالص، فالكارت كان بيفضل فاضي
     بدل ما يقول الحقيقة. بنسابق الوعد بمؤقت، ولو عدّى بنقولها صريحة ونعرض اللي معانا من الجهاز. */
  /* بيرجّع {state, d}: state = 'offline' (المتصفح عارف إن مفيش نت)، أو 'unknown' (فيه نت بس
     السحابة ما ردّتش في الوقت)، أو 'ok'. الفرق مهم: «مش متاح بدون نت» على جهاز عنده نت كذبة. */
  let lastDiag = null;                       // آخر نتيجة وصلت، عشان إعادة الرسم ما تستناش تاني
  async function diagnosticsBounded(ms, onLate) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { state: 'offline', d: {} };
    if (lastDiag) return { state: 'ok', d: lastDiag };
    let timer;
    const real = Promise.resolve(KTData.diagnostics());
    const late = new Promise(res => { timer = setTimeout(() => res(undefined), ms); });
    try {
      const d = await Promise.race([real, late]);
      if (d === undefined) {
        /* الوعد الحقيقي لسه شغال: الكارت بيقول «مش معروف» دلوقتي، ولما يوصل بنرسمه فورًا.
           الجملة كانت بتوعد بتحديث ما بيجيش — دلوقتي بيجي. */
        real.then(r => { lastDiag = r || {}; try { if (onLate) onLate(); } catch (_) { } })
            .catch(() => { });
        return { state: 'unknown', d: {} };
      }
      lastDiag = d || {};
      return { state: 'ok', d: lastDiag };
    } catch (_) { return { state: 'unknown', d: {} }; }
    finally { clearTimeout(timer); }
  }

  async function renderStorageInfo() {
    const box = $('storageInfo'); if (!box) return;
    const diag = await diagnosticsBounded(2500, () => { if ($('storageInfo')) renderStorageInfo(); });
    const noNet = diag.state === 'offline';
    const unknown = diag.state === 'unknown';
    const d = diag.d || {};
    const mig = d.migration || {};
    const migText = { complete: 'اكتمل (من البيانات القديمة)', 'fresh-install': 'تثبيت جديد', 'skipped-existing-db': 'لم يلزم (القاعدة تحتوي بيانات)', 'legacy-invalid': 'تعذر — حُفظت نسخة من القديمة', 'verification-failed': 'فشل التحقق', 'in-progress': 'غير مكتمل' }[mig.status] || 'غير معروف';
    const sw = 'serviceWorker' in navigator && navigator.serviceWorker.controller;
    const c = d.counts || {};
    const cur = KTData.state;
    const head = noNet ? [
      ['حالة السحابة', '<span class="bad-dot">● مش متاح بدون نت</span> — تفاصيل المزامنة بترجع أول ما النت يرجع'],
    ] : unknown ? [
      ['حالة السحابة', '<span class="bad-dot">● مش معروف دلوقتي</span> — السحابة ما ردّتش، والتفاصيل هتظهر لوحدها لما ترد'],
    ] : [
      /* «السحابة» مش «مخزن الجهاز»: الاتصال بيتقاس بجلسة حقيقية وبآخر محاولة إرسال، مش بفتح
         قاعدة الجهاز. الكارت كان بيقول «متصلة» والشريط تحته بيقول «مستني النت» في نفس اللحظة. */
      ['حالة السحابة', (d.session && !d.lastErrorText)
        ? '<span class="ok-dot">● متصلة</span>'
        : '<span class="bad-dot">● غير متصلة</span>' + (d.lastErrorText ? ' — ' + esc(String(d.lastErrorText).slice(0, 90)) : (d.session ? '' : ' — مفيش جلسة'))],
      ['مخزن الجهاز', d.connected ? '● متاح' : '<span class="bad-dot">● غير متاح</span>'],
      ['آخر محاولة إرسال', d.lastAttemptAt ? esc(fmtDateTime(d.lastAttemptAt)) + (d.pendingReason ? ' — ' + esc(d.pendingReason) : '') : 'لسه ما اتبعتش'],
      ['آخر حفظ', esc(fmtDateTime(d.lastSave))],
      ['آخر نسخة احتياطية', d.lastBackup ? esc(fmtDateTime(d.lastBackup.at)) : 'لم تُنشأ بعد']
    ];
    const restAll = [
      ['نوع التخزين', 'سحابي (Supabase): مشترك بين كل الخدام'],
      ['إصدار بيانات التطبيق', d.dataVersion],
      ['حالة الترحيل', esc(migText) + (mig.at ? ' · ' + esc(fmtDateTime(mig.at)) : '')],
      ['حجم القاعدة التقريبي', d.storage ? fmtBytes(d.storage.usage) : 'غير متاح'],
      ['المخدومون', c.students != null ? c.students : cur.students.length], ['الخدام', c.servants != null ? c.servants : cur.servants.length],
      ['الاجتماعات', c.meetings != null ? c.meetings : cur.meetings.length], ['سجلات الحضور', c.attendance != null ? c.attendance : cur.attendance.length],
      ['إصدار التطبيق', '<span id="appVersion" dir="ltr">' + esc(shellVersion()) + '</span>'],
      ['وضع التطبيق', (root.ktIsStandalone && root.ktIsStandalone()) ? 'مثبّت' : 'متصفح'],
      ['العمل بدون إنترنت', '<span id="offStatus">' + (sw ? 'جارٍ الفحص…' : 'مش جاهز') + '</span>']
    ];
    /* من غير نت، الصفوف اللي بتيجي من diagnostics بتتشال بدل ما تعرض «غير معروف» كأنه قيمة */
    const DIAG_ROWS = ['نوع التخزين', 'إصدار بيانات التطبيق', 'حالة الترحيل', 'حجم القاعدة التقريبي'];
    const rest = (noNet || unknown) ? restAll.filter(r => !DIAG_ROWS.includes(r[0])) : restAll;
    const infoRow = r => `<div><dt>${r[0]}</dt><dd>${r[1]}</dd></div>`;
    /* اللي فتح «تفاصيل» يلاقيها مفتوحة بعد إعادة الرسم: الرد المتأخر كان بيقفلها تحته */
    const wasOpen = box.querySelector('details.set-more') ? box.querySelector('details.set-more').open : null;
    /* اللي فتح «تفاصيل» يلاقيها مفتوحة بعد إعادة الرسم: الرد المتأخر كان بيقفلها تحته */
    box.innerHTML = head.map(infoRow).join('') +
      '<details class="set-more"><summary>تفاصيل</summary><dl class="info-list">' + rest.map(infoRow).join('') + '</dl></details>';
    if (wasOpen !== null) { const det = box.querySelector('details.set-more'); if (det) det.open = wasOpen; }
    if (root.KTOffline) {
      if (sw) root.KTOffline.fill($('offStatus'));
      /* المساحة ونتيجة طلب التخزين الدائم: الرقم من المتصفح، والرفض بيتقال زي ما هو */
      try {
        root.KTOffline.refreshStorage().then(r => {
          const el = $('offStatus');
          const line = root.KTOffline.storageLine();
          if (el && line && r && r.estimate) el.insertAdjacentHTML('afterend', '<div class="off-storage">' + esc(line) + '</div>');
        });
      } catch (_) { }
    }
    /* نسخة الـ SW الشغال فعلًا (مش بس نسخة الصفحة): الفرق بينهم هو سبب الشاشات القديمة */
    if (sw && navigator.serviceWorker && navigator.serviceWorker.controller) {
      const onMsg = e => {
        if (!e.data || e.data.type !== 'kt-status') return;
        navigator.serviceWorker.removeEventListener('message', onMsg);
        const el = $('appVersion');
        if (el && e.data.version && e.data.version !== shellVersion()) el.textContent = shellVersion() + ' · العامل: ' + e.data.version;
      };
      if (!renderStorageInfo.swBound) { renderStorageInfo.swBound = true; navigator.serviceWorker.addEventListener('message', onMsg); }
      try { navigator.serviceWorker.controller.postMessage({ type: 'kt-status' }); } catch (_) { }
    }
    const safety = d.safetyBackup;
    const row = $('safetyRow');
    if (row) { row.hidden = !safety; if (safety) $('safetyInfo').textContent = `آخر نسخة أمان: ${fmtDateTime(safety.createdAt)} (${safety.reason === 'before-restore' ? 'قبل استعادة' : safety.reason === 'before-reset' ? 'قبل إعادة ضبط' : safety.reason === 'before-people-replace' ? 'قبل استبدال الأشخاص' : 'تلقائية'})`; }
  }
  /* ===================== تعديلات رفضها السيرفر =====================
     العملية اللي السيرفر بيرفضها بشكل دائم مش هتنجح بإعادة المحاولة، بس مش بنرميها:
     بتظهر هنا بالسبب بكلام السيرفر، والمستخدم يقرر «حاول تاني» أو «تجاهل».
     مفيش إعادة فتح بضغطة واحدة من هنا: إعادة الفتح إجراء مدير وله سبب (I43). */
  /* ===================== المسودات المحفوظة على الجهاز =====================
     المسودة بتفضل بعد تسجيل الخروج (استثناء مكتوب في INVARIANTS)، فالمستخدم لازم يشوفها ويعرف
     يمسحها بنفسه. القائمة بتقول نوع المسودة وعمرها، والمسح هنا قراره هو. */
  const DRAFT_KIND_LABEL = { exam: 'امتحان', distribution: 'توزيعة اجتماع', scores: 'درجات مسابقة', attendance: 'تسجيل حضور' };
  function draftAge(at) {
    const t = Date.parse(at || '');
    if (!isFinite(t)) return '';
    const m = Math.floor((Date.now() - t) / 60000);
    if (m < 1) return 'من دلوقتي';
    if (m < 60) return 'من ' + m + ' دقيقة';
    const h = Math.floor(m / 60);
    if (h < 24) return 'من ' + h + ' ساعة';
    const d = Math.floor(h / 24);
    return d === 1 ? 'من يوم' : 'من ' + d + ' يوم';
  }
  function renderDraftsCard() {
    const box = $('draftsCard'); if (!box) return;
    const items = (root.KTDrafts && typeof root.KTDrafts.list === 'function') ? root.KTDrafts.list() : [];
    /* مسودة قديمة ما اتحوّلتش (الكتابة الجديدة فشلت): بتتعرض هنا كمان، وما بتتمسحش لوحدها */
    let legacy = 0, legacyBlocked = [];
    try { legacy = (root.KTDrafts && typeof root.KTDrafts.legacyLeft === 'function') ? root.KTDrafts.legacyLeft() : 0; } catch (_) { legacy = 0; }
    try { legacyBlocked = (root.KTDrafts && typeof root.KTDrafts.legacyBlocked === 'function') ? root.KTDrafts.legacyBlocked() : []; } catch (_) { legacyBlocked = []; }
    if (!items.length && !legacy) { box.hidden = true; box.innerHTML = ''; return; }
    box.hidden = false;
    box.innerHTML = '<div class="settings-card nobox"><div class="settings-icon" aria-hidden="true">' +
      '<svg class="ico" aria-hidden="true" focusable="false"><use href="#i-clipboard"/></svg></div><div>' +
      '<h3>مسودات محفوظة على الجهاز</h3>' +
      '<p>شغل كتبته ولسه ما اتحفظش. محفوظ على الجهاز ده بس، وبيفضل بعد تسجيل الخروج. بيتشال لما تحفظ بنجاح أو لما تمسحه بنفسك.</p>' +
      '<ul class="draft-list">' + items.map(d =>
        '<li>' + esc(DRAFT_KIND_LABEL[d.kind] || d.kind) + (d.id && d.id !== 'new' ? ' — ' + esc(String(d.id)) : ' — جديد') +
        ' <small>' + esc(draftAge(d.at)) + '</small></li>').join('') +
        (legacy ? '<li>مسودة امتحان قديمة على الجهاز <small>' + (legacyBlocked.length ? 'أقدم من المسودة المحفوظة لنفس الامتحان — ما اتنقلتش، وما اتمسحتش' : 'لسه ما اتنقلتش للحساب — هتتحول أول ما الحساب يفتح، وما بتتمسحش لوحدها') + '</small></li>' : '') + '</ul>' +
      '<div class="lk-actions"><button type="button" class="secondary-btn" id="draftsClearAll">امسح كل المسودات</button></div>' +
      '</div></div>';
    const b = $('draftsClearAll');
    if (b) b.addEventListener('click', async () => {
      /* العدد اللي بيتقال هو العدد اللي بيتمسح فعلاً: مسودات المخزن + المسودات القديمة */
      const n = (root.KTDrafts.list() || []).length + (typeof root.KTDrafts.legacyLeft === 'function' ? root.KTDrafts.legacyLeft() : 0);
      const yes = root.askDialog ? await askDialog({ title: 'مسح المسودات', message: 'هتتمسح ' + n + ' مسودة من على الجهاز ده نهائيًا، واللي كتبته فيها مش هيرجع.', okText: 'امسح', cancelText: 'إلغاء', danger: true }) : confirm('امسح كل المسودات؟');
      if (!yes) return;
      root.KTDrafts.clearAll();
      /* المسودة القديمة جزء من «كل المسودات»: لو فضلت، الكارت بيفضل ظاهر والرسالة بتكدب */
      if (typeof root.KTDrafts.clearLegacy === 'function') root.KTDrafts.clearLegacy();
      renderDraftsCard();
      toast('اتمسحت المسودات');
    });
  }

  async function renderRejectedCard() {
    const box = $('rejectedCard'); if (!box) return;
    const list = (root.KTData && typeof root.KTData.rejectedInfo === 'function') ? root.KTData.rejectedInfo() : [];
    /* شغل قديم على الجهاز من غير حساب: بيتعرض هنا، وما بيتبعتش، وما بيتمسحش */
    let info = null;
    try { info = (root.KTData && typeof root.KTData.pendingInfo === 'function') ? root.KTData.pendingInfo() : null; } catch (_) { info = null; }
    const legacy = info ? info.legacy : null;
    const corruptKeys = (info && info.corruptKeys) || [];
    const icon = '<div class="settings-icon" aria-hidden="true">' +
      '<svg class="ico" aria-hidden="true" focusable="false"><use href="#i-alert"/></svg></div><div>';
    /* نسخة الطابور التالف: بتتعرض بعد إعادة التحميل كمان (من التخزين، مش من الذاكرة)،
       وليها طريقين: تنزيلها أو مسحها بقرار المستخدم. */
    const inPlace = !!(info && info.corrupt && info.corrupt.keptInPlace);
    const corruptBlock = (inPlace || corruptKeys.length)
      ? '<div class="settings-card nobox">' + icon +
        '<h3>طابور محفوظ على الجهاز اتلف</h3>' +
        '<p>' + (inPlace
          ? 'الطابور اتلف، ومقدرناش نحفظ نسخة منه — البايتات لسه في مكانها، والحفظ الجديد واقف لحد ما تقرر. نزّلها لو محتاج تراجعها، أو امسحها عشان الحفظ يرجع شغال.'
          : 'الطابور اتلف، والنسخة الأصلية محفوظة جانبًا' + (corruptKeys.length ? ' (' + corruptKeys.length + (corruptKeys.length === 1 ? ' نسخة' : ' نسخ') + ')' : '') + '. نزّلها لو محتاج تراجعها، أو امسحها لو مش محتاجها.') +
        '</p><div class="lk-actions">' +
          (inPlace
            ? '<button type="button" class="secondary-btn" data-corrupt-inplace-export="1">نزّل البايتات</button><button type="button" class="secondary-btn" data-corrupt-inplace-clear="1">امسحها</button>'
            : '<button type="button" class="secondary-btn" data-corrupt-export="1">نزّل النسخة</button><button type="button" class="secondary-btn" data-corrupt-clear="1">امسحها</button>') +
        '</div></div>'
      : '';
    /* الطابور غير المربوط بحساب: ما بيترفعش لوحده أبدًا، فمالوش معنى نقول «سجّل دخول».
       الطريقين: تصديره لملف، أو مسحه بقرار صريح. */
    const legacyBlock = (legacy && (legacy.count || legacy.corrupt || legacy.copies))
      ? '<div class="settings-card nobox">' + icon +
        '<h3>شغل قديم على الجهاز مش مربوط بحساب</h3>' +
        '<p>' + (legacy.corrupt
          ? 'فيه طابور قديم على الجهاز مش مربوط بحساب ومش مقروء، ومحفوظ زي ما هو.'
          : (legacy.count
              ? 'فيه ' + legacy.count + (legacy.count === 1 ? ' تعديل قديم' : ' تعديلات قديمة') + ' على الجهاز من غير حساب. الطابور ده مش بيترفع تلقائيًا لأي حساب. صدّره لملف لو محتاج بياناته، أو امسحه.'
              : 'مفيش طابور قديم مقروء، بس فيه نسخ تالفة منه محفوظة على الجهاز. نزّلها لو محتاج تراجعها، أو امسحها.')) +
        (legacy.copies ? ' وفيه كمان ' + legacy.copies + (legacy.copies === 1 ? ' نسخة تالفة' : ' نسخ تالفة') + ' من الطابور ده محفوظة جانبًا.' : '') +
        '</p><div class="lk-actions">' +
          '<button type="button" class="secondary-btn" data-legacy-export="1">صدّره</button>' +
          '<button type="button" class="secondary-btn" data-legacy-clear="1">امسحه</button>' +
        '</div></div>'
      : '';
    box.hidden = !list.length && !legacyBlock && !corruptBlock;
    if (box.hidden) { box.innerHTML = ''; return; }
    const rows = list.map(r => {
      /* صف تعارض: المستخدم لازم يشوف نسخة الطرف التاني قبل ما يقرر — مش بس إن فيه تعارض */
      if (r && r.kind === 'conflict') {
        const c = r.conflict || {};
        const diff = (root.KTData && typeof root.KTData.conflictDiff === 'function') ? root.KTData.conflictDiff(r) : [];
        /* السيرفر ما بيبعتش اسم اللي عدّل، فـ«عدّله حد تاني» كانت بتسمّي فاعل مش موجود.
           بنقول الحقيقة: الصف اتغيّر على السيرفر وامتى، والاسم بس لو السيرفر بعته فعلًا. */
        const head = '<b>' + esc(r.label || 'تعديل') + '</b>' +
          (c.who ? '<span class="cf-who">عدّله ' + esc(c.who) + (c.at ? ' · ' + esc(fmtDateTime(c.at)) : '') + '</span>'
                 : (c.at ? '<span class="cf-who">اتغيّر على السيرفر · ' + esc(fmtDateTime(c.at)) + '</span>' : ''));
        /* السبب بيقول شكل التعارض: حقل مختلف، أو نسخة السيرفر فيها حقول مش في نسختك، أو الصف اتغيّر
           بعد ما شفته وقبل ما تمسحه. التلاتة لازم يتقالوا بكلام مختلف، وإلا المستخدم يقرر وهو مش فاهم. */
        const why = c.why || '';
        const gone = why === 'deleted-on-another-device';
        /* الصف اللي اتمسح على جهاز تاني: السبب فوقه بيقول الحقيقة كاملة (اتمسح، والتعديل ما
           اتحفظش، والصف ما رجعش). مفيش سطر بيقول لمين يروح — مدير النظام هو اللي بيسترجع،
           فجملة «كلّم أمين الخدمة» كانت بتلفّه لنفسه. */
        const note = why === 'missing-keys'
          ? '<p class="cf-empty">الحفظ كان هيشيلها، فاتوقف لحد ما تقرر.</p>'
          : (why === 'edited-after-delete'
              ? '<p class="cf-empty">الصف اتغيّر بعد آخر نسخة عندك، فما اتمسحش.</p>'
              : '');
        /* الحقول اللي اتغيرت بلغتها + الطريق: الزرارين صغيرين، والكارت بيوتر. */
        /* في حالة الصف الممسوح مفيش «خلّي نسختي» أصلًا، فجملة «دوس خلّي نسختي» كانت
           بتوعد بزرار مش موجود — وده اللي خلى I476 يشوف retry في الكارت. */
        const lead = (diff.length && !gone && why !== 'missing-keys' && why !== 'edited-after-delete')
          ? '<p class="cf-empty">الحقول دي اتغيرت على السيرفر بعد آخر نسخة عندك: ' + esc(diff.map(x => x.label).join('، ')) + '. دوس «خلّي نسختي» لو تعديلك هو الصح.</p>'
          : '';
        /* حالة «اتمسح على جهاز تاني»: عمود واحد بنسخته هو — مفيش «نسخته» تعرض. */
        const mineOnly = gone && diff.length
          ? '<table class="cf-table cf-mine-only"><thead><tr><th></th><th>اللي كان هيتحفظ من عندك</th></tr></thead><tbody>' +
            diff.map(x => '<tr><th>' + esc(x.label) + '</th><td class="cf-mine">' + esc(x.mine) + '</td></tr>').join('') +
            '</tbody></table>'
          : '';
        const table = gone ? (note + lead + mineOnly) : (note + lead + (diff.length
          ? '<table class="cf-table"><thead><tr><th></th><th>نسختك</th><th>نسخته</th></tr></thead><tbody>' +
            diff.map(x => '<tr><th>' + esc(x.label) + '</th><td class="cf-mine">' + esc(x.mine) + '</td><td class="cf-theirs">' + esc(x.theirs) + '</td></tr>').join('') +
            '</tbody></table>'
          : ''));
        return '<div class="rj-row is-conflict">' +
          '<div class="rj-main">' + head + '<p>' + esc(r.reason || 'حد تاني عدّل نفس الحقل.') + '</p>' + table +
          '<span class="rj-at">' + esc(fmtDateTime(r.at)) + '</span></div>' +
          '<div class="rj-actions">' +
            (gone
              ? '<button type="button" class="secondary-btn" data-rj-drop="' + esc(r.id) + '">تمام</button>'
              : '<button type="button" class="primary-btn" data-rj-retry="' + esc(r.id) + '">خلّي نسختي</button>' +
                '<button type="button" class="secondary-btn" data-rj-drop="' + esc(r.id) + '">خلّي نسخته</button>') +
          '</div>' +
        '</div>';
      }
      return '<div class="rj-row">' +
        '<div class="rj-main"><b>' + esc(r.label || 'تعديل') + '</b>' +
        '<p>' + esc(r.reason || 'السيرفر رفض التعديل.') + '</p>' +
        '<span class="rj-at">' + esc(fmtDateTime(r.at)) + '</span></div>' +
        '<div class="rj-actions">' +
          '<button type="button" class="primary-btn" data-rj-retry="' + esc(r.id) + '">حاول تاني</button>' +
          '<button type="button" class="secondary-btn" data-rj-drop="' + esc(r.id) + '">تجاهل</button>' +
        '</div>' +
      '</div>';
    }).join('');
    box.innerHTML = corruptBlock + legacyBlock + (list.length ? '<div class="settings-card nobox"><div class="settings-icon" aria-hidden="true">' +
      '<svg class="ico" aria-hidden="true" focusable="false"><use href="#i-alert"/></svg></div><div>' +
      '<h3>' + (list.some(r => r && r.kind === 'conflict') ? 'تعديلات محتاجة قرارك' : 'تعديلات رفضها السيرفر') + '</h3>' +
      '<p>' + (() => {
        const isConflict = r => !!r && r.kind === 'conflict';
        /* «كل صف تحت بيوريك نسختك ونسخته — اختر واحد» وعد مش صحيح في حالة الصف اللي اتمسح
           على جهاز تاني: مفيش نسخة تانية تعرض، ومفيش اختيار — فيه «تمام» بس. الجملة بقت
           تتبع اللي في القائمة فعلًا. */
        const choosable = list.some(r => isConflict(r) && (r.conflict || {}).why !== 'deleted-on-another-device');
        const allGone = list.some(isConflict) && !choosable;
        if (choosable) return 'فيه تعديلات حد تاني عدّل نفس حقولها. كل صف تحت بيوريك نسختك ونسخته — اختر واحد، والقرار بيتنفّذ على طول.';
        if (allGone) return 'الصفوف دي اتمسحت على جهاز تاني. شوف اللي كان هيتحفظ من عندك تحت، وبعدين دوس «تمام» لو مش محتاجه.';
        return 'التعديل ده مش هيتحفظ مهما استنينا. «حاول تاني» يبعته مرة كمان، و«تجاهل» يشيله من القائمة.';
      })() + '</p>' +
      droppedNote() +
      '</div></div>' + rows : '');
  }

  /* «شوف السبب» في شريط الحفظ بيوصل هنا: بنزّل على كارت «تعديلات محتاجة قرارك» نفسه وناخده
     التركيز، بدل ما المستخدم يوصل الإعدادات ويدوّر على القسم. الكارت بيترسم بعد رندر الشاشة
     (وممكن الشاشة تكون لسه بتحمّل ملفاتها)، فبنحاول لحد ما يبقى ظاهر — بحد أقصى ~3 ثواني. */
  function focusRejected(tries) {
    tries = tries || 0;
    const box = $('rejectedCard');
    if (box && !box.hidden && box.offsetHeight > 0) {
      try { if (!box.hasAttribute('tabindex')) box.setAttribute('tabindex', '-1'); } catch (_) { }
      try { box.scrollIntoView({ block: 'start', behavior: 'auto' }); } catch (_) { try { box.scrollIntoView(); } catch (e2) { } }
      try { box.focus({ preventScroll: true }); } catch (_) { try { box.focus(); } catch (e3) { } }
      return true;
    }
    if (tries > 40) return false;
    const again = () => setTimeout(() => focusRejected(tries + 1), 80);
    if (tries === 0) {
      try { Promise.resolve(renderRejectedCard()).then(again, again); } catch (_) { again(); }
      try {
        if (root.KTLoad && root.KTLoad.need) { Promise.resolve(root.KTLoad.need('settings')).then(again, again); return false; }
      } catch (_) { }
      return false;
    }
    again();
    return false;
  }

  /* القائمة بتشيل الأقدم لما تتملي — لازم يتقال، ما ينفعش يختفي شغل في صمت */
  function droppedNote() {
    let n = 0;
    try { n = (root.KTData && typeof root.KTData.rejectedDropped === 'function') ? root.KTData.rejectedDropped() : 0; } catch (_) { n = 0; }
    if (!n) return '';
    return '<p class="rj-dropped">وفيه ' + n + (n === 1 ? ' تعديل قديم اتشال' : ' تعديلات قديمة اتشالوا') + ' من القائمة لأنها وصلت لحدها الأقصى.</p>';
  }

  /* تنزيل نص جاهز كملف: بيستخدم download بتاع التطبيق لو موجود، وإلا لينك مباشر */
  function saveText(name, text) {
    /* تصدير الطابور فيه صفوف مخدومين: نفس حارس التصدير بتاع باقي المسارات */
    if (!(root.KTRole && root.KTRole.guardExport())) return;
    try {
      if ('function' === typeof root.download) return root.download(name, text, 'application/json;charset=utf-8');
    } catch (_) { /* نكمّل بالطريقة اليدوية */ }
    try {
      const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => { try { URL.revokeObjectURL(a.href); } catch (_) { } }, 2000);
    } catch (_) { toast('تعذر تنزيل الملف'); }
  }
  async function onRejectedClick(e) {
    /* مسارات الطابور التالف والقديم: تنزيل أو مسح بقرار صريح، مفيش مسح صامت */
    const ci = e.target.closest('[data-corrupt-inplace-export],[data-corrupt-inplace-clear]');
    if (ci) {
      if (!(root.KTRole && root.KTRole.guardExport())) return;
      if (ci.hasAttribute('data-corrupt-inplace-export')) {
        const raw = root.KTData.blockedRaw();
        if (!raw) { toast('مفيش بايتات محفوظة'); return; }
        saveText('khedmet-corrupt-queue-inplace-' + Date.now() + '.txt', raw);
        return;
      }
      const ok = await root.askDialog({
        title: 'مسح الطابور التالف', message: 'البايتات اللي في مكانها هتتشال نهائيًا، والحفظ هيرجع شغال. نزّلها الأول لو ممكن تحتاجها.',
        okText: 'امسحها', cancelText: 'رجوع', danger: true,
      });
      if (!ok) return;
      /* لو البايتات مش تالفة الدالة بترفض المسح — والتوست لازم يقول اللي حصل فعلًا */
      const removed = root.KTData.discardCorruptInPlace();
      toast(removed ? 'اتمسحت البايتات التالفة' : 'الطابور سليم — ممسحناهوش');
      renderRejectedCard();
      renderDraftsCard();
      return;
    }
    const ce = e.target.closest('[data-corrupt-export],[data-corrupt-clear]');
    if (ce) {
      if (!(root.KTRole && root.KTRole.guardExport())) return;
      const keys = (root.KTData && root.KTData.corruptKeys) ? root.KTData.corruptKeys() : [];
      if (ce.hasAttribute('data-corrupt-export')) {
        const dump = keys.map(k => ({ key: k, raw: root.KTData.readCorrupt(k) }));
        if (!dump.length) { toast('مفيش نسخة محفوظة'); return; }
        saveText('khedmet-corrupt-queue-' + Date.now() + '.json', JSON.stringify(dump, null, 2));
        return;
      }
      const ok = await root.askDialog({
        title: 'مسح الطابور التالف', message: 'النسخة المحفوظة جانبًا هتتشال من الجهاز نهائيًا. نزّلها الأول لو ممكن تحتاجها.',
        okText: 'امسحها', cancelText: 'رجوع', danger: true,
      });
      if (!ok) return;
      root.KTData.clearCorrupt(keys, { userAsked: true });   /* المستخدم أكّد المسح في الحوار */
      toast('اتمسحت النسخة التالفة');
      renderRejectedCard();
      renderDraftsCard();
      return;
    }
    const le = e.target.closest('[data-legacy-export],[data-legacy-clear]');
    if (le) {
      if (!(root.KTRole && root.KTRole.guardExport())) return;
      const raw = (() => { try { return localStorage.getItem('kt-pending-writes-v1'); } catch (_) { return null; } })();
      const copyKeys = (root.KTData && root.KTData.legacyCorruptKeys) ? root.KTData.legacyCorruptKeys() : [];
      if (le.hasAttribute('data-legacy-export')) {
        if (!raw && !copyKeys.length) { toast('مفيش شغل قديم على الجهاز'); return; }
        const dump = { queue: raw, corruptCopies: copyKeys.map(k => ({ key: k, raw: root.KTData.readCorrupt(k) })) };
        saveText('khedmet-old-queue-' + Date.now() + '.json', JSON.stringify(dump, null, 2));
        return;
      }
      const ok = await root.askDialog({
        title: 'مسح الشغل القديم', message: 'الطابور القديم اللي مش مربوط بحساب هيتشال من الجهاز نهائيًا. صدّره الأول لو محتاج بياناته.',
        okText: 'امسحه', cancelText: 'رجوع', danger: true,
      });
      if (!ok) return;
      const gone = root.KTData.clearLegacyQueue();
      toast(gone.hadRaw || gone.copies ? 'اتمسح الشغل القديم' : 'مفيش شغل قديم يتمسح');
      renderRejectedCard();
      renderDraftsCard();
      return;
    }
    const t = e.target.closest('[data-rj-retry],[data-rj-drop]'); if (!t) return;
    const retryId = t.getAttribute('data-rj-retry');
    const dropId = t.getAttribute('data-rj-drop');
    if (retryId) {
      setBusy(t, true, 'جارٍ المحاولة…');
      try {
        const r = await root.KTData.retryRejected([retryId]);
        if (r && r.notStored) toast('مفيش مساحة على الجهاز — التعديل في الذاكرة بس، مش محفوظ');
        else if (r && r.ok && !r.rejected) toast('تم إرسال التعديل');
        else if (r && r.kind === 'auth') toast('انتهت الجلسة — سجّل دخولك');
        else if (r && r.kind === 'permanent') toast('السيرفر رفضه تاني — السبب ظاهر في القائمة');
        else toast('لسه مفيش نت — التعديل رجع للطابور');
      } catch (err) { toast(errText(err)); }
      setBusy(t, false);
      renderRejectedCard();
      renderDraftsCard();
      return;
    }
    if (dropId) {
      const ok = await root.askDialog({
        title: 'تجاهل التعديل المرفوض',
        message: 'التعديل ده هيتشال من القائمة نهائيًا، ومش هيتحفظ على السيرفر.',
        items: ['لو التعديل مهم، اقفله من الشاشة الأصلية بعد ما تعرف سبب الرفض.'],
        okText: 'تجاهل', cancelText: 'رجوع', danger: true
      });
      if (!ok) return;
      root.KTData.dropRejected([dropId]);
      renderRejectedCard();
      renderDraftsCard();
      toast('تم تجاهل التعديل');
    }
  }

  /* إجراءات تستبدل كل البيانات (استعادة/إعادة ضبط) تتطلب رمز المدير إن كان مضبوطًا، حتى لا تُستعمل لتجاوز قفل الاجتماعات المُنهاة */
  /* إجراءات تستبدل كل البيانات: الرمز لو مضبوط، وإلا تأكيد بكتابة كلمة — مفيش إجراء بيتقفل بسبب رمز مش مضبوط */
  async function requireManagerIfSet(title, message) {
    if (KTManager.isConfigured()) {
      return !!(await KTManager.prompt({ title: 'رمز المدير مطلوب — ' + title, message, okText: 'متابعة', danger: true }));
    }
    const v = await askForm({
      title: title, message: message + '\n\nمفيش رمز مدير مضبوط، فالتأكيد بكتابة الكلمة.',
      okText: 'متابعة', danger: true,
      fields: [{ name: 'confirm', label: 'اكتب «تأكيد» للمتابعة', type: 'text', required: true, maxLength: 20 }],
      validate: x => (String(x.confirm || '').trim() === 'تأكيد' ? null : 'اكتب كلمة «تأكيد» زي ما هي.')
    });
    return !!v;
  }

  /* ---------- بطاقة رمز المدير ---------- */
  function renderPinCard() {
    const card = $('pinCard'); if (!card) return;
    const set = KTManager.isConfigured();
    card.innerHTML = `<div class="settings-card nobox"><div class="settings-icon" aria-hidden="true"><svg class="ico" aria-hidden="true" focusable="false"><use href="#i-shield"/></svg></div><div><h3>رمز المدير (PIN)</h3>
      <p>${set ? 'مضبوط. يُطلب في استعادة البيانات وإعادة ضبطها، وفي اعتماد السجلات القديمة. مش مطلوب لفتح اجتماع مُنهى: ده صلاحية أمين الخدمة.' : 'غير مضبوط — اختياري. الإجراءات الحساسة بتتأكد بكتابة كلمة تأكيد بدل الرمز.'}</p></div>
      <div class="pin-actions"><button class="primary-btn" id="pinActionBtn">${set ? 'تغيير الرمز' : 'ضبط رمز المدير (اختياري)'}</button>${set ? '<button class="secondary-btn" id="pinRemoveBtn">إزالة الرمز</button>' : ''}</div></div>`;
    $('pinActionBtn').addEventListener('click', set ? changePin : setupPin);
    if (set) $('pinRemoveBtn').addEventListener('click', removePin);
  }
  /* إزالة الرمز: يتطلب الرمز الحالي نفسه، وما بيمسحش أي بيانات تانية */
  async function removePin() {
    const v = await KTManager.prompt({
      title: 'إزالة رمز المدير', message: 'اكتب الرمز الحالي لتأكيد الإزالة.',
      items: ['بعد الإزالة مش هيتم طلبه تاني، والاستعادة وإعادة الضبط هيبقى تأكيدها بكتابة كلمة.'],
      okText: 'إزالة الرمز', danger: true
    });
    if (!v) return;
    delete KTData.state.settings.managerPin;
    if (!await trySave()) { toast('تعذر حفظ التغيير'); return; }
    toast('تمت إزالة رمز المدير');
    renderPinCard();
  }
  const PIN_HINT = 'من ' + KTManager.MIN_LEN + ' إلى ' + KTManager.MAX_LEN + ' رقمًا.';
  async function setupPin() {
    const v = await askForm({ title: 'ضبط رمز المدير', message: 'اختر رمزًا لن تنساه؛ لا يمكن استرجاعه. لا يُحفظ الرمز نفسه، فقط بصمة مشتقة منه.', okText: 'حفظ الرمز',
      fields: [{ name: 'p1', label: 'الرمز الجديد', type: 'password', required: true, inputMode: 'numeric', maxLength: 12, hint: PIN_HINT }, { name: 'p2', label: 'تأكيد الرمز', type: 'password', required: true, inputMode: 'numeric', maxLength: 12 }],
      validate: x => KTManager.formatError(x.p1) || (KTManager.normalizePin(x.p1) !== KTManager.normalizePin(x.p2) ? 'الرمزان غير متطابقين.' : null) });
    if (!v) return;
    try { await KTManager.setup(v.p1); toast('تم ضبط رمز المدير'); } catch (e) { toast(e.message || 'تعذر ضبط الرمز'); }
    renderPinCard();
  }
  async function changePin() {
    const v = await askForm({ title: 'تغيير رمز المدير', message: 'يلزم إدخال الرمز الحالي أولًا.', okText: 'تغيير',
      fields: [{ name: 'old', label: 'الرمز الحالي', type: 'password', required: true, inputMode: 'numeric', maxLength: 12 }, { name: 'p1', label: 'الرمز الجديد', type: 'password', required: true, inputMode: 'numeric', maxLength: 12, hint: PIN_HINT }, { name: 'p2', label: 'تأكيد الرمز الجديد', type: 'password', required: true, inputMode: 'numeric', maxLength: 12 }],
      validate: async x => { const cur = await KTManager.verify(x.old); if (!cur.ok) return KTManager.verifyMessage(cur); return KTManager.formatError(x.p1) || (KTManager.normalizePin(x.p1) !== KTManager.normalizePin(x.p2) ? 'الرمزان غير متطابقين.' : null); } });
    if (!v) return;
    try { await KTManager.change(v.old, v.p1); toast('تم تغيير رمز المدير'); } catch (e) { toast(e.message || 'تعذر تغيير الرمز'); }
    renderPinCard();
  }

  /* v2.3: لا يوجد رقم «واتساب خادم مرسل». اختيار الخادم المسؤول وقوالب الرسائل في birthday-ui.js. */
  function render() { renderPinCard(); renderRejectedCard().catch(e => console.warn(e)); try { renderDraftsCard(); } catch (e) { console.warn(e); } /* حسابات الخدام ونشاطهم: كانوا بيترسموا على ضغطة في القائمة بس، فالوصول من رابط/إعادة تحميل كان بيسيب كارت فاضي */ try { if (root.KTTeamUI && root.KTTeamUI.renderAll) root.KTTeamUI.renderAll(); } catch (e) { console.warn(e); } if (root.KTBirthdayUI) root.KTBirthdayUI.refresh(); renderStorageInfo().catch(e => console.warn(e)); try { if (root.KTDataHub) root.KTDataHub.render().catch(() => { }); } catch (_) { /* القسم يرسم نفسه */ } }

  function wire() {
    $('exportServantsBtn').addEventListener('click', () => exportPeople('servants'));
    $('exportStudentsBtn').addEventListener('click', () => exportPeople('students'));
    $('exportPeopleBothBtn').addEventListener('click', () => exportPeople('both'));
    $('peopleImportInput').addEventListener('change', onPeopleFile);
    $('peopleImportXlsxInput').addEventListener('change', onPeopleFile);
    $('exportBackupBtn').addEventListener('click', exportFullBackup);
    $('backupBtn').addEventListener('click', exportFullBackup);
    $('importBackupInput').addEventListener('change', onRestoreFile);
    $('restoreSafetyBtn').addEventListener('click', restoreSafety);
    $('resetDataBtn').addEventListener('click', resetData);
    const rc = $('rejectedCard');
    if (rc) rc.addEventListener('click', onRejectedClick);
    window.addEventListener('kt:pending', () => { renderRejectedCard().catch(() => { }); try { renderDraftsCard(); } catch (_) { } });
    window.addEventListener('kt:ready', render);
  }

  root.KTSettings = { wire, render, exportFullBackup, renderRejectedCard, focusRejected, renderDraftsCard, _restoreRows: restoreRows };
})(window);


