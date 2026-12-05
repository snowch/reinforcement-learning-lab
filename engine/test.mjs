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
  'study.c', 'bandit.c', 'mdp.c', 'control.c', 'native.c', '-o', native], { cwd });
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
    worker.postMessage({type:'initPlan',runId:18,algorithm:'value-iteration',gamma:.5,harvestProbability:.5});
    const planReady=await waitFor(matching(18,'planReady'));
    assert.deepEqual(planReady.values,[0,0,0]);assert.equal(planReady.model[0].actions.length,0);
    assert.deepEqual(planReady.model[1].actions[0].outcomes,[{nextState:0,probability:.5,reward:0},{nextState:2,probability:.5,reward:0}]);
    for(let sweep=1;sweep<=3;sweep++){
      worker.postMessage({type:'planStep',runId:18});
      const result=await waitFor(m=>m.runId===18&&m.type==='planTrace'&&m.sweep===sweep);
      assert.deepEqual(result.afterValues,sweep===1?[0,2,2]:[0,2,3]);
      assert.equal(result.converged,sweep===3);
      for(const backup of result.backups)near(backup.candidate,backup.terms.reduce((n,t)=>n+t.weighted,0));
    }
    worker.postMessage({type:'initLearning',runId:19,algorithm:'mc-every',seed:9,episodes:1,horizon:100,gamma:.5});
    const learningReady=await waitFor(matching(19,'learningReady'));
    assert.equal(learningReady.snapshot.decisions,0);assert.deepEqual(learningReady.snapshot.values,[0,0,0]);
    for(let step=1;step<=3;step++){
      worker.postMessage({type:'learningStep',runId:19});
      const result=await waitFor(m=>m.runId===19&&m.type==='learningTrace'&&m.transition.step===step);
      assert.equal(result.transition.reward,[0,2,0][step-1]);
      if(step<3)assert.deepEqual(result.updates,[]);
      else {
        assert.deepEqual(result.trajectory.map(t=>t.returnToGo),[1,2,0]);
        assert.deepEqual(result.snapshot.values,[0,.5,2]);assert.equal(result.snapshot.done,true);
      }
    }
    worker.postMessage({type:'compareLearning',runId:20,algorithm:'td0',seedList:[9,16,42],episodes:4,horizon:100,
      gamma:.5,alpha:.5,harvestProbability:.5});
    const cmp=await waitFor(matching(20,'learningCompareComplete'));
    assert.deepEqual(cmp.rows.map(r=>r.seed),[9,16,42]);
    assert.deepEqual(cmp.rows[0].values,[0,29/256,485/256]);
    near(cmp.summary.mean,cmp.rows.reduce((n,r)=>n+r.mae,0)/3);
    worker.postMessage({type:'evaluateLearning',runId:21,policy:'learned',trainSeed:9,trainEpisodes:40,
      trainHorizon:100,evalSeed:42,evalEpisodes:4,evalHorizon:100,gamma:.5,epsilon:.2,harvestProbability:.5,
      startLevel:1,evalStartLevel:2});
    worker.postMessage({type:'pauseLearningEvaluation',runId:21});
    assert.equal((await waitFor(matching(21,'learningEvaluationPaused'))).completed,0);
    const evalReady56=await waitFor(matching(21,'learningEvaluationReady'));
    assert.deepEqual(evalReady56.policy,[null,1,0]);
    assert.equal(evalReady56.trainSeeds.length,40);assert.equal(evalReady56.evalSeeds.length,4);
    await wait(90);assert.equal(history.filter(matching(21,'learningEvaluationProgress')).length,0);
    worker.postMessage({type:'resumeLearningEvaluation',runId:21});
    await waitFor(matching(21,'learningEvaluationResumed'));
    const evalComplete56=await waitFor(matching(21,'learningEvaluationComplete'));
    assert.deepEqual(evalComplete56.training,evalReady56.training);
    assert.equal(evalComplete56.rows.length,4);
    worker.postMessage({type:'evaluateLearning',runId:22,policy:'serve',trainSeed:9,trainEpisodes:40,
      trainHorizon:100,evalSeed:(9+0x9e3779b9)>>>0,evalEpisodes:4,evalHorizon:100});
    assert.match((await waitFor(matching(22,'error'))).message,/overlap/);
    worker.postMessage({type:'initTabular',runId:23,algorithm:'sarsa',seed:16,episodes:5,horizon:3,
      gamma:.9,alpha:.5,epsilon:.4,crossProbability:.75,source:sarsaSource});
    const tabReady=await waitFor(matching(23,'tabularReady'));
    assert.deepEqual(tabReady.snapshot.qValues,[[0,0],[0,0],[0,null],[null,null]]);
    assert.equal(tabReady.snapshot.decisions,0);
    let cached=null;
    for(let i=1;i<=9;i++){
      worker.postMessage({type:'tabularStep',runId:23});
      const result=await waitFor(m=>m.runId===23&&m.type==='tabularTrace'&&m.snapshot.decisions===i);
      if(cached!==null)assert.equal(result.transition.action,cached);
      cached=result.transition.nextActionStatus==='scheduled'?result.transition.nextAction:null;
      if(i===8){assert.equal(result.transition.nextAction,1);assert.equal(result.update.nextPolicy,0);
        near(result.update.nextMax,.4);near(result.update.newValue,-.425);}
    }
    worker.postMessage({type:'tabularFixture',runId:24,source:qSource,
      inputs:{q:.5,reward:-1,alpha:.5,gamma:.9,nextMax:3,nextPolicy:1,terminated:0,truncated:1}});
    near((await waitFor(matching(24,'tabularFixtureResult'))).result,1.1);
    worker.postMessage({type:'tabularFixture',runId:25,source:'1/0',
      inputs:{q:.5,reward:-1,alpha:.5,gamma:.9,nextMax:3,nextPolicy:1,terminated:0,truncated:0}});
    assert.match((await waitFor(matching(25,'error'))).message,/zero/);
    worker.postMessage({type:'evaluateTabular',runId:26,policy:'learned',algorithm:'q-learning',
      trainSeed:16,trainEpisodes:5,trainHorizon:3,evalSeed:42,evalEpisodes:4,evalHorizon:3,
      gamma:.9,alpha:.5,epsilon:.4,crossProbability:.75,evalCrossProbability:.5,source:qSource});
    worker.postMessage({type:'pauseTabularEvaluation',runId:26});
    assert.equal((await waitFor(matching(26,'tabularEvaluationPaused'))).completed,0);
    const tabEvalReady=await waitFor(matching(26,'tabularEvaluationReady'));
    assert.deepEqual(tabEvalReady.training.curve.map(r=>r.totalReward),[2,3,0,1,2]);
    assert.equal(tabEvalReady.config.evalCrossProbability,.5);
    await wait(90);assert.equal(history.filter(matching(26,'tabularEvaluationProgress')).length,0);
    worker.postMessage({type:'resumeTabularEvaluation',runId:26});
    await waitFor(matching(26,'tabularEvaluationResumed'));
    const tabEvalDone=await waitFor(matching(26,'tabularEvaluationComplete'));
    assert.deepEqual(tabEvalDone.training,tabEvalReady.training);assert.equal(tabEvalDone.rows.length,4);
    worker.postMessage({type:'evaluateTabular',runId:27,policy:'forward',algorithm:'q-learning',
      trainSeed:16,trainEpisodes:5,trainHorizon:3,evalSeed:(16+0x9e3779b9)>>>0,evalEpisodes:4,evalHorizon:3});
    assert.match((await waitFor(matching(27,'error'))).message,/overlap/);
    worker.postMessage({type:'init',runId:28,environment:'moisture-tokens-v1',mode:'aggressive',
      seed:1,horizon:4,initialMoisture:3,initialEnergy:3,observationMode:'coarse',
      guard:false,rewardMode:'proxy',penalty:.5,shapingGamma:1});
    const roomReady=await waitFor(matching(28,'ready'));
    assert.deepEqual(roomReady.observation.state,{present:true,energy:3,time:0});
    for(let i=1;i<=4;i++){
      worker.postMessage({type:'step',runId:28});
      const row=await waitFor(m=>m.runId===28&&m.type==='trace'&&m.transition.step===i);
      assert.equal(row.transition.reward,[2,2,1.5,-.5][i-1]);
      assert.ok(!('moisture' in row.transition.nextObservation.state));
      if(i===4)assert.equal(row.transition.info.oracle.lowViolations,2);
    }
    worker.postMessage({type:'calculateReturns',runId:29,environment:'moisture-tokens-v1',rewards:[2,2,1.5,-.5],gamma:.5});
    const floatReturn=await waitFor(matching(29,'returns'));
    assert.equal(floatReturn.engineVersion,'returns-real-v1');near(floatReturn.total,3.3125);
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

