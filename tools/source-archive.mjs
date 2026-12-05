// Produce one complete, reproducible source bundle. Do not include compiler
// binaries, node_modules, generated WASM, private records or user drafts.
import { readdir, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
const files = (await readdir('engine',{withFileTypes:true}))
  .filter(entry => entry.isFile() && /\.(?:c|h|mjs|md|json)$/.test(entry.name))
  .map(entry=>'engine/'+entry.name);
files.push('web/worker.mjs');
files.sort();
const bytes=execFileSync('tar',[
  '--format=ustar','--sort=name','--mtime=@0','--owner=0','--group=0',
  '--numeric-owner','--mode=u=rw,go=r','-cf','-',...files
],{maxBuffer:4*1024*1024});
await writeFile('dist/source/engine-source.tar.gz',gzipSync(bytes,{level:9}));
