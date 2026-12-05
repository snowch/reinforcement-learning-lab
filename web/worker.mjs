/* Worker protocol study-v1. Source is interpreted only in a zero-import WASM module. */
const MODES = new Map([['manual', 0], ['fixed', 1], ['random', 2], ['learner', 3], ['code', 4]]);
const BACKEND = 'WebAssembly';
const VERSION = 'study-v1';
const ERRORS = [
  '', 'Invalid experiment configuration.', 'Choose action 0 or 1.',
  'The decision horizon has been reached. Reset to run again.',
  'Enter a code expression of 1 to 256 ASCII characters.',
  'Unknown name or invalid expression syntax.',
  'Expression is too deeply nested (limit: 16).',
  'A number or intermediate result exceeds the allowed magnitude (1 billion).',
  'Division or remainder by zero.',
  'Remainder (%) requires integer operands.',
  'The code expression must return exactly 0 or 1.'
];

let generation = 0;
let active = null;
const send = (type, runId, data = {}) => self.postMessage({ type, runId, ...data });

function check(rc, wasm) {
  if (!rc) return;
  let message = ERRORS[rc] || 'Unknown engine error.';
  if (rc === 5 || rc === 6 || rc === 7 || rc === 8 || rc === 9) {
    message += ' Near character ' + (wasm.rl_error_at() + 1) + '.';
  }
  throw new Error(message);
}
function snapshot(wasm) {
  return {
    steps: wasm.rl_steps(),
    lastReward: wasm.rl_last_reward(),
    counts: [wasm.rl_count(0), wasm.rl_count(1)],
    means: [wasm.rl_mean(0), wasm.rl_mean(1)],
    totalReward: wasm.rl_total_reward()
  };
}
function validate(message) {
  const { seed, mode, source = 'steps % 2', horizon = 8 } = message;
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('Seed must be an integer from 0 to 4294967295.');
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > 100) throw new Error('Horizon must be an integer from 1 to 100.');
  if (!MODES.has(mode)) throw new Error('Unknown decision mode.');
  if (typeof source !== 'string' || source.length > 256 || /[^\x09\x0a\x0d\x20-\x7e]/u.test(source)) {
    throw new Error('Source is limited to 256 ASCII characters.');
  }
  return { seed, mode, source, horizon };
}

async function initialize(message) {
  const token = ++generation;
  active = null;
  try {
    const config = validate(message);
    const response = await fetch(new URL('./engine.wasm', import.meta.url));
    if (!response.ok) throw new Error('Could not load the local WASM engine (HTTP ' + response.status + ').');
    const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
    if (token !== generation) return;
    const wasm = instance.exports;
    check(wasm.rl_reset(config.seed, config.horizon), wasm);
    if (config.mode === 'code') {
      const input = new TextEncoder().encode(config.source);
      new Uint8Array(wasm.memory.buffer, wasm.rl_source_ptr(), input.length).set(input);
      check(wasm.rl_prepare_source(input.length), wasm);
    }
    active = { runId: message.runId, wasm, config };
    send('ready', message.runId, { backend: BACKEND, engineVersion: VERSION, observation: snapshot(wasm), config });
  } catch (error) {
    if (token === generation) send('error', message.runId, { message: String(error.message || error) });
  }
}

function step(message) {
  if (!active || active.runId !== message.runId) return;
  const { wasm, config } = active;
  try {
    if (config.mode === 'manual' && message.action !== 0 && message.action !== 1) throw new Error('Choose action 0 or 1.');
    const observation = snapshot(wasm);
    check(wasm.rl_step(MODES.get(config.mode), config.mode === 'manual' ? message.action : 0), wasm);
    const nextObservation = snapshot(wasm);
    const transition = {
      step: nextObservation.steps,
      observation,
      action: wasm.rl_last_action(),
      reward: nextObservation.lastReward,
      nextObservation,
      terminated: false,
      truncated: Boolean(wasm.rl_truncated()),
      actionSource: config.mode
    };
    send('trace', message.runId, { backend: BACKEND, engineVersion: VERSION, transition, observation: nextObservation });
  } catch (error) {
    send('error', message.runId, { message: String(error.message || error) });
  }
}

self.addEventListener('message', ({ data }) => {
  if (!data || !['string', 'number'].includes(typeof data.runId)) return;
  if (data.type === 'init') void initialize(data);
  else if (data.type === 'step') step(data);
});