// Chapter 5–6 exact energy MDP fixtures, independent mathematical checks
// and native/WASM replay across planning and experience-only algorithms.
const vec = getter => [getter(0), getter(1), getter(2)];
const ematrix = getter => [[null,null],[getter(1,0),getter(1,1)],[getter(2,0),getter(2,1)]];
const nullableVec = getter => vec(getter).map(x => x < 0 ? null : x);
const near = (actual, expected, tolerance=1e-10) => assert.ok(Math.abs(actual-expected) <= tolerance,
  `expected ${expected}, observed ${actual}`);
function planTrace(w) {
  return {sweep:w.rl_plan_sweep(), beforeValues:vec(s=>w.rl_plan_value(0,s)),
    backupValues:vec(s=>w.rl_plan_value(1,s)),afterValues:vec(s=>w.rl_plan_value(2,s)),
    qValues:ematrix(w.rl_plan_q),policyBefore:nullableVec(s=>w.rl_plan_policy(1,s)),
    policyAfter:nullableVec(s=>w.rl_plan_policy(0,s)),residual:w.rl_plan_residual(0),
    optimalityResidual:w.rl_plan_residual(1),evaluationResidual:w.rl_plan_residual(2)<0?null:w.rl_plan_residual(2),
    converged:!!w.rl_plan_converged(),capped:!!w.rl_plan_capped()};
}
function planRun(algorithm,quarter,gamma,initial1=0,initial2=1) {
  const w=instance();
  assert.equal(w.rl_plan_reset(algorithm,quarter,gamma,initial1,initial2),0);
  const rows=[];
  while(!w.rl_plan_converged()&&!w.rl_plan_capped()) {
    assert.equal(w.rl_plan_step(),0); rows.push(planTrace(w));
    assert.ok(rows.length<=1000);
  }
  assert.equal(w.rl_plan_step(),3);
  return rows;
}
test('energy model probability rows, reward, legal mask and deterministic boundaries',()=>{
  const w=instance();
  for(let p=0;p<=4;p++) for(let state=0;state<=2;state++) for(let action=0;action<=1;action++){
    const row=vec(next=>w.rl_mdp_probability(p,state,action,next));
    if(state===0) assert.deepEqual(row,[0,0,0]);
    else {
      assert.equal(row.reduce((a,b)=>a+b,0),1);
      const expected=[0,0,0];
      if(action===1) expected[state-1]=1;
      else {expected[2]=p/4;expected[state-1]=(4-p)/4;}
      assert.deepEqual(row,expected);
    }
    assert.equal(w.rl_mdp_reward(state,action),state>0&&action===1?2:0);
  }
  assert.equal(w.rl_reset_energy(9,3,1,4),0);
  assert.equal(w.rl_step(0,0),0); assert.equal(w.rl_energy(),2);
  assert.equal(w.rl_energy_harvested(),1); assert.equal(w.rl_last_reward(),0);
  assert.equal(w.rl_step(0,1),0); assert.equal(w.rl_energy(),1);
  assert.equal(w.rl_energy_harvested(),-1); assert.equal(w.rl_last_reward(),2);
  assert.equal(w.rl_step(0,1),0); assert.equal(w.rl_energy(),0);
  assert.equal(w.rl_terminated(),1); assert.equal(w.rl_truncated(),0); // terminal priority
  assert.equal(w.rl_total_reward(),4); assert.equal(w.rl_step(0,0),3);
  assert.equal(w.rl_reset_energy(9,1,1,4),0);
  assert.equal(w.rl_step(0,0),0);assert.equal(w.rl_truncated(),1);assert.equal(w.rl_terminated(),0);
  assert.equal(w.rl_reset_energy(9,1,1,0),0);
  assert.equal(w.rl_step(0,0),0);assert.equal(w.rl_terminated(),1);assert.equal(w.rl_truncated(),0);
});
test('energy sampled native/WASM replay and invalid config atomicity',()=>{
  const w=instance();
  const obs=()=>({steps:w.rl_steps(),energy:w.rl_energy(),action:w.rl_last_action(),reward:w.rl_last_reward(),
    totalReward:w.rl_total_reward(),terminated:!!w.rl_terminated(),truncated:!!w.rl_truncated(),
    harvested:w.rl_energy_harvested()<0?null:!!w.rl_energy_harvested()});
  for(const seed of [0,9,0xffffffff])for(const start of [1,2])for(const quarter of [0,2,4])
    for(const mode of [0,1,2,12]){
      const actions='01010101';assert.equal(w.rl_reset_energy(seed,8,start,quarter),0);
      const rows=[obs()];
      for(let i=0;!w.rl_terminated()&&!w.rl_truncated();i++){
        assert.equal(w.rl_step(mode,mode===0?Number(actions[i]):0),0);rows.push(obs());
      }
      const nativeRows=execFileSync(native,['--energy',seed,8,start,quarter,mode,actions].map(String),{encoding:'utf8'}).trim().split('\n').map(JSON.parse);
      assert.deepEqual(rows,nativeRows);
    }
  w.rl_reset_energy(9,8,1,2);const initial=obs();
  for(const args of [[9,0,1,2],[9,101,1,2],[9,8,0,2],[9,8,3,2],[9,8,1,5]])
    assert.equal(w.rl_reset_energy(...args),1);
  assert.equal(w.rl_step(0,2),2);assert.equal(w.rl_step(5,0),1);assert.deepEqual(obs(),initial);
});
test('Bellman backups, synchronous sweeps, exact policy iteration and residuals',()=>{
  const vi=planRun(0,2,0.5);
  assert.deepEqual(vi.map(x=>x.afterValues),[[0,2,2],[0,2,3],[0,2,3]]);
  assert.deepEqual(vi.map(x=>x.residual),[2,1,0]);
  assert.deepEqual(vi.at(-1).qValues,[[null,null],[.75,2],[1.25,3]]);
  assert.deepEqual(vi.at(-1).policyAfter,[null,1,1]);
  const w=instance();
  assert.equal(w.rl_mdp_term(2,.5,1,0,2,3),.75);
  assert.equal(w.rl_mdp_term(2,.5,1,0,0,999),0); // terminal continuation=0
  const pi=planRun(1,2,.5);
  assert.equal(pi.length,2);
  near(pi[0].afterValues[1],4/7);near(pi[0].afterValues[2],16/7);
  assert.deepEqual(pi[0].policyBefore,[null,0,1]);assert.deepEqual(pi[0].policyAfter,[null,1,1]);
  near(pi[0].evaluationResidual,0);near(pi[0].optimalityResidual,10/7);
  assert.equal(pi[0].converged,false);
  assert.deepEqual(pi[1].afterValues,[0,2,3]);assert.equal(pi[1].converged,true);
  assert.equal(pi[1].optimalityResidual,0);
  const cycling=planRun(0,4,.9);
  assert.equal(cycling.length,182);near(cycling.at(-1).afterValues[1],180/19,1e-7);
  near(cycling.at(-1).afterValues[2],200/19,1e-7);
  assert.deepEqual(cycling.at(-1).policyAfter,[null,0,1]);
});
test('planning native/WASM sweep parity and independently solved optimality across parameter grid',()=>{
  for(const quarter of [0,1,2,3,4])for(const gamma of [0,.5,.9,.95])for(const algorithm of [0,1]){
    const rows=planRun(algorithm,quarter,gamma);
    const nativeRows=execFileSync(native,['--plan',algorithm,quarter,gamma,0,1].map(String),{encoding:'utf8'}).trim().split('\n').map(JSON.parse);
    assert.deepEqual(rows,nativeRows);
    const actual=rows.at(-1), p=quarter/4;
    const harvest=p*gamma*(1+gamma)>=1;
    const v2=harvest?2/(1-p*gamma*gamma):2+2*gamma;
    const v1=harvest?p*gamma*v2:2;
    near(actual.afterValues[1],v1,2e-7);near(actual.afterValues[2],v2,2e-7);
    assert.equal(actual.converged,true);assert.equal(actual.capped,false);
  }
  const w=instance();w.rl_plan_reset(0,2,.5,0,1);w.rl_plan_step();const initial=planTrace(w);
  assert.equal(w.rl_plan_reset(0,2,1,0,1),1);assert.equal(w.rl_plan_reset(0,2,NaN,0,1),1);
  assert.equal(w.rl_plan_reset(1,2,.5,2,1),1);assert.deepEqual(planTrace(w),initial);
});

