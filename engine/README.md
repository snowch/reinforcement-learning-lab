# Reinforcement learning engine

Original teaching models, written in freestanding C11. The worker loads the
locally built WebAssembly module with no host imports. The same C source is
compiled as a native executable for numerical parity tests. Neither the C
source nor the browser artefact carries a newly chosen project licence; the
repository owner's licence decision remains open.

## Build, test, inspect and export

On x86-64 Linux (the qualified build host), with Node 22+ and a native C11
compiler `cc`:

```sh
npm ci --prefix engine --ignore-scripts
npm --prefix engine run build
npm --prefix engine test
```

The build output is `engine/engine.wasm`; the site's static build places it
beside `web/worker.mjs`. The worker instantiates the WASM bytes and reads actual
engine snapshots; there is no alternative JS simulation fallback. The toolchain
does not ship to the browser. If the module cannot load, the activity cannot run
and shows an error.

For a native replay of the editable example:

```sh
cc -std=c11 -O2 -ffp-contract=off engine/study.c engine/bandit.c engine/mdp.c engine/control.c engine/native.c -o /tmp/rl-study
/tmp/rl-study 1 8 4 'steps % 2'
/tmp/rl-study 1 8 4 '0'
```

Arguments are seed, decision horizon, mode (0 manual, 1 fixed, 2 random,
3 learner, 4 expression), and expression for mode 4 or string of `0`/`1`
actions (at most the horizon length) for mode 0. The last argument is unused in
other modes but still supplied (empty string). A fifth argument selects the
environment: 0 = Study (default), 1 = Delivery, 2 = Battery. The output is JSON
lines, starting with the initial observation, followed by one observation per
real step until terminal, cut-off, or the end of a partial manual trace. These
files plus the expression/config and actions from a run manifest are sufficient
to reproduce the model independently of the web UI.

Other native examples:

```sh
/tmp/rl-study 1 4 0 '0100' 1   # Delivery with a detour
/tmp/rl-study 1 2 0 '10' 2     # Battery, charge then send
/tmp/rl-study --returns 0.5 '-1,4'
/tmp/rl-study --repeat 0 1 4 1 5   # ENV BASE_SEED HORIZON MODE TRIALS
/tmp/rl-study --bandit 3 16 5 0 0 0.2 '00110'
/tmp/rl-study --bandit 3 16 8 9 0 0.2 ''
/tmp/rl-study --repeat-bandit 4 1 40 9 1 0.2 4
/tmp/rl-study --ucb 35 9 99
/tmp/rl-study --context 16 8 0 0.2 '01011001'
/tmp/rl-study --repeat-context 1 40 11 0.2 4
/tmp/rl-study --evaluate-context 16 40 11 0.2 1 40 4
/tmp/rl-study --energy 9 3 1 4 0 '011'
/tmp/rl-study --plan 0 2 0.5 0 1
/tmp/rl-study --plan 1 2 0.5 0 1
/tmp/rl-study --learn 0 9 1 100 1 2 0.5 0.5 0.2
/tmp/rl-study --learn 2 9 2 2 1 2 0.5 0.5 0.2
/tmp/rl-study --control-eval 0 9 40 100 1 2 0.5 0.2 42 4 100 2
/tmp/rl-study --detour 16 3 3 1 ''
/tmp/rl-study --fixture 'q+alpha*(reward+gamma*nextMax-q)' .5 -1 .5 .9 3 1 0 0
/tmp/rl-study --tabular 1 16 5 3 3 .9 .5 .4 'q+alpha*(reward+gamma*nextMax-q)'
/tmp/rl-study --tabular-eval 0 1 16 5 3 3 .9 .5 .4 'q+alpha*(reward+gamma*nextMax-q)' 42 4 3 2
/tmp/rl-study --room 1 4 3 3 0 0 0 .5 1 14 ''
/tmp/rl-study --real-returns .5 '2,2,1.5,-.5'
```

For `--bandit`, arguments are ENV SEED HORIZON MODE DRIFT EPSILON ACTIONS;
for `--repeat-bandit`, arguments are ENV BASE_SEED HORIZON MODE DRIFT EPSILON
TRIALS. Environments: 3 = bandit-study-v1, 4 = bandit-device-v1. Mode 0 =
manual, 1 = fixed, 5 = uniform, 6 = greedy, 7 = epsilon-greedy, 8 =
optimistic, 9 = UCB. DRIFT is 0 for stationary and 1 for device drift.
EPSILON is a number 0–1 (used in epsilon-greedy), ACTIONS is the sequence
of selected actions for manual mode (otherwise empty string). `--ucb`
accepts COUNT SUCCESSES COMPLETED and returns the same C score calculation
used in the policy. Replay preserves actual zero/negative reward fields,
and bandit observations mark an unobserved mean and unavailable score as
JSON null.

For `--context`, arguments are SEED HORIZON MODE EPSILON ACTIONS.
For `--repeat-context`, use BASE_SEED HORIZON MODE EPSILON TRIALS.
For `--evaluate-context`, use TRAIN_SEED TRAIN_HORIZON MODE EPSILON
EVAL_BASE EVAL_HORIZON TRIALS. Context modes are 0 Manual, 1 Fixed,
5 Uniform, 10 Pooled epsilon-greedy, 11 Contextual epsilon-greedy.
Context replay includes the prepared observation before any action and
one subsequent snapshot per actual decision; final context is null.
Evaluation outputs a separate training/fitted-policy record, followed by
raw held-out evaluation rows and the summary. The baseline modes produce
a null training snapshot. These commands reproduce the synthetic models,
not any real personal study records.

For the energy MDP, the native commands are:

- `--energy SEED HORIZON START QUARTER MODE ACTIONS`: actual sampled
  trajectory, mode 0 Manual, 1 Serve whenever possible, 2 Random,
  12 Harvest at 1 / Serve at 2. QUARTER is the integer 0–4 representing
  the harvest success probability divided by four. START is level 1 or 2.
- `--plan ALGORITHM QUARTER GAMMA INITIAL1 INITIAL2`: all actual sweeps,
  algorithm 0 value iteration / 1 policy iteration; initial actions are
  0 Harvest / 1 Serve (PI only).
- `--learn ALGORITHM SEED EPISODES HORIZON START QUARTER GAMMA ALPHA EPSILON`:
  algorithm 0 MC first-visit, 1 MC every-visit, 2 TD(0), 3 MC control.
  Outputs initial state and per-transition updates/trajectory/oracle.
  To reproduce prediction comparisons, execute this command for each
  declared seed and inspect final MAE.
