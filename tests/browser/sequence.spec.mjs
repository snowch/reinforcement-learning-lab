import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// Independent integer reference, not imported from the engine. The discrete
// state contracts are sufficiently small to evaluate one transition by hand.
const MASK = (2n ** 32n) - 1n;
const GOLD = 0x9e3779b9n;
const next32 = state => (1664525n * state + 1013904223n) & MASK;
function scenarioSeed(base, index) {
  let x = (BigInt(base) + BigInt(index) * GOLD) & MASK;
  x = ((x ^ (x >> 16n)) * 0x85ebca6bn) & MASK;
  x = ((x ^ (x >> 13n)) * 0xc2b2ae35n) & MASK;
  return Number(x ^ (x >> 16n));
}
function randomActions(seed, n) {
  let state = BigInt(seed) ^ GOLD;
  return Array.from({ length: n }, () => {
    state = next32(state);
    return Number(state >= 0x80000000n);
  });
}
function delivery(actions, horizon) {
  let position = 0, total = 0;
  const result = [];
  for (const action of actions.slice(0, horizon)) {
    const old = position;
    position = action === 0 ? Math.min(2, old + 1) : Math.max(0, old - 1);
    const terminated = position === 2;
    const reward = terminated ? 4 : -1;
    total += reward;
    const step = result.length + 1;
    const truncated = !terminated && step === horizon;
    result.push({ step, action, reward, total, terminated, truncated,
      before: { position: old }, after: { position },
      info: { delivered: terminated, blocked: action === 1 && old === 0 } });
    if (terminated || truncated) break;
  }
  return result;
}
function battery(actions, horizon) {
  let energy = 1, slot = 0, total = 0;
  const result = [];
  for (const action of actions.slice(0, horizon)) {
    const before = { energy, slot };
    let reward = 0, used = 0, charged = 0;
    if (action === 1) {
      charged = Math.min(1, 2 - energy);
      energy += charged;
    } else {
      const cost = slot === 0 ? 1 : 2;
      if (energy >= cost) {
        used = cost; energy -= cost; reward = slot === 0 ? 2 : 5;
      }
    }
    ++slot; total += reward;
    const terminated = slot === 2;
    const truncated = !terminated && slot === horizon;
    result.push({ step: slot, action, reward, total, terminated, truncated,
      before, after: { energy, slot }, info: { sent: used > 0, energyUsed: used, charged } });
    if (terminated || truncated) break;
  }
  return result;
}
function fixedStudy(seed, horizon) {
  let state = BigInt(seed), totalReward = 0;
  for (let i = 0; i < horizon; ++i) {
    state = next32(state);
    totalReward += Number(state < 0xc0000000n);
  }
  return { seed, totalReward, steps: horizon, terminated: false, truncated: true };
}
function deliveryTrial(seed, horizon, policy) {
  const actions = policy === 'fixed' ? Array(horizon).fill(0) : randomActions(seed, horizon);
  const last = delivery(actions, horizon).at(-1);
  return { seed, totalReward: last.total, steps: last.step,
    terminated: last.terminated, truncated: last.truncated };
}

