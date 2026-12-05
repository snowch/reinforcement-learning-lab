# Chapter 7: standalone Python/Gymnasium sources

These are complete original learner programs for the small detour simulation. They use real Gymnasium `Env`, `spaces.Discrete`, `reset(seed=...)`, `step` and `TimeLimit`, together with NumPy arrays/RNG. The environment is our own; its `info["action_mask"]` is explicitly enforced by the policy and step, not a claim that Gymnasium or an arbitrary third-party algorithm automatically handles masks.

Each lesson has `starter.py`, `exercise.py`, and a separate `reference.py`. The first three exercises intentionally contain one incorrect target/stop line; they execute the actual program and then fail an arithmetic assertion until corrected. The fourth exercise runs and asks you to change only the held-out crossing probability. The generated sources contain the complete environment and experiment, with no hidden local module or external data. Copying a source into a fresh browser Python namespace or downloading one file is sufficient.

Optional native verification (the browser course requires no installation):

    python -m pip install gymnasium==0.29.1 numpy==2.4.3
    python examples/chapter-07/choose-and-update-a-q-cell/starter.py
    python examples/chapter-07/check.py

The exact browser profile uses NumPy 2.4.3; these fixtures also passed native NumPy 2.3.5. Different native package versions may produce different stochastic traces and should be recorded with the result. The native checks run every starter and reference, check meaningful incomplete-exercise failures and actual corrected execution, verify selected hand-calculated trace/target values and require the evaluation distribution change to preserve the fitted training map. The browser profile uses the integration-qualified pinned Pyodide/Gymnasium/NumPy versions; no native library installation is needed there.

Source-first authoring: common environment and individual experiment fragments live in `templates/*.py.in`. Run `python examples/chapter-07/generate.py` after editing fragments; `--check` rejects generated drift. Never substitute hardcoded printed traces for execution. Each learner-facing generated .py remains standalone and editable; generated reference files are independent drafts, not overwrites of saved learner work.

The original C/WASM reference workbench uses a different PRNG contract. These Python examples teach the same transition/reward model, but their seeds and sampled traces use Gymnasium/NumPy; do not claim C and Python seed parity. Gymnasium's actual TimeLimit wrapper can report both terminated and truncated at a coincident natural endpoint: termination removes future continuation, while a nonterminal cutoff does not. This is explicitly taught in the cutoff exercise. The route is an educational simulation, not actual delivery advice.
