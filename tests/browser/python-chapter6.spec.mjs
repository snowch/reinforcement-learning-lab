import {test,expect} from '@playwright/test';

const field=(p,id)=>p.locator('#python-'+id),button=(p,name)=>p.getByRole('button',{name,exact:true});
const nums=str=>JSON.parse(str),mean=ns=>ns.reduce((s,n)=>s+n,0)/ns.length;
const close=(actual,expected)=>expect(+actual).toBeCloseTo(expected,5);
const arrayClose=(actual,expected)=>{expect(actual).toHaveLength(expected.length);actual.forEach((v,i)=>close(v,expected[i]));};
const future=(rows,g)=>rows.map((_,i)=>rows.slice(i).reduce((s,r,j)=>s+r.reward*g**j,0));
async function open(p,slug){
 await p.goto('lessons/'+slug+'/');await expect(button(p,'Run code')).toBeEnabled({timeout:30000});
 expect(await p.locator('#experiment').count()).toBe(0);await expect(field(p,'output')).toHaveText('');
 expect(await field(p,'source').inputValue()).toContain('import numpy as np');
}
async function run(p,error=false){
 await button(p,'Run code').click();await expect(field(p,'status')).toContainText(error?/Error|failed/i:/Run complete/,{timeout:180000});
 const out=await field(p,'output').textContent();expect(out).not.toContain('Output limit reached');if(error)expect(out).toContain('AssertionError');return out;
}
async function exercise(p){await field(p,'draft').selectOption('exercise');}
async function edit(p,from,to){const src=await field(p,'source').inputValue();expect(src).toContain(from);await field(p,'source').fill(src.replace(from,to));}
function transitions(text){
 return [...text.matchAll(/^(?:\d+: )?level ([12]) (Harvest|Serve) reward ([02]) -> ([012]); terminal=(True|False) cutoff=(True|False)/gm)]
 .map(m=>({state:+m[1],action:m[2],reward:+m[3],next:+m[4],terminal:m[5]==='True',cutoff:m[6]==='True'}));
}
function checkPath(rows,limit){
 expect(rows.length).toBeGreaterThan(0);
 for(const [i,r] of rows.entries()){
  expect(r.state).toBe(i?rows[i-1].next:1);expect(r.reward).toBe(r.action==='Serve'?2:0);
  if(r.action==='Serve')expect(r.next).toBe(r.state-1);else expect([2,r.state-1]).toContain(r.next);
  expect(r.terminal).toBe(r.next===0);expect(r.cutoff).toBe(!r.terminal&&i+1===limit);
  if(r.terminal||r.cutoff)expect(i).toBe(rows.length-1);
 }
}
function verifyMC(output,limit){
 expect(output).toContain('Hand return-to-go [1.0, 2.0, 0.0]');
 const parts=output.split('Every visit actual episode');expect(parts).toHaveLength(2);
 for(const [i,part] of parts.entries()){
  const rows=transitions(part);checkPath(rows,limit);expect(rows.map(r=>r.reward)).toEqual(limit===2?[0,2]:[0,2,0]);
  const updates=[...part.matchAll(/update level (\d), return=([\d.]+), old=([\d.]+), new=([\d.]+)/g)];
  const values=[0,0,0],counts=[0,0,0],gs=future(rows,.5),visits=new Set();
  if(rows.at(-1).terminal){
   arrayClose(nums(part.match(/Return-to-go (\[[^\n]+\])/)[1]),gs);
   let j=0;for(const [index,r] of rows.entries()){if(i===0&&visits.has(r.state))continue;visits.add(r.state);
    const m=updates[j++];expect(+m[1]).toBe(r.state);close(m[2],gs[index]);close(m[3],values[r.state]);counts[r.state]++;values[r.state]+=(gs[index]-values[r.state])/counts[r.state];close(m[4],values[r.state]);
   }expect(updates).toHaveLength(j);
  }else{expect(updates).toHaveLength(0);expect(part).toContain('Incomplete episode: no MC updates, unknown tail.');}
  const summary=part.match(/(?:First|Every) visit values (\[[^\n]+?\]) counts (\[[^\n]+?\]) incomplete excluded (\d)/);
  arrayClose(nums(summary[1]),values);expect(nums(summary[2])).toEqual(counts);expect(+summary[3]).toBe(rows.at(-1).terminal?0:1);
 }
}
test('actual Python first/every visit returns respect repeated states and exclude cut-off episodes',async({page})=>{
 test.setTimeout(360000);await open(page,'returns-from-experience');await exercise(page);await run(page,true);
 await edit(page,'skip = False  # TODO: skip later visits in first-visit MC','skip = first_visit and state in seen');
 verifyMC(await run(page),100);await edit(page,'EPISODES, LIMIT = 1, 100','EPISODES, LIMIT = 1, 2');verifyMC(await run(page),2);
});
function verifyTD(output,limit){
 expect(output).toContain('Hand cutoff target 2.2 updated V 1.6');
 const parts=output.split(/Actual episode [12] seed [23]\n/);expect(parts).toHaveLength(3);
 const values=[0,0,0],counts=[0,0,0];
 for(const part of parts.slice(1)){
  const rows=transitions(part);checkPath(rows,limit);expect(rows.map(r=>r.reward)).toEqual(limit===2?[0,2]:[0,2,0]);
  const updates=[...part.matchAll(/old=([\d.-]+) next=([\d.-]+) target=([\d.-]+) error=([\d.-]+) new=([\d.-]+)/g)];expect(updates).toHaveLength(rows.length);
  for(const [i,r] of rows.entries()){const old=values[r.state],next=r.terminal?0:values[r.next],target=r.reward+.5*next,error=target-old,newValue=old+.5*error;
   arrayClose(updates[i].slice(1).map(Number),[old,next,target,error,newValue]);values[r.state]=newValue;counts[r.state]++;
  }
 }
 const summary=output.match(/Actual estimates (\[[^\n]+?\]) counts (\[[^\n]+\])/);arrayClose(nums(summary[1]),values);expect(nums(summary[2])).toEqual(counts);
 expect(values).toEqual(limit===2?[0,.25,1.5625]:[0,.125,1.5625]);
 if(limit===2)expect(output).toContain('terminal=False cutoff=True; old=1 next=0.25 target=2.125');
}
test('actual Python TD boots from nonterminal cutoff and propagates the learned next-state value',async({page})=>{
 test.setTimeout(360000);await open(page,'update-before-episode-end');await exercise(page);await run(page,true);
 await edit(page,'next_value = 0.0 if terminated or truncated else values[next_state]  # TODO: true terminal only','next_value = 0.0 if terminated else values[next_state]');
 verifyTD(await run(page),100);await edit(page,'EPISODES, LIMIT = 2, 100','EPISODES, LIMIT = 2, 2');verifyTD(await run(page),2);
});
function verifyControl(output){
 expect(output).toContain('Hand state/action Q [[0.0, 0.0], [1.5, 2.0], [0.0, 3.0]] counts [[0, 0], [1, 1], [0, 1]]');
 const rows=transitions(output);checkPath(rows,100);expect(rows.map(r=>r.reward)).toEqual([0,0,0,0,2,2]);const gs=future(rows,.5);
 const updates=[...output.matchAll(/update level (\d)\/(Harvest|Serve), return=([\d.]+), old=([\d.]+), new=([\d.]+)/g)],seen=new Set();let i=0;
 for(const [j,r] of rows.entries()){const key=r.state+r.action;if(seen.has(key))continue;seen.add(key);const m=updates[i++];expect(+m[1]).toBe(r.state);expect(m[2]).toBe(r.action);arrayClose(m.slice(3).map(Number),[gs[j],0,gs[j]]);}
 expect(updates).toHaveLength(i);
 const trainSeeds=nums(output.match(/Training seeds (\[[^\n]+?\])/)[1]),holdoutSeeds=nums(output.match(/Holdout seeds (\[[^\n]+?\])/)[1]);expect(trainSeeds).toEqual(Array.from({length:40},(_,i)=>2+i));expect(holdoutSeeds).toEqual(Array.from({length:8},(_,i)=>1001+i));expect(holdoutSeeds.every(s=>!trainSeeds.includes(s))).toBe(true);
 expect(output).toContain('Training episodes 40 decisions 49 completed 40 incomplete excluded 0');
 const q=output.match(/Learned Q (\[\[[^\n]+?\]\]) counts (\[\[[^\n]+?\]\])/);
 expect(nums(q[1])).toEqual([[0,0],[1.0625,2],[.375,3]]);expect(nums(q[2])).toEqual([[0,0],[3,40],[1,3]]);
 expect(output).toContain("Frozen greedy map ['Serve', 'Serve']");
 const results=[...output.matchAll(/^(Learned|Serve rule|Harvest\/Serve rule) start ([12]) actual returns (\[[^\n]+?\]) endings (\[[^\n]+?\]) mean finite prefix ([\d.]+)/gm)];
 expect(results).toHaveLength(6);
 for(const r of results){const returns=nums(r[3]),start=+r[2];expect(returns).toHaveLength(8);close(r[5],mean(returns));expect(nums(r[4].replaceAll("'",'"'))).toEqual(Array(8).fill('terminal'));
  if(r[1]!=='Harvest/Serve rule')expect(returns).toEqual(Array(8).fill(start===1?2:3));
  else expect(returns).toEqual(start===1?[0,1,1.25,1.25,1.25,1.25,1,1.25]:[2.5,2.625,2.5,2.625,2,2,2,2]);
 }
 expect(output).toContain('Training Q and counts unchanged by holdout.');
}
test('actual Python MC control uses state-action pairs, frozen policy and disjoint held-out seeds',async({page})=>{
 test.setTimeout(240000);await open(page,'improve-from-sampled-episodes');await exercise(page);await run(page,true);
 await edit(page,'key = state  # TODO: use a state/action pair','key = (state, action)');verifyControl(await run(page));
});
function predictionReport(output,episodes){
 expect(output).toContain('Known-model fixed-policy oracle [0.0, 0.571429, 2.285714]');
 const seedReport=output.match(/Base seeds (\[[^\n]+?\]) attempts each (\d+) limit 100 start 1 disjoint episode ranges (\[[^\n]+\])/);
 expect(nums(seedReport[1])).toEqual([2,102,202]);expect(+seedReport[2]).toBe(episodes);
 expect(nums(seedReport[3].replaceAll('(','[').replaceAll(')',']'))).toEqual([2,102,202].map(s=>[s,s+episodes-1]));
 const model=[0,4/7,16/7],reports={};
 for(const method of ['first','every','td']){
  const rows=[...output.matchAll(new RegExp('^'+method+' seed=(\\d+) V=(\\[[^\\n]+?\\]) counts=(\\[[^\\n]+?\\]) completed=(\\d+) cutoff=(\\d+) decisions=(\\d+) MAE=([\\d.]+)$','gm'))].map(m=>({seed:+m[1],v:nums(m[2]),counts:nums(m[3]),completed:+m[4],cutoff:+m[5],decisions:+m[6],mae:+m[7]}));
  expect(rows.map(r=>r.seed)).toEqual([2,102,202]);for(const r of rows){expect(r.completed+r.cutoff).toBe(episodes);close(r.mae,mean([1,2].map(s=>Math.abs(r.v[s]-model[s]))));expect(r.counts[0]).toBe(0);if(method==='td')expect(r.counts.reduce((a,b)=>a+b,0)).toBe(r.decisions);}
  const summary=nums(output.match(new RegExp('^'+method+' mean/min/max MAE (\\[[^\\n]+\\])$','m'))[1]),mae=rows.map(r=>r.mae);arrayClose(summary,[mean(mae),Math.min(...mae),Math.max(...mae)]);reports[method]=rows;
 }
 for(const other of [reports.every,reports.td])expect(other.map(r=>[r.seed,r.completed,r.cutoff,r.decisions])).toEqual(reports.first.map(r=>[r.seed,r.completed,r.cutoff,r.decisions]));
 return reports;
}
test('actual Python compares MC first/every and TD using matched experience budgets and independent oracle MAE',async({page})=>{
 test.setTimeout(240000);await open(page,'exact-vs-sampled-values');const first=predictionReport(await run(page),4);
 arrayClose(first.first.map(r=>r.mae),[.178571,.022321,.303571]);arrayClose(first.every.map(r=>r.mae),[.261905,.113095,.328571]);arrayClose(first.td.map(r=>r.mae),[.631696,.441267,.928571]);
 await exercise(page);await edit(page,'EPISODES = 4','EPISODES = 40');const expanded=predictionReport(await run(page),40);expect(expanded.first.every((r,i)=>r.decisions>first.first[i].decisions)).toBe(true);
});
