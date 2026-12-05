import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// Independent transition model and linear-system oracle, not imported from
// the C/WASM engine. State 0 has no legal action and exactly zero continuation.
function outcomes(level,action,p){
  if(level===0)throw new Error('Terminal state has no action');
  if(action===1)return [{next:level-1,probability:1,reward:2}];
  return [{next:2,probability:p,reward:0},{next:level===1?0:1,probability:1-p,reward:0}];
}
function q(level,action,values,p,gamma){
  return outcomes(level,action,p).reduce((sum,x)=>sum+x.probability*(x.reward+gamma*values[x.next]),0);
}
function qTable(values,p,gamma){
  return [[null,null],[0,1].map(a=>q(1,a,values,p,gamma)),[0,1].map(a=>q(2,a,values,p,gamma))];
}
function greedy(values,p,gamma){return [1,2].map(s=>q(s,1,values,p,gamma)>q(s,0,values,p,gamma)?1:0);}
function policyValue(policy,p,gamma){
  // Solve (I-gamma P_pi) V = r_pi over the two nonterminal levels.
  const transitions=[1,2].map(s=>outcomes(s,policy[s-1],p));
  const coeff=transitions.map((row,i)=>[1,2].map((s,j)=>(i===j?1:0)-gamma*row.filter(x=>x.next===s).reduce((sum,x)=>sum+x.probability,0)));
  const rhs=transitions.map(row=>row.reduce((sum,x)=>sum+x.probability*x.reward,0));
  const [[a,b],[c,d]]=coeff,[e,f]=rhs,det=a*d-b*c;
  return [0,(e*d-b*f)/det,(a*f-e*c)/det];
}
function sweep(old,p,gamma){
  const next=[0,...[1,2].map(s=>Math.max(q(s,0,old,p,gamma),q(s,1,old,p,gamma)))];
  return {old:[...old],next,residual:Math.max(...next.map((v,i)=>Math.abs(v-old[i]))),policy:greedy(old,p,gamma)};
}
function iterate(p,gamma,cap=1000,tolerance=1e-8){
  const rows=[];let values=[0,0,0];
  for(let i=0;i<cap;i++){const row=sweep(values,p,gamma);rows.push(row);values=row.next;if(row.residual<=tolerance)break;}
  return rows;
}
function policyIterations(policy,p,gamma,cap=10){
  const rows=[];
  for(let i=0;i<cap;i++){
    const values=policyValue(policy,p,gamma),next=greedy(values,p,gamma),stable=next.every((a,j)=>a===policy[j]);
    rows.push({before:[...policy],after:next,values,q:qTable(values,p,gamma),stable});policy=next;if(stable)break;
  }
  return rows;
}
// Independently implement the documented unsigned integer generator with
// BigInt; one reward draw per transition, including deterministic Serve.
const MASK=0xffffffffn,GOLD=0x9e3779b9n,D=2**32;
function fmix(x){x=((x^(x>>16n))*0x85ebca6bn)&MASK;x=((x^(x>>13n))*0xc2b2ae35n)&MASK;return (x^(x>>16n))&MASK;}
function stream(seed,salt){let state=fmix(BigInt(seed)^salt);return()=>{state=(state+GOLD)&MASK;return Number(fmix(state))/D;};}
function mixedSeed(base,i){return Number(fmix((BigInt(base)+BigInt(i)*GOLD)&MASK));}
function energyEpisode({seed=9,start=1,p=.5,horizon=100,choose=s=>s===1?0:1}={}){
  let level=start,total=0;const env=stream(seed,0xa341316cn),policy=stream(seed,0xc8013ea4n),rows=[];
  for(let i=0;i<horizon&&level>0;i++){
    const before=level,action=choose(level,i,policy,rows),draw=env();
    if(action===1){level=before-1;total+=2;}
    else level=draw<p?2:before===1?0:1;
    const reward=action===1?2:0,terminated=level===0,truncated=!terminated&&i+1===horizon;
    rows.push({step:i+1,state:before,action,reward,nextState:level,total,terminated,truncated});
  }
  return rows;
}
function returns(rows,gamma){
  let future=0;
  return [...rows].reverse().map(row=>{future=row.reward+gamma*future;return future;}).reverse();
}
function prediction({base=9,episodes=4,horizon=100,p=.5,gamma=.5,alpha=.5,method='mc-first'}={}){
  const values=[0,0,0],counts=[0,0,0],traces=[],updates=[];let complete=0,truncated=0,decisions=0;
  for(let episode=0;episode<episodes;episode++){
    const seed=mixedSeed(base,episode),rows=energyEpisode({seed,p,horizon});const terminal=rows.at(-1).terminated;
    traces.push({seed,rows,terminal});decisions+=rows.length;terminal?complete++:truncated++;
    if(method==='td0'||method==='td'){
      for(const row of rows){
        const s=row.state,old=values[s],next=row.terminated?0:values[row.nextState],target=row.reward+gamma*next;
        const error=target-old;values[s]=old+alpha*error;counts[s]++;
        updates.push({episode,step:row.step,state:s,before:old,nextValue:next,target,error,after:values[s],count:counts[s]});
      }
    }else if(terminal){
      const visited=new Set(),gs=returns(rows,gamma);
      for(const [i,row] of rows.entries()){
        if(method==='mc-first'&&visited.has(row.state))continue;
        visited.add(row.state);const s=row.state,old=values[s];counts[s]++;
        values[s]+= (gs[i]-values[s])/counts[s];
        updates.push({episode,step:row.step,state:s,target:gs[i],before:old,after:values[s],count:counts[s]});
      }
    }
  }
  const oracle=policyValue([0,1],p,gamma);
  return {values,counts,traces,updates,complete,truncated,decisions,oracle,mae:(Math.abs(values[1]-oracle[1])+Math.abs(values[2]-oracle[2]))/2};
}
function numeric(actual,expected,digits=8){
 if(Array.isArray(expected)){expect(actual).toHaveLength(expected.length);expected.forEach((v,i)=>numeric(actual[i],v,digits));}
 else if(expected===null)expect(actual).toBeNull();
 else expect(actual).toBeCloseTo(expected,digits);
}
const button=(p,name)=>p.getByRole('button',{name,exact:true});
const mode=p=>p.getByRole('combobox',{name:'Mode',exact:true});
const action=p=>p.getByRole('combobox',{name:'Action',exact:true});
const timeline=p=>p.locator('#timeline tbody tr');
async function openDisclosure(p,regex){
 const summary=p.locator('details>summary').filter({hasText:regex});await expect(summary).toBeVisible();
 if(!await summary.evaluate(el=>el.parentElement.open))await summary.click();
}
async function download(p,label){
 const pending=p.waitForEvent('download');await button(p,label).click();return JSON.parse(await readFile(await(await pending).path(),'utf8'));
}
async function exportRun(p){await openDisclosure(p,/^Tools — save, import or restore$/);return download(p,'Export run');}

