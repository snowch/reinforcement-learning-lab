# Original Reinforcement Learning Lab standalone example.
import numpy as np

SEEDS = [16, 17, 18, 19]
DECISIONS = 40
DRIFT_AFTER = 20  # Try 10
EPSILON = .2

# Supplied simulation and helpers. Policy sees only chosen feedback.
ACTIVITIES = ("Recall", "Explain")
DEVICE = ("Compact", "Full")

def best(values):
    # Repeated floating-point mean updates can differ by rounding alone.
    return int(np.flatnonzero(np.isclose(values, np.max(values), rtol=0, atol=1e-12))[0])

def fixed(t, count, mean, epsilon, rng):
    return 0, "fixed", None

def uniform(t, count, mean, epsilon, rng):
    # Consume the same branch draw as epsilon-greedy, then uniform action.
    rng.random()
    return int(rng.integers(2)), "uniform", None

def greedy(t, count, mean, epsilon, rng):
    return best(mean), "greedy", mean.round(4).tolist()

def epsilon_greedy(t, count, mean, epsilon, rng):
    if rng.random() < epsilon:
        return int(rng.integers(2)), "explore", mean.round(4).tolist()
    return best(mean), "exploit", mean.round(4).tolist()

def ucb(t, count, mean, epsilon, rng):
    unseen = np.flatnonzero(count==0)
    if len(unseen):
        return int(unseen[0]), "unseen", None
    bonus = np.sqrt(2*np.log(t)/count)
    scores = mean+bonus
    return best(scores), "UCB", scores.round(4).tolist()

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
assert 0 < DRIFT_AFTER < DECISIONS
for schedule in (None, DRIFT_AFTER):
    print("Schedule:", "stationary" if schedule is None else f"drift after {schedule}")
    for name, policy in (("Fixed",fixed),("Uniform",uniform),("Greedy",greedy),
                         ("Epsilon-greedy",epsilon_greedy),("UCB",ucb)):
        rows = []
        for seed in SEEDS:
            r = run(policy, seed, DECISIONS, EPSILON, schedule, device=True, split=DRIFT_AFTER)
            rows.append(r)
            print(name, seed, "reward", r["total"], "regret", r["regret"], "before/after boundary counts", r["periods"])
        print(name, "mean reward/regret", round(float(np.mean([r["total"] for r in rows])),4),
              round(float(np.mean([r["regret"] for r in rows])),4))
print("Fixed policy boundary trace (oracle only):")
run(fixed, SEEDS[0], DECISIONS, EPSILON, DRIFT_AFTER, device=True, trace=(DRIFT_AFTER, DRIFT_AFTER+1))
