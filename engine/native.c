/* Small native harness for reproducible fixtures; same engine source as WASM. */
#include "study.h"
#include "bandit.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <errno.h>

static int unsigned_arg(const char *arg, uint32_t *value) {
    char *end;
    errno = 0;
    if (!arg[0] || arg[0] == '-') return 0;
    unsigned long long n = strtoull(arg, &end, 10);
    if (errno || *end || n > UINT32_MAX) return 0;
    *value = (uint32_t)n;
    return 1;
}
static const char *boolean(int value) { return value ? "true" : "false"; }
static const char *bandit_reasons[] = {"", "manual", "fixed", "uniform", "greedy",
    "epsilon-explore", "epsilon-exploit", "optimistic-unseen", "optimistic-greedy",
    "ucb-unseen", "ucb-score", "cold-start"};
static const char *context_scopes[] = {"none", "pooled", "context"};
static void nullable_number(double n) {
    if (n < 0) fputs("null", stdout);
    else printf("%.17g", n);
}
static void nullable_pair(double (*getter)(int)) {
    putchar('[');
    nullable_number(getter(0));
    putchar(',');
    nullable_number(getter(1));
    putchar(']');
}
static void count_matrix(uint32_t (*getter)(int,int)) {
    printf("[[%u,%u],[%u,%u]]", getter(0,0), getter(0,1), getter(1,0), getter(1,1));
}
static void sum_matrix(int32_t (*getter)(int,int)) {
    printf("[[%d,%d],[%d,%d]]", getter(0,0), getter(0,1), getter(1,0), getter(1,1));
}
static void nullable_matrix(double (*getter)(int,int)) {
    putchar('[');
    for (int c = 0; c < 2; ++c) {
        if (c) putchar(',');
        putchar('[');
        nullable_number(getter(c,0));
        putchar(',');
        nullable_number(getter(c,1));
        putchar(']');
    }
    putchar(']');
}
static void snapshot(int env, int previous_context) {
    printf("{\"steps\":%u,\"action\":%d,\"lastReward\":%d,\"counts\":[%u,%u],\"means\":[",
           rl_steps(), rl_last_action(), rl_last_reward(), rl_count(0), rl_count(1));
    for (int a = 0; a < 2; a++) {
        if (a) putchar(',');
        if (env >= BANDIT_STUDY && !rl_count(a)) fputs("null", stdout);
        else printf("%.17g", rl_mean(a));
    }
    printf("],\"totalReward\":%d,\"truncated\":%s", rl_total_reward(), boolean(rl_truncated()));
    if (env >= BANDIT_STUDY) {
        const char *mask = boolean(!rl_truncated());
        printf(",\"terminated\":false,\"actionMask\":[%s,%s],\"sampleSD\":", mask, mask);
        nullable_pair(rl_bandit_sd);
        if (env == CONTEXT_STUDY) {
            fputs(",\"context\":", stdout);
            nullable_number(rl_context_current());
            fputs(",\"contextCounts\":", stdout);
            count_matrix(rl_context_count);
            fputs(",\"contextMeans\":", stdout);
            nullable_matrix(rl_context_mean);
            fputs(",\"contextSD\":", stdout);
            nullable_matrix(rl_context_sd);
        }
        if (rl_steps()) {
            printf(",\"info\":{\"decisionReason\":\"%s\",\"selectionEstimates\":",
                   bandit_reasons[rl_bandit_reason()]);
            nullable_pair(rl_bandit_estimate);
            fputs(",\"ucbBonuses\":", stdout);
            nullable_pair(rl_bandit_bonus);
            fputs(",\"selectionScores\":", stdout);
            nullable_pair(rl_bandit_score);
            printf(",\"oracle\":{\"probabilities\":[%.17g,%.17g],\"regretIncrement\":%.17g,"
                   "\"cumulativeRegret\":%.17g",
                   rl_bandit_probability(0), rl_bandit_probability(1), rl_bandit_increment_half() / 2.0,
                   rl_bandit_regret_half() / 2.0);
            if (env == CONTEXT_STUDY)
                printf(",\"context\":%d},\"selectionScope\":\"%s\"}", previous_context,
                       context_scopes[rl_context_scope()]);
            else printf(",\"regime\":\"%s\"}}", rl_bandit_changed() ? "changed" : "initial");
        }
    } else if (env != STUDY) {
        const char *mask = boolean(!rl_terminated() && !rl_truncated());
        printf(",\"terminated\":%s,\"actionMask\":[%s,%s]", boolean(rl_terminated()), mask, mask);
        if (env == DELIVERY)
            printf(",\"state\":{\"position\":%d},\"info\":{\"delivered\":%s,\"blocked\":%s}",
                   rl_position(), boolean(rl_terminated()), boolean(rl_blocked()));
        else
            printf(",\"state\":{\"energy\":%d,\"slot\":%u},"
                   "\"info\":{\"sent\":%s,\"energyUsed\":%d,\"charged\":%d}",
                   rl_energy(), rl_slot(), boolean(rl_sent()), rl_energy_used(), rl_charged());
    }
    puts("}");
}
static int returns_cli(const char *gamma_arg, const char *rewards) {
    char *end;
    errno = 0;
    double gamma = strtod(gamma_arg, &end);
    if (errno || end == gamma_arg || *end) return RL_MATH_INPUT;
    uint32_t count = 0;
    int32_t *values = rl_values_ptr();
    for (;;) {
        if (count == RL_HORIZON_MAX) return RL_MATH_INPUT;
        errno = 0;
        long n = strtol(rewards, &end, 10);
        if (errno || end == rewards || n < -1 || n > 5) return RL_MATH_INPUT;
        values[count++] = (int32_t)n;
        if (!*end) break;
        if (*end != ',') return RL_MATH_INPUT;
        rewards = end + 1;
    }
    int rc = rl_calculate_returns(count, gamma);
    if (rc) return rc;
    printf("{\"gamma\":%.17g,\"terms\":[", gamma);
    for (uint32_t i = 0; i < count; ++i)
        printf("%s{\"index\":%u,\"reward\":%d,\"weight\":%.17g,\"contribution\":%.17g}",
               i ? "," : "", i, values[i], rl_term_weight(i), rl_term_contribution(i));
    printf("],\"total\":%.17g,\"undiscountedTotal\":%d}\n", rl_discounted_total(), rl_undiscounted_total());
    return 0;
}
static int repeat_cli(char **argv) {
    uint32_t env, base, limit, mode, trials;
    if (!unsigned_arg(argv[2], &env) || !unsigned_arg(argv[3], &base) ||
        !unsigned_arg(argv[4], &limit) || !unsigned_arg(argv[5], &mode) ||
        !unsigned_arg(argv[6], &trials) || env > BATTERY ||
        (mode != FIXED && mode != RANDOM) || trials < 2 || trials > RL_HORIZON_MAX)
        return RL_CONFIG;
    int32_t *values = rl_values_ptr();
    for (uint32_t i = 0; i < trials; ++i) {
        uint32_t seed = rl_repeat_seed(base, i);
        int rc = rl_repeat_trial((int)env, seed, limit, (int)mode);
        if (rc) return rc;
        values[i] = rl_total_reward();
        printf("{\"seed\":%u,\"totalReward\":%d,\"steps\":%u,\"terminated\":%s,\"truncated\":%s}\n",
               seed, values[i], rl_steps(), boolean(rl_terminated()), boolean(rl_truncated()));
    }
    int rc = rl_summarize(trials);
    if (rc) return rc;
    printf("{\"n\":%u,\"mean\":%.17g,\"min\":%d,\"max\":%d}\n",
           trials, rl_summary_mean(), rl_summary_min(), rl_summary_max());
    return 0;
}

