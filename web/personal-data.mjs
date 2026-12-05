// Local, opt-in study records. No DOM, network, URL parameters, or automatic execution.
// Record processing and recommendations are bounded JavaScript calculations over
// voluntarily supplied observations, not simulated or counterfactual rewards.
export const PERSONAL_STORAGE_KEY = 'rl-lab.personal-study.v1';
export const PERSONAL_LIMITS = Object.freeze({
  projects: 10, activities: 16, activeActivities: 8, records: 1000,
  title: 100, subject: 120, activity: 80, topic: 120, minutes: 480,
  importBytes: 1_000_000, storeBytes: 2_000_000, epsilon: 0.2
});
const STORE_SCHEMA = 'rl-lab-personal-study-store';
const ARCHIVE_SCHEMA = 'rl-lab-personal-study-project';
const VERSION = 1;
const UINT32 = 4294967296;
// Probability of the actual uint32 threshold test, including tiny positive epsilon.
const branchProbability = epsilon => Math.ceil(epsilon*UINT32)/UINT32;
const contexts = ['new', 'practised'];
const modes = ['manual', 'fixed', 'random', 'contextual'];
const metrics = ['usefulness', 'recall'];
const origins = ['actual', 'practice'];
const reasons = { fixed:['fixed'], random:['random'], contextual:['cold-start','exploration','greedy'] };
const clone = value => structuredClone(value);
const byteLength = value => new TextEncoder().encode(value).length;
const empty = () => ({schema:STORE_SCHEMA, version:VERSION, projects:[]});

