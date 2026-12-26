/* tools/gate/checks/flows.mjs — L5: whole flows through the app's own handlers.
 *
 * L2 checks pure functions; this layer drives the screens' own entry points (the click handler
 * rounds-ui wires, the dialog exam-ui opens, the preview meetings-ui renders) with a stub DOM,
 * so the wiring itself is what gets measured: who may delete a round, what a mark writes to the
 * follow-up log, what a paste turns into, what a preview does before it downloads.
 *
 * Nothing here re-implements the behaviour it checks. Every expectation is the app's own promise.
 */
import { createRun, makeSandbox, load, eq, truthy, falsy, contains } from '../lib/harness.mjs';

/* ------------------------------------------------------------------ DOM stubs */

function makeEl(id) {
  return {
    id, value: '', innerHTML: '', textContent: '', hidden: false, open: false,
    dataset: {}, style: {}, children: [], handlers: {},
    addEventListener(type, fn) { (this.handlers[type] = this.handlers[type] || []).push(fn); },
    removeEventListener() {},
    appendChild(c) { this.children.push(c); return c; },
    remove() {}, setAttribute() {}, getAttribute() { return null; },
    querySelector() { return null; }, querySelectorAll() { return []; },
    closest() { return null; }, focus() {},
    showModal() { this.open = true; }, close() { this.open = false; },
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    click() { (this.handlers.click || []).forEach(fn => fn({ target: this })); },
  };
}

function makeDoc(elements, qsel) {
  const els = elements || {};
  const q = qsel || {};
  const get = id => (els[id] = els[id] || makeEl(id));
  return {
    els,
    readyState: 'complete',
    hidden: false,
    getElementById: get,
    createElement: () => makeEl('created'),
    querySelector: () => null,
    querySelectorAll: sel => (q[sel] || []),
    body: get('body'), head: get('head'), documentElement: get('html'),
    addEventListener() {}, removeEventListener() {},
  };
}

const clickHandlerOf = (el, type) => {
  const list = (el.handlers || {})[type] || [];
  return list[list.length - 1] || null;
};
const evFor = (id, dataset) => ({ target: { closest: () => ({ id, dataset: dataset || {} }) } });

/* ------------------------------------------------------------------ rounds rig
 * Loads rounds-ui.js exactly as the page does, with the state the screen reads and a DOM the
 * screen can query. The click handlers it registers are the ones the checks call.
 */
function roundsRig({ state, admin = true, servantId = '', save = true } = {}) {
  const doc = makeDoc();
  const qsel = {};
  const rpcs = [], toasts = [], marks = [], saves = [];
  let seq = 0;
  const sb = makeSandbox({ document: doc, toast: m => toasts.push(m) });
  doc.querySelectorAll = sel => (qsel[sel] || []);
  sb.KTData = {
    state,
    markDelete: (table, ids) => marks.push({ table, ids: (ids || []).slice() }),
    saveState: () => ({ confirmed: true, pending: 0, notStored: false }),
    rpc: (name, args) => { rpcs.push({ name, args }); return Promise.resolve({ ok: true }); },
  };
  sb.trySave = async () => { saves.push(1); return save; };
  /* الإشعارات بتتنادى من root.KTDB.rpc زي ما الشاشة بتناديها. */
  sb.KTDB = { rpc: (name, args) => { rpcs.push({ name, args }); return Promise.resolve({ ok: true }); } };
  sb.uid = p => p + '-G' + (++seq);
  sb.KTRole = {
    isAdmin: () => admin,
    isServant: () => !admin,
    get: () => ({ name: admin ? 'أمين الخدمة' : 'خادم أول', role: admin ? 'admin' : 'servant' }),
    servantId: () => servantId,
    guardExport: () => admin,
  };
  sb.askDialog = async () => true;
  sb.confirm = () => true;
  sb.refreshAll = () => {};
  load(sb, 'rounds-ui.js');
  const R = sb.KTRoundsUI;
  R.render();                                  /* wires the handlers the page wires on kt:ready */
  const host = doc.els.rdBody;
  const fire = async (id, dataset) => {
    const h = clickHandlerOf(host, 'click');
    if (!h) throw new Error('rounds-ui registered no click handler');
    return h(evFor(id, dataset));
  };
  return { sb, R, doc, state, rpcs, toasts, marks, saves, qsel, fire };
}

const dstr = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const dayFrom = n => dstr(new Date(Date.now() + n * 864e5));

const baseRoundState = () => ({
  students: [
    { id: 'S1', name: 'أحمد', grade: 'أولى ثانوي', gender: 'ولد', active: true, whatsappNumber: '01000000001' },
    { id: 'S2', name: 'مينا', grade: 'أولى ثانوي', gender: 'ولد', active: true },
    { id: 'S3', name: 'مارينا', grade: 'تانية ثانوي', gender: 'بنت', active: true },
  ],
  servants: [{ id: 'V1', name: 'خادم أول', active: true }, { id: 'V2', name: 'خادمة أولى', active: true }],
  meetings: [], attendance: [], auditLog: [], outreach: [], settings: {},
  rounds: [{ id: 'R-1', name: 'جولة ديسمبر', from: '2026-12-20', to: dayFrom(30), status: 'open' }],
  roundItems: [],
});

