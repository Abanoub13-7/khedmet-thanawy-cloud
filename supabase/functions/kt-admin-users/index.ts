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
//   { action: "invite",  email, servantId }            -> invite + kt_profiles row (role=servant)
//   { action: "disable", userId }                      -> kt_profiles.active = false (servant only)
//   { action: "enable",  userId }                      -> active = true + unban (servant only)
//
// مفيش مسار كلمة سر من الأمين: الخادم هو اللي بيحددها من لينك الدعوة.
//
// كل إنشاء أو تعطيل بيتسجل صف في kt_auditlog، والإنشاء محدود بـ 10 في الساعة لكل أمين.

import { createClient } from "npm:@supabase/supabase-js@2";
import {
  corsOrigin, isActiveServant, isAdminProfile, isServantProfile, isTestServant,
  validateDisable, validateInvite, RATE_LIMIT_PER_HOUR,
  MAX_ADMINS, canCreateAdmin, canRemoveAccount, validateCreateAdmin, validateRemove,
  canManageAccounts,
} from "./rules.js";

const SB_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY")!;

const db = createClient(SB_URL, SERVICE_KEY, { auth: { persistSession: false } });

/* CORS: أصل التطبيق بس (الإنتاج ومعايناته). مفيش "*" — أي أصل تاني مبيدخلوش
   هيدر السماح، فالمتصفح يمنع قراءة الرد. */
type Reply = (body: unknown, status?: number) => Response;
function replier(req: Request): Reply {
  const origin = corsOrigin(req.headers.get("origin"));
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "vary": "Origin",
    "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
    "access-control-allow-methods": "POST, OPTIONS",
  };
  if (origin) headers["access-control-allow-origin"] = origin;
  return (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });
}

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
    .select("user_id,email,role,active,can_manage_accounts").eq("user_id", uid).maybeSingle();
  if (!prof || prof.active === false) return { error: ["الحساب مش مفعّل.", 403] };
  /* الدور من صف kt_profiles بس — أي دور في جسم الطلب بيتشال في validateCreate. */
  if (!isAdminProfile(prof)) return { error: ["الأمين بس اللي يقدر يدير حسابات الخدام.", 403] };
  /* صلاحية إدارة الحسابات: أمين من غيرها ما يقدرش يعمل أي عملية حساب — كل الأكشنز
     هنا عمليات حساب، فالفحص في المكان الواحد ده بيغطيها كلها. */
  if (!canManageAccounts(prof)) return { error: ["إدارة الحسابات مش متاحة لحسابك.", 403] };
  return { uid, email: prof.email };
}

/* بترجّع نجاح الكتابة. السجل هو عدّاد حد المعدل كمان، فلو الكتابة فشلت
   مينفعش نكمّل: حساب جديد من غير صف سجل = إنشاء بلا حد وبلا أثر. */
async function audit(action: string, byUid: string, byEmail: string, extra: Record<string, unknown>): Promise<boolean> {
  const id = "acct-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  /* المعرّف جوه data كمان: kt_pull بيرجّع data بس، والعميل بيرفض صف من غير id.
     العمود لوحده مش كفاية (ده اللي قفل التطبيق يوم 20 ديسمبر). */
  const { error } = await db.from("kt_auditlog").insert([{
    id,
    data: { id, kind: "account", action, byUid, by: byEmail, at: new Date().toISOString(), ...extra },
  }]);
  if (error) console.error("kt_auditlog insert failed:", action, error.message);
  return !error;
}

/* حد المعدل: عدّاد في kt_admin_rate بجدول الأمين ما يقدرش يمسحه (kt__apply
   مش بيمر عليه)، وkt_admin_rate_take بتعمل upsert واحد ذرّي بيرجّع العدد
   داخل الساعة — فالطلبات المتوازية بتتصفّ على قفل الصف. -1 يعني فوق الحد،
   وأي فشل في الاستدعاء بيرجع خطأ (fail closed) مش صفر. */
