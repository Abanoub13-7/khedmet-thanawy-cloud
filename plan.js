/* خدمة ثانوي v1.2 — إدارة الخدام + توزيعة الاجتماعات + تصدير PDF
   يعتمد على app.js (db, save, $, esc, normAr, toast, ...) وعلى pdf.js (PlanPDF). */
'use strict';

/* ===================== أدوات مشتركة ===================== */
function servantById(id){return (db.servants||[]).find(s=>s.id===id);}
function activeServantsList(){return (db.servants||[]).filter(s=>s.active!==false).sort((a,b)=>KTText.name(a).localeCompare(KTText.name(b),'ar'));}
function initialOf(name){return esc(String(name||'').trim().slice(0,1)||'؟');}
function assignmentsOf(servantId){let n=0;db.meetings.forEach(m=>(m.segments||[]).forEach(s=>{if(s.servantId===servantId)n++;}));return n;}
/* حالة الخادم داخل فقرة: ok / inactive / removed / none */
function segServant(seg){
  if(!seg.servantId&&!seg.servantName)return {name:'',state:'none'};
  const s=servantById(seg.servantId);
  if(s)return {name:s.name,state:s.active===false?'inactive':'ok'};
  return {name:seg.servantName||'',state:seg.servantName?'removed':'none'};
}
function stateNote(st){return st==='inactive'?'غير نشط':st==='removed'?'لم يعد في القائمة':'';}

/* askDialog / askForm: انتقلا إلى dialogs.js (نافذة موحّدة بطابور واحد) */
/* يحفظ في IndexedDB ثم يحدّث الشاشات. يعيد false إن فشل الحفظ (وقد أُعيدت الذاكرة للمحفوظ وظهرت رسالة الخطأ). */
async function afterDataChange(){
  if(!await trySave())return false;
  KTAttendance.refresh();renderDashboard();renderReports();
  if(activeView==='servants')renderServants();
  if(activeView==='plans')renderPlansView();
  return true;
}

