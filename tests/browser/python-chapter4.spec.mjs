import {test,expect} from '@playwright/test';

const field=(p,id)=>p.locator('#python-'+id);
const button=(p,name)=>p.getByRole('button',{name,exact:true});
const sum=items=>items.reduce((a,b)=>a+b,0),mean=items=>sum(items)/items.length;
const close=(actual,expected)=>expect(Number(actual)).toBeCloseTo(expected,3);
const contexts=['New','Practised'],actions=['Recall','Explain'];
const first8contexts=[1,0,1,0,1,0,0,1],first8draws=[.8647975870165865,.855302514932059,.8110233987843422,.2614463614164766,.0771994577184214,.9464657804460633,.6137916910471019,.00263075362629972];
const contextTotals=[[19,21],[18,22],[17,23],[19,21]];
const matrix=()=>[[0,0],[0,0]];
function value(text){return JSON.parse(text.replaceAll("'",'"').replace(/\bNone\b/g,'null'));}
async function open(p,slug){
 await p.goto('lessons/'+slug+'/');await expect(button(p,'Run code')).toBeEnabled({timeout:30_000});
 await expect(field(p,'output')).toHaveText('');expect(await p.locator('#experiment').count()).toBe(0);
 const src=await field(p,'source').inputValue();expect(src).toContain('import numpy as np');return src;
}
async function run(p){await button(p,'Run code').click();await expect(field(p,'status')).toContainText(/Run complete/,{timeout:180_000});
 const out=await field(p,'output').textContent();expect(out).not.toContain('Output limit reached');return out;}
async function change(p,from,to){await field(p,'draft').selectOption('exercise');const src=await field(p,'source').inputValue();expect(src).toContain(from);const edited=src.replace(from,to);expect(edited).not.toBe(src);await field(p,'source').fill(edited);return edited;}
function readRows(text){
 return [...text.matchAll(/^(\d+) (New|Practised) (Recall|Explain) ([01]) (.*?) cell count (\d+) mean (-?\d+(?:\.\d+)?)$/gm)]
  .map(m=>({step:+m[1],c:contexts.indexOf(m[2]),a:actions.indexOf(m[3]),reward:+m[4],reason:m[5],count:+m[6],mean:+m[7]}));
}
function verifyReport(text,n){
 const rows=readRows(text);expect(rows).toHaveLength(n);
 const counts=matrix(),sums=matrix();let total=0,regret=0;
 for(const [i,r] of rows.entries()){
  expect(r.step).toBe(i+1);expect(r.c).toBeGreaterThanOrEqual(0);expect(r.a).toBeGreaterThanOrEqual(0);
  if(i<first8contexts.length){expect(r.c).toBe(first8contexts[i]);const rate=r.a===1-r.c?.75:.25;expect(r.reward).toBe(Number(first8draws[i]<rate));}
  counts[r.c][r.a]++;sums[r.c][r.a]+=r.reward;total+=r.reward;regret+=r.a===1-r.c?0:.5;
  expect(r.count).toBe(counts[r.c][r.a]);close(r.mean,sums[r.c][r.a]/counts[r.c][r.a]);
 }
 const read=(name,text)=>{const m=text.match(new RegExp('^'+name+' n (\\d+) mean (unknown|-?\\d+(?:\\.\\d+)?)$','m'));expect(m).not.toBeNull();return m;};
 for(const [c,name] of contexts.entries())for(const [a,activity] of actions.entries()){
  const m=read(name+' '+activity,text),n=counts[c][a];expect(+m[1]).toBe(n);
  if(n)close(m[2],sums[c][a]/n);else expect(m[2]).toBe('unknown');
 }
 for(const [a,activity] of actions.entries()){
  const m=read('Pooled '+activity,text),n=counts[0][a]+counts[1][a];expect(+m[1]).toBe(n);
  if(n)close(m[2],(sums[0][a]+sums[1][a])/n);else expect(m[2]).toBe('unknown');
 }
 const totals=text.match(/^Total reward (\d+) Expected regret \(oracle\) (-?\d+(?:\.\d+)?)$/m);expect(totals).not.toBeNull();expect(+totals[1]).toBe(total);expect(+totals[2]).toBe(regret);
 return {rows,counts,sums,total,regret};
}