- `--control-eval POLICY TRAIN_SEED TRAIN_EPISODES TRAIN_HORIZON START QUARTER GAMMA EPSILON EVAL_BASE EVAL_EPISODES EVAL_HORIZON EVAL_START`:
  policy 0 learned frozen, 1 fixed Serve, 2 Harvest-at-1 / Serve-at-2.
  Evaluated seed list and fitting snapshot appear before raw held-out
  episodes and summary.

For Chapters 7–8 the additional native commands are:

- `--detour SEED HORIZON QUARTER MODE ACTIONS`: route sample. QUARTER
  represents crossing probability / 4. Modes 0 Manual, 1 always Forward,
  2 uniform random legal, 13 Detour at Depot then Forward.
- `--fixture SOURCE Q REWARD ALPHA GAMMA NEXT_MAX NEXT_POLICY TERM TRUNC`:
  execute the bounded numeric expression with the provided inputs, not a
  simulation. TERM and TRUNC are numeric flags (0/1).
- `--tabular ALGORITHM SEED EPISODES HORIZON QUARTER GAMMA ALPHA EPSILON SOURCE`:
  algorithm 0 SARSA / 1 Q-learning reference, bounded source executes
  on every chosen-cell update. Outputs initial Q and actual per-step trace.
- `--tabular-eval POLICY ALGORITHM TRAIN_SEED TRAIN_EPISODES TRAIN_HORIZON QUARTER GAMMA ALPHA EPSILON SOURCE EVAL_BASE EVAL_EPISODES EVAL_HORIZON EVAL_QUARTER`:
  policy 0 learned frozen, 1 always Forward, 2 Detour at Depot. Output
  contains actual fitting data and episode curve (null for baselines),
  seed lists, raw held-out outcomes and discounted-return summary.
- `--room SEED HORIZON MOISTURE ENERGY COARSE GUARD REWARD_MODE PENALTY GAMMA MODE ACTIONS`:
  moisture/energy 0–3; COARSE/GUARD 0/1; reward mode 0 proxy, 1 sparse,
  2 dense, 3 shaped sparse; mode 0 Manual, 2 uniform legal, 14 aggressive,
  15 threshold (full observation only), 16 Wait.
- `--real-returns GAMMA REWARD_CSV`: genuine calculation over supplied
  real-valued rewards, not a new rollout. This is the extended return
  path for detour-route and moisture-token rewards.

## Study model contract (study-v1)

- One time step is one simulated choice of study activity. Time steps are
  counts, **not** clock minutes or real-life recall intervals.
- Actions: 0 = Recall (attempt to retrieve an idea), 1 = Reread (review it).
  Both are available at every decision before the horizon is reached.
- Reward is exactly 1 for generated success or 0 otherwise. The artificial
  reward probabilities are 3/4 and 1/4 respectively, stationary and independent
  of past action choices given a fresh draw. These are model assumptions,
  not measurements of how real people learn.
- Observation: completed decision count, last reward (-1 at reset represents
  no feedback yet), two observed action counts/means, sum of rewards. An
  untried action's internal arithmetic mean is stored as 0 with count=0;
  this is a placeholder, not an estimate of that action's success probability.
  The policy cannot see the future random state or unchosen reward.
- Each transition uses exactly one new environment random draw, increments
  the selected action's count and success sum, records reward and action,
  and increments the decision counter. The unchosen action is unchanged.
- `terminated` is always false: there is no task-defined success/failure
  terminal state. `truncated` is true after the final permitted decision.
  Horizon is 1–100. Further steps are rejected without changing state.
- The objective for the short activity is to maximise the sum of synthetic
  success indicators within the fixed horizon. There is no separate training
  or evaluation in this introductory single interaction. Descriptive means
  always update to summarise observed feedback, but only `learner` mode uses
  them in its adaptive decision rule. This is a simple decision-bandit
  example, not a sequential control problem with action-dependent future
  environment state.
- Policy modes: manual uses the chosen action; fixed always chooses 0;
  random uses the high bit of a policy draw; learner tries each unobserved
  action in order 0 then 1, then chooses the largest observed sample mean
  (ties choose 0); code chooses the action by running the specified expression.

The reproducibility generator is an unsigned 32-bit linear congruential
generator:

```
next = (1664525 * current + 1013904223) mod 2^32
```

The environment initializes its stream from the seed; its reward is 1 if the
new unsigned state is less than `0xc0000000` for action 0 or less than
`0x40000000` for action 1. The random policy has a distinct state initialized
to seed XOR `0x9e3779b9` and consumes one draw only for each random policy
decision. Thus policy draws do not shift the environment draw sequence.
This generator is suitable for this deterministic teaching fixture, not
cryptography or a claim of statistical independence: nearby seeds have
strongly correlated first draws. The repeated-experiment helper below uses
mixed starting seeds to reduce this nearby-seed limitation without changing
study-v1's original individual-run fixtures. Do not extrapolate a short run
or a small deterministic repeat sample to real performance.

## Delivery model contract (delivery-v1)

A delivery agent is represented by its position on a small route:
Depot (0) — Junction (1) — Customer (2). The initial position is Depot.
One decision is one movement attempt. The environment transition is
deterministic; only a Random policy introduces stochastic decisions.

- Action 0, Move toward customer: advance position by one.
- Action 1, Move toward depot: retreat by one, staying at Depot if already
  there. A blocked movement is still an attempt, with the normal cost.
- Reward is -1 for each movement attempt (an abstract effort point).
  Entering Customer yields an extra +5 delivery bonus, for a net +4.
  The task ends naturally at Customer (`terminated=true`), with the
  final transition's reward included.
- The decision horizon 1–100 is a separate limit; reaching it before
  Customer sets `truncated=true`. Reaching Customer on the last allowed
  decision is still a natural termination, not truncation.
- Both movement requests are permitted before the endpoint, neither after it.
  The engine exposes `state.position`, the action mask, and flags showing
  a blocked move or a delivery. The position is the observed task state.
  The count and total feedback fields remain descriptive, not estimates
  of state values.
- Manual selects the action, Fixed always moves toward Customer (0),
  Random chooses by the high bit of the policy RNG (same stream rule as
  study-v1). No Learner or Code modes are provided for this sequential
  model yet; the study bandit rule is not a learned route policy.

For example, the direct route's reward sequence is [-1, +4], total 3;
a four-step detour [0,1,0,0] gives [-1,-1,-1,+4], total 1. These are
independently calculable **expected fixture results**, not imported
browser observations. Horizon 1 with action 0 gives reward -1 and ends
at Junction with truncation. A seed does not affect manual or fixed
deterministic routes.

## Battery model contract (battery-v1)

