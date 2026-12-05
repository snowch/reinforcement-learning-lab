#ifndef MDP_H
#define MDP_H
#include "study.h"

/* Model: level 0 terminal; Harvest=0, Serve=1; p in exact quarters. */
int mdp_allowed(int state, int action);
int mdp_next(int quarter, int state, int action, uint32_t draw);
double rl_mdp_probability(int quarter, int state, int action, int next);
int rl_mdp_reward(int state, int action);
double rl_mdp_term(int quarter, double gamma, int state, int action, int next, double next_value);

/* Planning state, separate from experience-only learning. */
enum { MDP_VALUE_ITERATION, MDP_POLICY_ITERATION };
int rl_plan_reset(int algorithm, int quarter, double gamma, int initial1, int initial2);
int rl_plan_step(void);
uint32_t rl_plan_sweep(void);
double rl_plan_value(int table, int state); /* 0 prior, 1 backup input, 2 current */
double rl_plan_q(int state, int action);
int rl_plan_policy(int before, int state);
double rl_plan_residual(int kind); /* 0 delta/eval, 1 optimality, 2 policy-eval (-1 if VI) */
int rl_plan_converged(void);
int rl_plan_capped(void);

/* Learning algorithms, fixed prediction policy H at1/S at2. */
enum { MDP_MC_FIRST, MDP_MC_EVERY, MDP_TD0, MDP_MC_CONTROL };
enum {
    LS_EPISODE, LS_EPISODE_STEP, LS_STATE, LS_COMPLETED, LS_TRUNCATED,
    LS_DECISIONS, LS_FINISHED, LS_DONE
};
enum { LT_STATE, LT_ACTION, LT_REWARD, LT_NEXT, LT_TERMINATED, LT_TRUNCATED, LT_REASON };
enum { LR_FIXED, LR_EXPLORE, LR_EXPLOIT };
enum {
    LU_STEP, LU_STATE, LU_ACTION, LU_OLD, LU_TARGET, LU_ERROR, LU_ALPHA,
    LU_NEW, LU_COUNT_BEFORE, LU_COUNT_AFTER, LU_NEXT_VALUE, LU_BOOTSTRAPPED
};
enum { LTR_STATE, LTR_ACTION, LTR_REWARD, LTR_NEXT, LTR_TERMINATED, LTR_TRUNCATED, LTR_RETURN, LTR_ELIGIBLE };
int rl_learning_reset(int algorithm, uint32_t seed, uint32_t episodes, uint32_t horizon,
                      int start, int quarter, double gamma, double alpha, double epsilon);
int rl_learning_step(void);
int rl_learning_run(int algorithm, uint32_t seed, uint32_t episodes, uint32_t horizon,
                    int start, int quarter, double gamma, double alpha, double epsilon);
uint32_t rl_learning_stat(int field);
uint32_t rl_learning_episode_seed(void);
int rl_learning_transition(int field);
double rl_learning_value(int state);
uint32_t rl_learning_count(int state);
double rl_learning_q(int state, int action);
uint32_t rl_learning_q_count(int state, int action);
int rl_learning_policy(int state);
uint32_t rl_learning_update_count(void);
double rl_learning_update(uint32_t i, int field);
uint32_t rl_learning_trajectory_count(void);
double rl_learning_trajectory(uint32_t i, int field);
double rl_learning_oracle(int state);
double rl_learning_mae(void);

/* Dedicated immutable fitted control policy; eval-local observations only. */
enum { MDP_FIT_LEARNED, MDP_FIT_SERVE, MDP_FIT_HARVEST_SERVE };
int rl_control_fit(int mode, uint32_t seed, uint32_t episodes, uint32_t horizon,
                   int start, int quarter, double gamma, double epsilon);
double rl_control_fit_q(int state, int action);
uint32_t rl_control_fit_count(int state, int action);
int rl_control_fit_policy(int state);
int rl_control_eval_episode(uint32_t seed, uint32_t horizon, int start);
double rl_control_eval_stat(int field); /* 0 steps,1 total reward,2 discounted return,3 terminated,4 truncated */

double *rl_mdp_metrics_ptr(void);
int rl_mdp_summarize(uint32_t count);
double rl_mdp_summary(int field); /* 0 mean,1 min,2 max */
#endif
