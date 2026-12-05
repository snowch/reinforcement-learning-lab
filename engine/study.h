#ifndef STUDY_H
#define STUDY_H
#include <stdint.h>

enum { MANUAL, FIXED, RANDOM, LEARNER, CODE, UNIFORM, GREEDY, EPSILON, OPTIMISTIC, UCB, POOLED_EPSILON, CONTEXTUAL_EPSILON, HARVEST_SERVE, FIXED_DETOUR, ROOM_AGGRESSIVE, ROOM_THRESHOLD, ROOM_WAIT };
enum { STUDY, DELIVERY, BATTERY, BANDIT_STUDY, BANDIT_DEVICE, CONTEXT_STUDY, ENERGY_MDP, DETOUR_ROUTE };
enum { RL_OK, RL_CONFIG, RL_ACTION, RL_DONE, RL_SOURCE_LENGTH, RL_SYNTAX, RL_DEPTH, RL_NUMBER, RL_DIVIDE, RL_MODULO, RL_CODE_ACTION, RL_MATH_INPUT, RL_Q_OUTPUT };
#define RL_SOURCE_MAX 256u
#define RL_HORIZON_MAX 100u

int rl_reset(uint32_t seed, uint32_t horizon);
int rl_reset_env(uint32_t seed, uint32_t horizon, int environment);
int rl_reset_bandit(uint32_t seed, uint32_t horizon, int environment, int drift, double epsilon);
int rl_reset_context(uint32_t seed, uint32_t horizon, double epsilon);
int rl_reset_energy(uint32_t seed, uint32_t horizon, int start, int quarter);
int rl_energy_harvested(void);
int rl_step(int mode, int manual_action);
char *rl_source_ptr(void);
int rl_prepare_source(uint32_t length);
uint32_t rl_error_at(void);
uint32_t rl_steps(void);
int rl_last_reward(void);
int rl_last_action(void);
uint32_t rl_count(int action);
double rl_mean(int action);
int32_t rl_total_reward(void);
int rl_terminated(void);
int rl_truncated(void);
int rl_position(void);
int rl_energy(void);
uint32_t rl_slot(void);
int rl_blocked(void);
int rl_sent(void);
int rl_energy_used(void);
int rl_charged(void);

/* Bandit traces: pre-action policy evidence, separate post-action oracle. */
int rl_bandit_reason(void);
double rl_bandit_estimate(int action);
double rl_bandit_bonus(int action);
double rl_bandit_score(int action);
double rl_bandit_sd(int action);
double rl_bandit_ucb_score(uint32_t count, uint32_t successes, uint32_t completed);
int rl_bandit_changed(void);
double rl_bandit_probability(int action);
uint32_t rl_bandit_regret_half(void);
uint32_t rl_bandit_increment_half(void);
uint32_t rl_bandit_first20_count(int action);
int32_t rl_bandit_first20_reward(void);

/* Contextual observations and descriptive cells. */
int rl_context_current(void);
int rl_context_scope(void);
uint32_t rl_context_count(int context, int action);
int32_t rl_context_sum(int context, int action);
double rl_context_mean(int context, int action);
double rl_context_sd(int context, int action);

/* Training and evaluation use separate active and frozen state. */
int rl_context_fit(uint32_t seed, uint32_t horizon, int mode, double epsilon);
int rl_context_eval_trial(uint32_t seed, uint32_t horizon);
uint32_t rl_context_fit_count(int context, int action);
int32_t rl_context_fit_sum(int context, int action);
int rl_context_fit_action(int context);


/* Bounded calculation APIs. Copy input values into rl_values_ptr(), then call
 * the appropriate operation before reading result getters. */
int32_t *rl_values_ptr(void);
int rl_calculate_returns(uint32_t count, double gamma);
double rl_term_weight(uint32_t index);
double rl_term_contribution(uint32_t index);
double rl_discounted_total(void);
int32_t rl_undiscounted_total(void);
uint32_t rl_repeat_seed(uint32_t base, uint32_t index);
int rl_repeat_trial(int environment, uint32_t seed, uint32_t horizon, int mode);
int rl_repeat_bandit(int environment, uint32_t seed, uint32_t horizon, int mode, int drift, double epsilon);
int rl_repeat_context(uint32_t seed, uint32_t horizon, int mode, double epsilon);
int rl_summarize(uint32_t count);
double rl_summary_mean(void);
int32_t rl_summary_min(void);
int32_t rl_summary_max(void);
#endif
