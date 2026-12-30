/* خدمة ثانوي v1.4 - الحضور + إدارة الخدام + توزيعة الاجتماعات
 * التخزين: IndexedDB عبر db.js و data-service.js (لا يوجد localStorage كقاعدة بيانات).
 * البيانات الأولية للمخدومين والخدام لم تعد مكتوبة في الكود؛ هي في data/initial-data.json (اختياري)
 * وتُستورد أيضًا من الإعدادات ← إدارة بيانات الأشخاص. */
const DATA_VERSION = 8; // 3 = صيغة localStorage القديمة، 4 = سجلات IndexedDB، 5 = دورة حياة الاجتماع الموحّد + سجل التدقيق، 6 = حقول واتساب/التواصل للمخدوم + سجل التواصل والافتقاد، 7 = أعياد الميلاد (birthDate بصيغة ISO، حقول kind/birthdayDate في outreach، قوالب الرسائل في settings، إزالة رقم الإرسال التجريبي)، 8 = جولات الافتقاد (مخزنين rounds وroundItems)

const DEFAULT_SEGMENTS = ['الترانيم','الفقرة الافتتاحية','الأسئلة','الدرس'];
const MEETING_STATUSES = ['upcoming','completed','cancelled'];
const GENDERS = ['ولد','بنت','غير محدد'];
const GRADES = ['أولى ثانوي','تانية ثانوي','تالتة ثانوي'];
const EDU_NONE = '__none';
const WEEKDAYS = ['الأحد','الاثنين','الثلاثاء','الأربعاء','الخميس','الجمعة','السبت'];
const WEEKLY_NAME = 'اجتماع الخدمة';
const WEEKS_BACK = 8, WEEKS_AHEAD = 8;

const $ = (id) => document.getElementById(id);
const pad = n => String(n).padStart(2,'0');
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const today = () => ymd(new Date());
function parseYmd(s){const [y,m,d]=s.split('-').map(Number);return new Date(y,m-1,d);}
function addDays(s,n){const d=parseYmd(s);d.setDate(d.getDate()+n);return ymd(d);}
function fridayOnOrBefore(s){return addDays(s,-((parseYmd(s).getDay()-5+7)%7));}
function weekdayName(s){return WEEKDAYS[parseYmd(s).getDay()];}
const esc = (v='') => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const digits = s => String(s||'').replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d));
const phoneDigits = s => digits(s).replace(/\D/g,'');
const normAr = s => digits(String(s||'')).toLocaleLowerCase('ar').replace(/[\u064B-\u065F\u0670\u0640]/g,'').replace(/[أإآٱ]/g,'ا').replace(/ى/g,'ي').replace(/ة/g,'ه').replace(/\s+/g,' ').trim();


/* ===== v1.2: الفقرات والخدام (تهيئة آمنة لا تمس البيانات الموجودة) ===== */
function segmentTemplate(d){const t=d&&d.settings&&Array.isArray(d.settings.segmentTemplate)?d.settings.segmentTemplate.map(x=>String(x||'').trim()).filter(Boolean):[];return t.length?t:DEFAULT_SEGMENTS;}
function newSegment(title,extra){return {id:uid('G'),title:String(title||'').trim(),servantId:'',servantName:'',start:'',end:'',duration:'',notes:'',...(extra||{})};}
function defaultSegments(d){return segmentTemplate(d).map(t=>newSegment(t));}
function normSegment(s){
  const o=s&&typeof s==='object'?s:{};
  const dur=o.duration===''||o.duration==null?'':Number(o.duration);
  return {id:o.id||uid('G'),title:String(o.title||'').trim(),servantId:o.servantId||'',servantName:String(o.servantName||''),start:/^\d{1,2}:\d{2}$/.test(o.start||'')?o.start:'',end:/^\d{1,2}:\d{2}$/.test(o.end||'')?o.end:'',duration:Number.isFinite(dur)&&dur>0?Math.round(dur):'',notes:/^\s*[^\s@]+@[^\s@]+\.[^\s@]+\s*$/.test(o.notes||'')?'':String(o.notes||'')};
}
function validYmd(s){const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(s||'');if(!m)return false;const dt=new Date(+m[1],+m[2]-1,+m[3]);return dt.getFullYear()===+m[1]&&dt.getMonth()===+m[2]-1&&dt.getDate()===+m[3]&&+m[1]>=2000&&+m[1]<=2100;}
function normServant(s){
  const o=s&&typeof s==='object'?s:{};
  return {id:o.id||uid('V'),name:String(o.name||'').trim(),phone:String(o.phone||'').trim(),photo:typeof o.photo==='string'&&o.photo.startsWith('data:image/')?o.photo:'',skill:String(o.skill||'').trim(),notes:String(o.notes||'').trim(),active:o.active!==false,createdAt:o.createdAt||today()};
}

/* إنشاء اجتماع الجمعة تلقائيًا: معرّف ثابت W-YYYY-MM-DD يمنع التكرار مهما تكرر فتح الموقع */
function ensureWeekly(d){
  d.settings=d.settings||{};
  const t=today(), thisFri=fridayOnOrBefore(t);
  if(!d.settings.weeklyStart) d.settings.weeklyStart=addDays(thisFri,-7*WEEKS_BACK);
  /* التكرار يُمنع بالخانة الأصلية (slot) لا بالتاريخ الحالي: تغيير تاريخ اجتماع لا يولّد نسخة جديدة */
  const end=addDays(thisFri,7*WEEKS_AHEAD);
  let changed=false;
  /* القاعدة نفسها في meeting-service.js عشان تتختبر لوحدها: أي صف أسبوعي — ولو ملغي — بيمنع
     توليد جمعته. الاجتماع الملغي بيفضل صف، فما بيرجعش يتولّد على أي جهاز. */
  for(const day of KTMeeting.weeklyMissingDays(d,d.settings.weeklyStart,end)){
    const wp=(window.KTRole&&KTRole.isTestAdmin&&KTRole.isTestAdmin())?'test-':'';
    d.meetings.push({id:wp+'W-'+day,date:day,slot:day,name:WEEKLY_NAME,grade:'',type:'weekly',status:day<t?'completed':'upcoming',lifecycle:'preparing',startTime:'',endTime:'',notes:'',segments:defaultSegments(d),createdAt:new Date().toISOString()});changed=true;
  }
  /* الاجتماع القادم الذي مضى تاريخه يصبح «مكتمل» تلقائيًا (يمكن تعديله يدويًا) */
  d.meetings.forEach(m=>{if(m.status==='upcoming'&&validYmd(m.date)&&m.date<t){m.status='completed';changed=true;}});
  return changed;
}

/* Migration/تطبيع آمن: لا يحذف شيئًا، يضيف الحقول الجديدة فقط ويزيل أي تكرار في (اجتماع، مخدوم).
 * ctx.initial: محتوى data/initial-data.json إن وُجد (اختياري). يُستخدم فقط في التثبيت الجديد
 *   أو عند ترحيل بيانات أقدم من الإصدار 3 (كما كان يفعل الكود القديم)، ولا يستبدل أي سجل موجود. */
