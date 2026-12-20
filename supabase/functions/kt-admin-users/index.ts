// Edge Function: kt-admin-users  (verify_jwt = true)
//
// أمين الخدمة يعمل حساب خادم من جوه التطبيق (إيميل + كلمة سر) بدل ما يتعمل واحد واحد
// من لوحة Supabase. الدالة دي هي اللي بتكلم Auth Admin API، والمفتاح اللي بيسمح بكده
// (SUPABASE_SERVICE_ROLE_KEY) بيتحقن جوه بيئة الدالة من Supabase نفسها: مش في الريبو،
// مش في Vercel، ومش في المتصفح.
//
// مين يقدر يناديها: صاحب توكن تسجيل دخول حقيقي، والسيرفر بيقرا دوره من kt_profiles.
// الدور اللي بييجي في جسم الطلب بيتجاهل تمامًا، ومفتاح anon مرفوض (توكنه دوره anon مش authenticated).
//
// actions:
//   { action: "create",  email, password, servantId }  -> auth user + kt_profiles row (role=servant)
//   { action: "disable", userId }                      -> kt_profiles.active = false (servant only)
//
// كل إنشاء أو تعطيل بيتسجل صف في kt_auditlog، والإنشاء محدود بـ 10 في الساعة لكل أمين.

import { createClient } from "npm:@supabase/supabase-js@2";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

const db = createClient(SB_URL, SERVICE_KEY, { auth: { persistSession: false } });

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "access-control-allow-methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...CORS } });

const RATE_LIMIT_PER_HOUR = 10;
const MIN_PASSWORD = 8;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function bearer(req: Request): string {
  return (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
}

function jwtRole(token: string): string {
  try {
    const p = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return String(p.role || "");
  } catch { return ""; }
}

/* مين اللي بينادي: توكن حقيقي + صف في kt_profiles بدور admin. */
async function caller(req: Request): Promise<{ uid?: string; email?: string; error?: [string, number] }> {
  const token = bearer(req);
  if (!token) return { error: ["مفيش تسجيل دخول.", 401] };
  if (jwtRole(token) !== "authenticated") return { error: ["الطلب لازم يكون من حساب مستخدم مسجّل، مش المفتاح العام.", 401] };
  const asUser = createClient(SB_URL, ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false },
  });
  const { data, error } = await asUser.auth.getUser(token);
  if (error || !data || !data.user) return { error: ["انتهت الجلسة. سجّل دخولك من جديد.", 401] };
  const uid = data.user.id;
  const { data: prof } = await db.from("kt_profiles")
    .select("user_id,email,role,active").eq("user_id", uid).maybeSingle();
  if (!prof || prof.active === false) return { error: ["الحساب مش مفعّل.", 403] };
  if (prof.role !== "admin") return { error: ["الأمين بس اللي يقدر يدير حسابات الخدام.", 403] };
  return { uid, email: prof.email };
}

async function audit(action: string, byUid: string, byEmail: string, extra: Record<string, unknown>) {
  const id = "acct-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  await db.from("kt_auditlog").insert([{
    id,
    data: { kind: "account", action, byUid, by: byEmail, at: new Date().toISOString(), ...extra },
  }]);
}

async function recentCreates(uid: string): Promise<number> {
  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count } = await db.from("kt_auditlog")
    .select("id", { count: "exact", head: true })
    .filter("data->>action", "eq", "account-create")
    .filter("data->>byUid", "eq", uid)
    .gte("updated_at", since);
  return count || 0;
}