function control({base=9,episodes=8,horizon=100,p=.5,gamma=.5,epsilon=.2}={}){
 const values=[[null,null],[0,0],[0,0]],counts=[[null,null],[0,0],[0,0]],traces=[],updates=[];
 let complete=0,truncated=0,decisions=0;
 for(let episode=0;episode<episodes;episode++){
  const seed=mixedSeed(base,episode);
  const rows=energyEpisode({seed,p,horizon,choose:(state,_i,rng)=>{
   const greedyAction=values[state][1]>values[state][0]?1:0;
   const branch=rng(),uniform=Number(rng()>=.5);
   return branch<epsilon?uniform:greedyAction;
  }});
  traces.push({seed,rows});decisions+=rows.length;
  if(!rows.at(-1).terminated){truncated++;continue;}
  complete++;
  const seen=new Set(),gs=returns(rows,gamma);
  for(const [i,r] of rows.entries()){
   const key=r.state+':'+r.action;
   if(seen.has(key))continue;
   seen.add(key);const s=r.state,a=r.action,old=values[s][a];
   counts[s][a]++;values[s][a]+=(gs[i]-values[s][a])/counts[s][a];
   updates.push({episode,step:r.step,state:s,action:a,target:gs[i],before:old,after:values[s][a],count:counts[s][a]});
  }
 }
 return {values,counts,traces,updates,complete,truncated,decisions,
  frozen:[1,2].map(s=>values[s][1]>values[s][0]?1:0)};
}
function evaluatedEnergyPolicy(policy,{base=1,trials=4,horizon=100,p=.5,gamma=.5,start=1}={}){
 return Array.from({length:trials},(_,i)=>{
  const seed=mixedSeed(base,i),rows=energyEpisode({seed,p,horizon,start,choose:s=>policy[s-1]});
  const last=rows.at(-1);
  return {seed,steps:rows.length,totalReward:last.total,discountedReturn:returns(rows,gamma)[0],terminated:last.terminated,truncated:last.truncated};
 });
}

