#ifndef CONTROL_H
#define CONTROL_H
#include "study.h"

/* Detour route: Depot 0, Junction 1, Sheltered detour 2, Goal 3. */
int detour_allowed(int state, int action);
void detour_transition(int quarter, int state, int action, uint32_t draw, int *next, int *reward);
int rl_reset_detour(uint32_t seed, uint32_t horizon, int quarter);
int rl_detour_crossed(void);
int rl_detour_mask(int action);

/* Same bounded arithmetic interpreter as study-v1, different variable scope. */
int rl_q_prepare_source(uint32_t length);
int rl_q_eval(double q, double reward, double alpha, double gamma, double next_max,
              double next_policy, int terminated, int truncated);
double rl_q_result(void);

enum { TAB_SARSA, TAB_Q_LEARNING };
enum { TAB_EPISODE, TAB_STEP, TAB_STATE, TAB_COMPLETED, TAB_TRUNCATED, TAB_DECISIONS, TAB_FINISHED, TAB_DONE };
enum { TT_STATE, TT_ACTION, TT_REWARD, TT_NEXT, TT_TERMINATED, TT_TRUNCATED, TT_REASON, TT_NEXT_ACTION, TT_NEXT_REASON };
enum { TU_Q, TU_ALPHA, TU_GAMMA, TU_REWARD, TU_NEXT_POLICY, TU_NEXT_MAX, TU_TARGET,
       TU_ERROR, TU_REFERENCE, TU_VALUE, TU_COUNT_BEFORE, TU_COUNT_AFTER };
enum { TC_EPISODE, TC_SEED, TC_DECISIONS, TC_STEPS, TC_REWARD, TC_DISCOUNT, TC_TERM, TC_TRUNC };
enum { TAB_FIT_LEARNED, TAB_FIT_FORWARD, TAB_FIT_DETOUR };
int rl_tabular_reset(int algorithm, uint32_t seed, uint32_t episodes, uint32_t horizon,
                     int quarter, double gamma, double alpha, double epsilon);
int rl_tabular_step(void);
int rl_tabular_run(int algorithm, uint32_t seed, uint32_t episodes, uint32_t horizon,
                   int quarter, double gamma, double alpha, double epsilon);
uint32_t rl_tabular_stat(int field);
uint32_t rl_tabular_episode_seed(void);
int rl_tabular_transition(int field);
double rl_tabular_update(int field);
double rl_tabular_next_q(int action);
double rl_tabular_q(int state, int action);
uint32_t rl_tabular_count(int state, int action);
int rl_tabular_policy(int state);
uint32_t rl_tabular_curve_count(void);
double rl_tabular_curve(uint32_t index, int field);
int rl_tabular_fit(int mode, int algorithm, uint32_t seed, uint32_t episodes, uint32_t horizon,
                   int quarter, double gamma, double alpha, double epsilon);
double rl_tabular_fit_q(int state, int action);
uint32_t rl_tabular_fit_count(int state, int action);
int rl_tabular_fit_policy(int state);
int rl_tabular_eval(uint32_t seed, uint32_t horizon, int quarter);
double rl_tabular_eval_stat(int field); /* 0 steps 1 reward 2 discount 3 term 4 trunc */

/* Moisture-token model. No physical equipment or health recommendation. */
enum { ROOM_PROXY, ROOM_SPARSE, ROOM_DENSE, ROOM_SHAPED };
enum { ROOM_MOISTURE, ROOM_ENERGY, ROOM_TIME, ROOM_ACTION, ROOM_TERMINATED, ROOM_TRUNCATED,
       ROOM_BEFORE_MOISTURE, ROOM_IN_BAND, ROOM_LOW_VIOLATION, ROOM_BAND_STEPS, ROOM_ENERGY_USED,
       ROOM_LOW_VIOLATIONS };
enum { ROOM_REWARD, ROOM_TOTAL, ROOM_BASE, ROOM_PENALTY, ROOM_SHAPING, ROOM_PHI_BEFORE, ROOM_PHI_AFTER };
int rl_room_reset(uint32_t seed, uint32_t horizon, int moisture, int energy, int coarse,
                  int guard, int reward_mode, double penalty, double gamma);
int rl_room_step(int mode, int manual_action);
int rl_room_stat(int field);
double rl_room_metric(int field);
int rl_room_mask(int action);
uint32_t rl_room_count(int action);
double rl_room_mean(int action);

/* Extended real-valued returns for the two new explicitly identified models. */
double *rl_real_rewards_ptr(void);
int rl_real_returns(uint32_t count, double gamma);
double rl_real_return_weight(uint32_t index);
double rl_real_return_term(uint32_t index);
double rl_real_return_total(int discounted);
#endif
