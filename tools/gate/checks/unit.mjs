/* tools/gate/checks/unit.mjs — L2: the pure logic, loaded exactly as the browser loads it. */
import { readFileSync } from 'node:fs';
import * as fs from 'node:fs';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { ROOT, read, exists, createRun, makeSandbox, load, makeFakeDB, eq, truthy, falsy, contains, near } from '../lib/harness.mjs';

const GRADES = ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'];
const past = '2020-01-03';
const future = '2999-01-01';

function baseState(over = {}) {
  return {
    version: 7,
    servants: [{ id: 'V1', name: 'خادم أول', active: true }],
    students: [
      { id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true },
      { id: 'S2', name: 'مريم', grade: 'تانية ثانوي', active: true },
    ],
    meetings: [],
    attendance: [],
    auditLog: [],
    outreach: [],
    settings: {},
    ...over,
  };
}

function meeting(over = {}) {
  return {
    id: 'W-2020-01-03', date: past, slot: past, name: 'اجتماع الخدمة', grade: '', type: 'weekly',
    status: 'upcoming', lifecycle: 'preparing', startTime: '', endTime: '', notes: '',
    segments: [{ id: 'G1', title: 'الدرس', servantId: 'V1', servantName: 'خادم أول' }],
    classAssignments: [],
    ...over,
  };
}

export async function runUnit() {
  const r = createRun('L2 unit');

  /* I505: منح PUBLIC في الإنتاج وبس كان بيعدّي المقارنة وهو أوسع منح على الجدول.
     الفحص بيشغّل سكربت الانحراف على تصديرين مصطنعين: واحد فيه PUBLIC على جدول والتاني لأ.
     لازم يقول الأول ويقولش التاني — من غير الاتنين الفحص بيعدّي وهو مش بيميّز حاجة. */
  r.check('I505', 'the drift comparison reports a PUBLIC grant that exists only in production, and stays quiet when it does not', () => {
    const dir = fs.mkdtempSync('/tmp/kt-drift-');
    const base = { functions: {}, triggers: {}, tables: ['kt_students'], rls: { kt_students: true }, policies: {}, maintain: [] };
    const withPublic = Object.assign({}, base, { grants: { kt_students: ['authenticated', 'public'] }, grants_detail: { 'kt_students:authenticated': ['SELECT'] } });
    const without = Object.assign({}, base, { grants: { kt_students: ['authenticated'] }, grants_detail: { 'kt_students:authenticated': ['SELECT'] } });
    const run = (name, data) => {
      const fx = dir + '/' + name + '.json';
      fs.writeFileSync(fx, JSON.stringify(data));
      try { return { out: execFileSync('node', ['tools/gate/check-schema-drift.mjs', fx], { cwd: ROOT, encoding: 'utf8' }), status: 0 }; }
      catch (e) { return { out: String((e && e.stdout) || '') + String((e && e.stderr) || ''), status: (e && e.status) || 1 }; }
    };
    const a = run('with-public', withPublic);
    const b = run('without-public', without);
    const line = /DRIFT grant: kt_students production grants public, the repo does not/;
    /* الخروج غير الصفري مش دليل: التصدير المصطنع بيفشل على اختلافات تانية كتير، فالفارق
       الحقيقي هو السطر نفسه — موجود في الأول، غايب في التاني. */
    const ok = line.test(a.out) && !line.test(b.out);
    return { ok, detail: JSON.stringify({ withPublic: { found: line.test(a.out), status: a.status }, withoutPublic: { found: line.test(b.out), status: b.status } }) };
  });

  /* ==================== مفيش توليد رموز ولا حفظ على فتح التطبيق (I348–I349)
     كان فيه مستمع kt:ready بيولّد رمز كارنيه لأي مخدوم رمزه مش بالشكل المتوقع، وبعدها
     بيحفظ الحالة كلها — من غير ما حد يدوس حاجة. مخدوم رمزه قديم أو مستورد كان رمزه
     بيتغيّر لوحده والكارنيه المطبوع بتاعه يبطل. التوليد بقى على فعل الطبع بس. */
  {
    const mkQR = () => {
      const rec = { saves: 0, registered: [] };
      /* مستمعي الأحداث لازم يشتغلوا فعلًا: الـsandbox الافتراضي بيبلعهم، وساعتها فحص
         «مفيش حفظ على kt:ready» بيعدّي حتى لو المستمع رجع. السجل ده بيخلي الفحص يقدر يفشل. */
      const listeners = {};
      const sb = makeSandbox({
        isSecureContext: true,
        toast: () => {},
        trySave: () => { rec.saves++; return Promise.resolve(true); },
        KTData: { state: { students: [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true }] } },
        addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); },
        dispatchEvent: e => { (listeners[e.type] || []).forEach(fn => { try { fn(e); } catch (_) { } }); return true; },
      });
      sb.KTDB = { registerTokens: async items => { rec.registered.push(items); } };
      load(sb, 'qr-attendance.js');
      return { sb, rec };
    };

    const i348 = await (async () => {
      const { sb, rec } = mkQR();
      const st = sb.KTData.state.students[0];
      const before = st.examToken;
      try { sb.dispatchEvent(new sb.CustomEvent('kt:ready')); } catch (_) { }
      await new Promise(res => setTimeout(res, 1700));
      return {
        ok: rec.saves === 0 && st.examToken === before && rec.registered.length === 0,
        detail: JSON.stringify({ saves: rec.saves, tokenBefore: before || null, tokenAfter: st.examToken || null, registered: rec.registered.length }),
      };
    })();
    r.check('I348', 'opening the app mints nothing and saves nothing: kt:ready with a member whose card token is missing leaves the store untouched', () => i348);

    const i349 = await (async () => {
      const { sb, rec } = mkQR();
      const st = sb.KTData.state.students[0];
      const minted = await sb.KTQR.ensureTokens([st], { quiet: true });
      const token = st.examToken;
      const again = await sb.KTQR.ensureTokens([st], { quiet: true });
      return {
        ok: minted === true && /^[A-Za-z0-9_\-]{16,80}$/.test(String(token || '')) && rec.saves === 1 && again === true && rec.saves === 1,
        detail: JSON.stringify({ minted, tokenLen: String(token || '').length, saves: rec.saves, again }),
      };
    })();
    r.check('I349', 'the print action still mints and saves once for the members it prints, and a second call for a member who already has a token writes nothing', () => i349);
  }

  /* ============================== تصنيف أخطاء السيرفر: الفئات اللي وقفت الشغل (I352–I353)
     42P10 («مفيش قيد فريد مطابق») رجع من السيرفر من غير كود HTTP، فالتصنيف وقف عند
     «مفيش حالة = نت» واعتبره مؤقت، ففضل يعيد الدفعة كلها والـ42 تعديل وراها واقفين.
     الفحص بيثبت إن فئة الكود بتحكم، وإن الفئات المؤقتة الحقيقية فضلت مؤقتة. */
  {
    const mkDS = async () => {
      const f = makeFakeDB({});
      const s2 = makeSandbox({ KTDB: f.DB });
      load(s2, 'data-service.js');
      await s2.KTData.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      s2.KTData.setAccountScope('u-1');
      return { f, s2, D2: s2.KTData, K: 'kt-pending-writes-v1:u-1' };
    };
    const pgErr = (pg, msg, extra) => Object.assign({ code: 'server', message: 'السيرفر رفض العملية. [' + (msg || pg) + ']', cause: Object.assign({ code: pg, message: msg || pg }, extra || {}) });
    const stu = id => ({ n: 'students', k: 'put', id, rec: { id, name: 'مخدوم ' + id, grade: 'أولى ثانوي', active: true } });

    const i352 = await (async () => {
      const { D2 } = await mkDS();
      const C = e => D2.classifySaveError(e);
      const cases = {
        '42P10': 'permanent', '42703': 'permanent', '42P01': 'permanent', '42883': 'permanent',
        '22P02': 'permanent', '23502': 'permanent', '23514': 'permanent', '23505': 'permanent',
        'PGRST204': 'permanent', 'P0001': 'permanent', '42501': 'permanent',
        '40001': 'transient', '40P01': 'transient', '53P01': 'transient', '57014': 'transient', '58P01': 'transient', 'XX000': 'transient',
      };
      const got = {}; const wrong = [];
      Object.keys(cases).forEach(pg => { got[pg] = C(pgErr(pg)); if (got[pg] !== cases[pg]) wrong.push(pg + '=' + got[pg]); });
      /* الحالة اللي ضربت فعلًا: 42P10 من غير أي كود HTTP، والرسالة نفسها مش عربية */
      const noStatus = C({ code: 'server', message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification', cause: { code: '42P10', message: 'there is no unique or exclusion constraint matching the ON CONFLICT specification' } });
      /* والانقطاع الحقيقي لازم يفضل مؤقت حتى لو مفيش كود خالص */
      const net = C({ code: 'server', message: 'Failed to fetch', cause: { status: 0, message: 'Failed to fetch' } });
      const reason42 = D2.serverReason(pgErr('42P10'));
      return {
        ok: wrong.length === 0 && noStatus === 'permanent' && net === 'transient' && /42P10/.test(reason42) && !/السيرفر رفض التعديل ده\.$/.test(reason42),
        detail: JSON.stringify({ wrong, noStatus, net, reason42 }),
      };
    })();
    r.check('I352', 'the failure classifier reads the SQLSTATE class: 22, 23 and 42 are permanent even with no HTTP status, 40 and the outage classes stay transient, and a 42 says what it is', () => i352);

    const i353 = await (async () => {
      const { f, s2, D2, K } = await mkDS();
      s2.localStorage.setItem(K, JSON.stringify({ at: '2026-01-01T00:00:00Z', ops: [stu('S-A'), stu('S-42'), stu('S-B')] }));
      f.state.rejectWhen = ops => ops.some(o => o.id === 'S-42');
      f.state.rejectError = pgErr('42P10', 'there is no unique or exclusion constraint matching the ON CONFLICT specification');
      const r = await D2.flushPending();
      f.state.rejectWhen = null;
      const q = JSON.parse(s2.localStorage.getItem(K) || '{"ops":[]}').ops.map(o => o.id);
      const rej = D2.rejectedInfo();
      const landed = f.state.applied.map(o => o.id);
      return {
        ok: q.length === 0 && rej.length === 1 && String(rej[0].recId) === 'S-42'
          && landed.indexOf('S-A') !== -1 && landed.indexOf('S-B') !== -1 && landed.indexOf('S-42') === -1,
        detail: JSON.stringify({ queue: q, rejected: rej.map(x => x.recId), landed, kind: r && r.kind }),
      };
    })();
    r.check('I353', 'one operation the server refuses with 42P10 is isolated and the rest of the batch still lands, instead of the whole queue parking', () => i353);
  }

  /* ============================== العملية المشتقة: مين بيحسبها (I523)
     الفحص اللي في المتصفح بيقيس الدالة اللي بتقرر (onlyLifecycleChanged)، لكن الخطوة اللي
     بتحط العلامة على العملية نفسها (computeDiff بتحط المعرّف في diff.derived) مكانت
     متغطّاة: شيل السطر ده وكل حاجة تفضل خضرا. الوحدة هي المكان الوحيد اللي يقدر يزرع
     اللقطة اللي computeDiff بيقارن بيها، لأن اللقطة بتتقدم بحفظة ناجحة للسيرفر بس. */
  {
    const i523 = await (async () => {
      const f = makeFakeDB({});
      const sb = makeSandbox({ KTDB: f.DB });
      load(sb, 'data-service.js');
      await sb.KTData.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      const D = sb.KTData;
      D.state.meetings.push({ id: 'M-U1', name: 'اجتماع', date: past, status: 'held', lifecycle: 'preparing', grade: '' });
      const seed = await D.commitQueued();
      /* (١) تعديل lifecycle بس: العملية لازم تتحمل derived، والعداد ما يعدّهاش */
      f.state.failWrites = true;
      const m1 = D.state.meetings.find(x => x.id === 'M-U1');
      m1.lifecycle = 'in_progress';
      m1.attendanceCompletedAt = '2027-01-02T10:00:00Z';
      await D.commitQueued();
      const q1 = D.__pendingOps().filter(o => o.s === 'meetings' && String(o.id) === 'M-U1');
      const i1 = D.pendingInfo();
      /* (٢) تفريغ الطابور، وبعدين تعديل الاسم: مش derived، والعداد بيعدّه */
      f.state.failWrites = false;
      await D.flushPending();
      f.state.failWrites = true;
      const m2 = D.state.meetings.find(x => x.id === 'M-U1');
      m2.name = 'اجتماع الخميس';
      await D.commitQueued();
      const q2 = D.__pendingOps().filter(o => o.s === 'meetings' && String(o.id) === 'M-U1');
      const i2 = D.pendingInfo();
      f.state.failWrites = false;
      return {
        seedOk: !!(seed && seed.ok !== false),
        lifecycle: { ops: q1.length, derived: q1.filter(o => o.derived).length, count: i1.count, records: i1.records },
        name: { ops: q2.length, derived: q2.filter(o => o.derived).length, count: i2.count, records: i2.records },
      };
    })();
    r.check('I523', 'the diff marks a lifecycle-only meeting change as derived, so it is not counted as pending work, and a name change is not marked', () =>
      ({
        ok: i523.seedOk && i523.lifecycle.derived === 1 && i523.lifecycle.records === 0 && i523.lifecycle.count === 1
          && i523.name.derived === 0 && i523.name.records === 1 && i523.name.count === 1,
        detail: JSON.stringify(i523),
      }));
  }

  /* ==================== فتح التطبيق ما يعيدش كتابة المخدومين (I358–I359)
     Postgres بيرجّع مفاتيح jsonb بترتيبه هو (بالطول ثم أبجديًا)، وnormAdditional بيبني
     العنصر بترتيب ثابت تاني. المقارنة بالنص كانت بتحسب إعادة الترتيب تغييرًا، فكل فتح
     بحساب أمين يعيد حفظ كل مخدوم عنده additionalPhones ويرفع rev، وجهاز ماسك baseRev
     أقدم يقابل تعارض وهمي. الفحص بيفتح مرتين على نفس القاعدة الوهمية وبيعدّ عمليات
     المخدومين المرسلة فعلًا، وبعدها تعديل حقيقي واحد لازم يطلع لوحده من غير ما
     الأصنام تركب معاه. */
  {
    const pgPhone = () => ({ id: 'P1', notes: '', number: '01098765432', ownerType: 'الأب', relationship: 'والد المخدوم' });
    const seedStudent = () => ({
      id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true, contactSchema: 1,
      phone: '01012345678', whatsappNumber: '01012345678', contactNumber: '01012345678',
      sameWhatsappContact: true, additionalPhones: [pgPhone()],
    });
    const studentPuts = f => f.state.sentBatches.flat().filter(o => o.s === 'students' && o.o === 'put').map(o => o.id);

    const i358 = await (async () => {
      const f = makeFakeDB({
        students: [seedStudent(), { id: 'S2', name: 'مريم', grade: 'تانية ثانوي', active: true, contactSchema: 1, phone: '', whatsappNumber: '', contactNumber: '', sameWhatsappContact: false, additionalPhones: [] }],
        metadata: [{ key: 'migration', value: { status: 'complete' } }],
      });
      const open = async () => {
        const sb = makeSandbox({ KTDB: f.DB });
        load(sb, 'contacts.js'); load(sb, 'data-service.js');
        await sb.KTData.init({ normalize: d => d, afterLoad: d => sb.KTContacts.migrateStudents(d), dataVersion: 7 });
        return sb;
      };
      const rowRev = 261; /* نسخة الصف اللي جهاز تاني ماسكها قبل الفتحتين */
      await open();
      const sent1 = studentPuts(f).length;
      /* السيرفر بيخزن jsonb ويرجّعه بترتيب مفاتيحه هو مهما كان ترتيب اللي اتبعت،
         فالفتحة التانية بتستلم العنصر بترتيب Postgres من جديد — بنحاكي ده هنا،
         وإلا القاعدة الوهمية هتحتفظ بترتيب العميل والعيب يبان مرة واحدة بس. */
      const s1Row = f.tables.students.find(s => s.id === 'S1');
      s1Row.additionalPhones = [pgPhone()];
      const sb2 = await open();
      const sent2 = studentPuts(f).length - sent1;
      const serverRev = rowRev + studentPuts(f).filter(id => id === 'S1').length;
      /* تعديل حقيقي بعد الفتح: لازم يطلع لوحده، مش معاه إعادة كتابة S1 الوهمية */
      sb2.KTData.state.students.find(s => s.id === 'S2').name = 'مريم سامح';
      await sb2.KTData.commit();
      const afterEdit = studentPuts(f).slice(sent1 + sent2);
      return {
        ok: sent1 === 0 && sent2 === 0 && serverRev === rowRev && afterEdit.length === 1 && afterEdit[0] === 'S2',
        detail: JSON.stringify({ sent1, sent2, serverRev, rowRev, afterEdit }),
      };
    })();
    r.check('I358', 'opening the app twice as admin sends no student operation for a member whose additionalPhones came back in Postgres key order, the row rev does not move, and a later real edit travels alone', () => i358);

    const i359 = await (async () => {
      const sb = makeSandbox({});
      load(sb, 'contacts.js');
      const C = sb.KTContacts;
      /* الترحيل الحقيقي الأول: سجل قديم ناقصه الحقول الجديدة */
      const legacy = { id: 'S9', name: 'كيرلس', phone: '01012345678', phoneOwner: 'الأب' };
      const legacyChanged = C.migrateStudent(legacy);
      /* تطبيع حقيقي على مخطط حالي: مسافات وصاحب رقم غير معروف وعنصر ناقص معرّف */
      const messy = {
        id: 'S10', contactSchema: 1, phone: '', whatsappNumber: ' 01012345678 ', contactNumber: '01012345678',
        sameWhatsappContact: true, additionalPhones: [{ number: ' 01098765432 ', ownerType: 'جار', relationship: 'جار', notes: '' }],
      };
      const messyChanged = C.migrateStudent(messy);
      /* ومخطط حالي سليم بترتيب مفاتيح Postgres: مش تغيير */
      const clean = seedStudent();
      const cleanChanged = C.migrateStudent(clean);
      return {
        ok: legacyChanged === true && legacy.contactSchema === 1 && legacy.additionalPhones.length === 1
          && legacy.additionalPhones[0].ownerType === 'الأب' && legacy.whatsappNumber === ''
          && messyChanged === true && messy.whatsappNumber === '01012345678'
          && messy.additionalPhones[0].number === '01098765432' && !!messy.additionalPhones[0].id
          && cleanChanged === false,
        detail: JSON.stringify({ legacyChanged, legacyPhones: legacy.additionalPhones, messyChanged, messyPhone: messy.additionalPhones[0], cleanChanged }),
      };
    })();
    r.check('I359', 'the real first migration and real normalisation still report a change, while an already-migrated record in Postgres key order reports none', () => i359);
  }

  /* ==================================================== contests and points (I343–I347)
     النقط كانت المسار الوحيد في قايمة صاحب المشروع اللي مفيش له فحص مخصص: المسابقة
     بتتحسب من الحضور + بونص الالتزام + درجات الاختبارات، وبتتخزن جوه settings.contests،
     والسيرفر هو اللي بيمنع الخادم من تعديلها. الفحص بيثبت الحساب، والترتيب، والثبات
     بعد إعادة التحميل وعلى جهاز تاني، ورفض الخادم لتعديل الخادم. */
  {
    const mkContestSB = () => { const sb = makeSandbox(); load(sb, 'meeting-service.js'); load(sb, 'contest-service.js'); return sb; };
    const csb = mkContestSB();
    const KTC = csb.KTContest;
    const EX = { id: 'EX1', name: 'اختبار', max: 20, points: 30 };
    const contestOf = (over = {}) => ({
      id: 'C1', type: 'individual', name: 'مسابقة الفحص', from: '2020-01-01', to: '2020-12-31',
      rules: { present: 10, excused: 3, streakN: 4, streakBonus: 5 },
      prizes: ['', '', ''], exams: [EX], scores: { EX1: { S1: 20, S2: 10 } }, teams: [], ...over,
    });
    const fourMeetings = ['2020-01-03', '2020-01-04', '2020-01-05', '2020-01-06'].map((d, i) =>
      meeting({ id: 'W' + (i + 1), date: d, slot: d }));
    const att = [
      { id: 'A1', meetingId: 'W1', studentId: 'S1', status: 'present' },
      { id: 'A2', meetingId: 'W2', studentId: 'S1', status: 'present' },
      { id: 'A3', meetingId: 'W3', studentId: 'S1', status: 'present' },
      { id: 'A4', meetingId: 'W4', studentId: 'S1', status: 'present' },
      { id: 'A5', meetingId: 'W1', studentId: 'S2', status: 'present' },
      { id: 'A6', meetingId: 'W2', studentId: 'S2', status: 'present' },
      { id: 'A7', meetingId: 'W3', studentId: 'S2', status: 'present' },
      { id: 'A8', meetingId: 'W4', studentId: 'S2', status: 'absent' },
    ];
    const scored = baseState({ meetings: fourMeetings, attendance: att });
    const byId = rows => Object.fromEntries(rows.map(x => [x.student.id, x]));

    r.check('I343', 'an exam score is worth score ÷ max × points, a score above max is capped at the full points, and an empty score is worth nothing', () => {
      const a = KTC.examPoints(EX, 10), b = KTC.examPoints(EX, 20), c = KTC.examPoints(EX, 25), d = KTC.examPoints(EX, ''), e = KTC.examPoints(EX, 0);
      return {
        ok: a === 15 && b === 30 && c === 30 && d === 0 && e === 0,
        detail: JSON.stringify({ half: a, full: b, over_max: c, empty: d, zero: e }),
      };
    });

    r.check('I344', 'points add up from attendance, the streak bonus and the exam, and a member outside the contest range gains nothing', () => {
      const out = KTC.compute(contestOf(), scored), rows = byId(out.rows);
      const s1 = rows.S1, s2 = rows.S2;
      const outside = KTC.compute(contestOf({ from: '2021-01-01', to: '2021-12-31' }), scored);
      const okRow = r2 => r2 && r2.att === r2.att && r2.total === r2.att + r2.bonus + r2.exam;
      return {
        ok: s1.att === 40 && s1.bonus === 5 && s1.exam === 30 && s1.total === 75
          && s2.att === 30 && s2.bonus === 0 && s2.exam === 15 && s2.total === 45
          && out.maxPoints === 75 && out.meetings === 4
          && outside.meetings === 0 && outside.rows.every(x => x.att === 0 && x.bonus === 0 && x.total === x.exam)
          && okRow(s1) && okRow(s2),
        detail: JSON.stringify({ s1: { att: s1.att, bonus: s1.bonus, exam: s1.exam, total: s1.total }, s2: { att: s2.att, bonus: s2.bonus, exam: s2.exam, total: s2.total }, max: out.maxPoints, meetings: out.meetings, outsideMeetings: outside.meetings, outsideTotals: outside.rows.map(x => x.total) }),
      };
    });

    r.check('I345', 'a tie shares one rank and the next rank does not jump (1,1,2), and a higher total ranks above a lower one', () => {
      const three = baseState({ students: [
        { id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true },
        { id: 'S2', name: 'مريم', grade: 'تانية ثانوي', active: true },
        { id: 'S3', name: 'كيرلس', grade: 'تالتة ثانوي', active: true },
      ] });
      const c = contestOf({ from: '2021-01-01', to: '2021-12-31', scores: { EX1: { S1: 20, S2: 20, S3: 10 } } });
      const rows = byId(KTC.compute(c, three).rows);
      return {
        ok: rows.S1.total === 30 && rows.S2.total === 30 && rows.S3.total === 15
          && rows.S1.rank === 1 && rows.S2.rank === 1 && rows.S3.rank === 2,
        detail: JSON.stringify({ S1: [rows.S1.total, rows.S1.rank], S2: [rows.S2.total, rows.S2.rank], S3: [rows.S3.total, rows.S3.rank] }),
      };
    });

    r.check('I347', 'the server refuses a servant a score change: scores live only in settings.contests, and the servant settings gate has no contests key', () => {
      const files = fs.readdirSync(ROOT + '/supabase/migrations').filter(f => f.endsWith('.sql')).sort();
      const defs = files.filter(f => read('supabase/migrations/' + f).includes('function public.kt__servant_check'));
      const last = defs[defs.length - 1];
      const sql = last ? read('supabase/migrations/' + last) : '';
      const m = sql.match(/settings_write text\[\] := array\[([\s\S]*?)\];/);
      const allow = m ? m[1] : '';
      const scoresInSettings = read('contest-service.js').includes('s.contests');
      const writesThroughSettings = read('contest-ui.js').includes('c.scores[ex.id] = out');
      return {
        ok: !!last && !!allow && !allow.includes("'contests'") && allow.includes("'followupTemplate'")
          && sql.includes('الإعداد ده لأمين الخدمة بس') && scoresInSettings && writesThroughSettings,
        detail: JSON.stringify({ definition: last || null, allowListHasContests: allow.includes("'contests'"), allowListLength: (allow.match(/'/g) || []).length / 2, refusal: sql.includes('الإعداد ده لأمين الخدمة بس'), scoresInSettings, writesThroughSettings }),
      };
    });
  }

  /* ============================================================ the home "محتاجين افتقاد" card */
  {
    /* البطاقة كانت بتقول «بسم الصليب، الكل منتظم» وعددها صفر ولسه مفيش سجل حضور واحد.
       الصفر هنا معناه «مفيش بيانات»، مش «مفيش حد محتاج». الفحص بيثبت الحالتين. */
    const mk = st => {
      const sb = makeSandbox({ KTData: { state: st }, KTText: { name: s => (s && s.name) || '' } });
      load(sb, 'meeting-service.js');
      load(sb, 'weekly-dashboard.js');
      return sb;
    };
    const empty = baseState();
    const recorded = baseState({
      meetings: [meeting({ id: 'W1', date: '2020-01-03', lifecycle: 'completed' })],
      attendance: [
        { id: 'A1', meetingId: 'W1', studentId: 'S1', status: 'present' },
        { id: 'A2', meetingId: 'W1', studentId: 'S2', status: 'present' },
      ],
    });
    r.check('I244', 'the home needs-visitation card claims «الكل منتظم» only when attendance rows exist, and says «لسه مفيش سجلات حضور» when there are none', () => {
      const sbE = mk(empty), dE = sbE.KTWeekly.compute(empty), hE = sbE.KTWeekly.html(dE);
      const sbR = mk(recorded), dR = sbR.KTWeekly.compute(recorded), hR = sbR.KTWeekly.html(dR);
      const dash = h => (/<div class="wk-t wk-need"><span>[^<]*<\/span><b>([^<]*)<\/b>/.exec(h) || [, ''])[1];
      const okEmpty = dE.hasAttendance === false && hE.includes('لسه مفيش سجلات حضور') && !hE.includes('الكل منتظم') && dash(hE) === '—';
      const okReal = dR.hasAttendance === true && hR.includes('الكل منتظم') && !hR.includes('لسه مفيش سجلات حضور') && dash(hR) === '0';
      return { ok: okEmpty && okReal, detail: JSON.stringify({ emptyNumber: dash(hE), emptyClaim: hE.includes('الكل منتظم'), recordedNumber: dash(hR), recordedClaim: hR.includes('الكل منتظم'), hasAttendance: [dE.hasAttendance, dR.hasAttendance] }) };
    });
  }

  /* ============================================================ cancel a Friday service */
  {
    const start = '2026-12-25', end = '2027-02-12';
    const wk = day => ({ id: 'W-' + day, date: day, slot: day, name: 'اجتماع الخدمة', grade: '', type: 'weekly', status: 'upcoming', lifecycle: 'preparing', startTime: '', endTime: '', notes: '', segments: [], classAssignments: [] });
    const mkState = (meetings, attendance) => baseState({ meetings, attendance: attendance || [], settings: { weeklyStart: start } });
    const sb = makeSandbox({ KTData: { state: mkState([wk('2026-12-25'), wk('2027-01-01')]) } });
    load(sb, 'meeting-service.js');
    const M = sb.KTMeeting;
    const d = () => sb.KTData.state;

    r.check('I238', 'cancelling a Friday keeps the row with who and when, and that Friday is never generated again', () => {
      const m = d().meetings.find(x => x.date === '2026-12-25');
      const res = M.cancelMeeting(m, d(), { by: 'ا.ابانوب اسحق', at: '2026-12-22T08:00:00.000Z', reason: 'الخدمة مش هتقام' });
      const missing = M.weeklyMissingDays(d(), start, end);
      const stillThere = d().meetings.some(x => x.date === '2026-12-25' && x.status === 'cancelled' && x.cancelledBy === 'ا.ابانوب اسحق');
      const wouldCreate = M.weeklyMissingDays(mkState([wk('2027-01-01')]), start, end);
      return {
        ok: res.ok === true && stillThere && missing.indexOf('2026-12-25') < 0 && wouldCreate.indexOf('2026-12-25') >= 0,
        detail: JSON.stringify({ ok: res.ok, status: m.status, missing, wouldCreate }),
      };
    });

    r.check('I239', 'a Friday with recorded attendance cannot be cancelled, un-cancelling puts it back, and both are written to the audit log', () => {
      const m2 = d().meetings.find(x => x.date === '2027-01-01');
      const withAtt = M.cancelGate(m2, { meetings: d().meetings, attendance: [{ id: 'A1', meetingId: m2.id, studentId: 'S1', status: 'present' }] });
      const noAtt = M.cancelGate(m2, { meetings: d().meetings, attendance: [{ id: 'A2', meetingId: 'W-2026-12-25', studentId: 'S1', status: 'present' }] });
      const cancelled = M.cancelMeeting(m2, d(), { by: 'ا.ابانوب اسحق' });
      const back = M.uncancelMeeting(m2, d(), { today: '2026-12-22', by: 'ا.ابانوب اسحق' });
      const logged = (d().auditLog || []).filter(e => e.meetingId === m2.id).map(e => e.eventType);
      return {
        ok: withAtt.ok === false && noAtt.ok === true && cancelled.ok === true && back.ok === true && m2.status === 'upcoming' && !!m2.cancelledAt && m2.restoredBy === 'ا.ابانوب اسحق' && logged.indexOf('cancelled') >= 0 && logged.indexOf('restored') >= 0,
        detail: JSON.stringify({ withAtt: withAtt.ok, noAtt: noAtt.ok, after: m2.status, logged }),
      };
    });
  }

  /* ============================================================ I50 drift checker (FIX-006) */
  {
    const drift = await import('../check-schema-drift.mjs');
    const def = lit => "CREATE OR REPLACE FUNCTION public.f() RETURNS text LANGUAGE sql AS $function$ select '" + lit + "' $function$";
    r.check('I50', "drift norm catches a literal case change ('admin' -> 'Admin')", () =>
      truthy(drift.norm(def('admin')) !== drift.norm(def('Admin')), 'literal case preserved'));
    r.check('I50', 'drift norm ignores keyword case and whitespace noise', () =>
      truthy(drift.norm(def('admin')) === drift.norm(def('admin').replace('CREATE OR REPLACE', 'create  or\n replace').replace('RETURNS', 'returns')),
        'code normalised, literal untouched'));
    r.check('I50', 'drift identity keys keep overloads and multi-word types apart', () => {
      const a = drift.identityKey('f', 'x timestamp with time zone, y double precision');
      const b = drift.identityKey('f', 'x text, y double precision');
      const c = drift.normaliseKey('f(x timestamp with time zone, y double precision)');
      return truthy(a !== b && a === c && a.includes('timestamp with time zone'),
        a + ' vs ' + b);
    });
  }

  /* ============================================================ meeting-service */
  {
    const state = baseState();
    const sb = makeSandbox({ KTData: { state } });
    load(sb, 'meeting-service.js');
    const M = sb.KTMeeting;

    r.check('I19', 'attendance gate opens after the meeting starts', () => {
      const g = M.attendanceGate(meeting());
      return truthy(g.editable, 'gate: ' + JSON.stringify(g));
    });

    r.check('I19', 'attendance gate refuses before the start time', () => {
      const g = M.attendanceGate(meeting({ date: future, startTime: '10:00' }));
      return { ok: !g.editable && !!g.notStarted, detail: JSON.stringify(g) };
    });

    r.check('I19', 'attendance gate refuses a finalized meeting', () => {
      const g = M.attendanceGate(meeting({ lifecycle: 'completed' }));
      return { ok: !g.editable && !!g.locked, detail: JSON.stringify(g) };
    });

    r.check('I19', 'attendance gate refuses a cancelled meeting', () => {
      const g = M.attendanceGate(meeting({ status: 'cancelled' }));
      return falsy(g.editable, JSON.stringify(g));
    });

    r.check('I18', 'expected students include only the meeting grade', () => {
      const m = meeting({ grade: 'أولى ثانوي' });
      const exp = M.expectedStudents(m, state).map(s => s.id);
      return eq(exp.join(','), 'S1', 'expected');
    });

    r.check('I18', 'unrecorded students are counted, not treated as absent', () => {
      const a = M.attendanceStats(meeting({ grade: 'أولى ثانوي' }), state);
      return { ok: a.expected === 1 && a.unrecorded === 1 && a.absent === 0 && !a.complete, detail: JSON.stringify(a) };
    });

    r.check('I19', 'finalize is blocked while anyone is unrecorded', () => {
      const chk = M.finalizeChecks(meeting({ grade: 'أولى ثانوي' }), state);
      return { ok: !chk.ok && chk.errors.some(e => e.includes('غير مكتمل')), detail: chk.errors.join(' | ') };
    });

    r.check('I19', 'finalize is blocked before the meeting starts', () => {
      const chk = M.finalizeChecks(meeting({ date: future, startTime: '10:00' }), state);
      return { ok: !chk.ok && chk.errors.some(e => e.includes('قبل موعد بدايته')), detail: chk.errors.join(' | ') };
    });

    /* a complete, approved meeting can be finalized and then locks */
    const st2 = baseState({ attendance: [{ id: 'A1', meetingId: 'W-2020-01-03', studentId: 'S1', status: 'present' }] });
    const roleState = { admin: true };
    const sb2 = makeSandbox({ KTData: { state: st2 }, KTRole: { isAdmin: () => roleState.admin, get: () => ({ role: roleState.admin ? 'admin' : 'servant', name: roleState.admin ? 'أمين الخدمة' : 'خادم' }) } });
    load(sb2, 'meeting-service.js');
    const M2 = sb2.KTMeeting;
    const m2 = meeting({ grade: 'أولى ثانوي' });
    st2.meetings.push(m2);

    r.check('I19', 'lifecycle moves to in_progress once attendance exists', () => {
      M2.syncLifecycle(m2, st2);
      return eq(m2.lifecycle, 'in_progress', 'lifecycle');
    });

    r.check('I19', 'distribution approval requires a complete distribution', () => {
      const bad = M2.approveDistribution(meeting({ segments: [{ id: 'G1', title: '', servantId: '' }] }), st2, 'tester');
      return { ok: !bad.ok && bad.errors.length > 0, detail: bad.errors.join(' | ') };
    });

    r.check('I19', 'distribution approval succeeds and is audited', () => {
      const ok = M2.approveDistribution(m2, st2, 'tester');
      return { ok: ok.ok && !!m2.distributionApprovedAt && st2.auditLog.some(e => e.eventType === 'distribution_approved'), detail: JSON.stringify(ok) };
    });

    r.check('I19', 'a distribution edit after approval drops the approval', () => {
      const before = M2.distHash(m2);
      m2.segments.push({ id: 'G2', title: 'الترانيم', servantId: 'V1' });
      const res = M2.afterDistributionEdit(m2, st2, before);
      return { ok: res.unapproved && !m2.distributionApprovedAt, detail: JSON.stringify(res) };
    });

    r.check('I19', 'finalize succeeds when the record is complete', () => {
      M2.approveDistribution(m2, st2, 'tester');
      const fin = M2.finalize(m2, st2, 'tester');
      return { ok: fin.ok && m2.lifecycle === 'completed' && M2.isLocked(m2), detail: JSON.stringify(fin.errors || fin) };
    });

    r.check('I19', 'finalize freezes the expected list', () => {
      st2.students.push({ id: 'S9', name: 'جديد', grade: 'أولى ثانوي', active: true });
      const exp = M2.expectedStudents(m2, st2).map(s => s.id);
      return { ok: !exp.includes('S9'), detail: exp.join(',') };
    });

    r.check('I19', 'finalize writes a finalized audit entry', () => {
      return truthy(st2.auditLog.some(e => e.eventType === 'finalized'), 'no finalized entry');
    });

    r.check('I19', 'a servant cannot reopen a closed meeting', () => {
      roleState.admin = false;
      const res = M2.reopen(m2, st2, { reason: 'خطأ في التسجيل' });
      roleState.admin = true;
      return { ok: !res.ok && res.errors.some(e => e.includes('أمين الخدمة')), detail: JSON.stringify(res) };
    });

    r.check('I19', 'reopen is refused with a reason that is too short', () => {
      const res = M2.reopen(m2, st2, { reason: 'خ' });
      return falsy(res.ok, JSON.stringify(res));
    });

    r.check('I19', 'reopen needs no PIN, reopens, and leaves the audit row to the server', () => {
      const before = st2.auditLog.length;
      const res = M2.reopen(m2, st2, { reason: 'خطأ في التسجيل' });
      const clientRow = st2.auditLog.slice(before).find(e => e.eventType === 'reopened');
      return { ok: res.ok && m2.lifecycle === 'in_progress' && m2.reopenActive === true && !clientRow && m2.reopenedBy === 'أمين الخدمة' && m2.reopeningReason === 'خطأ في التسجيل', detail: JSON.stringify({ res, clientRow: !!clientRow, by: m2.reopenedBy }) };
    });

    r.check('I19', 'a meeting with an audit trail cannot be deleted', () => {
      const g = M2.deleteGate(m2, st2);
      return falsy(g.ok, JSON.stringify(g));
    });

    /* regularity */
    const st3 = baseState({
      meetings: [
        meeting({ id: 'W1', date: '2020-01-03', lifecycle: 'completed' }),
        meeting({ id: 'W2', date: '2020-01-10', lifecycle: 'completed' }),
      ],
      attendance: [
        { id: 'A1', meetingId: 'W1', studentId: 'S1', status: 'present' },
        { id: 'A2', meetingId: 'W2', studentId: 'S1', status: 'absent' },
      ],
    });
    const sb3 = makeSandbox({ KTData: { state: st3 } });
    load(sb3, 'meeting-service.js');
    r.check('I18', 'regularity counts only completed meetings and ignores unrecorded', () => {
      const reg = sb3.KTMeeting.regularity(st3, { mode: 'last', n: 8, studentId: 'S1' });
      const row = reg.rows[0];
      return { ok: row && row.present === 1 && row.absent === 1 && row.pct === 50, detail: JSON.stringify(row && { p: row.present, a: row.absent, pct: row.pct }) };
    });
  }

  /* ============================================================ data-service */
  {
    const seed = {
      students: [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true }],
      meetings: [], attendance: [], servants: [], auditLog: [], outreach: [], settings: [],
      metadata: [{ key: 'migration', value: { status: 'complete' } }],
    };
    const fake = makeFakeDB(seed);
    const sb = makeSandbox({ KTDB: fake.DB });
    load(sb, 'data-service.js');
    const D = sb.KTData;

  /* ============================================================ drafts (3.6) */
  {
    let scope = 'u-A';
    const handlers = {};
    const sb = makeSandbox({ KTData: { accountScopeId: () => scope }, addEventListener: (t, f) => { (handlers[t] = handlers[t] || []).push(f); } });
    load(sb, 'drafts.js');
    const DR = sb.KTDrafts;
    const plain = v => JSON.parse(JSON.stringify(v));

    r.check('I200', 'a draft is per account: one account never reads another\'s', () => {
      DR.setNow('distribution', 'W1', { segments: [{ id: 'G1', title: 'الدرس' }], notes: 'ملاحظة' });
      const mine = DR.value('distribution', 'W1');
      scope = 'u-B';
      const theirs = DR.value('distribution', 'W1');
      scope = 'u-A';
      const back = DR.value('distribution', 'W1');
      return { ok: !!mine && mine.notes === 'ملاحظة' && theirs === null && !!back, detail: JSON.stringify({ mine: !!mine, theirs, back: !!back }) };
    });

    r.check('I201', 'a draft survives and is only cleared by a save or by the user', () => {
      /* مفيش دالة في الخدمة بتمسح مسودة من غير طلب: الخروج مش بيمسح حاجة */
      const before = DR.list().length;
      DR.clear('distribution', 'W1');
      const after = DR.list().length;
      DR.setNow('distribution', 'W2', { segments: [] });
      const two = DR.list().length;
      DR.clearAll();
      const none = DR.list().length;
      return { ok: before === 1 && after === 0 && two === 1 && none === 0, detail: JSON.stringify({ before, after, two, none }) };
    });

    r.check('I202', 'the list carries the age and the kind, newest first', () => {
      DR.setNow('exam', 'E1', { title: 'امتحان' });
      const t0 = Date.parse(DR.get('exam', 'E1').at);
      DR.setNow('distribution', 'W3', { segments: [] });
      const l = DR.list();
      const sorted = l.every((x, i) => i === 0 || String(l[i - 1].at) >= String(x.at));
      return { ok: l.length === 2 && l.every(x => !!x.at) && sorted && l.map(x => x.kind).sort().join(',') === 'distribution,exam' && isFinite(t0), detail: JSON.stringify({ n: l.length, sorted, kinds: l.map(x => x.kind) }) };
    });

    r.check('I203', 'the old exam draft key moves into the drafts store, not beside it', () => {
      sb.localStorage.setItem('kt_exam_draft_new', JSON.stringify({ id: 'new', title: 'قديم', questions: [] }));
      const v = DR.examValue('new');
      const stored = DR.value('exam', 'new');
      const legacyLeft = sb.localStorage.getItem('kt_exam_draft_new');
      return { ok: !!v && v.title === 'قديم' && !!stored && stored.title === 'قديم' && legacyLeft === null, detail: JSON.stringify({ v: !!v, stored: !!stored, legacyLeft }) };
    });

    r.check('I204', 'a draft write is debounced and flushed, and a huge value is refused', () => {
      DR.set('distribution', 'W9', { segments: [{ id: 'G9' }] });
      const beforeFlush = DR.value('distribution', 'W9');
      DR.flush();
      const afterFlush = DR.value('distribution', 'W9');
      const huge = DR.setNow('distribution', 'W10', { blob: 'x'.repeat(250000) });
      const hugeStored = DR.value('distribution', 'W10');
      DR.clearAll();
      return { ok: beforeFlush === null && !!afterFlush && huge === false && hugeStored === null, detail: JSON.stringify({ beforeFlush, afterFlush: !!afterFlush, huge, hugeStored }) };
    });

    r.check('I211', 'no signed-in account means no draft write at all, never a shared bucket', () => {
      DR.clearAll();
      const saved = scope;
      scope = '';
      const wrote = DR.setNow('distribution', 'W1', { segments: [{ id: 'G1' }] });
      const keys = [];
      for (let i = 0; i < sb.localStorage.length; i++) keys.push(sb.localStorage.key(i));
      scope = saved;
      const leaked = keys.filter(k => String(k).indexOf('kt-draft-v1') === 0).length;
      return { ok: wrote === false && leaked === 0, detail: JSON.stringify({ wrote, keys }) };
    });

    r.check('I212', 'the account is fixed when the draft is set, so a later account change cannot inherit it', () => {
      DR.clearAll();
      scope = 'u-A';
      DR.set('distribution', 'W7', { segments: [{ id: 'G7', mine: 'A' }] });
      scope = 'u-B';                       /* الحساب اتغيّر قبل الـ400 مللي */
      DR.flush();
      const asB = DR.value('distribution', 'W7');
      scope = 'u-A';
      const asA = DR.value('distribution', 'W7');
      DR.clearAll();
      return { ok: asB === null && !!asA && asA.segments[0].mine === 'A', detail: JSON.stringify({ asB: !!asB, asA: !!asA }) };
    });

    r.check('I213', 'a legacy draft is only deleted after the new copy is really there', () => {
      DR.clearAll();
      scope = 'u-A';
      sb.localStorage.setItem('kt_exam_draft_old1', JSON.stringify({ title: 'قديم', questions: [{ q: '1' }] }));
      const real = sb.localStorage.setItem.bind(sb.localStorage);
      let blocked = true;
      sb.localStorage.setItem = (k, v) => { if (blocked && String(k).indexOf('kt-draft-v1') === 0) throw new Error('quota'); return real(k, v); };
      const failed = DR.examValue('old1');
      const legacyAfterFail = sb.localStorage.getItem('kt_exam_draft_old1');
      const leftAfterFail = DR.legacyLeft();
      blocked = false;
      const ok2 = DR.examValue('old1');
      const legacyAfterOk = sb.localStorage.getItem('kt_exam_draft_old1');
      sb.localStorage.setItem = real;
      DR.clearAll();
      return { ok: failed === null && !!legacyAfterFail && leftAfterFail === 1 && !!ok2 && ok2.title === 'قديم' && legacyAfterOk === null, detail: JSON.stringify({ failed: !!failed, legacyAfterFail: !!legacyAfterFail, leftAfterFail, ok2: !!ok2, legacyAfterOk }) };
    });

    r.check('I214', 'the legacy exam draft answers to its own id only', () => {
      DR.clearAll();
      scope = 'u-A';
      sb.localStorage.setItem('kt_exam_draft_E9', JSON.stringify({ title: 'امتحان ٩', questions: [] }));
      const other = DR.examValue('E1');
      const mine = DR.examValue('E9');
      const cleared = DR.value('exam', 'E1');
      DR.clearAll();
      return { ok: other === null && cleared === null && !!mine && mine.title === 'امتحان ٩', detail: JSON.stringify({ other: !!other, cleared: !!cleared, mine: !!mine }) };
    });

    r.check('I215', 'a flush on pagehide writes the pending draft, not only the timer', () => {
      DR.clearAll();
      scope = 'u-A';
      DR.set('distribution', 'W8', { segments: [{ id: 'G8' }] });
      (handlers.pagehide || []).forEach(f => f({ type: 'pagehide' }));
      const fired = (handlers.pagehide || []).length > 0;
      const stored = DR.value('distribution', 'W8');
      DR.clearAll();
      return { ok: !!stored && fired !== false, detail: JSON.stringify({ stored: !!stored }) };
    });

    r.check('I220', 'a draft keeps the base it was built on, so an edit cannot silence the stale warning', () => {
      DR.clearAll();
      scope = 'u-A';
      DR.setNow('distribution', 'W20', { segments: [{ id: 'G1' }], base: { hash: 'H1', at: '2026-12-21T00:00:00.000Z' } });
      DR.setKeepingBase('distribution', 'W20', { segments: [{ id: 'G1' }, { id: 'G2' }] }, 'H2');
      DR.flush();
      const after = DR.value('distribution', 'W20');
      DR.setKeepingBase('distribution', 'W21', { segments: [] }, 'H9');
      DR.flush();
      const fresh = DR.value('distribution', 'W21');
      DR.clearAll();
      return { ok: after && after.base && after.base.hash === 'H1' && after.segments.length === 2 && fresh && fresh.base && fresh.base.hash === 'H9', detail: JSON.stringify({ after: after && after.base && after.base.hash, segs: after && after.segments && after.segments.length, fresh: fresh && fresh.base && fresh.base.hash }) };
    });

    r.check('I221', 'a legacy draft never overwrites a newer draft, and is never deleted for it', () => {
      DR.clearAll();
      scope = 'u-A';
      DR.setNow('exam', 'E5', { title: 'الجديد', questions: [{ q: 'new' }] });
      sb.localStorage.setItem('kt_exam_draft_E5', JSON.stringify({ title: 'القديم', questions: [{ q: 'old' }] }));
      const swept = DR.sweepLegacy();            /* الكنّاس بيشتغل أول ما الحساب يبقى معروف */
      const seen = DR.examValue('E5');
      const legacyStill = sb.localStorage.getItem('kt_exam_draft_E5');
      const blocked = DR.legacyBlocked();
      const left = DR.legacyLeft();
      DR.clearAll();
      sb.localStorage.removeItem('kt_exam_draft_E5');
      return { ok: !!seen && seen.title === 'الجديد' && !!legacyStill && swept === 0 && blocked.indexOf('E5') >= 0 && left === 1, detail: JSON.stringify({ title: seen && seen.title, legacyStill: !!legacyStill, swept, blocked, left }) };
    });

    r.check('I222', 'clearing every draft clears the legacy copies too, so the card and the toast agree', () => {
      DR.clearAll();
      scope = 'u-A';
      DR.setNow('exam', 'E6', { title: 'محفوظة', questions: [] });
      sb.localStorage.setItem('kt_exam_draft_E7', JSON.stringify({ title: 'قديمة', questions: [] }));
      const before = DR.list().length + DR.legacyLeft();
      DR.clearAll();
      const removed = DR.clearLegacy();
      const after = DR.list().length + DR.legacyLeft();
      return { ok: before === 2 && removed === 1 && after === 0, detail: JSON.stringify({ before, removed, after }) };
    });

    r.check('I223', 'the base comes from the newest write, including one still in the debounce', () => {
      DR.clearAll();
      scope = 'u-A';
      /* مفيش مسودة في المخزن بعد: أول كتابة بتاخد أساسها من الاجتماع (H2)، والتانية في نفس
         الـdebounce لازم تلاقي الأولى في الانتظار — لو قرأت المخزن بس، الأساس يبقى H3. */
      DR.setKeepingBase('distribution', 'W30', { segments: [{ id: 'G1' }] }, 'H2');
      DR.setKeepingBase('distribution', 'W30', { segments: [{ id: 'G1' }, { id: 'G2' }] }, 'H3');
      DR.flush();
      const v = DR.value('distribution', 'W30');
      DR.clearAll();
      return { ok: v && v.base && v.base.hash === 'H2' && v.segments.length === 2, detail: JSON.stringify({ base: v && v.base && v.base.hash, segs: v && v.segments && v.segments.length }) };
    });

    r.check('I224', 'a legacy draft blocked by a newer one still reads as blocked after a reload', () => {
      DR.clearAll();
      scope = 'u-A';
      DR.setNow('exam', 'E8', { title: 'الجديد', questions: [] });
      sb.localStorage.setItem('kt_exam_draft_E8', JSON.stringify({ title: 'القديم', questions: [] }));
      DR.sweepLegacy();
      const before = DR.legacyBlocked();
      const sb2 = makeSandbox({ KTData: { accountScopeId: () => scope }, localStorage: sb.localStorage });
      load(sb2, 'drafts.js');
      const after = sb2.KTDrafts.legacyBlocked();
      DR.clearAll();
      sb2.KTDrafts.clearLegacy();
      return { ok: before.indexOf('E8') >= 0 && after.indexOf('E8') >= 0, detail: JSON.stringify({ before, after }) };
    });
  }

    return (async () => {
      const run = async (id, label, fn) => {
        let ok = false, detail = '';
        try { const res = await fn(); if (res && typeof res === 'object') { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
        catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
        r.results.push({ id, label, ok, detail });
        if (!ok) { /* keep going */ }
        return ok;
      };

      await run('I3', 'init loads the persisted state', async () => {
        await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
        return eq(D.state.students.length, 1, 'students');
      });

      await run('I4', 'a commit writes the diff and clears the queue', async () => {
        D.state.students.push({ id: 'S2', name: 'مريم', grade: 'تانية ثانوي', active: true });
        const res = await D.commitQueued();
        return { ok: res.ok && res.pending === 0 && fake.tables.students.length === 2, detail: JSON.stringify(res) };
      });

      await run('I2', 'a failed commit is queued under the account scope', async () => {
        D.setAccountScope('u-1');
        fake.state.failWrites = true;
        D.state.students.push({ id: 'S3', name: 'بطرس', grade: 'أولى ثانوي', active: true });
        const res = await D.commitQueued();
        const key = 'kt-pending-writes-v1:u-1';
        const raw = sb.localStorage.getItem(key);
        fake.state.failWrites = false;
        return { ok: res.pending > 0 && !!raw, detail: 'pending=' + res.pending + ' key=' + !!raw };
      });

      /* I189: المسحة بتحمل بصمة الكارنيه، والرمز نفسه عمره ما بيتبعت */
      await run('I189', "an attendance op carries the card's hash and never the card's token", async () => {
        const tok = 'Tok3nAbCdEfGhIjKlMnOp';
        const th = '5f2c804ab7c9ec18c0967ce9ce4001d4a494e42d0ed9e0fdd259336b7c3c6b8c';
        const aid = 'A-SCAN-1';
        D.noteScanHash(aid, th);
        /* نفس النداء اللي db.js بيعمله على كل عملية قبل kt_apply */
        const op = D.decorateOp({ s: 'attendance', o: 'put', id: aid, d: { id: aid, meetingId: 'W-SCAN', studentId: 'S1', status: 'present', markedAt: '2026-12-21T12:00:00.000Z' } });
        const wire = JSON.stringify(op);
        D.state.attendance.push({ id: aid, meetingId: 'W-SCAN', studentId: 'S1', status: 'present', markedAt: '2026-12-21T12:00:00.000Z' });
        const res = await D.commitQueued();
        return { ok: res.ok === true && op.th === th && !wire.includes(tok), detail: JSON.stringify({ th: op.th === th, tokenOnWire: wire.includes(tok) }) };
      });

      /* I190: البصمة ما بتلزقش على تعديل بعد كده على نفس الصف */
      await run('I190', 'the card hash does not ride on a later edit of the same row', async () => {
        fake.state.rpcCalls.length = 0;
        const row = D.state.attendance.find(a => a.id === 'A-SCAN-1');
        row.status = 'absent';
        const res = await D.commitQueued();
        const batch = (fake.state.rpcCalls[0] || {}).ops || [];
        const op = batch.find(o => o.s === 'attendance' && o.id === 'A-SCAN-1') || {};
        return { ok: res.ok === true && !('th' in op) && D.scanHashOf('A-SCAN-1') === '', detail: JSON.stringify({ th: op.th || null, kept: D.scanHashOf('A-SCAN-1') }) };
      });

      /* I191: كارنيه قديم مش معروف على الجهاز: العملية بتتحفظ بالبصمة وبلا studentId، والسيرفر يحدده */
      await run('I191', 'a card the device cannot name is queued with its hash and no studentId', async () => {
        const id = 'A-SCAN-2';
        D.noteScanHash(id, 'deadbeef');
        sb.navigator.onLine = false;
        const rec = { id, meetingId: 'W-SCAN', status: 'present', markedAt: '2026-12-21T12:00:00.000Z' };
        const res = await D.queueScan({ n: 'attendance', k: 'put', id, rec });
        const dec = D.decorateOp({ s: 'attendance', o: 'put', id, d: rec });
        const queued = (D.pendingInfo() || {}).count || 0;
        return {
          ok: res.ok === true && queued > 0 && dec.th === 'deadbeef' && rec.studentId === undefined,
          detail: JSON.stringify({ ok: res.ok, queued, th: dec.th || null, sid: rec.studentId || null }),
        };
      });

      /* I192: نفس الكارنيه القديم في نفس الاجتماع ما يتسجلش مرتين، والبصمة بتتشال لما تخرج من الطابور */
      await run('I192', 'the same old card scanned twice in one meeting is not queued twice', async () => {
        const seen = D.scanSeen('W-SCAN', 'deadbeef');
        const other = D.scanSeen('W-SCAN', 'cafebabe');
        sb.navigator.onLine = true;
        D.clearRetry();
        await D.flushPending();
        const left = D.scanHashOf('A-SCAN-2');
        D.dropPending();
        return { ok: seen === true && other === false && left === '', detail: JSON.stringify({ seen, other, hashLeft: left }) };
      });



      /* I338: المتصفح بيقول «مفيش نت» والنت شغال. الكود القديم كان بيرجع قبل ما يجرّب،
         فالشريط يقول «مستني النت» والزر ما بيعملش حاجة. */
      await run('I338', 'a browser that calls itself offline is a hint, not a veto: the send still happens and the queue drains', async () => {
        D.dropPending();
        fake.state.failWrites = false; fake.state.rejectWhen = null; fake.state.rejectError = null;
        D.state.attendance.push({ id: 'A-OFF', meetingId: 'W-SCAN', studentId: 'S1', status: 'present', markedAt: '2026-12-21T14:00:00.000Z' });
        fake.state.rpcCalls.length = 0;
        sb.navigator.onLine = false;
        const res = await D.commitQueued();
        const sent = fake.state.sentBatches.length;
        const pending = (D.pendingInfo() || {}).count || 0;
        sb.navigator.onLine = true;
        return { ok: res.ok === true && sent > 0 && pending === 0, detail: JSON.stringify({ ok: res.ok, sent, pending }) };
      });

      /* I342: المتصفح اللي بيقول «مفيش نت» مش سبب نقصّر بسببه مهلة الإرسال. التقصير لـ٥ ثواني
         خلّى دفعة ٤٢ تعديل على شبكة موبايل تفشل بمهلة، والخطأ يرجع «مستني النت» تاني. */
      await run('I342', 'a browser that claims offline does not shorten the send budget', async () => {
        let tuned = 0;
        const had = typeof fake.DB.setNetTimeout === 'function';
        const real = fake.DB.setNetTimeout;
        fake.DB.setNetTimeout = () => { tuned++; };
        sb.navigator.onLine = false;
        fake.state.rejectWhen = () => true;
        fake.state.rejectError = Object.assign(new Error('Failed to fetch'), { cause: { status: 0, message: 'Failed to fetch' } });
        D.state.attendance.push({ id: 'A-T1', meetingId: 'W-SCAN', studentId: 'S1', status: 'present', markedAt: '2026-12-21T17:00:00.000Z' });
        try { await D.commitQueued(); } catch (_) { }
        fake.state.rejectWhen = null; fake.state.rejectError = null;
        sb.navigator.onLine = true;
        if (had) fake.DB.setNetTimeout = real; else delete fake.DB.setNetTimeout;
        D.dropPending(); D.clearRetry();
        return { ok: tuned === 0, detail: JSON.stringify({ tuned }) };
      });

      /* I341: «اتسجل على الجهاز» مش وعد. الكتابة لازم تكون على الجهاز قبل ما المسحة تقول كده،
         وإلا علامة في الذاكرة بس + بصمة كارنيه بلا عملية. الإرسال الشغّال مش بيحبس الكتابة. */
      await run('I341', 'a scan writes the mark to the device before it reports it saved, and a concurrent write does not lose it', async () => {
        D.dropPending();
        fake.state.failWrites = false; fake.state.rejectWhen = null; fake.state.rejectError = null;
        D.state.attendance.push({ id: 'A-Q1', meetingId: 'W-SCAN', studentId: 'S1', status: 'present', markedAt: '2026-12-21T16:00:00.000Z' });
        const q1 = await D.queueNow();
        const afterFirst = (D.pendingInfo() || {}).count || 0;
        D.state.attendance.push({ id: 'A-Q2', meetingId: 'W-SCAN', studentId: 'S2', status: 'present', markedAt: '2026-12-21T16:00:01.000Z' });
        const [a, b] = await Promise.all([D.queueNow(), D.queueNow()]);
        const afterBoth = (D.pendingInfo() || {}).count || 0;
        D.dropPending();
        return { ok: q1.ok === true && afterFirst >= 1 && afterBoth >= 2 && a && b, detail: JSON.stringify({ q1: q1.ok, afterFirst, afterBoth }) };
      });

      /* I339: رفض سيرفر بكود مش في القائمة كان بيتصنّف «مؤقت» فيحبس الطابور كله.
         دلوقتي بيتعزل: العملية الوحيدة المرفوضة تروح للمرفوض، والباقي يعدي. */
      await run('I339', 'a server rejection the classifier does not know isolates that operation instead of parking the queue behind it', async () => {
        D.dropPending();
        fake.state.failWrites = false;
        D.state.attendance.push({ id: 'A-GOOD', meetingId: 'W-SCAN', studentId: 'S1', status: 'present', markedAt: '2026-12-21T15:00:00.000Z' });
        D.state.attendance.push({ id: 'A-BAD', meetingId: 'W-SCAN', studentId: 'S2', status: 'present', markedAt: '2026-12-21T15:00:01.000Z' });
        fake.state.rejectWhen = ops => (ops || []).some(o => o && o.id === 'A-BAD');
        fake.state.rejectError = Object.assign(new Error('refused'), { cause: { status: 400, message: 'something we have never seen' } });
        let res = null;
        try { res = await D.commitQueued(); } catch (e) { res = { threw: String(e && e.message) }; }
        const info = D.pendingInfo() || {};
        fake.state.rejectWhen = null; fake.state.rejectError = null;
        const left = info.count || 0;
        const rejected = info.rejected || 0;
        return { ok: left === 0 && rejected >= 1, detail: JSON.stringify({ ok: res && res.ok, kind: res && res.kind, left, rejected }) };
      });

      /* I196: التعارض مش نجاح — كان بيرجع ok:true وكل مستدعي يعلن «تم» */
      await run('I196', 'a conflict is not a successful save', async () => {
        fake.DB.takeApplyReports = () => [{ at: Date.now(), ops: 1, report: { revs: [], conflicts: [{ store: 'attendance', id: 'A-CF', rev: 4, by: 'خادم تاني', server: { id: 'A-CF', meetingId: 'W-SCAN', studentId: 'S1', status: 'absent' } }] } }];
        D.state.attendance.push({ id: 'A-CF', meetingId: 'W-SCAN', studentId: 'S1', status: 'present', markedAt: '2026-12-21T13:00:00.000Z' });
        const res = await D.commitQueued();
        delete fake.DB.takeApplyReports;
        const mine = D.rejectionFor('A-CF');
        return { ok: res.ok === false && res.kind === 'conflict' && !!mine, detail: JSON.stringify({ ok: res.ok, kind: res.kind, conflicts: res.conflicts, row: !!mine }) };
      });

      /* I197: الرفض بيتنسب لعمليته، مش لعدّاد عام */
      await run('I197', 'a rejection is matched to its own op, not to the global counter', async () => {
        const mine = D.rejectionFor('A-CF');
        const other = D.rejectionFor('A-NOT-MINE');
        return { ok: !!mine && other === null && (D.pendingInfo() || {}).rejected >= 1, detail: JSON.stringify({ mine: !!mine, other: !!other, rejected: (D.pendingInfo() || {}).rejected }) };
      });

      await run('I183', 'a save that fails while the device reports offline schedules its own retry', async () => {
        /* الشبكة ميتة فعلًا (مش بس المتصفح بيقول كده): المحاولة بترجع بخطأ، والمؤقت لازم يتسلّح
           — وإلا مفيش حاجة هتعيد المحاولة غير حدث online، وده مش بييجي لو المتصفح غلط في onLine. */
        sb.navigator.onLine = false;
        fake.state.rejectWhen = () => true;
        fake.state.rejectError = Object.assign(new Error('Failed to fetch'), { cause: { status: 0, message: 'Failed to fetch' } });
        D.clearRetry();
        D.state.students.push({ id: 'S-OFF2', name: 'كيرلس', grade: 'أولى ثانوي', active: true });
        await D.commitQueued();
        const scheduledCommit = D.retryState().scheduled;
        /* نفس المسار في flushPending: الطابور فيه شغل والجهاز مش متصل */
        D.clearRetry();
        const flushed = await D.flushPending();
        const scheduledFlush = D.retryState().scheduled;
        sb.navigator.onLine = true;
        fake.state.rejectWhen = null; fake.state.rejectError = null;
        D.clearRetry();
        await D.flushPending();
        return {
          ok: scheduledCommit === true && scheduledFlush === true,
          detail: JSON.stringify({ scheduledCommit, scheduledFlush, kind: flushed.kind }),
        };
      });

      await run('I186', 'an offline save whose device store failed does not claim the work is on the device', async () => {
        /* المخزن فشل (مساحة/منع): الشغل في الذاكرة بس. المسار السريع كان بيرجع ok قبل الفحص،
           فالشاشة كانت تقول «مستني النت» على شغل مش محفوظ على الجهاز أصلًا. */
        const realSet = sb.localStorage.setItem;
        sb.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
        D.state.students.push({ id: 'S-QTA', name: 'مينا', grade: 'أولى ثانوي', active: true });
        const first = await D.commitQueued();
        /* تعديل تاني والشبكة ميتة: السؤال نفسه — الحفظ ما يقولش إن الشغل على الجهاز وهو مش عليه. */
        D.state.students.push({ id: 'S-QTB', name: 'مريم', grade: 'أولى ثانوي', active: true });
        sb.navigator.onLine = false;
        fake.state.rejectWhen = () => true;
        fake.state.rejectError = Object.assign(new Error('Failed to fetch'), { cause: { status: 0, message: 'Failed to fetch' } });
        const second = await D.commitQueued();
        sb.navigator.onLine = true;
        fake.state.rejectWhen = null; fake.state.rejectError = null;
        sb.localStorage.setItem = realSet;
        D.clearRetry();
        D.dropPending();
        await D.flushPending();
        return {
          ok: first.notStored === true && second.notStored === true && second.ok === false,
          detail: JSON.stringify({ first: { notStored: first.notStored, ok: first.ok, pending: first.pending }, second: { notStored: second.notStored, ok: second.ok, pending: second.pending } }),
        };
      });

      await run('I180', 'a save with the device offline still tries, keeps the work on the device, and returns at once', async () => {
        /* المسح بيعمل حفظ لكل مسحة. المتصفح بيقول «مفيش نت»: بنجرّب برضه (محاولة فاشلة أرخص من
           شغل ما بيروحش)، بس ما نستناش مهلة الشبكة 15 ثانية لكل مسحة — الشغل على الجهاز والرجوع فوري. */
        sb.navigator.onLine = false;
        fake.state.rejectWhen = () => true;
        fake.state.rejectError = Object.assign(new Error('Failed to fetch'), { cause: { status: 0, message: 'Failed to fetch' } });
        const rpcBefore = fake.state.rpcCalls.length;
        D.state.students.push({ id: 'S-OFF', name: 'مارينا', grade: 'تانية ثانوي', active: true });
        const t0 = Date.now();
        const res = await D.commitQueued();
        const ms = Date.now() - t0;
        const pending = (D.pendingInfo() || {}).count || 0;
        const flushed = await D.flushPending();
        const rpcAfter = fake.state.rpcCalls.length;
        sb.navigator.onLine = true;
        fake.state.rejectWhen = null; fake.state.rejectError = null;
        D.clearRetry();
        return {
          ok: res.ok === false && pending > 0 && ms < 500 && flushed.pending > 0,
          detail: JSON.stringify({ ms, pending, kind: res.kind, flushedPending: flushed.pending, rpc: rpcAfter - rpcBefore }),
        };
      });

      await run('I17', 'flush uploads the queued work', async () => {
        const res = await D.flushPending();
        const gone = !sb.localStorage.getItem('kt-pending-writes-v1:u-1');
        return { ok: res.pending === 0 && gone && fake.tables.students.some(s => s.id === 'S3'), detail: JSON.stringify(res) };
      });

      await run('I17', 'two offline edits to one row keep the newest value', async () => {
        fake.state.failWrites = true;
        const row = D.state.students.find(s => s.id === 'S1');
        row.name = 'أحمد الأول';
        await D.commitQueued();
        row.name = 'أحمد الثاني';
        await D.commitQueued();
        fake.state.failWrites = false;
        await D.flushPending();
        const saved = fake.tables.students.find(s => s.id === 'S1');
        return eq(saved.name, 'أحمد الثاني', 'name');
      });

      await run('I1', 'dropPending clears the account queue', async () => {
        fake.state.failWrites = true;
        D.state.students.push({ id: 'S4', name: 'x', grade: 'أولى ثانوي', active: true });
        await D.commitQueued();
        const before = !!sb.localStorage.getItem('kt-pending-writes-v1:u-1');
        D.dropPending({ userAsked: true });
        const after = !!sb.localStorage.getItem('kt-pending-writes-v1:u-1');
        fake.state.failWrites = false;
        return { ok: before && !after, detail: 'before=' + before + ' after=' + after };
      });

      /* ============================== I43: a refused write cannot poison the queue */
      const rejectErr = (msg, pg) => ({ code: 'server', message: 'السيرفر رفض العملية. [' + msg + ']', cause: { code: pg || 'P0001', message: msg } });
      const stu = (id) => ({ n: 'students', k: 'put', id, rec: { id, name: 'مخدوم ' + id, grade: 'أولى ثانوي', active: true } });
      const resetQueues = () => { D.dropPending({ userAsked: true }); fake.state.applied.length = 0; fake.state.rpcCalls.length = 0; fake.state.rejectWhen = null; };
      const mkQueue = (ops) => sb.localStorage.setItem('kt-pending-writes-v1:u-1', JSON.stringify({ at: '2026-01-01T00:00:00Z', ops, tries: 0 }));

      await run('I43', 'errors are classified: permanent, transient, auth', async () => {
        const perm = D.classifySaveError(rejectErr('الاجتماع مُنهى ولا يقبل تعديل'));
        const net = D.classifySaveError({ code: 'network', message: 'مفيش اتصال' });
        const auth = D.classifySaveError({ code: 'auth', message: 'انتهت الجلسة' });
        const dup = D.classifySaveError({ code: 'constraint', message: 'duplicate' });
        return { ok: perm === 'permanent' && net === 'transient' && auth === 'auth' && dup === 'permanent', detail: [perm, net, auth, dup].join(',') };
      });

      await run('I43', 'a refused op is isolated, dead-lettered, and the rest lands', async () => {
        resetQueues();
        mkQueue([stu('S-A'), stu('S-B'), stu('S-C')]);
        fake.state.rejectWhen = ops => ops.some(o => o.id === 'S-B');
        fake.state.rejectError = rejectErr('الاجتماع مُنهى أو ملغي ولا يقبل تعديل الحضور');
        const r = await D.flushPending();
        const rej = D.rejectedInfo();
        const applied = fake.state.applied.map(o => o.id);
        const inMemory = !!D.state.students.find(x => x.id === 'S-B');
        fake.state.rejectWhen = null;
        return {
          /* الرفض مش نجاح: النتيجة لازم تقول permanent، والباقي يترفع، والمرفوض يتعرض بسببه */
          ok: !r.ok && r.kind === 'permanent' && r.rejected === 1 && rej.length === 1 && rej[0].recId === 'S-B' && /مُنهى/.test(rej[0].reason) && D.pendingInfo().count === 0
            && applied.includes('S-A') && applied.includes('S-C') && !applied.includes('S-B') && !inMemory,
          detail: JSON.stringify({ r, rej: rej.map(x => [x.recId, x.reason]), applied, inMemory }),
        };
      });

      await run('I43', 'bisection isolates one bad op in 128 and keeps the order', async () => {
        resetQueues();
        /* 128 مش 32: سقف العزل القديم (6) كان بيحكم على دفعة فيها لحد 64 عملية من غير تجربة،
           وبحجم 32 ما كانش فيه أي فحص بيمسك رجوع السقف ده (مراجعة Muse REV-033، البند 8). */
        const ids = Array.from({ length: 128 }, (_, i) => 'S-' + String(i + 1).padStart(2, '0'));
        mkQueue(ids.map(stu));
        fake.state.rejectWhen = ops => ops.some(o => o.id === 'S-31');
        fake.state.rejectError = rejectErr('مش مسموح لك تسجل حضور المخدوم ده');
        const r = await D.flushPending();
        const applied = fake.state.applied.map(o => o.id).filter(id => /^S-[0-9]{2,3}$/.test(id));
        const rej = D.rejectedInfo();
        const calls = fake.state.rpcCalls.length;
        fake.state.rejectWhen = null;
        const expected = ids.filter(id => id !== 'S-31');
        /* الفحص الخطي كان هيبقى 128 نداء؛ البحث الثنائي حوالي 2*log2(128) = 14 */
        return {
          ok: !r.ok && r.kind === 'permanent' && r.rejected === 1 && rej.length === 1 && rej[0].recId === 'S-31' && JSON.stringify(applied) === JSON.stringify(expected) && calls <= 24,
          detail: JSON.stringify({ applied: applied.length, calls, rej: rej.map(x => x.recId) }),
        };
      });

      await run('I43', 'a network failure drops nothing', async () => {
        resetQueues();
        mkQueue([stu('S-N1')]);
        fake.state.failWrites = true;
        const r = await D.flushPending();
        fake.state.failWrites = false;
        return { ok: !r.ok && r.kind === 'transient' && D.rejectedInfo().length === 0 && D.pendingInfo().count === 1, detail: JSON.stringify({ kind: r.kind, rej: D.rejectedInfo().length, q: D.pendingInfo().count }) };
      });

      await run('I43', 'an expired session drops nothing and asks to sign in', async () => {
        resetQueues();
        mkQueue([stu('S-A1')]);
        fake.state.rejectWhen = () => true;
        fake.state.rejectError = { code: 'auth', message: 'انتهت الجلسة أو مفيش صلاحية.' };
        const r = await D.flushPending();
        fake.state.rejectWhen = null;
        const raw = JSON.parse(sb.localStorage.getItem('kt-pending-writes-v1:u-1') || '{"ops":[]}');
        const kept = D.rejectedInfo().length === 0 && raw.ops.some(o => o.id === 'S-A1');
        return { ok: !r.ok && r.kind === 'auth' && kept, detail: JSON.stringify({ kind: r.kind, rej: D.rejectedInfo().length, q: raw.ops.map(o => o.id) }) };
      });

      await run('I43', 'the rejected entry can be retried later without losing it', async () => {
        resetQueues();
        mkQueue([stu('S-R1')]);
        fake.state.rejectWhen = () => true;
        fake.state.rejectError = rejectErr('غير صالح');
        await D.flushPending();
        fake.state.rejectWhen = null;
        const before = D.rejectedInfo();
        const moved = D.requeueRejected([before[0].id]);
        const r = await D.flushPending();
        const landed = !!fake.tables.students.find(x => x.id === 'S-R1');
        return { ok: before.length === 1 && moved === 1 && r.ok && landed && D.rejectedInfo().length === 0, detail: JSON.stringify({ moved, landed, r }) };
      });

      await run('I43', 'a full rejected list drops the oldest and says how many', async () => {
        resetQueues();
        const ops = Array.from({ length: 55 }, (_, i) => stu('S-F' + i));
        mkQueue(ops);
        fake.state.rejectWhen = () => true;
        fake.state.rejectError = rejectErr('غير صالح');
        await D.flushPending();
        fake.state.rejectWhen = null;
        const kept = D.rejectedInfo().length;
        const dropped = D.rejectedDropped();
        D.dropPending({ userAsked: true });
        return { ok: kept === 50 && dropped === 5 && D.rejectedDropped() === 0, detail: JSON.stringify({ kept, dropped }) };
      });

      await run('I43', 'an explicit reset clears the rejected list too', async () => {
        resetQueues();
        mkQueue([stu('S-Z')]);
        fake.state.rejectWhen = () => true;
        fake.state.rejectError = rejectErr('غير صالح');
        await D.flushPending();
        fake.state.rejectWhen = null;
        const before = D.rejectedInfo().length;
        D.dropPending({ userAsked: true });
        const after = D.rejectedInfo().length;
        return { ok: before > 0 && after === 0, detail: before + ' -> ' + after };
      });

      /* ============================ stage 0: nothing is lost silently in the queue */
      await run('I81', 'an external reload keeps the unsent queue, and the next save does not clear it', async () => {
        resetQueues();
        fake.state.failWrites = true;
        D.state.students.push({ id: 'S-EXT', name: 'صف معلّق', grade: 'أولى ثانوي', active: true });
        await D.commitQueued();
        const queued = D.pendingInfo().count;
        fake.state.failWrites = false;
        await D.reload();                                  /* ما كان يفعله onExternalChange: قراءة فقط */
        D.state.students.push({ id: 'S-NEW', name: 'صف جديد', grade: 'أولى ثانوي', active: true });
        const r = await D.commitQueued();
        const raw = JSON.parse(sb.localStorage.getItem('kt-pending-writes-v1:u-1') || '{"ops":[]}');
        const kept = raw.ops.some(o => o.id === 'S-EXT');
        const sentExt = fake.state.applied.some(o => o.id === 'S-EXT');
        return { ok: queued === 1 && kept && !sentExt, detail: JSON.stringify({ queued, kept, sentExt, pending: r.pending }) };
      });

      await run('I81', 'reconcile puts the pending work back on top and uploads it', async () => {
        resetQueues();
        fake.state.failWrites = true;
        D.state.students.push({ id: 'S-REC', name: 'معلّق', grade: 'أولى ثانوي', active: true });
        await D.commitQueued();
        fake.state.failWrites = false;
        D.state.students = D.state.students.filter(x => x.id !== 'S-REC');   /* الذاكرة تنساه مثل reload */
        const r = await D.reconcile();
        const landed = !!fake.tables.students.find(x => x.id === 'S-REC');
        return { ok: landed && D.pendingInfo().count === 0, detail: JSON.stringify({ landed, pending: D.pendingInfo().count, r }) };
      });

      await run('I82', 'sign-out freezes the queue under its account and another account never sees it', async () => {
        resetQueues();
        fake.state.failWrites = true;
        D.state.students.push({ id: 'S-FRZ', name: 'مجمّد', grade: 'أولى ثانوي', active: true });
        await D.commitQueued();
        fake.state.failWrites = false;
        D.setAccountScope('');                            /* الخروج */
        const frozen = !!sb.localStorage.getItem('kt-pending-writes-v1:u-1');
        D.setAccountScope('u-2');                         /* حساب تاني على نفس الجهاز */
        const otherSees = D.pendingInfo().count;
        D.setAccountScope('u-1');                         /* نفس الحساب يرجع */
        const mine = D.pendingInfo().count;
        return { ok: frozen && otherSees === 0 && mine === 1, detail: JSON.stringify({ frozen, otherSees, mine }) };
      });

      await run('I82', 'an unbound queue is reported and never uploaded or migrated', async () => {
        resetQueues();
        sb.localStorage.setItem('kt-pending-writes-v1', JSON.stringify({ at: '2026-01-01T00:00:00Z', ops: [stu('S-OLD')] }));
        D.setAccountScope('u-9');
        const seen = D.pendingInfo().legacy;
        const migrated = !!sb.localStorage.getItem('kt-pending-writes-v1:u-9');
        const raw = !!sb.localStorage.getItem('kt-pending-writes-v1');
        const uploaded = fake.state.applied.some(o => o.id === 'S-OLD');
        sb.localStorage.removeItem('kt-pending-writes-v1');
        D.setAccountScope('u-1');                          /* نرجّع النطاق للفحص اللي بعده */
        return { ok: !!seen && seen.count === 1 && !migrated && raw && !uploaded, detail: JSON.stringify({ seen, migrated, raw, uploaded }) };
      });

      await run('I83', 'a corrupted queue is reported and its bytes are kept aside', async () => {
        resetQueues();
        D.setAccountScope('u-1');
        sb.localStorage.setItem('kt-pending-writes-v1:u-1', '{ مش JSON');
        const info = D.pendingInfo();
        const keys = Object.keys(sb.localStorage._dump());
        const moved = keys.filter(k => k.includes(':corrupt:'));
        const keptBytes = moved.length ? sb.localStorage.getItem(moved[0]) : null;
        /* كتابة جديدة بعد الفساد ما بتمسحش البايتات المحفوظة جانبًا */
        D.state.students.push({ id: 'S-AFTER', name: 'بعد الفساد', grade: 'أولى ثانوي', active: true });
        await D.commitQueued();
        const stillThere = moved.length ? sb.localStorage.getItem(moved[0]) : null;
        return { ok: !!info.corrupt && info.count === 0 && keptBytes === '{ مش JSON' && stillThere === keptBytes, detail: JSON.stringify({ corrupt: !!info.corrupt, count: info.count, moved: moved.length }) };
      });

      await run('I84', 'a refusal during a normal save is reported as a refusal, and the good rows still land', async () => {
        resetQueues();
        fake.state.rejectWhen = ops => ops.some(o => o.id === 'S-BAD');
        fake.state.rejectError = rejectErr('المخدوم مُنهى');
        ['S-GOOD1', 'S-BAD', 'S-GOOD2'].forEach(id => D.state.students.push({ id, name: 'مخدوم ' + id, grade: 'أولى ثانوي', active: true }));
        const r = await D.commitQueued();
        const rej = D.rejectedInfo();
        const applied = fake.state.applied.map(o => o.id);
        const badInMemory = !!D.state.students.find(x => x.id === 'S-BAD');
        fake.state.rejectWhen = null;
        return {
          ok: r.ok === false && r.kind === 'permanent' && rej.some(x => x.recId === 'S-BAD') && /مُنهى/.test(rej[0].reason)
            && applied.includes('S-GOOD1') && applied.includes('S-GOOD2') && !applied.includes('S-BAD') && !badInMemory,
          detail: JSON.stringify({ ok: r.ok, kind: r.kind, rej: rej.map(x => x.recId), applied: applied.filter(x => /^S-(GOOD|BAD)/.test(x)), badInMemory }),
        };
      });

      await run('I84', 'a transient failure during a normal save keeps everything and says so', async () => {
        resetQueues();
        fake.state.failWrites = true;
        D.state.students.push({ id: 'S-TMP', name: 'مؤقت', grade: 'أولى ثانوي', active: true });
        const r = await D.commitQueued();
        fake.state.failWrites = false;
        return { ok: r.ok === false && r.kind === 'transient' && r.pending === 1 && D.rejectedInfo().length === 0, detail: JSON.stringify({ ok: r.ok, kind: r.kind, pending: r.pending }) };
      });

      /* ==================== REV-033 (FIX-016): what the review found after stage 0
         كل فحص هنا بياخد قاعدة وذاكرة نضيفة: الحالة المشتركة كانت بتسرب عمليات بين الفحوص. */
      const freshD = async () => {
        const f = makeFakeDB(seed);
        const s2 = makeSandbox({ KTDB: f.DB });
        load(s2, 'data-service.js');
        await s2.KTData.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
        s2.KTData.setAccountScope('u-1');
        return { f, s2, D2: s2.KTData, K: 'kt-pending-writes-v1:u-1' };
      };
      const qops = (s2, K) => JSON.parse(s2.localStorage.getItem(K) || '{"ops":[]}').ops;
      await run('I85', 'a network drop during isolation does not turn good ops into refusals', async () => {
        const { f, s2, D2, K } = await freshD();
        s2.localStorage.setItem(K, JSON.stringify({ at: '2026-01-01T00:00:00Z', ops: [stu('S-G1'), stu('S-BAD'), stu('S-G2'), stu('S-G3')] }));
        let first = true;
        f.state.rejectWhen = () => {
          if (first) { first = false; f.state.failWrites = true; return true; }   /* رفض دائم، وبعدها النت يقطع */
          return false;
        };
        f.state.rejectError = rejectErr('مش مسموح');
        const r = await D2.flushPending();
        f.state.rejectWhen = null; f.state.failWrites = false;
        const rej = D2.rejectedInfo();
        const q = qops(s2, K).map(o => o.id).sort();
        const badInMemory = !!D2.state.students.find(x => x.id === 'S-BAD');
        return { ok: rej.length === 0 && r.kind === 'transient' && q.length === 4 && badInMemory, detail: JSON.stringify({ kind: r.kind, rej: rej.length, q, badInMemory }) };
      });

      await run('I85', 'a drop at the single-op level inside isolation also stops the judgement', async () => {
        const { f, s2, D2, K } = await freshD();
        s2.localStorage.setItem(K, JSON.stringify({ at: '2026-01-01T00:00:00Z', ops: [stu('S-BAD3')] }));
        let n = 0;
        f.state.rejectWhen = ops => {
          n++;
          if (n >= 2) { f.state.failWrites = true; return false; }   /* أول محاولة: رفض دائم. المحاولة الفردية: النت قطع */
          return ops.some(o => o.id === 'S-BAD3');
        };
        f.state.rejectError = rejectErr('مش مسموح');
        const r = await D2.flushPending();
        f.state.rejectWhen = null; f.state.failWrites = false;
        const rej = D2.rejectedInfo();
        const q = qops(s2, K).map(o => o.id);
        return { ok: rej.length === 0 && r.kind === 'transient' && q.length === 1, detail: JSON.stringify({ kind: r.kind, rej: rej.length, q }) };
      });

      await run('I86', 'a newer op for the same row from another window survives an older save', async () => {
        const { s2, D2, K } = await freshD();
        const st = D2.state.students.find(x => x.id === 'S1');
        st.name = 'نسخة أولى';
        s2.localStorage.setItem(K, JSON.stringify({ at: '2026-01-01T00:00:00Z', ops: [
          { n: 'students', k: 'put', id: 'S1', rec: { id: 'S1', name: 'نسخة أحدث', grade: st.grade, active: true }, seq: 9 },
        ] }));
        const r = await D2.commitQueued();
        const left = qops(s2, K);
        return { ok: r.ok === true && left.length === 1 && left[0].rec && left[0].rec.name === 'نسخة أحدث', detail: JSON.stringify({ ok: r.ok, left: left.map(o => o.rec && o.rec.name) }) };
      });

      await run('I87', 'an op added during isolation is not written over', async () => {
        const { f, s2, D2, K } = await freshD();
        s2.localStorage.setItem(K, JSON.stringify({ at: '2026-01-01T00:00:00Z', ops: [stu('S-P1'), stu('S-BAD2')] }));
        let injected = false;
        f.state.rejectWhen = ops => {
          if (!injected) {
            injected = true;
            const cur = qops(s2, K);
            cur.push({ n: 'students', k: 'put', id: 'S-LATE', rec: { id: 'S-LATE', name: 'جه أثناء العزل', grade: 'أولى ثانوي', active: true }, seq: 77 });
            s2.localStorage.setItem(K, JSON.stringify({ at: '2026-01-01T00:00:00Z', ops: cur }));
          }
          return ops.some(o => o.id === 'S-BAD2');
        };
        f.state.rejectError = rejectErr('مش مسموح');
        await D2.flushPending();
        f.state.rejectWhen = null;
        const left = qops(s2, K).map(o => o.id);
        return { ok: left.includes('S-LATE') && D2.rejectedInfo().some(x => x.recId === 'S-BAD2'), detail: JSON.stringify({ left, rej: D2.rejectedInfo().map(x => x.recId) }) };
      });

      await run('I88', 'a queue that cannot be stored is a failure, and the flag clears after a real save', async () => {
        const { f, s2, D2 } = await freshD();
        const orig = s2.localStorage.setItem;
        s2.localStorage.setItem = (k, v) => { if (String(k).indexOf('kt-pending-writes-v1') === 0) throw new Error('QuotaExceededError'); return orig(k, v); };
        f.state.failWrites = true;
        D2.state.students.push({ id: 'S-QS', name: 'بدون مساحة', grade: 'أولى ثانوي', active: true });
        const r = await D2.commitQueued();
        f.state.failWrites = false;
        s2.localStorage.setItem = orig;
        const afterFail = D2.pendingInfo().notStored;
        D2.state.students.push({ id: 'S-QS2', name: 'مساحة رجعت', grade: 'أولى ثانوي', active: true });
        await D2.commitQueued();
        const afterOk = D2.pendingInfo().notStored;
        return { ok: r.ok === false && r.notStored === true && afterFail === true && afterOk === false, detail: JSON.stringify({ ok: r.ok, notStored: r.notStored, afterFail, afterOk }) };
      });

      await run('I89', 'the in-memory rejected list does not follow the device to another account', async () => {
        const { f, s2, D2, K } = await freshD();
        const orig = s2.localStorage.setItem;
        s2.localStorage.setItem = (k, v) => { if (String(k).indexOf('kt-rejected-writes-v1') === 0) throw new Error('QuotaExceededError'); return orig(k, v); };
        s2.localStorage.setItem(K, JSON.stringify({ at: '2026-01-01T00:00:00Z', ops: [stu('S-RJ')] }));
        f.state.rejectWhen = () => true;
        f.state.rejectError = rejectErr('غير صالح');
        await D2.flushPending();
        f.state.rejectWhen = null;
        s2.localStorage.setItem = orig;
        const mine = D2.rejectedInfo().length;
        D2.setAccountScope('u-2');
        const other = D2.rejectedInfo().length;
        const otherPending = D2.pendingInfo().rejected;
        D2.setAccountScope('u-1');
        return { ok: mine === 1 && other === 0 && otherPending === 0, detail: JSON.stringify({ mine, other, otherPending }) };
      });

      await run('I90', 'a corrupt queue with no room for a copy is never overwritten, and is reported', async () => {
        const { s2, D2, K } = await freshD();
        s2.localStorage.setItem(K, '{ تالف');
        const orig = s2.localStorage.setItem;
        s2.localStorage.setItem = (k, v) => { if (String(k).indexOf(':corrupt:') > 0) throw new Error('QuotaExceededError'); return orig(k, v); };
        const info = D2.pendingInfo();
        const blocked = info.blocked;
        const kept = !!(info.corrupt && info.corrupt.keptInPlace);
        D2.state.students.push({ id: 'S-NW', name: 'جديد', grade: 'أولى ثانوي', active: true });
        const r = await D2.commitQueued();
        s2.localStorage.setItem = orig;
        const stillRaw = s2.localStorage.getItem(K);
        D2.clearCorrupt(D2.corruptKeys());
        return { ok: kept && blocked === true && stillRaw === '{ تالف' && r.notStored === true, detail: JSON.stringify({ kept, blocked, stillRaw, r: { ok: r.ok, notStored: r.notStored } }) };
      });

      await run('I90', 'the corrupt copy is still reported after a reload', async () => {
        const { f, s2, D2, K } = await freshD();
        s2.localStorage.setItem(K, '{ تالف');
        D2.pendingInfo();                                   /* بتتقرا وتتنقل جانبًا */
        const keys = D2.corruptKeys();
        const sb2 = makeSandbox({ KTDB: f.DB, localStorage: s2.localStorage });
        load(sb2, 'data-service.js');
        sb2.KTData.setAccountScope('u-1');
        const seen = sb2.KTData.pendingInfo().corruptKeys.length;
        const exported = keys.length ? sb2.KTData.readCorrupt(keys[0]) : null;
        D2.clearCorrupt(D2.corruptKeys());
        return { ok: keys.length === 1 && seen === 1 && exported === '{ تالف', detail: JSON.stringify({ keys: keys.length, seen, exported }) };
      });

      await run('I91', 'an empty legacy queue is empty, not corrupt', async () => {
        const { s2, D2 } = await freshD();
        s2.localStorage.setItem('kt-pending-writes-v1', JSON.stringify({ at: '2026-01-01T00:00:00Z', ops: [] }));
        const seen = D2.pendingInfo().legacy;
        s2.localStorage.removeItem('kt-pending-writes-v1');
        return { ok: !!seen && seen.count === 0 && seen.corrupt === false && seen.empty === true, detail: JSON.stringify(seen) };
      });

      await run('I92', 'the classification matches the shapes the live server actually returns', async () => {
        /* الأشكال دي متسجلة من السيرفر الحقيقي (21 ديسمبر، FIX-016)، مش من التخمين:
           توكن منتهي/توقيع غلط = PGRST301، من غير جلسة = 42501 على kt_apply،
           ورفض الدالة نفسها = P0001 برسالة عربية. */
        const expired = D.classifySaveError({ code: 'server', message: 'السيرفر رفض العملية. [No suitable key or wrong key type]', cause: { code: 'PGRST301', message: 'No suitable key or wrong key type' } });
        const expired2 = D.classifySaveError({ code: 'server', message: 'x', cause: { code: 'PGRST302', message: 'JWT expired' } });
        const noGrant = D.classifySaveError({ code: 'server', message: 'السيرفر رفض العملية. [permission denied for function kt_apply]', cause: { code: '42501', message: 'permission denied for function kt_apply' } });
        const refused = D.classifySaveError({ code: 'server', message: 'السيرفر رفض العملية. [المخدوم مُنهى]', cause: { code: 'P0001', message: 'المخدوم مُنهى' } });
        const offline = D.classifySaveError({ code: 'network', message: 'Failed to fetch' });
        return { ok: expired === 'auth' && expired2 === 'auth' && noGrant === 'permanent' && refused === 'permanent' && offline === 'transient',
                 detail: JSON.stringify({ expired, expired2, noGrant, refused, offline }) };
      });

      /* ==================== REV-034 (FIX-017): the holes the corrupt-queue fix opened */
      await run('I93', 'corrupt copies belong to the account whose queue they came from', async () => {
        const { s2, D2, K } = await freshD();
        s2.localStorage.setItem(K, '{ تالف للحساب الأول');
        D2.pendingInfo();                                  /* بتتنقل جانبًا تحت u-1 */
        const u1keys = D2.corruptKeys();
        D2.setAccountScope('u-2');
        s2.localStorage.setItem('kt-pending-writes-v1:u-2', '{ تالف للحساب التاني');
        D2.pendingInfo();
        const u2keys = D2.corruptKeys();
        const u1StillThere = u1keys.length === 1 && s2.localStorage.getItem(u1keys[0]) === '{ تالف للحساب الأول';
        const onlyMine = u2keys.length === 1 && u2keys[0].indexOf(':u-2:corrupt:') > 0;
        /* مسح نسخ الحساب التاني ما يمسحش نسخة الأول */
        D2.clearCorrupt(u2keys);
        const u1After = s2.localStorage.getItem(u1keys[0]);
        D2.setAccountScope('u-1'); D2.clearCorrupt(D2.corruptKeys());
        return { ok: u1StillThere && onlyMine && u1After === '{ تالف للحساب الأول', detail: JSON.stringify({ u1: u1keys.length, u2: u2keys.length, onlyMine, u1After: !!u1After }) };
      });

      await run('I94', 'the in-place corrupt state is reachable, and a save cannot overwrite the bytes', async () => {
        const { s2, D2, K } = await freshD();
        s2.localStorage.setItem(K, '{ تالف في مكانه');
        const orig = s2.localStorage.setItem;
        s2.localStorage.setItem = (k, v) => { if (String(k).indexOf(':corrupt:') > 0) throw new Error('QuotaExceededError'); return orig(k, v); };
        const info = D2.pendingInfo();
        const blocked = info.blocked, inPlace = !!(info.corrupt && info.corrupt.keptInPlace);
        const keys = D2.corruptKeys();
        const raw = D2.blockedRaw();
        /* مسح «النسخ الجانبية» وهو مالوش نسخة جانبية ما يرفعش القفل ولا يسمح بالكتابة فوق البايتات */
        D2.clearCorrupt([]);
        D2.state.students.push({ id: 'S-OVER', name: 'محاولة كتابة', grade: 'أولى ثانوي', active: true });
        const r1 = await D2.commitQueued();
        const afterAttempt = s2.localStorage.getItem(K);
        /* المسح الحقيقي للبايتات هو اللي بيرفع القفل ويرجّع الحفظ */
        D2.discardCorruptInPlace();
        const afterBlock = D2.pendingInfo().blocked;
        const afterRaw = s2.localStorage.getItem(K);
        s2.localStorage.setItem = orig;
        const r2 = await D2.commitQueued();
        return { ok: inPlace && blocked && keys.length === 0 && raw === '{ تالف في مكانه'
                     && afterAttempt === '{ تالف في مكانه' && r1.ok === false && r1.notStored === true
                     && afterBlock === false && afterRaw === null && r2.ok === true && !r2.notStored,
                 detail: JSON.stringify({ inPlace, blocked, keys: keys.length, afterAttempt: !!afterAttempt, r1: { ok: r1.ok, notStored: r1.notStored }, afterBlock, afterRaw, r2: { ok: r2.ok, notStored: r2.notStored } }) };
      });

      await run('I95', 'a flush whose queue could not be stored says so instead of claiming it is saved', async () => {
        const { f, s2, D2, K } = await freshD();
        s2.localStorage.setItem(K, JSON.stringify({ at: '2026-01-01T00:00:00Z', ops: [stu('S-FL1')] }));
        const orig = s2.localStorage.setItem;
        s2.localStorage.setItem = (k, v) => { if (String(k).indexOf('kt-pending-writes-v1') === 0) throw new Error('QuotaExceededError'); return orig(k, v); };
        f.state.failWrites = true;
        const r = await D2.flushPending();
        f.state.failWrites = false;
        s2.localStorage.setItem = orig;
        const info = D2.pendingInfo();
        return { ok: r.ok === false && r.notStored === true && r.kind === 'storage' && info.notStored === true, detail: JSON.stringify({ ok: r.ok, notStored: r.notStored, kind: r.kind, infoNotStored: info.notStored }) };
      });

      /* ==================== REV-035 (FIX-018): cleanup must never stop saving or delete good work */
      await run('I97', 'clearing the side copies of a corrupt queue keeps a healthy queue saving and alive', async () => {
        const { s2, D2, K } = await freshD();
        s2.localStorage.setItem(K, '{ تالف');
        D2.pendingInfo();                                  /* بتتنقل جانبًا: نسخة تالفة + الطابور فاضي */
        const sideKeys = D2.corruptKeys();
        /* دلوقتي فيه طابور سليم على الجهاز */
        s2.localStorage.setItem(K, JSON.stringify({ at: '2026-01-01T00:00:00Z', ops: [stu('S-HEALTHY')] }));
        D2.clearCorrupt(sideKeys);                          /* المستخدم بينضّف النسخة الجانبية */
        const info = D2.pendingInfo();
        D2.state.students.push({ id: 'S-AFTERCLEAN', name: 'بعد التنضيف', grade: 'أولى ثانوي', active: true });
        const r = await D2.commitQueued();
        const healthyStill = (() => { try { const q = JSON.parse(s2.localStorage.getItem(K) || '{"ops":[]}'); return q.ops.some(o => o.id === 'S-HEALTHY'); } catch (_) { return false; } })();
        /* ومحاولة «مسح البايتات اللي في مكانها» ما بتمسحش طابور سليم */
        const discarded = D2.discardCorruptInPlace();
        const healthyAfter = (() => { try { const q = JSON.parse(s2.localStorage.getItem(K) || '{"ops":[]}'); return q.ops.some(o => o.id === 'S-HEALTHY'); } catch (_) { return false; } })();
        return { ok: !info.blocked && !(info.corrupt && info.corrupt.keptInPlace) && r.ok === true && !r.notStored
                     && healthyStill && discarded === false && healthyAfter,
                 detail: JSON.stringify({ blocked: info.blocked, ok: r.ok, notStored: r.notStored, healthyStill, discarded, healthyAfter }) };
      });

      await run('I98', 'reading or clearing a corrupt copy outside this account is refused', async () => {
        const { s2, D2 } = await freshD();
        const other = 'kt-pending-writes-v1:u-2:corrupt:2026-01-01';
        s2.localStorage.setItem(other, '{ تالف لحساب تاني');
        const read = D2.readCorrupt(other);
        D2.clearCorrupt([other]);
        const stillThere = s2.localStorage.getItem(other);
        D2.setAccountScope('u-2');
        const nowRead = D2.readCorrupt(other);
        D2.setAccountScope('u-1');
        return { ok: read === null && stillThere === '{ تالف لحساب تاني' && nowRead === '{ تالف لحساب تاني', detail: JSON.stringify({ read, stillThere: !!stillThere, nowRead: !!nowRead }) };
      });

      await run('I110', 'the offline open sends nothing and queues what afterLoad changes', async () => {
        const { f, s2, D2 } = await freshD();
        const rec = { uid: 'u-1', role: 'admin', me: { role: 'admin' }, at: '2026-01-01T00:00:00Z', dataVersion: 7, counts: {},
          data: { version: 7, students: [{ id: 'S1', name: 'الاسم القديم', grade: 'أولى ثانوي', active: true }], meetings: [], attendance: [], servants: [], auditLog: [], outreach: [], settings: {} } };
        /* طابور موجود قبل الفتح: الفتح ما يصحّ يحاول يرفعه */
        f.state.failWrites = true;
        D2.state.students[0].name = 'معلّق قبل الفتح';
        await D2.commitQueued();
        f.state.failWrites = false;
        f.state.rpcCalls.length = 0; f.state.applied.length = 0;
        const writesBefore = f.state.writes;
        await D2.initFromSnapshot(rec, { dataVersion: 7, afterLoad: st => { st.students[0].name = 'اتغير أوفلاين'; return true; } });
        const sent = f.state.rpcCalls.length + f.state.applied.length + (f.state.writes - writesBefore);
        const queued = D2.pendingInfo().count;
        return { ok: sent === 0 && queued >= 1 && D2.state.students[0].name === 'اتغير أوفلاين', detail: JSON.stringify({ sent, queued }) };
      });

      await run('I105', 'a cold open from the snapshot re-applies the pending queue instead of hiding it', async () => {
        const { f, s2, D2 } = await freshD();
        f.state.failWrites = true;
        D2.state.students[0].name = 'اسم معلّق';
        await D2.commitQueued();
        f.state.failWrites = false;
        const rec = { uid: 'u-1', role: 'admin', me: { role: 'admin' }, at: '2026-01-01T00:00:00Z', dataVersion: 7, counts: {},
          data: { version: 7, students: [{ id: 'S1', name: 'الاسم القديم', grade: 'أولى ثانوي', active: true }], meetings: [], attendance: [], servants: [], auditLog: [], outreach: [], settings: {} } };
        /* النت لسه مقطوع أثناء الفتح: المعلّق يظهر، وما يترفعش */
        f.state.failWrites = true;
        await D2.initFromSnapshot(rec, { afterLoad: null, dataVersion: 7 });
        f.state.failWrites = false;
        const shown = D2.state.students.find(s => s.id === 'S1');
        const info = D2.getInitInfo() || {};
        return { ok: !!shown && shown.name === 'اسم معلّق' && D2.pendingInfo().count === 1 && D2.state.version === 7 && info.source === 'snapshot',
                 detail: JSON.stringify({ name: shown && shown.name, pending: D2.pendingInfo().count, version: D2.state.version, source: info.source }) };
      });

      await run('I104', 'deleting the legacy queue from settings removes it and its copies, and nothing else', async () => {
        const { s2, D2, K } = await freshD();
        s2.localStorage.setItem('kt-pending-writes-v1', JSON.stringify({ at: '2026-01-01T00:00:00Z', ops: [stu('S-LEG')] }));
        s2.localStorage.setItem('kt-pending-writes-v1:corrupt:2026-01-01', '{ قديم تالف');
        /* حاجة الحساب الحالي لازم تفضل مكانها */
        s2.localStorage.setItem(K, JSON.stringify({ at: '2026-01-02T00:00:00Z', ops: [stu('S-KEEP')] }));
        const before = { legacy: !!s2.localStorage.getItem('kt-pending-writes-v1'), copy: !!s2.localStorage.getItem('kt-pending-writes-v1:corrupt:2026-01-01'), mine: !!s2.localStorage.getItem(K) };
        const gone = D2.clearLegacyQueue();
        const after = { legacy: !!s2.localStorage.getItem('kt-pending-writes-v1'), copy: !!s2.localStorage.getItem('kt-pending-writes-v1:corrupt:2026-01-01'), mine: !!s2.localStorage.getItem(K) };
        return { ok: before.legacy && before.copy && before.mine && gone.hadRaw === true && gone.copies === 1
                     && !after.legacy && !after.copy && after.mine,
                 detail: JSON.stringify({ gone, after }) };
      });

      await run('I99', 'legacy corrupt copies are reachable even with no legacy queue left', async () => {
        const { s2, D2 } = await freshD();
        s2.localStorage.setItem('kt-pending-writes-v1:corrupt:2026-01-01', '{ قديم تالف');
        const seen = D2.pendingInfo().legacy;
        const keys = D2.legacyCorruptKeys();
        const raw = keys.length ? D2.readCorrupt(keys[0]) : null;
        return { ok: !!seen && seen.count === 0 && seen.copies === 1 && keys.length === 1 && raw === '{ قديم تالف', detail: JSON.stringify({ seen, keys: keys.length }) };
      });

      await run('I3', 'replay is idempotent (same row, same value)', async () => {
        await D.commitQueued();
        const first = fake.tables.students.length;
        D.state.students.find(s => s.id === 'S2').name = 'مريم';
        await D.commitQueued();
        await D.commitQueued();
        return eq(fake.tables.students.length, first, 'row count after a repeated commit');
      });

  /* ============================================================ snapshot (stage 1) */
  {
    const snapSb = makeSandbox({});
    load(snapSb, 'db.js');
    const K = snapSb.KTDB;
    const store = new Map();
    K.__setSnapshotStore({ get: async k => (store.has(k) ? store.get(k) : null), set: async (k, v) => { store.set(k, v); } });
    const rec = (uid, role, extra) => Object.assign({ uid, role, me: { role }, at: '2026-01-01T00:00:00Z', appVersion: 'v1', dataVersion: 7, counts: {}, data: { version: 7, students: [{ id: 'S1', name: 'أحمد' }], meetings: [], attendance: [], servants: [], auditLog: [], outreach: [], settings: {} } }, extra || {});

    r.check('I100', 'the client strip lists and the server function agree in both directions', () => {
      const sql = read('supabase/schema.sql');
      const grab = name => {
        const m = new RegExp(name + "\\s+text\\[\\]\\s*:=\\s*array\\[([\\s\\S]*?)\\]", 'm').exec(sql);
        return m ? (m[1].match(/'([^']+)'/g) || []).map(x => x.replace(/'/g, '')) : null;
      };
      /* القايمة بقت في kt__hidden_fields (0015)، والتعريف الواحد هو اللي بيتقارن — مش نسخة تانية */
      const hiddenStudents = (() => {
        const m = /p_tbl = 'kt_students' then array\[([\s\S]*?)\]/.exec(sql);
        return m ? (m[1].match(/'([^']+)'/g) || []).map(x => x.replace(/'/g, '')) : null;
      })();
      const serverStrip = hiddenStudents || grab('strip_student'), serverSettings = grab('settings_read');
      const clientStrip = Array.from(K.SERVANT_STRIP_FIELDS), clientSettings = Array.from(K.SERVANT_SETTINGS_KEYS);
      const diff = (a, b) => a.filter(x => !b.includes(x)).concat(b.filter(x => !a.includes(x)));
      if (!serverStrip || !serverSettings) return { ok: false, detail: 'could not read the student hidden list (kt__hidden_fields) / settings_read from supabase/schema.sql' };
      const d1 = diff(clientStrip, serverStrip), d2 = diff(clientSettings, serverSettings);
      return { ok: !d1.length && !d2.length, detail: JSON.stringify({ strip: d1, settings: d2 }) };
    });

    const runS = async (id, label, fn) => {
      let ok = false, detail = '';
      try { const res = await fn(); if (res && typeof res === 'object') { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
      r.results.push({ id, label, ok, detail });
    };

    await runS('I112', 'a fake id, a duplicate id or a null settings is not a usable snapshot', async () => {
      const row = id => ({ id, name: 'صف' });
      const cases = [
        ['empty id', { version: 7, students: [row('')], meetings: [], attendance: [], servants: [], settings: {} }],
        ['object id', { version: 7, students: [row({})], meetings: [], attendance: [], servants: [], settings: {} }],
        ['false id', { version: 7, students: [row(false)], meetings: [], attendance: [], servants: [], settings: {} }],
        ['duplicate ids', { version: 7, students: [row('S1'), row('S1')], meetings: [], attendance: [], servants: [], settings: {} }],
        ['null settings', { version: 7, students: [row('S1')], meetings: [], attendance: [], servants: [], settings: null }],
      ];
      const out = [];
      for (const [label, data] of cases) {
        store.clear();
        await K.snapshotSave(rec('u-5', 'admin'));
        await K.snapshotSave(rec('u-5', 'admin', { at: '2026-01-02T00:00:00Z' }));
        store.set('snapshot:u-5', rec('u-5', 'admin', { at: '2026-01-03T00:00:00Z', data }));
        const got = await K.snapshotLoad('u-5');
        out.push({ label, which: got.which });
      }
      return { ok: out.every(x => x.which === 'prev'), detail: JSON.stringify(out) };
    });

    await runS('I109', 'element-level corruption and a bad data version both fall back to the previous snapshot', async () => {
      const bad = [
        ['a null element', { version: 7, students: [null], meetings: [], attendance: [], servants: [], settings: {} }, 7],
        ['a row without id', { version: 7, students: [{ name: 'بلا معرّف' }], meetings: [], attendance: [], servants: [], settings: {} }, 7],
        ['a bad dataVersion', { version: 7, students: [{ id: 'S1' }], meetings: [], attendance: [], servants: [], settings: {} }, 5],
      ];
      const out = [];
      for (const [label, data, dv] of bad) {
        store.clear();
        await K.snapshotSave(rec('u-8', 'admin'));
        await K.snapshotSave(rec('u-8', 'admin', { at: '2026-01-02T00:00:00Z' }));
        store.set('snapshot:u-8', rec('u-8', 'admin', { at: '2026-01-03T00:00:00Z', dataVersion: dv, data }));
        const got = await K.snapshotLoad('u-8');
        out.push({ label, which: got.which });
      }
      return { ok: out.every(x => x.which === 'prev'), detail: JSON.stringify(out) };
    });

    await runS('I111', 'a role change whose previous copy cannot be cleared fails the save instead of leaking', async () => {
      store.clear();
      await K.snapshotSave(rec('u-6', 'admin'));
      const realSet = store.set.bind(store);
      const failing = { get: async k => (store.has(k) ? store.get(k) : null), set: async (k, v) => { if (String(k).indexOf(':prev') > 0) throw new Error('QuotaExceededError'); return realSet(k, v); } };
      K.__setSnapshotStore(failing);
      let r;
      try { r = await K.snapshotSave(rec('u-6', 'servant', { at: '2026-01-02T00:00:00Z' })); }
      finally { K.__setSnapshotStore({ get: async k => (store.has(k) ? store.get(k) : null), set: async (k, v) => realSet(k, v) }); }
      const cur = store.get('snapshot:u-6');
      return { ok: r && r.ok === false && r.reason === 'prev-not-cleared' && cur && cur.role === 'admin', detail: JSON.stringify({ r, keptRole: cur && cur.role }) };
    });

    await runS('I108', 'a role change drops the previous snapshot instead of keeping the old role data', async () => {
      store.clear();
      await K.snapshotSave(rec('u-7', 'admin', { data: { version: 7, students: [{ id: 'S1', name: 'أحمد', examToken: 'TKN', photo: 'p', address: 'a' }], meetings: [], attendance: [], servants: [], auditLog: [], outreach: [], settings: {} } }));
      await K.snapshotSave(rec('u-7', 'servant', { at: '2026-01-02T00:00:00Z' }));
      store.delete('snapshot:u-7');                    /* الحالي ضاع: الاحتياطي هو اللي هيتقرا */
      const got = await K.snapshotLoad('u-7');
      return { ok: !got.rec, detail: JSON.stringify({ which: got.which, role: got.rec && got.rec.role }) };
    });

    await runS('I479', 'a servant snapshot carries no member photo at all, and stays under the cap at the member limit', async () => {
      store.clear();
      /* ٤٥٬٠٠٠ = سقف الصورة في face-crop.js، و٦٣ = أقصى عدد مخدومين في الدفعة. اللقطة دي
         مالهاش صورة خالص (الصورة بتتجاب عند الضغط)، فالفحص ده بيصرخ أول واحد لو حد رجّع
         photo لقايمة الحجب أو ضافها للسجل. الحجم مع الصور كان ٣٫٧٩ م.ب مقابل سقف ٤ م.ب،
         يعني الفرق مش كبير: من غير الفحص ده، رجوع الصورة بيعدّي هادي لحد ما اللقطة ترفض. */
      const CAP = 45000, N = 63;
      const students = [];
      for (let i = 0; i < N; i++) students.push({ id: 'S' + i, name: 'مخدوم ' + i, grade: 'أولى ثانوي', phone: '0100000' + i, address: 'عنوان ' + i, notes: 'ملاحظة ' + i, examToken: 'T' + i, photo: 'data:image/jpeg;base64,' + 'A'.repeat(CAP) });
      const attendance = [];
      for (let i = 0; i < 3000; i++) attendance.push({ id: 'A' + i, studentId: 'S' + (i % N), meetingId: 'M' + (i % 60), status: 'present', at: '2026-01-01T00:00:00Z' });
      const data = { version: 7, students, meetings: [], attendance, servants: [], auditLog: [], outreach: [], settings: {} };
      const stripped = K.stripForRole('servant', data);
      const carrying = stripped.students.filter(x => Object.prototype.hasOwnProperty.call(x, 'photo')).length;
      const bytes = JSON.stringify(stripped).length;
      const saved = await K.snapshotSave(rec('u-10', 'servant', { data: stripped }));
      const cur = store.get('snapshot:u-10');
      const onDisk = cur ? JSON.stringify(cur.data).length : 0;
      return { ok: carrying === 0 && bytes < 4 * 1024 * 1024 && saved && saved.ok === true && onDisk === bytes, detail: JSON.stringify({ carrying, bytes, onDisk, saved }) };
    });

    await runS('I106', 'a current snapshot with a corrupt shape falls back to the healthy previous one', async () => {
      store.clear();
      await K.snapshotSave(rec('u-9', 'admin'));
      await K.snapshotSave(rec('u-9', 'admin', { at: '2026-01-02T00:00:00Z' }));
      store.set('snapshot:u-9', rec('u-9', 'admin', { at: '2026-01-03T00:00:00Z', data: { students: 'not-an-array' } }));
      const got = await K.snapshotLoad('u-9');
      return { ok: got.which === 'prev' && got.rec.at === '2026-01-01T00:00:00Z', detail: JSON.stringify({ which: got.which, at: got.rec && got.rec.at }) };
    });

    await runS('I101', 'a snapshot is bound to its account, keeps a previous copy, and is capped', async () => {
        store.clear();
        const a = await K.snapshotSave(rec('u-1', 'servant'));
        const b = await K.snapshotSave(rec('u-1', 'servant', { at: '2026-01-02T00:00:00Z' }));
        const cur = await K.snapshotLoad('u-1');
        store.delete('snapshot:u-1');
        const prev = await K.snapshotLoad('u-1');
        /* حساب تاني ما يشوفش لقطة غيره، ولقطة بدور غلط ما تتقبلش */
        const other = await K.snapshotLoad('u-2');
        const big = await K.snapshotSave(rec('u-3', 'servant', { data: { students: [{ id: 'X', name: 'x'.repeat(5 * 1024 * 1024) }] } }));
        return { ok: a.ok && b.ok && cur.which === 'current' && prev.which === 'prev' && prev.rec.at === '2026-01-01T00:00:00Z'
                     && !other.rec && big.ok === false && big.reason === 'too-big',
                 detail: JSON.stringify({ cur: cur.which, prev: prev.which, prevAt: prev.rec && prev.rec.at, other: !!other.rec, big: big.reason }) };
      });

      await runS('I101', 'a servant snapshot carries none of the stripped fields, and an admin one keeps them', async () => {
        const raw = { students: [{ id: 'S1', name: 'أحمد', grade: 'أولى', examToken: 'TKN', photo: 'data:image', address: 'ش', notes: 'ملاحظة', additionalPhones: ['1'], legacyPhone: '2', legacyPhoneOwner: '3', birthDateLegacy: '4' }], settings: { followupTemplate: 'x', secretKey: 'y' } };
        const srv = K.stripForRole('servant', raw), adm = K.stripForRole('admin', raw);
        const flat = JSON.stringify(srv);
        const leaked = K.SERVANT_STRIP_FIELDS.filter(f => flat.includes('"' + f + '"') || flat.includes(f + '"'));
        const keptForAdmin = K.SERVANT_STRIP_FIELDS.every(f => JSON.stringify(adm).includes('"' + f + '"'));
        const settingsLeak = Object.keys(srv.settings).filter(k => !K.SERVANT_SETTINGS_KEYS.includes(k));
        return { ok: !leaked.length && keptForAdmin && !settingsLeak.length, detail: JSON.stringify({ leaked, keptForAdmin, settingsLeak }) };
    });
  }

  /* ============================================================ backup / restore
     السيرفر (kt__apply) بيختم صفوف kt_auditlog و kt_outreach (وكذلك الحضور لما الحالة تتغيّر)
     بحقول recordedBy / recordedByUid / recordedAt. النسخة الاحتياطية مش فيها الختم الجديد،
     فمقارنة المحتوى بعد الكتابة كانت بترفض كل استعادة فيها سجلات تدقيق أو تواصل. */
  {
    function backupEnv() {
      const store = {
        version: 7,
        servants: [{ id: 'V1', name: 'خادم أول', active: true }],
        students: [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true }],
        meetings: [{
          id: 'W-1', date: '2026-12-01', slot: '2026-12-01', name: 'اجتماع الخدمة', grade: '', type: 'weekly',
          status: 'completed', lifecycle: 'completed', finalizedAt: '2026-12-01T10:00:00Z',
          distributionApprovedAt: '2026-12-01T09:00:00Z', segments: [], classAssignments: [],
        }],
        attendance: [],
        auditLog: [{ id: 'AU-1', eventType: 'finalized', actor: 'أمين الخدمة', meetingId: 'W-1', timestamp: '2026-12-01T10:00:00Z' }],
        outreach: [{ id: 'OU-1', studentId: 'S1', status: 'sent', at: '2026-12-01T10:00:00Z' }],
        settings: { groupSent: true },
      };
      const meta = {};
      const flags = { stamp: true, corrupt: false };
      const clone = v => JSON.parse(JSON.stringify(v));
      const stamped = rows => rows.map(r => flags.stamp
        ? { ...r, recordedBy: 'ا.ابانوب اسحق', recordedByUid: 'u-1', recordedAt: '2026-12-19T11:33:53Z' }
        : { ...r });
      const D = {
        state: store,
        async snapshotPersisted() { return { data: clone(store), meta: { migration: { status: 'complete', at: '2026-12-01T00:00:00Z' } } }; },
        async readAll() { return clone(store); },
        async replaceAll(d, meta, opts) {
          store.servants = clone(d.servants || []);
          store.students = clone(d.students || []);
          if (flags.corrupt && store.students[0]) store.students[0].name = 'اسم غلط';
          store.meetings = clone(d.meetings || []);
          store.attendance = stamped(clone(d.attendance || []));
          /* REV-164: السجل ملحق — ما بيتمسحش وما بيتستبدلش بسجلات الملف، وبيتضاف له سطر
             الاستعادة لو الجهة اللي بتستدعي كتبته. نفس اللي writeFull بيعمله. */
          const e = opts && opts.restore && opts.restore.entry;
          if (e) { const cp = stamped([clone(e)])[0]; const i = store.auditLog.findIndex(r => r && r.id === cp.id); if (i >= 0) store.auditLog[i] = cp; else store.auditLog.push(cp); }
          store.outreach = stamped(clone(d.outreach || []));
          store.settings = clone(d.settings || {});
          return { students: store.students.length, auditLog: store.auditLog.length };
        },
      };
      const DB = {
        DB_NAME: 'fake', DB_VERSION: 3,
        setMeta: async (k, v) => { meta[k] = clone(v); },
        getMeta: async k => (Object.prototype.hasOwnProperty.call(meta, k) ? clone(meta[k]) : undefined),
        getMetaAnywhere: async k => (Object.prototype.hasOwnProperty.call(meta, k) ? clone(meta[k]) : undefined),
      };
      const sb = makeSandbox({ KTData: D, KTDB: DB, migrate: d => d, KTManager: null, KTMeeting: null });
      load(sb, 'backup-service.js');
      return { sb, B: sb.KTBackup, D, DB, store, meta, flags };
    }

    await run('I45', 'a restore of a backup with audit rows survives a server that stamps them', async () => {
      const env = backupEnv();
      const backup = await env.B.createBackup();
      const parsed = env.B.parseText(JSON.stringify(backup));
      if (!parsed.ok) return { ok: false, detail: 'parse: ' + parsed.error };
      let res = null, err = null;
      try { res = await env.B.restore(parsed); } catch (e) { err = e; }
      /* REV-164: السجل ملحق — سطر الجهاز بيفضل، وسطر الاستعادة بيتضاف. الملف ما بيعيدش كتابته. */
      const kept = env.store.auditLog.find(r => r && r.id === 'AU-1') || {};
      const restoreLine = env.store.auditLog.find(r => r && r.eventType === 'restore') || {};
      return {
        ok: !err && !!res && res.verified === true && env.store.auditLog.length === 2 && !!kept.id && !!restoreLine.id,
        detail: JSON.stringify({ err: err && err.message, verified: res && res.verified, keptDeviceRow: !!kept.id, restoreLine: restoreLine.id || null, len: env.store.auditLog.length }),
      };
    });

    await run('I45', 'the stamp-only sentence cannot come out of a diff that is only the log line the restore appended', async () => {
      const env = backupEnv();
      const backup = await env.B.createBackup();
      const parsed = env.B.parseText(JSON.stringify(backup));
      if (!parsed.ok) return { ok: false, detail: 'parse: ' + parsed.error };
      const messages = [];
      let res = null;
      try { res = await env.B.restore(parsed); } catch (e) { messages.push(String(e.message)); if (e.cause) messages.push(String(e.cause.message)); }
      /* الفرق الوحيد المسموح: ختم السيرفر. المقارنة الصارمة لازم تلاقيه (وإلا الاختبار مش حاسس)،
         ومقارنة السيرفر لازم تتجاهله، والرسالة اللي شافها المستخدم ما ينفعش تطلع. */
      const strictDiff = env.B.diffParts(env.store, parsed.data);
      const serverDiff = env.B.diffParts(env.store, parsed.data, { server: true });
      const seen = messages.join(' | ');
      const forbidden = /فشلت الاستعادة|تعذر التحقق|أُعيدت نسخة الأمان|أقسام مختلفة/.test(seen);
      return {
        ok: !messages.length && !!res && res.verified === true
          /* الاتنين لازم يبانوا مع بعض: diffParts لوحده لسه بيقول إن auditLog مختلف
             (السجل ملحق)، والاستعادة نجحت لأن التحقق بتاعها هو اللي بيستثنيه ويطلب
             سطر واحد بالمُعرّف بتاعه. لو حد شال الاستثناء من التحقق، res.verified مش هتتحقق. */
          && strictDiff.join(',') === 'auditLog,outreach' && serverDiff.indexOf('auditLog') >= 0
          && (env.store.auditLog || []).filter(r => r && r.eventType === 'restore').length === 1
          && !forbidden,
        detail: JSON.stringify({ threw: seen.slice(0, 80), strictDiff, serverDiff, verified: res && res.verified }),
      };
    });

    await run('I45', 'a real content difference after the write is still refused', async () => {
      const env = backupEnv();
      const backup = await env.B.createBackup();
      const parsed = env.B.parseText(JSON.stringify(backup));
      if (!parsed.ok) return { ok: false, detail: 'parse: ' + parsed.error };
      env.flags.corrupt = true;
      let err = null;
      try { await env.B.restore(parsed); } catch (e) { err = e; }
      const cause = err && err.cause ? String(err.cause.message) : '';
      const latin = /auditLog|outreach|students|attendance|servants|meetings|settings/.test(cause);
      return {
        ok: !!err && /فرق/.test(cause) && /المخدومون|الاجتماعات|سجلات الحضور|سجل التدقيق|سجل التواصل|الإعدادات|الخدام/.test(cause) && !latin,
        detail: (err ? String(err.message).slice(0, 100) : 'restore passed a corrupted write') + ' | cause: ' + cause.slice(0, 80),
      };
    });

    await run('I45', 'a safety backup that did not land stops the restore instead of lying', async () => {
      const env = backupEnv();
      env.DB.setMeta = async () => { };                       /* كتابة بتضيع في صمت */
      let err = null;
      try { await env.B.createSafetyBackup('before-restore'); } catch (e) { err = e; }
      return { ok: !!err && /تعذر حفظ نسخة الأمان/.test(String(err.message)), detail: err ? String(err.message).slice(0, 80) : 'silent failure passed' };
    });

    /* FIX-060 التالي: نسخة الأمان اللي بتتعمل قبل الترقية لازم ترجّع الصفوف والحالات
       بالظبط. النسخة اللي مش متجرب استعادتها مش شبكة أمان. */
    await run('I283', 'the pre-promotion safety backup brings back the exact grades and states', async () => {
      const env = backupEnv();
      env.store.students = [
        { id: 'S1', name: 'كيرلس', grade: 'أولى ثانوي', active: true },
        { id: 'S2', name: 'مريم', grade: 'تالتة ثانوي', active: true },
        { id: 'S3', name: 'مينا', grade: 'تانية ثانوي', active: false },
      ];
      const before = JSON.parse(JSON.stringify(env.store.students));
      const rec = await env.B.createSafetyBackup('before-promotion');
      /* ترقية جرت: أولى طلعت تانية، وتالتة اتخرج */
      env.store.students = [
        { id: 'S1', name: 'كيرلس', grade: 'تانية ثانوي', active: true },
        { id: 'S2', name: 'مريم', grade: 'تالتة ثانوي', status: 'graduated', graduatedAt: '2026-12-24T12:00:00Z', promotionYear: '2027', active: false },
        { id: 'S3', name: 'مينا', grade: 'تانية ثانوي', active: false },
      ];
      const parsed = env.B.parseText(JSON.stringify(rec.backup));
      if (!parsed.ok) return { ok: false, detail: 'parse: ' + parsed.error };
      let err = null, res = null;
      try { res = await env.B.restore(parsed, { safety: rec }); } catch (e) { err = e; }
      const pick = list => list.map(s => ({ id: s.id, grade: s.grade || '', active: s.active !== false, status: s.status || '' }));
      const after = pick(env.store.students), want = pick(before);
      return {
        ok: !err && JSON.stringify(after) === JSON.stringify(want) && !!res && res.verified === true,
        detail: JSON.stringify({ err: err ? String(err.message).slice(0, 60) : '', after, want, verified: res && res.verified }),
      };
    });

    await run('I45', 'the safety backup is read from where it is written, cloud only as a fallback', async () => {
      const env = backupEnv();
      const local = { createdAt: '2026-12-19T11:33:00Z', reason: 'before-restore', backup: { data: {} } };
      const cloud = { createdAt: '2026-11-29T01:10:00Z', reason: 'before-restore', backup: { data: {} } };
      const store = { local: local, cloud: cloud };
      env.DB.getMeta = async () => store.local;
      env.DB.getMetaAnywhere = async () => (store.local !== undefined ? store.local : store.cloud);
      const a = await env.B.getSafetyBackup();
      store.local = undefined;
      const b = await env.B.getSafetyBackup();
      return { ok: !!a && a.createdAt === local.createdAt && !!b && b.createdAt === cloud.createdAt, detail: JSON.stringify({ a: a && a.createdAt, b: b && b.createdAt }) };
    });

    await run('I45', 'the server stamp is ignored, the rest of the record is not', async () => {
      const env = backupEnv();
      const a = { auditLog: [{ id: 'A', eventType: 'x', actor: 'y', timestamp: 't', recordedBy: 'one' }] };
      const b = { auditLog: [{ id: 'A', eventType: 'x', actor: 'y', timestamp: 't', recordedBy: 'two' }] };
      const c = { auditLog: [{ id: 'A', eventType: 'z', actor: 'y', timestamp: 't', recordedBy: 'one' }] };
      const same = env.B.diffParts(a, b, { server: true }).length === 0;
      const differs = env.B.diffParts(a, c, { server: true }).length === 1;
      const strict = env.B.diffParts(a, b).length === 1;
      return { ok: same && differs && strict, detail: JSON.stringify({ same, differs, strict }) };
    });
  }

      /* ========================================================== qr payload */
      {
        const qsb = makeSandbox({ KTData: { state: { students: [], meetings: [], attendance: [] } } });
        load(qsb, 'cards-render.js');   /* الصفحة بتحمّله قبل qr-attendance.js، والحمولة بقت فيه */
        load(qsb, 'qr-attendance.js');
        const Q = qsb.KTQR;
        const withToken = { id: 'S-1', name: 'أحمد', examToken: 'AbCdEfGhIjKlMnOpQrStUv' };
        const legacy = { id: 'S-2', name: 'مريم' };

        await run('I12', 'payload for a student with a token is the student page URL, and it names the student', () => {
          const p = Q.payload(withToken);
          const want = 'https://app.test/student.html#t=AbCdEfGhIjKlMnOpQrStUv&s=' + withToken.id;
          return { ok: p === want, detail: p };
        });

        await run('I12', 'payload falls back to KT1:<id> without a token', () => eq(Q.payload(legacy), 'KT1:S-2', 'payload'));

        await run('I12', 'parse reads the token back', () => {
          const p = Q.parse(Q.payload(withToken));
          return eq(p && p.token, 'AbCdEfGhIjKlMnOpQrStUv', 'token');
        });

        await run('I12', 'parse still accepts the legacy payload', () => {
          const p = Q.parse('KT1:S-2');
          return eq(p && p.id, 'S-2', 'id');
        });

        await run('I12', 'parse rejects anything else', () => {
          return { ok: Q.parse('https://evil.test/x') === null && Q.parse('KT1:') === null && Q.parse('') === null, detail: 'accepted garbage' };
        });

        await run('I12', 'token with an illegal character is not printed as a page URL', () => {
          const bad = { id: 'S-3', examToken: 'short' };
          return eq(Q.payload(bad), 'KT1:S-3', 'fallback');
        });
      }

      /* ========================================================== birthday */
      {
        const bsb = makeSandbox({});
        load(bsb, 'birthday-service.js');
        const B = bsb.KTBirthday;

        await run('I27', 'birthday classify: ISO stays ISO', () => {
          const c = B.classify('2010-05-13', '2026-12-18');
          return eq(c.kind, 'iso', 'kind');
        });

        await run('I27', 'birthday classify: an incomplete legacy value is not guessed', () => {
          const c = B.classify('5/25', '2026-12-18');
          return { ok: c.kind !== 'iso' && String(c.text || '').includes('5/25'), detail: JSON.stringify(c) };
        });

        await run('I27', 'birthday validateInput rejects an impossible date', () => {
          const v = B.validateInput('2010-02-31', '2026-12-18');
          return falsy(v.ok, JSON.stringify(v));
        });
      }

      /* ========================================================== contacts */
      {
        const csb = makeSandbox({});
        load(csb, 'contacts.js');
        const C = csb.KTContacts;

        await run('I27', 'phone normalisation accepts an Egyptian mobile', () => {
          return truthy(C.isValidMobile && C.isValidMobile(C.waNumber ? C.waNumber('01012345678') : '201012345678'), 'not valid');
        });

        await run('I27', 'migrateStudent is idempotent', () => {
          const s = { id: 'S1', name: 'x', phone: '01012345678', phoneOwner: 'المخدوم' };
          C.migrateStudent(s);
          const a = JSON.stringify(s);
          C.migrateStudent(s);
          return eq(JSON.stringify(s), a, 'second migration changed the record');
        });
      }

      /* ========================================================== roles scope */
      {
        const rsb = makeSandbox({
          MutationObserver: class { observe() {} disconnect() {} },
          KTDB: { setRole() {} },
          KTMeeting: { attendanceGate: () => ({ editable: true }) },
        });
        load(rsb, 'roles.js');
        const R = rsb.KTRole;
        const mClass = () => ({ segments: [{ servantId: 'V1' }], classAssignments: [{ servantId: 'V1', grade: 'أولى ثانوي' }, { servantId: 'V2', grade: 'تانية ثانوي' }] });

        await run('I29', 'admin scope is every grade', () => {
          R.set({ role: 'admin' });
          return eq(R.scopeGrades({ classAssignments: [] }).length, 3, 'grades');
        });

        R.set({ role: 'servant', servantId: 'V1' });

        await run('I29', 'assigned classes limit a servant to those grades', () =>
          eq(R.scopeGrades(mClass()).join(','), 'أولى ثانوي', 'scope'));

        await run('I29', 'canSee matches the server grade test', () => {
          const m = mClass();
          return { ok: R.canSee(m, { grade: 'أولى ثانوي' }) === true && R.canSee(m, { grade: 'تانية ثانوي' }) === false, detail: 'canSee mismatch' };
        });

        await run('I29', 'a segment with no class assignments covers every grade', () =>
          eq(R.scopeGrades({ segments: [{ servantId: 'V1' }], classAssignments: [] }).length, 3, 'scope'));

        await run('I29', 'a meeting that does not involve the servant gives no scope', () => {
          const m = { segments: [{ servantId: 'V2' }], classAssignments: [{ servantId: 'V2', grade: 'تانية ثانوي' }] };
          return { ok: R.scopeGrades(m).length === 0 && R.canSee(m, { grade: 'تانية ثانوي' }) === false && R.placedIn(m) === false, detail: 'scope leaked' };
        });

        await run('I52', 'test_admin gets admin UI scope, servant does not', () => {
          R.set({ role: 'test_admin' });
          const okAdmin = R.isAdmin() === true && R.isTestAdmin() === true && R.isServant() === false
            && R.scopeGrades({ classAssignments: [] }).length === 3;
          R.set({ role: 'servant', servantId: 'V1' });
          return { ok: okAdmin && R.isTestAdmin() === false, detail: 'test_admin scope/label wiring' };
        });

        await run('I52', 'staging hostname detection', () =>
          eq([R.isStagingHost('khedmet-staging.vercel.app'), R.isStagingHost('staging.example.com'),
              R.isStagingHost('khedmet-thanawy-cloud.vercel.app'), R.isStagingHost('example.com')].join(','),
             'true,true,false,false', 'isStagingHost'));

        await run('I53', 'export is admin/test_admin only, servant and unknown fail closed', () => {
          const seen = [];
          for (const me of [{ role: 'admin' }, { role: 'test_admin' }, { role: 'servant', servantId: 'V1' }, null]) {
            R.set(me);
            seen.push([R.canExport(), R.guardExport()].join('/'));
          }
          R.set({ role: 'servant', servantId: 'V1' });
          return eq(seen.join(','), 'true/true,true/true,false/false,false/false', 'canExport/guardExport per role');
        });

        await run('I29', 'placedIn still counts a segment assignment', () => {
          const m = { segments: [{ servantId: 'V1' }], classAssignments: [{ servantId: 'V2', grade: 'تانية ثانوي' }] };
          return { ok: R.placedIn(m) === true && R.scopeGrades(m).length === 0, detail: 'placedIn=' + R.placedIn(m) + ' scope=' + R.scopeGrades(m).length };
        });
      }

      /* ================================================== scoped complete (I49) */
      {
        const state = baseState({
          attendance: [{ id: 'A1', meetingId: 'W-2020-01-03', studentId: 'S1', status: 'present' }],
        });
        const sb = makeSandbox({ KTData: { state } });
        load(sb, 'meeting-service.js');
        const M = sb.KTMeeting;
        const m = meeting({ classAssignments: [{ servantId: 'V1', grade: 'أولى ثانوي' }, { servantId: 'V2', grade: 'تانية ثانوي' }] });
        await run('I49', 'servant complete counts only his class while others unrecorded', () => {
          const scoped = M.attendanceStats(m, state, s => s.grade === 'أولى ثانوي');
          const global = M.attendanceStats(m, state);
          return { ok: scoped.complete === true && scoped.expected === 1 && global.complete === false && global.expected === 2,
            detail: JSON.stringify({ scoped, global }) };
        });
        await run('I49', 'syncLifecycle does not stamp global completion from one servant scope', () => {
          const mm = meeting({ classAssignments: m.classAssignments });
          M.syncLifecycle(mm, state);
          return { ok: !mm.attendanceCompletedAt, detail: 'attendanceCompletedAt=' + mm.attendanceCompletedAt };
        });
      }

      /* ================================================== finish scan scope (I29)
         «إنهاء المسح» يكتب غياب طلبة نطاق الخادم بس: دفعة فيها طالب بره النطاق
         بتترفض كلها على السيرفر، فالغياب بره النطاق لازم ميتبعتش أصلًا. */
      {
        const toasts = [];
        const fstate = baseState({
          students: [
            { id: 'S1', name: 'حاضر أولى', grade: 'أولى ثانوي', active: true },
            { id: 'S2', name: 'غائب أولى', grade: 'أولى ثانوي', active: true },
            { id: 'S3', name: 'غائب تانية', grade: 'تانية ثانوي', active: true },
            { id: 'S4', name: 'غائب تالتة', grade: 'تالتة ثانوي', active: true },
            { id: 'S5', name: 'زائر تانية', grade: 'تانية ثانوي', active: true },
            { id: 'S6', name: 'معتذر أولى', grade: 'أولى ثانوي', active: true },
          ],
          meetings: [],
          attendance: [],
        });
        let curMeetingId = null;
        const fsb = makeSandbox({
          MutationObserver: class { observe() {} disconnect() {} },
          KTDB: { setRole() {} },
          KTData: { state: fstate },
          KTAttendance: { currentMeetingId: () => curMeetingId, hasPending: () => false },
          uid: p => p + '-gate-' + Math.random().toString(36).slice(2, 8),
          trySave: async () => true,
          refreshAll: () => {},
          cancelAnimationFrame: () => {},
          toast: m => toasts.push(String(m)),
        });
        load(fsb, 'meeting-service.js');
        load(fsb, 'roles.js');
        load(fsb, 'qr-attendance.js');
        const Q = fsb.KTQR, R = fsb.KTRole;
        const divided = () => meeting({
          segments: [{ id: 'G1', title: 'الدرس', servantId: 'V1' }],
          classAssignments: [{ servantId: 'V1', grade: 'أولى ثانوي' }, { servantId: 'V2', grade: 'تانية ثانوي' }],
        });
        const seedAttendance = () => {
          fstate.attendance = [
            { id: 'A1', meetingId: 'W-2020-01-03', studentId: 'S1', status: 'present' },
            { id: 'A5', meetingId: 'W-2020-01-03', studentId: 'S5', status: 'present' },
            { id: 'A6', meetingId: 'W-2020-01-03', studentId: 'S6', status: 'excused' },
          ];
        };
        const setup = (m, role) => {
          fstate.meetings = [m]; curMeetingId = m.id; seedAttendance(); toasts.length = 0;
          R.set(role);
          return m;
        };
        const ids = list => list.map(s => s.id).join(',');
        const recOf = sid => { const a = fstate.attendance.find(x => x.meetingId === 'W-2020-01-03' && x.studentId === sid); return a ? a.status : null; };

        await run('I29', 'finish scan in a class-divided meeting absents only the servant class', async () => {
          const m = setup(divided(), { role: 'servant', servantId: 'V1' });
          const plan = Q.finishPlan(m);
          const res = await Q.finishScan({ skipConfirm: true });
          return {
            ok: ids(plan.absent) === 'S2' && ids(plan.unrecordedOutOfScope) === 'S3,S4'
              && res.ok && res.absent === 1 && recOf('S2') === 'absent' && recOf('S3') === null && recOf('S4') === null,
            detail: JSON.stringify({ absent: ids(plan.absent), out: ids(plan.unrecordedOutOfScope), res }),
          };
        });

        await run('I29', 'a visitor present by QR outside the scope is counted present and untouched', async () => {
          const m = setup(divided(), { role: 'servant', servantId: 'V1' });
          const plan = Q.finishPlan(m);
          const res = await Q.finishScan({ skipConfirm: true });
          return {
            ok: ids(plan.present) === 'S1,S5' && res.present === 2 && recOf('S5') === 'present' && recOf('S6') === 'excused',
            detail: JSON.stringify({ present: ids(plan.present), res, s5: recOf('S5'), s6: recOf('S6') }),
          };
        });

        await run('I29', 'the admin finish scan absents every unrecorded student', async () => {
          const m = setup(divided(), { role: 'admin', servantId: '' });
          const plan = Q.finishPlan(m);
          const res = await Q.finishScan({ skipConfirm: true });
          return {
            ok: ids(plan.absent) === 'S2,S3,S4' && plan.unrecordedOutOfScope.length === 0
              && res.ok && res.absent === 3 && recOf('S3') === 'absent' && recOf('S5') === 'present',
            detail: JSON.stringify({ absent: ids(plan.absent), res }),
          };
        });

        await run('I29', 'a segment servant in an undivided meeting absents every grade', async () => {
          const m = setup(meeting({ segments: [{ id: 'G1', title: 'الدرس', servantId: 'V1' }], classAssignments: [] }),
            { role: 'servant', servantId: 'V1' });
          const plan = Q.finishPlan(m);
          const res = await Q.finishScan({ skipConfirm: true });
          return {
            ok: ids(plan.absent) === 'S2,S3,S4' && res.ok && res.absent === 3,
            detail: JSON.stringify({ absent: ids(plan.absent), res }),
          };
        });

        await run('I29', 'an unassigned servant absents nobody and is told why', async () => {
          const m = setup(divided(), { role: 'servant', servantId: 'V9' });
          const plan = Q.finishPlan(m);
          const res = await Q.finishScan({ skipConfirm: true });
          return {
            ok: plan.absent.length === 0 && !res.ok && res.reason === 'noscope'
              && recOf('S2') === null && toasts.some(t => t.includes('مش متوزّع على فصل')),
            detail: JSON.stringify({ absent: ids(plan.absent), res, toasts }),
          };
        });

        await run('I29', 'a locked meeting still blocks finish scan before any write', async () => {
          const m = setup(meeting({ lifecycle: 'completed', classAssignments: [{ servantId: 'V1', grade: 'أولى ثانوي' }] }),
            { role: 'servant', servantId: 'V1' });
          const res = await Q.finishScan({ skipConfirm: true });
          return {
            ok: !res.ok && res.reason === 'blocked' && recOf('S2') === null,
            detail: JSON.stringify(res),
          };
        });

        await run('I29', 'without KTRole loaded finish scan fails closed and absents nobody', async () => {
          const nstate = baseState({ meetings: [divided()], attendance: [] });
          const nsb = makeSandbox({
            KTData: { state: nstate },
            KTAttendance: { currentMeetingId: () => 'W-2020-01-03', hasPending: () => false },
            uid: p => p + '-gate',
            trySave: async () => true,
            refreshAll: () => {},
            toast: () => {},
          });
          load(nsb, 'meeting-service.js');
          load(nsb, 'qr-attendance.js');
          const plan = nsb.KTQR.finishPlan(nstate.meetings[0]);
          const res = await nsb.KTQR.finishScan({ skipConfirm: true });
          return {
            ok: plan.absent.length === 0 && !res.ok && res.reason === 'noscope' && nstate.attendance.length === 0,
            detail: JSON.stringify({ absent: ids(plan.absent), res }),
          };
        });
      }

      /* ========================================================== card geometry */
      {
        const MM = 2.834645669, CARD_W = 85.6 * MM, CARD_H = 53.98 * MM;
        const kit = {
          A: { logo: { w: 100, h: 40 } },
          newPage() { return { bg: [], fg: [], texts: [] }; },
          rect(arr, x, y, w, h, fill, stroke, lw) { arr.push({ x, y, w, h, fill, stroke, lw }); },
          addText(pg, str, o) { pg.texts.push(Object.assign({ str }, o)); },
          measure(str, font, size) { return String(str).length * size * 0.5; },
          wrapText(str) { return [String(str)]; },
        };
        const PlanPDF = { kit, COLORS: { navy: '#0D2147', gold: '#C9973A', goldDark: '#8A6212', muted: '#5C677A' }, PAGE_W: 595.28, PAGE_H: 841.89 };
        const csb = makeSandbox({ PlanPDF, KTData: { state: { students: [] } } });
        load(csb, 'qr-gen.js');
        load(csb, 'cards-render.js');   /* الرسم نفسه بقى هنا */
        load(csb, 'qr-attendance.js');
        const Q = csb.KTQR;

        await run('I21', 'a full sheet is 2 by 5 cards of 85.6 x 53.98 mm', () => {
          const students = Array.from({ length: 3 }, (_, i) => ({ id: 'S' + i, name: 'مخدوم ' + i, grade: 'أولى ثانوي', examToken: 'TokenTokenToken' + i + 'x' }));
          const layout = Q.cardsSheet(students, {});
          const front = layout.pages[0];
          const cards = front.bg.filter(r => Math.abs(r.w - (CARD_W + 5)) < 0.01 && Math.abs(r.h - (CARD_H + 5)) < 0.01);
          const ok = cards.length === 3;
          return { ok, detail: 'white card rects: ' + cards.length + ' of 3, size ' + CARD_W.toFixed(2) + 'x' + CARD_H.toFixed(2) };
        });

        await run('I21', 'the QR frame is a 92 pt box with a 2-module quiet zone', () => {
          const students = [{ id: 'S0', name: 'مخدوم', grade: 'أولى ثانوي', examToken: 'TokenTokenToken0x' }];
          const layout = Q.cardsSheet(students, {});
          const front = layout.pages[0];
          const frame = front.fg.filter(r => Math.abs(r.w - 98) < 0.01 && Math.abs(r.h - 98) < 0.01);
          const modules = front.fg.filter(r => r !== frame[0] && r.w < 10 && r.h < 10);
          const qx = frame.length ? frame[0].x + 3 : -1, qy = frame.length ? frame[0].y + 3 : -1;
          const inside = modules.every(m => m.x >= qx - 0.001 && m.y >= qy - 0.001 && m.x + m.w <= qx + 92.001 && m.y + m.h <= qy + 92.001);
          return { ok: frame.length === 1 && modules.length > 0 && inside, detail: 'frames=' + frame.length + ' modules=' + modules.length + ' inside=' + inside };
        });

        await run('I22', 'the duplex back is mirrored to sit behind its front', () => {
          const students = [{ id: 'S0', name: 'مخدوم', grade: 'أولى ثانوي', examToken: 'TokenTokenToken0x' }];
          const layout = Q.cardsSheet(students, {});
          const front = layout.pages[0], back = layout.pages[1];
          const fcard = front.bg.find(r => Math.abs(r.w - (CARD_W + 5)) < 0.01 && Math.abs(r.h - (CARD_H + 5)) < 0.01);
          const bcard = back.bg.find(r => Math.abs(r.w - (CARD_W + 5)) < 0.01 && Math.abs(r.h - (CARD_H + 5)) < 0.01);
          if (!fcard || !bcard) return { ok: false, detail: 'card rects not found' };
          const fCentre = fcard.x + fcard.w / 2, bCentre = bcard.x + bcard.w / 2;
          return near(bCentre, 595.28 - fCentre, 0.02, 'mirrored centre');
        });

        await run('I22', 'the unmirrored option puts the back in the same column', () => {
          const students = [{ id: 'S0', name: 'مخدوم', grade: 'أولى ثانوي', examToken: 'TokenTokenToken0x' }];
          const layout = Q.cardsSheet(students, { mirror: false });
          const fcard = layout.pages[0].bg.find(r => Math.abs(r.w - (CARD_W + 5)) < 0.01 && Math.abs(r.h - (CARD_H + 5)) < 0.01);
          const bcard = layout.pages[1].bg.find(r => Math.abs(r.w - (CARD_W + 5)) < 0.01 && Math.abs(r.h - (CARD_H + 5)) < 0.01);
          if (!fcard || !bcard) return { ok: false, detail: 'card rects not found' };
          return near(bcard.x + bcard.w / 2, fcard.x + fcard.w / 2, 0.02, 'unmirrored centre');
        });

        await run('I21', 'ten cards fill one page, the eleventh starts a new one', () => {
          const mk = n => Array.from({ length: n }, (_, i) => ({ id: 'S' + i, name: 'م' + i, grade: 'أولى ثانوي', examToken: 'TokenTokenToken' + String(i).padStart(2, '0') }));
          const ten = Q.cardsSheet(mk(10), {});
          const eleven = Q.cardsSheet(mk(11), {});
          const count = layout => layout.pages[0].bg.filter(r => Math.abs(r.w - (CARD_W + 5)) < 0.01 && Math.abs(r.h - (CARD_H + 5)) < 0.01).length;
          return { ok: count(ten) === 10 && count(eleven) === 10 && eleven.pages.length === 4, detail: 'ten=' + count(ten) + ' eleven-first-page=' + count(eleven) + ' pages=' + eleven.pages.length };
        });

        await run('I21', 'cards never overflow the page', () => {
          const mk = n => Array.from({ length: n }, (_, i) => ({ id: 'S' + i, name: 'م' + i, grade: 'أولى ثانوي', examToken: 'TokenTokenToken' + String(i).padStart(2, '0') }));
          const layout = Q.cardsSheet(mk(10), {});
          const out = [];
          for (const pg of layout.pages) for (const r of pg.bg) if (r.x < -1 || r.y < -1 || r.x + r.w > 596.3 || r.y + r.h > 842.9) out.push(`${r.x.toFixed(1)},${r.y.toFixed(1)} ${r.w.toFixed(1)}x${r.h.toFixed(1)}`);
          return { ok: out.length === 0, detail: out.slice(0, 3).join(' | ') };
        });
      }

        /* ---------------------------------------------- I54 account endpoint decisions */
        const { pathToFileURL } = await import('node:url');
        const RULES = await import(pathToFileURL(ROOT + '/supabase/functions/kt-admin-users/rules.js').href);

        /* حذف حساب / إنشاء أمين خدمة: القرارات النقية */
        await run('I67', 'deleting yourself is refused', () => {
          const r = RULES.canRemoveAccount({ callerUid: 'u-1', targetUserId: 'u-1', targetRole: 'admin', adminCount: 3 });
          return { ok: !r.ok && r.status === 400, detail: JSON.stringify(r) };
        });
        await run('I67', 'deleting the last admin is refused', () => {
          const r = RULES.canRemoveAccount({ callerUid: 'u-1', targetUserId: 'u-2', targetRole: 'admin', adminCount: 1 });
          return { ok: !r.ok && /آخر أمين/.test(r.error), detail: JSON.stringify(r) };
        });
        await run('I67', 'another admin can be deleted when more than one exists', () => {
          const r = RULES.canRemoveAccount({ callerUid: 'u-1', targetUserId: 'u-2', targetRole: 'admin', adminCount: 2 });
          return { ok: r.ok === true, detail: JSON.stringify(r) };
        });
        await run('I67', 'a servant account can always be deleted', () => {
          const r = RULES.canRemoveAccount({ callerUid: 'u-1', targetUserId: 'u-9', targetRole: 'servant', adminCount: 1 });
          return { ok: r.ok === true, detail: JSON.stringify(r) };
        });
        await run('I67', 'the role can never come from the request body', () => {
          const bad = RULES.validateCreateAdmin({ email: 'a@b.co', role: 'admin' });
          const bad2 = RULES.validateCreateAdmin({ email: 'a@b.co', servantId: 'V001' });
          const good = RULES.validateCreateAdmin({ email: 'a@b.co' });
          return { ok: !bad.ok && !bad2.ok && good.ok, detail: JSON.stringify({ bad, bad2, good }) };
        });
        await run('I67', 'the admin ceiling holds', () => {
          const at = RULES.canCreateAdmin(RULES.MAX_ADMINS);
          const under = RULES.canCreateAdmin(RULES.MAX_ADMINS - 1);
          return { ok: !at.ok && under.ok, detail: JSON.stringify({ max: RULES.MAX_ADMINS, at, under }) };
        });
        /* كل الشروط لازم تنجح: {ok:false} && {ok:true} بيرجّع التاني، فالدمج هنا صريح. */
        const all = (...rs) => ({ ok: rs.every(x => x.ok), detail: rs.filter(x => !x.ok).map(x => x.detail).filter(Boolean).join(' | ') });

        await run('I54', 'only an active admin profile passes the caller gate', () => {
          const refused = [null, undefined, {}, { role: 'servant', active: true }, { role: 'test_admin', active: true },
            { role: 'admin', active: false }, { role: 'admin' }, { role: 'Admin', active: true }, { role: ' admin', active: true }];
          const leaked = refused.filter(p => RULES.isAdminProfile(p));
          return all(eq(leaked.length, 0, 'profiles wrongly accepted: ' + JSON.stringify(leaked)),
            truthy(RULES.isAdminProfile({ role: 'admin', active: true }), 'the real admin profile was refused'));
        });

        await run('I54', 'invite validates the email and servant without a password', () =>
          all(eq(RULES.validateInvite({ email: 'a@b', servantId: 'V1' }).status, 400, 'bad email'),
            eq(RULES.validateInvite({ email: 'a@b.co', servantId: '' }).status, 400, 'missing servant'),
            eq(RULES.validateInvite({ email: 'a@b.co', servantId: 'test-V1' }).status, 400, 'test servant'),
            eq(RULES.validateInvite({ email: 'a'.repeat(250) + '@x.co', servantId: 'V1' }).status, 400, 'long email'),
            truthy(RULES.validateInvite({ email: ' A@B.CO ', servantId: ' V1 ' }).ok, 'good input refused'),
            eq(RULES.validateInvite({ email: ' A@B.CO ', servantId: ' V1 ' }).email, 'a@b.co', 'email normalised'),
            eq(RULES.validateInvite({ email: 'a@b.co', servantId: 'V1' }).password, undefined, 'a password slipped in')));

        await run('I54', 'the create rate limit stops at 10 per hour', () => all(
          falsy(RULES.rateLimited(9), '9 creates already limited'),
          truthy(RULES.rateLimited(10), 'the 10th create was allowed'),
          truthy(RULES.rateLimited(11), '11 creates allowed')));

        await run('I54', 'disable refuses self, a missing or malformed id, and any non-servant target', () => {
          const me = '00000000-0000-4000-8000-000000000001';
          const other = '00000000-0000-4000-8000-000000000002';
          return all(eq(RULES.validateDisable({ userId: '' }, me).status, 400, 'missing id'),
            eq(RULES.validateDisable({ userId: 'uid-x' }, me).status, 400, 'malformed id'),
            eq(RULES.validateDisable({ userId: me }, me).status, 400, 'self-disable'),
            truthy(RULES.validateDisable({ userId: other }, me).ok, 'a valid target was refused'),
            eq(RULES.validateDisable({ userId: ' ' + other + ' ' }, me).userId, other, 'trimmed id'),
            falsy(RULES.isServantProfile({ role: 'admin', active: true }), 'an admin profile passed as a servant target'),
            falsy(RULES.isServantProfile({ role: 'test_admin', active: true }), 'a test_admin profile passed as a servant target'),
            falsy(RULES.isServantProfile(null), 'a missing profile passed as a servant target'),
            truthy(RULES.isServantProfile({ role: 'servant', active: true }), 'a real servant target was refused'));
        });


  /* ============================================================ I69 the session path (Muse REV-029)
     The bug: a boot where the early pull succeeds and me() never answers built the app from
     cache on the offline branch, installed no session listener and recorded no uid — so an
     account switch in another tab reached nothing, and the admin UI stayed under a servant. */
  {
    const adminUid = '00000000-0000-4000-8000-0000000000aa';
    const servantUid = '00000000-0000-4000-8000-0000000000bb';
    const runAsync = async (id, label, fn) => {
      let ok = false, detail = '';
      try { const res = await fn(); if (res && typeof res === 'object') { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
      const row = { id, label, ok, detail }; r.results.push(row); return row;
    };
    const makeBoot = () => {
      const st = { reloads: 0, authCb: null };
      const sandbox = makeSandbox();
      sandbox.location = { href: 'https://app.test/index.html', origin: 'https://app.test', pathname: '/index.html', search: '', hash: '', replace() { st.reloads++; }, reload() { st.reloads++; } };
      sandbox.toast = () => { };
      sandbox.KTData = { init: async () => ({ ok: 1 }), setAccountScope() { }, dropPending() { } };
      sandbox.KTRole = { set() { }, isStagingHost: () => false };
      sandbox.KTDB = {
        configProblem: () => null,
        session: async () => ({ user: { id: adminUid, email: 'admin@test' }, access_token: 'tok' }),
        startWarmPull: () => { },                     /* the early pull succeeds */
        me: async () => { throw new TypeError('Failed to fetch'); },   /* me() never answers */
        onAuthState: fn => { st.authCb = fn; },
        startRealtime: () => { }, notifyChanged: () => { },
      };
      sandbox.localStorage.setItem('kt-me-cache-v1', JSON.stringify({ userId: adminUid, role: 'admin', name: 'أمين الخدمة' }));
      load(sandbox, 'cloud-auth.js');
      return {
        sandbox, st,
        boot: () => sandbox.KTData.init({}),
        fire: (ev, sess) => st.authCb && st.authCb(ev, sess),
      };
    };

    await runAsync('I69', 'the offline boot records the uid it built the app for', async () => {
      const b = makeBoot(); await b.boot();
      const got = b.sandbox.KTCloudAuth && b.sandbox.KTCloudAuth.sessionUid ? b.sandbox.KTCloudAuth.sessionUid() : '(none)';
      return eq(got, adminUid, 'uid recorded on the offline branch');
    });

    await runAsync('I69', 'the offline boot installs the session listener', async () => {
      const b = makeBoot(); await b.boot();
      return truthy(b.st.authCb, 'no session listener was installed on the offline branch');
    });

    await runAsync('I69', 'switching accounts on that page drops the old identity and reloads', async () => {
      const b = makeBoot(); await b.boot();
      const before = b.st.reloads;
      b.fire('SIGNED_IN', { user: { id: servantUid } });
      return all(
        eq(b.st.reloads, before + 1, 'the page did not reload on an account switch'),
        eq(b.sandbox.localStorage.getItem('kt-me-cache-v1'), null, 'the admin profile cache survived the switch'));
    });

    await runAsync('I69', 'INITIAL_SESSION with another account is the same check', async () => {
      const b = makeBoot(); await b.boot();
      const before = b.st.reloads;
      b.fire('INITIAL_SESSION', { user: { id: servantUid } });
      return all(
        eq(b.st.reloads, before + 1, 'INITIAL_SESSION with a different uid did not reload'),
        eq(b.sandbox.localStorage.getItem('kt-me-cache-v1'), null, 'the cached profile survived INITIAL_SESSION'));
    });

    await runAsync('I69', 'INITIAL_SESSION for the same account keeps the page as it is', async () => {
      const b = makeBoot(); await b.boot();
      const before = b.st.reloads;
      b.fire('INITIAL_SESSION', { user: { id: adminUid } });
      return all(eq(b.st.reloads, before, 'a same-account INITIAL_SESSION forced a reload'),
        eq(b.sandbox.KTCloudAuth.sessionUid(), adminUid, 'uid changed on a same-account notice'));
    });
  }


  /* ============================================================ I72 two servants, one record
     The same functions the screen calls, run for two sessions in a row: session A records a
     follow-up, session B reads it back. Nothing here is a mock of the attribution logic — the
     screen builds its record and its «سجّلها» chip from exactly these two calls. */
  {
    const sb = makeSandbox({});
    load(sb, 'birthday-service.js');
    load(sb, 'outreach-service.js');
    const B = sb.KTBirthday, O = sb.KTOutreach;
    /* رقم واتساب صالح: الحالة بتتقرأ من طبقة التواصل، ومش موضوع الاختبار ده */
    sb.KTContacts = { channelStatus: () => ({ status: 'valid', channel: 'whatsapp', label: 'واتساب' }), numbers: () => [] };
    const servants = [{ id: 'V1', name: 'خادم أ' }, { id: 'V2', name: 'خادم ب' }];
    const occ = '2026-12-25';
    const student = { id: 'S1', name: 'مخدوم واحد', birthDate: '2008-12-25', grade: 'أولى ثانوي', active: true };
    const state = { outreach: [], students: [student], servants, settings: {} };

    const sessionA = { servantId: 'V1', name: 'خادم أ' };   /* KTRole.get() as the signed-in account */
    const sessionB = { servantId: 'V2', name: 'خادم ب' };
    const noRow = { role: 'admin', servantId: '', name: 'أمين' };   /* an account with no servant row */

    const a = B.servantInfoOf(sessionA, servants);
    const rec = O.makeRecord(student, '', '', O.newBatchId(), 'prepared', Object.assign({ kind: B.KIND, birthdayDate: occ, birthdayAge: 18 }, a));
    state.outreach.push(rec);
    O.setStatus(rec, 'sent_confirmed');

    const runSync = (id, label, fn) => {
      let ok = false, detail = '';
      try { const res = fn(); if (res && typeof res === 'object') { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
      r.results.push({ id, label, ok, detail });
    };

    runSync('I72', 'a record carries the name of the account that made it', () =>
      all(eq(rec.servantId, 'V1', 'servantId on the record'),
        eq(rec.servantName, 'خادم أ', 'servantName on the record')));

    runSync('I72', 'the other servant sees whose record it is', () =>
      all(eq(B.recordedBy(state.outreach, 'S1', occ), 'خادم أ', 'the chip names the recorder'),
        eq(B.servantInfoOf(sessionB, servants).servantName, 'خادم ب', 'session B is attributed to itself')));

    runSync('I72', 'the second servant gets the already-recorded signal', () =>
      all(eq(B.contactStatus(state.outreach, 'S1', occ), 'confirmed', 'no already-done state for session B'),
        eq(B.recordedBy(state.outreach, 'S1', occ), 'خادم أ', 'the dialog cannot name who did it')));

    runSync('I72', 'an account with no servant row is attributed to nobody', () =>
      all(eq(B.servantInfoOf(noRow, servants).servantId, '', 'a servant id appeared for an account with no servant row'),
        eq(B.recordedBy(state.outreach, 'S1', occ), 'خادم أ', 'an old record lost its recorder')));

    runSync('I72', 'a record written before attribution still reads sensibly', () => {
      const old = O.makeRecord(student, '', '', O.newBatchId(), 'prepared', { kind: B.KIND, birthdayDate: occ, birthdayAge: 18 });
      state.outreach.push(old); O.setStatus(old, 'sent_confirmed');
      return eq(B.recordedBy(state.outreach, 'S1', occ), 'خادم أ', 'an old row without a name broke the read');
    });
  }


  /* ============================================================ I75 the badge the server prints is the badge the scanner reads
     The bug: with no exam token the client built KT1:<id> and the server built KT:<id>, and the
     scanner accepts only KT1:<id> or a student.html token link — so a printed fallback badge did
     not scan. One builder, one parser, both shared. */
  {
    const sb = makeSandbox({});
    load(sb, 'cards-render.js');
    const R = sb.KTCardsRender;
    const runSync = (id, label, fn) => {
      let ok = false, detail = '';
      try { const res = fn(); if (res && typeof res === 'object') { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
      r.results.push({ id, label, ok, detail });
    };
    const site = 'https://khedmet-thanawy.cloud.vercel.app/';
    const noToken = { id: 'S008', examToken: '' };
    const shortToken = { id: 'S009', examToken: 'short' };            /* malformed: must fall back */
    const goodToken = { id: 'S010', examToken: 'AbCdEfGhIjKlMnOp1234' };

    runSync('I75', 'a badge with no token carries the fallback payload the scanner reads', () => {
      const p = R.payloadFor(noToken, site);
      return all(eq(p, 'KT1:S008', 'fallback payload'), eq((R.parseScan(p) || {}).id, 'S008', 'the scanner cannot read it'));
    });
    runSync('I75', 'a malformed token falls back instead of printing a link the scanner refuses', () => {
      const p = R.payloadFor(shortToken, site);
      return all(eq(p, 'KT1:S009', 'malformed token was used'), eq((R.parseScan(p) || {}).id, 'S009', 'unreadable'));
    });
    runSync('I75', 'a good token becomes the student page link the scanner accepts, and it names the student', () => {
      const p = R.payloadFor(goodToken, site);
      const back = R.parseScan(p) || {};
      return all(
        eq(p, site + 'student.html#t=' + goodToken.examToken + '&s=' + goodToken.id, 'token link'),
        eq(back.token, goodToken.examToken, 'scanner token'),
        eq(back.id, goodToken.id, 'scanner id'),
      );
    });
    /* I188: الكروت المطبوعة قبل التغيير شايلة الرمز لوحده. السلسلة اللي تحت هي بالحرف اللي
       طلعها الرندرر السابق (اتأكدت بتشغيله على نفس المخدوم)، والماسح الجديد لازم يقراها. */
    runSync('I188', 'a card printed before this change still scans', () => {
      const printedBefore = site + 'student.html#t=AbCdEfGhIjKlMnOp1234';
      const p = R.parseScan(printedBefore) || {};
      return all(eq(p.token, 'AbCdEfGhIjKlMnOp1234', 'the old card no longer resolves to its token'), eq(p.id, undefined, 'the old card must not invent an id'));
    });
    runSync('I188', 'a card printed from today names both the token and the student', () => {
      const p = R.parseScan(R.payloadFor(goodToken, site)) || {};
      return all(eq(p.token, goodToken.examToken, 'token'), eq(p.id, goodToken.id, 'id'));
    });
    runSync('I75', 'the server and the client build the same string', () => {
      const src = readFileSync(ROOT + '/api/cards.js', 'utf8');
      return all(truthy(/KTCardsRender\.payloadFor\(s, SITE/.test(src), 'the server builds its own payload'),
        falsy(/'KT:'/.test(src), 'the server still builds the old KT: prefix'));
    });
  }


  /* ============================================================ I77 every printed badge decodes
     Owner's bar: the QR is the foundation — the member must scan the printed card and get into his
     own page. So this renders the real card PDF, rasterises EVERY page at 300 dpi, decodes every
     card from the image itself, parses each payload with the real scanner logic, and requires the
     full count back in sheet order. The two special cards (no token, malformed token) sit on page
     one on purpose, so their fallback badge is decoded from a real raster too. */
  {
    const runSync = (id, label, fn) => {
      let ok = false, detail = '';
      try { const res = fn(); if (res && typeof res === 'object') { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
      r.results.push({ id, label, ok, detail });
    };
    const { execFileSync } = await import('node:child_process');
    const os = await import('node:os');
    const pathmod = await import('node:path');
    const tmp = fs.mkdtempSync(pathmod.join(os.tmpdir(), 'ktqr-'));
    /* أول عشرة = الصفحة الأولى: كارنيه بلا رمز، كارنيه برمز ناقص، و٨ أصحاب رموز.
       الباقي بيملأ صفحات تانية — والفحص لازم يقراهم كلهم. */
    const students = [
      { id: 'S200', name: 'بلا رمز', examToken: '' },
      { id: 'S201', name: 'رمز ناقص', examToken: 'short' },
    ];
    for (let i = 0; i < 18; i++) students.push({ id: 'S' + (100 + i), name: 'مخدوم ' + (i + 3), examToken: 'Tok' + String(i).padStart(2, '0') + 'AbCdEfGhIjKl' });
    const PER_SHEET = 10;

    let built = null, buildErr = '';
    try {
      const rd = f => readFileSync(ROOT + '/' + f, 'utf8');
      const PDF_ASSETS = new Function(rd('pdf-assets.js') + ';return PDF_ASSETS;')();
      new Function(rd('pdf.js'))();
      const qrcodeLib = new Function(rd('qr-gen.js') + ';return typeof qrcode !== "undefined" ? qrcode : null;')();
      new Function(rd('cards-render.js'))();
      const P = globalThis.PlanPDF, R = globalThis.KTCardsRender, q = qrcodeLib || globalThis.qrcode;
      if (!P || !R || !q) throw new Error('render modules missing');
      P.setAssets(PDF_ASSETS);
      const api = R.make({
        k: P.kit, C: P.COLORS, PW: P.PAGE_W, PH: P.PAGE_H,
        matrix: text => { const c = q(0, 'M'); c.addData(text, 'Byte'); c.make(); const n = c.getModuleCount(); const rows = [];
          for (let rr = 0; rr < n; rr++) { const row = []; for (let cc = 0; cc < n; cc++) row.push(c.isDark(rr, cc)); rows.push(row); } return rows; },
        payload: st => R.payloadFor(st, 'https://app.test/'),
        PlanPDF: P,
      });
      const out = api.bytes(students);
      const file = pathmod.join(tmp, 'cards.pdf');
      fs.writeFileSync(file, Buffer.from(out.bytes));
      built = { file, R };
    } catch (e) { buildErr = e && e.message; }

    runSync('I77', 'the card PDF renders every sheet', () => built ? truthy(fs.existsSync(built.file), 'no file') : { ok: false, detail: 'build failed: ' + buildErr });

    let decoded = null, decodeErr = '', pageCount = 0;
    if (built) {
      /* الأداة الناقصة تتقال باسمها: ENOENT لوحده بيبان كأن الكود بايظ */
      const missing = [];
      for (const bin of ['pdfinfo', 'pdftoppm', 'python3']) {
        try { execFileSync('sh', ['-c', 'command -v ' + bin], { stdio: 'pipe' }); } catch (_) { missing.push(bin); }
      }
      if (!missing.length) {
        try { execFileSync('python3', ['-c', 'import PIL'], { stdio: 'pipe' }); } catch (_) { missing.push('python3-pil'); }
      }
      if (missing.length) decodeErr = 'missing tools: ' + missing.join(', ') + ' — install poppler-utils and python3-pil (see .github/workflows/gate.yml)';
      try {
        if (decodeErr) throw new Error(decodeErr);
        const pdfInfo = execFileSync('pdfinfo', [built.file], { encoding: 'utf8' });
        pageCount = Number((/Pages:\s*(\d+)/.exec(pdfInfo) || [])[1] || 0);
        execFileSync('pdftoppm', ['-r', '300', '-png', built.file, pathmod.join(tmp, 'pg')], { stdio: 'pipe' });
        const pngs = fs.readdirSync(tmp).filter(f => /^pg-.*\.png$/.test(f)).sort();
        const py = pathmod.join(tmp, 'split.py');
        fs.writeFileSync(py, [
          'import json, sys',
          'from PIL import Image',
          'mm = 300/25.4',
          'CW, CH = 85.6*mm, 53.98*mm',
          'GX, GY = 6*mm, 4*mm',
          'x0 = (210*mm - (2*CW + GX))/2',
          'y0 = (297*mm - (5*CH + 4*GY))/2',
          'out=[]',
          'for pi, path in enumerate(sys.argv[1:]):',
          '    im = Image.open(path).convert("RGBA")',
          '    for i in range(10):',
          '        col=i%2; row=i//2',
          '        cx = x0 + (1-col)*(CW+GX); cy = y0 + row*(CH+GY)',
          '        t = im.crop((int(cx)-6, int(cy)-6, int(cx+CW)+6, int(cy+CH)+6))',
          '        p = "%s/p%d_t%d.raw" % (sys.argv[0].rsplit("/",1)[0], pi+1, i)',
          '        open(p,"wb").write(t.tobytes())',
          '        out.append({"page":pi+1,"i":i,"w":t.size[0],"h":t.size[1],"path":p})',
          'print(json.dumps(out))',
        ].join('\n'));
        const tiles = JSON.parse(execFileSync('python3', [py, ...pngs.map(f => pathmod.join(tmp, f))], { encoding: 'utf8' }));
        const jsQR = (await import(pathmod.join(ROOT, 'jsqr.js'))).default || (await import(pathmod.join(ROOT, 'jsqr.js')));
        decoded = tiles.map(t => {
          const buf = fs.readFileSync(t.path);
          const data = new Uint8ClampedArray(buf.buffer, buf.byteOffset, buf.length);
          const res = jsQR(data, t.w, t.h, { inversionAttempts: 'attemptBoth' });
          return { page: t.page, i: t.i, text: res && res.data ? res.data : null };
        });
      } catch (e) { decodeErr = e && e.message; }
    }

    runSync('I77', 'the sheet really does span more than one page', () =>
      truthy(pageCount >= 4 && students.length > PER_SHEET, 'the fixture no longer reaches a later page (' + pageCount + ' pages)'));

    runSync('I77', 'the 20-card fixture across two sheets: every card on every front page decodes', () => {
      if (!decoded) return { ok: false, detail: 'decode failed: ' + (decodeErr || buildErr) };
      /* الكروت على الصفحات الفردية (وش)، والصفحات الزوجية ضهر مالهوش كود */
      const fronts = decoded.filter(d => d.page % 2 === 1);
      const got = fronts.filter(d => d.text).length;
      const perPage = {};
      fronts.forEach(d => { perPage[d.page] = (perPage[d.page] || 0) + (d.text ? 1 : 0); });
      return { ok: got === students.length, detail: 'decoded ' + got + ' of ' + students.length + ' — per front page ' + JSON.stringify(perPage) };
    });

    runSync('I77', 'every decoded fixture payload parses, in sheet order', () => {
      if (!decoded || !built) return { ok: false, detail: 'nothing decoded' };
      const fronts = decoded.filter(d => d.page % 2 === 1).sort((a, b) => (a.page - b.page) || (a.i - b.i));
      const parsed = fronts.filter(d => d.text).map(d => built.R.parseScan(d.text));
      const bad = parsed.filter(p => !p || (!p.id && !p.token));
      if (bad.length) return { ok: false, detail: bad.length + ' payload(s) the scanner refuses' };
      const ids = parsed.map(p => p.id || (students.find(s => s.examToken && p.token === s.examToken) || {}).id);
      const want = students.slice(0, ids.length).map(s => s.id);
      return eq(ids.join(','), want.join(','), 'decoded order across pages');
    });

    runSync('I77', 'the two special badges decode from the printed page, not from the function', () => {
      if (!decoded || !built) return { ok: false, detail: 'nothing decoded' };
      const fronts = decoded.filter(d => d.page === 1).sort((a, b) => a.i - b.i);
      const first = fronts[0] && fronts[0].text ? built.R.parseScan(fronts[0].text) : null;
      const second = fronts[1] && fronts[1].text ? built.R.parseScan(fronts[1].text) : null;
      return all(
        truthy(first && first.id === 'S200', 'the tokenless badge did not decode to a readable id: ' + JSON.stringify(first)),
        truthy(second && second.id === 'S201', 'the malformed-token badge did not fall back: ' + JSON.stringify(second)));
    });
  }


  /* ============================================================ I80 the blessing names a person, never a bare prefix */
  {
    const sb = makeSandbox({});
    load(sb, 'roles.js');
    const short = sb.KTRole.shortServantName;
    const runSync = (id, label, fn) => {
      let ok = false, detail = '';
      try { const res = fn(); if (res && typeof res === 'object') { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
      r.results.push({ id, label, ok, detail });
    };
    runSync('I80', 'the stored prefix plus the first name, family name dropped', () =>
      all(eq(short('ا.ابانوب اسحق'), 'ا. ابانوب', 'prefixed name'),
        eq(short('ت.شيرين جاد'), 'ت. شيرين', 'prefixed name'),
        eq(short('ا.سامي ناجي'), 'ا. سامي', 'prefixed name')));
    runSync('I80', 'a name with no prefix keeps its first name, one word stays whole', () =>
      all(eq(short('ابانوب اسحق'), 'ابانوب', 'no prefix'),
        eq(short('ابانوب'), 'ابانوب', 'one word')));
    runSync('I80', 'a prefix with no dot is normalised, never glued', () =>
      all(eq(short('ا ابانوب اسحق'), 'ا. ابانوب', 'dotless prefix'),
        eq(short('ت. ماري عادل'), 'ت. ماري', 'spaced prefix')));
    runSync('I80', 'a bare prefix or an empty name falls back to the stored name', () =>
      all(eq(short('ا.'), 'ا.', 'bare prefix'), eq(short('ت.'), 'ت.', 'bare prefix'),
        eq(short('   '), '', 'blank name'), eq(short(null), '', 'null name')));
    runSync('I80', 'no honorific is ever invented', () => {
      const out = ['ا.ابانوب اسحق', 'ت.شيرين جاد', 'ابانوب'].map(short).join(' ');
      return { ok: !/أستاذ|تاسوني/.test(out), detail: 'the line carries a title: ' + out };
    });
  }


  /* ============================================================ I257: {اسم المخدوم} = الاسم الأول بس
     الطلب: «مساء الخير يا انطونيوس»، مش «انطونيوس رفعت». المعاينة والرسالة اللي بتتبعت بيمرّوا على
     نفس الدالة (renderMessage)، فالفحص بيقارن الاتنين مش بس الشكل. قايمة الاختيار مش هنا: بتفضل
     بالاسم الكامل عشان المستخدم يفرّق بين مخدومين بنفس الاسم الأول. */
  {
    const runS = async (id, label, fn) => {
      let ok = false, detail = '';
      try { const res = await fn(); if (res && typeof res === 'object') { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
      r.results.push({ id, label, ok, detail });
      return ok;
    };
    const sb = makeSandbox({});
    load(sb, 'contacts.js');
    load(sb, 'outreach-service.js');
    const C = sb.KTContacts, O = sb.KTOutreach;
    const tpl = 'مساء الخير يا {اسم المخدوم} ❤️';

    await runS('I257', 'the member-name token renders the first name only, for a two-word and a three-word name', async () => {
      const two = C.renderMessage(tpl, { id: 'S1', name: 'انطونيوس رفعت' }).text;
      const three = C.renderMessage(tpl, { id: 'S2', name: 'مينا ماجد فايز' }).text;
      const one = C.renderMessage(tpl, { id: 'S3', name: 'كيرلس' }).text;
      const ok = two === 'مساء الخير يا انطونيوس ❤️' && three === 'مساء الخير يا مينا ❤️' && one === 'مساء الخير يا كيرلس ❤️';
      return { ok, detail: JSON.stringify({ two, three, one }) };
    });

    await runS('I257', 'the message that is actually sent carries the same first-name text as the preview', async () => {
      const s = { id: 'S1', name: 'انطونيوس رفعت', grade: 'أولى ثانوي', active: true, whatsappNumber: '01280520061', noWhatsapp: false, sameWhatsappContact: false };
      const preview = C.renderMessage(tpl, s).text;
      const q = O.buildQueue([s], tpl);
      const sent = q.queue[0] ? q.queue[0].message : null;
      return { ok: !!sent && sent === preview && sent.indexOf('انطونيوس رفعت') < 0, detail: JSON.stringify({ preview, sent, excluded: q.excluded.map(x => x.reason) }) };
    });
    /* الاتجاه التاني: اسم الجولة في شيب السجل ما يتكررش فيه «جولة» مرتين، وما يخليهاش ناقصة
       لما الاسم ما يبدأش بيها. */
    await runS('I258', 'the round chip names the round once, whether or not its name already starts with «جولة»', async () => {
      const a = O.roundChipLabel('جولة افتقاد 23/12');
      const b = O.roundChipLabel('افتقاد الاجتماع');
      const c = O.roundChipLabel('  جولة   ديسمبر  ');
      const d = O.roundChipLabel('');
      const ok = a === 'جولة افتقاد 23/12' && b === 'جولة افتقاد الاجتماع' && c === 'جولة ديسمبر' && d === '';
      return { ok, detail: JSON.stringify({ a, b, c, d }) };
    });
  }

  /* ============================================================ الحذف الجماعي في الإقلاع: علامة ترحيل ناقصة ما تمسحش السيرفر
     أول مرة البيانات القديمة (localStorage) تتحوّل، التطبيق بيكتب علامة «in-progress» جوه نفس المعاملة،
     وبعدها بينادي writeFull(clearFirst:true) — والـ clear ده مش محلي: db.js بيحوّله لعملية {o:'clear'}
     على كل مخزن في kt_apply، يعني كل صفوف الجداول دي تتمسح على السيرفر. لو العلامة فضلت «in-progress»
     (المعاملة اتقطعت، أو التطبيق اتقفل) كل جهاز بيفتح بعد كده بيعيد نفس المسح.
     ده فحص وقاية: الجولتين اللي اتكلمنا عنهما اتمسحوا بيد المستخدم، مش بالمسار ده، وما فيش دليل
     إنه اشتغل في الإنتاج. الفحص بيقفل الطريق اللي كان ممكن يحصل منه مسح جماعي، مش بيدّعي سببًا. */
  {
    const mkStore = () => { const m = new Map(); return { get: async k => (m.has(k) ? JSON.parse(m.get(k)) : null), set: async (k, v) => { m.set(k, JSON.stringify(v)); }, del: async k => { m.delete(k); }, map: m }; };
    /* عدّاد محلي: الكتلة دي برّه نطاق runS بتاع الطابور */
    const runS = async (id, label, fn) => {
      let ok = false, detail = '';
      try { const res = await fn(); if (res && typeof res === 'object') { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
      r.results.push({ id, label, ok, detail });
      return ok;
    };
    const bootWith = async (migStatus, legacyRaw) => {
      const seed = {
        students: [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true }],
        servants: [{ id: 'V1', name: 'خادم أول', active: true }],
        meetings: [], attendance: [], auditLog: [], outreach: [], settings: [],
        rounds: [{ id: 'R-SERVER-1', name: 'جولة على السيرفر', from: '2026-12-01', to: '2026-12-31', status: 'open' }],
        roundItems: [{ id: 'RI-SERVER-1', roundId: 'R-SERVER-1', servantId: 'V1', studentId: 'S1', status: 'pending' }],
        metadata: [{ key: 'migration', value: { status: migStatus, at: '2026-12-01T00:00:00Z' } }],
      };
      const fake = makeFakeDB(seed);
      const sb = makeSandbox({ KTDB: fake.DB });
      sb.toast = () => {};
      /* ملف البيانات القديم: بيفرق في فرع «legacy-invalid» اللي كان بياخد clearPartial */
      if (legacyRaw) sb.localStorage.setItem('khedmet-thanawy-v1', legacyRaw);
      load(sb, 'cloud-config.js');
      load(sb, 'db.js');
      const real = sb.KTDB;
      sb.KTDB = fake.DB;
      ['queueGet', 'queueSet', 'queueDel', '__setQueueStore'].forEach(k => { if (real && typeof real[k] === 'function') sb.KTDB[k] = real[k]; });
      if (typeof sb.KTDB.__setQueueStore === 'function') sb.KTDB.__setQueueStore(mkStore());
      load(sb, 'data-service.js');
      const D = sb.KTData;
      D.setAccountScope('u-1');
      let info = null, err = null;
      try { info = await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 }); } catch (e) { err = String(e && e.message || e); }
      const batches = (fake.state.sentBatches || []).flat();
      return { fake, D, info, err, clears: batches.filter(o => o && o.o === 'clear').map(o => o.s), dels: batches.filter(o => o && o.o === 'del').map(o => o.s + ':' + o.id) };
    };

    await runS('I256', 'a boot that finds a half-finished migration never sends a clear, so the server keeps its rounds', async () => {
      const r = await bootWith('in-progress');
      const rounds = (r.fake.tables.rounds || []).map(x => x.id);
      const items = (r.fake.tables.roundItems || []).map(x => x.id);
      const students = (r.fake.tables.students || []).map(x => x.id);
      return {
        ok: r.clears.length === 0 && rounds.length === 1 && items.length === 1 && students.indexOf('S1') >= 0,
        detail: JSON.stringify({ err: r.err, source: r.info && r.info.source, clears: r.clears, rounds, items, students }),
      };
    });

    await runS('I256', 'a boot that finds a failed verification never sends a clear either', async () => {
      const r = await bootWith('verification-failed');
      const rounds = (r.fake.tables.rounds || []).map(x => x.id);
      return { ok: r.clears.length === 0 && rounds.length === 1, detail: JSON.stringify({ clears: r.clears, rounds }) };
    });

    /* الاتجاه التاني: المسح لضغطة صريحة — إعادة الضبط/الاستعادة لسه بتقدر تمسح، وإلا الفحص بيعدّي
       لأن مفيش مسح خالص في أي حتة. */
    /* الفرع اللي المراجعة مسكتها: علامة «in-progress» + ملف قديم تالف. الاتنين بيحصلوا مع بعض
       فعلًا (العلامة بتفضل لو الترحيل اتقطع، والملف القديم هو اللي ممكن يكون تالف). */
    await runS('I256', 'a boot with a half-finished migration and an unparseable legacy blob sends no clear either', async () => {
      const r = await bootWith('in-progress', '{ this is not valid json');
      const rounds = (r.fake.tables.rounds || []).map(x => x.id);
      return { ok: r.clears.length === 0 && rounds.length === 1, detail: JSON.stringify({ err: r.err, migration: r.info && r.info.migration && r.info.migration.status, clears: r.clears, rounds }) };
    });

    await runS('I256', 'an explicit reset is still allowed to clear, so the ban is on the automatic path only', async () => {
      const r = await bootWith('complete');
      const before = r.fake.state.sentBatches.length;
      /* صف بيفضل موجود: إعادة القراءة بعد المسح ما ترفعش «السيرفر رجّع صفر سجلات» */
      const keep = { students: [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true }], meetings: [], attendance: [], servants: [], settings: {} };
      await r.D.replaceAll(keep, {});
      const batches = (r.fake.state.sentBatches || []).slice(before).flat();
      const clears = batches.filter(o => o && o.o === 'clear').map(o => o.s);
      return { ok: clears.indexOf('rounds') >= 0 && clears.indexOf('students') >= 0, detail: JSON.stringify({ clears }) };
    });
  }

  {
    /* عدّاد محلي: الكتلة دي برّه نطاق runS بتاع I256 */
    const runS = async (id, label, fn) => {
      let ok = false, detail = '';
      try { const res = await fn(); if (res && typeof res === 'object') { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
      r.results.push({ id, label, ok, detail });
      return ok;
    };
    /* I263: the default itself, read behaviourally. I260 matches the source text for
       `clearFirst = false`; a call site written as clearFirst:someVar would sail past it,
       and so would a default flipped back by hand if nothing called it. This calls
       writeFull with no options at all and reads what it actually did, then calls it with
       an explicit clearFirst:true so the check cannot pass by clearing being broken. */
    await runS('I263', 'writeFull with no options clears nothing and still writes the data', async () => {
      const sb = makeSandbox({});
      sb.toast = () => {};
      load(sb, 'cloud-config.js');
      load(sb, 'db.js');
      load(sb, 'data-service.js');
      const D = sb.KTData;
      D.setAccountScope('u-1');
      const mkStores = () => {
        const calls = { clear: [], put: [] };
        const st = {};
        ['servants', 'students', 'meetings', 'attendance', 'auditLog', 'outreach', 'rounds', 'roundItems', 'settings', 'metadata'].forEach(n => {
          st[n] = {
            clear: () => { calls.clear.push(n); const r = {}; Promise.resolve().then(() => { r.result = undefined; if (r.onsuccess) r.onsuccess(); }); return r; },
            getAll: () => { const r = {}; Promise.resolve().then(() => { r.result = n === 'auditLog' ? (d.auditLog || []) : []; if (r.onsuccess) r.onsuccess(); }); return r; },
            put: rec => { calls.put.push(n); const r = {}; Promise.resolve().then(() => { r.result = rec; if (r.onsuccess) r.onsuccess(); }); return r; },
          };
        });
        return { st, calls };
      };
      const d = {
        students: [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true }],
        servants: [], meetings: [], attendance: [], auditLog: [], outreach: [],
        rounds: [{ id: 'R1', name: 'جولة' }], roundItems: [], settings: {},
      };
      const plain = mkStores();
      await D.writeFull(plain.st, d);
      const explicit = mkStores();
      await D.writeFull(explicit.st, d, { clearFirst: true });
      return {
        ok: plain.calls.clear.length === 0 && plain.calls.put.indexOf('students') >= 0 && explicit.calls.clear.length === 8 && explicit.calls.clear.indexOf('auditLog') < 0,
        detail: JSON.stringify({ defaultClears: plain.calls.clear, defaultPuts: plain.calls.put, explicitClears: explicit.calls.clear.length }),
      };
    });

    /* REV-164 (condition 1): سجل العمليات ملحق على أي مسار كتابة كاملة — استعادة أو
       تصفير. ما بيتمسحش وما بتستبدلوش سجلات الملف؛ الاستعادة بتضيف سطر واحد بس. */
    await runS('I434', 'a full replace never clears or rewrites the audit log, and a restore appends exactly one line', async () => {
      const sb = makeSandbox({});
      sb.toast = () => {};
      load(sb, 'cloud-config.js');
      load(sb, 'db.js');
      load(sb, 'data-service.js');
      const D = sb.KTData;
      D.setAccountScope('u-1');
      const mk = () => {
        const calls = { clear: [], put: [] };
        const st = {};
        ['servants', 'students', 'meetings', 'attendance', 'auditLog', 'outreach', 'rounds', 'roundItems', 'settings', 'metadata'].forEach(n => {
          st[n] = {
            clear: () => { calls.clear.push(n); const r = {}; Promise.resolve().then(() => { r.result = undefined; if (r.onsuccess) r.onsuccess(); }); return r; },
            getAll: () => { const r = {}; Promise.resolve().then(() => { r.result = n === 'auditLog' ? (d.auditLog || []) : []; if (r.onsuccess) r.onsuccess(); }); return r; },
            put: rec => { calls.put.push(n + ':' + ((rec && rec.id) || '')); const r = {}; Promise.resolve().then(() => { r.result = rec; if (r.onsuccess) r.onsuccess(); }); return r; },
          };
        });
        return { st, calls };
      };
      const d = {
        students: [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true }],
        servants: [], meetings: [], attendance: [],
        auditLog: [{ id: 'AU-old-1' }, { id: 'AU-old-2' }], outreach: [], rounds: [], roundItems: [], settings: {},
      };
      const entry = { id: 'AU-restore-abc', eventType: 'restore' };
      const restore = mk();
      await D.writeFull(restore.st, d, { clearFirst: true, restore: { entry } });
      const reset = mk();
      await D.writeFull(reset.st, d, { clearFirst: true });
      const restoreLogPuts = restore.calls.put.filter(p => p.indexOf('auditLog:') === 0);
      const resetLogPuts = reset.calls.put.filter(p => p.indexOf('auditLog:') === 0);
      const ok = restore.calls.clear.indexOf('auditLog') < 0 && reset.calls.clear.indexOf('auditLog') < 0
        && restore.calls.clear.indexOf('students') >= 0 && reset.calls.clear.indexOf('students') >= 0
        && restoreLogPuts.length === 1 && restoreLogPuts[0] === 'auditLog:AU-restore-abc'
        && resetLogPuts.length === 0;
      return { ok, detail: JSON.stringify({ restoreClearsAudit: restore.calls.clear.indexOf('auditLog') >= 0, resetClearsAudit: reset.calls.clear.indexOf('auditLog') >= 0, restoreLogPuts, resetLogPuts }) };
    });
  }

  {
    const runS = async (id, label, fn) => {
      let ok = false, detail = '';
      try { const res = await fn(); if (res && typeof res === 'object') { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
      r.results.push({ id, label, ok, detail });
      return ok;
    };

    /* I271: هدف الرابط من العنوان. دالة صافية: الشكل الجديد ?open=…&id=…، والصيغة
       القديمة ?round= اللي إشعارات قديمة لسه بتبعتها، وأي حاجة ناقصة أو غلط = مفيش هدف
       (التطبيق بيفضل مكانه، مفيش رسالة خطأ). */
    await runS('I271', 'the cold-start target parses for both URL shapes and refuses anything incomplete', async () => {
      const sb = makeSandbox({});
      load(sb, 'links.js');
      const P = sb.KTLink && sb.KTLink.parseOpenTarget;
      if (typeof P !== 'function') return { ok: false, detail: 'KTLink.parseOpenTarget is missing' };
      const cases = [
        ['?open=meeting&id=M1', { type: 'meeting', id: 'M1' }],
        ['?open=round&id=R1', { type: 'round', id: 'R1' }],
        ['?open=student&id=S1', { type: 'student', id: 'S1' }],
        ['?round=R1', { type: 'round', id: 'R1' }],
        ['?view=outreach&open=round&id=R2', { type: 'round', id: 'R2' }],
        ['', null],
        ['?open=meeting', null],
        ['?id=M1', null],
        ['?open=weird&id=1', null],
        ['?open=meeting&id=', null],
      ];
      const bad = cases.filter(([q, want]) => JSON.stringify(P(q)) !== JSON.stringify(want)).map(([q, want]) => q + ' => ' + JSON.stringify(P(q)) + ' (want ' + JSON.stringify(want) + ')');
      return { ok: bad.length === 0, detail: bad.join(' | ') };
    });

    /* I272: الغائبين اللي الجولة بتتعمل عليهم. الغائب بس — مش المعتذر، مش اللي ما اتسجلش،
       مش غير النشط، ومن غير تكرار لو الحضور اتسجل مرتين. */
    /* I273: التوزيع بالوحدة — الوحدة = صف + نوع. نفس قاعدة evenSplit، مش قاعدة تانية. */
    await runS('I273', 'the round from a meeting distributes by unit, so two units never share one servant', async () => {
      const sb = makeSandbox({});
      sb.toast = () => {};
      load(sb, 'cloud-config.js');
      load(sb, 'db.js');
      load(sb, 'data-service.js');
      load(sb, 'outreach-service.js');
      load(sb, 'rounds-ui.js');
      const R = sb.KTRoundsUI;
      if (!R || typeof R.planUnits !== 'function') return { ok: false, detail: 'KTRoundsUI.planUnits is missing' };
      const pool = [{ id: 'V1', name: 'خادم أول' }, { id: 'V2', name: 'خادمة أولى' }];
      const students = [
        { id: 'S1', grade: 'أولى ثانوي', gender: 'ولد' }, { id: 'S2', grade: 'أولى ثانوي', gender: 'ولد' },
        { id: 'S3', grade: 'أولى ثانوي', gender: 'بنت' }, { id: 'S4', grade: 'تانية ثانوي', gender: 'ولد' },
      ];
      const plan = R.planUnits(students, pool);
      const servantOf = {};
      const gendersPerServant = {};
      plan.forEach(g => {
        g.students.forEach(s => { servantOf[s.id] = g.servant.id; });
        const sv = g.servant.id;
        gendersPerServant[sv] = gendersPerServant[sv] || new Set();
        g.students.forEach(s => gendersPerServant[sv].add(s.gender));
      });
      /* الوحدة بتفضل مع بعضها، ومفيش خادم بياخد ولاد وبنات مع بعض — لو الخدادم أقل من
         الوحدات، خادم واحد بياخد أكتر من وحدة، بس من نفس النوع. */
      const sameUnitTogether = servantOf.S1 === servantOf.S2;
      const noMixedGender = Object.values(gendersPerServant).every(set => set.size === 1);
      return {
        ok: plan.length === 3 && sameUnitTogether && noMixedGender,
        detail: JSON.stringify({ units: plan.length, servantOf, sameUnitTogether, noMixedGender, gendersPerServant: Object.fromEntries(Object.entries(gendersPerServant).map(([k, v]) => [k, [...v]])) }),
      };
    });

    await runS('I272', 'the round made from a meeting takes exactly its absentees', async () => {
      const sb = makeSandbox({});
      sb.toast = () => {};
      load(sb, 'cloud-config.js');
      load(sb, 'db.js');
      load(sb, 'data-service.js');
      load(sb, 'outreach-service.js');
      load(sb, 'rounds-ui.js');
      const R = sb.KTRoundsUI;
      if (!R || typeof R.absenteesOf !== 'function') return { ok: false, detail: 'KTRoundsUI.absenteesOf is missing' };
      const state = {
        students: [
          { id: 'S1', name: 'أحمد', active: true }, { id: 'S2', name: 'مينا', active: true },
          { id: 'S3', name: 'كيرلس', active: true }, { id: 'S4', name: 'مرقص', active: false },
        ],
        attendance: [
          { meetingId: 'M1', studentId: 'S1', status: 'absent' },
          { meetingId: 'M1', studentId: 'S2', status: 'present' },
          { meetingId: 'M1', studentId: 'S3', status: 'excused' },
          { meetingId: 'M1', studentId: 'S4', status: 'absent' },
          { meetingId: 'M2', studentId: 'S2', status: 'absent' },
          { meetingId: 'M1', studentId: 'S1', status: 'absent' },
        ],
      };
      const got = R.absenteesOf('M1', state).map(x => x.id);
      return { ok: JSON.stringify(got) === JSON.stringify(['S1']), detail: JSON.stringify({ got, want: ['S1'] }) };
    });
  }

  /* ============================================================ I114-I118 stage 2: the queue on IndexedDB, its identity, its retry and its lock */
  {
    const seed = {
      students: [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true }],
      meetings: [], attendance: [], servants: [], auditLog: [], outreach: [], settings: [],
      metadata: [{ key: 'migration', value: { status: 'complete' } }],
    };
    const KEY = 'kt-pending-writes-v1:u-1';
    const QKEY = 'queue:u-1';
    const OP = { n: 'students', k: 'put', id: 'M1', rec: { id: 'M1', name: 'مخدوم ترحيل', grade: 'أولى ثانوي', active: true } };

    /* مخزن طابور مزيّف زي IndexedDB: بيقرا وبيكتب JSON، وبيتقدر تفشّل الكتابة أو تشيل التحقق */
    const mkStore = (o = {}) => {
      const map = new Map();
      const st = { sets: 0, gets: 0, failSet: !!o.failSet, dropVerify: !!o.dropVerify, partial: !!o.partial, map };
      st.get = async k => { st.gets++; if (st.dropVerify) return null; return map.has(k) ? JSON.parse(map.get(k)) : null; };
      st.set = async (k, v) => {
        st.sets++;
        if (st.failSet) throw new Error('QuotaExceededError');
        /* كتابة ناقصة: بيكتب أول عملية بس — الشكل اللي التحقق لازم يمسكه */
        if (st.partial && v && Array.isArray(v.ops) && v.ops.length > 1) v = Object.assign({}, v, { ops: v.ops.slice(0, 1) });
        map.set(k, JSON.stringify(v));
      };
      st.del = async k => { map.delete(k); };
      return st;
    };
    const mk = store => {
      const fake = makeFakeDB(seed);
      const sb = makeSandbox({ KTDB: fake.DB });
      const toasts = [];
      sb.toast = m => toasts.push(m);
      load(sb, 'cloud-config.js');
      load(sb, 'db.js');
      /* الشبكة بتفضل مزيّفة: من db.js بناخد wrappers الطابور بس، والـ DB المزيّف هو اللي بيشيل البيانات */
      const real = sb.KTDB;
      sb.KTDB = fake.DB;
      ['queueGet', 'queueSet', 'queueDel', '__setQueueStore'].forEach(k => { if (real && typeof real[k] === 'function') sb.KTDB[k] = real[k]; });
      if (typeof sb.KTDB.__setQueueStore === 'function') sb.KTDB.__setQueueStore(store);
      load(sb, 'data-service.js');
      const D = sb.KTData;
      D.setAccountScope('u-1');
      return { fake, sb, D, toasts };
    };
    const runS = async (id, label, fn) => {
      let ok = false, detail = '';
      try { const res = await fn(); if (res && typeof res === 'object') { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
      r.results.push({ id, label, ok, detail });
      return ok;
    };

    await runS('I114', 'the old queue is copied to IndexedDB, read back, and only then removed', async () => {
      const store = mkStore();
      const { sb, D } = mk(store);
      sb.localStorage.setItem(KEY, JSON.stringify({ at: '2026-01-01T00:00:00Z', ops: [OP] }));
      await D.loadQueue();
      const info = D.queueBackendInfo();
      const moved = store.map.get(QKEY);
      const old = !!sb.localStorage.getItem(KEY);
      return {
        ok: info.backend === 'idb' && !!(info.migrated && info.migrated.ok === true) && !!moved
          && JSON.parse(moved).ops.length === 1 && !old && D.pendingInfo().count === 1,
        detail: JSON.stringify({ info, moved: !!moved, oldKeyLeft: old, pending: D.pendingInfo().count }),
      };
    });

    await runS('I114', 'a failed write leaves the old queue in place and the app working on it', async () => {
      const store = mkStore({ failSet: true });
      const { sb, D, toasts } = mk(store);
      sb.localStorage.setItem(KEY, JSON.stringify({ at: '2026-01-01T00:00:00Z', ops: [OP] }));
      await D.loadQueue();
      const info = D.queueBackendInfo();
      const old = !!sb.localStorage.getItem(KEY);
      const pending = D.pendingInfo().count;
      /* ولسه بيحفظ: التعديل الجديد لازم يتحفظ على المسار القديم، مش يضيع لأن الترحيل فشل */
      D.state.students.push({ id: 'M2', name: 'مخدوم تاني', grade: 'أولى ثانوي', active: true });
      const wrote = (() => { try { return !!sb.localStorage.getItem(KEY); } catch (_) { return false; } })();
      return {
        ok: info.backend === 'localStorage' && !!(info.migrated && info.migrated.ok === false) && old && pending === 1 && toasts.length === 1 && wrote,
        detail: JSON.stringify({ info, oldKeyLeft: old, pending, toasts: toasts.length }),
      };
    });

    await runS('I114', 'a copy that cannot be read back is not treated as moved', async () => {
      const store = mkStore({ dropVerify: true });
      const { sb, D } = mk(store);
      sb.localStorage.setItem(KEY, JSON.stringify({ at: '2026-01-01T00:00:00Z', ops: [OP] }));
      await D.loadQueue();
      const info = D.queueBackendInfo();
      return {
        ok: info.backend === 'localStorage' && !!(info.migrated && info.migrated.ok === false) && !!sb.localStorage.getItem(KEY) && D.pendingInfo().count === 1,
        detail: JSON.stringify({ info, oldKeyLeft: !!sb.localStorage.getItem(KEY) }),
      };
    });

    await runS('I115', 'every queued op carries its own id, time, actor and base, and its seq survives a reload', async () => {
      const store = mkStore();
      const { fake, sb, D } = mk(store);
      await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      fake.state.failWrites = true;
      const qOf = async () => (await store.get(QKEY)) || JSON.parse(sb.localStorage.getItem(KEY) || 'null');
      const row = D.state.students.find(x => x.id === 'S1');
      row.name = 'أحمد الأول';
      await D.commitQueued();
      await D.awaitQueuePersist();
      const q1 = await qOf();
      const a = q1 && q1.ops[0];
      const okA = !!a && !!a.opId && !!a.createdAt && !!a.actor && !!a.baseVersion && a.actor === 'u-1' && a.seq > 0;
      /* إعادة تحميل: نفس المخزن، تطبيق جديد — التسلسل لازم يكمّل من آخر قيمة، مش يبدأ من صفر */
      const { fake: fake2, D: D2 } = mk(store);
      await D2.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      fake2.state.failWrites = true;
      D2.state.students.push({ id: 'S9', name: 'بعد إعادة التحميل', grade: 'أولى ثانوي', active: true });
      await D2.commitQueued();
      await D2.awaitQueuePersist();
      const q2 = await qOf();
      const after = (q2.ops || []).filter(o => o.id === 'S9')[0];
      fake.state.failWrites = false;
      return {
        ok: okA && !!after && after.seq > a.seq && !!after.opId && after.opId !== a.opId,
        detail: JSON.stringify({ a, after, seqs: (q2.ops || []).map(o => o.seq) }),
      };
    });

    await runS('I115', 'a value that comes back to what it was keeps the earliest start time and the newest order', async () => {
      const store = mkStore();
      const { fake, D } = mk(store);
      await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      fake.state.failWrites = true;
      const qOf = async () => (await store.get(QKEY));
      const row = D.state.students.find(x => x.id === 'S1');
      row.name = 'أحمد الأول';
      await D.commitQueued();
      await D.awaitQueuePersist();
      const first = (await qOf()).ops[0];
      await new Promise(r => setTimeout(r, 5));
      row.name = 'أحمد التاني';
      await D.commitQueued();
      await D.awaitQueuePersist();
      await new Promise(r => setTimeout(r, 5));
      row.name = 'أحمد الأول';
      await D.commitQueued();
      await D.awaitQueuePersist();
      const q = await qOf();
      fake.state.failWrites = false;
      const back = q.ops.filter(o => o.rec && o.rec.name === 'أحمد الأول');
      const other = q.ops.filter(o => o.rec && o.rec.name === 'أحمد التاني');
      /* رجوع لنفس القيمة = نفس العملية بالبصمة: وقت الإنشاء الأصلي بيفضل، والترتيب بياخد الأحدث */
      return {
        ok: back.length === 1 && other.length === 1 && back[0].createdAt === first.createdAt
          && back[0].opId === first.opId && back[0].seq > other[0].seq,
        detail: JSON.stringify({ ops: q.ops.map(o => ({ v: o.rec && o.rec.name, seq: o.seq, at: o.createdAt, op: o.opId })) }),
      };
    });

    await runS('I116', 'a failed save schedules its own retry, and an emptied queue clears it', async () => {
      const store = mkStore();
      const { fake, D } = mk(store);
      await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      fake.state.failWrites = true;
      D.state.students.push({ id: 'R1', name: 'مخدوم مؤقت', grade: 'أولى ثانوي', active: true });
      const res = await D.commitQueued();
      const afterFail = D.retryState();
      fake.state.failWrites = false;
      await D.flushPending();
      const afterOk = D.retryState();
      return {
        ok: res.pending > 0 && afterFail.scheduled === true && afterOk.scheduled === false && D.pendingInfo().count === 0,
        detail: JSON.stringify({ res, afterFail, afterOk }),
      };
    });

    await runS('I117', 'two flushes at once upload each op once', async () => {
      const store = mkStore();
      const { fake, D } = mk(store);
      await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      fake.state.failWrites = true;
      D.state.students.push({ id: 'L1', name: 'مخدوم قفل', grade: 'أولى ثانوي', active: true });
      await D.commitQueued();
      fake.state.failWrites = false;
      fake.state.sentBatches.length = 0;
      fake.state.applied.length = 0;
      fake.state.rpcCalls.length = 0;
      const [x, y] = await Promise.all([D.flushPending(), D.flushPending()]);
      /* الدفعة بتحمل كمان سطور الحالة (lastSave/dataVersion) — المهم إن تعديل المخدوم اتبعت مرة واحدة */
      const sent = fake.state.sentBatches.flat().map(o => o.id).concat(fake.state.applied.map(o => o.id));
      const mine = sent.filter(id => id === 'L1').length;
      return {
        ok: mine === 1 && D.pendingInfo().count === 0,
        detail: JSON.stringify({ mine, sent, batches: fake.state.sentBatches.length, x, y }),
      };
    });

    await runS('I119', 'queue work runs inside the browser-wide lock when the browser has one', async () => {
      const store = mkStore();
      const fake = makeFakeDB(seed);
      const sb = makeSandbox({ KTDB: fake.DB });
      const taken = [];
      sb.navigator = { userAgent: 'gate', onLine: true, language: 'ar-EG',
        locks: { request: async (name, fn) => { taken.push(name); return fn(); } } };
      sb.toast = () => {};
      load(sb, 'cloud-config.js');
      load(sb, 'db.js');
      const real = sb.KTDB;
      sb.KTDB = fake.DB;
      ['queueGet', 'queueSet', 'queueDel', '__setQueueStore'].forEach(k => { if (real && typeof real[k] === 'function') sb.KTDB[k] = real[k]; });
      sb.KTDB.__setQueueStore(store);
      load(sb, 'data-service.js');
      const D = sb.KTData;
      D.setAccountScope('u-1');
      await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      D.state.students.push({ id: 'K9', name: 'مخدوم قفل', grade: 'أولى ثانوي', active: true });
      await D.commitQueued();
      return {
        ok: taken.length >= 1 && taken.every(n => n === 'kt-queue'),
        detail: JSON.stringify({ taken }),
      };
    });

    /* الأصناف اللي التطبيق بيبعتها فعلًا، وكلها بتتولّد من تعديل حقيقي في الذاكرة:
       التعديل بيروح للطابور (IDB) زي ما بيروح في التطبيق، وبعدين بنقرا العملية من الطابور نفسه.
       مفيش عملية مكتوبة بالإيد هنا — لو الطابور ما اتكتبش، الدفعة بتطلع فاضية والفحص بيسقط. */
    const KIND_CASES = [
      {
        name: 'put on a row store',
        edit: D2 => { D2.state.students.push({ id: 'K1', name: 'مخدوم ك', grade: 'أولى ثانوي', active: true }); },
        expectId: 'K1',
      },
      {
        name: 'put on a key/value store',
        edit: D2 => { D2.state.settings = Object.assign({}, D2.state.settings, { theme: 'dark' }); },
        expectId: 'theme',
      },
      {
        name: 'del on a row store',
        edit: D2 => { D2.markDelete('students', ['S1']); D2.state.students = D2.state.students.filter(x => x.id !== 'S1'); },
        expectId: 'S1',
      },
      {
        name: 'del on a key/value store',
        edit: D2 => { D2.state.settings = Object.assign({}, D2.state.settings, { theme: 'dark' }); },
        expectId: 'theme',
        second: D2 => { D2.markDelete('settings', ['theme']); D2.state.settings = Object.assign({}, D2.state.settings, { theme: undefined }); delete D2.state.settings.theme; },
      },
    ];
    for (const c of KIND_CASES) {
      await runS('I118', 'an ambiguous timeout on ' + c.name + ' resends the identical op and adds no second effect', async () => {
        const store = mkStore();
        const { fake, D } = mk(store);
        await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
        const stateOf = () => JSON.stringify({ students: fake.tables.students, settings: fake.tables.settings });
        const wireOf = i => JSON.stringify(((fake.state.sentBatches[i] || []).filter(o => o.s !== 'metadata')));
        /* السيرفر خد الدفعة، والرد ضاع: العميل مش عارف إنها نجحت */
        fake.state.failAfterApply = true;
        c.edit(D);
        const first = await D.commitQueued();
        await D.awaitQueuePersist();
        const queued = D.pendingInfo().count;
        const wire1 = wireOf(0);
        const afterFirst = stateOf();
        /* المحاولة التانية: نفس العملية من الطابور، بنفس البايتات */
        fake.state.failAfterApply = false;
        const second = await D.flushPending();
        const wire2 = wireOf(1);
        const afterSecond = stateOf();
        return {
          ok: queued === 1 && wire1 !== '[]' && wire1 === wire2 && afterFirst === afterSecond
            && D.pendingInfo().count === 0,
          detail: JSON.stringify({ queued, wire1, wire2, sameState: afterFirst === afterSecond, first, second }),
        };
      });
    }

    await runS('I118', 'an ambiguous timeout on a deletion resends the identical op and deletes nothing twice', async () => {
      const store = mkStore();
      const { fake, D } = mk(store);
      await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      const wireOf = i => JSON.stringify(((fake.state.sentBatches[i] || []).filter(o => o.s !== 'metadata')));
      fake.state.failAfterApply = true;
      /* الحذف بقى نيّة صريحة: من غير markDelete مفيش عملية حذف بتتولّد أصلًا. */
      D.markDelete('students', ['S1']);
      D.state.students = D.state.students.filter(x => x.id !== 'S1');
      await D.commitQueued();
      await D.awaitQueuePersist();
      const queued = D.pendingInfo().count;
      const wire1 = wireOf(0);
      const afterFirst = JSON.stringify(fake.tables.students);
      fake.state.failAfterApply = false;
      await D.flushPending();
      const wire2 = wireOf(1);
      const afterSecond = JSON.stringify(fake.tables.students);
      return {
        ok: queued === 1 && wire1 !== '[]' && wire1 === wire2 && afterFirst === afterSecond && D.pendingInfo().count === 0,
        detail: JSON.stringify({ queued, wire1, wire2, sameState: afterFirst === afterSecond }),
      };
    });

    /* الاتجاه التاني لنفس القاعدة: صف ناقص من الذاكرة من غير نيّة حذف ما يطلعش عملية حذف.
       ده اللي بيمنع جولة موجودة على السيرفر تتمسح لمجرد إن جهاز ما شافهاش. */
    await runS('I118', 'a row removed from memory without a delete intent sends no delete at all', async () => {
      const store = mkStore();
      const { fake, D } = mk(store);
      await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      D.state.students.push({ id: 'S9', name: 'مخدوم حارس', grade: 'أولى ثانوي', active: true });
      await D.commitQueued();
      const batchesBefore = fake.state.sentBatches.length;
      D.state.students = D.state.students.filter(x => x.id !== 'S9');
      await D.commitQueued();
      const wire = JSON.stringify(((fake.state.sentBatches[batchesBefore] || []).filter(o => o.s !== 'metadata')));
      /* الاتنين مطلوبين: ولا عملية حذف على السلك، والصف اللي في القاعدة لسه مكانه.
         الأول لوحده يعدّي لو الحفظ ما اتبعتش أصلًا لأي سبب تاني. */
      const onServer = (fake.tables.students || []).some(s2 => s2 && s2.id === 'S9');
      return { ok: wire === '[]' && onServer === true, detail: JSON.stringify({ wire, onServer, batchesBefore }) };
    });

    /* النيّة معلّقة على الحساب اللي اتقالت فيه: تبديل النطاق بيسقطها.
       من غير كده نيّة من حساب قديم بتتحوّل لعملية حذف تحت الحساب الجديد لو الصف غاب من الذاكرة. */
    await runS('I118', 'a delete intent does not survive a switch to another account', async () => {
      const store = mkStore();
      const { fake, D } = mk(store);
      await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      D.state.students.push({ id: 'S8', name: 'مخدوم نطاق', grade: 'أولى ثانوي', active: true });
      await D.commitQueued();
      D.markDelete('students', ['S8']);
      D.setAccountScope('u-2');                     /* حساب تاني على نفس الجهاز */
      const batchesBefore = fake.state.sentBatches.length;
      D.state.students = D.state.students.filter(x => x.id !== 'S8');
      await D.commitQueued();
      const wire = JSON.stringify(((fake.state.sentBatches[batchesBefore] || []).filter(o => o.s !== 'metadata')));
      const onServer = (fake.tables.students || []).some(s2 => s2 && s2.id === 'S8');
      D.setAccountScope('u-1');                     /* نرجّع النطاق للفحص اللي بعده */
      return { ok: wire === '[]' && onServer === true, detail: JSON.stringify({ wire, onServer, batchesBefore }) };
    });

    /* ---------- الفتح من اللقطة: الطابور الحقيقي، مش localStorage ---------- */
    await runS('I122', 'a snapshot open reads the IndexedDB queue instead of reporting zero', async () => {
      const store = mkStore();
      const { D } = mk(store);
      /* طابور حقيقي في IDB من جلسة سابقة */
      await store.set(QKEY, { at: '2026-01-01T00:00:00Z', seq: 3, ops: [Object.assign({ seq: 3, opId: 'op-m1', createdAt: '2026-01-01T00:00:00Z', actor: 'u-1', baseVersion: 'x' }, OP)] });
      const rec = { at: '2026-01-01T00:00:00Z', role: 'admin', which: 'primary', data: { students: [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true }], meetings: [], attendance: [], servants: [], auditLog: [], outreach: [], settings: {} } };
      await D.initFromSnapshot(rec, { normalize: d => d, afterLoad: null, dataVersion: 7 });
      const info = D.pendingInfo();
      return {
        ok: info.count === 1 && info.backend === 'idb',
        detail: JSON.stringify({ count: info.count, backend: info.backend }),
      };
    });

    await runS('I122', 'a new edit in a snapshot session lands in the same queue, not beside it', async () => {
      const store = mkStore();
      const { fake, D } = mk(store);
      await store.set(QKEY, { at: '2026-01-01T00:00:00Z', seq: 3, ops: [Object.assign({ seq: 3, opId: 'op-m1', createdAt: '2026-01-01T00:00:00Z', actor: 'u-1', baseVersion: 'x' }, OP)] });
      const rec = { at: '2026-01-01T00:00:00Z', role: 'admin', which: 'primary', data: { students: [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true }], meetings: [], attendance: [], servants: [], auditLog: [], outreach: [], settings: {} } };
      await D.initFromSnapshot(rec, { normalize: d => d, afterLoad: null, dataVersion: 7 });
      /* تعديل جديد في جلسة اللقطة (أوفلاين) */
      fake.state.failWrites = true;
      D.state.students.push({ id: 'M2', name: 'مخدوم جديد', grade: 'أولى ثانوي', active: true });
      await D.commitQueued();
      await D.awaitQueuePersist();
      const stored = await store.get(QKEY);
      const ids = (stored && stored.ops || []).map(o => o.id).sort();
      const seqs = (stored && stored.ops || []).map(o => o.seq);
      return {
        ok: ids.join(',') === 'M1,M2' && seqs.every(x => x > 3) && new Set(seqs).size === seqs.length,
        detail: JSON.stringify({ ids, seqs }),
      };
    });

    await runS('I122', 'a leftover localStorage queue is merged into IndexedDB instead of being orphaned', async () => {
      const store = mkStore();
      const { sb, D } = mk(store);
      /* IDB فيه عملية، وlocalStorage فيه عملية تانية (جلسة لقطة قديمة) */
      await store.set(QKEY, { at: '2026-01-01T00:00:00Z', seq: 3, ops: [Object.assign({ seq: 3, opId: 'op-m1', createdAt: '2026-01-01T00:00:00Z', actor: 'u-1', baseVersion: 'x' }, OP)] });
      sb.localStorage.setItem(KEY, JSON.stringify({ at: '2026-01-02T00:00:00Z', seq: 1, ops: [{ n: 'students', k: 'put', id: 'M9', seq: 1, opId: 'op-m9', createdAt: '2026-01-02T00:00:00Z', actor: 'u-1', baseVersion: 'y', rec: { id: 'M9', name: 'يتيم', grade: 'أولى ثانوي', active: true } }] }));
      await D.loadQueue();
      const stored = await store.get(QKEY);
      const ids = (stored && stored.ops || []).map(o => o.id).sort();
      return {
        ok: ids.join(',') === 'M1,M9' && !sb.localStorage.getItem(KEY) && D.pendingInfo().count === 2,
        detail: JSON.stringify({ ids, oldKeyLeft: !!sb.localStorage.getItem(KEY), pending: D.pendingInfo().count }),
      };
    });

    /* ---------- طابور تالف عند التحميل: بيتحجز جانبًا في المخزنين ---------- */
    await runS('I123', 'a corrupt IndexedDB queue is set aside, not overwritten or ignored', async () => {
      const store = mkStore();
      const { sb, D } = mk(store);
      await store.set(QKEY, { ops: 'not-an-array' });
      await D.loadQueue();
      const info = D.pendingInfo();
      const kept = Object.keys(Object.fromEntries(Object.entries(sb.localStorage))).length;
      const keys = (sb.localStorage.key ? [] : []);
      const keptKeys = [];
      for (let i = 0; i < (sb.localStorage.length || 0); i++) { const k = sb.localStorage.key(i); if (k && /:corrupt:/.test(k)) keptKeys.push(k); }
      return {
        ok: info.count === 0 && !!info.corrupt && /corrupt/.test(String(info.corrupt.why)) && keptKeys.length === 1,
        detail: JSON.stringify({ count: info.count, corrupt: info.corrupt, keptKeys }),
      };
    });

    await runS('I123', 'a corrupt localStorage queue is set aside and does not block the IndexedDB one', async () => {
      const store = mkStore();
      const { sb, D } = mk(store);
      await store.set(QKEY, { at: '2026-01-01T00:00:00Z', seq: 3, ops: [Object.assign({ seq: 3, opId: 'op-m1', createdAt: '2026-01-01T00:00:00Z', actor: 'u-1', baseVersion: 'x' }, OP)] });
      sb.localStorage.setItem(KEY, '{"ops": [ {"n": "students", "k": "put" ');
      await D.loadQueue();
      const stored = await store.get(QKEY);
      const keptKeys = [];
      for (let i = 0; i < (sb.localStorage.length || 0); i++) { const k = sb.localStorage.key(i); if (k && /:corrupt:/.test(k)) keptKeys.push(k); }
      return {
        ok: (stored && stored.ops || []).length === 1 && keptKeys.length === 1 && D.pendingInfo().count === 1,
        detail: JSON.stringify({ ops: (stored && stored.ops || []).length, keptKeys, pending: D.pendingInfo().count }),
      };
    });

    /* ---------- القفل ما بيعيدش تنفيذ العملية لو هي نفسها رمت ---------- */
    await runS('I124', 'an operation that throws inside the lock runs once and the error comes out', async () => {
      const store = mkStore();
      const fake = makeFakeDB(seed);
      const sb = makeSandbox({ KTDB: fake.DB });
      let requests = 0, bodyRuns = 0;
      sb.navigator = { userAgent: 'gate', onLine: true, language: 'ar-EG',
        locks: { request: async (name, fn) => { requests++; return fn(); } } };
      sb.toast = () => {};
      load(sb, 'cloud-config.js'); load(sb, 'db.js');
      const real = sb.KTDB; sb.KTDB = fake.DB;
      ['queueGet', 'queueSet', 'queueDel', '__setQueueStore'].forEach(k => { if (real && typeof real[k] === 'function') sb.KTDB[k] = real[k]; });
      sb.KTDB.__setQueueStore(store);
      load(sb, 'data-service.js');
      const D = sb.KTData;
      D.setAccountScope('u-1');
      let threw = null;
      try { await D.__withQueueLock(async () => { bodyRuns++; throw new Error('العملية رمت'); }); }
      catch (e) { threw = e; }
      const failedRuns = bodyRuns, failedRequests = requests;
      /* والمسار الناجح: مرة واحدة برضه */
      requests = 0; bodyRuns = 0;
      await D.__withQueueLock(async () => { bodyRuns++; return 'ok'; });
      return {
        ok: failedRuns === 1 && failedRequests === 1 && !!threw && /رمت/.test(String(threw.message)) && bodyRuns === 1 && requests === 1,
        detail: JSON.stringify({ failedRuns, failedRequests, threw: threw ? String(threw.message) : null, okRuns: bodyRuns, okRequests: requests }),
      };
    });

    /* ---------- الكتابة على IDB بتتستنى قبل ما الحفظ يقول «معلّق» ---------- */
    await runS('I125', 'a queued save is durable before it reports itself pending', async () => {
      let resolveWrite = null;
      const store = mkStore();
      const slowSet = store.set;
      store.set = async (k, v) => { await new Promise(r => { resolveWrite = r; }); return slowSet(k, v); };
      const { fake, D } = mk(store);
      await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      fake.state.failWrites = true;
      D.state.students.push({ id: 'D1', name: 'مخدوم', grade: 'أولى ثانوي', active: true });
      let done = false;
      const p = D.commitQueued().then(r => { done = true; return r; });
      /* قبل ما الكتابة تخلص، الحفظ ما يكونش رجّع نتيجة */
      await new Promise(r => setTimeout(r, 30));
      const reportedEarly = done;
      if (resolveWrite) resolveWrite();
      const res = await p;
      return {
        ok: reportedEarly === false && res && res.pending > 0,
        detail: JSON.stringify({ reportedEarly, res }),
      };
    });

    /* ---------- FIX-023: كل مسار بيحذف بايتات الطابور، وضمانته ---------- */
    const qop = (id, at, seq, name) => ({ n: 'students', k: 'put', id, seq, opId: 'op-' + id, createdAt: at, actor: 'u-1', baseVersion: 'b', rec: { id, name: name || id, grade: 'أولى ثانوي', active: true } });

    await runS('I127', 'a merge keeps the order by time: the older edit is sent first and never overwrites the newer', async () => {
      const store = mkStore();
      const { fake, sb, D } = mk(store);
      /* IDB: تعديل أحدث (3 يناير). localStorage: تعديل أقدم (2 يناير) — حالة الترحيل نفسها */
      await store.set(QKEY, { at: '2026-01-03T00:00:00Z', seq: 5, ops: [qop('M1', '2026-01-03T00:00:00Z', 5, 'أحدث')] });
      sb.localStorage.setItem(KEY, JSON.stringify({ at: '2026-01-02T00:00:00Z', seq: 1, ops: [qop('M1', '2026-01-02T00:00:00Z', 1, 'أقدم')] }));
      await D.loadQueue();
      const stored = await store.get(QKEY);
      const order = (stored.ops || []).map(o => o.rec.name);
      /* وبعد الإرسال: آخر عملية بتوصل هي الأحدث، فالاسم على السيرفر يطلع «أحدث» */
      fake.state.failWrites = false;
      await D.flushPending();
      const sentNames = fake.state.sentBatches.flat().filter(o => o.s === 'students').map(o => o.d.name);
      const final = (fake.tables.students.find(r => r.id === 'M1') || {}).name;
      return {
        ok: order.join(',') === 'أقدم,أحدث' && (sentNames.length === 0 || sentNames[sentNames.length - 1] === 'أحدث') && final === 'أحدث',
        detail: JSON.stringify({ order, sentNames, final }),
      };
    });

    await runS('I128', 'when the corrupt copy cannot be made, the bytes are not deleted', async () => {
      const store = mkStore();
      const { sb, D } = mk(store);
      await store.set(QKEY, { at: '2026-01-01T00:00:00Z', seq: 3, ops: [qop('M1', '2026-01-01T00:00:00Z', 3)] });
      const bad = '{"ops": [ {"n": "students", "k": "put" ';
      sb.localStorage.setItem(KEY, bad);
      /* كل كتابة في localStorage بتفشل: مفيش نسخة تتحفظ */
      sb.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
      await D.loadQueue();
      const still = sb.localStorage.getItem(KEY);
      const log = D.queueDeletionLog();
      const blockedRelease = log.filter(r => r.reason === 'merged' && r.why === 'blocked');
      return {
        ok: still === bad && blockedRelease.length === 1,
        detail: JSON.stringify({ bytesKept: still === bad, log: log.slice(-3) }),
      };
    });

    await runS('I129', 'a corrupt IndexedDB record is not overwritten when its copy failed', async () => {
      const store = mkStore();
      const { sb, D } = mk(store);
      await store.set(QKEY, { ops: 'not-an-array', keep: 'x' });
      sb.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
      await D.loadQueue();
      const after = await store.get(QKEY);
      const info = D.pendingInfo();
      return {
        ok: after && after.ops === 'not-an-array' && info.blocked === true && info.count === 0,
        detail: JSON.stringify({ after, blocked: info.blocked }),
      };
    });

    await runS('I130', 'queued bytes leave only after a confirmed send', async () => {
      const store = mkStore();
      const { fake, D } = mk(store);
      await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      fake.state.failWrites = true;
      D.state.students.push({ id: 'U1', name: 'مخدوم', grade: 'أولى ثانوي', active: true });
      await D.commitQueued();
      await D.awaitQueuePersist();
      const keptAfterFail = (await store.get(QKEY) || {}).ops || [];
      const logAfterFail = D.queueDeletionLog().filter(r => r.reason === 'uploaded');
      fake.state.failWrites = false;
      await D.flushPending();
      await D.awaitQueuePersist();
      const goneAfterOk = !(await store.get(QKEY));
      return {
        ok: keptAfterFail.length === 1 && logAfterFail.length === 0 && goneAfterOk,
        detail: JSON.stringify({ keptAfterFail: keptAfterFail.length, uploadReleases: logAfterFail.length, goneAfterOk }),
      };
    });

    await runS('I131', 'a bare drop removes nothing; the user asking is what removes it', async () => {
      const store = mkStore();
      const { sb, D } = mk(store);
      await store.set(QKEY, { at: '2026-01-01T00:00:00Z', seq: 1, ops: [qop('M1', '2026-01-01T00:00:00Z', 1)] });
      await D.loadQueue();
      const bare = D.dropPending();
      const afterBare = (await store.get(QKEY) || {}).ops || [];
      D.dropPending({ userAsked: true });
      await D.awaitQueuePersist();
      const afterAsked = await store.get(QKEY);
      return {
        ok: bare && bare.removed === false && afterBare.length === 1 && !afterAsked,
        detail: JSON.stringify({ bare, afterBare: afterBare.length, afterAsked: !!afterAsked }),
      };
    });

    await runS('I132', 'no byte is deleted without a reason and a proof', async () => {
      const store = mkStore();
      const { sb, D } = mk(store);
      await store.set(QKEY, { at: '2026-01-01T00:00:00Z', seq: 1, ops: [qop('M1', '2026-01-01T00:00:00Z', 1)] });
      sb.localStorage.setItem(KEY, JSON.stringify({ at: '2026-01-02T00:00:00Z', seq: 2, ops: [qop('M2', '2026-01-02T00:00:00Z', 2)] }));
      await D.loadQueue();
      D.dropPending();
      D.dropPending({ userAsked: true });
      await D.awaitQueuePersist();
      const log = D.queueDeletionLog();
      const bad = log.filter(r => r.ok && !r.reason);
      const refusals = log.filter(r => !r.ok && r.why === 'no-proof');
      return {
        ok: bad.length === 0 && refusals.length >= 1 && log.every(r => typeof r.ok === 'boolean' && typeof r.reason === 'string'),
        detail: JSON.stringify({ entries: log.length, bad: bad.length, refusals: refusals.length }),
      };
    });

    await runS('I133', 'a quarantined copy is queue bytes too: it leaves only when the user asks', async () => {
      const store = mkStore();
      const { sb, D } = mk(store);
      await store.set(QKEY, { at: '2026-01-01T00:00:00Z', seq: 1, ops: [qop('M1', '2026-01-01T00:00:00Z', 1)] });
      sb.localStorage.setItem(KEY + ':corrupt:2026-01-01T00-00-00-000Z', '{"ops":[{"n":"students","k":"put","id":"M7"');
      await D.loadQueue();
      const bare = D.clearCorrupt(null);
      const keptAfterBare = !!sb.localStorage.getItem(KEY + ':corrupt:2026-01-01T00-00-00-000Z');
      const refused = D.queueDeletionLog().filter(r => r.reason === 'corrupt-copy' && r.why === 'no-proof');
      const asked = D.clearCorrupt(null, { userAsked: true });
      const goneAfterAsked = !sb.localStorage.getItem(KEY + ':corrupt:2026-01-01T00-00-00-000Z');
      const okLog = D.queueDeletionLog().filter(r => r.reason === 'corrupt-copy' && r.ok);
      return {
        ok: bare && bare.removed === false && keptAfterBare && refused.length === 1
          && asked && asked.removed === true && goneAfterAsked && okLog.length === 1,
        detail: JSON.stringify({ bare, keptAfterBare, refused: refused.length, asked, goneAfterAsked, okLog: okLog.length }),
      };
    });

    await runS('I137', 'the IndexedDB corrupt copy is owned: listed, kept bare, removed on request', async () => {
      const store = mkStore();
      const { sb, D } = mk(store);
      await store.set(QKEY, { ops: 'not-an-array', keep: 'x' });
      await D.loadQueue();
      const copies = D.corruptKeys();
      const listed = copies.length === 1 && copies[0].indexOf('kt-pending-writes-v1') === 0 && /:corrupt:/.test(copies[0]);
      const bare = D.clearCorrupt(null);
      const keptAfterBare = !!sb.localStorage.getItem(copies[0] || 'x');
      const asked = D.clearCorrupt(null, { userAsked: true });
      const goneAfterAsked = !sb.localStorage.getItem(copies[0] || 'x');
      const logged = D.queueDeletionLog().filter(r => r.reason === 'corrupt-copy' && r.ok).length;
      return {
        ok: listed && bare && bare.removed === false && keptAfterBare && asked && asked.removed === true && goneAfterAsked && logged === 1,
        detail: JSON.stringify({ copies, listed, bare, keptAfterBare, asked, goneAfterAsked, logged }),
      };
    });

    await runS('I138', 'a corrupt IndexedDB queue keeps the block closed even with localStorage clean', async () => {
      const store = mkStore();
      const { sb, D } = mk(store);
      await store.set(QKEY, { ops: 'not-an-array' });
      await D.loadQueue();
      /* localStorage سليم/فاضي تمامًا، والفساد في IDB */
      const bare = D.clearCorrupt(null, { userAsked: false });
      const blockedWhileCorrupt = bare.blocked === true && bare.idbCorrupt === true;
      const info = D.pendingInfo();
      const asked = D.clearCorrupt(null, { userAsked: true });
      await new Promise(r => setTimeout(r, 20));
      const after = D.pendingInfo();
      const recordGone = !(await store.get(QKEY));
      const released = D.queueDeletionLog().filter(r => r.reason === 'user-clear-idb-corrupt' && r.ok).length;
      return {
        ok: blockedWhileCorrupt && info.blocked === true && /idb/.test(String(info.corrupt && info.corrupt.why))
          && recordGone && released === 1 && after.blocked === false,
        detail: JSON.stringify({ blockedWhileCorrupt, infoBlocked: info.blocked, why: info.corrupt && info.corrupt.why, recordGone, released, afterBlocked: after.blocked }),
      };
    });

    await runS('I139', 'a partial write during the merge keeps the old bytes and loses nothing', async () => {
      const store = mkStore({ partial: true });
      const { sb, D } = mk(store);
      const legacy = { at: '2026-01-02T00:00:00Z', seq: 2, ops: [qop('M1', '2026-01-01T00:00:00Z', 1), qop('M2', '2026-01-02T00:00:00Z', 2)] };
      sb.localStorage.setItem(KEY, JSON.stringify(legacy));
      await D.loadQueue();
      const info = D.queueBackendInfo();
      const sourceKept = !!sb.localStorage.getItem(KEY);
      const inMemory = D.pendingInfo().count;
      const stored = (await store.get(QKEY) || {}).ops || [];
      return {
        ok: sourceKept && info.migrated && info.migrated.ok === false && /verify-failed/.test(String(info.migrated.reason)) && inMemory === 2 && stored.length === 1,
        detail: JSON.stringify({ sourceKept, migrated: info.migrated, inMemory, stored: stored.length }),
      };
    });

    await runS('I144', 'a complete write releases the old bytes only after every op is verified', async () => {
      const store = mkStore();
      const { sb, D } = mk(store);
      sb.localStorage.setItem(KEY, JSON.stringify({ at: '2026-01-02T00:00:00Z', seq: 2, ops: [qop('M1', '2026-01-01T00:00:00Z', 1), qop('M2', '2026-01-02T00:00:00Z', 2)] }));
      await D.loadQueue();
      const info = D.queueBackendInfo();
      const stored = (await store.get(QKEY) || {}).ops || [];
      return {
        ok: info.migrated && info.migrated.ok === true && stored.length === 2 && !sb.localStorage.getItem(KEY) && D.pendingInfo().count === 2,
        detail: JSON.stringify({ migrated: info.migrated, stored: stored.length, sourceKept: !!sb.localStorage.getItem(KEY) }),
      };
    });

    await runS('I136', 'clearing the side copies leaves the block pointing at what is still there', async () => {
      const store = mkStore();
      const { sb, D } = mk(store);
      await store.set(QKEY, { at: '2026-01-01T00:00:00Z', seq: 1, ops: [qop('M1', '2026-01-01T00:00:00Z', 1)] });
      /* نسخة محجوزة جانبًا، وبايتات تالفة لسه في مكانها تحت مفتاح الطابور */
      sb.localStorage.setItem(KEY + ':corrupt:2026-01-01T00-00-00-000Z', '{"ops":[{"n":"students"');
      await D.loadQueue();
      sb.localStorage.setItem(KEY, '{"ops": [ {"n": "students", "k": "put" ');
      /* المستخدم مسح النسخ المحجوزة: البايتات التالفة لسه مكانها، فالقفل لازم يفضل مقفول */
      D.clearCorrupt(null, { userAsked: true });
      const after = D.pendingInfo();
      const copyGone = !sb.localStorage.getItem(KEY + ':corrupt:2026-01-01T00-00-00-000Z');
      const stillThere = !!sb.localStorage.getItem(KEY);
      /* وبعد ما البايتات نفسها تتشال، القفل لازم يتفتح في نفس النداء */
      D.discardCorruptInPlace();
      const settled = D.pendingInfo();
      return {
        ok: copyGone && stillThere && after.blocked === true && settled.blocked === false && settled.corrupt === null,
        detail: JSON.stringify({ copyGone, stillThere, afterBlocked: after.blocked, settledBlocked: settled.blocked, corrupt: settled.corrupt }),
      };
    });

    await runS('I141', 'a failed snapshot write is reported, and the app keeps working on the server', async () => {
      const store = mkStore();
      const { fake, sb, D, toasts } = mk(store);
      /* نسخة الجهاز بترفض الكتابة، وده مش بيوقف أي حاجة تانية */
      sb.KTRole = { get: () => ({ role: 'admin', name: 'أمين' }), isAdmin: () => true };
      sb.KTDB.snapshotSave = async () => ({ ok: false, reason: 'quota' });
      await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      const failed = D.pendingInfo().snapshotError;
      const said = toasts.some(t => /نسخة الجهاز/.test(String(t)));
      /* وبعد ما الكتابة تنجح، الخطأ بيتشال */
      sb.KTDB.snapshotSave = async () => ({ ok: true });
      await D.snapshotAttempt('save');
      const cleared = D.pendingInfo().snapshotError;
      const students = D.state.students.length;
      return {
        ok: !!failed && failed.reason === 'quota' && said && cleared === null && students === 1,
        detail: JSON.stringify({ failed, said, cleared, students }),
      };
    });

    await runS('I142', 'a corruption that appears after the open is caught before anything is written', async () => {
      const store = mkStore();
      const { fake, D } = mk(store);
      await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      /* السجل بقى تالفًا والتطبيق مفتوح: الفحص بيحصل عند أول إرسال، مش بس عند الفتح */
      await store.set(QKEY, { ops: 'not-an-array' });
      fake.state.failWrites = true;
      await D.flushPending();
      const info = D.pendingInfo();
      const after = await store.get(QKEY);
      const copies = D.corruptKeys();
      return {
        ok: info.blocked === true && /idb/.test(String(info.corrupt && info.corrupt.why))
          && after && after.ops === 'not-an-array' && copies.length === 1,
        detail: JSON.stringify({ blocked: info.blocked, why: info.corrupt && info.corrupt.why, untouched: after && after.ops === 'not-an-array', copies: copies.length }),
      };
    });

    await runS('I143', 'a second account cannot read, upload or delete the first account queue', async () => {
      const store = mkStore();
      const { fake, D } = mk(store);
      D.setAccountScope('owner-1');
      await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      fake.state.failWrites = true;
      D.state.students.push({ id: 'OWN1', name: 'شغل المالك', grade: 'أولى ثانوي', active: true });
      await D.commitQueued();
      await D.awaitQueuePersist();
      const ownerPending = D.pendingInfo().count;
      const ownerRecord = await store.get('queue:owner-1');
      /* حساب تاني على نفس الجهاز */
      D.setAccountScope('servant-2');
      const seen = D.pendingInfo().count;
      fake.state.failWrites = false;
      fake.state.sentBatches.length = 0;
      await D.flushPending();
      const uploadedByB = fake.state.sentBatches.flat().map(o => o.id);
      D.dropPending({ userAsked: true });
      await D.awaitQueuePersist();
      const ownerStillThere = await store.get('queue:owner-1');
      /* رجوع المالك: شغله لسه مكانه وبيترفع */
      D.setAccountScope('owner-1');
      await D.loadQueue();
      const back = D.pendingInfo().count;
      await D.flushPending();
      const uploadedByOwner = fake.state.sentBatches.flat().map(o => o.id);
      return {
        ok: ownerPending === 1 && seen === 0 && uploadedByB.length === 0
          && !!ownerRecord && !!ownerStillThere && back === 1 && uploadedByOwner.indexOf('OWN1') >= 0,
        detail: JSON.stringify({ ownerPending, seen, uploadedByB, ownerStillThere: !!ownerStillThere, back, uploadedByOwner }),
      };
    });

    await runS('I145', 'clearing the side copy never deletes a queue that is healthy now', async () => {
      const store = mkStore();
      const { D } = mk(store);
      /* فساد IDB اتلقى والعلم اتسلّح، وبعدها كتابة سليمة (دمج من تبويب تاني) وقعت فوق السجل */
      await store.set(QKEY, { ops: 'not-an-array' });
      await D.loadQueue();
      const flagged = D.pendingInfo().idbCorrupt;
      await store.set(QKEY, { at: '2026-01-03T00:00:00Z', seq: 1, ops: [qop('M1', '2026-01-03T00:00:00Z', 1)] });
      /* المستخدم مسح النسخة المحجوزة: ممنوع يمسح الطابور السليم اللي بقى مكانها */
      D.clearCorrupt(null, { userAsked: true });
      await new Promise(r => setTimeout(r, 30));
      const after = await store.get(QKEY);
      const info = D.pendingInfo();
      return {
        ok: flagged === true && !!after && Array.isArray(after.ops) && after.ops.length === 1
          && info.blocked === false && info.idbCorrupt === false,
        detail: JSON.stringify({ flagged, afterOps: after && after.ops && after.ops.length, count: info.count, blocked: info.blocked, idb: info.idbCorrupt }),
      };
    });

    await runS('I150', 'corruption does not follow the account into a healthy second account', async () => {
      const store = mkStore();
      const { D } = mk(store);
      D.setAccountScope('acc-a');
      await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      await store.set('queue:acc-a', { ops: 'not-an-array' });
      await D.inspectQueueStore();
      const aBlocked = D.pendingInfo().blocked, aIdb = D.pendingInfo().idbCorrupt;
      /* حساب تاني سليم على نفس الجهاز */
      await store.set('queue:acc-b', { at: '2026-01-04T00:00:00Z', seq: 1, ops: [qop('M2', '2026-01-04T00:00:00Z', 1)] });
      D.setAccountScope('acc-b');
      /* العلم لازم يتصفّر مع تغيير النطاق نفسه — قبل أي قراءة تالية تداري الغلط */
      const atSwitch = D.pendingInfo();
      await D.loadQueue();
      const b = D.pendingInfo();
      /* ومسح النسخ عند ب ما يمسحش طابور ب السليم */
      D.clearCorrupt(null, { userAsked: true });
      await new Promise(r => setTimeout(r, 30));
      const bRecord = await store.get('queue:acc-b');
      return {
        ok: aBlocked === true && aIdb === true && atSwitch.idbCorrupt === false && b.blocked === false && b.idbCorrupt === false
          && b.count === 1 && !!bRecord && Array.isArray(bRecord.ops) && bRecord.ops.length === 1,
        detail: JSON.stringify({ aBlocked, aIdb, bBlocked: b.blocked, bIdb: b.idbCorrupt, bCount: b.count, bRecordOps: bRecord && bRecord.ops && bRecord.ops.length }),
      };
    });

    await runS('I146', 'a corruption that appears while open is copied out before any write', async () => {
      const store = mkStore();
      const { fake, D } = mk(store);
      await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      /* سجل تالف ظهر بعد الفتح، والكاش فيه شغل — الكتابة الجديدة ممنوع تدوس عليه */
      await store.set(QKEY, { ops: 'not-an-array', keep: 1 });
      fake.state.failWrites = true;
      D.state.students.push({ id: 'W1', name: 'مخدوم', grade: 'أولى ثانوي', active: true });
      const res = await D.commitQueued();
      await D.awaitQueuePersist();
      const after = await store.get(QKEY);
      const copies = D.corruptKeys();
      return {
        ok: after && after.ops === 'not-an-array' && copies.length >= 1 && D.pendingInfo().blocked === true
          && !!(res && res.notStored === true),
        detail: JSON.stringify({ untouched: after && after.ops === 'not-an-array', copies: copies.length, blocked: D.pendingInfo().blocked, res }),
      };
    });

    await runS('I147', 'an old copy under the IDB key prefix is listed, downloadable and clearable', async () => {
      const store = mkStore();
      const { sb, D } = mk(store);
      await store.set(QKEY, { at: '2026-01-01T00:00:00Z', seq: 1, ops: [qop('M1', '2026-01-01T00:00:00Z', 1)] });
      const oldKey = 'queue:u-1:corrupt:2026-01-01T00-00-00-000Z';
      sb.localStorage.setItem(oldKey, '{"ops":"old corrupt bytes"}');
      await D.loadQueue();
      const listed = D.corruptKeys().indexOf(oldKey) >= 0;
      const readable = D.readCorrupt(oldKey);
      const bare = D.clearCorrupt(null);
      const keptAfterBare = !!sb.localStorage.getItem(oldKey);
      const asked = D.clearCorrupt(null, { userAsked: true });
      const goneAfterAsked = !sb.localStorage.getItem(oldKey);
      /* الحساب التاني: مفتاح الحساب الأول بره نطاقه — ما يقراهوش وما يمسحهوش */
      sb.localStorage.setItem(oldKey, '{"ops":"old corrupt bytes"}');
      D.setAccountScope('u-2');
      const otherRead = D.readCorrupt(oldKey);
      const otherClear = D.clearCorrupt([oldKey], { userAsked: true });
      const keptForFirst = !!sb.localStorage.getItem(oldKey);
      D.setAccountScope('u-1');
      return {
        ok: listed && readable === '{"ops":"old corrupt bytes"}' && bare && bare.removed === false && keptAfterBare && asked && asked.removed === true && goneAfterAsked
          && otherRead === null && otherClear && otherClear.removed === false && keptForFirst,
        detail: JSON.stringify({ listed, readable: !!readable, bare, keptAfterBare, asked, goneAfterAsked, otherRead: otherRead === null ? 'null' : 'value', otherClear: otherClear && otherClear.removed, keptForFirst }),
      };
    });

    await runS('I148', 'no decision is taken without a proof that came from a read', async () => {
      const store = mkStore();
      const { D } = mk(store);
      D.setAccountScope('u-1');
      const literalStored = D.decide('stored', { ok: true }, 'x');                       /* حرفي: مرفوض */
      const readStored = D.decide('stored', { ok: true, from: 'read-back' }, 'x');
      const failedRead = D.decide('stored', { ok: false, from: 'read-back' }, 'x');
      const literalUnlock = D.decide('unlocked', { classified: true, corrupt: false }, 'x');
      const readUnlock = D.decide('unlocked', { classified: true, corrupt: false, from: 'read' }, 'x');
      const stillCorrupt = D.decide('unlocked', { classified: true, corrupt: true, from: 'read' }, 'x');
      const noProofRemove = D.decide('removed', {}, 'x');
      const askedRemove = D.decide('removed', { userAsked: true }, 'x');
      const unknown = D.decide('nonsense', { ok: true }, 'x');
      const refusals = D.decisionTrace().filter(r => !r.ok && r.why === 'no-proof').length;
      return {
        ok: literalStored === false && readStored === true && failedRead === false
          && literalUnlock === false && readUnlock === true && stillCorrupt === false
          && noProofRemove === false && askedRemove === true && unknown === false && refusals === 5,
        detail: JSON.stringify({ literalStored, readStored, failedRead, literalUnlock, readUnlock, stillCorrupt, noProofRemove, askedRemove, unknown, refusals }),
      };
    });

    await runS('I151', 'a scope change in the middle of a load writes nothing into the other account', async () => {
      const store = mkStore();
      /* مخزن بطيء: القراءة بتستغرق وقت، فالحساب بيتغيّر في النص */
      const slowGet = store.get;
      store.get = async k => { await new Promise(r => setTimeout(r, 30)); return slowGet(k); };
      const { D } = mk(store);
      D.setAccountScope('acc-a');
      await store.set('queue:acc-a', { at: '2026-01-01T00:00:00Z', seq: 2, ops: [qop('A1', '2026-01-01T00:00:00Z', 1)] });
      const pendingLoad = D.loadQueue();          /* بدأت لحساب A */
      await new Promise(r => setTimeout(r, 5));
      D.setAccountScope('acc-b');                 /* الحساب اتغيّر قبل ما القراءة تخلص */
      const out = await pendingLoad;
      await new Promise(r => setTimeout(r, 40));
      const bRecord = await slowGet('queue:acc-b');
      const info = D.pendingInfo();
      return {
        ok: out === null && !bRecord && info.count === 0,
        detail: JSON.stringify({ out: out === null ? 'null' : 'value', bRecord: !!bRecord, count: info.count }),
      };
    });

    /* ---------- حدود الـawait: النطاق بيتبدل عند الحدّ نفسه، مش بالوقت ----------
       مخزن بيستدعي هوك عند كل قراءة/كتابة/حذف، فالنطاق بيتغيّر جوه الـawait بعينه.
       الشرط في كل فحص: صفر أثر على الحساب التاني، وعمليات A تفضل في سجله. */
    const mkStoreHook = () => {
      const map = new Map();
      const st = { gets: 0, sets: 0, dels: 0, map, onGet: null, onSet: null, onDel: null };
      st.get = async k => { st.gets++; const v = map.has(k) ? JSON.parse(map.get(k)) : null; if (st.onGet) await st.onGet(k, v); return v; };
      st.set = async (k, v) => { st.sets++; map.set(k, JSON.stringify(v)); if (st.onSet) await st.onSet(k, v); };
      st.del = async k => { st.dels++; map.delete(k); if (st.onDel) await st.onDel(k); };
      return st;
    };
    const settle = (ms = 80) => new Promise(r => setTimeout(r, ms));

    await runS('I153', 'a scope change during the merge write leaves the other account empty and A\'s ops in A\'s record', async () => {
      const store = mkStoreHook();
      const { D, toasts } = mk(store);
      D.setAccountScope('acc-a');
      await store.set('queue:acc-a', { at: '2026-01-01T00:00:00Z', seq: 1, ops: [qop('A1', '2026-01-01T00:00:00Z', 1)] });
      /* التبديل يقع جوه await queueSet بتاع كتابة الدمج */
      store.onSet = async k => { if (k === 'queue:acc-a') { store.onSet = null; D.setAccountScope('acc-b'); } };
      const out = await D.loadQueue();
      await settle();
      const bRec = store.map.get('queue:acc-b') || null;
      const aRec = JSON.parse(store.map.get('queue:acc-a') || 'null');
      const info = D.pendingInfo();
      return {
        ok: info.count === 0 && !bRec && !!aRec && aRec.ops.length === 1 && toasts.length === 0,
        detail: JSON.stringify({ out: out === null ? 'null' : 'value', bRecord: !!bRec, aOps: aRec ? aRec.ops.length : null, count: info.count, toasts: toasts.length }),
      };
    });

    await runS('I154', 'a scope change during the verify read releases nothing and puts nothing in the other account', async () => {
      const store = mkStoreHook();
      const { D, sb, toasts } = mk(store);
      D.setAccountScope('acc-a');
      await store.set('queue:acc-a', { at: '2026-01-01T00:00:00Z', seq: 1, ops: [qop('A1', '2026-01-01T00:00:00Z', 1)] });
      /* النسخة القديمة في localStorage: هي اللي بتتمسح بعد الدمج لو التحقق عدّى */
      sb.localStorage.setItem('kt-pending-writes-v1:acc-a', JSON.stringify({ at: '2026-01-01T00:00:00Z', ops: [qop('A2', '2026-01-01T00:00:01Z', 2)] }));
      let reads = 0;
      store.onGet = async k => { if (k === 'queue:acc-a' && ++reads === 2) { store.onGet = null; D.setAccountScope('acc-b'); } };
      const out = await D.loadQueue();
      await settle();
      const released = D.queueDeletionLog().filter(d => d.reason === 'merged' && d.ok);
      const legacyLeft = !!sb.localStorage.getItem('kt-pending-writes-v1:acc-a');
      const info = D.pendingInfo();
      /* الأثر على الحساب التاني: فشل تحقق A مش «الطابور مش محفوظ على الجهاز» عند B،
         وما فيش حذف ولا تصفير قفل بيحصل بعد ما النطاق اتحرك. */
      return {
        ok: info.count === 0 && released.length === 0 && legacyLeft && toasts.length === 0 && info.notStored === false,
        detail: JSON.stringify({ out: out === null ? 'null' : 'value', count: info.count, released: released.length, legacyLeft, notStored: info.notStored, toasts: toasts.length, migrated: info.migrated }),
      };
    });

    await runS('I155', 'corruption found after a scope change is quarantined under A\'s prefix and does not lock the other account', async () => {
      const store = mkStoreHook();
      const { D, sb, fake } = mk(store);
      D.setAccountScope('acc-a');
      store.map.set('queue:acc-a', JSON.stringify({ ops: 'not-an-array' }));
      /* عملية معلّقة عشان persistQueue يشتغل فعلًا */
      D.state.students.push({ id: 'N1', name: 'جديد', grade: 'أولى ثانوي', active: true });
      fake.state.failWrites = true;
      store.onGet = async k => { if (k === 'queue:acc-a') { store.onGet = null; D.setAccountScope('acc-b'); } };
      await D.commitQueued();
      await D.awaitQueuePersist();
      await settle();
      const keys = Object.keys(sb.localStorage._dump()).filter(k => k.includes(':corrupt:'));
      const underB = keys.filter(k => k.startsWith('kt-pending-writes-v1:acc-b'));
      const info = D.pendingInfo();
      return {
        ok: underB.length === 0 && info.blocked === false && !info.corrupt,
        detail: JSON.stringify({ keys, underB, blocked: info.blocked, corrupt: !!info.corrupt }),
      };
    });

    await runS('I157', 'a late deferred clear from A does not open the other account\'s corruption lock', async () => {
      const store = mkStoreHook();
      const { D } = mk(store);
      D.setAccountScope('acc-a');
      store.map.set('queue:acc-a', JSON.stringify({ ops: 'not-an-array' }));
      await D.loadQueue();
      const aCorrupt = D.pendingInfo().idbCorrupt;
      /* B عنده فساد حقيقي في سجله */
      store.map.set('queue:acc-b', JSON.stringify({ ops: 'also-bad' }));
      store.onDel = async k => {
        if (k === 'queue:acc-a') {
          store.onDel = null;
          D.setAccountScope('acc-b');
          await settle(60);            /* تحميل B يخلص قبل ما تكمل دالة A المؤجلة */
        }
      };
      D.clearCorrupt(D.corruptKeys(), { userAsked: true });
      await settle(160);
      const info = D.pendingInfo();
      return {
        ok: aCorrupt === true && info.idbCorrupt === true,
        detail: JSON.stringify({ aCorrupt, bIdbCorrupt: info.idbCorrupt, blocked: info.blocked }),
      };
    });

    await runS('I158', 'a scope change during the send leaves the other account\'s queue and rejections untouched', async () => {
      const store = mkStoreHook();
      /* B عنده شغل معلّق خاص بيه، على نفس معرّف الصف اللي A بيعدّله */
      store.map.set('queue:acc-b', JSON.stringify({ at: '2026-01-01T00:00:00Z', seq: 1, ops: [qop('S1', '2026-01-01T00:00:00Z', 1, 'اسم B')] }));
      /* الجلسة الأولى: A بيحفظ وهو أوفلاين، فالعملية تفضل في طابوره */
      const a = mk(store);
      a.D.setAccountScope('acc-a');
      a.fake.state.failWrites = true;
      a.D.state.students.push({ id: 'S9', name: 'عملية A', grade: 'أولى ثانوي', active: true });
      await a.D.commitQueued();
      await a.D.awaitQueuePersist();
      const aQueued = JSON.parse(store.map.get('queue:acc-a') || 'null');
      /* الجلسة التانية: نفس المخزن، تطبيق جديد — الطابور يرجع للذاكرة من سجله */
      const b = mk(store);
      b.D.setAccountScope('acc-a');
      await b.D.loadQueue();
      const loaded = b.D.pendingInfo().count;
      b.D.state.students.push({ id: 'S8', name: 'تعديل A التاني', grade: 'أولى ثانوي', active: true });
      let switched = false;
      /* الرفض الدائم بيقع أثناء الإرسال، والحساب بيتبدّل في نفس اللحظة */
      b.fake.state.rejectWhen = () => { if (!switched) { switched = true; b.D.setAccountScope('acc-b'); } return true; };
      b.fake.state.rejectError = { code: 'server', message: 'السيرفر رفض العملية.', cause: { code: 'P0001', message: 'رفض دائم' } };
      await b.D.flushPending();
      await settle();
      const bRec = JSON.parse(store.map.get('queue:acc-b') || 'null');
      const info = b.D.pendingInfo();
      return {
        ok: switched && loaded === 1 && info.rejected === 0 && !!bRec && bRec.ops.length === 1 && bRec.ops[0].rec.name === 'اسم B' && !!aQueued && aQueued.ops.length === 1,
        detail: JSON.stringify({ switched, loaded, rejected: info.rejected, bOps: bRec ? bRec.ops.map(o => o.id) : null, aOps: aQueued ? aQueued.ops.length : null, count: info.count, tx: b.fake.state.transactions.length }),
      };
    });

    await runS('I159', 'a scope change during the snapshot boot does not apply the other account\'s ops to this snapshot', async () => {
      const store = mkStoreHook();
      /* B عنده عملية معلّقة على صف بيختلف عن صفوف اللقطة */
      store.map.set('queue:acc-b', JSON.stringify({ at: '2026-01-01T00:00:00Z', seq: 1, ops: [qop('B1', '2026-01-01T00:00:00Z', 1, 'اسم B')] }));
      const { D } = mk(store);
      D.setAccountScope('acc-a');
      store.onGet = async k => { if (k === 'queue:acc-a') { store.onGet = null; D.setAccountScope('acc-b'); } };
      const rec = { at: '2026-01-01T00:00:00Z', role: 'admin', which: 'primary', data: { students: [{ id: 'S1', name: 'مخدوم اللقطة', grade: 'أولى ثانوي', active: true }], meetings: [], attendance: [], servants: [], auditLog: [], outreach: [], settings: {} } };
      /* afterLoad بيكتب تعديل على حالة اللقطة: هو اللي كان بيطلع diff مختلط في طابور B */
      await D.initFromSnapshot(rec, { normalize: d => d, dataVersion: 7, afterLoad: st => { st.students.push({ id: 'S7', name: 'تعديل اللقطة', grade: 'أولى ثانوي', active: true }); return true; } });
      await settle();
      const bRec = JSON.parse(store.map.get('queue:acc-b') || 'null');
      const bIds = bRec ? bRec.ops.map(o => o.id) : [];
      const stateHasB = (D.state.students || []).some(r => r.id === 'B1');
      return {
        ok: !stateHasB && bIds.length === 1 && bIds[0] === 'B1',
        detail: JSON.stringify({ stateHasB, bIds, count: D.pendingInfo().count }),
      };
    });

    await runS('I160', 'a scope change during init does not send the other account\'s queue on top of this state', async () => {
      const store = mkStoreHook();
      store.map.set('queue:acc-a', JSON.stringify({ at: '2026-01-01T00:00:00Z', seq: 1, ops: [qop('A1', '2026-01-01T00:00:00Z', 1, 'اسم A')] }));
      store.map.set('queue:acc-b', JSON.stringify({ at: '2026-01-01T00:00:00Z', seq: 1, ops: [qop('B1', '2026-01-01T00:00:00Z', 1, 'اسم B')] }));
      const { D, fake } = mk(store);
      D.setAccountScope('acc-a');
      /* التبديل بيقع أثناء تحميل طابور الإقلاع، قبل أي إرسال */
      store.onGet = async k => { if (k === 'queue:acc-a') { store.onGet = null; D.setAccountScope('acc-b'); } };
      await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      await settle();
      const sentIds = (fake.state.sentBatches || []).flat().map(o => o.id);
      const bRec = JSON.parse(store.map.get('queue:acc-b') || 'null');
      return {
        ok: !sentIds.includes('B1') && !!bRec && bRec.ops.length === 1,
        detail: JSON.stringify({ sentIds, bOps: bRec ? bRec.ops.map(o => o.id) : null }),
      };
    });

    await runS('I162', 'a queued op carries the row revision the server last reported, and the wire op carries it', async () => {
      const store = mkStore();
      const { D, fake } = mk(store);
      D.state.students.push({ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true });
      D.noteRevs([{ store: 'students', id: 'S1', rev: 4 }]);
      const seen = D.revOf('students', 'S1');
      fake.state.failWrites = true;
      D.state.students.find(x => x.id === 'S1').name = 'أحمد المعدّل';
      await D.commitQueued();
      await D.awaitQueuePersist();
      const queued = JSON.parse(store.map.get('queue:u-1') || 'null');
      const queuedBase = queued && queued.ops[0] ? queued.ops[0].baseRev : null;
      /* العملية اللي بتسافر: db.js بيسأل decorateOp قبل ما يبعتها */
      const wire = D.decorateOp({ s: 'students', o: 'put', id: 'S1', d: { id: 'S1' } });
      /* تعديل مبني على نسخة أقدم من اللي شفناه ما بيتبدّلش أساسه */
      const keptBase = D.decorateOp({ s: 'students', o: 'put', id: 'S1', baseRev: 2, d: { id: 'S1' } }) || {};
      const delOp = D.decorateOp({ s: 'students', o: 'del', id: 'S1' });
      /* التقرير بيرجّع النسخة الجديدة 5، فالتعديل اللي بعده يتبني على 5 */
      D.reconcileReport([], { revs: [{ store: 'students', id: 'S1', rev: 5 }] });
      const after = D.revOf('students', 'S1');
      const wireAfter = D.decorateOp({ s: 'students', o: 'put', id: 'S1', d: { id: 'S1' } });
      return {
        ok: seen === 4 && queuedBase === 4 && wire && wire.baseRev === 4
          && delOp && delOp.baseRev === 4 && !('baseRev' in keptBase) && after === 5 && wireAfter && wireAfter.baseRev === 5,
        detail: JSON.stringify({ seen, queuedBase, wire: wire && wire.baseRev, keptBaseOverwritten: 'baseRev' in keptBase, del: delOp && delOp.baseRev, after, wireAfter: wireAfter && wireAfter.baseRev }),
      };
    });

    await runS('I163', 'a conflict row is refused without the other version and carries both when it has it', async () => {
      const store = mkStore();
      const { D } = mk(store);
      const op = { n: 'students', k: 'put', id: 'S1', opId: 'op-c1', createdAt: '2026-01-01T00:00:00Z', actor: 'u-1', baseVersion: 'b', baseRev: 3, rec: { id: 'S1', name: 'اسمي', phone: '111' } };
      /* تقرير من غير نسخة الطرف التاني: ما يصحّش يبقى صف */
      const bare = D.reconcileReport([op], { revs: [], conflicts: [{ store: 'students', id: 'S1' }] });
      const afterBare = D.rejectedInfo().length;
      /* تقرير فيه نسخة الطرف التاني: صف واحد، وفيه الفرق حقلًا بحقل */
      const full = D.reconcileReport([op], { revs: [], conflicts: [{ store: 'students', id: 'S1', rev: 4, by: 'خادم تاني', at: '2026-01-02T10:00:00Z', server: { id: 'S1', name: 'اسمه', phone: '111' } }] });
      const rows = D.rejectedInfo();
      const row = rows[rows.length - 1] || null;
      const diff = row ? D.conflictDiff(row) : [];
      return {
        ok: bare.conflicts === 0 && afterBare === 0 && full.conflicts === 1 && !!row && row.kind === 'conflict'
          && row.conflict && row.conflict.theirs && row.conflict.theirs.name === 'اسمه' && row.conflict.who === 'خادم تاني'
          && diff.length === 1 && diff[0].field === 'name' && diff[0].mine === 'اسمي' && diff[0].theirs === 'اسمه',
        detail: JSON.stringify({ bare: bare.conflicts, afterBare, full: full.conflicts, kind: row && row.kind, conflict: row && row.conflict, diff }),
      };
    });

    await runS('I164', 'the attendance mark carries the tap time into the upload, not the upload time', async () => {
      const store = mkStore();
      const { D, fake } = mk(store);
      const tap = '2026-01-01T18:00:00.000Z';
      D.state.attendance.push({ id: 'A9', meetingId: 'W1', studentId: 'S1', status: 'present', markedAt: tap });
      fake.state.failWrites = true;
      await D.commitQueued();
      await D.awaitQueuePersist();
      const queued = JSON.parse(store.map.get('queue:u-1') || 'null');
      const qopA = queued && queued.ops.find(o => o.n === 'attendance');
      /* العملية اللي بتسافر: markedAt من وقت الضغطة، مش وقت الرفع */
      const wire = D.decorateOp({ s: 'attendance', o: 'put', id: 'A9', d: { id: 'A9', status: 'present', markedAt: tap } });
      const later = D.decorateOp({ s: 'attendance', o: 'put', id: 'A9', markedAt: '2026-01-01T21:00:00.000Z', d: { id: 'A9', markedAt: tap } }) || {};
      return {
        ok: !!qopA && qopA.rec && qopA.rec.markedAt === tap && wire && wire.markedAt === tap && !('markedAt' in later),
        detail: JSON.stringify({ queued: qopA && qopA.rec && qopA.rec.markedAt, wire: wire && wire.markedAt, laterOverwritten: 'markedAt' in later }),
      };
    });

    await runS('I168', 'a scope change during the boot metadata read stops the boot instead of finishing it on the other account', async () => {
      const store = mkStore();
      const { D, fake } = mk(store);
      /* A عنده شغل معلّق: هو اللي كان بيتبعت لحساب تاني لو الإقلاع كمّل */
      store.map.set('queue:acc-a', JSON.stringify({ at: '2026-01-01T00:00:00Z', seq: 1, ops: [qop('A1', '2026-01-01T00:00:00Z', 1, 'اسم A')] }));
      D.setAccountScope('acc-a');
      /* قاعدة جديدة بلا علامة ترحيل: الإقلاع هيمشي على مسار الإنشاء الأول، وهو مسار بيكتب */
      fake.tables.metadata.length = 0;
      const realCounts = fake.DB.countsAll;
      let switched = false;
      /* التبديل يقع جوه قراءة الأعداد: بعدها الإنشاء الأول بيكتب بيانات وعلامة ترحيل */
      fake.DB.countsAll = async () => { const v = await realCounts(); if (!switched) { switched = true; D.setAccountScope('acc-b'); } return v; };
      const metaBefore = JSON.stringify(fake.tables.metadata);
      const info = await D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      await settle();
      const metaAfter = JSON.stringify(fake.tables.metadata);
      const writes = metaBefore === metaAfter ? 0 : 1;
      const sent = (fake.state.sentBatches || []).flat().map(o => o.id);
      const stateIds = (D.state.students || []).map(r => r.id);
      return {
        ok: switched && !!info && info.source === 'scope-changed' && writes === 0 && sent.length === 0 && !stateIds.includes('A1'),
        detail: JSON.stringify({ switched, source: info && info.source, metaChanged: metaBefore !== metaAfter, sent, stateIds }),
      };
    });

    await runS('I170', 'a scope change during a reload does not put one account\'s rows into the other, and writes no snapshot for it', async () => {
      const store = mkStore();
      const { D, fake } = mk(store);
      D.setAccountScope('acc-a');
      /* بيانات A في القاعدة، والذاكرة فاضية */
      fake.tables.students.push({ id: 'A1', data: { id: 'A1', name: 'اسم A', grade: 'أولى ثانوي', active: true } });
      const realTx = fake.DB.transaction;
      let switched = false;
      /* التبديل يقع بعد ما القراءة ترجع، وقبل ما الحالة تتغيّر أو اللقطة تتكتب */
      fake.DB.transaction = async (names, mode, fn) => {
        const r = await realTx(names, mode, fn);
        if (!switched && mode !== 'readwrite') { switched = true; D.setAccountScope('acc-b'); }
        return r;
      };
      await D.reload();
      await settle();
      const ids = (D.state.students || []).map(r => r.id);
      const snap = D.pendingInfo().snapshot;
      return {
        ok: switched && !ids.includes('A1') && !snap,
        detail: JSON.stringify({ switched, ids, snapshot: snap }),
      };
    });

    /* ---------- الحالة الكاملة: أوفلاين، قفل، فتح أوفلاين تاني، رجوع النت ---------- */
    await runS('I126', 'close and reopen offline, then reconnect: both edits upload, in order, once each', async () => {
      const store = mkStore();
      /* الجلسة الأولى: أوفلاين، تعديلين */
      const a = mk(store);
      await a.D.init({ normalize: d => d, afterLoad: null, dataVersion: 7 });
      a.fake.state.failWrites = true;
      a.D.state.students.find(x => x.id === 'S1').name = 'أحمد أول';
      await a.D.commitQueued();
      a.D.state.students.push({ id: 'S2', name: 'مريم', grade: 'تانية ثانوي', active: true });
      await a.D.commitQueued();
      await a.D.awaitQueuePersist();
      const afterFirst = a.D.pendingInfo().count;
      /* الجلسة التانية: نفس المخازن، تطبيق جديد — قفل وإعادة فتح أوفلاين */
      const b = mk(store);
      b.fake.state.failWrites = true;
      await b.D.initFromSnapshot(
        { at: '2026-01-01T00:00:00Z', role: 'admin', which: 'primary', data: { students: [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true }], meetings: [], attendance: [], servants: [], auditLog: [], outreach: [], settings: {} } },
        { normalize: d => d, afterLoad: null, dataVersion: 7 });
      const reopenedPending = b.D.pendingInfo().count;
      /* تعديل تالت في الجلسة التانية وهو أوفلاين */
      b.D.state.students.push({ id: 'S3', name: 'بطرس', grade: 'أولى ثانوي', active: true });
      await b.D.commitQueued();
      await b.D.awaitQueuePersist();
      const beforeReconnect = b.D.pendingInfo().count;
      /* رجع النت */
      b.fake.state.failWrites = false;
      await b.D.flushPending();
      const sent = b.fake.state.sentBatches.flat().filter(o => o.s === 'students').map(o => o.id);
      const left = b.D.pendingInfo().count;
      const rows = b.fake.tables.students.map(r => r.id).sort().join(',');
      const name = (b.fake.tables.students.find(r => r.id === 'S1') || {}).name;
      return {
        ok: afterFirst === 2 && reopenedPending === 2 && beforeReconnect === 3
          && left === 0 && sent.join(',') === 'S1,S2,S3' && rows === 'S1,S2,S3' && name === 'أحمد أول',
        detail: JSON.stringify({ afterFirst, reopenedPending, beforeReconnect, left, sent, rows, name }),
      };
    });

  }


  /* ============================================================ I107 behavioural: how many pulls the app actually makes
     مش قارئ كود: بنشغّل db.js الحقيقي على شبكة مزيّفة بتعدّ الطلبات، ونشوف كل قراءة وكل حفظ بيعملوا كام طلب. */
  {
    const calls = [];
    const payload = {
      servants: [], students: [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true }],
      meetings: [], attendance: [], auditLog: [], outreach: [], settings: [], metadata: [],
    };
    const fetchStub = async (input, init) => {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      calls.push(url);
      if (/\/rpc\/kt_pull/.test(url)) return new Response(JSON.stringify(payload), { status: 200, headers: { 'Content-Type': 'application/json' } });
      if (/\/rpc\/kt_apply/.test(url)) return new Response(null, { status: 204 });
      return new Response(JSON.stringify({}), { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const pulls = () => calls.filter(u => /kt_pull/.test(u)).length;
    const applies = () => calls.filter(u => /kt_apply/.test(u)).length;
    const boot = async () => {
      calls.length = 0;
      const sb = makeSandbox({
        fetch: fetchStub, Headers, Request, Response, AbortController,
        WebSocket: class { constructor() {} close() {} }, WebSocketStream: undefined,
        BroadcastChannel: globalThis.BroadcastChannel, MessageChannel: globalThis.MessageChannel,
        console: { log: () => {}, warn: () => {}, error: () => {}, info: () => {}, debug: () => {}, trace: () => {} },
        caches: { open: async () => ({ match: async () => null, put: async () => {}, keys: async () => [] }), keys: async () => [], delete: async () => true },
        TextDecoderStream: globalThis.TextDecoderStream, ReadableStream: globalThis.ReadableStream,
      });
      load(sb, 'supabase.min.js');
      load(sb, 'cloud-config.js');
      load(sb, 'db.js');
      const DB = sb.KTDB;
      const client = await DB.ensureClient();
      client.auth.getSession = async () => ({ data: { session: { access_token: 'stub', refresh_token: 'r', user: { id: '11111111-1111-1111-1111-111111111111' } } }, error: null });
      return DB;
    };
    const runB = async (id, label, fn) => {
      let ok = false, detail = '';
      try { const res = await fn(); if (res && typeof res === 'object') { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
      r.results.push({ id, label, ok, detail });
      return ok;
    };

    await runB('I107', 'a second read inside the warm window makes no second pull', async () => {
      const DB = await boot();
      const read = () => DB.transaction(['servants', 'students', 'meetings'], 'readonly', s => DB.reqP(s.students.getAll()));
      const a = await read();
      const after1 = pulls();
      const b = await read();
      const after2 = pulls();
      return {
        ok: after1 === 1 && after2 === 1 && a.length === 1 && b.length === 1 && DB.warmFresh() === true,
        detail: JSON.stringify({ after1, after2, rows: a.length }),
      };
    });

    await runB('I107', 'a save sends the change and makes no pull of its own', async () => {
      const DB = await boot();
      await DB.transaction(['servants', 'students', 'meetings'], 'readonly', s => DB.reqP(s.students.getAll()));
      const before = pulls();
      await DB.transaction(['students'], 'readwrite', s => DB.reqP(s.students.put({ id: 'S2', name: 'مريم', grade: 'أولى ثانوي', active: true })));
      return {
        ok: pulls() === before && applies() === 1,
        detail: JSON.stringify({ before, after: pulls(), applies: applies(), calls }),
      };
    });
  }

      /* I205: رفض قديم لنفس المعرّف ما يرفضش مسحة جديدة (المعرّف بيتعاد استخدامه) */
      await run('I205', 'a stale rejection for the same op id does not refuse a new scan', async () => {
        D.setAccountScope('u-9');
        const now = Date.now();
        sb.localStorage.setItem('kt-rejected-writes-v1:u-9', JSON.stringify([
          { id: 'rj-old', at: new Date(now - 86400000).toISOString(), label: 'حضور', reason: 'قديم', op: { n: 'attendance', k: 'put', id: 'A-REUSE' } },
        ]));
        const fresh = D.rejectionFor('A-REUSE', now - 3600000);
        const stale = D.rejectionFor('A-REUSE', now + 3600000);
        const any = D.rejectionFor('A-REUSE');
        sb.localStorage.removeItem('kt-rejected-writes-v1:u-9');
        D.setAccountScope('u-1');
        return { ok: any !== null && stale === null && fresh === null, detail: JSON.stringify({ any: !!any, stale: !!stale, fresh: !!fresh }) };
      });

      /* ============================================================ تقرير جولة افتقاد: أسماء المجموعتين
         المطلوب: أسماء اللي اتفتقدوا بلون أخضر واللي لسه بلون أحمر، متجمّعة تحت اسم الخادم،
         في كتلة مضغوطة. الفحص بيقرا التخطيط اللي اتولد فعلًا بمحرك PDF (النصوص وألوانها
         ومواضعها) — مش مصدر الدالة، ومش صورة. */
      {
        const RP = () => {
          if (globalThis.KTReportsPDF && globalThis.PlanPDF && globalThis.PlanPDF.kit && globalThis.PlanPDF.kit.A) return globalThis.KTReportsPDF;
          const rd = f => readFileSync(ROOT + '/' + f, 'utf8');
          const assets = new Function(rd('pdf-assets.js') + ';return PDF_ASSETS;')();
          new Function(rd('pdf.js'))();
          globalThis.PlanPDF.setAssets(assets);
          new Function(rd('reports-pdf.js'))();
          return globalThis.KTReportsPDF;
        };
        const GREEN = '#1E7B4F', RED = '#B03A2E';
        const NAMES = {
          a: ['كيرلس مينا', 'مريم عادل', 'يوستينا صابر', 'مارينا فؤاد'],
          b: ['جرجس ماجد', 'فادي رمسيس', 'أنطونيو سامي'],
          c: ['دميانة راضي', 'أندرو نبيل'],
          ap: ['مينا رمزي', 'سارة جمال'],
          bp: ['ندى إبراهيم', 'هالة يوسف'],
          cp: ['بطرس ممدوح', 'كارول مجدي'],
          un: ['بيشوي نبيل'],
        };
        const SERVANTS = ['أبونا شنودة', 'مينا عادل', 'ماجد صبحي'];
        /* المواصفة: خادم -> (اتفتقدوا، لسه، تعذر) */
        const spec = (o = {}) => {
          const pick = (arr, st) => arr.map(n => [n, 'أولى ثانوي', st]);
          return [
            { servant: SERVANTS[0], names: pick(NAMES.a, o.a || 'visited').concat(pick(NAMES.ap, o.ap || 'pending')).concat(o.un === 'here' ? [] : pick(NAMES.un, 'unreachable')) },
            { servant: SERVANTS[1], names: pick(NAMES.b, o.b || 'visited').concat(pick(NAMES.bp, o.bp || 'pending')) },
            { servant: SERVANTS[2], names: pick(NAMES.c, o.c || 'visited').concat(pick(NAMES.cp, o.cp || 'pending')) },
          ];
        };
        const mkState = sp => {
          const servants = [], students = [], roundItems = [];
          sp.forEach((g, gi) => {
            const vid = g.servant ? 'V' + (gi + 1) : '';
            if (g.servant) servants.push({ id: vid, name: g.servant, active: true });
            g.names.forEach((n, i) => {
              const sid = 'S' + gi + '_' + i;
              students.push({ id: sid, name: n[0], grade: n[1] || 'أولى ثانوي', active: true });
              roundItems.push({
                id: 'RI' + gi + '_' + i, roundId: 'R-T', studentId: sid, studentName: n[0], grade: n[1] || 'أولى ثانوي',
                servantId: vid, servantName: g.servant || '', status: n[2] || 'pending',
                reason: n[2] === 'unreachable' ? 'noanswer' : '', note: n[2] === 'unreachable' ? 'مش بيرد' : '',
                at: n[2] === 'pending' ? '' : '2026-12-20T18:30:00Z',
              });
            });
          });
          return { servants, students, rounds: [{ id: 'R-T', name: 'افتقاد ديسمبر', from: '2026-12-01', to: '2026-12-20', status: 'closed', closedAt: '2026-12-21T09:00:00Z' }], roundItems, meetings: [], attendance: [], outreach: [], settings: {} };
        };
        const build = (sp) => {
          const R = RP();
          const data = R.roundReportData('R-T', mkState(sp));
          const rep = R.roundReport('R-T', { report: data, now: '2026-12-24T01:35:00Z' });
          const texts = [];
          rep.layout.pages.forEach((pg, pi) => pg.fg.forEach(t => {
            if (t.t !== 'text' || !String(t.actual || '').trim()) return;
            let x0 = Infinity, x1 = -Infinity;
            (t.glyphs || []).forEach(g => { x0 = Math.min(x0, g.x); x1 = Math.max(x1, g.x + (g.adv || 0) * t.size / 1000); });
            texts.push({ page: pi + 1, s: String(t.actual), color: t.color, y: t.y, x0, x1, size: t.size, font: t.font });
          }));
          /* الكتلة بتتعرف من ألواحها نفسها (تظليل أخضر/أحمر) — مش من اللون بس، لأن أرقام
             الملخص وأسباب «تعذر» بيستخدموا نفس الأخضر والأحمر بره الكتلة. */
          const panels = [];
          rep.layout.pages.forEach((pg, pi) => pg.bg.forEach(t => {
            if (t.t === 'rect' && (t.fill === '#EDF5F0' || t.fill === '#FBEDEA')) panels.push({ page: pi + 1, y: t.y, h: t.h, fill: t.fill });
          }));
          return { R, data, rep, texts, panels, groups: R.roundNameGroups(data), pages: rep.layout.pages.length };
        };
        const namesOf = g => (g.sections || []).reduce((a, s) => a.concat(s.names), []);
        const hits = (b, name, color) => b.texts.filter(t => !color || t.color === color).reduce((n, t) => n + t.s.split(name).length - 1, 0);
        const inBlock = (b, t) => b.panels.some(p => p.page === t.page && t.y >= p.y && t.y <= p.y + p.h);
        const blockLines = b => b.texts.filter(t => inBlock(b, t) && !/^(تم الافتقاد|لسه ما اتفتقدوش) \(/.test(t.s));
        const FULL = spec();

        r.check('I274', 'the report names both groups from the round itself, grouped under the servant the table lists, and no member sits in both', () => {
          const b = build(FULL);
          const vis = b.groups.find(g => g.key === 'visited'), pen = b.groups.find(g => g.key === 'pending');
          const vn = namesOf(vis), pn = namesOf(pen);
          const inter = vn.filter(n => pn.includes(n));
          const both = new Set([...vn, ...pn]);
          const missing = Object.keys(NAMES).filter(k => k !== 'un').flatMap(k => NAMES[k]).filter(n => !both.has(n));
          const counts = vis.count === b.data.c.visited && pen.count === b.data.c.pending && vis.count === 9 && pen.count === 6;
          /* ترتيب الخدام جوه المجموعة = ترتيبهم في جدول الخدام فوق */
          const tableOrder = b.data.rows.map(r => String(r.name));
          const orderOk = [vis, pen].every(g => {
            const got = g.sections.map(s => s.label);
            const want = tableOrder.filter(n => got.includes(n));
            return JSON.stringify(got) === JSON.stringify(want);
          });
          /* الحالة هي الحدود: بنقلب بند من «تم» لـ«لسه» والاسم لازم ينتقل معاه */
          const flipped = build(spec({ a: 'pending' }));
          const fv = namesOf(flipped.groups.find(g => g.key === 'visited'));
          const fp = namesOf(flipped.groups.find(g => g.key === 'pending'));
          const moved = !fv.includes(NAMES.a[0]) && fp.includes(NAMES.a[0]) && fv.length === 5 && fp.length === 10;
          return {
            ok: counts && !inter.length && !missing.length && !both.has(NAMES.un[0]) && orderOk && moved,
            detail: JSON.stringify({ counts: [vis.count, b.data.c.visited, pen.count, b.data.c.pending], inter, missing, orderOk, tableOrder, got: [vis.sections.map(s => s.label), pen.sections.map(s => s.label)], flipped: [fv.length, fp.length] }),
          };
        });

        r.check('I275', 'both groups are drawn in their own colour under a servant label that carries no empty section, each name once, and the rest of the report is unchanged', () => {
          const b = build(FULL);
          const all = [...NAMES.a, ...NAMES.b, ...NAMES.c];
          const pend = [...NAMES.ap, ...NAMES.bp, ...NAMES.cp];
          const greenOk = all.every(n => hits(b, n, GREEN) === 1 && hits(b, n, RED) === 0 && hits(b, n, null) === 1);
          const redOk = pend.every(n => hits(b, n, RED) === 1 && hits(b, n, GREEN) === 0 && hits(b, n, null) === 1);
          const headV = b.texts.some(t => t.s === 'تم الافتقاد (9)' && t.color === GREEN);
          const headP = b.texts.some(t => t.s === 'لسه ما اتفتقدوش (6)' && t.color === RED);
          /* كل خادم عنده ناس في المجموعة بيظهر مرة واحدة كعنوان سطر جواها، وبلاش عنوان فاضي */
          const labels = (col) => blockLines(b).filter(t => t.font === 'bold' && t.color !== GREEN && t.color !== RED).map(t => t.s);
          const lab = labels();
          const labelOk = SERVANTS.every(s => lab.filter(x => x === s + ':').length === 2);
          const rest = ['ملخص الجولة', 'الخدام', 'تعذر الوصول (1)', 'نسبة الإنجاز'].every(h => b.texts.some(t => t.s === h));
          const title = b.rep.layout.title === 'تقرير جولة افتقاد - افتقاد ديسمبر' && /^تقرير-جولة-افتقاد-/.test(b.rep.name);
          /* الأسماء بس: مفيش جملة جوه الكتلة، ولا عمود جدول جديد */
          const blockWords = blockLines(b).filter(t => t.color === GREEN || t.color === RED).map(t => t.s);
          const noProse = blockWords.every(s => s.split('، ').every(x => all.concat(pend).includes(x)));
          return { ok: greenOk && redOk && headV && headP && labelOk && rest && title && noProse, detail: JSON.stringify({ greenOk, redOk, headV, headP, labelOk, labels: lab, rest, title, noProse, block: blockWords.slice(0, 3) }) };
        });

        r.check('I276', 'a round where everyone was visited, or nobody was, still renders cleanly: the empty group says «لا يوجد» and the other keeps every name under its servant', () => {
          const allVisited = spec({ ap: 'visited', bp: 'visited', cp: 'visited' });
          const allPending = spec({ a: 'pending', b: 'pending', c: 'pending' });
          const av = build(allVisited), nv = build(allPending);
          const avAll = [...NAMES.a, ...NAMES.b, ...NAMES.c, ...NAMES.ap, ...NAMES.bp, ...NAMES.cp];
          const avOk = av.groups.find(g => g.key === 'pending').count === 0
            && av.texts.some(t => t.s === 'لسه ما اتفتقدوش (0)' && t.color === RED)
            && av.texts.some(t => t.s === 'لا يوجد')
            && avAll.every(n => hits(av, n, GREEN) === 1 && hits(av, n, RED) === 0)
            && av.pages === 1;
          const nvOk = nv.groups.find(g => g.key === 'visited').count === 0
            && nv.texts.some(t => t.s === 'تم الافتقاد (0)' && t.color === GREEN)
            && nv.texts.some(t => t.s === 'لا يوجد')
            && avAll.every(n => hits(nv, n, RED) === 1 && hits(nv, n, GREEN) === 0)
            && nv.pages === 1;
          return { ok: avOk && nvOk, detail: JSON.stringify({ av: { pages: av.pages, pending: av.groups.find(g => g.key === 'pending').count, empty: av.texts.filter(t => t.s === 'لا يوجد').length }, nv: { pages: nv.pages, visited: nv.groups.find(g => g.key === 'visited').count } }) };
        });

        r.check('I277', 'a 240-name round keeps every name once, inside the margins, and the block splits across pages instead of running off', () => {
          const big = [];
          for (let i = 0; i < 240; i++) big.push(['مخدوم رقم ' + (i + 1), 'أولى ثانوي', i % 3 === 0 ? 'pending' : 'visited']);
          const bigSpec = [0, 1, 2, 3].map(k => ({ servant: 'خادم ' + (k + 1), names: big.slice(k * 60, k * 60 + 60) }));
          const b = build(bigSpec);
          /* «مخدوم رقم 1» جزء من «مخدوم رقم 10»، فبنقسم السطر على الفاصل ونقارن الأسماء كاملة */
          const exact = s => s.split(/، /).map(x => x.trim());
          const drawn = new Set();
          /* سطور الأسماء بس: عنوان الخادم سطر أبولد ومش اسم مخدوم */
          blockLines(b).filter(t => t.font !== 'bold').forEach(t => exact(t.s).forEach(x => drawn.add(x)));
          const missing = big.map(x => x[0]).filter(n => !drawn.has(n));
          const stray = [...drawn].filter(n => !big.some(x => x[0] === n));
          const body = b.texts.filter(t => t.y <= 800);
          const outside = body.filter(t => t.x0 < 35.5 || t.x1 > 560 || t.y > 796).map(t => t.s.slice(0, 18));
          const footers = b.rep.layout.pages.every((pg, i) => b.texts.some(t => t.page === i + 1 && t.s === `صفحة ${i + 1} من ${b.pages}`));
          return { ok: !missing.length && !stray.length && !outside.length && b.pages > 1 && footers, detail: JSON.stringify({ pages: b.pages, names: drawn.size, missing: missing.slice(0, 3), stray: stray.slice(0, 3), outside: outside.slice(0, 3), footers }) };
        });

        r.check('I278', 'a member with no servant is printed under «بدون خادم» in his own group instead of disappearing, and a servant with nobody there prints no label', () => {
          const sp = [
            { servant: SERVANTS[0], names: [[NAMES.a[0], 'أولى ثانوي', 'visited'], [NAMES.ap[0], 'أولى ثانوي', 'pending']] },
            { servant: '', names: [[NAMES.un[0], 'أولى ثانوي', 'pending'], ['ندى إبراهيم', 'أولى ثانوي', 'visited']] },
          ];
          const b = build(sp);
          const vis = b.groups.find(g => g.key === 'visited'), pen = b.groups.find(g => g.key === 'pending');
          const noServant = { vis: vis.sections.find(s => s.label === 'بدون خادم'), pen: pen.sections.find(s => s.label === 'بدون خادم') };
          const placed = !!noServant.vis && noServant.vis.names.includes('ندى إبراهيم') && !!noServant.pen && noServant.pen.names.includes(NAMES.un[0]);
          const drawn = hits(b, 'بدون خادم:', null) === 2 && hits(b, NAMES.un[0], RED) === 1 && hits(b, 'ندى إبراهيم', GREEN) === 1;
          /* خادم ملوش حد في مجموعة معيّنة ما بيطبعش عنوان فاضي */
          const cOnlyVisited = build([{ servant: SERVANTS[0], names: [[NAMES.a[0], 'أولى ثانوي', 'visited']] }, { servant: SERVANTS[1], names: [[NAMES.bp[0], 'أولى ثانوي', 'pending']] }]);
          const g2 = cOnlyVisited.groups;
          const noEmpty = g2[0].sections.length === 1 && g2[0].sections[0].label === SERVANTS[0]
            && g2[1].sections.length === 1 && g2[1].sections[0].label === SERVANTS[1]
            && hits(cOnlyVisited, SERVANTS[1] + ':', null) === 1 && hits(cOnlyVisited, SERVANTS[0] + ':', null) === 1;
          const tableRow = b.data.rows.some(r => String(r.name) === 'بدون خادم');
          return { ok: placed && drawn && noEmpty && tableRow, detail: JSON.stringify({ placed, drawn, noEmpty, tableRow, sections: [vis.sections.map(s => s.label), pen.sections.map(s => s.label)] }) };
        });

        r.check('I280', 'a group that starts at the bottom of a page still prints its heading and count on the next page, and an empty group keeps its heading too', () => {
          /* FIX-060: الفرع اللي بيقول «مفيش مكان لسطر» كان بيشيل withHead قبل أي رسم،
             فمجموعة تبدأ في آخر صفحة كانت بتطبع أسماءها بلونها من غير عنوان ولا عدد.
             الحالة بتتبني بقياس المحرك نفسه: أكبر عدد أسماء تفضل مجموعته الأولى على
             الصفحة الأولى = آخر حالة قبل ما تنزل صفحة تانية، وساعتها المكان المتبقي
             أقل من سطر. البحث ثنائي على العدد، مش رقم سحري. */
          const BOTTOM = 841.89 - 46;
          const names = n => Array.from({ length: n }, (_, i) => ['مخدوم ' + (i + 1), 'أولى ثانوي', 'visited']);
          const pend = [['مينا رمزي', 'أولى ثانوي', 'pending'], ['سارة جمال', 'تالتة ثانوي', 'pending']];
          const greenLast = b => { const g = b.panels.filter(p => p.fill === '#EDF5F0'); return g[g.length - 1]; };
          const findCase = (mk) => {
            let lo = 4, hi = 900;
            while (lo < hi) {
              const mid = Math.ceil((lo + hi) / 2);
              const last = greenLast(build(mk(mid)));
              if (last && last.page === 1) lo = mid; else hi = mid - 1;
            }
            const b = build(mk(lo)), last = greenLast(b);
            if (!last || last.page !== 1) return null;
            const gap = BOTTOM - (last.y + last.h);
            return gap < 44.5 ? { n: lo, b, gap: Math.round(gap * 10) / 10 } : null;
          };
          const full = findCase(n => [{ servant: SERVANTS[0], names: names(n).concat(pend.map(p => [p[0], p[1], p[2]])) }]);
          const emptyCase = findCase(n => [{ servant: SERVANTS[0], names: names(n) }]);
          if (!full || !emptyCase) return { ok: false, detail: 'the fixture never reached the page-bottom case: ' + JSON.stringify({ full: !!full, empty: !!emptyCase }) };

          const at = (b, s, color) => b.texts.filter(t => t.s === s && (!color || t.color === color));
          const redHead = at(full.b, 'لسه ما اتفتقدوش (2)', RED);
          const greenHead = at(full.b, 'تم الافتقاد (' + full.n + ')', GREEN);
          /* «مخدوم 1» جزء من «مخدوم 10»، فبنعدّ من سطور الكتلة نفسها بعد التقسيم على الفاصل */
          const drawnNames = new Set();
          blockLines(full.b).filter(t => t.font !== 'bold').forEach(t => t.s.split(/، /).forEach(x => drawnNames.add(x.trim())));
          const want = names(full.n).map(x => x[0]).concat(pend.map(p => p[0]));
          const eachName = want.every(n => drawnNames.has(n)) && drawnNames.size === want.length
            && pend.every(p => hits(full.b, p[0], RED) === 1);
          const redOnNewPage = redHead.length === 1 && redHead[0].page > 1;
          const greenOnce = greenHead.length === 1;
          const body = full.b.texts.filter(t => t.y <= 800);
          const outside = body.filter(t => t.x0 < 35.5 || t.x1 > 560 || t.y > 796).map(t => t.s.slice(0, 14));

          /* مجموعة فاضية («لا يوجد») بدأت في آخر الصفحة: عنوانها لازم يطبع برضه */
          const emptyHead = at(emptyCase.b, 'لسه ما اتفتقدوش (0)', RED);
          const emptyMark = at(emptyCase.b, 'لا يوجد');
          const emptyOk = emptyHead.length === 1 && emptyHead[0].page > 1 && emptyMark.length === 1;

          return {
            ok: redOnNewPage && greenOnce && eachName && !outside.length && emptyOk,
            detail: JSON.stringify({
              full: { n: full.n, gap: full.gap, pages: full.b.pages, redHead: redHead.map(t => t.page), greenHead: greenHead.length, eachName, outside },
              empty: { n: emptyCase.n, gap: emptyCase.gap, pages: emptyCase.b.pages, head: emptyHead.map(t => t.page), marks: emptyMark.length },
            }),
          };
        });
      }

      /* ============================================================ صف المخدوم وقت الاجتماع (2.11.13)
         الحضور كان فاضي تمامًا وقت الإضافة، فمفيش سجل قديم محتاج ترقيع. من هنا ورايح كل سجل
         حضور بياخد الصف اللي المخدوم كان عليه وقت التسجيل، والتقارير بتقرا منه — مش من صفه
         الحالي — عشان الترقية ما تقلبش تقارير قديمة. */
      {
        const st = {
          version: 7,
          servants: [{ id: 'V1', name: 'خادم أول', active: true }],
          students: [
            { id: 'S1', name: 'كيرلس', grade: 'تانية ثانوي', active: true },   /* اترقّى بعد الاجتماع */
            { id: 'S2', name: 'مريم', grade: 'أولى ثانوي', active: true },
          ],
          meetings: [{ id: 'M1', date: '2026-12-18', slot: '2026-12-18', name: 'اجتماع الخدمة', grade: '', type: 'weekly', status: 'completed', lifecycle: 'completed', segments: [], classAssignments: [], finalSummary: { expectedIds: ['S1', 'S2'] } }],
          attendance: [
            { id: 'A1', meetingId: 'M1', studentId: 'S1', status: 'present', markedAt: '2026-12-18T18:00:00Z', grade: 'أولى ثانوي' },
            { id: 'A2', meetingId: 'M1', studentId: 'S2', status: 'absent', markedAt: '2026-12-18T18:00:00Z', grade: 'أولى ثانوي' },
          ],
          auditLog: [], outreach: [], rounds: [], roundItems: [], settings: {},
        };
        const mk = () => {
          const sb = makeSandbox({ KTData: { state: st } });
          load(sb, 'meeting-service.js');
          load(sb, 'reports-pdf.js');
          return sb;
        };

        r.check('I281', 'the meeting report and the regularity report print the grade the member had at that meeting, not his current grade', () => {
          const sb = mk();
          const rep = sb.KTReportsPDF.meetingReportData(st.meetings[0], st);
          const row = (rep.rows || []).find(x => x.s && x.s.id === 'S1');
          const reg = sb.KTMeeting.regularity(st, { mode: 'range', from: '2026-12-01', to: '2026-12-31' });
          const rrow = (reg.rows || []).find(x => x.student.id === 'S1');
          const byGrade = (reg.byGrade || []).map(g => g.key);
          const ok = !!row && row.grade === 'أولى ثانوي'
            && !!rrow && rrow.grade === 'أولى ثانوي'
            && byGrade.includes('أولى ثانوي') && !byGrade.includes('تانية ثانوي');
          return { ok, detail: JSON.stringify({ meetingRowGrade: row && row.grade, currentGrade: 'تانية ثانوي', regularityRowGrade: rrow && rrow.grade, byGrade }) };
        });

        r.check('I281b', 'a record with no stored grade still falls back to the member\'s current grade, so an older row is never printed blank', () => {
          const sb = mk();
          const legacy = JSON.parse(JSON.stringify(st));
          legacy.attendance.forEach(a => { delete a.grade; });
          const rep = sb.KTReportsPDF.meetingReportData(legacy.meetings[0], legacy);
          const row = (rep.rows || []).find(x => x.s && x.s.id === 'S1');
          const reg = sb.KTMeeting.regularity(legacy, { mode: 'range', from: '2026-12-01', to: '2026-12-31' });
          const rrow = (reg.rows || []).find(x => x.student.id === 'S1');
          return {
            ok: !!row && row.grade === 'تانية ثانوي' && !!rrow && rrow.grade === 'تانية ثانوي',
            detail: JSON.stringify({ meetingRowGrade: row && row.grade, regularityRowGrade: rrow && rrow.grade }),
          };
        });
      }

      /* ============================================================ كل كتابة حضور بتحمل الصف
         القاعدة بقت في مكان واحد (KTMeeting.recordAttendance)، فالفحص بيجرّبها سلوكيًا:
         سطر جديد، تعديل سطر موجود، وسجل قديم بلا صف. مش بيقرا شكل السطور. */
      {
        const mk = () => {
          const st = {
            version: 7,
            servants: [{ id: 'V1', name: 'خادم أول', active: true }],
            students: [{ id: 'S1', name: 'كيرلس', grade: 'أولى ثانوي', active: true }],
            meetings: [], attendance: [], auditLog: [], outreach: [], rounds: [], roundItems: [], settings: {},
          };
          const sb = makeSandbox({ KTData: { state: st } });
          load(sb, 'meeting-service.js');
          return { sb, st };
        };

        r.check('I282', 'a new attendance row takes the member\'s grade, and editing it later never overwrites that stored grade', () => {
          const { sb, st } = mk();
          const M = sb.KTMeeting;
          const first = M.recordAttendance(st, { id: 'A1', meetingId: 'M1', studentId: 'S1', status: 'present', at: '2026-12-18T18:00:00Z' });
          const gradeAtWrite = first.grade;
          /* المخدوم اترقّى، وحد عدّل العلامة القديمة */
          st.students[0].grade = 'تانية ثانوي';
          const again = M.recordAttendance(st, { id: 'A2', meetingId: 'M1', studentId: 'S1', status: 'absent', at: '2026-12-19T18:00:00Z' });
          const keptOldGrade = again.grade === 'أولى ثانوي' && again.status === 'absent' && st.attendance.length === 1;
          /* سجل قديم بلا صف: بيسدّ الفراغ من الصف الحالي */
          st.attendance.push({ id: 'A0', meetingId: 'M0', studentId: 'S1', status: 'present', markedAt: '2026-12-01T18:00:00Z' });
          const filled = M.recordAttendance(st, { id: 'A9', meetingId: 'M0', studentId: 'S1', status: 'excused', at: '2026-12-02T18:00:00Z' });
          const filledOk = filled.grade === 'تانية ثانوي';
          /* شكل النص كمان (طلب المراجع): كل إسناد لـ ex.grade لازم يكون جوه حارس الفراغ،
             وبياخد الصف نفسه مش قيمة ثابتة — فمتَيشن «يحط نص فاضي» يفشل. */
          const hlines = read('meeting-service.js').split('\n');
          const assigns = [];
          hlines.forEach((l, i) => { if (/ex\.grade\s*=(?!=)/.test(l)) assigns.push({ i, l }); });
          const guarded = assigns.filter(a => /if\s*\(\s*!ex\.grade\s*\)/.test(a.l) ||
            /if\s*\(\s*!ex\.grade\s*\)/.test(hlines.slice(Math.max(0, a.i - 1), a.i).join('\n')));
          const shapeOk = assigns.length > 0 && guarded.length === assigns.length &&
            assigns.every(a => !/ex\.grade\s*=\s*['"]/.test(a.l));
          return {
            ok: gradeAtWrite === 'أولى ثانوي' && keptOldGrade && filledOk && shapeOk,
            detail: JSON.stringify({ gradeAtWrite, afterPromotion: again.grade, status: again.status, rows: st.attendance.length, legacyFilled: filled.grade, gradeAssigns: assigns.length, guardedAssigns: guarded.length, shapeOk }),
          };
        });

        r.check('I282b', 'no attendance row is written anywhere but that one helper', () => {
          const offenders = [];
          ['attendance.js', 'qr-attendance.js', 'app.js'].forEach(f => {
            read(f).split('\n').forEach((l, i) => {
              if (/attendance\.push\(/.test(l)) offenders.push(f + ':' + (i + 1));
            });
          });
          const helper = read('meeting-service.js');
          const oneWriter = (helper.match(/list\.push\(rec\)/g) || []).length === 1;
          return { ok: offenders.length === 0 && oneWriter, detail: JSON.stringify({ offenders, oneWriter }) };
        });

        /* ============================================================ ترقية السنة: الخطة والتحذيرات
           القرارات المقفولة (٢٤ ديسمبر): الخدام مابيتحركوش، الكارنيهات والـQR ما بتتلمسش،
           الجولة المفتوحة مابتوقفش الترقية، وغير النشط ما بيظهرش أصلًا. */
        const promo = st => { const sb = makeSandbox({}); load(sb, 'promotion-service.js'); return sb.KTPromotion; };
        const pst = over => baseState(Object.assign({
          students: [
            { id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true },
            { id: 'S2', name: 'مريم', grade: 'تانية ثانوي', active: true },
            { id: 'S3', name: 'كيرلس', grade: 'تالتة ثانوي', active: true },
            { id: 'S4', name: 'مارينا', grade: 'أولى ثانوي', active: false },
            { id: 'S5', name: 'بيشوي', grade: 'تالتة ثانوي', active: false, status: 'graduated' },
            { id: 'S6', name: 'مينا', grade: 'رابعة ثانوي', active: true },
            { id: 'P-T1', name: 'طالب اختبار', grade: 'أولى ثانوي', active: true },
          ],
        }, over));

        r.check('I285', 'the promotion plan moves the middle grades up, graduates the last one, and names every exclusion instead of guessing', () => {
          const P = promo();
          const p = P.plan(pst(), { year: '2027' });
          const moved = p.moves.map(m => m.name + ':' + m.from + '>' + m.to).sort();
          const grad = p.graduating.map(m => m.name + '>' + m.to);
          const exc = p.excluded.map(m => m.name + ':' + m.why).sort();
          const ok = moved.join('|') === ['أحمد:أولى ثانوي>تانية ثانوي', 'مريم:تانية ثانوي>تالتة ثانوي'].sort().join('|')
            && grad.length === 1 && grad[0] === 'كيرلس>graduated'
            && exc.length === 2 && exc.some(x => x.startsWith('مينا:صف غير معروف')) && exc.some(x => x.startsWith('طالب اختبار:'))
            && p.hidden.inactive === 1 && p.hidden.graduated === 1;
          return { ok, detail: JSON.stringify({ moved, grad, exc, hidden: p.hidden }) };
        });

        r.check('I286', 'the plan never touches the servants, and it names the classes that will have no servant after the promotion', () => {
          const P = promo();
          const st = pst({ meetings: [meeting({ id: 'W1', date: future, classAssignments: [{ grade: 'أولى ثانوي', servantId: 'V1' }] })] });
          const before = JSON.stringify({ servants: st.servants, meetings: st.meetings });
          const p = P.plan(st, { year: '2027' });
          const gaps = P.servantGaps(st, p);
          const after = JSON.stringify({ servants: st.servants, meetings: st.meetings });
          const keys = gaps.map(g => g.grade + '/' + g.students).sort();
          /* أولى: خادم متخصّص → مفيش نقص. تانية: أحمد بيتنقل ليها → بلا خادم. تالتة: مريم + كيرلس. */
          const ok = before === after && keys.join('|') === ['تانية ثانوي/1', 'تالتة ثانوي/1'].sort().join('|')
            && gaps.every(g => g.meetingId === 'W1');
          return { ok, detail: JSON.stringify({ gaps: keys, untouched: before === after }) };
        });

        r.check('I287', 'an open visit round does not block the promotion: it shows as a warning with its item count and its items keep their grade', () => {
          const P = promo();
          const rounds = [{ id: 'R1', name: 'جولة الغائبين', status: 'open', items: [{ grade: 'أولى ثانوي' }, { grade: 'أولى ثانوي' }, { grade: 'تانية ثانوي' }] }, { id: 'R2', name: 'مقفولة', status: 'closed', items: [] }];
          const st = pst({ rounds });
          const snapshot = JSON.stringify(rounds);
          const open = P.openRounds(st);
          const p = P.plan(st, { year: '2027' });
          const stops = P.preflight({ admin: true, year: '2027', plan: p, pending: 0, online: true, alreadyRun: false });
          const ok = open.length === 1 && open[0].items === 3 && stops.length === 0 && JSON.stringify(rounds) === snapshot;
          return { ok, detail: JSON.stringify({ open, stops }) };
        });

        r.check('I288', 'undo is allowed until the first meeting or round starts after the promotion, and never past 14 days', () => {
          const P = promo();
          const at = '2026-12-24T10:00:00Z';
          const day = 24 * 60 * 60 * 1000;
          const fresh = P.undoState(pst(), at, Date.parse(at) + day);
          const late = P.undoState(pst(), at, Date.parse(at) + 15 * day);
          const met = P.undoState(pst({ meetings: [meeting({ id: 'W9', date: '2026-12-25', lifecycle: 'in_progress', startedAt: '2026-12-25T18:00:00Z' })] }), at, Date.parse(at) + 2 * day);
          const ok = fresh.allowed && !late.allowed && !met.allowed && /14/.test(late.reason) && /اجتماع/.test(met.reason);
          return { ok, detail: JSON.stringify({ fresh: fresh.allowed, late: late.reason, met: met.reason }) };
        });

        r.check('I289', 'every refusal before the run is stated in words, including the pending offline queue and a second promotion in the same year', () => {
          const P = promo();
          const p = P.plan(pst(), { year: '2027' });
          const base = { admin: true, year: '2027', plan: p, pending: 0, online: true, alreadyRun: false };
          const none = P.preflight(base);
          const servant = P.preflight(Object.assign({}, base, { admin: false }));
          const year = P.preflight(Object.assign({}, base, { year: '27' }));
          const queue = P.preflight(Object.assign({}, base, { pending: 3 }));
          const off = P.preflight(Object.assign({}, base, { online: false }));
          const twice = P.preflight(Object.assign({}, base, { alreadyRun: true }));
          const ok = none.length === 0 && servant.length === 1 && year.length === 1 && queue.length === 1 && /3/.test(queue[0]) && off.length === 1 && twice.length === 1 && /قبل كده/.test(twice[0]);
          return { ok, detail: JSON.stringify({ servant, year, queue, off, twice }) };
        });

        r.check('I293', 'the undo refuses by name — a meeting or round started after the run, or the 14-day window — and reads the recorded run, not a local guess', () => {
          const P = promo();
          const at = '2026-12-24T10:00:00Z';
          const day = 24 * 60 * 60 * 1000;
          const rec = { year: '2027', at, moved: 4, graduated: 2, movedNames: ['أحمد'], graduatedNames: ['كيرلس'] };
          const st = pst({ settings: { 'promotionRun:2027': rec } });
          const run = P.lastRunOf(st, '2027');
          const fresh = P.undoState(st, run && run.at, Date.parse(at) + day);
          const met = P.undoState(pst({ settings: {}, meetings: [meeting({ id: 'W9', name: 'الجمعة ٢ يناير', date: '2027-01-02', lifecycle: 'in_progress', startedAt: '2027-01-02T18:00:00Z' })] }), at, Date.parse(at) + day);
          const rnd = P.undoState(pst({ settings: {}, rounds: [{ id: 'R9', name: 'جولة يناير', status: 'open', createdAt: '2027-01-03T09:00:00Z', items: [] }] }), at, Date.parse(at) + day);
          /* اجتماع لسه «قيد التحضير» لكن بدأ فعلًا (وقت بداية مسجّل) — الفحص لازم يمسكه
             من فرع وقت البداية وحده، مش من تاريخ الاجتماع */
          const startedOnly = P.undoState(pst({ settings: {}, meetings: [meeting({ id: 'W8', name: 'اجتماع بدأ', date: '2026-12-20', lifecycle: 'preparing', startedAt: '2026-12-25T18:00:00Z' })] }), at, Date.parse(at) + day);
          const old = P.undoState(st, at, Date.parse(at) + 15 * day);
          const ok = !!run && run.year === '2027' && fresh.allowed
            && !met.allowed && /الجمعة ٢ يناير/.test(met.reason)
            && !rnd.allowed && /جولة يناير/.test(rnd.reason)
            && !startedOnly.allowed && /اجتماع بدأ/.test(startedOnly.reason)
            && !old.allowed && /14/.test(old.reason);
          return { ok, detail: JSON.stringify({ run: !!run, fresh: fresh.allowed, met: met.reason, rnd: rnd.reason, startedOnly: startedOnly.reason, old: old.reason }) };
        });

        r.check('I294', 'the undo is one server call to kt_unpromote, it writes no student itself, and 0022 refuses by name with the admin check on the server', () => {
          const ui = read('promotion-ui.js');
          const calls = (ui.match(/KTDB\.rpc\('([a-z_]+)'/g) || []);
          const undoCall = calls.filter(c => c.includes("'kt_unpromote'")).length;
          const directWrite = /kt_students|KTData\.(commit|writeFull)|students\.forEach\([^)]*save/.test(ui);
          const sql = read('supabase/migrations/0022_promotion_undo.sql');
          const admin = /kt__role\(\)/.test(sql) && /is distinct from 'admin'/.test(sql);
          const names = /بدأ اجتماع بعد الترقية: %/.test(sql) && /بدأت جولة بعد الترقية: %/.test(sql) && /حد عدّل بعد الترقية: %/.test(sql);
          const restores = /'before'/.test(sql) && /graduatedFrom/.test(sql) && /promotionYear/.test(sql);
          const ok = undoCall === 1 && !directWrite && admin && names && restores;
          return { ok, detail: JSON.stringify({ calls, undoCall, directWrite, admin, names, restores }) };
        });

        r.check('I295', 'the promotion records the before-snapshot and each row rev, and a year is only blocked while its run is not undone', () => {
          const sql = read('supabase/migrations/0021_promotion_rpc.sql');
          const before = /before := before \|\| jsonb_build_array/.test(sql) && /'before', before/.test(sql);
          const revs = /after_revs := after_revs \|\| jsonb_build_array/.test(sql) && /'afterRevs', after_revs/.test(sql);
          const reopen = /already->>'undoneAt', ''\) = '' then/.test(sql);
          /* لقطة «قبل» لازم تشيل كل الحقول اللي الترقية بتغيّرها، وإلا التراجع بيرجّع نص الحالة.
             الترتيب نفسه (اللقطة قبل التعديل) مثبت سلوكيًا في تجربة 0022: بعد التراجع رجع
             الصف `تالتة ثانوي` واتشال عنه status/graduatedAt. */
          const iSnap = sql.indexOf("before := before || jsonb_build_array");
          const snap = iSnap > 0 ? sql.slice(iSnap, sql.indexOf('));', iSnap)) : '';
          const snapshotBeforeWrite = ['grade', 'status', 'active', 'graduatedAt', 'graduatedFrom', 'promotionYear'].every(k => new RegExp("'" + k + "'").test(snap));
          const ok = before && revs && reopen && snapshotBeforeWrite;
          return { ok, detail: JSON.stringify({ before, revs, reopen, snapshotBeforeWrite }) };
        });

        r.check('I296', 'the revision guard is mandatory at both ends: no revs means the screen refuses to run, and the server refuses an item that arrives without one', () => {
          const P = promo();
          const p = P.plan(pst(), { year: '2027' });
          const all = p.moves.concat(p.graduating);
          const good = {}; all.forEach(m => { good[m.id] = 7; });
          const partial = Object.assign({}, good); delete partial[all[0].id];
          const zero = Object.assign({}, good); zero[all[0].id] = 0;
          const complete = P.revsComplete(p, good);
          const missing = P.revsComplete(p, partial);
          /* rev = 0 رقم حقيقي: 13 من الـ62 على السيرفر rev بتاعهم صفر (عمرهم ما اتعدّلوا)،
             والحارس كان بيرفضهم — ده اتكشف في أول تشغيل حقيقي. */
          const zeroed = P.revsComplete(p, zero);
          const nonNumeric = Object.assign({}, good); nonNumeric[all[0].id] = 'x';
          const none = P.revsComplete(p, null);
          const sql = read('supabase/migrations/0021_promotion_rpc.sql');
          const serverRefuses = /وصل من غير رقم إصدار/.test(sql) && /jsonb_typeof\(m->'rev'\) = 'null'/.test(sql);
          const serverOptional = /m->'rev' is not null and jsonb_typeof\(m->'rev'\) <> 'null'/.test(sql);
          const ui = read('promotion-ui.js');
          const uiBlocks = /revsMissing\(\)/.test(ui) && /P\.revsComplete\(state\.plan, state\.revs\)/.test(ui) && /مش قادر أقرا أرقام إصدارات/.test(ui);
          const ok = complete && !missing && zeroed && !none && !P.revsComplete(p, nonNumeric) && serverRefuses && !serverOptional && uiBlocks;
          return { ok, detail: JSON.stringify({ complete, missing, zeroed, nonNumeric: P.revsComplete(p, nonNumeric), none, serverRefuses, serverOptional, uiBlocks }) };
        });

        r.check('I297', 'a year is blocked only while its run is not undone — the screen and the server agree', () => {
          const P = promo();
          const live = pst({ settings: { 'promotionRun:2027': { year: '2027', at: '2026-12-24T10:00:00Z' } } });
          const undone = pst({ settings: { 'promotionRun:2027': { year: '2027', at: '2026-12-24T10:00:00Z', undoneAt: '2026-12-24T11:00:00Z' } } });
          const empty = pst({ settings: {} });
          const blockedLive = P.yearBlocked(live, '2027');
          const blockedUndone = P.yearBlocked(undone, '2027');
          const blockedEmpty = P.yearBlocked(empty, '2027');
          const sql = read('supabase/migrations/0021_promotion_rpc.sql');
          const serverSame = /already is not null and coalesce\(already->>'undoneAt', ''\) = '' then/.test(sql);
          const uiSame = /function alreadyRun\(year\) \{ return P\.yearBlocked\(db\(\), year\); \}/.test(read('promotion-ui.js'));
          const ok = blockedLive && !blockedUndone && !blockedEmpty && serverSame && uiSame;
          return { ok, detail: JSON.stringify({ blockedLive, blockedUndone, blockedEmpty, serverSame, uiSame }) };
        });

        r.check('I298', 'the server validates the grade transition itself: أولى to تانية, تانية to تالتة, تالتة to graduated, and nothing else', () => {
          const sql = read('supabase/migrations/0021_promotion_rpc.sql');
          const map = /cur_grade = 'أولى ثانوي' and \(m->>'to'\) = 'تانية ثانوي'/.test(sql)
            && /cur_grade = 'تانية ثانوي' and \(m->>'to'\) = 'تالتة ثانوي'/.test(sql)
            && /cur_grade is distinct from 'تالتة ثانوي' then[\s\S]{0,120}التخرّج من تالتة ثانوي بس/.test(sql);
          const named = /انتقال غير مسموح: % ← %/.test(sql);
          const orderedLocks = /order by s\.id\s+for update/.test(sql) && /jsonb_array_elements\(p_moves\) e order by e\.value->>'id'/.test(sql);
          return { ok: map && named && orderedLocks, detail: JSON.stringify({ map, named, orderedLocks }) };
        });

        r.check('I299', 'the run executes the frozen preview: the list and its revisions are captured at preview time, and a member added afterwards never enters it', () => {
          const P = promo();
          const st = pst();
          const p1 = P.plan(st, { year: '2027' });
          const revs = {}; p1.moves.concat(p1.graduating).forEach(m => { revs[m.id] = 4; });
          const frozen = P.freeze(p1, revs, '2027');
          /* عضو جديد اتضاف بعد المعاينة، وواحد اتعدّل: القايمة المجمّدة ما تتغيّرش */
          const st2 = pst({ students: st.students.concat([{ id: 'S9', name: 'جديد', grade: 'أولى ثانوي', active: true }]) });
          const p2 = P.plan(st2, { year: '2027' });
          const frozenIds = frozen.moves.concat(frozen.graduating).map(m => m.id).sort().join(',');
          const planIds = p1.moves.concat(p1.graduating).map(m => m.id).sort().join(',');
          const newIds = p2.moves.concat(p2.graduating).map(m => m.id);
          const noRevs = P.freeze(p1, {}, '2027');
          const partial = Object.assign({}, revs); delete partial[p1.moves[0].id];
          const partialFrozen = P.freeze(p1, partial, '2027');
          const ui = read('promotion-ui.js');
          const runBody = ui.slice(ui.indexOf('async function run()'), ui.indexOf('async function undoRun()'));
          const noRebuild = runBody.indexOf('build()') < 0;
          const usesFrozen = /const frozen = state\.frozen;/.test(runBody) && /frozen\.moves\.concat\(frozen\.graduating\)/.test(runBody) && /p_year: frozen\.year/.test(runBody);
          const addedAfterPreview = newIds.indexOf('S9') >= 0 && frozenIds.split(',').indexOf('S9') < 0;
          const zeroFreeze = P.freeze(p1, Object.fromEntries(p1.moves.concat(p1.graduating).map(m => [m.id, 0])), '2027');
          const zeroKept = !!zeroFreeze && zeroFreeze.moves.every(m => m.rev === 0);
          const ok = !!frozen && zeroKept && frozenIds === planIds && addedAfterPreview
            && !noRevs && !partialFrozen && frozen.moves.every(m => m.rev === 4) && noRebuild && usesFrozen;
          return { ok, detail: JSON.stringify({ frozenIds, planIds, zeroKept, addedAfter: 'S9', noRevs: !!noRevs, partialFrozen: !!partialFrozen, noRebuild, usesFrozen }) };
        });

        r.check('I300', 'a real safety backup is taken on the device before the promotion transaction, and a failed backup stops the run', () => {
          const ui = read('promotion-ui.js');
          const runBody = ui.slice(ui.indexOf('async function run()'), ui.indexOf('async function undoRun()'));
          const calls = runBody.split('\n').filter(l => /createSafetyBackup\(/.test(l) && !/typeof/.test(l));
          const realCall = calls.length === 1 && /await root\.KTBackup\.createSafetyBackup\('before-promotion'\)/.test(calls[0]);
          const atBackup = runBody.indexOf(calls[0] || '\u0000');
          const atRpc = runBody.indexOf("KTDB.rpc('kt_promote'");
          const guards = /const safety = await root\.KTBackup\.createSafetyBackup\([^)]*\);\s*if \(!safety \|\| !safety\.createdAt\) throw new Error/.test(runBody);
          const unavailable = /typeof root\.KTBackup\.createSafetyBackup !== 'function'/.test(runBody);
          const inv = read('docs/INVARIANTS.md');
          const documented = /createSafetyBackup\('before-promotion'\)/.test(inv);
          const ok = realCall && atBackup > 0 && atRpc > atBackup && guards && unavailable && documented;
          return { ok, detail: JSON.stringify({ calls: calls.length, realCall, atBackup, atRpc, guards, unavailable, documented }) };
        });

        r.check('I301', 'the year guard is concurrency-safe (an advisory lock on the year in both functions), and a round blocks the undo by its start time, not by its current status', () => {
          const m21 = read('supabase/migrations/0021_promotion_rpc.sql');
          const m22 = read('supabase/migrations/0022_promotion_undo.sql');
          const svc = read('promotion-service.js');
          const lock21 = /pg_advisory_xact_lock\(hashtext\('kt_promotion:' \|\| p_year\)\)/.test(m21);
          const lock22 = /pg_advisory_xact_lock\(hashtext\('kt_promotion:' \|\| p_year\)\)/.test(m22);
          const lockBeforeGuard21 = m21.indexOf('pg_advisory_xact_lock') < m21.indexOf("select s.value into already from public.kt_settings");
          const serverRoundByStart = !/status', ''\) = 'open'/.test(m22) && /nullif\(r\.data->>'startedAt', ''\), nullif\(r\.data->>'createdAt', ''\)\)::timestamptz > at/.test(m22);
          const clientRoundByStart = !/r\.status !== 'open'/.test(svc);
          const closedStillBlocks = (() => {
            const P = promo();
            const at = '2026-12-24T10:00:00Z';
            const st = pst({ settings: {}, rounds: [{ id: 'R7', name: 'جولة اتقفلت', status: 'closed', createdAt: '2026-12-30T09:00:00Z', closedAt: '2026-12-31T09:00:00Z', items: [] }] });
            const u = P.undoState(st, at, Date.parse(at) + 24 * 3600 * 1000);
            return !u.allowed && /جولة اتقفلت/.test(u.reason);
          })();
          const ok = lock21 && lock22 && lockBeforeGuard21 && serverRoundByStart && clientRoundByStart && closedStillBlocks;
          return { ok, detail: JSON.stringify({ lock21, lock22, lockBeforeGuard21, serverRoundByStart, clientRoundByStart, closedStillBlocks }) };
        });

        r.check('I302', 'once a run is undone the undo control is gone and the screen says when — the client follows the server instead of leaving a button that only the server refuses', () => {
          const P = promo();
          const at = '2026-12-24T10:00:00Z';
          const undoneAt = '2026-12-24T12:30:00Z';
          const st = pst({ settings: { 'promotionRun:2027': { year: '2027', at, undoneAt } } });
          const u = P.undoFor(st, '2027', Date.parse(at) + 3600 * 1000);
          const live = P.undoFor(pst({ settings: { 'promotionRun:2027': { year: '2027', at } } }), '2027', Date.parse(at) + 3600 * 1000);
          const none = P.undoFor(pst({ settings: {} }), '2027', Date.now());
          const ui = read('promotion-ui.js');
          const noButton = /\(rec && undo && undo\.allowed\)/.test(ui) && /undo\.undone/.test(ui);
          const ok = !!u && u.undone === true && u.allowed === false && /اترجعت/.test(u.reason)
            && !!live && live.allowed === true && none === null && noButton;
          return { ok, detail: JSON.stringify({ undone: u && u.undone, reason: u && u.reason, liveAllowed: live && live.allowed, none, noButton }) };
        });

        r.check('I303', 'the run sends exactly the revisions the preview showed, not a fresh read at click time', () => {
          const ui = read('promotion-ui.js');
          const runBody = ui.slice(ui.indexOf('async function run()'), ui.indexOf('async function undoRun()'));
          const fromFrozen = /const payload = frozen\.moves\.concat\(frozen\.graduating\)\.map\(m => \(\{ id: m\.id, from: m\.from, to: m\.to, rev: m\.rev \}\)\)/.test(runBody);
          const noReattach = runBody.indexOf('attachRevs') < 0 && runBody.indexOf('state.revs') < 0;
          /* وسلوكيًا: القايمة المجمّدة بتحمل الإصدار اللي وقت المعاينة، ولو اتغيّر بعدها القايمة ما بتتغيّرش */
          const P = promo();
          const p = P.plan(pst(), { year: '2027' });
          const revs = {}; p.moves.concat(p.graduating).forEach(m => { revs[m.id] = 5; });
          const frozen = P.freeze(p, revs, '2027');
          revs[p.moves[0].id] = 99;
          const frozenRev = frozen.moves.find(m => m.id === p.moves[0].id).rev;
          const ok = fromFrozen && noReattach && frozenRev === 5;
          return { ok, detail: JSON.stringify({ fromFrozen, noReattach, frozenRev }) };
        });

        r.check('I304', 'the run button is wired to the run function itself, not to a local variable that shadows it', () => {
          /* اتحصل فعلًا: كان فيه `const run = ...` جوه render، فالسطر `runBtn.onclick = run`
             حطّ على الزر سجل الترقية (null) بدل الدالة — الزر كان ميّت من غير أي خطأ في الكونسول. */
          const ui = read('promotion-ui.js');
          const wired = /const runBtn = \$\('promoRunBtn'\);\s*\n\s*if \(runBtn\) runBtn\.onclick = run;/.test(ui);
          /* الحارس على جسم render بس: `const run = await KTDB.rpc(...)` جوه run نفسها مش تضليل */
          const renderBody = ui.slice(ui.indexOf('function render()'), ui.indexOf('function resultHtml('));
          const shadow = /(const|let|var)\s+run\s*=/.test(renderBody);
          const fn = /async function run\(\)/.test(ui);
          return { ok: wired && !shadow && fn, detail: JSON.stringify({ wired, shadow, fn }) };
        });

        r.check('I305', 'the run button really gets the run function — proved by rendering the screen into a stub document and reading the handler', () => {
          /* الفحص ده بيقيس السلوك مش النص: بيرندر الشاشة في document مزيّف وبيقرا onclick
             بنفسه. قبل الإصلاح كان بيرجع السجل (object) بدل الدالة، فالزر ميّت. */
          const el = id => ({
            id, addEventListener() {}, removeEventListener() {}, appendChild() {}, remove() {},
            setAttribute() {}, getAttribute: () => null, querySelector: () => null, querySelectorAll: () => [],
            classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
            style: {}, dataset: {}, innerHTML: '', textContent: '', value: '', hidden: false,
            insertBefore() {}, focus() {}, closest: () => null, dispatchEvent() {},
          });
          const nodes = {};
          const get = id => (nodes[id] || (nodes[id] = el(id)));
          const doc = {
            readyState: 'complete',
            addEventListener() {}, removeEventListener() {},
            getElementById: get,
            createElement: () => el('x'), createTextNode: () => el('x'),
            querySelector: () => null, querySelectorAll: () => [],
            body: el('body'), head: el('head'), documentElement: el('html'), hidden: false,
          };
          const st = pst({ settings: {} });
          const sb = makeSandbox({
            document: doc,
            KTData: { state: st, pendingInfo: () => ({ count: 0 }), reload: async () => {} },
            KTRole: { isAdmin: () => true },
            KTDB: { rpc: async name => (name === 'kt_student_revs' ? st.students.map(s => ({ id: s.id, rev: 3 })) : null) },
            KTManager: { isConfigured: () => false, prompt: async () => true },
            KTBackup: { createSafetyBackup: async () => ({ createdAt: 'now' }) },
            toast: () => {}, refreshAll: () => {},
          });
          load(sb, 'promotion-service.js');
          load(sb, 'promotion-ui.js');
          sb.KTPromotionUI.render();
          const btn = get('promoRunBtn');
          const handler = btn && btn.onclick;
          const isFn = typeof handler === 'function';
          /* والفرع التاني: بعد تنفيذ ناجح، العميل لسه من غير سجل في settings —
             الشاشة لازم توري التنفيذ وزر التراجع، وما ترميش. */
          const runRec = { year: '2027', at: new Date().toISOString(), moved: 35, graduated: 27, movedNames: [], graduatedNames: [], actor: 'ا.ابانوب اسحق' };
          let threw = '';
          sb.KTPromotionUI.__state.lastRun = runRec;
          try { sb.KTPromotionUI.render(); } catch (e) { threw = String(e && e.message || e); }
          const undoBtn = get('promoUndoBtn');
          const postRunOk = !threw && typeof (undoBtn && undoBtn.onclick) === 'function';
          const resultShown = !threw && /promoResult/.test(String(get('promotionRoot').innerHTML));
          return { ok: isFn && postRunOk && resultShown, detail: JSON.stringify({ handler: typeof handler, threw, undoHandler: typeof (undoBtn && undoBtn.onclick), resultShown }) };
        });

        r.check('I306', 'a run followed immediately by an undo works inside the pull cache window: the undo reads the record in hand, not the stale settings copy', () => {
          /* التسلسل اللي كسر الزر فعلًا: settings لسه فيها سجل قديم «اترجع»، والسجل الجديد
             في الإيد. لو التراجع قري settings هيرفض؛ لازم يقرا السجل اللي في الإيد. */
          const P = promo();
          const oldRec = { year: '2027', at: '2026-12-24T10:00:00Z', undoneAt: '2026-12-24T12:00:00Z' };
          const freshRec = { year: '2027', at: new Date().toISOString(), moved: 35, graduated: 27 };
          const st = pst({ settings: { 'promotionRun:2027': oldRec } });
          const fromSettings = P.undoFor(st, '2027', Date.now());
          const fromHand = P.undoOf(st, freshRec, Date.now());
          const ui = read('promotion-ui.js');
          const runBody = ui.slice(ui.indexOf('async function run()'), ui.indexOf('async function undoRun()'));
          const writesAfterReload = runBody.indexOf('rememberRun(run)') > runBody.indexOf('KTData.reload');
          const undoBody = ui.slice(ui.indexOf('async function undoRun()'));
          const readsHand = /P\.undoOf\(db\(\), rec, Date\.now\(\)\)/.test(undoBody) && !/P\.undoFor\(/.test(undoBody);
          const ok = !fromSettings.allowed && fromHand && fromHand.allowed === true && writesAfterReload && readsHand;
          return { ok, detail: JSON.stringify({ settingsRefuses: !fromSettings.allowed, handAllows: !!(fromHand && fromHand.allowed), writesAfterReload, readsHand }) };
        });

        r.check('I307', 'the undo compares the member data, not the row revision: a no-op resync no longer blocks a legitimate undo, and a real edit still does', () => {
          /* العيب اللي صاحب الخدمة شافه بنفسه: ترقية حقيقية، ثم استرجاع، فالسيرفر رفض
             «حد عدّل بعد الترقية» و٤٠ من ٦٢ صف اتسمّوا — ولا حقل واحد اتغيّر. السبب إن
             الحارس كان بيقارن رقم إصدار الصف، والتطبيق بيزوّد الرقم مع أي كتابة، حتى
             كتابة بنفس القيم. المقارنة بقت على بيانات المخدوم نفسها. */
          const sql = read('supabase/migrations/0023_promotion_guards.sql');
          const old22 = read('supabase/migrations/0022_promotion_undo.sql');
          const afterRecorded = /'after', after_snap/.test(sql) && /after_snap := after_snap \|\| jsonb_build_array/.test(sql);
          const comparesFields = ['grade', 'status', 'active', 'graduatedAt', 'graduatedFrom', 'promotionYear']
            .every(k => new RegExp("cur_data->>'" + k + "'").test(sql));
          const fromAfter = /jsonb_array_elements\(coalesce\(run->'after'/.test(sql);
          /* ولا مقارنة بأرقام الإصدارات في مسار الرفض */
          const undoBody = sql.slice(sql.indexOf('create or replace function public.kt_unpromote'));
          const noRevCompare = !/afterRevs/.test(undoBody) && !/cur_rev is distinct from/.test(undoBody);
          /* الأحمر: النسخة اللي كانت في الإنتاج (0022) بتقارن بالأرقام ومفيش عندها after */
          const oldComparesRevs = /afterRevs/.test(old22);
          const oldHasNoAfter = !/'after', after_snap/.test(old22);
          return { ok: afterRecorded && comparesFields && fromAfter && noRevCompare && oldComparesRevs && oldHasNoAfter,
            detail: JSON.stringify({ afterRecorded, comparesFields, fromAfter, noRevCompare, oldComparesRevs, oldHasNoAfter }) };
        });

        r.check('I308', 'a device still holding the promoted state cannot write it back over an undo or a restore: promotion data is written by the promotion functions only', () => {
          /* جهاز فاتح الصفحة قبل الترقية لسه شايل الحالة بعدها؛ أي كتابة منه بعد الاسترجاع
             كانت بترجّع الصف المترقّي فوق اللي اترجع. الحارس في الـtrigger بيرفض أي كتابة
             بتحطّ promotionYear على صف مفيهوش، إلا لو الدالة نفسها فاتحة العلم. */
          const sql = read('supabase/migrations/0023_promotion_guards.sql');
          const guard = sql.slice(sql.indexOf('حارس الترقية'), sql.indexOf('if public.kt__role() = \'admin\''));
          const refuses = /coalesce\(current_setting\('kt\.promotion_write', true\), ''\) <> '1'/.test(guard)
            && /new\.data \? 'promotionYear'/.test(guard) && /not \(old\.data \? 'promotionYear'\)/.test(guard);
          const promoteSets = /set_config\('kt\.promotion_write', '1', true\)/.test(sql.slice(sql.indexOf('create or replace function public.kt_promote'), sql.indexOf('create or replace function public.kt_unpromote')));
          const undoSets = /set_config\('kt\.promotion_write', '1', true\)/.test(sql.slice(sql.indexOf('create or replace function public.kt_unpromote')));
          /* الحارس قبل فرع الأمين: بيغطي كتابة الأدمن من التطبيق كمان، مش الخادم بس */
          const beforeAdminBranch = sql.indexOf('حارس الترقية') < sql.indexOf("if public.kt__role() = 'admin'");
          /* الأحمر: النسخة اللي في الإنتاج (0022/0021) مفيهاش حارس خالص */
          const oldHasNoGuard = !/promotion_write/.test(read('supabase/migrations/0022_promotion_undo.sql'));
          return { ok: refuses && promoteSets && undoSets && beforeAdminBranch && oldHasNoGuard,
            detail: JSON.stringify({ refuses, promoteSets, undoSets, beforeAdminBranch, oldHasNoGuard }) };
        });

        await run('I309', 'every member is ticked by default, one untick removes exactly that member from the run and shows them by name under «المستثنيين», and the counters follow', async () => {
          /* الفحص بيقيس السلوك: بيرندر الشاشة في document مزيّف، بيقرا المربعات المرسومة،
             بيعمل untick على واحد بنفس الـhandler المركّب، وبيقرا النتيجة. */
          const el = id => {
            const node = {
              id, _html: '', addEventListener() {}, removeEventListener() {}, appendChild() {}, remove() {},
              setAttribute() {}, getAttribute: () => null, classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
              style: {}, dataset: {}, textContent: '', value: '', hidden: false,
              insertBefore() {}, focus() {}, closest: () => null, dispatchEvent() {},
              querySelector: () => null,
              /* نفس المربع بيرجع بنفس الكائن في كل نداء — عشان الـhandler اللي الشاشة
                 بتركّبه يفضل على المربع اللي الفحص بيقراه (المتصفح الحقيقي بيعمل كده). */
              querySelectorAll(sel) {
                if (sel !== 'input[data-tick]') return [];
                const cache = this._boxes || (this._boxes = {});
                const tags = String(this.innerHTML).match(/<input[^>]*data-tick="[^"]+"[^>]*>/g) || [];
                return tags.map(tag => {
                  const tid = (tag.match(/data-tick="([^"]+)"/) || [])[1];
                  const box = cache[tid] || (cache[tid] = { id: 'box-' + tid, onchange: null, getAttribute: k => (k === 'data-tick' ? tid : null), setAttribute() {}, classList: { add() {}, remove() {} } });
                  box.checked = /\bchecked\b/.test(tag);
                  return box;
                });
              },
            };
            Object.defineProperty(node, 'innerHTML', { get() { return this._html; }, set(v) { this._html = v; } });
            return node;
          };
          const nodes = {};
          const get = id => (nodes[id] || (nodes[id] = el(id)));
          const doc = { readyState: 'complete', addEventListener() {}, removeEventListener() {}, getElementById: get,
            createElement: () => el('x'), createTextNode: () => el('x'), querySelector: () => null, querySelectorAll: () => [],
            body: el('body'), head: el('head'), documentElement: el('html'), hidden: false };
          const st = pst({ students: [
            { id: 'S1', name: 'كيرلس', grade: 'أولى ثانوي', active: true },
            { id: 'S2', name: 'مارينا', grade: 'تانية ثانوي', active: true },
            { id: 'S3', name: 'بيشوي', grade: 'تالتة ثانوي', active: true },
          ], settings: {} });
          const sb = makeSandbox({
            document: doc,
            KTData: { state: st, pendingInfo: () => ({ count: 0 }), reload: async () => {} },
            KTRole: { isAdmin: () => true },
            KTDB: { rpc: async name => (name === 'kt_student_revs' ? st.students.map(s => ({ id: s.id, rev: 5 })) : null) },
            KTManager: { isConfigured: () => false, prompt: async () => true },
            KTBackup: { createSafetyBackup: async () => ({ createdAt: 'now' }) },
            toast: () => {}, refreshAll: () => {},
          });
          load(sb, 'promotion-service.js');
          load(sb, 'promotion-ui.js');
          sb.KTPromotionUI.render();
          /* أرقام الإصدارات بتتجاب من السيرفر بعد أول رسم، والرسم بيتكرر لما توصل —
             الفحص بيستنى الدورة دي زي ما المتصفح بيعمل. */
          await new Promise(res => setTimeout(res, 30));
          sb.KTPromotionUI.render();
          await new Promise(res => setTimeout(res, 30));
          const root = get('promotionRoot');
          const boxes = root.querySelectorAll('input[data-tick]');
          const allTicked = boxes.length === 3 && boxes.every(b => b.checked === true);
          const box = boxes.filter(b => b.getAttribute('data-tick') === 'S1')[0];
          const wired = !!(box && typeof box.onchange === 'function');
          if (wired) box.onchange({ target: { getAttribute: () => 'S1', checked: false } });
          await new Promise(res => setTimeout(res, 30));
          const after = String(root.innerHTML);
          const frozen = sb.KTPromotionUI.__state.frozen;
          const plan = sb.KTPromotionUI.__state.plan;

          const outOfRun = !!(frozen && frozen.moves.every(m => m.id !== 'S1'));
          const namedUnderExcluded = /promoExcludedTitle/.test(after)
            && new RegExp('data-tick="S1"[^>]*').test(after.slice(after.indexOf('promoExcludedTitle')))
            && /المستثنيين \(1\)/.test(after) && /كيرلس/.test(after.slice(after.indexOf('promoExcludedTitle')));
          const counters = /<strong>2<\/strong> في الدفعة/.test(after) && /شلتهم بنفسك/.test(after);
          /* والرجوع بلمسة تانية */
          const back = root.querySelectorAll('input[data-tick]').filter(b => b.getAttribute('data-tick') === 'S1')[0];
          if (back && typeof back.onchange === 'function') back.onchange({ target: { getAttribute: () => 'S1', checked: true } });
          const restored = sb.KTPromotionUI.__state.plan.moves.length === 2 && sb.KTPromotionUI.__state.unticked.size === 0;
          return { ok: allTicked && wired && outOfRun && namedUnderExcluded && counters && restored,
            detail: JSON.stringify({ boxes: boxes.length, allTicked, wired, outOfRun, namedUnderExcluded, counters, restored, planMoves: plan && plan.moves.length }) };
        });

        r.check('I310', 'the tick row is built for a phone: the whole name is the tap target and the CSS sets a 44px+ row (a layout reading of the CSS and markup, not a browser pixel measurement)', () => {
          /* the page's own stylesheet list, not a file name: a split that consolidates sheets must
             not silently unhook this check from the rules it reads */
          const sheetNames = [...read('index.html').matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+)"/g)].map(m => m[1]);
          const css = sheetNames.map(f => (exists(f) ? read(f) : '')).join('\n');
          const rowRule = /\.promo-tick\{[^}]*min-height:44px/.test(css);
          /* the split re-wraps every kept rule in its own @media block, so the spacing inside the
             at-rule prelude is the writer's, not the check's. The condition and the declaration are
             what the check is about; pinning the author's spacing made it fail on a faithful move. */
          const mobileRule = /@media\s*\(\s*max-width\s*:\s*480px\s*\)\s*\{[^}]*\.promo-tick\{min-height:48px/.test(css.replace(/\n/g, ''));
          const boxSize = /\.promo-tick input\[type=checkbox\]\{[^}]*width:22px;height:22px/.test(css);
          const nameFlexes = /\.promo-tick-name\{[^}]*flex:1 1 auto/.test(css);
          const chipStays = /\.promo-tick \.chip\{[^}]*flex:0 0 auto/.test(css);
          const ui = read('promotion-ui.js');
          /* الاسم جوّه label: الضغط على الاسم نفسه بيعلّم/يشيل، مش المربع الصغير بس */
          const labelled = /<label class="promo-tick[^"]*">\s*'?\s*\+?\s*'<input type="checkbox" data-tick=/.test(ui) || /<label class="promo-tick/.test(ui);
          const inputInside = ui.indexOf('<label class="promo-tick') < ui.indexOf('<input type="checkbox" data-tick=');
          const swSrc = read('service-worker.js');
          const precached = sheetNames.length > 0 && sheetNames.every(f => swSrc.includes("'./" + f + "'"));
          return { ok: rowRule && mobileRule && boxSize && nameFlexes && chipStays && labelled && inputInside && precached,
            detail: JSON.stringify({ rowRule, mobileRule, boxSize, nameFlexes, chipStays, labelled, inputInside, precached }) };
        });

        r.check('I311', 'the Excel import refuses an unknown grade and names the member and the value, instead of letting him turn up under «المستثنيين» later', () => {
          /* الملف كان بياخد عمود الصف زي ما هو: «رابعة ثانوي» بتدخل، وبعدها المخدوم
             يظهر في الترقية كصف غير معروف ومش بيتحرك — يعني بيختفي بصمت. */
          const sb = makeSandbox({ KTData: { state: { students: [] } } });
          load(sb, 'xlsx-import.js');
          const rows = (grade) => [
            [{ v: 'كود المخدوم' }, { v: 'اسم المخدوم' }, { v: 'الصف الدراسي' }],
            [{ v: 'S1' }, { v: 'كيرلس فؤاد' }, { v: grade }],
          ];
          let msg = '';
          try { sb.KTXlsxImport.rowsToStudents(rows('رابعة ثانوي'), []); } catch (e) { msg = String(e && e.message || e); }
          const names = msg.indexOf('كيرلس فؤاد') >= 0 && msg.indexOf('رابعة ثانوي') >= 0;
          const refuses = msg.indexOf('الصف الدراسي لازم يكون واحد من') >= 0 && msg.indexOf('مفيش استيراد ناقص') >= 0;
          let emptyMsg = '';
          try { sb.KTXlsxImport.rowsToStudents(rows(''), []); } catch (e) { emptyMsg = String(e && e.message || e); }
          const emptyRefused = emptyMsg.indexOf('كيرلس فؤاد') >= 0 && emptyMsg.indexOf('(فاضي)') >= 0;
          const good = sb.KTXlsxImport.rowsToStudents(rows('تانية ثانوي'), []);
          const passes = good.length === 1 && good[0].grade === 'تانية ثانوي';
          /* الحارس في النموذج (select) ما بيقدرش ينتج رابع — الملف كان الباب الوحيد */
          const formLimited = /<select id="studentGrade" required><option>أولى ثانوي<\/option><option>تانية ثانوي<\/option><option>تالتة ثانوي<\/option><\/select>/.test(read('index.html'));
          return { ok: names && refuses && emptyRefused && passes && formLimited,
            detail: JSON.stringify({ names, refuses, emptyRefused, passes, formLimited, msg: msg.slice(0, 160) }) };
        });

        r.check('I312', 'the server refuses a grade outside the three on the write path, and the promotion still passes because every grade it writes is one of the three', () => {
          const sql = read('supabase/migrations/0024_grade_guard.sql');
          const guard = sql.slice(sql.indexOf('حارس الصف'), sql.indexOf('حارس الترقية'));
          const checks = /new\.data->>'grade', ''\) not in \('أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'\)/.test(guard);
          const namesBoth = /new\.data->>'name'/.test(guard) && /nullif\(new\.data->>'grade', ''\), '\(فاضي\)'/.test(guard);
          const beforeRoles = sql.indexOf('حارس الصف') < sql.indexOf("if public.kt__role() = 'admin'");
          const internalBypass = sql.indexOf('if auth.uid() is null then return new; end if;') < sql.indexOf("coalesce(new.data->>'grade', '')");
          /* الأحمر: النسخة اللي قبلها (0023) مفيهاش الحارس ده خالص */
          const oldHasNone = !/حارس الصف/.test(read('supabase/migrations/0023_promotion_guards.sql'));
          /* الفرضية الصح: kt_promote بيكتب الصف فعلًا (jsonb_set '{grade}' بالانتقال)،
             واللي بيخلّي الحارس ما يعطّلهوش إن اللي بيكتبه من التلاتة بس. الفحص بيقرا
             خريطة الانتقال من الملف نفسه: مفيش قيمة رابعة ممكنة. */
          const m21 = read('supabase/migrations/0021_promotion_rpc.sql');
          const writesGrade = /jsonb_set\(cur_data, '\{grade\}', to_jsonb\(m->>'to'\)/.test(m21);
          const transitionMap = /\(cur_grade = 'أولى ثانوي' and \(m->>'to'\) = 'تانية ثانوي'\)/.test(m21)
            && /\(cur_grade = 'تانية ثانوي' and \(m->>'to'\) = 'تالتة ثانوي'\)/.test(m21);
          /* التخرّج ما بيكتبش صف: بيكتب status/graduatedAt/graduatedFrom/promotionYear/active بس */
          const gradBranch = m21.slice(m21.indexOf("if (m->>'to') = 'graduated' then"), m21.indexOf('else', m21.indexOf("if (m->>'to') = 'graduated' then")));
          const gradWritesNoGrade = !/\{grade\}/.test(gradBranch);
          const onlyAllowedTos = (m21.match(/m->>'to'\) = '([^']+)'/g) || []).every(x => /تانية ثانوي|تالتة ثانوي|graduated/.test(x));
          return { ok: checks && namesBoth && beforeRoles && internalBypass && oldHasNone && writesGrade && transitionMap && gradWritesNoGrade && onlyAllowedTos,
            detail: JSON.stringify({ checks, namesBoth, beforeRoles, internalBypass, oldHasNone, writesGrade, transitionMap, gradWritesNoGrade, onlyAllowedTos }) };
        });

        r.check('I313', 'a run recorded before the comparison guard is refused with a plain message, not undone silently with no comparison at all', () => {
          /* سجل 0022 فيه before وafterRevs بس — مفيش لقطة بعد، فحلقة المقارنة كانت
             بتلف على [] وتعدّي، والتراجع بيمشي من غير أي فحص. */
          const sql = read('supabase/migrations/0023_promotion_guards.sql');
          const guard = /if not \(run \? 'after'\) then/.test(sql);
          const plain = /اتسجلت قبل حارس المقارنة/.test(sql) && /نسخة احتياطية/.test(sql);
          /* قبل حلقة المقارنة نفسها، وقبل حلقة الاسترجاع */
          const beforeCompare = sql.indexOf("if not (run ? 'after')") < sql.indexOf("for b in select * from jsonb_array_elements(coalesce(run->'after'");
          const beforeRestore = sql.indexOf("if not (run ? 'after')") < sql.indexOf("coalesce(run->'before', '[]'::jsonb)");
          /* والأحمر: النسخة القديمة (0022) ما كانتش بتسجّل after ولا بتفحصه */
          const old22 = read('supabase/migrations/0022_promotion_undo.sql');
          const oldUnprotected = !/run \? 'after'/.test(old22);
          return { ok: guard && plain && beforeCompare && beforeRestore && oldUnprotected,
            detail: JSON.stringify({ guard, plain, beforeCompare, beforeRestore, oldUnprotected }) };
        });

        r.check('I314', 'the promotion guard works in both directions: adding the marker and removing it are both refused without the promotion flag', () => {
          const sql = read('supabase/migrations/0023_promotion_guards.sql');
          const adds = /\(new\.data \? 'promotionYear'\) and not \(old\.data \? 'promotionYear'\)/.test(sql)
            && /بتتكتب من زرار الترقية بس/.test(sql);
          const removes = /\(old\.data \? 'promotionYear'\) and not \(new\.data \? 'promotionYear'\)/.test(sql)
            && /بتتشال من زرار التراجع بس/.test(sql);
          const flagGated = /coalesce\(current_setting\('kt\.promotion_write', true\), ''\) <> '1'/.test(sql);
          /* والاتنين قبل فرع الأمين، فالكتابة من التطبيق بحساب أمين مش مستثناة */
          const beforeAdmin = sql.indexOf("(old.data ? 'promotionYear')") < sql.indexOf("if public.kt__role() = 'admin'");
          /* الأحمر: 0022/0021 ما فيهمش الحارس خالص */
          const oldHasNone = !/promotion_write/.test(read('supabase/migrations/0022_promotion_undo.sql'));
          return { ok: adds && removes && flagGated && beforeAdmin && oldHasNone,
            detail: JSON.stringify({ adds, removes, flagGated, beforeAdmin, oldHasNone }) };
        });

        r.check('I315', 'the grade guard fires only on a write that changes the grade, and never on a promotion or undo write, so an undo that restores an empty grade still works', () => {
          const sql = read('supabase/migrations/0024_grade_guard.sql');
          const scoped = /tg_op = 'INSERT' or coalesce\(new\.data->>'grade', ''\) is distinct from coalesce\(old\.data->>'grade', ''\)/.test(sql);
          const flagExempt = /coalesce\(current_setting\('kt\.promotion_write', true\), ''\) <> '1'\s*\n\s*and \(tg_op = 'INSERT'/.test(sql);
          /* التراجع بيشيل مفتاح الصف لما يكون فاضي (0023) — المسار ده لازم يفضل مفتوح */
          const undoClearsGrade = /cur_data := cur_data - 'grade'/.test(read('supabase/migrations/0023_promotion_guards.sql'));
          const flagSetInUndo = /set_config\('kt\.promotion_write', '1', true\)/.test(read('supabase/migrations/0023_promotion_guards.sql'));
          /* الدليل الأحمر للفحص ده هو تشغيله على الشجرة قبل التعديل (كان بيفحص كل
             كتابة من غير شرط تغيّر الصف)، مش شرط جوه الفحص نفسه. */
          return { ok: scoped && flagExempt && undoClearsGrade && flagSetInUndo,
            detail: JSON.stringify({ scoped, flagExempt, undoClearsGrade, flagSetInUndo }) };
        });

        r.check('I319', 'no gate check builds a date fixture from the UTC clock: the app decides «today» in the user timezone, and a fixture from toISOString disagrees with it for two hours every night', () => {
          /* I241 كان بيبني «اليوم» من new Date().toISOString() — وده دايمًا UTC — والتطبيق
             بيقارن بتوقيت القاهرة. بين ٢٢:٠٠ و٢٤:٠٠ UTC التاريخين بيختلفوا يوم، فالفحص كان
             بيرسب ساعتين كل ليلة على أي رأس يتدفع في النافذة دي. */
          const files = ['tools/gate/checks/browser.mjs', 'tools/gate/checks/unit.mjs', 'tools/gate/checks/static.mjs', 'tools/gate/checks/contract.mjs'];
          const offenders = [];
          files.forEach(f => {
            let src = '';
            try { src = read(f); } catch (_) { return; }
            const re = /\.toISOString\(\)\.slice\(0, 10\)/g;
            let m;
            while ((m = re.exec(src))) {
              const line = src.slice(0, m.index).split('\n').length;
              offenders.push(f + ':' + line);
            }
          });
          return { ok: offenders.length === 0, detail: JSON.stringify({ offenders }) };
        });

        r.check('I317', 'registering a member token is the admin only and insert-only on the server: a servant cannot take over a card, and nothing can overwrite or re-enable an existing token', () => {
          /* ثغرة A3: kt_register_tokens كان بيقبل دور الخادم ومن غير فحص نطاق، فكان بيحط رمز
             يعرفه على أي مخدوم ويفكّ تعطيله. أُثبتت على صف مُختلَق داخل بلوك بيترجع.
             والإدخال-بس هو اللي بيخلّي التسجيل على الطبع آمن: ما بيكتبش فوق رمز شغّال. */
          const sql = read('supabase/migrations/0025_token_register_admin_only.sql');
          const adminOnly = /public\.kt__role\(\) <> 'admin' then raise exception 'تسجيل رموز المخدومين لأمين الخدمة بس'/.test(sql);
          const noServant = !/in \('admin', 'servant'\)/.test(sql);
          const insertOnly = /on conflict \(student_id\) do nothing;/.test(sql)
            && !/do update set token = excluded\.token/.test(sql);
          const revokes = /revoke truncate, references, trigger, maintain on public\.kt_students from anon;/.test(sql)
            && /revoke truncate, references, trigger, maintain on public\.kt_students from authenticated;/.test(sql);
          return { ok: adminOnly && noServant && insertOnly && revokes,
            detail: JSON.stringify({ adminOnly, noServant, insertOnly, revokes }) };
        });

        r.check('I318', 'the client refuses the token RPC loudly for anyone but the admin, treats the staging test admin as a no-op, and registers the printed sheet at the print action so a member with a token but no row is fixed by printing his card', () => {
          /* الفخ اللي كشفته المراجعة: الاعتماد على «اللي اتولّد دلوقتي» أو على ذاكرة الجلسة
             بيضيّع مخدوم عنده رمز محفوظ ومفيش له صف على السيرفر — كارنيهه بيطبع وصفحته
             بترجع bad_token. التسجيل بقى على فعل الطبع، لقايمة اللي بيتطبعوا.
             وtest_admin: واجهته واجهة أمين كاملة (isAdmin/guardExport) والسيرفر بيستبعد صفوف
             الاختبار أصلًا، فنداؤه مالوش لازم — رميه كان بيطلّع toast فشل في كل طبعة على staging. */
          const db = read('db.js');
          const testAdminNoop = /if \(myRole === 'test_admin'\) return 0;\s*\n\s*if \(myRole !== 'admin'\) throw new Error\('تسجيل رموز المخدومين لأمين الخدمة بس'\);/.test(db);
          const loud = /if \(myRole !== 'admin'\) throw new Error\('تسجيل رموز المخدومين لأمين الخدمة بس'\);\s*\n\s*return rpc\('kt_register_tokens'/.test(db);
          const notSilent = !/registerTokens: async \(items\) => \{ if \(myRole !== 'admin'\) return 0;/.test(db);
          const qa = read('qr-attendance.js');
          /* التسجيل جوه previewCards (فعل الطبع) لقايمة list نفسها */
          const printBody = qa.slice(qa.indexOf('async function previewCards('), qa.indexOf('async function previewCards(') + 3000);
          const atPrint = /try \{ await registerTokens\(list\); \}/.test(printBody);
          /* ومفيش اعتماد على ذاكرة جلسة ولا قايمة كاملة على فتح التطبيق */
          const noMemory = !/pendingReg/.test(qa);
          const noReadyBatch = !/await registerTokens\(\(st\.students \|\| \[\]\)\.filter\(x => x\.active !== false\)\);/.test(qa);
          return { ok: testAdminNoop && loud && notSilent && atPrint && noMemory && noReadyBatch,
            detail: JSON.stringify({ testAdminNoop, loud, notSilent, atPrint, noMemory, noReadyBatch }) };
        });

        r.check('I320', 'the token registration failure message tells the admin what actually recovers it — printing the card again — and does not promise a page refresh or an automatic retry that no longer exists', () => {
          /* بعد ما اتشال باتش الفتح، التحديث ما بيعيدش تسجيل رمز موجود بلا صف؛ اللي بيصلّح
             هو إعادة طبع الكارنيه. النص القديم كان بيوعد بالاتنين. */
          const qa = read('qr-attendance.js');
          const body = qa.slice(qa.indexOf('async function registerTokens('), qa.indexOf('async function registerTokens(') + 1400);
          const toastText = (body.match(/toast\('([^']*تسجيلها على السيرفر فشل[^']*)'\)/) || [])[1] || '';
          const saysPrint = /اطبع الكارنيه/.test(toastText);
          const noRefresh = !/تحديث الصفحة/.test(toastText);
          const noAuto = !/هيتكرر تلقائيًا/.test(toastText);
          return { ok: !!toastText && saysPrint && noRefresh && noAuto, detail: JSON.stringify({ saysPrint, noRefresh, noAuto, toastText }) };
        });

        r.check('I321', 'the surplus table privileges are revoked from anon and authenticated across the whole schema, the round-placement oracle is off the public surface, and no client file issues DDL', () => {
          /* الفحص ده بيقفل عيب الصلاحيات الافتراضية على مستوى الـschema، مش جدول واحد:
             0025 نضّفت kt_students، و16 جدول تاني كان لسه عليهم TRUNCATE/REFERENCES/
             TRIGGER/MAINTAIN للـanon وauthenticated. والمراجعة طلبت إن السحب ما يكسرش
             مسار حقيقي، فالملف لازم يوثّق العدّ اللي اتwork قبل السحب. */
          let mig = '';
          try { mig = read('supabase/migrations/0026_revoke_surplus_privileges.sql'); } catch (_) { mig = ''; }
          const norm = mig.replace(/\s+/g, ' ');
          const revokeAnon = /revoke truncate, references, trigger, maintain on all tables in schema public from anon;/i.test(norm);
          const revokeAuth = /revoke truncate, references, trigger, maintain on all tables in schema public from authenticated;/i.test(norm);
          const roundHas = ['public', 'anon', 'authenticated'].every(r =>
            new RegExp('revoke execute on function public\\.kt__round_has\\(text, text\\) from ' + r + ';', 'i').test(norm));
          /* التوثيق: العدّ اللي اتاخد قبل السحب، والدليل اللي بيتقاس بعده */
          const enumerated = ['TRUNCATE', 'REFERENCES', 'TRIGGER', 'MAINTAIN'].every(w => new RegExp('\\b' + w + '\\b', 'i').test(mig));
          const namesUses = /foreign key/i.test(mig) && /SECURITY DEFINER/i.test(mig);
          const inv = read('docs/INVARIANTS.md');
          const recorded = /0026/.test(inv) && /kt__round_has/.test(inv);
          /* مفيش DDL من الكلاينت: التطبيق بيعدّل بيانات بس */
          const files = ['db.js', 'data-service.js', 'attendance.js', 'students-ui.js', 'team-ui.js', 'qr-attendance.js', 'cloud-auth.js', 'roles.js'];
          const ddl = files.filter(f => {
            let src = '';
            try { src = read(f); } catch (_) { return false; }
            return /\bcreate\s+(table|trigger|index|policy)\b/i.test(src) || /\balter\s+table\b/i.test(src) || /\btruncate\s+table\b/i.test(src) || /\bdrop\s+(table|trigger)\b/i.test(src);
          });
          return { ok: revokeAnon && revokeAuth && roundHas && enumerated && namesUses && recorded && ddl.length === 0,
            detail: JSON.stringify({ revokeAnon, revokeAuth, roundHas, enumerated, namesUses, recorded, ddl }) };
        });

        r.check('I322', 'no table in the schema mirror grants TRUNCATE, REFERENCES, TRIGGER or MAINTAIN to anon or authenticated, and kt__round_has is not executable by them', () => {
          /* الفحص ده بيقرا الكتالوج كما هو مسجّل في المرآة (supabase/schema.sql)، والمرآة
             مربوطة بالإنتاج بفحص الانحراف. الغرض: الصلاحيات الأربعة ما ترجعش لا في جدول
             جديد ولا في migration جديدة، وkt__round_has ما ترجعش على السطح العام. */
          const sql = read('supabase/schema.sql');
          const FOUR = ['truncate', 'references', 'trigger', 'maintain'];
          const offenders = [];
          const re = /grant\s+([a-z0-9_,\s]+?)\s+on\s+public\.([a-z0-9_]+)\s+to\s+([a-z0-9_,\s]+);/gi;
          let m;
          while ((m = re.exec(sql))) {
            const privs = m[1].split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
            const tbl = m[2];
            const roles = m[3].split(',').map(x => x.trim().toLowerCase()).filter(Boolean);
            if (!roles.some(r => r === 'anon' || r === 'authenticated')) continue;
            const bad = privs.filter(pr => FOUR.includes(pr));
            if (bad.length) offenders.push(tbl + ':' + bad.join('+'));
          }
          const fnRoles = [];
          const fg = /grant\s+execute\s+on\s+function\s+public\.kt__round_has\([^)]*\)\s+to\s+([^;]+);/gi;
          while ((m = fg.exec(sql))) fnRoles.push(...m[1].split(',').map(x => x.trim().toLowerCase()).filter(Boolean));
          const fnBad = fnRoles.filter(r => r === 'public' || r === 'anon' || r === 'authenticated');
          return { ok: offenders.length === 0 && fnBad.length === 0,
            detail: JSON.stringify({ offenders: offenders.slice(0, 40), offenderCount: offenders.length, fnBad }) };
        });

        r.check('I323', 'the token failure counter is kept per source with a global ceiling above it, so one stranger cannot close the student page for every member and a rotating one still cannot run without limit', () => {
          /* F1: العدّاد كان واحد للكل، فـ41 رمز غلط في دقيقة من شخص واحد كان بيقفل
             صفحة المخدوم وبدء الامتحان على 62 مخدوم. الحدّ بقى لكل مصدر، وبيتفحص قبل
             أي إدخال عشان مصدر ما يصرفش رصيد غيره. */
          const sql = read('supabase/schema.sql');
          const i = sql.indexOf('CREATE OR REPLACE FUNCTION public.kt__student_by_token(');
          const body = i < 0 ? '' : sql.slice(i, sql.indexOf('$function$;', i));
          /* المتغير لازم يكون v_src: الاسم src بيتعارض مع عمود الجدول، والاستعلام بيرمي
             «column reference "src" is ambiguous» وقت النداء — حصل فعلًا في 0027. */
          const perSource = /f\.src = v_src/.test(body) && !/f\.src = src\b/.test(body);
          const fingerprint = /src := left\(md5\(coalesce\(/.test(body);
          const lastHop = /regexp_replace\(hdr, '\^\.\*,', ''\)/.test(body);
          const globalCeiling = /if total > 600 then raise exception 'busy'/.test(body);
          const stamped = /insert into public\.kt_token_failures \(at, src\)/.test(body);
          const column = /create table public\.kt_token_failures \([\s\S]{0,200}?src text/.test(sql);
          /* الحدّ بيتحسب على مسار الفشل بس: بحث الرمز الأول، والعدّ بعده — عشان مخدوم
             معاه رمز صحيح ما ياخدش «busy» أبدًا. */
          const lookupFirst = body.indexOf('select t.student_id into sid from public.kt_student_tokens') > -1
            && body.indexOf('select t.student_id into sid from public.kt_student_tokens') < body.indexOf('if fails > 40');
          const ceiling600 = /if total > 600 then raise exception 'busy'/.test(body);
          return { ok: perSource && fingerprint && lastHop && globalCeiling && stamped && column && lookupFirst && ceiling600,
            detail: JSON.stringify({ perSource, fingerprint, lastHop, globalCeiling, stamped, column, lookupFirst, ceiling600 }) };
        });

        r.check('I324', 'a round reminder can only be fired by the admin or a servant who has items in that round', () => {
          /* F3: أي حساب شغّال كان يقدر يبعت تذكير جولة مش بتاعته لكل الخدامين. */
          const sql = read('supabase/schema.sql');
          const i = sql.indexOf('CREATE OR REPLACE FUNCTION public.kt_round_notify(');
          const body = i < 0 ? '' : sql.slice(i, sql.indexOf('$function$;', i));
          const guarded = /if p_mode = 'remind' and me not in \('admin', 'test_admin'\)/.test(body);
          const ownsRound = /i\.data->>'roundId' = p_round_id[\s\S]{0,200}?i\.data->>'servantId' = public\.kt__sid\(\)/.test(body);
          const refuses = /التذكير ده لجولة مش بتاعتك/.test(body);
          return { ok: guarded && ownsRound && refuses, detail: JSON.stringify({ guarded, ownsRound, refuses }) };
        });

        r.check('I325', 'migration 0027 exists with the four replacements and the column, and §5 records it before applying', () => {
          let mig = '';
          try { mig = read('supabase/migrations/0027_token_limit_per_source_and_marker_filters.sql'); } catch (_) { mig = ''; }
          const column = /alter table public\.kt_token_failures add column if not exists src text/.test(mig);
          const fns = ['kt__student_by_token', 'kt_round_notify', 'kt_unpromote', 'kt_student_revs']
            .every(n => mig.includes('CREATE OR REPLACE FUNCTION public.' + n + '('));
          const markerFilters = /not public\.kt__is_test\(m\.id, m\.data\)/.test(mig)
            && /not public\.kt__is_test\(r\.id, r\.data\)/.test(mig)
            && /where not public\.kt__is_test\(s\.id, s\.data\)/.test(mig);
          const inv = read('docs/INVARIANTS.md');
          const recorded = /0027/.test(inv);
          return { ok: column && fns && markerFilters && recorded,
            detail: JSON.stringify({ column, fns, markerFilters, recorded }) };
        });

        r.check('I326', 'no function declares a variable that shadows a column of a table it queries, so a plpgsql body cannot compile and then fail at call time', () => {
          /* الحادثة اللي الفحص ده اتولد منها: 0027 استخدم متغير اسمه src وعمود اسمه src
             في نفس الاستعلام، فالدالة اتعملت بنجاح ورمت «column reference "src" is
             ambiguous» عند أول نداء — أربع دقايق صفحة المخدوم واقفة. الفحص بيمسك الفئة
             نفسها في أي دالة، مش السطر ده. */
          const sql = read('supabase/schema.sql');
          const TYPES = new Set(['text','int','integer','boolean','jsonb','timestamptz','uuid','bigint','record','numeric','date','time','interval','varchar','json','smallint','real','double','character']);
          const tables = {};
          const tre = /create table public\.([a-z_0-9]+) \(([\s\S]*?)\n\);/g;
          let tm;
          while ((tm = tre.exec(sql))) {
            const cols = new Set();
            tm[2].split('\n').forEach(line => {
              line = line.trim();
              if (!line || line.startsWith('--') || line.startsWith('constraint')) return;
              cols.add(line.split(/\s+/)[0].replace(/,$/, ''));
            });
            tables[tm[1]] = cols;
          }
          const offenders = [];
          const fre = /CREATE OR REPLACE FUNCTION public\.([a-z_0-9]+)\(([^)]*)\)([\s\S]*?)\$function\$;/g;
          let fm;
          while ((fm = fre.exec(sql))) {
            const name = fm[1], body = fm[3];
            const declPart = body.includes('declare') ? body.slice(body.indexOf('declare') + 7, body.indexOf('begin')) : '';
            const vars = new Set();
            declPart.split('\n').forEach(line => {
              line = line.replace(/\/\*[\s\S]*?\*\//g, '').trim().replace(/;$/,'');
              if (!line) return;
              line = line.replace(/\s*:=\s*.*$/, '');
              line.split(/\s+/).forEach(tok => {
                if (/^[a-z_][a-z_0-9]*$/.test(tok) && !TYPES.has(tok)) vars.add(tok);
              });
            });
            const used = new Set((body.match(/\b(?:from|join|update|into)\s+(?:public\.)?(kt_[a-z_0-9]+)/gi) || [])
              .map(x => x.replace(/^[a-z]+\s+(?:public\.)?/i, '').toLowerCase()));
            vars.forEach(v => {
              used.forEach(t => {
                if (!(tables[t] || new Set()).has(v)) return;
                const bare = new RegExp('(?<![.\\w])' + v + '(?![\\w.])', 'g');
                let bm;
                while ((bm = bare.exec(body))) {
                  const ls = body.lastIndexOf('\n', bm.index) + 1;
                  const line = body.slice(ls, body.indexOf('\n', bm.index) === -1 ? body.length : body.indexOf('\n', bm.index));
                  if (/\b(select|where|filter|update|insert|values|set)\b/i.test(line) && line.includes(t)) {
                    offenders.push(name + ': variable «' + v + '» collides with a column of ' + t);
                    break;
                  }
                }
              });
            });
          }
          return { ok: offenders.length === 0, detail: JSON.stringify({ offenders: [...new Set(offenders)] }) };
        });

        r.check('I327', 'the member page tells a server fault apart from a network drop instead of blaming the member’s connection', () => {
          /* FWD-5: خطأ «column reference src is ambiguous» طلع للمخدوم كـ«مفيش اتصال»،
             فدوّر على نتّه بدل ما يشوف إن العطل عندنا. */
          const s = read('student.js');
          const hasServerBranch = /السيرفر مش قادر يرد دلوقتي/.test(s);
          const hasNetBranch = /مفيش اتصال/.test(s) && /navigator\.onLine === false/.test(s);
          const split = s.indexOf('const netDown') > -1 && s.indexOf('const netDown') < s.indexOf('السيرفر مش قادر يرد دلوقتي');
          return { ok: hasServerBranch && hasNetBranch && split, detail: JSON.stringify({ hasServerBranch, hasNetBranch, split }) };
        });

        r.check('I328', 'closing a round carries its still-pending items into the next round and names how many will carry before the admin confirms', () => {
          /* F5: الإقفال كان بيرمي البنود اللي لسه ما اتزارتش — لا بتتنقل ولا حد بيشوف
             مين ما اتزارش. الدايلوج بقى بيقول العدد والوجهة قبل التأكيد، والبنود بتتنقل
             في نفس الحفظة. */
          const src = read('rounds-ui.js');
          const body = src.slice(src.indexOf('async function closeRound('), src.indexOf('async function closeRound(') + 2600);
          const collectsPending = /const pending = \(S\(\)\.roundItems \|\| \[\]\)\.filter\(/.test(body);
          const namesCount = /'هينتقل: ' \+ pending\.length \+ ' بند/.test(body);
          const moves = /pending\.forEach\(i => \{ i\.roundId = dest\.id; moved\+\+; \}\)/.test(body);
          const createsWhenNoTarget = /created = newCarryRound\(/.test(body) && /function newCarryRound\(/.test(src);
          const singleCommit = (body.match(/await persist\(\)/g) || []).length === 1;
          return { ok: collectsPending && namesCount && moves && createsWhenNoTarget && singleCommit,
            detail: JSON.stringify({ collectsPending, namesCount, moves, createsWhenNoTarget, singleCommit }) };
        });

        r.check('I329', 'the pending-save strip maps each reason to its own words — an expired session, a missing session, a refusal and a dead network never share a sentence', () => {
          /* الشريط كان بيقول «مستني النت» لأي تعديل معلّق، حتى لما السبب جلسة منتهية.
             والفحص القديم كان بيقبل أي جملة من قايمة، وده بيمرّر «السيرفر رفض» على شبكة قاطعة.
             دلوقتي كل سبب لازم يكون ملزوق بجملته هو: القاعدة ← الجملة، مش القاعدة ← مجموعة. */
          const ds = read('data-service.js');
          const exposes = /reason: lastFailKind/.test(ds);
          const sets = /lastFailKind = kind;/.test(ds) && /lastFailKind = classifySaveError\(/.test(ds);
          const classifiesNoSession = /if \(code === 'no-session'\) return 'no-session';/.test(ds);
          const ss = read('save-state.js');
          const map = {
            auth: /reason === 'auth'\s*\?\s*'انتهت الجلسة — '/.test(ss),
            noSession: /reason === 'no-session'\s*\?\s*'محتاج تسجيل دخول — '/.test(ss),
            permanent: /reason === 'permanent'\s*\?\s*'السيرفر رفض ' \+ n/.test(ss),
            network: /: 'مستني النت — ' \+ n \+ ' تعديل محفوظ على الجهاز';/.test(ss),
            notStored: /'مش محفوظ على الجهاز — ' \+ n \+ ' تعديل في الذاكرة بس'/.test(ss),
          };
          /* ومفيش سبب بيتكتب بجملة سبب تاني: كل جملة بتيجي مرة واحدة في سلسلة الشريط */
          const strip = ss.slice(ss.indexOf('const waiting ='), ss.indexOf('box.innerHTML', ss.indexOf('const waiting =')));
          const once = ['انتهت الجلسة — ', 'محتاج تسجيل دخول — ', 'السيرفر رفض ', 'مستني النت — ', 'مش محفوظ على الجهاز — ']
            .every(t => (strip.split(t).length - 1) === 1);
          const ok = exposes && sets && classifiesNoSession && Object.values(map).every(Boolean) && once;
          return { ok, detail: JSON.stringify({ exposes, sets, classifiesNoSession, map, once }) };
        });

        r.check('I330', 'a reload cannot raise the leave-confirmation, but a navigation the user made still can', () => {
          /* الخادم شاف النافذة تفتح لوحده بعد ريلود والشبكة قاطعة: التطبيق بيعيد بناء الشاشة
             ويستدعي go() وهو بيرجّع المسودة، والنافذة بتقراها «المستخدم سايب الشاشة». هي مش كده.
             الحماية بقت مشروطة بدليل إن المستخدم هو اللي بيتحرك، واللمسة بتوصل قبل الـclick. */
          const ui = read('ui.js');
          const gated = /if \(userActed && KTAttendance\.hasPending\(\) && activeView === 'attendance'/.test(ui);
          const flag = /let userActed = false;/.test(ui);
          const gestures = /\['pointerdown', 'keydown', 'touchstart'\]\.forEach/.test(ui) && /capture: true, once: true/.test(ui);
          const stillPrompts = /okText: 'تجاهل والانتقال'/.test(ui) && /KTAttendance\.discardPending\(\)/.test(ui);
          return { ok: gated && flag && gestures && stillPrompts, detail: JSON.stringify({ gated, flag, gestures, stillPrompts }) };
        });

        r.check('I331', 'the draft restore adds what is missing instead of overwriting what is already pending, and says only the delta', () => {
          /* أربعة في الشريط وخمسة في النافذة: الاسترجاع كان بيكتب المسودة فوق اللي في الذاكرة
             ويكتب في الرسالة عدد المسودة مش عدد اللي اتضاف. */
          const a = read('attendance.js');
          const start = a.indexOf('function restoreDraft(');
          const body = a.slice(start, a.indexOf('function renderDraftNote', start));
          const skipsQueued = /if \(pending\.has\(sid\)\) \{ kept\+\+; return; \}/.test(body);
          const countsAdded = /pending\.set\(sid, st\); added\+\+;/.test(body);
          const noteIsDelta = /if \(added\) parts\.push\('رجّعت ' \+ added/.test(body);
          const saysKept = /parts\.push\(kept \+ ' علامة كانت مستنية عندك بالفعل/.test(body);
          const noBlindSet = !/Object\.keys\(d\.marks\)\.forEach\(sid => \{ const st = d\.marks\[sid\]; if \(st !== \(saved\.get\(sid\) \|\| ''\)\) \{ pending\.set/.test(body);
          return { ok: skipsQueued && countsAdded && noteIsDelta && saysKept && noBlindSet, detail: JSON.stringify({ skipsQueued, countsAdded, noteIsDelta, saysKept, noBlindSet }) };
        });

        r.check('I332', 'a mark waiting on the device says it is on the device, not that it is unsaved', () => {
          /* «غير محفوظ» كانت بتتقري «هيضيع»، والمسودة على الجهاز فعلًا. */
          const a = read('attendance.js');
          const onDevice = /<b class="pend-dot">● على الجهاز، لسه ما اترفعش<\/b>/.test(a);
          const noOld = !/<b class="pend-dot">● غير محفوظ<\/b>/.test(a);
          return { ok: onDevice && noOld, detail: JSON.stringify({ onDevice, noOld }) };
        });

        /* I333–I335: كارت حسابات الخدام. الصف كان بيعرض الإيميل مكان الاسم،
           وخمس أزرار بنفس الوزن فيهم «حذف». الفحص بيشغّل accountRow نفسها. */
        r.check('I333', 'an account row names the servant it is bound to, and the email shows once — as an address, never as the identity line', () => {
          /* الصف القديم كان بيحط الإيميل في سطر الاسم لما مفيش اسم، فيتكتب مرتين:
             مرة كاسم ومرة تحت. الفحص بيقيس الحالتين. */
          const sb = load(makeSandbox(), 'team-ui.js');
          const nameOf = row => (row.match(/<strong class="acct-name[^"]*">([^<]*)</) || [])[1] || '';
          const mailOf = row => (row.match(/<span class="acct-mail">([^<]*)</) || [])[1] || '';
          const mailAsName = row => /<strong class="acct-name[^"]*">[^<]*@/.test(row);
          const bound = sb.KTTeamUI.accountRow({ userId: 'u1', role: 'servant', name: 'ت.شيرين جاد', email: 'v001@thanawy.local', servantId: 's3', active: true }, 'u-me');
          const nameless = sb.KTTeamUI.accountRow({ userId: 'u2', role: 'servant', name: null, email: 'temp.account@thanawy.local', servantId: null, active: true }, 'u-me');
          const ok = nameOf(bound) === 'ت.شيرين جاد' && mailOf(bound) === 'v001@thanawy.local'
            && mailOf(nameless) === 'temp.account@thanawy.local' && !mailAsName(bound) && !mailAsName(nameless);
          return { ok, detail: JSON.stringify({ bound: nameOf(bound), boundMail: mailOf(bound), nameless: nameOf(nameless), namelessMail: mailOf(nameless), mailAsName: mailAsName(bound) || mailAsName(nameless) }) };
        });

        r.check('I334', 'an account with no servant says so plainly — no invented name, and the email never stands in as one', () => {
          const sb = load(makeSandbox(), 'team-ui.js');
          const nameOf = row => (row.match(/<strong class="acct-name[^"]*">([^<]*)</) || [])[1] || '';
          const none = sb.KTTeamUI.accountRow({ userId: 'u2', role: 'servant', name: null, email: 'temp.account@thanawy.local', servantId: null, active: true }, 'u-me');
          const gone = sb.KTTeamUI.accountRow({ userId: 'u3', role: 'servant', name: null, email: 'old.account@thanawy.local', servantId: 's-gone', active: true }, 'u-me');
          const emailAsName = /<strong class="acct-name[^"]*">[^<]*@/.test(none) || /<strong class="acct-name[^"]*">[^<]*@/.test(gone);
          return { ok: nameOf(none) === 'مفيش خادم مربوط' && nameOf(gone) === 'الخادم المربوط مش موجود في القائمة' && !emailAsName, detail: JSON.stringify({ none: nameOf(none), gone: nameOf(gone), emailAsName }) };
        });

        /* I337: التطبيق في الخلفية بيضيّع حدث online، وتيمر إعادة المحاولة مش بيشتغل وهو
           متجمّد — فالشريط كان بيرجع يرسم «مستني النت» والنت شغّال. الرجوع للمقدمة لازم يحاول. */
        r.check('I337', 'coming back to the app with edits waiting tries to send them instead of only repainting «مستني النت»', () => {
          const run = rel => {
            const handlers = { doc: {}, win: {} };
            const doc = {
              hidden: true, readyState: 'complete',
              getElementById: () => null,
              addEventListener: (t, f) => { (handlers.doc[t] = handlers.doc[t] || []).push(f); },
            };
            let flushed = 0;
            const sb = makeSandbox({
              document: doc,
              KTData: { pendingInfo: () => ({ count: 3, reason: 'transient' }), flushPending: async () => { flushed++; return { ok: true, pending: 0 }; } },
            });
            sb.addEventListener = (t, f) => { (handlers.win[t] = handlers.win[t] || []).push(f); };
            load(sb, rel);
            doc.hidden = false;
            (handlers.doc.visibilitychange || []).forEach(f => f());
            return flushed;
          };
          const now = run('save-state.js');
          return { ok: now >= 1, detail: JSON.stringify({ flushesOnReturn: now }) };
        });

        r.check('I335', 'the status reads as a state and the destructive action is no longer drawn at the same weight as it', () => {
          const sb = load(makeSandbox(), 'team-ui.js');
          const row = sb.KTTeamUI.accountRow({ userId: 'u1', role: 'servant', name: 'خادم', email: 's@x', servantId: 's1', active: true }, 'u-me');
          const buttons = (row.match(/<button/g) || []).length;
          const mini = (row.match(/class="mini-btn/g) || []).length;
          const delBtn = (row.match(/<button[^>]*data-del="[^"]*"[^>]*>/) || [''])[0];
          const delIsLink = /class="acct-link danger"/.test(delBtn) && !/mini-btn/.test(delBtn);
          const statusIsChip = /<span class="chip acct-state/.test(row) && !/<button[^>]*>نشط</.test(row);
          const off = sb.KTTeamUI.accountRow({ userId: 'u4', role: 'servant', name: 'خادم', email: 's@x', servantId: 's4', active: false }, 'u-me');
          const offIsState = /acct-state is-off/.test(off) && /data-enable/.test(off) && !/data-disable/.test(off);
          return { ok: mini === 1 && buttons === 4 && delIsLink && statusIsChip && offIsState, detail: JSON.stringify({ mini, buttons, delIsLink, statusIsChip, offIsState }) };
        });

        r.check('I316', 'the scanner buzzes once when a card is first read and stays silent on a repeat scan, while the repeat stays visible on screen', () => {
          /* طلبه ٢٣:٤٥: نفس الكارت بيتقرأ تاني فالموبايل بيفضل يهتز. الحضور نفسه صح
             (بيتعدّ مرة واحدة) — اللي غلط إن الإحساس بيتكرر. الفحص بيشغّل feedback الحقيقية
             بنافيغيتور مزيّف وبيعدّ الاهتزازات لكل نوع نتيجة. */
          const src = read('qr-attendance.js');
          const start = src.indexOf('let actx = null;');
          const end = src.indexOf('/* ---------- شاشة المسح ---------- */');
          const slice = src.slice(start, end);
          const calls = [];
          const sb = makeSandbox({
            navigator: { vibrate: p => { calls.push(p); return true; } },
            AudioContext: function () { this.state = 'running'; this.currentTime = 0; this.resume = () => {}; this.destination = {}; this.createOscillator = () => ({ type: '', frequency: { value: 0 }, connect() {}, start() {}, stop() {} }); this.createGain = () => ({ gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }); },
            console,
          });
          let api = null;
          try {
            api = new Function('root', 'navigator', 'AudioContext', slice + '\n return { feedback, buzz };')(sb, sb.navigator, sb.AudioContext);
          } catch (e) { return { ok: false, detail: 'feedback slice no longer evaluates: ' + String(e && e.message) }; }
          if (!api || typeof api.feedback !== 'function') return { ok: false, detail: 'no feedback function in the slice' };
          api.feedback('ok');
          const afterFirst = calls.length;
          api.feedback('dup');
          const afterDup = calls.length;
          api.feedback('tdup');
          const afterTeamDup = calls.length;
          api.feedback('refused');
          const afterErr = calls.length;
          /* والمكرر لسه بيظهر: الشاشة بترسم أيقونة المكرر، والقايمة بتسجّله بعلامة dup */
          const dupIcon = /ICON_DUP/.test(src) && /kind === 'dup'/.test(src);
          const recentMarked = /dup: res\.kind === 'dup' \|\| res\.kind === 'tdup'/.test(src);
          const stillListed = /S\.recent\.unshift\(\{ id: res\.student\.id, name: res\.student\.name, dup:/.test(src);
          /* والأصوات مش موجودة في مسار الحضور اليدوي ولا في مسار الغياب المسجَّل بالمسح */
          const manualSilent = !/vibrate|buzz\(/.test(read('attendance.js'));
          return { ok: afterFirst === 1 && afterDup === 1 && afterTeamDup === 1 && afterErr === 2 && dupIcon && recentMarked && stillListed && manualSilent,
            detail: JSON.stringify({ afterFirst, afterDup, afterTeamDup, afterErr, dupIcon, recentMarked, stillListed, manualSilent }) };
        });

        r.check('I290', 'the promotion lives in الإعدادات as an admin-only card, not in the nav, and the view is still reachable at its own address', () => {
          /* طلبه ٢٤ ديسمبر: «ترقية السنة» بتتستخدم مرة في السنة، فمكانها بطاقة في الإعدادات
             مش بند تنقل. الشاشة نفسها ما اتغيّرتش، والرابط #view=promotion لسه شغال. */
          const app = read('app.js');
          const html = read('index.html');
          const sw = read('service-worker.js');
          const inViews = /VALID_VIEWS=new Set\(\[[^\]]*'promotion'/.test(app) && /promotion:\(\)=>\{if\(window\.KTPromotionUI\)/.test(app);
          const view = /<section class="view" id="promotionView">/.test(html);
          /* مفيش بند تنقل في الشريط الجانبي ولا في ورقة «المزيد» */
          const noSideItem = !/class="nav-item side-item admin-only" data-view="promotion"/.test(html);
          const noSheetItem = !/class="sheet-item admin-only" data-view="promotion"/.test(html);
          /* وبطاقة في الإعدادات، للأمين بس، بتفتح نفس العرض */
          const card = /<div class="panel settings-card admin-only" id="promotionCard">/.test(html)
            && /id="openPromotionBtn" data-view="promotion"/.test(html)
            && /<h3>ترقية السنة<\/h3>/.test(html);
          /* والبطاقة جوه شاشة الإعدادات نفسها، مش برّاها */
          /* الإعدادات فيها <section> جوّاها (مركز البيانات)، فحدّها مش أول </section>:
             بنقارن ببداية شاشة الترقية نفسها، وهي الشاشة اللي بعدها في المستند. */
          const insideSettings = (() => {
            const a = html.indexOf('<section class="view" id="settingsView">');
            /* شاشة الترقية بتيجي *قبل* الإعدادات في المستند، فحدّ الإعدادات هو آخر
               </section> قبل </main> (الإعدادات آخر شاشة). */
            const b = html.indexOf('</main>', a);
            const i = html.indexOf('id="promotionCard"');
            return a >= 0 && b > a && i > a && i < b;
          })();
          /* والرابط القديم بيفضل يفتح: العرض موجود في VALID_VIEWS (الراوتر بيقرا منه) */
          const hashRoute = /const value=params\.get\('view'\) \|\| raw;\s*\n\s*if\(VALID_VIEWS\.has\(value\)\)/.test(app);
          /* من B2 الملفين بيتحمّلوا مع الشاشة (lazy.js) مش مع فتح التطبيق:
             المطلوب إنهم في خريطة الشاشة، ومش في index.html ولا في التثبيت المسبق.
             لو رجعوا للصفحة أو للـ SHELL يبقى التقسيم اتكسر من غير ما حد ياخد باله. */
          const lazySrc = read('lazy.js');
          const inMap = /promotion:\s*\[[^\]]*promotion-service\.js[^\]]*promotion-ui\.js/.test(lazySrc);
          const scripts = inMap && !/promotion-service\.js/.test(html) && !/promotion-ui\.js/.test(html);
          /* الفحص كان بيقرا الملف كله: أي ذكر للأسماء في العامل كان بيتحسب «مثبَّت مسبقًا».
             من 2.11.64 الأسماء موجودة في VIEW_FILES (قايمة الملفات المسموح تخزينها وقت
             الطلب) — وهي مش تثبيت مسبق. المطلوب هو إنهم مش في SHELL. */
          const shellBlock = /const SHELL = \[([\s\S]*?)\];/.exec(sw);
          const shellSrc = shellBlock ? shellBlock[1] : sw;
          const precached = !/'(\.\/)?promotion-(service|ui)\.js'/.test(shellSrc);
          return { ok: inViews && view && noSideItem && noSheetItem && card && insideSettings && hashRoute && scripts && precached,
            detail: JSON.stringify({ inViews, view, noSideItem, noSheetItem, card, insideSettings, hashRoute, scripts, precached }) };
        });

        r.check('I291', 'the promotion never writes a card, a QR token, a servant assignment or an attendance row', () => {
          const files = ['promotion-service.js', 'promotion-ui.js'];
          const offenders = [];
          files.forEach(f => {
            const src = read(f);
            [['qrToken', /qrToken/], ['photo', /\bphoto\b/], ['cards-render', /cards-render|KTCards/], ['servants write', /servants\.(push|splice)|servantId\s*=/], ['attendance write', /attendance\.(push|splice)/], ['direct student save', /KTData\.(commit|writeFull)/]]
              .forEach(([label, re]) => { if (re.test(src)) offenders.push(f + ':' + label); });
          });
          return { ok: offenders.length === 0, detail: JSON.stringify({ offenders }) };
        });

        r.check('I292', 'the run is one server call through kt_promote, and the preview takes the row revisions from the server rather than from this device', () => {
          const ui = read('promotion-ui.js');
          const calls = (ui.match(/KTDB\.rpc\('([a-z_]+)'/g) || []);
          const promote = calls.filter(c => c.includes("'kt_promote'")).length;
          const revs = /KTDB\.rpc\('kt_student_revs'\)/.test(ui);
          const sql = read('supabase/migrations/0021_promotion_rpc.sql');
          const fn = /create or replace function public\.kt_promote\(/.test(sql) && /create or replace function public\.kt_student_revs\(\)/.test(sql);
          const adminOnly = /kt__role\(\)/.test(sql) && /is distinct from 'admin'/.test(sql);
          return { ok: promote === 1 && revs && fn && adminOnly, detail: JSON.stringify({ calls, promote, revs, fn, adminOnly }) };
        });

        r.check('I284', 'regularity groups by the last recorded grade in the period, and that limit is written down', () => {
          const { sb, st } = mk();
          st.students = [
            { id: 'S1', name: 'كيرلس', grade: 'تانية ثانوي', active: true },
            { id: 'S2', name: 'مريم', grade: 'أولى ثانوي', active: true },
          ];
          st.meetings = [
            { id: 'M1', date: '2026-12-04', name: '١', grade: '', status: 'completed', lifecycle: 'completed', segments: [], classAssignments: [], finalSummary: { expectedIds: ['S1', 'S2'] } },
            { id: 'M2', date: '2026-12-11', name: '٢', grade: '', status: 'completed', lifecycle: 'completed', segments: [], classAssignments: [], finalSummary: { expectedIds: ['S1', 'S2'] } },
            { id: 'M3', date: '2026-12-18', name: '٣', grade: '', status: 'completed', lifecycle: 'completed', segments: [], classAssignments: [], finalSummary: { expectedIds: ['S1', 'S2'] } },
          ];
          /* S1 كان أولى في أول اجتماعين واترقّى لتانية في التالت */
          st.attendance = [
            { id: 'A1', meetingId: 'M1', studentId: 'S1', status: 'present', markedAt: '2026-12-04T18:00:00Z', grade: 'أولى ثانوي' },
            { id: 'A2', meetingId: 'M2', studentId: 'S1', status: 'present', markedAt: '2026-12-11T18:00:00Z', grade: 'أولى ثانوي' },
            { id: 'A3', meetingId: 'M3', studentId: 'S1', status: 'present', markedAt: '2026-12-18T18:00:00Z', grade: 'تانية ثانوي' },
            { id: 'A4', meetingId: 'M1', studentId: 'S2', status: 'absent', markedAt: '2026-12-04T18:00:00Z', grade: 'أولى ثانوي' },
            { id: 'A5', meetingId: 'M2', studentId: 'S2', status: 'present', markedAt: '2026-12-11T18:00:00Z', grade: 'أولى ثانوي' },
          ];
          const reg = sb.KTMeeting.regularity(st, { mode: 'range', from: '2026-12-01', to: '2026-12-31' });
          const row = reg.rows.find(x => x.student.id === 'S1');
          const by = Object.fromEntries(reg.byGrade.map(g => [g.key, g]));
          /* القاعدة المقبولة (٢٤ ديسمبر): التجميع بآخر صف مسجَّل، فاللي اترقّى في نص الفترة
             بيتحسب على صفه الجديد بكل حضوره — والمجاميع الكلية لسه بتجمع صح. */
          const totalPresents = reg.rows.reduce((a, r) => a + r.present, 0);
          const sumPresents = reg.byGrade.reduce((a, g) => a + g.present, 0);
          const groupsOk = row.grade === 'تانية ثانوي' && !!by['تانية ثانوي'] && by['تانية ثانوي'].present === 3 &&
            !!by['أولى ثانوي'] && by['أولى ثانوي'].students === 1 && sumPresents === totalPresents;
          /* والحدّ مكتوب جوه بند الثابت نفسه، مش مسكوت عنه ولا مذكور في مكان تاني */
          const docs = read('docs/INVARIANTS.md');
          const sliceOf = (from, to) => { const i = docs.indexOf(from); const j = to ? docs.indexOf(to, i + 1) : -1; return i < 0 ? '' : docs.slice(i, j > i ? j : i + 1600); };
          const i18b = sliceOf('**I18b', '**I19');
          const i18a = sliceOf('**I18a', '**I18b');
          const stated = /last recorded meeting/.test(i18b) && /current grade/.test(i18b) && /fill-blank/.test(i18a);
          return { ok: groupsOk && stated, detail: JSON.stringify({ rowGrade: row.grade, byGrade: reg.byGrade.map(g => [g.key, g.students, g.present, g.analyzed]), totalPresents, sumPresents, stated }) };
        });
      }

      /* ============================================================ معاينة التقرير قبل التنزيل
         زر «تقرير PDF» في الجولة كان بينزّل الملف على طول. المطلوب: يفتح العارض
         (نفس مسار باقي التقارير) والتنزيل من جواه. الفحص بيقرا مصدر الشاشة نفسه
         ويتأكد إن نداء المعاينة قبل مسار التنزيل، وإن المسار القديم باقي كاحتياطي. */
      r.check('I279', 'the round report button opens the PDF preview instead of downloading straight away, and the direct download stays only as a fallback', () => {
        const src = read('rounds-ui.js');
        const i = src.indexOf('function pdf(r)');
        const body = i < 0 ? '' : src.slice(i, src.indexOf('\n  }', i));
        const atPreview = body.indexOf('showPdfPreview');
        const atDownload = body.indexOf('a.download');
        const guard = body.indexOf('guardExport');
        return {
          ok: i >= 0 && atPreview > 0 && atDownload > atPreview && guard >= 0 && guard < atPreview,
          detail: JSON.stringify({ found: i >= 0, guard, atPreview, atDownload, body: body.slice(0, 0) }),
        };
      });

  /* ================================ التطبيع الحقيقي للتطبيق (I371)
     `migrate` في app.js هو اللي بيطبّع الصفوف عند الترحيل من البيانات القديمة، وتعليق
     contacts.js بيوعد إن الترحيل «آمن للتكرار». الفحص بيقرا الدالة من app.js نفسها
     (مش نسخة منها) ويشغّلها على صف بشكل السيرفر، وبعدها على الصف اللي رجع — دورة
     حفظ وفتح تاني. النطاق: فرع المخدومين. باقي المخازن (اجتماعات/خدام/إعدادات)
     متستبة بـstubs في الفحص، فأي ترتيب فيها مش مغطّى هنا. */
  {
    const runA = async (id, label, fn) => {
      let ok = false, detail = '';
      try { const res = await fn(); if (res && typeof res === 'object') { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
      r.results.push({ id, label, ok, detail });
      return ok;
    };
    const extractFn = (src, name) => {
      const at = src.indexOf('function ' + name + '(');
      if (at < 0) return null;
      let depth = 0;
      for (let j = src.indexOf('{', at); j < src.length; j++) {
        if (src[j] === '{') depth++;
        else if (src[j] === '}') { depth--; if (!depth) return src.slice(at, j + 1); }
      }
      return null;
    };
    const mkMigrate = () => {
      const app = read('app.js');
      const fn = extractFn(app, 'migrate');
      const g = /const GENDERS\s*=\s*(\[[^\]]*\])/.exec(app);
      if (!fn || !g) return { error: 'migrate or GENDERS not found in app.js' };
      const sb = makeSandbox({});
      sb.toast = () => {};
      load(sb, 'contacts.js');
      sb.GENDERS = JSON.parse(g[1].replace(/'/g, '"'));
      sb.DATA_VERSION = 7;
      sb.uid = p => p + '-new';
      sb.today = () => '2026-12-26';
      sb.normAr = v => String(v == null ? '' : v).trim();
      sb.normSegment = x => x;
      sb.normServant = x => x;
      sb.defaultSegments = () => [];
      sb.ensureWeekly = () => false;
      sb.MEETING_STATUSES = ['upcoming', 'in_progress', 'completed', 'cancelled'];
      sb.KTMeeting = { ensureLifecycle: () => false };
      sb.KTBirthday = { normalizeSettings: () => false };
      vm.runInContext(fn, sb.__ctx);
      return { sb, fnBytes: fn.length };
    };

    await runA('I371', 'the app\'s own normaliser leaves an already-normalised row byte-identical on a second pass, and still migrates a legacy row once', async () => {
      const m = mkMigrate();
      if (m.error) return { ok: false, detail: m.error };
      const sb = m.sb;
      const state = over => ({ students: [], meetings: [], servants: [], attendance: [], auditLog: [], outreach: [], settings: {}, ...over });
      const row = () => ({
        id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', active: true, contactSchema: 1,
        phone: '01228346688', phoneOwner: 'الأم', whatsappNumber: '', contactNumber: '01228346688', sameWhatsappContact: false,
        additionalPhones: [{ id: 'P-1', notes: 'مُرحَّل', number: '01228346688', ownerType: 'الأم', relationship: 'والدة المخدوم' }],
      });
      /* النداء التاني على نفس الصف اللي اتكتب، مش على نسخة جديدة: ده اللي بيحصل
         بين حفظ وفتح تاني. تكرار بيغيّر الصف في كل نداء بيظهر هنا، مش في مقارنة نسختين. */
      const pass1 = sb.migrate(state({ students: [row()] }), { initial: null });
      const pass2 = sb.migrate(state({ students: [JSON.parse(JSON.stringify(pass1.students[0]))] }), { initial: null });
      const j1 = JSON.stringify(pass1.students[0]), j2 = JSON.stringify(pass2.students[0]);
      const legacy = { id: 'S2', name: 'مريم', grade: 'أولى ثانوي', phone: '01000000002', phoneOwner: 'المخدوم' };
      const lm1 = sb.migrate(state({ students: [legacy] }), { initial: null }).students[0];
      const lm2 = sb.migrate(state({ students: [JSON.parse(JSON.stringify(lm1))] }), { initial: null }).students[0];
      return {
        ok: j1 === j2 && lm1.contactSchema === 1 && lm1.whatsappNumber === '01000000002'
          && JSON.stringify(lm1) === JSON.stringify(lm2),
        detail: JSON.stringify({ sameTwoPasses: j1 === j2, apKeys: Object.keys((pass1.students[0].additionalPhones || [{}])[0]).join(','), legacySchema: lm1.contactSchema, legacyStable: JSON.stringify(lm1) === JSON.stringify(lm2), fnBytes: m.fnBytes }),
      };
    });
  }

  /* ================================ إقفال جولة فشل حفظه (I374)
     لو الحفظ فشل، الجولة ترجع مفتوحة — والبنود المعلّقة لازم ترجع لمكانها هي كمان.
     قبل كده كانت بتفضل شايلة معرّف الجولة الجديدة اللي اتشالت، فتبقى بنود معلّقة
     على جولة مش موجودة. */
  {
    const runA = async (id, label, fn) => {
      let ok = false, detail = '';
      try { const res = await fn(); if (res && typeof res === 'object') { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
      r.results.push({ id, label, ok, detail });
      return ok;
    };
    const mk = (withTarget) => {
      const state = {
        rounds: withTarget
          ? [{ id: 'R1', name: 'جولة أولى', from: '2026-12-01', to: '2026-12-15', status: 'open' },
             { id: 'R2', name: 'جولة تانية', from: '2026-12-20', to: '2027-01-03', status: 'open' }]
          : [{ id: 'R1', name: 'جولة أولى', from: '2026-12-01', to: '2026-12-15', status: 'open' }],
        roundItems: [
          { id: 'RI1', roundId: 'R1', servantId: 'V1', studentId: 'S1', status: 'pending' },
          { id: 'RI2', roundId: 'R1', servantId: 'V1', studentId: 'S2', status: 'visited', method: 'call' },
          { id: 'RI3', roundId: 'R1', servantId: 'V1', studentId: 'S3', status: 'pending' },
        ],
        students: [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', gender: 'ولد', active: true }],
        servants: [{ id: 'V1', name: 'خادم أول', active: true }], settings: {},
      };
      const toasts = [];
      const sb = makeSandbox({
        KTData: { state, markDelete: () => {} },
        KTRole: { isAdmin: () => true, isServant: () => false, servantId: () => 'V1', get: () => ({ name: 'أمين' }) },
        askDialog: async () => true,
      });
      sb.toast = m => toasts.push(m);
      sb.trySave = () => false;
      load(sb, 'rounds-ui.js');
      return { sb, state, toasts };
    };

    await runA('I389', 'a close whose save fails leaves the round open and its pending items where they were, not pointing at a round that no longer exists', async () => {
      const m = mk();
      await m.sb.KTRoundsUI._closeRound('R1');
      const roundIds = (m.state.rounds || []).map(x => x.id);
      const r1 = (m.state.rounds || []).find(x => x.id === 'R1') || {};
      const items = (m.state.roundItems || []).map(i => ({ id: i.id, roundId: i.roundId }));
      const orphans = items.filter(i => !roundIds.includes(i.roundId));
      /* والحالة التانية: فيه جولة جاية مفتوحة، فالبنود بتتنقل ليها — ولازم ترجع لمكانها */
      const t = mk(true);
      await t.sb.KTRoundsUI._closeRound('R1');
      const tRoundIds = (t.state.rounds || []).map(x => x.id).sort();
      const tR1 = (t.state.rounds || []).find(x => x.id === 'R1') || {};
      const tItems = (t.state.roundItems || []).map(i => ({ id: i.id, roundId: i.roundId }));
      const tStrayed = tItems.filter(i => i.roundId !== 'R1');
      return {
        ok: r1.status === 'open' && roundIds.length === 1
          && items.every(i => i.roundId === 'R1') && orphans.length === 0
          && tR1.status === 'open' && tRoundIds.length === 2
          && tItems.length === 3 && tStrayed.length === 0,
        detail: JSON.stringify({ roundStatus: r1.status, roundIds, items, orphans, target: { roundStatus: tR1.status, roundIds: tRoundIds, items: tItems, strayed: tStrayed } }),
      };
    });
  }

  /* ================================ لصق سبع اختيارات بالحروف (I375)
     الحرف السابع (ز) كان مش معروف كحرف اختيار، فالسطر كله كان بيلزق في الاختيار
     السادس، وإجابة بـ«ز» كانت بتتحوّل لاختيار غلط. */
  {
    const runA = async (id, label, fn) => {
      let ok = false, detail = '';
      try { const res = await fn(); if (res && typeof res === 'object') { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
      r.results.push({ id, label, ok, detail });
      return ok;
    };
    const parse = (sb, lines) => sb.KTExamUI.parsePaste(lines.join('\n'));

    await runA('I390', 'a seventh lettered option stays its own option, and an answer letter outside the kept options asks for the answer instead of marking another one right', async () => {
      const sb = makeSandbox({ KTRole: { isAdmin: () => true, isServant: () => false, servantId: () => '', get: () => ({}) } });
      sb.toast = () => {};
      load(sb, 'exam-ui.js');
      const seven = parse(sb, ['1) سؤال بسبع اختيارات؟', 'أ- واحد', 'ب- اتنين', 'ج- تلاتة', 'د- أربعة', 'ه- خمسة', 'و- ستة', 'ز- سبعة', 'الإجابة: ز']);
      const q7 = (seven.questions || [])[0] || {};
      /* الحرف اللي اتقصّ ممكن يكون جوه كلمة في اختيار محفوظ: «ز» في «منزل»، «ح» في «واحد».
         مطابقة النص كانت بتحسب الاختيار ده صح — لازم السؤال يفضل «حدد الإجابة الصح». */
      const zaw = parse(sb, ['1) سؤال فيه ز جوه كلمة؟', 'أ- منزل', 'ب- اتنين', 'ج- تلاتة', 'د- أربعة', 'ه- خمسة', 'و- ستة', 'ز- سبعة', 'الإجابة: ز']);
      const qz = (zaw.questions || [])[0] || {};
      const hah = parse(sb, ['1) سؤال فيه ح جوه كلمة؟', 'أ- واحد', 'ب- اتنين', 'ج- تلاتة', 'د- أربعة', 'ه- خمسة', 'و- ستة', 'ح- سبعة', 'الإجابة: ح']);
      const qh = (hah.questions || [])[0] || {};
      /* الحرف بتشكيل أو تطويل (وَ، زَ، زّ، زـ) لازم يتقري حرف إجابة زي المجرد،
         والحرف الواحد ما يدخلش مطابقة جزئية جوه كلمة («ز» جوه «منزل»، «g» جوه «egg»). */
      const waw = parse(sb, ['1) سؤال عادي بستة اختيارات؟', 'أ- واحد', 'ب- اتنين', 'ج- تلاتة', 'د- أربعة', 'ه- خمسة', 'و- ستة', 'الإجابة: وَ']);
      const qw = (waw.questions || [])[0] || {};
      const zf = parse(sb, ['1) سؤال فيه ز مشددة؟', 'أ- منزل', 'ب- اتنين', 'ج- تلاتة', 'د- أربعة', 'ه- خمسة', 'و- ستة', 'الإجابة: زَ']);
      const qzf = (zf.questions || [])[0] || {};
      const g = parse(sb, ['1) سؤال بحرف لاتيني؟', 'أ- egg', 'ب- اتنين', 'ج- تلاتة', 'د- أربعة', 'ه- خمسة', 'و- ستة', 'الإجابة: g']);
      const qg = (g.questions || [])[0] || {};
      const six = parse(sb, ['1) سؤال بستة اختيارات؟', 'أ- واحد', 'ب- اتنين', 'ج- تلاتة', 'د- أربعة', 'ه- خمسة', 'و- ستة', 'الإجابة: و']);
      const q6 = (six.questions || [])[0] || {};
      return {
        ok: q7.options && q7.options.length === 6 && q7.options[5] === 'ستة'
          && q7.needsAnswer === true
          && (seven.notes || []).some(n => /أول 6/.test(n))
          && qz.options && qz.options.length === 6 && qz.options[0] === 'منزل'
          && qz.needsAnswer === true && (zaw.notes || []).some(n => /أول 6/.test(n))
          && qh.options && qh.options.length === 6 && qh.options[0] === 'واحد'
          && qh.needsAnswer === true
          && qw.options && qw.options.length === 6 && qw.correct === 5 && qw.needsAnswer === false
          && qzf.options && qzf.options.length === 6 && qzf.options[0] === 'منزل' && qzf.needsAnswer === true
          && qg.options && qg.options.length === 6 && qg.options[0] === 'egg' && qg.needsAnswer === true
          && q6.options && q6.options.length === 6 && q6.correct === 5 && q6.needsAnswer === false,
        detail: JSON.stringify({ seven: { o: q7.options, c: q7.correct, na: q7.needsAnswer, notes: seven.notes }, zaw: { c: qz.correct, na: qz.needsAnswer }, hah: { c: qh.correct, na: qh.needsAnswer }, waw: { c: qw.correct, na: qw.needsAnswer }, zf: { c: qzf.correct, na: qzf.needsAnswer }, g: { c: qg.correct, na: qg.needsAnswer }, six: { c: q6.correct, na: q6.needsAnswer } }),
      };
    });
  }

  /* ================================ إشعار البدء بعد حفظ التوزيع (I376)
     «حفظ التوزيع» بيكلّف مخدومين حقيقيين لخدامين، فلازم يبعت إشعار البدء زي «توزيع
     بالتساوي» — بس بعد حفظ ناجح. و«املأ الوحدة» كان بيبعت الإشعار في فرع الفشل كمان. */
  {
    const runA = async (id, label, fn) => {
      let ok = false, detail = '';
      try { const res = await fn(); if (res && typeof res === 'object') { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
      r.results.push({ id, label, ok, detail });
      return ok;
    };
    const mk = saveOk => {
      const state = {
        rounds: [{ id: 'R1', name: 'جولة أولى', from: '2026-12-01', to: '2026-12-15', status: 'open' }],
        roundItems: [], students: [{ id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', gender: 'ولد', active: true }],
        servants: [{ id: 'V1', name: 'خادم أول', active: true }], settings: {},
      };
      const rpcs = [];
      const sb = makeSandbox({
        KTData: { state, markDelete: () => {} },
        KTDB: { rpc: async (name, args) => { rpcs.push({ name, args }); return { ok: true }; } },
        KTRole: { isAdmin: () => true, isServant: () => false, servantId: () => 'V1', get: () => ({ name: 'أمين' }) },
      });
      sb.toast = () => {};
      sb.trySave = () => saveOk;
      const unitSel = { value: 'V1', dataset: { rdUnitSv: 'أولى ثانوي|ولد' } };
      sb.document.querySelectorAll = sel => (sel === '[data-rd-unit-sv]' ? [unitSel] : []);
      load(sb, 'rounds-ui.js');
      return { sb, state, rpcs };
    };

    await runA('I391', 'the bulk assignment save notifies only after it saved, and a unit fill whose save failed notifies nobody', async () => {
      const okCase = mk(true);
      try { okCase.sb.KTRoundsUI.open('R1'); } catch (_) { }
      await okCase.sb.KTRoundsUI.saveAssignments();
      const okRpcs = okCase.rpcs.filter(x => x.name === 'kt_round_notify').length;
      const badCase = mk(false);
      try { badCase.sb.KTRoundsUI.open('R1'); } catch (_) { }
      await badCase.sb.KTRoundsUI.saveAssignments();
      const badRpcs = badCase.rpcs.filter(x => x.name === 'kt_round_notify').length;
      const fillFail = mk(false);
      fillFail.sb.document.querySelector = sel => (/data-rd-unit-sv/.test(String(sel)) ? { value: 'V1' } : null);
      try { fillFail.sb.KTRoundsUI.open('R1'); } catch (_) { }
      await fillFail.sb.KTRoundsUI.fillUnit('أولى ثانوي|ولد');
      const fillFailRpcs = fillFail.rpcs.filter(x => x.name === 'kt_round_notify').length;
      const fillOk = mk(true);
      fillOk.sb.document.querySelector = sel => (/data-rd-unit-sv/.test(String(sel)) ? { value: 'V1' } : null);
      try { fillOk.sb.KTRoundsUI.open('R1'); } catch (_) { }
      await fillOk.sb.KTRoundsUI.fillUnit('أولى ثانوي|ولد');
      const fillOkRpcs = fillOk.rpcs.filter(x => x.name === 'kt_round_notify').length;
      return {
        ok: okRpcs === 1 && badRpcs === 0 && fillFailRpcs === 0 && fillOkRpcs === 1,
        detail: JSON.stringify({ okRpcs, badRpcs, fillFailRpcs, fillOkRpcs }),
      };
    });
  }
  /* I441: the restore's own post-write check has to be driven by the REAL replaceAll.
     Every other restore rig here stubs replaceAll, and that is how a successful restore came to
     be announced as failed (Muse, 27 Dec, on 23aeedb): the real replaceAll keeps the device log
     and appends the restore line, then compared that log against the file's own log exactly. The
     fake below is IndexedDB only — data-service and backup-service are the real files. */
  await run('I441', 'a restore through the real replaceAll verifies, and a restore line that never landed is refused', async () => {
    const seed = {
      servants: [{ id: 'V1', name: 'خادم', active: true }],
      students: [{ id: 'S1', name: 'كيرلس', grade: 'تانية ثانوي', active: true }],
      auditLog: [{ id: 'AU-old-1', eventType: 'login', timestamp: '2026-12-19T10:00:00.000Z', actor: 'خادم' }],
    };
    const parsed = {
      ok: true, kind: 'v1',
      data: { servants: [], students: [], meetings: [], attendance: [], auditLog: [], outreach: [], rounds: [], roundItems: [], settings: {} },
      info: { backupSchemaVersion: 3, appVersion: '2.11.60', createdAt: '2026-12-27T10:00:00.000Z', dataVersion: 1, digests: null },
      counts: { servants: 0, students: 0, meetings: 0, attendance: 0, distributions: 0, auditLog: 0, outreach: 0, rounds: 0, roundItems: 0, settings: 0 },
      present: {},
    };
    const env = dropLogPut => {
      const db = makeFakeDB(seed);
      if (dropLogPut) {
        const rows = db.tables.auditLog;
        db.tables.auditLog = new Proxy(rows, {
          get(t, p) {
            if (p === 'push') return () => t.length;      /* the log write that never lands */
            const v = Reflect.get(t, p);
            return typeof v === 'function' ? v.bind(t) : v;
          },
        });
      }
      const sb = makeSandbox({ KTDB: db.DB, migrate: d => d });
      load(sb, 'data-service.js');
      load(sb, 'backup-service.js');
      return { sb, B: sb.KTBackup, db };
    };

    const good = env(false);
    let res = null, err = null;
    try { res = await good.B.restore(parsed, { fileName: 'rig.json' }); } catch (e) { err = e; }
    const ids = good.db.tables.auditLog.map(r => r.id);
    const completes = !err && !!res && res.verified === true
      && ids.includes('AU-old-1') && ids.filter(x => String(x).startsWith('AU-restore-')).length === 1;

    const dropped = env(true);
    let err2 = '';
    try { await dropped.B.restore(parsed, { fileName: 'rig.json' }); } catch (e) { err2 = String(e && e.message); }
    const ids2 = dropped.db.tables.auditLog.map(r => r.id);
    const refused = /فشلت الاستعادة/.test(err2) && /سطر مفقود/.test(err2)
      && !ids2.some(x => String(x).startsWith('AU-restore-'));

    return {
      ok: completes && refused,
      detail: JSON.stringify({ verified: res && res.verified, restoreErr: err && String(err.message).slice(0, 140), log: ids, dropErr: err2.slice(0, 140), logAfterDrop: ids2 }),
    };
  });

      return r;
    })();
  }




}
