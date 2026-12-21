#!/usr/bin/env node
/* tools/drills/idempotency.mjs — دليل «نفس العملية مرتين = أثر واحد» من السيرفر الحقيقي.
 *
 * ليه ده سكربت مش فحص في البوابة: البوابة مابتمسّش الشبكة، والحكم هنا على سلوك kt__apply
 * في قاعدة الإنتاج. السكربت بيشغّل الحفر جوّه معاملة واحدة وبيرجع كل حاجة (rollback)،
 * وبيكتب النتيجة في tools/drills/idempotency.result.json مع بصمة جسم الدالة اللي اتحفرت.
 * الفحص I118 بيقرا الملف ده وبيتحقق إن البصمة لسه مطابقة للكود الحالي — يعني لو حد
 * عدّل kt__apply، الفحص بيسقط لحد ما الحفر يتشغّل تاني.
 *
 * التشغيل: SUPABASE_ACCESS_TOKEN=... node tools/drills/idempotency.mjs
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..');
const PROJECT = 'ljucxyyfyuyybrlvhawm';
const OUT = join(HERE, 'idempotency.result.json');

/* بصمة جسم kt__apply: الأساس + أي ترحيل بيعيد تعريفه */
export function ktApplyHash() {
  const files = ['supabase/schema.sql'];
  try {
    for (const f of readdirSync(join(ROOT, 'supabase/migrations')).sort()) {
      if (/\.sql$/.test(f)) files.push('supabase/migrations/' + f);
    }
  } catch (_) { }
  const parts = [];
  for (const f of files) {
    const txt = readFileSync(join(ROOT, f), 'utf8');
    if (!/kt__apply/.test(txt)) continue;
    const re = /CREATE OR REPLACE FUNCTION public\.kt__apply[\s\S]*?\$function\$;/g;
    const m = txt.match(re);
    if (m) parts.push(f + '\n' + m.join('\n'));
  }
  return createHash('sha256').update(parts.join('\n====\n')).digest('hex');
}

