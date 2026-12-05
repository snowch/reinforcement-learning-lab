"""Generate full editable Python examples; no runtime hidden imports."""
from pathlib import Path
import argparse
import re
root = Path(__file__).parent
read = lambda name: (root/'templates'/f'{name}.py.in').read_text()
common=read('bandit')
head,*blocks=re.split(r'\n\ndef ',common)
funcs={b.split('(',1)[0]:'def '+b.rstrip() for b in blocks}
order={
 'chosen':[],
 'explore':['best','greedy','epsilon_greedy','uniform','update','run'],
 'ucb':['best','optimistic','update','run'],
 'drift':['best','fixed','uniform','greedy','epsilon_greedy','ucb','update','run'],
}
parser=argparse.ArgumentParser();parser.add_argument('--check',action='store_true');args=parser.parse_args()
for slug, name, marker, starter, exercise, reference in (
 ('unknown-study-payoffs','chosen','UPDATE_LINE','return old + (reward-old)/new_count','return old + (reward-old)  # TODO: weight sample','return old + (reward-old)/new_count'),
 ('try-or-use','explore','EPSILON_VALUE','.2','.2  # Try 1.0','1.0'),
 ('optimism-and-uncertainty','ucb','BONUS_LINE','bonus = np.sqrt(2*np.log(t)/count)','bonus = np.zeros(2)  # TODO: UCB bonus','bonus = np.sqrt(2*np.log(t)/count)'),
 ('when-success-rates-change','drift','DRIFT_VALUE','20','20  # Try 10','10'),
):
 for draft, replacement in [('starter',starter),('exercise',exercise),('reference',reference)]:
  prefix, tail = read(name).replace(marker,replacement).split('# RUN_EXPERIMENT\n',1)
  helpers=('\n\n'.join([head.rstrip()]+[funcs[f] for f in order[name]])) if name!='chosen' else ''
  source='# Original Reinforcement Learning Lab standalone example.\nimport numpy as np\n\n'+prefix.rstrip()+'\n\n'+(helpers+'\n\n' if helpers else '')+'# Execute the experiment.\n'+tail
  path=root/slug/f'{draft}.py'
  if args.check: assert path.read_text()==source, f'Generated drift: {path}'
  else: path.parent.mkdir(exist_ok=True);path.write_text(source)
print('Checked' if args.check else 'Generated','12 standalone Python sources')
