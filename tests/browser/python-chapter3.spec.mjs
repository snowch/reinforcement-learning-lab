import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

// Independent tests of the actual printed records. These are deliberately
// based on the Python/NumPy model's declared seed stream, not C/WASM parity.
const field=(p,id)=>p.locator('#python-'+id);
const button=(p,name)=>p.getByRole('button',{name,exact:true});
const mean=items=>items.reduce((a,b)=>a+b,0)/items.length;
const close=(actual,expected)=>expect(Number(actual)).toBeCloseTo(expected,3);
async function open(p,slug){
 await p.goto('lessons/'+slug+'/');
 await expect(button(p,'Run code')).toBeEnabled({timeout:30_000});
 await expect(field(p,'source')).toBeEditable();await expect(field(p,'output')).toHaveText('');
 expect(await p.locator('#experiment').count()).toBe(0);
 const source=await field(p,'source').inputValue();expect(source).toContain('import numpy as np');return source;
}
async function run(p,failed=false){
 await button(p,'Run code').click();
 await expect(field(p,'status')).toContainText(failed?/Run failed/:/Run complete/,{timeout:180_000});
 const output=await field(p,'output').textContent();
 expect(output).not.toContain('Output limit reached');return output;
}
async function exercise(p){await field(p,'draft').selectOption('exercise');return field(p,'source').inputValue();}
async function edit(p,source,from,to){expect(source).toContain(from);const code=source.replace(from,to);expect(code).not.toBe(source);await field(p,'source').fill(code);return code;}
function pyValue(text){
 // Printed examples contain only numeric/list/dict values and Python None.
 // Parse those data, not arbitrary source.
 return JSON.parse(text.replace(/np\.(?:float64|int64)\((-?\d+(?:\.\d+)?)\)/g,'$1').replaceAll("'",'"').replace(/\bNone\b/g,'null'));
}
const draws16=[.5669168388793651,.4307441454901856,.09407382546152454,.3480795504359955,.6215090383806794,.02165500318271052,.8746323779455377,.8540495315269422];
function trace(text){
 const pattern=/^(\d+) (Recall|Explain|Compact|Full) (\w+) reward ([01]) before (\d+) (unknown|-?\d+(?:\.\d+)?) after (\d+) (-?\d+(?:\.\d+)?) scores (None|\[[^\n]*?\]) oracle regret (-?\d+(?:\.\d+)?) period (initial|later)(?: all before counts\/means (\[[^\n]*?\]) (\[[^\n]*?\]))?$/gm;
 return [...text.matchAll(pattern)].map(m=>({step:+m[1],name:m[2],action:['Recall','Compact'].includes(m[2])?0:1,reason:m[3],reward:+m[4],beforeCount:+m[5],before:m[6]==='unknown'?null:+m[6],afterCount:+m[7],after:+m[8],scores:pyValue(m[9]),regret:+m[10],period:m[11],allBeforeCounts:m[12]?pyValue(m[12]):null,allBeforeMeans:m[13]?pyValue(m[13]):null}));
}
function checkTrace(rows,{n=rows.length,device=false,driftAfter=null,draws=draws16,selection='manual'}={}){
 expect(rows).toHaveLength(n);
 const count=[0,0],sums=[0,0],periods=[[0,0],[0,0]];
 let total=0,regret=0;
 for(const [i,r] of rows.entries()){
  expect(r.step).toBe(i+1);const a=r.action;
  const means=count.map((v,j)=>v?sums[j]/v:0);
  if(r.allBeforeCounts){
   expect(r.allBeforeCounts).toEqual(count);
   for(const [j,n] of count.entries())n?close(r.allBeforeMeans[j],means[j]):expect(r.allBeforeMeans[j]).toBeNull();
  }
  expect(r.beforeCount).toBe(count[a]);
  if(count[a]===0)expect(r.before).toBeNull();else close(r.before,means[a]);
  if(['greedy','exploit'].includes(r.reason)){
   expect(a).toBe(means[1]>means[0]?1:0);
   for(const [j,v] of r.scores.entries())close(v,means[j]);
  }else if(r.reason==='optimistic'){
   const scores=means.map((m,j)=>count[j]?m:1.1);
   for(const [j,v] of r.scores.entries())close(v,scores[j]);
   expect(a).toBe(scores[1]>scores[0]?1:0);
  }else if(r.reason==='unseen'){
   expect(a).toBe(count.indexOf(0));expect(r.scores).toBeNull();
  }else if(r.reason==='UCB'){
   expect(count.every(v=>v>0)).toBe(true);
   const scores=means.map((m,j)=>m+Math.sqrt(2*Math.log(i)/count[j]));
   for(const [j,v] of r.scores.entries())close(v,scores[j]);
   expect(a).toBe(scores[1]>scores[0]?1:0);
  }
  const drift=driftAfter!==null&&i>=driftAfter;
  let rates=device?[.75,.25]:[.25,.75];if(drift)rates=rates.map(v=>1-v);
  expect(r.period).toBe(drift?'later':'initial');
  if(draws&&i<draws.length)expect(r.reward).toBe(Number(draws[i]<rates[a]));
  count[a]++;sums[a]+=r.reward;periods[i>=Math.floor(n/2)?1:0][a]++;
  expect(r.afterCount).toBe(count[a]);close(r.after,sums[a]/count[a]);
  expect(r.regret).toBe(Math.max(...rates)-rates[a]);total+=r.reward;regret+=r.regret;
 }
 return {counts:count,means:count.map((v,j)=>v?sums[j]/v:null),periods,total,regret,actions:rows.map(r=>r.action)};
}
function summary(text){
 const found=text.split('\n').find(line=>line.startsWith('{')||line.startsWith('Summary: {'));
 expect(found).toBeDefined();return pyValue(found.replace(/^Summary: /,''));
}
function checkSummary(actual,expected){
 for(const name of ['counts','periods','total','regret','actions'])expect(actual[name]).toEqual(expected[name]);
 for(const [i,m] of expected.means.entries())m===null?expect(actual.means[i]).toBeNull():close(actual.means[i],m);
}
function sections(text,headers){
 return Object.fromEntries(headers.map((name,i)=>{
  const lines=text.split('\n'),start=lines.findIndex(line=>line===name||line.startsWith(name+' epsilon '));
  expect(start).toBeGreaterThanOrEqual(0);
  const next=i+1<headers.length?lines.findIndex((line,j)=>j>start&&(line===headers[i+1]||line.startsWith(headers[i+1]+' epsilon '))):lines.length;
  return [name,lines.slice(start+1,next).join('\n')];
 }));
}
async function archive(p){
 const tools=p.getByText('Source and run details',{exact:true});
 if(!await tools.evaluate(el=>el.parentElement.open))await tools.click();
 const d=p.waitForEvent('download');await button(p,'Download run').click();return JSON.parse(await readFile(await(await d).path(),'utf8'));
}

