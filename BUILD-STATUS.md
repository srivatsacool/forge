# FORGE build status

## Steps 0–11 complete (v1 · Direct Gemini `v1` API, LangGraph & Live Weather Feeds Deferred to Phase 2)

### Current state on 19 December 2026

All v1 frontend, authoritative backend, pure-Python controlled procurement workflow, and direct Gemini `v1` read-only decision analyst milestones are complete and verified:

- **Step 8 (Authoritative Python Engine + FastAPI & Storage + Live Wiring):**
  - Pure-Python simulation (`server/forge_server/domain/`) passed 33/33 locked tests with zero diffs against `contracts/golden.v1.json` and all 8 browser parity recordings (`reports/backend/browser-parity.v1.json`).
  - FastAPI + SQLAlchemy 2.0 + Alembic + SQLite WAL/PostgreSQL (`server/forge_server/api/`) passed 11/11 API tests covering OpenAPI (17 paths exported to `reports/backend/api/openapi.json`), migrations, projection integrity, idempotency-before-version, 409 conflicts, stop/review races, rollback atomicity, replay/branch/audit redaction, WS reconnect/gap-fill, buyer/observer auth, and 6-thread SQLite concurrency.
  - Frontend wired via same-origin `/api/v1` Vite proxy (`vite.config.ts`), `RemoteSimulationPort` (`web/simulation/remote.ts`), and connected-mode stale/disconnected/observer UI gating (`web/bridge.ts`, `web/main.tsx`, `web/visual/App.tsx`, `web/visual/components/TopBar.tsx`, `web/visual/components/FuturesHud.tsx`, `web/operator/Operator.tsx`). Browser local demo mode remains the default when `?mode=connected` is omitted.
- **Step 9 (Revised — Pure-Python Controlled Procurement & Submission Service, No LangGraph):**
  - Built `server/forge_server/workflow/` (`WorkflowAdapter` protocol, `DeterministicDecisionPipeline`, `ProcurementSubmissionService`).
  - Enforces stop-epoch serialization, 30-simulated-minute approval validity, quote-hash/total binding, Paint unverified-unit block before arithmetic, Gasket open-PO monitoring, and business-key uniqueness `(run_id, material, decision_revision)` preventing concurrent duplicate orders even across distinct `commandId`s.
- **Step 10 (Revised — Google AI Studio Decisions API, Zero Output Tokens, Zero-Cost Default):**
  - Built `server/forge_server/ai/gemini_client.py` calling `POST https://generativelanguage.googleapis.com/v1beta/decisions:create` directly via `httpx` (`gemini-decision-1` / `gemini-decision-2`, `x-goog-api-key` header, typed `noul`/`choice`/`score` questions, calibrated confidence threshold `0.75`, 12s timeout, session call cap, `FORGE_AI_ENABLED=0` default).
  - Exposed read-only `POST /api/v1/runs/{run_id}/decisions/{decision_id}/analyze` (returning calibrated supplier probabilities, confidence, and disruption severity) and updated `GET /api/v1/models` to advertise `deterministic-rules-v1` + `gemini-decision-1`.
  - Guardrails verified in mocked CI tests: closed-set supplier choice + forged choice rejection, low-confidence → mandatory buyer review escalation, timeout fallback (`flagReview=true`), zero output tokens, and mid-call `stopEpoch` discard.
  - Opt-in live smoke script at `server/scripts/gemini_smoke.py` (reads `server/.env.local`; unrun live without key, zero paid usage incurred).
- **Step 11 (Challenge, Launchers & Future Roadmap):**
  - Backend: `uv run --project server --locked pytest server/tests -q` passed **49/49** tests.
  - Frontend: `pnpm typecheck`, `pnpm lint` (0 warnings), `pnpm test` (**39/39** unit tests), `pnpm build` (production bundle), and Playwright Chrome verification passed.
  - Added `start-demo.ps1` (no-key browser demo), `start-integrated.ps1` (FastAPI + Vite connected stack), `server/.env.example` (no secrets), `DEMO-SCRIPT.md` (5-step walkthrough & architecture), and `ROADMAP.md` (Phase 2 blueprint for **LangGraph `StateGraph` orchestration** and **live IMD/RSS weather & news feeds**).
  - Outstanding limitations: live PostgreSQL execution via `server/compose.yaml` is unverified on this host because Docker is unavailable; live Gemini API smoke test is opt-in pending `GEMINI_API_KEY` in `server/.env.local`.

### Step 7 frontend sign-off record

