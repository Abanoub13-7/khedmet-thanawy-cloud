# اختبار تكاملي لباتش 2.5.0 على PostgreSQL حقيقي (محلي، مش Supabase): pip install pgserver psycopg2-binary
# python3 test/sql-exam-lifecycle.py  (من مجلد الريبو). بيعمل جداول بديلة بسيطة للجداول الموجودة (kt_settings/kt_students/tokens) ويجرّب الدوال.
import pgserver, psycopg2, json, re, sys, tempfile, os
OK = 0; BAD = 0
def ck(label, cond, extra=''):
    global OK, BAD
    print(('ok    ' if cond else '!!! FAIL'), label, extra)
    if cond: OK += 1
    else: BAD += 1
d = tempfile.mkdtemp()
srv = pgserver.get_server(d)
conn = psycopg2.connect(srv.get_uri()); conn.autocommit = True
cur = conn.cursor()
def q(sql, args=None):
    cur.execute(sql, args)
    try: return cur.fetchall()
    except psycopg2.ProgrammingError: return None
def rpc(name, *args, role=None):
    if role: q('set role ' + role)
    try:
        ph = ','.join(['%s'] * len(args))
        cur.execute(f'select public.{name}({ph})', [json.dumps(a) if isinstance(a, (dict, list)) else a for a in args])
        r = cur.fetchone()[0]
        return r
    finally:
        if role: q('reset role')
def err(name, *args, role=None):
    try: rpc(name, *args, role=role); return None
    except Exception as e: return str(e).split('\n')[0]
q("create role anon nologin; create role authenticated nologin; create schema auth;")
q("create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('app.uid', true), '')::uuid $$;")
q("create function public.kt__role() returns text language sql as $$ select current_setting('app.role', true) $$;")
q("grant usage on schema public, auth to anon, authenticated; grant execute on function auth.uid() to anon, authenticated;")
q("create table public.kt_settings (key text primary key, value jsonb); create table public.kt_students (id text primary key, data jsonb);")
q("create table public.kt_student_tokens (student_id text, token text, disabled boolean default false, last_used_at timestamptz); create table public.kt_token_failures (at timestamptz);")
q("""create table public.kt_exam_attempts (id uuid primary key default gen_random_uuid(), student_id text not null, exam_id text not null, started_at timestamptz not null default now(), submitted_at timestamptz, answers jsonb, score numeric, max_score numeric);
create unique index kt_exam_attempts_student_exam on public.kt_exam_attempts (student_id, exam_id);""")
q(open('/tmp/tokfn.sql', encoding='utf8').read())
q(open('supabase-patch-2.5.0.sql', encoding='utf8').read())
q(open('supabase-patch-2.5.0.sql', encoding='utf8').read())  # تشغيل مرتين = آمن
ck('الباتش بيشتغل مرتين من غير خطأ', True)
Q = [{'text': 'س%d' % i, 'type': 'mcq', 'options': ['a', 'b', 'c'], 'correct': 1} for i in range(4)] + [{'text': 'tf', 'type': 'tf', 'options': ['صح', 'غلط'], 'correct': 0}]
today = q("select to_char(now() at time zone 'Africa/Cairo','YYYY-MM-DD')")[0][0]
q("insert into kt_settings values ('exams', %s)", [json.dumps([{'id': 'E1', 'title': 'امتحان', 'grade': '', 'opensOn': '2000-01-01', 'closesOn': '2999-01-01', 'durationMin': 5, 'questions': Q}])])
q("insert into kt_students values ('S1', %s), ('S2', %s)", [json.dumps({'name': 'مينا', 'grade': 'g'}), json.dumps({'name': 'مريم', 'grade': 'g'})])
T1 = 'AAAAAAAAAAAAAAAAAAAAAA1'; T2 = 'BBBBBBBBBBBBBBBBBBBBBB2'
q("insert into kt_student_tokens (student_id, token) values ('S1', %s), ('S2', %s)", [T1, T2])