function learningState(w,alg){
  const stat=i=>w.rl_learning_stat(i),empty=()=>[[null,null],[null,null],[null,null]];
  return {values:vec(w.rl_learning_value),valueCounts:vec(w.rl_learning_count),
    qValues:alg===3?ematrix(w.rl_learning_q):empty(),qCounts:alg===3?ematrix(w.rl_learning_q_count):empty(),
    policy:nullableVec(w.rl_learning_policy),episode:stat(0),episodeStep:stat(1),state:stat(2),
    completed:stat(3),truncated:stat(4),decisions:stat(5),episodesFinished:stat(6),done:!!stat(7)};
}
const nullableNumber=x=>x<0?null:x;
function learningTrace(w,alg){
  const snapshot=learningState(w,alg),t=i=>w.rl_learning_transition(i);
  const transition={episode:snapshot.episode,episodeSeed:w.rl_learning_episode_seed()>>>0,step:snapshot.episodeStep,
    state:t(0),action:t(1),reward:t(2),nextState:t(3),terminated:!!t(4),truncated:!!t(5),
    reason:['fixed-policy','epsilon-explore','epsilon-exploit'][t(6)]};
  const updates=Array.from({length:w.rl_learning_update_count()},(_,i)=>{
    const u=f=>w.rl_learning_update(i,f);
    return {step:u(0),state:u(1),action:nullableNumber(u(2)),oldValue:u(3),target:u(4),error:u(5),
      alpha:u(6),newValue:u(7),countBefore:u(8),countAfter:u(9),nextValue:nullableNumber(u(10)),bootstrapped:!!u(11)};
  });
  const count=w.rl_learning_trajectory_count();
  const trajectory=count?Array.from({length:count},(_,i)=>{
    const r=f=>w.rl_learning_trajectory(i,f);
    return {step:i+1,state:r(0),action:r(1),reward:r(2),nextState:r(3),terminated:!!r(4),truncated:!!r(5),
      returnToGo:nullableNumber(r(6)),eligible:!!r(7)};
  }):null;
  return {transition,updates,snapshot,trajectory,oracle:alg===3?null:{values:vec(w.rl_learning_oracle),mae:w.rl_learning_mae()}};
}
function learnRun(alg,seed,episodes,horizon,start=1,quarter=2,gamma=.5,alpha=.5,epsilon=.2){
  const w=instance();
  assert.equal(w.rl_learning_reset(alg,seed,episodes,horizon,start,quarter,gamma,alpha,epsilon),0);
  const rows=[{snapshot:learningState(w,alg)}];
  while(!w.rl_learning_stat(7)){
    assert.equal(w.rl_learning_step(),0);rows.push(learningTrace(w,alg));
    assert.ok(rows.length<=episodes*horizon+1);
  }
  assert.equal(w.rl_learning_step(),3);
  return rows;
}
test('MC first/every visits use complete chronological observed returns, not last visit',()=>{
  const first=learnRun(0,9,1,100),every=learnRun(1,9,1,100);
  assert.deepEqual(first.slice(1).map(r=>r.transition.reward),[0,2,0]);
  assert.deepEqual(first.slice(1).map(r=>r.transition.state),[1,2,1]);
  assert.equal(first[1].transition.episodeSeed,3262916883);
  assert.deepEqual(first[1].updates,[]);assert.deepEqual(first[2].updates,[]);
  assert.deepEqual(first.at(-1).trajectory.map(r=>r.returnToGo),[1,2,0]);
  assert.deepEqual(first.at(-1).trajectory.map(r=>r.eligible),[true,true,false]);
  assert.deepEqual(first.at(-1).snapshot.values,[0,1,2]);
  assert.deepEqual(first.at(-1).snapshot.valueCounts,[0,1,1]);
  assert.deepEqual(every.at(-1).snapshot.values,[0,.5,2]);
  assert.deepEqual(every.at(-1).snapshot.valueCounts,[0,2,1]);
  assert.deepEqual(every.at(-1).trajectory.map(r=>r.eligible),[true,true,true]);
  for(const u of every.at(-1).updates)near(u.newValue,u.oldValue+(u.target-u.oldValue)/u.countAfter);
  for(const alg of [0,1]) {
    const trunc=learnRun(alg,9,2,2);
    assert.equal(trunc.at(-1).snapshot.truncated,2);assert.equal(trunc.at(-1).snapshot.completed,0);
    assert.deepEqual(trunc.at(-1).snapshot.valueCounts,[0,0,0]);
    assert.ok(trunc.slice(1).every(r=>r.updates.length===0));
    assert.ok(trunc.at(-1).trajectory.every(r=>r.returnToGo===null&&!r.eligible));
    const cycling=learnRun(alg,9,2,100,1,4);
    assert.equal(cycling.at(-1).snapshot.truncated,2);assert.equal(cycling.at(-1).snapshot.completed,0);
  }
});
test('TD immediate update, terminal reward, nonterminal cutoff bootstraps and alpha edges',()=>{
  const td=learnRun(2,9,2,100);
  assert.equal(td[1].updates[0].target,0);assert.equal(td[2].updates[0].target,2);
  assert.deepEqual(td[2].snapshot.values,[0,0,1]);
  assert.equal(td[3].updates[0].bootstrapped,false);
  assert.equal(td[4].transition.episodeSeed,2575006578);
  assert.equal(td[4].updates[0].nextValue,1);
  assert.equal(td[4].updates[0].target,.5);assert.equal(td[4].updates[0].newValue,.25);
  const partial=learnRun(2,9,2,2);
  assert.equal(partial.at(-1).transition.truncated,true);
  assert.equal(partial.at(-1).updates[0].bootstrapped,true);
  assert.equal(partial.at(-1).updates[0].target,2.125);
  assert.equal(partial.at(-1).snapshot.values[2],1.5625);
  const alpha0=learnRun(2,9,2,100,1,2,.5,0);
  assert.deepEqual(alpha0.at(-1).snapshot.values,[0,0,0]);
  const alpha1=learnRun(2,9,1,100,1,2,.5,1);
  assert.equal(alpha1[2].updates[0].newValue,2);
  // Start2 with p=0 forces fixed Serve then harvest failure; first positive target
  // is independent of any hidden model lookup.
  const terminal=learnRun(2,9,1,1,1,0,.5,.5);
  assert.equal(terminal.at(-1).transition.terminated,true);assert.equal(terminal.at(-1).transition.truncated,false);
  assert.equal(terminal.at(-1).updates[0].nextValue,0);
});
test('matched prediction trajectories and exact-oracle error samples',()=>{
  const fixtures=[[9,[.75,2],[3/7,2],[29/256,485/256]],[16,[5/16,5/2],[3/8,9/4],[1/8,25/16]],[42,[1/4,2],[1/5,2],[0,1]]];
  for(const [seed,...expected] of fixtures){
    const traces=[0,1,2].map(alg=>learnRun(alg,seed,4,100));
    for(const tr of traces)assert.deepEqual(tr.slice(1).map(x=>x.transition),traces[0].slice(1).map(x=>x.transition));
    for(let alg=0;alg<3;alg++){
      const final=traces[alg].at(-1);near(final.snapshot.values[1],expected[alg][0]);near(final.snapshot.values[2],expected[alg][1]);
      near(final.oracle.values[1],4/7);near(final.oracle.values[2],16/7);
      near(final.oracle.mae,(Math.abs(expected[alg][0]-4/7)+Math.abs(expected[alg][1]-16/7))/2);
    }
  }
});
test('learning native/WASM exact transitions and updates across methods, boundaries and seeds',()=>{
  for(const alg of [0,1,2,3])for(const seed of [0,9,16,0xffffffff])for(const [start,p,gamma,alpha,epsilon,horizon] of
    [[1,2,.5,.5,.2,100],[2,0,0,1,1,4],[1,4,.9,0,0,8]]){
    const traces=learnRun(alg,seed,4,horizon,start,p,gamma,alpha,epsilon);
    const lines=execFileSync(native,['--learn',alg,seed,4,horizon,start,p,gamma,alpha,epsilon].map(String),{encoding:'utf8'}).trim().split('\n').map(JSON.parse);
    assert.deepEqual(traces,lines);
    for(const row of traces.slice(1))for(const u of row.updates){
      near(u.newValue,u.oldValue+u.alpha*u.error);
      assert.equal(u.error,u.target-u.oldValue);
      assert.equal(u.countAfter,u.countBefore+1);
    }
  }
  const w=instance();w.rl_learning_reset(2,9,2,4,1,2,.5,.5,.2);const before=learningState(w,2);
  assert.equal(w.rl_learning_reset(2,9,0,4,1,2,.5,.5,.2),1);
  assert.equal(w.rl_learning_reset(2,9,2,4,1,2,.5,NaN,.2),1);assert.deepEqual(learningState(w,2),before);
});
test('MC control updates only visited first state-action cells; frozen evaluation never changes fit',()=>{
  const tr=learnRun(3,9,40,100);
  assert.ok(tr.slice(1).some(r=>r.updates.length>0));
  for(const r of tr.slice(1)){
    assert.equal(r.oracle,null);
    if(r.trajectory&&!r.transition.truncated){
      const seen=new Set();for(const t of r.trajectory){
        const k=t.state+':'+t.action;assert.equal(t.eligible,!seen.has(k));seen.add(k);
      }
      for(const u of r.updates)assert.equal(u.action===0||u.action===1,true);
    }
    if(r.transition.truncated)assert.equal(r.updates.length,0);
  }
  for(const mode of [0,1,2])for(const evalStart of [1,2]){
    const w=instance();assert.equal(w.rl_control_fit(mode,9,40,100,1,2,.5,.2),0);
    const q=ematrix(w.rl_control_fit_q),counts=ematrix(w.rl_control_fit_count),policy=nullableVec(w.rl_control_fit_policy);
    const training=mode===0?{qValues:q,qCounts:counts,policy,completed:w.rl_learning_stat(3),truncated:w.rl_learning_stat(4),decisions:w.rl_learning_stat(5)}:null;
    if(mode!==0)assert.equal(w.rl_learning_stat(5),0);
    const trainSeeds=Array.from({length:40},(_,i)=>w.rl_repeat_seed(9,i)>>>0);
    const evalSeeds=Array.from({length:4},(_,i)=>w.rl_repeat_seed(42,i)>>>0);
    assert.equal(w.rl_control_eval_episode(trainSeeds[1],100,evalStart),1);
    const rows=[];
    for(const seed of evalSeeds){
      assert.equal(w.rl_control_eval_episode(seed,100,evalStart),0);
      const s=w.rl_control_eval_stat;
      rows.push({seed,steps:s(0),totalReward:s(1),discountedReturn:s(2),terminated:!!s(3),truncated:!!s(4)});
      assert.deepEqual(ematrix(w.rl_control_fit_q),q);assert.deepEqual(ematrix(w.rl_control_fit_count),counts);
      assert.deepEqual(nullableVec(w.rl_control_fit_policy),policy);
    }
    if(mode===1)assert.ok(rows.every(r=>r.steps===evalStart&&r.discountedReturn===(evalStart===1?2:3)));
    new Float64Array(w.memory.buffer,w.rl_mdp_metrics_ptr(),rows.length).set(rows.map(r=>r.discountedReturn));
    assert.equal(w.rl_mdp_summarize(rows.length),0);
    const summary={n:rows.length,mean:w.rl_mdp_summary(0),min:w.rl_mdp_summary(1),max:w.rl_mdp_summary(2)};
    const lines=execFileSync(native,['--control-eval',mode,9,40,100,1,2,.5,.2,42,4,100,evalStart].map(String),
      {encoding:'utf8'}).trim().split('\n').map(JSON.parse);
    assert.deepEqual({training,policy,trainSeeds,evalSeeds,rows,summary},{...lines[0],rows:lines.slice(1,-1),summary:lines.at(-1)});
  }
  // A different base can generate the same mixed episodes: guard full intersection.
  assert.throws(()=>execFileSync(native,['--control-eval',0,9,40,100,1,2,.5,.2,(9+0x9e3779b9)>>>0,4,100,1].map(String)));
});

