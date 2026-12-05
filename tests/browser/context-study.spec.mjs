import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// Independent BigInt oracle for documented synthetic context, reward and
// decision streams. No production engine import and no actual learner data.
const MASK=0xffffffffn,GOLD=0x9e3779b9n,D=2**32;
function fmix(x){x=((x^(x>>16n))*0x85ebca6bn)&MASK;x=((x^(x>>13n))*0xc2b2ae35n)&MASK;return (x^(x>>16n))&MASK;}
function stream(seed,salt){let state=fmix(BigInt(seed)^salt);return()=>{state=(state+GOLD)&MASK;return Number(fmix(state))/D;};}
function mixedSeed(base,index){return Number(fmix((BigInt(base)+BigInt(index)*GOLD)&MASK));}
function moments(count,sum){
  const mean=count?sum/count:null;
  return{mean,sd:count>=2?Math.sqrt(count/(count-1)*mean*(1-mean)):null};
}
const pairs=[0,1],matrix=()=>[[0,0],[0,0]];
function contextFixture({seed=16,horizon=8,mode='manual',epsilon=.2,choices=[],frozen=null}={}){
  const env=stream(seed,0xa341316cn),policy=stream(seed,0xc8013ea4n),contextDraw=stream(seed,0x7e95761en);
  const contextCounts=matrix(),contextSums=matrix();
  let current=Number(contextDraw()>=.5),total=0,regret=0;
  function snapshot(){
    const counts=pairs.map(a=>contextCounts[0][a]+contextCounts[1][a]);
    const sums=pairs.map(a=>contextSums[0][a]+contextSums[1][a]);
    return {context:current,counts,means:pairs.map(a=>moments(counts[a],sums[a]).mean),
      sampleSD:pairs.map(a=>moments(counts[a],sums[a]).sd),
      contextCounts:contextCounts.map(row=>[...row]),
      contextMeans:pairs.map(c=>pairs.map(a=>moments(contextCounts[c][a],contextSums[c][a]).mean)),
      contextSD:pairs.map(c=>pairs.map(a=>moments(contextCounts[c][a],contextSums[c][a]).sd)),
      contextSums:contextSums.map(row=>[...row])};
  }
  const rows=[];
  for(let t=0;t<horizon;t++){
    const before=snapshot(),branch=policy(),uniform=Number(policy()>=.5);
    let action,reason,scope='none',estimates=[null,null],scores=[null,null];
    if(frozen){action=frozen[current];reason='frozen';}
    else if(mode==='manual'){action=typeof choices==='function'?choices(current):choices[t];reason='manual';}
    else if(mode==='fixed'){action=0;reason='fixed';}
    else if(mode==='uniform'){action=uniform;reason='uniform';}
    else {
      const contextual=mode==='contextual-epsilon';
      scope=contextual?'context':'pooled';
      estimates=contextual?before.contextMeans[current]:before.means;
      const counts=contextual?before.contextCounts[current]:before.counts;
      if(counts.includes(0)){action=counts.indexOf(0);reason='cold-start';}
      else{
        scores=estimates;
        const greedy=scores[0]>=scores[1]?0:1,explore=branch<epsilon;
        action=explore?uniform:greedy;reason=explore?'epsilon-explore':'epsilon-exploit';
      }
    }
    const probability=current===0?[.25,.75]:[.75,.25];
    const reward=Number(env()<probability[action]),increment=.75-probability[action];
    ++contextCounts[current][action];contextSums[current][action]+=reward;
    total+=reward;regret+=increment;
    const context=current;
    current=t+1===horizon?null:Number(contextDraw()>=.5);
    rows.push({step:t+1,context,action,reward,total,before,after:snapshot(),reason,scope,estimates,scores,
      probability,increment,regret,terminated:false,truncated:t+1===horizon});
  }
  return rows;
}
function policyMapping(mode,rows){
  const last=rows.at(-1).after;
  const choose=means=>(means[1]??0)>(means[0]??0)?1:0;
  return mode==='contextual-epsilon'?last.contextMeans.map(choose):[choose(last.means),choose(last.means)];
}
function rawRow(seed,horizon,rows){
  const last=rows.at(-1);
  return {seed,steps:horizon,totalReward:last.total,regret:last.regret,terminated:false,truncated:true,
    counts:last.after.counts,contextCounts:last.after.contextCounts,contextRewardSums:last.after.contextSums};
}
function stats(values){return {mean:values.reduce((a,b)=>a+b,0)/values.length,min:Math.min(...values),max:Math.max(...values)};}
const btn=(p,n)=>p.getByRole('button',{name:n,exact:true});
const modeInput=p=>p.getByRole('combobox',{name:'Mode',exact:true});
const actionInput=p=>p.getByRole('combobox',{name:'Action',exact:true});
const status=p=>p.locator('#run-status');
const timeline=p=>p.locator('#timeline tbody tr');
const contextNames=['New topic','Practised topic'];
const actionNames=['Recall from cue','Explain example'];
async function lesson(p,id){await p.goto('inspectors/'+id+'/');await expect(btn(p,'Prepare experiment')).toBeEnabled();}
async function setup(p,{mode,seed,horizon,epsilon}){
 if(seed!==undefined)await p.getByLabel('Seed',{exact:true}).fill(String(seed));
 if(horizon!==undefined)await p.getByLabel('Decisions',{exact:true}).fill(String(horizon));
 if(mode!==undefined)await modeInput(p).selectOption(mode);
 if(epsilon!==undefined)await p.getByLabel('Epsilon',{exact:true}).fill(String(epsilon));
 await btn(p,'Reset').click();await expect(timeline(p)).toHaveCount(0);
 await btn(p,'Prepare experiment').click();await expect(btn(p,'Step')).toBeEnabled();
}
async function run(p,horizon){await btn(p,'Run').click();await expect(status(p)).toContainText(/Complete/);await expect(timeline(p)).toHaveCount(horizon);}
async function openDisclosure(p,regex){
 const summary=p.locator('details > summary').filter({hasText:regex});await expect(summary).toBeVisible();
 if(!await summary.evaluate(el=>el.parentElement.open))await summary.click();
}
async function download(p,label){
 const pending=p.waitForEvent('download');await btn(p,label).click();return JSON.parse(await readFile(await(await pending).path(),'utf8'));
}
async function exportRun(p){await openDisclosure(p,/^Tools — save, import or restore$/);return download(p,'Export run');}
function numbers(actual,expected){
 expect(actual).toHaveLength(expected.length);
 for(const [i,v] of expected.entries()){
  if(Array.isArray(v))numbers(actual[i],v);
  else if(v===null)expect(actual[i]).toBeNull();
  else expect(actual[i]).toBeCloseTo(v,9);
 }
}
async function assertTrace(p,fixture){
 const archive=await exportRun(p);expect(archive).toMatchObject({schemaVersion:1,kind:'rl-lab-run',backend:'WebAssembly',engineVersion:'context-study-v1',config:{environment:'context-study-v1'}});
 expect(archive.transitions).toHaveLength(fixture.length);
 for(const [i,f] of fixture.entries()){
  const cells=timeline(p).nth(i).locator('th,td');
  for(const [j,v] of [f.step,actionNames[f.action],f.reward,f.total].entries())await expect(cells.nth(j)).toHaveText(String(v));
  const row=archive.transitions[i];
  expect(row).toMatchObject({step:f.step,action:f.action,reward:f.reward,terminated:false,truncated:f.truncated,
    observation:{context:f.context,steps:i,counts:f.before.counts,contextCounts:f.before.contextCounts,actionMask:[true,true]},
    nextObservation:{context:f.after.context,steps:i+1,totalReward:f.total,counts:f.after.counts,contextCounts:f.after.contextCounts,actionMask:f.truncated?[false,false]:[true,true]},
    info:{decisionReason:f.reason,selectionScope:f.scope,oracle:{probabilities:f.probability,regretIncrement:f.increment,cumulativeRegret:f.regret,context:f.context}}});
  for(const [actual,expected] of [[row.observation,f.before],[row.nextObservation,f.after]]){
   for(const key of ['means','sampleSD','contextMeans','contextSD'])numbers(actual[key],expected[key]);
   for(const key of ['oracle','probabilities','futureContext','futureReward','unchosenReward'])expect(actual).not.toHaveProperty(key);
  }
  numbers(row.info.selectionEstimates,f.estimates);numbers(row.info.selectionScores,f.scores);
  numbers(row.info.ucbBonuses,[null,null]);
  if(i)expect(row.observation).toEqual(archive.transitions[i-1].nextObservation);
 }
 return archive;
}
async function manual(p,choices,fixture){
 for(const [i,choice] of choices.entries()){
  await expect(p.locator('#current-context')).toContainText(new RegExp(contextNames[fixture[i].context].split(' ')[0],'i'));
  await actionInput(p).selectOption(String(choice));
  await btn(p,'Step').click();await expect(status(p)).toContainText(fixture[i].truncated?/Complete/:/Ready/);
 }
 return assertTrace(p,fixture);
}

