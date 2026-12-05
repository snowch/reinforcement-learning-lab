# Original Reinforcement Learning Lab standalone experiment.
import gymnasium as gym
import numpy as np
import json

# Keep settings the same and remove only the continuation term.
TRAIN_SEED, MAX_EPISODES, DECISION_BUDGET = 16, 48, 48
HOLDOUT_SEEDS = list(range(73, 81))
CROSSING, LIMIT, GAMMA, ALPHA, EPSILON = 0.75, 3, 0.9, 0.5, 0.4


def full_target(reward, terminated, next_max, gamma):
    return reward if terminated else reward + gamma * next_max


def ablation_target(reward, terminated, next_max, gamma):
    return reward if terminated else reward + gamma * next_max  # TODO: remove continuation

# Supplied model and experiment helpers (complete source).
STATES = ("Depot", "Junction", "Sheltered", "Goal")
ACTIONS = ("Forward", "Detour")


def allowed(state):
    return np.array([state != 3, state < 2], dtype=bool)


class DetourRoute(gym.Env):
    observation_space = gym.spaces.Discrete(4)
    action_space = gym.spaces.Discrete(2)

    def __init__(self, crossing=0.75):
        self.crossing = crossing
        self.state = 0

    def reset(self, *, seed=None, options=None):
        super().reset(seed=seed)
        self.state = 0
        return self.state, {"action_mask": allowed(self.state)}

    def step(self, action):
        if not self.action_space.contains(action) or not allowed(self.state)[action]:
            raise ValueError("Choose a permitted action.")
        draw = self.np_random.random()  # one draw per transition
        if self.state == 0:
            self.state, reward = ((1, -1) if action == 0 else (2, -2))
        elif self.state == 1:
            if action == 1:
                self.state, reward = 2, -2
            else:
                self.state, reward = (3, 4) if draw < self.crossing else (2, -3)
        else:  # Sheltered: only Forward is permitted
            self.state, reward = 3, 4
        return self.state, reward, self.state == 3, False, {
            "action_mask": allowed(self.state)
        }


def make_env(crossing, limit):
    return gym.wrappers.TimeLimit(DetourRoute(crossing), max_episode_steps=limit)


def choose(values, mask, epsilon, rng):
    legal = np.flatnonzero(mask)
    if rng.random() < epsilon:
        return int(rng.choice(legal)), "explore"
    return int(legal[np.argmax(values[legal])]), "greedy"

def fixed_action(policy, state, mask, rng):
    if policy == "Uniform legal":
        return int(rng.choice(np.flatnonzero(mask)))
    if policy == "Always Forward":
        return 0
    if policy == "Detour at Depot":
        return 1 if state == 0 else 0
    return int(policy[state])  # frozen state-to-action map


def evaluate(policy, crossing, seeds, limit, gamma):
    rows = []
    env = make_env(crossing, limit)
    for seed in seeds:
        rng = np.random.default_rng(seed + 100000)
        state, info = env.reset(seed=seed)
        total = discounted = 0.0
        attempts = successes = 0
        for t in range(limit):
            action = fixed_action(policy, state, info["action_mask"], rng)
            assert info["action_mask"][action]
            previous = state
            state, reward, terminated, truncated, info = env.step(action)
            if previous == 1 and action == 0:
                attempts += 1
                successes += int(state == 3)
            total += reward
            discounted += gamma ** t * reward
            if terminated or truncated:
                break
        rows.append(dict(seed=seed, total=total, discounted=discounted,
                         steps=t+1, terminated=terminated, truncated=truncated,
                         attempts=attempts, successes=successes))
    env.close()
    return rows


def describe(name, rows):
    print(name, "seed | total | discounted | decisions | terminal | cutoff")
    for row in rows:
        print(row["seed"], row["total"], round(row["discounted"], 4),
              row["steps"], row["terminated"], row["truncated"])
    values = [r["discounted"] for r in rows]
    print("mean/min/max discounted:", *np.round([np.mean(values), min(values), max(values)], 4))
    print("crossing attempts/successes:", sum(r["attempts"] for r in rows),
          sum(r["successes"] for r in rows))

