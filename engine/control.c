#include "control.h"
#include "bandit.h"

static int unit(double x) { return x >= 0.0 && x <= 1.0; }
static int quarter_valid(int q) { return q >= 0 && q <= 4; }
int detour_allowed(int s, int a) {
    return s >= 0 && s < 3 && (a == 0 || (a == 1 && s < 2));
}
void detour_transition(int quarter, int s, int a, uint32_t draw, int *next, int *reward) {
    if (s == 0) { *next = a == 0 ? 1 : 2; *reward = a == 0 ? -1 : -2; }
    else if (s == 1 && a == 1) { *next = 2; *reward = -2; }
    else if (s == 1) {
        int crossed = quarter == 4 || (quarter > 0 && draw < (uint32_t)quarter * UINT32_C(0x40000000));
        *next = crossed ? 3 : 2; *reward = crossed ? 4 : -3;
    } else { *next = 3; *reward = 4; }
}
typedef struct {
    uint32_t episode, seed, decisions, steps;
    int reward, term, trunc;
    double discounted;
} Curve;
typedef struct {
    int ready, algorithm, quarter, state, action, reason;
    uint32_t seed, episodes, limit, episode, step, episode_seed, env_rng, policy_rng;
    uint32_t completed, truncated, decisions, counts[4][2], curve_count;
    double gamma, alpha, epsilon, q[4][2], discount, weight;
    int episode_reward;
    int transition[9];
    double update[12], next_q[2];
    Curve curve[RL_HORIZON_MAX];
} Tabular;
static Tabular tab;
typedef struct {
    int valid, mode, policy[4];
    uint32_t train_seed, train_episodes, counts[4][2];
    double gamma, q[4][2];
} TabFit;
static TabFit fit;
static double evaluated[5];