The mobile camera and sticky action fixes are present. QA replaced per-route Playwright handles with locator waits. The principal removed the component scene's recurring Fiber portal subscription by mounting the foreground as a detached primitive, fixed the offline build output path and added an offline stop-after-approval consent regression test.

- Production passed typecheck, lint, 36 unit tests, build and all 30 Chrome tests (2.0 min). The 30 captures across six viewport sizes passed without browser or network errors. Craft compared all five native-size references. See [Step 7 report](reports/frontend/STEP-7.md) and [Playwright log](reports/frontend/production-final.log).
- Ten resets and camera tours passed on the rebuilt app. The final Factory samples held at 275 DOM nodes, 643 listeners, 11 textures and 229 geometries. See [cycle results](reports/frontend/cycles/cycles-diagnostics.json). Earlier failed probes below are historical.
- Helium `ctx_c2c55fa685f3` completed the Factory and Component revision. Reviewed its live desktop and portrait captures against the references. The expanded perimeter and warmer surfaces improve depth. The Component background is brighter, with a clearer pump inlet and intact labels. Factory draws fell from 241 to 201. The worker measured 57 FPS at 1672×941 and 39 FPS at 1080p on Intel UHD 630, up from the earlier 31 FPS at 1080p. The portrait curb seam and partly covered inbound-order row remain visible in the evidence. See [Factory and Component review](reports/frontend/factory-review/REPORT.md).
- Helium `ctx_3cfbb539c0e3` completed the regional map revision. Reviewed the updated desktop and mobile captures. The new terrain and route colors, storm, flooded crossing and depot details improve the scene, with 46 draws in the default view, down from 86. All 15 depots still uses 82 draws. The principal fixed two portrait Decision bugs by restoring the PolyTrail pin and keeping the Late arrival pill inside the timeline. The portrait browser regression and Decision suite passed on the preceding candidate. See [Map and Decisions review](reports/frontend/map-review/MAP-REVIEW.md).
- Production acceptance passed on the final combined source. Typecheck, lint, 36 unit tests, build, 31 Chrome tests, 30 captures across six viewport sizes, Craft comparison and ten reset cycles all passed. The longer 1080p measurements on Intel UHD 630 averaged 55.5 FPS in Factory, 51.6 in Supply Map, 56.9 in Decisions and 56.6 in Futures. Factory-return counts held at 189 geometries, 13 textures, 277 DOM nodes and 643 listeners. See [Step 7 report](reports/frontend/STEP-7.md).
- The verified frontend source and offline build are in [the Step 7 checkpoint](reports/forge-frontend-step7.zip), validated as a 232-entry archive. This workspace has no Git repository. Step 8 starts in `server/` with a separate Python project. The browser simulation remains the default.

## Historical investigation and handoffs

### Step 7 resource investigation, principal retest

The PMREM render target cleanup is present. On an isolated Vite build, ten cycles held at 11 textures and 229 geometries. The original verifier still showed +495 DOM nodes and +29 listeners per cycle. Its startup console error was a missing service worker in the custom build directory. Fixed `tools/offline.ts` to follow Vite's resolved output directory, verified the 30-file manifest and passed ESLint.

The principal repeated the same journey on that build with the corrected service worker and a scratch verifier replacing per-screen `waitForSelector` element handles with locator waits. Across ten measured cycles, listeners stayed at 643 with zero console and network errors. DOM nodes still rose 279 → 297 and post-GC heap rose 18.2 → 22.6 MB. Despite the original thresholds passing, this trend requires investigation. Evidence in `reports/frontend/cycles-pmrem/` and `reports/frontend/cycles-locator/`. QA has both paths. Rerun the final verifier against the rebuilt production preview before acceptance.

### Step 7 initial resource growth

`ctx_9ca0a2cf78cd` completed the verifier, but the initial production build failed the resource check. The warmup and ten resets completed with one canvas, 229 geometries on return, no reloads or WebGL context loss, and no browser or network errors. From measured cycle 1 to 10 the Factory return grew from 13 to 22 textures, 1,263 to 5,709 DOM nodes, 701 to 962 listeners and 18.1 to 22.9 MB of post-GC heap. Evidence is in `reports/frontend/cycles-probe/cycles-diagnostics.json`.

