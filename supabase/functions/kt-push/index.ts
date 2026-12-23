// Exported from Supabase production on 2026-12-19 (kt-push v1, verify_jwt=true).
// Secrets are NOT in this file: SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY / VAPID_SUBJECT
// come from Edge Function environment variables, and the VAPID key pair is generated
// at runtime and stored in the protected kt_push_cfg table.
// Edge Function: kt-push
// 1) { action: "pubkey" }  -> يرجّع المفتاح العام (VAPID) للتطبيق. بيتولّد تلقائيًا أول مرة ويتخزن في جدول kt_push_cfg (محمي، السيرفر بس يقراه).
// 2) Database Webhook على kt_notifications (INSERT) -> يبعت Web Push لكل أجهزة الخادم صاحب الإشعار.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const SUBJECT = Deno.env.get("VAPID_SUBJECT") || "mailto:admin@khedmet.local";
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, apikey, content-type, x-client-info" } });

async function getKeys() {
  const read = async () => {
    const { data } = await sb.from("kt_push_cfg").select("key,value");
    const m: Record<string, string> = Object.fromEntries((data || []).map((r: any) => [r.key, r.value]));
    return m.public && m.private ? { publicKey: m.public, privateKey: m.private } : null;
  };
  const have = await read();
  if (have) return have;
  const k = webpush.generateVAPIDKeys();
  // insert لو مش موجود (لو طلبين جم مع بعض، الأول بيكسب والتاني بيقرا اللي اتخزن)
  await sb.from("kt_push_cfg").upsert([{ key: "public", value: k.publicKey }, { key: "private", value: k.privateKey }], { onConflict: "key", ignoreDuplicates: true });
  return (await read()) || { publicKey: k.publicKey, privateKey: k.privateKey };
}

function jwtRole(req: Request): string {
  try {
    const t = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const p = JSON.parse(atob(t.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")));
    return String(p.role || "");
  } catch { return ""; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return json({ ok: true });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  let body: any = {};
  try { body = await req.json(); } catch { /* ignore */ }

  if (body && body.action === "pubkey") {
    const k = await getKeys();
    return json({ publicKey: k.publicKey });
  }

  // الإرسال: بس من الـ Webhook (service_role). أي مستخدم عادي مايقدرش يبعت لحد.
  if (jwtRole(req) !== "service_role") return json({ error: "forbidden" }, 403);
  const rec = body && body.type === "INSERT" && body.table === "kt_notifications" ? body.record : null;
  if (!rec || !rec.user_id) return json({ ok: true, skipped: true });

  const k = await getKeys();
  webpush.setVapidDetails(SUBJECT, k.publicKey, k.privateKey);
  const { data: subs } = await sb.from("kt_push_subs").select("endpoint,p256dh,auth").eq("user_id", rec.user_id);
  /* roundId: إشعار الجولة هدفه round_id (meeting_id بيفضل فاضي)، فلازم يتبعت للجهاز
     وإلا التنبيه يوصل وميفتحش الجولة. */
  const payload = JSON.stringify({ title: rec.title || "خدمة ثانوي", body: rec.body || "", meetingId: rec.meeting_id || null, roundId: rec.round_id || null, tag: rec.id || undefined });
  let sent = 0, removed = 0, failed = 0;
  for (const s of subs || []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400, urgency: "high" });
      sent++;
    } catch (e: any) {
      if (e && (e.statusCode === 404 || e.statusCode === 410)) { await sb.from("kt_push_subs").delete().eq("endpoint", s.endpoint); removed++; }
      else failed++;
    }
  }
  return json({ ok: true, sent, removed, failed });
});
