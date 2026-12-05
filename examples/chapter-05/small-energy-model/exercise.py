# Original Reinforcement Learning Lab standalone experiment.
import numpy as np

HARVEST, SERVE = 0, 1
NAMES = ["Harvest", "Serve"]

P = 0.5  # Try 0.75           # probability Harvest succeeds
START = 1  # Try 2       # starting level
SEED = 2
LIMIT = 8
ACTIONS = [HARVEST]  # choose the actions to actually execute

# Supplied small energy model and helpers.
def model_row(state, action, p):
    """All possibilities: (next state, reward, probability). No sampling."""
    if state not in (1, 2) or action not in (HARVEST, SERVE):
        raise ValueError("Choose a legal action at a nonterminal level.")
    if action == SERVE:
        return [(state - 1, 2, 1.0)]
    return [(min(state + 1, 2), 0, p), (state - 1, 0, 1 - p)]


def sample_step(state, action, p, rng, step, limit):
    """Sample just one actual transition, including separate stopping flags."""
    if state not in (1, 2) or action not in (HARVEST, SERVE):
        raise ValueError("Choose a legal action at a nonterminal level.")
    draw = rng.random()  # one per decision, even for deterministic Serve
    if action == SERVE:
        next_state, reward = state - 1, 2
    else:
        next_state = min(state + 1, 2) if draw < p else state - 1
        reward = 0
    terminated = next_state == 0
    truncated = not terminated and step == limit
    # The yielded tuple is the actual record; zero-based index 2 is reward.
    return (state, action, reward, next_state, terminated, truncated)


def display_trace(rows):
    for i, (s, a, r, nxt, term, cut) in enumerate(rows, 1):
        print(f"{i}: level {s} {NAMES[a]} reward {r} -> {nxt}; terminal={term} cutoff={cut}")

# Execute the experiment.
assert 0 <= P <= 1 and 1 <= LIMIT <= 100
assert START in (1, 2)
for action in (HARVEST, SERVE):
    row = model_row(START, action, P)
    assert np.isclose(sum(item[2] for item in row), 1)
    print(f"Level {START} / {NAMES[action]} model row (not sampled):")
    for nxt, reward, prob in row:
        print(f"  next {nxt}, reward {reward}, probability {prob:.2f}")

print("Actual chosen actions, seed", SEED)
rng = np.random.default_rng(SEED)
state, rows = START, []
for i, action in enumerate(ACTIONS, 1):
    row = sample_step(state, action, P, rng, i, LIMIT)
    rows.append(row)
    state = row[3]
    if row[4] or row[5]:
        break
display_trace(rows)
if state == 0:
    print("Natural terminal: no available actions.")
elif rows and rows[-1][5]:
    print("External cutoff, although the next level has available actions.")
else:
    print("Chosen action list finished; this alone is not a model terminal or cutoff.")
