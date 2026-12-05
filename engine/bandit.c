#include "bandit.h"

/* MurmurHash3 fmix32 integer formula, credited in README. */
uint32_t bandit_mix32(uint32_t x) {
    x ^= x >> 16;
    x *= UINT32_C(0x85ebca6b);
    x ^= x >> 13;
    x *= UINT32_C(0xc2b2ae35);
    x ^= x >> 16;
    return x;
}
uint32_t bandit_draw(uint32_t *state) {
    *state += UINT32_C(0x9e3779b9);
    return bandit_mix32(*state);
}
int bandit_reward_quarters(int env, int drift, uint32_t completed, int action) {
    /* Regime depends on the model's clock only, not previous actions. */
    int better = env == BANDIT_STUDY || (env == BANDIT_DEVICE && drift && completed >= 20);
    return action == better ? 3 : 1;
}

/* The UCB argument has a small, explicit domain: 2 <= t <= 100 and
 * 1 <= count <= t. Natural log via range reduction and atanh series.
 * For reduced x in [1,2), |y| <= 1/3; 16 terms suffice for double precision
 * at this scale. No host math functions or external runtime are needed. */
static double positive_log(double x) {
    int shifts = 0;
    while (x >= 2.0) { x *= 0.5; shifts++; }
    double y = (x - 1.0) / (x + 1.0);
    double y2 = y * y, term = y, sum = 0.0;
    for (int k = 1; k <= 31; k += 2) {
        sum += term / k;
        term *= y2;
    }
    return 2.0 * sum + shifts * 0.6931471805599453094;
}
static double bounded_sqrt(double x) {
    if (x == 0.0) return 0.0;
    double estimate = x > 1.0 ? x : 1.0;
    /* Positive UCB and binary SD arguments are bounded away from zero
       (except exact zero) for <=100 observations; 16 fixed iterations. */
    for (int i = 0; i < 16; i++) estimate = 0.5 * (estimate + x / estimate);
    return estimate;
}
static double bonus(uint32_t count, uint32_t completed) {
    return bounded_sqrt(2.0 * positive_log(completed) / count);
}
double bandit_ucb_score(uint32_t count, uint32_t successes, uint32_t completed) {
    if (!count || completed < 2 || completed > RL_HORIZON_MAX ||
        count > completed || successes > count) return -1.0;
    return (double)successes / count + bonus(count, completed);
}
double bandit_sample_sd(uint32_t count, uint32_t successes) {
    if (count < 2 || count > RL_HORIZON_MAX || successes > count) return -1.0;
    double mean = (double)successes / count;
    return bounded_sqrt((double)count / (count - 1u) * mean * (1.0 - mean));
}
int bandit_mode(int mode) {
    return mode == MANUAL || mode == FIXED || (mode >= UNIFORM && mode <= UCB);
}
int bandit_automatic(int mode) { return bandit_mode(mode) && mode != MANUAL; }

int bandit_choose(BanditChoice *choice, int mode, int manual_action,
                  const uint32_t counts[2], const int32_t sums[2],
                  double epsilon, double branch, int uniform_action) {
    if (!bandit_mode(mode) || !(epsilon >= 0 && epsilon <= 1) ||
        !(branch >= 0 && branch < 1) || (uniform_action != 0 && uniform_action != 1))
        return RL_CONFIG;
    if (mode == MANUAL && manual_action != 0 && manual_action != 1) return RL_ACTION;
    if (counts[0] > RL_HORIZON_MAX || counts[1] > RL_HORIZON_MAX ||
        counts[0] + counts[1] >= RL_HORIZON_MAX ||
        sums[0] < 0 || sums[1] < 0 ||
        (uint32_t)sums[0] > counts[0] || (uint32_t)sums[1] > counts[1])
        return RL_CONFIG;

    choice->action = 0;
    choice->reason = B_NONE;
    double means[2];
    for (int i = 0; i < 2; i++) {
        means[i] = counts[i] ? (double)sums[i] / counts[i] : 0.0;
        choice->estimates[i] = choice->bonuses[i] = choice->scores[i] = -1.0;
    }
    switch (mode) {
        case MANUAL:
            choice->action = manual_action;
            choice->reason = B_MANUAL;
            break;
        case FIXED:
            choice->reason = B_FIXED; /* Action zero. */
            break;
        case UNIFORM:
            choice->action = uniform_action;
            choice->reason = B_UNIFORM;
            break;
        case GREEDY:
        case EPSILON:
            for (int i = 0; i < 2; i++)
                choice->scores[i] = choice->estimates[i] = means[i];
            choice->action = means[1] > means[0] ? 1 : 0; /* Tie: arm zero. */
            choice->reason = B_GREEDY;
            if (mode == EPSILON) {
                if (branch < epsilon) {
                    choice->action = uniform_action; /* Includes greedy action. */
                    choice->reason = B_EPSILON_EXPLORE;
                } else choice->reason = B_EPSILON_EXPLOIT;
            }
            break;
        case OPTIMISTIC:
            for (int i = 0; i < 2; i++)
                choice->scores[i] = choice->estimates[i] = counts[i] ? means[i] : 1.1;
            choice->action = choice->scores[1] > choice->scores[0] ? 1 : 0;
            choice->reason = counts[choice->action] ? B_OPTIMISTIC_GREEDY : B_OPTIMISTIC_UNSEEN;
            break;
        case UCB:
            for (int i = 0; i < 2; i++)
                if (counts[i]) choice->estimates[i] = means[i];
            if (!counts[0] || !counts[1]) {
                choice->action = counts[0] ? 1 : 0; /* No division by zero. */
                choice->reason = B_UCB_UNSEEN;
                break;
            }
            for (int i = 0; i < 2; i++) {
                choice->bonuses[i] = bonus(counts[i], counts[0] + counts[1]);
                choice->scores[i] = means[i] + choice->bonuses[i];
            }
            choice->action = choice->scores[1] > choice->scores[0] ? 1 : 0;
            choice->reason = B_UCB_SCORE;
            break;
        default: return RL_CONFIG;
    }
    return RL_OK;
}
