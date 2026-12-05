# Original Reinforcement Learning Lab standalone Python example.
import gymnasium as gym
import numpy as np

# Declare the experiment before looking at any results.
SEED = 16
TRAIN_EPISODES = 40
TRAIN_CROSSING = 0.75
HOLDOUT_CROSSING = 0.75  # Try 0.25; training stays .75.
HOLDOUT_EPISODES = 8
LIMIT = 3
GAMMA = 0.9
ALPHA = 0.5
EPSILON = 0.4
TRAIN_SEEDS = list(range(SEED, SEED + TRAIN_EPISODES))
TEST_SEEDS = list(range(SEED + 10_000, SEED + 10_000 + HOLDOUT_EPISODES))
assert not set(TRAIN_SEEDS) & set(TEST_SEEDS)


def train(method):
    q = np.zeros((4, 2))
    visits = np.zeros((4, 2), dtype=int)
    rng = np.random.default_rng(SEED + 100_000)
    env = make_env(TRAIN_CROSSING, LIMIT)
    for seed in TRAIN_SEEDS:
        state, info = env.reset(seed=seed)
        action, _ = choose(q[state], info["action_mask"], EPSILON, rng)
        for _ in range(LIMIT):
            next_state, reward, terminated, truncated, info = env.step(action)
            mask = info["action_mask"]
            if terminated:
                continuation, next_action = 0., None
            else:
                next_action, _ = choose(q[next_state], mask, EPSILON, rng)
                continuation = (q[next_state, next_action] if method == "SARSA"
                                else np.max(q[next_state, mask]))
            y = reward + GAMMA * continuation
            q[state, action] += ALPHA * (y - q[state, action])
            visits[state, action] += 1
            if terminated or truncated:
                break
            state, action = next_state, next_action
    env.close()
    return q, visits


def greedy_map(q):
    # Each row uses legal columns only; Goal has no selected action.
    policy = []
    for state in range(3):
        legal = np.flatnonzero(allowed(state))
        policy.append(int(legal[np.argmax(q[state, legal])]))
    return tuple(policy)


def evaluate(policy):
    # Evaluation receives only a frozen state -> action mapping, never the train Q.
    env = make_env(HOLDOUT_CROSSING, LIMIT)
    results = []
    for seed in TEST_SEEDS:
        state, info = env.reset(seed=seed)
        total, discounted = 0., 0.
        for t in range(LIMIT):
            action = policy[state]
            assert info["action_mask"][action]
            state, reward, terminated, truncated, info = env.step(action)
            total += reward
            discounted += GAMMA ** t * reward
            if terminated or truncated:
                break
        results.append((seed, total, discounted, t + 1, terminated, truncated))
    env.close()
    return results

# Supplied original Gymnasium model and helpers. Leave these
# unchanged unless the experiment explicitly asks you to edit them.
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

# Execute the experiment.
print("Gymnasium", gym.__version__, "NumPy", np.__version__)
print(f"Train crossing={TRAIN_CROSSING}, seeds={TRAIN_SEEDS}, "
      f"holdout crossing={HOLDOUT_CROSSING}, seeds={TEST_SEEDS}")
print(f"gamma={GAMMA}, alpha={ALPHA}, epsilon={EPSILON}, max steps={LIMIT}")
policies = {}
for method in ("SARSA", "Q-learning"):
    q, visits = train(method)
    saved_q, saved_visits = q.copy(), visits.copy()
    policy = greedy_map(q)
    policies[method] = evaluate(policy)
    assert np.array_equal(q, saved_q) and np.array_equal(visits, saved_visits)
    print(method, "training decisions", int(visits.sum()),
          "greedy map", [ACTIONS[a] for a in policy])
    print("  visits:", visits[:3].tolist())
policies["Always Forward"] = evaluate((0, 0, 0))
policies["Detour at Depot"] = evaluate((1, 0, 0))
for name, rows in policies.items():
    returns = [row[2] for row in rows]
    print(name, "raw (seed,total,discounted,steps,terminated,truncated):")
    print(rows)
    print(f"  mean discounted={np.mean(returns):.3f}, "
          f"range=[{min(returns):.3f},{max(returns):.3f}]")
print("Evaluation did not update training Q or counts.")
