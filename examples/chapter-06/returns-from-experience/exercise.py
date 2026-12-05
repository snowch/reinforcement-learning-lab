# Original Reinforcement Learning Lab standalone experiment.
import numpy as np

HARVEST, SERVE = 0, 1
NAMES = ["Harvest", "Serve"]

P, GAMMA, BASE_SEED = .5, .5, 2
EPISODES, LIMIT = 1, 100


def return_to_go(rows, gamma):
    # A row is (state, action, reward, next state, terminated, truncated).
    returns = np.zeros(len(rows))
    future = 0.0
    for i in range(len(rows) - 1, -1, -1):
        future = rows[i][2] + gamma * future
        returns[i] = future
    return returns


def selected_returns(rows, gamma, first_visit):
    """Choose which observed returns enter the estimate."""
    seen = set()  # remember states already visited in this episode
    selected = []
    for row, observed in zip(rows, return_to_go(rows, gamma)):
        state = row[0]
        skip = False  # TODO: skip later visits in first-visit MC
        if skip:
            continue
        seen.add(state)
        selected.append((state, observed))
    return selected

# Supplied small energy model and helpers.
def settings(p, gamma, limit):
    assert 0 <= p <= 1 and 0 <= gamma <= 0.95 and 1 <= limit <= 100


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


def experience(start, p, seed, limit, choose):
    """Yield experience one transition at a time; no model probabilities in it."""
    assert start in (1, 2)
    rng = np.random.default_rng(seed)
    state = start
    for step in range(1, limit + 1):
        action = choose(state)
        row = sample_step(state, action, p, rng, step, limit)
        yield row
        state = row[3]
        if row[4] or row[5]:
            return


def display_trace(rows):
    for i, (s, a, r, nxt, term, cut) in enumerate(rows, 1):
        print(f"{i}: level {s} {NAMES[a]} reward {r} -> {nxt}; terminal={term} cutoff={cut}")


def fixed_harvest_serve(state):
    return HARVEST if state == 1 else SERVE


def always_serve(state):
    return SERVE

# Execute the experiment.
fixture = [(1, HARVEST, 0, 2, False, False), (2, SERVE, 2, 1, False, False),
           (1, HARVEST, 0, 0, True, False)]
print("Hand return-to-go", return_to_go(fixture, .5).tolist())
assert np.allclose(return_to_go(fixture, .5), [1, 2, 0])
assert selected_returns(fixture, .5, True) == [(1, 1), (2, 2)], "First visit uses earliest appearance only."

settings(P, GAMMA, LIMIT)
assert 1 <= EPISODES <= 20
for first in (True, False):
    values, counts = np.zeros(3), np.zeros(3, dtype=int)
    name = "First visit" if first else "Every visit"
    skipped = 0
    for episode in range(EPISODES):
        rows = list(experience(1, P, BASE_SEED + episode, LIMIT, fixed_harvest_serve))
        print(name, "actual episode", episode + 1, "seed", BASE_SEED + episode)
        display_trace(rows)
        if not rows[-1][4]:
            skipped += 1
            print("Incomplete episode: no MC updates, unknown tail.")
            continue
        print("Return-to-go", np.round(return_to_go(rows, GAMMA), 6).tolist())
        for state, observed in selected_returns(rows, GAMMA, first):
            old = values[state]
            counts[state] += 1
            values[state] += (observed - old) / counts[state]
            print(f"  update level {state}, return={observed:.6g}, old={old:.6g}, new={values[state]:.6g}")
    print(name, "values", np.round(values, 6).tolist(), "counts", counts.tolist(), "incomplete excluded", skipped)
