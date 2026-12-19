# FORGE Roadmap — Phase 2 Future Architecture

FORGE v1 ships with:
- A deterministic TypeScript simulation core (`web/simulation`) and hardened **Cloudflare Worker edge proxy** (`worker/index.ts`) calling Google's **Gemini Decisions API (`v1beta/decisions`, `gemini-decision-1`, 0 output tokens)**;
- An optional pure-Python procurement engine (`server/forge_server/domain`), authoritative FastAPI + SQLite WAL / PostgreSQL runtime (`server/forge_server/api`), controlled workflow & transactional submission service (`server/forge_server/workflow`), and companion Gemini Decisions API analyst (`server/forge_server/ai`).

The capabilities below are intentionally deferred to **Phase 2** so v1 stays lean, deterministic, zero-cost by default, and easy to verify.

---

## 1. LangGraph Stateful Agentic Orchestration (Future)

**Current v1 seam:** `server/forge_server/workflow/adapter.py` defines the `WorkflowAdapter` protocol (`evaluate_decision(...) -> DecisionTrace`) and `ProposalBinding`, currently backed by `DeterministicDecisionPipeline` + `ProcurementSubmissionService`.

**Phase 2 upgrade path:**
- Implement `LangGraphWorkflowAdapter(WorkflowAdapter)` using `langgraph.graph.StateGraph` with durable SQLite (`SqliteSaver`) or PostgreSQL (`PostgresSaver`) checkpointing aligned to `FORGE_DATABASE_URL`.
- Assign one stable thread per `(run_id, decision_id)` so multi-step investigations survive process restarts before and after human review.
- Graph topology:
  ```text
  observe -> check_stop -> normalize_and_validate_units
    -> project_stock_and_reconcile_pos -> gather_evidence
    -> evaluate_reliability_and_routes -> filter_and_rank
    -> simulate_futures -> policy_gate
    -> [auto | interrupt(review) | block | monitor]
    -> final_transactional_validation -> simulated_issue
    -> track_and_receive -> measure_outcome
  ```
- Use LangGraph `interrupt(...)` and `Command(resume=...)` for human count clarification (unknown units like Paint raw `40`) and buyer approval gates, keeping all side effects in idempotent post-approval tasks wired through the existing `ProcurementSubmissionService`.
- Expose only narrowly typed read-only tools (stock, BOM, open-PO search, approved quotes, risk sources, route status, forecast simulations) — never direct DB writes, secrets, or submission endpoints.

---

## 2. Live Weather, Transport & News Evidence Feeds (Future)

**Current v1 mode:** Scripted scenario events + operator-injected disruptions, paired with recorded evidence snapshots for 100% deterministic replay.

**Phase 2 upgrade path:**
- Add `Scripted | Live | Hybrid` evidence modes with separate display of real retrieval wall-clock time (`observedAt`) and simulated factory clock (`simMinute`).
- Implement server-side adapters for:
  - Official India Meteorological Department (IMD) district weather alerts
  - Regional transport/highway advisories
  - Allowlisted RSS/Atom news feeds with redirect validation, response size limits, and syndication deduplication
- Map real public alerts to the fictional regional corridors via a configurable India district-to-corridor mapping (never making claims about real companies).
- Enforce corroboration rules:
  - A single weather bulletin alone never confirms a bridge closure; require an authoritative closure notice or two independent credible matching sources before marking a route blocked.
  - Default 24h bulletin validity and 15-minute response cache with rate-limited manual refresh.
  - Treat all external article text as untrusted data (prompt-injection safe) and persist evidence snapshots for deterministic replay.

---

## 3. Multi-Tier Model Routing & Replay Comparison (Future)

- Keep Google's **Gemini Decisions API (`v1beta/decisions`, `gemini-decision-1`)** as the primary zero-output-token decision analyst across both the Cloudflare Worker edge proxy (`worker/index.ts`) and Python companion backend (`server/forge_server/ai/gemini_client.py`).
- Optionally add multi-tier routing (fast model for bulletin entity extraction, analysis model for summarizing alternatives, reasoning model for multi-material crisis conflicts) with a replayable model-comparison runner using recorded evidence snapshots without resubmitting orders.
