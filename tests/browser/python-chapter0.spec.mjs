import {test,expect} from '@playwright/test';
import {field,button,open,run,exercise,edit,archive,pyValue,sum} from './python-opening-helpers.mjs';
import {lakeEpisode,lakeDirect} from './python-opening-models.mjs';

function readLake(text){
 return [...text.matchAll(/^Observation: (\d+) Action: (\d) Reward: ([\d.]+) Next: (\d+) Terminal: (True|False) Cutoff: (True|False)$/gm)]
 .map(m=>({state:+m[1],action:+m[2],reward:+m[3],next:+m[4],terminal:m[5]==='True',cutoff:m[6]==='True'}));
}

test('first Python lesson genuinely executes a standard FrozenLake trajectory and changing actions reaches a hole',async({page})=>{
 test.setTimeout(360000);
 const runtimeRequests=[],wasm=[],faults=[];
 page.context().on('request',r=>{if(/\/assets\/(?:python-runtime\/|python-worker\.mjs)/.test(r.url()))runtimeRequests.push(r.url());});
 page.context().on('response',r=>{if(/\.wasm(?:\?|$)/.test(r.url()))wasm.push({status:r.status(),mime:r.headers()['content-type']});});
 page.on('pageerror',e=>faults.push(e.message));
 await page.goto('./');const first=page.locator('main a[href*="lessons/"]').first();await first.click();
 const starter=await open(page,'choose-observe-repeat',{navigate:false});
 expect(starter).toContain('import gymnasium as gym');expect(starter).toContain('gym.make("FrozenLake-v1"');
 await expect(page.getByRole('link',{name:'Read this Python',exact:true})).toBeVisible();
 expect(runtimeRequests).toEqual([]);expect(wasm).toEqual([]);
 const text=await run(page);expect(text).toContain('Start observation: 0');
 expect(readLake(text)).toEqual(lakeEpisode(lakeDirect));expect(readLake(text).at(-1)).toMatchObject({next:15,reward:1,terminal:true,cutoff:false});
 const recorded=await archive(page);
 expect(recorded).toMatchObject({kind:'python-run',draft:'starter',source:starter,output:text,executionStarted:true,stopReason:'complete'});
 expect(recorded.runtime.gymnasium).toBe('0.29.1');expect(recorded.runtime.python).toMatch(/^3\./);expect(recorded.wasmBytes).toBeGreaterThan(0);
 expect(wasm.some(r=>r.status===200&&r.mime?.includes('application/wasm'))).toBe(true);
 await exercise(page);const changed=await edit(page,'ACTIONS = [1, 1, 2, 1, 2, 2]','ACTIONS = [1, 2]');
 const hole=await run(page);expect(readLake(hole)).toEqual(lakeEpisode([1,2]));
 expect(readLake(hole).at(-1)).toMatchObject({next:5,reward:0,terminal:true,cutoff:false});
 expect(await run(page)).toBe(hole); // Same seeded environment and source.
 await page.getByRole('link',{name:'Open the native visual inspector',exact:true}).click();
 await expect(page).toHaveURL(/\/inspectors\/choose-observe-repeat\/$/);
 await expect(page.locator('#experiment')).toHaveAttribute('data-lab-id','choose-observe-repeat');
 await expect(page.locator('#timeline tbody tr')).toHaveCount(0);
 await expect(button(page,'Step')).toBeEnabled();await button(page,'Step').click();await expect(page.locator('#timeline tbody tr')).toHaveCount(1);
 await page.getByRole('link',{name:'Return to the Python lesson',exact:true}).click();
 await expect(field(page,'source')).toHaveValue(changed);await expect(field(page,'output')).toHaveText('');
 expect(faults).toEqual([]);
});

function ruleReport(text,routes,{adaptive=true}={}){
 const [,fixed,learner]=text.split(/^(Fixed|Learner)$/m).reduce((out,part)=>part==='Fixed'||part==='Learner'?out:[...out,part],[]);
 expect(fixed).toBeDefined();expect(learner).toBeDefined();
 const outcome=routes.map(route=>sum(lakeEpisode(route).map(row=>row.reward)));
 const records=[];
 for(const [i,part] of [fixed,learner].entries()){
  const count=[0,0],totals=[0,0];
  const rows=[...part.matchAll(/^(\d+) before means (\[[^\n]*?\]) route ([AB]) feedback ([\d.]+)$/gm)];
  expect(rows).toHaveLength(8);
  for(const [j,m] of rows.entries()){
   expect(+m[1]).toBe(j+1);
   const means=count.map((n,a)=>n?totals[a]/n:null);expect(pyValue(m[2])).toEqual(means);
   const expected=i===0?0:count[0]===0?0:count[1]===0?1:adaptive&&means[1]>means[0]?1:0;
   const a='AB'.indexOf(m[3]);expect(a).toBe(expected);expect(+m[4]).toBe(outcome[a]);
   count[a]++;totals[a]+=+m[4];
  }
  const total=part.match(/Counts (\[[^\n]+?\]) total reward ([\d.]+)/);
  expect(pyValue(total[1])).toEqual(count);expect(+total[2]).toBe(sum(totals));records.push({count,total:sum(totals)});
 }
 return records;
}

test('actual Python route learner separates fixed decisions from observed means; repair and swap outcomes',async({page})=>{
 test.setTimeout(360000);await open(page,'rules-predictions-learners');
 const routes=[lakeDirect,[1,2]],initial=await run(page);
 expect(initial).toContain('Mean-based choice fixture passed.');
 expect(ruleReport(initial,routes)).toEqual([{count:[8,0],total:8},{count:[7,1],total:7}]);
 await exercise(page);const wrong=await run(page,{failed:true});
 expect(ruleReport(wrong,routes,{adaptive:false})).toEqual([{count:[8,0],total:8},{count:[7,1],total:7}]);
 await edit(page,'return 0  # TODO: prefer the larger mean','return 1 if totals[1]/count[1] > totals[0]/count[0] else 0');
 expect(ruleReport(await run(page),routes)).toEqual(ruleReport(initial,routes));
 await edit(page,'ROUTES = [[1,1,2,1,2,2], [1,2]]','ROUTES = [[1,2], [1,1,2,1,2,2]]');
 const swapped=await run(page);expect(ruleReport(swapped,[...routes].reverse())).toEqual([{count:[8,0],total:0},{count:[1,7],total:7}]);
});
