"""Generate original standalone actual Gymnasium experiments."""
from pathlib import Path
import argparse
root=Path(__file__).parent
parser=argparse.ArgumentParser();parser.add_argument('--check',action='store_true');args=parser.parse_args()
for slug,name,marker,starter,exercise,reference in (
 ('add-up-feedback','returns','ACTIONS_VALUE','[0,3,0,0,4,1,1,1,1,5]','[0,3,0,0,4,1,1,1,1,5]  # Try [5]*12','[5]*12'),
 ('give-later-rewards-weight','discount','GAMMAS_VALUE','[0,.5,1]','[0,.5,1]  # Try [0,.25,1]','[0,.25,1]'),
 ('sample-uncertain-feedback','uncertainty','TRIALS_VALUE','5','5  # Try 12','12'),
 ('compare-many-trips','compare','LIMIT_VALUE','8','8  # Try 4','4'),
):
 for draft,replacement in [('starter',starter),('exercise',exercise),('reference',reference)]:
  source='# Original Reinforcement Learning Lab standalone example.\n'+(root/'templates'/f'{name}.py.in').read_text().replace(marker,replacement)
  p=root/slug/f'{draft}.py'
  if args.check:assert p.read_text()==source,f'Generated drift: {p}'
  else:p.parent.mkdir(exist_ok=True);p.write_text(source)
print('Checked' if args.check else 'Generated','12 standalone Python sources')
