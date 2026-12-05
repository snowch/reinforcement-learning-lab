/* Versioned study/route/battery/bandit protocol. All model transitions and math run in WASM. */
const MODES = new Map([['manual', 0], ['fixed', 1], ['random', 2], ['learner', 3], ['code', 4],
  ['uniform', 5], ['greedy', 6], ['epsilon', 7], ['optimistic', 8], ['ucb', 9],
  ['pooled-epsilon', 10], ['contextual-epsilon', 11], ['harvest-serve', 12], ['fixed-detour', 13], ['aggressive', 14], ['threshold', 15], ['wait', 16]]);
const ENVIRONMENTS = new Map([['study-v1', 0], ['delivery-v1', 1], ['battery-v1', 2],
  ['bandit-study-v1', 3], ['bandit-device-v1', 4], ['context-study-v1', 5], ['energy-mdp-v1', 6], ['detour-route-v1', 7], ['moisture-tokens-v1', 8]]);
const BANDIT_MODES = new Set(['manual', 'fixed', 'uniform', 'greedy', 'epsilon', 'optimistic', 'ucb']);
const CONTEXT_MODES = new Set(['manual', 'fixed', 'uniform', 'pooled-epsilon', 'contextual-epsilon']);
const CONTEXT_SCOPES = ['none', 'pooled', 'context'];
const BANDIT_REASONS = ['', 'manual', 'fixed', 'uniform', 'greedy', 'epsilon-explore',
  'epsilon-exploit', 'optimistic-unseen', 'optimistic-greedy', 'ucb-unseen', 'ucb-score', 'cold-start'];
const isDetour = environment => environment === 'detour-route-v1';
const isRoom = environment => environment === 'moisture-tokens-v1';
const isEnergy = environment => environment === 'energy-mdp-v1';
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
  'Invalid return calculation, numeric fixture or repeated experiment data.',
  'The update expression result must be finite and between -1000 and 1000.'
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
function snapshot(wasm, environment, config) {
  if (isRoom(environment)) {
    const stat = i => wasm.rl_room_stat(i);
    const state = config.observationMode === 'coarse'
      ? { present: stat(0) > 0, energy: stat(1), time: stat(2) }
      : { moisture: stat(0), energy: stat(1), time: stat(2) };
    return { steps: stat(2), lastReward: wasm.rl_room_metric(0), counts: pair(wasm.rl_room_count),
      means: pair(wasm.rl_room_mean), totalReward: wasm.rl_room_metric(1),
      state, actionMask: pair(wasm.rl_room_mask).map(Boolean) };
  }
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
    observation.state = environment === 'delivery-v1' || isDetour(environment)
      ? { position: wasm.rl_position() }
      : isEnergy(environment) ? { energy: wasm.rl_energy() }
        : { energy: wasm.rl_energy(), slot: wasm.rl_slot() };
    const canAct = !(wasm.rl_terminated() || wasm.rl_truncated());
    observation.actionMask = isDetour(environment) ? pair(wasm.rl_detour_mask).map(Boolean) : [canAct, canAct];
  }
  return observation;
}
function validate(message) {
  const { environment = 'study-v1', seed, mode, source = 'steps % 2', horizon = 8 } = message;
  if (!ENVIRONMENTS.has(environment)) throw new Error('Unknown environment.');
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('Seed must be an integer from 0 to 4294967295.');
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > 100) throw new Error('Horizon must be an integer from 1 to 100.');
  if (!MODES.has(mode)) throw new Error('Unknown decision mode.');
  if (isRoom(environment)) {
    if (!['manual', 'aggressive', 'threshold', 'wait', 'random'].includes(mode)) throw new Error('Unknown moisture-token mode.');
  } else if (isDetour(environment)) {
    if (!['manual', 'fixed', 'random', 'fixed-detour'].includes(mode)) throw new Error('Unknown detour-route mode.');
  } else if (isEnergy(environment)) {
    if (!['manual', 'fixed', 'random', 'harvest-serve'].includes(mode)) throw new Error('Unknown energy-model mode.');
  } else if (isContext(environment)) {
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
  if (isDetour(environment)) {
    const { crossProbability = 0.75 } = message;
    requireCross(crossProbability);
    config.crossProbability = crossProbability;
  } else if (isRoom(environment)) {
    const { initialMoisture = 3, initialEnergy = 3, observationMode = 'full', guard = false,
      rewardMode = 'proxy', penalty = 0, shapingGamma = 1 } = message;
    if (![0, 1, 2, 3].includes(initialMoisture) || ![0, 1, 2, 3].includes(initialEnergy))
      throw new Error('Initial moisture and energy must be whole tokens from 0 to 3.');
    if (!['full', 'coarse'].includes(observationMode)) throw new Error('Unknown observation mode.');
    if (observationMode === 'coarse' && mode === 'threshold') throw new Error('Threshold needs the full moisture observation.');
    if (typeof guard !== 'boolean' || !ROOM_REWARDS.has(rewardMode)) throw new Error('Invalid guard or reward mode.');
    if (typeof penalty !== 'number' || !Number.isFinite(penalty) || penalty < 0 || penalty > 2)
      throw new Error('Penalty must be a number from 0 to 2.');
    requireUnit(shapingGamma, 'Shaping discount');
    Object.assign(config, { initialMoisture, initialEnergy, observationMode, guard, rewardMode, penalty, shapingGamma });
  }
  if (isEnergy(environment)) {
    const { startLevel = 1, harvestProbability = 0.5 } = message;
    if (![1, 2].includes(startLevel)) throw new Error('Start level must be 1 or 2.');
    requireQuarter(harvestProbability);
    Object.assign(config, { startLevel, harvestProbability });
  }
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
    check(isRoom(config.environment)
      ? wasm.rl_room_reset(config.seed, config.horizon, config.initialMoisture, config.initialEnergy,
          Number(config.observationMode === 'coarse'), Number(config.guard), ROOM_REWARDS.get(config.rewardMode),
          config.penalty, config.shapingGamma)
      : isDetour(config.environment)
        ? wasm.rl_reset_detour(config.seed, config.horizon, config.crossProbability * 4)
        : isEnergy(config.environment)
          ? wasm.rl_reset_energy(config.seed, config.horizon, config.startLevel, config.harvestProbability * 4)
      : isContext(config.environment)
        ? wasm.rl_reset_context(config.seed, config.horizon, config.epsilon)
      : isBandit(config.environment)
        ? wasm.rl_reset_bandit(config.seed, config.horizon, env, Number(config.schedule === 'drift'), config.epsilon)
        : wasm.rl_reset_env(config.seed, config.horizon, env), wasm);
    if (config.mode === 'code') {
      const input = new TextEncoder().encode(config.source);
      new Uint8Array(wasm.memory.buffer, wasm.rl_source_ptr(), input.length).set(input);
      check(wasm.rl_prepare_source(input.length), wasm);
    }
    active = { kind: 'run', runId: message.runId, wasm, config };
    send('ready', message.runId, { backend: BACKEND, engineVersion: config.environment,
      observation: snapshot(wasm, config.environment, config), config });
  } catch (error) {
    if (token === generation) sendError(message.runId, error);
  }
}

