/* Small native harness for reproducible fixtures; same engine source as WASM. */
#include "study.h"
#include "bandit.h"
#include "mdp.h"
#include "control.h"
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

static int q_source(const char *source){
    size_t n=strlen(source);if(!n||n>RL_SOURCE_MAX)return RL_SOURCE_LENGTH;
    memcpy(rl_source_ptr(),source,n);return rl_q_prepare_source((uint32_t)n);
}
static int fixture_cli(char **argv){
    double v[6];uint32_t term,trunc;
    for(int i=0;i<6;i++)if(!real_arg(argv[3+i],&v[i]))return RL_MATH_INPUT;
    if(!unsigned_arg(argv[9],&term)||term>1||!unsigned_arg(argv[10],&trunc)||trunc>1)return RL_MATH_INPUT;
    int rc=q_source(argv[2]);if(rc)return rc;
    rc=rl_q_eval(v[0],v[1],v[2],v[3],v[4],v[5],(int)term,(int)trunc);if(rc)return rc;
    printf("%.17g\n",rl_q_result());return RL_OK;
}
static void route_q(double(*get)(int,int)){
    printf("[[%.17g,%.17g],[%.17g,%.17g],[%.17g,null],[null,null]]",
        get(0,0),get(0,1),get(1,0),get(1,1),get(2,0));
}
static void route_count(uint32_t(*get)(int,int)){
    printf("[[%u,%u],[%u,%u],[%u,null],[null,null]]",get(0,0),get(0,1),get(1,0),get(1,1),get(2,0));
}
static void route_policy(int(*get)(int)){printf("[%d,%d,%d,null]",get(0),get(1),get(2));}
static void tab_snapshot_json(void){
    fputs("{\"qValues\":",stdout);route_q(rl_tabular_q);fputs(",\"qCounts\":",stdout);route_count(rl_tabular_count);
    fputs(",\"policy\":",stdout);route_policy(rl_tabular_policy);
    printf(",\"episode\":%u,\"episodeStep\":%u,\"state\":%u,\"completed\":%u,\"truncated\":%u,"
        "\"decisions\":%u,\"episodesFinished\":%u,\"done\":%s}",rl_tabular_stat(0),rl_tabular_stat(1),rl_tabular_stat(2),
        rl_tabular_stat(3),rl_tabular_stat(4),rl_tabular_stat(5),rl_tabular_stat(6),boolean(rl_tabular_stat(7)));
}
static void curve_json(uint32_t i){
    printf("{\"episode\":%.17g,\"seed\":%.17g,\"decisions\":%.17g,\"steps\":%.17g,\"totalReward\":%.17g,"
        "\"discountedReturn\":%.17g,\"terminated\":%s,\"truncated\":%s}",rl_tabular_curve(i,0),rl_tabular_curve(i,1),
        rl_tabular_curve(i,2),rl_tabular_curve(i,3),rl_tabular_curve(i,4),rl_tabular_curve(i,5),
        boolean((int)rl_tabular_curve(i,6)),boolean((int)rl_tabular_curve(i,7)));
}
static void reason_json(int n){if(n<0)fputs("null",stdout);else printf("\"epsilon-%s\"",n?"explore":"exploit");}
static void tab_trace_json(void){
    int s=rl_tabular_transition(0),a=rl_tabular_transition(1),next=rl_tabular_transition(3),
        term=rl_tabular_transition(4),trunc=rl_tabular_transition(5);
    printf("{\"transition\":{\"episode\":%u,\"episodeSeed\":%u,\"step\":%u,\"state\":%d,\"action\":%d,"
        "\"reward\":%d,\"nextState\":%d,\"terminated\":%s,\"truncated\":%s,\"reason\":",
        rl_tabular_stat(0),rl_tabular_episode_seed(),rl_tabular_stat(1),s,a,rl_tabular_transition(2),next,
        boolean(term),boolean(trunc));
    reason_json(rl_tabular_transition(6));fputs(",\"nextAction\":",stdout);nullable_number(rl_tabular_transition(7));
    fputs(",\"nextReason\":",stdout);reason_json(rl_tabular_transition(8));
    printf(",\"nextActionStatus\":\"%s\"},\"update\":{\"state\":%d,\"action\":%d",
        term?"none":trunc?"cutoff-proposal":"scheduled",s,a);
    const char *fields[]={"qBefore","alpha","gamma","reward","nextPolicy","nextMax","target","tdError",
        "referenceNewValue","newValue","countBefore","countAfter"};
    for(int f=0;f<12;f++)printf(",\"%s\":%.17g",fields[f],rl_tabular_update(f));
    fputs(",\"nextQValues\":[",stdout);
    if(term)fputs("null,null",stdout);
    else{printf("%.17g,",rl_tabular_next_q(0));if(next==2)fputs("null",stdout);else printf("%.17g",rl_tabular_next_q(1));}
    printf("],\"terminated\":%s,\"truncated\":%s},\"snapshot\":",boolean(term),boolean(trunc));
    tab_snapshot_json();fputs(",\"episodeResult\":",stdout);
    if(term||trunc)curve_json(rl_tabular_curve_count()-1);else fputs("null",stdout);puts("}");
}
typedef struct {uint32_t alg,seed,episodes,horizon,quarter;double gamma,alpha,epsilon;} TabArgs;
static int parse_tab(char **argv,int offset,TabArgs *c){
    return unsigned_arg(argv[offset],&c->alg)&&c->alg<=1&&unsigned_arg(argv[offset+1],&c->seed)&&
        unsigned_arg(argv[offset+2],&c->episodes)&&unsigned_arg(argv[offset+3],&c->horizon)&&
        unsigned_arg(argv[offset+4],&c->quarter)&&c->quarter<=4&&real_arg(argv[offset+5],&c->gamma)&&
        real_arg(argv[offset+6],&c->alpha)&&real_arg(argv[offset+7],&c->epsilon);
}
static int tab_cli(char **argv){
    TabArgs c;if(!parse_tab(argv,2,&c))return RL_CONFIG;
    int rc=q_source(argv[10]);if(rc)return rc;
    rc=rl_tabular_reset((int)c.alg,c.seed,c.episodes,c.horizon,(int)c.quarter,c.gamma,c.alpha,c.epsilon);if(rc)return rc;
    fputs("{\"snapshot\":",stdout);tab_snapshot_json();puts("}");
    while(!rl_tabular_stat(TAB_DONE)){if((rc=rl_tabular_step()))return rc;tab_trace_json();}
    return RL_OK;
}
static int tab_eval_cli(char **argv){
    uint32_t mode,eval_seed,eval_episodes,eval_horizon,eval_quarter;TabArgs c;
    if(!unsigned_arg(argv[2],&mode)||mode>2||!parse_tab(argv,3,&c)||
        !unsigned_arg(argv[12],&eval_seed)||!unsigned_arg(argv[13],&eval_episodes)||
        !unsigned_arg(argv[14],&eval_horizon)||!unsigned_arg(argv[15],&eval_quarter)||eval_quarter>4||
        c.episodes<1||c.episodes>100||eval_episodes<2||eval_episodes>100||eval_horizon<1||eval_horizon>100||eval_seed==c.seed)
        return RL_CONFIG;
    for(uint32_t i=0;i<eval_episodes;i++){
        uint32_t seed=rl_repeat_seed(eval_seed,i);if(seed==c.seed)return RL_CONFIG;
        for(uint32_t j=0;j<c.episodes;j++)if(seed==rl_repeat_seed(c.seed,j))return RL_CONFIG;
    }
    int rc=mode==0?q_source(argv[11]):RL_OK;if(rc)return rc;
    rc=rl_tabular_fit((int)mode,(int)c.alg,c.seed,c.episodes,c.horizon,(int)c.quarter,c.gamma,c.alpha,c.epsilon);if(rc)return rc;
    fputs("{\"training\":",stdout);
    if(mode)fputs("null",stdout);
    else{
        fputs("{\"qValues\":",stdout);route_q(rl_tabular_fit_q);fputs(",\"qCounts\":",stdout);route_count(rl_tabular_fit_count);
        fputs(",\"policy\":",stdout);route_policy(rl_tabular_fit_policy);
        printf(",\"completed\":%u,\"truncated\":%u,\"decisions\":%u,\"curve\":[",
            rl_tabular_stat(3),rl_tabular_stat(4),rl_tabular_stat(5));
        for(uint32_t i=0;i<rl_tabular_curve_count();i++){if(i)putchar(',');curve_json(i);}fputs("]}",stdout);
    }
    fputs(",\"policy\":",stdout);route_policy(rl_tabular_fit_policy);fputs(",\"trainSeeds\":[",stdout);
    for(uint32_t i=0;i<c.episodes;i++)printf("%s%u",i?",":"",rl_repeat_seed(c.seed,i));
    fputs("],\"evalSeeds\":[",stdout);
    for(uint32_t i=0;i<eval_episodes;i++)printf("%s%u",i?",":"",rl_repeat_seed(eval_seed,i));
    puts("]}");
    double *metrics=rl_mdp_metrics_ptr();
    for(uint32_t i=0;i<eval_episodes;i++){
        uint32_t seed=rl_repeat_seed(eval_seed,i);if((rc=rl_tabular_eval(seed,eval_horizon,(int)eval_quarter)))return rc;
        metrics[i]=rl_tabular_eval_stat(2);
        printf("{\"seed\":%u,\"steps\":%.17g,\"totalReward\":%.17g,\"discountedReturn\":%.17g,"
            "\"terminated\":%s,\"truncated\":%s}\n",seed,rl_tabular_eval_stat(0),rl_tabular_eval_stat(1),metrics[i],
            boolean((int)rl_tabular_eval_stat(3)),boolean((int)rl_tabular_eval_stat(4)));
    }
    if((rc=rl_mdp_summarize(eval_episodes)))return rc;
    printf("{\"n\":%u,\"mean\":%.17g,\"min\":%.17g,\"max\":%.17g}\n",
        eval_episodes,rl_mdp_summary(0),rl_mdp_summary(1),rl_mdp_summary(2));return RL_OK;
}
static void detour_snapshot(void){
    printf("{\"steps\":%u,\"position\":%d,\"action\":%d,\"reward\":%d,\"totalReward\":%d,"
        "\"terminated\":%s,\"truncated\":%s,\"mask\":[%s,%s],\"crossed\":",rl_steps(),rl_position(),rl_last_action(),
        rl_last_reward(),rl_total_reward(),boolean(rl_terminated()),boolean(rl_truncated()),
        boolean(rl_detour_mask(0)),boolean(rl_detour_mask(1)));
    if(rl_detour_crossed()<0)fputs("null",stdout);else fputs(boolean(rl_detour_crossed()),stdout);puts("}");
}
static int detour_cli(char **argv){
    uint32_t seed,horizon,quarter,mode;
    if(!unsigned_arg(argv[2],&seed)||!unsigned_arg(argv[3],&horizon)||!unsigned_arg(argv[4],&quarter)||quarter>4||
        !unsigned_arg(argv[5],&mode)||(mode!=MANUAL&&mode!=FIXED&&mode!=RANDOM&&mode!=FIXED_DETOUR))return RL_CONFIG;
    if(mode==MANUAL){size_t n=strlen(argv[6]);if(!n||n>horizon)return RL_ACTION;
        for(size_t i=0;i<n;i++)if(argv[6][i]!='0'&&argv[6][i]!='1')return RL_ACTION;}
    int rc=rl_reset_detour(seed,horizon,(int)quarter);if(rc)return rc;detour_snapshot();
    for(uint32_t i=0;!rl_terminated()&&!rl_truncated();i++){
        if(mode==MANUAL&&i>=strlen(argv[6]))break;
        if((rc=rl_step((int)mode,mode==MANUAL?argv[6][i]-'0':0)))return rc;
        detour_snapshot();
    }return RL_OK;
}
static void room_snapshot(int coarse){
    printf("{\"steps\":%d,\"action\":%d,\"reward\":%.17g,\"totalReward\":%.17g,\"state\":{",
        rl_room_stat(2),rl_room_stat(3),rl_room_metric(0),rl_room_metric(1));
    if(coarse)printf("\"present\":%s",boolean(rl_room_stat(0)>0));else printf("\"moisture\":%d",rl_room_stat(0));
    printf(",\"energy\":%d,\"time\":%d},\"mask\":[%s,%s],\"terminated\":%s,\"truncated\":%s",rl_room_stat(1),
        rl_room_stat(2),boolean(rl_room_mask(0)),boolean(rl_room_mask(1)),boolean(rl_room_stat(4)),boolean(rl_room_stat(5)));
    if(rl_room_stat(2)){
        printf(",\"info\":{\"oracle\":{\"beforeMoisture\":%d,\"afterMoisture\":%d,\"inBand\":%s,\"lowViolation\":%s,"
            "\"bandSteps\":%d,\"energyUsed\":%d,\"lowViolations\":%d},\"rewardBreakdown\":{\"base\":%.17g,"
            "\"penalty\":%.17g,\"shaping\":%.17g,\"phiBefore\":%.17g,\"phiAfter\":%.17g}}",
            rl_room_stat(6),rl_room_stat(0),boolean(rl_room_stat(7)),boolean(rl_room_stat(8)),
            rl_room_stat(9),rl_room_stat(10),rl_room_stat(11),rl_room_metric(2),rl_room_metric(3),
            rl_room_metric(4),rl_room_metric(5),rl_room_metric(6));
    }puts("}");
}
static int room_cli(char **argv){
    uint32_t seed,horizon,m,e,coarse,guard,reward_mode,mode;double penalty,gamma;
    if(!unsigned_arg(argv[2],&seed)||!unsigned_arg(argv[3],&horizon)||!unsigned_arg(argv[4],&m)||m>3||
        !unsigned_arg(argv[5],&e)||e>3||!unsigned_arg(argv[6],&coarse)||coarse>1||!unsigned_arg(argv[7],&guard)||guard>1||
        !unsigned_arg(argv[8],&reward_mode)||reward_mode>3||!real_arg(argv[9],&penalty)||!real_arg(argv[10],&gamma)||
        !unsigned_arg(argv[11],&mode)||mode>ROOM_WAIT)return RL_CONFIG;
    if(mode==MANUAL){size_t n=strlen(argv[12]);if(!n||n>horizon)return RL_ACTION;
        for(size_t i=0;i<n;i++)if(argv[12][i]!='0'&&argv[12][i]!='1')return RL_ACTION;}
    int rc=rl_room_reset(seed,horizon,(int)m,(int)e,(int)coarse,(int)guard,(int)reward_mode,penalty,gamma);
    if(rc)return rc;
    room_snapshot((int)coarse);
    for(uint32_t i=0;!rl_room_stat(4)&&!rl_room_stat(5);i++){
        if(mode==MANUAL&&i>=strlen(argv[12]))break;
        if((rc=rl_room_step((int)mode,mode==MANUAL?argv[12][i]-'0':0)))return rc;
        room_snapshot((int)coarse);
    }return RL_OK;
}
static int real_returns_cli(char **argv){
    double gamma;if(!real_arg(argv[2],&gamma))return RL_MATH_INPUT;const char *p=argv[3];char *end;
    uint32_t n=0;double *values=rl_real_rewards_ptr();
    for(;;){if(n>=100)return RL_MATH_INPUT;errno=0;double x=strtod(p,&end);
        if(errno||end==p||!(x>=-10&&x<=10))return RL_MATH_INPUT;
        values[n++]=x;if(!*end)break;if(*end!=',')return RL_MATH_INPUT;p=end+1;}
    int rc=rl_real_returns(n,gamma);if(rc)return rc;
    printf("{\"gamma\":%.17g,\"terms\":[",gamma);
    for(uint32_t i=0;i<n;i++)printf("%s{\"index\":%u,\"reward\":%.17g,\"weight\":%.17g,\"contribution\":%.17g}",
        i?",":"",i,values[i],rl_real_return_weight(i),rl_real_return_term(i));
    printf("],\"total\":%.17g,\"undiscountedTotal\":%.17g}\n",rl_real_return_total(1),rl_real_return_total(0));return RL_OK;
}

int main(int argc, char **argv) {
    if(argc==11&&!strcmp(argv[1],"--fixture"))return fixture_cli(argv);
    if(argc==11&&!strcmp(argv[1],"--tabular"))return tab_cli(argv);
    if(argc==16&&!strcmp(argv[1],"--tabular-eval"))return tab_eval_cli(argv);
    if(argc==7&&!strcmp(argv[1],"--detour"))return detour_cli(argv);
    if(argc==13&&!strcmp(argv[1],"--room"))return room_cli(argv);
    if(argc==4&&!strcmp(argv[1],"--real-returns"))return real_returns_cli(argv);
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
