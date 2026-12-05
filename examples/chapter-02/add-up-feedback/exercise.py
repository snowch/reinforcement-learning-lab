# Original Reinforcement Learning Lab standalone example.
import gymnasium as gym

# Taxi actions: South=0, North=1, East=2, West=3, Pickup=4, Dropoff=5.
ACTIONS = [0,3,0,0,4,1,1,1,1,5]  # Try [5]*12
LIMIT = 12

env = gym.make("Taxi-v3", max_episode_steps=LIMIT)
state, info = env.reset(seed=2)
rewards = []
for action in ACTIONS:
    next_state, reward, terminated, truncated, info = env.step(action)
    rewards.append(reward)
    print(state, "action", action, "->", next_state, "reward", reward,
          "terminal", terminated, "cutoff", truncated)
    state = next_state
    if terminated or truncated:
        break
env.close()
print("Actual Gym rewards:", rewards, "undiscounted return:", sum(rewards))
