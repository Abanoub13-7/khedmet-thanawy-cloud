/* صفحة الطالب مع باتش 2.4.0 (سيرفر موك بحالة): حفظ أثناء الحل، استكمال من السيرفر بعد ريلود/جهاز تاني، الوقت من السيرفر، وانتهاء الوقت. (الموك مش Supabase حقيقي؛ دوال SQL نفسها متجرّبة في test/sql-exam-lifecycle.py) */
import { chromium } from 'playwright-core';
import { readFileSync, existsSync, mkdirSync } from 'fs';
const B = new URL('..', import.meta.url).pathname;
let bad = 0; const ck = (l, c, x = '') => { console.log(c ? 'ok    ' : '!!! FAIL', l, x); if (!c) bad++; };
const OUT = '/tmp/srv-shots'; mkdirSync(OUT, { recursive: true });
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
const QS = Array.from({ length: 5 }, (_, i) => i < 4 ? { text: 'سؤال ' + i, type: 'mcq', options: ['أ', 'ب', 'ج'] } : { text: 'سؤال ' + i, type: 'tf', options: ['صح', 'غلط'] });
const S = { att: null, saved: {}, endsAt: 0, submitted: false, saves: [], failSave: 0, submits: [], lateOnSubmit: false };
const HOME = () => ({ name: 'مينا عادل', grade: 'تانية ثانوي', education: 'عام', gender: 'ولد', photo: '', attendance: { present: 1, absent: 0, excused: 0, recent: [] }, exams: S.att ? [] : [{ id: 'E1', title: 'امتحان تجريبي', count: 5, durationMin: 5, status: 'open' }], results: S.submitted ? [{ examId: 'E1', title: 'امتحان تجريبي', score: 2, max: 5, at: '2026-12-01' }] : [] });
async function mk(ctx) {
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERR', e.message); bad++; });
  page.on('dialog', d => d.accept());
  await page.route('http://t.test/**', r => {
    let p = decodeURIComponent(new URL(r.request().url()).pathname); if (p === '/') p = '/student.html';
    const f = B + p.slice(1);
    if (existsSync(f)) r.fulfill({ contentType: { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png' }[p.split('.').pop()] || 'application/octet-stream', body: readFileSync(f) }); else r.fulfill({ status: 404, body: 'nf' });
  });
  await page.route('**/rest/v1/rpc/**', async r => {
    const name = r.request().url().split('/').pop(); const args = JSON.parse(r.request().postData() || '{}');
    const ok = x => r.fulfill({ contentType: 'application/json', body: JSON.stringify(x) });
    const e = m => r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: m }) });
    const left = () => Math.max(0, Math.round((S.endsAt - Date.now()) / 1000));
    if (name === 'kt_student_home') return ok(HOME());
    if (name === 'kt_exam_active') return ok({ active: S.att && !S.submitted && left() > 0 ? [{ examId: 'E1', title: 'امتحان تجريبي', secondsLeft: left() }] : [] });
    if (name === 'kt_exam_start') {
      if (S.submitted) return e('attempt_used');
      if (S.att) { if (left() <= 0) return e('attempt_used'); return ok({ attemptId: S.att, title: 'امتحان تجريبي', durationMin: 5, secondsLeft: left(), resumed: true, answers: S.saved, questions: QS }); }
      S.att = 'att-7'; S.endsAt = Date.now() + 300000; return ok({ attemptId: S.att, title: 'امتحان تجريبي', durationMin: 5, secondsLeft: 300, resumed: false, answers: {}, questions: QS });
    }
    if (name === 'kt_exam_save') { S.saves.push(args.p_answers); if (S.failSave > 0) { S.failSave--; return e('server'); } Object.assign(S.saved, args.p_answers); return ok({ ok: true, secondsLeft: left() }); }
    if (name === 'kt_exam_submit') { S.submits.push(args.p_answers); if (S.lateOnSubmit) return e('attempt_used'); S.submitted = true; return ok({ score: 2, max: 5 }); }
    ok({});
  });
  return page;
}
const ctx = await b.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'ar-EG' });
const page = await mk(ctx);
const order = p => p.evaluate(() => [...document.querySelectorAll('.ex-q')].map(e => e.id));
await page.goto('http://t.test/student.html#t=' + TOKEN);
await page.waitForSelector('text=ابدأ الامتحان'); await page.click('text=ابدأ الامتحان'); await page.waitForSelector('.ex-q');
await page.locator('#q0 .ex-opt[data-o="1"]').click(); await page.locator('#q4 .ex-opt[data-o="0"]').click();
await page.waitForTimeout(1800);
ck('الإجابات اتحفظت على السيرفر أثناء الحل (من غير تسليم)', S.saved['0'] === 1 && S.saved['4'] === 0, JSON.stringify(S.saved));
ck('الحفظ فيه _meta (سجل الخروج) ومفاتيح الإجابات بالفهرس الأصلي', S.saves.length >= 1 && S.saves[S.saves.length - 1]._meta && S.saves[S.saves.length - 1]._meta.v === 1);
// فشل حفظ مؤقت: بيعيد المحاولة
S.failSave = 1; await page.locator('#q1 .ex-opt[data-o="2"]').click(); await page.waitForTimeout(1500);
ck('فشل حفظ مؤقت ما بيوقفش الحل', (await page.locator('.ex-opt.sel').count()) === 3 && S.saved['1'] === undefined);
await page.locator('#q2 .ex-opt[data-o="0"]').click(); await page.waitForTimeout(1800);
ck('الحفظ بعد الفشل بيلحّق الإجابتين مع بعض', S.saved['1'] === 2 && S.saved['2'] === 0, JSON.stringify(S.saved));
// خروج حقيقي بيتسجّل على السيرفر لحظتها
await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
await page.waitForTimeout(1100);
await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
await page.waitForTimeout(1800);
ck('الخروج اتسجّل على السيرفر لحظتها (_meta.leaves=1) من غير تسليم', S.saved._meta && S.saved._meta.leaves.length === 1, JSON.stringify(S.saved._meta));
const oAfter = (await order(page)).join();
// ريلود: السيرفر هو اللي بيحدد كارت الاستكمال
S.endsAt = Date.now() + 120000;
await page.reload(); await page.waitForSelector('#exResume', { timeout: 6000 });
await page.screenshot({ path: OUT + '/resume-server.png' });
await page.click('#exResume'); await page.waitForSelector('.ex-q');
ck('بعد الريلود: الإجابات رجعت (5 من السيرفر+الجهاز)', (await page.locator('.ex-opt.sel').count()) === 4, String(await page.locator('.ex-opt.sel').count()));
ck('نفس الترتيب بعد الريلود (مش خلط)', (await order(page)).join() === oAfter);
const t = await page.locator('#exTimer').innerText();
ck('الوقت من السيرفر (~02:00) مش متصفّر 05:00', t.startsWith('01:5') || t.startsWith('02:0'), t);
const lv = await page.evaluate(() => JSON.parse(localStorage.getItem('kt_exam_run_att-7')).leaves.length);
ck('الريلود ما اتحسبش خروج (واحد بس)', lv === 1, String(lv));
// جهاز تاني / تخزين اتمسح: الاستكمال من السيرفر بالإجابات
const ctx2 = await b.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'ar-EG' });
const p2 = await mk(ctx2);
await p2.goto('http://t.test/student.html#t=' + TOKEN); await p2.waitForSelector('#exResume'); await p2.click('#exResume'); await p2.waitForSelector('.ex-q');
ck('جهاز تاني: الإجابات المحفوظة على السيرفر ظاهرة', (await p2.locator('.ex-opt.sel').count()) === 4);
ck('جهاز تاني: الوقت نفس وقت السيرفر', (await p2.locator('#exTimer').innerText()).startsWith('01:5') || (await p2.locator('#exTimer').innerText()).startsWith('02:0') || (await p2.locator('#exTimer').innerText()).startsWith('01:4'));
await p2.screenshot({ path: OUT + '/resumed-other-device.png' });
// الوقت خلص: تسليم تلقائي بكل الإجابات
S.endsAt = Date.now() + 2500; S.lateOnSubmit = false;
await p2.reload(); await p2.waitForSelector('#exResume'); await p2.click('#exResume'); await p2.waitForSelector('.ex-q');
await p2.waitForSelector('.ex-result', { timeout: 8000 });
ck('انتهى الوقت: اتسلّم تلقائي بكل الإجابات + _meta', S.submits.length === 1 && Object.keys(S.submits[0]).filter(k => /^\d+$/.test(k)).length === 4, JSON.stringify(S.submits[0]));
// سيرفر صحّحه تلقائي قبل التسليم: رسالة واضحة بدل ضياع
const ctx3 = await b.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, locale: 'ar-EG' });
const p3 = await mk(ctx3);
S.att = null; S.submitted = false; S.saved = {}; S.submits = []; S.lateOnSubmit = true;
await p3.goto('http://t.test/student.html#t=' + TOKEN); await p3.waitForSelector('text=ابدأ الامتحان'); await p3.click('text=ابدأ الامتحان'); await p3.waitForSelector('.ex-q');
S.endsAt = Date.now() - 1000; await p3.locator('#q0 .ex-opt[data-o="0"]').click();
await p3.click('#exSubmit');
await p3.waitForSelector('.stu-err', { timeout: 5000 });
const em = await p3.evaluate(() => document.body.innerText);
ck('لو السيرفر صحّحه تلقائي: رسالة «اتصحّحت تلقائيًا» بدل ضياع', em.includes('اتصحّحت تلقائيًا'), em.split('\n').slice(0, 4).join('|'));
ck('النسخة المحلية اتمسحت بعد كده', (await p3.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('kt_exam_run_')).length)) === 0);
// بعد انتهاء الوقت من غير أي تسليم: مفيش كارت استكمال
S.att = 'att-7'; S.submitted = false; S.endsAt = Date.now() - 5000;
const p4 = await mk(await b.newContext({ viewport: { width: 360, height: 780 }, locale: 'ar-EG' }));
await p4.goto('http://t.test/student.html#t=' + TOKEN); await p4.waitForSelector('.stu-hero');
ck('وقت خلص: مفيش «كمّل الامتحان»', (await p4.locator('#exResume').count()) === 0);
console.log(bad ? 'FAILED ' + bad : 'ALL OK'); await b.close(); process.exit(bad ? 1 : 0);
