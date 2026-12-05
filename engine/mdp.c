/* Original small energy MDP. All rewards are abstract fictional service points. */
#include "mdp.h"
#include "bandit.h"

#define MDP_TOL 1e-8
static int valid_gamma(double x) { return x >= 0.0 && x <= 0.95; }
static int unit(double x) { return x >= 0.0 && x <= 1.0; }
static int valid_quarter(int q) { return q >= 0 && q <= 4; }
static int level(int s) { return s >= 1 && s <= 2; }
static double absolute(double x) { return x < 0.0 ? -x : x; }
static double max(double x, double y) { return x > y ? x : y; }
int mdp_allowed(int state, int action) { return level(state) && (action == 0 || action == 1); }

double rl_mdp_probability(int quarter, int state, int action, int next) {
    if (!valid_quarter(quarter) || !mdp_allowed(state, action) || next < 0 || next > 2) return 0.0;
    if (action == 1) return next == state - 1 ? 1.0 : 0.0;
    if (next == (state == 1 ? 2 : state)) return quarter / 4.0;
    if (next == state - 1) return (4 - quarter) / 4.0;
    return 0.0;
}
int rl_mdp_reward(int state, int action) { return mdp_allowed(state, action) && action == 1 ? 2 : 0; }
int mdp_next(int quarter, int state, int action, uint32_t draw) {
    if (action == 1) return state - 1;
    int success = quarter == 4 || (quarter > 0 && draw < (uint32_t)quarter * UINT32_C(0x40000000));
    return success ? 2 : state - 1;
}
double rl_mdp_term(int quarter, double gamma, int state, int action, int next, double next_value) {
    if (!valid_gamma(gamma) || !(next_value >= -1000.0 && next_value <= 1000.0)) return 0.0;
    return rl_mdp_probability(quarter, state, action, next) *
        (rl_mdp_reward(state, action) + gamma * (next == 0 ? 0.0 : next_value));
}
static double candidate(int quarter, double gamma, int state, int action, const double v[3]) {
    double result = 0.0;
    for (int next = 0; next < 3; next++)
        result += rl_mdp_term(quarter, gamma, state, action, next, v[next]);
    return result;
}
static int greedy(double h, double s) { return s > h ? 1 : 0; }

/* Exact two nonterminal Bellman equations for a fixed policy.
 * gamma<1 ensures invertibility, including p=1 cycles. */
static void evaluate_policy(int quarter, double gamma, const int policy[3], double v[3]) {
    double a11 = 1.0 - gamma * rl_mdp_probability(quarter, 1, policy[1], 1);
    double a12 = -gamma * rl_mdp_probability(quarter, 1, policy[1], 2);
    double a21 = -gamma * rl_mdp_probability(quarter, 2, policy[2], 1);
    double a22 = 1.0 - gamma * rl_mdp_probability(quarter, 2, policy[2], 2);
    double b1 = rl_mdp_reward(1, policy[1]), b2 = rl_mdp_reward(2, policy[2]);
    double det = a11 * a22 - a12 * a21;
    v[0] = 0.0;
    v[1] = (b1 * a22 - a12 * b2) / det;
    v[2] = (a11 * b2 - b1 * a21) / det;
}

