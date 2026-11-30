/* اختبار السنكسار في متصفح بدون رأس (نفس أسلوب test/note.mjs و test/swipe.mjs).
 * التشغيل: node test/synaxarium.mjs   (محتاج playwright-core + Google Chrome، زي باقي الاختبارات)
 * بيشتغل على test/synaxarium-harness.html — نفس ملفات التطبيق الحقيقية مع بيانات وهمية، من غير Supabase. */
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';

let bad = 0; const ck = (l, c, x = '') => { console.log((c ? 'ok    ' : '!!! FAIL ') + l + (x ? ' — ' + x : '')); if (!c) bad++; };
const root = path.resolve('.');
const port = 8731;
const srv = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], { cwd: root, stdio: 'ignore' });
await new Promise(r => setTimeout(r, 900));

const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: 'ar-EG', hasTouch: true, isMobile: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(String(e)));
page.on('console', m => { if (m.type() === 'error' && !/favicon/.test(m.text())) errors.push(m.text()); });
page.on('requestfailed', r => { if (!/favicon\.ico$/.test(r.url())) errors.push('requestfailed ' + r.url()); });
page.on('response', r => { if (r.status() >= 400 && !/favicon\.ico$/.test(r.url())) errors.push('HTTP ' + r.status() + ' ' + r.url()); });
const base = `http://127.0.0.1:${port}/test/synaxarium-harness.html`;
await page.goto(base, { waitUntil: 'load' });
await page.waitForSelector('#copticCard');

/* 1) بطاقة الرئيسية */
const card = await page.locator('#copticCard').innerText();
ck('البطاقة فيها سطر السنكسار', /السنكسار/.test(card), card.replace(/\n/g, ' | ').slice(0, 120));
ck('فيها زر اقرأ', await page.locator('#copticCard .syn-open em').count() === 1);
const boxTitles = await page.locator('#copticCard .syn-open span').innerText();
ck('عناوين اليوم ظاهرة في البطاقة', boxTitles.trim().length > 3, boxTitles.slice(0, 80));

/* 2) فتح السنكسار من البطاقة */
await page.locator('#copticCard .syn-open').click();
await page.waitForSelector('#synDialog[open]');
await page.waitForSelector('#synList .syn-e');
const entries = await page.locator('#synList .syn-e').count();
ck('التذكارات ظاهرة', entries > 0, String(entries));
const first = await page.locator('#synList .syn-e').first().innerText();
ck('النص الكامل معروض (أطول من العنوان)', first.length > 120, String(first.length));
const dayLabel = await page.locator('.syn-mid b').innerText();
ck('عنوان اليوم القبطي ظاهر', /[\u0600-\u06FF]/.test(dayLabel), dayLabel);

/* 3) اليوم اللي بعده */
const before = await page.locator('.syn-mid b').innerText();
await page.locator('#synNext').click();
await page.waitForTimeout(400);
const after = await page.locator('.syn-mid b').innerText();
ck('التنقل لليوم اللي بعده بيغيّر التاريخ', before !== after, before + ' → ' + after);
const stillEntries = await page.locator('#synList .syn-e').count();
ck('اليوم الجديد بيعرض تذكاراته', stillEntries > 0, String(stillEntries));

/* 4) زر النهارده */
await page.locator('#synToday').click();
await page.waitForTimeout(400);
ck('زر النهارده بيرجّع لتاريخ اليوم', (await page.locator('.syn-mid b').innerText()) === before);

/* 5) سكرين شوت موبايل */
await page.screenshot({ path: '/tmp/syn-mobile.png', fullPage: false });
await page.locator('#synDialog').evaluate(d => d.scrollTo(0, 520));
await page.waitForTimeout(250);
await page.screenshot({ path: '/tmp/syn-mobile-scrolled.png', fullPage: false });

/* 6) ديسكتوب */
await page.setViewportSize({ width: 1280, height: 900 });
await page.locator('#synDialog').evaluate(d => d.scrollTo(0, 0));
await page.waitForTimeout(300);
await page.screenshot({ path: '/tmp/syn-desktop.png' });

/* 7) إغلاق + التقويم + رسالة الجروب */
await page.locator('#synClose').click();
await page.setViewportSize({ width: 390, height: 844 });
await page.locator('#copticCard [data-co-open]').click();
await page.waitForSelector('#coDialog[open]');
const calText = await page.locator('#coBody').innerText();
ck('التقويم فيه سطر السنكسار', /السنكسار/.test(calText));
ck('مفيش مفتاح «إظهار تذكارات القديسين»', !/إظهار تذكارات القديسين/.test(calText));
await page.screenshot({ path: '/tmp/syn-calendar.png' });
await page.locator('#coBody [data-syn]').first().click();
await page.waitForSelector('#synDialog[open]');
ck('فتح السنكسار من التقويم شغال', await page.locator('#synList .syn-e').count() > 0);
await page.locator('#synClose').click();
await page.locator('#copticCard [data-co-open]').click();
await page.waitForSelector('#coDialog[open]');
await page.locator('#coBody [data-gm]').first().click();
await page.waitForSelector('#gmDialog[open]');
const gm = await page.locator('#gmText').inputValue();
ck('رسالة الجروب بتتجهز من السنكسار', gm.length > 40 && /تذكار/.test(gm), gm.slice(0, 90).replace(/\n/g, ' | '));
await page.locator('#gmClose').click();
await page.locator('#coClose').click();

