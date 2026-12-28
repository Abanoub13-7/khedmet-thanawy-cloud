#!/usr/bin/env node
/* خدمة ثانوي — تكلفة التفاعل والتطبيق بيكمّل تنزيل الملفات في الخلفية (interaction-cost.mjs)
 *
 * السؤال اللي بيجاوب عليه: التطبيق بقى بيفتح أسرع، بس هل أول دقيقة استخدام بقت أبطأ؟
 * lazy.js بينزّل باقي الشاشات في وقت الفراغ بعد الفتح. على نت بطيء، التنزيل ده بينافس
 * كل لمسة. الملف ده بيقيس اللمسة نفسها في الحالتين: التنزيل شغال، والتنزيل متوقف.
 *
 * الإيقاف بيتم بالطريقة اللي المنتج نفسه بيحترمها: navigator.connection.saveData = true
 * (afterBoot بيتخطى السحب وقتها) — مش بتعديل في الكود عشان الاختبار.
 *
 * Usage:
 *   PLAYWRIGHT_PATH=... node tools/evidence/interaction-cost.mjs --base-url http://localhost:8899/ \
 *     --out /tmp/interaction.json [--runs 3] [--students 60]
 */
import fs from 'fs';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || 'playwright-core');

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) { const n = process.argv[i + 1]; if (n && !n.startsWith('--')) { args[a.slice(2)] = n; i++; } else args[a.slice(2)] = true; }
}
const BASE = args['base-url'] || 'http://localhost:8899/';
const OUT = args.out || '/tmp/interaction.json';
const RUNS = Number(args.runs || 3);
const N = Number(args.students || 60);
const SESSION = fs.readFileSync(args['session-file'] || '/tmp/b1/session.json', 'utf8').trim();
const KEY = 'sb-ljucxyyfyuyybrlvhawm-auth-token';
const CHROME = process.env.CHROME_PATH || '/usr/bin/google-chrome';
/* نفس بروفايل القياس بتاع B1: ٤٠٠ ك.ب/ث، ١٥٠ مللي تأخير، المعالج أبطأ ٤ مرات */
const PROFILE = { down: Math.round(400 * 1024 / 8), up: Math.round(400 * 1024 / 8), latency: 150, cpu: 4 };

const students = n => Array.from({ length: n }, (_, i) => ({
  id: 'S' + (i + 1), name: 'مخدوم رقم ' + (i + 1), grade: ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'][i % 3],
  active: true, gender: i % 2 ? 'بنت' : 'ولد', education: '', notes: '', address: '',
  phone: '0100000' + String(1000 + i), contactNumber: '0100000' + String(1000 + i),
  whatsappNumber: '0100000' + String(1000 + i), noWhatsapp: false, sameWhatsappContact: false,
  contactSchema: 1, legacyPhone: '', birthDate: '', createdAt: '2026-10-01', additionalPhones: [],
}));

async function once(browser, suppress) {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
  await ctx.addInitScript(([k, v, off]) => {
    try { localStorage.setItem(k, v); } catch (_) {}
    if (off) {
      /* نفس الطريقة اللي المنتج بيحترمها: توفير البيانات */
      try { Object.defineProperty(navigator, 'connection', { value: { saveData: true, effectiveType: '3g' }, configurable: true }); } catch (_) {}
    }
  }, [KEY, SESSION, suppress]);
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: PROFILE.latency, downloadThroughput: PROFILE.down, uploadThroughput: PROFILE.up, connectionType: 'cellular3g' });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: PROFILE.cpu });

  let inflight = 0, bytes = 0;
  page.on('request', () => { inflight++; });
  page.on('requestfinished', () => { inflight--; });
  page.on('requestfailed', () => { inflight--; });
  cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength || 0; });

  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 180000 });
  await page.waitForFunction(() => window.__ktAppReady === true, null, { timeout: 180000 });
  const readyAt = Date.now();

  /* نفس البداية في الحالتين: ٦٠ مخدوم في الذاكرة */
  await page.evaluate(list => {
    const st = window.KTData.state;
    st.students = list;
    window.KTData.refresh && window.KTData.refresh();
  }, students(N));

  /* المستخدم بيدوس بعد ثانيتين ونص من ما التطبيق يفتح — الوقت اللي السحب بيكون فيه شغال */
  await page.waitForTimeout(2500);
  const probe = await page.evaluate(() => ({
    saveData: !!(navigator.connection && navigator.connection.saveData),
    lazyFetched: performance.getEntriesByType('resource').filter(r => /(jsqr|qr-gen|qr-attendance|students-ui|exam-ui|reports-pdf|contest-ui|promotion-ui|synaxarium-index|rounds-ui|team-ui|data-hub|drive-backup|meetings-ui|meetings-pro|plan\.js|pdf\.js|pdf-loader|birthday-ui|followup|regularity-ui|outreach-ui|cards-render|xlsx)/.test(r.name)).length,
    resources: performance.getEntriesByType('resource').length,
  }));
  const atTap = { inflight, bytes };
  /* اللمسة الأولى: فتح شاشة المخدومين */
  const t0 = Date.now();
  await page.evaluate(() => window.go('students'));
  await page.waitForFunction(() => {
    const v = document.getElementById('studentsView');
    return v && v.classList.contains('active') && !v.querySelector('.kt-lazy-note') && (v.innerText || '').trim().length > 30;
  }, null, { timeout: 60000 });
  const openMs = Date.now() - t0;

  /* اللمسة الثانية: كتابة حرف في البحث — الحدث اللي المستخدم بيقيسه بإحساسه */
  const searchMs = await page.evaluate(async () => {
    const i = document.getElementById('studentSearch');
    if (!i) return null;
    const t = performance.now();
    i.focus(); i.value = 'مخدوم رقم 1';
    i.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
    return Math.round((performance.now() - t) * 10) / 10;
  });

  const bytesInFirst = Math.round((bytes - atTap.bytes) / 1024);
  await ctx.close();
  return { probe, openMs, searchMs, inflightAtTap: atTap.inflight, bytesAtTap: Math.round(atTap.bytes / 1024), bytesDuringInteraction: bytesInFirst, msToReady: readyAt - (readyAt - 0) };
}

const run = async () => {
  const browser = await chromium.launch({ executablePath: CHROME, headless: true, args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const out = { generatedAt: new Date().toISOString(), baseUrl: BASE, profile: PROFILE, students: N, runs: { sweepOn: [], sweepOff: [] } };
  for (let i = 0; i < RUNS; i++) {
    out.runs.sweepOn.push(await once(browser, false));
    out.runs.sweepOff.push(await once(browser, true));
    console.log('run', i + 1, '| on:', JSON.stringify(out.runs.sweepOn[i]), '| off:', JSON.stringify(out.runs.sweepOff[i]));
  }
  await browser.close();
  const med = a => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)]; };
  const sum = k => ({ on: med(out.runs.sweepOn.map(r => r[k])), off: med(out.runs.sweepOff.map(r => r[k])) });
  out.medians = { openMs: sum('openMs'), searchMs: sum('searchMs'), inflightAtTap: sum('inflightAtTap'), bytesDuringInteraction: sum('bytesDuringInteraction') };
  fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
  console.log('\nmedians (sweep on vs off):', JSON.stringify(out.medians));
  process.exit(0);
};
run().catch(e => { console.error('INTERACTION PROBE FAILED', e); process.exit(1); });
