import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('.', import.meta.url));
const temp = mkdtempSync(join(tmpdir(), 'rl-native-'));
const native = join(temp, 'study');
execFileSync(process.env.CC || 'cc', ['-std=c11', '-Wall', '-Wextra', '-Werror', '-O2', '-ffp-contract=off',
  'study.c', 'bandit.c', 'native.c', '-o', native], { cwd });
after(() => rmSync(temp, { recursive: true, force: true }));

const module = new WebAssembly.Module(readFileSync(join(cwd, 'engine.wasm')));
const instance = () => new WebAssembly.Instance(module, {}).exports;
const load = (w, s) => {
  const bytes = new TextEncoder().encode(s);
  if (bytes.length <= 256) new Uint8Array(w.memory.buffer, w.rl_source_ptr(), bytes.length).set(bytes);
  return w.rl_prepare_source(bytes.length);
};
const observe = w => ({
  steps: w.rl_steps(), action: w.rl_last_action(), lastReward: w.rl_last_reward(),
  counts: [w.rl_count(0), w.rl_count(1)], means: [w.rl_mean(0), w.rl_mean(1)],
  totalReward: w.rl_total_reward(), truncated: !!w.rl_truncated()
});
function wasmRun(seed, horizon, mode, sourceOrActions = '') {
  const w = instance();
  assert.equal(w.rl_reset(seed, horizon), 0);
  if (mode === 4) assert.equal(load(w, sourceOrActions), 0);
  const trace = [observe(w)];
  for (let k = 0; k < horizon; k++) {
    assert.equal(w.rl_step(mode, mode === 0 ? Number(sourceOrActions[k]) : 0), 0);
    trace.push(observe(w));
  }
  assert.equal(w.rl_step(mode, 0), 3); // Horizon cap.
  assert.deepEqual(observe(w), trace.at(-1)); // Error cannot mutate the state.
  return trace;
}
const nativeRun = (seed, horizon, mode, src = '') =>
  execFileSync(native, [String(seed), String(horizon), String(mode), src], { encoding: 'utf8' })
    .trim().split('\n').map(JSON.parse);

test('WASM module has zero host imports and fixed 64 KiB memory', () => {
  assert.deepEqual(WebAssembly.Module.imports(module), []);
  const w = instance();
  assert.equal(w.memory.buffer.byteLength, 65536);
  assert.throws(() => w.memory.grow(1), RangeError);
});
test('seed 1 independent hand fixture: source edit changes decisions and observed feedback', () => {
  // Seed 1 LCG draws in hexadecimal: 3c88596c 5e8885db 8116017e b4733ac5
  // 0cf06d60 5e98c13f c656dd92 8e625fc9. Compare to c0000000 / 40000000.
  const alternating = wasmRun(1, 8, 4, 'steps % 2');
  const fixed = wasmRun(1, 8, 4, '0');
  assert.deepEqual(alternating.slice(1).map(r => r.action), [0, 1, 0, 1, 0, 1, 0, 1]);
  assert.deepEqual(alternating.slice(1).map(r => r.lastReward), [1, 0, 1, 0, 1, 0, 0, 0]);
  assert.deepEqual(alternating.at(-1), { steps: 8, action: 1, lastReward: 0, counts: [4, 4],
    means: [0.75, 0], totalReward: 3, truncated: true });
  assert.deepEqual(fixed.slice(1).map(r => r.lastReward), [1, 1, 1, 1, 1, 1, 0, 1]);
  assert.equal(fixed.at(-1).totalReward, 7);
  assert.deepEqual(alternating, wasmRun(1, 8, 4, 'steps % 2'));
});
test('learner tries both actions then exploits larger observed mean, ties choose first', () => {
  const trace = wasmRun(1, 8, 3);
  assert.deepEqual(trace.slice(1).map(r => r.action), [0, 1, 0, 0, 0, 0, 0, 0]);
  assert.equal(trace.at(-1).totalReward, 6);
  // A second unobserved action still gets its initial trial.
  const tieSeed = 3;
  const w = instance(); w.rl_reset(tieSeed, 3);
  w.rl_step(0, 0); w.rl_step(0, 0);
  assert.equal(w.rl_step(3, 0), 0);
  assert.equal(w.rl_last_action(), 1); // Unseen action gets its first trial.
  // Seed 8 has first two LCG draws 0x3d3a23c7, 0x01130e7a: both actions get 1.
  const tie = instance(); tie.rl_reset(8, 3);
  tie.rl_step(0, 0); tie.rl_step(0, 1);
  assert.equal(tie.rl_mean(0), 1); assert.equal(tie.rl_mean(1), 1);
  tie.rl_step(3, 0); assert.equal(tie.rl_last_action(), 0);
});
test('native and WASM traces match across modes, boundaries and seeds', () => {
  for (const seed of [0, 1, 42, 123456789, 0xffffffff]) {
    for (const [mode, source] of [[0, '01010101'], [1, ''], [2, ''], [3, ''], [4, 'steps % 2'],
      [4, '(count0 + count1) % 2'], [4, '1 - (steps % 2)']]) {
      assert.deepEqual(wasmRun(seed, 8, mode, source), nativeRun(seed, 8, mode, source));
    }
  }
  assert.deepEqual(wasmRun(0xffffffff, 100, 3), nativeRun(0xffffffff, 100, 3));
  assert.deepEqual(wasmRun(0, 1, 1), nativeRun(0, 1, 1));
});
test('invalid horizon, actions and modes cannot advance state', () => {
  const w = instance();
  assert.equal(w.rl_reset(0, 0), 1);
  assert.equal(w.rl_reset(1, 101), 1);
  assert.equal(w.rl_reset(1, 8), 0);
  const initial = observe(w);
  assert.equal(w.rl_step(0, -1), 2);
  assert.equal(w.rl_step(0, 2), 2);
  assert.equal(w.rl_step(99, 0), 1);
  assert.deepEqual(observe(w), initial);
});
test('bounded expression parser rejects unsupported grammar and unsafe values', () => {
  const w = instance();
  assert.equal(w.rl_reset(1, 8), 0);
  const initial = observe(w);
  for (const [src, error] of [['', 4], ['1'.repeat(257), 4], ['while(1)', 5], ['fetch(1)', 5],
    ['2;1', 5], ['steps +', 5], ['(1', 5], ['('.repeat(20) + '0' + ')'.repeat(20), 6],
    ['10000000000', 7]]) {
    assert.equal(load(w, src), error, src);
    assert.equal(w.rl_step(4, 0), 4);
    assert.deepEqual(observe(w), initial);
  }
  for (const [src, error] of [['1/0', 8], ['1 % 0', 8], ['0.5 % 2', 9], ['2', 10],
    ['1000000000 * 2', 7], ['0.5', 10], ['lastReward', 10]]) {
    assert.equal(load(w, src), 0, src);
    assert.equal(w.rl_step(4, 0), error, src);
    assert.deepEqual(observe(w), initial);
  }
  assert.equal(load(w, '1 + 2 * 3 - 6'), 0);
  assert.equal(w.rl_step(4, 0), 0);
  assert.equal(w.rl_last_action(), 1);
  // Corrected source can run with the unchanged state, same seed reward.
  assert.equal(w.rl_last_reward(), 1);
});
test('random policy draws do not perturb environment RNG sequence', () => {
  const random = wasmRun(1, 8, 2);
  const actions = random.slice(1).map(x => x.action).join('');
  assert.equal(actions, '01100000');
  assert.equal(random.at(-1).totalReward, 5);
  assert.deepEqual(random, wasmRun(1, 8, 0, actions));
});

// Chapter 1: sequential environments reuse the same transition contract and
// explicit stop flags. Native observations add environment-specific fields.
function observeEnv(w, env) {
  const o = observe(w);
  if (env === 0) return o;
  const done = !!(w.rl_terminated() || w.rl_truncated());
  return {
    ...o, terminated: !!w.rl_terminated(), actionMask: [!done, !done],
    ...(env === 1
      ? { state: { position: w.rl_position() }, info: { delivered: !!w.rl_terminated(), blocked: !!w.rl_blocked() } }
      : { state: { energy: w.rl_energy(), slot: w.rl_slot() },
        info: { sent: !!w.rl_sent(), energyUsed: w.rl_energy_used(), charged: w.rl_charged() } })
  };
}
function runEnv(env, seed, horizon, mode, actions = '') {
  const w = instance();
  assert.equal(w.rl_reset_env(seed, horizon, env), 0);
  const trace = [observeEnv(w, env)];
  for (let i = 0; !w.rl_terminated() && !w.rl_truncated(); ++i) {
    if (mode === 0 && i >= actions.length) break;
    assert.equal(w.rl_step(mode, mode === 0 ? Number(actions[i]) : 0), 0);
    trace.push(observeEnv(w, env));
  }
  if (w.rl_terminated() || w.rl_truncated()) {
    assert.equal(w.rl_step(mode, 0), 3);
    assert.deepEqual(observeEnv(w, env), trace.at(-1));
  }
  return trace;
}
const nativeEnv = (env, seed, horizon, mode, actions = '') =>
  execFileSync(native, [String(seed), String(horizon), String(mode), actions, String(env)], { encoding: 'utf8' })
    .trim().split('\n').map(JSON.parse);