const energyNames=['Harvest','Serve'];
const panel=(p,id)=>p.locator('#'+id);
async function expand(p,id){
 const details=panel(p,id);await expect(details).toBeVisible();
 if(!await details.evaluate(el=>el.open))await details.locator(':scope > summary').click();
}
async function lesson(p,id){
 await p.goto('inspectors/'+id+'/');await expect(button(p,'Reset')).toBeEnabled();
}
async function mainSettings(p,{seed=9,start=1,probability=.5,horizon=8,policy='manual'}={}){
 await p.getByLabel('Seed',{exact:true}).fill(String(seed));
 await panel(p,'energy-start').selectOption(String(start));
 await panel(p,'harvest-probability').selectOption(String(probability));
 await p.getByLabel('Decisions',{exact:true}).fill(String(horizon));
 await mode(p).selectOption(policy);await button(p,'Reset').click();
}
async function mainSteps(p,choices,fixture){
 for(const [i,a] of choices.entries()){
  await action(p).selectOption(String(a));await button(p,'Step').click();
  await expect(panel(p,'run-status')).toContainText(fixture[i].terminated||fixture[i].truncated?/Complete/:/Ready/);
 }
 return checkEnergy(p,fixture);
}
async function checkEnergy(p,fixture){
 const archive=await exportRun(p);
 expect(archive).toMatchObject({backend:'WebAssembly',engineVersion:'energy-mdp-v1',config:{environment:'energy-mdp-v1'}});
 expect(archive.transitions).toHaveLength(fixture.length);
 await expect(timeline(p)).toHaveCount(fixture.length);
 for(const [i,f] of fixture.entries()){
  const cells=timeline(p).nth(i).locator('th,td');
  for(const [j,v] of [f.step,energyNames[f.action],f.reward,f.total].entries())await expect(cells.nth(j)).toHaveText(String(v));
  const row=archive.transitions[i];
  expect(row).toMatchObject({step:f.step,action:f.action,reward:f.reward,terminated:f.terminated,truncated:f.truncated,
   observation:{state:{energy:f.state},actionMask:[true,true]},
   nextObservation:{state:{energy:f.nextState},totalReward:f.total,actionMask:f.terminated||f.truncated?[false,false]:[true,true]},
   info:{harvested:f.action===1?null:f.nextState===2}});
  if(i)expect(row.observation).toEqual(archive.transitions[i-1].nextObservation);
 }
 return archive;
}
async function planSettings(p,{algorithm='value-iteration',gamma=.5,initial=[0,1]}={}){
 await expand(p,'planning-panel');
 await panel(p,'plan-algorithm').selectOption(algorithm);
 await panel(p,'plan-gamma').fill(String(gamma));
 if(algorithm==='policy-iteration'){
  await panel(p,'plan-policy1').selectOption(String(initial[0]));
  await panel(p,'plan-policy2').selectOption(String(initial[1]));
 }
 await button(p,'Reset planning').click();await button(p,'Prepare planning').click();
 await expect(button(p,'Plan step')).toBeEnabled();
}
async function planStep(p,index){
 await button(p,'Plan step').click();
 await expect(panel(p,'plan-sweep')).toHaveText(String(index));
}
async function planRun(p){
 await button(p,'Run planning').click();
 await expect(panel(p,'plan-status')).toContainText(/converged|capped|cap reached/i,{timeout:40_000});
}
async function planArchive(p){
 const a=await download(p,'Export planning');
 expect(a).toMatchObject({schemaVersion:1,kind:'rl-lab-planning',backend:'WebAssembly',engineVersion:'energy-mdp-v1'});
 return a;
}
function planTraces(a){expect(Array.isArray(a.traces)).toBe(true);return a.traces;}
function checkPlanTrace(trace,before,backup,after,p,gamma){
 numeric(trace.beforeValues,before);numeric(trace.backupValues,backup);numeric(trace.afterValues,after);
 const expected=qTable(backup,p,gamma);numeric(trace.qValues,expected);
 expect(trace.backups).toHaveLength(4);
 for(const s of [1,2])for(const a of [0,1]){
  const candidate=trace.backups.find(row=>row.state===s&&row.action===a);
  expect(candidate.candidate).toBeCloseTo(expected[s][a],9);
  expect(candidate.terms.reduce((n,t)=>n+t.probability,0)).toBeCloseTo(1,9);
  const terms=outcomes(s,a,p).filter(x=>x.probability>0);
  for(const term of terms){
   const actual=candidate.terms.find(t=>t.nextState===term.next);
   expect(actual).toMatchObject({nextState:term.next,probability:term.probability,reward:term.reward});
   expect(actual.nextValue).toBeCloseTo(backup[term.next],9);
   expect(actual.weighted).toBeCloseTo(term.probability*(term.reward+gamma*backup[term.next]),9);
  }
 }
}
async function prepareLearning(p,{algorithm='mc-first',base=9,episodes=1,horizon=100,gamma=.5,alpha=.5,epsilon=.2}={}){
 await expand(p,'learning-panel');
 await panel(p,'learn-algorithm').selectOption(algorithm);
 await panel(p,'learn-seed').fill(String(base));await panel(p,'learn-episodes').fill(String(episodes));
 await panel(p,'learn-horizon').fill(String(horizon));await panel(p,'learn-gamma').fill(String(gamma));
 if(await panel(p,'learn-alpha').isVisible()&&await panel(p,'learn-alpha').isEnabled())await panel(p,'learn-alpha').fill(String(alpha));
 if(await panel(p,'learn-epsilon').isVisible()&&await panel(p,'learn-epsilon').isEnabled())await panel(p,'learn-epsilon').fill(String(epsilon));
 await button(p,'Reset learning').click();await button(p,'Prepare learning').click();
 await expect(button(p,'Learning step')).toBeEnabled();
}
async function learningStep(p,decisions){
 await button(p,'Learning step').click();await expect(panel(p,'learn-decisions')).toHaveText(String(decisions));
}
async function learningRun(p){
 await button(p,'Run learning').click();await expect(panel(p,'learn-status')).toContainText(/^Complete —/i,{timeout:35_000});
}
async function learningArchive(p){
 const a=await download(p,'Export learning');
 expect(a).toMatchObject({schemaVersion:1,kind:'rl-lab-learning',backend:'WebAssembly',engineVersion:'energy-mdp-v1'});
 return a;
}
function learningTraces(a){expect(Array.isArray(a.traces)).toBe(true);return a.traces;}
function checkLearningSnapshot(actual,oracle){
 numeric(actual.values,oracle.values);expect(actual.valueCounts).toEqual(oracle.counts);
 expect(actual).toMatchObject({completed:oracle.complete,truncated:oracle.truncated,decisions:oracle.decisions,episodesFinished:oracle.complete+oracle.truncated});
}
function checkLearningTransitions(actual,expected){
 expect(actual).toHaveLength(expected.length);
 for(const [i,f] of expected.entries()){
  expect(actual[i].transition).toMatchObject({step:f.step,state:f.state,action:f.action,reward:f.reward,nextState:f.nextState,terminated:f.terminated,truncated:f.truncated});
 }
}

