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
static void snapshot(void) {
    printf("{\"steps\":%u,\"action\":%d,\"lastReward\":%d,\"counts\":[%u,%u],"
           "\"means\":[%.17g,%.17g],\"totalReward\":%u,\"truncated\":%s}\n",
           rl_steps(), rl_last_action(), rl_last_reward(), rl_count(0), rl_count(1),
           rl_mean(0), rl_mean(1), rl_total_reward(), rl_truncated() ? "true" : "false");
}
int main(int argc, char **argv) {
    uint32_t seed, horizon, mode;
    if (argc != 5 || !unsigned_arg(argv[1], &seed) ||
        !unsigned_arg(argv[2], &horizon) || !unsigned_arg(argv[3], &mode) || mode > CODE) {
        fputs("Usage: study SEED HORIZON MODE SOURCE_OR_MANUAL_ACTIONS\n", stderr);
        return 2;
    }
    int rc = rl_reset(seed, horizon);
    if (rc) return rc;
    if (mode == CODE) {
        size_t length = strlen(argv[4]);
        if (!length || length > RL_SOURCE_MAX) return RL_SOURCE_LENGTH;
        memcpy(rl_source_ptr(), argv[4], length);
        if ((rc = rl_prepare_source((uint32_t)length))) return rc;
    }
    if (mode == MANUAL && strlen(argv[4]) != horizon) return RL_ACTION;
    snapshot();
    for (uint32_t i = 0; i < horizon; ++i) {
        int a = mode == MANUAL ? argv[4][i] - '0' : 0;
        if ((rc = rl_step((int)mode, a))) return rc;
        snapshot();
    }
    return 0;
}