/* ===================== إدارة الخدام ===================== */
let servantPhotoData='';
function renderServants(){
  const q=normAr($('servantSearch').value),status=$('servantStatusFilter').value,skill=$('servantSkillFilter').value;
  // قائمة التخصصات
  const skills=[...new Set((db.servants||[]).map(s=>s.skill).filter(Boolean))].sort((a,b)=>a.localeCompare(b,'ar'));
  const sel=$('servantSkillFilter'),cur=sel.value;
  sel.innerHTML='<option value="">كل التخصصات</option>'+skills.map(s=>`<option value="${esc(s)}">${esc(s)}</option>`).join('');
  sel.value=skills.includes(cur)?cur:'';
  const all=db.servants||[];
  const arr=all.filter(s=>{
    const act=s.active!==false;
    return (!q||normAr(s.name).includes(q))&&(status==='all'||(status==='active'&&act)||(status==='inactive'&&!act))&&(!sel.value||s.skill===sel.value);
  }).sort((a,b)=>KTText.name(a).localeCompare(KTText.name(b),'ar'));
  const activeCount=all.filter(s=>s.active!==false).length;
  const todayS=today(),upMeet=db.meetings.filter(m=>m.date>=todayS&&m.status!=='cancelled'&&m.lifecycle!=='completed');
  const upOf=id=>{let n=0;upMeet.forEach(m=>(m.segments||[]).forEach(g=>{if(g.servantId===id)n++;}));return n;};
  const loads=all.map(s=>({s,n:assignmentsOf(s.id),up:upOf(s.id)}));
  const maxLoad=Math.max(1,...loads.map(x=>x.n));
  const idle=loads.filter(x=>x.s.active!==false&&x.n===0).length;
  const top=loads.slice().sort((a,b)=>b.n-a.n)[0];
  const totalAssign=loads.reduce((z,x)=>z+x.n,0);
  const stBox=$('servantsStats');
  if(stBox)stBox.innerHTML=all.length?`<div class="sv-kpis"><div class="sv-kpi" style="--i:0"><small>إجمالي الخدام</small><strong data-count="${all.length}">${all.length}</strong></div><div class="sv-kpi ok" style="--i:1"><small>نشطون</small><strong data-count="${activeCount}">${activeCount}</strong></div><div class="sv-kpi" style="--i:2"><small>فقرات مسندة</small><strong data-count="${totalAssign}">${totalAssign}</strong></div><div class="sv-kpi ${idle?'warn':''}" style="--i:3"><small>بدون مهام</small><strong data-count="${idle}">${idle}</strong></div></div>${top&&top.n?`<p class="sv-note">الأكثر مشاركة: <b>${esc(top.s.name)}</b> (${top.n} فقرة)${idle?` · ${idle} خادم نشط بلا أي فقرة، ممكن توزع عليهم مهام.`:''}</p>`:''}`:'';
  $('servantsCount').textContent=`إجمالي الخدام: ${all.length} (نشط: ${activeCount}) · المعروض: ${arr.length}`;
  const list=$('servantsList');
  if(!all.length){list.innerHTML='<div class="panel empty-hint" style="grid-column:1/-1">لا يوجد خدام مسجلون بعد.<br>اضغط «＋ إضافة خادم» لتسجيل أول خادم، ثم اختره مسؤولًا عن فقرة من «التوزيعة».</div>';return;}
  if(!arr.length){list.innerHTML='<div class="panel empty-hint" style="grid-column:1/-1">لا توجد نتائج مطابقة للبحث أو الفلاتر.</div>';return;}
  list.innerHTML=arr.map((s,idx)=>{
    const n=assignmentsOf(s.id);
    const av=s.photo?`<img src="${esc(s.photo)}" alt="">`:initialOf(s.name);
    const waUrl=window.KTContacts&&s.phone?KTContacts.waUrl(s.phone):'';
    const waAction=waUrl
      ? `<a class="mini-btn servant-whatsapp-btn" href="${esc(waUrl)}" target="_blank" rel="noopener noreferrer" aria-label="فتح محادثة واتساب مع ${esc(s.name)}" title="فتح محادثة واتساب"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 3.5A11.8 11.8 0 0 0 12.1 0C5.6 0 .3 5.3.3 11.8c0 2.1.6 4.1 1.6 5.9L0 24l6.5-1.7a11.8 11.8 0 0 0 5.6 1.4h.1c6.5 0 11.8-5.3 11.8-11.8 0-3.2-1.2-6.1-3.5-8.4ZM12.1 21.7c-1.7 0-3.4-.5-4.8-1.3l-.4-.2-3.9 1 1-3.8-.3-.4a9.8 9.8 0 1 1 8.4 4.7Zm5.4-7.3c-.3-.1-1.7-.8-2-.9-.3-.1-.5-.1-.7.2-.2.3-.8.9-.9 1.1-.2.2-.3.2-.6.1-.3-.1-1.2-.4-2.3-1.4-.9-.8-1.4-1.7-1.6-2-.2-.3 0-.4.1-.6l.4-.5c.1-.2.2-.3.3-.5.1-.2 0-.4 0-.5s-.7-1.6-1-2.2c-.2-.5-.5-.5-.7-.5h-.6c-.2 0-.5.1-.8.4-.3.3-1 1-1 2.4s1 2.8 1.1 3c.1.2 2 3.1 4.8 4.3.7.3 1.2.5 1.6.6.7.2 1.3.2 1.8.1.6-.1 1.7-.7 1.9-1.3.2-.6.2-1.1.1-1.3-.1-.1-.3-.2-.6-.4Z"/></svg><span>واتساب</span></a>`
      : `<button class="mini-btn servant-whatsapp-btn is-disabled" type="button" disabled title="لا يوجد رقم موبايل مصري صالح مسجل لهذا الخادم" aria-label="لا يوجد رقم واتساب صالح للخادم ${esc(s.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 3.5A11.8 11.8 0 0 0 12.1 0C5.6 0 .3 5.3.3 11.8c0 2.1.6 4.1 1.6 5.9L0 24l6.5-1.7a11.8 11.8 0 0 0 5.6 1.4h.1c6.5 0 11.8-5.3 11.8-11.8 0-3.2-1.2-6.1-3.5-8.4Z"/></svg><span>واتساب</span></button>`;
    const ld=loads.find(x=>x.s.id===s.id)||{n:0,up:0};
    return `<article class="sv-card ${s.active===false?'inactive':''}" style="--i:${idx}"><div class="sv-top"><div class="avatar gold sv-av">${av}</div><div class="sv-who"><strong>${esc(s.name)}</strong><div class="sv-chips">${s.skill?`<span class="chip navy">${esc(s.skill)}</span>`:''}${s.active===false?'<span class="chip orange">غير نشط</span>':'<span class="chip green">نشط</span>'}</div></div></div><div class="sv-load"><div class="sv-load-h"><span>الفقرات المسندة</span><b>${ld.n}</b></div><div class="sv-track"><div class="sv-fill" style="width:${Math.round(ld.n/maxLoad*100)}%"></div></div><small>${ld.up?`${ld.up} فقرة في اجتماعات قادمة`:'لا فقرات في اجتماعات قادمة'}</small></div>${s.phone||s.notes?`<div class="sv-meta">${s.phone?`<span class="chip">${esc(s.phone)}</span>`:''}${s.notes?`<span class="chip">${esc(s.notes)}</span>`:''}</div>`:''}<div class="sv-actions">${waAction}<button class="mini-btn admin-only" data-sedit="${esc(s.id)}">تعديل</button><button class="mini-btn admin-only" data-sdel="${esc(s.id)}">حذف</button></div></article>`;
  }).join('');
  list.querySelectorAll('[data-sedit]').forEach(b=>b.addEventListener('click',()=>openServantForm(b.dataset.sedit)));
  list.querySelectorAll('[data-sdel]').forEach(b=>b.addEventListener('click',()=>deleteServant(b.dataset.sdel)));
}
['servantSearch'].forEach(id=>$(id).addEventListener('input',renderServants));
['servantStatusFilter','servantSkillFilter'].forEach(id=>$(id).addEventListener('change',renderServants));
$('addServantBtn').addEventListener('click',()=>openServantForm());
function setPhotoPreview(){const box=$('servantPhotoPreview');box.textContent='';if(servantPhotoData){const i=document.createElement('img');i.src=servantPhotoData;i.alt='';box.appendChild(i);}else box.textContent=($('servantName').value.trim().slice(0,1))||'؟';}
function openServantForm(id=null){
  const s=id?servantById(id):null;
  $('servantForm').reset();$('servantId').value=s?.id||'';$('servantNameError').textContent='';
  $('servantDialogTitle').textContent=s?'تعديل بيانات الخادم':'إضافة خادم';
  $('servantName').value=s?.name||'';$('servantPhone').value=s?.phone||'';$('servantSkill').value=s?.skill||'';$('servantNotes').value=s?.notes||'';
  $('servantActive').checked=s?s.active!==false:true;servantPhotoData=s?.photo||'';setPhotoPreview();
  $('servantDialog').showModal();
}
const closeServantForm=()=>$('servantDialog').close();
$('closeServantDialog').addEventListener('click',closeServantForm);$('cancelServantBtn').addEventListener('click',closeServantForm);
$('servantName').addEventListener('input',()=>{$('servantNameError').textContent='';if(!servantPhotoData)setPhotoPreview();});
$('servantPhotoRemove').addEventListener('click',()=>{servantPhotoData='';setPhotoPreview();});
$('servantPhotoInput').addEventListener('change',e=>{
  const f=e.target.files&&e.target.files[0];e.target.value='';if(!f)return;
  if(!/^image\//.test(f.type)){toast('اختر ملف صورة صالحًا');return;}
  const rd=new FileReader();
  rd.onerror=()=>toast('تعذر قراءة الصورة');
  rd.onload=()=>{const img=new Image();img.onerror=()=>toast('تعذر فتح الصورة');img.onload=()=>{
    const S=160,c=document.createElement('canvas');c.width=c.height=S;const cx=c.getContext('2d');
    const m=Math.min(img.width,img.height),sx=(img.width-m)/2,sy=(img.height-m)/2;cx.drawImage(img,sx,sy,m,m,0,0,S,S);
    servantPhotoData=(window.KTFace&&window.KTFace.capCanvas)?window.KTFace.capCanvas(c).dataUrl:c.toDataURL('image/jpeg',0.8);setPhotoPreview();};img.src=rd.result;};
  rd.readAsDataURL(f);
});
$('servantForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const id=$('servantId').value,name=$('servantName').value.replace(/\s+/g,' ').trim();
  if(!name){$('servantNameError').textContent='اكتب اسم الخادم.';return;}
  const dup=db.servants.find(s=>s.id!==id&&normAr(s.name)===normAr(name));
  if(dup){$('servantNameError').textContent=`الخادم «${dup.name}» مسجل بنفس الاسم بالفعل.`;return;}
  const data={name,phone:$('servantPhone').value.trim(),skill:$('servantSkill').value.trim(),notes:$('servantNotes').value.trim(),active:$('servantActive').checked,photo:servantPhotoData};
  if(id){
    const s=servantById(id);if(!s){toast('هذا الخادم لم يعد موجودًا');closeServantForm();renderServants();return;}
    Object.assign(s,data);
    db.meetings.forEach(m=>{if(KTMeeting.isLocked(m))return;(m.segments||[]).forEach(g=>{if(g.servantId===id)g.servantName=name;});(m.classAssignments||[]).forEach(c=>{if(c.servantId===id)c.servantName=name;});});
  }else{db.servants.push({id:uid('V'),createdAt:today(),...data});}
  if(!await afterDataChange())return;   // عند الفشل تبقى النافذة مفتوحة لإعادة المحاولة
  toast(id?'تم تعديل بيانات الخادم':'تمت إضافة الخادم');
  closeServantForm();
});
async function deleteServant(id){
  const s=servantById(id);if(!s)return;
  const n=assignmentsOf(id);
  const ok=await askDialog({title:'حذف خادم',message:`هل تريد حذف «${s.name}» من قائمة الخدام؟`,items:n?[`له ${n} فقرة في توزيعات الاجتماعات؛ ستبقى هذه التوزيعات كما هي باسمه مع إشارة أنه «لم يعد في القائمة».`,'يمكنك بدلًا من الحذف جعله «غير نشط» من زر التعديل.']:[],okText:'حذف',danger:true});
  if(!ok)return;
  db.servants=db.servants.filter(x=>x.id!==id);   // أسماء الفقرات السابقة محفوظة داخل الفقرات نفسها
  if(await afterDataChange())toast('تم حذف الخادم');
}

