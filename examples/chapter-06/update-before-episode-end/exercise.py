# Original Reinforcement Learning Lab standalone experiment.
import numpy as np

HARVEST, SERVE = 0, 1
NAMES = ["Harvest", "Serve"]

P, GAMMA, ALPHA, BASE_SEED = .5, .5, .5, 2
EPISODES, LIMIT = 2, 100


def update(row, values, counts, gamma, alpha):
    state, _, reward, next_state, terminated, truncated = row
    old = values[state]
    next_value = 0.0 if terminated or truncated else values[next_state]  # TODO: true terminal only
    target = reward + gamma * next_value
    error = target - old
    values[state] += alpha * error
    counts[state] += 1
    return old, next_value, target, error, values[state]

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
# Same valid next state, independent external cutoff flag.
v, n = np.array([0., .4, 1.]), np.zeros(3, dtype=int)
fixture = update((2, SERVE, 2, 1, False, True), v, n, .5, .5)
print("Hand cutoff target", round(fixture[2], 6), "updated V", round(fixture[-1], 6))
assert np.isclose(fixture[-1], 1.6), "A nonterminal cutoff still has continuation."
terminal = update((1, SERVE, 2, 0, True, False), v, n, .5, .5)
assert terminal[2] == 2

settings(P, GAMMA, LIMIT)
assert 0 <= ALPHA <= 1 and 1 <= EPISODES <= 20
values, counts = np.zeros(3), np.zeros(3, dtype=int)
for episode in range(EPISODES):
    print("Actual episode", episode + 1, "seed", BASE_SEED + episode)
    for row in experience(1, P, BASE_SEED + episode, LIMIT, fixed_harvest_serve):
        old, next_value, target, error, new = update(row, values, counts, GAMMA, ALPHA)
        s, a, r, nxt, term, cut = row
        print(f"level {s} {NAMES[a]} reward {r} -> {nxt}; terminal={term} cutoff={cut}; old={old:.6g} next={next_value:.6g} target={target:.6g} error={error:.6g} new={new:.6g}")
print("Actual estimates", np.round(values, 6).tolist(), "counts", counts.tolist())
