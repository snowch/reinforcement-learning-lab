"""Verify complete/contextual programs and actual edited exercises."""
from pathlib import Path
import subprocess
import sys
import runpy
import io
import contextlib
import numpy as np
root=Path(__file__).parent
subprocess.run([sys.executable,str(root/'generate.py'),'--check'],check=True)

def run(source):return subprocess.run([sys.executable,'-c',source],capture_output=True,text=True,timeout=15)

for slug,wrong,right,expected,changed in (
 ('choose-with-context','ACTIONS = [0, 1]  # Try [0, 0]','ACTIONS = [0, 0]','New Explain n 1 mean 0.0','New Recall n 1 mean 0.0'),
 ('separate-context-estimates','EPSILON = .2  # Try 0.0','EPSILON = 0.0','Contextual fitted New/Practised action map (0, 0)','Contextual fitted New/Practised action map (1, 0)'),
 ('feedback-is-not-counterfactual','DECISIONS = 8  # Try 40','DECISIONS = 40',"Always Explain missing context cells: ['Practised']",'Always Explain missing context cells: []'),
):
    p=root/slug
    s=run((p/'starter.py').read_text());e=(p/'exercise.py').read_text();r=run((p/'reference.py').read_text());attempt=run(e)
    assert s.returncode==r.returncode==attempt.returncode==0,(s.stderr,r.stderr,attempt.stderr)
    assert s.stdout==attempt.stdout and expected in s.stdout and changed in r.stdout
    assert e.count(wrong)==1
    repaired=run(e.replace(wrong,right));assert repaired.returncode==0,repaired.stderr;assert repaired.stdout==r.stdout
    if slug=='separate-context-estimates':
        assert 'Pooled mean reward/regret 17.25 10.5' in s.stdout and 'Contextual mean reward/regret 22.25 5.5' in s.stdout
        assert 'Contextual holdout mean/min/max reward 17.0 13 19' in s.stdout
        assert 'Contextual holdout mean/min/max reward 26.75 21 31' in r.stdout
        assert 'Frozen evaluation left training counts and rewards unchanged.' in r.stdout
        assert "AssertionError" in run((p/'starter.py').read_text().replace('HOLDOUT_SEEDS = [73,74,75,76]','HOLDOUT_SEEDS = [13,74,75,76]')).stderr
    if slug=='feedback-is-not-counterfactual':
        assert r.stdout.count("Always Recall missing context cells: ['New']")==1
        assert r.stdout.count("Always Explain missing context cells: ['Practised']")==1
        assert 'New Recall n 0 mean unknown' in r.stdout
    print(slug+': verified')
# Independently calculate the frozen map feedback from the actual RNG contract.
with contextlib.redirect_stdout(io.StringIO()):m=runpy.run_path(str(root/'separate-context-estimates/starter.py'))
for seed in range(20):
    mapping=(1,0)
    r=m['simulate'](m['frozen'](mapping),seed,40)
    cs=np.random.default_rng(seed+200000).integers(2,size=40)
    draws=np.random.default_rng(seed).random(40)
    assert r['total']==sum(int(x<.75) for x in draws) and r['regret']==0
    assert r['count'][0,1]==sum(cs==0) and r['count'][1,0]==sum(cs==1)
    assert r['count'][0,0]==r['count'][1,1]==0
print('Verified frozen actions, counts, rewards and regret across 20 seeds.')