function migrate(d,ctx){
  ctx=ctx||{};
  const initial=ctx.initial||null;
  const seedStudents=initial&&Array.isArray(initial.students)?initial.students:[];
  const seedServants=initial&&Array.isArray(initial.servants)?initial.servants:[];
  const useSeeds=!!initial&&(ctx.fresh||(ctx.legacyVersion||1)<3);
  const seedById=new Map(seedStudents.map(s=>[s.id,s]));
  const students=(Array.isArray(d.students)?d.students:[]).filter(s=>s&&typeof s==='object').map(s=>{
    const o={...s};
    if(!o.id)o.id=uid('S'); // معرّف دائم للسجلات القديمة التي بلا معرّف
    if(!GENDERS.includes(o.gender)){const seed=seedById.get(o.id);o.gender=(seed&&seed.name===o.name&&GENDERS.includes(seed.gender)&&seed.gender)||'غير محدد';}
    if(o.active===undefined)o.active=true;
    KTContacts.migrateStudent(o);   // الحقول الجديدة للأرقام: آمنة ولا تكرر ولا تحذف شيئًا
    return o;
  });
  // أضف السجلات الأولية الناقصة دون المساس بالسجلات الموجودة.
  const studentIds=new Set(students.map(s=>s.id));
  if(useSeeds)seedStudents.forEach(seed=>{
    if(seed&&seed.id&&!studentIds.has(seed.id)){const ns={...seed};KTContacts.migrateStudent(ns);students.push(ns);studentIds.add(seed.id);}
  });
  const mMap=new Map();
  const t0=today();
  (Array.isArray(d.meetings)?d.meetings:[]).forEach(m=>{if(m&&typeof m==='object'){
    const mid=m.id||uid('M');
    if(mMap.has(mid))return;
    const type=m.type||'legacy';
    mMap.set(mid,{...m,id:mid,type,
      slot:type==='weekly'?(m.slot||m.date):m.slot,
      status:MEETING_STATUSES.includes(m.status)?m.status:(m.date<t0?'completed':'upcoming'),
      startTime:/^\d{1,2}:\d{2}$/.test(m.startTime||'')?m.startTime:'',endTime:/^\d{1,2}:\d{2}$/.test(m.endTime||'')?m.endTime:'',
      notes:String(m.notes||''),
      segments:Array.isArray(m.segments)?m.segments.map(normSegment):defaultSegments(d)});
  }});
  const sMap=new Map();
  (Array.isArray(d.servants)?d.servants:[]).forEach(x=>{const s=normServant(x);if(s.name&&!sMap.has(s.id))sMap.set(s.id,s);});
  const servantNames=new Set([...sMap.values()].map(s=>normAr(s.name)));
  if(useSeeds)seedServants.forEach(seed=>{
    const key=normAr(seed.name);
    if(key&&!servantNames.has(key)){const n=normServant(seed);if(!sMap.has(n.id)){sMap.set(n.id,n);servantNames.add(key);}}
  });
  const aMap=new Map();
  (Array.isArray(d.attendance)?d.attendance:[]).forEach(a=>{if(a&&a.meetingId&&a.studentId){const k=a.meetingId+'|'+a.studentId;const prev=aMap.get(k);aMap.set(k,{...a,id:a.id||(prev&&prev.id)||uid('A')});}});
  const aLog=new Map();(Array.isArray(d.auditLog)?d.auditLog:[]).forEach(e=>{if(e&&e.id&&e.meetingId&&!aLog.has(e.id))aLog.set(e.id,e);});
  const oMap=new Map();(Array.isArray(d.outreach)?d.outreach:[]).forEach(r=>{if(r&&r.id&&r.studentId&&!oMap.has(r.id))oMap.set(r.id,r);});
  /* جولات الافتقاد: مخزنين جديدين. أي ملف قديم مفيهوش الحقلين بيفضل شغّال زي ما هو (قائمتين فاضيتين). */
  const rdMap=new Map();(Array.isArray(d.rounds)?d.rounds:[]).forEach(r=>{if(r&&r.id&&!rdMap.has(r.id))rdMap.set(r.id,{...r,status:r.status==='closed'?'closed':'open',name:String(r.name||'جولة افتقاد'),from:String(r.from||''),to:String(r.to||'')});});
  const riMap=new Map();(Array.isArray(d.roundItems)?d.roundItems:[]).forEach(r=>{if(r&&r.id&&r.studentId&&r.roundId&&!riMap.has(r.id))riMap.set(r.id,{...r,status:['pending','visited','unreachable'].includes(r.status)?r.status:'pending',method:['whatsapp','call','visit'].includes(r.method)?r.method:'',reason:String(r.reason||''),note:String(r.note||'')});});
  const out={version:DATA_VERSION,students,meetings:[...mMap.values()],attendance:[...aMap.values()],servants:[...sMap.values()],auditLog:[...aLog.values()],outreach:[...oMap.values()],rounds:[...rdMap.values()],roundItems:[...riMap.values()],settings:{...(d.settings||{})}};
  KTContacts.ensureSettings(out.settings);   // v2.3: يزيل الرقم التجريبي القديم فقط (لا رقم مرسل في النظام)
  KTBirthday.normalizeSettings(out.settings);   // قوالب أعياد الميلاد والخادم المسؤول: فحص الأنواع فقط، لا حذف لقالب صالح
  KTMeeting.ensureLifecycle(out);   // يُعلِّم السجلات القديمة «تحتاج مراجعة» دون المساس ببياناتها
  ensureWeekly(out);
  return out;
}
/* الحالة الحية (نسخة عاملة في الذاكرة). مصدرها الدائم IndexedDB، وتُحفظ عبر trySave() */
const db=KTData.state;
let activeView='dashboard', selectedStudentId=null, selectedMeetingId=null;
function uid(prefix){const t=(window.KTRole&&KTRole.isTestAdmin&&KTRole.isTestAdmin())?'test-':'';return t+prefix+'-'+Date.now().toString(36)+'-'+Math.random().toString(36).slice(2,7);}

function toast(msg){const el=$('toast');el.textContent=msg;el.classList.add('show');clearTimeout(toast.timer);toast.timer=setTimeout(()=>el.classList.remove('show'),2600);}
function activeStudents(){return db.students.filter(s=>s.active!==false);}
function studentById(id){return db.students.find(s=>s.id===id);}
function meetingById(id){return db.meetings.find(m=>m.id===id);}
function statusLabel(s){return s==='present'?'حاضر':s==='absent'?'غائب':s==='excused'?'معتذر':'لم يسجل';}
function fmtDate(d){if(!d)return '—';const [y,m,day]=d.split('-');return `${day}/${m}/${y}`;}
function genderChip(g){return g==='ولد'?'<span class="chip boy">ولد</span>':g==='بنت'?'<span class="chip girl">بنت</span>':'<span class="chip">النوع غير محدد</span>';}
function entriesOf(meetingId){return db.attendance.filter(a=>a.meetingId===meetingId);}
function meetingLabel(m){
  const tag=m.date===today()?' (اليوم)':'';
  const extra=m.type==='weekly'?'':(m.type==='manual'?' · إضافي':'')+(m.grade?' · '+m.grade:'');
  const st=m.status==='cancelled'?' · ملغي':'';
  return `${m.name} — ${weekdayName(m.date)} ${fmtDate(m.date)}${tag}${extra}${st}`;
}
function defaultMeetingId(){
  const t=today();
  /* الاجتماع الملغي مش «الاجتماع الحالي»: الشاشة ما تفتحش عليه افتراضيًا. */
  const weekly=db.meetings.filter(m=>m.type==='weekly'&&m.status!=='cancelled').sort((a,b)=>b.date.localeCompare(a.date));
  const cur=weekly.find(m=>m.date===t)||weekly.find(m=>m.date<=t)||weekly[weekly.length-1]||db.meetings[0];
  return cur?cur.id:null;
}
const VALID_VIEWS=new Set(['dashboard','students','attendance','servants','plans','outreach','contests','regularity','reports','promotion','settings']);
const VIEW_LABEL={dashboard:'الرئيسية',students:'المخدومون',attendance:'الحضور',servants:'الخدام',plans:'التوزيعة',outreach:'التواصل',contests:'المسابقات',regularity:'الانتظام',reports:'التقارير',promotion:'ترقية السنة',settings:'الإعدادات'};
/* ===== رسم عند الطلب =====
   قبل كده كل الشاشات (٨) كانت بتترسم مع بعض عند التشغيل، فالموبايل البطيء كان بيستنى
   شغل مش شايفه. دلوقتي الشاشة الظاهرة بس هي اللي بتترسم، والباقي بيتعلّم «متسخ» وبيترسم
   أول ما تتفتح. أي تغيير في البيانات بيعلّم الكل متسخ، فمافيش شاشة بتفضل قديمة. */
