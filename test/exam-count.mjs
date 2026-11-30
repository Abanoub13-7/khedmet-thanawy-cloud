/* اختبار: مثال الستة أسئلة من الواجهة + تغيير عدد الأسئلة بعد التسليم + إعادة/فك الربط/مزامنة مكررة: node test/exam-count.mjs */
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
const USER = `1) اختار الكلمة المختلفة:
أ- تفاحة
ب- موزة
ج- كرسي
الصح: ج، كرسي

2) كم حرف في كلمة «نور»؟
أ- حرفين
ب- 3 حروف
ج- 4 حروف
الصح: ب، 3 حروف

3) أكمل الترتيب: أ، ب، ت، …
أ- ث
ب- س
ج- م
الصح: أ، ث

4) أنهي كلمة مطابقة لكلمة «سلام»؟
أ- سالم
ب- سلام
ج- سليم
الصح: ب، سلام

5) صح ولا غلط: كلمة «باب» بتبدأ وبتنتهي بنفس الحرف.
الصح: صح

6) صح ولا غلط: الكلمتين «نور» و«نار» متطابقتين.
الصح: غلط`;
await page.evaluate(() => window.KTExamUI.open());
await page.click('#exmNew'); await page.waitForSelector('#exmSave');
await page.fill('#exfTitle', 'امتحان إنجيل مرقس — الإصحاح الأول');
await page.evaluate(() => { const o = document.getElementById('exfOpen'); o.value = '2026-11-30'; o.dispatchEvent(new Event('change', { bubbles: true })); const c = document.getElementById('exfClose'); c.value = '2026-12-06'; c.dispatchEvent(new Event('change', { bubbles: true })); });
await page.click('#exmPasteBtn'); await page.waitForSelector('#exmPasteTxt');
await page.fill('#exmPasteTxt', USER);
await page.click('#exmPasteGo'); await page.waitForSelector('.exm-pv');
const pv = await page.evaluate(() => document.querySelector('.exm-pv').innerText);
ck('معاينة مثال المستخدم: اتفهم 6 أسئلة ومفيش تحذير', pv.includes('اتفهم 6 سؤال') && !pv.includes('محتاج تحدد'), pv.slice(0, 80));
await page.locator('#examDialog').screenshot({ path: OUT + '/p4-paste-six-preview.png' });
await page.locator('.exm-pv').screenshot({ path: OUT + '/p4b-paste-six-preview-all.png' });
await page.click('#exmPasteAdd'); await page.waitForSelector('.exm-q');
ck('اتضافوا 6 أسئلة', await page.evaluate(() => document.querySelectorAll('.exm-q').length) === 6);
await page.evaluate(() => document.querySelectorAll('.exm-q')[0].scrollIntoView({ block: 'start' }));
await page.locator('#examDialog').screenshot({ path: OUT + '/p5-paste-six-added-top.png' });
await page.evaluate(() => document.querySelectorAll('.exm-q')[5].scrollIntoView({ block: 'center' }));
await page.locator('#examDialog').screenshot({ path: OUT + '/p6-paste-six-added-end.png' });
await page.evaluate(() => document.getElementById('exmCt').scrollIntoView({ block: 'center' }));
await page.click('input[name="exmCt"]:not([value=""])'); await page.waitForSelector('#exfCtPts'); await page.fill('#exfCtPts', '20');
await page.click('#exmSave'); await page.waitForSelector('.exm-ok');
const ent = () => page.evaluate(() => { const c = KTData.state.settings.contests[0], e = c.exams[0]; return e ? { n: c.exams.length, max: e.max, mixed: !!e.mixed, pts: e.points, sc: JSON.stringify(c.scores[e.id] || {}), tot: KTContest.compute(c, KTData.state).rows.map(r => r.student.id + ':' + r.exam).sort().join() } : { n: 0 }; });
let E = await ent();
ck('الاختبار اتضاف مرة واحدة والدرجة الكاملة 6', E.n === 1 && E.max === 6, JSON.stringify(E));

/* مزامنة: مينا 3/6، مريم 6/6 */
const sync = () => page.evaluate(async () => { const s0 = window.__saves; const r = await KTContestUI.syncOnline(KTData.state.settings.contests[0], true); return { changed: r.changed, saves: window.__saves - s0 }; });
await page.evaluate(() => { window.__attempts = [{ id: 'a1', studentId: 'S1', submittedAt: 'x', score: 3, max: 6 }, { id: 'a2', studentId: 'S2', submittedAt: 'x', score: 6, max: 6 }]; });
let r = await sync(); E = await ent();
ck('مزامنة 1: درجات 3 و6 والنقط 10 و20', r.changed && E.sc === '{"S1":3,"S2":6}' && E.tot === 'S1:10,S2:20,S3:0', JSON.stringify(E));
r = await sync();
ck('مزامنة تانية من غير تغيير: مفيش حفظ ومفيش تكرار', !r.changed && r.saves === 0 && (await ent()).n === 1, JSON.stringify(r));

