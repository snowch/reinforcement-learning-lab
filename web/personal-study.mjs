import { createPersonalStore, PERSONAL_LIMITS } from './personal-data.mjs';

const $=id=>document.getElementById(id);
const tool=$('personal-study');
if(!tool)throw new Error('Missing study tool');
const store=createPersonalStore();
const modeNames={manual:'Manual',fixed:'Fixed schedule',random:'Random assignment',contextual:'Contextual suggestion'};
const outcomeNames={usefulness:'Usefulness',recall:'Delayed recall'};
const reasonNames={
  fixed:'The selected fixed schedule always suggests this approved activity.',
  random:'A uniform random suggestion among approved activities.',
  'cold-start':'There is no scored evidence for any approved activity in this familiarity group, so the tool suggests uniformly at random.',
  exploration:'The bounded exploration branch made a uniform random suggestion among approved activities. It can still choose the highest-mean activity.',
  greedy:'This approved activity has the highest observed mean in this familiarity group. Ties follow the approved activity list order.'
};
const recallNames={'not-requested':'Not requested',pending:'Pending',recorded:'Recorded',skipped:'Skipped'};
const localToday=()=>{const d=new Date();return [String(d.getFullYear()).padStart(4,'0'),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');};
const newEl=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
const option=(value,text)=>new Option(text,value);
const selectedValue=id=>$(id).value;
const numberOrNull=id=>selectedValue(id)===''?null:Number(selectedValue(id));
const prettyNumber=n=>Number.isFinite(n)?Number(n.toFixed(3)).toString():'Unknown';
const percentProbability=p=>p>0&&p*100<0.001?'<0.001':prettyNumber(p*100);
const originLabel=origin=>origin==='practice'?'Fictional practice':'Actual voluntary records';
const familiarityLabel=familiarity=>familiarity==='practised'?'Practised':'New';
const PAGE_SIZE=20;
let projectId=null, suggestion=null, suggestionContext=null, settingsDirty=false;
let pendingLimit=PAGE_SIZE,timelineLimit=PAGE_SIZE, importText=null, importSequence=0;

function message(id,text='',error=false){
  const target=$(id);target.textContent=text;target.dataset.error=String(error);
}
function storageStatus(){
  const state=store.status();
  $('personal-storage').textContent=state.message+(state.deviceCopyMayRemain&&!state.message.includes('may remain')?' An older device copy may remain.':'');
}
function reportError(id,error){
  message(id,error instanceof Error?error.message:String(error),true);storageStatus();
}
function currentProject(){
  return projectId?store.getProject(projectId):null;
}
function runMutation(status,action,onSuccess,success){
  try{
    const result=action();
    if(onSuccess)onSuccess(result);
    render();
    message(status,typeof success==='function'?success(result):success??'Saved.');
    return true;
  }catch(error){reportError(status,error);return false;}
}
function context(){
  return {familiarity:selectedValue('personal-familiarity'),topic:selectedValue('personal-topic').trim(),availableMinutes:numberOrNull('personal-minutes')};
}
function clearFeedbackDraft(){$('personal-usefulness').value='';$('personal-request-recall').checked=false;}
function clearSuggestion(text='No suggestion requested. You can always choose manually or stop.',clearChosen=false){
  suggestion=null;suggestionContext=null;$('personal-suggestion').textContent=text;
  if(clearChosen){$('personal-chosen').value='';clearFeedbackDraft();}
}
function resetDecisionForm(){
  $('personal-record').reset();
  $('personal-performed').value=localToday();
  $('personal-performed').max=localToday();
  $('personal-familiarity').value='new';
  clearSuggestion(undefined,true);
}
function clearImportDraft(){
  importText=null;importSequence++;
  $('personal-import-file').value='';$('personal-import-confirm').disabled=true;
  message('personal-import-preview','Choose a JSON export to preview it.');
}
function switchProject(id){
  projectId=id;settingsDirty=false;pendingLimit=timelineLimit=PAGE_SIZE;
  $('personal-create').reset();showOriginConsent();$('personal-add-activity').reset();clearImportDraft();
  resetDecisionForm();
  for(const messageId of ['personal-activity-status','personal-settings-status','personal-record-status','personal-pending-status','personal-timeline-status'])message(messageId);
  $('personal-delete-check').checked=false;
}
function activityName(project,activityId){
  return project.activities.find(a=>a.id===activityId)?.name??'Unknown activity';
}
function labelField(label,id,control){
  const field=newEl('div'),tag=newEl('label',label);tag.htmlFor=id;control.id=id;field.append(tag,control);return field;
}
function selectControl(items,value=''){
  const select=newEl('select');select.replaceChildren(...items.map(([v,t])=>option(String(v),t)));
  select.value=String(value??'');return select;
}
function dateControl(value,min,max){
  const input=newEl('input');input.type='date';input.required=true;input.value=value;input.min=min;input.max=max;return input;
}
function button(text,type='button'){
  const el=newEl('button',text);el.type=type;return el;
}
function fieldPair(list,key,value){
  list.append(newEl('dt',key),newEl('dd',String(value)));
}
function activityOptions(project,placeholder){
  return [['',placeholder],...project.activities.filter(a=>a.active).map(a=>[a.id,a.name])];
}
function settingHelp(mode){
  return {
    manual:'You choose an approved activity; no recommendation is made.',
    fixed:'On request, the chosen fixed activity is suggested. You remain free to override or skip.',
    random:'On request, one approved activity is chosen uniformly. Repeatedly redrawing, overriding or skipping can bias the performed choices; following the last suggestion alone is not proof of a randomized trial.',
    contextual:'On request, use only scored records for the current familiarity group and chosen outcome scale. Unseen groups have a uniform cold start; after evidence appears, compare observed means with optional bounded exploration.'
  }[mode];
}
function showSettingFields(){
  const mode=selectedValue('personal-mode');
  $('personal-fixed-field').hidden=mode!=='fixed';
  $('personal-fixed').required=mode==='fixed';
  $('personal-fixed').disabled=mode!=='fixed';
  $('personal-epsilon-field').hidden=mode!=='contextual';
  $('personal-epsilon').disabled=mode!=='contextual';
  $('personal-mode-help').textContent=settingHelp(mode);
}
function decisionAvailability(project){
  if(!project)return;
  const active=project.activities.some(a=>a.active);
  $('personal-suggest').disabled=!active||project.settings.mode==='manual'||settingsDirty;
  $('personal-record-button').disabled=!active;
  $('personal-saved-settings').textContent=`Saved mode: ${modeNames[project.settings.mode]}. Outcome: ${outcomeNames[project.settings.outcome]}.${settingsDirty?' Save the changed settings before requesting another suggestion.':''}`;
}
function renderActivities(project){
  const list=$('personal-activities');list.replaceChildren();
  for(const activity of project.activities){
    const li=newEl('li'),name=newEl('span',activity.name+(activity.active?'':' (retired)'));
    const action=button(activity.active?'Retire activity':'Reactivate activity');
    action.setAttribute('aria-label',`${activity.active?'Retire':'Reactivate'} activity: ${activity.name}`);
    action.addEventListener('click',()=>runMutation('personal-activity-status',
      ()=>store.setActivityActive(project.id,activity.id,!activity.active),
      ()=>{settingsDirty=false;clearSuggestion('Activity availability changed. Choose or request a new activity.',true);},
      activity.active?'Activity retired; its earlier observations were retained.':'Activity approved again.'));
    li.append(name,action);list.append(li);
  }
  if(!project.activities.length)list.append(newEl('li','No approved activities yet.'));
  const form=$('personal-add-activity'),count=project.activities.filter(a=>a.active).length;
  form.querySelector('button').disabled=count>=PERSONAL_LIMITS.activeActivities||project.activities.length>=PERSONAL_LIMITS.activities;
}
function renderSettings(project){
  const chosen=$('personal-chosen').value;
  const chosenChoices=activityOptions(project,'Choose an approved activity');
  $('personal-chosen').replaceChildren(...chosenChoices.map(([value,text])=>option(value,text)));
  $('personal-chosen').value=chosenChoices.some(([id])=>id===chosen)?chosen:'';
  if(!settingsDirty){
    const s=project.settings;
    $('personal-mode').value=s.mode;
    $('personal-outcome').value=s.outcome;
    $('personal-fixed').replaceChildren(...activityOptions(project,'Choose a fixed activity').map(([value,text])=>option(value,text)));
    $('personal-fixed').value=s.fixedActivityId??'';
    $('personal-epsilon').value=s.epsilon;
  }
  showSettingFields();decisionAvailability(project);
}
function renderEvidence(project){
  const summary=store.summarize(project.id);
  $('personal-mean-description').textContent=`Outcome: ${outcomeNames[summary.outcome]} (${summary.scale.min}–${summary.scale.max}). Means use scored observations on this scale only.`;
  $('personal-completed-count').textContent=project.records.length;
  $('personal-scored-count').textContent=summary.rows.reduce((sum,row)=>sum+row.n,0);
  $('personal-pending-count').textContent=project.records.filter(r=>r.recall.status==='pending').length;
  const body=$('personal-estimates').tBodies[0];body.replaceChildren();
  for(const row of summary.rows){
    const tr=body.insertRow(),th=newEl('th',familiarityLabel(row.familiarity));th.scope='row';tr.append(th);
    const range=row.n===0?'Unknown':row.n===1?`${row.min} (one score)`:`${row.min}–${row.max}`;
    for(const cell of [row.activityName+(row.active?'':' (retired)'),row.performed,row.n,prettyNumber(row.mean),range,row.unscored,row.pendingRecall,row.skippedRecall])tr.append(newEl('td',cell));
  }
}
function scoreSelect(value,kind){
  const values=kind==='recall'?[0,1,2,3,4]:[1,2,3,4,5];
  return selectControl([['',kind==='recall'?'Choose a score':'Not recorded'],...values.map(n=>[String(n),String(n)])],value??'');
}
function recallForm(project,record,kind,statusId){
  const form=newEl('form'),fields=newEl('div');fields.className='field-grid';
  const score=scoreSelect(record.recall.score,'recall');score.required=true;
  const observed=dateControl(record.recall.observedOn??localToday(),record.performedOn,localToday());
  fields.append(labelField('Delayed recall score',`${kind}-score-${record.id}`,score),labelField('Feedback date',`${kind}-date-${record.id}`,observed));
  const actions=newEl('div');actions.className='actions';
  const save=button(record.recall.status==='recorded'?'Correct delayed score':'Record delayed score','submit');
  const skip=button(record.recall.status==='recorded'?'Remove score and skip feedback':'Skip feedback');
  actions.append(save,skip);form.append(fields,actions);
  form.addEventListener('submit',event=>{
    event.preventDefault();
    if(score.value===''){message(statusId,'Choose a delayed score from 0 to 4.',true);return;}
    runMutation(statusId,()=>store.recordRecall(project.id,record.id,{score:Number(score.value),observedOn:observed.value}),null,'Delayed recall score saved. Zero is a recorded score, not missing feedback.');
  });
  skip.addEventListener('click',()=>runMutation(statusId,()=>store.skipRecall(project.id,record.id),null,'Feedback skipped. No recall score is included in the summary.'));
  return form;
}
function makeCard(project,record){
  const card=newEl('article');card.className='personal-card';
  const heading=newEl('h3',`${record.performedOn} · ${activityName(project,record.activityId)}`);
  const badge=newEl('span',originLabel(project.origin));badge.className='personal-badge';
  const contextLine=newEl('p',`${familiarityLabel(record.context.familiarity)} familiarity${record.context.topic?' · '+record.context.topic:''}${record.context.availableMinutes===null?'':' · '+record.context.availableMinutes+' min available'}`);
  card.append(heading,badge,contextLine);return card;
}
function renderPending(project){
  const records=store.pendingRecall(project.id),list=$('personal-pending-list');
  list.replaceChildren();
  for(const record of records.slice(0,pendingLimit)){
    const card=makeCard(project,record);card.append(recallForm(project,record,'pending','personal-pending-status'));list.append(card);
  }
  if(!records.length)list.append(newEl('p','No pending recall feedback.'));
  $('personal-pending-more').hidden=records.length<=pendingLimit;
}
function recallSummary(recall){
  return recall.status==='recorded'?`${recall.score} of 4 · observed ${recall.observedOn}`:recallNames[recall.status];
}
function addCorrectionControls(project,record,card){
  const details=newEl('details'),summary=newEl('summary','Correct or remove observation');details.append(summary);
  const usefulness=newEl('form'),rating=scoreSelect(record.usefulness,'usefulness'),save=button('Save usefulness correction','submit');
  usefulness.append(labelField('Usefulness (optional)',`correct-usefulness-${record.id}`,rating),save);
  usefulness.addEventListener('submit',event=>{
    event.preventDefault();runMutation('personal-timeline-status',()=>store.setUsefulness(project.id,record.id,rating.value===''?null:Number(rating.value)),null,'Usefulness updated. Missing feedback is not included in the summary.');
  });
  details.append(usefulness);
  if(record.recall.status==='recorded'||record.recall.status==='pending')details.append(recallForm(project,record,'correct','personal-timeline-status'));
  else{
    const request=button('Request delayed recall feedback');
    request.addEventListener('click',()=>runMutation('personal-timeline-status',()=>store.requestRecall(project.id,record.id),null,'Recall feedback is pending. No score has been added.'));
    details.append(request);
  }
  const explain=newEl('p','If the date, context or performed activity was wrong, remove this observation after confirming, then record it again correctly.');
  const confirm=newEl('input');confirm.type='checkbox';confirm.id=`delete-record-${record.id}`;
  const label=newEl('label');label.className='checkbox-line';label.htmlFor=confirm.id;label.append(confirm,document.createTextNode('I understand this removes this observation and its feedback.'));
  const remove=button('Delete observation');remove.disabled=true;
  confirm.addEventListener('change',()=>remove.disabled=!confirm.checked);
  remove.addEventListener('click',()=>{if(confirm.checked)runMutation('personal-timeline-status',()=>store.deleteRecord(project.id,record.id,{confirmed:true}),null,'Observation removed from the current copy.');});
  details.append(explain,label,remove);card.append(details);
}
function renderTimeline(project){
  const records=[...project.records].reverse().sort((a,b)=>b.performedOn.localeCompare(a.performedOn)),list=$('personal-timeline');
  list.replaceChildren();
  for(const record of records.slice(0,timelineLimit)){
    const card=makeCard(project,record),fields=newEl('dl');
    fieldPair(fields,'Performed activity',activityName(project,record.activityId));
    fieldPair(fields,'Decision mode',modeNames[record.mode]);
    fieldPair(fields,'Suggestion',record.suggestion?activityName(project,record.suggestion.activityId):'None — manual choice');
    fieldPair(fields,'Choice status',record.suggestion?(record.suggestion.activityId===record.activityId?'Followed suggestion':'Override — credit goes to performed activity'):'Manual choice');
    fieldPair(fields,'Usefulness',record.usefulness===null?'Not recorded':`${record.usefulness} of 5`);
    fieldPair(fields,'Delayed recall',recallSummary(record.recall));
    if(record.corrected)fieldPair(fields,'Correction','Feedback edited');
    card.append(fields);addCorrectionControls(project,record,card);list.append(card);
  }
  $('personal-timeline-count').textContent=records.length?`Showing ${Math.min(records.length,timelineLimit)} of ${records.length} observations (latest dates first). Exports include every observation.`:'No completed activities recorded.';
  $('personal-timeline-more').hidden=records.length<=timelineLimit;
}
// Hiding an inactive section is not enough: remove the previous project's
// derived text, controls and transient import/suggestion data from this DOM.
function wipeInactiveProject(){
  settingsDirty=false;pendingLimit=timelineLimit=PAGE_SIZE;
  $('personal-create').reset();showOriginConsent();
  $('personal-add-activity').reset();$('personal-settings').reset();resetDecisionForm();
  $('personal-project-name').textContent='Current experiment';
  for(const id of ['personal-project-origin','personal-project-subject','personal-mean-description','personal-saved-settings','personal-mode-help','personal-timeline-count'])$(id).textContent='';
  for(const id of ['personal-completed-count','personal-scored-count','personal-pending-count'])$(id).textContent='0';
  for(const id of ['personal-activities','personal-pending-list','personal-timeline','personal-chosen','personal-fixed'])$(id).replaceChildren();
  $('personal-estimates').tBodies[0].replaceChildren();
  $('personal-pending-more').hidden=true;$('personal-timeline-more').hidden=true;
  for(const id of ['personal-global-status','personal-activity-status','personal-settings-status','personal-record-status','personal-pending-status','personal-timeline-status'])message(id);
  clearImportDraft();
}
function render(){
  storageStatus();
  const projects=store.snapshot().projects;
  if(projectId&&!projects.some(p=>p.id===projectId))projectId=null;
  if(!projectId&&projects.length)switchProject(projects.at(-1).id);
  const project=projects.find(p=>p.id===projectId);
  $('personal-existing').hidden=!projects.length;
  $('personal-project-select').replaceChildren(...projects.map(p=>option(p.id,`${p.title} — ${originLabel(p.origin)}`)));
  $('personal-project-select').value=projectId??'';
  $('personal-active').hidden=!project;
  $('personal-create-panel').open=!project;
  $('personal-create').querySelector('button').disabled=projects.length>=PERSONAL_LIMITS.projects;
  $('personal-delete-current').hidden=!project;
  $('personal-export-json').disabled=!project;
  $('personal-export-csv').disabled=!project;
  $('personal-delete-check').checked=false;
  $('personal-delete-button').disabled=true;
  $('personal-clear-check').checked=false;
  $('personal-clear-button').disabled=true;
  if(!project){wipeInactiveProject();return;}
  $('personal-project-name').textContent=project.title;
  $('personal-project-origin').textContent=project.origin==='practice'?'Fictional practice — these are not measured personal outcomes.':'Actual voluntary records — only enter observations you choose to share with this browser.';
  $('personal-project-subject').textContent=project.subject?`Subject: ${project.subject}`:'No subject specified.';
  renderActivities(project);renderSettings(project);renderEvidence(project);renderPending(project);renderTimeline(project);
}
function showOriginConsent(){
  const actual=selectedValue('personal-origin')==='actual';
  $('personal-actual-consent-field').hidden=!actual;
  $('personal-actual-consent').disabled=!actual;
  $('personal-actual-consent').required=actual;
  if(!actual)$('personal-actual-consent').checked=false;
}
$('personal-origin').addEventListener('change',showOriginConsent);
$('personal-create').addEventListener('submit',event=>{
  event.preventDefault();
  const values={title:selectedValue('personal-title').trim()||'Study experiment',subject:selectedValue('personal-subject'),origin:selectedValue('personal-origin')};
  if(values.origin==='actual'&&!$('personal-actual-consent').checked){message('personal-global-status','Confirm voluntary local actual records before creating this experiment.',true);return;}
  runMutation('personal-global-status',()=>store.createProject(values),project=>{
    $('personal-create').reset();showOriginConsent();switchProject(project.id);
  },project=>`${originLabel(project.origin)} experiment created. Add activities you approve.`);
});
$('personal-project-select').addEventListener('change',()=>{
  switchProject(selectedValue('personal-project-select'));render();message('personal-global-status','Selected experiment opened. No suggestion or activity was run.');
});
$('personal-add-activity').addEventListener('submit',event=>{
  event.preventDefault();
  runMutation('personal-activity-status',()=>store.addActivity(projectId,selectedValue('personal-activity-name')),()=>{
    $('personal-activity-name').value='';settingsDirty=false;clearSuggestion('Activities changed. Choose or request a new activity.',true);
  },'Activity approved.');
});
$('personal-settings').addEventListener('change',()=>{
  settingsDirty=true;clearSuggestion('Settings changed. Save them before requesting a new suggestion.',true);
  showSettingFields();decisionAvailability(currentProject());
  message('personal-settings-status','Unsaved settings. Select Save decision settings.');
});
$('personal-settings').addEventListener('submit',event=>{
  event.preventDefault();
  const mode=selectedValue('personal-mode'),epsilon=numberOrNull('personal-epsilon');
  const patch={mode,outcome:selectedValue('personal-outcome'),fixedActivityId:mode==='fixed'?(selectedValue('personal-fixed')||null):null,epsilon:mode==='contextual'?epsilon:(Number.isFinite(epsilon)&&epsilon>=0&&epsilon<=PERSONAL_LIMITS.epsilon?epsilon:0.1)};
  runMutation('personal-settings-status',()=>store.updateSettings(projectId,patch),()=>{
    settingsDirty=false;clearSuggestion('Settings saved. No suggestion requested.',true);
  },'Decision settings saved.');
});
for(const id of ['personal-topic','personal-familiarity','personal-minutes'])$(id).addEventListener(id==='personal-familiarity'?'change':'input',()=>{
  if(suggestion)clearSuggestion('Context changed. Request another suggestion or choose manually.',true);
});
$('personal-suggest').addEventListener('click',()=>{
  try{
    if(settingsDirty){message('personal-record-status','Save the decision settings before requesting a suggestion.',true);return;}
    const project=currentProject(),ctx=context(),next=store.suggest(project.id,ctx);
    if(!next){clearSuggestion();return;}
    clearFeedbackDraft();suggestion=next;suggestionContext=ctx;
    $('personal-chosen').value=next.activityId;
    const scoredActivities=store.summarize(project.id,next.outcome).rows.filter(row=>row.familiarity===ctx.familiarity&&row.active&&row.n>0).length;
    const evidence=next.evidenceCount===0?'No scored observations for this activity in this familiarity group.':`${next.evidenceCount} scored observation(s); observed mean ${prettyNumber(next.observedMean)} on the chosen scale.`;
    $('personal-suggestion').textContent=`Suggestion: ${activityName(project,next.activityId)}. ${reasonNames[next.reason]} ${familiarityLabel(ctx.familiarity)} familiarity · ${outcomeNames[next.outcome]}. ${evidence} Chance of this suggestion being offered: ${percentProbability(next.selectionProbability)}% (not a success or learning probability). ${scoredActivities===1?'Only one approved activity has a scored mean here; there is no scored comparison with the unknown alternatives. ':''}You can change the selected activity below, skip or stop. Nothing has been recorded yet.`;
    message('personal-record-status');
  }catch(error){reportError('personal-record-status',error);}
});
$('personal-skip').addEventListener('click',()=>{
  clearSuggestion('Decision skipped. No choice or feedback recorded.',true);message('personal-record-status','Nothing was added to your records.');
});
$('personal-record').addEventListener('submit',event=>{
  event.preventDefault();
  const ctx=context(),chosen=selectedValue('personal-chosen');
  // Suggestions only remain associated with the exact displayed context.
  const attached=suggestion&&JSON.stringify(suggestionContext)===JSON.stringify(ctx)?suggestion:null;
  runMutation('personal-record-status',()=>store.recordCompleted(projectId,{
    context:ctx,activityId:chosen,performedOn:selectedValue('personal-performed'),usefulness:numberOrNull('personal-usefulness'),
    requestRecall:$('personal-request-recall').checked,suggestion:attached
  }),()=>{
    clearSuggestion('Completed activity saved. Choose again when you wish.',true);
    clearFeedbackDraft();
  },record=>record.recall.status==='pending'?'Completed activity saved. Delayed recall is pending; no score was invented.':'Completed activity saved.');
});
$('personal-pending-more').addEventListener('click',()=>{pendingLimit+=PAGE_SIZE;renderPending(currentProject());});
$('personal-timeline-more').addEventListener('click',()=>{timelineLimit+=PAGE_SIZE;renderTimeline(currentProject());});
function download(name,type,text){
  const url=URL.createObjectURL(new Blob([text],{type})),link=newEl('a');
  link.href=url;link.download=name;document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
$('personal-export-json').addEventListener('click',()=>{
  try{download('study-experiment.json','application/json',store.exportProjectJSON(projectId));message('personal-data-status','JSON export prepared. It contains the selected experiment’s entered information.');}
  catch(error){reportError('personal-data-status',error);}
});
$('personal-export-csv').addEventListener('click',()=>{
  try{download('study-observations.csv','text/csv;charset=utf-8',store.exportProjectCSV(projectId));message('personal-data-status','CSV export prepared. It contains your entered observations.');}
  catch(error){reportError('personal-data-status',error);}
});
$('personal-import-file').addEventListener('change',async()=>{
  const token=++importSequence,file=$('personal-import-file').files[0];
  importText=null;$('personal-import-confirm').disabled=true;
  if(!file){message('personal-import-preview','Choose a JSON export to preview it.');return;}
  if(file.size>PERSONAL_LIMITS.importBytes){message('personal-import-preview','Import exceeds the allowed file size.',true);return;}
  try{
    const data=await file.text();if(token!==importSequence)return;
    const preview=store.previewImport(data);
    importText=data;
    const dates=preview.firstDate?` · dates ${preview.firstDate} to ${preview.lastDate}`:' · no observation dates';
    message('personal-import-preview',`${preview.title}${preview.subject?' · '+preview.subject:''} · ${originLabel(preview.origin)} · ${preview.activityCount} activities · ${preview.recordCount} observations${dates}. ${preview.matchingId?'An experiment with this identifier already exists. ':''}Import creates a new, independent copy and does not overwrite records.`);
    $('personal-import-confirm').disabled=false;
  }catch(error){if(token===importSequence)reportError('personal-import-preview',error);}
});
$('personal-import-confirm').addEventListener('click',()=>{
  if(importText===null)return;
  runMutation('personal-data-status',()=>store.importProject(importText,{confirmed:true}),project=>{
    switchProject(project.id);importText=null;importSequence++;$('personal-import-file').value='';$('personal-import-confirm').disabled=true;
    message('personal-import-preview','Imported as a new experiment. The original records were preserved.');
  },'New independent copy imported. No suggestion was run.');
});
$('personal-delete-check').addEventListener('change',()=>$('personal-delete-button').disabled=!$('personal-delete-check').checked||!projectId);
$('personal-delete-button').addEventListener('click',()=>{
  if(!$('personal-delete-check').checked||!projectId)return;
  runMutation('personal-data-status',()=>store.deleteProject(projectId,{confirmed:true}),()=>switchProject(null),state=>{
    return state.mode==='persistent'?'Selected experiment deleted from this browser profile and current tab.':'Removed from the current tab. '+state.message;
  });
});
$('personal-clear-check').addEventListener('change',()=>$('personal-clear-button').disabled=!$('personal-clear-check').checked);
$('personal-clear-button').addEventListener('click',()=>{
  if(!$('personal-clear-check').checked)return;
  runMutation('personal-data-status',()=>store.clearAll({confirmed:true}),()=>{
    switchProject(null);importText=null;importSequence++;$('personal-import-file').value='';$('personal-import-confirm').disabled=true;
    message('personal-import-preview','Choose a JSON export to preview it.');
  },state=>state.message);
});
$('personal-performed').value=localToday();$('personal-performed').max=localToday();
showOriginConsent();render();$('personal-controls').hidden=false;