const btn = (page, name) => page.getByRole('button', { name, exact: true });
const mode = page => page.getByRole('combobox', { name: 'Mode', exact: true });
const action = page => page.getByRole('combobox', { name: 'Action', exact: true });
const timeline = page => page.locator('#timeline tbody tr');
const status = page => page.locator('#run-status');
const policy = page => page.getByRole('combobox', { name: 'Comparison policy', exact: true });
const compareRows = page => page.locator('#comparison-results tbody tr');
const compareStatus = page => page.locator('#comparison-status');
const modelNames = {
  'delivery-v1': ['Move toward customer','Move toward depot'],
  'battery-v1': ['Request send','Charge'],
};
async function lesson(page, id) {
  await page.goto('inspectors/' + id + '/');
  await expect(btn(page, 'Run')).toBeEnabled(); // JS initialisation, not merely HTML.
}
async function reset(page) { await btn(page, 'Reset').click(); await expect(timeline(page)).toHaveCount(0); }
async function run(page, count) {
  await btn(page, 'Run').click();
  await expect(status(page)).toContainText(/Complete/);
  await expect(timeline(page)).toHaveCount(count);
}
async function stepActions(page, actions, complete = true) {
  for (const [i, a] of actions.entries()) {
    await action(page).selectOption(String(a));
    await btn(page, 'Step').click();
    await expect(status(page)).toContainText(i === actions.length - 1 && complete ? /Complete/ : /Ready for another decision/);
    await expect(timeline(page)).toHaveCount(i+1);
  }
}
async function disclosure(page, text) {
  const summary=page.locator('details > summary').filter({ hasText: text });
  await expect(summary).toBeVisible();
  if (!await summary.evaluate(el=>el.parentElement.open)) await summary.click();
}
async function exportRun(page) {
  await disclosure(page, /^Tools — save, import or restore$/);
  return downloadJSON(page, 'Export run');
}
async function downloadJSON(page, name) {
  const pending=page.waitForEvent('download');
  await btn(page,name).click();
  const d=await pending;
  return JSON.parse(await readFile(await d.path(), 'utf8'));
}
async function checkTrace(page, fixture, environment) {
  await expect(timeline(page)).toHaveCount(fixture.length);
  const archive=await exportRun(page);
  expect(archive).toMatchObject({ schemaVersion:1, kind:'rl-lab-run', backend:'WebAssembly',
    engineVersion:environment, config:{environment} });
  for (const [i, f] of fixture.entries()) {
    const cells=timeline(page).nth(i).locator('th,td');
    await expect(cells.nth(0)).toHaveText(String(f.step));
    await expect(cells.nth(1)).toHaveText(modelNames[environment][f.action]);
    await expect(cells.nth(2)).toHaveText(String(f.reward));
    await expect(cells.nth(3)).toHaveText(String(f.total));
    const row=archive.transitions[i];
    expect(row).toMatchObject({ step:f.step, action:f.action, reward:f.reward,
      terminated:f.terminated,truncated:f.truncated,info:f.info,
      observation:{state:f.before,steps:i,actionMask:[true,true]},
      nextObservation:{state:f.after,steps:i+1,totalReward:f.total,
        actionMask:f.terminated||f.truncated?[false,false]:[true,true]}});
    if (i) expect(row.observation).toEqual(archive.transitions[i-1].nextObservation);
  }
  const last=fixture.at(-1);
  if(last.terminated||last.truncated) expect(archive.stopReason).toBe(last.terminated?'terminated':'truncated');
  return archive;
}
async function inspect(page, expected) {
  await disclosure(page,/^Inspect the last transition$/);
  const dl=page.locator('#inspector');
  await expect(dl).toBeVisible();
  for (const [name,value] of Object.entries(expected)) {
    const dt=dl.locator('dt').filter({ hasText:new RegExp('^'+name+'$') });
    await expect(dt.locator('xpath=following-sibling::dd[1]')).toHaveText(value);
  }
}
async function gamma(page,value,rewards) {
  await disclosure(page,/^Returns$/);
  await page.getByLabel('Discount (gamma)',{exact:true}).fill(String(value));
  await expect(page.locator('#returns-status')).toContainText(/Calculated in WebAssembly/);
  let weight=1,total=0;
  const terms=rewards.map((reward,index)=>{
    const term={index,reward,weight,contribution:weight*reward};
    total+=term.contribution;weight*=value;return term;
  });
  await expect(page.locator('#undiscounted-return')).toHaveText(String(rewards.reduce((a,b)=>a+b,0)));
  await expect(page.locator('#discounted-return')).toHaveText(String(total));
  const rows=page.locator('#return-terms tbody tr');
  await expect(rows).toHaveCount(terms.length);
  for(const [i,term] of terms.entries()) {
    const cells=rows.nth(i).locator('th,td');
    for(const [j,value] of [i+1,term.reward,term.weight,term.contribution].entries())
      await expect(cells.nth(j)).toHaveText(String(value));
  }
  const archive=await exportRun(page);
  expect(archive.returns).toMatchObject({backend:'WebAssembly',gamma:value,total,terms});
  return archive;
}
async function comparison(page, {base=1,trials=4,mode='fixed',fixture}) {
  await disclosure(page,/^Compare seeds$/);
  await page.getByLabel('Base seed',{exact:true}).fill(String(base));
  await page.getByLabel('Trials',{exact:true}).fill(String(trials));
  await policy(page).selectOption(mode);
  await btn(page,'Run comparison').click();
  await expect(compareStatus(page)).toContainText(/Comparison complete/);
  const expected=Array.from({length:trials},(_,i)=>fixture(scenarioSeed(base,i)));
  const totals=expected.map(r=>r.totalReward);
  const summary={n:trials,mean:totals.reduce((a,b)=>a+b,0)/trials,min:Math.min(...totals),max:Math.max(...totals)};
  await expect(compareRows(page)).toHaveCount(trials);
  for(const [i,row] of expected.entries()){
    const cells=compareRows(page).nth(i).locator('th,td');
    for(const [j,value] of [row.seed,row.totalReward,row.steps,row.terminated?'Terminated':'Truncated'].entries())
      await expect(cells.nth(j)).toHaveText(String(value));
  }
  for(const [key,value] of Object.entries(summary))
    await expect(page.locator('#compare-'+key)).toHaveText(String(value));
  const result=await downloadJSON(page,'Export comparison');
  expect(result).toMatchObject({schemaVersion:1,kind:'rl-lab-comparison',backend:'WebAssembly',stopReason:'complete',
    config:{seed:base,mode,trials,horizon:4},rows:expected,summary});
  return result;
}

