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
  'study.c', 'native.c', '-o', native], { cwd });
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
