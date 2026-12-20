/* خدمة ثانوي — توليد كارنيهات PDF على السيرفر (api/cards.js)
 *
 * الرسم نفسه اللي في المتصفح: cards-render.js + pdf.js + pdf-assets.js + qr-gen.js
 * بيتحمّلوا هنا زي ما هما، فالورقة اللي المستخدم بينزّلها من السيرفر مطابقة
 * للمعاينة بالظبط: كارنيه 85.6 × 53.98 مم، ورقة A4، علامات قص، والضهر ورا الوش.
 *
 * الحماية: مفتاح الخادم مش مستخدم في القراءة. النداء بيمشي بتوكن المستخدم،
 * وkt_me هي اللي بتقول دوره، وkt_students بتقرأ تحت RLS بتاعته — يعني خادم
 * عادي ما يقدرش يسحب كارنيهات حد تاني.
 */
const fs = require('fs');
const path = require('path');

const SITE = 'https://khedmet-thanawy-cloud.vercel.app';
const SUPABASE = 'https://ljucxyyfyuyybrlvhawm.supabase.co';
const ANON = 'sb_publishable_AjJwatlsgxhecL9mRQemHg_ppcbrwx_';
/* سقف واحد معلن، ومفيش قص صامت: فوق السقف النداء بيترفض برسالة فيها العدد
   واللي يعمله، والشاشة بترفض قبله بنفس الرسالة — فالمعاينة والملف ما يختلفوش أبدًا. */
const MAX_CARDS = 200;

let cache = null;

function loadAssets() {
  const read = f => fs.readFileSync(path.join(process.cwd(), f), 'utf8');
  /* pdf-assets.js بيعرّف PDF_ASSETS كـ const على مستوى السكربت، فبنقراه بالاسم */
  const assetsSrc = read('pdf-assets.js');
  const PDF_ASSETS = new Function(assetsSrc + '\n;return PDF_ASSETS;')();
  new Function(read('pdf.js'))();
  /* qr-gen.js بيعرّف qrcode كـ var على مستوى السكربت، فبنرجّعه من نفس النطاق */
  const qrcodeLib = new Function(read('qr-gen.js') + '\n;return typeof qrcode !== \'undefined\' ? qrcode : null;')();
  new Function(read('cards-render.js'))();
  const PlanPDF = globalThis.PlanPDF;
  const qrcode = qrcodeLib || globalThis.qrcode;
  const KTCardsRender = globalThis.KTCardsRender;
  if (!PlanPDF || !qrcode || !KTCardsRender) throw new Error('render modules missing');
  const set = PlanPDF.setAssets(PDF_ASSETS);
  return { PlanPDF, qrcode, KTCardsRender, ready: Promise.resolve(set) };
}

function matrixOf(qrcode, text) {
  const q = qrcode(0, 'M');
  q.addData(text, 'Byte');
  q.make();
  const n = q.getModuleCount();
  const rows = [];
  for (let r = 0; r < n; r++) {
    const row = [];
    for (let c = 0; c < n; c++) row.push(q.isDark(r, c));
    rows.push(row);
  }
  return rows;
}

