from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path

FORGE_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_DATA_DIR = FORGE_ROOT / "server" / "data"
DEFAULT_DB_PATH = DEFAULT_DATA_DIR / "forge.db"
DEFAULT_SEED_PATH = FORGE_ROOT / "contracts" / "seed.v1.json"


def _parse_csv_env(name: str, default: tuple[str, ...]) -> tuple[str, ...]:
    raw = os.getenv(name)
    if not raw:
        return default
    parts = tuple(item.strip() for item in raw.split(",") if item.strip())
    return parts or default


@dataclass(frozen=True)
class ApiSettings:
    """Configuration for the local authoritative FORGE API runtime."""

    host: str = field(default_factory=lambda: os.getenv("FORGE_HOST", "127.0.0.1"))
    port: int = field(default_factory=lambda: int(os.getenv("FORGE_PORT", "8000")))
    database_url: str = field(
        default_factory=lambda: os.getenv(
            "FORGE_DATABASE_URL",
            f"sqlite:///{DEFAULT_DB_PATH.as_posix()}",
        )
    )
    seed_path: Path = field(
        default_factory=lambda: Path(os.getenv("FORGE_SEED_PATH", str(DEFAULT_SEED_PATH)))
    )
    allowed_origins: tuple[str, ...] = field(
        default_factory=lambda: _parse_csv_env(
            "FORGE_ALLOWED_ORIGINS",
            (
                "http://127.0.0.1:5173",
                "http://localhost:5173",
                "http://127.0.0.1:4173",
                "http://localhost:4173",
                "http://127.0.0.1:8000",
                "http://localhost:8000",
            ),
        )
    )
    # Local demo identity tokens (never hardcoded secrets; empty disables mandatory token check
    # on loopback while still honoring explicit observer/buyer role separation).
    buyer_token: str | None = field(
        default_factory=lambda: os.getenv("FORGE_BUYER_TOKEN") or None
    )
    observer_token: str | None = field(
        default_factory=lambda: os.getenv("FORGE_OBSERVER_TOKEN") or None
    )
    require_auth: bool = field(
        default_factory=lambda: os.getenv("FORGE_REQUIRE_AUTH", "0") == "1"
    )
    default_role: str = field(
        default_factory=lambda: os.getenv("FORGE_DEFAULT_ROLE", "buyer")
    )
    auto_migrate: bool = field(
        default_factory=lambda: os.getenv("FORGE_AUTO_MIGRATE", "1") == "1"
    )
    clock_enabled: bool = field(
        default_factory=lambda: os.getenv("FORGE_CLOCK_ENABLED", "1") == "1"
    )
    clock_interval_ms: int = field(
        default_factory=lambda: int(os.getenv("FORGE_CLOCK_INTERVAL_MS", "250"))
    )
    # Bounded step size per tick so 20x simulation never skips scheduled event boundaries
    max_catchup_minutes_per_tick: int = field(
        default_factory=lambda: int(os.getenv("FORGE_MAX_CATCHUP_MINUTES", "48"))
    )
    ws_heartbeat_seconds: float = field(
        default_factory=lambda: float(os.getenv("FORGE_WS_HEARTBEAT_SECONDS", "5.0"))
    )
    max_event_page_limit: int = 500
    max_audit_events: int = 20000
    sqlite_busy_timeout_ms: int = 5000
    app_mode: str = field(
        default_factory=lambda: os.getenv("FORGE_MODE", "scripted")
    )

    @property
    def is_sqlite(self) -> bool:
        return self.database_url.startswith("sqlite")

    @property
    def is_postgres(self) -> bool:
        return self.database_url.startswith("postgresql")

    def ensure_sqlite_parent_dir(self) -> None:
        if not self.is_sqlite or ":memory:" in self.database_url:
            return
        prefix = "sqlite:///"
        if self.database_url.startswith(prefix):
            raw_path = self.database_url[len(prefix) :]
            if raw_path:
                Path(raw_path).expanduser().resolve().parent.mkdir(parents=True, exist_ok=True)
