/* خدمة ثانوي — النسخة السحابية: الأدوار (roles.js)
 *
 * ثلاثة أدوار:
 *   - أمين اختبار (test_admin): واجهة أمين كاملة لكن على بيانات test-lab المعلّمة بس (migration 0002)،
 *     مع شريط staging ظاهر. السيرفر هو اللي بيعزل؛ الواجهة بتوضّح بس.
 *   - أمين الخدمة (admin): كل حاجة. هو الوحيد اللي يعدّل التوزيعة ويعتمدها ويقفل الاجتماع (إنهاء) ويشوف رمز المدير
 *     والنسخ الاحتياطي والاستعادة وحسابات الخدام.
 *   - خادم (servant): يشوف الاجتماعات والتوزيعة، ويسجّل الحضور بس في الاجتماعات اللي اتحط فيها ولفصله هو،
 *     ويشوف أرقام التواصل وتاريخ الميلاد لمخدومي نطاقه بس (للافتقاد)، من غير عناوين ولا رموز ولا ملاحظات،
 *     ومبيضيفش مخدومين ولا يعدّل بياناتهم الأساسية (أزرارها admin-only، والسيرفر بيرفض).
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
body.role-servant .js-finalize,body.role-servant .js-reopen,
body.role-servant [data-mc-act="reopen"],body.role-servant [data-mc-act="finalize"],body.role-servant [data-mc-act="legacy"],
body.role-servant #pmEditBtn,body.role-servant #infoEditBtn,body.role-servant #editTemplateBtn,body.role-servant #openExtraMeetingBtn,
body.role-servant #pinCard,body.role-servant #backupCard,body.role-servant #driveCard,body.role-servant .danger-card,body.role-servant #teamCard,
body.role-servant #dataHubBackupGroup,body.role-servant #dataHubRestoreGroup,body.role-servant #dataHubStatus,body.role-servant #activityDetails,
body.role-servant #backupBtn,body.role-servant #quickBackup,
body.role-servant #exportStudentsXlsxBtn,body.role-servant #exportCsvBtn,body.role-servant #qrCardsBtn,
body.role-servant #dataHubPeopleGroup,body.role-servant #dataHubPrintGroup,
body.role-servant #rgExport,body.role-servant #rgPreview,
body.role-servant #brPdf,body.role-servant #brCsv,body.role-servant #brPreview,body.role-servant #brPrint,
body.role-servant #rpExport,body.role-servant #rpPreview,body.role-servant #qpPhotoDel,
body.role-servant .admin-only{display:none!important}
body.role-servant [data-add],body.role-servant [data-edit],body.role-servant [data-act="edit"],
body.role-servant [data-fixbd],body.role-servant #qpEdit,body.role-servant [data-sedit],body.role-servant [data-sdel],
body.role-servant #addPhoneBtn,body.role-servant .addl-actions{display:none!important}
/* المسابقات: كل زرار بيكتب مخفي عن الخادم، من نفس مكان باقي قواعد الدور */
body.role-servant #contestsRoot [data-act="new"],body.role-servant #contestsRoot [data-act="sync-exam"],body.role-servant #contestsRoot [data-act="t-scan"],body.role-servant #contestsRoot [data-act="t-add"],body.role-servant #contestsRoot [data-act="t-edit"],body.role-servant #contestsRoot [data-act="t-new"],body.role-servant #contestsRoot [data-act="t-remove"],body.role-servant #contestsRoot [data-act="edit-info"],body.role-servant #contestsRoot [data-act="edit-rules"],body.role-servant #contestsRoot [data-act="edit-prizes"],body.role-servant #contestsRoot [data-act="add-exam"],body.role-servant #contestsRoot [data-act="edit-exam"],body.role-servant #contestsRoot [data-act="scores"],body.role-servant #contestsRoot [data-act="save-scores"],body.role-servant #contestsRoot [data-act="del-exam"],body.role-servant #contestsRoot [data-act="del"]{display:none!important}
body.role-admin .servant-only{display:none!important}
/* body صفّ فليكس (السايدبار + العمود)، والبانر بيتحط أول عنصر فيه، فكان بياخد ارتفاع الصف
   ويقف عمود جنب السايدبار بدل شريط فوق. flex:0 0 100% بيخليه شريط بعرض الصفحة في أول صف. */
