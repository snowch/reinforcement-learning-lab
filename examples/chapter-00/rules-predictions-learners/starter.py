# Original Reinforcement Learning Lab standalone example.
import gymnasium as gym

ATTEMPTS = 8
SEED = 1
# Two entire routes, not individual actions in the inner environment.
ROUTES = [[1,1,2,1,2,2], [1,2]]


def choose(count, totals):
    if count[0] == 0:
        return 0  # try route A first
    if count[1] == 0:
        return 1  # try route B next
    # Choose using observed mean returns, not the map's hidden outcomes.
    return 1 if totals[1]/count[1] > totals[0]/count[0] else 0


def trip(env, route, seed):
    state, info = env.reset(seed=seed)
    total = 0
    for action in route:
        state, reward, terminated, truncated, info = env.step(action)
        total += reward
        if terminated or truncated:
            break
    return total


# Fixed and learner face the same genuine environment and seed list.
env = gym.make("FrozenLake-v1", map_name="4x4", is_slippery=False)
for policy in ("Fixed", "Learner"):
    count, totals = [0,0], [0,0]
    print(policy)
    for attempt in range(ATTEMPTS):
        means = [totals[i]/count[i] if count[i] else None for i in range(2)]
        route = 0 if policy == "Fixed" else choose(count, totals)
        feedback = trip(env, ROUTES[route], SEED+attempt)
        count[route] += 1
        totals[route] += feedback
        print(attempt+1, "before means", means, "route", "AB"[route], "feedback", feedback)
    print("Counts", count, "total reward", sum(totals))
env.close()
# Check that the learner really can prefer route B given different feedback.
assert choose([2,2], [0,2]) == 1, "Choose the larger observed mean."
print("Mean-based choice fixture passed.")
