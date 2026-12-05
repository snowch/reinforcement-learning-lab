import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { posix } from 'node:path';

const manifest = JSON.parse(await readFile('dist/asset-manifest.json','utf8'));
const seen = new Set();
const byPath = new Map();
const runtimePrefix = 'assets/python-runtime/';
let compressed = 0;
let lazyBytes = 0;
let wasm = 0;
let shellWasm = 0;
for (const file of manifest.files) {
  assert(!seen.has(file.path), 'duplicate path: '+file.path);
  seen.add(file.path);
  byPath.set(file.path,file);
  const bytes = await readFile('dist/'+file.path);
  assert.equal(bytes.length, file.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256);
  const lazy = file.path.startsWith(runtimePrefix);
  if (lazy) lazyBytes += bytes.length;
  else if (/\.(m?js|css|wasm)$/.test(file.path)) compressed += gzipSync(bytes).length;
  if (file.path.endsWith('.wasm')) {
    assert(WebAssembly.validate(bytes), file.path);
    wasm++;
    if(!lazy) shellWasm++;
  }
  if (file.path.endsWith('.html')) {
    const html=bytes.toString('utf8');
    assert(/<html[^>]+lang=/.test(html), 'missing html lang '+file.path);
    assert(!/<(?:script|link)[^>]+(?:src|href)=["']https?:/i.test(html), 'external script/style '+file.path);
    // The large Python module and wheel assets must be fetched only by an
    // explicit Run, never linked/preloaded by a lesson or shared shell.
    assert(!/<(?:script|link)[^>]+(?:src|href)=["'][^"']*assets\/python-runtime\//i.test(html),
      'lazy Python assets loaded by page '+file.path);
  }
}
for (const path of seen) {
  if (!path.endsWith('.html')) continue;
  const html = await readFile('dist/'+path, 'utf8');
  for (const [,target] of html.matchAll(/(?:href|src)="([^"#?]+)(?:[?#][^"]*)?"/g)) {
    if (/^(?:https?:|mailto:|data:)/i.test(target)) continue;
    const local = target.startsWith('/reinforcement-learning-lab/')
      ? target.slice('/reinforcement-learning-lab/'.length)
      : posix.normalize(posix.join(posix.dirname(path), target));
    const destination = local.endsWith('/') || local === '.' || local === ''
      ? posix.join(local, 'index.html') : local;
    assert(seen.has(destination) || seen.has(posix.join(destination,'index.html')), `Broken local link in ${path}: ${target}`);
  }
}
async function listFiles(dir = 'dist') {
  const entries = await readdir(dir, {withFileTypes:true});
  return (await Promise.all(entries.map(entry => entry.isDirectory()
    ? listFiles(dir+'/'+entry.name) : (dir+'/'+entry.name).slice(5)))).flat();
}
const actual = (await listFiles()).filter(path=>path!=='asset-manifest.json').sort();
assert.deepEqual([...seen].sort(), actual, 'manifest must include every distributed file');
assert(seen.has('index.html'));
assert(shellWasm>0,'no real WASM engine module in site shell');
for(const name of ['python-worker.mjs','python-worker-adapter.mjs','python-sandbox.html']){
  assert(seen.has('assets/'+name),'missing staged Python runner '+name);
  assert.deepEqual(await readFile('dist/assets/'+name),await readFile('web/'+name),'staged Python runner differs from source '+name);
}
assert(compressed <= 500_000, 'initial site runtime assets exceed 500 KB gzip');

// The optional Python payload is large and explicitly lazy. Do not simply
// exclude it from budget verification: validate the pinned profile closure,
// every staged byte/hash and independent profile / total payload limits.
const config=JSON.parse(await readFile('python-runtime/assets.json','utf8'));
const runtime=JSON.parse(await readFile('dist/'+runtimePrefix+'runtime-manifest.json','utf8'));
const lock=JSON.parse(await readFile('dist/'+runtimePrefix+'pyodide-lock.json','utf8'));
assert.equal(runtime.schemaVersion,1);
assert.deepEqual(runtime.versions,{
  pyodide:config.pyodideVersion,python:config.pythonVersion,torch:config.torchVersion,
  gymnasium:'0.29.1',stableBaselines3:'2.9.2'
});
const core=['pyodide.mjs','pyodide.asm.mjs','pyodide.asm.wasm','python_stdlib.zip','pyodide-lock.json'];
const cdn='https://cdn.jsdelivr.net/pyodide/v'+config.pyodideVersion+'/full/';
const profileBudgets={numpy:18_000_000,gymnasium:20_000_000,rl:70_000_000};
const expectedNames=new Set(core);
const expectedPackages=new Map();
for(const [name,profile] of Object.entries(config.profiles)){
  const dependencies=new Map();
  function visit(names){
    for(const packageName of names){
      if(dependencies.has(packageName))continue;
      const entry=lock.packages[packageName];
      assert(entry,'missing official locked package '+packageName);
      dependencies.set(packageName,entry);
      visit(entry.depends);
    }
  }
  visit(profile.packages);
  const wheels=profile.wheels.map(key=>config.wheels[key]);
  const members=[...core,...Array.from(dependencies.values(),p=>p.file_name),...wheels.map(w=>w.name)].sort();
  const actualProfile=runtime.profiles[name];
  assert.deepEqual(actualProfile.packages,profile.packages);
  assert.deepEqual(actualProfile.wheels,wheels.map(w=>w.name));
  assert.deepEqual(actualProfile.assets,members);
  let bytes=0;
  for(const member of members){
    assert(byPath.has(runtimePrefix+member),'missing Python profile artifact '+member);
    bytes+=byPath.get(runtimePrefix+member).bytes;
    expectedNames.add(member);
  }
  for(const entry of dependencies.values())
    expectedPackages.set(entry.file_name,{sha256:entry.sha256,origin:new URL(entry.file_name,cdn).href});
  for(const wheel of wheels)expectedPackages.set(wheel.name,{sha256:wheel.sha256,origin:wheel.url});
  assert.equal(actualProfile.bytes,bytes,'profile byte count '+name);
  assert(bytes<=profileBudgets[name],`lazy Python ${name} profile exceeds budget ${profileBudgets[name]}`);
  console.log(`Lazy Python ${name} profile: ${bytes} bytes (limit ${profileBudgets[name]})`);
}
assert.deepEqual(Object.keys(runtime.profiles).sort(),Object.keys(profileBudgets).sort());
assert.deepEqual(runtime.assets.map(a=>a.name).sort(),[...expectedNames].sort());
for(const asset of runtime.assets){
  const release=byPath.get(runtimePrefix+asset.name);
  assert(release,'unstaged runtime artifact '+asset.name);
  assert.equal(asset.bytes,release.bytes);
  assert.equal(asset.sha256,release.sha256);
  const expected=expectedPackages.get(asset.name);
  if(expected){
    assert.equal(asset.sha256,expected.sha256,'pinned package integrity '+asset.name);
    assert.equal(asset.origin,expected.origin);
  }else{
    assert(core.includes(asset.name),'unexpected runtime asset '+asset.name);
    assert.equal(asset.bytes,config.core[asset.name].bytes,'pinned Pyodide core size '+asset.name);
    assert.equal(asset.sha256,config.core[asset.name].sha256,'pinned Pyodide core hash '+asset.name);
    assert.equal(asset.origin,`npm:pyodide@${config.pyodideVersion}/${asset.name}`);
  }
}
const notices=(await readdir('python-runtime/licenses')).map(name=>'licenses/'+name);
for(const name of ['THIRD_PARTY.md',...notices])
  assert.deepEqual(await readFile('dist/'+runtimePrefix+name),await readFile('python-runtime/'+name),'staged license/notice differs '+name);
const expectedRuntimePaths=[...expectedNames,'runtime-manifest.json','THIRD_PARTY.md',...notices]
  .map(path=>runtimePrefix+path).sort();
assert.deepEqual([...seen].filter(path=>path.startsWith(runtimePrefix)).sort(),expectedRuntimePaths,
  'runtime must contain the exact qualified assets and license notices');
assert(lazyBytes<=70_000_000,'total lazy Python runtime exceeds 70 MB budget');
assert(seen.has(runtimePrefix+'pyodide.asm.wasm'),'no real Pyodide WASM in site');
console.log(`Verified ${seen.size} assets, ${wasm} WASM module(s); shell compressed JS/CSS/WASM: ${compressed} bytes; staged lazy Python total: ${lazyBytes} bytes`);
