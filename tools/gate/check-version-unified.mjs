#!/usr/bin/env node
/* بوابة ما قبل الدفع: ترفض دفع كوميت إصداره غير موحّد.
 *
 * السبب: 4d9834d اتدفع وVERSION فيه لسه 2.6.97 بينما المانيفست والكود على 2.6.98، لأن ذاكرة
 * الـstat في نظام الملفات ده خبّت الملفات المعدّلة عن git status. البوابة دي بتقرا الملفات
 * نفسها (من الشغّال أو من HEAD) وما بتعتمدش على git status أصلًا.
 *
 * الاستخدام:
 *   node tools/gate/check-version-unified.mjs            # الشغّال + HEAD
 *   node tools/gate/check-version-unified.mjs --head      # HEAD بس
 *   node tools/gate/check-version-unified.mjs --root DIR  # مجلد تاني (للفحص نفسه)
 */
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = (() => {
  const i = process.argv.indexOf('--root');
  return i >= 0 ? process.argv[i + 1] : join(HERE, '..', '..');
})();
const HEAD_ONLY = process.argv.includes('--head');

const readAt = (rel, fromHead) => {
  if (fromHead) {
    try { return execFileSync('git', ['-C', ROOT, 'show', 'HEAD:' + rel], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }); }
    catch (_) { return null; }
  }
  const p = join(ROOT, rel);
  return existsSync(p) ? readFileSync(p, 'utf8') : null;
};

const grab = (text, re) => { const m = text ? text.match(re) : null; return m ? m[1] : null; };

export function versionsOf(read) {
  const backup = read('backup-service.js');
  const sw = read('service-worker.js');
  const html = read('index.html');
  const manifest = read('tools/gate/shell-manifest.json');
  return {
    APP_VERSION: grab(backup, /APP_VERSION\s*=\s*'([^']+)'/),
    SW: grab(sw, /const VERSION\s*=\s*'([^']+)'/),
    meta: grab(html, /name="kt-version"\s+content="([^"]+)"/),
    about: grab(html, /النسخة السحابية\s+([0-9]+\.[0-9]+\.[0-9]+)/),
    manifest: grab(manifest, /"version"\s*:\s*"([^"]+)"/),
  };
}

const norm = v => (v || '').replace(/^v\d+-/, '').replace(/-cloud$/, '');

export function compare(v) {
  const want = norm(v.APP_VERSION);
  const out = [];
  if (!want) out.push('APP_VERSION: مش موجود');
  const pairs = [['service-worker VERSION', norm(v.SW)], ['index.html meta', norm(v.meta)], ['index.html about', norm(v.about)], ['shell manifest', norm(v.manifest)]];
  for (const [name, got] of pairs) if (got !== want) out.push(name + ': ' + (got || 'مش موجود') + ' ≠ ' + (want || '?'));
  return out;
}

function main() {
  const problems = [];
  const modes = HEAD_ONLY ? [['HEAD', true]] : [['الشغّال', false], ['HEAD', true]];
  const seen = {};
  for (const [label, fromHead] of modes) {
    const v = versionsOf(rel => readAt(rel, fromHead));
    if (fromHead && !v.APP_VERSION) continue;        /* مفيش HEAD بعد */
    seen[label] = norm(v.APP_VERSION);
    const p = compare(v);
    if (p.length) problems.push(label + ': ' + p.join(' | '));
  }
  /* الشغّال وHEAD لازم يقولوا نفس الإصدار: كوميت بإصدار قديم وشجرة أحدث هو بالظبط
     اللي حصل لما ذاكرة الـstat خبّت ملفات الإصدار عن git add. */
  const w = seen['الشغّال'], h = seen['HEAD'];
  if (w && h && w !== h) problems.push('HEAD عند ' + h + ' والشغّال عند ' + w + ' — الكوميت ناقص ملفات الإصدار');
  if (problems.length) {
    console.error('VERSION NOT UNIFIED — الدفع مرفوض:\n' + problems.join('\n'));
    process.exit(1);
  }
  console.log('VERSION UNIFIED');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