This is a two-opportunity fictional energy allocation simulation, not a
physical battery or sensor controller. It uses abstract energy units and
reward points. Initial battery energy = 1, capacity = 2. The opportunity
index (slot 0, 1; 2 after completion) and remaining energy determine the
available outcomes. No modeled leakage or harvest besides charging.

- Action 0, Request send: in slot 0, a successful send consumes 1 energy
  unit and earns +2 reward; in slot 1, it consumes 2 units and earns +5.
  A request with insufficient energy gives no send, no energy loss and
  zero reward. A request is still permitted; success is not guaranteed.
- Action 1, Charge: adds 1 unit if below capacity, adds 0 when full,
  and earns zero immediate reward. The state respects the hard capacity
  and never has negative energy. Each step satisfies
  next energy = previous energy + actual charge - actual energy used.
- Both actions are permitted before the endpoint. The state contains
  energy and opportunity index; transition information reports successful
  send, energy used, and actual charge. `terminated=true` after the second
  opportunity. A horizon of 1 truncates after the first opportunity.
  Terminal has priority at horizon 2.
- Modes are Manual, Fixed (always Request send) and Random, as for delivery.
  The model transition is deterministic.

Always send yields rewards [2,0], total 2. Charge then send yields [0,5],
total 5: the lower initial reward permits a larger later reward. These
are hand-calculated example fixtures, no real energy or delivery claims.

Delivery and battery snapshots share the study observation's decision count,
latest reward, total reward, per-action count and descriptive arithmetic mean.
They additionally report state and an explicit action mask. A real route
reward can be -1, so show “no feedback yet” only when the decision count is
zero, not merely when the latest reward equals -1.

## Retrospective returns calculation (returns-v1)

A distinct worker request calculates a discounted return from the live run's
recorded reward sequence. It does not replay, change the environment or
supply hypothetical future rewards. The C function accepts 1–100 integer
rewards from -1 to 5, and finite gamma (discount) in [0,1]. It produces
zero-based term indices, weights, contributions, undiscounted sum and the
discounted sum. Weight starts at 1 and is multiplied by gamma after each
reward; hence gamma=0 retains the first reward. The native CLI accepts the
same comma-separated trace as a demonstration. Reports should label this
as a mathematical calculation over recorded simulation results, not another
executed trajectory.

Example: delivery rewards [-1,4] give return 3 at gamma=1, 1 at gamma=0.5,
and -1 at gamma=0. [0,5] gives 2.5 at gamma=0.5 and 1.25 at gamma=0.25,
versus [2,0] which gives 2 for both discounts.

## Repeated experiments

In the original study, delivery and battery models repeat supports Fixed
and Random only; there is no learned policy or training/evaluation update
in those comparisons. The Chapter 3 bandit extensions additionally support
automatic adaptive policies as described below. Those are explicitly online
learning comparisons, not held-out or frozen-policy evaluations. Each trial resets the engine
with a declared seed and horizon, runs bounded transitions to completion,
and exports the exact seed, number of decisions, total reward and both stop
flags. The browser worker runs one trial per scheduled task, allowing pause
and resume between trials; cancellation terminates that worker. Partial
results are retained as partial and no complete-sample summary is produced.
A completed summary is calculated in WASM: sample count, arithmetic mean,
minimum and maximum of the observed totals. The trial count is 2–100 and
the per-trial decision horizon is 1–100.

For repeat only, trial seeds are computed as follows, using unsigned 32-bit
arithmetic and zero-based trial index:

```text
x = baseSeed + index * 0x9e3779b9
x = (x XOR (x >> 16)) * 0x85ebca6b
x = (x XOR (x >> 13)) * 0xc2b2ae35
seed = x XOR (x >> 16)
```

The mixer is the standard MurmurHash3 32-bit finalizer (fmix32) mathematical
formula, credited to the MurmurHash3 design by Austin Appleby; this is an
original small C implementation of that formula, not an external dependency.
The spaced/mixed starts reduce the problem of strongly correlated first
draws from consecutive LCG seeds. They do **not** prove trial independence,
uniformity conditional on a previous observation or justify a confidence
interval. Same base seed, trial count and version give the same seed list
across policies, and increasing count preserves the earlier list prefix.
Keep horizon and seed list fixed for comparable policies; this is a matched
simulated sample, not fresh independent evidence every time it is replayed.

Study Fixed mode has feedback uncertainty in the environment; a four-step
ideal model has expectation 4 × 0.75 = 3. Delivery's deterministic transition
has uncertainty only when policy is Random; this is different from an
uncertain environment outcome after an action has already been chosen.
For the ideal uniform random policy at Junction the immediate next-reward
expectation is (4 + -1)/2 = 1.5, not an actual possible one-step reward.
The deterministic mixed seeds base 1, first five:
1364076727, 2527132011, 314344336, 2535364964, 2041432039.
For study Fixed horizon 4 their analytically predicted totals are
[2,3,4,3,4], sample mean 3.2, range 2–4; for the first 4, mean 3.
This illustrates why finite sample mean need not be the expectation, or
move closer when more trials are added. Real execution is still required
to observe a run's results.

## Two-armed bandit models (Chapter 3)

These are new model versions, not changes to study-v1.

- `bandit-study-v1`: action 0 Recall from cue, action 1 Explain example.
  Artificial success probabilities are 1/4 and 3/4 respectively.
- `bandit-device-v1`: action 0 Compact preview, action 1 Full preview.
  Artificial success probabilities initially 3/4 and 1/4. The optional
  drift schedule changes them to 1/4 and 3/4 **after 20 completed choices**,
  so decision 20 has the initial rates and decision 21 the reversed rates.
  Stationary schedule keeps the initial rates throughout. No actual browser
  or device setting is changed by the model.
- One decision means one fictitious opportunity. Reward 1 means the chosen
  activity met the model's invented success criterion; 0 means it did not.
  Both actions are allowed until the 1–100 decision horizon, then no actions
  are allowed. The task does not have a natural endpoint; final transition
  is truncated, not terminated. Neither action changes the next decision's
  availability or probability schedule.
- Only the chosen action receives an update, with actual count and integer
  success sum. The observed sample mean is computed as sum/count, equivalent
  to the incremental update old mean + (reward - old mean)/new count. An
  unseen action's observed mean is Unknown (null in exported observations),
  not 0. Selection estimates can nevertheless use specified starting values.
  Sample standard deviation is calculated from the binary feedback:
  sqrt(n/(n-1) × mean × (1-mean)), with null for n<2; it describes the
  spread of observed rewards, not a confidence interval or a guarantee of
  uncertainty about the unknown true rate.