test('tiny energy model has actual probability rows, capacity, depletion and cutoff flags',async({page})=>{
 await lesson(page,'small-energy-model');await mainSettings(page);
 await planSettings(page);
 await expect(panel(page,'plan-model')).toContainText(/Harvest/i);
 // The starting model has the stated nonterminal transition distribution.
 await planStep(page,1);
 const prepared=await planArchive(page);
 expect(prepared.model[0]).toMatchObject({state:0,actionMask:[false,false],actions:[]});
 for(const s of [1,2])for(const a of [0,1]){
  const modelRow=prepared.model[s].actions.find(x=>x.action===a);
  expect(modelRow.outcomes.reduce((n,x)=>n+x.probability,0)).toBe(1);
  for(const term of outcomes(s,a,.5))expect(modelRow.outcomes).toContainEqual({nextState:term.next,probability:term.probability,reward:term.reward});
 }
 const plan=planTraces(prepared)[0];
 checkPlanTrace(plan,[0,0,0],[0,0,0],[0,2,2],.5,.5);
 const one=energyEpisode({seed:9,horizon:8,choose:()=>0}).slice(0,1);
 await mainSteps(page,[0],one);
 await mainSettings(page);await mainSteps(page,[1],energyEpisode({seed:9,horizon:8,choose:()=>1}));
 await mainSettings(page,{probability:1});
 const choices=[0,0,1,1],known=energyEpisode({seed:9,p:1,horizon:8,choose:(_s,i)=>choices[i]});
 await mainSteps(page,choices,known);
 expect(known.map(r=>r.nextState)).toEqual([2,2,1,0]);
 await mainSettings(page,{probability:1,horizon:1});
 await mainSteps(page,[0],energyEpisode({seed:9,p:1,horizon:1,choose:()=>0}));
 await mainSettings(page,{probability:0,horizon:1});
 const terminal=energyEpisode({seed:9,p:0,horizon:1,choose:()=>0});
 await mainSteps(page,[0],terminal);expect(terminal[0]).toMatchObject({terminated:true,truncated:false,nextState:0});
});

test('fixed Serve samples at each start level agree with exact policy values, not stochastic trajectory equality',async({page})=>{
 await lesson(page,'value-of-a-starting-level');
 for(const start of [1,2]){
  await mainSettings(page,{start,policy:'fixed'});await button(page,'Run').click();
  await expect(panel(page,'run-status')).toContainText(/Complete/);
  await checkEnergy(page,energyEpisode({seed:9,start,horizon:8,choose:()=>1}));
 }
 await planSettings(page,{algorithm:'policy-iteration',initial:[1,1]});
 await planStep(page,1);
 const trace=planTraces(await planArchive(page))[0],expected=policyValue([1,1],.5,.5);
 numeric(expected,[0,2,3]);checkPlanTrace(trace,[0,0,0],expected,expected,.5,.5);
 await mainSettings(page,{policy:'harvest-serve',seed:9});
 await button(page,'Run').click();await expect(panel(page,'run-status')).toContainText(/Complete/);
 await checkEnergy(page,energyEpisode({seed:9,horizon:8}));
});

test('Bellman action backups use known probabilities and fixed evaluated continuation',async({page})=>{
 await lesson(page,'one-bellman-backup');
 for(const p of [.5,1]){
  await panel(page,'harvest-probability').selectOption(String(p));
  await planSettings(page,{algorithm:'policy-iteration',gamma:.5,initial:[1,1]});await planStep(page,1);
  const trace=planTraces(await planArchive(page))[0],values=[0,2,3];
  checkPlanTrace(trace,[0,0,0],values,values,p,.5);
  expect(trace.qValues[1][0]).toBeCloseTo(p===.5?.75:1.5,9);
  expect(trace.qValues[1][1]).toBe(2);
  await expand(page,'plan-backup-panel');await expect(panel(page,'plan-backups')).toBeVisible();
  await expect(panel(page,'plan-backups')).toContainText(/Harvest/i);
 }
 await planSettings(page,{algorithm:'policy-iteration',gamma:0,initial:[1,1]});await planStep(page,1);
 const zero=planTraces(await planArchive(page))[0];
 checkPlanTrace(zero,[0,0,0],[0,2,2],[0,2,2],1,0);
 await panel(page,'plan-gamma').fill('1');await button(page,'Reset planning').click();await button(page,'Prepare planning').click();
 await expect(panel(page,'plan-status')).toContainText(/Error:.*0.95/i);
 await expect(button(page,'Plan step')).toBeDisabled();
});

test('synchronous value iteration visibly reduces residual; changing discount alters optimal policy',async({page},testInfo)=>{
 await lesson(page,'iterate-values-and-policies');await planSettings(page);
 for(let i=1;i<=3;i++)await planStep(page,i);
 const first=planTraces(await planArchive(page)),expected=iterate(.5,.5,3);
 expect(first).toHaveLength(3);
 for(const [i,f] of expected.entries()){
  checkPlanTrace(first[i],f.old,f.old,f.next,.5,.5);numeric(first[i].residual,f.residual);
 }
 expect(first.at(-1).converged).toBe(true);expect(first.at(-1).policyAfter).toEqual([null,1,1]);
 await panel(page,'harvest-probability').selectOption('1');await planSettings(page,{gamma:.5});await planRun(page);
 const simple=planTraces(await planArchive(page)).at(-1);expect(simple.policyAfter).toEqual([null,1,1]);
 await planSettings(page,{gamma:.9});await planRun(page);
 const high=planTraces(await planArchive(page)).at(-1);
 expect(high.converged).toBe(true);expect(high.residual).toBeLessThanOrEqual(1e-8);
 numeric(high.afterValues,[0,180/19,200/19],5);expect(high.policyAfter).toEqual([null,0,1]);
 await mainSettings(page,{probability:1,policy:'harvest-serve',horizon:4});await button(page,'Run').click();
 await expect(panel(page,'run-status')).toContainText(/Complete/);
 await checkEnergy(page,energyEpisode({seed:9,p:1,horizon:4}));
 await testInfo.attach('value-iteration.json',{body:JSON.stringify({initial:first,high},null,2),contentType:'application/json'});
});