const dirtyViews=new Set(VALID_VIEWS);   /* في الأول كل الشاشات «متسخة» = لسه ما اترسمتش */
function markAllDirty(){VALID_VIEWS.forEach(v=>dirtyViews.add(v));}
const VIEW_RENDER={
  dashboard:()=>renderDashboard(),
  students:()=>renderStudents(),
  attendance:()=>KTAttendance.refresh(),
  reports:()=>renderReports(),
  servants:()=>{if(typeof renderServants==='function')renderServants();},
  plans:()=>{if(typeof refreshPlanViews==='function')refreshPlanViews();},
  outreach:()=>{if(window.KTOutreachUI)(KTOutreachUI.refresh||KTOutreachUI.render).call(KTOutreachUI);},
  contests:()=>{if(window.KTContestUI)KTContestUI.render();},
  regularity:()=>{if(window.KTRegularityUI)KTRegularityUI.render();},
  promotion:()=>{if(window.KTPromotionUI)KTPromotionUI.render();},
  /* الإعدادات ما كانتش في الخريطة: كانت بتترسم مرة واحدة وقت الفتح، فلو ملفاتها
     (الفريق/مركز البيانات/النسخ على Drive) وصلت بعد كده ما كانش فيه حاجة تعيد رسمها. */
  settings:()=>{if(window.KTSettings&&KTSettings.render)KTSettings.render();}
};
function renderViewNow(view,force){
  if(!force&&!dirtyViews.has(view))return;
  const fn=VIEW_RENDER[view];
  const ok=fn?safeRender(VIEW_LABEL[view]||view,fn):true;
  dirtyViews.delete(view);
  /* علامة «فيه شاشة اترسمت» للشبكة اللي في index.html: بيها بس تبطّل تشوف إن التطبيق اتعلّق */
  try{
    /* «اترسمت» معناها إن الرسم خلص من غير خطأ — مش إن الشاشة فيها نص.
       الصفحة الميتة كان فيها ماركب ثابت، فالشبكة كانت بتفتكرها سليمة. */
    if(ok&&view===activeView){
      const el=document.getElementById(view+'View');
      if(el&&(el.textContent||'').trim().length>10)window.__ktRendered=true;
    }
  }catch(_){ }
}
const NAV_STATE_KEY='kt-navigation-state-v1';
function readNavigationState(){
  try{const value=JSON.parse(sessionStorage.getItem(NAV_STATE_KEY)||'null');return value&&typeof value==='object'?value:null;}catch(_){return null;}
}
function saveNavigationState(){
  try{sessionStorage.setItem(NAV_STATE_KEY,JSON.stringify({view:activeView,scrollY:Math.max(0,window.scrollY||window.pageYOffset||0)}));}catch(_){}
}
function routeViewFromHash(){
  const raw=(location.hash||'').replace(/^#/, '');
  const params=new URLSearchParams(raw);
  const value=params.get('view') || raw;
  if(VALID_VIEWS.has(value))return value;
  const saved=readNavigationState();
  return saved&&VALID_VIEWS.has(saved.view)?saved.view:'dashboard';
}
// نحفظ موضع المستخدم في نفس علامة التبويب حتى بعد Reload، دون تخزين أي بيانات شخصية.
try{if('scrollRestoration' in history)history.scrollRestoration='manual';}catch(_){}
let navSaveFrame=0;
window.addEventListener('scroll',()=>{
  if(navSaveFrame)return;
  navSaveFrame=requestAnimationFrame(()=>{navSaveFrame=0;saveNavigationState();});
},{passive:true});
window.addEventListener('beforeunload',saveNavigationState);
function go(view,options={}){
  /* «جولات الافتقاد» بقت تبويب جوه «التواصل والافتقاد» — أي رابط أو زر قديم بيفتحها كده. */
  if(view==='rounds'){const t=document.querySelector('#outTabs [data-otab="rounds"]');go('outreach',options);if(t)t.click();return;}
  if(!VALID_VIEWS.has(view))view='dashboard';
  activeView=view;
  // حفظ الصفحة في عنوان الموقع حتى تظل هي نفسها بعد Reload أو فتح الرابط مرة أخرى.
  if(!options.fromHistory){
    const nextHash='#view='+encodeURIComponent(view);
    if(location.hash!==nextHash)location.hash=nextHash;
  }
  document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id===view+'View'));
  document.querySelectorAll('.nav-item').forEach(b=>b.classList.toggle('active',b.dataset.view===(view==='attendance'?'plans':view)));
  /* الشاشة اللي ملفاتها لسه ما نزلتش على الجهاز: بنجيبها الأول وبعدين نرسم.
     «الرئيسية» استثناء: بترسم باللي موجود فورًا، وملفاتها (التقويم والسنكسار) بتكمّل بعدها. */
  let lazyWaiting=false;
  /* شاشة ملفاتها خلصت تحميل ومفيش عليها تحميل جارٍ: أي نوتة «جارٍ تحميل» عليها بقت كدبة */
  try{ if(window.KTLoad&&!KTLoad.missing(view).length) KTLoad.clear(view); }catch(_){ }
  if(window.KTLoad){
    if(KTLoad.isPost(view)){
      /* لو ملفات «الرئيسية» ما جتش (جهاز جديد والنت مقطوع) الكروت بتكمّل ناقصة من غير ما
         تقول ليه. نفس كلام الشاشات التانية لازم يظهر هنا كمان. */
      KTLoad.need(view).then(()=>{KTLoad.clear(view);dirtyViews.add(view);if(activeView===view){renderViewNow(view,true);}}).catch(()=>{if(activeView===view)KTLoad.showOffline(view);});
    }else if(KTLoad.missing(view).length){
      lazyWaiting=true;
      KTLoad.showLoading(view);
      /* النوتة بتتشال أول ما الملفات توصل، مهما كان المستخدم واقف على شاشة تانية:
         قبل كده كانت بتتشال بس وهو واقف على نفس الشاشة، فلو خرج وهو مستني كانت بتفضل
         فوق المحتوى للأبد (شوف lazy.js: clear). */
      KTLoad.need(view).then(()=>{KTLoad.clear(view);dirtyViews.add(view);if(activeView===view){renderViewNow(view,true);}})
        .catch(()=>{if(activeView===view)KTLoad.showOffline(view);});
    }
  }
  /* الشاشة بتترسم لو متسخة (أو أول مرة)، جوه حارسها: شاشة تفشل ما تمنعش التنقل */
  if(!lazyWaiting)renderViewNow(view,false); else dirtyViews.add(view);
  if(options.restorePosition){
    const saved=readNavigationState();
    const y=saved&&saved.view===view&&Number.isFinite(Number(saved.scrollY))?Math.max(0,Number(saved.scrollY)):0;
    requestAnimationFrame(()=>{window.scrollTo({top:y,behavior:'auto'});saveNavigationState();});
  }else{
    window.scrollTo({top:0,behavior:options.fromHistory?'auto':'smooth'});
    saveNavigationState();
  }
}
// يدعم أزرار الرجوع/التقدم في المتصفح مع احترام حماية التغييرات غير المحفوظة.
window.addEventListener('hashchange',()=>{
  const next=routeViewFromHash();
  if(next===activeView)return;
  const result=go(next,{fromHistory:true});
  if(result&&typeof result.then==='function')result.then(ok=>{
    if(ok===false)history.replaceState(null,'', '#view='+encodeURIComponent(activeView));
  });
});
document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>go(b.dataset.view)));
document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>go(b.dataset.go)));

