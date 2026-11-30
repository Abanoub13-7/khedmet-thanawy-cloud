/* اختبار حماية الامتحان: منع النسخ، إخفاء عند الخروج، تسجيل الخروج، خلط الترتيب بعد الرجوع، الريفريش بيكمّل، ومفيش خروج مزيف عند التسليم/الريلود (موك) */
import { chromium } from 'playwright-core';
import { readFileSync, existsSync, mkdirSync } from 'fs';
const B = new URL('..', import.meta.url).pathname;
let bad = 0; const ck = (l, c, x = '') => { console.log(c ? 'ok    ' : '!!! FAIL', l, x); if (!c) bad++; };
const OUT = '/tmp/guard-shots'; mkdirSync(OUT, { recursive: true });
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'ar-EG' });
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
const N = 8;
const QS = Array.from({ length: N }, (_, i) => i < 6 ? { text: 'سؤال ' + i, type: 'mcq', options: ['أ' + i, 'ب' + i, 'ج' + i, 'د' + i] } : { text: 'سؤال ' + i, type: 'tf', options: ['صح', 'غلط'] });
const HOME = { name: 'مينا عادل', grade: 'تانية ثانوي', education: 'عام', gender: 'ولد', photo: '', attendance: { present: 1, absent: 0, excused: 0, recent: [] }, exams: [], results: [] };
let starts = 0, submits = [];
const page = await ctx.newPage();
page.on('pageerror', e => { console.log('PAGEERR', e.message); bad++; });
await page.route('http://t.test/**', r => {
  let p = decodeURIComponent(new URL(r.request().url()).pathname); if (p === '/') p = '/student.html';
  const f = B + p.slice(1);
  if (existsSync(f)) r.fulfill({ contentType: { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png' }[p.split('.').pop()] || 'application/octet-stream', body: readFileSync(f) }); else r.fulfill({ status: 404, body: 'nf' });
});
let hasAttempt = false;
await page.route('**/rest/v1/rpc/**', async r => {
  const name = r.request().url().split('/').pop();
  let body = {};
  if (name === 'kt_student_home') body = { ...HOME, exams: hasAttempt ? [] : [{ id: 'E1', title: 'امتحان تجريبي', count: N, durationMin: 5, status: 'open' }] };
  if (name === 'kt_exam_start') { starts++; if (hasAttempt) return r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'attempt_used' }) }); hasAttempt = true; body = { attemptId: 'att-9', title: 'امتحان تجريبي', durationMin: 5, secondsLeft: 300, questions: QS }; }
  if (name === 'kt_exam_submit') { submits.push(JSON.parse(r.request().postData()).p_answers); body = { score: 1, max: N }; }
  r.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
});
page.on('dialog', d => d.accept());
const order = () => page.evaluate(() => [...document.querySelectorAll('.ex-q')].map(e => e.id));
const leaveReturn = async (ms = 1200) => {
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  const cov = await page.locator('#exCover').count(); await page.screenshot({ path: OUT + '/cover.png' });
  await page.waitForTimeout(ms);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
  return cov;
};
await page.goto('http://t.test/student.html#t=' + TOKEN);
await page.waitForSelector('text=ابدأ الامتحان'); await page.click('text=ابدأ الامتحان'); await page.waitForSelector('.ex-q');
const o0 = await order();
ck('الترتيب الأول = ترتيبك الأصلي', o0.join() === QS.map((_, i) => 'q' + i).join(), o0.join());
// إجابة: سؤال 0 -> خيار أصلي 2، سؤال 7 (صح/غلط) -> 1
await page.locator('#q0 .ex-opt[data-o="2"]').click(); await page.locator('#q7 .ex-opt[data-o="1"]').click();
// منع النسخ
const cp = await page.evaluate(() => { const e = new Event('copy', { cancelable: true, bubbles: true }); document.dispatchEvent(e); const c = new Event('contextmenu', { cancelable: true, bubbles: true }); document.querySelector('.ex-q').dispatchEvent(c); return [e.defaultPrevented, c.defaultPrevented, getComputedStyle(document.querySelector('.ex-q')).userSelect]; });
ck('النسخ وقائمة الضغط المطوّل ممنوعين + user-select:none', cp[0] && cp[1] && cp[2] === 'none', JSON.stringify(cp));
// خروج قصير جدًا (أقل من 800ms) مش بيتحسب
await leaveReturn(200);
ck('خروج أقل من 0.8 ثانية مش بيخلط', (await order()).join() === o0.join());
// خروج حقيقي
const cov = await leaveReturn(1200); await page.waitForTimeout(100);
const o1 = await order();
ck('الأسئلة اتغطّت لحظة الخروج', cov === 1);
ck('الغطا اتشال بعد الرجوع', (await page.locator('#exCover').count()) === 0);
ck('الترتيب اتخلط بعد الرجوع', o1.join() !== o0.join(), o1.join());
ck('صح/غلط لسه بعد الاختيار من متعدد', o1.slice(0, 6).every(x => +x.slice(1) < 6) && o1.slice(6).every(x => +x.slice(1) >= 6), o1.join());
ck('الإجابات محفوظة بعد الخلط (نفس الأصلي)', (await page.locator('#q0 .ex-opt.sel').getAttribute('data-o')) === '2' && (await page.locator('#q7 .ex-opt.sel').getAttribute('data-o')) === '1');
ck('اختيارات صح/غلط لسه صح ثم غلط', JSON.stringify(await page.locator('#q7 .ex-opt').allInnerTexts()) === JSON.stringify(['صح', 'غلط']));
const optTxt = await page.locator('#q0 .ex-opt').allInnerTexts();
await page.screenshot({ path: OUT + '/after-return.png' });
// إجابة بعد الخلط بتتسجل بالفهرس الأصلي
await page.locator('#q1 .ex-opt', { hasText: 'ج1' }).click();
const sel = await page.evaluate(() => JSON.parse(localStorage.getItem('kt_exam_ans_att-9')).answers);
ck('الإجابة بعد الخلط متخزنة بالفهرس الأصلي (ج=2)', sel[1] === 2 && sel[0] === 2, JSON.stringify(sel));
const tBefore = await page.locator('#exTimer').innerText();
// الريفريش: مفيش خروج مزيف ولا خلط، والإمتحان بيكمّل
const savedOrder = o1.join();
await page.reload(); await page.waitForSelector('#exResume', { timeout: 6000 });
ck('بعد الريفريش ظهر كارت «كمّل الامتحان»', true);
await page.screenshot({ path: OUT + '/resume-card.png' });
await page.click('#exResume'); await page.waitForSelector('.ex-q');
ck('الريفريش بيكمّل بنفس الترتيب', (await order()).join() === savedOrder);
ck('الإجابات رجعت بعد الريفريش', (await page.locator('.ex-opt.sel').count()) === 3);
const tAfter = await page.locator('#exTimer').innerText();
ck('الوقت المتبقي مكمّل مش متصفّر (' + tBefore + ' -> ' + tAfter + ')', tAfter <= tBefore && tAfter.startsWith('04:'));
ck('kt_exam_start ما اتندهش تاني (محاولة واحدة)', starts === 1, String(starts));
const leavesNow = await page.evaluate(() => JSON.parse(localStorage.getItem('kt_exam_run_att-9')).leaves.length);
ck('الريفريش ما اتحسبش خروج (خروج واحد بس مسجّل)', leavesNow === 1, String(leavesNow));
// تسليم: مفيش خروج مزيف، والـ _meta بتتبعت
await page.click('#exSubmit'); await page.waitForSelector('.ex-result');
ck('التسليم بعت _meta بخروج واحد', submits.length === 1 && submits[0]._meta && submits[0]._meta.n === 1 && submits[0]['0'] === 2 && submits[0]['1'] === 2, JSON.stringify(submits[0]));
ck('الأسئلة مش ظاهرة بعد التسليم + المسح من الجهاز', (await page.evaluate(() => localStorage.getItem('kt_exam_run_att-9'))) === null);
await page.waitForTimeout(1000);
await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('blur')); });
ck('مفيش غطا بعد التسليم', (await page.locator('#exCover').count()) === 0);
// resume منتهي: مفيش resume
await page.evaluate(() => localStorage.setItem('kt_exam_run_old', JSON.stringify({ token: 'AbCdEfGhIjKlMnOpQrStUv', attemptId: 'old', title: 'قديم', questions: [{ text: 'x', type: 'mcq', options: ['a', 'b'] }], endsAt: Date.now() - 200000, answers: {}, order: [0], optOrder: {}, leaves: [] })));
await page.reload(); await page.waitForSelector('.stu-hero');
ck('امتحان انتهى وقته (حتى مع السماح) مفيش كمّل', (await page.locator('#exResume').count()) === 0);
// ريلود بطيء (5 ثواني تحميل) مش خروج ولا خلط
hasAttempt = false; starts = 0; submits = [];
await page.evaluate(() => localStorage.clear());
await page.reload(); await page.waitForSelector('text=ابدأ الامتحان'); await page.click('text=ابدأ الامتحان'); await page.waitForSelector('.ex-q');
await leaveReturn(1200); const oS = (await order()).join();
await page.route('**/student.js*', async r => { await new Promise(z => setTimeout(z, 5000)); r.fallback(); });
await page.evaluate(() => { window.dispatchEvent(new Event('blur')); });
await page.reload(); await page.waitForSelector('#exResume', { timeout: 15000 }); await page.click('#exResume'); await page.waitForSelector('.ex-q');
await page.unroute('**/student.js*');
ck('ريلود بطيء (5ث) بعد blur/pagehide: نفس الترتيب (مفيش خلط)', (await order()).join() === oS);
ck('ولا خروج جديد اتسجّل (الخروج الحقيقي القديم بس = 1)', (await page.evaluate(() => JSON.parse(localStorage.getItem('kt_exam_run_att-9')).leaves.length)) === 1);
// تبويب اتقفل وهو مخفي وفتحناه من جديد (مش ريلود) = خروج حقيقي يتسجّل
await page.evaluate(() => { const r = JSON.parse(localStorage.getItem('kt_exam_run_att-9')); r.hiddenAt = Date.now() - 20000; localStorage.setItem('kt_exam_run_att-9', JSON.stringify(r)); });
await page.goto('about:blank'); await page.goto('http://t.test/student.html#t=' + TOKEN); await page.waitForSelector('#exResume'); await page.click('#exResume'); await page.waitForSelector('.ex-q');
ck('فتح جديد (مش ريلود) بعد إخفاء = خروج حقيقي مسجّل', (await page.evaluate(() => JSON.parse(localStorage.getItem('kt_exam_run_att-9')).leaves.length)) === 2);
// المحاولة اتصفّرت من السيرفر (الامتحان رجع متاح): الكارت مايظهرش والنسخة تتمسح
hasAttempt = false;
await page.reload(); await page.waitForSelector('.stu-hero');
ck('بعد تصفير المحاولة من السيرفر: مفيش «كمّل» والنسخة اتمسحت', (await page.locator('#exResume').count()) === 0 && (await page.evaluate(() => localStorage.getItem('kt_exam_run_att-9'))) === null);
// اتسلّم من السيرفر (ظهر في النتايج): مفيش «كمّل»
await page.evaluate(() => localStorage.setItem('kt_exam_run_z', JSON.stringify({ token: 'AbCdEfGhIjKlMnOpQrStUv', examId: 'E1', attemptId: 'z', title: 't', questions: [{ text: 'x', type: 'mcq', options: ['a', 'b'] }], endsAt: Date.now() + 100000, answers: {}, order: [0], optOrder: {}, leaves: [] })));
HOME.results = [{ examId: 'E1', title: 't', score: 1, max: 1, at: '2026-11-30' }]; hasAttempt = true;
await page.reload(); await page.waitForSelector('.stu-hero');
ck('امتحان اتسلّم على السيرفر: مفيش «كمّل»', (await page.locator('#exResume').count()) === 0);
// صورة الغطا
await page.evaluate(() => localStorage.clear());
console.log(bad ? 'FAILED ' + bad : 'ALL OK'); await b.close(); process.exit(bad ? 1 : 0);
