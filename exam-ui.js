/* خدمة ثانوي — إدارة الامتحانات (exam-ui.js)
   لأمين الخدمة بس: يعمل امتحان (اختيار من متعدد / صح وغلط)، يحدد الصف ونافذة الفتح والمدة،
   ويشوف النتايج مجمعة وإجابات كل طالب سؤال بسؤال، ويقدر يسمح بإعادة محاولة.
   التعريف بيتخزن في settings.exams (الخدام مش بيقروا الإعدادات)، والتصحيح كله على السيرفر. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id);
  const D = () => root.KTData.state;
  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const GRADES = ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'];
  const STAT = { present: 'حاضر', absent: 'غائب', excused: 'بعذر' };

  const list = st => { const s = st.settings = st.settings || {}; if (!Array.isArray(s.exams)) s.exams = []; return s.exams; };
  const todayIso = () => { const t = new Date(); return t.getFullYear() + '-' + String(t.getMonth() + 1).padStart(2, '0') + '-' + String(t.getDate()).padStart(2, '0'); };
  const isAdmin = () => root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin();

  let dlg = null, screen = 'list', cur = null, draft = null, flash = '';

  /* ---------- مسودة تلقائية (على الجهاز) ----------
     كل تعديل في شاشة الإنشاء بيتخزن فورًا في localStorage، فالخروج أو الريفريش مش بيضيع شغله.
     المسودة بتتمسح بس لما يحفظ الامتحان بنجاح أو يدوس «حذف المسودة» بنفسه. */
  /* مسودة الامتحان بقت على مخزن المسودات الواحد (drafts.js): مفتاحها فيه الحساب، وبتفضل بعد
     تسجيل الخروج، وبتتمسح بحفظ ناجح أو بقرار المستخدم. مفيش مخزن تاني جانبها. */
  const DK = 'kt_exam_draft_';                 /* للمسودات القديمة بس: بتتنقل أول قراءة */
  const DR = () => (root.KTDrafts || null);
  function persistDraft() { if (draft && DR()) DR().set('exam', draft.id, draft); }
  function loadDraft(id) { return DR() ? DR().examValue(id) : null; }
  function clearDraft(id) { if (DR()) DR().clear('exam', id); }
  function anyDraft() { const n = DR() ? DR().newest('exam') : null; return n ? n.value : null; }

  /* ---------- لصق ذكي للأسئلة ----------
     بيفهم: رقم السؤال (1) أو ١- أو سؤال 3:)، الاختيارات بحروف (أ- ب- ج- أو a) b))، وسطر الإجابة («الصح: ج، كرسي» أو «الإجابة: ب»).
     صح/غلط: لو السؤال بيبدأ بـ «صح ولا غلط» أو إجابته صح/غلط من غير اختيارات. اللي مش واضح بيتعلّم «حدد الإجابة الصح» ومش بيتخمّن. */
  /* حروف الاختيارات بترتيب «أبجد هوز حطي كلمن سعفص قرشت ثخذ ضظغ». الحرف السابع (ز)
     كان ناقص، فسطر «ز- …» ما كانش بيتقري كاختيار ويلزق في الاختيار السادس، وإجابة بـ«ز»
     كانت بتحوّل لاختيار تاني غلط. */
  const LBL_ORDER = ['أ', 'ب', 'ج', 'د', 'ه', 'و', 'ز', 'ح', 'ط', 'ي', 'ك', 'ل', 'م', 'ن', 'س', 'ع', 'ف', 'ص', 'ق', 'ر', 'ش', 'ت', 'ث', 'خ', 'ذ', 'ض', 'ظ', 'غ'];
  const LBL = '(?:' + LBL_ORDER.join('|') + '|ا|إ|هـ|[a-fA-F])';
  const OPT_RE = new RegExp('^\\s*[\\(\\[]?\\s*(' + LBL + ')\\s*[\\)\\]\\-\\.:\\u060C،ـ–—]+\\s*(\\S.*)$');
  const NUM_RE = /^\s*(?:(?:سؤال|س)\s*)?(?:رقم\s*)?([0-9٠-٩]+)\s*[\)\.\-–:،\u060C]\s*/;
  const ANS_RE = /^\s*(?:الصح|الإجابة الصحيحة|الاجابة الصحيحة|الإجابه الصحيحه|الاجابه الصحيحه|الجواب الصحيح|الإجابة|الاجابة|الإجابه|الاجابه|الجواب|الحل|answer|ans|correct)\s*[:：\-–=]\s*(.+?)\s*$/i;
  const TF_HEAD = /^[\(\[]?\s*(?:صح|صحيح)\s*(?:ام|أم|أو|او|ولا|و|\/|-)\s*(?:غلط|خطأ|خطا|خاطئ)\s*[\)\]]?\s*[:：\-–؟?]?\s*/;
  const TF_TAIL = /\s*[\(\[]\s*(?:صح|صحيح)\s*(?:ام|أم|أو|او|ولا|و|\/|-)\s*(?:غلط|خطأ|خطا|خاطئ)\s*[\)\]]\s*$/;
  const nrm = x => String(x == null ? '' : x).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[\u064B-\u0652\u0640]/g, '').replace(/[إأآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim().toLowerCase();
  const lblKey = x => { const n = nrm(x).replace(/ه$/, 'ه'); return n === 'هـ' ? 'ه' : n; };
  function tfWord(v) {
    const n = nrm(v).replace(/[.!؟?]+$/, '');
    if (/^(صح|صحيح|صحيحه|true|t|✓|✔|√)$/.test(n)) return 0;
    if (/^(غلط|خطا|خاطئ|خاطءه|false|f|✗|✘|×|x)$/.test(n)) return 1;
    return null;
  }
  function parsePaste(text) {
    const lines = String(text || '').replace(/\r/g, '').replace(/\u200f|\u200e/g, '').split('\n');
    const qs = [], notes = []; let cur = null;
    const fresh = () => ({ stem: [], opts: [], labels: [], ans: null });
    const finish = () => {
      const c = cur; cur = null; if (!c) return;
      /* صيغة من غير حروف: سطر السؤال وبعده كل اختيار في سطر لوحده، أو سطر «صح/غلط» لوحده */
      if (!c.opts.length && c.stem.length > 1) {
        const L = c.stem, last = L[L.length - 1];
        if (c.ans == null && tfWord(last) != null) { c.ans = last; L.pop(); }
        else if (L.length >= 3 && !(c.ans != null && tfWord(c.ans) != null)) {
          let end = 0; for (let i = L.length - 3; i >= 0; i--) if (/[؟?:：]\s*$/.test(L[i])) { end = i; break; }
          c.opts = L.slice(end + 1).map(o => o.replace(/^\s*[\-–—•*·●▪]+\s*/, '').trim()).filter(Boolean);
          c.labels = c.opts.map((_, i) => lblKey(LBL_ORDER[i] || ''));
          c.stem = L.slice(0, end + 1);
        }
      }
      let stem = c.stem.join(' ').replace(/\s+/g, ' ').trim();
      const idx = qs.length + notes.length + 1;
      if (!stem && !c.opts.length) return;
      if (!stem) { notes.push('فيه اختيارات من غير نص سؤال قبلها، اتخطّتها.'); return; }
      let tf = false;
      if (TF_HEAD.test(stem)) { stem = stem.replace(TF_HEAD, '').trim(); tf = true; }
      if (TF_TAIL.test(stem)) { stem = stem.replace(TF_TAIL, '').trim(); tf = true; }
      let marked = -1;
      c.opts = c.opts.map((o, i) => { const m = /\s*[✓✔√]\s*$/.exec(o); if (m) { marked = i; return o.slice(0, m.index).trim(); } return o; });
      if (c.opts.length === 2 && tfWord(c.opts[0]) === 0 && tfWord(c.opts[1]) === 1) tf = true;
      if (!c.opts.length && c.ans != null && tfWord(c.ans) != null) tf = true;
      if (!stem) { notes.push('سؤال من غير نص، اتخطّى.'); return; }
      if (tf) {
        const k = c.ans != null ? tfWord(c.ans) : (marked >= 0 ? marked : null);
        let correct = k, via = k != null;
        if (k == null && c.ans != null && c.opts.length === 2) { const li = c.labels.findIndex(l => l === lblKey((/^\s*[\(\[]?([^\s\)\]\-\.،,:]+)/.exec(c.ans) || [])[1] || '')); if (li >= 0) { correct = li; via = true; } }
        qs.push({ text: stem, type: 'tf', options: ['صح', 'غلط'], correct: via ? correct : 0, needsAnswer: !via });
        return;
      }
      if (c.opts.length < 2) { notes.push('«' + stem.slice(0, 40) + '» مفيهوش اختيارين على الأقل، اتخطّى.'); return; }
      let opts = c.opts, labels = c.labels;
      if (opts.length > 6) { notes.push('«' + stem.slice(0, 30) + '»: خدت أول 6 اختيارات بس.'); opts = opts.slice(0, 6); labels = labels.slice(0, 6); }
      let correct = marked >= 0 && marked < opts.length ? marked : -1;
      if (correct < 0 && c.ans != null) {
        /* التشكيل والتطويل بعد الحرف (وَ، زَ، زـ) ما يمنعوش إنه يتقري حرف إجابة */
        const a = String(c.ans).replace(/[\u064B-\u0652\u0640]/g, '');
        const m = new RegExp('^\\s*[\\(\\[]?\\s*(' + LBL + ')\\s*(?:[\\)\\]\\-\\.،,:]|\\s|$)').exec(a);
        const letter = m ? lblKey(m[1]) : '';
        if (letter) { const li = labels.indexOf(letter); if (li >= 0) correct = li; }
        /* إجابة بحرف اتقصّ مع أول 6 اختيارات: ما نرجعش لمطابقة النص. الحرف ممكن يكون
           جوه كلمة في اختيار محفوظ (ز في «منزل»، ح في «واحد») فيتحسب اختيار غلط صح. */
        if (correct < 0 && !letter) {
          const an = nrm(a), eq = opts.findIndex(o => nrm(o) === an);
          /* الحرف الواحد ما يدخلش مطابقة جزئية: «ز» جوه «منزل» و«g» جوه «egg» مش إجابة.
             المطابقة الكاملة لسه شغالة (اختيار نصه «و» بالظبط). */
          if (eq >= 0) correct = eq;
          else if (an.length > 1) { const part = opts.map((o, i) => [i, nrm(o)]).filter(([, o]) => o && (an.includes(o) || o.includes(an))); if (part.length === 1) correct = part[0][0]; }
        }
      }
      qs.push({ text: stem, type: 'mcq', options: opts, correct: correct >= 0 ? correct : 0, needsAnswer: correct < 0 });
    };
    lines.forEach(raw => {
      const line = raw.trim();
      if (!line) { if (cur && (cur.opts.length || cur.ans != null || cur.stem.length > 1)) finish(); return; }
      const am = ANS_RE.exec(line);
      if (am) { if (!cur) cur = fresh(); if (cur.ans != null) { finish(); cur = fresh(); } cur.ans = am[1]; return; }
      const om = OPT_RE.exec(line);
      if (om && !NUM_RE.test(line)) {
        if (cur && cur.ans != null) finish();
        if (!cur) cur = fresh();
        cur.opts.push(om[2].trim()); cur.labels.push(lblKey(om[1])); return;
      }
      const nm = NUM_RE.exec(line);
      if (nm) { finish(); cur = fresh(); cur.stem.push(line.slice(nm[0].length).trim()); return; }
      if (cur && cur.ans != null) finish();
      if (!cur) cur = fresh();
      if (cur.opts.length) cur.opts[cur.opts.length - 1] += ' ' + line; else cur.stem.push(line);
    });
    finish();
    return { questions: qs, notes };
  }

  /* ---------- ضم درجات الامتحان لمسابقة ---------- */
  const dmy = d => { const p = String(d || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : ''; };
  const K = () => root.KTContest;
  function contestChoices(d) {
    if (!K()) return [];
    const st = D(), cs = K().overlapping(st, d.opensOn, d.closesOn);
    if (d.contestId) { const sel = K().list(st).find(x => x.id === d.contestId); if (sel && !cs.includes(sel)) cs.unshift(sel); }
    return cs;
  }
  function contestHtml(d) {
    const cs = contestChoices(d), n = (d.questions || []).length;
    if (!cs.length) return `<div class="exm-ct empty"><small class="muted">مفيش مسابقة في نفس فترة الامتحان</small></div>`;
    const pts = Number(d.contestPoints);
    return `<div class="exm-ct"><b>درجاته في مسابقة؟</b>
      <label class="exm-ctopt ${!d.contestId ? 'on' : ''}"><input type="radio" name="exmCt" value="" ${!d.contestId ? 'checked' : ''}><span>لا</span></label>
      ${cs.map(c => `<label class="exm-ctopt ${d.contestId === c.id ? 'on' : ''}"><input type="radio" name="exmCt" value="${esc(c.id)}" ${d.contestId === c.id ? 'checked' : ''}><span><b>${esc(c.name)}</b><small>${esc(dmy(c.from))} إلى ${esc(dmy(c.to))}${K().overlaps(c, d.opensOn, d.closesOn) ? '' : ' · فترتها مختلفة عن الامتحان'}</small></span></label>`).join('')}
      ${d.contestId ? `<label class="exm-ctpts">قيمته بالنقط<input type="number" id="exfCtPts" inputmode="decimal" min="0" value="${esc(String(d.contestPoints == null ? 30 : d.contestPoints))}"></label>
        <small class="muted" id="exfCtHint">${n ? ctHint(n, pts) : ''}</small>` : ''}</div>`;
  }
  function ctHint(n, pts) { const p = Number.isFinite(pts) && pts >= 0 ? pts : 30, half = Math.max(1, Math.round(n / 2)); return 'مثال: مخدوم جاب ' + half + ' من ' + n + ' ياخد ' + (Math.round(half / n * p * 10) / 10) + ' نقطة من ' + p; }
  function wireContest(d) {
    const box = $('exmCt'); if (!box) return;
    box.innerHTML = contestHtml(d);
    box.querySelectorAll('input[name="exmCt"]').forEach(r => r.addEventListener('change', e => {
      d.contestId = e.target.value || ''; if (d.contestId && (d.contestPoints == null || d.contestPoints === '')) d.contestPoints = 30;
      persistDraft(); wireContest(d);
    }));
    const pi = $('exfCtPts');
    if (pi) pi.addEventListener('input', e => { d.contestPoints = e.target.value === '' ? '' : Number(e.target.value); persistDraft(); const h = $('exfCtHint'); if (h) h.textContent = ctHint((d.questions || []).length, Number(d.contestPoints)); });
  }

  /* ---------- لصق الأسئلة: الواجهة ---------- */
  let pasteOpen = false, pasteRes = null, builderMsg = '';
  const PASTE_HINT = '1) اختار الكلمة المختلفة:\nتفاحة\nموزة\nكرسي\nالصح: كرسي\n\n2) كلمة «باب» بتبدأ وبتنتهي بنفس الحرف.\nصح';
  function pasteHtml(d) {
    const r = pasteRes;
    const prev = r ? (r.questions.length ? `<div class="exm-pv"><div class="exm-pvh"><b>اتفهم ${r.questions.length} سؤال</b>${r.questions.some(q => q.needsAnswer) ? `<span class="chip orange">${r.questions.filter(q => q.needsAnswer).length} محتاج تحدد إجابته</span>` : '<span class="chip green">كلهم ليهم إجابة</span>'}</div>
        ${r.questions.map((q, i) => `<div class="exm-pvq ${q.needsAnswer ? 'warn' : ''}"><div><b>${i + 1}.</b> ${esc(q.text)} <span class="chip">${q.type === 'tf' ? 'صح/غلط' : 'اختيار'}</span></div>
          <div class="exm-pvo">${q.options.map((o, j) => `<span class="${!q.needsAnswer && j === q.correct ? 'ok' : ''}">${esc(o)}${!q.needsAnswer && j === q.correct ? ' ✓' : ''}</span>`).join('')}</div>
          ${q.needsAnswer ? '<small class="exm-pvw">مفيش إجابة صح واضحة، هتحددها بعد الإضافة.</small>' : ''}</div>`).join('')}
        <button type="button" class="primary-btn" id="exmPasteAdd" style="width:100%">أضف ${r.questions.length} سؤال للامتحان</button></div>` : '<p class="exm-pvw">مفيش أسئلة اتفهمت. اكتب السؤال وتحته كل اختيار في سطر، وبعده سطر «الصح: ...».</p>') + (r.notes.length ? `<ul class="exm-pvn">${r.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '') : '';
    return `<div class="exm-paste">
      <textarea id="exmPasteTxt" rows="7" dir="rtl" placeholder="${esc(PASTE_HINT)}">${esc(d.paste || '')}</textarea>
      <div class="exm-pacts"><button type="button" class="primary-btn" id="exmPasteGo">افهم</button><button type="button" class="secondary-btn" id="exmPasteClose">إخفاء</button></div>${prev}</div>`;
  }
  function wirePaste(d) {
    const box = $('exmPasteBox'); if (!box) return;
    box.hidden = !pasteOpen; $('exmPasteBtn').classList.toggle('on', pasteOpen);
    if (!pasteOpen) { box.innerHTML = ''; return; }
    box.innerHTML = pasteHtml(d);
    const ta = $('exmPasteTxt');
    ta.addEventListener('input', () => { d.paste = ta.value; persistDraft(); });
    $('exmPasteGo').addEventListener('click', () => { d.paste = ta.value; persistDraft(); pasteRes = d.paste.trim() ? parsePaste(d.paste) : { questions: [], notes: [] }; wirePaste(d); const pv = box.querySelector('.exm-pv,.exm-pvw'); if (pv) pv.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); });
    $('exmPasteClose').addEventListener('click', () => { pasteOpen = false; wirePaste(d); });
    const add = $('exmPasteAdd');
    if (add) add.addEventListener('click', () => {
      const nq = pasteRes.questions.map(q => ({ text: q.text, type: q.type, options: q.options.slice(), correct: q.correct, ...(q.needsAnswer ? { needsAnswer: true } : {}) }));
      const blankOnly = d.questions.length === 1 && !d.questions[0].text && (d.questions[0].options || []).every(o => !o);
      const first = blankOnly ? 0 : d.questions.length;
      d.questions = (blankOnly ? [] : d.questions).concat(nq);
      const need = nq.filter(q => q.needsAnswer).length;
      builderMsg = 'اتضافوا ' + nq.length + ' سؤال. راجعهم وعدّل أي حاجة قبل الحفظ' + (need ? '، و' + need + ' منهم محتاج تحدد الإجابة الصح.' : '.');
      d.paste = ''; pasteRes = null; pasteOpen = false; persistDraft(); renderBuilder();
      const el = document.querySelectorAll('.exm-q')[first]; if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  function dialog() {
    if (dlg) return dlg;
    dlg = document.createElement('dialog');
    dlg.id = 'examDialog'; dlg.className = 'modal exm-modal';
    dlg.innerHTML = '<div id="exmBody"></div>';
    document.body.appendChild(dlg);
    dlg.addEventListener('click', e => { if (e.target === dlg) dlg.close(); });
    return dlg;
  }

  function open() {
    if (!isAdmin()) { if (root.toast) toast('الامتحانات لأمين الخدمة بس'); return; }
    screen = 'list'; cur = null; draft = null; pasteOpen = false; pasteRes = null;
    const d = dialog(); render(); if (!d.open) d.showModal();
  }

  function head(title, back, extra) {
    return `<header class="exm-bar">${back ? '<button type="button" class="exm-ib" id="exmBack" aria-label="رجوع"><svg class="ico" aria-hidden="true"><use href="#i-chevrons"/></svg></button>' : ''}
      <h2>${esc(title)}</h2>${extra || ''}
      ${back ? '' : '<button type="button" class="exm-ib" id="exmClose" aria-label="إغلاق"><svg class="ico" aria-hidden="true"><use href="#i-x"/></svg></button>'}</header>`;
  }
  function wireHead(backFn) {
    const c = $('exmClose'); if (c) c.addEventListener('click', () => dlg.close());
    const b = $('exmBack'); if (b && backFn) b.addEventListener('click', backFn);
  }

  /* ---------- القايمة ---------- */
  function render() {
    if (screen === 'list') renderList();
    else if (screen === 'builder') renderBuilder();
    else if (screen === 'results') renderResults();
    else if (screen === 'answers') renderAnswers();
  }

  function renderList() {
    const exams = list(D()).slice().sort((a, b) => String(b.opensOn || '').localeCompare(String(a.opensOn || '')));
    const t = todayIso();
    const dr = anyDraft();
    $('exmBody').innerHTML = head('الامتحانات', false) + `
      ${flash ? `<div class="exm-ok">${esc(flash)}</div>` : ''}
      ${dr ? `<div class="exm-draft"><span>مسودة${dr.title ? `: «${esc(dr.title)}»` : ' محفوظة'}</span>
        <span class="exm-draft-acts"><button type="button" class="mini-btn" id="exmResume">استكمال</button><button type="button" class="mini-btn exm-del" id="exmDelDraft">حذف المسودة</button></span></div>` : ''}
      <div class="exm-list">
        ${exams.length ? exams.map(e => {
          const st = !e.opensOn || t < e.opensOn ? ['لم يبدأ', 'mute'] : t > (e.closesOn || '') ? ['انتهى', 'bad'] : ['مفتوح', 'ok'];
          return `<div class="exm-row">
            <div class="exm-main"><strong>${esc(e.title || 'بدون عنوان')}</strong>
              <div class="exm-meta"><span class="chip">${esc(e.grade || 'كل الصفوف')}</span><span class="chip">${(e.questions || []).length} سؤال</span><span class="chip">${esc(String(e.durationMin || 10))} دقيقة</span><span class="chip ${st[1] === 'ok' ? 'green' : st[1] === 'bad' ? 'orange' : ''}">${st[0]}</span>${(lk => lk ? `<span class="chip gold">مسابقة: ${esc(lk.contest.name)}</span>` : '')(K() && K().linkOf(D(), e.id))}</div>
              <small class="muted">${esc(e.opensOn || '؟')} ← ${esc(e.closesOn || '؟')}</small></div>
            <div class="exm-acts">
              <button type="button" class="mini-btn" data-res="${esc(e.id)}">النتايج</button>
              <button type="button" class="mini-btn" data-edit="${esc(e.id)}">تعديل</button>
              <button type="button" class="mini-btn exm-del" data-del="${esc(e.id)}">حذف</button>
            </div></div>`;
        }).join('') : '<div class="exm-empty"><svg class="ico" aria-hidden="true" focusable="false" width="34" height="34"><use href="#i-clipboard"/></svg><b>لسه مفيش امتحانات</b><p>دوس «امتحان جديد» وابدأ بأول سؤال. المسودة بتتحفظ تلقائيًا على جهازك أثناء الكتابة.</p></div>'}
      </div>
      <div class="exm-foot"><button type="button" class="primary-btn exm-fsave" id="exmNew">+ امتحان جديد</button></div>`;
    flash = '';
    wireHead(null);
    const rs = $('exmResume');
    if (rs && dr) rs.addEventListener('click', () => { draft = dr; screen = 'builder'; render(); });
    const dd = $('exmDelDraft');
    if (dd && dr) dd.addEventListener('click', async () => {
      const yes = root.askDialog ? await askDialog({ title: 'حذف المسودة', message: 'هيتم حذف المسودة المحفوظة نهائيًا من على الجهاز ده.', okText: 'حذف', cancelText: 'إلغاء', danger: true }) : confirm('حذف المسودة؟');
      if (!yes) return;
      clearDraft(dr.id); renderList();
    });
    $('exmNew').addEventListener('click', () => { draft = blank(); persistDraft(); screen = 'builder'; render(); });
    $('exmBody').querySelectorAll('[data-edit]').forEach(b => b.addEventListener('click', () => {
      const e = list(D()).find(x => x.id === b.getAttribute('data-edit'));
      if (!e) return; draft = loadDraft(e.id) || JSON.parse(JSON.stringify(e));
      if (draft.contestId == null && K()) { const lk = K().linkOf(D(), e.id); draft.contestId = lk ? lk.contest.id : ''; draft.contestPoints = lk ? lk.entry.points : 30; }
      screen = 'builder'; render();
    }));
    $('exmBody').querySelectorAll('[data-res]').forEach(b => b.addEventListener('click', () => {
      cur = b.getAttribute('data-res'); screen = 'results'; render();
    }));
    $('exmBody').querySelectorAll('[data-del]').forEach(b => b.addEventListener('click', async () => {
      const id = b.getAttribute('data-del');
      const e = list(D()).find(x => x.id === id); if (!e) return;
      const yes = root.askDialog ? await askDialog({ title: 'حذف الامتحان', message: 'هيتم حذف «' + (e.title || '') + '» من القايمة. النتايج اللي اتسلمت هتفضل محفوظة على السيرفر بس من غير اسم الامتحان.', okText: 'حذف', cancelText: 'إلغاء', danger: true }) : confirm('حذف الامتحان؟');
      if (!yes) return;
      const st = D(); st.settings.exams = list(st).filter(x => x.id !== id);
      if (await trySave()) { if (root.toast) toast('اتحذف الامتحان'); renderList(); }
    }));
  }

  /* ---------- البناء ---------- */
  function blank() {
    return { id: uid('E'), title: '', grade: '', durationMin: 10, opensOn: todayIso(), closesOn: todayIso(), questions: [newQ()], contestId: '', contestPoints: 30, createdAt: new Date().toISOString() };
  }
  /* السؤال الجديد بياخد نوع اللي قبله تلقائيًا (اختيار بعد اختيار، صح/غلط بعد صح/غلط) */
  function newQ(after) {
    if (after && after.type === 'tf') return { text: '', type: 'tf', options: ['صح', 'غلط'], correct: 0 };
    return { text: '', type: 'mcq', options: ['', ''], correct: 0 };
  }

  function qHtml(q, i) {
    const tf = q.type === 'tf';
    return `<div class="exm-q ${q.needsAnswer ? 'need' : ''}" data-qi="${i}">
      <div class="exm-qh"><b>${i + 1}</b>
        <select data-f="type" class="exm-type" aria-label="نوع السؤال"><option value="mcq" ${!tf ? 'selected' : ''}>اختيار من متعدد</option><option value="tf" ${tf ? 'selected' : ''}>صح أو غلط</option></select>
        <button type="button" class="exm-x" data-delq="${i}" title="حذف السؤال" aria-label="حذف السؤال">حذف</button></div>
      ${q.needsAnswer ? '<div class="exm-need">علّم الإجابة الصح</div>' : ''}
      <input type="text" data-f="text" class="exm-qtext" placeholder="نص السؤال" value="${esc(q.text)}">
      ${tf ? `<div class="exm-tf">
          <label class="exm-pick"><input type="radio" name="c${i}" data-correct="0" ${!q.needsAnswer && q.correct === 0 ? 'checked' : ''}><span>صح</span></label>
          <label class="exm-pick"><input type="radio" name="c${i}" data-correct="1" ${!q.needsAnswer && q.correct === 1 ? 'checked' : ''}><span>غلط</span></label></div>`
        : `<div class="exm-opts">${(q.options || []).map((op, j) => `
            <div class="exm-opt"><input type="radio" name="c${i}" data-correct="${j}" ${!q.needsAnswer && q.correct === j ? 'checked' : ''} title="الإجابة الصح" aria-label="الإجابة الصح">
              <input type="text" data-opt="${j}" placeholder="اختيار ${j + 1}" value="${esc(op)}">
              ${(q.options || []).length > 2 ? `<button type="button" class="exm-x sq" data-delopt="${j}" title="حذف الاختيار" aria-label="حذف الاختيار">×</button>` : ''}</div>`).join('')}
          </div>
          <button type="button" class="exm-add" data-addopt="${i}">+ اختيار</button>`}
    </div>`;
  }

  function showErr(msg) {
    const el = $('exmErr');
    if (!el) return;
    el.textContent = msg; el.hidden = false;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function renderBuilder() {
    const d = draft;
    $('exmBody').innerHTML = head(list(D()).some(x => x.id === d.id) ? 'تعديل امتحان' : 'امتحان جديد', true, '<span class="exm-autonote" title="بتتحفظ تلقائيًا على جهازك">✓ مسودة</span>') + `
      <div class="exm-pg">
      <div class="exm-err" id="exmErr" hidden></div>
      ${builderMsg ? `<div class="exm-ok">${esc(builderMsg)}</div>` : ''}
      <section class="exm-card exm-form">
        <label>العنوان<input type="text" id="exfTitle" placeholder="امتحان إنجيل مرقس" value="${esc(d.title)}"></label>
        <div class="exm-grid">
          <label>الصف<select id="exfGrade"><option value="">كل الصفوف</option>${GRADES.map(g => `<option ${d.grade === g ? 'selected' : ''}>${g}</option>`).join('')}</select></label>
          <label>المدة (دقيقة)<input type="number" id="exfDur" min="1" max="120" inputmode="numeric" value="${esc(String(d.durationMin || 10))}"></label>
          <label>يفتح<input type="date" id="exfOpen" value="${esc(d.opensOn || '')}"></label>
          <label>يقفل<input type="date" id="exfClose" value="${esc(d.closesOn || '')}"></label>
        </div>
        <div id="exmCt"></div>
      </section>
      <div class="exm-sh"><h3>الأسئلة <em id="exmQn">${(d.questions || []).length}</em></h3><button type="button" class="exm-lnk" id="exmPasteBtn">لصق أسئلة</button></div>
      <div id="exmPasteBox" hidden></div>
      <div id="exmQs">${(d.questions || []).map(qHtml).join('')}</div>
      <button type="button" class="exm-add wide" id="exmAddQ">+ سؤال</button>
      </div>
      <div class="exm-foot"><button type="button" class="primary-btn exm-fsave" id="exmSave">حفظ</button><button type="button" class="secondary-btn exm-fb" id="exmCancel">إلغاء</button><button type="button" class="secondary-btn exm-fb danger" id="exmDelDraftB">حذف المسودة</button></div>`;
    builderMsg = '';
    wireContest(d);
    $('exmPasteBtn').addEventListener('click', () => { pasteOpen = !pasteOpen; wirePaste(d); if (pasteOpen) { const t = $('exmPasteTxt'); if (t) t.focus({ preventScroll: true }); } });
    wirePaste(d);
    wireHead(() => { screen = 'list'; render(); });
    $('exmCancel').addEventListener('click', () => { screen = 'list'; render(); });
    $('exmDelDraftB').addEventListener('click', async () => {
      const yes = root.askDialog ? await askDialog({ title: 'حذف المسودة', message: 'هيتم حذف المسودة دي نهائيًا من على الجهاز، واللي كتبته فيها مش هيرجع.', okText: 'حذف', cancelText: 'إلغاء', danger: true }) : confirm('حذف المسودة؟');
      if (!yes) return;
      clearDraft(d.id); draft = null; screen = 'list'; render();
    });
    $('exfTitle').addEventListener('input', e => { d.title = e.target.value; persistDraft(); });
    $('exfGrade').addEventListener('change', e => { d.grade = e.target.value; persistDraft(); });
    $('exfDur').addEventListener('input', e => { d.durationMin = Math.max(1, Math.min(120, Math.round(Number(e.target.value) || 10))); persistDraft(); });
    $('exfOpen').addEventListener('change', e => { d.opensOn = e.target.value; persistDraft(); wireContest(d); });
    $('exfClose').addEventListener('change', e => { d.closesOn = e.target.value; persistDraft(); wireContest(d); });
    const qsEl = $('exmQs');
    qsEl.addEventListener('input', e => {
      const qEl = e.target.closest('.exm-q'); if (!qEl) return;
      const q = d.questions[+qEl.getAttribute('data-qi')]; if (!q) return;
      if (e.target.matches('[data-f="text"]')) q.text = e.target.value;
      if (e.target.matches('[data-opt]')) q.options[+e.target.getAttribute('data-opt')] = e.target.value;
      persistDraft();
    });
    qsEl.addEventListener('change', e => {
      const qEl = e.target.closest('.exm-q'); if (!qEl) return;
      const qi = +qEl.getAttribute('data-qi'), q = d.questions[qi]; if (!q) return;
      if (e.target.matches('[data-f="type"]')) {
        q.type = e.target.value;
        if (q.type === 'tf') { q.options = ['صح', 'غلط']; q.correct = q.correct === 1 ? 1 : 0; }
        else if (!Array.isArray(q.options) || q.options.length < 2 || q.options[0] === 'صح') { q.options = ['', '']; q.correct = 0; }
        persistDraft();
        renderBuilder();
      }
      if (e.target.matches('[data-correct]')) { q.correct = +e.target.getAttribute('data-correct'); if (q.needsAnswer) { delete q.needsAnswer; const nd = qEl.querySelector('.exm-need'); if (nd) nd.remove(); } persistDraft(); }
    });
    qsEl.addEventListener('click', e => {
      const delQ = e.target.closest('[data-delq]');
      if (delQ) { d.questions.splice(+delQ.getAttribute('data-delq'), 1); if (!d.questions.length) d.questions.push(newQ()); persistDraft(); renderBuilder(); return; }
      const addO = e.target.closest('[data-addopt]');
      if (addO) { const q = d.questions[+addO.getAttribute('data-addopt')]; if (q.options.length < 6) q.options.push(''); persistDraft(); renderBuilder(); return; }
      const delO = e.target.closest('[data-delopt]');
      if (delO) {
        const qEl = delO.closest('.exm-q'), q = d.questions[+qEl.getAttribute('data-qi')];
        const j = +delO.getAttribute('data-delopt');
        q.options.splice(j, 1); if (q.correct >= q.options.length) q.correct = 0;
        persistDraft();
        renderBuilder();
      }
    });
    $('exmAddQ').addEventListener('click', () => { d.questions.push(newQ(d.questions[d.questions.length - 1])); persistDraft(); renderBuilder(); const qs2 = $('exmQs'); if (qs2.lastElementChild) qs2.lastElementChild.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
    $('exmSave').addEventListener('click', save);
  }

  async function save() {
    const d = draft;
    const errEl = $('exmErr'); if (errEl) errEl.hidden = true;
    d.title = String(d.title || '').trim();
    if (!d.title) return showErr('اكتب عنوان الامتحان الأول');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.opensOn || '') || !/^\d{4}-\d{2}-\d{2}$/.test(d.closesOn || '')) return showErr('حدد يوم الفتح والقفل');
    if (d.closesOn < d.opensOn) return showErr('يوم القفل لازم يكون بعد يوم الفتح أو نفسه');
    if (String(d.paste || '').trim()) return showErr('فيه نص ملصوق لسه ما اتضافش للأسئلة. دوس «افهم الأسئلة» وبعدين «أضف»، أو امسح النص من خانة اللصق.');
    if (!d.questions.length) return showErr('ضيف سؤال واحد على الأقل');
    if (d.contestId) {
      if (!K() || !K().list(D()).some(x => x.id === d.contestId)) return showErr('المسابقة اللي اخترتها مش موجودة. اختار «لا» أو مسابقة تانية.');
      if (!(Number(d.contestPoints) >= 0) || d.contestPoints === '') return showErr('اكتب قيمة الامتحان في المسابقة (رقم صفر أو أكتر).');
    }
    for (let i = 0; i < d.questions.length; i++) {
      const q = d.questions[i];
      q.text = String(q.text || '').trim();
      if (!q.text) return showErr('اكتب نص السؤال رقم ' + (i + 1));
      if (q.needsAnswer) return showErr('حدد الإجابة الصح للسؤال رقم ' + (i + 1) + ' (علّم على الدائرة).');
      if (q.type === 'tf') { q.options = ['صح', 'غلط']; q.correct = q.correct === 1 ? 1 : 0; }
      else {
        q.options = (q.options || []).map(o => String(o || '').trim());
        if (q.options.length < 2 || q.options.some(o => !o)) return showErr('كمّل كل اختيارات السؤال رقم ' + (i + 1) + ' (أو امسح الاختيار الفاضي)');
        if (!(q.correct >= 0 && q.correct < q.options.length)) q.correct = 0;
      }
    }
    /* الترتيب النهائي: اختيار من متعدد الأول وبعدين صح وغلط (ترتيب ثابت يحافظ على تسلسل كل مجموعة) */
    d.questions = d.questions.filter(q => q.type !== 'tf').concat(d.questions.filter(q => q.type === 'tf'));
    const st = D(); const arr = list(st);
    const ix = arr.findIndex(x => x.id === d.id);
    /* حقول الربط واللصق مش بتتخزن جوه الامتحان: الربط بيتخزن في المسابقة نفسها، واللصق مسودة بس */
    const rec = JSON.parse(JSON.stringify(d)); delete rec.contestId; delete rec.contestPoints; delete rec.paste; rec.questions.forEach(q => { delete q.needsAnswer; });
    if (ix >= 0) arr[ix] = rec; else arr.push(rec);
    let linkedTo = null;
    if (K()) {
      K().unlinkExam(st, rec.id, d.contestId || null);
      if (d.contestId) { const c = K().list(st).find(x => x.id === d.contestId); if (c) { K().linkExam(c, rec, d.contestPoints); linkedTo = c; } }
    }
    const saved = await trySave().catch(() => false);
    if (saved) {
      clearDraft(d.id);
      flash = 'اتحفظ الامتحان «' + d.title + '» ✓' + (linkedTo ? '. درجاته هتتحسب في مسابقة «' + linkedTo.name + '» (' + Number(d.contestPoints) + ' نقطة).' : '');
      screen = 'list'; render();
    } else {
      showErr('الحفظ ما تمّش — اتأكد من النت وجرب دوس حفظ تاني. مسودتك محفوظة على الجهاز، بس متمسحش بيانات المتصفح قبل ما تحفظ.');
    }
  }

  /* ---------- النتايج ---------- */
  async function renderResults() {
    const e = list(D()).find(x => x.id === cur);
    $('exmBody').innerHTML = head('نتايج: ' + (e ? e.title : ''), true) + '<p class="empty-hint">جارٍ تحميل النتايج…</p>';
    wireHead(() => { screen = 'list'; render(); });
    let data;
    try { data = await root.KTDB.examResults(cur); }
    catch (err) { $('exmBody').innerHTML = head('نتايج', true) + `<p class="empty-hint">تعذر تحميل النتايج: ${esc(err.message || '')}</p>`; wireHead(() => { screen = 'list'; render(); }); return; }
    const atts = (data && data.attempts) || [];
    const done = atts.filter(a => a.submittedAt);
    const avg = done.length ? Math.round(done.reduce((s2, a) => s2 + (a.max ? (a.score / a.max) : 0), 0) / done.length * 100) : null;
    $('exmBody').innerHTML = head('نتايج: ' + (e ? e.title : ''), true) + `
      <div class="exm-sum">
        <div><b>${done.length}</b><span>سلّم</span></div>
        <div><b>${atts.filter(a => !a.submittedAt && !a.legacy).length}</b><span>لسه بيحل</span></div>
        <div><b>${avg == null ? '—' : avg + '%'}</b><span>متوسط الدرجات</span></div>
      </div>
      ${atts.length ? `<div class="exm-res">${atts.map(a => {
        const pct = a.submittedAt && a.max ? Math.round(a.score / a.max * 100) : null;
        return `<div class="exm-rrow">
          <div class="exm-main"><strong>${esc(a.name)}</strong><small class="muted">${esc(a.grade || '')}${a.submittedAt ? ' · ' + esc(String(a.submittedAt).slice(0, 10)) : (a.legacy ? '' : ' · لسه بيحل')}${a.auto ? ' · اتسلّم تلقائي (انتهى الوقت)' : ''}${a.legacy ? ' · محاولة قديمة، مفيش إجابات محفوظة' : ''}${a.leaves ? ' · خرج ' + esc(a.leaves) + ' مرة' : ''}</small></div>
          <span class="exm-score ${pct != null ? (pct >= 65 ? 'ok' : pct >= 50 ? 'mid' : 'bad') : 'mute'}" dir="ltr">${pct != null ? a.score + '/' + a.max : '—'}</span>
          <button type="button" class="mini-btn" data-ans="${esc(a.id)}" ${a.submittedAt ? '' : 'disabled'}>الإجابات</button>
          <button type="button" class="mini-btn exm-del" data-rst="${esc(a.id)}" title="احذف المحاولة عشان يقدر يعيد">إعادة</button>
        </div>`;
      }).join('')}</div>` : '<p class="empty-hint">لسه محدش بدأ الامتحان ده.</p>'}`;
    wireHead(() => { screen = 'list'; render(); });
    $('exmBody').querySelectorAll('[data-ans]').forEach(b => b.addEventListener('click', () => { cur = { examId: cur, attemptId: b.getAttribute('data-ans') }; screen = 'answers'; render(); }));
    $('exmBody').querySelectorAll('[data-rst]').forEach(b => b.addEventListener('click', async () => {
      const id = b.getAttribute('data-rst');
      const yes = root.askDialog ? await askDialog({ title: 'إعادة المحاولة', message: 'هتتمسح محاولة الطالب دي، وهيقدر يدخل يحل الامتحان من الأول.', okText: 'مسح وإتاحة إعادة', cancelText: 'إلغاء', danger: true }) : confirm('مسح المحاولة؟');
      if (!yes) return;
      try { await root.KTDB.examReset(id); if (root.toast) toast('اتمسحت المحاولة، يقدر يعيد دلوقتي'); } catch (err) { if (root.toast) toast(err.message || 'تعذر المسح'); }
      renderResults();
    }));
  }

  /* ---------- إجابات طالب ---------- */
  async function renderAnswers() {
    const attemptId = cur.attemptId, examId = cur.examId;
    $('exmBody').innerHTML = head('مراجعة الإجابات', true) + '<p class="empty-hint">جارٍ التحميل…</p>';
    wireHead(() => { cur = examId; screen = 'results'; render(); });
    let d;
    try { d = await root.KTDB.examAnswers(attemptId); }
    catch (err) { $('exmBody').innerHTML = head('مراجعة الإجابات', true) + `<p class="empty-hint">${esc(err.message || 'تعذر التحميل')}</p>`; wireHead(() => { cur = examId; screen = 'results'; render(); }); return; }
    const qs = d.questions || [], ans = d.answers || {};
    $('exmBody').innerHTML = head(d.studentName + ' — ' + d.examTitle, true) + `
      <p class="exm-final">الدرجة: <b dir="ltr">${d.score == null ? '—' : d.score + ' / ' + d.max}</b></p>
      ${d.auto ? '<p class="exm-autonote" style="margin:8px 0;padding:8px 12px;border-radius:10px;background:rgba(224,138,0,.12);font-size:.85rem">انتهى الوقت قبل ما يسلّم، فاتحسبت درجة الإجابات اللي اتحفظت.</p>' : ''}
      ${(() => { const m = ans && ans._meta; if (!m || !Array.isArray(m.leaves)) return ''; const n = m.leaves.length, sec = m.leaves.reduce((t, x) => t + (+x.s || 0), 0); return `<p class="exm-leave" style="margin:8px 0;padding:8px 12px;border-radius:10px;background:rgba(0,0,0,.05);font-size:.85rem">${n ? 'خرج من صفحة الامتحان ' + n + ' مرة (حوالي ' + sec + ' ثانية)' : 'ما خرجش من صفحة الامتحان'}. <small>مؤشر للمراجعة بس، مش دليل غش.</small></p>`; })()}
      ${qs.map((q, i) => {
        const ops = q.type === 'tf' ? ['صح', 'غلط'] : (q.options || []);
        const mine = ans[i] != null ? +ans[i] : null, corr = +q.correct;
        const okAns = mine === corr;
        return `<div class="exm-q ${mine == null ? '' : okAns ? 'right' : 'wrong'}">
          <div class="exm-qh"><b class="exm-qlabel">سؤال ${i + 1}</b>${mine == null ? '<span class="chip orange">من غير إجابة</span>' : okAns ? '<span class="chip green">صح</span>' : '<span class="chip orange">غلط</span>'}</div>
          <div class="exm-qtext2">${esc(q.text)}</div>
          ${ops.map((op, j) => `<div class="exm-ans ${j === corr ? 'corr' : ''} ${j === mine ? 'mine' : ''}">${esc(op)}${j === mine ? ' <b>← إجابته</b>' : ''}${j === corr ? ' ✓' : ''}</div>`).join('')}
        </div>`;
      }).join('')}`;
    wireHead(() => { cur = examId; screen = 'results'; render(); });
  }

  function wire() {
    const b = $('examsBtn'); if (b) { if (!isAdmin()) b.hidden = true; b.addEventListener('click', open); }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wire); else wire();
  /* الملف ده بيتحمّل وقت الحاجة، فممكن يكون اتأخر عن kt:ready: لازم ينفّذ نفسه برضه. */
  const revealExams = () => { const b = $('examsBtn'); if (b) b.hidden = !isAdmin(); };
  window.addEventListener('kt:ready', revealExams);
  if (window.__ktAppReady) revealExams();

  root.KTExamUI = { open, parsePaste };
})(window);
