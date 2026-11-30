/* اختبار بصري ووظيفي لصفحة الطالب + منطق الكارنيه (يشتغل بموك، بدون سيرفر حقيقي)
   node test/student-page.mjs  (من داخل مجلد الريبو، مع playwright-core وchrome) */
import { chromium } from 'playwright-core';
import { readFileSync, existsSync, mkdirSync } from 'fs';
const B = new URL('..', import.meta.url).pathname;
let bad = 0; const ck = (l, c, x = '') => { console.log(c ? 'ok    ' : '!!! FAIL', l, x); if (!c) bad++; };
const OUT = '/tmp/stu-shots'; mkdirSync(OUT, { recursive: true });

const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'ar-EG' });

/* تقديم ملفات الريبو كموقع */
async function serveApp(page) {
  await page.route('http://t.test/**', r => {
    let p = decodeURIComponent(new URL(r.request().url()).pathname);
    if (p === '/' || p === '/index.html') p = '/student.html';
    const f = B + p.slice(1);
    if (existsSync(f) && !f.endsWith('/')) {
      const ext = p.split('.').pop();
      const ct = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', woff2: 'font/woff2', webmanifest: 'application/manifest+json' }[ext] || 'application/octet-stream';
      r.fulfill({ contentType: ct, body: readFileSync(f) });
    } else r.fulfill({ status: 404, body: 'nf' });
  });
}

/* بيانات موك */
const TOKEN = 'AbCdEfGhIjKlMnOpQrStUv';
const HOME = {
  name: 'مينا عادل فؤاد', grade: 'تانية ثانوي', education: 'عام', gender: 'ولد', photo: '',
  attendance: { present: 9, absent: 2, excused: 1, recent: [
    { date: '2026-11-27', meeting: 'اجتماع الجمعة', status: 'present' },
    { date: '2026-11-20', meeting: 'اجتماع الجمعة', status: 'present' },
    { date: '2026-11-13', meeting: 'اجتماع الجمعة', status: 'absent' }] },
  exams: [{ id: 'E1', title: 'امتحان إنجيل مرقس — الإصحاح الأول', count: 3, durationMin: 5, status: 'open' }],
  results: [{ examId: 'E0', title: 'امتحان تكوين ١', score: 8, max: 10, at: '2026-11-15' }]
};
const EXAM = {
  attemptId: 'att-1', title: HOME.exams[0].title, durationMin: 5, secondsLeft: 300,
  questions: [
    { text: 'كم إصحاح في إنجيل مرقس؟', type: 'mcq', options: ['١٤', '١٦', '١٢'] },
    { text: 'من كاتب إنجيل مرقس؟', type: 'mcq', options: ['متى', 'لوقا', 'مرقس'] },
    { text: 'إنجيل مرقس هو أول الأناجيل كتابة.', type: 'tf', options: ['صح', 'غلط'] }]
};

