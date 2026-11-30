/* خدمة ثانوي — السنكسار القبطي (synaxarium.js)
 * السنكسار كامل (366 يوم · 869 تذكار) بنصوصه منقولة حرفيًا من سنكسار الأنبا تكلا هيمانوت (st-takla.org).
 * التصميم: فهرس خفيف (synaxarium/synaxarium-index.js) بيتحمّل مع التطبيق فيه عناوين تذكارات كل يوم،
 * ونص كل شهر في ملف لوحده (synaxarium/synaxarium-mNN.js) بيتحمّل أول مرة يتفتح فيها يوم من الشهر ده.
 * يعني فتح التطبيق ما بيتقلش، والنص الكامل موجود عند الطلب (وبيفضل في كاش التطبيق بعد أول مرة).
 * اليوم بيتحدد بالتاريخ القبطي اللي الكنيسة بتمشي عليه (eff) — نفس الأساس اللي الأعياد الثابتة في التقويم بتتحسب بيه.
 * الملف ده عرض فقط: ما بيحفظش ولا بيغيّر أي بيانات. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const K = () => root.KTCoptic;
  const IDX = () => root.KTSynaxariumIndex;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const A = n => K().arNum(n);
  const SOURCE = 'https://st-takla.org/Full-Free-Coptic-Books/Synaxarium-or-Synaxarion/Synexarium-or-Synexarion-index.html';
  const CROSS = '<svg class="syn-x" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 9 8 2h8l-1 7 7-1v8l-7-1 1 7H8l1-7-7 1V8z"/><path class="in" d="M12 9.5 14.5 12 12 14.5 9.5 12z"/></svg>';

  /* ---------- التاريخ والمفاتيح ---------- */
  function info(iso) { const c = K().eff(iso); return { m: c.month, d: c.day, name: c.monthName, year: c.year }; }
  function keyOf(iso) { const i = info(iso); return i.m + '-' + i.d; }
  function titles(iso) { const I = IDX(); if (!I || !I.days) return []; return (I.days[keyOf(iso)] || []).slice(); }
  const count = iso => titles(iso).length;
  /* شفيع الكنيسة: الأنبا إبرام أسقف الفيوم (٣ بؤونة) — بيتقدّم في العرض وفي رسالة الجروب */
  const isPatron = t => /الفيوم/.test(t) && /برآم|برام|إبرام/.test(t);
  function patron(iso) { return titles(iso).some(isPatron); }
  /* العنوان في المصدر بينتهي بتكرار التاريخ «(3 بؤونة)» وهو معروض أصلًا فوق؛ بنشيله من العرض فقط، والنص ما بيتغيّرش */
  const cleanTitle = t => String(t || '').replace(/\s*\(\s*[\d٠-٩]+\s+[^()]{1,24}\)\s*$/, '').trim() || String(t || '');

  /* مسار ملفات الشهور بيتحسب من مكان synaxarium.js نفسه (مش من الصفحة) عشان يشتغل من أي مكان */
  const SELF = (document.currentScript && document.currentScript.src) || document.baseURI;

  /* ---------- تحميل نص الشهر عند الطلب ---------- */
  const pending = {};
  function monthNo(iso) { return info(iso).m; }
  function loadMonth(m) {
    const have = root.KTSynaxariumMonths;
    if (have && have[m]) return Promise.resolve(have[m]);
    if (pending[m]) return pending[m];
    pending[m] = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      let done = false;
      const fail = why => { if (done) return; done = true; delete pending[m]; reject(new Error(why)); };
      const ok = () => { const d = root.KTSynaxariumMonths && root.KTSynaxariumMonths[m]; if (!d) return fail('empty'); done = true; resolve(d); };
      s.src = new URL('synaxarium/synaxarium-m' + String(m).padStart(2, '0') + '.js', SELF).href;
      s.async = true; s.onload = ok; s.onerror = () => fail('net');
      setTimeout(() => fail('timeout'), 20000);
      document.head.appendChild(s);
    });
    return pending[m];
  }
  function entries(iso) { return loadMonth(monthNo(iso)).then(all => (all[keyOf(iso)] || []).map(e => ({ title: e.t, text: e.x }))); }

  /* ---------- رسالة الجروب (نص التطبيق، مش نص السنكسار) ---------- */
  function message(iso) {
    const list = titles(iso).map(cleanTitle), H = 'حبايبي شباب ثانوي';
    if (!list.length) return `${H}، كل سنة وانتم طيبين.`;
    const pat = patron(iso);
    const names = list.slice(0, 2).map(n => '«' + n + '»').join('، ') + (list.length > 2 ? ' وغيرهم' : '');
    return `${H}، النهارده تذكار ${names} في الكنيسة.${pat ? '\nوالأنبا إبرام شفيع كنيستنا، نطلب صلواته لنا كلنا.' : '\nنطلب صلواتهم وشفاعتهم لنا كلنا.'}\nنتعلم من حياتهم ونحبهم أكتر، وربنا يبارك أسبوعكم يا شباب.`;
  }

  /* ---------- نافذة السنكسار ---------- */
  let cur = '', openOnce = false;
  const todayIso = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  function dlg() {
    let d = $('synDialog'); if (d) return d;
    d = document.createElement('dialog'); d.id = 'synDialog'; d.className = 'modal syn-modal';
    d.innerHTML = '<div id="synBody"></div>';
    document.body.appendChild(d);
    d.addEventListener('click', e => { if (e.target === d) d.close(); });
    d.addEventListener('keydown', e => {
      if (e.key === 'ArrowLeft') { e.preventDefault(); step(1); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); step(-1); }
    });
    return d;
  }
  function step(n) { const d = K().addDays(cur, n); cur = d; paint(); }
  function open(iso) { cur = iso || todayIso(); const d = dlg(); paint(); if (!d.open) { openOnce = true; d.showModal(); } }

  function paint() {
    const host = $('synBody'); if (!host) return;
    const iso = cur, i = info(iso), list = titles(iso), pat = patron(iso);
    const cop = A(i.d) + ' ' + i.name + ' ' + A(i.year) + ' ش';
    const greg = K().gregText(iso, true);
    const toc = list.length > 1 ? `<nav class="syn-toc" aria-label="تذكارات اليوم">${list.map((t, n) => `<a href="#syn-e-${n + 1}" class="syn-tc" data-jump="${n + 1}"><b>${A(n + 1)}</b>${esc(cleanTitle(t))}</a>`).join('')}</nav>` : '';
    host.innerHTML = `
      <header class="syn-top">
        <div class="syn-ttl">${CROSS}<div><h2>السنكسار</h2><small>${esc(cop)} · ${esc(greg)}</small></div></div>
        <button type="button" class="close-btn" id="synClose" aria-label="إغلاق"><svg class="ico" aria-hidden="true"><use href="#i-x"/></svg></button>
      </header>
      <div class="syn-nav">
        <button type="button" class="syn-arr" id="synPrev" aria-label="اليوم اللي فات"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg></button>
        <div class="syn-mid"><small>سنة ${A(i.year)} ش</small><b>${A(i.d)} ${esc(i.name)}</b><em>${list.length ? A(list.length) + (list.length === 1 ? ' تذكار' : ' تذكارات') : 'مفيش تذكارات'}</em></div>
        <button type="button" class="syn-arr" id="synNext" aria-label="اليوم اللي بعده"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
      </div>
      <div class="syn-bar">
        <button type="button" class="syn-today" id="synToday"${iso === todayIso() ? ' hidden' : ''}>النهارده</button>
        <button type="button" class="syn-cal" id="synCal">التقويم</button>
      </div>
      ${pat ? `<div class="syn-pat">${CROSS}<span>النهارده تذكار شفيع كنيستنا <b>الأنبا إبرام أسقف الفيوم</b></span></div>` : ''}
      ${toc}
      <main class="syn-body" id="synList"><div class="syn-load"><i></i><span>بيتحمّل نص اليوم…</span></div></main>
      <footer class="syn-foot">
        <p>النص منقول حرفيًا من سنكسار الكنيسة القبطية الأرثوذكسية كما هو منشور على <a href="${SOURCE}" target="_blank" rel="noopener">موقع الأنبا تكلا هيمانوت</a> — من غير تلخيص ولا تعديل.</p>
        <p class="syn-warn">للاطمئنان: أي نص بيتقرأ في الكنيسة يرجع للنسخة المطبوعة المعتمدة.</p>
      </footer>`;

    $('synClose').addEventListener('click', () => dlg().close());
    $('synPrev').addEventListener('click', () => step(-1));
    $('synNext').addEventListener('click', () => step(1));
    $('synToday').addEventListener('click', () => { cur = todayIso(); paint(); });
    $('synCal').addEventListener('click', () => { dlg().close(); if (root.KTCopticUI && root.KTCopticUI.openCalendar) root.KTCopticUI.openCalendar(iso); });
    host.querySelectorAll('[data-jump]').forEach(a => a.addEventListener('click', e => {
      e.preventDefault(); const el = $('syn-e-' + a.dataset.jump); if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'start' }); el.classList.remove('syn-hit'); void el.offsetWidth; el.classList.add('syn-hit');
    }));
    host.scrollTop = 0;
    if (openOnce) { host.classList.add('go'); openOnce = false; }

    const want = iso;
    if (!list.length) { $('synList').innerHTML = '<p class="syn-empty">مفيش تذكارات مسجّلة لليوم ده في المصدر.</p>'; return; }
    entries(iso).then(list2 => {
      if (cur !== want) return;                       // اتغيّر اليوم قبل ما التحميل يخلص
      if (!list2.length) { $('synList').innerHTML = '<p class="syn-empty">مفيش تذكارات مسجّلة لليوم ده في المصدر.</p>'; return; }
      $('synList').innerHTML = list2.map((e, n) => `
        <article class="syn-e" id="syn-e-${n + 1}">
          <h3><span class="syn-n">${A(n + 1)}</span><span>${esc(cleanTitle(e.title))}</span></h3>
          <div class="syn-t">${paragraphs(e.text)}</div>
          <div class="syn-acts"><button type="button" class="syn-copy" data-copy="${n}">انسخ النص</button></div>
        </article>`).join('');
      $('synList').querySelectorAll('[data-copy]').forEach(b => b.addEventListener('click', async () => {
        const e = list2[Number(b.dataset.copy)];
        const ok = await copyText(cleanTitle(e.title) + '\n\n' + e.text);
        if (typeof toast === 'function') toast(ok ? 'اتنسخ النص' : 'مقدرتش أنسخ. حدد النص وانسخه بإيدك');
      }));
    }).catch(() => {
      if (cur !== want) return;
      $('synList').innerHTML = `<div class="syn-err"><b>مقدرتش أحمّل نص اليوم ده.</b><p>محتاج نت أول مرة تفتح يوم من شهر «${esc(i.name)}»؛ بعد كده بيفضل محفوظ في التطبيق.</p><button type="button" class="primary-btn" id="synRetry">جرّب تاني</button></div>`;
      const r = $('synRetry'); if (r) r.addEventListener('click', () => { delete pending[i.m]; paint(); });
    });
  }
  /* النص زي ما هو: كل سطر جديد بيتعرض كما هو، والفقرات المنفصلة بسطر فاضي تبقى فقرات */
  function paragraphs(text) {
    return String(text || '').split(/\n{2,}/).map(p => '<p>' + esc(p).replace(/\n/g, '<br>') + '</p>').join('');
  }
  async function copyText(text) {
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; } } catch (_) { }
    try { const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;opacity:0'; document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length); const ok = document.execCommand && document.execCommand('copy'); ta.remove(); return !!ok; } catch (_) { return false; }
  }

  root.KTSynax = { titles, count, patron, message, open, info, keyOf, cleanTitle, entries, loadMonth, SOURCE };
})(window);