export class PersonalDataError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PersonalDataError';
    this.code = code;
  }
}
function assert(condition, message, code = 'validation') {
  if (!condition) throw new PersonalDataError(code, message);
}
function fields(value, keys, label) {
  assert(value !== null && typeof value === 'object' && !Array.isArray(value)
    && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)
    && Object.keys(value).length === keys.length && keys.every(k=>Object.hasOwn(value,k)),
  'Invalid ' + label + ' fields.');
}
function enumValue(value, choices, label) {
  assert(choices.includes(value), 'Invalid ' + label + '.');
}
function text(value, max, label, required = false) {
  assert(typeof value === 'string' && value.length <= max && value === value.trim()
    && !/[\u0000-\u001f\u007f-\u009f]/u.test(value) && (!required || value.length > 0),
  'Invalid ' + label + ' (maximum ' + max + ' characters, without control characters).');
  return value;
}
function cleanText(value, max, label, required = false) {
  assert(typeof value === 'string', 'Invalid ' + label + '.');
  return text(value.trim(), max, label, required);
}
function integer(value, lo, hi, label) {
  assert(Number.isInteger(value) && value >= lo && value <= hi, 'Invalid ' + label + '.');
}
function finite(value, lo, hi, label) {
  assert(typeof value === 'number' && Number.isFinite(value) && value >= lo && value <= hi, 'Invalid ' + label + '.');
}
function id(value) {
  assert(typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value), 'Invalid record identifier.');
}
function date(value, today, label) {
  assert(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value), 'Invalid ' + label + '; use YYYY-MM-DD.');
  const [year, month, day] = value.split('-').map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const maxDays = [31,leap?29:28,31,30,31,30,31,31,30,31,30,31];
  assert(year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= maxDays[month-1], 'Invalid calendar ' + label + '.');
  if (today !== undefined) assert(value <= today, label + ' cannot be in the future.');
}
function localToday() {
  const now = new Date();
  return [String(now.getFullYear()).padStart(4,'0'),String(now.getMonth()+1).padStart(2,'0'),String(now.getDate()).padStart(2,'0')].join('-');
}
function validateContext(value) {
  fields(value, ['familiarity','topic','availableMinutes'], 'context');
  enumValue(value.familiarity, contexts, 'familiarity');
  text(value.topic, PERSONAL_LIMITS.topic, 'topic');
  if (value.availableMinutes !== null) integer(value.availableMinutes, 1, PERSONAL_LIMITS.minutes, 'available minutes');
}
function normalizeContext(input = {}) {
  assert(input && typeof input==='object' && !Array.isArray(input) && Object.keys(input).every(k=>['familiarity','topic','availableMinutes'].includes(k)),'Invalid context.');
  const {familiarity,topic='',availableMinutes=null}=input;
  const value = {familiarity,topic:cleanText(topic,PERSONAL_LIMITS.topic,'topic'),availableMinutes};
  validateContext(value);
  return value;
}
function metricBounds(outcome) {
  enumValue(outcome, metrics, 'outcome');
  return outcome === 'usefulness' ? [1,5] : [0,4];
}
function validateRecall(recall, performedOn, today) {
  fields(recall, ['status','score','observedOn'], 'recall feedback');
  enumValue(recall.status, ['not-requested','pending','recorded','skipped'], 'recall status');
  if (recall.status === 'recorded') {
    integer(recall.score, 0, 4, 'delayed recall score');
    date(recall.observedOn,today,'recall observation date');
    assert(recall.observedOn >= performedOn,'Recall observation cannot precede the completed activity.');
  } else {
    assert(recall.score === null && recall.observedOn === null,'Unscored recall must not contain a score or observation date.');
  }
}
// Stored suggestion is decision-time metadata; there is no claim that a suggestion
// was carried out, random assignment was adhered to, or imported history is causal.
const suggestionKeys = ['activityId','familiarity','mode','outcome','epsilon','reason','evidenceCount','observedMean','selectionProbability','approvedCount'];
function validateSuggestion(value, activityIds, familiarity) {
  fields(value, suggestionKeys, 'suggestion');
  id(value.activityId);
  assert(activityIds.has(value.activityId), 'Suggestion refers to an unknown activity.');
  enumValue(value.familiarity,contexts,'suggestion familiarity');
  assert(value.familiarity === familiarity, 'Suggestion context must match the recorded context.');
  enumValue(value.mode,['fixed','random','contextual'],'suggestion mode');
  enumValue(value.reason,reasons[value.mode],'suggestion reason');
  const [low,high] = metricBounds(value.outcome);
  integer(value.evidenceCount,0,PERSONAL_LIMITS.records,'suggestion evidence count');
  if (value.evidenceCount === 0) assert(value.observedMean === null,'An unseen action must not have an observed mean.');
  else finite(value.observedMean,low,high,'suggestion observed mean');
  integer(value.approvedCount,1,PERSONAL_LIMITS.activeActivities,'suggestion approved count');
  finite(value.selectionProbability,Number.MIN_VALUE,1,'suggestion probability');
  if (value.mode === 'contextual') {
    finite(value.epsilon,0,PERSONAL_LIMITS.epsilon,'suggestion epsilon');
    const branch=branchProbability(value.epsilon);
    if (value.reason === 'cold-start') assert(value.evidenceCount === 0 && value.selectionProbability === 1/value.approvedCount,'Invalid cold-start metadata.');
    if (value.reason === 'greedy') assert(value.evidenceCount > 0 && Math.abs(value.selectionProbability-(1-branch+branch/value.approvedCount))<1e-12,'Invalid greedy metadata.');
    if (value.reason === 'exploration') {
      const randomPart=branch/value.approvedCount;
      assert(value.epsilon > 0 && (Math.abs(value.selectionProbability-randomPart)<1e-12 || Math.abs(value.selectionProbability-(1-branch+randomPart))<1e-12),'Invalid exploration metadata.');
    }
  } else {
    assert(value.epsilon === null,'Epsilon only applies to contextual suggestions.');
    assert(value.selectionProbability === (value.mode === 'fixed' ? 1 : 1/value.approvedCount),'Invalid assignment probability.');
  }
}
function validateProject(project, today) {
  fields(project,['id','title','subject','origin','createdOn','activities','settings','records'],'study experiment');
  id(project.id);
  text(project.title,PERSONAL_LIMITS.title,'title',true);
  text(project.subject,PERSONAL_LIMITS.subject,'subject');
  enumValue(project.origin,origins,'record origin');
  date(project.createdOn,today,'creation date');
  assert(Array.isArray(project.activities) && project.activities.length <= PERSONAL_LIMITS.activities,'Too many activities.');
  const activityIds = new Set();
  const activeIds = new Set();
  for (const activity of project.activities) {
    fields(activity,['id','name','active'],'activity');
    id(activity.id);
    assert(!activityIds.has(activity.id),'Duplicate activity identifier.');
    activityIds.add(activity.id);
    text(activity.name,PERSONAL_LIMITS.activity,'activity name',true);
    assert(typeof activity.active === 'boolean','Invalid activity availability.');
    if (activity.active) activeIds.add(activity.id);
  }
  assert(activeIds.size <= PERSONAL_LIMITS.activeActivities,'Too many approved active activities.');
  const settings=project.settings;
  fields(settings,['mode','fixedActivityId','outcome','epsilon'],'suggestion settings');
  enumValue(settings.mode,modes,'decision mode');
  enumValue(settings.outcome,metrics,'outcome');
  finite(settings.epsilon,0,PERSONAL_LIMITS.epsilon,'epsilon');
  assert(settings.fixedActivityId === null || activeIds.has(settings.fixedActivityId),'Fixed activity must be approved and active.');
  if (settings.mode === 'fixed') assert(activeIds.has(settings.fixedActivityId),'Choose an approved fixed activity.');
  assert(Array.isArray(project.records) && project.records.length <= PERSONAL_LIMITS.records,'Too many activity records.');
  const recordIds=new Set();
  for (const record of project.records) {
    fields(record,['id','performedOn','context','activityId','mode','suggestion','usefulness','recall','corrected'],'record');
    id(record.id);
    assert(!recordIds.has(record.id),'Duplicate record identifier.');
    recordIds.add(record.id);
    date(record.performedOn,today,'completed activity date');
    validateContext(record.context);
    assert(activityIds.has(record.activityId),'Record refers to an unknown activity.');
    enumValue(record.mode,modes,'record decision mode');
    if (record.suggestion === null) assert(record.mode === 'manual','A non-manual record requires decision-time suggestion metadata.');
    else {
      validateSuggestion(record.suggestion,activityIds,record.context.familiarity);
      assert(record.suggestion.mode === record.mode,'Record and suggestion modes differ.');
    }
    if (record.usefulness !== null) integer(record.usefulness,1,5,'usefulness rating');
    validateRecall(record.recall,record.performedOn,today);
    assert(typeof record.corrected === 'boolean','Invalid correction marker.');
  }
  return project;
}
function validateStore(value,today) {
  fields(value,['schema','version','projects'],'personal data store');
  assert(value.schema === STORE_SCHEMA && value.version === VERSION,'Unsupported personal data store version.','version');
  assert(Array.isArray(value.projects) && value.projects.length <= PERSONAL_LIMITS.projects,'Too many experiments.');
  const ids = new Set();
  for (const project of value.projects) {
    validateProject(project,today);
    assert(byteLength(JSON.stringify({schema:ARCHIVE_SCHEMA,version:VERSION,project}))<=PERSONAL_LIMITS.importBytes,
      'Experiment size limit reached. Export before adding more records.','size');
    assert(!ids.has(project.id),'Duplicate study experiment identifier.');
    ids.add(project.id);
  }
  return value;
}
function parseArchive(value,today) {
  assert(typeof value === 'string' && value.length <= PERSONAL_LIMITS.importBytes && byteLength(value) <= PERSONAL_LIMITS.importBytes,'Import exceeds the allowed size.','size');
  let data;
  try { data=JSON.parse(value); }
  catch { throw new PersonalDataError('invalid-json','Cannot read the JSON experiment archive.'); }
  fields(data,['schema','version','project'],'personal experiment archive');
  assert(data.schema === ARCHIVE_SCHEMA && data.version === VERSION,'Unsupported personal experiment archive version.','version');
  return validateProject(data.project,today);
}
function scoreFor(record,outcome) {
  if (outcome === 'usefulness') return record.usefulness;
  return record.recall.status === 'recorded' ? record.recall.score : null;
}
function summarizeProject(project,outcome) {
  const bounds=metricBounds(outcome);
  const rows=[];
  for (const familiarity of contexts) {
    for (const activity of project.activities) {
      const matching=project.records.filter(r=>r.context.familiarity===familiarity && r.activityId===activity.id);
      const scores=matching.map(r=>scoreFor(r,outcome)).filter(x=>x!==null);
      const n=scores.length;
      const sum=scores.reduce((a,b)=>a+b,0);
      const mean=n?sum/n:null;
      const min=n?Math.min(...scores):null, max=n?Math.max(...scores):null;
      const pendingRecall=matching.filter(r=>r.recall.status==='pending').length;
      rows.push({familiarity,activityId:activity.id,activityName:activity.name,active:activity.active,
        performed:matching.length, pendingRecall, skippedRecall:matching.filter(r=>r.recall.status==='skipped').length,
        unscored:matching.length-n,n,sum,mean,min,max,range:n>=2?max-min:null,
        sampleSD:n>=2?Math.sqrt(scores.reduce((total,s)=>total+(s-mean)**2,0)/(n-1)):null,
        unknown:n===0,limitedEvidence:n<2});
    }
  }
  return {outcome,scale:{min:bounds[0],max:bounds[1]},rows};
}
function defaultRandomUint32() {
  return globalThis.crypto.getRandomValues(new Uint32Array(1))[0];
}
function uniformIndex(count, random) {
  const limit=UINT32 - UINT32 % count;
  for(let i=0;i<128;i++) {
    const r=random();
    integer(r,0,UINT32-1,'random draw');
    if(r<limit) return r % count;
  }
  throw new PersonalDataError('random','Could not select an activity; try again.');
}
function chooseSuggestion(project,context,random) {
  validateContext(context);
  const {mode,outcome,epsilon,fixedActivityId}=project.settings;
  if(mode==='manual') return null;
  const active=project.activities.filter(a=>a.active);
  assert(active.length>0,'Approve an activity before requesting a suggestion.');
  const rows=summarizeProject(project,outcome).rows.filter(r=>r.familiarity===context.familiarity && r.active);
  const observed=rows.filter(r=>r.n>0);
  // Stable tie resolution uses the order in the approved activity list.
  const greedy=observed.reduce((best,row)=>best===null || row.mean>best.mean?row:best,null);
  let chosen,reason,probability;
  const uniform=()=>active[uniformIndex(active.length,random)].id;
  if(mode==='fixed') { chosen=fixedActivityId; reason='fixed'; probability=1; }
  else if(mode==='random') { chosen=uniform(); reason='random'; probability=1/active.length; }
  else if(!greedy) { chosen=uniform(); reason='cold-start'; probability=1/active.length; }
  else {
    const draw=random(); integer(draw,0,UINT32-1,'random draw');
    const branch=branchProbability(epsilon);
    const exploring=draw < Math.ceil(epsilon*UINT32);
    chosen=exploring?uniform():greedy.activityId;
    reason=exploring?'exploration':'greedy';
    probability=branch/active.length + (chosen===greedy.activityId?1-branch:0);
  }
  const evidence=rows.find(r=>r.activityId===chosen);
  return {projectId:project.id,activityId:chosen,familiarity:context.familiarity,mode,outcome,
    epsilon:mode==='contextual'?epsilon:null,reason,evidenceCount:evidence.n,
    observedMean:evidence.mean,selectionProbability:probability,approvedCount:active.length};
}
// Quote every cell; neutralize spreadsheet formula prefixes (including whitespace)
// in user-entered text. JSON remains the lossless canonical exchange format.
function csvCell(value) {
  if(value===null || value===undefined) return '""';
  let result=String(value);
  if(typeof value==='string' && (/^[\s\uFEFF\u200B]*[=+\-@＝＋－＠]/u.test(result) || /^[\t\r\n]/u.test(result))) result="'"+result;
  return '"' + result.replaceAll('"','""') + '"';
}
function projectCSV(project) {
  const names=new Map(project.activities.map(a=>[a.id,a.name]));
  const header=['origin','experiment_id','title','subject','record_id','performed_on','familiarity','topic','available_minutes',
    'chosen_activity_id','chosen_activity','decision_mode','suggested_activity_id','suggested_activity','suggestion_reason',
    'suggestion_outcome','suggestion_epsilon','suggestion_evidence_count','suggestion_observed_mean','suggestion_probability',
    'matched_suggestion','usefulness_1_to_5','recall_status','recall_0_to_4','recall_observed_on','corrected'];
  const rows=project.records.map(r=>[project.origin,project.id,project.title,project.subject,r.id,r.performedOn,
    r.context.familiarity,r.context.topic,r.context.availableMinutes,r.activityId,names.get(r.activityId),r.mode,
    r.suggestion?.activityId,r.suggestion?names.get(r.suggestion.activityId):null,r.suggestion?.reason,r.suggestion?.outcome,
    r.suggestion?.epsilon,r.suggestion?.evidenceCount,r.suggestion?.observedMean,r.suggestion?.selectionProbability,
    r.suggestion?r.suggestion.activityId===r.activityId:null,r.usefulness,r.recall.status,r.recall.score,r.recall.observedOn,r.corrected]);
  return [header,...rows].map(row=>row.map(csvCell).join(',')).join('\r\n')+'\r\n';
}

