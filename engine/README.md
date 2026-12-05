# Reinforcement learning engine (study-v1, delivery-v1, battery-v1)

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
cc -std=c11 -O2 -ffp-contract=off engine/study.c engine/native.c -o /tmp/rl-study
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
```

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

Repeat supports Fixed and Random only, for all three environments. There is
no learned policy, training or evaluation update. Each trial resets the engine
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

## Supported editable language (study-v1 only)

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
summary, native/WASM parity, invalid input and atomic error recovery, RNG
stream separation and memory/import bounds. A separate Node-thread protocol
test exercises the production worker's actual WASM loading and outputs,
stale run IDs, sparse input rejection, pause/resume and host termination;
browser QA separately verifies browser controls and browser asset loading.
Independent reviewers calculate expected fixtures separately.

The Chapter 1–2 x86-64 Linux build produced 5,388 bytes of WASM (2,451 bytes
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