static int bandit_args(char **argv, uint32_t *env, uint32_t *seed, uint32_t *limit,
                       uint32_t *mode, uint32_t *drift, double *epsilon) {
    if (!unsigned_arg(argv[2], env) || (*env != BANDIT_STUDY && *env != BANDIT_DEVICE) ||
        !unsigned_arg(argv[3], seed) || !unsigned_arg(argv[4], limit) ||
        !unsigned_arg(argv[5], mode) || *mode > UCB || !bandit_mode((int)*mode) ||
        !unsigned_arg(argv[6], drift) || *drift > 1) return 0;
    char *end;
    errno = 0;
    *epsilon = strtod(argv[7], &end);
    return !errno && end != argv[7] && !*end && *epsilon >= 0 && *epsilon <= 1;
}
static int bandit_cli(char **argv) {
    uint32_t env, seed, horizon, mode, drift;
    double epsilon;
    if (!bandit_args(argv, &env, &seed, &horizon, &mode, &drift, &epsilon)) return RL_CONFIG;
    int rc = rl_reset_bandit(seed, horizon, (int)env, (int)drift, epsilon);
    if (rc) return rc;
    size_t action_count = strlen(argv[8]);
    if (mode == MANUAL) {
        if (!action_count || action_count > horizon) return RL_ACTION;
        for (size_t i = 0; i < action_count; ++i)
            if (argv[8][i] != '0' && argv[8][i] != '1') return RL_ACTION;
    }
    snapshot((int)env, -1);
    for (uint32_t i = 0; !rl_truncated(); ++i) {
        if (mode == MANUAL && i >= action_count) break;
        int action = mode == MANUAL ? argv[8][i] - '0' : 0;
        if ((rc = rl_step((int)mode, action))) return rc;
        snapshot((int)env, -1);
    }
    return 0;
}
static int repeat_bandit_cli(char **argv) {
    uint32_t env, base, horizon, mode, drift, trials;
    double epsilon;
    if (!bandit_args(argv, &env, &base, &horizon, &mode, &drift, &epsilon) ||
        !bandit_automatic((int)mode) || !unsigned_arg(argv[8], &trials) ||
        trials < 2 || trials > RL_HORIZON_MAX) return RL_CONFIG;
    int32_t regret_halves[RL_HORIZON_MAX];
    int32_t *values = rl_values_ptr();
    for (uint32_t i = 0; i < trials; ++i) {
        uint32_t seed = rl_repeat_seed(base, i);
        int rc = rl_repeat_bandit((int)env, seed, horizon, (int)mode, (int)drift, epsilon);
        if (rc) return rc;
        values[i] = rl_total_reward();
        regret_halves[i] = (int32_t)rl_bandit_regret_half();
        uint32_t first0 = rl_bandit_first20_count(0), first1 = rl_bandit_first20_count(1);
        int32_t firstReward = rl_bandit_first20_reward();
        printf("{\"seed\":%u,\"totalReward\":%d,\"steps\":%u,\"terminated\":false,\"truncated\":true,"
               "\"regret\":%.17g,\"counts\":[%u,%u],\"first20Counts\":[%u,%u],\"laterCounts\":[%u,%u],"
               "\"first20Reward\":%d,\"laterReward\":%d}\n",
               seed, values[i], rl_steps(), regret_halves[i] / 2.0, rl_count(0), rl_count(1),
               first0, first1, rl_count(0) - first0, rl_count(1) - first1,
               firstReward, values[i] - firstReward);
    }
    int rc = rl_summarize(trials);
    if (rc) return rc;
    printf("{\"n\":%u,\"mean\":%.17g,\"min\":%d,\"max\":%d,",
           trials, rl_summary_mean(), rl_summary_min(), rl_summary_max());
    memcpy(values, regret_halves, trials * sizeof(values[0]));
    rc = rl_summarize(trials);
    if (rc) return rc;
    printf("\"regret\":{\"mean\":%.17g,\"min\":%.17g,\"max\":%.17g}}\n",
           rl_summary_mean() / 2.0, rl_summary_min() / 2.0, rl_summary_max() / 2.0);
    return 0;
}
static int context_args(char **argv, uint32_t *seed, uint32_t *horizon, uint32_t *mode, double *epsilon) {
    if (!unsigned_arg(argv[2], seed) || !unsigned_arg(argv[3], horizon) ||
        !unsigned_arg(argv[4], mode) || *mode > CONTEXTUAL_EPSILON || !context_mode((int)*mode)) return 0;
    char *end;
    errno = 0;
    *epsilon = strtod(argv[5], &end);
    return !errno && end != argv[5] && !*end && *epsilon >= 0 && *epsilon <= 1;
}
static int context_cli(char **argv) {
    uint32_t seed, horizon, mode;
    double epsilon;
    if (!context_args(argv, &seed, &horizon, &mode, &epsilon)) return RL_CONFIG;
    int rc = rl_reset_context(seed, horizon, epsilon);
    if (rc) return rc;
    size_t count = strlen(argv[6]);
    if (mode == MANUAL) {
        if (!count || count > horizon) return RL_ACTION;
        for (size_t i = 0; i < count; ++i)
            if (argv[6][i] != '0' && argv[6][i] != '1') return RL_ACTION;
    }
    snapshot(CONTEXT_STUDY, -1);
    for (uint32_t i = 0; !rl_truncated(); ++i) {
        if (mode == MANUAL && i >= count) break;
        int before = rl_context_current();
        int action = mode == MANUAL ? argv[6][i] - '0' : 0;
        if ((rc = rl_step((int)mode, action))) return rc;
        snapshot(CONTEXT_STUDY, before);
    }
    return 0;
}
static void policy_actions(int mode) {
    if (mode == UNIFORM) fputs("null", stdout);
    else printf("[%d,%d]", rl_context_fit_action(0), rl_context_fit_action(1));
}
static int compare_context_cli(char **argv, int evaluation) {
    uint32_t seed, horizon, mode, trials, eval_base = 0, eval_horizon = 0;
    double epsilon;
    if (!context_args(argv, &seed, &horizon, &mode, &epsilon) || !context_automatic((int)mode) ||
        !unsigned_arg(argv[evaluation ? 8 : 6], &trials) || trials < 2 || trials > RL_HORIZON_MAX ||
        (evaluation && (!unsigned_arg(argv[6], &eval_base) || !unsigned_arg(argv[7], &eval_horizon) ||
                        !eval_horizon || eval_horizon > RL_HORIZON_MAX || eval_base == seed))) return RL_CONFIG;
    if (evaluation) {
        /* Check the full held-out list before fitting. */
        for (uint32_t i = 0; i < trials; ++i)
            if (rl_repeat_seed(eval_base, i) == seed) return RL_CONFIG;
        int rc = rl_context_fit(seed, horizon, (int)mode, epsilon);
        if (rc) return rc;
        fputs("{\"training\":", stdout);
        if (mode == FIXED || mode == UNIFORM) fputs("null", stdout);
        else {
            printf("{\"seed\":%u,\"steps\":%u,\"totalReward\":%d,\"regret\":%.17g,\"contextCounts\":",
                   seed, rl_steps(), rl_total_reward(), rl_bandit_regret_half() / 2.0);
            count_matrix(rl_context_fit_count);
            fputs(",\"contextRewardSums\":", stdout);
            sum_matrix(rl_context_fit_sum);
            fputs(",\"policyActions\":", stdout);
            policy_actions((int)mode);
            putchar('}');
        }
        fputs(",\"policyActions\":", stdout);
        policy_actions((int)mode);
        fputs(",\"holdoutSeeds\":[", stdout);
        for (uint32_t i = 0; i < trials; ++i) printf("%s%u", i ? "," : "", rl_repeat_seed(eval_base, i));
        puts("]}");
    }
    int32_t regret_halves[RL_HORIZON_MAX];
    int32_t *values = rl_values_ptr();
    for (uint32_t i = 0; i < trials; ++i) {
        uint32_t trial_seed = rl_repeat_seed(evaluation ? eval_base : seed, i);
        int rc = evaluation ? rl_context_eval_trial(trial_seed, eval_horizon) :
            rl_repeat_context(trial_seed, horizon, (int)mode, epsilon);
        if (rc) return rc;
        values[i] = rl_total_reward();
        regret_halves[i] = (int32_t)rl_bandit_regret_half();
        printf("{\"seed\":%u,\"totalReward\":%d,\"steps\":%u,\"terminated\":%s,\"truncated\":%s,"
               "\"regret\":%.17g,\"counts\":[%u,%u],\"contextCounts\":",
               trial_seed, values[i], rl_steps(), boolean(rl_terminated()), boolean(rl_truncated()),
               regret_halves[i] / 2.0, rl_count(0), rl_count(1));
        count_matrix(rl_context_count);
        fputs(",\"contextRewardSums\":", stdout);
        sum_matrix(rl_context_sum);
        puts("}");
    }
    int rc = rl_summarize(trials);
    if (rc) return rc;
    printf("{\"n\":%u,\"mean\":%.17g,\"min\":%d,\"max\":%d,",
           trials, rl_summary_mean(), rl_summary_min(), rl_summary_max());
    memcpy(values, regret_halves, trials * sizeof(values[0]));
    rc = rl_summarize(trials);
    if (rc) return rc;
    printf("\"regret\":{\"mean\":%.17g,\"min\":%.17g,\"max\":%.17g}}\n",
           rl_summary_mean() / 2.0, rl_summary_min() / 2.0, rl_summary_max() / 2.0);
    return 0;
}
static int ucb_cli(char **argv) {
    uint32_t n, successes, t;
    if (!unsigned_arg(argv[2], &n) || !unsigned_arg(argv[3], &successes) || !unsigned_arg(argv[4], &t))
        return RL_CONFIG;
    double score = rl_bandit_ucb_score(n, successes, t);
    if (score < 0) return RL_CONFIG;
    printf("%.17g\n", score);
    return RL_OK;
}

