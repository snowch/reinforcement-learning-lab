"""Execute the nine complete Gymnasium drafts and controlled repairs natively."""
from pathlib import Path
import re
import subprocess
import sys

ROOT = Path(__file__).parent
subprocess.run([sys.executable, str(ROOT / "generate.py"), "--check"], check=True)


def run(source, error=None):
    result = subprocess.run([sys.executable, "-c", source], text=True,
                            capture_output=True, timeout=30)
    if error:
        assert result.returncode != 0 and "AssertionError" in result.stderr and error in result.stderr, result.stderr
    else:
        assert result.returncode == 0, result.stderr
    assert len(result.stdout.encode()) < 30 * 1024
    return result.stdout


def edit(source, before, after):
    assert source.count(before) == 1
    return source.replace(before, after)


cases = (
    ("one-delivery-step", "[SOUTH]  # Try [SOUTH, NORTH]", "[SOUTH, NORTH]", None),
    ("routes-and-policies", " 4: RIGHT,", " 4: DOWN,", None),
    ("save-energy-for-later", "RIGHT  # TODO: follow the velocity direction",
     "LEFT if velocity <= 0 else RIGHT", "Follow the negative velocity first."),
)
starters, outputs = {}, {}
for slug, wrong, right, error in cases:
    path = ROOT / slug
    starter, exercise, reference = [(path / (draft + ".py")).read_text()
                                  for draft in ("starter", "exercise", "reference")]
    original, attempt = run(starter), run(exercise, error)
    corrected = run(edit(exercise, wrong, right))
    assert corrected == run(reference), slug
    assert corrected != attempt, slug
    if slug == "one-delivery-step":
        assert attempt == original
    else:
        assert corrected == original
    starters[slug], outputs[slug] = starter, original
    print(f"{slug}: actual starter, exercise, repaired and reference executed")

s = starters["one-delivery-step"]
out = outputs["one-delivery-step"]
# Taxi encode formula from the benchmark: ((row*5+col)*5+passenger)*4+destination.
encode = lambda row, col, passenger, destination: ((row * 5 + col) * 5 + passenger) * 4 + destination
assert encode(1,1,2,0) == 128 and encode(2,1,2,0) == 228
assert "Reset observation: 128 decoded [1, 1, 2, 0]" in out
assert "Decision 1: 128 / South (0) -> 228, reward=-1, terminated=False, truncated=False" in out
assert "Decision 2: 228 / North (1) -> 128, reward=-1, terminated=False, truncated=False" in run(edit(s,"[SOUTH]","[SOUTH, NORTH]"))
assert "128 / East (2) -> 128, reward=-1" in run(edit(s,"[SOUTH]","[EAST]"))
assert "128 / Pickup (4) -> 128, reward=-10" in run(edit(s,"[SOUTH]","[PICKUP]"))
assert "terminated=False, truncated=True" in run(edit(s,"SEED, LIMIT = 2, 4","SEED, LIMIT = 2, 1"))

s = starters["routes-and-policies"]
out = outputs["routes-and-policies"]
assert "Route rule: decisions=6, total=1.0, final=15, terminated=True, truncated=False" in out
assert "Uniform random: decisions=5, total=0.0, final=12, terminated=True, truncated=False" in out
rows = re.findall(r"^  (\d+): (\d+) / \w+ \((\d+)\) -> (\d+), reward=(\d+\.\d)", out, re.M)
# Verify the six known route transitions independently from the numbered map.
assert [(int(r[1]),int(r[2]),int(r[3]),float(r[4])) for r in rows[:6]] == [
    (0,1,4,0),(4,1,8,0),(8,2,9,0),(9,1,13,0),(13,2,14,0),(14,2,15,1)]
assert "Route rule: decisions=2, total=0.0, final=5, terminated=True, truncated=False" in run(edit(s,"4: DOWN","4: RIGHT"))
assert "Route rule: decisions=3, total=0.0, final=9, terminated=False, truncated=True" in run(edit(s,"SEED, LIMIT = 2, 20","SEED, LIMIT = 2, 3"))
assert "Route rule: decisions=6, total=1.0, final=15, terminated=True, truncated=True" in run(edit(s,"SEED, LIMIT = 2, 20","SEED, LIMIT = 2, 6"))

s = starters["save-energy-for-later"]
out = outputs["save-energy-for-later"]
assert "Always right: decisions=200, total=-200.0, terminated=False, truncated=True" in out
assert "Momentum rule: decisions=156, total=-156.0, terminated=True, truncated=False" in out
assert "1: Left (0) -> position=-0.548497, velocity=-0.000820, reward=-1.0" in out
assert "1: Right (2) -> position=-0.546497, velocity=0.001180, reward=-1.0" in out
assert out.count("initial position=-0.547678, velocity=0.000000") == 2
assert "Velocity-sign rule checks passed." in out
cut = run(edit(s,"SEED, LIMIT = 2, 200","SEED, LIMIT = 2, 80"))
assert "Always right: decisions=80, total=-80.0, terminated=False, truncated=True" in cut
assert "Momentum rule: decisions=80, total=-80.0, terminated=False, truncated=True" in cut
shift = run(edit(s,"SEED, LIMIT = 2, 200","SEED, LIMIT = 7, 200"))
assert "Momentum rule: decisions=102, total=-102.0, terminated=True, truncated=False" in shift
print("All nine actual sources, edited drafts, model transition and terminal/cutoff fixtures passed.")
