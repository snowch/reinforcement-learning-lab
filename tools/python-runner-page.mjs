// Original, deliberately small UI contract for code-first activities.
const escapeHTML=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;');
const profiles={
  numpy:'Python and NumPy',
  gymnasium:'Python, NumPy and Gymnasium',
  rl:'Python, Gymnasium, PyTorch and Stable-Baselines3'
};
const approximateProfileMiB={numpy:16,gymnasium:17,rl:60};
export const pythonRunnerAssets=['python-runner.mjs','python-runner.css'];
export const SOURCE_LIMIT=65536;
export function validatePythonActivity(code,id){
  if(!code||typeof code!=='object'||!Object.hasOwn(profiles,code.profile??'numpy'))
    throw Error(`${id}: invalid Python profile`);
  for(const key of ['starter','exercise','reference']){
    const source=code[key];
    if(typeof source!=='string'||!source.trim()||Buffer.byteLength(source,'utf8')>SOURCE_LIMIT||source.includes('\x00'))
      throw Error(`${id}: invalid Python ${key} (source must be nonempty UTF-8, at most 64 KiB)`);
  }
}
export function pythonRunnerBody(id,code,base,{compact=false}={}){
  validatePythonActivity(code,id);
  if(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))throw Error('Invalid Python activity id');
  const h=escapeHTML,profile=code.profile??'numpy';
  // The extra newline after the opening textarea tag is intentionally consumed by HTML parsing.
  const editor=`<label for="python-source">Python source</label>
  <textarea id="python-source" rows="${compact?Math.min(16,Math.max(8,code.starter.split('\n').length)):14}" maxlength="${SOURCE_LIMIT}" spellcheck="false" autocomplete="off" autocorrect="off" autocapitalize="off" aria-describedby="python-source-help" disabled>\n${h(code.starter)}</textarea>`;
  const drafts=`<div class="python-draft-controls">
    <div><label for="python-draft">Source draft</label><select id="python-draft" disabled>
      <option value="starter">Starter</option><option value="exercise">Own exercise</option><option value="reference" hidden disabled>Reference</option>
    </select></div>
    <button id="python-reveal" type="button" disabled>Reveal reference</button>
  </div>`;
  return `<link rel="stylesheet" href="${h(base)}assets/python-runner.css">
<script type="module" src="${h(base)}assets/python-runner.mjs"></script>
<section class="python-runner${compact?' python-runner-compact':''}" id="python-experiment" data-python-activity="${h(id)}" data-python-profile="${h(profile)}" aria-labelledby="python-heading">
  <h2 id="python-heading">Try the Python code</h2>
  ${compact?'':`<p>Edit the code, then run it to see what it actually does. The first run loads ${h(profiles[profile])} on this device (about ${approximateProfileMiB[profile]} MiB of local runtime files, less if cached). No code is run automatically.</p>
  <p class="python-note">Leave the supplied setup and environment code as it is unless the lesson asks you to change it. Focus on the few lines named in the instructions.</p>
  <p class="python-note">Use only course code or code you trust. Python runs in a separate browser worker with an isolated origin. This is not a guarantee of safety for untrusted code. Do not enter personal or sensitive data.</p>`}
  ${compact?editor:''}
  ${compact?'':drafts}
  <p class="python-note" id="python-draft-status" role="status">Loading source editor…</p>
  ${compact?'':editor}
  <p id="python-source-help" class="python-note">${compact?'Run Starter, then edit the action list. More drafts are below the output.':'Starter and Own exercise are independent editable drafts. Reference is read-only.'}</p>
  ${compact?`<p class="python-note">No Python setup needed. First Run loads ${h(profiles[profile])} locally (about ${approximateProfileMiB[profile]} MiB, less if cached). Nothing runs automatically. Run only trusted code. Do not enter sensitive data. The isolated worker is not a security guarantee.</p>`:''}
  <div class="python-actions" role="group" aria-label="Python execution controls"><button id="python-run" class="primary" type="button" disabled>Run code</button><button id="python-stop" type="button" disabled>Stop</button></div>
  <p id="python-status" class="status" role="status">Loading code runner…</p>
  <noscript><p>Python execution requires JavaScript and WebAssembly. The sample source stays readable without them.</p></noscript>
  <h3 id="python-output-heading">Program output</h3>
  <p class="python-note" id="python-output-note">Output appears here only after an actual run.</p>
  <pre id="python-output" role="region" tabindex="0" aria-labelledby="python-output-heading"></pre>
  ${compact?`${drafts}<p class="python-note">Starter and Own exercise are separate drafts. Reference is read-only. <a href="#python-source">Go to selected source</a>.</p>`:''}
  <details class="python-source-tools"><summary>Source and run details</summary>
    <div class="python-actions"><button id="python-download" type="button" disabled>Download source</button><button id="python-download-run" type="button" disabled>Download run</button><button id="python-restore" type="button" disabled>Restore draft</button></div>
    <p class="python-note">Download the selected source as a Python file, or download the last run's actual output, executed source and runtime metadata in JSON. Restore replaces only the selected editable draft with this lesson's original. Output is not restored after a reload.</p>
    <p id="python-runtime" class="python-note">No completed Python execution yet.</p>
  </details>
  <textarea hidden disabled data-python-original="starter">\n${h(code.starter)}</textarea>
  <textarea hidden disabled data-python-original="exercise">\n${h(code.exercise)}</textarea>
  <textarea hidden disabled data-python-original="reference">\n${h(code.reference)}</textarea>
</section>`;
}