- Visual revision `ctx_177c33ce8805` completed. Reviewed native Futures and all five portrait captures. The new desktop scene reached 46 FPS at 1717×916 with a warmer floor, shadows and tighter framing. The mobile header fits and the full pump is visible, but the lower cards still obscure the film roll and flooded crossing. Follow-up `ctx_08e5f9c627da` owns portrait framing, access to primary actions and disposal of the whole PMREM render target in HeroComponentStage. QA `ctx_a5387d15adde` is tracing DOM/listener retention and checking the impact of the automation harness. The cause is unconfirmed until measured again.
- After corrections rebuild and rerun `node tests/verify-cycles.mjs --url http://127.0.0.1:4173 --out-dir reports/frontend/cycles` on the new preview alongside the remaining acceptance checks.

### Futures regression results and remaining Step 7 checks

- Helium `ctx_bf0a3b868f4b` completed `tests/e2e/futures.spec.ts`. All 6 Chrome tests passed in 45.2 s on a private Vite dev server. The live source now uses `wait` and the audit shows Day 2 at 08:05 for C. All three handoffs kept ₹2,00,000 available and 0 shipped. The earlier build in dist predates these fixes.
- Helium `ctx_9ca0a2cf78cd` owns `tests/verify-cycles.mjs` and a private preview probe of ten reset and camera cycles. Visual revisions remain with `ctx_177c33ce8805`. Rebuild after the visual report, run the complete production suite (29 tests), six-viewport captures, Craft comparison and cycle verification before signing off.

### Principal review of initial Futures build

- `ctx_82ee2b7d6b91` delivered a single WebGL renderer, three scissored panes, Day 5 film totals of 60/100, 100/100 and 80/100, and 36 FPS at 1920×1080 on Intel UHD 630. `ctx_03cb3662e457` verified 15 dev captures across three sizes, including native 1717×916 Futures. The six-viewport production matrix and Craft review are still pending.
- Principal checks before revisions passed with `pnpm typecheck`, `pnpm lint`, `pnpm test` (36/36), and `pnpm build` (large bundle warning). Reviewed the Factory and Futures reference pairs and mobile captures of all five screens. The current Futures scenes need lighting, depth and framing improvements. Mobile controls and important parts of the factory and pump are clipped.
- Correction to the original worker brief: Branch C must use review action `wait`. The current `hold` clears reassessment timers. Freeze forecasts across clock ticks and guard against stale choices.
- Current Helium follow-ups: `ctx_177c33ce8805` owns corrections per `.orca-tasks/futures-revision.md`, and `ctx_bf0a3b868f4b` owns Playwright coverage per `.orca-tasks/futures-regression.md`. Receipts in `.orca-tasks/8c54863e-33bd-45a5-a7fc-1e3bf3f08ed3/`. Review both before rebuilding and running full Step 7. No backend yet.

### Initial Helium handoff (historical)

Orca confirmed both local Antigravity `gemini-helium` workers ready at high effort in run `run_46f37949e4a3`. Receipts are in `.orca-tasks/577c3c33-18f9-4f9d-9d2e-4c3e6ff02e3e/`.

- `ctx_82ee2b7d6b91` resumed `task_85fa42bb3322` for the Futures screen and visual verification per `.orca-tasks/futures.md`.
- `ctx_3c735acf29c3` completed the capture runner. The partial Chrome run through Decisions on the existing build used one canvas with zero page, console or network errors. Intel UHD 630 recorded 37/57/39/50 FPS for Factory, Component, Supply Map and Decisions respectively. See `reports/frontend/probe/capture-diagnostics.json`. Factory and Map fell short of the 50 FPS target in this sample.
- Confirmed the first four PNGs measure 1672×941 and Futures measures 1717×916. Helium follow-up `ctx_03cb3662e457` owns native-size browser capture, updated triptych checks and stricter validation in `tests/capture-frontend.mjs`. Run `node tests/capture-frontend.mjs` against the production preview, then `./tests/compare.ps1` after integration.
- Next, review the worker evidence, compare the triptych with 05-futures.png, resolve gaps and run the full Step 7 gate on a fresh production build.

The user selected Antigravity Gemini Helium for both roles. Sonnet hit its usage limit during Step 5. Orca confirmed `ctx_a12e03a6e4fe` stopped and exited. Preserve the partial `web/visual/futuresModel.ts`, `scene/futuresBridge.ts` and `scene/FuturesTriptychScene.tsx` work. The Futures screen still needs integration and browser verification. The second worker owns capture tooling only. The principal retains the acceptance decision. No backend before Step 7 passes.

