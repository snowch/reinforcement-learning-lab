// Markup for the shared energy model's distinct planning and experience jobs.
// Every numeric result is populated from an actual WebAssembly worker message.
const h=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const option=(value,label,selected)=>`<option value="${h(value)}"${value===selected?' selected':''}>${h(label)}</option>`;
const numeric=(id,label,value,min,max,step='1')=>`<div class="field"><label for="${id}">${label}</label><input type="number" id="${id}" min="${min}" max="${max}" step="${step}" value="${h(value)}" inputmode="${step==='1'?'numeric':'decimal'}" disabled></div>`;
const select=(id,label,choices,selected)=>`<div class="field"><label for="${id}">${label}</label><select id="${id}" disabled>${choices.map(([value,text])=>option(value,text,selected)).join('')}</select></div>`;
const action=(id,label,primary=false)=>`<button type="button" id="${id}"${primary?' class="primary"':''} disabled>${label}</button>`;
const buttons=(prefix,topic,prepare=false,stepLabel='')=>`<div class="actions" role="group" aria-label="${topic} controls">${prepare?action(prefix+'-prepare','Prepare '+topic,true)+action(prefix+'-step',stepLabel):''}${action(prefix+'-run','Run '+topic,!prepare)}${action(prefix+'-pause','Pause '+topic)}${action(prefix+'-resume','Resume '+topic)}${action(prefix+'-cancel','Cancel '+topic)}${prepare?action(prefix+'-reset','Reset '+topic):''}</div>`;
const metric=(id,label)=>`<div><span>${label}</span><strong id="${id}">—</strong></div>`;
const table=(id,caption,headers)=>`<p class="hint">Scroll within the table if rows or columns are out of view. Display rounded; exports retain full precision.</p><div class="table-wrap sequential-table-wrap" tabindex="0" role="region" aria-label="${caption}"><table id="${id}"><caption>${caption}</caption><thead><tr>${headers.map(label=>`<th scope="col">${label}</th>`).join('')}</tr></thead><tbody></tbody></table></div>`;
const planModes=[['value-iteration','Value iteration'],['policy-iteration','Policy iteration']];
const learnModes=[['mc-first','Monte Carlo first visit'],['mc-every','Monte Carlo every visit'],['td0','TD(0)'],['mc-control','Monte Carlo control']];
const actions=[[0,'Harvest'],[1,'Serve']];
const levels=[[1,'1 (available)'],[2,'2 (full)']];
export function sequentialToolsBody(preset,playground){
  const has=tool=>playground||preset.tools?.includes(tool);
  const plan={algorithm:'value-iteration',gamma:.5,initialPolicy:[0,1],...preset.planning};
  const learn={algorithm:'mc-first',seed:9,episodes:4,horizon:20,gamma:.5,alpha:.5,epsilon:.2,...preset.learning};
  return `
  ${has('planning')?`<details id="planning-panel" hidden><summary>Planning</summary>
    <p>Given the exact transition model and a discount less than one, compute expected values rather than sample a path. Harvest probability is taken from the setup above; starting energy does not restrict the value table.</p>
    <div class="field-grid">
      ${select('plan-algorithm','Planning algorithm',planModes,plan.algorithm)}
      ${numeric('plan-gamma','Planning discount (gamma)',plan.gamma,0,.95,'any')}
      <div id="plan-policy1-field" hidden>${select('plan-policy1','Initial policy at level 1',actions,plan.initialPolicy[0])}</div>
      <div id="plan-policy2-field" hidden>${select('plan-policy2','Initial policy at level 2',actions,plan.initialPolicy[1])}</div>
    </div>
    ${buttons('plan','planning',true,'Plan step')}
    <p id="plan-status" class="status" role="status">Ready to prepare planning.</p><p id="plan-config" class="hint"></p><p id="plan-draft-status" class="hint"></p>
    <div class="metrics comparison-metrics" role="group" aria-label="Planning progress">${metric('plan-sweep','Sweep')}${metric('plan-residual','Residual')}${metric('plan-optimality','Optimality residual')}${metric('plan-evaluation-residual','Evaluation residual')}</div>
    <h3>Transition model</h3><p class="hint">The supplied model gives probabilities for all possible outcomes. Level 0 is terminal and has no available action.</p>
    ${table('plan-model','Transition model',['Level','Action','Next level','Probability','Reward','Terminated'])}
    <h3>Values and policy</h3><p id="plan-values-explanation" class="hint"></p>
    ${table('plan-values','Values and policy',['Level','Value before','Backup value','Value after','Harvest Q','Serve Q','Policy before','Policy after'])}
    <details id="plan-backup-panel"><summary>Bellman backups</summary><p>Each term is probability × (reward + gamma × next value used). Candidate total sums the terms for that level/action; it is shown on each outcome row for that action.</p>
      ${table('plan-backups','Bellman backups',['Level','Action','Next level','Probability','Reward','Next value used','Weighted term','Candidate total'])}
    </details>
    <details><summary>Recent sweep residuals</summary><p>Last 12 actual sweeps shown; export includes every sweep.</p>${table('plan-history','Recent planning sweeps',['Sweep','Residual','Optimality residual','Evaluation residual','Outcome'])}</details>
    ${action('plan-export','Export planning')}<p class="hint">This result archive preserves the actual configuration and evidence. Re-enter its settings or use the native replay source to reproduce it; Import run does not open these result archives.</p>
  </details>`:''}
  ${has('learning')?`<details id="learning-panel" hidden><summary>Learning from experience</summary>
    <p>Sample actual transitions, with the same starting energy and harvest probability as the setup above. Prediction uses the fixed Harvest-at-1, Serve-at-2 policy. Control chooses from its own state/action estimates. The learner does not receive the exact model or oracle values.</p>
    <div class="field-grid">
      ${select('learn-algorithm','Learning algorithm',learnModes,learn.algorithm)}
      ${numeric('learn-seed','Learning seed',learn.seed,0,4294967295)}
      ${numeric('learn-episodes','Episodes',learn.episodes,1,100)}
      ${numeric('learn-horizon','Decisions per episode',learn.horizon,1,100)}
      ${numeric('learn-gamma','Learning discount (gamma)',learn.gamma,0,.95,'any')}
      <div id="learn-alpha-field">${numeric('learn-alpha','Learning rate (alpha)',learn.alpha,0,1,'any')}</div>
      <div id="learn-epsilon-field">${numeric('learn-epsilon','Learning epsilon',learn.epsilon,0,1,'any')}</div>
    </div>
    ${buttons('learn','learning',true,'Learning step')}
    <p id="learn-status" class="status" role="status">Ready to prepare learning.</p><p id="learn-config" class="hint"></p><p id="learn-draft-status" class="hint"></p>
    <div class="metrics comparison-metrics" role="group" aria-label="Learning progress">${metric('learn-episode','Current episode')}${metric('learn-completed','Completed episodes')}${metric('learn-truncated','Truncated episodes')}${metric('learn-decisions','Decisions')}</div>
    <h3>Latest sampled transition</h3><dl id="learn-inspector"><dt>Transition</dt><dd>No transition yet.</dd></dl>
    <h3>Values and policy</h3><p class="hint">Unknown means no eligible observation or update; internal selection or bootstrap estimates initially equal zero. Terminal continuation is zero and no action is available.</p>
    ${table('learn-values','Values and policy',['Level','Value estimate','Value updates','Harvest Q','Harvest updates','Serve Q','Serve updates','Policy'])}
    <h3>Learning updates</h3><p id="learn-update-note" class="hint">No update yet.</p>
    ${table('learn-updates','Learning updates',['Step','Level','Action','Old value','Target','Error','Alpha','New value','Count before','Count after','Next value','Bootstrapped'])}
    <details id="learn-trajectory-panel"><summary>Episode trajectory</summary><p id="learn-trajectory-note" class="hint"></p>${table('learn-trajectory','Episode trajectory',['Step','Level','Action','Reward','Next level','Terminated','Truncated','Return-to-go','Eligible'])}</details>
    <details id="learn-oracle"><summary>Teaching oracle</summary><p>Exact values for the fixed prediction policy, supplied separately for checking error. They are never used by the sampled updates.</p><dl id="learn-oracle-values"><dt>Oracle</dt><dd>No prediction prepared yet.</dd></dl></details>
    ${action('learn-export','Export learning')}<p class="hint">This result archive preserves the actual configuration and evidence. Re-enter its settings or use the native replay source to reproduce it; Import run does not open these result archives.</p>
  </details>`:''}
  ${has('prediction-comparison')?`<details id="prediction-panel" hidden><summary>Compare prediction seeds</summary>
    <p>Use the learning settings above (prediction algorithm, episodes, horizon, discount, rate, starting level and harvest probability), replacing Training seed with the same explicit seed list for each method. Compare error against the exact fixed-policy teaching oracle, not policy performance.</p>
    <label for="prediction-seeds">Seed list</label><input id="prediction-seeds" type="text" inputmode="text" maxlength="130" value="9,16,42" disabled>
    <p class="hint">Enter 2–10 distinct uint32 seeds separated by commas.</p>
    ${buttons('prediction','prediction comparison')}
    <p class="status" id="prediction-status" role="status">Ready to compare prediction seeds.</p><p id="prediction-config" class="hint"></p><p id="prediction-draft-status" class="hint"></p>
    <div class="metrics comparison-metrics" role="group" aria-label="Prediction error summary">${metric('prediction-n','Runs')}${metric('prediction-mean','Mean absolute error')}${metric('prediction-min','Minimum error')}${metric('prediction-max','Maximum error')}</div>
    ${table('prediction-results','Actual prediction results',['Seed','V1','V1 updates','V2','V2 updates','Completed episodes','Truncated episodes','Decisions','Mean absolute error'])}
    ${action('prediction-export','Export prediction comparison')}<p class="hint">This result archive preserves the actual configuration and evidence. Re-enter its settings or use the native replay source to reproduce it; Import run does not open these result archives.</p>
    <details id="prediction-history-panel"><summary>Completed prediction comparisons</summary><p>Up to six batches stay in this workbench tab until restore, environment change or reload. Match seed list, episode budget, starting level, harvest probability and discount; method and its learning rate may differ.</p><label for="prediction-history-select">View prediction comparison</label><select id="prediction-history-select" disabled><option value="latest">Latest batch</option></select>
      ${table('prediction-history','Completed prediction comparisons',['Batch','Algorithm','Mean absolute error','Min–max','Settings'])}
    </details>
  </details>`:''}
  ${has('control-evaluation')?`<details id="control-eval-panel" hidden><summary>Frozen control evaluation</summary>
    <p>Train a separate Monte Carlo control policy once, freeze its greedy action map, then evaluate using distinct generated holdout seeds without changing the Q table. Fixed baselines require no training. Training starts at the energy level and harvest probability set above; the discount applies to both training and evaluation.</p>
    <div class="field-grid">
      ${select('control-eval-policy','Control policy to evaluate',[['learned','Learned MC control'],['serve','Serve whenever possible'],['harvest-serve','Harvest at 1, Serve at 2']],'learned')}
      ${numeric('control-train-seed','Control training seed',9,0,4294967295)}
      ${numeric('control-train-episodes','Training episodes',20,1,100)}
      ${numeric('control-train-horizon','Training decisions per episode',20,1,100)}
      ${numeric('control-train-epsilon','Control training epsilon',.2,0,1,'any')}
      ${numeric('control-gamma','Control discount (gamma)',.5,0,.95,'any')}
      ${numeric('control-eval-seed','Control holdout base seed',71,0,4294967295)}
      ${numeric('control-eval-episodes','Holdout episodes',4,2,100)}
      ${numeric('control-eval-horizon','Holdout decisions per episode',20,1,100)}
      ${select('control-eval-start','Holdout starting energy',levels,1)}
    </div>
    ${buttons('control-eval','control evaluation')}
    <p class="status" id="control-eval-status" role="status">Ready for frozen control evaluation.</p><p id="control-eval-config" class="hint"></p><p id="control-eval-draft-status" class="hint"></p>
    <h3>Training snapshot and frozen policy</h3><dl id="control-eval-training"><dt>Training</dt><dd>No evaluation yet.</dd></dl>
    <div class="metrics comparison-metrics" role="group" aria-label="Frozen control evaluation summary">${metric('control-eval-n','Holdout runs')}${metric('control-eval-mean','Mean discounted return')}${metric('control-eval-min','Minimum return')}${metric('control-eval-max','Maximum return')}</div>
    ${table('control-eval-results','Frozen control results',['Seed','Decisions','Total reward','Discounted return','Terminated','Truncated'])}
    ${action('control-eval-export','Export control evaluation')}<p class="hint">This result archive preserves the actual configuration and evidence. Re-enter its settings or use the native replay source to reproduce it; Import run does not open these result archives.</p>
  </details>`:''}
  `;
}
