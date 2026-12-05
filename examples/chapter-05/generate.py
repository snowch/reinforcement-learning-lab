"""Generate complete standalone Chapter 5 and 6 sources from small templates."""
import argparse
from pathlib import Path

root = Path(__file__).parent
parser = argparse.ArgumentParser()
parser.add_argument("--check", action="store_true")
args = parser.parse_args()
def read(chapter, name):
    return (root.parent / f"chapter-{chapter:02d}" / "templates" / (name + ".py.in")).read_text()

model, planning, prediction = read(5, "model"), read(5, "planning"), read(6, "prediction")
return_helper = prediction.split("\n\ndef mc_predict", 1)[0]
header = """# Original Reinforcement Learning Lab standalone experiment.
import numpy as np

HARVEST, SERVE = 0, 1
NAMES = ["Harvest", "Serve"]

"""
cases = [
    (5, "small-energy-model", "model-lesson", {"P_VALUE": (.5, "0.5  # Try 0.75", .75), "START_VALUE": (1, "1  # Try 2", 2)}, ""),
    (5, "value-of-a-starting-level", "value", {"GAMMA_VALUE": (0.5, "0.5  # Try 0.25", .25)}, planning),
    (5, "one-bellman-backup", "backup", {"TERM_EXPRESSION": ("prob * (reward + gamma * values[nxt])", "reward + gamma * values[nxt]  # TODO: weight by prob", "prob * (reward + gamma * values[nxt])")}, ""),
    (5, "iterate-values-and-policies", "vi", {"SWEEP_EXPRESSION": ("np.max(q, axis=1)", "np.min(q, axis=1)  # TODO: choose largest legal backup", "np.max(q, axis=1)")}, planning),
    (5, "evaluate-and-improve-policy", "pi", {"IMPROVE_EXPRESSION": ("np.argmax(q, axis=1)", "np.argmin(q, axis=1)  # TODO: improve greedily", "np.argmax(q, axis=1)")}, planning),
    (6, "returns-from-experience", "mc", {"FIRST_VISIT_CONDITION": ("first_visit and state in seen", "False  # TODO: skip later visits in first-visit MC", "first_visit and state in seen")}, ""),
    (6, "improve-from-sampled-episodes", "control", {"CONTROL_KEY": ("(state, action)", "state  # TODO: use a state/action pair", "(state, action)")}, ""),
    (6, "update-before-episode-end", "td", {"TD_CONTINUATION": ("0.0 if terminated else values[next_state]", "0.0 if terminated or truncated else values[next_state]  # TODO: true terminal only", "0.0 if terminated else values[next_state]")}, ""),
    (6, "exact-vs-sampled-values", "compare", {"EPISODE_VALUE": (4, "4  # Try 40", 40)}, planning + "\n" + prediction),
]
for chapter, slug, template, replacements, helpers in cases:
    for i, draft in enumerate(("starter", "exercise", "reference")):
        body = read(chapter, template).replace("RETURN_HELPER", return_helper.rstrip())
        for marker, alternatives in replacements.items():
            body = body.replace(marker, str(alternatives[i]))
        prefix, tail = body.split("# RUN_EXPERIMENT\n", 1)
        supplied_model = model
        if slug == "small-energy-model":
            # Keep the first model source focused on explicit rows and chosen steps.
            supplied_model = (model.split("def settings", 1)[0] +
                              "def sample_step" + model.split("def sample_step", 1)[1].split("def experience", 1)[0] +
                              "def display_trace" + model.split("def display_trace", 1)[1].split("def fixed_harvest_serve", 1)[0])
        elif slug in ("one-bellman-backup", "evaluate-and-improve-policy"):
            supplied_model = model.split("def sample_step", 1)[0]
        elif chapter == 6 and slug != "exact-vs-sampled-values":
            supplied_model = "def settings" + model.split("def settings", 1)[1]
        source = header + prefix.rstrip() + "\n\n# Supplied small energy model and helpers.\n" + supplied_model.rstrip()
        if helpers:
            source += "\n\n" + helpers.rstrip()
        source += "\n\n# Execute the experiment.\n" + tail
        path = root.parent / f"chapter-{chapter:02d}" / slug / (draft + ".py")
        if args.check:
            assert path.read_text() == source, f"Generated drift: {path}"
        else:
            path.parent.mkdir(exist_ok=True)
            path.write_text(source)
print("Checked" if args.check else "Generated", "27 standalone Python sources")