/* 1) منطق الكارنيه (payload/parse) */
{
  const page = await ctx.newPage();
  await page.route('http://t.test/**', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body></body></html>' }));
  await page.goto('http://t.test/index.html');
  await page.addScriptTag({ content: readFileSync(B + 'qr-attendance.js', 'utf8') });
  const r = await page.evaluate(() => {
    const P = window.KTQR;
    return {
      pTok: P.payload({ id: 'S-1', examToken: 'AbCdEfGhIjKlMnOpQrStUv' }),
      pLegacy: P.payload({ id: 'S-1' }),
      pOld: P.payload('S-9'),
      rId: P.parse('KT1:S-abc-123'),
      rTok: P.parse('http://t.test/student.html#t=AbCdEfGhIjKlMnOpQrStUv'),
      rBad: P.parse('https://example.com/other')
    };
  });
  ck('payload بالرمز = لينك صفحة الطالب', r.pTok === 'http://t.test/student.html#t=AbCdEfGhIjKlMnOpQrStUv', r.pTok);
  ck('payload بدون رمز = KT1 احتياطي', r.pLegacy === 'KT1:S-1');
  ck('payload بالرقم مباشرة (توافق)', r.pOld === 'KT1:S-9');
  ck('parse صيغة KT1 القديمة', r.rId && r.rId.id === 'S-abc-123');
  ck('parse لينك الكارنيه الجديد', r.rTok && r.rTok.token === 'AbCdEfGhIjKlMnOpQrStUv');
  ck('parse نص غريب = null', r.rBad === null);
  await page.close();
}

/* 2) صفحة الطالب: الرئيسية + الامتحان + النتيجة */
{
  const page = await ctx.newPage();
  page.on('pageerror', e => { console.log('PAGEERR', e.message); bad++; });
  await serveApp(page);
  let submitCalls = 0;
  await page.route('**/rest/v1/rpc/**', async r => {
    const name = r.request().url().split('/').pop();
    if (name === 'kt_exam_submit' && ++submitCalls === 1) { /* أول تسليم يفشل زي خطأ 42702 الحقيقي من بوستجرس */
      return r.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ code: '42702', message: 'column reference "score" is ambiguous' }) });
    }
    const body = name === 'kt_student_home' ? HOME : name === 'kt_exam_start' ? EXAM : name === 'kt_exam_submit' ? { score: 2, max: 3 } : {};
    r.fulfill({ contentType: 'application/json', body: JSON.stringify(body) });
  });
  await page.goto('http://t.test/student.html#t=' + TOKEN);
  await page.waitForSelector('.stu-hero', { timeout: 8000 });
  const txt = await page.evaluate(() => document.body.innerText);
  ck('ترحيب باسم الطالب', txt.includes('أهلاً يا مينا'), txt.split('\n').slice(0, 6).join('|'));
  ck('الاسم الكامل ظاهر', txt.includes('مينا عادل فؤاد'));
  ck('نسبة الحضور', txt.includes('75%'));
  ck('كارت امتحان متاح', txt.includes('ابدأ الامتحان'));
  ck('النتايج ظاهرة', txt.includes('8 / 10'));
  ck('مفيش كلمة «مخدوم» في الصفحة', !txt.includes('مخدوم'));
  await page.waitForTimeout(400);
  await page.screenshot({ path: OUT + '/1-home.png', fullPage: true });

  await page.click('text=ابدأ الامتحان');
  await page.waitForSelector('.ex-q', { timeout: 5000 });
  const qn = await page.locator('.ex-q').count();
  ck('3 أسئلة ظاهروا', qn === 3, String(qn));
  ck('التايمر شغال', await page.locator('#exTimer').innerText() === '05:00' || (await page.locator('#exTimer').innerText()).startsWith('04:'));
  const tfOpts = await page.locator('.ex-q').nth(2).locator('.ex-opt').allInnerTexts();
  ck('سؤال صح/غلط باختيارين', tfOpts.length === 2 && tfOpts[0].includes('صح') && tfOpts[1].includes('غلط'), JSON.stringify(tfOpts));
  const secs = await page.locator('.ex-sec').allInnerTexts();
  ck('عناوين الأقسام: اختر الأول وبعدين صح/غلط', secs.length === 2 && secs[0].includes('اختر') && secs[1].includes('صح أم غلط'), JSON.stringify(secs));
  await page.waitForTimeout(300);
  await page.screenshot({ path: OUT + '/2-exam.png', fullPage: true });

  // آخر اختيار في الصفحة لازم يكون ظاهر بالكامل ومتغطّيش بزرار التسليم عند النزول لآخر الصفحة
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.waitForTimeout(250);
  const bottomCheck = await page.evaluate(() => {
    const opts = document.querySelectorAll('.ex-opt');
    const last = opts[opts.length - 1].getBoundingClientRect();
    const btn = document.getElementById('exSubmit').getBoundingClientRect();
    return { lastBottom: last.bottom, lastTop: last.top, btnTop: btn.top, vh: innerHeight };
  });
  ck('آخر اختيار ظاهر كامل جوه الشاشة', bottomCheck.lastTop >= 0 && bottomCheck.lastBottom <= bottomCheck.vh, JSON.stringify(bottomCheck));
  ck('زرار التسليم مش بيغطّي آخر اختيار', bottomCheck.lastBottom <= bottomCheck.btnTop, JSON.stringify(bottomCheck));
  await page.screenshot({ path: OUT + '/2-exam-bottom.png' });

  // إجابة الأسئلة التلاتة
  await page.locator('.ex-q').nth(0).locator('.ex-opt').nth(1).click();
  await page.locator('.ex-q').nth(1).locator('.ex-opt').nth(0).click();
  await page.locator('.ex-q').nth(2).locator('.ex-opt').nth(0).click();
  ck('العداد 3/3', (await page.locator('#exDone').innerText()) === '3');
  page.on('dialog', d => d.accept());
  await page.click('#exSubmit');
  await page.waitForSelector('#exErr', { timeout: 5000 });
  ck('فشل التسليم بيبين رسالة واضحة', (await page.locator('#exErr').innerText()).includes('التسليم ما تمّش'));
  ck('إجابات الطالب لسه موجودة بعد الفشل', (await page.locator('.ex-opt.sel').count()) === 3);
  ck('الزرار رجع متاح للمحاولة', await page.locator('#exSubmit').isEnabled());
  const t1 = await page.locator('#exTimer').innerText(); await page.waitForTimeout(1300);
  const t2 = await page.locator('#exTimer').innerText();
  ck('العداد مكمّل بعد فشل التسليم (مش متجمّد)', t1 !== t2, t1 + ' -> ' + t2);
  await page.screenshot({ path: OUT + '/2-submit-error.png' });
  await page.click('#exSubmit');
  await page.waitForSelector('.ex-result', { timeout: 5000 });
  const res = await page.evaluate(() => document.body.innerText);
  ck('شاشة النتيجة 2/3', res.includes('2') && res.includes('/ 3'));
  await page.waitForTimeout(300);
  await page.screenshot({ path: OUT + '/3-result.png', fullPage: true });
  await page.close();
}

/* 3) حالات الخطأ */
{
  const page = await ctx.newPage();
  await serveApp(page);
  /* الرمز الغلط بيرجع 200 مع {"error":"bad_token"} (من غير exception عشان عدّاد التخمين يتسجّل) */
  await page.route('**/rest/v1/rpc/**', r => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ error: 'bad_token' }) }));
  await page.goto('http://t.test/student.html#t=' + TOKEN);
  await page.waitForSelector('.stu-err', { timeout: 8000 });
  const t = await page.evaluate(() => document.body.innerText);
  ck('رمز غلط = رسالة مفهومة', t.includes('اللينك ده مش شغال'));
  await page.close();
}
{
  const page = await ctx.newPage();
  await serveApp(page);
  await page.goto('http://t.test/student.html');
  await page.waitForSelector('.stu-err', { timeout: 5000 });
  ck('بدون رمز = رسالة مفهومة', (await page.evaluate(() => document.body.innerText)).includes('مش شغال'));
  await page.close();
}

await b.close();
console.log(bad ? 'FAILED: ' + bad : 'ALL PASS');
process.exit(bad ? 1 : 0);
