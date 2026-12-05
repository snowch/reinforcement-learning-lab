import { readdir, readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
const root = 'dist';
async function walk(dir) {
  const entries = await readdir(dir, {withFileTypes:true});
  return (await Promise.all(entries.map(e => e.isDirectory() ? walk(join(dir,e.name)) : join(dir,e.name)))).flat();
}
const files = [];
for (const file of (await walk(root)).sort()) {
  if (file === join(root,'asset-manifest.json')) continue;
  const bytes = await readFile(file);
  files.push({path:relative(root,file), bytes:bytes.length, sha256:createHash('sha256').update(bytes).digest('hex')});
}
const {version} = JSON.parse(await readFile('package.json','utf8'));
await writeFile(join(root,'asset-manifest.json'), JSON.stringify({version, source:'repository build', files}, null, 2)+'\n');
