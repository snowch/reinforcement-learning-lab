import {test,expect} from '@playwright/test';

const button=(p,name)=>p.getByRole('button',{name,exact:true});
const field=(p,id)=>p.locator('#python-'+id);
async function open(p,slug){
 await p.goto('lessons/'+slug+'/');
 await expect(button(p,'Run code')).toBeEnabled({timeout:30_000});
 await expect(field(p,'source')).toBeEditable();
 await expect(field(p,'output')).toHaveText('');
 const code=await field(p,'source').inputValue();
 expect(code).toContain('import gymnasium as gym');expect(code).toContain('import numpy as np');
 return code;
}
async function run(p,failed=false){
 await button(p,'Run code').click();
 await expect(field(p,'status')).toContainText(failed?/Run failed/:/Run complete/,{timeout:180_000});
 return field(p,'output').textContent();
}
const fixture=(output,target,value)=>{
 const match=output.match(/Fixture target=(-?\d+\.\d+), updated Q=(-?\d+\.\d+)/);
 expect(match).not.toBeNull();expect(Number(match[1])).toBeCloseTo(target,6);expect(Number(match[2])).toBeCloseTo(value,6);
};

// Independently calculate each learning-update line from the reported actual
// transition and the appropriate continuation; no engine source is imported.
function inspectUpdates(output,algorithm){
 let rows=0,priorEpisode=null,lastNext=null;
 const pattern=/ep (\d+) step (\d+): (\w+)\/(\w+) \((\w+)\) r=(-?\d+) -> (\w+) \| next=(\w+) \((\w+)\) selectedQ=(-?\d+\.\d+) maxQ=(-?\d+\.\d+) target=(-?\d+\.\d+) Q (-?\d+\.\d+)->(-?\d+\.\d+) \| term=(True|False) cut=(True|False)/g;
 for(const m of output.matchAll(pattern)){
  const [,ep,step,state,action,,reward,next,nextAction,,selected,max,target,before,after,terminal,cut]=m;
  const term=terminal==='True';
  if(priorEpisode===ep&&lastNext!==null)expect(action).toBe(lastNext);
  if(state==='Sheltered')expect(action).toBe('Forward');
  if(term){expect(next).toBe('Goal');expect(nextAction).toBe('none');}
  const y=Number(reward)+(term?0:.9*Number(algorithm==='sarsa'?selected:max));
  expect(Number(target)).toBeCloseTo(y,2);
  expect(Number(after)).toBeCloseTo(Number(before)+.5*(y-Number(before)),2);
  if(cut==='True'||term)lastNext=null;else lastNext=nextAction;
  priorEpisode=ep;rows++;
 }
 expect(rows).toBeGreaterThan(6);
}

test('SARSA lesson executes the complete Gymnasium source; independent target and cached action checks',async({page})=>{
 test.setTimeout(240_000);await open(page,'choose-and-update-a-q-cell');
 const output=await run(page);
 fixture(output,-.1,.2);
 expect(output).toContain('Arithmetic checks passed');
 inspectUpdates(output,'sarsa');
 await field(page,'draft').selectOption('exercise');
 const exercise=await field(page,'source').inputValue();expect(exercise).toContain('TODO');
 const failed=await run(page,true);expect(failed).toMatch(/AssertionError/);
 await button(page,'Reveal reference').click();await expect(field(page,'source')).not.toBeEditable();
 const repaired=await run(page);fixture(repaired,-.1,.2);
 await field(page,'draft').selectOption('exercise');await expect(field(page,'source')).toHaveValue(exercise);
});

test('Q-learning lesson uses max legal target, learner edits actual source and fixture detects wrong target',async({page})=>{
 test.setTimeout(360_000);const starter=await open(page,'learn-about-a-greedy-policy');
 const output=await run(page);fixture(output,1.7,1.1);inspectUpdates(output,'q');
 await field(page,'draft').selectOption('exercise');const exercise=await field(page,'source').inputValue();
 const wrong=await run(page,true);fixture(wrong,-.1,.2);expect(wrong).toContain('AssertionError');
 // Repair actual function, keeping all other code identical.
 const fixed=exercise.replace('return reward + gamma * next_values[next_action]  # TODO: use legal maximum','return reward + gamma * np.max(next_values[next_mask])');
 expect(fixed).not.toBe(exercise);await field(page,'source').fill(fixed);
 const good=await run(page);fixture(good,1.7,1.1);inspectUpdates(good,'q');
 await button(page,'Reveal reference').click();const ref=await run(page);fixture(ref,1.7,1.1);
 await field(page,'draft').selectOption('starter');await expect(field(page,'source')).toHaveValue(starter);
 await field(page,'draft').selectOption('exercise');await expect(field(page,'source')).toHaveValue(fixed);
});

