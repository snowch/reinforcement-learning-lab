// Original local code-first runner. A disposable worker per explicit run ensures Stop
// also works during startup or synchronous Python loops. No learner text in URLs.
import {createPythonWorker} from './python-worker-adapter.mjs';
const root=document.querySelector('[data-python-activity]');
if(root)mount(root);

function mount(root){
  const $=name=>root.querySelector('#python-'+name);
  const source=$('source'),draft=$('draft'),output=$('output');
  const originals=Object.fromEntries(['starter','exercise','reference'].map(key=>[key,root.querySelector('[data-python-original="'+key+'"]').value]));
  const encoder=new TextEncoder(),limit=65536,outputLimit=30*1024;
  const size=value=>encoder.encode(value).length;
  const outputMarker='\n[Further output omitted: output limit reached.]',markerBytes=size(outputMarker);
  const valid=value=>typeof value==='string'&&size(value)<=limit&&!value.includes('\x00');
  const key='rl-lab:v1:python:'+root.dataset.pythonActivity;
  const drafts={starter:originals.starter,exercise:originals.exercise};
  let storageAvailable=true,selection='starter',revealed=false,worker=null,serial=0,active=null,timeout=null;
  let shown=null,buffer='',outputBytes=0,overflow=false,flushTimer=null,offlineBlocked=false;
  const put=(name,text)=>{const node=$(name);if(node.textContent!==text)node.textContent=text;};
  try{
    const saved=JSON.parse(localStorage.getItem(key)??'null');
    if(saved?.version===1){
      for(const name of ['starter','exercise'])if(valid(saved.drafts?.[name]))drafts[name]=saved.drafts[name];
      if(Object.hasOwn(drafts,saved.selection))selection=saved.selection;
    }
  }catch{storageAvailable=false;}
  const lastSaved={...drafts};
  function draftStatus(message){
    put('draft-status',message??(storageAvailable?'Editable drafts are stored in this browser.':'Browser storage is unavailable. Editable drafts remain in this tab only.'));
  }
  function save(){
    try{
      for(const name of ['starter','exercise'])if(valid(drafts[name]))lastSaved[name]=drafts[name];
      localStorage.setItem(key,JSON.stringify({version:1,selection:selection==='reference'?'starter':selection,drafts:lastSaved}));
      storageAvailable=true;draftStatus(Object.values(drafts).every(valid)?'Drafts saved in this browser.':'A draft exceeds 64 KiB or contains an invalid character. Its latest text remains in this tab only.');
    }catch{storageAvailable=false;draftStatus();}
  }
  function markOutput(){
    if(!shown){put('output-note','Output appears here only after an actual run.');return;}
    const changed=shown.source!==source.value||shown.draft!==selection;
    put('output-note',changed?'Earlier output — the selected draft or source has changed since that run.':shown.note);
  }
  function sync(){
    const busy=Boolean(active),blocked=offlineBlocked;
    source.disabled=blocked;source.readOnly=busy||selection==='reference';
    draft.disabled=busy||blocked;$('reveal').disabled=busy||blocked||revealed;
    $('run').disabled=busy||blocked;$('stop').disabled=!busy;
    $('download').disabled=!valid(source.value);$('download-run').disabled=busy||!shown;
    $('restore').disabled=busy||blocked||selection==='reference'||source.value===originals[selection];
  }
  function apply(name){
    selection=name;draft.value=name;source.value=name==='reference'?originals.reference:drafts[name];
    markOutput();sync();
  }
  draft.addEventListener('change',()=>{
    if(active||offlineBlocked)return;
    const name=draft.value;
    if(name==='reference'&&!revealed){draft.value=selection;return;}
    if(!Object.hasOwn(originals,name))return;
    apply(name);
    if(name!=='reference')save();
  });
  $('reveal').addEventListener('click',()=>{
    if(active||offlineBlocked)return;
    revealed=true;const option=draft.querySelector('[value="reference"]');option.hidden=false;option.disabled=false;
    apply('reference');draft.focus();
  });
  source.addEventListener('input',()=>{
    if(active||offlineBlocked||selection==='reference')return;
    drafts[selection]=source.value;
    if(valid(source.value))save();else draftStatus('Source exceeds 64 KiB or contains an invalid character. It is not saved; reduce the size before running.');
    markOutput();sync();
  });
  $('restore').addEventListener('click',()=>{
    if(active||offlineBlocked||selection==='reference')return;
    if(!window.confirm('Replace only this selected editable draft with the lesson original?'))return;
    drafts[selection]=originals[selection];apply(selection);save();source.focus();
  });
  function download(contents,type,filename){
    const url=URL.createObjectURL(new Blob([contents],{type}));
    const link=document.createElement('a');link.href=url;link.download=filename;link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  $('download').addEventListener('click',()=>{
    if(valid(source.value))download(source.value,'text/x-python;charset=utf-8',root.dataset.pythonActivity+'-'+selection+'.py');
  });
  $('download-run').addEventListener('click',()=>{
    if(active||!shown)return;
    download(JSON.stringify({schemaVersion:1,kind:'python-run',activity:root.dataset.pythonActivity,profile:root.dataset.pythonProfile,
      draft:shown.draft,source:shown.source,stopReason:shown.stopReason,executionStarted:shown.executionStarted,
      output:output.textContent,outputLimitReached:overflow||buffer.includes('[Output limit reached; remaining output omitted.]'),
      error:shown.error??null,runtime:shown.runtime??null,elapsedMs:shown.elapsedMs??null,wasmBytes:shown.wasmBytes??null},null,2)+'\n',
      'application/json;charset=utf-8',root.dataset.pythonActivity+'-run.json');
  });
  const cancelTimeout=()=>{clearTimeout(timeout);timeout=null;};
  function setTimeoutFor(message,ms){
    cancelTimeout();timeout=setTimeout(()=>finish(message,'Run stopped at the time limit. Output received so far is retained.',null,'timeout'),ms);
  }
  function flush(){
    clearTimeout(flushTimer);flushTimer=null;
    output.textContent=buffer+(overflow?outputMarker:'');
  }
  function append(value){
    if(overflow||typeof value!=='string'||!value.length)return;
    // Worker also imposes an output bound; defend independently at the UI boundary.
    const clipped=value.slice(0,outputLimit+1),bytes=encoder.encode(clipped),remaining=outputLimit-outputBytes;
    if(bytes.length>remaining||value.length>clipped.length){
      // Reserve space for the visible truncation marker, even when previous
      // stdout already filled the byte budget before a later error arrived.
      const combined=encoder.encode(buffer+clipped);
      let stop=Math.min(combined.length,outputLimit-markerBytes);
      while(stop>0&&stop<combined.length&&(combined[stop]&0xc0)===0x80)stop--;
      buffer=new TextDecoder().decode(combined.subarray(0,stop));outputBytes=stop;overflow=true;
    }else{buffer+=clipped;outputBytes+=bytes.length;}
    if(!flushTimer)flushTimer=setTimeout(flush,40);
  }
  function runtimeInfo(data){
    if(!shown||!data)return;
    if(data.runtime&&typeof data.runtime==='object'){
      const runtime={};
      for(const name of ['profile','python','pyodide','numpy','gymnasium','torch','sb3','device']){
        const v=data.runtime[name];if(typeof v==='string'&&v.length<100)runtime[name]=v;
      }
      shown.runtime=runtime;
    }
    if(Number.isFinite(data.elapsedMs)&&data.elapsedMs>=0)shown.elapsedMs=data.elapsedMs;
    if(Number.isSafeInteger(data.wasmBytes)&&data.wasmBytes>=0)shown.wasmBytes=data.wasmBytes;
    const parts=[];
    for(const name of ['python','pyodide','numpy','gymnasium','torch','sb3']){
      const v=shown.runtime?.[name];if(v)parts.push(name+' '+v);
    }
    if(shown.elapsedMs!==undefined)parts.push('total worker time (startup included) '+(shown.elapsedMs/1000).toFixed(2)+' s');
    if(shown.wasmBytes!==undefined)parts.push('last reported WASM allocation '+(shown.wasmBytes/1048576).toFixed(1)+' MiB');
    put('runtime',parts.length?parts.join(' · '):'No runtime measurements reported.');
  }
  function finish(message,note,data=null,reason='error'){
    if(!active)return;
    cancelTimeout();worker?.terminate();worker=null;active=null;flush();
    shown.note=note;shown.stopReason=reason;markOutput();put('status',message);
    runtimeInfo(data);sync();
  }
  $('stop').addEventListener('click',()=>finish('Stopped.','Run stopped by you. Output received so far is retained.',null,'stopped'));
  $('run').addEventListener('click',()=>{
    if(active||offlineBlocked)return;
    if(!valid(source.value)||!source.value.trim()){put('status','Enter nonempty Python source of at most 64 KiB.');return;}
    const text=source.value,runId=++serial;
    shown={source:text,draft:selection,note:'Actual output from the running program.',executionStarted:false};buffer='';outputBytes=0;overflow=false;flush();markOutput();
    put('runtime','This run has not completed.');put('status','Starting local Python runtime…');active={runId};
    sync();
    try{
      const instance=createPythonWorker();worker=instance;
      instance.onerror=event=>{
        if(worker!==instance||active?.runId!==runId)return;
        event.preventDefault?.();append((event.message||'Python worker could not start')+'\n');
        finish('Python worker failed. Try another run or check the connection.','Run failed. Output received so far is retained.');
      };
      instance.onmessageerror=()=>{if(worker===instance&&active?.runId===runId)finish('Python worker response unreadable.','Run failed. Output received so far is retained.');};
      instance.onmessage=({data})=>{
        if(worker!==instance||active?.runId!==runId||data?.runId!==runId)return;
        if(data.type==='status'){
          if(typeof data.message==='string')put('status',data.message.slice(0,500));
          if(data.stage==='running'&&!active.executing){active.executing=true;shown.executionStarted=true;runtimeInfo(data);setTimeoutFor('Python execution timed out. See source and try a smaller run.',120000);}
        }else if(data.type==='output')append(data.text);
        else if(data.type==='done'){
          finish('Run complete.','Actual output from the completed run.',data,'complete');
          if(!buffer&&!overflow){shown.note='Run completed without printing output.';markOutput();}
        }else if(data.type==='error'){
          shown.error=String(data.message??'Unknown Python error').slice(0,outputLimit);
          append((buffer&&!buffer.endsWith('\n')?'\n':'')+shown.error+'\n');
          const diagnostic=shown.error.trim().split('\n').at(-1).slice(0,250);
          finish('Run failed. '+diagnostic+' Read the output and edit the code before trying again.','Actual output and error from the failed run.',data);
        }else finish('Unexpected worker response.','Run failed. Output received so far is retained.');
      };
      setTimeoutFor('Python runtime startup timed out. Check the connection and retry.',120000);
      instance.postMessage({type:'run',runId,source:text,profile:root.dataset.pythonProfile});
    }catch(error){
      append(String(error?.message??error)+'\n');
      finish('Python worker could not start.','Run failed. Output received so far is retained.');
    }
  });
  addEventListener('pagehide',()=>finish('Stopped by navigation.','Run stopped by navigation. Output received so far is retained.',null,'navigation'));
  // Offline installation uses a release guard on restored documents. Do not start a
  // new runtime from an old document while version coherence is being checked.
  function offlineState(blocked){
    offlineBlocked=blocked;
    if(blocked&&active)finish('Stopped for an offline-version change.','Run stopped for an offline-version change. Output received so far is retained.',null,'offline-version-change');
    sync();
  }
  addEventListener('pageshow',event=>{if(event.persisted&&document.documentElement.dataset.offlineRestoring==='true')offlineState(true);});
  addEventListener('rl-lab:offline-restored',event=>offlineState(Boolean(event.detail?.stale)));
  addEventListener('rl-lab:offline-stale',()=>offlineState(true));
  addEventListener('rl-lab:before-offline-reload',event=>{if(active||!storageAvailable||Object.values(drafts).some(v=>!valid(v)))event.preventDefault();});
  offlineBlocked=document.documentElement.dataset.offlineRestoring==='true';
  apply(selection);draftStatus();put('status','Ready. Run code to start the local Python runtime.');
}