const DRILL_SQL = String.raw`do $drill$
declare
  admin_uid text := '56884b54-8829-4830-a285-9bf485bcd4d3';
  res jsonb := '{}'::jsonb;
  tag text := substr(md5(random()::text),1,8);
  mid text; sid text; aid text; mid2 text; mid3 text; aid3 text; kkey text;
  ops jsonb; ops2 jsonb;
  f1 text; f2 text; c1 int; c2 int; a1 int; a2 int; p1 timestamptz; p2 timestamptz;
begin
  perform set_config('request.jwt.claims', json_build_object('sub', admin_uid, 'role','authenticated')::text, true);

  /* 1) put على جدول صفوف */
  sid := 'idem-s-'||tag;
  ops := jsonb_build_array(jsonb_build_object('s','students','o','put','id',sid,'d',jsonb_build_object('id',sid,'name','مخدوم اختبار','grade','أولى ثانوي','active',true)));
  select at into p1 from public.kt_pulse where id=1;
  perform public.kt__apply(ops,true);
  select at into p2 from public.kt_pulse where id=1;
  select md5(coalesce(string_agg(id||'|'||data::text,',' order by id),'')), count(*) into f1, c1 from public.kt_students where id = sid;
  perform public.kt__apply(ops,true);
  select md5(coalesce(string_agg(id||'|'||data::text,',' order by id),'')), count(*) into f2, c2 from public.kt_students where id = sid;
  res := res || jsonb_build_object('put_array_store', jsonb_build_object('first',c1,'second',c2,'same',f1 is not distinct from f2,'pulse_moved_2nd', p2 is distinct from (select at from public.kt_pulse where id=1)));

  /* 2) put على مخزن مفتاح/قيمة */
  kkey := 'idem-k-'||tag;
  ops := jsonb_build_array(jsonb_build_object('s','settings','o','put','id',kkey,'v',jsonb_build_object('a',1)));
  perform public.kt__apply(ops,true);
  select md5(coalesce(string_agg(key||'|'||value::text,',' order by key),'')), count(*) into f1, c1 from public.kt_settings where key = kkey;
  perform public.kt__apply(ops,true);
  select md5(coalesce(string_agg(key||'|'||value::text,',' order by key),'')), count(*) into f2, c2 from public.kt_settings where key = kkey;
  res := res || jsonb_build_object('put_kv', jsonb_build_object('first',c1,'second',c2,'same',f1 is not distinct from f2));

  /* 3) put حضور جديد */
  mid := 'idem-m-'||tag; aid := 'idem-a-'||tag;
  ops := jsonb_build_array(
    jsonb_build_object('s','meetings','o','put','id',mid,'d',jsonb_build_object('id',mid,'name','اجتماع اختبار','date','2026-12-20','lifecycle','in_progress','segments','[]'::jsonb,'classAssignments','[]'::jsonb)),
    jsonb_build_object('s','attendance','o','put','id',aid,'d',jsonb_build_object('id',aid,'meetingId',mid,'studentId',sid,'status','present','date','2026-12-20')));
  perform public.kt__apply(ops,true);
  select md5(coalesce(string_agg(id||'|'||data::text,',' order by id),'')), count(*) into f1, c1 from public.kt_attendance where data->>'meetingId' = mid;
  perform public.kt__apply(ops,true);
  select md5(coalesce(string_agg(id||'|'||data::text,',' order by id),'')), count(*) into f2, c2 from public.kt_attendance where data->>'meetingId' = mid;
  res := res || jsonb_build_object('put_attendance_new', jsonb_build_object('first',c1,'second',c2,'same',f1 is not distinct from f2));

  /* 4) تغيير حالة حضور في اجتماع معاد فتحه — المسار اللي بيكتب سطر تدقيق من السيرفر */
  mid3 := 'idem-r-'||tag; aid3 := 'idem-qa-'||tag;
  ops := jsonb_build_array(
    jsonb_build_object('s','meetings','o','put','id',mid3,'d',jsonb_build_object('id',mid3,'name','اجتماع معاد فتحه','date','2026-12-20','lifecycle','in_progress','reopenActive',true,'segments','[]'::jsonb,'classAssignments','[]'::jsonb)));
  perform public.kt__apply(ops,true);
  ops2 := jsonb_build_array(jsonb_build_object('s','attendance','o','put','id',aid3,'d',jsonb_build_object('id',aid3,'meetingId',mid3,'studentId',sid,'status','present','date','2026-12-20')));
  perform public.kt__apply(ops2,true);
  select count(*) into a1 from public.kt_auditlog where data->>'meetingId' = mid3;
  select md5(coalesce(string_agg(id||'|'||data::text,',' order by id),'')), count(*) into f1, c1 from public.kt_attendance where data->>'meetingId' = mid3;
  perform public.kt__apply(ops2,true);
  select count(*) into a2 from public.kt_auditlog where data->>'meetingId' = mid3;
  select md5(coalesce(string_agg(id||'|'||data::text,',' order by id),'')), count(*) into f2, c2 from public.kt_attendance where data->>'meetingId' = mid3;
  res := res || jsonb_build_object('put_attendance_reopen', jsonb_build_object('audit_first',a1,'audit_second',a2,'rows_first',c1,'rows_second',c2,'same',f1 is not distinct from f2));

  /* 5) إعادة فتح اجتماع مُنهى — سطر تدقيق من السيرفر */
  mid2 := 'idem-x-'||tag;
  ops := jsonb_build_array(jsonb_build_object('s','meetings','o','put','id',mid2,'d',jsonb_build_object('id',mid2,'name','اجتماع مُنهى','date','2026-12-19','lifecycle','completed','segments','[]'::jsonb,'classAssignments','[]'::jsonb)));
  perform public.kt__apply(ops,true);
  ops2 := jsonb_build_array(jsonb_build_object('s','meetings','o','put','id',mid2,'d',jsonb_build_object('id',mid2,'name','اجتماع مُنهى','date','2026-12-19','lifecycle','in_progress','reopeningReason','سبب اختبار','segments','[]'::jsonb,'classAssignments','[]'::jsonb)));
  perform public.kt__apply(ops2,true);
  select count(*) into a1 from public.kt_auditlog where data->>'meetingId' = mid2;
  select md5(coalesce(string_agg(id||'|'||data::text,',' order by id),'')), count(*) into f1, c1 from public.kt_meetings where id = mid2;
  perform public.kt__apply(ops2,true);
  select count(*) into a2 from public.kt_auditlog where data->>'meetingId' = mid2;
  select md5(coalesce(string_agg(id||'|'||data::text,',' order by id),'')), count(*) into f2, c2 from public.kt_meetings where id = mid2;
  res := res || jsonb_build_object('put_meeting_reopen', jsonb_build_object('audit_first',a1,'audit_second',a2,'rows_first',c1,'rows_second',c2,'same',f1 is not distinct from f2));

  /* 6) del حضور */
  ops := jsonb_build_array(jsonb_build_object('s','attendance','o','del','id',aid));
  perform public.kt__apply(ops,true);
  select count(*) into c1 from public.kt_attendance where id = aid;
  perform public.kt__apply(ops,true);
  select count(*) into c2 from public.kt_attendance where id = aid;
  res := res || jsonb_build_object('del_attendance', jsonb_build_object('first',c1,'second',c2,'same',c1=c2));

  /* 7) del صف من جدول صفوف */
  ops := jsonb_build_array(jsonb_build_object('s','students','o','del','id',sid));
  perform public.kt__apply(ops,true);
  select count(*) into c1 from public.kt_students where id = sid;
  perform public.kt__apply(ops,true);
  select count(*) into c2 from public.kt_students where id = sid;
  res := res || jsonb_build_object('del_row', jsonb_build_object('first',c1,'second',c2,'same',c1=c2));

  /* 8) put على سجل العمليات (إضافة فقط) */
  ops := jsonb_build_array(jsonb_build_object('s','auditLog','o','put','id','idem-log-'||tag,'d',jsonb_build_object('id','idem-log-'||tag,'eventType','idem_test','timestamp','2026-12-20T00:00:00Z','actor','اختبار')));
  perform public.kt__apply(ops,true);
  select count(*) into c1 from public.kt_auditlog where id = 'idem-log-'||tag;
  perform public.kt__apply(ops,true);
  select count(*) into c2 from public.kt_auditlog where id = 'idem-log-'||tag;
  res := res || jsonb_build_object('put_auditlog', jsonb_build_object('first',c1,'second',c2,'same',c1=c2));

  raise exception 'IDEM_DRILL %', res::text;
end $drill$;
`;

