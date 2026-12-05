import { mkdir, readFile, writeFile, copyFile, readdir, rm, stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sequentialToolsBody } from './sequential-tools-page.mjs';
import { personalStudyBody, personalStudyAssets } from './personal-study-page.mjs';
import { pythonRunnerBody, pythonRunnerAssets, validatePythonActivity, SOURCE_LIMIT } from './python-runner-page.mjs';
import { environments, defaultEnvironment, getEnvironment, modeLabel, comparisonModes, defaultBanditParams, validBanditParams, defaultEnergyParams, validEnergyParams, defaultDetourParams, defaultRoomParams, validDetourParams, validRoomParams, modelSourceFile } from '../web/environments.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist');
const get = async (file) => JSON.parse(await readFile(path.join(root, file), 'utf8'));
const h = (s) => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;');
const paragraphs = (lines) => lines.map(line => `<p>${h(line)}</p>`).join('\n');
const list = (lines) => `<ol>${lines.map(line=>`<li>${h(line)}</li>`).join('')}</ol>`;
const check = (condition, message) => { if (!condition) throw new Error(message); };
const nonempty = x => typeof x === 'string' && x.trim().length > 0;
const strArray = x => Array.isArray(x) && x.length > 0 && x.every(nonempty);
const slug = x => typeof x === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(x);
const pythonActivities=new Map();
const pythonSourceFiles=new Set();
async function loadPythonActivity(lesson){
  const spec=lesson.python;
  check(spec&&typeof spec==='object'&&!Array.isArray(spec),`${lesson.id}: missing Python source paths`);
  const files=['starter','exercise','reference'].map(name=>spec[name]);
  check(new Set(files).size===3,`${lesson.id}: Python drafts need three independent files`);
  const actualRoot=await realpath(path.join(root,'examples'));
  const code={profile:spec.profile??'numpy'};
  for(const [name,file] of ['starter','exercise','reference'].map(name=>[name,spec[name]])){
    check(typeof file==='string'&&/^examples\/(?:[a-z0-9][a-z0-9_-]*\/)*[a-z0-9][a-z0-9_-]*\.py$/.test(file),`${lesson.id}: invalid Python ${name} path`);
    const absolute=await realpath(path.join(root,file));
    const relative=path.relative(actualRoot,absolute);
    check(relative&&!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative),`${lesson.id}: Python source must remain inside examples`);
    const info=await stat(absolute);
    check(info.isFile()&&info.size<=SOURCE_LIMIT,`${lesson.id}: Python ${name} source file exceeds 64 KiB or is not a file`);
    code[name]=new TextDecoder('utf-8',{fatal:true}).decode(await readFile(absolute));
    pythonSourceFiles.add(file);
  }
  validatePythonActivity(code,lesson.id);
  pythonActivities.set(lesson.id,code);
}
const allowedTools = ['returns','comparison','evaluation','planning','learning','prediction-comparison','control-evaluation','tabular','tabular-fixture','tabular-evaluation'];
function validatePreset(p, id) {
  check(p && Number.isInteger(p.seed) && p.seed>=0 && p.seed<=4294967295, `${id}: invalid seed`);
  const env=getEnvironment(p.environment);
  check(env && validDetourParams(p,env)&&validRoomParams(p,env),`${id}: invalid detour or room parameters`);
  check(env && validEnergyParams(p,env), `${id}: invalid energy model parameters`);
  check(env && validBanditParams(p,env), `${id}: invalid bandit parameters`);
  check(env && env.modes.includes(p.mode), `${id}: invalid mode`);
  check((p.source===undefined && p.mode!=='code') || nonempty(p.source) && p.source.length<=256, `${id}: invalid source`);
  check(p.horizon===undefined || Number.isInteger(p.horizon) && p.horizon>=1 && p.horizon<=100, `${id}: invalid horizon`);
  check(!p.tools?.some(tool=>['tabular','tabular-fixture','tabular-evaluation'].includes(tool))||env.detour,`${id}: tabular tools require detour-route-v1`);
  check(!p.tools?.some(tool=>['tabular-fixture','tabular-evaluation'].includes(tool))||p.tools.includes('tabular'),`${id}: tabular fixture/eval require tabular settings`);
  check(!p.tools?.includes('prediction-comparison')||p.tools.includes('learning'),`${id}: prediction comparison requires learning settings`);
  check(!p.tools?.some(tool=>['planning','learning','prediction-comparison','control-evaluation'].includes(tool))||env.energy,`${id}: sequential tools require energy-mdp-v1`);
  check(!p.tools?.includes('evaluation')||env.context, `${id}: frozen evaluation requires context-study-v1`);
  check(p.tools===undefined || Array.isArray(p.tools) && p.tools.every(tool=>allowedTools.includes(tool)), `${id}: invalid tools`);
  const unit=(value,max)=>typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=max;
  const budget=value=>Number.isInteger(value)&&value>=1&&value<=100;
  if(p.tabular!==undefined){
    const config=p.tabular;
    check(config&&typeof config==='object'&&['sarsa','q-learning'].includes(config.algorithm)&&Number.isInteger(config.seed)&&config.seed>=0&&config.seed<=4294967295&&
      budget(config.episodes)&&budget(config.horizon)&&unit(config.gamma,1)&&unit(config.alpha,1)&&unit(config.epsilon,1)&&
      (config.draft===undefined||['starter','exercise','reference'].includes(config.draft)),`${id}: invalid tabular preset`);
  }
  if(p.planning!==undefined){
    const config=p.planning;
    check(config&&typeof config==='object'&&['value-iteration','policy-iteration'].includes(config.algorithm)&&unit(config.gamma,.95)&&
      (config.initialPolicy===undefined||Array.isArray(config.initialPolicy)&&config.initialPolicy.length===2&&config.initialPolicy.every(action=>action===0||action===1)),`${id}: invalid planning preset`);
  }
  if(p.learning!==undefined){
    const config=p.learning;
    check(config&&typeof config==='object'&&['mc-first','mc-every','td0','mc-control'].includes(config.algorithm)&&
      Number.isInteger(config.seed)&&config.seed>=0&&config.seed<=4294967295&&budget(config.episodes)&&budget(config.horizon)&&unit(config.gamma,.95)&&
      (config.alpha===undefined||unit(config.alpha,1))&&(config.epsilon===undefined||unit(config.epsilon,1)),`${id}: invalid learning preset`);
  }
}
const home = await get('content/home.json');
const reference = await get('content/reference.json');
check(nonempty(home.title) && strArray(home.intro) && Array.isArray(home.sections), 'Invalid home');
for (const section of home.sections) check(nonempty(section.title) && strArray(section.paragraphs), 'Invalid home section');
check(nonempty(reference.title) && nonempty(reference.intro) && Array.isArray(reference.terms) && reference.terms.length, 'Invalid reference');
for (const term of reference.terms) check(nonempty(term.term) && nonempty(term.definition), 'Invalid reference term');
const chapters = await Promise.all((await readdir(path.join(root,'content/chapters'))).filter(f=>f.endsWith('.json')).sort().map(f=>get(`content/chapters/${f}`)));
chapters.sort((a,b)=>a.chapter-b.chapter);
const seen = new Set();
for (const chapter of chapters) {
  check(Number.isInteger(chapter.chapter) && chapter.chapter>=0 && nonempty(chapter.title) && Array.isArray(chapter.lessons) && chapter.lessons.length>0, 'Invalid chapter');
  for (const lesson of chapter.lessons) {
    check(slug(lesson.id) && !seen.has(lesson.id), `Invalid or duplicate lesson id: ${lesson.id}`);
    for (const key of ['title','summary','objective','prediction','exercise','feedback','takeaway']) check(nonempty(lesson[key]), `${lesson.id}: missing ${key}`);
    for (const key of ['intro','workedExample','instructions','interpretation','change']) check(strArray(lesson[key]), `${lesson.id}: invalid ${key}`);
    check(Array.isArray(lesson.prerequisites) && lesson.prerequisites.every(id=>seen.has(id)), `${lesson.id}: prerequisites must refer to earlier lesson IDs`);
    if(lesson.activity==='python'){
      check(lesson.preset===undefined,`${lesson.id}: a primary Python activity does not also mount the synthetic dashboard`);
      await loadPythonActivity(lesson);
    }else{
      check(lesson.python===undefined,`${lesson.id}: Python source requires activity=python`);
      if(lesson.activity==='personal-study') check(lesson.preset===undefined,`${lesson.id}: personal study uses the standalone tool, not a synthetic preset`);
      else {check(lesson.activity===undefined,`${lesson.id}: unknown activity`);validatePreset(lesson.preset, lesson.id);}
    }
    seen.add(lesson.id);
  }
}
const lessons = chapters.flatMap(chapter=>chapter.lessons.map(lesson=>({...lesson, chapter:chapter.chapter})));
// Preserve the exact original visual-model presets and local draft identities
// as optional inspectors while the corresponding lessons become code-first.
const inspectorRegistry=await get('content/native-inspectors.json');
check(inspectorRegistry.schemaVersion===1&&typeof inspectorRegistry.sourceCommit==='string'&&/^[a-f0-9]{40}$/.test(inspectorRegistry.sourceCommit)&&
  inspectorRegistry.presets&&typeof inspectorRegistry.presets==='object'&&!Array.isArray(inspectorRegistry.presets),'Invalid native inspector registry');