### Policy choices and pre-action evidence

The pure selector in `bandit.c` receives counts, successes, mode, epsilon and
policy randomness. It cannot access true model probabilities, raw reward RNG,
the future drift schedule or unchosen rewards. The model uses the policy's
choice **after** selection. The runtime saves the decision reason and any
actual pre-action selection estimates, bonuses and scores in the transition;
the observation and next observation show the real counts and means before
and after the feedback. Unused values are null, not invented zeros.

| Mode | Rule |
| --- | --- |
| Manual | User's selected action. |
| Fixed | Always action 0; no adaptation. |
| Uniform | Select either action with equal probability in the ideal model. |
| Greedy | Choose highest sample mean, initial selection estimate 0 for unseen arms, ties arm 0. |
| Epsilon-greedy | With probability epsilon, choose uniformly over both actions; otherwise greedy. The exploration branch may select the greedy action. |
| Optimistic | Unseen selection estimate 1.1 exceeds every possible actual reward. After an observation, use actual sample mean. |
| UCB | Choose each unseen arm in index order; once both are seen, highest mean + sqrt(2 ln(t)/n). |

All maximum-score ties choose arm 0. Epsilon is finite in [0,1], default 0.2.
At 0 all decisions use the greedy branch. At 1 all decisions use the random
branch and reproduce Uniform actions/rewards under the same seed. In this
nonnegative binary model, greedy's zero initialization and tie choice
actually imply it *always* stays with arm 0, even if feedback is zero. This
construction is a deliberately limited comparison rule, not a claim that
all greedy implementations behave this way. Optimistic initialization is
not a fake sampled reward and need not keep exploring once both actions
are seen; it can also commit to a worse arm.

In UCB, t = the number of completed choices **before** the next selection,
and n = observations of the candidate arm. Unseen arms are handled first,
so no division by zero or log(0). Bonuses/scores are null during cold start.
When both arms have observations the scores are genuine numeric calculations;
a lower-mean arm may have a higher score because it has fewer observations.
The bonus is the specified exploration heuristic, not a measured reward or
coverage guarantee. In drift, cumulative averages mix older and newer
feedback; the usual stationary bandit interpretation does not establish
a guarantee for changing probabilities.

To keep the freestanding module small, the bounded C math uses natural log
range reduction into [1,2) and the 16-term series
ln(x) = 2(y + y³/3 + ... + y³¹/31), y=(x−1)/(x+1), plus multiples of ln2.
Square roots use 16 iterations of Newton's update, starting at max(1,x).
The relevant arguments are bounded by the 100-decision horizon. Tests
compare UCB to independent standard-library log/sqrt calculations within
1e-12 across the supported counts/time range, including a close-score case.
These routines do not claim arbitrary-domain transcendental precision.

### Separate reproducible random streams

Legacy models retain their previous LCG traces. The new bandits initialize
separate unsigned 32-bit states from the seed:

```text
rewardState = fmix32(seed XOR 0xa341316c)
policyState = fmix32(seed XOR 0xc8013ea4)
draw(state): state += 0x9e3779b9; return fmix32(state)
```

All arithmetic is modulo 2^32; fmix32 is the integer mixer already described
under Repeated experiments. Every actual decision draws exactly two policy
values (first divided by 2^32 for epsilon branch, second's high bit for the
uniform action), even when a mode does not use them, then one reward-stream
value for the chosen action's threshold (0x40000000 for 1/4, 0xc0000000
for 3/4). Thus exploration cannot shift the underlying reward draw sequence,
and executing the same action history manually with the same seed replays
the same feedback. The mixer spreads nearby starts; separate states and
fixed draw order are reproducibility controls, not proof of statistically
independent samples. Paired comparisons deliberately reuse the same reward
draw sequence across policies. No alternative action's sampled outcome is
computed or reported.

### Teaching oracle and repeat comparisons

Only after an action is selected, an oracle record supplies the current
model probabilities and regime and the expected opportunity loss:
max(p0,p1) - p(selected), 0 or 0.5 here. C accumulates exact half-point
units, exposed as cumulative expected regret; this is model-based
*pseudo-regret*, not a sample of the unchosen outcome and not “best observed
total minus my total”. Oracle rates/regret are separate from observations
and never supplied to the policy. Real personal logs without known rates
cannot supply this ground truth.

Repeated trials use the existing zero-based mixed seed list and same
bounded horizon/trial count for each compared automatic mode. All choices
within a trial count toward online learning; each trial resets statistics
and streams. Raw rows record seed, actual reward total, actual decisions,
end flags, expected regret and chosen-action counts, with first 20 versus
later counts/rewards (also meaningful as a matched time split in stationary
controls). Reward and regret each have a WASM-calculated sample mean and
min/max; regret calculations sum integer half-point units. Compare only
under a declared equal budget and seed list, and inspect raw outcomes rather
than require a preferred algorithm to win. This is not frozen-policy
evaluation, generalisation or a confidence interval.

Hand fixtures (predictions to verify, not fabricated browser observations):
seed 16, study manual actions [0,0,1,1,0] produce rewards [1,0,1,1,1],
final counts [3,2], means [2/3,1], expected regret 1.5. UCB seed 16's
seventh choice has pre-counts [2,4], means [0.5,0.75], scores approximately
[1.8385661990,1.6965092364], choosing lower-mean arm 0 because of its bonus.
Device Fixed action 0 over 40 choices has regret 0 in stationary mode and
10 with drift. Base seed 1, device UCB drift, four 40-choice trials yield
reward/regret pairs [(23,6),(28,5.5),(29,3.5),(23,4.5)]. Independent
native/WASM and browser checks verify actual results against fixtures.

## Contextual study bandit (context-study-v1, Chapter 4)

The observation before a choice includes a context: New topic (0) or
Practised topic (1). The two approved synthetic actions are Recall from
cue (0) and Explain example (1). Each opportunity produces binary success
feedback for only the selected action. The crossing model assumptions are:

| Context | Recall | Explain |
| --- | ---: | ---: |
| New topic | 0.25 | 0.75 |
| Practised topic | 0.75 | 0.25 |

These are invented teaching numbers, not measured estimates of human
learning. Both actions are allowed for each of the 1–100 available
opportunities. The context and reward distribution of a later opportunity
are unaffected by earlier actions: this is a contextual bandit, not
sequential state-control. A uniform ideal context mix has mathematical
fixed-action expected reward 0.5 per decision; the context-aware oracle
would have expected reward 0.75. Neither is a guarantee for a finite run.

### Preparation, streams and scoped estimates

