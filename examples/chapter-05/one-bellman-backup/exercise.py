# Original Reinforcement Learning Lab standalone experiment.
import numpy as np

HARVEST, SERVE = 0, 1
NAMES = ["Harvest", "Serve"]

P, GAMMA = 0.5, 0.5
VALUES = np.array([0., 2., 3.])  # continuation under Serve at gamma .5


def backup(row, values, gamma):
    terms = [
        reward + gamma * values[nxt]  # TODO: weight by prob
        for nxt, reward, prob in row
    ]
    return sum(terms), terms

# Supplied small energy model and helpers.
def model_row(state, action, p):
    """All possibilities: (next state, reward, probability). No sampling."""
    if state not in (1, 2) or action not in (HARVEST, SERVE):
        raise ValueError("Choose a legal action at a nonterminal level.")
    if action == SERVE:
        return [(state - 1, 2, 1.0)]
    return [(min(state + 1, 2), 0, p), (state - 1, 0, 1 - p)]


def settings(p, gamma, limit):
    assert 0 <= p <= 1 and 0 <= gamma <= 0.95 and 1 <= limit <= 100

# Execute the experiment.
# Hand fixture first; independent of the experiment's settings below.
fixture_row = [(1, 1, .25), (0, 1, .75)]
fixture_value, fixture_terms = backup(fixture_row, [0., 4.], .5)
print("Hand fixture weighted terms", fixture_terms, "sum", fixture_value)
assert np.isclose(fixture_value, 1.5), "Weight each branch by its probability."

settings(P, GAMMA, 1)
for state in (1, 2):
    for action in (HARVEST, SERVE):
        row = model_row(state, action, P)
        total, terms = backup(row, VALUES, GAMMA)
        print(f"Level {state} / {NAMES[action]} expected backup:")
        for (nxt, reward, prob), term in zip(row, terms):
            print(f"  p={prob:.2f}, reward={reward}, V({nxt})={VALUES[nxt]:.2f}, contribution={term:.4f}")
        print(f"  expected Q = {total:.4f}")
