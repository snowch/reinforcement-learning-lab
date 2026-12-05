import { mountSequentialTools } from './sequential-tools.mjs';
import { defaultEnvironment, environmentOf, getEnvironment, modeLabel, modeDescription, formatState, comparisonModes, defaultBanditParams, validBanditParams, reasonLabel, usesEpsilon, contextLabel, defaultEnergyParams, validEnergyParams, defaultDetourParams, defaultRoomParams, validDetourParams, validRoomParams, requiresPreparation, observedStateFields, modelSourceFile } from './environments.mjs';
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
const currentPreset = () => selectedEnvironment === environmentOf(preset) ? {...preset} : {environment:selectedEnvironment,seed:preset.seed,horizon:env().horizon,mode:'manual',source:'steps % 2',...(env().bandit?defaultBanditParams:{}),...(env().energy?defaultEnergyParams:{}),...(env().detour?defaultDetourParams:{}),...(env().room?defaultRoomParams:{})};
const MAX_IMPORT = 256 * 1024;
let worker = null, timeout = null, timer = null, serial = 0;
let waiting = false, ready = false, phase = 'idle', intent = null, preparedObservation=null;
// Keep the learner's last explicit choice even when the live mask leaves the
// native select with no selected option (Firefox clears it on disable).
let manualPreference='0';
let trace = [], resultConfig = null, engineVersion = null, backend = null, stopReason = null, stale = false;
let imported = null, importedDraft = false, importSerial = 0;
let calcWorker=null, calcTimer=null, calcTimeout=null, calcSerial=0, calculation=null;
let compareWorker=null, compareTimeout=null, compareSerial=0, comparePhase='idle', comparison=null;
let comparisonHistory=[], selectedBatch='latest', batchNumber=0;
let evalWorker=null,evalTimeout=null,evalSerial=0,evalPhase='idle',evaluation=null;
let sequentialTools=null;
const sequentialBusy=()=>Boolean(sequentialTools?.busy());
const mainBusy = () => ['loading','running','stepping','paused'].includes(phase);
const comparisonBusy = () => ['loading','running','pausing','paused','resuming'].includes(comparePhase);
const evaluationBusy=()=>['loading','running','pausing','paused','resuming'].includes(evalPhase);
const startPrompt=()=>requiresPreparation(env())?'Ready to prepare.':'Ready to start.';
const freshActionPrompt=()=>requiresPreparation(env())?'Prepare experiment starts another trial.':'Run or Step starts another trial.';

