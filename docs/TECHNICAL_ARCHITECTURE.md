# SIGHTLINE — Technical Architecture & Engineering Blueprint

## 1. System Overview: Seven Modular Engines

SIGHTLINE is built as a strictly deterministic, end-to-end TypeScript pipeline backed by Node 24 (`node:sqlite` + `@resvg/resvg-js` + Fastify) and a React 19 + Vite observability UI:

```
Configure Run (seed, taxonomy, difficulty, operators)
   ▼
1. SceneEngine        ──▶ Seeded Mulberry32 PRNG + constraint-based layout + NavGraph
   ▼
2. Mask & RenderEngine ─▶ Un-antialiased pixel visibility grid + deterministic SVG/PNG + SHA-256
   ▼
3. TaskEngine          ─▶ Template preconditions + counterbalanced wording + executable AST
   ▼
4. GroundTruthEngine   ─▶ Independent deterministic geometry/graph/mask solvers + proof evidence
   ▼
5. Counterfactual & ValidationEngine ─▶ Single-edit diff + change/invariance + image-swap + balance check
   ▼
6. Evaluation & ScoringEngine ─▶ Common blind adapter contract + JSON normalization + grounded error tags
   ▼
7. Analytics & ExportEngine ─▶ Wilson 95% CIs + Paired Bootstrap/McNemar + JSONL/CSV/ZIP + SHA-256 Audit
```

---

## 2. Deterministic Scene Generation & Coordinate Contract

- **PRNG (`apps/server/src/engines/prng.ts`):** `SeededRNG` implements Mulberry32 seeded via SHA-256 digest of `(seed, sceneId, generatorVersion)`. Identical inputs produce byte-identical JSON scene graphs and identical PNG SHA-256 hashes across runs and hosts.
- **Coordinate System:** Top-left origin `(0, 0)`, pixel units (`1024×768` default, `16 px = 1 meter`).
- **Layouts & Entities:** Supports three warehouse templates (`cross_aisle`, `bay_corridor`, `perimeter_loop`), typed zones (`restricted_zone`, `storage_zone`, `loading_bay`, `staging_zone`), aisle navigation graphs (`NavGraph` nodes + blocked edges), and oriented entities (`forklift`, `worker`, `pallet`, `rack`, `obstacle`, `exit`).
- **Collision & Counterfactual Safety:** Rejection sampling checks `minDistanceBetweenPolygons >= padding` and canvas margins, while reserving counterfactual landing zones across zone boundaries so secondary obstacles do not accidentally collide during counterfactual translation. Intentional overlaps occur exclusively for partial/full occlusion scenarios and are recorded in `scene.intentionalOverlaps`.

---

## 3. Un-Antialiased Mask Rasterizer & Rendering Correspondence

- **Rendering (`renderEngine.ts`):** Builds layered vector SVG (`layer-background`, `layer-aisles`, `layer-zones`, `layer-decorations`, `layer-objects`, `layer-labels`) with zero perspective shadows or geometry-distorting effects, then rasterizes PNG bytes via `@resvg/resvg-js`.
- **Un-Antialiased Visibility Masks (`maskRasterizer.ts`):** Antialiasing blends edge pixels and corrupts occlusion fractions. SIGHTLINE computes pixel ownership over an exact `width × height` integer pixel grid tested at pixel centers `(x + 0.5, y + 0.5)` sorted by ascending `zOrder`, recording:
  - `totalProjectedPixels`
  - `visiblePixels`
  - `visibleFraction = visiblePixels / totalProjectedPixels`
  - `occludedBy` (exact foreground object IDs)
- **Thresholds:** `VISIBILITY_THRESHOLD = 0.35`, `PARTIAL_OCCLUSION_MIN = 0.05`, fully occluded `<= 0.01`.

---

## 4. Independent Deterministic Ground Truth (`groundTruthEngine.ts`)

Reference answers are computed **exclusively** from the structured `SceneGraph` and un-antialiased mask stats—never from model outputs or LLM judges:

