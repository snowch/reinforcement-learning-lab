import {test,expect} from '@playwright/test';
import {open,run,exercise,edit,close,pyValue,sum,mean} from './python-opening-helpers.mjs';
import {taxiEpisode,taxiGoal,lakeEpisode,lakeDirect,lakeStep} from './python-opening-models.mjs';

function returnsReport(text,actions,limit){
 const rows=[...text.matchAll(/^(\d+) action (\d) -> (\d+) reward (-?\d+) terminal (True|False) cutoff (True|False)$/gm)].map(m=>({state:+m[1],action:+m[2],next:+m[3],reward:+m[4],terminal:m[5]==='True',cutoff:m[6]==='True'}));
 expect(rows).toEqual(taxiEpisode(actions,limit));
 const summary=text.match(/Actual Gym rewards: (\[[^\n]+?\]) undiscounted return: (-?\d+)/);
 expect(summary).not.toBeNull();const rewards=rows.map(r=>r.reward);expect(pyValue(summary[1])).toEqual(rewards);expect(+summary[2]).toBe(sum(rewards));
 return {rows,total:sum(rewards)};
}
test('actual Python Taxi return includes all costs and arrival; cutoff includes only executed rewards',async({page})=>{
 test.setTimeout(240000);await open(page,'add-up-feedback');
 const first=returnsReport(await run(page),taxiGoal,12);
 expect(first.total).toBe(11);expect(first.rows.at(-1)).toMatchObject({reward:20,terminal:true,cutoff:false});
 await exercise(page);await edit(page,'ACTIONS = [0,3,0,0,4,1,1,1,1,5]','ACTIONS = [5]*12');
 const illegal=returnsReport(await run(page),Array(12).fill(5),12);
 expect(illegal.total).toBe(-120);expect(illegal.rows.at(-1)).toMatchObject({next:128,reward:-10,terminal:false,cutoff:true});
});
function discountReport(text,rewards,gammas){
 const recorded=text.match(/Actual recorded Gym rewards: (\[[^\n]+\])/);
 expect(pyValue(recorded[1])).toEqual(rewards);
 expect(+text.match(/Undiscounted return: (-?\d+)/)[1]).toBe(sum(rewards));
 const rows=[...text.matchAll(/^gamma ([\d.]+) weights (\[[^\n]+?\]) contributions (\[[^\n]+?\]) discounted return (-?[\d.e+-]+)$/gm)];
 expect(rows.map(m=>+m[1])).toEqual(gammas);
 return rows.map(m=>{
  const g=+m[1],weights=rewards.map((_,i)=>g**i),terms=rewards.map((r,i)=>r*weights[i]||0);
  expect(pyValue(m[2])).toEqual(weights);expect(pyValue(m[3])).toEqual(terms);close(m[4],sum(terms),10);return +m[4];
 });
}
test('actual Python discount weights one recorded Taxi reward sequence, not new simulated rewards',async({page})=>{
 test.setTimeout(360000);await open(page,'give-later-rewards-weight');
 const rewards=taxiEpisode(taxiGoal).map(r=>r.reward);
 expect(discountReport(await run(page),rewards,[0,.5,1])).toEqual([-1,-1.95703125,11]);
 await exercise(page);await edit(page,'GAMMAS = [0,.5,1]','GAMMAS = [0,.25,1]');
 expect(discountReport(await run(page),rewards,[0,.25,1])).toEqual([-1,-1.333251953125,11]);
 await edit(page,'DELAY = 0','DELAY = 1');
 const delayed=taxiEpisode([2,...taxiGoal]).map(r=>r.reward);
 expect(delayed).toEqual([-1,...rewards]);
 const changed=discountReport(await run(page),delayed,[0,.25,1]);expect(changed[2]).toBe(10);
});

