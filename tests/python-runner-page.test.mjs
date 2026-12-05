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
