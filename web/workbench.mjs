import { defaultEnvironment, environmentOf, getEnvironment, modeLabel, modeDescription, formatState, comparisonModes, defaultBanditParams, validBanditParams, reasonLabel } from './environments.mjs';
const $ = id => document.getElementById(id);
const lab = $('experiment');
if (!lab) throw new Error('Missing experiment container');
const preset = JSON.parse(lab.dataset.preset);
const labId = lab.dataset.labId;
let selectedEnvironment = environmentOf(preset);
let importedFromEnvironment = selectedEnvironment;
const isPlayground = labId==='playground';
const storageKey = () => `rl-lab:v1:draft:${labId}${selectedEnvironment===defaultEnvironment?'':':'+selectedEnvironment}`;
const noteKey = `rl-lab:v1:note:${labId}`;
const env = () => getEnvironment(selectedEnvironment);
const currentPreset = () => selectedEnvironment === environmentOf(preset) ? {...preset} : {environment:selectedEnvironment,seed:preset.seed,horizon:env().horizon,mode:'manual',source:'steps % 2',...(env().bandit?defaultBanditParams:{})};
const MAX_IMPORT = 256 * 1024;
let worker = null, timeout = null, timer = null, serial = 0;
let waiting = false, ready = false, phase = 'idle', intent = null;
let trace = [], resultConfig = null, engineVersion = null, backend = null, stopReason = null, stale = false;
let imported = null, importedDraft = false, importSerial = 0;
let calcWorker=null, calcTimer=null, calcTimeout=null, calcSerial=0, calculation=null;
let compareWorker=null, compareTimeout=null, compareSerial=0, comparePhase='idle', comparison=null;
let comparisonHistory=[], selectedBatch='latest', batchNumber=0;
const mainBusy = () => ['loading','running','stepping','paused'].includes(phase);
const comparisonBusy = () => ['loading','running','pausing','paused','resuming'].includes(comparePhase);