for(const [id,preset] of Object.entries(inspectorRegistry.presets)){
  check(slug(id)&&seen.has(id),`Unknown native inspector lesson: ${id}`);
  validatePreset(preset,`${id} inspector`);
}
const nativeInspectors=lessons.filter(lesson=>lesson.activity==='python'&&Object.hasOwn(inspectorRegistry.presets,lesson.id))
  .map(lesson=>({lesson,route:`inspectors/${lesson.id}/`,preset:inspectorRegistry.presets[lesson.id]}));
const inspectorByLesson=new Map(nativeInspectors.map(entry=>[entry.lesson.id,entry]));
const playgroundPreset=lessons[0].preset??inspectorRegistry.presets[lessons[0].id];
validatePreset(playgroundPreset,'native Playground');
const firstPythonLesson=lessons.find(lesson=>lesson.activity==='python');
const pythonReading=firstPythonLesson?await get('content/python-reading.json'):null;
if(pythonReading){
  check(nonempty(pythonReading.title)&&nonempty(pythonReading.intro)&&Array.isArray(pythonReading.sections)&&pythonReading.sections.length>0,'Invalid Python reading guide');
  for(const section of pythonReading.sections)check(nonempty(section.title)&&strArray(section.paragraphs)&&
    (section.code===undefined||nonempty(section.code))&&(section.expected===undefined||nonempty(section.expected)),'Invalid Python reading guide section');
}
check(lessons.length, 'No lessons');
const projectFiles=await readdir(path.join(root,'content/projects')).catch(error=>error.code==='ENOENT'?[]:Promise.reject(error));
const projects=await Promise.all(projectFiles.filter(name=>name.endsWith('.json')).sort().map(name=>get(`content/projects/${name}`)));
const projectIds=new Set();
for(const project of projects){
  check(slug(project.id)&&!projectIds.has(project.id),`Invalid or duplicate project ID: ${project.id}`);
  projectIds.add(project.id);
  check(nonempty(project.title)&&nonempty(project.summary)&&strArray(project.intro)&&nonempty(project.takeaway),`${project.id}: invalid project copy`);
  check(Array.isArray(project.prerequisites)&&project.prerequisites.every(id=>seen.has(id)),`${project.id}: invalid project prerequisites`);
  check(Array.isArray(project.sections)&&project.sections.length>0,`${project.id}: missing project sections`);
  for(const section of project.sections)check(nonempty(section.title)&&strArray(section.paragraphs)&&(section.steps===undefined||strArray(section.steps)),`${project.id}: invalid project section`);
  validatePreset(project.preset,project.id);
}
const lessonLink = (base,lesson) => `${base}lessons/${lesson.id}/`;
function chrome(title, base, body, lab=false) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; worker-src 'self'; frame-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'">
  <title>${h(title)} | Reinforcement Learning Lab</title>
  <link rel="icon" href="${base}assets/favicon.svg" type="image/svg+xml">
  <link rel="stylesheet" href="${base}assets/styles.css">
${lab ? `  <script type="module" src="${base}assets/workbench.mjs"></script>` : ''}
</head>
<body>
<a href="#main" class="skip">Skip to content</a>
<header class="site-header">
  <div class="nav-wrap"><a class="brand" href="${base}">RL Lab<span>Learn by deciding.</span></a>
  <nav aria-label="Main navigation">
    <a href="${base}#course">Course</a>
    <a href="${base}playground/">Playground</a>
    ${projects.length?`<a href="${base}projects/">Projects</a>`: ''}
    <a href="${base}reference/">Reference</a>
  </nav></div>