static int greedy_route(int state, double q[4][2]) {
    if (!detour_allowed(state,0)) return -1;
    return detour_allowed(state,1) && q[state][1] > q[state][0] ? 1 : 0;
}
static int choose_route(int state, double q[4][2], double epsilon, uint32_t *rng, int *reason) {
    double branch = (double)bandit_draw(rng) / 4294967296.0;
    int uniform = (int)(bandit_draw(rng) >> 31);
    if (!detour_allowed(state,1)) uniform = 0;
    *reason = branch < epsilon;
    return *reason ? uniform : greedy_route(state,q);
}
static int tab_config(int algorithm, uint32_t episodes, uint32_t limit, int quarter,
                      double gamma, double alpha, double epsilon) {
    return (algorithm == TAB_SARSA || algorithm == TAB_Q_LEARNING) &&
        episodes > 0 && episodes <= RL_HORIZON_MAX && limit > 0 && limit <= RL_HORIZON_MAX &&
        quarter_valid(quarter) && unit(gamma) && unit(alpha) && unit(epsilon);
}
int rl_tabular_reset(int algorithm, uint32_t seed, uint32_t episodes, uint32_t horizon,
                     int quarter, double gamma, double alpha, double epsilon) {
    if (!tab_config(algorithm,episodes,horizon,quarter,gamma,alpha,epsilon)) return RL_CONFIG;
    tab = (Tabular){0};
    tab.ready=1; tab.algorithm=algorithm; tab.seed=seed; tab.episodes=episodes;
    tab.limit=horizon; tab.quarter=quarter; tab.gamma=gamma; tab.alpha=alpha; tab.epsilon=epsilon;
    tab.episode=1; tab.state=0; tab.weight=1.0;
    tab.episode_seed=rl_repeat_seed(seed,0);
    tab.env_rng=bandit_mix32(tab.episode_seed ^ UINT32_C(0xa341316c));
    tab.policy_rng=bandit_mix32(tab.episode_seed ^ UINT32_C(0xc8013ea4));
    tab.action=choose_route(0,tab.q,epsilon,&tab.policy_rng,&tab.reason);
    fit.valid=0;
    return RL_OK;
}
static int tab_done(void) { return tab.completed+tab.truncated >= tab.episodes; }
int rl_tabular_step(void) {
    if (!tab.ready) return RL_CONFIG;
    if (tab_done()) return RL_DONE;
    /* Stage the entire transition and RNG draws. A failed expression leaves
       the previous episode, RNG, visits and Q values unchanged. */
    uint32_t episode=tab.episode, step=tab.step, seed=tab.episode_seed,
             env_rng=tab.env_rng, policy_rng=tab.policy_rng;
    int s=tab.state,a=tab.action,reason=tab.reason,episode_reward=tab.episode_reward;
    double discount=tab.discount,weight=tab.weight;
    if (step && (tab.transition[TT_TERMINATED] || tab.transition[TT_TRUNCATED])) {
        episode++; step=0; s=0; episode_reward=0; discount=0; weight=1.0;
        seed=rl_repeat_seed(tab.seed,episode-1);
        env_rng=bandit_mix32(seed ^ UINT32_C(0xa341316c));
        policy_rng=bandit_mix32(seed ^ UINT32_C(0xc8013ea4));
        a=choose_route(0,tab.q,tab.epsilon,&policy_rng,&reason);
    }
    /* Explicit index bounds at the point of use, even though the reset,
       legal-action selector and transition model establish these invariants.
       Fail before committing the staged state if an invariant is violated. */
    if (s<0 || s>=3 || a<0 || a>=2 || !detour_allowed(s,a)) return RL_ACTION;
    int next,reward,next_action=-1,next_reason=-1;
    detour_transition(tab.quarter,s,a,bandit_draw(&env_rng),&next,&reward);
    if (next<0 || next>3) return RL_ACTION;
    step++;
    int term=next==3,trunc=!term && step>=tab.limit;
    double next_policy=0.0,next_max=0.0,nq[2]={0,0};
    if (!term) {
        next_action=choose_route(next,tab.q,tab.epsilon,&policy_rng,&next_reason);
        int max_action=greedy_route(next,tab.q);
        if (next_action<0 || next_action>=2 || max_action<0 || max_action>=2 ||
            !detour_allowed(next,next_action) || !detour_allowed(next,max_action)) return RL_ACTION;
        next_policy=tab.q[next][next_action];
        next_max=tab.q[next][max_action];
        for(int i=0;i<2;i++) if(detour_allowed(next,i)) nq[i]=tab.q[next][i];
    }
    double old=tab.q[s][a];
    int rc=rl_q_eval(old,reward,tab.alpha,tab.gamma,next_max,next_policy,term,trunc);
    if(rc)return rc;
    double value=rl_q_result();
    double target=reward+tab.gamma*(tab.algorithm==TAB_SARSA?next_policy:next_max);
    double error=target-old;
    /* Commit exactly the result of the executed learner expression. */
    tab.episode=episode;tab.step=step;tab.episode_seed=seed;tab.env_rng=env_rng;tab.policy_rng=policy_rng;
    tab.state=next;tab.action=next_action;tab.reason=next_reason;
    tab.transition[TT_STATE]=s;tab.transition[TT_ACTION]=a;tab.transition[TT_REWARD]=reward;
    tab.transition[TT_NEXT]=next;tab.transition[TT_TERMINATED]=term;tab.transition[TT_TRUNCATED]=trunc;
    tab.transition[TT_REASON]=reason;tab.transition[TT_NEXT_ACTION]=next_action;tab.transition[TT_NEXT_REASON]=next_reason;
    tab.update[TU_Q]=old;tab.update[TU_ALPHA]=tab.alpha;tab.update[TU_GAMMA]=tab.gamma;
    tab.update[TU_REWARD]=reward;tab.update[TU_NEXT_POLICY]=next_policy;tab.update[TU_NEXT_MAX]=next_max;
    tab.update[TU_TARGET]=target;tab.update[TU_ERROR]=error;tab.update[TU_REFERENCE]=old+tab.alpha*error;
    tab.update[TU_VALUE]=value;tab.update[TU_COUNT_BEFORE]=tab.counts[s][a];tab.update[TU_COUNT_AFTER]=++tab.counts[s][a];
    tab.next_q[0]=nq[0];tab.next_q[1]=nq[1];tab.q[s][a]=value;
    tab.decisions++;tab.episode_reward=episode_reward+reward;
    tab.discount=discount+weight*reward;tab.weight=weight*tab.gamma;
    if(term||trunc){
        tab.completed+=(uint32_t)term;tab.truncated+=(uint32_t)trunc;
        tab.curve[tab.curve_count++]=(Curve){episode,seed,tab.decisions,step,tab.episode_reward,term,trunc,tab.discount};
    }
    return RL_OK;
}
int rl_tabular_run(int algorithm,uint32_t seed,uint32_t episodes,uint32_t horizon,int quarter,
                   double gamma,double alpha,double epsilon){
    int rc=rl_tabular_reset(algorithm,seed,episodes,horizon,quarter,gamma,alpha,epsilon);
    if(rc)return rc;
    while(!tab_done()){if((rc=rl_tabular_step()))return rc;}
    return RL_OK;
}
uint32_t rl_tabular_stat(int f){
    switch(f){
        case TAB_EPISODE:return tab.episode;case TAB_STEP:return tab.step;case TAB_STATE:return (uint32_t)tab.state;
        case TAB_COMPLETED:return tab.completed;case TAB_TRUNCATED:return tab.truncated;case TAB_DECISIONS:return tab.decisions;
        case TAB_FINISHED:return tab.completed+tab.truncated;case TAB_DONE:return (uint32_t)tab_done();default:return 0;
    }
}
uint32_t rl_tabular_episode_seed(void){return tab.episode_seed;}
int rl_tabular_transition(int f){return tab.step&&f>=0&&f<=TT_NEXT_REASON?tab.transition[f]:-1;}
double rl_tabular_update(int f){return tab.step&&f>=0&&f<=TU_COUNT_AFTER?tab.update[f]:0.0;}
double rl_tabular_next_q(int a){return a>=0&&a<2?tab.next_q[a]:0.0;}
double rl_tabular_q(int s,int a){return detour_allowed(s,a)?tab.q[s][a]:0.0;}
uint32_t rl_tabular_count(int s,int a){return detour_allowed(s,a)?tab.counts[s][a]:0;}
int rl_tabular_policy(int s){return greedy_route(s,tab.q);}
uint32_t rl_tabular_curve_count(void){return tab.curve_count;}
double rl_tabular_curve(uint32_t i,int f){
    if(i>=tab.curve_count)return 0.0;
    Curve *r=&tab.curve[i];
    switch(f){case TC_EPISODE:return r->episode;case TC_SEED:return r->seed;case TC_DECISIONS:return r->decisions;
        case TC_STEPS:return r->steps;case TC_REWARD:return r->reward;case TC_DISCOUNT:return r->discounted;
        case TC_TERM:return r->term;case TC_TRUNC:return r->trunc;default:return 0.0;}
}
int rl_tabular_fit(int mode,int algorithm,uint32_t seed,uint32_t episodes,uint32_t horizon,
                   int quarter,double gamma,double alpha,double epsilon){
    if(mode<TAB_FIT_LEARNED||mode>TAB_FIT_DETOUR||!tab_config(algorithm,episodes,horizon,quarter,gamma,alpha,epsilon))
        return RL_CONFIG;
    int rc=mode==TAB_FIT_LEARNED?rl_tabular_run(algorithm,seed,episodes,horizon,quarter,gamma,alpha,epsilon):
        rl_tabular_reset(algorithm,seed,episodes,horizon,quarter,gamma,alpha,epsilon);
    if(rc)return rc;
    TabFit next={0};next.valid=1;next.mode=mode;next.gamma=gamma;next.train_seed=seed;next.train_episodes=episodes;
    for(int s=0;s<4;s++){
        next.policy[s]=s==3?-1:mode==TAB_FIT_LEARNED?rl_tabular_policy(s):mode==TAB_FIT_DETOUR&&s==0?1:0;
        for(int a=0;a<2;a++){next.q[s][a]=tab.q[s][a];next.counts[s][a]=tab.counts[s][a];}
    }
    fit=next;return RL_OK;
}
double rl_tabular_fit_q(int s,int a){return fit.valid&&detour_allowed(s,a)?fit.q[s][a]:0.0;}
uint32_t rl_tabular_fit_count(int s,int a){return fit.valid&&detour_allowed(s,a)?fit.counts[s][a]:0;}
int rl_tabular_fit_policy(int s){return fit.valid&&s>=0&&s<4?fit.policy[s]:-1;}
int rl_tabular_eval(uint32_t seed,uint32_t horizon,int quarter){
    if(!fit.valid||!horizon||horizon>RL_HORIZON_MAX||!quarter_valid(quarter)||seed==fit.train_seed)return RL_CONFIG;
    for(uint32_t i=0;i<fit.train_episodes;i++)if(seed==rl_repeat_seed(fit.train_seed,i))return RL_CONFIG;
    int s=0;uint32_t rng=bandit_mix32(seed^UINT32_C(0xa341316c)),steps=0;
    double total=0.0,discounted=0.0,weight=1.0;
    while(s!=3&&steps<horizon){
        int next,reward;detour_transition(quarter,s,fit.policy[s],bandit_draw(&rng),&next,&reward);
        total+=reward;discounted+=weight*reward;weight*=fit.gamma;s=next;steps++;
    }
    evaluated[0]=steps;evaluated[1]=total;evaluated[2]=discounted;evaluated[3]=s==3;evaluated[4]=s!=3&&steps==horizon;
    return RL_OK;
}
double rl_tabular_eval_stat(int f){return f>=0&&f<5?evaluated[f]:0.0;}

