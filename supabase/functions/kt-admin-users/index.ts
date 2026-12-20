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
import {
  isAdminProfile, isServantProfile, isTestServant, rateLimited, validateCreate, validateDisable,
} from "./rules.js";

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
  /* الدور من صف kt_profiles بس — أي دور في جسم الطلب بيتشال في validateCreate. */
  if (!isAdminProfile(prof)) return { error: ["الأمين بس اللي يقدر يدير حسابات الخدام.", 403] };
  return { uid, email: prof.email };
}

/* بترجّع نجاح الكتابة. السجل هو عدّاد حد المعدل كمان، فلو الكتابة فشلت
   مينفعش نكمّل: حساب جديد من غير صف سجل = إنشاء بلا حد وبلا أثر. */
async function audit(action: string, byUid: string, byEmail: string, extra: Record<string, unknown>): Promise<boolean> {
  const id = "acct-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  const { error } = await db.from("kt_auditlog").insert([{
    id,
    data: { kind: "account", action, byUid, by: byEmail, at: new Date().toISOString(), ...extra },
  }]);
  if (error) console.error("kt_auditlog insert failed:", action, error.message);
  return !error;
}

/* عدد الإنشاءات في آخر ساعة. لو الاستعلام نفسه فشل بنرجّع خطأ — مش صفر:
   عدّاد مش قادر نقراه معناه حد معدل مفتوح، وده أسوأ من رفض الطلب. */
async function createsInLastHour(uid: string): Promise<{ count: number; error: boolean }> {
  const since = new Date(Date.now() - 3600_000).toISOString();
  const { count, error } = await db.from("kt_auditlog")
    .select("id", { count: "exact", head: true })
    .filter("data->>action", "eq", "account-create")
    .filter("data->>byUid", "eq", uid)
    .gte("updated_at", since);
  if (error) { console.error("rate-limit count failed:", error.message); return { count: 0, error: true }; }
  return { count: count || 0, error: false };
}

async function create(body: any, uid: string, byEmail: string) {
  const v = validateCreate(body);
  if (!v.ok) return json({ error: v.error }, v.status);
  const { email, password, servantId } = v;

  const { data: servant } = await db.from("kt_servants").select("id,data").eq("id", servantId).maybeSingle();
  if (!servant) return json({ error: "الخادم ده مش موجود في قائمة الخدام." }, 404);
  /* نفس تعريف kt__is_test: البادئة أو data._test — مش البادئة لوحدها. */
  if (isTestServant(servantId, servant.data)) return json({ error: "خادم الاختبار ما يتعملهوش حساب حقيقي." }, 400);

  const { data: byServant } = await db.from("kt_profiles").select("user_id").eq("servant_id", servantId).maybeSingle();
  if (byServant) return json({ error: "الخادم ده عنده حساب بالفعل. افصله الأول لو عايز تغيّره." }, 409);

  const { data: emailTaken } = await db.from("kt_profiles").select("user_id").eq("email", email).maybeSingle();
  if (emailTaken) return json({ error: "الإيميل ده مستخدم بالفعل." }, 409);

  const meter = await createsInLastHour(uid);
  if (meter.error) return json({ error: "مقدرناش نتأكد من حد المعدل. جرّب تاني بعد شوية." }, 503);
  const used = meter.count;
  if (rateLimited(used)) {
    return json({ error: `عملت ${used} حسابات في آخر ساعة. استنى شوية وجرب تاني.` }, 429);
  }

  const { data: made, error: mkErr } = await db.auth.admin.createUser({
    email, password, email_confirm: true,
  });
  if (mkErr || !made || !made.user) {
    const msg = String(mkErr && mkErr.message || "");
    if (/already|exists|registered/i.test(msg)) return json({ error: "الإيميل ده مستخدم بالفعل." }, 409);
    console.error("auth.admin.createUser failed:", msg);
    return json({ error: "مقدرناش نعمل الحساب. جرّب تاني، ولو اتكرر بلّغ الدعم." }, 502);
  }

  const name = (servant.data && servant.data.name) || email;
  const { error: prErr } = await db.from("kt_profiles").insert([{
    user_id: made.user.id, email, role: "servant", servant_id: servantId, display_name: name, active: true,
  }]);
  if (prErr) {
    /* مفيش حالة نص-half: الحساب اللي اتعمل بيتشال تاني قبل ما نرجع خطأ. */
    console.error("kt_profiles insert failed:", prErr.message);
    const { error: delErr } = await db.auth.admin.deleteUser(made.user.id);
    if (delErr) {
      console.error("cleanup deleteUser failed:", delErr.message);
      await audit("account-create-orphan", uid, byEmail, { email, servantId, userId: made.user.id, reason: prErr.message });
      return json({ error: "الحساب اتعمل بس مش مربوط. اتسجل في السجل — محتاج يتشال بالإيد.", userId: made.user.id }, 500);
    }
    return json({ error: "مقدرناش نكمل، ومفيش حاجة اتغيرت. جرّب تاني." }, 500);
  }

  const logged = await audit("account-create", uid, byEmail, { email, servantId, userId: made.user.id });
  if (!logged) {
    /* مفيش صف سجل: بنرجّع كل حاجة زي ما كانت بدل حساب بلا أثر وبلا عدّاد. */
    const { error: profDel } = await db.from("kt_profiles").delete().eq("user_id", made.user.id);
    const { error: userDel } = await db.auth.admin.deleteUser(made.user.id);
    if (profDel || userDel) console.error("rollback after audit failure failed:", profDel && profDel.message, userDel && userDel.message);
    return json({ error: "مقدرناش نسجّل العملية، فالحساب ما اتعملش. جرّب تاني." }, 500);
  }
  return json({ ok: true, userId: made.user.id, email, servantId, name });
}

async function disable(body: any, uid: string, byEmail: string) {
  const v = validateDisable(body, uid);
  if (!v.ok) return json({ error: v.error }, v.status);
  const userId = v.userId;
  const { data: prof } = await db.from("kt_profiles").select("user_id,email,role,servant_id").eq("user_id", userId).maybeSingle();
  if (!prof) return json({ error: "الحساب ده مش موجود." }, 404);
  if (!isServantProfile(prof)) return json({ error: "الأمين ما يتعطّلش من هنا." }, 400);
  const { error } = await db.from("kt_profiles").update({ active: false }).eq("user_id", userId);
  if (error) { console.error("kt_profiles update failed:", error.message); return json({ error: "مقدرناش نعطّل الحساب. جرّب تاني." }, 500); }
  const logged = await audit("account-disable", uid, byEmail, { email: prof.email, servantId: prof.servant_id, userId });
  if (!logged) {
    const { error: backErr } = await db.from("kt_profiles").update({ active: true }).eq("user_id", userId);
    if (backErr) console.error("restore after audit failure failed:", backErr.message);
    return json({ error: "مقدرناش نسجّل العملية، فالحساب رجع زي ما كان. جرّب تاني." }, 500);
  }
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
    console.error("kt-admin-users unhandled:", String((e as Error)?.message || e));
    return json({ error: "حصل خطأ غير متوقع. جرّب تاني." }, 500);
  }
});
