/* خدمة ثانوي — أعياد الميلاد (birthday-service.js) — الإصدار 2.3
 *
 * دوال نقية بلا واجهة (تعمل أيضًا خارج المتصفح للاختبار). مسؤولياتها:
 *  - فحص تاريخ الميلاد وتصنيفه (ISO صالح / نص قديم / غير صالح / لا يوجد).
 *  - حساب عيد الميلاد القادم والعمر وأعياد أي فترة، اعتمادًا على اليوم والشهر فقط (لا السنة الأصلية).
 *  - حالة التواصل في عيد ميلاد معيّن (من سجل التواصل الحالي outreach).
 *  - قوالب رسائل التهنئة (افتراضية + قوالب المستخدم) وإدارتها داخل settings.
 *  - بيانات تقرير أعياد الميلاد وتصدير CSV.
 *
 * ─ تخزين تاريخ الميلاد ─
 *   students[].birthDate = "YYYY-MM-DD" (ISO محلي، نص؛ لا توقيت ولا منطقة زمنية فلا يتغير اليوم بين جهاز وآخر).
 *   القيم القديمة في v2.2 كانت نصًا حرًّا مثل "5/25" أو "شهر 8": تبقى كما هي حرفيًا ولا تُحوَّل ولا تُخمَّن،
 *   ولا يُعدّها النظام عيد ميلاد معروفًا (تظهر للمراجعة فقط). عند اختيار تاريخ كامل يُحفظ النص القديم في birthDateLegacy.
 *   لا يُخزَّن العمر أبدًا؛ يُحسب دائمًا من التاريخ.
 *
 * ─ قاعدة 29 فبراير (ثابتة ومعلنة) ─
 *   من وُلد في 29 فبراير يُحتفل بعيد ميلاده في 29 فبراير في السنوات الكبيسة، وفي 28 فبراير في السنوات غير الكبيسة.
 *
 * ─ التاريخ المحلي ─
 *   كل الحساب بأعداد صحيحة (سنة/شهر/يوم) وأرقام الأيام المدنية، دون كائن Date إلا لقراءة «اليوم» بمكوّناته المحلية،
 *   فلا تحدث إزاحة يوم بسبب UTC أو التوقيت الصيفي.
 */
