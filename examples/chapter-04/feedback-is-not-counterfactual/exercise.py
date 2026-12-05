# Original Reinforcement Learning Lab standalone example.
import numpy as np

SEED = 13
DECISIONS = 8  # Try 40


def selective(t,c,count,sums,epsilon,rng):
    return 1-c,"selective"

# Complete synthetic model. The policy sees context before selecting an action.
CONTEXTS = ("New", "Practised")
ACTIVITIES = ("Recall", "Explain")

def uniform(t,c,count,sums,epsilon,rng):
    return int(rng.integers(2)),"uniform"

def simulate(policy, seed, decisions, epsilon=.2, trace=False):
    env_rng = np.random.default_rng(seed)
    context_rng = np.random.default_rng(seed+200000)
    policy_rng = np.random.default_rng(seed+100000)
    count = np.zeros((2,2), dtype=int)
    sums = np.zeros((2,2), dtype=int)
    total = regret = 0.0
    for t in range(decisions):
        c = int(context_rng.integers(2))
        a, reason = policy(t, c, count.copy(), sums.copy(), epsilon, policy_rng)
        # Known rates are teaching/environment information, not policy inputs.
        rates = np.array([.25,.75] if c==0 else [.75,.25])
        reward = int(env_rng.random() < rates[a])
        count[c,a] += 1
        sums[c,a] += reward
        total += reward
        regret += max(rates)-rates[a]
        if trace:
            print(t+1, CONTEXTS[c], ACTIVITIES[a], reward, reason,
                  "cell count", count[c,a], "mean", round(sums[c,a]/count[c,a],4))
    return dict(count=count, sums=sums, total=int(total), regret=float(regret))

def report(result):
    count, sums = result['count'], result['sums']
    for c in range(2):
        for a in range(2):
            print(CONTEXTS[c], ACTIVITIES[a], "n", count[c,a], "mean",
                  round(sums[c,a]/count[c,a],4) if count[c,a] else "unknown")
    for a in range(2):
        n, s = count[:,a].sum(), sums[:,a].sum()
        print("Pooled", ACTIVITIES[a], "n", n, "mean", round(s/n,4) if n else "unknown")
    print("Total reward", result['total'], "Expected regret (oracle)", result['regret'])

# Execute the experiment.
for name,policy in (("Selective",selective),("Uniform",uniform)):
    print(name)
    result=simulate(policy,SEED,DECISIONS,trace=True)
    report(result)
    missing = [CONTEXTS[c] for c in range(2) if result['count'][c,0]==0]
    print("Always Recall missing context cells:",missing)
    missing = [CONTEXTS[c] for c in range(2) if result['count'][c,1]==0]
    print("Always Explain missing context cells:",missing)
print("No observed sample means were calculated for empty cells.")
