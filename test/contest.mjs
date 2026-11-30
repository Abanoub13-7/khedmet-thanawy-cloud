import { chromium } from 'playwright-core';
let bad=0; const ck=(l,c,x='')=>{ console.log(c?'ok    ':'!!! FAIL',l,x); if(!c) bad++; };
import { mkdirSync } from 'fs'; mkdirSync('/tmp/swt',{recursive:true});
const B='/tmp/base/';
const b = await chromium.launch({ executablePath:'/usr/bin/google-chrome', args:['--no-sandbox'] });
const ctx = await b.newContext({ viewport:{width:390,height:900}, isMobile:true, hasTouch:true, deviceScaleFactor:2 });
const page = await ctx.newPage();
page.on('pageerror',e=>{console.log('PAGEERR',e.message);bad++;});
const html=`<!doctype html><html dir="rtl"><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>:root{--navy:#142D4E;--gold:#C9973A}body{margin:0;font-family:sans-serif;background:#F6F1E7;padding:10px}</style></head><body><div id="contestsRoot"></div></body></html>`;
await page.route('http://t.test/**', r=>r.fulfill({contentType:'text/html',body:html}));
await page.goto('http://t.test/');
for (const f of ['design-system.css','style.css','redesign.css','students.css','contest.css']) await page.addStyleTag({path:B+f}).catch(()=>{});
await page.evaluate(()=>{ window.esc=v=>String(v==null?'':v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); window.toast=()=>{}; window.trySave=async()=>true;
  window.KTMeeting={recordsOf:()=>new Map(),expectedStudents:()=>[]};
  window.KTFace={photoImg:s=>s.photo?'<img class="ph-img" alt="" src="'+s.photo+'">':null};
  window.KTData={state:{students:[],meetings:[],contests:[]}}; });