test('delivery: hand-calculated positions, effort costs, bonus and natural termination', () => {
  const direct = runEnv(1, 1, 2, 1);
  assert.deepEqual(direct.map(o => o.state.position), [0, 1, 2]);
  assert.deepEqual(direct.slice(1).map(o => o.lastReward), [-1, 4]);
  assert.deepEqual(direct.map(o => o.totalReward), [0, -1, 3]);
  assert.deepEqual(direct.map(o => o.actionMask), [[true, true], [true, true], [false, false]]);
  assert.deepEqual(direct.at(-1).info, { delivered: true, blocked: false });
  assert.equal(direct.at(-1).terminated, true);
  assert.equal(direct.at(-1).truncated, false); // Arrival on last permitted move is natural termination.
  const detour = runEnv(1, 1, 4, 0, '0100');
  assert.deepEqual(detour.map(o => o.state.position), [0, 1, 0, 1, 2]);
  assert.deepEqual(detour.slice(1).map(o => o.lastReward), [-1, -1, -1, 4]);
  assert.equal(detour.at(-1).totalReward, 1);
  const blocked = runEnv(1, 1, 4, 0, '1111');
  assert.deepEqual(blocked.map(o => o.state.position), [0, 0, 0, 0, 0]);
  assert.deepEqual(blocked.slice(1).map(o => o.info.blocked), [true, true, true, true]);
  assert.equal(blocked.at(-1).totalReward, -4);
  assert.equal(blocked.at(-1).truncated, true);
  assert.equal(blocked.at(-1).terminated, false);
  const cutoff = runEnv(1, 1, 1, 1).at(-1);
  assert.equal(cutoff.state.position, 1);
  assert.equal(cutoff.totalReward, -1);
  assert.equal(cutoff.truncated, true);
  assert.equal(cutoff.terminated, false);
});
test('delivery random policy fixture: seeded actions, no environment randomness', () => {
  const random = runEnv(1, 1, 8, 2);
  assert.deepEqual(random.slice(1).map(o => o.action), [0, 1, 1, 0, 0]);
  assert.deepEqual(random.map(o => o.state.position), [0, 1, 0, 0, 1, 2]);
  assert.deepEqual(random.slice(1).map(o => o.lastReward), [-1, -1, -1, -1, 4]);
  assert.equal(random.at(-1).totalReward, 0);
  assert.deepEqual(random, runEnv(1, 42, 8, 0, '01100'));
  assert.deepEqual(random, runEnv(1, 1, 8, 2));
});
test('battery: all two-decision choices, energy conservation and terminal/cutoff flags', () => {
  // Hand enumeration: first action send leaves 0, charge leaves 2.
  // Second send requires 2 and earns 5; charge adds one if not full.
  const fixtures = [
    ['00', [1, 0, 0], [2, 0], [1, 0], [0, 0]],
    ['01', [1, 0, 1], [2, 0], [1, 0], [0, 1]],
    ['10', [1, 2, 0], [0, 5], [0, 2], [1, 0]],
    ['11', [1, 2, 2], [0, 0], [0, 0], [1, 0]]
  ];
  for (const [actions, energy, rewards, energyUsed, charged] of fixtures) {
    const trace = runEnv(2, 1, 2, 0, actions);
    assert.deepEqual(trace.map(o => o.state.energy), energy);
    assert.deepEqual(trace.slice(1).map(o => o.lastReward), rewards);
    assert.deepEqual(trace.slice(1).map(o => o.info.energyUsed), energyUsed);
    assert.deepEqual(trace.slice(1).map(o => o.info.charged), charged);
    assert.deepEqual(trace.map(o => o.state.slot), [0, 1, 2]);
    for (let i = 1; i < trace.length; i++) {
      const t = trace[i], prev = trace[i - 1];
      assert.equal(t.state.energy, prev.state.energy + t.info.charged - t.info.energyUsed);
      assert.ok(t.state.energy >= 0 && t.state.energy <= 2);
      assert.equal(t.info.sent, t.info.energyUsed > 0);
    }
    assert.equal(trace.at(-1).terminated, true);
    assert.equal(trace.at(-1).truncated, false);
  }
  const cutoff = runEnv(2, 1, 1, 0, '1').at(-1);
  assert.equal(cutoff.state.energy, 2);
  assert.equal(cutoff.truncated, true);
  assert.equal(cutoff.terminated, false);
  assert.deepEqual(cutoff.actionMask, [false, false]);
});
test('new environments native/WASM exact trace parity and invalid configuration atomicity', () => {
  for (const env of [1, 2]) {
    for (const seed of [0, 1, 8, 20, 42, 0xffffffff]) {
      for (const limit of [1, 2, 4, 8, 100]) {
        for (const mode of [0, 1, 2]) {
          const actions = mode === 0 ? '01'.repeat(50).slice(0, limit) : '';
          assert.deepEqual(runEnv(env, seed, limit, mode, actions), nativeEnv(env, seed, limit, mode, actions));
        }
      }
    }
  }
  const w = instance();
  for (const env of [1, 2]) {
    assert.equal(w.rl_reset_env(1, 8, env), 0);
    const initial = observeEnv(w, env);
    assert.equal(w.rl_step(0, -1), 2);
    assert.equal(w.rl_step(0, 2), 2);
    assert.equal(w.rl_step(3, 0), 1);
    assert.equal(w.rl_step(4, 0), 1);
    assert.equal(w.rl_repeat_trial(env, 1, 8, 0), 1);
    assert.equal(w.rl_reset_env(1, 0, env), 1);
    assert.equal(w.rl_reset_env(1, 101, env), 1);
    assert.equal(w.rl_reset_env(1, 8, 3), 1);
    assert.deepEqual(observeEnv(w, env), initial);
  }
});

const loadValues = (w, values) => new Int32Array(w.memory.buffer, w.rl_values_ptr(), values.length).set(values);
function calculate(w, rewards, gamma) {
  loadValues(w, rewards);
  assert.equal(w.rl_calculate_returns(rewards.length, gamma), 0);
  return {
    gamma,
    terms: rewards.map((reward, index) => ({
      index, reward, weight: w.rl_term_weight(index), contribution: w.rl_term_contribution(index)
    })),
    total: w.rl_discounted_total(),
    undiscountedTotal: w.rl_undiscounted_total()
  };
}
test('recorded trajectory discounted returns: negative, terminal and gamma boundaries', () => {
  const w = instance();
  const delivery = runEnv(1, 1, 4, 1).slice(1).map(o => o.lastReward);
  assert.deepEqual(delivery, [-1, 4]);
  assert.deepEqual(calculate(w, delivery, 0.5), {
    gamma: 0.5, terms: [
      { index: 0, reward: -1, weight: 1, contribution: -1 },
      { index: 1, reward: 4, weight: 0.5, contribution: 2 }
    ], total: 1, undiscountedTotal: 3
  });
  assert.equal(calculate(w, delivery, 1).total, 3);
  assert.equal(calculate(w, delivery, 0).total, -1);
  const batteryNow = runEnv(2, 1, 2, 0, '00').slice(1).map(o => o.lastReward);
  const batteryLater = runEnv(2, 1, 2, 0, '10').slice(1).map(o => o.lastReward);
  assert.equal(calculate(w, batteryNow, 0.5).total, 2);
  assert.equal(calculate(w, batteryLater, 0.5).total, 2.5);
  assert.equal(calculate(w, batteryLater, 0.25).total, 1.25);
  const detour = [-1, -1, -1, 4];
  assert.equal(calculate(w, detour, 1).total, 1);
  assert.equal(calculate(w, [-1, -1, -1, -1], 1).total, -4);
});
test('return calculation parity, precision and rejection of out-of-bounds data', () => {
  const w = instance();
  for (const gamma of [0, 0.25, 0.5, 0.9, 1]) {
    for (const rewards of [[-1, 4], [2, 0], [0, 5], [-1], Array(100).fill(-1)]) {
      const result = calculate(w, rewards, gamma);
      const nativeResult = JSON.parse(execFileSync(native, ['--returns', String(gamma), rewards.join(',')], { encoding: 'utf8' }));
      assert.deepEqual(result, nativeResult);
      const expected = rewards.reduce((total, reward, i) => total + gamma ** i * reward, 0);
      assert.ok(Math.abs(result.total - expected) < 1e-10);
    }
  }
  assert.equal(w.rl_calculate_returns(0, 1), 11);
  assert.equal(w.rl_calculate_returns(101, 1), 11);
  for (const gamma of [-1, 2, Infinity, NaN]) assert.equal(w.rl_calculate_returns(1, gamma), 11);
  loadValues(w, [-2]); assert.equal(w.rl_calculate_returns(1, 1), 11);
  loadValues(w, [6]); assert.equal(w.rl_calculate_returns(1, 1), 11);
});