test('delivery lesson exposes actual state, negative and terminal reward and a blocked move',async({page})=>{
  await lesson(page,'one-delivery-step');
  await expect(mode(page)).toHaveValue('manual');
  await expect(page.getByLabel('Decisions',{exact:true})).toHaveValue('4');
  await reset(page);
  await stepActions(page,[0],false);
  await inspect(page,{'Previous position':'0 (Depot)','Position after':'1 (Junction)','Reward':'-1',Terminated:'No',Truncated:'No'});
  await btn(page,'Step').click();await expect(status(page)).toContainText(/Complete/);
  await inspect(page,{'Previous position':'1 (Junction)','Position after':'2 (Customer)','Reward':'4',Terminated:'Yes',Truncated:'No'});
  await checkTrace(page,delivery([0,0],4),'delivery-v1');

  await reset(page); await stepActions(page,[1,0],false);
  const blocked=await checkTrace(page,delivery([1,0],4),'delivery-v1');
  expect(blocked.transitions[0].info.blocked).toBe(true);
  await reset(page);await stepActions(page,[0,1],false);
  await inspect(page,{'Previous position':'1 (Junction)','Position after':'0 (Depot)','Reward':'-1',Terminated:'No',Truncated:'No'});
  await checkTrace(page,delivery([0,1],4),'delivery-v1');
});

test('routes compare manual, known fixed and genuine random policy; horizon flags differ',async({page})=>{
  await lesson(page,'routes-and-policies');await reset(page);
  await stepActions(page,[0,1,0,0]);
  await checkTrace(page,delivery([0,1,0,0],4),'delivery-v1');
  await mode(page).selectOption('fixed');await reset(page);await run(page,2);
  await checkTrace(page,delivery([0,0],4),'delivery-v1');
  await page.getByLabel('Decisions',{exact:true}).fill('8');await mode(page).selectOption('random');await reset(page);await run(page,5);
  const random=randomActions(1,8);
  expect(random.slice(0,5)).toEqual([0,1,1,0,0]);
  const one=await checkTrace(page,delivery(random,8),'delivery-v1');
  await reset(page);await run(page,5);
  expect((await exportRun(page)).transitions).toEqual(one.transitions);
  await page.getByLabel('Decisions',{exact:true}).fill('1');await mode(page).selectOption('fixed');await reset(page);await run(page,1);
  await inspect(page,{'Position after':'1 (Junction)',Terminated:'No',Truncated:'Yes'});
  await checkTrace(page,delivery([0],1),'delivery-v1');
  await page.getByLabel('Decisions',{exact:true}).fill('2');await reset(page);await run(page,2);
  await checkTrace(page,delivery([0,0],2),'delivery-v1');
});

test('battery lesson distinguishes immediate reward, resource conservation, capacity and truncation',async({page})=>{
  await lesson(page,'save-energy-for-later');await reset(page);
  await stepActions(page,[0,0]);
  await checkTrace(page,battery([0,0],2),'battery-v1');
  await inspect(page,{'Previous energy':'0 of 2 units','Energy after':'0 of 2 units','Opportunity after':'2 (finished)',Terminated:'Yes',Truncated:'No'});
  await reset(page);await stepActions(page,[1,0]);
  const patient=await checkTrace(page,battery([1,0],2),'battery-v1');
  expect(patient.transitions.at(-1).nextObservation.totalReward).toBe(5);
  await inspect(page,{'Previous energy':'2 of 2 units','Energy after':'0 of 2 units','Reward':'5',Terminated:'Yes'});
  await page.getByLabel('Decisions',{exact:true}).fill('1');await reset(page);await stepActions(page,[1]);
  await checkTrace(page,battery([1],1),'battery-v1');
  await page.getByLabel('Decisions',{exact:true}).fill('2');await reset(page);await stepActions(page,[1,1]);
  await checkTrace(page,battery([1,1],2),'battery-v1');
});