async function takeRateSlot(uid: string): Promise<{ used: number; limited: boolean; error: boolean }> {
  const { data, error } = await db.rpc("kt_admin_rate_take", { p_uid: uid, p_limit: RATE_LIMIT_PER_HOUR });
  if (error) { console.error("kt_admin_rate_take failed:", error.message); return { used: 0, limited: false, error: true }; }
  const n = Number(data);
  if (!Number.isFinite(n)) { console.error("kt_admin_rate_take returned", data); return { used: 0, limited: false, error: true }; }
  return { used: n < 0 ? RATE_LIMIT_PER_HOUR + 1 : n, limited: n < 0, error: false };
}

/* الفحوصات المشتركة بين الإنشاء والدعوة: الخادم موجود ومش اختبار وفعّال،
   ومفيش حساب له ولا إيميل مستخدم، وحد المعدل. أي رفض بيرجع الرد جاهز. */
async function preflight(email: string, servantId: string, uid: string, json: Reply):
  Promise<{ error?: Response; name?: string }> {
  const { data: servant } = await db.from("kt_servants").select("id,data").eq("id", servantId).maybeSingle();
  if (!servant) return { error: json({ error: "الخادم ده مش موجود في قائمة الخدام." }, 404) };
  /* نفس تعريف kt__is_test: البادئة أو data._test — مش البادئة لوحدها. */
  if (isTestServant(servantId, servant.data)) return { error: json({ error: "خادم الاختبار ما يتعملهوش حساب حقيقي." }, 400) };
  if (!isActiveServant(servant)) return { error: json({ error: "الخادم ده موقوف في قائمة الخدام." }, 400) };

  const { data: byServant } = await db.from("kt_profiles").select("user_id").eq("servant_id", servantId).maybeSingle();
  if (byServant) return { error: json({ error: "الخادم ده عنده حساب بالفعل. افصله الأول لو عايز تغيّره." }, 409) };

  const { data: emailTaken } = await db.from("kt_profiles").select("user_id").eq("email", email).maybeSingle();
  if (emailTaken) return { error: json({ error: "الإيميل ده مستخدم بالفعل." }, 409) };

  const meter = await takeRateSlot(uid);
  if (meter.error) return { error: json({ error: "مقدرناش نتأكد من حد المعدل. جرّب تاني بعد شوية." }, 503) };
  if (meter.limited) return { error: json({ error: "وصلت لحد إنشاء الحسابات في الساعة. استنى شوية وجرب تاني." }, 429) };

  return { name: (servant.data && servant.data.name) || email };
}

/* صف البروفايل + التنظيف. بيرجّع رد خطأ جاهز، أو null لما ينجح. */
async function attachProfile(userId: string, email: string, servantId: string, name: string, uid: string, byEmail: string, json: Reply): Promise<Response | null> {
  const { error: prErr } = await db.from("kt_profiles").insert([{
    user_id: userId, email, role: "servant", servant_id: servantId, display_name: name, active: true,
  }]);
  if (!prErr) return null;
  /* مفيش حالة نص-half: الحساب اللي اتعمل بيتشال تاني قبل ما نرجع خطأ. */
  console.error("kt_profiles insert failed:", prErr.message);
  const { error: delErr } = await db.auth.admin.deleteUser(userId);
  if (delErr) {
    console.error("cleanup deleteUser failed:", delErr.message);
    await audit("account-create-orphan", uid, byEmail, { email, servantId, userId, reason: prErr.message });
    return json({ error: "الحساب اتعمل بس مش مربوط. اتسجل في السجل — محتاج يتشال بالإيد.", userId }, 500);
  }
  return json({ error: "مقدرناش نكمل، ومفيش حاجة اتغيرت. جرّب تاني." }, 500);
}

