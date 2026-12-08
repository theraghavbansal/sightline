# SIGHTLINE — Visual Intelligence Crash-Test Lab

![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-24%20(native%20SQLite)-339933?logo=node.js&logoColor=white)
![React](https://img.shields.io/badge/React-19%20%2B%20Vite%207-61DAFB?logo=react&logoColor=black)
![Tests](https://img.shields.io/badge/Tests-18%2F18%20Passing-10B981)
![Ground Truth](https://img.shields.io/badge/Ground%20Truth-100%25%20Deterministic-22D3EE)
[![Live Demo](https://img.shields.io/badge/Live%20App-Render-06B6D4)](https://sightline-6g2e.onrender.com/)

> **Live Deployment:** **[https://sightline-6g2e.onrender.com/](https://sightline-6g2e.onrender.com/)**
> **Judge Demo Access Gate Token:** `teamtheArcode` *(Temporary hackathon evaluation token — no server-side LLM API keys are configured on the hosted instance; evaluators can browse the pre-seeded 131-task flagship benchmark, synthetic baselines, inspector overlays, and exports, or supply their own keys temporarily via **API Key Vault**.)*

> **Core promise:** Generate controlled visual challenges, verify answers from structured ground truth, test multimodal AI models on identical inputs, and expose *exactly* where their visual understanding breaks.

**A fluent visual answer can still be wrong.** Existing VLM demos rarely prove whether a model actually inspected the image, whether a single visual change flips its prediction, or which spatial capability failed. **SIGHTLINE** solves this with a reproducible synthetic warehouse benchmark factory whose answers are computed exclusively by **deterministic geometry, graph, and pixel-mask solvers**—never by the tested model and never by an LLM judge.

---

## Visual Proof: Controlled Counterfactual Crash-Testing

In flagship run `run_demo_flagship_01` (`seed = 20261205`), SIGHTLINE clones a warehouse CAD scene and applies **one controlled spatial edit** (`objects[pallet_1].cx: 697 -> 674`, `-23.0 px`) so Pallet `P1` straddles the border of Storage Zone B:

| Base Scene (`task_746ddf10b0f4`) | Modified Counterfactual (`task_a778386f6072`) |
|---|---|
| ![Base Scene](sample_benchmark/selected_examples/01_cf_change_base.png) | ![Modified Scene](sample_benchmark/selected_examples/02_cf_change_modified.png) |
| **Question:** *"Does Storage Zone B fully enclose all edges of Pallet P1 without crossing outside?"*<br>**Deterministic Solver (`polygon_containment`):** `true` (`containmentRatio = 1.0`, `minBoundaryMarginPx = +6 px`)<br>**CV-Probe Alpha:** `true` (correct) • **CV-Probe Beta:** `true` (correct) | **Controlled Diff:** `Pallet P1` shifted `-23.0 px` across left boundary.<br>**Deterministic Solver (`polygon_containment`):** `false` (`containmentRatio = 0.5952`, `minBoundaryMarginPx = -17 px`, `intersectionArea = 900 px²`)<br>**CV-Probe Alpha:** `false` (**correct**) • **CV-Probe Beta:** `true` (**FAILED** — `consistency`, `spatial_relation`) |

| Partial Occlusion Mask Audit (`task_0001f856131c`) | Unanswerable Abstention Probe (`task_9cb6e48d2649`) |
|---|---|
| ![Partial Occlusion](sample_benchmark/selected_examples/05_partial_occlusion.png) | ![Abstention Probe](sample_benchmark/selected_examples/07_abstention_hidden_target.png) |
| **Un-antialiased Mask Proof:** `forklift_B` has `708 / 1856` visible pixels (`visibleFraction = 0.3815`) under `rack_occluder_partial`; Ground Truth = `1`.<br>Alpha answered `3`; Beta answered `0` (`detection_visibility`, `counting`). | **Full Occlusion Proof:** `pallet_hidden_probe` has `0` visible pixels (`visibleFraction = 0`) beneath `rack_canopy_opaque`; Ground Truth = `ABSTAIN`.<br>Alpha guessed `"amber"` and Beta guessed `"left"` (`abstention` failure). |

---

## Hack2skill Submission Index

| Deliverable | Contents & Direct Links |
|---|---|
| **1. Runnable Source Code** | Full-stack TypeScript monorepo ([`apps/server`](apps/server), [`apps/web`](apps/web)), [`.env.example`](.env.example), zero API keys or secrets committed |
| **2. Sample Benchmark & Validation Evidence** | [`sample_benchmark/`](sample_benchmark/) — [`manifest.json`](sample_benchmark/manifest.json), [`tasks.jsonl`](sample_benchmark/tasks.jsonl), [`responses.jsonl`](sample_benchmark/responses.jsonl), [`validation_summary.json`](sample_benchmark/validation_summary.json), and 8 curated visual traces in [`selected_examples/`](sample_benchmark/selected_examples/) |
| **3. Evaluation Report & Failure Traces** | [`docs/EVALUATION_REPORT.md`](docs/EVALUATION_REPORT.md) (Flagship baselines) + [**`sample_benchmark/live_eval_report.md`**](sample_benchmark/live_eval_report.md) (Live `qwen/qwen2.5-vl-72b-instruct` OpenRouter run) + [`results.csv`](sample_benchmark/results.csv) + [`live_results.csv`](sample_benchmark/live_results.csv) |
| **4. Live App & End-to-End Demo** | **[Live Web Observatory (Render)](https://sightline-6g2e.onrender.com/)** (Demo token: `teamtheArcode`) • [63s Narrated Pipeline Walkthrough (Google Drive)](https://drive.google.com/drive/folders/16reNND73pcrykHWBG_2NASTNJ_8_Ogzx?usp=drive_link) • [`docs/DEMO_GUIDE.md`](docs/DEMO_GUIDE.md) — run `npm run demo` (~20s CLI proof, 51 scenes) or `npm run dev` (6-screen interactive lab, 138 flagship tasks) |
| **5. Presentation & Architecture** | [`docs/SIGHTLINE_Presentation.pdf`](docs/SIGHTLINE_Presentation.pdf) (11-slide hackathon deck) • [`docs/TECHNICAL_ARCHITECTURE.md`](docs/TECHNICAL_ARCHITECTURE.md) — 7 engines, exact math/solvers, fairness controls, security hardening, ZIP SHA-256 verification, and limitations |

> **Demo Walkthrough Recording:** **[Watch 63s Narrated End-to-End Pipeline Walkthrough (Google Drive)](https://drive.google.com/drive/folders/16reNND73pcrykHWBG_2NASTNJ_8_Ogzx?usp=drive_link)** — narrated end-to-end pipeline film covering seeded CLI generation (`npm run demo`), un-antialiased pixel-mask visibility, `7.84 px` tie-margin rejection, live OpenRouter `qwen/qwen2.5-vl-72b-instruct` route failure forensics, `-23.0 px` counterfactual boundary inspection, `16/16` offline tests, and ZIP SHA-256 verification (also see [`docs/DEMO_GUIDE.md`](docs/DEMO_GUIDE.md)).

---

## System Architecture: Seven Modular Engines

```mermaid
flowchart LR
    A["1. SceneEngine<br/>(Seeded PRNG + CAD Geometry)"] --> B["2. Mask & RenderEngine<br/>(SVG/PNG + Un-antialiased Grid)"]
    B --> C["3. TaskEngine<br/>(10 Families + AST Programs)"]
    C --> D["4. GroundTruthEngine<br/>(SAT Clip, Dijkstra, Ties, Masks)"]
    D --> E["5. Counterfactual & Validation<br/>(Diff Purity, Image-Swap, Balance)"]
    E --> F["6. Evaluation & Scoring<br/>(Blind Adapter Contract + Normalization)"]
    F --> G["7. Analytics & Export<br/>(Wilson CIs, Bootstrap, ZIP Audit)"]
```

### Task Taxonomy & Deterministic Solvers (10 Families)

| Category | Example Diagnostic Question | Deterministic Solver | Primary Capability |
|---|---|---|---|
| `counting` | How many visible forklifts are present? | `visibility_count` | Visibility-aware detection |
| `spatial` | Which visible worker is nearest to Exit 2? | `euclidean_nearest` (`TIE_EPS = 10px`) | Relative geometry + tie guard |
| `zone_relation` | Does Forklift A intersect the Restricted Zone? | `polygon_intersection` (Sutherland-Hodgman) | Exact polygon overlap |
| `containment` | Is Pallet P1 strictly inside Storage Zone B? | `polygon_containment` (`margin >= 0`) | Strict boundary containment |
| `route_reasoning` | Is Loading Bay reachable avoiding red X barriers? | `graph_reachability` (Dijkstra) | Aisle connectivity & blockers |
| `comparison` | Which of Forklift A or B is closer to Loading Bay? | `distance_comparison` | Comparative metric reasoning |
| `counterfactual` | Paired base vs. single-edit / invariant scenes | Paired solver + `SceneDiff` purity | Visual sensitivity & invariance |
| `occlusion` | How many forklifts are partially occluded? | `occlusion_count` (un-antialiased grid) | Pixel visibility fraction |
| `multi_step` | Nearest visible worker to an unblocked exit? | `multi_step_reachable_nearest` | Filtered graph + distance |
| `abstention` | Query targeting 100% occluded `Pallet Q` | `unanswerable_occlusion` (`vis <= 0.02`) | Recognizing missing evidence |

---

## Flagship Benchmark Snapshot (`run_demo_flagship_01`, `seed = 20261205`)

- **Dataset Validation:** `138` total generated tasks (`2` calibration warm-up tasks excluded before scoring + `136` non-warm-up candidate tasks) → **`131` valid scored tasks** (`5` non-warm-up tasks automatically rejected and excluded: `1` ambiguous geometric tie with `margin = 7.84 px < 10 px` and `4` scene collision failures). Answer priors balanced (`majorityClassBaseline = 48.1%`).
- **Counterfactual Pairs:** **`23` valid instantiated pairs** (`14` answer-changing pairs + `9` irrelevant-change invariance pairs = `46` paired tasks). `manifest.config.counterfactualPairs` configures `24` candidate pairs; `1` pair (`shift_nearest_candidate`, cycle slot 3) was dropped pre-insertion by `buildCounterfactualPair` contract checks before scoring, while all `23` inserted pairs (`46/46` tasks) passed validation.

| Model | Type | Accuracy (`k/n`) | 95% Wilson CI | CF Sensitivity | Invariance | Abstention Recall |
|---|---|---|---|---|---|---|
| **CV-Probe Alpha** (`sim:cv-spatial-alpha`) | Synthetic Baseline | **60.3%** (`79/131`) | `[51.8%, 68.3%]` | **42.9%** (`6/14`) | **66.7%** (`6/9`) | `14.3%` (`1/7`) |
| **CV-Probe Beta** (`sim:cv-counting-beta`) | Synthetic Baseline | **43.5%** (`57/131`) | `[35.3%, 52.1%]` | **14.3%** (`2/14`) | **44.4%** (`4/9`) | `0.0%` (`0/7`) |
| **Blind Text-Only Control** (`sim:text-only-control`) | Zero-Vision Control | **43.5%** (`57/131`) | `[35.3%, 52.1%]` | **21.4%** (`3/14`) | **11.1%** (`1/9`) | `14.3%` (`1/7`) |

- **Paired Statistical Significance (`n = 131` shared tasks):** Alpha outperforms Beta by **`+16.8 pp`** (2,000-resample Paired Bootstrap 95% CI `[+7.6, +26.0] pp`, `p = 0.0005`; McNemar `b=31, c=9`, `p = 0.0009`) and outperforms the Blind Text-Only Control by **`+16.8 pp`** (`p = 0.003`).
- *Note:* The table above covers **offline synthetic diagnostic baselines** (`sim:*`, zero GT leakage) only. Live API results below are reported strictly separately.

### Live Frontier VLM Evaluation (`qwen/qwen2.5-vl-72b-instruct` via OpenRouter)

- **Run ID & Model:** `run_live_vlm_eval` · `openrouter:qwen/qwen2.5-vl-72b-instruct` (`openai_compatible` adapter, `seed = 20261205`, parameterized prompt template SHA-256 `cabbb713e1b84b36...`; per-task prompts dynamically inject `answerType: boolean | integer | entity_id | abstain`).
- **Scope & API Health:** `34` tasks generated → **`33` valid scored tasks** (`1` rejected pre-scoring), **`0` API errors**, `1` invalid JSON/alias format error.
- **Observed Live Metrics:**
  - **Accuracy:** **66.7%** (`22/33`, 95% Wilson CI `[49.6%, 80.3%]`)
  - **Counterfactual Sensitivity / Invariance:** **40.0%** (`2/5`) · **66.7%** (`2/3`)
  - **Occlusion / Abstention:** **0.0%** (`0/2` on partial occlusion) · **100.0%** (`2/2` P/R abstention)
  - **Latency:** Mean **`1784 ms`** · P95 **`2727 ms`**
- **Concrete Observed Traces (Model vs. Deterministic GT):**
  - *Success (`task_62fedcfaacfe`, counterfactual/hard):* GT=`true` (`polygon_containment`) → Raw=`{"answer": true, "abstained": false}` (`2117 ms`).
  - *Failure (`task_c3a0813165b8`, multi_step/easy):* GT=`worker_1` (`multi_step_reachable_nearest`) → Raw=`{"answer": "W2", "abstained": false}` (`1511 ms`, failed `multi_step`, `route_graph`, `spatial_relation`).
  - *Failure (`task_b4f6b3f48612`, counterfactual/medium):* Forklift A intersection test: GT=`false` (`polygon_intersection`) → Raw=`{"answer": true, "abstained": false}` (`1219 ms`, failed `consistency`, `spatial_relation`).
- **Full Live Artifacts:** [`sample_benchmark/live_eval_report.md`](sample_benchmark/live_eval_report.md), [`live_manifest.json`](sample_benchmark/live_manifest.json), [`live_tasks.jsonl`](sample_benchmark/live_tasks.jsonl), [`live_analytics_summary.json`](sample_benchmark/live_analytics_summary.json), [`live_results.csv`](sample_benchmark/live_results.csv).

---

## Interactive Web Observatory & API

### Six Core UI Screens (`apps/web`)
1. **Overview (`/`):** KPI cards with denominators & Wilson CIs, Forest plot, 5-step proof guide, recent runs, and 1-click live demo trigger.
2. **Configure (`/configure`):** Full experiment builder (seed, taxonomy, difficulty bands, adversarial operators, model adapters) + **Live Interactive Warehouse & Counterfactual Sandbox**.
3. **Scene Explorer (`/scenes`):** Task/validity browser (including `Rejected / Invalid` filter), clickable object visibility masks, and an explicitly guarded **"Reveal Reference GT (Admin Debug)"** spoiler toggle.
4. **Evaluation Lab (`/lab`):** Live SSE call stream, Pause/Resume/Cancel controls, and Request & Fairness Inspector (verifies image SHA-256 and prompt hashes).
5. **Results (`/results`):** Forest, Category, Difficulty, and Counterfactual Quadrant charts, Paired Bootstrap/McNemar table, `RQ1–RQ5` synthesis, Run-to-Run comparison, Deterministic Replay, and `JSONL`/`CSV`/`ZIP` Export + Re-Import SHA-256 Auditor.
6. **Failure Inspector (`/inspector`):** Side-by-side counterfactual canvases with toggleable vector overlays (**Distances**, **Boundaries**, **Nav Graph**, **Visibility %**) and strict UX separation between **`MODEL RESPONSES (Observed Outputs)`** and **`Reference answer (computed from scene)`**.

### Key Backend Endpoints (`apps/server`)
`POST /api/runs` • `POST /api/runs/:id/generate` • `GET /api/runs/:id/tasks` • `POST /api/runs/:id/validate` • `POST /api/runs/:id/evaluate` • `GET /api/runs/:id/stream` (SSE) • `GET /api/runs/:id/results` • `GET /api/tasks/:id` • `GET /api/runs/:id/export` (`jsonl|csv|zip`) • `POST /api/runs/:id/replay` • `GET /api/runs/:id/compare/:otherId` • `POST /api/runs/:id/verify-export` • `POST /api/audit/verify-bundle` • `GET /api/audit/self-test`

---

## Quick Start

### 1. Prerequisites & Install
Requires **Node.js ≥ 22** (verified on Node `v24.18.1` with native `node:sqlite`).

```bash
npm install
```

### 2. Optional Live VLM Keys (Server-Side Only)
Copy `.env.example` to `.env` for live providers (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_COMPAT_BASE_URL`), or enter keys inside the UI **API Key Vault** modal (held strictly in server memory—never returned to clients, logs, or exports).

### 3. Run the Demo or Full App
```bash
# Option 1: Fast 5-stage CLI demo (51 scenes/tasks, 11 instantiated counterfactual pairs, 45 valid scored + 51/51 ZIP SHA-256 audit)
npm run demo

# Option 2: Live external VLM evaluation (60 tasks; requires GEMINI_API_KEY, OPENROUTER_API_KEY, OPENAI_API_KEY, or ANTHROPIC_API_KEY in .env)
npm run eval:live

# Option 3: Interactive full-stack development mode (API :3001 + Vite UI :5173; auto-seeds 138 flagship tasks: 2 warm-up + 136 candidate -> 131 valid)
npm run dev

# Option 4: Production single-server mode (http://127.0.0.1:3001)
npm run build
npm --workspace apps/server run start

# Option 5: Public / Docker / Render deployment (sets HOST=0.0.0.0 + Access Gate UI)
SIGHTLINE_ADMIN_TOKEN=choose-a-strong-secret docker compose up -d --build
```
*First server startup automatically runs the full deterministic pipeline to seed `run_demo_flagship_01` (`138` total tasks = `2` un-scored warm-up + `136` non-warm-up candidate tasks; `5` invalid rejected → `131` valid scored) into local SQLite (`apps/server/data/sightline.db`, or `/data/sightline.db` in containers).*

### 4. Verification, Tests & Sample Regeneration
```bash
npm run typecheck       # Strict TypeScript checks across apps/server and apps/web
npm test                # Automated tests (generator, solvers, validity, security/cookie guards, prompt metadata, E2E ZIP audit)
npm run build           # Server typecheck + Vite production bundle
npm run export:samples  # Regenerate sample_benchmark/ directly from SQLite
```

### 5. Security & Public Deployment Notes
- **Zero-config local mode:** Default host is `HOST=127.0.0.1` (`PORT=3001`) with loopback CORS; the UI opens immediately without prompts.
- **Public deployment (`Dockerfile`, `docker-compose.yml`, `render.yaml`):** When `HOST=0.0.0.0` (or when `SIGHTLINE_ADMIN_TOKEN` is set), mutating endpoints (`/api/runs`, `generate`, `validate`, `evaluate`, `replay`, `judge-run`, `preview/scene`, `verify-export`, `/api/settings/providers`) and API keys remain protected behind `SIGHTLINE_ADMIN_TOKEN` (via Bearer header, `x-sightline-admin-token`, or HMAC-signed `HttpOnly` cookie from `/api/auth/login`). Set `SIGHTLINE_PUBLIC_READONLY=true` alongside `SIGHTLINE_ADMIN_TOKEN` for password-free read-only judging while keeping mutations and provider keys locked. Always host behind HTTPS in production.

---

## Repository Structure

```text
e:\Hack2Skills\
├── apps/
│   ├── server/
│   │   ├── src/
│   │   │   ├── db/            # SQLite schema & repository (node:sqlite)
│   │   │   ├── engines/       # Scene, Mask, Render, Task, GroundTruth, Counterfactual, Validation, Eval, Scoring, Analytics, Export
│   │   │   │   └── adapters/  # Gemini, OpenAI, Anthropic, OpenAI-Compatible, Blind PNG Baseline Probes
│   │   │   ├── routes/        # Fastify REST + SSE + Bundle Audit endpoints
│   │   │   ├── scripts/       # seedDemo.ts, demoPipeline.ts, generateSubmissionPack.ts
│   │   │   └── tests/         # generator.test.ts, solvers.test.ts, validity.test.ts, security.test.ts, e2e.test.ts
│   └── web/                   # React 19 + Vite 7 + Tailwind v4 Observatory & Evidence Canvas
├── docs/                      # EVALUATION_REPORT.md, TECHNICAL_ARCHITECTURE.md, DEMO_GUIDE.md
├── sample_benchmark/          # Verified JSONL, CSV, manifest, validation report, and PNG/SVG/trace examples
├── scripts/dev.mjs            # Unified dev launcher
├── .env.example               # Server-side API key template (no secrets committed)
└── package.json               # Workspace scripts + @rollup/wasm-node override
```

---

## Responsible Claims & Known Limitations

- SIGHTLINE evaluates multimodal reasoning strictly on **synthetic 2D top-down CAD warehouse scenes**. Scores do **not** certify real-world industrial safety, replace human inspection, or guarantee transfer to photographic imagery.
- Difficulty bands (`easy` → `expert`) are initial structural design hypotheses calibrated against pilot runs.
- Small category slices (`n < 20`) carry wide 95% Wilson confidence intervals and trigger automatic low-sample warnings in analytics and exports.
