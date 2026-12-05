/* Versioned study/delivery/battery protocol. All model transitions and math run in WASM. */
const MODES = new Map([['manual', 0], ['fixed', 1], ['random', 2], ['learner', 3], ['code', 4]]);
const ENVIRONMENTS = new Map([['study-v1', 0], ['delivery-v1', 1], ['battery-v1', 2]]);
const BACKEND = 'WebAssembly';
const ERRORS = [
  '', 'Invalid experiment configuration.', 'Choose action 0 or 1.',
  'The experiment has ended. Reset to run again.',
  'Enter a code expression of 1 to 256 ASCII characters.',
  'Unknown name or invalid expression syntax.',
  'Expression is too deeply nested (limit: 16).',
  'A number or intermediate result exceeds the allowed magnitude (1 billion).',
  'Division or remainder by zero.',
  'Remainder (%) requires integer operands.',
  'The code expression must return exactly 0 or 1.',
  'Invalid return calculation or repeated experiment data.'
];

let generation = 0;
let active = null;
let repeatJob = null;
let repeatTimer = null;
const send = (type, runId, data = {}) => self.postMessage({ type, runId, ...data });

function check(rc, wasm) {
  if (!rc) return;
  let message = ERRORS[rc] || 'Unknown engine error.';
  if (rc === 5 || rc === 6 || rc === 7 || rc === 8 || rc === 9) {
    message += ' Near character ' + (wasm.rl_error_at() + 1) + '.';
  }
  throw new Error(message);
}
function snapshot(wasm, environment) {
  const observation = {
    steps: wasm.rl_steps(),
    lastReward: wasm.rl_last_reward(),
    counts: [wasm.rl_count(0), wasm.rl_count(1)],
    means: [wasm.rl_mean(0), wasm.rl_mean(1)],
    totalReward: wasm.rl_total_reward()
  };
  if (environment !== 'study-v1') {
    observation.state = environment === 'delivery-v1'
      ? { position: wasm.rl_position() }
      : { energy: wasm.rl_energy(), slot: wasm.rl_slot() };
    const canAct = !(wasm.rl_terminated() || wasm.rl_truncated());
    observation.actionMask = [canAct, canAct];
  }
  return observation;
}
function validate(message) {
  const { environment = 'study-v1', seed, mode, source = 'steps % 2', horizon = 8 } = message;
  if (!ENVIRONMENTS.has(environment)) throw new Error('Unknown environment.');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('Seed must be an integer from 0 to 4294967295.');
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > 100) throw new Error('Horizon must be an integer from 1 to 100.');
  if (!MODES.has(mode)) throw new Error('Unknown decision mode.');
  if (environment !== 'study-v1' && (mode === 'learner' || mode === 'code')) {
    throw new Error('This model supports Manual, Fixed and Random modes.');
  }
  if (typeof source !== 'string' || source.length > 256 || /[^\x09\x0a\x0d\x20-\x7e]/u.test(source)) {
    throw new Error('Source is limited to 256 ASCII characters.');
  }
  return { environment, seed, mode, source, horizon };
}
function newJob() {
  ++generation;
  active = repeatJob = null;
  clearTimeout(repeatTimer);
  repeatTimer = null;
  return generation;
}
async function loadEngine() {
  const response = await fetch(new URL('./engine.wasm', import.meta.url));
  if (!response.ok) throw new Error('Could not load the local WASM engine (HTTP ' + response.status + ').');
  const { instance } = await WebAssembly.instantiate(await response.arrayBuffer(), {});
  return instance.exports;
}
function sendError(runId, error) {
  send('error', runId, { message: String(error.message || error) });
}

async function initialize(message) {
  const token = newJob();
  try {
    const config = validate(message);
    const wasm = await loadEngine();
    if (token !== generation) return;
    check(wasm.rl_reset_env(config.seed, config.horizon, ENVIRONMENTS.get(config.environment)), wasm);
    if (config.mode === 'code') {
      const input = new TextEncoder().encode(config.source);
      new Uint8Array(wasm.memory.buffer, wasm.rl_source_ptr(), input.length).set(input);
      check(wasm.rl_prepare_source(input.length), wasm);
    }
    active = { runId: message.runId, wasm, config };
    send('ready', message.runId, { backend: BACKEND, engineVersion: config.environment,
      observation: snapshot(wasm, config.environment), config });
  } catch (error) {
    if (token === generation) sendError(message.runId, error);
  }
}

function step(message) {
  if (!active || active.runId !== message.runId) return;
  const { wasm, config } = active;
  const { environment } = config;
  try {
    if (config.mode === 'manual' && message.action !== 0 && message.action !== 1) throw new Error('Choose action 0 or 1.');
    const observation = snapshot(wasm, environment);
    check(wasm.rl_step(MODES.get(config.mode), config.mode === 'manual' ? message.action : 0), wasm);
    const nextObservation = snapshot(wasm, environment);
    const transition = {
      step: nextObservation.steps,
      observation,
      action: wasm.rl_last_action(),
      reward: nextObservation.lastReward,
      nextObservation,
      terminated: Boolean(wasm.rl_terminated()),
      truncated: Boolean(wasm.rl_truncated()),
      actionSource: config.mode
    };
    if (environment === 'delivery-v1') {
      transition.info = { delivered: transition.terminated, blocked: Boolean(wasm.rl_blocked()) };
    } else if (environment === 'battery-v1') {
      transition.info = { sent: Boolean(wasm.rl_sent()), energyUsed: wasm.rl_energy_used(), charged: wasm.rl_charged() };
    }
    send('trace', message.runId, { backend: BACKEND, engineVersion: environment, transition, observation: nextObservation });
  } catch (error) {
    sendError(message.runId, error);
  }
}

