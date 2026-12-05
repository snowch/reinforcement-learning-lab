import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// Independent BigInt oracle for the documented split-stream generator and
// selection rules. Never imported from the native/WASM implementation.
const MASK = 0xffffffffn;
const GOLD = 0x9e3779b9n;
const D = 2 ** 32;
function fmix(x) {
  x = ((x ^ (x >> 16n)) * 0x85ebca6bn) & MASK;
  x = ((x ^ (x >> 13n)) * 0xc2b2ae35n) & MASK;
  return (x ^ (x >> 16n)) & MASK;
}
function generator(seed, stream) {
  let state = fmix(BigInt(seed) ^ stream);
  return () => {
    state = (state + GOLD) & MASK;
    return Number(fmix(state)) / D;
  };
}
function scenarioSeed(base, i) {
  return Number(fmix((BigInt(base) + BigInt(i) * GOLD) & MASK));
}
function banditFixture({
  model = 'bandit-study-v1', schedule = 'stationary', mode = 'manual',
  seed = 16, horizon = 5, epsilon = .2, manualActions = [],
}) {
  const env = generator(seed, 0xa341316cn);
  const policy = generator(seed, 0xc8013ea4n);
  const counts = [0, 0], sums = [0, 0];
  let cumulativeRegret = 0, total = 0;
  const rows = [];
  const observation = () => {
    const means = counts.map((n, i) => n ? sums[i] / n : null);
    return {
      counts: [...counts], means,
      sampleSD: counts.map((n, i) => n >= 2 ? Math.sqrt(n / (n - 1) * means[i] * (1 - means[i])) : null),
    };
  };
  for (let t = 0; t < horizon; ++t) {
    const branchDraw = policy(), uniform = Number(policy() >= .5);
    const before = observation(), observed = before.means;
    const means = observed.map(value => value ?? 0);
    const greedy = means[0] >= means[1] ? 0 : 1;
    let action, reason, estimates = [null, null], bonuses = [null, null], scores = [null, null];
    if (mode === 'manual') { action = manualActions[t]; reason = 'manual'; }
    else if (mode === 'fixed') { action = 0; reason = 'fixed'; }
    else if (mode === 'uniform') { action = uniform; reason = 'uniform'; }
    else if (mode === 'greedy' || mode === 'epsilon') {
      const explore = mode === 'epsilon' && branchDraw < epsilon;
      action = explore ? uniform : greedy;
      reason = mode === 'greedy' ? 'greedy' : explore ? 'epsilon-explore' : 'epsilon-exploit';
      estimates = scores = means;
    } else if (mode === 'optimistic') {
      estimates = scores = observed.map(m => m ?? 1.1);
      action = scores[0] >= scores[1] ? 0 : 1;
      reason = counts[action] ? 'optimistic-greedy' : 'optimistic-unseen';
    } else if (mode === 'ucb') {
      estimates = observed;
      if (counts.includes(0)) { action = counts.indexOf(0); reason = 'ucb-unseen'; }
      else {
        bonuses = counts.map(n => Math.sqrt(2 * Math.log(t) / n));
        scores = means.map((mean, i) => mean + bonuses[i]);
        action = scores[0] >= scores[1] ? 0 : 1;
        reason = 'ucb-score';
      }
    } else throw new Error('Unsupported oracle mode ' + mode);

    const changed = model === 'bandit-device-v1' && schedule === 'drift' && t >= 20;
    const probabilities = model === 'bandit-study-v1' || changed ? [.25, .75] : [.75, .25];
    const reward = Number(env() < probabilities[action]);
    const regretIncrement = Math.max(...probabilities) - probabilities[action];
    cumulativeRegret += regretIncrement;
    ++counts[action];
    sums[action] += reward;
    total += reward;
    rows.push({ step: t + 1, action, reward, total, before, after: observation(),
      reason, estimates, bonuses, scores, probabilities, regretIncrement, cumulativeRegret,
      regime: changed ? 'changed' : 'initial', greedy, uniform,
      terminated: false, truncated: t + 1 === horizon });
  }
  return rows;
}
const btn = (page, name) => page.getByRole('button', { name, exact: true });
const modeInput = page => page.getByRole('combobox', { name: 'Mode', exact: true });
const actionInput = page => page.getByRole('combobox', { name: 'Action', exact: true });
const timeline = page => page.locator('#timeline tbody tr');
const status = page => page.locator('#run-status');
const compareRows = page => page.locator('#comparison-results tbody tr');
const compareStatus = page => page.locator('#comparison-status');
const names = {
  'bandit-study-v1': ['Recall from cue', 'Explain example'],
  'bandit-device-v1': ['Compact preview', 'Full preview'],
};
async function openLesson(page, id) {
  await page.goto('inspectors/' + id + '/');
  await expect(btn(page, 'Run')).toBeEnabled();
}
async function reset(page) {
  await btn(page, 'Reset').click();
  await expect(timeline(page)).toHaveCount(0);
}
async function run(page, decisions) {
  await btn(page, 'Run').click();
  await expect(status(page)).toContainText(/Complete/);
  await expect(timeline(page)).toHaveCount(decisions);
}
async function setup(page, {mode,seed,horizon,epsilon,schedule}) {
  if (seed !== undefined) await page.getByLabel('Seed', { exact: true }).fill(String(seed));
  if (horizon !== undefined) await page.getByLabel('Decisions', { exact: true }).fill(String(horizon));
  if (mode !== undefined) await modeInput(page).selectOption(mode);
  if (epsilon !== undefined) await page.getByLabel('Epsilon', { exact: true }).fill(String(epsilon));
  if (schedule !== undefined) await page.getByRole('combobox', { name: 'Reward schedule', exact: true }).selectOption(schedule);
  await reset(page);
}
async function steps(page, actions, horizon) {
  for (const [i, action] of actions.entries()) {
    await actionInput(page).selectOption(String(action));
    await btn(page, 'Step').click();
    await expect(status(page)).toContainText(i + 1 === horizon ? /Complete/ : /Ready for another decision/);
    await expect(timeline(page)).toHaveCount(i + 1);
  }
}
async function disclosure(page, label) {
  const summary = page.locator('details > summary').filter({ hasText: label });
  await expect(summary).toBeVisible();
  if (!await summary.evaluate(e => e.parentElement.open)) await summary.click();
}
async function downloadJSON(page, label) {
  const pending = page.waitForEvent('download');
  await btn(page, label).click();
  return JSON.parse(await readFile(await (await pending).path(), 'utf8'));
}
async function exportRun(page) {
  await disclosure(page, /^Tools — save, import or restore$/);
  return downloadJSON(page, 'Export run');
}
function numberArrays(actual, expected) {
  expect(actual).toHaveLength(expected.length);
  expected.forEach((x, i) => {
    if (x === null) expect(actual[i]).toBeNull();
    else expect(actual[i]).toBeCloseTo(x, 9);
  });
}
async function assertTrace(page, fixture, environment) {
  const archive = await exportRun(page);
  expect(archive).toMatchObject({ schemaVersion: 1, kind: 'rl-lab-run',
    backend: 'WebAssembly', engineVersion: environment, config: { environment } });
  expect(archive.transitions).toHaveLength(fixture.length);
  for (const [i, f] of fixture.entries()) {
    const cells = timeline(page).nth(i).locator('th,td');
    await expect(cells.nth(0)).toHaveText(String(f.step));
    await expect(cells.nth(1)).toHaveText(names[environment][f.action]);
    await expect(cells.nth(2)).toHaveText(String(f.reward));
    await expect(cells.nth(3)).toHaveText(String(f.total));
    const row = archive.transitions[i];
    expect(row).toMatchObject({ step: f.step, action: f.action, reward: f.reward,
      terminated: f.terminated, truncated: f.truncated,
      observation: { counts: f.before.counts, steps: i, actionMask:[true,true] },
      nextObservation: { counts: f.after.counts, steps: i + 1, totalReward: f.total, actionMask:f.truncated?[false,false]:[true,true] },
      info: { decisionReason: f.reason, oracle: { probabilities: f.probabilities,
        regretIncrement: f.regretIncrement, cumulativeRegret: f.cumulativeRegret, regime: f.regime } },
    });
    for (const [actual, expected] of [[row.observation,f.before],[row.nextObservation,f.after]]) {
      numberArrays(actual.means, expected.means);
      numberArrays(actual.sampleSD, expected.sampleSD);
      // Observations must not include unchosen outcomes, ground-truth reward
      // rates, future draws or the teaching oracle.
      for (const name of ['oracle','probabilities','futureReward','unchosenReward','randomDraw'])
        expect(actual).not.toHaveProperty(name);
    }
    numberArrays(row.info.selectionEstimates, f.estimates);
    numberArrays(row.info.ucbBonuses, f.bonuses);
    numberArrays(row.info.selectionScores, f.scores);
    if (i) expect(row.observation).toEqual(archive.transitions[i - 1].nextObservation);
  }
  return archive;
}
function repeatedFixture(config, base, n) {
  return Array.from({length:n}, (_, i) => {
    const seed = scenarioSeed(base, i);
    const rows = banditFixture({...config, seed});
    const last = rows.at(-1);
    const early = rows.slice(0, 20), late = rows.slice(20);
    const counts = part => [0, 1].map(a => part.filter(r => r.action === a).length);
    return {
      seed, steps:rows.length, totalReward:last.total, regret:last.cumulativeRegret,
      terminated:false, truncated:true, counts:last.after.counts,
      first20Counts:counts(early), laterCounts:counts(late),
      first20Reward:early.reduce((s,r)=>s+r.reward,0), laterReward:late.reduce((s,r)=>s+r.reward,0),
    };
  });
}
function stats(values) {
  return { mean: values.reduce((a,b)=>a+b,0)/values.length, min:Math.min(...values), max:Math.max(...values) };
}

