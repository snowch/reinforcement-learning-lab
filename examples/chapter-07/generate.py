"""Generate complete standalone original learner programs from source fragments.

No hidden runtime imports; each generated file contains the environment and
experiment. Run python examples/chapter-07/generate.py --check to check drift.
"""
import argparse
from pathlib import Path

root = Path(__file__).parent
model = (root / "templates/model.py.in").read_text()
update = (root / "templates/update.py.in").read_text()
cutoff = (root / "templates/cutoff.py.in").read_text()
evaluation = (root / "templates/evaluation.py.in").read_text()

sources = {}

def put(slug, draft, body):
    # Keep the learner's edit targets near the first visible source lines. The
    # supplied environment remains complete, above the first run/instantiation.
    imports_marker = "import numpy as np\n\n"
    setup = model.split(imports_marker, 1)[1]
    if slug == "end-state-and-time-limit":
        setup = setup.split("\n\ndef choose(")[0]
        run_marker = "# TimeLimit stops"
    elif slug == "compare-detour-policies":
        run_marker = 'print("Gymnasium"'
    else:
        run_marker = "q = np.zeros"
    prefix, tail = body.split(run_marker, 1)
    sources[root / slug / f"{draft}.py"] = (
        "# Original Reinforcement Learning Lab standalone Python example.\n"
        "import gymnasium as gym\nimport numpy as np\n\n"
        + prefix.rstrip()
        + "\n\n# Supplied original Gymnasium model and helpers. Leave these\n"
          "# unchanged unless the experiment explicitly asks you to edit them.\n"
        + setup.rstrip()
        + "\n\n# Execute the experiment.\n" + run_marker + tail
    )

for slug, target, bad, expect_y, expect_q in (
    ("choose-and-update-a-q-cell", "return reward + gamma * next_values[next_action]",
     "return reward  # TODO: include the selected continuation", "-0.1", "0.2"),
    ("learn-about-a-greedy-policy", "return reward + gamma * np.max(next_values[next_mask])",
     "return reward + gamma * next_values[next_action]  # TODO: use legal maximum",
     "1.7", "1.1"),
):
    for draft in ("starter", "exercise", "reference"):
        line = bad if draft == "exercise" else target
        body = update.replace("# TARGET_LINE", line)
        body = body.replace("EXPECT_TARGET", expect_y).replace("EXPECT_UPDATE", expect_q)
        put(slug, draft, body)

for draft in ("starter", "exercise", "reference"):
    line = "if terminated or truncated:  # TODO: distinguish the flags" if draft == "exercise" else "if terminated:"
    put("end-state-and-time-limit", draft, cutoff.replace("# CUTOFF_LINE", line))

for draft in ("starter", "exercise", "reference"):
    value = "0.25" if draft == "reference" else "0.75"
    body = evaluation.replace("HOLDOUT_VALUE", value)
    if draft == "exercise":
        body = body.replace("HOLDOUT_CROSSING = 0.75", "HOLDOUT_CROSSING = 0.75  # Try 0.25; training stays .75.")
    put("compare-detour-policies", draft, body)

parser = argparse.ArgumentParser()
parser.add_argument("--check", action="store_true")
args = parser.parse_args()
for path, source in sources.items():
    if args.check:
        if path.read_text() != source:
            raise SystemExit(f"Generated source drift: {path}")
    else:
        path.parent.mkdir(exist_ok=True)
        path.write_text(source)
print(f"{'Checked' if args.check else 'Generated'} {len(sources)} standalone Python sources")
