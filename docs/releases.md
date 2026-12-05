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

## 0.3.0 — Chapter 3 (published)

- [PR #20](https://github.com/snowch/reinforcement-learning-lab/pull/20), exact approved head `9b54f2c3d16a94a74633cb596646c2e89221b55a`, main `ef6009e1788c550b85535d5978259506d0101228`.
- [Exact PR CI](https://github.com/snowch/reinforcement-learning-lab/actions/runs/47512040412) and [main deployment](https://github.com/snowch/reinforcement-learning-lab/actions/runs/47512377878) succeeded; 138 browser tests across six projects, 25 engine tests and asset parity. Independent local 115/115 Chromium/Firefox tests passed.
- Independent mathematical oracle verified 19,846 native and WASM transitions each across 676 cases, 176,748 UCB scores (maximum difference below 9e-16), and 216 repeat traces each backend. Downloaded source rebuilt 25 tests, native drift repeat matched genuine browser archive.
- [Independent learner review](https://github.com/snowch/reinforcement-learning-lab/pull/20#issuecomment-7436863962) completed all four lessons at four viewports: sample-mean update, exploration limits, optimism vs observed means, UCB score, drift boundary 20/21, retained eight comparisons and raw export. No learning-superiority claim; online learning comparisons are distinct from frozen evaluation.
- Published 0.3.0 manifest (38 assets) byte-identical to reviewed artifact, WASM 8809 bytes, MIME application/wasm, SHA256 `78a8fa092a7bccdb1920e9616fb20e998a0f813cb8af0b6b20ec9925cf539d15`. Real public 390px five-decision study trace rewards 1,0,1,1,1 total4, expected pseudo-regret1.5, no errors. Independent live drift and UCB comparisons also passed.
- Thirteen original lessons live. Project A, contextual bandits and true held-out policy evaluation follow in Chapter 4; offline, curves, neural methods and other projects remain outstanding.

## 0.4.0 — Chapter 4 and Project A (published)

- [PR #21](https://github.com/snowch/reinforcement-learning-lab/pull/21), reviewed exact head `e316a70cb351d66453e5423d01dc71e398f11d9e`, main `41156347670cea5c88f56a36176857f6e0776b8a`.
- [Exact PR CI](https://github.com/snowch/reinforcement-learning-lab/actions/runs/47513651582) and [main deployment](https://github.com/snowch/reinforcement-learning-lab/actions/runs/47514021906) succeeded: all 192 browser test cases, 32 engine and 10 personal-data unit tests, reproducible full engine source archive clean rebuild and byte-identical WASM. Independent local 160/160 Chromium/Firefox tests passed.
- Independent numerical oracle: 6128 contextual transitions, 96 frozen fits, 1536 held-out trials each backend. Actual frozen fitting and heldout evidence, disjoint seeds, immutable training snapshot/map; native source archive replay exactly matched exported browser data.
- [Independent technical](https://github.com/snowch/reinforcement-learning-lab/pull/21#issuecomment-7437089667) and [learner/privacy](https://github.com/snowch/reinforcement-learning-lab/pull/21#issuecomment-7437105144) reviews: four-viewport contextual and real standalone voluntary-record workflows, synthetic QA records only, dated pending/zero/skip, override, separate metrics/origin, no data in URLs/requests, import/export, storage fallback and confirmed clear/delete with hidden DOM cleanup. Local browser storage is not encryption or cross-origin/account access control; the actual tool makes no human causal claims.
- Published manifest (54 assets) byte-identical to reviewed release, WASM 11443 bytes, MIME application/wasm, SHA256 `7e47a6d3a898de23f1b1c3db27b3d27b0f67f71098c6312ef1c90ee56c0cf1e8`. Actual 390px public context prepared Practised at step0, first Recall reward1, next New, no page errors; standalone tool loaded at width390.
- [Adaptive study project](https://snowch.github.io/reinforcement-learning-lab/projects/adaptive-study/) and [local study journal](https://snowch.github.io/reinforcement-learning-lab/tools/study-experiment/) public. Seventeen original lessons. Whole-course checkpoint linked #22 and #23 for progress/notes and retained frozen results; later projects, planning/control, neural methods, offline and final audit remain outstanding.

## 0.5.0 — Chapters 5–6 (published)

- [PR #24](https://github.com/snowch/reinforcement-learning-lab/pull/24), main `1682ce47f708208228eb88533cf6c171fb035e1c`; [verified deployment](https://github.com/snowch/reinforcement-learning-lab/actions/runs/47516718119). 258 browser cases, 42 engine/10 personal-data unit cases. Independent 44 public new-case browser checks and full learner review. 26 lessons.

## 0.6.0 — Chapters 7–8 (published)

- [PR #26](https://github.com/snowch/reinforcement-learning-lab/pull/26), exact approved head `4cde2f3ed05ea9ec87f3a5eb37def0a6dd116d6a`, main `80c0ced29fbe0ef8ba11bbaf2ae839a7007ae12f`. [Exact PR CI](https://github.com/snowch/reinforcement-learning-lab/actions/runs/47533544929) 402 browser cases; [main deployment rerun](https://github.com/snowch/reinforcement-learning-lab/actions/runs/47534251562) success. Independent public QA32/32 and full four-width educational review, all133 files matched manifest. Actual Python/Gymnasium and real PyTorch/SB3 DQN/PPO qualification (128 training steps each, parameter changes, frozen evaluation) on published site. 34 lessons.
- [Public QA review](https://github.com/snowch/reinforcement-learning-lab/pull/26#issuecomment-7440124888), [public learner review](https://github.com/snowch/reinforcement-learning-lab/pull/26#issuecomment-7440371379).

## 0.7.0 — Chapter 9 (published)

- [PR #27](https://github.com/snowch/reinforcement-learning-lab/pull/27), exact approved head `c121e9e679bbd06a5fde62145537562eece003a0`, main `fb76ba38d1de7f04045aac7f193f9cf80a9a2ed7`. [Exact PR CI](https://github.com/snowch/reinforcement-learning-lab/actions/runs/47535020996) 456 browser cases and [main deployment](https://github.com/snowch/reinforcement-learning-lab/actions/runs/47535941393) success. Independent public QA24/24, full four-width learner review and all154 asset lengths/hashes and 42 MIME/CORS checks. 39 lessons and optional Read this Python reference.
- [Public QA](https://github.com/snowch/reinforcement-learning-lab/pull/27#issuecomment-7440249301), [public learner review](https://github.com/snowch/reinforcement-learning-lab/pull/27#issuecomment-7440558448).

## 0.8.0 — Chapters 3–4 code-first retrofit (published)

- [PR31](https://github.com/snowch/reinforcement-learning-lab/pull/31), exact approved head `9f511217046eee7630ad60bc8f80b025a9033f42`, main `307ec491f973c05909376b4c97c62997f634ebc4`. [Exact CI](https://github.com/snowch/reinforcement-learning-lab/actions/runs/47559525936) 516 browser cases and [main deployment](https://github.com/snowch/reinforcement-learning-lab/actions/runs/47560683462) passed. Seven converted primary lessons, 21 actual Python source drafts, 183 public assets exact and independent public QA44/44. See [public learner review](https://github.com/snowch/reinforcement-learning-lab/pull/31#issuecomment-7444305291).

## 0.9.0 — Chapters 5–6 code-first retrofit (published)

- [PR32](https://github.com/snowch/reinforcement-learning-lab/pull/32), exact approved head `9287ada95ddc212eb6c3e28f259c53cd71d2b310`, main `4ee8e51b6fee03316286094559827d0d69b79e25`. [Exact CI](https://github.com/snowch/reinforcement-learning-lab/actions/runs/47560709748) 570 browser cases and [main deployment](https://github.com/snowch/reinforcement-learning-lab/actions/runs/47561921492) passed. Nine converted primary lessons, 27 actual Python source drafts, all 219 public assets exact and independent public QA44/44. See [public learner review](https://github.com/snowch/reinforcement-learning-lab/pull/32#issuecomment-7444481459). Original native inspectors and personal tool preserved.