function renderDashboard(){
  $('totalStat').textContent=activeStudents().length;
  const t=today();
  const recorded=db.meetings.filter(m=>entriesOf(m.id).length);
  $('meetingsStat').textContent=recorded.length;
  const last=[...recorded].sort((a,b)=>b.date.localeCompare(a.date))[0];
  $('gradeCards').innerHTML=GRADES.map(g=>`<button class="grade-card" data-grade="${g}"><span>${g}</span><strong>${activeStudents().filter(s=>s.grade===g).length}</strong><em>عرض المخدومين ←</em></button>`).join('');
  $('gradeCards').querySelectorAll('[data-grade]').forEach(b=>b.addEventListener('click',()=>{go('students');$('gradeFilter').value=b.dataset.grade;renderStudents();}));
  // بطاقة اجتماع الجمعة
  const weekly=db.meetings.filter(m=>m.type==='weekly');
  const todayAll=weekly.find(m=>m.date===t);
  /* جمععة ملغية مش «جاهزة لتسجيل الحضور»: البطاقة بتقول ملغي وسببها، وبتحذف دعوة الحضور،
     و«القادم» بياخد أول جمعة مش ملغية. */
  const cancelledToday=todayAll&&todayAll.status==='cancelled'?todayAll:null;
  const todayM=cancelledToday?null:todayAll;
  const next=todayM||weekly.filter(m=>m.date>t&&m.status!=='cancelled').sort((a,b)=>a.date.localeCompare(b.date))[0];
  /* «توزيعة الفقرات» شاشتها (plan.js) بتتحمّل وقت الحاجة، فكل نداء لازم يكون معاه بديل.
     التعريف هنا فوق الفرعين: كان معرّف جوه فرع «الاجتماع القادم» بس، وفرع «اجتماع ملغي»
     كان بينادي اسم مش موجود في نطاقه أصلًا — فالزرار كان بيرمي خطأ وما بيعملش حاجة. */
  const planFallback=()=>{go('plans');};
  const openPlanLazy=(id,fallback)=>{if(window.KTLoad){KTLoad.need('plans').then(()=>{go('plans');if(typeof openPlan==='function')openPlan(id);}).catch(()=>{if(fallback)fallback();});return;}if(typeof openPlan==='function'){go('plans');openPlan(id);}else if(fallback)fallback();};
  /* «توزيعة الفقرات» بيعدّلها أمين الخدمة بس (kt__servant_check بيرفض أي تغيير في
     meetings غير lifecycle وattendanceCompletedAt)، فما ينفعش تتولد أصلًا للخادم. */
  const canPlan = !(window.KTRole && window.KTRole.isServant && window.KTRole.isServant());
  if(cancelledToday){
    $('nextMeetingCard').innerHTML=`<div class="next-meeting-main"><span class="eyebrow">اجتماع اليوم</span><strong>${WEEKLY_NAME}</strong><small>ملغي · ${esc(cancelledToday.cancelledReason||'—')}${cancelledToday.cancelledBy?' · '+esc(cancelledToday.cancelledBy):''}</small></div><div class="next-actions">${canPlan ? '<button class="secondary-btn" id="openNextPlan">توزيعة الفقرات</button>' : ''}</div>`;
    const b1=$('openNextPlan'); if(b1)b1.addEventListener('click',()=>{openPlanLazy(cancelledToday.id,planFallback);});
  } else if(next){
    const n=entriesOf(next.id).length;
    $('nextMeetingCard').innerHTML=`<div class="next-meeting-main"><span class="eyebrow">${todayM?'اجتماع اليوم':'الاجتماع القادم'}</span><strong>${WEEKLY_NAME}</strong><small>${weekdayName(next.date)} ${fmtDate(next.date)}${n?` · ${n} حالة مسجلة`:' · جاهز لتسجيل الحضور'}</small></div><div class="next-actions"><button class="primary-btn" id="openNextMeeting">${todayM?'سجّل الحضور':'فتح الاجتماع'}</button>${canPlan ? '<button class="secondary-btn" id="openNextPlan">توزيعة الفقرات</button>' : ''}</div>`;
    /* plan.js بقى بيتحمّل وقت الحاجة: بنجيبه الأول، ولو ما جاش (نت مقطوع) بنرجع لطريق الحضور
     بدل ما الزرار ما يعملش حاجة خالص. */
  $('openNextMeeting').addEventListener('click',()=>{if(!todayM)openPlanLazy(next.id,()=>{KTAttendance.setMeeting(next.id);go('attendance');});else{KTAttendance.setMeeting(next.id);go('attendance');}});
    const b2=$('openNextPlan'); if(b2)b2.addEventListener('click',()=>{openPlanLazy(next.id,planFallback);});
  } else $('nextMeetingCard').innerHTML='';
  /* «توزيعة الفقرات» بيعدّلها أمين الخدمة بس (kt__servant_check بيرفض أي تغيير في
     meetings غير lifecycle وattendanceCompletedAt)، فما ينفعش تتعرض للخادم وتترفض عند الحفظ. */
  /* زرار «تسجيل حضور» بياخد الاجتماع اللي البطاقة بتسمّيه، مش الافتراضي بتاع شاشة الحضور.
     كان فيه مُنتقيين مختلفين: البطاقة بتقرا آخر اجتماع مسجّل، والزرار بيروح لشاشة الحضور
     اللي بتفتح اجتماع اليوم/القادم — فاللي يشوف «تجريبي 25/12» بيفتح «الخدمة 01/01».
     والزرار مبقاش عليه data-go: كان عليه مستمع تاني بينقل لشاشة الحضور، فحماية «الاجتماع مش
     موجود» كانت بتردع ثم المستمع التاني ينقل برضه — والزرار ليه مالك واحد للتنقّل. */
  const lastBtn=()=>$('lastMeetingBtn');
  if(!last){$('presentStat').textContent='—';$('absentStat').textContent='—';$('lastMeetingDate').textContent='لا توجد اجتماعات مسجلة حضورها حتى الآن';$('lastMeetingSummary').className='empty-state compact';$('lastMeetingSummary').textContent='ابدأ بتسجيل حضور أول اجتماع للخدمة.';const lb0=lastBtn();if(lb0){delete lb0.dataset.meeting;wireLastBtn(lb0);}return;}
  const entries=entriesOf(last.id);
  const present=entries.filter(a=>a.status==='present').length, absent=entries.filter(a=>a.status==='absent').length, excused=entries.filter(a=>a.status==='excused').length;
  $('presentStat').textContent=present;$('absentStat').textContent=absent;
  $('lastMeetingDate').textContent=`${last.name} · ${fmtDate(last.date)}`;
  /* نفس الاجتماع بالظبط: المعرّف بيتحط من نفس المتغيّر اللي البطاقة بتعرضه، والزرار بيودّي عليه. */
  /* الزرار ليه مالك واحد للتنقّل، والسلوك بيتقرر وقت الضغط:
     - البطاقة بتسمّي اجتماع وموجود  → الشاشة تفتح عليه
     - البطاقة بتسمّي اجتماع مش موجود → رسالة، وما نتحركش، والبطاقة تتحدّث
     - البطاقة مش بتسمّي حاجة (مفيش حضور مسجّل لسه) → الشاشة تفتح بافتراضيها، وده صح:
       مفيش خطر إنها تفتح «اجتماع تاني» لأن مفيش اجتماع مسمّى أصلًا. */
  /* إعلان دالة مش const: الاتنين اللي تحت بينادوا عليه، والحالة الفاضية قبل تعريفه.
     const كان بيوقع في TDZ (Cannot access before initialization) على الحالة دي بالظبط. */
  function wireLastBtn(lb){
    if(!lb||lb.dataset.wired)return;
    lb.dataset.wired='1';
    lb.addEventListener('click',ev=>{
      const id=lb.dataset.meeting||'';
      ev.preventDefault();ev.stopPropagation();
      if(!id){go('attendance');return;}
      try{const known=(KTData.state.meetings||[]).some(x=>x&&x.id===id);
        if(!known){toast('الاجتماع ده ما بقاش موجود — البطاقة هتتحدث');try{renderDashboard();}catch(__){}return;}}catch(__){}
      try{KTAttendance.setMeeting(id);}catch(_){try{toast('مش قادر أفتح الاجتماع ده — جرّب تاني.');}catch(__){}return;}
      go('attendance');
    });
  }
  {const lb=lastBtn();if(lb){lb.dataset.meeting=last.id;wireLastBtn(lb);}}
  $('lastMeetingSummary').className='';$('lastMeetingSummary').innerHTML=`<div class="stats-grid" style="margin:0"><article class="stat-card"><span class="stat-label">حاضر</span><strong>${present}</strong></article><article class="stat-card"><span class="stat-label">غائب</span><strong>${absent}</strong></article></div>${excused?`<p class="muted" style="margin:10px 0 0;font-size:12px">معتذر: ${excused}</p>`:''}`;
}