test('policy iteration evaluates H,S then improves to S,S before stability',async({page})=>{
 await lesson(page,'evaluate-and-improve-policy');
 await planSettings(page,{algorithm:'policy-iteration',initial:[0,1]});
 await planStep(page,1);await planStep(page,2);
 const traces=planTraces(await planArchive(page)),expected=policyIterations([0,1],.5,.5);
 expect(traces).toHaveLength(2);
 for(const [i,f] of expected.entries()){
  checkPlanTrace(traces[i],i===0?[0,0,0]:expected[i-1].values,f.values,f.values,.5,.5);
  expect(traces[i].policyBefore).toEqual([null,...f.before]);expect(traces[i].policyAfter).toEqual([null,...f.after]);
  expect(traces[i].converged).toBe(f.stable);expect(traces[i].evaluationResidual).toBeLessThanOrEqual(1e-8);
 }
 numeric(traces[0].afterValues,[0,4/7,16/7]);numeric(traces[1].afterValues,[0,2,3]);
 await planSettings(page,{algorithm:'value-iteration'});await planRun(page);
 numeric(planTraces(await planArchive(page)).at(-1).afterValues,traces[1].afterValues);
});

test('Monte Carlo waits for natural complete returns and distinguishes first/every visit from truncation',async({page},testInfo)=>{
 await lesson(page,'returns-from-experience');await prepareLearning(page,{algorithm:'mc-first'});
 await learningStep(page,1);await learningStep(page,2);
 let traces=learningTraces(await learningArchive(page));
 expect(traces.every(t=>t.updates.length===0)).toBe(true);
 expect(traces.at(-1).snapshot.valueCounts).toEqual([0,0,0]);
 await learningStep(page,3);
 const first=await learningArchive(page);traces=learningTraces(first);
 const oracle=prediction({episodes:1,method:'mc-first'});
 checkLearningTransitions(traces,oracle.traces[0].rows);checkLearningSnapshot(traces.at(-1).snapshot,oracle);
 expect(traces.at(-1).trajectory.map(r=>r.returnToGo)).toEqual([1,2,0]);
 expect(traces.at(-1).trajectory.map(r=>r.eligible)).toEqual([true,true,false]);
 expect(traces.at(-1).updates.map(u=>[u.state,u.target,u.newValue])).toEqual([[1,1,1],[2,2,2]]);
 await prepareLearning(page,{algorithm:'mc-every'});await learningRun(page);
 const every=learningTraces(await learningArchive(page)),everyOracle=prediction({episodes:1,method:'mc-every'});
 checkLearningTransitions(every,everyOracle.traces[0].rows);checkLearningSnapshot(every.at(-1).snapshot,everyOracle);
 expect(every.at(-1).trajectory.every(r=>r.eligible)).toBe(true);
 await prepareLearning(page,{algorithm:'mc-first',horizon:1});await learningRun(page);
 const cut=learningTraces(await learningArchive(page));
 expect(cut.at(-1).transition).toMatchObject({terminated:false,truncated:true,nextState:2});
 expect(cut.at(-1).updates).toHaveLength(0);expect(cut.at(-1).trajectory[0].returnToGo).toBeNull();
 checkLearningSnapshot(cut.at(-1).snapshot,prediction({episodes:1,horizon:1,method:'mc-first'}));
 await testInfo.attach('mc-first-visit.json',{body:JSON.stringify(first,null,2),contentType:'application/json'});
});

test('TD updates immediately and uses nonzero continuation on external cutoff, not natural terminal',async({page},testInfo)=>{
 await lesson(page,'update-before-episode-end');await prepareLearning(page,{algorithm:'td0',episodes:2});
 for(let i=1;i<=4;i++)await learningStep(page,i);
 const first=learningTraces(await learningArchive(page)),oracle=prediction({episodes:2,method:'td0'});
 const expected=oracle.traces.flatMap(t=>t.rows).slice(0,4);
 checkLearningTransitions(first,expected);
 expect(first[3].updates[0]).toMatchObject({state:1,oldValue:0,nextValue:1,target:.5,error:.5,alpha:.5,newValue:.25,bootstrapped:true});
 expect(first[2].updates[0]).toMatchObject({target:0,nextValue:0,bootstrapped:false});
 await prepareLearning(page,{algorithm:'td0',episodes:2,alpha:1});for(let i=1;i<=4;i++)await learningStep(page,i);
 const replace=learningTraces(await learningArchive(page));
 expect(replace[3].updates[0].newValue).toBe(1);
 expect(replace.map(t=>t.transition)).toEqual(first.map(t=>t.transition));
 await prepareLearning(page,{algorithm:'td0',episodes:2,alpha:0});for(let i=1;i<=4;i++)await learningStep(page,i);
 expect(learningTraces(await learningArchive(page)).at(-1).snapshot.values).toEqual([0,0,0]);
 await prepareLearning(page,{algorithm:'td0',episodes:2,horizon:2});await learningRun(page);
 const cut=learningTraces(await learningArchive(page));
 checkLearningSnapshot(cut.at(-1).snapshot,prediction({episodes:2,horizon:2,method:'td0'}));
 expect(cut.at(-1).transition).toMatchObject({state:2,action:1,nextState:1,truncated:true,terminated:false});
 expect(cut.at(-1).updates[0]).toMatchObject({nextValue:.25,target:2.125,newValue:1.5625,bootstrapped:true});
 await testInfo.attach('td-cutoff.json',{body:JSON.stringify(cut,null,2),contentType:'application/json'});
});