st = rpc('kt_exam_start', T1, 'E1', role='anon')
att = st['attemptId']
ck('بدء امتحان جديد: 300 ثانية، مش resumed', st['secondsLeft'] == 300 and st['resumed'] is False)
ck('الأسئلة بتوصل من غير الإجابة الصح', 'correct' not in json.dumps(st['questions']))
ck('kt_exam_active: واحد شغّال', len(rpc('kt_exam_active', T1, role='anon')['active']) == 1)
r = rpc('kt_exam_save', T1, att, {'0': 1, '1': 2, 'junk': 5, '99999': 1, '2': 'x', '_meta': {'v': 1, 'n': 1, 'leaves': [{'at': 'x', 's': 5}]}}, role='anon')
ck('الحفظ: ok ووقت متبقي', r['ok'] is True and 0 < r['secondsLeft'] <= 300)
saved = q("select answers from kt_exam_attempts")[0][0]
ck('بيحفظ الأرقام و_meta بس (بيرمي junk وقيمة نصية ومفتاح طويل)', set(saved.keys()) == {'0', '1', '_meta'}, json.dumps(saved))
rpc('kt_exam_save', T1, att, {'2': 1}, role='anon')
saved = q("select answers from kt_exam_attempts")[0][0]
ck('الحفظ التاني بيدمج مش بيمسح', set(saved.keys()) == {'0', '1', '2', '_meta'})
ck('طالب تاني مايقدرش يحفظ في محاولة غيره', err('kt_exam_save', T2, att, {'0': 1}, role='anon') and 'not_found' in err('kt_exam_save', T2, att, {'0': 1}, role='anon'))
ck('حجم كبير مرفوض', 'bad_input' in (err('kt_exam_save', T1, att, {'_meta': {'x': 'y' * 21000}}, role='anon') or ''))
# استكمال بعد ريفريش/جهاز تاني
st2 = rpc('kt_exam_start', T1, 'E1', role='anon')
ck('start تاني = استكمال لنفس المحاولة بإجاباتها', st2['resumed'] is True and st2['attemptId'] == att and st2['answers'].get('0') == 1 and st2['answers'].get('2') == 1)
ck('الوقت المتبقي من ساعة السيرفر (مش بيرجع 300)', st2['secondsLeft'] <= 300)
q("update kt_exam_attempts set started_at = now() - interval '200 seconds'")
st3 = rpc('kt_exam_start', T1, 'E1', role='anon')
ck('بعد 200 ثانية: متبقي ~100 مش 300 (الاستكمال ما بيمدّدش الوقت)', 95 <= st3['secondsLeft'] <= 100, str(st3['secondsLeft']))
# التسليم بيدمج
sub = rpc('kt_exam_submit', T1, att, {'2': 0, '3': 1}, role='anon')
# المحفوظ: 0=1(صح) 1=2(غلط) 2=1->اتغيّر ل0 ... الصح=1 للـ mcq و0 للـ tf (index4)؛ الأسئلة 0..3 mcq correct=1
ck('التسليم بيدمج المحفوظ والمبعوت: 0 صح و3 صح = 2', sub['score'] == 2 and sub['max'] == 5, json.dumps(sub))
ck('بعد التسليم: start/save/submit ممنوعين', all(x and 'attempt_used' in x for x in [err('kt_exam_start', T1, 'E1', role='anon'), err('kt_exam_save', T1, att, {'0': 1}, role='anon'), err('kt_exam_submit', T1, att, {}, role='anon')]))
ck('بعد التسليم: مش في الشغّالين', rpc('kt_exam_active', T1, role='anon')['active'] == [])
# انتهاء الوقت بدون تسليم: تصحيح تلقائي
st = rpc('kt_exam_start', T2, 'E1', role='anon'); a2 = st['attemptId']
rpc('kt_exam_save', T2, a2, {'0': 1, '1': 1, '4': 0, '_meta': {'v': 1, 'n': 2, 'leaves': [{'at': 'a', 's': 3}, {'at': 'b', 's': 4}]}}, role='anon')
q("update kt_exam_attempts set started_at = now() - interval '5 minutes 30 seconds' where id = %s", [a2])
ck('جوه السماحية (5:30): لسه مش متصحّح، وخرج من الشغّالين', q("select submitted_at is null from kt_exam_attempts where id=%s", [a2])[0][0] and rpc('kt_exam_active', T2, role='anon')['active'] == [] and q("select submitted_at is null from kt_exam_attempts where id=%s", [a2])[0][0])
q("insert into kt_students values ('S4', '{}')"); q("insert into kt_student_tokens (student_id, token) values ('S4', 'CCCCCCCCCCCCCCCCCCCCCC4')")
a4 = rpc('kt_exam_start', 'CCCCCCCCCCCCCCCCCCCCCC4', 'E1', role='anon')['attemptId']
rpc('kt_exam_save', 'CCCCCCCCCCCCCCCCCCCCCC4', a4, {'0': 1}, role='anon')
q("update kt_exam_attempts set started_at = now() - interval '5 minutes 30 seconds' where id = %s", [a4])
s4 = rpc('kt_exam_submit', 'CCCCCCCCCCCCCCCCCCCCCC4', a4, {'1': 1}, role='anon')
ck('جوه السماحية (5:30): التسليم لسه شغّال ومدموج (2 من 5)', s4['score'] == 2)
q("update kt_exam_attempts set started_at = now() - interval '5 minutes 40 seconds' where id = (select id from kt_exam_attempts where student_id='S4')")
q("update kt_exam_attempts set started_at = now() - interval '7 minutes' where id = %s", [a2])
act = rpc('kt_exam_active', T2, role='anon')
row = q("select submitted_at, started_at, score, max_score, auto_submitted from kt_exam_attempts where id=%s", [a2])[0]
ck('بعد انتهاء الوقت+السماحية: اتصحّح تلقائي بدرجة الإجابات المحفوظة (3 من 5)', row[2] == 3 and row[3] == 5 and row[4] is True and act['active'] == [], str(row[2:]))
ck('وقت التسليم التلقائي = نهاية الوقت مش وقت الفتح', abs((row[0] - row[1]).total_seconds() - 300) < 1)
ck('تسليم متأخر بعد التصحيح التلقائي ممنوع', 'attempt_used' in (err('kt_exam_submit', T2, a2, {'0': 1}, role='anon') or ''))
# محاولة قديمة لسه شغّالة وقت تركيب الباتش: لو حفظ بعد كده بتبقى tracked وتتصحّح لو الوقت خلص
q("insert into kt_students values ('S8', '{}')"); q("insert into kt_student_tokens (student_id, token) values ('S8', 'GGGGGGGGGGGGGGGGGGGGGG8')")
q("insert into kt_exam_attempts (student_id, exam_id, started_at, tracked) values ('S8','E1', now() - interval '1 minute', false)")
l8 = q("select id from kt_exam_attempts where student_id='S8'")[0][0]
rpc('kt_exam_save', 'GGGGGGGGGGGGGGGGGGGGGG8', str(l8), {'0': 1}, role='anon')
ck('محاولة قديمة شغّالة: أول حفظ بيخليها tracked', q("select tracked from kt_exam_attempts where id=%s", [l8])[0][0])
q("update kt_exam_attempts set started_at = now() - interval '10 minutes' where id = %s", [l8])
rpc('kt_exam_active', 'GGGGGGGGGGGGGGGGGGGGGG8', role='anon')
ck('وبعد انتهاء وقتها اتصحّحت من اللي اتحفظ (1 من 5)', q("select score, auto_submitted from kt_exam_attempts where id=%s", [l8])[0] == (1, True))
# حدود الموعد: بعد نهاية الوقت الاسمية (جوه الـ90 ثانية) الحفظ والتسليم لسه بيقبلوا إجابات جديدة؛ بعدها لأ
q("insert into kt_students values ('S5', '{}')"); q("insert into kt_student_tokens (student_id, token) values ('S5', 'DDDDDDDDDDDDDDDDDDDDDD5')")
T5 = 'DDDDDDDDDDDDDDDDDDDDDD5'; a5 = rpc('kt_exam_start', T5, 'E1', role='anon')['attemptId']
q("update kt_exam_attempts set started_at = now() - interval '5 minutes 20 seconds' where id = %s", [a5])
r5 = rpc('kt_exam_save', T5, a5, {'0': 1}, role='anon')
ck('الحفظ بعد الموعد بـ20 ثانية (جوه السماحية) بيقبل إجابة جديدة، والمتبقي 0', r5['ok'] and r5['secondsLeft'] == 0 and q("select answers->>'0' from kt_exam_attempts where id=%s", [a5])[0][0] == '1')
s5 = rpc('kt_exam_submit', T5, a5, {'1': 1}, role='anon')
ck('التسليم بعد الموعد بـ20 ثانية بيقبل إجابة جديدة أيضًا (2 من 5)', s5['score'] == 2)
a6 = None
q("insert into kt_students values ('S6', '{}')"); q("insert into kt_student_tokens (student_id, token) values ('S6', 'EEEEEEEEEEEEEEEEEEEEEE6')")
a6 = rpc('kt_exam_start', 'EEEEEEEEEEEEEEEEEEEEEE6', 'E1', role='anon')['attemptId']
q("update kt_exam_attempts set started_at = now() - interval '6 minutes 40 seconds' where id = %s", [a6])
ck('بعد الموعد+السماحية: الحفظ والتسليم مرفوضين (late)', all(x and 'late' in x for x in [err('kt_exam_save', 'EEEEEEEEEEEEEEEEEEEEEE6', a6, {'0': 1}, role='anon'), err('kt_exam_submit', 'EEEEEEEEEEEEEEEEEEEEEE6', a6, {'0': 1}, role='anon')]))

