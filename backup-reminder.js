/* خدمة ثانوي — تذكير النسخة الاحتياطية (backup-reminder.js)
 * بدون خادم: التذكير بيظهر جوه التطبيق (بانر في الرئيسية) لما تفتحه، لو آخر نسخة أقدم من المدة المختارة.
 * مفيش إشعارات خلفية: التطبيق مش قادر يصحّى الموبايل لوحده من غير خادم. */
(function (root) {
  'use strict';
  const KEY = 'kt-backup-reminder-v1', DAY = 86400000, $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const DAYS = { 7: 'كل أسبوع', 14: 'كل أسبوعين', 30: 'كل شهر' };
  function cfg() { let c = {}; try { c = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (_) { } return { enabled: c.enabled !== false, days: DAYS[c.days] ? Number(c.days) : 7, snoozeUntil: c.snoozeUntil || 0 }; }
  function put(c) { try { localStorage.setItem(KEY, JSON.stringify(c)); } catch (_) { } }
  async function lastAt() { try { const m = await root.KTDB.getMeta('lastBackup'); return m && m.at ? Date.parse(m.at) : 0; } catch (_) { return 0; } }
  /* يحسب الحالة: {due, last, ageDays} — now قابل للحقن للاختبار */
  async function status(now, last) {
    now = now || Date.now(); if (last === undefined) last = await lastAt(); const c = cfg();
    const hasData = !!(root.KTData && root.KTData.state && ((root.KTData.state.students || []).length || (root.KTData.state.meetings || []).length));
    const ageDays = last ? Math.floor((now - last) / DAY) : null;
    const due = c.enabled && hasData && c.snoozeUntil <= now && (!last || now - last >= c.days * DAY);
    return { due, last, ageDays, enabled: c.enabled, days: c.days, hasData };
  }
  async function renderBanner() {
    const host = $('dashboardView'); if (!host) return; let el = $('backupBanner'); const s = await status();
    if (!s.due) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('div'); el.id = 'backupBanner'; el.className = 'bk-banner'; el.setAttribute('role', 'status'); host.insertBefore(el, host.firstChild); }
    el.innerHTML = '<div class="bk-ico" aria-hidden="true"><svg class="ico" focusable="false"><use href="#i-shield"/></svg></div><div class="bk-txt"><strong>' + (s.last ? 'آخر نسخة احتياطية من ' + s.ageDays + ' يوم' : 'لسه ماعملتش نسخة احتياطية') + '</strong><span>بياناتك على الموبايل ده بس. لو ضاع أو اتمسح التطبيق كل حاجة تضيع. النسخة بتتنزل ملف تقدر تبعته لنفسك أو تحطه على درايف.</span></div><div class="bk-act"><button type="button" class="primary-btn" id="bkNow">اعمل نسخة الآن</button><button type="button" class="secondary-btn" id="bkLater">فكرني بكرة</button></div>';
    $('bkNow').onclick = async () => { try { await root.KTSettings.exportFullBackup(); } catch (_) { } renderBanner(); renderCard(); };
    $('bkLater').onclick = () => { const c = cfg(); c.snoozeUntil = Date.now() + DAY; put(c); renderBanner(); };
  }
  async function renderCard() {
    const card = $('backupCard'); if (!card) return; const s = await status(), c = cfg();
    const fmt = t => t ? new Date(t).toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' }) : 'لسه ماعملتش';
    card.innerHTML = '<div class="settings-card nobox"><div class="settings-icon" aria-hidden="true"><svg class="ico" aria-hidden="true" focusable="false"><use href="#i-shield"/></svg></div><div><h3>تذكير النسخة الاحتياطية</h3><p>آخر نسخة: <b>' + esc(fmt(s.last)) + '</b>. التذكير بيظهر في الرئيسية لما تفتح التطبيق لو النسخة قديمة.</p><p class="muted small">التذكير جوه التطبيق بس. التطبيق مش بيقدر يبعت إشعار وهو مقفول من غير خادم.</p></div></div>' +
      '<label class="stack-label bk-row" for="bkOn"><span>فعّل التذكير</span><input type="checkbox" id="bkOn"' + (c.enabled ? ' checked' : '') + '></label>' +
      '<label class="stack-label" for="bkDays">فكرني<select id="bkDays">' + Object.keys(DAYS).map(d => '<option value="' + d + '"' + (Number(d) === c.days ? ' selected' : '') + '>' + DAYS[d] + '</option>').join('') + '</select></label>' +
      '<div class="lk-actions"><button type="button" class="primary-btn" id="bkNow2">اعمل نسخة الآن</button></div>';
    $('bkOn').onchange = e => { const x = cfg(); x.enabled = e.target.checked; put(x); renderBanner(); };
    $('bkDays').onchange = e => { const x = cfg(); x.days = Number(e.target.value); x.snoozeUntil = 0; put(x); renderBanner(); renderCard(); };
    $('bkNow2').onclick = async () => { try { await root.KTSettings.exportFullBackup(); } catch (_) { } renderBanner(); renderCard(); };
  }
  function refresh() { renderBanner(); renderCard(); }
  if (root.KTBackup && !root.KTBackup._rem) { const o = root.KTBackup.exportDownload; root.KTBackup.exportDownload = async function () { const b = await o.apply(this, arguments); setTimeout(refresh, 50); return b; }; root.KTBackup._rem = true; }
  root.KTBackupReminder = { status, cfg, refresh, renderBanner, renderCard };
  window.addEventListener('kt:ready', refresh);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') renderBanner(); });
  document.addEventListener('click', e => { if (e.target.closest && e.target.closest('[data-view="settings"]')) setTimeout(renderCard, 80); });
})(window);

