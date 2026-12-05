"""Verify original code, genuine incorrect exercises and repaired execution."""
from pathlib import Path
import subprocess
import sys
import runpy
import contextlib
import io
import numpy as np

root=Path(__file__).parent
subprocess.run([sys.executable,str(root/'generate.py'),'--check'],check=True)

def run(source):
    return subprocess.run([sys.executable,'-c',source],capture_output=True,text=True,timeout=15)

cases=[
 ('unknown-study-payoffs','return old + (reward-old)  # TODO: weight sample','return old + (reward-old)/new_count','Weight by the new sample count.', 'Counts [3, 2] observed means [0.6667, 1.0]', 'Mean fixture passed: 2/3'),
 ('try-or-use','EPSILON = .2  # Try 1.0','EPSILON = 1.0',None,'3 Recall explore reward 1','Endpoint checks passed: epsilon 0 greedy; epsilon 1 uniform.'),
 ('optimism-and-uncertainty','bonus = np.zeros(2)  # TODO: UCB bonus','bonus = np.sqrt(2*np.log(t)/count)','Use the UCB bonus.','scores [1.893, 1.8466]','Unequal-count fixture scores [1.8386, 1.6965] chosen 0'),
 ('when-success-rates-change','DRIFT_AFTER = 20  # Try 10','DRIFT_AFTER = 10',None,'UCB mean reward/regret 25.5 5.25','Fixed mean reward/regret 15.25 15.0'),
]
for slug,wrong,right,failure,expected,changed in cases:
    p=root/slug
    starter=run((p/'starter.py').read_text()); exercise=(p/'exercise.py').read_text();ref=run((p/'reference.py').read_text());attempt=run(exercise)
    assert starter.returncode==0,starter.stderr
    assert ref.returncode==0,ref.stderr
    assert expected in starter.stdout,(slug,starter.stdout)
    # Fixed-regret comparison checks structural value, not a chance-dependent win.
    if slug=='when-success-rates-change':
        assert all('regret 15.0' in line and '[[10, 0], [30, 0]]' in line for line in ref.stdout.split('Schedule: drift after 10')[1].splitlines() if line.startswith('Fixed ') and 'mean' not in line and 'boundary' not in line)
    else: assert changed in ref.stdout,(slug,ref.stdout)
    if failure: assert attempt.returncode!=0 and failure in attempt.stderr and 'AssertionError' in attempt.stderr
    else: assert attempt.returncode==0 and attempt.stdout==starter.stdout
    assert exercise.count(wrong)==1
    repaired=run(exercise.replace(wrong,right));assert repaired.returncode==0,repaired.stderr;assert repaired.stdout==ref.stdout
    print(slug+': verified')
# More than a lucky fixture: exact same-seed endpoints, forced unseen, and mean arithmetic under varied cases.
with contextlib.redirect_stdout(io.StringIO()):
    m=runpy.run_path(str(root/'try-or-use/starter.py'))
for seed in range(20):
    def sample(policy,epsilon):return m['run'](m[policy],seed,40,epsilon)
    assert sample('greedy',0)['actions']==sample('epsilon_greedy',0)['actions']
    assert sample('uniform',1)['actions']==sample('epsilon_greedy',1)['actions']
    r=sample('epsilon_greedy',.2)
    actions=r['actions']; draws=np.random.default_rng(seed).random(40)
    for a in (0,1):
        rewards=[int(x<[.25,.75][a]) for x,i in zip(draws,actions) if i==a]
        assert len(rewards)==r['counts'][a]
        assert r['means'][a]==(round(sum(rewards)/len(rewards),4) if rewards else None)
    assert r['regret']==actions.count(0)*.5
assert m['best'](np.array([.5,.5+1e-15]))==0
print('Verified sampled means, regret, numerical ties and endpoint identities across 20 seeds.')
