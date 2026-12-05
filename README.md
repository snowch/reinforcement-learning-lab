# Reinforcement Learning Lab

An original browser-based course exploring decisions, feedback and learning from first principles. The goal is to decide **whether** reinforcement learning helps, not assume that it always does.

[Published lab](https://snowch.github.io/reinforcement-learning-lab/) · [Course epic and backlog](https://github.com/snowch/reinforcement-learning-lab/issues/1)

## Development

The early course covers study decisions, a tiny delivery route and two-slot battery scheduling, cumulative and discounted returns, repeated-seed descriptive comparisons, and stationary/drifting and contextual bandits, an optional voluntary local study project, and tiny Markov-model planning and experience-based value-learning experiments. These are original synthetic models, not measurements of human learning or physical devices. Core transitions and numerical experiments execute locally in WebAssembly. The study lab includes a deliberately bounded numeric policy language, not a general-purpose programming language. Implementation-oriented bandit and tabular-control programming lessons use complete editable Python programs with NumPy (and Gymnasium where relevant) running in real CPython/WebAssembly. The command-line output is the result of the actual learner source; the native WASM playground remains a separate reference.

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