/* ===== المخدومون: بحث وفلاتر (AND بين كل الشروط) ===== */
/* كل أرقام المخدوم (واتساب/تواصل/إضافية/قديم) للبحث فقط */
function studentPhoneKeys(s){return [s.whatsappNumber,s.contactNumber,s.phone,...(s.additionalPhones||[]).map(p=>p.number)].map(phoneDigits).filter(Boolean);}
function filteredStudents(){
  const q=normAr($('studentSearch').value), qDigits=phoneDigits($('studentSearch').value);
  const gender=$('genderFilter').value, grade=$('gradeFilter').value, education=$('educationFilter').value, status=$('statusFilter').value;
  return db.students.filter(s=>{
    const isActive=s.active!==false;
    const textOk=!q||normAr(s.name).includes(q)||(qDigits.length>0&&studentPhoneKeys(s).some(k=>k.includes(qDigits)));
    const genderOk=!gender||(s.gender||'غير محدد')===gender;
    const gradeOk=!grade||s.grade===grade;
    const eduOk=!education||(education===EDU_NONE?!s.education:s.education===education);
    const statusOk=status==='all'||(status==='active'&&isActive)||(status==='inactive'&&!isActive);
    return textOk&&genderOk&&gradeOk&&eduOk&&statusOk&&(!window.KTStudentsUI||KTStudentsUI.extraOk(s));
  }).sort((a,b)=>KTText.name(a).localeCompare(KTText.name(b),'ar'));
}
function renderStudents(){
  const arr=filteredStudents();
  if(window.KTStudentsUI&&KTStudentsUI.render){KTStudentsUI.render(arr);return;}   /* واجهة المخدومين الجديدة (students-ui.js)؛ ما بعد هذا السطر هو العرض القديم الاحتياطي */
  $('studentsCount').textContent=`${arr.length} مخدوم مطابق من أصل ${db.students.length}`;
  $('studentsList').innerHTML=arr.length?arr.map(s=>`<article class="student-card ${s.active===false?'inactive':''}"><div class="avatar ${s.gender==='ولد'?'boy':s.gender==='بنت'?'girl':''}">${s.photo&&String(s.photo).startsWith('data:image/')?`<img alt="" src="${esc(s.photo)}">`:esc(KTText.name(s).split(/\s+/)[0]?.slice(0,1)||'؟')}</div><div class="student-main"><strong>${esc(KTText.name(s))}</strong>${KTText.badName(s)?'<span class="chip orange">اسم غير صالح</span>':''}<div class="student-meta">${genderChip(s.gender)}<span class="chip">${esc(s.grade)}</span><span class="chip">${s.education?'تعليم '+esc(s.education):'نوع التعليم غير محدد'}</span>${s.active===false?'<span class="chip orange">غير نشط</span>':''}</div><div class="student-meta">${s.whatsappNumber?`<span class="chip green" title="رقم واتساب المخدوم">واتساب: ${esc(s.whatsappNumber)}</span>`:'<span class="chip orange">لا يوجد رقم واتساب</span>'}${s.contactNumber&&!s.sameWhatsappContact?`<span class="chip" title="رقم التواصل">تواصل: ${esc(s.contactNumber)}</span>`:''}${(s.additionalPhones||[]).length?`<span class="chip navy">+${(s.additionalPhones||[]).length} رقم إضافي</span>`:''}</div></div><div class="student-actions"><button class="mini-btn" data-details="${s.id}">الملف</button><button class="mini-btn admin-only" data-edit="${s.id}">تعديل</button></div></article>`).join(''):'<div class="panel empty-hint">لا توجد نتائج مطابقة لهذه الفلاتر. جرّب تغيير البحث أو اضغط «مسح الفلاتر».</div>';
  $('studentsList').querySelectorAll('[data-details]').forEach(b=>b.addEventListener('click',()=>window.KTQR?KTQR.openProfile(b.dataset.details):openDetails(b.dataset.details)));
  $('studentsList').querySelectorAll('[data-edit]').forEach(b=>b.addEventListener('click',()=>openStudentForm(b.dataset.edit)));
}
['studentSearch','genderFilter','gradeFilter','educationFilter','statusFilter'].forEach(id=>$(id).addEventListener(id==='studentSearch'?'input':'change',renderStudents));
$('clearFiltersBtn').addEventListener('click',()=>{
  $('studentSearch').value='';$('genderFilter').value='';$('gradeFilter').value='';$('educationFilter').value='';$('statusFilter').value='active';if(window.KTStudentsUI)KTStudentsUI.reset();renderStudents();
});
$('addStudentBtn').addEventListener('click',()=>openStudentForm());

/* تصدير Excel مستقل: يستخدم نفس نتائج البحث والفلاتر الظاهرة دون تعديل البيانات. */
function exportFilteredStudentsXlsx(){
  if(!(window.KTRole&&KTRole.guardExport()))return; /* I53: تصدير بيانات المخدومين لأمين الخدمة بس */
  const list=filteredStudents();
  if(!list.length){toast('لا توجد مخدومون مطابقون للتصدير');return;}
  if(!window.KTXlsxExport){toast('تعذر تحميل أداة تصدير Excel');return;}
  const rows=[['م','كود المخدوم','اسم المخدوم','النوع','الصف الدراسي','نوع التعليم','رقم واتساب','رقم التواصل','أرقام إضافية','تاريخ الميلاد','العنوان','الحالة','ملاحظات','لا يوجد واتساب']];
  list.forEach((s,i)=>{
    const extra=(Array.isArray(s.additionalPhones)?s.additionalPhones:[]).map(p=>{if(typeof p==='string')return p;const n=p&&p.number?p.number:'';const owner=p&&(p.ownerType||p.relationship)?` (${[p.ownerType,p.relationship].filter(Boolean).join(' - ')})`:'';return n+owner;}).filter(Boolean).join(' | ');
    rows.push([String(i+1),s.id||'',s.name||'',s.gender||'غير محدد',s.grade||'',s.education||'غير محدد',s.whatsappNumber||'',s.contactNumber||s.phone||'',extra,s.birthDate||s.birthDateLegacy||'',s.address||'',s.active===false?'غير نشط':'نشط',s.notes||'',s.noWhatsapp?'نعم':'']);
  });
  try{KTXlsxExport.create(rows,`مخدومو-خدمة-ثانوي-${today()}.xlsx`);toast(`تم تجهيز ملف Excel بعدد ${list.length} مخدوم`);}
  catch(e){console.error('XLSX export failed',e);toast('تعذر إنشاء ملف Excel: '+(e.message||'خطأ غير معروف'));}
}
$('exportStudentsXlsxBtn').addEventListener('click',exportFilteredStudentsXlsx);

/* ===== تاريخ الميلاد (v2.3): منتقي تاريخ + ISO. النص القديم الحر (مثل «5/25») يُحفظ ولا يُمحى ولا يُخمَّن. ===== */
function initBirthField(s){
  const inp=$('studentBirth'),note=$('studentBirthLegacy'),err=$('studentBirthError');
  inp.max=today();err.textContent='';note.hidden=true;note.textContent='';
  const c=KTBirthday.classify(s&&s.birthDate,today());
  inp.value=c.kind==='iso'?c.iso:'';
  if(c.kind==='legacy'||c.kind==='invalid'){note.hidden=false;note.textContent='القيمة القديمة المسجّلة: «'+c.text+'» — غير كاملة فلا يُحسب بها عيد ميلاد. اختر التاريخ الكامل (يُحفظ النص القديم تلقائيًا في سجل المخدوم).';}
}
/* يعيد { ok, error, fields } — fields تُدمج في سجل المخدوم. لا تُمسح قيمة قديمة إلا باستبدالها بتاريخ كامل (وتُحفظ نسخة منها). */
function readBirthField(existing){
  const v=KTBirthday.validateInput($('studentBirth').value,today());
  if(!v.ok)return {ok:false,error:v.error};
  const prev=existing&&typeof existing.birthDate==='string'?existing.birthDate.trim():'';
  const prevKind=KTBirthday.classify(prev,today()).kind;
  if(v.empty){
    if(prevKind==='legacy'||prevKind==='invalid')return {ok:true,fields:{birthDate:prev}};   // نبقيها كما هي
    return {ok:true,fields:{birthDate:''}};
  }
  const f={birthDate:v.iso};
  if((prevKind==='legacy'||prevKind==='invalid')&&!(existing&&existing.birthDateLegacy))f.birthDateLegacy=prev;   // أرشفة النص القديم
  return {ok:true,fields:f};
}
function birthDetailValue(s){
  const c=KTBirthday.classify(s.birthDate,today());
  if(c.kind==='iso'){const age=KTBirthday.currentAge(c,today()),nx=KTBirthday.nextOccurrence(c,today());return KTBirthday.dmy(c.iso)+(age!=null?' — العمر الحالي: '+age+' سنة':'')+(nx?' — عيد الميلاد القادم: '+KTBirthday.dmy(nx.date):'');}
  if(c.kind==='legacy'||c.kind==='invalid')return c.text+' (قيمة قديمة غير مكتملة — استكمل التاريخ)';
  return 'غير مسجل';
}

/* حقول بيانات المخدوم الأساسية: أمين الخدمة بس. الخادم يفتح النموذج لتصحيح
   أرقام التواصل فقط (افتقاد)، والحقول دي مقفولة عنده عشان ميعدّلش حاجة
   السيرفر هيرفضها أو يتجاهلها بصمت (I47). الحماية الحقيقية على السيرفر. */