/* 8) سلوك بدون نت: منع ملف الشهر → رسالة واضحة + زر إعادة المحاولة */
const p2 = await ctx.newPage();
const errs2 = [];
p2.on('pageerror', e => errs2.push(String(e)));
await p2.route('**/synaxarium/synaxarium-m*.js', r => r.abort());
await p2.goto(base, { waitUntil: 'load' });
await p2.waitForSelector('#copticCard .syn-open');
await p2.locator('#copticCard .syn-open').click();
await p2.waitForSelector('#synList .syn-err', { timeout: 8000 });
await p2.waitForTimeout(600);
const errText = await p2.locator('#synList .syn-err').innerText();
ck('بدون تحميل نص الشهر: رسالة واضحة + إعادة محاولة', /مقدرتش/.test(errText) && await p2.locator('#synRetry').count() === 1, errText.split('\n')[0]);
await p2.screenshot({ path: '/tmp/syn-offline.png' });
await p2.close();

/* 9) مفاتيح التاريخ القبطي: يوم ٣ بؤونة لازم يطلع فيه الأنبا إبرام (شفيع الكنيسة) */
const leap = await page.evaluate(() => {
  const X = window.KTSynax, K = window.KTCoptic;
  /* ندور على اليوم الميلادي اللي قبطيه 3 بؤونة في 2027 و2028 */
  const find = y => { for (let m = 0; m < 12; m++) for (let d = 1; d <= 28; d++) { const s = y + '-' + String(m + 1).padStart(2, '0') + '-' + String(d).padStart(2, '0'); const c = K.eff(s); if (c.month === 10 && c.day === 3) return s; } return null; };
  const a = find(2027), b = find(2028);
  return { a, b, ta: X.titles(a), tb: X.titles(b), pa: X.patron(a), pb: X.patron(b), msg: X.message(a) };
});
ck('٣ بؤونة ٢٠٢٧ فيه تذكارات', leap.ta.length > 0, String(leap.ta.length));
ck('الأنبا إبرام (شفيع الكنيسة) بيتعرف عليه', leap.pa === true && leap.ta.some(t => /الفيوم/.test(t)), leap.ta[0] || '');
ck('نفس اليوم في ٢٠٢٨ (سنة كبيسة) بيرجع نفس التذكارات', JSON.stringify(leap.ta) === JSON.stringify(leap.tb));
ck('رسالة الجروب بتذكر الشفيع', /إبرام/.test(leap.msg));

/* 10) ابتسامة على التطبيق الحقيقي: index.html بيحمّل الملفات كلها، ومفيش خطأ في أي سكربت.
       (من غير Supabase: كل طلبات *.supabase.co بتتمنع، فالتطبيق هيقف عند شاشة الخطأ زي المتوقع — المهم إن السكربتات كلها اشتغلت.) */
const p3 = await (await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ar-EG', serviceWorkers: 'block' })).newPage();
const errs3 = [];
p3.on('pageerror', e => errs3.push(String(e)));
await p3.route('**://*.supabase.co/**', r => r.abort());
await p3.goto(`http://127.0.0.1:${port}/index.html`, { waitUntil: 'load' });
await p3.waitForTimeout(1500);
const real = await p3.evaluate(() => ({
  syn: typeof window.KTSynax, idx: typeof window.KTSynaxariumIndex, cal: typeof window.KTCoptic, ui: typeof window.KTCopticUI,
  n: window.KTSynax ? window.KTSynax.titles(window.KTSynax.info ? new Date().toISOString().slice(0, 10) : '').length : -1
}));
ck('index.html الحقيقي حمّل synaxarium.js', real.syn === 'object' && real.idx === 'object' && real.cal === 'object' && real.ui === 'object', JSON.stringify(real));
ck('فهرس اليوم شغال في التطبيق الحقيقي', real.n > 0, String(real.n));
ck('مفيش أخطاء سكربت في index.html', errs3.length === 0, errs3.slice(0, 3).join(' | '));
await p3.close();

ck('مفيش أخطاء جافاسكريبت في الصفحة', errors.length === 0, errors.join(' | '));
ck('مفيش أخطاء في صفحة الاختبار التانية', errs2.length === 0, errs2.slice(0, 2).join(' | '));

await browser.close(); srv.kill();
console.log(bad ? '\nFAILED: ' + bad : '\nALL PASS');
process.exit(bad ? 1 : 0);
