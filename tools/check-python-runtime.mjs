// Real browser qualification of the actual opaque-origin Python runner.
// Uses the same staged assets as the site; no remote runtime or simulated output.
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root=dirname(dirname(fileURLToPath(import.meta.url)));
const runtime=resolve(process.argv[2]??join(root,'dist/assets/python-runtime'));
// CI qualifies the exact static artifact, not a source-only approximation.
// A separate scratch stage can exercise repository source before integration.
const runnerRoot=runtime===join(root,'dist/assets/python-runtime')?dirname(runtime):join(root,'web');
for(const name of ['python-worker.mjs','python-worker-adapter.mjs','python-sandbox.html']){
  const staged=await readFile(join(runnerRoot,name));
  assert.deepEqual(staged,await readFile(join(root,'web',name)), 'Runner asset differs from source: '+name);
}
const source=await readFile(join(root,'python-runtime/qualification.py'),'utf8');
const html=`<!doctype html><html lang="en"><meta charset="utf-8"><title>Python runner qualification</title>
<textarea id="source" aria-label="Python source"></textarea><select id="profile" aria-label="Profile">
<option>numpy</option><option>gymnasium</option><option>rl</option></select>
<button id="run">Run</button><button id="cancel">Cancel</button>
<script type="module">
import {createPythonWorker} from './python-worker-adapter.mjs';
window.events=[];let worker,serial=0;
document.querySelector('#run').onclick=()=>{
  worker?.terminate();worker=createPythonWorker();const runId=++serial;
  worker.onmessage=({data})=>{events.push(data);if(data.type==='done'||data.type==='error'){worker.terminate();worker=null}};
  worker.onerror=e=>events.push({type:'error',message:e.message});
  worker.postMessage({type:'run',runId,profile:document.querySelector('#profile').value,source:document.querySelector('#source').value});
};
document.querySelector('#cancel').onclick=()=>{worker?.terminate();worker=null;events.push({type:'cancelled'})};
window.ready=true;
</script></html>`;
const requests=[];
const server=http.createServer(async(req,res)=>{
  try{
    const path=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
    requests.push(path);
    if(path==='/favicon.ico'){res.writeHead(204);res.end();return;}
    let bytes,mime='text/html; charset=utf-8';
    if(path==='/')bytes=html;
    else{
      let file;
      if(path.startsWith('/python-runtime/')){
        file=resolve(runtime,path.slice('/python-runtime/'.length));
        if(!file.startsWith(runtime+sep))throw Error('invalid path');
      }else if(['/python-worker.mjs','/python-worker-adapter.mjs','/python-sandbox.html'].includes(path))
        file=join(runnerRoot,path.slice(1));
      else throw Error('not found');
      bytes=await readFile(file);
      mime=({'.html':'text/html; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
        '.wasm':'application/wasm','.json':'application/json; charset=utf-8'})[extname(file)]??'application/octet-stream';
    }
    res.writeHead(200,{'Content-Type':mime,'Access-Control-Allow-Origin':'*','Cache-Control':'no-store'});
    res.end(bytes);
  }catch{res.writeHead(404,{'Access-Control-Allow-Origin':'*'});res.end('Not found');}
});
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const origin='http://127.0.0.1:'+server.address().port;
let browser;
try{
  browser=await chromium.launch({headless:true,...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
    ?{executablePath:process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH}:{})});
  const context=await browser.newContext({viewport:{width:390,height:844}});
  const network=[];
  context.on('request',r=>network.push(r.url()));
  const page=await context.newPage();
  await page.goto(origin+'/');
  await page.waitForFunction(()=>window.ready===true);
  const run=async(profile,text)=>{
    const from=requests.length;
    await page.evaluate(()=>{window.events=[];});
    await page.locator('#profile').selectOption(profile);
    await page.locator('#source').fill(text);
    const start=performance.now();
    await page.locator('#run').click();
    await page.waitForFunction(()=>events.some(e=>e.type==='done'||e.type==='error'),null,{timeout:120000});
    const events=await page.evaluate(()=>window.events);
    return {events,wallMs:Math.round(performance.now()-start),requests:requests.slice(from)};
  };
  const textOf=events=>events.filter(e=>e.type==='output').map(e=>e.text).join('');
  const last=result=>result.events.at(-1);
  const rl=await run('rl',source);
  assert.equal(last(rl).type,'done',JSON.stringify(last(rl)));
  assert.equal(last(rl).runtime.gymnasium,'0.29.1');
  assert.equal(last(rl).runtime.sb3,'2.9.2');
  assert.match(textOf(rl.events),/EDIT_PROBE 4\.0/);
  const outcome=JSON.parse(textOf(rl.events).split('\n').find(s=>s.startsWith('RL_RESULT ')).slice('RL_RESULT '.length));
  for(const algorithm of ['DQN','PPO']){
    assert.equal(outcome[algorithm].timesteps,128);
    assert.ok(outcome[algorithm].parameter_l1_change>0);
    assert.equal(outcome[algorithm].evaluation.length,3);
  }
  const edit=await run('rl',source.replace('LATER_REWARD = 4.0','LATER_REWARD = 7.0'));
  assert.equal(last(edit).type,'done',JSON.stringify(last(edit)));
  assert.match(textOf(edit.events),/EDIT_PROBE 7\.0/);
  const gym=await run('gymnasium',`import gymnasium as gym, numpy as np
assert gym.__version__ == "0.29.1"
space = gym.spaces.Discrete(2)
space.seed(11)
print("GYM_SYNC", space.contains(space.sample()))
`);
  assert.equal(last(gym).type,'done',JSON.stringify(last(gym)));
  assert.match(textOf(gym.events),/GYM_SYNC True/);
  assert.ok(!gym.requests.some(u=>u.includes('torch-')||u.includes('stable_baselines3')));
  const small=await run('numpy',`import numpy as np, js
assert not hasattr(js,"fetch") and not hasattr(js,"indexedDB")
assert not hasattr(js.globalThis,"fetch")
print("NUMPY", np.dot([1,2],[3,4]))
try:
    from pyodide.http import pyfetch
    await pyfetch("${origin}/probe")
except Exception as error:
    print("NETWORK_BLOCKED", type(error).__name__)
else:
    raise AssertionError("Network probe unexpectedly succeeded")
`);
  assert.equal(last(small).type,'done',JSON.stringify(last(small)));
  assert.match(textOf(small.events),/NUMPY 11/);
  assert.match(textOf(small.events),/NETWORK_BLOCKED/);
  assert.ok(!small.requests.some(u=>u.includes('torch-')||u.includes('gymnasium-')||u==='/probe'));
  const bad=await run('numpy','raise ValueError("expected diagnostic")');
  assert.equal(last(bad).type,'error');assert.match(last(bad).message,/expected diagnostic/);

  await page.evaluate(()=>{events=[];});
  await page.locator('#profile').selectOption('numpy');
  await page.locator('#source').fill('print("LOOP_START",flush=True)\nwhile True: pass');
  await page.locator('#run').click();
  await page.waitForFunction(()=>events.some(e=>e.text?.includes('LOOP_START')),null,{timeout:60000});
  const isolation=await page.evaluate(()=>{try{return document.querySelector('iframe').contentWindow.document!==null;}catch(e){return e.name;}});
  assert.equal(isolation,'SecurityError');
  const cancelledAt=performance.now();
  await page.locator('#cancel').click();
  assert.equal(await page.locator('iframe').count(),0);
  const cancellationMs=Math.round(performance.now()-cancelledAt);
  const recovery=await run('numpy','print("RECOVERY_OK")');
  assert.equal(last(recovery).type,'done');assert.match(textOf(recovery.events),/RECOVERY_OK/);
  const output=await run('numpy','print("é"*40000)');
  assert.equal(last(output).type,'done');
  assert.ok(new TextEncoder().encode(textOf(output.events)).length<=30*1024);
  assert.match(textOf(output.events),/Output limit reached/);
  const oversize=await run('numpy','x'.repeat(64*1024+1));
  assert.equal(last(oversize).type,'error');
  assert.match(last(oversize).message,/64 KiB/);
  assert.ok(!oversize.requests.some(u=>u.startsWith('/python-runtime/')));
  const external=network.filter(u=>!u.startsWith(origin+'/')&&!u.startsWith('blob:null/'));
  assert.deepEqual(external,[]);
  console.log(JSON.stringify({qualification:'PASS',browser:browser.version(),viewport:'390×844',
    rlWallMs:rl.wallMs,wasmBytes:last(rl).wasmBytes,versions:last(rl).runtime,
    results:outcome,editedProbe:7,numpyProfileWallMs:small.wallMs,cancellationMs,
    networkRequests:network.length,externalRequests:external},null,2));
}finally{await browser?.close();await new Promise(r=>server.close(r));}
