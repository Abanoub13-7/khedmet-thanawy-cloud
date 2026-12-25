/* tools/gate/checks/contract.mjs — L3: the Supabase adapter (db.js) against a fake server.
 *
 * This is the layer that decides how many requests a save costs, what shape the ops have,
 * and whether a network failure is reported as "offline" or "your session ended".
 */
import { createRun, makeSandbox, load, eq, truthy, falsy, contains } from '../lib/harness.mjs';

function fakeSupabase({ session = { user: { id: 'u-1', email: 'a@b.c' } }, rpcImpl, sessionError = null } = {}) {
  const calls = { rpc: [], from: [], channels: [] };
  const pullPayload = {
    servants: [], students: [], meetings: [], attendance: [], auditLog: [], outreach: [],
    settings: {}, metadata: {},
  };
  const client = {
    auth: {
      /* sessionError بيحاكي قراءة جلسة بترجع خطأ (توكن بايظ/منتهي) — مش نفس «مفيش جلسة». */
      getSession: async () => { if (sessionError) throw sessionError; return { data: { session } }; },
      signInWithPassword: async () => ({ data: { session } }),
      signOut: async () => ({}),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    rpc: async (name, args) => {
      calls.rpc.push({ name, args });
      if (rpcImpl) return rpcImpl(name, args, calls);
      if (name === 'kt_pull') return { data: pullPayload, error: null };
      if (name === 'kt_stage_begin') return { data: 'batch-1', error: null };
      return { data: null, error: null };
    },
    from: table => {
      calls.from.push(table);
      const result = { data: [], error: null, count: 0 };
      const chain = {
        select: () => chain,
        order: () => Promise.resolve(result),
        limit: () => Promise.resolve(result),
        then: (res, rej) => Promise.resolve(result).then(res, rej),
      };
      return chain;
    },
    channel: name => {
      calls.channels.push(name);
      const ch = { on: () => ch, subscribe: () => ch };
      return ch;
    },
  };
  return { client, calls };
}

function makeKTDB(opts = {}) {
  const { client, calls } = fakeSupabase(opts);
  const sb = makeSandbox({
    KTCloudConfig: { ok: () => true, normalized: () => ({ url: 'https://fake.supabase.co', anonKey: 'k'.repeat(30) }) },
    supabase: { createClient: () => client },
  });
  load(sb, 'db.js');
  return { KTDB: sb.KTDB, calls, sb };
}

export async function runContract() {
  const r = createRun('L3 contract');

  /* ---- write shape ---- */
  {
    const run = async (id, label, fn) => {
      let ok = false, detail = '';
      try { const res = await fn(); if (res && typeof res === 'object' && 'ok' in res) { ok = !!res.ok; detail = res.detail || ''; } else ok = res !== false; }
      catch (e) { ok = false; detail = 'threw: ' + (e && e.message); }
      r.results.push({ id, label, ok, detail });
    };

      await run('I4', 'one put costs exactly one kt_apply', async () => {
        const { KTDB, calls } = makeKTDB();
        await KTDB.put('students', { id: 'S1', name: 'أحمد', grade: 'أولى ثانوي' });
        const applies = calls.rpc.filter(c => c.name === 'kt_apply');
        const ops = applies.length ? applies[0].args.ops : [];
        const shape = ops.length === 1 && ops[0].s === 'students' && ops[0].o === 'put' && ops[0].id === 'S1' && ops[0].d.name === 'أحمد';
        return { ok: applies.length === 1 && shape, detail: JSON.stringify(ops).slice(0, 200) };
      });

      await run('I4', 'a delete is one kt_apply with a del op', async () => {
        const { KTDB, calls } = makeKTDB();
        await KTDB.del('students', 'S1');
        const applies = calls.rpc.filter(c => c.name === 'kt_apply');
        const op = applies.length ? applies[0].args.ops[0] : {};
        return { ok: applies.length === 1 && op.o === 'del' && op.id === 'S1', detail: JSON.stringify(op) };
      });

      await run('I4', 'a bulk put is one atomic kt_apply, not one per row', async () => {
        const { KTDB, calls } = makeKTDB();
        await KTDB.bulkPut('students', Array.from({ length: 20 }, (_, i) => ({ id: 'S' + i, name: 'م' + i })));
        const applies = calls.rpc.filter(c => c.name === 'kt_apply');
        return { ok: applies.length === 1 && applies[0].args.ops.length === 20, detail: 'applies=' + applies.length + ' ops=' + (applies[0] ? applies[0].args.ops.length : 0) };
      });

      await run('I4', 'a write above the chunk limit is staged, never one huge call', async () => {
        const { KTDB, calls } = makeKTDB();
        const blob = 'x'.repeat(4000);
        const rows = Array.from({ length: 420 }, (_, i) => ({ id: 'S' + i, name: 'م' + i, note: blob }));
        await KTDB.bulkPut('students', rows);
        const names = calls.rpc.map(c => c.name);
        const staged = names.includes('kt_stage_begin') && names.includes('kt_stage_commit') && names.filter(n => n === 'kt_stage_chunk').length >= 2;
        const noApply = !names.includes('kt_apply');
        return { ok: staged && noApply, detail: names.slice(0, 6).join(',') };
      });

      await run('I4', 'a rejected chunk aborts the batch', async () => {
        const { KTDB, calls } = makeKTDB({
          rpcImpl: (name) => {
            if (name === 'kt_stage_begin') return { data: 'b1', error: null };
            if (name === 'kt_stage_chunk') return { data: null, error: { message: 'boom' } };
            return { data: null, error: null };
          },
        });
        const blob = 'x'.repeat(4000);
        const rows = Array.from({ length: 420 }, (_, i) => ({ id: 'S' + i, name: 'م' + i, note: blob }));
        let threw = false;
        try { await KTDB.bulkPut('students', rows); } catch (e) { threw = true; }
        const names = calls.rpc.map(c => c.name);
        return { ok: threw && names.includes('kt_stage_abort') && !names.includes('kt_stage_commit'), detail: names.slice(-3).join(',') };
      });

      /* ---- read paths ---- */
      await run('I9', 'a servant reads through kt_pull, never through a table', async () => {
        const { KTDB, calls } = makeKTDB();
        KTDB.setRole('servant');
        await KTDB.getAll('students');
        const pull = calls.rpc.filter(c => c.name === 'kt_pull').length;
        return { ok: pull >= 1 && calls.from.length === 0, detail: 'pulls=' + pull + ' tableReads=' + calls.from.length };
      });

      await run('I9', 'an admin reads the table directly', async () => {
        const { KTDB, calls } = makeKTDB();
        KTDB.setRole('admin');
        await KTDB.getAll('students');
        return { ok: calls.from.includes('kt_students'), detail: calls.from.join(',') };
      });

      /* ---- error classification ---- */
      await run('I5', 'a network failure is reported as offline, not as a data error', async () => {
        const { KTDB } = makeKTDB({ rpcImpl: () => { throw new Error('Failed to fetch'); } });
        try { await KTDB.put('students', { id: 'S1' }); return { ok: false, detail: 'did not throw' }; }
        catch (e) { return { ok: e.code === 'network' && /اتصال/.test(e.message), detail: e.code + ': ' + e.message }; }
      });

      await run('I1', 'an expired session is reported as an auth problem', async () => {
        const { KTDB } = makeKTDB({ rpcImpl: () => ({ data: null, error: { message: 'JWT expired' } }) });
        try { await KTDB.put('students', { id: 'S1' }); return { ok: false, detail: 'did not throw' }; }
        catch (e) { return { ok: e.code === 'auth' && /سجّل دخولك/.test(e.message), detail: e.code + ': ' + e.message }; }
      });

      await run('I16', 'a duplicate key is reported as a conflict, not as a network error', async () => {
        const { KTDB } = makeKTDB({ rpcImpl: () => ({ data: null, error: { message: 'duplicate key value violates unique constraint (23505)' } }) });
        try { await KTDB.put('attendance', { id: 'A1' }); return { ok: false, detail: 'did not throw' }; }
        catch (e) { return { ok: e.code === 'constraint', detail: e.code + ': ' + e.message }; }
      });

      /* الفحص بيسأل سؤالين: إن الرفض حصل، وإنه حصل قبل أي طلب. الكود نفسه بقى ليه شكلين
         مقصودين: 'auth' لما قراءة الجلسة بترجع خطأ (جلسة بايظة)، و'no-session' لما مفيش جلسة
         على الجهاز أصلًا. الاتنين رفض، واللي ممنوع إن حاجة تخرج للسيرفر قبل كده. */
      await run('I23', 'open without a session refuses before any request', async () => {
        const { KTDB, calls } = makeKTDB({ session: null });
        try { await KTDB.open(); return { ok: false, detail: 'did not throw' }; }
        catch (e) { return { ok: (e.code === 'auth' || e.code === 'no-session') && calls.rpc.length === 0, detail: e.code + ' rpc=' + calls.rpc.length }; }
      });
      /* الضد: جلسة قراءتها بترجع خطأ مش «مفيش جلسة»، لأن الرسالة اللي بتقول للخادم
         «سجّل دخول» لازم تكون على دليل، مش على غياب الدليل. */
      await run('I23b', 'a session read that errors is an ended session, not a missing one', async () => {
        const { KTDB, calls } = makeKTDB({ session: null, sessionError: new Error('JWT expired') });
        try { await KTDB.open(); return { ok: false, detail: 'did not throw' }; }
        catch (e) { return { ok: e.code === 'auth' && calls.rpc.length === 0, detail: e.code + ' rpc=' + calls.rpc.length }; }
      });

  }
  return r;
}