async function matrixEvidence(page,expected){
 const rows=page.locator('#context-matrix tbody tr');await expect(rows).toHaveCount(4);
 for(const c of pairs)for(const a of pairs){
  const cells=rows.nth(2*c+a).locator('th,td');
  await expect(cells.nth(0)).toContainText(new RegExp(contextNames[c].split(' ')[0],'i'));
  await expect(cells.nth(1)).toHaveText(actionNames[a]);
  await expect(cells.nth(2)).toHaveText(String(expected.contextCounts[c][a]));
  const mean=expected.contextMeans[c][a];
  if(mean===null)await expect(cells.nth(3)).toHaveText(/Unknown/i);
  else expect(Number(await cells.nth(3).textContent())).toBeCloseTo(mean,3);
 }
}
async function onlineCompare(page,{mode,horizon,base=1,n=4,epsilon=.2}){
 await openDisclosure(page,/^Compare seeds$/);
 await page.getByLabel('Base seed',{exact:true}).fill(String(base));
 await page.getByLabel('Trials',{exact:true}).fill(String(n));
 await page.getByRole('combobox',{name:'Comparison policy',exact:true}).selectOption(mode);
 if(mode.includes('epsilon'))await page.getByLabel('Comparison epsilon',{exact:true}).fill(String(epsilon));
 await btn(page,'Run comparison').click();await expect(page.locator('#comparison-status')).toContainText(/Comparison complete/);
 const expected=Array.from({length:n},(_,i)=>{const seed=mixedSeed(base,i);return rawRow(seed,horizon,contextFixture({seed,horizon,mode,epsilon}));});
 await expect(page.locator('#comparison-results tbody tr')).toHaveCount(n);
 const archive=await download(page,'Export comparison');
 expect(archive).toMatchObject({kind:'rl-lab-comparison',backend:'WebAssembly',engineVersion:'context-study-v1',config:{environment:'context-study-v1',mode,horizon,seed:base,trials:n},stopReason:'complete',
  rows:expected,summary:{n,...stats(expected.map(r=>r.totalReward)),regret:stats(expected.map(r=>r.regret))}});
 for(const [i,row] of expected.entries()){
  const cells=page.locator('#comparison-results tbody tr').nth(i).locator('th,td');
  await expect(cells.nth(0)).toHaveText(String(row.seed));await expect(cells.nth(1)).toHaveText(String(row.totalReward));
 }
 return archive;
}

