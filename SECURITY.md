# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in **FORGE** (including the Cloudflare Worker edge proxy, CSP/security headers, BYOK key handling, or optional Python companion server), please report it privately via **GitHub Security Advisories**:

- https://github.com/srivatsacool/forge/security/advisories/new

Please do **not** open a public GitHub issue for undisclosed security vulnerabilities.

## Scope & Security Design

- **Edge Secrets (`worker/index.ts`):** Production `GEMINI_API_KEY` values are stored exclusively as encrypted Cloudflare Worker secrets (`wrangler secret put GEMINI_API_KEY`) and are never exposed to client bundles.
- **Same-Origin Proxy Protection:** `POST /api/v1/gemini/decide` rejects cross-origin requests (HTTP `403`) whenever the deployment's server-side `GEMINI_API_KEY` is used, enforces a strict model allowlist (`gemini-decision-1`, `gemini-decision-2`), enforces a strict `questions` schema allowlist, caps request bodies at `32 KB` via streaming byte counting, and validates supplier choices against a closed set (rejecting forged IDs with HTTP `422`).
- **Optional BYOK Key Handling:** User-supplied Gemini keys entered in the AI Engine modal are stored exclusively in browser `sessionStorage` and are never written to `localStorage`, IndexedDB, cookies, or server logs.
- **Security Headers:** Both static SPA assets (`web/public/_headers`) and Worker JSON responses (`worker/index.ts`) send `Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, and `Permissions-Policy`.
