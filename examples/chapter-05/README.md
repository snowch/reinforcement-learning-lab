# Chapters 5–6: standalone energy-model learning examples

These original programs use NumPy and the tiny three-level energy MDP:
terminal level 0, energy levels 1/2, actions Harvest (reward 0; success moves
up, failure down) and Serve (reward 2; moves down). They are fictional tokens,
not a battery controller or measured real-world outcomes. The exact model
probabilities are visible in Chapter 5, while Chapter 6 update functions use
only sampled transitions. The oracle used for the comparison is separate
from fitting. Natural depletion takes priority over external decision cutoff.

The nine primary activities are complete independently runnable Python source
with distinct Starter/Own exercise/Reference drafts. Template fragments are
authoring aids only, not imports or hidden browser code. Chapter 5 and 6 share
the generator:

    python examples/chapter-05/generate.py --check
    python examples/chapter-05/generate.py

Optional native execution/verification (browser uses the pinned local NumPy
runtime and no local installation):

    python -m pip install numpy==2.4.3
    python examples/chapter-05/iterate-values-and-policies/starter.py
    python examples/chapter-06/update-before-episode-end/starter.py
    python examples/chapter-05/check.py

The checker actually executes all 27 sources/controlled repairs and checks
known-model hand fixtures, stochastic episode traces, first/every MC,
state/action MC control with frozen matched holdouts, TD terminal/cutoff,
error metrics and disjoint sample groups. Native NumPy 2.3.5 passed; browser
pinned NumPy 2.4.3 is independently exercised. Record versions with results.

Simulation uses NumPy PCG64 `default_rng(seed)`, one uniform draw per decision
including deterministic Serve, and episode seeds `base + episode index`.
The separately seeded exploratory MC-control action stream uses
`SeedSequence([seed,1])` and two draws per decision (epsilon branch and
uniform action). Greedy ties select Harvest first. A reported seed list
makes these specific runs reproducible but does not establish independence
of outputs or general algorithm superiority. Prediction comparisons reject
overlapping base-plus-episode ranges; methods deliberately share each
group's actual model experience. Training/evaluation seeds are checked
disjoint and both fixed baselines are evaluated under the same holdout
settings from each initial level. Evaluation does not update Q/counts.
Incomplete MC episodes contribute no sampled return (exclusion can bias);
TD uses valid next values on nonterminal cutoff.

Planning values are infinite natural-horizon discounted expectations
(gamma in [0,.95]); finite sampled prefixes need not equal them. The optional
C/WASM inspector remains a separate implementation and PRNG, so matching
Python/C numeric seeds do not imply identical sample traces. Plan/verify
mathematics with small hand fixtures independently of sampled RNG behavior.
