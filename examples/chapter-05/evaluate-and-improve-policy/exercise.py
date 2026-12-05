# Original Reinforcement Learning Lab standalone experiment.
import numpy as np

HARVEST, SERVE = 0, 1
NAMES = ["Harvest", "Serve"]

P, GAMMA = 0.5, 0.5
INITIAL_POLICY = [HARVEST, SERVE]
TOLERANCE, MAX_ITERATIONS = 1e-8, 20


def improve(values, p, gamma):
    q = candidates(values, p, gamma)
    return np.argmin(q, axis=1)  # TODO: improve greedily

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
assert 1 <= MAX_ITERATIONS <= 20 and 0 < TOLERANCE <= 1e-8
assert len(INITIAL_POLICY) == 2 and all(a in (HARVEST, SERVE) for a in INITIAL_POLICY)
fixture = evaluate_policy([HARVEST, SERVE], .5, .5)
print("Hand policy values", np.round(fixture, 6).tolist())
assert np.allclose(fixture, [0, 4/7, 16/7])
assert np.array_equal(improve(fixture, .5, .5), [SERVE, SERVE]), "Choose the largest backup after evaluating."

policy = np.array(INITIAL_POLICY)
for iteration in range(1, MAX_ITERATIONS + 1):
    values = evaluate_policy(policy, P, GAMMA)
    q = candidates(values, P, GAMMA)
    proposed = improve(values, P, GAMMA)
    selected = q[np.arange(2), policy]
    evaluation_residual = np.max(np.abs(values[1:] - selected))
    optimality_residual = np.max(np.abs(values[1:] - q.max(axis=1)))
    stable = np.array_equal(policy, proposed)
    print(f"Iteration {iteration}: evaluated {policy_name(policy)} values={np.round(values, 6).tolist()}")
    print("  Q rows", np.round(q, 6).tolist(), "improved", policy_name(proposed))
    print(f"  evaluation residual={evaluation_residual:.9g}; optimality residual={optimality_residual:.9g}")
    if stable and evaluation_residual <= TOLERANCE and optimality_residual <= TOLERANCE:
        break
    policy = proposed
converged = stable and evaluation_residual <= TOLERANCE and optimality_residual <= TOLERANCE
print("Converged:", bool(converged))
