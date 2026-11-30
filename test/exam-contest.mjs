/* اختبار ربط الامتحان بالمسابقة + اللصق الذكي من الواجهة (بموك للسيرفر): node test/exam-contest.mjs */
import { chromium } from 'playwright-core';
import { readFileSync, mkdirSync } from 'fs';
const B = new URL('..', import.meta.url).pathname;
let bad = 0; const ck = (l, c, x = '') => { console.log(c ? 'ok    ' : '!!! FAIL', l, c ? '' : x); if (!c) bad++; };
const OUT = '/tmp/ec-shots'; mkdirSync(OUT, { recursive: true });
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'ar-EG' });
const page = await ctx.newPage();
page.on('pageerror', e => { console.log('PAGEERR', e.message); bad++; });
const sprite = /<svg xmlns[^>]*><defs>[\s\S]*?<\/defs><\/svg>/.exec(readFileSync(B + 'index.html', 'utf8'))[0];
const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>${sprite}<button id="examsBtn"></button><div id="toast"></div><div id="contestsRoot" style="padding:10px"></div></body></html>`;
await page.route('http://t.test/**', r => r.fulfill({ contentType: 'text/html', body: html }));
await page.goto('http://t.test/');
for (const f of ['style.css', 'design-system.css', 'redesign.css', 'contest.css', 'exam.css']) await page.addStyleTag({ path: B + f }).catch(() => {});
await page.evaluate(() => {
  window.esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  window.toast = m => { window.__toast = m; };
  window.__saves = 0; window.__saveOk = true;
  window.trySave = async () => { window.__saves++; return window.__saveOk; };
  let n = 0; window.uid = p => p + '-t' + (++n);
  window.askDialog = async () => true;
  window.askForm = async () => null;
  window.KTRole = { isAdmin: () => true };
  window.KTMeeting = { recordsOf: () => new Map(), expectedStudents: () => [] };
  window.KTFace = { photoImg: () => null };
  window.KTData = { state: { meetings: [], students: [
    { id: 'S1', name: 'مينا عادل فؤاد', grade: 'تانية ثانوي', active: true },
    { id: 'S2', name: 'مريم مجدي', grade: 'تانية ثانوي', active: true },
    { id: 'S3', name: 'كيرلس صفوت', grade: 'تالتة ثانوي', active: true }],
    settings: { exams: [], contests: [] } } };
  window.__attempts = [];
  window.KTDB = { examResults: async () => ({ attempts: JSON.parse(JSON.stringify(window.__attempts)) }), examAnswers: async () => ({}), examReset: async () => {} };
});
for (const f of ['contest-service.js', 'contest-cert.js', 'contest-ui.js', 'exam-ui.js']) await page.addScriptTag({ path: B + f });
await page.evaluate(() => {
  const st = KTData.state;
  const c1 = KTContest.create({ name: 'مسابقة إنجيل مرقس', from: '2026-11-26', to: '2026-12-26' });
  const c2 = KTContest.create({ name: 'مسابقة الصيف', from: '2027-06-01', to: '2027-07-01' });
  st.settings.contests = [c1, c2]; window.__c1 = c1.id; window.__c2 = c2.id;
});

/* ---- 1) شاشة البناء: المسابقة اللي في نفس الفترة بس بتظهر ---- */
await page.evaluate(() => window.KTExamUI.open());
await page.click('#exmNew'); await page.waitForSelector('#exmSave');
let ct = await page.evaluate(() => document.getElementById('exmCt').innerText);
ck('المسابقة اللي في نفس الفترة ظاهرة', ct.includes('مسابقة إنجيل مرقس'), ct);
ck('المسابقة بره الفترة مش ظاهرة', !ct.includes('مسابقة الصيف'), ct);
ck('الاختيار الافتراضي «لا»', await page.evaluate(() => document.querySelector('input[name="exmCt"][value=""]').checked));
await page.evaluate(() => { const o = document.getElementById('exfOpen'); o.value = '2028-01-01'; o.dispatchEvent(new Event('change', { bubbles: true })); const c = document.getElementById('exfClose'); c.value = '2028-01-05'; c.dispatchEvent(new Event('change', { bubbles: true })); });
ct = await page.evaluate(() => document.getElementById('exmCt').innerText);
ck('فترة من غير مسابقات: رسالة توضح مفيش مسابقة', ct.includes('مفيش مسابقة في نفس فترة الامتحان'), ct);
await page.evaluate(() => { const o = document.getElementById('exfOpen'); o.value = '2026-11-30'; o.dispatchEvent(new Event('change', { bubbles: true })); const c = document.getElementById('exfClose'); c.value = '2026-12-06'; c.dispatchEvent(new Event('change', { bubbles: true })); });

/* ---- 2) اللصق الذكي من الواجهة ---- */
await page.fill('#exfTitle', 'امتحان إنجيل مرقس — الإصحاح الأول');
await page.click('#exmPasteBtn');
await page.waitForSelector('#exmPasteTxt');
const PASTE = `1) اختار الكلمة المختلفة:
أ- تفاحة
ب- موزة
ج- كرسي
الصح: ج، كرسي