const token = process.env.SUPABASE_ACCESS_TOKEN || '';
if (!token) { console.error('SUPABASE_ACCESS_TOKEN مطلوب.'); process.exit(2); }

const res = await fetch(`https://api.supabase.com/v1/projects/${PROJECT}/database/query`, {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({ query: DRILL_SQL }),
});
const text = await res.text();
let cases = null, err = '';
try {
  const body = JSON.parse(text);
  const msg = String(body.message || body.error || text);
  const m = msg.match(/IDEM_DRILL (\{[\s\S]*\})/);
  if (m) cases = JSON.parse(m[1]);
  else err = msg.slice(0, 400);
} catch (e) { err = String(text).slice(0, 400); }
if (!cases) { console.error('الحفر ما رجعش نتيجة: ' + err); process.exit(1); }
const bad = Object.entries(cases).filter(([, v]) => v.same !== true).map(([k]) => k);
const out = {
  ran_at: new Date().toISOString(),
  project_ref: PROJECT,
  kt_apply_hash: ktApplyHash(),
  cases,
  verdict: bad.length ? 'not-idempotent: ' + bad.join(', ') : 'every op shape repeats with no second row and no second audit line',
};
writeFileSync(OUT, JSON.stringify(out, null, 2) + '\n');
console.log(JSON.stringify(out, null, 2));
process.exit(bad.length ? 1 : 0);