function validConfig(c, requireAscii = false) {
  return c && Number.isInteger(c.seed) && c.seed >= 0 && c.seed <= 4294967295 &&
    Number.isInteger(c.horizon) && c.horizon >= 1 && c.horizon <= 100 && getEnvironment(environmentOf(c))?.modes.includes(c.mode) && validBanditParams(c,getEnvironment(environmentOf(c))) &&
    typeof c.source === 'string' && c.source.length <= 256 &&
    (!requireAscii || !/[^\x09\x0a\x0d\x20-\x7e]/u.test(c.source));
}
function readNumeric(id){return $(id).value===''?NaN:Number($(id).value);}
function config() {
  const currentEpsilon=readNumeric('epsilon');
  const epsilon=$('mode').value==='epsilon'||Number.isFinite(currentEpsilon)&&currentEpsilon>=0&&currentEpsilon<=1?currentEpsilon:0.2;
  return {environment:selectedEnvironment,seed:$('seed').value === '' ? NaN : Number($('seed').value), horizon:$('horizon').value === '' ? NaN : Number($('horizon').value), mode:$('mode').value, source:$('source').value,...(env().bandit?{schedule:env().drift?$('schedule').value:'stationary',epsilon}: {})};
}
function remember() {
  if (importedDraft) return;
  try {
    localStorage.setItem(storageKey(), JSON.stringify({schemaVersion:1, config:config(), action:Number($('action').value)}));
    $('storage-status').textContent = 'Draft saved locally.';
  } catch {
    $('storage-status').textContent = 'Device storage is unavailable or full. Draft remains in this tab only.';
  }
}
function showMode() {
  $('action-field').hidden = $('mode').value !== 'manual';
  $('code-field').hidden = $('mode').value !== 'code';
  $('epsilon-field').hidden = $('mode').value!=='epsilon'||!env().bandit;
  $('mode-help').textContent = modeDescription($('mode').value,env());
}
function loadDraft() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey()) ?? 'null');
    if (saved?.schemaVersion===1 && validConfig(saved.config) && environmentOf(saved.config)===selectedEnvironment && [0,1].includes(saved.action)) {
      $('storage-status').textContent = 'Local draft restored; no results have been rerun.';
      return {...saved.config, action:saved.action};
    }
    $('storage-status').textContent = 'New draft. Changes are saved on this device.';
  } catch {
    $('storage-status').textContent = 'Could not restore local storage. Starting with the preset; changes may be tab-only.';
  }
  return {...currentPreset(), action:0};
}
function setEnvironment(id) {
  selectedEnvironment=id;
  const model=env();
  if ($('environment')) $('environment').value=id;
  lab.dataset.environment=id;
  lab.dataset.bandit=String(Boolean(model.bandit));
  $('workbench-heading').textContent=model.title;
  $('model-description').textContent=model.description;
  $('mode').replaceChildren(...model.modes.map(mode=>new Option(modeLabel(mode,model),mode)));
  $('action').replaceChildren(...model.actions.map((name,i)=>new Option(name,String(i))));
  const learning=$('learning-inspection');
  learning.hidden=Boolean(model.stateFields.length);
  learning.open=Boolean(model.bandit);
  $(model.bandit?'bandit-learning-slot':'learning-home').append(learning);
  $('bandit-feedback').hidden=!model.bandit;
  $('bandit-regret-card').hidden=!model.bandit;
  $('sample-spread-note').hidden=!model.bandit;
  $('timeline-hint').textContent=model.bandit?'Scroll within the table for more decisions or columns.':'Scroll the table sideways if columns are out of view.';
  $('schedule-field').hidden=!model.drift;
  for(const column of document.querySelectorAll('.bandit-column,.sample-spread'))column.hidden=!model.bandit;
  if($('compare-run')){
    $('comparison-policy').replaceChildren(...comparisonModes(model).map(mode=>new Option(mode==='fixed'?'Fixed':modeLabel(mode,model),mode)));
    $('comparison-regret').hidden=!model.bandit;
    $('period-breakdown').hidden=!model.bandit;
    $('comparison-history').hidden=!model.bandit;
    for(const column of document.querySelectorAll('.comparison-bandit-column'))column.hidden=!model.bandit;
    $('comparison-explanation').textContent=model.bandit
      ? 'Compare fresh online learning runs with the same maximum Decisions and reward schedule above. Each trial starts with fresh estimates and a reproducible mixed seed. Match the seed, trials and budget across policies. Expected regret uses the teaching oracle, not observed alternatives. These samples do not establish independent statistical evidence or frozen-policy performance.'
      : 'Run multiple fresh simulations using the same maximum Decisions as the setup above. Choose a prepared fixed or random policy. The seed mixer produces a reproducible sequence of trial seeds; the raw seeds are shown below. For a deterministic model such as the delivery route, these seeds affect the random policy choices, not the route itself. These are descriptive runs, not proof of independent samples or real-world effectiveness.';
  }
  $('state-view').hidden=!model.stateFields.length;
  for (const column of document.querySelectorAll('.state-column')) column.hidden=!model.stateFields.length;
}
function applyConfig(c) {
  setEnvironment(environmentOf(c));
  $('seed').value = c.seed;
  $('horizon').value = c.horizon;
  $('mode').value = c.mode;
  $('source').value = c.source;
  $('schedule').value=env().drift?(c.schedule??'stationary'):'stationary';
  $('epsilon').value=c.epsilon??0.2;
  $('action').value = String(c.action ?? 0);
  showMode();
}
applyConfig(loadDraft());
if ($('mastery-note')) {
  try { $('mastery-note').value = (localStorage.getItem(noteKey) ?? '').slice(0,2000); } catch {}
  $('mastery-note').addEventListener('input',()=>{
    try { localStorage.setItem(noteKey,$('mastery-note').value); } catch {
      $('storage-status').textContent = 'Your explanation is retained in this tab only.';
    }
  });
}
function status(message, newPhase) {
  if (newPhase) phase = newPhase;
  $('run-status').textContent = message;
  const busy = phase === 'loading' || phase === 'running' || phase === 'stepping';
  syncControls();
  $('pause').disabled = !(phase === 'running' || (phase === 'loading' && intent === 'run'));
  $('resume').disabled = phase !== 'paused';
  $('cancel').disabled = !(busy || phase === 'paused');
  $('export').disabled = trace.length === 0;
}
function syncControls() {
  const active=mainBusy(), comparing=comparisonBusy();
  $('run').disabled=active||comparing;
  $('step').disabled=active||comparing;
  $('action').disabled=active||comparing;
  $('reset').disabled=comparing;
  $('restore').disabled=comparing;
  for(const id of ['seed','horizon','mode','source','schedule','epsilon','environment','import-run','return-draft']) if ($(id)) $(id).disabled=comparing;
  $('import-use').disabled=comparing||!imported;
  if ($('compare-run')) {
    $('compare-run').disabled=active||comparing;
    $('compare-pause').disabled=comparePhase!=='running';
    $('compare-resume').disabled=comparePhase!=='paused';
    $('compare-cancel').disabled=!comparing;
    for (const id of ['comparison-seed','comparison-trials','comparison-policy','comparison-epsilon']) $(id).disabled=comparing;
    $('history-select').disabled=comparing||!comparisonHistory.length;
    $('history-clear').disabled=comparing||!comparisonHistory.length;
  }
}
function killWorker() {
  clearTimeout(timer); clearTimeout(timeout);
  timer = timeout = null;
  if (worker) worker.terminate();
  worker = null;
  ++serial;
  waiting = ready = false;
  intent = null;
}
function finishError(message) {
  stopReason = 'error';
  killWorker();
  status(`Error: ${message} Change the setup or reset, then retry.`,'error');
  render();
}
function clearRun() {
  killCalculator();
  trace = []; resultConfig = null; engineVersion = null; backend = null; stopReason = null; stale = false;
  render();
}
function createCell(tag, value) {
  const cell = document.createElement(tag);
  cell.textContent = value;
  return cell;
}
const periodLabel=regime=>regime==='initial'?'Initial':regime==='changed'?'Changed':'—';
function writeDetails(id,values){
  const target=$(id);target.replaceChildren();
  for(const [key,value] of values)target.append(createCell('dt',key),createCell('dd',value));
}
function observedMean(obs,action){return obs?.counts[action]?displayNumber(obs.means[action]):'Unknown';}
function renderBandit(last,model){
  const candidates=$('bandit-candidates').tBodies[0];candidates.replaceChildren();
  if(!model.bandit){
    $('bandit-regret').textContent='—';return;
  }
  const info=last?.info, oracle=info?.oracle, action=last?.action;
  $('bandit-regret').textContent=displayNumber(oracle?.cumulativeRegret);
  $('bandit-decision-reason').textContent=info?reasonLabel(info.decisionReason):'No decision yet.';
  if(!last){
    writeDetails('bandit-update',[['Latest update','No decision yet.']]);
    writeDetails('oracle-values',[['Latest decision','No decision yet.']]);
    return;
  }
  for(const [i,name] of model.actions.entries()){
    const tr=candidates.insertRow(),th=createCell('th',name);th.scope='row';tr.append(th);
    for(const value of [observedMean(last.observation,i),displayNumber(info.selectionEstimates[i]),displayNumber(info.ucbBonuses[i]),displayNumber(info.selectionScores[i])])tr.append(createCell('td',value));
  }
  writeDetails('bandit-update',[
    ['Selected action',model.actions[action]],['Count before',last.observation.counts[action]],
    ['Observed mean before',observedMean(last.observation,action)],['Reward',last.reward],
    ['Count after',last.nextObservation.counts[action]],['Observed mean after',observedMean(last.nextObservation,action)],
    ['Decision reason',reasonLabel(info.decisionReason)]
  ]);
  writeDetails('oracle-values',[
    ['Model period',periodLabel(oracle.regime)],
    ...model.actions.map((name,i)=>[`${name} probability`,displayNumber(oracle.probabilities[i])]),
    ['Expected regret increment',displayNumber(oracle.regretIncrement)],['Cumulative expected regret',displayNumber(oracle.cumulativeRegret)]
  ]);
}
function renderStateGraphic(obs,model){
  const graphic=$('state-graphic');graphic.replaceChildren();
  if(!obs||!model.stateFields.length)return;
  if(model.stateFields[0].key==='position'){
    graphic.className='state-graphic route-graphic';
    for(const [index,place] of ['Depot','Junction','Customer'].entries()){
      const node=createCell('span',place+(index===obs.state.position?' • Here':''));
      node.className=index===obs.state.position?'state-current':'';
      graphic.append(node);
    }
  }else{
    graphic.className='state-graphic battery-graphic';
    for(let i=0;i<2;i++){
      const node=createCell('span',i<obs.state.energy?'Stored unit':'Empty slot');
      node.className=i<obs.state.energy?'state-current':'';
      graphic.append(node);
    }
  }
}
function render() {
  const last = trace.at(-1);
  const model=getEnvironment(resultConfig?environmentOf(resultConfig):selectedEnvironment);
  const obs = last?.nextObservation;
  $('steps-value').textContent = obs?.steps ?? '—';
  $('reward-value').textContent = obs?.totalReward ?? '—';
  $('latest-reward').textContent = last?.reward ?? '—';
  renderBandit(last,model);
  $('evidence-label').textContent = trace.length
    ? `${stale?'Stale result — setup changed. ':''}Actual engine output · ${backend} · seed ${resultConfig.seed}${model.bandit?` · ${policyLabel(resultConfig)} · ${resultConfig.schedule} schedule`:''} · ${model.evidence}`
    : `No executed results yet. ${model.rewardHint}`;
  $('state-value').textContent=obs&&model.stateFields.length?formatState(obs,model):'No decision yet.';
  $('state-outcome').textContent=last&&model.info?model.info(last.info,last.action):'';
  renderStateGraphic(obs,model);
  const body = $('timeline').tBodies[0];
  body.replaceChildren();
  if (last) {
    for (const t of trace) {
      const tr = body.insertRow();
      const th = createCell('th',t.step); th.scope='row'; tr.append(th);
      const row=[model.actions[t.action],t.reward,t.nextObservation.totalReward,t.actionSource];
      if(model.stateFields.length) row.push(formatState(t.observation,model),formatState(t.nextObservation,model));
      if(model.bandit)row.push(reasonLabel(t.info?.decisionReason),displayNumber(t.info?.oracle?.regretIncrement),periodLabel(t.info?.oracle?.regime));
      for (const value of row) tr.append(createCell('td',value));
    }
  }
  const inspector = $('inspector');
  inspector.replaceChildren();
  const values = last ? [
    ['Previous decisions',last.observation.steps],
    ['Previous reward',last.observation.steps===0?'None yet':last.observation.lastReward],
    ...model.stateFields.map(f=>['Previous '+f.name,f.format(last.observation.state[f.key])]),
    ['Action',model.actions[last.action]],['Reward',last.reward],
    ['Decisions after',obs.steps],
    ...model.stateFields.map(f=>[f.name[0].toUpperCase()+f.name.slice(1)+' after',f.format(obs.state[f.key])]),
    ...(model.info?[['Outcome',model.info(last.info,last.action)]]:[]),
    ['Total reward after',obs.totalReward],
    ['Terminated',last.terminated?'Yes':'No'],['Truncated',last.truncated?'Yes':'No']
  ] : [['Last transition','No decision yet.']];
  for (const [key,value] of values) inspector.append(createCell('dt',key),createCell('dd',value));
  const estimates = $('estimates').tBodies[0];
  estimates.replaceChildren();
  for (const [index, name] of model.actions.entries()) {
    const tr=estimates.insertRow(), th=createCell('th',name); th.scope='row';tr.append(th);
    tr.append(createCell('td',obs?.counts[index] ?? (model.bandit?'0':'—')),createCell('td',obs?.counts[index] ? Number(obs.means[index].toFixed(4)).toString() : 'Unknown'));
    if(model.bandit){const spread=obs?.sampleSD?.[index];tr.append(createCell('td',Number.isFinite(spread)?Number(spread.toFixed(4)).toString():'—'));}
  }
  $('export').disabled = trace.length === 0;
  requestReturns();
}
function schedule() {
  if (intent !== 'run' || phase === 'paused' || waiting || !ready) return;
  timer = setTimeout(()=>{timer=null;sendStep();},80);
}
function sendStep() {
  if (!worker || !ready || waiting || !intent || phase === 'paused') return;
  waiting = true;
  const request = {type:'step',runId:serial};
  if (resultConfig.mode === 'manual') request.action = Number($('action').value);
  try {
    worker.postMessage(request);
    timeout = setTimeout(()=>finishError('Engine did not respond to a decision in time.'),5000);
  } catch { finishError('Could not send a decision to the engine.'); }
}
function handle(message) {
  if (!worker || message.runId !== serial) return;
  clearTimeout(timeout); timeout = null; waiting = false;
  if (message.type === 'error') { finishError(message.message); return; }
  if (message.type === 'ready') {
    ready = true; backend = message.backend; engineVersion = message.engineVersion;
    if (phase !== 'paused') {
      status(intent === 'run' ? 'Running' : 'Making one decision…',intent === 'run'?'running':'stepping');
      sendStep();
    }
    return;
  }
  if (message.type !== 'trace') { finishError('Unexpected engine response.'); return; }
  trace.push(message.transition);
  render();
  if (message.transition.terminated || message.transition.truncated) {
    stopReason = message.transition.terminated?'terminated':'truncated';
    killWorker();
    status(`Complete — ${message.transition.terminated?'the model reached its natural end':'the decision limit was reached'}. Run or Step starts another trial.`,'complete');
  } else if (phase === 'paused') {
    status('Paused — no further decisions are scheduled.','paused');
  } else if (intent === 'step') {
    intent = null;
    stopReason = 'stepped';
    status('Ready for another decision.','ready');
  } else schedule();
}
function start(kind) {
  const c = config();
  if (!validConfig(c)) {
    status(env().bandit?'Error: enter a valid seed (0–4294967295), Decisions 1–100, and Epsilon 0–1.':'Error: seed must be a whole number 0–4294967295 and Decisions must be 1–100.','error');
    return;
  }
  if (worker && ready && phase==='ready') {
    intent = kind; stopReason = null;
    status(kind==='run'?'Running':'Making one decision…',kind==='run'?'running':'stepping');
    sendStep(); return;
  }
  killWorker(); clearRun(); resultConfig = c; intent = kind;
  status('Loading WebAssembly…','loading');
  try {
    const myRun = serial;
    worker = new Worker(new URL('worker.mjs',import.meta.url),{type:'module'});
    worker.onmessage = ({data}) => { if (myRun===serial) handle(data); };
    worker.onerror = event=>{ if (myRun===serial) { event.preventDefault(); finishError('Could not load or execute the local WebAssembly worker.'); }};
    waiting = true;
    worker.postMessage({type:'init',runId:serial,...c});
    timeout = setTimeout(()=>finishError('WebAssembly loading exceeded the time limit.'),15000);
  } catch { finishError('Could not start the local worker.'); }
}
function changed() {
  const existed = trace.length>0;
  if (worker) killWorker();
  if (existed && !stale) { stale=true; stopReason=stopReason??'configuration changed'; }
  remember(); showMode(); render();
  if($('compare-run'))renderComparison();
  status(existed?'Setup changed — previous results are stale. Run or Step starts a fresh experiment.':'Ready to start with the edited setup.','idle');
}
for (const id of ['seed','horizon','source','mode','schedule','epsilon']) $(id).addEventListener(['mode','schedule'].includes(id)?'change':'input',changed);
$('action').addEventListener('change',remember);
if ($('environment')) $('environment').addEventListener('change',()=>{
  const next=$('environment').value;
  // Stop prior model; do not migrate its local data into the new model.
  killWorker(); clearRun(); resetComparison();
  importedDraft=false; imported=null; importSerial++; $('return-draft').hidden=true; $('import-preview').textContent='';
  setEnvironment(next); applyConfig(loadDraft()); resetToolDefaults();
  render(); status('Ready to start in the selected environment.','idle');
});
$('run').addEventListener('click',()=>start('run'));
$('step').addEventListener('click',()=>start('step'));
$('pause').addEventListener('click',()=>{
  clearTimeout(timer); timer=null;
  status('Paused — a requested decision may finish first.','paused');
});
$('resume').addEventListener('click',()=>{
  status(ready?'Running':'Loading WebAssembly…',ready?'running':'loading');
  if (ready && !waiting) sendStep();
});
$('cancel').addEventListener('click',()=>{
  killWorker(); stopReason='cancelled';
  status('Cancelled — received decisions are retained. Run or Step starts a fresh experiment.','cancelled');
});
$('reset').addEventListener('click',()=>{
  killWorker(); clearRun();
  status('Ready to start. Current setup retained.','idle');
});
$('restore').addEventListener('click',()=>{
  killWorker(); clearRun(); resetComparison(); applyConfig({...currentPreset(),action:0}); resetToolDefaults();
  remember(); status('Ready to start. Original preset restored.','idle');
});
function download(name,text) {
  const url=URL.createObjectURL(new Blob([text],{type:'application/json'}));
  const link=document.createElement('a');
  link.href=url;link.download=name;document.body.append(link);link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('export').addEventListener('click',()=>{
  if (!trace.length) return;
  const value={schemaVersion:1,kind:'rl-lab-run',labId,engineVersion,backend,config:resultConfig,transitions:trace,...(calculation?{returns:calculation}:{}),stopReason:stopReason??(phase==='paused'?'paused':'partial')};
  download(`rl-lab-${labId}-seed-${resultConfig.seed}.json`,JSON.stringify(value,null,2)+'\n');
});
$('import-run').addEventListener('change',async()=>{
  const requestId=++importSerial;
  const file=$('import-run').files[0]; imported=null; $('import-use').disabled=true;
  if (!file) { $('import-preview').textContent='No file chosen.'; return; }
  if (file.size>MAX_IMPORT) { $('import-preview').textContent='File is too large (maximum 256 KB).'; return; }
  try {
    const text=await file.text();
    if (requestId!==importSerial) return;
    const value=JSON.parse(text);
    // Copy only recognized primitive configuration fields. Imported transitions
    // are never rendered as live evidence or executed. No arbitrary source eval.
    if (value?.schemaVersion!==1 || value.kind!=='rl-lab-run' || value.engineVersion!==environmentOf(value.config) || value.backend!=='WebAssembly' || !validConfig(value.config,true)) throw Error('Not a compatible lab experiment.');
    if (!isPlayground && environmentOf(value.config)!==selectedEnvironment) throw Error('This uses a different environment. Open the Playground to import it.');
    imported={environment:environmentOf(value.config),seed:value.config.seed,horizon:value.config.horizon,mode:value.config.mode,source:value.config.source,...(getEnvironment(environmentOf(value.config)).bandit?{schedule:value.config.schedule??'stationary',epsilon:value.config.epsilon??0.2}:{})};
    $('import-preview').textContent=`Seed ${imported.seed} · ${imported.horizon} decisions · ${imported.mode} mode${getEnvironment(imported.environment).bandit?` · ${imported.schedule} schedule · epsilon ${imported.epsilon}`:''}. Applying opens a tab-only draft; it will not run automatically.`;
    syncControls();
  } catch (e) { if (requestId===importSerial) $('import-preview').textContent=`Import rejected: ${e.message}`; }
});
$('import-use').addEventListener('click',()=>{
  if (!imported||comparisonBusy()) return;
  killWorker(); clearRun(); resetComparison();
  if(!importedDraft) importedFromEnvironment=selectedEnvironment;
  importedDraft=true; applyConfig(imported); resetToolDefaults(); render();
  $('return-draft').hidden=false;
  $('import-preview').textContent='Imported configuration is open in a separate draft. No code has run.';
  $('storage-status').textContent='Imported draft is tab-only. Original saved draft is preserved.';
  imported=null; $('import-use').disabled=true;
  status('Ready to start with the imported configuration.','idle');
});
$('return-draft').addEventListener('click',()=>{
  killWorker(); clearRun(); resetComparison(); importedDraft=false; setEnvironment(importedFromEnvironment); applyConfig(loadDraft()); resetToolDefaults(); render();
  $('return-draft').hidden=true;
  $('import-preview').textContent='Returned to the saved local draft.';
  status('Ready to start. Saved setup restored.','idle');
});
// The calculator uses a disposable worker and real reward values copied from the
// latest received trace. A generation token rejects late calculations.
const displayNumber=value=>Number.isFinite(value)?Number(value.toPrecision(8)).toString():'—';
function killCalculator() {
  clearTimeout(calcTimer); clearTimeout(calcTimeout);
  calcTimer=calcTimeout=null;
  if(calcWorker) calcWorker.terminate();
  calcWorker=null; calcSerial++; calculation=null;
}
function renderCalculation() {
  if(!$('gamma')) return;
  const body=$('return-terms').tBodies[0];body.replaceChildren();
  $('undiscounted-return').textContent=displayNumber(calculation?.undiscountedTotal);
  $('discounted-return').textContent=displayNumber(calculation?.total);
  for(const term of calculation?.terms??[]) {
    const tr=body.insertRow(), th=createCell('th',term.index+1);th.scope='row';tr.append(th);
    for(const value of [term.reward,term.weight,term.contribution]) tr.append(createCell('td',displayNumber(value)));
  }
}
function requestReturns() {
  if (!$('gamma')) return;
  killCalculator();renderCalculation();
  const label=$('returns-status');
  if(!trace.length) { label.textContent='Make a decision to calculate a return.';return; }
  const gamma=$('gamma').value===''?NaN:Number($('gamma').value);
  if(!Number.isFinite(gamma)||gamma<0||gamma>1) {label.textContent='Enter a discount from 0 to 1.';return;}
  if(!$('returns-panel').open) {label.textContent='Open Returns to calculate from the trace.';return;}
  label.textContent='Calculating from executed rewards…';
  const rewards=trace.map(t=>t.reward), generation=calcSerial;
  calcTimer=setTimeout(()=>{
    const fail=message=>{
      if(generation!==calcSerial)return;
      killCalculator();renderCalculation();label.textContent='Return calculation error: '+message;
    };
    try {
      calcWorker=new Worker(new URL('worker.mjs',import.meta.url),{type:'module'});
      calcWorker.onmessage=({data})=>{
        if(generation!==calcSerial||data.runId!==generation)return;
        if(data.type!=='returns'){fail(data.message??'Unexpected response.');return;}
        clearTimeout(calcTimeout);calcWorker.terminate();calcWorker=null;
        calculation={backend:data.backend,engineVersion:data.engineVersion,gamma:data.gamma,terms:data.terms,total:data.total,undiscountedTotal:data.undiscountedTotal};
        renderCalculation();label.textContent=`${stale?'Calculated from stale trace. ':''}Calculated in WebAssembly from ${rewards.length} executed reward(s), seed ${resultConfig.seed}. No new simulation.`;
      };
      calcWorker.onerror=event=>{event.preventDefault();fail('Could not load the worker.');};
      calcWorker.postMessage({type:'calculateReturns',runId:generation,rewards,gamma});
      calcTimeout=setTimeout(()=>fail('The worker did not respond in time.'),10000);
    }catch{fail('Could not start local calculation.');}
  },50);
}
if($('gamma')) {
  $('gamma').addEventListener('input',requestReturns);
  $('returns-panel').addEventListener('toggle',()=>{if($('returns-panel').open)requestReturns();});
}
function resetToolDefaults() {
  if($('gamma')) $('gamma').value='1';
  if($('compare-run')) {
    $('comparison-seed').value=$('seed').value;
    $('comparison-trials').value='4';
    $('comparison-policy').value=comparisonModes(env()).includes($('mode').value)?$('mode').value:'fixed';
    $('comparison-epsilon').value=$('epsilon').value;
    showComparisonMode();
  }
}
function killComparison() {
  clearTimeout(compareTimeout);compareTimeout=null;
  if(compareWorker)compareWorker.terminate();
  compareWorker=null;compareSerial++;
}
function showComparisonMode(){
  if($('compare-run'))$('comparison-epsilon-field').hidden=!env().bandit||$('comparison-policy').value!=='epsilon';
}
function batchConfig(){
  const model=env(), mode=$('comparison-policy').value;
  return {environment:selectedEnvironment,mode,seed:readNumeric('comparison-seed'),horizon:readNumeric('horizon'),trials:readNumeric('comparison-trials'),
    ...(model.bandit?{schedule:model.drift?$('schedule').value:'stationary',epsilon:mode==='epsilon'?readNumeric('comparison-epsilon'):0.2}:{})};
}
function matchConditions(a,b){
  return a.environment===b.environment&&a.seed===b.seed&&a.horizon===b.horizon&&a.trials===b.trials&&(a.schedule??'stationary')===(b.schedule??'stationary');
}
function sameBatchSettings(a,b){
  return matchConditions(a,b)&&a.mode===b.mode&&(a.mode!=='epsilon'||a.epsilon===b.epsilon);
}
function policyLabel(config){
  const label=modeLabel(config.mode,getEnvironment(config.environment));
  return config.mode==='epsilon'?`${label} (ε=${config.epsilon})`:label;
}
const viewedComparison=()=>selectedBatch==='latest'?comparison:comparisonHistory.find(batch=>String(batch.number)===selectedBatch);
function countLabel(counts,model){
  return Array.isArray(counts)?model.actions.map((name,index)=>`${name}: ${counts[index]}`).join(' · '):'—';
}
function rangeLabel(summary){
  return summary?`${displayNumber(summary.mean)} (${displayNumber(summary.min)}–${displayNumber(summary.max)})`:'—';
}
function renderHistory(){
  if(!$('compare-run'))return;
  const select=$('history-select');
  select.replaceChildren(new Option('Latest batch','latest'),...comparisonHistory.map(batch=>new Option(`Batch ${batch.number}: ${policyLabel(batch.config)} · ${batch.config.schedule}`,String(batch.number))));
  if(selectedBatch!=='latest'&&!comparisonHistory.some(batch=>String(batch.number)===selectedBatch))selectedBatch='latest';
  select.value=selectedBatch;
  const body=$('history-results').tBodies[0];body.replaceChildren();
  const current=batchConfig();
  for(const batch of comparisonHistory){
    const tr=body.insertRow(),th=createCell('th',batch.number);th.scope='row';tr.append(th);
    const c=batch.config;
    for(const value of [policyLabel(c),rangeLabel(batch.summary),rangeLabel(batch.summary.regret),batch.summary.n,`${matchConditions(c,current)?'Matches current conditions. ':'Different conditions. '}${getEnvironment(c.environment).label} · ${c.schedule} · seed ${c.seed} · ${c.horizon} decisions · ${c.trials} trials`])tr.append(createCell('td',value));
  }
  select.disabled=comparisonBusy()||!comparisonHistory.length;
  $('history-clear').disabled=comparisonBusy()||!comparisonHistory.length;
}
function renderComparison(){
  if(!$('compare-run'))return;
  showComparisonMode();
  const shown=viewedComparison(), summary=shown?.summary, config=shown?.config, model=getEnvironment(config?.environment??selectedEnvironment);
  $('compare-n').textContent=shown?.rows.length??'—';
  for(const [key,id] of [['mean','compare-mean'],['min','compare-min'],['max','compare-max']])$(id).textContent=displayNumber(summary?.[key]);
  for(const [key,id] of [['mean','compare-regret-mean'],['min','compare-regret-min'],['max','compare-regret-max']])$(id).textContent=displayNumber(summary?.regret?.[key]);
  const prior=config&&!sameBatchSettings(config,batchConfig());
  $('comparison-config').textContent=config?`${selectedBatch==='latest'?'':`Viewing completed batch ${shown.number}. `}${prior?'Previous comparison — settings changed. ':''}${model.label} · ${model.bandit?policyLabel(config):config.mode+' policy'}${model.bandit?` · ${config.schedule} schedule`:''} · base seed ${config.seed} · max ${config.horizon} decisions · ${config.trials} requested trials · ${shown.rows.length} received`:'';
  const body=$('comparison-results').tBodies[0];body.replaceChildren();
  const periods=$('period-results').tBodies[0];periods.replaceChildren();
  for(const row of shown?.rows??[]){
    const tr=body.insertRow(),th=createCell('th',row.seed);th.scope='row';tr.append(th);
    const values=[row.totalReward,row.steps,row.terminated?'Terminated':row.truncated?'Truncated':'Unknown'];
    if(model.bandit)values.push(displayNumber(row.regret),countLabel(row.counts,model));
    for(const value of values)tr.append(createCell('td',value));
    if(model.bandit){
      const period=periods.insertRow(),seed=createCell('th',row.seed);seed.scope='row';period.append(seed);
      for(const value of [countLabel(row.first20Counts,model),row.first20Reward,countLabel(row.laterCounts,model),row.laterReward])period.append(createCell('td',value));
    }
  }
  $('compare-export').disabled=!shown?.rows.length;
  renderHistory();
}
function resetComparison() {
  killComparison();comparison=null;comparePhase='idle';comparisonHistory=[];selectedBatch='latest';batchNumber=0;
  if($('comparison-status')){$('comparison-status').textContent='Ready to compare seeds.';renderComparison();}
  syncControls();
}
function compareStatus(message,state) {
  comparePhase=state;$('comparison-status').textContent=message;syncControls();
}
function stopComparison(message,state='cancelled') {
  killComparison();
  if(comparison){comparison.stopReason=state;comparison.summary=null;}
  compareStatus(`${message} — completed rows retained; aggregate not computed for a partial batch.`,state);
  renderComparison();
}
function armCompareTimeout() {
  clearTimeout(compareTimeout);
  compareTimeout=setTimeout(()=>stopComparison('Error: comparison worker timed out','error'),15000);
}
function startComparison() {
  if(mainBusy()||comparisonBusy())return;
  const c=batchConfig(), {seed,trials,horizon,mode}=c;
  if(!Number.isInteger(seed)||seed<0||seed>4294967295||!Number.isInteger(trials)||trials<2||trials>100||!Number.isInteger(horizon)||horizon<1||horizon>100||!comparisonModes(env()).includes(mode)||!validBanditParams(c,env())) {
    compareStatus(env().bandit?'Error: enter a valid base seed (0–4294967295), 2–100 trials, 1–100 Decisions and Comparison epsilon 0–1.':'Error: enter a valid base seed (0–4294967295), 2–100 trials and 1–100 Decisions.','error');return;
  }
  killComparison();selectedBatch='latest';
  comparison={config:c,rows:[],summary:null,backend:null,engineVersion:null,stopReason:'partial'};
  renderComparison();compareStatus('Loading WebAssembly comparison…','loading');
  const id=compareSerial;
  try {
    compareWorker=new Worker(new URL('worker.mjs',import.meta.url),{type:'module'});
    compareWorker.onmessage=({data})=>{
      if(id!==compareSerial||data.runId!==id)return;
      if(data.type==='error'){stopComparison('Error: '+data.message,'error');return;}
      if(data.type==='repeatProgress'){
        comparison.rows.push(data.row);comparison.backend=data.backend;comparison.engineVersion=data.engineVersion;
        renderComparison();
        if(comparePhase==='loading'||comparePhase==='running')compareStatus(`Running comparison · ${data.completed} of ${trials} trials`,'running');
        if(comparePhase!=='paused')armCompareTimeout();
      }else if(data.type==='repeatPaused'){
        clearTimeout(compareTimeout);compareStatus(`Paused comparison · ${data.completed} of ${trials} trials`,'paused');
      }else if(data.type==='repeatResumed'){
        compareStatus(`Running comparison · ${data.completed} of ${trials} trials`,'running');armCompareTimeout();
      }else if(data.type==='repeatComplete'){
        comparison.rows=data.rows;comparison.summary=data.summary;comparison.backend=data.backend;comparison.engineVersion=data.engineVersion;comparison.stopReason='complete';
        if(env().bandit){
          comparison.number=++batchNumber;
          comparisonHistory.unshift(comparison);
          comparisonHistory=comparisonHistory.slice(0,8);
        }
        killComparison();renderComparison();compareStatus('Comparison complete — actual runs and calculated WebAssembly summary.','complete');
      }else stopComparison('Error: unexpected comparison response','error');
    };
    compareWorker.onerror=event=>{event.preventDefault();if(id===compareSerial)stopComparison('Error: comparison worker failed','error');};
    compareWorker.postMessage({type:'repeat',runId:id,...comparison.config});armCompareTimeout();
  }catch{stopComparison('Error: could not start comparison worker','error');}
}
if($('compare-run')){
  for(const id of ['comparison-seed','comparison-trials','comparison-policy','comparison-epsilon']) $(id).addEventListener(id==='comparison-policy'?'change':'input',renderComparison);
  $('compare-run').addEventListener('click',startComparison);
  $('compare-pause').addEventListener('click',()=>{
    if(!compareWorker)return;compareStatus('Pausing comparison…','pausing');
    compareWorker.postMessage({type:'pauseRepeat',runId:compareSerial});armCompareTimeout();
  });
  $('compare-resume').addEventListener('click',()=>{
    if(!compareWorker)return;compareStatus('Resuming comparison…','resuming');
    compareWorker.postMessage({type:'resumeRepeat',runId:compareSerial});armCompareTimeout();
  });
  $('compare-cancel').addEventListener('click',()=>stopComparison('Comparison cancelled'));
  $('history-select').addEventListener('change',()=>{selectedBatch=$('history-select').value;renderComparison();});
  $('history-clear').addEventListener('click',()=>{comparisonHistory=[];selectedBatch='latest';renderComparison();});
  $('compare-export').addEventListener('click',()=>{
    const shown=viewedComparison();if(!shown?.rows.length)return;
    const {number,...run}=shown;
    download(`rl-lab-comparison-${run.config.environment}-seed-${run.config.seed}.json`,JSON.stringify({schemaVersion:1,kind:'rl-lab-comparison',...run},null,2)+'\n');
  });
}
window.addEventListener('pagehide',()=>{
  const wasActive=Boolean(worker);
  killWorker(); killCalculator();
  renderCalculation();
  if($('returns-status'))$('returns-status').textContent=trace.length?'Open Returns to calculate from the trace.':'Make a decision to calculate a return.';
  if (comparisonBusy()) stopComparison('Cancelled by navigation');
  if (wasActive) {
    stopReason='navigation';
    status('Cancelled by navigation — received decisions are retained. Run or Step starts a fresh experiment.','cancelled');
  }
});
window.addEventListener('pageshow',event=>{if(event.persisted)requestReturns();});
$('setup').disabled=false; if($('gamma')) $('gamma').disabled=false; $('startup-help').hidden=true;
resetToolDefaults();render();status('Ready to start.','idle');