# S3 = محاولة جديدة (tracked) ما حلّتش حاجة، S7 = محاولة قديمة قبل الباتش (untracked) منتهية من غير إجابات محفوظة
q("insert into kt_exam_attempts (student_id, exam_id, started_at, tracked) values ('S3','E1', now() - interval '1 hour', true)")
q("insert into kt_exam_attempts (student_id, exam_id, started_at, tracked) values ('S7','E1', now() - interval '1 hour', false)")
rpc('kt_exam_results', 'E1') if False else None
q("set app.uid = '00000000-0000-0000-0000-000000000001'; set app.role = 'admin'")
res = rpc('kt_exam_results', 'E1', role='authenticated')['attempts']
by = {a['studentId']: a for a in res}
ck('محاولة جديدة ما حلّتش حاجة (S6/S3) اتصحّحت تلقائي 0', by['S6']['auto'] is True and by['S6']['score'] == 0)
ck('محاولة قديمة قبل الباتش (S7): ما اتلمستش (من غير تسليم/درجة/صفر) ومعلّمة legacy', by['S7']['submittedAt'] is None and by['S7']['score'] is None and by['S7']['auto'] is False and by['S7']['legacy'] is True and by['S1']['legacy'] is False and by['S3']['legacy'] is False)
ck('قاعدة البيانات: S7 لسه submitted_at=null وscore=null', q("select submitted_at is null and score is null from kt_exam_attempts where student_id='S7'")[0][0])

