# Reinforcement Learning Lab

An original browser-based course exploring decisions, feedback and learning from first principles. The goal is to decide **whether** reinforcement learning helps, not assume that it always does.

[Published lab](https://snowch.github.io/reinforcement-learning-lab/) · [Course epic and backlog](https://github.com/snowch/reinforcement-learning-lab/issues/1)

## Development

Start with short real Python programs and standard Gymnasium environments, observing actual `reset()` and `step()` feedback. Learners then inspect and edit complete NumPy implementations of returns, bandits, planning, Monte Carlo, TD and tabular control. The model rules and simulated rewards are inspectable; they are not measurements of human learning or physical devices. CPython, NumPy and Gymnasium execute locally in WebAssembly; displayed command-line output and errors come directly from the learner's actual program. Optional original C/WASM model inspectors and the native playground remain separate, with source links and clearly stated model differences. A bounded numeric expression in the native workbench is not general Python. The real voluntary personal study project remains a separate local tool.

Linux x86-64, Node 24.22.3 and a native C compiler (for parity tests):

```sh
npm ci
npm ci --prefix engine --ignore-scripts
npm ci --prefix python-runtime --ignore-scripts
npm run build
npm --prefix engine test
npm run check
npx playwright install --with-deps chromium firefox webkit
npm run test:browser
npm run serve
# http://localhost:4173/reinforcement-learning-lab/
```

The self-hosted Python runtime profiles are staged from pinned, hash-checked packages at build time and loaded on demand by the browser. See [runtime qualification, provenance and limitations](python-runtime/README.md), including real Stable-Baselines3/PyTorch qualification for future chapters.

The compiler is pinned in `engine/package-lock.json`; the browser receives the generated WASM, not the compiler. The site is generated into `dist/`; edit canonical content and source rather than generated files. The asset manifest records sizes and hashes. Browser tests use the Pages project subpath.

See [architecture decisions](docs/architecture.md). Full offline download, advanced algorithms and personal data tools are later acceptance gates; check the epic for actual status. No project licence has been selected by the owner.
