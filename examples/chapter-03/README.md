# Chapter 3: executable bandits

Original complete NumPy programs for synthetic study choices and preview decisions. The first exercise is a direct 34-line loop. Later examples introduce policy functions and matched simulation loops; edit only the named setting or formula. Every generated source is standalone, with no hidden local imports, real personal data or precomputed traces. Environment and policy streams are seeded separately. Sample means are unknown until observed, even when selection scores initialize to zero. Expected regret is a separate calculation from the supplied model, not the reward of an unchosen action.

The wrong first/third exercise formulas execute and fail actual arithmetic checks. Other exercises run and request a controlled edit. Reference solutions are separate drafts. The Python runtime uses NumPy 2.4.3; native NumPy 2.3.5 also passed. Different library versions or the older native inspector's different PRNG may produce different traces.

Optional native verification:

    python -m pip install numpy==2.4.3
    python examples/chapter-03/check.py

Regenerate after editing fragments using `python examples/chapter-03/generate.py`; `--check` detects source drift. The check runs all draft paths, tests meaningful wrong/edited source, verifies raw sample means and structural regret on 20 seeds, numerical tie behavior and exact endpoint identities. These are educational synthetic probabilities, not evidence about actual study methods or computer performance.
