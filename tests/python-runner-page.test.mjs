import test from 'node:test';
import assert from 'node:assert/strict';
import {pythonRunnerBody,validatePythonActivity,pythonRunnerAssets} from '../tools/python-runner-page.mjs';

const code={
  starter:"import numpy as np\nprint(np.arange(5).sum())\n",
  exercise:"print('my prediction')",
  reference:"print('<script>not HTML</script>')"
};
test('activity has explicit genuine runner controls and disabled startup',()=>{
  const html=pythonRunnerBody('sample-code',code,'../../');
  assert.ok(html.includes('data-python-activity="sample-code"'));
  assert.ok(html.includes('src="../../assets/python-runner.mjs"'));
  assert.match(html,/<button id="python-run"[^>]* disabled>Run code<\/button>/);
  assert.match(html,/<textarea id="python-source"[^>]* disabled>\nimport numpy/);
  assert.match(html,/value="reference" hidden disabled/);
  assert.ok(html.includes('&lt;script&gt;not HTML&lt;/script&gt;'));
  assert.ok(!html.includes('<script>not HTML</script>'));
  assert.deepEqual(pythonRunnerAssets,['python-runner.mjs','python-runner.css']);
});
test('rejects unknown package profile and invalid source limits at build time',()=>{
  assert.throws(()=>validatePythonActivity({...code,profile:'remote'},'x'),/profile/);
  assert.throws(()=>validatePythonActivity({...code,starter:' '},'x'),/starter/);
  assert.throws(()=>validatePythonActivity({...code,starter:'x\0'},'x'),/starter/);
  assert.throws(()=>validatePythonActivity({...code,exercise:'é'.repeat(32769)},'x'),/exercise/);
  assert.doesNotThrow(()=>validatePythonActivity({...code,exercise:'é'.repeat(32768),profile:'rl'},'x'));
  assert.throws(()=>pythonRunnerBody('../invalid',code,'./'),/activity id/);
});
test('opening compact presentation retains actual editor, safety, independent draft and explicit execution controls',()=>{
  const html=pythonRunnerBody('opening', {...code,profile:'gymnasium'},'../../',{compact:true});
  assert.match(html,/class="python-runner python-runner-compact"/);
  assert.match(html,/First Run loads Python, NumPy and Gymnasium locally/);
  assert.match(html,/Nothing runs automatically/);
  assert.match(html,/Do not enter sensitive data/);
  assert.match(html,/<textarea id="python-source" rows="8"[^>]* disabled>/);
  assert.match(html,/<button id="python-run"[^>]* disabled>Run code<\/button>/);
  assert.match(html,/value="reference" hidden disabled/);
  assert.ok(html.indexOf('id="python-source"')<html.indexOf('id="python-draft"'));
  assert.ok(html.indexOf('id="python-source"')<html.indexOf('id="python-run"'));
  assert.ok(html.indexOf('id="python-run"')<html.indexOf('id="python-output"'));
  assert.ok(html.indexOf('id="python-output"')<html.indexOf('id="python-draft"'));
});