const STUDENT_PROTECTED_INPUTS=['studentName','studentGender','studentEducation','studentGrade','studentBirth','studentAddress','studentNotes','studentActive'];
function openStudentForm(id=null){
  const s=id?studentById(id):null;
  const servant=!!(window.KTRole&&KTRole.isServant());
  if(servant&&!s){toast('إضافة المخدومين لأمين الخدمة بس');return;}
  $('studentForm').reset();$('studentId').value=s?.id||'';
  $('studentDialogTitle').textContent=servant?'تصحيح أرقام التواصل':(s?'تعديل بيانات المخدوم':'إضافة مخدوم');
  $('studentName').value=s?.name||'';KTContactsUI.initForm(s);
  $('studentGender').value=GENDERS.includes(s?.gender)?s.gender:'غير محدد';
  $('studentEducation').value=s?.education||'';$('studentGrade').value=s?.grade||'أولى ثانوي';initBirthField(s);
  $('studentAddress').value=s?.address||'';$('studentNotes').value=s?.notes||'';$('studentActive').checked=s?s.active!==false:true;
  STUDENT_PROTECTED_INPUTS.forEach(fid=>{$(fid).disabled=servant;});
  $('studentDialog').showModal();
}
function closeStudentForm(){$('studentDialog').close();}
$('closeStudentDialog').addEventListener('click',closeStudentForm);$('cancelStudentBtn').addEventListener('click',closeStudentForm);
$('studentForm').addEventListener('submit',async e=>{
  e.preventDefault();const id=$('studentId').value;const name=$('studentName').value.replace(/\s+/g,' ').trim();
  if(!name){toast('اكتب اسم المخدوم');return;}
  if(id&&!studentById(id)){toast('هذا المخدوم لم يعد موجودًا');closeStudentForm();renderStudents();return;}
  if(!KTContactsUI.validate()){toast('راجع أرقام الهاتف');return;}
  const servant=!!(window.KTRole&&KTRole.isServant());
  if(servant&&!id){toast('إضافة المخدومين لأمين الخدمة بس');return;}
  const ct=KTContactsUI.collect();
  let data;
  if(servant){
    /* الخادم يبعت حقول التواصل بس، من غير إعادة بناء السجل: الحقول المحمية
       تفضل زي ما وصلته من السيرفر بالحرف، فمفيش تعديل صامت ولا رفض مفاجئ.
       additionalPhones مش من صلاحيته (أرقام أقارب) فمتتبعتش أصلًا. */
    const {additionalPhones:_omit,...contact}=ct;
    data={...contact,phone:ct.contactNumber,phoneOwner:ct.contactNumber?'المخدوم':'',contactSchema:KTContacts.CONTACT_SCHEMA,phoneNeedsReview:false};
  }else{
    const bv=readBirthField(id?studentById(id):null);if(!bv.ok){$('studentBirthError').textContent=bv.error;try{$('studentBirth').focus();}catch(_){}toast('راجع تاريخ الميلاد');return;}
    data={name,gender:$('studentGender').value,...ct,phone:ct.contactNumber,phoneOwner:ct.contactNumber?'المخدوم':'',contactSchema:KTContacts.CONTACT_SCHEMA,phoneNeedsReview:false,education:$('studentEducation').value,grade:$('studentGrade').value,...bv.fields,address:$('studentAddress').value.trim(),notes:$('studentNotes').value.trim(),active:$('studentActive').checked};
  }
  if(id)Object.assign(studentById(id),data);
  else{data.id=uid('S');data.createdAt=today();db.students.push(data);}
  if(!await trySave())return;   // عند الفشل تُعاد الذاكرة للمحفوظ وتبقى النافذة مفتوحة لإعادة المحاولة
  toast(servant?'تم تصحيح أرقام التواصل':(id?'تم تعديل بيانات المخدوم':'تمت إضافة المخدوم'));
  closeStudentForm();refreshAll();
});
function openDetails(id){
  const s=studentById(id);if(!s)return;selectedStudentId=id;$('detailsName').textContent=s.name;
  const items=[['النوع',s.gender||'غير محدد'],['الصف الدراسي',s.grade],['نوع التعليم',s.education||'لم يحدد بعد'],['تاريخ الميلاد',birthDetailValue(s)],['العنوان',s.address||'غير مسجل'],['الحالة',s.active===false?'غير نشط':'نشط'],['ملاحظات',s.notes||'لا توجد']];
  const history=db.attendance.filter(a=>a.studentId===id).map(a=>({a,m:meetingById(a.meetingId)})).filter(x=>x.m).sort((a,b)=>b.m.date.localeCompare(a.m.date));
  $('studentDetailsContent').innerHTML=`<div class="detail-grid">${items.map(([k,v])=>`<div class="detail-item"><small>${k}</small><strong>${esc(v)}</strong></div>`).join('')}</div>${KTContactsUI.detailsHtml(s)}<h3 class="history-title">سجل الحضور</h3>${history.length?history.slice(0,8).map(x=>`<div class="meeting-row"><div class="meeting-date-badge">${fmtDate(x.m.date)}</div><div class="meeting-main"><strong>${esc(x.m.name)}</strong><small>${esc(weekdayName(x.m.date))}${x.m.grade?' · '+esc(x.m.grade):''}</small></div><span class="chip ${x.a.status==='present'?'green':x.a.status==='absent'?'orange':''}">${statusLabel(x.a.status)}</span></div>`).join(''):'<div class="empty-hint">لا يوجد سجل حضور حتى الآن.</div>'}`;
  $('studentDetailsDialog').showModal();
}
function closeDetails(){$('studentDetailsDialog').close();}
$('closeDetailsDialog').addEventListener('click',closeDetails);$('detailsCloseBtn').addEventListener('click',closeDetails);
$('detailsEditBtn').addEventListener('click',()=>{const id=selectedStudentId;closeDetails();openStudentForm(id);});