/* تعديل عدد الأسئلة من 6 لـ 4 بعد التسليم (من الواجهة) */
await page.evaluate(() => window.KTExamUI.open()); await page.waitForSelector('[data-edit]');
await page.click('[data-edit]'); await page.waitForSelector('#exmSave');
for (let i = 0; i < 2; i++) { await page.evaluate(() => document.querySelectorAll('.exm-q')[5 - 0].querySelector('[data-delq]') && 0); }
const delBtns = await page.evaluate(() => document.querySelectorAll('[data-delq]').length);
ck('أزرار حذف الأسئلة موجودة', delBtns >= 2, String(delBtns));
await page.evaluate(() => { const b = document.querySelectorAll('[data-delq]'); b[b.length - 1].click(); });
await page.waitForTimeout(150);
await page.evaluate(() => { const b = document.querySelectorAll('[data-delq]'); b[b.length - 1].click(); });
await page.waitForTimeout(150);
const dlg = await page.evaluate(() => { const x = document.querySelector('.exm-q'); return document.querySelectorAll('.exm-q').length; });
ck('الأسئلة بقت 4 في البناء', dlg === 4, String(dlg));
await page.click('#exmSave'); await page.waitForSelector('.exm-ok');
E = await ent();
ck('بعد الحفظ: الدرجة الكاملة المخزنة لسه 6 والدرجات زي ما هي والنقط ما اتغيرتش', E.max === 6 && E.sc === '{"S1":3,"S2":6}' && E.tot === 'S1:10,S2:20,S3:0', JSON.stringify(E));
r = await sync(); E = await ent();
ck('مزامنة بعد التعديل: نفس الدرجات (3/6 و6/6) والنقط ثابتة', E.max === 6 && E.sc === '{"S1":3,"S2":6}' && E.tot === 'S1:10,S2:20,S3:0', JSON.stringify(E));

/* كيرلس سلّم بعد التعديل: 2 من 4 → 3 من 6 (نص الدرجة) = 10 نقط */
await page.evaluate(() => { window.__attempts.push({ id: 'a3', studentId: 'S3', submittedAt: 'y', score: 2, max: 4 }); });
r = await sync(); E = await ent();
ck('تسليم بعد التعديل (2 من 4) = 3 من 6 = 10 نقط، وفيه علامة المختلط', E.sc === '{"S1":3,"S2":6,"S3":3}' && E.mixed && E.tot === 'S1:10,S2:20,S3:10', JSON.stringify(E));
await page.evaluate(() => { document.getElementById('examDialog').close(); KTContestUI._state.mode = 'detail'; KTContestUI._state.cid = window.__c1; KTContestUI._state.tab = 'exams'; KTContestUI.render(); window.scrollTo(0, 0); });
await page.waitForTimeout(1500);
const t = await page.evaluate(() => document.getElementById('contestsRoot').innerText);
ck('الواجهة بتوضّح إن الدرجات متحسوبة بالنسبة بعد تعديل الأسئلة', t.includes('عدد الأسئلة اتعدّل') && t.includes('من 6 درجة'), t.slice(0, 400));
await page.screenshot({ path: OUT + '/c3-contest-exams-settled.png', fullPage: true });
await page.evaluate(() => { KTContestUI._state.tab = 'rank'; KTContestUI.render(); });
await page.waitForTimeout(900);
await page.screenshot({ path: OUT + '/c4-contest-rank-settled.png', fullPage: true });

/* إعادة محاولة مريم */
await page.evaluate(() => { window.__attempts = window.__attempts.filter(a => a.studentId !== 'S2'); });
r = await sync(); E = await ent();
ck('إعادة محاولة مريم: درجتها اتشالت ونقطها 0', r.changed && E.sc === '{"S1":3,"S3":3}' && E.tot === 'S1:10,S2:0,S3:10', JSON.stringify(E));
r = await sync();
ck('مزامنة تانية: مفيش تغيير ولا حفظ', !r.changed && r.saves === 0);

/* فك الربط */
await page.evaluate(() => window.KTExamUI.open()); await page.waitForSelector('[data-edit]');
await page.click('[data-edit]'); await page.waitForSelector('#exmSave');
await page.click('input[name="exmCt"][value=""]'); await page.click('#exmSave'); await page.waitForSelector('.exm-ok');
E = await ent();
const un = await page.evaluate(() => { const c = KTData.state.settings.contests[0]; return c.exams.length + '|' + Object.keys(c.scores).length + '|' + KTData.state.settings.exams.length; });
ck('فك الربط: الاختبار ودرجاته اتشالوا والامتحان فاضل', un === '0|0|1', un);
/* إعادة الربط بعد وجود درجات سابقة: بتبدأ من جديد بالدرجة الكاملة الحالية (4) */
await page.click('[data-edit]').catch(() => {});
await page.evaluate(() => window.KTExamUI.open()); await page.waitForSelector('[data-edit]');
await page.click('[data-edit]'); await page.waitForSelector('#exmSave');
await page.click('input[name="exmCt"]:not([value=""])'); await page.waitForSelector('#exfCtPts'); await page.click('#exmSave'); await page.waitForSelector('.exm-ok');
await page.evaluate(() => { window.__attempts = [{ id: 'a1', studentId: 'S1', submittedAt: 'x', score: 3, max: 6 }, { id: 'a3', studentId: 'S3', submittedAt: 'y', score: 2, max: 4 }]; });
await sync(); E = await ent();
ck('إعادة الربط: الدرجة الكاملة الحالية 4 ودرجة 3/6 اتحوّلت لـ 2 من 4 (نفس النسبة)', E.n === 1 && E.max === 4 && E.sc === '{"S1":2,"S3":2}', JSON.stringify(E));
console.log(bad ? '\n' + bad + ' FAILED' : '\nALL PASS');
await b.close(); process.exit(bad ? 1 : 0);