// Independent PCG64 fixture: for each seed, reset consumes one draw and the
// actual first slippery transition a second. The three equally likely
// outcomes of choosing Right on this tiny map are Down, Right, Up.
const secondDraw=[.26978671,.9504637,.29849114,.23681051,.51132755,.80794079,.34327087,.8972138,.98727684,.28681721,.20768181,.49927786];
function uncertainReport(text,n){
 const rows=[...text.matchAll(/^seed (\d+) next (\d+) reward ([\d.]+) terminal (True|False) cutoff (True|False)$/gm)]
 .map(m=>({seed:+m[1],next:+m[2],reward:+m[3],terminal:m[4]==='True',cutoff:m[5]==='True'}));
 expect(rows.map(r=>r.seed)).toEqual(Array.from({length:n},(_,i)=>i));
 for(const [i,row] of rows.entries()){
  const actualDirection=[1,2,3][Math.floor(secondDraw[i]*3)],expected=lakeStep(0,actualDirection,['SG','FF']);
  expect(row).toEqual({seed:i,...expected,cutoff:true});
 }
 close(text.match(/Expected return \(known model\): ([\d.]+)/)[1],1/3);
 const summary=text.match(/Sample mean: ([\d.]+) range: ([\d.]+) n: (\d+)/);
 const rewards=rows.map(r=>r.reward);close(summary[1],mean(rewards));expect(+summary[2]).toBe(Math.max(...rewards)-Math.min(...rewards));expect(+summary[3]).toBe(n);
 return rows;
}
test('actual Python slippery FrozenLake sample mean differs from known expected return; extending seeds preserves prefix',async({page})=>{
 test.setTimeout(240000);await open(page,'sample-uncertain-feedback');
 const small=uncertainReport(await run(page),5);expect(mean(small.map(r=>r.reward))).toBe(.2);
 await exercise(page);await edit(page,'TRIALS = 5','TRIALS = 12');
 const large=uncertainReport(await run(page),12);expect(large.slice(0,5)).toEqual(small);expect(mean(large.map(r=>r.reward))).toBe(.25);
 // At seed 4, arriving on the exact cap sets BOTH Gymnasium flags.
 expect(large[4]).toMatchObject({next:1,reward:1,terminal:true,cutoff:true});
});

// Standard Python Random(seed+100000) independent first eight action fixtures,
// not collected from course source or UI.
const randomActions={
 1:[2,1,3,1,3,3,2,1],2:[3,2,0,1,2,1,2,1],3:[2,1,0,0,0,1,0,1],4:[0,2,0,2,1,1,0,2],
};
function comparisonReport(text,limit){
 const rows=[...text.matchAll(/^(Direct|Random) seed (\d+) return ([\d.]+) decisions (\d+) arrived (True|False) terminal (True|False) cutoff (True|False)$/gm)]
 .map(m=>({policy:m[1],seed:+m[2],reward:+m[3],decisions:+m[4],arrived:m[5]==='True',terminal:m[6]==='True',cutoff:m[7]==='True'}));
 expect(rows).toHaveLength(8);const records={};
 for(const policy of ['Direct','Random']){
  const batch=rows.filter(r=>r.policy===policy);expect(batch.map(r=>r.seed)).toEqual([1,2,3,4]);
  for(const row of batch){
   const actions=policy==='Direct'?lakeDirect:randomActions[row.seed];
   const route=lakeEpisode(actions,limit),reward=sum(route.map(r=>r.reward)),last=route.at(-1);
   expect(row).toEqual({policy,seed:row.seed,reward,decisions:route.length,arrived:reward===1,terminal:last.terminal,cutoff:last.cutoff});
  }
  const summary=text.match(new RegExp('^'+policy+' arrivals (\\d+) mean/min/max ([\\d.]+) ([\\d.]+) ([\\d.]+)$','m'));
  const rewards=batch.map(r=>r.reward);
  expect(+summary[1]).toBe(batch.filter(r=>r.arrived).length);close(summary[2],mean(rewards));expect(+summary[3]).toBe(Math.min(...rewards));expect(+summary[4]).toBe(Math.max(...rewards));records[policy]=batch;
 }
 return records;
}
test('actual Python matched route comparison preserves same seeds and budget, and shortened cap changes arrivals',async({page})=>{
 test.setTimeout(240000);await open(page,'compare-many-trips');
 const longer=comparisonReport(await run(page),8);
 expect(longer.Direct.every(r=>r.arrived&&r.terminal&&!r.cutoff)).toBe(true);
 expect(longer.Random.every(r=>!r.arrived&&r.terminal&&!r.cutoff)).toBe(true);
 await exercise(page);await edit(page,'LIMIT = 8','LIMIT = 4');
 const shorter=comparisonReport(await run(page),4);expect(shorter.Direct.every(r=>!r.arrived&&!r.terminal&&r.cutoff)).toBe(true);
 expect(shorter.Random.some(r=>r.terminal&&!r.cutoff)).toBe(true);expect(shorter.Random.some(r=>!r.terminal&&r.cutoff)).toBe(true);
});