async function displayedRegret(page, value) {
  await expect(page.locator('#bandit-regret')).toHaveText(String(value));
}
async function banditInspection(page) {
  await disclosure(page, /^Inspect estimates and decision$/);
  await expect(page.locator('#bandit-candidates')).toBeVisible();
}
async function dlValue(page, id, key) {
  const term = page.locator('#' + id + ' dt').filter({ hasText: new RegExp('^' + key + '$') });
  return term.locator('xpath=following-sibling::dd[1]');
}
async function compare(page, {model,schedule='stationary',mode,epsilon=.2,horizon,base=1,n=4}) {
  await disclosure(page, /^Compare seeds$/);
  await page.getByLabel('Base seed', { exact:true }).fill(String(base));
  await page.getByLabel('Trials', { exact:true }).fill(String(n));
  await page.getByRole('combobox', { name:'Comparison policy', exact:true }).selectOption(mode);
  if(mode==='epsilon') await page.getByLabel('Comparison epsilon',{exact:true}).fill(String(epsilon));
  await btn(page,'Run comparison').click();
  await expect(compareStatus(page)).toContainText(/Comparison complete/);
  const expected = repeatedFixture({model,schedule,mode,epsilon,horizon},base,n);
  const rewardStats = stats(expected.map(r=>r.totalReward));
  const regretStats = stats(expected.map(r=>r.regret));
  await expect(compareRows(page)).toHaveCount(n);
  for (const [i,row] of expected.entries()) {
    const cells = compareRows(page).nth(i).locator('th,td');
    for (const [j,value] of [row.seed,row.totalReward,horizon,'Truncated',row.regret].entries())
      await expect(cells.nth(j)).toHaveText(String(value));
    await expect(cells.nth(5)).toHaveText(names[model].map((name,i)=>name+': '+row.counts[i]).join(' · '));
  }
  await expect(page.locator('#compare-n')).toHaveText(String(n));
  for(const key of ['mean','min','max']){
    await expect(page.locator('#compare-'+key)).toHaveText(String(rewardStats[key]));
    await expect(page.locator('#compare-regret-'+key)).toHaveText(String(regretStats[key]));
  }
  const archive=await downloadJSON(page,'Export comparison');
  expect(archive).toMatchObject({schemaVersion:1,kind:'rl-lab-comparison',backend:'WebAssembly',
    engineVersion:model,stopReason:'complete',config:{environment:model,mode,seed:base,horizon,trials:n,schedule},
    rows:expected,summary:{n,...rewardStats,regret:regretStats}});
  if(mode==='epsilon') expect(archive.config.epsilon).toBe(epsilon);
  return archive;
}

