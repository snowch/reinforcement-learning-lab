"""Native smoke and independent hand fixtures for standalone Chapters 5–6."""
import ast
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).parent
subprocess.run([sys.executable, str(ROOT / "generate.py"), "--check"], check=True)


def run(source, failure=None):
    result = subprocess.run([sys.executable, "-c", source], capture_output=True,
                            text=True, timeout=20)
    if failure:
        assert result.returncode != 0 and "AssertionError" in result.stderr and failure in result.stderr, result.stderr
    else:
        assert result.returncode == 0, result.stderr
    assert len(result.stdout.encode()) < 30 * 1024
    return result.stdout


def edit(source, changes):
    for before, after in changes:
        assert source.count(before) == 1, before
        source = source.replace(before, after)
    return source


cases = [
    (5, "small-energy-model", [("P = 0.5  # Try 0.75", "P = 0.75"),
        ("START = 1  # Try 2", "START = 2")], None),
    (5, "value-of-a-starting-level", [("GAMMA = 0.5  # Try 0.25", "GAMMA = 0.25")], None),
    (5, "one-bellman-backup", [("reward + gamma * values[nxt]  # TODO: weight by prob",
        "prob * (reward + gamma * values[nxt])")], "Weight each branch by its probability."),
    (5, "iterate-values-and-policies", [("np.min(q, axis=1)  # TODO: choose largest legal backup",
        "np.max(q, axis=1)")], "Choose the largest legal backup."),
    (5, "evaluate-and-improve-policy", [("np.argmin(q, axis=1)  # TODO: improve greedily",
        "np.argmax(q, axis=1)")], "Choose the largest backup after evaluating."),
    (6, "returns-from-experience", [("skip = False  # TODO: skip later visits in first-visit MC",
        "skip = first_visit and state in seen")], "First visit uses earliest appearance only."),
    (6, "improve-from-sampled-episodes", [("key = state  # TODO: use a state/action pair",
        "key = (state, action)")], "First visit is of a state/action pair, not just a state."),
    (6, "update-before-episode-end", [("0.0 if terminated or truncated else values[next_state]  # TODO: true terminal only",
        "0.0 if terminated else values[next_state]")], "A nonterminal cutoff still has continuation."),
    (6, "exact-vs-sampled-values", [("EPISODES = 4  # Try 40", "EPISODES = 40")], None),
]
starters = {}
outputs = {}
for chapter, slug, changes, failure in cases:
    path = ROOT.parent / f"chapter-{chapter:02d}" / slug
    starter, exercise, reference = [(path / (draft + ".py")).read_text()
                                   for draft in ("starter", "exercise", "reference")]
    for source in (starter, exercise, reference):
        assert len(source.encode()) < 64 * 1024
        ast.parse(source)
    out = run(starter)
    attempt = run(exercise, failure)
    if not failure:
        assert attempt == out, slug
    fixed = run(edit(exercise, changes))
    assert fixed == run(reference), slug
    starters[slug], outputs[slug] = starter, out
    print(slug + ": starter, exercise and repaired reference executed")

# Independent expected hand rows and sample arithmetic.
s = starters["small-energy-model"]
out = outputs["small-energy-model"]
assert "next 2, reward 0, probability 0.50" in out
assert "next 0, reward 0, probability 0.50" in out
assert "1: level 1 Harvest reward 0 -> 2; terminal=False cutoff=False" in out
serve = run(edit(s, [("ACTIONS = [HARVEST]", "ACTIONS = [SERVE]")]))
assert "reward 2 -> 0; terminal=True cutoff=False" in serve
cap = run(edit(s, [("P = 0.5", "P = 1.0"), ("ACTIONS = [HARVEST]", "ACTIONS = [HARVEST, HARVEST, SERVE, SERVE]")]))
assert "2: level 2 Harvest reward 0 -> 2" in cap
assert "4: level 1 Serve reward 2 -> 0; terminal=True cutoff=False" in cap
assert "terminal=False cutoff=True" in run(edit(s, [("P = 0.5", "P = 1.0"), ("LIMIT = 8", "LIMIT = 1")]))

s = outputs["value-of-a-starting-level"]
assert "Known-model Serve values: [0.0, 2.0, 3.0]" in s
assert "Known-model Harvest/Serve values: [0.0, 0.571429, 2.285714]" in s
assert "Actual Harvest/Serve seed 2 rewards [0, 2, 0] return 1.0" in s
assert "Actual Harvest/Serve seed 9 rewards [0] return 0.0" in s

s = outputs["one-bellman-backup"]
q = [float(x) for x in re.findall(r"expected Q = ([0-9.]+)", s)]
assert q == [.75, 2., 1.25, 3.]
s = starters["one-bellman-backup"]
assert "expected Q = 1.5000" in run(edit(s, [("P, GAMMA = 0.5, 0.5", "P, GAMMA = 1.0, 0.5")]))