async function create(body: any, uid: string, byEmail: string) {
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  const servantId = String(body.servantId || "").trim();

  if (!EMAIL_RE.test(email)) return json({ error: "اكتب إيميل صحيح." }, 400);
  if (password.length < MIN_PASSWORD || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return json({ error: `كلمة السر لازم ${MIN_PASSWORD} حروف على الأقل وفيها حرف ورقم.` }, 400);
  }
  if (!servantId) return json({ error: "اختار الخادم الأول." }, 400);
  if (servantId.startsWith("test-")) return json({ error: "خادم الاختبار ما يتعملهوش حساب حقيقي." }, 400);

  const { data: servant } = await db.from("kt_servants").select("id,data").eq("id", servantId).maybeSingle();
  if (!servant) return json({ error: "الخادم ده مش موجود في قائمة الخدام." }, 404);

  const { data: byServant } = await db.from("kt_profiles").select("user_id").eq("servant_id", servantId).maybeSingle();
  if (byServant) return json({ error: "الخادم ده عنده حساب بالفعل. افصله الأول لو عايز تغيّره." }, 409);

  const { data: emailTaken } = await db.from("kt_profiles").select("user_id").eq("email", email).maybeSingle();
  if (emailTaken) return json({ error: "الإيميل ده مستخدم بالفعل." }, 409);

  const used = await recentCreates(uid);
  if (used >= RATE_LIMIT_PER_HOUR) {
    return json({ error: `عملت ${used} حسابات في آخر ساعة. استنى شوية وجرب تاني.` }, 429);
  }

  const { data: made, error: mkErr } = await db.auth.admin.createUser({
    email, password, email_confirm: true,
  });
  if (mkErr || !made || !made.user) {
    const msg = String(mkErr && mkErr.message || "");
    if (/already|exists|registered/i.test(msg)) return json({ error: "الإيميل ده مستخدم بالفعل." }, 409);
    return json({ error: "مقدرناش نعمل الحساب: " + (msg || "سبب غير معروف") }, 502);
  }

  const name = (servant.data && servant.data.name) || email;
  const { error: prErr } = await db.from("kt_profiles").insert([{
    user_id: made.user.id, email, role: "servant", servant_id: servantId, display_name: name, active: true,
  }]);
  if (prErr) {
    /* مفيش حالة نص-half: الحساب اللي اتعمل بيتشال تاني قبل ما نرجع خطأ. */
    const { error: delErr } = await db.auth.admin.deleteUser(made.user.id);
    if (delErr) {
      await audit("account-create-orphan", uid, byEmail, { email, servantId, userId: made.user.id, reason: prErr.message });
      return json({ error: "الحساب اتعمل بس مش مربوط. اتسجل في السجل — محتاج يتشال بالإيد.", userId: made.user.id }, 500);
    }
    return json({ error: "مقدرناش نكمل، مفيش حاجة اتغيرت. (" + prErr.message + ")" }, 500);
  }

  await audit("account-create", uid, byEmail, { email, servantId, userId: made.user.id });
  return json({ ok: true, userId: made.user.id, email, servantId, name });
}

async function disable(body: any, uid: string, byEmail: string) {
  const userId = String(body.userId || "").trim();
  if (!userId) return json({ error: "مفيش حساب محدد." }, 400);
  if (userId === uid) return json({ error: "مش هتقدر تعطّل حسابك انت." }, 400);
  const { data: prof } = await db.from("kt_profiles").select("user_id,email,role,servant_id").eq("user_id", userId).maybeSingle();
  if (!prof) return json({ error: "الحساب ده مش موجود." }, 404);
  if (prof.role !== "servant") return json({ error: "الأمين ما يتعطّلش من هنا." }, 400);
  const { error } = await db.from("kt_profiles").update({ active: false }).eq("user_id", userId);
  if (error) return json({ error: "مقدرناش نعطّل الحساب: " + error.message }, 500);
  await audit("account-disable", uid, byEmail, { email: prof.email, servantId: prof.servant_id, userId });
  return json({ ok: true, userId });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return json({ ok: true });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let body: any = {};
  try { body = await req.json(); } catch { /* ignore */ }

  const who = await caller(req);
  if (who.error) return json({ error: who.error[0] }, who.error[1]);

  try {
    switch (String(body.action || "")) {
      case "create": return await create(body, who.uid!, who.email!);
      case "disable": return await disable(body, who.uid!, who.email!);
      default: return json({ error: "action غير معروف." }, 400);
    }
  } catch (e) {
    return json({ error: "حصل خطأ غير متوقع: " + String((e as Error)?.message || e) }, 500);
  }
});
