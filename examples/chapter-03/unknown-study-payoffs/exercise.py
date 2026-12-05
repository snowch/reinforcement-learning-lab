# Original Reinforcement Learning Lab standalone example.
import numpy as np

SEED = 11
ACTIONS = [0, 0, 1, 1, 0]  # Recall=0, Explain=1


def learner_update(old, reward, new_count):
    return old + (reward-old)  # TODO: weight sample

# Execute the experiment.
# Synthetic environment rates are supplied for simulation/oracle, not estimates.
probabilities = [.25, .75]
rng = np.random.default_rng(SEED)
count = np.zeros(2, dtype=int)
mean = np.zeros(2)
total = regret = 0.0
for step, action in enumerate(ACTIONS, start=1):
    reward = int(rng.random() < probabilities[action])
    old_n, old_mean = int(count[action]), float(mean[action])
    count[action] += 1
    mean[action] = learner_update(mean[action], reward, count[action])
    total += reward
    # Expected regret is a separate teaching calculation, not alternative feedback.
    increment = max(probabilities)-probabilities[action]
    regret += increment
    print(step, ("Recall", "Explain")[action], "reward", reward,
          "before", old_n, round(old_mean,4) if old_n else "unknown",
          "after", count[action], round(mean[action],4), "oracle regret", increment)
print("Counts", count.tolist(), "observed means", [round(float(mean[a]),4) if count[a] else None for a in range(2)])
print("Total reward", int(total), "Expected regret (oracle)", regret)
# Independent check: old .5 from two rewards, third reward 1.
assert np.isclose(learner_update(.5, 1, 3), 2/3), "Weight by the new sample count."
print("Mean fixture passed: 2/3")
