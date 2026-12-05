# Original Reinforcement Learning Lab standalone experiment.
import numpy as np

HARVEST, SERVE = 0, 1
NAMES = ["Harvest", "Serve"]

P, GAMMA = 0.5, 0.5
TOLERANCE, MAX_SWEEPS = 1e-8, 1000


def sweep(old_values, p, gamma):
    q = candidates(old_values, p, gamma)
    # Use ONLY the old table for every next-state backup.
    best = np.min(q, axis=1)  # TODO: choose largest legal backup
    return np.r_[0., best]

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

# Execute the experiment.
settings(P, GAMMA, 1)
assert 1 <= MAX_SWEEPS <= 1000 and 0 < TOLERANCE <= 1e-8
fixture = sweep(np.zeros(3), .5, .5)
print("Hand first sweep", fixture.tolist())
assert np.allclose(fixture, [0, 2, 2]), "Choose the largest legal backup."

values = np.zeros(3)
for iteration in range(1, MAX_SWEEPS + 1):
    old = values
    values = sweep(old, P, GAMMA)
    residual = float(np.max(np.abs(values - old)))
    if iteration <= 3 or residual <= TOLERANCE or iteration == MAX_SWEEPS:
        print(f"Sweep {iteration}: old={np.round(old, 6).tolist()}, new={np.round(values, 6).tolist()}, change={residual:.10g}")
    if residual <= TOLERANCE:
        break
print("Converged:", residual <= TOLERANCE, "sweeps", iteration)
q = candidates(values, P, GAMMA)
policy = np.argmax(q, axis=1)
print("Candidate greedy policy", policy_name(policy))
print("Values (planning, not sampled):", np.round(values, 6).tolist())
if P == 1:
    rows = list(experience(1, P, 2, 4, fixed_harvest_serve))
    rewards = [row[2] for row in rows]
    print("Actual four-decision prefix of Harvest/Serve", rewards,
          "discounted return", sum(GAMMA ** t * r for t, r in enumerate(rewards)),
          "terminal", rows[-1][4], "cutoff", rows[-1][5])
