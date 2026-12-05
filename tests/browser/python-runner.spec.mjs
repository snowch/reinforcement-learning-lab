import {test,expect} from '@playwright/test';
import {readFile} from 'node:fs/promises';

// Actual code-first runner smoke. No worker or network response is replaced.
// PYTHON_ACTIVITY_PATH may select the review fixture until a canonical lesson
// route is wired into the course. The base URL is the ordinary Playwright
// runtime setting and remains same-origin.
const route=process.env.PYTHON_ACTIVITY_PATH??'lessons/choose-and-update-a-q-cell/';
const field=(p,id)=>p.locator('#python-'+id);
const button=(p,name)=>p.getByRole('button',{name,exact:true});
async function open(p){
 await p.goto(route||'./');
 await expect(button(p,'Run code')).toBeEnabled({timeout:30_000});
 await expect(field(p,'source')).toBeEditable();
 await expect(field(p,'output')).toHaveText('');
 await expect(field(p,'status')).toContainText(/Ready/);
}
async function exec(p,source,{failed=false}={}){
 await field(p,'source').fill(source);
 await button(p,'Run code').click();
 await expect(field(p,'status')).toHaveText(failed?/Run failed/:/Run complete/,{timeout:180_000});
 return field(p,'output').textContent();
}
async function tools(p){const summary=p.getByText('Source and run details',{exact:true});if(!await summary.evaluate(el=>el.parentElement.open))await summary.click();}
async function runArchive(p){
 await tools(p);const promise=p.waitForEvent('download');await button(p,'Download run').click();
 const d=await promise;expect(d.suggestedFilename()).toMatch(/-run\.json$/);
 return JSON.parse(await readFile(await d.path(),'utf8'));
}
const code=(factor=2)=>`import numpy as np
def value(x):
    result = []
    for i in range(4):
        result.append(x * i)
    return result
values = np.array(value(${factor}), dtype=np.int64)
print("values", values.tolist())
print("total", int(values.sum()))
print("dot", int(np.dot(values, values)))
`;

test('actual multiline Python and NumPy edit changes output; runtime and downloaded source are genuine',async({page},testInfo)=>{
 test.setTimeout(360_000);
 const requests=[],errors=[],wasm=[];
 page.context().on('request',r=>requests.push(r.url()));
 page.on('pageerror',e=>errors.push(e.message));
 page.context().on('response',r=>{if(/\.wasm(?:\?|$)/.test(r.url()))wasm.push({url:r.url(),status:r.status(),mime:r.headers()['content-type']});});
 await open(page);
 await expect(button(page,'Stop')).toBeDisabled();
 const source=code(2),output=await exec(page,source);
 expect(output).toContain('values [0, 2, 4, 6]');expect(output).toContain('total 12');expect(output).toContain('dot 56');
 await tools(page);await expect(field(page,'runtime')).toContainText(/python/i);
 await field(page,'source').fill(code(3));await expect(field(page,'output-note')).toContainText(/Earlier output/);
 expect(await field(page,'output').textContent()).toBe(output);
 const modified=await exec(page,code(3));
 expect(modified).toContain('values [0, 3, 6, 9]');expect(modified).toContain('total 18');expect(modified).toContain('dot 126');
 const repeated=await exec(page,code(3));expect(repeated).toBe(modified);
 const downloadPromise=page.waitForEvent('download');await button(page,'Download source').click();
 const file=await downloadPromise;expect(file.suggestedFilename()).toMatch(/\.py$/);
 expect(await readFile(await file.path(),'utf8')).toBe(code(3));
 await field(page,'source').fill('print("not executed yet")\n');
 await expect(field(page,'output-note')).toContainText(/Earlier output/);
 const actual=await runArchive(page);
 expect(actual).toMatchObject({schemaVersion:1,kind:'python-run',draft:'starter',source:code(3),stopReason:'complete',executionStarted:true,output:modified,outputLimitReached:false,error:null});
 expect(actual.runtime.python).toMatch(/^3\./);expect(actual.runtime.pyodide).toBeTruthy();expect(actual.runtime.numpy).toBeTruthy();
 expect(actual.elapsedMs).toBeGreaterThan(0);expect(actual.wasmBytes).toBeGreaterThan(0);
 expect(errors).toEqual([]);expect(wasm.some(r=>r.status===200&&r.mime?.includes('application/wasm'))).toBe(true);
 const origin=new URL(page.url()).origin;
 expect(requests.filter(url=>/^https?:/.test(url)&&new URL(url).origin!==origin)).toEqual([]);
 expect(requests.every(url=>!url.includes('total%20')&&!url.includes('values%20'))).toBe(true);
 await testInfo.attach('actual-python-evidence.json',{body:JSON.stringify({source:code(3),modified,wasm,requests,errors},null,2),contentType:'application/json'});
 await expect(field(page,'runtime')).toContainText(/numpy/i);
});

