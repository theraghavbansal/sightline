# SIGHTLINE — Live Demo Walkthrough Guide

This guide covers both the **1-Minute Automated CLI Demo** and the **Interactive Web Observatory Demo**, following the exact five-stage pipeline:
`scene generation → question generation → validation → model evaluation → results & evidence`.

> **Recorded Walkthrough:** **[Watch 63s Narrated End-to-End Pipeline Demo (Google Drive)](https://drive.google.com/drive/folders/16reNND73pcrykHWBG_2NASTNJ_8_Ogzx?usp=drive_link)** — narrated pipeline walkthrough covering `npm run demo` CLI execution, un-antialiased pixel-mask geometry, automated tie-margin rejection (`7.84 px`), live OpenRouter `qwen/qwen2.5-vl-72b-instruct` failure traces, `-23.0 px` counterfactual boundary probing, `16/16` offline tests, and ZIP SHA-256 verification.

---

## Option A: Fast CLI End-to-End Demo (~35–45s)

Run a fresh, self-contained 5-stage pipeline in an isolated temporary SQLite database:

```bash
npm run demo
```

> **CLI Demo vs. Flagship Benchmark Scope:**
> - **CLI Quick Demo (`npm run demo`):** Generates **51 scenes & 51 tasks** (`3` tasks/category × `9` categories = `27` standard + `11` valid of `12` configured counterfactual pairs = `22` paired tasks + `2` un-scored warm-up tasks; **45 valid scored tasks** after excluding `4` invalid candidate tasks).
> - **Flagship Benchmark (`run_demo_flagship_01`, auto-seeded on first server boot / `npm run seed`):** Generates **138 total tasks** (`10` tasks/category × `9` categories = `90`, plus `23` valid of `24` configured counterfactual pairs = `46` paired tasks [`1` pair dropped pre-insertion by counterfactual contract validation], plus `2` un-scored calibration warm-up tasks). Excluding the `2` un-scored warm-up tasks leaves **`136` candidate tasks**, and excluding `5` invalid candidate tasks yields **`131` valid scored tasks**.

What `npm run demo` demonstrates live:
1. **[1/5 CONFIGURE]** Creates a reproducible run manifest (`seed = 20261205`, prompt SHA-256 hash).
2. **[2/5 SCENE & TASK GENERATION]** Generates 51 top-down warehouse CAD scenes (`PNG` + `SVG` + un-antialiased pixel masks) and 51 tasks across 10 categories + 11 instantiated counterfactual pairs.
3. **[3/5 VALIDATION & VISUAL-DEPENDENCE AUDIT]** Runs consistency, tie-margin, image-swap, and answer-balance checks, automatically rejecting and excluding ambiguous ties.
4. **[4/5 MODEL EVALUATION]** Evaluates visual probes alongside a blind text-only control using identical PNG bytes and prompt hashes with ground truth hidden.
5. **[5/5 RESULTS & COUNTERFACTUAL PROOF]** Prints accuracy with 95% Wilson CIs, sensitivity vs. invariance, a concrete counterfactual pair transition (`Forklift A` crossing the Restricted Zone boundary), and runs an automated **ZIP SHA-256 & solver re-verification audit**.

### Live Multimodal Model Evaluation (`npm run eval:live`)
Once you add a live key (`GEMINI_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`) to `.env`, run a standalone live VLM evaluation (60 tasks, 12 counterfactual pairs, strictly separated from synthetic baselines):
```bash
npm run eval:live
# or target a specific OpenRouter model:
npm run eval:live -- --model=openrouter:qwen/qwen2.5-vl-72b-instruct
```

To verify the full automated test suite (generator determinism, solvers, validity, and 20+ scene E2E test):
```bash
npm test
```

---

## Option B: Interactive Web Observatory Demo

### 1. Start the Application
```bash
npm run dev
```
- Open **http://localhost:5173** (or run `npm run build && npm --workspace apps/server run start` and open **http://127.0.0.1:3001**).
- First boot automatically seeds the 138-task flagship benchmark run (`run_demo_flagship_01`, seed `20261205`) using the real deterministic pipeline.
- *(Optional)* Click **API Key Vault** in the bottom-left sidebar to configure live Gemini, OpenAI, Anthropic, OpenRouter, or local Ollama/vLLM endpoints (stored strictly in server memory).

### 2. Five-Step Judge Walkthrough in the UI

1. **Scene Generation & Counterfactual Sandbox (`/configure`):**
   - Adjust **Layout** (`cross_aisle`, `bay_corridor`, `perimeter_loop`), **Challenge Operator** (`near_boundary`, `partial_occlusion`), and **Counterfactual Edit** (`move_across_zone_boundary`, `recolor_floor_theme`).
   - Click **Next Seed** and watch the Base and Modified SVGs, `SceneDiff`, and deterministic reference answers update live.
2. **Question Generation & Validation Inspection (`/scenes`):**
   - Filter by **Validity → Rejected / Invalid** to inspect tasks caught for `ambiguous_geometric_tie` (`margin = 7.84 px < 10 px`) or collision errors.
   - Switch back to **Passed**, select an `occlusion` task, toggle **Visibility %** on the canvas, and toggle **Reveal Reference GT (Admin Debug)** (kept hidden by default per §11.1).
3. **Fairness & Evaluation Lab (`/lab`):**
   - Click any executed model call row to verify the **Request & Fairness Inspector** (identical PNG `imageSha256`, `promptHash`, `temperature: 0`, and zero ground truth in payloads).
4. **Failure Inspector & Counterfactual Proof (`/inspector`):**
   - Switch to the **Counterfactuals** tab and select a paired containment or zone-boundary failure.
   - Compare **Base vs. Modified** scenes side-by-side with toggleable **Distances**, **Boundaries**, **Nav Graph**, and **Visibility %** vector overlays.
   - Notice the strict visual separation between **`MODEL RESPONSES (Observed Outputs)`** on the left and **`Reference answer (computed from scene)`** with exact solver geometry proof on the right.
5. **Results, Statistics & Reproducibility Export (`/results`):**
   - Inspect the **95% Wilson CI Forest Plot**, **Category Breakdown**, **Counterfactual Sensitivity vs. Invariance Quadrant**, **Paired Bootstrap & McNemar table**, and **RQ1–RQ5** cards.
   - Click **Verify Current Run Export ZIP** (or download `ZIP` / `JSONL` / `CSV`) and **Deterministic Replay** to prove 100% SHA-256 and solver reproducibility.