/* دعوة: الخادم بياخد إيميل على عنوانه، وبيحدد كلمة سره بنفسه من اللينك —
   الأمين ما بيعرفش كلمة السر، والإيميل بيتأكد إنه بتاعه. */
const INVITE_REDIRECT = "https://khedmet-thanawy-cloud.vercel.app/";

async function invite(body: any, uid: string, byEmail: string, json: Reply) {
  const v = validateInvite(body);
  if (!v.ok) return json({ error: v.error }, v.status);
  const email = String(v.email || ""), servantId = String(v.servantId || "");

  const pre = await preflight(email, servantId, uid, json);
  if (pre.error) return pre.error;

  const { data: made, error: invErr } = await db.auth.admin.inviteUserByEmail(email, { redirectTo: INVITE_REDIRECT });
  if (invErr || !made || !made.user) {
    const msg = String(invErr && invErr.message || "");
    if (/already|exists|registered/i.test(msg)) return json({ error: "الإيميل ده مستخدم بالفعل." }, 409);
    console.error("inviteUserByEmail failed:", msg);
    return json({ error: "مقدرناش نبعت الدعوة. جرّب تاني، ولو اتكرر بلّغ الدعم." }, 502);
  }

  const name = String(pre.name || email);
  const fail = await attachProfile(made.user.id, email, servantId, name, uid, byEmail, json);
  if (fail) return fail;

  const logged = await audit("account-invite", uid, byEmail, { email, servantId, userId: made.user.id });
  if (!logged) {
    const { error: profDel } = await db.from("kt_profiles").delete().eq("user_id", made.user.id);
    const { error: userDel } = await db.auth.admin.deleteUser(made.user.id);
    if (profDel || userDel) console.error("rollback after audit failure failed:", profDel && profDel.message, userDel && userDel.message);
    return json({ error: "مقدرناش نسجّل العملية، فالدعوة ما اتبعتتش. جرّب تاني." }, 500);
  }
  return json({ ok: true, userId: made.user.id, email, servantId, name, invited: true });
}

/* إعادة إرسال دعوة لحساب لسه ما دخلش ولا مرة (لسه unconfirmed).
   العنوان بيتقرأ من الحساب نفسه — مش من أي إيميل الأمين كتبه بعد كده.
   الحساب اللي اتفعّل خلاص بيترفض: ده مش دوره، ده دور «نسيت كلمة السر». */
async function resend(body: any, uid: string, byEmail: string, json: Reply) {
  const userId = String((body && body.userId) || "").trim();
  if (!/^[0-9a-fA-F-]{36}$/.test(userId)) return json({ error: "الحساب مش محدد صح." }, 400);

  const { data: prof } = await db.from("kt_profiles")
    .select("user_id,email,role,servant_id,active").eq("user_id", userId).maybeSingle();
  if (!prof) return json({ error: "الحساب ده مش موجود." }, 404);
  if (prof.role !== "servant") return json({ error: "إعادة الدعوة للخدام بس." }, 400);
  if (prof.active === false) return json({ error: "الحساب ده موقوف. فعّله الأول وبعدين ابعت الدعوة." }, 400);

  const { data: got, error: getErr } = await db.auth.admin.getUserById(userId);
  if (getErr || !got || !got.user) return json({ error: "مش لاقيين الحساب ده." }, 404);
  const user = got.user as any;
  if (user.email_confirmed_at || user.confirmed_at) {
    return json({ error: "الحساب ده اتفعّل خلاص. لو نسي كلمة السر، استخدم «نسيت كلمة السر»." }, 409);
  }
  const email = String(user.email || "").trim();
  if (!email) return json({ error: "الحساب ده مالوش إيميل." }, 400);

  const meter = await takeRateSlot(uid);
  if (meter.error) return json({ error: "مقدرناش نتأكد من حد المعدل. جرّب تاني بعد شوية." }, 503);
  if (meter.limited) return json({ error: "وصلت لحد إنشاء الحسابات في الساعة. استنى شوية وجرب تاني." }, 429);

  const { error: invErr } = await db.auth.admin.inviteUserByEmail(email, { redirectTo: INVITE_REDIRECT });
  if (invErr) {
    console.error("resend inviteUserByEmail failed:", invErr.message);
    return json({ error: "مقدرناش نبعت الدعوة. جرّب تاني، ولو اتكرر بلّغ الدعم." }, 502);
  }

  /* الإيميل خرج خلاص: لو السجل وقع مش هنقول إن مفيش حاجة حصلت. */
  const logged = await audit("account-resend", uid, byEmail, { email, userId, servantId: prof.servant_id || null });
  if (!logged) {
    console.error("account-resend audit failed for", userId);
    return json({ ok: true, email, userId, resent: true, warning: "الدعوة اتبعتت بس السجل ما اتكتبش." });
  }
  return json({ ok: true, email, userId, resent: true });
}

