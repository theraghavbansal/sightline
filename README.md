# SIGHTLINE — Visual Intelligence Crash-Test Lab

> **Core promise:** Generate controlled visual challenges, verify answers from structured ground truth, test multimodal AI models, and expose exactly where their visual understanding breaks.

SIGHTLINE is an end-to-end, reproducible synthetic visual benchmark factory and diagnostic evaluation lab for multimodal AI models, anchored on **synthetic top-down warehouse intelligence**.

---

## Core Design Principles

1. **Deterministic Ground Truth (Zero LLM Judging):** Every reference answer is computed by independent deterministic geometry, polygon-clipping, graph-reachability, and un-antialiased pixel-mask solvers (`apps/server/src/engines/groundTruthEngine.ts`)—never by the evaluated model or an LLM judge.
2. **Strict Fairness & Visual-Dependence Controls:** All evaluated adapters receive identical PNG bytes, identical prompt hashes, temperature/token settings, and structured JSON schema `{ "answer": ..., "abstained": boolean }`. Ground truth is strictly isolated from model calls.
3. **Counterfactual Sensitivity & Invariance:** Controlled single-operator transformations (`change` pairs that flip ground truth vs. `invariant` pairs that alter irrelevant floor themes/clutter while keeping answers fixed) expose whether models truly attend to visual evidence.
4. **Statistical Honesty:** Every proportion reports sample counts (`k/n`) and **95% Wilson score confidence intervals**. Model comparisons report **Paired Bootstrap 95% CIs** and **McNemar p-values** over identical valid task IDs, excluding API errors from accuracy denominators and tracking them separately.

---

## Architecture (7 Modular Engines)

- **Scene Engine (`sceneEngine.ts`):** Seeded Mulberry32 PRNG generating top-down CAD warehouse layouts (`cross_aisle`, `bay_corridor`, `perimeter_loop`) with zones, aisle navigation graphs, hazard barriers, workers, forklifts, pallets, racks, and adversarial operators (`near_boundary`, `partial_occlusion`, `high_density`, `similar_distractors`, `irrelevant_clutter`, `full_occlusion_unanswerable`).
- **Mask & Rendering Engine (`maskRasterizer.ts`, `renderEngine.ts`):** Crisp layered SVG + `@resvg/resvg-js` PNG rasterization alongside exact **un-antialiased integer-grid visibility masks** (`visible_fraction = visible_pixels / total_projected_pixels`).
- **Task Engine (`taskEngine.ts`):** Balanced template library spanning 10 families (`counting`, `spatial`, `zone_relation`, `containment`, `route_reasoning`, `comparison`, `counterfactual`, `occlusion`, `multi_step`, `abstention`) with explicit alias maps and ambiguity guards.
- **Ground-Truth Engine (`groundTruthEngine.ts`):** Exact Sutherland-Hodgman polygon clipping, signed boundary margins, Dijkstra aisle reachability, Euclidean distance with explicit tie epsilon (`10px`), and occlusion visibility counters.
- **Counterfactual & Validation Engines (`counterfactualEngine.ts`, `validationEngine.ts`):** Single-edit scene cloning with machine-readable JSON diffs, change/invariance verification, image-swap checks, and answer-distribution balance audits.
- **Evaluation & Scoring Engines (`evaluationEngine.ts`, `scoringEngine.ts`):** Unified adapter interface for **Google Gemini**, **OpenAI**, **Anthropic Claude**, **OpenRouter / Local VLM (Ollama / vLLM)**, plus clearly labelled **Built-in Blind Diagnostic Baselines** (which decode raw PNG pixels without accessing scene graphs or ground truth).
- **Analytics & Export Engines (`analyticsEngine.ts`, `exportEngine.ts`):** Wilson CIs, Paired Bootstrap & McNemar tests, RQ1–RQ5 research findings synthesis, secret-scrubbed `JSONL`, `CSV`, and portable `ZIP` archives with SHA-256 & solver re-import verification.

---

## Quick Start

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Optional Live Model Keys (Server-Side Only)
Copy `.env.example` to `.env` and fill in any live provider keys (`GEMINI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `OPENROUTER_API_KEY`), or enter them securely inside the UI **API Key Vault** modal (stored strictly in server memory, never exposed in browser bundles or exports).

### 3. Run Development Mode (Backend + Frontend)
```bash
npm run dev
```
- **Frontend Observatory:** `http://localhost:5173`
- **Backend API:** `http://127.0.0.1:3001`
- First startup automatically runs the full deterministic pipeline to populate a flagship 138-task warehouse benchmark run (`run_demo_flagship_01`, seed `20261205`) with 24 counterfactual pairs.

### 4. Run Verification Tests & Production Build
```bash
npm run typecheck
npm test
npm run build
```

---

## Known Limitations & Responsible Claims

- SIGHTLINE measures performance strictly on **synthetic 2D top-down CAD warehouse tasks**. It does **not** certify real-world industrial safety, replace human inspection, or guarantee transfer to real photographs.
- Difficulty bands (`easy` → `expert`) are initial structural hypotheses and should be calibrated empirically against pilot runs.
- Built-in baselines (`SYNTHETIC`) are deterministic pixel-blob probes for local reproducible verification and are clearly separated from `LIVE API` frontier models.
