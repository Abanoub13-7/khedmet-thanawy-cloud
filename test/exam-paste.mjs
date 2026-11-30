/* اختبار اللصق الذكي (parsePaste): node test/exam-paste.mjs */
import { chromium } from 'playwright-core';
const B = new URL('..', import.meta.url).pathname;
let bad = 0; const ck = (l, c, x = '') => { console.log(c ? 'ok    ' : '!!! FAIL', l, c ? '' : x); if (!c) bad++; };
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await (await b.newContext()).newPage();
page.on('pageerror', e => { console.log('PAGEERR', e.message); bad++; });
await page.route('http://t.test/**', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><body></body>' }));
await page.goto('http://t.test/');
await page.evaluate(() => { window.KTData = { state: { settings: {} } }; window.KTRole = { isAdmin: () => true }; });
await page.addScriptTag({ path: B + 'exam-ui.js' });
const P = t => page.evaluate(t => window.KTExamUI.parsePaste(t), t);
const brief = r => r.questions.map(q => q.type + ':' + (q.needsAnswer ? '?' : q.correct)).join(',');

/* 1) مثال المستخدم بالظبط: 6 أسئلة */
const USER = `1) اختار الكلمة المختلفة:
أ- تفاحة
ب- موزة
ج- كرسي
الصح: ج، كرسي

2) كم حرف في كلمة «نور»؟
أ- حرفين
ب- 3 حروف
ج- 4 حروف
الصح: ب، 3 حروف

3) أكمل الترتيب: أ، ب، ت، …
أ- ث
ب- س
ج- م
الصح: أ، ث

4) أنهي كلمة مطابقة لكلمة «سلام»؟
أ- سالم
ب- سلام
ج- سليم
الصح: ب، سلام

5) صح ولا غلط: كلمة «باب» بتبدأ وبتنتهي بنفس الحرف.
الصح: صح

6) صح ولا غلط: الكلمتين «نور» و«نار» متطابقتين.
الصح: غلط`;
let r = await P(USER);
ck('مثال المستخدم: 6 أسئلة بالأنواع والإجابات الصح', brief(r) === 'mcq:2,mcq:1,mcq:0,mcq:1,tf:0,tf:1', brief(r));
ck('نص السؤال من غير رقم', r.questions[0].text === 'اختار الكلمة المختلفة:', r.questions[0].text);
ck('اختيارات السؤال الأول', JSON.stringify(r.questions[0].options) === JSON.stringify(['تفاحة', 'موزة', 'كرسي']));
ck('«صح ولا غلط:» اتشالت من نص السؤال', r.questions[4].text === 'كلمة «باب» بتبدأ وبتنتهي بنفس الحرف.', r.questions[4].text);
ck('مفيش أسئلة محتاجة تحديد', !r.questions.some(q => q.needsAnswer) && r.notes.length === 0, JSON.stringify(r.notes));

/* 2) سؤال واحد بس */
r = await P(`اختار الكلمة المختلفة:\nأ- تفاحة\nب- موزة\nج- كرسي\nالصح: ج، كرسي`);
ck('سؤال واحد من غير رقم', brief(r) === 'mcq:2', brief(r));

/* 3) إجابة بالنص بس / حرف بس / حروف لاتينية / علامة ✓ */
r = await P(`1) س؟\na) one\nb) two\nc) three\nAnswer: b\n\n2) س تاني؟\nأ. واحد\nب. اتنين\nالإجابة: اتنين\n\n3) س تالت؟\nأ) x\nب) y ✓\nج) z`);
ck('لاتيني + نص + علامة ✓', brief(r) === 'mcq:1,mcq:1,mcq:1', brief(r));

/* 4) غير واضح = محتاج تحديد (مش تخمين) */
r = await P(`1) س؟\nأ- ا1\nب- ب1\nالصح: د\n\n2) س بدون إجابة\nأ- ا2\nب- ب2\n\n3) صح ولا غلط: جملة\n`);
ck('إجابة مش في الاختيارات = محتاج تحديد', r.questions[0] && r.questions[0].needsAnswer === true, brief(r));
ck('من غير سطر إجابة = محتاج تحديد', r.questions[1] && r.questions[1].needsAnswer === true, brief(r));
ck('صح/غلط من غير إجابة = محتاج تحديد', r.questions[2] && r.questions[2].type === 'tf' && r.questions[2].needsAnswer === true, brief(r));

/* 5) أرقام عربية، سؤال على أكتر من سطر، اختيار على أكتر من سطر */
r = await P(`١- سؤال طويل
بيكمل في السطر التاني؟
أ- اختيار طويل
بيكمل برضه
ب- قصير
الصح: ب`);
ck('أرقام عربية + سطور متكملة', r.questions.length === 1 && r.questions[0].text === 'سؤال طويل بيكمل في السطر التاني؟' && r.questions[0].options[0] === 'اختيار طويل بيكمل برضه' && r.questions[0].correct === 1, JSON.stringify(r.questions));

/* 6) سؤال من غير اختيارات ومش صح/غلط = بيتخطى مع ملاحظة */
r = await P(`1) سؤال من غير اختيارات\n\n2) س؟\nأ- ا\nب- ب\nالصح: أ`);
ck('سؤال من غير اختيارات اتخطّى مع ملاحظة', r.questions.length === 1 && r.notes.length === 1, JSON.stringify(r.notes));

/* 7) نص فاضي + نص عشوائي */
r = await P('');
ck('نص فاضي = مفيش أسئلة', r.questions.length === 0);
r = await P('كلام عادي من غير أسئلة');
ck('نص عشوائي = مفيش أسئلة', r.questions.length === 0);

/* 8) صح/غلط بين قوسين في آخر السؤال، وإجابة «خطأ» */
r = await P(`1) الإنجيل بحسب مرقس هو أقصر الأناجيل (صح أم غلط)\nالإجابة: خطأ`);
ck('(صح أم غلط) في الآخر + «خطأ»', r.questions[0] && r.questions[0].type === 'tf' && r.questions[0].correct === 1 && !/صح/.test(r.questions[0].text), JSON.stringify(r.questions));

/* ---- صيغة من غير حروف (زي ما بتتلصق من الموبايل): سؤال، اختيارات كل واحد في سطر، «الصح : ...»، وسطر صح/غلط لوحده ---- */
const SHOT = '١) مين اذكي كائن\nالإنسان\nالقرد\nالحوت\nالصح : الإنسان\n٢) انجيل متى أول سفر في العهد الجديد\nصح';
r = await P(SHOT);
ck('صيغة الصورة بالظبط: سؤالين (اختيار + صح/غلط) من غير تحذير', brief(r) === 'mcq:0,tf:0' && !r.questions.some(q => q.needsAnswer) && r.notes.length === 0, brief(r) + ' ' + JSON.stringify(r.notes));
ck('نص السؤال الأول من غير الاختيارات', r.questions[0].text === 'مين اذكي كائن', r.questions[0].text);
ck('الاختيارات التلاتة والإجابة «الإنسان»', JSON.stringify(r.questions[0].options) === JSON.stringify(['الإنسان', 'القرد', 'الحوت']) && r.questions[0].correct === 0);
ck('السؤال التاني صح/غلط والإجابة صح', r.questions[1].text === 'انجيل متى أول سفر في العهد الجديد' && r.questions[1].type === 'tf' && r.questions[1].correct === 0, JSON.stringify(r.questions[1]));
r = await P('1) س؟\nواحد\nاتنين\nتلاتة\nالصح: ب\n\n2) سؤال تاني\nخطأ');
ck('إجابة بحرف على اختيارات من غير حروف = بالترتيب (ب = التاني)', r.questions[0] && r.questions[0].correct === 1 && !r.questions[0].needsAnswer, brief(r));
ck('غلط لوحده = صح/غلط إجابته غلط', r.questions[1] && r.questions[1].type === 'tf' && r.questions[1].correct === 1, brief(r));
r = await P('1) مين اذكي كائن\nالإنسان\nالقرد\nالحوت\n2) سؤال تاني؟\n- ا\n- ب\nالصح: ب');
ck('من غير إجابة = محتاج تحديد (مش تخمين)، والتاني بيتفهم بشرطات', r.questions.length === 2 && r.questions[0].needsAnswer === true && r.questions[1].correct === 1 && r.questions[1].options.join() === 'ا,ب', brief(r) + JSON.stringify(r.questions[1]));
r = await P('سؤال بدون رقم؟\nأول\nتاني\nالصح: تاني\n\nسؤال تاني بدون رقم\nصح');
ck('من غير أرقام: بيفصل بسطر فاضي أو بالإجابة', brief(r) === 'mcq:1,tf:0', brief(r));
r = await P('1) سؤال طويل\nبيكمل في سطر تاني؟\nاختيار1\nاختيار2\nالصح: اختيار2');
ck('سؤال على سطرين (آخره علامة استفهام) + اختيارات', r.questions.length === 1 && r.questions[0].text === 'سؤال طويل بيكمل في سطر تاني؟' && r.questions[0].options.length === 2 && r.questions[0].correct === 1, JSON.stringify(r.questions));
r = await P('1) جملة طويلة\nعلى سطرين\nالصح: صح');
ck('جملة صح/غلط على سطرين بإجابة «الصح: صح» ما بتتحولش اختيارات', r.questions.length === 1 && r.questions[0].type === 'tf' && r.questions[0].text === 'جملة طويلة على سطرين', JSON.stringify(r.questions));
await b.close(); console.log(bad ? 'FAILED: ' + bad : 'ALL PASS'); process.exit(bad ? 1 : 0);
