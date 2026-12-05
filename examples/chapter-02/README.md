# Chapter 2: returns and sampling in standard benchmarks

Original standalone examples use actual Gymnasium `Taxi-v3` and `FrozenLake-v1`, not a bespoke dashboard or generated observation table. Taxi uses its native reward contract, including ordinary movement/pickup cost −1, illegal dropoff penalty −10, and successful destination +20. Discount calculations operate on the single recorded list of actual rewards. Tiny standard FrozenLake with `desc=['SG','FF']` and slippery movements samples actual one-step transitions; its 1/3 expected reward follows the library's model, not the sample mean. A fourth program compares fixed state-to-action navigation and random action choice on the standard deterministic map under equal limits. Gymnasium's real `TimeLimit` can report both stop flags at a coincident natural endpoint.

Starter, exercise (controlled actual parameter edit) and separate reference sources are complete and standalone. Native optional verification:

    python -m pip install gymnasium==0.29.1 numpy==2.4.3
    python examples/chapter-02/check.py

Native NumPy 2.3.5 also passed. The browser uses qualified pinned packages. `generate.py --check` detects generated drift. Tests execute all source variants, compare edited traces, independently verify rational return arithmetic, the actual slippery transition distribution and seeded outcomes. The benchmark is a model, not evidence about real taxis, navigation or ice. Earlier optional C/WASM inspectors are different models and not expected to reproduce these outputs.
