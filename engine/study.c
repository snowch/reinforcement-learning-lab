/* Original educational models. All rewards are synthetic, not measured outcomes. */
#include "study.h"

static uint32_t env_rng, action_rng, horizon, steps, counts[2];
static int32_t sums[2];
static int environment, position, energy;
static int blocked, sent, energy_used, charged;
static int terminated;
static int last_reward, last_action;
static char source[RL_SOURCE_MAX];
static uint32_t source_length, error_at;

static uint32_t draw(uint32_t *state) {
    /* Unsigned arithmetic wraps modulo 2^32, independent of host byte order. */
    *state = *state * UINT32_C(1664525) + UINT32_C(1013904223);
    return *state;
}

int rl_reset(uint32_t seed, uint32_t limit) {
    return rl_reset_env(seed, limit, STUDY);
}

int rl_reset_env(uint32_t seed, uint32_t limit, int env) {
    if (limit == 0 || limit > RL_HORIZON_MAX || env < STUDY || env > BATTERY) return RL_CONFIG;
    environment = env;
    env_rng = seed;
    action_rng = seed ^ UINT32_C(0x9e3779b9);
    horizon = limit;
    steps = 0;
    counts[0] = counts[1] = 0;
    sums[0] = sums[1] = 0;
    position = 0;
    energy = 1;
    terminated = blocked = sent = energy_used = charged = 0;
    last_reward = last_action = -1;
    source_length = 0;
    error_at = 0;
    return RL_OK;
}
uint32_t rl_steps(void) { return steps; }
int rl_last_reward(void) { return last_reward; }
int rl_last_action(void) { return last_action; }
uint32_t rl_count(int a) { return a == 0 || a == 1 ? counts[a] : 0; }
double rl_mean(int a) { return rl_count(a) ? (double)sums[a] / counts[a] : 0.0; }
int32_t rl_total_reward(void) { return sums[0] + sums[1]; }
int rl_terminated(void) { return terminated; }
/* A natural endpoint wins if reached on the last permitted decision. */
int rl_truncated(void) { return !terminated && steps >= horizon; }
int rl_position(void) { return position; }
int rl_energy(void) { return energy; }
uint32_t rl_slot(void) { return steps; }
int rl_blocked(void) { return blocked; }
int rl_sent(void) { return sent; }
int rl_energy_used(void) { return energy_used; }
int rl_charged(void) { return charged; }
char *rl_source_ptr(void) { return source; }
uint32_t rl_error_at(void) { return error_at; }

/*
 * A complete, deliberately bounded expression language, not C or JavaScript.
 * Grammar:
 * expression := product (('+'|'-') product)*
 * product    := unary (('*'|'/'|'%') unary)*
 * unary      := ('+'|'-') unary | atom
 * atom       := decimal | variable | '(' expression ')'
 * No loops, allocations, imports, callbacks, or mutable learner variables.
 */
