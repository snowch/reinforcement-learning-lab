// Original source-first staging of pinned upstream assets. No runtime CDN.
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { copyFile, mkdir, readFile, rename, readdir, stat, writeFile, rm } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const configRoot = join(root, 'python-runtime');
const upstream = join(configRoot, 'node_modules', 'pyodide');
const cache = join(configRoot, '.cache');
const target = resolve(process.argv[2] ?? join(root, 'dist/assets/python-runtime'));
const config = JSON.parse(await readFile(join(configRoot,'assets.json'),'utf8'));
const lock = JSON.parse(await readFile(join(upstream,'pyodide-lock.json'),'utf8'));
const core = ['pyodide.mjs','pyodide.asm.mjs','pyodide.asm.wasm','python_stdlib.zip','pyodide-lock.json'];
if(Object.keys(config.core).length!==core.length||core.some(name=>!config.core[name]))throw Error('Invalid pinned Pyodide core manifest.');
const cdn = 'https://cdn.jsdelivr.net/pyodide/v'+config.pyodideVersion+'/full/';
const sha = bytes=>createHash('sha256').update(bytes).digest('hex');
async function fileSha(path) { try {return sha(await readFile(path));} catch(e){if(e.code==='ENOENT')return null;throw e;} }
function closure(names, found=new Map()){
  for(const name of names){
    if(found.has(name))continue;
    const pkg=lock.packages[name];
    if(!pkg)throw Error('Missing official Pyodide package '+name);
    found.set(name,{name:pkg.file_name,sha256:pkg.sha256,url:new URL(pkg.file_name,cdn).href,version:pkg.version});
    closure(pkg.depends,found);
  }
  return [...found.values()];
}
await mkdir(cache,{recursive:true});
await mkdir(target,{recursive:true});
const artifacts=new Map(), profiles={};
for(const [profile,entry] of Object.entries(config.profiles)){
  const dependencies=[...closure(entry.packages),...entry.wheels.map(key=>config.wheels[key])];
  for(const asset of dependencies)artifacts.set(asset.name,asset);
  profiles[profile]={packages:entry.packages,wheels:entry.wheels.map(key=>config.wheels[key].name),assets:[...core,...dependencies.map(a=>a.name)].sort()};
}
async function stage(asset){
  const existing=join(cache,asset.name);
  if(await fileSha(existing)!==asset.sha256){
    const partial=existing+'.tmp-'+process.pid;
    try {
      await exec('curl',['-fsSL','--retry','3','--max-time','180','-o',partial,asset.url]);
      if(await fileSha(partial)!==asset.sha256)throw Error('Hash mismatch for '+asset.name);
      await rename(partial,existing);
    } finally{await rm(partial,{force:true});}
  }
  await copyFile(existing,join(target,asset.name));
}
await Promise.all([
  ...core.map(async name=>{
    const file=join(upstream,name),expected=config.core[name];
    if((await stat(file)).size!==expected.bytes||await fileSha(file)!==expected.sha256)
      throw Error('Pinned Pyodide core integrity mismatch: '+name);
    await copyFile(file,join(target,name));
  }),
  ...Array.from(artifacts.values(),stage)
]);
const assets=[];
for(const name of [...core,...artifacts.keys()].sort()){
  const file=join(target,name),asset=artifacts.get(name);
  assets.push({name,bytes:(await stat(file)).size,sha256:await fileSha(file),
    origin:asset?.url??`npm:pyodide@${config.pyodideVersion}/${name}`});
}
for(const profile of Object.values(profiles))
  profile.bytes=profile.assets.reduce((sum,name)=>sum+assets.find(a=>a.name===name).bytes,0);
await mkdir(join(target,'licenses'),{recursive:true});
for(const name of (await readdir(join(configRoot,'licenses'))).sort())
  await copyFile(join(configRoot,'licenses',name),join(target,'licenses',name));
await copyFile(join(configRoot,'THIRD_PARTY.md'),join(target,'THIRD_PARTY.md'));
const manifest={schemaVersion:1,versions:{pyodide:config.pyodideVersion,python:config.pythonVersion,torch:config.torchVersion,
  gymnasium:'0.29.1',stableBaselines3:'2.9.2'},profiles,assets};
await writeFile(join(target,'runtime-manifest.json'),JSON.stringify(manifest,null,2)+'\n');
console.log('Pinned Python profiles:',Object.fromEntries(Object.entries(profiles).map(([name,p])=>[name,p.bytes])));