#ktStagingBanner{flex:0 0 100%;align-self:flex-start;position:sticky;top:0;z-index:9999;background:#B45309;color:#fff;text-align:center;
  font-weight:800;font-size:14px;padding:8px 12px;letter-spacing:.2px}
body.role-test-admin .kt-role-chip{background:#FDE68A;color:#92400E}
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
  /* عميل staging = نطاق فيه كلمة staging (مشروع Vercel منفصل على فرع staging) */
  const isStagingHost = host => /(^|[.-])staging([.-]|$)/.test(String(host || (root.location && root.location.hostname) || ''));
  function showStagingBanner() {
    if (!document.body || typeof document.body.prepend !== 'function' || document.getElementById('ktStagingBanner')) return;
    const b = document.createElement('div');
    b.id = 'ktStagingBanner';
    b.textContent = isTestAdmin()
      ? '🧪 وضع الاختبار (test-lab) — البيانات دي تجريبية ومعزولة عن بيانات الخدمة الحقيقية'
      : '🧪 نسخة staging — الكتابة مقفولة لغير حساب الاختبار';
    document.body.prepend(b);
  }
  function set(m) {
    me = m || null;
    injectCss();
    try { root.KTDB.setRole(me && me.role); } catch (_) { /* تجاهل */ }
    document.body.classList.toggle('role-admin', isAdmin());
    document.body.classList.toggle('role-test-admin', isTestAdmin());
    document.body.classList.toggle('role-servant', isServant());
    if (isTestAdmin() || isStagingHost()) showStagingBanner();
    installGuards();
  }
  const get = () => me;
  /* test_admin واجهته واجهة أمين كاملة؛ العزل الحقيقي على السيرفر (migration 0002) */
  const isAdmin = () => !!me && (me.role === 'admin' || me.role === 'test_admin');
  const isTestAdmin = () => !!me && me.role === 'test_admin';
  const isServant = () => !!me && me.role === 'servant';
  const servantId = () => (me && me.servantId) || '';
  /* تصدير بيانات المخدومين (Excel/CSV/JSON/PDF تقارير/كارنيهات QR) لأمين الخدمة بس (I53).
     الإخفاء في CSS فوق، وguardExport هو الحارس عند نقطة التنفيذ نفسها: لو الزر
     ظهر بأي طريق (DOM قديم/أدوات مطوّر) التصدير ما بيتنفذش. فشل مغلق: دور غير
     معروف أو غير محمّل = لا تصدير. النسخة الاحتياطية الكاملة نفس الحكم. */
  const canExport = () => isAdmin();
  function guardExport() {
    if (canExport()) return true;
    /* دور لسه ما اتحمّلش (بداية باردة): فشل مغلق برضه، بس الرسالة ما تظلمش الأمين */
    toast(me ? 'التصدير لأمين الخدمة بس' : 'لسه بيحمّل، جرّب تاني بعد لحظة');
    return false;
  }
  /* الاسم على الشاشة: صاحب الحساب اللي بيدير الحسابات = «مدير النظام»، وأمين الخدمة هو
     الحساب المدعو اللي بيدير الخدمة من غير ما يشوف الحسابات. الاتنين دورهم admin في قاعدة
     البيانات، فالفرق في الصلاحية (canManageAccounts) مش في الدور. */
  const label = () => (!me ? '' : me.role === 'admin' ? (me.canManageAccounts ? 'مدير النظام' : 'أمين خدمة') : me.role === 'test_admin' ? 'أمين اختبار (test-lab)' : 'خادم');

  /* ---------- نطاق الخادم في الاجتماع (نسخة مطابقة لـ kt__scope على السيرفر) ----------
     ثلاث قواعد بالترتيب، وهي نفسها اللي السيرفر بيفحص بيها كل حفظ (kt__servant_check):
       1) متوزّع على فصل/فصول في الاجتماع ده  ⇒ الفصول دي بس.
       2) الاجتماع مفيهوش أي توزيع فصول وهو متوزّع على فقرة  ⇒ كل الصفوف.
       3) غير كده  ⇒ ولا صف.
     أمين الخدمة بره الحساب: عنده كل الصفوف.
     ⚠ أي اختلاف بين الدالة دي و kt__scope معناه إن الواجهة هتعرض شغل السيرفر هيرفضه. */
  const assignedGrades = m => {
    const sid = servantId();
    if (!m || !sid) return [];
    return [...new Set((m.classAssignments || [])
      .filter(c => c && c.servantId === sid)
      .map(c => c.grade)
      .filter(Boolean))];
  };
  function scopeGrades(m) {
    if (!me || !m) return [];
    if (isAdmin()) return ALL_GRADES.slice();
    const mine = assignedGrades(m);
    if (mine.length) return mine;
    const noClassAssignments = (m.classAssignments || []).length === 0;
    const inSegment = (m.segments || []).some(g => g && g.servantId === servantId());
    return (noClassAssignments && inSegment) ? ALL_GRADES.slice() : [];
  }
  /* «متوزّع في الاجتماع» = نفس kt__placed على السيرفر (فقرة أو فصل)، مش نفس نطاق الصفوف */
  const placedIn = m => isAdmin() || (!!m && ((m.segments || []).some(g => g && g.servantId === servantId()) || (m.classAssignments || []).some(c => c && c.servantId === servantId())));
  /* هل الخادم يشوف المخدوم ده في الاجتماع ده؟ نفس شرط الحفظ على السيرفر */
  const canSee = (m, s) => !!me && !!s && (isAdmin() || scopeGrades(m).includes(s.grade));

  /* وصف دوري في اجتماع (للعرض) */
  function myPart(m) {
    const sid = servantId();
    const segs = (m.segments || []).filter(g => g && g.servantId === sid).map(g => g.title || 'فقرة');
    const cls = [...new Set((m.classAssignments || []).filter(c => c && c.servantId === sid).map(c => c.grade))];
    return [segs.length ? 'فقرة: ' + segs.join('، ') : '', cls.length ? 'فصل: ' + cls.join('، ') : ''].filter(Boolean).join(' · ');
  }

  /* ---------- حراسة الواجهة للخادم (الحماية الحقيقية على السيرفر) ---------- */
  let guardsOn = false;
  const SERVANT_VIEWS = null;   /* 1.1.1: كل الصفحات متاحة للخادم */
  const ADMIN_TEXT = /تعديل التوزيعة|اعتماد توزيعة|إنهاء الاجتماع|إعادة فتح|مراجعة واعتماد|اجتماع جديد|تعديل الفقرات|إنشاء اجتماع|حفظ التوزيعة/;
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
        /* مفيش تقييد تنقّل */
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
    return '<div class="dv-st" style="margin-top:8px">دورك: <span class="kt-role-chip ' + (isAdmin() ? 'admin' : '') + '">' + label() + '</span>' + (me.name ? ' · ' + esc(me.name) : '') +
      (me.legacy ? ' · <b>باتش 1.1.0 لسه ما اتشغّلش في Supabase</b>' : '') + '</div>' +
      '<p class="muted small" style="margin:8px 0 4px">' + esc(stTxt) + '. الإشعارات بتوصلك جوه التطبيق (الجرس فوق) أول ما تفتحه أو لو هو مفتوح.</p>' +
      /* الحالة كلها في مكان واحد: الإذن وتسجيل الخلفية حقيقتين مختلفتين، والسطر تحت بيقول
         الناقص بالاسم وبيعرض فعل واحد بس — مش زرار «فعّل» جنب حالة شغّالة. */
      '<div id="pushBox" class="muted small" style="margin-top:8px"></div>';
  }
  async function wirePush(card) {
    const box = card && card.querySelector('#pushBox'); if (!box || !root.KTPush) return;
    const st = await root.KTPush.state();
    const perm = notifState();
    const msg = { on: 'تنبيهات الخلفية: شغّالة على الجهاز ده ✅ (توصلك حتى والتطبيق مقفول).', off: 'تنبيهات الخلفية: مش مفعّلة على الجهاز ده.', denied: 'تنبيهات الخلفية: الإذن ممنوع. افتح إعدادات المتصفح/الموبايل للموقع وفعّل الإشعارات.', unsupported: 'المتصفح ده مش بيدعم تنبيهات الخلفية (جرّب Chrome على أندرويد).', 'ios-install': 'على الآيفون: افتح الموقع في Safari > مشاركة > إضافة إلى الشاشة الرئيسية، وافتحه من الأيقونة، وبعدين فعّل التنبيهات من هنا (iOS 16.4 أو أحدث).' }[st];
    /* الزرار بيقول الناقص: لو التسجيل شغّال مفيش زرار تفعيل؛ ولو الإذن ممنوع مفيش زرار
       لأن الضغط مش هيفيد — بنقول له يفتح إعدادات المتصفح. */
    const action = st === 'on' ? '<div class="lk-actions"><button class="secondary-btn" id="disablePush">إيقافها على الجهاز ده</button></div>'
      : st === 'off' && perm === 'default' ? '<div class="lk-actions"><button class="primary-btn" id="enablePush">تفعيل تنبيهات الخلفية</button></div>'
      : '';
    const missing = st === 'off' && perm === 'denied' ? '<div>الإذن ممنوع من إعدادات الجهاز، فالتسجيل مش هيشتغل قبل ما تسمح بالإشعارات للموقع.</div>' : '';
    box.innerHTML = '<div>' + esc(msg) + '</div>' + missing + action;
    const en = box.querySelector('#enablePush'), dis = box.querySelector('#disablePush');
    if (en) en.onclick = async () => { en.disabled = true; try { await root.KTPush.enable(); toast('اتفعّلت تنبيهات الخلفية'); } catch (e) { toast(e && e.message || 'مقدرتش أفعّل التنبيهات'); } wirePush(card); };
    if (dis) dis.onclick = async () => { try { await root.KTPush.disable(); toast('اتوقفت'); } catch (_) { /* تجاهل */ } wirePush(card); };
  }
  function wireCard(card) {
    /* كارت التنبيهات بقى حالة واحدة في wirePush: مفيش زرار إذن منفصل، فمفيش هنا غير ربطه. */
    wirePush(card);
  }

  /* البركة تحت الآية في الرئيسية: الاسم من سجل الخادم بتاع الحساب الفاتح — نفس مصدر
     الإسناد، مش إعداد ولا إيميل. صاحب الخدمة طلب اللقب المخزَّن + الاسم الأول بس، من غير
     اسم العيلة: «ا.ابانوب اسحق» تطلع «ا. ابانوب». ومفيش أي لقب تاني (أستاذ/تاسوني). */
  function shortServantName(full) {
    const raw = String(full == null ? '' : full).replace(/\s+/g, ' ').trim();
    if (!raw) return '';
    let prefix = '', rest = raw;
    let m = /^([^\s.]{1,3})\.\s*(.+)$/.exec(raw);          /* «ا.ابانوب اسحق» */
    if (m) { prefix = m[1]; rest = m[2]; }
    else {
      m = /^(ا|ت|أ|م)\s+(.+)$/.exec(raw);                  /* «ا ابانوب اسحق» — لقب من غير نقطة */
      if (m) { prefix = m[1]; rest = m[2]; }
    }
    const given = String((rest.split(' ')[0] || '')).replace(/\.+$/, '').trim();
    if (!given) return raw;                                 /* لقب لوحده أو اسم فاضي: الاسم كامل */
    if (/^(ا|ت|أ|م)$/.test(given)) return raw;               /* «ا.» لوحدها ما تطلعش لقب عريان */
    return prefix ? prefix + '. ' + given : given;
  }
  function renderBlessing() {
    const el = document.getElementById('heroBlessing');
    if (!el) return;
    const who = (me && String(me.name || '').trim()) || '';
    if (!who) { el.hidden = true; el.innerHTML = ''; return; }
    el.innerHTML = '<span class="hb-line"><span class="hb-orn">✦</span><span>ربنا يبارك خدمتك يا <span class="hb-name">' + esc(shortServantName(who)) + '</span></span><span class="hb-orn">✦</span></span>'
      + '<span class="hb-foot">خدمة ثانوي</span>';
    el.hidden = false;
  }
  if (root.addEventListener) root.addEventListener('kt:ready', () => setTimeout(renderBlessing, 0));

  root.KTRole = { ALL_GRADES, set, get, isAdmin, shortServantName, isTestAdmin, isServant, isStagingHost, servantId, label, scopeGrades, placedIn, canSee, myPart, cardHtml, wireCard, hideAdminButtons, canExport, guardExport };
})(window);
