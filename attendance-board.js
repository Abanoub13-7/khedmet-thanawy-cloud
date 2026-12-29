/* خدمة ثانوي — لوحة «مين لسه ما سجّلش» في الرئيسية (attendance-board.js)
 *
 * بتقرأ بس: مفيش كتابة ولا حفظ ولا تعديل على أي بيانات.
 * الأرقام بتيجي من KTMeeting.attendanceStats — نفس الدالة اللي شاشة الاجتماعات
 * والتقرير النهائي بيستخدموها — عشان اللوحة ما تقولش رقم والملخص الأسبوعي يقول غيره.
 *
 * الاجتماع اللي بتتكلم عنه: آخر اجتماع بدأ (تاريخه ووقته عدّوا) ومش ملغي.
 * لو مفيش ولا اجتماع بدأ، بتقول كده وتوري الاجتماع الجاي.
 *
 * «لسه ما سجّلش» = مفيش سجل ليه أصلًا (unrecorded)، مش «غاب». الغياب حالة مسجّلة.
 *
 * الحالات الخمسة:
 *   idle        مفيش اجتماع بدأ لسه
 *   unassigned  الخادم مش متوزّع على فصل في الاجتماع ده  →  «مش متوزّع على فصل» (مش «الكل مسجّل»)
 *   nobody      نطاقه فاضي من المخدومين               →  «مفيش مخدومين في فصل الاجتماع ده»
 *   all         كل المتوقعين ليهم حالة                →  «الكل مسجّل»
 *   open        فيه ناس بلا حالة                      →  العدد + الأسماء
 */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const M = () => root.KTMeeting;
  const D = () => root.KTData && root.KTData.state;
  const when = m => {
    if (!m || !m.date) return '';
    const wd = typeof root.weekdayName === 'function' ? root.weekdayName(m.date) : '';
    const dt = typeof root.fmtDate === 'function' ? root.fmtDate(m.date) : m.date;
    const tm = typeof root.PlanPDF === 'object' && root.PlanPDF && typeof root.PlanPDF.time12 === 'function' && m.startTime ? ' · ' + root.PlanPDF.time12(m.startTime) : (m.startTime ? ' · ' + m.startTime : '');
    return [wd, dt].filter(Boolean).join(' ') + tm;
  };
  const key = m => String(m.date || '') + ' ' + String(m.startTime || '');

  /* ---------- الاختيار ---------- */
  function pick(st, nowMs) {
    st = st || D() || {};
    const now = new Date(nowMs == null ? Date.now() : nowMs);
    const mm = M();
    const meets = (st.meetings || []).filter(m => m && m.date && m.status !== 'cancelled' && mm && typeof mm.hasStarted === 'function');
    const started = meets.filter(m => mm.hasStarted(m, now)).sort((a, b) => key(b).localeCompare(key(a)));
    const ahead = meets.filter(m => !mm.hasStarted(m, now)).sort((a, b) => key(a).localeCompare(key(b)));
    return { meeting: started[0] || null, next: ahead[0] || null };
  }

  /* ---------- الحساب ---------- */
  function compute(st, nowMs) {
    st = st || D() || {};
    const out = { state: 'idle', meeting: null, next: null, expected: 0, recorded: 0, rate: null, unrecorded: [], scoped: false };
    const mm = M();
    if (!mm || typeof mm.attendanceStats !== 'function') return out;
    const p = pick(st, nowMs);
    out.meeting = p.meeting; out.next = p.next;
    if (!p.meeting) return out;
    const role = root.KTRole;
    const me = role && typeof role.get === 'function' ? role.get() : null;
    const scoped = !!me && !role.isAdmin();
    out.scoped = scoped;
    /* نفس نداء شاشة الاجتماعات: الخادم على نطاقه هو، أمين الخدمة على الكل */
    const a = scoped ? mm.attendanceStats(p.meeting, st, s => role.canSee(p.meeting, s)) : mm.attendanceStats(p.meeting, st);
    out.expected = a.expected; out.recorded = a.recorded; out.rate = a.rate;
    /* الخادم اللي مش متوزّع على فصل في الاجتماع: نطاقه فاضي، وده مش «الكل مسجّل» */
    if (scoped && !role.scopeGrades(p.meeting).length) { out.state = 'unassigned'; return out; }
    if (!a.expected) { out.state = 'nobody'; return out; }
    if (!a.unrecorded) { out.state = 'all'; return out; }
    const byId = new Map((st.students || []).map(s => [s.id, s]));
    out.unrecorded = a.unrecordedIds.map(id => byId.get(id)).filter(Boolean).map(s => ({ id: s.id, name: s.name, grade: s.grade }));
    out.state = 'open';
    return out;
  }

  /* ---------- العرض ---------- */
  const MAX_CHIPS = 8;
  /* كل حالة ليها جسم واحد بنفس الهيكل: رقم، رسالة/أسماء، وزر لو فيه حاجة تتعمل.
     الهيكل ده هو اللي بيخلي اللوحة تستخدم عرضها على الشاشة الكبيرة (الشبكة في dashboard.css). */
  function bodyHtml(cls, num, numSmall, msg, act) {
    return '<div class="ab-body ' + cls + '">'
      + '<div class="ab-num">' + num + '<small>' + numSmall + '</small></div>'
      + '<div class="ab-msg">' + msg + '</div>'
      + (act ? '<div class="ab-act">' + act + '</div>' : '')
      + '</div>';
  }
  function html(d) {
    const m = d.meeting;
    const badge = (m && d.state !== 'unassigned') ? '<span class="ab-badge">مسجّل ' + d.recorded + ' من ' + d.expected + '</span>' : '';
    const head = sub => '<div class="ab-head"><div><h3>مين لسه ما سجّلش</h3><p>' + sub + '</p></div>' + badge + '</div>';
    const go = '<button type="button" class="secondary-btn" data-ab-go="1">افتح تسجيل الحضور</button>';
    const suffix = d.scoped ? ' <span class="ab-scope">(نطاقك)</span>' : '';
    if (d.state === 'idle') {
      const sub = d.next ? 'الاجتماع الجاي: ' + esc(when(d.next)) : 'مفيش اجتماعات متسجّلة';
      return head(esc(sub)) + bodyHtml('', '—', 'مفيش اجتماع بدأ لسه', '<small>أول ما يبدأ الاجتماع هتشوف هنا مين لسه ما سجّلش.</small>', '');
    }
    if (d.state === 'unassigned') {
      return head(esc(m.name) + ' · ' + esc(when(m)))
        + bodyHtml('', '—', 'مش متوزّع على فصل', '<small>التوزيعة بيحددها أمين الخدمة. أول ما تتوزّع على فصل هتشوف مخدومينك هنا.</small>', '');
    }
    if (d.state === 'nobody') {
      return head(esc(m.name) + ' · ' + esc(when(m)))
        + bodyHtml('', '0', 'مفيش مخدومين في فصل الاجتماع ده', '<small>راجع التوزيعة أو أضف مخدومين للفصل.</small>', '');
    }
    if (d.state === 'all') {
      const rate = d.rate == null ? '' : ' · نسبة الحضور ' + d.rate + '%';
      return head(esc(m.name) + ' · ' + esc(when(m)))
        + bodyHtml('done', '✓', 'الكل مسجّل' + suffix, '<small>' + d.recorded + ' من ' + d.expected + ' ليهم حالة' + esc(rate) + '</small>', '');
    }
    const n = d.unrecorded.length;
    const chips = '<div class="ab-chips">' + d.unrecorded.slice(0, MAX_CHIPS).map(s2 => '<span class="ab-chip">' + esc(s2.name) + '</span>').join('')
      + (n > MAX_CHIPS ? '<span class="ab-chip more">+' + (n - MAX_CHIPS) + ' كمان</span>' : '') + '</div>';
    return head(esc(m.name) + ' · ' + esc(when(m)))
      + bodyHtml('warn', n, 'من ' + d.expected + ' لسه ما سجّلوش' + suffix, chips, go);
  }

  function render() {
    const host = $('dashboardView');
    if (!host || !root.KTData || !root.KTMeeting) return;
    let el = $('attBoardCard');
    if (!el) {
      el = document.createElement('section');
      el.id = 'attBoardCard';
      el.className = 'ab-card';
      el.setAttribute('aria-label', 'مين لسه ما سجّلش');
      el.addEventListener('click', onClick);
    }
    place(el, host);
    try {
      const d = compute(root.KTData.state);
      el.dataset.state = d.state;
      el.dataset.mid = d.meeting ? d.meeting.id : '';
      el.innerHTML = html(d);
      el.hidden = false;
    } catch (e) { el.hidden = true; console.error(e); }
  }
  /* المكان: بعد ملخص الأسبوع لو موجود، وإلا بعد بطاقة الاجتماع القادم */
  function place(el, host) {
    const wk = $('weeklyCard'), nm = $('nextMeetingCard');
    const after = (wk && wk.parentNode === host) ? wk : ((nm && nm.parentNode === host) ? nm : null);
    if (after) { if (el.previousElementSibling !== after || el.parentNode !== host) after.insertAdjacentElement('afterend', el); }
    else if (el.parentNode !== host) host.appendChild(el);
  }
  function onClick(e) {
    const go = e.target.closest('[data-ab-go]');
    if (!go) return;
    const mid = $('attBoardCard') && $('attBoardCard').dataset.mid;
    if (!mid || typeof root.go !== 'function') return;
    try { if (root.KTAttendance && root.KTAttendance.setMeeting) root.KTAttendance.setMeeting(mid); } catch (_) { }
    root.go('attendance');
  }

  root.KTAttBoard = { pick, compute, html, render };
  const prev = root.renderDashboard;
  if (typeof prev === 'function' && !prev._ab) {
    const w = function () { const r = prev.apply(this, arguments); try { render(); } catch (_) { } return r; };
    w._ab = true;
    root.renderDashboard = w;
  }
  window.addEventListener('kt:ready', render);
  if (window.__ktAppReady) render();
})(window);
