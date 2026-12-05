"""Generate complete standalone primary Chapter 1 Gymnasium source drafts."""
import argparse
from pathlib import Path

root = Path(__file__).parent
parser = argparse.ArgumentParser()
parser.add_argument("--check", action="store_true")
args = parser.parse_args()
cases = [
    ("one-delivery-step", "taxi", "CHOICES",
     ("[SOUTH]", "[SOUTH]  # Try [SOUTH, NORTH]", "[SOUTH, NORTH]")),
    ("routes-and-policies", "frozen", "AT_FOUR",
     ("DOWN", "RIGHT", "DOWN")),
    ("save-energy-for-later", "mountain", "MOMENTUM_LINE",
     ("LEFT if velocity <= 0 else RIGHT", "RIGHT  # TODO: follow the velocity direction",
      "LEFT if velocity <= 0 else RIGHT")),
]
for slug, template, marker, replacements in cases:
    for draft, value in zip(("starter", "exercise", "reference"), replacements):
        source = "# Original Reinforcement Learning Lab activity using genuine Gymnasium.\n" + (root / "templates" / (template+".py.in")).read_text().replace(marker, value)
        path = root / slug / (draft+".py")
        if args.check:
            assert path.read_text() == source, f"Generated drift: {path}"
        else:
            path.parent.mkdir(exist_ok=True)
            path.write_text(source)
print("Checked" if args.check else "Generated", "9 standalone Gymnasium sources")