async function disable(body: any, uid: string, byEmail: string, json: Reply) {
  const v = validateDisable(body, uid);
  if (!v.ok) return json({ error: v.error }, v.status);
  const userId = String(v.userId || "");
  const { data: prof } = await db.from("kt_profiles").select("user_id,email,role,servant_id").eq("user_id", userId).maybeSingle();
  if (!prof) return json({ error: "الحساب ده مش موجود." }, 404);
  if (!isServantProfile(prof)) return json({ error: "الأمين ما يتعطّلش من هنا." }, 400);
  const { error } = await db.from("kt_profiles").update({ active: false }).eq("user_id", userId);
  if (error) { console.error("kt_profiles update failed:", error.message); return json({ error: "مقدرناش نعطّل الحساب. جرّب تاني." }, 500); }
  /* إيقاف الجلسات: GoTrue هنا ماعندهاش مسار logout إداري (POST /admin/users/{id}/logout
     و DELETE /admin/users/{id}/sessions الاتنين 404)، فبنحظر الحساب: مش هيقدر يجدد
     التوكن ولا يدخل من جديد. توكن الوصول اللي في إيده بيفضل صالح لحد انتهاء مدته،
     وده اللي بيقفله شرط active في السياسات والدوال (migration 0005). */
  let sessionRevoked = false;
  const { error: banErr } = await db.auth.admin.updateUserById(userId, { ban_duration: "876000h" });
  if (banErr) console.error("ban after disable failed:", banErr.message);
  else sessionRevoked = true;

  const logged = await audit("account-disable", uid, byEmail, { email: prof.email, servantId: prof.servant_id, userId, sessionRevoked });
  if (!logged) {
    /* مفيش صف سجل: بنرجّع الحساب زي ما كان (بما فيه الحظر) قبل ما نرجع خطأ. */
    const { error: backErr } = await db.from("kt_profiles").update({ active: true }).eq("user_id", userId);
    if (backErr) console.error("restore after audit failure failed:", backErr.message);
    if (sessionRevoked) {
      const { error: unbanErr } = await db.auth.admin.updateUserById(userId, { ban_duration: "none" });
      if (unbanErr) console.error("unban after audit failure failed:", unbanErr.message);
    }
    return json({ error: "مقدرناش نسجّل العملية، فالحساب رجع زي ما كان. جرّب تاني." }, 500);
  }
  return json({ ok: true, userId, sessionRevoked });
}

