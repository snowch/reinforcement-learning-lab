# Review and release protocol

Each PR links its implementation issue(s), the exact head commit, changed chapter routes, commands and observations. The author does not approve their own work.

**Technical review:** independent fixtures for agent/environment transitions, RNG, numerical updates, bounds, invalid inputs, native/WASM parity, edit-to-result evidence, source identity, and worker lifecycle. For comparative experiments, check training and evaluation separation, matched budgets, raw observations and appropriate uncertainty; never demand a particular stochastic winner.

**Learner review:** walk through from stated prerequisites, follow actual labels/actions in order, check the learner can predict, inspect, modify and explain an actual run and retry the mastery task. Verify distinction between synthetic results and real measurement. Review at desktop and phone widths, with keyboard and touch where appropriate.

**QA:** require the build, independent numeric checks and browser test suite to pass on the current PR head. Record screenshots and raw traces as supplementary evidence. Inspect the deployed URL after merge; browser viewport emulation is not a physical phone benchmark and successful compilation is not a learning-effectiveness study.

**Merge:** no unresolved blocking findings; all required CI green at the current head. A substantive change invalidates relevant prior review. Existing branch protection is authoritative. Close only fully satisfied issues; leave explicit deferred criteria open. Add the owner's labs-directory link only after first complete public chapter is verified live.

## Status dashboard
GitHub epic #1 and its linked issues are authoritative. A chapter is published only when its complete authored lessons are integrated, independently checked, and served by the published site. Do not use percentages based on file counts.
