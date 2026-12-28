/* خدمة ثانوي — مركز البيانات (data-hub.js)
 * الموضع الواحد لكل ما يتعلق بحفظ البيانات ونقلها: نسخة كاملة، استعادة، نقل الأشخاص، ودليل التصدير للطباعة.
 * لا ينسخ هذا الملف منطق أي وحدة: كل إجراء ينادي الوحدة الموجودة
 * (KTBackup للنسخة الكاملة والاستعادة، KTPeople للأشخاص، KTDrive للدرايف).
 * صيغة النسخة الكاملة واحدة وتأتي من KTBackup نفسها (FORMAT + BACKUP_SCHEMA_VERSION)، فلا صيغة ثانية هنا.
 * ملفات الطباعة (PDF/Excel/CSV) تبقى في مكانها لأنها تعتمد على الفلتر أو الاجتماع المفتوح لحظتها؛
 * هذا الملف يعرض دليلها وينقلك إليها فقط، ولا ينتجها. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmtWhen = iso => { if (!iso) return ''; const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' }); };
  const fmtSize = n => !n ? '' : n < 1048576 ? Math.max(1, Math.round(n / 1024)) + ' ك.ب' : (n / 1048576).toFixed(1) + ' م.ب';
  const REASON = { 'before-restore': 'قبل استعادة', 'before-reset': 'قبل إعادة ضبط', 'before-people-replace': 'قبل استبدال الأشخاص', 'before-import': 'قبل استيراد', 'before-reset-data': 'قبل إعادة ضبط' };

  /* دليل ملفات الطباعة: اسمها، مكانها الحقيقي، وعنصر الواجهة الذي يُنتجها (target قد يكون غير موجود قبل فتح الشاشة). */
  const PRINT_TOOLS = [
    { name: 'Excel المخدومين', where: 'صفحة المخدومين', note: 'حسب الفلتر الظاهر على الشاشة', view: 'students', target: 'exportStudentsXlsxBtn' },
    { name: 'كارنيهات QR', where: 'صفحة المخدومين', note: 'كروت الحضور بالرموز', view: 'students', target: 'qrCardsBtn' },
    { name: 'حضور CSV', where: 'صفحة التقارير', note: 'الفترة المختارة', view: 'reports', target: 'exportCsvBtn' },
    { name: 'تقرير الانتظام PDF', where: 'صفحة الانتظام', note: 'الفترة المختارة', view: 'regularity', target: 'rgExport' },
    { name: 'تقرير الاجتماع PDF', where: 'شاشة الحضور ← تبويب التقرير', note: 'الاجتماع المفتوح', view: 'plans', target: null },
    { name: 'أعياد الميلاد PDF / CSV', where: 'تبويب أعياد الميلاد', note: 'الشهر المختار', view: 'dashboard', target: null },
    { name: 'شهادات المسابقات', where: 'صفحة المسابقات', note: 'مسابقة واحدة أو الكل', view: 'contests', target: null }
  ];

  const backupFormat = () => (root.KTBackup && root.KTBackup.FORMAT) || 'khedmet-thanawy/backup';
  const backupVersion = () => (root.KTBackup && root.KTBackup.BACKUP_SCHEMA_VERSION) || '';

  function stateCounts() {
    const st = (root.KTData && root.KTData.state) || {};
    const n = k => (Array.isArray(st[k]) ? st[k].length : 0);
    return { students: n('students'), servants: n('servants'), meetings: n('meetings'), attendance: n('attendance') };
  }

  /* ---------- سطر الحالة: آخر نسخة على الجهاز، آخر رفع للدرايف، آخر نسخة أمان ---------- */
  async function renderStatus() {
    const box = $('dataHubStatus'); if (!box) return;
    let diag = {};
    try { if (root.KTData && typeof root.KTData.diagnostics === 'function') diag = await root.KTData.diagnostics() || {}; } catch (_) { /* الحالة ليست حرجة */ }
    let safety = null;
    try { if (root.KTBackup && typeof root.KTBackup.getSafetyBackup === 'function') safety = await root.KTBackup.getSafetyBackup(); } catch (_) { /* تجاهل */ }
    let drive = {};
    try { drive = (root.KTDrive && root.KTDrive.cfg) ? (root.KTDrive.cfg() || {}) : {}; } catch (_) { /* تجاهل */ }

    const last = diag.lastBackup || null;
    const sent = drive.last && drive.last.verified ? drive.last : null;
    const unconfirmed = drive.lastUnconfirmed || null;
    const c = diag.counts || {};
    const st = stateCounts();
    const num = k => (c[k] != null ? c[k] : st[k]);

    const tiles = [
      { k: 'آخر نسخة', v: last ? fmtWhen(last.at) : 'لسه مفيش', tone: last ? 'ok' : 'warn' },
      { k: 'آخر رفع للدرايف', v: sent ? fmtWhen(sent.at) + (sent.size ? ' · ' + fmtSize(sent.size) : '') : (unconfirmed ? 'اتبعتت ومش متأكد' : 'لسه مفيش'), tone: sent ? 'ok' : (drive.pending ? 'warn' : '') },
      { k: 'نسخة أمان', v: safety ? fmtWhen(safety.createdAt) : 'لا توجد', tone: safety ? 'ok' : '' }
    ];

    box.innerHTML =
      '<p class="dh-oneline">' +
        tiles.map(t => `<span class="dh-dot${t.tone ? ' dh-' + t.tone : ''}" aria-hidden="true"></span><span class="dh-part"><b>${esc(t.k)}</b> ${esc(t.v)}</span>`).join('<span class="dh-sep" aria-hidden="true">·</span>') +
      '</p>' +
      `<p class="dh-fmt">صيغة واحدة لكل النسخ (إصدار ${esc(backupVersion())})، وبتقرأ الملفات القديمة · البيانات الآن ${num('students')} مخدوم، ${num('attendance')} سجل حضور</p>`;
  }

  /* ---------- دليل التصدير للطباعة ---------- */
  function renderPrint() {
    const box = $('dataHubPrint'); if (!box) return;
    box.innerHTML = PRINT_TOOLS.map((t, i) =>
      `<button type="button" class="dh-pitem" data-print="${i}">` +
      `<span class="dh-pname">${esc(t.name)}</span>` +
      `<span class="dh-pwhere">${esc(t.where)} · ${esc(t.note)}</span>` +
      `<span class="dh-pgo" aria-hidden="true">فتح</span>` +
      `</button>`).join('');
    box.querySelectorAll('[data-print]').forEach(b => {
      b.addEventListener('click', () => jump(PRINT_TOOLS[Number(b.dataset.print)]));
    });
  }

  /* ينقل إلى شاشة الأداة، ولو عنصرها موجود على الشاشة يبرزه. لا يضغطه نيابة عنك. */
  function jump(tool) {
    if (!tool) return;
    try { if (typeof root.go === 'function') root.go(tool.view); } catch (_) { /* تجاهل */ }
    setTimeout(() => {
      const el = tool.target ? $(tool.target) : null;
      if (el && el.offsetParent !== null) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add('dh-hit');
        setTimeout(() => el.classList.remove('dh-hit'), 1800);
      } else {
        const msg = 'الزر في ' + tool.where + (tool.note ? ' (' + tool.note + ')' : '');
        try { root.toast ? root.toast(msg) : null; } catch (_) { /* تجاهل */ }
      }
    }, 140);
  }

  /* ---------- فتح القسم من أي مكان ---------- */
  function open() {
    try { if (typeof root.go === 'function') root.go('settings'); } catch (_) { /* تجاهل */ }
    setTimeout(() => {
      const s = $('dataHubSection');
      if (s) {
        s.scrollIntoView({ behavior: 'smooth', block: 'start' });
        s.classList.add('dh-flash');
        setTimeout(() => s.classList.remove('dh-flash'), 1600);
      }
      render().catch(() => { });
    }, 150);
  }

  async function render() {
    renderPrint();
    await renderStatus();
    try { if (root.KTDrive && root.KTDrive.render) root.KTDrive.render(); } catch (_) { /* كارت الدرايف يرسم نفسه */ }
  }

  function wire() {
    const onReady = () => { render().catch(() => { }); };
    window.addEventListener('kt:ready', onReady);
    if (window.__ktAppReady) onReady();   /* اتحمّل بعد ما التطبيق بقى جاهز */
    document.addEventListener('click', e => {
      if (e.target.closest && e.target.closest('[data-view="settings"]')) setTimeout(() => render().catch(() => { }), 120);
    });
  }
  wire();

  root.KTDataHub = { render, renderStatus, renderPrint, open, jump, PRINT_TOOLS };
})(window);