The context stream is initialized as
`contextState = fmix32(seed XOR 0x7e95761e)`, using the same unsigned
+weyl/mix draw as the new bandits. Its high bit selects the next context.
Reset prepares the first context with **no executed decision**. The engine
draws one context for every available choice, prepares the next after each
nonfinal decision, and reports no current context (null) at cutoff.
Rendering/snapshot reads do not consume draws. The separate reward and
policy stream domains and fixed draw schedule match Chapter 3. For a
given seed, context sequences match across policies; context and reward
draw order never depends on policy choices. This is a reproducible model
with separately seeded streams, not proof of statistical independence.

The actual selected context/action cell alone receives one observation.
The engine retains the 2×2 count and success matrix even for context-blind
policies, as descriptive statistics from the same actual events. Pooled
action counts/sums equal the aggregate across both contexts; they are not
additional observations. Means are null for unobserved cells, sample SD
null for fewer than two observations, otherwise the binary sample-SD
formula described above.

Manual chooses the learner's selected action, Fixed always chooses Recall
(action 0), Uniform chooses based on the policy's uniform draw.
Pooled epsilon-greedy has **one** action-estimate pair, computed from
the pooled counts/sums. Its pure selector is never passed the current
context. Contextual epsilon-greedy instead receives the current context's
observed count/sum pair. Both adaptive modes use the same initialization
rule in their respective scopes: choose the lowest-index unseen action
first. Until both actions have a real observation in that scope, the
decision reason is cold-start and no computed selection scores are claimed.
After initialization, the usual epsilon branch chooses uniformly over
the two actions with probability epsilon, otherwise the larger observed
mean (tie action 0). Epsilon=0 still enforces the initial unseen visits,
and epsilon=1 becomes uniform only after initialization. Contextual
learning may need more initial observations because it estimates more
cells, so neither adaptive rule is guaranteed to win a short run.

The trace identifies the selection scope (none, pooled or context),
actual pre-action estimates, reason, context before action, chosen reward,
and resulting matrix; the current context in the next observation is the
one for the **next** choice, not the completed choice. The teaching oracle
separately records current-context probabilities, regret increment and
cumulative expected opportunity loss. The policy never receives rates,
future contexts or unchosen outcomes. No oracle or regret is computed
for real personal study records.

### Online repeats versus frozen held-out evaluation

Online repeats reset the policy and learn throughout each trial, as in
Chapter 3. The same base seed, horizon and trial count create matched seed
lists across modes. Raw rows include context/action counts and observed
success sums, total reward and oracle-based expected regret. WASM computes
means and ranges across raw outcome rows; they are descriptive samples, not
uncertainty intervals or proof of generalisation.

The separate frozen evaluation operation is different:

1. For either adaptive method, train **one** online run using the declared
   training seed and horizon with the configured epsilon. Copy its actual
   fitted counts and sums into a separate snapshot in the WASM core.
2. Derive the greedy action map from that frozen training data (for pooled,
   one action for both contexts; for contextual, one per context). Use
   selection estimate 0 for an unknown cell and break ties with action 0,
   explicitly a fallback decision, not observed feedback.
3. Generate the held-out seeds via the existing mixed seed list. Reject
   evaluation base equal to training seed or any actual held-out seed equal
   to the training seed. Select the list before fitting/evaluation. The
   held-out seeds are new scenarios in the **same model**, not proof on a
   new task distribution.
4. Evaluate on these seeds with equal evaluation horizon for each compared
   policy. No exploration or cold-start visits during this evaluation.
   Policy selection uses only the frozen action map; active counters and
   matrix describe actual evaluation feedback but do not alter the fitted
   snapshot or choices.
5. Fixed and Uniform are untrained baselines: no training decisions,
   reported training snapshot null. Fixed map is [0,0]; Uniform has no
   deterministic map. Keep declared training setup shared for comparison,
   but do not imply baselines received fitting data.

The worker sends the training snapshot/map, exact configuration and held-out
seed list before starting evaluation; raw trial rows and summaries retain
their distinct evidence origin. Pause occurs between trials; cancellation
terminates the evaluation worker. One training run (at most 100 decisions)
plus at most 100 held-out trials of at most 100 decisions are allowed.

Independent fixture (not a record of actual human activity): seed 16,
manual eight actions [0,1,0,1,1,0,0,1] encounter contexts
[1,0,1,1,0,0,1,1] and rewards [1,1,1,0,1,0,1,0]. Count matrix
[[1,2],[3,2]], success matrix [[0,2],[3,0]], total 5, expected regret 1.5.
For training seed 16, horizon 40, epsilon 0.2, contextual training yields
counts [[4,19],[16,1]], sums [[1,16],[15,0]], fitted map [1,0]. In four
held-out 40-decision trials (base seed 1), expected fixture reward totals
are [27,31,36,26] with zero expected regret. Pooled training counts
[[14,9],[12,5]], sums [[2,8],[11,0]], map [1,1], expected fixture
evaluation rewards [19,21,24,14]. These illustrate a specific constructed
model and seed setup, not a guaranteed policy ranking for personal study.

### Real personal tool boundary

The optional personal study tool records voluntary choices and feedback
locally, using its own versioned record store and descriptive numeric
calculations in the browser. Its user-entered names, dates and feedback
do not enter the synthetic worker or its WASM experiments. Do not
interpret its summaries as comparable with synthetic model rates,
expected regret, or held-out causal evidence.

## Tiny energy MDP (energy-mdp-v1, Chapters 5–6)

A fictional service is powered by a battery with abstract levels 0, 1 and
2; no real device is controlled. Natural terminal level 0 means there
are no more actions and no future model reward. Levels 1 and 2 allow
Harvest (0) and Serve (1). Serve always consumes one unit and earns two
service points. Harvest earns zero: with probability p it raises level
to 2 (capacity); otherwise a modeled idle loss decreases the level by
one. The model is intentionally small and does not represent electrical
physics or equipment safety. A weather-dependent real process might
need more observed state.

| Level | Action | Distribution of next level | Reward |
| --- | --- | --- | --- |
| 1 | Harvest | 2: p; 0: 1−p | 0 |
| 2 | Harvest | 2: p; 1: 1−p | 0 |
| 1 | Serve | 0: 1 | 2 |
| 2 | Serve | 1: 1 | 2 |

p is one of 0, 0.25, 0.5, 0.75, 1 (exact quarter thresholds in uint32);
gamma is finite in [0,0.95] for discounted planning/learning. Sampled
trajectories start at 1 or 2 and have a maximum decision count (1–100).
Natural terminal takes precedence if coincident with that cutoff. A
truncation is an external limit with a genuine nonterminal next state.
Finite observed return is not the stationary expected discounted
continuation. The simpler finite trajectory calculator in Chapter 2
can separately take gamma=1; the planning contraction here cannot.

