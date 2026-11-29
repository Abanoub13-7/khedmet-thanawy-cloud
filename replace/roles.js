/* خدمة ثانوي — النسخة السحابية: الأدوار (roles.js)
 *
 * دورين بس:
 *   - أمين الخدمة (admin): كل حاجة. هو الوحيد اللي يعدّل التوزيعة ويعتمدها ويقفل الاجتماع (إنهاء) ويشوف رمز المدير
 *     والنسخ الاحتياطي والاستعادة وحسابات الخدام.
 *   - خادم (servant): يشوف الاجتماعات والتوزيعة، ويسجّل الحضور بس في الاجتماعات اللي اتحط فيها ولفصله هو،
 *     ومبيشوفش أرقام ولا عناوين المخدومين ولا غيرهم من الفصول.
 *
 * ⚠ الصلاحيات الحقيقية على السيرفر (supabase-patch-1.1.0.sql): كل عملية بتتفحص هناك. الملف ده بيخفي الأزرار ويوضّح الرسايل بس،
 *   وحتى لو حد فتح أدوات المطوّر مش هيقدر يعدّي ما يمنعه السيرفر.
 */
(function (root) {
  'use strict';
  const ALL_GRADES = ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'];
  let me = null;

  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const toast = m => { try { root.toast && root.toast(m); } catch (_) { /* تجاهل */ } };

  const CSS = `
.kt-role-chip{display:inline-block;padding:2px 10px;border-radius:99px;font-size:12px;font-weight:700;background:#E8EEF8;color:#17356B}
.kt-role-chip.admin{background:#FFF1C9;color:#6B4A00}
.rec-by{color:#4a6a3a;font-size:11px;font-weight:600}
body.role-servant #backupBtn,
body.role-servant [data-view="students"],body.role-servant [data-view="servants"],body.role-servant [data-view="regularity"],
body.role-servant [data-view="outreach"],body.role-servant [data-view="contests"],body.role-servant [data-view="reports"],
body.role-servant #quickAddStudent,body.role-servant #quickBackup,body.role-servant .js-finalize,body.role-servant .js-reopen,
body.role-servant [data-mc-act="reopen"],body.role-servant [data-mc-act="finalize"],body.role-servant [data-mc-act="legacy"],
body.role-servant #pmEditBtn,body.role-servant #infoEditBtn,body.role-servant #editTemplateBtn,body.role-servant #openExtraMeetingBtn,
body.role-servant .admin-only{display:none!important}
body.role-servant #dashboardView > :not(.hero):not(#nextMeetingCard):not(#myAssignCard){display:none!important}
body.role-servant #settingsView > :not(.page-heading):not(#lockCard):not(#cloudCard):not(#installCard):not(.about-line){display:none!important}
body.role-admin .servant-only{display:none!important}
#myAssignCard{margin:12px 0}
#myAssignCard .ma-item{padding:10px 12px;border:1px solid #DCE4F2;border-radius:12px;margin:8px 0;background:#fff}
#myAssignCard .ma-item.unread{border-color:#F5B301;background:#FFFBEF}
#myAssignCard .ma-item small{display:block;opacity:.75;margin-top:2px}
#myAssignCard .ma-actions{display:flex;gap:8px;margin-top:8px;flex-wrap:wrap}`;

  function injectCss() {
    if (document.getElementById('ktRolesCss')) return;
    const st = document.createElement('style'); st.id = 'ktRolesCss'; st.textContent = CSS; document.head.appendChild(st);
  }

  /* ---------- الدور الحالي ---------- */
  function set(m) {
    me = m || null;
    injectCss();
    try { root.KTDB.setRole(me && me.role); } catch (_) { /* تجاهل */ }
    document.body.classList.toggle('role-admin', !!me && me.role === 'admin');
    document.body.classList.toggle('role-servant', !!me && me.role !== 'admin');
    installGuards();
  }
  const get = () => me;
  const isAdmin = () => !!me && me.role === 'admin';
  const isServant = () => !!me && me.role !== 'admin';
  const servantId = () => (me && me.servantId) || '';
  const label = () => (me && me.role === 'admin' ? 'أمين الخدمة' : 'خادم');

  /* ---------- نطاق الخادم (نفس منطق السيرفر kt__scope بالظبط) ---------- */
  function scopeGrades(m) {
    if (isAdmin()) return ALL_GRADES.slice();
    const sid = servantId();
    if (!m || !sid) return [];
    const cls = Array.isArray(m.classAssignments) ? m.classAssignments : [];
    const mine = cls.filter(c => c && c.servantId === sid);
    if (mine.length) return [...new Set(mine.map(c => c.grade))];
    if (!cls.length && (m.segments || []).some(g => g && g.servantId === sid)) return ALL_GRADES.slice();
    return [];
  }
  const placedIn = m => isAdmin() || (!!m && (scopeGrades(m).length > 0 || (m.segments || []).some(g => g && g.servantId === servantId()) || (m.classAssignments || []).some(c => c && c.servantId === servantId())));
  const canSee = (m, s) => isAdmin() || (!!m && !!s && scopeGrades(m).includes(s.grade));

  /* وصف دوري في اجتماع (للعرض) */
  function myPart(m) {
    const sid = servantId();
    const segs = (m.segments || []).filter(g => g && g.servantId === sid).map(g => g.title || 'فقرة');
    const cls = [...new Set((m.classAssignments || []).filter(c => c && c.servantId === sid).map(c => c.grade))];
    return [segs.length ? 'فقرة: ' + segs.join('، ') : '', cls.length ? 'فصل: ' + cls.join('، ') : ''].filter(Boolean).join(' · ');
  }

  /* ---------- حراسة الواجهة للخادم (الحماية الحقيقية على السيرفر) ---------- */
  let guardsOn = false;
  const SERVANT_VIEWS = ['dashboard', 'attendance', 'plans', 'settings'];
  const ADMIN_TEXT = /تعديل التوزيعة|اعتماد توزيعة|إنهاء الاجتماع|إعادة فتح|بيانات الاجتماع|تعديل بيانات|مراجعة واعتماد|اجتماع جديد|تعديل الفقرات|إنشاء اجتماع|حفظ التوزيعة/;
  function hideAdminButtons(rootEl) {
    if (!isServant()) return;
    (rootEl || document).querySelectorAll('#plansView button, #attendanceView .mb-actions button, #attMeetingBar button').forEach(b => {
      if (ADMIN_TEXT.test(b.textContent || '')) { b.hidden = true; b.style.display = 'none'; }
    });
  }
  function installGuards() {
    if (guardsOn) return; guardsOn = true;
    /* تنقّل: الخادم مش بيدخل صفحات الإدارة */
    const origGo = root.go;
    if (typeof origGo === 'function') {
      root.go = function (view, opts) {
        if (isServant() && SERVANT_VIEWS.indexOf(view) === -1) view = 'dashboard';
        return origGo.call(this, view, opts);
      };
    }
    /* بوابة الحضور: الخادم يسجّل بس لو متوزّع في الاجتماع ده */
    const M = root.KTMeeting;
    if (M && typeof M.attendanceGate === 'function') {
      const og = M.attendanceGate;
      M.attendanceGate = function (m, now) {
        const g = og.call(M, m, now);
        if (!g.editable || isAdmin()) return g;
        if (!scopeGrades(m).length) return { editable: false, reason: 'انت مش متوزّع على فصل في الاجتماع ده، فمينفعش تسجّل حضوره. أمين الخدمة هو اللي بيوزّع.' };
        return g;
      };
    }
    /* إخفاء أزرار الإدارة اللي بتتولّد ديناميكيًا */
    const mo = new MutationObserver(() => hideAdminButtons());
    ['plansView', 'attendanceView'].forEach(id => { const el = document.getElementById(id); if (el) mo.observe(el, { childList: true, subtree: true }); });
    hideAdminButtons();
  }

  /* ---------- كارت الحساب في الإعدادات (يتركّب داخل كارت «الحساب السحابي») ---------- */
  function notifState() {
    if (!('Notification' in root)) return 'unsupported';
    return Notification.permission;
  }
  function cardHtml() {
    if (!me) return '';
    const st = notifState();
    const stTxt = st === 'granted' ? 'تنبيهات الجهاز: مفعّلة' : st === 'denied' ? 'تنبيهات الجهاز: ممنوعة من إعدادات المتصفح' : st === 'unsupported' ? 'المتصفح ده مش بيدعم تنبيهات الجهاز (على الآيفون لازم تضيف التطبيق للشاشة الرئيسية الأول)' : 'تنبيهات الجهاز: مش مفعّلة';
    return '<div class="dv-st" style="margin-top:8px">دورك: <span class="kt-role-chip ' + (me.role === 'admin' ? 'admin' : '') + '">' + label() + '</span>' + (me.name ? ' · ' + esc(me.name) : '') +
      (me.legacy ? ' · <b>باتش 1.1.0 لسه ما اتشغّلش في Supabase</b>' : '') + '</div>' +
      '<p class="muted small" style="margin:8px 0 4px">' + esc(stTxt) + '. الإشعارات بتوصلك جوه التطبيق (الجرس فوق) أول ما تفتحه أو لو هو مفتوح. لو التطبيق مقفول خالص مفيش إشعار على الموبايل لحد ما نضيف خدمة Push منفصلة.</p>' +
      (st === 'default' ? '<div class="lk-actions"><button class="secondary-btn" id="enableDeviceNotif">تفعيل تنبيهات الجهاز</button></div>' : '');
  }
  function wireCard(card) {
    const b = card && card.querySelector('#enableDeviceNotif');
    if (!b) return;
    b.onclick = async () => {
      try { const r = await Notification.requestPermission(); toast(r === 'granted' ? 'اتفعّلت تنبيهات الجهاز' : 'ما اتفعّلتش (اتأكد من إعدادات المتصفح)'); }
      catch (_) { toast('تعذر تفعيل التنبيهات على الجهاز ده'); }
      if (root.KTCloudAuth && root.KTCloudAuth.renderCard) root.KTCloudAuth.renderCard();
    };
  }

  root.KTRole = { ALL_GRADES, set, get, isAdmin, isServant, servantId, label, scopeGrades, placedIn, canSee, myPart, cardHtml, wireCard, hideAdminButtons };
})(window);