test('own exercise, starter, reference and restore remain independent; reload never runs or restores results',async({page})=>{
 test.setTimeout(240_000);
 await open(page);const originalStarter=await field(page,'source').inputValue();
 const starter='print("STARTER-DRAFT-37")\n',exercise='print("OWN-EXERCISE-DRAFT-45")\n';
 await field(page,'source').fill(starter);await field(page,'draft').selectOption('exercise');
 const originalExercise=await field(page,'source').inputValue();await field(page,'source').fill(exercise);
 await button(page,'Reveal reference').click();await expect(field(page,'draft')).toHaveValue('reference');
 await expect(field(page,'source')).not.toBeEditable();await expect(field(page,'source')).not.toHaveValue(exercise);
 await field(page,'draft').selectOption('starter');await expect(field(page,'source')).toHaveValue(starter);
 await field(page,'draft').selectOption('exercise');await expect(field(page,'source')).toHaveValue(exercise);
 expect(await exec(page,exercise)).toContain('OWN-EXERCISE-DRAFT-45');
 await page.reload();await expect(button(page,'Run code')).toBeEnabled();
 await expect(field(page,'source')).toHaveValue(exercise);await expect(field(page,'output')).toHaveText('');
 await expect(field(page,'status')).toContainText(/Ready/);await tools(page);await expect(button(page,'Download run')).toBeDisabled();
 page.once('dialog',d=>d.accept());await button(page,'Restore draft').click();
 await expect(field(page,'source')).toHaveValue(originalExercise);
 await field(page,'draft').selectOption('starter');await expect(field(page,'source')).toHaveValue(starter);
 page.once('dialog',d=>d.accept());await button(page,'Restore draft').click();await expect(field(page,'source')).toHaveValue(originalStarter);
});

test('real Python error reports traceback, fresh interpreter avoids prior globals, and corrected run succeeds',async({page})=>{
 test.setTimeout(360_000);await open(page);
 const a=await exec(page,'hidden_value = 37\nprint(hidden_value)\n');expect(a).toContain('37');
 const b=await exec(page,'print("before error")\nprint(hidden_value)\n',{failed:true});
 expect(b).toContain('before error');expect(b).toMatch(/NameError|not defined/i);
 const failed=await runArchive(page);expect(failed).toMatchObject({stopReason:'error',executionStarted:true,source:'print("before error")\nprint(hidden_value)\n',output:b});
 expect(failed.error).toMatch(/NameError|not defined/i);
 const c=await exec(page,'def broken(:\n    pass\n',{failed:true});expect(c).toMatch(/SyntaxError|invalid syntax/i);
 const d=await exec(page,'print(sum(i*i for i in range(6)))\n');expect(d.trim()).toBe('55');
});

