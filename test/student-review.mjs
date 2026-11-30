/* مراجعة الطالب لإجاباته + ترتيبه في المسابقة (صفحة الطالب، سيرفر موك: مش Supabase حقيقي) */
import { chromium } from 'playwright-core';
import { readFileSync, existsSync, mkdirSync } from 'fs';
const B = new URL('..', import.meta.url).pathname;
let bad = 0; const ck = (l, c, x = '') => { console.log(c ? 'ok    ' : '!!! FAIL', l, x); if (!c) bad++; };
const OUT = '/tmp/rv-shots'; mkdirSync(OUT, { recursive: true });
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
const Q = [{ text: 'مين كتب إنجيل مرقس؟', type: 'mcq', options: ['متى', 'مرقس', 'لوقا'], correct: 1 }, { text: 'عدد التلاميذ ١٢', type: 'tf', options: ['صح', 'غلط'], correct: 0 }, { text: 'سؤال تالت', type: 'mcq', options: ['أ', 'ب', 'ج'], correct: 2 }, { text: 'سؤال رابع', type: 'mcq', options: ['أ', 'ب'], correct: 0 }];
const M = { released: false, rank: { ranked: true, contest: 'مسابقة إنجيل مرقس', at: '2026-11-30T20:00:00Z', rank: 3, of: 12, ahead: 4, points: 40 }, calls: [] };
const REV = () => M.released ? { released: true, title: 'امتحان إنجيل مرقس', score: 2, max: 4, auto: false, questions: Q, answers: { '0': 1, '1': 1, '2': 2 } } : { released: false, releaseOn: '2026-12-05', stillRunning: !!M.running, title: 'امتحان إنجيل مرقس', score: 2, max: 4, auto: false };
async function run(name, tweak) {
  const ctx = await b.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'ar-EG' });
  const page = await ctx.newPage(); page.on('pageerror', e => { console.log('PAGEERR', e.message); bad++; });
  await page.route('http://t.test/**', r => { let p = decodeURIComponent(new URL(r.request().url()).pathname); if (p === '/') p = '/student.html'; const f = B + p.slice(1); if (existsSync(f)) r.fulfill({ contentType: { html: 'text/html', js: 'text/javascript', css: 'text/css' }[p.split('.').pop()] || 'application/octet-stream', body: readFileSync(f) }); else r.fulfill({ status: 404, body: '' }); });
  await page.route('**/rest/v1/rpc/**', r => {
    const n = r.request().url().split('/').pop(); M.calls.push(n);
    const ok = x => r.fulfill({ contentType: 'application/json', body: JSON.stringify(x) });
    if (n === 'kt_student_home') return ok({ name: 'مينا عادل', grade: 'تانية ثانوي', attendance: { present: 1, absent: 0, excused: 0, recent: [] }, exams: [], results: [{ examId: 'E1', title: 'امتحان إنجيل مرقس', score: 2, max: 4, at: '2026-12-01T10:00:00Z' }] });
    if (n === 'kt_exam_review') return ok(REV());
    if (n === 'kt_exam_rank') return ok(M.rank);
    ok({});
  });
  await page.goto('http://t.test/student.html#t=' + TOKEN); await page.waitForSelector('[data-review]');
  return page;
}
// 1) قبل القفل
M.released = false; let p = await run('gated');
await p.screenshot({ path: OUT + '/1-home.png' });
await p.click('[data-review]'); await p.waitForSelector('.rv-rank');
let t = await p.locator('body').innerText();
ck('قبل القفل: بيظهر تاريخ الإجابات من غير ولا إجابة صح', /هتظهر لك لما الامتحان يتقفل/.test(t) && (await p.locator('.rv-q').count()) === 0);
ck('الترتيب: 3 / 12 باسم المسابقة وآخر تحديث', /3/.test(await p.locator('.rv-rk-n').innerText()) && /12/.test(await p.locator('.rv-rk-n').innerText()) && /مسابقة إنجيل مرقس/.test(t) && /آخر تحديث/.test(t));
ck('كلمة التشجيع بالاسم الأول (rank≤3)', /يا مينا/.test(t) && /أول ٣/.test(t));
ck('مفيش «مخدوم» في الصفحة', !/مخدوم/.test(t));
await p.screenshot({ path: OUT + '/2-gated-rank.png', fullPage: true });
M.running = true; p = await run('running'); await p.click('[data-review]'); await p.waitForSelector('.rv-rank');
ck('بعد منتصف الليل وفي طالب لسه بيحل: رسالة «بعد ما الامتحان يتقفل خالص» ومفيش أسئلة', /يتقفل خالص/.test(await p.locator('body').innerText()) && (await p.locator('.rv-q').count()) === 0);
M.running = false;
// 2) بعد القفل
M.released = true; p = await run('open');
await p.click('[data-review]'); await p.waitForSelector('.rv-q');
t = await p.locator('body').innerText();
ck('4 أسئلة، صح 1 غلط 1... (٢ صح، ١ غلط، ١ من غير إجابة)', /صح 2/.test(t) && /غلط 1/.test(t) && /من غير إجابة 1/.test(t), t.match(/صح \d.*?من غير إجابة \d/s)?.[0]);
ck('السؤال الغلط بيوضّح الصح وإجابته', (await p.locator('.rv-q.bad li.ok').count()) === 1 && (await p.locator('.rv-q.bad li.bad').count()) === 1);
ck('السؤال الصح بيقول صراحة «إجابتك وهي الصح»', (await p.locator('.rv-q.ok li.ok i').first().innerText()).includes('إجابتك وهي الصح'));
ck('السؤال الصح مالوش لون غلط', (await p.locator('.rv-q.ok li.bad').count()) === 0);
await p.screenshot({ path: OUT + '/3-open-review.png', fullPage: true });
await p.check('#rvWrong');
ck('«الغلط بس» بيخفي الصح', (await p.locator('.rv-q:visible').count()) === 2);
await p.screenshot({ path: OUT + '/4-wrong-only.png', fullPage: true });
// 3) ترتيب بعيد + مش مترتب
M.rank = { ranked: true, contest: 'م', at: '2026-11-30T20:00:00Z', rank: 9, of: 12, ahead: 8 }; p = await run('low'); await p.click('[data-review]'); await p.waitForSelector('.rv-rank');
ck('ترتيب بعيد: تشجيع بدون مقارنة جارحة', /كمّل يا مينا/.test(await p.locator('.rv-rank').innerText()));
M.rank = { ranked: false }; p = await run('none'); await p.click('[data-review]'); await p.waitForSelector('.ex-result');
ck('من غير مسابقة/ترتيب: مفيش كارت ترتيب', (await p.locator('.rv-rank').count()) === 0);
// 4) فشل السيرفر
const ctx2 = await b.newContext({ viewport: { width: 360, height: 780 } }); const pg = await ctx2.newPage();
await pg.route('http://t.test/**', r => { let q = new URL(r.request().url()).pathname; if (q === '/') q = '/student.html'; r.fulfill({ contentType: q.endsWith('.js') ? 'text/javascript' : q.endsWith('.css') ? 'text/css' : 'text/html', body: readFileSync(B + q.slice(1)) }); });
await pg.route('**/rest/v1/rpc/**', r => { const n = r.request().url().split('/').pop(); if (n === 'kt_student_home') return r.fulfill({ contentType: 'application/json', body: JSON.stringify({ name: 'مينا', attendance: { recent: [] }, exams: [], results: [{ examId: 'E1', title: 'ت', score: 1, max: 2, at: '2026-12-01T10:00:00Z' }] }) }); r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ message: 'not_found' }) }); });
await pg.goto('http://t.test/student.html#t=' + TOKEN); await pg.waitForSelector('[data-review]'); await pg.click('[data-review]'); await pg.waitForSelector('#rvBack');
ck('خطأ من السيرفر: رسالة هادية وزرار رجوع', /مقدرناش نفتح المراجعة/.test(await pg.locator('body').innerText()));
await b.close(); console.log(bad ? 'FAILED ' + bad : 'ALL REVIEW CHECKS PASSED'); process.exit(bad ? 1 : 0);