/* ===================== التحقق من التوزيعة ===================== */
const toMin=t=>{const m=/^(\d{1,2}):(\d{2})$/.exec(t||'');return m?(+m[1])*60+(+m[2]):null;};
function validatePlan(m,segments,notes){
  const errors=[],warnings=[];
  if(!String(m.name||'').trim())errors.push('اسم الاجتماع فارغ.');
  if(!validYmd(m.date))errors.push('تاريخ الاجتماع غير صحيح.');
  const sm=toMin(m.startTime),em=toMin(m.endTime);
  if(sm!=null&&em!=null&&em<=sm)errors.push('وقت نهاية الاجتماع يجب أن يكون بعد وقت بدايته.');
  if(!segments.length)errors.push('لا توجد فقرات في هذا الاجتماع.');
  segments.forEach((g,i)=>{
    const label=g.title?`«${g.title}»`:`الفقرة رقم ${i+1}`;
    if(!String(g.title||'').trim())errors.push(`الفقرة رقم ${i+1} بلا اسم.`);
    const a=toMin(g.start),b=toMin(g.end);
    if(a!=null&&b!=null&&b<=a)errors.push(`وقت نهاية ${label} يجب أن يكون بعد بدايتها.`);
    const sv=segServant(g);
    if(sv.state==='none')warnings.push(`الفقرة ${label} بلا خادم مسؤول.`);
    else if(sv.state==='inactive')warnings.push(`الخادم «${sv.name}» (فقرة ${label}) غير نشط حاليًا.`);
  });
  const timed=segments.map(g=>({g,a:toMin(g.start),b:toMin(g.end)})).filter(x=>x.a!=null&&x.b!=null&&x.b>x.a).sort((x,y)=>x.a-y.a);
  for(let i=1;i<timed.length;i++)if(timed[i].a<timed[i-1].b)warnings.push(`تداخل في الوقت بين «${timed[i-1].g.title||'فقرة'}» و«${timed[i].g.title||'فقرة'}».`);
  return {errors,warnings};
}
function planStats(m){
  const segs=m.segments||[];
  const unassigned=segs.filter(g=>segServant(g).state==='none').length;
  const people=new Set([...segs.filter(g=>segServant(g).state!=='none').map(g=>g.servantId||normAr(g.servantName)),...(m.classAssignments||[]).map(c=>c.servantId||normAr(c.servantName)).filter(Boolean)]).size;
  return {count:segs.length,unassigned,people,complete:segs.length>0&&unassigned===0};
}

/* ===================== قائمة الاجتماعات ===================== */
let planTab='upcoming',openPlanId=null,editing=false,draft=null,dirty=false;
const STATUS_AR={upcoming:'قادم',completed:'مكتمل',cancelled:'ملغي'};
function statusChip(st){return `<span class="chip ${st==='upcoming'?'navy':st==='completed'?'green':'orange'}">${STATUS_AR[st]||''}</span>`;}
function renderPlansView(){
  if(openPlanId&&meetingById(openPlanId)){$('plansListPane').hidden=true;$('planDetailPane').hidden=false;renderPlanDetail();return;}
  openPlanId=null;$('plansListPane').hidden=false;$('planDetailPane').hidden=true;renderPlanList();
}
function renderPlanList(){
  document.querySelectorAll('#planTabs .tab').forEach(b=>b.classList.toggle('active',b.dataset.tab===planTab));
  const lc=m=>m.lifecycle||'';
  /* الجمعة الملغية بتفضل ظاهرة في القسم اللي بتخصه (جاية أو فاتت) ومعلّمة «ملغي»،
     مش بتختفي: اختفاء يوم من غير أثر بيبان كأنه عطل. */
  const todayYmd=today();
  const isCancelled=m=>m.status==='cancelled';
  let arr=db.meetings.filter(m=>planTab==='all'||(planTab==='upcoming'&&(m.status==='upcoming'||(isCancelled(m)&&m.date>=todayYmd)))||(planTab==='past'&&(m.status==='completed'||(isCancelled(m)&&m.date<todayYmd)))||(planTab==='cancelled'&&isCancelled(m))||(planTab==='archive'&&KTMeeting.isLocked(m))||(planTab==='legacy'&&lc(m)==='legacy_review'));
  arr=arr.sort((a,b)=>planTab==='upcoming'?a.date.localeCompare(b.date):b.date.localeCompare(a.date));
  const lg=db.meetings.filter(m=>lc(m)==='legacy_review').length;const lt=document.querySelector('#planTabs [data-tab="legacy"]');if(lt)lt.textContent=lg?`تحتاج مراجعة (${lg})`:'تحتاج مراجعة';
  const list=$('planMeetingsList');
  if(!arr.length){list.innerHTML=`<div class="panel empty-hint">${planTab==='upcoming'?'لا توجد اجتماعات قادمة. اجتماع كل جمعة يُنشأ تلقائيًا، أو اضغط «＋ اجتماع جديد».':planTab==='legacy'?'لا توجد سجلات قديمة تحتاج مراجعة.':planTab==='archive'?'لا توجد اجتماعات مُنهاة بعد.':'لا توجد اجتماعات في هذا القسم.'}</div>`;return;}
  list.innerHTML=arr.map(m=>KTMeetingsUI.cardHtml(m)).join('');
  list.querySelectorAll('[data-open-plan]').forEach(b=>b.addEventListener('click',()=>openPlan(b.dataset.openPlan)));
  list.querySelectorAll('[data-mc-act]').forEach(b=>b.addEventListener('click',()=>KTMeetingsUI.cardAction(b.dataset.mcAct,b.dataset.mcId)));
}
document.querySelectorAll('#planTabs .tab').forEach(b=>b.addEventListener('click',()=>{planTab=b.dataset.tab;renderPlanList();}));

/* اجتماع جديد / تعديل بيانات اجتماع */
function openPlanMeetingForm(id=null){
  const m=id?meetingById(id):null;
  if(m&&KTMeeting.isLocked(m)){askDialog({title:'الاجتماع مقفل',message:KTMeeting.editGate(m).reason,okText:'حسنًا',hideCancel:true});return;}
  $('planMeetingForm').reset();$('pmError').textContent='';$('pmId').value=m?.id||'';
  $('planMeetingTitle').textContent=m?'تعديل بيانات الاجتماع':'اجتماع جديد';
  $('pmName').value=m?m.name:WEEKLY_NAME;$('pmDate').value=m?m.date:addDays(today(),1);$('pmStatus').value=m?m.status:'upcoming';
  $('pmStart').value=m?.startTime||'';$('pmEnd').value=m?.endTime||'';$('pmNotes').value=m?.notes||'';
  $('planMeetingDialog').showModal();
}
$('newPlanMeetingBtn').addEventListener('click',()=>openPlanMeetingForm());
const closePM=()=>$('planMeetingDialog').close();
$('closePlanMeeting').addEventListener('click',closePM);$('cancelPlanMeeting').addEventListener('click',closePM);
$('planMeetingForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const id=$('pmId').value,name=$('pmName').value.replace(/\s+/g,' ').trim(),date=$('pmDate').value,status=$('pmStatus').value;
  const startTime=$('pmStart').value,endTime=$('pmEnd').value,notes=$('pmNotes').value.trim();
  const err=msg=>{$('pmError').textContent=msg;};
  if(!name)return err('اكتب اسم الاجتماع.');
  if(!validYmd(date))return err('اختر تاريخًا صحيحًا.');
  if(startTime&&endTime&&toMin(endTime)<=toMin(startTime))return err('وقت النهاية يجب أن يكون بعد وقت البداية.');
  const dup=db.meetings.find(x=>x.id!==id&&x.date===date&&normAr(x.name)===normAr(name)&&x.status!=='cancelled');
  if(dup)return err('يوجد اجتماع بنفس الاسم والتاريخ بالفعل. غيّر الاسم أو التاريخ لتجنب التكرار.');
  let m=id?meetingById(id):null;
  if(m&&KTMeeting.isLocked(m))return err('الاجتماع مُنهى ومقفل. لا يمكن تعديل بياناته إلا بعد إعادة فتحه بواسطة المدير.');
  if(m){const before=KTMeeting.detailsOf(m);Object.assign(m,{name,date,status,startTime,endTime,notes});KTMeeting.syncLifecycle(m,db);KTMeeting.afterDetailsEdit(m,db,before);}
  else{m={id:uid('M'),date,name,grade:'',type:'manual',status,lifecycle:'preparing',startTime,endTime,notes,segments:defaultSegments(db),createdAt:new Date().toISOString()};db.meetings.push(m);}
  if(!await afterDataChange())return err('تعذر الحفظ. لم يتم تغيير أي بيانات، حاول مرة أخرى.');
  toast(id?'تم تعديل بيانات الاجتماع':'تم إنشاء الاجتماع');
  closePM();
  if(!id){planTab='all';openPlan(m.id);}
});

