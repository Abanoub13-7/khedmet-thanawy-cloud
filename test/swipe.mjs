import { chromium } from 'playwright-core';
let bad=0; const ck=(l,c,x='')=>{ console.log(c?'ok    ':'!!! FAIL',l,x); if(!c) bad++; };
const b = await chromium.launch({ executablePath:'/usr/bin/google-chrome', args:['--no-sandbox'] });
const ctx = await b.newContext({ viewport:{width:390,height:780}, hasTouch:true, isMobile:true, deviceScaleFactor:2, locale:'ar-EG' });
const page = await ctx.newPage(); const cdp = await ctx.newCDPSession(page);
const html=`<!doctype html><html dir="rtl" lang="ar"><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;font-family:sans-serif"><div class="topbar" style="height:56px;background:#142D4E"></div></body></html>`;
async function boot(){
  await page.route('http://t.test/**', r=>r.fulfill({contentType:'text/html',body:html}));
  await page.goto('http://t.test/');
  await page.evaluate(()=>{
    window.__reads=[]; window.matchMedia = window.matchMedia || (()=>({matches:false}));
    const rows=[1,2,3].map(i=>({id:'n'+i,title:'اتحطيت في توزيعة '+i,body:'اجتماع الجمعة\nاتحطيت في: الحضور',created_at:new Date().toISOString(),read_at:null,meeting_id:i==1?'m1':null}));
    window.KTDB={ notifList: async()=>rows.map(r=>({...r})), notifRead: async(ids)=>{ window.__reads.push(ids); } };
    window.KTRole={ isServant:()=>false, get:()=>null };
  });
  await page.addScriptTag({path:'/tmp/khedmet-thanawy-cloud/notifications.js'});
  await page.evaluate(()=>window.dispatchEvent(new Event('kt:ready')));
  await page.waitForSelector('#notifBtn'); await page.waitForTimeout(500);
  await page.click('#notifBtn'); await page.waitForSelector('.kt-n');
}
async function touch(type,x,y){ await cdp.send('Input.dispatchTouchEvent',{type,touchPoints: type==='touchEnd'?[]:[{x,y}]}); }
async function drag(sel,dxTotal,{release=true,steps=8,dy=0,ms=16}={}){
  const r = await page.locator(sel).first().boundingBox(); const x0=r.x+r.width/2, y0=r.y+r.height/2;
  await touch('touchStart',x0,y0);
  for(let i=1;i<=steps;i++){ await touch('touchMove',x0+dxTotal*i/steps,y0+dy*i/steps); await page.waitForTimeout(ms); }
  if(release) await touch('touchEnd');
  return {x0,y0};
}
const count=()=>page.locator('.kt-n').count();
const badge=()=>page.locator('#notifBadge').innerText();

await boot();
ck('3 cards shown', await count()===3, 'badge='+await badge());
// small drag returns
await drag('.kt-n-card',50); await page.waitForTimeout(450);
ck('small drag springs back', await count()===3 && (await page.locator('.kt-n-card').first().evaluate(e=>e.style.transform))==='translateX(0px)');
// mid-drag follows finger + fade + screenshot
await page.evaluate(()=>{window.__ev=[];['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture','gotpointercapture'].forEach(t=>document.addEventListener(t,e=>window.__ev.push(t+':'+(e.target.className||e.target.tagName)+':'+(e.clientX|0)),true));});
await drag('.kt-n-card',-140,{release:false});
const mid = await page.locator('.kt-n-card').first().evaluate(e=>({t:e.style.transform,o:e.style.opacity}));
ck('card follows finger and fades', /translateX\(-?1[0-9.]+px\)/.test(mid.t) && parseFloat(mid.o)<1 && parseFloat(mid.o)>0.15, JSON.stringify(mid));
await page.screenshot({path:'/tmp/swt/mid-drag.png'});
// background refresh while dragging must not rebuild
await page.evaluate(()=>window.KTNotify.refresh(true)); await page.waitForTimeout(100);
ck('refresh mid-drag does not rebuild panel', (await page.locator('.kt-n-card').first().evaluate(e=>e.style.transform)).includes('-1'));
await touch('touchEnd'); // release at -140 (36% of ~366) 
await page.waitForTimeout(700);
const c1=await count();
ck('left swipe past threshold removes card', c1===2, 'left='+c1);
ck('marked read on server', await page.evaluate(()=>JSON.stringify(window.__reads))==='[["n1"]]', await page.evaluate(()=>JSON.stringify(window.__reads)));
ck('badge dropped', (await badge())==='2', await badge());
ck('dismissed saved', (await page.evaluate(()=>localStorage.getItem('kt_notif_dismissed'))).includes('n1'));
// right swipe, fast flick (small distance, high speed)
await drag('.kt-n-card',90,{steps:3,ms:5}); await page.waitForTimeout(700);
ck('fast right flick removes card', await count()===1, 'left='+await count());
// vertical scroll gesture should not dismiss
await drag('.kt-n-card',10,{dy:-80}); await page.waitForTimeout(400);
ck('vertical gesture does not dismiss', await count()===1);
// mouse-less button tap still works (no swipe hijack)
await page.evaluate(()=>{ window.__open=0; });
// reload: dismissed stay hidden
await page.evaluate(()=>{window.__x=1});
await page.goto('http://t.test/?again'); 
await page.evaluate(()=>{ window.__reads=[]; const rows=[1,2,3].map(i=>({id:'n'+i,title:'t'+i,body:'b',created_at:new Date().toISOString(),read_at:null})); window.KTDB={notifList:async()=>rows,notifRead:async()=>{}}; window.KTRole={isServant:()=>false,get:()=>null}; });
await page.addScriptTag({path:'/tmp/khedmet-thanawy-cloud/notifications.js'});
await page.evaluate(()=>window.dispatchEvent(new Event('kt:ready'))); await page.waitForSelector('#notifBtn'); await page.waitForTimeout(500); await page.click('#notifBtn'); await page.waitForSelector('.kt-n');
ck('after reload dismissed notifications stay hidden (only n3 left)', await count()===1 && (await page.locator('.kt-n').first().getAttribute('data-nid'))==='n3', 'left='+await count());
await drag('.kt-n-card',-300); await page.waitForTimeout(700);
ck('last card removed shows empty message', await count()===0 && (await page.locator('#notifPanel').innerText()).includes('مفيش إشعارات'));
await b.close();
console.log(bad?'FAILED '+bad:'ALL SWIPE CHECKS PASSED'); process.exit(bad?1:0);
