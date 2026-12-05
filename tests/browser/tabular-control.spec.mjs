import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// Independent arithmetic implementation of the documented simulator, not
// imported from any course source or used to populate the workbench output.
const MASK=0xffffffffn,GOLDEN=0x9e3779b9n,SCALE=2**32;
function mix(x) {
  x=((x^(x>>16n))*0x85ebca6bn)&MASK;
  x=((x^(x>>13n))*0xc2b2ae35n)&MASK;
  return (x^(x>>16n))&MASK;
}
function mixedSeed(base,index){return Number(mix((BigInt(base)+BigInt(index)*GOLDEN)&MASK));}
function stream(seed,salt){
  let state=mix(BigInt(seed)^salt);
  return ()=>{state=(state+GOLDEN)&MASK;return Number(mix(state))/SCALE;};
}
const legal=s=>s===3?[]:s===2?[0]:[0,1];
const mask=s=>[legal(s).includes(0),legal(s).includes(1)];
const blank=()=>[[0,0],[0,0],[0,null],[null,null]];
function nextRoute(state,action,draw,p){
  if(!legal(state).includes(action))throw new Error('Illegal action in reference model');
  if(state===0)return action===0?[1,-1]:[2,-2];
  if(state===1)return action===1?[2,-2]:draw<p?[3,4]:[2,-3];
  return [3,4];
}
function greedy(q,state){
  const moves=legal(state);
  if(!moves.length)return null;
  return moves.reduce((best,a)=>q[state][a]>q[state][best]?a:best,moves[0]);
}
function clone(x){return JSON.parse(JSON.stringify(x));}
function behavior(q,state,epsilon,rng){
  const choices=legal(state);
  const u=rng(),draw=rng();
  const explore=u<epsilon;
  return {action:explore?choices[Math.floor(draw*choices.length)]:greedy(q,state),explore};
}
function tabularReference({base=9,episodes=6,horizon=3,p=.75,gamma=.9,alpha=.5,epsilon=.4,algorithm='q-learning',rewardOnly=false}={}){
  const q=blank(),counts=blank(),traces=[],rows=[];
  for(let e=0;e<episodes;e++){
    const seed=mixedSeed(base,e),env=stream(seed,0xa341316cn),policy=stream(seed,0xc8013ea4n);
    let s=0,choice=behavior(q,s,epsilon,policy),total=0,G=0,weight=1;
    for(let step=1;step<=horizon;step++){
      const a=choice.action,before=clone(q),[next,reward]=nextRoute(s,a,env(),p);
      const terminated=next===3,truncated=!terminated&&step===horizon;
      const nextChoice=terminated?null:behavior(q,next,epsilon,policy);
      const nextMax=terminated?0:q[next][greedy(q,next)],nextPolicy=terminated?0:q[next][nextChoice.action];
      const old=q[s][a],continuation=algorithm==='sarsa'?nextPolicy:nextMax;
      const target=reward+gamma*continuation,error=target-old;
      const newValue=old+alpha*((rewardOnly?reward:target)-old);
      q[s][a]=newValue;counts[s][a]++;
      total+=reward;G+=weight*reward;weight*=gamma;
      traces.push({episode:e+1,episodeSeed:seed,step,state:s,action:a,reward,nextState:next,terminated,truncated,
        explore:choice.explore,before,after:clone(q),oldValue:old,nextMax,nextPolicy,nextAction:nextChoice?.action??null,
        continuation,target,error,newValue,countAfter:counts[s][a]});
      if(terminated||truncated){rows.push({seed,totalReward:total,discountedReturn:G,steps:step,terminated,truncated});break;}
      s=next;choice=nextChoice;
    }
  }
  return {q,counts,traces,rows,policy:[0,1,2,3].map(s=>greedy(q,s))};
}
function evaluateRoute(policy,{base=73,trials=4,horizon=3,p=.75,gamma=.9}={}){
  return Array.from({length:trials},(_,i)=>{
    const seed=mixedSeed(base,i),env=stream(seed,0xa341316cn);let state=0,total=0,G=0,w=1,steps=0;
    while(state!==3&&steps<horizon){const [next,r]=nextRoute(state,policy[state],env(),p);state=next;total+=r;G+=w*r;w*=gamma;steps++;}
    return {seed,totalReward:total,discountedReturn:G,steps,terminated:state===3,truncated:state!==3};
  });
}

