/* خدمة ثانوي — صفحات الاجتماع الاحترافية (عرض فقط): لا يكتب أي بيانات ولا يغيّر منطق الحضور أو التوزيعة أو التقرير.
   يضيف حلقة التقدّم والعدّادات والأفاتار وبطاقة التقرير فوق ما ترسمه الصفحات الحالية. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const reduce = () => root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const C = 2 * Math.PI * 38;
  const COL = { p: '#1E8A5A', e: '#D6931F', a: '#C0392B' };

  function countTo(el, to, fmt) {
    if (!el) return; const f = fmt || (v => String(v));
    const from = parseFloat(el.getAttribute('data-v') || '0'); el.setAttribute('data-v', String(to));
    if (reduce() || from === to) { el.textContent = f(to); return; }
    const t0 = performance.now(), D = 700;
    const step = t => { const k = Math.min(1, (t - t0) / D), e = 1 - Math.pow(1 - k, 3); el.textContent = f(Math.round(from + (to - from) * e)); if (k < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }
  function ringEl() {
    const d = document.createElement('div'); d.className = 'mp-ring';
    d.innerHTML = '<svg viewBox="0 0 100 100" aria-hidden="true"><circle class="trk" cx="50" cy="50" r="38"/><circle class="seg" data-k="p" cx="50" cy="50" r="38" stroke="' + COL.p + '"/><circle class="seg" data-k="e" cx="50" cy="50" r="38" stroke="' + COL.e + '"/><circle class="seg" data-k="a" cx="50" cy="50" r="38" stroke="' + COL.a + '"/></svg><div class="mid"><b>0</b><small></small></div>';
    return d;
  }
  function setRing(d, v, total, big, small, pct) {
    let start = 0; const gap = 0.012 * C;
    ['p', 'e', 'a'].forEach(k => {
      const c = d.querySelector('[data-k="' + k + '"]'), n = v[k] || 0, len = total ? C * n / total : 0;
      const vis = Math.max(0, len - (len > 0 && total && n < total ? gap : 0));
      c.style.strokeDasharray = vis + ' ' + (C - vis); c.style.strokeDashoffset = String(-start); start += len;
    });
    countTo(d.querySelector('.mid b'), big, pct ? (x => x + '%') : null); d.querySelector('.mid small').textContent = small;
  }
  function onceVisible(fn) { if (reduce()) fn(); else requestAnimationFrame(() => requestAnimationFrame(fn)); }

  /* ---------- تسجيل الحضور ---------- */
  let lastSig = '', lastTap = '', attBusy = false;
  function enhanceAttendance() {
    if (attBusy) return; attBusy = true;
    try {
      const panel = $('attendancePanel'), sum = $('attSummary'); if (!panel || !sum) return;
      /* خادم مش متوزّع: الشاشة كلها مخفية وملخصها مخفي، فما ينفعش نرسم دايرة «تم التسجيل»
         0% من أرقام ملخص مش معروض. الحارس هنا مش في مسح بعد الرسم: المراقب بيعيد الرسم
         بعد كل تغيير، فأي مسح بره بيرجع تاني. */
      if (sum.hidden) { const b = $('attProg'); if (b) b.hidden = true; return; }
      /* لما الملخص يرجع يبان (اجتماع الخادم متوزّع فيه) الدايرة لازم ترجع كمان:
         إخفاؤها في الحالة السابقة ما يفضلش مخفيها للأبد. */
      { const b = $('attProg'); if (b) b.hidden = false; }
      const nums = [...sum.querySelectorAll('.att-stat strong')].map(x => parseInt(x.textContent, 10) || 0);
      if (nums.length === 5) {
        const [total, p, a, e, u] = nums, rec = p + a + e; let box = $('attProg');
        if (!box) {
          box = document.createElement('div'); box.id = 'attProg'; box.className = 'att-prog';
          const r = ringEl(); box.appendChild(r);
          const t = document.createElement('div'); t.className = 'att-prog-txt'; t.innerHTML = '<strong></strong><span></span><div class="mp-meter"><i class="p"></i><i class="e"></i><i class="a"></i></div>'; box.appendChild(t);
          sum.parentNode.insertBefore(box, sum);
        }
        const pct = total ? Math.round(rec / total * 100) : 0;
        onceVisible(() => setRing(box.firstChild, { p, e, a }, total, pct, 'تم التسجيل', true));
        box.querySelector('strong').textContent = total ? (u === 0 ? 'اكتمل تسجيل الحضور' : 'تم تسجيل ' + rec + ' من ' + total) : 'لا يوجد مخدومون في هذا الكشف';
        box.querySelector('span').textContent = rec ? 'نسبة الحضور ' + Math.round(p / rec * 1000) / 10 + '% من المسجَّلين' : 'ابدأ بالضغط على حالة كل مخدوم';
        const m = box.querySelector('.mp-meter'); [['p', p], ['e', e], ['a', a]].forEach(([k, n]) => { m.querySelector('.' + k).style.width = (total ? n / total * 100 : 0) + '%'; });
      }
      const rows = [...document.querySelectorAll('#attendanceRoster .att-row')];
      const sig = rows.map(r => r.dataset.sid).join('|') + '#' + ($('meetingSelect') ? $('meetingSelect').value : '');
      const fresh = sig !== lastSig; lastSig = sig;
      rows.forEach((r, i) => {
        if (!r.querySelector('.att-av')) { const nm = r.querySelector('.roster-name'); const av = document.createElement('span'); av.className = 'att-av'; av.setAttribute('aria-hidden', 'true'); const _ph = window.KTFace && KTFace.photoImg(KTFace.byId(r.dataset.sid)); if (_ph) av.innerHTML = _ph; else av.textContent = (nm ? nm.textContent.trim() : '؟').slice(0, 1); const chk = r.querySelector('.att-check'); r.insertBefore(av, chk ? chk.nextSibling : r.firstChild); }
        if (fresh && !reduce()) { r.style.setProperty('--i', Math.min(i, 14)); r.classList.add('mp-in'); r.addEventListener('animationend', () => r.classList.remove('mp-in'), { once: true }); }
        if (lastTap && r.dataset.sid === lastTap && !fresh) { r.classList.add('just'); r.addEventListener('animationend', () => r.classList.remove('just'), { once: true }); }
      });
      lastTap = '';
    } finally { attBusy = false; }
  }

  /* ---------- تفاصيل الاجتماع: التوزيعة والتقرير ---------- */
  let planBusy = false;
  function enhancePlan() {
    if (planBusy) return; planBusy = true;
    try {
      const pane = $('planDetailPane'); if (!pane || pane.hidden) return;
      /* توزيعة الفقرات (عرض) */
      const trs = [...pane.querySelectorAll('.plan-table tbody tr')];
      trs.forEach((tr, i) => {
        tr.style.setProperty('--i', Math.min(i, 12));
        const who = tr.querySelector('td[data-label="الخادم المسؤول"]');
        if (who && !who.querySelector('.who-av')) { const none = tr.classList.contains('unassigned'); const nm = who.textContent.trim(); const av = document.createElement('i'); av.className = 'who-av'; av.setAttribute('aria-hidden', 'true'); av.textContent = none ? '؟' : (nm.slice(0, 1) || '؟'); who.insertBefore(av, who.firstChild); }
        const tm = tr.querySelector('td[data-label="الوقت أو المدة"]'); if (tm && tm.textContent.trim() === '—') tm.classList.add('mp-notime');
        const nt = tr.querySelector('td[data-label="ملاحظات"]'); if (nt && nt.textContent.trim() === '—') nt.classList.add('mp-nonote');
      });
      const stats = pane.querySelector('.plan-stats');
      if (stats && !pane.querySelector('.dist-meter')) {
        const total = trs.length || pane.querySelectorAll('.seg-row').length;
        const done = trs.length ? trs.filter(t => !t.classList.contains('unassigned')).length : pane.querySelectorAll('.seg-row:not(.unassigned)').length;
        if (total) {
          const d = document.createElement('div'); d.className = 'dist-meter'; d.innerHTML = '<div><span>إسناد الفقرات للخدام</span><span>' + done + ' من ' + total + '</span></div><div class="mp-meter"><i class="p" style="width:0"></i></div>';
          stats.parentNode.insertBefore(d, stats.nextSibling); const bar = d.querySelector('.p'); onceVisible(() => { bar.style.width = (done / total * 100) + '%'; });
        }
      }
      /* التقرير النهائي */
      const body = $('planBody'), sum = body && body.querySelector(':scope>.att-summary');
      if (sum && !body.querySelector('.rp-hero')) buildReport(pane, body, sum);
    } finally { planBusy = false; }
  }
  function buildReport(pane, body, sum) {
    const nums = [...sum.querySelectorAll('.att-stat strong')].map(x => parseInt(x.textContent, 10) || 0); if (nums.length !== 5) return;
    const [total, p, a, e, u] = nums, rec = p + a + e, rate = rec ? Math.round(p / rec * 1000) / 10 : null;
    const hero = document.createElement('section'); hero.className = 'rp-hero';
    const r = ringEl(); hero.appendChild(r);
    const lg = document.createElement('div'); lg.className = 'rp-legend';
    const leg = (c, t, n) => '<div class="rp-leg"><i style="background:' + c + '"></i>' + t + '<b>' + n + '</b></div>';
    lg.innerHTML = '<h3>ملخص الحضور</h3>' + leg(COL.p, 'حاضر', p) + leg(COL.e, 'معتذر', e) + leg(COL.a, 'غائب', a) + leg('#B9C2D3', 'لم يسجل', u) + '<div class="rp-leg" style="border-top:1px dashed #E1E6EF;padding-top:6px"><i style="background:var(--navy)"></i>الإجمالي<b>' + total + '</b></div>';
    hero.appendChild(lg); body.insertBefore(hero, body.firstChild);
    onceVisible(() => setRing(r, { p, e, a }, total, rate == null ? 0 : Math.round(rate), rate == null ? 'لا بيانات' : 'نسبة الحضور', true));
    /* الحضور حسب الصف */
    try {
      const mid = (pane.querySelector('.meeting-unified-head') || {}).dataset && pane.querySelector('.meeting-unified-head').dataset.mid;
      const M = root.KTMeeting, st = root.KTData && root.KTData.state, m = st && st.meetings.find(x => x.id === mid);
      if (m && M) {
        const rec2 = M.recordsOf(m, st), exp = M.expectedStudents(m, st), by = {};
        exp.forEach(s => { const g = s.grade || 'غير محدد'; const o = by[g] = by[g] || { n: 0, p: 0, r: 0 }; o.n++; const v = rec2.get(s.id); if (M.STATUSES.includes(v)) { o.r++; if (v === 'present') o.p++; } });
        const order = ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'], keys = Object.keys(by).sort((x, y) => (order.indexOf(x) < 0 ? 9 : order.indexOf(x)) - (order.indexOf(y) < 0 ? 9 : order.indexOf(y)));
        if (keys.length > 1) {
          const g = document.createElement('section'); g.className = 'rp-grades'; g.innerHTML = '<h3>الحضور حسب الصف</h3>' + keys.map(k => { const o = by[k], pc = o.r ? Math.round(o.p / o.r * 100) : 0; return '<div class="rp-g"><div><span>' + esc(k) + '</span><small>' + (o.r ? 'حضر ' + o.p + ' من ' + o.r + ' · ' + pc + '%' : 'لم يُسجَّل') + '</small></div><div class="mp-meter"><i class="p" style="width:0;background:' + (pc >= 85 ? COL.p : pc >= 70 ? COL.e : COL.a) + '" data-w="' + pc + '"></i></div></div>'; }).join('');
          body.insertBefore(g, hero.nextSibling); onceVisible(() => g.querySelectorAll('[data-w]').forEach(i => { i.style.width = i.dataset.w + '%'; }));
        }
      }
    } catch (err) { /* العرض فقط: لا نكسر الصفحة */ }
    const panel = body.querySelector(':scope>.panel');
    if (panel && !panel.querySelector('.rp-doc')) { const d = document.createElement('div'); d.className = 'rp-doc'; d.innerHTML = '<span class="ic">PDF</span><div><strong>التقرير الكامل بصيغة PDF</strong><small>ملخص ورسم الحضور وكشف الأسماء والتوزيعة وخانات التوقيع</small></div>'; panel.insertBefore(d, panel.firstChild); }
  }

  function observe(el, fn, subtree) {
    if (!el) return; let q = 0;
    new MutationObserver(() => { if (q) return; q = requestAnimationFrame(() => { q = 0; fn(); }); }).observe(el, { childList: true, subtree: !!subtree });
  }
  function init() {
    const roster = $('attendanceRoster'), sum = $('attSummary');
    observe(roster, enhanceAttendance, false); observe(sum, enhanceAttendance, false);
    if (roster) roster.addEventListener('click', e => { const b = e.target.closest && e.target.closest('.st-btn'); const r = b && b.closest('.att-row'); if (r) { lastTap = r.dataset.sid; setTimeout(() => { if (lastTap) enhanceAttendance(); }, 30); } });
    observe($('planDetailPane'), enhancePlan, true);
    enhanceAttendance(); enhancePlan();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { enhanceAttendance(); enhancePlan(); } });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  root.KTMeetingsPro = { refresh() { enhanceAttendance(); enhancePlan(); } };
})(window);

