/* Disposable, local Python WASM runner. The opaque-origin bridge supplies
   the runtime base before executing this source in a classic blob Worker. */
const base = globalThis.__RL_RUNTIME_BASE__ || new URL('python-runtime/', self.location.href).href;
const ownFetch = globalThis.fetch.bind(globalThis);
const encoder = new TextEncoder(), decoder = new TextDecoder();
const SOURCE_LIMIT = 64 * 1024, OUTPUT_LIMIT = 30 * 1024, MESSAGE_LIMIT = 512;
let running = false, executionStarted = false;
let allowedAssets = new Set();
const baseURL = new URL(base);
function packageURL(name) { return new URL(name, baseURL).href; }

function localAsset(input, init) {
  if (executionStarted) throw Error('Network access is disabled during Python execution.');
  const value = typeof input === 'string' || input instanceof URL ? input : input?.url;
  const url = new URL(value, baseURL);
  const method = init?.method ?? input?.method ?? 'GET';
  const relative = decodeURIComponent(url.pathname).slice(decodeURIComponent(baseURL.pathname).length);
  if (method !== 'GET' || url.origin !== baseURL.origin || !url.pathname.startsWith(baseURL.pathname) ||
      url.search || url.hash || !allowedAssets.has(relative)) {
    throw Error('Only pinned local Python runtime assets can be loaded.');
  }
  return url.href;
}
function restrictFetch() {
  globalThis.fetch = async (input, init = {}) => {
    const url = localAsset(input, init);
    const response = await ownFetch(url, {...init,method:'GET',credentials:'omit'});
    if (!response.ok) throw Error('Local runtime asset unavailable (HTTP '+response.status+').');
    return response;
  };
}
function closeNetwork() {
  executionStarted = true;
  // Defence in depth; the opaque origin and iframe CSP are independent
  // boundaries. This is not a proof against arbitrary hostile Python.
  for (const name of ['XMLHttpRequest','WebSocket','EventSource','Worker','SharedWorker','importScripts']) {
    try {Object.defineProperty(globalThis,name,{value:undefined,writable:false,configurable:false});} catch {}
  }
  try {Object.defineProperty(globalThis,'fetch',{value:globalThis.fetch,writable:false,configurable:false});}catch{}
}
function heapSize(runtime) {
  const n=runtime?._module?.HEAPU8?.buffer?.byteLength;
  return Number.isSafeInteger(n)?n:null;
}
function emit(runId,type,details={}) { postMessage({type,runId,...details}); }
function boundedOutput(runId) {
  let used=0,messages=0,limited=false;
  return (stream,text)=>{
    if(limited)return;
    const marker='\n[Output limit reached; remaining output omitted.]\n';
    const markerBytes=encoder.encode(marker).length;
    const bytes=encoder.encode(String(text)+'\n');
    if(used+bytes.length>OUTPUT_LIMIT-markerBytes||messages>=MESSAGE_LIMIT-1){
      const remaining=Math.max(0,OUTPUT_LIMIT-markerBytes-used);
      // Decode only a complete UTF-8 prefix. In particular, a partial
      // four-byte code point with three bytes left must not become U+FFFD.
      let end=Math.min(bytes.length,remaining);
      while(end>0&&end<bytes.length&&(bytes[end]&0xc0)===0x80)end--;
      const fragment=decoder.decode(bytes.subarray(0,end));
      emit(runId,'output',{stream,text:fragment+marker});
      limited=true;return;
    }
    used+=bytes.length;messages++;
    emit(runId,'output',{stream,text:decoder.decode(bytes)});
  };
}
async function prepare(profile,runId) {
  emit(runId,'status',{stage:'loading',message:'Loading pinned local Python runtime…'});
  // The manifest itself is static build output. Load only this known path
  // before installing the profile-specific allow-list.
  const response=await ownFetch(packageURL('runtime-manifest.json'),{credentials:'omit'});
  if(!response.ok)throw Error('Python runtime manifest is unavailable (HTTP '+response.status+').');
  const manifest=await response.json();
  const selection=manifest.profiles?.[profile];
  if(manifest.schemaVersion!==1||manifest.versions?.pyodide!=='314.0.2'||!selection||
      !Array.isArray(selection.assets)||!Array.isArray(selection.packages)||!Array.isArray(selection.wheels))
    throw Error('Unsupported Python runtime manifest/profile.');
  allowedAssets=new Set(selection.assets);
  restrictFetch();
  const {loadPyodide}=await import(packageURL('pyodide.mjs'));
  // No DOM/browser APIs exposed through the ordinary js module. The empty
  // CPU capability view supports the downstream torch accelerator probe.
  const cpuGlobals=Object.create(null);
  cpuGlobals.globalThis=cpuGlobals;
  cpuGlobals.navigator=Object.freeze(Object.create(null));
  Object.freeze(cpuGlobals);
  const runtime=await loadPyodide({indexURL:base,jsglobals:cpuGlobals});
  const progress=()=>{};
  await runtime.loadPackage(selection.packages,{messageCallback:progress});
  if(selection.wheels.length)await runtime.loadPackage(selection.wheels.map(packageURL),{messageCallback:progress});
  // Confirm actual loaded modules, not merely downloaded assets.
  const expression = profile==='numpy'
    ? 'import sys, numpy as np\nimport json\njson.dumps({"python":sys.version.split()[0],"numpy":np.__version__})'
    : profile==='gymnasium'
      ? 'import sys, numpy as np, gymnasium as gym\nimport json\njson.dumps({"python":sys.version.split()[0],"numpy":np.__version__,"gymnasium":gym.__version__})'
      : 'import sys, numpy as np, gymnasium as gym, torch, stable_baselines3 as sb3\nimport json\njson.dumps({"python":sys.version.split()[0],"numpy":np.__version__,"gymnasium":gym.__version__,"torch":torch.__version__,"sb3":sb3.__version__})';
  const versions=JSON.parse(runtime.runPython(expression));
  closeNetwork();
  const metadata={profile,pyodide:manifest.versions.pyodide,...versions,device:'cpu'};
  return {runtime,metadata};
}
self.onmessage=async({data})=>{
  if(running||data?.type!=='run')return;
  const {runId,source,profile='numpy'}=data;
  if(!Number.isSafeInteger(runId)&&typeof runId!=='string')return;
  running=true;
  let runtime,metadata;
  const start=performance.now();
  try {
    if(self.location.origin!=='null')throw Error('Python must run through the isolated opaque-origin runner.');
    if(typeof source!=='string'||encoder.encode(source).length>SOURCE_LIMIT)
      throw Error('Python source exceeds the 64 KiB limit.');
    if(!['numpy','gymnasium','rl'].includes(profile))throw Error('Unknown Python package profile.');
    ({runtime,metadata}=await prepare(profile,runId));
    const output=boundedOutput(runId);
    runtime.setStdout({batched:text=>output('stdout',text)});
    runtime.setStderr({batched:text=>output('stderr',text)});
    emit(runId,'status',{stage:'running',message:'Executing your Python source in local WebAssembly.',
      runtime:metadata,wasmBytes:heapSize(runtime)});
    const namespace=runtime.runPython("dict(__name__='__main__')");
    try {const result=await runtime.runPythonAsync(source,{globals:namespace,filename:'experiment.py'});result?.destroy?.();}
    finally{namespace.destroy();}
    emit(runId,'done',{runtime:metadata,wasmBytes:heapSize(runtime),elapsedMs:Math.round(performance.now()-start)});
  }catch(error){
    emit(runId,'error',{message:String(error?.message||error).slice(0,OUTPUT_LIMIT),runtime:metadata??null,
      wasmBytes:heapSize(runtime),elapsedMs:Math.round(performance.now()-start)});
  }
  // A fresh worker is required for the next source. The host removes this
  // iframe/worker on completion, error, timeout or Cancel.
};