typedef struct {
    int ready, algorithm, quarter, policy[3], policy_before[3], converged, capped;
    double gamma, before[3], backup[3], values[3], q[3][2];
    double residual, optimality_residual, evaluation_residual;
    uint32_t sweep;
} Plan;
static Plan plan;
int rl_plan_reset(int algorithm, int quarter, double gamma, int initial1, int initial2) {
    if ((algorithm != MDP_VALUE_ITERATION && algorithm != MDP_POLICY_ITERATION) ||
        !valid_quarter(quarter) || !valid_gamma(gamma) ||
        !mdp_allowed(1, initial1) || !mdp_allowed(2, initial2)) return RL_CONFIG;
    Plan next = {0};
    next.ready = 1;
    next.algorithm = algorithm;
    next.quarter = quarter;
    next.gamma = gamma;
    next.policy[0] = -1;
    next.policy[1] = algorithm == MDP_POLICY_ITERATION ? initial1 : -1;
    next.policy[2] = algorithm == MDP_POLICY_ITERATION ? initial2 : -1;
    next.evaluation_residual = -1.0;
    plan = next;
    return RL_OK;
}
int rl_plan_step(void) {
    if (!plan.ready) return RL_CONFIG;
    if (plan.converged || plan.capped) return RL_DONE;
    for (int s = 0; s < 3; s++) {
        plan.before[s] = plan.values[s];
        plan.policy_before[s] = plan.policy[s];
    }
    if (plan.algorithm == MDP_POLICY_ITERATION) {
        evaluate_policy(plan.quarter, plan.gamma, plan.policy_before, plan.backup);
    } else {
        for (int s = 0; s < 3; s++) plan.backup[s] = plan.before[s];
    }
    double residual = 0.0;
    int unchanged = 1;
    for (int s = 1; s <= 2; s++) {
        for (int a = 0; a <= 1; a++)
            plan.q[s][a] = candidate(plan.quarter, plan.gamma, s, a, plan.backup);
        int choice = greedy(plan.q[s][0], plan.q[s][1]);
        if (choice != plan.policy_before[s]) unchanged = 0;
        plan.policy[s] = choice;
        if (plan.algorithm == MDP_POLICY_ITERATION) {
            plan.values[s] = plan.backup[s];
            residual = max(residual, absolute(plan.backup[s] - plan.q[s][plan.policy_before[s]]));
        } else {
            plan.values[s] = plan.q[s][choice];
            residual = max(residual, absolute(plan.values[s] - plan.before[s]));
        }
    }
    plan.residual = residual;
    plan.evaluation_residual = plan.algorithm == MDP_POLICY_ITERATION ? residual : -1.0;
    plan.optimality_residual = 0.0;
    for (int s = 1; s <= 2; s++) {
        double best = max(candidate(plan.quarter, plan.gamma, s, 0, plan.values),
                          candidate(plan.quarter, plan.gamma, s, 1, plan.values));
        plan.optimality_residual = max(plan.optimality_residual, absolute(best - plan.values[s]));
    }
    plan.sweep++;
    plan.converged = plan.algorithm == MDP_POLICY_ITERATION
        ? unchanged && residual <= MDP_TOL && plan.optimality_residual <= MDP_TOL
        : residual <= MDP_TOL;
    plan.capped = !plan.converged && plan.sweep >= (plan.algorithm == MDP_POLICY_ITERATION ? 10u : 1000u);
    return RL_OK;
}
uint32_t rl_plan_sweep(void) { return plan.sweep; }
double rl_plan_value(int table, int state) {
    if (state < 0 || state > 2) return 0.0;
    return table == 0 ? plan.before[state] : table == 1 ? plan.backup[state] : plan.values[state];
}
double rl_plan_q(int s, int a) { return mdp_allowed(s, a) ? plan.q[s][a] : 0.0; }
int rl_plan_policy(int before, int s) { return level(s) ? (before ? plan.policy_before[s] : plan.policy[s]) : -1; }
double rl_plan_residual(int k) { return k == 0 ? plan.residual : k == 1 ? plan.optimality_residual : plan.evaluation_residual; }
int rl_plan_converged(void) { return plan.converged; }
int rl_plan_capped(void) { return plan.capped; }

/* Learner sees only sampled transition, current observation and action mask.
 * Planning model is used by environment transitions; oracle is a separate
 * read-only inspection function, never called from the learner update. */
typedef struct {
    int state, action, reward, next, terminated, truncated, reason, eligible;
    double return_to_go;
} Transition;
typedef struct {
    uint32_t step, count_before, count_after;
    int state, action, bootstrapped;
    double old, target, error, alpha, value, next_value;
} Update;
typedef struct {
    int ready, algorithm, quarter, start, state;
    uint32_t seed, episodes, limit, episode, episode_step, env_rng, policy_rng, episode_seed;
    uint32_t completed, truncated, decisions, value_counts[3], q_counts[3][2], update_count;
    double gamma, alpha, epsilon, values[3], q[3][2];
    Transition trajectory[RL_HORIZON_MAX];
    Update updates[RL_HORIZON_MAX];
} Learning;
static Learning learning;

typedef struct {
    int valid, mode, quarter, policy[3];
    uint32_t train_seed, train_episodes, counts[3][2];
    double gamma, q[3][2];
} Frozen;
static Frozen fitted;
static double evaluated[5];