/* تفعيل حساب موقوف: active = true + رفع الحظر اللي اتحط وقت التعطيل. */
async function enable(body: any, uid: string, byEmail: string, json: Reply) {
  const v = validateDisable(body, uid);
  if (!v.ok) return json({ error: v.error }, v.status);
  const userId = String(v.userId || "");
  const { data: prof } = await db.from("kt_profiles").select("user_id,email,role,servant_id,active").eq("user_id", userId).maybeSingle();
  if (!prof) return json({ error: "الحساب ده مش موجود." }, 404);
  if (!isServantProfile(prof)) return json({ error: "الأمين ما يتفعّلش من هنا." }, 400);

  const { error } = await db.from("kt_profiles").update({ active: true }).eq("user_id", userId);
  if (error) { console.error("kt_profiles enable failed:", error.message); return json({ error: "مقدرناش نفعّل الحساب. جرّب تاني." }, 500); }
  const { error: unbanErr } = await db.auth.admin.updateUserById(userId, { ban_duration: "none" });
  if (unbanErr) console.error("unban on enable failed:", unbanErr.message);

  const logged = await audit("account-enable", uid, byEmail, { email: prof.email, servantId: prof.servant_id, userId });
  if (!logged) {
    await db.from("kt_profiles").update({ active: false }).eq("user_id", userId);
    await db.auth.admin.updateUserById(userId, { ban_duration: "876000h" });
    return json({ error: "مقدرناش نسجّل العملية، فالحساب رجع زي ما كان. جرّب تاني." }, 500);
  }
  return json({ ok: true, userId, unbanned: !unbanErr });
}

/* عدد أمناء الخدمة الفعّالين دلوقتي — للحماية من حذف آخر أمين ومن تجاوز السقف. */
async function activeAdminCount(): Promise<number> {
  const { count } = await db.from("kt_profiles")
    .select("user_id", { count: "exact", head: true })
    .eq("role", "admin").eq("active", true);
  return Number(count || 0);
}

/* حذف حساب نهائيًا: صف البروفايل + مستخدم الدخول. سجل الخادم وبياناته ما يتلمسوش —
   الخادم بس بيفقد إنه يدخل. مفيش إيميل بيتبعت هنا. */
async function remove(body: any, uid: string, byEmail: string, json: Reply) {
  const v = validateRemove(body, uid);
  if (!v.ok) return json({ error: v.error }, v.status);
  const userId = String(v.userId);

  const { data: prof } = await db.from("kt_profiles")
    .select("user_id,email,role,servant_id,active,display_name,can_manage_accounts").eq("user_id", userId).maybeSingle();
  if (!prof) return json({ error: "الحساب ده مش موجود." }, 404);

  const gate = canRemoveAccount({ callerUid: uid, targetUserId: userId, targetRole: prof.role, adminCount: await activeAdminCount() });
  if (!gate.ok) return json({ error: gate.error }, gate.status);

  const meter = await takeRateSlot(uid);
  if (meter.error) return json({ error: "مقدرناش نتأكد من حد المعدل. جرّب تاني بعد شوية." }, 503);
  if (meter.limited) return json({ error: "وصلت لحد العمليات في الساعة. استنى شوية وجرب تاني." }, 429);

  const { error: prErr } = await db.from("kt_profiles").delete().eq("user_id", userId);
  if (prErr) { console.error("kt_profiles delete failed:", prErr.message); return json({ error: "مقدرناش نحذف الحساب. جرّب تاني." }, 500); }

  const { error: auErr } = await db.auth.admin.deleteUser(userId);
  if (auErr) {
    /* رجّعنا الصف عشان القائمة تفضل صادقة، ومفيش نص-حذف */
    const { error: backErr } = await db.from("kt_profiles").insert([prof]);
    console.error("deleteUser failed:", auErr.message, "restore:", backErr && backErr.message);
    return json({ error: "مقدرناش نحذف حساب الدخول، فرجّعنا الصف زي ما كان. جرّب تاني." }, 500);
  }

  /* الحساب راح خلاص: لو السجل وقع مش هنقول إن مفيش حاجة حصلت. */
  const logged = await audit("account-delete", uid, byEmail, { email: prof.email, userId, role: prof.role, servantId: prof.servant_id || null });
  if (!logged) console.error("account-delete audit failed for", userId);
  return json({ ok: true, userId, email: prof.email, role: prof.role, deleted: true, ...(logged ? {} : { warning: "الحساب اتحذف بس السجل ما اتكتبش." }) });
}

