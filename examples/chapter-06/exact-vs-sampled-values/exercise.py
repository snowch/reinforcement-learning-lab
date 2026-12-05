# Original Reinforcement Learning Lab standalone experiment.
import numpy as np

HARVEST, SERVE = 0, 1
NAMES = ["Harvest", "Serve"]

P, GAMMA, ALPHA = .5, .5, .5
SEEDS = [2, 102, 202]
EPISODES = 4  # Try 40
LIMIT = 100


def mean_absolute_error(values, exact):
    return np.mean(np.abs(values[1:] - exact[1:]))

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

def expected_backup(state, action, values, p, gamma):
    return sum(prob * (reward + gamma * values[nxt])
               for nxt, reward, prob in model_row(state, action, p))


def candidates(values, p, gamma):
    # Only levels 1 and 2 have actions; terminal has no Q row.
    return np.array([[expected_backup(s, a, values, p, gamma)
                      for a in (HARVEST, SERVE)] for s in (1, 2)])


def evaluate_policy(policy, p, gamma):
    """Solve (I - gamma * T_pi) @ V = r_pi for levels 1 and 2."""
    # T_pi is the fixed policy transition matrix, not scalar harvest P.
    # Terminal level 0 has V=0, so it contributes no continuation column.
    matrix = np.eye(2)
    rewards = np.zeros(2)
    for s, action in enumerate(policy, 1):
        for nxt, reward, prob in model_row(s, action, p):
            rewards[s - 1] += prob * reward
            if nxt != 0:
                matrix[s - 1, nxt - 1] -= gamma * prob
    return np.r_[0.0, np.linalg.solve(matrix, rewards)]


def policy_name(policy):
    return [NAMES[int(a)] for a in policy]

def return_to_go(rows, gamma):
    # A row is (state, action, reward, next state, terminated, truncated).
    returns = np.zeros(len(rows))
    future = 0.0
    for i in range(len(rows) - 1, -1, -1):
        future = rows[i][2] + gamma * future
        returns[i] = future
    return returns


def mc_predict(rows, values, counts, gamma, method):
    """Learns from actual complete episode only; no model probabilities."""
    if not rows[-1][4]:
        return []
    seen, updates = set(), []  # remember states already used this episode
    for row, observed in zip(rows, return_to_go(rows, gamma)):
        state = row[0]
        if method == "first" and state in seen:
            continue
        seen.add(state)
        old = values[state]
        counts[state] += 1
        values[state] += (observed - old) / counts[state]
        updates.append((state, float(observed), float(old), float(values[state])))
    return updates


def td_predict(row, values, counts, gamma, alpha):
    """Called for each observed transition, before requesting the next one."""
    state, _, reward, nxt, term, _ = row
    old = values[state]
    next_value = 0.0 if term else values[nxt]
    target = reward + gamma * next_value
    error = target - old
    values[state] += alpha * error
    counts[state] += 1
    return (state, float(old), float(next_value), float(target), float(error), float(values[state]))


def fit_prediction(method, start, p, seed, episodes, limit, gamma, alpha):
    """Fixed behavior policy; learner updates cannot affect sampled choices."""
    values = np.zeros(3)
    counts = np.zeros(3, dtype=int)
    decisions = completed = cutoffs = 0
    for episode in range(episodes):
        rows = []
        for row in experience(start, p, seed + episode, limit, fixed_harvest_serve):
            rows.append(row)
            if method == "td":
                td_predict(row, values, counts, gamma, alpha)
        if method != "td":
            mc_predict(rows, values, counts, gamma, method)
        decisions += len(rows)
        completed += int(rows[-1][4])
        cutoffs += int(rows[-1][5])
    return values, counts, completed, cutoffs, decisions

# Execute the experiment.
settings(P, GAMMA, LIMIT)
assert 1 <= EPISODES <= 100 and 2 <= len(SEEDS) <= 10 and len(SEEDS) == len(set(SEEDS))
assert 0 <= ALPHA <= 1
episode_seeds = [base + episode for base in SEEDS for episode in range(EPISODES)]
assert len(episode_seeds) == len(set(episode_seeds)), "Choose base seeds with disjoint episode ranges."
# Oracle is calculated separately from the learner's sampled fits.
exact = evaluate_policy([HARVEST, SERVE], P, GAMMA)
print("Known-model fixed-policy oracle", np.round(exact, 6).tolist())
print("MAE includes internal initialized zeros for unseen states; counts identify them.")
print("Base seeds", SEEDS, "attempts each", EPISODES, "limit", LIMIT, "start 1",
       "disjoint episode ranges", [(base, base + EPISODES - 1) for base in SEEDS])
for method in ("first", "every", "td"):
    errors = []
    for seed in SEEDS:
        values, counts, complete, cutoff, decisions = fit_prediction(method, 1, P, seed, EPISODES, LIMIT, GAMMA, ALPHA)
        mae = mean_absolute_error(values, exact)
        errors.append(mae)
        print(f"{method} seed={seed} V={np.round(values, 6).tolist()} counts={counts.tolist()} completed={complete} cutoff={cutoff} decisions={decisions} MAE={mae:.6f}")
    print(f"{method} mean/min/max MAE", np.round([np.mean(errors), min(errors), max(errors)], 6).tolist())
