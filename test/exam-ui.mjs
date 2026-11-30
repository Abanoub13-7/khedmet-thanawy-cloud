/* اختبار بصري ووظيفي لإدارة الامتحانات (أمين الخدمة) بموك — node test/exam-ui.mjs */
import { chromium } from 'playwright-core';
import { readFileSync, mkdirSync } from 'fs';
const B = new URL('..', import.meta.url).pathname;
let bad = 0; const ck = (l, c, x = '') => { console.log(c ? 'ok    ' : '!!! FAIL', l, x); if (!c) bad++; };
const OUT = '/tmp/stu-shots'; mkdirSync(OUT, { recursive: true });

const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'ar-EG' });
const page = await ctx.newPage();
page.on('pageerror', e => { console.log('PAGEERR', e.message); bad++; });

/* ناخد سبرايت الأيقونات من index.html زي الإنتاج بالظبط */
const sprite = /<svg xmlns[^>]*><defs>[\s\S]*?<\/defs><\/svg>/.exec(readFileSync(B + 'index.html', 'utf8'))[0];
const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body>${sprite}<button id="examsBtn"></button><div id="toast"></div></body></html>`;
await page.route('http://t.test/**', r => r.fulfill({ contentType: 'text/html', body: html }));
await page.goto('http://t.test/');
for (const f of ['style.css', 'design-system.css', 'exam.css']) await page.addStyleTag({ path: B + f }).catch(() => {});

const EX = { id: 'E1', title: 'امتحان إنجيل مرقس — الإصحاح الأول', grade: '', durationMin: 5, opensOn: '2026-11-30', closesOn: '2026-12-06', questions: [
  { text: 'كم إصحاح في إنجيل مرقس؟', type: 'mcq', options: ['١٤', '١٦', '١٢'], correct: 1 },
  { text: 'إنجيل مرقس هو أول الأناجيل كتابة.', type: 'tf', options: ['صح', 'غلط'], correct: 0 }] };
const ATTEMPTS = { attempts: [
  { id: 'a1', studentId: 'S1', name: 'مينا عادل فؤاد', grade: 'تانية ثانوي', startedAt: '2026-11-30T10:00:00Z', submittedAt: '2026-11-30T10:04:00Z', score: 2, max: 2 },
  { id: 'a2', studentId: 'S2', name: 'مريم مجدي', grade: 'تانية ثانوي', startedAt: '2026-11-30T10:01:00Z', submittedAt: '2026-11-30T10:06:00Z', score: 0, max: 2 },
  { id: 'a3', studentId: 'S3', name: 'كيرلس صفوت', grade: 'تالتة ثانوي', startedAt: '2026-11-30T10:02:00Z', submittedAt: null, score: null, max: null }] };
const ANSWERS = { studentName: 'مريم مجدي', examTitle: EX.title, score: 0, max: 2, startedAt: '', submittedAt: '', answers: { '0': 2, '1': 1 }, questions: EX.questions };

await page.evaluate(({ EX, ATTEMPTS, ANSWERS }) => {
  window.esc = v => String(v == null ? '' : v);
  window.toast = m => { window.__lastToast = m; };
  window.trySave = async () => true;
  window.uid = p => p + '-test-1';
  window.askDialog = async () => true;
  window.KTRole = { isAdmin: () => true };
  window.KTData = { state: { settings: { exams: [JSON.parse(JSON.stringify(EX))] } } };
  window.KTDB = {
    examResults: async () => JSON.parse(JSON.stringify(ATTEMPTS)),
    examAnswers: async () => JSON.parse(JSON.stringify(ANSWERS)),
    examReset: async () => { window.__reset = true; }
  };
}, { EX, ATTEMPTS, ANSWERS });
await page.addScriptTag({ path: B + 'exam-ui.js' });

/* القايمة */
await page.evaluate(() => window.KTExamUI.open());
await page.waitForSelector('.exm-row', { timeout: 4000 });
let txt = await page.evaluate(() => document.getElementById('exmBody').innerText);
ck('قايمة الامتحانات بتعرض الامتحان', txt.includes('إنجيل مرقس'), txt.split('\n').slice(0, 5).join('|'));
ck('حالة «مفتوح»', txt.includes('مفتوح'));
await page.screenshot({ path: OUT + '/4-exams-list.png' });

/* البناء: تحقق من الحفظ */
await page.click('#exmNew');
await page.waitForSelector('#exmSave');
await page.screenshot({ path: OUT + '/8-exam-builder.png', fullPage: true });
await page.click('#exmSave');
let toast = await page.evaluate(() => window.__lastToast);
ck('الحفظ الفاضي بيتمنع', toast === 'اكتب عنوان الامتحان', String(toast));
await page.fill('#exfTitle', 'امتحان تجريبي جديد');
await page.evaluate(() => {
  const q = document.querySelector('.exm-q');
  q.querySelector('[data-f="text"]').value = 'سؤال أول؟'; q.querySelector('[data-f="text"]').dispatchEvent(new Event('input', { bubbles: true }));
  q.querySelectorAll('[data-opt]').forEach((o, i) => { o.value = 'اختيار ' + (i + 1); o.dispatchEvent(new Event('input', { bubbles: true })); });
});
await page.click('#exmSave');
await page.waitForSelector('.exm-row', { timeout: 4000 });
const count = await page.evaluate(() => window.KTData.state.settings.exams.length);
ck('امتحان جديد اتحفظ في settings.exams', count === 2, String(count));
const tf = await page.evaluate(() => { const e = window.KTData.state.settings.exams[1]; return e.title + '|' + e.questions.length + '|' + e.questions[0].text; });
ck('بيانات الامتحان الجديدة صح', tf === 'امتحان تجريبي جديد|1|سؤال أول؟', tf);
await page.screenshot({ path: OUT + '/5-exams-after-add.png' });

/* تحويل سؤال لصح/غلط في البناء */
await page.click('[data-edit="E1"]');
await page.waitForSelector('#exmSave');
await page.selectOption('.exm-q [data-f="type"]', 'tf');
await page.waitForTimeout(200);
const tfSet = await page.evaluate(() => JSON.stringify(window.KTExamUI ? document.querySelector('.exm-q').innerText : ''));
ck('تحويل النوع لصح/غلط بيرسم الاختيارين', tfSet.includes('صح هي الإجابة الصح'), tfSet.slice(0, 80));
await page.click('#exmCancel');
await page.waitForSelector('.exm-row');

/* النتايج */
await page.click('[data-res="E1"]');
await page.waitForSelector('.exm-rrow', { timeout: 4000 });
txt = await page.evaluate(() => document.getElementById('exmBody').innerText);
ck('النتايج: 2 سلّموا', txt.includes('سلّم'));
ck('درجة مينا 2/2', txt.includes('2/2'));
ck('كيرلس لسه بيحل', txt.includes('لسه بيحل'));
await page.screenshot({ path: OUT + '/6-exam-results.png', fullPage: true });

/* الإجابات */
await page.click('[data-ans="a2"]');
await page.waitForSelector('.exm-q.wrong', { timeout: 4000 });
txt = await page.evaluate(() => document.getElementById('exmBody').innerText);
ck('مراجعة إجابات مريم', txt.includes('مريم مجدي') && txt.includes('إجابته'), txt.split('\n').slice(0, 6).join('|'));
await page.screenshot({ path: OUT + '/7-exam-answers.png', fullPage: true });

/* الإعادة */
await page.click('#exmBack');
await page.waitForSelector('.exm-rrow');
await page.click('[data-rst="a3"]');
await page.waitForTimeout(300);
ck('إعادة المحاولة بتنده examReset', await page.evaluate(() => !!window.__reset));

await b.close();
console.log(bad ? 'FAILED: ' + bad : 'ALL PASS');
process.exit(bad ? 1 : 0);
