/* خدمة ثانوي — واجهة التقويم القبطي (coptic-ui.js)
 * بطاقة في الرئيسية (التاريخ القبطي + مناسبات اليوم + تنبيه الاجتماع القادم «حضّر درس عن…») ونافذة تقويم شهري + مناسبات خاصة.
 * المناسبات الخاصة تُحفظ في settings.customOccasions. لا يُرسَل شيء تلقائيًا أبدًا: التهنئة تُجهَّز فقط ويدوس الخادم إرسال. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id), K = () => root.KTCoptic;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const S = () => root.KTData.state, A = n => K().arNum(n);
  const todayIso = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const customs = () => { const s = S(); s.settings = s.settings || {}; return Array.isArray(s.settings.customOccasions) ? s.settings.customOccasions : []; };
  const greetFor = (occ, studentName) => String((occ && occ.greeting) || K().GREET_FEAST).replace(/\{المناسبة\}/g, occ.name).replace(/\{اسم المخدوم\}/g, studentName || '{اسم المخدوم}');

  const CROSS = '<svg class="co-x" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 9 8 2h8l-1 7 7-1v8l-7-1 1 7H8l1-7-7 1V8z"/><path class="in" d="M12 9.5 14.5 12 12 14.5 9.5 12z"/></svg>';
  const CHEV = d => `<svg viewBox="0 0 24 24" class="co-chev" aria-hidden="true"><path d="${d}"/></svg>`;
  let enter = false;
  /* السنكسار القبطي (synaxarium.js): عناوين تذكارات اليوم من الفهرس. النص الكامل في نافذة السنكسار. */
  const synTitles = t => { try { return root.KTSynax ? root.KTSynax.titles(t) : []; } catch (_) { return []; } };
  const synPatron = t => { try { return !!(root.KTSynax && root.KTSynax.patron(t)); } catch (_) { return false; } };
  const synClean = t => (root.KTSynax ? root.KTSynax.cleanTitle(t) : String(t || ''));
  const synNames = (list, n) => list.slice(0, n).map(x => esc(synClean(x))).join('، ') + (list.length > n ? ' (+' + A(list.length - n) + ')' : '');
  const synaxLine = (t, when) => { const list = synTitles(t); if (!list.length) return ''; const more = list.length > 1 ? ' (+' + A(list.length - 1) + ')' : ''; return `<p class="co-sl${synPatron(t) ? ' pat' : ''}">${when} تذكار «${esc(synClean(list[0]))}»${more}. ${synPatron(t) ? 'ده شفيع الكنيسة. ' : ''}ممكن تحضّر درس عن القديس.</p>`; };
  /* رسالة الجروب بتتعرض بس لما تفيد: صوم الموسم (بداية الصوم) في يوم بدايته نفسه فقط، وقبل كده بيوم من الرئيسية. بعد ما الصوم يبدأ مفيش رسالة «بداية». الأعياد: النهارده أو الجاي، مش اللي عدّت. */
  function msgOk(o, sel, t) {
    if (o.type === 'fast') { if (o.kind === 'season') return sel === o.start && o.start >= t; return o.kind === 'day' && (o.end || o.start) >= t; }
    return (o.end || o.start) >= t;
  }
  function nextMeeting(st, t) { return st.meetings.filter(m => m && m.date && m.date >= t && m.status !== 'cancelled').sort((a, b) => a.date.localeCompare(b.date) || String(a.startTime || '').localeCompare(String(b.startTime || '')))[0] || null; }
  function lessonLine(n) {
    const o = n.occ, nm = '«' + o.name + '»';
    if (n.rel === 'on') return `الاجتماع يوم ${nm}. حضّر درس عنه.`;
    if (n.rel === 'during') return `الاجتماع في ${nm}${n.day && o.total ? ' (يوم ' + A(n.day) + ' من ' + A(o.total) + ')' : ''}. حضّر درس عن ${esc(o.topic || o.name)}.`;
    if (n.rel === 'soon') return o.type === 'fast' ? `${nm} بيبدأ بعد الاجتماع بـ ${A(n.days)} يوم. حضّر درس عن ${esc(o.topic || o.name)}.` : `${nm} بعد الاجتماع بـ ${A(n.days)} يوم. حضّر درس عنه.`;
    return `${nm} كان من ${A(-n.days)} يوم. ممكن تفتكره في الاجتماع.`;
  }
  const clsOf = o => o.type === 'fast' ? 'fast' : o.type === 'custom' ? 'cus' : o.kind === 'church' ? 'feast church' : o.kind === 'month' ? 'feast mon' : o.kind === 'angel' ? 'feast angel' : 'feast';
  const chip = (o, t) => { const cls = clsOf(o); const extra = (o.type === 'fast' && o.total && o.kind === 'season') ? ' · يوم ' + A(K().dayNumber(o, t)) + ' من ' + A(o.total) : ''; return `<span class="co-chip ${cls}">${esc(o.name)}${extra}</span>`; };

  function render() {
    const host = $('dashboardView'); if (!host || !root.KTData || !K()) return; let el = $('copticCard');
    if (!el) { el = document.createElement('section'); el.id = 'copticCard'; el.className = 'co-card co-enter'; el.insertAdjacentHTML('afterbegin', '<div class="co-band" aria-hidden="true"></div>'); el.addEventListener('animationend', () => el.classList.remove('co-enter'), { once: true }); el.setAttribute('aria-label', 'التقويم القبطي'); const nm = $('nextMeetingCard'); if (nm && nm.parentNode === host) nm.insertAdjacentElement('afterend', el); else host.insertBefore(el, host.children[1] || null); el.addEventListener('click', e => { if (e.target.closest('[data-gm]')) { openGroup(e.target.closest('[data-gm]').dataset.gm); return; } if (e.target.closest('[data-syn]')) { root.KTSynax.open(e.target.closest('[data-syn]').dataset.syn); return; } if (e.target.closest('[data-co-open]')) openCalendar(e.target.closest('[data-co-open]').dataset.coOpen || todayIso()); }); }
    try {
      const t = todayIso(), info = K().dayInfo(t, customs()), chips = info.fasts.concat(info.feasts, info.custom).map(o => chip(o, t)).join('') + (info.weekly && !info.fasts.length ? `<span class="co-chip wk">${K().weekday(t) === 3 ? 'صيام الأربعاء' : 'صيام الجمعة'}</span>` : '');
      const sTd = synTitles(t), saintBox = sTd.length ? `<button type="button" class="co-sd syn-open${synPatron(t) ? ' pat' : ''}" data-syn="${t}" aria-label="افتح السنكسار"><small>السنكسار</small><span>${synNames(sTd, 2)}</span><em>اقرأ</em></button>` : '';
      const strip = (() => { const T = K(); const list = suggestions(t).slice(0, 2); if (!list.length) return ''; return `<div class="co-gs"><small>رسالة الجروب</small>${list.map(o => `<div class="co-gr"><span>${esc(o.name)}</span>${sentOn(o.id) ? sentTag(o.id) : ''}<button type="button" class="co-greet" data-gm="${esc(o.id)}">${sentOn(o.id) ? 'عدّل' : 'جهّزها'}</button></div>`).join('')}</div>`; })();
      const m = nextMeeting(S(), t); let ban = '';
      if (m) { const near = K().nearMeeting(m.date, customs()), when = K().WEEKDAYS[K().weekday(m.date)] + ' ' + A(Number(m.date.slice(8, 10))) + '/' + A(Number(m.date.slice(5, 7)));
        ban = near.length ? `<div class="co-nm"><b>حضّر للاجتماع القادم (${when})</b>${near.map(n => `<p>${lessonLine(n)}</p>`).join('')}${synaxLine(m.date, 'يوم الاجتماع')}</div>` : (synTitles(m.date).length ? `<div class="co-nm"><b>حضّر للاجتماع القادم (${when})</b>${synaxLine(m.date, 'يوم الاجتماع')}</div>` : `<div class="co-nm calm"><small>الاجتماع القادم ${when} · مفيش مناسبة قريبة منه.</small></div>`); }
      el.innerHTML = `<div class="co-head"><div class="co-hm">${CROSS}<div><small>التاريخ القبطي</small><b>${esc(K().copticText(t, true))}</b><span>${esc(K().gregText(t, false))}</span></div></div><button type="button" class="secondary-btn" data-co-open="${t}">التقويم</button></div>${chips ? `<div class="co-chips">${chips}</div>` : ''}${saintBox}${strip}${ban}`;
    } catch (e) { el.hidden = true; console.error(e); }
  }

  /* ---------- نافذة التقويم ---------- */
  let view = { y: 0, m: 0, sel: '' };
  function dlg() { let d = $('coDialog'); if (d) return d; d = document.createElement('dialog'); d.id = 'coDialog'; d.className = 'modal co-modal'; d.innerHTML = '<div id="coBody"></div>'; document.body.appendChild(d); d.addEventListener('click', e => { if (e.target === d) d.close(); }); return d; }
  function openCalendar(iso) { const p = K().parse(iso || todayIso()); view = { y: p.y, m: p.m, sel: iso || todayIso() }; enter = true; const d = dlg(); paint(); if (!d.open) d.showModal(); }
  let slideDir = '';
  function paint() {
    const T = K(), t = todayIso(), first = T.iso(view.y, view.m, 1), dim = new Date(view.y, view.m, 0).getDate(), last = T.iso(view.y, view.m, dim);
    const occ = T.between(first, last, customs()), lead = (T.weekday(first) + 1) % 7;   // الأسبوع يبدأ السبت
    const meets = new Set(S().meetings.filter(m => m && m.date >= first && m.date <= last).map(m => m.date));
    const c1 = T.toCoptic(first), c2 = T.toCoptic(last), cm = c1.monthName === c2.monthName ? c1.monthName : c1.monthName + ' - ' + c2.monthName;
    let cells = ''; for (let i = 0; i < lead; i++) cells += '<i class="co-e"></i>';
    for (let d = 1, row0 = Math.floor(lead / 7); d <= dim; d++) {
      const s = T.iso(view.y, view.m, d), inf = T.dayInfo(s, customs()), dots = (inf.feasts.length ? '<u class="f' + (inf.feasts.some(o => o.kind === 'church') ? ' ch' : '') + '"></u>' : '') + (inf.fasts.length ? '<u class="s"></u>' : inf.weekly ? '<u class="w"></u>' : '') + (inf.custom.length ? '<u class="c"></u>' : '');
      const row = Math.floor((lead + d - 1) / 7); cells += `<button type="button" style="--r:${row}" class="co-d${inf.fasts.length ? ' fs' : ''}${inf.feasts.length ? ' fe' : ''}${inf.feasts.some(o => o.kind === 'church') ? ' chd' : ''}${inf.feasts.some(o => o.kind === 'angel') ? ' agd' : ''}${s === t ? ' today' : ''}${s === view.sel ? ' sel' : ''}${meets.has(s) ? ' mt' : ''}" data-d="${s}" aria-label="${esc(T.gregText(s, true) + ' ' + T.copticText(s, false))}"><b>${A(d)}</b><small>${A(T.toCoptic(s).day)}</small><span>${dots}</span></button>`;
    }
    const sel = view.sel, si = T.dayInfo(sel, customs()), sm = S().meetings.filter(m => m && m.date === sel);
    const dayList = si.feasts.concat(si.fasts, si.custom).map(o => `<li class="${clsOf(o)}"><b>${esc(o.name)}</b>${o.type === 'fast' && o.total && o.kind === 'season' ? `<small>يوم ${A(T.dayNumber(o, sel))} من ${A(o.total)}</small>` : ''}${o.note ? `<small>${esc(o.note)}</small>` : ''}${sentTag(o.id)}${msgOk(o, sel, t) ? `<button type="button" class="co-greet" data-gm="${esc(o.id)}">رسالة للجروب</button>` : ''}</li>`).join('') + (si.weekly && !si.fasts.length ? '<li class="wk"><b>صيام ' + (T.weekday(sel) === 3 ? 'الأربعاء' : 'الجمعة') + '</b></li>' : '');
    const sTl = synTitles(sel), saintLi = sTl.length ? `<li class="saint${synPatron(sel) ? ' pat' : ''}"><small class="co-tg">السنكسار${sTl.length > 1 ? ' (' + A(sTl.length) + ')' : ''}</small><b>${sTl.map(x => esc(synClean(x))).join('، ')}</b><div class="co-syn-row"><button type="button" class="co-read" data-syn="${sel}">اقرأ السنكسار</button>${sentTag('saint:' + sel)}${sel >= t ? `<button type="button" class="co-greet" data-gm="saint:${sel}">رسالة للجروب</button>` : ''}</div></li>` : '';
    const up = T.between(t, T.addDays(t, 60), customs()).filter(o => o.type !== 'fast' || o.kind !== 'day' || true).slice(0, 14);
    $('coBody').innerHTML = `<div class="co-top"><button type="button" class="close-btn" id="coClose" aria-label="إغلاق"><svg class="ico" aria-hidden="true"><use href="#i-x"/></svg></button><div class="co-ttl">${CROSS}<h2>التقويم القبطي</h2><small>${esc(T.copticText(t, true))}</small></div></div><div class="co-band" aria-hidden="true"></div>
      <div class="co-nav"><button type="button" class="co-arr" id="coPrev" aria-label="الشهر اللي قبله">${CHEV('M9 5l7 7-7 7')}</button><div class="co-mh"><strong>${esc(cm)}</strong><span>${esc(T.G_MONTHS[view.m - 1])} ${A(view.y)}</span><em>${A(c1.year)} ش</em></div><button type="button" class="co-arr" id="coNext" aria-label="الشهر اللي بعده">${CHEV('M15 5l-7 7 7 7')}</button></div>
      <div class="co-orn" aria-hidden="true"><i></i></div>
      <div class="co-wk">${['السبت', 'الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة'].map(x => `<span>${x.slice(0, 3)}</span>`).join('')}</div><div class="co-grid">${cells}</div>
      <div class="co-legend"><span><u class="f"></u>عيد</span><span><u class="s"></u>صوم</span><span><u class="w"></u>صيام أربعاء/جمعة</span><span><u class="c"></u>خاصة</span><span><i class="mt"></i>اجتماع</span></div>
      <section class="co-sec"><h3><i class="co-dm"></i>${esc(T.gregText(sel, true))}</h3><p class="co-sub">${esc(T.copticText(sel, false))}${sm.length ? ' · ' + sm.map(m => 'اجتماع: ' + esc(m.name || '')).join('، ') : ''}</p>${dayList ? `<ul class="co-list">${dayList}${saintLi}</ul>` : (saintLi ? `<ul class="co-list">${saintLi}</ul>` : '<p class="muted small">مفيش مناسبة في اليوم ده.</p>')}</section>
      <section class="co-sec"><h3><i class="co-dm"></i>الجاي في ٦٠ يوم</h3><ul class="co-list">${up.map(o => `<li class="${clsOf(o)}"><b>${esc(o.name)}</b><small>${esc(T.gregText(o.start, false))}${o.end !== o.start ? ' إلى ' + esc(T.gregText(o.end, false)) : ''}</small></li>`).join('')}</ul></section>
      <section class="co-sec"><h3><i class="co-dm"></i>مناسبة خاصة بالخدمة</h3><div class="co-form"><input id="coName" maxlength="60" placeholder="اسم المناسبة (مثلًا: رحلة الخدمة)"><input type="date" id="coDate" value="${sel}"><label class="co-chk"><input type="checkbox" id="coYearly"> تتكرر كل سنة</label><input id="coNote" maxlength="120" placeholder="ملاحظة (اختياري)"><button type="button" class="primary-btn" id="coAdd">ضيف المناسبة</button></div>
      ${customs().length ? `<ul class="co-list">${customs().map(c => `<li class="cus"><b>${esc(c.name)}</b><small>${esc(c.date)}${c.yearly ? ' · كل سنة' : ''}</small><button type="button" class="co-del" data-del="${esc(c.id)}">حذف</button></li>`).join('')}</ul>` : ''}</section>`;
    { const g = $('coBody').querySelector('.co-grid'); if (g && slideDir) g.classList.add('sl-' + slideDir); if (g && (enter || slideDir)) g.classList.add('go'); const tp = $('coBody').querySelector('.co-top'); if (tp && enter) tp.classList.add('go'); slideDir = ''; enter = false; }
    $('coClose').addEventListener('click', () => dlg().close());
    $('coPrev').addEventListener('click', () => { slideDir = 'p'; view.m--; if (view.m < 1) { view.m = 12; view.y--; } paint(); }); $('coNext').addEventListener('click', () => { slideDir = 'n'; view.m++; if (view.m > 12) { view.m = 1; view.y++; } paint(); });
    $('coBody').querySelectorAll('.co-d').forEach(b => b.addEventListener('click', () => { view.sel = b.dataset.d; paint(); }));
    $('coAdd').addEventListener('click', addCustom);
    $('coBody').querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', () => delCustom(b)));
    $('coBody').querySelectorAll('[data-gm]').forEach(b => b.addEventListener('click', () => openGroup(b.dataset.gm)));
    $('coBody').querySelectorAll('[data-syn]').forEach(b => b.addEventListener('click', () => { const iso = b.dataset.syn; dlg().close(); root.KTSynax.open(iso); }));
  }
  async function addCustom() {
    const name = $('coName').value.trim(), date = $('coDate').value; if (!name) { toast('اكتب اسم المناسبة'); return; } if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) { toast('اختار التاريخ'); return; }
    const st = S(); st.settings = st.settings || {}; const list = (st.settings.customOccasions || []).slice(); const rec = { id: typeof uid === 'function' ? uid('X') : 'X' + Date.now().toString(36), name, date, yearly: $('coYearly').checked, note: $('coNote').value.trim() };
    const prev = st.settings.customOccasions; st.settings.customOccasions = list.concat(rec);
    if (typeof trySave === 'function' && !(await trySave())) { st.settings.customOccasions = prev; return; }
    toast('اتضافت المناسبة'); view.sel = date; const p = K().parse(date); view.y = p.y; view.m = p.m; paint(); render();
  }
  async function delCustom(b) {
    if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'تأكيد الحذف'; setTimeout(() => { if (b.isConnected) { b.dataset.sure = ''; b.textContent = 'حذف'; } }, 3000); return; }
    const st = S(), prev = st.settings.customOccasions; st.settings.customOccasions = (prev || []).filter(c => c.id !== b.dataset.del);
    if (typeof trySave === 'function' && !(await trySave())) { st.settings.customOccasions = prev; return; } toast('اتحذفت'); paint(); render();
  }
  /* ---------- رسالة المناسبة للجروب ----------
   * بيجهّز نص قابل للتعديل لكل مناسبة. الإرسال بيتم من واتساب نفسه: رابط wa.me بيفتح واتساب بالنص والخادم بيختار الجروب ويدوس إرسال.
   * مفيش إرسال تلقائي ولا ربط بالجروب (رابط دعوة الجروب مبيقبلش نص جاهز). النص المعدّل وعلامة «اتبعتت» بيتحفظوا في settings.groupMsgs / groupSent. */
  const gset = () => { const st = S(); st.settings = st.settings || {}; st.settings.groupMsgs = st.settings.groupMsgs || {}; st.settings.groupSent = st.settings.groupSent || {}; return st.settings; };
  const sentOn = id => { const v = ((S().settings || {}).groupSent || {})[id]; return v || ''; };
  const sentTag = id => sentOn(id) ? '<small class="co-sent"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>اتبعتت على الجروب</small>' : '';
  function occById(id) {
    const T = K(), m = /(\d{4}-\d{2}-\d{2})/.exec(id || ''); if (!m) return null; const d = m[1];
    if (id.indexOf('saint:') === 0) { const list = synTitles(d); return list.length ? { id, type: 'saint', kind: 'saint', name: list.slice(0, 3).map(synClean).join('، '), names: list.map(synClean), patron: synPatron(d), start: d } : null; }
    return T.between(d, d, customs()).find(x => x.id === id) || null;
  }
  function groupDefault(o) {
    const nm = o.name, H = 'حبايبي شباب ثانوي';
    if (o.type === 'saint') return root.KTSynax ? root.KTSynax.message(o.start) : `${H}، النهارده تذكار «${o.names.slice(0, 3).join('، ')}» في الكنيسة.`;
    if (o.type === 'custom') return `يا شباب، تذكير بـ«${nm}».${o.note ? '\n' + o.note : ''}\nنفرح بوجودكم كلكم، وربنا يبارككم.`;
    if (o.type === 'fast') return o.kind === 'day' ? `يا شباب، «${nm}» في الكنيسة.\nربنا يقبل صومكم وصلواتكم ويقوّيكم.` : `يا شباب، صوم مبارك! بداية «${nm}».\nربنا يقوّيكم ويقبل صومكم وصلواتكم.\nوخلّوا الصوم فرصة نقرّب فيها أكتر من ربنا.`;
    if (o.kind === 'church') return `${H}، كل سنة وكنيستنا بخير بمناسبة «${nm}».\nشفيعنا الأنبا إبرام يصلّي عنا، وربنا يبارك خدمتنا وكل واحد فيكم.\nده عيد كنيستنا، ومستنيين نفرح فيه كلنا مع بعض.`;
    if (o.kind === 'month') return `${nm} مبارك يا شباب!\nشهر التسبحة والاستعداد لعيد الميلاد، وربنا يعطينا نفرح فيه كلنا.\nيارب نشوفكم كلكم في الكنيسة والتسبحة.`;
    if (o.kind === 'angel') return `${H}، كل سنة وانتم طيبين بمناسبة «${nm}».\nشفاعته تحرسنا وتحفظنا كلنا.\nربنا يبارك حياتكم يا شباب.`;
    if (/القيامة المجيد/.test(nm)) return 'المسيح قام! بالحقيقة قام.\nكل سنة وانتم طيبين يا شباب، وربنا يفرّح قلوبكم بقيامته المجيدة.\nوتكون القيامة بداية جديدة وفرح في حياتكم كلها.';
    return `${H}، كل سنة وانتم طيبين بمناسبة «${nm}».\nربنا يبارك حياتكم ويفرّح قلوبكم ويحفظكم يا شباب.\nصلّوا لبعض وافتكروا إن ربنا معاكم في كل خطوة.\nمستنيينكم في الكنيسة ونفرح مع بعض.`;
  }
  const waUrl = text => 'https://wa.me/?text=' + encodeURIComponent(text);
  async function copyText(text) {
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); return true; } } catch (_) { }
    try { const ta = document.createElement('textarea'); ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;opacity:0'; document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length); const ok = document.execCommand && document.execCommand('copy'); ta.remove(); return !!ok; } catch (_) { return false; }
  }
  function gdlg() { let d = $('gmDialog'); if (d) return d; d = document.createElement('dialog'); d.id = 'gmDialog'; d.className = 'modal gm-modal'; document.body.appendChild(d); d.addEventListener('click', e => { if (e.target === d) d.close(); }); return d; }
  function openGroup(id) {
    const o = occById(id); if (!o) { toast('المناسبة مش لاقيها'); return; }
    const d = gdlg(), def = groupDefault(o), saved = gset().groupMsgs[id], date = o.start || (/(\d{4}-\d{2}-\d{2})/.exec(id) || [])[1];
    const canShare = typeof navigator.share === 'function';
    d.innerHTML = `<div class="gm-head"><div><small>رسالة للجروب</small><h2>${esc(o.type === 'saint' ? 'السنكسار' : o.name)}</h2><span>${esc(K().gregText(date, true))}</span></div><button type="button" class="close-btn" id="gmClose" aria-label="إغلاق"><svg class="ico" aria-hidden="true"><use href="#i-x"/></svg></button></div>
      <label class="gm-l" for="gmText">النص (عدّل فيه زي ما تحب)</label><textarea id="gmText" rows="7" maxlength="900">${esc(saved != null ? saved : def)}</textarea>
      <div class="gm-meta"><span id="gmCount"></span><button type="button" class="co-link" id="gmReset">رجّع النص الأصلي</button></div>
      <div class="gm-act"><button type="button" class="primary-btn" id="gmWa">افتح واتساب بالنص</button>${canShare ? '<button type="button" class="secondary-btn" id="gmShare">شارك</button>' : ''}<button type="button" class="secondary-btn" id="gmCopy">انسخ النص</button></div>
      <p class="gm-note">واتساب هيفتح والنص جاهز، وانت اللي بتختار الجروب وتدوس إرسال. التطبيق مبيبعتش لوحده. لو واتساب مفتحش، دوس «انسخ النص» والصقه في الجروب.</p>
      <div class="gm-done" id="gmDone"></div>`;
    const ta = $('gmText'), cnt = () => { $('gmCount').textContent = A(ta.value.length) + ' حرف'; };
    const keep = async () => { const g = gset(); const v = ta.value.trim(); if (v && v !== def) g.groupMsgs[id] = ta.value; else delete g.groupMsgs[id]; if (typeof trySave === 'function' && !(await trySave())) { if (typeof toast === 'function') toast('تعذر الحفظ، حاول تاني'); return false; } return true; };
    const doneUi = () => { const v = sentOn(id); $('gmDone').innerHTML = v ? `<span class="co-sent big"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>اتعلّمت إنها اتبعتت على الجروب</span><button type="button" class="co-link" id="gmUnmark">إلغاء العلامة</button>` : '<button type="button" class="secondary-btn" id="gmMark">علّمت إني بعتّها على الجروب</button>';
      const u = $('gmUnmark'), m = $('gmMark'); if (u) u.addEventListener('click', async () => { const prev = gset().groupSent[id]; delete gset().groupSent[id]; if (typeof trySave === 'function' && !(await trySave())) { if (prev) gset().groupSent[id] = prev; if (typeof toast === 'function') toast('تعذر الحفظ، حاول تاني'); return; } doneUi(); refresh(); }); if (m) m.addEventListener('click', async () => { if (!(await keep())) return; gset().groupSent[id] = new Date().toISOString(); if (typeof trySave === 'function' && !(await trySave())) { delete gset().groupSent[id]; if (typeof toast === 'function') toast('تعذر الحفظ، حاول تاني'); return; } doneUi(); refresh(); toast('اتسجلت إنك بعتّها على الجروب'); }); };
    const refresh = () => { try { render(); if (dlg().open) paint(); } catch (_) { } };
    cnt(); doneUi(); ta.addEventListener('input', cnt);
    $('gmClose').addEventListener('click', () => d.close());
    $('gmReset').addEventListener('click', () => { ta.value = def; cnt(); });
    $('gmWa').addEventListener('click', async () => { const t = ta.value.trim(); if (!t) { toast('اكتب نص الرسالة'); return; } await keep(); const u = waUrl(t); if (u.length > 1900) { toast('النص طويل على رابط واتساب. استخدم «انسخ النص» أو قصّره'); return; } window.open(u, '_blank', 'noopener'); });
    if ($('gmShare')) $('gmShare').addEventListener('click', async () => { const t = ta.value.trim(); if (!t) return; await keep(); try { await navigator.share({ text: t }); } catch (e) { if (e && e.name !== 'AbortError') toast('المشاركة مش شغالة هنا. استخدم «انسخ النص»'); } });
    $('gmCopy').addEventListener('click', async () => { const t = ta.value.trim(); if (!t) return; await keep(); toast(await copyText(t) ? 'اتنسخ. الصقه في الجروب' : 'مقدرتش أنسخ. حدد النص وانسخه بإيدك'); });
    if (!d.open) d.showModal();
  }
  /* اقتراحات رسائل المناسبة لنافذة الافتقاد */
  function suggestions(t) {
    t = t || todayIso(); const T = K();
    /* صوم الموسم: يوم بدايته أو اليوم اللي قبله بس. الأعياد والمناسبات الخاصة: من النهارده لحد ٣ أيام قدّام (اللي عدّت مش بتظهر). صيام اليوم الواحد (برامون...) مش مقترح. */
    return T.between(t, T.addDays(t, 3), customs()).filter(o => o.type === 'fast' ? (o.kind === 'season' && o.start >= t && o.start <= T.addDays(t, 1)) : o.start >= t);
  }

  root.KTCopticUI = { render, openCalendar, openGroup, groupDefault, waUrl, occById, suggestions, greetFor, nextMeeting, customs };
  const prev = root.renderDashboard; if (typeof prev === 'function' && !prev._co) { const w = function () { const r = prev.apply(this, arguments); try { render(); } catch (_) { } return r; }; w._co = true; root.renderDashboard = w; }
  window.addEventListener('kt:ready', render);
  if (window.__ktAppReady) render();   /* اتحمّل بعد ما التطبيق بقى جاهز */
})(window);

