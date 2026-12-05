# Original Reinforcement Learning Lab standalone example.
import gymnasium as gym

BASE_SEED = 0
TRIALS = 5  # Try 12
# A tiny standard FrozenLake map: Start next to Goal, remaining cells frozen.
env = gym.make("FrozenLake-v1", desc=["SG", "FF"], is_slippery=True,
               max_episode_steps=1)
returns = []
for seed in range(BASE_SEED, BASE_SEED+TRIALS):
    state, info = env.reset(seed=seed)
    next_state, reward, terminated, truncated, info = env.step(2)  # Right
    returns.append(reward)
    print("seed", seed, "next", next_state, "reward", reward,
          "terminal", terminated, "cutoff", truncated)
env.close()
print("Expected return (known model):", round(1/3, 6))
print("Sample mean:", sum(returns)/len(returns), "range:", max(returns)-min(returns),
      "n:", len(returns))
