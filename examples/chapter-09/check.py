"""Verify all original standalone experiments and edited exercises natively."""
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).parent
subprocess.run([sys.executable, str(ROOT / "generate.py"), "--check"], check=True)


def run(source):
    return subprocess.run([sys.executable, "-c", source], text=True, capture_output=True, timeout=30)


cases = [
    ("choose-a-fair-baseline", "CROSSING = 0.75  # Try 0.25", "CROSSING = 0.25", None,
     "Known-model planner chooses: Always Forward", "Known-model planner chooses: Detour at Depot"),
    ("train-then-evaluate", "HOLDOUT_CROSSING = 0.75  # Try 0.25", "HOLDOUT_CROSSING = 0.25", None,
     "Final holdout crossing chance 0.75", "Final holdout crossing chance 0.25"),
    ("measure-variation-and-effects", "TRIALS = 4  # Try 12", "TRIALS = 12", None,
     "paired mean difference: 0.235", "paired mean difference: -0.02"),
    ("ablate-and-reproduce", "return reward if terminated else reward + gamma * next_max  # TODO: remove continuation",
     "return reward", "Remove the continuation in the ablation.", "fixture Q updates: 1.1 -0.25", "fixture Q updates: 1.1 -0.25"),
    ("limits-of-old-logs", "DRIFT_AFTER = None  # Try 8", "DRIFT_AFTER = 8", None,
     "Second half observed mean 0.625", "Second half observed mean 0.375"),
]
for slug, wrong, right, failure, original_evidence, changed_evidence in cases:
    path = ROOT / slug
    starter = run((path / "starter.py").read_text())
    reference = run((path / "reference.py").read_text())
    exercise = (path / "exercise.py").read_text()
    attempt = run(exercise)
    assert starter.returncode == 0, starter.stderr
    assert reference.returncode == 0, reference.stderr
    assert original_evidence in starter.stdout, slug
    assert changed_evidence in reference.stdout, slug
    if failure:
        assert attempt.returncode != 0 and "AssertionError" in attempt.stderr and failure in attempt.stderr
    else:
        assert attempt.returncode == 0, attempt.stderr
        assert attempt.stdout == starter.stdout
    assert exercise.count(wrong) == 1
    corrected = run(exercise.replace(wrong, right))
    assert corrected.returncode == 0, corrected.stderr
    assert corrected.stdout == reference.stdout
    if slug == "train-then-evaluate":
        a = starter.stdout.split("Final holdout crossing chance")[0]
        b = reference.stdout.split("Final holdout crossing chance")[0]
        assert a == b and "Selected checkpoint and frozen map: 5 (0, 0, 0)" in a
        assert "40 92 0.0 -0.46" in a
        assert "Training Q and visits unchanged by evaluation." in starter.stdout
    if slug == "measure-variation-and-effects":
        assert "76 -0.46 1.6 -2.06" in starter.stdout
        assert "sample SD (spread, not a confidence interval): 1.53" in starter.stdout
        assert "successes/attempts: 3 4" in starter.stdout
        assert "successes/attempts: 8 12" in reference.stdout
    if slug == "ablate-and-reproduce":
        manifest = json.loads(next(line.removeprefix("Experiment manifest: ") for line in starter.stdout.splitlines()
                                   if line.startswith("Experiment manifest: ")))
        full, ablated = [manifest["results"][name] for name in ("full", "no continuation")]
        assert full["q"] != ablated["q"] and full["policy"] == ablated["policy"]
        for result in (full, ablated):
            assert sum(sum(row) for row in result["visits"]) == 48
            assert result["curve"][-1]["decisions"] == 48 and result["curve"][-1]["budget_stop"]
            assert all(row["seed"] == manifest["training_seed"]+row["episode"]-1 for row in result["curve"])
            assert set(row["seed"] for row in result["curve"]).isdisjoint(manifest["holdout_seeds"])
            assert [row["seed"] for row in result["holdout"]] == manifest["holdout_seeds"]
        assert full["holdout"] == ablated["holdout"]
        assert manifest["legal_mask"] == [[True, True], [True, True], [True, False], [False, False]]
        overlap = run((path / "starter.py").read_text().replace("TRAIN_SEED, MAX_EPISODES, DECISION_BUDGET = 16", "TRAIN_SEED, MAX_EPISODES, DECISION_BUDGET = 73"))
        assert overlap.returncode != 0 and "Keep training and holdout disjoint." in overlap.stderr
        assert "Repeat with declared settings matches all recorded results." in starter.stdout
    if slug == "limits-of-old-logs":
        for out in (starter.stdout, reference.stdout):
            assert "New Recall n 0 mean unknown" in out and "Practised Explain n 0 mean unknown" in out
            assert "Always Recall unsupported in ['New']" in out
    print(slug + ": starter, actual exercise correction, reference verified")