test('prepare exposes the actual current context before any action; same-seed change updates only the chosen cell',async({page},testInfo)=>{
 await lesson(page,'choose-with-context');
 await expect(timeline(page)).toHaveCount(0);
 await expect(btn(page,'Step')).toBeDisabled();
 await setup(page,{mode:'manual',seed:16,horizon:8});
 await expect(timeline(page)).toHaveCount(0);
 await expect(page.locator('#current-context')).toContainText(/Practised/i);
 const choices=[0,1,0,1,1,0,0,1],fixture=contextFixture({choices});
 expect(fixture.map(r=>r.context)).toEqual([1,0,1,1,0,0,1,1]);
 expect(fixture.map(r=>r.reward)).toEqual([1,1,1,0,1,0,1,0]);
 const first=await manual(page,choices.slice(0,2),fixture.slice(0,2));
 await matrixEvidence(page,fixture[1].after);
 await setup(page,{mode:'manual'});
 const altered=[0,0,0,1,1,0,0,1],changed=contextFixture({choices:altered});
 const second=await manual(page,altered.slice(0,2),changed.slice(0,2));
 expect(second.transitions.map(r=>r.observation.context)).toEqual(first.transitions.map(r=>r.observation.context));
 await matrixEvidence(page,changed[1].after);
 await setup(page,{mode:'manual'});const complete=await manual(page,choices,fixture);
 await matrixEvidence(page,fixture.at(-1).after);
 expect(complete.transitions.at(-1).nextObservation.contextCounts).toEqual([[1,2],[3,2]]);
 expect(complete.transitions.at(-1).info.oracle.cumulativeRegret).toBe(1.5);
 await testInfo.attach('context-manual.json',{body:JSON.stringify(complete,null,2),contentType:'application/json'});
});

