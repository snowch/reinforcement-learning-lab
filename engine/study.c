/* Original educational model. Binary simulated feedback, not measured learning. */
#include "study.h"

static uint32_t env_rng, action_rng, horizon, steps, counts[2], sums[2];
static int last_reward, last_action;
static char source[RL_SOURCE_MAX];
static uint32_t source_length, error_at;

static uint32_t draw(uint32_t *state) {
    /* Unsigned arithmetic wraps modulo 2^32, independent of host byte order. */
    *state = *state * UINT32_C(1664525) + UINT32_C(1013904223);
    return *state;
}

int rl_reset(uint32_t seed, uint32_t limit) {
    if (limit == 0 || limit > RL_HORIZON_MAX) return RL_CONFIG;
    env_rng = seed;
    action_rng = seed ^ UINT32_C(0x9e3779b9);
    horizon = limit;
    steps = 0;
    counts[0] = counts[1] = sums[0] = sums[1] = 0;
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
uint32_t rl_total_reward(void) { return sums[0] + sums[1]; }
int rl_truncated(void) { return steps >= horizon; }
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
    source_length = 0;
    if (!length || length > RL_SOURCE_MAX) return RL_SOURCE_LENGTH;
    source_length = length;
    double ignored;
    int status = evaluate(1, &ignored);
    if (status) source_length = 0;
    return status;
}

int rl_step(int mode, int manual_action) {
    if (rl_truncated()) return RL_DONE;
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
            else a = sums[1] * counts[0] > sums[0] * counts[1] ? 1 : 0;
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

    /* One fresh environment draw per real transition, independent of policy draws. */
    int reward = draw(&env_rng) < (a == 0 ? UINT32_C(0xc0000000) : UINT32_C(0x40000000));
    counts[a]++;
    sums[a] += (uint32_t)reward;
    last_reward = reward;
    last_action = a;
    steps++;
    return RL_OK;
}
