// Node-only transport adapter for exercising the production worker in an
// isolated thread against the exact built WASM. Browser QA separately verifies
// browser Worker, network, controls and Pages asset loading.
import { parentPort } from 'node:worker_threads';
import { readFile } from 'node:fs/promises';
globalThis.self = {
  postMessage: value => parentPort.postMessage(value),
  addEventListener: (type, listener) => {
    if (type !== 'message') throw new Error('Unexpected worker event');
    parentPort.on('message', data => listener({ data }));
  }
};
let firstFetch = true;
globalThis.fetch = async url => {
  // Route only the production worker's local artifact URL to the build output.
  if (url.href !== new URL('../web/engine.wasm', import.meta.url).href) throw new Error('Unexpected asset request');
  // Deliberately delay the first response to exercise stale in-flight init.
  if (firstFetch) {
    firstFetch = false;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return new Response(await readFile(new URL('./engine.wasm', import.meta.url)));
};
await import('../web/worker.mjs');