test('Stop terminates a real nonterminating Python loop and a fresh worker recovers',async({page})=>{
 test.setTimeout(240_000);await open(page);
 await field(page,'source').fill('print("loop started", flush=True)\nwhile True:\n    pass\n');
 await button(page,'Run code').click();await expect(button(page,'Stop')).toBeEnabled();
 await expect(field(page,'output')).toContainText('loop started',{timeout:180_000});
 await expect(button(page,'Run code')).toBeDisabled();
 const frame=page.locator('iframe[title="Isolated Python runner"]');
 await expect(frame).toHaveCount(1);
 await expect(frame).toHaveAttribute('sandbox','allow-scripts');
 const isolation=await frame.evaluate(f=>{try{void f.contentWindow.document;return false;}catch(e){return e.name==='SecurityError';}});
 expect(isolation).toBe(true);
 // WebKit treats 'self' in an opaque frame as null; it needs explicit
 // deployment/loopback sources, intersected before any worker with the
 // exact loaded frame URL origin. Never grant a general HTTP(S) source.
 const policies=await frame.contentFrame().locator('meta[http-equiv="Content-Security-Policy"]').evaluateAll(nodes=>nodes.map(node=>node.content));
 const origin=new URL(page.url()).origin;
 expect(policies).toHaveLength(2);
 expect(policies[1].split(';').map(d=>d.trim())).toContain('connect-src '+origin);
 expect(policies[1]).not.toContain('http: https:');
 await button(page,'Stop').click();
 await expect(frame).toHaveCount(0);await expect(field(page,'status')).toHaveText('Stopped.');
 await expect(field(page,'output')).toContainText('loop started');
 await expect(button(page,'Stop')).toBeDisabled();
 const stopped=await runArchive(page);
 expect(stopped).toMatchObject({stopReason:'stopped',executionStarted:true,source:'print("loop started", flush=True)\nwhile True:\n    pass\n'});
 expect(stopped.output).toContain('loop started');
 const fresh=await exec(page,'print("fresh", 6 * 7)\n');expect(fresh.trim()).toBe('fresh 42');
});

test('large actual stdout is bounded; narrow source and output do not force page overflow',async({page},testInfo)=>{
 test.setTimeout(240_000);await open(page);
 // Reserve exactly three bytes after a long ASCII prefix, then print a
 // four-byte Unicode character. The worker must stop before that character,
 // not substitute U+FFFD (whose three bytes would fit the remaining budget).
 const marker='\n[Output limit reached; remaining output omitted.]\n';
 const prefixLength=30*1024-Buffer.byteLength(marker,'utf8')-3;
 const boundarySource=`print('a' * ${prefixLength} + '😀' + 'Z' * 10)\n`;
 const output=await exec(page,boundarySource);
 expect(output).toBe('a'.repeat(prefixLength)+marker);
 expect(output).not.toContain('\ufffd');
 expect(Buffer.byteLength(output,'utf8')).toBeLessThanOrEqual(30*1024);
 const a=await runArchive(page);expect(a).toMatchObject({stopReason:'complete',executionStarted:true,output,outputLimitReached:true});
 // A real exception after already capped multibyte stdout must not append
 // unbounded diagnostic bytes or split a UTF-8 sequence. The traceback is
 // preserved separately in the run archive and the status still identifies it.
 const failingSource="print('é' * 50000)\nraise ValueError('after capped output')\n";
 const cappedError=await exec(page,failingSource,{failed:true});
 expect(cappedError).toContain('ééé');expect(cappedError).toMatch(/omit|truncat|limit/i);
 expect(cappedError).not.toContain('\ufffd');
 expect(Buffer.byteLength(cappedError,'utf8')).toBeLessThanOrEqual(30*1024);
 await expect(field(page,'status')).toContainText(/ValueError: after capped output/);
 const failed=await runArchive(page);
 expect(failed).toMatchObject({stopReason:'error',executionStarted:true,source:failingSource,output:cappedError,outputLimitReached:true});
 expect(failed.error).toContain('ValueError: after capped output');
 const width=await page.evaluate(()=>({viewport:document.documentElement.clientWidth,page:document.documentElement.scrollWidth}));
 expect(width.page).toBeLessThanOrEqual(width.viewport);
 await testInfo.attach('actual-python-output.png',{body:await page.screenshot({fullPage:true,caret:'initial'}),contentType:'image/png'});
});


test('Stop during startup exports a truthful nonexecuted attempt and removes the isolated frame',async({page})=>{
 test.setTimeout(180_000);await open(page);
 const source='print("startup probe")\n';
 await field(page,'source').fill(source);
 await button(page,'Run code').click();await button(page,'Stop').click();
 await expect(field(page,'status')).toHaveText('Stopped.');
 await expect(page.locator('iframe[title="Isolated Python runner"]')).toHaveCount(0);
 const attempted=await runArchive(page);
 expect(attempted).toMatchObject({schemaVersion:1,kind:'python-run',stopReason:'stopped',executionStarted:false,source,output:'',runtime:null});
});
