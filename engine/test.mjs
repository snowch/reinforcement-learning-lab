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