/* الفقرات الافتراضية */
const openSegTpl=()=>{$('templateText').value=segmentTemplate(db).join('\n');$('templateDialog').showModal();};
$('editTemplateBtn').addEventListener('click',openSegTpl);
/* نفس شاشة التعديل مفتوحة كمان من الإعدادات ← القوالب */
if($('tplSegmentsBtn'))$('tplSegmentsBtn').addEventListener('click',openSegTpl);
const closeTpl=()=>$('templateDialog').close();
$('closeTemplate').addEventListener('click',closeTpl);$('cancelTemplate').addEventListener('click',closeTpl);
$('templateReset').addEventListener('click',()=>{$('templateText').value=DEFAULT_SEGMENTS.join('\n');});
$('templateForm').addEventListener('submit',async e=>{
  e.preventDefault();
  const lines=[...new Set($('templateText').value.split(/\r?\n/).map(x=>x.replace(/\s+/g,' ').trim()).filter(Boolean))];
  if(!lines.length){toast('اكتب فقرة واحدة على الأقل');return;}
  db.settings.segmentTemplate=lines;
  if(!await trySave())return;
  closeTpl();toast('تم حفظ الفقرات الافتراضية');
});

/* ===================== تفاصيل الاجتماع ===================== */
let detailTab='distribution';
/* قبل مغادرة شاشة التوزيعة إلى الحضور: لا نُضيّع تعديلات غير محفوظة */
async function planLeaveCheck(){
  if(editing&&dirty){
    const ok=await askDialog({title:'تعديلات غير محفوظة',message:'عندك تعديلات في التوزيعة لم تُحفظ. هل تريد تجاهلها والانتقال؟',okText:'تجاهل والانتقال',cancelText:'البقاء',danger:true});
    if(!ok)return false;clearDistDraft(openPlanId);editing=false;draft=null;dirty=false;
  }
  return true;
}
/* بدء وضع التعديل تلقائيًا فقط لتوزيعة لسه ماتحفظتش ولا اتعتمدت. بعد الحفظ بتفتح للعرض ومفيش تعديل غير بضغطة «تعديل التوزيعة». */
const roServant=()=>!!(window.KTRole&&KTRole.isServant());   /* 1.1.1: الخادم يشوف التوزيعة بس */
const autoEditOk=m=>!roServant()&&!m.distSavedAt&&!m.distributionApprovedAt;
function openPlan(id,tab){
  const m=meetingById(id);if(!m)return;
  detailTab=tab||'info';
  openPlanId=id;editing=!KTMeeting.isLocked(m)&&m.status!=='cancelled'&&m.lifecycle!=='legacy_review'&&detailTab==='distribution'&&autoEditOk(m);dirty=false;draft=editing?cloneDraft(m):null;if(editing){const rv=resumeDistDraft(m);if(rv){draft=rv;dirty=true;}}
  if(activeView!=='plans'){go('plans');return;}
  renderPlansView();window.scrollTo({top:0});
}
/* التنقل بين تبويبات الاجتماع نفسه (بيانات / توزيعة / تقرير) دون نسخ الاجتماع، مع حماية التعديلات غير المحفوظة */
async function openPlanTab(id,tab){
  const m=meetingById(id);if(!m)return;
  if(editing&&dirty&&(openPlanId!==id||detailTab!==tab)){
    const ok=await askDialog({title:'تعديلات غير محفوظة',message:'عندك تعديلات في التوزيعة لم تُحفظ. هل تريد تجاهلها والانتقال؟',okText:'تجاهل والانتقال',cancelText:'البقاء',danger:true});
    if(!ok)return false;
  }
  detailTab=tab;openPlanId=id;
  editing=tab==='distribution'&&m.status!=='cancelled'&&m.lifecycle!=='legacy_review'&&!KTMeeting.isLocked(m)&&autoEditOk(m);dirty=false;draft=editing?cloneDraft(m):null;if(editing){const rv=resumeDistDraft(m);if(rv){draft=rv;dirty=true;}}
  if(activeView!=='plans'){await go('plans');return true;}
  renderPlansView();window.scrollTo({top:0});return true;
}
function cloneDraft(m){return {segments:(m.segments||[]).map(g=>({...g,notes:cleanNote(g.notes)})),notes:m.notes||'',classAssignments:(m.classAssignments||[]).map(c=>({...c}))};}
async function closePlan(){
  if(editing&&dirty){const ok=await askDialog({title:'تعديلات غير محفوظة',message:'عندك تعديلات لم تُحفظ. هل تريد تجاهلها والرجوع؟',okText:'تجاهل والرجوع',cancelText:'البقاء',danger:true});if(!ok)return;}
  openPlanId=null;editing=false;draft=null;dirty=false;renderPlansView();
}
function currentSegments(m){return editing&&draft?draft.segments:(m.segments||[]);}
function planDetailStatsHtml(m,segs){
  const tmp={segments:segs,classAssignments:(editing&&draft?draft.classAssignments:m.classAssignments)||[]};const st=planStats(tmp);
  return `<div class="plan-stats"><div class="plan-stat"><small>عدد الفقرات</small><strong>${st.count}</strong></div><div class="plan-stat"><small>عدد الخدام المشاركين</small><strong>${st.people}</strong></div><div class="plan-stat"><small>حالة التوزيعة</small><strong class="${st.complete?'good':'bad'}">${st.complete?'مكتملة':st.count?`ناقصة (${st.unassigned} بلا خادم)`:'لا فقرات'}</strong></div></div>`;
}
function timeText(g){
  const T=PlanPDF.time12;
  if(g.start&&g.end)return `من ${T(g.start)} إلى ${T(g.end)}`;
  if(g.start)return `من ${T(g.start)}`;if(g.end)return `حتى ${T(g.end)}`;
  if(g.duration)return `${g.duration} دقيقة`;return '—';
}
function renderPlanDetail(){
  const m=meetingById(openPlanId),pane=$('planDetailPane');if(!m){closePlan();return;}
  const tab=detailTab,segs=currentSegments(m);
  const timeLine=m.startTime&&m.endTime?`من ${PlanPDF.time12(m.startTime)} إلى ${PlanPDF.time12(m.endTime)}`:m.startTime?`يبدأ ${PlanPDF.time12(m.startTime)}`:m.endTime?`ينتهي ${PlanPDF.time12(m.endTime)}`:'';
  const v=validatePlan(m,segs,'');
  let banner='';
  if(!KTMeeting.isLocked(m)){
    if(v.errors.length&&!editing)banner+=`<div class="plan-banner err"><b>يلزم تصحيح:</b><br>${v.errors.map(esc).join('<br>')}</div>`;
    if(v.warnings.length&&!editing)banner+=`<div class="plan-banner"><b>تنبيهات:</b><br>${v.warnings.map(esc).join('<br>')}</div>`;
  }
  const cancelLine=m.status==='cancelled'?`<div class="plan-banner"><b>الاجتماع ملغي.</b> ${esc(m.cancelledReason||'—')}${m.cancelledBy?' · '+esc(m.cancelledBy):''}</div>`:'';
  pane.innerHTML=`<button class="back-btn" id="planBack">→ الرجوع لقائمة الاجتماعات</button>
  <div id="meetingBarMount"></div>
  ${tab==='distribution'?planDetailStatsHtml(m,segs):''}
  <div class="plan-actions" id="planInfoActions"></div>
  ${cancelLine}
  ${tab==='distribution'?banner:''}
  <div id="planBody"></div>
  <div class="plan-actions" id="planButtons"></div>`;
  $('planBack').addEventListener('click',closePlan);
  KTMeetingsUI.mountBar($('meetingBarMount'),m,tab);
  if(tab==='distribution'){
    const ia=$('planInfoActions');const b=document.createElement('button');b.className='secondary-btn';b.id='pmEditBtn';b.textContent='✎ بيانات الاجتماع';
    if(editing){b.disabled=true;b.title='احفظ التوزيعة أو ألغِ التعديل أولًا';}
    if(KTMeeting.isLocked(m)){b.disabled=true;b.title='الاجتماع مقفل';}
    b.addEventListener('click',()=>openPlanMeetingForm(m.id));ia.appendChild(b);
    renderPlanBody(m);renderPlanButtons(m);
  }else if(tab==='info')KTMeetingsUI.renderInfo($('planBody'),m);
  else KTMeetingsUI.renderReport($('planBody'),m);
}
function renderPlanButtons(m){
  const box=$('planButtons');box.textContent='';
  const mk=(txt,cls,fn)=>{const b=document.createElement('button');b.className=cls;b.textContent=txt;b.addEventListener('click',fn);box.appendChild(b);return b;};
  const locked=KTMeeting.isLocked(m);
  if(editing){mk('حفظ التوزيعة','primary-btn',saveDraft);mk('إلغاء التعديل','secondary-btn',cancelEdit);}
  else if(!locked&&m.status!=='cancelled'&&m.lifecycle!=='legacy_review')mk('تعديل التوزيعة','primary-btn',startEdit);
  if(!editing&&!locked&&m.status!=='cancelled'){const di=KTMeeting.distributionInfo(m);if(!di.approved){const ag=KTMeeting.distributionApprovalGate(m);if(ag.allowed)mk('اعتماد توزيعة الخدام','primary-btn',()=>KTMeetingsUI.approveDistribution(m.id));}else{const c=document.createElement('span');c.className='chip green';c.textContent='التوزيعة معتمدة';box.appendChild(c);}}
  mk('معاينة PDF','secondary-btn',()=>previewPlan(m.id));
  mk('تصدير PDF','primary-btn',()=>exportPlan(m.id));
  mk('طباعة التوزيعة','secondary-btn',()=>printPlan(m.id));
}
function renderPlanBody(m){
  const body=$('planBody');
  if(editing){renderEditor(m);return;}
  const segs=m.segments||[];
  if(!segs.length){body.innerHTML=KTMeetingsUI.classAssignmentsHtml(m)+'<div class="panel empty-hint">لا توجد فقرات في هذا الاجتماع.'+(KTMeeting.isLocked(m)?'':' اضغط «تعديل التوزيعة» ثم «إضافة فقرة».')+'</div>';return;}
  const rows=segs.map((g,i)=>{
    const sv=segServant(g),none=sv.state==='none';
    const who=none?'<span class="who-none">لم يُحدَّد الخادم بعد</span>':`${esc(sv.name)}${sv.state!=='ok'?`<span class="who-flag">(${stateNote(sv.state)})</span>`:''}`;
    return `<tr class="${none?'unassigned':''}"><td class="c" data-label="م">${i+1}</td><td class="seg-title seg-title-cell" data-label="الفقرة">${esc(g.title)}</td><td data-label="الخادم المسؤول">${who}</td><td class="c" data-label="الوقت أو المدة">${esc(timeText(g))}</td><td data-label="ملاحظات">${cleanNote(g.notes)?esc(cleanNote(g.notes)):'—'}</td></tr>`;
  }).join('');
  const clsHtml=KTMeetingsUI.classAssignmentsHtml(m);
  body.innerHTML=clsHtml+`<div class="plan-table-wrap"><table class="plan-table"><thead><tr><th class="c" style="width:44px">م</th><th>الفقرة</th><th>الخادم المسؤول</th><th class="c">الوقت أو المدة</th><th>ملاحظات</th></tr></thead><tbody>${rows}</tbody></table></div>${m.notes&&m.notes.trim()?`<div class="plan-notes"><b>ملاحظات عامة</b><span id="planNotesText"></span></div>`:''}`;
  const nt=document.getElementById('planNotesText');if(nt)nt.textContent=m.notes;
}

