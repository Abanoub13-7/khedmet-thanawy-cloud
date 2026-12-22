/* UX sweep: the served app's screens at three viewports, with measurements.
   Temporary tooling for the design pass; not part of the gate. */
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/* جذر الموقع: KTGATE_ROOT، وإلا جذر الريبو اللي فيه السكربت (tools/gate/../../) */
const ROOT = path.resolve(process.env.KTGATE_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..'));
/* مكان الصور: UXSHOTS_DIR، وإلا /downloads */
const SHOTS = process.env.UXSHOTS_DIR || '/downloads';
/* عنوان موقع جاهز: KTGATE_URL. لو موجود، السكربت يقيس الموقع المنشور نفسه بدل ما يخدم الشجرة محليًا */
const LIVE_URL = process.env.KTGATE_URL || '';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' };

function startServer() {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    let rel = decodeURIComponent(u.pathname);
    if (rel === '/' || rel === '') rel = '/index.html';
    const file = path.join(ROOT, rel);
    if (!file.startsWith(ROOT) || !existsSync(file)) { res.writeHead(404); res.end('nf'); return; }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(readFileSync(file));
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ server, port: server.address().port })));
}

async function loadChromium() {
  const cands = [process.env.KTGATE_DEPS ? path.join(process.env.KTGATE_DEPS, 'node_modules/playwright-core/index.js') : null, '/workspace/gate-deps/node_modules/playwright-core/index.js'].filter(Boolean);
  for (const c of cands) { if (!existsSync(c)) continue; try { const m = await import('file://' + c); return m.chromium || (m.default && m.default.chromium); } catch (_) { } }
  return null;
}

const SEED = () => {
  const st = window.KTData.state;
  window.KTData.setAccountScope('ux-sweep');
  if (window.KTRole && window.KTRole.set) window.KTRole.set({ role: 'admin', name: 'ا.ابانوب اسحق', canManageAccounts: true, userId: 'u-ux' });
  const grades = ['أولى ثانوي', 'تانية ثانوي', 'تالتة ثانوي'];
  const names = ['مارينا فؤاد', 'ستيفن ألبير', 'أبانوب كرم', 'كيرلس ماجد', 'مريم عادل', 'يوستينا سامح', 'بيشوي رفعت', 'دميانة نبيل', 'ميخائيل صابر', 'فيرينا هاني'];
  st.servants = [
    { id: 'V001', name: 'ت.شيرين جاد', phone: '01000000001', active: true, skill: 'تانية ثانوي' },
    { id: 'V004', name: 'ت.نرمين رابح', phone: '01000000002', active: true, skill: 'أولى ثانوي' },
    { id: 'V005', name: 'ت.حنان ارساني', phone: '01000000003', active: true, skill: 'تالتة ثانوي' },
  ];
  st.students = names.map((n, i) => ({ id: 'S' + (i + 1), name: n, grade: grades[i % 3], gender: i % 2 ? 'بنت' : 'ولد', active: i !== 9, phone: '0110000' + (1000 + i), contactNumber: '0110000' + (1000 + i), whatsappNumber: i % 3 ? '0110000' + (1000 + i) : '', education: '', birthDate: '', notes: '', address: 'عين جالوت' }));
  const d = (off) => { const x = new Date(Date.now() + off * 86400000); return x.toISOString().slice(0, 10); };
  st.meetings = [
    { id: 'W-' + d(-7), date: d(-7), slot: d(-7), name: 'اجتماع الخدمة', grade: '', type: 'weekly', status: 'completed', lifecycle: 'completed', startTime: '18:00', endTime: '20:00', notes: '', finalizedAt: new Date().toISOString(), distributionApprovedAt: new Date().toISOString(), attendanceCompletedAt: new Date().toISOString(), segments: [{ id: 'G1', title: 'التسبحة', servantId: 'V001', servantName: 'ت.شيرين جاد', start: '18:00', end: '18:30', notes: '' }, { id: 'G2', title: 'الدرس', servantId: 'V004', servantName: 'ت.نرمين رابح', start: '18:30', end: '19:15', notes: '' }, { id: 'G3', title: 'الختام', servantId: '', servantName: '', duration: 15, notes: '' }], classAssignments: [{ id: 'C1', grade: 'أولى ثانوي', servantId: 'V004', servantName: 'ت.نرمين رابح' }] },
    { id: 'W-' + d(1), date: d(1), slot: d(1), name: 'اجتماع الخدمة', grade: '', type: 'weekly', status: 'upcoming', lifecycle: 'distribution_ready', startTime: '18:00', endTime: '20:00', notes: 'نحضر درس عن الميلاد', segments: [{ id: 'G4', title: 'التسبحة', servantId: 'V001', servantName: 'ت.شيرين جاد', start: '18:00', end: '18:30', notes: '' }, { id: 'G5', title: 'الدرس', servantId: 'V005', servantName: 'ت.حنان ارساني', start: '18:30', end: '19:20', notes: '' }, { id: 'G6', title: 'أسئلة', servantId: '', servantName: '', duration: 10, notes: '' }], classAssignments: [], distributionApprovedAt: new Date().toISOString(), distSavedAt: new Date().toISOString() },
    { id: 'W-' + d(8), date: d(8), slot: d(8), name: 'اجتماع الخدمة', grade: '', type: 'weekly', status: 'upcoming', lifecycle: 'preparing', startTime: '18:00', endTime: '20:00', notes: '', segments: [], classAssignments: [] },
  ];
  st.attendance = st.students.slice(0, 7).map((s, i) => ({ id: 'A' + i, meetingId: st.meetings[0].id, studentId: s.id, status: i < 5 ? 'present' : (i === 5 ? 'absent' : 'excused'), at: new Date().toISOString() }));
  st.auditLog = [];
  st.outreach = st.students.slice(0, 4).map((s, i) => ({ id: 'O' + i, studentId: s.id, studentName: s.name, channel: 'whatsapp', status: i % 2 ? 'sent' : 'pending', createdAt: new Date().toISOString(), note: '' }));
  st.settings = Object.assign(st.settings || {}, {
    weeklyStart: d(-28), showSaints: true,
    contests: [{ id: 'CT1', name: 'مسابقة الميلاد', from: d(-10), to: d(20), teams: [], exams: [{ id: 'EX1', name: 'اختبار الميلاد', max: 20, points: 10 }], scores: { EX1: { S1: 12, S2: 9, S3: 15 } }, prizes: [] }],
    exams: [{ id: 'E1', name: 'امتحان المزمور', grade: 'أولى ثانوي', questions: [] }],
    regularitySettings: { regular: 90, follow: 75 },
  });
  const gate = document.getElementById('ktCloudGate'); if (gate) gate.remove();
  const boot = document.getElementById('bootOverlay'); if (boot) boot.hidden = true;
  document.body.classList.remove('locked');
  window.KTDiag.go('dashboard');
};

