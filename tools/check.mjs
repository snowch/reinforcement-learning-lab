import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { posix } from 'node:path';
const manifest = JSON.parse(await readFile('dist/asset-manifest.json','utf8'));
const seen = new Set();
let compressed = 0;
let wasm = 0;
for (const file of manifest.files) {
  assert(!seen.has(file.path), 'duplicate path: '+file.path);
  seen.add(file.path);
  const bytes = await readFile('dist/'+file.path);
  assert.equal(bytes.length, file.bytes);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256);
  if (/\.(m?js|css|wasm)$/.test(file.path)) compressed += gzipSync(bytes).length;
  if (file.path.endsWith('.wasm')) { assert(WebAssembly.validate(bytes), file.path); wasm++; }
  if (file.path.endsWith('.html')) {
    const html=bytes.toString('utf8');
    assert(/<html[^>]+lang=/.test(html), 'missing html lang '+file.path);
    assert(!/<(?:script|link)[^>]+(?:src|href)=["']https?:/i.test(html), 'external script/style '+file.path);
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
assert(wasm>0,'no real WASM module in site');
assert(compressed <= 500_000, 'initial site runtime assets exceed 500 KB gzip');
console.log(`Verified ${seen.size} assets, ${wasm} WASM module(s); total compressed JS/CSS/WASM: ${compressed} bytes`);
