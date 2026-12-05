# Verified releases

## 0.1.0 — Chapter 0 (published)

- [Course](https://snowch.github.io/reinforcement-learning-lab/)
- [Reviewed PR #18](https://github.com/snowch/reinforcement-learning-lab/pull/18), exact head `94c9d7144dcdd6825b01a014ee09a054216bb0d1`, main `45dbaaa2978ebc09cd2c53f2ff64ef2b6cd488c4`.
- [PR CI](https://github.com/snowch/reinforcement-learning-lab/actions/runs/47509962325) and [main deployment](https://github.com/snowch/reinforcement-learning-lab/actions/runs/47510249989) succeeded; 48 real-browser cases (Chromium desktop/tablet/390/320, Firefox and WebKit), native/WASM parity, reproducible build, links and artifact checks.
- Independent technical oracle evaluated 320 native and 320 WASM transitions; independently downloaded source compiled and reproduced all eight exported observations. The learner walkthrough exercised both lessons at all four viewport widths and keyboard controls; public Chromium walkthrough repeated after deployment.
- Live WASM MIME `application/wasm`, 3659 bytes, SHA256 `cc8be95e0d65ca5d5c24c12b34cb0191a377d3616c63a29dde3285cce82a9d4e`. Published asset manifest matched reviewed artifact. On cloud Chromium, eight paced decisions took about 857–951ms across tested viewport emulations (not a physical-phone benchmark).
- Public observations: manual seed1 Recall/Reread rewards 1/0, fixed policy total7 vs learner6; seed20 tie6; editable alternating expression versus constant Recall totals3 and7 on seed1. These are deterministic observations of a defined synthetic model, not evidence of real study effectiveness.
- [Independent educational report](https://github.com/snowch/reinforcement-learning-lab/pull/18#issuecomment-7436494090) and [exact-head review](https://github.com/snowch/reinforcement-learning-lab/pull/18#issuecomment-7436546088).
- Remaining scope: complete offline installation/update, broader seed/statistical qualification, real-device performance, projects and advanced chapters. Slow network can expose controls before module initialization; correction tracked in #4. No claim of full epic completion.

The current release is determined by the actual published site and manifest, not by drafts or unmerged branches.
