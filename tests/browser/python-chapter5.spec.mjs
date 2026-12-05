import {test,expect} from '@playwright/test';

const field=(page,id)=>page.locator('#python-'+id);
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const nums=str=>JSON.parse(str);
const close=(actual,expected)=>expect(Number(actual)).toBeCloseTo(expected,5);
const arrayClose=(actual,expected)=>{expect(actual).toHaveLength(expected.length);actual.forEach((v,i)=>close(v,expected[i]));};
const q=(v,p,g)=>[[p*g*v[2],2], [g*(p*v[2]+(1-p)*v[1]),2+g*v[1]]];

async function open(page,slug){
 await page.goto('lessons/'+slug+'/');await expect(button(page,'Run code')).toBeEnabled({timeout:30000});
 expect(await page.locator('#experiment').count()).toBe(0);await expect(field(page,'output')).toHaveText('');
 expect(await field(page,'source').inputValue()).toContain('import numpy as np');
}
async function run(page,error=false){
 await button(page,'Run code').click();
 await expect(field(page,'status')).toContainText(error?/Error|failed/i:/Run complete/,{timeout:180000});
 const output=await field(page,'output').textContent();
 expect(output).not.toContain('Output limit reached');
 if(error)expect(output).toContain('AssertionError');return output;
}
async function exercise(page){await field(page,'draft').selectOption('exercise');}
async function edit(page,from,to){
 const source=await field(page,'source').inputValue();expect(source).toContain(from);
 await field(page,'source').fill(source.replace(from,to));
}
function modelRows(output){
 const sections=[...output.matchAll(/Level ([12]) \/ (Harvest|Serve) model row \(not sampled\):\n((?:  next .*\n)+)/g)];
 expect(sections).toHaveLength(2);
 return sections.map(m=>({state:+m[1],action:m[2],rows:[...m[3].matchAll(/next (\d), reward (\d), probability ([\d.]+)/g)].map(r=>[+r[1],+r[2],+r[3]])}));
}
test('actual Python energy model distinguishes sampled action, full model and terminal/cutoff',async({page})=>{
 test.setTimeout(360000);await open(page,'small-energy-model');
 const initial=await run(page);expect(modelRows(initial)).toEqual([{state:1,action:'Harvest',rows:[[2,0,.5],[0,0,.5]]},{state:1,action:'Serve',rows:[[0,2,1]]}]);
 expect(initial).toContain('1: level 1 Harvest reward 0 -> 2; terminal=False cutoff=False');
 expect(initial).toContain('Chosen action list finished; this alone is not a model terminal or cutoff.');
 await exercise(page);await edit(page,'P = 0.5','P = 0.75');await edit(page,'START = 1','START = 2');await edit(page,'LIMIT = 8','LIMIT = 1');
 const changed=await run(page);expect(modelRows(changed)).toEqual([{state:2,action:'Harvest',rows:[[2,0,.75],[1,0,.25]]},{state:2,action:'Serve',rows:[[1,2,1]]}]);
 expect(changed).toContain('1: level 2 Harvest reward 0 -> 2; terminal=False cutoff=True');
 await edit(page,'START = 2','START = 1');await edit(page,'ACTIONS = [HARVEST]','ACTIONS = [SERVE]');
 expect(await run(page)).toContain('1: level 1 Serve reward 2 -> 0; terminal=True cutoff=False');
});
function verifyValue(output,g){
 const solve=[0,2*.5*g/(1-.5*g*g),2/(1-.5*g*g)];
 const value=label=>nums(output.match(new RegExp('Known-model '+label+' values: (\\[[^\\n]+\\])'))[1]);
 arrayClose(value('Serve'),[0,2,2+2*g]);arrayClose(value('Harvest/Serve'),solve);
 const rows=[...output.matchAll(/Actual (Serve start|Harvest\/Serve seed) (\d+) rewards (\[[^\n]+?\]) return ([\d.]+)/g)];
 expect(rows).toHaveLength(4);for(const m of rows){const rewards=nums(m[3]);close(m[4],rewards.reduce((sum,r,i)=>sum+r*g**i,0));}
 expect(rows.map(m=>nums(m[3]))).toEqual([[2],[2,2],[0,2,0],[0]]);
}
test('actual Python discounted values distinguish exact expectation from finite sampled returns',async({page})=>{
 test.setTimeout(240000);await open(page,'value-of-a-starting-level');const initial=await run(page);expect(initial).toContain('Hand rewards [3, 1] discounted return 3.5');verifyValue(initial,.5);
 await exercise(page);await edit(page,'GAMMA = 0.5','GAMMA = 0.25');verifyValue(await run(page),.25);
});
function verifyBackup(output){
 expect(output).toContain('Hand fixture weighted terms [0.75, 0.75] sum 1.5');
 const rows=[...output.matchAll(/Level ([12]) \/ (Harvest|Serve) expected backup:\n((?:  p=.*\n)+)  expected Q = ([\d.]+)/g)];
 expect(rows).toHaveLength(4);
 for(const [i,row] of rows.entries()){const parts=[...row[3].matchAll(/p=([\d.]+), reward=(\d), V\((\d)\)=([\d.]+), contribution=([\d.]+)/g)];
 let total=0,prob=0;for(const m of parts){const term=+m[1]*(+m[2]+.5*[0,2,3][+m[3]]);close(m[5],term);total+=term;prob+=+m[1];}
 close(prob,1);close(row[4],total);close(row[4],q([0,2,3],.5,.5).flat()[i]);}
}
test('actual Python Bellman backup weights all branches; repair the missing probability factor',async({page})=>{
 test.setTimeout(240000);await open(page,'one-bellman-backup');verifyBackup(await run(page));
 await exercise(page);await run(page,true);await edit(page,'reward + gamma * values[nxt]  # TODO: weight by prob','prob * (reward + gamma * values[nxt])');
 verifyBackup(await run(page));
});
function verifyVI(output,p,g){
 const expected=[];let old=[0,0,0];
 for(let i=0;i<1000;i++){const next=[0,...q(old,p,g).map(pair=>Math.max(...pair))],change=Math.max(...next.map((v,j)=>Math.abs(v-old[j])));expected.push({old,next,change});old=next;if(change<=1e-8)break;}
 const rows=[...output.matchAll(/Sweep (\d+): old=(\[[^\n]+?\]), new=(\[[^\n]+?\]), change=([\d.e+-]+)/g)];
 expect(rows.length).toBeGreaterThan(1);expect(rows[0][1]).toBe('1');expect(+rows.at(-1)[1]).toBe(expected.length);
 for(const m of rows){const f=expected[+m[1]-1];arrayClose(nums(m[2]),f.old);arrayClose(nums(m[3]),f.next);close(m[4],f.change);}
 expect(output).toContain('Converged: True sweeps '+expected.length);
 const policy=q(old,p,g).map(pair=>pair[0]>pair[1]?'Harvest':'Serve');
 expect(output).toContain("Candidate greedy policy ['"+policy.join("', '")+"']");
 arrayClose(nums(output.match(/Values \(planning, not sampled\): (\[[^\n]+\])/)[1]),old);
}
test('actual Python value iteration performs synchronous maximizing sweeps; repair min into max',async({page})=>{
 test.setTimeout(240000);await open(page,'iterate-values-and-policies');await exercise(page);await run(page,true);
 await edit(page,'best = np.min(q, axis=1)  # TODO: choose largest legal backup','best = np.max(q, axis=1)');
 verifyVI(await run(page),.5,.5);
 await edit(page,'P, GAMMA = 0.5, 0.5','P, GAMMA = 0.75, 0.9');verifyVI(await run(page),.75,.9);
});
function verifyPI(output){
 const rows=[...output.matchAll(/Iteration (\d+): evaluated (\[[^\n]+\]) values=(\[[^\n]+\])\n  Q rows (\[\[[^\n]+\]\]) improved (\[[^\n]+\])\n  evaluation residual=([\d.e+-]+); optimality residual=([\d.e+-]+)/g)];
 expect(rows).toHaveLength(2);
 for(const [i,m] of rows.entries()){expect(+m[1]).toBe(i+1);const v=nums(m[3]), Q=q(v,.5,.5);arrayClose(v,i?[0,2,3]:[0,4/7,16/7]);arrayClose(nums(m[4]).flat(),Q.flat());close(m[6],0);close(m[7],Math.max(...Q.map((row,j)=>Math.max(...row)-v[j+1])));expect(m[5]).toBe("['Serve', 'Serve']");}
 expect(output).toContain('Converged: True');
}
test('actual Python policy iteration evaluates then improves the fixed policy; repair greedy action',async({page})=>{
 test.setTimeout(240000);await open(page,'evaluate-and-improve-policy');await exercise(page);await run(page,true);
 await edit(page,'return np.argmin(q, axis=1)  # TODO: improve greedily','return np.argmax(q, axis=1)');verifyPI(await run(page));
 // An optional native inspector still executes the original planning preset.
 await page.getByRole('link',{name:'Open the native visual inspector',exact:true}).click();
 await expect(page).toHaveURL(/\/inspectors\/evaluate-and-improve-policy\/$/);
 await expect(page.locator('#experiment')).toHaveAttribute('data-lab-id','evaluate-and-improve-policy');
 const summary=page.locator('#planning-panel > summary');if(!await summary.evaluate(el=>el.parentElement.open))await summary.click();await expect(button(page,'Prepare planning')).toBeEnabled();await button(page,'Prepare planning').click();
 await expect(button(page,'Plan step')).toBeEnabled();await button(page,'Plan step').click();await expect(page.locator('#plan-sweep')).toContainText('1');
});
