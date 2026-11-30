/* اختبار تخطيط الصفحة الكاملة لبناء الامتحان على الموبايل: node test/exam-page.mjs */
import { chromium } from 'playwright-core';
import { readFileSync, mkdirSync } from 'fs';
const B = new URL('..', import.meta.url).pathname;
let bad = 0; const ck = (l, c, x = '') => { console.log(c ? 'ok    ' : '!!! FAIL', l, c ? '' : x); if (!c) bad++; };
const OUT = '/tmp/ec-shots'; mkdirSync(OUT, { recursive: true });
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const ctx = await b.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale: 'ar-EG' });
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
await page.evaluate(() => window.KTExamUI.open());
await page.click('#exmNew'); await page.waitForSelector('#exmSave');
const m = await page.evaluate(() => { const r = s => document.querySelector(s).getBoundingClientRect(), d = r('#examDialog'), f = r('.exm-foot'), bt = ['#exmSave', '#exmCancel', '#exmDelDraftB'].map(s => r(s).height);
  const ov = [...document.querySelectorAll('#exmBody *')].filter(e => { const b = e.getBoundingClientRect(); return b.width && (b.left < -1 || b.right > innerWidth + 1); }).length;
  return { dw: d.width, dh: d.height, fb: f.bottom, bt, ov, vh: innerHeight, vw: innerWidth, txt: document.getElementById('exmBody').innerText.length }; });
ck('الصفحة ماليه الشاشة كلها', m.dw === m.vw && m.dh === m.vh, JSON.stringify(m));
ck('شريط الحفظ ظاهر في آخر الشاشة', Math.abs(m.fb - m.vh) <= 1, String(m.fb));
ck('أزرار الحفظ/الإلغاء/حذف المسودة صغيرة (≤ 42px)', m.bt.every(h => h <= 42 && h >= 36), m.bt.join());
ck('مفيش حاجة طالعة بره عرض الشاشة', m.ov === 0, String(m.ov));
ck('مفيش فقرات شرح طويلة في أول الشاشة', !(await page.evaluate(() => document.getElementById('exmBody').innerText)).includes('بتتسجّل تلقائي أول بأول'));
await page.fill('#exfTitle', 'امتحان'); await page.fill('.exm-q [data-f="text"]', 'س'); 
await page.evaluate(() => { const q = document.querySelector('.exm-q'); q.querySelectorAll('[data-opt]').forEach((i, k) => { i.value = 'ج' + k; i.dispatchEvent(new Event('input', { bubbles: true })); }); });
await page.evaluate(() => document.getElementById('exmBody').scrollTo(0, 99999));
ck('زر حفظ ظاهر بعد النزول لآخر الصفحة', await page.evaluate(() => { const b = document.getElementById('exmSave').getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight + 1; }));
await page.click('#exmSave'); await page.waitForSelector('.exm-ok');
ck('الحفظ بيرجع لقايمة الامتحانات صفحة كاملة', await page.evaluate(() => !!document.querySelector('.exm-row') && document.getElementById('exmNew').getBoundingClientRect().bottom <= innerHeight + 1));
console.log(bad ? '\n' + bad + ' FAILED' : '\nALL PASS');
await b.close(); process.exit(bad ? 1 : 0);
