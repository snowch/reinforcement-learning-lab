const $ = id => document.getElementById(id);
const lab = $('experiment');
if (!lab) throw new Error('Missing experiment container');
const preset = JSON.parse(lab.dataset.preset);
const labId = lab.dataset.labId;
const storageKey = `rl-lab:v1:draft:${labId}`;
const noteKey = `rl-lab:v1:note:${labId}`;
const modeDescriptions = {
  manual: 'Choose Recall or Reread. Step makes one decision; Run repeats your selected action until the limit.',
  fixed: 'The rule always chooses Recall, regardless of earlier feedback.',
  random: 'The engine chooses an action at random.',
  learner: 'The learner tries each action once, then chooses the action with the highest observed mean reward.',
  code: 'Write an expression that returns an action from the current observations. Step evaluates it once per decision.',
};
const MODE_SET = Object.keys(modeDescriptions);
const actions = ['Recall','Reread'];
const MAX_IMPORT = 256 * 1024;
let worker = null, timeout = null, timer = null, serial = 0;
let waiting = false, ready = false, phase = 'idle', intent = null;
let trace = [], resultConfig = null, engineVersion = null, backend = null, stopReason = null, stale = false;
let imported = null, importedDraft = false, importSerial = 0;

function validConfig(c, requireAscii = false) {
  return c && Number.isInteger(c.seed) && c.seed >= 0 && c.seed <= 4294967295 &&
    Number.isInteger(c.horizon) && c.horizon >= 1 && c.horizon <= 100 && MODE_SET.includes(c.mode) &&
    typeof c.source === 'string' && c.source.length <= 256 &&
    (!requireAscii || !/[^\x09\x0a\x0d\x20-\x7e]/u.test(c.source));
}
function config() {
  return {seed:$('seed').value === '' ? NaN : Number($('seed').value), horizon:$('horizon').value === '' ? NaN : Number($('horizon').value), mode:$('mode').value, source:$('source').value};
}
function remember() {
  if (importedDraft) return;
  try {
    localStorage.setItem(storageKey, JSON.stringify({schemaVersion:1, config:config(), action:Number($('action').value)}));
    $('storage-status').textContent = 'Draft saved locally.';
  } catch {
    $('storage-status').textContent = 'Device storage is unavailable or full. Draft remains in this tab only.';
  }
}
function showMode() {
  $('action-field').hidden = $('mode').value !== 'manual';
  $('code-field').hidden = $('mode').value !== 'code';
  $('mode-help').textContent = modeDescriptions[$('mode').value];
}
function loadDraft() {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (saved?.schemaVersion===1 && validConfig(saved.config) && [0,1].includes(saved.action)) {
      $('storage-status').textContent = 'Local draft restored; no results have been rerun.';
      return {...saved.config, action:saved.action};
    }
    $('storage-status').textContent = 'New draft. Changes are saved on this device.';
  } catch {
    $('storage-status').textContent = 'Could not restore local storage. Starting with the preset; changes may be tab-only.';
  }
  return {...preset, action:0};
}
function applyConfig(c) {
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
  $('run').disabled = busy || phase === 'paused';
  $('step').disabled = busy || phase === 'paused';
  $('pause').disabled = !(phase === 'running' || (phase === 'loading' && intent === 'run'));
  $('resume').disabled = phase !== 'paused';
  $('cancel').disabled = !(busy || phase === 'paused');
  $('action').disabled = busy || phase === 'paused';
  $('export').disabled = trace.length === 0;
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
  trace = []; resultConfig = null; engineVersion = null; backend = null; stopReason = null; stale = false;
  render();
}
function createCell(tag, value) {
  const cell = document.createElement(tag);
  cell.textContent = value;
  return cell;
}
function render() {
  const last = trace.at(-1);
  const obs = last?.nextObservation;
  $('steps-value').textContent = obs?.steps ?? '—';
  $('reward-value').textContent = obs?.totalReward ?? '—';
  $('latest-reward').textContent = last?.reward ?? '—';
  $('evidence-label').textContent = trace.length
    ? `${stale?'Stale result — setup changed. ':''}Actual engine output · ${backend} · seed ${resultConfig.seed} · simulated feedback, not measured learning.`
    : 'No executed results yet. Reward is 1 for synthetic success, 0 otherwise.';
  const body = $('timeline').tBodies[0];
  body.replaceChildren();
  if (last) {
    for (const t of trace) {
      const tr = body.insertRow();
      const th = createCell('th',t.step); th.scope='row'; tr.append(th);
      for (const value of [actions[t.action],t.reward,t.nextObservation.totalReward,t.actionSource]) tr.append(createCell('td',value));
    }
  }
  const inspector = $('inspector');
  inspector.replaceChildren();
  const values = last ? [
    ['Previous decisions',last.observation.steps],
    ['Previous reward',last.observation.lastReward===-1?'None yet':last.observation.lastReward],
    ['Action',actions[last.action]],['Reward',last.reward],
    ['Decisions after',obs.steps],['Total reward after',obs.totalReward],
    ['Terminated',last.terminated?'Yes':'No'],['Truncated',last.truncated?'Yes':'No']
  ] : [['Last transition','No decision yet.']];
  for (const [key,value] of values) inspector.append(createCell('dt',key),createCell('dd',value));
  const estimates = $('estimates').tBodies[0];
  estimates.replaceChildren();
  for (const [index, name] of actions.entries()) {
    const tr=estimates.insertRow(), th=createCell('th',name); th.scope='row';tr.append(th);
    tr.append(createCell('td',obs?.counts[index] ?? '—'),createCell('td',obs?.counts[index] ? Number(obs.means[index].toFixed(4)).toString() : 'Unknown'));
  }
  $('export').disabled = trace.length === 0;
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
    status('Complete — the decision limit was reached. Run or Step starts another trial.','complete');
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
  status(existed?'Setup changed — previous results are stale. Run or Step starts a fresh experiment.':'Ready to start with the edited setup.','idle');
}
for (const id of ['seed','horizon','source','mode']) $(id).addEventListener(id==='mode'?'change':'input',changed);
$('action').addEventListener('change',remember);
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
  killWorker(); clearRun(); applyConfig({...preset,action:0});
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
  const value={schemaVersion:1,kind:'rl-lab-run',labId,engineVersion,backend,config:resultConfig,transitions:trace,stopReason:stopReason??(phase==='paused'?'paused':'partial')};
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
    if (value?.schemaVersion!==1 || value.kind!=='rl-lab-run' || value.engineVersion!=='study-v1' || value.backend!=='WebAssembly' || !validConfig(value.config,true)) throw Error('Not a compatible study-v1 experiment.');
    imported={seed:value.config.seed,horizon:value.config.horizon,mode:value.config.mode,source:value.config.source};
    $('import-preview').textContent=`Seed ${imported.seed} · ${imported.horizon} decisions · ${imported.mode} mode. Applying opens a tab-only draft; it will not run automatically.`;
    $('import-use').disabled=false;
  } catch (e) { if (requestId===importSerial) $('import-preview').textContent=`Import rejected: ${e.message}`; }
});
$('import-use').addEventListener('click',()=>{
  if (!imported) return;
  killWorker(); clearRun(); importedDraft=true; applyConfig(imported);
  $('return-draft').hidden=false;
  $('import-preview').textContent='Imported configuration is open in a separate draft. No code has run.';
  $('storage-status').textContent='Imported draft is tab-only. Original saved draft is preserved.';
  $('import-use').disabled=true;
  status('Ready to start with the imported configuration.','idle');
});
$('return-draft').addEventListener('click',()=>{
  killWorker(); clearRun(); importedDraft=false; applyConfig(loadDraft());
  $('return-draft').hidden=true;
  $('import-preview').textContent='Returned to the saved local draft.';
  status('Ready to start. Saved setup restored.','idle');
});
window.addEventListener('pagehide',()=>{
  const wasActive=Boolean(worker);
  killWorker();
  if (wasActive) {
    stopReason='navigation';
    status('Cancelled by navigation — received decisions are retained. Run or Step starts a fresh experiment.','cancelled');
  }
});
render();status('Ready to start.','idle');