test('undiscounted return includes every executed cost and final reward; truncated return is only observed prefix',async({page})=>{
  await lesson(page,'add-up-feedback');await reset(page);
  await stepActions(page,[0,1,0,0]);
  await gamma(page,1,[-1,-1,-1,4]);
  await checkTrace(page,delivery([0,1,0,0],4),'delivery-v1');
  await reset(page);await stepActions(page,[0,0]);await gamma(page,1,[-1,4]);
  await reset(page);await action(page).selectOption('1');await run(page,4);await gamma(page,1,[-1,-1,-1,-1]);
  await checkTrace(page,delivery([1,1,1,1],4),'delivery-v1');
});

test('discount lesson changes retrospective weighting, not the executed trajectory; playground battery is consistent',async({page},testInfo)=>{
  await lesson(page,'give-later-rewards-weight');await reset(page);await run(page,2);
  const first=await gamma(page,.5,[-1,4]);
  const zero=await gamma(page,0,[-1,4]);
  const one=await gamma(page,1,[-1,4]);
  expect(first.transitions).toEqual(zero.transitions);expect(one.transitions).toEqual(first.transitions);
  await page.getByLabel('Discount (gamma)',{exact:true}).fill('1.1');
  await expect(page.locator('#returns-status')).toContainText(/Enter a discount from 0 to 1/);
  await expect(page.locator('#discounted-return')).toHaveText('—');
  await mode(page).selectOption('manual');await reset(page);await stepActions(page,[0,1,0,0]);await gamma(page,.5,[-1,-1,-1,4]);
  await page.goto('playground/');await expect(btn(page,'Run')).toBeEnabled();
  await page.getByRole('combobox',{name:'Environment',exact:true}).selectOption('battery-v1');
  await page.getByLabel('Decisions',{exact:true}).fill('2');await mode(page).selectOption('manual');await reset(page);
  await stepActions(page,[0,0]);await gamma(page,.5,[2,0]);await gamma(page,.25,[2,0]);
  await reset(page);await stepActions(page,[1,0]);await gamma(page,.5,[0,5]);await gamma(page,.25,[0,5]);
  const size=await page.evaluate(()=>({view:document.documentElement.clientWidth,width:document.documentElement.scrollWidth}));
  expect(size.width).toBeLessThanOrEqual(size.view);
  await testInfo.attach('battery-returns.png',{body:await page.screenshot({fullPage:true,caret:'initial'}),contentType:'image/png'});
});

test('uncertainty lesson compares actual different seeds; extending sample preserves prior raw trials',async({page},testInfo)=>{
  await lesson(page,'sample-uncertain-feedback');await reset(page);await run(page,4);
  const single=await exportRun(page);
  expect(single.transitions.reduce((a,r)=>a+r.reward,0)).toBe(4);
  const four=await comparison(page,{fixture:s=>fixedStudy(s,4)});
  expect(four.rows.map(r=>r.seed)).toEqual([1364076727,2527132011,314344336,2535364964]);
  expect(four.rows.map(r=>r.totalReward)).toEqual([2,3,4,3]);
  const five=await comparison(page,{trials:5,fixture:s=>fixedStudy(s,4)});
  expect(five.rows.slice(0,4)).toEqual(four.rows);expect(five.summary.mean).toBe(3.2);
  expect((await exportRun(page)).transitions).toEqual(single.transitions);
  await testInfo.attach('study-comparison.json',{body:JSON.stringify(five,null,2),contentType:'application/json'});
});