function step(message) {
  if (!active || active.kind !== 'run' || active.runId !== message.runId) return;
  const { wasm, config } = active;
  const { environment } = config;
  try {
    if (config.mode === 'manual' && message.action !== 0 && message.action !== 1) throw new Error('Choose action 0 or 1.');
    const observation = snapshot(wasm, environment, config);
    check(isRoom(environment) ? wasm.rl_room_step(MODES.get(config.mode), config.mode === 'manual' ? message.action : 0)
      : wasm.rl_step(MODES.get(config.mode), config.mode === 'manual' ? message.action : 0), wasm);
    const nextObservation = snapshot(wasm, environment, config);
    const transition = {
      step: nextObservation.steps,
      observation,
      action: isRoom(environment) ? wasm.rl_room_stat(3) : wasm.rl_last_action(),
      reward: nextObservation.lastReward,
      nextObservation,
      terminated: Boolean(isRoom(environment) ? wasm.rl_room_stat(4) : wasm.rl_terminated()),
      truncated: Boolean(isRoom(environment) ? wasm.rl_room_stat(5) : wasm.rl_truncated()),
      actionSource: config.mode
    };
    if (environment === 'delivery-v1') {
      transition.info = { delivered: transition.terminated, blocked: Boolean(wasm.rl_blocked()) };
    } else if (environment === 'battery-v1') {
      transition.info = { sent: Boolean(wasm.rl_sent()), energyUsed: wasm.rl_energy_used(), charged: wasm.rl_charged() };
    } else if (isDetour(environment)) {
      const crossed = wasm.rl_detour_crossed();
      transition.info = { crossed: crossed < 0 ? null : Boolean(crossed) };
    } else if (isRoom(environment)) {
      const stat = i => wasm.rl_room_stat(i), metric = i => wasm.rl_room_metric(i);
      transition.info = { oracle: { beforeMoisture: stat(6), afterMoisture: stat(0),
        inBand: Boolean(stat(7)), lowViolation: Boolean(stat(8)), bandSteps: stat(9), energyUsed: stat(10),
        lowViolations: stat(11) }, rewardBreakdown: { base: metric(2), penalty: metric(3), shaping: metric(4),
          phiBefore: metric(5), phiAfter: metric(6) } };
    } else if (isEnergy(environment)) {
      const harvested = wasm.rl_energy_harvested();
      transition.info = { harvested: harvested < 0 ? null : Boolean(harvested) };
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
    const { rewards, gamma, environment } = message;
    const real = isDetour(environment) || isRoom(environment);
    if (typeof gamma !== 'number' || !Number.isFinite(gamma) || gamma < 0 || gamma > 1) {
      throw new Error('Discount (gamma) must be a number from 0 to 1.');
    }
    if (!Array.isArray(rewards) || rewards.length < 1 || rewards.length > 100 ||
        !Array.from(rewards).every(r => real ? typeof r === 'number' && Number.isFinite(r) && r >= -10 && r <= 10
          : Number.isInteger(r) && r >= -1 && r <= 5)) {
      throw new Error(real ? 'Return calculation requires 1–100 finite recorded rewards from -10 to 10.'
        : 'Return calculation requires 1–100 recorded integer rewards from -1 to 5.');
    }
    const wasm = await loadEngine();
    if (token !== generation) return;
    if (real) {
      new Float64Array(wasm.memory.buffer, wasm.rl_real_rewards_ptr(), rewards.length).set(rewards);
      check(wasm.rl_real_returns(rewards.length, gamma), wasm);
    } else {
      new Int32Array(wasm.memory.buffer, wasm.rl_values_ptr(), rewards.length).set(rewards);
      check(wasm.rl_calculate_returns(rewards.length, gamma), wasm);
    }
    const terms = rewards.map((reward, index) => ({
      index, reward, weight: real ? wasm.rl_real_return_weight(index) : wasm.rl_term_weight(index),
      contribution: real ? wasm.rl_real_return_term(index) : wasm.rl_term_contribution(index)
    }));
    send('returns', message.runId, { backend: BACKEND, engineVersion: real ? 'returns-real-v1' : 'returns-v1', gamma, terms,
      total: real ? wasm.rl_real_return_total(1) : wasm.rl_discounted_total(),
      undiscountedTotal: real ? wasm.rl_real_return_total(0) : wasm.rl_undiscounted_total() });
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
    if (job.kind === 'tabularEvaluation') {
      advanceTabularJob(job);
      return;
    }
    if (job.kind === 'learningCompare' || job.kind === 'learningEvaluation') {
      advanceLearningJob(job);
      return;
    }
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
    if (isEnergy(environment) || isDetour(environment) || isRoom(environment))
      throw new Error('Use this model’s dedicated experiment controls.');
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
    completed: job.rows.length, trials: job.total ?? job.config.trials, config: job.config
  });
  if (!pause) scheduleRepeat(job);
}


