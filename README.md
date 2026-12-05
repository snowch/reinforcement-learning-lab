# Reinforcement Learning Lab

An original browser-based course exploring decisions, feedback and learning from first principles. The goal is to decide **whether** reinforcement learning helps, not assume that it always does.

[Published lab](https://snowch.github.io/reinforcement-learning-lab/) · [Course epic and backlog](https://github.com/snowch/reinforcement-learning-lab/issues/1)

## Development

The early release is a focused study-decision simulation, not an assessment of human learning or the completed course. Its core transitions execute locally in WebAssembly. The editable numeric policy language is deliberately bounded; it is not a general-purpose programming language.

Linux x86-64, Node 24.22.3 and a native C compiler (for parity tests):

```sh
npm ci
npm ci --prefix engine --ignore-scripts
npm run build
npm --prefix engine test
npm run check
npx playwright install --with-deps chromium firefox webkit
npm run test:browser
npm run serve
# http://localhost:4173/reinforcement-learning-lab/
```

The compiler is pinned in `engine/package-lock.json`; the browser receives the generated WASM, not the compiler. The site is generated into `dist/`; edit canonical content and source rather than generated files. The asset manifest records sizes and hashes. Browser tests use the Pages project subpath.

See [architecture decisions](docs/architecture.md). Full offline download, advanced algorithms and personal data tools are later acceptance gates; check the epic for actual status. No project licence has been selected by the owner.
