# Original Reinforcement Learning Lab standalone experiment.
import gymnasium as gym
import numpy as np

# A synthetic journal, never a personal study record.
SEED = 16
DECISIONS = 16
DRIFT_AFTER = None  # Try 8
CONTEXTS = ("New", "Practised")
ACTIVITIES = ("Recall", "Explain")


class StudyModel(gym.Env):
    observation_space = gym.spaces.Discrete(2)
    action_space = gym.spaces.Discrete(2)

    def reset(self, *, seed=None, options=None):
        super().reset(seed=seed)
        self.context_rng = np.random.default_rng(seed+200000)
        self.context = int(self.context_rng.integers(2))
        self.t = 0
        return self.context, {}

    def step(self, action):
        rates = np.array([[.25, .75], [.75, .25]])
        if DRIFT_AFTER is not None and self.t >= DRIFT_AFTER:
            rates = 1-rates
        # Only the chosen action's outcome is observed.
        reward = int(self.np_random.random() < rates[self.context, action])
        self.t += 1
        self.context = int(self.context_rng.integers(2))
        return self.context, reward, False, False, {}


def collect(policy):
    rng = np.random.default_rng(SEED+100000)
    env = gym.wrappers.TimeLimit(StudyModel(), max_episode_steps=DECISIONS)
    context, _ = env.reset(seed=SEED)
    records = []
    for t in range(DECISIONS):
        action = 1-context if policy == "Selective" else int(rng.integers(2))
        next_context, reward, terminated, truncated, _ = env.step(action)
        records.append((t+1, context, action, reward))
        context = next_context
        if terminated or truncated:
            break
    env.close()
    return records


def report(policy, records):
    print(policy, "decision | context | activity | observed feedback")
    for t, c, a, r in records:
        print(t, CONTEXTS[c], ACTIVITIES[a], r)
    for c in range(2):
        for a in range(2):
            rewards = [r for _, cc, aa, r in records if cc==c and aa==a]
            print(CONTEXTS[c], ACTIVITIES[a], "n", len(rewards),
                  "mean", round(float(np.mean(rewards)), 4) if rewards else "unknown")
    for a in range(2):
        rewards = [r for _, _, aa, r in records if aa==a]
        print("Pooled", ACTIVITIES[a], "n", len(rewards),
              "mean", round(float(np.mean(rewards)), 4) if rewards else "unknown")
    for name, target in (("Always Recall", (0, 0)), ("Always Explain", (1, 1))):
        missing = [CONTEXTS[c] for c in range(2) if not any(cc==c and aa==target[c] for _, cc, aa, _ in records)]
        if missing:
            print(name, "unsupported in", missing)
        else:
            print(name, "no empty cell; still need assumptions and evaluation")
    for label, part in (("First half", records[:DECISIONS//2]), ("Second half", records[DECISIONS//2:])):
        print(label, "observed mean", round(float(np.mean([r for _, _, _, r in part])), 4))

# Execute the experiment.
print("Synthetic model; drift after decision", DRIFT_AFTER)
for policy in ("Selective", "Uniform"):
    report(policy, collect(policy))
