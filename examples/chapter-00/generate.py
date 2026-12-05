"""Generate original standalone Gymnasium teaching sources."""
from pathlib import Path
import argparse
root=Path(__file__).parent
parser=argparse.ArgumentParser();parser.add_argument('--check',action='store_true');args=parser.parse_args()
for slug,name,marker,starter,exercise,reference in (
 ('choose-observe-repeat','first','ACTIONS_VALUE','[1, 1, 2, 1, 2, 2]','[1, 1, 2, 1, 2, 2]  # Try [1, 2]','[1, 2]'),
 ('rules-predictions-learners','learn','CHOOSE_LINE','return 1 if totals[1]/count[1] > totals[0]/count[0] else 0','return 0  # TODO: prefer the larger mean','return 1 if totals[1]/count[1] > totals[0]/count[0] else 0'),
):
 for draft,replacement in [('starter',starter),('exercise',exercise),('reference',reference)]:
  source='# Original Reinforcement Learning Lab standalone example.\n'+(root/'templates'/f'{name}.py.in').read_text().replace(marker,replacement)
  p=root/slug/f'{draft}.py'
  if args.check:assert p.read_text()==source,f'Generated drift: {p}'
  else:p.parent.mkdir(exist_ok=True);p.write_text(source)
print('Checked' if args.check else 'Generated','6 standalone Python sources')
