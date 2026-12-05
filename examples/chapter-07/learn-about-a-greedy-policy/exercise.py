# Original Reinforcement Learning Lab standalone Python example.
import gymnasium as gym
import numpy as np

# Experiment settings: change one at a time.
SEED = 16
EPISODES = 6
LIMIT = 3
CROSSING = 0.75
GAMMA = 0.9
ALPHA = 0.5
EPSILON = 0.4


def target(reward, next_values, next_mask, next_action, terminated, gamma):
    if terminated:
        return reward                  # no future action at Goal
    return reward + gamma * next_values[next_action]  # TODO: use legal maximum


def update(before, reward, next_values, next_mask, next_action, terminated, gamma, alpha):
    y = target(reward, next_values, next_mask, next_action, terminated, gamma)
    return y, before + alpha * (y - before)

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
q = np.zeros((4, 2))
visits = np.zeros((4, 2), dtype=int)
rng = np.random.default_rng(SEED + 100_000)  # separate behavior stream
env = make_env(CROSSING, LIMIT)
print(f"Training seeds {list(range(SEED, SEED + EPISODES))}")
for ep in range(EPISODES):
    state, info = env.reset(seed=SEED + ep)
    action, reason = choose(q[state], info["action_mask"], EPSILON, rng)
    for t in range(LIMIT):
        next_state, reward, terminated, truncated, info = env.step(action)
        mask = info["action_mask"]
        next_action, next_reason = (None, "terminal") if terminated else choose(
            q[next_state], mask, EPSILON, rng
        )
        before = q[state, action]
        selected_q = 0 if terminated else q[next_state, next_action]
        max_q = 0 if terminated else np.max(q[next_state, mask])
        y, after = update(before, reward, q[next_state], mask, next_action,
                          terminated, GAMMA, ALPHA)
        q[state, action] = after
        visits[state, action] += 1
        selected = "none" if next_action is None else ACTIONS[next_action]
        print(f"ep {ep+1} step {t+1}: {STATES[state]}/{ACTIONS[action]} ({reason})"
              f" r={reward} -> {STATES[next_state]} | next={selected} ({next_reason})"
              f" selectedQ={selected_q:.3f} maxQ={max_q:.3f} target={y:.3f}"
              f" Q {before:.3f}->{after:.3f} | term={terminated} cut={truncated}")
        if terminated or truncated:
            break  # a cutoff continuation proposal is not executed
        state, action, reason = next_state, next_action, next_reason
env.close()
for s in range(4):
    row = [f"{ACTIONS[a]}={q[s,a]:.3f} (n={visits[s,a]})"
           for a in np.flatnonzero(allowed(s))]
    print(STATES[s], ", ".join(row) or "no actions")

# Independent arithmetic fixture. These values are declared inputs, not learned Q.
y, new = update(0.5, -1, np.array([3., 1.]), np.array([True, True]), 1,
                False, 0.9, 0.5)
print(f"Fixture target={y:.3f}, updated Q={new:.3f}")
assert np.isclose(y, 1.7), "Check the next-state target."
assert np.isclose(new, 1.1), "Check the chosen-cell update."
for rate in (0., 1.):
    y, new = update(0.5, -1, np.array([3., 1.]), np.array([True, True]), 1,
                    False, 0.9, rate)
    assert np.isclose(new, 0.5 if rate == 0 else y)
y, new = update(1., 4, np.array([9., 9.]), np.array([False, False]), None,
                True, 0.9, 0.5)
assert np.isclose(y, 4.) and np.isclose(new, 2.5)
print("Arithmetic checks passed (nonterminal, alpha 0/1, terminal).")