function manualRows(text){
 const pattern=/^(\d+) (Recall|Explain) reward ([01]) before (\d+) (unknown|-?\d+(?:\.\d+)?) after (\d+) (-?\d+(?:\.\d+)?) oracle regret (-?\d+(?:\.\d+)?)$/gm;
 return [...text.matchAll(pattern)].map(m=>({step:+m[1],name:m[2],action:m[2]==='Recall'?0:1,reason:'manual',reward:+m[3],
   beforeCount:+m[4],before:m[5]==='unknown'?null:+m[5],afterCount:+m[6],after:+m[7],regret:+m[8],period:'initial'}));
}
function manualReport(text){
 const row=manualRows(text),fixture=checkTrace(row,{n:5,draws:[.12857020276919962,.49927786244011496,.6014983576233575,.028689008371944547,.14792608457745593]});
 const sums=text.match(/^Counts (\[[^\n]*?\]) observed means (\[[^\n]*?\])$/m),totals=text.match(/^Total reward (\d+) Expected regret \(oracle\) (-?\d+(?:\.\d+)?)$/m);
 expect(sums).not.toBeNull();expect(totals).not.toBeNull();expect(pyValue(sums[1])).toEqual(fixture.counts);
 for(const [j,v] of pyValue(sums[2]).entries())close(v,fixture.means[j]);
 expect(+totals[1]).toBe(fixture.total);expect(+totals[2]).toBe(fixture.regret);
 expect(text).toContain('Mean fixture passed: 2/3');return {row,fixture};
}