/* Energy planning/learning: the browser maps real WASM state and terms to
 * named evidence. It does not calculate model transitions or updates. */
const ENERGY = 'energy-mdp-v1';
const PLAN_ALGORITHMS = new Map([['value-iteration', 0], ['policy-iteration', 1]]);
const LEARNING_ALGORITHMS = new Map([['mc-first', 0], ['mc-every', 1], ['td0', 2], ['mc-control', 3]]);
const FIT_POLICIES = new Map([['learned', 0], ['serve', 1], ['harvest-serve', 2]]);
const vec3 = getter => [getter(0), getter(1), getter(2)];
const energyMatrix = getter => [[null, null], [getter(1, 0), getter(1, 1)], [getter(2, 0), getter(2, 1)]];
const nullMatrix = () => [[null, null], [null, null], [null, null]];
const energyPolicy = getter => vec3(getter).map(nullable);
function requireQuarter(p) {
  if (![0, 0.25, 0.5, 0.75, 1].includes(p)) throw new Error('Harvest probability must be 0, 0.25, 0.5, 0.75 or 1.');
}
function requireGamma(gamma) {
  if (typeof gamma !== 'number' || !Number.isFinite(gamma) || gamma < 0 || gamma > 0.95)
    throw new Error('Discount (gamma) must be a number from 0 to 0.95 for this planning/learning model.');
}
function requireSeed(s) {
  if (!Number.isInteger(s) || s < 0 || s > 0xffffffff) throw new Error('Seed must be an integer from 0 to 4294967295.');
}
function requireBudget(v, name, min = 1, max = 100) {
  if (!Number.isInteger(v) || v < min || v > max) throw new Error(name + ' must be an integer from ' + min + ' to ' + max + '.');
}
function requireUnit(v, name) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 1) throw new Error(name + ' must be a number from 0 to 1.');
}
function requireStart(s) {
  if (s !== 1 && s !== 2) throw new Error('Start level must be 1 or 2.');
}
function modelRows(wasm, quarter) {
  return [0, 1, 2].map(state => ({ state, actionMask: [state > 0, state > 0],
    actions: state === 0 ? [] : [0, 1].map(action => ({ action,
      outcomes: [0, 1, 2].map(nextState => ({ nextState,
        probability: wasm.rl_mdp_probability(quarter, state, action, nextState), reward: wasm.rl_mdp_reward(state, action)
      })).filter(row => row.probability > 0)
    }))
  }));
}