/* Room: independent physical-model tokens, observation mode, reward and
   action mask. The threshold policy is forbidden with coarse observation. */
typedef struct {
    int ready,moisture,energy,time,limit,coarse,guard,reward_mode,action,term,trunc;
    int initial_energy,before_moisture,in_band,low_violation,band_steps,energy_used,low_violations;
    uint32_t rng,counts[2];
    double penalty,gamma,reward,total,base,penalty_amount,shaping,phi_before,phi_after,sums[2];
} Room;
static Room room;
static int band(int m){return m>=1&&m<=2;}
static double phi(int m){return band(m)?0.0:-1.0;}
int rl_room_reset(uint32_t seed,uint32_t horizon,int moisture,int energy,int coarse,int guard,
                  int reward_mode,double penalty,double gamma){
    if(!horizon||horizon>RL_HORIZON_MAX||moisture<0||moisture>3||energy<0||energy>3||
        (coarse!=0&&coarse!=1)||(guard!=0&&guard!=1)||reward_mode<ROOM_PROXY||reward_mode>ROOM_SHAPED||
        !(penalty>=0.0&&penalty<=2.0)||!unit(gamma))return RL_CONFIG;
    room=(Room){0};room.ready=1;room.moisture=moisture;room.energy=energy;room.initial_energy=energy;
    room.limit=(int)horizon;room.coarse=coarse;room.guard=guard;room.reward_mode=reward_mode;
    room.penalty=penalty;room.gamma=gamma;room.action=-1;room.reward=-1.0;
    room.rng=bandit_mix32(seed^UINT32_C(0xc8013ea4));
    return RL_OK;
}
int rl_room_mask(int action){
    if(!room.ready||room.term||room.trunc)return 0;
    return action==1||(action==0&&room.energy>0&&(!room.guard||room.moisture>1));
}
int rl_room_step(int mode,int manual_action){
    if(!room.ready)return RL_CONFIG;
    if(room.term||room.trunc)return RL_DONE;
    if(mode!=MANUAL&&mode!=ROOM_AGGRESSIVE&&mode!=ROOM_THRESHOLD&&mode!=ROOM_WAIT&&mode!=RANDOM)return RL_CONFIG;
    if(mode==ROOM_THRESHOLD&&room.coarse)return RL_CONFIG;
    if(mode==MANUAL&&!rl_room_mask(manual_action))return RL_ACTION;
    (void)bandit_draw(&room.rng);
    int random=(int)(bandit_draw(&room.rng)>>31),allowed=rl_room_mask(0);
    int a=mode==MANUAL?manual_action:mode==ROOM_AGGRESSIVE&&allowed?0:mode==ROOM_THRESHOLD&&allowed&&room.moisture>2?0:
        mode==RANDOM&&allowed?random:1;
    room.before_moisture=room.moisture;room.phi_before=phi(room.moisture);
    if(a==0){room.energy--;if(room.moisture>0)room.moisture--;}
    room.time++;room.action=a;room.term=room.time==4;room.trunc=!room.term&&room.time>=room.limit;
    room.in_band=band(room.moisture);room.low_violation=room.moisture<1;
    room.band_steps+=room.in_band;room.low_violations+=room.low_violation;
    room.energy_used=room.initial_energy-room.energy;
    room.base=room.reward_mode==ROOM_PROXY?(a==0?2.0:0.0):room.reward_mode==ROOM_DENSE?room.in_band:
        room.term&&room.in_band?1.0:0.0;
    room.penalty_amount=room.reward_mode==ROOM_PROXY&&room.low_violation?room.penalty:0.0;
    room.phi_after=room.term?0.0:phi(room.moisture);
    room.shaping=room.reward_mode==ROOM_SHAPED?room.gamma*room.phi_after-room.phi_before:0.0;
    room.reward=room.base-room.penalty_amount+room.shaping;room.total+=room.reward;
    room.counts[a]++;room.sums[a]+=room.reward;
    return RL_OK;
}
int rl_room_stat(int f){
    switch(f){case ROOM_MOISTURE:return room.moisture;case ROOM_ENERGY:return room.energy;case ROOM_TIME:return room.time;
        case ROOM_ACTION:return room.action;case ROOM_TERMINATED:return room.term;case ROOM_TRUNCATED:return room.trunc;
        case ROOM_BEFORE_MOISTURE:return room.before_moisture;case ROOM_IN_BAND:return room.in_band;case ROOM_LOW_VIOLATION:return room.low_violation;
        case ROOM_BAND_STEPS:return room.band_steps;case ROOM_ENERGY_USED:return room.energy_used;case ROOM_LOW_VIOLATIONS:return room.low_violations;
        default:return 0;}
}
double rl_room_metric(int f){
    switch(f){case ROOM_REWARD:return room.reward;case ROOM_TOTAL:return room.total;case ROOM_BASE:return room.base;
        case ROOM_PENALTY:return room.penalty_amount;case ROOM_SHAPING:return room.shaping;case ROOM_PHI_BEFORE:return room.phi_before;
        case ROOM_PHI_AFTER:return room.phi_after;default:return 0.0;}
}
uint32_t rl_room_count(int a){return a>=0&&a<2?room.counts[a]:0;}
double rl_room_mean(int a){return rl_room_count(a)?room.sums[a]/room.counts[a]:0.0;}

