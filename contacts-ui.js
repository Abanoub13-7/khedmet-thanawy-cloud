/* خدمة ثانوي — واجهة أرقام المخدوم (contacts-ui.js)
 * قسم الأرقام داخل نموذج المخدوم (واتساب / تواصل / أرقام إضافية) + عرضها في ملف المخدوم.
 * لا تصل إلى قاعدة البيانات؛ app.js هو من يحفظ. المنطق النقي في contacts.js. */
(function (root) {
  'use strict';
  const g = id => document.getElementById(id);
  const C = () => root.KTContacts;
  const escH = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  let phones = [];          // مسودة الأرقام الإضافية داخل النموذج المفتوح
  let editingPhoneId = null;
  let original = null;      // السجل المحفوظ (للسماح بقيم قديمة لم تتغير)

  /* ---------- مزامنة «نفس الرقم» ---------- */
  function syncContact() {
    const same = g('studentSameNumber').checked, c = g('studentContact');
    c.readOnly = same; c.classList.toggle('is-synced', same);
    if (same) c.value = g('studentWhatsapp').value;
  }
  async function onSameToggle() {
    const same = g('studentSameNumber'), wa = g('studentWhatsapp'), c = g('studentContact');
    if (same.checked) {
      const cv = c.value.trim();
      /* لا نكتب فوق رقم تواصل مختلف أُدخل يدويًا دون موافقة صريحة */
      if (cv && C().digitsKey(cv) !== C().digitsKey(wa.value)) {
        const ok = await askDialog({ title: 'استبدال رقم التواصل؟', message: 'رقم التواصل المكتوب (' + cv + ') يختلف عن رقم الواتساب. عند تفعيل الخيار سيصبح رقم التواصل نفس رقم الواتساب.', okText: 'نعم، استبدله', cancelText: 'إبقاء رقمين مختلفين' });
        if (!ok) { same.checked = false; syncContact(); return; }
      }
    }
    syncContact();
  }

  /* ---------- الأرقام الإضافية ---------- */
  function phoneRowHtml(p, readonly) {
    const self = C().isSelfPhone(p);
    const rel = self ? '' : C().relationFor(p.ownerType, p.relationship);
    return `<div class="addl-row ${self ? 'is-self' : 'is-rel'}" data-pid="${escH(p.id)}">
      <div class="addl-main"><strong dir="ltr" class="addl-num">${escH(p.number)}</strong>
        <div class="student-meta"><span class="chip ${self ? 'green' : 'gold'}">${self ? 'رقم المخدوم نفسه' : 'رقم قريب: ' + escH(C().ownerLabel(p))}</span>${rel ? `<span class="chip">${escH(rel)}</span>` : ''}</div>
        ${p.notes ? `<small class="muted">${escH(p.notes)}</small>` : ''}</div>
      ${readonly ? '' : `<div class="addl-actions"><button type="button" class="mini-btn" data-pedit="${escH(p.id)}">تعديل</button><button type="button" class="mini-btn" data-pdel="${escH(p.id)}">حذف</button></div>`}</div>`;
  }
  function renderPhones() {
    const box = g('additionalPhonesList');
    box.innerHTML = phones.length ? phones.map(p => phoneRowHtml(p, false)).join('') : '<div class="empty-hint compact">لا توجد أرقام إضافية.</div>';
    box.querySelectorAll('[data-pedit]').forEach(b => b.addEventListener('click', () => openPhoneDialog(b.dataset.pedit)));
    box.querySelectorAll('[data-pdel]').forEach(b => b.addEventListener('click', () => deletePhone(b.dataset.pdel)));
  }
  function toggleRelation() {
    const self = g('phoneOwnerType').value === C().SELF_OWNER;
    g('phoneRelationWrap').hidden = self;
    const ph = { 'الأب': 'والد المخدوم', 'الأم': 'والدة المخدوم', 'الأخ': 'أخو المخدوم', 'الأخت': 'أخت المخدوم' }[g('phoneOwnerType').value];
    g('phoneRelation').placeholder = ph || 'مثال: خال المخدوم';
  }
  function openPhoneDialog(id) {
    const p = id ? phones.find(x => x.id === id) : null; editingPhoneId = p ? p.id : null;
    g('phoneDialogTitle').textContent = p ? 'تعديل رقم إضافي' : 'إضافة رقم إضافي';
    g('phoneNumber').value = p ? p.number : ''; g('phoneOwnerType').value = p ? p.ownerType : 'الأب';
    g('phoneRelation').value = p ? p.relationship : ''; g('phoneNotes').value = p ? p.notes : '';
    g('phoneError').textContent = ''; toggleRelation(); g('phoneDialog').showModal();
    setTimeout(() => { try { g('phoneNumber').focus(); } catch (_) { /* تجاهل */ } }, 30);
  }
  function submitPhone(e) {
    e.preventDefault();
    const cur = editingPhoneId ? phones.find(x => x.id === editingPhoneId) : null;
    const rec = C().normAdditional({ id: cur ? cur.id : undefined, number: g('phoneNumber').value, ownerType: g('phoneOwnerType').value, relationship: g('phoneRelation').value, notes: g('phoneNotes').value });
    const err = C().validateAdditional(rec, cur);
    if (err) { g('phoneError').textContent = err; g('phoneNumber').focus(); return; }
    if (cur) Object.assign(cur, rec); else phones.push(rec);
    g('phoneDialog').close(); renderPhones();
  }
  async function deletePhone(id) {
    const p = phones.find(x => x.id === id); if (!p) return;
    const ok = await askDialog({ title: 'حذف رقم', message: 'حذف الرقم ' + p.number + ' (' + C().ownerLabel(p) + ')؟', items: ['يُحذف نهائيًا عند حفظ بيانات المخدوم.'], okText: 'حذف الرقم', danger: true });
    if (!ok) return;
    phones = phones.filter(x => x.id !== id); renderPhones();
  }

  /* ---------- واجهة النموذج ---------- */
  function initForm(s) {
    original = s || null;
    const wa = s ? (s.whatsappNumber || '') : '', contact = s ? (s.contactNumber || '') : '';
    g('studentWhatsapp').value = wa; g('studentContact').value = contact;
    g('studentSameNumber').checked = s ? !!s.sameWhatsappContact : true;
    if (g('studentNoWhatsapp')) g('studentNoWhatsapp').checked = !!(s && s.noWhatsapp);
    phones = s ? (s.additionalPhones || []).map(p => ({ ...p })) : [];
    ['studentWhatsappError', 'studentContactError'].forEach(i => { g(i).textContent = ''; });
    const note = g('studentLegacyNote');
    note.hidden = !(s && s.phoneNeedsReview);
    note.textContent = s && s.phoneNeedsReview ? 'الرقم القديم لهذا المخدوم كان بلا صاحب محدد، فاعتُبر رقم المخدوم نفسه (واتساب وتواصل). راجع الرقم وصحّحه إن كان لشخص آخر.' : '';
    syncContact(); renderPhones();
  }
  function collect() {
    const same = g('studentSameNumber').checked;
    const wa = g('studentWhatsapp').value.trim();
    return { whatsappNumber: wa, contactNumber: same ? wa : g('studentContact').value.trim(), sameWhatsappContact: same, noWhatsapp: !!(g('studentNoWhatsapp') && g('studentNoWhatsapp').checked), additionalPhones: phones.map(p => ({ ...p })) };
  }
  /* يعرض أخطاء التحقق تحت الحقول ويعيد true إن كانت سليمة */
  function validate() {
    const f = collect(), errs = C().validateContacts(f, original);
    g('studentWhatsappError').textContent = errs.whatsappNumber || ''; g('studentContactError').textContent = errs.contactNumber || '';
    const first = errs.whatsappNumber ? 'studentWhatsapp' : errs.contactNumber ? 'studentContact' : '';
    if (first) { try { g(first).focus(); } catch (_) { /* تجاهل */ } }
    return !first;
  }

  /* ---------- ملف المخدوم ---------- */
  function statusChip(st) {
    return st.status === 'valid' ? '<span class="chip green">لديه رقم واتساب</span>' : st.status === 'invalid' ? '<span class="chip red">رقم واتساب غير صالح</span>' : '<span class="chip orange">لا يوجد رقم واتساب</span>';
  }
  function detailsHtml(s) {
    const st = C().whatsappStatus(s), ph = s.additionalPhones || [];
    const item = (k, v) => `<div class="detail-item"><small>${k}</small><strong>${v}</strong></div>`;
    return `<h3 class="history-title">أرقام التواصل</h3><div class="detail-grid">
      ${item('رقم واتساب المخدوم', (s.whatsappNumber ? `<span dir="ltr">${escH(s.whatsappNumber)}</span>` : 'غير مسجل') + ' ' + statusChip(st))}
      ${s.noWhatsapp ? item('واتساب', '<span class="chip navy">لا يوجد واتساب على رقمه، يُراسَل بـ SMS في الافتقاد</span>') : ''}
      ${item('رقم التواصل', (s.contactNumber ? `<span dir="ltr">${escH(s.contactNumber)}</span>` : 'غير مسجل') + (s.sameWhatsappContact && s.contactNumber ? ' <span class="chip">نفس رقم الواتساب</span>' : ''))}</div>
      ${s.phoneNeedsReview ? '<p class="muted small">رقم قديم بلا صاحب محدد اعتُبر رقم المخدوم؛ يُنصح بمراجعته.</p>' : ''}
      <h4 class="sub-h">أرقام إضافية</h4>${ph.length ? `<div class="addl-list">${ph.map(p => phoneRowHtml(p, true)).join('')}</div>` : '<div class="empty-hint compact">لا توجد أرقام إضافية.</div>'}`;
  }

  function wire() {
    g('studentSameNumber').addEventListener('change', onSameToggle);
    g('studentWhatsapp').addEventListener('input', () => { if (g('studentSameNumber').checked) g('studentContact').value = g('studentWhatsapp').value; });
    g('addPhoneBtn').addEventListener('click', () => openPhoneDialog(null));
    g('phoneForm').addEventListener('submit', submitPhone);
    g('phoneOwnerType').addEventListener('change', toggleRelation);
    g('closePhoneDialog').addEventListener('click', () => g('phoneDialog').close());
    g('cancelPhoneBtn').addEventListener('click', () => g('phoneDialog').close());
  }
  let wired = false; const wireOnce = () => { if (!wired) { wired = true; wire(); } };
  document.addEventListener('DOMContentLoaded', wireOnce);
  if (document.readyState !== 'loading') wireOnce();

  root.KTContactsUI = { initForm, collect, validate, detailsHtml, statusChip };
})(window);


