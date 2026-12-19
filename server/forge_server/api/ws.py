from __future__ import annotations

import asyncio
from collections import defaultdict
from typing import Any


class RunStreamHub:
    """In-process pub/sub notification hub waking ordered WebSocket streams per run."""

    def __init__(self) -> None:
        self._subscribers: dict[str, set[asyncio.Queue[dict[str, Any]]]] = defaultdict(set)
        self._loop: asyncio.AbstractEventLoop | None = None

    def bind_loop(self, loop: asyncio.AbstractEventLoop) -> None:
        self._loop = loop

    def subscribe(self, run_id: str) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=256)
        self._subscribers[run_id].add(queue)
        return queue

    def unsubscribe(self, run_id: str, queue: asyncio.Queue[dict[str, Any]]) -> None:
        subs = self._subscribers.get(run_id)
        if not subs:
            return
        subs.discard(queue)
        if not subs:
            self._subscribers.pop(run_id, None)

    def publish_from_sync(self, run_id: str, message: dict[str, Any]) -> None:
        """Thread-safe wake-up for committed transitions emitted from sync worker threads."""
        loop = self._loop
        if loop is None or loop.is_closed():
            self._enqueue_now(run_id, message)
            return
        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            running = None
        if running is loop:
            self._enqueue_now(run_id, message)
        else:
            loop.call_soon_threadsafe(self._enqueue_now, run_id, message)

    def _enqueue_now(self, run_id: str, message: dict[str, Any]) -> None:
        subs = self._subscribers.get(run_id)
        if not subs:
            return
        for queue in list(subs):
            try:
                queue.put_nowait(message)
            except asyncio.QueueFull:
                # Signal resync via latest heartbeat; client fills gaps from /events
                try:
                    queue.get_nowait()
                    queue.put_nowait(message)
                except (asyncio.QueueEmpty, asyncio.QueueFull):
                    pass