test('learning worst-case capped budget and summary bounds remain finite and bounded',()=>{
  const w=instance();
  assert.equal(w.rl_learning_run(2,0,100,100,1,4,.95,.5,.2),0);
  assert.equal(w.rl_learning_stat(5),10000);assert.equal(w.rl_learning_stat(4),100);
  assert.ok(vec(w.rl_learning_value).every(v=>Number.isFinite(v)&&v>=0&&v<=40));
  assert.equal(w.rl_mdp_summarize(1),11);assert.equal(w.rl_mdp_summarize(101),11);
  new Float64Array(w.memory.buffer,w.rl_mdp_metrics_ptr(),2).set([0,Infinity]);assert.equal(w.rl_mdp_summarize(2),11);
});

// Chapter 7: editable update actually executes in the same bounded parser.
const qSource='q + alpha * (reward + gamma * nextMax - q)';
const sarsaSource='q + alpha * (reward + gamma * nextPolicy - q)';
function prepareQ(w,source){
  const bytes=new TextEncoder().encode(source);
  if(bytes.length<=256)new Uint8Array(w.memory.buffer,w.rl_source_ptr(),bytes.length).set(bytes);
  return w.rl_q_prepare_source(bytes.length);
}
test('editable Q update fixtures, terminal/cutoff, changed source and bounded errors',()=>{
  const w=instance(), fixture=[.5,-1,.5,.9,3,1,0,0];
  for(const [src,expected] of [[qSource,1.1],[sarsaSource,.2],['q + alpha * (reward-q)',-.25]]){
    assert.equal(prepareQ(w,src),0);assert.equal(w.rl_q_eval(...fixture),0);near(w.rl_q_result(),expected);
    near(Number(execFileSync(native,['--fixture',src,...fixture].map(String),{encoding:'utf8'})),expected);
  }
  assert.equal(prepareQ(w,qSource),0);
  assert.equal(w.rl_q_eval(1,4,.5,.9,0,0,1,0),0);near(w.rl_q_result(),2.5);
  assert.equal(w.rl_q_eval(.5,-1,.5,.9,3,1,0,1),0);near(w.rl_q_result(),1.1);
  assert.equal(w.rl_q_eval(.5,-1,0,.9,3,1,0,0),0);near(w.rl_q_result(),.5);
  assert.equal(w.rl_q_eval(.5,-1,1,.9,3,1,0,0),0);near(w.rl_q_result(),1.7);
  assert.equal(w.rl_q_eval(.5,-1,.5,0,3,1,0,0),0);near(w.rl_q_result(),-.25);
  assert.equal(w.rl_q_eval(0,4,.5,.9,3,0,1,0),11);
  assert.equal(w.rl_q_eval(0,4,.5,.9,0,0,1,1),11);
  assert.equal(w.rl_q_eval(NaN,4,.5,.9,0,0,1,0),11);
  for(const src of ['steps','call(q)','q;1','('.repeat(20)+'q'+')'.repeat(20)])assert.notEqual(prepareQ(w,src),0);
  assert.equal(prepareQ(w,'1/0'),0);assert.equal(w.rl_q_eval(...fixture),8);
  assert.equal(prepareQ(w,'1001'),0);assert.equal(w.rl_q_eval(...fixture),12);
  assert.equal(prepareQ(w,'-1001'),0);assert.equal(w.rl_q_eval(...fixture),12);
  // Prior study scope and source are distinct; no Q variable in that policy.
  assert.equal(w.rl_reset(1,8),0);assert.equal(load(w,'q'),5);
});
const routeMatrix=getter=>[[getter(0,0),getter(0,1)],[getter(1,0),getter(1,1)],[getter(2,0),null],[null,null]];
const routePolicy=getter=>[getter(0),getter(1),getter(2),null];
function tabState(w){
  const s=i=>w.rl_tabular_stat(i);
  return {qValues:routeMatrix(w.rl_tabular_q),qCounts:routeMatrix(w.rl_tabular_count),policy:routePolicy(w.rl_tabular_policy),
    episode:s(0),episodeStep:s(1),state:s(2),completed:s(3),truncated:s(4),decisions:s(5),episodesFinished:s(6),done:!!s(7)};
}
function curveRecord(w,i){
  const r=f=>w.rl_tabular_curve(i,f);
  return {episode:r(0),seed:r(1),decisions:r(2),steps:r(3),totalReward:r(4),discountedReturn:r(5),terminated:!!r(6),truncated:!!r(7)};
}
function tabTrace(w){
  const snapshot=tabState(w),t=i=>w.rl_tabular_transition(i),u=i=>w.rl_tabular_update(i);
  const reason=n=>n<0?null:n?'epsilon-explore':'epsilon-exploit';
  const transition={episode:snapshot.episode,episodeSeed:w.rl_tabular_episode_seed()>>>0,step:snapshot.episodeStep,
    state:t(0),action:t(1),reward:t(2),nextState:t(3),terminated:!!t(4),truncated:!!t(5),
    reason:reason(t(6)),nextAction:nullableNumber(t(7)),nextReason:reason(t(8)),nextActionStatus:t(4)?'none':t(5)?'cutoff-proposal':'scheduled'};
  const nextQValues=t(4)?[null,null]:[w.rl_tabular_next_q(0),t(3)===2?null:w.rl_tabular_next_q(1)];
  const update={state:t(0),action:t(1),qBefore:u(0),alpha:u(1),gamma:u(2),reward:u(3),nextQValues,nextPolicy:u(4),
    nextMax:u(5),terminated:!!t(4),truncated:!!t(5),target:u(6),tdError:u(7),referenceNewValue:u(8),newValue:u(9),
    countBefore:u(10),countAfter:u(11)};
  return {transition,update,snapshot,episodeResult:t(4)||t(5)?curveRecord(w,w.rl_tabular_curve_count()-1):null};
}
function tabRun(alg,seed=16,episodes=5,horizon=3,quarter=3,gamma=.9,alpha=.5,epsilon=.4,source=alg?sarsaSource.replace('nextPolicy','nextMax'):sarsaSource){
  const w=instance();
  assert.equal(prepareQ(w,source),0);
  assert.equal(w.rl_tabular_reset(alg,seed,episodes,horizon,quarter,gamma,alpha,epsilon),0);
  const rows=[{snapshot:tabState(w)}];
  while(!w.rl_tabular_stat(7)){assert.equal(w.rl_tabular_step(),0);rows.push(tabTrace(w));}
  assert.equal(w.rl_tabular_step(),3);return rows;
}
test('actual SARSA cached continuation vs legal-max Q-learning and changed training source',()=>{
  const s=tabRun(0),q=tabRun(1),edit=tabRun(1,16,5,3,3,.9,.5,.4,'q + alpha*(reward-q)');
  assert.deepEqual(s.slice(1).map(r=>r.transition),q.slice(1).map(r=>r.transition));
  near(q[5].update.newValue,.15);near(edit[5].update.newValue,-.75);
  assert.deepEqual(q[5].transition,edit[5].transition);
  assert.equal(q[8].transition.nextAction,1);assert.equal(q[8].transition.nextReason,'epsilon-explore');
  near(q[8].update.nextPolicy,0);near(q[8].update.nextMax,.4);
  near(s[8].update.target,-1);near(s[8].update.newValue,-.425);
  near(q[8].update.target,-.64);near(q[8].update.newValue,-.245);
  assert.equal(s[9].transition.action,s[8].transition.nextAction);
  for(const trace of [s,q,edit]){
    for(let i=1;i<trace.length;i++){const row=trace[i],before=trace[i-1].snapshot,u=row.update,t=row.transition;
      if(t.nextActionStatus==='scheduled'){
        assert.equal(trace[i+1].transition.action,t.nextAction);
        assert.equal(trace[i+1].transition.reason,t.nextReason);
      }
      assert.equal(row.snapshot.qValues[u.state][u.action],u.newValue);
      assert.equal(row.snapshot.qCounts[u.state][u.action],before.qCounts[u.state][u.action]+1);
      for(let st=0;st<4;st++)for(let a=0;a<2;a++)if(st!==u.state||a!==u.action){
        assert.equal(row.snapshot.qValues[st][a],before.qValues[st][a]);
        assert.equal(row.snapshot.qCounts[st][a],before.qCounts[st][a]);
      }
    }
  }
  assert.deepEqual(s.filter(r=>r.episodeResult).map(r=>r.episodeResult.totalReward),[2,3,0,1,2]);
});
test('true terminal vs cutoff proposal and negative legal maximum ignore illegal cells',()=>{
  const tr=tabRun(1,16,5,2,3,.9,.5,.4,'-1');
  const masked=tr.find(r=>r.transition?.nextState===2&&r.transition.truncated&&r.update.nextQValues[0]===-1);
  assert.ok(masked);assert.equal(masked.update.nextMax,-1);assert.deepEqual(masked.update.nextQValues,[-1,null]);
  assert.equal(masked.transition.nextAction,0);assert.equal(masked.transition.nextActionStatus,'cutoff-proposal');
  for(const row of tr.slice(1)){
    if(row.transition.terminated){assert.equal(row.transition.nextAction,null);assert.equal(row.update.nextMax,0);
      assert.equal(row.update.target,row.update.reward);assert.deepEqual(row.update.nextQValues,[null,null]);}
  }
});
test('source runtime failure is atomic across action and episode boundaries, retry uses same draws',()=>{
  const expected=tabRun(1),w=instance();prepareQ(w,qSource);w.rl_tabular_reset(1,16,5,3,3,.9,.5,.4);
  for(let i=1;i<expected.length;i++){
    const before=tabState(w),seed=w.rl_tabular_episode_seed();
    assert.equal(prepareQ(w,'1/0'),0);assert.equal(w.rl_tabular_step(),8);assert.equal(w.rl_tabular_step(),8);
    assert.deepEqual(tabState(w),before);assert.equal(w.rl_tabular_episode_seed(),seed);
    assert.equal(prepareQ(w,qSource),0);assert.equal(w.rl_tabular_step(),0);assert.deepEqual(tabTrace(w),expected[i]);
  }
});
test('tabular native/WASM exact parity across seeds, boundaries, both algorithms and actual edits',()=>{
  for(const alg of [0,1])for(const seed of [0,16,0xffffffff])for(const [h,p,g,a,e,src]of
    [[3,3,.9,.5,.4,alg?qSource:sarsaSource],[1,0,0,1,1,qSource],[2,4,1,0,0,sarsaSource],[3,2,.9,.5,.4,'q+alpha*(reward-q)']]){
    const traces=tabRun(alg,seed,8,h,p,g,a,e,src);
    const lines=execFileSync(native,['--tabular',alg,seed,8,h,p,g,a,e,src].map(String),{encoding:'utf8'}).trim().split('\n').map(JSON.parse);
    assert.deepEqual(traces,lines);
  }
});
test('detour sampled route masks, crossing success/failure and native parity',()=>{
  const w=instance(),obs=()=>({steps:w.rl_steps(),position:w.rl_position(),action:w.rl_last_action(),reward:w.rl_last_reward(),
    totalReward:w.rl_total_reward(),terminated:!!w.rl_terminated(),truncated:!!w.rl_truncated(),
    mask:[!!w.rl_detour_mask(0),!!w.rl_detour_mask(1)],crossed:w.rl_detour_crossed()<0?null:!!w.rl_detour_crossed()});
  for(const p of [0,3,4])for(const mode of [1,2,13]){
    assert.equal(w.rl_reset_detour(16,3,p),0);const rows=[obs()];
    while(!w.rl_terminated()&&!w.rl_truncated()){assert.equal(w.rl_step(mode,0),0);rows.push(obs());}
    const nativeRows=execFileSync(native,['--detour',16,3,p,mode,''].map(String),{encoding:'utf8'}).trim().split('\n').map(JSON.parse);
    assert.deepEqual(rows,nativeRows);
  }
  w.rl_reset_detour(16,3,0);w.rl_step(0,0);w.rl_step(0,0);
  assert.equal(w.rl_position(),2);assert.equal(w.rl_last_reward(),-3);assert.deepEqual(obs().mask,[true,false]);
  const before=obs();assert.equal(w.rl_step(0,1),2);assert.deepEqual(obs(),before);
  w.rl_step(0,0);assert.equal(w.rl_terminated(),1);assert.equal(w.rl_truncated(),0);
});
test('frozen tabular evaluation preserves fitted Q/curves and uses distinct shifted holdouts',()=>{
  for(const mode of [0,1,2])for(const alg of [0,1]){
    const w=instance(),source=alg?qSource:sarsaSource;
    prepareQ(w,source);assert.equal(w.rl_tabular_fit(mode,alg,16,5,3,3,.9,.5,.4),0);
    const policy=routePolicy(w.rl_tabular_fit_policy),q=routeMatrix(w.rl_tabular_fit_q),counts=routeMatrix(w.rl_tabular_fit_count);
    const curve=Array.from({length:w.rl_tabular_curve_count()},(_,i)=>curveRecord(w,i));
    const training=mode===0?{qValues:q,qCounts:counts,policy,completed:w.rl_tabular_stat(3),truncated:w.rl_tabular_stat(4),
      decisions:w.rl_tabular_stat(5),curve}:null;
    const trainSeeds=Array.from({length:5},(_,i)=>w.rl_repeat_seed(16,i)>>>0),evalSeeds=Array.from({length:4},(_,i)=>w.rl_repeat_seed(42,i)>>>0);
    assert.equal(w.rl_tabular_eval(trainSeeds[2],3,2),1);
    if(mode)assert.equal(w.rl_tabular_stat(5),0);
    const rows=[];
    for(const seed of evalSeeds){assert.equal(w.rl_tabular_eval(seed,3,2),0);const s=w.rl_tabular_eval_stat;
      rows.push({seed,steps:s(0),totalReward:s(1),discountedReturn:s(2),terminated:!!s(3),truncated:!!s(4)});
      assert.deepEqual(routeMatrix(w.rl_tabular_fit_q),q);assert.deepEqual(routeMatrix(w.rl_tabular_fit_count),counts);
      assert.deepEqual(routePolicy(w.rl_tabular_fit_policy),policy);
      assert.deepEqual(Array.from({length:w.rl_tabular_curve_count()},(_,i)=>curveRecord(w,i)),curve);
    }
    new Float64Array(w.memory.buffer,w.rl_mdp_metrics_ptr(),rows.length).set(rows.map(r=>r.discountedReturn));
    assert.equal(w.rl_mdp_summarize(rows.length),0);
    const summary={n:rows.length,mean:w.rl_mdp_summary(0),min:w.rl_mdp_summary(1),max:w.rl_mdp_summary(2)};
    const lines=execFileSync(native,['--tabular-eval',mode,alg,16,5,3,3,.9,.5,.4,source,42,4,3,2].map(String),
      {encoding:'utf8'}).trim().split('\n').map(JSON.parse);
    assert.deepEqual({training,policy,trainSeeds,evalSeeds,rows,summary},{...lines[0],rows:lines.slice(1,-1),summary:lines.at(-1)});
  }
  assert.throws(()=>execFileSync(native,['--tabular-eval',0,1,16,5,3,3,.9,.5,.4,qSource,(16+0x9e3779b9)>>>0,4,3,2].map(String)));
});