test('actual Python chosen feedback updates only one mean; repair the real sample-average exercise',async({page})=>{
 test.setTimeout(360_000);
 const starter=await open(page,'unknown-study-payoffs'),first=await run(page),original=manualReport(first);
 expect(original.row.map(r=>r.reward)).toEqual([1,0,1,1,1]);close(original.fixture.means[0],2/3);expect(original.fixture.regret).toBe(1.5);
 const incomplete=await exercise(page);const wrong=await run(page,true);expect(wrong).toMatch(/AssertionError/);
 // Same actual observed rewards and counts, but the wrong update overwrites the mean.
 expect(manualRows(wrong).map(r=>r.reward)).toEqual(original.row.map(r=>r.reward));expect(manualRows(wrong).at(-1).after).toBe(1);
 let repaired=await edit(page,incomplete,'return old + (reward-old)  # TODO: weight sample','return old + (reward-old)/new_count');
 const repairedOutput=await run(page);expect(manualReport(repairedOutput).fixture).toEqual(original.fixture);
 repaired=await edit(page,repaired,'ACTIONS = [0, 0, 1, 1, 0]','ACTIONS = [0, 0, 1, 1, 1]');
 const actual=await run(page),changed=manualReport(actual);expect(changed.fixture.counts).toEqual([2,3]);expect(changed.fixture.means).toEqual([.5,1]);expect(changed.fixture.regret).toBe(1);
 const recorded=await archive(page);expect(recorded).toMatchObject({kind:'python-run',draft:'exercise',source:repaired,output:actual,executionStarted:true,stopReason:'complete'});
 await button(page,'Reveal reference').click();await expect(field(page,'source')).not.toBeEditable();
 const ref=await run(page);expect(manualReport(ref).fixture).toEqual(original.fixture);
 await field(page,'draft').selectOption('exercise');await expect(field(page,'source')).toHaveValue(repaired);
 await field(page,'draft').selectOption('starter');await expect(field(page,'source')).toHaveValue(starter);
});

test('actual Python epsilon-greedy endpoints and exploration edit match greedy/uniform behavior',async({page})=>{
 test.setTimeout(360_000);await open(page,'try-or-use');
 function verify(text){
  const policies=sections(text,['Greedy','Epsilon-greedy','Uniform']),records={};
  for(const [key,part] of Object.entries(policies)){
   const rows=trace(part),expected=checkTrace(rows,{n:8});const s=summary(part);checkSummary(s,expected);records[key]={rows,s};
  }
  expect(records.Greedy.s.counts).toEqual([8,0]);expect(records.Greedy.s.means[1]).toBeNull();
  expect(text).toContain('Endpoint checks passed: epsilon 0 greedy; epsilon 1 uniform.');
  return records;
 }
 const original=verify(await run(page));
 expect(original['Epsilon-greedy'].rows.some(r=>r.reason==='explore')).toBe(true);
 const src=await exercise(page);await edit(page,src,'EPSILON = .2','EPSILON = 1.0');
 const full=verify(await run(page));
 expect(full['Epsilon-greedy'].rows.every(r=>r.reason==='explore')).toBe(true);
 expect(full['Epsilon-greedy'].s).toEqual(full.Uniform.s);
 expect(full.Greedy.s).toEqual(original.Greedy.s);expect(full.Uniform.s).toEqual(original.Uniform.s);
});

test('actual Python optimistic selection and UCB bonuses agree with independent observed counts and repaired code',async({page})=>{
 test.setTimeout(360_000);await open(page,'optimism-and-uncertainty');
 function verify(text){
  const policies=sections(text,['Optimistic','UCB']);
  for(const part of Object.values(policies)){const rows=trace(part);checkSummary(summary(part),checkTrace(rows,{n:8}));}
  const rows=trace(policies.UCB);expect(rows.slice(0,2).map(r=>r.reason)).toEqual(['unseen','unseen']);
  const equal=text.match(/Fixture scores (\[[^\n]*?\]) chosen (\d+)/),unequal=text.match(/Unequal-count fixture scores (\[[^\n]*?\]) chosen (\d+)/);
  expect(equal).not.toBeNull();expect(unequal).not.toBeNull();
  for(const [i,m] of pyValue(equal[1]).entries())close(m,[0,.5][i]+Math.sqrt(2*Math.log(4)/2));
  expect(+equal[2]).toBe(1);
  // Actual supplied fixture counts 1,2 and distinct means, independent arithmetic.
  const us=pyValue(unequal[1]);close(us[0],.5+Math.sqrt(2*Math.log(6)/2));close(us[1],.75+Math.sqrt(2*Math.log(6)/4));
  expect(+unequal[2]).toBe(0);
 }
 // verify fixture values directly from independent expected rounded scores.
 const out=await run(page);verify(out);
 const src=await exercise(page),wrong=await run(page,true);expect(wrong).toMatch(/AssertionError/);
 await edit(page,src,'bonus = np.zeros(2)  # TODO: UCB bonus','bonus = np.sqrt(2*np.log(t)/count)');
 verify(await run(page));
});