/* A separate mathematical calculation over a received reward sequence, not a rerun. */
async function calculateReturns(message) {
  const token = newJob();
  try {
    const { rewards, gamma } = message;
    if (typeof gamma !== 'number' || !Number.isFinite(gamma) || gamma < 0 || gamma > 1) {
      throw new Error('Discount (gamma) must be a number from 0 to 1.');
    }
    if (!Array.isArray(rewards) || rewards.length < 1 || rewards.length > 100 ||
        !Array.from(rewards).every(r => Number.isInteger(r) && r >= -1 && r <= 5)) {
      throw new Error('Return calculation requires 1–100 recorded integer rewards from -1 to 5.');
    }
    const wasm = await loadEngine();
    if (token !== generation) return;
    new Int32Array(wasm.memory.buffer, wasm.rl_values_ptr(), rewards.length).set(rewards);
    check(wasm.rl_calculate_returns(rewards.length, gamma), wasm);
    const terms = rewards.map((reward, index) => ({
      index, reward, weight: wasm.rl_term_weight(index), contribution: wasm.rl_term_contribution(index)
    }));
    send('returns', message.runId, { backend: BACKEND, engineVersion: 'returns-v1', gamma, terms,
      total: wasm.rl_discounted_total(), undiscountedTotal: wasm.rl_undiscounted_total() });
  } catch (error) {
    if (token === generation) sendError(message.runId, error);
  }
}

/* Run one bounded trial per task, letting pause/resume/cancel arrive between trials. */
function scheduleRepeat(job) {
  if (repeatJob !== job || job.paused || !job.wasm || repeatTimer !== null) return;
  repeatTimer = setTimeout(() => {
    repeatTimer = null;
    if (repeatJob !== job || job.paused) return;
    const { wasm, config, rows, runId } = job;
    try {
      const seed = wasm.rl_repeat_seed(config.seed, rows.length) >>> 0;
      check(wasm.rl_repeat_trial(ENVIRONMENTS.get(config.environment), seed, config.horizon, MODES.get(config.mode)), wasm);
      const row = { seed, totalReward: wasm.rl_total_reward(), steps: wasm.rl_steps(),
        terminated: Boolean(wasm.rl_terminated()), truncated: Boolean(wasm.rl_truncated()) };
      rows.push(row);
      const meta = { backend: BACKEND, engineVersion: config.environment, config };
      send('repeatProgress', runId, { ...meta, completed: rows.length, trials: config.trials, row });
      if (rows.length === config.trials) {
        new Int32Array(wasm.memory.buffer, wasm.rl_values_ptr(), rows.length).set(rows.map(r => r.totalReward));
        check(wasm.rl_summarize(rows.length), wasm);
        send('repeatComplete', runId, { ...meta, rows, summary: { n: rows.length, mean: wasm.rl_summary_mean(),
          min: wasm.rl_summary_min(), max: wasm.rl_summary_max() } });
        repeatJob = null;
      } else scheduleRepeat(job);
    } catch (error) {
      repeatJob = null;
      sendError(runId, error);
    }
  }, 40);
}

async function repeat(message) {
  const token = newJob();
  try {
    const { environment, seed, mode, horizon } = validate(message);
    const { trials } = message;
    if (mode !== 'fixed' && mode !== 'random') throw new Error('Repeated trials require Fixed or Random mode.');
    if (!Number.isInteger(trials) || trials < 2 || trials > 100) throw new Error('Trials must be an integer from 2 to 100.');
    const config = { environment, seed, mode, horizon, trials };
    const job = { runId: message.runId, config, rows: [], paused: false, wasm: null };
    repeatJob = job;
    const wasm = await loadEngine();
    if (token !== generation) return;
    job.wasm = wasm;
    scheduleRepeat(job);
  } catch (error) {
    if (token === generation) {
      repeatJob = null;
      sendError(message.runId, error);
    }
  }
}
function controlRepeat(message, pause) {
  if (!repeatJob || repeatJob.runId !== message.runId) return;
  const job = repeatJob;
  job.paused = pause;
  if (pause) {
    clearTimeout(repeatTimer);
    repeatTimer = null;
  }
  send(pause ? 'repeatPaused' : 'repeatResumed', job.runId, {
    completed: job.rows.length, trials: job.config.trials, config: job.config
  });
  if (!pause) scheduleRepeat(job);
}

self.addEventListener('message', ({ data }) => {
  if (!data || !['string', 'number'].includes(typeof data.runId)) return;
  if (data.type === 'init') void initialize(data);
  else if (data.type === 'step') step(data);
  else if (data.type === 'calculateReturns') void calculateReturns(data);
  else if (data.type === 'repeat') void repeat(data);
  else if (data.type === 'pauseRepeat') controlRepeat(data, true);
  else if (data.type === 'resumeRepeat') controlRepeat(data, false);
});
