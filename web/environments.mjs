// UI metadata only. Simulation state, rewards and stopping flags come from the engine.
export const defaultEnvironment = 'study-v1';
export const environments = Object.freeze({
  'study-v1': {
    title:'Study decisions', label:'Study decisions',
    description:'Choose a study activity and see simulated feedback from the local engine. This is an invented model, not a test of your own memory.',
    actions:['Recall','Reread'], modes:['manual','fixed','random','learner','code'],
    horizon:8, rewardHint:'Reward is 1 for synthetic success, 0 otherwise.',
    evidence:'simulated feedback, not measured learning.',
    stateFields:[],
  },
  'bandit-study-v1': {
    title:'Study activity bandit', label:'Study activity bandit',
    description:'Choose a study activity in a synthetic success model. Only the chosen activity produces observed feedback. The rates are invented teaching assumptions, not measured learning.',
    actions:['Recall from cue','Explain example'], modes:['manual','fixed','uniform','greedy','epsilon','optimistic','ucb'],
    horizon:20, rewardHint:'Reward is 1 for synthetic success, 0 otherwise.',
    evidence:'simulated feedback, not measured learning.',
    bandit:true, stateFields:[],
  },
  'bandit-device-v1': {
    title:'Preview configuration bandit', label:'Preview configuration bandit',
    description:'Choose a fictional preview configuration. Feedback models whether the preview meets a time-and-content criterion. No actual device settings are changed.',
    actions:['Compact preview','Full preview'], modes:['manual','fixed','uniform','greedy','epsilon','optimistic','ucb'],
    horizon:40, rewardHint:'Reward is 1 for a simulated criterion being met, 0 otherwise.',
    evidence:'synthetic preview outcomes, not measured performance.',
    bandit:true, drift:true, stateFields:[],
  },
  'context-study-v1': {
    title:'Contextual study bandit', label:'Contextual study bandit',
    description:'Observe the current familiarity before choosing a study activity. The invented success rates depend on that context; choices do not determine future contexts. This is a synthetic model, not a test of personal learning.',
    actions:['Recall from cue','Explain example'], modes:['manual','fixed','uniform','pooled-epsilon','contextual-epsilon'],
    horizon:20, rewardHint:'Reward is 1 for synthetic success, 0 otherwise.',
    evidence:'synthetic context and feedback, not measured learning.',
    bandit:true, context:true, stateFields:[],
  },
  'energy-mdp-v1': {
    title:'Small energy service', label:'Small energy service',
    description:'A fictional two-unit energy store serves a task or attempts to harvest energy. Level zero is terminal. The model abstracts success and idle energy loss, not physical charging or equipment control.',
    actions:['Harvest','Serve'],fixedAction:1,modes:['manual','fixed','random','harvest-serve'],
    horizon:10,rewardHint:'Serve earns two model points; Harvest earns zero.',
    evidence:'abstract energy simulation, not measured hardware performance.',
    energy:true,stateFields:[{key:'energy',name:'energy',format:value=>`${value} (${['depleted','available','full'][value]})`}],
    info:(info,action)=>action===1?'Served using one stored unit.':info?.harvested?'Harvest succeeded.':'Harvest failed; idle loss consumed one unit.',
  },
  'delivery-v1': {
    title:'Delivery route', label:'Delivery route',
    description:'Move between Depot, Junction and Customer in a three-point delivery model. Each attempt costs one point, and reaching Customer gives a five-point delivery bonus.',
    actions:['Move toward customer','Move toward depot'], modes:['manual','fixed','random'],
    horizon:4, rewardHint:'Reward is −1 for an attempt or +4 net for arriving at Customer.',
    evidence:'simulated route, not measured delivery performance.',
    stateFields:[{key:'position',name:'position',format:value=>`${value} (${['Depot','Junction','Customer'][value]})`}],
    info: info => info?.delivered?'Arrived at Customer.':info?.blocked?'Stayed at Depot. The attempt still cost one point.':'Moved along the route.',
  },
  'battery-v1': {
    title:'Two-opportunity battery', label:'Two-opportunity battery',
    description:'Choose whether to request a send or charge in an invented two-opportunity energy model. This is an abstract simulation, not battery or hardware control.',
    actions:['Request send','Charge'], modes:['manual','fixed','random'],
    horizon:2, rewardHint:'Sending may earn 2 or 5 points; charging or an unsuccessful request earns 0.',
    evidence:'abstract energy simulation, not measured hardware performance.',
    stateFields:[{key:'energy',name:'energy',format:value=>`${value} of 2 units`},{key:'slot',name:'opportunity',format:value=>`${value}${value===2?' (finished)':''}`}],
    info: (info,action) => action===1?`Charged ${info?.charged ?? 0} unit(s).`:info?.sent?`Sent successfully; used ${info.energyUsed} unit(s).`:'No send: insufficient stored energy.',
  }
});
export const getEnvironment = id => { const key=id ?? defaultEnvironment; return typeof key==='string' && Object.hasOwn(environments,key)?environments[key]:undefined; };
export const environmentOf = config => config?.environment ?? defaultEnvironment;
export function modeLabel(mode, env) {
  return {manual:'Manual — choose each action',fixed:`Fixed — always ${env.actions[env.fixedAction??0]}`,random:'Random','harvest-serve':'Harvest-serve',uniform:'Uniform',greedy:'Greedy',epsilon:'Epsilon-greedy','pooled-epsilon':'Context-blind epsilon-greedy','contextual-epsilon':'Contextual epsilon-greedy',optimistic:'Optimistic',ucb:'UCB',learner:'Learner',code:'Code — expression'}[mode];
}
export function modeDescription(mode, env) {
  return {
    manual:`Choose ${env.actions[0]} or ${env.actions[1]}. Step makes one decision; Run repeats your selected action until the run ends.`,
    fixed:`The rule always chooses ${env.actions[env.fixedAction??0]}, regardless of earlier feedback.`,
    random:'The engine chooses an action at random.',
    'harvest-serve':'Harvest at energy level 1; Serve at energy level 2.',
    uniform:'Each action has an equal choice probability, regardless of observed feedback.',
    greedy:'Chooses the highest current selection estimate. Unseen actions use estimate zero; ties select action 0.',
    epsilon:'Explores with the selected probability ε (epsilon) by choosing uniformly; otherwise chooses greedily. Exploration can still choose the greedy action.',
    'pooled-epsilon':'Ignores the current context. Tries each unseen activity in order, then explores uniformly with probability epsilon; otherwise chooses the highest pooled mean.',
    'contextual-epsilon':'Uses estimates for the current familiarity group. Tries each unseen activity within that group first, then explores uniformly with probability epsilon; otherwise chooses its highest observed mean.',
    optimistic:'Uses 1.1 as a selection estimate for unseen actions; observed actions use their actual mean reward. Ties select action 0.',
    ucb:'Chooses each unseen action first, then the highest observed mean plus a count-dependent bonus. Ties select action 0.',
    learner:'The learner tries each action once, then chooses the action with the highest observed mean reward.',
    code:'Write an expression that returns an action from the current observations. Step evaluates it once per decision.',
  }[mode];
}
export function formatState(obs,env) {
  return env.stateFields.map(field=>field.name[0].toUpperCase()+field.name.slice(1)+': '+field.format(obs.state[field.key])).join(' · ');
}