async function initPlan(message) {
  const token = newJob();
  try {
    const { algorithm, gamma = 0.5, harvestProbability = 0.5, initialPolicy = [0, 1] } = message;
    if (!PLAN_ALGORITHMS.has(algorithm)) throw new Error('Unknown planning algorithm.');
    requireGamma(gamma); requireQuarter(harvestProbability);
    if (!Array.isArray(initialPolicy) || initialPolicy.length !== 2 ||
        !Array.from(initialPolicy).every(a => a === 0 || a === 1)) throw new Error('Choose one valid initial action for each nonterminal level.');
    const config = { environment: ENERGY, algorithm, gamma, harvestProbability, initialPolicy: [...initialPolicy] };
    const wasm = await loadEngine();
    if (token !== generation) return;
    check(wasm.rl_plan_reset(PLAN_ALGORITHMS.get(algorithm), harvestProbability * 4, gamma, ...initialPolicy), wasm);
    const model = modelRows(wasm, harvestProbability * 4);
    active = { kind: 'plan', runId: message.runId, wasm, config, model };
    send('planReady', message.runId, { backend: BACKEND, engineVersion: ENERGY, config, model,
      values: vec3(s => wasm.rl_plan_value(2, s)), policy: energyPolicy(s => wasm.rl_plan_policy(0, s)),
      tolerance: 1e-8, cap: algorithm === 'value-iteration' ? 1000 : 10 });
  } catch (error) { if (token === generation) sendError(message.runId, error); }
}
function planStep(message) {
  if (!active || active.kind !== 'plan' || active.runId !== message.runId) return;
  const { wasm, config, model } = active;
  try {
    check(wasm.rl_plan_step(), wasm);
    const beforeValues = vec3(s => wasm.rl_plan_value(0, s));
    const backupValues = vec3(s => wasm.rl_plan_value(1, s));
    const afterValues = vec3(s => wasm.rl_plan_value(2, s));
    const qValues = energyMatrix(wasm.rl_plan_q);
    const backups = model.flatMap(row => row.actions.map(actionRow => ({
      state: row.state, action: actionRow.action, candidate: qValues[row.state][actionRow.action],
      terms: actionRow.outcomes.map(term => ({ ...term, nextValue: backupValues[term.nextState],
        weighted: wasm.rl_mdp_term(config.harvestProbability * 4, config.gamma, row.state,
          actionRow.action, term.nextState, backupValues[term.nextState]) }))
    })));
    send('planTrace', message.runId, { backend: BACKEND, engineVersion: ENERGY, sweep: wasm.rl_plan_sweep(),
      beforeValues, backupValues, afterValues, qValues, backups,
      policyBefore: energyPolicy(s => wasm.rl_plan_policy(1, s)), policyAfter: energyPolicy(s => wasm.rl_plan_policy(0, s)),
      residual: wasm.rl_plan_residual(0), optimalityResidual: wasm.rl_plan_residual(1),
      evaluationResidual: nullable(wasm.rl_plan_residual(2)),
      converged: Boolean(wasm.rl_plan_converged()), capped: Boolean(wasm.rl_plan_capped()) });
  } catch (error) { sendError(message.runId, error); }
}
function learningConfig(message) {
  const { algorithm, seed, episodes, horizon, gamma = 0.5, harvestProbability = 0.5,
    alpha = 0.5, epsilon = 0.2, startLevel = 1 } = message;
  if (!LEARNING_ALGORITHMS.has(algorithm)) throw new Error('Unknown learning algorithm.');
  requireSeed(seed); requireBudget(episodes, 'Episodes'); requireBudget(horizon, 'Decisions per episode');
  requireGamma(gamma); requireQuarter(harvestProbability); requireUnit(alpha, 'Learning rate');
  requireUnit(epsilon, 'Epsilon'); requireStart(startLevel);
  return { environment: ENERGY, algorithm, seed, episodes, horizon, gamma, harvestProbability, alpha, epsilon, startLevel };
}
function learningArgs(c) {
  return [LEARNING_ALGORITHMS.get(c.algorithm), c.seed, c.episodes, c.horizon, c.startLevel,
    c.harvestProbability * 4, c.gamma, c.alpha, c.epsilon];
}
function learningSnapshot(wasm, algorithm) {
  const stat = i => wasm.rl_learning_stat(i);
  return {
    values: vec3(wasm.rl_learning_value), valueCounts: vec3(wasm.rl_learning_count),
    qValues: algorithm === 'mc-control' ? energyMatrix(wasm.rl_learning_q) : nullMatrix(),
    qCounts: algorithm === 'mc-control' ? energyMatrix(wasm.rl_learning_q_count) : nullMatrix(),
    policy: energyPolicy(wasm.rl_learning_policy), episode: stat(0), episodeStep: stat(1), state: stat(2),
    completed: stat(3), truncated: stat(4), decisions: stat(5), episodesFinished: stat(6), done: Boolean(stat(7))
  };
}
function learningOracle(wasm, algorithm) {
  return algorithm === 'mc-control' ? null : { values: vec3(wasm.rl_learning_oracle), mae: wasm.rl_learning_mae() };
}
async function initLearning(message) {
  const token = newJob();
  try {
    const config = learningConfig(message);
    const wasm = await loadEngine();
    if (token !== generation) return;
    check(wasm.rl_learning_reset(...learningArgs(config)), wasm);
    active = { kind: 'learning', runId: message.runId, wasm, config };
    send('learningReady', message.runId, { backend: BACKEND, engineVersion: ENERGY, config,
      snapshot: learningSnapshot(wasm, config.algorithm), oracle: learningOracle(wasm, config.algorithm) });
  } catch (error) { if (token === generation) sendError(message.runId, error); }
}
function learningStep(message) {
  if (!active || active.kind !== 'learning' || active.runId !== message.runId) return;
  const { wasm, config } = active;
  try {
    check(wasm.rl_learning_step(), wasm);
    const snapshot = learningSnapshot(wasm, config.algorithm);
    const tr = i => wasm.rl_learning_transition(i);
    const transition = { episode: snapshot.episode, episodeSeed: wasm.rl_learning_episode_seed() >>> 0,
      step: snapshot.episodeStep, state: tr(0), action: tr(1), reward: tr(2), nextState: tr(3),
      terminated: Boolean(tr(4)), truncated: Boolean(tr(5)), reason: ['fixed-policy', 'epsilon-explore', 'epsilon-exploit'][tr(6)] };
    const updates = Array.from({ length: wasm.rl_learning_update_count() }, (_, i) => {
      const u = field => wasm.rl_learning_update(i, field);
      return { step: u(0), state: u(1), action: nullable(u(2)), oldValue: u(3), target: u(4), error: u(5),
        alpha: u(6), newValue: u(7), countBefore: u(8), countAfter: u(9), nextValue: nullable(u(10)), bootstrapped: Boolean(u(11)) };
    });
    const count = wasm.rl_learning_trajectory_count();
    const trajectory = count ? Array.from({ length: count }, (_, i) => {
      const t = field => wasm.rl_learning_trajectory(i, field);
      return { step: i + 1, state: t(0), action: t(1), reward: t(2), nextState: t(3),
        terminated: Boolean(t(4)), truncated: Boolean(t(5)), returnToGo: nullable(t(6)), eligible: Boolean(t(7)) };
    }) : null;
    send('learningTrace', message.runId, { backend: BACKEND, engineVersion: ENERGY,
      transition, updates, snapshot, trajectory, oracle: learningOracle(wasm, config.algorithm) });
  } catch (error) { sendError(message.runId, error); }
}

