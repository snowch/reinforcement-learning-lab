/* Small native harness for reproducible fixtures; same engine source as WASM. */
#include "study.h"
#include "bandit.h"
#include "mdp.h"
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

/* Native replay for planning, learning and held-out evaluation. */
static int real_arg(const char *arg, double *value) {
    char *end;
    errno = 0;
    *value = strtod(arg, &end);
    return !errno && end != arg && !*end && *value >= -1000.0 && *value <= 1000.0;
}
static void number_vector(double (*getter)(int)) {
    printf("[%.17g,%.17g,%.17g]", getter(0), getter(1), getter(2));
}
static void policy_vector(int (*getter)(int)) {
    printf("[null,%d,%d]", getter(1), getter(2));
}
static void q_matrix(double (*getter)(int,int)) {
    printf("[[null,null],[%.17g,%.17g],[%.17g,%.17g]]", getter(1,0), getter(1,1), getter(2,0), getter(2,1));
}
static void q_count_matrix(uint32_t (*getter)(int,int)) {
    printf("[[null,null],[%u,%u],[%u,%u]]", getter(1,0), getter(1,1), getter(2,0), getter(2,1));
}
static void energy_snapshot(void) {
    printf("{\"steps\":%u,\"energy\":%d,\"action\":%d,\"reward\":%d,\"totalReward\":%d,"
           "\"terminated\":%s,\"truncated\":%s,\"harvested\":",
           rl_steps(), rl_energy(), rl_last_action(), rl_last_reward(), rl_total_reward(),
           boolean(rl_terminated()), boolean(rl_truncated()));
    if (rl_energy_harvested() < 0) fputs("null", stdout);
    else fputs(boolean(rl_energy_harvested()), stdout);
    puts("}");
}
static int energy_cli(char **argv) {
    uint32_t seed, horizon, start, quarter, mode;
    if (!unsigned_arg(argv[2], &seed) || !unsigned_arg(argv[3], &horizon) ||
        !unsigned_arg(argv[4], &start) || start > 2 || !unsigned_arg(argv[5], &quarter) || quarter > 4 ||
        !unsigned_arg(argv[6], &mode) || mode > HARVEST_SERVE ||
        (mode != MANUAL && mode != FIXED && mode != RANDOM && mode != HARVEST_SERVE)) return RL_CONFIG;
    if (mode == MANUAL) {
        size_t len = strlen(argv[7]);
        if (!len || len > horizon) return RL_ACTION;
        for (size_t i = 0; i < len; i++) if (argv[7][i] != '0' && argv[7][i] != '1') return RL_ACTION;
    }
    int rc = rl_reset_energy(seed, horizon, (int)start, (int)quarter);
    if (rc) return rc;
    energy_snapshot();
    uint32_t i = 0;
    while (!rl_terminated() && !rl_truncated()) {
        if (mode == MANUAL && i >= strlen(argv[7])) break;
        int action = mode == MANUAL ? argv[7][i] - '0' : 0;
        if ((rc = rl_step((int)mode, action))) return rc;
        energy_snapshot();
        i++;
    }
    return RL_OK;
}
static int plan_cli(char **argv) {
    uint32_t algorithm, quarter, initial1, initial2;
    double gamma;
    if (!unsigned_arg(argv[2], &algorithm) || algorithm > MDP_POLICY_ITERATION ||
        !unsigned_arg(argv[3], &quarter) || quarter > 4 || !real_arg(argv[4], &gamma) ||
        !unsigned_arg(argv[5], &initial1) || initial1 > 1 ||
        !unsigned_arg(argv[6], &initial2) || initial2 > 1) return RL_CONFIG;
    int rc = rl_plan_reset((int)algorithm, (int)quarter, gamma, (int)initial1, (int)initial2);
    if (rc) return rc;
    while (!rl_plan_converged() && !rl_plan_capped()) {
        if ((rc = rl_plan_step())) return rc;
        printf("{\"sweep\":%u", rl_plan_sweep());
        const char *tables[] = {"beforeValues", "backupValues", "afterValues"};
        for (int t = 0; t < 3; t++)
            printf(",\"%s\":[%.17g,%.17g,%.17g]", tables[t], rl_plan_value(t,0), rl_plan_value(t,1), rl_plan_value(t,2));
        fputs(",\"qValues\":", stdout);
        q_matrix(rl_plan_q);
        fputs(",\"policyBefore\":[null,", stdout);
        nullable_number(rl_plan_policy(1,1)); putchar(','); nullable_number(rl_plan_policy(1,2));
        printf("],\"policyAfter\":[null,%d,%d],\"residual\":%.17g,\"optimalityResidual\":%.17g,\"evaluationResidual\":",
               rl_plan_policy(0,1), rl_plan_policy(0,2), rl_plan_residual(0), rl_plan_residual(1));
        nullable_number(rl_plan_residual(2));
        printf(",\"converged\":%s,\"capped\":%s}\n", boolean(rl_plan_converged()), boolean(rl_plan_capped()));
    }
    return RL_OK;
}
static void learning_state_json(int algorithm) {
    fputs("{\"values\":", stdout); number_vector(rl_learning_value);
    printf(",\"valueCounts\":[%u,%u,%u],\"qValues\":", rl_learning_count(0), rl_learning_count(1), rl_learning_count(2));
    if (algorithm == MDP_MC_CONTROL) q_matrix(rl_learning_q); else fputs("[[null,null],[null,null],[null,null]]", stdout);
    fputs(",\"qCounts\":", stdout);
    if (algorithm == MDP_MC_CONTROL) q_count_matrix(rl_learning_q_count); else fputs("[[null,null],[null,null],[null,null]]", stdout);
    fputs(",\"policy\":", stdout); policy_vector(rl_learning_policy);
    printf(",\"episode\":%u,\"episodeStep\":%u,\"state\":%u,\"completed\":%u,\"truncated\":%u,"
           "\"decisions\":%u,\"episodesFinished\":%u,\"done\":%s}",
           rl_learning_stat(0), rl_learning_stat(1), rl_learning_stat(2),
           rl_learning_stat(3), rl_learning_stat(4), rl_learning_stat(5),
           rl_learning_stat(6), boolean(rl_learning_stat(7)));
}
static int learn_cli(char **argv) {
    uint32_t algorithm, seed, episodes, horizon, start, quarter;
    double gamma, alpha, epsilon;
    if (!unsigned_arg(argv[2], &algorithm) || algorithm > MDP_MC_CONTROL ||
        !unsigned_arg(argv[3], &seed) || !unsigned_arg(argv[4], &episodes) ||
        !unsigned_arg(argv[5], &horizon) || !unsigned_arg(argv[6], &start) || start > 2 ||
        !unsigned_arg(argv[7], &quarter) || quarter > 4 || !real_arg(argv[8], &gamma) ||
        !real_arg(argv[9], &alpha) || !real_arg(argv[10], &epsilon)) return RL_CONFIG;
    int rc = rl_learning_reset((int)algorithm, seed, episodes, horizon, (int)start, (int)quarter, gamma, alpha, epsilon);
    if (rc) return rc;
    fputs("{\"snapshot\":", stdout); learning_state_json((int)algorithm); puts("}");
    const char *reasons[] = {"fixed-policy", "epsilon-explore", "epsilon-exploit"};
    while (!rl_learning_stat(LS_DONE)) {
        if ((rc = rl_learning_step())) return rc;
        printf("{\"transition\":{\"episode\":%u,\"episodeSeed\":%u,\"step\":%u,\"state\":%d,"
               "\"action\":%d,\"reward\":%d,\"nextState\":%d,\"terminated\":%s,\"truncated\":%s,\"reason\":\"%s\"},\"updates\":[",
               rl_learning_stat(0), rl_learning_episode_seed(), rl_learning_stat(1),
               rl_learning_transition(0), rl_learning_transition(1), rl_learning_transition(2),
               rl_learning_transition(3), boolean(rl_learning_transition(4)), boolean(rl_learning_transition(5)),
               reasons[rl_learning_transition(6)]);
        const char *fields[] = {"step","state","action","oldValue","target","error","alpha","newValue",
                                "countBefore","countAfter","nextValue","bootstrapped"};
        for (uint32_t i = 0; i < rl_learning_update_count(); i++) {
            if (i) putchar(',');
            putchar('{');
            for (int f = 0; f < 12; f++) {
                if (f) putchar(',');
                printf("\"%s\":",fields[f]);
                double value = rl_learning_update(i,f);
                if (f == LU_ACTION || f == LU_NEXT_VALUE) nullable_number(value);
                else if (f == LU_BOOTSTRAPPED) fputs(boolean((int)value), stdout);
                else printf("%.17g", value);
            }
            putchar('}');
        }
        fputs("],\"snapshot\":", stdout); learning_state_json((int)algorithm);
        fputs(",\"trajectory\":",stdout);
        uint32_t count = rl_learning_trajectory_count();
        if (!count) fputs("null",stdout);
        else {
            putchar('[');
            for (uint32_t i = 0; i < count; i++) {
                if (i) putchar(',');
                printf("{\"step\":%u,\"state\":%.17g,\"action\":%.17g,\"reward\":%.17g,\"nextState\":%.17g,"
                       "\"terminated\":%s,\"truncated\":%s,\"returnToGo\":",
                       i+1,rl_learning_trajectory(i,0),rl_learning_trajectory(i,1),rl_learning_trajectory(i,2),
                       rl_learning_trajectory(i,3),boolean((int)rl_learning_trajectory(i,4)),boolean((int)rl_learning_trajectory(i,5)));
                nullable_number(rl_learning_trajectory(i,6));
                printf(",\"eligible\":%s}",boolean((int)rl_learning_trajectory(i,7)));
            }
            putchar(']');
        }
        fputs(",\"oracle\":",stdout);
        if (algorithm == MDP_MC_CONTROL) fputs("null",stdout);
        else {
            fputs("{\"values\":",stdout); number_vector(rl_learning_oracle);
            printf(",\"mae\":%.17g}",rl_learning_mae());
        }
        puts("}");
    }
    return RL_OK;
}
static int control_eval_cli(char **argv) {
    uint32_t mode, train_seed, train_episodes, train_horizon, start, quarter, eval_base, eval_episodes, eval_horizon, eval_start;
    double gamma, epsilon;
    if (!unsigned_arg(argv[2], &mode) || mode > MDP_FIT_HARVEST_SERVE ||
        !unsigned_arg(argv[3], &train_seed) || !unsigned_arg(argv[4], &train_episodes) ||
        !unsigned_arg(argv[5], &train_horizon) || !unsigned_arg(argv[6], &start) || start > 2 ||
        !unsigned_arg(argv[7], &quarter) || quarter > 4 ||
        !real_arg(argv[8], &gamma) || !real_arg(argv[9], &epsilon) ||
        !unsigned_arg(argv[10], &eval_base) || !unsigned_arg(argv[11], &eval_episodes) ||
        !unsigned_arg(argv[12], &eval_horizon) || !unsigned_arg(argv[13], &eval_start) || eval_start < 1 || eval_start > 2 ||
        train_episodes < 1 || train_episodes > 100 || eval_episodes < 2 || eval_episodes > 100 ||
        eval_horizon < 1 || eval_horizon > 100 || train_seed == eval_base) return RL_CONFIG;
    for (uint32_t i = 0; i < eval_episodes; i++) {
        uint32_t seed = rl_repeat_seed(eval_base, i);
        if (seed == train_seed) return RL_CONFIG;
        for (uint32_t j = 0; j < train_episodes; j++)
            if (seed == rl_repeat_seed(train_seed,j)) return RL_CONFIG;
    }
    int rc = rl_control_fit((int)mode,train_seed,train_episodes,train_horizon,(int)start,(int)quarter,gamma,epsilon);
    if (rc) return rc;
    fputs("{\"training\":",stdout);
    if (mode != MDP_FIT_LEARNED) fputs("null",stdout);
    else {
        fputs("{\"qValues\":",stdout); q_matrix(rl_control_fit_q);
        fputs(",\"qCounts\":",stdout); q_count_matrix(rl_control_fit_count);
        fputs(",\"policy\":",stdout); policy_vector(rl_control_fit_policy);
        printf(",\"completed\":%u,\"truncated\":%u,\"decisions\":%u}",rl_learning_stat(3),rl_learning_stat(4),rl_learning_stat(5));
    }
    fputs(",\"policy\":",stdout); policy_vector(rl_control_fit_policy);
    fputs(",\"trainSeeds\":[",stdout);
    for (uint32_t i=0;i<train_episodes;i++) printf("%s%u",i?",":"",rl_repeat_seed(train_seed,i));
    fputs("],\"evalSeeds\":[",stdout);
    for (uint32_t i=0;i<eval_episodes;i++) printf("%s%u",i?",":"",rl_repeat_seed(eval_base,i));
    puts("]}");
    double *metrics=rl_mdp_metrics_ptr();
    for(uint32_t i=0;i<eval_episodes;i++) {
        uint32_t seed=rl_repeat_seed(eval_base,i);
        if((rc=rl_control_eval_episode(seed,eval_horizon,(int)eval_start))) return rc;
        metrics[i]=rl_control_eval_stat(2);
        printf("{\"seed\":%u,\"steps\":%.17g,\"totalReward\":%.17g,\"discountedReturn\":%.17g,"
               "\"terminated\":%s,\"truncated\":%s}\n",seed,rl_control_eval_stat(0),rl_control_eval_stat(1),
               metrics[i],boolean((int)rl_control_eval_stat(3)),boolean((int)rl_control_eval_stat(4)));
    }
    if((rc=rl_mdp_summarize(eval_episodes))) return rc;
    printf("{\"n\":%u,\"mean\":%.17g,\"min\":%.17g,\"max\":%.17g}\n",
           eval_episodes,rl_mdp_summary(0),rl_mdp_summary(1),rl_mdp_summary(2));
    return RL_OK;
}

int main(int argc, char **argv) {
    if (argc == 8 && !strcmp(argv[1], "--energy")) return energy_cli(argv);
    if (argc == 7 && !strcmp(argv[1], "--plan")) return plan_cli(argv);
    if (argc == 11 && !strcmp(argv[1], "--learn")) return learn_cli(argv);
    if (argc == 14 && !strcmp(argv[1], "--control-eval")) return control_eval_cli(argv);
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
              "Or: study --energy SEED HORIZON START QUARTER MODE ACTIONS\n"
              "Or: study --plan ALGORITHM QUARTER GAMMA INITIAL1 INITIAL2\n"
              "Or: study --learn ALGORITHM SEED EPISODES HORIZON START QUARTER GAMMA ALPHA EPSILON\n"
              "Or: study --control-eval POLICY TRAIN_SEED TRAIN_EPISODES TRAIN_HORIZON START QUARTER GAMMA EPSILON EVAL_BASE EVAL_EPISODES EVAL_HORIZON EVAL_START\n"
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