const button=(p,name)=>p.getByRole('button',{name,exact:true});
const field=(p,id)=>p.locator('#'+id);
const exactLabel=(p,name)=>p.getByLabel(name,{exact:true});
async function expand(p,id){const d=field(p,id);await expect(d).toBeVisible();if(!await d.evaluate(e=>e.open))await d.locator(':scope > summary').click();}
// Chapter 7's primary lesson now executes complete Python/Gymnasium code.
// Keep the independent C/WASM inspector coverage in the real optional
// Playground. Every numerical control is configured by the same test helpers.
async function selectNativeDetour(p){
 await expect(button(p,'Reset')).toBeEnabled();
 await field(p,'environment').selectOption('detour-route-v1');
 await expect(field(p,'tabular-panel')).toBeVisible();
}
async function openNativeDetour(p){await p.goto('playground/');await selectNativeDetour(p);}
async function archive(p,label){const pending=p.waitForEvent('download');await button(p,label).click();return JSON.parse(await readFile(await(await pending).path(),'utf8'));}
function numeric(actual,expected,digits=8){
  if(Array.isArray(expected)){expect(actual).toHaveLength(expected.length);expected.forEach((value,i)=>numeric(actual[i],value,digits));}
  else if(expected===null)expect(actual).toBeNull();
  else expect(actual).toBeCloseTo(expected,digits);
}

async function prepareTab(p,{algorithm='q-learning',seed=9,episodes=6,horizon=3,probability=.75,gamma=.9,alpha=.5,epsilon=.4,draft='starter',source}={}){
 await field(p,'cross-probability').selectOption(String(probability));
 await expand(p,'tabular-panel');
 await field(p,'tab-algorithm').selectOption(algorithm);
 await field(p,'tab-seed').fill(String(seed));await field(p,'tab-episodes').fill(String(episodes));await field(p,'tab-horizon').fill(String(horizon));
 await field(p,'tab-gamma').fill(String(gamma));await field(p,'tab-alpha').fill(String(alpha));await field(p,'tab-epsilon').fill(String(epsilon));
 await field(p,'tab-draft').selectOption(draft);
 if(source!==undefined)await field(p,'tab-source').fill(source);
 await button(p,'Reset tabular control').click();
 await button(p,'Prepare tabular control').click();await expect(button(p,'Tabular step')).toBeEnabled();
}
async function runTab(p){
 await button(p,'Run tabular control').click();
 await expect(field(p,'tab-status')).toContainText(/Complete/i,{timeout:35_000});
}
async function tabArchive(p){
 const a=await archive(p,'Export tabular control');
 expect(a).toMatchObject({schemaVersion:1,kind:'rl-lab-tabular-control',backend:'WebAssembly'});
 expect(a.traces.length).toBeGreaterThan(0);
 return a;
}
async function routeSettings(p,{seed=9,horizon=3,probability=.75,mode='manual'}={}){
 await exactLabel(p,'Seed').fill(String(seed));await exactLabel(p,'Decisions').fill(String(horizon));
 await field(p,'cross-probability').selectOption(String(probability));
 await p.getByRole('combobox',{name:'Mode',exact:true}).selectOption(mode);
 await button(p,'Reset').click();await button(p,'Prepare experiment').click();
 // A fresh prepared model restores a permissible manual selection but does
 // not execute any step; preserve the original enabled-control assertion.
 await expect(button(p,'Step')).toBeEnabled();
 if(mode==='manual')await expect(p.getByRole('combobox',{name:'Action',exact:true})).toHaveValue('0');
 await expect(p.locator('#timeline tbody tr')).toHaveCount(0);
}
async function exportRun(p){
 const heading=p.getByText('Tools — save, import or restore',{exact:true});
 if(!await heading.evaluate(e=>e.parentElement.open))await heading.click();
 return archive(p,'Export run');
}