def train(episodes, target, crossing, seed, limit, gamma, alpha, epsilon, decision_budget=None):
    q = np.zeros((4, 2))
    visits = np.zeros((4, 2), dtype=int)
    policy_rng = np.random.default_rng(seed + 100000)
    env = make_env(crossing, limit)
    curve = []
    decisions = 0
    snapshots = {}
    for episode in range(1, episodes+1):
        state, info = env.reset(seed=seed + episode - 1)
        total = discounted = 0.0
        for t in range(limit):
            action, _ = choose(q[state], info["action_mask"], epsilon, policy_rng)
            next_state, reward, terminated, truncated, next_info = env.step(action)
            next_max = 0.0 if terminated else np.max(q[next_state][next_info["action_mask"]])
            old = q[state, action]
            q[state, action] += alpha * (target(reward, terminated, next_max, gamma) - old)
            visits[state, action] += 1
            decisions += 1
            total += reward
            discounted += gamma ** t * reward
            state, info = next_state, next_info
            budget_stop = decision_budget is not None and decisions >= decision_budget
            if terminated or truncated or budget_stop:
                break
        curve.append(dict(episode=episode, seed=seed+episode-1, decisions=decisions, total=total,
                          discounted=discounted, terminated=terminated, truncated=truncated,
                          budget_stop=budget_stop))
        snapshots[episode] = q.copy()
        if budget_stop:
            break
    env.close()
    return q, visits, curve, snapshots


def freeze(q):
    actions = []
    for state in range(3):
        legal = np.flatnonzero(allowed(state))
        actions.append(int(legal[np.argmax(q[state, legal])]))
    return tuple(actions)

# Execute the experiment.
assert set(range(TRAIN_SEED, TRAIN_SEED+MAX_EPISODES)).isdisjoint(HOLDOUT_SEEDS), "Keep training and holdout disjoint."
results = {}
for name, target in (("full", full_target), ("no continuation", ablation_target)):
    q, visits, curve, _ = train(MAX_EPISODES, target, CROSSING, TRAIN_SEED, LIMIT, GAMMA, ALPHA, EPSILON, DECISION_BUDGET)
    policy = freeze(q)
    holdout = evaluate(policy, CROSSING, HOLDOUT_SEEDS, LIMIT, GAMMA)
    print(name, "frozen policy", policy)
    print("Q rows (state, legal mask, estimates):")
    for state in range(3):
        print(STATES[state], allowed(state).tolist(), q[state].round(4).tolist())
    print("training: episode, cumulative decisions, discounted, terminal, cutoff, budget stop")
    for row in curve:
        print(row["episode"], row["decisions"], round(row["discounted"], 4), row["terminated"], row["truncated"], row["budget_stop"])
    assert curve[-1]["decisions"] == DECISION_BUDGET
    describe("holdout", holdout)
    results[name] = dict(q=q.tolist(), visits=visits.tolist(), curve=curve, policy=policy, holdout=holdout)
# Repeat the full program's training/evaluation with its declared seeds.
q, visits, curve, _ = train(MAX_EPISODES, full_target, CROSSING, TRAIN_SEED, LIMIT, GAMMA, ALPHA, EPSILON, DECISION_BUDGET)
policy = freeze(q)
repeat = dict(q=q.tolist(), visits=visits.tolist(), curve=curve, policy=policy,
              holdout=evaluate(policy, CROSSING, HOLDOUT_SEEDS, LIMIT, GAMMA))
assert repeat == results["full"]
print("Repeat with declared settings matches all recorded results.")
manifest = dict(gymnasium=gym.__version__, numpy=np.__version__, model="detour-v1",
                training_seed=TRAIN_SEED, max_episodes=MAX_EPISODES, decision_budget=DECISION_BUDGET, holdout_seeds=HOLDOUT_SEEDS,
                crossing=CROSSING, limit=LIMIT, gamma=GAMMA, alpha=ALPHA, epsilon=EPSILON,
                legal_mask=[allowed(state).tolist() for state in range(4)], results=results)
print("Experiment manifest:", json.dumps(manifest))
# Arithmetic check tests the same functions used by training.
full = 0.5 + 0.5 * (full_target(-1, False, 3, 0.9) - 0.5)
ablated = 0.5 + 0.5 * (ablation_target(-1, False, 3, 0.9) - 0.5)
print("fixture Q updates:", round(full, 4), round(ablated, 4))
assert np.isclose(full, 1.1) and np.isclose(ablated, -0.25), "Remove the continuation in the ablation."
