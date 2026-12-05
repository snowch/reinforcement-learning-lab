#ifndef STUDY_H
#define STUDY_H
#include <stdint.h>

enum { MANUAL, FIXED, RANDOM, LEARNER, CODE };
enum { RL_OK, RL_CONFIG, RL_ACTION, RL_DONE, RL_SOURCE_LENGTH, RL_SYNTAX, RL_DEPTH, RL_NUMBER, RL_DIVIDE, RL_MODULO, RL_CODE_ACTION };
#define RL_SOURCE_MAX 256u
#define RL_HORIZON_MAX 100u

int rl_reset(uint32_t seed, uint32_t horizon);
int rl_step(int mode, int manual_action);
char *rl_source_ptr(void);
int rl_prepare_source(uint32_t length);
uint32_t rl_error_at(void);
uint32_t rl_steps(void);
int rl_last_reward(void);
int rl_last_action(void);
uint32_t rl_count(int action);
double rl_mean(int action);
uint32_t rl_total_reward(void);
int rl_truncated(void);
#endif
