# Original Reinforcement Learning Lab standalone experiment.
import numpy as np

HARVEST, SERVE = 0, 1
NAMES = ["Harvest", "Serve"]

P, SEED = 0.5, 2
GAMMA = 0.5  # Try 0.25
LIMIT = 8


def discounted_return(rewards, gamma):
    return sum(gamma ** t * reward for t, reward in enumerate(rewards))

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
settings(P, GAMMA, LIMIT)
hand = discounted_return([3, 1], .5)
print("Hand rewards [3, 1] discounted return", hand)
assert np.isclose(hand, 3.5)
values = evaluate_policy([SERVE, SERVE], P, GAMMA)
print("Known-model Serve values:", np.round(values, 6).tolist())
for start in (1, 2):
    rows = list(experience(start, P, SEED, LIMIT, always_serve))
    rewards = [row[2] for row in rows]
    observed = discounted_return(rewards, GAMMA)
    print("Actual Serve start", start, "rewards", rewards, "return", observed)
    assert np.isclose(observed, values[start])

# A different fixed policy can have stochastic returns.
other = evaluate_policy([HARVEST, SERVE], P, GAMMA)
print("Known-model Harvest/Serve values:", np.round(other, 6).tolist())
for seed in (SEED, 9):
    rows = list(experience(1, P, seed, LIMIT, fixed_harvest_serve))
    print("Actual Harvest/Serve seed", seed, "rewards", [row[2] for row in rows],
          "return", discounted_return([row[2] for row in rows], GAMMA),
          "terminal", rows[-1][4], "cutoff", rows[-1][5])
