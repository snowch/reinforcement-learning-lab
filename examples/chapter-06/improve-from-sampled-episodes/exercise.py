# Original Reinforcement Learning Lab standalone experiment.
import numpy as np

HARVEST, SERVE = 0, 1
NAMES = ["Harvest", "Serve"]

P, GAMMA, BASE_SEED = .5, .5, 2
EPISODES, LIMIT, EPSILON = 40, 100, .2
HOLDOUT_SEEDS = list(range(1001, 1009))


def return_to_go(rows, gamma):
    # A row is (state, action, reward, next state, terminated, truncated).
    returns = np.zeros(len(rows))
    future = 0.0
    for i in range(len(rows) - 1, -1, -1):
        future = rows[i][2] + gamma * future
        returns[i] = future
    return returns


def mc_control_update(rows, q, counts, gamma):
    """First visit of each state/action pair, complete episode only."""
    if not rows[-1][4]:
        return []
    seen, updates = set(), []  # remember state/action pairs already used
    for row, observed in zip(rows, return_to_go(rows, gamma)):
        state, action = row[:2]
        key = state  # TODO: use a state/action pair
        if key in seen:
            continue
        seen.add(key)
        old = q[state, action]
        counts[state, action] += 1
        q[state, action] += (observed - old) / counts[state, action]
        updates.append((state, action, float(observed), float(old), float(q[state, action])))
    return updates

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
# Hand trace revisits the state with a different action: both cells update.
fixture = [(1, HARVEST, 0, 2, False, False), (2, SERVE, 2, 1, False, False),
           (1, SERVE, 2, 0, True, False)]
q, counts = np.zeros((3, 2)), np.zeros((3, 2), dtype=int)
mc_control_update(fixture, q, counts, .5)
print("Hand state/action Q", q.tolist(), "counts", counts.tolist())
assert np.allclose(q, [[0, 0], [1.5, 2], [0, 3]]), "First visit is of a state/action pair, not just a state."
assert counts.sum() == 3

settings(P, GAMMA, LIMIT)
assert 1 <= EPISODES <= 100 and 0 <= EPSILON <= 1
assert len(HOLDOUT_SEEDS) == len(set(HOLDOUT_SEEDS)) and 1 <= len(HOLDOUT_SEEDS) <= 20
training_seeds = list(range(BASE_SEED, BASE_SEED + EPISODES))
assert set(training_seeds).isdisjoint(HOLDOUT_SEEDS), "Use distinct training and holdout seeds."
q[:], counts[:] = 0, 0
completed = truncated = decisions = 0
for seed in training_seeds:
    # Separate exploration RNG from the environment stream.
    policy_rng = np.random.default_rng(np.random.SeedSequence([seed, 1]))
    def choose(state):
        explore = policy_rng.random() < EPSILON
        random_action = policy_rng.integers(2)
        return int(random_action if explore else np.argmax(q[state]))
    rows = list(experience(1, P, seed, LIMIT, choose))
    decisions += len(rows)
    completed += int(rows[-1][4])
    truncated += int(rows[-1][5])
    updates = mc_control_update(rows, q, counts, GAMMA)
    if seed == BASE_SEED:
        print("Actual first training episode, seed", seed)
        display_trace(rows)
        if not rows[-1][4]:
            print("Incomplete episode: no MC updates.")
        for s, a, observed, old, new in updates:
            print(f"  update level {s}/{NAMES[a]}, return={observed:.6g}, old={old:.6g}, new={new:.6g}")
print("Training seeds", training_seeds, "start level 1")
print("Training episodes", EPISODES, "decisions", decisions, "completed", completed, "incomplete excluded", truncated)
print("Learned Q", np.round(q, 6).tolist(), "counts", counts.tolist())
# Freeze a copy: evaluation does not call the update.
frozen = np.argmax(q[1:], axis=1).copy()
before_q, before_counts = q.copy(), counts.copy()
print("Frozen greedy map", [NAMES[a] for a in frozen])
print("Holdout seeds", HOLDOUT_SEEDS)
for start in (1, 2):
    for name, policy in (("Learned", lambda s: int(frozen[s - 1])), ("Serve rule", always_serve), ("Harvest/Serve rule", fixed_harvest_serve)):
        returns, endings = [], []
        for seed in HOLDOUT_SEEDS:
            rows = list(experience(start, P, seed, LIMIT, policy))
            rewards = [row[2] for row in rows]
            returns.append(sum(GAMMA ** t * r for t, r in enumerate(rewards)))
            endings.append("terminal" if rows[-1][4] else "cutoff")
        print(f"{name} start {start} actual returns", np.round(returns, 6).tolist(),
              "endings", endings, "mean finite prefix", np.mean(returns))
assert np.array_equal(q, before_q) and np.array_equal(counts, before_counts)
print("Training Q and counts unchanged by holdout.")