### Known-model planning

`mdp.c` publishes actual probability rows, rewards, state-action masks
and weighted Bellman terms, not a separate hardcoded chart. For value
vector V, a legal candidate is sum over transitions of
p × (reward + gamma × V(next)), with continuation zero at terminal.
A legal Serve transition to terminal still includes its reward.

Value iteration starts from V=[0,0,0]. Each sweep uses the entire old
vector for every candidate, then writes the simultaneous maxima. Exact
equal candidates choose lower action index 0. A sweep's delta is
max |V_new−V_old|. Stop when delta≤1e−8 or after 1,000 sweeps;
a separate optimality residual recomputes max |max_a Q(s,a; V_new)−V_new(s)|.
A cap without tolerance is not convergence.

Policy iteration starts from explicit actions for the two nonterminal
levels (default Harvest at 1, Serve at 2). Evaluate that current policy
by solving its two simultaneous linear Bellman equations in `mdp.c`.
The two-by-two matrix has diagonal 1−gamma P(s|s,a), off-diagonal
−gamma P(next|s,a), and the right-hand side is the expected immediate
reward. Since gamma<1, this matrix is invertible. Then improve both
actions using the exact evaluated values. Display those values as
belonging to the **evaluated** policy, and the improved policy separately;
improvement has not yet evaluated the new policy. The evaluation residual
is the discrepancy in the current policy's equations, distinct from
the optimality residual for the greedy operator. Stop only when the
policy is unchanged and both residuals≤1e−8, or at 10 iterations.

Independent fixture p=.5, gamma=.5: V*=[0,2,3], optimal Serve at both.
VI from zero produces [0,2,2], [0,2,3], unchanged (deltas 2,1,0).
Policy H/S evaluates V1=4/7,V2=16/7, then improves to S/S; second
iteration evaluates [0,2,3] and stabilizes. p=1,gamma=.9 makes H/S
optimal with values V1=180/19,V2=200/19, an indefinitely cycling ideal
model with a finite discounted objective. A physical battery cannot
be inferred to have this behavior.

### Learning from actual experience

The sample interface shares the MDP transition implementation. Each
training episode uses a seed from `rl_repeat_seed(base, episodeIndex)`,
then separate reward/environment and policy states from the Chapter 3
domains and +weyl/mix generator. The environment consumes one draw
per transition, including deterministic Serve. Policy consumes two
draws per choice (branch u, uniform action). Fixed H/S prediction
trajectories match across MC and TD under the same seed, horizon and
start level. The learning algorithm sees only state, allowed action,
observed reward and next state/stop flags, not model probabilities or
the planning oracle. Oracle values for the fixed policy are available
through a separate read-only calculation and never used by updates.

- MC first-visit: wait for a naturally complete episode, calculate
  discounted returns backward, then update chronological first visit
  to each state with sample-average stepsize 1/n. MC every-visit updates
  every occurrence. The trace records each eligible index and actual
  return, old estimate, target, count and resulting mean.
- MC control: use epsilon-greedy behavior (initial Q=0, ties Harvest,
  exploration uniform over both permitted actions), and at each natural
  terminal update the first chronological visit of each state/action
  with its sampled return and sample-average stepsize. Updates occur
  after the episode, so behavior in it does not adapt mid-trajectory.
  Q estimates under evolving behavior are not guaranteed optimal.
- MC skips truncated episodes entirely: without the actual remaining
  rewards, full return-to-go is unknown, not zero. Count and report
  discarded episodes; complete-only selection can bias estimates.
  The default stochastic model with generous cutoff avoids most
  truncations, but p=1 H/S can never complete naturally, so all such
  episodes hit the cap and MC has no evidence to update.
- TD(0): update immediately with target reward + gamma × V(next) for
  genuine nonterminal next state, including truncated transitions;
  natural terminal has zero continuation. Apply alpha∈[0,1] to the
  error target−old estimate. Trace includes actual next estimate,
  target, error, alpha, previous/new value and count. alpha=0 counts
  eligible attempts but does not change the estimate.

The 1–100 episode budget and 1–100 decisions per episode bound work
and buffers, with Step/Run orchestration outside the engine. A worker
can terminate a run on cancellation. The exact oracle for prediction
H/S at p=.5,gamma=.5 is [0,4/7,16/7]. Error is mean absolute
difference for levels 1 and 2; the initialized zero estimate is
included even when no observed updates exist (counts distinguish it).
With no completed MC episodes, the initialized table is not empirical
evidence. Comparisons repeat actual learning for 2–10 distinct declared
base seeds, equal episode/horizon and other settings, showing raw
estimates/counts/decisions/discarded episodes and MAE summaries, not
independent confidence intervals or guaranteed method rankings.

Fixture base seed 9, initial level1, p=.5,gamma=.5: first episode
seed3262916883 has trajectory H success 0→level2, S +2→level1,
H failure0→terminal, observed returns [1,2,0]. First-visit V1=1,
every-visit V1=.5, both V2=2. TD alpha=.5 changes V2 to1 after
the second decision; next episode first H success targets .5 and V1=.25.
With horizon2 both first episodes truncate after S; TD final update
targets 2+.5×.25=2.125 and V2 becomes1.5625. MC has no eligible
completed return for those two episodes. These are independently
testable model predictions, not fabricated run evidence.

### Frozen MC-control evaluation

Train once under explicit budget/configuration (or choose the untrained
Serve or H/S baseline), freeze a separate Q/count snapshot and its
deterministic greedy map. Unvisited cells retain the initial estimate
0; this is not evidence of the action's value. Do not use exploration
or learning updates during evaluation. The evaluation worker creates
the complete distinct training and holdout mixed episode seed lists
before training; rejects equal base seeds or any generated holdout
seed overlapping a training seed/list. Each eval episode uses only
the immutable policy and its own local state/RNG, with a declared
evaluation initial level (1 or 2), horizon and identical list across
compared policies. Baselines have null fitted training data and
consume no training decisions. All raw evaluation rows record actual
reward, discounted finite return, steps and termination/cutoff; WASM
calculates mean/min/max discounted-return summary. A new initial
level may reveal a previously untested policy cell. These are held-out
seeds in the same synthetic model, not proof of out-of-distribution
or physical performance. Do not require learned policies to beat a
simple baseline.

## Stochastic detour route (detour-route-v1, Chapter 7)

A tiny original route with positions Depot 0, Junction 1, Sheltered detour
2, and Goal 3 (natural terminal). Forward=0 and Detour=1 are permitted at
Depot and Junction. Only Forward is allowed in Sheltered detour; Goal has
no actions. Invalid actions do not produce transitions, consume randomness,
or update a cell.