for (const f of ['contest-service.js','contest-cert.js','contest-ui.js']) await page.addScriptTag({path:B+f});
const photo='data:image/svg+xml;utf8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#6b8"/><circle cx="40" cy="32" r="14" fill="#fff"/><rect x="18" y="50" width="44" height="30" rx="14" fill="#fff"/></svg>');
async function scenario(name, scores, shot){
  return await page.evaluate(({scores,photo})=>{
    const st=KTData.state; st.students=Object.keys(scores).map((k,i)=>({id:k,name:'الاسم '+k+' تجربة',grade:'تالتة ثانوي',active:true,photo:i%2?photo:''}));
    const c=KTContest.create({name:'انجيل مرقس',from:'2026-11-26',to:'2026-12-26'}); st.settings={contests:[c]}; KTContest.normalize(c);
    c.exams=[{id:'e1',name:'اختبار',max:10,points:30,date:'2026-11-27'}]; c.scores={e1:Object.fromEntries(Object.entries(scores).map(([k,v])=>[k,v]))};
    const r=KTContest.compute(c,st);
    KTContestUI._state.mode='detail'; KTContestUI._state.cid=c.id; KTContestUI._state.tab='rank'; KTContestUI.render();
    return { ranks:r.rows.map(x=>x.rank+':'+x.total), pods:[...document.querySelectorAll('.ct-pod')].map(p=>p.className+'|'+p.querySelectorAll('.ct-pavs .ct-pav').length+'|'+p.querySelectorAll('.ct-names strong').length), tie:[...document.querySelectorAll('.ct-tie')].length };
  },{scores,photo});
}
let r=await scenario('tie1',{a:10,b:10,c:2}); console.log(JSON.stringify(r)); await page.waitForTimeout(2500); await page.screenshot({path:'/tmp/swt/c-tie1.png'});
ck('dense 1,1,2 ranks (no jump)', r.ranks.join()==='1:30,1:30,2:6');
ck('podium: one 1st pod with 2 avatars+2 names, plus 2nd pod, tie chip', r.pods.length===2 && r.pods.some(p=>p.startsWith('ct-pod p1 tie|2|2')) && r.pods.some(p=>p.startsWith('ct-pod p2|1|1')) && r.tie===1);
r=await scenario('nt',{a:10,b:8,c:5}); console.log(JSON.stringify(r));
ck('no tie: 3 normal pods', r.pods.length===3 && r.tie===0 && r.pods.every(p=>p.endsWith('|1|1')));
r=await scenario('tie3',{a:10,b:10,c:10,d:10,e:10,f:10,g:3}); console.log(JSON.stringify(r)); await page.waitForTimeout(2500); await page.screenshot({path:'/tmp/swt/c-tie6.png'});
ck('6-way tie: 4 avatars + more chip, 6 names', r.pods.some(p=>p.includes('p1 tie many|5|6')) , r.pods.join(' ; '));
r=await scenario('second',{a:10,b:7,c:7,d:7,e:1}); console.log(JSON.stringify(r)); await page.waitForTimeout(2500); await page.screenshot({path:'/tmp/swt/c-tie2nd.png'});
ck('dense 1,2,2,2,3 -> 1st, 2nd(3 tied), 3rd', r.ranks.join()==='1:30,2:21,2:21,2:21,3:3' && r.pods.length===3);
// badges/certs
const bd=await page.evaluate(()=>{ const c=KTData.state.settings.contests[0]; const res=KTContest.compute(c,KTData.state); const aw=KTContestCert.awards(c,res); return aw.filter(a=>/^rank/.test(a.key)).map(a=>a.key+':'+a.holders.length); });
ck('badges: rank1 one holder, rank2 three holders, rank3 one', bd.join()==='rank1:1,rank2:3,rank3:1', bd.join());
r=await scenario('tie1b',{a:10,b:10,c:2});
const bd2=await page.evaluate(()=>{ const c=KTData.state.settings.contests[0]; const res=KTContest.compute(c,KTData.state); return KTContestCert.awards(c,res).filter(a=>/^rank/.test(a.key)).map(a=>a.key+':'+a.holders.length).join()+' winners='+res.rows.filter(r=>r.rank<=3&&r.total>0).length; });
ck('badges dense 1,1,2: rank1 has both, rank2 one', bd2==='rank1:2,rank2:1 winners=3', bd2);
r=await scenario('cap',{a:10,b:10,c:10,d:10,e:10,f:10,g:7,h:7,i:7,j:7,k:1}); console.log(JSON.stringify(r));
await page.waitForTimeout(2500); await page.screenshot({path:'/tmp/swt/c-cap8.png'});
ck('cap 8: ranks stay dense 1x6,2x4,3', r.ranks.join()==='1:30,1:30,1:30,1:30,1:30,1:30,2:21,2:21,2:21,2:21,3:3');
const capNames=await page.evaluate(()=>[...document.querySelectorAll('.ct-pod')].map(p=>p.className.split(' ')[1]+':'+[...p.querySelectorAll('.ct-names strong')].map(x=>x.textContent.replace(/\D*/g,'')||x.textContent).join('')).join(' | '));
ck('podium capped at 8 people: 6 first + 2 second (alphabetical), no 3rd', r.pods.some(p=>p.includes('p1 tie many|5|6')) && r.pods.some(p=>p.startsWith('ct-pod p2 tie|2|2')) && !r.pods.some(p=>p.startsWith('ct-pod p3')), capNames);
// لقطة الترتيب لصفحة الطالب
const pub=await page.evaluate(()=>{ const c=KTData.state.settings.contests[0]; const p=KTContest.publish(c,KTData.state); const ch1=KTContest.refreshPub(c,KTData.state,Date.parse('2026-12-01T00:00:00Z')); const ch2=KTContest.refreshPub(c,KTData.state,Date.parse('2026-12-01T00:10:00Z')); const ch3=KTContest.refreshPub(c,KTData.state,Date.parse('2026-12-01T02:00:00Z')); c.scores.e1.a=0; const ch4=KTContest.refreshPub(c,KTData.state,Date.parse('2026-12-01T02:01:00Z')); return {n:p.n,a:p.r.a,g:p.r.g,k:p.r.k,ch:[ch1,ch2,ch3,ch4], at:c.pub.at, a2:c.pub.r.a}; });
ck('publish: n=11, a=[1,30,0], g=[2,21,6], k=[3,3,10]', pub.n===11 && pub.a.join()==='1,30,0' && pub.g.join()==='2,21,6' && pub.k.join()==='3,3,10', JSON.stringify(pub));
ck('refreshPub: saves first, skips within 1h if unchanged, refreshes after 1h, and when a score changes', pub.ch.join()==='true,false,true,true' && !pub.a2, JSON.stringify(pub.ch));
await b.close(); console.log(bad?'FAILED '+bad:'ALL CONTEST CHECKS PASSED'); process.exit(bad?1:0);