test('bandit lesson observes only chosen outcomes; sample-average and oracle regret match an independent fixture',async({page},testInfo)=>{
  await openLesson(page,'unknown-study-payoffs');
  await setup(page,{mode:'manual',seed:16,horizon:5});
  await steps(page,[0],5);
  await expect(page.locator('#estimates tbody tr').nth(0)).toContainText(/Recall from cue/);
  const unknown=page.locator('#estimates tbody tr').nth(1);
  await expect(unknown).toContainText(/Explain example/);
  await expect(unknown).toContainText(/Unknown/);
  // Continue the exact sequence after a single observed decision.
  for(const [i,a] of [0,1,1,0].entries()){
    await actionInput(page).selectOption(String(a));await btn(page,'Step').click();
    await expect(status(page)).toContainText(i===3?/Complete/:/Ready for another decision/);
  }
  const fixture=banditFixture({manualActions:[0,0,1,1,0]});
  expect(fixture.map(r=>r.reward)).toEqual([1,0,1,1,1]);
  const archive=await assertTrace(page,fixture,'bandit-study-v1');
  expect(archive.transitions.at(-1).observation.means[0]).toBe(.5);
  expect(archive.transitions.at(-1).nextObservation.means[0]).toBeCloseTo(2/3,9);
  await displayedRegret(page,1.5);
  await banditInspection(page);
  await expect(await dlValue(page,'bandit-update','Selected action')).toHaveText('Recall from cue');
  await expect(await dlValue(page,'bandit-update','Count before')).toHaveText('2');
  await expect(await dlValue(page,'bandit-update','Count after')).toHaveText('3');
  await expect(await dlValue(page,'bandit-update','Observed mean before')).toHaveText('0.5');
  expect(Number(await (await dlValue(page,'bandit-update','Observed mean after')).textContent())).toBeCloseTo(2/3,4);
  await disclosure(page,/^Teaching oracle$/);
  await expect(await dlValue(page,'oracle-values','Expected regret increment')).toHaveText('0.5');
  await expect(await dlValue(page,'oracle-values','Cumulative expected regret')).toHaveText('1.5');
  await reset(page);await steps(page,[0,0,1,1,1],5);
  await assertTrace(page,banditFixture({manualActions:[0,0,1,1,1]}),'bandit-study-v1');
  await displayedRegret(page,1);
  await testInfo.attach('bandit-manual.json',{body:JSON.stringify(archive,null,2),contentType:'application/json'});
});

