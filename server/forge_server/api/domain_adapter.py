from __future__ import annotations

import importlib
from collections.abc import Callable
from typing import Any, Protocol

Snapshot = dict[str, Any]
ActionDict = dict[str, Any]
EventDict = dict[str, Any]
ResultDict = dict[str, Any]
ForecastBranchDict = dict[str, Any]
EventHook = Callable[[Snapshot, EventDict], None]


class DomainProtocol(Protocol):
    """Contract exported by forge_server.domain per .orca-tasks/step8-engine.md."""

    def initialize_run(
        self,
        preset: str,
        run_id: str,
        seed_number: int,
        guided: bool,
        *,
        on_event: EventHook | None = None,
    ) -> Snapshot: ...

    def apply_action(
        self,
        snapshot: Snapshot,
        action: ActionDict,
        *,
        on_event: EventHook | None = None,
    ) -> ResultDict: ...

    def advance_clock(
        self,
        snapshot: Snapshot,
        delta_minutes: int,
        *,
        pause_on_guided_checkpoint: bool = False,
        on_event: EventHook | None = None,
    ) -> bool: ...

    def compute_futures(
        self,
        snapshot: Snapshot,
        decision_id: str,
        target_override: int | None = None,
    ) -> list[ForecastBranchDict]: ...


class ProductionDomainAdapter:
    """Thin production binding delegating directly to the pure Python forge_server.domain module."""

    def __init__(self) -> None:
        self._module: Any | None = None

    def _load(self) -> Any:
        if self._module is None:
            self._module = importlib.import_module("forge_server.domain")
        return self._module

    def initialize_run(
        self,
        preset: str,
        run_id: str,
        seed_number: int,
        guided: bool,
        *,
        on_event: EventHook | None = None,
    ) -> Snapshot:
        return self._load().initialize_run(
            preset,
            run_id,
            seed_number,
            guided,
            on_event=on_event,
        )

    def apply_action(
        self,
        snapshot: Snapshot,
        action: ActionDict,
        *,
        on_event: EventHook | None = None,
    ) -> ResultDict:
        return self._load().apply_action(snapshot, action, on_event=on_event)

    def advance_clock(
        self,
        snapshot: Snapshot,
        delta_minutes: int,
        *,
        pause_on_guided_checkpoint: bool = False,
        on_event: EventHook | None = None,
    ) -> bool:
        return bool(
            self._load().advance_clock(
                snapshot,
                delta_minutes,
                pause_on_guided_checkpoint=pause_on_guided_checkpoint,
                on_event=on_event,
            )
        )

    def compute_futures(
        self,
        snapshot: Snapshot,
        decision_id: str,
        target_override: int | None = None,
    ) -> list[ForecastBranchDict]:
        return self._load().compute_futures(
            snapshot,
            decision_id,
            target_override,
        )