test('actual Python contextual observed choices and same-seed edit change only the selected cell, not hidden feedback',async({page})=>{
 test.setTimeout(240_000);await open(page,'choose-with-context');
 const first=verifyReport(await run(page),2);
 expect(first.rows.map(r=>r.c)).toEqual([1,0]);expect(first.rows.map(r=>r.a)).toEqual([0,1]);expect(first.counts).toEqual([[0,1],[1,0]]);
 const edited=await change(page,'ACTIONS = [0, 1]','ACTIONS = [0, 0]'),changed=verifyReport(await run(page),2);
 expect(changed.rows.map(r=>r.c)).toEqual(first.rows.map(r=>r.c));expect(changed.rows[0]).toEqual(first.rows[0]);
 expect(changed.counts).toEqual([[1,0],[1,0]]);expect(changed.regret).toBe(.5);
 // The contextual native inspector remains an actual optional model with
 // its original preset and independent storage, not a Python output image.
 await page.getByRole('link',{name:'Open the native visual inspector',exact:true}).click();
 await expect(page).toHaveURL(/\/inspectors\/choose-with-context\/$/);
 await expect(page.locator('#experiment')).toHaveAttribute('data-lab-id','choose-with-context');
 await expect(page.locator('#experiment')).toHaveAttribute('data-environment','context-study-v1');
 await expect(button(page,'Prepare experiment')).toBeEnabled();
 await button(page,'Prepare experiment').click();await expect(button(page,'Step')).toBeEnabled();
 await expect(page.locator('#timeline tbody tr')).toHaveCount(0);
 await button(page,'Step').click();await expect(page.locator('#timeline tbody tr')).toHaveCount(1);
 await page.getByRole('link',{name:'Return to the Python lesson',exact:true}).click();
 await expect(field(page,'source')).toHaveValue(edited);await expect(field(page,'output')).toHaveText('');
});

const holdoutFixture={
 '00':[[19,9],[13,11],[18,12],[18,12]],
 '01':[[14,20],[7,20],[11,20],[11,20]],
 '10':[[29,0],[26,0],[21,0],[31,0]],
 '11':[[24,11],[20,9],[14,8],[24,8]]
};
function onlineFrozen(text){
 const [initial,tail]=text.split('Online comparisons: learning continues; matched seeds and budgets');expect(tail).toBeDefined();
 const [pooledPart,contextPart]=initial.split('\nContextual\n');const pool=verifyReport(pooledPart.split('\nPooled\n')[1],2),context=verifyReport(contextPart,2);
 expect(pool.rows.map(r=>r.c)).toEqual([1,0]);expect(context.rows.map(r=>r.c)).toEqual([1,0]);
 expect(pool.rows.map(r=>r.a)).toEqual([0,1]);expect(context.rows.map(r=>r.a)).toEqual([0,0]);
 const [online,held]=tail.split('Frozen evaluation: train seed 13 holdout [73, 74, 75, 76]');expect(held).toBeDefined();
 const report={},holdout={},maps={};
 for(const method of ['Fixed','Uniform','Pooled','Contextual']){
  const rows=[...online.matchAll(new RegExp('^'+method+' (\\d+) reward (\\d+) regret (-?\\d+(?:\\.\\d+)?) counts (\\[\\[[^\\n]*?\\]\\])$','gm'))].map(m=>({seed:+m[1],reward:+m[2],regret:+m[3],counts:value(m[4])}));
  expect(rows.map(r=>r.seed)).toEqual([13,14,15,16]);
  for(const [i,r] of rows.entries()){
   expect(r.counts.map(sum)).toEqual(contextTotals[i]);expect(sum(r.counts.flat())).toBe(40);
   expect(r.regret).toBe(.5*(r.counts[0][0]+r.counts[1][1]));
   expect(r.reward).toBeGreaterThanOrEqual(0);expect(r.reward).toBeLessThanOrEqual(40);
  }
  const m=online.match(new RegExp('^'+method+' mean reward/regret (-?\\d+(?:\\.\\d+)?) (-?\\d+(?:\\.\\d+)?)$','m'));expect(m).not.toBeNull();
  close(m[1],mean(rows.map(r=>r.reward)));close(m[2],mean(rows.map(r=>r.regret)));report[method]=rows;
  const outcomes=[...held.matchAll(new RegExp('^'+method+' (\\d+) holdout reward (\\d+) regret (-?\\d+(?:\\.\\d+)?)$','gm'))].map(m=>({seed:+m[1],reward:+m[2],regret:+m[3]}));
  expect(outcomes.map(r=>r.seed)).toEqual([73,74,75,76]);expect(outcomes.every(r=>!rows.some(t=>t.seed===r.seed))).toBe(true);
  const summary=held.match(new RegExp('^'+method+' holdout mean/min/max reward (-?\\d+(?:\\.\\d+)?) (\\d+) (\\d+)$','m'));expect(summary).not.toBeNull();
  const rewards=outcomes.map(r=>r.reward);close(summary[1],mean(rewards));expect(+summary[2]).toBe(Math.min(...rewards));expect(+summary[3]).toBe(Math.max(...rewards));holdout[method]=outcomes;
  if(['Pooled','Contextual'].includes(method)){
   const fit=held.match(new RegExp('^'+method+' fitted New/Practised action map \\(([01]), ([01])\\) training counts (\\[\\[[^\\n]*?\\]\\])$','m'));expect(fit).not.toBeNull();
   maps[method]=fit[1]+fit[2];expect(value(fit[3])).toEqual(rows[0].counts);
   expect(outcomes.map(r=>[r.reward,r.regret])).toEqual(holdoutFixture[maps[method]]);
  }
 }
 expect(holdout.Fixed.map(r=>[r.reward,r.regret])).toEqual(holdoutFixture['00']);
 expect(text).toContain('Frozen evaluation left training counts and rewards unchanged.');
 return {report,holdout,maps};
}