function floatSummary(wasm, values) {
  new Float64Array(wasm.memory.buffer, wasm.rl_mdp_metrics_ptr(), values.length).set(values);
  check(wasm.rl_mdp_summarize(values.length), wasm);
  return { n: values.length, mean: wasm.rl_mdp_summary(0), min: wasm.rl_mdp_summary(1), max: wasm.rl_mdp_summary(2) };
}
async function compareLearning(message) {
  const token = newJob();
  try {
    const { seedList } = message;
    if (!Array.isArray(seedList) || seedList.length < 2 || seedList.length > 10)
      throw new Error('Use 2–10 distinct comparison seeds.');
    const seeds = Array.from(seedList);
    seeds.forEach(requireSeed);
    if (new Set(seeds).size !== seeds.length) throw new Error('Comparison seeds must be distinct.');
    const c = learningConfig({ ...message, seed: seeds[0] });
    if (c.algorithm === 'mc-control') throw new Error('Compare prediction methods here; use frozen evaluation for control.');
    const { seed: _seed, ...rest } = c;
    const config = { ...rest, seedList: seeds };
    const job = { kind: 'learningCompare', runId: message.runId, config, rows: [], paused: false, wasm: null, total: seeds.length };
    repeatJob = job;
    const wasm = await loadEngine();
    if (token !== generation) return;
    job.wasm = wasm;
    scheduleRepeat(job);
  } catch (error) {
    if (token === generation) { repeatJob = null; sendError(message.runId, error); }
  }
}
async function evaluateLearning(message) {
  const token = newJob();
  try {
    const { policy, trainSeed, trainEpisodes, trainHorizon, evalSeed, evalEpisodes, evalHorizon,
      epsilon = 0.2, gamma = 0.5, harvestProbability = 0.5, startLevel = 1, evalStartLevel = 1 } = message;
    if (!FIT_POLICIES.has(policy)) throw new Error('Choose Learned, Serve or Harvest/Serve policy.');
    requireSeed(trainSeed); requireSeed(evalSeed); requireBudget(trainEpisodes, 'Training episodes');
    requireBudget(evalEpisodes, 'Evaluation episodes', 2); requireBudget(trainHorizon, 'Training decisions per episode');
    requireBudget(evalHorizon, 'Evaluation decisions per episode'); requireGamma(gamma); requireQuarter(harvestProbability);
    requireUnit(epsilon, 'Epsilon'); requireStart(startLevel); requireStart(evalStartLevel);
    if (trainSeed === evalSeed) throw new Error('Training and evaluation base seeds must differ.');
    const config = { environment: ENERGY, policy, trainSeed, trainEpisodes, trainHorizon, evalSeed,
      evalEpisodes, evalHorizon, epsilon, gamma, harvestProbability, startLevel, evalStartLevel };
    const job = { kind: 'learningEvaluation', runId: message.runId, config, rows: [], paused: false, wasm: null, total: evalEpisodes };
    repeatJob = job;
    const wasm = await loadEngine();
    if (token !== generation) return;
    const trainSeeds = Array.from({ length: trainEpisodes }, (_, i) => wasm.rl_repeat_seed(trainSeed, i) >>> 0);
    const evalSeeds = Array.from({ length: evalEpisodes }, (_, i) => wasm.rl_repeat_seed(evalSeed, i) >>> 0);
    const trainingSet = new Set([trainSeed, ...trainSeeds]);
    if (evalSeeds.some(seed => trainingSet.has(seed))) throw new Error('Generated training and evaluation seeds overlap. Choose a different evaluation base seed.');
    check(wasm.rl_control_fit(FIT_POLICIES.get(policy), trainSeed, trainEpisodes, trainHorizon,
      startLevel, harvestProbability * 4, gamma, epsilon), wasm);
    const policyMap = energyPolicy(wasm.rl_control_fit_policy);
    const training = policy === 'learned' ? {
      qValues: energyMatrix(wasm.rl_control_fit_q), qCounts: energyMatrix(wasm.rl_control_fit_count), policy: policyMap,
      completed: wasm.rl_learning_stat(3), truncated: wasm.rl_learning_stat(4), decisions: wasm.rl_learning_stat(5)
    } : null;
    Object.assign(job, { wasm, trainSeeds, evalSeeds, policyMap, training });
    send('learningEvaluationReady', message.runId, { backend: BACKEND, engineVersion: ENERGY,
      config, training, policy: policyMap, trainSeeds, evalSeeds });
    scheduleRepeat(job);
  } catch (error) {
    if (token === generation) { repeatJob = null; sendError(message.runId, error); }
  }
}
function advanceLearningJob(job) {
  const { wasm, config, rows, runId } = job;
  const prefix = job.kind;
  try {
    let row;
    if (prefix === 'learningCompare') {
      const seed = config.seedList[rows.length];
      check(wasm.rl_learning_run(...learningArgs({ ...config, seed })), wasm);
      const s = learningSnapshot(wasm, config.algorithm);
      row = { seed, values: s.values, valueCounts: s.valueCounts, decisions: s.decisions,
        completed: s.completed, truncated: s.truncated, mae: wasm.rl_learning_mae() };
    } else {
      const seed = job.evalSeeds[rows.length];
      check(wasm.rl_control_eval_episode(seed, config.evalHorizon, config.evalStartLevel), wasm);
      const s = i => wasm.rl_control_eval_stat(i);
      row = { seed, steps: s(0), totalReward: s(1), discountedReturn: s(2), terminated: Boolean(s(3)), truncated: Boolean(s(4)) };
    }
    rows.push(row);
    const meta = { backend: BACKEND, engineVersion: ENERGY, config };
    send(prefix + 'Progress', runId, { ...meta, completed: rows.length, trials: job.total, row });
    if (rows.length === job.total) {
      const summary = floatSummary(wasm, rows.map(r => prefix === 'learningCompare' ? r.mae : r.discountedReturn));
      const fitted = prefix === 'learningEvaluation' ? { training: job.training, policy: job.policyMap,
        trainSeeds: job.trainSeeds, evalSeeds: job.evalSeeds } : {};
      send(prefix + 'Complete', runId, { ...meta, ...fitted, rows, summary });
      repeatJob = null;
    } else scheduleRepeat(job);
  } catch (error) { repeatJob = null; sendError(runId, error); }
}


