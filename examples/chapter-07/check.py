"""Native verification for complete starters, corrected exercises and references."""
from pathlib import Path
import subprocess
import sys

root = Path(__file__).parent
subprocess.run([sys.executable, str(root / "generate.py"), "--check"], check=True)

def run(source):
    return subprocess.run([sys.executable, "-c", source], text=True, capture_output=True)

cases = [
    ("choose-and-update-a-q-cell",
     "return reward  # TODO: include the selected continuation",
     "return reward + gamma * next_values[next_action]",
     "Check the next-state target.",
     "selectedQ=0.000 maxQ=2.000 target=-1.000 Q -0.500->-0.750"),
    ("learn-about-a-greedy-policy",
     "return reward + gamma * next_values[next_action]  # TODO: use legal maximum",
     "return reward + gamma * np.max(next_values[next_mask])",
     "Check the next-state target.",
     "selectedQ=0.000 maxQ=2.000 target=0.800 Q -0.500->0.150"),
    ("end-state-and-time-limit",
     "if terminated or truncated:  # TODO: distinguish the flags",
     "if terminated:",
     "Do not erase cutoff continuation.",
     "mask=[True, False] q_next=[2.0, 100.0] target=-1.200 updated Q=0.400"),
    ("compare-detour-policies",
     "HOLDOUT_CROSSING = 0.75  # Try 0.25; training stays .75.",
     "HOLDOUT_CROSSING = 0.25",
     None,
     "Evaluation did not update training Q or counts."),
]
for slug, wrong, right, failure, evidence in cases:
    path = root / slug
    starter = run((path / "starter.py").read_text())
    reference = run((path / "reference.py").read_text())
    exercise = (path / "exercise.py").read_text()
    attempt = run(exercise)
    assert starter.returncode == 0, starter.stderr
    assert reference.returncode == 0, reference.stderr
    assert evidence in starter.stdout, (slug, starter.stdout)
    if failure:
        assert attempt.returncode != 0 and "AssertionError" in attempt.stderr and failure in attempt.stderr
    else:
        assert attempt.returncode == 0, attempt.stderr
    assert exercise.count(wrong) == 1
    corrected = run(exercise.replace(wrong, right))
    assert corrected.returncode == 0, corrected.stderr
    assert corrected.stdout == reference.stdout
    if slug == "compare-detour-policies":
        assert "holdout crossing=0.75" in starter.stdout and "holdout crossing=0.25" in reference.stdout
        # Same training data/config and frozen maps across the changed evaluation distribution.
        for line in starter.stdout.splitlines():
            if "training decisions" in line:
                assert line in reference.stdout
    print(slug + ": starter, exercise correction, reference verified")
