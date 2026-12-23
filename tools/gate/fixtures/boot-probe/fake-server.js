/* tools/gate/fixtures/boot-probe/fake-server.js — a whole fake backend, in the page.
 *
 * The boot probe needs the real db.js and the real data-service.js to believe they are
 * talking to Supabase, while nothing leaves the machine. This file answers every call
 * in memory: the pull returns a fixed dataset, and every kt_apply is recorded and applied
 * to that same dataset, so the probe can say what the boot actually sent and what was
 * left of the data afterwards.
 *
 * Nothing here reaches the network, and the gate also aborts any request that is not the
 * local static server.
 */
(function () {
  'use strict';

  /* The server's data. One round plus one item is enough: a clear would take them. */
  window.__server = {
    students: [], meetings: [], attendance: [], servants: [], auditLog: [], outreach: [],
    rounds: [{ id: 'R-probe-1', title: 'جولة افتقاد تجريبية', status: 'open', servantId: 'V-probe', meetingId: 'M1', createdAt: '2026-12-20T10:00:00Z' }],
    roundItems: [{ id: 'I-probe-1', roundId: 'R-probe-1', studentId: 'S-probe', status: 'pending' }],
    settings: {}, profiles: [], notifications: [], messageLog: [],
    /* The marker that used to make a boot clear: a migration that started and never finished. */
    metadata: { migration: { status: 'in-progress', at: '2026-12-01T00:00:00Z' } },
  };
  window.__ops = [];
  window.__rpcNames = [];

  var TABLE2STORE = {
    kt_servants: 'servants', kt_students: 'students', kt_meetings: 'meetings', kt_attendance: 'attendance',
    kt_auditlog: 'auditLog', kt_outreach: 'outreach', kt_rounds: 'rounds', kt_round_items: 'roundItems',
    kt_settings: 'settings', kt_metadata: 'metadata', kt_notifications: 'notifications', kt_profiles: 'profiles',
  };

  function rowsFor(table) {
    var st = TABLE2STORE[table];
    var v = st && window.__server[st];
    if (!v) return [];
    if (Array.isArray(v)) return JSON.parse(JSON.stringify(v));
    return Object.keys(v).map(function (k) { return { key: k, value: v[k] }; });
  }

  /* Apply an op list exactly as the server would, so "what is left afterwards" is measured. */
  function applyOps(ops) {
    for (var i = 0; i < ops.length; i++) {
      var o = ops[i];
      var st = window.__server[o.s];
      if (!st) continue;
      if (o.o === 'clear') { if (Array.isArray(st)) st.length = 0; else window.__server[o.s] = {}; }
      else if (o.o === 'del') {
        if (Array.isArray(st)) window.__server[o.s] = st.filter(function (r) { return String(r.id) !== String(o.id); });
        else delete st[o.id];
      } else if (o.o === 'put') {
        if (Array.isArray(st)) {
          var at = -1;
          for (var j = 0; j < st.length; j++) if (String(st[j].id) === String(o.id)) { at = j; break; }
          if (at >= 0) st[at] = o.d; else st.push(o.d);
        } else st[o.id] = o.v;
      }
    }
  }

  var SESSION = {
    access_token: 'probe', token_type: 'bearer',
    user: { id: '00000000-0000-4000-8000-000000000001', email: 'probe@local.test', user_metadata: { role: 'admin' }, app_metadata: {} },
  };

  /* Just enough of the PostgREST builder for the reads db.js falls back to. */
  function chain(table) {
    var filters = [], lim = null, ord = null;
    function run() {
      var rows = rowsFor(table);
      filters.forEach(function (f) { rows = rows.filter(function (r) { return String(r[f.col]) === String(f.val); }); });
      if (ord) rows.sort(function (a, b) { return (a[ord.col] > b[ord.col] ? 1 : a[ord.col] < b[ord.col] ? -1 : 0) * (ord.asc ? 1 : -1); });
      if (lim != null) rows = rows.slice(0, lim);
      return rows;
    }
    var api = {
      select: function () { return api; },
      order: function (col, o) { ord = { col: col, asc: !o || o.ascending !== false }; return api; },
      eq: function (col, val) { filters.push({ col: col, val: val }); return api; },
      in: function () { return api; },
      limit: function (n) { lim = n; return api; },
      range: function () { return api; },
      maybeSingle: function () { return Promise.resolve({ data: run()[0] || null, error: null }); },
      single: function () { return Promise.resolve({ data: run()[0] || null, error: null }); },
      insert: function () { return Promise.resolve({ data: null, error: null }); },
      upsert: function () { return Promise.resolve({ data: null, error: null }); },
      update: function () { return { eq: function () { return Promise.resolve({ data: null, error: null }); } }; },
      delete: function () { return { eq: function () { return Promise.resolve({ data: null, error: null }); } }; },
      then: function (res, rej) { try { res({ data: run(), error: null, count: run().length }); } catch (e) { rej(e); } },
    };
    return api;
  }

  window.supabase = {
    createClient: function () {
      return {
        auth: {
          getSession: function () { return Promise.resolve({ data: { session: SESSION }, error: null }); },
          getUser: function () { return Promise.resolve({ data: { user: SESSION.user }, error: null }); },
          onAuthStateChange: function () { return { data: { subscription: { unsubscribe: function () { } } } }; },
          signOut: function () { return Promise.resolve({ error: null }); },
          signInWithPassword: function () { return Promise.resolve({ data: { session: SESSION }, error: null }); },
          admin: { listUsers: function () { return Promise.resolve({ data: { users: [] }, error: null }); } },
        },
        rpc: function (name, args) {
          window.__rpcNames.push(name);
          if (name === 'kt_apply') {
            var ops = (args && args.ops) || [];
            for (var i = 0; i < ops.length; i++) window.__ops.push(ops[i]);
            applyOps(ops);
            return Promise.resolve({ data: { ok: true, ops: ops.length, revs: ops.map(function (o) { return { store: o.s, id: o.id || '', rev: 1 }; }) }, error: null });
          }
          if (name === 'kt_pull') return Promise.resolve({ data: JSON.parse(JSON.stringify(window.__server)) });
          return Promise.resolve({ data: {} });
        },
        from: function (t) { return chain(t); },
        channel: function () { return { on: function () { return { subscribe: function () { return {}; } }; }, subscribe: function () { return {}; } }; },
        removeChannel: function () { },
      };
    },
  };

  /* The two things the probe deliberately stubs: where the client points, and the role.
     Everything the check is about (db.js, data-service.js, the boot and migration path)
     runs for real. */
  window.KTCloudConfig = { ok: function () { return true; }, normalized: function () { return { url: 'https://fake.local', anonKey: 'probe' }; } };
  window.KTRole = { isAdmin: function () { return true; }, get: function () { return { role: 'admin' }; }, set: function () { } };
})();