test('stochastic detour route exposes a real sampled transition, unavailable move and terminal/cutoff distinction',async({page})=>{
 await openNativeDetour(page);
 await routeSettings(page,{seed:1,probability:0});
 const action=page.getByRole('combobox',{name:'Action',exact:true});
 await action.selectOption('0');await button(page,'Step').click();
 await expect(field(page,'run-status')).toContainText(/Ready/);
 await action.selectOption('0');await button(page,'Step').click();await expect(field(page,'run-status')).toContainText(/Ready/);
 await expect(action.locator('option[value="1"]')).toBeDisabled();
 await action.selectOption('0');await button(page,'Step').click();await expect(field(page,'run-status')).toContainText(/Complete/);
 const full=await exportRun(page);
 expect(full.transitions.map(t=>[t.action,t.reward,t.terminated,t.truncated])).toEqual([[0,-1,false,false],[0,-3,false,false],[0,4,true,false]]);
 await routeSettings(page,{seed:1,probability:0,horizon:2});
 await action.selectOption('0');await button(page,'Step').click();await expect(field(page,'run-status')).toContainText(/Ready/);
 await action.selectOption('0');await button(page,'Step').click();await expect(field(page,'run-status')).toContainText(/Complete/);
 expect((await exportRun(page)).transitions.map(t=>[t.reward,t.terminated,t.truncated])).toEqual([[-1,false,false],[-3,false,true]]);
 await routeSettings(page,{seed:1,probability:1,horizon:2});await action.selectOption('0');await button(page,'Step').click();
 await expect(field(page,'run-status')).toContainText(/Ready/);
 await action.selectOption('0');await button(page,'Step').click();
 await expect(field(page,'run-status')).toContainText(/Complete/);
 expect((await exportRun(page)).transitions.at(-1)).toMatchObject({reward:4,terminated:true,truncated:false});
});


function assertTab(a,reference,{algorithm='q-learning',rewardOnly=false}={}){
 expect(a.config.algorithm).toBe(algorithm);
 expect(a.traces).toHaveLength(reference.traces.length);
 for(const [i,r] of reference.traces.entries()){
  const t=a.traces[i],u=t.update;
  expect(t.transition).toMatchObject({episode:r.episode,episodeSeed:r.episodeSeed,step:r.step,state:r.state,action:r.action,
   reward:r.reward,nextState:r.nextState,terminated:r.terminated,truncated:r.truncated,nextAction:r.nextAction});
  // A cached next choice is the actual next behavior choice, except at an
  // external cutoff where it is only a continuation proposal.
  if(!r.terminated&&!r.truncated)expect(a.traces[i+1].transition.action).toBe(t.transition.nextAction);
  expect(t.transition.nextActionStatus).toBe(r.terminated?'none':r.truncated?'cutoff-proposal':'scheduled');
  expect(t.transition.reason).toBe(r.explore?'epsilon-explore':'epsilon-exploit');
  numeric(u.nextQValues,r.terminated?[null,null]:r.before[r.nextState]);
  numeric(u.qBefore,r.oldValue);numeric(u.nextMax,r.nextMax);numeric(u.nextPolicy,r.nextPolicy);
  numeric(u.target,r.target);numeric(u.tdError,r.error);numeric(u.newValue,r.newValue);
  numeric(t.snapshot.qValues,r.after);
  expect(u.countAfter).toBe(r.countAfter);
 }
 numeric(a.traces.at(-1).snapshot.qValues,reference.q);
 expect(a.traces.at(-1).snapshot.qCounts).toEqual(reference.counts);
 expect(a.traces.at(-1).snapshot.policy).toEqual(reference.policy);
 const curve=a.traces.filter(t=>t.episodeResult!==null).map(t=>t.episodeResult);
 expect(curve).toHaveLength(reference.rows.length);
 let decisions=0;
 for(const [i,r] of reference.rows.entries()){
  decisions+=r.steps;
  expect(curve[i]).toMatchObject({episode:i+1,seed:r.seed,decisions,steps:r.steps,totalReward:r.totalReward,terminated:r.terminated,truncated:r.truncated});
  numeric(curve[i].discountedReturn,r.discountedReturn);
 }
}
const FULL_Q='q + alpha * (reward + gamma * nextMax - q)';
const FULL_SARSA='q + alpha * (reward + gamma * nextPolicy - q)';
const REWARD_ONLY='q + alpha * (reward - q)';

