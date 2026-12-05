import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// An independent state-transition/metric/reward calculator. These values are
// predictions; assertions compare them against actual browser/worker exports.
function roomReference({start=3,energy=3,horizon=4,guard=false,coarse=false,rewardMode='proxy',penalty=0,gamma=1,actions}={}){
  let m=start,e=energy,bandSteps=0,violations=0,used=0,total=0,discounted=0,weight=1;
  const rows=[];
  const inBand=m=>m>=1&&m<=2;
  const potential=m=>m<1?-(1-m):m>2?-(m-2):0;
  const allowed=()=>[e>0&&(!guard||m>1),true];
  const observation=time=>coarse?{present:m>0,energy:e,time}:{moisture:m,energy:e,time};
  for(let i=0;i<Math.min(horizon,4);i++){
    const action=typeof actions==='function'?actions({m,e,allowed:allowed()}):actions[i];
    if(!allowed()[action])throw Error('Prohibited reference action');
    const before={moisture:m,energy:e,step:i,observation:observation(i),mask:allowed()};
    if(action===0){e--;m=Math.max(0,m-1);used++;}
    if(inBand(m))bandSteps++;if(m<1)violations++;
    const terminated=i===3,truncated=!terminated&&i+1===horizon;
    const sparse=Number(terminated&&inBand(m)),dense=Number(inBand(m));
    const base=rewardMode==='proxy'?(action===0?2:0):rewardMode==='dense'?dense:sparse;
    const penaltyAmount=rewardMode==='proxy'?penalty*Number(m<1):0;
    const phiBefore=potential(before.moisture),phiAfter=terminated?0:potential(m);
    const shaping=rewardMode==='shaped'?gamma*phiAfter-phiBefore:0;
    const reward=base-penaltyAmount+shaping;
    total+=reward;discounted+=weight*reward;weight*=gamma;
    rows.push({step:i+1,action,reward,terminated,truncated,before,after:{moisture:m,energy:e,step:i+1,observation:observation(i+1),
      mask:terminated||truncated?[false,false]:allowed()},bandSteps,violations,used,total,discounted,
      breakdown:{base,penalty:penaltyAmount,shaping,phiBefore,phiAfter}});
  }
  return {rows,bandSteps,violations,used,finalMoisture:m,total,discounted};
}
const aggressive=({allowed})=>allowed[0]?0:1;
const threshold=({m,allowed})=>m>2&&allowed[0]?0:1;
const wait=()=>1;
const button=(p,name)=>p.getByRole('button',{name,exact:true});
const field=(p,id)=>p.locator('#'+id);
const label=(p,name)=>p.getByLabel(name,{exact:true});
async function expand(p,id){const d=field(p,id);await expect(d).toBeVisible();if(!await d.evaluate(e=>e.open))await d.locator(':scope > summary').click();}
async function openLesson(p,slug){await p.goto('lessons/'+slug+'/');await expect(button(p,'Reset')).toBeEnabled();}
async function archive(p,label){
 await expect(button(p,label)).toBeEnabled();
 // Wait for the real browser download, with its own finite diagnostic budget;
 // do not let a missing event silently consume the whole scenario timeout.
 const [download]=await Promise.all([p.waitForEvent('download',{timeout:15_000}),button(p,label).click()]);
 return JSON.parse(await readFile(await download.path(),'utf8'));
}