static void start_episode(void) {
    learning.episode++;
    learning.episode_step = 0;
    learning.state = learning.start;
    learning.episode_seed = rl_repeat_seed(learning.seed, learning.episode - 1);
    learning.env_rng = bandit_mix32(learning.episode_seed ^ UINT32_C(0xa341316c));
    learning.policy_rng = bandit_mix32(learning.episode_seed ^ UINT32_C(0xc8013ea4));
}
static int learning_config(int algorithm, uint32_t episodes, uint32_t horizon,
                           int start, int quarter, double gamma, double alpha, double epsilon) {
    return algorithm >= MDP_MC_FIRST && algorithm <= MDP_MC_CONTROL &&
        episodes > 0 && episodes <= RL_HORIZON_MAX && horizon > 0 && horizon <= RL_HORIZON_MAX &&
        level(start) && valid_quarter(quarter) && valid_gamma(gamma) && unit(alpha) && unit(epsilon);
}
int rl_learning_reset(int algorithm, uint32_t seed, uint32_t episodes, uint32_t horizon,
                      int start, int quarter, double gamma, double alpha, double epsilon) {
    if (!learning_config(algorithm, episodes, horizon, start, quarter, gamma, alpha, epsilon)) return RL_CONFIG;
    Learning new_learning = {0};
    new_learning.ready = 1;
    new_learning.algorithm = algorithm;
    new_learning.seed = seed;
    new_learning.episodes = episodes;
    new_learning.limit = horizon;
    new_learning.start = start;
    new_learning.quarter = quarter;
    new_learning.gamma = gamma;
    new_learning.alpha = alpha;
    new_learning.epsilon = epsilon;
    learning = new_learning;
    fitted.valid = 0;
    start_episode();
    return RL_OK;
}
static int done(void) { return learning.completed + learning.truncated >= learning.episodes; }
static void record_update(uint32_t step, int state, int action, double target, double alpha,
                          double next_value, int bootstrapped, double *value, uint32_t *count) {
    Update *u = &learning.updates[learning.update_count++];
    u->step = step;
    u->state = state;
    u->action = action;
    u->old = *value;
    u->target = target;
    u->error = target - *value;
    u->alpha = alpha;
    u->count_before = *count;
    u->count_after = ++*count;
    u->next_value = next_value;
    u->bootstrapped = bootstrapped;
    *value += alpha * u->error;
    u->value = *value;
}
static void monte_carlo(void) {
    double g = 0.0;
    for (uint32_t i = learning.episode_step; i > 0; i--) {
        Transition *t = &learning.trajectory[i - 1];
        g = t->reward + learning.gamma * g;
        t->return_to_go = g;
    }
    int seen[3][2] = {{0}};
    /* Chronological first occurrence, not the last occurrence found when
       computing the backwards returns. */
    for (uint32_t i = 0; i < learning.episode_step; i++) {
        Transition *t = &learning.trajectory[i];
        int control = learning.algorithm == MDP_MC_CONTROL;
        int a = control ? t->action : 0;
        if (learning.algorithm != MDP_MC_EVERY && seen[t->state][a]) continue;
        seen[t->state][a] = 1;
        t->eligible = 1;
        uint32_t *count = control ? &learning.q_counts[t->state][a] : &learning.value_counts[t->state];
        double *value = control ? &learning.q[t->state][a] : &learning.values[t->state];
        record_update(i + 1, t->state, control ? a : -1, t->return_to_go,
                      1.0 / (*count + 1u), -1.0, 0, value, count);
    }
}
int rl_learning_step(void) {
    if (!learning.ready) return RL_CONFIG;
    if (done()) return RL_DONE;
    if (learning.episode_step) {
        Transition *last = &learning.trajectory[learning.episode_step - 1];
        if (last->terminated || last->truncated) start_episode();
    }
    learning.update_count = 0;
    int s = learning.state;
    double branch = (double)bandit_draw(&learning.policy_rng) / 4294967296.0;
    int uniform = (int)(bandit_draw(&learning.policy_rng) >> 31);
    int action = s == 1 ? 0 : 1;
    int reason = LR_FIXED;
    if (learning.algorithm == MDP_MC_CONTROL) {
        int explore = branch < learning.epsilon;
        action = explore ? uniform : greedy(learning.q[s][0], learning.q[s][1]);
        reason = explore ? LR_EXPLORE : LR_EXPLOIT;
    }
    uint32_t draw = bandit_draw(&learning.env_rng);
    int next = mdp_next(learning.quarter, s, action, draw);
    int reward = rl_mdp_reward(s, action);
    uint32_t step = ++learning.episode_step;
    int terminated = next == 0;
    int truncated = !terminated && step >= learning.limit;
    Transition *t = &learning.trajectory[step - 1];
    *t = (Transition){s, action, reward, next, terminated, truncated, reason, 0, -1.0};
    learning.state = next;
    learning.decisions++;
    if (learning.algorithm == MDP_TD0) {
        double next_value = terminated ? 0.0 : learning.values[next];
        double target = reward + learning.gamma * next_value;
        record_update(step, s, -1, target, learning.alpha, next_value, !terminated,
                      &learning.values[s], &learning.value_counts[s]);
    }
    if (terminated) {
        learning.completed++;
        if (learning.algorithm != MDP_TD0) monte_carlo();
    } else if (truncated) {
        learning.truncated++; /* MC deliberately gets no incomplete returns. */
    }
    return RL_OK;
}
int rl_learning_run(int algorithm, uint32_t seed, uint32_t episodes, uint32_t horizon,
                    int start, int quarter, double gamma, double alpha, double epsilon) {
    int rc = rl_learning_reset(algorithm, seed, episodes, horizon, start, quarter, gamma, alpha, epsilon);
    if (rc) return rc;
    while (!done()) {
        rc = rl_learning_step();
        if (rc) return rc;
    }
    return RL_OK;
}
uint32_t rl_learning_stat(int f) {
    switch (f) {
        case LS_EPISODE: return learning.episode;
        case LS_EPISODE_STEP: return learning.episode_step;
        case LS_STATE: return (uint32_t)learning.state;
        case LS_COMPLETED: return learning.completed;
        case LS_TRUNCATED: return learning.truncated;
        case LS_DECISIONS: return learning.decisions;
        case LS_FINISHED: return learning.completed + learning.truncated;
        case LS_DONE: return (uint32_t)done();
        default: return 0;
    }
}
uint32_t rl_learning_episode_seed(void) { return learning.episode_seed; }
int rl_learning_transition(int f) {
    if (!learning.episode_step) return -1;
    Transition *t = &learning.trajectory[learning.episode_step - 1];
    switch (f) {
        case LT_STATE:return t->state; case LT_ACTION:return t->action; case LT_REWARD:return t->reward;
        case LT_NEXT:return t->next; case LT_TERMINATED:return t->terminated; case LT_TRUNCATED:return t->truncated;
        case LT_REASON:return t->reason; default:return -1;
    }
}
double rl_learning_value(int s) { return level(s) ? learning.values[s] : 0.0; }
uint32_t rl_learning_count(int s) { return level(s) ? learning.value_counts[s] : 0; }
double rl_learning_q(int s, int a) { return mdp_allowed(s,a) ? learning.q[s][a] : 0.0; }
uint32_t rl_learning_q_count(int s,int a) { return mdp_allowed(s,a) ? learning.q_counts[s][a] : 0; }
int rl_learning_policy(int s) { return level(s) ? (learning.algorithm == MDP_MC_CONTROL ? greedy(learning.q[s][0], learning.q[s][1]) : (s == 1 ? 0 : 1)) : -1; }
uint32_t rl_learning_update_count(void) { return learning.update_count; }
double rl_learning_update(uint32_t i,int f) {
    if (i >= learning.update_count) return -1.0;
    Update *u = &learning.updates[i];
    switch (f) {
        case LU_STEP:return u->step; case LU_STATE:return u->state; case LU_ACTION:return u->action;
        case LU_OLD:return u->old; case LU_TARGET:return u->target; case LU_ERROR:return u->error;
        case LU_ALPHA:return u->alpha; case LU_NEW:return u->value; case LU_COUNT_BEFORE:return u->count_before;
        case LU_COUNT_AFTER:return u->count_after; case LU_NEXT_VALUE:return u->next_value;
        case LU_BOOTSTRAPPED:return u->bootstrapped; default:return -1.0;
    }
}
uint32_t rl_learning_trajectory_count(void) {
    if (learning.algorithm == MDP_TD0 || !learning.episode_step) return 0;
    Transition *t = &learning.trajectory[learning.episode_step - 1];
    return t->terminated || t->truncated ? learning.episode_step : 0;
}
double rl_learning_trajectory(uint32_t i,int f) {
    if (i >= rl_learning_trajectory_count()) return -1.0;
    Transition *t = &learning.trajectory[i];
    switch (f) {
        case LTR_STATE:return t->state; case LTR_ACTION:return t->action; case LTR_REWARD:return t->reward;
        case LTR_NEXT:return t->next; case LTR_TERMINATED:return t->terminated; case LTR_TRUNCATED:return t->truncated;
        case LTR_RETURN:return t->return_to_go; case LTR_ELIGIBLE:return t->eligible; default:return -1.0;
    }
}
double rl_learning_oracle(int s) {
    if (!level(s)) return 0.0;
    int fixed_policy[3] = {-1, 0, 1};
    double oracle[3];
    evaluate_policy(learning.quarter, learning.gamma, fixed_policy, oracle);
    return oracle[s];
}
double rl_learning_mae(void) {
    return (absolute(learning.values[1] - rl_learning_oracle(1)) +
            absolute(learning.values[2] - rl_learning_oracle(2))) / 2.0;
}

