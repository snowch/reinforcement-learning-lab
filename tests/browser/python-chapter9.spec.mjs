import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

// Independent fixtures/calculations for the actual printed results. The tests
// do not import the learner's models, source helpers or any renderer.
const field=(page,id)=>page.locator('#python-'+id);
const button=(page,name)=>page.getByRole('button',{name,exact:true});
const sequence=(start,n)=>Array.from({length:n},(_,index)=>start+index);
const sum=values=>values.reduce((a,b)=>a+b,0);
const mean=values=>sum(values)/values.length;
const close=(actual,expected)=>expect(actual).toBeCloseTo(expected,4);
const booleans=text=>text==='True';
const numeric='(-?\\d+(?:\\.\\d+)?)';
const routeRow=new RegExp('^(\\d+) '+numeric+' '+numeric+' (\\d+) (True|False) (True|False)$');
const routeHeader=' seed | total | discounted | decisions | terminal | cutoff';

async function open(page,slug){
  await page.goto('lessons/'+slug+'/');
  await expect(button(page,'Run code')).toBeEnabled({timeout:30000});
  await expect(field(page,'output')).toHaveText('');
  await expect(field(page,'source')).toBeEditable();
  expect(await page.locator('#experiment').count()).toBe(0);
  const source=await field(page,'source').inputValue();
  expect(source).toContain('import gymnasium as gym');
  expect(source).toContain('import numpy as np');
  return source;
}
async function run(page,{failed=false}={}){
  await button(page,'Run code').click();
  await expect(field(page,'status')).toContainText(failed?/Run failed/:/Run complete/,{timeout:180000});
  const text=await field(page,'output').textContent();
  expect(text).not.toContain('Output limit reached');
  return text;
}
async function editExercise(page,from,to){
  await field(page,'draft').selectOption('exercise');
  const source=await field(page,'source').inputValue();
  expect(source).toContain(from);
  const changed=source.replace(from,to);
  expect(changed).not.toBe(source);
  await field(page,'source').fill(changed);
  return changed;
}
function line(output,prefix){
  const found=output.split('\n').find(value=>value.startsWith(prefix));
  expect(found,prefix).toBeDefined();
  return found;
}
function numbersAfter(output,prefix){
  return line(output,prefix).slice(prefix.length).trim().split(/\s+/).map(Number);
}
function assertDisjoint(...lists){
  for(let i=0;i<lists.length;i++)for(let j=i+1;j<lists.length;j++){
    expect(lists[i].filter(value=>lists[j].includes(value))).toEqual([]);
  }
}

