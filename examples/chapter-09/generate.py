"""Create original standalone sources from checked-in fragments."""
import argparse
from pathlib import Path

root = Path(__file__).parent
read = lambda name: (root / "templates" / (name+".py.in")).read_text()
model = (root.parent / "chapter-07/templates/model.py.in").read_text().split("import numpy as np\n\n", 1)[1]
helpers = read("evaluation")
training = read("training")
parser = argparse.ArgumentParser()
parser.add_argument("--check", action="store_true")
args = parser.parse_args()
for slug, name, marker, original, exercise, reference, train in (
    ("choose-a-fair-baseline", "baseline", "CROSSING_VALUE", "0.75", "0.75  # Try 0.25", "0.25", False),
    ("train-then-evaluate", "selection", "HOLDOUT_VALUE", "0.75", "0.75  # Try 0.25", "0.25", True),
    ("measure-variation-and-effects", "variation", "TRIALS_VALUE", "4", "4  # Try 12", "12", False),
    ("ablate-and-reproduce", "ablation", "ABLATION_LINE", "return reward", "return reward if terminated else reward + gamma * next_max  # TODO: remove continuation", "return reward", True),
    ("limits-of-old-logs", "logs", "DRIFT_VALUE", "None", "None  # Try 8", "8", False),
):
    for draft, replacement in (("starter", original), ("exercise", exercise), ("reference", reference)):
        body = read(name).replace(marker, replacement)
        prefix, tail = body.split("# RUN_EXPERIMENT\n", 1)
        imports = "import gymnasium as gym\nimport numpy as np\n" + ("import json\n" if name=="ablation" else "")
        supplied = "" if name=="logs" else "\n\n# Supplied model and experiment helpers (complete source).\n" + model.rstrip() + "\n\n" + helpers.rstrip() + ("\n\n"+training.rstrip() if train else "")
        source = "# Original Reinforcement Learning Lab standalone experiment.\n" + imports + "\n" + prefix.rstrip() + supplied + "\n\n# Execute the experiment.\n" + tail
        path = root / slug / (draft + ".py")
        if args.check:
            assert path.read_text() == source, f"Generated drift: {path}"
        else:
            path.parent.mkdir(exist_ok=True)
            path.write_text(source)
print("Checked" if args.check else "Generated", "15 standalone Python sources")