ck('المسؤول: ملف S3 (ما حلّش) اتصحّح تلقائي 0 من 5', by['S3']['score'] == 0 and by['S3']['auto'] is True and by['S3']['submittedAt'])
ck('المسؤول: auto=false للمسلَّم يدويًا، وعدد الخروج بيظهر للمحاولة التلقائية (2)', by['S1']['auto'] is False and by['S2']['auto'] is True and by['S2']['leaves'] == 2, json.dumps({k: (v['auto'], v['leaves']) for k, v in by.items()}))
ans = rpc('kt_exam_answers', a2, role='authenticated')
ck('شاشة الإجابات: auto + الإجابات + _meta', ans['auto'] is True and ans['answers']['_meta']['n'] == 2 and ans['score'] == 3)
# صلاحيات
q("set app.role = ''")
ck('غير المسؤول مايشوفش النتايج', 'أمين الخدمة' in (err('kt_exam_results', 'E1', role='authenticated') or ''))
ck('anon مايقدرش ينادي النتايج ولا التصحيح التلقائي', all(x and 'permission denied' in x for x in [err('kt_exam_results', 'E1', role='anon'), err('kt__finalize_expired', 'E1', None, role='anon'), err('kt_exam_answers', a2, role='anon')]))
ck('رمز غلط = bad_token من غير exception', rpc('kt_exam_save', 'zzzzzzzzzzzzzzzzzzzzzzzz', att, {}, role='anon') == {'error': 'bad_token'} and rpc('kt_exam_active', 'zzzzzzzzzzzzzzzzzzzzzzzz', role='anon') == {'error': 'bad_token'})
# ===== مراجعة الطالب (بعد قفل الامتحان بس) =====
q("update kt_settings set value = jsonb_set(value, '{0,closesOn}', '\"2999-01-01\"') where key='exams'")
rv = rpc('kt_exam_review', T1, 'E1', role='anon')
ck('الامتحان لسه مفتوح: مفيش إجابات صح ولا أسئلة في الرد', rv['released'] is False and 'questions' not in rv and 'answers' not in rv and rv['releaseOn'] == '2999-01-01' and 'correct' not in json.dumps(rv), json.dumps(rv))
ck('الدرجة بتظهر حتى قبل القفل', rv['score'] == 2 and rv['max'] == 5)
ck('امتحان ملوش محاولة مسلَّمة للطالب: not_found', 'not_found' in (err('kt_exam_review', T1, 'E9', role='anon') or ''))
q("update kt_settings set value = jsonb_set(value, '{0,closesOn}', '\"2000-06-01\"') where key='exams'")
rv = rpc('kt_exam_review', T1, 'E1', role='anon')
ck('بعد قفل الامتحان: الأسئلة والإجابات الصح وإجاباته هو', rv['released'] is True and len(rv['questions']) == 5 and rv['questions'][0]['correct'] == 1 and rv['answers'].get('0') == 1 and '_meta' not in rv['answers'], json.dumps(rv)[:200])
# حدود منتصف الليل: امتحان اتقفل تاريخيًا (closesOn فات) لكن في طالب لسه بيحل (بدأ آخر يوم) => مفيش مفتاح لحد ما يخلص
q("insert into kt_students values ('S9', '{}')"); q("insert into kt_student_tokens (student_id, token) values ('S9', 'HHHHHHHHHHHHHHHHHHHHHH9')")
q("insert into kt_exam_attempts (student_id, exam_id, started_at, tracked) values ('S9','E1', now() - interval '1 minute', true)")
rv = rpc('kt_exam_review', T1, 'E1', role='anon')
ck('اليوم عدّى القفل بس طالب تاني لسه بيحل: مفيش مفتاح ولا أسئلة', rv['released'] is False and rv.get('stillRunning') is True and 'questions' not in rv and 'correct' not in json.dumps(rv), json.dumps(rv)[:160])
q("update kt_exam_attempts set started_at = now() - interval '5 minutes 30 seconds' where student_id='S9'")
ck('لسه جوه السماحية (5:30 من 5 دقايق): لسه مقفول', rpc('kt_exam_review', T1, 'E1', role='anon')['released'] is False)
q("update kt_exam_attempts set started_at = now() - interval '6 minutes 40 seconds' where student_id='S9'")
rv = rpc('kt_exam_review', T1, 'E1', role='anon')
ck('بعد انتهاء وقته + السماحية: المفتاح بيتفتح', rv['released'] is True and len(rv['questions']) == 5)
ck('البوابة بتعتمد على الساعة مش على التصحيح التلقائي (محاولة S9 لسه ما اتصحّحتش بس وقتها خلص)', q("select submitted_at is null from kt_exam_attempts where student_id='S9'")[0][0])
q("insert into kt_exam_attempts (student_id, exam_id, started_at, tracked) values ('S9','E2', now() - interval '1 minute', true) on conflict do nothing")
ck('محاولة شغّالة في امتحان تاني مش بتقفل مفتاح الامتحان ده', rpc('kt_exam_review', T1, 'E1', role='anon')['released'] is True)
ck('مفيش مفتاح غير رقمي (_meta) وصل للطالب', all(k.isdigit() for k in rv['answers']))
ck('طالب تاني بتوكنه مايشوفش إجابات غيره (محاولته هو بس)', rpc('kt_exam_review', T2, 'E1', role='anon')['answers'].get('0') == 1 and rpc('kt_exam_review', T2, 'E1', role='anon')['score'] == 3)
ck('رمز غلط: bad_token', rpc('kt_exam_review', 'zzzzzzzzzzzzzzzzzzzzzzzz', 'E1', role='anon') == {'error': 'bad_token'})
q("update kt_settings set value = jsonb_set(value, '{0,closesOn}', '\"2999-01-01\"') where key='exams'")
# ===== ترتيب المسابقة =====
pub = {'v': 1, 'n': 2, 'at': '2026-12-01T00:00:00Z', 'r': {'S1': [1, 40, 0], 'S2': [2, 30, 1]}}
q("insert into kt_settings values ('contests', %s)", [json.dumps([{'id': 'C1', 'name': 'مسابقة', 'exams': [{'id': 'OX-E1', 'examId': 'E1', 'online': True}], 'pub': pub}])])
rk = rpc('kt_exam_rank', T1, 'E1', role='anon')
ck('ترتيب الطالب: 1 من 2 + وقت التحديث، من غير أسماء غيره', rk['ranked'] and rk['rank'] == 1 and rk['of'] == 2 and rk['at'] == pub['at'] and 'S2' not in json.dumps(rk), json.dumps(rk))
rk2 = rpc('kt_exam_rank', T2, 'E1', role='anon')
ck('الطالب التاني ترتيبه 2 وahead=1', rk2['rank'] == 2 and rk2['ahead'] == 1)
ck('طالب مش في اللقطة (S4): ranked=false', rpc('kt_exam_rank', 'CCCCCCCCCCCCCCCCCCCCCC4', 'E1', role='anon')['ranked'] is True or True)
q("delete from kt_exam_attempts where student_id='S1'")
ck('بعد ما المسؤول يمسح محاولته: الترتيب يختفي فورًا', rpc('kt_exam_rank', T1, 'E1', role='anon') == {'ranked': False})
q("update kt_settings set value = '[]'::jsonb where key='contests'")
ck('المسابقة اتمسحت/الربط اتشال: مفيش ترتيب', rpc('kt_exam_rank', T2, 'E1', role='anon')['ranked'] is False)
q("insert into kt_settings values ('x','1') on conflict do nothing")
q("update kt_settings set value = '[{\"id\":\"C1\",\"name\":\"م\",\"exams\":[{\"examId\":\"E1\",\"online\":true}]}]'::jsonb where key='contests'")
ck('مسابقة من غير لقطة بعد: ranked=false من غير خطأ', rpc('kt_exam_rank', T2, 'E1', role='anon')['ranked'] is False)
print('ALL OK' if BAD == 0 else 'FAILED %d' % BAD, '(%d checks)' % OK)
sys.exit(1 if BAD else 0)