s = outputs["iterate-values-and-policies"]
assert re.findall(r"change=([0-9.]+)", s) == ["2", "1", "0"]
assert "Candidate greedy policy ['Serve', 'Serve']" in s
cycle = run(edit(starters["iterate-values-and-policies"], [("P, GAMMA = 0.5, 0.5", "P, GAMMA = 1.0, 0.9")]))
assert "Candidate greedy policy ['Harvest', 'Serve']" in cycle
assert "Values (planning, not sampled): [0.0, 9.473684, 10.526316]" in cycle
assert "actual" not in cycle.lower() or "Actual four-decision prefix" in cycle
assert "terminal False cutoff True" in cycle
# A finite prefix [0,2,0,2] has value 2*.9 + 2*.9**3 = 3.258.
assert abs(float(re.search(r"discounted return ([0-9.]+)", cycle).group(1)) - 3.258) < 1e-9
limited = run(edit(starters["iterate-values-and-policies"], [("P, GAMMA = 0.5, 0.5", "P, GAMMA = 1.0, 0.9"),
              ("TOLERANCE, MAX_SWEEPS = 1e-8, 1000", "TOLERANCE, MAX_SWEEPS = 1e-8, 1")]))
assert "Converged: False sweeps 1" in limited

s = outputs["evaluate-and-improve-policy"]
assert "evaluated ['Harvest', 'Serve'] values=[0.0, 0.571429, 2.285714]" in s
assert "evaluation residual=0; optimality residual=1.42857143" in s
assert "evaluated ['Serve', 'Serve'] values=[0.0, 2.0, 3.0]" in s

s = outputs["returns-from-experience"]
assert "Return-to-go [1.0, 2.0, 0.0]" in s
assert "First visit values [0.0, 1.0, 2.0] counts [0, 1, 1] incomplete excluded 0" in s
assert "Every visit values [0.0, 0.5, 2.0] counts [0, 2, 1] incomplete excluded 0" in s
cut = run(edit(starters["returns-from-experience"], [("EPISODES, LIMIT = 1, 100", "EPISODES, LIMIT = 1, 2")]))
assert cut.count("counts [0, 0, 0] incomplete excluded 1") == 2

s = outputs["improve-from-sampled-episodes"]
assert "Training episodes 40 decisions 49 completed 40 incomplete excluded 0" in s
assert "Learned Q [[0.0, 0.0], [1.0625, 2.0], [0.375, 3.0]] counts [[0, 0], [3, 40], [1, 3]]" in s
assert "Frozen greedy map ['Serve', 'Serve']" in s
assert "Learned start 2 actual returns [3.0, 3.0, 3.0, 3.0, 3.0, 3.0, 3.0, 3.0]" in s
assert "Training Q and counts unchanged by holdout." in s
no_explore = run(edit(starters["improve-from-sampled-episodes"], [("EPISODES, LIMIT, EPSILON = 40, 100, .2",
                 "EPISODES, LIMIT, EPSILON = 40, 100, 0")]))
assert re.search(r"counts \[\[0, 0\], \[\d+, 0\], \[\d+, 0\]\]", no_explore)
run(edit(starters["improve-from-sampled-episodes"], [("HOLDOUT_SEEDS = list(range(1001, 1009))",
    "HOLDOUT_SEEDS = [2, 1001]")]), "Use distinct training and holdout seeds.")

s = outputs["update-before-episode-end"]
assert "old=0 next=1 target=0.5 error=0.5 new=0.25" in s
cut = run(edit(starters["update-before-episode-end"], [("EPISODES, LIMIT = 2, 100", "EPISODES, LIMIT = 2, 2")]))
assert "cutoff=True; old=1 next=0.25 target=2.125 error=1.125 new=1.5625" in cut
assert "Actual estimates [0.0, 0.25, 1.5625] counts [0, 2, 2]" in cut

s = outputs["exact-vs-sampled-values"]
rows = re.findall(r"(first|every|td) seed=(\d+) V=\[(.*?)\] counts=\[(.*?)\] completed=(\d+) cutoff=(\d+) decisions=(\d+) MAE=([0-9.]+)", s)
assert len(rows) == 9
by_seed = {}
for method, seed, values, counts, complete, cutoff, decisions, mae in rows:
    vals = [float(v) for v in values.split(",")]
    # Analytic reference V1=4/7, V2=16/7, independent of solver.
    computed = (abs(vals[1] - 4/7) + abs(vals[2] - 16/7))/2
    assert abs(computed - float(mae)) < 2e-6
    assert (complete, cutoff) == ("4", "0")
    by_seed.setdefault(seed, []).append((method, decisions, float(mae)))
assert list(by_seed) == ["2", "102", "202"]
for group in by_seed.values():
    assert len({r[1] for r in group}) == 1
assert by_seed["2"][1][2] > by_seed["2"][0][2]
run(edit(starters["exact-vs-sampled-values"], [("SEEDS = [2, 102, 202]", "SEEDS = [2, 3, 4]")]),
    "Choose base seeds with disjoint episode ranges.")
print("All 27 sources, actual edits, terminal/cutoff, planning and learner fixtures passed.")
