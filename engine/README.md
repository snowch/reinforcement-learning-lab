# Study engine, study-v1

Original teaching model, written in freestanding C11. The worker loads the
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
actions of exactly horizon length for mode 0. The last argument is unused in
other modes but still supplied (empty string). The output is JSON lines,
starting with the initial observation, followed by one observation per real
step. These files plus the expression/config from a run manifest are sufficient
to reproduce this model independently of the web UI.

## Model contract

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
strongly correlated first draws. Multi-seed statistical experiments in
future chapters require a better seeded generator and explicit sampling
method; do not extrapolate a single short run to real performance.

## Supported editable language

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
edit and replay, all five policy modes across several seeds including 0
and 2^32−1, horizon edges, exact snapshot parity, invalid input and atomic
error recovery, RNG stream separation and memory/import bounds. An
independent review should calculate fixture expectations without relying
on these tests.

The x86-64 Linux build spike produced 3,659 bytes of WASM (1,638 bytes
when gzipped with `gzip -9c`); toolchain and browser application sizes are
not included. Native/WASM traces match exact integer fields and observed
means on the tested fixtures; no cross-version reproducibility claim.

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