test('epsilon lesson verifies greedy cold-start, epsilon 0/1 semantics and actual exploration branch',async({page})=>{
  await openLesson(page,'try-or-use');
  await setup(page,{mode:'greedy',seed:16,horizon:8});
  await run(page,8);
  const greedyFixture=banditFixture({mode:'greedy',horizon:8});
  expect(greedyFixture.map(r=>r.action)).toEqual(Array(8).fill(0));
  const greedy=await assertTrace(page,greedyFixture,'bandit-study-v1');
  await setup(page,{mode:'epsilon',epsilon:0});await run(page,8);
  const noExplore=await assertTrace(page,banditFixture({mode:'epsilon',epsilon:0,horizon:8}),'bandit-study-v1');
  expect(noExplore.transitions.map(r=>[r.action,r.reward])).toEqual(greedy.transitions.map(r=>[r.action,r.reward]));
  expect(noExplore.transitions.every(r=>r.info.decisionReason==='epsilon-exploit')).toBe(true);
  await setup(page,{mode:'uniform'});await run(page,8);
  const uniform=await assertTrace(page,banditFixture({mode:'uniform',horizon:8}),'bandit-study-v1');
  await setup(page,{mode:'epsilon',epsilon:1});await run(page,8);
  const explore=await assertTrace(page,banditFixture({mode:'epsilon',epsilon:1,horizon:8}),'bandit-study-v1');
  expect(explore.transitions.map(r=>[r.action,r.reward])).toEqual(uniform.transitions.map(r=>[r.action,r.reward]));
  expect(explore.transitions.every(r=>r.info.decisionReason==='epsilon-explore')).toBe(true);
  await setup(page,{mode:'epsilon',epsilon:.2});await run(page,8);
  const f=banditFixture({mode:'epsilon',epsilon:.2,horizon:8});
  expect(f[0].reason).toBe('epsilon-explore');expect(f[0].action).toBe(f[0].greedy);
  const mixed=await assertTrace(page,f,'bandit-study-v1');
  expect(mixed.transitions.some(r=>r.info.decisionReason==='epsilon-explore')).toBe(true);
  expect(mixed.transitions.some(r=>r.info.decisionReason==='epsilon-exploit')).toBe(true);
  await displayedRegret(page,f.at(-1).cumulativeRegret);
  await setup(page,{mode:'epsilon',epsilon:1.1});
  await btn(page,'Run').click();
  await expect(status(page)).toContainText(/Error:/);
  await expect(timeline(page)).toHaveCount(0);
  await setup(page,{epsilon:.2});
  await run(page,8);
  expect((await exportRun(page)).transitions).toEqual(mixed.transitions);
});