function repeated(env, base, horizon, mode, trials) {
  const w = instance();
  const rows = [];
  for (let i = 0; i < trials; i++) {
    const seed = w.rl_repeat_seed(base, i) >>> 0;
    assert.equal(w.rl_repeat_trial(env, seed, horizon, mode), 0);
    rows.push({ seed, totalReward: w.rl_total_reward(), steps: w.rl_steps(),
      terminated: !!w.rl_terminated(), truncated: !!w.rl_truncated() });
  }
  loadValues(w, rows.map(r => r.totalReward));
  assert.equal(w.rl_summarize(rows.length), 0);
  return { rows, summary: { n: rows.length, mean: w.rl_summary_mean(), min: w.rl_summary_min(), max: w.rl_summary_max() } };
}
test('repeated samples: independently calculated mixed seeds, returns and stop flags', () => {
  const study = repeated(0, 1, 4, 1, 5);
  assert.deepEqual(study.rows.map(r => r.seed),
    [1364076727, 2527132011, 314344336, 2535364964, 2041432039]);
  assert.deepEqual(study.rows.map(r => r.totalReward), [2, 3, 4, 3, 4]);
  assert.deepEqual(study.summary, { n: 5, mean: 3.2, min: 2, max: 4 });
  assert.deepEqual(study.rows.slice(0, 4), repeated(0, 1, 4, 1, 4).rows);
  assert.deepEqual(repeated(0, 1, 4, 1, 4).summary, { n: 4, mean: 3, min: 2, max: 4 });
  assert.deepEqual(study, repeated(0, 1, 4, 1, 5));
  const randomRoute = repeated(1, 1, 4, 2, 4);
  const fixedRoute = repeated(1, 1, 4, 1, 4);
  assert.deepEqual(randomRoute.rows.map(r => r.seed), fixedRoute.rows.map(r => r.seed));
  assert.deepEqual(randomRoute.rows.map(r => r.totalReward), [-4, 2, 1, 3]);
  assert.deepEqual(randomRoute.rows.map(r => r.steps), [4, 3, 4, 2]);
  assert.deepEqual(randomRoute.rows.map(r => r.terminated), [false, true, true, true]);
  assert.deepEqual(randomRoute.rows.map(r => r.truncated), [true, false, false, false]);
  assert.deepEqual(randomRoute.summary, { n: 4, mean: 0.5, min: -4, max: 3 });
  assert.deepEqual(fixedRoute.summary, { n: 4, mean: 3, min: 3, max: 3 });
});
test('repeat trials native/WASM parity, reproducible seed boundaries and bounded count', () => {
  for (const env of [0, 1, 2]) {
    for (const base of [0, 1, 0xffffffff]) {
      for (const mode of [1, 2]) {
        const result = repeated(env, base, 8, mode, 2);
        const lines = execFileSync(native, ['--repeat', String(env), String(base), '8', String(mode), '2'], { encoding: 'utf8' })
          .trim().split('\n').map(JSON.parse);
        assert.deepEqual(result, { rows: lines.slice(0, -1), summary: lines.at(-1) });
      }
    }
  }
  const max = repeated(1, 0xffffffff, 100, 2, 100);
  assert.equal(max.rows.length, 100);
  assert.equal(new Set(max.rows.map(r => r.seed)).size, 100);
  assert.ok(max.rows.every(r => r.steps >= 1 && r.steps <= 100 && (r.terminated !== r.truncated)));
  const w = instance();
  assert.equal(w.rl_summarize(0), 11);
  assert.equal(w.rl_summarize(1), 11);
  assert.equal(w.rl_summarize(101), 11);
  loadValues(w, [501, 0]);
  assert.equal(w.rl_summarize(2), 11);
  loadValues(w, [-501, 0]);
  assert.equal(w.rl_summarize(2), 11);
});

