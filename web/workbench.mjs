import { defaultEnvironment, environmentOf, getEnvironment, modeLabel, modeDescription, formatState } from './environments.mjs';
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
const currentPreset = () => selectedEnvironment === environmentOf(preset) ? {...preset} : {environment:selectedEnvironment,seed:preset.seed,horizon:env().horizon,mode:'manual',source:'steps % 2'};
const MAX_IMPORT = 256 * 1024;
let worker = null, timeout = null, timer = null, serial = 0;
let waiting = false, ready = false, phase = 'idle', intent = null;
let trace = [], resultConfig = null, engineVersion = null, backend = null, stopReason = null, stale = false;
let imported = null, importedDraft = false, importSerial = 0;
let calcWorker=null, calcTimer=null, calcTimeout=null, calcSerial=0, calculation=null;
let compareWorker=null, compareTimeout=null, compareSerial=0, comparePhase='idle', comparison=null;
const mainBusy = () => ['loading','running','stepping','paused'].includes(phase);
const comparisonBusy = () => ['loading','running','pausing','paused','resuming'].includes(comparePhase);

function validConfig(c, requireAscii = false) {
  return c && Number.isInteger(c.seed) && c.seed >= 0 && c.seed <= 4294967295 &&
    Number.isInteger(c.horizon) && c.horizon >= 1 && c.horizon <= 100 && getEnvironment(environmentOf(c))?.modes.includes(c.mode) &&
    typeof c.source === 'string' && c.source.length <= 256 &&
    (!requireAscii || !/[^\x09\x0a\x0d\x20-\x7e]/u.test(c.source));
}
function config() {
  return {environment:selectedEnvironment,seed:$('seed').value === '' ? NaN : Number($('seed').value), horizon:$('horizon').value === '' ? NaN : Number($('horizon').value), mode:$('mode').value, source:$('source').value};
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
  $('workbench-heading').textContent=model.title;
  $('model-description').textContent=model.description;
  $('mode').replaceChildren(...model.modes.map(mode=>new Option(modeLabel(mode,model),mode)));
  $('action').replaceChildren(...model.actions.map((name,i)=>new Option(name,String(i))));
  $('learning-inspection').hidden=Boolean(model.stateFields.length);
  $('state-view').hidden=!model.stateFields.length;
  for (const column of document.querySelectorAll('.state-column')) column.hidden=!model.stateFields.length;
}
function applyConfig(c) {
  setEnvironment(environmentOf(c));
  $('seed').value = c.seed;
  $('horizon').value = c.horizon;
  $('mode').value = c.mode;
  $('source').value = c.source;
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
  for(const id of ['seed','horizon','mode','source','environment','import-run','return-draft']) if ($(id)) $(id).disabled=comparing;
  $('import-use').disabled=comparing||!imported;
  if ($('compare-run')) {
    $('compare-run').disabled=active||comparing;
    $('compare-pause').disabled=comparePhase!=='running';
    $('compare-resume').disabled=comparePhase!=='paused';
    $('compare-cancel').disabled=!comparing;
    for (const id of ['comparison-seed','comparison-trials','comparison-policy']) $(id).disabled=comparing;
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
  $('evidence-label').textContent = trace.length
    ? `${stale?'Stale result — setup changed. ':''}Actual engine output · ${backend} · seed ${resultConfig.seed} · ${model.evidence}`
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
    tr.append(createCell('td',obs?.counts[index] ?? '—'),createCell('td',obs?.counts[index] ? Number(obs.means[index].toFixed(4)).toString() : 'Unknown'));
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
    status('Error: seed must be a whole number 0–4294967295 and Decisions must be 1–100.','error');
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
for (const id of ['seed','horizon','source','mode']) $(id).addEventListener(id==='mode'?'change':'input',changed);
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
    imported={environment:environmentOf(value.config),seed:value.config.seed,horizon:value.config.horizon,mode:value.config.mode,source:value.config.source};
    $('import-preview').textContent=`Seed ${imported.seed} · ${imported.horizon} decisions · ${imported.mode} mode. Applying opens a tab-only draft; it will not run automatically.`;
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
    $('comparison-policy').value=['fixed','random'].includes($('mode').value)?$('mode').value:'fixed';
  }
}
function killComparison() {
  clearTimeout(compareTimeout);compareTimeout=null;
  if(compareWorker)compareWorker.terminate();
  compareWorker=null;compareSerial++;
}
function renderComparison() {
  if(!$('compare-run'))return;
  const summary=comparison?.summary;
  $('compare-n').textContent=comparison?.rows.length??'—';
  for(const [key,id] of [['mean','compare-mean'],['min','compare-min'],['max','compare-max']]) $(id).textContent=displayNumber(summary?.[key]);
  const config=comparison?.config;
  const prior=config&&(Number($('comparison-seed').value)!==config.seed||$('comparison-seed').value===''||Number($('comparison-trials').value)!==config.trials||$('comparison-policy').value!==config.mode||Number($('horizon').value)!==config.horizon||selectedEnvironment!==config.environment);
  $('comparison-config').textContent=config?`${prior?'Previous comparison — settings changed. ':''}${getEnvironment(config.environment).label} · ${config.mode} policy · base seed ${config.seed} · max ${config.horizon} decisions · ${config.trials} requested trials · ${comparison.rows.length} received`:'';
  const body=$('comparison-results').tBodies[0];body.replaceChildren();
  for(const row of comparison?.rows??[]){
    const tr=body.insertRow(),th=createCell('th',row.seed);th.scope='row';tr.append(th);
    for(const value of [row.totalReward,row.steps,row.terminated?'Terminated':row.truncated?'Truncated':'Unknown'])tr.append(createCell('td',value));
  }
  $('compare-export').disabled=!comparison?.rows.length;
}
function resetComparison() {
  killComparison();comparison=null;comparePhase='idle';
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
  const seed=$('comparison-seed').value===''?NaN:Number($('comparison-seed').value);
  const trials=$('comparison-trials').value===''?NaN:Number($('comparison-trials').value);
  const horizon=Number($('horizon').value);
  const mode=$('comparison-policy').value;
  if(!Number.isInteger(seed)||seed<0||seed>4294967295||!Number.isInteger(trials)||trials<2||trials>100||!Number.isInteger(horizon)||horizon<1||horizon>100||!['fixed','random'].includes(mode)) {
    compareStatus('Error: enter a valid base seed (0–4294967295), 2–100 trials and 1–100 Decisions.','error');return;
  }
  killComparison();
  comparison={config:{environment:selectedEnvironment,mode,seed,horizon,trials},rows:[],summary:null,backend:null,engineVersion:null,stopReason:'partial'};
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
        killComparison();renderComparison();compareStatus('Comparison complete — actual runs and calculated WebAssembly summary.','complete');
      }else stopComparison('Error: unexpected comparison response','error');
    };
    compareWorker.onerror=event=>{event.preventDefault();if(id===compareSerial)stopComparison('Error: comparison worker failed','error');};
    compareWorker.postMessage({type:'repeat',runId:id,...comparison.config});armCompareTimeout();
  }catch{stopComparison('Error: could not start comparison worker','error');}
}
if($('compare-run')){
  for(const id of ['comparison-seed','comparison-trials','comparison-policy']) $(id).addEventListener(id==='comparison-policy'?'change':'input',renderComparison);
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
  $('compare-export').addEventListener('click',()=>{
    if(!comparison?.rows.length)return;
    download(`rl-lab-comparison-${comparison.config.environment}-seed-${comparison.config.seed}.json`,JSON.stringify({schemaVersion:1,kind:'rl-lab-comparison',...comparison},null,2)+'\n');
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
