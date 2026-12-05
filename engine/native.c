/* Small native harness for reproducible fixtures; same engine source as WASM. */
#include "study.h"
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
static void snapshot(int env) {
    printf("{\"steps\":%u,\"action\":%d,\"lastReward\":%d,\"counts\":[%u,%u],"
           "\"means\":[%.17g,%.17g],\"totalReward\":%d,\"truncated\":%s",
           rl_steps(), rl_last_action(), rl_last_reward(), rl_count(0), rl_count(1),
           rl_mean(0), rl_mean(1), rl_total_reward(), boolean(rl_truncated()));
    if (env != STUDY) {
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

int main(int argc, char **argv) {
    if (argc == 4 && !strcmp(argv[1], "--returns")) return returns_cli(argv[2], argv[3]);
    if (argc == 7 && !strcmp(argv[1], "--repeat")) return repeat_cli(argv);
    uint32_t seed, horizon, mode, env = STUDY;
    if ((argc != 5 && argc != 6) || !unsigned_arg(argv[1], &seed) ||
        !unsigned_arg(argv[2], &horizon) || !unsigned_arg(argv[3], &mode) || mode > CODE ||
        (argc == 6 && (!unsigned_arg(argv[5], &env) || env > BATTERY))) {
        fputs("Usage: study SEED HORIZON MODE SOURCE_OR_MANUAL_ACTIONS [ENV]\n"
              "Or: study --returns GAMMA REWARD_CSV\n"
              "Or: study --repeat ENV BASE_SEED HORIZON MODE TRIALS\n", stderr);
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
    snapshot((int)env);
    for (uint32_t i = 0; !rl_terminated() && !rl_truncated(); ++i) {
        if (mode == MANUAL && i >= action_count) break; /* Recorded partial trajectory. */
        int a = mode == MANUAL ? argv[4][i] - '0' : 0;
        if ((rc = rl_step((int)mode, a))) return rc;
        snapshot((int)env);
    }
    return 0;
}