test('worker protocol: actual WASM messages, stale generation, errors and repeat pause/resume', async () => {
  const { Worker } = await import('node:worker_threads');
  const worker = new Worker(new URL('./test-worker-host.mjs', import.meta.url));
  const history = [];
  let notify = null;
  worker.on('message', message => { history.push(message); notify?.(); });
  const waitFor = predicate => new Promise((resolve, reject) => {
    const stop = () => { clearTimeout(timer); notify = null; };
    const scan = () => {
      const match = history.find(predicate);
      if (match) { stop(); resolve(match); }
    };
    const timer = setTimeout(() => { stop(); reject(new Error('Worker message timeout')); }, 5000);
    notify = scan;
    scan();
  });
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const matching = (id, type) => message => message.runId === id && message.type === type;
  try {
    worker.postMessage({ type: 'init', runId: 1, environment: 'study-v1', seed: 1, mode: 'fixed' });
    worker.postMessage({ type: 'init', runId: 2, environment: 'delivery-v1', seed: 1, horizon: 2, mode: 'fixed' });
    const ready = await waitFor(matching(2, 'ready'));
    assert.equal(ready.engineVersion, 'delivery-v1');
    assert.deepEqual(ready.observation.state, { position: 0 });
    worker.postMessage({ type: 'step', runId: 1 }); // ignored stale step
    worker.postMessage({ type: 'step', runId: 2 });
    const first = await waitFor(matching(2, 'trace'));
    assert.equal(first.transition.reward, -1);
    worker.postMessage({ type: 'step', runId: 2 });
    const second = await waitFor(m => m.type === 'trace' && m.runId === 2 && m.transition.step === 2);
    assert.equal(second.transition.terminated, true);
    assert.equal(second.transition.truncated, false);
    assert.equal(second.transition.reward, 4);
    assert.deepEqual(first.transition.nextObservation, second.transition.observation);
    assert.equal(history.filter(m => m.runId === 1).length, 0);
    worker.postMessage({ type: 'calculateReturns', runId: 3, rewards: [-1, 4], gamma: 0.5 });
    const returns = await waitFor(matching(3, 'returns'));
    assert.equal(returns.backend, 'WebAssembly');
    assert.equal(returns.total, 1);
    assert.equal(returns.undiscountedTotal, 3);
    assert.deepEqual(returns.terms.map(t => t.contribution), [-1, 2]);
    // Sparse arrays must not silently become zero rewards.
    worker.postMessage({ type: 'calculateReturns', runId: 4, rewards: Array(2), gamma: 0.5 });
    const invalid = await waitFor(matching(4, 'error'));
    assert.match(invalid.message, /requires 1–100 recorded integer rewards/);
    worker.postMessage({ type: 'repeat', runId: 5, environment: 'study-v1', seed: 1, horizon: 4, mode: 'fixed', trials: 5 });
    worker.postMessage({ type: 'pauseRepeat', runId: 5 });
    const paused = await waitFor(matching(5, 'repeatPaused'));
    assert.equal(paused.completed, 0);
    await wait(120);
    assert.equal(history.filter(matching(5, 'repeatProgress')).length, 0);
    worker.postMessage({ type: 'resumeRepeat', runId: 5 });
    await waitFor(matching(5, 'repeatResumed'));
    const complete = await waitFor(matching(5, 'repeatComplete'));
    assert.deepEqual(complete.rows.map(r => r.totalReward), [2, 3, 4, 3, 4]);
    assert.deepEqual(complete.summary, { n: 5, mean: 3.2, min: 2, max: 4 });
    assert.equal(history.filter(matching(5, 'repeatProgress')).length, 5);
    worker.postMessage({ type: 'repeat', runId: 6, environment: 'delivery-v1', seed: 1, horizon: 4, mode: 'manual', trials: 5 });
    assert.match((await waitFor(matching(6, 'error'))).message, /Fixed or Random/);
    worker.postMessage({ type: 'init', runId: 8, environment: 'bandit-study-v1', seed: 16, horizon: 2,
      mode: 'optimistic', schedule: 'stationary', epsilon: 0.2 });
    const banditReady = await waitFor(matching(8, 'ready'));
    assert.deepEqual(banditReady.observation.means, [null, null]);
    assert.deepEqual(banditReady.observation.sampleSD, [null, null]);
    assert.deepEqual(banditReady.observation.actionMask, [true, true]);
    assert.ok(!('oracle' in banditReady.observation));
    worker.postMessage({ type: 'step', runId: 8 });
    const firstBandit = await waitFor(matching(8, 'trace'));
    assert.deepEqual(firstBandit.transition.info.selectionEstimates, [1.1, 1.1]);
    assert.equal(firstBandit.transition.info.decisionReason, 'optimistic-unseen');
    assert.deepEqual(firstBandit.transition.nextObservation.means, [1, null]);
    assert.deepEqual(firstBandit.transition.info.oracle.probabilities, [0.25, 0.75]);
    worker.postMessage({ type: 'step', runId: 8 });
    const lastBandit = await waitFor(m => m.type === 'trace' && m.runId === 8 && m.transition.step === 2);
    assert.equal(lastBandit.transition.action, 1);
    assert.deepEqual(lastBandit.transition.nextObservation.actionMask, [false, false]);
    worker.postMessage({ type: 'repeat', runId: 9, environment: 'bandit-device-v1', seed: 1, horizon: 40,
      mode: 'ucb', schedule: 'drift', epsilon: 0.2, trials: 4 });
    const banditComplete = await waitFor(matching(9, 'repeatComplete'));
    assert.deepEqual(banditComplete.rows.map(row => [row.totalReward, row.regret]), [[23, 6], [28, 5.5], [29, 3.5], [23, 4.5]]);
    assert.deepEqual(banditComplete.summary, { n: 4, mean: 25.75, min: 23, max: 29,
      regret: { mean: 4.875, min: 3.5, max: 6 } });
    worker.postMessage({ type: 'init', runId: 10, environment: 'bandit-study-v1', seed: 16, horizon: 2,
      mode: 'epsilon', epsilon: '0.2' });
    assert.match((await waitFor(matching(10, 'error'))).message, /Epsilon/);
    worker.postMessage({ type: 'init', runId: 11, environment: 'bandit-study-v1', seed: 16, horizon: 2,
      mode: 'uniform', schedule: 'drift' });
    assert.match((await waitFor(matching(11, 'error'))).message, /only for the device/);
    worker.postMessage({ type: 'repeat', runId: 12, environment: 'bandit-study-v1', seed: 16, horizon: 2,
      mode: 'manual', trials: 2 });
    assert.match((await waitFor(matching(12, 'error'))).message, /automatic policy/);
    worker.postMessage({ type: 'init', runId: 13, environment: 'context-study-v1', seed: 16, horizon: 2,
      mode: 'manual', epsilon: 0.2 });
    const contextualReady = await waitFor(matching(13, 'ready'));
    assert.equal(contextualReady.observation.context, 1);
    assert.equal(contextualReady.observation.steps, 0);
    assert.deepEqual(contextualReady.observation.contextCounts, [[0, 0], [0, 0]]);
    assert.ok(!('oracle' in contextualReady.observation));
    worker.postMessage({ type: 'step', runId: 13, action: 0 });
    const contextTrace = await waitFor(matching(13, 'trace'));
    assert.equal(contextTrace.transition.observation.context, 1);
    assert.equal(contextTrace.transition.nextObservation.context, 0);
    assert.equal(contextTrace.transition.info.oracle.context, 1);
    assert.deepEqual(contextTrace.transition.nextObservation.contextCounts, [[0, 0], [1, 0]]);
    worker.postMessage({ type: 'step', runId: 13, action: 1 });
    const contextFinal = await waitFor(m => m.type === 'trace' && m.runId === 13 && m.transition.step === 2);
    assert.equal(contextFinal.transition.nextObservation.context, null);
    assert.equal(contextFinal.transition.truncated, true);
    worker.postMessage({ type: 'evaluateContext', runId: 14, mode: 'contextual-epsilon', trainSeed: 16,
      trainHorizon: 40, epsilon: 0.2, evalSeed: 1, evalHorizon: 40, trials: 4 });
    worker.postMessage({ type: 'pauseEvaluation', runId: 14 });
    const evalPaused = await waitFor(matching(14, 'evaluationPaused'));
    assert.equal(evalPaused.completed, 0);
    const evalReady = await waitFor(matching(14, 'evaluationReady'));
    assert.deepEqual(evalReady.training.contextCounts, [[4, 19], [16, 1]]);
    assert.deepEqual(evalReady.training.contextRewardSums, [[1, 16], [15, 0]]);
    assert.deepEqual(evalReady.policyActions, [1, 0]);
    await wait(90);
    assert.equal(history.filter(matching(14, 'evaluationProgress')).length, 0);
    worker.postMessage({ type: 'resumeEvaluation', runId: 14 });
    await waitFor(matching(14, 'evaluationResumed'));
    const evalComplete = await waitFor(matching(14, 'evaluationComplete'));
    assert.deepEqual(evalComplete.training, evalReady.training);
    assert.deepEqual(evalComplete.holdoutSeeds, evalReady.holdoutSeeds);
    assert.deepEqual(evalComplete.rows.map(row => row.totalReward), [27, 31, 36, 26]);
    assert.deepEqual(evalComplete.rows.map(row => row.regret), [0, 0, 0, 0]);
    worker.postMessage({ type: 'evaluateContext', runId: 15, mode: 'contextual-epsilon', trainSeed: 1364076727,
      trainHorizon: 40, epsilon: 0.2, evalSeed: 1, evalHorizon: 40, trials: 4 });
    assert.match((await waitFor(matching(15, 'error'))).message, /overlaps the training seed/);
    worker.postMessage({ type: 'evaluateContext', runId: 16, mode: 'uniform', trainSeed: 16,
      trainHorizon: 40, epsilon: 0.2, evalSeed: 1, evalHorizon: 4, trials: 2 });
    const baselineReady = await waitFor(matching(16, 'evaluationReady'));
    assert.equal(baselineReady.training, null);
    assert.equal(baselineReady.policyActions, null);
    const baselineComplete = await waitFor(matching(16, 'evaluationComplete'));
    assert.equal(baselineComplete.training, null);
    assert.ok(baselineComplete.rows.every(r => r.steps === 4));
    worker.postMessage({ type: 'repeat', runId: 17, environment: 'context-study-v1', mode: 'pooled-epsilon',
      seed: 1, horizon: 40, trials: 4, epsilon: 0.2 });
    const contextRepeat = await waitFor(matching(17, 'repeatComplete'));
    assert.deepEqual(contextRepeat.rows.map(r => [r.totalReward, r.regret]), [[18,11.5],[25,12],[22,13],[16,10]]);
    worker.postMessage({ type: 'repeat', runId: 7, environment: 'delivery-v1', seed: 1, horizon: 4, mode: 'random', trials: 100 });
    await waitFor(matching(7, 'repeatProgress'));
    worker.postMessage({ type: 'pauseRepeat', runId: 7 });
    const midPause = await waitFor(matching(7, 'repeatPaused'));
    assert.ok(midPause.completed > 0 && midPause.completed < 100);
    await wait(100);
    assert.equal(history.filter(matching(7, 'repeatProgress')).length, midPause.completed);
    // Host-owned cancellation actually terminates the worker; no continued run.
    await worker.terminate();
    await wait(60);
    assert.equal(history.filter(matching(7, 'repeatProgress')).length, midPause.completed);
    assert.ok(!history.some(matching(7, 'repeatComplete')));
  } finally {
    await worker.terminate();
  }
});

// Chapter 3 bandit fixtures. Use standard Math.log/sqrt independently of
// the freestanding C numerical routines, and hand-calculated seeded outcomes.
const banditReasons = ['', 'manual', 'fixed', 'uniform', 'greedy', 'epsilon-explore',
  'epsilon-exploit', 'optimistic-unseen', 'optimistic-greedy', 'ucb-unseen', 'ucb-score', 'cold-start'];
const nullablePair = getter => [getter(0), getter(1)].map(v => v < 0 ? null : v);
function banditObservation(w) {
  const o = { ...observe(w), terminated: !!w.rl_terminated(), sampleSD: nullablePair(w.rl_bandit_sd),
    actionMask: [!w.rl_truncated(), !w.rl_truncated()] };
  o.means = o.means.map((mean, i) => o.counts[i] ? mean : null);
  if (o.steps) {
    o.info = {
      decisionReason: banditReasons[w.rl_bandit_reason()],
      selectionEstimates: nullablePair(w.rl_bandit_estimate),
      ucbBonuses: nullablePair(w.rl_bandit_bonus),
      selectionScores: nullablePair(w.rl_bandit_score),
      oracle: {
        probabilities: [w.rl_bandit_probability(0), w.rl_bandit_probability(1)],
        regretIncrement: w.rl_bandit_increment_half() / 2,
        cumulativeRegret: w.rl_bandit_regret_half() / 2,
        regime: w.rl_bandit_changed() ? 'changed' : 'initial'
      }
    };
  }
  return o;
}
function banditRun(env, seed, horizon, mode, drift = 0, epsilon = 0.2, actions = '') {
  const w = instance();
  assert.equal(w.rl_reset_bandit(seed, horizon, env, drift, epsilon), 0);
  const trace = [banditObservation(w)];
  while (!w.rl_truncated()) {
    if (mode === 0 && w.rl_steps() >= actions.length) break;
    assert.equal(w.rl_step(mode, mode === 0 ? Number(actions[w.rl_steps()]) : 0), 0);
    trace.push(banditObservation(w));
  }
  if (w.rl_truncated()) {
    assert.equal(w.rl_step(mode, 0), 3);
    assert.deepEqual(banditObservation(w), trace.at(-1));
  }
  return trace;
}
function nativeBandit(env, seed, horizon, mode, drift = 0, epsilon = 0.2, actions = '') {
  return execFileSync(native, ['--bandit', env, seed, horizon, mode, drift, epsilon, actions].map(String),
    { encoding: 'utf8' }).trim().split('\n').map(JSON.parse);
}

