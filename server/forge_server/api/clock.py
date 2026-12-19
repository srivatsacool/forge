from __future__ import annotations

import asyncio
import contextlib
import logging

from .service import RunService
from .settings import ApiSettings

logger = logging.getLogger(__name__)


class ClockRunner:
    """Bounded background asyncio loop driving unpaused simulation clocks safely."""

    def __init__(self, service: RunService, settings: ApiSettings) -> None:
        self._service = service
        self._settings = settings
        self._task: asyncio.Task[None] | None = None
        self._stop_event = asyncio.Event()

    async def start(self) -> None:
        if not self._settings.clock_enabled or self._task is not None:
            return
        self._stop_event.clear()
        self._task = asyncio.create_task(self._loop(), name="forge-clock-runner")

    async def stop(self) -> None:
        if self._task is None:
            return
        self._stop_event.set()
        self._task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await self._task
        self._task = None

    async def _loop(self) -> None:
        interval = max(0.05, self._settings.clock_interval_ms / 1000.0)
        while not self._stop_event.is_set():
            try:
                await asyncio.to_thread(self._service.tick_active_runs)
            except Exception:  # pragma: no cover - defensive runtime guard
                logger.exception("Clock tick failed; continuing safely")
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=interval)
            except TimeoutError:
                pass
