from __future__ import annotations

import hmac
from dataclasses import dataclass
from urllib.parse import urlparse

from fastapi import HTTPException, Request, WebSocket, status

from .settings import ApiSettings

SESSION_COOKIE_NAME = "forge_session"
ACTOR_COOKIE_NAME = "forge_actor"


@dataclass(frozen=True)
class ActorIdentity:
    actor: str
    role: str  # "buyer" | "observer"
    authenticated: bool


def _token_matches(provided: str | None, expected: str | None) -> bool:
    if not provided or not expected:
        return False
    return hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))


def _resolve_role_from_token(token: str | None, settings: ApiSettings) -> str | None:
    if not token:
        return None
    if _token_matches(token, settings.buyer_token):
        return "buyer"
    if _token_matches(token, settings.observer_token):
        return "observer"
    if not settings.require_auth and token in ("buyer", "observer"):
        return token
    return None


def _extract_bearer(header_value: str | None) -> str | None:
    if not header_value:
        return None
    parts = header_value.strip().split(" ", 1)
    if len(parts) == 2 and parts[0].lower() == "bearer":
        return parts[1].strip()
    return None


def is_origin_allowed(origin: str | None, settings: ApiSettings) -> bool:
    """Allows absent origin (same-origin/non-browser CLI), explicit allowlist, or same loopback host."""
    if not origin:
        return True
    normalized = origin.rstrip("/")
    allowed = {o.rstrip("/") for o in settings.allowed_origins}
    if normalized in allowed:
        return True
    parsed = urlparse(normalized)
    if parsed.scheme in ("http", "https") and parsed.hostname in ("127.0.0.1", "localhost"):
        # Allow local Vite proxy / loopback dev ports when explicit list matches host
        return f"{parsed.scheme}://{parsed.netloc}" in allowed
    return False


def enforce_origin(origin: str | None, settings: ApiSettings) -> None:
    if not is_origin_allowed(origin, settings):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Origin not allowed for local FORGE runtime",
        )


def resolve_identity_from_headers_and_cookies(
    *,
    authorization: str | None,
    role_header: str | None,
    actor_header: str | None,
    session_cookie: str | None,
    actor_cookie: str | None,
    settings: ApiSettings,
) -> ActorIdentity:
    """Resolves local buyer/observer identity without ever trusting forged roles under require_auth."""
    bearer = _extract_bearer(authorization)
    actor_name = (actor_header or actor_cookie or "").strip()[:80]

    # 1. Explicit Authorization: Bearer token takes priority
    if bearer is not None:
        role = _resolve_role_from_token(bearer, settings)
        if role is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid bearer token",
            )
        return ActorIdentity(
            actor=actor_name or f"local-{role}",
            role=role,
            authenticated=True,
        )

    # 2. Credentialed session cookie (used by browser & same-origin WebSocket)
    if session_cookie is not None:
        role = _resolve_role_from_token(session_cookie, settings)
        if role is None:
            if settings.require_auth:
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Invalid session cookie",
                )
        else:
            return ActorIdentity(
                actor=actor_name or f"local-{role}",
                role=role,
                authenticated=True,
            )

    # 3. When auth is strictly required, deny anonymous access
    if settings.require_auth:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
        )

    # 4. Local loopback demo mode: honor explicit observer downgrade header safely
    req_role = (role_header or settings.default_role).strip().lower()
    if req_role not in ("buyer", "observer"):
        req_role = "observer"
    return ActorIdentity(
        actor=actor_name or f"local-{req_role}",
        role=req_role,
        authenticated=True,
    )


def get_http_identity(request: Request, settings: ApiSettings) -> ActorIdentity:
    enforce_origin(request.headers.get("origin"), settings)
    return resolve_identity_from_headers_and_cookies(
        authorization=request.headers.get("authorization"),
        role_header=request.headers.get("x-forge-role"),
        actor_header=request.headers.get("x-forge-actor"),
        session_cookie=request.cookies.get(SESSION_COOKIE_NAME),
        actor_cookie=request.cookies.get(ACTOR_COOKIE_NAME),
        settings=settings,
    )


def get_ws_identity(websocket: WebSocket, settings: ApiSettings) -> ActorIdentity:
    if not is_origin_allowed(websocket.headers.get("origin"), settings):
        raise PermissionError("Origin not allowed")
    try:
        return resolve_identity_from_headers_and_cookies(
            authorization=websocket.headers.get("authorization"),
            role_header=websocket.headers.get("x-forge-role"),
            actor_header=websocket.headers.get("x-forge-actor"),
            session_cookie=websocket.cookies.get(SESSION_COOKIE_NAME),
            actor_cookie=websocket.cookies.get(ACTOR_COOKIE_NAME),
            settings=settings,
        )
    except HTTPException as exc:
        raise PermissionError(str(exc.detail)) from exc


def require_buyer(identity: ActorIdentity) -> None:
    if identity.role != "buyer":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Buyer role required for state-changing action",
        )


def cookie_value_for_role(role: str, token: str | None, settings: ApiSettings) -> str:
    """Computes the opaque HttpOnly cookie value without exposing server secrets in JSON."""
    if role == "buyer":
        if settings.require_auth or settings.buyer_token:
            if not _token_matches(token, settings.buyer_token):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="Valid buyer token required",
                )
            return settings.buyer_token or "buyer"
        return "buyer"

    if settings.observer_token and token is not None:
        if not _token_matches(token, settings.observer_token):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Invalid observer token",
            )
        return settings.observer_token
    if settings.require_auth and settings.observer_token:
        if not _token_matches(token, settings.observer_token):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Valid observer token required",
            )
        return settings.observer_token
    return "observer"