async function controlEvaluation(p,{policy='learned',trainSeed=9,trainEpisodes=40,trainHorizon=100,evalSeed=73,evalEpisodes=4,evalHorizon=100,gamma=.5,epsilon=.2,evalStart=1}={}){
 await expand(p,'control-eval-panel');await panel(p,'control-eval-policy').selectOption(policy);
 const settings=[['control-train-seed',trainSeed],['control-train-episodes',trainEpisodes],['control-train-horizon',trainHorizon],
  ['control-train-epsilon',epsilon],['control-gamma',gamma],['control-eval-seed',evalSeed],
  ['control-eval-episodes',evalEpisodes],['control-eval-horizon',evalHorizon]];
 for(const [id,value] of settings) {
  const input=panel(p,id);
  if(await input.isEnabled())await input.fill(String(value));
  else await expect(input).toHaveValue(String(value));
 }
 await panel(p,'control-eval-start').selectOption(String(evalStart));
 await button(p,'Run control evaluation').click();
 await expect(panel(p,'control-eval-status')).toContainText(/^Evaluation complete —/i,{timeout:35_000});
 await expect(panel(p,'control-eval-results').locator('tbody tr')).toHaveCount(evalEpisodes);
 const archive=await download(p,'Export control evaluation');
 const trained=control({base:trainSeed,episodes:trainEpisodes,horizon:trainHorizon,gamma,epsilon});
 const frozen=policy==='learned'?trained.frozen:policy==='serve'?[1,1]:[0,1];
 const expectedRows=evaluatedEnergyPolicy(frozen,{base:evalSeed,trials:evalEpisodes,horizon:evalHorizon,gamma,start:evalStart});
 expect(archive).toMatchObject({schemaVersion:1,kind:'rl-lab-control-evaluation',backend:'WebAssembly',engineVersion:'energy-mdp-v1',
  config:{policy,trainSeed,trainEpisodes,trainHorizon,evalSeed,evalEpisodes,evalHorizon,gamma,epsilon,evalStartLevel:evalStart},
  policy:[null,...frozen],trainSeeds:Array.from({length:trainEpisodes},(_,i)=>mixedSeed(trainSeed,i)),
  evalSeeds:expectedRows.map(r=>r.seed),stopReason:'complete'});
 expect(archive.rows).toHaveLength(expectedRows.length);
 for(const [i,row] of expectedRows.entries()){
  const actual=archive.rows[i];expect(actual).toMatchObject({seed:row.seed,steps:row.steps,totalReward:row.totalReward,terminated:row.terminated,truncated:row.truncated});
  numeric(actual.discountedReturn,row.discountedReturn);
 }
 if(policy==='learned'){
  numeric(archive.training.qValues,trained.values);expect(archive.training.qCounts).toEqual(trained.counts);
  expect(archive.training.policy).toEqual([null,...trained.frozen]);
  expect(archive.training).toMatchObject({completed:trained.complete,truncated:trained.truncated,decisions:trained.decisions});
 }else expect(archive.training).toBeNull();
 expect(archive.evalSeeds.every(seed=>!archive.trainSeeds.includes(seed)&&seed!==trainSeed)).toBe(true);
 numeric(archive.summary.mean,expectedRows.reduce((s,r)=>s+r.discountedReturn,0)/evalEpisodes);
 numeric(archive.summary.min,Math.min(...expectedRows.map(r=>r.discountedReturn)));
 numeric(archive.summary.max,Math.max(...expectedRows.map(r=>r.discountedReturn)));
 return archive;
}

test('MC control learns only completed state-action returns; frozen holdout compares learned and fixed policies',async({page},testInfo)=>{
 await lesson(page,'improve-from-sampled-episodes');
 await prepareLearning(page,{algorithm:'mc-control',base:9,episodes:40,epsilon:.2});
 const expected=control({base:9,episodes:40,epsilon:.2});
 let decisions=0;
 for(const _ of expected.traces[0].rows)await learningStep(page,++decisions);
 const first=learningTraces(await learningArchive(page));
 checkLearningTransitions(first,expected.traces[0].rows);
 expect(first.at(-1).trajectory.every(r=>r.returnToGo!==null)).toBe(true);
 await learningRun(page);
 const trained=learningTraces(await learningArchive(page)).at(-1).snapshot;
 numeric(trained.qValues,expected.values);expect(trained.qCounts).toEqual(expected.counts);
 expect(trained.policy).toEqual([null,...expected.frozen]);
 const learned=await controlEvaluation(page,{policy:'learned'});
 const serve=await controlEvaluation(page,{policy:'serve'});
 const harvest=await controlEvaluation(page,{policy:'harvest-serve'});
 expect(serve.evalSeeds).toEqual(learned.evalSeeds);expect(harvest.evalSeeds).toEqual(learned.evalSeeds);
 const start2=await controlEvaluation(page,{policy:'learned',evalStart:2});
 expect(start2.training).toEqual(learned.training);expect(start2.evalSeeds).toEqual(learned.evalSeeds);
 const serve2=await controlEvaluation(page,{policy:'serve',evalStart:2});
 const harvest2=await controlEvaluation(page,{policy:'harvest-serve',evalStart:2});
 expect(serve2.training).toBeNull();expect(harvest2.training).toBeNull();
 await testInfo.attach('mc-control-holdouts.json',{body:JSON.stringify({learned,serve,harvest,start2,serve2,harvest2},null,2),contentType:'application/json'});
});