test('actual SARSA caches the next behavior action; Q-learning bootstraps legal maximum and masks invalid values',async({page},testInfo)=>{
 await openNativeDetour(page);
 const cfg={seed:0,episodes:16,horizon:3,probability:.75,gamma:.9,alpha:.5,epsilon:.4};
 await prepareTab(page,{...cfg,algorithm:'sarsa',draft:'reference'});
 await button(page,'Tabular step').click();await expect(field(page,'tab-decisions')).toHaveText('1');await expect(button(page,'Tabular step')).toBeEnabled();
 await runTab(page);
 const sarsa=await tabArchive(page);
 const oracle={base:cfg.seed,episodes:cfg.episodes,horizon:cfg.horizon,p:cfg.probability,gamma:cfg.gamma,alpha:cfg.alpha,epsilon:cfg.epsilon};
 assertTab(sarsa,tabularReference({...oracle,algorithm:'sarsa'}),{algorithm:'sarsa'});
 await prepareTab(page,{...cfg,algorithm:'q-learning',draft:'reference'});await runTab(page);
 const q=await tabArchive(page),qOracle=tabularReference(oracle);
 assertTab(q,qOracle);
 expect(q.traces.some(t=>t.update.nextMax!==t.update.nextPolicy)).toBe(true);
 expect(sarsa.traces.some(t=>t.update.nextMax!==t.update.nextPolicy)).toBe(true);
 await testInfo.attach('tabular-traces.json',{body:JSON.stringify({sarsa,q},null,2),contentType:'application/json'});
});

test('actual editable WASM update changes the trained cell and preserves separate starter, exercise and reference drafts',async({page},testInfo)=>{
 await openNativeDetour(page);
 const cfg={seed:9,episodes:16,horizon:3,probability:.75,gamma:.9,alpha:.5,epsilon:.4,draft:'exercise'};
 await prepareTab(page,{...cfg,source:FULL_Q});await runTab(page);
 const good=await tabArchive(page),oracleCfg={base:cfg.seed,episodes:cfg.episodes,horizon:cfg.horizon,p:cfg.probability,gamma:cfg.gamma,alpha:cfg.alpha,epsilon:cfg.epsilon};
 assertTab(good,tabularReference(oracleCfg));expect(good.config.source).toBe(FULL_Q);
 await prepareTab(page,{...cfg,source:REWARD_ONLY});await runTab(page);
 const changed=await tabArchive(page);assertTab(changed,tabularReference({...oracleCfg,rewardOnly:true}),{rewardOnly:true});
 expect(changed.config.source).toBe(REWARD_ONLY);
 const different=changed.traces.findIndex((t,i)=>t.update.newValue!==good.traces[i]?.update.newValue);
 expect(different).toBeGreaterThan(0);
 // Up to the first divergent update the actual behavior and transition match.
 expect(changed.traces[different].transition).toEqual(good.traces[different].transition);
 await field(page,'tab-draft').selectOption('reference');await expect(field(page,'tab-source')).toHaveValue(FULL_Q);
 await field(page,'tab-draft').selectOption('starter');
 const distinctStarter='q + 0';
 await field(page,'tab-source').fill(distinctStarter);
 await field(page,'tab-algorithm').selectOption('sarsa');
 await expect(field(page,'tab-source')).toHaveValue(FULL_SARSA);
 await field(page,'tab-draft').selectOption('exercise');
 await field(page,'tab-source').fill(FULL_SARSA);
 await field(page,'tab-algorithm').selectOption('q-learning');
 await expect(field(page,'tab-source')).toHaveValue(REWARD_ONLY);
 await field(page,'tab-draft').selectOption('starter');await expect(field(page,'tab-source')).toHaveValue(distinctStarter);
 await field(page,'tab-draft').selectOption('exercise');await expect(field(page,'tab-source')).toHaveValue(REWARD_ONLY);
 await page.reload();await selectNativeDetour(page);await expand(page,'tabular-panel');
 await field(page,'tab-draft').selectOption('exercise');await expect(field(page,'tab-source')).toHaveValue(REWARD_ONLY);
 await expect(button(page,'Export tabular control')).toBeDisabled();
 await field(page,'tab-draft').selectOption('starter');await expect(field(page,'tab-source')).toHaveValue(distinctStarter);
 await field(page,'tab-algorithm').selectOption('sarsa');
 await field(page,'tab-draft').selectOption('exercise');await expect(field(page,'tab-source')).toHaveValue(FULL_SARSA);
 await field(page,'tab-algorithm').selectOption('q-learning');
 await field(page,'tab-draft').selectOption('starter');await button(page,'Restore selected expression').click();
 await expect(field(page,'tab-source')).toHaveValue(FULL_Q);
 await field(page,'tab-draft').selectOption('exercise');await expect(field(page,'tab-source')).toHaveValue(REWARD_ONLY);
 await testInfo.attach('edited-update.json',{body:JSON.stringify({good:good.traces[different],changed:changed.traces[different]},null,2),contentType:'application/json'});
});

