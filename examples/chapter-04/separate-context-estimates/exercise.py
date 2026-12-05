# Original Reinforcement Learning Lab standalone example.
import numpy as np

SEED = 13
SEEDS = [13,14,15,16]
DECISIONS = 40
EPSILON = .2  # Try 0.0
HOLDOUT_SEEDS = [73,74,75,76]

# Complete synthetic model. The policy sees context before selecting an action.
CONTEXTS = ("New", "Practised")
ACTIVITIES = ("Recall", "Explain")

def pooled(t,c,count,sums,epsilon,rng):
    return select(count.sum(axis=0),sums.sum(axis=0),epsilon,rng)

def contextual(t,c,count,sums,epsilon,rng):
    return select(count[c],sums[c],epsilon,rng)

def select(count,sums,epsilon,rng):
    unseen = np.flatnonzero(count==0)
    if len(unseen):
        return int(unseen[0]),"cold start"
    if rng.random()<epsilon:
        return int(rng.integers(2)),"explore"
    return int(np.argmax(means(count,sums))),"exploit"

def means(count, sums):
    return np.divide(sums, count, out=np.zeros_like(sums,dtype=float), where=count>0)

def fixed(t,c,count,sums,epsilon,rng):
    return 0,"fixed"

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

def freeze(result, use_context):
    n,s = result['count'],result['sums']
    if not use_context:
        a = int(np.argmax(means(n.sum(axis=0),s.sum(axis=0))))
        return (a,a)
    return tuple(int(np.argmax(row)) for row in means(n,s))

def frozen(mapping):
    def policy(t,c,count,sums,epsilon,rng):
        return mapping[c],"frozen"
    return policy

# Execute the experiment.
print("First two decisions (same contexts/draws):")
for name, policy in (("Pooled",pooled),("Contextual",contextual)):
    print(name)
    report(simulate(policy,SEED,2,EPSILON,trace=True))
print("Online comparisons: learning continues; matched seeds and budgets")
for name, policy in (("Fixed",fixed),("Uniform",uniform),("Pooled",pooled),("Contextual",contextual)):
    results = [simulate(policy,s,DECISIONS,EPSILON) for s in SEEDS]
    for s,r in zip(SEEDS,results):
        print(name,s,"reward",r['total'],"regret",r['regret'],"counts",r['count'].tolist())
    print(name,"mean reward/regret",np.mean([r['total'] for r in results]),np.mean([r['regret'] for r in results]))
# Separate fit and frozen evaluation; never use holdout feedback for selection.
assert SEED not in HOLDOUT_SEEDS and set(SEEDS).isdisjoint(HOLDOUT_SEEDS)
print("Frozen evaluation: train seed",SEED,"holdout",HOLDOUT_SEEDS)
for name,policy in (("Pooled",pooled),("Contextual",contextual)):
    fit = simulate(policy,SEED,DECISIONS,EPSILON)
    old_count,old_sums = fit['count'].copy(),fit['sums'].copy()
    mapping = freeze(fit,name=="Contextual")
    print(name,"fitted New/Practised action map",mapping, "training counts",fit['count'].tolist())
    rows = [simulate(frozen(mapping),s,DECISIONS) for s in HOLDOUT_SEEDS]
    for s,r in zip(HOLDOUT_SEEDS,rows):
        print(name,s,"holdout reward",r['total'],"regret",r['regret'])
    print(name,"holdout mean/min/max reward",np.mean([r['total'] for r in rows]),min(r['total'] for r in rows),max(r['total'] for r in rows))
    assert np.array_equal(old_count,fit['count']) and np.array_equal(old_sums,fit['sums'])
for name,policy in (("Fixed",fixed),("Uniform",uniform)):
    rows=[simulate(policy,s,DECISIONS) for s in HOLDOUT_SEEDS]
    for s,r in zip(HOLDOUT_SEEDS,rows):
        print(name,s,"holdout reward",r['total'],"regret",r['regret'])
    print(name,"holdout mean/min/max reward",np.mean([r['total'] for r in rows]),min(r['total'] for r in rows),max(r['total'] for r in rows))
print("Frozen evaluation left training counts and rewards unchanged.")
