import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { resolve, sep, extname } from 'node:path';

const root = resolve('dist');
const base = '/reinforcement-learning-lab/';
const port = Number(process.env.PORT ?? 4173);
const mime = { '.html':'text/html; charset=utf-8', '.css':'text/css; charset=utf-8', '.mjs':'text/javascript; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.wasm':'application/wasm', '.json':'application/json; charset=utf-8', '.svg':'image/svg+xml', '.md':'text/plain; charset=utf-8', '.c':'text/plain; charset=utf-8', '.h':'text/plain; charset=utf-8', '.py':'text/plain; charset=utf-8', '.txt':'text/plain; charset=utf-8', '.whl':'application/zip', '.zip':'application/zip', '.gz':'application/gzip' };
http.createServer(async (req, res) => {
  try {
    const path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (path === '/') { res.writeHead(302, {Location:base}); res.end(); return; }
    if (!path.startsWith(base)) { res.writeHead(404); res.end('Not found'); return; }
    let file = resolve(root, path.slice(base.length));
    if (file !== root && !file.startsWith(root + sep)) { res.writeHead(404); res.end('Not found'); return; }
    if ((await stat(file)).isDirectory()) file = resolve(file, 'index.html');
    const data = await readFile(file);
    res.writeHead(200, {'Content-Type':mime[extname(file)] ?? 'application/octet-stream', 'X-Content-Type-Options':'nosniff', 'Cache-Control':'no-store', 'Access-Control-Allow-Origin':'*'});
    res.end(data);
  } catch { res.writeHead(404); res.end('Not found'); }
}).listen(port, '0.0.0.0', () => console.log(`http://localhost:${port}${base}`));
