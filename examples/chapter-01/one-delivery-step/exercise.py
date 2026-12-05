# Original Reinforcement Learning Lab activity using genuine Gymnasium.
import gymnasium as gym

SOUTH, NORTH, EAST, WEST, PICKUP, DROPOFF = range(6)
NAMES = ["South", "North", "East", "West", "Pickup", "Dropoff"]
SEED, LIMIT = 2, 4
ACTIONS = [SOUTH]  # Try [SOUTH, NORTH]  # actions we actually choose
assert 1 <= LIMIT <= 200

env = gym.make("Taxi-v3", max_episode_steps=LIMIT)
# reset supplies the first observation, not a reward.
observation, info = env.reset(seed=SEED)
print("Environment:", env.spec.id, "Gymnasium:", gym.__version__)
print("Observation space:", env.observation_space, "Action space:", env.action_space)
# decode is part of this particular Taxi model, not a general Gymnasium method.
print("Reset observation:", observation, "decoded", list(env.unwrapped.decode(observation)))
print("Decoded fields: row, column, passenger location, destination")

for decision, action in enumerate(ACTIONS, 1):
    before = observation
    observation, reward, terminated, truncated, info = env.step(action)
    print(f"Decision {decision}: {before} / {NAMES[action]} ({action}) -> {observation}, reward={reward}, terminated={terminated}, truncated={truncated}")
    print("  Next decoded:", list(env.unwrapped.decode(observation)))
    if terminated or truncated:
        break
else:
    print("Chosen action list ended; this by itself is not a stopping flag.")

env.close()