test('bandit sample averages, sample spread and chosen-action-only feedback', () => {
  // Mixed RNG seed16 reward draws: 25bbd2bc, 7615bb8c, a20a42c1, 4fd7fbe7, 3846bcdb.
  // Study thresholds 0x40000000 and 0xc0000000.
  const trace = banditRun(3, 16, 5, 0, 0, 0.2, '00110');
  assert.deepEqual(trace[0].counts, [0, 0]);
  assert.deepEqual(trace[0].means, [null, null]);
  assert.deepEqual(trace[0].actionMask, [true, true]);
  assert.deepEqual(trace[0].sampleSD, [null, null]);
  assert.equal(trace[0].info, undefined); // Initial agent observation has no oracle values.
  assert.deepEqual(trace.slice(1).map(o => o.lastReward), [1, 0, 1, 1, 1]);
  assert.deepEqual(trace.map(o => o.counts), [[0, 0], [1, 0], [2, 0], [2, 1], [2, 2], [3, 2]]);
  assert.deepEqual(trace.at(-2).means, [0.5, 1]);
  assert.deepEqual(trace.at(-1).means, [2 / 3, 1]);
  assert.equal(trace.at(-1).means[0], trace.at(-2).means[0] +
    (trace.at(-1).lastReward - trace.at(-2).means[0]) / trace.at(-1).counts[0]);
  assert.deepEqual(trace[1].sampleSD, [null, null]);
  assert.ok(Math.abs(trace[2].sampleSD[0] - Math.sqrt(0.5)) < 1e-12);
  assert.ok(Math.abs(trace.at(-1).sampleSD[0] - Math.sqrt(1 / 3)) < 1e-12);
  assert.equal(trace.at(-1).sampleSD[1], 0);
  assert.equal(trace.at(-1).totalReward, 4);
  assert.deepEqual(trace.slice(1).map(o => o.info.oracle.regretIncrement), [0.5, 0.5, 0, 0, 0.5]);
  assert.equal(trace.at(-1).info.oracle.cumulativeRegret, 1.5);
  for (const o of trace.slice(1)) {
    assert.equal(o.info.decisionReason, 'manual');
    assert.deepEqual(o.info.selectionEstimates, [null, null]);
    assert.deepEqual(o.info.selectionScores, [null, null]);
    assert.deepEqual(o.info.ucbBonuses, [null, null]);
    assert.deepEqual(o.info.oracle.probabilities, [0.25, 0.75]);
  }
  assert.equal(trace.at(-1).terminated, false);
  assert.equal(trace.at(-1).truncated, true);
});

test('bandit epsilon boundaries, draw-schedule parity, tie and exploration reason', () => {
  const uniform = banditRun(3, 16, 8, 5);
  const greedy = banditRun(3, 16, 8, 6);
  const epsilon0 = banditRun(3, 16, 8, 7, 0, 0);
  const epsilon1 = banditRun(3, 16, 8, 7, 0, 1);
  const mixed = banditRun(3, 16, 8, 7, 0, 0.2);
  const actions = tr => tr.slice(1).map(o => o.action);
  const rewards = tr => tr.slice(1).map(o => o.lastReward);
  const reasons = tr => tr.slice(1).map(o => o.info.decisionReason);
  assert.deepEqual(actions(uniform), [0, 1, 1, 0, 1, 1, 0, 1]);
  assert.deepEqual(actions(greedy), Array(8).fill(0)); // Constructed zero-init + tie0.
  assert.deepEqual(actions(epsilon0), actions(greedy));
  assert.deepEqual(rewards(epsilon0), rewards(greedy));
  assert.deepEqual(reasons(epsilon0), Array(8).fill('epsilon-exploit'));
  assert.deepEqual(actions(epsilon1), actions(uniform));
  assert.deepEqual(rewards(epsilon1), rewards(uniform));
  assert.deepEqual(reasons(epsilon1), Array(8).fill('epsilon-explore'));
  assert.deepEqual(actions(mixed), [0, 0, 0, 0, 1, 1, 1, 1]);
  assert.deepEqual(reasons(mixed), ['epsilon-explore', 'epsilon-exploit', 'epsilon-exploit',
    'epsilon-explore', 'epsilon-explore', 'epsilon-exploit', 'epsilon-exploit', 'epsilon-exploit']);
  assert.equal(mixed[1].action, greedy[1].action); // Exploration can choose the greedy action.
  assert.deepEqual(mixed[1].info.selectionEstimates, [0, 0]); // Pre-action, no oracle.
  // Under the paired model, reproducing any policy's actions manually replays
  // the same environment outcomes; extra policy draws never shift reward draws.
  assert.deepEqual(rewards(banditRun(3, 16, 8, 0, 0, 0.2, actions(mixed).join(''))), rewards(mixed));
});

test('optimistic initialization and UCB: cold starts, tie, pre-action evidence, exploration bonus', () => {
  const optimistic = banditRun(3, 16, 8, 8);
  assert.deepEqual(optimistic[1].info.selectionEstimates, [1.1, 1.1]);
  assert.equal(optimistic[1].action, 0);
  assert.equal(optimistic[1].info.decisionReason, 'optimistic-unseen');
  assert.deepEqual(optimistic[1].means, [1, null]); // Unknown arm has no observed mean.
  assert.deepEqual(optimistic[1].counts, [1, 0]);
  assert.deepEqual(optimistic[2].info.selectionEstimates, [1, 1.1]);
  assert.equal(optimistic[2].action, 1);
  assert.deepEqual(optimistic[3].info.selectionEstimates, [1, 1]);
  assert.equal(optimistic[3].info.decisionReason, 'optimistic-greedy');
  assert.deepEqual(optimistic.slice(1).map(o => o.action), [0, 1, 0, 1, 1, 1, 1, 1]);

  const ucb = banditRun(3, 16, 8, 9);
  assert.deepEqual(ucb.slice(1).map(o => o.action), [0, 1, 0, 1, 1, 1, 0, 1]);
  assert.deepEqual(ucb.slice(1).map(o => o.lastReward), [1, 1, 0, 1, 1, 0, 0, 1]);
  assert.deepEqual(ucb[1].info.selectionEstimates, [null, null]);
  assert.deepEqual(ucb[2].info.selectionEstimates, [1, null]);
  assert.deepEqual(ucb[2].info.ucbBonuses, [null, null]);
  assert.equal(ucb[2].info.decisionReason, 'ucb-unseen');
  assert.equal(ucb[3].info.selectionScores[0], ucb[3].info.selectionScores[1]);
  assert.equal(ucb[3].action, 0);
  const before = ucb[6], selected = ucb[7];
  assert.deepEqual(before.counts, [2, 4]);
  assert.deepEqual(before.means, [0.5, 0.75]);
  assert.equal(selected.action, 0); // Lower observed mean chosen because bonus is larger.
  for (let i = 0; i < 2; i++) {
    const bonus = Math.sqrt(2 * Math.log(6) / before.counts[i]);
    assert.ok(Math.abs(selected.info.ucbBonuses[i] - bonus) < 1e-12);
    assert.ok(Math.abs(selected.info.selectionScores[i] - (before.means[i] + bonus)) < 1e-12);
  }
});
test('bounded UCB score numerical oracle and close-score fixture', () => {
  const w = instance();
  // Independently computed close competing scores at t=99 (gap ~8.2e-7).
  const x = w.rl_bandit_ucb_score(35, 9, 99), y = w.rl_bandit_ucb_score(64, 25, 99);
  assert.ok(Math.abs(x - 0.7695667804237164) < 1e-12);
  assert.ok(Math.abs(y - 0.7695676016123101) < 1e-12);
  assert.ok(y > x);
  assert.equal(x, Number(execFileSync(native, ['--ucb', '35', '9', '99'], { encoding: 'utf8' })));
  assert.equal(y, Number(execFileSync(native, ['--ucb', '64', '25', '99'], { encoding: 'utf8' })));
  // Sweep the bounded input range against standard library math without relying
  // on the engine's approximation routine. Include extreme means and counts.
  for (let completed = 2; completed <= 100; completed++) {
    for (let count = 1; count <= completed; count++) {
      for (const successes of [0, Math.floor(count / 2), count]) {
        const expected = successes / count + Math.sqrt(2 * Math.log(completed) / count);
        assert.ok(Math.abs(w.rl_bandit_ucb_score(count, successes, completed) - expected) < 1e-12);
      }
    }
  }
  for (const args of [[0, 0, 2], [1, 2, 2], [3, 1, 2], [1, 1, 1], [1, 1, 101]]) {
    assert.equal(w.rl_bandit_ucb_score(...args), -1);
  }
});
test('device drift boundary and expected regret from model rates, not unobserved sampled rewards', () => {
  const stationary = banditRun(4, 16, 40, 1, 0);
  const drift = banditRun(4, 16, 40, 1, 1);
  assert.deepEqual(drift.slice(0, 21), stationary.slice(0, 21));
  assert.deepEqual(drift[20].info.oracle.probabilities, [0.75, 0.25]);
  assert.equal(drift[20].info.oracle.regime, 'initial');
  assert.deepEqual(drift[21].info.oracle.probabilities, [0.25, 0.75]);
  assert.equal(drift[21].info.oracle.regime, 'changed');
  assert.equal(drift[21].info.oracle.regretIncrement, 0.5);
  assert.equal(stationary.at(-1).info.oracle.cumulativeRegret, 0);
  assert.equal(drift.at(-1).info.oracle.cumulativeRegret, 10);
  assert.deepEqual(drift.at(-1).counts, [40, 0]);
});

