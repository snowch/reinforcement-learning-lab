// Shared bounded worker lifecycle for model-based planning, sampled learning,
// prediction comparisons and frozen control evaluation. No simulation math
// is reproduced in the UI: every displayed result comes from worker messages.
const $=id=>document.getElementById(id);
const activePhases=new Set(['loading','stepping','running','pausing','paused','resuming']);
const fmt=value=>Number.isFinite(value)?Number(value.toPrecision(8)).toString():'—';
const yn=value=>value===null||value===undefined?'—':value?'Yes':'No';
const action=value=>value===0?'Harvest':value===1?'Serve':'—';
const level=value=>value===0?'0 (depleted)':value===1?'1 (available)':value===2?'2 (full)':'—';
const number=id=>$(id).value===''?NaN:Number($(id).value);
const planName=value=>({'value-iteration':'Value iteration','policy-iteration':'Policy iteration'})[value]??value;
const learnName=value=>({'mc-first':'Monte Carlo first visit','mc-every':'Monte Carlo every visit',td0:'TD(0)','mc-control':'Monte Carlo control'})[value]??value;
const policyName=value=>({learned:'Learned MC control',serve:'Serve whenever possible','harvest-serve':'Harvest at 1, Serve at 2'})[value]??value;
const reasonName=value=>({'fixed-policy':'Fixed prediction policy','epsilon-explore':'Random exploration','epsilon-exploit':'Greedy exploitation'})[value]??value;
function cell(tag,value){const el=document.createElement(tag);el.textContent=value??'—';return el;}
function rows(id,values){
  const body=$(id).tBodies[0];body.replaceChildren();
  for(const data of values){
    const row=body.insertRow(),head=cell('th',data[0]);head.scope='row';row.append(head);
    for(const value of data.slice(1))row.append(cell('td',value));
  }
}
function details(id,values){
  const list=$(id);list.replaceChildren();
  for(const [label,value] of values)list.append(cell('dt',label),cell('dd',value));
}
function text(id,value){$(id).textContent=value;}
function download(name,value){
  const url=URL.createObjectURL(new Blob([JSON.stringify(value,null,2)+'\n'],{type:'application/json'}));
  const anchor=document.createElement('a');anchor.href=url;anchor.download=name;
  document.body.append(anchor);anchor.click();anchor.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function settingsEqual(a,b){
  if(!a||!b)return false;
  return Object.keys(b).every(key=>b[key]!==null&&typeof b[key]==='object'?JSON.stringify(a[key])===JSON.stringify(b[key]):a[key]===b[key]);
}
const sharedParams=()=>({harvestProbability:number('harvest-probability'),startLevel:number('energy-start')});
const planConfig=()=>({environment:'energy-mdp-v1',algorithm:$('plan-algorithm').value,gamma:number('plan-gamma'),harvestProbability:sharedParams().harvestProbability,initialPolicy:[number('plan-policy1'),number('plan-policy2')]});
const learnConfig=()=>{
  const algorithm=$('learn-algorithm').value;
  return {environment:'energy-mdp-v1',algorithm,seed:number('learn-seed'),episodes:number('learn-episodes'),horizon:number('learn-horizon'),gamma:number('learn-gamma'),
    alpha:algorithm==='td0'?number('learn-alpha'):0.5,epsilon:algorithm==='mc-control'?number('learn-epsilon'):0.2,...sharedParams()};
};
function predictionConfig(){
  const {seed,...config}=learnConfig();
  const parts=$('prediction-seeds').value.split(',').map(x=>x.trim());
  const seedList=parts.map(x=>/^\d+$/.test(x)?Number(x):NaN);
  return {...config,seedList};
}
const controlConfig=()=>({environment:'energy-mdp-v1',policy:$('control-eval-policy').value,trainSeed:number('control-train-seed'),trainEpisodes:number('control-train-episodes'),trainHorizon:number('control-train-horizon'),epsilon:number('control-train-epsilon'),gamma:number('control-gamma'),evalSeed:number('control-eval-seed'),evalEpisodes:number('control-eval-episodes'),evalHorizon:number('control-eval-horizon'),evalStartLevel:number('control-eval-start'),...sharedParams()});
function planFields(){
  const policy=$('plan-algorithm').value==='policy-iteration';
  $('plan-policy1-field').hidden=!policy;$('plan-policy2-field').hidden=!policy;
}
function learningFields(){
  const method=$('learn-algorithm').value;
  $('learn-alpha-field').hidden=method!=='td0';
  $('learn-epsilon-field').hidden=method!=='mc-control';
}
function planRender(data,stale){
  planFields();
  const first=data?.initial,last=data?.traces.at(-1),config=data?.config;
  text('plan-config',config?`${stale?'Previous planning result — settings changed. ':''}${planName(config.algorithm)} · p=${config.harvestProbability} · gamma=${config.gamma}${config.algorithm==='policy-iteration'?` · initial policy ${config.initialPolicy.map(action).join(', ')}`:''} · tolerance ${first?.tolerance??'—'} · cap ${first?.cap??'—'} sweeps`:'');
  text('plan-sweep',last?.sweep??(first?'0':'—'));text('plan-residual',fmt(last?.residual));text('plan-optimality',fmt(last?.optimalityResidual));text('plan-evaluation-residual',fmt(last?.evaluationResidual));
  const model=data?.model??[],modelRows=[];
  for(const row of model){
    if(!row.actions.length)modelRows.push([level(row.state),'No available action','—','—','—','Yes']);
    for(const a of row.actions)for(const term of a.outcomes)modelRows.push([level(row.state),action(a.action),level(term.nextState),fmt(term.probability),fmt(term.reward),yn(term.nextState===0)]);
  }
  rows('plan-model',modelRows);
  const valueBefore=last?.beforeValues??first?.values,backup=last?.backupValues??first?.values,values=last?.afterValues??first?.values;
  const policyBefore=last?.policyBefore??first?.policy,policyAfter=last?.policyAfter??first?.policy;
  rows('plan-values',values?[0,1,2].map(s=>[level(s),fmt(valueBefore?.[s]),fmt(backup?.[s]),fmt(values[s]),fmt(last?.qValues?.[s]?.[0]),fmt(last?.qValues?.[s]?.[1]),action(policyBefore?.[s]),action(policyAfter?.[s])]):[]);
  text('plan-values-explanation',config?.algorithm==='policy-iteration'?'Backup and displayed after-values are the exact evaluation of Policy before. Policy after is the greedy improvement; it has not been reevaluated until the next step.':'Candidate Q values use the Backup value (old vector). Value after is the maximum candidate, computed synchronously for every level.');
  const terms=[];
  for(const item of last?.backups??[])for(const term of item.terms)terms.push([level(item.state),action(item.action),level(term.nextState),fmt(term.probability),fmt(term.reward),fmt(term.nextValue),fmt(term.weighted),fmt(item.candidate)]);
  rows('plan-backups',terms);
  rows('plan-history',(data?.traces??[]).slice(-12).map(t=>[t.sweep,fmt(t.residual),fmt(t.optimalityResidual),fmt(t.evaluationResidual),t.converged?'Converged':t.capped?'Cap reached':'Continuing']));
}
function unknownEstimate(value,count){return count===null||count===undefined?'—':count>0?fmt(value):`Unknown (estimate ${fmt(value)})`;}
function learnRender(data,stale){
  learningFields();
  const config=data?.config,last=data?.traces.at(-1),snapshot=last?.snapshot??data?.initial?.snapshot,oracle=last?.oracle??data?.initial?.oracle;
  text('learn-config',config?`${stale?'Previous learning result — settings changed. ':''}${learnName(config.algorithm)} · seed ${config.seed} · ${config.episodes} episodes × max ${config.horizon} decisions · start ${config.startLevel} · p=${config.harvestProbability} · gamma=${config.gamma}${config.algorithm==='td0'?` · alpha=${config.alpha}`:config.algorithm==='mc-control'?` · epsilon=${config.epsilon}`:''}`:'');
  text('learn-episode',snapshot?.episode??'—');text('learn-completed',snapshot?.completed??'—');text('learn-truncated',snapshot?.truncated??'—');text('learn-decisions',snapshot?.decisions??'—');
  const t=last?.transition;
  details('learn-inspector',t?[
    ['Episode',t.episode],['Episode seed',t.episodeSeed],['Step',t.step],['Energy before',level(t.state)],['Action',action(t.action)],['Reward',fmt(t.reward)],
    ['Energy after',level(t.nextState)],['Terminated',yn(t.terminated)],['Truncated',yn(t.truncated)],['Decision reason',reasonName(t.reason)]
  ]:[['Transition','No transition yet.']]);
  const control=config?.algorithm==='mc-control';
  rows('learn-values',snapshot?[0,1,2].map(s=>[
    level(s),s===0?'0 (terminal)':control?'—':unknownEstimate(snapshot.values[s],snapshot.valueCounts[s]),s===0?'—':control?'—':snapshot.valueCounts[s],
    s===0||!control?'—':unknownEstimate(snapshot.qValues[s][0],snapshot.qCounts[s][0]),s===0||!control?'—':snapshot.qCounts[s][0],
    s===0||!control?'—':unknownEstimate(snapshot.qValues[s][1],snapshot.qCounts[s][1]),s===0||!control?'—':snapshot.qCounts[s][1],
    action(snapshot.policy[s])
  ]):[]);
  const updates=last?.updates??[];
  text('learn-update-note',updates.length?`${updates.length} actual update(s) from the latest learning step.`:t?.truncated&&config?.algorithm!=='td0'?'Incomplete Monte Carlo episode discarded: no update from an unknown tail.':config?.algorithm==='td0'?'No TD update yet.':'Monte Carlo waits for a naturally complete episode before updating.');
  rows('learn-updates',updates.map(u=>[u.step,level(u.state),action(u.action),fmt(u.oldValue),fmt(u.target),fmt(u.error),fmt(u.alpha),fmt(u.newValue),u.countBefore,u.countAfter,fmt(u.nextValue),yn(u.bootstrapped)]));
  const sameEpisode=[];
  for(let i=(data?.traces.length??0)-1;i>=0&&data.traces[i].transition.episode===t?.episode;i--)sameEpisode.unshift(data.traces[i].transition);
  const trajectory=last?.trajectory??sameEpisode;
  text('learn-trajectory-note',config?.algorithm==='td0'?'TD(0) updates after each sampled transition using the current next-state estimate. This trajectory does not contain a Monte Carlo return-to-go.':last?.trajectory?(t?.truncated?'Incomplete trajectory: return-to-go and eligible Monte Carlo updates are unavailable.':'Naturally complete episode: return-to-go and visit eligibility come from the engine.'):'Current sampled episode; complete-return evidence appears after a naturally complete Monte Carlo episode.');
  rows('learn-trajectory',trajectory.map(row=>[row.step,level(row.state),action(row.action),fmt(row.reward),level(row.nextState),yn(row.terminated),yn(row.truncated),fmt(row.returnToGo),yn(row.eligible)]));
  details('learn-oracle-values',oracle?[
    ['Exact V(0)',fmt(oracle.values[0])],['Exact V(1)',fmt(oracle.values[1])],['Exact V(2)',fmt(oracle.values[2])],['Mean absolute error',fmt(oracle.mae)]
  ]:[['Oracle',control?'Prediction oracle not used for control.':'No prediction prepared yet.']]);
}
function predictionRender(data,stale){
  const c=data?.config,summary=data?.summary;
  text('prediction-config',c?`${stale?'Previous comparison — settings changed. ':''}${learnName(c.algorithm)} · seeds ${c.seedList.join(', ')} · ${c.episodes} episodes × max ${c.horizon} decisions · start ${c.startLevel} · p=${c.harvestProbability} · gamma=${c.gamma}${c.algorithm==='td0'?` · alpha=${c.alpha}`:''}`:'');
  text('prediction-n',data?.rows.length??'—');text('prediction-mean',fmt(summary?.mean));text('prediction-min',fmt(summary?.min));text('prediction-max',fmt(summary?.max));
  rows('prediction-results',(data?.rows??[]).map(r=>[r.seed,unknownEstimate(r.values[1],r.valueCounts[1]),r.valueCounts[1],unknownEstimate(r.values[2],r.valueCounts[2]),r.valueCounts[2],r.completed,r.truncated,r.decisions,fmt(r.mae)]));
}
function controlRender(data,stale){
  const c=data?.config,summary=data?.summary,training=data?.training;
  text('control-eval-config',c?`${stale?'Previous evaluation — settings changed. ':''}${policyName(c.policy)} · training seed ${c.trainSeed}, ${c.trainEpisodes} × ${c.trainHorizon}, start ${c.startLevel} · holdout base ${c.evalSeed}, ${c.evalEpisodes} × ${c.evalHorizon}, start ${c.evalStartLevel} · p=${c.harvestProbability} · gamma=${c.gamma} · epsilon=${c.epsilon}`:'');
  text('control-eval-n',data?.rows.length??'—');text('control-eval-mean',fmt(summary?.mean));text('control-eval-min',fmt(summary?.min));text('control-eval-max',fmt(summary?.max));
  let snapshot=[['Training',data?'Waiting for separate training/setup.':'No evaluation yet.']];
  if(data?.evalSeeds){
    snapshot=training?[
      ['Training completed',training.completed],['Training truncated',training.truncated],['Training decisions',training.decisions],
      ['Level 1 Harvest Q',unknownEstimate(training.qValues[1][0],training.qCounts[1][0])],['Level 1 Serve Q',unknownEstimate(training.qValues[1][1],training.qCounts[1][1])],
      ['Level 1 Harvest updates',training.qCounts[1][0]],['Level 1 Serve updates',training.qCounts[1][1]],
      ['Level 2 Harvest Q',unknownEstimate(training.qValues[2][0],training.qCounts[2][0])],['Level 2 Serve Q',unknownEstimate(training.qValues[2][1],training.qCounts[2][1])],
      ['Level 2 Harvest updates',training.qCounts[2][0]],['Level 2 Serve updates',training.qCounts[2][1]]
    ]:[['Training','None — prepared fixed baseline.']];
    snapshot.push(['Frozen policy at level 1',action(data.policy?.[1])],['Frozen policy at level 2',action(data.policy?.[2])]);
  }
  details('control-eval-training',snapshot);
  rows('control-eval-results',(data?.rows??[]).map(r=>[r.seed,r.steps,fmt(r.totalReward),fmt(r.discountedReturn),yn(r.terminated),yn(r.truncated)]));
}
const routePosition=state=>state===0?'0 (Depot)':state===1?'1 (Junction)':state===2?'2 (Sheltered detour)':state===3?'3 (Goal)':'—';
const routeAction=value=>value===0?'Forward':value===1?'Detour':'—';
const tabName=value=>value==='sarsa'?'SARSA':'Q-learning';
const tabPolicyName=value=>({learned:'Learned',forward:'Always Forward',detour:'Detour at Depot'})[value]??value;
const canonicalSource=algorithm=>`q + alpha * (reward + gamma * ${algorithm==='sarsa'?'nextPolicy':'nextMax'} - q)`;
const defaultSource=(algorithm,draft)=>draft==='exercise'?'q + alpha * (reward - q)':canonicalSource(algorithm);
const newDrafts=()=>Object.fromEntries(['sarsa','q-learning'].map(algorithm=>[algorithm,{starter:defaultSource(algorithm,'starter'),exercise:defaultSource(algorithm,'exercise')}]));
const tabConfig=()=>({environment:'detour-route-v1',algorithm:$('tab-algorithm').value,seed:number('tab-seed'),episodes:number('tab-episodes'),horizon:number('tab-horizon'),gamma:number('tab-gamma'),alpha:number('tab-alpha'),epsilon:number('tab-epsilon'),crossProbability:number('cross-probability'),source:$('tab-source').value});
const fixtureConfig=()=>({source:$('tab-source').value,inputs:{q:number('fixture-q'),reward:number('fixture-reward'),alpha:number('fixture-alpha'),gamma:number('fixture-gamma'),nextMax:number('fixture-next-max'),nextPolicy:number('fixture-next-policy'),terminated:number('fixture-terminated'),truncated:number('fixture-truncated')}});
function tabEvalConfig(){
  const {seed,episodes,horizon,...common}=tabConfig();
  return {...common,policy:$('tab-eval-policy').value,trainSeed:seed,trainEpisodes:episodes,trainHorizon:horizon,evalSeed:number('tab-eval-seed'),evalEpisodes:number('tab-eval-episodes'),evalHorizon:number('tab-eval-horizon'),evalCrossProbability:number('tab-eval-probability')};
}
const fixtureFields=['fixture-q','fixture-reward','fixture-alpha','fixture-gamma','fixture-next-max','fixture-next-policy','fixture-terminated','fixture-truncated'];
const fixtureCases={
  bootstrap:[.5,-1,.5,.9,3,1,0,0],terminal:[1,4,.5,.9,0,0,1,0],cutoff:[.5,-1,.5,.9,3,1,0,1],
  'alpha-zero':[.5,-1,0,.9,3,1,0,0],'alpha-one':[.5,-1,1,.9,3,1,0,0],mask:[.5,-2,.5,.9,4,4,0,0]
};
function applyFixtureCase(){const values=fixtureCases[$('tab-fixture-case').value]??fixtureCases.bootstrap;fixtureFields.forEach((id,i)=>$(id).value=values[i]);}
function qRows(snapshot,policy=snapshot?.policy){
  return policy?[0,1,2,3].map(state=>{
    const q=snapshot?.qValues?.[state],counts=snapshot?.qCounts?.[state];
    const value=action=>state===3?'Terminal':state===2&&action===1?'Unavailable':q?unknownEstimate(q[action],counts[action]):'—';
    const count=action=>state===3||state===2&&action===1?'—':counts?.[action]??'—';
    return [routePosition(state),value(0),count(0),value(1),count(1),routeAction(policy[state])];
  }):[];
}
function curveRows(curve){return curve.map(row=>[row.episode,row.seed,row.steps,fmt(row.totalReward),fmt(row.discountedReturn),yn(row.terminated),yn(row.truncated)]);}
function curveChart(curve){
  const svg=$('tab-curve-chart');svg.replaceChildren();
  if(!curve.length){svg.setAttribute('aria-label','No training episodes yet');return;}
  const values=curve.map(row=>row.discountedReturn),low=Math.min(...values),high=Math.max(...values),span=high-low||1;
  const ns='http://www.w3.org/2000/svg';
  const element=(tag,attrs,textValue)=>{
    const child=document.createElementNS(ns,tag);for(const [key,value] of Object.entries(attrs))child.setAttribute(key,String(value));
    if(textValue!==undefined)child.textContent=textValue;svg.append(child);return child;
  };
  const x=i=>22+(curve.length===1?148:i/(curve.length-1)*296);
  const y=value=>high===low?56:88-(value-low)/span*64;
  element('line',{x1:22,y1:88,x2:318,y2:88,class:'tab-curve-axis'});
  element('line',{x1:22,y1:20,x2:22,y2:88,class:'tab-curve-axis'});
  if(curve.length>1)element('polyline',{points:values.map((value,i)=>`${x(i)},${y(value)}`).join(' '),class:'tab-curve-line'});
  else element('circle',{cx:x(0),cy:y(values[0]),r:4,class:'tab-curve-point'});
  element('text',{x:26,y:14,class:'tab-curve-label'},`Return range: ${fmt(low)} to ${fmt(high)}`);
  element('text',{x:22,y:108,class:'tab-curve-label'},`Episode ${curve[0].episode}`);
  if(curve.length>1)element('text',{x:318,y:108,'text-anchor':'end',class:'tab-curve-label'},`Episode ${curve.at(-1).episode}`);
  svg.setAttribute('aria-label',`Actual discounted return across ${curve.length} episodes, range ${fmt(low)} to ${fmt(high)}. Exact data in the following table.`);
}
function tabularRender(data,stale){
  const c=data?.config,last=data?.traces.at(-1),snap=last?.snapshot??data?.initial?.snapshot,t=last?.transition,u=last?.update;
  const custom=c&&c.source.replace(/\s/g,'')!==canonicalSource(c.algorithm).replace(/\s/g,'');
  text('tab-config',c?`${stale?'Previous tabular result — settings changed. ':''}${tabName(c.algorithm)} · seed ${c.seed} · ${c.episodes} episodes × max ${c.horizon} decisions · p=${c.crossProbability} · gamma=${c.gamma} · alpha=${c.alpha} · epsilon=${c.epsilon} · ${custom?'custom':'canonical'} expression`:'');
  text('tab-episode',snap?.episode??'—');text('tab-completed',snap?.completed??'—');text('tab-truncated',snap?.truncated??'—');text('tab-decisions',snap?.decisions??'—');
  const nextStatus=t?.nextActionStatus==='scheduled'?'Scheduled — this behavior action is used next if the episode continues':t?.nextActionStatus==='cutoff-proposal'?'Cutoff proposal — not executed in this episode':'None — natural terminal';
  details('tab-inspector',t?[
    ['Episode',t.episode],['Episode seed',t.episodeSeed],['Step',t.step],['Position before',routePosition(t.state)],['Action',routeAction(t.action)],['Reward',fmt(t.reward)],
    ['Position after',routePosition(t.nextState)],['Terminated',yn(t.terminated)],['Truncated',yn(t.truncated)],['Decision reason',reasonName(t.reason)],
    ['Next action',routeAction(t.nextAction)],['Next action status',nextStatus],['Next decision reason',t.nextReason?reasonName(t.nextReason):'—']
  ]:[['Transition','No transition yet.']]);
  rows('tab-trace',(data?.traces??[]).slice(-20).map(({transition})=>[transition.episode,transition.step,routePosition(transition.state),routeAction(transition.action),fmt(transition.reward),routePosition(transition.nextState),yn(transition.terminated),yn(transition.truncated),routeAction(transition.nextAction),transition.nextActionStatus]));
  rows('tab-q-table',qRows(snap));
  const policy=$('tab-policy-route');policy.replaceChildren();
  if(snap)for(const state of [0,1,2,3])policy.append(cell('span',`${routePosition(state)} → ${state===3?'Terminal':routeAction(snap.policy[state])}`));
  text('tab-update-note',u?(custom?'Custom expression actually executed. Canonical target, TD error and reference new value are comparison calculations for the selected algorithm, not necessarily the arithmetic of your edit.':'Canonical update expression actually executed in WebAssembly. The target and TD error use the selected algorithm’s continuation.'):'No update yet.');
  details('tab-update',u?[
    ['Selected cell',routePosition(u.state)+' / '+routeAction(u.action)],['Old Q (q)',fmt(u.qBefore)],['Reward',fmt(u.reward)],['Alpha',fmt(u.alpha)],['Gamma',fmt(u.gamma)],
    ['Next Forward Q',u.nextQValues[0]===null?'Unavailable':fmt(u.nextQValues[0])],['Next Detour Q',u.nextQValues[1]===null?'Unavailable':fmt(u.nextQValues[1])],
    ['Legal next actions',u.nextQValues.map((q,i)=>q===null?null:routeAction(i)).filter(Boolean).join(', ')||'None — terminal'],['Selected next policy Q (nextPolicy)',fmt(u.nextPolicy)],['Maximum legal next Q (nextMax)',fmt(u.nextMax)],['Terminated',yn(u.terminated)],['Truncated',yn(u.truncated)],
    ['Canonical target',fmt(u.target)],['Canonical TD error',fmt(u.tdError)],['Reference new value',fmt(u.referenceNewValue)],
    ['Actual expression result (new Q)',fmt(u.newValue)],['Count before',u.countBefore],['Count after',u.countAfter],['Executed expression',c.source]
  ]:[['Update','No update yet.']]);
  const curve=(data?.traces??[]).flatMap(trace=>trace.episodeResult?[trace.episodeResult]:[]);curveChart(curve);rows('tab-curve',curveRows(curve));
}
function fixtureRender(data,stale){
  const result=data?.initial;
  text('tab-fixture-config',data?`${stale?'Previous calculation — settings changed. ':''}Bounded arithmetic fixture · ${data.backend??'awaiting WebAssembly'}`:'');
  text('fixture-result',fmt(result?.result));
  details('fixture-inputs',result?[...Object.entries(result.inputs).map(([name,value])=>[name,fmt(value)]),['Executed expression',result.source]]:[['Inputs','No calculation yet.']]);
}
function tabEvalRender(data,stale){
  const c=data?.config,summary=data?.summary,training=data?.training;
  text('tab-eval-config',c?`${stale?'Previous evaluation — settings changed. ':''}${tabPolicyName(c.policy)} · ${tabName(c.algorithm)} · training seed ${c.trainSeed}, ${c.trainEpisodes} × ${c.trainHorizon}, p=${c.crossProbability} · holdout base ${c.evalSeed}, ${c.evalEpisodes} × ${c.evalHorizon}, p=${c.evalCrossProbability} · alpha=${c.alpha}, gamma=${c.gamma}, epsilon=${c.epsilon}`:'');
  text('tab-eval-n',data?.rows.length??'—');text('tab-eval-mean',fmt(summary?.mean));text('tab-eval-min',fmt(summary?.min));text('tab-eval-max',fmt(summary?.max));
  let snapshot=[['Training',data?'Waiting for separate training/setup.':'No evaluation yet.']];
  if(data?.evalSeeds){
    snapshot=training?[
      ['Training completed',training.completed],['Training truncated',training.truncated],['Training decisions',training.decisions],['Fitted expression',c.source]
    ]:[['Training','None — prepared baseline, no update expression executed.']];
    for(const state of [0,1,2])snapshot.push(['Frozen policy at '+routePosition(state),routeAction(data.policy[state])]);
  }
  details('tab-eval-training',snapshot);
  rows('tab-eval-q-table',qRows(training,data?.policy));
  rows('tab-eval-curve',curveRows(training?.curve??[]));
  rows('tab-eval-results',(data?.rows??[]).map(row=>[row.seed,row.steps,fmt(row.totalReward),fmt(row.discountedReturn),yn(row.terminated),yn(row.truncated)]));
}
const definitions=[
  {id:'plan',panel:'planning-panel',topic:'planning',kind:'rl-lab-planning',stepped:true,init:'initPlan',ready:'planReady',step:'planStep',trace:'planTrace',
    fields:['plan-algorithm','plan-gamma','plan-policy1','plan-policy2'],read:planConfig,render:planRender,finished:m=>m.converged?'converged':m.capped?'capped':null},
  {id:'learn',panel:'learning-panel',topic:'learning',kind:'rl-lab-learning',stepped:true,init:'initLearning',ready:'learningReady',step:'learningStep',trace:'learningTrace',
    fields:['learn-algorithm','learn-seed','learn-episodes','learn-horizon','learn-gamma','learn-alpha','learn-epsilon'],read:learnConfig,render:learnRender,finished:m=>m.snapshot.done?'complete':null},
  {id:'prediction',panel:'prediction-panel',topic:'prediction comparison',kind:'rl-lab-prediction-comparison',init:'compareLearning',batch:'learningCompare',
    fields:['prediction-seeds'],read:predictionConfig,render:predictionRender},
  {id:'control-eval',panel:'control-eval-panel',topic:'control evaluation',kind:'rl-lab-control-evaluation',init:'evaluateLearning',batch:'learningEvaluation',
    fields:['control-eval-policy','control-train-seed','control-train-episodes','control-train-horizon','control-train-epsilon','control-gamma','control-eval-seed','control-eval-episodes','control-eval-horizon','control-eval-start'],read:controlConfig,render:controlRender},
  {id:'tab',environment:'detour-route-v1',panel:'tabular-panel',topic:'tabular control',kind:'rl-lab-tabular-control',stepped:true,init:'initTabular',ready:'tabularReady',step:'tabularStep',trace:'tabularTrace',
    fields:['tab-algorithm','tab-seed','tab-episodes','tab-horizon','tab-gamma','tab-alpha','tab-epsilon','tab-draft','tab-source'],read:tabConfig,render:tabularRender,finished:m=>m.snapshot.done?'complete':null},
  {id:'tab-fixture',environment:'detour-route-v1',panel:'tab-fixture-panel',topic:'fixture',kind:'rl-lab-tabular-fixture',single:true,init:'tabularFixture',result:'tabularFixtureResult',
    fields:['tab-fixture-case',...fixtureFields],read:fixtureConfig,render:fixtureRender},
  {id:'tab-eval',environment:'detour-route-v1',panel:'tab-eval-panel',topic:'tabular evaluation',kind:'rl-lab-tabular-evaluation',init:'evaluateTabular',batch:'tabularEvaluation',
    fields:['tab-eval-policy','tab-eval-seed','tab-eval-episodes','tab-eval-horizon','tab-eval-probability'],read:tabEvalConfig,render:tabEvalRender},
];

export function mountSequentialTools({onChange,labId,environment}){
  let selectedEnvironment=environment,otherBusy=false,tabOnly=false,originalSettings=null;
  const jobs=[];
  const notify=()=>{onChange();sync();};
  const visibleFor=job=>selectedEnvironment===(job.def.environment??'energy-mdp-v1');
  const conflict=job=>!visibleFor(job)||otherBusy||jobs.some(other=>other!==job&&other.busy());
  const sync=()=>jobs.forEach(job=>job.sync(conflict(job)));
  class Job{
    constructor(def){
      this.def=def;this.prefix=def.id;this.phase='idle';this.worker=null;this.serial=0;this.waiting=false;this.intent=null;this.data=null;this.stale=false;this.history=[];this.historySelection='latest';this.historyNumber=0;this.timer=null;this.timeout=null;
      if(def.id==='tab')this.restoreSourceDrafts();
      for(const field of def.fields)$(field).addEventListener($(field).tagName==='SELECT'?'change':'input',()=>{
        if(def.id==='tab'){
          if(field==='tab-algorithm'||field==='tab-draft')this.applySourceDraft();
          if(field==='tab-source')this.rememberSourceDraft();
        }
        if(def.id==='tab-fixture'&&field==='tab-fixture-case')applyFixtureCase();
        this.saveSettings();this.invalidate();this.invalidateDependents();
      });
      const click=(name,handler)=>{const button=$(this.prefix+'-'+name);if(button)button.addEventListener('click',handler);};
      if(def.stepped){
        click('prepare',()=>this.begin());click('step',()=>this.startStep('step'));click('run',()=>this.startStep('run'));
        click('reset',()=>this.reset());
      }else click('run',()=>this.begin());
      click('pause',()=>this.pause());click('resume',()=>this.resume());click('cancel',()=>this.cancel());
      click('export',()=>this.export());
      if(this.historySelect())this.historySelect().addEventListener('change',()=>{this.historySelection=this.historySelect().value;this.render();notify();});
      if(def.id==='tab')$('tab-source-restore').addEventListener('click',()=>{
        const algorithm=$('tab-algorithm').value,draft=$('tab-draft').value;
        if(draft==='reference')return;
        this.sourceDrafts[algorithm][draft]=defaultSource(algorithm,draft);this.applySourceDraft();this.persistSourceDrafts();this.saveSettings();this.invalidate();this.invalidateDependents();
      });
      def.fields.forEach(field=>{const input=$(field);input.dataset.initialValue=input.value;});
      this.restoreSettings();
      if(def.id==='tab')this.applySourceDraft();
      this.render();
    }
    historySelect(){return this.def.id==='prediction'?$('prediction-history-select'):this.def.id==='tab-eval'?$('tab-eval-history-select'):null;}
    invalidateDependents(){
      if(this.def.id==='learn')jobs.find(j=>j.prefix==='prediction')?.invalidate();
      if(this.def.id==='tab')for(const job of jobs)if(['tab-fixture','tab-eval'].includes(job.prefix))job.invalidate();
    }
    get sourceKey(){return `rl-lab:v1:tabular-sources:${labId}`;}
    restoreSourceDrafts(){
      this.sourceDrafts=newDrafts();
      try{
        const saved=JSON.parse(localStorage.getItem(this.sourceKey)??'null');
        if(saved?.version===1)for(const algorithm of ['sarsa','q-learning'])for(const draft of ['starter','exercise']){
          const value=saved.drafts?.[algorithm]?.[draft];
          if(typeof value==='string'&&value.length<=256)this.sourceDrafts[algorithm][draft]=value;
        }
      }catch{}
    }
    persistSourceDrafts(){
      if(tabOnly)return;
      try{localStorage.setItem(this.sourceKey,JSON.stringify({version:1,drafts:this.sourceDrafts}));this.sourceStorageFailed=false;}
      catch{this.sourceStorageFailed=true;text(this.prefix+'-draft-status','Could not save source drafts; this tab only. Export before closing.');}
    }
    rememberSourceDraft(){
      const algorithm=$('tab-algorithm').value,draft=$('tab-draft').value;
      if(draft==='reference')return;
      this.sourceDrafts[algorithm][draft]=$('tab-source').value;this.persistSourceDrafts();
    }
    applySourceDraft(){
      if(!['sarsa','q-learning'].includes($('tab-algorithm').value))$('tab-algorithm').value='q-learning';
      if(!['starter','exercise','reference'].includes($('tab-draft').value))$('tab-draft').value='starter';
      const algorithm=$('tab-algorithm').value,draft=$('tab-draft').value;
      $('tab-source').value=draft==='reference'?canonicalSource(algorithm):this.sourceDrafts[algorithm][draft];
      $('tab-source').readOnly=draft==='reference';
      text('tab-source-note',draft==='reference'?'Reference solution is read-only. Your own exercise and starter drafts are preserved.':draft==='exercise'?'Own exercise is independently editable and saved separately.':'Starter example is editable; your own exercise and reference are separate.');
    }
    get storageKey(){return `rl-lab:v1:sequential:${labId}:${this.prefix}`;}
    restoreSettings(){
      try{
        const saved=JSON.parse(localStorage.getItem(this.storageKey)??'null');
        if(saved?.version===1)for(const field of this.def.fields){
          const value=saved.fields?.[field];if(typeof value==='string'&&value.length<=(field==='tab-source'?256:130))$(field).value=value;
        }
        text(this.prefix+'-draft-status','Settings are saved locally when edited; nothing runs automatically.');
      }catch{text(this.prefix+'-draft-status','Browser storage is unavailable; settings remain in this tab only.');}
    }
    saveSettings(){
      if(tabOnly){text(this.prefix+'-draft-status','Imported settings remain in this tab only. Original local settings are preserved.');return;}
      try{localStorage.setItem(this.storageKey,JSON.stringify({version:1,fields:Object.fromEntries(this.def.fields.map(id=>[id,$(id).value]))}));text(this.prefix+'-draft-status',this.sourceStorageFailed?'Settings saved, but source drafts remain in this tab only. Export before closing.':'Settings saved locally.');}catch{text(this.prefix+'-draft-status','Could not save settings; this tab only. Export results before closing.');}
    }
    busy(){return activePhases.has(this.phase);}
    button(name){return $(this.prefix+'-'+name);}
    status(message,phase){if(phase)this.phase=phase;text(this.prefix+'-status',message);notify();}
    displayed(){return this.historySelection==='latest'?this.data:this.history.find(item=>String(item.batchNumber)===this.historySelection);}
    render(){
      const shown=this.displayed();
      this.def.render(shown,Boolean(shown&&(this.stale||!settingsEqual(shown.config,this.def.read()))));
      if(this.def.id==='prediction'){
        const select=$('prediction-history-select');
        select.replaceChildren(new Option('Latest batch','latest'),...this.history.map(item=>new Option(`Batch ${item.batchNumber}: ${learnName(item.config.algorithm)}`,String(item.batchNumber))));
        select.value=this.historySelection;
        rows('prediction-history',this.history.map(item=>[item.batchNumber,learnName(item.config.algorithm),fmt(item.summary.mean),`${fmt(item.summary.min)}–${fmt(item.summary.max)}`,`Seeds ${item.config.seedList.join(', ')} · ${item.config.episodes} episodes · max ${item.config.horizon} decisions · start ${item.config.startLevel} · p=${item.config.harvestProbability} · gamma=${item.config.gamma}${item.config.algorithm==='td0'?' · alpha='+item.config.alpha:''}`]));
      }else if(this.def.id==='tab-eval'){
        const select=this.historySelect();
        select.replaceChildren(new Option('Latest batch','latest'),...this.history.map(item=>new Option(`Batch ${item.batchNumber}: ${tabPolicyName(item.config.policy)} · ${tabName(item.config.algorithm)}`,String(item.batchNumber))));
        select.value=this.historySelection;
        rows('tab-eval-history',this.history.map(item=>[item.batchNumber,tabPolicyName(item.config.policy),tabName(item.config.algorithm),fmt(item.summary.mean),`${fmt(item.summary.min)}–${fmt(item.summary.max)}`,
          `Train seed ${item.config.trainSeed}, ${item.config.trainEpisodes}×${item.config.trainHorizon}, p=${item.config.crossProbability}; holdout ${item.config.evalSeed}, ${item.config.evalEpisodes}×${item.config.evalHorizon}, p=${item.config.evalCrossProbability}; α=${item.config.alpha}, γ=${item.config.gamma}, ε=${item.config.epsilon}; ${item.config.source}`]));
      }
    }
    sync(blocked){
      this.blocked=blocked;const active=this.busy();
      for(const id of this.def.fields)$(id).disabled=blocked||active;
      if(this.def.stepped){
        this.button('prepare').disabled=blocked||active||Boolean(this.worker&&this.phase==='ready');
        const ready=this.phase==='ready'&&this.worker&&!this.waiting;
        this.button('step').disabled=blocked||!ready;this.button('run').disabled=blocked||!ready;
        this.button('reset').disabled=blocked;
      }else this.button('run').disabled=blocked||active;
      if(this.button('pause'))this.button('pause').disabled=blocked||this.phase!=='running';
      if(this.button('resume'))this.button('resume').disabled=blocked||this.phase!=='paused';
      if(this.button('cancel'))this.button('cancel').disabled=blocked||!active;
      this.button('export').disabled=!this.displayed()?.backend;
      if(this.historySelect())this.historySelect().disabled=blocked||active||!this.history.length;
      if(this.def.id==='tab')$('tab-source-restore').disabled=blocked||active||$('tab-draft').value==='reference';
    }
    kill(){
      clearTimeout(this.timer);clearTimeout(this.timeout);this.timer=this.timeout=null;
      if(this.worker)this.worker.terminate();this.worker=null;this.serial++;this.waiting=false;this.intent=null;
    }
    fail(message){this.kill();if(this.data)this.data.stopReason='error';this.render();this.status('Error: '+message,'error');}
    armTimeout(ms=15000){clearTimeout(this.timeout);this.timeout=setTimeout(()=>this.fail('The WebAssembly worker did not respond in time.'),ms);}
    begin(){
      if(conflict(this)||this.busy())return;
      const config=this.def.read();
      this.kill();this.historySelection='latest';this.data={config,backend:null,engineVersion:null,initial:null,traces:[],rows:[],summary:null,stopReason:'partial'};this.stale=false;
      this.render();this.status('Loading WebAssembly…','loading');
      try{
        const id=this.serial;this.worker=new Worker(new URL('worker.mjs',import.meta.url),{type:'module'});
        this.worker.onmessage=({data})=>{if(id===this.serial&&data.runId===id)this.receive(data);};
        this.worker.onerror=event=>{event.preventDefault();if(id===this.serial)this.fail('Could not load or execute the worker.');};
        this.worker.postMessage({type:this.def.init,runId:id,...config});this.armTimeout();
      }catch{this.fail('Could not start the local worker.');}
    }
    startStep(intent){
      if(conflict(this)||this.phase!=='ready'||!this.worker)return;
      this.intent=intent;this.data.stopReason='partial';this.status(intent==='step'?'Taking one step…':'Running '+this.def.topic+'…',intent==='step'?'stepping':'running');
      this.sendStep();
    }
    sendStep(){
      if(!this.worker||this.waiting||!['running','stepping'].includes(this.phase))return;
      this.waiting=true;this.worker.postMessage({type:this.def.step,runId:this.serial});this.armTimeout();
    }
    schedule(){if(this.phase!=='running'||this.waiting)return;this.timer=setTimeout(()=>{this.timer=null;this.sendStep();},0);}
    receive(message){
      clearTimeout(this.timeout);this.timeout=null;this.waiting=false;
      if(message.type==='error'){this.fail(message.message);return;}
      const d=this.data,def=this.def;
      if(def.single){
        if(message.type!==def.result){this.fail('Unexpected fixture response.');return;}
        Object.assign(d,{backend:message.backend,engineVersion:message.engineVersion,initial:message,source:message.source,inputs:message.inputs,result:message.result,stopReason:'complete'});
        this.kill();this.render();this.status('Fixture complete — actual WebAssembly calculation.','complete');return;
      }
      if(def.stepped){
        if(message.type===def.ready){
          d.config=message.config;d.backend=message.backend;d.engineVersion=message.engineVersion;d.initial=message;
          if(message.model)d.model=message.model;
          this.render();this.status('Prepared — inspect the actual setup, then Step or Run.','ready');return;
        }
        if(message.type!==def.trace){this.fail('Unexpected stepped worker response.');return;}
        d.traces.push(message);
        const stop=def.finished(message);
        if(stop){
          d.stopReason=stop;this.kill();this.render();
          this.status(stop==='converged'?'Converged — stopping criterion satisfied.':stop==='capped'?'Cap reached — not converged.':'Complete — requested training episodes finished.','complete');return;
        }
        this.render();
        if(this.phase==='paused'){this.status('Paused — no further steps are scheduled.','paused');return;}
        if(this.intent==='step'){this.intent=null;d.stopReason='stepped';this.status('Ready for another step.','ready');return;}
        this.schedule();return;
      }
      const prefix=def.batch;
      if(message.type===prefix+'Ready'){
        Object.assign(d,{config:message.config,backend:message.backend,engineVersion:message.engineVersion,training:message.training,policy:message.policy,trainSeeds:message.trainSeeds,evalSeeds:message.evalSeeds});
        this.render();this.status('Running held-out evaluation — policy frozen.','running');this.armTimeout();return;
      }
      if(message.type===prefix+'Progress'){
        d.config=message.config;d.backend=message.backend;d.engineVersion=message.engineVersion;d.rows.push(message.row);
        this.render();
        if(['loading','running'].includes(this.phase))this.status(`Running ${def.topic} · ${message.completed} of ${message.trials} runs`,'running');
        if(this.phase!=='paused')this.armTimeout();return;
      }
      if(message.type===prefix+'Paused'){this.status(`Paused ${def.topic} · ${message.completed} of ${message.trials} runs`,'paused');return;}
      if(message.type===prefix+'Resumed'){this.status(`Running ${def.topic} · ${message.completed} of ${message.trials} runs`,'running');this.armTimeout();return;}
      if(message.type===prefix+'Complete'){
        Object.assign(d,{config:message.config,backend:message.backend,engineVersion:message.engineVersion,rows:message.rows,summary:message.summary,stopReason:'complete'});
        if(['control-eval','tab-eval'].includes(def.id))Object.assign(d,{training:message.training,policy:message.policy,trainSeeds:message.trainSeeds,evalSeeds:message.evalSeeds});
        if(this.historySelect()){d.batchNumber=++this.historyNumber;this.history.unshift(d);this.history=this.history.slice(0,6);}
        this.kill();this.render();this.status(['control-eval','tab-eval'].includes(def.id)?'Evaluation complete — frozen policy evaluated without learning.':'Comparison complete — actual WebAssembly runs and summary.','complete');return;
      }
      this.fail('Unexpected batch worker response.');
    }
    pause(){
      if(this.phase!=='running'||!this.worker)return;
      if(this.def.stepped){clearTimeout(this.timer);this.timer=null;this.status('Paused — an already requested step may finish.','paused');}
      else{this.status('Pausing '+this.def.topic+'…','pausing');this.worker.postMessage({type:'pause'+this.def.batch[0].toUpperCase()+this.def.batch.slice(1),runId:this.serial});this.armTimeout();}
    }
    resume(){
      if(this.phase!=='paused'||!this.worker)return;
      if(this.def.stepped){this.status('Running '+this.def.topic+'…','running');if(!this.waiting)this.sendStep();}
      else{this.status('Resuming '+this.def.topic+'…','resuming');this.worker.postMessage({type:'resume'+this.def.batch[0].toUpperCase()+this.def.batch.slice(1),runId:this.serial});this.armTimeout();}
    }
    cancel(message='Cancelled — actual received evidence retained.'){
      this.kill();if(this.data){this.data.stopReason='cancelled';this.data.summary=null;}
      this.render();this.status(message,'cancelled');
    }
    reset({restore=false}={}){
      this.kill();this.data=null;this.stale=false;this.history=[];this.historySelection='latest';this.historyNumber=0;
      if(restore){for(const id of this.def.fields)$(id).value=$(id).dataset.initialValue;if(this.def.id==='tab'){
          const algorithm=$('tab-algorithm').value,draft=$('tab-draft').value;
          if(draft!=='reference'){this.sourceDrafts[algorithm][draft]=defaultSource(algorithm,draft);this.persistSourceDrafts();}
          this.applySourceDraft();
        }this.saveSettings();}
      this.render();this.status(this.def.stepped?'Ready to prepare '+this.def.topic+'.':'Ready for '+this.def.topic+'.','idle');
    }
    invalidate(){
      this.kill();this.stale=Boolean(this.data);this.render();
      this.status(this.stale?'Settings changed — earlier evidence retained and labelled. Prepare or Run again.':this.def.stepped?'Ready to prepare '+this.def.topic+'.':'Ready for '+this.def.topic+'.','idle');
    }
    export(){
      const shown=this.displayed();if(!shown?.backend)return;
      const {batchNumber,...archive}=shown;
      download(`rl-lab-${this.def.id}.json`,{schemaVersion:1,kind:this.def.kind,...archive});
    }
  }
  for(const def of definitions)if($(def.panel))jobs.push(new Job(def));
  const selectEnvironment=(id,{restore=false}={})=>{
    selectedEnvironment=id;
    for(const job of jobs){$(job.def.panel).hidden=!visibleFor(job);job.reset({restore:restore&&visibleFor(job)});}
    sync();
  };
  for(const job of jobs)$(job.def.panel).hidden=!visibleFor(job);
  sync();
  function beginImportedDraft(){
    if(tabOnly)return;
    originalSettings=jobs.map(job=>({job,fields:job.def.fields.map(id=>[id,$(id).value]),status:$(job.prefix+'-draft-status').textContent,drafts:job.sourceDrafts?structuredClone(job.sourceDrafts):null}));
    tabOnly=true;
    for(const {job} of originalSettings)text(job.prefix+'-draft-status','Imported settings remain in this tab only. Original local settings are preserved.');
  }
  function endImportedDraft(){
    if(!tabOnly)return;
    tabOnly=false;
    for(const saved of originalSettings??[]){
      for(const [id,value] of saved.fields)$(id).value=value;
      if(saved.drafts){saved.job.sourceDrafts=saved.drafts;saved.job.applySourceDraft();}
      text(saved.job.prefix+'-draft-status',saved.status);
      saved.job.reset();
    }
    originalSettings=null;sync();
  }
  return {
    beginImportedDraft,endImportedDraft,
    busy:()=>jobs.some(job=>job.busy()),
    syncBlocked:value=>{otherBusy=Boolean(value);sync();},
    selectEnvironment,
    invalidateShared:()=>jobs.forEach(job=>job.invalidate()),
    pagehide:()=>{for(const job of jobs)if(job.worker)job.cancel('Cancelled by navigation — actual received evidence retained.');}
  };
}
