/* تحقق من بيانات السنكسار: كل تذكار في ملفات synaxarium/ لازم يطابق المصدر حرفيًا.
 * التشغيل: node tools/synaxarium-verify.mjs /path/to/synaxarium-coptic.md */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const SRC = process.argv[2];
if (!SRC) { console.error('usage: node tools/synaxarium-verify.mjs <synaxarium.md>'); process.exit(2); }
const DIR = path.resolve('synaxarium');
let bad = 0;
const ck = (label, ok, extra = '') => { console.log((ok ? 'ok    ' : '!!! FAIL ') + label + (extra ? ' — ' + extra : '')); if (!ok) bad++; };

/* 1) قراءة المصدر بطريقة مستقلة عن سكربت البناء */
const src = fs.readFileSync(SRC, 'utf8');
const months = [];
let m = null, d = null, e = null;
const flush = () => { if (e) { e.text = e.buf.join('\n').replace(/\n*^---\s*$/gm, '').trim(); (d.entries ||= []).push(e); } e = null; };
for (const line of src.split('\n')) {
  let x;
  if ((x = /^#\s+الشهر\s(.*)$/.exec(line))) { flush(); d = null; m = { no: months.length + 1, name: x[1].split(':').pop().trim(), days: {} }; months.push(m); continue; }
  if (!m) continue;
  if ((x = /^##\s+(\d+)\s+(\S+)\s*$/.exec(line))) { flush(); d = { no: +x[1], entries: [] }; m.days[+x[1]] = d; continue; }
  if ((x = /^###\s+(.+?)\s*$/.exec(line))) { flush(); e = { title: x[1], buf: [] }; continue; }
  if (e) e.buf.push(line);
}
flush();

/* 2) تحميل الملفات المولَّدة */
const ctx = { window: {} };
vm.createContext(ctx);
const load = f => vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), ctx);
load('synaxarium-index.js');
for (const mo of months) load('synaxarium-m' + String(mo.no).padStart(2, '0') + '.js');
const IDX = ctx.window.KTSynaxariumIndex, MON = ctx.window.KTSynaxariumMonths;

ck('١٣ شهر', months.length === 13, String(months.length));
ck('الفهرس موجود', !!(IDX && IDX.days));
ck('كل ملفات الشهور محمّلة', Object.keys(MON || {}).length === 13);

let days = 0, entries = 0, mism = 0, empty = 0;
for (const mo of months) {
  const want = mo.no === 13 ? 6 : 30;
  ck(`شهر ${mo.no} (${mo.name}): ${want} يوم`, Object.keys(mo.days).length === want, String(Object.keys(mo.days).length));
  for (let day = 1; day <= want; day++) {
    days++;
    const s = mo.days[day], t = (MON[mo.no] || {})[mo.no + '-' + day], i = (IDX.days || {})[mo.no + '-' + day];
    if (!s || !t || !i) { mism++; console.log('!!! FAIL ناقص ' + mo.no + '-' + day); continue; }
    if (s.entries.length !== t.length || s.entries.length !== i.length) { mism++; console.log('!!! FAIL عدد ' + mo.no + '-' + day); continue; }
    s.entries.forEach((en, k) => {
      entries++;
      if (!en.text) empty++;
      if (en.title !== t[k].t) { mism++; console.log('!!! FAIL عنوان ' + mo.no + '-' + day + ' #' + (k + 1)); }
      if (en.text !== t[k].x) { mism++; console.log('!!! FAIL نص ' + mo.no + '-' + day + ' #' + (k + 1)); }
      if (en.title !== i[k]) { mism++; console.log('!!! FAIL فهرس ' + mo.no + '-' + day + ' #' + (k + 1)); }
    });
  }
}
ck('٣٦٦ يوم', days === 366, String(days));
ck('٨٦٩ تذكار', entries === 869, String(entries));
ck('كل النصوص موجودة (مفيش فاضي)', empty === 0, String(empty));
ck('كل النصوص مطابقة للمصدر حرفيًا', mism === 0, String(mism));
ck('مفيش HTML أو markdown جوه النصوص', !/<\/?[a-z][^>]*>/i.test(JSON.stringify(MON)));

/* 3) إجمالي عدد الحروف: نفس إجمالي المصدر (دليل إن مفيش نص اتقص) */
const sum = o => { let n = 0; for (const k in o) { const v = o[k]; if (typeof v === 'string') n += v.length; else if (v && typeof v === 'object') n += sum(v); } return n; };
let srcChars = 0;
for (const mo of months) for (const day in mo.days) for (const en of mo.days[day].entries) srcChars += en.title.length + en.text.length;
const genChars = sum(MON);
ck('إجمالي الحروف متساوي', srcChars === genChars, `${srcChars} vs ${genChars}`);

console.log(bad ? '\nFAILED: ' + bad : '\nALL PASS');
process.exit(bad ? 1 : 0);