2) كم حرف في كلمة «نور»؟
أ- حرفين
ب- 3 حروف
ج- 4 حروف
الصح: ب

3) صح ولا غلط: كلمة «باب» بتبدأ وبتنتهي بنفس الحرف.
الصح: صح

4) سؤال من غير إجابة؟
أ- واحد
ب- اتنين`;
await page.fill('#exmPasteTxt', PASTE);
await page.click('#exmPasteGo');
await page.waitForSelector('.exm-pv');
const pv = await page.evaluate(() => document.querySelector('.exm-pv').innerText);
ck('المعاينة: اتفهم 4 أسئلة + تحذير على واحد', pv.includes('اتفهم 4 سؤال') && pv.includes('1 محتاج تحدد'), pv.slice(0, 80));
await page.locator('#examDialog').screenshot({ path: OUT + '/p1-paste-preview.png' });
/* الحفظ والنص لسه ملصوق (ما اتضافش) بيتمنع */
await page.click('#exmSave');
await page.waitForSelector('#exmErr:not([hidden])');
ck('الحفظ بيتمنع لو فيه نص ملصوق لسه ما اتضافش', (await page.evaluate(() => document.getElementById('exmErr').textContent)).includes('لسه ما اتضافش'));
await page.click('#exmPasteAdd');
await page.waitForSelector('.exm-q');
const qn = await page.evaluate(() => document.querySelectorAll('.exm-q').length);
ck('اتضافوا 4 أسئلة (والسؤال الفاضي الأصلي اتشال)', qn === 4, String(qn));
const f0 = await page.evaluate(() => { const q = document.querySelectorAll('.exm-q'); return { t: q[0].querySelector('[data-f="text"]').value, o: [...q[0].querySelectorAll('[data-opt]')].map(i => i.value).join('|'), c: q[0].querySelector('input[data-correct]:checked') && q[0].querySelector('input[data-correct]:checked').dataset.correct, tf: q[2].querySelector('[data-f="type"]').value }; });
ck('الحقول اتملت: نص + اختيارات + الإجابة الصح', f0.t === 'اختار الكلمة المختلفة:' && f0.o === 'تفاحة|موزة|كرسي' && f0.c === '2' && f0.tf === 'tf', JSON.stringify(f0));
ck('رسالة الإضافة بتقول واحد محتاج تحديد', (await page.evaluate(() => document.querySelector('.exm-ok').textContent)).includes('محتاج تحدد'));
ck('سؤال 4 معلّم محتاج إجابة ومفيش دايرة متعلّمة', await page.evaluate(() => { const q = document.querySelectorAll('.exm-q')[3]; return !!q.querySelector('.exm-need') && !q.querySelector('input[data-correct]:checked'); }));
await page.click('#exmSave');
await page.waitForSelector('#exmErr:not([hidden])');
ck('الحفظ بيتمنع لحد ما تتحدد الإجابة', (await page.evaluate(() => document.getElementById('exmErr').textContent)).includes('حدد الإجابة الصح للسؤال رقم 4'));
await page.evaluate(() => document.querySelectorAll('.exm-q')[3].querySelector('input[data-correct="1"]').click());
ck('اختيار الإجابة بيشيل التحذير', await page.evaluate(() => !document.querySelectorAll('.exm-q')[3].querySelector('.exm-need')));
ck('اللصق اتحفظ في المسودة (النص اتمسح بعد الإضافة)', await page.evaluate(() => Object.keys(localStorage).some(k => k.startsWith('kt_exam_draft_'))));

/* ---- 3) ضم لمسابقة + حفظ ---- */
await page.evaluate(() => document.getElementById('exmCt').scrollIntoView({ block: 'center' }));
await page.click('input[name="exmCt"]:not([value=""])');
await page.waitForSelector('#exfCtPts');
await page.fill('#exfCtPts', '20');
const hint = await page.evaluate(() => document.getElementById('exfCtHint').textContent);
ck('مثال النقط بيتحسب (3 من 4 = 15 من 20)', hint.includes('جاب 2 من 4') && hint.includes('10 نقطة من 20'), hint);
await page.locator('#examDialog').screenshot({ path: OUT + '/p2-contest-option.png' });
await page.evaluate(() => document.getElementById('exmSave').scrollIntoView({ block: 'center' }));
await page.click('#exmSave');
await page.waitForSelector('.exm-ok', { timeout: 4000 });
const flash = await page.evaluate(() => document.querySelector('.exm-ok').textContent);
ck('رسالة النجاح بتذكر المسابقة', flash.includes('مسابقة إنجيل مرقس') && flash.includes('20'), flash);
const S = await page.evaluate(() => { const st = KTData.state, e = st.settings.exams[0], c = st.settings.contests[0]; return { keys: Object.keys(e).join(), types: e.questions.map(q => q.type).join(), need: e.questions.some(q => 'needsAnswer' in q), ent: c.exams.map(x => ({ id: x.id, examId: x.examId, online: x.online, max: x.max, points: x.points, name: x.name })), c2: st.settings.contests[1].exams.length, eid: e.id }; });
ck('الامتحان اتحفظ من غير حقول الربط/اللصق', !/contestId|contestPoints|paste/.test(S.keys) && !S.need, S.keys);
ck('الأسئلة اتحفظت مرتبة: اختيار الأول وبعدين صح/غلط', S.types === 'mcq,mcq,mcq,tf', S.types);
ck('الامتحان بقى اختبار أونلاين في المسابقة (4 درجات، 20 نقطة)', S.ent.length === 1 && S.ent[0].online && S.ent[0].examId === S.eid && S.ent[0].max === 4 && S.ent[0].points === 20, JSON.stringify(S.ent));
ck('المسابقة التانية ما اتلمستش', S.c2 === 0);
ck('المسودة اتمسحت بعد الحفظ', await page.evaluate(() => !Object.keys(localStorage).some(k => k.startsWith('kt_exam_draft_'))));
ck('الامتحان في القايمة عليه علامة المسابقة', (await page.evaluate(() => document.getElementById('exmBody').innerText)).includes('مسابقة: مسابقة إنجيل مرقس'));
await page.locator('#examDialog').screenshot({ path: OUT + '/p3-exams-list-linked.png' });

/* ---- 4) المسابقة: السحب التلقائي للدرجات + نفس حساب الاختبارات العادية ---- */
await page.evaluate(() => { document.getElementById('examDialog').close(); });
await page.evaluate(({}) => {
  const e = KTData.state.settings.exams[0];
  window.__attempts = [
    { id: 'a1', studentId: 'S1', submittedAt: '2026-12-01T10:00:00Z', score: 3, max: 4 },
    { id: 'a2', studentId: 'S2', submittedAt: '2026-12-01T10:05:00Z', score: 4, max: 4 },
    { id: 'a3', studentId: 'S3', submittedAt: null, score: null, max: null }];
}, {});
await page.evaluate(() => { const st = KTData.state; KTContestUI._state.mode = 'detail'; KTContestUI._state.cid = window.__c1; KTContestUI._state.tab = 'exams'; KTContestUI.render(); });
const before = await page.evaluate(() => window.__saves);
await page.evaluate(() => KTContestUI.syncOnline(KTData.state.settings.contests[0], true));
await page.waitForTimeout(200);
const R = await page.evaluate(() => { const c = KTData.state.settings.contests[0]; const r = KTContest.compute(c, KTData.state); return { rows: r.rows.map(x => x.student.id + ':' + x.exam + '/' + x.total + '#' + x.rank), scores: JSON.stringify(c.scores[c.exams[0].id]), saves: window.__saves }; });
ck('الدرجات اتسحبت: اللي سلّم بس (مينا 3، مريم 4، كيرلس لسه)', R.scores === '{"S1":3,"S2":4}', R.scores);
ck('النقط بنفس معادلة الاختبارات: 3/4×20=15، 4/4×20=20', R.rows.includes('S1:15/15#2') && R.rows.includes('S2:20/20#1') && R.rows.includes('S3:0/0#3'), R.rows.join(' '));
ck('المزامنة اتحفظت (trySave)', R.saves === before + 1, before + '->' + R.saves);
/* نفس النتيجة لو الاختبار اتسجل يدوي بنفس الأرقام */
const eq = await page.evaluate(() => { const c = KTContest.create({ name: 'x', from: '2026-11-26', to: '2026-12-26' }); c.exams = [{ id: 'm', name: 'يدوي', max: 4, points: 20 }]; c.scores = { m: { S1: 3, S2: 4 } }; return KTContest.compute(c, KTData.state).rows.map(x => x.student.id + ':' + x.exam).join(); });
ck('نفس النتيجة بالظبط لو اتدخل كاختبار عادي', eq.includes('S1:15') && eq.includes('S2:20'), eq);
await page.screenshot({ path: OUT + '/c1-contest-exams-tab.png', fullPage: true });
let ctx1 = await page.evaluate(() => document.getElementById('contestsRoot').innerText);
ck('تاب الاختبارات: علامة «امتحان أونلاين» وعدد اللي سلّم', ctx1.includes('امتحان أونلاين') && ctx1.includes('سلّم 2 من 3') && ctx1.includes('تحديث الدرجات') && !ctx1.includes('إدخال الدرجات'), ctx1.slice(0, 300));
await page.evaluate(() => { KTContestUI._state.tab = 'rank'; KTContestUI.render(); });
await page.waitForTimeout(500);
await page.screenshot({ path: OUT + '/c2-contest-rank.png', fullPage: true });
ctx1 = await page.evaluate(() => document.getElementById('contestsRoot').innerText);
ck('الترتيب: مريم الأولى 20 نقطة', /مريم مجدي[\s\S]*20/.test(ctx1));

/* درجات بتتحدّث: إعادة محاولة مريم (اتشالت من السيرفر) + سلّم كيرلس */
await page.evaluate(() => { window.__attempts = [{ id: 'a1', studentId: 'S1', submittedAt: 'x', score: 3, max: 4 }, { id: 'a3', studentId: 'S3', submittedAt: 'y', score: 2, max: 4 }]; });
const rr = await page.evaluate(async () => { const r = await KTContestUI.syncOnline(KTData.state.settings.contests[0], true); const c = KTData.state.settings.contests[0]; return { ch: r.changed, s: JSON.stringify(c.scores[c.exams[0].id]) }; });
ck('إعادة محاولة بتشيل الدرجة، والتسليم الجديد بيتضاف', rr.ch && rr.s === '{"S1":3,"S3":2}', rr.s);
/* فشل السيرفر: الدرجات القديمة متتمسحش */
await page.evaluate(() => { window.KTDB.examResults = async () => { throw new Error('network'); }; });
const rf = await page.evaluate(async () => { const r = await KTContestUI.syncOnline(KTData.state.settings.contests[0], true); const c = KTContest.list(KTData.state)[0]; return { failed: r.failed, s: JSON.stringify(c.scores[c.exams[0].id]) }; });
ck('فشل السحب: الدرجات المحفوظة فاضلة زي ما هي', rf.failed && rf.s === '{"S1":3,"S3":2}', rf.s);

/* ---- 5) تعديل الامتحان: الربط ظاهر ومتعلّم، وفكه بيشيله من المسابقة ---- */
await page.evaluate(() => { window.KTExamUI.open(); });
await page.waitForSelector('[data-edit]');
await page.click('[data-edit]'); await page.waitForSelector('#exmSave');
ck('تعديل: المسابقة المربوطة متعلّمة وقيمتها 20', await page.evaluate(() => { const r = document.querySelector('input[name="exmCt"]:checked'); return r && r.value !== '' && document.getElementById('exfCtPts').value === '20'; }));
await page.click('input[name="exmCt"][value=""]');
await page.click('#exmSave'); await page.waitForSelector('.exm-ok');
const un = await page.evaluate(() => { const c = KTData.state.settings.contests[0]; return c.exams.length + '|' + Object.keys(c.scores).length; });
ck('فك الربط: الاختبار ودرجاته اتشالوا من المسابقة', un === '0|0', un);
const ex2 = await page.evaluate(() => KTData.state.settings.exams.length + '|' + KTData.state.settings.exams[0].questions.length);
ck('والامتحان نفسه فاضل بأسئلته', ex2 === '1|4', ex2);

/* ---- 6) فشل الحفظ مع الربط: مفيش نجاح، المسودة فاضلة ---- */
await page.click('[data-edit]'); await page.waitForSelector('#exmSave');
await page.click('input[name="exmCt"]:not([value=""])');
await page.evaluate(() => { window.__saveOk = false; });
await page.click('#exmSave'); await page.waitForSelector('#exmErr:not([hidden])');
ck('فشل الحفظ مع الربط: رسالة فشل ومسودة محفوظة', (await page.evaluate(() => document.getElementById('exmErr').textContent)).includes('الحفظ ما تمّش') && await page.evaluate(() => Object.keys(localStorage).some(k => k.startsWith('kt_exam_draft_'))));
ck('ومفيش رسالة نجاح', await page.evaluate(() => !document.querySelector('.exm-ok')));

await b.close(); console.log(bad ? 'FAILED: ' + bad : 'ALL PASS'); process.exit(bad ? 1 : 0);