test('optimistic prior is not an observation; UCB unseen order, score and tie match independent math',async({page},testInfo)=>{
  await openLesson(page,'optimism-and-uncertainty');
  await setup(page,{mode:'optimistic',seed:16,horizon:8});
  await btn(page,'Step').click();await expect(status(page)).toContainText(/Ready for another decision/);
  await banditInspection(page);
  const candidate=page.locator('#bandit-candidates tbody tr').nth(0).locator('th,td');
  await expect(candidate.nth(1)).toHaveText(/Unknown/);
  await expect(candidate.nth(2)).toHaveText('1.1');
  await run(page,8);
  const opt=await assertTrace(page,banditFixture({mode:'optimistic',horizon:8}),'bandit-study-v1');
  expect(opt.transitions.slice(0,2).map(r=>r.action)).toEqual([0,1]);
  expect(opt.transitions.slice(0,2).every(r=>r.info.decisionReason==='optimistic-unseen')).toBe(true);
  // Execute the exact authored seven-step evidence before independent tie cases.
  await setup(page,{mode:'ucb',seed:16,horizon:8});
  for(let i=0;i<7;i++){
    await btn(page,'Step').click();await expect(status(page)).toContainText(/Ready for another decision/);
  }
  const taughtFixture=banditFixture({mode:'ucb',seed:16,horizon:8});
  const seventh=(await exportRun(page)).transitions.at(-1);
  expect(seventh.observation.counts).toEqual([2,4]);expect(seventh.observation.means).toEqual([.5,.75]);
  expect(seventh.action).toBe(0);
  await run(page,8);
  await assertTrace(page,taughtFixture,'bandit-study-v1');
  await setup(page,{mode:'ucb',seed:2,horizon:3});await run(page,3);
  const tie=await assertTrace(page,banditFixture({mode:'ucb',seed:2,horizon:3}),'bandit-study-v1');
  const equal=tie.transitions[2].info.selectionScores;
  expect(equal[0]).toBeCloseTo(equal[1],9);expect(tie.transitions[2].action).toBe(0);
  await setup(page,{mode:'ucb',seed:0,horizon:7});await run(page,7);
  const bonus=await assertTrace(page,banditFixture({mode:'ucb',seed:0,horizon:7}),'bandit-study-v1');
  const last=bonus.transitions.at(-1);
  expect(last.action).toBe(0);expect(last.info.selectionEstimates).toEqual([0,1]);
  expect(last.info.selectionScores[0]).toBeGreaterThan(last.info.selectionScores[1]);
  await banditInspection(page);
  const scores=page.locator('#bandit-candidates tbody tr');
  expect(Number(await scores.nth(0).locator('th,td').nth(4).textContent())).toBeCloseTo(1.89301847,5);
  expect(Number(await scores.nth(1).locator('th,td').nth(4).textContent())).toBeCloseTo(1.84658360,5);
  await testInfo.attach('ucb-score.json',{body:JSON.stringify(last,null,2),contentType:'application/json'});
});

