/* خدمة ثانوي — صفحة المسابقات (contest-ui.js): قائمة المسابقات، لوحة الترتيب والجوائز، الاختبارات والدرجات، القواعد. */
(function (root) {
  'use strict';
  const $ = id => document.getElementById(id), C = () => root.KTContest;
  const S = { mode: 'list', cid: null, tab: 'rank', exam: null };
  const st = () => KTData.state;
  const contests = () => C().list(st());
  const cur = () => contests().find(c => c.id === S.cid);
  const fmt = n => (Math.round(n * 10) / 10).toLocaleString('en-US');
  const dmy = d => { const p = String(d || '').split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : ''; };
  const initial = s => (root.KTFace && root.KTFace.photoImg(s)) || esc(String(s.name || '').trim().slice(0, 1) || '؟');
  const STAT = { upcoming: ['لسه ما بدأتش', 'chip'], active: ['شغالة دلوقتي', 'chip green'], ended: ['انتهت', 'chip orange'] };
  const CUP = '<svg viewBox="0 0 64 64" width="58" height="58" aria-hidden="true" focusable="false"><path d="M18 8h28v16a14 14 0 0 1-28 0z" fill="#fff"/><path d="M18 12H8v6a10 10 0 0 0 11 10M46 12h10v6a10 10 0 0 1-11 10" fill="none" stroke="#C9973A" stroke-width="4" stroke-linecap="round"/><rect x="28" y="38" width="8" height="10" fill="#C9973A"/><rect x="20" y="48" width="24" height="7" rx="3" fill="#C9973A"/><path d="M32 13l2.6 5.2 5.7.8-4.1 4 1 5.7-5.2-2.7-5.1 2.7 1-5.7-4.1-4 5.7-.8z" fill="#C9973A"/></svg>';
  async function persist(msg) { try { contests().forEach(c => { if ((c.exams || []).some(e => e.online)) C().refreshPub(c, st()); }); } catch (_) {} const ok = await trySave(); if (!ok) { toast('تعذر الحفظ، حاول تاني'); return false; } if (msg) toast(msg); return true; }
  /* حفظ تغيير مع رجوع: لو الحفظ فشل، الصف يرجع زي ما كان والشاشة ترسم من الحالة الصح */
  async function persistOrRevert(msg, undo) {
    /* نجاح أو فشل: الشاشة بتترسم في الحالتين. قبل كده النجاح كان بيرجع من غير render،
       فحفظ فريق أو مسابقة أو نقاط كان بيسيب الشاشة على الحالة القديمة. */
    if (await persist(msg)) { render(); return true; }
    try { undo(); } catch (_) { }
    render();
    return false;
  }

  /* ---------- الأجزاء ---------- */
  function hero(title, sub, extra) {
    return `<section class="ct-hero"><div class="ct-glow g1" aria-hidden="true"></div><div class="ct-glow g2" aria-hidden="true"></div><div class="ct-cup" aria-hidden="true">${CUP}</div><span class="ct-eyebrow">منافسة بين المخدومين</span><h3>${esc(title)}</h3>${sub ? `<p>${sub}</p>` : ''}${extra || ''}</section>`;
  }
  function renderList() {
    const all = contests().slice().sort((a, b) => String(b.from).localeCompare(String(a.from)));
    const cards = all.map((c, i) => {
      C().normalize(c); const r = C().compute(c, st()), s = STAT[C().status(c)], top = r.rows[0] && r.rows[0].total > 0 ? r.rows[0] : null;
      return `<button type="button" class="ct-card" data-act="open" data-id="${esc(c.id)}" style="--i:${i}"><span class="ct-card-ico" aria-hidden="true">${CUP}</span><span class="ct-card-main"><strong>${esc(c.name)}</strong><small>${dmy(c.from)} إلى ${dmy(c.to)}</small><small>${C().isTeams(c) ? 'مسابقة فرق · ' + c.teams.length + ' فرق · ' : ''}اجتماعات محسوبة: ${r.meetings}</small>${top ? `<small class="ct-lead">المتصدر: <b>${esc(top.student.name)}</b> (${fmt(top.total)} نقطة)</small>` : '<small class="ct-lead">لسه مفيش نقط</small>'}</span><span class="${s[1]}">${s[0]}</span></button>`;
    }).join('');
    $('contestsRoot').innerHTML = hero('المسابقات', 'نقط المخدومين بتتحسب من الحضور تلقائي، زائد درجات الاختبارات اللي بتدخلها. الأول والتاني والتالت ليهم جوايز.',
      '<div class="ct-hero-actions"><button type="button" class="primary-btn ct-new" data-act="new">مسابقة جديدة</button></div>') +
      (cards ? `<div class="ct-list">${cards}</div>` : '<div class="panel empty-hint ct-empty">مفيش مسابقات لسه. دوس «مسابقة جديدة»، حدد الاسم والفترة، وبعدين ضيف الاختبارات والجوايز.</div>');
  }
  /* أول ٣ مراكز (ترتيب متصل 1،1،2،3) بحد أقصى ٨ أشخاص: الأولوية للمركز، وجوه المركز المتعادل بالأبجدي، ونقف عند ٨ */
  const TOP_CAP = 8;
  function capTop(rows) {
    return rows.filter(r => r.total > 0 && r.rank <= 3)
      .sort((a, b) => a.rank - b.rank || String(a.student.name).trim().localeCompare(String(b.student.name).trim(), 'ar')).slice(0, TOP_CAP);
  }
  function podium(rows, prizes) {
    const top = capTop(rows);
    if (!top.length) return '<div class="panel empty-hint">لسه ما فيش نقط. هتظهر هنا لما تتسجل حضور في الفترة أو تدخل درجات.</div>';
    /* كل مركز ممكن يكون فيه أكتر من واحد (تعادل): بنجمعهم في عمود واحد، صورهم جنب بعض ومتداخلة */
    const ranks = [...new Set(top.map(r => r.rank))].sort((x, y) => x - y);
    const groups = ranks.map(k => ({ rank: k, list: top.filter(r => r.rank === k) }));
    const order = [2, 1, 3].map(k => groups.find(g => g.rank === k)).filter(Boolean); /* نفس ترتيب الشكل القديم: الأول في النص */
    const short = r => esc(String(r.student.name).trim().split(/\s+/).slice(0, 2).join(' '));
    const pod = g => {
      const n = g.list.length, shown = g.list.slice(0, 4), more = n - shown.length, k = g.rank;
      const sz = n === 1 ? (k === 1 ? 62 : 52) : n === 2 ? (k === 1 ? 50 : 44) : (k === 1 ? 42 : 38);
      const avs = shown.map((r, i) => `<span class="ct-pav" style="z-index:${shown.length - i}">${initial(r.student)}</span>`).join('') + (more > 0 ? `<span class="ct-pav more" dir="ltr">+${more}</span>` : '');
      const names = g.list.map(r => `<strong>${short(r)}</strong>`).join('');
      return `<div class="ct-pod p${k}${n > 1 ? ' tie' : ''}${n > 3 ? ' many' : ''}" style="--h:${k === 1 ? 128 : k === 2 ? 100 : 84}px;--s:${sz}px;max-width:${128 + (Math.min(n, 4) - 1) * 44}px"><div class="ct-pavs">${avs}<span class="ct-crown">${k}</span></div><div class="ct-names">${names}</div><span class="ct-pts">${fmt(g.list[0].total)} نقطة</span>${n > 1 ? '<span class="ct-tie">تعادل</span>' : ''}<div class="ct-bar"><b>${k}</b></div>${prizes[k - 1] ? `<small class="ct-prize">${esc(prizes[k - 1])}</small>` : ''}</div>`;
    };
    return `<div class="ct-podium">${order.map(pod).join('')}</div>`;
  }
  function rankTab(c, res) {
    const lead = res.rows[0] ? res.rows[0].total : 0;
    const rows = res.rows.map((r, i) => `<article class="ct-row ${r.rank <= 3 && r.total > 0 ? 'top' : ''}" style="--i:${Math.min(i, 14)}"><span class="ct-rk">${r.rank}</span><span class="ct-av" aria-hidden="true">${initial(r.student)}</span><div class="ct-who">${(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin()) ? `<button type="button" class="ct-open" data-ct-student="${esc(r.student.id)}"><strong>${esc(r.student.name)}</strong></button>` : `<strong>${esc(r.student.name)}</strong>`}<small>${esc(r.student.grade || '')}${r.heldCount ? ` · حضر ${r.presentCount} من ${r.heldCount}` : ''}</small><span class="ct-meter"><i style="--w:${lead ? Math.round(r.total / lead * 100) : 0}%"></i></span><span class="ct-parts"><em>حضور ${fmt(r.att)}</em>${r.bonus ? `<em>التزام ${fmt(r.bonus)}</em>` : ''}${r.exam ? `<em>اختبارات ${fmt(r.exam)}</em>` : ''}</span></div><span class="ct-total"><b>${fmt(r.total)}</b><small>نقطة</small></span></article>`).join('');
    return podium(res.rows, c.prizes) + `<div class="ct-listhead"><h4>الترتيب الكامل</h4><span class="chip gold">${res.rows.length}</span></div><div class="ct-rows">${rows || '<div class="empty-hint">مفيش مخدومين نشطين.</div>'}</div>`;
  }
  function badgesTab(c, res) {
    const CE = root.KTContestCert, aw = CE.awards(c, res), winners = res.rows.filter(r => r.rank <= 3 && r.total > 0).slice(0, 30);
    const cards = aw.map(a => `<article class="ct-award t-${a.tone}"><div class="ct-badge">${CE.badgeSvg(a, 76)}</div><div class="ct-awb"><strong>${esc(a.title)}</strong><small>${esc(a.desc)}</small><div class="ct-holders">${a.holders.map(h => `<span>${esc(String(h.name).trim())}</span>`).join('')}</div></div></article>`).join('');
    const certs = winners.length ? `<div class="ct-certhead"><div><h4>شهادات التقدير</h4><small>شهادة PDF لكل واحد من الأوائل، جاهزة للطباعة A4</small></div><button type="button" class="primary-btn" data-act="cert-all">كل الشهادات (${winners.length})</button></div><div class="ct-certs">${winners.map(r => `<div class="ct-cert r${Math.min(3, r.rank)}"><span class="ct-rk">${r.rank}</span><div class="ct-who">${(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin()) ? `<button type="button" class="ct-open" data-ct-student="${esc(r.student.id)}"><strong>${esc(r.student.name)}</strong></button>` : `<strong>${esc(r.student.name)}</strong>`}<small>${fmt(r.total)} نقطة</small></div><button type="button" class="soft-btn" data-act="cert-one" data-id="${esc(r.student.id)}">شهادة</button></div>`).join('')}</div>` : '<div class="panel empty-hint">الشهادات هتظهر لما يبقى فيه نقط ومراكز أولى.</div>';
    return `<div class="ct-listhead"><h4>الشارات</h4><span class="chip gold">${aw.length}</span></div><div class="ct-awards">${cards || '<div class="empty-hint">لسه مفيش شارات.</div>'}</div>` + certs;
  }
  /* ---------- مسابقة الفرق: ترتيب الفرق + المتميزون ---------- */
  const pseudo = t => ({ rank: t.rank, total: t.total, student: { name: t.team.name } });
  function teamRankTab(c, res) {
    const tr = C().computeTeams(c, st(), res), T = tr.teams, lead = T[0] ? T[0].total : 0;
    if (!T.some(t => t.count)) return '<div class="panel empty-hint">لسه مفيش أعضاء في الفرق. ادخل على تاب «الفرق» وضيف المخدومين الأول.</div>';
    const rows = T.map((t, i) => `<article class="ct-row ct-trow ${t.rank <= 3 && t.total > 0 ? 'top' : ''}" style="--i:${Math.min(i, 14)};--tc:${esc(t.team.color)}"><span class="ct-rk">${t.rank}</span><span class="ct-tdot big" aria-hidden="true"></span><div class="ct-who"><strong>${esc(t.team.name)}</strong><small>${t.count} عضو${t.max ? ' من ' + t.max : ''} · متوسط الفرد ${fmt(t.avg)}</small><span class="ct-meter"><i style="--w:${lead ? Math.round(t.total / lead * 100) : 0}%"></i></span><span class="ct-parts"><em>حضور ${fmt(t.att)}</em>${t.bonus ? `<em>التزام ${fmt(t.bonus)}</em>` : ''}${t.exam ? `<em>اختبارات ${fmt(t.exam)}</em>` : ''}</span></div><span class="ct-total"><b>${fmt(t.total)}</b><small>نقطة</small></span></article>`).join('');
    const top = capTop(tr.individuals.rows);
    const stars = top.length ? `<div class="ct-listhead"><h4>أكثر الأفراد نقطًا</h4><span class="chip gold">${top.length}</span></div><div class="ct-certs">${top.map(r => `<div class="ct-cert r${Math.min(3, r.rank)}" style="--tc:${esc(r.team.color)}"><span class="ct-rk">${r.rank}</span><div class="ct-who">${(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin()) ? `<button type="button" class="ct-open" data-ct-student="${esc(r.student.id)}"><strong>${esc(r.student.name)}</strong></button>` : `<strong>${esc(r.student.name)}</strong>`}<small>${esc(r.team.name)} · ${fmt(r.total)} نقطة</small></div></div>`).join('')}</div><p class="muted small">نقط الأفراد دي بتدخل في إجمالي فرقهم، وشهاداتهم في تاب «الشارات».</p>` : '';
    return podium(T.map(pseudo), c.prizes) + `<div class="ct-listhead"><h4>ترتيب الفرق</h4><span class="chip gold">${T.length}</span></div><p class="muted small">إجمالي الفريق = مجموع نقط أعضائه.</p><div class="ct-rows">${rows}</div>` + stars;
  }
  function teamBadgesTab(c, res) {
    const CE = root.KTContestCert, tr = C().computeTeams(c, st(), res);
    const card = a => `<article class="ct-award t-${a.tone}"><div class="ct-badge">${CE.badgeSvg(a, 76)}</div><div class="ct-awb"><strong>${esc(a.title)}</strong><small>${esc(a.desc)}</small><div class="ct-holders">${a.holders.map(h => `<span>${esc(String(h.name).trim())}</span>`).join('')}</div></div></article>`;
    const ta = CE.teamAwards(c, tr), ia = CE.awards(c, tr.individuals).filter(a => !/^rank/.test(a.key));
    const winners = tr.individuals.rows.filter(r => r.rank <= 3 && r.total > 0).slice(0, 30);
    const certs = winners.length ? `<div class="ct-certhead"><div><h4>شهادات تقدير للمتميزين</h4><small>لأعلى 3 أفراد نقطًا فقط، الفرق ليها شارات بس. PDF بمقاس A4 للطباعة</small></div><button type="button" class="primary-btn" data-act="cert-all">كل الشهادات (${winners.length})</button></div><div class="ct-certs">${winners.map(r => `<div class="ct-cert r${Math.min(3, r.rank)}" style="--tc:${esc(r.team.color)}"><span class="ct-rk">${r.rank}</span><div class="ct-who">${(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin()) ? `<button type="button" class="ct-open" data-ct-student="${esc(r.student.id)}"><strong>${esc(r.student.name)}</strong></button>` : `<strong>${esc(r.student.name)}</strong>`}<small>${esc(r.team.name)} · ${fmt(r.total)} نقطة</small></div><button type="button" class="soft-btn" data-act="cert-one" data-id="${esc(r.student.id)}">شهادة</button></div>`).join('')}</div>` : '<div class="panel empty-hint">شهادات المتميزين هتظهر لما يبقى فيه نقط للأفراد.</div>';
    return `<div class="ct-listhead"><h4>شارات الفرق</h4><span class="chip gold">${ta.length}</span></div><div class="ct-awards">${ta.map(card).join('') || '<div class="empty-hint">لسه مفيش شارات.</div>'}</div>` +
      (ia.length ? `<div class="ct-listhead"><h4>شارات المتميزين</h4><span class="chip gold">${ia.length}</span></div><div class="ct-awards">${ia.map(card).join('')}</div>` : '') + certs;
  }
  function examsTab(c) {
    const act = st().students.filter(s => s.active !== false).length, hasOnline = c.exams.some(e => e.online);
    const items = c.exams.map((e, i) => { const sc = c.scores[e.id] || {}, n = Object.keys(sc).filter(k => sc[k] !== '' && sc[k] != null).length;
      const gone = e.online && !(st().settings.exams || []).some(x => x.id === e.examId);
      const buttons = e.online
        ? `<button type="button" class="primary-btn" data-act="sync-exam">تحديث الدرجات</button><button type="button" class="mini-btn" data-act="edit-exam" data-id="${esc(e.id)}">قيمة النقط</button><button type="button" class="mini-btn" data-act="del-exam" data-id="${esc(e.id)}">فك الربط</button>`
        : `<button type="button" class="primary-btn" data-act="scores" data-id="${esc(e.id)}">إدخال الدرجات</button><button type="button" class="mini-btn" data-act="edit-exam" data-id="${esc(e.id)}">تعديل</button><button type="button" class="mini-btn" data-act="del-exam" data-id="${esc(e.id)}">حذف</button>`;
      return `<article class="ct-exam${e.online ? ' online' : ''}" style="--i:${i}"><div class="ct-exam-main"><strong>${esc(e.name)}${e.online ? ' <span class="ct-ol">امتحان أونلاين · تلقائي</span>' : ''}</strong><small>من ${fmt(e.max)} درجة · قيمته ${fmt(e.points)} نقطة${e.date ? ' · ' + dmy(e.date) : ''}</small><small>${e.online ? 'سلّم ' + n + ' من ' + act + ' · الدرجات بتتحدّث لوحدها من الامتحان' + (e.mixed ? ' · عدد الأسئلة اتعدّل بعد تسليم البعض، فكل درجة محسوبة بالنسبة لدرجتها الأصلية وبتظهر من ' + fmt(e.max) + ' (نقط اللي اتكسبت زي ما هي)' : '') + (gone ? ' · الامتحان اتحذف من الامتحانات، الدرجات اللي اتسجلت فاضلة' : '') : 'درجات مُدخلة: ' + n + ' من ' + act}</small></div><div class="ct-exam-act">${buttons}</div></article>`; }).join('');
    return `<div class="ct-listhead"><h4>الاختبارات</h4><button type="button" class="soft-btn" data-act="add-exam">إضافة اختبار</button></div><p class="muted small">كل اختبار ليه درجة كاملة وعدد نقط. درجة المخدوم بتتحول لنقط بالنسبة (مثلا 8 من 10 في اختبار قيمته 30 نقطة = 24 نقطة).${hasOnline ? '' : ' عشان تضم امتحان أونلاين للمسابقة دي: افتح «الامتحانات» واختار المسابقة وانت بتعمل الامتحان.'}</p>` + (items || '<div class="panel empty-hint">مفيش اختبارات لسه. دوس «إضافة اختبار» (مثلا: اختبار الإنجيل الأول).</div>');
  }
  function rulesTab(c) {
    const R = c.rules, row = (k, v) => `<div class="ct-rule"><span>${k}</span><b>${v}</b></div>`;
    return `<div class="ct-listhead"><h4>نظام النقط</h4><button type="button" class="soft-btn" data-act="edit-rules">تعديل</button></div><div class="panel ct-rules">${row('الحضور', fmt(R.present) + ' نقطة لكل اجتماع')}${row('الاعتذار', fmt(R.excused) + ' نقطة')}${R.streakN > 0 ? row('بونص الالتزام', fmt(R.streakBonus) + ' نقطة كل ' + fmt(R.streakN) + ' اجتماعات حضور ورا بعض') : row('بونص الالتزام', 'متوقف')}${row('الغياب', '0 نقطة')}</div>
      <div class="ct-listhead"><h4>الجوايز</h4><button type="button" class="soft-btn" data-act="edit-prizes">تعديل</button></div><div class="panel ct-rules">${[0, 1, 2].map(i => row('المركز ' + ['الأول', 'التاني', 'التالت'][i], c.prizes[i] ? esc(c.prizes[i]) : '<span class="muted">لم تتحدد</span>')).join('')}</div>
      <div class="ct-listhead"><h4>بيانات المسابقة</h4><button type="button" class="soft-btn" data-act="edit-info">تعديل</button></div><div class="panel ct-rules">${row('الاسم', esc(c.name))}${row('الفترة', dmy(c.from) + ' إلى ' + dmy(c.to))}</div>
      <p class="muted small">النقط بتتحسب من الاجتماعات اللي اتسجل فيها حضور فعلا داخل الفترة. تغيير النظام بيعيد حساب كل النقط فورا.</p>
      <button type="button" class="danger-btn ct-del" data-act="del">حذف المسابقة</button>`;
  }
  function renderDetail() {
    const c = cur(); if (!c) { S.mode = 'list'; return renderList(); } C().normalize(c);
    const res = C().compute(c, st()), s = STAT[C().status(c)];
    const stats = `<div class="ct-hstats">${C().isTeams(c) ? `<span class="op-pill"><b>${c.teams.length}</b> فريق</span><span class="op-pill"><b>${c.teams.reduce((n, t) => n + t.members.length, 0)}</b> عضو</span>` : `<span class="op-pill"><b>${res.rows.length}</b> متسابق</span>`}<span class="op-pill"><b>${res.meetings}</b> اجتماع</span><span class="op-pill"><b>${c.exams.length}</b> اختبار</span><span class="${s[1]}">${s[0]}</span></div>`;
    const teamsOn = C().isTeams(c); const tabs = [...(teamsOn ? [['teams', 'الفرق']] : []), ['rank', 'الترتيب'], ['badges', 'الشارات'], ['exams', 'الاختبارات'], ['rules', 'النظام والجوايز']].map(t => `<button type="button" class="tab ${S.tab === t[0] ? 'active' : ''}" data-act="tab" data-id="${t[0]}">${t[1]}</button>`).join('');
    $('contestsRoot').innerHTML = `<button type="button" class="ct-back" data-act="back">رجوع للمسابقات</button>` + hero(c.name, dmy(c.from) + ' إلى ' + dmy(c.to), stats) + `<div class="tabs ct-tabs">${tabs}</div><div class="ct-body">${S.tab === 'teams' && teamsOn ? teamsTab(c) : S.tab === 'exams' ? examsTab(c) : S.tab === 'badges' ? (teamsOn ? teamBadgesTab(c, res) : badgesTab(c, res)) : S.tab === 'rules' ? rulesTab(c) : (teamsOn ? teamRankTab(c, res) : rankTab(c, res))}</div>`;
  }
  /* ---------- مسودة درجات غير محفوظة (drafts.js) ----------
     الدرجات سطح كتابة تاني: قفل التطبيق في النص ما يضيّعش الشغل. المسودة مربوطة بالحساب
     وبالمسابقة والاختبار، وبتحمل بصمة الدرجات المحفوظة وقت الكتابة، فلو حد تاني حفظ في النص
     المستخدم يعرف إن مسودته أقدم. */
  const scoresKey = (c, ex) => c.id + ':' + ex.id;
  const scoresHash = sc => JSON.stringify(Object.keys(sc || {}).sort().map(k => [k, String(sc[k])]));
  function scoresValues() {
    const out = {};
    document.querySelectorAll('#contestsRoot [data-sid]').forEach(i => { const raw = String(i.value == null ? '' : i.value).trim(); if (raw !== '') out[i.dataset.sid] = raw; });
    return out;
  }
  /* المسودة بتحمل الفرق بس: اللي المستخدم غيّره أو مسحه. اللي ما اتلمستش ما تدخلش المسودة،
     عشان ما تتكتبش فوق حفظ أحدث لمخدوم المستخدم ما فتحش خانته. والمسح بيتمثل صريح (null)
     مش بالغياب — الغياب معناه «ما لمستوش»، والمسحة كانت بترجع بعد إعادة الفتح. */
  function scoresDiff(c, ex) {
    const saved = c.scores[ex.id] || {}, marks = {};
    document.querySelectorAll('#contestsRoot [data-sid]').forEach(i => {
      const sid = i.dataset.sid, raw = String(i.value == null ? '' : i.value).trim();
      const had = Object.prototype.hasOwnProperty.call(saved, sid) && saved[sid] !== '' && saved[sid] != null;
      if (raw === '') { if (had) marks[sid] = null; return; }
      const n = Number(raw.replace(',', '.'));
      if (!isFinite(n)) return;
      if (!had || Number(saved[sid]) !== n) marks[sid] = raw;
    });
    return marks;
  }
  function saveScoresDraft(c, ex) {
    if (!root.KTDrafts || !c || !ex) return;
    const marks = scoresDiff(c, ex);
    if (!Object.keys(marks).length) { root.KTDrafts.clear('scores', scoresKey(c, ex)); return; }
    root.KTDrafts.setKeepingBase('scores', scoresKey(c, ex), { marks, max: ex.max }, scoresHash(c.scores[ex.id]));
  }
  function scoresDraft(c, ex) {
    const d = root.KTDrafts ? root.KTDrafts.value('scores', scoresKey(c, ex)) : null;
    const marks = d && (d.marks || d.values);
    if (!marks || !Object.keys(marks).length) return null;
    const stale = !(d.base && d.base.hash && d.base.hash === scoresHash(c.scores[ex.id]));
    return { marks, stale, at: d.base && d.base.at };
  }
  /* اللي يتكتب في الخانات: المحفوظ، وعليه فروق المسودة، والمسح الصريح بيشيل الدرجة */
  function scoresForDisplay(saved, draft) {
    const out = Object.assign({}, saved || {});
    if (draft && draft.marks) Object.keys(draft.marks).forEach(sid => { const v = draft.marks[sid]; if (v === null) delete out[sid]; else out[sid] = v; });
    return out;
  }
  function renderScores() {
    const c = cur(), ex = c && c.exams.find(e => e.id === S.exam); if (!ex) { S.mode = 'detail'; return renderDetail(); }
    const dr = scoresDraft(c, ex);
    const sc = scoresForDisplay(c.scores[ex.id], dr), studs = st().students.filter(s => s.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));
    $('contestsRoot').innerHTML = `<button type="button" class="ct-back" data-act="back-exams">رجوع للاختبارات</button>` + hero(ex.name, 'اكتب درجة كل مخدوم من ' + fmt(ex.max) + '. سيب الخانة فاضية لو ما امتحنش.') +
      (dr ? `<div class="panel ct-draft-note">عندك درجات مكتوبة ولسه ما اتحفظتش، رجّعتها من مسودة على الجهاز.${dr.stale ? ' في درجات محفوظة اتغيّرت بعد المسودة دي، فالمقارنة محتاجة نظرة قبل الحفظ.' : ''}</div>` : '') +
      `<div class="panel"><div class="ct-sc-list">${studs.map((s, i) => `<label class="ct-sc" style="--i:${Math.min(i, 14)}"><span class="ct-av" aria-hidden="true">${initial(s)}</span><span class="ct-who"><strong>${esc(s.name)}</strong><small>${esc(s.grade || '')}</small></span><input type="number" inputmode="decimal" min="0" max="${ex.max}" step="any" data-sid="${esc(s.id)}" value="${sc[s.id] == null ? '' : esc(sc[s.id])}" aria-label="درجة ${esc(s.name)}"><span class="ct-of">/ ${fmt(ex.max)}</span></label>`).join('')}</div><div class="ct-savebar"><button type="button" class="primary-btn" data-act="save-scores">حفظ الدرجات</button></div></div>`;
  }
  function render() { if (!$('contestsRoot')) return; (S.mode === 'scores' ? renderScores : S.mode === 'detail' ? renderDetail : renderList)(); }

  /* ---------- الإجراءات ---------- */
  const numField = (name, label, value, hint) => ({ name, label, value: String(value), inputMode: 'decimal', hint, required: true });
  async function newContest() {
    const t = C().todayLocal(); const d = new Date(); d.setDate(d.getDate() + 28); const e = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    const v = await askForm({ title: 'مسابقة جديدة', message: 'الاسم ونوع المسابقة والفترة. النقط بتتحسب من الحضور داخل الفترة دي. لو فرق هيبدأ بفريقين وتزود براحتك.', okText: 'إنشاء', fields: [{ name: 'name', label: 'اسم المسابقة', required: true, maxLength: 60, placeholder: 'مثلا: مسابقة الصوم الكبير' }, { name: 'type', label: 'نوع المسابقة', type: 'select', value: 'individual', options: [{ v: 'individual', t: 'أفراد (كل مخدوم لوحده)' }, { v: 'teams', t: 'فرق (كل فريق فيه مجموعة مخدومين)' }] }, { name: 'from', label: 'من تاريخ', type: 'date', value: t, required: true }, { name: 'to', label: 'إلى تاريخ', type: 'date', value: e, required: true }, { name: 'maxPerTeam', label: 'أقصى عدد أعضاء في الفريق (للفرق فقط، اختياري)', value: '', inputMode: 'numeric', hint: 'سيبه فاضي لو مش عايز حد أقصى. الفريق ممكن يكون أقل من الرقم ده.' }], validate: x => C().validateRange(x.from, x.to) || (x.maxPerTeam && !/^\d+$/.test(x.maxPerTeam) ? 'الحد الأقصى لازم يكون رقم صحيح.' : null) });
    if (!v) return;
    const c = C().create({ ...v }); contests().push(c); S.cid = c.id; S.mode = 'detail'; S.tab = v.type === 'teams' ? 'teams' : 'rank';
    if (await persist('اتعملت المسابقة')) render(); else { contests().pop(); S.mode = 'list'; render(); }
  }
  /* ---------- الفرق ---------- */
  const studentById = id => st().students.find(s => s.id === id);
  const shortName = s => String(s.name || '').trim().split(/\s+/).slice(0, 2).join(' ');
  function teamsTab(c) {
    const assigned = new Set(); c.teams.forEach(t => t.members.forEach(m => assigned.add(m)));
    const active = st().students.filter(s => s.active !== false), free = active.filter(s => !assigned.has(s.id)).length;
    const cards = c.teams.map(t => {
      const mem = t.members.map(studentById).filter(Boolean);
      return `<article class="ct-team" style="--tc:${esc(t.color)}"><header><span class="ct-tdot"></span><strong>${esc(t.name)}</strong><span class="chip ${C().maxOf(c, t) && mem.length >= C().maxOf(c, t) ? 'orange' : ''}">${mem.length}${C().maxOf(c, t) ? ' / ' + C().maxOf(c, t) : ''} عضو</span></header>
        <div class="ct-tmem">${mem.length ? mem.map(s => `<span class="ct-tchip"><span>${esc(shortName(s))}</span><button type="button" class="ct-tx" data-act="t-remove" data-id="${esc(t.id)}" data-sid="${esc(s.id)}" aria-label="شيل ${esc(s.name)} من الفريق">×</button></span>`).join('') : '<span class="muted small">لسه مفيش أعضاء. امسح كارنيهات المخدومين لإضافتهم.</span>'}</div>
        <div class="ct-tacts"><button type="button" class="primary-btn" data-act="t-scan" data-id="${esc(t.id)}">مسح كارنيهات</button><button type="button" class="soft-btn" data-act="t-add" data-id="${esc(t.id)}">إضافة بالاسم</button><button type="button" class="soft-btn" data-act="t-edit" data-id="${esc(t.id)}">تعديل</button></div></article>`;
    }).join('');
    return `<div class="ct-listhead"><h4>الفرق</h4><span class="chip gold">${c.teams.length}</span></div>
      <p class="muted small">ادخل على فريق، دوس «مسح كارنيهات» وامسح كارنيه كل مخدوم. المخدوم ينفع يكون في فريق واحد بس. غير الموزعين على فرق: <b>${free}</b> من ${active.length}.</p>
      <div class="ct-teams">${cards}</div>
      ${c.teams.length < C().MAX_TEAMS ? '<button type="button" class="soft-btn ct-addteam" data-act="t-new">إضافة فريق</button>' : ''}`;
  }
  async function teamScan(c, t) {
    if (!root.KTQR) return toast('الماسح مش متاح');
    const cnt = () => `<b>${t.members.length}${C().maxOf(c, t) ? ' / ' + C().maxOf(c, t) : ''}</b><span>في «${esc(t.name)}»</span>`;
    const handler = async s => {
      const r = C().addMember(c, t.id, s.id);
      if (r.kind === 'dup') return { kind: 'tdup', student: s, team: t.name };
      if (r.kind === 'other') return { kind: 'tother', student: s, other: r.from.name };
      if (r.kind === 'full') return { kind: 'tfull', student: s, team: t.name, max: r.max };
      if (r.kind === 'ok') { if (!(await trySave())) { C().removeMember(c, s.id); return { kind: 'saveFail', student: s }; } return { kind: 'tok', student: s, team: t.name }; }
      return { kind: 'invalid' };
    };
    const move = async s => {
      const before = C().teamOf(c, s.id); const r = C().addMember(c, t.id, s.id, { move: true });
      if (r.kind === 'full') return { kind: 'tfull', student: s, team: t.name, max: r.max };
      if (r.kind !== 'ok') return { kind: 'saveFail', student: s };
      if (!(await trySave())) { C().removeMember(c, s.id); if (before) before.members.push(s.id); return { kind: 'saveFail', student: s }; }
      return { kind: 'tok', student: s, team: t.name };
    };
    KTQR.openScanner({ custom: { title: 'مسح كارنيهات فريق ' + t.name, handler, move, counter: cnt, finishLabel: 'تم', onFinish: () => render(), onManual: () => { render(); teamAdd(c, t); } } });
  }
  /* قايمة اختيار متعدد: كل المخدومين النشطين ما عدا اللي في فرق تانية (مش بيظهروا خالص). أعضاء الفريق الحاليين متعلّم عليهم. */
  function teamAdd(c, t) {
    return new Promise(resolve => {
      const taken = new Set(); c.teams.forEach(x => { if (x !== t) x.members.forEach(m => taken.add(m)); });
      const list = st().students.filter(s => s.active !== false && !taken.has(s.id)).sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));
      const max = C().maxOf(c, t), sel = new Set(t.members.filter(id => list.some(s => s.id === id)));
      const keepHidden = t.members.filter(id => !list.some(s => s.id === id));   /* أعضاء غير نشطين: ما نلمسهمش */
      if (!list.length) { toast('مفيش مخدومين متاحين'); return resolve(false); }
      const ov = document.createElement('div'); ov.className = 'ct-pick'; ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true'); ov.setAttribute('aria-label', 'إضافة لفريق ' + t.name);
      ov.innerHTML = `<div class="ct-pick-box"><h3>إضافة لفريق «${esc(t.name)}»</h3><p class="muted small">المخدومين اللي في فرق تانية مش ظاهرين هنا. علّم على اللي عايزهم${max ? ' (الحد الأقصى ' + max + ')' : ''}.</p><input type="search" class="ct-pick-q" placeholder="ابحث بالاسم" aria-label="بحث"><div class="ct-pick-list"></div><div class="ct-pick-foot"><span class="ct-pick-n"></span><button type="button" class="soft-btn" data-p="cancel">إلغاء</button><button type="button" class="primary-btn" data-p="ok">حفظ</button></div></div>`;
      document.body.appendChild(ov);
      const L = ov.querySelector('.ct-pick-list'), N = ov.querySelector('.ct-pick-n'), Q = ov.querySelector('.ct-pick-q');
      const draw = () => {
        const q = Q.value.trim(), full = max && sel.size >= max;
        L.innerHTML = list.filter(s => !q || String(s.name).includes(q)).map(s => `<label class="ct-pick-row ${sel.has(s.id) ? 'on' : ''}"><input type="checkbox" data-sid="${esc(s.id)}" ${sel.has(s.id) ? 'checked' : ''} ${full && !sel.has(s.id) ? 'disabled' : ''}><span class="ct-av" aria-hidden="true">${initial(s)}</span><span class="ct-who"><strong>${esc(s.name)}</strong><small>${esc(s.grade || '')}</small></span></label>`).join('') || '<div class="empty-hint">مفيش نتائج.</div>';
        N.textContent = sel.size + (max ? ' / ' + max : '') + ' مختار';
      };
      const done = v => { ov.remove(); resolve(v); };
      L.addEventListener('change', e => { const i = e.target.closest('input[data-sid]'); if (!i) return; if (i.checked) sel.add(i.dataset.sid); else sel.delete(i.dataset.sid); draw(); });
      Q.addEventListener('input', draw);
      ov.addEventListener('click', async e => {
        const b = e.target.closest('[data-p]'); if (!b) { if (e.target === ov) done(false); return; }
        if (b.dataset.p === 'cancel') return done(false);
        const before = t.members.slice(), others = c.teams.map(x => x.members.slice());
        const next = [...sel, ...keepHidden]; if (max && next.length > max) return toast('الحد الأقصى ' + max);
        t.members = [...before.filter(id => next.includes(id)), ...next.filter(id => !before.includes(id))];
        if (!(await trySave())) { t.members = before; toast('تعذر الحفظ، حاول تاني'); return done(false); }
        const added = t.members.filter(id => !before.includes(id)).length, removed = before.filter(id => !t.members.includes(id)).length;
        toast(added || removed ? 'اتحفظ' + (added ? ' · اتضاف ' + added : '') + (removed ? ' · اتشال ' + removed : '') : 'مفيش تغيير'); done(true);
      });
      draw(); setTimeout(() => Q.focus({ preventScroll: true }), 50);
    }).then(r => { render(); return r; });
  }
  async function teamEdit(c, t) {
    const v = await askForm({ title: 'تعديل الفريق', okText: 'حفظ', fields: [{ name: 'name', label: 'اسم الفريق', value: t.name, required: true, maxLength: 30 }, { name: 'max', label: 'أقصى عدد أعضاء لهذا الفريق (اختياري)', value: t.max ? String(t.max) : '', inputMode: 'numeric', hint: c.maxPerTeam ? 'فاضي = حد المسابقة (' + c.maxPerTeam + ')' : 'فاضي = بدون حد' }, { name: 'color', label: 'لون الفريق', type: 'select', value: t.color, options: C().TEAM_COLORS.map((x, i) => ({ v: x, t: ['أحمر', 'أزرق', 'أخضر', 'برتقالي', 'بنفسجي', 'تركواز', 'وردي', 'بني'][i] })) }], validate: x => C().validateTeamName(c, x.name, t.id) || (x.max && (!/^\d+$/.test(x.max) || Number(x.max) < t.members.length) ? 'الحد الأقصى لازم يكون رقم مش أقل من عدد الأعضاء الحاليين (' + t.members.length + ').' : null) });
    if (!v) { if (c.teams.length > 2 && await askDialog({ title: 'حذف الفريق', message: 'تحب تحذف فريق «' + t.name + '»؟ أعضاؤه هيرجعوا غير موزعين.', okText: 'حذف الفريق', cancelText: 'لأ', danger: true })) { const before = c.teams.slice(); c.teams = c.teams.filter(x => x !== t); await persistOrRevert('اتحذف الفريق', () => { c.teams = before; }); } return; }
    const prevT = { name: t.name, color: t.color, max: t.max }; t.name = v.name; t.color = v.color; t.max = Number(v.max) || 0; await persistOrRevert('اتحفظ', () => Object.assign(t, prevT));
  }
  async function editInfo(c) {
    const v = await askForm({ title: 'بيانات المسابقة', okText: 'حفظ', fields: [{ name: 'name', label: 'اسم المسابقة', value: c.name, required: true, maxLength: 60 }, { name: 'from', label: 'من تاريخ', type: 'date', value: c.from, required: true }, { name: 'to', label: 'إلى تاريخ', type: 'date', value: c.to, required: true }, ...(C().isTeams(c) ? [{ name: 'maxPerTeam', label: 'أقصى عدد أعضاء في الفريق (اختياري)', value: c.maxPerTeam ? String(c.maxPerTeam) : '', inputMode: 'numeric', hint: 'فاضي = بدون حد. تقدر تحدد حد مختلف لفريق معين من «تعديل» الفريق.' }] : [])], validate: x => C().validateRange(x.from, x.to) || (x.maxPerTeam && !/^\d+$/.test(x.maxPerTeam) ? 'الحد الأقصى لازم يكون رقم صحيح.' : null) });
    if (!v) return; const prevC = { name: c.name, from: c.from, to: c.to, maxPerTeam: c.maxPerTeam }; Object.assign(c, { name: v.name, from: v.from, to: v.to }); if (C().isTeams(c)) c.maxPerTeam = Number(v.maxPerTeam) || 0; await persistOrRevert('اتحفظ', () => Object.assign(c, prevC));
  }
  async function editRules(c) {
    const R = c.rules;
    const v = await askForm({ title: 'نظام النقط', okText: 'حفظ', fields: [numField('present', 'نقط الحضور لكل اجتماع', R.present), numField('excused', 'نقط الاعتذار', R.excused), numField('streakN', 'بونص الالتزام: كل كام اجتماع ورا بعض (0 = بدون بونص)', R.streakN), numField('streakBonus', 'نقط البونص', R.streakBonus)],
      validate: x => ['present', 'excused', 'streakN', 'streakBonus'].some(k => !(Number(x[k]) >= 0)) ? 'اكتب أرقام صحيحة (صفر أو أكتر).' : null });
    if (!v) return; const prevR = { present: R.present, excused: R.excused, streakN: R.streakN, streakBonus: R.streakBonus }; ['present', 'excused', 'streakN', 'streakBonus'].forEach(k => { R[k] = Number(v[k]); }); R.streakN = Math.floor(R.streakN); await persistOrRevert('اتحفظ النظام', () => Object.assign(R, prevR));
  }
  async function editPrizes(c) {
    const v = await askForm({ title: 'الجوايز', okText: 'حفظ', fields: ['الأول', 'التاني', 'التالت'].map((n, i) => ({ name: 'p' + i, label: 'جايزة المركز ' + n, value: c.prizes[i] || '', maxLength: 60 })) });
    if (!v) return; const prevP = (c.prizes || []).slice(); c.prizes = [v.p0, v.p1, v.p2]; await persistOrRevert('اتحفظت الجوايز', () => { c.prizes = prevP; });
  }
  async function examForm(c, ex) {
    const v = await askForm({ title: ex ? 'تعديل الاختبار' : 'اختبار جديد', okText: 'حفظ', fields: [{ name: 'name', label: 'اسم الاختبار', value: ex ? ex.name : '', required: true, maxLength: 60, placeholder: 'مثلا: اختبار إنجيل مرقس' }, numField('max', 'الدرجة الكاملة', ex ? ex.max : C().DEFAULT_EXAM.max), numField('points', 'قيمة الاختبار بالنقط', ex ? ex.points : C().DEFAULT_EXAM.points, 'أقصى نقط ممكن ياخدها المخدوم من الاختبار ده'), { name: 'date', label: 'التاريخ (اختياري)', type: 'date', value: ex ? ex.date || '' : '' }],
      validate: x => !(Number(x.max) > 0) ? 'الدرجة الكاملة لازم تكون أكبر من صفر.' : !(Number(x.points) >= 0) ? 'قيمة النقط لازم تكون صفر أو أكتر.' : null });
    if (!v) return; const o = { name: v.name, max: Number(v.max), points: Number(v.points), date: v.date || '' };
    if (ex) Object.assign(ex, o); else c.exams.push({ id: C().uid('E'), ...o });
    if (!await persist('اتحفظ الاختبار')) return;
    render();
  }
  async function onlinePoints(c, ex) {
    const v = await askForm({ title: 'قيمة الامتحان في المسابقة', message: 'درجة كل مخدوم بتتحسب بالنسبة: (درجته ÷ ' + fmt(ex.max) + ') × القيمة دي.', okText: 'حفظ', fields: [numField('points', 'عدد النقط للامتحان كله', ex.points)],
      validate: x => !(Number(x.points) >= 0) ? 'اكتب رقم صفر أو أكتر.' : null });
    if (!v) return; const old = ex.points; ex.points = Number(v.points);
    if (await persist('اتحفظت القيمة')) render(); else { ex.points = old; render(); }
  }
  async function saveScores(c, ex) {
    const out = {}, bad = [];
    document.querySelectorAll('#contestsRoot [data-sid]').forEach(i => { const raw = i.value.trim(); if (raw === '') return; const n = Number(raw.replace(',', '.')); if (!(n >= 0) || n > ex.max) bad.push(i); else out[i.dataset.sid] = n; });
    if (bad.length) { bad[0].focus(); toast('في درجة غلط: لازم تكون من صفر لـ ' + fmt(ex.max)); return; }
    const old = c.scores[ex.id]; c.scores[ex.id] = out;
    if (await persist('اتحفظت الدرجات (' + Object.keys(out).length + ')')) { if (root.KTDrafts) root.KTDrafts.clear('scores', scoresKey(c, ex)); S.mode = 'detail'; S.tab = 'exams'; render(); } else c.scores[ex.id] = old;
  }
  /* ---------- درجات الامتحانات الأونلاين: بتتسحب من السيرفر وتتحفظ زي درجات الاختبارات العادية ---------- */
  const lastSync = {};
  async function syncOnline(c, force) {
    /* الخادم ما بيسحبش نتائج امتحانات ولا بيكتب: الدالة دي بتحفظ settings.contests لو
       اتغيّر حاجة، والسيرفر بيرفض ده للخادم — فكان فتح مسابقة عادية بيطلّع «السيرفر رفض»
       ويسيب الحالة المحلية متعدّلة. الخادم بيقرا آخر لقطة محفوظة زي ما هي. */
    if (!(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin())) return { n: 0, changed: false, failed: false };
    const online = c.exams.filter(e => e.online && e.examId), out = { n: online.length, changed: false, failed: false };
    if (!online.length || !root.KTDB || !root.KTDB.examResults) return out;
    if (!force && Date.now() - (lastSync[c.id] || 0) < 45000) return out;
    lastSync[c.id] = Date.now();
    for (const e of online) {
      try {
        const ex = (st().settings.exams || []).find(x => x.id === e.examId);
        if (ex) { const mx = Math.max(1, (ex.questions || []).length); if ((!C().hasScores(c, e) && e.max !== mx) || e.name !== (ex.title || e.name)) { if (!C().hasScores(c, e)) e.max = mx; e.name = ex.title || e.name; out.changed = true; } }
        const data = await root.KTDB.examResults(e.examId);
        if (C().applyAttempts(c, e, (data && data.attempts) || [])) out.changed = true;
      } catch (_) { out.failed = true; }
    }
    if (!out.failed && C().refreshPub(c, st())) out.changed = true; /* لقطة الترتيب اللي بتظهر للطالب */
    if (out.changed && !(await trySave())) out.failed = true;
    if (out.changed && S.mode === 'detail' && S.cid === c.id) render();
    return out;
  }
  async function onClick(e) {
    /* رابط ٥: اسم في لوحة الترتيب بيفتح صفحة المخدوم (للأمين في الخطوة دي) */
    const st = e.target.closest('[data-ct-student]');
    if (st && $('contestsRoot') && $('contestsRoot').contains(st)) { e.preventDefault(); if (root.KTLink) root.KTLink.openStudent(st.dataset.ctStudent); return; }
    const b = e.target.closest('[data-act]'); if (!b || !$('contestsRoot').contains(b)) return; const a = b.dataset.act, id = b.dataset.id, c = cur();
    /* الخادم بيشوف المسابقات للقراءة بس. نفس الحارس اللي على السيرفر (settings.contests
       لأمين الخدمة) بيتطبق هنا قبل أي فعل، عشان ما يملا مسابقة كاملة ويترفض في الآخر.
       المسموح للقراءة: فتح، رجوع، رجوع للاختبارات، تاب، شهادات. */
    const READ_ONLY = ['open', 'back', 'back-exams', 'tab', 'cert-all', 'cert-one'];
    if (!(root.KTRole && root.KTRole.isAdmin && root.KTRole.isAdmin()) && READ_ONLY.indexOf(a) === -1) {
      if (root.toast) toast('المسابقات للقراءة بس مع حسابك — التعديل لأمين الخدمة.');
      return;
    }
    if (a === 'new') return newContest();
    if (a === 'open') { S.cid = id; S.mode = 'detail'; S.tab = (cc => cc && C().isTeams(cc) ? 'teams' : 'rank')(contests().find(x => x.id === id)); render(); const oc = contests().find(x => x.id === id); if (oc) syncOnline(oc); return; }
    if (a === 'back') { S.mode = 'list'; return render(); }
    if (a === 'back-exams') { S.mode = 'detail'; S.tab = 'exams'; return render(); }
    if (a === 'tab') { S.tab = id; render(); const tc = cur(); if (tc && (id === 'exams' || id === 'rank' || id === 'teams')) syncOnline(tc); return; }
    if (!c) return;
    if (a === 'sync-exam') { b.disabled = true; const r = await syncOnline(c, true); toast(r.failed ? 'تعذر تحديث الدرجات، جرب تاني' : r.changed ? 'اتحدّثت الدرجات' : 'الدرجات محدّثة'); if (S.mode === 'detail') render(); return; }
    if (a === 't-scan') return teamScan(c, c.teams.find(x => x.id === id));
    if (a === 't-add') return teamAdd(c, c.teams.find(x => x.id === id));
    if (a === 't-edit') return teamEdit(c, c.teams.find(x => x.id === id));
    if (a === 't-new') { const t = C().newTeam(c.teams.length); let k = c.teams.length + 1; while (c.teams.some(x => x.name === t.name)) t.name = 'فريق ' + (k++); c.teams.push(t); if (!(await persist('اتضاف فريق'))) c.teams.pop(); return render(); }
    if (a === 't-remove') { const t = c.teams.find(x => x.id === id), s = studentById(b.dataset.sid); const ids = t.members.slice(); t.members = t.members.filter(x => x !== b.dataset.sid); if (!(await persist('اتشال ' + (s ? shortName(s) : '') + ' من الفريق'))) t.members = ids; return render(); }
    if (a === 'edit-info') return editInfo(c); if (a === 'edit-rules') return editRules(c); if (a === 'edit-prizes') return editPrizes(c);
    if (a === 'cert-all' || a === 'cert-one') { const res = C().isTeams(c) ? C().computeTeams(c, st()).individuals : C().compute(c, st()); return root.KTMeetingsUI.showPdfPreview(a === 'cert-all' ? 'شهادات تقدير: ' + c.name : 'شهادة تقدير', () => root.KTContestCert.certificates(c, res, a === 'cert-one' ? [id] : undefined)); }
    if (a === 'add-exam') return examForm(c, null);
    if (a === 'edit-exam') { const ex0 = c.exams.find(x => x.id === id); return ex0 && ex0.online ? onlinePoints(c, ex0) : examForm(c, ex0); }
    if (a === 'scores') { S.exam = id; S.mode = 'scores'; return render(); }
    if (a === 'save-scores') return saveScores(c, c.exams.find(x => x.id === S.exam));
    if (a === 'del-exam') { const ex = c.exams.find(x => x.id === id); if (ex && await askDialog({ title: ex.online ? 'فك ربط الامتحان' : 'حذف الاختبار', message: ex.online ? 'هيتشال «' + ex.name + '» من نقط المسابقة دي. الامتحان نفسه ونتايجه مش هيتأثروا، وتقدر تربطه تاني من «الامتحانات».' : 'هيتحذف «' + ex.name + '» وكل درجاته، والنقط هتتعدل.', okText: ex.online ? 'فك الربط' : 'حذف', cancelText: 'إلغاء', danger: true })) { const prevE = c.exams.slice(), prevS = c.scores[id]; c.exams = c.exams.filter(x => x.id !== id); delete c.scores[id]; await persistOrRevert('اتحذف الاختبار', () => { c.exams = prevE; if (prevS !== undefined) c.scores[id] = prevS; }); } return; }
    if (a === 'del') { if (await askDialog({ title: 'حذف المسابقة', message: 'هتتحذف «' + c.name + '» بكل اختباراتها ودرجاتها. بيانات الحضور نفسها ما بتتأثرش.', okText: 'حذف المسابقة', cancelText: 'إلغاء', danger: true })) { const i = contests().indexOf(c), prevMode = S.mode; contests().splice(i, 1); S.mode = 'list'; await persistOrRevert('اتحذفت المسابقة', () => { contests().splice(i, 0, c); S.mode = prevMode; }); } }
  }
  function onScoreInput(e) {
    const i = e.target && e.target.closest ? e.target.closest('[data-sid]') : null;
    if (!i) return;
    const c = cur(); const ex = c && c.exams.find(x => x.id === S.exam);
    if (c && ex) saveScoresDraft(c, ex);
  }
  function init() { const r = $('contestsRoot'); if (r) { r.addEventListener('click', onClick); r.addEventListener('input', onScoreInput); } }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
  root.KTContestUI = { render, syncOnline, _state: S };
})(window);