test('native/WASM bandit parity across modes, seeds, horizons, schedules and epsilon values', () => {
  for (const [env, drift] of [[3, 0], [4, 0], [4, 1]]) {
    for (const seed of [0, 16, 42, 0xffffffff]) {
      for (const [mode, epsilon] of [[0, 0.2], [1, 0.2], [5, 0.2], [6, 0.2], [7, 0], [7, 0.2], [7, 1], [8, 0.2], [9, 0.2]]) {
        const actions = '01'.repeat(20);
        assert.deepEqual(banditRun(env, seed, 40, mode, drift, epsilon, actions),
          nativeBandit(env, seed, 40, mode, drift, epsilon, actions));
      }
    }
  }
  assert.deepEqual(banditRun(3, 0xffffffff, 100, 9), nativeBandit(3, 0xffffffff, 100, 9));
  assert.deepEqual(banditRun(4, 0, 1, 8, 1), nativeBandit(4, 0, 1, 8, 1));
});

function repeatedBandit(env, base, horizon, mode, drift, epsilon, trials) {
  const w = instance();
  const rows = [];
  for (let i = 0; i < trials; i++) {
    const seed = w.rl_repeat_seed(base, i) >>> 0;
    assert.equal(w.rl_repeat_bandit(env, seed, horizon, mode, drift, epsilon), 0);
    const counts = [w.rl_count(0), w.rl_count(1)], first20Counts = [w.rl_bandit_first20_count(0), w.rl_bandit_first20_count(1)];
    const totalReward = w.rl_total_reward(), first20Reward = w.rl_bandit_first20_reward();
    rows.push({
      seed, totalReward, steps: w.rl_steps(), terminated: !!w.rl_terminated(), truncated: !!w.rl_truncated(),
      regret: w.rl_bandit_regret_half() / 2, counts, first20Counts,
      laterCounts: counts.map((n, j) => n - first20Counts[j]), first20Reward, laterReward: totalReward - first20Reward
    });
  }
  loadValues(w, rows.map(r => r.totalReward)); assert.equal(w.rl_summarize(rows.length), 0);
  const summary = { n: rows.length, mean: w.rl_summary_mean(), min: w.rl_summary_min(), max: w.rl_summary_max() };
  loadValues(w, rows.map(r => r.regret * 2)); assert.equal(w.rl_summarize(rows.length), 0);
  summary.regret = { mean: w.rl_summary_mean() / 2, min: w.rl_summary_min() / 2, max: w.rl_summary_max() / 2 };
  return { rows, summary };
}
test('matched bandit comparisons use identical seeds/budgets and raw reward/regret metrics', () => {
  const fixtures = [
    [5, [[16, 12], [24, 8], [22, 12], [15, 10]]],
    [6, [[10, 20], [16, 20], [13, 20], [5, 20]]],
    [7, [[25, 3.5], [29, 3], [31, 4], [20, 5]]],
    [8, [[27, 0.5], [16, 19.5], [35, 1], [25, 0.5]]],
    [9, [[22, 6], [27, 5], [32, 3], [22, 4]]]
  ];
  for (const [mode, outcomes] of fixtures) {
    const result = repeatedBandit(3, 1, 40, mode, 0, 0.2, 4);
    assert.deepEqual(result.rows.map(r => r.seed), [1364076727, 2527132011, 314344336, 2535364964]);
    assert.deepEqual(result.rows.map(r => [r.totalReward, r.regret]), outcomes);
    assert.ok(result.rows.every(r => r.steps === 40 && r.truncated && !r.terminated));
    assert.ok(result.rows.every(r => r.counts[0] + r.counts[1] === 40 && r.first20Counts[0] + r.first20Counts[1] === 20 &&
      r.laterCounts[0] + r.laterCounts[1] === 20 && r.first20Reward + r.laterReward === r.totalReward));
    assert.equal(result.summary.mean, outcomes.reduce((a, r) => a + r[0], 0) / 4);
    assert.equal(result.summary.regret.mean, outcomes.reduce((a, r) => a + r[1], 0) / 4);
  }
  const drift = repeatedBandit(4, 1, 40, 9, 1, 0.2, 4);
  assert.deepEqual(drift.rows.map(r => [r.totalReward, r.regret]), [[23, 6], [28, 5.5], [29, 3.5], [23, 4.5]]);
  assert.deepEqual(drift.summary, { n: 4, mean: 25.75, min: 23, max: 29, regret: { mean: 4.875, min: 3.5, max: 6 } });
  const short = repeatedBandit(4, 1, 8, 1, 1, 0.2, 2);
  assert.ok(short.rows.every(r => r.laterCounts.every(n => !n) && !r.laterReward));
});
test('repeated bandit native/WASM parity and maximum-work bound', () => {
  for (const [env, drift] of [[3, 0], [4, 0], [4, 1]]) {
    for (const mode of [1, 5, 6, 7, 8, 9]) {
      const result = repeatedBandit(env, 0xffffffff, 40, mode, drift, 0.2, 3);
      const lines = execFileSync(native, ['--repeat-bandit', env, 0xffffffff, 40, mode, drift, 0.2, 3].map(String),
        { encoding: 'utf8' }).trim().split('\n').map(JSON.parse);
      assert.deepEqual(result, { rows: lines.slice(0, -1), summary: lines.at(-1) });
    }
  }
  const max = repeatedBandit(4, 0, 100, 9, 1, 0.2, 100);
  assert.equal(max.summary.n, 100);
  assert.equal(new Set(max.rows.map(r => r.seed)).size, 100);
  assert.ok(max.rows.every(r => r.steps === 100 && r.totalReward >= 0 && r.totalReward <= 100 &&
    r.regret >= 0 && r.regret <= 50 && r.first20Reward + r.laterReward === r.totalReward));
});
test('invalid bandit modes, schedule, epsilon and action reject atomically', () => {
  const w = instance();
  assert.equal(w.rl_reset_bandit(16, 5, 3, 0, 0.2), 0);
  const initial = banditObservation(w);
  for (const args of [[16, 0, 3, 0, 0.2], [16, 101, 3, 0, 0.2], [16, 5, 5, 0, 0.2],
    [16, 5, 3, 1, 0.2], [16, 5, 4, 2, 0.2], [16, 5, 4, 0, -0.1],
    [16, 5, 4, 0, 1.1], [16, 5, 4, 0, NaN], [16, 5, 4, 0, Infinity]]) {
    assert.equal(w.rl_reset_bandit(...args), 1);
  }
  assert.equal(w.rl_reset_env(16, 5, 3), 1);
  for (const mode of [2, 3, 4, 10]) assert.equal(w.rl_step(mode, 0), 1);
  assert.equal(w.rl_step(0, 2), 2);
  assert.equal(w.rl_repeat_bandit(3, 16, 5, 0, 0, 0.2), 1);
  assert.deepEqual(banditObservation(w), initial);
  assert.equal(w.rl_step(7, 0), 0); // Failed inputs did not consume either RNG.
  assert.deepEqual(banditObservation(w), banditRun(3, 16, 5, 7)[1]);
  assert.equal(w.rl_reset(1, 8), 0); // Legacy reset after a bandit run is exact.
  assert.equal(w.rl_step(1, 0), 0);
  assert.deepEqual(observe(w), wasmRun(1, 8, 1)[1]);
});

