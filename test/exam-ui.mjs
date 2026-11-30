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

const EX = { id: 'E1', title: 'امتحان إنجيل مرقس — الإصحاح الأول', grade: '', durationMin: 5, opensOn: '2026-11-30', closesOn: '2026-12-06', questions: [
  { text: 'كم إصحاح في إنجيل مرقس؟', type: 'mcq', options: ['١٤', '١٦', '١٢'], correct: 1 },
  { text: 'إنجيل مرقس هو أول الأناجيل كتابة.', type: 'tf', options: ['صح', 'غلط'], correct: 0 }] };
const ATTEMPTS = { attempts: [
  { id: 'a1', studentId: 'S1', name: 'مينا عادل فؤاد', grade: 'تانية ثانوي', startedAt: '2026-11-30T10:00:00Z', submittedAt: '2026-11-30T10:04:00Z', score: 2, max: 2 },
  { id: 'a2', studentId: 'S2', name: 'مريم مجدي', grade: 'تانية ثانوي', startedAt: '2026-11-30T10:01:00Z', submittedAt: '2026-11-30T10:06:00Z', score: 0, max: 2, auto: true, leaves: 2 },
  { id: 'a3', studentId: 'S3', name: 'كيرلس صفوت', grade: 'تالتة ثانوي', startedAt: '2026-11-30T10:02:00Z', submittedAt: null, score: null, max: null },
  { id: 'a4', studentId: 'S4', name: 'بيشوي ماجد', grade: 'تانية ثانوي', startedAt: '2026-11-29T10:02:00Z', submittedAt: null, score: null, max: null, legacy: true }] };
const ANSWERS = { studentName: 'مريم مجدي', examTitle: EX.title, score: 0, max: 2, auto: true, startedAt: '', submittedAt: '', answers: { '0': 2, '1': 1 }, questions: EX.questions };