test('terminal reward remains in TD target and artificial cutoff retains continuation proposal with legal mask',async({page})=>{
 await openNativeDetour(page);
 const cfg={seed:9,episodes:24,probability:.75,gamma:.9,alpha:.5,epsilon:.4,draft:'reference'};
 for(const algorithm of ['sarsa','q-learning']){
  await prepareTab(page,{...cfg,algorithm,horizon:3});await runTab(page);
  const full=await tabArchive(page);
  assertTab(full,tabularReference({base:cfg.seed,episodes:cfg.episodes,horizon:3,algorithm}),{algorithm});
  const ends=full.traces.filter(t=>t.transition.terminated);
  expect(ends.length).toBe(cfg.episodes);
  for(const t of ends){expect(t.transition.nextAction).toBeNull();numeric(t.update.nextMax,0);numeric(t.update.nextPolicy,0);numeric(t.update.target,t.transition.reward);}
  await prepareTab(page,{...cfg,algorithm,horizon:2});await runTab(page);
  const cut=await tabArchive(page);
  assertTab(cut,tabularReference({base:cfg.seed,episodes:cfg.episodes,horizon:2,algorithm}),{algorithm});
  const cutRows=cut.traces.filter(t=>t.transition.truncated);
  expect(cutRows.length).toBeGreaterThan(0);
  for(const t of cutRows){expect(t.transition.terminated).toBe(false);expect(legal(t.transition.nextState)).toContain(t.transition.nextAction);}
 }
 await prepareTab(page,{...cfg,algorithm:'q-learning',horizon:3,alpha:0,episodes:3});await runTab(page);
 const zero=await tabArchive(page);numeric(zero.traces.at(-1).snapshot.qValues,blank());
 await prepareTab(page,{...cfg,algorithm:'q-learning',horizon:3,alpha:1,episodes:3});await runTab(page);
 const one=await tabArchive(page);for(const t of one.traces)numeric(t.update.newValue,t.update.target);
});

