/* خدمة ثانوي — الافتقاد الموحّد (followup.js)
 * شاشة واحدة لكل مخدوم: تواصل (واتساب برسالة جاهزة أو اتصال) ← سجّل النتيجة ← تظهر في خط زمني واحد في الملف الشخصي والرئيسية.
 * السجلات تُحفظ في نفس مخزن outreach (kind='followup')، فتدخل النسخ الاحتياطي والاستعادة تلقائيًا وسجل التواصل القديم يفهمها.
 * مكالمة سُجّلت = رسالة أُكّدت في وسم «اتواصل». */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const S = () => root.KTData.state;
  const OUTCOMES = [['reached', 'تم التواصل'], ['replied', 'رد علينا'], ['will_attend', 'هيحضر'], ['noanswer', 'مردش'], ['wrongnum', 'الرقم غلط'], ['travelled', 'مسافر'], ['refused', 'رفض']];
  const OUT_L = Object.fromEntries(OUTCOMES);
  const DONE = new Set(['reached', 'replied', 'will_attend']), TRY = new Set(['noanswer', 'wrongnum', 'travelled', 'refused']);
  const METHODS = [['whatsapp', 'واتساب'], ['call', 'اتصال'], ['visit', 'زيارة'], ['other', 'أخرى']];
  const METH_L = Object.fromEntries(METHODS);
  const DEFAULT_TPL = 'سلام يا {اسم المخدوم}، وحشتنا في الاجتماع. عامل إيه؟ ربنا يبارك حياتك ونشوفك قريب.';
  const BY_KEY = 'kt-fu-by';
  const DAY = 864e5;

  /* done | tried | null */
  function levelOf(r) {
    if (!r || r.kind === 'birthday') return null;
    if (r.kind === 'followup') return DONE.has(r.outcome) ? 'done' : TRY.has(r.outcome) ? 'tried' : null;
    return r.status === 'sent_confirmed' ? 'done' : r.status === 'opened' ? 'tried' : null;
  }
  function contactMap(st, nowMs, days) {
    nowMs = nowMs || Date.now(); days = days || 7; const m = new Map();
    (st.outreach || []).forEach(r => {
      const lv = levelOf(r); if (!lv) return; const t = Date.parse(r.createdAt); if (isNaN(t) || nowMs - t > days * DAY) return;
      const cur = m.get(r.studentId); if (!cur || (lv === 'done' && cur.level !== 'done') || (lv === cur.level && t > cur.at)) m.set(r.studentId, { level: lv, at: t });
    });
    return m;
  }
  const timeline = (st, id) => (st.outreach || []).filter(r => r.studentId === id).sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  const fmtD = iso => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleDateString('ar-EG', { day: 'numeric', month: 'short' }) + ' ' + d.toLocaleTimeString('ar-EG', { hour: 'numeric', minute: '2-digit' }); };
  function recLabel(r) {
    if (r.kind === 'followup') return (METH_L[r.method] || 'تواصل') + ' · ' + (OUT_L[r.outcome] || '');
    const OL = (root.KTOutreach && root.KTOutreach.STATUS_LABELS) || {};
    if (r.kind === 'birthday') return 'تهنئة عيد ميلاد · ' + (r.status === 'sent_confirmed' ? 'تم تسجيل المتابعة' : (OL[r.status] || r.status));
    return (r.channel === 'sms' ? 'رسالة SMS' : 'رسالة واتساب') + ' · ' + (OL[r.status] || r.status);
  }
  function timelineHtml(st, id, max) {
    const list = timeline(st, id).slice(0, max || 8);
    if (!list.length) return '<p class="muted small">لسه ماتواصلناش معاه من التطبيق.</p>';
    return '<div class="fu-tl">' + list.map(r => { const lv = levelOf(r); return `<div class="fu-ti ${lv || ''}"><i></i><div><b>${esc(recLabel(r))}</b><small>${esc(fmtD(r.createdAt))}${r.byName ? ' · ' + esc(r.byName) : ''}</small>${r.kind === 'followup' && r.note ? `<p>${esc(r.note)}</p>` : ''}</div></div>`; }).join('') + '</div>';
  }
  function lastLine(st, id) {
    const l = timeline(st, id).find(r => levelOf(r)); if (!l) return 'لسه ماتواصلناش معاه من التطبيق.';
    const days = Math.floor((Date.now() - Date.parse(l.createdAt)) / DAY); return 'آخر تواصل: ' + (days <= 0 ? 'النهاردة' : days === 1 ? 'إمبارح' : 'من ' + days + ' يوم') + ' (' + recLabel(l) + ')';
  }
  function numbers(s) {
    const C = root.KTContacts, out = [], seen = new Set(); const key = n => String(n || '').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/\D/g, '');
    const add = (label, n) => { const k = key(n); if (!k || seen.has(k)) return; seen.add(k); out.push({ label, number: String(n) }); };
    add('واتساب', s.whatsappNumber); add('تواصل', s.contactNumber); add('الرقم', s.phone);
    (s.additionalPhones || []).forEach(p => { if (p && p.number) { let l = 'رقم إضافي'; try { l = C.isSelfPhone(p) ? 'رقم المخدوم' : C.ownerLabel(p); } catch (e) { } add(l, p.number); } });
    return out;
  }
  const tplOf = () => (S().settings && typeof S().settings.followupTemplate === 'string' && S().settings.followupTemplate.trim()) ? S().settings.followupTemplate : DEFAULT_TPL;
  const todayStr = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

  function dialog() {
    let d = $('fuDialog'); if (d) return d;
    d = document.createElement('dialog'); d.id = 'fuDialog'; d.className = 'modal fu-modal'; d.innerHTML = '<div id="fuBody"></div>'; document.body.appendChild(d);
    d.addEventListener('click', e => { if (e.target === d) d.close(); }); return d;
  }

  function open(id, opts) {
    opts = opts || {}; const st = S(), s = st.students.find(x => x.id === id); if (!s) return;
    const dlg = dialog(); const nums = numbers(s), C = root.KTContacts;
    const servants = (st.servants || []).filter(x => x.active !== false);
    let method = '', outcome = '', usedNum = '';
    /* الافتراضي بقى حساب الدخول نفسه: إعداد «الخادم المسؤول» اتشال في 2.6.52،
       فقراءته هنا كانت بتفضل على قيمة ما حد بقى بيكتبها. */
    const meSid = (root.KTRole && root.KTRole.get && ((root.KTRole.get() || {}).servantId)) || '';
    const defBy = (function () { let v = ''; try { v = localStorage.getItem(BY_KEY) || ''; } catch (e) { } if (!v) v = meSid; return servants.some(x => x.id === v) ? v : (servants.length === 1 ? servants[0].id : ''); })();
    const wa = C ? C.channelStatus(s) : { status: 'missing', label: '' };
    const canWa = wa.status === 'valid' && wa.channel !== 'sms';
    let occSug = []; try { occSug = root.KTCopticUI ? root.KTCopticUI.suggestions() : []; } catch (e) { occSug = []; } let occName = '';
    $('fuBody').innerHTML = `
      <div class="fu-head"><button type="button" class="close-btn" id="fuClose" aria-label="إغلاق"><svg class="ico" aria-hidden="true"><use href="#i-x"/></svg></button>
        <div class="fu-id">${(window.KTFace && KTFace.photoImg(s)) ? `<span class="fu-av">${KTFace.photoImg(s)}</span>` : ''}<div><h2>${esc(s.name)}</h2><p>${esc(s.grade || '')}${opts.reason ? ' · ' + esc(opts.reason) : ''}</p><small>${esc(lastLine(st, id))}</small></div></div></div>
      <section class="fu-sec"><h3>1. تواصل معاه</h3>
        <div class="fu-two"><button type="button" class="primary-btn" id="fuWa" ${canWa ? '' : 'disabled'}>واتساب برسالة جاهزة</button><button type="button" class="secondary-btn" id="fuCall" ${nums.length ? '' : 'disabled'}>اتصال</button></div>
        ${canWa ? '' : `<p class="muted small">${esc(wa.label || 'مفيش رقم واتساب صالح')}${nums.length ? '، تقدر تتصل.' : '.'}</p>`}
        ${nums.length > 1 ? `<label class="fu-lab">رقم الاتصال<select id="fuNum">${nums.map(n => `<option value="${esc(n.number)}">${esc(n.label)} · ${esc(n.number)}</option>`).join('')}</select></label>` : ''}
        ${occSug.length ? `<details class="fu-occ"><summary>رسالة مناسبة لحالة خاصة (رسايل المناسبات بتتبعت على الجروب)</summary><div class="fu-chips">${occSug.map((o, i) => `<button type="button" class="fu-c fu-oc" data-oc="${i}">${esc(o.type === 'fast' ? 'بداية ' + o.name : o.name)}</button>`).join('')}<button type="button" class="fu-c fu-oc" data-oc="-1">رسالة الافتقاد العادية</button></div></details>` : ''}
        <details class="fu-msg" id="fuMsgBox"><summary>نص الرسالة (تقدر تعدّله)</summary><textarea id="fuText" rows="4" maxlength="1000">${esc(tplOf())}</textarea><small class="muted">{اسم المخدوم} بيتبدّل باسمه.</small></details></section>
      <section class="fu-sec" id="fuStep2"><h3>2. حصل إيه؟</h3>
        <div class="fu-chips" id="fuMeth" role="radiogroup" aria-label="الطريقة">${METHODS.map(m => `<button type="button" class="fu-c" role="radio" aria-checked="false" data-m="${m[0]}">${m[1]}</button>`).join('')}</div>
        <div class="fu-chips" id="fuOut" role="radiogroup" aria-label="النتيجة">${OUTCOMES.map(m => `<button type="button" class="fu-c" role="radio" aria-checked="false" data-o="${m[0]}">${m[1]}</button>`).join('')}</div>
        <label class="fu-lab">ملاحظة (اختياري)<input id="fuNote" maxlength="300" placeholder="مثلًا: عنده امتحانات، هيجي الجمعة"></label>
        <div class="fu-row">${servants.length > 1 ? `<label class="fu-lab">مين اتواصل<select id="fuBy"><option value="">—</option>${servants.map(x => `<option value="${esc(x.id)}" ${x.id === defBy ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>` : ''}<label class="fu-lab">التاريخ<input type="date" id="fuDate" value="${todayStr()}" max="${todayStr()}"></label></div>
        <button type="button" class="primary-btn" id="fuSave">سجّل التواصل</button></section>
      <section class="fu-sec"><h3>سجل التواصل مع ${esc(String(s.name).split(' ')[0])}</h3><div id="fuTl">${timelineHtml(st, id, 8)}</div></section>
      <div class="fu-foot"><button type="button" class="secondary-btn" id="fuProfile">فتح الملف الشخصي</button></div>`;
    const pick = (grp, attr, val) => { $(grp).querySelectorAll('.fu-c').forEach(b => b.setAttribute('aria-checked', b.dataset[attr] === val ? 'true' : 'false')); };
    $('fuMeth').addEventListener('click', e => { const b = e.target.closest('[data-m]'); if (b) { method = b.dataset.m; pick('fuMeth', 'm', method); } });
    $('fuOut').addEventListener('click', e => { const b = e.target.closest('[data-o]'); if (b) { outcome = b.dataset.o; pick('fuOut', 'o', outcome); } });
    const toStep2 = () => { const el = $('fuStep2'); el.classList.add('fu-hl'); setTimeout(() => el.classList.remove('fu-hl'), 1600); try { el.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }); } catch (e) { } };
    const launch = url => { const a = document.createElement('a'); a.href = url; a.target = '_blank'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); };
    $('fuWa').addEventListener('click', () => {
      const text = C.renderMessage($('fuText').value, s).text; if (!text.trim()) { toast('اكتب نص الرسالة الأول'); return; }
      const url = C.waUrl(s.whatsappNumber, text); if (!url) { toast('رقم الواتساب مش صالح'); return; }
      st.settings = st.settings || {}; if (!occName) st.settings.followupTemplate = $('fuText').value; usedNum = String(s.whatsappNumber || ''); method = 'whatsapp'; pick('fuMeth', 'm', method); launch(url); toStep2();
    });
    $('fuCall').addEventListener('click', () => { const n = $('fuNum') ? $('fuNum').value : nums[0].number; usedNum = n; method = 'call'; pick('fuMeth', 'm', method); launch('tel:' + String(n).replace(/[^\d+]/g, '')); toStep2(); });
    dlg.querySelectorAll('.fu-oc').forEach(b => b.addEventListener('click', () => { const i = Number(b.dataset.oc); if (i < 0) { $('fuText').value = tplOf(); occName = ''; } else { const o = occSug[i]; $('fuText').value = root.KTCopticUI.greetFor(o, ''); occName = o.name; } $('fuMsgBox').open = true; dlg.querySelectorAll('.fu-oc').forEach(x => x.setAttribute('aria-pressed', x === b ? 'true' : 'false')); }));
    $('fuClose').addEventListener('click', () => dlg.close());
    $('fuProfile').addEventListener('click', () => { dlg.close(); if (root.KTQR) root.KTQR.openProfile(id); });
    $('fuSave').addEventListener('click', async () => {
      if (!method) { toast('اختار طريقة التواصل'); return; } if (!outcome) { toast('اختار النتيجة'); return; }
      const by = $('fuBy') ? $('fuBy').value : defBy, sv = servants.find(x => x.id === by), dv = $('fuDate').value || todayStr();
      const when = dv === todayStr() ? new Date() : new Date(dv + 'T12:00:00'); if (when.getTime() > Date.now()) { toast('التاريخ مينفعش يكون في المستقبل'); return; }
      const t = when.toISOString(), isWa = method === 'whatsapp';
      const rec = { id: typeof uid === 'function' ? uid('O') : 'O-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), studentId: s.id, studentName: String(s.name || ''), grade: s.grade || '', education: s.education || '',
        kind: 'followup', method, outcome, note: $('fuNote').value.trim(), by: by || '', byName: sv ? sv.name : '', channel: method === 'call' ? 'call' : isWa ? 'whatsapp' : method, whatsappNumber: usedNum || '', waNumber: '',
        template: isWa ? (occName ? 'تهنئة: ' + occName : 'افتقاد') : '', occasion: occName, message: isWa ? C.renderMessage($('fuText').value, s).text : '', batchId: 'FU', status: DONE.has(outcome) ? 'sent_confirmed' : 'opened', notes: '', createdAt: t, updatedAt: t };
      if (DONE.has(outcome)) rec.confirmedAt = t; else rec.openedAt = t;
      st.outreach = st.outreach || []; st.outreach.push(rec);
      let ok = true; if (typeof trySave === 'function') ok = await trySave();
      if (!ok) { const i = st.outreach.indexOf(rec); if (i >= 0) st.outreach.splice(i, 1); return; }
      try { if (by) localStorage.setItem(BY_KEY, by); } catch (e) { }
      toast('اتسجل التواصل مع ' + String(s.name).split(' ')[0]); dlg.close(); refreshViews(id);
    });
    if (!dlg.open) dlg.showModal();
  }
  function refreshViews(id) {
    try { if (typeof root.renderDashboard === 'function') root.renderDashboard(); } catch (e) { }
    try { if (root.KTOutreachUI && root.KTOutreachUI.render && typeof activeView !== 'undefined' && activeView === 'outreach') root.KTOutreachUI.render(); } catch (e) { }
    const pd = $('qrProfileDialog'); if (pd && pd.open && root.KTQR) root.KTQR.openProfile(id);
  }
  root.KTFollowup = { open, levelOf, contactMap, timeline, timelineHtml, lastLine, recLabel, numbers, OUTCOMES, DEFAULT_TPL };
})(window);

