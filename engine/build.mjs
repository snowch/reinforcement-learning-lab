import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cwd = fileURLToPath(new URL('.', import.meta.url));
const zig = fileURLToPath(new URL('./node_modules/@oven/zig-linux-x64/zig', import.meta.url));
const exports = [
  'reset', 'step', 'source_ptr', 'prepare_source', 'error_at', 'steps',
  'last_reward', 'last_action', 'count', 'mean', 'total_reward', 'truncated',
  'reset_env', 'terminated', 'position', 'energy', 'slot', 'blocked', 'sent',
  'energy_used', 'charged', 'values_ptr', 'calculate_returns', 'term_weight',
  'term_contribution', 'discounted_total', 'undiscounted_total', 'repeat_seed',
  'repeat_trial', 'summarize', 'summary_mean', 'summary_min', 'summary_max',
  'reset_bandit', 'repeat_bandit', 'bandit_reason', 'bandit_estimate', 'bandit_bonus',
  'bandit_score', 'bandit_sd', 'bandit_ucb_score', 'bandit_changed', 'bandit_probability',
  'bandit_regret_half', 'bandit_increment_half', 'bandit_first20_count', 'bandit_first20_reward',
  'reset_context', 'repeat_context', 'context_current', 'context_scope',
  'context_count', 'context_sum', 'context_mean', 'context_sd', 'context_fit',
  'context_eval_trial', 'context_fit_count', 'context_fit_sum', 'context_fit_action',
  'reset_energy', 'energy_harvested', 'mdp_probability', 'mdp_reward', 'mdp_term',
  'plan_reset', 'plan_step', 'plan_sweep', 'plan_value', 'plan_q', 'plan_policy', 'plan_residual',
  'plan_converged', 'plan_capped', 'learning_reset', 'learning_step', 'learning_run', 'learning_stat',
  'learning_episode_seed', 'learning_transition', 'learning_value', 'learning_count', 'learning_q',
  'learning_q_count', 'learning_policy', 'learning_update_count', 'learning_update',
  'learning_trajectory_count', 'learning_trajectory', 'learning_oracle', 'learning_mae',
  'control_fit', 'control_fit_q', 'control_fit_count', 'control_fit_policy', 'control_eval_episode',
  'control_eval_stat', 'mdp_metrics_ptr', 'mdp_summarize', 'mdp_summary',
  'reset_detour','detour_crossed','detour_mask','q_prepare_source','q_eval','q_result',
  'tabular_reset','tabular_step','tabular_run','tabular_stat','tabular_episode_seed',
  'tabular_transition','tabular_update','tabular_next_q','tabular_q','tabular_count','tabular_policy',
  'tabular_curve_count','tabular_curve','tabular_fit','tabular_fit_q','tabular_fit_count',
  'tabular_fit_policy','tabular_eval','tabular_eval_stat',
  'room_reset','room_step','room_stat','room_metric','room_mask','room_count','room_mean',
  'real_rewards_ptr','real_returns','real_return_weight','real_return_term','real_return_total'
].map(name => '--export=rl_' + name);

// Freestanding, zero imports, explicitly bounded one-page linear memory.
execFileSync(zig, [
  'build-exe', '-target', 'wasm32-freestanding', '-O', 'ReleaseSmall', '-fstrip',
  '--stack', '16384', '--initial-memory=65536', '--max-memory=65536',
  '--entry', 'rl_reset', ...exports,
  '-cflags', '-std=c11', '-Wall', '-Wextra', '-Werror', '-ffp-contract=off',
  '--', 'study.c', 'bandit.c', 'mdp.c', 'control.c', '-femit-bin=engine.wasm'
], { cwd, stdio: 'inherit' });