// Chapter 4 context fixtures independently derived from the specified third
// random stream and crossing conditional rates. No unchosen outcome is stored.
const matrixOf = getter => [[getter(0, 0), getter(0, 1)], [getter(1, 0), getter(1, 1)]];
const nullableMatrixOf = getter => matrixOf(getter).map(row => row.map(x => x < 0 ? null : x));
function contextObserve(w, previousContext = null) {
  const o = banditObservation(w);
  const current = w.rl_context_current();
  o.context = current < 0 ? null : current;
  o.contextCounts = matrixOf(w.rl_context_count);
  o.contextMeans = nullableMatrixOf(w.rl_context_mean);
  o.contextSD = nullableMatrixOf(w.rl_context_sd);
  if (o.info) {
    delete o.info.oracle.regime;
    o.info.oracle.context = previousContext;
    o.info.selectionScope = ['none', 'pooled', 'context'][w.rl_context_scope()];
  }
  return o;
}
function contextRun(seed, horizon, mode, epsilon = 0.2, actions = '') {
  const w = instance();
  assert.equal(w.rl_reset_context(seed, horizon, epsilon), 0);
  const trace = [contextObserve(w)];
  while (!w.rl_truncated()) {
    if (mode === 0 && w.rl_steps() >= actions.length) break;
    const c = w.rl_context_current();
    assert.equal(w.rl_step(mode, mode === 0 ? Number(actions[w.rl_steps()]) : 0), 0);
    trace.push(contextObserve(w, c));
  }
  if (w.rl_truncated()) {
    assert.equal(w.rl_step(mode, 0), 3);
    assert.deepEqual(contextObserve(w, trace.at(-2).context), trace.at(-1));
  }
  return trace;
}
function nativeContext(seed, horizon, mode, epsilon = 0.2, actions = '') {
  return execFileSync(native, ['--context', seed, horizon, mode, epsilon, actions].map(String),
    { encoding: 'utf8' }).trim().split('\n').map(JSON.parse);
}
const matrixTotal = matrix => matrix.flat().reduce((sum, value) => sum + value, 0);

test('context is prepared before action; only actual selected cell updates, pooled counts are exact', () => {
  const trace = contextRun(16, 8, 0, 0.2, '01011001');
  assert.equal(trace[0].context, 1);
  assert.equal(trace[0].steps, 0);
  assert.deepEqual(trace[0].contextCounts, [[0, 0], [0, 0]]);
  assert.deepEqual(trace[0].contextMeans, [[null, null], [null, null]]);
  assert.deepEqual(trace[0].contextSD, [[null, null], [null, null]]);
  assert.equal(trace[0].info, undefined);
  assert.deepEqual(trace.map(o => o.context), [1, 0, 1, 1, 0, 0, 1, 1, null]);
  assert.deepEqual(trace.slice(1).map(o => o.lastReward), [1, 1, 1, 0, 1, 0, 1, 0]);
  assert.deepEqual(trace.at(-1).contextCounts, [[1, 2], [3, 2]]);
  assert.deepEqual(trace.at(-1).contextMeans, [[0, 1], [1, 0]]);
  assert.deepEqual(trace.at(-1).contextSD, [[null, 0], [0, 0]]);
  assert.deepEqual(trace.at(-1).means, [0.75, 0.5]);
  assert.equal(trace.at(-1).totalReward, 5);
  assert.equal(trace.at(-1).info.oracle.cumulativeRegret, 1.5);
  assert.deepEqual(trace.at(-1).actionMask, [false, false]);

  let regret = 0;
  for (let i = 1; i < trace.length; i++) {
    const before = trace[i - 1], after = trace[i];
    const context = before.context, action = after.action;
    const rates = context === 0 ? [0.25, 0.75] : [0.75, 0.25];
    assert.deepEqual(after.info.oracle.probabilities, rates);
    assert.equal(after.info.oracle.context, context);
    regret += 0.75 - rates[action];
    assert.equal(after.info.oracle.cumulativeRegret, regret);
    assert.equal(after.info.selectionScope, 'none');
    for (let c = 0; c < 2; c++) for (let a = 0; a < 2; a++) {
      const selected = c === context && a === action;
      assert.equal(after.contextCounts[c][a], before.contextCounts[c][a] + Number(selected));
      if (!selected) assert.equal(after.contextMeans[c][a], before.contextMeans[c][a]);
      else {
        const n = after.contextCounts[c][a];
        const oldMean = before.contextMeans[c][a] ?? 0;
        assert.ok(Math.abs(after.contextMeans[c][a] - (oldMean + (after.lastReward - oldMean) / n)) < 1e-12);
      }
    }
    assert.equal(matrixTotal(after.contextCounts), i);
    for (let a = 0; a < 2; a++) {
      assert.equal(after.counts[a], after.contextCounts[0][a] + after.contextCounts[1][a]);
      const sums = after.contextMeans.map((row, c) => (row[a] ?? 0) * after.contextCounts[c][a]);
      if (after.counts[a]) assert.ok(Math.abs(after.means[a] - (sums[0] + sums[1]) / after.counts[a]) < 1e-12);
    }
  }
});
test('context and reward draws match across policies, with independent policy scope decisions', () => {
  const pooled = contextRun(16, 8, 10);
  const contextual = contextRun(16, 8, 11);
  assert.deepEqual(pooled.slice(1).map(o => o.action), [0, 1, 0, 0, 1, 0, 1, 0]);
  assert.deepEqual(pooled.slice(1).map(o => o.lastReward), [1, 1, 1, 1, 1, 0, 0, 1]);
  assert.equal(pooled.at(-1).totalReward, 6);
  assert.deepEqual(contextual.slice(1).map(o => o.action), [0, 0, 1, 0, 1, 1, 0, 0]);
  assert.deepEqual(contextual.slice(1).map(o => o.lastReward), [1, 0, 0, 1, 1, 0, 1, 1]);
  assert.equal(contextual.at(-1).totalReward, 5);
  for (const mode of [1, 5, 10, 11]) {
    const trace = contextRun(16, 40, mode);
    assert.deepEqual(trace.map(o => o.context), contextRun(16, 40, 1).map(o => o.context));
    const manual = contextRun(16, 40, 0, 0.2, trace.slice(1).map(o => o.action).join(''));
    assert.deepEqual(manual.slice(1).map(o => o.lastReward), trace.slice(1).map(o => o.lastReward));
  }
  // Actual scopes inspect different observations, even if both raw matrices
  // are retained for descriptive comparisons.
  assert.equal(pooled[2].info.selectionScope, 'pooled');
  assert.deepEqual(pooled[2].info.selectionEstimates, [1, null]);
  assert.equal(contextual[2].info.selectionScope, 'context');
  assert.deepEqual(contextual[2].info.selectionEstimates, [null, null]);
  assert.equal(contextual[2].action, 0);
});
test('same cold-start rule within each estimate scope; epsilon endpoints after both arms observed', () => {
  const uniform = contextRun(16, 30, 5);
  for (const mode of [10, 11]) for (const epsilon of [0, 1]) {
    const trace = contextRun(16, 30, mode, epsilon);
    for (let i = 1; i < trace.length; i++) {
      const before = trace[i - 1], after = trace[i], scope = mode === 10 ? 'pooled' : 'context';
      const counts = mode === 10 ? before.counts : before.contextCounts[before.context];
      const means = mode === 10 ? before.means : before.contextMeans[before.context];
      assert.equal(after.info.selectionScope, scope);
      assert.deepEqual(after.info.selectionEstimates, means); // actual observed means, null if unseen
      if (counts.includes(0)) {
        assert.equal(after.action, counts.indexOf(0));
        assert.equal(after.info.decisionReason, 'cold-start');
        assert.deepEqual(after.info.selectionScores, [null, null]);
      } else if (epsilon === 0) {
        assert.equal(after.info.decisionReason, 'epsilon-exploit');
        assert.equal(after.action, means[1] > means[0] ? 1 : 0);
      } else {
        assert.equal(after.info.decisionReason, 'epsilon-explore');
        assert.equal(after.action, uniform[i].action);
      }
    }
  }
});
test('context native/WASM trace parity and input errors leave prepared context/RNG unchanged', () => {
  for (const seed of [0, 16, 42, 0xffffffff]) for (const horizon of [1, 8, 40, 100]) {
    for (const [mode, epsilon] of [[0, 0.2], [1, 0.2], [5, 0.2], [10, 0], [10, 0.2], [10, 1], [11, 0], [11, 0.2], [11, 1]]) {
      const actions = '01'.repeat(50).slice(0, horizon);
      assert.deepEqual(contextRun(seed, horizon, mode, epsilon, actions), nativeContext(seed, horizon, mode, epsilon, actions));
    }
  }
  const w = instance();
  assert.equal(w.rl_reset_context(16, 8, 0.2), 0);
  const before = contextObserve(w);
  for (let i = 0; i < 50; i++) assert.deepEqual(contextObserve(w), before);
  assert.equal(w.rl_step(0, 2), 2);
  for (const mode of [2, 3, 4, 6, 7, 8, 9, 12]) assert.equal(w.rl_step(mode, 0), 1);
  assert.equal(w.rl_reset_context(16, 0, 0.2), 1);
  assert.equal(w.rl_reset_context(16, 101, 0.2), 1);
  assert.equal(w.rl_reset_context(16, 8, NaN), 1);
  assert.equal(w.rl_reset_context(16, 8, 1.1), 1);
  assert.deepEqual(contextObserve(w), before);
  assert.equal(w.rl_step(11, 0), 0);
  assert.deepEqual(contextObserve(w, before.context), contextRun(16, 8, 11)[1]);
});
function contextTrialRow(w, seed) {
  return { seed, totalReward: w.rl_total_reward(), steps: w.rl_steps(),
    terminated: !!w.rl_terminated(), truncated: !!w.rl_truncated(), regret: w.rl_bandit_regret_half() / 2,
    counts: [w.rl_count(0), w.rl_count(1)], contextCounts: matrixOf(w.rl_context_count),
    contextRewardSums: matrixOf(w.rl_context_sum) };
}
function contextSummary(w, rows) {
  loadValues(w, rows.map(r => r.totalReward)); assert.equal(w.rl_summarize(rows.length), 0);
  const summary = { n: rows.length, mean: w.rl_summary_mean(), min: w.rl_summary_min(), max: w.rl_summary_max() };
  loadValues(w, rows.map(r => r.regret * 2)); assert.equal(w.rl_summarize(rows.length), 0);
  summary.regret = { mean: w.rl_summary_mean() / 2, min: w.rl_summary_min() / 2, max: w.rl_summary_max() / 2 };
  return summary;
}
function repeatContext(base, horizon, mode, epsilon, trials) {
  const w = instance(), rows = [];
  for (let i = 0; i < trials; i++) {
    const seed = w.rl_repeat_seed(base, i) >>> 0;
    assert.equal(w.rl_repeat_context(seed, horizon, mode, epsilon), 0);
    rows.push(contextTrialRow(w, seed));
  }
  return { rows, summary: contextSummary(w, rows) };
}
test('context online repeat matched budget/rates, independent outcomes and native/WASM summaries', () => {
  const fixtures = [
    [1, [[18, 9], [26, 11.5], [25, 10.5], [17, 10]]],
    [5, [[18, 11], [22, 10.5], [22, 12.5], [15, 10]]],
    [10, [[18, 11.5], [25, 12], [22, 13], [16, 10]]],
    [11, [[24, 3], [29, 4.5], [31, 4.5], [22, 4.5]]]
  ];
  for (const [mode, outcomes] of fixtures) {
    const result = repeatContext(1, 40, mode, 0.2, 4);
    assert.deepEqual(result.rows.map(r => r.seed), [1364076727, 2527132011, 314344336, 2535364964]);
    assert.deepEqual(result.rows.map(r => [r.totalReward, r.regret]), outcomes);
    assert.deepEqual(result.rows.map(r => r.contextCounts.map(row => row[0] + row[1])), [[18, 22], [23, 17], [21, 19], [20, 20]]);
    assert.ok(result.rows.every(r => r.steps === 40 && matrixTotal(r.contextCounts) === 40 &&
      matrixTotal(r.contextRewardSums) === r.totalReward && r.truncated && !r.terminated));
    const lines = execFileSync(native, ['--repeat-context', '1', '40', String(mode), '0.2', '4'],
      { encoding: 'utf8' }).trim().split('\n').map(JSON.parse);
    assert.deepEqual(result, { rows: lines.slice(0, -1), summary: lines.at(-1) });
  }
  const max = repeatContext(0xffffffff, 100, 11, 0.2, 100);
  assert.equal(max.rows.length, 100);
  assert.ok(max.rows.every(r => r.steps === 100 && r.regret >= 0 && r.regret <= 50));
});

