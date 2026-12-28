/* خدمة ثانوي — ملخص الأسبوع في الرئيسية (weekly-dashboard.js)
 * يقرأ فقط من البيانات الموجودة (الحضور والافتقاد وأعياد الميلاد)، ولا يغيّر أي بيانات.
 *  - نسبة حضور آخر اجتماع (حاضر ÷ حاضر + غائب) ومقارنتها بما قبله.
 *  - «محتاجين افتقاد»: نشطون غابوا آخر اجتماعين مسجلين متتاليين، أو غابوا آخر اجتماع ونسبتهم أقل من 50% (3 اجتماعات فأكثر).
 *    العذر لا يُحسب غيابًا. وعلامة «اتواصل» لو فيه رسالة افتقاد مسجلة له في آخر 7 أيام.
 *  - أعياد الميلاد في الـ 14 يوم الجاية. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const DAY = 86400000, CONTACT_DAYS = 7, BD_DAYS = 14;
  function compute(st, nowMs) {
    nowMs = nowMs || Date.now();
    const reg = root.KTMeeting.regularity(st, { mode: 'last', n: 8 }), ms = reg.meetings;
    const out = { meeting: null, prev: null, needs: [], birthdays: [], hasAttendance: false };
    const rate = m => { if (!m) return null; let p = 0, a = 0; reg.allRows.forEach(r => { const h = r.history.find(x => x.meetingId === m.id); if (!h) return; if (h.status === 'present') p++; else if (h.status === 'absent') a++; }); return { present: p, absent: a, pct: p + a ? Math.round(p / (p + a) * 100) : null, meeting: m }; };
    if (ms.length) { out.meeting = rate(ms[ms.length - 1]); if (ms.length > 1) out.prev = rate(ms[ms.length - 2]); }
    const cm = root.KTFollowup ? root.KTFollowup.contactMap(st, nowMs, CONTACT_DAYS) : new Map();
    reg.allRows.forEach(r => {
      if (r.student.active === false) return;
      /* «مفيش سجلات حضور» ≠ «كلهم منتظمين»: الأول معناه مفيش بيانات نحكم بيها أصلًا. */
      if (r.analyzed > 0) out.hasAttendance = true;
      const h = r.history.filter(x => x.status !== 'excused' && x.status !== 'unrecorded'); if (!h.length) return;
      let streak = 0; for (let i = h.length - 1; i >= 0 && h[i].status === 'absent'; i--) streak++;
      const lastAll = r.history[r.history.length - 1];
      if (!lastAll || lastAll.status === 'present') return;
      const need = streak >= 2 || (streak >= 1 && r.analyzed >= 3 && r.pct != null && r.pct < 50);
      if (need) out.needs.push({ id: r.student.id, name: r.student.name, streak, pct: r.pct, contact: (cm.get(r.student.id) || {}).level || '', reason: streak > 1 ? 'غاب ' + streak + ' مرات ورا بعض' : 'نسبة حضوره ' + r.pct + '%' });
    });
    out.needs.sort((a, b) => b.streak - a.streak || (a.pct == null ? 101 : a.pct) - (b.pct == null ? 101 : b.pct) || KTText.name(a).localeCompare(KTText.name(b), 'ar'));
    try { const B = root.KTBirthday, t = B.todayLocal(), d = new Date(t + 'T00:00:00'); d.setDate(d.getDate() + BD_DAYS); const to = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); const rep = B.buildReport(st, { from: t, to }, t); if (rep.ok) out.birthdays = rep.rows.map(x => ({ id: x.studentId, name: x.name, date: x.occurrence, days: x.daysUntil, age: x.age })); } catch (e) { out.birthdays = []; }
    return out;
  }
  const shortName = n => String(n).trim().split(/\s+/).slice(0, 2).join(' ');
  const chipPh = id => { const h = root.KTFace && root.KTFace.photoImg(root.KTFace.byId(id)); return h ? '<span class="wk-ph">' + h + '</span>' : ''; };
  const dm = s => s ? s.slice(8, 10) + '/' + s.slice(5, 7) : '';
  function html(d) {
    const m = d.meeting, delta = m && d.prev && m.pct != null && d.prev.pct != null ? m.pct - d.prev.pct : null;
    const t1 = m ? `<div class="wk-t wk-rate"><span>حضور آخر اجتماع</span><b>${m.pct == null ? '—' : m.pct + '%'}</b><small>${m.present} حاضر · ${m.absent} غائب · ${esc(dm(m.meeting.date))}</small>${delta == null ? '' : `<em class="${delta >= 0 ? 'up' : 'dn'}">${delta >= 0 ? '+' : ''}${delta} عن اللي قبله</em>`}</div>` : '<div class="wk-t wk-rate"><span>حضور آخر اجتماع</span><b>—</b><small>لسه مفيش اجتماع مكتمل</small></div>';
    const n = d.needs;
    /* «الكل منتظم» حكم على بيانات موجودة. من غير سجل حضور واحد الحكم ده كذب: بنقوله «لسه مفيش سجلات حضور».
       نفس المنطق في العدد: صفر من غير بيانات مش «صفر مخدوم محتاج». */
    const needBody = n.length
      ? `<small>اتواصل مع ${n.filter(x => x.contact === 'done').length} من ${n.length}. دوس على الاسم تتواصل وتسجّل.</small><div class="wk-chips">${n.slice(0, 5).map(x => `<button type="button" class="wk-chip" data-wk-fu="${esc(x.id)}" data-reason="${esc(x.reason)}" title="${esc(x.reason)}">${chipPh(x.id)}${esc(shortName(x.name))}${x.contact === 'done' ? '<i>اتواصل</i>' : x.contact === 'tried' ? '<i class="tr">حاولنا</i>' : ''}</button>`).join('')}${n.length > 5 ? `<span class="wk-more">+${n.length - 5}</span>` : ''}</div>`
      : (d.hasAttendance ? '<small>بسم الصليب، الكل منتظم، ربنا يبارك في الخدمة</small>' : '<small>لسه مفيش سجلات حضور</small>');
    const t2 = `<div class="wk-t wk-need"><span>محتاجين افتقاد</span><b>${d.hasAttendance ? n.length : '—'}</b>${needBody}</div>`;
    const bd = d.birthdays, t3 = `<div class="wk-t wk-bd"><span>أعياد ميلاد قريبة</span><b>${bd.length}</b>${bd.length ? `<div class="wk-list">${bd.slice(0, 4).map(x => `<div><button type="button" class="wk-link" data-wk-open="${esc(x.id)}">${chipPh(x.id)}${esc(shortName(x.name))}</button><small>${x.days === 0 ? 'النهاردة' : x.days === 1 ? 'بكرة' : 'بعد ' + x.days + ' يوم'} · ${esc(dm(x.date))}</small></div>`).join('')}${bd.length > 4 ? `<small class="wk-more">+${bd.length - 4} كمان</small>` : ''}</div>` : '<small>مفيش أعياد ميلاد في آخر ' + BD_DAYS + ' يوم جاية.</small>'}</div>`;
    return `<div class="wk-head"><div><h3>ملخص الأسبوع</h3><p>الأرقام اللي تهمك دلوقتي</p></div></div><div class="wk-grid">${t1}${t2}${t3}</div><div class="wk-acts"><button type="button" class="secondary-btn" data-wk-go="outreach">فتح الافتقاد</button><button type="button" class="secondary-btn" data-wk-go="attendance">تسجيل حضور</button></div>`;
  }
  function render() {
    const host = $('dashboardView'); if (!host || !root.KTData || !root.KTMeeting) return; let el = $('weeklyCard');
    if (!el) { el = document.createElement('section'); el.id = 'weeklyCard'; el.className = 'wk-card'; el.setAttribute('aria-label', 'ملخص الأسبوع'); const nm = $('nextMeetingCard'); if (nm && nm.parentNode === host) nm.insertAdjacentElement('afterend', el); else host.appendChild(el); el.addEventListener('click', onClick); }
    try { el.innerHTML = html(compute(root.KTData.state)); } catch (e) { el.hidden = true; console.error(e); }
  }
  function onClick(e) {
    const f = e.target.closest('[data-wk-fu]'), o = e.target.closest('[data-wk-open]'), g = e.target.closest('[data-wk-go]');
    if (f && root.KTFollowup) root.KTFollowup.open(f.dataset.wkFu, { reason: f.dataset.reason }); else if (o && root.KTQR) root.KTQR.openProfile(o.dataset.wkOpen); else if (g && typeof root.go === 'function') root.go(g.dataset.wkGo);
  }
  root.KTWeekly = { compute, html, render };
  const prev = root.renderDashboard; if (typeof prev === 'function' && !prev._wk) { const w = function () { const r = prev.apply(this, arguments); try { render(); } catch (_) { } return r; }; w._wk = true; root.renderDashboard = w; }
  window.addEventListener('kt:ready', render);
  if (window.__ktAppReady) render();   /* اتحمّل بعد ما التطبيق بقى جاهز */
})(window);