async function sb(pathname, token, init) {
  const r = await fetch(SUPABASE + pathname, {
    ...init,
    headers: {
      apikey: ANON,
      Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json',
      ...(init && init.headers ? init.headers : {}),
    },
  });
  const text = await r.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch (_) { body = text; }
  return { status: r.status, body };
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST only' });
  const auth = String(req.headers.authorization || '');
  if (!/^Bearer\s+\S+$/.test(auth)) return res.status(401).json({ error: 'محتاج تسجيل دخول.' });
  const token = auth.replace(/^Bearer\s+/, '').trim();

  let ids = [], mirror = true;
  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body) : (req.body || {});
    ids = Array.isArray(body.ids) ? body.ids.map(String) : [];
    /* نفس اختيار المستخدم في الشاشة: الخيار اللي في الواجهة لازم يوصل للسيرفر،
       وإلا الملف المطبوع يختلف عن المعاينة على الورق. */
    if (body.mirror === false) mirror = false;
  } catch (_) { ids = []; }
  const rawCount = ids.length;
  ids = ids.filter(id => /^[A-Za-z0-9_-]{1,64}$/.test(id));
  if (ids.length !== rawCount) {
    return res.status(400).json({ error: 'في ' + (rawCount - ids.length) + ' مخدوم برقم غير صالح. أعد اختيارهم من الشاشة.' });
  }
  if (!ids.length) return res.status(400).json({ error: 'اختار مخدوم واحد على الأقل.' });
  if (ids.length > MAX_CARDS) {
    return res.status(400).json({
      error: 'اختارت ' + ids.length + ' مخدوم — الحد الأقصى ' + MAX_CARDS + ' في المرة الواحدة. اطبعهم على دفعتين: اختار ' + MAX_CARDS + ' الأول، وبعدين الباقي.',
      count: ids.length, max: MAX_CARDS,
    });
  }

  /* الدور من السيرفر، مش من أي حاجة العميل بيقولها */
  const me = await sb('/rest/v1/rpc/kt_me', token, { method: 'POST', body: '{}' });
  const row = Array.isArray(me.body) ? me.body[0] : me.body;
  if (me.status !== 200 || !row) return res.status(401).json({ error: 'الجلسة انتهت. سجّل دخولك تاني.' });
  if (row.role !== 'admin') return res.status(403).json({ error: 'كارنيهات PDF لأمين الخدمة بس.' });

  const q = '/rest/v1/kt_students?select=id,data&id=in.(' + ids.join(',') + ')';
  const got = await sb(q, token, { method: 'GET' });
  if (got.status !== 200 || !Array.isArray(got.body)) return res.status(502).json({ error: 'مقدرناش نقرا بيانات المخدومين.' });

  /* الترتيب ترتيب الاختيار نفسه (ids)، مش ترتيب ما رجع من قاعدة البيانات:
     الصفوف في الملف لازم تكون بنفس ترتيب المعاينة. */
  const byId = new Map(got.body.map(r => [String(r.id), r]));
  const students = ids.map(id => {
    const r = byId.get(id); if (!r) return null;
    const d = r.data || {};
    return { id: r.id, name: d.name || '', grade: d.grade || '', education: d.education || '', examToken: d.examToken || '' };
  }).filter(Boolean);
  if (!students.length) return res.status(404).json({ error: 'مفيش مخدومين مطابقين.' });
  /* مفيش قص صامت: المخدوم اللي من غير اسم بيترفض بالاسم والعدد، ما بيختفيش من الملف
     ويسيب المستخدم فاكر إنه اتنزل. (كان بيتمسح بالسكوت قبل كده) */
  const nameless = students.filter(s => !String(s.name).trim()).length;
  if (nameless) {
    return res.status(400).json({ error: 'في ' + nameless + ' مخدوم من غير اسم، مش هينفع يتعمل لهم كارنيه. اكتب اسمهم الأول أو شيلهم من الاختيار.' });
  }

  try {
    if (!cache) cache = loadAssets();
    await cache.ready;
    const { PlanPDF, qrcode, KTCardsRender } = cache;
    const api = KTCardsRender.make({
      k: PlanPDF.kit,
      C: PlanPDF.COLORS,
      PW: PlanPDF.PAGE_W,
      PH: PlanPDF.PAGE_H,
      matrix: text => matrixOf(qrcode, text),
      payload: s => {
        const t = s && s.examToken;
        return t ? new URL('student.html#t=' + t, SITE + '/').href : 'KT:' + (s && s.id);
      },
      PlanPDF,
    });
    const out = api.bytes(students, { mirror });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="khedmet-cards.pdf"');
    res.setHeader('Cache-Control', 'no-store');
    return res.status(200).send(Buffer.from(out.bytes));
  } catch (e) {
    console.error('cards render failed:', e && e.message);
    return res.status(500).json({ error: 'تعذر تجهيز الكارنيهات. جرّب تاني.' });
  }
};