test('contextual and pooled cold-start scopes differ; matched online comparisons preserve budget and seed set',async({page},testInfo)=>{
 await lesson(page,'separate-context-estimates');
 const modes=['pooled-epsilon','contextual-epsilon'];
 for(const mode of modes){
  await setup(page,{mode,seed:16,horizon:40,epsilon:.2});
  for(let i=0;i<2;i++){await btn(page,'Step').click();await expect(status(page)).toContainText(/Ready/);}
  const expected=contextFixture({mode,horizon:40}).slice(0,2);
  const archive=await assertTrace(page,expected);await matrixEvidence(page,expected.at(-1).after);
  expect(archive.transitions[1].action).toBe(mode==='pooled-epsilon'?1:0);
  expect(archive.transitions[1].info.selectionScope).toBe(mode==='pooled-epsilon'?'pooled':'context');
 }
 const four=[];
 for(const mode of ['fixed','uniform',...modes])four.push(await onlineCompare(page,{mode,horizon:40}));
 for(const record of four)expect(record.rows.map(r=>r.seed)).toEqual(four[0].rows.map(r=>r.seed));
 await page.getByLabel('Decisions',{exact:true}).fill('8');
 const short=[];
 for(const mode of modes)short.push(await onlineCompare(page,{mode,horizon:8}));
 await openDisclosure(page,/^Completed comparisons$/);
 await expect(page.locator('#history-results tbody tr')).toHaveCount(6);
 await expect(page.locator('#history-results tbody tr').last()).toContainText(/Different conditions/);
 await page.locator('#history-select').selectOption('3');
 expect((await download(page,'Export comparison')).rows).toEqual(four[2].rows);
 await testInfo.attach('context-online.json',{body:JSON.stringify({four,short},null,2),contentType:'application/json'});
});