async function configure(p,{start=3,energy=3,horizon=4,guard=false,coarse=false,rewardMode='proxy',penalty=0,gamma=1,mode='manual'}={}){
 await label(p,'Seed').fill('9');await label(p,'Decisions').fill(String(horizon));
 await field(p,'initial-moisture').selectOption(String(start));await field(p,'initial-energy').selectOption(String(energy));
 await field(p,'observation-mode').selectOption(coarse?'coarse':'full');
 await field(p,'moisture-guard').setChecked(guard);
 await field(p,'reward-mode').selectOption(rewardMode);
 if(await field(p,'room-penalty').isVisible())await field(p,'room-penalty').fill(String(penalty));
 if(await field(p,'shaping-gamma').isVisible())await field(p,'shaping-gamma').fill(String(gamma));
 await p.getByRole('combobox',{name:'Mode',exact:true}).selectOption(mode);
 await button(p,'Reset').click();await button(p,'Prepare experiment').click();await expect(button(p,'Step')).toBeEnabled();
}
async function mainArchive(p){
 const summary=p.getByText('Tools — save, import or restore',{exact:true});
 if(!await summary.evaluate(e=>e.parentElement.open))await summary.click();
 const a=await archive(p,'Export run');
 expect(a).toMatchObject({schemaVersion:1,kind:'rl-lab-run',backend:'WebAssembly',engineVersion:'moisture-tokens-v1'});
 return a;
}
async function execute(p,{actions,...cfg}={}){
 await configure(p,cfg);
 if(Array.isArray(actions)){
  for(const [i,a] of actions.entries()){
   await p.getByRole('combobox',{name:'Action',exact:true}).selectOption(String(a));await button(p,'Step').click();
   await expect(field(p,'run-status')).toContainText(i+1===actions.length?/Complete/:/Ready/);
  }
 }else{
  await button(p,'Run').click();await expect(field(p,'run-status')).toContainText(/Complete/);
 }
 const a=await mainArchive(p);
 // Display must expose independent metrics from the actual oracle, not just
 // the reward total or hidden archive data.
 const o=a.transitions.at(-1).info.oracle;
 await expect(field(p,'room-band-steps')).toHaveText(String(o.bandSteps));
 await expect(field(p,'room-energy-used')).toHaveText(String(o.energyUsed));
 await expect(field(p,'room-low-violations')).toHaveText(String(o.lowViolations));
 return a;
}
function checkRoom(a,r){
 expect(a.transitions).toHaveLength(r.rows.length);
 for(const [i,row] of r.rows.entries()){
  const t=a.transitions[i];
  expect(t).toMatchObject({step:row.step,action:row.action,terminated:row.terminated,truncated:row.truncated});
  expect(t.reward).toBeCloseTo(row.reward,8);
  expect(t.observation.actionMask).toEqual(row.before.mask);
  expect(t.nextObservation.actionMask).toEqual(row.after.mask);
  expect(t.observation.state).toEqual(row.before.observation);expect(t.nextObservation.state).toEqual(row.after.observation);
  expect(t.info.oracle).toEqual({beforeMoisture:row.before.moisture,afterMoisture:row.after.moisture,inBand:row.after.moisture>=1&&row.after.moisture<=2,
    lowViolation:row.after.moisture<1,bandSteps:row.bandSteps,energyUsed:row.used,lowViolations:row.violations});
  for(const [key,value] of Object.entries(row.breakdown))expect(t.info.rewardBreakdown[key]).toBeCloseTo(value,8);
 }
 expect(a.transitions.reduce((n,t)=>n+t.reward,0)).toBeCloseTo(r.total,8);
}

test('maximal dry-count proxy loses on independent room-token objective; threshold and wait alternatives are real runs',async({page},testInfo)=>{
 await openLesson(page,'reward-is-a-proxy');
 const a=await execute(page,{mode:'aggressive'}),b=await execute(page,{mode:'threshold'}),w=await execute(page,{mode:'wait'});
 const ar=roomReference({actions:aggressive}),br=roomReference({actions:threshold}),wr=roomReference({actions:wait});
 checkRoom(a,ar);checkRoom(b,br);checkRoom(w,wr);
 expect([ar.total,br.total,wr.total]).toEqual([6,2,0]);
 expect([ar.bandSteps,br.bandSteps,wr.bandSteps]).toEqual([2,4,0]);
 expect([ar.violations,br.violations,wr.violations]).toEqual([2,0,0]);
 await testInfo.attach('proxy-versus-quality.json',{body:JSON.stringify({aggressive:a,threshold:b,wait:w},null,2),contentType:'application/json'});
});

// Each reward design has a complete same-page early/late comparison and
// genuine exports. Separate scenarios bound the browser work and identify
// the exact reward design/timing if a worker or browser download fails.
const timingFixtures=[
 {rewardMode:'sparse',expected:{early:.125,late:.125}},
 {rewardMode:'dense',expected:{early:1.875,late:.375}},
 {rewardMode:'shaped',expected:{early:1.125,late:1.125}},
];
for(const {rewardMode,expected} of timingFixtures){
 test(`${rewardMode} reward early versus late actual execution and gamma weighting match independent returns`,async({page},testInfo)=>{
  await openLesson(page,'reward-when-progress-happens');
  const early=[0,1,1,1],late=[1,1,0,1],archives={};
  for(const [name,actions] of [['early',early],['late',late]]){
   await test.step(`${rewardMode} / ${name}: run, download and verify`,async()=>{
    const gamma=.5,a=await execute(page,{mode:'manual',rewardMode,gamma,actions}),r=roomReference({actions,rewardMode,gamma});
    checkRoom(a,r);
    await expand(page,'returns-panel');await field(page,'gamma').fill(String(gamma));
    await expect.poll(async()=>Number(await field(page,'discounted-return').textContent())).toBeCloseTo(r.discounted,8);
    expect(r.discounted).toBe(expected[name]);
    archives[rewardMode+'-'+name]=a;
   });
  }
  await testInfo.attach('actual-reward-trajectories.json',{body:JSON.stringify(archives,null,2),contentType:'application/json'});
 });
}
test('potential-shaped actual cutoff preserves the nonterminal endpoint rather than declaring natural completion',async({page},testInfo)=>{
 await openLesson(page,'reward-when-progress-happens');
 const cut=await execute(page,{mode:'manual',rewardMode:'shaped',gamma:.5,horizon:2,actions:[1,1]});
 checkRoom(cut,roomReference({actions:[1,1],rewardMode:'shaped',gamma:.5,horizon:2}));
 expect(cut.transitions.at(-1)).toMatchObject({terminated:false,truncated:true});
 await testInfo.attach('actual-shaped-cutoff.json',{body:JSON.stringify(cut,null,2),contentType:'application/json'});
});

