# Original Reinforcement Learning Lab standalone experiment.
import gymnasium as gym
import numpy as np

# Three distinct seed sets; never use the final set to choose the checkpoint.
TRAIN_SEED = 16
CHECKPOINTS = [5, 20, 40]
VALIDATION_SEEDS = list(range(190, 198))
HOLDOUT_SEEDS = list(range(73, 81))
TRAIN_CROSSING = 0.75
HOLDOUT_CROSSING = 0.75  # Try 0.25
LIMIT, GAMMA, ALPHA, EPSILON = 3, 0.9, 0.5, 0.4


def q_target(reward, terminated, next_max, gamma):
    return reward if terminated else reward + gamma * next_max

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
train_seeds = set(range(TRAIN_SEED, TRAIN_SEED + max(CHECKPOINTS)))
assert train_seeds.isdisjoint(VALIDATION_SEEDS)
assert train_seeds.isdisjoint(HOLDOUT_SEEDS)
assert set(VALIDATION_SEEDS).isdisjoint(HOLDOUT_SEEDS)
q, visits, curve, snapshots = train(max(CHECKPOINTS), q_target, TRAIN_CROSSING,
                                    TRAIN_SEED, LIMIT, GAMMA, ALPHA, EPSILON)
print("Training seeds", sorted(train_seeds))
print("Training trajectory: episode, cumulative decisions, return, discounted")
for row in curve:
    print(row["episode"], row["decisions"], row["total"], round(row["discounted"], 4))
print("Validation: checkpoint selection uses these seeds only", VALIDATION_SEEDS)
validation = []
for checkpoint in CHECKPOINTS:
    policy = freeze(snapshots[checkpoint])
    rows = evaluate(policy, TRAIN_CROSSING, VALIDATION_SEEDS, LIMIT, GAMMA)
    mean = np.mean([r["discounted"] for r in rows])
    print(checkpoint, policy, round(mean, 4))
    validation.append((mean, checkpoint, policy))
# Prefer the earlier checkpoint on a tie.
_, checkpoint, policy = max(validation, key=lambda v: (v[0], -v[1]))
before = q.copy(), visits.copy()
print("Selected checkpoint and frozen map:", checkpoint, policy)
print("Final holdout crossing chance", HOLDOUT_CROSSING)
describe("Frozen test policy", evaluate(policy, HOLDOUT_CROSSING, HOLDOUT_SEEDS, LIMIT, GAMMA))
describe("Always Forward", evaluate("Always Forward", HOLDOUT_CROSSING, HOLDOUT_SEEDS, LIMIT, GAMMA))
describe("Detour at Depot", evaluate("Detour at Depot", HOLDOUT_CROSSING, HOLDOUT_SEEDS, LIMIT, GAMMA))
assert np.array_equal(before[0], q) and np.array_equal(before[1], visits)
print("Training Q and visits unchanged by evaluation.")