test('matched policy comparison on same seed set preserves budget, raw ending and a distinct base-seed set',async({page},testInfo)=>{
  await lesson(page,'compare-many-trips');await reset(page);await run(page,4);
  const random=await comparison(page,{mode:'random',fixture:s=>deliveryTrial(s,4,'random')});
  expect(random.rows.map(r=>r.totalReward)).toEqual([-4,2,1,3]);
  expect(random.summary.mean).toBe(.5);
  const fixed=await comparison(page,{fixture:s=>deliveryTrial(s,4,'fixed')});
  expect(fixed.rows.map(r=>r.seed)).toEqual(random.rows.map(r=>r.seed));
  expect(fixed.rows.map(r=>r.totalReward)).toEqual([3,3,3,3]);
  expect(fixed.config.horizon).toBe(random.config.horizon);
  expect(random.rows.filter(r=>r.terminated)).toHaveLength(3);expect(fixed.rows.every(r=>r.terminated&&r.steps===2)).toBe(true);
  const newRandom=await comparison(page,{base:20,mode:'random',fixture:s=>deliveryTrial(s,4,'random')});
  const newFixed=await comparison(page,{base:20,fixture:s=>deliveryTrial(s,4,'fixed')});
  expect(newRandom.rows.map(r=>r.seed)).not.toEqual(random.rows.map(r=>r.seed));
  expect(newFixed.rows.map(r=>r.seed)).toEqual(newRandom.rows.map(r=>r.seed));
  await testInfo.attach('matched-delivery.json',{body:JSON.stringify({random,fixed,newRandom,newFixed},null,2),contentType:'application/json'});
});

test('comparison pause and cancel retain actual rows but never claim partial aggregate',async({page})=>{
  await lesson(page,'compare-many-trips');await disclosure(page,/^Compare seeds$/);
  await page.getByLabel('Trials',{exact:true}).fill('100');
  await btn(page,'Run comparison').click();await expect(compareStatus(page)).toContainText(/Running comparison/);
  await expect.poll(()=>compareRows(page).count()).toBeGreaterThan(0);
  await btn(page,'Pause comparison').click();await expect(compareStatus(page)).toContainText(/Paused comparison/);
  const count=await compareRows(page).count();
  await new Promise(resolve=>setTimeout(resolve,250));await expect(compareRows(page)).toHaveCount(count);
  await btn(page,'Resume comparison').click();await expect(compareStatus(page)).toContainText(/Running comparison/);
  await expect.poll(()=>compareRows(page).count()).toBeGreaterThan(count);
  await btn(page,'Cancel comparison').click();await expect(compareStatus(page)).toContainText(/cancelled/i);
  const stopped=await compareRows(page).count();
  expect(stopped).toBeLessThan(100);
  await new Promise(resolve=>setTimeout(resolve,250));await expect(compareRows(page)).toHaveCount(stopped);
  await expect(page.locator('#compare-mean')).toHaveText('—');
  const partial=await downloadJSON(page,'Export comparison');
  expect(partial.stopReason).toBe('cancelled');expect(partial.summary).toBeNull();expect(partial.rows).toHaveLength(stopped);
});

test('workbench holds controls until delayed script initializes; actual browser fetch verifies loaded WASM bytes',async({page,context})=>{
  let releaseModule;
  const gate=new Promise(resolve=>{releaseModule=resolve;});
  let intercepted=false;
  await page.route('**/assets/workbench.mjs',async route=>{
    intercepted=true;await gate;await route.continue();
  });
  try {
    await page.goto('inspectors/one-delivery-step/',{waitUntil:'commit'});
    await expect.poll(()=>intercepted).toBe(true);
    await expect(btn(page,'Run')).toBeDisabled();
    await expect(btn(page,'Step')).toBeDisabled();
    await expect(mode(page)).toBeDisabled();
    await expect(page.getByLabel('Seed',{exact:true})).toBeDisabled();
    await expect(status(page)).toContainText(/Loading workbench/i);
  } finally {
    releaseModule();
  }
  await expect(btn(page,'Run')).toBeEnabled();
  await expect(mode(page)).toBeEnabled();
  const responsePromise=context.waitForEvent('response',r=>/\.wasm(?:\?|$)/.test(r.url()));
  await stepActions(page,[0],false);
  const response=await responsePromise;
  expect(response.ok()).toBe(true);
  expect(response.headers()['content-type']).toMatch(/^application\/wasm(?:;|$)/i);
  // Re-fetch from the browser itself (not a separate Node network client), so
  // the check also works on actual Pages under a managed browser network.
  const binary=await page.evaluate(async url=>{
    const r=await fetch(url);const bytes=new Uint8Array(await r.arrayBuffer());
    return {ok:r.ok,mime:r.headers.get('content-type'),magic:[...bytes.subarray(0,4)]};
  },response.url());
  expect(binary).toMatchObject({ok:true,magic:[0,97,115,109]});
  expect(binary.mime).toMatch(/^application\/wasm(?:;|$)/i);
  await checkTrace(page,delivery([0],4),'delivery-v1');
});