function validConfig(c, requireAscii = false) {
  return c && Number.isInteger(c.seed) && c.seed >= 0 && c.seed <= 4294967295 &&
    Number.isInteger(c.horizon) && c.horizon >= 1 && c.horizon <= 100 && getEnvironment(environmentOf(c))?.modes.includes(c.mode) && validBanditParams(c,getEnvironment(environmentOf(c))) && validEnergyParams(c,getEnvironment(environmentOf(c))) && validDetourParams(c,getEnvironment(environmentOf(c))) && validRoomParams(c,getEnvironment(environmentOf(c))) &&
    typeof c.source === 'string' && c.source.length <= 256 &&
    (!requireAscii || !/[^\x09\x0a\x0d\x20-\x7e]/u.test(c.source));
}
function readNumeric(id){return $(id).value===''?NaN:Number($(id).value);}
function config() {
  const currentEpsilon=readNumeric('epsilon');
  const epsilon=usesEpsilon($('mode').value)||Number.isFinite(currentEpsilon)&&currentEpsilon>=0&&currentEpsilon<=1?currentEpsilon:0.2;
  return {environment:selectedEnvironment,seed:$('seed').value === '' ? NaN : Number($('seed').value), horizon:$('horizon').value === '' ? NaN : Number($('horizon').value), mode:$('mode').value, source:$('source').value,...(env().bandit?{...(!env().context?{schedule:env().drift?$('schedule').value:'stationary'}:{}),epsilon}: {}),...(env().energy?{startLevel:readNumeric('energy-start'),harvestProbability:readNumeric('harvest-probability')}:{}) ,
    ...(env().detour?{crossProbability:readNumeric('cross-probability')}:{}) ,
    ...(env().room?{initialMoisture:readNumeric('initial-moisture'),initialEnergy:readNumeric('initial-energy'),observationMode:$('observation-mode').value,
      guard:$('moisture-guard').checked,rewardMode:$('reward-mode').value,penalty:$('reward-mode').value==='proxy'?readNumeric('room-penalty'):0,
      shapingGamma:$('reward-mode').value==='shaped'?readNumeric('shaping-gamma'):1}:{} )};
}
function remember() {
  if (importedDraft) return;
  try {
    localStorage.setItem(storageKey(), JSON.stringify({schemaVersion:1, config:config(), action:Number(manualPreference)}));
    $('storage-status').textContent = 'Draft saved locally.';
  } catch {
    $('storage-status').textContent = 'Device storage is unavailable or full. Draft remains in this tab only.';
  }
}
function showMode() {
  const room=env().room;
  $('room-penalty-field').hidden=!room||$('reward-mode').value!=='proxy';
  $('shaping-gamma-field').hidden=!room||$('reward-mode').value!=='shaped';
  if(room){
    const coarse=$('observation-mode').value==='coarse';
    const threshold=[...$('mode').options].find(option=>option.value==='threshold');
    if(threshold)threshold.disabled=coarse;
    if(coarse&&$('mode').value==='threshold')$('mode').value='manual';
  }
  $('action-field').hidden = $('mode').value !== 'manual';
  $('code-field').hidden = $('mode').value !== 'code';
  $('epsilon-field').hidden = !usesEpsilon($('mode').value)||!env().bandit;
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
  const modelSource=$('model-source-link');
  if(modelSource)modelSource.setAttribute('href',modelSource.dataset.sourceRoot+modelSourceFile(model));
  $('mode').replaceChildren(...model.modes.map(mode=>new Option(modeLabel(mode,model),mode)));
  $('action').replaceChildren(...model.actions.map((name,i)=>new Option(name,String(i))));
  const learning=$('learning-inspection');
  learning.hidden=Boolean(model.stateFields.length);
  learning.open=Boolean(model.bandit&&!model.context);
  learning.querySelector('summary').textContent=model.context?'Inspect pooled counts and mean feedback':'Inspect counts and mean feedback';
  $(model.bandit?'bandit-learning-slot':'learning-home').append(learning);
  $('bandit-feedback').hidden=!model.bandit;
  $('bandit-regret-card').hidden=!model.bandit;
  $('sample-spread-note').hidden=!model.bandit;
  $('timeline-hint').textContent=model.bandit?'Scroll within the table for more decisions or columns.':'Scroll the table sideways if columns are out of view.';
  $('schedule-field').hidden=!model.drift;
  $('energy-start-field').hidden=!model.energy;
  $('harvest-probability-field').hidden=!model.energy;
  sequentialTools?.selectEnvironment(id);
  $('prepare').hidden=!requiresPreparation(model);
  $('mask-observation-field').hidden=!model.prepare;
  $('cross-probability-field').hidden=!model.detour;
  $('room-outcomes').hidden=!model.room;
  for(const field of document.querySelectorAll('.room-field,.room-column'))field.hidden=!model.room;
  for(const field of document.querySelectorAll('.mask-column'))field.hidden=!model.prepare;
  $('context-observation').hidden=!model.context;
  $('context-matrix-section').hidden=!model.context;
  $('selection-scope').hidden=!model.context;
  if($('evaluation-panel'))$('evaluation-panel').hidden=!model.context;
  for(const column of document.querySelectorAll('.bandit-column,.sample-spread'))column.hidden=!model.bandit;
  for(const column of document.querySelectorAll('.context-column'))column.hidden=!model.context;
  for(const column of document.querySelectorAll('.model-period-column'))column.hidden=!model.bandit||model.context;
  if($('compare-run')){
    $('comparison-panel').hidden=Boolean(model.energy||model.detour||model.room);
    $('comparison-policy').replaceChildren(...comparisonModes(model).map(mode=>new Option(mode==='fixed'?'Fixed':modeLabel(mode,model),mode)));
    $('comparison-regret').hidden=!model.bandit;
    $('period-breakdown').hidden=!model.bandit||model.context;
    $('context-breakdown').hidden=!model.context;
    $('comparison-history').hidden=!model.bandit;
    for(const column of document.querySelectorAll('.comparison-bandit-column'))column.hidden=!model.bandit;
    $('comparison-explanation').textContent=model.bandit
      ? model.context?'Compare fresh online learning runs with the same Decisions, context model and mixed seed list. Each trial starts with fresh estimates. Expected regret uses the teaching oracle, not observed alternatives. These are online learning comparisons, not frozen-policy evaluation.':'Compare fresh online learning runs with the same maximum Decisions and reward schedule above. Each trial starts with fresh estimates and a reproducible mixed seed. Match the seed, trials and budget across policies. Expected regret uses the teaching oracle, not observed alternatives. These samples do not establish independent statistical evidence or frozen-policy performance.'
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
  $('energy-start').value=c.startLevel??1;
  $('harvest-probability').value=c.harvestProbability??0.5;
  $('cross-probability').value=c.crossProbability??.75;
  $('initial-moisture').value=c.initialMoisture??3;
  $('initial-energy').value=c.initialEnergy??3;
  $('observation-mode').value=c.observationMode??'full';
  $('moisture-guard').checked=c.guard??false;
  $('reward-mode').value=c.rewardMode??'proxy';
  $('room-penalty').value=c.penalty??0;
  $('shaping-gamma').value=c.shapingGamma??1;
  manualPreference=String(c.action??0);
  $('action').value=manualPreference;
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
  const active=mainBusy(), comparing=comparisonBusy(), evaluating=evaluationBusy(), sequential=sequentialBusy(), batchBusy=comparing||evaluating||sequential;
  sequentialTools?.syncBlocked(active||comparing||evaluating);
  const contextReady=!requiresPreparation(env())||(worker&&ready&&phase==='ready');
  const legal=!env().prepare||$('mode').value!=='manual'||manualActionAvailable();
  $('prepare').disabled=!requiresPreparation(env())||active||batchBusy||Boolean(worker&&ready);
  $('run').disabled=active||batchBusy||!contextReady||!legal;
  $('step').disabled=active||batchBusy||!contextReady||!legal;
  $('action').disabled=active||batchBusy||!contextReady;
  $('reset').disabled=batchBusy;
  $('restore').disabled=batchBusy;
  for(const id of ['seed','horizon','mode','source','schedule','epsilon','energy-start','harvest-probability','cross-probability','initial-moisture','initial-energy','observation-mode','moisture-guard','reward-mode','room-penalty','shaping-gamma','environment','import-run','return-draft']) if ($(id)) $(id).disabled=batchBusy;
  $('import-use').disabled=batchBusy||!imported;
  if ($('compare-run')) {
    $('compare-run').disabled=active||batchBusy||Boolean(env().energy||env().detour||env().room);
    $('compare-pause').disabled=comparePhase!=='running';
    $('compare-resume').disabled=comparePhase!=='paused';
    $('compare-cancel').disabled=!comparing;
    for (const id of ['comparison-seed','comparison-trials','comparison-policy','comparison-epsilon']) $(id).disabled=batchBusy;
    $('history-select').disabled=batchBusy||!comparisonHistory.length;
    $('history-clear').disabled=batchBusy||!comparisonHistory.length;
  }
  if($('eval-run')){
    $('eval-run').disabled=active||batchBusy||!env().context;
    $('eval-pause').disabled=evalPhase!=='running';
    $('eval-resume').disabled=evalPhase!=='paused';
    $('eval-cancel').disabled=!evaluating;
    for(const id of ['eval-policy','eval-train-seed','eval-train-horizon','eval-epsilon','eval-seed','eval-horizon','eval-trials'])$(id).disabled=active||batchBusy;
  }
}
function killWorker() {
  clearTimeout(timer); clearTimeout(timeout);
  timer = timeout = null;
  if (worker) worker.terminate();
  worker = null;
  ++serial;
  waiting = ready = false;
  intent = null;preparedObservation=null;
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
function contextObservation(obs,context){
  return {counts:obs.contextCounts[context],means:obs.contextMeans[context]};
}
function renderContext(obs,model){
  if(!model.context)return;
  const text=stale?'Prepare experiment after editing the setup to observe a new context.'
    :trace.at(-1)?.truncated?'No next context — decision limit reached.'
    :worker&&ready&&obs?.context!==null&&obs?.context!==undefined?contextLabel(obs.context)
    :'Prepare experiment to observe the first context.';
  $('current-context').textContent=text;
  const body=$('context-matrix').tBodies[0];body.replaceChildren();
  for(const ctx of [0,1])for(const [i,name] of model.actions.entries()){
    const tr=body.insertRow(),th=createCell('th',contextLabel(ctx));th.scope='row';tr.append(th);
    const count=obs?.contextCounts?.[ctx]?.[i]??0,mean=count?displayNumber(obs.contextMeans[ctx][i]):'Unknown',spread=obs?.contextSD?.[ctx]?.[i];
    for(const value of [name,count,mean,Number.isFinite(spread)?Number(spread.toFixed(4)).toString():'—'])tr.append(createCell('td',value));
  }
}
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
    $('selection-scope').textContent='';
    return;
  }
  const ctx=last.observation.context;
  const before=model.context?contextObservation(last.observation,ctx):last.observation;
  const after=model.context?contextObservation(last.nextObservation,ctx):last.nextObservation;
  const selectedScope=model.context&&info.selectionScope==='pooled'?last.observation:before;
  if(model.context)$('selection-scope').textContent=`Selection scope: ${info.selectionScope==='pooled'?'Pooled estimates (ignoring context)':info.selectionScope==='context'?contextLabel(ctx)+' context estimates':'No estimates used for this choice'}. The update below describes the chosen context/action cell.`;
  for(const [i,name] of model.actions.entries()){
    const tr=candidates.insertRow(),th=createCell('th',name);th.scope='row';tr.append(th);
    for(const value of [observedMean(selectedScope,i),displayNumber(info.selectionEstimates[i]),displayNumber(info.ucbBonuses[i]),displayNumber(info.selectionScores[i])])tr.append(createCell('td',value));
  }
  writeDetails('bandit-update',[
    ...(model.context?[['Context',contextLabel(ctx)]]:[]),
    ['Selected action',model.actions[action]],['Count before',before.counts[action]],
    ['Observed mean before',observedMean(before,action)],['Reward',last.reward],
    ['Count after',after.counts[action]],['Observed mean after',observedMean(after,action)],
    ['Decision reason',reasonLabel(info.decisionReason)]
  ]);
  writeDetails('oracle-values',[
    model.context?['Context',contextLabel(oracle.context)]:['Model period',periodLabel(oracle.regime)],
    ...model.actions.map((name,i)=>[`${name} probability`,displayNumber(oracle.probabilities[i])]),
    ['Expected regret increment',displayNumber(oracle.regretIncrement)],['Cumulative expected regret',displayNumber(oracle.cumulativeRegret)]
  ]);
}
const currentObservation=()=>trace.at(-1)?.nextObservation??preparedObservation;
function manualActionAvailable(){
  const value=$('action').value,obs=currentObservation();
  return value!==''&&Boolean(obs?.actionMask?.[Number(value)]);
}
function renderMask(obs,model){
  if(!model.prepare)return;
  const usable=worker&&ready&&!stale&&obs?.actionMask;
  textMask('prepared-state',usable?formatState(obs,model):'Prepare experiment to observe the model.');
  const mask=usable?obs.actionMask:null;
  textMask('allowed-actions',mask?model.actions.filter((_,index)=>mask[index]).join(', ')||'None — episode ended.':'—');
  const action=$('action'),previous=action.value;
  for(const option of action.options)option.disabled=Boolean(mask&&!mask[Number(option.value)]);
  // Disabling options can itself change select.value in some browsers. Never
  // let this choose an implicit replacement in a live trajectory.
  if(!mask){
    action.value=manualPreference;
    textMask('mask-help','No live observation yet. Prepare experiment before stepping.');
  }else if(!mask.some(Boolean)){
    action.value='';
    textMask('mask-help','There are no available actions in this ended episode. Prepare a new experiment.');
  }else if($('mode').value!=='manual'){
    action.value=String(mask[Number(manualPreference)]?Number(manualPreference):mask.findIndex(Boolean));
    textMask('mask-help','The selected policy chooses only among permitted actions.');
  }else if(!trace.length&&preparedObservation===obs){
    const index=mask[Number(manualPreference)]?Number(manualPreference):mask.findIndex(Boolean);
    action.value=String(index);
    textMask('mask-help',`Prepared with ${model.actions[index]} selected; no decision has been made. Choose another permitted action if desired, then Step or Run.`);
  }else if(previous!==''&&mask[Number(previous)]){
    action.value=previous;
    textMask('mask-help','Unavailable actions are disabled by the actual model mask.');
  }else{
    action.value='';
    textMask('mask-help','The previous action is unavailable. Choose an allowed action before stepping.');
  }
}
function textMask(id,value){$(id).textContent=value;}
function renderRoom(last,model){
  if(!model.room)return;
  const oracle=last?.info?.oracle,breakdown=last?.info?.rewardBreakdown;
  $('room-band-steps').textContent=oracle?.bandSteps??'—';
  $('room-energy-used').textContent=oracle?.energyUsed??'—';
  $('room-low-violations').textContent=oracle?.lowViolations??'—';
  writeDetails('room-reward-breakdown',breakdown?[
    ['Base reward',displayNumber(breakdown.base)],['Penalty',displayNumber(breakdown.penalty)],
    ['Shaping reward',displayNumber(breakdown.shaping)],['Potential before',displayNumber(breakdown.phiBefore)],
    ['Potential after',displayNumber(breakdown.phiAfter)],['Actual reward',displayNumber(last.reward)]
  ]:[['Latest reward','No decision yet.']]);
  writeDetails('room-oracle',oracle?[
    ['True moisture before',oracle.beforeMoisture],['True moisture after',oracle.afterMoisture],
    ['In target band',oracle.inBand?'Yes':'No'],['Low violation',oracle.lowViolation?'Yes':'No'],
    ['Steps in target band',oracle.bandSteps],['Energy used',oracle.energyUsed],['Low violations',oracle.lowViolations]
  ]:[['Latest transition','No decision yet.']]);
}
function renderStateGraphic(obs,model){
  const graphic=$('state-graphic');graphic.replaceChildren();
  if(!obs||!model.stateFields.length)return;
  if(model.stateFields[0].key==='position'){
    graphic.className='state-graphic route-graphic';
    for(const [index,place] of (model.routePlaces??['Depot','Junction','Customer']).entries()){
      const node=createCell('span',place+(index===obs.state.position?' • Here':''));
      node.className=index===obs.state.position?'state-current':'';
      graphic.append(node);
    }
  }else if(model.room){
    graphic.className='state-graphic room-graphic';
    const visible=Object.hasOwn(obs.state,'moisture')?`Moisture: ${obs.state.moisture} tokens`:`Moisture present: ${obs.state.present?'Yes':'No'}`;
    graphic.append(createCell('span',visible),createCell('span',`Energy: ${obs.state.energy} tokens`));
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
  const obs = last?.nextObservation??preparedObservation;
  $('steps-value').textContent = obs?.steps ?? '—';
  $('reward-value').textContent = obs?.totalReward ?? '—';
  $('latest-reward').textContent = last?.reward ?? '—';
  renderBandit(last,model);renderContext(obs,model);renderMask(obs,model);renderRoom(last,model);
  $('evidence-label').textContent = trace.length
    ? `${stale?'Stale result — setup changed. ':''}Actual engine output · ${backend} · seed ${resultConfig.seed}${model.bandit?` · ${policyLabel(resultConfig)}${model.context?'':` · ${resultConfig.schedule} schedule`}`:''}${model.energy?` · start ${resultConfig.startLevel} · p=${resultConfig.harvestProbability} · ${modeLabel(resultConfig.mode,model)}`:''}${model.detour?` · crossing p=${resultConfig.crossProbability} · ${modeLabel(resultConfig.mode,model)}`:''}${model.room?` · ${resultConfig.observationMode} observation · ${resultConfig.rewardMode} reward · guard ${resultConfig.guard?'on':'off'}`:''} · ${model.evidence}`
    : preparedObservation?`Actual WebAssembly setup · seed ${resultConfig.seed} · no decision executed yet.`:`No executed results yet. ${model.rewardHint}`;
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
      if(model.room)row.push(t.info?.oracle?.inBand?'Yes':'No',t.info?.oracle?.lowViolation?'Yes':'No');
      if(model.bandit){row.push(reasonLabel(t.info?.decisionReason),displayNumber(t.info?.oracle?.regretIncrement));if(model.context)row.push(contextLabel(t.observation.context),contextLabel(t.nextObservation.context));else row.push(periodLabel(t.info?.oracle?.regime));}
      if(model.prepare)row.push(model.actions.filter((_,i)=>t.observation.actionMask[i]).join(', ')||'None',model.actions.filter((_,i)=>t.nextObservation.actionMask[i]).join(', ')||'None');
      for (const value of row) tr.append(createCell('td',value));
    }
  }
  const inspector = $('inspector');
  inspector.replaceChildren();
  const values = last ? [
    ['Previous decisions',last.observation.steps],
    ['Previous reward',last.observation.steps===0?'None yet':last.observation.lastReward],
    ...(model.context?[['Context before',contextLabel(last.observation.context)],['Next context',contextLabel(last.nextObservation.context)]]:[]),
    ...observedStateFields(last.observation,model).map(f=>['Previous '+f.name,f.format(last.observation.state[f.key])]),
    ['Action',model.actions[last.action]],['Reward',last.reward],
    ['Decisions after',obs.steps],
    ...observedStateFields(obs,model).map(f=>[f.name[0].toUpperCase()+f.name.slice(1)+' after',f.format(obs.state[f.key])]),
    ...(model.info?[['Outcome',model.info(last.info,last.action)]]:[]),
    ['Total reward after',obs.totalReward],
    ...(model.prepare?[['Allowed actions before',model.actions.filter((_,i)=>last.observation.actionMask[i]).join(', ')||'None'],['Allowed actions after',model.actions.filter((_,i)=>obs.actionMask[i]).join(', ')||'None']]:[]),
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
  if(env().prepare&&resultConfig?.mode==='manual'&&!manualActionAvailable()){intent=null;status('Choose an allowed action before continuing.','ready');return;}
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
    if(intent==='prepare'){preparedObservation=message.observation;intent=null;render();status(env().context?'Prepared — inspect the current context, then Step or Run.':'Prepared — inspect the current observation and allowed actions, then Step or Run.','ready');return;}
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
    status(`Complete — ${message.transition.terminated?'the model reached its natural end':'the decision limit was reached'}. ${freshActionPrompt()}`,'complete');
  } else if(env().prepare&&resultConfig.mode==='manual'&&!manualActionAvailable()){
    intent=null;stopReason='stepped';status('Selected action unavailable — choose an allowed action to continue.','ready');
  } else if (phase === 'paused') {
    status('Paused — no further decisions are scheduled.','paused');
  } else if (intent === 'step') {
    intent = null;
    stopReason = 'stepped';
    status('Ready for another decision.','ready');
  } else schedule();
}
function start(kind) {
  if(comparisonBusy()||evaluationBusy()||sequentialBusy())return;
  if(requiresPreparation(env())&&kind!=='prepare'&&!(worker&&ready&&phase==='ready'))return;
  const c = config();
  if (!validConfig(c)) {
    status(env().bandit?'Error: enter a valid seed (0–4294967295), Decisions 1–100, and Epsilon 0–1.':'Error: seed must be a whole number 0–4294967295 and Decisions must be 1–100.','error');
    return;
  }
  if (kind!=='prepare'&&worker && ready && phase==='ready') {
    if(c.mode==='manual'&&$('action').value!==''&&(!env().prepare||manualActionAvailable())){manualPreference=$('action').value;remember();}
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
function changed(event) {
  if(['energy-start','harvest-probability','cross-probability'].includes(event?.target?.id))sequentialTools?.invalidateShared();
  const existed = trace.length>0;
  if (worker) killWorker();
  if (existed && !stale) { stale=true; stopReason=stopReason??'configuration changed'; }
  const thresholdInvalid=env().room&&$('observation-mode').value==='coarse'&&$('mode').value==='threshold';
  showMode();remember();render();
  if($('compare-run'))renderComparison();
  if(thresholdInvalid){status('Threshold requires full moisture; Mode changed to Manual. Prepare experiment again.','idle');return;}
  status(existed?`Setup changed — previous results are stale. ${requiresPreparation(env())?'Prepare experiment starts a fresh experiment.':'Run or Step starts a fresh experiment.'}`:requiresPreparation(env())?'Ready to prepare with the edited setup.':'Ready to start with the edited setup.','idle');
}
for (const id of ['seed','horizon','source','mode','schedule','epsilon','energy-start','harvest-probability','cross-probability','initial-moisture','initial-energy','observation-mode','moisture-guard','reward-mode','room-penalty','shaping-gamma']) $(id).addEventListener(['mode','schedule','energy-start','harvest-probability','cross-probability','initial-moisture','initial-energy','observation-mode','moisture-guard','reward-mode'].includes(id)?'change':'input',changed);
$('action').addEventListener('change',()=>{if($('action').value!=='')manualPreference=$('action').value;remember();if(env().prepare&&manualActionAvailable())textMask('mask-help','Selected action is permitted by the actual model mask.');syncControls();});
if ($('environment')) $('environment').addEventListener('change',()=>{
  const next=$('environment').value;
  // Stop prior model; do not migrate its local data into the new model.
  killWorker(); clearRun(); resetComparison();resetEvaluation();
  sequentialTools?.endImportedDraft();
  importedDraft=false; imported=null; importSerial++; $('return-draft').hidden=true; $('import-preview').textContent='';
  setEnvironment(next); applyConfig(loadDraft()); resetToolDefaults();
  render(); status(requiresPreparation(env())?'Ready to prepare in the selected environment.':'Ready to start in the selected environment.','idle');
});
$('prepare').addEventListener('click',()=>start('prepare'));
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
  render();status(`Cancelled — received decisions are retained. ${requiresPreparation(env())?'Prepare experiment starts a fresh experiment.':'Run or Step starts a fresh experiment.'}`,'cancelled');
});
$('reset').addEventListener('click',()=>{
  killWorker(); clearRun();
  status(`${startPrompt()} Current setup retained.`,'idle');
});
$('restore').addEventListener('click',()=>{
  killWorker(); clearRun(); resetComparison();resetEvaluation(); applyConfig({...currentPreset(),action:0}); sequentialTools?.selectEnvironment(selectedEnvironment,{restore:true}); resetToolDefaults();
  remember(); status(`${startPrompt()} Original preset restored.`,'idle');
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
    imported={environment:environmentOf(value.config),seed:value.config.seed,horizon:value.config.horizon,mode:value.config.mode,source:value.config.source,...(getEnvironment(environmentOf(value.config)).bandit?{...(!getEnvironment(environmentOf(value.config)).context?{schedule:value.config.schedule??'stationary'}:{}),epsilon:value.config.epsilon??0.2}:{}),...(getEnvironment(environmentOf(value.config)).energy?{startLevel:value.config.startLevel??1,harvestProbability:value.config.harvestProbability??.5}:{}),
    ...(getEnvironment(environmentOf(value.config)).detour?{crossProbability:value.config.crossProbability??.75}:{}),
    ...(getEnvironment(environmentOf(value.config)).room?Object.fromEntries(Object.entries(defaultRoomParams).map(([key,fallback])=>[key,value.config[key]??fallback])):{})};
    $('import-preview').textContent=`Seed ${imported.seed} · ${imported.horizon} decisions · ${imported.mode} mode${getEnvironment(imported.environment).bandit?`${imported.schedule?` · ${imported.schedule} schedule`:''} · epsilon ${imported.epsilon}`:''}${getEnvironment(imported.environment).energy?` · start ${imported.startLevel} · p=${imported.harvestProbability}`:''}. Applying opens a tab-only draft; it will not run automatically.`;
    syncControls();
  } catch (e) { if (requestId===importSerial) $('import-preview').textContent=`Import rejected: ${e.message}`; }
});
$('import-use').addEventListener('click',()=>{
  if (!imported||comparisonBusy()||evaluationBusy()||sequentialBusy()) return;
  killWorker(); clearRun(); resetComparison();resetEvaluation();
  if(!importedDraft){importedFromEnvironment=selectedEnvironment;sequentialTools?.beginImportedDraft();}
  importedDraft=true; applyConfig(imported); resetToolDefaults(); render();
  $('return-draft').hidden=false;
  $('import-preview').textContent='Imported configuration is open in a separate draft. No code has run.';
  $('storage-status').textContent='Imported draft is tab-only. Original saved draft is preserved.';
  imported=null; $('import-use').disabled=true;
  status(requiresPreparation(env())?'Ready to prepare with the imported configuration.':'Ready to start with the imported configuration.','idle');
});
$('return-draft').addEventListener('click',()=>{
  killWorker(); clearRun(); resetComparison();resetEvaluation(); sequentialTools?.endImportedDraft();importedDraft=false; setEnvironment(importedFromEnvironment); applyConfig(loadDraft()); resetToolDefaults(); render();
  $('return-draft').hidden=true;
  $('import-preview').textContent='Returned to the saved local draft.';
  status(`${startPrompt()} Saved setup restored.`,'idle');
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
      calcWorker.postMessage({type:'calculateReturns',runId:generation,rewards,gamma,environment:environmentOf(resultConfig)});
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
  if($('eval-run')){for(const id of ['eval-policy','eval-train-seed','eval-train-horizon','eval-epsilon','eval-seed','eval-horizon','eval-trials']){$(id).value=$(id).defaultValue??'fixed';} $('eval-policy').value='fixed';}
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
  if($('compare-run'))$('comparison-epsilon-field').hidden=!env().bandit||!usesEpsilon($('comparison-policy').value);
}
function batchConfig(){
  const model=env(), mode=$('comparison-policy').value;
  return {environment:selectedEnvironment,mode,seed:readNumeric('comparison-seed'),horizon:readNumeric('horizon'),trials:readNumeric('comparison-trials'),
    ...(model.bandit?{...(!model.context?{schedule:model.drift?$('schedule').value:'stationary'}:{}),epsilon:usesEpsilon(mode)?readNumeric('comparison-epsilon'):0.2}:{})};
}
function matchConditions(a,b){
  return a.environment===b.environment&&a.seed===b.seed&&a.horizon===b.horizon&&a.trials===b.trials&&(a.schedule??'stationary')===(b.schedule??'stationary');
}
function sameBatchSettings(a,b){
  return matchConditions(a,b)&&a.mode===b.mode&&(!usesEpsilon(a.mode)||a.epsilon===b.epsilon);
}
function policyLabel(config){
  const label=modeLabel(config.mode,getEnvironment(config.environment));
  return usesEpsilon(config.mode)?`${label} (ε=${config.epsilon})`:label;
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
  select.replaceChildren(new Option('Latest batch','latest'),...comparisonHistory.map(batch=>new Option(`Batch ${batch.number}: ${policyLabel(batch.config)} · ${batch.config.schedule??'context model'}`,String(batch.number))));
  if(selectedBatch!=='latest'&&!comparisonHistory.some(batch=>String(batch.number)===selectedBatch))selectedBatch='latest';
  select.value=selectedBatch;
  const body=$('history-results').tBodies[0];body.replaceChildren();
  const current=batchConfig();
  for(const batch of comparisonHistory){
    const tr=body.insertRow(),th=createCell('th',batch.number);th.scope='row';tr.append(th);
    const c=batch.config;
    for(const value of [policyLabel(c),rangeLabel(batch.summary),rangeLabel(batch.summary.regret),batch.summary.n,`${matchConditions(c,current)?'Matches current conditions. ':'Different conditions. '}${getEnvironment(c.environment).label}${c.schedule?` · ${c.schedule}`:''} · seed ${c.seed} · ${c.horizon} decisions · ${c.trials} trials`])tr.append(createCell('td',value));
  }
  select.disabled=comparisonBusy()||evaluationBusy()||!comparisonHistory.length;
  $('history-clear').disabled=comparisonBusy()||evaluationBusy()||!comparisonHistory.length;
}
function renderComparison(){
  if(!$('compare-run'))return;
  showComparisonMode();
  const shown=viewedComparison(), summary=shown?.summary, config=shown?.config, model=getEnvironment(config?.environment??selectedEnvironment);
  $('compare-n').textContent=shown?.rows.length??'—';
  for(const [key,id] of [['mean','compare-mean'],['min','compare-min'],['max','compare-max']])$(id).textContent=displayNumber(summary?.[key]);
  for(const [key,id] of [['mean','compare-regret-mean'],['min','compare-regret-min'],['max','compare-regret-max']])$(id).textContent=displayNumber(summary?.regret?.[key]);
  const prior=config&&!sameBatchSettings(config,batchConfig());
  $('comparison-config').textContent=config?`${selectedBatch==='latest'?'':`Viewing completed batch ${shown.number}. `}${prior?'Previous comparison — settings changed. ':''}${model.label} · ${model.bandit?policyLabel(config):config.mode+' policy'}${model.bandit&&!model.context?` · ${config.schedule} schedule`:''} · base seed ${config.seed} · max ${config.horizon} decisions · ${config.trials} requested trials · ${shown.rows.length} received`:'';
  const body=$('comparison-results').tBodies[0];body.replaceChildren();
  const periods=$('period-results').tBodies[0];periods.replaceChildren();
  const contexts=$('context-results').tBodies[0];contexts.replaceChildren();
  for(const row of shown?.rows??[]){
    const tr=body.insertRow(),th=createCell('th',row.seed);th.scope='row';tr.append(th);
    const values=[row.totalReward,row.steps,row.terminated?'Terminated':row.truncated?'Truncated':'Unknown'];
    if(model.bandit)values.push(displayNumber(row.regret),countLabel(row.counts,model));
    for(const value of values)tr.append(createCell('td',value));
    if(model.context){
      const contextRow=contexts.insertRow(),seed=createCell('th',row.seed);seed.scope='row';contextRow.append(seed);
      for(const value of [countLabel(row.contextCounts[0],model),countLabel(row.contextRewardSums[0],model),countLabel(row.contextCounts[1],model),countLabel(row.contextRewardSums[1],model)])contextRow.append(createCell('td',value));
    }else if(model.bandit){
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
  if(mainBusy()||comparisonBusy()||evaluationBusy()||sequentialBusy()||env().energy||env().detour||env().room)return;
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
// Frozen evaluation has its own worker job, snapshot and export. The shared
// control lock permits at most one active simulation/comparison/evaluation.
function evalConfig(){
  return {environment:'context-study-v1',mode:$('eval-policy').value,trainSeed:readNumeric('eval-train-seed'),
    trainHorizon:readNumeric('eval-train-horizon'),epsilon:readNumeric('eval-epsilon'),evalSeed:readNumeric('eval-seed'),
    evalHorizon:readNumeric('eval-horizon'),trials:readNumeric('eval-trials')};
}
function killEvaluation(){
  clearTimeout(evalTimeout);evalTimeout=null;
  if(evalWorker)evalWorker.terminate();
  evalWorker=null;evalSerial++;
}
function evalStatus(text,state){
  evalPhase=state;$('eval-status').textContent=text;syncControls();
}
function renderEvaluation(){
  if(!$('eval-run'))return;
  const summary=evaluation?.summary,config=evaluation?.config,training=evaluation?.training,model=getEnvironment('context-study-v1');
  $('eval-n').textContent=evaluation?.rows.length??'—';
  for(const [key,id] of [['mean','eval-mean'],['min','eval-min'],['max','eval-max']])$(id).textContent=displayNumber(summary?.[key]);
  $('eval-regret-mean').textContent=displayNumber(summary?.regret?.mean);
  $('eval-regret-range').textContent=summary?.regret?`${displayNumber(summary.regret.min)}–${displayNumber(summary.regret.max)}`:'—';
  const current=evalConfig(),prior=config&&!Object.keys(current).every(key=>config[key]===current[key]);
  $('eval-config').textContent=config?`${prior?'Previous evaluation — settings changed. ':''}${policyLabel({...config,epsilon:config.epsilon})} · training setup seed ${config.trainSeed}, ${config.trainHorizon} decisions, ε=${config.epsilon} · holdout base seed ${config.evalSeed}, ${config.evalHorizon} decisions, ${config.trials} requested trials`:'';
  if(!evaluation)writeDetails('eval-training',[['Training','No evaluation yet.']]);
  else if(!evaluation.holdoutSeeds)writeDetails('eval-training',[['Training','Waiting for WebAssembly training/setup.']]);
  else{
    const details=training?[
      ['Training seed',training.seed],['Training decisions',training.steps],['Training total reward',training.totalReward],
      ['Training expected regret',displayNumber(training.regret)],
      ['New training counts',countLabel(training.contextCounts[0],model)],['New training reward sums',countLabel(training.contextRewardSums[0],model)],
      ['Practised training counts',countLabel(training.contextCounts[1],model)],['Practised training reward sums',countLabel(training.contextRewardSums[1],model)]
    ]:[['Training','None — prepared baseline; no policy fitted.']];
    if(evaluation.policyActions){
      details.push(['Frozen policy — New',model.actions[evaluation.policyActions[0]]],['Frozen policy — Practised',model.actions[evaluation.policyActions[1]]]);
    }else details.push(['Frozen policy','Uniform random; no learning or estimate updates in holdout.']);
    writeDetails('eval-training',details);
  }
  const body=$('eval-results').tBodies[0];body.replaceChildren();
  for(const row of evaluation?.rows??[]){
    const tr=body.insertRow(),th=createCell('th',row.seed);th.scope='row';tr.append(th);
    for(const value of [row.totalReward,displayNumber(row.regret),row.steps,countLabel(row.contextCounts[0],model),countLabel(row.contextCounts[1],model)])tr.append(createCell('td',value));
  }
  $('eval-export').disabled=!evaluation?.holdoutSeeds;
}
function resetEvaluation(){
  killEvaluation();evalPhase='idle';evaluation=null;
  if($('eval-run')){$('eval-status').textContent='Ready for a frozen-policy evaluation.';renderEvaluation();}
  syncControls();
}
function stopEvaluation(message,state='cancelled'){
  killEvaluation();
  if(evaluation){evaluation.stopReason=state;evaluation.summary=null;}
  renderEvaluation();evalStatus(`${message} — completed holdout rows retained; no aggregate for a partial batch.`,state);
}
function armEvaluationTimeout(){
  clearTimeout(evalTimeout);
  evalTimeout=setTimeout(()=>stopEvaluation('Error: evaluation worker timed out','error'),15000);
}
function startEvaluation(){
  if(mainBusy()||comparisonBusy()||evaluationBusy()||sequentialBusy()||!env().context)return;
  const c=evalConfig();
  const seed=n=>Number.isInteger(n)&&n>=0&&n<=4294967295;
  const horizon=n=>Number.isInteger(n)&&n>=1&&n<=100;
  if(!comparisonModes(env()).includes(c.mode)||!seed(c.trainSeed)||!seed(c.evalSeed)||!horizon(c.trainHorizon)||!horizon(c.evalHorizon)||!Number.isInteger(c.trials)||c.trials<2||c.trials>100||!Number.isFinite(c.epsilon)||c.epsilon<0||c.epsilon>1){
    evalStatus('Error: enter valid seeds, 1–100 decisions, 2–100 trials and training epsilon 0–1.','error');return;
  }
  if(c.trainSeed===c.evalSeed){evalStatus('Error: choose a different holdout base seed from the training seed.','error');return;}
  killEvaluation();
  evaluation={config:c,training:null,policyActions:null,holdoutSeeds:null,rows:[],summary:null,backend:null,engineVersion:null,stopReason:'partial'};
  renderEvaluation();evalStatus('Loading WebAssembly training and evaluation…','loading');
  const id=evalSerial;
  try{
    evalWorker=new Worker(new URL('worker.mjs',import.meta.url),{type:'module'});
    evalWorker.onmessage=({data})=>{
      if(id!==evalSerial||data.runId!==id)return;
      if(data.type==='error'){stopEvaluation('Error: '+data.message,'error');return;}
      if(data.type==='evaluationReady'){
        Object.assign(evaluation,{config:data.config,training:data.training,policyActions:data.policyActions,holdoutSeeds:data.holdoutSeeds,backend:data.backend,engineVersion:data.engineVersion});
        renderEvaluation();evalStatus('Running held-out evaluation · training/setup complete, policy frozen.','running');armEvaluationTimeout();
      }else if(data.type==='evaluationProgress'){
        evaluation.rows.push(data.row);renderEvaluation();
        if(evalPhase==='running')evalStatus(`Running held-out evaluation · ${data.completed} of ${c.trials} trials`,'running');
        if(evalPhase!=='paused')armEvaluationTimeout();
      }else if(data.type==='evaluationPaused'){
        clearTimeout(evalTimeout);evalStatus(`Paused evaluation · ${data.completed} of ${c.trials} trials`,'paused');
      }else if(data.type==='evaluationResumed'){
        evalStatus(`Running held-out evaluation · ${data.completed} of ${c.trials} trials`,'running');armEvaluationTimeout();
      }else if(data.type==='evaluationComplete'){
        Object.assign(evaluation,{config:data.config,training:data.training,policyActions:data.policyActions,holdoutSeeds:data.holdoutSeeds,rows:data.rows,summary:data.summary,backend:data.backend,engineVersion:data.engineVersion,stopReason:'complete'});
        killEvaluation();renderEvaluation();evalStatus('Evaluation complete — actual held-out runs; frozen policy not updated.','complete');
      }else stopEvaluation('Error: unexpected evaluation response','error');
    };
    evalWorker.onerror=event=>{event.preventDefault();if(id===evalSerial)stopEvaluation('Error: evaluation worker failed','error');};
    evalWorker.postMessage({type:'evaluateContext',runId:id,...c});armEvaluationTimeout();
  }catch{stopEvaluation('Error: could not start evaluation worker','error');}
}
if($('eval-run')){
  for(const id of ['eval-policy','eval-train-seed','eval-train-horizon','eval-epsilon','eval-seed','eval-horizon','eval-trials'])$(id).addEventListener(id==='eval-policy'?'change':'input',renderEvaluation);
  $('eval-run').addEventListener('click',startEvaluation);
  $('eval-pause').addEventListener('click',()=>{
    if(!evalWorker)return;evalStatus('Pausing evaluation…','pausing');evalWorker.postMessage({type:'pauseEvaluation',runId:evalSerial});armEvaluationTimeout();
  });
  $('eval-resume').addEventListener('click',()=>{
    if(!evalWorker)return;evalStatus('Resuming evaluation…','resuming');evalWorker.postMessage({type:'resumeEvaluation',runId:evalSerial});armEvaluationTimeout();
  });
  $('eval-cancel').addEventListener('click',()=>stopEvaluation('Evaluation cancelled'));
  $('eval-export').addEventListener('click',()=>{
    if(!evaluation?.holdoutSeeds)return;
    download(`rl-lab-evaluation-seed-${evaluation.config.evalSeed}.json`,JSON.stringify({schemaVersion:1,kind:'rl-lab-frozen-evaluation',...evaluation},null,2)+'\n');
  });
}
window.addEventListener('pagehide',()=>{
  const wasActive=Boolean(worker);
  killWorker(); killCalculator();
  renderCalculation();
  if($('returns-status'))$('returns-status').textContent=trace.length?'Open Returns to calculate from the trace.':'Make a decision to calculate a return.';
  if (comparisonBusy()) stopComparison('Cancelled by navigation');
  if(evaluationBusy())stopEvaluation('Cancelled by navigation');
  sequentialTools?.pagehide();
  if (wasActive) {
    stopReason='navigation';
    renderContext(trace.at(-1)?.nextObservation,env());renderMask(trace.at(-1)?.nextObservation,env());status(`Cancelled by navigation — received decisions are retained. ${requiresPreparation(env())?'Prepare experiment starts a fresh experiment.':'Run or Step starts a fresh experiment.'}`,'cancelled');
  }
});
window.addEventListener('pageshow',event=>{if(event.persisted)requestReturns();});
$('setup').disabled=false; if($('gamma')) $('gamma').disabled=false; $('startup-help').hidden=true;
sequentialTools=mountSequentialTools({onChange:syncControls,labId,environment:selectedEnvironment});
resetToolDefaults();render();renderEvaluation();status(startPrompt(),'idle');
