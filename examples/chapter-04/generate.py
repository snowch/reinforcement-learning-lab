"""Generate complete standalone NumPy examples."""
from pathlib import Path
import argparse
import re
root=Path(__file__).parent
read=lambda name:(root/'templates'/f'{name}.py.in').read_text()
common=read('context')
head,*blocks=re.split(r'\n\ndef ',common)
funcs={b.split('(',1)[0]:'def '+b.rstrip() for b in blocks}
order={
 'choose':['simulate','report'],
 'separate':['pooled','contextual','select','means','fixed','uniform','simulate','report','freeze','frozen'],
 'logs':['uniform','simulate','report'],
}
parser=argparse.ArgumentParser();parser.add_argument('--check',action='store_true');args=parser.parse_args()
for slug,name,marker,starter,exercise,reference in (
 ('choose-with-context','choose','ACTIONS_VALUE','[0, 1]','[0, 1]  # Try [0, 0]','[0, 0]'),
 ('separate-context-estimates','separate','EPSILON_VALUE','.2','.2  # Try 0.0','0.0'),
 ('feedback-is-not-counterfactual','logs','DECISIONS_VALUE','8','8  # Try 40','40'),
):
 for draft,replacement in [('starter',starter),('exercise',exercise),('reference',reference)]:
  prefix,tail=read(name).replace(marker,replacement).split('# RUN_EXPERIMENT\n',1)
  source='# Original Reinforcement Learning Lab standalone example.\nimport numpy as np\n\n'+prefix.rstrip()+'\n\n'+('\n\n'.join([head.rstrip()]+[funcs[f] for f in order[name]]))+'\n\n# Execute the experiment.\n'+tail
  path=root/slug/f'{draft}.py'
  if args.check: assert path.read_text()==source,f'Generated drift: {path}'
  else:path.parent.mkdir(exist_ok=True);path.write_text(source)
print('Checked' if args.check else 'Generated','9 standalone Python sources')