test('selective feedback leaves counterfactual cells unknown; random selection shares context sequence',async({page})=>{
 await lesson(page,'feedback-is-not-counterfactual');
 await setup(page,{mode:'manual',seed:16,horizon:8});
 const fixture=contextFixture({choices:c=>1-c});
 const archive=await manual(page,fixture.map(r=>r.action),fixture);
 await matrixEvidence(page,fixture.at(-1).after);
 expect(archive.transitions.at(-1).nextObservation.contextMeans[0][0]).toBeNull();
 expect(archive.transitions.at(-1).nextObservation.contextMeans[1][1]).toBeNull();
 await setup(page,{mode:'uniform'});await run(page,8);
 const random=contextFixture({mode:'uniform'});const observed=await assertTrace(page,random);
 expect(observed.transitions.map(r=>r.observation.context)).toEqual(archive.transitions.map(r=>r.observation.context));
 await matrixEvidence(page,random.at(-1).after);
 await setup(page,{mode:'uniform',horizon:16});await run(page,16);
 const longer=contextFixture({mode:'uniform',horizon:16});
 await assertTrace(page,longer);await matrixEvidence(page,longer.at(-1).after);
});

async function evaluatePolicy(page,{mode,trainSeed=16,trainHorizon=40,epsilon=.2,evalSeed=71,evalHorizon=40,trials=4}){
 await openDisclosure(page,/^Frozen-policy evaluation$/);
 await page.getByRole('combobox',{name:'Policy to evaluate',exact:true}).selectOption(mode);
 for(const [label,value] of [['Training seed',trainSeed],['Training decisions',trainHorizon],['Training epsilon',epsilon],['Holdout base seed',evalSeed],['Holdout decisions',evalHorizon],['Holdout trials',trials]]){
  const input=page.getByLabel(label,{exact:true});
  if(await input.isEnabled())await input.fill(String(value));
  else await expect(input).toHaveValue(String(value)); // baseline shares declared settings even if no fitting
 }
 await btn(page,'Run evaluation').click();await expect(page.locator('#eval-status')).toContainText(/^Evaluation complete —/i);
 let training=null,frozen=null;
 if(mode.includes('epsilon')){
  const trained=contextFixture({mode,seed:trainSeed,horizon:trainHorizon,epsilon});
  const end=trained.at(-1);frozen=policyMapping(mode,trained);
  training={seed:trainSeed,steps:trainHorizon,totalReward:end.total,regret:end.regret,
   contextCounts:end.after.contextCounts,contextRewardSums:end.after.contextSums,policyActions:frozen};
 }
 const expected=Array.from({length:trials},(_,i)=>{
  const seed=mixedSeed(evalSeed,i);
  return rawRow(seed,evalHorizon,contextFixture({mode,seed,horizon:evalHorizon,epsilon,frozen}));
 });
 await expect(page.locator('#eval-results tbody tr')).toHaveCount(trials);
 const archive=await download(page,'Export evaluation');
 expect(archive).toMatchObject({schemaVersion:1,kind:'rl-lab-frozen-evaluation',backend:'WebAssembly',engineVersion:'context-study-v1',stopReason:'complete',
   config:{mode,trainSeed,trainHorizon,epsilon,evalSeed,evalHorizon,trials},training,rows:expected,
   policyActions:mode==='uniform'?null:mode==='fixed'?[0,0]:frozen,
   holdoutSeeds:expected.map(row=>row.seed),
   summary:{n:trials,...stats(expected.map(r=>r.totalReward)),regret:stats(expected.map(r=>r.regret))}});
 expect(archive.rows.every(r=>r.seed!==trainSeed&&r.steps===evalHorizon)).toBe(true);
 await expect(page.locator('#eval-results tbody tr')).toHaveCount(trials);
 for(const [i,row] of expected.entries()){
  const cells=page.locator('#eval-results tbody tr').nth(i).locator('th,td');
  for(const [j,v] of [row.seed,row.totalReward,row.regret,evalHorizon].entries())await expect(cells.nth(j)).toHaveText(String(v));
 }
 return archive;
}