/**
 * Create an isolated personal store. All returned data are copies. Mutations are
 * validated before state changes. Storage failure preserves the current tab's
 * data and exposes explicit status; it never silently overwrites unreadable data.
 * For deterministic tests only, inject storage, idFactory, randomUint32 and today.
 */
export function createPersonalStore({storage,idFactory=()=>globalThis.crypto.randomUUID(),
  randomUint32=defaultRandomUint32,today=localToday}={}) {
  let state=empty(), raw=null, storageArea=storage;
  let persistence={mode:'persistent',message:'Saved on this browser profile.',deviceCopyMayRemain:false};
  const getToday=()=>{const result=today();date(result,undefined,'today');return result;};
  function fallback(message,deviceCopyMayRemain=true) {
    persistence={mode:'tab-only',message,deviceCopyMayRemain};
  }
  try {
    if(storageArea===undefined) storageArea=globalThis.localStorage;
    assert(storageArea && typeof storageArea.getItem==='function' && typeof storageArea.setItem==='function' && typeof storageArea.removeItem==='function','No local storage.');
    raw=storageArea.getItem(PERSONAL_STORAGE_KEY);
    if(raw!==null) {
      assert(typeof raw==='string' && raw.length<=PERSONAL_LIMITS.storeBytes && byteLength(raw)<=PERSONAL_LIMITS.storeBytes,'Stored data exceed bounds.');
      state=validateStore(JSON.parse(raw),getToday());
    }
  } catch {
    state=empty();
    fallback('Device data could not be read. New records are tab-only; export before closing. An earlier device copy may remain.');
  }
  function commit(next) {
    validateStore(next,getToday());
    const serialized=JSON.stringify(next);
    assert(byteLength(serialized)<=PERSONAL_LIMITS.storeBytes,'Personal data limit reached. Export and delete an experiment before adding more.','size');
    state=next;
    if(persistence.mode==='persistent') {
      try {
        if(storageArea.getItem(PERSONAL_STORAGE_KEY)!==raw) {
          fallback('Device records changed in another tab. This tab retains its own copy; export before closing.');
        } else {
          storageArea.setItem(PERSONAL_STORAGE_KEY,serialized);
          raw=serialized;
          persistence={mode:'persistent',message:'Saved on this browser profile.',deviceCopyMayRemain:false};
        }
      } catch {
        fallback('Could not save to this browser. Changes are tab-only; export before closing. Earlier device data may remain.');
      }
    }
  }
  function findProject(source,projectId) {
    const p=source.projects.find(p=>p.id===projectId);
    assert(p,'Study experiment not found.','not-found');
    return p;
  }
  function findRecord(p,recordId) {
    const r=p.records.find(r=>r.id===recordId);
    assert(r,'Activity record not found.','not-found');return r;
  }
  function uniqueId(existing) {
    for(let attempt=0;attempt<16;attempt++) {
      const value=idFactory(); id(value);
      if(!existing.some(x=>x.id===value)) return value;
    }
    throw new PersonalDataError('identifier','Could not create a unique identifier.');
  }
  function mutate(projectId,fn) {
    const next=clone(state), project=findProject(next,projectId);
    const value=fn(project);
    commit(next);
    return clone(value===undefined?project:value);
  }
  function confirm(options) {assert(options?.confirmed===true,'Confirm this action explicitly.','confirmation');}
  return Object.freeze({
    snapshot:()=>clone(state),
    status:()=>clone(persistence),
    getProject:projectId=>clone(findProject(state,projectId)),
    createProject({title='Study experiment',subject='',origin}={}) {
      enumValue(origin,origins,'record origin');
      const next=clone(state);
      assert(next.projects.length<PERSONAL_LIMITS.projects,'Too many study experiments.','size');
      const project={id:uniqueId(next.projects),title:cleanText(title,PERSONAL_LIMITS.title,'title',true),
        subject:cleanText(subject,PERSONAL_LIMITS.subject,'subject'),origin,createdOn:getToday(),activities:[],
        settings:{mode:'manual',fixedActivityId:null,outcome:'usefulness',epsilon:0.1},records:[]};
      next.projects.push(project);commit(next);return clone(project);
    },
    addActivity(projectId,name) {
      return mutate(projectId,p=>{
        const activity={id:uniqueId(p.activities),name:cleanText(name,PERSONAL_LIMITS.activity,'activity name',true),active:true};
        p.activities.push(activity);return activity;
      });
    },
    setActivityActive(projectId,activityId,active) {
      assert(typeof active==='boolean','Invalid activity availability.');
      return mutate(projectId,p=>{
        const activity=p.activities.find(a=>a.id===activityId);assert(activity,'Activity not found.','not-found');
        activity.active=active;
        if(!active && p.settings.fixedActivityId===activityId) {
          p.settings.fixedActivityId=null;
          if(p.settings.mode==='fixed') p.settings.mode='manual';
        }
        return activity;
      });
    },
    updateSettings(projectId,patch) {
      assert(patch && typeof patch==='object' && !Array.isArray(patch)
        && Object.keys(patch).every(k=>['mode','fixedActivityId','outcome','epsilon'].includes(k)),'Invalid settings update.');
      return mutate(projectId,p=>{p.settings={...p.settings,...patch};return p.settings;});
    },
    summarize(projectId,outcome) {
      const p=findProject(state,projectId);
      return summarizeProject(p,outcome??p.settings.outcome);
    },
    pendingRecall(projectId) {
      return clone(findProject(state,projectId).records.filter(r=>r.recall.status==='pending'));
    },
    suggest(projectId,context) {
      return chooseSuggestion(findProject(state,projectId),normalizeContext(context),randomUint32);
    },
    recordCompleted(projectId,{context,activityId,performedOn=getToday(),usefulness=null,requestRecall=false,suggestion=null}={}) {
      assert(typeof requestRecall==='boolean','Invalid recall request.');
      return mutate(projectId,p=>{
        const active=p.activities.filter(a=>a.active);
        assert(active.some(a=>a.id===activityId),'Choose an approved active activity.');
        const normalized=normalizeContext(context);
        let storedSuggestion=null;
        if(suggestion!==null) {
          fields(suggestion,['projectId',...suggestionKeys],'decision-time suggestion');
          assert(suggestion.projectId===projectId,'Suggestion belongs to a different experiment.');
          assert(active.some(a=>a.id===suggestion.activityId),'Suggested activity is no longer approved.');
          const {projectId:unused,...data}=suggestion;
          storedSuggestion=clone(data);
        }
        const record={id:uniqueId(p.records),performedOn,context:normalized,activityId,
          mode:storedSuggestion?.mode??'manual',suggestion:storedSuggestion,usefulness,
          recall:{status:requestRecall?'pending':'not-requested',score:null,observedOn:null},corrected:false};
        p.records.push(record);return record;
      });
    },
    setUsefulness(projectId,recordId,usefulness) {
      return mutate(projectId,p=>{
        const r=findRecord(p,recordId); if(r.usefulness!==null && r.usefulness!==usefulness) r.corrected=true;
        r.usefulness=usefulness;return r;
      });
    },
    recordRecall(projectId,recordId,{score,observedOn=getToday()}={}) {
      return mutate(projectId,p=>{
        const r=findRecord(p,recordId);
        if(r.recall.status==='recorded') r.corrected=true;
        r.recall={status:'recorded',score,observedOn};return r;
      });
    },
    skipRecall(projectId,recordId) {
      return mutate(projectId,p=>{
        const r=findRecord(p,recordId);
        if(r.recall.status==='recorded') r.corrected=true;
        r.recall={status:'skipped',score:null,observedOn:null};return r;
      });
    },
    requestRecall(projectId,recordId,options={}) {
      return mutate(projectId,p=>{
        const r=findRecord(p,recordId);
        if(r.recall.status==='recorded') {confirm(options);r.corrected=true;}
        r.recall={status:'pending',score:null,observedOn:null};return r;
      });
    },
    deleteRecord(projectId,recordId,options) {
      confirm(options);
      return mutate(projectId,p=>{findRecord(p,recordId);p.records=p.records.filter(r=>r.id!==recordId);return p;});
    },
    exportProjectJSON(projectId) {
      const value=JSON.stringify({schema:ARCHIVE_SCHEMA,version:VERSION,project:findProject(state,projectId)},null,0);
      assert(byteLength(value)<=PERSONAL_LIMITS.importBytes,'Experiment archive exceeds size limit.','size');return value;
    },
    exportProjectCSV(projectId) {
      return projectCSV(findProject(state,projectId));
    },
    previewImport(value) {
      const p=parseArchive(value,getToday());
      const dates=p.records.map(r=>r.performedOn).sort();
      return {title:p.title,subject:p.subject,origin:p.origin,activityCount:p.activities.length,
        recordCount:p.records.length,firstDate:dates[0]??null,lastDate:dates.at(-1)??null,
        matchingId:state.projects.some(x=>x.id===p.id),
        action:'import-as-new'};
    },
    importProject(value,options) {
      confirm(options);
      const project=parseArchive(value,getToday());
      const next=clone(state);
      assert(next.projects.length<PERSONAL_LIMITS.projects,'Too many study experiments.','size');
      project.id=uniqueId([...next.projects,project]);
      next.projects.push(project);commit(next);return clone(project);
    },
    deleteProject(projectId,options) {
      confirm(options);
      const next=clone(state);findProject(next,projectId);
      next.projects=next.projects.filter(p=>p.id!==projectId);commit(next);
      return clone(persistence);
    },
    clearAll(options) {
      confirm(options);state=empty();
      try {
        storageArea.removeItem(PERSONAL_STORAGE_KEY);
        assert(storageArea.getItem(PERSONAL_STORAGE_KEY)===null,'Could not verify removal.');
        raw=null;
        persistence={mode:'persistent',message:'All personal study records removed from this browser profile and current tab.',deviceCopyMayRemain:false};
      } catch {
        fallback('Cleared this tab only. Could not verify deletion of a device-stored copy.');
      }
      return clone(persistence);
    }
  });
}
