import {test,expect} from '@playwright/test';
import {open,run,exercise,edit,close,pyValue,sum} from './python-opening-helpers.mjs';
import {taxiEpisode,taxiDecode,lakeEpisode,lakeDirect,frozenMap} from './python-opening-models.mjs';

const taxiNames=['South','North','East','West','Pickup','Dropoff'];
function taxiReport(text,actions,limit){
 expect(text).toContain('Environment: Taxi-v3 Gymnasium: 0.29.1');
 expect(text).toContain('Observation space: Discrete(500) Action space: Discrete(6)');
 const reset=text.match(/Reset observation: (\d+) decoded (\[[^\n]+\])/);
 expect(+reset[1]).toBe(128);expect(pyValue(reset[2])).toEqual(taxiDecode(128));
 const rows=[...text.matchAll(/^Decision (\d+): (\d+) \/ (\w+) \((\d)\) -> (\d+), reward=(-?\d+), terminated=(True|False), truncated=(True|False)\n  Next decoded: (\[[^\n]+\])$/gm)];
 const expected=taxiEpisode(actions,limit);
 expect(rows).toHaveLength(expected.length);
 for(const [i,m] of rows.entries()){
  expect(+m[1]).toBe(i+1);expect(m[3]).toBe(taxiNames[+m[4]]);
  expect({state:+m[2],action:+m[4],next:+m[5],reward:+m[6],terminal:m[7]==='True',cutoff:m[8]==='True'}).toEqual(expected[i]);
  expect(pyValue(m[9])).toEqual(taxiDecode(+m[5]));
 }
 if(!expected.at(-1).terminal&&!expected.at(-1).cutoff)expect(text).toContain('Chosen action list ended; this by itself is not a stopping flag.');
 else expect(text).not.toContain('Chosen action list ended;');
 return expected;
}
test('actual Gymnasium Taxi reset and step expose observation fields, blocked movement and illegal pickup',async({page})=>{
 test.setTimeout(360000);const source=await open(page,'one-delivery-step');expect(source).toContain('gym.make("Taxi-v3"');
 expect(taxiReport(await run(page),[0],4)[0]).toMatchObject({state:128,next:228,reward:-1});
 await exercise(page);await edit(page,'[SOUTH]  # Try [SOUTH, NORTH]','[SOUTH, NORTH]');
 const back=taxiReport(await run(page),[0,1],4);expect(back.at(-1)).toMatchObject({next:128,terminal:false,cutoff:false});
 await edit(page,'ACTIONS = [SOUTH, NORTH]','ACTIONS = [EAST, PICKUP]');await edit(page,'SEED, LIMIT = 2, 4','SEED, LIMIT = 2, 2');
 const illegal=taxiReport(await run(page),[2,4],2);expect(illegal.map(r=>[r.next,r.reward])).toEqual([[128,-1],[128,-10]]);
 expect(illegal.at(-1)).toMatchObject({terminal:false,cutoff:true});
});

const lakeNames=['Left','Down','Right','Up'];
// Independent NumPy PCG64 Discrete(4) fixture at seed 2, used for actual
// environment action_space.sample() with a separately seeded action space.
const randomActions=[3,1,0,1,1,3,1,0,1,2,3,2,3,0,3,0,2,1,0,2];
function frozenReport(text,limit,actions=lakeDirect){
 const parts=text.split('Uniform random reset observation');expect(parts).toHaveLength(2);
 expect(parts[0]).toContain('Route rule reset observation 0 seed 2 limit '+limit);
 expect(parts[1].startsWith(' 0 seed 2 limit '+limit+'\n')).toBe(true);
 const result=[];
 for(const [i,part] of parts.entries()){
  expect(part).toContain(frozenMap.join('\n'));
  const rows=[...part.matchAll(/^  (\d+): (\d+) \/ (\w+) \((\d)\) -> (\d+), reward=([\d.]+), terminated=(True|False), truncated=(True|False)$/gm)];
  const expected=lakeEpisode(i===0?actions:randomActions,limit);
  expect(rows).toHaveLength(expected.length);
  for(const [j,m] of rows.entries()){
   expect(+m[1]).toBe(j+1);expect(m[3]).toBe(lakeNames[+m[4]]);
   expect({state:+m[2],action:+m[4],next:+m[5],reward:+m[6],terminal:m[7]==='True',cutoff:m[8]==='True'}).toEqual(expected[j]);
  }
  const summary=part.match(/(?:Route rule|Uniform random): decisions=(\d+), total=([\d.]+), final=(\d+), terminated=(True|False), truncated=(True|False)/);
  const final=expected.at(-1);
  expect({decisions:+summary[1],total:+summary[2],next:+summary[3],terminal:summary[4]==='True',cutoff:summary[5]==='True'}).toEqual({decisions:expected.length,total:sum(expected.map(r=>r.reward)),next:final.next,terminal:final.terminal,cutoff:final.cutoff});
  result.push(expected);
 }
 return result;
}
test('actual Gymnasium route policy uses deterministic map, real random baseline, hole and dual stopping flags',async({page})=>{
 test.setTimeout(360000);await open(page,'routes-and-policies');
 const initial=frozenReport(await run(page),20);
 expect(initial[0].at(-1)).toMatchObject({next:15,reward:1,terminal:true,cutoff:false});expect(initial[1].at(-1).next).toBe(12);
 await exercise(page);
 const hole=frozenReport(await run(page),20,[1,2]);expect(hole[0].at(-1)).toMatchObject({next:5,reward:0,terminal:true});
 await edit(page,' 4: RIGHT,',' 4: DOWN,');expect(frozenReport(await run(page),20)).toEqual(initial);
 await edit(page,'SEED, LIMIT = 2, 20','SEED, LIMIT = 2, 3');const cutoff=frozenReport(await run(page),3);
 expect(cutoff[0].at(-1)).toMatchObject({next:9,reward:0,terminal:false,cutoff:true});
 await edit(page,'SEED, LIMIT = 2, 3','SEED, LIMIT = 2, 6');const both=frozenReport(await run(page),6);
 expect(both[0].at(-1)).toMatchObject({next:15,reward:1,terminal:true,cutoff:true});
});

