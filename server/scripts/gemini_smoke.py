"""
Opt-in live smoke test for the Direct Gemini v1 Decision Analyst.
Requires FORGE_AI_ENABLED=1 and GEMINI_API_KEY in server/.env.local (or environment).
Never runs automatically in CI.
"""
from __future__ import annotations

import json
import sys
from pathlib import Path

from forge_server.ai import GeminiDecisionAnalyst, GeminiSettings
from forge_server.domain import initialize_run
from forge_server.workflow import DeterministicDecisionPipeline


def main() -> int:
    env_local = Path(__file__).resolve().parents[1] / ".env.local"
    settings = GeminiSettings.from_env(env_file=env_local)
    if not settings.is_live_ready:
        print(
            "Live Gemini smoke test skipped: set FORGE_AI_ENABLED=1 and GEMINI_API_KEY "
            f"in {env_local} (or environment) to run.",
            file=sys.stderr,
        )
        return 2

    snap = initialize_run(run_id="smoke-film", preset="film", seed_number=1005, guided=True)

    analyst = GeminiDecisionAnalyst(settings)
    pipeline = DeterministicDecisionPipeline(analyst=analyst)
    trace = pipeline.evaluate_decision(snap, "film")

    print(json.dumps(trace.to_dict(), indent=2, ensure_ascii=False))
    return 0 if trace.advisory.mode == "gemini" else 1


if __name__ == "__main__":
    raise SystemExit(main())