/* ------------------------------------------------------------------ exams rig */
function examsRig({ admin = true } = {}) {
  const doc = makeDoc();
  const toasts = [];
  const sb = makeSandbox({ document: doc, toast: m => toasts.push(m) });
  sb.KTData = { state: { settings: { exams: [] }, students: [], servants: [], meetings: [], attendance: [], outreach: [], auditLog: [] } };
  sb.KTRole = { isAdmin: () => admin, isServant: () => !admin, get: () => ({ name: admin ? 'أمين' : 'خادم', role: admin ? 'admin' : 'servant' }) };
  sb.KTDrafts = { examValue: () => null, newest: () => null, set: () => {}, clear: () => {} };
  sb.trySave = async () => true;
  load(sb, 'exam-ui.js');
  return { sb, UI: sb.KTExamUI, doc, toasts };
}

/* ------------------------------------------------------------------ supabase stub */
function fakeSupabase(over = {}) {
  const calls = { rpc: [] };
  const pull = { servants: [], students: [], meetings: [], attendance: [], auditLog: [], outreach: [], settings: {}, metadata: {} };
  const client = {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: 'u-1', email: 'a@b.c' } } } }),
      signInWithPassword: async () => ({ data: { session: null } }),
      signOut: async () => ({}),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
    },
    rpc: async (name, args) => {
      calls.rpc.push({ name, args });
      if (over.rpc) { const r = over.rpc(name, args); if (r) return r; }
      if (name === 'kt_pull') return { data: pull, error: null };
      return { data: { ok: true }, error: null };
    },
    from: () => {
      const result = { data: [], error: null, count: 0 };
      const chain = { select: () => chain, order: () => Promise.resolve(result), limit: () => Promise.resolve(result), then: (res, rej) => Promise.resolve(result).then(res, rej) };
      return chain;
    },
    channel: () => { const ch = { on: () => ch, subscribe: () => ch }; return ch; },
  };
  return { client, calls };
}

