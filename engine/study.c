/* Original educational models. All rewards are synthetic, not measured outcomes. */
#include "study.h"
#include "bandit.h"
#include "mdp.h"
#include "control.h"

static uint32_t env_rng, action_rng, horizon, steps, counts[2];
static int32_t sums[2];
static int environment, position, energy;
static int blocked, sent, energy_used, charged;
static int energy_quarter, energy_harvested;
static int detour_quarter, detour_crossed;
static int terminated;
static int bandit_drift, bandit_changed;
static double bandit_epsilon;
static BanditChoice bandit_choice;
static int bandit_probability_quarters[2];
static uint32_t bandit_regret_half, bandit_increment_half, bandit_first20_counts[2];
static int32_t bandit_first20_reward;
static uint32_t context_rng, context_counts[2][2];
static int32_t context_sums[2][2];
static int context_current, context_scope; /* Scope: 0 none, 1 pooled, 2 bucket. */
typedef struct {
    int valid, mode, actions[2];
    uint32_t train_seed, counts[2][2];
    int32_t sums[2][2];
} FrozenContextPolicy;
static FrozenContextPolicy frozen;
static int last_reward, last_action;
static char source[RL_SOURCE_MAX];
static uint32_t source_length, error_at;
static int expression_scope;
static double q_inputs[8],q_result;

static uint32_t draw(uint32_t *state) {
    /* Unsigned arithmetic wraps modulo 2^32, independent of host byte order. */
    *state = *state * UINT32_C(1664525) + UINT32_C(1013904223);
    return *state;
}

int rl_reset(uint32_t seed, uint32_t limit) {
    return rl_reset_env(seed, limit, STUDY);
}

static int reset_common(uint32_t seed, uint32_t limit, int env) {
    if (limit == 0 || limit > RL_HORIZON_MAX || env < STUDY || env > DETOUR_ROUTE) return RL_CONFIG;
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
    energy_harvested = detour_crossed = -1;
    last_reward = last_action = -1;
    source_length = 0;
    expression_scope = 0;
    error_at = 0;
    bandit_drift = bandit_changed = 0;
    bandit_epsilon = 0.2;
    bandit_choice.action = -1;
    bandit_choice.reason = B_NONE;
    bandit_regret_half = bandit_increment_half = 0;
    bandit_first20_reward = 0;
    context_current = -1;
    context_scope = 0;
    for (int i = 0; i < 2; i++) {
        for (int a = 0; a < 2; ++a) {
            context_counts[i][a] = 0;
            context_sums[i][a] = 0;
        }
        bandit_choice.estimates[i] = bandit_choice.bonuses[i] = bandit_choice.scores[i] = -1.0;
        bandit_probability_quarters[i] = 0;
        bandit_first20_counts[i] = 0;
    }
    return RL_OK;
}
int rl_reset_env(uint32_t seed, uint32_t limit, int env) {
    if (env > BATTERY) return RL_CONFIG; /* Legacy model contracts unchanged. */
    int rc = reset_common(seed, limit, env);
    if (!rc) frozen.valid = 0;
    return rc;
}
int rl_reset_bandit(uint32_t seed, uint32_t limit, int env, int drift, double epsilon) {
    if ((env != BANDIT_STUDY && env != BANDIT_DEVICE) ||
        (drift != 0 && drift != 1) || (env == BANDIT_STUDY && drift) ||
        !(epsilon >= 0.0 && epsilon <= 1.0)) return RL_CONFIG;
    int rc = reset_common(seed, limit, env);
    if (rc) return rc;
    bandit_drift = drift;
    bandit_epsilon = epsilon;
    env_rng = bandit_mix32(seed ^ UINT32_C(0xa341316c));
    action_rng = bandit_mix32(seed ^ UINT32_C(0xc8013ea4));
    frozen.valid = 0;
    return RL_OK;
}
static int reset_context_active(uint32_t seed, uint32_t limit, double epsilon) {
    if (!(epsilon >= 0.0 && epsilon <= 1.0)) return RL_CONFIG;
    int rc = reset_common(seed, limit, CONTEXT_STUDY);
    if (rc) return rc;
    bandit_epsilon = epsilon;
    env_rng = bandit_mix32(seed ^ UINT32_C(0xa341316c));
    action_rng = bandit_mix32(seed ^ UINT32_C(0xc8013ea4));
    context_rng = bandit_mix32(seed ^ UINT32_C(0x7e95761e));
    /* Prepare the observable first context, without taking an action. */
    context_current = (int)(bandit_draw(&context_rng) >> 31);
    return RL_OK;
}
int rl_reset_context(uint32_t seed, uint32_t limit, double epsilon) {
    int rc = reset_context_active(seed, limit, epsilon);
    if (!rc) frozen.valid = 0;
    return rc;
}
int rl_reset_energy(uint32_t seed, uint32_t limit, int start, int quarter) {
    if (!mdp_allowed(start, 0) || quarter < 0 || quarter > 4) return RL_CONFIG;
    int rc = reset_common(seed, limit, ENERGY_MDP);
    if (rc) return rc;
    energy = start;
    energy_quarter = quarter;
    env_rng = bandit_mix32(seed ^ UINT32_C(0xa341316c));
    action_rng = bandit_mix32(seed ^ UINT32_C(0xc8013ea4));
    frozen.valid = 0;
    return RL_OK;
}
int rl_energy_harvested(void) { return energy_harvested; }
int rl_reset_detour(uint32_t seed,uint32_t limit,int quarter){
    if(quarter<0||quarter>4)return RL_CONFIG;
    int rc=reset_common(seed,limit,DETOUR_ROUTE);
    if(rc)return rc;
    detour_quarter=quarter;
    env_rng=bandit_mix32(seed^UINT32_C(0xa341316c));action_rng=bandit_mix32(seed^UINT32_C(0xc8013ea4));
    frozen.valid=0;return RL_OK;
}
int rl_detour_crossed(void){return detour_crossed;}
int rl_detour_mask(int a){return !rl_terminated()&&!rl_truncated()&&detour_allowed(position,a);}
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