function driftReport(text,boundary){
 const [stationaryPart,driftTail]=text.split('Schedule: drift after '+boundary);
 expect(driftTail).toBeDefined();
 const [driftPart,boundaryPart]=driftTail.split('Fixed policy boundary trace (oracle only):');
 expect(boundaryPart).toBeDefined();
 const methods=['Fixed','Uniform','Greedy','Epsilon-greedy','UCB'];
 const reports={};
 for(const [schedule,part] of [['stationary',stationaryPart],['drift',driftPart]]){
  const records={};
  for(const method of methods){
   const matches=[...part.matchAll(new RegExp('^'+method+' (\\d+) reward (\\d+) regret (-?\\d+(?:\\.\\d+)?) before/after boundary counts (\\[\\[[^\\n]*?\\]\\])$','gm'))];
   const rows=matches.map(m=>({seed:+m[1],reward:+m[2],regret:+m[3],counts:pyValue(m[4])}));
   expect(rows.map(r=>r.seed)).toEqual([16,17,18,19]);
   for(const r of rows){
    expect(r.counts[0].reduce((a,b)=>a+b,0)).toBe(boundary);
    expect(r.counts[1].reduce((a,b)=>a+b,0)).toBe(40-boundary);
    expect(r.reward).toBeGreaterThanOrEqual(0);expect(r.reward).toBeLessThanOrEqual(40);
    // At a declared boundary the wrong choice is Full before drift, Compact after.
    expect(r.regret).toBe(.5*(r.counts[0][1]+(schedule==='stationary'?r.counts[1][1]:r.counts[1][0])));
   }
   const reported=part.match(new RegExp('^'+method+' mean reward/regret (-?\\d+(?:\\.\\d+)?) (-?\\d+(?:\\.\\d+)?)$','m'));
   expect(reported).not.toBeNull();close(reported[1],mean(rows.map(r=>r.reward)));close(reported[2],mean(rows.map(r=>r.regret)));
   records[method]=rows;
  }
  reports[schedule]=records;
 }
 // Fixed-action PCG64 reward-count fixture independently generated from
 // seed16..19 threshold comparisons; no policy code or renderer imported.
 expect(reports.stationary.Fixed.map(r=>r.reward)).toEqual([28,33,31,29]);
 expect(reports.drift.Fixed.map(r=>r.reward)).toEqual(boundary===20?[18,20,21,19]:[13,16,15,11]);
 expect(reports.drift.Fixed.map(r=>r.regret)).toEqual(Array(4).fill(.5*(40-boundary)));
 const observed=trace(boundaryPart);expect(observed.map(r=>r.step)).toEqual([boundary,boundary+1]);
 expect(observed.map(r=>r.period)).toEqual(['initial','later']);expect(observed.map(r=>r.regret)).toEqual([0,.5]);
 expect(observed.every(r=>r.action===0)).toBe(true);
 expect(observed[0].beforeCount).toBe(boundary-1);expect(observed[1].beforeCount).toBe(boundary);
 close(observed[1].before,observed[0].after);
 return reports;
}
test('actual Python drift shift moves the reward boundary; matched rows and expected regret remain verifiable',async({page})=>{
 test.setTimeout(360_000);await open(page,'when-success-rates-change');
 const first=driftReport(await run(page),20);
 const src=await exercise(page);await edit(page,src,'DRIFT_AFTER = 20','DRIFT_AFTER = 10');
 const shifted=driftReport(await run(page),10);
 // With the stationary schedule, moving the reporting boundary cannot alter
 // any same-seed rewards, regrets or full action counts.
 for(const method of Object.keys(first.stationary))for(const [i,r] of first.stationary[method].entries()){
  const next=shifted.stationary[method][i];expect([next.seed,next.reward,next.regret]).toEqual([r.seed,r.reward,r.regret]);
  for(const a of [0,1])expect(next.counts[0][a]+next.counts[1][a]).toBe(r.counts[0][a]+r.counts[1][a]);
 }
});

test('Python bandit lesson links to actual original native inspector and independent saved drafts',async({page})=>{
 test.setTimeout(120_000);
 const slug='unknown-study-payoffs',starter=await open(page,slug);
 await field(page,'source').fill(starter+'\n# QA independent learner draft\n');
 const changed=await field(page,'source').inputValue();
 await page.getByRole('link',{name:'Open the native visual inspector',exact:true}).click();
 await expect(page).toHaveURL(new RegExp('/inspectors/'+slug+'/$'));
 await expect(page.locator('#experiment')).toHaveAttribute('data-lab-id',slug);
 await expect(page.locator('#experiment')).toHaveAttribute('data-environment','bandit-study-v1');
 await expect(page.getByRole('button',{name:'Reset',exact:true})).toBeEnabled();
 await expect(page.locator('#timeline tbody tr')).toHaveCount(0);
 // An actual original preset step, not copied Python output.
 await page.getByRole('button',{name:'Step',exact:true}).click();
 await expect(page.locator('#timeline tbody tr')).toHaveCount(1);
 await page.getByRole('link',{name:'Return to the Python lesson',exact:true}).click();
 await expect(page).toHaveURL(new RegExp('/lessons/'+slug+'/$'));
 await expect(field(page,'source')).toHaveValue(changed);await expect(field(page,'output')).toHaveText('');
 expect(await page.locator('#experiment').count()).toBe(0);
});