// Independently enumerate all complete paths in the stated route. The
// failed crossing and the Junction detour are distinct three-action paths.
const pathValues={
  success:{rewards:[-1,4],attempts:1,successes:1},
  failure:{rewards:[-1,-3,4],attempts:1,successes:0},
  depotDetour:{rewards:[-2,4],attempts:0,successes:0},
  junctionDetour:{rewards:[-1,-2,4],attempts:0,successes:0},
};
function expectedPath(name,gamma=.9){
  const {rewards,attempts,successes}=pathValues[name];
  return {total:sum(rewards),discounted:sum(rewards.map((r,t)=>r*gamma**t)),
    steps:rewards.length,terminated:true,truncated:rewards.length===3,attempts,successes};
}
function matchPath(row,names=Object.keys(pathValues)){
  const found=names.map(name=>expectedPath(name)).find(path=>
    row.total===path.total&&row.steps===path.steps&&Math.abs(row.discounted-path.discounted)<.00005&&
    row.terminated===path.terminated&&row.truncated===path.truncated);
  expect(found,'Actual row must follow a complete permitted route: '+JSON.stringify(row)).toBeDefined();
  return found;
}
function routeReport(output,name,seeds,paths){
  const lines=output.split('\n'),index=lines.indexOf(name+routeHeader);
  expect(index).toBeGreaterThanOrEqual(0);
  const rows=[];
  for(let i=index+1; i<lines.length;i++){
    const match=lines[i].match(routeRow);
    if(!match)break;
    const [,seed,total,discounted,steps,terminated,truncated]=match;
    rows.push({seed:+seed,total:+total,discounted:+discounted,steps:+steps,terminated:booleans(terminated),truncated:booleans(truncated)});
  }
  expect(rows.map(row=>row.seed)).toEqual(seeds);
  const evidence=rows.map(row=>matchPath(row,paths));
  const summary=lines[index+1+rows.length].match(/^mean\/min\/max discounted: (.+)$/);
  expect(summary).not.toBeNull();
  const values=rows.map(row=>row.discounted),reported=summary[1].split(/\s+/).map(Number);
  expect(reported).toHaveLength(3);
  [mean(values),Math.min(...values),Math.max(...values)].forEach((expected,i)=>close(reported[i],expected));
  const counts=lines[index+2+rows.length].match(/^crossing attempts\/successes: (\d+) (\d+)$/);
  expect(counts).not.toBeNull();
  expect(counts.slice(1).map(Number)).toEqual([sum(evidence.map(path=>path.attempts)),sum(evidence.map(path=>path.successes))]);
  return {rows,mean:mean(values)};
}
function baselineRun(output,crossing){
  const seeds=sequence(73,8);
  const forward=routeReport(output,'Always Forward',seeds,['success','failure']);
  const detour=routeReport(output,'Detour at Depot',seeds,['depotDetour']);
  const uniform=routeReport(output,'Uniform legal',seeds,Object.keys(pathValues));
  const exact={
    'Always Forward':crossing*expectedPath('success').discounted+(1-crossing)*expectedPath('failure').discounted,
    'Detour at Depot':expectedPath('depotDetour').discounted,
    'Detour at Junction':expectedPath('junctionDetour').discounted,
  };
  const expectedLine=line(output,'Model expectations (not trial observations):');
  const observed=Object.fromEntries([...expectedLine.matchAll(/'([^']+)': (-?\d+(?:\.\d+)?)/g)].map(match=>[match[1],Number(match[2])]));
  expect(Object.keys(observed)).toEqual(Object.keys(exact));
  for(const name of Object.keys(exact))close(observed[name],exact[name]);
  const best=Object.keys(exact).sort((a,b)=>exact[b]-exact[a])[0];
  expect(line(output,'Known-model planner chooses:')).toBe('Known-model planner chooses: '+best);
  return {forward,detour,uniform,best};
}

test('real baseline outputs use matched seeds and distinguish sampled returns from model planning',async({page})=>{
  test.setTimeout(360000);
  await open(page,'choose-a-fair-baseline');
  const starter=baselineRun(await run(page),.75);
  close(starter.forward.mean,1.835);close(starter.detour.mean,1.6);close(starter.uniform.mean,1.705);
  expect(starter.best).toBe('Always Forward');
  await editExercise(page,'CROSSING = 0.75','CROSSING = 0.25');
  const changed=baselineRun(await run(page),.25);
  close(changed.forward.mean,.6875);close(changed.uniform.mean,.94);
  expect(changed.detour.rows).toEqual(starter.detour.rows);
  expect(changed.best).toBe('Detour at Depot');
});

function trainingReport(output,crossing){
  const training=JSON.parse(line(output,'Training seeds ').slice('Training seeds '.length));
  const validation=JSON.parse(line(output,'Validation: checkpoint selection uses these seeds only ').slice('Validation: checkpoint selection uses these seeds only '.length));
  expect(training).toEqual(sequence(16,40));
  expect(validation).toEqual(sequence(190,8));
  const table=output.split('Training curve: episode, cumulative decisions, return, discounted\n')[1].split('Validation:')[0];
  const curve=[...table.matchAll(new RegExp('^(\\d+) (\\d+) '+numeric+' '+numeric+'$','gm'))].map(m=>({episode:+m[1],decisions:+m[2],total:+m[3],discounted:+m[4]}));
  expect(curve.map(row=>row.episode)).toEqual(sequence(1,40));
  let decisions=0;
  for(const row of curve){
    const steps=row.decisions-decisions;
    matchPath({...row,steps,terminated:true,truncated:steps===3});
    decisions=row.decisions;
  }
  expect(decisions).toBe(92);
  const candidates=[...output.matchAll(/^(\d+) \((\d+), (\d+), (\d+)\) (-?\d+(?:\.\d+)?)$/gm)].map(m=>({checkpoint:+m[1],policy:m.slice(2,5).map(Number),mean:+m[5]}));
  expect(candidates.map(c=>c.checkpoint)).toEqual([5,20,40]);
  const select=line(output,'Selected checkpoint and frozen map:').match(/: (\d+) \((\d+), (\d+), (\d+)\)$/);
  expect(select).not.toBeNull();
  const best=[...candidates].sort((a,b)=>b.mean-a.mean||a.checkpoint-b.checkpoint)[0];
  expect(+select[1]).toBe(best.checkpoint);
  expect(select.slice(2).map(Number)).toEqual(best.policy);
  expect(best.checkpoint).toBe(5);
  expect(best.policy).toEqual([0,0,0]);
  const holdout=sequence(73,8);assertDisjoint(training,validation,holdout);
  const frozen=routeReport(output,'Frozen test policy',holdout,['success','failure']);
  const forward=routeReport(output,'Always Forward',holdout,['success','failure']);
  const detour=routeReport(output,'Detour at Depot',holdout,['depotDetour']);
  expect(frozen.rows).toEqual(forward.rows);
  expect(output).toContain('Training Q and visits unchanged by evaluation.');
  expect(line(output,'Final holdout crossing chance')).toBe('Final holdout crossing chance '+crossing);
  return {training,validation,curve,candidates,best,frozen,detour,preHoldout:output.split('Final holdout crossing chance')[0]};
}

test('actual training/validation choose a frozen checkpoint before disjoint holdout; holdout-only shift changes no training evidence',async({page})=>{
  test.setTimeout(360000);
  await open(page,'train-then-evaluate');
  const original=trainingReport(await run(page),.75);
  close(original.frozen.mean,1.835);
  await editExercise(page,'HOLDOUT_CROSSING = 0.75','HOLDOUT_CROSSING = 0.25');
  const shifted=trainingReport(await run(page),.25);
  expect(shifted.preHoldout).toBe(original.preHoldout);
  expect(shifted.detour.rows).toEqual(original.detour.rows);
  close(shifted.frozen.mean,.6875);
});

function pairedReport(output,n){
  const pairs=[...output.matchAll(new RegExp('^(\\d+) '+numeric+' '+numeric+' '+numeric+'$','gm'))].map(m=>({seed:+m[1],forward:+m[2],detour:+m[3],difference:+m[4]}));
  expect(pairs.map(pair=>pair.seed)).toEqual(sequence(73,n));
  for(const pair of pairs){
    close(pair.detour,1.6);
    expect([2.6,-.46]).toContain(pair.forward);
    close(pair.difference,pair.forward-pair.detour);
  }
  const differences=pairs.map(pair=>pair.forward-pair.detour);
  const average=mean(differences),sd=Math.sqrt(sum(differences.map(d=>(d-average)**2))/(n-1));
  const counts=[differences.filter(d=>d>0).length,differences.filter(d=>d===0).length,differences.filter(d=>d<0).length];
  close(numbersAfter(output,'paired mean difference:')[0],average);
  const [min,max]=numbersAfter(output,'observed min/max:');close(min,Math.min(...differences));close(max,Math.max(...differences));
  close(numbersAfter(output,'sample SD (spread, not a confidence interval):')[0],sd);
  expect(numbersAfter(output,'wins/ties/losses:')).toEqual(counts);
  const calibration=line(output,'supplied chance:').match(/supplied chance: (\S+) observed success frequency: (\S+) successes\/attempts: (\d+) (\d+)/);
  expect(calibration).not.toBeNull();
  const successes=pairs.filter(pair=>pair.forward===2.6).length;
  close(+calibration[1],.75);close(+calibration[2],successes/n);
  expect(calibration.slice(3).map(Number)).toEqual([successes,n]);
  return {pairs,average,sd,counts,successes};
}

test('actual paired observations independently reproduce effect, range, sample SD, wins and crossing frequency',async({page})=>{
  test.setTimeout(360000);
  await open(page,'measure-variation-and-effects');
  const small=pairedReport(await run(page),4);
  expect(small.pairs.map(pair=>pair.difference)).toEqual([1,1,1,-2.06]);
  close(small.average,.235);close(small.sd,1.53);
  await editExercise(page,'TRIALS = 4','TRIALS = 12');
  const larger=pairedReport(await run(page),12);
  expect(larger.pairs.slice(0,4)).toEqual(small.pairs);
  close(larger.average,-.02);close(larger.sd,1.50663985);
  expect(larger.counts).toEqual([8,0,4]);
  expect(larger.successes).toBe(8);
});

function validateAblation(output,{bad=false}={}){
  const manifest=JSON.parse(line(output,'Experiment manifest: ').slice('Experiment manifest: '.length));
  expect(manifest).toMatchObject({model:'detour-v1',training_seed:16,decision_budget:48,max_episodes:48,limit:3,crossing:.75,gamma:.9,alpha:.5,holdout_seeds:sequence(73,8),
    legal_mask:[[true,true],[true,true],[true,false],[false,false]]});
  expect(output).toContain('Repeat with declared settings matches all recorded results.');
  const [full,removed]=[manifest.results.full,manifest.results['no continuation']];
  for(const result of [full,removed]){
    expect(result.curve.length).toBeGreaterThan(0);
    expect(result.curve.map(row=>row.episode)).toEqual(sequence(1,result.curve.length));
    expect(result.curve.map(row=>row.seed)).toEqual(sequence(manifest.training_seed,result.curve.length));
    assertDisjoint(result.curve.map(row=>row.seed),manifest.holdout_seeds);
    expect(result.curve.at(-1)).toMatchObject({decisions:48,budget_stop:true});
    expect(result.curve.filter(row=>row.budget_stop)).toHaveLength(1);
    let decisions=0;
    for(const row of result.curve){
      const steps=row.decisions-decisions;
      expect(steps).toBeGreaterThan(0);expect(steps).toBeLessThanOrEqual(manifest.limit);
      if(row.terminated)matchPath({...row,steps});
      else expect(row.truncated||row.budget_stop).toBeTruthy();
      decisions=row.decisions;
    }
    expect(decisions).toBe(48);
    expect(result.q).toHaveLength(4);expect(result.visits).toHaveLength(4);
    expect(sum(result.visits.flat())).toBe(48);
    const greedy=[];
    for(let state=0;state<4;state++){
      expect(result.q[state]).toHaveLength(2);expect(result.visits[state]).toHaveLength(2);
      const legal=manifest.legal_mask[state];
      for(let action=0;action<2;action++){
        expect(Number.isFinite(result.q[state][action])).toBeTruthy();
        expect(Number.isInteger(result.visits[state][action])).toBeTruthy();
        expect(result.visits[state][action]).toBeGreaterThanOrEqual(0);
        if(!legal[action]){
          expect(result.visits[state][action]).toBe(0);expect(result.q[state][action]).toBe(0);
        }
      }
      const allowed=[0,1].filter(action=>legal[action]);
      if(allowed.length)greedy.push(allowed.reduce((best,action)=>result.q[state][action]>result.q[state][best]?action:best,allowed[0]));
    }
    expect(result.policy).toEqual(greedy);
    expect(result.holdout.map(row=>row.seed)).toEqual(manifest.holdout_seeds);
    for(const row of result.holdout){
      const path=matchPath(row,['success','failure']);
      expect(row.attempts).toBe(path.attempts);expect(row.successes).toBe(path.successes);
    }
  }
  const fixture=numbersAfter(output,'fixture Q updates:');
  const old=.5,alpha=.5,reward=-1,gamma=.9,continuation=3;
  close(fixture[0],old+alpha*(reward+gamma*continuation-old));
  close(fixture[1],old+alpha*(reward+(bad?gamma*continuation:0)-old));
  if(bad)expect(full.q).toEqual(removed.q);
  else {
    expect(full.q).not.toEqual(removed.q);
    expect(full.policy).toEqual([0,0,0]);expect(removed.policy).toEqual(full.policy);
    expect(full.holdout).toEqual(removed.holdout);
    expect(full.curve).toHaveLength(20);expect(removed.curve).toHaveLength(20);
  }
  return manifest;
}

test('actual ablation compares equal decision budgets and different Q tables; repair learner update and export executed experiment',async({page})=>{
  test.setTimeout(480000);
  await open(page,'ablate-and-reproduce');
  const original=validateAblation(await run(page));
  await field(page,'draft').selectOption('exercise');
  const incorrect=await field(page,'source').inputValue();
  const wrong=await run(page,{failed:true});validateAblation(wrong,{bad:true});
  expect(wrong).toContain('AssertionError');expect(wrong).toContain('Remove the continuation in the ablation.');
  const repaired=incorrect.replace('return reward if terminated else reward + gamma * next_max  # TODO: remove continuation','return reward');
  expect(repaired).not.toBe(incorrect);
  await field(page,'source').fill(repaired);
  const corrected=await run(page);const manifest=validateAblation(corrected);
  expect(manifest).toEqual(original);
  await page.getByText('Source and run details',{exact:true}).click();
  const pending=page.waitForEvent('download');await button(page,'Download run').click();
  const archive=JSON.parse(await readFile(await(await pending).path(),'utf8'));
  expect(archive).toMatchObject({schemaVersion:1,kind:'python-run',activity:'ablate-and-reproduce',profile:'gymnasium',draft:'exercise',
    source:repaired,stopReason:'complete',executionStarted:true,output:corrected,outputLimitReached:false});
  expect(archive.runtime.gymnasium).toBe(manifest.gymnasium);
  expect(archive.runtime.numpy).toBe(manifest.numpy);
});

function logReport(output,name){
  const raw=output.split(name+' decision | context | activity | observed feedback\n')[1];
  expect(raw).toBeDefined();
  const section=name==='Selective'?raw.split('Uniform decision |')[0]:raw;
  const rows=[...section.matchAll(/^(\d+) (New|Practised) (Recall|Explain) ([01])$/gm)].map(m=>({step:+m[1],context:m[2],action:m[3],reward:+m[4]}));
  expect(rows.map(row=>row.step)).toEqual(sequence(1,16));
  const contexts=['New','Practised'],actions=['Recall','Explain'];
  const counts=[];
  for(const context of contexts){
    const count=[];
    for(const action of actions){
      const observations=rows.filter(r=>r.context===context&&r.action===action);
      count.push(observations.length);
      const report=line(section,context+' '+action+' n ').match(/ n (\d+) mean (unknown|-?\d+(?:\.\d+)?)$/);
      expect(report).not.toBeNull();expect(+report[1]).toBe(observations.length);
      if(!observations.length)expect(report[2]).toBe('unknown');
      else close(+report[2],mean(observations.map(r=>r.reward)));
      const missing=contexts.filter(c=>!rows.some(r=>r.context===c&&r.action===action));
      if(missing.length)expect(line(section,'Always '+action+' unsupported in')).toBe("Always "+action+" unsupported in ["+missing.map(c=>"'"+c+"'").join(', ')+"]");
      else expect(section).toContain('Always '+action+' no empty cell; still need assumptions and evaluation');
    }
    counts.push(count);
  }
  for(const action of actions){
    const observations=rows.filter(r=>r.action===action);
    const report=line(section,'Pooled '+action+' n ').match(/ n (\d+) mean (unknown|-?\d+(?:\.\d+)?)$/);
    expect(report).not.toBeNull();expect(+report[1]).toBe(observations.length);
    if(observations.length)close(+report[2],mean(observations.map(r=>r.reward)));
    else expect(report[2]).toBe('unknown');
  }
  const halves=[mean(rows.slice(0,8).map(r=>r.reward)),mean(rows.slice(8).map(r=>r.reward))];
  close(numbersAfter(section,'First half observed mean')[0],halves[0]);close(numbersAfter(section,'Second half observed mean')[0],halves[1]);
  return {rows,counts,halves};
}
function journalReport(output){
  const selective=logReport(output,'Selective'),uniform=logReport(output,'Uniform');
  expect(selective.counts).toEqual([[0,8],[8,0]]);
  expect(uniform.counts).toEqual([[4,4],[4,4]]);
  expect(selective.rows.map(row=>row.context)).toEqual(uniform.rows.map(row=>row.context));
  expect(selective.rows.every(row=>row.action===(row.context==='New'?'Explain':'Recall'))).toBeTruthy();
  return {selective,uniform};
}

test('actual log rows support chosen-action counts only; recompute unsupported cells, pooled means and time drift',async({page})=>{
  test.setTimeout(360000);
  await open(page,'limits-of-old-logs');
  const stationaryOutput=await run(page);expect(stationaryOutput).toContain('Synthetic model; drift after decision None');
  const stationary=journalReport(stationaryOutput);
  expect(stationary.selective.halves).toEqual([.75,.625]);
  expect(stationary.uniform.halves).toEqual([.625,.5]);
  await editExercise(page,'DRIFT_AFTER = None','DRIFT_AFTER = 8');
  const driftOutput=await run(page);expect(driftOutput).toContain('Synthetic model; drift after decision 8');
  const drift=journalReport(driftOutput);
  expect(drift.selective.halves).toEqual([.75,.375]);
  expect(drift.uniform.halves).toEqual(stationary.uniform.halves);
  for(const policy of ['selective','uniform']){
    expect(drift[policy].rows.map(({step,context,action})=>[step,context,action]))
      .toEqual(stationary[policy].rows.map(({step,context,action})=>[step,context,action]));
    expect(drift[policy].rows.slice(0,8)).toEqual(stationary[policy].rows.slice(0,8));
  }
});
