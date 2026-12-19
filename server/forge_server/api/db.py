from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

from alembic import command as alembic_command
from alembic.config import Config as AlembicConfig
from sqlalchemy import Engine, create_engine, event, select, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from .models import RunRow
from .settings import ApiSettings

SERVER_ROOT = Path(__file__).resolve().parents[2]


def create_db_engine(settings: ApiSettings) -> Engine:
    """Builds a SQLAlchemy 2.0 engine configured for SQLite WAL or PostgreSQL pooling."""
    settings.ensure_sqlite_parent_dir()

    if settings.is_sqlite:
        is_memory = ":memory:" in settings.database_url
        kwargs: dict[str, object] = {
            "future": True,
            "connect_args": {
                "check_same_thread": False,
                "timeout": max(1.0, settings.sqlite_busy_timeout_ms / 1000.0),
            },
        }
        if is_memory:
            kwargs["poolclass"] = StaticPool
        engine = create_engine(settings.database_url, **kwargs)

        @event.listens_for(engine, "connect")
        def _set_sqlite_pragmas(dbapi_conn: object, _record: object) -> None:
            # Let SQLAlchemy emit explicit BEGIN / BEGIN IMMEDIATE via the begin hook below
            dbapi_conn.isolation_level = None  # type: ignore[attr-defined]
            cursor = dbapi_conn.cursor()  # type: ignore[attr-defined]
            try:
                cursor.execute("PRAGMA foreign_keys=ON")
                cursor.execute(f"PRAGMA busy_timeout={int(settings.sqlite_busy_timeout_ms)}")
                if not is_memory:
                    cursor.execute("PRAGMA journal_mode=WAL")
                    cursor.execute("PRAGMA synchronous=NORMAL")
            finally:
                cursor.close()

        @event.listens_for(engine, "begin")
        def _do_sqlite_begin(conn: object) -> None:
            opts = conn.get_execution_options()  # type: ignore[attr-defined]
            stmt = "BEGIN IMMEDIATE" if opts.get("sqlite_immediate") else "BEGIN"
            conn.exec_driver_sql(stmt)  # type: ignore[attr-defined]

        return engine

    return create_engine(
        settings.database_url,
        future=True,
        pool_pre_ping=True,
        pool_size=10,
        max_overflow=10,
    )


def build_session_factory(engine: Engine) -> sessionmaker[Session]:
    return sessionmaker(bind=engine, autoflush=False, autocommit=False, expire_on_commit=False)


def run_migrations(settings: ApiSettings) -> None:
    """Runs non-destructive Alembic upgrade head against the configured database."""
    settings.ensure_sqlite_parent_dir()
    alembic_ini = SERVER_ROOT / "alembic.ini"
    cfg = AlembicConfig(str(alembic_ini))
    cfg.set_main_option("script_location", str(SERVER_ROOT / "alembic"))
    cfg.set_main_option("sqlalchemy.url", settings.database_url.replace("%", "%%"))
    alembic_command.upgrade(cfg, "head")


@contextmanager
def write_transaction(session_factory: sessionmaker[Session], is_sqlite: bool) -> Iterator[Session]:
    """
    Opens a serialized write transaction:
    - SQLite uses BEGIN IMMEDIATE to acquire the single writer lock upfront before reading
      expectedVersion / stopEpoch / idempotency records.
    - PostgreSQL uses standard READ COMMITTED plus explicit SELECT ... FOR UPDATE row locks
      acquired via lock_run_row() before inspecting version or stop epoch.
    """
    session = session_factory()
    try:
        if is_sqlite:
            session.connection(execution_options={"sqlite_immediate": True})
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def lock_run_row(session: Session, run_id: str, is_postgres: bool) -> RunRow | None:
    """Fetches a RunRow, acquiring a row-level FOR UPDATE lock on PostgreSQL."""
    stmt = select(RunRow).where(RunRow.id == run_id)
    if is_postgres:
        stmt = stmt.with_for_update()
    return session.execute(stmt).scalar_one_or_none()


def check_db_ready(session_factory: sessionmaker[Session]) -> None:
    """Lightweight readiness probe used by /health."""
    with session_factory() as session:
        session.execute(text("SELECT 1"))
