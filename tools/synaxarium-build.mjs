/* خدمة ثانوي — بناء بيانات السنكسار (tools/synaxarium-build.mjs)
 * المدخل: ملف السنكسار بصيغة markdown (نص الأنبا تكلا كما هو، 366 يوم).
 * المخرج:
 *   synaxarium/synaxarium-index.js   فهرس العناوين فقط (خفيف، بيتحمّل مع التطبيق)
 *   synaxarium/synaxarium-mNN.js     نص كل شهر كامل (بيتحمّل عند فتح يوم من الشهر)
 * النصوص تُنقل حرفيًا: لا تلخيص ولا تعديل. سكربت التحقق يتأكد من التطابق الكامل مع المصدر.
 *
 * التشغيل: node tools/synaxarium-build.mjs /path/to/synaxarium-coptic.md
 */
import fs from 'node:fs';
import path from 'node:path';

const SRC = process.argv[2];
if (!SRC) { console.error('usage: node tools/synaxarium-build.mjs <synaxarium.md>'); process.exit(2); }
const OUT = path.resolve('synaxarium');
fs.mkdirSync(OUT, { recursive: true });

const lines = fs.readFileSync(SRC, 'utf8').split('\n');
const months = [];          // [{no, name, days:{day:{no,entries}}}]
let cur = null, day = null, entry = null, started = false;
const pushEntry = () => { if (entry && day) { day.entries.push({ title: entry.title, text: entry.buf.join('\n').trim() }); } entry = null; };

for (const raw of lines) {
  const line = raw.replace(/\r$/, '');
  let m;
  if ((m = /^#\s+الشهر\s+.*?:\s*(.+?)\s*$/.exec(line))) {
    pushEntry(); day = null;
    cur = { no: months.length + 1, name: m[1], days: {} };
    months.push(cur); started = true; continue;
  }
  if (!started) continue;
  if ((m = /^##\s+(\d+)\s+\S+\s*$/.exec(line))) {
    pushEntry();
    const n = Number(m[1]);
    day = { no: n, entries: [] };
    cur.days[n] = day; continue;
  }
  if ((m = /^###\s+(.+?)\s*$/.exec(line))) {
    pushEntry(); entry = { title: m[1], buf: [] }; continue;
  }
  if (/^#\s+/.test(line)) { pushEntry(); continue; }
  if (entry) entry.buf.push(line);
}
pushEntry();

/* سطر الفاصل --- بين الأيام لا ينتمي لنص أي تذكار */
for (const mo of months) for (const k of Object.keys(mo.days)) {
  mo.days[k].entries.forEach(e => { e.text = e.text.replace(/\n*^---\s*$/gm, '').trim(); });
}

/* تحقق */
const bad = [];
if (months.length !== 13) bad.push('عدد الشهور ' + months.length);
months.forEach(mo => {
  const want = mo.no === 13 ? 6 : 30;
  const got = Object.keys(mo.days).length;
  if (got !== want) bad.push(`شهر ${mo.no} (${mo.name}): ${got} يوم بدل ${want}`);
  for (let d = 1; d <= want; d++) if (!mo.days[d]) bad.push(`شهر ${mo.no} يوم ${d} ناقص`);
});
let entries = 0;
months.forEach(mo => Object.values(mo.days).forEach(d => {
  if (!d.entries.length) bad.push(`شهر ${mo.no} يوم ${d.no}: مفيش تذكارات`);
  d.entries.forEach(e => { entries++; if (!e.text) bad.push(`نص فاضي: ${mo.no}-${d.no} ${e.title}`); });
}));
if (bad.length) { console.error('فشل التحقق:\n' + bad.join('\n')); process.exit(1); }

/* كتابة الملفات */
const q = s => JSON.stringify(s);
const HEADER = '/* خدمة ثانوي — السنكسار القبطي: نص منقول حرفيًا من سنكسار الأنبا تكلا (st-takla.org).\n * الملف ده مُولَّد آليًا بـ tools/synaxarium-build.mjs — التعديل اليدوي بيتمسح عند إعادة التوليد.\n * المصدر: https://st-takla.org/Full-Free-Coptic-Books/Synaxarium-or-Synaxarion/Synexarium-or-Synexarion-index.html\n */\n';

const idx = {};
months.forEach(mo => Object.keys(mo.days).forEach(d => { idx[mo.no + '-' + d] = mo.days[d].entries.map(e => e.title); }));
fs.writeFileSync(path.join(OUT, 'synaxarium-index.js'),
  HEADER + `window.KTSynaxariumIndex=${q({ v: '1.0.0', months: months.map(m => m.name), days: idx })};\n`, 'utf8');

months.forEach(mo => {
  const days = {};
  Object.keys(mo.days).sort((a, b) => a - b).forEach(d => { days[mo.no + '-' + d] = mo.days[d].entries.map(e => ({ t: e.title, x: e.text })); });
  const body = `window.KTSynaxariumMonths=window.KTSynaxariumMonths||{};\nwindow.KTSynaxariumMonths[${mo.no}]=${q(days)};\n`;
  fs.writeFileSync(path.join(OUT, 'synaxarium-m' + String(mo.no).padStart(2, '0') + '.js'), HEADER + body, 'utf8');
});

const kb = f => (fs.statSync(path.join(OUT, f)).size / 1024).toFixed(0) + 'KB';
console.log('أيام: ' + months.reduce((a, m) => a + Object.keys(m.days).length, 0) + ' · تذكارات: ' + entries);
console.log('الفهرس: ' + kb('synaxarium-index.js'));
console.log(months.map(m => 'm' + String(m.no).padStart(2, '0') + ': ' + kb('synaxarium-m' + String(m.no).padStart(2, '0') + '.js')).join(' · '));