test('actual Gymnasium cutoff and natural endpoint retain independent target/illegal-mask fixture meaning',async({page})=>{
 test.setTimeout(240_000);await open(page,'end-state-and-time-limit');
 const out=await run(page);
 expect(out).toContain('External cutoff: next=Junction reward=-1 terminated=False truncated=True');
 expect(out).toContain('mask=[True, True] q_next=[3.0, 1.0] target=1.700 updated Q=1.100');
 expect(out).toMatch(/Natural endpoint: next=Goal reward=4 terminated=True truncated=(True|False)/);
 expect(out).toContain('mask=[False, False] q_next=[9.0, 9.0] target=4.000 updated Q=2.500');
 expect(out).toContain('mask=[True, False] q_next=[2.0, 100.0] target=-1.200 updated Q=0.400');
 expect(out).toContain('All terminal, cutoff and action-mask checks passed.');
 await field(page,'draft').selectOption('exercise');const invalid=await run(page,true);
 expect(invalid).toContain('target=-1.000 updated Q=-0.250');expect(invalid).toMatch(/AssertionError/);
});

test('actual frozen Gymnasium holdouts share raw seeds; changing crossing changes evaluation without retraining map',async({page},testInfo)=>{
 test.setTimeout(360_000);const starter=await open(page,'compare-detour-policies');
 const output=await run(page);
 function parse(text){
  const maps={},rows={};
  for(const m of text.matchAll(/(SARSA|Q-learning) training decisions (\d+) greedy map (\[[^\n]*\])/g))maps[m[1]]={decisions:Number(m[2]),policy:m[3]};
  for(const m of text.matchAll(/(SARSA|Q-learning|Always Forward|Detour at Depot) raw \(seed,total,discounted,steps,terminated,truncated\):\n([^\n]+)\n  mean discounted=(-?\d+\.\d+), range=\[(-?\d+\.\d+),(-?\d+\.\d+)\]/g)){
   const r=[...m[2].matchAll(/\((\d+),\s*(-?\d+(?:\.\d+)?),\s*(-?\d+(?:\.\d+)?),\s*(\d+),\s*(True|False),\s*(True|False)\)/g)].map(row=>({seed:Number(row[1]),total:Number(row[2]),discounted:Number(row[3]),steps:Number(row[4]),terminated:row[5]==='True',truncated:row[6]==='True'}));
   expect(r).toHaveLength(8);
   expect(r.map(x=>x.seed)).toEqual([10016,10017,10018,10019,10020,10021,10022,10023]);
   expect(Number(m[3])).toBeCloseTo(r.reduce((sum,x)=>sum+x.discounted,0)/r.length,2);
   expect(Number(m[4])).toBeCloseTo(Math.min(...r.map(x=>x.discounted)),2);
   expect(Number(m[5])).toBeCloseTo(Math.max(...r.map(x=>x.discounted)),2);
   rows[m[1]]=r;
  }
  expect(Object.keys(rows).sort()).toEqual(['Always Forward','Detour at Depot','Q-learning','SARSA']);
  expect(Object.keys(maps).sort()).toEqual(['Q-learning','SARSA']);
  for(const r of rows['Detour at Depot']){expect(r.total).toBe(2);expect(r.discounted).toBeCloseTo(1.6,8);expect(r.terminated).toBe(true);}
  for(const r of rows['Always Forward']){
   expect(r.discounted).toBeCloseTo(r.total===3?2.6:-.46,8);
   expect(r.terminated).toBe(true);
  }
  expect(text).toContain('Evaluation did not update training Q or counts.');
  return {maps,rows};
 }
 const original=parse(output);
 const shifted=starter.replace('HOLDOUT_CROSSING = 0.75','HOLDOUT_CROSSING = 0.25');
 expect(shifted).not.toBe(starter);await field(page,'source').fill(shifted);
 const changed=parse(await run(page));
 expect(changed.maps).toEqual(original.maps);
 expect(changed.rows['Detour at Depot']).toEqual(original.rows['Detour at Depot']);
 expect(changed.rows['Always Forward']).not.toEqual(original.rows['Always Forward']);
 // Independent PCG64 second-draw fixture for these eight reset seeds:
 // all exceed .25; only base10020 exceeds .75.
 expect(original.rows['Always Forward'].map(r=>r.total)).toEqual([3,3,3,3,0,3,3,3]);
 expect(changed.rows['Always Forward'].map(r=>r.total)).toEqual([0,0,0,0,0,0,0,0]);
 await testInfo.attach('python-holdout-evidence.json',{body:JSON.stringify({original,changed},null,2),contentType:'application/json'});
});
