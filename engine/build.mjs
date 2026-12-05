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
  'context_eval_trial', 'context_fit_count', 'context_fit_sum', 'context_fit_action'
].map(name => '--export=rl_' + name);

// Freestanding, zero imports, explicitly bounded one-page linear memory.
execFileSync(zig, [
  'build-exe', '-target', 'wasm32-freestanding', '-O', 'ReleaseSmall', '-fstrip',
  '--stack', '16384', '--initial-memory=65536', '--max-memory=65536',
  '--entry', 'rl_reset', ...exports,
  '-cflags', '-std=c11', '-Wall', '-Wextra', '-Werror', '-ffp-contract=off',
  '--', 'study.c', 'bandit.c', '-femit-bin=engine.wasm'
], { cwd, stdio: 'inherit' });