/* Stochastic detour control: every chosen cell is updated by executing the
 * supplied bounded WASM expression. Reference target and actual result are
 * distinct evidence, even when the source intentionally changes the update. */
const DETOUR = 'detour-route-v1';
const ROOM_REWARDS = new Map([['proxy',0],['sparse',1],['dense',2],['shaped',3]]);
const TAB_ALGORITHMS = new Map([['sarsa',0],['q-learning',1]]);
const TAB_POLICIES = new Map([['learned',0],['forward',1],['detour',2]]);
const TAB_DEFAULT = algorithm => 'q + alpha * (reward + gamma * ' + (algorithm === 'sarsa' ? 'nextPolicy' : 'nextMax') + ' - q)';
function requireCross(p) {
  if (![0,0.25,0.5,0.75,1].includes(p)) throw new Error('Crossing probability must be 0, 0.25, 0.5, 0.75 or 1.');
}
function requireSource(source) {
  if (typeof source !== 'string' || source.length < 1 || source.length > 256 ||
      /[^\x09\x0a\x0d\x20-\x7e]/u.test(source)) throw new Error('Update expression requires 1–256 ASCII characters.');
}
function prepareQ(wasm,source) {
  const bytes = new TextEncoder().encode(source);
  new Uint8Array(wasm.memory.buffer,wasm.rl_source_ptr(),bytes.length).set(bytes);
  check(wasm.rl_q_prepare_source(bytes.length),wasm);
}
function tabConfig(message) {
  const {algorithm,seed,episodes,horizon,gamma=0.9,alpha=0.5,epsilon=0.4,crossProbability=0.75} = message;
  const source = message.source ?? TAB_DEFAULT(algorithm);
  if (!TAB_ALGORITHMS.has(algorithm)) throw new Error('Unknown tabular algorithm.');
  requireSeed(seed);requireBudget(episodes,'Episodes');requireBudget(horizon,'Decisions per episode');
  requireUnit(gamma,'Discount');requireUnit(alpha,'Learning rate');requireUnit(epsilon,'Epsilon');
  requireCross(crossProbability);requireSource(source);
  return {environment:DETOUR,algorithm,seed,episodes,horizon,gamma,alpha,epsilon,crossProbability,source};
}
function tabArgs(c) {
  return [TAB_ALGORITHMS.get(c.algorithm),c.seed,c.episodes,c.horizon,c.crossProbability*4,c.gamma,c.alpha,c.epsilon];
}
const routeMatrix = getter => [[getter(0,0),getter(0,1)],[getter(1,0),getter(1,1)],[getter(2,0),null],[null,null]];
const routePolicy = getter => [getter(0),getter(1),getter(2),null];
function tabSnapshot(wasm) {
  const stat = i => wasm.rl_tabular_stat(i);
  return {qValues:routeMatrix(wasm.rl_tabular_q),qCounts:routeMatrix(wasm.rl_tabular_count),
    policy:routePolicy(wasm.rl_tabular_policy),episode:stat(0),episodeStep:stat(1),state:stat(2),
    completed:stat(3),truncated:stat(4),decisions:stat(5),episodesFinished:stat(6),done:Boolean(stat(7))};
}
function curveRow(wasm,i) {
  const r = f => wasm.rl_tabular_curve(i,f);
  return {episode:r(0),seed:r(1),decisions:r(2),steps:r(3),totalReward:r(4),
    discountedReturn:r(5),terminated:Boolean(r(6)),truncated:Boolean(r(7))};
}
async function initTabular(message) {
  const token = newJob();
  try {
    const config = tabConfig(message);
    const wasm = await loadEngine();
    if (token !== generation) return;
    prepareQ(wasm,config.source);
    check(wasm.rl_tabular_reset(...tabArgs(config)),wasm);
    active = {kind:'tabular',runId:message.runId,config,wasm};
    send('tabularReady',message.runId,{backend:BACKEND,engineVersion:DETOUR,config,snapshot:tabSnapshot(wasm)});
  } catch(error) {if(token===generation)sendError(message.runId,error);}
}
function tabularStep(message) {
  if(!active||active.kind!=='tabular'||active.runId!==message.runId)return;
  const {wasm,config}=active;
  try {
    check(wasm.rl_tabular_step(),wasm);
    const snapshot=tabSnapshot(wasm), t=i=>wasm.rl_tabular_transition(i),u=i=>wasm.rl_tabular_update(i);
    const reason = n => n<0?null:n?'epsilon-explore':'epsilon-exploit';
    const transition={episode:snapshot.episode,episodeSeed:wasm.rl_tabular_episode_seed()>>>0,step:snapshot.episodeStep,
      state:t(0),action:t(1),reward:t(2),nextState:t(3),terminated:Boolean(t(4)),truncated:Boolean(t(5)),
      reason:reason(t(6)),nextAction:nullable(t(7)),nextReason:reason(t(8)),
      nextActionStatus:t(4)?'none':t(5)?'cutoff-proposal':'scheduled'};
    const nextQValues=transition.terminated?[null,null]:[wasm.rl_tabular_next_q(0),
      transition.nextState===2?null:wasm.rl_tabular_next_q(1)];
    const update={state:transition.state,action:transition.action,qBefore:u(0),alpha:u(1),gamma:u(2),reward:u(3),
      nextQValues,nextPolicy:u(4),nextMax:u(5),terminated:transition.terminated,truncated:transition.truncated,
      target:u(6),tdError:u(7),referenceNewValue:u(8),newValue:u(9),countBefore:u(10),countAfter:u(11)};
    const episodeResult=transition.terminated||transition.truncated?curveRow(wasm,wasm.rl_tabular_curve_count()-1):null;
    send('tabularTrace',message.runId,{backend:BACKEND,engineVersion:DETOUR,transition,update,snapshot,episodeResult});
  } catch(error) {sendError(message.runId,error);}
}
async function tabularFixture(message) {
  const token = newJob();
  try {
    const {source,inputs}=message;
    requireSource(source);
    if (!inputs||typeof inputs!=='object') throw new Error('Supply numeric fixture inputs.');
    const {q,reward,alpha,gamma,nextMax,nextPolicy,terminated,truncated}=inputs;
    if (![q,reward,alpha,gamma,nextMax,nextPolicy].every(v=>typeof v==='number'&&Number.isFinite(v)) ||
        ![0,1].includes(terminated)||![0,1].includes(truncated)) throw new Error('Supply finite numeric inputs and flags 0/1.');
    const wasm=await loadEngine();
    if(token!==generation)return;
    prepareQ(wasm,source);
    check(wasm.rl_q_eval(q,reward,alpha,gamma,nextMax,nextPolicy,terminated,truncated),wasm);
    send('tabularFixtureResult',message.runId,{backend:BACKEND,engineVersion:DETOUR,source,
      inputs:{q,reward,alpha,gamma,nextMax,nextPolicy,terminated,truncated},result:wasm.rl_q_result()});
  } catch(error){if(token===generation)sendError(message.runId,error);}
}
async function evaluateTabular(message) {
  const token=newJob();
  try {
    const {policy,trainSeed,trainEpisodes,trainHorizon,evalSeed,evalEpisodes,evalHorizon}=message;
    if(!TAB_POLICIES.has(policy))throw new Error('Choose Learned, Forward or Detour policy.');
    const c=tabConfig({...message,seed:trainSeed,episodes:trainEpisodes,horizon:trainHorizon});
    const evalCrossProbability=message.evalCrossProbability??c.crossProbability;
    requireCross(evalCrossProbability);requireSeed(evalSeed);requireBudget(evalEpisodes,'Evaluation episodes',2);
    requireBudget(evalHorizon,'Evaluation decisions per episode');
    if(trainSeed===evalSeed)throw new Error('Training and evaluation base seeds must differ.');
    const {seed:_seed,episodes:_episodes,horizon:_horizon,...common}=c;
    const config={...common,policy,trainSeed,trainEpisodes,trainHorizon,evalSeed,evalEpisodes,evalHorizon,evalCrossProbability};
    const job={kind:'tabularEvaluation',runId:message.runId,config,rows:[],paused:false,wasm:null,total:evalEpisodes};
    repeatJob=job;
    const wasm=await loadEngine();
    if(token!==generation)return;
    const trainSeeds=Array.from({length:trainEpisodes},(_,i)=>wasm.rl_repeat_seed(trainSeed,i)>>>0);
    const evalSeeds=Array.from({length:evalEpisodes},(_,i)=>wasm.rl_repeat_seed(evalSeed,i)>>>0);
    const trainingSet=new Set([trainSeed,...trainSeeds]);
    if(evalSeeds.some(seed=>trainingSet.has(seed)))throw new Error('Generated training and evaluation seeds overlap. Choose a different evaluation base seed.');
    if(policy==='learned')prepareQ(wasm,config.source);
    check(wasm.rl_tabular_fit(TAB_POLICIES.get(policy),...tabArgs(c)),wasm);
    const policyMap=routePolicy(wasm.rl_tabular_fit_policy);
    const training=policy==='learned'?{qValues:routeMatrix(wasm.rl_tabular_fit_q),qCounts:routeMatrix(wasm.rl_tabular_fit_count),
      policy:policyMap,completed:wasm.rl_tabular_stat(3),truncated:wasm.rl_tabular_stat(4),decisions:wasm.rl_tabular_stat(5),
      curve:Array.from({length:wasm.rl_tabular_curve_count()},(_,i)=>curveRow(wasm,i))}:null;
    Object.assign(job,{wasm,trainSeeds,evalSeeds,policyMap,training});
    send('tabularEvaluationReady',message.runId,{backend:BACKEND,engineVersion:DETOUR,config,training,policy:policyMap,trainSeeds,evalSeeds});
    scheduleRepeat(job);
  }catch(error){if(token===generation){repeatJob=null;sendError(message.runId,error);}}
}
function advanceTabularJob(job){
  const {wasm,config,rows,runId}=job;
  try{
    const seed=job.evalSeeds[rows.length];
    check(wasm.rl_tabular_eval(seed,config.evalHorizon,config.evalCrossProbability*4),wasm);
    const s=i=>wasm.rl_tabular_eval_stat(i);
    const row={seed,steps:s(0),totalReward:s(1),discountedReturn:s(2),terminated:Boolean(s(3)),truncated:Boolean(s(4))};
    rows.push(row);
    const meta={backend:BACKEND,engineVersion:DETOUR,config};
    send('tabularEvaluationProgress',runId,{...meta,completed:rows.length,trials:job.total,row});
    if(rows.length===job.total){
      send('tabularEvaluationComplete',runId,{...meta,training:job.training,policy:job.policyMap,
        trainSeeds:job.trainSeeds,evalSeeds:job.evalSeeds,rows,summary:floatSummary(wasm,rows.map(r=>r.discountedReturn))});
      repeatJob=null;
    }else scheduleRepeat(job);
  }catch(error){repeatJob=null;sendError(runId,error);}
}

