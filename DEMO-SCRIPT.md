# FORGE — Operator Walkthrough & System Guide

## Quick Launchers

1. **No-Key Browser Demo (Zero Backend, $0 Spend):**
   ```powershell
   ./start-demo.ps1
   # Opens http://127.0.0.1:5173/factory (100% local IndexedDB simulation)
   ```

2. **Integrated Local Stack (FastAPI + SQLite WAL + Vite Same-Origin Proxy):**
   ```powershell
   ./start-integrated.ps1
   # Opens http://127.0.0.1:5173/factory?mode=connected
   ```

3. **Optional Google AI Studio Decisions API (`gemini-decision-1`):**
   - Copy `server/.env.example` to `server/.env.local` (git-ignored, never pasted into chat).
   - Set `FORGE_AI_ENABLED=1` and `GEMINI_API_KEY=<your-key>` (default model `gemini-decision-1`, endpoint `v1beta/decisions:create`, zero output tokens).
   - Verify with the opt-in smoke script:
     ```powershell
     uv run --project server --locked python server/scripts/gemini_smoke.py
     ```

---

## Architecture (v1 — Direct Gemini `v1`, No LangGraph)

```text
Browser UI (React 19 + Three.js + Single Persistent WebGL Canvas)
  ├── Local Mode (?mode omitted)  ──► IndexedDB Browser Simulation (exact parity)
  └── Connected Mode (?mode=connected)
        │  Same-origin /api/v1 REST + WS /api/v1/runs/{id}/stream
        ▼
FastAPI Authoritative Server (server/forge_server/api)
  ├── Pure-Python Domain Engine (forge_server/domain) — integer math, priority queue
  ├── SQLite WAL / PostgreSQL Ledger (13 tables + Alembic migrations + outbox)
  ├── Controlled Procurement Workflow & SubmissionService (forge_server/workflow)
  │     • Stop-epoch serialization, 30-min approval validity, quote-hash binding
  │     • Business uniqueness key per active requirement revision
  └── Direct Gemini v1 Decision Analyst (forge_server/ai/gemini_client.py)
        • Read-only advisory JSON validated with Pydantic v2
        • Never elevates permission; rejects forged candidates; falls back deterministically
```

*(LangGraph `StateGraph` checkpointing and live IMD/RSS weather feeds are documented as Phase 2 in [ROADMAP.md](ROADMAP.md).)*

---

## Five-Step Buyer Demo Script

1. **Inspect Film Shortage (`Factory` → `Component`):**
   - Start on `/factory` (`film` preset, Day 1 08:05, ₹2,00,000 budget, 0/100 pumps shipped).
   - Click the **Packaging** station (or `Inspect film`) to open `/factory/component/film` and scrub the exploded TORRENT P100 view to inspect the film roll shortage.
2. **Follow Flooded Route (`Supply map`):**
   - Open `/supply-map` to inspect the flooded East Crossing blocking **Flexora** (high risk, delayed ETA), while **WrapNest** (2 days) and **PolyTrail** (4 days) remain open.
3. **Compare Suppliers (`Decisions`):**
   - Open `/decisions/film` and compare **Flexora** (₹3,600, blocked/high risk), **WrapNest** (₹3,750, recommended, 2 days), and **PolyTrail** (₹3,150, late 4 days).
   - Optional: Call `POST /api/v1/runs/{id}/decisions/film/analyze` (or inspect Operator tools) to run the read-only deterministic / Gemini `v1` advisory analysis.
4. **Scrub Parallel Futures (`Futures`):**
   - Open `/futures/film` and scrub the 3-pane Day 1 → Day 5 triptych showing deterministic Day 5 pump totals: **60 / 100** (Flexora), **100 / 100** (WrapNest), and **80 / 100** (PolyTrail).
5. **Safe Stop, Resume, Revalidate & Submit + Edge Cases:**
   - Select **WrapNest**, then click **Stop agent** before final confirmation — observe `stopEpoch` increment, open approvals disarmed, and zero PO issued.
   - Click **Resume agent**, revalidate and approve WrapNest, submit once, advance clock to receive film and ship pumps.
   - Switch scenario to **Duplicate gasket PO** (`gasket`) to verify open-PO monitoring (₹0 duplicate spend), and **Paint unit ambiguity** (`paint`) to verify unknown unit count (`40` raw) blocks procurement until explicit buyer clarification (`40 L` vs `40 drums`).

---

## Decision Rules Summary

- **Auto-order limit:** ≤ ₹50,000 total AND ≤ 10% price rise AND low/medium risk AND verified units AND no duplicate open-PO coverage.
- **Mandatory buyer review:** Total > ₹50,000, price rise ≥ 11% (e.g., Steel +22%), high supplier risk, route block, or evidence conflict.
- **Hard block:** Unverified unit count (e.g., Paint raw 40), exhausted budget, or active `Stop agent` state.
- **Approval validity:** 30 simulated minutes, bound to `(supplierId, quoteHash, evidenceVersion, total, stopEpoch)`.
