<div align="center">

<img src="web/public/forge.svg" alt="FORGE Logo" width="76" height="76" />

# FORGE

**3D Procurement Simulator Powered by a Deterministic Core & Decision LLM (`gemini-decision-1`)**

[![Live Demo](https://img.shields.io/badge/Live_Demo-forge.buildsrivatsa.qzz.io-ff7900?style=flat-square&logo=cloudflare&logoColor=white)](https://forge.buildsrivatsa.qzz.io)
[![CI & Deploy](https://img.shields.io/github/actions/workflow/status/srivatsacool/forge/ci-deploy.yml?branch=main&style=flat-square&label=CI%20%26%20Deploy)](https://github.com/srivatsacool/forge/actions/workflows/ci-deploy.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-52e7cb?style=flat-square)](LICENSE)
[![React 19](https://img.shields.io/badge/React-19-61dafb?style=flat-square&logo=react&logoColor=black)](https://react.dev)
[![Three.js](https://img.shields.io/badge/Three.js-R3F-000000?style=flat-square&logo=threedotjs&logoColor=white)](https://threejs.org)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-f38020?style=flat-square&logo=cloudflareworkers&logoColor=white)](https://workers.cloudflare.com)
[![Desktop Only](https://img.shields.io/badge/Display-Desktop_1024px%2B_Only-a78bfa?style=flat-square)](#desktop-only-display-requirement)

*A bridge floods. Steel spikes +22%. Stock says "40 units." 100 TORRENT P100 pumps are due by Day 5 on a ₹2,00,000 budget.*
*FORGE pairs a **deterministic procurement engine** (exact BOM math, hard eligibility gates, policy guardrails, and 3-pane parallel 3D futures) with Google's **Decision LLM (`gemini-decision-1`, 0 output tokens)** for calibrated closed-set quote scoring and risk escalation.*

</div>

---

<p align="center">
  <a href="docs/videos/brag.mp4">
    <img src="docs/images/brag-preview.gif" alt="FORGE — 3D Procurement Simulator & Decision LLM Launch Video Preview" width="100%" />
  </a>
  <br />
  <sub>
    ▶ <strong>Auto-playing highlight reel</strong> · Click above to watch the <a href="docs/videos/brag.mp4">full 1920×1080 HD video with sound (44s)</a>
  </sub>
</p>

## Why a Decision LLM — Not a Chatbot?

<p align="center">
  <img src="docs/images/decision-llm-vs-genai.jpg" alt="GenAI vs Decision LLM in FORGE" width="100%" />
</p>

Traditional Generative AI (GenAI) streams free-form text tokens. High-stakes procurement requires **deterministic, auditable math paired with structured, closed-set model judgments**.

| Dimension | GenAI (Generative / Chatbot LLM) | FORGE Architecture (Deterministic Core + `gemini-decision-1`) |
| :--- | :--- | :--- |
| **Model Output** | Free-form prose essay (`~480+ output tokens`) | Closed-set structured probabilities & confidence (`0 output tokens`) |
| **Math & Quantities** | Probabilistic — can hallucinate totals or MOQ packs | Exact integer Bill-of-Materials (BOM) & stock math in the deterministic core |
| **Gates & Guardrails** | Soft prompt hints that can be ignored | **6 hard supplier eligibility gates** + **6 enforceable policy guardrails** |
| **Shock Handling** | Suggests vague prose advice | Deterministic engine escalates `>10%` shocks (`+22%` steel) & blocks duplicate POs; `gemini-decision-1` flags evidence conflicts, severity (`0–3`), and low confidence |
| **Auditability** | Unstructured chat logs | Full deterministic replay, closed-set validation (forged IDs rejected), and 3-column shift ROI comparison |

---

## Live 3D Showcase

| 1. Cutaway 3D Procurement Floor | 2. Exploded `TORRENT P100` & BOM Math |
| :---: | :---: |
| <img src="docs/images/factory-3d.png" alt="FORGE 3D Factory Floor" /> | <img src="docs/images/exploded-pump.png" alt="Exploded TORRENT P100 Pump" /> |
| **3. Flooded 3D Supply Map & Risk Intel** | **4. Live `gemini-decision-1` Decision Panel** |
| <img src="docs/images/supply-map.png" alt="FORGE 3D Supply Map" /> | <img src="docs/images/decision-llm-live.png" alt="Live Gemini Decision LLM" /> |

<p align="center">
  <img src="docs/images/parallel-futures.png" alt="3-Pane Parallel 3D Futures" width="100%" />
  <br />
  <em>Step 5: Synchronized 3-Pane Parallel 3D Futures — compare Day 5 outcomes across Cheapest (PolyTrail: 60/100), Recommended (WrapNest: 100/100), and Wait 24h (WrapNest: 80/100) before committing capital.</em>
</p>

---

## Core Capabilities

- **5-Step Guided Procurement Pipeline:** `1. Factory` → `2. Part` → `3. Routes` → `4. Decide` → `5. Futures` with contextual tooltips and an interactive onboarding walkthrough.
- **Exact Calculation Inspector (3 Live Tabs):**
  - **Demand Math:** Transparent step-by-step BOM shortfall & pack rounding (`100 pumps × 4 m − 160 m stock = 240 m shortfall → 3 rolls`).
  - **Score & Gates:** Weighted 6-factor score breakdown (Normal & Urgent modes) plus **6 hard supplier eligibility gates** (*Specification valid*, *Approved supplier*, *Capacity check*, *Route & risk check*, *On-time delivery*, *Budget check*).
  - **Policy Guardrails:** **6 enforceable policy rules** (*Auto-order ceiling `≤ ₹50,000`*, *Price-rise review threshold `> 10%`*, *Unit verification*, *Duplicate PO lock*, *Route/evidence risk*, *Remaining budget*).
- **Read-Only Decision LLM Analyst (`gemini-decision-1`):** Called via Google's `v1beta/decisions` API whenever eligible supplier quotes exist. Returns `0` prose output tokens — only closed-set supplier probabilities, evidence-conflict probability, disruption severity (`0–3`), and review escalation on low confidence, with instant deterministic fallback if unavailable.
- **6 Procurement Crisis Scenarios:**
  1. **Film disruption** — East crossing bridge floods (`Flexora 1d → 4d`); reroute to `WrapNest` (`₹3,750`) before Day 3 stockout.
  2. **Normal bearings** — Clean baseline comparing naive opening stock (`40/100` pumps) vs. Guided approval vs. zero-click Autonomous mode (`100/100`).
  3. **Steel shock (+22%)** — Preferred vendor `FerroPeak` spikes `+22%`, breaching the `>10%` policy guardrail and requiring human sign-off.
  4. **Duplicate gasket PO** — Detects existing inbound PO coverage (`po-manual`) and blocks `₹4,800` in duplicate repeat spend.
  5. **Paint unit ambiguity** — Catches unverified raw stock count (`40` units) and hard-blocks ordering until the buyer clarifies units (`40 L` vs `40 drums`).
  6. **Monsoon crisis** — Compound multi-material disruption testing simultaneous route delays, stock pressure, and budget discipline.
- **3-Column Shift Outcome Scorecard:** Re-simulates the exact same seed to compare `Without AI (Naive)` vs. `Your Guided Run` vs. `Autonomous AI (Same Seed)` side-by-side (`pumps protected`, `₹ saved`, `guardrails enforced`).
- **True No-Slip 3D Conveyor Mechanics:** Synchronized roller angular velocity, tracker slats, robotic assembly arms, forklifts, and outbound freight trucks rendered in React Three Fiber.

---

## Architecture

```mermaid
flowchart LR
  UI["React 19 + R3F 3D UI\n(Desktop 1024px+ Gate)"] --> Engine["Deterministic Simulation Core\n(BOM Math · 6 Eligibility Gates · 6 Policy Guardrails · Parallel Futures)"]
  UI -->|"POST /api/v1/gemini/decide\n(Same-Origin · Closed-Set IDs)"| Worker["Cloudflare Worker Edge Proxy\n(worker/index.ts)"]
  Worker -->|"x-goog-api-key (Edge Secret)\nallowlisted model + 32KB cap"| Gemini["Google Gemini Decisions API\n(v1beta/decisions · gemini-decision-1 · 0 out tokens)"]
  Gemini -->|"Calibrated probabilities &\nconfidence (closed-set validated)"| Worker
  Worker --> UI
```

### Security Model
- **Zero Client-Side Secrets:** Production `GEMINI_API_KEY` lives exclusively in Cloudflare Worker encrypted secrets (`wrangler secret put GEMINI_API_KEY`). Optional BYOK keys entered in the **AI Engine modal** are kept strictly in browser `sessionStorage` and never persisted to `localStorage`, cookies, or git.
- **Hardened Edge Proxy (`worker/index.ts`):**
  - Enforces same-origin requests (`Origin` / `Sec-Fetch-Site`) whenever the deployment's server-side `GEMINI_API_KEY` is used (cross-origin calls without BYOK receive HTTP `403`).
  - Strict model allowlist (`gemini-decision-1`, `gemini-decision-2`), strict `questions` schema allowlist, streaming `32 KB` UTF-8 byte-limit reader, and closed-set candidate validation (forged model choices are rejected with HTTP `422`).
- **Security Headers Everywhere:** Both static SPA assets (`web/public/_headers`) and Worker API responses (`worker/index.ts`) ship `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `Permissions-Policy`. See [SECURITY.md](SECURITY.md) for disclosure guidelines.

---

## Desktop-Only Display Requirement

FORGE renders real-time 3D WebGL factory stages, multi-tab calculation matrices, and synchronized 3-pane parallel simulations. Mobile and narrow viewports (`< 1024 × 500 px`) are intentionally blocked via `DesktopOnlyGate` without mounting the 3D scene, instructing visitors to switch to a desktop or laptop display.

---

## Quick Start (Local Development)

### Prerequisites
- **Node.js 22+** & **pnpm 10+** (`corepack enable`)
- Optional: **Wrangler CLI** (`npx wrangler`) for local Cloudflare Worker edge testing

### 1. Install & Run Frontend
```bash
pnpm install
pnpm dev
```
Open `http://127.0.0.1:5173/factory` on a desktop browser (`>= 1024px` wide).
*(Note: without a local Worker or backend running, `/api/v1/gemini/decide` gracefully falls back to the built-in deterministic engine, or you can select **Default Deterministic AI** in the AI Engine modal.)*

### 2. Local Cloudflare Worker + Live Gemini Decision LLM (Optional)
```bash
cp .env.example .dev.vars
# Edit .dev.vars and add your GEMINI_API_KEY (never committed — gitignored)
pnpm build
npx wrangler dev
```

### 3. Verify Quality Gates
```bash
pnpm typecheck   # TypeScript strict check
pnpm lint        # ESLint across web, contracts, tests & worker (--max-warnings 0)
pnpm test        # Vitest simulation, contract, asset & viewport test suite
pnpm build       # Production Vite + code-split bundle
```

---

## Cloudflare Workers CI/CD Setup

Automated CI and Cloudflare Workers CD live in [`.github/workflows/ci-deploy.yml`](.github/workflows/ci-deploy.yml):

- **On every Pull Request & Push to `main`:** Runs `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build`.
- **On Push to `main`:** Automatically deploys `dist/` and `worker/index.ts` to Cloudflare Workers (`forge.buildsrivatsa.qzz.io`) via `cloudflare/wrangler-action@v3` when Cloudflare secrets are configured.

### Required Repository & Worker Secrets
1. **GitHub Actions Repository Secrets** (*Settings → Secrets and variables → Actions*):
   - `CLOUDFLARE_API_TOKEN` — Cloudflare API token with **Workers Scripts: Edit** and **Workers Routes: Edit** permissions.
   - `CLOUDFLARE_ACCOUNT_ID` — Your Cloudflare Account ID.
2. **Cloudflare Worker Runtime Secret** (set once via CLI or Cloudflare Dashboard):
   ```bash
   npx wrangler secret put GEMINI_API_KEY
   ```
3. *(Optional)* **Cloudflare Workers Native Git Integration:** In Cloudflare Dashboard → **Workers & Pages → `forge` → Settings → Build**, connect this GitHub repository with build command `pnpm build` and deploy command `npx wrangler deploy`.

---

## Documentation & Project Structure

- [Operator Walkthrough & Demo Script](docs/DEMO-SCRIPT.md) *(includes optional Python FastAPI companion server)*
- [Phase 2 Roadmap](docs/ROADMAP.md)
- [Security Policy](SECURITY.md)

```text
forge/
├── contracts/                  # Shared Zod schemas & domain seed/golden contracts
├── worker/                     # Hardened Cloudflare Worker edge proxy (Gemini Decision LLM)
├── web/
│   ├── interaction/            # Zustand interaction & UI state store
│   ├── simulation/             # Deterministic engine, BOM math, gates, futures & AI client
│   ├── visual/
│   │   ├── components/         # HUD, Decision AI panel, Scorecard, OnboardingTour, DesktopOnlyGate
│   │   └── scene/              # Three.js / R3F 3D Factory, Pump, Supply Map & Futures Triptych
│   └── public/                 # Local 3D GLB assets, SVG mark, _headers security policy
├── server/                     # Optional Python FastAPI companion backend
├── tests/                      # Vitest simulation, contract, regression & viewport suites
├── docs/                       # HD visuals, launch video, demo walkthrough & Phase 2 roadmap
├── .github/workflows/          # GitHub Actions CI & Cloudflare Workers CD
└── wrangler.jsonc              # Cloudflare Workers + Static Assets + custom domain config
```

---

## License & Attribution

- **Source Code:** Licensed under the [MIT License](LICENSE).
- **3D Models:** Local CC BY 4.0 warehouse & industrial GLB assets attributed in [`web/public/credits/CREDITS.md`](web/public/credits/CREDITS.md).
- **Typography:** Inter variable font licensed under [SIL OFL 1.1](web/public/Inter-LICENSE.txt).
