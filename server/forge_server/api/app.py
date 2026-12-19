from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from dataclasses import replace
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from fastapi import (
    APIRouter,
    FastAPI,
    HTTPException,
    Query,
    Request,
    Response,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse
from sqlalchemy.orm import Session, sessionmaker

from .auth import (
    ACTOR_COOKIE_NAME,
    SESSION_COOKIE_NAME,
    cookie_value_for_role,
    get_http_identity,
    get_ws_identity,
    require_buyer,
)
from .clock import ClockRunner
from .db import build_session_factory, check_db_ready, create_db_engine, run_migrations
from .domain_adapter import DomainProtocol, ProductionDomainAdapter
from .schemas import (
    AgentResumeRequest,
    AgentStopRequest,
    AuditExportResponse,
    CommandRequest,
    CreateRunRequest,
    DecisionAnalyzeResponse,
    DecisionDetailResponse,
    EventsPageResponse,
    ForecastRequest,
    HealthResponse,
    ModelDescriptor,
    ResultResponse,
    ScenarioDescriptor,
    SessionRequest,
    SessionResponse,
)
from .service import EntityNotFoundError, RunNotFoundError, RunService
from .settings import ApiSettings
from .ws import RunStreamHub


def _build_settings(
    settings: ApiSettings | None,
    db_path: str | Path | None,
    db_url: str | None,
    clock_enabled: bool | None,
) -> ApiSettings:
    resolved = settings or ApiSettings()
    if db_url is not None:
        resolved = replace(resolved, database_url=db_url)
    elif db_path is not None:
        p = Path(db_path).resolve()
        resolved = replace(resolved, database_url=f"sqlite:///{p.as_posix()}")
    if clock_enabled is not None:
        resolved = replace(resolved, clock_enabled=clock_enabled)
    return resolved


def create_app(
    *,
    domain: DomainProtocol | None = None,
    settings: ApiSettings | None = None,
    db_path: str | Path | None = None,
    db_url: str | None = None,
    clock_enabled: bool | None = None,
    clock_ms: Any | None = None,
    wall_clock: Any | None = None,
) -> FastAPI:
    """
    Factory creating the authoritative FORGE FastAPI application.
    Production binds to forge_server.domain; tests may inject deterministic fixtures,
    custom ApiSettings, and isolated temporary SQLite or PostgreSQL databases.
    """
    cfg = _build_settings(settings, db_path, db_url, clock_enabled)
    domain_impl: DomainProtocol = domain or ProductionDomainAdapter()
    hub = RunStreamHub()

    if cfg.auto_migrate:
        run_migrations(cfg)

    engine = create_db_engine(cfg)
    session_factory: sessionmaker[Session] = build_session_factory(engine)
    service = RunService(
        domain=domain_impl,
        session_factory=session_factory,
        settings=cfg,
        publish_event=hub.publish_from_sync,
        clock_ms=clock_ms,
        wall_clock=wall_clock,
    )
    clock_runner = ClockRunner(service, cfg)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        hub.bind_loop(asyncio.get_running_loop())
        await clock_runner.start()
        try:
            yield
        finally:
            await clock_runner.stop()
            engine.dispose()

    app = FastAPI(
        title="FORGE Authoritative Simulation API",
        version="0.1.0",
        description="Local synthetic procurement simulation, event journal, replay and WebSocket API.",
        lifespan=lifespan,
    )

    app.state.settings = cfg
    app.state.engine = engine
    app.state.session_factory = session_factory
    app.state.service = service
    app.state.hub = hub
    app.state.clock_runner = clock_runner

    app.add_middleware(
        CORSMiddleware,
        allow_origins=list(cfg.allowed_origins),
        allow_credentials=True,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=[
            "Content-Type",
            "Authorization",
            "X-Forge-Role",
            "X-Forge-Actor",
        ],
    )

    api = APIRouter(prefix="/api/v1")

    @api.get("/health", response_model=HealthResponse, tags=["meta"])
    def health() -> HealthResponse:
        check_db_ready(session_factory)
        return HealthResponse(
            status="ok",
            schemaVersion=1,
            mode=cfg.app_mode,
            dialect=engine.dialect.name,
            serverWallTime=datetime.now(timezone.utc).isoformat(),
        )

    @api.get("/auth/session", response_model=SessionResponse, tags=["auth"])
    def get_session(request: Request) -> SessionResponse:
        identity = get_http_identity(request, cfg)
        return SessionResponse(
            authenticated=identity.authenticated,
            role="buyer" if identity.role == "buyer" else "observer",
            actor=identity.actor,
            authRequired=cfg.require_auth,
        )

    @api.post("/auth/session", response_model=SessionResponse, tags=["auth"])
    def bootstrap_session(
        body: SessionRequest,
        request: Request,
        response: Response,
    ) -> SessionResponse:
        # Validate origin before issuing credentialed cookie
        origin = request.headers.get("origin")
        if origin:
            from .auth import enforce_origin

            enforce_origin(origin, cfg)
        cookie_val = cookie_value_for_role(body.role, body.token, cfg)
        actor = (body.actor or f"local-{body.role}").strip()[:80] or f"local-{body.role}"
        response.set_cookie(
            key=SESSION_COOKIE_NAME,
            value=cookie_val,
            httponly=True,
            samesite="lax",
            secure=False,
            path="/",
        )
        response.set_cookie(
            key=ACTOR_COOKIE_NAME,
            value=actor,
            httponly=True,
            samesite="lax",
            secure=False,
            path="/",
        )
        return SessionResponse(
            authenticated=True,
            role=body.role,
            actor=actor,
            authRequired=cfg.require_auth,
        )

    @api.post("/auth/logout", tags=["auth"])
    def clear_session(response: Response) -> dict[str, bool]:
        response.delete_cookie(SESSION_COOKIE_NAME, path="/")
        response.delete_cookie(ACTOR_COOKIE_NAME, path="/")
        return {"ok": True}

    @api.get("/scenarios", response_model=list[ScenarioDescriptor], tags=["catalog"])
    def scenarios(request: Request) -> list[dict[str, Any]]:
        get_http_identity(request, cfg)
        return service.list_scenarios()

    @api.get("/models", response_model=list[ModelDescriptor], tags=["catalog"])
    def models(request: Request) -> list[dict[str, Any]]:
        get_http_identity(request, cfg)
        return service.list_models()

    @api.post("/runs", tags=["runs"])
    def create_run(body: CreateRunRequest, request: Request) -> JSONResponse:
        identity = get_http_identity(request, cfg)
        require_buyer(identity)
        try:
            snap = service.create_run(
                preset=body.preset,
                seed=body.seed,
                mode=body.mode,
                guided=body.guided,
                run_id=body.runId,
            )
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
        return JSONResponse(status_code=status.HTTP_201_CREATED, content=snap)

    @api.get("/runs/{run_id}/snapshot", tags=["runs"])
    def get_snapshot(run_id: str, request: Request) -> dict[str, Any]:
        get_http_identity(request, cfg)
        try:
            return service.get_snapshot(run_id)
        except RunNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Run {run_id} not found") from exc

    @api.post("/runs/{run_id}/commands", response_model=ResultResponse, tags=["commands"])
    def post_command(
        run_id: str,
        body: CommandRequest,
        request: Request,
    ) -> JSONResponse:
        identity = get_http_identity(request, cfg)
        require_buyer(identity)
        try:
            status_code, result = service.execute_command(
                run_id=run_id,
                command_id=body.commandId,
                expected_version=body.expectedVersion,
                action=body.action.model_dump(mode="json"),
                actor=identity.actor,
                role=identity.role,
            )
        except RunNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Run {run_id} not found") from exc
        return JSONResponse(status_code=status_code, content=result)

    @api.post("/runs/{run_id}/forecasts", tags=["forecasts"])
    def post_forecasts(
        run_id: str,
        body: ForecastRequest,
        request: Request,
    ) -> Any:
        get_http_identity(request, cfg)
        try:
            return service.compute_forecasts(
                run_id=run_id,
                decision_id=body.decisionId,
                target_override=body.targetOverride,
                expected_version=body.expectedVersion,
            )
        except RunNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Run {run_id} not found") from exc
        except RuntimeError as exc:
            return JSONResponse(
                status_code=409,
                content={
                    "ok": False,
                    "version": service.get_snapshot(run_id)["version"],
                    "message": str(exc),
                    "snapshotPath": f"/api/v1/runs/{run_id}/snapshot",
                    "conflictReason": "stale_version",
                },
            )
        except ValueError as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc

    @api.get("/runs/{run_id}/events", response_model=EventsPageResponse, tags=["events"])
    def get_events(
        run_id: str,
        request: Request,
        after: int = Query(default=0, ge=0),
        limit: int = Query(default=200, ge=1, le=500),
    ) -> dict[str, Any]:
        get_http_identity(request, cfg)
        try:
            return service.list_events(run_id, after=after, limit=limit)
        except RunNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Run {run_id} not found") from exc

    @api.get("/runs/{run_id}/replay", tags=["events"])
    def get_replay(
        run_id: str,
        request: Request,
        sequence: int = Query(ge=1),
    ) -> dict[str, Any]:
        get_http_identity(request, cfg)
        try:
            return service.get_replay(run_id, sequence=sequence)
        except RunNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Run {run_id} not found") from exc
        except EntityNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @api.get("/runs/{run_id}/audit", tags=["audit"])
    def get_audit(
        run_id: str,
        request: Request,
        format: str = Query(default="json", pattern="^(json|csv)$"),
    ) -> Response:
        get_http_identity(request, cfg)
        try:
            audit = service.get_audit(run_id)
        except RunNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Run {run_id} not found") from exc
        if format == "csv":
            csv_text = service.format_audit_csv(audit)
            safe_run_id = "".join(
                ch if (ch.isalnum() or ch in "._-") else "_" for ch in run_id
            )[:120] or "run"
            return PlainTextResponse(
                content=csv_text,
                media_type="text/csv; charset=utf-8",
                headers={"Content-Disposition": f'attachment; filename="{safe_run_id}-audit.csv"'},
            )
        return JSONResponse(content=AuditExportResponse(**audit).model_dump(mode="json"))

    @api.get(
        "/runs/{run_id}/decisions/{decision_id}",
        response_model=DecisionDetailResponse,
        tags=["decisions"],
    )
    def get_decision(run_id: str, decision_id: str, request: Request) -> dict[str, Any]:
        get_http_identity(request, cfg)
        try:
            return service.get_decision_detail(run_id, decision_id)
        except RunNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Run {run_id} not found") from exc
        except EntityNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @api.post(
        "/runs/{run_id}/decisions/{decision_id}/analyze",
        response_model=DecisionAnalyzeResponse,
        tags=["decisions"],
    )
    def analyze_decision(run_id: str, decision_id: str, request: Request) -> dict[str, Any]:
        identity = get_http_identity(request, cfg)
        require_buyer(identity)
        try:
            return service.analyze_decision(run_id, decision_id)
        except RunNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Run {run_id} not found") from exc
        except EntityNotFoundError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc

    @api.post(
        "/runs/{run_id}/decisions/{decision_id}/review",
        response_model=ResultResponse,
        tags=["decisions"],
    )
    def review_decision(
        run_id: str,
        decision_id: str,
        body: CommandRequest,
        request: Request,
    ) -> JSONResponse:
        identity = get_http_identity(request, cfg)
        require_buyer(identity)
        action_dict = body.action.model_dump(mode="json")
        if action_dict.get("type") != "review":
            raise HTTPException(
                status_code=422,
                detail="Review endpoint requires action.type == 'review'",
            )
        if action_dict.get("decisionId") != decision_id:
            raise HTTPException(
                status_code=422,
                detail=f"decisionId mismatch: path={decision_id} body={action_dict.get('decisionId')}",
            )
        try:
            status_code, result = service.execute_command(
                run_id=run_id,
                command_id=body.commandId,
                expected_version=body.expectedVersion,
                action=action_dict,
                actor=identity.actor,
                role=identity.role,
            )
        except RunNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Run {run_id} not found") from exc
        return JSONResponse(status_code=status_code, content=result)

    @api.post("/runs/{run_id}/agent/stop", response_model=ResultResponse, tags=["agent"])
    def agent_stop(
        run_id: str,
        body: AgentStopRequest,
        request: Request,
    ) -> JSONResponse:
        identity = get_http_identity(request, cfg)
        require_buyer(identity)
        try:
            # Stop explicitly bypasses expectedVersion prerequisite
            status_code, result = service.execute_command(
                run_id=run_id,
                command_id=body.commandId,
                expected_version=0,
                action={"type": "stop"},
                actor=identity.actor,
                role=identity.role,
            )
        except RunNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Run {run_id} not found") from exc
        return JSONResponse(status_code=status_code, content=result)

    @api.post("/runs/{run_id}/agent/resume", response_model=ResultResponse, tags=["agent"])
    def agent_resume(
        run_id: str,
        body: AgentResumeRequest,
        request: Request,
    ) -> JSONResponse:
        identity = get_http_identity(request, cfg)
        require_buyer(identity)
        try:
            status_code, result = service.execute_command(
                run_id=run_id,
                command_id=body.commandId,
                expected_version=body.expectedVersion,
                action={"type": "resume"},
                actor=identity.actor,
                role=identity.role,
            )
        except RunNotFoundError as exc:
            raise HTTPException(status_code=404, detail=f"Run {run_id} not found") from exc
        return JSONResponse(status_code=status_code, content=result)

    @api.websocket("/runs/{run_id}/stream")
    async def stream_run(websocket: WebSocket, run_id: str) -> None:
        try:
            get_ws_identity(websocket, cfg)
        except PermissionError:
            await websocket.close(code=1008, reason="Unauthorized or disallowed origin")
            return

        after_raw = websocket.query_params.get("after", "0")
        try:
            last_seq = max(0, int(after_raw))
        except ValueError:
            await websocket.close(code=1003, reason="Invalid after sequence")
            return

        try:
            service.get_snapshot(run_id)
        except RunNotFoundError:
            await websocket.close(code=1008, reason="Run not found")
            return

        queue = hub.subscribe(run_id)
        await websocket.accept()
        try:
            # 1. Catch up all committed missed events strictly greater than after
            while True:
                page = await asyncio.to_thread(service.list_events, run_id, last_seq, 200)
                events = page["events"]
                snap_ver = page["snapshotVersion"]
                for ev in events:
                    seq = int(ev["sequence"])
                    if seq > last_seq:
                        await websocket.send_json(
                            {"type": "event", "event": ev, "snapshotVersion": snap_ver}
                        )
                        last_seq = seq
                if len(events) < 200:
                    await websocket.send_json(
                        {
                            "type": "heartbeat",
                            "latestSequence": last_seq,
                            "snapshotVersion": snap_ver,
                        }
                    )
                    break

            # 2. Stream ordered live updates; fill any sequence gap from persisted history
            while True:
                try:
                    msg = await asyncio.wait_for(queue.get(), timeout=cfg.ws_heartbeat_seconds)
                except TimeoutError:
                    page = await asyncio.to_thread(service.list_events, run_id, last_seq, 200)
                    snap_ver = page["snapshotVersion"]
                    for ev in page["events"]:
                        seq = int(ev["sequence"])
                        if seq > last_seq:
                            await websocket.send_json(
                                {"type": "event", "event": ev, "snapshotVersion": snap_ver}
                            )
                            last_seq = seq
                    await websocket.send_json(
                        {
                            "type": "heartbeat",
                            "latestSequence": last_seq,
                            "snapshotVersion": snap_ver,
                        }
                    )
                    continue

                if msg.get("type") == "event":
                    ev = msg["event"]
                    seq = int(ev["sequence"])
                    if seq <= last_seq:
                        continue
                    if seq > last_seq + 1:
                        # Fill any missed committed events strictly in order before sending this one
                        page = await asyncio.to_thread(service.list_events, run_id, last_seq, 200)
                        for missed in page["events"]:
                            mseq = int(missed["sequence"])
                            if mseq > last_seq:
                                await websocket.send_json(
                                    {
                                        "type": "event",
                                        "event": missed,
                                        "snapshotVersion": page["snapshotVersion"],
                                    }
                                )
                                last_seq = mseq
                        if seq <= last_seq:
                            continue
                    await websocket.send_json(msg)
                    last_seq = seq
                else:
                    await websocket.send_json(msg)
        except WebSocketDisconnect:
            pass
        finally:
            hub.unsubscribe(run_id, queue)

    app.include_router(api)
    return app


# Module-level default ASGI app bound to the real Python domain engine
app = create_app()
