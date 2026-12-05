import { mkdir, readFile, writeFile, copyFile, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { environments, defaultEnvironment, getEnvironment, modeLabel } from '../web/environments.mjs';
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
const allowedTools = ['returns','comparison'];
function validatePreset(p, id) {
  check(p && Number.isInteger(p.seed) && p.seed>=0 && p.seed<=4294967295, `${id}: invalid seed`);
  const env=getEnvironment(p.environment);
  check(env && env.modes.includes(p.mode), `${id}: invalid mode`);
  check((p.source===undefined && p.mode!=='code') || nonempty(p.source) && p.source.length<=256, `${id}: invalid source`);
  check(p.horizon===undefined || Number.isInteger(p.horizon) && p.horizon>=1 && p.horizon<=100, `${id}: invalid horizon`);
  check(p.tools===undefined || Array.isArray(p.tools) && p.tools.every(tool=>allowedTools.includes(tool)), `${id}: invalid tools`);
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
    validatePreset(lesson.preset, lesson.id);
    seen.add(lesson.id);
  }
}
const lessons = chapters.flatMap(chapter=>chapter.lessons.map(lesson=>({...lesson, chapter:chapter.chapter})));
check(lessons.length, 'No lessons');
const lessonLink = (base,lesson) => `${base}lessons/${lesson.id}/`;
function chrome(title, base, body, lab=false) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'">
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
  const initial={environment:defaultEnvironment,horizon:env.horizon,source:'steps % 2',...preset};
  const toolVisible=tool=>playground || initial.tools?.includes(tool);
  return `<section class="workbench" id="experiment" data-lab-id="${h(id)}" data-environment="${h(initial.environment)}" data-preset="${h(JSON.stringify(initial))}" aria-labelledby="workbench-heading">
    <div class="workbench-title"><span class="eyebrow">Interactive experiment</span><h2 id="workbench-heading">${h(env.title)}</h2>
    <p id="model-description">${h(env.description)}</p></div>
    <fieldset class="config" id="setup" disabled><legend>Experiment setup</legend>
      <div class="field-grid">
        ${playground?`<div class="field"><label for="environment">Environment</label><select id="environment">${Object.entries(environments).map(([key,value])=>option(key,value.label)).join('')}</select></div>`:''}
        <div class="field"><label for="seed">Seed</label><input id="seed" type="number" inputmode="numeric" min="0" max="4294967295" step="1" value="${initial.seed}"></div>
        <div class="field"><label for="horizon">Decisions</label><input id="horizon" type="number" inputmode="numeric" min="1" max="100" step="1" value="${initial.horizon}"></div>
        <div class="field"><label for="mode">Mode</label><select id="mode">${env.modes.map(mode=>option(mode,modeLabel(mode,env))).join('')}</select></div>
        <div class="field" id="action-field"><label for="action">Action</label><select id="action">${env.actions.map((action,i)=>option(i,action)).join('')}</select></div>
      </div>
      <p class="hint" id="mode-help"></p>
      <div id="code-field" hidden>
        <details><summary>Expression syntax</summary><p class="hint">A small arithmetic language, executed in WebAssembly. Variables: <code>steps</code> (decisions completed), <code>lastReward</code> (−1 initially), <code>count0</code>, <code>count1</code>, <code>mean0</code>, <code>mean1</code> (0 before any choice). Operators: + − * / % and parentheses. Type a normal minus sign <code>-</code> for subtraction. % requires integers. Limits: 256 ASCII characters, 16 levels of parentheses, intermediate magnitude at most 1 billion. No loops or arbitrary code.</p></details>
        <label for="source">Policy expression</label>
        <p class="hint" id="source-help">Returns 0 for Recall or 1 for Reread. This expression executes in WebAssembly.</p>
        <textarea id="source" rows="2" maxlength="256" spellcheck="false" autocomplete="off" autocapitalize="off" aria-describedby="source-help">${h(initial.source)}</textarea>
      </div>
    </fieldset>
    <div class="actions" role="group" aria-label="Experiment controls">
      <button id="run" class="primary" disabled>Run</button><button id="step" disabled>Step</button><button id="pause" disabled>Pause</button><button id="resume" disabled>Resume</button><button id="cancel" disabled>Cancel</button><button id="reset" disabled>Reset</button>
    </div>
    <p class="status" id="run-status" role="status" aria-live="polite">Loading workbench…</p>
    <p id="startup-help" class="hint">Controls become available when the local workbench has loaded. If it does not load, check your connection and reload.</p>
    <noscript><p>This course text works without scripts, but the interactive experiments require JavaScript and WebAssembly.</p></noscript>
    <div class="metrics" role="group" aria-label="Latest reported results">
      <div><span>Decisions made</span><strong id="steps-value">—</strong></div>
      <div><span>Total reward</span><strong id="reward-value">—</strong></div>
      <div><span>Latest reward</span><strong id="latest-reward">—</strong></div>
    </div>
    <p class="hint" id="evidence-label">No executed results yet. ${h(env.rewardHint)}</p>
    <div id="state-view" class="state-view" hidden><h3>Model state</h3><div id="state-graphic" class="state-graphic" aria-hidden="true"></div><p id="state-value">No decision yet.</p><p id="state-outcome" class="hint"></p></div>
    <h3>Decision timeline</h3>
    <p class="hint table-hint">Scroll the table sideways if columns are out of view.</p>
    <div class="table-wrap" tabindex="0" role="region" aria-label="Scrollable decision timeline">
      <table id="timeline"><caption>Executed decisions, in order.</caption>
      <thead><tr><th scope="col">Decision</th><th scope="col">Action</th><th scope="col">Reward</th><th scope="col">Total reward</th><th scope="col">Source</th><th class="state-column" scope="col"${env.stateFields.length?'':' hidden'}>State before</th><th class="state-column" scope="col"${env.stateFields.length?'':' hidden'}>State after</th></tr></thead>
      <tbody></tbody></table>
    </div>
    <details id="detail-inspection"><summary>Inspect the last transition</summary><p>Compare the observed values before and after one action. Terminated means a natural environment end; truncated means the selected decision limit stopped the run before a natural end. If both would coincide, termination takes priority.</p><dl id="inspector"><dt>Last transition</dt><dd>No decision yet.</dd></dl></details>
    <details id="learning-inspection"${env.stateFields.length?' hidden':''}><summary>Inspect counts and mean feedback</summary>
      <p>Mean reward is the sum of rewards observed for that activity divided by how often that activity was chosen. These are descriptive estimates from observed feedback, not the model's hidden probabilities.</p>
      <table id="estimates"><caption>Observed feedback by activity</caption><thead><tr><th scope="col">Action</th><th scope="col">Times chosen</th><th scope="col">Mean reward</th></tr></thead><tbody><tr><th scope="row">Recall</th><td>—</td><td>Unknown</td></tr><tr><th scope="row">Reread</th><td>—</td><td>Unknown</td></tr></tbody></table>
    </details>
    ${toolVisible('returns')?`<details id="returns-panel"><summary>Returns</summary>
      <p>Calculate returns from the rewards in the executed timeline. Gamma is the weight multiplier for each additional decision. Gamma 0 retains only the first reward; gamma 1 gives each reward equal weight. Changing it does not run another simulation.</p>
      <label for="gamma">Discount (gamma)</label><input id="gamma" type="number" inputmode="decimal" min="0" max="1" step="any" value="1" disabled>
      <p class="status" id="returns-status" role="status">Make a decision to calculate a return.</p>
      <div class="metrics" role="group" aria-label="Calculated returns"><div><span>Undiscounted return</span><strong id="undiscounted-return">—</strong></div><div><span>Discounted return</span><strong id="discounted-return">—</strong></div></div>
      <p class="hint">Scroll the table sideways if needed. Weights start at 1, even when gamma is 0. Displayed values are rounded; exports retain full precision.</p>
      <div class="table-wrap" tabindex="0" role="region" aria-label="Return contributions"><table id="return-terms"><caption>Calculated reward contributions.</caption><thead><tr><th scope="col">Decision</th><th scope="col">Reward</th><th scope="col">Weight</th><th scope="col">Contribution</th></tr></thead><tbody></tbody></table></div>
    </details>`:''}
    ${toolVisible('comparison')?`<details id="comparison-panel"><summary>Compare seeds</summary>
      <p>Run multiple fresh simulations using the same maximum Decisions as the setup above. Choose a prepared fixed or random policy. The seed mixer produces a reproducible sequence of trial seeds; the raw seeds are shown below. For a deterministic model such as the delivery route, these seeds affect the random policy choices, not the route itself. These are descriptive runs, not proof of independent samples or real-world effectiveness.</p>
      <div class="field-grid">
        <div class="field"><label for="comparison-seed">Base seed</label><input id="comparison-seed" disabled type="number" inputmode="numeric" min="0" max="4294967295" step="1" value="${initial.seed}"></div>
        <div class="field"><label for="comparison-trials">Trials</label><input id="comparison-trials" disabled type="number" inputmode="numeric" min="2" max="100" step="1" value="4"></div>
        <div class="field"><label for="comparison-policy">Comparison policy</label><select id="comparison-policy" disabled>${option('fixed','Fixed')}${option('random','Random')}</select></div>
      </div>
      <div class="actions" role="group" aria-label="Comparison controls"><button id="compare-run" class="primary" disabled>Run comparison</button><button id="compare-pause" disabled>Pause comparison</button><button id="compare-resume" disabled>Resume comparison</button><button id="compare-cancel" disabled>Cancel comparison</button></div>
      <p class="status" id="comparison-status" role="status">Ready to compare seeds.</p><p id="comparison-config" class="hint"></p>
      <div class="metrics comparison-metrics" role="group" aria-label="Comparison summary">
        <div><span>Runs</span><strong id="compare-n">—</strong></div><div><span>Mean total reward</span><strong id="compare-mean">—</strong></div><div><span>Minimum</span><strong id="compare-min">—</strong></div><div><span>Maximum</span><strong id="compare-max">—</strong></div>
      </div>
      <p class="hint">Each raw row is one completed trial; a natural end can use fewer decisions than the shared maximum. Scroll the table sideways if needed.</p>
      <div class="table-wrap" tabindex="0" role="region" aria-label="Comparison trials"><table id="comparison-results"><caption>Executed trials, in seed sequence.</caption><thead><tr><th scope="col">Seed</th><th scope="col">Total reward</th><th scope="col">Decisions</th><th scope="col">Stop reason</th></tr></thead><tbody></tbody></table></div>
      <button id="compare-export" disabled>Export comparison</button>
    </details>`:''}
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
await page('',chrome(home.title,'./',`<section class="hero"><p class="eyebrow">A hands-on course in decisions</p><h1>${h(home.title)}</h1>${paragraphs(home.intro)}<a class="button-link primary" href="${lessonLink('./',lessons[0])}">Start with the first lesson</a></section><section id="course"><h2>Available lessons</h2><p>${lessons.length} available lesson${lessons.length===1?'':'s'} · Early course release. More chapters are planned; this index lists only the lessons in this build.</p>${cards}</section>${home.sections.map(section=>`<section class="reading"><h2>${h(section.title)}</h2>${paragraphs(section.paragraphs)}</section>`).join('')}`));
for (const [i,lesson] of lessons.entries()) {
  const base='../../', prior=lesson.prerequisites.map(id=>lessons.find(l=>l.id===id));
  await page(`lessons/${lesson.id}`,chrome(lesson.title,base,`<article>
  <div class="reading"><p class="eyebrow">Chapter ${lesson.chapter} · Lesson ${i+1} of ${lessons.length}</p><h1>${h(lesson.title)}</h1><p class="lede">${h(lesson.summary)}</p>
  <p><strong>Before you start:</strong> ${prior.length?prior.map(p=>`<a href="${lessonLink(base,p)}">${h(p.title)}</a>`).join(', '):'Basic reading and arithmetic; no previous course lessons.'}</p>
  <p><strong>Learning objective:</strong> ${h(lesson.objective)}</p>${paragraphs(lesson.intro)}
  <h2>Worked example</h2>${paragraphs(lesson.workedExample)}
  <h2>Predict and try</h2><p class="callout">${h(lesson.prediction)}</p>${list(lesson.instructions)}</div>
  ${workbench(lesson.id,lesson.preset,base)}
  <div class="reading"><h2>Make sense of the result</h2>${paragraphs(lesson.interpretation)}
  <h2>Change one thing</h2>${list(lesson.change)}
  <h2>Check your understanding</h2><p>${h(lesson.exercise)}</p>
  <label for="mastery-note">Your own explanation (optional)</label><textarea id="mastery-note" rows="4" maxlength="2000"></textarea>
  <details><summary>Reveal explanation</summary><p>${h(lesson.feedback)}</p></details>
  <h2>Takeaway</h2><p>${h(lesson.takeaway)}</p>
  <nav class="lesson-nav" aria-label="Lesson sequence">${i>0?`<a href="${lessonLink(base,lessons[i-1])}">← ${h(lessons[i-1].title)}</a>`:'<span></span>'}${i+1<lessons.length?`<a href="${lessonLink(base,lessons[i+1])}">${h(lessons[i+1].title)} →</a>`:`<a href="${base}#course">Course overview →</a>`}</nav>
  </div></article>`,true));
}
await page('playground',chrome('Playground','../',`<div class="reading"><p class="eyebrow">Independent workspace</p><h1>Playground</h1><p>Try another decision rule or bring back an exported run. Choose an environment to use the same models and worker as the lessons. Each environment has an independent local draft.</p></div>${workbench('playground',lessons[0].preset,'../')}`,true));
await page('reference',chrome(reference.title,'../',`<div class="reading"><h1>${h(reference.title)}</h1><p>${h(reference.intro)}</p><dl class="glossary">${reference.terms.map(t=>`<dt>${h(t.term)}</dt><dd>${h(t.definition)}</dd>`).join('')}</dl></div>`));
await page('getting-started',chrome('Getting started','../',`<div class="reading"><h1>Getting started</h1><p>You only need a browser. The study simulation runs locally in a WebAssembly engine inside a worker. Start with the guided lesson before exploring the playground independently.</p><p><a class="button-link primary" href="${lessonLink('../',lessons[0])}">Open the first lesson</a></p><p><a href="../using-the-workbench/">Learn how to use the controls</a>.</p></div>`));
await page('using-the-workbench',chrome('Using the workbench','../',`<div class="reading"><h1>Using the workbench</h1><p>Each decision is one simulated action. In Manual mode, choose an available action. Step asks the engine for one decision, then stops. Run continues until the model ends or reaches the selected decision limit (in Manual mode, it repeats the selected action).</p><h2>Control a run</h2><p>Pause stops scheduling new decisions; an already requested decision may finish first. Resume continues. Cancel stops the worker and retains decisions already received. Reset clears the trace while retaining your setup; it does not run automatically.</p><h2>Change and replay</h2><p>Edits to the setup end the current worker. Prior results are marked stale until you run the new setup. Use the same seed and the same actions for a repeatable trial. After a completed trial, Run or Step starts another trial.</p><h2>Inspect and save</h2><p>The decision timeline and inspection panels show the values returned by actual engine execution. Export run saves its configuration, source and decisions in a JSON file. Import run previews the configuration; Use imported configuration opens an independent tab-only draft. The original draft is preserved. Manual choices can be repeated using the exported timeline.</p><h2>Implementation scope</h2><p>Code mode executes a bounded arithmetic expression rather than general-purpose JavaScript or Python. The environment, action choice and expression are executed by the WebAssembly engine. There are no arbitrary host calls or loops. Other modes use prepared rules; editing configuration is not code execution. Returns computes mathematical weights from the executed rewards; Compare seeds runs fresh simulator trials, with a shared maximum decision limit and reproducible mixed seeds.</p><p>Offline installation is not included in this initial slice. An initial connection is needed to obtain the page and engine.</p><p><a href="../playground/">Open the playground</a></p></div>`));
for(const name of ['styles.css','workbench.mjs','worker.mjs','favicon.svg','environments.mjs']) await copyFile(path.join(root,'web',name),path.join(out,'assets',name));
await copyFile(path.join(root,'engine/engine.wasm'),path.join(out,'assets/engine.wasm'));
await mkdir(path.join(out,'source'),{recursive:true});
const sourceFiles=['study.c','study.h','native.c','README.md','build.mjs','test.mjs','test-worker-host.mjs','package.json','package-lock.json'];
for (const name of sourceFiles) await copyFile(path.join(root,'engine',name),path.join(out,'source',name));
await page('source',chrome('Model source','../',`<div class="reading"><h1>Model and replay source</h1><p>The editable expression is the complete policy decision program. For independent native replay, download all of the engine files below into a directory named <code>engine</code>. For the worker protocol tests, create a sibling directory named <code>web</code> and save the browser worker source there as <code>worker.mjs</code>. Run the commands in engine/README.md from their parent directory. Run exports record the learner expression, seed, decision limit, action choices, and actual feedback. Comparison exports record base seed, trial configuration, actual trial seeds and raw trial results. These inputs and the supplied source reproduce the models independently of the website.</p><ul>${sourceFiles.map(name=>`<li><a href="./${name}" download>${name}</a></li>`).join('')}<li><a href="../assets/worker.mjs" download>Browser worker source (save in web/)</a></li><li><a href="../assets/engine.wasm" download>Compiled WebAssembly</a></li></ul></div>`));
await writeFile(path.join(out,'course.json'),JSON.stringify({schemaVersion:1,chapters},null,2)+'\n');
await writeFile(path.join(out,'.nojekyll'),'');
console.log(`Built ${lessons.length} lessons, playground and reference. WASM: ${(await stat(path.join(out,'assets','engine.wasm'))).size} bytes.`);