/* ---------- وضع التعديل ---------- */
function startEdit(){if(roServant()){toast('التوزيعة لأمين الخدمة بس. تقدر تشوفها.');return;}const m=meetingById(openPlanId);if(!m||KTMeeting.isLocked(m)||m.status==='cancelled'||m.lifecycle==='legacy_review'){toast('لا يمكن تعديل توزيعة هذا الاجتماع في حالته الحالية.');return;}editing=true;dirty=false;draft=cloneDraft(m);const rv=resumeDistDraft(m);if(rv){draft=rv;dirty=true;}renderPlanDetail();}
async function cancelEdit(){
  if(dirty){const ok=await askDialog({title:'إلغاء التعديل',message:'سيتم تجاهل التعديلات غير المحفوظة.',okText:'تجاهل التعديلات',cancelText:'متابعة التعديل',danger:true});if(!ok)return;}
  clearDistDraft(openPlanId);editing=false;draft=null;dirty=false;renderPlanDetail();
}
/* التوزيعة أطول سطح كتابة في التطبيق: كل تعديل بيتحفظ كمسودة على الجهاز (drafts.js) قبل أي حفظ،
   فقفل التطبيق أو الريفريش مش بيضيّع شغل الخادم. بتتمسح بحفظ ناجح أو بتجاهل المستخدم. */
let distDraftStale=false;
/* أساس المسودة بيفضل الأساس اللي المسودة اتبنت عليه. لو كل تعديل كتب أساسه من الاجتماع
   الحالي، مسودة قديمة كانت هتتصلّح لوحدها بعد أول ضغطة، والتحذير ما كانش هيظهر تاني. */
/* أساس المسودة بيفضل الأساس اللي المسودة اتبنت عليه: القاعدة في drafts.js (setKeepingBase)،
   فالتعديل التالي ما بيصلّحش أساسًا قديم لوحده. */
function markDirty(){dirty=true;if(typeof KTDrafts!=='undefined'&&openPlanId){const m=meetingById(openPlanId);KTDrafts.setKeepingBase('distribution',openPlanId,{segments:draft.segments,notes:draft.notes,classAssignments:draft.classAssignments},m?KTMeeting.distHash(m):'');}}
function clearDistDraft(id){if(typeof KTDrafts!=='undefined'&&id)KTDrafts.clear('distribution',id);}
function resumeDistDraft(m){const v=(typeof KTDrafts!=='undefined'&&m)?KTDrafts.value('distribution',m.id):null;if(!(v&&v.segments)){distDraftStale=false;return null;}
  distDraftStale=!(v.base&&v.base.hash&&v.base.hash===KTMeeting.distHash(m));return v;}