async function evalTab(p,{policy='learned',seed=73,episodes=4,horizon=3,probability=.75}={}){
 await expand(p,'tab-eval-panel');await field(p,'tab-eval-policy').selectOption(policy);
 await field(p,'tab-eval-seed').fill(String(seed));await field(p,'tab-eval-episodes').fill(String(episodes));
 await field(p,'tab-eval-horizon').fill(String(horizon));await field(p,'tab-eval-probability').selectOption(String(probability));
 await button(p,'Run tabular evaluation').click();
 await expect(field(p,'tab-eval-status')).toContainText(/complete/i,{timeout:35_000});
 const a=await archive(p,'Export tabular evaluation');
 expect(a).toMatchObject({kind:'rl-lab-tabular-evaluation',backend:'WebAssembly',schemaVersion:1,engineVersion:'detour-route-v1'});
 return a;
}
function checkEval(a,expected){
 expect(a.rows).toHaveLength(expected.length);
 for(const [i,r] of expected.entries()){
  expect(a.rows[i]).toMatchObject({seed:r.seed,totalReward:r.totalReward,steps:r.steps,terminated:r.terminated,truncated:r.truncated});
  numeric(a.rows[i].discountedReturn,r.discountedReturn);
 }
 numeric(a.summary.mean,expected.reduce((sum,r)=>sum+r.discountedReturn,0)/expected.length);
 numeric(a.summary.min,Math.min(...expected.map(r=>r.discountedReturn)));
 numeric(a.summary.max,Math.max(...expected.map(r=>r.discountedReturn)));
}
test('frozen SARSA/Q policies and two simple baselines share holdout seeds and keep training out of evaluation',async({page},testInfo)=>{
 await openNativeDetour(page);
 const cfg={seed:9,episodes:40,horizon:3,probability:.75,gamma:.9,alpha:.5,epsilon:.4,draft:'reference'};
 const summaries={};
 for(const algorithm of ['sarsa','q-learning']){
  await prepareTab(page,{...cfg,algorithm});
  // Evaluation must fit from declared settings, independently of visible
  // interactive training; no training run or manual action is required.
  await button(page,'Reset tabular control').click();
  const result=await evalTab(page);
  const ref=tabularReference({base:cfg.seed,episodes:cfg.episodes,algorithm});
  numeric(result.training.qValues,ref.q);expect(result.training.qCounts).toEqual(ref.counts);
  expect(result.policy).toEqual(ref.policy);checkEval(result,evaluateRoute(ref.policy));
  expect(result.evalSeeds.every(s=>!result.trainSeeds.includes(s)&&s!==cfg.seed)).toBe(true);
  summaries[algorithm]=result;
 }
 expect(summaries.sarsa.evalSeeds).toEqual(summaries['q-learning'].evalSeeds);
 const forward=await evalTab(page,{policy:'forward'}),detour=await evalTab(page,{policy:'detour'});
 expect(forward.training).toBeNull();expect(detour.training).toBeNull();
 expect(forward.evalSeeds).toEqual(summaries.sarsa.evalSeeds);expect(detour.evalSeeds).toEqual(forward.evalSeeds);
 checkEval(forward,evaluateRoute([0,0,0,null]));checkEval(detour,evaluateRoute([1,0,0,null]));
 const shifted=await evalTab(page,{policy:'learned',probability:.25});
 expect(shifted.training).toEqual(summaries['q-learning'].training);expect(shifted.policy).toEqual(summaries['q-learning'].policy);
 checkEval(shifted,evaluateRoute(shifted.policy,{p:.25}));
 expect(shifted.evalSeeds).toEqual(forward.evalSeeds);
 await expand(page,'tab-eval-history-panel');
 await expect(field(page,'tab-eval-history').locator('tbody tr')).toHaveCount(5);
 await field(page,'tab-eval-history-select').selectOption('1');
 expect(await archive(page,'Export tabular evaluation')).toEqual(summaries.sarsa);
 await field(page,'tab-eval-history-select').selectOption('latest');
 expect(await archive(page,'Export tabular evaluation')).toEqual(shifted);
 await testInfo.attach('tabular-holdouts.json',{body:JSON.stringify({summaries,forward,detour,shifted},null,2),contentType:'application/json'});
});