Workspace is D:/Brain/07_Research/forge. The reference kit is ../FORGE-Orca. No other project directories are dependencies.
Read MASTER-PROMPT.md and ASSET-PLAYBOOK.md, visually inspected all five PNGs in sequence and confirmed the installed local Orca guide and both high effort profiles. Craft Anything CLI 0.6.1 is present. Generation budget and spend are both $0. No real orders or public deployment.

| Owner | Scope |
| --- | --- |
| Principal | Contracts, seeds, lockfile, app integration, review, BUILD-STATUS.md, eventual graph, authority and system tests |
| Antigravity gemini-helium (visuals) | Visuals, geometry, assets, cameras, performance and eventual connected view |
| Antigravity gemini-helium (verification) | Browser workflow capture and diagnostics |

From forge/ use `pnpm install --frozen-lockfile`, `pnpm dev` (http://127.0.0.1:5173), `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build`, `pnpm test:e2e` (starts loopback preview on 4173, installed Chrome). Use `./tests/compare.ps1` after canonical captures exist.

### Last verified baseline

Pinned pnpm 10.33.0 and lockfile. Typecheck and lint passed. Vitest passed 5 contract tests. Vite production build and Playwright passed 1 inventory smoke test with no external requests. Inter import fixed to use bundled index.css. Craft CLI help archived and identical control passed at 1672×941 in forge-assets.cany with zero differing pixels. No app-to-reference claims yet.

### Supplier seed correction and approval semantics

Hydrogen identified a discrepancy between the seed and the vendor table. Corrected Elastix and CoatSphere to medium risk. Added a regression covering the explicit risk assignments of all 15 suppliers. `pnpm exec vitest run tests/contracts.test.ts` passed 6 tests and `pnpm exec eslint contracts tests/contracts.test.ts` passed. Paint 40 L normal/urgent scoring and review flags are now verified in `tests/simulation/step6-edge-cases.test.ts`.

Confirmed to Hydrogen that review approval gives 30 simulated minutes of authorization without spending. Submit must revalidate and atomically consume the authorization on simulated issuance. Eligible autonomous actions use their own path.

### Work queue

Latest dispatches on the same two Antigravity conversations (receipts in .orca-tasks/093a943e-5cf7-4379-85a7-dab9c0476b04/).

- Neon `ctx_6e0274b20077` completed Step 4 Part 2 `/decisions/:decisionId` (`04-decisions.png`) and Supply Map static geometry batching (draw calls cut 63% from 235 to 86; Decisions 51 FPS @ 1672×941 / 37 FPS @ 1920×1080 on Intel UHD 630; Craft layout 0.365 / perceptual 0.174). Visually verified `1672x941`, `1366x768`, `1024x768`, `390x844`, and `confirm-sheet` captures; full gate passed (`pnpm typecheck`, `pnpm lint` 0 warnings, `pnpm test` 8 files / 36 tests, `pnpm build`).
- Gemini Helium workers hit their usage limit (resume ~05:36 IST). Stopped `ctx_278f5c4bc51e` and `ctx_6f9b73d192f5` and, per user choice, retried both tasks on Antigravity `claude-sonnet-5-5` (effort medium):
  - Sonnet Visuals `ctx_7987a0fb057a` hit its usage limit and was lost on a server restart; retried as `ctx_a12e03a6e4fe` (`task_85fa42bb3322`, Sonnet 5.5 medium) on `.orca-tasks/futures.md` (Step 5 Parallel Futures `/futures/:decisionId` single-renderer 3-viewport scissor triptych).
  - Sonnet E2E `ctx_fa0f9b0edeaf` (`task_68bc85e6ff87`) completed `tests/e2e/decisions.spec.ts` (4/4 Chrome tests passed in 32s, ESLint 0 warnings): Supply Map→Decisions single canvas with row switching and Hold/Approve/Submit, reject + steel +22%, gasket/paint/motor kit, non-WebGL fallback. Note: the Held pill is local state and resets on leaving /decisions. Total Playwright suite: 23 tests.

### Step 3 sign-off and integration check

Visually verified Neon's revised `02-component-1672x941.png`, `02-component-1366x768.png`, `02-component-1024x768.png`, `02-component-390x844.png`, `02-component-assembled.png`, and `02-component-max.png` against `02-component.png`. Blurred warehouse background, glossy volute, metallic bearings/impeller, glowing film roll, dual Bearings leader lines, live film inspector values, slider separation (0 / 0.85 / 1.0), exclusive foreground zoom, and 1366 non-overlap (inspector bottom 608px vs zoom top 631px) all verified. Fixed a live-clock transport stale-version race in `web/main.tsx` (retrying `pause`/`play`/`speed` on `Stale version` while keeping strict version checks on all procurement/state commands). Verified full gate: `pnpm typecheck`, `pnpm lint` (0 warnings), `pnpm test` (7 files, 32 tests), `pnpm build`, and all 14 Playwright Chrome E2E tests (`buyer-operations`, `entry`, `factory-integration`, `inspection`, `offline`, `operator`, `resources`). Note queued before Step 7: factory perimeter warmth/framing polish and narrow portrait pump cropping refinement.

### Component and integration review

Compared 02-component.png against the 1672×941, assembled and 1366×768 captures. Chrome confirmed the live film inspector numbers and the hidden Zoom In control at 1366. The factory remained too sharp behind the undersized hero. The first 1920×1080 sample was 23 FPS and the 42 draws measured only the foreground. Neon is addressing focus, scale, materials, timing gaps and clipping before 03.

Integrated compareHumanVsAutonomous in the Shift summary. Verified in Chrome that the separate autonomous simulation spends ₹3,750 and the original budget remains ₹2,00,000. Added tests/e2e/inspection.spec.ts and made fault toggles update synchronously. All 13 GLBs passed tests/assets.test.ts for hash, GLB header, dimensions and attribution. The previous production build passed the WebGL-disabled inventory test. The intentionally failed conveyor request made no second attempt on Retry, sent to Neon with tests/e2e/resources.spec.ts. A concurrent build caught transient HeroComponentStageProps and telemetry type errors mid-edit. Run a fresh full build and tests after the component patch lands. The ignored Vite scratch cache web/.cache/review is excluded from lint and distribution.

### Factory review and engine corrections

Reviewed 1672×941, 1920×1080 and 1366×768 revised captures, interaction evidence and the Craft report. The factory supports moving on to component work. Beacon at 69.2% X, one renderer, both station links, controls and audit access worked. No browser errors reported. Draws fell from 738 to 241 with 25,933 triangles and 215 geometries. Intel UHD 630 measured 46 FPS at 1672 and 39 FPS at 1920 with full shadows, below the 50 FPS target. Low power reported at 60 FPS by Neon. Craft layout 0.173 and perceptual 0.110 are diagnostics. Before Step 7 improve lighting, dock detail, landscaping and framing. The wide capture still crops the rear roof edge and reads 08:08. Recapture all sizes at the same 08:05 opening.

Hydrogen delivered the engine review fixes, scoped lint, typecheck and 29 passing tests in five files. Reviewed regressions for manual guards, +30 minute expiry, timing and evidence cache, early branch scheduling, equal-time parity and transaction rollback. The worker's final lint supersedes the concurrent unused import observation. Run full checks again at integration.

### Earlier integration record

Both local workers returned ready on run `run_46f37949e4a3` at high effort. Original receipts in .orca-tasks/ef83ea15-ef93-4805-a93a-2ff0db34fa35/.

1. Hydrogen `ctx_0ae2613cde33` delivered IndexedDB port, simulation, Zustand store and 24 passing tests including the 60/100/80 forecasts. Review found manual authorization, cache invalidation, journal and branch defects. Follow-up `ctx_1634b29d4b65` assigned .orca-tasks/engine-review.md.
2. Neon `ctx_ae65a9862bba` owns the factory. Inspected the art contact sheet and factory captures, including the 13 local Polyfork meshes. The first 1920 sample reported 21 FPS and 738 draws. Requested improvements in .orca-tasks/factory-polish.md and the Operator tools header action. Await fresh evidence. Inspect factory before component, map, decisions and futures in sequence.
3. Principal integrated direct imports, the simulation port, routing, offline production cache and operator tools in web/main.tsx, tools/offline.ts and web/operator/. Tools shortcut Alt+O. Fixed accessible combobox locators and a scenario reset race. Latest `pnpm build` passed with a bundle size warning. `pnpm test:e2e --trace off` passed all five current Chrome tests in 24.7 s. Covered opening, stop vs play/pause, persistent reload, offline model and credits reload, preview, audit JSON export, branch isolation, paint verification, spending policy and reconnect failure. This does not certify the remaining screens. Next review revised factory evidence and then release .orca-tasks/component.md to Neon after sign-off.
4. Step 7 still open. Capture the canonical PNGs under reports/frontend/ and repeat at desktop and fallback sizes, run Craft and manual comparison, profile and fix. Steps 8–11 locked until this passes. No live integrations tested.