typedef struct {
    uint32_t pos, depth;
    int error, validate;
} parser;
static void fail(parser *p, int err) {
    if (p->error == RL_OK) {
        p->error = err;
        error_at = p->pos;
    }
}
static int peek(parser *p) {
    return p->pos < source_length ? (unsigned char)source[p->pos] : -1;
}
static void space(parser *p) {
    for (;;) {
        int c = peek(p);
        if (c != ' ' && c != '\t' && c != '\n' && c != '\r') return;
        p->pos++;
    }
}
static int digit(int c) { return c >= '0' && c <= '9'; }
static int letter(int c) { return (c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z'); }
static int equal_word(uint32_t start, uint32_t end, const char *word) {
    while (start < end && *word && source[start] == *word) {
        ++start;
        ++word;
    }
    return start == end && *word == 0;
}
static double bounded(parser *p, double n) {
    /* Also rejects NaN, infinities and values too large for safe integer casts. */
    if (!(n >= -1000000000.0 && n <= 1000000000.0)) {
        fail(p, RL_NUMBER);
        return 0;
    }
    return n;
}
static double expression(parser *p);
static double atom(parser *p) {
    space(p);
    int c = peek(p);
    if (c == '(') {
        p->pos++;
        double n = expression(p);
        space(p);
        if (peek(p) != ')') fail(p, RL_SYNTAX);
        else p->pos++;
        return n;
    }
    if (digit(c)) {
        double n = 0, fraction = 0.1;
        do {
            n = bounded(p, n * 10 + c - '0');
            p->pos++;
            c = peek(p);
        } while (digit(c) && !p->error);
        if (c == '.') {
            p->pos++;
            c = peek(p);
            if (!digit(c)) fail(p, RL_SYNTAX);
            while (digit(c) && !p->error) {
                n = bounded(p, n + fraction * (c - '0'));
                fraction *= 0.1;
                p->pos++;
                c = peek(p);
            }
        }
        return n;
    }
    if (letter(c)) {
        uint32_t start = p->pos;
        do {
            p->pos++;
            c = peek(p);
        } while (letter(c) || digit(c));
        uint32_t end = p->pos;
        if (equal_word(start, end, "steps")) return steps;
        if (equal_word(start, end, "lastReward")) return last_reward;
        if (equal_word(start, end, "count0")) return counts[0];
        if (equal_word(start, end, "count1")) return counts[1];
        if (equal_word(start, end, "mean0")) return rl_mean(0);
        if (equal_word(start, end, "mean1")) return rl_mean(1);
        fail(p, RL_SYNTAX);
        return 0;
    }
    fail(p, RL_SYNTAX);
    return 0;
}
static double unary(parser *p) {
    if (p->error) return 0;
    if (++p->depth > 16) {
        fail(p, RL_DEPTH);
        p->depth--;
        return 0;
    }
    space(p);
    int c = peek(p);
    double v;
    if (c == '+' || c == '-') {
        p->pos++;
        v = unary(p);
        if (c == '-') v = -v;
    } else v = atom(p);
    p->depth--;
    return v;
}
static double product(parser *p) {
    double lhs = unary(p);
    while (!p->error) {
        space(p);
        int op = peek(p);
        if (op != '*' && op != '/' && op != '%') break;
        p->pos++;
        double rhs = unary(p);
        if (p->error || p->validate) continue;
        if (op == '*') lhs = bounded(p, lhs * rhs);
        else if (rhs == 0) fail(p, RL_DIVIDE);
        else if (op == '/') lhs = bounded(p, lhs / rhs);
        else {
            /* Remainder is deliberately integer-only. Both operands are bounded. */
            int32_t a = (int32_t)lhs, b = (int32_t)rhs;
            if (a != lhs || b != rhs) fail(p, RL_MODULO);
            else lhs = a % b;
        }
    }
    return lhs;
}
static double expression(parser *p) {
    double lhs = product(p);
    while (!p->error) {
        space(p);
        int op = peek(p);
        if (op != '+' && op != '-') break;
        p->pos++;
        double rhs = product(p);
        if (!p->validate && !p->error) lhs = bounded(p, op == '+' ? lhs + rhs : lhs - rhs);
    }
    return lhs;
}
static int evaluate(int validate, double *result) {
    parser p = {0, 0, RL_OK, validate};
    error_at = 0;
    *result = expression(&p);
    space(&p);
    if (peek(&p) != -1) fail(&p, RL_SYNTAX);
    return p.error;
}
int rl_prepare_source(uint32_t length) {
    if (environment != STUDY) return RL_CONFIG;
    source_length = 0;
    if (!length || length > RL_SOURCE_MAX) return RL_SOURCE_LENGTH;
    source_length = length;
    double ignored;
    int status = evaluate(1, &ignored);
    if (status) source_length = 0;
    return status;
}

int rl_step(int mode, int manual_action) {
    if (rl_terminated() || rl_truncated()) return RL_DONE;
    if (environment != STUDY && (mode == LEARNER || mode == CODE)) return RL_CONFIG;
    int a;
    switch (mode) {
        case MANUAL:
            if (manual_action != 0 && manual_action != 1) return RL_ACTION;
            a = manual_action;
            break;
        case FIXED:
            a = 0;
            break;
        case RANDOM:
            a = (int)(draw(&action_rng) >> 31);
            break;
        case LEARNER:
            if (!counts[0]) a = 0;
            else if (!counts[1]) a = 1;
            /* Compare ratios exactly using small integer cross products. */
            else a = sums[1] * (int32_t)counts[0] > sums[0] * (int32_t)counts[1] ? 1 : 0;
            break;
        case CODE: {
            if (!source_length) return RL_SOURCE_LENGTH;
            double value;
            int status = evaluate(0, &value);
            if (status) return status;
            if (value != 0 && value != 1) return RL_CODE_ACTION;
            a = (int)value;
            break;
        }
        default: return RL_CONFIG;
    }

    int reward;
    blocked = sent = energy_used = charged = 0;
    switch (environment) {
        case STUDY:
            /* One fresh environment draw per transition, separate from policy draws. */
            reward = draw(&env_rng) < (a == 0 ? UINT32_C(0xc0000000) : UINT32_C(0x40000000));
            break;
        case DELIVERY:
            /* A deterministic three-place route. Each attempt costs one point. */
            if (a == 0) position++;
            else if (position > 0) position--;
            else blocked = 1;
            terminated = position == 2;
            reward = terminated ? 4 : -1; /* +5 delivery bonus less one point. */
            break;
        case BATTERY:
            /* Two natural opportunities; sending is a request, not a guarantee. */
            reward = 0;
            if (a == 0) {
                int cost = steps == 0 ? 1 : 2;
                if (energy >= cost) {
                    energy -= cost;
                    energy_used = cost;
                    sent = 1;
                    reward = steps == 0 ? 2 : 5;
                }
            } else if (energy < 2) {
                energy++;
                charged = 1;
            }
            terminated = steps == 1; /* End after second opportunity. */
            break;
        default: return RL_CONFIG;
    }
    counts[a]++;
    sums[a] += reward;
    last_reward = reward;
    last_action = a;
    steps++;
    return RL_OK;
}

/* Bounded, stateless trace math and repeated-experiment helpers. */
static int32_t values[RL_HORIZON_MAX];
static double weights[RL_HORIZON_MAX], contributions[RL_HORIZON_MAX];
static double discounted_total, summary_mean;
static int32_t undiscounted_total, summary_min, summary_max;
static uint32_t return_count;

int32_t *rl_values_ptr(void) { return values; }

int rl_calculate_returns(uint32_t count, double gamma) {
    if (!count || count > RL_HORIZON_MAX || !(gamma >= 0.0 && gamma <= 1.0)) return RL_MATH_INPUT;
    for (uint32_t i = 0; i < count; ++i)
        if (values[i] < -1 || values[i] > 5) return RL_MATH_INPUT;
    return_count = count;
    discounted_total = 0.0;
    undiscounted_total = 0;
    double weight = 1.0; /* The first reward is never discounted (even at gamma=0). */
    for (uint32_t i = 0; i < count; ++i) {
        weights[i] = weight;
        contributions[i] = weight * values[i];
        /* Normalize signed zero so the trace representation is unambiguous. */
        if (contributions[i] == 0.0) contributions[i] = 0.0;
        discounted_total += contributions[i];
        undiscounted_total += values[i];
        weight *= gamma;
        if (weight == 0.0) weight = 0.0;
    }
    return RL_OK;
}
double rl_term_weight(uint32_t i) { return i < return_count ? weights[i] : 0.0; }
double rl_term_contribution(uint32_t i) { return i < return_count ? contributions[i] : 0.0; }
double rl_discounted_total(void) { return discounted_total; }
int32_t rl_undiscounted_total(void) { return undiscounted_total; }

uint32_t rl_repeat_seed(uint32_t base, uint32_t index) {
    /* Spread nearby seeds via the fmix32 integer finalizer; zero-based index. */
    uint32_t n = base + index * UINT32_C(0x9e3779b9);
    n ^= n >> 16;
    n *= UINT32_C(0x85ebca6b);
    n ^= n >> 13;
    n *= UINT32_C(0xc2b2ae35);
    n ^= n >> 16;
    return n;
}

int rl_repeat_trial(int env, uint32_t seed, uint32_t limit, int mode) {
    if (mode != FIXED && mode != RANDOM) return RL_CONFIG;
    int rc = rl_reset_env(seed, limit, env);
    if (rc) return rc;
    while (!rl_terminated() && !rl_truncated()) {
        rc = rl_step(mode, 0);
        if (rc) return rc;
    }
    return RL_OK;
}

int rl_summarize(uint32_t count) {
    if (count < 2 || count > RL_HORIZON_MAX) return RL_MATH_INPUT;
    int32_t sum = 0, min = values[0], max = values[0];
    for (uint32_t i = 0; i < count; ++i) {
        /* Loose safe bounds covering all model totals (up to 100 moves). */
        if (values[i] < -500 || values[i] > 500) return RL_MATH_INPUT;
        if (values[i] < min) min = values[i];
        if (values[i] > max) max = values[i];
        sum += values[i];
    }
    summary_min = min;
    summary_max = max;
    summary_mean = (double)sum / count;
    return RL_OK;
}
double rl_summary_mean(void) { return summary_mean; }
int32_t rl_summary_min(void) { return summary_min; }
int32_t rl_summary_max(void) { return summary_max; }
