/* Versioned study/route/battery/bandit protocol. All model transitions and math run in WASM. */
const MODES = new Map([['manual', 0], ['fixed', 1], ['random', 2], ['learner', 3], ['code', 4],
  ['uniform', 5], ['greedy', 6], ['epsilon', 7], ['optimistic', 8], ['ucb', 9],
  ['pooled-epsilon', 10], ['contextual-epsilon', 11]]);
const ENVIRONMENTS = new Map([['study-v1', 0], ['delivery-v1', 1], ['battery-v1', 2],
  ['bandit-study-v1', 3], ['bandit-device-v1', 4], ['context-study-v1', 5]]);
const BANDIT_MODES = new Set(['manual', 'fixed', 'uniform', 'greedy', 'epsilon', 'optimistic', 'ucb']);
const CONTEXT_MODES = new Set(['manual', 'fixed', 'uniform', 'pooled-epsilon', 'contextual-epsilon']);
const CONTEXT_SCOPES = ['none', 'pooled', 'context'];
const BANDIT_REASONS = ['', 'manual', 'fixed', 'uniform', 'greedy', 'epsilon-explore',
  'epsilon-exploit', 'optimistic-unseen', 'optimistic-greedy', 'ucb-unseen', 'ucb-score', 'cold-start'];
const isContext = environment => environment === 'context-study-v1';
const isBandit = environment => environment === 'bandit-study-v1' || environment === 'bandit-device-v1' || isContext(environment);
const nullable = n => n < 0 ? null : n;
const pair = getter => [getter(0), getter(1)];
const nullablePair = getter => pair(getter).map(nullable);
const matrix = getter => [[getter(0, 0), getter(0, 1)], [getter(1, 0), getter(1, 1)]];
const nullableMatrix = getter => matrix(getter).map(row => row.map(nullable));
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
  if (isBandit(environment)) {
    observation.means = observation.means.map((mean, i) => observation.counts[i] ? mean : null);
    observation.sampleSD = nullablePair(wasm.rl_bandit_sd);
    const canAct = !wasm.rl_truncated();
    observation.actionMask = [canAct, canAct];
    if (isContext(environment)) {
      observation.context = nullable(wasm.rl_context_current());
      observation.contextCounts = matrix(wasm.rl_context_count);
      observation.contextMeans = nullableMatrix(wasm.rl_context_mean);
      observation.contextSD = nullableMatrix(wasm.rl_context_sd);
    }
  } else if (environment !== 'study-v1') {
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
  if (isContext(environment)) {
    if (!CONTEXT_MODES.has(mode)) throw new Error('Unknown mode for this contextual bandit.');
  } else if (isBandit(environment)) {
    if (!BANDIT_MODES.has(mode)) throw new Error('Unknown mode for this bandit.');
  } else if (MODES.get(mode) > 4 || (environment !== 'study-v1' && (mode === 'learner' || mode === 'code'))) {
    throw new Error('Unknown mode for this model.');
  }
  if (typeof source !== 'string' || source.length > 256 || /[^\x09\x0a\x0d\x20-\x7e]/u.test(source)) {
    throw new Error('Source is limited to 256 ASCII characters.');
  }
  const config = { environment, seed, mode, source, horizon };
  if (isBandit(environment)) {
    const { schedule = 'stationary', epsilon = 0.2 } = message;
    if ((schedule !== 'stationary' && schedule !== 'drift') ||
        (environment !== 'bandit-device-v1' && schedule !== 'stationary')) {
      throw new Error('Drift after 20 decisions is available only for the device bandit.');
    }
    if (typeof epsilon !== 'number' || !Number.isFinite(epsilon) || epsilon < 0 || epsilon > 1) {
      throw new Error('Epsilon must be a number from 0 to 1.');
    }
    if (!isContext(environment)) config.schedule = schedule;
    config.epsilon = epsilon;
  }
  return config;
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
    const env = ENVIRONMENTS.get(config.environment);
    check(isContext(config.environment)
      ? wasm.rl_reset_context(config.seed, config.horizon, config.epsilon)
      : isBandit(config.environment)
        ? wasm.rl_reset_bandit(config.seed, config.horizon, env, Number(config.schedule === 'drift'), config.epsilon)
        : wasm.rl_reset_env(config.seed, config.horizon, env), wasm);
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
    } else if (isBandit(environment)) {
      transition.info = {
        decisionReason: BANDIT_REASONS[wasm.rl_bandit_reason()],
        selectionEstimates: nullablePair(wasm.rl_bandit_estimate),
        ucbBonuses: nullablePair(wasm.rl_bandit_bonus),
        selectionScores: nullablePair(wasm.rl_bandit_score),
        oracle: {
          probabilities: pair(wasm.rl_bandit_probability),
          regretIncrement: wasm.rl_bandit_increment_half() / 2,
          cumulativeRegret: wasm.rl_bandit_regret_half() / 2,
          ...(isContext(environment) ? { context: observation.context }
            : { regime: wasm.rl_bandit_changed() ? 'changed' : 'initial' })
        }
      };
      if (isContext(environment)) transition.info.selectionScope = CONTEXT_SCOPES[wasm.rl_context_scope()];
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

function trialRow(wasm, seed, environment) {
  const row = { seed, totalReward: wasm.rl_total_reward(), steps: wasm.rl_steps(),
    terminated: Boolean(wasm.rl_terminated()), truncated: Boolean(wasm.rl_truncated()) };
  if (isContext(environment)) {
    Object.assign(row, { regret: wasm.rl_bandit_regret_half() / 2, counts: pair(wasm.rl_count),
      contextCounts: matrix(wasm.rl_context_count), contextRewardSums: matrix(wasm.rl_context_sum) });
  } else if (isBandit(environment)) {
    const counts = pair(wasm.rl_count), first20Counts = pair(wasm.rl_bandit_first20_count);
    const first20Reward = wasm.rl_bandit_first20_reward();
    Object.assign(row, { regret: wasm.rl_bandit_regret_half() / 2, counts, first20Counts,
      laterCounts: counts.map((count, i) => count - first20Counts[i]),
      first20Reward, laterReward: row.totalReward - first20Reward });
  }
  return row;
}

function trialSummary(wasm, rows, environment) {
  new Int32Array(wasm.memory.buffer, wasm.rl_values_ptr(), rows.length).set(rows.map(r => r.totalReward));
  check(wasm.rl_summarize(rows.length), wasm);
  const summary = { n: rows.length, mean: wasm.rl_summary_mean(),
    min: wasm.rl_summary_min(), max: wasm.rl_summary_max() };
  if (isBandit(environment)) {
    // Regret uses exact integer half-point units; summarize raw values in WASM.
    new Int32Array(wasm.memory.buffer, wasm.rl_values_ptr(), rows.length).set(rows.map(r => r.regret * 2));
    check(wasm.rl_summarize(rows.length), wasm);
    summary.regret = { mean: wasm.rl_summary_mean() / 2, min: wasm.rl_summary_min() / 2,
      max: wasm.rl_summary_max() / 2 };
  }
  return summary;
}

/* One bounded trial per task; pause/resume/cancel are serviced between trials. */
function scheduleRepeat(job) {
  if (repeatJob !== job || job.paused || !job.wasm || repeatTimer !== null) return;
  repeatTimer = setTimeout(() => {
    repeatTimer = null;
    if (repeatJob !== job || job.paused) return;
    const { wasm, config, rows, runId } = job;
    try {
      const evaluation = job.kind === 'evaluation';
      const env = ENVIRONMENTS.get(config.environment), mode = MODES.get(config.mode);
      const seed = evaluation ? job.holdoutSeeds[rows.length] : wasm.rl_repeat_seed(config.seed, rows.length) >>> 0;
      check(evaluation
        ? wasm.rl_context_eval_trial(seed, config.evalHorizon)
        : isContext(config.environment)
          ? wasm.rl_repeat_context(seed, config.horizon, mode, config.epsilon)
          : isBandit(config.environment)
            ? wasm.rl_repeat_bandit(env, seed, config.horizon, mode, Number(config.schedule === 'drift'), config.epsilon)
            : wasm.rl_repeat_trial(env, seed, config.horizon, mode), wasm);
      const row = trialRow(wasm, seed, config.environment);
      rows.push(row);
      const meta = { backend: BACKEND, engineVersion: config.environment, config };
      const prefix = evaluation ? 'evaluation' : 'repeat';
      send(prefix + 'Progress', runId, { ...meta, completed: rows.length, trials: config.trials, row });
      if (rows.length === config.trials) {
        const summary = trialSummary(wasm, rows, config.environment);
        const fitted = evaluation ? { training: job.training, policyActions: job.policyActions, holdoutSeeds: job.holdoutSeeds } : {};
        send(prefix + 'Complete', runId, { ...meta, ...fitted, rows, summary });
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
    const { environment, seed, mode, horizon, schedule, epsilon } = validate(message);
    const { trials } = message;
    if (isBandit(environment)) {
      if (mode === 'manual') throw new Error('Repeated bandit trials require an automatic policy, not Manual.');
    } else if (mode !== 'fixed' && mode !== 'random') throw new Error('Repeated trials require Fixed or Random mode.');
    if (!Number.isInteger(trials) || trials < 2 || trials > 100) throw new Error('Trials must be an integer from 2 to 100.');
    const config = { environment, seed, mode, horizon, trials };
    if (isContext(environment)) config.epsilon = epsilon;
    else if (isBandit(environment)) Object.assign(config, { schedule, epsilon });
    const job = { kind: 'repeat', runId: message.runId, config, rows: [], paused: false, wasm: null };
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
/* Distinct held-out evaluation: fit once, copy the greedy policy inside
 * WASM, then run only frozen action selection on separate held-out seeds. */
async function evaluateContext(message) {
  const token = newJob();
  try {
    const { mode, trainSeed, trainHorizon, evalSeed, evalHorizon, trials, epsilon = 0.2 } = message;
    if (!CONTEXT_MODES.has(mode) || mode === 'manual') throw new Error('Choose an automatic contextual policy or baseline.');
    if (!Number.isInteger(trainSeed) || trainSeed < 0 || trainSeed > 0xffffffff ||
        !Number.isInteger(evalSeed) || evalSeed < 0 || evalSeed > 0xffffffff)
      throw new Error('Training and evaluation seeds must be integers from 0 to 4294967295.');
    if (trainSeed === evalSeed) throw new Error('Choose a different evaluation base seed from the training seed.');
    if (!Number.isInteger(trainHorizon) || trainHorizon < 1 || trainHorizon > 100 ||
        !Number.isInteger(evalHorizon) || evalHorizon < 1 || evalHorizon > 100)
      throw new Error('Training and evaluation horizons must be integers from 1 to 100.');
    if (!Number.isInteger(trials) || trials < 2 || trials > 100) throw new Error('Trials must be an integer from 2 to 100.');
    if (typeof epsilon !== 'number' || !Number.isFinite(epsilon) || epsilon < 0 || epsilon > 1)
      throw new Error('Epsilon must be a number from 0 to 1.');
    const config = { environment: 'context-study-v1', mode, trainSeed, trainHorizon, epsilon, evalSeed, evalHorizon, trials };
    const job = { kind: 'evaluation', runId: message.runId, config, rows: [], paused: false, wasm: null };
    repeatJob = job;
    const wasm = await loadEngine();
    if (token !== generation) return;
    const holdoutSeeds = Array.from({ length: trials }, (_, i) => wasm.rl_repeat_seed(evalSeed, i) >>> 0);
    if (holdoutSeeds.includes(trainSeed)) throw new Error('A generated evaluation seed overlaps the training seed. Choose another evaluation base seed.');
    check(wasm.rl_context_fit(trainSeed, trainHorizon, MODES.get(mode), epsilon), wasm);
    const policyActions = mode === 'uniform' ? null : pair(wasm.rl_context_fit_action);
    const training = mode === 'fixed' || mode === 'uniform' ? null : {
      seed: trainSeed, steps: wasm.rl_steps(), totalReward: wasm.rl_total_reward(),
      regret: wasm.rl_bandit_regret_half() / 2, contextCounts: matrix(wasm.rl_context_fit_count),
      contextRewardSums: matrix(wasm.rl_context_fit_sum), policyActions
    };
    Object.assign(job, { wasm, holdoutSeeds, policyActions, training });
    send('evaluationReady', message.runId, { backend: BACKEND, engineVersion: config.environment,
      config, training, policyActions, holdoutSeeds });
    scheduleRepeat(job);
  } catch (error) {
    if (token === generation) {
      repeatJob = null;
      sendError(message.runId, error);
    }
  }
}

function controlRepeat(message, pause, kind) {
  if (!repeatJob || repeatJob.runId !== message.runId || repeatJob.kind !== kind) return;
  const job = repeatJob;
  job.paused = pause;
  if (pause) {
    clearTimeout(repeatTimer);
    repeatTimer = null;
  }
  send(kind + (pause ? 'Paused' : 'Resumed'), job.runId, {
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
  else if (data.type === 'evaluateContext') void evaluateContext(data);
  else if (data.type === 'pauseRepeat') controlRepeat(data, true, 'repeat');
  else if (data.type === 'resumeRepeat') controlRepeat(data, false, 'repeat');
  else if (data.type === 'pauseEvaluation') controlRepeat(data, true, 'evaluation');
  else if (data.type === 'resumeEvaluation') controlRepeat(data, false, 'evaluation');
});
