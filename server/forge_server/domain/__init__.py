"""Authoritative pure-Python simulation domain boundary for FORGE."""

from .engine import (
    advance_clock,
    apply_action,
    get_coverage_metrics,
    get_shift_summary,
    initialize_run,
)
from .futures import compute_futures
from .seed import load_seed
from .types import (
    Action,
    EventHook,
    ForecastBranch,
    Result,
    Snapshot,
)

__all__ = [
    "Action",
    "EventHook",
    "ForecastBranch",
    "Result",
    "Snapshot",
    "advance_clock",
    "apply_action",
    "compute_futures",
    "get_coverage_metrics",
    "get_shift_summary",
    "initialize_run",
    "load_seed",
]