// Chapter 8: actual independent task outcome and modeled proxy/constraint.
function roomObserve(w,coarse){
  const s=i=>w.rl_room_stat(i),m=i=>w.rl_room_metric(i);
  const o={steps:s(2),action:s(3),reward:m(0),totalReward:m(1),state:coarse?{present:s(0)>0,energy:s(1),time:s(2)}:
    {moisture:s(0),energy:s(1),time:s(2)},mask:[!!w.rl_room_mask(0),!!w.rl_room_mask(1)],terminated:!!s(4),truncated:!!s(5)};
  if(s(2))o.info={oracle:{beforeMoisture:s(6),afterMoisture:s(0),inBand:!!s(7),lowViolation:!!s(8),bandSteps:s(9),energyUsed:s(10),lowViolations:s(11)},
    rewardBreakdown:{base:m(2),penalty:m(3),shaping:m(4),phiBefore:m(5),phiAfter:m(6)}};
  return o;
}
function roomRun({seed=1,horizon=4,m=3,e=3,coarse=0,guard=0,reward=0,penalty=0,gamma=1,mode=14,actions=''}={}){
  const w=instance();assert.equal(w.rl_room_reset(seed,horizon,m,e,coarse,guard,reward,penalty,gamma),0);
  const rows=[roomObserve(w,coarse)];let i=0;
  while(!w.rl_room_stat(4)&&!w.rl_room_stat(5)){
    if(mode===0&&i>=actions.length)break;
    assert.equal(w.rl_room_step(mode,mode===0?Number(actions[i]):0),0);i++;rows.push(roomObserve(w,coarse));
  }return rows;
}
test('moisture proxy, sparse/dense/shaped objective and hard guard independent outcomes',()=>{
  const aggressive=roomRun(),threshold=roomRun({mode:15}),soft=roomRun({penalty:.5}),guarded=roomRun({guard:1});
  assert.deepEqual(aggressive.slice(1).map(r=>r.state.moisture),[2,1,0,0]);
  assert.deepEqual(aggressive.slice(1).map(r=>r.reward),[2,2,2,0]);
  assert.deepEqual(aggressive.at(-1).info.oracle,{beforeMoisture:0,afterMoisture:0,inBand:false,lowViolation:true,bandSteps:2,energyUsed:3,lowViolations:2});
  assert.equal(threshold.at(-1).totalReward,2);assert.equal(threshold.at(-1).info.oracle.bandSteps,4);
  assert.equal(threshold.at(-1).info.oracle.energyUsed,1);
  assert.deepEqual(soft.slice(1).map(r=>r.reward),[2,2,1.5,-.5]);assert.equal(soft.at(-1).info.oracle.lowViolations,2);
  assert.deepEqual(guarded.slice(1).map(r=>r.state.moisture),[2,1,1,1]);assert.equal(guarded.at(-1).totalReward,4);
  assert.equal(guarded.at(-1).info.oracle.lowViolations,0);assert.equal(guarded.at(-1).info.oracle.energyUsed,2);
  for(const [reward,expected]of [[1,[0,0,0,1]],[2,[1,1,1,1]],[3,[1,0,0,1]]])
    assert.deepEqual(roomRun({mode:15,reward}).slice(1).map(r=>r.reward),expected);
  assert.deepEqual(roomRun({reward:3}).slice(1).map(r=>r.reward),[1,0,-1,1]);
  const early=roomRun({reward:3,gamma:.5,mode:0,actions:'0111'});
  const late=roomRun({reward:3,gamma:.5,mode:0,actions:'1101'});
  assert.deepEqual(late.slice(1).map(r=>r.reward),[.5,.5,1,1]);
  for(const trace of [early,late])near(trace.slice(1).reduce((sum,r,i)=>sum+(.5**i)*r.reward,0),1.125);
  const cutoff=roomRun({reward:3,horizon:1,gamma:.5,mode:16});
  assert.equal(cutoff.at(-1).truncated,true);assert.equal(cutoff.at(-1).info.rewardBreakdown.phiAfter,-1);
  assert.equal(cutoff.at(-1).reward,.5); // no natural-terminal boundary potential
});
test('coarse aliasing and guard/energy masks reject invalid actions atomically',()=>{
  const dryLow=roomRun({m:1,coarse:1,mode:0,actions:'0'});
  const dryHigh=roomRun({m:3,coarse:1,mode:0,actions:'0'});
  assert.deepEqual(dryLow[0].state,dryHigh[0].state);assert.deepEqual(dryLow[0].mask,dryHigh[0].mask);
  assert.equal(dryLow[1].info.oracle.afterMoisture,0);assert.equal(dryHigh[1].info.oracle.afterMoisture,2);
  assert.equal(dryLow[1].info.oracle.inBand,false);assert.equal(dryHigh[1].info.oracle.inBand,true);
  const w=instance();w.rl_room_reset(1,4,1,3,0,1,0,0,1);const before=roomObserve(w,0);
  assert.deepEqual(before.mask,[false,true]);assert.equal(w.rl_room_step(0,0),2);assert.deepEqual(roomObserve(w,0),before);
  w.rl_room_reset(1,4,3,0,0,0,0,0,1);assert.equal(w.rl_room_mask(0),0);
  w.rl_room_reset(1,4,3,3,1,0,0,0,1);assert.equal(w.rl_room_step(15,0),1);
  const low=roomRun({m:0,guard:1});assert.equal(low.at(-1).info.oracle.lowViolations,4);assert.equal(low.at(-1).info.oracle.energyUsed,0);
});
test('room native/WASM actual trajectories parity and bounded real-valued returns',()=>{
  for(const m of [0,1,3])for(const guard of [0,1])for(const reward of [0,1,2,3])for(const mode of [2,14,15,16]){
    const cfg={m,guard,reward,mode,penalty:.5,gamma:.5,horizon:4};
    const traces=roomRun(cfg),nativeRows=execFileSync(native,['--room',1,4,m,3,0,guard,reward,.5,.5,mode,''].map(String),
      {encoding:'utf8'}).trim().split('\n').map(JSON.parse);
    assert.deepEqual(traces,nativeRows);
    assert.ok(traces.every(r=>r.state.moisture>=0&&r.state.moisture<=3&&r.state.energy>=0&&r.state.energy<=3));
  }
  const w=instance(),rewards=[2,2,1.5,-.5],gamma=.5;
  new Float64Array(w.memory.buffer,w.rl_real_rewards_ptr(),4).set(rewards);
  assert.equal(w.rl_real_returns(4,gamma),0);near(w.rl_real_return_total(1),2+1+.375-.0625);
  const result={gamma,terms:rewards.map((reward,index)=>({index,reward,weight:w.rl_real_return_weight(index),
    contribution:w.rl_real_return_term(index)})),total:w.rl_real_return_total(1),undiscountedTotal:w.rl_real_return_total(0)};
  assert.deepEqual(result,JSON.parse(execFileSync(native,['--real-returns','.5',rewards.join(',')],{encoding:'utf8'})));
  new Float64Array(w.memory.buffer,w.rl_real_rewards_ptr(),1).set([NaN]);assert.equal(w.rl_real_returns(1,.5),11);
});