self.addEventListener('message', ({ data }) => {
  if (!data || !['string', 'number'].includes(typeof data.runId)) return;
  if (data.type === 'init') void initialize(data);
  else if (data.type === 'step') step(data);
  else if (data.type === 'calculateReturns') void calculateReturns(data);
  else if (data.type === 'repeat') void repeat(data);
  else if (data.type === 'evaluateContext') void evaluateContext(data);
  else if (data.type === 'initTabular') void initTabular(data);
  else if (data.type === 'tabularStep') tabularStep(data);
  else if (data.type === 'tabularFixture') void tabularFixture(data);
  else if (data.type === 'evaluateTabular') void evaluateTabular(data);
  else if (data.type === 'pauseTabularEvaluation') controlRepeat(data,true,'tabularEvaluation');
  else if (data.type === 'resumeTabularEvaluation') controlRepeat(data,false,'tabularEvaluation');
  else if (data.type === 'initPlan') void initPlan(data);
  else if (data.type === 'planStep') planStep(data);
  else if (data.type === 'initLearning') void initLearning(data);
  else if (data.type === 'learningStep') learningStep(data);
  else if (data.type === 'compareLearning') void compareLearning(data);
  else if (data.type === 'evaluateLearning') void evaluateLearning(data);
  else if (data.type === 'pauseLearningCompare') controlRepeat(data, true, 'learningCompare');
  else if (data.type === 'resumeLearningCompare') controlRepeat(data, false, 'learningCompare');
  else if (data.type === 'pauseLearningEvaluation') controlRepeat(data, true, 'learningEvaluation');
  else if (data.type === 'resumeLearningEvaluation') controlRepeat(data, false, 'learningEvaluation');
  else if (data.type === 'pauseRepeat') controlRepeat(data, true, 'repeat');
  else if (data.type === 'resumeRepeat') controlRepeat(data, false, 'repeat');
  else if (data.type === 'pauseEvaluation') controlRepeat(data, true, 'evaluation');
  else if (data.type === 'resumeEvaluation') controlRepeat(data, false, 'evaluation');
});
