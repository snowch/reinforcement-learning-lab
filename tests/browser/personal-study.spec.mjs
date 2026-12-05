import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const STORE = 'rl-lab.personal-study.v1';
const field = (page,id) => page.locator('#personal-'+id);
const button = (page,name) => page.getByRole('button',{name,exact:true});
async function openTool(page) {
  await page.goto('tools/study-experiment/');
  await expect(field(page,'controls')).toBeVisible();
}
async function create(page,{title,subject='',origin='practice'}) {
  const panel=field(page,'create-panel');
  if(!await panel.evaluate(el=>el.open)) await panel.locator('summary').click();
  await field(page,'title').fill(title);await field(page,'subject').fill(subject);
  await field(page,'origin').selectOption(origin);
  if(origin==='actual') await field(page,'actual-consent').check();
  await button(page,'Create study experiment').click();
  await expect(field(page,'project-name')).toHaveText(title);
}
async function activity(page,name){
  await field(page,'activity-name').fill(name);await button(page,'Add activity').click();
  await expect(field(page,'activities')).toContainText(name);
}
async function settings(page,{mode,outcome='recall',fixed,epsilon=.1}){
  await field(page,'mode').selectOption(mode);await field(page,'outcome').selectOption(outcome);
  if(mode==='fixed')await field(page,'fixed').selectOption(fixed);
  if(mode==='contextual')await field(page,'epsilon').fill(String(epsilon));
  await button(page,'Save decision settings').click();
  await expect(field(page,'settings-status')).toContainText(/saved/i);
}
async function completed(page,{chosen,date,usefulness='',recall=false,familiarity='new',topic='',minutes=''}){
  // Context is supplied before the action in the real form.
  await field(page,'topic').fill(topic);
  await field(page,'familiarity').selectOption(familiarity);
  await field(page,'minutes').fill(minutes);
  await field(page,'chosen').selectOption(chosen);
  await field(page,'performed').fill(date);
  await field(page,'usefulness').selectOption(String(usefulness));
  await field(page,'request-recall').setChecked(recall);
  await button(page,'Record completed activity').click();
  await expect(field(page,'record-status')).toContainText(/saved/i);
}
async function download(page,label){
  const pending=page.waitForEvent('download');await button(page,label).click();
  return readFile(await (await pending).path(),'utf8');
}
const projectArchive=async page=>JSON.parse(await download(page,'Export JSON'));
async function counts(page,completedCount,scored,pending){
  for(const [id,value] of [['completed-count',completedCount],['scored-count',scored],['pending-count',pending]])
    await expect(field(page,id)).toHaveText(String(value));
}
async function dates(page){
  return page.evaluate(()=>[-4,-3,-2,-1].map(offset=>{
    const d=new Date();d.setDate(d.getDate()+offset);
    return [String(d.getFullYear()).padStart(4,'0'),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  }));
}
async function openDelete(page){
  const summary=page.getByText('Delete records from this browser',{exact:true});
  if(!await summary.evaluate(el=>el.parentElement.open))await summary.click();
}
async function noOldPersonalDOM(page,tokens){
  // Check the full DOM, including hidden details and all form values, without
  // claiming JavaScript heap erasure or browser-memory secure deletion.
  const residue=await page.evaluate(()=>[
    document.body.textContent,
    ...Array.from(document.querySelectorAll('input,textarea,select'),el=>el.value),
  ].join('\n'));
  for(const token of tokens)expect(residue).not.toContain(token);
}
async function selectOptionByName(page,name){
  return field(page,'chosen').locator('option').filter({hasText:new RegExp('^'+name+'$')}).getAttribute('value');
}

test('voluntary local study: consent, custom activities, override, delayed zero and skip, reload and independent exports',async({page,context},testInfo)=>{
  // These are test-only entered observations, never records about a real person.
  const sentinel='QA-local-only-83917';
  const requests=[];
  context.on('request',r=>{if(/^https?:/.test(r.url()))requests.push({url:r.url(),method:r.method(),body:r.postData()});});
  await openTool(page);
  const [dayA,dayB,dayC,dayD]=await dates(page);
  await page.evaluate(()=>localStorage.setItem('rl-lab:v1:draft:qa-private-preserve','unrelated lesson draft'));
  await field(page,'title').fill(sentinel);
  await field(page,'subject').fill('QA private subject 83917');
  await field(page,'origin').selectOption('actual');
  await expect(field(page,'actual-consent')).toBeVisible();
  await button(page,'Create study experiment').click(); // unchecked actual consent must not create
  await expect(field(page,'active')).toBeHidden();
  await field(page,'actual-consent').check();await button(page,'Create study experiment').click();
  await expect(field(page,'project-origin')).toContainText(/Actual voluntary/);
  await activity(page,'Cue QA');await activity(page,'Explain QA');
  const cue=await selectOptionByName(page,'Cue QA'), explain=await selectOptionByName(page,'Explain QA');
  expect(cue).not.toBe(explain);
  await expect(field(page,'suggest')).toBeDisabled(); // manual does not recommend
  await completed(page,{chosen:cue,date:dayA,usefulness:'2',recall:true,topic:sentinel,minutes:'12'});
  await counts(page,1,1,1);

  await settings(page,{mode:'fixed',fixed:cue,outcome:'recall'});
  // Set the decision context before requesting the suggestion.
  await field(page,'topic').fill(sentinel);
  await button(page,'Suggest activity').click();
  await expect(field(page,'suggestion')).toContainText(/Suggestion: Cue QA/);
  await expect(field(page,'chosen')).toHaveValue(cue);
  await expect(field(page,'suggestion')).toContainText(/100%/);
  await field(page,'chosen').selectOption(explain); // user override, not credited to suggestion
  await field(page,'performed').fill(dayB);
  await field(page,'usefulness').selectOption('');
  await field(page,'request-recall').check();
  await button(page,'Record completed activity').click();
  await counts(page,2,0,2);
  await expect(field(page,'timeline')).toContainText(/Override — credit goes to performed activity/);

  await page.reload();await expect(field(page,'controls')).toBeVisible();
  await counts(page,2,0,2);
  await expect(field(page,'suggestion')).toContainText(/No suggestion requested/);
  const pendingA=field(page,'pending-list').locator('article.personal-card').filter({hasText:dayA});
  await expect(pendingA).toContainText(/Cue QA/);
  await pendingA.getByLabel('Delayed recall score',{exact:true}).selectOption('0');
  await pendingA.getByLabel('Feedback date',{exact:true}).fill(dayC);
  await pendingA.getByRole('button',{name:'Record delayed score',exact:true}).click();
  await counts(page,2,1,1);
  await expect(field(page,'timeline')).toContainText('0 of 4 · observed '+dayC);
  const pendingB=field(page,'pending-list').locator('article.personal-card').filter({hasText:dayB});
  await pendingB.getByRole('button',{name:'Skip feedback',exact:true}).click();
  await counts(page,2,1,0);
  const rows=field(page,'estimates').locator('tbody tr');
  await expect(rows.nth(0).locator('th,td').nth(4)).toHaveText('0');
  await expect(rows.nth(1).locator('th,td').nth(3)).toHaveText('0');
  await expect(rows.nth(1).locator('th,td').nth(4)).toHaveText('Unknown');

  await settings(page,{mode:'contextual',outcome:'recall',epsilon:0});
  await button(page,'Suggest activity').click();
  await expect(field(page,'suggestion')).toContainText(/Suggestion: Cue QA/); // real observed zero still outranks unknown
  await expect(field(page,'suggestion')).toContainText(/1 scored observation.*observed mean 0/i);
  await field(page,'familiarity').selectOption('practised');
  await expect(field(page,'suggestion')).toContainText(/Context changed/);
  await expect(field(page,'chosen')).toHaveValue('');
  await button(page,'Suggest activity').click();
  await expect(field(page,'suggestion')).toContainText(/no scored evidence/i);
  await expect(field(page,'suggestion')).toContainText(/50%/);
  await field(page,'usefulness').selectOption('5');
  await field(page,'request-recall').check();
  await button(page,'Skip decision').click();
  await expect(field(page,'chosen')).toHaveValue('');
  await expect(field(page,'usefulness')).toHaveValue('');
  await expect(field(page,'request-recall')).not.toBeChecked();
  await counts(page,2,1,0);

  await settings(page,{mode:'random',outcome:'recall'});
  await button(page,'Suggest activity').click();
  await expect(field(page,'suggestion')).toContainText(/uniform random/i);
  const suggested=await field(page,'chosen').inputValue();
  await field(page,'chosen').selectOption(suggested===cue?explain:cue);
  await field(page,'performed').fill(dayD);
  await button(page,'Record completed activity').click();
  await counts(page,3,1,0);
  const actual=await projectArchive(page);
  expect(actual).toMatchObject({schema:'rl-lab-personal-study-project',version:1,project:{title:sentinel,origin:'actual'}});
  expect(actual.project.records).toHaveLength(3);
  expect(actual.project.records[0]).toMatchObject({performedOn:dayA,activityId:cue,mode:'manual',usefulness:2,recall:{status:'recorded',score:0,observedOn:dayC}});
  expect(actual.project.records[1]).toMatchObject({performedOn:dayB,activityId:explain,mode:'fixed',suggestion:{activityId:cue},usefulness:null,recall:{status:'skipped',score:null,observedOn:null}});
  expect(actual.project.records[2]).toMatchObject({performedOn:dayD,mode:'random',suggestion:{activityId:suggested,selectionProbability:.5},usefulness:null,recall:{status:'not-requested',score:null}});
  expect(actual.project.records[2].activityId).not.toBe(suggested);
  const csv=await download(page,'Export CSV');
  expect(csv).toContain('"recorded","0","'+dayC+'"');expect(csv).toContain('"skipped","",""');
  // Reimport explicitly as a new independent copy, preserving the origin.
  await field(page,'import-file').setInputFiles({name:'fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(actual))});
  await expect(field(page,'import-preview')).toContainText(/3 observations/);
  await expect(field(page,'project-select').locator('option')).toHaveCount(1);
  await button(page,'Import as new experiment').click();
  await expect(field(page,'project-select').locator('option')).toHaveCount(2);
  const copy=await projectArchive(page);
  expect(copy.project.id).not.toBe(actual.project.id);
  expect(copy.project.origin).toBe('actual');expect(copy.project.records).toEqual(actual.project.records);
  await openDelete(page);await expect(field(page,'delete-button')).toBeDisabled();
  await field(page,'delete-check').check();await button(page,'Delete experiment').click();
  await expect(field(page,'project-select').locator('option')).toHaveCount(1);
  expect((await projectArchive(page)).project.id).toBe(actual.project.id);
  await create(page,{title:'Fictional QA practice',origin:'practice'});
  await activity(page,'Practice action');await counts(page,0,0,0);
  expect((await projectArchive(page)).project.origin).toBe('practice');
  await field(page,'project-select').selectOption(actual.project.id);await counts(page,3,1,0);

  const layout=await page.evaluate(()=>({view:document.documentElement.clientWidth,width:document.documentElement.scrollWidth}));
  expect(layout.width).toBeLessThanOrEqual(layout.view);
  expect(requests.every(r=>new URL(r.url).origin===new URL(page.url()).origin&&r.method==='GET'&&!r.body&&!r.url.includes(sentinel))).toBe(true);
  expect(page.url()).not.toContain(sentinel);
  await testInfo.attach('personal-tool-qa.png',{body:await page.screenshot({fullPage:true,caret:'initial'}),contentType:'image/png'});
  await openDelete(page);await expect(field(page,'clear-button')).toBeDisabled();
  await field(page,'clear-check').check();await button(page,'Clear all personal records').click();
  await expect(field(page,'active')).toBeHidden();
  await noOldPersonalDOM(page,[sentinel,'QA private subject 83917','Cue QA','Explain QA','Fictional QA practice']);
  expect(await page.evaluate(key=>localStorage.getItem(key),STORE)).toBeNull();
  expect(await page.evaluate(()=>localStorage.getItem('rl-lab:v1:draft:qa-private-preserve'))).toBe('unrelated lesson draft');
  // A later deliberate new experiment must show ordinary saved status, not
  // the stale claim that all records have been removed.
  await create(page,{title:'New after clear',origin:'practice'});
  await expect(field(page,'storage')).toContainText(/Saved on this browser profile/);
  expect(JSON.parse(await page.evaluate(key=>localStorage.getItem(key),STORE)).projects).toHaveLength(1);
});

test('personal imports reject malformed/oversized files and CSV neutralizes formula-like entered text',async({page})=>{
  await openTool(page);
  await create(page,{title:'=QA formula marker',origin:'practice'});
  await activity(page,'@cue, "quoted"');await activity(page,'Explain practice');
  const chosen=await selectOptionByName(page,'Explain practice');const [day]=await dates(page);
  await completed(page,{chosen,date:day,usefulness:'4',topic:'+QA topic'});
  const original=await projectArchive(page);
  const csv=await download(page,'Export CSV');
  expect(csv).toContain('"\'=QA formula marker"');expect(csv).toContain('"\'+QA topic"');
  const bad={...original,unexpectedField:'not accepted'};
  await field(page,'import-file').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(bad))});
  await expect(field(page,'import-confirm')).toBeDisabled();
  await expect(field(page,'import-preview')).toContainText(/Invalid/i);
  await field(page,'import-file').setInputFiles({name:'large.json',mimeType:'application/json',buffer:Buffer.alloc(1_000_001,32)});
  await expect(field(page,'import-confirm')).toBeDisabled();
  await expect(field(page,'import-preview')).toContainText(/size/i);
  expect(await projectArchive(page)).toEqual(original);
  await settings(page,{mode:'fixed',outcome:'usefulness',fixed:chosen});
  await button(page,'Suggest activity').click();
  await expect(field(page,'suggestion')).toContainText(/Explain practice/);
  await field(page,'mode').selectOption('random'); // unsaved setting invalidates old decision metadata
  await expect(field(page,'suggest')).toBeDisabled();
  await expect(field(page,'chosen')).toHaveValue('');
  await expect(field(page,'suggestion')).toContainText(/Settings changed/);
  // Preview an actual local export without applying it, then delete that
  // selected experiment while a distinct experiment remains. Its preview and
  // previous derived text/input values must not linger hidden.
  await create(page,{title:'QA remaining independent project',origin:'practice'});
  await field(page,'project-select').selectOption(original.project.id);
  await field(page,'import-file').setInputFiles({name:'old-private-fixture.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(original))});
  await expect(field(page,'import-preview')).toContainText(/QA formula marker/);
  await expect(field(page,'import-confirm')).toBeEnabled();
  await openDelete(page);
  await field(page,'delete-check').check();await button(page,'Delete experiment').click();
  await expect(field(page,'project-name')).toHaveText('QA remaining independent project');
  await expect(field(page,'import-confirm')).toBeDisabled();
  await expect(field(page,'import-file')).toHaveValue('');
  await noOldPersonalDOM(page,['=QA formula marker','+QA topic','@cue, "quoted"','Explain practice']);
  await field(page,'delete-check').check();await button(page,'Delete experiment').click();
  await expect(field(page,'active')).toBeHidden();
  await noOldPersonalDOM(page,['QA remaining independent project']);
});

test('personal store denied save stays tab-only with clear warning and export; unrelated drafts remain',async({page})=>{
  await page.addInitScript(key=>{
    const originalSet=Storage.prototype.setItem;
    Storage.prototype.setItem=function(k,v){if(k===key)throw new DOMException('Test storage denial','QuotaExceededError');return originalSet.call(this,k,v);};
  },STORE);
  await openTool(page);await create(page,{title:'QA storage fallback',origin:'practice'});
  await expect(field(page,'storage')).toContainText(/tab-only/i);
  await activity(page,'Cue practice');
  expect((await projectArchive(page)).project.title).toBe('QA storage fallback');
  expect(await page.evaluate(key=>localStorage.getItem(key),STORE)).toBeNull();
  await page.reload();await expect(field(page,'controls')).toBeVisible();
  await expect(field(page,'active')).toBeHidden(); // warning accurately promised only this tab
});


test('two tabs do not silently overwrite personal device data; conflict warning and local export survive',async({page,context})=>{
  await openTool(page);
  await create(page,{title:'QA two-tab fixture',origin:'practice'});
  await activity(page,'First approved option');
  const second=await context.newPage();
  await openTool(second);
  await expect(field(second,'project-name')).toHaveText('QA two-tab fixture');
  await activity(page,'Saved by first tab');
  await activity(second,'Local conflicting tab option');
  await expect(field(second,'storage')).toContainText(/another tab/i);
  await expect(field(second,'storage')).toContainText(/export before closing/i);
  const conflict=await projectArchive(second);
  const device=JSON.parse(await page.evaluate(key=>localStorage.getItem(key),STORE)).projects[0];
  expect(conflict.project.activities.map(a=>a.name)).toContain('Local conflicting tab option');
  expect(device.activities.map(a=>a.name)).toContain('Saved by first tab');
  expect(device.activities.map(a=>a.name)).not.toContain('Local conflicting tab option');
  await second.reload();await expect(field(second,'controls')).toBeVisible();
  await expect(field(second,'activities')).toContainText('Saved by first tab');
  await expect(field(second,'activities')).not.toContainText('Local conflicting tab option');
  await second.close();
});
