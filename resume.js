/* استعادة مكانك بعد Reload أو إعادة فتح التطبيق: الصفحة، التبويب/الخطوة، مكان السكرول، والنافذة المفتوحة (ملف مخدوم أو افتقاد).
   يُخزَّن فقط معرّفات وأسماء تبويبات وأرقام (لا أسماء ولا بيانات شخصية)، داخل الجهاز، وصالح 24 ساعة.
   لا يستعيد: نص مكتوب لم يُحفظ في نموذج، ولا تغييرات حضور لم تُحفظ. */
(function (root) {
  'use strict';
  const KEY = 'kt-resume-v1', MAX = 24 * 3600 * 1000;
  const $ = id => document.getElementById(id);
  const hadHash = /view=/.test(location.hash || '');
  let live = false, timer = 0, dlg = null;
  const safe = f => { try { return f(); } catch (e) { return undefined; } };
  const read = () => safe(() => { const v = JSON.parse(localStorage.getItem(KEY) || 'null'); return v && Date.now() - v.at < MAX ? v : null; }) || null;
  function snap() {
    const view = typeof activeView === 'string' ? activeView : 'dashboard';
    const s = { at: Date.now(), view, y: Math.max(0, Math.round(root.scrollY || 0)), dlg };
    if (view === 'plans') safe(() => { s.plan = { id: openPlanId || null, tab: detailTab, list: planTab }; });
    if (view === 'attendance') safe(() => { s.meet = ($('meetingSelect') || {}).value || null; });
    if (view === 'contests' && root.KTContestUI) s.ct = Object.assign({}, root.KTContestUI._state);
    if (view === 'outreach') safe(() => { const t = document.querySelector('#outTabs .tab.active'); s.otab = t && t.dataset.otab; });
    if (view === 'reports') safe(() => { const t = document.querySelector('#repTabs .tab.active'); s.rtab = t && t.dataset.rtab; });
    return s;
  }
  function save() { if (!live) return; safe(() => localStorage.setItem(KEY, JSON.stringify(snap()))); }
  function later() { if (!live) return; clearTimeout(timer); timer = setTimeout(save, 350); }
  function trackDialog(id, d, kind) {
    dlg = { k: kind, id }; later();
    const el = $(d); if (el && !el._ktResume) { el._ktResume = 1; el.addEventListener('close', () => { dlg = null; later(); }); }
  }
  /* نسجّل فتح نافذة الملف/الافتقاد بدون تغيير سلوكها */
  function wrap() {
    if (root.KTQR && !root.KTQR._rw) { const o = root.KTQR.openProfile; root.KTQR.openProfile = function (id) { const r = o.apply(this, arguments); trackDialog(id, 'qrProfileDialog', 'profile'); return r; }; root.KTQR._rw = 1; }
    if (root.KTFollowup && !root.KTFollowup._rw) { const o = root.KTFollowup.open; root.KTFollowup.open = function (id) { const r = o.apply(this, arguments); trackDialog(id, 'fuDialog', 'fu'); return r; }; root.KTFollowup._rw = 1; }
  }
  function scrollBack(y) {
    if (!y) return;
    let n = 0; const t = setInterval(() => { n++; root.scrollTo({ top: y, behavior: 'auto' }); if (Math.abs((root.scrollY || 0) - y) < 4 || n > 12) clearInterval(t); }, 150);
  }
  async function restore() {
    wrap();
    const s = read();
    try {
      if (s && s.view && (!hadHash || s.view === activeView)) {
        if (s.view !== activeView && typeof go === 'function') go(s.view, { fromHistory: true });
        if (s.view === 'plans' && s.plan) {
          if (s.plan.list) planTab = s.plan.list;
          if (typeof renderPlanList === 'function') renderPlanList();
          if (s.plan.id && meetingById(s.plan.id) && typeof openPlan === 'function') openPlan(s.plan.id, s.plan.tab);
        }
        if (s.view === 'attendance' && s.meet && root.KTAttendance && KTData.state.meetings.some(m => m.id === s.meet)) { KTAttendance.setMeeting(s.meet); KTAttendance.render(); }
        if (s.view === 'contests' && s.ct && root.KTContestUI) {
          const cs = root.KTContest && KTContest.list ? KTContest.list(KTData.state) : [];
          if (s.ct.cid && cs.some(c => c.id === s.ct.cid)) Object.assign(root.KTContestUI._state, s.ct); root.KTContestUI.render();
        }
        if (s.view === 'outreach' && s.otab) { const b = document.querySelector('#outTabs [data-otab="' + s.otab + '"]'); if (b) b.click(); }
        if (s.view === 'reports' && s.rtab) { const b = document.querySelector('#repTabs [data-rtab="' + s.rtab + '"]'); if (b) b.click(); }
        scrollBack(s.y);
        if (s.dlg && s.dlg.id && KTData.state.students.some(x => x.id === s.dlg.id)) {
          setTimeout(() => { safe(() => { if (s.dlg.k === 'profile') root.KTQR.openProfile(s.dlg.id); else if (s.dlg.k === 'fu') root.KTFollowup.open(s.dlg.id, {}); }); }, 500);
        }
      }
    } catch (e) { console.warn('resume', e); }
    setTimeout(() => { live = true; save(); }, 1500);
  }
  root.addEventListener('kt:ready', () => setTimeout(restore, 50));
  root.addEventListener('scroll', later, { passive: true });
  document.addEventListener('click', later, true);
  document.addEventListener('change', later, true);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { clearTimeout(timer); save(); } });
  root.addEventListener('pagehide', () => { clearTimeout(timer); save(); });
  root.KTResume = { read, snap, save: () => { live = true; save(); }, _restore: restore };
})(window);

