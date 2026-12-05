"""Native checks of all actual Gymnasium starter, exercise and reference programs."""
from pathlib import Path
import subprocess
import sys
import gymnasium as gym
from fractions import Fraction
root=Path(__file__).parent
subprocess.run([sys.executable,str(root/'generate.py'),'--check'],check=True)

def run(source):return subprocess.run([sys.executable,'-c',source],capture_output=True,text=True,timeout=15)

for slug,wrong,right,expected,changed in (
 ('add-up-feedback','ACTIONS = [0,3,0,0,4,1,1,1,1,5]  # Try [5]*12','ACTIONS = [5]*12','undiscounted return: 11','undiscounted return: -120'),
 ('give-later-rewards-weight','GAMMAS = [0,.5,1]  # Try [0,.25,1]','GAMMAS = [0,.25,1]','discounted return -1.95703125','discounted return -1.333251953125'),
 ('sample-uncertain-feedback','TRIALS = 5  # Try 12','TRIALS = 12','Sample mean: 0.2 range: 1.0 n: 5','Sample mean: 0.25 range: 1.0 n: 12'),
 ('compare-many-trips','LIMIT = 8  # Try 4','LIMIT = 4','Direct arrivals 4 mean/min/max 1.0 1.0 1.0','Direct arrivals 0 mean/min/max 0.0 0.0 0.0'),
):
    p=root/slug;s=run((p/'starter.py').read_text());e=(p/'exercise.py').read_text();r=run((p/'reference.py').read_text());attempt=run(e)
    assert s.returncode==r.returncode==attempt.returncode==0,(s.stderr,r.stderr,attempt.stderr)
    assert expected in s.stdout and changed in r.stdout and attempt.stdout==s.stdout
    assert e.count(wrong)==1
    repaired=run(e.replace(wrong,right));assert repaired.returncode==0,repaired.stderr;assert repaired.stdout==r.stdout
    if slug=='add-up-feedback':
        assert '128 action 5 -> 128 reward -10 terminal False cutoff True' in r.stdout
        extra=run((p/'starter.py').read_text().replace('[0,3,0,0,4,1,1,1,1,5]','[5,0,3,0,0,4,1,1,1,1,5]'))
        assert extra.returncode==0 and 'undiscounted return: 1\n' in extra.stdout
    if slug=='give-later-rewards-weight':
        assert s.stdout.splitlines()[0]==r.stdout.splitlines()[0]
        later=run((p/'starter.py').read_text().replace('DELAY = 0','DELAY = 1'))
        assert later.returncode==0 and 'discounted return -1.978515625' in later.stdout and 'Undiscounted return: 10' in later.stdout
    if slug=='sample-uncertain-feedback':
        assert 'seed 4 next 1 reward 1.0 terminal True cutoff True' in s.stdout
        assert s.stdout.splitlines()[:5]==r.stdout.splitlines()[:5]
    if slug=='compare-many-trips':
        assert 'Direct seed 1 return 0.0 decisions 4 arrived False terminal False cutoff True' in r.stdout
        assert 'Random seed 1 return 0.0 decisions 2 arrived False terminal True cutoff False' in r.stdout
    print(slug+': verified')
# Independently derive the Taxi return using the actual model path and exact arithmetic.
env=gym.make('Taxi-v3',max_episode_steps=12);state,_=env.reset(seed=2);assert state==128
rewards=[]
for action in [0,3,0,0,4,1,1,1,1,5]:
    state,reward,term,cut,_=env.step(action);rewards.append(reward)
assert rewards==[-1]*9+[20] and term and not cut
assert sum(Fraction(1,2)**t*r for t,r in enumerate(rewards))==Fraction(-501,256)
env.close()
# Actual standard FrozenLake transition probabilities and chosen reward distribution.
env=gym.make('FrozenLake-v1',desc=['SG','FF'],is_slippery=True,max_episode_steps=1)
assert abs(sum(p*r for p,_,r,_ in env.unwrapped.P[0][2])-1/3)<1e-12
actual=[]
for seed in range(12):
    env.reset(seed=seed);_,reward,term,cut,_=env.step(2);actual.append(int(reward));assert cut
assert actual==[0,0,0,0,1,0,1,0,0,0,0,1]
env.close()
print('Verified actual Taxi raw rewards and rational discount; standard slippery model probabilities and 12 seeded transitions.')
