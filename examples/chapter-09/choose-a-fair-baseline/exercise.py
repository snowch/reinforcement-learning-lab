# Original Reinforcement Learning Lab standalone experiment.
import gymnasium as gym
import numpy as np

# Keep all trial settings and the metric the same across policies.
CROSSING = 0.75  # Try 0.25
SEEDS = list(range(73, 81))
LIMIT = 3
GAMMA = 0.9
POLICIES = ("Always Forward", "Detour at Depot", "Uniform legal")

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
print("Gymnasium", gym.__version__, "NumPy", np.__version__)
print("crossing chance", CROSSING, "limit", LIMIT, "gamma", GAMMA)
for policy in POLICIES:
    describe(policy, evaluate(policy, CROSSING, SEEDS, LIMIT, GAMMA))

# Known-model planning, not sampled training and not another trial.
# For this complete three-step route these are all deterministic paths.
expected_forward = CROSSING * (-1+GAMMA*4) + (1-CROSSING)*(-1-GAMMA*3+GAMMA**2*4)
expected_detour = -2+GAMMA*4
expected_junction_detour = -1-GAMMA*2+GAMMA**2*4
options = {"Always Forward": expected_forward, "Detour at Depot": expected_detour,
           "Detour at Junction": expected_junction_detour}
print("Model expectations (not trial observations):", {k: round(v,4) for k,v in options.items()})
print("Known-model planner chooses:", max(options, key=options.get))
