/* tools/gate/checks/static.mjs — L1: the checks that need no browser.
 *
 * These catch the three failure modes that caused this month's outages:
 * a stale precache list, an unbumped cache version, and a missing completion marker.
 */
import { read, exists, sha256, createRun, eq, truthy, falsy, contains, ROOT } from '../lib/harness.mjs';
import * as nodeFs from 'node:fs';
import vm from 'node:vm';
import * as nodePath from 'node:path';
import * as nodeCrypto from 'node:crypto';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { writeFileSync, readdirSync } from 'node:fs';
import { versionsOf as versionVersionsOf, compare as versionCompare } from '../check-version-unified.mjs';
import { createHash } from 'node:crypto';
import { parseSchema } from '../check-schema-drift.mjs';

const RPC_DRIFT_ALLOWLIST = [
  /* Present in the deployed database, absent from this repo. See docs/PROJECT-MAP.md §13. */
  'kt_push_save', 'kt_push_remove',
  'kt_exam_active', 'kt_exam_save', 'kt_exam_review', 'kt_exam_rank',
];

export function runStatic({ updateManifest = false } = {}) {
  const r = createRun('L1 static');
  const sw = read('service-worker.js');
  const html = read('index.html');

  /* ---- index.html: completion marker ---- */
  const lines = html.split('\n').map(s => s.trim()).filter(Boolean);
  r.check('I7', 'index.html ends with the kt-app-end marker', () =>
    truthy(lines[lines.length - 1].includes('kt-app-end'), 'last line is: ' + lines[lines.length - 1].slice(0, 60)));

  /* ---- SHELL parsing ---- */
  const shellBlock = /const SHELL = \[([\s\S]*?)\];/.exec(sw);
  r.check('I8', 'SHELL list is parseable', () => truthy(shellBlock, 'const SHELL = [...] not found'));
  const SHELL = shellBlock ? [...shellBlock[1].matchAll(/'(\.\/[^']+)'/g)].map(m => m[1].replace(/^\.\//, '')) : [];

  const missingFiles = SHELL.filter(f => !exists(f));
  r.check('I8', 'every precached file exists in the repo', () => eq(missingFiles.length, 0, 'missing: ' + missingFiles.join(', ')));

  const htmlScripts = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map(m => m[1]);
  const htmlCss = [...html.matchAll(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"/g)].map(m => m[1]);
  const htmlManifest = [...html.matchAll(/<link[^>]*rel="manifest"[^>]*href="([^"]+)"/g)].map(m => m[1]);
  const loaded = [...new Set([...htmlScripts, ...htmlCss, ...htmlManifest])];
  const notPrecached = loaded.filter(f => !SHELL.includes(f));
  r.check('I8', 'everything index.html loads is precached', () => eq(notPrecached.length, 0, 'not in SHELL: ' + notPrecached.join(', ')));

  const notLoaded = SHELL.filter(f => !loaded.includes(f) && !f.startsWith('assets/') && f !== '' && f !== 'index.html');
  r.check('I8', 'nothing dead in the precache list', () => eq(notLoaded.length, 0, 'in SHELL but not loaded by index.html: ' + notLoaded.join(', ')));

  /* ---- student page must stay out of the shell ---- */
  const studentInShell = SHELL.filter(f => /^student\.(html|js|css)$/.test(f));
  r.check('I10', 'student page is not precached', () => eq(studentInShell.length, 0, studentInShell.join(', ')));

  /* ---- cache version vs file contents ---- */
  const version = (/const VERSION = '([^']+)'/.exec(sw) || [])[1];
  r.check('I9', 'cache VERSION is a non-empty literal', () => truthy(version, 'const VERSION not found'));

  const manifestPath = path.join(ROOT, 'tools/gate/shell-manifest.json');
  const covered = [...SHELL, 'index.html', 'service-worker.js'].filter(f => exists(f));
  const hashes = Object.fromEntries(covered.map(f => [f, sha256(f)]));

  if (updateManifest) {
    writeFileSync(manifestPath, JSON.stringify({ version, files: hashes }, null, 2) + '\n');
    r.check('I9', 'manifest regenerated for ' + version, () => true);
  } else if (!exists('tools/gate/shell-manifest.json')) {
    r.check('I9', 'manifest exists', () => ({ ok: false, detail: 'run: node tools/gate.mjs --update-manifest' }));
  } else {
    const manifest = JSON.parse(read('tools/gate/shell-manifest.json'));
    r.check('I9', 'manifest matches the current cache VERSION', () => eq(manifest.version, version, 'manifest.version'));
    const changed = Object.keys(hashes).filter(f => manifest.files[f] !== hashes[f]);
    const added = Object.keys(hashes).filter(f => !(f in manifest.files));
    r.check('I9', 'no precached file changed without a VERSION bump', () =>
      ({ ok: changed.length === 0 && added.length === 0, detail: changed.concat(added).join(', ') }));
  }

  /* ---- I9, the one a commit cannot launder ----------------------------------------------
     The manifest above is a file the same commit can regenerate, so "changed a shell file without
     bumping" could be satisfied by running --update-manifest at the old VERSION. This compares
     against the PR's merge-base with main instead: history is the one thing a commit cannot
     rewrite. If VERSION is the same on both sides, no covered file may differ.
     Coverage is everything the version-tied cache holds: SHELL, the page, the worker, the lazy
     view files and the student page — not just the manifest's list. */
  const gitOut = (args) => {
    try { return execFileSync('git', ['-C', ROOT, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }); }
    catch (e) { return null; }
  };
  const treeOf = (rev) => {
    const out = gitOut(['ls-tree', '-r', '-z', rev]);
    if (out === null) return null;
    const m = new Map();
    for (const entry of out.split('\0')) {
      if (!entry) continue;
      const tab = entry.indexOf('\t');
      if (tab < 0) continue;
      const meta = entry.slice(0, tab).split(' ');
      m.set(entry.slice(tab + 1), meta[2]);
    }
    return m;
  };
  const versionAt = (rev) => {
    const src = gitOut(['show', rev + ':service-worker.js']);
    const m = src && /const VERSION = '([^']+)'/.exec(src);
    return m ? m[1] : null;
  };
  const lazyMapBlock = /var MAP = \{([\s\S]*?)\n  \};/.exec(read('lazy.js'));
  const lazyViewFiles = lazyMapBlock ? [...new Set([...lazyMapBlock[1].matchAll(/'([^']+\.(?:js|css))'/g)].map(m => m[1]))] : [];

  r.check('I9', 'a covered file changed only together with a VERSION bump (against the merge-base with main)', () => {
    let mb = (gitOut(['merge-base', 'HEAD', 'origin/main']) || '').trim();
    if (!mb) mb = (gitOut(['merge-base', 'HEAD', 'main']) || '').trim();
    if (!mb) {
      /* A shallow clone has no history to find a merge-base in. The job has network and a remote,
         so the check fetches what it needs instead of depending on a checkout setting someone has
         to remember. Only a fetch that fails makes this a failure, because then the check genuinely
         cannot answer — and it says that rather than passing. */
      gitOut(['fetch', '--no-tags', 'origin', '+refs/heads/main:refs/remotes/origin/main']);
      mb = (gitOut(['merge-base', 'HEAD', 'origin/main']) || '').trim();
      if (!mb) { gitOut(['fetch', '--unshallow', 'origin']); mb = (gitOut(['merge-base', 'HEAD', 'origin/main']) || '').trim(); }
      if (!mb) { gitOut(['fetch', '--deepen=500', 'origin']); mb = (gitOut(['merge-base', 'HEAD', 'origin/main']) || '').trim(); }
    }
    if (!mb) return { ok: false, detail: 'merge-base with origin/main not found even after fetching it — the check cannot answer, so it does not pass' };
    const baseTree = treeOf(mb);
    const headTree = treeOf('HEAD');
    if (!baseTree || !headTree) return { ok: false, detail: 'git ls-tree failed for ' + mb + ' or HEAD (shallow clone?)' };
    const vBase = versionAt(mb);
    const vHead = versionAt('HEAD');
    if (!vBase || !vHead) return { ok: false, detail: 'VERSION unreadable at ' + mb + ' or HEAD' };
    const coveredPaths = new Set([...SHELL, 'index.html', 'service-worker.js', ...lazyViewFiles, 'student.html', 'student.js', 'student.css']);
    const changed = [], added = [], removed = [];
    for (const f of coveredPaths) {
      const a = baseTree.get(f), b = headTree.get(f);
      if (a && !b) removed.push(f);
      else if (!a && b) added.push(f);
      else if (a && b && a !== b) changed.push(f);
    }
    const moved = changed.length + added.length + removed.length;
    /* The number has to go UP. "Different" let a commit set the version back to an older number
       with a changed file and pass: the cache name goes backwards and every device installs a
       bundle labelled older than the one it had. That is worse than the same-version case. */
    const num = (v) => {
      const m = /(\d+)\.(\d+)\.(\d+)/.exec(String(v || ''));
      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
    };
    const cmp = (a, b) => {
      for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] - b[i]; }
      return 0;
    };
    const nb = num(vBase), nh = num(vHead);
    if (!nb || !nh) return { ok: false, detail: 'VERSION is not a number at ' + mb.slice(0, 8) + ' or HEAD: ' + vBase + ' → ' + vHead };
    const order = cmp(nh, nb);
    if (order < 0) {
      return { ok: false, detail: 'the version went backwards: ' + vBase + ' → ' + vHead + ', with ' + moved + ' covered file(s) moved. Bump forward.' };
    }
    if (order === 0) {
      return { ok: moved === 0, detail: JSON.stringify({ version: vHead, mergeBase: mb.slice(0, 8), changed, added, removed }) };
    }
    return { ok: true, detail: JSON.stringify({ from: vBase, to: vHead, coveredFilesMoved: moved }) };
  });

  /* ---- I459: a check that names a file must name one that exists -------------------------
     I310 read `redesign.css` by name; the split deleted that file and the check went on reading
     an empty string. Any check that hardcodes a stylesheet path is one deletion away from testing
     nothing, so this scans the gate's own source for those literals and requires each to exist. */
  r.check('I459', 'every stylesheet a gate check reads by name exists in the tree', () => {
    const sources = ['tools/gate/checks/static.mjs', 'tools/gate/checks/unit.mjs', 'tools/gate/checks/browser.mjs']
      .filter(f => exists(f)).map(f => read(f)).join('\n');
    /* any quoted stylesheet name in a check, not only a read('...css') call: the first version of
       this looked for read() and missed browser.mjs naming './style.css' to delete it from the
       cache, which is exactly the same failure one layer down. */
    /* every filename a check mentions, not just stylesheets: the same property that broke I310,
       I44 and this check is that the gate hardcodes file names, so any change that moves a file
       breaks checks in layers nobody is looking at. One place, all three layers. A name that is
       deliberately absent from the tree is listed with its reason instead of being skipped. */
    const ABSENT_ON_PURPOSE = new Set([
      'package.json',          /* deliberately not in the repo: a root package.json changes how Vercel builds */
      'normalize-grants.sql',  /* named as data, not as a path: a substring of the deploy script's text */
      'rig.json',              /* named as data: a fileName argument handed to restore() in a unit check */
    ]);
    const named = [...new Set([...sources.matchAll(/['"]([A-Za-z0-9][A-Za-z0-9_.\/-]*\.(?:css|js|mjs|html|json|sql))['"]/g)]
      .map(m => m[1].replace(/^\.\//, ''))
      .filter(f => !f.includes('/') || f.startsWith('tools/') || f.startsWith('supabase/'))) ]
      .filter(f => !ABSENT_ON_PURPOSE.has(f));
    const missing = named.filter(f => !exists(f));
    /* and the sheets the page actually links, so this cannot pass by finding nothing to check */
    const linked = htmlCss;
    const linkedMissing = linked.filter(f => !exists(f));
    return { ok: missing.length === 0 && linkedMissing.length === 0 && linked.length > 0,
      detail: JSON.stringify({ namedInChecks: named.length, missing, linked: linked.length, linkedMissing }) };
  });

  /* ---- script order: the dependency graph ---- */
  const order = ['supabase.min.js', 'cloud-config.js', 'db.js', 'data-service.js', 'cloud-auth.js', 'roles.js',
    'app.js', 'ui.js', 'main.js'];
  const idx = f => htmlScripts.indexOf(f);
  const badOrder = [];
  for (let i = 1; i < order.length; i++) if (idx(order[i]) < idx(order[i - 1])) badOrder.push(order[i - 1] + ' → ' + order[i]);
  r.check('I26', 'critical scripts load in dependency order', () => eq(badOrder.length, 0, badOrder.join(', ')));
  r.check('I26', 'main.js comes after the modules it boots', () => {
    const need = ['app.js', 'attendance.js', 'settings-ui.js'];
    const bad = need.filter(f => idx(f) > idx('main.js'));
    return { ok: bad.length === 0, detail: 'after main.js: ' + bad.join(', ') };
  });
  /* ---- I442: the payload split stays a split ----
     lazy.js owns which view loads which file; index.html owns what is fetched on first paint.
     If the two drift apart, either a file downloads twice or the install set quietly grows back
     to 2.5 MB and nobody notices until a slow phone does. */
  const lazySrc = read('lazy.js');
  const mapBlock = (/var MAP = \{([\s\S]*?)\n  \};/.exec(lazySrc) || [])[1] || '';
  const lazyFiles = [...new Set([...mapBlock.matchAll(/'([^']+\.(?:js|css))'/g)].map(m => m[1]))];
  r.check('I443', 'the lazy map is readable and names real files', () =>
    ({ ok: lazyFiles.length > 0 && lazyFiles.every(f => exists(f)), detail: lazyFiles.length + ' files, missing: ' + lazyFiles.filter(f => !exists(f)).join(', ') }));
  r.check('I444', 'no lazily loaded file is also loaded eagerly by index.html', () =>
    eq(lazyFiles.filter(f => htmlScripts.includes(f)).join(', '), '', 'loaded twice'));
  r.check('I445', 'every eager script exists on disk', () =>
    eq(htmlScripts.filter(f => !exists(f)).join(', '), '', 'missing'));
  r.check('I446', 'the worker actually requests every shell file at install and no lazy file (behavioural, plus the list)', () => {
    const shell = SHELL.map(f => f.replace(/^\.\//, ''));
    const notCached = htmlScripts.filter(f => !shell.includes(f));
    const leaked = lazyFiles.filter(f => shell.includes(f));
    let out = '';
    try {
      out = execFileSync(process.execPath, [nodePath.join(ROOT, 'tools/gate/sw-install.test.mjs')], { encoding: 'utf8', timeout: 60000 });
    } catch (e) {
      return { ok: false, detail: 'install behaviour: ' + String((e && (e.stdout || e.message)) || e).slice(0, 300) };
    }
    const behavioural = /ALL PASS/.test(out);
    return { ok: notCached.length === 0 && leaked.length === 0 && behavioural,
      detail: JSON.stringify({ notCached, leaked, behavioural }) };
  });
  r.check('I447', 'each late kt:ready module also names __ktAppReady (source text: the pattern, not a run)', () => {
    /* التطبيق بيبعت kt:ready مرة واحدة. أي ملف بيتحمّل بعد كده وبيستنى الحدث ده بس
       كان بيبقى ميت: مستمع مسجّل على حدث فات. لازم يبص على __ktAppReady وينفّذ نفسه. */
    const late = lazyFiles.filter(f => /\.js$/.test(f) && exists(f))
      .filter(f => /addEventListener\(\s*['"]kt:ready/.test(read(f)) && !/__ktAppReady/.test(read(f)));
    return { ok: late.length === 0, detail: late.join(', ') || 'every late module re-runs itself' };
  });
  r.check('I442', 'index.html lists lazy.js as an eager script (source text: presence, not load order)', () =>
    truthy(htmlScripts.includes('lazy.js'), 'lazy.js in index.html'));

  /* ---- I448/I449: the offline promise is a branch, not a comment ----
     A view that has never been downloaded has exactly one honest outcome: tell the user.
     These two checks fail if a call site loses its fallback or a catch goes back to
     swallowing the failure — the mutation that shipped green once already. */
  const argsAt = (src, open) => {
    let depth = 0, i = open;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === '(') depth++;
      else if (c === ')') { depth--; if (depth === 0) return src.slice(open + 1, i); }
    }
    return null;
  };
  const topLevelArgs = (argstr) => {
    const out = [];
    let depth = 0, buf = '';
    for (const c of argstr || '') {
      if ('([{'.includes(c)) depth++;
      if (')]}'.includes(c)) depth--;
      if (c === ',' && depth === 0) { out.push(buf); buf = ''; } else buf += c;
    }
    if (buf.trim()) out.push(buf);
    return out.filter(x => x.trim());
  };

  r.check('I448', 'every openPlanLazy call site passes a fallback and the catch calls it (source text: arguments; I450/I451 are the behavioural pair that clicks the button and requires the note)', () => {
    const src = read('app.js');
    const def = /const\s+openPlanLazy\s*=\s*\(([^)]*)\)\s*=>/.exec(src);
    if (!def) return { ok: false, detail: 'openPlanLazy is gone: the plans button has no single owner' };
    if (topLevelArgs(def[1]).length < 2) return { ok: false, detail: 'openPlanLazy takes no fallback parameter' };
    /* the loader body must actually call it, otherwise the parameter is decoration */
    const bodyOpen = src.indexOf('{', def.index + def[0].length - 1);
    let depth = 0, end = bodyOpen;
    for (; end < src.length; end++) {
      if (src[end] === '{') depth++;
      else if (src[end] === '}') { depth--; if (depth === 0) break; }
    }
    const body = src.slice(bodyOpen, end + 1);
    /* the production path is the KTLoad one: its catch is the branch that has to call the
       fallback. A parameter used only on the no-KTLoad path is decoration. */
    const catchAt = body.indexOf('.catch(');
    if (catchAt === -1) return { ok: false, detail: 'the loader has no catch on its lazy path' };
    const catchArgs = argsAt(body, catchAt + '.catch'.length);
    if (!/fallback/.test(catchArgs || '')) return { ok: false, detail: 'the loader catch does not call the fallback' };
    const bad = [];
    const re = /openPlanLazy\s*\(/g;
    let m;
    while ((m = re.exec(src))) {
      if (/const\s+$/.test(src.slice(Math.max(0, m.index - 8), m.index))) continue;
      const args = topLevelArgs(argsAt(src, m.index + m[0].length - 1));
      if (args.length < 2) bad.push(src.slice(m.index, m.index + 55).replace(/\s+/g, ' '));
    }
    return { ok: bad.length === 0, detail: bad.join(' | ') || 'all call sites pass a fallback' };
  });

  /* I452: the working tree can show a file's length before its bytes have landed. On this
     machine that produced a commit whose blob for docs/INVARIANTS.md was 193,651 bytes with
     the first 131,072 of them zeros — the size was there, the data was not. The blob is what
     ships, so the blob is what gets checked: no NUL bytes and valid UTF-8, for every tracked
     text file at HEAD. */
  r.check('I452', 'no committed text file is zero-filled or invalid UTF-8 (the working tree can lie; the blob cannot)', () => {
    const TEXTY = /\.(js|mjs|css|html|json|md|sql|txt|yml|yaml|sh|svg|webmanifest)$/i;
    let listing = '';
    try { listing = execFileSync('git', ['-C', ROOT, 'ls-tree', '-r', '-z', 'HEAD'], { maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' }); }
    catch (e) { return { ok: false, detail: 'git ls-tree HEAD failed: ' + String(e.message || e).slice(0, 120) }; }
    const want = [];
    for (const entry of listing.split('\0')) {
      if (!entry) continue;
      const tab = entry.indexOf('\t');
      if (tab < 0) continue;
      const meta = entry.slice(0, tab).split(' ');
      const path = entry.slice(tab + 1);
      if (meta[1] !== 'blob' || !TEXTY.test(path)) continue;
      want.push({ path, sha: meta[2] });
    }
    /* one git process, not one per file: the static layer has to stay cheap */
    let raw;
    try {
      raw = execFileSync('git', ['-C', ROOT, 'cat-file', '--batch'], {
        input: want.map(w => w.sha).join('\n') + '\n', maxBuffer: 256 * 1024 * 1024,
      });
    } catch (e) { return { ok: false, detail: 'git cat-file --batch failed: ' + String(e.message || e).slice(0, 120) }; }
    const blobs = new Map();
    let off = 0;
    while (off < raw.length) {
      const nl = raw.indexOf(10, off);
      if (nl < 0) break;
      const header = raw.slice(off, nl).toString('utf8');
      const parts = header.split(' ');
      if (parts.length < 3) break;
      const size = Number(parts[2]);
      const bodyStart = nl + 1;
      blobs.set(parts[0], raw.slice(bodyStart, bodyStart + size));
      off = bodyStart + size + 1;
    }
    const bad = [];
    const decoder = new TextDecoder('utf-8', { fatal: true });
    for (const w of want) {
      const buf = blobs.get(w.sha);
      if (!buf) { bad.push(w.path + ': blob missing from cat-file output'); continue; }
      const nul = buf.indexOf(0);
      if (nul !== -1) { bad.push(w.path + ': NUL byte at offset ' + nul); continue; }
      try { decoder.decode(buf); } catch (_) { bad.push(w.path + ': invalid UTF-8'); }
    }

    /* A zero-filled PNG, font or icon has no text to fail on, so the text check above would
       wave it through. Two rules for everything else: a blob that is nothing but NUL is
       corrupt whatever its type, and an asset small enough to hash is compared against the
       file on disk, which is where the zero window shows first. */
    const all = [];
    for (const entry of listing.split('\0')) {
      if (!entry) continue;
      const tab = entry.indexOf('\t');
      if (tab < 0) continue;
      const meta = entry.slice(0, tab).split(' ');
      if (meta[1] !== 'blob') continue;
      all.push({ path: entry.slice(tab + 1), sha: meta[2] });
    }
    const rest = all.filter(w => !want.some(x => x.sha === w.sha));
    let raw2;
    try {
      raw2 = rest.length ? execFileSync('git', ['-C', ROOT, 'cat-file', '--batch'], {
        input: rest.map(w => w.sha).join('\n') + '\n', maxBuffer: 512 * 1024 * 1024,
      }) : Buffer.alloc(0);
    } catch (e) { return { ok: false, detail: 'git cat-file --batch (assets) failed: ' + String(e.message || e).slice(0, 120) }; }
    const blobs2 = new Map();
    let off2 = 0;
    while (off2 < raw2.length) {
      const nl = raw2.indexOf(10, off2);
      if (nl < 0) break;
      const header = raw2.slice(off2, nl).toString('utf8').split(' ');
      if (header.length < 3) break;
      const size = Number(header[2]);
      blobs2.set(header[0], raw2.slice(nl + 1, nl + 1 + size));
      off2 = nl + 1 + size + 1;
    }
    let assets = 0;
    for (const w of rest) {
      const buf = blobs2.get(w.sha);
      if (!buf) continue;
      assets++;
      if (buf.length && buf.every(b => b === 0)) { bad.push(w.path + ': blob is entirely NUL'); continue; }
      if (buf.length && buf.length <= 512 * 1024) {
        let onDisk = null;
        try { onDisk = nodeFs.statSync(nodePath.join(ROOT, w.path)); } catch (_) { onDisk = null; }
        if (onDisk && onDisk.size !== buf.length) bad.push(w.path + ': blob ' + buf.length + ' bytes, file on disk ' + onDisk.size);
      }
    }
    return { ok: bad.length === 0, detail: bad.slice(0, 8).join(' | ') || ('every committed blob is clean (' + want.length + ' text files, ' + assets + ' other files)') };
  });

  /* I453: in the first seconds of a session the page is not yet controlled by the service
     worker, so the modules a view fetches then never reach the worker's cache. Measured:
     controller false and 18 cache entries at app-ready, 61 entries four seconds later, and a
     failing heavy view's cache count that never grew. The page now asks the worker to make a
     view's files durable once it has opened. Delete either half and this goes red. */
  /* I454: the worker only accepts a cache request for a file the app declares as a view
     module. The list lives in two places (lazy.js's map and the worker's VIEW_FILES), so this
     fails the moment they drift — the same shape as I444 for index.html. */
  /* I455: the cache-request handler, driven for real, in a child process so the check stays
     synchronous. I454 only proves the list matches lazy.js and that the guard words are present
     — the reviewer put `false && …` in front of both guards and I454 stayed green, because it
     asserts on source text. tools/gate/sw-cache-view.test.mjs loads the worker with a fake self,
     posts what a hostile or buggy page could post, and looks at what reached the cache. */
  r.check('I455', 'the worker refuses /data/, undeclared files and other origins, and stops writing when superseded (behavioural)', () => {
    let out = '';
    try {
      out = execFileSync(process.execPath, [nodePath.join(ROOT, 'tools/gate/sw-cache-view.test.mjs')], { encoding: 'utf8', timeout: 30000 });
    } catch (e) {
      return { ok: false, detail: String((e && (e.stdout || e.message)) || e).slice(0, 300) };
    }
    return { ok: /ALL PASS/.test(out), detail: out.trim().split('\n').slice(-1)[0] };
  });

  /* I456: no per-view "already sent" flag. The first version of this fix marked a view as
     durable BEFORE postMessage, so a failed send, a timeout or a dropped network left the view
     marked done for the rest of the session and it was never retried until a reload — the
     guarantee failing silently in exactly the flaky case it was built for. The worker already
     skips what it has cached, so the flag bought a lookup and cost the promise. This fails if
     any such flag comes back in front of the send. */
  /* I457: the class, not the spelling. I456 looks for the name `durable` and for a flag set
     before the send; a flag called `sent`, set after the send and read before the next one,
     walks straight past it. This runs lazy.js against a fake controller: open a view, fire
     controllerchange twice, and require a post every time. Any "already done" state fails it. */
  r.check('I457', 'lazy.js re-sends on every controllerchange and every open (behavioural)', () => {
    let out = '';
    try {
      out = execFileSync(process.execPath, [nodePath.join(ROOT, 'tools/gate/lazy-durable.test.mjs')], { encoding: 'utf8', timeout: 30000 });
    } catch (e) {
      return { ok: false, detail: String((e && (e.stdout || e.message)) || e).slice(0, 300) };
    }
    return { ok: /ALL PASS/.test(out), detail: out.trim().split('\n').slice(-1)[0] };
  });

  r.check('I456', 'lazy.js contains no per-view sent-flag and still calls markOpened (source text: the class is I457)', () => {
    const lazy = read('lazy.js');
    const flagBeforeSend = /\w+\s*\[[^\]]*\]\s*=\s*true\s*;[\s\S]{0,200}?postMessage\(\{\s*type:\s*'kt-cache-view'/.test(lazy)
      || /if\s*\(\s*durable\[/.test(lazy)
      || /\bdurable\s*\[/.test(lazy);
    const resend = /addEventListener\('controllerchange',\s*flushDurable\)/.test(lazy)
      && /markOpened\(view\)/.test(lazy)
      && /postMessage\(\{\s*type:\s*'kt-cache-view'/.test(lazy);
    return { ok: !flagBeforeSend && resend, detail: JSON.stringify({ flagBeforeSend, resend }) };
  });

  r.check('I454', 'VIEW_FILES matches lazy.js MAP and the handler names it (source text: the refusals are I455, behavioural)', () => {
    const sw = read('service-worker.js');
    const lazy = read('lazy.js');
    const block = /const VIEW_FILES = \[([\s\S]*?)\];/.exec(sw);
    if (!block) return { ok: false, detail: 'VIEW_FILES is gone: the handler would trust whatever it is sent' };
    const declared = [...block[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
    const mapBlock = /var MAP = \{([\s\S]*?)\n  \};/.exec(lazy);
    if (!mapBlock) return { ok: false, detail: 'lazy.js MAP not parseable' };
    const mapped = [...new Set([...mapBlock[1].matchAll(/'([^']+\.(?:js|css))'/g)].map(m => m[1]))];
    const missing = mapped.filter(f => !declared.includes(f));
    const extra = declared.filter(f => !mapped.includes(f));
    const guarded = /VIEW_FILES\.includes\(name\)/.test(sw) && /\/data\//.test(sw);
    return { ok: missing.length === 0 && extra.length === 0 && guarded,
      detail: JSON.stringify({ missing, extra, guarded, declared: declared.length, mapped: mapped.length }) };
  });

  r.check('I453', 'lazy.js posts kt-cache-view on open and the worker has a handler (source text: wiring; the behaviour is I457)', () => {
    const sw = read('service-worker.js');
    const lazy = read('lazy.js');
    const handler = /'kt-cache-view'/.test(sw) && /cache\.put\(/.test(sw);
    const poster = /postMessage\(\{\s*type:\s*'kt-cache-view'/.test(lazy);
    const onOpen = /markOpened\(view\)/.test(lazy) && /function\s+flushDurable/.test(lazy);
    return { ok: handler && poster && onOpen, detail: JSON.stringify({ handler, poster, onOpen }) };
  });

  r.check('I449', 'every KTLoad.need catch calls showOffline (source text: the call; I450/I451 are the behavioural pair that requires the note on screen)', () => {
    const src = read('app.js');
    const bad = [];
    let idx = src.indexOf('KTLoad.need(view)');
    while (idx !== -1) {
      const catchAt = src.indexOf('.catch(', idx);
      if (catchAt === -1 || catchAt - idx > 400) { bad.push(src.slice(idx, idx + 40) + ' … no catch'); }
      else {
        const args = argsAt(src, catchAt + '.catch'.length);
        if (!/showOffline/.test(args || '')) bad.push(src.slice(idx, idx + 40).replace(/\s+/g, ' ') + ' → catch without showOffline');
      }
      idx = src.indexOf('KTLoad.need(view)', idx + 1);
    }
    return { ok: bad.length === 0, detail: bad.join(' | ') || 'every view-switch catch says something' };
  });

  r.check('I26', 'only display-only scripts load after main.js', () => {
    const tail = htmlScripts.slice(htmlScripts.indexOf('main.js') + 1);
    const allowed = ['motion.js', 'resume.js'];
    const bad = tail.filter(f => !allowed.includes(f));
    return { ok: bad.length === 0, detail: bad.join(', ') };
  });

  /* ---- duplicate element ids (they break every getElementById lookup) ---- */
  const ids = [...html.matchAll(/\sid="([A-Za-z0-9_\-]+)"/g)].map(m => m[1]);
  const dupes = [...new Set(ids.filter((x, i) => ids.indexOf(x) !== i))];
  r.check('I11', 'no duplicate element ids in index.html', () => eq(dupes.length, 0, dupes.join(', ')));

  /* ---- I30: the very first paint is the splash, never a blank page ---- */
  r.check('I30', 'a first-paint splash is declared before any body markup', () => contains(html, 'html:not(.kt-locked):not(.kt-painted)::before', 'first-paint rule'));
  r.check('I30', 'the first-paint splash is dropped when the real splash exists', () => contains(html, "classList.add('kt-painted')", 'kt-painted switch'));

  /* ---- boot safety nets ---- */
  r.check('I11', 'inline recovery watchdog present and fires on nothing rendered', () =>
    contains(html, '__ktRecover', 'recovery panel')
    && contains(html, 'setTimeout(check, 8000)', '8 s timer')
    && contains(html, 'if (shown || window.__ktRendered) return;', 'silenced only by a rendered screen')
    && contains(html, 'meta name="kt-version"', 'version meta on the panel'));
  r.check('I11', 'app.js boot watchdog present (7 s)', () => contains(read('app.js'), 'bootWatchdog', 'watchdog'));

  /* ---- student page isolation ---- */
  const student = read('student.js');
  r.check('I14', 'student.js never reads a table directly', () => falsy(/\.from\s*\(/.test(student), '.from( found'));
  r.check('I14', 'student.js never uses the servant data layer', () => falsy(/KTDB|KTData/.test(student), 'KTDB/KTData found'));

  /* ---- token shape agreement across client and SQL ---- */
  const TOKEN_RE = '^[A-Za-z0-9_\\-]{16,80}$';
  r.check('I12', 'token regex in qr-attendance.js', () => contains(read('qr-attendance.js'), '/^[A-Za-z0-9_\\-]{16,80}$/', 'TOKEN_RE'));
  r.check('I12', 'token regex in student.js', () => contains(student, '{16,80}', 'hash token regex'));
  r.check('I12', 'token regex in the SQL patch', () => contains(read('supabase-patch-2.0.0.sql'), "'^[A-Za-z0-9_\\-]{16,80}$'", 'SQL token regex'));
  r.check('I12', 'legacy KT1 payload prefix still accepted', () => contains(read('qr-attendance.js'), "const PREFIX = 'KT1:'", 'PREFIX'));

  /* ---- card geometry constants ---- */
  /* رسم الكارنيه انتقل لـ cards-render.js (بيتشارك بين المتصفح والدالة السحابية)،
     فالمقاسات بتتقري من الملفين مع بعض. */
  const qr = read('qr-attendance.js') + '\n' + (exists('cards-render.js') ? read('cards-render.js') : '');
  r.check('I21', 'card width is 85.6 mm', () => contains(qr, 'CARD_W = 85.6 * MM', 'CARD_W'));
  r.check('I21', 'card height is 53.98 mm', () => contains(qr, 'CARD_H = 53.98 * MM', 'CARD_H'));
  r.check('I21', 'QR box is 92 pt with a 2-module quiet zone', () => contains(qr, 'box = 92, quiet = 2', 'QR box'));
  r.check('I22', 'duplex backs are mirrored by default', () => contains(qr, 'const mirror = !(opts && opts.mirror === false)', 'mirror default'));

  /* ---- queue keys ---- */
  const ds = read('data-service.js');
  r.check('I2', 'pending queue key is account-scoped', () => contains(ds, "PENDING_KEY_BASE + ':' + accountScope", 'account scope suffix'));
  r.check('I2', 'account scope is set before init reads or flushes', () => {
    const auth = read('cloud-auth.js');
    const a = auth.indexOf('setAccountScope');
    const b = auth.indexOf('origInit(hooks)');
    return { ok: a > 0 && b > a, detail: a > 0 && b > a ? '' : 'setAccountScope must precede origInit' };
  });

  /* ---- sign-out path ---- */
  const auth = read('cloud-auth.js');
  const signOutBlock = auth.slice(auth.indexOf("ev === 'SIGNED_OUT'"), auth.indexOf("ev === 'SIGNED_OUT'") + 700);
  r.check('I1', 'SIGNED_OUT drops profile and scope and freezes the queue instead of deleting it', () =>
    ['dropMe()', 'dropScope()'].every(s => signOutBlock.includes(s)) && !signOutBlock.includes('dropPending()')
      ? true
      : { ok: false, detail: 'needs dropMe + dropScope and no dropPending in the sign-out block' });
  r.check('I1', 'no sign-in, sign-out or account-switch path deletes the pending queue', () => {
    const calls = (auth.match(/dropPending\(\)/g) || []).length;
    return { ok: calls === 0, detail: 'dropPending() calls left in cloud-auth.js: ' + calls };
  });

  /* ---- stage 1: the offline branch opens from the snapshot before any pull ---- */
  r.check('I103', 'the offline boot reads the snapshot and opens through the same init steps', () => {
    const auth = read('cloud-auth.js');
    const i = auth.indexOf('snapshotLoad(bootUid');
    const j = auth.indexOf('initFromSnapshot', i);
    const k = auth.indexOf('origInit(hooks)', i);
    return { ok: i > 0 && j > i && k > j, detail: i > 0 ? '' : 'cloud-auth.js never reads a snapshot on the offline path' };
  });

  r.check('I113', 'the previous-snapshot fallback refuses a copy from another role', () => {
    const auth = read('cloud-auth.js');
    const i = auth.indexOf('forcePrev');
    const near = i >= 0 ? auth.slice(i, i + 420) : '';
    const guarded = /prev\.rec\.role/.test(near) && /me\.role/.test(near);
    return { ok: guarded, detail: guarded ? '' : 'the fallback opens a snapshot without comparing its role' };
  });

  r.check('I107', 'the pull honours the warm TTL, and the snapshot stamp uses the pull time', () => {
    const dbj = read('db.js'), ds = read('data-service.js');
    const ttl = /const d = \(warmFresh\(\) && warmData\) \|\| await/.test(dbj);
    /* النداء بقى snapshotAttempt('pull') عشان فشل كتابة النسخة يتبلّغ بدل ما يت swall */
    const stamp = (ds.includes("snapshotAttempt('pull')") || ds.includes("saveSnapshot('pull')")) && ds.includes('lastPullAt()');
    return { ok: ttl && stamp, detail: JSON.stringify({ ttl, stamp }) };
  });
  r.check('I152', 'every async queue path takes a scope ticket, re-checks it before each queue write, and never re-derives the key (the rule, not a list)', () => {
    /* القاعدة اللي اتولدت من FIX-026 واتوسّعت بعد REV-046 وREV-047:
       أي دالة async بتغيّر حالة الطابور (كتابة، حذف، أعلام فساد/تحميل، إرسال) بتاخد تذكرة على
       الدخول، وبتعيد الفحص بين آخر await وأي كتابة. اكتشاف بالكود مش قائمة يدوية. */
    const ds = read('data-service.js');

    /* --- استخراج الأجسام بمطابقة الأقواس، وبأكثر من شكل تعريف --- */
    const heads = [];
    const shapes = [
      /\n[ \t]{0,6}(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/g,
      /\n[ \t]{0,6}(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*async\s*(?:function\s*)?\(/g,
    ];
    for (const re of shapes) {
      let m;
      while ((m = re.exec(ds))) heads.push({ name: m[1], at: m.index, decl: m.index + m[0].length });
    }
    const bodyOf = h => {
      const open = ds.indexOf('{', h.decl);
      if (open < 0) return '';
      let depth = 0;
      for (let i = open; i < ds.length; i++) {
        if (ds[i] === '{') depth++;
        else if (ds[i] === '}') { depth--; if (!depth) return ds.slice(open, i + 1); }
      }
      return ds.slice(open);
    };

    /* --- ما الذي يعتبر «تغيير حالة الطابور» --- */
    const MUTATION = /(queueCache\s*=|root\.KTDB\.queue(?:Set|Del)\(|writePending\(|clearSentOps\(|deadLetter\(|idbQueueCorrupt\s*=|corruptBlocked\s*=|queueLoaded\s*=|pendingStoreFailed\s*=|flushPending\()/;
    /* الاكتشاف أوسع من الكتابة: قراءة الطابور بعد await كمان بتخلي قرار الكتابة يخص حساب تاني */
    const TOUCH = /(queueCache\b|root\.KTDB\.queue(?:Set|Get|Del)\(|(?:pendingKey|queueKey)\(\)|writePending\(|readPending\(|clearSentOps\(|deadLetter\(|flushPending\(|idbQueueCorrupt\s*=|corruptBlocked\s*=|queueLoaded\s*=|pendingStoreFailed\s*=|queueBackend\s*=|queueMigrated\s*=)/;
    const CHECK = /scopeStill\(|afterScope\(/;

    /* --- الاستثناءات: كل واحد بسبب وشرط مفحوص، والشرط بيفشل على الأشكال الملتوية --- */
    /* أسماء الدوال async في الملف + واجهة الطابور في db.js (بترجع Promise): النداء بدون await
       على واحدة منها معناه إن الشغل بيكمل بعد ما الدالة المتزامنة ترجع — يعني حدّ تبديل نطاق. */
    const asyncNames = new Set(['queueGet', 'queueSet', 'queueDel', 'loadQueue', 'flushPending', 'commit', 'snapshotAttempt', 'persistQueue']);
    {
      const reA = /(?:async\s+function\s+([A-Za-z0-9_$]+))|(?:(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*async)/g;
      let a2;
      while ((a2 = reA.exec(ds))) asyncNames.add(a2[1] || a2[2]);
    }
    /* الدوال اللي بتاخد تذكرتها بنفسها: بتتعرّف من الكود (جسمها فيه scopeTicket)، مش من قائمة مكتوبة.
       نداء واحدة منها بدون await آمن، لأن تذكرتها بتتاخد في نفس لحظة النداء. */
    const bodyOfName = {};
    for (const h of heads) { if (!(h.name in bodyOfName)) bodyOfName[h.name] = bodyOf(h); }
    const SELF_TICKETED = new Set(Object.keys(bodyOfName).filter(n => /scopeTicket\(\)/.test(bodyOfName[n])));
    /* «مفيش await» لوحدها مش كفاية: نداء دالة async بدون await بيسيب الشغل مكمّل بره الدالة.
       ودالة مش async لكنها بترجّع Promise (new Promise / return Promise / .then) بتحمل نفس الخطر:
       الشغل بيكمل بعد ما المتزامنة ترجع. فبتتحسب زي async. */
    const promiseReturning = new Set(Object.keys(bodyOfName).filter(n => !/\basync\b/.test(ds.slice(ds.indexOf('function ' + n), ds.indexOf('function ' + n) + 40)) && /(new Promise|return Promise|Promise\.resolve|Promise\.reject|\.then\()/.test(bodyOfName[n])));
    const asyncLike = new Set([...asyncNames, ...promiseReturning]);
    const callsAsyncHelper = b => [...asyncLike].filter(n => !SELF_TICKETED.has(n)).some(n => new RegExp('(^|[^\\w.$])' + n + '\\s*\\(').test(b));
    const provablySync = b => !/\bawait\b/.test(b) && !callsAsyncHelper(b);
    /* بيغيّر النطاق بنفسه: لازم البمب والتصفير على مستوى الجملة، مش جوه فرع ممكن ما يتنفّذش */
    /* على مستوى جسم الدالة: العمق 1 بالضبط (مش جوه if/for/while)، ومفيش شرط على نفس السطر.
       ده بيفشل على الشكل اللي بيدّعي التغيير جوه فرع ممكن ما يتنفّذش. */
    const statementLevel = (b, needle) => {
      const lines = b.split('\n');
      let depth = 0;
      for (const l of lines) {
        const bare = l.replace(/\/\*[^]*?\*\//g, '').replace(/\/\/.*$/, '');
        /* رجوع/رمي غير مشروط على مستوى الجسم قبل البمب = البمب ما بيتنفّذش أبدًا */
        if (depth === 1 && /^\s*(return|throw)\b/.test(bare) && !/\bif\b/.test(bare)) return false;
        const before = bare.indexOf(needle) >= 0 ? bare.slice(0, bare.indexOf(needle)) : null;
        if (before !== null && depth === 1 && !/\b(if|for|while|switch|catch)\s*\(|\?|&&|\|\|/.test(before)) return true;
        depth += (bare.match(/\{/g) || []).length - (bare.match(/\}/g) || []).length;
      }
      return false;
    };
    const ALLOW = {
      scopeTicket: { why: 'الـhelper نفسه اللي بيبني التذكرة، ومفيش فيه await ولا نداء async بدون await', prove: provablySync },
      readPending: { why: 'قارئ متزامن: مفيش await ولا نداء async بدون انتظار', prove: provablySync },
      writePending: { why: 'كاتب متزامن: مفيش await ولا نداء async بدون انتظار، والتذكرة بتتاخد في المستدعي', prove: provablySync },
      setAccountScope: { why: 'هي اللي بتغيّر النطاق بنفسها: البمب والتصفير على مستوى الجملة، مش جوه فرع', prove: b => statementLevel(b, 'scopeGen++') && statementLevel(b, 'accountScope = next') },
      dropPending: { why: 'إجراء مستخدم متزامن: مفيش await ولا نداء async بدون انتظار', prove: provablySync },
      scheduleRetry: { why: 'مؤقّت: بيستدعي flushPending اللي بياخد تذكرته على الدخول، ومفيش كتابة طابور جواه', prove: b => !/(queueCache\s*=|queueSet\(|queueDel\(|writePending\(|clearSentOps\(|deadLetter\()/.test(b) },
    };

    const bad = [], seen = [], allowed = [];
    const checked = new Set();
    for (const h of heads) {
      if (checked.has(h.name)) continue;
      checked.add(h.name);
      const body = bodyOf(h);
      if (!body || !TOUCH.test(body)) continue;
      /* الاستثناءات بتتفحص كلها — حتى المتزامنة منها — عشان الشرط يفضل مفحوص ومش مجرد مكتوب */
      if (ALLOW[h.name]) {
        seen.push(h.name);
        const ok = ALLOW[h.name].prove(body);
        if (ok) allowed.push(h.name + ': ' + ALLOW[h.name].why);
        else bad.push(h.name + ' -> استثناء غير مثبت: ' + ALLOW[h.name].why);
        continue;
      }
      if (!/\bawait\b/.test(body)) continue;         /* متزامن ومفيش استثناء: مفيش حدّ await جواه */
      seen.push(h.name);
      const problems = [];
      const bind = body.match(/(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*scopeTicket\(\)/);
      if (!body.includes('scopeTicket()')) problems.push('no ticket');
      else if (!bind) problems.push('ticket not bound to a name');
      else if (!new RegExp('scopeStill\\(\\s*' + bind[1] + '\\s*\\)|afterScope\\(\\s*' + bind[1] + '\\s*\\)').test(body)) problems.push('ticket bound but never re-checked with its name');
      /* بعد كل await: لازم فحص قبل أي كتابة طابور. النداء المتزامن لـflushPending بياخد تذكرته بنفسه. */
      const code = body.replace(/\/\*[^]*?\*\//g, m => m.replace(/[^\n]/g, ' ')).replace(/(^|\n)\s*\/\/[^\n]*/g, m0 => m0.replace(/[^\n]/g, ' '));
      const lines = code.split('\n');
      let lastAwait = -1;
      lines.forEach((ln, k) => {
        const isAwaitLine = /\bawait\b/.test(ln);
        if (!MUTATION.test(ln)) { if (isAwaitLine) lastAwait = k; return; }
        if (/await\s+flushPending\(/.test(ln)) { lastAwait = k; return; }   /* النداء المتزامن: التذكرة جوه flushPending */
        if (isAwaitLine) {
          /* الكتابة نفسها هي النداء المنتظر: الفحص لازم يجي بعد ما يرجع */
          const guarded = lines.slice(k + 1, k + 4).some(l => CHECK.test(l));
          if (!guarded) problems.push('no re-check after write at line ' + (k + 1) + ': ' + ln.trim().slice(0, 45));
          lastAwait = k;
          return;
        }
        if (lastAwait < 0) return;                      /* قبل أي await: التذكرة نفسها كافية */
        const guarded = lines.slice(lastAwait + 1, k).some(l => CHECK.test(l));
        if (!guarded) problems.push('no re-check before write at line ' + (k + 1) + ': ' + ln.trim().slice(0, 45));
      });
      /* المفتاح يتقرا من التذكرة بعد الدخول، مش يتعاد اشتقاقه */
      const afterEntry = code.slice(code.indexOf('scopeTicket()') + 12);
      if (/(pendingKey\(\)|queueKey\(\))/.test(afterEntry)) problems.push('re-derives the key');
      if (problems.length) bad.push(h.name + ' -> ' + problems.join('; '));
    }
    return {
      ok: bad.length === 0,
      detail: bad.length ? bad.join(' | ') : 'checked ' + seen.length + ' [' + seen.join(',') + '] allowed ' + allowed.length + ' [' + allowed.join(' ; ') + ']',
    };
  });

  const versionMod = { versionsOf: versionVersionsOf, compare: versionCompare };
  r.check('I171', 'the boot paths write nothing and start no side effect once the account changed', () => {
    /* REV-049: الإقلاع بيكتب ويبدأ آثار جانبية. أي حدّ await فيه لازم يتأكد إن النطاق هو اللي بدأ بيه،
       وإلا شغل حساب بيقع على حساب تاني — كتابة أولية، لقطة، مراقب جلسة، أو مزامنة. */
    const ds = read('data-service.js');
    const ca = read('cloud-auth.js');
    const problems = [];

    /* firstRun: تذكرة، وفحص بين السحب وأول كتابة */
    const frStart = ds.indexOf('async function firstRun');
    const frEnd = frStart >= 0 ? ds.indexOf('\n  async function ', frStart + 10) : -1;
    const fr = frStart >= 0 ? ds.slice(frStart, frEnd > frStart ? frEnd : frStart + 6000) : '';
    const iFetch = fr.indexOf('await fetchInitialData()');
    const iTx = fr.indexOf('await DB.transaction(');
    if (!fr) problems.push('firstRun not found');
    else {
      if (!fr.includes('scopeTicket()')) problems.push('firstRun: no ticket');
      if (iFetch < 0 || iTx < 0) problems.push('firstRun: fetch or first write not found');
      /* الفحص لازم يجي بعد السحب مباشرة، مش في أي مكان لاحق في الدالة */
      else if (!/scopeStill\(/.test(fr.slice(iFetch, iFetch + 300))) problems.push('firstRun: no re-check right after the fetch');
    }

    /* كل تصفير لـqueueBackend بعد await لازم يتسبقه فحص نطاق. التعريف والإسناد المتزامن قبل أي await مش حدّ. */
    const lines = ds.split('\n');
    lines.forEach((ln, k) => {
      if (!/queueBackend\s*=\s*'localStorage'/.test(ln)) return;
      if (/\b(let|const|var)\b/.test(ln.split('queueBackend')[0])) return;   /* تعريف، مش كتابة */
      let prevAwait = -1;
      for (let j = k - 1; j >= 0 && j > k - 60; j--) {
        if (/^\s*(async\s+)?function\s|^\s*const\s+\w+\s*=\s*async/.test(lines[j])) break;
        if (/\bawait\b/.test(lines[j])) { prevAwait = j; break; }
      }
      if (prevAwait < 0) return;
      if (!/scopeStill\(/.test(lines.slice(prevAwait + 1, k).join('\n'))) problems.push('queueBackend set at line ' + (k + 1) + ' after an await with no scope check between');
    });

    /* cloud-auth: الإقلاع المرفوض ما يبدأش مراقب ولا مزامنة */
    const iInit = ca.indexOf('const info = await origInit(hooks);');
    const iGuard = iInit >= 0 ? ca.indexOf("source === 'scope-changed'", iInit) : -1;
    const iWatch = iInit >= 0 ? ca.indexOf('installAuthWatch();', iInit) : -1;
    const iSync = iInit >= 0 ? ca.indexOf('startSync();', iInit) : -1;
    if (iInit < 0) problems.push('cloud-auth: the wrapped init call not found');
    else if (iGuard < 0) problems.push('cloud-auth: no refusal guard after init');
    else {
      if (iWatch > iInit && iWatch < iGuard) problems.push('cloud-auth: installAuthWatch starts before the refusal');
      if (iSync > iInit && iSync < iGuard) problems.push('cloud-auth: startSync starts before the refusal');
    }
    return { ok: problems.length === 0, detail: problems.join(' | ') || 'boot side effects guarded' };
  });

  r.check('I165', 'the wire op carries baseRev and markedAt, and every attendance mark records the tap time', () => {
    /* نص عميل المرحلة 3: الأساس (baseRev) لازم يسافر مع كل عملية، ووقت الضغطة لازم يتسجّل
       في اللحظة نفسها. الفحص بيقرا المسارات نفسها عشان أي مسار جديد ما يعدّيش من غيرهم. */
    const db = read('db.js');
    const ds = read('data-service.js');
    const att = read('attendance.js');
    const qr = read('qr-attendance.js');
    const problems = [];
    const iPut = db.indexOf('put: (rec)');
    const iDel = db.indexOf('delete: (k)');
    const iClr = db.indexOf('clear: ()');
    const putBlock = iPut >= 0 ? db.slice(iPut, iDel > iPut ? iDel : iPut + 900) : '';
    const delBlock = iDel >= 0 ? db.slice(iDel, iClr > iDel ? iClr : iDel + 500) : '';
    if (!/decorate\(op\)/.test(putBlock)) problems.push('put is not decorated');
    if (!/decorate\(\{/.test(delBlock)) problems.push('delete is not decorated');
    if (!/function decorateOp\(/.test(ds)) problems.push('decorateOp is missing from data-service');
    if (!/baseRev/.test(ds)) problems.push('baseRev is not built anywhere');
    /* كل تسجيل حضور: وقت الضغطة مع الصف. الكتابة بقت في مكان واحد (recordAttendance جوه
       meeting-service) فبقيس هناك، وبعدها أتأكد إن كل نداء بيمرّر وقت الضغطة. */
    const sites = [];
    const helper = read('meeting-service.js');
    const hStart = helper.indexOf('function recordAttendance(');
    const hEnd = helper.indexOf('return rec;', hStart);
    const hBlock = hStart >= 0 ? helper.slice(hStart, hEnd > hStart ? hEnd + 10 : hStart + 1200) : '';
    if (!hBlock) problems.push('the attendance write helper is missing');
    else {
      sites.push({ name: 'meeting-service.js', text: hBlock });
      if (!/const rec = \{[^}]*markedAt/.test(hBlock)) problems.push('new attendance row without markedAt');
      const sets = (hBlock.match(/ex\.status\s*=(?!=)/g) || []).length;
      const marks = (hBlock.match(/ex\.markedAt\s*=/g) || []).length;
      if (sets !== 1 || marks !== 1) problems.push('helper updates status ' + sets + ' times and the mark time ' + marks + ' times');
    }
    for (const [name, src] of [['attendance.js', att], ['qr-attendance.js', qr]]) {
      const calls = src.split('\n').filter(l => /recordAttendance\(/.test(l));
      if (!calls.length) problems.push(name + ': no attendance write call');
      calls.forEach(c => { if (!/\bat\s*:/.test(c)) problems.push(name + ': write call without the tap time'); });
      if (/attendance\.push\(/.test(src)) problems.push(name + ': writes the row itself instead of the helper');
    }
    return { ok: problems.length === 0, detail: problems.join(' | ') || ('sites ' + sites.length) };
  });

  r.check('I161', 'the pre-push version check refuses a commit whose version files disagree', () => {
    /* 4d9834d اتدفع وVERSION فيه لسه القديم. الفحص ده بيقرا الملفات نفسها (مش git status)
       وبيتنفّذ قبل الدفع. البوابة هنا بتثبت إنها بتفشل لما الإصدارات تختلف. */
    const mod = versionMod;
    const files = (over = {}) => ({
      'backup-service.js': "const APP_VERSION = '2.6.99';",
      'service-worker.js': "const VERSION = 'v1-2.6.99-cloud';",
      'index.html': '<meta name="kt-version" content="v1-2.6.99-cloud"> · النسخة السحابية 2.6.99 · Supabase',
      'tools/gate/shell-manifest.json': '{\n  "version": "v1-2.6.99-cloud"\n}',
      ...over,
    });
    const run = f => mod.compare(mod.versionsOf(rel => (rel in f ? f[rel] : null)));
    const unified = run(files());
    const staleSW = run(files({ 'service-worker.js': "const VERSION = 'v1-2.6.97-cloud';" }));
    const staleAbout = run(files({ 'index.html': '<meta name="kt-version" content="v1-2.6.99-cloud"> · النسخة السحابية 2.6.98 · Supabase' }));
    const missing = run(files({ 'backup-service.js': '' }));
    return {
      ok: unified.length === 0 && staleSW.length === 1 && /service-worker/.test(staleSW[0])
        && staleAbout.length === 1 && /about/.test(staleAbout[0]) && missing.length > 0,
      detail: JSON.stringify({ unified, staleSW, staleAbout, missing }),
    };
  });

  r.check('I149', 'every decide() call site passes evidence, not a constant', () => {
    /* نقطة الاختناق بتبقى بلا قيمة لو أول نداء بيعدّي {ok:true}. القاعدة لكل الأنواع
       (stored/unlocked/removed/conflict): الدليل مكتوب في النداء نفسه، وفيه قيمة محسوبة
       واحدة على الأقل — {ok:true, from:'read-back'} حرفي بالكامل فبيترفض. */
    const ds = read('data-service.js');
    const out = [];
    /* دليل حرفي = كل قيمة فيه ثابت (true/false/null/رقم/نص) — مفيش ولا قيمة محسوبة من قراءة */
    const literalProof = proof => {
      const body = proof.replace(/^\{|\}$/g, '');
      const parts = [];
      let depth = 0, cur = '';
      for (const ch of body) {
        if (ch === '{' || ch === '[') depth++;
        if (ch === '}' || ch === ']') depth--;
        if (ch === ',' && !depth) { parts.push(cur); cur = ''; continue; }
        cur += ch;
      }
      if (cur.trim()) parts.push(cur);
      const values = parts.map(seg => {
        const i = seg.indexOf(':');
        return i < 0 ? seg.trim() : seg.slice(i + 1).trim();
      }).filter(v => v.length);
      const isLiteral = v => /^(true|false|null|undefined|'[^']*'|"[^"]*"|-?\d+(\.\d+)?)$/.test(v);
      return values.length > 0 && values.every(isLiteral);
    };
    const re = /decide\('([a-zA-Z]+)'\s*,\s*/g;
    let m;
    while ((m = re.exec(ds))) {
      const kind = m[1];
      const from = m.index + m[0].length;
      if (ds[from] !== '{') { out.push(kind + ': proof not inline -> ' + ds.slice(from, from + 40).trim()); continue; }
      let depth = 0, i = from;
      for (; i < ds.length; i++) {
        if (ds[i] === '{') depth++;
        else if (ds[i] === '}') { depth--; if (!depth) break; }
      }
      const obj = ds.slice(from, i + 1);
      if (literalProof(obj)) out.push(kind + ': literal proof -> ' + obj.replace(/\s+/g, ' ').slice(0, 60));
    }
    return { ok: out.length === 0, detail: out.join(' | ') };
  });

  r.check('I135', 'clearCorrupt settles the block before it returns', () => {
    /* القفل لازم يتظبط في كل نداء، قبل أي return — وإلا يرجع معلّق على حالة قديمة (I69) */
    const ds = read('data-service.js');
    const i = ds.indexOf('function clearCorrupt(');
    /* الجسم بيتاخد لحد الدالة اللي بعدها: جواه فرع async بيقفل بـ}) فالقص عند أول \n  } بيقطعها */
    const j = ds.indexOf('\n  function ', i + 10);
    const body = i >= 0 ? ds.slice(i, j > i ? j : i + 4000) : '';
    const settle = body.indexOf('corruptBlocked =');
    const notify = body.indexOf('notifyPending()');
    const ret = body.indexOf('return ');
    /* الشرط: القفل بيتظبط قبل أي return. الإشعار ممكن يكون جوّه فرع async بعد الـreturn */
    return {
      ok: !!body && settle > 0 && notify > 0 && ret > settle,
      detail: JSON.stringify({ settle, notify, ret }),
    };
  });

  r.check('I195', 'a save outcome is never dropped: the save-capable set is derived from the code, the result must be consumed by the call itself (not by an operator elsewhere on the line), and the set is pinned', () => {
    /* طبقة مساندة (مع I199/I206/I207/I208/I209). المجموعة القادرة على الحفظ بتتبني من الكود،
       والتصنيف بيعتمد على اللي لازق بالنداء نفسه: العامل اللي في نص السطر بعيد عن النداء ما
       بيحسبش استخدامًا للنتيجة. الفحص القديم كان بيدوّر على أي if/||/return في السطر كله،
       فسطر فيه Number(v.max) || 0 كان بيمرّق نداءً مهمل النتيجة. */
    const files = nodeFs.readdirSync(ROOT).filter(f => /\.js$/.test(f) && f !== 'supabase.min.js');
    const src = {};
    files.forEach(f => { src[f] = read(f); });
    const sliceBraces = (text, open) => {
      let depth = 0;
      for (let i = open; i < text.length; i++) {
        if (text[i] === '{') depth++;
        else if (text[i] === '}') { depth--; if (!depth) return text.slice(open, i + 1); }
      }
      return text.slice(open);
    };
    const defs = [];
    files.forEach(f => {
      const t = src[f];
      let m;
      /* أسماء الكلمات المحجوزة مش دوال: `function` جوه نص أو تعليق كان بيطلّع def اسمه
         «if»، ولما الجسم بتاعه يلمس return persist( الدالة المحجوزة دي تدخل المجموعة
         القادرة على الحفظ وتقلب نتيجة الفحص كله. */
      const RESERVED = new Set(['if', 'for', 'while', 'switch', 'return', 'function', 'catch', 'typeof', 'new', 'await', 'else', 'do', 'try']);
      const push = (name, at) => {
        if (RESERVED.has(name)) return;
        const open = t.indexOf('{', at);
        if (open < 0) return;
        defs.push({ file: f, name, body: sliceBraces(t, open) });
      };
      const re1 = /(?:async\s+)?function\s+([A-Za-z0-9_$]+)\s*\(/g;
      while ((m = re1.exec(t))) push(m[1], m.index + m[0].length);
      const re2 = /(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?(?:function\s*)?\([^)]*\)\s*=>\s*\{/g;
      while ((m = re2.exec(t))) push(m[1], m.index + m[0].length);
      const re3 = /(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>\s*([^;{]+);/g;
      while ((m = re3.exec(t))) defs.push({ file: f, name: m[1], body: m[2] });
      const re4 = /\n\s*([A-Za-z0-9_$]+)\s*:\s*(?:async\s*)?function\s*\(/g;
      while ((m = re4.exec(t))) push(m[1], m.index + m[0].length);
      const re5 = /\n\s*(?:async\s+)?([A-Za-z0-9_$]+)\s*\([^)]*\)\s*\{/g;
      while ((m = re5.exec(t))) push(m[1], m.index + m[0].length);
    });
    const esc = n => n.replace(/\$/g, '\\$');
    const returnsOutcome = (body, n) => {
      const direct = new RegExp('return\\s+(await\\s+)?' + esc(n) + '\\s*\\(').test(body);
      const viaVar = new RegExp('(?:const|let|var)\\s+([A-Za-z0-9_$]+)\\s*=\\s*(?:await\\s+)?' + esc(n) + '\\s*\\(').test(body)
        && /return\s+[A-Za-z0-9_$]+\s*;/.test(body);
      return direct || viaVar;
    };
    const capable = {};
    files.forEach(f => { capable[f] = new Set(); });
    let grew = true;
    while (grew) {
      grew = false;
      defs.forEach(d => {
        const set = capable[d.file];
        if (set.has(d.name)) return;
        for (const n of ['trySave'].concat([...set])) {
          if (n !== 'trySave' && !defs.some(x => x.name === n && x.file === d.file)) continue;
          if (returnsOutcome(d.body, n)) { set.add(d.name); grew = true; break; }
        }
      });
    }
    /* التصنيف: إيه اللي لازق بالنداء نفسه؟ */
    const classify = (t, name) => {
      const re = new RegExp('(^|[^\\w.$])(?:root\\.|window\\.)?' + esc(name) + '\\s*\\(');
      const m = re.exec(t);
      if (!m) return { hit: false };
      const beforeRaw = t.slice(0, m.index + (m[1] ? m[1].length : 0));
      const before = beforeRaw.replace(/await\s*$/, '').trimEnd();
      const after = t.slice(m.index + m[0].length);
      const chain = /^[^;]*\)\s*\.(then|catch)\s*\(/.test(after);
      if (chain) return { hit: true, kind: 'used' };
      const cap = /(?:const|let|var)\s+([A-Za-z0-9_$]+)\s*=\s*$/.exec(before);
      if (cap) return { hit: true, kind: 'captured', id: cap[1] };
      if (/(?:^|[\s(,{])(?:if|while|switch)\s*\($/.test(before)) return { hit: true, kind: 'used' };
      if (/(?:^|[\s;{}])return$/.test(before)) return { hit: true, kind: 'used' };
      const assign = /(?:^|[^\w$.])([A-Za-z0-9_$]+)\s*=\s*$/.exec(before);
      if (assign) return { hit: true, kind: 'captured', id: assign[1] };
      if (/[(,]$/.test(before)) {
        const inner = before.slice(0, -1).trimEnd();
        if (/(?:&&|\|\||!|\?|:)$/.test(inner) || /(?:^|[\s(,{])(?:if|while|switch)\s*\($/.test(inner)) return { hit: true, kind: 'used' };
        return { hit: true, kind: 'bare' };
      }
      if (/(?:&&|\|\||!|\?|:|=|\.then\(|\.catch\()$/.test(before)) return { hit: true, kind: 'used' };
      return { hit: true, kind: 'bare' };
    };
    const classifyAll = (t, name) => {
      const out = [];
      let rest = t, off = 0;
      const re = new RegExp('(^|[^\\w.$])(?:root\\.|window\\.)?' + esc(name) + '\\s*\\(');
      for (;;) {
        const m = re.exec(rest);
        if (!m) break;
        const c = classify(rest, name);
        if (!c.hit) break;
        out.push(Object.assign({ offset: off }, c));
        const adv = m.index + m[0].length;
        rest = rest.slice(adv); off += adv;
      }
      return out;
    };
    const capturedUsed = (lines, i, id) => {
      const near = lines.slice(i, i + 17).join('\n');
      return new RegExp('(if\\s*\\([^)]*\\b' + esc(id) + '\\b|while\\s*\\([^)]*\\b' + esc(id) + '\\b|return\\s+[^;]*\\b' + esc(id) + '\\b|\\b' + esc(id) + '\\s*(&&|\\|\\||\\)))').test(near);
    };
    const offenders = [], sites = {};
    files.forEach(f => {
      const names = ['trySave'].concat([...capable[f]]);
      const lines = src[f].split('\n');
      lines.forEach((line, i) => {
        const t = line.trim();
        if (!t || t.startsWith('//') || t.startsWith('*') || t.startsWith('/*')) return;
        names.forEach(name => {
          if (new RegExp('(function\\s+' + esc(name) + '\\b|(?:const|let|var)\\s+' + esc(name) + '\\s*=)').test(line)) return;
          classifyAll(t, name).forEach(c => {
            if (!c.hit) return;
            sites[f + '|' + name] = (sites[f + '|' + name] || 0) + 1;
            if (c.kind === 'bare') offenders.push(f + ':' + (i + 1) + ' ' + name + ' (نتيجة مهملة)');
            else if (c.kind === 'captured' && !capturedUsed(lines, i, c.id)) offenders.push(f + ':' + (i + 1) + ' ' + name + ' (' + c.id + ' ما اتفحصش)');
          });
        });
      });
    });
    /* الطفرات: لازم التصنيف يرفض سطر فيه || بعيد عن النداء، ويقبل الشكل الصحيح */
    const muts = [
      ["await persist('اتحفظ'); render();", 'persist', 'bare'],
      ["await persist('اتحفظ'); x = Number(v.max) || 0; render();", 'persist', 'bare'],
      ["if (!await persist('اتحفظ')) return;", 'persist', 'used'],
      ["const ok = await persist('اتحفظ'); render();", 'persist', 'captured'],
      ["if (!(await persist('x'))) c.teams.pop();", 'persist', 'used'],
      ["return await persist('x');", 'persist', 'used'],
      ["ok = await persist('x'); render();", 'persist', 'captured'],
      ["foo(await persist('x'));", 'persist', 'bare'],
      ["await persist('a'); await persist('b');", 'persist', 'bare'],
    ];
    const twoCalls = classifyAll("await persist('a'); await persist('b');", 'persist');
    const multiOk = twoCalls.length === 2 && twoCalls[0].kind === 'bare' && twoCalls[1].kind === 'bare';
    const assignOk = !capturedUsed(["ok = await persist('x'); render();"], 0, 'ok');
    const mutBad = muts.filter(([line, name, want]) => classify(line, name).kind !== want).map(([line, name, want]) => want + ' != ' + classify(line, name).kind);
    const INVENTORY = {
      'app.js|trySave': 3, 'attendance.js|trySave': 2, 'birthday-ui.js|trySave': 4, 'contest-ui.js|persist': 7, 'contest-ui.js|trySave': 5,
      'coptic-ui.js|trySave': 5, 'exam-ui.js|trySave': 2, 'followup.js|trySave': 1, 'manager-pin.js|trySave': 2, 'meetings-ui.js|trySave': 6,
      'outreach-ui.js|persist': 9, 'outreach-ui.js|trySave': 6, 'plan.js|trySave': 2, 'qr-attendance.js|ensureTokens': 1, 'qr-attendance.js|trySave': 5,
      'regularity-ui.js|trySave': 1, 'settings-ui.js|trySave': 1, 'rounds-ui.js|trySave': 1, 'rounds-ui.js|persist': 11,
    };
    const drift = [];
    Object.keys(INVENTORY).forEach(k => { if ((sites[k] || 0) !== INVENTORY[k]) drift.push(k + ': ' + (sites[k] || 0) + ' != ' + INVENTORY[k]); });
    Object.keys(sites).forEach(k => { if (!(k in INVENTORY)) drift.push(k + ': new site'); });
    const hashVerdict = /scanHashOf/.test(src['qr-attendance.js'] || '') ? ['qr-attendance.js|scanHashOf'] : [];
    const bad = offenders.concat(drift, mutBad.map(x => 'mutation ' + x), hashVerdict);
    if (!multiOk) bad.push('mutation: a second call on the same line is not classified');
    if (!assignOk) bad.push('mutation: an unchecked assignment counts as used');
    return { ok: bad.length === 0, detail: bad.slice(0, 10).join(' | ') || Object.keys(sites).length + ' call sites, ' + defs.length + ' functions scanned, ' + (muts.length + 2) + ' mutations' };
  });

  r.check('I227', 'every draft kind the app writes has an Arabic label in the Settings card', () => {
    /* الكارت كان بيعرض «scores - contestId:examId» بالحروف اللاتينية: النوع اللي بيتكتب
       في المسودة لازم يكون له اسم في الخريطة، وإلا المستخدم يشوف مفتاحًا داخليًا. */
    const files = nodeFs.readdirSync(ROOT).filter(f => /\.js$/.test(f) && f !== 'supabase.min.js');
    const kinds = new Set();
    files.forEach(f => {
      const t = read(f);
      const re = /KTDrafts\.(?:set|setNow|setKeepingBase)\(\s*'([a-z-]+)'/g;
      let m;
      while ((m = re.exec(t))) kinds.add(m[1]);
    });
    const ui = read('settings-ui.js');
    const mapM = /const DRAFT_KIND_LABEL = \{([^}]*)\}/.exec(ui);
    const labelled = new Set();
    if (mapM) { const re2 = /([a-z-]+)\s*:/g; let m2; while ((m2 = re2.exec(mapM[1]))) labelled.add(m2[1]); }
    const missing = [...kinds].filter(k => !labelled.has(k));
    return { ok: kinds.size > 0 && missing.length === 0, detail: missing.length ? 'no label for: ' + missing.join(', ') : [...kinds].sort().join(', ') };
  });

  r.check('I232', 'every site that clears a draft is a documented exit, not a new one added silently', () => {
    /* الدرس: كل فحص بيقيس المسار اللي الكاتب قصده، ومحدش بيعمل جرد لكل طرق الخروج من الحالة.
       الجرد ده بيمسك الخروج الجديد: أي نداء مسح جديد لازم يتكتب هنا بقراره. */
    const files = nodeFs.readdirSync(ROOT).filter(f => /\.js$/.test(f) && f !== 'supabase.min.js');
    const sites = {};
    files.forEach(f => {
      const lines = read(f).split('\n');
      lines.forEach((line, i) => {
        if (/KTDrafts\.clear\(|clearDraftFor\(|clearAllDrafts\(|forgetAll\(|discardPending\(/.test(line)) {
          if (/^\s*\*|^\s*\/\//.test(line)) return;
          const k = f;
          sites[k] = (sites[k] || 0) + 1;
        }
      });
    });
    /* القرار الموثّق لكل ملف: عدد مواضع المسح، ولكل واحد سبب مكتوب في INVARIANTS §6 */
    const INVENTORY = { 'attendance.js': 11, 'plan.js': 1, 'settings-ui.js': 4, 'ui.js': 1, 'app.js': 1, 'contest-ui.js': 2 };
    const drift = [];
    Object.keys(INVENTORY).forEach(k => { if ((sites[k] || 0) !== INVENTORY[k]) drift.push(k + ': ' + (sites[k] || 0) + ' != ' + INVENTORY[k]); });
    Object.keys(sites).forEach(k => { if (!(k in INVENTORY)) drift.push(k + ': new clearing site'); });
    return { ok: drift.length === 0, detail: drift.join(' | ') || Object.keys(sites).length + ' files, ' + Object.values(sites).reduce((a, b) => a + b, 0) + ' clearing sites' };
  });

  r.check('I236', 'no screen reaches a module through root. — in this page root is documentElement', () => {
    /* plan.js كان بيقرا root.KTDrafts. root في index.html هو document.documentElement (متغير
       في سكريبت داخلي)، فـroot.KTDrafts = undefined: كل كتابة مسودة توزيعة كانت no-op صامت.
       الموديولات على window مباشرة، والقراءة الصح KTDrafts. */
    const files = nodeFs.readdirSync(ROOT).filter(f => /\.js$/.test(f) && f !== 'supabase.min.js');
    const offenders = [];
    files.forEach(f => {
      const src = read(f);
      const wrapped = /\(function\s*\(\s*(root|window)\b/.test(src);
      if (wrapped) return;
      src.split('\n').forEach((line, i) => {
        const m = /root\.(KT[A-Za-z0-9_]+)/.exec(line);
        if (m) offenders.push(f + ':' + (i + 1) + ' root.' + m[1]);
      });
    });
    return { ok: offenders.length === 0, detail: offenders.slice(0, 8).join(' | ') || files.length + ' files, no root.KT* reference' };
  });

  r.check('I134', 'no queue bytes are removed anywhere but the gate', () => {
    /* البديل عن «جربت ولقيت»: الفحص بيدوّر على عملية الحذف نفسها في الملف كله.
       مسموح: اللي جوّه releaseQueueBytes نفسها. مسموح كمان مفتاحين مش بايتات (عدّاد اللمّات، ومفتاح فاضي). */
    const ds = read('data-service.js');
    const lines = ds.split('\n');
    const gateStart = lines.findIndex(l => l.includes('function releaseQueueBytes('));
    const gateEnd = lines.findIndex((l, i) => i > gateStart && /^  \}/.test(l));
    const offenders = [];
    lines.forEach((l, i) => {
      if (!/localStorage\.removeItem\(|queueDel\(/.test(l)) return;
      if (i >= gateStart && i <= gateEnd) return;                    /* البوابة نفسها */
      if (/removeItem\(droppedKey\(\)\)/.test(l) && /else localStorage\.removeItem/.test(l)) return;  /* عدّاد */
      if (/if \(!a\.length\) localStorage\.removeItem\(rejectedKey\(\)\)/.test(l)) return;          /* مفتاح فاضي */
      offenders.push((i + 1) + ': ' + l.trim().slice(0, 80));
    });
    return { ok: offenders.length === 0, detail: offenders.join(' | ') };
  });

  r.check('I118', 'the recorded server drill still matches the kt__apply that is in the tree', () => {
    /* الدليل الحقيقي على تكرار العملية جاي من حفر على السيرفر نفسه، مش من رقم مكتوب في الفحص.
       الفحص بيقرا الملف اللي الحفر كتبه، وبيتحقق إن بصمة kt__apply اللي اتحفرت لسه هي اللي في الشجرة —
       فلو حد عدّل الدالة، الدليل ما بقاش ينطبق والفحص بيسقط لحد ما الحفر يتشغّل تاني. */
    const fs = nodeFs, crypto = nodeCrypto, path = nodePath;
    const file = path.join(ROOT, 'tools/drills/idempotency.result.json');
    let rec = null;
    try { rec = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { rec = null; }
    if (!rec) return { ok: false, detail: 'no drill record — run: SUPABASE_ACCESS_TOKEN=… node tools/drills/idempotency.mjs' };
    const parts = [];
    const files = ['supabase/schema.sql'];
    try { for (const f of fs.readdirSync(path.join(ROOT, 'supabase/migrations')).sort()) if (/\.sql$/.test(f)) files.push('supabase/migrations/' + f); } catch (_) { }
    for (const f of files) {
      const txt = fs.readFileSync(path.join(ROOT, f), 'utf8');
      if (!/kt__apply/.test(txt)) continue;
      const m = txt.match(/CREATE OR REPLACE FUNCTION public\.kt__apply[\s\S]*?\$function\$;/g);
      if (m) parts.push(f + '\n' + m.join('\n'));
    }
    const hash = crypto.createHash('sha256').update(parts.join('\n====\n')).digest('hex');
    const cases = rec.cases || {};
    const bad = Object.entries(cases).filter(([, v]) => v.same !== true).map(([k]) => k);
    const fresh = rec.kt_apply_hash === hash;
    return {
      ok: fresh && bad.length === 0 && Object.keys(cases).length >= 8 && !!rec.ran_at,
      detail: JSON.stringify({ fresh, bad, cases: Object.keys(cases).length, ran_at: rec.ran_at, recorded: rec.kt_apply_hash, current: hash }),
    };
  });

  r.check('I120', 'every photo capture path goes through the size cap', () => {
    const face = read('face-crop.js'), qr = read('qr-attendance.js'), plan = read('plan.js');
    const cap = /MAX_PHOTO_BYTES\s*=\s*\d+/.test(face) && face.includes('async function cropSquareCapped') && face.includes('function capCanvas');
    /* كل مسار بياخد صورة: القص بالوش، والقص المركزي اللي ملقاش وش، وفورم الخادم في plan.js.
       أي toDataURL مباشر على مسار صورة بيتخطى السقف. */
    const qrCapped = qr.includes('cropSquareCapped') && qr.includes('capCanvas');
    const planCapped = plan.includes('capCanvas');
    const rawToDataUrl = /\.toDataURL\('image\/jpeg'[^)]*\)/.test(plan) && !planCapped;
    return { ok: cap && qrCapped && planCapped && !rawToDataUrl, detail: JSON.stringify({ cap, qrCapped, planCapped, rawToDataUrl }) };
  });

  r.check('I121', 'a granted or refused persistent-storage request cannot change a decision', () => {
    /* الطلب وعرض نتيجته في offline-ui بس. لو الطابور أو الحفظ قرأ النتيجة، القرار بقى معتمد على المتصفح. */
    const readers = ['data-service.js', 'db.js'].filter(f => /storage\.(persist|persisted)/.test(read(f)));
    const shown = /persistState/.test(read('offline-ui.js')) && /storageLine\(\)/.test(read('settings-ui.js'));
    return { ok: readers.length === 0 && shown, detail: JSON.stringify({ readers, shown }) };
  });

  r.check('I103', 'the update button refuses to clear caches while offline', () => {
    const html = read('index.html');
    const i = html.indexOf("btn.addEventListener('click'");
    const near = i >= 0 ? html.slice(i, i + 700) : '';
    const guarded = /navigator\.onLine===false/.test(near) && near.indexOf('onLine') < near.indexOf('caches.delete');
    return { ok: guarded, detail: guarded ? '' : 'the update button clears caches offline' };
  });

  /* ---- REV-034: deleting a stored queue is as guarded as exporting it ---- */
  r.check('I96', 'every corrupt/legacy queue delete path is behind guardExport', () => {
    const src = read('settings-ui.js');
    const missing = ['[data-corrupt-inplace-export],[data-corrupt-inplace-clear]', '[data-corrupt-export],[data-corrupt-clear]', '[data-legacy-export],[data-legacy-clear]']
      .filter(marker => {
        const i = src.indexOf(marker);
        if (i < 0) return true;
        return !/guardExport\(\)/.test(src.slice(i, i + 260));
      });
    return { ok: !missing.length, detail: missing.length ? 'unguarded delete path: ' + missing.join(', ') : '' };
  });

  /* ---- I31: a render failure reaches the user, not only the console ---- */
  const appjs = read('app.js');
  r.check('I31', 'the boot no longer swallows render errors', () =>
    falsy(/catch\(renderErr\)\{console\.error\('render failed'/.test(appjs), "console.error('render failed') is back"));
  r.check('I31', 'a render failure shows a message that names the screen', () =>
    truthy(appjs.includes('[kt-render]') && appjs.includes("box.id='ktRenderError'"), 'kt-render log + visible banner'));
  r.check('I31', 'every screen is rendered in isolation', () => {
    const missing = ['dashboard','students','attendance','reports','plans','outreach','contests','regularity','servants']
      .filter(v => !new RegExp('\\b' + v + ':\\(\\)=>').test(appjs));
    const guarded = /function renderViewNow\(view,force\)\{[\s\S]{0,220}safeRender\(VIEW_LABEL\[view\]\|\|view,fn\)/.test(appjs);
    return truthy(missing.length === 0 && guarded, 'screens not isolated: ' + missing.join(', ') + (guarded ? '' : ' (renderViewNow not guarded)'));
  });
  r.check('I31', 'the diagnostic names the suspect records', () =>
    truthy(appjs.includes('function badRecords(') && appjs.includes("push('student'") && appjs.includes("push('meeting'"), 'badRecords names students and meetings'));

  /* ---- I32: one bad record cannot break a screen ---- */
  const guardFile = read('db.js');
  r.check('I32', 'the text guard exists at the data boundary', () =>
    truthy(guardFile.includes('root.KTText =') && guardFile.includes('function ktName('), 'KTText guard in db.js'));
  r.check('I32', 'no unguarded name.trim / name.localeCompare / name.split in app code', () => {
    const files = SHELL.filter(f => f.endsWith('.js') && f !== 'supabase.min.js');
    const hits = [];
    for (const f of files) {
      let src = '';
      try { src = read(f); } catch { continue; }
      for (const re of [/\.name\.trim\(/, /\.name\.localeCompare\(/, /\.name\.split\(/]) {
        if (re.test(src)) hits.push(f + ' ' + re.source);
      }
    }
    return truthy(hits.length === 0, hits.join(', '));
  });
  r.check('I32', 'every screen that sorts by name goes through the guard', () => {
    const must = ['app.js', 'attendance.js', 'meeting-service.js', 'reports-pdf.js', 'plan.js', 'team-ui.js', 'regularity-ui.js', 'weekly-dashboard.js', 'qr-attendance.js', 'students-ui.js'];
    const missing = must.filter(f => { try { return !read(f).includes('KTText.'); } catch { return false; } });
    return truthy(missing.length === 0, 'no guard in: ' + missing.join(', '));
  });
  r.check('I32', 'navigation renders every view inside the guard', () =>
    truthy(/renderViewNow\(view,false\);/.test(read('app.js')), 'go() renders through renderViewNow -> safeRender'));

  /* ---- I33: a bad or empty pull is an error, never an empty app ---- */
  const dbjs = read('db.js');
  const dsjs = read('data-service.js');
  r.check('I33', 'the pull rejects a response that is not an object', () =>
    truthy(/typeof d !== 'object' \|\| Array\.isArray\(d\)/.test(dbjs), 'pullAll shape guard'));
  r.check('I33', 'the pull rejects a response with none of the expected stores', () =>
    truthy(dbjs.includes("pull: response has none of the expected stores"), 'empty-response guard'));
  r.check('I33', 'an all-empty pull cannot wipe the screen when the app holds data', () =>
    truthy(dsjs.includes('ktEmptyPull') && /if \(had && empty\) throw emptyPullError\(\);/.test(dsjs), 'reload empty guard'));
  r.check('I33', 'state is only assigned through the guarded reload or the snapshot open', () =>
    truthy((dsjs.match(/assignState\(/g) || []).length === 3, 'assignState must appear exactly in reload and openFromSnapshot')
      && truthy(/function openFromSnapshot\(rec\)[\s\S]{0,400}assignState\(rec\.data\)/.test(dsjs), 'openFromSnapshot assigns the snapshot'));

  /* ---- I35: the boot reads are one round trip, not three ---- */
  r.check('I35', 'a warm pull exists and is started before the profile check', () => {
    const dbj = read('db.js'), ca = read('cloud-auth.js');
    const started = dbj.includes('function startWarmPull(');
    const used = /startWarmPull\(\);/.test(ca);
    const before = ca.indexOf('startWarmPull') > 0 && ca.indexOf('startWarmPull') < ca.indexOf('KTDB.me()');
    return truthy(started && used && before, 'startWarmPull present/used/before kt_me');
  });
  r.check('I35', 'the pull and the metadata reads reuse the warm snapshot', () => {
    const dbj = read('db.js');
    const pull = /const d = \(warmFresh\(\) && warmData\) \|\| await \(warmPromise \|\| rpc\('kt_pull'\)/.test(dbj);
    const meta = dbj.includes('warmData') && dbj.includes('Object.prototype.hasOwnProperty.call(bag, key)');
    const store = /KV_STORES\[store\] && warmFresh\(\) && warmData\[store\]/.test(dbj);
    return truthy(pull && meta && store, 'pull/meta/store reuse');
  });
  r.check('I35', 'a write drops the warm snapshot so nothing stale is served', () => {
    const dbj = read('db.js');
    const at = dbj.indexOf('function markOwn(');
    const body = at >= 0 ? dbj.slice(at, at + 400) : '';
    return truthy(body.includes('invalidateWarm()'), 'markOwn clears the warm pull');
  });

  /* ---- I38: the version is visible on the splash and in settings ---- */
  r.check('I38', 'the boot splash shows the version from the shell meta', () =>
    truthy(html.includes('id="bootVer"') && /__bv\.textContent=__mv\.getAttribute\('content'\)/.test(html), 'splash version line'));
  r.check('I38', 'settings shows the running app version and the running worker version', () => {
    const st = read('settings-ui.js');
    return truthy(st.includes('function shellVersion()') && st.includes("id=\"appVersion\"") && st.includes("' · العامل: '"), 'settings version row');
  });

  /* ---- I36: the shell says which version it is ---- */
  r.check('I36', 'the version stamp in the shell matches the service worker VERSION', () => {
    const v = (/const VERSION = '([^']+)'/.exec(sw) || [])[1];
    const m = (/meta name="kt-version" content="([^"]+)"/.exec(html) || [])[1];
    return truthy(!!v && !!m && v === m, 'sw=' + v + ' shell=' + m);
  });

  /* ---- I37: an update always lands, and never leaves a shell that cannot render ---- */
  r.check('I37', 'install retries every file and survives a partial cache', () => {
    const hasRetry = /for \(let attempt = 0; attempt < 3; attempt\+\+\)/.test(sw);
    const keepsDoc = sw.includes("throw new Error('shell-doc-incomplete')");
    return truthy(hasRetry && keepsDoc, 'retry loop + mandatory complete document');
  });
  r.check('I37', 'a truncated document is never served as the app shell', () =>
    truthy(/return new Response\(recoveryHtml\(\), \{ headers/.test(sw) && !/return res;\s*\/\/ مفيش بديل/.test(sw), 'no incomplete shell'));
  r.check('I37', 'the page asks for an update when the app comes back', () => {
    const u = read('ui.js');
    return truthy(u.includes('visibilitychange') && u.includes('r.update()') && u.includes("addEventListener('pageshow'"), 'update-on-resume hooks');
  });
  /* 2.6.18: the guard moved with the cache-first navigation — the background refresh refuses
     to cache a document from another version, and the cold path serves only its own version. */
  r.check('I37', 'a newer document is never paired with older cached code', () =>
    truthy(/async function refreshShellDoc\(/.test(sw) && /if \(ver && ver !== VERSION\) return;/.test(sw) && /if \(!ver \|\| ver === VERSION\)/.test(sw), 'version-skew guard on both paths'));
  r.check('I37', 'the worker still takes over immediately and keeps the navigation rules', () =>
    truthy(sw.includes('await self.skipWaiting()') && sw.includes('await self.clients.claim()') && sw.includes('const isShellNav'), 'skipWaiting + claim + isShellNav'));

  /* ---- I39: reopening a closed meeting is a role, not a second secret ---- */
  const msjs = read('meeting-service.js');
  const mui = read('meetings-ui.js');
  r.check('I39', 'reopen is guarded by the admin role', () =>
    truthy(/function reopen\(m, d, o\) \{[\s\S]{0,400}KTRole\.isAdmin/.test(msjs), 'reopen checks KTRole.isAdmin'));
  r.check('I39', 'reopen does not ask for a PIN', () => {
    const i = msjs.indexOf('function reopen(m, d, o)');
    const j = msjs.indexOf('function logAttendanceChange(', i);
    const block = i >= 0 && j > i ? msjs.slice(i, j) : '';
    return truthy(block.length > 0 && !block.includes('managerVerified') && !block.includes('KTManager'), 'reopen block free of PIN checks');
  });
  r.check('I39', 'the reopen dialog has no PIN field and the audit names the account', () => {
    const i = mui.indexOf('async function reopen(id)');
    const j = mui.indexOf('async function approveLegacy(id)');
    const block = i >= 0 && j > i ? mui.slice(i, j) : '';
    return truthy(block.length > 0 && !block.includes('KTManager') && block.includes('سبب إعادة الفتح') && msjs.includes("const actor = (me && (me.name || me.email)) || 'أمين الخدمة'"), 'dialog without PIN + named actor');
  });

  /* ---- I40: the PIN is optional and never blocks a normal action ---- */
  const stui = read('settings-ui.js');
  r.check('I40', 'the settings card does not nag about a missing PIN', () =>
    truthy(!stui.includes('لازم تضبطه قبل إعادة فتح') && stui.includes('غير مضبوط — اختياري'), 'neutral wording'));
  r.check('I40', 'the PIN can be removed with the current PIN', () =>
    truthy(stui.includes('async function removePin()') && stui.includes('delete KTData.state.settings.managerPin'), 'remove action'));
  r.check('I40', 'restore and reset fall back to a typed confirmation', () =>
    truthy(/if \(KTManager.isConfigured\(\)\) \{[\s\S]{0,200}askForm\(/.test(stui) && stui.includes("x.confirm || '').trim() === 'تأكيد'"), 'typed confirmation fallback'));
  r.check('I40', 'legacy approval works without a PIN', () =>
    truthy(read('manager-pin.js').includes('async function promptOrConfirm(') && read('meetings-ui.js').includes('KTManager.promptOrConfirm('), 'promptOrConfirm wired'));

  /* ---- I43: a refused write is visible and is never auto-retried ---- */
  {
    const ds = read('data-service.js');
    const ss = read('save-state.js');
    /* التوقيع بقى dropPending(opts): الحذف محتاج طلب صريح من المستخدم (FIX-023) */
    const dropFn = /function dropPending\([^)]*\)[\s\S]{0,1600}?\n  \}/.exec(ds);
    /* الجسم الفعلي لـ flushPending اسمه flushPendingInner بعد ما اتلفّ في قفل بين التبويبات */
    const flushFn = /async function flushPendingInner\(\)[\s\S]*?\n  \}/.exec(ds) || /async function flushPending\(\)[\s\S]*?\n  \}/.exec(ds);
    r.check('I43', 'a refused op is parked, not dropped, when the send fails', () =>
      truthy(/function deadLetter\(/.test(ds) && /deadLetter\(split\.bad/.test(ds) && /split\.bad\.forEach\(revertOp\)/.test(ds), 'deadLetter/revertOp wiring'));
    r.check('I43', 'sign-out clears the rejected list with the queue', () =>
      truthy(!!dropFn && /rejectedKey\(\)/.test(dropFn[0]), 'dropPending must remove the rejected key'));
    r.check('I43', 'the flush never re-queues a rejected op by itself', () => {
      const body = flushFn ? flushFn[0] : '';
      return { ok: !!body && !/readRejected\(/.test(body), detail: body ? (/readRejected\(/.test(body) ? 'flushPending reads the rejected list' : 'clean') : 'flushPending not found' };
    });
    r.check('I43', 'the save bar tells a refusal apart from a network wait', () =>
      truthy(/info\.rejected/.test(ss) && /is-rejected/.test(ss) && /شوف السبب/.test(ss), 'save-state rejected branch'));
    r.check('I43', 'a refusal reason is never a raw SQLSTATE', () => {
      const sr = /function serverReason\(e\)[\s\S]*?\n  \}/.exec(ds);
      const body = sr ? sr[0] : '';
      return { ok: !!body && !/return\s+pg\s*;/.test(body), detail: body ? (/return\s+pg\s*;/.test(body) ? 'returns the pg code' : 'clean') : 'serverReason not found' };
    });
  }

  /* ---- I45: a failed restore says why, in Arabic, and an abort is never silent ---- */
  {
    const su = read('settings-ui.js');
    const bs = read('backup-service.js');
    r.check('I45', 'a failed restore carries its reason into the toast', () =>
      truthy(/const reason = String\(errText\(e\)/.test(su) && /toast\('فشلت الاستعادة — ' \+/.test(su), 'reason in the toast'));
    r.check('I45', 'cancelling a restore says so instead of doing nothing', () =>
      truthy(/اتلغت الاستعادة/.test(su) && /محتاجة تأكيد الرمز/.test(su), 'both aborts toast'));
    r.check('I45', 'a cancelled restore cannot overwrite the safety copy', () => {
      const i = su.indexOf('async function applyRestore()');
      const j = su.indexOf('async function restoreSafety()', i);
      const body = i >= 0 && j > i ? su.slice(i, j) : '';
      const ask = body.indexOf('askDialog');
      const pin = body.indexOf('requireManagerIfSet');
      const safety = body.indexOf('createSafetyBackup');
      const restore = body.indexOf('KTBackup.restore(');
      return {
        ok: !!body && ask > 0 && pin > ask && safety > pin && restore > safety,
        detail: JSON.stringify({ ask, pin, safety, restore }),
      };
    });
    r.check('I45', 'the safety backup is read from where it is written', () =>
      truthy(/getMetaAnywhere/.test(bs) && /getMetaAnywhere/.test(read('db.js')), 'local first, cloud as fallback'));
    r.check('I45', 'a safety backup that did not land is reported, not assumed', () =>
      truthy(/back\.createdAt !== rec\.createdAt/.test(bs), 'write is read back'));
    r.check('I45', 'a verification failure names the section in Arabic, never the store', () => {
      const m = /throw new Error\('التحقق بعد الحفظ لقى فرق في: ' \+ sectionsAr\(diff\)/.test(bs);
      const map = /const SECTION_AR = \{[^}]*auditLog: 'سجل التدقيق'/.test(bs);
      return truthy(m && map, 'plain section names');
    });
  }

  /* ---- I41: the reopen audit row comes from the server ---- */
  const patch120 = read('supabase-patch-1.2.0-reopen-audit.sql');
  r.check('I41', 'the server refuses a reopen without a written reason', () =>
    truthy(patch120.includes("raise exception 'إعادة فتح اجتماع مُنهى لازم يكون معاها سبب مكتوب"), 'reason guard in kt__apply'));
  r.check('I41', 'the server writes the reopen audit row itself', () =>
    truthy(patch120.includes("insert into public.kt_auditlog") && patch120.includes("'srv-reopen-'"), 'server audit insert'));
  r.check('I41', 'the patch is forward-only', () =>
    truthy(/create or replace function public\.kt__apply/i.test(patch120) && !/\bdrop\s+(table|function|schema)\b/i.test(patch120), 'create or replace only'));
  r.check('I41', 'the client no longer writes the reopen audit row', () => {
    const i = msjs.indexOf('function reopen(m, d, o)');
    const j = msjs.indexOf('function logAttendanceChange(', i);
    const block = i >= 0 && j > i ? msjs.slice(i, j) : '';
    return truthy(block.length > 0 && !block.includes("'reopened'"), 'no client reopen audit');
  });

  /* ---- I29: the client's scope must stay the server's scope ---- */
  const roles = read('roles.js');
  r.check('I29', 'no all-grades shortcut for servants', () => falsy(/return me \? ALL_GRADES\.slice\(\) : \[\];/.test(roles), 'the 1.1.1 shortcut is back'));
  r.check('I29', 'client scope reads classAssignments like kt__scope', () => contains(roles, 'c.servantId === sid', 'classAssignments branch'));

  /* ---- server-side enforcement is still there ---- */
  const p110 = read('supabase-patch-1.1.0.sql');
  r.check('I19', 'server rejects writes to a locked meeting', () => contains(p110, 'public.kt__locked(m)', 'kt__locked in servant check'));
  r.check('I20', 'server stamps recordedBy', () => contains(p110, "'recordedBy', me_name", 'stamp'));
  r.check('I24', 'servant pull strips personal fields', () => contains(p110, 'strip_student', 'strip list'));
  r.check('I25', 'every granted function checks auth or role', () => {
    const granted = [...p110.matchAll(/grant execute on function public\.([a-z_]+)\(/g)].map(m => m[1]);
    const bodies = {};
    for (const fn of granted) {
      const re = new RegExp('create or replace function public\\.' + fn + '\\([\\s\\S]*?\\$\\$([\\s\\S]*?)\\$\\$', 'g');
      let m, last = null; while ((m = re.exec(p110))) last = m[1];
      bodies[fn] = last || '';
    }
    /* A function is gated if it explicitly refuses anonymous callers, checks a role,
     * checks a student token, or is inherently scoped by auth.uid() in its own query. */
    const ungated = granted.filter(fn => !/auth\.uid\(\)|kt__role\(\)|kt__student_by_token/.test(bodies[fn]));
    return { ok: ungated.length === 0, detail: ungated.join(', ') };
  });

  /* ---- I481–I484: الوعود اللي اتقالت لصاحب الخدمة عن صفحة المخدوم ---- */
  {
    const stu = read('student.js');
    const stuCss = read('student.css');

    r.check('I481', 'the member page reads that member and nothing else: one token call, no roster and no pull', () => {
      const rpcs = [...stu.matchAll(/call\(\s*['"]([a-z_]+)['"]/g)].map(m => m[1]);
      const allowed = new Set(['kt_student_home', 'kt_exam_active', 'kt_exam_start', 'kt_exam_save', 'kt_exam_submit', 'kt_exam_resume', 'kt_exam_review', 'kt_exam_rank']);
      const foreign = [...new Set(rpcs.filter(x => !allowed.has(x)))];
      const pulls = /kt_pull|kt_apply|KTData\.state/.test(stu);
      return { ok: foreign.length === 0 && !pulls, detail: JSON.stringify({ rpcs: [...new Set(rpcs)], foreign, pulls }) };
    });

    r.check('I482', 'the card QR still opens student.html#t=<token>: the page parses that shape and the card writes it', () => {
      const parse = /#t=\(\[A-Za-z0-9_/.test(stu);
      const writes = /student\.html#t=/.test(read('qr-gen.js')) || /student\.html#t=/.test(read('cards-render.js'));
      return { ok: parse && writes, detail: JSON.stringify({ parse, writes }) };
    });

    r.check('I483', 'the page is complete and readable before any animation: no hiding rules, no stu-anim mechanism, reduced-motion guard present', () => {
      /* الحركة مش مسموح تخبّي حاجة: مفيش opacity:0 على كارت قبل الكلاس، فالصفحة مقروءة
         سواء الـrAF اشتغل أو لأ (تبويب في الخلفية الـrAF فيه مش بيشتغل). */
      /* فخ الاختفاء مش .stu-anim بس: ملف معاينة Abn كان فيه .anim و.reveal بـopacity:0
         مستنيين كلاس تاني يظهرهم، واتشالوا. الفحص بيمنع رجوعهم بأي اسم. */
      const hidingRules = [...stuCss.matchAll(/\.(anim|reveal|fade-in|js-hide)[^{]*\{[^}]*opacity\s*:\s*0/g)].map(m => m[0]);
      const noHiding = hidingRules.length === 0;
      /* آلية stu-anim/lift اتشالت مع إعادة كتابة تنسيق Muse (2.11.80): الصفحة
         ما عادتش بتخبي ولا بتحرك كروت قبل أول رسم أصلًا، فالضمان هو غياب
         الإخفاء وغياب الآلية نفسها، مع بقاء حارس تقليل الحركة في الـCSS. */
      const mechanismGone = !/stu-anim|stu-in|\.lift/.test(stuCss) && !/stu-anim|stu-in/.test(stu);
      const reducedGuard = /@media \(prefers-reduced-motion:reduce\)/.test(stuCss);
      return { ok: noHiding && mechanismGone && reducedGuard, detail: JSON.stringify({ noHiding, hidingRules: hidingRules.slice(0, 3), mechanismGone, reducedGuard }) };
    });

    r.check('I484', 'the 3D tilt is off for reduced motion and for a low-end device, and the page still renders without it', () => {
      const guard = /prefers-reduced-motion: reduce/.test(stu) && /hardwareConcurrency/.test(stu) && /deviceMemory/.test(stu);
      const tiltOnlyHero = /querySelector\('\.stu-hero'\)/.test(stu);
      /* الكلمة في تعليق مش كود: بنشوف استدعاء فعلي بس */
      const noWebgl = !/getContext\(\s*['"]webgl|new\s+THREE\.|import\s+.*three/i.test(stu);
      return { ok: guard && tiltOnlyHero && noWebgl, detail: JSON.stringify({ guard, tiltOnlyHero, noWebgl }) };
    });

    r.check('I485', 'the open-exam line reads only fields the home payload carries: count, title, durationMin, id', () => {
      /* العيب اللي عدّى: الكلاينت كان بيقرا x.questions.length والـpayload بيحمل count بس،
         فعدد الأسئلة اختفى من غير ما حد ياخد باله. الفحص بيربط حقول الكلاينت بمفاتيح
         الـpayload نفسها اللي في جسم الدالة في المرآة. */
      const sql = read('supabase/schema.sql');
      const at = sql.indexOf("'exams', coalesce((");
      const payload = at < 0 ? '' : sql.slice(at, at + 900);
      const keys = new Set([...payload.matchAll(/(?<!->)'([a-zA-Z]+)',/g)].map(m => m[1]));
      const tpl = (stu.match(/const exx = \(st\.k === 'open' && open\[0\]\) \? open\[0\] : null;[\s\S]{0,400}/) || [''])[0];
      const reads = [...new Set([...tpl.matchAll(/\b(?:exx|x)\.([a-zA-Z]+)/g)].map(m => m[1]))];
      const missing = reads.filter(k => !keys.has(k));
      return { ok: reads.length > 0 && missing.length === 0, detail: JSON.stringify({ reads, keys: [...keys], missing }) };
    });

    r.check('I486', 'the mirror never grants or revokes a function before it defines it: a fresh restore cannot stop on a function that does not exist yet', () => {
      const sql = read('supabase/schema.sql');
      const defined = new Map();
      for (const m of sql.matchAll(/create\s+or\s+replace\s+function\s+public\.([a-z0-9_]+)\s*\(/gi)) {
        const k = m[1].toLowerCase();
        if (!defined.has(k)) defined.set(k, m.index);
      }
      const early = [];
      for (const m of sql.matchAll(/(revoke|grant)\s+execute\s+on\s+function\s+public\.([a-z0-9_]+)\s*\(/gi)) {
        const k = m[2].toLowerCase();
        const where = defined.get(k);
        if (where === undefined) early.push(k + ':never-defined');
        else if (m.index < where) early.push(k + ':before-def');
      }
      return { ok: early.length === 0, detail: JSON.stringify({ early: [...new Set(early)].slice(0, 10), functions: defined.size }) };
    });

    /* I520: العميل بينطق جملة السيرفر نفسها لما اجتماع يبقى مقفول. لو السيرفر اتغيّر لفظه،
       الفحص بيسقط — بدل ما العميل يفضل يقول جملة السيرفر ما بقاش بيقولها. */
    r.check('I520', 'the client quotes the server lock sentence verbatim from a raise exception in the mirror', () => {
      const sql = read('supabase/schema.sql');
      const client = read('attendance.js');
      const m = /toast\('(الاجتماع [^']*)'\)/.exec(client);
      const sentence = m ? m[1] : '';
      const esc = sentence.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const inServer = !!sentence && new RegExp("raise\\s+exception\\s+'" + esc + "'").test(sql);
      return { ok: !!sentence && inServer, detail: JSON.stringify({ sentence, inServer }) };
    });

    r.check('I487', "the next-meeting query skips old-record lifecycles and a today meeting whose time has passed, in the migration and the mirror alike", () => {
      const mig = read('supabase/migrations/0036_student_next_meeting.sql');
      const sql = read('supabase/schema.sql');
      const shape = f => ({
        lifecycle: /lifecycle',\s*''\)\s*not in\s*\(\s*'completed',\s*'legacy_review',\s*'legacy_approved'\s*\)/.test(f),
        timeGuard: /'HH24:MI'/.test(f) && /startTime',\s*''\)\s*>=/.test(f)
      });
      const a = shape(mig), b = shape(sql);
      const ok = a.lifecycle && a.timeGuard && b.lifecycle && b.timeGuard;
      return { ok, detail: JSON.stringify({ migration: a, mirror: b }) };
    });

    r.check('I488', 'the exam card has the four approved states, its exact copy, and no button in the empty state', () => {
      const copy = {
        /* الحالة الفاضية بقت جملة واحدة بقرار المالك: العنوان بيقولها، ومفيش سطر تاني */
        empty: /'مفيش امتحان دلوقتي'/.test(stu) && !/هنعرفك هنا أول ما ينزل امتحان جديد/.test(stu),
        running: /الامتحان مفتوح، وفاضل على قفله/.test(stu),
        closing: /خد بالك، فاضل على قفل الامتحان/.test(stu),
        soon: /الامتحان هيفتح /.test(stu)
      };
      const soonNoStart = /هيبدأ قريب/.test(stu) && !/ذكّرني لما يبدأ|ذكرني لما يبدأ/.test(stu);
      const threshold = /const SOON_S = 300/.test(stu);
      /* الحالة الفاضية بقت بتشيل الزرار من الكارت بدل ما ترسم بلوك من غيره */
      /* في ماركب Abn الزرار موجود وبيتشال قبل الرسم في حالة «مفيش امتحان».
         فالضمان بقى «اتشال قبل الرسم» — والفحص بيطلب الحالتين: الزرار بيتشال،
         ونص الحالة الفاضية بيتكتب في نفس الفرع. */
      const emptyNoButton = /if \(st\.k === 'none'\) btn\.remove\(\);/.test(stu)
        && /if \(st\.k === 'none'\) \{[\s\S]{0,220}?if \(line\) line\.remove\(\);/.test(stu)
        && /if \(meta && st\.k === 'none'\) \{ meta\.remove\(\); \}/.test(stu);
      const ok = copy.empty && copy.running && copy.closing && copy.soon && soonNoStart && threshold && emptyNoButton;
      return { ok, detail: JSON.stringify({ copy, soonNoStart, threshold, emptyNoButton }) };
    });

    r.check('I489', 'a missing or failed photo falls back to the name initial: the letter is always behind, and a broken image is removed', () => {
      const guard = stu.indexOf('^data:image\\/') >= 0;
      /* «الحرف دايمًا تحت الصورة» — بنعدّ خانات الصورة في التمبليت وبنطلب إن
         كل واحدة ليها بديل بالحرف وإزالة للصورة المكسورة، مش نص واحد بيظهر مرة. */
      const slots = (stu.match(/class="student-photo"/g) || []).length;
      /* خانة واحدة بس في التمبليت، والكود بيملاها بـq(). لو ظهرت خانة تانية الفحص لازم
         يحمر لحد ما الكود يملا الاتنين — وإلا الخانة الجديدة بتفضل من غير بديل والفحص أخضر. */
      const slotsOk = slots === 1;
      const letterBehind = slotsOk
        && /else medal\.innerHTML = `<b class="init">\$\{esc\(initial\)\}<\/b>`/.test(stu);
      const onError = slots > 0
        && /if \(photo\) medal\.innerHTML = `<img alt="" src="\$\{esc\(photo\)\}" onerror="this\.remove\(\)">`/.test(stu);
      const noEmptySrc = !/<img alt="" src="\$\{esc\(photo\)\}">/.test(stu);
      const ok = slotsOk && guard && letterBehind && onError && noEmptySrc;
      return { ok, detail: JSON.stringify({ slots, guard, letterBehind, onError, noEmptySrc }) };
    });

    r.check('I490', 'starting an exam is always two steps: the first press opens a confirmation and only its button starts', () => {
      const confirm = /className = 'stu-confirm'/.test(stu) && /data-go="1"/.test(stu) && /data-back="1"/.test(stu);
      const guarded = /if \(q\('\.stu-confirm'\)\) return;/.test(stu);
      /* FIX-067: زرار التأكيد بيعطّل الزرين ويشيل التأكيد من المسار قبل ما ينادي
         startExam، وstartExam نفسه محروس بـEX.starting — دوسة تانية في نفس اللحظة
         ما تبعتش kt_exam_start تاني. الفحص السلوكي هو I498. */
      const startOnlyFromConfirm = /c\.querySelector\('\[data-go\]'\)\.addEventListener\('click', \(\) => \{[\s\S]{0,400}c\.remove\(\);[\s\S]{0,120}startExam\(rb\.getAttribute\('data-exam'\)\);/.test(stu)
        && /if \(EX\.starting\) return;/.test(stu);
      const firstPressDoesNotStart = !/addEventListener\('click', \(\) => startExam\(b\.getAttribute\('data-exam'\)\)\)/.test(stu);
      const ok = confirm && guarded && startOnlyFromConfirm && firstPressDoesNotStart;
      return { ok, detail: JSON.stringify({ confirm, guarded, startOnlyFromConfirm, firstPressDoesNotStart }) };
    });

    r.check('I491', 'the page exposes no way to record attendance or send a reminder: the two buttons the owner removed are gone', () => {
      const words = !/أنا جاي|ذكّرني قبلها|ذكرني قبلها/.test(stu);
      const paths = !/rsvp|remind|notifyMe/i.test(stu);
      const calls = [...stu.matchAll(/call\(\s*['"]([a-z_]+)['"]/g)].map(m => m[1]);
      const allowed = new Set(['kt_student_home', 'kt_exam_active', 'kt_exam_start', 'kt_exam_save', 'kt_exam_submit', 'kt_exam_resume', 'kt_exam_review', 'kt_exam_rank']);
      const extra = [...new Set(calls.filter(x => !allowed.has(x)))];
      const ok = words && paths && extra.length === 0;
      return { ok, detail: JSON.stringify({ words, paths, extra }) };
    });

    r.check('I492', 'the entry gate never stands between the member and the page: it exists only when motion is allowed, and opens on its own', () => {
      const gate = /className = 'stu-gate'/.test(stu);
      const guard = /if \(!reduce && !weak && !seen\) \{/.test(stu);
      const autoOpen = /setTimeout\(open, 6000\)/.test(stu);
      const clickOpen = /g\.addEventListener\('click', open\)/.test(stu);
      const nothingHidden = !/(\.stu-card|\.lift)[^{]*\{[^}]*opacity\s*:\s*0/.test(stuCss);
      const ok = gate && guard && autoOpen && clickOpen && nothingHidden;
      return { ok, detail: JSON.stringify({ gate, guard, autoOpen, clickOpen, nothingHidden }) };
    });

    r.check('I493', 'the next-meeting counter runs only on a real time, and states the date alone when the meeting has none', () => {
      const timeGate = /cd\.setAttribute\('data-time', nx\.startTime \|\| ''\)/.test(stu);
      const cellsOnlyWithTime = /if \(!nxTime\) \{\s*const grid = q\('\.count-grid'\);/.test(stu);
      const dateOnly = /count-box wide"><b>\$\{esc\(whenAr\(nx\.date\)\)\}/.test(stu);
      const tickGuard = /if \(cdc && cdc\.getAttribute\('data-time'\)\) \{/.test(stu);
      const ok = timeGate && cellsOnlyWithTime && dateOnly && tickGuard;
      return { ok, detail: JSON.stringify({ timeGate, cellsOnlyWithTime, dateOnly, tickGuard }) };
    });

    r.check('I494', 'the month calendar is built from the date: weekday names come from one list and the days from the month itself', () => {
      const wd = /const WD = \['أحد', 'اتنين', 'تلات', 'أربع', 'خميس', 'جمعة', 'سبت'\]/.test(stu);
      const built = /new Date\(y, mo \+ 1, 0\)\.getDate\(\)/.test(stu) && /new Date\(y, mo, 1\)\.getDay\(\)/.test(stu);
      const loop = /for \(let day = 1; day <= dim; day\+\+\)/.test(stu);
      const ok = wd && built && loop;
      return { ok, detail: JSON.stringify({ wd, built, loop }) };
    });
  }

  /* ---- every RPC the client calls exists in a repo SQL file (with the known drift allowlisted) ---- */
  /* الجرد بقى يقرا الهجرات كمان: الدوال اللي بتتولد في supabase/migrations مش لازم تتحط في
     قايمة السماح، لأن القايمة دي للحاجات اللي في قاعدة البيانات ومش في الريبو — مش العكس. */
  const migDir = path.join(ROOT, 'supabase/migrations');
  const migSql = (nodeFs.existsSync(migDir) ? readdirSync(migDir).filter(f => f.endsWith('.sql')) : [])
    .map(f => read(path.join('supabase/migrations', f))).join('\n');
  const sqlAll = ['supabase-setup.sql', 'supabase-patch-1.0.4.sql', 'supabase-patch-1.1.0.sql', 'supabase-patch-2.0.0.sql']
    .map(f => read(f)).join('\n') + '\n' + migSql;
  const defined = new Set([...sqlAll.matchAll(/function public\.([a-z_]+)/g)].map(m => m[1]));
  const jsFiles = ['db.js', 'student.js', 'qr-attendance.js', 'cloud-auth.js', 'notifications.js', 'team-ui.js', 'exam-ui.js'];
  const used = new Set();
  for (const f of jsFiles) for (const m of read(f).matchAll(/(?:rpc|call)\(\s*'(kt_[a-z_]+)'/g)) used.add(m[1]);
  const unknown = [...used].filter(n => !defined.has(n) && !RPC_DRIFT_ALLOWLIST.includes(n));
  r.check('I23', 'every RPC the client calls exists in a repo SQL file', () => eq(unknown.length, 0, 'undefined: ' + unknown.join(', ')));

  /* ---- I480: the photo gate must fail closed on NULL, not only on false ----
     `= any(array)` is NULL when the value or an element is NULL; `not NULL` is NULL; a PL/pgSQL
     IF treats NULL as not satisfied, so a bare `if not ((d->>'grade') = any(g) ...)` lets a
     servant outside his grades through for a member with no grade. The guard has to be an
     explicit true, which coalesce makes plain. Checked in the migration AND the mirror, because
     the drift gate compares signatures, not bodies. */
  r.check('I480', 'the member-photo scope guard treats a NULL grade as out of scope, in the migration and in the mirror', () => {
    const mig = read('supabase/migrations/0035_student_photo.sql');
    const mirror = read('supabase/schema.sql');
    const guard = s2 => /if not \(coalesce\(\(d->>'grade'\) = any\(g\), false\) or coalesce\(public\.kt__round_has\(p_id, sid\), false\)\) then/.test(s2);
    const bare = s2 => /if not \(\(d->>'grade'\) = any\(g\)/.test(s2);
    return { ok: guard(mig) && guard(mirror) && !bare(mig) && !bare(mirror), detail: JSON.stringify({ migrationGuard: guard(mig), mirrorGuard: guard(mirror), migrationBare: bare(mig), mirrorBare: bare(mirror) }) };
  });

  /* ---- every JS file parses ---- */
  const jsFilesAll = SHELL.filter(f => f.endsWith('.js') && !f.startsWith('assets/'));
  const syntax = [];
  for (const f of jsFilesAll) {
    try { execFileSync(process.execPath, ['--check', path.join(ROOT, f)], { stdio: 'pipe' }); }
    catch (e) { syntax.push(f + ': ' + String(e.stderr || e.message).split('\n').find(l => l.includes('Error')) || 'syntax error'); }
  }
  r.check('I26', 'every app script parses', () => eq(syntax.length, 0, syntax.join(' | ')));

  /* ---- config sanity ---- */
  r.check('I23', 'cloud-config has real values, not placeholders', () => {
    const cfg = read('cloud-config.js');
    return falsy(/ضع_رابط_المشروع_هنا|ضع_المفتاح_العام_هنا/.test(cfg), 'placeholder left in cloud-config.js');
  });

  /* ---- I47: student add/edit is admin-only in the UI; servant form is contact-only ---- */
  {
    const app = read('app.js');
    const su = read('students-ui.js');
    const rolesCss = read('roles.js');
    r.check('I47', 'add/edit student buttons are admin-only', () =>
      truthy(/id="addStudentBtn"[^>]*admin-only|admin-only[^>]*id="addStudentBtn"/.test(html)
        && /id="quickAddStudent"[^>]*admin-only|admin-only[^>]*id="quickAddStudent"/.test(html)
        && /id="detailsEditBtn"[^>]*admin-only|admin-only[^>]*id="detailsEditBtn"/.test(html)
        && su.includes('admin-only" data-act="edit"')
        && rolesCss.includes('body.role-servant [data-act="edit"]'),
        'addStudentBtn/quickAddStudent/detailsEditBtn/data-act=edit must stay admin-only'));
    r.check('I47', 'servant student form cannot create and locks protected inputs', () =>
      truthy(app.includes("if(servant&&!s){toast('إضافة المخدومين لأمين الخدمة بس');return;}")
        && app.includes('STUDENT_PROTECTED_INPUTS')
        && app.includes('$(fid).disabled=servant'),
        'openStudentForm servant guard + disabled protected inputs'));
    r.check('I47', 'people import (bulk add/delete) is admin-only', () =>
      truthy(/class="sub-h admin-only">استيراد/.test(html)
        && /file-btn admin-only">اختيار ملف JSON/.test(html)
        && /file-btn admin-only">استيراد المخدومين من Excel/.test(html)
        && /id="peopleImportBox" class="import-box admin-only"/.test(html),
        'import controls in dataHubPeopleGroup must stay admin-only (FIX-003)'));
    r.check('I47', 'servant save sends contact fields only', () =>
      truthy(app.includes('const {additionalPhones:_omit,...contact}=ct;')
        && app.includes("toast(servant?'تم تصحيح أرقام التواصل'"),
        'servant submit must not rebuild the protected record'));
  }

  /* ---- manifest validity ---- */
  r.check('I8', 'manifest.webmanifest parses', () => { JSON.parse(read('manifest.webmanifest')); return true; });

  /* ---- I46: CSP inline-script hashes must match the HTML, or the app breaks silently ----
   * vercel.json allows the inline scripts in index.html by SHA-256 hash instead of
   * 'unsafe-inline'. Editing one of those scripts without updating its hash makes the
   * browser refuse to run it in production while everything looks fine locally, so the
   * gate recomputes every inline hash and compares it with the CSP in vercel.json. */
  r.check('I46', 'CSP sha256 hashes match every inline script in the HTML pages', () => {
    const vercel = JSON.parse(read('vercel.json'));
    const csp = (vercel.headers || [])
      .flatMap(h => h.headers || [])
      .find(h => h.key === 'Content-Security-Policy');
    if (!csp) return { ok: false, detail: 'no Content-Security-Policy header in vercel.json' };
    const scriptSrc = (csp.value.split(';').map(s => s.trim()).find(s => s.startsWith('script-src')) || '');
    const declared = new Set([...scriptSrc.matchAll(/'sha256-([A-Za-z0-9+/=]+)'/g)].map(m => m[1]));

    const actual = new Map();
    for (const page of ['index.html', 'student.html']) {
      if (!exists(page)) continue;
      for (const m of read(page).matchAll(/<script([^>]*)>([\s\S]*?)<\/script>/g)) {
        const attrs = m[1] || '';
        if (/\bsrc\s*=/.test(attrs)) continue;
        const type = (/\btype\s*=\s*"([^"]*)"/.exec(attrs) || [])[1];
        if (type && !/^(text\/javascript|application\/javascript|module)$/.test(type)) continue;
        const hash = createHash('sha256').update(m[2], 'utf8').digest('base64');
        actual.set(hash, page);
      }
    }

    const missing = [...actual.keys()].filter(h => !declared.has(h));
    const stale = [...declared].filter(h => !actual.has(h));
    if (!missing.length && !stale.length) return true;
    const parts = [];
    if (missing.length) parts.push('inline script(s) in ' + [...new Set(missing.map(h => actual.get(h)))].join(', ')
      + ' not allowed by the CSP — add to script-src in vercel.json: '
      + missing.map(h => `'sha256-${h}'`).join(' '));
    if (stale.length) parts.push('stale hash(es) in vercel.json with no matching inline script: '
      + stale.map(h => `'sha256-${h}'`).join(' '));
    return {
      ok: false,
      detail: parts.join(' | ')
        + ' — editing an inline script requires updating its sha256 hash in vercel.json, otherwise the browser silently refuses to run it in production',
    };
  });

  
  /* ---- I440: only main and staging may deploy ----
   * On 27 Dec 2026 Vercel built a deployment for every branch push (~30 in a day) and the
   * Hobby daily cap of 100 stopped the production deploy of the guard fix from being
   * created at all. vercel.json now names the two branches that deploy. Two mistakes this
   * check exists to catch: `{"main": true}` alone is a no-op, because an unlisted branch
   * defaults to true; and dropping `staging` stops the separate staging project, which
   * deploys from branch `staging` in this same repo (docs/STAGING.md).
   * The wildcards alone are not enough: Vercel's rule is that a branch matching any `true`
   * rule deploys, so one named branch set to true re-opens exactly the case this check
   * exists to stop. Every key other than main and staging must be false. */
  r.check('I440', 'vercel.json deploys only main and staging, never a feature branch', () => {
    const de = (JSON.parse(read('vercel.json')).git || {}).deploymentEnabled;
    if (!de || typeof de !== 'object') return { ok: false, detail: 'git.deploymentEnabled is missing from vercel.json' };
    const bad = [];
    if (de['**'] !== false) bad.push('no "**": false rule, so a branch with a slash (feat/…, chore/…) would still deploy');
    if (de['*'] !== false) bad.push('no "*": false rule');
    if (de.main !== true) bad.push('main is not explicitly true');
    if (de.staging !== true) bad.push('staging is not explicitly true — the staging project deploys from that branch');
    const reopens = Object.keys(de).filter(k => k !== 'main' && k !== 'staging' && de[k] !== false);
    if (reopens.length) bad.push('these rules let another branch deploy: ' + reopens.map(k => k + '=' + JSON.stringify(de[k])).join(', '));
    return { ok: bad.length === 0, detail: bad.length ? bad.join(' | ') : 'only main and staging deploy; ' + Object.keys(de).length + ' rules, the rest false' };
  });

  /* ---- I48: one version everywhere (meta, service worker, about, APP_VERSION) ---- */
  r.check('I48', 'app version is unified across meta/SW/about/APP_VERSION', () => {
    const meta = (/meta name="kt-version" content="v1-([0-9.]+)-cloud"/.exec(html) || [])[1];
    const swV = (/const VERSION = 'v1-([0-9.]+)-cloud'/.exec(sw) || [])[1];
    const about = (/النسخة السحابية ([0-9.]+)/.exec(html) || [])[1];
    const appV = (/const APP_VERSION = '([0-9.]+)'/.exec(read('backup-service.js')) || [])[1];
    const all = [meta, swV, about, appV];
    return { ok: !!meta && all.every(v => v === meta), detail: 'meta=' + meta + ' sw=' + swV + ' about=' + about + ' APP_VERSION=' + appV };
  });

  /* ---- I49: attendance grade filter follows servant scope; complete is scoped ---- */
  r.check('I49', 'attendance grade filter is built from scopeGrades and hidden for one class', () => {
    const att = read('attendance.js');
    return truthy(att.includes('renderGradeFilter')
      && att.includes('root.KTRole.scopeGrades(curM)')
      && att.includes('field.hidden = grades.length <= 1 && !showAll')
      && html.includes('id="attendanceGradeField"'),
      'renderGradeFilter/scopeGrades/hide-single-class wiring');
  });
  r.check('I49', 'meetings UI complete chip uses scoped stats for servants', () => {
    const ui = read('meetings-ui.js');
    return truthy(ui.includes('scopedStats')
      && ui.includes('root.KTRole.canSee(m, s)'),
      'scopedStats with canSee filter');
  });

  /* ---- I355: لا توليد رموز ولا حفظ على فتح التطبيق (الفحص السلوكي في L2: I348) */
  r.check('I355', 'qr-attendance.js has no kt:ready listener that could mint or save on app open', () => {
    const src = read('qr-attendance.js');
    const hasReady = /addEventListener\(\s*['"]kt:ready['"]/.test(src) || /on\(\s*['"]kt:ready['"]/.test(src);
    const hasAuto = /autoEnsureTokens/.test(src);
    return { ok: !hasReady && !hasAuto, detail: JSON.stringify({ readyListener: hasReady, autoEnsure: hasAuto }) };
  });

  /* ---- I50: numbered forward-only migrations, recorded before applying ---- */
  r.check('I50', 'supabase/migrations are sequentially numbered with §5 headers', () => {
    const files = readdirSync(path.join(ROOT, 'supabase/migrations'))
      .filter(f => f.endsWith('.sql')).sort();
    if (!files.length) return { ok: false, detail: 'no migrations found' };
    const problems = [];
    files.forEach((f, i) => {
      const expected = String(i + 1).padStart(4, '0') + '_';
      if (!f.startsWith(expected)) problems.push(f + ' should start with ' + expected);
      const head = read('supabase/migrations/' + f).slice(0, 2000);
      for (const field of ['-- Date:', '-- Statement:', '-- Verification:', '-- Revert:']) {
        if (!head.includes(field) && !f.startsWith('0001_')) {
          problems.push(f + ' missing header field ' + field);
        }
      }
    });
    return { ok: !problems.length, detail: problems.join(' | ') || files.length + ' migration(s) sequential' };
  });
  r.check('I50', 'schema drift checker and read-only export exist', () =>
    truthy(exists('tools/gate/check-schema-drift.mjs') && exists('tools/gate/schema-export.sql'),
      'check-schema-drift.mjs + schema-export.sql'));
  r.check('I50', 'drift checker preserves literal case and keys full identity arguments', () => {
    const chk = read('tools/gate/check-schema-drift.mjs');
    const exp = read('tools/gate/schema-export.sql');
    return truthy(
      chk.includes('export function norm') && chk.includes('identityKey')
        && chk.includes('pg_get_function_identity_arguments')
        && !chk.includes('byNameArity')
        && exp.includes('pg_get_function_identity_arguments(p.oid)'),
      'tokenizer norm + identity keys, no name+arity collapse');
  });

  /* ---- I51: backups are encrypted before upload, no plaintext path ---- */
  r.check('I51', 'backup script refuses unencrypted backup and uploads only .age', () => {
    const sh = read('scripts/backup-db.sh');
    return truthy(
      sh.includes('BACKUP_AGE_RECIPIENT:?') &&
      sh.includes('age --recipient') &&
      sh.includes('.tar.gz.age') &&
      !/rclone copy(to)?[^\n]*\.sql(?!\.gz\.age)/.test(sh),
      'age recipient required, upload target is the .age file only');
  });
  r.check('I51', 'backup workflow keeps 30 and opens an issue on failure', () => {
    const wf = exists('docs/workflows/backup.yml') ? read('docs/workflows/backup.yml') : '';
    return truthy(wf.includes('workflow_dispatch:') && wf.includes('if: failure()') &&
      wf.includes('gh issue create') && read('scripts/backup-db.sh').includes('BACKUP_KEEP:-30'),
      'dispatch + failure issue + retention 30');
  });
  r.check('I51', 'backup install is complete: schedule, scripts copied, checksum, auth restore', () => {
    const wf = read('docs/workflows/backup.yml');
    const md = read('docs/BACKUP.md');
    const restore = read('scripts/restore-backup.sh');
    return truthy(
      wf.includes('cron: "17 1 * * *"')
        && wf.includes('scripts/backup-db.sh') && wf.includes('scripts/restore-backup.sh')
        && md.includes('01:17 UTC') && md.includes('auth.users')
        && md.includes('kt_profiles.user_id')
        && restore.includes('.tar.gz.age') && !restore.includes('.sql.gz.age')
        && restore.includes('SIDECAR="$FILE.sha256"')
        && restore.indexOf('sha256 mismatch') < restore.indexOf('age --decrypt'),
      'cron 17 1, install copies scripts, sidecar verified before decrypt, auth.users relink documented');
  });

  r.check('I51', 'sha256 sidecar carries the filename (sha256sum -c works)', () => {
    const sh = read('scripts/backup-db.sh');
    return truthy(
      sh.includes('(cd "$WORK" && sha256sum "$NAME" > "$NAME.sha256")') &&
      !sh.includes("awk '{print $1}' > \"$WORK/$NAME.sha256\""),
      'sidecar is "<hash>  <filename>", not a bare hash');
  });

  r.check('I51', 'restore is hardened for a fresh project + structural check (REQ-003)', () => {
    const sh = read('scripts/restore-backup.sh');
    return truthy(
      sh.includes('supabase_privileged_role') &&
      sh.includes('supabase_functions.http_request') &&
      sh.includes('storage/auth/supabase_functions data blocks and setvals') &&
      sh.includes('EXCLUDED_SCHEMAS') && sh.includes('setval') &&
      sh.includes('GRANT\\s+SET\\s+ON\\s+PARAMETER') &&
      sh.includes('OR\\s+REPLACE\\s+)?TRIGGER') &&
      sh.includes('supabase_functions') &&
      sh.includes('revoke all on public.') &&
      sh.includes('normalize-grants.sql') &&
      sh.indexOf('normalize-grants.sql"') < sh.indexOf('dump/data.sql') &&
      sh.includes('expected from dump') &&
      sh.includes('aclexplode') &&
      sh.includes('wider than production') &&
      sh.includes('EXPECT_MIN_FUNCTION_GRANTS') &&
      sh.includes('REQ-007') &&
      sh.includes('REQ-008') &&
      sh.includes('def identity_args') &&
      sh.includes('args = identity_args(m.group(2))') &&
      sh.includes('args = identity_args(m.group(3))') &&
      sh.includes("function_grants.add((m.group(1), args, 'public'))") &&
      sh.includes('Restore INCOMPLETE'),
      'managed roles tolerated, webhook trigger skipped when absent, storage/auth data dropped, structural check fails incomplete restores');
  });

  /* ---- I52: test-lab isolation (migration 0002) ---- */
  r.check('I52', 'migration 0002 isolates test_admin both ways in SQL', () => {
    const mig = read('supabase/migrations/0002_test_lab_isolation.sql');
    const need = [
      "'test_admin'", 'kt__is_test', "r = 'test_admin'", 'unknown_role',
      "starts_with(key, 'test:')", "'test:' || (op->>'id')",
      'test-srv-reopen-', 'test-srv-change-',
      "not in ('admin', 'servant')", "not in ('admin', 'test_admin')",
      'kt_read_admin',
    ];
    const missing = need.filter(n => !mig.includes(n));
    return { ok: !missing.length && !mig.includes('where true'),
      detail: missing.length ? 'missing: ' + missing.join(' | ') : 'guards present, no unscoped clear' };
  });
  r.check('I52', 'migration 0003 enforces the marker by trigger on data tables (not KV)', () => {
    const mig = exists('supabase/migrations/0003_test_marker_trigger.sql')
      ? read('supabase/migrations/0003_test_marker_trigger.sql') : '';
    const tables = ['kt_servants', 'kt_students', 'kt_meetings', 'kt_attendance', 'kt_auditlog', 'kt_outreach'];
    const missing = tables.filter(t =>
      !mig.includes('CREATE TRIGGER kt_test_marker_guard BEFORE INSERT OR DELETE OR UPDATE ON public.' + t));
    return { ok: !missing.length && mig.includes('kt__test_marker_guard')
        && !mig.includes('ON public.kt_settings') && !mig.includes('ON public.kt_metadata')
        && read('docs/STAGING.md').includes('Read-function audit'),
      detail: missing.length ? 'missing triggers: ' + missing.join(' | ') : '6 data-table triggers, KV excluded, audit table present' };
  });
  r.check('I52', 'client treats test_admin as admin UI with staging banner and write block', () => {
    const roles = read('roles.js'), db = read('db.js'), app = read('app.js');
    return truthy(
      roles.includes("me.role === 'test_admin'") && roles.includes('ktStagingBanner')
        && roles.includes('isStagingHost')
        && db.includes("myRole !== 'test_admin'") && db.includes('isStagingHost')
        && app.includes("KTRole.isTestAdmin"),
      'roles/db/app staging wiring');
  });
  r.check('I52', 'staging client refuses to load at all for non-test_admin (FIX-007)', () => {
    const auth = read('cloud-auth.js');
    return truthy(
      auth.includes("showGate('staging'") && auth.includes('staging_test_admin_only')
        && auth.includes("me.role !== 'test_admin'")
        && auth.indexOf('staging_test_admin_only') < auth.indexOf('origInit(hooks)'),
      'refusal screen before origInit data load');
  });
  r.check('I52', 'staging.txt does not exist on main (FIX-007)', () =>
    truthy(!exists('staging.txt'), 'staging marker lives only on the staging branch'));
  r.check('I52', 'every SQL function reading kt_* tables filters the marker or is a written exception (FIX-007)', () => {
    /* Explicit exceptions: function reads kt_* without kt__is_test, with
     * the reason it cannot cross the marker (docs/STAGING.md audit). */
    const EXCEPTIONS = {
      'kt__role()': 'own profile row only',
      'kt__sid()': 'own profile row only',
      'kt_me()': 'own profile row only',
      'kt_admin_unlink(p_user_id uuid)': 'admin deletes a non-admin profile by id; no data rows',
      'kt_exam_rank(p_token text, p_exam_id text)': 'token gate refuses marked student; own published entry only',
      'kt_exam_start(p_token text, p_exam_id text)': 'token gate refuses marked student; attempt bound to that student',
      'kt_exam_save(p_token text, p_attempt_id uuid, p_answers jsonb)': 'token gate; attempt bound to that student',
      'kt_exam_submit(p_token text, p_attempt_id uuid, p_answers jsonb)': 'token gate; attempt bound to that student',
      'kt_push_remove(p_endpoint text)': 'deletes only own endpoint row',
      'kt_stage_abort(batch uuid)': 'deletes staging chunks by batch uuid; no data rows',
      'kt_stage_commit(batch uuid)': 'replays through kt__apply under committer role; cross-side refused there',
    };
    const { functions } = parseSchema(read('supabase/schema.sql'));
    const problems = [];
    const seenExceptions = new Set();
    for (const [key, def] of Object.entries(functions)) {
      const reads = /\b(from|join)\s+(public\.)?kt_[a-z_]+/i.test(def);
      if (!reads) continue;
      if (def.includes('kt__is_test')) {
        if (EXCEPTIONS[key]) problems.push(key + ' now filters the marker; drop its exception');
        continue;
      }
      if (EXCEPTIONS[key]) { seenExceptions.add(key); continue; }
      problems.push(key + ' reads kt_* without kt__is_test and has no written exception');
    }
    for (const key of Object.keys(EXCEPTIONS)) {
      if (!seenExceptions.has(key)) problems.push(key + ' exception is stale (function gone or no longer reads)');
    }
    return { ok: !problems.length, detail: problems.join(' | ') || 'all readers filtered or excepted' };
  });

  
  /* ---- I53: servant export/photo block, scoped-complete wording, select-my-classes ---- */
  {
    const roles = read('roles.js');
    const app = read('app.js');
    const att = read('attendance.js');
    const qr = read('qr-attendance.js');
    const mui = read('meetings-ui.js');
    const guardIn = f => read(f).includes('guardExport()');
    r.check('I53', 'student-data export buttons are admin-only in the HTML', () =>
      truthy(/id="exportStudentsXlsxBtn"[^>]*admin-only|admin-only[^>]*id="exportStudentsXlsxBtn"/.test(html)
        && /id="exportCsvBtn"[^>]*admin-only|admin-only[^>]*id="exportCsvBtn"/.test(html)
        && /id="qrCardsBtn"[^>]*admin-only|admin-only[^>]*id="qrCardsBtn"/.test(html)
        && html.includes('btn-row admin-only'),
        'exportStudentsXlsxBtn/exportCsvBtn/qrCardsBtn/people-export row must stay admin-only'));
    r.check('I53', 'roles CSS hides every dynamic export surface from servants', () =>
      truthy(['#exportStudentsXlsxBtn', '#exportCsvBtn', '#qrCardsBtn', '#dataHubPeopleGroup',
        '#dataHubPrintGroup', '#rgExport', '#rgPreview', '#brPdf', '#brCsv', '#brPreview',
        '#brPrint', '#rpExport', '#rpPreview', '#qpPhotoDel']
        .every(id => roles.includes('body.role-servant ' + id)),
        'a dynamic export button lost its role-servant hide rule'));
    r.check('I53', 'every export entry point guards at execution, not only by hiding', () =>
      truthy(roles.includes('const canExport = () => isAdmin()')
        && roles.includes('function guardExport()')
        && guardIn('app.js') && guardIn('settings-ui.js') && guardIn('regularity-ui.js')
        && guardIn('birthday-ui.js') && guardIn('meetings-ui.js') && guardIn('qr-attendance.js')
        && guardIn('drive-backup.js')
        && (read('drive-backup.js').match(/guardExport\(\)/g) || []).length >= 2
        && read('drive-backup.js').includes("if (root.KTRole && !root.KTRole.isAdmin()) { card.innerHTML = ''; return; }")
        && (app.match(/guardExport\(\)/g) || []).length >= 2
        && (read('settings-ui.js').match(/guardExport\(\)/g) || []).length >= 2
        && (qr.match(/guardExport\(\)/g) || []).length >= 2,
        'guardExport must sit in Excel/CSV/people/backup/regularity/birthday/meeting-report/cards/drive paths'));
    /* الصورة: أمين الخدمة بس — الإضافة والحذف. الخادم ما يشوفش الصورة أصلًا (السيرفر بيشيلها)،
       فالزر ما ينفعش يتعرض له ويوعد بحاجة kt__protect_student_fields هيرفضها. */
    r.check('I53', 'photo add and delete are not rendered for servants and are guarded if planted', () =>
      truthy(/class="qp-cam admin-only" id="qpPhoto"/.test(qr)
        && /(s\.photo && (root\.KTRole && root\.KTRole\.isAdmin\(\)|canAdmin\(\)))/.test(qr)
        && qr.includes('حذف الصورة لأمين الخدمة بس')
        && qr.includes('تغيير الصورة لأمين الخدمة بس')
        && qr.includes('class="secondary-btn admin-only" id="qpCard"'),
        'qpPhoto + qpPhotoDel render condition, both click guards, and qpCard admin-only'));
    r.check('I53', 'scoped attendance completion says it is not closing the meeting', () =>
      truthy(html.includes('id="attScopeNote"')
        && att.includes('renderScopeNote')
        && att.includes('مش إغلاق الاجتماع كله')
        && att.includes('root.KTRole.isServant()')
        && mui.includes('scopedSuffix') && mui.includes('(نطاقك)'),
        'attScopeNote + renderScopeNote wording + (نطاقك) suffix in meetings UI'));
    r.check('I53', 'select-my-classes is scope-bound and multi-class only', () =>
      truthy(html.includes('id="attSelectMyClasses"') && html.includes('تحديد كل فصولي')
        && att.includes('function selectMyClasses()')
        && att.includes('myScopeStudents(savedMap())')
        && att.includes('root.KTRole.canSee(m, s)')
        && att.includes('myBtn.hidden = grades.length <= 1')
        && att.includes('multiClassServant'),
        'button + selectMyClasses via myScopeStudents/canSee + hidden for <=1 class'));

    /* FIX-011: enumerate every export-capable sink in the client scripts
       index.html loads (vendor bundles excluded) instead of counting
       guardExport mentions. Each sink must be registered below as
       'guarded' (guardExport/canExport shortly before it in the same
       file), 'primitive' (the download/share machinery itself — its
       callers are enumerated as their own sinks), or 'excepted' with a
       written reason (documented in INVARIANTS I53). A new sink that is
       not registered, a guarded sink that lost its guard, or a stale
       registry entry all fail the gate. */
    const SINKS = [
      ['download', /\bdownload\s*\(/g], ['downloadBlob', /\bdownloadBlob\s*\(/g],
      ['triggerDownload', /\btriggerDownload\s*\(/g], ['exportDownload', /\bexportDownload\s*\(/g],
      ['xlsxCreate', /KTXlsxExport\.create\s*\(/g], ['share', /navigator\.share\s*\(/g],
      ['fetch', /\bfetch\s*\(/g], ['windowOpen', /window\.open\s*\(/g],
      ['print', /\.print\s*\(/g], ['showPdfPreview', /\bshowPdfPreview\s*\(/g],
      ['aDownload', /\.download\s*=/g], ['clipboard', /clipboard\.writeText\s*\(/g],
    ];
    const VENDOR = new Set(['supabase.min.js', 'jsqr.js', 'pico.js']);
    /* [file, kind, anchor near the sink, class, count, reason] */
    const REGISTRY = [
      ['data-service.js', 'fetch', 'INITIAL_DATA_URL', 'excepted', 1, 'initial-data read, no export'],
      ['db.js', 'fetch', "'/functions/v1/kt-admin-users'", 'excepted', 1, 'admin accounts call: bearer session, JSON in/out, no export sink'],
      ['qr-attendance.js', 'fetch', "fetch('/api/cards'", 'guarded', 1, 'cards PDF rendered server-side; previewCards is guardExport-gated (I53)'],
      ['xlsx-export.js', 'aDownload', 'a.download=fileName', 'primitive', 1, 'KTXlsxExport.create machinery; caller enumerated'],
      ['backup-service.js', 'triggerDownload', 'function triggerDownload', 'primitive', 1, 'definition'],
      ['backup-service.js', 'triggerDownload', 'triggerDownload(filename()', 'primitive', 1, 'inside exportDownload; callers enumerated'],
      ['backup-service.js', 'exportDownload', 'async function exportDownload', 'primitive', 1, 'definition'],
      ['backup-service.js', 'aDownload', 'a.download = name', 'primitive', 1, 'triggerDownload machinery'],
      ['app.js', 'download', 'function download(filename', 'primitive', 1, 'definition'],
      ['app.js', 'download', 'تقرير-حضور', 'guarded', 1, 'attendance CSV'],
      ['app.js', 'xlsxCreate', 'KTXlsxExport.create', 'guarded', 1, 'students Excel'],
      ['app.js', 'aDownload', 'a.download=filename', 'primitive', 1, 'download machinery'],
      ['plan.js', 'downloadBlob', 'function downloadBlob', 'primitive', 1, 'definition'],
      ['plan.js', 'downloadBlob', 'downloadBlob(r.blob,r.name);toast', 'excepted', 1, 'distribution PDF: servant schedule, no student data (I53)'],
      ['plan.js', 'share', 'navigator.share({files:[new File([r.blob]', 'excepted', 1, 'distribution PDF share (I53)'],
      ['plan.js', 'print', 'previewState.custom.print()', 'excepted', 1, 'preview print: distribution/certificates only reach it unguarded (I53)'],
      ['plan.js', 'print', 'window.print(),50', 'excepted', 1, 'distribution PDF print (I53)'],
      ['plan.js', 'aDownload', 'a.download=name', 'primitive', 1, 'downloadBlob machinery'],
      ['meetings-ui.js', 'downloadBlob', 'downloadBlob(blob, name)', 'primitive', 1, 'preview export save(); every preview entry point is enumerated and guardExport-gated'],
      ['meetings-ui.js', 'downloadBlob', 'downloadBlob(r.blob, r.name)', 'primitive', 2, 'preview fallback custom.export + save() call'],
      ['meetings-ui.js', 'print', 'window.print(), 50', 'primitive', 1, 'printCanvases machinery; preview entry points enumerated'],
      ['meetings-ui.js', 'showPdfPreview', 'async function showPdfPreview', 'primitive', 1, 'definition'],
      ['meetings-ui.js', 'showPdfPreview', 'showPdfPreview(`تقرير', 'guarded', 1, 'meeting report preview'],
      ['regularity-ui.js', 'downloadBlob', 'downloadBlob(r.blob, r.name)', 'guarded', 1, 'regularity PDF'],
      ['regularity-ui.js', 'showPdfPreview', "showPdfPreview('تقرير متابعة الانتظام'", 'guarded', 2, 'regularity preview'],
      ['birthday-ui.js', 'download', 'تقرير-أعياد-الميلاد-', 'guarded', 1, 'birthday CSV'],
      ['birthday-ui.js', 'downloadBlob', 'downloadBlob(r.blob, r.name)', 'guarded', 1, 'birthday PDF'],
      ['birthday-ui.js', 'print', 'root.print()', 'guarded', 1, 'birthday print'],
      ['birthday-ui.js', 'showPdfPreview', "showPdfPreview('تقرير أعياد الميلاد'", 'guarded', 1, 'birthday preview'],
      ['settings-ui.js', 'download', 'خدمة-ثانوي-${name}', 'guarded', 1, 'people JSON'],
      ['settings-ui.js', 'download', 'root.download(name, text', 'guarded', 1, 'queue export: corrupt copy or the old unbound queue'],
      ['settings-ui.js', 'aDownload', 'a.download = name', 'guarded', 1, 'queue export fallback link (same guard as the download above)'],
      ['settings-ui.js', 'triggerDownload', 'نسخة-أمان', 'guarded', 1, 'safety-copy full backup before restore'],
      ['settings-ui.js', 'exportDownload', 'KTBackup.exportDownload()', 'guarded', 1, 'full backup'],
      ['face-crop.js', 'fetch', 'facefinder.bin', 'excepted', 1, 'static asset read, no export'],
      ['qr-attendance.js', 'showPdfPreview', 'ورقة معايرة الكارنيه', 'guarded', 1, 'card calibration sheet'],
      ['qr-attendance.js', 'showPdfPreview', 'showPdfPreview(t,', 'guarded', 1, 'QR cards carry the secret token'],
      ['contest-ui.js', 'showPdfPreview', 'شهادات تقدير', 'excepted', 1, 'contest certificates: name + points (I53)'],
      ['app-lock.js', 'aDownload', 'khedmet-thanawy-recovery-code', 'excepted', 1, "the device owner's own lock recovery code"],
      ['app-lock.js', 'clipboard', 'clipboard.writeText(code)', 'excepted', 1, "the device owner's own lock recovery code"],
      ['drive-backup.js', 'triggerDownload', 'KTBackup.triggerDownload(name, text)', 'guarded', 1, 'full-backup share fallback'],
      ['drive-backup.js', 'share', 'navigator.share({ files: [file]', 'guarded', 1, 'full-backup share'],
      ['drive-backup.js', 'fetch', 'root.fetch(url', 'primitive', 1, 'post() machinery; only caller upload() is canExport-gated'],
      ['synaxarium.js', 'clipboard', 'clipboard.writeText(text)', 'excepted', 1, 'synaxarium text, no student data'],
      ['coptic-ui.js', 'share', 'navigator.share({ text: t })', 'excepted', 1, 'greeting text the servant typed'],
      ['coptic-ui.js', 'windowOpen', 'window.open(u,', 'excepted', 1, 'WhatsApp greeting link the servant typed'],
      ['coptic-ui.js', 'clipboard', 'clipboard.writeText(text)', 'excepted', 1, 'greeting text the servant typed'],
      ['rounds-ui.js', 'aDownload', 'a.download = out.name', 'guarded', 1, 'round report PDF for the leader (guardExport, same as the other reports)'],
      ['rounds-ui.js', 'showPdfPreview', "showPdfPreview('تقرير جولة افتقاد", 'guarded', 1, 'round report preview before export: same guardExport as the direct download it now falls back to (I53, I279)'],
    ];
    r.check('I53', 'every download/share/fetch/print sink is guarded or explicitly excepted (FIX-011)', () => {
      const problems = [];
      const used = new Map();
      /* كل سكربتات التطبيق، سواء اتلّقت مع الفتح أو وقت الحاجة: السطح اللي بيصدّر
         بيانات هو الملف نفسه، مش طريقة تحميله. */
      const sinkFiles = [...new Set([...htmlScripts, ...lazyFiles])].filter(f => !VENDOR.has(f));
      for (const file of sinkFiles) {
        if (!exists(file)) continue;
        const src = read(file);
        for (const [kind, re] of SINKS) {
          for (const m of src.matchAll(re)) {
            const near = src.slice(Math.max(0, m.index - 200), m.index + 300);
            const entry = REGISTRY.find(e => e[0] === file && e[1] === kind && near.includes(e[2]));
            const line = src.slice(0, m.index).split('\n').length;
            if (!entry) { problems.push(file + ':' + line + ' unregistered ' + kind + ' sink — guard it or register an explicit exception'); continue; }
            const key = entry.join('|');
            used.set(key, (used.get(key) || 0) + 1);
            if (entry[3] === 'guarded') {
              const before = src.slice(Math.max(0, m.index - 1600), m.index + 200);
              if (!/guardExport\(\)|canExport\(\)/.test(before))
                problems.push(file + ':' + line + ' ' + kind + ' (' + entry[5] + ') lost its guardExport');
            }
          }
        }
      }
      for (const e of REGISTRY) {
        const n = used.get(e.join('|')) || 0;
        if (n !== e[4]) problems.push('registry ' + e[0] + ' ' + e[1] + ' "' + e[2] + '" matched ' + n + ' sinks, expected ' + e[4] + ' (stale or duplicated)');
      }
      return { ok: !problems.length, detail: problems.join(' | ') || 'all export sinks guarded/primitive/excepted' };
    });
  }

  /* ---- I54: the account endpoint keeps its server-side gate ---- */
  const fnPath = 'supabase/functions/kt-admin-users/index.ts';
  const fnSrc = exists(fnPath) ? read(fnPath) : '';
  r.check('I54', 'the account function delegates its decisions to rules.js', () =>
    truthy(fnSrc.includes('./rules.js') && fnSrc.includes('validateInvite(') && fnSrc.includes('validateDisable('),
      'index.ts no longer imports validateInvite/validateDisable from rules.js'));
  r.check('I54', 'the caller must be an active admin profile, refused with 403', () => {
    const body = (fnSrc.match(/async function caller\([\s\S]*?\n}/) || [''])[0];
    return truthy(/isAdminProfile\(prof\)/.test(body) && /403/.test(body) && /kt_profiles/.test(body),
      'the kt_profiles admin check is gone from caller()');
  });
  r.check('I54', 'the request body never sets the role', () =>
    falsy(/body\.role|body\[\s*["']role["']\s*\]/.test(fnSrc), 'index.ts reads a role from the request body'));
  r.check('I54', 'create hard-codes role servant', () =>
    truthy(/role:\s*"servant"/.test(fnSrc), 'create() no longer hard-codes role servant'));

  r.check('I54', 'test servants are refused by the kt__is_test predicate, not the prefix alone', () =>
    truthy(/isTestServant\(servantId,\s*servant\.data\)/.test(fnSrc), 'index.ts no longer checks the servant row with isTestServant'));
  r.check('I54', 'no raw database text is returned to the browser', () =>
    falsy(/json\(\{\s*error:\s*[^}\n]*\.message/.test(fnSrc), 'a json error string concatenates a .message from the database or Auth'));

  /* ---- I54: the invite link has a screen to land on ---- */
  const inviteSrc = exists('invite.js') ? read('invite.js') : '';
  r.check('I54', 'invite.js handles the invite/recovery hash and is precached', () =>
    truthy(inviteSrc.includes("type === 'invite'") && inviteSrc.includes('updateUser') && SHELL.includes('invite.js') && html.includes('src="invite.js"'),
      'invite.js missing, not precached, or no longer reads type=invite'));
  r.check('I54', 'the function sends invites to the app origin', () =>
    truthy(/INVITE_REDIRECT\s*=\s*"https:\/\/khedmet-thanawy-cloud\.vercel\.app\/"/.test(fnSrc), 'INVITE_REDIRECT is missing or points elsewhere'));

  /* ---- I57: one malformed row never stops the app ---- */
  const dsSrc = exists('data-service.js') ? read('data-service.js') : '';
  r.check('I57', 'computeDiff skips a row without an id instead of refusing to start', () =>
    truthy(dsSrc.includes('diff.skipped++') && !dsSrc.includes("throw new Error('سجل بلا معرّف"),
      'data-service.js throws again on a row without an id'));
  r.check('I57', 'the account audit row carries its id inside data', () =>
    truthy(/data:\s*\{\s*id,\s*kind:\s*"account"/.test(fnSrc), 'the audit writer no longer puts id inside data'));

  /* ---- I58: no privileged screen without a privileged token ---- */
  const caSrc = exists('cloud-auth.js') ? read('cloud-auth.js') : '';
  r.check('I58', 'the cached identity is bound to the live session uid', () =>
    truthy(caSrc.includes('cachedFor(') && !/me = readMe\(\)/.test(caSrc) && !/readMe\(\)\) offlineMode = true/.test(caSrc),
      'cloud-auth.js can still adopt a cached me without a matching session'));
  r.check('I58', 'an unknown role fails closed instead of becoming admin', () =>
    falsy(/me === 'legacy' \? \{ role: 'admin'/.test(caSrc), "legacy still maps to the admin role"));
  r.check('I58', 'the invite screen strips the hash, drops the cache and signs out first', () => {
    const i = inviteSrc.indexOf('replaceState');
    const j = inviteSrc.indexOf('setSession(');
    const parts = [
      truthy(i >= 0 && j > i, 'the hash is not cleared before the session is set'),
      truthy(inviteSrc.includes("removeItem('kt-me-cache-v1')"), 'the invite screen no longer drops the me-cache'),
      truthy(inviteSrc.includes("signOut({ scope: 'local' })"), 'the invite screen no longer signs the previous session out'),
      truthy(inviteSrc.includes('showExpired'), 'an expired invite no longer gets its own screen'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });

  /* ---- I64: the boot watchdog never covers an honest screen, and waits for real idle ---- */
  const htmlSrc = exists('index.html') ? read('index.html') : '';
  r.check('I64', 'the boot panel never paints over the gate or the invite screen', () =>
    truthy(/__ktRendered \|\| window\.__ktGateOpen \|\| window\.__ktInvite/.test(htmlSrc),
      'the early panel guard no longer knows about the login gate or the invite screen'));
  r.check('I64', 'the boot panel waits for 8 seconds of no activity, not 8 seconds of loading', () => {
    const parts = [
      truthy(/addEventListener\(ev, arm/.test(htmlSrc), 'no activity listener re-arms the watchdog: a user typing gets the panel over his login screen'),
      truthy(/setTimeout\(check, 8000\)/.test(htmlSrc), 'the idle delay is gone'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });
  r.check('I64', 'the later boot watchdog applies the same rule', () =>
    truthy((htmlSrc.match(/!done&&!window\.__ktRendered&&!window\.__ktGateOpen&&!window\.__ktInvite/g) || []).length >= 2,
      'a boot watchdog can still paint over the gate or the invite screen'));
  r.check('I64', 'the login gate marks itself as a rendered screen', () =>
    truthy(/__ktGateOpen = true;[\s\S]{0,120}?__ktRendered = true/.test(caSrc),
      'showGate no longer marks the page rendered'));

  /* ---- I65: cards go to a print shop as a file, never through a print dialog ---- */
  const muSrc = exists('meetings-ui.js') ? read('meetings-ui.js') : '';
  r.check('I65', 'no print button on a card preview', () => {
    const cardPreviews = (qr.match(/noPrint: true/g) || []).length;
    const parts = [
      truthy(cardPreviews >= 2, 'a card preview no longer hides the print button (cards and the calibration sheet)'),
      truthy(/opts\.noPrint/.test(muSrc), 'the preview no longer honours the noPrint option'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });

  /* ---- I67: deleting an account and minting an admin are both bounded ---- */
  const rulesSrc = exists('supabase/functions/kt-admin-users/rules.js') ? read('supabase/functions/kt-admin-users/rules.js') : '';
  const fnSrc67 = exists('supabase/functions/kt-admin-users/index.ts') ? read('supabase/functions/kt-admin-users/index.ts') : '';
  r.check('I67', 'an account can be deleted, and the last admin cannot', () => {
    const i = fnSrc67.indexOf('async function remove(');
    const block = i < 0 ? '' : fnSrc67.slice(i, i + 2600);
    const parts = [
      truthy(/case "remove"/.test(fnSrc67), 'there is no delete action'),
      truthy(/canRemoveAccount\(/.test(block), 'delete does not consult the last-admin / self rule'),
      truthy(/activeAdminCount\(\)/.test(block), 'delete does not count the admins before removing one'),
      truthy(/validateRemove\(body, uid\)/.test(block), 'delete does not refuse deleting yourself'),
      truthy(!/inviteUserByEmail/.test(block), 'delete sends an email — it must not'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });
  r.check('I67', 'the last-admin and self rules live in the pure rules module', () => {
    const parts = [
      truthy(/export function canRemoveAccount/.test(rulesSrc), 'canRemoveAccount is gone'),
      truthy(/Number\(adminCount\) <= 1/.test(rulesSrc), 'the last-admin rule is gone'),
      truthy(/مش هتقدر تحذف حسابك انت/.test(rulesSrc), 'the self-delete rule is gone'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });
  r.check('I67', 'an admin can only be minted by an explicit action, with a ceiling', () => {
    const i = fnSrc67.indexOf('async function createAdmin(');
    const block = i < 0 ? '' : fnSrc67.slice(i, i + 2600);
    const parts = [
      truthy(/case "create-admin"/.test(fnSrc67), 'there is no create-admin action'),
      truthy(/canCreateAdmin\(await activeAdminCount\(\), MAX_ADMINS\)/.test(block), 'the admin ceiling is not enforced before creating one'),
      truthy(/role: "admin"/.test(block), 'the new profile is not written as an admin'),
      truthy(!/body\.role/.test(block), 'the role is read from the request body'),
      truthy(/inviteUserByEmail/.test(block), 'the admin password no longer comes through the invite link'),
      truthy(/export const MAX_ADMINS = \d+/.test(rulesSrc), 'MAX_ADMINS is gone'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });
  r.check('I67', 'the UI confirms both, and names the role being granted', () => {
    const t = exists('team-ui.js') ? read('team-ui.js') : '';
    const parts = [
      truthy(/data-del/.test(t), 'no delete control on the accounts card'),
      truthy(/احذف نهائيًا/.test(t) && /danger: true/.test(t), 'delete has no explicit "cannot be undone" confirmation'),
      truthy(/newAdminBtn/.test(t), 'no "add an admin" control'),
      truthy(/هيتعمله حساب أمين خدمة/.test(t), 'the admin confirmation does not name the role being granted'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });

  /* ---- I68: the accounts area is a capability, and only one profile has it ---- */
  r.check('I68', 'every account action needs the capability, not just the admin role', () => {
    const i = fnSrc67.indexOf('async function caller(');
    const block = i < 0 ? '' : fnSrc67.slice(i, i + 1800);
    const parts = [
      truthy(/can_manage_accounts/.test(block), 'caller() no longer reads the capability'),
      truthy(/canManageAccounts\(prof\)/.test(block), 'caller() no longer refuses an admin without the capability'),
      truthy(/إدارة الحسابات مش متاحة لحسابك/.test(block), 'the refusal message is gone'),
      truthy(/export function canManageAccounts/.test(rulesSrc), 'canManageAccounts is gone from the rules module'),
      truthy(/prof\.can_manage_accounts === true/.test(rulesSrc), 'the capability is no longer an exact true'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });
  r.check('I68', 'the capability can never be granted from a request body', () =>
    truthy(!/body\.can_manage_accounts|body\.canManageAccounts/.test(fnSrc67), 'an action reads the capability from the request body'));
  r.check('I68', 'the column defaults to false and kt_me returns it', () => {
    const parts = [
      truthy(/can_manage_accounts boolean default false not null/.test(exists('supabase/schema.sql') ? read('supabase/schema.sql') : ''), 'schema.sql lost the column default'),
      truthy(/canManageAccounts/.test(exists('supabase/schema.sql') ? read('supabase/schema.sql') : ''), 'kt_me no longer returns the capability'),
      truthy(exists('supabase/migrations/0007_accounts_capability.sql'), 'migration 0007 is missing'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });
  r.check('I68', 'the accounts card is never built without the capability', () =>
    truthy(/me\.canManageAccounts !== true\) \{/.test(exists('team-ui.js') ? read('team-ui.js') : '') && /removeChild\(box\)/.test(exists('team-ui.js') ? read('team-ui.js') : ''), 'the accounts card no longer checks the capability before it is created, or leaves an empty shell behind'));

  /* ---- I66: a card run can never silently drop a student ---- */
  const apiSrc = exists('api/cards.js') ? read('api/cards.js') : '';
  r.check('I66', 'the cards function never truncates the list silently', () => {
    const parts = [
      truthy(!/ids\s*=\s*ids[^;]*\.slice\(/.test(apiSrc), 'api/cards.js slices the id list: the file would hold fewer cards than the preview promised'),
      truthy(/ids\.length > MAX_CARDS/.test(apiSrc), 'the function no longer refuses above the cap with a message'),
      truthy(/اختارت ' \+ ids\.length/.test(apiSrc), 'the refusal no longer names how many were selected'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });
  r.check('I66', 'the client refuses above the same cap, before it previews', () => {
    const serverMax = /const MAX_CARDS = (\d+);/.exec(apiSrc);
    const clientMax = /const MAX_CARDS = (\d+);/.exec(qr);
    const parts = [
      truthy(!!clientMax, 'the client has no cap: it would preview a run the function refuses'),
      truthy(!!serverMax && !!clientMax && serverMax[1] === clientMax[1], 'the client and the function disagree about the cap'),
      truthy(/list\.length > MAX_CARDS/.test(qr), 'the client no longer refuses above the cap'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });
  r.check('I66', 'a server failure falls back to the local render, and says so', () => {
    const parts = [
      truthy(/local: true/.test(qr), 'no local fallback: a server failure leaves the admin with nothing'),
      truthy(/اتعمل على الجهاز/.test(muSrc), 'the export toast does not say the file was rendered locally'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });

  /* ---- I63: a session change can never leave the previous user on screen ---- */
  const mainSrc = exists('main.js') ? read('main.js') : '';
  const mig0005 = exists('supabase/migrations/0005_disable_closes_every_surface.sql') ? read('supabase/migrations/0005_disable_closes_every_surface.sql') : '';
  const mig0006 = exists('supabase/migrations/0006_admin_rate_counter.sql') ? read('supabase/migrations/0006_admin_rate_counter.sql') : '';
  const schemaSql = exists('supabase/schema.sql') ? read('supabase/schema.sql') : '';
  r.check('I63', 'sign-out reloads the page instead of drawing a login gate over the live app', () => {
    const i = caSrc.indexOf("ev === 'SIGNED_OUT'");
    const block = i < 0 ? '' : caSrc.slice(i, i + 900);
    const parts = [
      truthy(i >= 0, 'the SIGNED_OUT handler is gone'),
      truthy(/hardReload\(\)|location\.reload\(\)|location\.replace\(/.test(block), 'sign-out no longer forces a fresh load: the old role and data stay in memory under the login gate'),
      falsy(/showGate\('login'\)/.test(block), "sign-out still draws a login gate over the live app (showGate('login'))"),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });
  r.check('I63', 'a different uid on the same page forces a fresh load', () =>
    truthy(/readSessionUid\(\)/.test(caSrc) && /uid !== was/.test(caSrc) && /hardReload\(\)/.test(caSrc),
      'no uid-change guard: a second sign-in reuses the first account\'s role and data'));
  r.check('I63', 'the invite screen stops the app from booting underneath it', () =>
    truthy(/if \(!window\.__ktInvite\) bootApp\(\)/.test(mainSrc),
      'main.js boots the app unconditionally: an old admin session boots under the set-password screen'));
  r.check('I63', 'disable bans the account and revokes its sessions', () =>
    (() => {
      const f = exists('supabase/functions/kt-admin-users/index.ts') ? read('supabase/functions/kt-admin-users/index.ts') : '';
      const i = f.indexOf('async function disable(');
      const block = i < 0 ? '' : f.slice(i, i + 2200);
      const parts = [
        truthy(/ban_duration:\s*"876000h"/.test(block), 'disable no longer bans the account: its sessions keep working'),
        truthy(/sessionRevoked/.test(block), 'disable no longer reports whether the sessions were revoked'),
      ];
      return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
    })());
  r.check('I63', 'a disabled account loses every read surface at the database', () => {
    const parts = [
      truthy(/create policy kt_notif_read_own on public\.kt_notifications[\s\S]{0,220}?kt__role\(\) is not null/.test(mig0005),
        'kt_notif_read_own lost the active condition (a disabled user can read their notifications again)'),
      truthy(/create policy kt_profiles_read on public\.kt_profiles[\s\S]{0,260}?kt__role\(\) is not null/.test(mig0005),
        'the self branch of kt_profiles_read lost the active condition (a disabled user can read their profile again)'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });
  r.check('I63', 'the rate counter is atomic, service-role only and RLS-locked in the mirror', () => {
    const parts = [
      truthy(/kt_admin_rate_take/.test(mig0006), 'the atomic counter function is gone from 0006'),
      truthy(/revoke all on function public\.kt_admin_rate_take/.test(mig0006), 'the counter RPC is no longer revoked from public/anon/authenticated'),
      truthy(/alter table public\.kt_admin_rate enable row level security/.test(schemaSql), 'schema.sql lost RLS on kt_admin_rate (a restore would come back unprotected)'),
      truthy(/revoke all on public\.kt_admin_rate from public, anon, authenticated/.test(schemaSql), 'schema.sql lost the kt_admin_rate revokes'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });

  /* ---- I62: the admin sees the server's own Arabic message on a refusal ---- */
  const dbSrcR62 = exists('db.js') ? read('db.js') : '';
  r.check('I62', 'a refusal from the accounts function shows the server message, not the SDK string', () => {
    const parts = [
      truthy(/functions\/v1\/kt-admin-users/.test(dbSrcR62), 'adminFn no longer calls the function with fetch: functions.invoke swallows the Arabic refusal'),
      truthy(/data && data\.error/.test(dbSrcR62), 'adminFn no longer surfaces the server error field'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });

  /* ---- I61: an admin can resend an unused invite, safely ---- */
  const fnSrcNow = exists('supabase/functions/kt-admin-users/index.ts') ? read('supabase/functions/kt-admin-users/index.ts') : '';
  const dbSrcR = exists('db.js') ? read('db.js') : '';
  r.check('I61', 'resend exists and is reachable from the accounts card', () => {
    const parts = [
      truthy(/case "resend"/.test(fnSrcNow), 'the resend action is gone from the function'),
      truthy(fnSrcNow.includes('email_confirmed_at'), 'resend no longer checks whether the account was ever confirmed'),
      truthy(fnSrcNow.includes('getUserById'), 'resend no longer reads the address from the account'),
      truthy(dbSrcR.includes('adminResendInvite'), 'db.js has no adminResendInvite'),
      truthy((exists('team-ui.js') ? read('team-ui.js') : '').includes('data-resend'), 'the accounts card has no resend control'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });

  /* ---- I340: the scan never waits for the network ---- */
  r.check('I340', 'a scan queues the mark and returns — it never waits for the network, not even the short offline budget', () => {
    /* كل مسحة كانت بتستنى إرسال الدفعة: ٥ ثواني لكل طالب على جهاز مقطوع = دقيقة ونص لفصل
       من عشرين. العلامة بتتكتب في الطابور، والمحاولة بتجري ورا. */
    const q = exists('qr-attendance.js') ? read('qr-attendance.js') : '';
    const i = q.indexOf('async function doScan');
    const j = q.indexOf('async function serverResolve');
    const body = (i >= 0 && j > i) ? q.slice(i, j) : '';
    const parts = [
      truthy(body.length > 0, 'doScan is gone or serverResolve moved above it'),
      truthy(!/await trySave\(\)/.test(body), 'the scan still waits for the save (await trySave)'),
      truthy(/Promise\.resolve\(trySave\(\)\)\.catch/.test(body), 'the scan never starts the save in the background'),
      truthy(/await data\.queueNow\(\)/.test(body), 'the scan does not wait for the device write before it says it is saved'),
      truthy(/return \{ kind: 'checking', student: s, from \};/.test(body), 'the scan does not return before the send'),
      truthy(/settleScan\(saveP, \{/.test(body), 'nothing paints the verdict when the send settles'),
      truthy(/kind: 'refused'/.test(q.slice(j, j + 3000)), 'a refusal no longer reaches the scan screen'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });

  /* ---- I336: the Settings screen has no «التواصل» section ---- */
  r.check('I336', 'the Settings screen carries no «التواصل» section — not the heading, not an empty panel under it', () => {
    const html = exists('index.html') ? read('index.html') : '';
    const head = !/id="grpComms"/.test(html);
    const panel = !/id="outreachSettingsCard"/.test(html);
    const text = !/روابط واتساب بتفتح على جهاز الخادم/.test(html);
    const refs = ['app.js', 'settings-ui.js', 'ui.js', 'team-ui.js']
      .filter(f => exists(f) && read(f).includes('outreachSettingsCard'));
    const parts = [
      truthy(head, 'the «التواصل» group heading is still in index.html'),
      truthy(panel, 'the empty «التواصل» panel is still in index.html'),
      truthy(text, 'the server-links sentence is still in index.html'),
      truthy(refs.length === 0, 'something still looks up outreachSettingsCard: ' + refs.join(', ')),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });

  /* ---- I60: a servant can get back in without an engineer ---- */
  const dbSrc = exists('db.js') ? read('db.js') : '';
  r.check('I60', 'the login gate offers the reset flow', () => {
    const parts = [
      truthy(caSrc.includes("mode === 'forgot'"), 'the gate has no forgot-password mode'),
      truthy(caSrc.includes('cgForgot'), 'no forgot-password control on the login gate'),
      truthy(caSrc.includes('KTDB.resetPassword'), 'the gate never calls the reset flow'),
      truthy(dbSrc.includes('resetPasswordForEmail'), 'db.js does not call resetPasswordForEmail'),
      truthy(/resetPasswordForEmail\([\s\S]{0,240}?redirectTo/.test(dbSrc), 'the reset link has no redirectTo'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });
  r.check('I60', 'the reset answer is the same whether or not the address has an account', () =>
    truthy(caSrc.includes('لو الإيميل ده مسجّل عندنا'), 'the anti-enumeration answer is gone from the reset screen'));
  r.check('I60', 'a recovery link uses the same expired/invite screen', () =>
    truthy(/type === 'invite' \|\| type === 'recovery'/.test(inviteSrc), 'invite.js no longer treats type=recovery as an invite'));

  /* ---- I59: the invite screen is never covered by the boot-error panel ---- */
  r.check('I59', 'the invite screen marks the page rendered, so no error panel covers it', () => {
    const parts = [
      truthy(inviteSrc.includes('__ktRendered = true'), 'invite.js no longer marks the page rendered: the 8s boot check can paint «النت قطع» over the invite card'),
      truthy(inviteSrc.includes('__ktRecoverHide'), 'invite.js no longer hides an already-painted boot panel'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });

  /* ---- I56: every Edge Function is pinned in supabase/config.toml ---- */
  const fnDirs = exists('supabase/functions') ? readdirSync(path.join(ROOT, 'supabase/functions'), { withFileTypes: true }).filter(d => d.isDirectory()).map(d => d.name) : [];
  const cfg = exists('supabase/config.toml') ? read('supabase/config.toml') : '';
  r.check('I56', 'supabase/config.toml pins verify_jwt = true for every function', () => {
    const bad = fnDirs.filter(slug => {
      const m = new RegExp('\\[functions\\.' + slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\]([\\s\\S]*?)(\\n\\[|$)').exec(cfg);
      return !m || !/verify_jwt\s*=\s*true/.test(m[1]);
    });
    return eq(bad.length, 0, 'not pinned or not verify_jwt = true: ' + bad.join(', '));
  });
  r.check('I56', 'every function directory has an index.ts', () => {
    const missing = fnDirs.filter(slug => !exists('supabase/functions/' + slug + '/index.ts'));
    return eq(missing.length, 0, 'missing index.ts: ' + missing.join(', '));
  });

  r.check('I54', 'no admin-set-password path exists in the function or the client', () => {
    const clientHit = ['db.js', 'team-ui.js', 'settings-ui.js'].filter(f => exists(f) && /adminCreateAccount|action:\s*['"]create['"]/.test(read(f)));
    const parts = [
      eq((fnSrc.match(/case\s*"create"/g) || []).length, 0, 'the create action is back in index.ts'),
      eq((fnSrc.match(/admin\.createUser\(/g) || []).length, 0, 'index.ts calls auth.admin.createUser again'),
      eq(clientHit.length, 0, 'client still references the password path: ' + clientHit.join(', ')),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
  });

  /* ---- I55: no service_role key material reaches the browser ---- */
  const clientFiles = [...new Set([...SHELL, 'index.html', 'cloud-config.js'])]
    .filter(f => /\.(js|html|json|webmanifest)$/.test(f) && exists(f));
  const jwtRole = tok => {
    try {
      const p = tok.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      return String(JSON.parse(Buffer.from(p, 'base64').toString('utf8')).role || '');
    } catch { return ''; }
  };
  const leaks = [];
  for (const f of clientFiles) {
    const src = read(f);
    if (/service_role/.test(src)) leaks.push(f + ': literal service_role');
    for (const m of src.matchAll(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g)) {
      if (jwtRole(m[0]) === 'service_role') leaks.push(f + ': service_role JWT');
    }
  }
  r.check('I55', 'no shipped client file carries a service_role key', () => eq(leaks.length, 0, leaks.join(' | ')));
  r.check('I55', 'the function takes the service key from its own environment', () =>
    truthy(/Deno\.env\.get\("SUPABASE_SERVICE_ROLE_KEY"\)/.test(fnSrc), 'SUPABASE_SERVICE_ROLE_KEY is no longer read from Deno.env'));


  /* ---- I69: the session listener is on every boot branch, and the lock compares the account ---- */
  {
    const authSrc = exists('cloud-auth.js') ? read('cloud-auth.js') : '';
    const lockSrc = exists('app-lock.js') ? read('app-lock.js') : '';
    r.check('I69', 'the session watcher is installed outside the sync branch', () => {
      const parts = [
        truthy(/function installAuthWatch\(/.test(authSrc), 'the watcher is not its own function'),
        truthy(/installAuthWatch\(\);\s*\/\* المراقب قبل الفرعين/.test(authSrc), 'the watcher is not installed before the offline/online split'),
        truthy(/if \(offlineMode\) \{[\s\S]{0,900}?else startSync\(\)/.test(authSrc), 'the offline/online split moved — re-check where the watcher sits'),
      ];
      return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
    });
    r.check('I69', 'the page uid is written on every branch, not only when me() answers', () => {
      const i = authSrc.indexOf('const bootUid = sess && sess.user');
      const parts = [
        truthy(i > 0, 'no boot-time uid write'),
        truthy(authSrc.slice(i, i + 900).includes('saveSessionUid(bootUid)'), 'the boot uid is never saved'),
        truthy(/if \(prevUid && prevUid !== bootUid\)/.test(authSrc), 'the boot does not refuse a mismatched account'),
      ];
      return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
    });
    r.check('I69', 'INITIAL_SESSION is compared, not ignored', () =>
      truthy(/ev === 'INITIAL_SESSION'/.test(authSrc), 'INITIAL_SESSION is not handled'));
    r.check('I69', 'the app lock refuses to clear itself for another account', () => {
      const i = lockSrc.indexOf('await root.KTDB.signIn(');
      const block = i < 0 ? '' : lockSrc.slice(i, i + 1400);
      const cmp = block.indexOf('uid !== want'), rem = block.indexOf('remove()');
      const parts = [
        truthy(/root\.KTCloudAuth\.sessionUid/.test(block), 'the lock does not compare the account uid'),
        truthy(cmp > 0, 'there is no uid comparison after sign-in'),
        truthy(rem > cmp, 'the lock is cleared before the account is compared'),
      ];
      return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
    });
  }

  /* ---- I70: the downloaded cards file matches the preview — order, count, mirroring ---- */
  {
    const cardsSrc = exists('api/cards.js') ? read('api/cards.js') : '';
    const qrSrc = exists('qr-attendance.js') ? read('qr-attendance.js') : '';
    const meetSrc = exists('meetings-ui.js') ? read('meetings-ui.js') : '';
    r.check('I70', 'the server keeps the selection order', () => {
      const parts = [
        truthy(/ids\.map\(id =>/.test(cardsSrc), 'the server does not build the sheet in request order'),
        truthy(/const byId = new Map/.test(cardsSrc), 'there is no id-indexed lookup'),
      ];
      return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
    });
    r.check('I70', 'the server never drops a student silently', () => {
      const parts = [
        falsy(/filter\(s => s\.name &&/.test(cardsSrc), 'students are still dropped by a quiet filter'),
        truthy(/من غير اسم/.test(cardsSrc), 'a nameless student is not refused by name'),
      ];
      return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
    });
    /* الكارنيه ضهره نص ثابت ومتوسط: كل الضهور متطابقة، فخيار الازدواج ما يقدرش يغيّر
       الورق. اتشال من الشاشة ومن الطلب — وأي حد يرجّعه لازم يرجع معاه محتوى خاص لكل
       كارنيه على الضهر الأول. */
    r.check('I70', 'there is no mirror option left to mislead anyone', () => {
      const parts = [
        falsy(/qcMirror/.test(qrSrc), 'the mirror checkbox is back in the cards dialog'),
        falsy(/mirror\s*:/.test(qrSrc), 'the client sends a mirror flag again'),
        falsy(/body\.mirror/.test(cardsSrc), 'the server reads a mirror flag again'),
        falsy(/mirror:\s*true\s*\}/.test(cardsSrc), 'the server hardcodes a mirror flag again'),
      ];
      return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
    });
    r.check('I70', 'a refusal is not shown behind the open preview', () => {
      const i = meetSrc.indexOf('r.serverFetch().then(');
      const block = i < 0 ? '' : meetSrc.slice(i, i + 500);
      const parts = [
        truthy(/catch\(e => \{/.test(block), 'the refusal path has no block of its own'),
        truthy(/dlg\.close\(\)/.test(block), 'the preview is not closed before the refusal toast'),
        truthy(block.indexOf('dlg.close()') < block.indexOf('toast('), 'the toast fires before the preview closes'),
      ];
      return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
    });
  }



  /* ---- I71: the accounts capability is enforced in the database, and the copy tells the truth ---- */
  {
    const schemaSrc = exists('supabase/schema.sql') ? read('supabase/schema.sql') : '';
    const mig8 = exists('supabase/migrations/0008_accounts_capability_in_rpc.sql') ? read('supabase/migrations/0008_accounts_capability_in_rpc.sql') : '';
    const teamSrc = exists('team-ui.js') ? read('team-ui.js') : '';
    const fnSrc = exists('supabase/functions/kt-admin-users/index.ts') ? read('supabase/functions/kt-admin-users/index.ts') : '';
    const fuSrc = exists('followup.js') ? read('followup.js') : '';
    const CAP = 'إدارة الحسابات مش متاحة لحسابك.';
    const fnBlock = (src, name) => { const i = src.indexOf('-- ' + name + '('); return i < 0 ? '' : src.slice(i, i + 1200); };
    r.check('I71', 'both account RPCs check the capability, not just the role', () => {
      const parts = [
        truthy(fnBlock(schemaSrc, 'kt_admin_link').includes(CAP), 'kt_admin_link does not check the capability'),
        truthy(fnBlock(schemaSrc, 'kt_admin_unlink').includes(CAP), 'kt_admin_unlink does not check the capability'),
        truthy(mig8.includes(CAP), 'the migration does not carry the same check'),
        truthy(/can_manage_accounts/.test(fnBlock(schemaSrc, 'kt_admin_link')), 'the link check does not read can_manage_accounts'),
      ];
      return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
    });
    r.check('I71', 'the create-admin dialog promises no account access', () => {
      const i = teamSrc.indexOf("title: 'إضافة أمين خدمة'");
      const block = i < 0 ? '' : teamSrc.slice(i, i + 700);
      const ok = !(/يدير كل حاجة/.test(block)) && /إدارة الحسابات تفضل عليك/.test(block);
      return { ok, detail: ok ? '' : 'the dialog still describes account management as something the new admin gets' };
    });
    r.check('I71', 'the delete rollback keeps the capability flag', () =>
      truthy(/select\("user_id,email,role,servant_id,active,display_name,can_manage_accounts"\)/.test(fnSrc),
        'the rollback re-inserts the profile without can_manage_accounts'));
    r.check('I71', 'the follow-up dialog defaults to the signed-in account', () => {
      const i = fuSrc.indexOf('const defBy =');
      const block = i < 0 ? '' : fuSrc.slice(Math.max(0, i - 400), i + 300);
      const ok = /if \(!v\) v = meSid;/.test(block) && !/outreachServantId/.test(fuSrc);
      return { ok, detail: ok ? '' : 'the follow-up dialog still defaults from the removed outreachServantId setting' };
    });
  }



  /* ---- I72: every record entry point refuses without a servant row ---- */
  {
    const bdSrc = exists('birthday-ui.js') ? read('birthday-ui.js') : '';
    const body = (name) => { const i = bdSrc.indexOf('function ' + name + '('); if (i < 0) return ''; const j = bdSrc.indexOf('\n  }', i); return bdSrc.slice(i, j < 0 ? i + 1600 : j); };
    r.check('I72', 'manualRecord, confirmOpened and the send session all refuse without a servant row', () => {
      const parts = [
        truthy(/needServant\(\)/.test(body('manualRecord')), 'manualRecord does not refuse'),
        truthy(/needServant\(\)/.test(body('confirmOpened')), 'confirmOpened does not refuse'),
        truthy(/needServant\(\)/.test(body('startSend')), 'the send session does not refuse'),
      ];
      return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
    });
    r.check('I72', 'the attribution comes from the signed-in account, not from a setting', () =>
      truthy(/B\(\)\.servantInfoOf\(me, S\(\)\.servants/.test(bdSrc), 'servantInfo does not read the signed-in role'));
    r.check('I72', 'the who-recorded chip and the duplicate dialog read the record', () => {
      const parts = [
        truthy(/B\(\)\.recordedBy\(/.test(bdSrc), 'the screen does not read the recorder from the record'),
        falsy(/settings[^\n]*outreachServantId/.test(bdSrc), 'a removed setting is still read for attribution'),
      ];
      return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
    });
  }



  /* ---- I73: a removed setting leaves no shell behind ---- */
  {
    const html = exists('index.html') ? read('index.html') : '';
    const bd = exists('birthday-ui.js') ? read('birthday-ui.js') : '';
    r.check('I73', 'the removed «الخادم المسؤول» setting has no leftover markup or handler', () => {
      const parts = [
        falsy(/outreachServantSave/.test(html), 'the save button is still in the page'),
        falsy(/outreachServantSave|saveServant/.test(bd), 'a handler still points at the removed setting'),
      ];
      return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
    });
  }



  /* ---- I74: a view that is opened for the first time must initialise ---- */
  {
    const ouSrc = exists('outreach-ui.js') ? read('outreach-ui.js') : '';
    const appSrc = exists('app.js') ? read('app.js') : '';
    r.check('I74', 'the outreach refresh initialises instead of returning silently', () => {
      const i = ouSrc.indexOf('function refresh()');
      const block = i < 0 ? '' : ouSrc.slice(i, i + 400);
      const parts = [
        truthy(/if \(!inited\) \{ render\(\); return; \}/.test(block), 'refresh still returns without initialising on first open'),
        truthy(/outreach:\(\)=>\{if\(window\.KTOutreachUI\)/.test(appSrc), 'the router no longer routes the outreach view through KTOutreachUI'),
      ];
      return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
    });
    r.check('I74', 'a screen counts as rendered only when its render did not throw', () =>
      truthy(/const ok=fn\?safeRender\(/.test(appSrc) && /if\(ok&&view===activeView\)/.test(appSrc),
        '__ktRendered can still be set by static markup on a dead screen'));
  }



  /* ---- I79: one role, one name — and one honest notification state ---- */
  {
    const roleSrc = exists('roles.js') ? read('roles.js') : '';
    const teamSrc = exists('team-ui.js') ? read('team-ui.js') : '';
    const authSrc = exists('cloud-auth.js') ? read('cloud-auth.js') : '';
    r.check('I79', 'the owner reads «مدير النظام» and an invited admin reads «أمين خدمة»', () => {
      const parts = [
        truthy(/me\.role === 'admin' \? \(me\.canManageAccounts \? 'مدير النظام' : 'أمين خدمة'\)/.test(roleSrc),
          'the role label does not follow the accounts capability'),
        truthy(/مدير النظام/.test(teamSrc) && /أمين خدمة/.test(teamSrc), 'the accounts list uses one name for both'),
      ];
      return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
    });
    r.check('I79', 'the accounts area never claims an invited admin can manage accounts', () =>
      truthy(!/أمين الخدمة يقدر يضيف ويحذف حسابات/.test(teamSrc), 'the create-admin dialog still promises account control'));
    r.check('I79', 'no enable-notifications button beside a running background state', () => {
      const i = roleSrc.indexOf('function wirePush(');
      const block = i < 0 ? '' : roleSrc.slice(i, i + 1200);
      const parts = [
        falsy(/enableDeviceNotif/.test(roleSrc), 'the old device-permission button is still in the card'),
        truthy(/st === 'on' \? /.test(block), 'the running state does not own its own action'),
        truthy(/perm === 'default'/.test(block), 'the enable action is not tied to a missing permission'),
      ];
      return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
    });
    r.check('I79', 'the home blessing names the signed-in servant, and never guesses the title', () => {
      const i = roleSrc.indexOf('function renderBlessing(');
      const block = i < 0 ? '' : roleSrc.slice(i, i + 700);
      const parts = [
        truthy(/me\.name/.test(block), 'the blessing does not read the servant name from the session'),
        falsy(/settings|localStorage|email/.test(block), 'the blessing reads a setting or an email instead of the servant record'),
        truthy(/shortServantName\(who\)/.test(block), 'the line does not go through the name rule'),
        falsy(/أستاذ|تاسوني/.test(block), 'the line carries an honorific'),
      ];
      return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') };
    });
    r.check('I79', 'sign-out sits at the bottom of the settings page', () =>
      truthy(/settingsSignOut/.test(authSrc) && /view\.appendChild\(bottom\)/.test(authSrc),
        'sign-out is not appended to the end of the settings view'));
  }



  /* ---- FIX-031: the conflict report is not a read path ----
     تقرير التعارض بيرجّع بيانات من السيرفر. قبل 0014 كان بيتبني قبل فحص الصلاحية، فحساب مش
     مربوط أو خادم بره نطاقه أو أمين اختبار كان يقرا صفًا كاملًا بعملية أساسها قديم. الفحوص دي
     بتقفل الشكل نفسه: الفحص قبل أي صف، والحقول اللي اترجعت هي اللي العملية كتبتها بس. */
  const latestApplyMigration = () => {
    let files = [];
    try { files = readdirSync(path.join(ROOT, 'supabase/migrations')).filter(f => f.endsWith('.sql')).sort(); } catch (_) { }
    let last = null;
    for (const f of files) {
      let txt = '';
      try { txt = read('supabase/migrations/' + f); } catch (_) { continue; }
      if (/create or replace function public\.kt_apply\(ops jsonb\)/i.test(txt)) last = { file: f, txt };
    }
    return last;
  };
  r.check('I172', 'a conflict report is built only after the permission check, and carries only the fields the op wrote', () => {
    const m = latestApplyMigration();
    if (!m) return { ok: false, detail: 'no migration defines kt_apply(ops jsonb)' };
    const t = m.txt;
    const problems = [];
    /* تعريف الحارس ممكن يكون في migration أقدم من اللي بتعرّف kt_apply دلوقتي */
    let guardDef = '';
    {
      let files = [];
      try { files = readdirSync(path.join(ROOT, 'supabase/migrations')).filter(f => f.endsWith('.sql')).sort(); } catch (_) { }
      for (const f of files) {
        const txt = read('supabase/migrations/' + f);
        const m = /create or replace function public\.kt__conflict_guard\([\s\S]*?\$fn\$;|create or replace function public\.kt__conflict_guard\([\s\S]*?\$function\$;/i.exec(txt);
        if (m) guardDef = m[0];
      }
    }
    if (!guardDef) problems.push('no kt__conflict_guard definition');
    else {
      if (!/kt__role\(\)/.test(guardDef)) problems.push('the guard does not check the role');
      if (!/kt__servant_check\(op, public\.kt__sid\(\)\)/.test(guardDef)) problems.push('the guard does not run the servant scope check');
    }
    if (/'server',\s*cur_data/.test(t)) problems.push('the entry still carries the whole server row');
    if (!/'partial',\s*true/.test(t)) problems.push('the entry is not marked partial');
    if (!/jsonb_object_keys\(touched\)/.test(t)) problems.push('the server side is not limited to the touched keys');
    const marks = [];
    let at = t.indexOf('conflicts := conflicts ||');
    while (at >= 0) { marks.push(at); at = t.indexOf('conflicts := conflicts ||', at + 1); }
    if (!marks.length) problems.push('no conflict entry is built at all');
    marks.forEach((i, n) => {
      const back = t.slice(Math.max(0, i - 900), i);
      if (!back.includes('kt__conflict_guard(')) problems.push('conflict entry ' + (n + 1) + ' is built before any permission check');
    });
    return { ok: !problems.length, detail: problems.join(' | ') || m.file + ': ' + marks.length + ' entry site(s) guarded' };
  });
  r.check('I173', 'attendance is compared by (meetingId, studentId), the key kt__apply merges on', () => {
    const m = latestApplyMigration();
    if (!m) return { ok: false, detail: 'no migration defines kt_apply(ops jsonb)' };
    const t = m.txt;
    const i = t.indexOf("tbl = 'kt_attendance'");
    const block = i < 0 ? '' : t.slice(i, i + 700);
    const parts = [
      truthy(!!block, 'no attendance branch'),
      truthy(/data->>''meetingId''\s*=\s*\$\d/.test(block) || /data->>'meetingId'\s*=\s*\$/.test(block), 'the lookup does not match meetingId'),
      truthy(/data->>''studentId''\s*=\s*\$\d/.test(block) || /data->>'studentId'\s*=\s*\$/.test(block), 'the lookup does not match studentId'),
      truthy(/or\s*\(data->>/.test(block), 'the pair is not an alternative to the id'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') || 'pair match present' };
  });
  r.check('I174', 'a stale base that would drop server keys, or a delete on a stale base, is a conflict — never a silent apply', () => {
    const m = latestApplyMigration();
    if (!m) return { ok: false, detail: 'no migration defines kt_apply(ops jsonb)' };
    const t = m.txt;
    const parts = [
      truthy(/missing_keys\s*:=\s*exists/.test(t), 'no missing-key comparison'),
      truthy(/not\s*\(touched\s*\?\s*k2\)/.test(t), 'the missing-key check does not compare the op keys with the row keys'),
      truthy(/if differs or missing_keys then/.test(t), 'a missing key does not turn into a conflict'),
      truthy(/'edited-after-delete'/.test(t), 'a delete on a stale base is not reported'),
      truthy(/o',\s*''\)\s*=\s*'del'/.test(t), 'no delete branch before the put path'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') || 'key loss and stale delete are conflicts' };
  });
  r.check('I175', 'the conflict card diffs only the fields the server sent', () => {
    const ds = read('data-service.js');
    const i = ds.indexOf('function conflictDiff(');
    const k = ds.indexOf('function conflictFieldKeys(');
    /* الحقول بتتحسب في مكان واحد (conflictFieldKeys) وبيستخدموه الاتنين: كارت التعارض
       وسطر السبب. الفحص بيدوّر على القاعدة نفسها، مش على مكانها. */
    const block = (i < 0 ? '' : ds.slice(i, i + 900)) + (k < 0 ? '' : ds.slice(k, k + 700));
    const parts = [
      truthy(!!block, 'conflictDiff/conflictFieldKeys not found'),
      truthy(/partial\s*\?\s*Object\.keys\(b\)/.test(block), 'a partial server copy is diffed against every key of my copy'),
      truthy(i >= 0 && /conflictFieldKeys\(/.test(ds.slice(i, i + 900)), 'conflictDiff does not use the shared key walker'),
      truthy(/partial:\s*!!\(entry && entry\.partial\)/.test(ds), 'the row does not keep the partial flag'),
      truthy(/why:\s*\(entry && entry\.why\)/.test(ds), 'the row does not keep the reason'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') || 'partial diff' };
  });


  /* ---- 2.11.75: النسخ من السحب، والصف المستني قرار، وكارت بيقول الحقيقة ---- */
  r.check('I473', 'the pull seeds row revisions, and a conflict report never teaches one', () => {
    const db = read('db.js'), ds = read('data-service.js');
    const parts = [
      truthy(/d\.revs/.test(db) && /noteRevs\(list\)/.test(db), 'the pull does not seed the revision map'),
      truthy(/kt-row-revs-v1/.test(ds) && /function noteRevs/.test(ds), 'the revision map is gone'),
      truthy(!/noteRevs\(list\.map/.test(ds), 'a conflict report still teaches a revision it never read'),
      truthy(/rev:\s*\(entry && entry\.rev != null\)/.test(ds), 'the conflict row does not keep the server revision'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') || 'revisions come from the pull only' };
  });
  r.check('I474', 'the conflict card states the case and never names an editor the server did not send', () => {
    const ds = read('data-service.js'), st = read('settings-ui.js');
    const parts = [
      truthy(ds.includes('نسختك أقدم من نسخة السيرفر.'), 'the plain conflict sentence is gone'),
      truthy(ds.includes('نسخة السيرفر فيها حقول مش في نسختك.'), 'the missing-keys sentence is gone'),
      truthy(ds.includes('ومفيش حاجة باينة اتغيرت.'), 'the no-visible-difference sentence is gone'),
      truthy(!ds.includes('حد تاني عدّل نفس الحقل'), 'the phantom-editor sentence is back in the data layer'),
      truthy(st.includes('اتغيّر على السيرفر · '), 'the card does not date the server change'),
      truthy(!/عدّله ' \+ esc\(c\.who \|\| 'حد تاني'\)/.test(st), 'the card still invents an editor'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') || 'three cases, no phantom editor' };
  });
  r.check('I475', '«شوف السبب» lands on «تعديلات محتاجة قرارك» instead of leaving the user to find it', () => {
    const ss = read('save-state.js'), st = read('settings-ui.js');
    const parts = [
      truthy(/root\.KTSettings && root\.KTSettings\.focusRejected/.test(ss), 'the bar does not ask the settings screen to land on the card'),
      truthy(/function focusRejected/.test(st) && /scrollIntoView/.test(st), 'no landing helper'),
      truthy(/focusRejected,/.test(st), 'the helper is not exported'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') || 'one click, one destination' };
  });

  /* ---- FIX-032: the conflict report answers "what may this role read", not "what did the op write" ----
     اتنين migrations ورا بعض سرّبوا بيانات بعد ما نزلوا. السبب واحد: السؤال كان «العملية بتكتب إيه»
     بدل «الدور ده يقرا إيه». الفحوص دي بتقفل السؤال التاني. */
  const latestFnMigration = fn => {
    let files = [];
    try { files = readdirSync(path.join(ROOT, 'supabase/migrations')).filter(f => f.endsWith('.sql')).sort(); } catch (_) { }
    let last = null;
    const re = new RegExp('create or replace function public\\.' + fn + '\\s*\\(', 'i');
    for (const f of files) {
      let txt = '';
      try { txt = read('supabase/migrations/' + f); } catch (_) { continue; }
      const m = re.exec(txt);
      if (m) {
        /* جسم الدالة بس: تعليقات الملف و تعريفات الدوال التانية مش جزء منها */
        const from = m.index;
        const end = txt.indexOf('$fn$;', from) >= 0 ? txt.indexOf('$fn$;', from) + 5
          : (txt.indexOf('$function$;', from) >= 0 ? txt.indexOf('$function$;', from) + 11 : txt.length);
        last = { file: f, txt: txt.slice(from, end) };
      }
    }
    return last;
  };
  r.check('I177', 'a conflict report returns only fields the role may read, and one definition owns the hidden list', () => {
    const apply = latestFnMigration('kt_apply');
    const pullDirect = latestFnMigration('kt_pull');
    const pullBase = latestFnMigration('kt__pull_base');
    /* kt_pull بقى غلاف بيرجّع نفس الرد + revs، والجسم الحقيقي في kt__pull_base. الفحص بيمشي
       ورا التفويض عشان يفضل بيسأل نفس السؤال: قايمة الحجب واحدة ولا فيه نسخة تانية؟ */
    const delegated = !!(pullDirect && /kt__pull_base\(\)/.test(pullDirect.txt));
    const pull = (delegated && pullBase) ? pullBase : pullDirect;
    const hidden = latestFnMigration('kt__hidden_fields');
    const problems = [];
    if (!hidden) problems.push('no kt__hidden_fields definition');
    if (!apply) problems.push('no kt_apply(ops jsonb)');
    if (!pull) problems.push('no kt_pull()');
    if (apply && !/kt__hidden_fields\(tbl,/.test(apply.txt)) problems.push('kt_apply does not ask the hidden list');
    if (pull && !/kt__hidden_fields\('kt_students'/.test(pull.txt)) problems.push('kt_pull does not use the same hidden list');
    if (pull && /strip_student text\[\] := array\[/.test(pull.txt)) problems.push('kt_pull still carries its own literal strip list');
    if (delegated && !/jsonb_build_object\('revs'/.test(pullDirect.txt)) problems.push('the kt_pull wrapper returns no revs');
    if (apply && /'examToken'\s*,/.test(apply.txt)) problems.push('kt_apply carries its own literal field list');
    if (apply && !/where not \(k3 = any\(hidden\)\)/.test(apply.txt)) problems.push('the server payload is not intersected with the readable set');
    return { ok: !problems.length, detail: problems.join(' | ') || 'one hidden list, used by both' };
  });
  r.check('I178', 'a hidden field cannot force a conflict, be probed, or be reported', () => {
    const apply = latestFnMigration('kt_apply');
    if (!apply) return { ok: false, detail: 'no kt_apply(ops jsonb)' };
    const t = apply.txt;
    const parts = [
      truthy(/if k = any\(hidden\) then continue; end if;/.test(t), 'the comparison still walks hidden fields'),
      truthy(/where not \(k2 = any\(hidden\)\) and not \(touched \? k2\)/.test(t), 'the missing-key test still counts hidden fields'),
      truthy(/'readable', n_read/.test(t), 'the entry does not say how many fields the caller could read'),
      truthy(/count\(\*\) into n_read from jsonb_object_keys\(touched\) k4 where not \(k4 = any\(hidden\)\)/.test(t), 'the readable count is not the readable intersection'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') || 'hidden fields are inert' };
  });
  r.check('I179', 'the older-mark path runs the guard, and the guard is not callable by a client', () => {
    const apply = latestFnMigration('kt_apply');
    if (!apply) return { ok: false, detail: 'no kt_apply(ops jsonb)' };
    const t = apply.txt;
    const i = t.indexOf("'older-mark'");
    const back = i < 0 ? '' : t.slice(Math.max(0, i - 700), i);
    const parts = [
      truthy(i >= 0, 'no older-mark path'),
      truthy(back.includes('kt__conflict_guard('), 'the older-mark path reports the stored mark with no permission check'),
      truthy(/marked_at from public\.kt_attendance where id = coalesce\(cur_data->>'id', op->>'id'\)/.test(t), 'the stored mark is looked up by the op id, not the matched row'),
    ];
    const grants = [];
    let f = [];
    try { f = readdirSync(path.join(ROOT, 'supabase/migrations')).filter(x => x.endsWith('.sql')).sort(); } catch (_) { }
    for (const file of f) {
      const txt = read('supabase/migrations/' + file);
      const rev = /revoke execute on function public\.kt__conflict_guard\(jsonb, text, jsonb\) from authenticated;/i.test(txt);
      if (rev) grants.push({ file, rev: true });
    }
    parts.push(truthy(grants.length > 0, 'no migration revokes the guard from authenticated'));
    parts.push(falsy(/grant execute on function public\.kt__conflict_guard\(jsonb, text, jsonb\) to authenticated;/i.test(t), 'this migration grants the guard to clients'));
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') || 'older-mark guarded, guard not granted' };
  });


  /* ---- 0016: a scanned card is proved to the server, and its key never reaches the device ---- */
  r.check('I181', 'a scanned card is proved by its token hash before any write, and a wrong card is refused', () => {
    const apply = latestFnMigration('kt_apply');
    const hash = latestFnMigration('kt__token_hash');
    const problems = [];
    if (!hash) problems.push('no kt__token_hash definition');
    else if (!/sha256\(convert_to\(p_token, 'UTF8'\)\)/.test(hash.txt)) problems.push('the hash is not sha256 over the token bytes');
    if (!apply) problems.push('no kt_apply(ops jsonb)');
    else {
      const t = apply.txt;
      if (!/op->>'th'/.test(t)) problems.push('kt_apply never reads a scan hash');
      if (!/kt__token_hash\(s\.data->>'examToken'\) = op->>'th'/.test(t)) problems.push('the hash is not resolved against the stored token');
      if (!/الكارنيه ده مش معروف/.test(t)) problems.push('an unknown card is not refused');
      if (!/الكارنيه مش بتاع المخدوم اللي في السجل/.test(t)) problems.push('a card belonging to another student is not refused');
      if (!/op := jsonb_set\(op, '\{d,studentId\}', to_jsonb\(scan_sid\)\)/.test(t)) problems.push('the student is not taken from the resolution');
      if (!/بصمة الكارنيه بتتقبل في الحضور بس/.test(t)) problems.push('a scan hash is accepted on a non-attendance op');
    }
    return { ok: !problems.length, detail: problems.join(' | ') || 'scan hash verified before the write' };
  });
  r.check('I182', 'the card key never leaves the server: no echo, and the hash helper is not a client API', () => {
    const apply = latestFnMigration('kt_apply');
    const problems = [];
    if (apply) {
      if (/jsonb_build_object\([^)]*'th'/.test(apply.txt)) problems.push('the report echoes the scan hash');
      if (/'token'\s*,/.test(apply.txt)) problems.push('the report carries a token field');
    } else problems.push('no kt_apply(ops jsonb)');
    let files = [];
    try { files = readdirSync(path.join(ROOT, 'supabase/migrations')).filter(f => f.endsWith('.sql')).sort(); } catch (_) { }
    let granted = false, revoked = false;
    for (const f of files) {
      const txt = read('supabase/migrations/' + f);
      if (/grant execute on function public\.kt__token_hash\(text\) to authenticated;/i.test(txt)) granted = true;
      if (/revoke execute on function public\.kt__token_hash\(text\) from public;/i.test(txt)) revoked = true;
    }
    if (!revoked) problems.push('the hash helper is not revoked from public');
    if (granted) problems.push('the hash helper is granted to clients');
    return { ok: !problems.length, detail: problems.join(' | ') || 'no echo, not a client API' };
  });


  /* ---- FIX-033/FIX-034: what the screen says, and the lists nobody pinned ---- */
  r.check('I184', 'the scan screen tells «saved on the device» apart from «sent»', () => {
    const q = read('qr-attendance.js');
    const parts = [
      truthy(/kind: 'queued'/.test(q), 'the scan never reports a device-only save'),
      truthy(/case 'queued': title = 'اتسجل على الجهاز'/.test(q), 'the device-only case has no wording of its own'),
      truthy(/هيوصل السيرفر أول ما النت يرجع/.test(q), 'the device-only case does not say the server has not got it yet'),
      truthy(/case 'ok': title = 'تم تسجيل الحضور'/.test(q), 'the sent case lost its wording'),
      truthy(/res\.kind === 'ok' \|\| res\.kind === 'queued'/.test(q), 'the device-only scan is not counted as a mark'),
    ];
    return { ok: parts.every(x => x.ok), detail: parts.filter(x => !x.ok).map(x => x.detail).join(' | ') || 'two states, two sentences' };
  });
  r.check('I185', 'the hidden lists are pinned in both directions', () => {
    /* FIX-034: deleting a field from a hidden list passed the gate because nothing pinned the list.
       A change to what a role may read has to be deliberate, so the list is written out here. */
    const hidden = latestFnMigration('kt__hidden_fields');
    if (!hidden) return { ok: false, detail: 'no kt__hidden_fields definition' };
    const grab = tbl => {
      const m = new RegExp("p_tbl = '" + tbl + "' then array\\[([\\s\\S]*?)\\]").exec(hidden.txt);
      return m ? (m[1].match(/'([^']+)'/g) || []).map(x => x.replace(/'/g, '')) : null;
    };
    const want = {
      kt_students: ['examToken', 'photo', 'address', 'notes', 'additionalPhones', 'legacyPhone', 'legacyPhoneOwner', 'birthDateLegacy'],
      kt_servants: ['phone', 'notes', 'photo'],
    };
    const problems = [];
    Object.keys(want).forEach(tbl => {
      const got = grab(tbl);
      if (!got) return problems.push(tbl + ': no hidden list');
      const missing = want[tbl].filter(x => !got.includes(x));
      const extra = got.filter(x => !want[tbl].includes(x));
      if (missing.length) problems.push(tbl + ' no longer hides: ' + missing.join(','));
      if (extra.length) problems.push(tbl + ' hides more than recorded: ' + extra.join(','));
    });
    return { ok: !problems.length, detail: problems.join(' | ') || 'both lists as recorded' };
  });


  r.check('I187', 'the internal helpers are revoked from anon and authenticated, not only from public', () => {
    /* 0016 قال «service_role بس» وفضل متاح للعميل: revoke ... from public ما بيشيلش المنح
       الصريحة اللي Supabase بيعملها لـanon وauthenticated. الفحص بيقيس المطلوب، مش شكل السطر. */
    let files = [];
    try { files = readdirSync(path.join(ROOT, 'supabase/migrations')).filter(f => f.endsWith('.sql')).sort(); } catch (_) { }
    const all = files.map(f => read('supabase/migrations/' + f)).join('\n');
    const fns = [
      ['kt__token_hash\\(text\\)', 'kt__token_hash'],
      ['kt__hidden_fields\\(text, text\\)', 'kt__hidden_fields'],
      ['kt__conflict_guard\\(jsonb, text, jsonb\\)', 'kt__conflict_guard'],
    ];
    const problems = [];
    fns.forEach(([sig, name]) => {
      ['anon', 'authenticated'].forEach(role => {
        const re = new RegExp('revoke execute on function public\\.' + sig + ' from ' + role + ';', 'i');
        if (!re.test(all)) problems.push(name + ' is not revoked from ' + role);
      });
    });
    return { ok: !problems.length, detail: problems.join(' | ') || 'all three revoked from anon and authenticated' };
  });


  r.check('I243', 'a round push opens the round, a meeting push still opens the meeting, and a cold start opens the target it was sent for', () => {
    /* الإشعار بيتبعت من kt-push بالهدف اللي جوه الصف (meeting_id أو round_id)، والـ service
       worker بيحوّله لرسالة للصفحة. لو أي حلقة في السلسلة سابت الهدف، التنبيه بيوصل وما بيعملش حاجة. */
    const src = { push: read('supabase/functions/kt-push/index.ts'), sw: read('service-worker.js'), notif: read('notifications.js'), links: read('links.js') };
    const judge = s => {
      const bad = [];
      if (!/roundId:\s*rec\.round_id/.test(s.push)) bad.push('kt-push: the payload carries no roundId');
      if (!/meetingId:\s*rec\.meeting_id/.test(s.push)) bad.push('kt-push: the payload carries no meetingId');
      if (!/roundId:\s*d\.roundId/.test(s.sw)) bad.push('service-worker: the push handler drops roundId');
      if (!/meetingId:\s*d\.meetingId/.test(s.sw)) bad.push('service-worker: the push handler drops meetingId');
      const click = (/self\.addEventListener\('notificationclick'[\s\S]*?\n\}\);/.exec(s.sw) || [''])[0];
      if (!click) bad.push('service-worker: no notificationclick handler');
      if (!/'kt-open-round'[\s\S]{0,60}roundId/.test(click)) bad.push('service-worker: the click never posts kt-open-round');
      if (!/'kt-open-meeting'[\s\S]{0,60}meetingId/.test(click)) bad.push('service-worker: the click never posts kt-open-meeting');
      if (!/\?open=round/.test(click)) bad.push('service-worker: a cold start opens the app without the round');
      if (!/\?open=meeting/.test(click)) bad.push('service-worker: a cold start opens the app without the meeting');
      if (!/'kt-open-round'[\s\S]{0,140}openRound\(/.test(s.notif)) bad.push('notifications: kt-open-round is not wired to openRound');
      if (!/'kt-open-meeting'[\s\S]{0,140}openMeeting\(/.test(s.notif)) bad.push('notifications: kt-open-meeting is not wired to openMeeting');
      if (!/\.get\('open'\)/.test(s.links)) bad.push('links: a cold start never reads ?open=');
      if (!/\.get\('round'\)/.test(s.links)) bad.push('links: the legacy ?round= is no longer read');
      return bad;
    };
    const real = judge(src);
    const cut = (text, old, rep) => (text.indexOf(old) < 0 ? null : text.replace(old, rep));
    const muts = {
      'kt-push drops roundId': (() => { const v = cut(src.push, 'roundId: rec.round_id || null, ', ''); return v && judge({ ...src, push: v }); })(),
      'kt-push drops meetingId': (() => { const v = cut(src.push, 'meetingId: rec.meeting_id || null, ', ''); return v && judge({ ...src, push: v }); })(),
      'the push handler drops roundId': (() => { const v = cut(src.sw, ', roundId: d.roundId || null', ''); return v && judge({ ...src, sw: v }); })(),
      'the click ignores the round': (() => { const v = cut(src.sw, "type: 'kt-open-round', roundId: rid", "type: 'kt-open-x', roundId: rid"); return v && judge({ ...src, sw: v }); })(),
      'the click ignores the meeting': (() => { const v = cut(src.sw, "type: 'kt-open-meeting', meetingId: mid", "type: 'kt-open-y', meetingId: mid"); return v && judge({ ...src, sw: v }); })(),
      'a cold start forgets the round': (() => { const v = cut(src.sw, "rid ? './?open=round&id=' + encodeURIComponent(rid)", "rid ? './'"); return v && judge({ ...src, sw: v }); })(),
      'a cold start forgets the meeting': (() => { const v = cut(src.sw, ": mid ? './?open=meeting&id=' + encodeURIComponent(mid)", ": mid ? './'"); return v && judge({ ...src, sw: v }); })(),
      'the page ignores kt-open-round': (() => { const v = cut(src.notif, "ev.data.type === 'kt-open-round'", "ev.data.type === 'kt-open-x'"); return v && judge({ ...src, notif: v }); })(),
      'the page ignores ?round=': (() => { const v = src.links.split("p.get('round')").join("p.get('rnd')"); return v !== src.links && judge({ ...src, links: v }); })(),
      'the page ignores ?open=': (() => { const v = cut(src.links, "p.get('open')", "p.get('opn')"); return v && judge({ ...src, links: v }); })(),
    };
    const silent = Object.entries(muts).filter(([, v]) => v === null).map(([k]) => k + ' — the mutation no longer matches the code');
    const blind = Object.entries(muts).filter(([, v]) => v && v.length === 0).map(([k]) => k);
    return { ok: real.length === 0 && !silent.length && !blind.length, detail: JSON.stringify({ real, silent, blind, caught: Object.keys(muts).length - blind.length - silent.length }) };
  });

  /* 2.11.7: الافتراضي في writeFull «ما تمسحش»، والمستدعي اللي عايز يمسح بيقولها صريح.
     الاستعادة/إعادة الضبط بس هي اللي بتعدّي clearFirst: true. */
  r.check('I260', 'writeFull defaults to not clearing, and the only caller that clears is the explicit replace path', () => {
    const ds = read('data-service.js');
    const sig = (ds.match(/async function writeFull\(([^)]*)\)/) || [])[1] || '';
    /* النداءات الفعلية بس: التوقيع نفسه فيه «=» مش «:» */
    const calls = [...ds.matchAll(/writeFull\(s, d,\s*\{[^}]*\}/g)].map(m => m[0]).filter(c => /clearFirst\s*:/.test(c));
    const trues = calls.filter(c => /clearFirst:\s*true/.test(c));
    const okDefault = /clearFirst\s*=\s*false/.test(sig);
    const okCallers = calls.length >= 4;
    return { ok: okDefault && okCallers && trues.length === 1, detail: 'sig=' + sig + ' trues=' + trues.length + ' callers=' + calls.length };
  });

  /* 2.11.7: رسالة فشل تسجيل الرموز بتقول السبب الحقيقي، مش تعليمات «باتش SQL 2.0.0» من نسخة قديمة. */
  r.check('I261', 'the token-registration failure toast names the real cause and never sends the admin to an old SQL patch', () => {
    const qr = read('qr-attendance.js');
    const m = qr.match(/async function registerTokens\(list\)[\s\S]*?\n  \}/);
    const body = m ? m[0] : '';
    /* النصوص اللي بتظهر للمستخدم بس: toast('...') جوه الدالة، من غير التعليقات */
    const shown = [...body.matchAll(/toast\('([^']*)'\)/g)].map(x => x[1]).join(' | ');
    const stale = /باتش\s*SQL/.test(shown) || /2\.0\.0/.test(shown);
    const namesCause = /الاتصال|الجلسة/.test(shown);
    return { ok: !!shown && !stale && namesCause, detail: 'shown=' + shown.slice(0, 90) + ' stale=' + stale + ' namesCause=' + namesCause };
  });

  r.check('I245', 'every round-report control the delegation branches on is reachable by the delegation selector', () => {
    /* زر «تقرير PDF» كان بيترسم بـ id بس، والـ delegation بيدوّر على [data-rd-*]، فـ closest()
       رجّع null والضغطة مامشتش — من غير خطأ ولا رسالة. القاعدة: أي فرع t.id === 'X' لازم
       العنصر اللي بالـ id ده يحمل كمان data-rd-* موجود في سيلكتور الـ delegation. */
    const src = read('rounds-ui.js');
    const selM = /\.closest\('([^']+)'\)/.exec(src);
    if (!selM) return { ok: false, detail: 'no delegation selector found in rounds-ui.js' };
    const selector = selM[1];
    const tokens = [...selector.matchAll(/\[(data-rd-[a-z-]+)\]/g)].map(m => m[1]);
    const ids = [...src.matchAll(/t\.id === '([A-Za-z0-9_-]+)'/g)].map(m => m[1]);
    const bad = [];
    ids.forEach(id => {
      const tagM = new RegExp('<[a-z]+[^>]*id="' + id + '"[^>]*>').exec(src);
      if (!tagM) { bad.push('id ' + id + ': no rendered element carries it'); return; }
      if (!tokens.some(t => tagM[0].includes(t)) && !selector.includes('#'+id)) bad.push('id ' + id + ': the rendered tag has none of [' + tokens.join(',') + ']');
    });
    return { ok: bad.length === 0, detail: bad.length ? bad.join(' | ') : 'ids ' + ids.join(',') + ' all reachable' };
  });
  /* I425: العزل بين بيانات الاختبار والبيانات الحقيقية قاعدته جملة واحدة في سياسة القراءة
     لكل جدول. لو الجملة دي وقعت من جدول واحد، النسخة الاحتياطية اللي بتتعمل على جهاز
     الأدمن بتحمل صفوف الاختبار، والاستعادة بترجّعها لخدمة حقيقية - من غير أي خطأ.
     الفحص ده بيمسك كل جدول لوحده، مش وجود النص في ملف الميجريشن بس. */
  r.check('I425', 'every data table the app backs up excludes marked rows from the admin read policy', () => {
    const sql = read('supabase/schema.sql');
    const tables = ['kt_attendance', 'kt_auditlog', 'kt_meetings', 'kt_outreach', 'kt_round_items', 'kt_rounds', 'kt_servants', 'kt_students'];
    const keyed = ['kt_settings', 'kt_metadata'];
    const bad = [];
    for (const t of tables) {
      const re = new RegExp('create policy "kt_read_admin" on public\\.' + t + '[^;]*;', 's');
      const m = re.exec(sql);
      if (!m) { bad.push(t + ': no admin read policy'); continue; }
      if (!/NOT kt__is_test\s*\(\s*id\s*,\s*data\s*\)/.test(m[0])) bad.push(t + ': the admin read policy does not exclude marked rows');
    }
    for (const t of keyed) {
      const re = new RegExp('create policy "kt_read_admin" on public\\.' + t + '[^;]*;', 's');
      const m = re.exec(sql);
      if (!m) { bad.push(t + ': no admin read policy'); continue; }
      if (!/NOT starts_with\s*\(\s*key\s*,\s*'test:'\s*\)/.test(m[0])) bad.push(t + ': the admin read policy does not exclude test: keys');
    }
    return { ok: bad.length === 0, detail: bad.length ? bad.join(' | ') : tables.length + ' tables and ' + keyed.length + ' keyed stores all exclude test rows' };
  });

  /* I422: الملخص بيتكتب في ملف كمان، مش في الستريم بس — السجل اللي بيتقطع بيضيّع الأرقام. */
  r.check('I422', 'the gate writes its summary to a file: every layer count, every skip with its reason, and a verdict line', () => {
    const src = read('tools/gate/gate.mjs');
    const bad = [];
    if (!/KTGATE_SUMMARY/.test(src)) bad.push('no KTGATE_SUMMARY override');
    if (!/writeFileSync\(/.test(src)) bad.push('nothing is written to a file');
    if (!/verdict:/.test(src)) bad.push('no verdict line');
    if (!/SKIP/.test(src)) bad.push('skips are not recorded with a reason');
    return { ok: bad.length === 0, detail: bad.length ? bad.join(' | ') : 'summary file, skip reasons and verdict all present' };
  });

  /* I424: process.exit بعد طباعة كبيرة بيضيّع آخر الستريم على pipe، وexitCode لوحده بيسيب
     العملية عايشة. الصح: اكتب الحكم، استنى الكتابة تتصرف، وبعدين اخرج بالكود. */
  r.check('I424', 'the gate writes its verdict, waits for stdout to drain, and only then exits with its code', () => {
    const src = read('tools/gate/gate.mjs');
    const bad = [];
    if (!/process\.stdout\.write\([^;]*=>\s*process\.exit\(/.test(src)) bad.push('the exit is not inside the stdout write callback');
    if (!/GATE GREEN/.test(src)) bad.push('no verdict line');
    const outside = src.split('process.stdout.write(').slice(1).join('');
    if (/process\.exit\(/.test(outside.replace(/=>\s*process\.exit\(/g, ''))) bad.push('a process.exit() call sits outside the write callback');
    return { ok: bad.length === 0, detail: bad.length ? bad.join(' | ') : 'verdict written, drained, then exit with the code' };
  });

  /* I426: 0031/0032/0033 غيّرت جسمين فقط. المرآة في schema.sql كانت لسه على الجسم
     القديم، والفرق ده ما كانش بيوقفه حاجة غير بوابة الانحراف اللي بتشتغل في CI بس.
     الفحص ده بيمسك الجسمين نفسهم: حذف بيسيب شاهد قبر، وput على صف عليه شاهد قبر بيترفض،
     والاستعادة محصورة على admin/test_admin. */
  r.check('I426', 'the deployed kt__apply leaves a tombstone for every deleted row and kt_apply refuses a put on a tombstoned row', () => {
    const sql = read('supabase/schema.sql');
    const grab = name => {
      const m = new RegExp('create\\s+or\\s+replace\\s+function\\s+public\\.' + name + '\\s*\\(', 'i').exec(sql);
      if (!m) return null;
      const end = sql.indexOf('$function$;', m.index);
      return end === -1 ? null : sql.slice(m.index, end);
    };
    const inner = grab('kt__apply');
    const outer = grab('kt_apply');
    const bad = [];
    if (!inner) bad.push('kt__apply not found in schema.sql');
    else if (!/insert into public\.kt_tombstones/i.test(inner)) bad.push('the clear branch does not write a tombstone');
    else {
      /* 0033: التعبير نفسه لازم يبقى اللي في المرآة. coalesce(t.rev, 0) بيفشل على جدول
         من غير عمود rev، فالشاهد لازم يقرا العمود لو موجود ويرجع 0 لو مش موجود. */
      const ins = inner.slice(inner.search(/insert into public\.kt_tombstones/i));
      const stmt = ins.slice(0, 900);
      const readsRev = /to_jsonb\(\s*t\s*\)\s*->>\s*(''|')rev(''|')/.test(stmt);
      const oldForm = /coalesce\(\s*t\.rev\s*,/.test(stmt);
      if (!readsRev) bad.push('the tombstone insert does not read the rev through to_jsonb');
      if (oldForm) bad.push('the tombstone insert still uses coalesce(t.rev, 0)');
    }
    if (!outer) bad.push('kt_apply not found in schema.sql');
    else {
      if (!/kt_tombstones/i.test(outer)) bad.push('kt_apply does not consult kt_tombstones');
      if (!/الاستعادة لأمين الخدمة بس/.test(outer)) bad.push('the restore refusal is not role-bound');
    }
    return { ok: bad.length === 0, detail: bad.length ? bad.join(' | ') : 'tombstone written on delete, refused on put, restore role-bound' };
  });

  /* I431: المرآة في schema.sql لازم تتبع سلسلة المايجريشنز — مش دليل إنها بتساوي الإنتاج
     (ده شغل بوابة الانحراف اللي بتقرا من الداتابيز، والـCI مش بيوصلها). القواعد: الوسم
     بيتقرا من النص مش بيتفترض $function$، التعليقات بتتشال قبل الاستخراج، آخر تعريف في
     ترتيب الملف داخل أعلى مايجريشن مرقّم هو اللي بيتقارن، والمفتاح اسم + توقيع عشان
     overload شرعي ما يعملش أحمر كاذب، والمقارنة بتضغط المسافات عشان إعادة تصدير
     بيتغيّر فيها التنسيق بس ما تعملش أحمر كاذب. التوقيع نفسه بيتقارن كمان، عشان
     مايجريشن بيشيل پارامتر والجسم زي ما هو ما يعدّيش. */
  /* I513: التصدير لازم يقرا المنح من relacl، مش من information_schema.role_table_grants.
     العرض ده ما بيرجّعش صفوف إلا لما المانح أو الممنوح له دور مفعّل، وبيغفل الجداول اللي
     بقت متاحة بمنح PUBLIC — يعني GRANT TO PUBLIC كان ما بيظهرش في التصدير خالص،
     والمقارنة تبقى حقيقية والبيانات عميا. */
  /* I516: توكن حقيقي ما ينفعش يتكتب في ملف SQL كقيمة.
     0037 (311e7cc) شحن توكنات مخدومين حقيقية كـ literals جوّه select، والبوابة ما قالتش
     كلمة لأنها بتفحص الشكل بس. القاعدة هنا: أي literal بيتاكل كتوكن، وأي literal شكله
     توكن عشوائي (16–80 من [A-Za-z0-9_-] وفيه رقم وحروف كبيرة وصغيرة)، لازم يبقى عليه
     علامة اختبار صريحة. القيم الحقيقية ما بتتحطش هنا ولا في أي مكان جديد. */
  r.check('I516', 'no real token literal can be committed in a .sql file: a token-shaped literal or one passed to a token function must carry an explicit test marker', () => {
    const MARK = /test|placeholder|not-a-real|dummy|fake|sample|xxxx|<|0000/i;
    const TOKENISH = /^[A-Za-z0-9_-]{16,80}$/;
    const looksRandom = lit => TOKENISH.test(lit) && /[0-9]/.test(lit) && /[A-Z]/.test(lit) && /[a-z]/.test(lit);
    const TOKEN_CALL = /\b(kt_student_home|kt_student_by_token)\s*\(\s*'([^']*)'/g;
    const LITERAL = /'([^']{16,80})'/g;
    const scan = (text, label) => {
      const hits = [];
      for (const line of text.split('\n')) {
        const bare = line.replace(/--[^\n]*$/, '');
        let m;
        TOKEN_CALL.lastIndex = 0;
        while ((m = TOKEN_CALL.exec(bare))) {
          const lit = m[2];
          if (lit && !MARK.test(lit)) hits.push({ label, why: 'passed to ' + m[1], at: line.trim().slice(0, 60).replace(/[A-Za-z0-9_-]{16,}/g, '<TOK>') });
        }
        LITERAL.lastIndex = 0;
        while ((m = LITERAL.exec(bare))) {
          const lit = m[1];
          if (looksRandom(lit) && !MARK.test(lit)) hits.push({ label, why: 'random-shaped literal', at: line.trim().slice(0, 60).replace(/[A-Za-z0-9_-]{16,}/g, '<TOK>') });
        }
      }
      return hits;
    };
    const walk = dir => nodeFs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
      if (e.name === '.git' || e.name === 'node_modules') return [];
      const full = nodePath.join(dir, e.name);
      return e.isDirectory() ? walk(full) : (/\.sql$/.test(e.name) ? [full] : []);
    });
    const files = walk(ROOT);
    const hits = files.flatMap(f => scan(nodeFs.readFileSync(f, 'utf8'), nodePath.relative(ROOT, f)));
    /* الدليل إن القاعدة بتعض: قيمة عشوائية الشكل من غير علامة لازم تتقبض */
    const probe = ['Ab3xY9', 'kQ7mZ2', 'pL5nR8'].join('');
    const selfTest = scan("select '" + probe + "'::text as token", 'self-test');
    return {
      ok: hits.length === 0 && selfTest.length === 1 && files.length > 0,
      detail: JSON.stringify({ sqlFiles: files.length, hits: hits.slice(0, 5), selfTestHits: selfTest.length }),
    };
  });

  r.check('I513', 'the schema export reads grants from relacl (grantee 0 is PUBLIC), not from information_schema, and carries every section the drift comparison requires', () => {
    const sql = read('tools/gate/schema-export.sql').replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
    const usesAcl = /aclexplode\s*\(\s*c\.relacl\s*\)/i.test(sql) || /aclexplode\s*\(\s*[a-z_]*\.relacl\s*\)/i.test(sql);
    const grantsFromView = /'grants'[\s\S]{0,400}?role_table_grants/i.test(sql) || /'grants_detail'[\s\S]{0,500}?role_table_grants/i.test(sql);
    const sections = ['tables', 'rls', 'policies', 'grants', 'grants_detail', 'maintain'];
    const missing = sections.filter(k => !new RegExp("'" + k + "'").test(sql));
    const publicNote = /grantee\s*=\s*0/.test(sql);
    return {
      ok: usesAcl && !grantsFromView && missing.length === 0 && publicNote,
      detail: JSON.stringify({ usesAcl, grantsFromView, missing, publicNote }),
    };
  });

  r.check('I431', 'the mirror in supabase/schema.sql follows the migration chain (it does not prove it matches production)', () => {
    const stripComments = sql => sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
    const collapse = s => String(s).replace(/\s+/g, ' ').trim();
    /* التوقيع من التصدير بيتغيّر شكلًا: int بيطلع integer، وdefault بيتشال. المفتاح
       بياخد الاسم والنوع بس، عشان اختلاف كتابة النوع ما يعملش أحمر كاذب، والپارامتر
       اللي بيتشال أو يتغيّر نوعه يفضل يبان. */
    const TYPE_ALIAS = { int: 'integer', int4: 'integer', int8: 'bigint', bool: 'boolean', varchar: 'character varying', timestamptz: 'timestamp with time zone', float8: 'double precision', float4: 'real', decimal: 'numeric', timetz: 'time with time zone', 'timestamp': 'timestamp without time zone' };
    const splitArgs = t => {
      const out = []; let depth = 0, cur = '';
      for (const ch of t) {
        if (ch === '(') depth++;
        if (ch === ')') depth--;
        if (ch === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
        cur += ch;
      }
      if (cur.trim()) out.push(cur);
      return out;
    };
    const argKey = a => {
      const t = collapse(a).toLowerCase().split(/\s+default\s+/)[0].trim();
      if (!t) return '';
      const parts = t.split(' ');
      if (parts.length < 2) return t;
      const name = parts[0], type = parts.slice(1).join(' ').replace(/\s*\(\s*/g, '(').replace(/\s*\)/g, ')').replace(/\s*,\s*/g, ',');
      return name + ' ' + (TYPE_ALIAS[type] || type);
    };
    const sigKey = t => splitArgs(t).map(argKey).join(', ');
    const sigOf = (sql, open) => {
      let depth = 0;
      for (let i = open; i < sql.length; i++) {
        if (sql[i] === '(') depth++;
        else if (sql[i] === ')') { depth--; if (depth === 0) return { text: sql.slice(open + 1, i), end: i }; }
      }
      return null;
    };
    const definitions = sql => {
      const out = [];
      const re = /create\s+or\s+replace\s+function\s+public\.([a-z0-9_]+)\s*\(/ig;
      let m;
      while ((m = re.exec(sql))) {
        const name = m[1].toLowerCase();
        const sig = sigOf(sql, sql.indexOf('(', m.index));
        if (!sig) break;
        const tagM = /\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(sig.end));
        if (!tagM) { re.lastIndex = sig.end + 1; continue; }
        const tag = tagM[0];
        const bodyStart = sig.end + tagM.index + tag.length;
        const close = sql.indexOf(tag, bodyStart);
        if (close === -1) { re.lastIndex = bodyStart; continue; }
        out.push({ name, sig: sigKey(sig.text), tag, body: collapse(sql.slice(bodyStart, close)) });
        re.lastIndex = close + tag.length;
      }
      return out;
    };
    const dir = nodePath.join(ROOT, 'supabase', 'migrations');
    const files = nodeFs.readdirSync(dir).filter(f => /^\d{4}/.test(f) && f.endsWith('.sql')).sort();
    if (!files.length) return { ok: false, detail: 'no migration files found under supabase/migrations' };
    const latest = new Map();
    for (const f of files) {
      for (const d of definitions(stripComments(nodeFs.readFileSync(nodePath.join(dir, f), 'utf8')))) {
        latest.set(d.name + '(' + d.sig + ')', { file: f, tag: d.tag, sig: d.sig, body: d.body });
      }
    }
    const mirrorDefs = definitions(stripComments(read('supabase/schema.sql')));
    const mirror = new Map(mirrorDefs.map(d => [d.name + '(' + d.sig + ')', d]));
    const byName = new Map();
    for (const d of mirrorDefs) { const l = byName.get(d.name) || []; l.push(d.sig); byName.set(d.name, l); }
    const bad = [];
    for (const [key, v] of latest) {
      const name = key.slice(0, key.indexOf('('));
      if (!mirror.has(key)) {
        const other = byName.get(name);
        bad.push(other && other.length
          ? name + ': the migration chain ends at (' + v.sig + ') in ' + v.file + ' but schema.sql only has (' + other.join('), (') + ')'
          : name + ': defined in ' + v.file + ' but missing from schema.sql');
        continue;
      }
      if (mirror.get(key).body !== v.body) bad.push(name + '(' + v.sig + '): schema.sql does not carry the body from ' + v.file + ' (' + v.tag + ')');
    }
    return { ok: bad.length === 0, detail: bad.length ? bad.slice(0, 6).join(' | ') : latest.size + ' function signatures across ' + files.length + ' migrations all match schema.sql' };
  });

  /* I432: مجموعة الجداول في المرآة هي اللي المايجريشنز بتعملها — مفيش اتجاه واحد بس.
     الحاجات اللي الفحص ده بيتعامل معاها عن قصد:
     - الإسقاط: create بعده drop في مايجريشن أحدث معناها الجدول مش موجود، فالمرآة اللي
       لسه فيها الجدول بتفشل (اتحاد الـcreate لوحده كان هيبقى أخضر كاذب هنا).
     - إعادة التسمية: alter table ... rename to بتتبع الاسم الجديد، عشان rename شرعي
       ما يعملش أحمر في الاتجاهين.
     - DO block باسم محسوب: بيتشال قبل المسح، فالفحص مش بيحاول يقراه ومش بيخش في أحمر
       كاذب؛ ومعناه إنه أعمى عن الجدول ده في الاتجاهين — ده مقبول ومكتوب في العنوان.
     - الفلترة على public. بس، فأي جدول من extension أو schema تانية مش بيدخل المقارنة.
     الاتجاه التاني (جدول في الإنتاج ومش هنا) مش من شغل الفحص ده: قسم tables في تصدير
     الانحراف هو اللي بيقيسه، والفحص ده ما يقدرش يشوفه. */
  r.check('I432', "the mirror's table set is what the migrations create (a table that exists only in production is invisible here — the drift export's tables section owns that direction)", () => {
    const stripComments = sql => sql.replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
    const stripDo = sql => sql.replace(/do\s+\$([A-Za-z_][A-Za-z0-9_]*)?\$[\s\S]*?\$\1\$/gi, ' ');
    const dir = nodePath.join(ROOT, 'supabase', 'migrations');
    const files = nodeFs.readdirSync(dir).filter(f => /^\d{4}/.test(f) && f.endsWith('.sql')).sort();
    if (!files.length) return { ok: false, detail: 'no migration files found under supabase/migrations' };
    const created = new Set();
    const re = /(create\s+table\s+(?:if\s+not\s+exists\s+)?|drop\s+table\s+(?:if\s+exists\s+)?|alter\s+table\s+(?:if\s+exists\s+)?)((?:public\.)?)([a-z0-9_]+)([^;]*)/gi;
    for (const f of files) {
      const sql = stripDo(stripComments(nodeFs.readFileSync(nodePath.join(dir, f), 'utf8')));
      let m;
      while ((m = re.exec(sql))) {
        const verb = m[1].toLowerCase().replace(/\s+/g, ' ');
        if (m[2] && m[2].toLowerCase() !== 'public.') continue;
        const name = m[3].toLowerCase();
        if (verb.startsWith('create table')) created.add(name);
        else if (verb.startsWith('drop table')) created.delete(name);
        else {
          const rn = /rename\s+to\s+(?:public\.)?([a-z0-9_]+)/i.exec(m[4] || '');
          if (rn && created.delete(name)) created.add(rn[1].toLowerCase());
        }
      }
    }
    const mirrorSql = stripComments(read('supabase/schema.sql'));
    const mirror = new Set([...mirrorSql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?public\.([a-z0-9_]+)/gi)].map(m => m[1].toLowerCase()));
    const missing = [...created].filter(t => !mirror.has(t)).sort();
    const extra = [...mirror].filter(t => !created.has(t)).sort();
    const bad = [];
    if (missing.length) bad.push('the migrations create but schema.sql lacks: ' + missing.join(', '));
    if (extra.length) bad.push('schema.sql carries but the migrations do not create: ' + extra.join(', '));
    return { ok: bad.length === 0, detail: bad.length ? bad.join(' | ') : created.size + ' tables across ' + files.length + ' migrations, exactly the set in schema.sql' };
  });


  /* I439: حارس FIX-064 نُصّه اتشال في re-cut وعدّت البوابة خضرا لأن الفحص السلوكي
     كان في ملف اتشال معاه. الفحص ده بيقرا النص نفسه: قائمة الأقسام الغايبة لازم
     تحمل الستة، وشرط النسخة ما يعتمدش على وجود البصمات. */
  r.check('I439', 'the FIX-064 guard keeps both conditions independent and its absent list carries all six sections', () => {
    const src = read('backup-service.js');
    const bad = [];
    const absent = /const absent = \[([^\]]*)\]/.exec(src);
    if (!absent) bad.push('the absent list is gone');
    else {
      const six = ['auditLog', 'outreach', 'rounds', 'roundItems', 'servants', 'settings'];
      const missing = six.filter(k => absent[1].indexOf("'" + k + "'") === -1);
      if (missing.length) bad.push('the absent list is missing: ' + missing.join(', '));
    }
    const ver = /const verSays = ([^;]+);/.exec(src);
    if (!ver) bad.push('verSays is gone');
    else if (/\bdig\b/.test(ver[1])) bad.push('verSays depends on the digests, so a digest switches the version check off');
    const dig = /const digSays = ([^;]+);/.exec(src);
    if (!dig) bad.push('digSays is gone');
    return { ok: bad.length === 0, detail: bad.length ? bad.join(' | ') : 'both conditions present and independent, all six sections guarded' };
  });

  return r;
}
