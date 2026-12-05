# Original Reinforcement Learning Lab standalone example.
import gymnasium as gym
import random

BASE_SEED = 1
TRIALS = 4
LIMIT = 8  # Try 4
DIRECT = {0:1, 4:1, 8:2, 9:1, 13:2, 14:2}  # state -> action

# Both policies use the actual standard deterministic Gymnasium environment.
env = gym.make("FrozenLake-v1", map_name="4x4", is_slippery=False,
               max_episode_steps=LIMIT)
for policy in ("Direct", "Random"):
    returns, arrivals = [], 0
    for seed in range(BASE_SEED, BASE_SEED+TRIALS):
        policy_rng = random.Random(seed+100000)
        state, info = env.reset(seed=seed)
        total = 0
        for t in range(LIMIT):
            # Direct arrives after six actions; shorter limits can cut it off.
            action = DIRECT.get(state, 0) if policy == "Direct" else policy_rng.randrange(4)
            state, reward, terminated, truncated, info = env.step(action)
            total += reward
            if terminated or truncated:
                break
        arrived = total == 1
        arrivals += int(arrived)
        returns.append(total)
        print(policy, "seed", seed, "return", total, "decisions", t+1,
              "arrived", arrived, "terminal", terminated, "cutoff", truncated)
    print(policy, "arrivals", arrivals, "mean/min/max", sum(returns)/len(returns), min(returns), max(returns))
env.close()
