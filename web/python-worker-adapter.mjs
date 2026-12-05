// Worker-like host backed by an opaque-origin sandbox iframe. No source is
// placed in the iframe URL and no application data store is shared with it.
export function createPythonWorker() {
  const bridge='rl-python-bridge-v1';
  const token=Array.from(crypto.getRandomValues(new Uint8Array(16)),byte=>byte.toString(16).padStart(2,'0')).join('');
  const frame=document.createElement('iframe');
  frame.hidden=true;
  frame.title='Isolated Python runner';
  frame.setAttribute('sandbox','allow-scripts');
  frame.src=new URL('./python-sandbox.html',import.meta.url).href;
  let closed=false,ready=false,queued=null;
  const api={onmessage:null,onerror:null,onmessageerror:null,postMessage,terminate};
  const timer=setTimeout(()=>{
    if(!ready&&!closed){api.onerror?.({message:'The isolated runner did not initialize.'});terminate();}
  },12000);
  function transmit(request){frame.contentWindow.postMessage({bridge,token,type:'run',request},'*');}
  function receive(e){
    if(closed||e.source!==frame.contentWindow||e.origin!=='null'||e.data?.bridge!==bridge)return;
    if(e.data.event?.type==='bridge-ready'){
      if(ready)return;ready=true;clearTimeout(timer);
      if(queued){const request=queued;queued=null;transmit(request);}
      return;
    }
    if(e.data.token!==token)return;
    api.onmessage?.({data:e.data.event});
  }
  function postMessage(request){
    if(closed)throw Error('Python runner is closed.');
    if(!ready){if(queued)throw Error('Python runner already has a request.');queued=request;return;}
    transmit(request);
  }
  function terminate(){
    if(closed)return;closed=true;clearTimeout(timer);queued=null;
    if(ready)frame.contentWindow?.postMessage({bridge,token,type:'cancel'},'*');
    window.removeEventListener('message',receive);
    frame.remove();
  }
  window.addEventListener('message',receive);
  document.body.append(frame);
  return api;
}