function refreshLiveInfo(){
  // تحديث الإحصاءات والتنبيهات أثناء التعديل دون إعادة بناء الصفوف
  const m=meetingById(openPlanId);if(!m)return;
  const st=document.querySelector('#planDetailPane .plan-stats');if(st){const t=document.createElement('div');t.innerHTML=planDetailStatsHtml(m,draft.segments);st.replaceWith(t.firstChild);}
}
function servantOptionsFor(g){
  const frag=document.createDocumentFragment();
  const none=document.createElement('option');none.value='';none.textContent='— بدون خادم (يُحدَّد لاحقًا) —';frag.appendChild(none);
  const act=activeServantsList();
  const cur=segServant(g);
  if(cur.state==='inactive'||cur.state==='removed'){const o=document.createElement('option');o.value=g.servantId||'__removed';o.textContent=`${cur.name} (${stateNote(cur.state)})`;frag.appendChild(o);}
  act.forEach(s=>{const o=document.createElement('option');o.value=s.id;o.textContent=s.name+(s.skill?` — ${s.skill}`:'');frag.appendChild(o);});
  return frag;
}
/* ملاحظة فقرة شكلها إيميل بس = غالبًا تعبئة تلقائية من المتصفح، منعرضهاش ولا بنطبعها */
const cleanNote=n=>/^\s*[^\s@]+@[^\s@]+\.[^\s@]+\s*$/.test(n||'')?'':String(n||'');
function el(tag,props={},kids=[]){const e=document.createElement(tag);Object.entries(props).forEach(([k,v])=>{if(k==='class')e.className=v;else if(k==='text')e.textContent=v;else if(k in e&&k!=='list')e[k]=v;else e.setAttribute(k,v);});kids.forEach(k=>e.appendChild(k));return e;}
function buildSegRow(g,i){
  const row=el('div',{class:'seg-row','data-sid':g.id});
  const handle=el('button',{class:'drag-handle',type:'button',title:'اسحب لإعادة الترتيب','aria-label':'اسحب لإعادة الترتيب',text:'⋮⋮'});
  const num=el('span',{class:'seg-num',text:String(i+1)});
  const title=el('input',{class:'seg-title-in',type:'text',maxLength:80,placeholder:'اسم الفقرة','aria-label':'اسم الفقرة',autocomplete:'off',name:'seg-title-'+g.id});title.value=g.title;
  const up=el('button',{class:'mini-btn',type:'button',title:'تحريك لأعلى','aria-label':'تحريك لأعلى',text:'▲'}),down=el('button',{class:'mini-btn',type:'button',title:'تحريك لأسفل','aria-label':'تحريك لأسفل',text:'▼'}),del=el('button',{class:'mini-btn',type:'button',title:'حذف الفقرة','aria-label':'حذف الفقرة',text:'🗑'});
  row.appendChild(el('div',{class:'seg-line'},[handle,num,title,el('div',{class:'seg-tools'},[up,down,del])]));
  const sel=el('select',{'aria-label':'الخادم المسؤول'});sel.appendChild(servantOptionsFor(g));sel.value=g.servantId&&[...sel.options].some(o=>o.value===g.servantId)?g.servantId:'';
  row.appendChild(sel);
  const st=el('input',{type:'time','aria-label':'وقت البداية'}),en=el('input',{type:'time','aria-label':'وقت النهاية'}),du=el('input',{type:'number',min:1,max:600,placeholder:'دقائق','aria-label':'المدة بالدقائق'});
  st.value=g.start||'';en.value=g.end||'';du.value=g.duration||'';
  row.appendChild(el('div',{class:'time-line'},[el('span',{text:'من'}),st,el('span',{text:'إلى'}),en,el('span',{class:'dur'},[el('span',{text:'أو مدة'}),du,el('span',{text:'د'})])]));
  const notes=el('input',{type:'text',maxLength:200,placeholder:'ملاحظات الفقرة (اختياري)','aria-label':'ملاحظات الفقرة',autocomplete:'off',name:'seg-note-'+g.id});notes.value=g.notes||'';
  row.appendChild(notes);
  const mark=()=>row.classList.toggle('unassigned',!sel.value);mark();
  title.addEventListener('input',()=>{g.title=title.value;markDirty();});
  notes.addEventListener('input',()=>{g.notes=notes.value;markDirty();});
  st.addEventListener('change',()=>{g.start=st.value;markDirty();});en.addEventListener('change',()=>{g.end=en.value;markDirty();});
  du.addEventListener('input',()=>{const n=parseInt(du.value,10);g.duration=n>0?n:'';markDirty();});
  sel.addEventListener('change',()=>{
    const s=servantById(sel.value);
    if(s){g.servantId=s.id;g.servantName=s.name;}
    else if(!sel.value){g.servantId='';g.servantName='';}   // الباقي (محذوف/غير نشط) يبقى كما هو إن لم يتغير
    mark();markDirty();refreshLiveInfo();
  });
  up.addEventListener('click',()=>moveSeg(g.id,-1));down.addEventListener('click',()=>moveSeg(g.id,1));
  del.addEventListener('click',()=>removeSeg(g.id));
  handle.addEventListener('pointerdown',e=>startDrag(e,row,handle));
  return row;
}
function renderEditor(m){
  const body=$('planBody');body.textContent='';
  if(!activeServantsList().length){
    const n=el('div',{class:'plan-banner'});n.textContent='لا يوجد خدام نشطون بعد، لذلك ستكون قائمة اختيار المسؤول فارغة. ';
    const b=el('button',{class:'soft-btn',type:'button',text:'إضافة خادم من قسم الخدام'});b.addEventListener('click',async()=>{if(dirty){const ok=await askDialog({title:'تعديلات غير محفوظة',message:'احفظ التوزيعة أولًا حتى لا تفقد تعديلاتك.',okText:'تابع بدون حفظ',cancelText:'البقاء',danger:true});if(!ok)return;}editing=false;draft=null;dirty=false;openPlanId=null;go('servants');});
    n.appendChild(b);body.appendChild(n);
  }
  const rows=el('div',{class:'seg-rows',id:'segRows'});body.appendChild(rows);
  draft.segments.forEach((g,i)=>rows.appendChild(buildSegRow(g,i)));
  if(!draft.segments.length)rows.appendChild(el('div',{class:'panel empty-hint',text:'لا توجد فقرات. اضغط «＋ إضافة فقرة».'}));
  const add=el('button',{class:'secondary-btn add-seg-btn',type:'button',text:'＋ إضافة فقرة'});add.addEventListener('click',addSeg);body.appendChild(add);
  body.appendChild(buildClassAssign());
  const lab=el('label',{class:'stack-label',style:'margin-top:12px'});lab.appendChild(document.createTextNode('ملاحظات عامة (تظهر أسفل الجدول، وتُخفى إن كانت فارغة)'));
  const ta=el('textarea',{rows:3,maxLength:600});ta.value=draft.notes;ta.addEventListener('input',()=>{draft.notes=ta.value;markDirty();});lab.appendChild(ta);body.appendChild(lab);
}
/* توزيع الخدام على الفصول (الصفوف): يمكن إسناد أكثر من خادم للصف نفسه */
function buildClassAssign(){
  const wrap=el('section',{class:'class-assign panel'});
  wrap.appendChild(el('h3',{text:'توزيع الخدام على الفصول',class:'sub-h'}));
  const draw=()=>{
    wrap.querySelectorAll('.ca-grade').forEach(n=>n.remove());
    GRADES.forEach(gr=>{
      const box=el('div',{class:'ca-grade'});box.appendChild(el('strong',{text:gr}));
      const chips=el('div',{class:'student-meta'});
      draft.classAssignments.filter(c=>c.grade===gr).forEach(c=>{
        const b=el('button',{type:'button',class:'chip navy ca-chip',title:'إزالة','aria-label':'إزالة '+(c.servantName||'')+' من '+gr,text:(c.servantName||'—')+' ×'});
        b.addEventListener('click',()=>{draft.classAssignments=draft.classAssignments.filter(x=>x!==c);markDirty();draw();refreshLiveInfo();});chips.appendChild(b);
      });
      box.appendChild(chips);
      const sel=el('select',{'aria-label':'إضافة خادم إلى '+gr});
      sel.appendChild(el('option',{value:'',text:'＋ إضافة خادم لهذا الصف…'}));
      const taken=new Set(draft.classAssignments.filter(c=>c.grade===gr).map(c=>c.servantId));
      activeServantsList().filter(s=>!taken.has(s.id)).forEach(s=>sel.appendChild(el('option',{value:s.id,text:s.name})));
      sel.addEventListener('change',()=>{const s=servantById(sel.value);if(!s)return;draft.classAssignments.push({id:uid('C'),grade:gr,servantId:s.id,servantName:s.name});markDirty();draw();refreshLiveInfo();});
      box.appendChild(sel);wrap.appendChild(box);
    });
  };
  draw();return wrap;
}
function addSeg(){
  const g=newSegment('فقرة جديدة');draft.segments.push(g);markDirty();renderEditor(meetingById(openPlanId));refreshLiveInfo();
  const row=document.querySelector(`[data-sid="${g.id}"] .seg-title-in`);if(row){row.focus();row.select();row.scrollIntoView({block:'center',behavior:'smooth'});}
}
function moveSeg(id,dir){
  const a=draft.segments,i=a.findIndex(g=>g.id===id),j=i+dir;if(i<0||j<0||j>=a.length)return;
  [a[i],a[j]]=[a[j],a[i]];markDirty();renderEditor(meetingById(openPlanId));
  const r=document.querySelector(`[data-sid="${id}"]`);if(r)r.scrollIntoView({block:'nearest',behavior:'smooth'});
}
async function removeSeg(id){
  const g=draft.segments.find(x=>x.id===id);if(!g)return;
  const ok=await askDialog({title:'حذف فقرة',message:`حذف الفقرة «${g.title||'بدون اسم'}» من هذا الاجتماع؟`,items:['لن يتأثر أي اجتماع آخر.','يمكنك إلغاء التعديل قبل الحفظ للتراجع.'],okText:'حذف الفقرة',danger:true});
  if(!ok)return;draft.segments=draft.segments.filter(x=>x.id!==id);markDirty();renderEditor(meetingById(openPlanId));refreshLiveInfo();
}
/* السحب والإفلات (يعمل بالماوس واللمس) */
function startDrag(e,row,handle){   // المستمعات على window لأن نقل العنصر في DOM يُسقط التقاط المؤشر
  e.preventDefault();const cont=row.parentElement;
  const grab=e.clientY-row.getBoundingClientRect().top;row.classList.add('dragging');
  const move=ev=>{
    row.style.transform='';
    let before=null;
    for(const s of cont.children){if(s===row)continue;const r=s.getBoundingClientRect();if(ev.clientY<r.top+r.height/2){before=s;break;}}
    if(before!==row.nextElementSibling)cont.insertBefore(row,before);
    const nat=row.getBoundingClientRect().top;row.style.transform=`translateY(${ev.clientY-grab-nat}px)`;
    if(ev.clientY<70)window.scrollBy(0,-12);else if(ev.clientY>innerHeight-70)window.scrollBy(0,12);
  };
  const up=()=>{
    window.removeEventListener('pointermove',move);window.removeEventListener('pointerup',up);window.removeEventListener('pointercancel',up);
    row.style.transform='';row.classList.remove('dragging');
    const order=[...cont.querySelectorAll('.seg-row')].map(r=>r.dataset.sid);
    const byId=new Map(draft.segments.map(g=>[g.id,g]));const next=order.map(i=>byId.get(i)).filter(Boolean);
    if(next.length===draft.segments.length&&next.some((g,i)=>g!==draft.segments[i])){draft.segments=next;markDirty();}
    cont.querySelectorAll('.seg-num').forEach((n,i)=>n.textContent=String(i+1));
  };
  window.addEventListener('pointermove',move);window.addEventListener('pointerup',up);window.addEventListener('pointercancel',up);
}
async function saveDraft(){
  const m=meetingById(openPlanId);if(!m||!editing)return false;
  /* التحذير بيتستهلك بالحفظ اللي المستخدم وافق عليه، مش بمجرد ما قال «اكتب»: لو الحفظ فشل
     أو اتقفل، المسودة تفضل قديمة والتحذير يرجع تاني في المحاولة الجاية. */
  let distConfirmed=false;
  if(distDraftStale){
    const ok=await askDialog({title:'مسودة مبنية على نسخة قديمة',message:'التوزيعة دي اتغيّرت بعد ما المسودة دي اتكتبت (أو إن المسودة أقدم من غير أساس معروف). الحفظ هيكتب فوق نسخة أحدث من غير ما تشوف الفرق.',okText:'اكتب مسودتي رغم كده',cancelText:'رجعني أراجع',danger:true});
    if(!ok)return false;
    distConfirmed=true;
  }
  if(KTMeeting.isLocked(m)){toast('الاجتماع مقفل ولا يمكن حفظ تعديلات على توزيعته.');return false;}
  draft.segments.forEach(g=>{g.title=String(g.title||'').trim();});
  const v=validatePlan(m,draft.segments,draft.notes);
  const blocking=v.errors.filter(x=>!/لا توجد فقرات/.test(x));
  if(blocking.length){await askDialog({title:'تعذر حفظ التوزيعة',message:'صحّح البيانات التالية ثم احفظ:',items:blocking,okText:'حسنًا',hideCancel:true});return false;}
  const overlaps=v.warnings.filter(x=>x.startsWith('تداخل'));
  if(overlaps.length){const ok=await askDialog({title:'تداخل في الأوقات',message:'توجد فقرات متداخلة في الوقت. هل تريد الحفظ رغم ذلك؟',items:overlaps,okText:'حفظ رغم ذلك',cancelText:'تعديل الأوقات'});if(!ok)return false;}
  const segs=draft.segments.map(g=>{const s=normSegment(g);const sv=servantById(s.servantId);if(sv)s.servantName=sv.name;return s;});
  const notes=draft.notes.trim();
  const prevHash=KTMeeting.distHash(m),wasApproved=!!m.distributionApprovedAt;
  m.segments=segs;m.notes=notes;m.distSavedAt=new Date().toISOString();
  m.classAssignments=(draft.classAssignments||[]).filter(c=>c.grade&&(c.servantId||c.servantName)).map(c=>{const sv=servantById(c.servantId);return {id:c.id||uid('C'),grade:c.grade,servantId:c.servantId||'',servantName:sv?sv.name:(c.servantName||'')};});
  const r=KTMeeting.afterDistributionEdit(m,db,prevHash);   // يُسقط الاعتماد إن تغيّرت التوزيعة، ويُسجَّل في سجل التدقيق ضمن نفس الحفظ
  let autoOk=false;if(m.status!=='cancelled'&&!m.distributionApprovedAt){const ar=KTMeeting.approveDistribution(m,db,KTMeeting.ACTOR_LOCAL);autoOk=!!ar.ok;}else if(m.distributionApprovedAt)autoOk=true;
  if(!await afterDataChange())return false;   // عند الفشل تبقى مسودة التعديل كما هي لإعادة المحاولة
  if(distConfirmed)distDraftStale=false;      // الحفظ اللي المستخدم وافق عليه نجح: التحذير خلص
  clearDistDraft(openPlanId);
  editing=false;draft=null;dirty=false;
  if(openPlanId)renderPlansView();
  toast(autoOk?'تم حفظ التوزيعة واعتمادها':'تم حفظ التوزيعة — لم تُعتمد بعد، راجع البيانات ثم اعتمدها');return true;
}

