# Original Reinforcement Learning Lab standalone experiment.
import gymnasium as gym
import numpy as np

# Paired trials. Add more seeds without selecting only favorable outcomes.
BASE_SEED = 73
TRIALS = 4  # Try 12
CROSSING = 0.75
LIMIT, GAMMA = 3, 0.9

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

# Execute the experiment.
seeds = list(range(BASE_SEED, BASE_SEED + TRIALS))
forward = evaluate("Always Forward", CROSSING, seeds, LIMIT, GAMMA)
detour = evaluate("Detour at Depot", CROSSING, seeds, LIMIT, GAMMA)
assert [r["seed"] for r in forward] == [r["seed"] for r in detour]
differences = []
print("seed | Forward discounted | Detour discounted | difference")
for a, b in zip(forward, detour):
    d = a["discounted"] - b["discounted"]
    differences.append(d)
    print(a["seed"], round(a["discounted"], 4), round(b["discounted"], 4), round(d, 4))
print("paired mean difference:", round(float(np.mean(differences)), 4))
print("observed min/max:", round(min(differences), 4), round(max(differences), 4))
print("sample SD (spread, not a confidence interval):", round(float(np.std(differences, ddof=1)), 4))
print("wins/ties/losses:", sum(d>0 for d in differences), sum(d==0 for d in differences), sum(d<0 for d in differences))
# Calibration check applies only to actual crossing attempts.
attempts = sum(r["attempts"] for r in forward)
successes = sum(r["successes"] for r in forward)
print("supplied chance:", CROSSING, "observed success frequency:", round(successes / attempts, 4),
      "successes/attempts:", successes, attempts)