/* ===== التقارير: لا تُحتسب الحالات غير المسجلة ===== */
function reportData(){
  const from=$('reportFrom').value,to=$('reportTo').value,grade=$('reportGrade').value;
  const inRange=db.meetings.filter(m=>(!from||m.date>=from)&&(!to||m.date<=to));
  const ids=new Set(inRange.map(m=>m.id));
  let entries=db.attendance.filter(a=>ids.has(a.meetingId)&&studentById(a.studentId));
  if(grade)entries=entries.filter(a=>studentById(a.studentId).grade===grade);
  const withEntries=new Set(entries.map(a=>a.meetingId));
  return {meetings:inRange.filter(m=>withEntries.has(m.id)),entries};
}
function renderReports(){
  const {meetings,entries}=reportData();
  const present=entries.filter(a=>a.status==='present').length,absent=entries.filter(a=>a.status==='absent').length,excused=entries.filter(a=>a.status==='excused').length;
  $('reportMeetings').textContent=meetings.length;$('reportPresent').textContent=present;$('reportAbsent').textContent=absent;
  const counted=present+absent;
  $('reportRate').textContent=counted?Math.round(present/counted*100)+'%':'—';
  $('reportExcused').textContent=excused?`معتذر: ${excused} (لا يدخل في نسبة الحضور)`:'';
  const eligible=db.students.filter(s=>s.active!==false&&(!$('reportGrade').value||s.grade===$('reportGrade').value));
  const rows=eligible.map(s=>{const own=entries.filter(a=>a.studentId===s.id);const p=own.filter(a=>a.status==='present').length;const a=own.filter(a=>a.status==='absent').length;const c=p+a;return {s,p,a,c,rate:c?Math.round(p/c*100):null};}).sort((a,b)=>(a.rate??-1)-(b.rate??-1));
  $('studentReportList').innerHTML=rows.length?rows.map(r=>`<div class="report-row"><div class="report-row-main"><strong>${esc(r.s.name)}</strong><small>${esc(r.s.grade)} · ${r.p} حضور · ${r.a} غياب</small><div class="rate-track"><div class="rate-fill" style="width:${r.rate??0}%"></div></div></div><div class="rate-number">${r.rate===null?'—':r.rate+'%'}</div></div>`).join(''):'<div class="empty-hint">لا توجد بيانات لعرضها.</div>';
  $('meetingsList').innerHTML=meetings.length?[...meetings].sort((a,b)=>b.date.localeCompare(a.date)).map(m=>{const es=entries.filter(a=>a.meetingId===m.id),p=es.filter(a=>a.status==='present').length,ab=es.filter(a=>a.status==='absent').length,ex=es.filter(a=>a.status==='excused').length;return `<div class="meeting-row"><div class="meeting-date-badge">${fmtDate(m.date)}</div><div class="meeting-main"><strong>${esc(m.name)}${m.type==='manual'?' (إضافي)':''}</strong><small>${esc(weekdayName(m.date))}${m.grade?' · '+esc(m.grade):''} · ${p} حاضر · ${ab} غائب${ex?' · '+ex+' معتذر':''}</small></div><button class="mini-btn" data-meeting-details="${m.id}">الكشف</button><button class="mini-btn" data-meeting-delete="${m.id}">${m.type==='weekly'?'مسح الحضور':'حذف'}</button></div>`;}).join(''):'<div class="empty-hint">لا توجد اجتماعات مسجل حضورها في الفترة المحددة.</div>';
  $('meetingsList').querySelectorAll('[data-meeting-details]').forEach(b=>b.addEventListener('click',()=>openMeetingDetails(b.dataset.meetingDetails)));
  $('meetingsList').querySelectorAll('[data-meeting-delete]').forEach(b=>b.addEventListener('click',()=>deleteMeeting(b.dataset.meetingDelete)));
}
$('applyReportBtn').addEventListener('click',renderReports);
function openMeetingDetails(id){
  const m=meetingById(id);if(!m)return;selectedMeetingId=id;$('meetingDetailsTitle').textContent=m.name+' · '+fmtDate(m.date);
  const es=entriesOf(id).map(a=>({a,s:studentById(a.studentId)})).filter(x=>x.s).sort((x,y)=>KTText.str(x.s.grade).localeCompare(KTText.str(y.s.grade),'ar')||KTText.name(x.s).localeCompare(KTText.name(y.s),'ar'));
  $('meetingDetailsContent').innerHTML=`<p class="muted">${esc(weekdayName(m.date))} · ${es.length} حالة مسجلة</p>${es.map(x=>`<div class="meeting-row"><div class="meeting-main"><strong>${esc(x.s.name)}</strong><small>${esc(x.s.grade)}${x.s.education?' · '+esc(x.s.education):''}</small></div><span class="chip ${x.a.status==='present'?'green':x.a.status==='absent'?'orange':''}">${statusLabel(x.a.status)}</span></div>`).join('')||'<div class="empty-hint">الكشف فارغ.</div>'}`;
  $('meetingDetailsDialog').showModal();
}
function closeMeetingDetails(){$('meetingDetailsDialog').close();}
$('closeMeetingDetails').addEventListener('click',closeMeetingDetails);$('meetingDetailsCloseBtn').addEventListener('click',closeMeetingDetails);
async function deleteMeeting(id){
  const m=meetingById(id);if(!m)return;
  const gate=KTMeeting.deleteGate(m,db);
  if(!gate.ok){await askDialog({title:'غير مسموح',message:gate.reason,okText:'حسنًا',hideCancel:true});return;}
  const n=entriesOf(id).length;
  if(m.type==='weekly'){
    if(!await askDialog({title:'مسح سجلات الحضور',message:`مسح كل سجلات حضور «${m.name}» بتاريخ ${fmtDate(m.date)}؟ الاجتماع الأسبوعي نفسه سيبقى.`,items:[`سيتم مسح ${n} سجل حضور.`,'ينصح بتنزيل نسخة احتياطية قبل ذلك.'],okText:'مسح الحضور',danger:true}))return;
    /* النيّة بعد التأكيد بس: لو المستخدم إلغى، ما يفضلش في الجلسة نيّة حذف معلّقة.
       وفي الفرع ده الاجتماع نفسه بيفضل، فما فيش نيّة على meetings أصلًا. */
    try{ if(window.KTData&&KTData.markDelete)KTData.markDelete('attendance',(db.attendance||[]).filter(a2=>a2.meetingId===id).map(a2=>a2.id)); }catch(_){ }
    db.attendance=db.attendance.filter(a=>a.meetingId!==id);
  } else {
    if(!await askDialog({title:'حذف اجتماع',message:`حذف اجتماع «${m.name}» وكل سجلات حضوره؟`,items:[`سيتم حذف ${n} سجل حضور وتوزيعة الاجتماع.`],okText:'حذف الاجتماع',danger:true}))return;
    try{ if(window.KTData&&KTData.markDelete){KTData.markDelete('meetings',[id]);KTData.markDelete('attendance',(db.attendance||[]).filter(a2=>a2.meetingId===id).map(a2=>a2.id));} }catch(_){ }
    db.meetings=db.meetings.filter(x=>x.id!==id);db.attendance=db.attendance.filter(a=>a.meetingId!==id);
  }
  KTAttendance.discardPending(id);
  if(!await trySave())return;
  refreshAll();toast(m.type==='weekly'?'تم مسح سجلات الحضور':'تم حذف الاجتماع');
}
function download(filename,content,type='application/json;charset=utf-8'){
  const blob=new Blob([content],{type}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
/* ===== تشخيص أخطاء العرض =====
   قبل كده أي خطأ في الرسم كان بيتسجل في الكونسول بس، فالمستخدم كان بيشوف تطبيق فاضي
   من غير أي رسالة. دلوقتي كل شاشة بتترسم لوحدها: اللي تفشل بتظهر برسالة واضحة،
   والباقي بيفضل شغال، والسجل بيقول اسم الشاشة والسجلات المشكوك فيها. */
function badRecords(d){
  const out=[];
  const push=(kind,rec,why)=>out.push(kind+':'+((rec&&rec.id)||'?')+' ('+why+')');
  (d.students||[]).forEach(s=>{ if(!s){push('student',null,'null');return;} if(KTText.badName(s))push('student',s,'name'); if(s.grade!=null&&typeof s.grade!=='string')push('student',s,'grade'); if(s.grade==null)push('student',s,'grade'); if(s.phone!=null&&typeof s.phone!=='string')push('student',s,'phone'); if(s.photo!=null&&typeof s.photo!=='string')push('student',s,'photo'); });
  (d.servants||[]).forEach(s=>{ if(!s){push('servant',null,'null');return;} if(KTText.badName(s))push('servant',s,'name'); });
  (d.meetings||[]).forEach(m=>{ if(!m){push('meeting',null,'null');return;} if(!/^\d{4}-\d{2}-\d{2}$/.test(String(m.date||'')))push('meeting',m,'date'); if(m.name!=null&&typeof m.name!=='string')push('meeting',m,'name'); });
  (d.attendance||[]).forEach(a=>{ if(!a){push('attendance',null,'null');return;} if(!a.meetingId||!a.studentId)push('attendance',a,'ids'); });
  return out.slice(0,20);
}
let lastRenderError=null;
function reportRenderError(screen,err){
  const bad=badRecords(db);
  lastRenderError={screen,message:(err&&err.message)||String(err),stack:(err&&err.stack)||'',bad,at:new Date().toISOString()};
  try{console.error('[kt-render] '+screen, (err&&err.stack)||err, {bad});}catch(_){}
  let box=$('ktRenderError');
  if(!box){
    box=document.createElement('div');box.id='ktRenderError';box.setAttribute('role','alert');
    box.style.cssText='position:fixed;inset-inline:12px;bottom:78px;z-index:9400;background:#7A1F1F;color:#fff;border-radius:14px;padding:12px 14px;font:600 13px/1.6 Cairo,system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.35)';
    box.innerHTML='<div id="ktRenderErrorTxt"></div><button type="button" id="ktRenderErrorX" style="margin-top:8px;background:rgba(255,255,255,.16);color:#fff;border:0;border-radius:10px;padding:7px 12px;font:700 12px Cairo,system-ui,sans-serif">إخفاء</button>';
    document.body.appendChild(box);
    box.querySelector('#ktRenderErrorX').onclick=function(){box.remove();};
  }
  const t=$('ktRenderErrorTxt');
  if(t)t.textContent='تعذّر عرض شاشة «'+screen+'». باقي التطبيق شغال، لكن الشاشة دي ناقصة. '+lastRenderError.message+(bad.length?' · سجلات مشكلة: '+bad.slice(0,3).join('، '):'');
}
function safeRender(screen,fn){ try{ fn(); return true; }catch(e){ reportRenderError(screen,e); return false; } }
window.KTDiag={badRecords,reportRenderError,last:()=>lastRenderError,refresh:()=>refreshAll(),go:v=>go(v),views:()=>Array.from(VALID_VIEWS),dirty:()=>Array.from(dirtyViews),markAllDirty:()=>markAllDirty(),active:()=>activeView,rendered:v=>!!document.getElementById(v+'View')&&(document.getElementById(v+'View').textContent||'').trim().length>0};

function refreshAll(){
  /* البيانات اتغيرت: كل الشاشات بقت قديمة، بنعلّمها كلها ونرسم الظاهرة بس.
     أعياد الميلاد شريطها على الرئيسية، فبتتحدّث مع كل تغيير زي الأول. */
  markAllDirty();
  if(window.KTBirthdayUI&&KTBirthdayUI.refresh)safeRender('أعياد الميلاد',()=>KTBirthdayUI.refresh());
  renderViewNow(activeView,true);
}
function csvCell(v){return '"'+String(v??'').replace(/"/g,'""')+'"';}
$('exportCsvBtn').addEventListener('click',()=>{
  if(!(window.KTRole&&KTRole.guardExport()))return; /* I53 */
  const {meetings,entries}=reportData();const rows=[['اسم المخدوم','النوع','الصف','نوع التعليم','الاجتماع','التاريخ','الحالة']];
  entries.forEach(a=>{const s=studentById(a.studentId),m=meetings.find(x=>x.id===a.meetingId);if(s&&m)rows.push([s.name,s.gender||'غير محدد',s.grade,s.education,m.name,m.date,statusLabel(a.status)]);});
  const csv='﻿'+rows.map(r=>r.map(csvCell).join(',')).join('\r\n');download(`تقرير-حضور-خدمة-ثانوي-${today()}.csv`,csv,'text/csv;charset=utf-8');toast('تم تصدير التقرير');
});

/* ===== الحفظ في IndexedDB ===== */
function dbErrorText(e){
  const m=e&&e.message?e.message:'';
  return m||'تعذر حفظ البيانات.';
}
/* يحفظ كل تغييرات الذاكرة بمعاملة واحدة. عند الفشل: تُعاد الذاكرة إلى المحفوظ فعلًا وتظهر رسالة، وتُرجع false. */
async function trySave(){
  try{
    /* الحفظ بيمر على الطابور المحلي: لو النت قطع، الشغل بيتحفظ على الجهاز وبيتبعت لوحده بعدين.
       ولو السيرفر رفض أو الجلسة انتهت، الرسالة بتقول ده — مش «مستني النت» زي الأول. */
    const r = await KTData.commitQueued();
    /* الطابور نفسه ما اتكتبش على الجهاز: ده فشل حقيقي، وبيتقري قبل أي رسالة تانية */
    if (r && r.notStored) { toast('مفيش مساحة على الجهاز لحفظ التعديلات — التعديل مش محفوظ، جرّب تفضّي مساحة.'); return false; }
    /* التعارض مش حفظ: العملية اترفضت على السيرفر لحد ما المستخدم يختار نسخته.
       الرجوع بـ true هنا كان بيخلّي كل مستدعي يقول «تم» فوق رسالة الرفض. */
    if (r && ((r.conflicts || 0) > 0 || r.kind === 'conflict')) {
      toast('فيه تعارض: نسختك أقدم من نسخة السيرفر. تعديلك محفوظ على الجهاز ومحتاج تختار نسختك من «شوف السبب».');
      return false;
    }
    if (r && r.ok === false) {
      if (r.kind === 'auth') { toast('انتهت الجلسة — التعديلات محفوظة على الجهاز، سجّل دخولك تاني عشان تترفع.'); return true; }
      /* رفض دائم: مفيش حفظ. المستدعي لازم يعرف، مش يعلن نجاح فوق الرسالة */
      if (r.kind === 'permanent') { toast('السيرفر رفض ' + (r.rejected || 1) + ' تعديل — السبب ظاهر في الإعدادات، والباقي محفوظ على الجهاز.'); return false; }
      toast('اتسجل على الجهاز — مستني النت يرجعل يترفع (' + (r.pending || 0) + ')');
      return true;
    }
    if (r && r.pending) { toast('اتسجل على الجهاز — مستني النت يرجعل يترفع (' + r.pending + ')'); return true; }
    const info = (typeof KTData.pendingInfo === 'function') ? KTData.pendingInfo() : null;
    if (info && info.notStored) { toast('مفيش مساحة على الجهاز لحفظ التعديلات المؤقتة — التعديل مش محفوظ.'); return false; }
    return true;
  }
  catch(e){console.error('save failed',e);toast('لم يتم الحفظ: '+dbErrorText(e));try{refreshAll();}catch(_){}return false;}
}

/* ===== بدء التشغيل ===== */
function bootStatus(kind,msg){
  const o=$('bootOverlay');if(!o)return;
  if(kind==='ready'){
    if(window.KTIntro)return window.KTIntro.ready();
    o.hidden=true;document.body.classList.remove('booting');return;
  }
  o.hidden=false;document.body.classList.add('booting');
  if(kind==='error'&&window.KTIntro)return window.KTIntro.fail(msg);
  $('bootMsg').textContent=msg||'';
  $('bootSpinner').hidden=kind==='error';
  $('bootActions').hidden=kind!=='error';
}
let bootWatchT=0;
/* شبكة أمان للتشغيل: لو ما وصلناش لشاشة صالحة في المهلة (ومن غير ما تكون شاشة الدخول مفتوحة) نعرض رسالة */
function bootWatchdog(ms){
  clearTimeout(bootWatchT);
  bootWatchT=setTimeout(()=>{
    if(window.__ktAppReady||window.__ktGateOpen||window.__ktOfflineBoot)return;
    bootStatus('error','مفيش رد من السيرفر. اتأكد من النت، ولو مشروع Supabase متوقف (paused) بعد فترة بدون استخدام رجّعه من اللوحة واضغط «إعادة المحاولة».');
  },ms||7000);
}
async function bootApp(){
  bootStatus('loading','جارٍ تجهيز قاعدة البيانات…');
  bootWatchdog(7000);
  try{
    const info=await KTData.init({normalize:migrate,afterLoad:d=>{if(window.KTRole&&!KTRole.isAdmin())return false;/* الخادم لا يكتب أي صيانة تلقائية */const a=KTMeeting.ensureLifecycle(d);const b=ensureWeekly(d);const c=KTContacts.migrateStudents(d);const e=KTContacts.ensureSettings(d.settings);const f=KTBirthday.normalizeSettings(d.settings);return a||b||c||e||f;},dataVersion:DATA_VERSION});
    clearTimeout(bootWatchT);
    /* الحساب اتبدّل أثناء الفتح: البيانات اللي في الذاكرة مش بيانات حساب واحد،
       فأي رسم هنا يعرض خليط. بنوقف ونعيد التحميل على الحساب الحالي. */
    if(info && info.source==='scope-changed'){
      try{window.__ktBootRefused=true;}catch(_){}
      bootStatus('loading','الحساب اتغيّر أثناء فتح التطبيق. بنعيد التحميل…');
      setTimeout(()=>{try{location.reload();}catch(_){}},900);
      return;
    }
    try{window.__ktAppReady=true;if(window.__ktRecoverHide)window.__ktRecoverHide();}catch(_){}
    $('statusFilter').value='active';
    bootStatus('ready');
    /* أي خطأ في الرسم ما يقفش التطبيق على شاشة فاضية: بيتسجل، وبيظهر للمستخدم، والباقي بيكمّل */
    refreshAll();
    // استعادة آخر صفحة من عنوان الموقع بعد اكتمال تحميل IndexedDB.
    try{go(routeViewFromHash(),{restorePosition:true});}catch(routeErr){console.error('route failed',routeErr);try{go('dashboard');}catch(_){ }}
    try{if(window.KTLoad&&KTLoad.afterBoot)KTLoad.afterBoot();}catch(_){}
    window.dispatchEvent(new CustomEvent('kt:ready',{detail:info}));
    const m=info.migration||{};
    if(m.status==='complete'&&m.at&&Date.now()-Date.parse(m.at)<15000)toast('تم نقل بياناتك القديمة إلى قاعدة البيانات الجديدة بنجاح');
    else if(m.status==='legacy-invalid')toast('تعذر قراءة البيانات القديمة؛ حُفظت نسخة منها داخل التطبيق. راجع الإعدادات.');
  }catch(e){
    clearTimeout(bootWatchT);
    console.error('boot failed',e);
    const detail=e&&e.message?e.message:'خطأ غير معروف';
    const net=/network|fetch|timeout|Failed|اتصال|رد من السيرفر/i.test(String(detail));
    bootStatus('error',(net?'مفيش اتصال بالسيرفر. اتأكد من النت، ولو المشروع متوقف في Supabase رجّعه من اللوحة. ':(e&&e.name==='KTMigrationError'?'تعذر ترحيل البيانات. ':'تعذر تشغيل قاعدة البيانات. '))+detail);
  }
}
$('bootRetry').addEventListener('click',()=>location.reload());

/* تحديث تلقائي عند تعديل البيانات من نافذة أخرى لنفس التطبيق */
KTData.onExternalChange(async()=>{
  if(!KTData.getInitInfo())return;
  /* تعديل من نافذة تانية: قراءة من القاعدة، ثم المعلّق يترجع فوقها ويترفع —
     reload لوحده كان بينسّي الذاكرة الطابور، وأول حفظ ناجح يمسحه. */
  try{await KTData.reconcile();refreshAll();}catch(e){console.warn('sync failed',e);}
});
KTDB.onVersionChange(()=>{toast('تم تحديث التطبيق في نافذة أخرى. أعد تحميل الصفحة.');});
document.addEventListener('visibilitychange',async()=>{if(window.KTRole&&!KTRole.isAdmin())return;if(!document.hidden&&KTData.getInitInfo()&&ensureWeekly(db)){if(await trySave())refreshAll();}});



