# Browser Python and RL library qualification

The Python runner is a second, code-first experimental backend, distinct from
the compact C/WASM control workbench. It executes the complete supplied Python
source locally in real CPython/Pyodide WebAssembly, using standard NumPy,
Gymnasium and Stable-Baselines3/PyTorch where the activity chooses that profile.
It does not translate Python into parameters for the C engine, simulate library
results, or need a cloud Python service.

## Reproducible build and independent browser check

From the repository root:

```sh
npm ci
npm ci --prefix python-runtime --ignore-scripts
node tools/stage-python-runtime.mjs dist/assets/python-runtime
npx playwright install --with-deps chromium
node tools/check-python-runtime.mjs dist/assets/python-runtime
```

The stage script copies the pinned official Pyodide npm distribution and
downloads the exact package closure from the official package lock and pinned
wheel URLs, checks SHA-256 before staging, and emits a deterministic
runtime-manifest.json with actual bytes/hashes and profiles. All browser assets
are under the project base path and local to the published course. Downloading
the toolchain is a **build-time** task; browser execution does not use a CDN
or dynamically install a package from PyPI. A local build cache stores verified
wheels; deleting it is safe (the build restages them). The runtime manifest is
also included in the site's release asset manifest.

The standalone browser check serves the same actual staged runtime and source
worker/bridge/adapter, executes the complete editable original
qualification.py in Chromium at a phone-sized viewport, runs real
Stable-Baselines3 DQN and PPO for 128 steps each, compares actual parameter
snapshots, performs deterministic inference on separate environment instances
without training updates, changes the source and checks a different execution
result, qualifies lightweight profiles, verifies error/oversize/output bounds
and terminates an actual nonterminating Python program. It then starts a
new worker and checks recovery. It verifies browser isolation, restricted
network behavior and absence of external request destinations for these
specific tested flows. This is evidence for the tested finite workload,
not proof every Python program is secure or every RL library API works.

## Profiles and measured costs

Exact native source packages:
- CPython 3.14.2 via real Pyodide 314.0.2; NumPy 2.4.3.
- Gymnasium 0.29.1 (unmodified pure-Python wheel), official cloudpickle
  3.1.2 and Farama Notifications 0.0.6.
- Stable-Baselines3 2.9.2 (unmodified pure-Python wheel) and experimental
  downstream PyTorch **2.13.0+pyodide314.0.2.r7**.

See [THIRD_PARTY.md](THIRD_PARTY.md) and [assets.json](assets.json) for exact
source references, versions, hashes and licenses. The owner's PyTorch Lab
public documentation and upstream runtime pins were inspected as feasibility
reference; its original interface, teaching content and staging code were not
copied.

Initial profile assets (actual staged bytes, excluding the small separate
manifest and notices):

| Profile | Staged assets | Contents |
| --- | ---: | --- |
| numpy | 16,460,420 bytes (~15.7 MiB) | Python and NumPy |
| gymnasium | 17,484,097 bytes (~16.7 MiB) | NumPy + Gymnasium sync APIs |
| rl | 62,171,725 bytes (~59.3 MiB) | Gymnasium + real PyTorch/SB3 and runtime dependencies |

The page does **not** preload these packages: selecting Run creates an isolated
worker and downloads only its profile. Explicit offline installation of
the course must include the needed asset files; cold-start offline without
the saved assets is not supported. Browser eviction and HTTP cache state
affect future download cost. Even when HTTP assets are cached, each disposable
worker instantiates a fresh interpreter.

Measured local Chromium qualification (390×844 viewport on the shared
desktop cloud host, local HTTP server, not actual physical phone hardware):
full profile first execution about 20 s wall time including loading, actual
DQN 128-step training approximately 7 s, PPO about .4 s on this tiny model;
full WASM heap after run ~267.5 MB (not total browser RSS). NumPy-only
initialization/run about 2.7–3 s, WASM heap ~45.4 MB. These numbers are
observations under that setup, not performance guarantees on a user's phone.
The small workload deliberately tests both algorithms and weight updates,
not reward convergence; in the particular early run DQN returned 0 and PPO 1,
while a manually specified "wait, then deliver" baseline gives 4. A negative
comparison is instructive, not a runtime failure.

