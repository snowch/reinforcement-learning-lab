# Original Reinforcement Learning Lab standalone example.
import gymnasium as gym

# Change the list: 0=Left, 1=Down, 2=Right, 3=Up.
ACTIONS = [1, 1, 2, 1, 2, 2]  # Try [1, 2]

env = gym.make("FrozenLake-v1", map_name="4x4", is_slippery=False)
state, info = env.reset(seed=1)
print("Start observation:", state)
for action in ACTIONS:
    next_state, reward, terminated, truncated, info = env.step(action)
    print("Observation:", state, "Action:", action, "Reward:", reward,
          "Next:", next_state, "Terminal:", terminated, "Cutoff:", truncated)
    state = next_state
    if terminated or truncated:
        break
env.close()
