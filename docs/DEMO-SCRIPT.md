# FORGE — Operator Walkthrough & System Guide

## Deployment & Local Run Modes

1. **Live Production (Cloudflare Workers + Edge `gemini-decision-1`):**
   - Open `https://forge.buildsrivatsa.qzz.io/factory` on a desktop/laptop screen (`>= 1024 × 500 px`).
2. **Local Browser Demo (Zero Backend, $0 Spend):**
   ```bash
   pnpm install
   pnpm dev
   # Opens http://127.0.0.1:5173/factory (100% local IndexedDB simulation; automatic deterministic fallback)
   ```
   *(Windows helper: `./start-demo.ps1`)*
3. **Local Cloudflare Worker + Live Gemini Decisions API (`gemini-decision-1`):**
   ```bash
   cp .env.example .dev.vars   # add GEMINI_API_KEY (gitignored)
   pnpm build
   npx wrangler dev
   ```
4. **Optional Integrated Python Companion Stack (FastAPI + SQLite WAL + Vite Proxy):**
   - Windows helper: `./start-integrated.ps1` (opens `http://127.0.0.1:5173/factory?mode=connected`).
   - Copy `server/.env.example` to `server/.env.local` (gitignored), set `FORGE_AI_ENABLED=1` and `GEMINI_API_KEY=<your-key>` (default model `gemini-decision-1`, REST endpoint `POST https://generativelanguage.googleapis.com/v1beta/decisions`, zero prose output tokens).
   - Verify with the opt-in smoke script:
     ```bash
     uv run --project server --locked python server/scripts/gemini_smoke.py
     ```

---

## Architecture Overview

```text
Browser UI (React 19 + Three.js + Single Persistent WebGL Canvas + DesktopOnlyGate)
  ├── Production / Browser Mode ──► Deterministic TS Core (IndexedDB) + Cloudflare Worker Edge Proxy
  │                                  • POST /api/v1/gemini/decide (same-origin, 32KB cap, closed-set)
  │                                  • Google Gemini Decisions API (v1beta/decisions · 0 out tokens)
  └── Optional Connected Mode (?mode=connected)
        │  Same-origin /api/v1 REST + WS /api/v1/runs/{id}/stream
        ▼
FastAPI Companion Server (server/forge_server/api)
  ├── Pure-Python Domain Engine (forge_server/domain) — integer math, priority queue
  ├── SQLite WAL / PostgreSQL Ledger (13 tables + Alembic migrations + outbox)
  ├── Controlled Procurement Workflow & SubmissionService (forge_server/workflow)
  │     • Stop-epoch serialization, 30-min approval validity, quote-hash binding
  └── Gemini Decisions API Analyst (forge_server/ai/gemini_client.py)
        • Read-only structured classification validated with Pydantic v2
        • Never elevates permission; rejects forged candidates; falls back deterministically
```

*(LangGraph `StateGraph` checkpointing and live weather/news feeds are scoped for Phase 2 in [ROADMAP.md](ROADMAP.md).)*

---

## Five-Step Buyer Demo Script

1. **Inspect Film Shortage (`1. Factory` → `2. Part`):**
   - Start on `/factory` (`Film disruption` preset, Day 1 08:05, ₹2,00,000 budget, 0/100 pumps shipped).
   - Click the **Packaging** station (or `2. Part`) to open `/factory/component/film` and inspect the exploded TORRENT P100 view (`100 pumps × 4 m − 160 m stock = 240 m shortfall → 3 rolls`).
2. **Follow Flooded Route (`3. Routes`):**
   - Open `/supply-map` to inspect the flooded East Crossing blocking **Flexora** (high risk, `1d → 4d` ETA), while **WrapNest** (`2 days`) and **PolyTrail** (`4 days`) remain open.
3. **Compare Suppliers (`4. Decide`):**
   - Open `/decisions/film` and compare **Flexora** (`₹3,600`, blocked/high risk), **WrapNest** (`₹3,750`, recommended, `2 days`), and **PolyTrail** (`₹3,150`, late `4 days`).
   - Switch to **Steel shock (+22%)** to observe live `gemini-decision-1` scoring (`0 out tokens`) and mandatory buyer review triggered by FerroPeak's `+22%` price jump (`> 10%` policy limit).
4. **Scrub Parallel Futures (`5. Futures`):**
   - Open `/futures/film` and scrub the synchronized 3-pane Day 1 → Day 5 triptych showing deterministic Day 5 pump totals:
     - **Branch A — Cheapest (`PolyTrail`):** `60 / 100` pumps (`2 days` packing delay)
     - **Branch B — Recommended (`WrapNest`):** `100 / 100` pumps (`None` delay)
     - **Branch C — Wait 24 hours (`WrapNest`):** `80 / 100` pumps (`1 day` delay)
5. **Safe Stop, Resume, Revalidate & Edge Cases:**
   - Select **WrapNest**, click **Stop agent** before final confirmation — observe `stopEpoch` increment, open approvals disarmed, and zero PO issued.
   - Click **Resume agent**, revalidate and approve WrapNest, submit once, and advance clock to deliver `100/100` pumps.
   - Switch to **Duplicate gasket PO** (`gasket`) to verify open-PO coverage blocks `₹4,800` duplicate spend, and **Paint unit ambiguity** (`paint`) to verify raw stock count (`40`) blocks ordering until explicit buyer clarification (`40 L` vs `40 drums`).

---

## Decision Rules Summary

- **Auto-order limit:** `≤ ₹50,000` total AND `≤ 10%` price rise AND low/medium risk AND verified units AND no duplicate open-PO coverage.
- **Mandatory buyer review:** Total `> ₹50,000`, price rise `> 10%` (e.g., Steel `+22%`), high supplier risk, route block, or evidence conflict.
- **Hard block:** Unverified unit count (e.g., Paint raw `40`), exhausted budget, or active `Stop agent` state.
- **Approval validity:** 30 simulated minutes, bound to `(supplierId, quoteHash, evidenceVersion, total, stopEpoch)`.
