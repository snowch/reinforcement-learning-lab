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

## 0.2.0 — Chapters 1–2 (published)

- [PR #19](https://github.com/snowch/reinforcement-learning-lab/pull/19), exact approved head `099af378b3a37844693e91b5b76335fa6e856cf8`, main `7d315adbda343c2baa877b37fb1bf321a1f722ea`.
- [Exact PR CI](https://github.com/snowch/reinforcement-learning-lab/actions/runs/47511021417) and [main deployment](https://github.com/snowch/reinforcement-learning-lab/actions/runs/47511281941) succeeded. 102 browser cases (68 across four Chromium viewports, 17 Firefox, 17 WebKit), 16 engine tests, artifact parity and fail-closed aggregate.
- Actual native/WASM independent oracle 1,466 transitions per backend, 196 end gates, 35 rational discount fixtures, 270 repeated trials; complete downloaded source reproduced exported comparison. [Independent learner review](https://github.com/snowch/reinforcement-learning-lab/pull/19#issuecomment-7436702768) completed all seven added lessons at 1440/768/390/320; explicit delayed-script test corrected public startup race.
- Published manifest 0.2.0 (32 assets) identical to exact reviewed build; WASM 5388 bytes, SHA256 `f647eb82a0bc1a4552be37da33bc9113e29586316f5347b9f9d3729c22262584`, MIME application/wasm. Actual public 390px delivery rewards -1,+4, total3; discount .5 return1 and repeated delivery Random totals -4,2,1,3 mean .5 verified independently.
- [Directory link](https://snowch.github.io/labs) verified live after [directory PR #458](https://github.com/snowch/snowch.github.io/pull/458) and [directory deployment](https://github.com/snowch/snowch.github.io/actions/runs/47510692817).
- Whole-course checkpoint identified comparison history and narrow numeric display as usability improvements for Chapter 3, not teaching blockers. Offline installation and the rest of the epic remain outstanding.
