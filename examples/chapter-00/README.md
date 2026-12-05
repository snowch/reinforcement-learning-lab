# Chapter 0: actual first interactions

These original learner programs use genuine unmodified Gymnasium `FrozenLake-v1`, its standard deterministic 4×4 map, `reset(seed=...)` and `step(action)`. The first program is seventeen lines and runs the explicit action list. The second chooses one of two entire route lists, updates observed mean returns after actual attempts, and compares a fixed known baseline. It is a route-level bandit-like decision, not a full state-action RL algorithm. No library transition table, fake results, personal data or custom simulation is needed.

Separate starter, own exercise and reference sources are standalone. The second exercise intentionally executes incorrect selection code before an actual fixture fails. Native optional verification (the browser runs its qualified local runtime):

    python -m pip install gymnasium==0.29.1 numpy==2.4.3
    python examples/chapter-00/check.py

Native NumPy 2.3.5 also passed. `generate.py --check` checks the standalone outputs against authoring fragments. The tests execute every draft, real edits, exact replay and actual deterministic paths across eight seeds. Earlier optional C/WASM inspectors use distinct teaching models; their outputs are not claimed as results of these standard Gym environments.