test('bounded editable expression rejects invalid source and runtime errors atomically; correction can rerun',async({page})=>{
 await openNativeDetour(page);
 await prepareTab(page,{seed:9,episodes:1,horizon:3,probability:0,epsilon:0,draft:'exercise',source:'1 / (reward + 3)'});
 await button(page,'Tabular step').click();
 await expect(field(page,'tab-decisions')).toHaveText('1');
 await expect(button(page,'Export tabular control')).toBeEnabled();
 const partial=await tabArchive(page);expect(partial.traces).toHaveLength(1);
 await button(page,'Tabular step').click();
 await expect(field(page,'tab-status')).toContainText(/Error:/i);
 const error=await tabArchive(page);
 expect(error.traces).toEqual(partial.traces);
 await field(page,'tab-source').fill('unknownVariable + q');
 await button(page,'Reset tabular control').click();await button(page,'Prepare tabular control').click();
 await expect(field(page,'tab-status')).toContainText(/Error:/i);
 await expect(button(page,'Export tabular control')).toBeDisabled();
 await prepareTab(page,{seed:9,episodes:1,horizon:3,probability:0,epsilon:0,draft:'exercise',source:FULL_Q});
 await runTab(page);const recovered=await tabArchive(page);
 assertTab(recovered,tabularReference({base:9,episodes:1,horizon:3,p:0,epsilon:0}));
});

test('WASM arithmetic fixture verifies hand targets, alpha boundaries and a wrong cutoff expression',async({page})=>{
 await openNativeDetour(page);
 await expand(page,'tabular-panel');await field(page,'tab-algorithm').selectOption('q-learning');await expand(page,'tab-fixture-panel');
 const values={q:.5,reward:-1,alpha:.5,gamma:.9,nextMax:3,nextPolicy:1,terminated:0,truncated:0};
 async function fixture(source,inputs,expected){
  await field(page,'tab-draft').selectOption('exercise');await field(page,'tab-source').fill(source);
  const mapping={q:'fixture-q',reward:'fixture-reward',alpha:'fixture-alpha',gamma:'fixture-gamma',
    nextMax:'fixture-next-max',nextPolicy:'fixture-next-policy',terminated:'fixture-terminated',truncated:'fixture-truncated'};
  for(const [key,id] of Object.entries(mapping)){
   const input=field(page,id),value=inputs[key],type=await input.evaluate(e=>e.tagName==='SELECT'?'select':e.type);
   if(type==='select')await input.selectOption(String(value));
   else if(type==='checkbox')await input.setChecked(Boolean(value));
   else await input.fill(String(value));
  }
  await button(page,'Run fixture').click();
  await expect(field(page,'tab-fixture-status')).toContainText(/complete|calculated/i);
  await expect(button(page,'Export fixture')).toBeEnabled();
  const result=await archive(page,'Export fixture');
  expect(result).toMatchObject({schemaVersion:1,kind:'rl-lab-tabular-fixture',backend:'WebAssembly',config:{source,inputs},initial:{source,inputs}});
  numeric(result.initial.result,expected);return result;
 }
 await fixture(FULL_Q,values,1.1);
 await fixture(FULL_SARSA,values,.2);
 await fixture(REWARD_ONLY,values,-.25);
 const terminal={...values,q:1,reward:4,nextMax:0,nextPolicy:0,terminated:1};
 await fixture(FULL_Q,terminal,2.5);
 const cutoff={...values,truncated:1};
 await fixture(FULL_Q,cutoff,1.1);
 await fixture('q + alpha * (reward + gamma * nextMax * (1-truncated) - q)',cutoff,-.25);
 await fixture(FULL_Q,{...values,alpha:0},.5);
 await fixture(FULL_Q,{...values,alpha:1},1.7);
});