/* إنشاء أمين خدمة: الدور مكتوب هنا (admin) ومش بيتقرا من الطلب أبدًا، والكلمة
   السر بتوصل بلينك دعوة على إيميله — مفيش كلمة سر بتمر من الأمين. */
async function createAdmin(body: any, uid: string, byEmail: string, json: Reply) {
  const v = validateCreateAdmin(body);
  if (!v.ok) return json({ error: v.error }, v.status);
  const email = String(v.email);

  const gate = canCreateAdmin(await activeAdminCount(), MAX_ADMINS);
  if (!gate.ok) return json({ error: gate.error }, gate.status);

  const { data: taken } = await db.from("kt_profiles").select("user_id").eq("email", email).maybeSingle();
  if (taken) return json({ error: "الإيميل ده مستخدم بالفعل." }, 409);

  const meter = await takeRateSlot(uid);
  if (meter.error) return json({ error: "مقدرناش نتأكد من حد المعدل. جرّب تاني بعد شوية." }, 503);
  if (meter.limited) return json({ error: "وصلت لحد إنشاء الحسابات في الساعة. استنى شوية وجرب تاني." }, 429);

  const { data: made, error: invErr } = await db.auth.admin.inviteUserByEmail(email, { redirectTo: INVITE_REDIRECT });
  if (invErr || !made || !made.user) {
    const msg = String((invErr && invErr.message) || "");
    if (/already|exists|registered/i.test(msg)) return json({ error: "الإيميل ده مستخدم بالفعل." }, 409);
    console.error("create-admin inviteUserByEmail failed:", msg);
    return json({ error: "مقدرناش نبعت الدعوة. جرّب تاني، ولو اتكرر بلّغ الدعم." }, 502);
  }

  const { error: prErr } = await db.from("kt_profiles").insert([{
    user_id: made.user.id, email, role: "admin", servant_id: null, display_name: "أمين خدمة", active: true,
  }]);
  if (prErr) {
    console.error("create-admin profile insert failed:", prErr.message);
    const { error: delErr } = await db.auth.admin.deleteUser(made.user.id);
    if (delErr) console.error("create-admin cleanup failed:", delErr.message);
    return json({ error: "مقدرناش نكمل، ومفيش حاجة اتغيرت. جرّب تاني." }, 500);
  }

  const logged = await audit("admin-create", uid, byEmail, { email, userId: made.user.id });
  if (!logged) {
    await db.from("kt_profiles").delete().eq("user_id", made.user.id);
    await db.auth.admin.deleteUser(made.user.id);
    return json({ error: "مقدرناش نسجّل العملية، فالحساب ما اتعملش. جرّب تاني." }, 500);
  }
  return json({ ok: true, userId: made.user.id, email, role: "admin", invited: true });
}

Deno.serve(async (req) => {
  const json = replier(req);
  if (req.method === "OPTIONS") return json({ ok: true });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  let body: any = {};
  try { body = await req.json(); } catch { /* ignore */ }

  const who = await caller(req);
  if (who.error) return json({ error: who.error[0] }, who.error[1]);

  try {
    switch (String(body.action || "")) {
      case "invite": return await invite(body, who.uid!, who.email!, json);
      case "resend": return await resend(body, who.uid!, who.email!, json);
      case "remove": return await remove(body, who.uid!, who.email!, json);
      case "create-admin": return await createAdmin(body, who.uid!, who.email!, json);
      case "disable": return await disable(body, who.uid!, who.email!, json);
      case "enable": return await enable(body, who.uid!, who.email!, json);
      default: return json({ error: "action غير معروف." }, 400);
    }
  } catch (e) {
    console.error("kt-admin-users unhandled:", String((e as Error)?.message || e));
    return json({ error: "حصل خطأ غير متوقع. جرّب تاني." }, 500);
  }
});
