<div align="center">

<img src="web/public/forge.svg" alt="FORGE Logo" width="76" height="76" />

# FORGE

**3D Procurement Simulator Powered by a Decision LLM (`gemini-decision-1`)**

[![Live Demo](https://img.shields.io/badge/Live_Demo-forge.buildsrivatsa.qzz.io-ff7900?style=for-the-badge&logo=cloudflare&logoColor=white)](https://forge.buildsrivatsa.qzz.io)
[![CI & Deploy](https://github.com/srivatsacool/forge/actions/workflows/ci-deploy.yml/badge.svg)](https://github.com/srivatsacool/forge/actions/workflows/ci-deploy.yml)
[![React 19](https://img.shields.io/badge/React-19-61dafb?style=flat-square&logo=react&logoColor=black)](https://react.dev)
[![Three.js](https://img.shields.io/badge/Three.js-R3F-000000?style=flat-square&logo=threedotjs&logoColor=white)](https://threejs.org)
[![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Workers-f38020?style=flat-square&logo=cloudflareworkers&logoColor=white)](https://workers.cloudflare.com)
[![Desktop Only](https://img.shields.io/badge/Display-Desktop_1024px%2B_Only-52e7cb?style=flat-square)](#desktop-only-display-requirement)

*A bridge floods. Steel spikes +22%. Stock says "40 units." 100 TORRENT P100 pumps are due Friday on a ₹2,00,000 budget.*
*Watch a **Decision LLM** run exact BOM math, enforce 6 hard policy guardrails, block duplicate POs, and simulate 3 parallel 3D futures before placing a single order.*

</div>

---

<p align="center">
  <img src="docs/images/decision-llm-vs-genai.jpg" alt="GenAI vs Decision LLM in FORGE" width="100%" />
</p>

## Why a Decision LLM — Not a Chatbot?

Traditional Generative AI (GenAI) predicts text tokens. Supply-chain procurement needs **verified, auditable, deterministic actions** under strict budget, lead-time, and risk constraints.

| Dimension | GenAI (Generative / Chatbot LLM) | Decision LLM (`gemini-decision-1` in FORGE) |
| :--- | :--- | :--- |
| **Output** | Free-form prose essay (`~480+ output tokens`) | Structured, closed-set action (`0 output tokens`) |
| **Math & Quantities** | Probabilistic — can hallucinate totals or MOQ rounding | Driven by exact Bill-of-Materials (BOM) & stock math |
| **Policy Guardrails** | Soft prompt hints that can be ignored | 6 hard, enforceable gates (budget, +10% price spike, duplicate PO, spec, capacity, route risk) |
| **Shock Handling** | Suggests vague advice and leaves risky manual clicks | Flags `+22%` steel shocks for buyer sign-off & auto-blocks duplicate POs |
| **Auditability** | Unstructured chat logs | Full deterministic replay, probability breakdown, confidence score & 3-column shift ROI |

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
  <em>Step 5: Synchronized 3-Pane Parallel 3D Futures — compare Day 5 outcomes across Cheapest, Recommended, and Wait-24h before committing capital.</em>
</p>

---

## Core Capabilities

- **5-Step Guided Procurement Pipeline:** `1. Factory` → `2. Part` → `3. Routes` → `4. Decide` → `5. Futures` with contextual tooltips and an interactive onboarding walkthrough.
- **Exact Calculation Inspector (3 Live Tabs):** Inspect `Demand Math` (`100 × 4 m − 160 m = 240 m → 3 rolls`), `Score & Gates` (weighted 6-factor score bars across normal & urgent modes), and `Policy Guardrails` (`₹50,000` auto-approval ceiling, `>10%` price-jump escalation, duplicate-PO lock, and emergency stop).
- **6 Realistic Procurement Crisis Scenarios:**
  1. **Film Disruption (Monsoon + Flood)** — East bridge closes (`Flexora 1d → 4d`); reroute to `WrapNest` before Day 3 stockout.
  2. **Normal Bearings** — Clean baseline comparing naive opening stock (`40/100`) vs. Guided vs. zero-click Autonomous Decision LLM (`100/100`).
  3. **Steel +22% Price Shock** — Preferred vendor spikes `+22%`, breaching the `10%` policy ceiling and triggering human escalation.
  4. **Duplicate Refill Trap** — Detects existing inbound PO coverage and blocks unnecessary `₹3,600–₹4,800` repeat spend.
  5. **Paint Unit Mismatch** — Catches unverified stock unit metadata before ordering blind.
  6. **Compound Multi-Shock** — Simultaneous route disruption, pricing pressure, and tight shift deadlines.
- **3-Column Shift Outcome Scorecard:** Re-simulates the exact same seed to prove `Without AI (Naive)` vs. `Your Guided Run` vs. `Autonomous Decision LLM` side-by-side (`pumps protected`, `₹ saved`, `guardrails enforced`).
- **True No-Slip 3D Conveyor Mechanics:** Synchronized roller angular velocity, tracker slats, robotic assembly arms, forklifts, and outbound freight trucks rendered in React Three Fiber.

---

## Architecture

```mermaid
flowchart LR
  UI["React 19 + R3F 3D UI\n(Desktop 1024px+ Gate)"] --> Engine["Deterministic Simulation Core\n(BOM Math · 6 Policy Gates · Parallel Futures)"]
  UI -->|"POST /api/v1/gemini/decide\n(Same-Origin · Closed-Set IDs)"| Worker["Cloudflare Worker Edge Proxy\n(worker/index.ts)"]
  Worker -->|"x-goog-api-key (Edge Secret)\nmodel allowlist + 32KB cap"| Gemini["Google Gemini Decisions API\n(gemini-decision-1 · 0 out tokens)"]
  Gemini -->|"Structured probabilities &\nconfidence (validated closed-set)"| Worker
  Worker --> UI
```

### Security Model
- **Zero Client-Side Secrets:** Production `GEMINI_API_KEY` lives exclusively in Cloudflare Worker encrypted secrets (`wrangler secret put GEMINI_API_KEY`). Optional BYOK keys in the settings modal are kept strictly in `sessionStorage` and never persisted to `localStorage`, cookies, or git.
- **Hardened Edge Proxy (`worker/index.ts`):**
  - Enforces same-origin requests (`Origin` / `Sec-Fetch-Site`) whenever the deployment's server-side `GEMINI_API_KEY` is used.
  - Strict model allowlist (`gemini-decision-1`, `gemini-decision-2`), strict `questions` schema allowlist, streaming 32 KB byte-limit reader, and closed-set candidate validation (forged model choices are rejected with HTTP 422).
- **Strict Security Headers (`web/public/_headers`):** Ships `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `Permissions-Policy` across static SPA assets and Worker API responses.

---

## Desktop-Only Display Requirement

FORGE renders dense 3D WebGL factory stages, multi-tab calculation matrices, and synchronized 3-pane parallel simulations. Mobile and narrow viewports (`< 1024 × 500 px`) are intentionally gated via `DesktopOnlyGate` without mounting the 3D scene, prompting visitors to switch to a desktop or laptop display.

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
pnpm lint        # ESLint (--max-warnings 0)
pnpm test        # 54 Vitest simulation, contract, asset & viewport tests
pnpm build       # Production Vite + code-split bundle
```

---

## Cloudflare Workers CI/CD Setup

This repository includes an automated GitHub Actions pipeline at [`.github/workflows/ci-deploy.yml`](.github/workflows/ci-deploy.yml):

- **On every Pull Request & Push to `main`:** Runs `pnpm typecheck`, `pnpm lint`, `pnpm test`, and `pnpm build`.
- **On Push to `main`:** Automatically deploys `dist/` and `worker/index.ts` to Cloudflare Workers (`forge.buildsrivatsa.qzz.io`) via `cloudflare/wrangler-action@v3`.

### Required Repository & Worker Secrets
1. **GitHub Actions Repository Secrets** (*Settings → Secrets and variables → Actions*):
   - `CLOUDFLARE_API_TOKEN` — Cloudflare API token with **Workers Scripts: Edit** and **Workers Routes: Edit** permissions.
   - `CLOUDFLARE_ACCOUNT_ID` — Your Cloudflare Account ID.
2. **Cloudflare Worker Runtime Secret** (set once via CLI or Cloudflare Dashboard):
   ```bash
   npx wrangler secret put GEMINI_API_KEY
   ```
3. *(Optional)* **Cloudflare Workers Native Git Integration:** In the Cloudflare Dashboard → **Workers & Pages → `forge` → Settings → Build**, you can also connect this GitHub repository directly with build command `pnpm build` and deploy command `npx wrangler deploy`.

---

## Project Structure

```text
forge/
├── contracts/                  # Shared Zod schemas & domain contracts
├── worker/                     # Hardened Cloudflare Worker edge proxy (Gemini Decision LLM)
├── web/
│   ├── interaction/            # Zustand interaction & UI state store
│   ├── simulation/             # Deterministic engine, BOM math, 6 gates, futures & AI client
│   ├── visual/
│   │   ├── components/         # HUD, Decision AI panel, Scorecard, OnboardingTour, DesktopOnlyGate
│   │   └── scene/              # Three.js / R3F 3D Factory, Pump, Supply Map & Futures Triptych
│   └── public/                 # Local 3D GLB assets, SVG mark, _headers security policy
├── server/                     # Optional Python FastAPI companion backend
├── tests/                      # Vitest simulation, contract, regression & viewport test suites
├── docs/images/                # HD documentation visuals
├── .github/workflows/          # GitHub Actions CI & Cloudflare Workers CD
└── wrangler.jsonc              # Cloudflare Workers + Static Assets + custom domain config
```

---

## License & Asset Attribution

3D warehouse & industrial GLB assets are locally bundled and attributed in [`web/public/credits/CREDITS.md`](web/public/credits/CREDITS.md).
