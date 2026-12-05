#ifndef BANDIT_H
#define BANDIT_H
#include "study.h"

/* Stateless policy decision. The selector receives only observed feedback,
 * bounded policy parameters and policy randomness, never model probabilities,
 * reward RNG or a future regime. A negative field means "not applicable". */
enum {
    B_NONE, B_MANUAL, B_FIXED, B_UNIFORM, B_GREEDY, B_EPSILON_EXPLORE,
    B_EPSILON_EXPLOIT, B_OPTIMISTIC_UNSEEN, B_OPTIMISTIC_GREEDY,
    B_UCB_UNSEEN, B_UCB_SCORE, B_CONTEXT_COLD_START
};
typedef struct {
    int action, reason;
    double estimates[2], bonuses[2], scores[2];
} BanditChoice;

int bandit_mode(int mode);
int bandit_automatic(int mode);
int bandit_choose(BanditChoice *choice, int mode, int manual_action,
                  const uint32_t counts[2], const int32_t sums[2],
                  double epsilon, double branch, int uniform_action);
int context_mode(int mode);
int context_automatic(int mode);
int context_choose(BanditChoice *choice, int mode, int manual_action,
                   const uint32_t counts[2], const int32_t sums[2],
                   double epsilon, double branch, int uniform_action);
int context_greedy_action(const uint32_t counts[2], const int32_t sums[2]);
int context_reward_quarters(int context, int action);
double bandit_ucb_score(uint32_t count, uint32_t successes, uint32_t completed);
double bandit_sample_sd(uint32_t count, uint32_t successes);

/* Model/environment helpers, not policy inputs. */
uint32_t bandit_mix32(uint32_t x);
uint32_t bandit_draw(uint32_t *state);
int bandit_reward_quarters(int env, int drift, uint32_t completed, int action);

#endif