/* Negative numeric sentinels map to null for unavailable policy evidence. */
int rl_bandit_reason(void) { return bandit_choice.reason; }
double rl_bandit_estimate(int a) { return a == 0 || a == 1 ? bandit_choice.estimates[a] : -1.0; }
double rl_bandit_bonus(int a) { return a == 0 || a == 1 ? bandit_choice.bonuses[a] : -1.0; }
double rl_bandit_score(int a) { return a == 0 || a == 1 ? bandit_choice.scores[a] : -1.0; }
double rl_bandit_sd(int a) {
    return environment >= BANDIT_STUDY && environment <= CONTEXT_STUDY && (a == 0 || a == 1) ? bandit_sample_sd(counts[a], (uint32_t)sums[a]) : -1.0;
}
double rl_bandit_ucb_score(uint32_t count, uint32_t successes, uint32_t completed) {
    return bandit_ucb_score(count, successes, completed);
}
int rl_bandit_changed(void) { return bandit_changed; }
double rl_bandit_probability(int a) { return a == 0 || a == 1 ? bandit_probability_quarters[a] / 4.0 : -1.0; }
uint32_t rl_bandit_regret_half(void) { return bandit_regret_half; }
uint32_t rl_bandit_increment_half(void) { return bandit_increment_half; }
uint32_t rl_bandit_first20_count(int a) { return a == 0 || a == 1 ? bandit_first20_counts[a] : 0; }
int32_t rl_bandit_first20_reward(void) { return bandit_first20_reward; }

static int cell_valid(int c, int a) { return (c == 0 || c == 1) && (a == 0 || a == 1); }

int rl_context_current(void) { return context_current; }
int rl_context_scope(void) { return context_scope; }
uint32_t rl_context_count(int c, int a) { return cell_valid(c, a) ? context_counts[c][a] : 0; }
int32_t rl_context_sum(int c, int a) { return cell_valid(c, a) ? context_sums[c][a] : 0; }
double rl_context_mean(int c, int a) {
    uint32_t n = rl_context_count(c, a);
    return n ? (double)context_sums[c][a] / n : -1.0;
}
double rl_context_sd(int c, int a) {
    return cell_valid(c, a) ? bandit_sample_sd(context_counts[c][a], (uint32_t)context_sums[c][a]) : -1.0;
}
uint32_t rl_context_fit_count(int c, int a) {
    return frozen.valid && cell_valid(c, a) ? frozen.counts[c][a] : 0;
}
int32_t rl_context_fit_sum(int c, int a) {
    return frozen.valid && cell_valid(c, a) ? frozen.sums[c][a] : 0;
}
int rl_context_fit_action(int c) {
    return frozen.valid && (c == 0 || c == 1) ? frozen.actions[c] : -1;
}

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
        if(expression_scope==1){
            const char *names[]={"q","reward","alpha","gamma","nextMax","nextPolicy","terminated","truncated"};
            for(int i=0;i<8;i++)if(equal_word(start,end,names[i]))return q_inputs[i];
            fail(p,RL_SYNTAX);return 0;
        }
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
static int prepare_expression(uint32_t length,int scope){
    expression_scope=scope;
    source_length = 0;
    if (!length || length > RL_SOURCE_MAX) return RL_SOURCE_LENGTH;
    source_length = length;
    double ignored;
    int status = evaluate(1, &ignored);
    if (status) source_length = 0;
    return status;
}