| Solver | Method & Edge-Case Semantics |
|---|---|
| `polygon_intersection` | Exact Sutherland-Hodgman convex polygon clipping (`clipConvexPolygons`), computing `intersectionArea`, `containmentRatio`, signed `boundaryMarginPx`, and explicit `any_intersection` vs. `center_inside` semantics. |
| `polygon_containment` | Full containment check requiring `containmentRatio >= 0.995` AND `minBoundaryMargin >= 0` across all vertices. |
| `euclidean_nearest` / `distance_comparison` | Euclidean centroid distances with explicit tie policy (`TIE_EPSILON_PX = 10.0 px`). Candidates closer than `10 px` set `tieDetected = true` so validation rejects ambiguous tasks. |
| `graph_reachability` | Dijkstra shortest unblocked path over `NavGraph`, treating any edge with `blocked === true` as impassable. |
| `multi_step_reachable_nearest` | Compositional solver: (1) filters exits reachable via unblocked aisles, (2) ranks visible workers by Euclidean distance to reachable exits, (3) enforces `TIE_EPSILON_PX`. |
| `visibility_count` / `occlusion_count` | Counts objects strictly against un-antialiased `visibleFraction` masks. |
| `unanswerable_occlusion` | Verifies target `visibleFraction <= 0.02` beneath an opaque canopy rack and sets ground truth `shouldAbstain = true`. |

---

## 5. Counterfactual Testing & Validation (`counterfactualEngine.ts`, `validationEngine.ts`)

1. **Counterfactual Pair Contract:**
   - Clones base scene and applies **exactly one** transformation (`move_across_zone_boundary`, `move_across_containment_boundary`, `toggle_route_blocker`, `shift_nearest_candidate`, `occlude_target_object`, `recolor_floor_theme`, `shift_irrelevant_clutter`).
   - Records a machine-readable `SceneDiff` (`field`, `before`, `after`, `summary`).
   - Independently solves both base and modified scenes: **rejects** `change` pairs whose ground truth failed to flip, **rejects** `invariant` pairs whose ground truth mutated, and rejects any pair causing unintended collisions or ties.
2. **Task Validity Checks:**
   - `scene_consistency`: unique IDs, canvas bounds, zero unintended collisions.
   - `unambiguous`: no geometric ties (`tieMarginPx >= 10 px`).
   - `render_correspondence`: image width/height + SHA-256 match scene metadata.
   - `image_required` (Image-Swap Check): explicitly distinguishes `passed` (alternate scene produced a different ground-truth answer), `failed` (alternate scenes checked without finding an opposing state), and `not_tested` (`passed: false`, emitted when no compatible alternate scene exists in the batch—never marked `passed` by omission).
   - `counterfactual_purity`: verifies diff contract on paired tasks.
   - Tasks failing validation are stored with machine-readable reasons (`validity_evidence_json`) and **excluded from headline metrics**.

---

## 6. Model Evaluation Fairness, Security & Statistical Methodology

