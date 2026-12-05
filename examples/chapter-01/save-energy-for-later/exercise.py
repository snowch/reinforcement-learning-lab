# Original Reinforcement Learning Lab activity using genuine Gymnasium.
import gymnasium as gym

LEFT, NEUTRAL, RIGHT = range(3)
NAMES = ["Left", "Neutral", "Right"]
SEED, LIMIT = 2, 200
assert 1 <= LIMIT <= 200


def always_right(observation):
    return RIGHT


def momentum_policy(observation):
    position, velocity = observation
    return RIGHT  # TODO: follow the velocity direction


def run_policy(name, policy):
    env = gym.make("MountainCar-v0", max_episode_steps=LIMIT)
    observation, info = env.reset(seed=SEED)
    print(f"{name}: initial position={observation[0]:.6f}, velocity={observation[1]:.6f}")
    total = 0
    for decision in range(1, LIMIT + 1):
        action = policy(observation)
        observation, reward, terminated, truncated, info = env.step(action)
        total += reward
        # Print a few actual decisions, plus the real final one.
        if decision <= 3 or terminated or truncated:
            print(f"  {decision}: {NAMES[action]} ({action}) -> position={observation[0]:.6f}, velocity={observation[1]:.6f}, reward={reward}, terminated={terminated}, truncated={truncated}")
        if terminated or truncated:
            break
    print(f"{name}: decisions={decision}, total={total}, terminated={terminated}, truncated={truncated}")
    env.close()


print("Environment: MountainCar-v0, Gymnasium:", gym.__version__)
print("Matched seed", SEED, "limit", LIMIT)
run_policy("Always right", always_right)
run_policy("Momentum rule", momentum_policy)

# Hand check of the intended rule, not a guaranteed performance result.
assert momentum_policy([-.5, -.01]) == LEFT, "Follow the negative velocity first."
assert momentum_policy([-.5, .01]) == RIGHT, "Follow the positive velocity."
print("Velocity-sign rule checks passed.")