test('actual Python pooled versus contextual estimates use matched budgets and separately frozen holdout maps',async({page})=>{
 test.setTimeout(360_000);await open(page,'separate-context-estimates');
 const first=onlineFrozen(await run(page));
 await change(page,'EPSILON = .2','EPSILON = 0.0');
 const shifted=onlineFrozen(await run(page));
 expect(shifted.report.Fixed).toEqual(first.report.Fixed);expect(shifted.report.Uniform).toEqual(first.report.Uniform);
 expect(shifted.holdout.Fixed).toEqual(first.holdout.Fixed);expect(shifted.holdout.Uniform).toEqual(first.holdout.Uniform);
 expect(shifted.report.Contextual).not.toEqual(first.report.Contextual);
});

function logReport(text,n){
 const [first,second]=text.split('\nUniform\n'),selective=verifyReport(first,n),uniform=verifyReport(second,n);
 expect(selective.rows.map(r=>r.c)).toEqual(uniform.rows.map(r=>r.c));
 expect(selective.rows.every(r=>r.a===1-r.c)).toBe(true);
 for(const [part,record] of [[first,selective],[second,uniform]])for(const [a,activity] of actions.entries()){
  const missing=contexts.filter((_,c)=>record.counts[c][a]===0);
  const actual=part.match(new RegExp('^Always '+activity+' missing context cells: (\\[[^\\n]*?\\])$','m'));
  expect(actual).not.toBeNull();expect(value(actual[1])).toEqual(missing);
 }
 expect(text).toContain('No observed sample means were calculated for empty cells.');
 return {selective,uniform};
}
test('actual Python selective and uniform longer logs preserve unknown counterfactual cells and same-seed prefix',async({page})=>{
 test.setTimeout(360_000);await open(page,'feedback-is-not-counterfactual');
 const small=logReport(await run(page),8);
 await change(page,'DECISIONS = 8','DECISIONS = 40');
 const large=logReport(await run(page),40);
 for(const method of ['selective','uniform']){
  expect(large[method].rows.slice(0,8)).toEqual(small[method].rows);
  expect(large[method].counts.map(sum)).toEqual(contextTotals[0]);
 }
 expect(large.selective.counts).toEqual([[0,19],[21,0]]);
 expect(large.uniform.counts.flat().every(n=>n>0)).toBe(true);
});