function evaluateContext(trainSeed, trainHorizon, mode, epsilon, evalBase, evalHorizon, trials) {
  const w = instance();
  assert.equal(w.rl_context_fit(trainSeed, trainHorizon, mode, epsilon), 0);
  const policyActions = mode === 5 ? null : [w.rl_context_fit_action(0), w.rl_context_fit_action(1)];
  const training = mode === 1 || mode === 5 ? null : { seed: trainSeed, steps: w.rl_steps(),
    totalReward: w.rl_total_reward(), regret: w.rl_bandit_regret_half() / 2,
    contextCounts: matrixOf(w.rl_context_fit_count), contextRewardSums: matrixOf(w.rl_context_fit_sum), policyActions };
  const holdoutSeeds = Array.from({ length: trials }, (_, i) => w.rl_repeat_seed(evalBase, i) >>> 0);
  const rows = [];
  for (const seed of holdoutSeeds) {
    assert.equal(w.rl_context_eval_trial(seed, evalHorizon), 0);
    rows.push(contextTrialRow(w, seed));
    // Neither active evaluation observations nor statistics may change the fitted data.
    assert.deepEqual([w.rl_context_fit_action(0), w.rl_context_fit_action(1)], policyActions ?? [-1, -1]);
    assert.deepEqual(matrixOf(w.rl_context_fit_count), training?.contextCounts ?? [[0, 0], [0, 0]]);
    assert.deepEqual(matrixOf(w.rl_context_fit_sum), training?.contextRewardSums ?? [[0, 0], [0, 0]]);
  }
  return { training, policyActions, holdoutSeeds, rows, summary: contextSummary(w, rows) };
}
test('frozen context evaluation uses immutable fitted policy on held-out seeds, not online updates', () => {
  const contextual = evaluateContext(16, 40, 11, 0.2, 1, 40, 4);
  const pooled = evaluateContext(16, 40, 10, 0.2, 1, 40, 4);
  assert.deepEqual(contextual.training.contextCounts, [[4, 19], [16, 1]]);
  assert.deepEqual(contextual.training.contextRewardSums, [[1, 16], [15, 0]]);
  assert.deepEqual(contextual.policyActions, [1, 0]);
  assert.deepEqual(contextual.rows.map(r => r.totalReward), [27, 31, 36, 26]);
  assert.deepEqual(contextual.rows.map(r => r.regret), [0, 0, 0, 0]);
  assert.ok(contextual.rows.every(r => r.contextCounts[0][0] === 0 && r.contextCounts[1][1] === 0));
  assert.deepEqual(pooled.training.contextCounts, [[14, 9], [12, 5]]);
  assert.deepEqual(pooled.training.contextRewardSums, [[2, 8], [11, 0]]);
  assert.deepEqual(pooled.policyActions, [1, 1]);
  assert.deepEqual(pooled.rows.map(r => r.totalReward), [19, 21, 24, 14]);
  assert.deepEqual(pooled.rows.map(r => r.regret), [11, 8.5, 9.5, 10]);
  assert.ok(pooled.rows.every(r => r.counts[0] === 0));
  for (const mode of [1, 5, 10, 11]) {
    const result = evaluateContext(16, 40, mode, 0.2, 1, 40, 4);
    assert.deepEqual(result.holdoutSeeds, contextual.holdoutSeeds);
    assert.ok(result.rows.every(r => r.steps === 40));
    if (mode === 1 || mode === 5) assert.equal(result.training, null);
    assert.deepEqual(result.rows.map(r => r.contextCounts.map(row => row[0] + row[1])), [[18, 22], [23, 17], [21, 19], [20, 20]]);
    const lines = execFileSync(native, ['--evaluate-context', '16', '40', String(mode), '0.2', '1', '40', '4'],
      { encoding: 'utf8' }).trim().split('\n').map(JSON.parse);
    assert.deepEqual(result, { ...lines[0], rows: lines.slice(1, -1), summary: lines.at(-1) });
  }
});
test('frozen evaluation baseline has no training; unseen fallback, overlap and reset boundaries', () => {
  const w = instance();
  assert.equal(w.rl_context_eval_trial(1, 10), 1); // not fitted
  assert.equal(w.rl_context_fit(16, 1, 11, 1), 0); // only Practised/Recall visited, New unknown
  assert.deepEqual(matrixOf(w.rl_context_fit_count), [[0, 0], [1, 0]]);
  assert.deepEqual([w.rl_context_fit_action(0), w.rl_context_fit_action(1)], [0, 0]);
  assert.equal(w.rl_context_eval_trial(16, 10), 1); // seed overlap
  assert.equal(w.rl_context_eval_trial(1, 101), 1);
  assert.equal(w.rl_context_eval_trial(1, 10), 0);
  assert.deepEqual([w.rl_count(0), w.rl_count(1)], [10, 0]); // no forced exploration after fitting
  assert.equal(w.rl_reset_context(16, 8, 0.2), 0);
  assert.equal(w.rl_context_eval_trial(1, 10), 1); // normal reset invalidates fit
  assert.equal(w.rl_context_fit(16, 40, 1, 0.2), 0);
  assert.equal(w.rl_steps(), 0);
  assert.deepEqual(matrixOf(w.rl_context_fit_count), [[0, 0], [0, 0]]);
  assert.deepEqual([w.rl_context_fit_action(0), w.rl_context_fit_action(1)], [0, 0]);
  assert.equal(w.rl_context_fit(16, 40, 5, 0.2), 0);
  assert.equal(w.rl_steps(), 0);
  assert.deepEqual([w.rl_context_fit_action(0), w.rl_context_fit_action(1)], [-1, -1]);
  assert.equal(w.rl_context_eval_trial(1, 8), 0);
  assert.deepEqual([w.rl_count(0), w.rl_count(1)], contextRun(1, 8, 5).at(-1).counts);
  // The generated holdout list, not just the base seed, must be checked.
  assert.throws(() => execFileSync(native, ['--evaluate-context', '1364076727', '40', '11', '0.2', '1', '40', '4']));
  assert.throws(() => execFileSync(native, ['--evaluate-context', '1', '40', '11', '0.2', '1', '40', '4']));
});