| State / action | Next state / reward |
| --- | --- |
| Depot / Forward | Junction / -1 |
| Depot / Detour | Sheltered detour / -2 |
| Junction / Forward | Goal / +4 with probability p; Sheltered detour / -3 otherwise |
| Junction / Detour | Sheltered detour / -2 |
| Sheltered detour / Forward | Goal / +4 |

The abstract reward points describe this fictional route, not real navigation
recommendations. Crossing p is an exact quarter choice 0, .25, .5, .75 or 1.
Gamma, alpha and epsilon are finite numbers in [0,1]. The route is acyclic,
so gamma=1 is allowed for finite route returns. Every sampled transition
consumes one environment draw, even when deterministic, for a stable paired
draw schedule. Each policy choice consumes two policy draws (branch and
uniform action); if only Forward is permitted the uniform draw maps to
Forward. The episode seed and stream conventions match Chapter 6. Generic
manual/fixed/random route trials use the declared seed directly; tabular
training uses the mixed episode seed list.

### Actual SARSA and Q-learning updates

Both tabular modes initialize Q to zero and count to zero, which is an
initial estimate, not an observation. The displayed state/action table uses
null for illegal and terminal cells. Epsilon-greedy behavior chooses a
uniform allowed action on the exploration branch (which can be the
greedy action), otherwise the maximum legal Q; ties choose lower index.
The actual current action is cached. For a nonterminal transition, sample
the next behavior choice once from the **pre-update** table, cache it and
execute that exact choice on the next transition in the episode. This also
makes the SARSA target visible: reward + gamma × Q(next, next action).
Q-learning instead uses reward + gamma × maximum legal Q(next, a).
Illegal cells do not enter that maximum, even if every legal Q is negative.
The reference TD error is target−old Q; the reference update is
old Q + alpha × error.

A true terminal transition has zero continuation and no next action;
its immediate reward still counts. If the external horizon truncates a
nonterminal transition, both reference targets bootstrap from that next
state. The sampled continuation action in the trace is marked a **cutoff
proposal** and is not executed or carried into a new episode. A planned
action in a running episode is marked scheduled until the following
transition actually executes it.

### Genuine editable expression — implementation track

The supplied runner, model and policy are inspectable in `study.c`,
`control.c` and `bandit.c`. The learner-editable arithmetic expression is
the complete update program for the selected numeric Q cell, not arbitrary
JavaScript, Rust or C compilation. The same bounded interpreter previously
used in study-v1 has a separate variable scope:

```text
q + alpha * (reward + gamma * nextMax - q)
```

For SARSA the prepared expression uses `nextPolicy` in place of `nextMax`.
Supported variables: `q` (old chosen cell), `reward`, `alpha`, `gamma`,
`nextMax` (max legal pre-update value), `nextPolicy` (sampled next action's
pre-update value), `terminated` and `truncated` (numeric flags 0/1).
No variables from the study action expression, no assignments, functions,
loops, host calls or hidden state access. Terminal continuation inputs
are both zero; flags cannot both be one. Arithmetic operators/precedence
and source/nesting restrictions are the same interpreter as below.
Inputs are finite; Q and continuation values and actual expression output
are bounded to [-1000,1000]. Runtime evaluation errors reject the attempted
transition before its staged RNG, state, count, or Q updates are committed.
There is no arbitrary code execution sandbox claim.

On every training step the WASM interpreter actually evaluates the current
source over those concrete inputs, and the chosen Q cell is assigned that
result. The reference algorithm's target/error/update fields remain separate
from the executed expression result: intentionally changed source need not
implement canonical SARSA or Q-learning. No syntax parsing of special
constant names as a substitute for execution. A standalone numeric fixture
uses the same WASM evaluator but is explicitly a calculation, not a sampled
route transition.

Independent fixture: q=.5, reward=-1, alpha=.5, gamma=.9, nextMax=3,
nextPolicy=1, nonterminal. Q-learning reference result 1.1, SARSA .2;
immediate-only expression `q + alpha*(reward-q)` gives -.25. True terminal
q=1, reward=4, alpha=.5, continuations0 yields 2.5. The cutoff version
with genuine continuation values must not be treated as terminal.

Seed 16, 5 episodes, horizon3, crossing=.75, gamma=.9, alpha=.5, epsilon=.4:
both reference algorithms share first seven transitions. At episode3 step1
the old Depot/Forward Q=-.5, immediate reward=-1, next Forward Q=2; normal
update .15, immediate-only update -.75. At episode4 step1 Junction's sampled
next Detour Q=0 but max Forward=.4, so SARSA new -.425 vs Q-learning -.245.
The following actual decision executes that cached Detour. These are
independently calculated fixtures that engine/browser tests verify, not
preplayed visual outputs.

### Training curves and frozen evaluation

Each actual complete or truncated training episode records its seed,
actual decisions and cumulative decisions, total reward, discounted
return and stop flags. These are genuine training observations; no
fabricated checkpoints or smoothing. Frozen evaluation explicitly
retrains from the declared source/config, freezes fitted Q/counts and
greedy map, and evaluates with no exploration or update. Untrained
baselines Forward and Detour-at-Depot have null training data. Complete
mixed training/held-out seed lists must not intersect; equal base seeds
are rejected, as is an actual holdout seed equal to the training base.
Evaluation horizons/seeds are matched across policies. A separate
evaluation crossing probability is allowed and recorded as an explicit
model distribution shift, not silently used during training. Raw rows
record finite discounted return, total reward, steps and flags. WASM
summarizes mean/min/max. Different methods are not required to beat
baselines and finite training traces do not establish convergence.

## Moisture-token objectives and constraints (moisture-tokens-v1, Chapter 8)

This abstract deterministic room model has moisture tokens m in [0,3],
energy tokens e in [0,3], and completed opportunities t. The task naturally
ends at t=4; earlier external cutoff is truncation. The modeled target band
is moisture tokens 1–2, not measured relative humidity percentages.
No physical device, appliance control, real building/health or safety claim.

Dry (0) consumes one token of energy and lowers moisture by one, floored
at zero. Wait (1) changes neither. Dry is hard-prohibited at e=0.
Optional guard additionally prohibits Dry when m≤1, independently of
reward. Wait is always allowed before the endpoint. An illegal manual
action is rejected without advancing time, drawing, or assigning reward.
The aggressive simulated policy chooses Dry whenever allowed, otherwise
Wait; threshold chooses Dry only when m>2 and permitted; Wait and uniform
legal are simple baselines. Threshold requires full moisture observation.
The guard does not restore already low initial moisture or guarantee
minimum energy use.