// Standard MountainCar physical dynamics independently calculated in JS.
// Seed 2's initial PCG64 uniform(-.6,-.4) draw is specified here; Gymnasium
// yields float32 observations while maintaining an internal double state.
const initialPosition=-.5476775731501367;
const clamp=(value,lo,hi)=>Math.max(lo,Math.min(hi,value));
function mountainEpisode(momentum,limit=200){
 let position=initialPosition,velocity=0;const rows=[];
 for(let i=1;i<=limit;i++){
  const action=momentum&&velocity<=0?0:2;
  velocity=clamp(velocity+(action-1)*.001-.0025*Math.cos(3*position),-.07,.07);
  position=clamp(position+velocity,-1.2,.6);
  if(position===-1.2&&velocity<0)velocity=0;
  const terminal=position>=.5&&velocity>=0,cutoff=i===limit;
  rows.push({decision:i,action,position,velocity,reward:-1,terminal,cutoff});
  if(terminal||cutoff)break;
 }
 return rows;
}
const carNames=['Left','Neutral','Right'];
function mountainReport(text,{momentum=true,limit=200}={}){
 expect(text).toContain('Environment: MountainCar-v0, Gymnasium: 0.29.1');expect(text).toContain('Matched seed 2 limit '+limit);
 const parts=text.split('Momentum rule: initial position=');expect(parts).toHaveLength(2);const reports=[];
 for(const [i,part] of parts.entries()){
  const initial=part.match(i===0?/Always right: initial position=(-?[\d.]+), velocity=(-?[\d.]+)/:/^(-?[\d.]+), velocity=(-?[\d.]+)/);
  close(initial[1],initialPosition);close(initial[2],0);
  const expected=mountainEpisode(i===1&&momentum,limit);
  const rows=[...part.matchAll(/^  (\d+): (\w+) \((\d)\) -> position=(-?[\d.]+), velocity=(-?[\d.]+), reward=(-?[\d.]+), terminated=(True|False), truncated=(True|False)$/gm)];
  expect(rows.map(m=>+m[1])).toEqual([...new Set([1,2,3,expected.length].filter(n=>n<=expected.length))]);
  for(const m of rows){
   const e=expected[+m[1]-1];expect(m[2]).toBe(carNames[e.action]);expect(+m[3]).toBe(e.action);
   close(m[4],e.position);close(m[5],e.velocity);expect(+m[6]).toBe(e.reward);expect(m[7]==='True').toBe(e.terminal);expect(m[8]==='True').toBe(e.cutoff);
  }
  const final=expected.at(-1),summary=part.match(/(?:Always right|Momentum rule): decisions=(\d+), total=(-?[\d.]+), terminated=(True|False), truncated=(True|False)/);
  expect({decisions:+summary[1],total:+summary[2],terminal:summary[3]==='True',cutoff:summary[4]==='True'}).toEqual({decisions:expected.length,total:-expected.length,terminal:final.terminal,cutoff:final.cutoff});
  reports.push(expected);
 }
 return reports;
}
test('actual Gymnasium MountainCar momentum changes later opportunity; fix real velocity rule against physics',async({page})=>{
 test.setTimeout(360000);await open(page,'save-energy-for-later');
 const defaultOutput=await run(page),initial=mountainReport(defaultOutput);
 expect(defaultOutput).toContain('Velocity-sign rule checks passed.');
 expect(initial[0]).toHaveLength(200);expect(initial[0].at(-1)).toMatchObject({terminal:false,cutoff:true});
 expect(initial[1]).toHaveLength(156);expect(initial[1][0].position).toBeLessThan(initialPosition);expect(initial[1].at(-1)).toMatchObject({terminal:true,cutoff:false});
 await exercise(page);const wrong=mountainReport(await run(page,{failed:true}),{momentum:false});expect(wrong[1]).toEqual(wrong[0]);
 await edit(page,'RIGHT  # TODO: follow the velocity direction','LEFT if velocity <= 0 else RIGHT');
 const repaired=await run(page);expect(mountainReport(repaired)).toEqual(initial);expect(repaired).toContain('Velocity-sign rule checks passed.');
});