## Qualified scope and important limitations

Gymnasium **1.4.0** was tested in the pinned runtime and failed import because
it eagerly imports multiprocessing synchronization available only on platforms
with `_multiprocessing`; no fake module or multiprocessing shim was introduced.
Pinning the unmodified 0.29.1 release works with unmodified SB3 2.9.2 for the
tested synchronous single-environment CPU workflows. Subprocess vector envs,
multiprocessing, hardware/GPU APIs, native extensions not staged for Pyodide,
network data loaders, dynamic package installation, arbitrary browsers and all
other SB3 methods are not implicitly qualified. DQN/PPO are specifically
exercised here; other algorithms require their own reproducible checks.

The UI accesses a Worker-like adapter (`createPythonWorker`) hosted in an
iframe with `sandbox="allow-scripts"` and **without allow-same-origin**. It has
an opaque browser origin and cannot access the application's origin-specific
DOM or storage. A classic blob Worker (not a same-origin Worker directly)
inherits the iframe CSP. That CSP denies external-origin connections and
restricts worker/script origins. WebKit resolves CSP `'self'` in the opaque
frame against its null origin; the static policy explicitly names the course
Pages host (`https://snowch.github.io`) and the development loopback hosts
(`http://localhost`, `http://127.0.0.1`, any local serve port). Before
accepting any messages or making a request, the trusted frame adds a second
policy intersecting those permissions with the exact URL origin (including
port) of this loaded frame. No arbitrary scheme-wide origin is allowed.
Alternate static hosts may need to update the explicit WebKit allowlist;
these are deliberately not enabled by default. PyTorch's Emscripten dynamic linker requires
`unsafe-eval`; testing with only `wasm-unsafe-eval` failed real dynamic-link
loading, so the requirement is explicitly documented. The ordinary Pyodide
`js` module is given a minimal CPU-only capability object, no real browser
global APIs, and the package-loading fetch wrapper permits only pinned
local profile assets and stops all such fetches when source execution begins.
The runtime does not receive personal study records, identifiers or other
application state; send only the explicitly edited source and profile.

This is intentionally limited to local authored/learner-edited source,
not a trusted sandbox for arbitrary hostile code. Browser isolation,
capability restriction, CSP and disposal reduce exposure but are not a formal
security proof of the full Pyodide/Python/JS interface. Do not run code from
unknown/untrusted sources; never auto-run imported or reloaded drafts.
The bridge requires CORS on static runtime assets (verified for GitHub Pages;
local static server supplies ACAO). Hard source cap 64 KiB; output 30 KiB,
at most 512 messages (truncation disclosed); the UI enforces one disposable
worker, user Cancel and wall-clock timeout. Browser heap usage is observed,
not a guaranteed hard allocation quota—excessively large programs may still
exhaust a device before timeout. Output is text, not trusted executable
HTML. Terminating the iframe/worker removes its private interpreter state.

Exact standalone check observed Chromium 156.0.8078.79: 22,584 ms wall
time for initial full-profile run; WASM heap 267,321,344 bytes; DQN/PPO
parameter L1 changes 1.1879743561148643 and 4.926215507090092 respectively.
Both completed exactly 128 training timesteps, evaluation snapshots stayed
unchanged, and source edit changed the manual probe 4→7. NumPy-only run
4,596 ms including local cold load and restricted-network probe. Active
infinite loop cancellation removed the iframe in 45 ms; fresh run recovered.
141 browser request events were monitored, zero external destinations.
These are a measured local-browser qualification, not a claim about all
devices or the yet-to-be-integrated published course.