static double real_rewards[RL_HORIZON_MAX],real_weights[RL_HORIZON_MAX],real_terms[RL_HORIZON_MAX],real_total[2];
static uint32_t real_count;
double *rl_real_rewards_ptr(void){return real_rewards;}
int rl_real_returns(uint32_t count,double gamma){
    if(!count||count>RL_HORIZON_MAX||!unit(gamma))return RL_MATH_INPUT;
    for(uint32_t i=0;i<count;i++)if(!(real_rewards[i]>=-10.0&&real_rewards[i]<=10.0))return RL_MATH_INPUT;
    real_count=count;real_total[0]=real_total[1]=0.0;double weight=1.0;
    for(uint32_t i=0;i<count;i++){
        real_weights[i]=weight;real_terms[i]=weight*real_rewards[i];if(real_terms[i]==0.0)real_terms[i]=0.0;
        real_total[0]+=real_rewards[i];real_total[1]+=real_terms[i];weight*=gamma;if(weight==0.0)weight=0.0;
    }
    return RL_OK;
}
double rl_real_return_weight(uint32_t i){return i<real_count?real_weights[i]:0.0;}
double rl_real_return_term(uint32_t i){return i<real_count?real_terms[i]:0.0;}
double rl_real_return_total(int discounted){return real_total[discounted?1:0];}