async function predictionComparison(p,{algorithm='mc-first',episodes=4,horizon=100,seedList=[9,16,42]}={}){
 await expand(p,'learning-panel');await panel(p,'learn-algorithm').selectOption(algorithm);
 await panel(p,'learn-episodes').fill(String(episodes));await panel(p,'learn-horizon').fill(String(horizon));
 await panel(p,'learn-gamma').fill('0.5');
 if(await panel(p,'learn-alpha').isVisible()&&await panel(p,'learn-alpha').isEnabled())await panel(p,'learn-alpha').fill('0.5');
 await expand(p,'prediction-panel');await panel(p,'prediction-seeds').fill(seedList.join(','));
 await button(p,'Run prediction comparison').click();
 await expect(panel(p,'prediction-status')).toContainText(/comparison complete/i,{timeout:35_000});
 const archive=await download(p,'Export prediction comparison');
 expect(archive).toMatchObject({schemaVersion:1,kind:'rl-lab-prediction-comparison',backend:'WebAssembly',
  engineVersion:'energy-mdp-v1',config:{algorithm,episodes,horizon,seedList},stopReason:'complete'});
 const expected=seedList.map(seed=>({seed,...prediction({base:seed,episodes,horizon,method:algorithm})}));
 expect(archive.rows).toHaveLength(expected.length);
 await expect(panel(p,'prediction-results').locator('tbody tr')).toHaveCount(expected.length);
 for(const [i,f] of expected.entries()){
  const row=archive.rows[i];
  expect(row).toMatchObject({seed:f.seed,valueCounts:f.counts,decisions:f.decisions,completed:f.complete,truncated:f.truncated});
  numeric(row.values,f.values);numeric(row.mae,f.mae);
 }
 const mean=expected.reduce((s,r)=>s+r.mae,0)/expected.length;
 numeric(archive.summary.mean,mean);numeric(archive.summary.min,Math.min(...expected.map(r=>r.mae)));numeric(archive.summary.max,Math.max(...expected.map(r=>r.mae)));
 return archive;
}

test('matched prediction seeds compare actual MC and TD values/errors with exact oracle at two budgets',async({page},testInfo)=>{
 await lesson(page,'exact-vs-sampled-values');
 const small=[],large=[];
 for(const method of ['mc-first','mc-every','td0'])small.push(await predictionComparison(page,{algorithm:method,episodes:4}));
 numeric(small[0].rows[0].values,[0,3/4,2]);numeric(small[1].rows[0].values,[0,3/7,2]);numeric(small[2].rows[0].values,[0,29/256,485/256]);
 expect(small.every(a=>a.rows.map(r=>r.seed).join(',')==='9,16,42')).toBe(true);
 for(const method of ['mc-first','mc-every','td0'])large.push(await predictionComparison(page,{algorithm:method,episodes:40}));
 // Earlier completed comparisons remain inspectable with their original
 // config and evidence, not the current editor settings.
 await expand(page,'prediction-history-panel');
 await expect(panel(page,'prediction-history').locator('tbody tr')).toHaveCount(6);
 await panel(page,'prediction-history-select').selectOption('1');
 expect(await download(page,'Export prediction comparison')).toEqual(small[0]);
 await panel(page,'prediction-history-select').selectOption('latest');
 expect(await download(page,'Export prediction comparison')).toEqual(large[2]);
 const cutoff=await predictionComparison(page,{algorithm:'mc-first',episodes:4,horizon:2});
 expect(cutoff.rows[0].truncated).toBeGreaterThan(0);
 await expect(panel(page,'prediction-history').locator('tbody tr')).toHaveCount(6);
 await expect(panel(page,'prediction-history-select').locator('option[value="1"]')).toHaveCount(0);
 await testInfo.attach('prediction-comparison.json',{body:JSON.stringify({small,large,cutoff},null,2),contentType:'application/json'});
 const width=await page.evaluate(()=>({view:document.documentElement.clientWidth,width:document.documentElement.scrollWidth}));
 expect(width.width).toBeLessThanOrEqual(width.view);
 await testInfo.attach('prediction-320.png',{body:await page.screenshot({fullPage:true,caret:'initial'}),contentType:'image/png'});
});