test('long bounded tabular worker pauses, resumes and cancels without accepting stale trace',async({page})=>{
 await openNativeDetour(page);
 await prepareTab(page,{seed:9,episodes:100,horizon:3,probability:0,epsilon:.4,draft:'reference'});
 await button(page,'Run tabular control').click();
 await expect(button(page,'Pause tabular control')).toBeEnabled();
 await expect.poll(async()=>Number(await field(page,'tab-decisions').textContent())).toBeGreaterThan(1);
 await button(page,'Pause tabular control').click();
 await expect(field(page,'tab-status')).toContainText(/Paused/i);
 // One request may still be in flight before the pause acknowledgement.
 await page.waitForTimeout(200);
 const stopped=await field(page,'tab-decisions').textContent();
 await page.waitForTimeout(260);await expect(field(page,'tab-decisions')).toHaveText(stopped);
 await button(page,'Resume tabular control').click();
 await expect.poll(async()=>Number(await field(page,'tab-decisions').textContent())).toBeGreaterThan(Number(stopped));
 await button(page,'Cancel tabular control').click();await expect(field(page,'tab-status')).toContainText(/Cancel/i);
 const cancelled=await tabArchive(page),n=cancelled.traces.length;
 expect(n).toBeGreaterThan(1);expect(n).toBeLessThan(300);
 await page.waitForTimeout(250);expect((await tabArchive(page)).traces).toEqual(cancelled.traces);
 await field(page,'tab-alpha').fill('0.25');
 expect((await tabArchive(page)).config.alpha).toBe(.5);
 await button(page,'Reset tabular control').click();await expect(button(page,'Export tabular control')).toBeDisabled();
});

test('tab-only imported detour setup cannot overwrite locally saved algorithm-specific expression drafts',async({page})=>{
 await page.goto('playground/');await expect(button(page,'Reset')).toBeEnabled();
 await field(page,'environment').selectOption('detour-route-v1');
 await routeSettings(page,{seed:9,probability:1,mode:'fixed'});await button(page,'Run').click();
 await expect(field(page,'run-status')).toContainText(/Complete/);const recorded=await exportRun(page);
 await exactLabel(page,'Seed').fill('31');
 await expand(page,'tabular-panel');await field(page,'tab-algorithm').selectOption('q-learning');
 await field(page,'tab-draft').selectOption('starter');await field(page,'tab-source').fill('q + 0');
 await field(page,'tab-draft').selectOption('exercise');await field(page,'tab-source').fill(FULL_Q);
 const store=()=>page.evaluate(()=>Object.fromEntries(Object.entries(localStorage).filter(([k])=>k.includes(':draft:')||k.includes(':sequential:')||k.includes(':tabular-sources:'))));
 const original=await store();
 expect(Object.keys(original).some(k=>k.includes(':tabular-sources:'))).toBe(true);
 async function apply(){
  const tools=page.getByText('Tools — save, import or restore',{exact:true});
  if(!await tools.evaluate(e=>e.parentElement.open))await tools.click();
  await exactLabel(page,'Import run').setInputFiles({name:'detour-run.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(recorded))});
  await expect(button(page,'Use imported configuration')).toBeEnabled();
  await button(page,'Use imported configuration').click();
  await expect(exactLabel(page,'Seed')).toHaveValue('9');
  await expect(page.locator('#timeline tbody tr')).toHaveCount(0);
  await expand(page,'tabular-panel');
  await expect(field(page,'tab-draft-status')).toContainText(/this tab only/i);
  await field(page,'tab-draft').selectOption('exercise');await field(page,'tab-source').fill(REWARD_ONLY);
  await field(page,'tab-draft').selectOption('starter');await field(page,'tab-source').fill('q + 1');
  await field(page,'tab-algorithm').selectOption('sarsa');await field(page,'tab-draft').selectOption('exercise');
  await field(page,'tab-source').fill('q + 2');
  expect(await store()).toEqual(original);
 }
 async function assertSaved(){
  await expect(exactLabel(page,'Seed')).toHaveValue('31');
  await expand(page,'tabular-panel');
  await field(page,'tab-algorithm').selectOption('q-learning');
  await field(page,'tab-draft').selectOption('starter');await expect(field(page,'tab-source')).toHaveValue('q + 0');
  await field(page,'tab-draft').selectOption('exercise');await expect(field(page,'tab-source')).toHaveValue(FULL_Q);
  await expect(button(page,'Export tabular control')).toBeDisabled();
  await expect(page.locator('#timeline tbody tr')).toHaveCount(0);
  expect(await store()).toEqual(original);
 }
 await apply();await button(page,'Return to saved draft').click();await assertSaved();
 await apply();await page.reload();await expect(button(page,'Reset')).toBeEnabled();await field(page,'environment').selectOption('detour-route-v1');await assertSaved();
});
