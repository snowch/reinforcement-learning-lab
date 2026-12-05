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
  return {manual:'Manual — choose each action',fixed:`Fixed — always ${env.actions[0]}`,random:'Random',learner:'Learner',code:'Code — expression'}[mode];
}
export function modeDescription(mode, env) {
  return {
    manual:`Choose ${env.actions[0]} or ${env.actions[1]}. Step makes one decision; Run repeats your selected action until the run ends.`,
    fixed:`The rule always chooses ${env.actions[0]}, regardless of earlier feedback.`,
    random:'The engine chooses an action at random.',
    learner:'The learner tries each action once, then chooses the action with the highest observed mean reward.',
    code:'Write an expression that returns an action from the current observations. Step evaluates it once per decision.',
  }[mode];
}
export function formatState(obs,env) {
  return env.stateFields.map(field=>field.name[0].toUpperCase()+field.name.slice(1)+': '+field.format(obs.state[field.key])).join(' · ');
}
