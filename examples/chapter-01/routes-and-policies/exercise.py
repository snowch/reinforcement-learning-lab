# Original Reinforcement Learning Lab activity using genuine Gymnasium.
import gymnasium as gym

LEFT, DOWN, RIGHT, UP = range(4)
NAMES = ["Left", "Down", "Right", "Up"]
SEED, LIMIT = 2, 20
assert 1 <= LIMIT <= 200


def route_policy(observation):
    # A rule from the known, deterministic 4x4 map. No learning.
    route = {0: DOWN, 4: RIGHT, 8: RIGHT, 9: DOWN, 13: RIGHT, 14: RIGHT}
    return route.get(observation, LEFT)  # fallback outside the planned route


for name in ("Route rule", "Uniform random"):
    env = gym.make("FrozenLake-v1", map_name="4x4", is_slippery=False,
                   max_episode_steps=LIMIT)
    observation, info = env.reset(seed=SEED)
    env.action_space.seed(SEED)  # reproducible random actions, not learned
    print(name, "reset observation", observation, "seed", SEED, "limit", LIMIT)
    print("Map (S start, F frozen, H hole, G goal):")
    for row in env.unwrapped.desc:
        print(b"".join(row).decode())
    total = 0
    for decision in range(1, LIMIT + 1):
        action = route_policy(observation) if name == "Route rule" else env.action_space.sample()
        before = observation
        observation, reward, terminated, truncated, info = env.step(action)
        total += reward
        print(f"  {decision}: {before} / {NAMES[action]} ({action}) -> {observation}, reward={reward}, terminated={terminated}, truncated={truncated}")
        if terminated or truncated:
            break
    print(f"{name}: decisions={decision}, total={total}, final={observation}, terminated={terminated}, truncated={truncated}")
    env.close()