/* تجهيز الصفحة (أنماط + موك + سكربت) — يتعاد استخدامه بعد الريفريش */
async function init() {
  for (const f of ['style.css', 'design-system.css', 'exam.css']) await page.addStyleTag({ path: B + f }).catch(() => {});
  await page.evaluate(({ EX, ATTEMPTS, ANSWERS }) => {
    window.esc = v => String(v == null ? '' : v);
    window.toast = m => { window.__lastToast = m; };
    window.trySave = async () => true;
    let n = 0; window.uid = p => p + '-test-' + (++n);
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
}

await page.goto('http://t.test/');
await init();

/* القايمة */
await page.evaluate(() => window.KTExamUI.open());
await page.waitForSelector('.exm-row', { timeout: 4000 });
let txt = await page.evaluate(() => document.getElementById('exmBody').innerText);
ck('قايمة الامتحانات بتعرض الامتحان', txt.includes('إنجيل مرقس'), txt.split('\n').slice(0, 5).join('|'));
ck('حالة «مفتوح»', txt.includes('مفتوح'));
await page.screenshot({ path: OUT + '/4-exams-list.png' });

/* البناء: الحفظ الفاضي بيبين خطأ جوه الشاشة (مش توست مستخبي) */
await page.click('#exmNew');
await page.waitForSelector('#exmSave');
await page.screenshot({ path: OUT + '/8-exam-builder.png', fullPage: true });
await page.click('#exmSave');
await page.waitForSelector('#exmErr:not([hidden])', { timeout: 3000 });
const errTxt = await page.evaluate(() => document.getElementById('exmErr').textContent);
ck('الحفظ الفاضي بيبين خطأ واضح جوه الشاشة', errTxt.includes('اكتب عنوان الامتحان'), errTxt);
await page.evaluate(() => document.getElementById('examDialog').scrollTo({ top: 0 }));
await page.waitForTimeout(150);
await page.locator('#examDialog').screenshot({ path: OUT + '/9-builder-error.png' });

/* حفظ ناجح + رسالة نجاح جوه القايمة + المسودة بتتمسح */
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
txt = await page.evaluate(() => document.getElementById('exmBody').innerText);
ck('رسالة نجاح ظاهرة في القايمة', txt.includes('اتحفظ الامتحان'));
ck('المسودة اتمسحت بعد الحفظ الناجح', await page.evaluate(() => localStorage.length === 0), String(await page.evaluate(() => localStorage.length)));
await page.screenshot({ path: OUT + '/5-exams-after-add.png' });

/* السؤال الجديد بياخد نوع اللي قبله */
await page.click('#exmNew');
await page.waitForSelector('#exmSave');
await page.selectOption('.exm-q [data-f="type"]', 'tf');
await page.waitForTimeout(250);
await page.click('#exmAddQ');
await page.waitForTimeout(250);
const secondType = await page.evaluate(() => document.querySelectorAll('.exm-q')[1].querySelector('[data-f="type"]').value);
ck('سؤال جديد بعد صح/غلط بيبقى صح/غلط تلقائي', secondType === 'tf', secondType);
await page.click('#exmDelDraftB'); /* حذف المسودة صراحة */
await page.waitForSelector('.exm-row', { timeout: 3000 });
ck('حذف المسودة بيرجع للقايمة ويمسحها', await page.evaluate(() => localStorage.length === 0));

/* الترتيب عند الحفظ: اختيار من متعدد الأول وبعدين صح وغلط */
await page.click('#exmNew');
await page.waitForSelector('#exmSave');
await page.fill('#exfTitle', 'امتحان الترتيب');
await page.click('#exmAddQ'); await page.waitForTimeout(200);
await page.click('#exmAddQ'); await page.waitForTimeout(200);
await page.locator('.exm-q').nth(1).locator('[data-f="type"]').selectOption('tf');
await page.waitForTimeout(250);
await page.evaluate(() => {
  document.querySelectorAll('.exm-q').forEach((q, i) => {
    const t = q.querySelector('[data-f="text"]'); t.value = 'س' + (i + 1); t.dispatchEvent(new Event('input', { bubbles: true }));
    q.querySelectorAll('[data-opt]').forEach((o, j) => { o.value = 'اخ' + (j + 1); o.dispatchEvent(new Event('input', { bubbles: true })); });
  });
});
await page.click('#exmSave');
await page.waitForSelector('.exm-ok', { timeout: 4000 });
const order = await page.evaluate(() => window.KTData.state.settings.exams[2].questions.map(q => q.type).join(','));
ck('الحفظ بيرتب: اختيار وبعدين صح/غلط', order === 'mcq,mcq,tf', order);

/* فشل الحفظ على السيرفر: المسودة مبتتمسحش، مفيش رسالة نجاح، والشاشة بتفضل مفتوحة */
await page.click('#exmNew');
await page.waitForSelector('#exmSave');
await page.fill('#exfTitle', 'امتحان النت الواصل');
await page.evaluate(() => {
  const q = document.querySelector('.exm-q');
  q.querySelector('[data-f="text"]').value = 'سؤال؟'; q.querySelector('[data-f="text"]').dispatchEvent(new Event('input', { bubbles: true }));
  q.querySelectorAll('[data-opt]').forEach((o, i) => { o.value = 'ا' + (i + 1); o.dispatchEvent(new Event('input', { bubbles: true })); });
});
await page.evaluate(() => { window.trySave = async () => { throw new Error('network down'); }; });
await page.click('#exmSave');
await page.waitForSelector('#exmErr:not([hidden])', { timeout: 3000 });
const failTxt = await page.evaluate(() => document.getElementById('exmErr').textContent);
ck('فشل الحفظ بيبين رسالة جوه الشاشة', failTxt.includes('الحفظ ما تمّش'), failTxt);
ck('المسودة لسه موجودة بعد فشل الحفظ', await page.evaluate(() => Object.keys(localStorage).some(k => k.indexOf('kt_exam_draft_') === 0)));
ck('شاشة الإنشاء لسه مفتوحة بعد الفشل', await page.evaluate(() => !!document.getElementById('exmSave')));
await page.click('#exmBack');
await page.waitForSelector('.exm-row', { timeout: 3000 });
ck('مفيش رسالة نجاح بعد فشل الحفظ', await page.evaluate(() => !document.querySelector('.exm-ok')));
/* النت رجع: نكمل المسودة ونحفظ — بينجح ويمسح المسودة */
await page.evaluate(() => { window.trySave = async () => true; });
const examsBefore = await page.evaluate(() => window.KTData.state.settings.exams.length);
await page.click('#exmResume');
await page.waitForSelector('#exmSave');
await page.click('#exmSave');
await page.waitForSelector('.exm-ok', { timeout: 4000 });
ck('بعد رجوع النت الحفظ بينجح', await page.evaluate(() => !!document.querySelector('.exm-ok')));
ck('المسودة اتمسحت بعد الحفظ الناجح فقط', await page.evaluate(() => localStorage.length === 0), String(await page.evaluate(() => localStorage.length)));
const examsAfter = await page.evaluate(() => window.KTData.state.settings.exams.length);
ck('الامتحان متسجّل مرة واحدة بس (مش مكرر)', examsAfter === examsBefore, examsBefore + '->' + examsAfter);

/* المسودة بتنجو من الريفريش وبتتستكمل، ومبتتمسحش غير صراحة */
await page.click('#exmNew');
await page.waitForSelector('#exmSave');
await page.fill('#exfTitle', 'مسودة الريفريش');
await page.reload();
await init();
await page.evaluate(() => window.KTExamUI.open());
await page.waitForSelector('.exm-draft', { timeout: 4000 });
txt = await page.evaluate(() => document.getElementById('exmBody').innerText);
ck('بعد الريفريش بتظهر المسودة المحفوظة', txt.includes('مسودة: «مسودة الريفريش»') && txt.includes('مسودة الريفريش'), txt.split('\n').slice(0, 6).join('|'));
await page.screenshot({ path: OUT + '/10-draft-banner.png' });
await page.click('#exmResume');
await page.waitForSelector('#exmSave');
const resumedTitle = await page.evaluate(() => document.getElementById('exfTitle').value);
ck('استكمال المسودة بيرجع المحتوى', resumedTitle === 'مسودة الريفريش', resumedTitle);
await page.screenshot({ path: OUT + '/11-draft-resumed.png', fullPage: true });

/* تعديل امتحان محفوظ + تحويل سؤال لصح/غلط */
await page.click('#exmBack');
await page.waitForSelector('.exm-row');
await page.click('[data-edit="E1"]');
await page.waitForSelector('#exmSave');
await page.selectOption('.exm-q [data-f="type"]', 'tf');
await page.waitForTimeout(200);
const tfSet = await page.evaluate(() => document.querySelector('.exm-q').innerText);
ck('تحويل النوع لصح/غلط بيرسم الاختيارين', (tfSet.includes('صح') && tfSet.includes('غلط')), tfSet.slice(0, 80));
await page.click('#exmDelDraftB'); /* تنضيف مسودة التعديل عشان الشاشات اللي جاية */
await page.waitForSelector('.exm-row');

/* النتايج */
await page.click('[data-res="E1"]');
await page.waitForSelector('.exm-rrow', { timeout: 4000 });
txt = await page.evaluate(() => document.getElementById('exmBody').innerText);
ck('النتايج: 2 سلّموا', txt.includes('سلّم'));
ck('درجة مينا 2/2', txt.includes('2/2'));
ck('كيرلس لسه بيحل', txt.includes('لسه بيحل'));
ck('القايمة: المحاولة القديمة بعلامة واضحة مش «لسه بيحل» ومش صفر', txt.includes('محاولة قديمة، مفيش إجابات محفوظة') && (txt.match(/لسه بيحل/g) || []).length === 2);
ck('القايمة: تلقائي + خرج مرتين', txt.includes('اتسلّم تلقائي') && txt.includes('خرج 2 مرة'));
await page.screenshot({ path: OUT + '/6-exam-results.png', fullPage: true });

/* الإجابات */
await page.evaluate(() => { const o = window.KTDB.examAnswers; window.__o = o; window.KTDB.examAnswers = async () => { const d = await o(); d.answers._meta = { v: 1, n: 2, leaves: [{ at: '2026-11-30T20:00:00Z', s: 12 }, { at: '2026-11-30T20:05:00Z', s: 30 }] }; return d; }; });
await page.click('[data-ans="a2"]');
await page.waitForSelector('.exm-q.wrong', { timeout: 4000 });
txt = await page.evaluate(() => document.getElementById('exmBody').innerText);
ck('مراجعة إجابات مريم', txt.includes('مريم مجدي') && txt.includes('إجابته'), txt.split('\n').slice(0, 6).join('|'));
ck('سطر الخروج ظاهر: مرتين وحوالي 42 ثانية + مؤشر مش دليل', txt.includes('خرج من صفحة الامتحان 2 مرة') && txt.includes('42') && txt.includes('مش دليل غش'));
ck('شاشة الإجابات: ملاحظة التصحيح التلقائي', txt.includes('انتهى الوقت قبل ما يسلّم'));
ck('مفيش _meta كسؤال في المراجعة', (await page.locator('.exm-q').count()) === 2);
await page.screenshot({ path: OUT + '/7-exam-answers.png', fullPage: true });
await page.click('#exmBack'); await page.waitForSelector('.exm-rrow');
await page.evaluate(() => { window.KTDB.examAnswers = window.__o; });
await page.click('[data-ans="a2"]'); await page.waitForSelector('.exm-q.wrong');
ck('من غير _meta مفيش سطر خروج', (await page.locator('.exm-leave').count()) === 0);

/* الإعادة */
await page.click('#exmBack');
await page.waitForSelector('.exm-rrow');
await page.click('[data-rst="a3"]');
await page.waitForTimeout(300);
ck('إعادة المحاولة بتنده examReset', await page.evaluate(() => !!window.__reset));

await b.close();
console.log(bad ? 'FAILED: ' + bad : 'ALL PASS');
process.exit(bad ? 1 : 0);