test('matched online comparisons preserve seed/budget, reward and regret and retain both batches',async({page},testInfo)=>{
  // Compare seeds is deliberately postponed to lesson 4, so use the
  // shared standalone workspace for this independent study-model fixture.
  await page.goto('playground/');
  await expect(btn(page,'Run')).toBeEnabled();
  await page.getByRole('combobox',{name:'Environment',exact:true}).selectOption('bandit-study-v1');
  await setup(page,{mode:'epsilon',seed:16,horizon:12,epsilon:.2});
  const config={model:'bandit-study-v1',horizon:12,base:1,n:4};
  const greedy=await compare(page,{...config,mode:'greedy'});
  const zero=await compare(page,{...config,mode:'epsilon',epsilon:0});
  expect(zero.rows).toEqual(greedy.rows);
  const uniform=await compare(page,{...config,mode:'uniform'});
  const one=await compare(page,{...config,mode:'epsilon',epsilon:1});
  expect(one.rows).toEqual(uniform.rows);
  const mixed=await compare(page,{...config,mode:'epsilon',epsilon:.2});
  expect(mixed.rows.map(r=>r.seed)).toEqual(greedy.rows.map(r=>r.seed));
  expect(mixed.rows.every(r=>r.steps===12&&r.counts.reduce((a,b)=>a+b,0)===12)).toBe(true);
  await disclosure(page,/^Completed comparisons$/);
  await expect(page.locator('#history-results')).toContainText(/greedy/i);
  await expect(page.locator('#history-results')).toContainText(/epsilon/i);
  await expect(page.locator('#history-select option')).toHaveCount(6);
  await expect(page.locator('#history-results tbody tr').first()).toContainText(/Matches current conditions/);
  await page.locator('#history-select').selectOption('1');
  const replayed=await downloadJSON(page,'Export comparison');
  expect(replayed.rows).toEqual(greedy.rows);expect(replayed.config).toEqual(greedy.config);
  await page.getByLabel('Base seed',{exact:true}).fill('2');
  await expect(page.locator('#history-results tbody tr').first()).toContainText(/Different conditions/);
  await testInfo.attach('matched-bandits.json',{body:JSON.stringify({greedy,zero,uniform,one,mixed},null,2),contentType:'application/json'});
});

