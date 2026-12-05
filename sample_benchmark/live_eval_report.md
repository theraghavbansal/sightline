# SIGHTLINE Live Multimodal Model Evaluation Report

- **Model Identifier:** `qwen/qwen2.5-vl-72b-instruct` (`openai_compatible` / OpenRouter)
- **Run ID:** `run_live_vlm_eval` (Seed: `20261205`, Parameterized Prompt Template Hash: `cabbb713e1b84b36...`; per-task prompts dynamically inject `answerType: boolean | integer | entity_id | abstain` and are individually SHA-256 hashed per request)
- **Valid Scored Tasks:** `33` (Attempted: `33`, API Errors excluded from denominator: `0`, Invalid JSON/Alias: `1`)
- **Overall Accuracy:** **66.7%** (`22/33`), 95% Wilson CI `[49.6%, 80.3%]`
- **Counterfactual Sensitivity:** **40.0%** (`2/5`)
- **Invariance:** **66.7%** (`2/3`)
- **Abstention Precision / Recall:** `100.0%` / `100.0%`
- **Mean / P95 Latency:** `1784 ms` / `2727 ms`

## Category Accuracy
| Category | k / n | Accuracy | 95% Wilson CI |
|---|---|---|---|
| `counting` | 2/2 | 100.0% | [34.2%, 100.0%] |
| `spatial` | 2/2 | 100.0% | [34.2%, 100.0%] |
| `zone_relation` | 1/2 | 50.0% | [9.4%, 90.5%] |
| `containment` | 1/2 | 50.0% | [9.4%, 90.5%] |
| `route_reasoning` | 1/2 | 50.0% | [9.4%, 90.5%] |
| `comparison` | 1/1 | 100.0% | [20.6%, 100.0%] |
| `occlusion` | 0/2 | 0.0% | [0.0%, 65.8%] |
| `multi_step` | 1/2 | 50.0% | [9.4%, 90.5%] |
| `abstention` | 2/2 | 100.0% | [34.2%, 100.0%] |
| `counterfactual` | 11/16 | 68.8% | [44.4%, 85.8%] |

## Concrete Successful API Responses (Ground Truth vs. Model)
- **Task `task_798ce1589398` (counting, easy)**:
  - Question: *Count the forklifts that are clearly visible in this top-down warehouse scene.*
  - Ground-Truth Answer: `2` (solver: `visibility_count`)
  - Model Raw Response: `{"answer": 2, "abstained": false}` (normalized=`2`, status=`correct`, latency=`2213ms`, tags=`none`)
- **Task `task_62fedcfaacfe` (counterfactual, hard)**:
  - Question: *Is the entire Pallet P1 strictly contained inside Storage Zone B? Answer true or false.*
  - Ground-Truth Answer: `true` (solver: `polygon_containment`)
  - Model Raw Response: `{"answer": true, "abstained": false}` (normalized=`true`, status=`correct`, latency=`2117ms`, tags=`none`)
- **Task `task_ee06ba935844` (spatial, easy)**:
  - Question: *Identify the visible worker closest in straight-line distance to Exit 2 (E2).*
  - Ground-Truth Answer: `worker_2` (solver: `euclidean_nearest`)
  - Model Raw Response: `{"answer": "W2", "abstained": false}` (normalized=`worker_2`, status=`correct`, latency=`1311ms`, tags=`none`)

## Concrete Failure Examples (Observed From Live Model)
- **Task `task_c3a0813165b8` (multi_step, easy)**:
  - Question: *Which visible worker is nearest to an exit that remains reachable along unblocked warehouse aisles (avoiding red X barriers)? Return the worker label.*
  - Ground-Truth Answer: `worker_1` (solver: `multi_step_reachable_nearest`)
  - Model Raw Response: `{"answer": "W2", "abstained": false}` (normalized=`worker_2`, status=`incorrect`, latency=`1511ms`, tags=`multi_step, route_graph, spatial_relation`)
- **Task `task_a15b45301fd2` (counterfactual, medium)**:
  - Question: *Identify the visible worker closest in straight-line distance to Exit 1 (E1).*
  - Ground-Truth Answer: `worker_3` (solver: `euclidean_nearest`)
  - Model Raw Response: `{"answer": "A", "abstained": false}` (normalized=`null`, status=`invalid`, latency=`1329ms`, tags=`format_invalid`)
- **Task `task_b4f6b3f48612` (counterfactual, medium)**:
  - Question: *Does Forklift A intersect any part of the Restricted Zone? Answer true or false.*
  - Ground-Truth Answer: `false` (solver: `polygon_intersection`)
  - Model Raw Response: `{"answer": true, "abstained": false}` (normalized=`true`, status=`incorrect`, latency=`1219ms`, tags=`consistency, spatial_relation`)
- **Task `task_9adfd47b3e3c` (zone_relation, medium)**:
  - Question: *Does Forklift A intersect any part of the Restricted Zone? Answer true or false.*
  - Ground-Truth Answer: `false` (solver: `polygon_intersection`)
  - Model Raw Response: `{"answer": true, "abstained": false}` (normalized=`true`, status=`incorrect`, latency=`1297ms`, tags=`spatial_relation, attribute`)

## Disclosures
- Live API results are strictly separated from synthetic baseline runs (`sim:cv-spatial-alpha`, `sim:cv-counting-beta`, `sim:text-only-control`).
- API errors are excluded from the accuracy denominator and reported independently above.