/* ===================== PDF: تصدير / معاينة / طباعة ===================== */
/* توزيع الخدام على الفصول للـPDF: من توزيعة الاجتماع المحفوظة فعلًا. لا اختلاق: الفصل بلا خدام يظهر «لم يُحدَّد».
   خادم «غير نشط» لا يُعرض في اجتماع غير مقفل (توزيعة حالية)، أما المقفل فيحتفظ بسجله التاريخي كما حُفظ. */
function pdfClassesData(m){
  const locked=KTMeeting.isLocked(m),list=m.classAssignments||[];
  let grades=m.grade?[m.grade]:GRADES.slice();
  list.forEach(c=>{if(c.grade&&!grades.includes(c.grade))grades.push(c.grade);});
  grades.sort((a,b)=>{const ia=GRADES.indexOf(a),ib=GRADES.indexOf(b);return (ia<0?99:ia)-(ib<0?99:ib);});
  return grades.map(g=>{
    const seen=new Set(),servants=[];
    list.filter(c=>c.grade===g).forEach(c=>{
      const sv=servantById(c.servantId);
      if(sv&&sv.active===false&&!locked)return;
      const nm=String(locked?(c.servantName||(sv&&sv.name)||''):((sv&&sv.name)||c.servantName||'')).trim();
      const k=c.servantId||normAr(nm);if(!nm||seen.has(k))return;seen.add(k);servants.push(nm);
    });
    return {grade:g,servants};
  });
}
function pdfPlanData(m){
  return {classes:pdfClassesData(m),name:m.name,date:m.date,weekday:weekdayName(m.date),dateText:PlanPDF.dateLongAr(m.date),start:m.startTime,end:m.endTime,notes:m.notes||'',
    segments:(m.segments||[]).map(g=>{const sv=segServant(g);return {title:g.title,servant:sv.name,start:g.start,end:g.end,duration:g.duration,notes:cleanNote(g.notes)};})};
}
/* يضمن أن المحفوظ هو الذي يُصدَّر: إن كانت هناك تعديلات غير محفوظة يُعرض الحفظ أولًا */
async function ensureSaved(){
  if(!editing||!dirty)return true;
  const ok=await askDialog({title:'تعديلات غير محفوظة',message:'الـPDF يعتمد على آخر نسخة محفوظة. هل تريد حفظ التوزيعة الآن والمتابعة؟',okText:'حفظ ومتابعة',cancelText:'إلغاء'});
  if(!ok)return false;return saveDraft();
}
async function validateForOutput(m,{strict}){
  const v=validatePlan(m,m.segments||[],m.notes);
  if(v.errors.length){await askDialog({title:'لا يمكن إنشاء الملف',message:'صحّح البيانات التالية أولًا:',items:v.errors,okText:'حسنًا',hideCancel:true});return false;}
  if(strict&&v.warnings.length){return askDialog({title:'التوزيعة غير مكتملة',message:'توجد ملاحظات على التوزيعة. هل تريد المتابعة رغم ذلك؟ (يمكنك استكمالها لاحقًا)',items:v.warnings,okText:'متابعة',cancelText:'رجوع للتعديل'});}
  return true;
}
function makePdf(m){
  const layout=PlanPDF.buildLayout(pdfPlanData(m));
  const bytes=PlanPDF.toPdfBytes(layout);
  return {layout,bytes,name:PlanPDF.pdfFileName(m.name,m.date),blob:new Blob([bytes],{type:'application/pdf'})};
}
function downloadBlob(blob,name){
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=name;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),4000);
}
async function exportPlan(id,skipChecks){
  const m=meetingById(id);if(!m)return;
  if(!skipChecks){if(!await ensureSaved())return;if(!await validateForOutput(m,{strict:true}))return;}
  try{const r=makePdf(m);downloadBlob(r.blob,r.name);toast('تم تصدير الملف: '+r.name);}
  catch(err){console.error(err);toast('تعذر إنشاء ملف PDF');}
}
let previewState=null;
async function previewPlan(id){
  const m=meetingById(id);if(!m)return;
  if(!await ensureSaved())return;if(!await validateForOutput(m,{strict:false}))return;
  const box=$('previewPages');box.innerHTML='<div class="empty-hint">جارٍ تجهيز المعاينة…</div>';
  $('previewTitle').textContent=`${m.name} — ${fmtDate(m.date)}`;
  $('previewShare').hidden=true;$('previewDialog').showModal();
  try{
    if(typeof DecompressionStream==='undefined')throw new Error('nostream');
    const r=makePdf(m);previewState={id,r};
    const canvases=await PlanPDF.renderCanvases(r.layout,1.6);
    box.textContent='';canvases.forEach(c=>{c.setAttribute('role','img');c.setAttribute('aria-label','صفحة من التوزيعة');box.appendChild(c);});
    try{const f=new File([r.blob],r.name,{type:'application/pdf'});if(navigator.canShare&&navigator.canShare({files:[f]}))$('previewShare').hidden=false;}catch(e){}
  }catch(err){console.error(err);box.innerHTML='<div class="empty-hint">المعاينة غير مدعومة في هذا المتصفح. يمكنك استخدام «تصدير PDF» مباشرة.</div>';previewState={id,r:null};}
}
const closePreview=()=>{$('previewDialog').close();previewState=null;$('previewPages').textContent='';};
$('closePreview').addEventListener('click',closePreview);$('previewClose').addEventListener('click',closePreview);
$('previewExport').addEventListener('click',()=>{if(previewState&&previewState.custom)previewState.custom.export();else if(previewState)exportPlan(previewState.id,true);});
$('previewPrint').addEventListener('click',()=>{if(previewState&&previewState.custom)previewState.custom.print();else if(previewState)printPlan(previewState.id,true);});
$('previewShare').addEventListener('click',async()=>{
  if(!previewState)return;const r=previewState.r||(previewState.custom&&previewState.custom.r);if(!r)return;
  try{await navigator.share({files:[new File([r.blob],r.name,{type:'application/pdf'})],title:r.name});}catch(e){if(e&&e.name!=='AbortError')toast('تعذرت المشاركة، استخدم تصدير PDF');}
});
async function printPlan(id,skipChecks){
  const m=meetingById(id);if(!m)return;
  if(!skipChecks){if(!await ensureSaved())return;if(!await validateForOutput(m,{strict:true}))return;}
  try{
    if(typeof DecompressionStream==='undefined')throw new Error('nostream');
    const r=makePdf(m);const canvases=await PlanPDF.renderCanvases(r.layout,3);
    const area=$('printArea');area.textContent='';
    canvases.forEach(c=>{const i=new Image();i.alt='';i.src=c.toDataURL('image/png');area.appendChild(i);});
    const prevTitle=document.title;document.title=r.name.replace(/\.pdf$/,'');
    const cleanup=()=>{area.textContent='';document.title=prevTitle;window.removeEventListener('afterprint',cleanup);};
    window.addEventListener('afterprint',cleanup);
    await Promise.all([...area.querySelectorAll('img')].map(i=>i.decode?i.decode().catch(()=>{}):Promise.resolve()));
    setTimeout(()=>window.print(),50);
  }catch(err){console.error(err);toast('تعذرت الطباعة من هذا المتصفح. صدّر الملف ثم اطبعه.');}
}

/* ===================== ربط عام ===================== */
function refreshPlanViews(){
  if(activeView==='servants')renderServants();
  if(activeView==='plans'){
    if(editing&&dirty)return;            // لا نكتب فوق تعديلات غير محفوظة
    renderPlansView();
  }
}
renderServants();