- **Common Blind Adapter Contract:** `evaluate(imagePngBytes, promptText, config)` receives **zero** `sceneGraph` or `groundTruth` fields. Every model receives identical PNG bytes, identical prompt hash (`SHA-256`), `temperature = 0`, randomized per-model task order, and strict JSON output schema `{"answer": <value_or_null>, "abstained": <boolean>}`.
- **API Errors vs. Model Mistakes:** Provider/network errors (`status = "error"`) are excluded from the accuracy denominator and reported separately (`api_failure_rate`), while unparseable or ambiguous outputs (`status = "invalid"`) are preserved and flagged (`format_invalid`).
- **Key Security & Deployment Controls (`apps/server/src/security.ts`):**
  - Provider API keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`) live solely in server memory / `.env`—never sent to browser bundles, logs, or exports. `scrubSecrets()` redacts token patterns before any export writes to disk or downloads.
  - CORS restricts browser origins to loopback hosts (`localhost`, `127.0.0.1`, `[::1]`) or explicit `SIGHTLINE_ALLOWED_ORIGINS` entries (`isAllowedCorsOrigin`).
  - Mutating routes in `routes/runs.ts` and `routes/settings.ts` (`POST /api/settings/providers`, `/api/runs`, `/api/runs/:id/generate`, `/api/runs/:id/validate`, `/api/runs/:id/evaluate`, `/api/runs/:id/:action`, `/api/runs/:id/replay`, `/api/demo/judge-run`, `/api/preview/scene`, `/api/audit/verify-bundle`, `/api/runs/:id/verify-export`) enforce sliding-window rate limiting and `requireProtectedMutationGuard`.
  - A server-wide `onRequest` hook in `apps/server/src/index.ts` enforces `requireProtectedReadGuard` / `requireProtectedMutationGuard` across all `/api/*` endpoints (except `/api/health`) and warehouse scene `/assets/*.{png,svg,json}` files: zero-config browsing works on `127.0.0.1` loopback when `SIGHTLINE_ADMIN_TOKEN` is unset, while binding to any non-loopback `HOST` without `SIGHTLINE_ADMIN_TOKEN` returns `403` (or `401` without matching `Authorization: Bearer` / `x-sightline-admin-token` when configured). Do not expose the server directly to the public internet without setting `SIGHTLINE_ADMIN_TOKEN` behind HTTPS reverse-proxy authentication.
- **Statistics (`analyticsEngine.ts`):**
  - Every proportion reports `k / n` and a **95% Wilson score confidence interval**.
  - Paired model comparisons compute **2,000-resample Paired Bootstrap 95% CIs** for $\Delta \text{Acc}$ and continuity-corrected **McNemar p-values** over shared non-error tasks.
- **Reproducibility & ZIP Verification (`exportEngine.ts`):** Every run saves an immutable `manifest.json` (seed, engine versions, prompt hash, config, model identifiers) and supports deterministic replay plus ZIP bundle re-import (`verifyExportBundle`) that checks every PNG's SHA-256 checksum and re-executes every deterministic solver against the bundled scenes.

---

## 7. Known Limitations

- Synthetic top-down 2D CAD imagery isolates geometric/logical visual reasoning; high scores do not imply robustness on natural RGB warehouse photography or certify industrial safety.
- Built-in baselines (`synthetic_simulator`) are lightweight PNG pixel-blob heuristics for offline verification; real model capability evaluations require live VLM APIs configured in the Server Key Vault or `.env`.
- Category slices with small sample counts (`n < 20`) display low-sample warnings and wide confidence intervals.

---

## 8. Declared Components, Model Choices, Variation Strategy & Verified Fixes

### Core Assumptions
- Orthogonal 2D top-down CAD projection (`1024×768` pixels, scale `16 px = 1 m`) with axis-aligned/oriented polygons and zero perspective distortion.
- Explicit ambiguity and visibility guards: `TIE_EPSILON_PX = 10.0 px`, `VISIBILITY_THRESHOLD = 0.35`, `PARTIAL_OCCLUSION_MIN = 0.05`, fully occluded `<= 0.01`.
- Uniform blind adapter inference: `temperature = 0`, `maxTokens = 120`, `imageDetail = "high"`, and strict JSON schema `{"answer": <value_or_null>, "abstained": <boolean>}`.

### Reused Open-Source Components & Runtime Requirements
- **Runtime:** Node.js (`v24.18.1` verified locally, built-in `node:sqlite` `DatabaseSync` and `node:test`), TypeScript `^5.8.3` (`apps/server`, `apps/web`), cross-platform `@rollup/wasm-node@4.70.0` override.
- **Backend (`apps/server/package.json`):** `fastify` (`^5.3.3`), `@fastify/cors` (`^11.0.0`), `@fastify/multipart` (`^9.0.3`), `@fastify/static` (`^8.1.1`), `@resvg/resvg-js` (`^2.6.2` SVG-to-PNG rasterizer), `jszip` (`^3.10.1`), `zod` (`^3.24.2`).
- **Frontend (`apps/web/package.json`):** `react` (`^19.1.0`), `react-dom` (`^19.1.0`), `react-router-dom` (`^7.6.0`), `vite` (`^7.3.8` build verified), `@tailwindcss/vite` (`^4.1.7`), `lucide-react` (`^0.511.0`), `clsx` (`^2.1.1`), `tailwind-merge` (`^3.3.0`).

### Model Choices & Declared Providers
- **Live Frontier VLM Evaluated (`run_live_vlm_eval`):** `qwen/qwen2.5-vl-72b-instruct` invoked via OpenRouter's OpenAI-compatible Chat Completions endpoint (`openai_compatible` adapter) to benchmark a capable multimodal vision-language model on precise spatial/route/containment reasoning (`22/33 = 66.7%` valid accuracy, `0` API errors).
- **Offline Baseline Controls (`sim:*`):** `sim:cv-spatial-alpha`, `sim:cv-counting-beta`, and `sim:text-only-control` run deterministically offline without network keys to verify heuristic vs. spatial blind spots, counterfactual sensitivity gaps, and text-only guess rates—strictly separated from live VLM reporting.
- **Configured Adapter Interfaces:** Gemini, OpenAI, Anthropic, and OpenAI-compatible endpoints are implemented behind the common blind adapter interface (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY` read solely from local `.env` or runtime memory).

### Task Variation Strategy (Behavioral, Not Paraphrased)
SIGHTLINE generates non-paraphrased structural variation across four orthogonal axes:
1. **Taxonomy Families (`10`):** `counting`, `spatial`, `zone_relation`, `containment`, `route_reasoning`, `comparison`, `occlusion`, `multi_step`, `abstention`, and paired `counterfactual`.
2. **Difficulty Tiers (`4`):** `easy`, `medium`, `hard`, `expert` controlling scene entity density, rack occluders, and route blockers.
3. **Challenge Operators (`5`):** `none`, `near_boundary`, `partial_occlusion`, `high_density`, `irrelevant_clutter`.
4. **Counterfactual Regimes (`2`):** single-edit answer-changing transforms (`move_across_zone_boundary`, `move_across_containment_boundary`, `toggle_route_blocker`, `shift_nearest_candidate`, `occlude_target_object`) paired with ground-truth-preserving transforms (`recolor_floor_theme`, `shift_irrelevant_clutter`).

### Documented Manual Fixes & Fault-Detection Verification
- **Counterfactual Contract & Count Alignment:** Resolved `138` total (`2` un-scored warm-up + `136` candidate non-warm-up) minus `5` rejected invalid tasks = `131` valid scored arithmetic, and documented the pre-insertion rejection of `1` of `24` configured counterfactual pairs (`23` inserted: `14` change + `9` invariance).
- **Parameterized Prompt Metadata:** Replaced the static `boolean` example placeholder in manifest creation with `buildFairEvaluationPromptTemplate()` (`base.ts`) so manifests explicitly document dynamic per-task `answerType` (`boolean | integer | entity_id | abstain`) schema injection and per-request SHA-256 hashing.
- **Deployment Route & Data-Access Hardening:** Added `requireProtectedMutationGuard` + sliding-window rate limits to all mutating routes in `routes/runs.ts` (`POST /api/runs`, `generate`, `validate`, `:action`, `/api/preview/scene`, `/api/audit/verify-bundle`, `verify-export`) and added an `onRequest` hook in `index.ts` enforcing `requireProtectedReadGuard` / `requireProtectedMutationGuard` beyond loopback.
- **Deliberate Fault / Perturbation & Regression Tests (`npm test`, `16/16` offline):** Verified seed determinism (`9.1.1`), renderer pixel correspondence (`9.1.5`), equidistant tie fault injection (`9.2.2`, `9.3.3` confirming failed tasks are excluded), metamorphic rotation/translation invariance (`9.2.3`), counterfactual change/invariance purity (`9.3.1`, `9.3.2`), prior-skew detection (`9.3.4`), security route denial without `SIGHTLINE_ADMIN_TOKEN` on non-loopback `HOST` (`security.test.ts`), and full end-to-end ZIP export/re-import solver verification (`9.4`). All 16 automated tests run 100% offline with zero external network calls or real API credentials.