int rl_prepare_source(uint32_t length){
    if(environment!=STUDY)return RL_CONFIG;
    return prepare_expression(length,0);
}
int rl_q_prepare_source(uint32_t length){return prepare_expression(length,1);}
int rl_q_eval(double q,double reward,double alpha,double gamma,double next_max,double next_policy,int term,int trunc){
    if(expression_scope!=1||!source_length)return RL_SOURCE_LENGTH;
    if(!(q>=-1000.0&&q<=1000.0&&next_max>=-1000.0&&next_max<=1000.0&&
         next_policy>=-1000.0&&next_policy<=1000.0&&reward>=-10.0&&reward<=10.0&&
         alpha>=0.0&&alpha<=1.0&&gamma>=0.0&&gamma<=1.0)||
       (term!=0&&term!=1)||(trunc!=0&&trunc!=1)||(term&&trunc)||
       (term&&(next_max!=0.0||next_policy!=0.0)))return RL_MATH_INPUT;
    q_inputs[0]=q;q_inputs[1]=reward;q_inputs[2]=alpha;q_inputs[3]=gamma;
    q_inputs[4]=next_max;q_inputs[5]=next_policy;q_inputs[6]=term;q_inputs[7]=trunc;
    double value;int rc=evaluate(0,&value);
    if(rc)return rc;
    if(!(value>=-1000.0&&value<=1000.0))return RL_Q_OUTPUT;
    q_result=value;return RL_OK;
}
double rl_q_result(void){return q_result;}
int rl_step(int mode, int manual_action) {
    if (rl_terminated() || rl_truncated()) return RL_DONE;
    if (environment != STUDY && (mode == LEARNER || mode == CODE)) return RL_CONFIG;
    int a;
    if(environment==DETOUR_ROUTE){
        if(mode!=MANUAL&&mode!=FIXED&&mode!=RANDOM&&mode!=FIXED_DETOUR)return RL_CONFIG;
        if(mode==MANUAL&&!detour_allowed(position,manual_action))return RL_ACTION;
        (void)bandit_draw(&action_rng);
        int uniform=(int)(bandit_draw(&action_rng)>>31);
        a=mode==MANUAL?manual_action:mode==FIXED_DETOUR&&position==0?1:mode==RANDOM&&detour_allowed(position,1)?uniform:0;
    } else if (environment == ENERGY_MDP) {
        if (mode != MANUAL && mode != FIXED && mode != RANDOM && mode != HARVEST_SERVE) return RL_CONFIG;
        if (mode == MANUAL && !mdp_allowed(energy, manual_action)) return RL_ACTION;
        (void)bandit_draw(&action_rng);
        int uniform = (int)(bandit_draw(&action_rng) >> 31);
        a = mode == MANUAL ? manual_action : mode == FIXED ? 1 : mode == RANDOM ? uniform : energy == 1 ? 0 : 1;
    } else if (environment >= BANDIT_STUDY && environment <= CONTEXT_STUDY) {
        int contextual = environment == CONTEXT_STUDY;
        if (contextual ? !context_mode(mode) : !bandit_mode(mode)) return RL_CONFIG;
        if (mode == MANUAL && manual_action != 0 && manual_action != 1) return RL_ACTION;
        /* Stage draws in a local copy: invalid decisions cannot advance RNG. */
        uint32_t next_policy = action_rng;
        double branch = (double)bandit_draw(&next_policy) / 4294967296.0;
        int uniform = (int)(bandit_draw(&next_policy) >> 31);
        BanditChoice choice;
        int scope = mode == POOLED_EPSILON ? 1 : mode == CONTEXTUAL_EPSILON ? 2 : 0;
        const uint32_t *chosen_counts = scope == 2 ? context_counts[context_current] : counts;
        const int32_t *chosen_sums = scope == 2 ? context_sums[context_current] : sums;
        int rc = contextual
            ? context_choose(&choice, mode, manual_action, chosen_counts, chosen_sums, bandit_epsilon, branch, uniform)
            : bandit_choose(&choice, mode, manual_action, counts, sums, bandit_epsilon, branch, uniform);
        if (rc) return rc;
        context_scope = scope;
        bandit_choice = choice;
        action_rng = next_policy;
        a = choice.action;
    } else switch (mode) {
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
            if (!source_length || expression_scope!=0) return RL_SOURCE_LENGTH;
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
        case DETOUR_ROUTE:{
            int old=position;
            detour_transition(detour_quarter,old,a,bandit_draw(&env_rng),&position,&reward);
            detour_crossed=old==1&&a==0?position==3:-1;
            terminated=position==3;
            break;
        }
        case ENERGY_MDP: {
            int old = energy;
            energy = mdp_next(energy_quarter, old, a, bandit_draw(&env_rng));
            reward = rl_mdp_reward(old, a);
            energy_harvested = a == 0 ? energy == 2 : -1;
            terminated = energy == 0;
            break;
        }
        case BANDIT_STUDY:
        case BANDIT_DEVICE:
        case CONTEXT_STUDY:
            /* Only now, after selecting a, does the environment use the model
               probabilities. The agent receives just the selected reward. */
            for (int i = 0; i < 2; i++)
                bandit_probability_quarters[i] = environment == CONTEXT_STUDY
                    ? context_reward_quarters(context_current, i)
                    : bandit_reward_quarters(environment, bandit_drift, steps, i);
            bandit_changed = environment == BANDIT_DEVICE && bandit_drift && steps >= 20;
            reward = bandit_draw(&env_rng) < (uint32_t)bandit_probability_quarters[a] * UINT32_C(0x40000000);
            bandit_increment_half = bandit_probability_quarters[a] == 3 ? 0u : 1u;
            bandit_regret_half += bandit_increment_half;
            if (environment == CONTEXT_STUDY) {
                /* Exactly the observed context/action cell receives feedback. */
                context_counts[context_current][a]++;
                context_sums[context_current][a] += reward;
            } else if (steps < 20) {
                bandit_first20_counts[a]++;
                bandit_first20_reward += reward;
            }
            break;
        default: return RL_CONFIG;
    }
    counts[a]++;
    sums[a] += reward;
    last_reward = reward;
    last_action = a;
    steps++;
    if (environment == CONTEXT_STUDY)
        context_current = rl_truncated() ? -1 : (int)(bandit_draw(&context_rng) >> 31);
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
    return bandit_mix32(base + index * UINT32_C(0x9e3779b9));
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

int rl_repeat_bandit(int env, uint32_t seed, uint32_t limit, int mode, int drift, double epsilon) {
    if (!bandit_automatic(mode)) return RL_CONFIG;
    int rc = rl_reset_bandit(seed, limit, env, drift, epsilon);
    if (rc) return rc;
    while (!rl_truncated()) {
        rc = rl_step(mode, 0);
        if (rc) return rc;
    }
    return RL_OK;
}

int rl_repeat_context(uint32_t seed, uint32_t limit, int mode, double epsilon) {
    if (!context_automatic(mode)) return RL_CONFIG;
    int rc = rl_reset_context(seed, limit, epsilon);
    if (rc) return rc;
    while (!rl_truncated()) {
        rc = rl_step(mode, 0);
        if (rc) return rc;
    }
    return RL_OK;
}

/* Fit once into a separate snapshot. Evaluation resets only active state;
 * the policy picks from the saved action map (or uniform baseline) and the
 * new observations never update the fitted matrix or its policy. */
int rl_context_fit(uint32_t seed, uint32_t limit, int mode, double epsilon) {
    if (!context_automatic(mode) || !limit || limit > RL_HORIZON_MAX ||
        !(epsilon >= 0.0 && epsilon <= 1.0)) return RL_CONFIG;
    int trained = mode == POOLED_EPSILON || mode == CONTEXTUAL_EPSILON;
    if (trained) {
        int rc = rl_repeat_context(seed, limit, mode, epsilon);
        if (rc) return rc;
    } else {
        /* Baselines fit no model and do not consume training decisions. */
        int rc = reset_context_active(seed, limit, epsilon);
        if (rc) return rc;
    }
    FrozenContextPolicy fit = {0};
    fit.mode = mode;
    fit.train_seed = seed;
    for (int c = 0; c < 2; ++c) {
        for (int a = 0; a < 2; ++a) {
            fit.counts[c][a] = context_counts[c][a];
            fit.sums[c][a] = context_sums[c][a];
        }
        fit.actions[c] = mode == UNIFORM ? -1 : mode == FIXED ? 0 :
            mode == POOLED_EPSILON ? context_greedy_action(counts, sums) :
            context_greedy_action(fit.counts[c], fit.sums[c]);
    }
    fit.valid = 1;
    frozen = fit;
    return RL_OK;
}
int rl_context_eval_trial(uint32_t seed, uint32_t limit) {
    if (!frozen.valid || seed == frozen.train_seed) return RL_CONFIG;
    int rc = reset_context_active(seed, limit, 0.0);
    if (rc) return rc;
    while (!rl_truncated()) {
        /* No learned policy selector or adaptation during evaluation. */
        int mode = frozen.mode == UNIFORM ? UNIFORM : MANUAL;
        int action = frozen.actions[context_current];
        rc = rl_step(mode, action);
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
