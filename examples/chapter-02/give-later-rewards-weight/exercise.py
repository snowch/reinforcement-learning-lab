# Original Reinforcement Learning Lab standalone example.
import gymnasium as gym

# East at the initial Taxi location is blocked by a wall; it costs one step.
DELAY = 0
GAMMAS = [0,.5,1]  # Try [0,.25,1]
ACTIONS = [2]*DELAY + [0,3,0,0,4,1,1,1,1,5]

env = gym.make("Taxi-v3", max_episode_steps=12)
state, info = env.reset(seed=2)
rewards = []
for action in ACTIONS:
    state, reward, terminated, truncated, info = env.step(action)
    rewards.append(reward)
    if terminated or truncated:
        break
env.close()
print("Actual recorded Gym rewards:", rewards)
print("Undiscounted return:", sum(rewards))
# Calculate different objectives on the same recorded data, without stepping again.
for gamma in GAMMAS:
    weights = [gamma**t for t in range(len(rewards))]
    contributions = [r*w for r,w in zip(rewards, weights)]
    print("gamma", gamma, "weights", weights, "contributions", contributions,
          "discounted return", sum(contributions))
