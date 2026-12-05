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
  const tab={algorithm:'q-learning',seed:16,episodes:5,horizon:3,gamma:.9,alpha:.5,epsilon:.4,draft:'starter',...preset.tabular};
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
    <p>Use the learning settings above (prediction algorithm, episodes, horizon, discount, rate, starting level and harvest probability), replacing Learning seed with the same explicit seed list for each method. Compare error against the exact fixed-policy teaching oracle, not policy performance.</p>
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
  ${has('tabular')?`<details id="tabular-panel" hidden><summary>Tabular control</summary>
    <p>Learn action values from sampled route transitions. The supplied WASM model, legal-action checks, behavior policy and loop are fixed; your arithmetic expression is evaluated in WASM for every chosen cell. Crossing probability is taken from the setup above.</p>
    <div class="field-grid">
      ${select('tab-algorithm','Tabular algorithm',[['sarsa','SARSA'],['q-learning','Q-learning']],tab.algorithm)}
      ${numeric('tab-seed','Tabular training seed',tab.seed,0,4294967295)}
      ${numeric('tab-episodes','Tabular episodes',tab.episodes,1,100)}
      ${numeric('tab-horizon','Tabular decisions per episode',tab.horizon,1,100)}
      ${numeric('tab-gamma','Tabular discount (gamma)',tab.gamma,0,1,'any')}
      ${numeric('tab-alpha','Tabular learning rate (alpha)',tab.alpha,0,1,'any')}
      ${numeric('tab-epsilon','Tabular epsilon',tab.epsilon,0,1,'any')}
      ${select('tab-draft','Update draft',[['starter','Starter example'],['exercise','Own exercise'],['reference','Reference solution']],tab.draft)}
    </div>
    <details><summary>Expression syntax and supplied inputs</summary><p>The complete editable expression returns the new value of the chosen Q cell. Supplied variables: <code>q</code> (old cell), <code>reward</code>, <code>alpha</code>, <code>gamma</code>, <code>nextMax</code> (maximum legal next Q), <code>nextPolicy</code> (selected next behavior action Q), <code>terminated</code>, <code>truncated</code> (0/1 flags). At a natural terminal both continuation values are zero. At cutoff a nonterminal continuation is still supplied. Supports bounded arithmetic + − * / % and parentheses, no loops, functions or host calls. Update results must remain within −1000 to 1000. The source is not general-purpose Rust, Python or JavaScript.</p></details>
    <label for="tab-source">Update expression</label><textarea id="tab-source" rows="3" maxlength="256" spellcheck="false" autocomplete="off" autocapitalize="off" disabled></textarea>
    <p id="tab-source-note" class="hint"></p><button id="tab-source-restore" type="button" disabled>Restore selected expression</button>
    ${has('tabular-fixture')?'<p class="hint"><a href="#tab-fixture-panel">Test this expression in the numerical fixture</a>.</p>':''}
    ${buttons('tab','tabular control',true,'Tabular step')}
    <p id="tab-status" class="status" role="status">Ready to prepare tabular control.</p><p id="tab-config" class="hint"></p><p id="tab-draft-status" class="hint"></p>
    <div class="metrics comparison-metrics" role="group" aria-label="Tabular training progress">${metric('tab-episode','Current episode')}${metric('tab-completed','Completed episodes')}${metric('tab-truncated','Truncated episodes')}${metric('tab-decisions','Decisions')}</div>
    <h3>Latest tabular transition</h3><dl id="tab-inspector"><dt>Transition</dt><dd>No transition yet.</dd></dl>
    <details id="tab-trace-panel"><summary>Recent tabular transitions</summary><p>Last 20 actual transitions; the archive retains every row. A scheduled next action is executed only if that episode continues.</p>${table('tab-trace','Recent tabular transitions',['Episode','Step','Position before','Action','Reward','Position after','Terminated','Truncated','Next action','Next action status'])}</details>
    <h3>Q table and policy</h3><p class="hint">Unknown means not visited yet; initial selection value is zero. Unavailable actions and terminal continuation are not candidates in a maximum.</p>
    <div id="tab-policy-route" class="state-graphic" aria-hidden="true"></div>
    ${table('tab-q-table','Q table and policy',['Position','Forward Q','Forward visits','Detour Q','Detour visits','Greedy policy'])}
    <h3>Update calculation</h3><p id="tab-update-note" class="hint">No update yet.</p><dl id="tab-update"><dt>Update</dt><dd>No update yet.</dd></dl>
    <details id="tab-curve-panel"><summary>Training episode results</summary><p>Actual discounted return by completed or truncated episode. The chart is computed from received results; the table preserves every episode.</p><svg id="tab-curve-chart" viewBox="0 0 340 120" role="img" aria-label="No training episodes yet"></svg>${table('tab-curve','Training episode results',['Episode','Seed','Steps','Total reward','Discounted return','Terminated','Truncated'])}</details>
    ${action('tab-export','Export tabular control')}<p class="hint">Result archive includes the exact expression, model settings and actual training trace. Re-enter its settings or use the downloadable native replay source; Import run does not open this archive.</p>
  </details>`:''}
  ${has('tabular-fixture')?`<details id="tab-fixture-panel" hidden><summary>Tabular update fixture</summary>
    <p>Execute the current Update expression on supplied numeric inputs. This is a real WASM arithmetic calculation, not a sampled route transition. Change a fixture or expression to investigate a different update.</p><p><a href="#tab-source">Go to Update expression</a></p>
    <div class="field-grid">
      ${select('tab-fixture-case','Fixture case',[['bootstrap','Bootstrap at Junction'],['terminal','Natural terminal'],['cutoff','Time limit'],['alpha-zero','Alpha zero'],['alpha-one','Alpha one'],['mask','Only legal action']],'bootstrap')}
      ${numeric('fixture-q','Fixture q',.5,-1000,1000,'any')}
      ${numeric('fixture-reward','Fixture reward',-1,-10,10,'any')}
      ${numeric('fixture-alpha','Fixture alpha',.5,0,1,'any')}
      ${numeric('fixture-gamma','Fixture gamma',.9,0,1,'any')}
      ${numeric('fixture-next-max','Fixture nextMax',3,-1000,1000,'any')}
      ${numeric('fixture-next-policy','Fixture nextPolicy',1,-1000,1000,'any')}
      ${select('fixture-terminated','Fixture terminated',[[0,'0'],[1,'1']],0)}
      ${select('fixture-truncated','Fixture truncated',[[0,'0'],[1,'1']],0)}
    </div>
    <div class="actions" role="group" aria-label="Fixture controls">${action('tab-fixture-run','Run fixture',true)}${action('tab-fixture-cancel','Cancel fixture')}</div>
    <p id="tab-fixture-status" class="status" role="status">Ready to calculate fixture.</p><p id="tab-fixture-config" class="hint"></p><p id="tab-fixture-draft-status" class="hint"></p>
    <div class="metrics" role="group" aria-label="Fixture calculation">${metric('fixture-result','Fixture result')}</div><dl id="fixture-inputs"><dt>Inputs</dt><dd>No calculation yet.</dd></dl>
    ${action('tab-fixture-export','Export fixture')}<p class="hint">The archive preserves actual inputs, expression and result; Import run does not open it.</p>
  </details>`:''}
  ${has('tabular-evaluation')?`<details id="tab-eval-panel" hidden><summary>Frozen tabular evaluation</summary>
    <p>Train a new SARSA or Q-learning policy using the current Tabular control settings and exact Update expression, then freeze its greedy map. Held-out trials use separate generated seeds and a declared crossing probability; no evaluation reward updates the Q table. Prepared baselines do not train.</p>
    <div class="field-grid">
      ${select('tab-eval-policy','Tabular holdout policy',[['learned','Learned'],['forward','Always Forward'],['detour','Detour at Depot']],'learned')}
      ${numeric('tab-eval-seed','Tabular holdout base seed',71,0,4294967295)}
      ${numeric('tab-eval-episodes','Tabular holdout episodes',4,2,100)}
      ${numeric('tab-eval-horizon','Tabular holdout decisions per episode',3,1,100)}
      ${select('tab-eval-probability','Holdout crossing probability',[[0,'0'],[.25,'0.25'],[.5,'0.5'],[.75,'0.75'],[1,'1']],.75)}
    </div>
    ${buttons('tab-eval','tabular evaluation')}
    <p id="tab-eval-status" class="status" role="status">Ready for tabular evaluation.</p><p id="tab-eval-config" class="hint"></p><p id="tab-eval-draft-status" class="hint"></p>
    <h3>Training snapshot and frozen policy</h3><dl id="tab-eval-training"><dt>Training</dt><dd>No evaluation yet.</dd></dl>
    ${table('tab-eval-q-table','Frozen Q table and policy',['Position','Forward Q','Forward visits','Detour Q','Detour visits','Frozen policy'])}
    <details><summary>Training results from fitted run</summary>${table('tab-eval-curve','Fit episode results',['Episode','Seed','Steps','Total reward','Discounted return','Terminated','Truncated'])}</details>
    <h3>Held-out evaluation (no learning)</h3><div class="metrics comparison-metrics" role="group" aria-label="Tabular holdout summary">${metric('tab-eval-n','Holdout runs')}${metric('tab-eval-mean','Mean discounted return')}${metric('tab-eval-min','Minimum return')}${metric('tab-eval-max','Maximum return')}</div>
    ${table('tab-eval-results','Held-out tabular trials',['Seed','Steps','Total reward','Discounted return','Terminated','Truncated'])}
    ${action('tab-eval-export','Export tabular evaluation')}<p class="hint">This result archive preserves source, training and held-out settings, fitted table and raw trial evidence; Import run does not open it.</p>
    <details id="tab-eval-history-panel"><summary>Completed tabular evaluations</summary><p>Last six completed batches stay in this tab. Match training and holdout settings when comparing algorithms or baselines; a changed expression is a different fitted method.</p><label for="tab-eval-history-select">View tabular evaluation</label><select id="tab-eval-history-select" disabled><option value="latest">Latest batch</option></select>${table('tab-eval-history','Completed tabular evaluations',['Batch','Policy','Algorithm','Mean return','Min–max','Settings and source'])}</details>
  </details>`:''}
  `;
}
