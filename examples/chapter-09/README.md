# Chapter 9: standalone experimental-method examples

These complete original programs use the previously introduced Gymnasium detour model and an original synthetic study journal to compare fixed/rule/random/planning baselines, separate training/validation/frozen holdout, compute paired differences, ablate one update term at fixed decisions, reproduce settings and identify log coverage gaps. They are not measured real-world outcomes. Model contract and settings are present in each source; no hidden imports or canned results. The exercise for ablation deliberately executes an incorrect update and then fails its numerical fixture; other exercises run and request a controlled parameter edit. All reference files are separate drafts.

Optional native checks (the browser uses its qualified Pyodide runtime and requires no local install):

    python -m pip install gymnasium==0.29.1 numpy==2.4.3
    python examples/chapter-09/measure-variation-and-effects/starter.py
    python examples/chapter-09/check.py

The pinned browser NumPy is 2.4.3; native NumPy 2.3.5 also passed. Different versions may vary; record them with the evidence. The generation check composes full standalone files from fragments, including the Chapter 7 model. The runtime does not read those fragments. Regenerate with `python examples/chapter-09/generate.py`; `--check` detects drift. Source and run downloads preserve actual code and observed outputs for independent replay; the ablation program also prints a structured experiment manifest. The fresh-run worker keeps Python namespace separate; no personal data, upload or network API is needed by these programs.

There are two distinct budget contracts: checkpoint selection uses a declared episode budget and reports actual decisions, while ablation enforces exactly 48 sampled decisions for each variant and independently marks the final budget stop. Evaluation freezes copied greedy maps and never changes training arrays. Gymnasium can report both stopping flags at coincident arrival/horizon, correctly excluding future continuation at natural terminal. The C reference engine uses a different PRNG; equal Python/C seeds are not expected to reproduce the same traces.