test('bounded long learning job pauses, resumes, cancels and rejects stale trace after edit',async({page})=>{
 await lesson(page,'update-before-episode-end');
 await panel(page,'harvest-probability').selectOption('1');
 // The H,S prediction rule cycles under perfect fictional harvest. A long
 // bounded request gives enough time to exercise actual worker lifecycle.
 await prepareLearning(page,{algorithm:'td0',episodes:100,horizon:100});
 await button(page,'Run learning').click();
 await expect(panel(page,'learn-status')).toContainText(/Running learning/i);
 await expect.poll(async()=>Number(await panel(page,'learn-decisions').textContent())).toBeGreaterThan(0);
 await expect(button(page,'Run')).toBeDisabled();
 await button(page,'Pause learning').click();
 await expect(panel(page,'learn-status')).toContainText(/Paused/i);
 const atPause=Number(await panel(page,'learn-decisions').textContent());
 await new Promise(resolve=>setTimeout(resolve,200)); // one requested step may finish
 const paused=Number(await panel(page,'learn-decisions').textContent());
 expect(paused).toBeGreaterThanOrEqual(atPause);expect(paused).toBeLessThanOrEqual(atPause+1);
 await new Promise(resolve=>setTimeout(resolve,250));
 await expect(panel(page,'learn-decisions')).toHaveText(String(paused));
 await button(page,'Resume learning').click();
 await expect.poll(async()=>Number(await panel(page,'learn-decisions').textContent())).toBeGreaterThan(paused);
 await button(page,'Cancel learning').click();await expect(panel(page,'learn-status')).toContainText(/Cancelled/i);
 const cancelled=await learningArchive(page);
 expect(cancelled.stopReason).toBe('cancelled');expect(cancelled.traces.at(-1).snapshot.done).toBe(false);
 const finalCount=Number(await panel(page,'learn-decisions').textContent());
 await new Promise(resolve=>setTimeout(resolve,250));await expect(panel(page,'learn-decisions')).toHaveText(String(finalCount));
 await panel(page,'learn-gamma').fill('0.25');
 await expect(panel(page,'learn-config')).toContainText(/previous.*settings changed/i);
 const stale=await learningArchive(page);expect(stale.config.gamma).toBe(.5);
 await button(page,'Reset learning').click();await expect(button(page,'Export learning')).toBeDisabled();
});


test('imported energy trajectory setup and nested sequential tools stay tab-only and restore original saved drafts',async({page})=>{
 await page.goto('playground/');
 await expect(button(page,'Reset')).toBeEnabled();
 await panel(page,'environment').selectOption('energy-mdp-v1');
 // The retrospective calculator, planner, learning algorithm and control
 // evaluator have distinct independent discounts, each discoverable by name.
 for(const [name,id] of [['Discount (gamma)','gamma'],['Planning discount (gamma)','plan-gamma'],['Learning discount (gamma)','learn-gamma'],['Control discount (gamma)','control-gamma']]) {
  const input=page.getByLabel(name,{exact:true});
  await expect(input).toHaveCount(1);await expect(input).toHaveAttribute('id',id);
 }
 await mainSettings(page,{seed:9,policy:'fixed',start:1});
 await button(page,'Run').click();
 await expect(panel(page,'run-status')).toContainText(/Complete/);
 const archive=await exportRun(page);
 await page.getByLabel('Seed',{exact:true}).fill('31');
 await expand(page,'planning-panel');
 await panel(page,'plan-gamma').fill('0.75');
 await expand(page,'learning-panel');
 await panel(page,'learn-algorithm').selectOption('td0');
 await panel(page,'learn-seed').fill('17');
 await panel(page,'learn-episodes').fill('3');
 // Capture persisted originals through storage solely to check isolation;
 // every mutation and restore is through actual user-facing controls.
 const savedDraft=()=>page.evaluate(()=>Object.fromEntries(Object.entries(localStorage).filter(([key])=>key.includes(':draft:')||key.includes(':sequential:'))));
 const prior=await savedDraft();
 expect(Object.keys(prior).length).toBeGreaterThanOrEqual(3);
 const applyImport=async()=>{
  await openDisclosure(page,/^Tools — save, import or restore$/);
  await page.getByLabel('Import run',{exact:true}).setInputFiles({name:'energy-run.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(archive))});
  await expect(button(page,'Use imported configuration')).toBeEnabled();
  await button(page,'Use imported configuration').click();
  await expect(page.getByLabel('Seed',{exact:true})).toHaveValue('9');
  await expect(panel(page,'storage-status')).toContainText(/tab-only/i);
  await expect(timeline(page)).toHaveCount(0);
  await expect(button(page,'Export planning')).toBeDisabled();
  await expect(button(page,'Export learning')).toBeDisabled();
  await expand(page,'planning-panel');
  await panel(page,'plan-gamma').fill('0.25');
  await expect(panel(page,'plan-draft-status')).toContainText(/this tab only/i);
  await expand(page,'learning-panel');
  await panel(page,'learn-seed').fill('99');
  await panel(page,'learn-episodes').fill('1');
  await expect(panel(page,'learn-draft-status')).toContainText(/this tab only/i);
  await button(page,'Prepare learning').click();
  await expect(button(page,'Learning step')).toBeEnabled();
  await learningStep(page,1);
  expect((await learningArchive(page)).config.seed).toBe(99);
  expect(await savedDraft()).toEqual(prior);
 };
 const assertOriginal=async()=>{
  await expect(page.getByLabel('Seed',{exact:true})).toHaveValue('31');
  await expand(page,'planning-panel');
  await expect(panel(page,'plan-gamma')).toHaveValue('0.75');
  await expand(page,'learning-panel');
  await expect(panel(page,'learn-seed')).toHaveValue('17');
  await expect(panel(page,'learn-episodes')).toHaveValue('3');
  await expect(panel(page,'learn-algorithm')).toHaveValue('td0');
  await expect(timeline(page)).toHaveCount(0);
  await expect(button(page,'Export planning')).toBeDisabled();
  await expect(button(page,'Export learning')).toBeDisabled();
  await expect(panel(page,'learn-status')).toContainText(/Ready to prepare learning/i);
  expect(await savedDraft()).toEqual(prior);
 };
 await applyImport();
 await openDisclosure(page,/^Tools — save, import or restore$/);
 await button(page,'Return to saved draft').click();
 await assertOriginal();
 await applyImport();
 await page.reload();
 await expect(button(page,'Reset')).toBeEnabled();
 await panel(page,'environment').selectOption('energy-mdp-v1');
 await assertOriginal();
});