</header>
<main id="main" class="container">${body}</main>
<footer class="container site-footer"><a href="${base}using-the-workbench/">Using the workbench</a> · <a href="https://github.com/snowch/reinforcement-learning-lab/issues/1">Course development plan</a></footer>
</body></html>\n`;
}
const option = (value,label)=>`<option value="${h(value)}">${h(label)}</option>`;
function workbench(id,preset,base) {
  const env=getEnvironment(preset.environment);
  const playground=id==='playground';
  const initial={environment:defaultEnvironment,horizon:env.horizon,source:'steps % 2',...(env.bandit?defaultBanditParams:{}),...(env.energy?defaultEnergyParams:{}),...(env.detour?defaultDetourParams:{}),...(env.room?defaultRoomParams:{}),...preset};
  const toolVisible=tool=>playground || initial.tools?.includes(tool);
  const modelSource=modelSourceFile(env);
  return `<section class="workbench" id="experiment" data-lab-id="${h(id)}" data-environment="${h(initial.environment)}" data-bandit="${Boolean(env.bandit)}" data-preset="${h(JSON.stringify(initial))}" aria-labelledby="workbench-heading">
    <div class="workbench-title"><span class="eyebrow">Interactive experiment</span><h2 id="workbench-heading">${h(env.title)}</h2>
    <p id="model-description">${h(env.description)}</p><p class="hint">Visual model: C compiled to WebAssembly · <a id="model-source-link" data-source-root="${base}source/" href="${base}source/${modelSource}">C model source</a> · <a href="${base}assets/worker.mjs">Browser worker source</a></p></div>
    <fieldset class="config" id="setup" disabled><legend>Experiment setup</legend>
      <div class="field-grid">
        ${playground?`<div class="field"><label for="environment">Environment</label><select id="environment">${Object.entries(environments).map(([key,value])=>option(key,value.label)).join('')}</select></div>`:''}
        <div class="field"><label for="seed">Seed</label><input id="seed" type="number" inputmode="numeric" min="0" max="4294967295" step="1" value="${initial.seed}"></div>
        <div class="field"><label for="horizon">Decisions</label><input id="horizon" type="number" inputmode="numeric" min="1" max="100" step="1" value="${initial.horizon}"></div>
        <div class="field"><label for="mode">Mode</label><select id="mode">${env.modes.map(mode=>option(mode,modeLabel(mode,env))).join('')}</select></div>
        <div class="field" id="cross-probability-field" hidden><label for="cross-probability">Crossing probability</label><select id="cross-probability">${[0,.25,.5,.75,1].map(value=>option(value,String(value))).join('')}</select></div>
        <div class="field room-field" hidden><label for="initial-moisture">Initial moisture</label><select id="initial-moisture">${[0,1,2,3].map(value=>option(value,String(value))).join('')}</select></div>
        <div class="field room-field" hidden><label for="initial-energy">Initial energy</label><select id="initial-energy">${[0,1,2,3].map(value=>option(value,String(value))).join('')}</select></div>
        <div class="field room-field" hidden><label for="observation-mode">Observation mode</label><select id="observation-mode">${option('full','Full moisture')}${option('coarse','Coarse presence')}</select></div>
        <div class="field room-field" hidden><label for="reward-mode">Reward mode</label><select id="reward-mode">${option('proxy','Dry-count proxy')}${option('sparse','Sparse final')}${option('dense','Dense in-band')}${option('shaped','Potential-shaped sparse')}</select></div>
        <div class="field room-field" hidden><label class="mask-checkbox"><input type="checkbox" id="moisture-guard">Moisture guard</label><p class="hint">Prevents further drying at low moisture independently of the reward.</p></div>
        <div class="field" id="room-penalty-field" hidden><label for="room-penalty">Penalty per low step</label><input type="number" id="room-penalty" min="0" max="2" step="any" value="0"></div>
        <div class="field" id="shaping-gamma-field" hidden><label for="shaping-gamma">Shaping discount (gamma)</label><input type="number" id="shaping-gamma" min="0" max="1" step="any" value="1"></div>
        <div class="field" id="energy-start-field" hidden><label for="energy-start">Starting energy</label><select id="energy-start">${option(1,'1 (available)')}${option(2,'2 (full)')}</select></div>
        <div class="field" id="harvest-probability-field" hidden><label for="harvest-probability">Harvest probability</label><select id="harvest-probability">${[0,.25,.5,.75,1].map(value=>option(value,String(value))).join('')}</select></div>
        <div class="field" id="schedule-field" hidden><label for="schedule">Reward schedule</label><select id="schedule">${option('stationary','Stationary')}${option('drift','Drift after 20 decisions')}</select></div>
        <div class="field" id="epsilon-field" hidden><label for="epsilon">Epsilon</label><input id="epsilon" type="number" inputmode="decimal" min="0" max="1" step="any" value="${initial.epsilon??0.2}"></div>
        <div class="field context-observation" id="context-observation" hidden><span class="hint">Current context</span><strong id="current-context">Prepare experiment to observe the first context.</strong></div>
        <div class="field context-observation" id="mask-observation-field" hidden><span class="hint">Current observation</span><strong id="prepared-state">Prepare experiment to observe the model.</strong><p class="hint">Allowed actions: <span id="allowed-actions">—</span></p><p class="hint" id="mask-help"></p></div>
        <div class="field" id="action-field"><label for="action">Action</label><select id="action">${env.actions.map((action,i)=>option(i,action)).join('')}</select></div>
      </div>
      <p class="hint" id="mode-help"></p>
      <div id="code-field" hidden>
        <details><summary>Expression syntax</summary><p class="hint">A bounded arithmetic language, executed in WebAssembly. It is not Python or the model’s C source. Variables: <code>steps</code> (decisions completed), <code>lastReward</code> (−1 initially), <code>count0</code>, <code>count1</code>, <code>mean0</code>, <code>mean1</code> (0 before any choice). Operators: + − * / % and parentheses. Type a normal minus sign <code>-</code> for subtraction. % requires integers. Limits: 256 ASCII characters, 16 levels of parentheses, intermediate magnitude at most 1 billion. No loops or arbitrary code.</p></details>
        <label for="source">Policy expression</label>
        <p class="hint" id="source-help">Returns 0 for Recall or 1 for Reread. This expression executes in WebAssembly.</p>
        <textarea id="source" rows="2" maxlength="256" spellcheck="false" autocomplete="off" autocapitalize="off" aria-describedby="source-help">${h(initial.source)}</textarea>
      </div>
    </fieldset>
    <div class="actions" role="group" aria-label="Experiment controls">
      <button id="prepare" hidden disabled>Prepare experiment</button><button id="run" class="primary" disabled>Run</button><button id="step" disabled>Step</button><button id="pause" disabled>Pause</button><button id="resume" disabled>Resume</button><button id="cancel" disabled>Cancel</button><button id="reset" disabled>Reset</button>
    </div>
    <p class="status" id="run-status" role="status" aria-live="polite">Loading workbench…</p>
    <p id="startup-help" class="hint">Controls become available when the local workbench has loaded. If it does not load, check your connection and reload.</p>
    <noscript><p>This course text works without scripts, but the interactive experiments require JavaScript and WebAssembly.</p></noscript>
    <div class="metrics main-metrics" role="group" aria-label="Latest reported results">
      <div><span>Decisions made</span><strong id="steps-value">—</strong></div>
      <div><span>Total reward</span><strong id="reward-value">—</strong></div>
      <div><span>Latest reward</span><strong id="latest-reward">—</strong></div>
      <div id="bandit-regret-card" hidden><span>Cumulative expected regret</span><strong id="bandit-regret">—</strong></div>
    </div>
    <p class="hint" id="evidence-label">No executed results yet. ${h(env.rewardHint)}</p>
    <div id="state-view" class="state-view" hidden><h3>Model state</h3><div id="state-graphic" class="state-graphic" aria-hidden="true"></div><p id="state-value">No decision yet.</p><p id="state-outcome" class="hint"></p></div>
    <div id="bandit-feedback" hidden>
      <p class="hint">Expected regret uses the teaching model’s true rates, not an observed alternative reward.</p>
      <section id="context-matrix-section" hidden aria-labelledby="context-matrix-heading"><h3 id="context-matrix-heading">Observed feedback by context</h3><p class="hint">Each row is one familiarity/action cell. An unknown mean means no observed score. Scroll the table sideways if needed.</p>
        <div class="table-wrap" tabindex="0" role="region" aria-label="Observed feedback by context"><table id="context-matrix"><caption>Recorded context and activity estimates</caption><thead><tr><th scope="col">Familiarity</th><th scope="col">Activity</th><th scope="col">Times chosen</th><th scope="col">Mean reward</th><th scope="col">Sample spread (SD)</th></tr></thead><tbody></tbody></table></div>
      </section>
      <div id="bandit-learning-slot"></div>
      <p><strong>Latest decision reason:</strong> <span id="bandit-decision-reason">No decision yet.</span></p>
      <details id="bandit-inspection"><summary>Inspect estimates and decision</summary>
        <p id="selection-scope" class="hint" hidden></p><p>Counts and means describe observed chosen rewards. An unknown mean is not a zero reward. Selection estimates and scores are the values used <em>before</em> the action; a dash means unavailable or not used.</p>
        <p class="hint">Scroll the table sideways if needed. Displayed values are rounded; exports preserve full precision.</p>
        <div class="table-wrap" tabindex="0" role="region" aria-label="Candidate action estimates"><table id="bandit-candidates"><caption>Pre-action candidates</caption><thead><tr><th scope="col">Action</th><th scope="col">Observed mean before</th><th scope="col">Selection estimate</th><th scope="col">Bonus</th><th scope="col">Score</th></tr></thead><tbody></tbody></table></div>
        <p>After the chosen reward arrives, only the selected activity’s sample changes. The sample-average update adds the difference between reward and old mean divided by the new count; the first reward is the first mean.</p>
        <dl id="bandit-update"><dt>Latest update</dt><dd>No decision yet.</dd></dl>
      </details>
      <details id="bandit-oracle"><summary>Teaching oracle</summary><p>The model's true success rates are available here to help you evaluate the policy. They are not supplied to the choosing algorithm and do not reveal unchosen sampled outcomes.</p><dl id="oracle-values"><dt>Latest decision</dt><dd>No decision yet.</dd></dl></details>
    </div>
    <section id="room-outcomes" hidden aria-labelledby="room-outcome-heading"><h3 id="room-outcome-heading">Independent outcome measures</h3><p class="hint">These actual model outcomes are teaching evidence, not additional observations supplied to a coarse-observation policy. The target band is 1–2 abstract tokens.</p>
      <div class="metrics comparison-metrics" role="group" aria-label="Room outcome measures"><div><span>Steps in target band</span><strong id="room-band-steps">—</strong></div><div><span>Energy used</span><strong id="room-energy-used">—</strong></div><div><span>Low violations</span><strong id="room-low-violations">—</strong></div></div>
      <details id="room-breakdown-panel"><summary>Reward breakdown</summary><dl id="room-reward-breakdown"><dt>Latest reward</dt><dd>No decision yet.</dd></dl></details>
      <details id="room-oracle-panel"><summary>Room teaching oracle</summary><p>True moisture is separate from the coarse observation. The policy does not receive this teaching information.</p><dl id="room-oracle"><dt>Latest transition</dt><dd>No decision yet.</dd></dl></details>
    </section>
    <h3>Decision timeline</h3>
    <p class="hint table-hint" id="timeline-hint">Scroll the table sideways if columns are out of view.</p>
    <div class="table-wrap" id="timeline-wrap" tabindex="0" role="region" aria-label="Scrollable decision timeline">
      <table id="timeline"><caption>Executed decisions, in order.</caption>
      <thead><tr><th scope="col">Decision</th><th scope="col">Action</th><th scope="col">Reward</th><th scope="col">Total reward</th><th scope="col">Source</th><th class="state-column" scope="col"${env.stateFields.length?'':' hidden'}>State before</th><th class="state-column" scope="col"${env.stateFields.length?'':' hidden'}>State after</th><th class="bandit-column" scope="col" hidden>Decision reason</th><th class="bandit-column" scope="col" hidden>Regret increment (oracle)</th><th class="bandit-column model-period-column" scope="col" hidden>Model period (oracle)</th><th class="context-column" scope="col" hidden>Context before</th><th class="context-column" scope="col" hidden>Next context</th><th class="room-column" scope="col" hidden>In target band (oracle)</th><th class="room-column" scope="col" hidden>Low violation (oracle)</th><th class="mask-column" scope="col" hidden>Allowed before</th><th class="mask-column" scope="col" hidden>Allowed after</th></tr></thead>
      <tbody></tbody></table>
    </div>
    <details id="detail-inspection"><summary>Inspect the last transition</summary><p>Compare the observed values before and after one action. Terminated means a natural environment end; truncated means the selected decision limit stopped the run before a natural end. If both would coincide, termination takes priority.</p><dl id="inspector"><dt>Last transition</dt><dd>No decision yet.</dd></dl></details>
    <div id="learning-home"><details id="learning-inspection"${env.stateFields.length?' hidden':''}><summary>Inspect counts and mean feedback</summary>
      <p>Mean reward is the sum of rewards observed for that activity divided by how often that activity was chosen. These are descriptive estimates from observed feedback, not the model's hidden probabilities.</p>
      <table id="estimates"><caption>Observed feedback by activity</caption><thead><tr><th scope="col">Action</th><th scope="col">Times chosen</th><th scope="col">Mean reward</th><th scope="col" class="sample-spread" hidden>Sample spread (SD)</th></tr></thead><tbody><tr><th scope="row">Recall</th><td>—</td><td>Unknown</td></tr><tr><th scope="row">Reread</th><td>—</td><td>Unknown</td></tr></tbody></table>
      <p id="sample-spread-note" class="hint" hidden>Sample spread (standard deviation) describes variation among observed rewards; fewer than two observations give no sample spread. Counts, spread and bonuses are not confidence guarantees. Display rounded; export run retains full precision.</p>
    </details></div>
    ${toolVisible('returns')?`<details id="returns-panel"><summary>Returns</summary>
      <p>Calculate returns from the rewards in the executed timeline. Gamma is the weight multiplier for each additional decision. Gamma 0 retains only the first reward; gamma 1 gives each reward equal weight. Changing it does not run another simulation.</p>
      <label for="gamma">Discount (gamma)</label><input id="gamma" type="number" inputmode="decimal" min="0" max="1" step="any" value="1" disabled>
      <p class="status" id="returns-status" role="status">Make a decision to calculate a return.</p>
      <div class="metrics" role="group" aria-label="Calculated returns"><div><span>Undiscounted return</span><strong id="undiscounted-return">—</strong></div><div><span>Discounted return</span><strong id="discounted-return">—</strong></div></div>
      <p class="hint">Scroll the table sideways if needed. Weights start at 1, even when gamma is 0. Displayed values are rounded; exports retain full precision.</p>
      <div class="table-wrap" tabindex="0" role="region" aria-label="Return contributions"><table id="return-terms"><caption>Calculated reward contributions.</caption><thead><tr><th scope="col">Decision</th><th scope="col">Reward</th><th scope="col">Weight</th><th scope="col">Contribution</th></tr></thead><tbody></tbody></table></div>
    </details>`:''}
    ${toolVisible('comparison')?`<details id="comparison-panel"><summary>Compare seeds</summary>
      <p id="comparison-explanation">Run multiple fresh simulations using the same maximum Decisions as the setup above. Choose a prepared fixed or random policy. The seed mixer produces a reproducible sequence of trial seeds; the raw seeds are shown below. For a deterministic model such as the delivery route, these seeds affect the random policy choices, not the route itself. These are descriptive runs, not proof of independent samples or real-world effectiveness.</p>
      <div class="field-grid">
        <div class="field"><label for="comparison-seed">Base seed</label><input id="comparison-seed" disabled type="number" inputmode="numeric" min="0" max="4294967295" step="1" value="${initial.seed}"></div>
        <div class="field"><label for="comparison-trials">Trials</label><input id="comparison-trials" disabled type="number" inputmode="numeric" min="2" max="100" step="1" value="4"></div>
        <div class="field"><label for="comparison-policy">Comparison policy</label><select id="comparison-policy" disabled>${comparisonModes(env).map(mode=>option(mode,mode==='fixed'?'Fixed':modeLabel(mode,env))).join('')}</select></div>
        <div class="field" id="comparison-epsilon-field" hidden><label for="comparison-epsilon">Comparison epsilon</label><input id="comparison-epsilon" disabled type="number" inputmode="decimal" min="0" max="1" step="any" value="${initial.epsilon??0.2}"></div>
      </div>
      <div class="actions" role="group" aria-label="Comparison controls"><button id="compare-run" class="primary" disabled>Run comparison</button><button id="compare-pause" disabled>Pause comparison</button><button id="compare-resume" disabled>Resume comparison</button><button id="compare-cancel" disabled>Cancel comparison</button></div>
      <p class="status" id="comparison-status" role="status">Ready to compare seeds.</p><p id="comparison-config" class="hint"></p>
      <div class="metrics comparison-metrics" role="group" aria-label="Comparison summary">
        <div><span>Runs</span><strong id="compare-n">—</strong></div><div><span>Mean total reward</span><strong id="compare-mean">—</strong></div><div><span>Minimum</span><strong id="compare-min">—</strong></div><div><span>Maximum</span><strong id="compare-max">—</strong></div>
      </div>
      <div id="comparison-regret" class="metrics comparison-metrics" role="group" aria-label="Expected regret summary" hidden><div><span>Mean expected regret</span><strong id="compare-regret-mean">—</strong></div><div><span>Minimum expected regret</span><strong id="compare-regret-min">—</strong></div><div><span>Maximum expected regret</span><strong id="compare-regret-max">—</strong></div></div>
      <p class="hint">Each raw row is one completed trial; a natural end can use fewer decisions than the shared maximum. Scroll the table sideways if needed.</p>
      <div class="table-wrap" id="comparison-wrap" tabindex="0" role="region" aria-label="Comparison trials"><table id="comparison-results"><caption>Executed trials, in seed sequence.</caption><thead><tr><th scope="col">Seed</th><th scope="col">Total reward</th><th scope="col">Decisions</th><th scope="col">Stop reason</th><th scope="col" class="comparison-bandit-column" hidden>Expected regret</th><th scope="col" class="comparison-bandit-column" hidden>Action counts</th></tr></thead><tbody></tbody></table></div>
      <button id="compare-export" disabled>Export comparison</button>
      <details id="period-breakdown" hidden><summary>Period breakdown</summary><p>First 20 and later choices and total rewards come from each actual trial. The split is a descriptive view of both schedules, not an extra fitted policy.</p><p class="hint">Scroll the table sideways if needed.</p><div class="table-wrap" id="period-wrap" tabindex="0" role="region" aria-label="Trial period breakdown"><table id="period-results"><caption>Trial periods</caption><thead><tr><th scope="col">Seed</th><th scope="col">First 20 counts</th><th scope="col">First 20 reward</th><th scope="col">Later counts</th><th scope="col">Later reward</th></tr></thead><tbody></tbody></table></div></details>
      <details id="context-breakdown" hidden><summary>Context breakdown</summary><p>These counts and sums come from the chosen rewards within each familiarity group in each actual trial. Unknown alternatives remain unobserved. Scroll the table sideways if needed.</p><div class="table-wrap" tabindex="0" role="region" aria-label="Trial context breakdown"><table id="context-results"><caption>Trial context/action evidence</caption><thead><tr><th scope="col">Seed</th><th scope="col">New counts</th><th scope="col">New reward sums</th><th scope="col">Practised counts</th><th scope="col">Practised reward sums</th></tr></thead><tbody></tbody></table></div></details>
      <details id="comparison-history" hidden><summary>Completed comparisons</summary><p>Up to eight completed batches stay in this workbench tab until you restore its preset, switch environments or reload. When comparing policies, match environment, schedule (if applicable), base seed, decisions and trials. To test one condition such as schedule, keep the other settings constant.</p>
        <label for="history-select">View comparison batch</label><select id="history-select" disabled><option value="latest">Latest batch</option></select>
        <p class="hint">Scroll the summary table sideways if needed. Selecting a batch changes the raw result view above, not the experiment settings.</p>
        <div class="table-wrap" tabindex="0" role="region" aria-label="Completed comparison history"><table id="history-results"><caption>Completed batches, most recent first</caption><thead><tr><th scope="col">Batch</th><th scope="col">Policy</th><th scope="col">Reward mean (min–max)</th><th scope="col">Regret mean (min–max)</th><th scope="col">Runs</th><th scope="col">Settings</th></tr></thead><tbody></tbody></table></div>
        <button id="history-clear" disabled>Clear comparison history</button>
      </details>
    </details>`:''}
    ${toolVisible('evaluation')?`<details id="evaluation-panel" hidden><summary>Frozen-policy evaluation</summary>
      <p>Fit one contextual or context-blind policy on the declared training seed and budget, then freeze its action choices before running the held-out scenarios. Fixed and Uniform are baselines: no fitting is performed for them, and training fields identify the shared comparison setup. No held-out reward changes the frozen policy.</p>
      <div class="field-grid">
        <div class="field"><label for="eval-policy">Policy to evaluate</label><select id="eval-policy" disabled>${['fixed','uniform','pooled-epsilon','contextual-epsilon'].map(mode=>option(mode,mode==='fixed'?'Fixed':modeLabel(mode,getEnvironment('context-study-v1')))).join('')}</select></div>
        <div class="field"><label for="eval-train-seed">Training seed</label><input id="eval-train-seed" type="number" min="0" max="4294967295" step="1" inputmode="numeric" value="16" disabled></div>
        <div class="field"><label for="eval-train-horizon">Training decisions</label><input id="eval-train-horizon" type="number" min="1" max="100" step="1" inputmode="numeric" value="40" disabled></div>
        <div class="field"><label for="eval-epsilon">Training epsilon</label><input id="eval-epsilon" type="number" min="0" max="1" step="any" inputmode="decimal" value="0.2" disabled></div>
        <div class="field"><label for="eval-seed">Holdout base seed</label><input id="eval-seed" type="number" min="0" max="4294967295" step="1" inputmode="numeric" value="99" disabled></div>
        <div class="field"><label for="eval-horizon">Holdout decisions</label><input id="eval-horizon" type="number" min="1" max="100" step="1" inputmode="numeric" value="40" disabled></div>
        <div class="field"><label for="eval-trials">Holdout trials</label><input id="eval-trials" type="number" min="2" max="100" step="1" inputmode="numeric" value="4" disabled></div>
      </div>
      <div class="actions" role="group" aria-label="Evaluation controls"><button id="eval-run" class="primary" disabled>Run evaluation</button><button id="eval-pause" disabled>Pause evaluation</button><button id="eval-resume" disabled>Resume evaluation</button><button id="eval-cancel" disabled>Cancel evaluation</button></div>
      <p class="status" id="eval-status" role="status">Ready for a frozen-policy evaluation.</p><p id="eval-config" class="hint"></p>
      <h3>Training snapshot and frozen policy</h3><dl id="eval-training"><dt>Training</dt><dd>No evaluation yet.</dd></dl>
      <p class="hint">An unseen training estimate falls back to zero for frozen selection; ties select the first activity. Uniform remains random during evaluation, without learning. The two phases use distinct declared seeds.</p>
      <h3>Held-out results (no learning)</h3>
      <div class="metrics comparison-metrics" role="group" aria-label="Holdout summary"><div><span>Holdout runs</span><strong id="eval-n">—</strong></div><div><span>Mean total reward</span><strong id="eval-mean">—</strong></div><div><span>Minimum reward</span><strong id="eval-min">—</strong></div><div><span>Maximum reward</span><strong id="eval-max">—</strong></div><div><span>Mean expected regret</span><strong id="eval-regret-mean">—</strong></div><div><span>Regret range</span><strong id="eval-regret-range">—</strong></div></div>
      <p class="hint">Each row is an actual held-out synthetic trial. Scroll within the table for more rows or columns. Record or export these results before starting another evaluation.</p>
      <div class="table-wrap eval-table-wrap" tabindex="0" role="region" aria-label="Held-out trials"><table id="eval-results"><caption>Frozen-policy trial results</caption><thead><tr><th scope="col">Seed</th><th scope="col">Total reward</th><th scope="col">Expected regret</th><th scope="col">Decisions</th><th scope="col">New counts</th><th scope="col">Practised counts</th></tr></thead><tbody></tbody></table></div>
      <button id="eval-export" disabled>Export evaluation</button>
    </details>`:''}
    ${sequentialToolsBody(initial,playground)}
    <details><summary>Tools — save, import or restore</summary>
      <p>Experiment setup is kept on this device, if storage is available. Results are never regenerated on reload. No personal records are collected by these simulations.</p>
      <p id="storage-status" class="hint"></p>
      <div class="actions"><button id="restore" disabled>Restore preset</button><button id="export" disabled>Export run</button></div>
      <p><a href="${base}source/">Inspect and download the complete model and native replay source</a>.</p>
      <p>Export includes source, seed, actual trace and stop reason. Import previews a saved configuration in a separate tab-only draft. It does not run the code.</p>
      <label for="import-run">Import run</label><input type="file" id="import-run" disabled accept=".json,application/json">
      <p id="import-preview" role="status"></p><button id="import-use" disabled>Use imported configuration</button>
      <button id="return-draft" hidden>Return to saved draft</button>
    </details>
  </section>`;
}
async function page(route,content){ const target=path.join(out,route,'index.html'); await mkdir(path.dirname(target),{recursive:true}); await writeFile(target,content); }
await rm(out,{recursive:true,force:true});
await mkdir(path.join(out,'assets'),{recursive:true});
const cards=chapters.map(chapter=>`<section class="chapter"><p class="eyebrow">Chapter ${chapter.chapter}</p><h3>${h(chapter.title)}</h3><ul class="lesson-list">${chapter.lessons.map(lesson=>`<li><a href="${lessonLink('./',lesson)}">${h(lesson.title)}</a><p>${h(lesson.summary)}</p></li>`).join('')}</ul></section>`).join('');
await page('',chrome(home.title,'./',`<section class="hero"><p class="eyebrow">A hands-on course in decisions</p><h1>${h(home.title)}</h1>${paragraphs(home.intro)}<a class="button-link primary" href="${lessonLink('./',lessons[0])}">Start with the first lesson</a>${firstPythonLesson?` <p class="hint"><a href="./read-python/">Read this Python</a> — optional beginner guide.</p>`:''}</section><section id="course"><h2>Available lessons</h2><p>${lessons.length} available lesson${lessons.length===1?'':'s'} · Early course release. More chapters are planned; this index lists only the lessons in this build.</p>${cards}</section>${projects.length?`<section class="reading"><h2>Practical projects</h2><ul>${projects.map(project=>`<li><a href="./projects/${project.id}/">${h(project.title)}</a> — ${h(project.summary)}</li>`).join('')}</ul></section>`:''}${home.sections.map(section=>`<section class="reading"><h2>${h(section.title)}</h2>${paragraphs(section.paragraphs)}</section>`).join('')}`));
for (const [i,lesson] of lessons.entries()) {
  const base='../../', prior=lesson.prerequisites.map(id=>lessons.find(l=>l.id===id));
  const standalone=lesson.activity==='personal-study'||lesson.activity==='python';
  const openingCode=i===0&&lesson.activity==='python';
  const activity=lesson.activity==='personal-study'
    ? `<section class="reading callout"><h2>Try the local study tool</h2><p>You can use fictional practice instead of entering real personal information.</p><p><a class="button-link primary" href="${base}tools/study-experiment/">Open My study experiment</a></p><p><a href="${base}projects/adaptive-study/">Read the adaptive study project</a>.</p></section>`
    : lesson.activity==='python'
      ? pythonRunnerBody(lesson.id,pythonActivities.get(lesson.id),base,{compact:openingCode})
      : workbench(lesson.id,lesson.preset,base);
  await page(`lessons/${lesson.id}`,chrome(lesson.title,base,`<article>
  <div class="reading${openingCode?' opening-reading':''}"><p class="eyebrow">Chapter ${lesson.chapter} · Lesson ${i+1} of ${lessons.length}</p><h1>${h(lesson.title)}</h1><p class="lede">${h(lesson.summary)}</p>
  ${openingCode?`<p class="opening-links"><a href="${base}read-python/">Read this Python</a> (optional) · <a href="#python-source">Jump to Python source</a></p><p class="callout opening-prediction"><strong>Predict:</strong> ${h(lesson.prediction)}</p>`:`<p><strong>Before you start:</strong> ${prior.length?prior.map(p=>`<a href="${lessonLink(base,p)}">${h(p.title)}</a>`).join(', '):'Basic reading and arithmetic; no previous course lessons.'}</p>
  <p><strong>Learning objective:</strong> ${h(lesson.objective)}</p>${lesson.activity==='python'?`<p>${lesson.id===firstPythonLesson?.id?`<a href="${base}read-python/">Read this Python</a> (optional beginner guide) · `:''}<a href="#python-experiment">Jump to Python source</a></p>`:lesson.activity===undefined?'<p><a href="#experiment">Jump to experiment</a></p>':''}${paragraphs(lesson.intro)}
  <h2>Worked example</h2>${paragraphs(lesson.workedExample)}
  <h2>Predict and try</h2><p class="callout">${h(lesson.prediction)}</p>${list(lesson.instructions)}`}</div>
  ${activity}${standalone?`<script type="module" src="${base}assets/lesson-note.mjs"></script>`:''}
  <div class="reading">${openingCode?`<h2>Understand the program</h2><p><strong>Before you start:</strong> Basic reading and arithmetic; no previous course lessons or Python installation.</p><p><strong>Learning objective:</strong> ${h(lesson.objective)}</p>${paragraphs(lesson.intro)}<h2>Worked example</h2>${paragraphs(lesson.workedExample)}<h2>Try and inspect</h2>${list(lesson.instructions)}`:''}<h2>Make sense of the result</h2>${paragraphs(lesson.interpretation)}
  <h2>Change one thing</h2>${list(lesson.change)}
  <h2>Check your understanding</h2><p>${h(lesson.exercise)}</p>
  <label for="mastery-note">Your own explanation (optional)</label><textarea id="mastery-note" data-lesson-id="${h(lesson.id)}" rows="4" maxlength="2000"></textarea>${standalone?'<p class="hint" id="mastery-note-status" role="status"></p>':''}
  <details><summary>Reveal explanation</summary><p>${h(lesson.feedback)}</p></details>
  <h2>Takeaway</h2><p>${h(lesson.takeaway)}</p>${inspectorByLesson.has(lesson.id)?`<p class="hint">Optional: <a href="${base}${inspectorByLesson.get(lesson.id).route}">Open the native visual inspector</a>. This earlier C/WebAssembly visual teaching model is separate: its dynamics and random generator can differ from the Python environment. Use actual Python output to answer this lesson.</p>`:''}${lesson.activity==='python'&&lesson.chapter===7?`<p class="hint">Optional: <a href="${base}playground/">open the native WASM playground</a> and choose Stochastic delivery detour for a visual model inspection. Its random generator differs from this Python example; use Python output to answer this lesson.</p>`:''}
  <nav class="lesson-nav" aria-label="Lesson sequence">${i>0?`<a href="${lessonLink(base,lessons[i-1])}">← ${h(lessons[i-1].title)}</a>`:'<span></span>'}${i+1<lessons.length?`<a href="${lessonLink(base,lessons[i+1])}">${h(lessons[i+1].title)} →</a>`:`<a href="${base}#course">Course overview →</a>`}</nav>
  </div></article>`,!standalone));
}
if(nativeInspectors.length){
  await page('inspectors',chrome('Optional native inspectors','../',`<div class="reading"><p class="eyebrow">Separate visual references</p><h1>Optional native inspectors</h1><p>These C/WebAssembly visual experiments preserve the original model presets and saved native drafts from the corresponding lessons. The primary programming lessons execute complete Python programs. Their model dynamics, random generators and trajectories can differ. Use these inspectors for a separate model investigation, not as a substitute for running the lesson code.</p><ul>${nativeInspectors.map(({lesson,route})=>`<li><a href="../${route}">${h(lesson.title)}</a> · <a href="${lessonLink('../',lesson)}">Python lesson</a></li>`).join('')}</ul></div>`));
  for(const {lesson,route,preset} of nativeInspectors){
    const base='../../';
    await page(route.replace(/\/$/,''),chrome(`Native inspector: ${lesson.title}`,base,`<article><div class="reading"><p class="eyebrow">Optional visual reference · Chapter ${lesson.chapter}</p><h1>Native inspector: ${h(lesson.title)}</h1><p><a class="button-link" href="${lessonLink(base,lesson)}">Return to the Python lesson</a> · <a href="#experiment">Jump to experiment</a> · <a href="${base}inspectors/">All native inspectors</a></p><p>This is the earlier native C/WebAssembly teaching model, ${h(getEnvironment(preset.environment).title)}, not the lesson’s Python program or necessarily the same environment. It uses the original native preset and retains the previously saved native draft. Its dynamics, random generator and trace can differ from Python. Nothing runs automatically.</p></div>${workbench(lesson.id,preset,base)}</article>`,true));
  }
}
await page('playground',chrome('Playground','../',`<div class="reading"><p class="eyebrow">Independent workspace</p><h1>Playground</h1><p>Optional native C/WebAssembly visual workspace. Choose a model, inspect real transitions or bring back a native run export. This is separate from the editable Python programs in the primary lessons; each environment has its own local draft.</p></div>${workbench('playground',playgroundPreset,'../')}`,true));
if(projects.length){
  await page('projects',chrome('Practical projects','../',`<div class="reading"><h1>Practical projects</h1><p>Investigate a decision problem with original synthetic models and voluntary local tools. Compare simple baselines, interpret evidence and know when not to use learning.</p><ul>${projects.map(project=>`<li><a href="./${project.id}/">${h(project.title)}</a><p>${h(project.summary)}</p></li>`).join('')}</ul></div>`));
  for(const project of projects){
    const base='../../';
    const personalProject=project.id==='adaptive-study';
    const projectSection=(section,index)=>`<section id="project-step-${index+1}"><h2>${h(section.title)}</h2>${paragraphs(section.paragraphs)}${section.steps?list(section.steps):''}${index===1?`<p><a href="#experiment">Go to the workbench</a>${project.preset.tools?.includes('comparison')?' · <a href="#comparison-panel">Go to Compare seeds</a>':''}</p>`:(index===2||index===3)&&project.preset.tools?.includes('evaluation')?`<p><a href="#evaluation-panel">Go to Frozen-policy evaluation</a></p>`:''}</section>`;
    await page(`projects/${project.id}`,chrome(project.title,base,`<article><div class="reading"><p class="eyebrow">Applied decision laboratory</p><h1>${h(project.title)}</h1><p class="lede">${h(project.summary)}</p><p><strong>Before you start:</strong> ${project.prerequisites.map(id=>{const lesson=lessons.find(l=>l.id===id);return `<a href="${lessonLink(base,lesson)}">${h(lesson.title)}</a>`;}).join(', ')}</p>${paragraphs(project.intro)}${personalProject?`<p><a class="button-link primary" href="${base}tools/study-experiment/">Open My study experiment</a></p>`:''}${projectSection(project.sections[0],0)}${personalProject?`<p><a href="#project-step-2">Online comparison instructions</a> · <a href="#project-step-3">Frozen evaluation instructions</a></p>`:''}</div>
      ${workbench('project-'+project.id,project.preset,base)}
      <div class="reading">${project.sections.slice(1).map((section,index)=>projectSection(section,index+1)).join('')}<h2>Takeaway</h2><p>${h(project.takeaway)}</p><p><a href="${base}source/">Inspect and download the complete model and project source</a></p></div></article>`,true));
  }
}
await page('tools/study-experiment',chrome('My study experiment','../../',personalStudyBody('../../')));
await page('reference',chrome(reference.title,'../',`<div class="reading"><h1>${h(reference.title)}</h1><p>${h(reference.intro)}</p>${pythonReading?`<p><a href="../read-python/">Read this Python</a> — optional guide for the programming lessons.</p>`:''}<dl class="glossary">${reference.terms.map(t=>`<dt>${h(t.term)}</dt><dd>${h(t.definition)}</dd>`).join('')}</dl></div>`));
if(pythonReading)await page('read-python',chrome(pythonReading.title,'../',`<article class="reading"><p class="eyebrow">Optional programming reference</p><h1>${h(pythonReading.title)}</h1><p class="lede">${h(pythonReading.intro)}</p>${pythonReading.sections.map((section,index)=>`<section><h2 id="python-read-${index}">${h(section.title)}</h2>${paragraphs(section.paragraphs)}${section.code?`<pre class="python-reference-code" tabindex="0" role="region" aria-labelledby="python-read-${index}"><code>${h(section.code)}</code></pre>`:''}${section.expected?`<p class="hint">${h(section.expected)}</p>`:''}</section>`).join('')}<p><a class="button-link primary" href="${lessonLink('../',firstPythonLesson)}">Return to the first Python lesson</a></p><p><a href="../reference/">Reference glossary</a></p></article>`));
await page('getting-started',chrome('Getting started','../',`<div class="reading"><h1>Getting started</h1><p>Start with a complete, tiny Python/Gymnasium program. Select Run code to load the pinned local runtime and execute the Starter; read Program output, then change the action list and run again. No Python experience, account or local installation is required.</p><p><a class="button-link primary" href="${lessonLink('../',lessons[0])}">Open the first lesson</a></p><p><a href="../read-python/">Read this Python</a> explains the few syntax basics as you need them. <a href="../using-the-workbench/">Learn how to run, save and restore code.</a></p><p>Optional native visual inspectors use separate C/WebAssembly teaching models, not the lesson’s Python program or necessarily the same environment. The personal study tool is also separate and entirely voluntary.</p></div>`));
await page('using-the-workbench',chrome('Using the workbench','../',`<div class="reading"><h1>Run and inspect your code</h1><p>Start in a programming lesson. Choose Starter or Own exercise, read the complete Python source, then select Run code. The first run loads the lesson’s pinned local Python libraries; each run uses a new isolated worker, not a previous program’s namespace. Nothing executes automatically.</p><h2>Read, change and stop</h2><p>Program output displays actual stdout and errors. Read the result and change one named line; old output remains labelled as earlier evidence until another explicit run. Stop terminates the worker, including startup or a loop. Run again to start a fresh worker. Keep experiments small, use only trusted code, and never enter sensitive data.</p><h2>Save separate drafts and results</h2><p>Starter and Own exercise are independent editable local drafts. Reveal reference opens a separate read-only solution. Download source saves the selected complete Python program as a .py file. Download run saves the actual executed source, output and runtime metadata in JSON. Restore draft replaces only the selected editable draft with the lesson’s original; download any custom work you wish to keep first. Results are never regenerated on reload.</p><p><a href="../read-python/">Read this Python</a> — optional syntax guide.</p><h2>Optional native visual workbench</h2><p>The native visual workbench executes a separate C model compiled to WebAssembly. Its model dynamics and random generator can differ from Python. Some conceptual lessons and optional native inspectors use this visual model. In Manual mode, choose an available action. Contextual and action-masked models require Prepare experiment first: the worker reveals the current observation and permitted actions without taking a step. Step makes one decision; Run repeats until the model ends or reaches its limit. In Manual mode with a live action mask, Run stops before taking an unavailable repeated action.</p><h2>Control and repeat a visual run</h2><p>Pause stops scheduling new decisions; an already requested decision may finish first. Resume continues. Cancel stops the worker and retains received decisions. Reset clears the trace while retaining setup. Edits end the current worker and mark prior results stale. Use the same seed and actions for a repeatable trial. Contextual and action-masked models require Prepare experiment again before choosing in a new run.</p><h2>Inspect and save visual evidence</h2><p>The timeline and inspectors show actual engine results. Export run saves configuration, source and decisions as JSON. Import run previews a separate tab-only configuration; it preserves the saved draft and never starts a run. A bounded policy expression, where available, is a small arithmetic language, not Python. Editing configuration is not editing the C simulator. Direct C and worker source links show the actual implementation. Returns weights actual recorded rewards; Compare seeds executes fresh trials.</p>${nativeInspectors.length?`<p><a href="../inspectors/">Optional native inspectors</a> preserve their original presets and native drafts.</p>`:''}<p><a href="../playground/">Open the native visual playground</a></p><p>Offline installation is not yet included; the initial connection loads pages and requested runtime assets.</p></div>`));
for(const name of ['styles.css','workbench.mjs','worker.mjs','favicon.svg','environments.mjs','sequential-tools.mjs','lesson-note.mjs',...personalStudyAssets,...(pythonActivities.size?[...pythonRunnerAssets,'python-worker-adapter.mjs','python-sandbox.html','python-worker.mjs']:[])]) await copyFile(path.join(root,'web',name),path.join(out,'assets',name));
await copyFile(path.join(root,'engine/engine.wasm'),path.join(out,'assets/engine.wasm'));
await mkdir(path.join(out,'source'),{recursive:true});
const sourceFiles=['study.c','study.h','bandit.c','bandit.h','mdp.c','mdp.h','control.c','control.h','native.c','README.md','build.mjs','test.mjs','test-worker-host.mjs','package.json','package-lock.json'];
for (const name of sourceFiles) await copyFile(path.join(root,'engine',name),path.join(out,'source',name));
for(const name of personalStudyAssets)await copyFile(path.join(root,'web',name),path.join(out,'source',name));
await copyFile(path.join(root,'tools/personal-study-page.mjs'),path.join(out,'source/personal-study-page.mjs'));
for(const file of pythonSourceFiles){
  const target=path.join(out,file);
  await mkdir(path.dirname(target),{recursive:true});
  await copyFile(path.join(root,file),target);
}
if(pythonActivities.size)await copyFile(path.join(root,'python-runtime/README.md'),path.join(out,'source/python-runtime-README.md'));
const pythonSourceSection=pythonActivities.size?`<h2>Python programming activities</h2><p>Each program below is a complete standalone source file. The same source is available inside each lesson, in independent editable Starter and Own exercise drafts. Reference files contain worked solutions. Use the pinned numerical and Gymnasium libraries listed in the runtime metadata to run the examples outside the browser; the generated browser runner loads the local pinned package profile before executing the selected program.</p><p><a href="./python-runtime-README.md">Runtime provenance and qualification</a> · <a href="../assets/python-runtime/runtime-manifest.json">Pinned runtime manifest</a> · <a href="../assets/python-runtime/THIRD_PARTY.md">Third-party licenses and notices</a>.</p><ul><li><a href="../assets/python-runner.mjs" download>Code runner interface source</a></li><li><a href="../assets/python-worker-adapter.mjs" download>Isolated worker adapter source</a></li><li><a href="../assets/python-sandbox.html" download>Isolated runner frame source</a></li><li><a href="../assets/python-worker.mjs" download>Python worker source</a></li></ul>${lessons.filter(lesson=>pythonActivities.has(lesson.id)).map(lesson=>`<details><summary>${h(lesson.title)} — program files</summary><ul>${['starter','exercise','reference'].map(name=>`<li><a href="../${h(lesson.python[name])}" download>${name==='reference'?'Reference solution':name==='starter'?'Starter':'Own exercise'} (.py)</a></li>`).join('')}</ul></details>`).join('')}`:'';
await page('source',chrome('Model source','../',`<div class="reading"><h1>Model and replay source</h1><p>When the native visual workbench offers a bounded policy expression, it is the complete action-selection rule for that model, not a general-purpose program. For independent native replay, download all of the engine files below into a directory named <code>engine</code>. For the worker protocol tests, create a sibling directory named <code>web</code> and save the browser worker source there as <code>worker.mjs</code>. Run the commands in engine/README.md from their parent directory. Run exports record the learner expression, seed, decision limit, action choices, and actual feedback. Comparison exports record base seed, trial configuration, actual trial seeds and raw trial results. These inputs and the supplied source reproduce the models independently of the website.</p><p><a href="./engine-source.tar.gz" download>Download complete engine source archive (.tar.gz)</a></p><ul>${sourceFiles.map(name=>`<li><a href="./${name}" download>${name}</a></li>`).join('')}<li><a href="../assets/worker.mjs" download>Browser worker source (save in web/)</a></li><li><a href="../assets/engine.wasm" download>Compiled WebAssembly</a></li></ul><h2>Local study tool source</h2><ul>${[...personalStudyAssets,'personal-study-page.mjs'].map(name=>`<li><a href="./${name}" download>${name}</a></li>`).join('')}</ul>${pythonSourceSection}</div>`));
await writeFile(path.join(out,'course.json'),JSON.stringify({schemaVersion:1,chapters,projects,nativeInspectors:nativeInspectors.map(({lesson,route,preset})=>({lessonId:lesson.id,route,preset}))},null,2)+'\n');
await writeFile(path.join(out,'.nojekyll'),'');
console.log(`Built ${lessons.length} lessons, playground and reference. WASM: ${(await stat(path.join(out,'assets','engine.wasm'))).size} bytes.`);