(function (root) {
  'use strict';

  const FEB29_RULE = 'non-leap-years-use-feb-28';
  const FEB29_RULE_AR = 'من وُلد في 29 فبراير يُحتفل بعيد ميلاده في 28 فبراير في السنوات غير الكبيسة، وفي 29 فبراير في الكبيسة.';
  const MIN_YEAR = 1900;
  const MAX_RANGE_YEARS = 10;
  const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
  const KIND = 'birthday';                       // outreach[].kind لسجلات التهنئة
  const SETTING_TEMPLATES = 'birthdayTemplates';
  const SETTING_DEFAULT = 'birthdayDefaultTemplateId';

  /* ---------- أدوات التاريخ (أعداد صحيحة فقط) ---------- */
  const p2 = n => String(n).padStart(2, '0');
  const isLeap = y => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const dim = (y, m) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
  const toIso = (y, m, d) => String(y).padStart(4, '0') + '-' + p2(m) + '-' + p2(d);
  const latin = s => String(s == null ? '' : s).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g, d => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d));

  function parseIso(s) {
    const m = ISO_RE.exec(String(s == null ? '' : s).trim()); if (!m) return null;
    const y = +m[1], mo = +m[2], d = +m[3];
    if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > dim(y, mo)) return null;
    return { y, m: mo, d, iso: toIso(y, mo, d) };
  }
  /* عدد الأيام المدنية منذ 1970-01-01 (خوارزمية civil-from-days؛ لا تتأثر بالتوقيت) */
  function dayNum(y, m, d) {
    y -= m <= 2 ? 1 : 0; const era = Math.floor(y / 400), yoe = y - era * 400, doy = Math.floor((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1, doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
    return era * 146097 + doe - 719468;
  }
  function fromDayNum(z) {
    z += 719468; const era = Math.floor(z / 146097), doe = z - era * 146097, yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
    let y = yoe + era * 400; const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100)), mp = Math.floor((5 * doy + 2) / 153), d = doy - Math.floor((153 * mp + 2) / 5) + 1, m = mp + (mp < 10 ? 3 : -9);
    if (m <= 2) y++; return { y, m, d };
  }
  const isoDay = iso => { const p = parseIso(iso); return p ? dayNum(p.y, p.m, p.d) : NaN; };
  const addDays = (iso, n) => { const p = fromDayNum(isoDay(iso) + n); return toIso(p.y, p.m, p.d); };
  const daysBetween = (a, b) => isoDay(b) - isoDay(a);                       // b - a
  const todayLocal = () => { const n = new Date(); return toIso(n.getFullYear(), n.getMonth() + 1, n.getDate()); };
  const monthBounds = iso => { const p = parseIso(iso); return { from: toIso(p.y, p.m, 1), to: toIso(p.y, p.m, dim(p.y, p.m)) }; };
  const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  const dmy = iso => { const p = parseIso(iso); return p ? p2(p.d) + '/' + p2(p.m) + '/' + p.y : String(iso || ''); };
  const dayMonthAr = iso => { const p = parseIso(iso); return p ? p.d + ' ' + MONTHS_AR[p.m - 1] : ''; };
  const WEEKDAYS_AR = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
  const weekdayAr = iso => { const z = isoDay(iso); return isNaN(z) ? '' : WEEKDAYS_AR[((z % 7) + 11) % 7]; };   // 1970-01-01 = الخميس

  /* ---------- فحص تاريخ الميلاد ---------- */
  /* تصنيف القيمة المخزّنة: none | iso | legacy (نص حر قديم) | invalid (يشبه ISO لكنه مستحيل/مستقبلي/قبل 1900) */
  function classify(value, today) {
    const raw = String(value == null ? '' : value).trim(); if (!raw) return { kind: 'none' };
    const t = today || todayLocal();
    if (/^\d{4}-\d{1,2}-\d{1,2}$/.test(raw)) {
      const p = parseIso(raw);
      if (!p || p.y < MIN_YEAR || p.iso > t) return { kind: 'invalid', text: raw };
      return { kind: 'iso', y: p.y, m: p.m, d: p.d, iso: p.iso };
    }
    return { kind: 'legacy', text: raw };
  }
  /* فحص مُدخل نموذج/استيراد: يعيد { ok, empty, iso, error } */
  function validateInput(value, today) {
    const raw = latin(value).trim(); if (!raw) return { ok: true, empty: true, iso: '' };
    const t = today || todayLocal();
    const p = parseIso(raw);
    if (!p) return { ok: false, error: 'تاريخ الميلاد غير صالح. اختر اليوم والشهر والسنة من منتقي التاريخ.' };
    if (p.y < MIN_YEAR) return { ok: false, error: 'السنة قبل ' + MIN_YEAR + ' غير مقبولة.' };
    if (p.iso > t) return { ok: false, error: 'لا يمكن أن يكون تاريخ الميلاد في المستقبل.' };
    return { ok: true, iso: p.iso };
  }
  /* يحوّل صيغة يوم/شهر/سنة (مثل 15/11/2008) إلى ISO عند الاستيراد فقط؛ يعيد null إن لم تكن بهذه الصيغة الكاملة */
  function dmyToIso(value) {
    const m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/.exec(latin(value).trim()); if (!m) return null;
    const p = parseIso(toIso(+m[3], +m[2], +m[1])); return p ? p.iso : null;
  }

  /* ---------- العمر وعيد الميلاد ---------- */
  /* تاريخ عيد الميلاد داخل سنة معيّنة وفق قاعدة 29 فبراير */
  function occurrenceInYear(b, y) {
    if (b.m === 2 && b.d === 29 && !isLeap(y)) return toIso(y, 2, 28);
    return toIso(y, b.m, b.d);
  }
  function currentAge(b, today) {
    const t = parseIso(today || todayLocal()); if (!t) return null;
    const age = t.y - b.y - (t.iso < occurrenceInYear(b, t.y) ? 1 : 0);
    return age < 0 ? null : age;
  }
  /* أول عيد ميلاد في اليوم المعطى أو بعده */
  function nextOccurrence(b, from) {
    const f = parseIso(from || todayLocal()); if (!f) return null;
    let y = f.y, occ = occurrenceInYear(b, y);
    if (occ < f.iso) { y++; occ = occurrenceInYear(b, y); }
    return { date: occ, age: y - b.y, daysUntil: daysBetween(f.iso, occ) };
  }
  const usable = (s, today) => { const c = classify(s && s.birthDate, today); return c.kind === 'iso' ? c : null; };

  /* أعياد الميلاد داخل فترة [from..to] (شاملة). مخدوم بلا تاريخ ISO صالح يُستبعد. لكل (مخدوم، سنة) ظهور واحد فقط.
     تعبر الفترة حدود الشهور والسنوات بشكل صحيح (مثل 20 ديسمبر ← 10 يناير). */
  function occurrencesBetween(students, from, to, opts) {
    const o = opts || {}, today = o.today || todayLocal();
    const a = parseIso(from), b = parseIso(to);
    if (!a || !b) return { ok: false, error: 'اختر تاريخ بداية ونهاية صحيحين.', items: [] };
    if (a.iso > b.iso) return { ok: false, error: 'تاريخ البداية بعد تاريخ النهاية.', items: [] };
    if (b.y - a.y >= MAX_RANGE_YEARS) return { ok: false, error: 'الفترة أطول من ' + MAX_RANGE_YEARS + ' سنوات.', items: [] };
    const items = [];
    (students || []).forEach(s => {
      if (!o.includeInactive && s.active === false) return;
      const bd = usable(s, today); if (!bd) return;
      for (let y = a.y; y <= b.y; y++) {
        if (y <= bd.y) continue;                          // لا عيد ميلاد في سنة الميلاد نفسها أو قبلها
        const occ = occurrenceInYear(bd, y);
        if (occ >= a.iso && occ <= b.iso) items.push({ student: s, birthDate: bd.iso, occurrence: occ, age: y - bd.y, daysUntil: daysBetween(today, occ) });
      }
    });
    const nm = x => String(x.student.name || '');
    items.sort((x, y) => x.occurrence.localeCompare(y.occurrence) || nm(x).localeCompare(nm(y), 'ar'));
    return { ok: true, items, from: a.iso, to: b.iso };
  }

  /* ملخص اليوم/القادم/الشهر/الفائت (للوحة التحكم وتبويب أعياد الميلاد) */
  function summary(students, today, opts) {
    const t = today || todayLocal(), o = opts || {}, up = o.upcomingDays || 7, back = o.recentDays || 7;
    const mb = monthBounds(t);
    const pick = (from, to) => occurrencesBetween(students, from, to, { today: t, includeInactive: o.includeInactive }).items;
    const active = (students || []).filter(s => o.includeInactive || s.active !== false);
    const cls = active.map(s => classify(s.birthDate, t).kind);
    return {
      today: pick(t, t),
      upcoming: pick(addDays(t, 1), addDays(t, up)),
      month: pick(mb.from, mb.to).map(i => Object.assign({ passed: i.occurrence < t }, i)),
      recent: pick(addDays(t, -back), addDays(t, -1)),
      noDate: cls.filter(k => k === 'none').length,
      needsReview: cls.filter(k => k === 'legacy' || k === 'invalid').length,
      upcomingDays: up, recentDays: back
    };
  }

  /* ---------- حالة التواصل في عيد ميلاد معيّن (من سجل التواصل الحالي) ---------- */
  const CONTACT_LABELS = { none: 'لم يتم التواصل', opened: 'تم فتح محادثة واتساب', confirmed: 'تم تسجيل المتابعة يدويًا' };
  const CONTACT_CHIP = { none: 'orange', opened: 'navy', confirmed: 'green' };
  const isBirthdayRec = r => r && r.kind === KIND;
  /* فتح الرابط وحده لا يعني الإرسال: «opened» ≠ «confirmed». failed_to_open/skipped/canceled/prepared = لم يتم التواصل. */
  /* الاسم اللي بيتكتب على السجل جاي من حساب الدخول، مش من إعداد ولا من اسم مكتوب:
     الواجهة بتبني منه السجل، والمعاينة والتقرير بيقروا منه. (2.6.52) */
  function servantInfoOf(role, servants) {
    const me = role || null;
    const id = me && me.servantId ? String(me.servantId) : '';
    const sv = id ? (servants || []).find(v => v.id === id) : null;
    return { servantId: sv ? sv.id : id, servantName: sv ? sv.name : (me && me.name ? String(me.name) : '') };
  }
  /* مين سجّل التواصل ده: بيرجّع اسم الخادم من السجل نفسه (مش من الحساب اللي فاتح دلوقتي)،
     فخادم تاني بيشوف اسم اللي سجّل فعلًا. */
  function recordedBy(records, studentId, occurrence) {
    /* آخر سجل مؤكَّد فيه اسم: السجلات القديمة (قبل 2.6.52) مالهاش اسم، ولو كانت هي
       الأحدث ما ينفعش تخبّي اسم اللي سجّل قبلها. */
    const named = recordsFor(records, studentId, occurrence).filter(x => x.status === 'sent_confirmed' && x.servantName);
    return named.length ? String(named[named.length - 1].servantName) : '';
  }

  function contactStatus(records, studentId, occurrence) {
    let st = 'none';
    (records || []).forEach(r => {
      if (!isBirthdayRec(r) || r.studentId !== studentId || r.birthdayDate !== occurrence) return;
      if (r.status === 'sent_confirmed') st = 'confirmed';
      else if (r.status === 'opened' && st !== 'confirmed') st = 'opened';
    });
    return st;
  }
  function recordsFor(records, studentId, occurrence) {
    return (records || []).filter(r => isBirthdayRec(r) && r.studentId === studentId && r.birthdayDate === occurrence).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  }

  /* ---------- قوالب الرسائل ---------- */
  /* المتغير الأساسي {اسم_المخدوم}. يُدعم أيضًا {اسم المخدوم} (القديم) عبر contacts.js. */
  const BUILTIN = [
    { id: 'bt-1', name: 'تهنئة روحية', text: 'كل سنة وأنت طيب يا {اسم_المخدوم} ❤️🎂\n\nبنصلي إن ربنا يبارك حياتك وسنتك الجديدة، ويكون معاك في كل خطوة، ويملأ قلبك بسلامه وفرحه، ويقودك دايمًا في طريقه.\n\nربنا يفرح قلبك ويحقق في حياتك كل اللي فيه الخير ليك، وتفضل دايمًا قريب منه. 🙏❤️' },
    { id: 'bt-2', name: 'رسالة افتقاد ومحبة', text: 'كل سنة وأنت طيب يا {اسم_المخدوم} ❤️\n\nعيد ميلاد سعيد، وربنا يجعل سنتك الجديدة سنة مليانة بركة ونمو في علاقتك بيه، ويفرح قلبك بحضوره في حياتك.\n\nوحبينا نطمن عليك ونقولك إنك غالي علينا، وبنصلي إن ربنا يحفظك ويبارك أيامك كلها. 🎂🙏' },
    { id: 'bt-3', name: 'رسالة شبابية', text: 'Happy Birthday يا {اسم_المخدوم} 🎉❤️\n\nبنصلي إن سنتك الجديدة تكون مختلفة ومليانة خير وبركة، وربنا يديك حكمة وقوة وفرح، وتعيش كل يوم قريب منه وتكتشف محبته ليك أكتر.\n\nربنا معاك في كل خطوة، وسنة حلوة مع المسيح. 🙏' },
    { id: 'bt-4', name: 'رسالة قصيرة', text: 'كل سنة وأنت طيب يا {اسم_المخدوم} ❤️🎂\n\nربنا يبارك سنتك الجديدة، ويملأ أيامك بسلامه وفرحه، ويقربك منه أكتر كل يوم.\n\nبنصلي من قلبنا إن ربنا يحفظك ويفرح قلبك دايمًا. 🙏' },
    { id: 'bt-5', name: 'رسالة افتقاد شخصية', text: 'كل سنة وأنت طيب يا {اسم_المخدوم} ❤️\n\nفي يوم مميز زي النهارده حبينا نفتكرك ونقولك إنك غالي عندنا، وبنصلي إن ربنا يبارك حياتك ويكون معاك في كل ظروفك.\n\nيارب تكون سنة مليانة نعمة وفرح ونمو، ونشوفك دايمًا بخير وسط أسرتك وخدمتك. 🙏' }
  ];
  const BUILTIN_IDS = BUILTIN.map(b => b.id);
  const DEFAULT_TEMPLATE_ID = 'bt-1';
  const NAME_MAX = 60, TEXT_MAX = 1500;
  const genId = () => (typeof root.uid === 'function' ? root.uid('BT') : 'BT-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7));
  const nowIso = () => new Date().toISOString();

  const storedList = settings => (settings && Array.isArray(settings[SETTING_TEMPLATES]) ? settings[SETTING_TEMPLATES] : []).filter(t => t && typeof t === 'object' && typeof t.id === 'string' && typeof t.text === 'string');
  /* القائمة الفعلية: القوالب الافتراضية (مع تعديلات المستخدم إن وُجدت) ثم قوالب المستخدم */
  function listTemplates(settings) {
    const st = storedList(settings);
    const out = BUILTIN.map(b => { const o = st.find(t => t.id === b.id); return { id: b.id, name: o && o.name ? o.name : b.name, text: o ? o.text : b.text, builtin: true, edited: !!o }; });
    st.filter(t => !BUILTIN_IDS.includes(t.id)).forEach(t => out.push({ id: t.id, name: t.name || 'قالب بلا اسم', text: t.text, builtin: false, edited: false, createdAt: t.createdAt }));
    return out;
  }
  const getTemplate = (settings, id) => listTemplates(settings).find(t => t.id === id) || null;
  function defaultTemplateId(settings) {
    const id = settings && settings[SETTING_DEFAULT];
    return id && getTemplate(settings, id) ? id : DEFAULT_TEMPLATE_ID;
  }
  function validateTemplate(name, text) {
    const n = String(name || '').trim(), t = String(text || '').trim();
    if (!n) return 'اكتب اسم القالب.';
    if (n.length > NAME_MAX) return 'اسم القالب أطول من ' + NAME_MAX + ' حرفًا.';
    if (!t) return 'اكتب نص الرسالة.';
    if (t.length > TEXT_MAX) return 'نص الرسالة أطول من ' + TEXT_MAX + ' حرف.';
    return '';
  }
  /* يحفظ قالبًا جديدًا (id فارغ) أو يعدّل قالبًا موجودًا (افتراضيًا كان أو مخصصًا). يعدّل settings في مكانه ويعيد القالب. */
  function saveTemplate(settings, { id, name, text }) {
    const err = validateTemplate(name, text); if (err) throw new Error(err);
    if (!Array.isArray(settings[SETTING_TEMPLATES])) settings[SETTING_TEMPLATES] = [];
    const arr = settings[SETTING_TEMPLATES], t = nowIso();
    const cleanName = String(name).trim(), cleanText = String(text).replace(/\r\n/g, '\n').trim();
    let rec = id ? arr.find(x => x.id === id) : null;
    if (id && !rec) {
      if (!BUILTIN_IDS.includes(id)) throw new Error('القالب غير موجود.');
      rec = { id, createdAt: t }; arr.push(rec);               // تعديل قالب افتراضي = حفظ نسخة معدّلة تحمل نفس المعرّف
    } else if (!id) { rec = { id: genId(), createdAt: t }; arr.push(rec); }
    rec.name = cleanName; rec.text = cleanText; rec.updatedAt = t;
    return getTemplate(settings, rec.id);
  }
  /* حذف قالب أنشأه المستخدم فقط. القوالب الافتراضية لا تُحذف (يمكن استعادة نصها الأصلي). */
  function deleteTemplate(settings, id) {
    if (BUILTIN_IDS.includes(id)) throw new Error('القوالب الافتراضية لا تُحذف، لكن يمكن تعديلها أو استعادة نصها الأصلي.');
    const arr = storedList(settings); if (!arr.some(t => t.id === id)) throw new Error('القالب غير موجود.');
    settings[SETTING_TEMPLATES] = (settings[SETTING_TEMPLATES] || []).filter(t => !(t && t.id === id));
    if (settings[SETTING_DEFAULT] === id) settings[SETTING_DEFAULT] = DEFAULT_TEMPLATE_ID;
    return true;
  }
  function resetBuiltin(settings, id) {
    if (!BUILTIN_IDS.includes(id)) throw new Error('هذا ليس قالبًا افتراضيًا.');
    settings[SETTING_TEMPLATES] = (settings[SETTING_TEMPLATES] || []).filter(t => !(t && t.id === id)); return true;
  }
  function setDefaultTemplate(settings, id) {
    if (!getTemplate(settings, id)) throw new Error('القالب غير موجود.');
    settings[SETTING_DEFAULT] = id; return true;
  }
  /* تنظيف آمن عند الترحيل/الاستعادة: لا يحذف أي قالب صالح؛ يضمن فقط أن الحقول مصفوفة/نص */
  function normalizeSettings(settings) {
    if (!settings || typeof settings !== 'object') return false;
    let changed = false;
    if (settings[SETTING_TEMPLATES] !== undefined && !Array.isArray(settings[SETTING_TEMPLATES])) { settings[SETTING_TEMPLATES] = []; changed = true; }
    if (settings[SETTING_DEFAULT] !== undefined && typeof settings[SETTING_DEFAULT] !== 'string') { delete settings[SETTING_DEFAULT]; changed = true; }
    return changed;
  }
  /* القالب النهائي لمخدوم: مصدر الرسالة يُسجَّل (قالب مسمّى أو نص مخصص معدّل يدويًا) */
  const renderFor = (text, student) => root.KTContacts.renderMessage(text, student);

  /* مفيش «خادم مسؤول» محفوظ في الإعدادات خلاص: كل سجل تواصل بيتنسب للحساب
     اللي عمله (servantId + اسمه من سجل الخدام)، والسجلات القديمة بتتعرض باسمها
     اللي اتسجل وقتها. */

  /* ---------- تقرير أعياد الميلاد ---------- */
  /* filters: { from, to, grade, education('__none' = غير محدد), servantId, contact('none'|'opened'|'confirmed'), includeInactive }
     الخادم المسؤول: لا توجد علاقة دائمة مخدوم↔خادم في البيانات؛ لذلك يُؤخذ من سجل التواصل في عيد الميلاد نفسه فقط. */
  function buildReport(state, filters, today) {
    const f = filters || {}, t = today || todayLocal();
    const occ = occurrencesBetween(state.students, f.from, f.to, { today: t, includeInactive: !!f.includeInactive });
    if (!occ.ok) return { ok: false, error: occ.error, rows: [], groups: [], total: 0 };
    let rows = occ.items.map(i => {
      const s = i.student, recs = recordsFor(state.outreach, s.id, i.occurrence), withServant = recs.find(r => r.servantName || r.servantId);
      const st = contactStatus(state.outreach, s.id, i.occurrence);
      return {
        studentId: s.id, name: s.name, birthDate: i.birthDate, occurrence: i.occurrence, weekday: weekdayAr(i.occurrence), age: i.age, grade: s.grade || '', education: s.education || '',
        phone: s.whatsappNumber || s.contactNumber || '',            // رقم المخدوم المستلم فقط
        servantId: withServant ? (withServant.servantId || '') : '', servantName: withServant ? (withServant.servantName || '') : '',
        contact: st, contactLabel: CONTACT_LABELS[st], daysUntil: i.daysUntil, active: s.active !== false
      };
    });
    if (f.grade) rows = rows.filter(r => r.grade === f.grade);
    if (f.education) rows = rows.filter(r => f.education === '__none' ? !r.education : r.education === f.education);
    if (f.servantId) rows = rows.filter(r => r.servantId === f.servantId);
    if (f.contact) rows = rows.filter(r => r.contact === f.contact);
    const groups = [];
    rows.forEach(r => { let g = groups[groups.length - 1]; if (!g || g.date !== r.occurrence) { g = { date: r.occurrence, weekday: r.weekday, rows: [] }; groups.push(g); } g.rows.push(r); });
    const excluded = { noDate: 0, needsReview: 0 };
    (state.students || []).forEach(s => { if (!f.includeInactive && s.active === false) return; const k = classify(s.birthDate, t).kind; if (k === 'none') excluded.noDate++; else if (k === 'legacy' || k === 'invalid') excluded.needsReview++; });
    return { ok: true, from: occ.from, to: occ.to, rows, groups, total: rows.length, excluded, generatedAt: new Date().toISOString(), filters: f };
  }
  const csvCell = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
  const CSV_HEAD = ['الاسم', 'تاريخ الميلاد', 'تاريخ عيد الميلاد', 'اليوم', 'العمر الذي سيتم', 'المرحلة / الصف', 'الفصل / نوع التعليم', 'رقم المخدوم', 'الخادم المسؤول', 'حالة التواصل'];
  function reportCsv(rep) {
    const rows = [CSV_HEAD].concat(rep.rows.map(r => [r.name, dmy(r.birthDate), dmy(r.occurrence), r.weekday, r.age, r.grade, r.education || 'غير محدد', r.phone, r.servantName, r.contactLabel]));
    return '\ufeff' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
  }

  root.KTBirthday = {
    FEB29_RULE, FEB29_RULE_AR, MIN_YEAR, KIND, SETTING_TEMPLATES, SETTING_DEFAULT, CONTACT_LABELS, CONTACT_CHIP, BUILTIN, BUILTIN_IDS, DEFAULT_TEMPLATE_ID, CSV_HEAD, MONTHS_AR,
    isLeap, daysInMonth: dim, parseIso, toIso, dayNum, addDays, daysBetween, todayLocal, monthBounds, dmy, dayMonthAr, weekdayAr, latin,
    classify, validateInput, dmyToIso, occurrenceInYear, currentAge, nextOccurrence, usable, occurrencesBetween, summary,
    contactStatus, recordsFor, isBirthdayRec, servantInfoOf, recordedBy,
    listTemplates, getTemplate, defaultTemplateId, validateTemplate, saveTemplate, deleteTemplate, resetBuiltin, setDefaultTemplate, normalizeSettings, renderFor,
    buildReport, reportCsv
  };
})(typeof window !== 'undefined' ? window : globalThis);