test('Project A actual frozen training is separate from held-out evaluation; policy mappings and budgets are reproducible',async({page},testInfo)=>{
 await page.goto('projects/adaptive-study/');await expect(btn(page,'Prepare experiment')).toBeEnabled();
 await openDisclosure(page,/^Frozen-policy evaluation$/);
 await page.getByLabel('Training seed',{exact:true}).fill('16');
 await page.getByLabel('Holdout base seed',{exact:true}).fill('16');
 await btn(page,'Run evaluation').click();
 await expect(page.locator('#eval-status')).toContainText(/different|overlap/i);
 await expect(page.locator('#eval-results tbody tr')).toHaveCount(0);
 const context=await evaluatePolicy(page,{mode:'contextual-epsilon'});
 const pooled=await evaluatePolicy(page,{mode:'pooled-epsilon'});
 const fixed=await evaluatePolicy(page,{mode:'fixed'});
 const uniform=await evaluatePolicy(page,{mode:'uniform'});
 expect(context.training.policyActions).toEqual([1,0]);expect(pooled.training.policyActions).toEqual([1,1]);
 expect(context.training.contextCounts).toEqual([[4,19],[16,1]]);
 expect(context.training.contextRewardSums).toEqual([[1,16],[15,0]]);
 expect(context.rows.every(r=>r.regret===0)).toBe(true);
 expect(fixed.training).toBeNull();expect(uniform.training).toBeNull();
 for(const record of [pooled,fixed,uniform])expect(record.rows.map(r=>r.seed)).toEqual(context.rows.map(r=>r.seed));
 const more=await evaluatePolicy(page,{mode:'contextual-epsilon',trials:5});
 expect(more.training).toEqual(context.training);
 expect(more.rows.slice(0,4)).toEqual(context.rows);
 const short=await evaluatePolicy(page,{mode:'contextual-epsilon',trainHorizon:4});
 expect(short.training.steps).toBe(4);expect(short.rows.map(r=>r.seed)).toEqual(context.rows.map(r=>r.seed));
 await testInfo.attach('frozen-evaluation.json',{body:JSON.stringify({context,pooled,fixed,uniform,more,short},null,2),contentType:'application/json'});
 const layout=await page.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:document.documentElement.clientWidth}));
 expect(layout.width).toBeLessThanOrEqual(layout.viewport);
 await testInfo.attach('project-a-frozen.png',{body:await page.screenshot({fullPage:true,caret:'initial'}),contentType:'image/png'});
});


test('frozen holdout worker supports pause/resume/cancel without presenting partial aggregate',async({page})=>{
 await page.goto('projects/adaptive-study/');await expect(btn(page,'Prepare experiment')).toBeEnabled();
 await openDisclosure(page,/^Frozen-policy evaluation$/);
 await page.getByRole('combobox',{name:'Policy to evaluate',exact:true}).selectOption('contextual-epsilon');
 await page.getByLabel('Holdout base seed',{exact:true}).fill('71');
 await page.getByLabel('Holdout trials',{exact:true}).fill('100');
 await btn(page,'Run evaluation').click();
 await expect(page.locator('#eval-status')).toContainText(/Running/i);
 const rows=page.locator('#eval-results tbody tr');
 await expect.poll(()=>rows.count()).toBeGreaterThan(0);
 await btn(page,'Pause evaluation').click();await expect(page.locator('#eval-status')).toContainText(/Paused/i);
 const paused=await rows.count();
 await new Promise(resolve=>setTimeout(resolve,250));await expect(rows).toHaveCount(paused);
 await btn(page,'Resume evaluation').click();await expect.poll(()=>rows.count()).toBeGreaterThan(paused);
 await btn(page,'Cancel evaluation').click();await expect(page.locator('#eval-status')).toContainText(/cancelled/i);
 const partial=await download(page,'Export evaluation');
 expect(partial.stopReason).toBe('cancelled');expect(partial.summary).toBeNull();
 expect(partial.rows.length).toBeLessThan(100);expect(partial.training.policyActions).toEqual([1,0]);
 await expect(page.locator('#eval-mean')).toHaveText('—');
});