Independent outcome metrics count after-action steps in band, low
violations m<1, energy used and final moisture. They are not inferred from
reward. Reward modes:

- Proxy: +2 per Dry, zero Wait, optionally subtract finite penalty
  lambda in [0,2] for every low after-action state. A penalty changes reward,
  never the action mask.
- Sparse final: +1 only at natural endpoint if final moisture is in band,
  otherwise 0 (an earlier cutoff has no terminal success reward).
- Dense in-band: +1 at each in-band after-action step, a different objective
  from final success.
- Potential-shaped sparse: sparse base plus gamma × phi(next)−phi(before),
  where phi is negative distance in tokens to the band (0 in band, −1
  outside) and natural terminal potential is 0. With matching shaping
  discount and discounted-return calculation, the shaped return of a
  complete episode differs from the sparse return by −phi(start); truncated
  prefixes retain their nonterminal potential and need not have this
  constant difference. Always expose base/penalty/shaping terms explicitly.

At default m=3,e=3, aggressive actions Dry×3,Wait produce moisture
[2,1,0,0], proxy rewards [2,2,2,0] total6, band steps2, energy3, low
violations2. Threshold Dry,Wait×3 gives proxy2, band4, energy1, low
violations0. Penalty .5 leaves aggressive violations despite total5.
Hard guard gives [2,1,1,1], proxy4, band4, energy2, no low violation
from this initial state. These are hand-checkable model predictions,
not real measurements.

Coarse observation exposes only moisture present (m>0), remaining energy,
and time. Actual true moisture and independent outcomes are separately
labelled teaching-oracle fields, not input to the coarse policy.
Initial m=1 and m=3 with same e,t and guard off both give identical coarse
observation and permitted actions; Dry produces m=0 vs m=2, opposite band
outcomes. With guard on, the mask itself may reveal extra information,
so do not claim those masks remain identical. The simulation illustrates
state aliasing; it does not solve partial-observation control or recommend
deployment.

The extended return helper accepts 1–100 finite reward values in [-10,10],
including detour costs and fractional shaping/penalty values. It computes
actual retrospective weighted terms and sums in WASM, not another run.
The old integer-reward return contract remains unchanged for earlier
models.

## Supported arithmetic interpreter (study-v1 action scope)

The expression is the **complete learner program** for a policy decision.
The supplied engine takes the current observation, evaluates the expression,
applies the resulting action, generates feedback, and repeats for each step.
It is not JavaScript, Python or C compilation. The expression is genuinely
parsed and evaluated by the WASM engine's C implementation.

Example: `steps % 2` (alternate actions). `0` is a separate solution making
every choice action 0. Their traces differ from the second action with seed 1.

Variables: `steps` (number of completed decisions), `lastReward` (-1 initially,
then 0/1), `count0`, `count1` (observed action counts), `mean0`, `mean1`
(descriptive means; 0 if unobserved). Numeric literals require a leading
digit, e.g. `0.5`. Usual precedence: parentheses, unary +/-, then * / %,
then + -. Multiplication, division, addition, subtraction and modulo can
be nested. Modulo uses integer operands and returns the signed remainder.
There is no assignment, loop, function call, language import or host access.
Each decision expression must produce exactly 0 or 1.

Limits: expressions 1–256 ASCII characters, at most 16 nested unary or
parenthesis levels, finite values bounded to magnitude 1 billion, no division
or remainder by zero. Invalid syntax rejects initialization; runtime invalid
values reject the step before any environment update. The source parser's
time/stack is bounded by source length and nesting; infinite loops cannot
be expressed. Linear memory is one fixed 64 KiB page (including a 16 KiB
stack). The WASM module has zero imports and learner expressions cannot
reach the worker host. The page owns the worker lifecycle and can terminate
it to dismiss a run or cancel initialization. These constraints apply only to
the specified small language, not an arbitrary untrusted code sandbox.

## Native and WASM verification

`npm --prefix engine test` rebuilds WASM and compiles the same C with the
native compiler; tests include hand-calculated fixed seed results, source
edit and replay, all five study policy modes across seeds including 0 and
2^32−1, delivery transitions/stop boundaries, every battery action sequence
and conservation, discounted return/precision, repeated raw trials and
summary, bandit sample averages/SD, epsilon boundaries, optimistic
initialization and UCB score accuracy, exact drift boundary and oracle
regret, bandit repeat raw outcomes and matched seed budgets, contextual
selected-cell/pooled invariants, scope-specific cold start and epsilon
endpoints, true prepared contexts, frozen held-out maps and unchanged fitted
state, overlap rejection, explicit energy transition masks and row sums,
planning residuals and independent solved values, synchronous sweeps and
exact PI evaluation, MC first/every and TD immediate/cutoff targets,
frozen MC-control policy and disjoint episode-seed lists, actual editable
Q expression fixtures and atomic errors, cached SARSA continuation vs
legal max, frozen tabular evaluation/curves, moisture proxy/reward shaping
and independent constraints/alias, extended real returns, native/WASM
parity, invalid input and atomic error recovery, RNG stream separation
and memory/import bounds. A separate Node-thread protocol
test exercises the production worker's actual WASM loading and outputs,
stale run IDs, sparse input rejection, pause/resume and host termination;
browser QA separately verifies browser controls and browser asset loading.
Independent reviewers calculate expected fixtures separately.

The Chapter 7–8 x86-64 Linux build produced 30,488 bytes of WASM (11,460 bytes
when gzipped with `gzip -9c`); toolchain and browser application sizes are
not included. Native/WASM traces match exact integer fields and observed
means on the tested fixtures, and returns using the same C evaluation order.
Preserve the original study-v1 individual-run seed/trace fixtures; do not
claim general cross-version reproducibility.

## Build tool provenance

Build-only dev dependency: `@oven/zig-linux-x64@0.12.0-dev.1286`,
Zig reported version `0.12.0-dev.1286+cc394431a`. The package lock records
the registry tarball and SHA-512 integrity. Upstream distribution source:
<https://ziglang.org/builds/zig-linux-x86_64-0.12.0-dev.1286+cc394431a.tar.xz>.
Zig is MIT-licensed; its distributed toolchain also includes compiler
dependencies and their notices. The pinned package's bundled LICENSE and
toolchain notices apply to the compiler, not the original teaching model.
The WASM is generated from this project's freestanding C with no libc or
third-party runtime imported. No npm dependency, compiler or CDN is required
for a browser run. This build-only platform limitation will be revisited
when qualifying other native build hosts.