export const comparisonModes = env => env.bandit?env.modes.filter(mode=>mode!=='manual'):['fixed','random'];
export const defaultBanditParams = Object.freeze({schedule:'stationary',epsilon:0.2});
export function validBanditParams(config,env){
  if(!env?.bandit)return true;
  const {schedule='stationary',epsilon=0.2}=config;
  return (schedule==='stationary'||env.drift&&schedule==='drift') && typeof epsilon==='number' && Number.isFinite(epsilon) && epsilon>=0 && epsilon<=1;
}
export const reasonLabel = reason => ({
  manual:'Manual',fixed:'Fixed',uniform:'Uniform',greedy:'Greedy',
  'epsilon-explore':'Random exploration','epsilon-exploit':'Epsilon exploitation',
  'optimistic-unseen':'Initial optimism','optimistic-greedy':'Optimistic greedy',
  'ucb-unseen':'Unseen UCB','ucb-score':'UCB score','cold-start':'Unseen activity (cold start)'
})[reason]??'—';

export const usesEpsilon=mode=>['epsilon','pooled-epsilon','contextual-epsilon'].includes(mode);
export const contextLabel=context=>context===0?'New':context===1?'Practised':'—';

export const defaultEnergyParams=Object.freeze({startLevel:1,harvestProbability:.5});
export function validEnergyParams(config,env){return !env?.energy||[1,2].includes(config.startLevel??1)&&[0,.25,.5,.75,1].includes(config.harvestProbability??.5);}