/* ================================================================== the layer */
export async function runFlows() {
  const r = createRun('L5 flows');

  const runA = async (id, label, fn) => {
    let ok = false, detail = '';
    try {
      const res = await fn();
      if (res && typeof res === 'object' && 'ok' in res) { ok = !!res.ok; detail = res.detail || ''; }
      else ok = res !== false;
    } catch (e) { ok = false; detail = 'threw: ' + (e && e.message ? e.message : String(e)); }
    r.results.push({ id, label, ok, detail });
    return ok;
  };

  /* ---------------------------------------------------------------- ROUNDS */

  await runA('I372', 'a round is created open with the dates typed in, and an end before the start is refused with nothing written', async () => {
    const rig = roundsRig({ state: baseRoundState() });
    rig.doc.els.rdName = makeEl('rdName'); rig.doc.els.rdName.value = 'جولة افتقاد يناير';
    rig.doc.els.rdFrom = makeEl('rdFrom'); rig.doc.els.rdFrom.value = '2027-01-02';
    rig.doc.els.rdTo = makeEl('rdTo'); rig.doc.els.rdTo.value = '2027-01-16';
    await rig.fire('rdCreate');
    const made = rig.state.rounds.filter(x => x.id !== 'R-1');
    const one = made[0] || {};
    const created = made.length === 1 && one.status === 'open' && one.name === 'جولة افتقاد يناير'
      && one.from === '2027-01-02' && one.to === '2027-01-16' && rig.saves.length === 1;
    /* الاتجاه التاني: نهاية قبل البداية ما تتسجّلش */
    rig.doc.els.rdFrom.value = '2027-02-10'; rig.doc.els.rdTo.value = '2027-02-01';
    await rig.fire('rdCreate');
    const refused = rig.state.rounds.length === 2 && rig.saves.length === 1
      && rig.toasts.some(t => t.indexOf('تاريخ النهاية قبل البداية') >= 0);
    return { ok: created && refused, detail: JSON.stringify({ created, refused, rounds: rig.state.rounds.map(x => x.id), saves: rig.saves.length, toasts: rig.toasts }) };
  });

  await runA('I373', 'saving the whole assignment writes one item per member and a second save writes nothing new', async () => {
    const rig = roundsRig({ state: baseRoundState() });
    rig.R.open('R-1');
    rig.qsel['[data-rd-unit-sv]'] = [
      { value: 'V1', dataset: { rdUnitSv: 'أولى ثانوي|ولد' } },
      { value: 'V2', dataset: { rdUnitSv: 'تانية ثانوي|بنت' } },
    ];
    rig.qsel['[data-rd-move]'] = [];
    await rig.fire('rdSaveAssign');
    const items = rig.state.roundItems;
    const byStudent = Object.fromEntries(items.map(i => [i.studentId, i.servantId]));
    const first = items.length === 3 && byStudent.S1 === 'V1' && byStudent.S2 === 'V1' && byStudent.S3 === 'V2'
      && items.every(i => i.status === 'pending' && i.roundId === 'R-1');
    const savedOnce = rig.saves.length === 1;
    await rig.fire('rdSaveAssign');
    const idempotent = rig.state.roundItems.length === 3 && rig.saves.length === 1
      && rig.toasts.some(t => t.indexOf('مفيش تغيير جديد') >= 0);
    return { ok: first && savedOnce && idempotent, detail: JSON.stringify({ first, byStudent, savedOnce, idempotent, saves: rig.saves.length, toasts: rig.toasts }) };
  });

  await runA('I373b', 'assigning one unit to a servant tells the server to notify that round once', async () => {
    const rig = roundsRig({ state: baseRoundState() });
    rig.R.open('R-1');
    rig.doc.querySelector = sel => (/data-rd-unit-sv/.test(sel) ? { value: 'V2' } : null);
    rig.qsel['[data-rd-fill]'] = [];
    const h = clickHandlerOf(rig.doc.els.rdBody, 'click');
    await h(evFor('', { rdFill: 'تانية ثانوي|بنت' }));
    const items = rig.state.roundItems;
    const starts = rig.rpcs.filter(c => c.name === 'kt_round_notify' && c.args && c.args.p_mode === 'start');
    const ok = items.length === 1 && items[0].studentId === 'S3' && items[0].servantId === 'V2'
      && starts.length === 1 && starts[0].args.p_round_id === 'R-1';
    return { ok, detail: JSON.stringify({ items: items.map(i => i.studentId + ':' + i.servantId), rpcs: rig.rpcs, toasts: rig.toasts }) };
  });

  await runA('I374', 'marking a member needs a method and a reason, refuses a closed round, and writes one follow-up row that names its round', async () => {
    const rig = roundsRig({ state: baseRoundState(), admin: false, servantId: 'V1' });
    rig.state.roundItems.push({ id: 'RI-1', roundId: 'R-1', studentId: 'S1', studentName: 'أحمد', grade: 'أولى ثانوي', servantId: 'V1', servantName: 'خادم أول', status: 'pending', method: '', reason: '', note: '', at: '', outreachId: '' });

    await rig.R._mark('RI-1', { status: 'visited' });
    const noMethod = rig.saves.length === 0 && rig.state.roundItems[0].status === 'pending'
      && rig.toasts.some(t => t.indexOf('اختار الطريقة') >= 0);

    await rig.R._mark('RI-1', { status: 'unreachable', method: 'call' });
    const noReason = rig.saves.length === 0 && rig.state.roundItems[0].status === 'pending'
      && rig.toasts.some(t => t.indexOf('سبب تعذّر الوصول مطلوب') >= 0);

    await rig.R._mark('RI-1', { status: 'visited', method: 'call', note: 'اتصلت بيه' });
    const it = rig.state.roundItems[0];
    const wrote = rig.saves.length === 1 && it.status === 'visited' && it.method === 'call'
      && it.by === 'V1' && it.byName === 'خادم أول' && !!it.at;
    const log = rig.state.outreach[0] || {};
    const logged = rig.state.outreach.length === 1 && log.kind === 'followup' && log.method === 'call'
      && log.outcome === 'reached' && log.status === 'sent_confirmed'
      && log.roundId === 'R-1' && log.roundItemId === 'RI-1' && log.note === 'اتصلت بيه';

    rig.state.rounds[0].status = 'closed';
    const savesBefore = rig.saves.length;
    await rig.R._mark('RI-1', { status: 'pending' });
    const closed = rig.saves.length === savesBefore && it.status === 'visited'
      && rig.toasts.some(t => t.indexOf('اتقفلت') >= 0);

    return { ok: noMethod && noReason && wrote && logged && closed, detail: JSON.stringify({ noMethod, noReason, wrote, logged, closed, log, toasts: rig.toasts }) };
  });

  await runA('I375', 'the round report counts each servant from the items, ranks by rate then notes then who finished earliest, and lists the unreachable with their reason', async () => {
    const state = baseRoundState();
    const at = h => '2026-12-24T' + h + ':00:00.000Z';
    const item = (id, sv, name, status, note, atT) => ({ id, roundId: 'R-1', studentId: 'S-' + id, studentName: 'م' + id, servantId: sv, servantName: name, status, method: status === 'pending' ? '' : 'call', reason: status === 'unreachable' ? 'noanswer' : '', note: note || '', at: atT || '' });
    state.roundItems = [
      item('1', 'V1', 'خادم أول', 'visited', 'ملاحظة', at('09')),
      item('2', 'V1', 'خادم أول', 'visited', 'ملاحظة', at('10')),
      item('3', 'V2', 'خادمة أولى', 'visited', '', at('09')),
      item('4', 'V2', 'خادمة أولى', 'visited', '', at('11')),
      item('5', 'V3', 'خادم تالت', 'visited', '', at('09')),
      item('6', 'V3', 'خادم تالت', 'pending', '', ''),
      item('7', 'V3', 'خادم تالت', 'unreachable', '', at('09')),
      item('8', 'V3', 'خادم تالت', 'pending', '', ''),
    ];
    const rig = roundsRig({ state });
    const d = rig.R.reportData(state.rounds[0]);
    const names = d.rows.map(x => x.name);
    const ranked = JSON.stringify(names) === JSON.stringify(['خادم أول', 'خادمة أولى', 'خادم تالت']);
    const v3 = d.rows[2];
    const totals = v3.total === 4 && v3.visited === 1 && v3.unreachable === 1 && v3.pending === 2 && v3.rate === 50;
    const c = d.c;
    const counted = c.total === 8 && c.visited === 5 && c.unreachable === 1 && c.pending === 2 && c.rate === 75;
    const finished = d.rows[0].finishedAt && d.rows[0].finishedAt === new Date(at('10')).toISOString() && v3.finishedAt === '';
    const unreachable = d.unreachable.length === 1 && d.unreachable[0].reason === 'noanswer';
    return { ok: ranked && totals && counted && finished && unreachable, detail: JSON.stringify({ names, v3, c, finished, unreachable: d.unreachable.map(u => u.id), rows: d.rows.map(x => ({ n: x.name, r: x.rate, notes: x.notes, fin: x.finishedAt })) }) };
  });

  await runA('I376', 'an admin deletes a whole round and its items in one save, and a servant is refused before anything is removed', async () => {
    const state = baseRoundState();
    state.roundItems = [
      { id: 'RI-1', roundId: 'R-1', studentId: 'S1', studentName: 'أحمد', servantId: 'V1', status: 'pending' },
      { id: 'RI-2', roundId: 'R-1', studentId: 'S2', studentName: 'مينا', servantId: 'V1', status: 'pending' },
    ];
    const admin = roundsRig({ state });
    await admin.R.deleteRound('R-1');
    const gone = admin.state.rounds.length === 0 && admin.state.roundItems.length === 0 && admin.saves.length === 1;
    const marked = admin.marks.some(m => m.table === 'rounds' && m.ids.indexOf('R-1') >= 0)
      && admin.marks.some(m => m.table === 'roundItems' && m.ids.length === 2 && m.ids.indexOf('RI-2') >= 0);

    const state2 = baseRoundState();
    state2.roundItems = [{ id: 'RI-9', roundId: 'R-1', studentId: 'S1', studentName: 'أحمد', servantId: 'V1', status: 'pending' }];
    const serv = roundsRig({ state: state2, admin: false, servantId: 'V1' });
    await serv.R.deleteRound('R-1');
    const refused = serv.state.rounds.length === 1 && serv.state.roundItems.length === 1
      && serv.saves.length === 0 && serv.marks.length === 0
      && serv.toasts.some(t => t.indexOf('لأمين الخدمة بس') >= 0);

    return { ok: gone && marked && refused, detail: JSON.stringify({ gone, marked: admin.marks, refused, toasts: serv.toasts }) };
  });

  await runA('I377', 'the reminder fires once for a round ending within a day, never for one further out, and never twice in a session', async () => {
    const soon = baseRoundState();
    soon.rounds[0].to = dayFrom(0);
    const a = roundsRig({ state: soon });
    await a.R.tick();
    const first = a.rpcs.filter(c => c.name === 'kt_round_notify' && c.args.p_mode === 'remind');
    await a.R.tick();
    const second = a.rpcs.filter(c => c.name === 'kt_round_notify' && c.args.p_mode === 'remind');

    const far = baseRoundState();
    far.rounds[0].to = dayFrom(10);
    const b = roundsRig({ state: far });
    await b.R.tick();
    const none = b.rpcs.filter(c => c.name === 'kt_round_notify').length === 0;

    const ok = first.length === 1 && first[0].args.p_round_id === 'R-1' && second.length === 1 && none;
    return { ok, detail: JSON.stringify({ first: first.map(x => x.args), second: second.length, none }) };
  });

  await runA('I382', 'closing a round carries the members nobody reached into the next open round, or into a follow-up round it opens itself', async () => {
    const seed = (withNext) => {
      const st = baseRoundState();
      st.roundItems = [
        { id: 'RI-1', roundId: 'R-1', studentId: 'S1', studentName: 'أحمد', servantId: 'V1', servantName: 'خادم أول', status: 'visited', at: '2026-12-24T09:00:00.000Z' },
        { id: 'RI-2', roundId: 'R-1', studentId: 'S2', studentName: 'مينا', servantId: 'V1', servantName: 'خادم أول', status: 'pending' },
        { id: 'RI-3', roundId: 'R-1', studentId: 'S3', studentName: 'مارينا', servantId: 'V2', servantName: 'خادمة أولى', status: 'pending' },
      ];
      if (withNext) st.rounds.push({ id: 'R-2', name: 'جولة يناير', from: '2027-01-04', to: '2027-01-18', status: 'open' });
      return st;
    };
    const close = async (rig) => {
      const h = clickHandlerOf(rig.doc.els.rdBody, 'click');
      await h(evFor('', { rdClose: 'R-1' }));
    };

    const a = roundsRig({ state: seed(true) });
    await close(a);
    const carried = a.state.roundItems.filter(i => i.roundId === 'R-2').map(i => i.id).sort();
    const closed = a.state.rounds.find(x => x.id === 'R-1');
    const toNext = closed.status === 'closed' && !!closed.closedAt && closed.closedBy === 'أمين الخدمة'
      && JSON.stringify(carried) === JSON.stringify(['RI-2', 'RI-3'])
      && a.state.roundItems.find(i => i.id === 'RI-1').roundId === 'R-1'
      && a.saves.length === 1 && a.state.rounds.length === 2;

    const b = roundsRig({ state: seed(false) });
    await close(b);
    const carry = b.state.rounds.find(x => x.id !== 'R-1') || {};
    const fresh = b.state.rounds.length === 2 && carry.status === 'open'
      && b.state.roundItems.filter(i => i.roundId === carry.id).length === 2
      && b.state.rounds.find(x => x.id === 'R-1').status === 'closed';

    return { ok: toNext && fresh, detail: JSON.stringify({ toNext, carried, carry: { id: carry.id, name: carry.name, status: carry.status }, fresh, toasts: a.toasts }) };
  });

  await runA('I383', 'a WhatsApp send from the follow-up page marks the round item it belongs to, and with no open round it marks nothing', async () => {
    const rig = roundsRig({ state: baseRoundState(), admin: false, servantId: 'V1' });
    rig.state.roundItems.push({ id: 'RI-7', roundId: 'R-1', studentId: 'S2', studentName: 'مينا', grade: 'أولى ثانوي', servantId: 'V1', servantName: 'خادم أول', status: 'pending', method: '', at: '', outreachId: '' });
    const got = rig.R.markFromOutreach('S2', 'whatsapp', 'O-9') || {};
    const marked = got.id === 'RI-7' && got.status === 'visited' && got.method === 'whatsapp'
      && got.outreachId === 'O-9' && got.by === 'V1' && !!got.at;

    const closedRig = roundsRig({ state: baseRoundState(), admin: false, servantId: 'V1' });
    closedRig.state.rounds[0].status = 'closed';
    closedRig.state.roundItems.push({ id: 'RI-8', roundId: 'R-1', studentId: 'S2', studentName: 'مينا', servantId: 'V1', status: 'pending', method: '' });
    const none = closedRig.R.markFromOutreach('S2', 'whatsapp', 'O-10');
    const untouched = none === null && closedRig.state.roundItems[0].status === 'pending';

    return { ok: marked && untouched, detail: JSON.stringify({ marked, got, none, untouched }) };
  });

  /* ---------------------------------------------------------------- EXAMS */

  await runA('I378', 'a pasted exam becomes questions with their correct answers, and anything unclear is marked for the admin instead of guessed', async () => {
    const rig = examsRig();
    const paste = [
      '1) عاصمة مصر هي:',
      'أ- الإسكندرية',
      'ب- القاهرة',
      'ج- أسوان',
      'الصح: ب',
      '2) صح أم خطأ: الصلاة أهم من الدراسة',
      '3) أول شماس في الكنيسة؟',
      'أ- استفانوس',
      'ب- فيليبس',
      '4) سؤال من غير إجابة واضحة',
      'أ- واحد',
      'ب- اتنين',
    ].join('\n');
    const out = rig.UI.parsePaste(paste);
    const q = out.questions || [];
    const mcq = q[0] || {};
    const tf = q[1] || {};
    const second = q[2] || {};
    const unclear = q[3] || {};
    const ok = q.length === 4
      && mcq.type === 'mcq' && mcq.options.length === 3 && mcq.correct === 1 && !mcq.needsAnswer
      && tf.type === 'tf' && tf.options.join('|') === 'صح|غلط' && tf.needsAnswer === true
      && second.type === 'mcq' && second.options.length === 2 && second.needsAnswer === true
      && unclear.type === 'mcq' && unclear.needsAnswer === true;
    return { ok, detail: JSON.stringify({ count: q.length, mcq: { type: mcq.type, n: (mcq.options || []).length, correct: mcq.correct }, tf, second: { type: second.type, n: (second.options || []).length, needs: second.needsAnswer }, unclear: { type: unclear.type, needs: unclear.needsAnswer }, notes: out.notes }) };
  });

  await runA('I379', 'a servant cannot open the exam screen at all, and an admin can', async () => {
    const serv = examsRig({ admin: false });
    serv.UI.open();
    const refused = serv.doc.els.body.children.length === 0 && serv.toasts.some(t => t.indexOf('لأمين الخدمة بس') >= 0);
    const admin = examsRig({ admin: true });
    admin.UI.open();
    const opened = admin.doc.els.body.children.length === 1 && admin.doc.els.body.children[0].id === 'examDialog';
    return { ok: refused && opened, detail: JSON.stringify({ refused, servToasts: serv.toasts, opened, children: admin.doc.els.body.children.map(c => c.id) }) };
  });

  await runA('I380', 'the review calls ask the server for the right thing, and a server refusal is surfaced instead of swallowed', async () => {
    const { client, calls } = fakeSupabase({ rpc: (n) => (n === 'kt_exam_answers' ? { data: null, error: { message: 'not allowed' } } : null) });
    const sb = makeSandbox({
      KTCloudConfig: { ok: () => true, normalized: () => ({ url: 'https://fake.supabase.co', anonKey: 'k'.repeat(30) }) },
      supabase: { createClient: () => client },
    });
    load(sb, 'db.js');
    const DB = sb.KTDB;
    const results = await DB.examResults('E-1');
    const reset = await DB.examReset('A-1');
    let answersErr = '';
    try { await DB.examAnswers('A-1'); } catch (e) { answersErr = e && e.message; }
    const by = n => calls.rpc.filter(c => c.name === n);
    const ok = by('kt_exam_results').length === 1 && by('kt_exam_results')[0].args.p_exam_id === 'E-1'
      && by('kt_exam_reset').length === 1 && by('kt_exam_reset')[0].args.p_attempt_id === 'A-1'
      && by('kt_exam_answers').length === 1 && by('kt_exam_answers')[0].args.p_attempt_id === 'A-1'
      && !!results && !!reset && !!answersErr;
    return { ok, detail: JSON.stringify({ calls: calls.rpc, answersErr, results, reset }) };
  });

  await runA('I384', 'a paste without option letters and one written in Arabic-Indic digits still becomes a question with its answer', async () => {
    const rig = examsRig();
    const noLabels = rig.UI.parsePaste(['من هو أول شماس؟', 'استفانوس', 'فيليبس', 'نيكانور', 'الصح: أ'].join('\n'));
    const a = (noLabels.questions || [])[0] || {};
    const plain = a.type === 'mcq' && a.options.length === 3 && a.options[0] === 'استفانوس' && a.correct === 0 && !a.needsAnswer;

    const digits = rig.UI.parsePaste(['١) عاصمة مصر؟', 'أ- الإسكندرية', 'ب- القاهرة', 'الصح: ب'].join('\n'));
    const b = (digits.questions || [])[0] || {};
    const arabic = b.type === 'mcq' && b.text === 'عاصمة مصر؟' && b.options.length === 2 && b.correct === 1 && !b.needsAnswer;

    return { ok: plain && arabic, detail: JSON.stringify({ plain, a, arabic, b, notes: noLabels.notes }) };
  });

  await runA('I386', 'a servant sees only his own members, and a closed round reaches him as a summary with nothing to press', async () => {
    const st = baseRoundState();
    st.rounds.push({ id: 'R-0', name: 'جولة قديمة', from: '2026-12-01', to: '2026-12-14', status: 'closed' });
    st.roundItems = [
      { id: 'RI-1', roundId: 'R-1', studentId: 'S1', studentName: 'أحمد', grade: 'أولى ثانوي', servantId: 'V1', servantName: 'خادم أول', status: 'pending', method: '', note: '' },
      { id: 'RI-2', roundId: 'R-1', studentId: 'S3', studentName: 'مارينا', grade: 'تانية ثانوي', servantId: 'V2', servantName: 'خادمة أولى', status: 'pending', method: '', note: '' },
      { id: 'RI-3', roundId: 'R-0', studentId: 'S2', studentName: 'مينا', grade: 'أولى ثانوي', servantId: 'V1', servantName: 'خادم أول', status: 'visited', method: 'call', note: '' },
    ];
    const rig = roundsRig({ state: st, admin: false, servantId: 'V1' });
    rig.R.render();
    const html = rig.doc.els.rdBody.innerHTML;
    const mine = html.indexOf('أحمد') >= 0;
    const notHis = html.indexOf('مارينا') < 0;
    const openRowLive = /data-rd-mark="RI-1"(?![^>]*disabled)/.test(html);
    /* الجولة المقفولة بتوصل كسطر ملخص: مفيش بند يتعلّم ولا زرار يتداس */
    const closedIsSummary = html.indexOf('جولة قديمة') >= 0 && html.indexOf('data-rd-mark="RI-3"') < 0
      && html.indexOf('جولات خلصت') >= 0;
    return { ok: mine && notHis && openRowLive && closedIsSummary, detail: JSON.stringify({ mine, notHis, openRowLive, closedIsSummary, len: html.length }) };
  });

  await runA('I387', 'the exam list says which exams have not started, which are open today, and which have ended', async () => {
    const rig = examsRig({ admin: true });
    const d = (n) => { const x = new Date(Date.now() + n * 864e5); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
    rig.sb.KTData.state.settings.exams = [
      { id: 'E-PAST', title: 'امتحان فات', opensOn: d(-10), closesOn: d(-3), questions: [{ text: 'س', type: 'tf', options: ['صح', 'غلط'], correct: 0 }], durationMin: 10 },
      { id: 'E-NOW', title: 'امتحان شغال', opensOn: d(-1), closesOn: d(1), questions: [{ text: 'س', type: 'tf', options: ['صح', 'غلط'], correct: 0 }], durationMin: 10 },
      { id: 'E-NEXT', title: 'امتحان جاي', opensOn: d(3), closesOn: d(5), questions: [{ text: 'س', type: 'tf', options: ['صح', 'غلط'], correct: 0 }], durationMin: 10 },
    ];
    rig.UI.open();
    const html = rig.doc.els.exmBody.innerHTML;
    const row = id => { const i = html.indexOf('data-edit="' + id + '"'); return i < 0 ? '' : html.slice(Math.max(0, i - 700), i); };
    const past = row('E-PAST'), now = row('E-NOW'), next = row('E-NEXT');
    const ok = /انتهى/.test(past) && /مفتوح/.test(now) && /لم يبدأ/.test(next)
      && !/مفتوح/.test(past) && !/لم يبدأ/.test(now);
    return { ok, detail: JSON.stringify({ past: (past.match(/chip[^>]*>([^<]*)/g) || []).slice(-1), now: (now.match(/chip[^>]*>([^<]*)/g) || []).slice(-1), next: (next.match(/chip[^>]*>([^<]*)/g) || []).slice(-1) }) };
  });

  /* ---------------------------------------------------------------- EXPORT PREVIEW */

  await runA('I381', 'a report preview renders every page into the dialog and downloads nothing until the user exports', async () => {
    const doc = makeDoc();
    const downloads = [], toasts = [];
    const pages = [makeEl('c1'), makeEl('c2'), makeEl('c3')];
    const sb = makeSandbox({
      document: doc,
      DecompressionStream: function () {},
      toast: m => toasts.push(m),
      downloadBlob: (blob, name) => downloads.push(name),
      previewState: null,   /* الحالة اللي meetings-ui بيكتب فيها؛ في الصفحة معرّفة في app.js */
    });
    sb.PlanPDF = {
      renderCanvases: async (layout, scale) => { sb.__rendered = { layout, scale }; return pages.map(p => p); },
      COLORS: {}, PAGE_W: 595.28, PAGE_H: 841.89,
    };
    load(sb, 'meetings-ui.js');
    const layout = { pages: [{ bg: [], fg: [], texts: [] }, { bg: [], fg: [], texts: [] }, { bg: [], fg: [], texts: [] }] };
    const name = 'تقرير-جولة.pdf';
    await sb.KTMeetingsUI.showPdfPreview('تقرير جولة', () => ({ layout, bytes: new Uint8Array([1, 2, 3]), name, blob: new Blob([new Uint8Array([1])]) }));
    const box = doc.els.previewPages;
    const previewed = downloads.length === 0
      && doc.els.previewDialog.open === true
      && doc.els.previewTitle.textContent === 'تقرير جولة'
      && box.children.length === 3
      && doc.els.previewShare.hidden === true;
    /* الاتجاه التاني: زر الطباعة يتخفي للكارنيهات (بتروح المطبعة كملف) */
    await sb.KTMeetingsUI.showPdfPreview('كارنيهات', () => ({ layout, bytes: new Uint8Array([1]), name: 'c.pdf', blob: new Blob([new Uint8Array([1])]) }), { noPrint: true });
    const noPrint = doc.els.previewPrint.hidden === true && doc.els.previewPrint.style.display === 'none';
    return { ok: previewed && noPrint, detail: JSON.stringify({ previewed, downloads, children: box.children.length, dialogOpen: doc.els.previewDialog.open, noPrint, scale: sb.__rendered && sb.__rendered.scale, toasts }) };
  });

  await runA('I385', 'the round report the PDF prints is the round report the screen shows, servant by servant and in the same order', async () => {
    const st = baseRoundState();
    st.roundItems = [
      { id: '1', roundId: 'R-1', studentId: 'S1', studentName: 'أحمد', servantId: 'V1', servantName: 'خادم أول', status: 'visited', note: 'ملاحظة', at: '2026-12-24T09:00:00.000Z' },
      { id: '2', roundId: 'R-1', studentId: 'S2', studentName: 'مينا', servantId: 'V1', servantName: 'خادم أول', status: 'unreachable', reason: 'noanswer', at: '2026-12-24T10:00:00.000Z' },
      { id: '3', roundId: 'R-1', studentId: 'S3', studentName: 'مارينا', servantId: 'V2', servantName: 'خادمة أولى', status: 'pending' },
      { id: '4', roundId: 'R-1', studentId: 'S4', studentName: 'كيرلس', servantId: 'V2', servantName: 'خادمة أولى', status: 'visited', note: 'اتصلت', at: '2026-12-24T08:00:00.000Z' },
      { id: '5', roundId: 'R-1', studentId: 'S5', studentName: 'بطرس', servantId: 'V2', servantName: 'خادمة أولى', status: 'visited', at: '2026-12-24T07:00:00.000Z' },
    ];
    const rig = roundsRig({ state: st });
    const screen = rig.R.reportData(st.rounds[0]);
    const sb2 = makeSandbox({});
    sb2.KTData = { state: st };
    load(sb2, 'reports-pdf.js');
    const pdf = sb2.KTReportsPDF.roundReportData('R-1');
    const pick = rows => rows.map(x => [x.name, x.total, x.visited, x.unreachable, x.pending, x.notes, x.rate, x.finishedAt]);
    const sameRows = JSON.stringify(pick(screen.rows)) === JSON.stringify(pick(pdf.rows));
    const sameTotals = ['total', 'visited', 'unreachable', 'pending', 'notes', 'rate'].every(k => screen.c[k] === pdf.c[k]);
    return { ok: sameRows && sameTotals, detail: JSON.stringify({ sameRows, sameTotals, screen: pick(screen.rows), pdf: pick(pdf.rows), sc: screen.c, pc: pdf.c }) };
  });

  await runA('I388', 'twenty-three cards print as three sheets whose backs pair one to one with their fronts', async () => {
    const MM = 2.834645669, CARD_W = 85.6 * MM, CARD_H = 53.98 * MM;
    const kit = {
      A: { logo: { w: 100, h: 40 } },
      newPage() { return { bg: [], fg: [], texts: [] }; },
      rect(arr, x, y, w, h, fill, stroke, lw) { arr.push({ x, y, w, h, fill, stroke, lw }); },
      addText(pg, str, o) { pg.texts.push(Object.assign({ str }, o)); },
      measure(str, font, size) { return String(str).length * size * 0.5; },
      wrapText(str) { return [String(str)]; },
    };
    const PlanPDF = { kit, COLORS: { navy: '#0D2147', gold: '#C9973A', goldDark: '#8A6212', muted: '#5C677A' }, PAGE_W: 595.28, PAGE_H: 841.89 };
    const sb = makeSandbox({ PlanPDF });
    load(sb, 'cards-render.js');
    const R = sb.KTCardsRender;
    const matrix = () => { const rows = []; for (let i = 0; i < 21; i++) rows.push(Array.from({ length: 21 }, (_, j) => (i + j) % 3 === 0 ? 1 : 0)); return rows; };
    const api = R.make({ k: kit, C: PlanPDF.COLORS, PW: PlanPDF.PAGE_W, PH: PlanPDF.PAGE_H, matrix, payload: st => R.payloadFor(st, 'https://app.test/'), PlanPDF });
    const students = Array.from({ length: 23 }, (_, i) => ({ id: 'S' + (100 + i), name: 'مخدوم ' + (i + 1), grade: 'أولى ثانوي', examToken: 'Tok' + String(i).padStart(2, '0') + 'AbCdEfGhIjKl' }));
    const layout = api.cardsSheet(students, {});
    const pages = layout.pages;
    const cardsOf = pg => pg.bg.filter(r => Math.abs(r.w - (CARD_W + 5)) < 0.01 && Math.abs(r.h - (CARD_H + 5)) < 0.01);
    const sixPages = pages.length === 6;
    const pairs = [0, 2, 4].every(i => cardsOf(pages[i]).length === cardsOf(pages[i + 1]).length);
    const counts = [0, 2, 4].map(i => cardsOf(pages[i]).length);
    const total = cardsOf(pages[0]).length + cardsOf(pages[2]).length + cardsOf(pages[4]).length;
    const mirrored = [0, 2, 4].every(i => cardsOf(pages[i]).every((c, k) => {
      const b = cardsOf(pages[i + 1])[k];
      return b && Math.abs((b.x + b.w / 2) - (595.28 - (c.x + c.w / 2))) < 0.02;
    }));
    return { ok: sixPages && pairs && total === 23 && mirrored, detail: JSON.stringify({ pages: pages.length, counts, total, pairs, mirrored }) };
  });

  return r;
}