int main(int argc, char **argv) {
    if (argc == 7 && !strcmp(argv[1], "--context")) return context_cli(argv);
    if (argc == 7 && !strcmp(argv[1], "--repeat-context")) return compare_context_cli(argv, 0);
    if (argc == 9 && !strcmp(argv[1], "--evaluate-context")) return compare_context_cli(argv, 1);
    if (argc == 9 && !strcmp(argv[1], "--bandit")) return bandit_cli(argv);
    if (argc == 9 && !strcmp(argv[1], "--repeat-bandit")) return repeat_bandit_cli(argv);
    if (argc == 5 && !strcmp(argv[1], "--ucb")) return ucb_cli(argv);
    if (argc == 4 && !strcmp(argv[1], "--returns")) return returns_cli(argv[2], argv[3]);
    if (argc == 7 && !strcmp(argv[1], "--repeat")) return repeat_cli(argv);
    uint32_t seed, horizon, mode, env = STUDY;
    if ((argc != 5 && argc != 6) || !unsigned_arg(argv[1], &seed) ||
        !unsigned_arg(argv[2], &horizon) || !unsigned_arg(argv[3], &mode) || mode > CODE ||
        (argc == 6 && (!unsigned_arg(argv[5], &env) || env > BATTERY))) {
        fputs("Usage: study SEED HORIZON MODE SOURCE_OR_MANUAL_ACTIONS [ENV]\n"
              "Or: study --returns GAMMA REWARD_CSV\n"
              "Or: study --repeat ENV BASE_SEED HORIZON MODE TRIALS\n"
              "Or: study --bandit ENV SEED HORIZON MODE DRIFT EPSILON ACTIONS\n"
              "Or: study --repeat-bandit ENV BASE_SEED HORIZON MODE DRIFT EPSILON TRIALS\n"
              "Or: study --context SEED HORIZON MODE EPSILON ACTIONS\n"
              "Or: study --repeat-context BASE_SEED HORIZON MODE EPSILON TRIALS\n"
              "Or: study --evaluate-context TRAIN_SEED TRAIN_HORIZON MODE EPSILON EVAL_BASE EVAL_HORIZON TRIALS\n"
              "Or: study --ucb COUNT SUCCESSES COMPLETED\n", stderr);
        return 2;
    }
    int rc = rl_reset_env(seed, horizon, (int)env);
    if (rc) return rc;
    if (mode == CODE) {
        size_t length = strlen(argv[4]);
        if (!length || length > RL_SOURCE_MAX) return RL_SOURCE_LENGTH;
        memcpy(rl_source_ptr(), argv[4], length);
        if ((rc = rl_prepare_source((uint32_t)length))) return rc;
    }
    size_t action_count = strlen(argv[4]);
    if (mode == MANUAL) {
        if (!action_count || action_count > horizon) return RL_ACTION;
        for (size_t i = 0; i < action_count; ++i)
            if (argv[4][i] != '0' && argv[4][i] != '1') return RL_ACTION;
    }
    snapshot((int)env, -1);
    for (uint32_t i = 0; !rl_terminated() && !rl_truncated(); ++i) {
        if (mode == MANUAL && i >= action_count) break; /* Recorded partial trajectory. */
        int a = mode == MANUAL ? argv[4][i] - '0' : 0;
        if ((rc = rl_step((int)mode, a))) return rc;
        snapshot((int)env, -1);
    }
    return 0;
}
