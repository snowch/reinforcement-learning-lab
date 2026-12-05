"""Native execution of genuine library environments, including edited drafts."""
from pathlib import Path
import subprocess
import sys
import gymnasium as gym
root=Path(__file__).parent
subprocess.run([sys.executable,str(root/'generate.py'),'--check'],check=True)

def run(source):return subprocess.run([sys.executable,'-c',source],capture_output=True,text=True,timeout=15)

for slug,wrong,right,expected,changed,failure in (
 ('choose-observe-repeat','ACTIONS = [1, 1, 2, 1, 2, 2]  # Try [1, 2]','ACTIONS = [1, 2]','Observation: 14 Action: 2 Reward: 1.0 Next: 15 Terminal: True Cutoff: False','Observation: 4 Action: 2 Reward: 0.0 Next: 5 Terminal: True Cutoff: False',None),
 ('rules-predictions-learners','return 0  # TODO: prefer the larger mean','return 1 if totals[1]/count[1] > totals[0]/count[0] else 0','Counts [7, 1] total reward 7.0','Mean-based choice fixture passed.','Choose the larger observed mean.'),
):
    p=root/slug
    s=run((p/'starter.py').read_text());e=(p/'exercise.py').read_text();r=run((p/'reference.py').read_text());attempt=run(e)
    assert s.returncode==r.returncode==0,(s.stderr,r.stderr)
    assert expected in s.stdout and changed in r.stdout
    if failure:assert attempt.returncode!=0 and 'AssertionError' in attempt.stderr and failure in attempt.stderr
    else:assert attempt.returncode==0 and attempt.stdout==s.stdout
    assert e.count(wrong)==1
    repaired=run(e.replace(wrong,right));assert repaired.returncode==0,repaired.stderr;assert repaired.stdout==r.stdout
    assert run((p/'starter.py').read_text()).stdout==s.stdout
    if slug=='rules-predictions-learners':
        assert 'Counts [8, 0] total reward 8.0' in s.stdout
        swapped=run((p/'starter.py').read_text().replace('[[1,1,2,1,2,2], [1,2]]','[[1,2], [1,1,2,1,2,2]]'))
        assert swapped.returncode==0 and 'Counts [8, 0] total reward 0.0' in swapped.stdout and 'Counts [1, 7] total reward 7.0' in swapped.stdout
    print(slug+': verified')
# Independent standard library API and model fixtures, not application canned observations.
env=gym.make('FrozenLake-v1', map_name='4x4', is_slippery=False)
for seed in range(8):
    state,_=env.reset(seed=seed);assert state==0
    got=[]
    for action in [1,1,2,1,2,2]:
        next_state,reward,term,cut,_=env.step(action);got.append(next_state)
    assert got==[4,8,9,13,14,15] and reward==1 and term and not cut
env.close()
print('Verified standard deterministic route, reward and termination across 8 actual seeds.')
