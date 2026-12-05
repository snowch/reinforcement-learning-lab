# Original Reinforcement Learning Lab standalone example.
import numpy as np

SEED = 16
DECISIONS = 8


def learner_ucb(t, count, mean, epsilon, rng):
    unseen = np.flatnonzero(count == 0)
    if len(unseen):
        return int(unseen[0]), "unseen", None
    bonus = np.zeros(2)  # TODO: UCB bonus
    scores = mean + bonus
    return best(scores), "UCB", scores.round(4).tolist()

# Supplied simulation and helpers. Policy sees only chosen feedback.
ACTIVITIES = ("Recall", "Explain")
DEVICE = ("Compact", "Full")

def best(values):
    # Repeated floating-point mean updates can differ by rounding alone.
    return int(np.flatnonzero(np.isclose(values, np.max(values), rtol=0, atol=1e-12))[0])

def optimistic(t, count, mean, epsilon, rng):
    scores = np.where(count==0, 1.1, mean)
    return best(scores), "optimistic", scores.round(4).tolist()

def update(old, reward, new_count):
    return old + (reward-old)/new_count

def run(policy, seed, decisions, epsilon=.2, drift_after=None, device=False, trace=False, split=None):
    env_rng = np.random.default_rng(seed)
    policy_rng = np.random.default_rng(seed + 100000)
    count = np.zeros(2, dtype=int)
    mean = np.zeros(2)
    periods = np.zeros((2, 2), dtype=int)
    total = regret = 0.0
    actions = []
    for t in range(decisions):
        # Selection does not get the probability table.
        a, reason, scores = policy(t, count.copy(), mean.copy(), epsilon, policy_rng)
        rates = np.array([.75, .25] if device else [.25, .75])
        later = drift_after is not None and t >= drift_after
        if later:
            rates = 1-rates
        reward = int(env_rng.random() < rates[a])
        old_n, old_mean = int(count[a]), float(mean[a])
        before_counts = count.tolist()
        before_means = [round(float(mean[i]),4) if count[i] else None for i in range(2)]
        count[a] += 1
        mean[a] = update(mean[a], reward, count[a])
        periods[int(t >= (decisions//2 if split is None else split)), a] += 1
        total += reward
        increment = float(max(rates)-rates[a])  # teaching oracle only
        regret += increment
        actions.append(a)
        if trace is True or (isinstance(trace, tuple) and t+1 in trace):
            print(t+1, (DEVICE if device else ACTIVITIES)[a], reason, "reward", reward,
                  "before", old_n, round(old_mean,4) if old_n else "unknown",
                  "after", count[a], round(mean[a],4), "scores", scores,
                  "oracle regret", increment, "period", "later" if later else "initial",
                  "all before counts/means", before_counts, before_means)
    return dict(total=int(total), regret=round(regret,4), counts=count.tolist(),
                means=[round(float(mean[a]),4) if count[a] else None for a in range(2)],
                periods=periods.tolist(), actions=actions)

# Execute the experiment.
for name, policy in (("Optimistic", optimistic), ("UCB", learner_ucb)):
    print(name)
    print(run(policy, SEED, DECISIONS, trace=True))
# Equal counts give equal bonuses; higher observed mean wins.
a, _, scores = learner_ucb(4, np.array([2, 2]), np.array([0., .5]), .2, None)
print("Fixture scores", scores, "chosen", a)
assert np.allclose(scores, [1.1774, 1.6774], atol=.0001) and a == 1, "Use the UCB bonus."
# Unequal counts can reverse the observed-mean ranking.
a, _, scores = learner_ucb(6, np.array([2, 4]), np.array([.5, .75]), .2, None)
print("Unequal-count fixture scores", scores, "chosen", a)
assert a == 0 and np.allclose(scores,[1.8386,1.6965],atol=.0001), "Use each arm's count."