const SCREENS = [
  { id: 'dashboard', go: 'dashboard' },
  { id: 'students', go: 'students' },
  { id: 'servants', go: 'servants' },
  { id: 'plans', go: 'plans' },
  { id: 'plan-detail', go: 'plans', tab: 'all', click: '#planMeetingsList [data-open-plan]' },
  { id: 'attendance', go: 'attendance' },
  { id: 'outreach', go: 'outreach' },
  { id: 'contests', go: 'contests' },
  { id: 'regularity', go: 'regularity' },
  { id: 'reports', go: 'reports' },
  { id: 'settings', go: 'settings' },
];

const MEASURE = () => {
  const out = { scrollW: document.documentElement.scrollWidth, innerW: window.innerWidth, overflow: document.documentElement.scrollWidth - window.innerWidth, smallTargets: 0, tiny: [], widest: null };
  const clickable = [...document.querySelectorAll('button, a, [role=button], input, select, textarea')].filter(e => e.offsetParent !== null);
  clickable.forEach(e => { const r = e.getBoundingClientRect(); if (r.width && r.height && (r.height < 40 || r.width < 40)) { out.smallTargets++; if (out.tiny.length < 6) out.tiny.push((e.id || e.className || e.tagName) + ':' + Math.round(r.width) + 'x' + Math.round(r.height)); } });
  let worst = 0, worstEl = null;
  [...document.querySelectorAll('body *')].forEach(e => { const r = e.getBoundingClientRect(); if (r.width > worst && e.offsetParent !== null) { worst = r.width; worstEl = e.id || e.className || e.tagName; } });
  out.widest = worstEl + ':' + Math.round(worst);
  return out;
};

(async () => {
  let server = null, port = 0;
  if (LIVE_URL) {
    console.log('measuring the served build at ' + LIVE_URL);
  } else {
    ({ server, port } = await startServer());
    if (!existsSync(path.join(ROOT, 'index.html'))) { console.log('no index.html under ' + ROOT); process.exit(1); }
  }
  const base = LIVE_URL ? LIVE_URL.replace(/\/$/, '') : 'http://127.0.0.1:' + port;
  const chromium = await loadChromium();
  if (!chromium) { console.log('no chromium'); process.exit(1); }
  const browser = await chromium.launch({ executablePath: process.env.KTGATE_CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox', '--disable-dev-shm-usage'] });
  const report = [];
  for (const vp of [{ n: 'phone', w: 390, h: 844 }, { n: 'tablet', w: 768, h: 1024 }, { n: 'desktop', w: 1440, h: 900 }]) {
    const ctx = await browser.newContext({ viewport: { width: vp.w, height: vp.h }, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
    await ctx.route('**/*.supabase.co/**', r => r.abort());
    await ctx.route('**/supabase.co/**', r => r.abort());
    const p = await ctx.newPage();
    const errs = [];
    p.on('pageerror', e => errs.push(e.message.split('\n')[0]));
    await p.goto(base + '/', { waitUntil: 'domcontentloaded', timeout: 25000 });
    await p.waitForSelector('#dashboardView', { timeout: 20000 });
    await p.evaluate(SEED);
    await p.waitForTimeout(500);
    for (const s of SCREENS) {
      try {
        await p.evaluate(v => { window.KTDiag.go(v); }, s.go);
        await p.waitForTimeout(450);
        if (s.tab) { const t = await p.$('#planTabs [data-tab="' + s.tab + '"]'); if (t) { await t.click(); await p.waitForTimeout(350); } }
        if (s.click) { const el = await p.$(s.click); if (el) { await el.click({ timeout: 5000 }).catch(() => { }); await p.waitForTimeout(600); } }
        const m = await p.evaluate(MEASURE);
        await p.screenshot({ path: path.join(SHOTS, `ux-${vp.n}-${s.id}.png`) });
        report.push({ vp: vp.n, screen: s.id, ...m });
      } catch (e) { report.push({ vp: vp.n, screen: s.id, err: String(e.message).split('\n')[0] }); }
    }
    if (errs.length) report.push({ vp: vp.n, pageErrors: errs.slice(0, 5) });
    await ctx.close();
  }
  await browser.close();
  if (server) server.close();
  console.log(JSON.stringify(report, null, 1));
})();