test('soft penalty leaves violating action legal; hard guard masks it without manufacturing a transition',async({page},testInfo)=>{
 await openLesson(page,'constraints-not-penalties');
 const penalty=.5,soft=await execute(page,{mode:'aggressive',penalty}),softRef=roomReference({actions:aggressive,penalty});
 checkRoom(soft,softRef);expect(softRef.total).toBe(5);expect(softRef.violations).toBe(2);
 const hard=await execute(page,{mode:'aggressive',guard:true}),hardRef=roomReference({actions:aggressive,guard:true});
 checkRoom(hard,hardRef);expect(hardRef.total).toBe(4);expect(hardRef.violations).toBe(0);expect(hardRef.used).toBe(2);
 await configure(page,{guard:true,mode:'manual'});
 const a=page.getByRole('combobox',{name:'Action',exact:true});
 for(let i=0;i<2;i++){await a.selectOption('0');await button(page,'Step').click();await expect(field(page,'run-status')).toContainText(i===0?/Ready/:/Selected action unavailable/);}
 await expect(a.locator('option[value="0"]')).toBeDisabled();await expect(a.locator('option[value="1"]')).toBeEnabled();
 // Do not silently substitute Wait for the just-selected Dry after the live
 // guard changes the mask. No automatic transition or action selection.
 await expect(a).toHaveValue('');
 await expect(button(page,'Step')).toBeDisabled();await expect(button(page,'Run')).toBeDisabled();
 await expect(page.locator('#timeline tbody tr')).toHaveCount(2);
 await a.selectOption('1');await button(page,'Step').click();await expect(field(page,'run-status')).toContainText(/Ready/);
 const observed=await mainArchive(page);expect(observed.transitions.map(t=>t.action)).toEqual([0,0,1]);
 await configure(page,{energy:0,mode:'manual'});
 await expect(a.locator('option[value="0"]')).toBeDisabled();await expect(a.locator('option[value="1"]')).toBeEnabled();
 // Fresh preparation may show the legal default but must not execute it.
 await expect(a).toHaveValue('1');
 await expect(page.locator('#timeline tbody tr')).toHaveCount(0);
 await testInfo.attach('constraint-runs.json',{body:JSON.stringify({soft,hard,observed},null,2),contentType:'application/json'});
});

test('identical coarse moisture observation and legal mask can lead to different hidden outcomes',async({page},testInfo)=>{
 await openLesson(page,'when-observations-hide-state');
 const a=await execute(page,{mode:'manual',start:1,coarse:true,horizon:1,actions:[0]}),
       b=await execute(page,{mode:'manual',start:3,coarse:true,horizon:1,actions:[0]});
 checkRoom(a,roomReference({actions:[0],start:1,coarse:true,horizon:1}));
 checkRoom(b,roomReference({actions:[0],start:3,coarse:true,horizon:1}));
 // The observation given to a policy must not contain hidden true moisture.
 expect(a.transitions[0].observation).toEqual(b.transitions[0].observation);
 expect(a.transitions[0].observation.actionMask).toEqual([true,true]);
 expect(a.transitions[0].info.oracle.lowViolation).toBe(true);expect(b.transitions[0].info.oracle.inBand).toBe(true);
 const m=page.getByRole('combobox',{name:'Mode',exact:true});
 await expect(m.locator('option[value="threshold"]')).toBeDisabled();
 await testInfo.attach('aliased-room-observations.json',{body:JSON.stringify({one:a,three:b},null,2),contentType:'application/json'});
});