test('device workload switch occurs between decision20 and21; stationary counterpart keeps rates',async({page},testInfo)=>{
  await openLesson(page,'when-success-rates-change');
  const config={model:'bandit-device-v1',mode:'fixed',seed:16,horizon:40};
  await setup(page,{mode:'fixed',seed:16,horizon:40,schedule:'drift'});await run(page,40);
  const drift=await assertTrace(page,banditFixture({...config,schedule:'drift'}),'bandit-device-v1');
  expect(drift.transitions[19].info.oracle).toMatchObject({probabilities:[.75,.25],regime:'initial',cumulativeRegret:0});
  expect(drift.transitions[20].info.oracle).toMatchObject({probabilities:[.25,.75],regime:'changed',regretIncrement:.5,cumulativeRegret:.5});
  expect(drift.transitions.at(-1).info.oracle.cumulativeRegret).toBe(10);
  await displayedRegret(page,10);
  await setup(page,{schedule:'stationary'});await run(page,40);
  const stationary=await assertTrace(page,banditFixture({...config,schedule:'stationary'}),'bandit-device-v1');
  expect(stationary.transitions.every(r=>r.info.oracle.regime==='initial'&&r.info.oracle.cumulativeRegret===0)).toBe(true);
  expect(stationary.transitions.slice(0,20)).toEqual(drift.transitions.slice(0,20));
  await displayedRegret(page,0);
  await testInfo.attach('drift-fixed.json',{body:JSON.stringify({drift,stationary},null,2),contentType:'application/json'});
});

test('device policy comparison exposes distinct pre/post periods and no fabricated regret or smaller budget',async({page},testInfo)=>{
  await openLesson(page,'when-success-rates-change');
  await setup(page,{mode:'epsilon',seed:16,horizon:40,epsilon:.2,schedule:'drift'});
  const config={model:'bandit-device-v1',schedule:'drift',horizon:40,n:4,base:16};
  const records=[];
  for(const mode of ['uniform','greedy','epsilon','ucb'])
    records.push(await compare(page,{...config,mode}));
  expect(records.every(r=>r.rows.every(row=>row.first20Counts.reduce((a,b)=>a+b,0)===20&&row.laterCounts.reduce((a,b)=>a+b,0)===20
    &&row.first20Reward+row.laterReward===row.totalReward))).toBe(true);
  for(const record of records) expect(record.rows.map(r=>r.seed)).toEqual(records[0].rows.map(r=>r.seed));
  await disclosure(page,/^Period breakdown$/);
  const periodRows=page.locator('#period-results tbody tr');
  await expect(periodRows).toHaveCount(4);
  const countText=counts=>names[config.model].map((name,i)=>name+': '+counts[i]).join(' · ');
  for(const [i,row] of records.at(-1).rows.entries()){
    const cells=periodRows.nth(i).locator('th,td');
    for(const [j,value] of [row.seed,countText(row.first20Counts),row.first20Reward,countText(row.laterCounts),row.laterReward].entries())
      await expect(cells.nth(j)).toHaveText(String(value));
  }
  // Change schedule without restoring the preset: retain the four drift
  // batches, then run all four stationary counterparts as taught.
  await page.getByRole('combobox',{name:'Reward schedule',exact:true}).selectOption('stationary');
  const stationary=[];
  for(const mode of ['uniform','greedy','epsilon','ucb'])
    stationary.push(await compare(page,{...config,schedule:'stationary',mode}));
  for(const record of stationary) expect(record.rows.map(r=>r.seed)).toEqual(records[0].rows.map(r=>r.seed));
  await disclosure(page,/^Completed comparisons$/);
  await expect(page.locator('#history-results tbody tr')).toHaveCount(8);
  // Newest stationary batch is first; oldest previous drift batch is last.
  await expect(page.locator('#history-results tbody tr').first()).toContainText(/Matches current conditions/);
  await expect(page.locator('#history-results tbody tr').last()).toContainText(/Different conditions/);
  await page.locator('#history-select').selectOption('1');
  expect((await downloadJSON(page,'Export comparison')).rows).toEqual(records[0].rows);
  await testInfo.attach('device-comparisons.json',{body:JSON.stringify({records,stationary},null,2),contentType:'application/json'});
  const viewport=await page.evaluate(()=>({view:document.documentElement.clientWidth,width:document.documentElement.scrollWidth}));
  expect(viewport.width).toBeLessThanOrEqual(viewport.view);
  await testInfo.attach('bandit-comparison.png',{body:await page.screenshot({fullPage:true,caret:'initial'}),contentType:'image/png'});
});
