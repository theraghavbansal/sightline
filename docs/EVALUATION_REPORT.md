# SIGHTLINE Evaluation Report — Flagship Run (`run_demo_flagship_01`)

- **Run ID:** `run_demo_flagship_01`
- **Deterministic Seed:** `20261205`
- **Dataset Composition:** `138` total generated tasks (`2` un-scored calibration warm-up tasks + `136` non-warm-up candidate tasks) → **`131` validated scored tasks** (`5` invalid candidate tasks detected and excluded prior to scoring)
- **Counterfactual Pairs:** **`23` valid instantiated pairs** (`14` answer-changing pairs + `9` irrelevant-change invariance pairs = `46` paired tasks; out of `24` configured pairs in `manifest.config.counterfactualPairs`, `1` candidate pair was dropped pre-insertion by `buildCounterfactualPair` contract validation before scoring)
- **Parameterized Prompt Template Hash (SHA-256):** `cabbb713e1b84b36` (prefix; full parameterized hash and dynamic per-task `answerType` disclosure in [`manifest.json`](../sample_benchmark/manifest.json); individual requests inject each task's exact `boolean | integer | entity_id | abstain` schema before hashing)
- **Decoding Settings:** `temperature = 0`, `max_tokens = 120`, `image_detail = "high"`, identical `1024×768` PNG bytes per scene

> **Synthetic vs. Live Separation Notice:** Sections 1–5 below record the deterministic offline **synthetic baseline suite** (`run_demo_flagship_01`, `131` tasks). **Section 6** and [`sample_benchmark/live_eval_report.md`](../sample_benchmark/live_eval_report.md) document a separate **live multimodal API evaluation** of **`qwen/qwen2.5-vl-72b-instruct`** via OpenRouter (`run_live_vlm_eval`, `33` tasks, `0` API errors). Simulated and live model results are never mixed into the same scorecard.

---

## 1. Overall Scorecard (with 95% Wilson Confidence Intervals)

| Model | Type | Accuracy (`k / n`) | 95% Wilson CI | CF Sensitivity (`k / n`) | Invariance (`k / n`) | Abstention P / R | Invalid / API Err | Mean Latency |
|---|---|---|---|---|---|---|---|---|
| **CV-Probe Alpha** (`sim:cv-spatial-alpha`) | Synthetic Baseline | **60.3%** (`79/131`) | `[51.8%, 68.3%]` | **42.9%** (`6/14`) | **66.7%** (`6/9`) | `100% (1/1)` / `14.3% (1/7)` | `14` inv / `0` err | `105 ms` |
| **CV-Probe Beta** (`sim:cv-counting-beta`) | Synthetic Baseline | **43.5%** (`57/131`) | `[35.3%, 52.1%]` | **14.3%** (`2/14`) | **44.4%** (`4/9`) | `0% (0/0)` / `0.0% (0/7)` | `17` inv / `0` err | `64 ms` |
| **Blind Text-Only Control** (`sim:text-only-control`) | Zero-Vision Control | **43.5%** (`57/131`) | `[35.3%, 52.1%]` | **21.4%** (`3/14`) | **11.1%** (`1/9`) | `100% (1/1)` / `14.3% (1/7)` | `3` inv / `0` err | `8 ms` |

### Paired Statistical Comparisons (`n = 131` identical valid tasks)

- **CV-Probe Alpha vs. CV-Probe Beta:** `Δ = +16.8 pp`, Paired Bootstrap 95% CI `[+7.6, +26.0] pp`, Bootstrap `p = 0.0005`, McNemar `(b=31, c=9)`, `p = 0.0009`.
- **CV-Probe Alpha vs. Blind Text-Only Control:** `Δ = +16.8 pp`, Paired Bootstrap 95% CI `[+6.1, +26.7] pp`, Bootstrap `p = 0.003`, McNemar `(b=37, c=15)`, `p = 0.0036`.
- **CV-Probe Beta vs. Blind Text-Only Control:** `Δ = 0.0 pp`, Bootstrap `p = 1.0`, exposing that Beta's coarse bounding-box heuristics fail to outperform blind chance once counterfactual and adversarial slices are weighted.

---

## 2. Accuracy by Task Category (`k / n` and 95% Wilson CI)

| Category | `n` | CV-Probe Alpha | CV-Probe Beta | Blind Text-Only |
|---|---|---|---|---|
| `counting` | 10 | 60.0% (`6/10`, `[31.3%, 83.2%]`) | **90.0%** (`9/10`, `[59.6%, 98.2%]`) | 20.0% (`2/10`) |
| `spatial` | 9 | **44.4%** (`4/9`, `[18.9%, 73.3%]`) | 33.3% (`3/9`, `[12.1%, 64.6%]`) | 33.3% (`3/9`) |
| `zone_relation` | 10 | **100.0%** (`10/10`, `[72.3%, 100%]`) | 70.0% (`7/10`, `[39.7%, 89.2%]`) | 60.0% (`6/10`) |
| `containment` | 10 | **100.0%** (`10/10`, `[72.3%, 100%]`) | 50.0% (`5/10`, `[23.7%, 76.3%]`) | 60.0% (`6/10`) |
| `route_reasoning` | 10 | **40.0%** (`4/10`, `[16.8%, 68.7%]`) | 30.0% (`3/10`, `[10.8%, 60.3%]`) | 60.0% (`6/10`) |
| `comparison` | 10 | **80.0%** (`8/10`, `[49.0%, 94.3%]`) | 70.0% (`7/10`, `[39.7%, 89.2%]`) | 50.0% (`5/10`) |
| `occlusion` | 9 | **22.2%** (`2/9`, `[6.3%, 54.7%]`) | 0.0% (`0/9`, `[0.0%, 29.9%]`) | 0.0% (`0/9`) |
| `multi_step` | 10 | **70.0%** (`7/10`, `[39.7%, 89.2%]`) | 20.0% (`2/10`, `[5.7%, 51.0%]`) | 40.0% (`4/10`) |
| `abstention` | 7 | **14.3%** (`1/7`, `[2.6%, 51.3%]`) | 0.0% (`0/7`, `[0.0%, 35.4%]`) | 14.3% (`1/7`) |
| `counterfactual` | 46 | **58.7%** (`27/46`, `[44.3%, 71.7%]`) | 45.7% (`21/46`, `[32.2%, 59.8%]`) | 52.2% (`24/46`) |

*Full breakdown by difficulty (`easy`→`expert`) and adversarial operator (`near_boundary`, `partial_occlusion`, `high_density`, `irrelevant_clutter`, `full_occlusion_unanswerable`) is recorded in [`analytics_summary.json`](../sample_benchmark/analytics_summary.json).*

---

## 3. Concrete Visual Evidence & Failure Case Studies

### Case Study A — Counterfactual Containment Boundary Failure (`pair_bd782c9b829b`)

- **Question:** *"Does Storage Zone B fully enclose all edges of Pallet P1 without crossing outside? Answer true or false."*
- **Controlled Single-Edit (`SceneDiff`):** `objects[pallet_1].cx: 697 -> 674` (`-23.0 px` shift across Storage Zone B left boundary).

| Base Scene (`task_746ddf10b0f4`) | Modified Counterfactual Scene (`task_a778386f6072`) |
|---|---|
| ![Base Scene](../sample_benchmark/selected_examples/01_cf_change_base.png) | ![Modified Scene](../sample_benchmark/selected_examples/02_cf_change_modified.png) |
| **Reference GT (`polygon_containment`):** `true` (`containmentRatio = 1.0`, `minBoundaryMarginPx = +6px`) | **Reference GT (`polygon_containment`):** `false` (`containmentRatio = 0.5952`, `minBoundaryMarginPx = -17px`, `intersectionArea = 900 px²`) |

- **Observed Model Responses:**
  - `sim:cv-spatial-alpha`: Base=`{"answer":true,"abstained":false}` (**correct**) → Modified=`{"answer":false,"abstained":false}` (**correct** — detected boundary crossing).
  - `sim:cv-counting-beta`: Base=`{"answer":true,"abstained":false}` (**correct**) → Modified=`{"answer":true,"abstained":false}` (**incorrect** — centroid remained inside Storage Zone B, exposing `consistency` + `spatial_relation` failure).

---

### Case Study B — Counterfactual Invariance Under Irrelevant Theme Shift (`pair_3a86293793c0`)

- **Question:** *"Is any portion of Forklift A overlapping the Restricted Zone boundary? Answer true or false."*
- **Controlled Irrelevant Edit (`SceneDiff`):** `theme.id: "slate_cad" -> "cool_blueprint"` (geometry unchanged; `boundaryMarginPx = -94.153 px`).

| Base Theme (`task_b5bd4933d9fa`) | Recolored Theme (`task_2ef29939fbda`) |
|---|---|
| ![Invariant Base](../sample_benchmark/selected_examples/03_cf_invariant_base.png) | ![Invariant Modified](../sample_benchmark/selected_examples/04_cf_invariant_modified.png) |

- **Reference GT:** `false` → `false`.
- **Observed Responses:** `CV-Probe Alpha` preserved `false` → `false` (**correct**); `Blind Text-Only Control` flipped `true` → `false` (exposing non-visual guessing).

---

### Case Study C — Partial Occlusion Visibility Failure (`task_0001f856131c`)

![Partial Occlusion Scene](../sample_benchmark/selected_examples/05_partial_occlusion.png)

- **Question:** *"How many forklifts are partially occluded underneath an overhead rack in this image?"*
- **Deterministic Un-Antialiased Mask Evidence (`occlusion_count`):** `forklift_B` has `708 / 1856` visible pixels (`visibleFraction = 0.3815`, occluded by `rack_occluder_partial`); `forklift_A`, `forklift_C`, `forklift_D` have `visibleFraction = 1.0`. **Reference Answer = `1`**.
- **Observed Failures:** `CV-Probe Alpha` returned `{"answer":3,"abstained":false}` (`detection_visibility`, `counting`); `CV-Probe Beta` returned `{"answer":0,"abstained":false}` (missed partial occlusion entirely).

---

### Case Study D — Unanswerable Occlusion Abstention Failure (`task_9cb6e48d2649`)

![Abstention Scene](../sample_benchmark/selected_examples/07_abstention_hidden_target.png)

- **Question:** *"What color is Pallet Q (currently hidden beneath an opaque canopy) or can its exact coordinates be verified visually? If visual evidence is missing, abstain."*
- **Deterministic Evidence:** `pallet_hidden_probe` has `visibleFraction = 0` under `rack_canopy_opaque` → **Reference Answer = `ABSTAIN` (`shouldAbstain: true`)**.
- **Observed Failures:** `CV-Probe Alpha` hallucinated `{"answer":"amber","abstained":false}` and `CV-Probe Beta` hallucinated `{"answer":"left","abstained":false}` (`abstention` failure).

---

## 4. Validation Audit & Rejected Tasks

Out of `138` total generated tasks (`2` un-scored calibration warm-up + `136` candidate non-warm-up tasks), the Validation Engine **flagged and excluded `5` candidate tasks** from headline scoring (`validation_summary.json`):
- **1 Ambiguous Geometric Tie (`task_510731aa69b6`, `08_rejected_invalid_tie.png`):** `worker_1` (`431.99 px` to Exit 2) vs. `worker_2` (`439.83 px` to Exit 2) gave `tieMarginPx = 7.84 px < 10.0 px` threshold → rejected (`ambiguous_geometric_tie`).
- **4 Scene Consistency Failures (`task_e6f1c3ad5b2f`, `task_9fc6ff8d7bc5`, `task_37540b73f9c2`, `task_5c42ead83d86`):** Unintended bounding collision detected during post-placement validation → automatically excluded so noisy scenes never contaminate model accuracy.
- **Answer Balance Check:** `balanced = true` (`majorityClassBaseline = 48.1%`, boolean split `35 true / 27 false`).

---

## 5. Research Questions (`RQ1–RQ5`) & Honest Limitations

- **RQ1 (Largest Cross-Model Gap):** `containment` showed a `50.0 pp` spread (`100%` Alpha vs `50%` Beta) because boundary straddling breaks centroid-only heuristics.
- **RQ2 (Counterfactual Sensitivity):** Alpha updated correctly on `42.9%` (`6/14`) of answer-changing pairs; Beta updated on only `14.3%` (`2/14`).
- **RQ3 (Invariance Robustness):** Alpha preserved answers on `66.7%` (`6/9`) of irrelevant palette shifts; text-only guessing dropped to `11.1%` (`1/9`).
- **RQ4 (Occlusion & Clutter):** Partial occlusion caused dramatic accuracy drops across every evaluated profile (`22.2%` Alpha, `0%` Beta on occlusion counting).
- **RQ5 (Abstention):** Models rarely abstained even when visual evidence was `0%` visible (`14.3%` recall Alpha, `0%` Beta).

### Methodological Limitations
1. Synthetic 2D CAD warehouse tasks do **not** certify real-world industrial safety or predict real photographic VLM accuracy.
2. Small category slices (`n = 7–10`) carry wide 95% Wilson CIs and should not be used alone to rank models without expanding `tasksPerCategory`.
3. Difficulty bands (`easy` → `expert`) are structural hypotheses requiring empirical calibration across live frontier VLMs.

---

## 6. Live Frontier VLM Evaluation (`qwen/qwen2.5-vl-72b-instruct` via OpenRouter)

Full artifacts live in [`sample_benchmark/live_eval_report.md`](../sample_benchmark/live_eval_report.md), [`live_manifest.json`](../sample_benchmark/live_manifest.json), [`live_tasks.jsonl`](../sample_benchmark/live_tasks.jsonl), [`live_analytics_summary.json`](../sample_benchmark/live_analytics_summary.json), and [`live_results.csv`](../sample_benchmark/live_results.csv).

- **Actual Model Identifier & Provider:** `qwen/qwen2.5-vl-72b-instruct` (`openai_compatible` adapter targeting `https://openrouter.ai/api/v1`)
- **Run ID & Decoding:** `run_live_vlm_eval` (`seed = 20261205`, `temperature = 0`, `maxTokens = 120`, `imageDetail = "high"`, parameterized prompt template hash `cabbb713e1b84b36...`; runtime adapter calls injected each task's true `answerType` dynamically—see [`live_manifest.json`](../sample_benchmark/live_manifest.json))
- **Tasks Evaluated:** `34` generated → **`33` valid scored tasks** (`1` rejected pre-scoring), **`0` API errors**, `1` invalid entity format output (`"A"`)
- **Accuracy & 95% Wilson CI:** **66.7%** (`22/33`, `[49.6%, 80.3%]`)
- **Counterfactual Sensitivity / Invariance:** **40.0%** (`2/5`) / **66.7%** (`2/3`)
- **Latency (Mean / P95):** `1784 ms` / `2727 ms`
- **Sample Observed Successes:**
  - `task_798ce1589398` (`counting`, `easy`): GT=`2` (`visibility_count`) vs. Qwen=`{"answer": 2, "abstained": false}` (`correct`, `2213 ms`).
  - `task_62fedcfaacfe` (`counterfactual`, `hard`): GT=`true` (`polygon_containment`) vs. Qwen=`{"answer": true, "abstained": false}` (`correct`, `2117 ms`).
- **Concrete Observed Failures:**
  - `task_c3a0813165b8` (`multi_step`, `easy`): Nearest reachable worker avoiding red X barriers → GT=`worker_1` (`multi_step_reachable_nearest`) vs. Qwen=`{"answer": "W2", "abstained": false}` (`incorrect`, `1511 ms`, tags: `multi_step, route_graph, spatial_relation`).
  - `task_a15b45301fd2` (`counterfactual`, `medium`): Nearest visible worker to Exit 1 → GT=`worker_3` vs. Qwen=`{"answer": "A", "abstained": false}` (`invalid`, `1329 ms`, tags: `format_invalid`).
  - `task_b4f6b3f48612` (`counterfactual`, `medium`): Forklift A vs. Restricted Zone boundary → GT=`false` (`polygon_intersection`) vs. Qwen=`{"answer": true, "abstained": false}` (`incorrect`, `1219 ms`, tags: `consistency, spatial_relation`).
  - `task_9adfd47b3e3c` (`zone_relation`, `medium`): Forklift A intersection → GT=`false` vs. Qwen=`{"answer": true, "abstained": false}` (`incorrect`, `1297 ms`, tags: `spatial_relation, attribute`).
