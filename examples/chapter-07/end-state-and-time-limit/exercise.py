# Original Reinforcement Learning Lab standalone Python example.
import gymnasium as gym
import numpy as np

# Diagnostic Q values below are declared by us, not trained estimates.
GAMMA = 0.9
ALPHA = 0.5


def target(reward, values, mask, terminated, truncated):
    if terminated or truncated:  # TODO: distinguish the flags
        return reward
    return reward + GAMMA * np.max(values[mask])


def inspect(label, before, result, q_next):
    state, reward, terminated, truncated, info = result
    mask = info["action_mask"]
    y = target(reward, np.array(q_next), mask, terminated, truncated)
    after = before + ALPHA * (y - before)
    print(f"{label}: next={STATES[state]} reward={reward} "
          f"terminated={terminated} truncated={truncated}")
    print(f"  mask={mask.tolist()} q_next={q_next} target={y:.3f} "
          f"updated Q={after:.3f}")
    return y, after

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

# Execute the experiment.
# TimeLimit stops a live Junction state after one actual movement.
env = make_env(0.75, limit=1)
env.reset(seed=16)
result = env.step(0)
y_cut, after_cut = inspect("External cutoff", 0.5, result, [3., 1.])
assert result[2] is False and result[3] is True
env.close()

# Detour then Forward reaches Goal naturally at the same limit.
env = make_env(0.75, limit=2)
env.reset(seed=16)
env.step(1)
result = env.step(0)
y_end, after_end = inspect("Natural endpoint", 1., result, [9., 9.])
assert result[2] is True  # TimeLimit may also report truncated here.
env.close()

# Crossing p=0 gives a reproducible failed crossing to Shelter at the cutoff.
# 100 is a diagnostic sentinel for the illegal Detour cell, not a learned value.
env = make_env(0., limit=2)
env.reset(seed=16)
env.step(0)
result = env.step(0)
y_mask, after_mask = inspect("Only legal next action", 2., result, [2., 100.])
assert result[4]["action_mask"].tolist() == [True, False]
env.close()

assert np.isclose(y_cut, 1.7) and np.isclose(after_cut, 1.1), "Do not erase cutoff continuation."
assert np.isclose(y_end, 4.) and np.isclose(after_end, 2.5), "Goal has no continuation."
assert np.isclose(y_mask, -1.2) and np.isclose(after_mask, 0.4), "Maximize over legal actions."
print("All terminal, cutoff and action-mask checks passed.")
