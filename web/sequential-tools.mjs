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
  return Object.keys(b).every(key=>Array.isArray(b[key])?JSON.stringify(a[key])===JSON.stringify(b[key]):a[key]===b[key]);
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
const definitions=[
  {id:'plan',panel:'planning-panel',topic:'planning',kind:'rl-lab-planning',stepped:true,init:'initPlan',ready:'planReady',step:'planStep',trace:'planTrace',
    fields:['plan-algorithm','plan-gamma','plan-policy1','plan-policy2'],read:planConfig,render:planRender,finished:m=>m.converged?'converged':m.capped?'capped':null},
  {id:'learn',panel:'learning-panel',topic:'learning',kind:'rl-lab-learning',stepped:true,init:'initLearning',ready:'learningReady',step:'learningStep',trace:'learningTrace',
    fields:['learn-algorithm','learn-seed','learn-episodes','learn-horizon','learn-gamma','learn-alpha','learn-epsilon'],read:learnConfig,render:learnRender,finished:m=>m.snapshot.done?'complete':null},
  {id:'prediction',panel:'prediction-panel',topic:'prediction comparison',kind:'rl-lab-prediction-comparison',init:'compareLearning',batch:'learningCompare',
    fields:['prediction-seeds'],read:predictionConfig,render:predictionRender},
  {id:'control-eval',panel:'control-eval-panel',topic:'control evaluation',kind:'rl-lab-control-evaluation',init:'evaluateLearning',batch:'learningEvaluation',
    fields:['control-eval-policy','control-train-seed','control-train-episodes','control-train-horizon','control-train-epsilon','control-gamma','control-eval-seed','control-eval-episodes','control-eval-horizon','control-eval-start'],read:controlConfig,render:controlRender},
];

export function mountSequentialTools({onChange,labId,enabled=false}){
  let visible=enabled,otherBusy=false,tabOnly=false,originalSettings=null;
  const jobs=[];
  const notify=()=>{onChange();sync();};
  const conflict=job=>!visible||otherBusy||jobs.some(other=>other!==job&&other.busy());
  const sync=()=>jobs.forEach(job=>job.sync(conflict(job)));
  class Job{
    constructor(def){
      this.def=def;this.prefix=def.id;this.phase='idle';this.worker=null;this.serial=0;this.waiting=false;this.intent=null;this.data=null;this.stale=false;this.history=[];this.historySelection='latest';this.historyNumber=0;this.timer=null;this.timeout=null;
      for(const field of def.fields)$(field).addEventListener($(field).tagName==='SELECT'?'change':'input',()=>{
        this.saveSettings();this.invalidate();
        if(def.id==='learn')jobs.find(j=>j.prefix==='prediction')?.invalidate();
      });
      const click=(name,handler)=>{const button=$(this.prefix+'-'+name);if(button)button.addEventListener('click',handler);};
      if(def.stepped){
        click('prepare',()=>this.begin());click('step',()=>this.startStep('step'));click('run',()=>this.startStep('run'));
        click('reset',()=>this.reset());
      }else click('run',()=>this.begin());
      click('pause',()=>this.pause());click('resume',()=>this.resume());click('cancel',()=>this.cancel());
      click('export',()=>this.export());
      if(def.id==='prediction')$('prediction-history-select').addEventListener('change',()=>{this.historySelection=$('prediction-history-select').value;this.render();notify();});
      def.fields.forEach(field=>{const input=$(field);input.dataset.initialValue=input.value;});
      this.restoreSettings();
      this.render();
    }
    get storageKey(){return `rl-lab:v1:sequential:${labId}:${this.prefix}`;}
    restoreSettings(){
      try{
        const saved=JSON.parse(localStorage.getItem(this.storageKey)??'null');
        if(saved?.version===1)for(const field of this.def.fields){
          const value=saved.fields?.[field];if(typeof value==='string'&&value.length<=130)$(field).value=value;
        }
        text(this.prefix+'-draft-status','Settings are saved locally when edited; nothing runs automatically.');
      }catch{text(this.prefix+'-draft-status','Browser storage is unavailable; settings remain in this tab only.');}
    }
    saveSettings(){
      if(tabOnly){text(this.prefix+'-draft-status','Imported settings remain in this tab only. Original local settings are preserved.');return;}
      try{localStorage.setItem(this.storageKey,JSON.stringify({version:1,fields:Object.fromEntries(this.def.fields.map(id=>[id,$(id).value]))}));text(this.prefix+'-draft-status','Settings saved locally.');}catch{text(this.prefix+'-draft-status','Could not save settings; this tab only. Export results before closing.');}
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
      this.button('pause').disabled=blocked||this.phase!=='running';
      this.button('resume').disabled=blocked||this.phase!=='paused';
      this.button('cancel').disabled=blocked||!active;
      this.button('export').disabled=!this.displayed()?.backend;
      if(this.def.id==='prediction')$('prediction-history-select').disabled=blocked||active||!this.history.length;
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
        if(def.id==='control-eval')Object.assign(d,{training:message.training,policy:message.policy,trainSeeds:message.trainSeeds,evalSeeds:message.evalSeeds});
        if(def.id==='prediction'){d.batchNumber=++this.historyNumber;this.history.unshift(d);this.history=this.history.slice(0,6);}
        this.kill();this.render();this.status(def.id==='control-eval'?'Evaluation complete — frozen policy evaluated without learning.':'Comparison complete — actual WebAssembly runs and summary.','complete');return;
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
      if(restore){for(const id of this.def.fields)$(id).value=$(id).dataset.initialValue;this.saveSettings();}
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
  const selectEnvironment=(isEnergy,{restore=false}={})=>{
    visible=isEnergy;
    for(const job of jobs){$(job.def.panel).hidden=!visible;job.reset({restore});}
    sync();
  };
  for(const job of jobs)$(job.def.panel).hidden=!visible;
  sync();
  function beginImportedDraft(){
    if(tabOnly)return;
    originalSettings=jobs.map(job=>({job,fields:job.def.fields.map(id=>[id,$(id).value]),status:$(job.prefix+'-draft-status').textContent}));
    tabOnly=true;
    for(const {job} of originalSettings)text(job.prefix+'-draft-status','Imported settings remain in this tab only. Original local settings are preserved.');
  }
  function endImportedDraft(){
    if(!tabOnly)return;
    tabOnly=false;
    for(const saved of originalSettings??[]){
      for(const [id,value] of saved.fields)$(id).value=value;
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