int rl_control_fit(int mode, uint32_t seed, uint32_t episodes, uint32_t horizon,
                   int start, int quarter, double gamma, double epsilon) {
    if (mode < MDP_FIT_LEARNED || mode > MDP_FIT_HARVEST_SERVE ||
        !learning_config(MDP_MC_CONTROL, episodes, horizon, start, quarter, gamma, 0.5, epsilon)) return RL_CONFIG;
    int rc = mode == MDP_FIT_LEARNED
        ? rl_learning_run(MDP_MC_CONTROL, seed, episodes, horizon, start, quarter, gamma, 0.5, epsilon)
        : rl_learning_reset(MDP_MC_CONTROL, seed, episodes, horizon, start, quarter, gamma, 0.5, epsilon);
    if (rc) return rc;
    Frozen next = {0};
    next.valid = 1;
    next.mode = mode;
    next.quarter = quarter;
    next.gamma = gamma;
    next.train_seed = seed;
    next.train_episodes = episodes;
    next.policy[0] = -1;
    for (int s = 1; s <= 2; s++) {
        next.policy[s] = mode == MDP_FIT_LEARNED ? rl_learning_policy(s) :
            mode == MDP_FIT_SERVE ? 1 : s == 1 ? 0 : 1;
        for (int a = 0; a < 2; a++) {
            next.q[s][a] = learning.q[s][a];
            next.counts[s][a] = learning.q_counts[s][a];
        }
    }
    fitted = next;
    return RL_OK;
}
double rl_control_fit_q(int s,int a) { return fitted.valid && mdp_allowed(s,a) ? fitted.q[s][a] : 0.0; }
uint32_t rl_control_fit_count(int s,int a) { return fitted.valid && mdp_allowed(s,a) ? fitted.counts[s][a] : 0; }
int rl_control_fit_policy(int s) { return fitted.valid && level(s) ? fitted.policy[s] : -1; }
int rl_control_eval_episode(uint32_t seed,uint32_t horizon,int start) {
    if (!fitted.valid || !level(start) || !horizon || horizon > RL_HORIZON_MAX || seed == fitted.train_seed) return RL_CONFIG;
    for (uint32_t i = 0; i < fitted.train_episodes; i++)
        if (seed == rl_repeat_seed(fitted.train_seed, i)) return RL_CONFIG;
    int s = start;
    uint32_t rng = bandit_mix32(seed ^ UINT32_C(0xa341316c));
    double total = 0.0, discounted = 0.0, weight = 1.0;
    uint32_t steps = 0;
    while (s != 0 && steps < horizon) {
        int action = fitted.policy[s];
        int reward = rl_mdp_reward(s, action);
        s = mdp_next(fitted.quarter, s, action, bandit_draw(&rng));
        total += reward;
        discounted += weight * reward;
        weight *= fitted.gamma;
        steps++;
    }
    evaluated[0] = steps; evaluated[1] = total; evaluated[2] = discounted;
    evaluated[3] = s == 0; evaluated[4] = s != 0 && steps == horizon;
    return RL_OK;
}
double rl_control_eval_stat(int field) { return field >= 0 && field < 5 ? evaluated[field] : 0.0; }

static double metrics[RL_HORIZON_MAX], metric_summary[3];
double *rl_mdp_metrics_ptr(void) { return metrics; }
int rl_mdp_summarize(uint32_t count) {
    if (count < 2 || count > RL_HORIZON_MAX) return RL_MATH_INPUT;
    double min = metrics[0], max_value = metrics[0], total = 0.0;
    for (uint32_t i = 0; i < count; i++) {
        double n = metrics[i];
        if (!(n >= -1000.0 && n <= 1000.0)) return RL_MATH_INPUT;
        if (n < min) min = n;
        if (n > max_value) max_value = n;
        total += n;
    }
    metric_summary[0] = total / count;
    metric_summary[1] = min;
    metric_summary[2] = max_value;
    return RL_OK;
}
double rl_mdp_summary(int f) { return f >= 0 && f < 3 ? metric_summary[f] : 0.0; }
