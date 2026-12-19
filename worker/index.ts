interface Fetcher {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface Env {
  ASSETS: Fetcher;
  GEMINI_API_KEY?: string;
  GEMINI_MODEL?: string;
}

interface DecideRequestBody {
  input: string;
  questions: Record<string, unknown>;
  model?: string;
  candidateIds: string[];
  evidenceIds?: string[];
  runId?: string;
  decisionId?: string;
  material?: string;
  decisionRevision?: number;
  snapshotVersion?: number;
  stopEpoch?: number;
  outcome?: "auto" | "review" | "block" | "monitor" | "stopped";
}

interface DecisionAnswer {
  noul?: number;
  score?: number;
  choice?: string;
  value?: number | string;
  confidence?: number;
  probabilities?: Record<string, unknown>;
}

interface DecisionsApiPayload {
  answers?: Record<string, DecisionAnswer | undefined>;
  usage?: Record<string, unknown>;
  usageMetadata?: Record<string, unknown>;
}

const GEMINI_DECISIONS_URL =
  "https://generativelanguage.googleapis.com/v1beta/decisions";
const DEFAULT_MODEL = "gemini-decision-1";
const CONFIDENCE_THRESHOLD = 0.75;
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_BODY_BYTES = 32 * 1024;
const MAX_INPUT_CHARS = 16_000;
const MAX_CANDIDATES = 20;
const ALLOWED_MODELS = new Set(["gemini-decision-1", "gemini-decision-2"]);
const ALLOWED_QUESTION_KEYS = new Set([
  "flag_human_review",
  "evidence_conflict",
  "disruption_severity",
  "recommended_supplier",
]);
const API_KEY_RE = /^[\x21-\x7E]{16,256}$/;

const JSON_HEADERS: Record<string, string> = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "DENY",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

function readNumber(
  record: Record<string, unknown> | undefined,
  keys: readonly string[],
  fallback = 0,
): number {
  if (!record) return fallback;
  for (const key of keys) {
    const val = record[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (typeof val === "string" && val.trim() !== "") {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return fallback;
}

function readAnswerNumber(
  answer: DecisionAnswer | undefined,
  keys: readonly (keyof DecisionAnswer)[],
  fallback = 0,
): number {
  if (!answer) return fallback;
  for (const key of keys) {
    const val = answer[key];
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (typeof val === "string" && val.trim() !== "") {
      const parsed = Number(val);
      if (Number.isFinite(parsed)) return parsed;
    }
  }
  return fallback;
}

function readAnswerString(
  answer: DecisionAnswer | undefined,
  keys: readonly (keyof DecisionAnswer)[],
): string | null {
  if (!answer) return null;
  for (const key of keys) {
    const val = answer[key];
    if (typeof val === "string" && val.trim().length > 0) {
      return val.trim();
    }
  }
  return null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseDecideBody(raw: unknown): DecideRequestBody | null {
  if (!isPlainRecord(raw)) return null;
  if (
    typeof raw.input !== "string" ||
    raw.input.trim().length === 0 ||
    raw.input.length > MAX_INPUT_CHARS
  ) {
    return null;
  }
  if (!isPlainRecord(raw.questions)) return null;
  const questionEntries = Object.entries(raw.questions);
  if (questionEntries.length === 0) return null;
  const filteredQuestions: Record<string, unknown> = {};
  for (const [key, val] of questionEntries) {
    if (!ALLOWED_QUESTION_KEYS.has(key) || !isPlainRecord(val)) return null;
    filteredQuestions[key] = val;
  }
  if (!Array.isArray(raw.candidateIds) || raw.candidateIds.length > MAX_CANDIDATES) {
    return null;
  }

  const candidateIds = raw.candidateIds
    .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
    .map((id) => id.trim());

  const evidenceIds = Array.isArray(raw.evidenceIds)
    ? raw.evidenceIds
        .slice(0, 64)
        .filter(
          (id): id is string => typeof id === "string" && id.trim().length > 0,
        )
        .map((id) => id.trim())
    : [];

  const model =
    typeof raw.model === "string" && ALLOWED_MODELS.has(raw.model.trim())
      ? raw.model.trim()
      : undefined;

  const outcome =
    raw.outcome === "auto" ||
    raw.outcome === "review" ||
    raw.outcome === "block" ||
    raw.outcome === "monitor" ||
    raw.outcome === "stopped"
      ? raw.outcome
      : "review";

  return {
    input: raw.input,
    questions: filteredQuestions,
    model,
    candidateIds,
    evidenceIds,
    runId: typeof raw.runId === "string" ? raw.runId : "",
    decisionId: typeof raw.decisionId === "string" ? raw.decisionId : "",
    material: typeof raw.material === "string" ? raw.material : "",
    decisionRevision:
      typeof raw.decisionRevision === "number" &&
      Number.isFinite(raw.decisionRevision)
        ? raw.decisionRevision
        : 0,
    snapshotVersion:
      typeof raw.snapshotVersion === "number" &&
      Number.isFinite(raw.snapshotVersion)
        ? raw.snapshotVersion
        : 0,
    stopEpoch:
      typeof raw.stopEpoch === "number" && Number.isFinite(raw.stopEpoch)
        ? raw.stopEpoch
        : 0,
    outcome,
  };
}

function logEvent(event: string, detail: Record<string, unknown>): void {
  console.log(JSON.stringify({ event, ...detail }));
}

async function readBodyWithByteLimit(
  request: Request,
  maxBytes: number,
): Promise<{ ok: true; text: string } | { ok: false; status: 400 | 413 }> {
  const contentLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    return { ok: false, status: 413 };
  }
  if (!request.body) {
    return { ok: false, status: 400 };
  }
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, status: 413 };
      }
      chunks.push(value);
    }
  } catch {
    return { ok: false, status: 400 };
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder("utf-8", { fatal: true }).decode(merged) };
}

function isSameOriginBrowserRequest(request: Request): boolean {
  const reqOrigin = new URL(request.url).origin;
  const originHeader = request.headers.get("origin")?.trim();
  if (originHeader) {
    return originHeader === reqOrigin;
  }
  const fetchSite = request.headers.get("sec-fetch-site")?.trim().toLowerCase();
  return fetchSite === "same-origin";
}

async function handleGeminiDecide(
  request: Request,
  env: Env,
): Promise<Response> {
  if (request.method !== "POST") {
    return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
  }

  const headerKey = request.headers.get("x-goog-api-key")?.trim() ?? "";
  if (headerKey && !API_KEY_RE.test(headerKey)) {
    return jsonResponse({ ok: false, error: "invalid_api_key_format" }, 400);
  }

  const secretKey = env.GEMINI_API_KEY?.trim() ?? "";
  // Enforce same-origin when falling back to the deployment's server-side GEMINI_API_KEY
  if (!headerKey && secretKey && !isSameOriginBrowserRequest(request)) {
    return jsonResponse({ ok: false, error: "cross_origin_forbidden" }, 403);
  }

  const apiKey = headerKey || secretKey;

  if (!apiKey) {
    return jsonResponse({ ok: false, error: "missing_gemini_api_key" }, 400);
  }

  let rawJson: unknown;
  try {
    const bodyRead = await readBodyWithByteLimit(request, MAX_BODY_BYTES);
    if (!bodyRead.ok) {
      return jsonResponse(
        {
          ok: false,
          error:
            bodyRead.status === 413 ? "payload_too_large" : "invalid_json_body",
        },
        bodyRead.status,
      );
    }
    rawJson = JSON.parse(bodyRead.text);
  } catch {
    return jsonResponse({ ok: false, error: "invalid_json_body" }, 400);
  }

  const body = parseDecideBody(rawJson);
  if (!body) {
    return jsonResponse({ ok: false, error: "invalid_decide_request" }, 400);
  }

  if (body.candidateIds.length === 0) {
    return jsonResponse({ ok: false, error: "no_eligible_candidates" }, 400);
  }

  const envModel = env.GEMINI_MODEL?.trim();
  const model =
    body.model ??
    (envModel && ALLOWED_MODELS.has(envModel) ? envModel : DEFAULT_MODEL);

  const startedAt = Date.now();
  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetch(GEMINI_DECISIONS_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        model,
        input: body.input,
        questions: body.questions,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (err) {
    const isTimeout = err instanceof Error && err.name === "TimeoutError";
    const latencyMs = Date.now() - startedAt;
    logEvent("gemini_decide_error", {
      model,
      latencyMs,
      reason: isTimeout ? "timeout" : "transport_error",
    });
    return jsonResponse(
      {
        ok: false,
        error: isTimeout
          ? "gemini_decisions_timeout"
          : "gemini_decisions_transport_error",
      },
      isTimeout ? 504 : 502,
    );
  }

  const latencyMs = Date.now() - startedAt;

  if (!upstreamResponse.ok) {
    logEvent("gemini_decide_upstream_http", {
      model,
      status: upstreamResponse.status,
      latencyMs,
    });
    return jsonResponse(
      {
        ok: false,
        error: `gemini_decisions_http_${upstreamResponse.status}`,
      },
      upstreamResponse.status >= 400 && upstreamResponse.status < 500
        ? upstreamResponse.status
        : 502,
    );
  }

  let parsed: DecisionsApiPayload;
  try {
    parsed = (await upstreamResponse.json()) as DecisionsApiPayload;
  } catch {
    return jsonResponse(
      { ok: false, error: "gemini_decisions_invalid_response" },
      502,
    );
  }

  const answers = isPlainRecord(parsed.answers)
    ? (parsed.answers as Record<string, DecisionAnswer | undefined>)
    : null;

  if (!answers || Object.keys(answers).length === 0) {
    return jsonResponse(
      { ok: false, error: "gemini_decisions_invalid_response" },
      502,
    );
  }

  const reviewAns = answers.flag_human_review;
  const conflictAns = answers.evidence_conflict;
  const severityAns = answers.disruption_severity;
  const supplierAns = answers.recommended_supplier;

  const reviewProb = readAnswerNumber(reviewAns, ["noul", "value"], 1.0);
  const reviewConf = readAnswerNumber(reviewAns, ["confidence"], 0.0);
  const conflictProb = readAnswerNumber(conflictAns, ["noul", "value"], 0.0);
  const severityScore = readAnswerNumber(severityAns, ["score", "value"], 0.0);
  const severityConf = readAnswerNumber(
    severityAns,
    ["confidence"],
    reviewConf,
  );

  const allowedChoices = new Set(body.candidateIds);
  if (body.candidateIds.length < 2) {
    allowedChoices.add("escalate_no_order");
  }

  const rawChoice = readAnswerString(supplierAns, ["choice", "value"]);
  const choiceConf = readAnswerNumber(supplierAns, ["confidence"], 0.0);

  const candidateProbabilities: Record<string, number> = {};
  if (isPlainRecord(supplierAns?.probabilities)) {
    for (const [k, v] of Object.entries(supplierAns.probabilities)) {
      if (allowedChoices.has(k) && typeof v === "number" && Number.isFinite(v)) {
        candidateProbabilities[k] = Number(v.toFixed(4));
      }
    }
  }

  // Closed-set guardrail: reject forged or ineligible supplier IDs
  if (!rawChoice || !allowedChoices.has(rawChoice)) {
    logEvent("gemini_decide_forged_rejected", { model, latencyMs });
    return jsonResponse(
      {
        ok: false,
        error: "forged_candidate_rejected",
      },
      422,
    );
  }

  const escalateChosen = rawChoice === "escalate_no_order";
  const recommendedCandidateId = escalateChosen ? null : rawChoice;

  const nonNegativeConfs = [reviewConf, choiceConf, severityConf].filter(
    (c) => c >= 0,
  );
  const confidence = Number(
    (nonNegativeConfs.length > 0 ? Math.min(...nonNegativeConfs) : 0).toFixed(
      4,
    ),
  );
  const roundedSeverity = Number(severityScore.toFixed(4));
  const roundedConflict = Number(conflictProb.toFixed(4));
  const lowConfidence = confidence < CONFIDENCE_THRESHOLD;
  const flagReview =
    escalateChosen ||
    reviewProb >= 0.5 ||
    conflictProb >= 0.5 ||
    severityScore >= 1.5 ||
    lowConfidence;

  const usageSrc = isPlainRecord(parsed.usage)
    ? parsed.usage
    : isPlainRecord(parsed.usageMetadata)
      ? parsed.usageMetadata
      : undefined;
  const promptTokens = Math.max(
    0,
    Math.round(
      readNumber(usageSrc, ["total_input_tokens", "promptTokenCount"], 0),
    ),
  );
  const totalTokens = Math.max(
    promptTokens,
    Math.round(
      readNumber(usageSrc, ["total_tokens", "totalTokenCount"], promptTokens),
    ),
  );

  const tokenUsage: Record<string, number> = {
    outputTokens: 0,
    ...(promptTokens > 0 ? { promptTokens, totalTokens } : {}),
  };

  const selectedProb =
    recommendedCandidateId !== null
      ? (candidateProbabilities[recommendedCandidateId] ?? choiceConf)
      : choiceConf;

  const observations: string[] = [
    recommendedCandidateId !== null
      ? `Decisions API (${model}) selected '${recommendedCandidateId}' (p=${selectedProb.toFixed(2)}, confidence=${confidence.toFixed(2)}).`
      : `Decisions API (${model}) recommended holding and escalating to a human buyer (confidence=${confidence.toFixed(2)}).`,
    `Human review probability=${reviewProb.toFixed(2)}, evidence conflict=${conflictProb.toFixed(2)}, disruption severity=${severityScore.toFixed(2)}/3.00.`,
  ];
  if (lowConfidence) {
    observations.push(
      `Confidence ${confidence.toFixed(2)} is below threshold ${CONFIDENCE_THRESHOLD.toFixed(2)}; escalated to mandatory buyer review.`,
    );
  }

  const uncertainty = lowConfidence
    ? `Low confidence (${confidence.toFixed(2)} < ${CONFIDENCE_THRESHOLD.toFixed(2)})`
    : `Evidence conflict probability ${conflictProb.toFixed(2)}; disruption severity ${severityScore.toFixed(2)}/3.`;

  const buyerSummary =
    recommendedCandidateId !== null
      ? `Recommend ${recommendedCandidateId} (confidence ${Math.round(confidence * 100)}%, severity ${severityScore.toFixed(1)}/3)` +
        (flagReview
          ? " — human buyer review required."
          : " — within automated confidence bounds.")
      : `Hold and escalate to human buyer (confidence ${Math.round(confidence * 100)}%, severity ${severityScore.toFixed(1)}/3).`;

  const outcome =
    body.outcome === "auto" && flagReview ? "review" : (body.outcome ?? "review");

  logEvent("gemini_decide_ok", {
    model,
    latencyMs,
    confidence,
    severityScore: roundedSeverity,
    evidenceConflict: roundedConflict,
    flagReview,
  });

  return jsonResponse({
    runId: body.runId ?? "",
    decisionId: body.decisionId ?? "",
    material: body.material ?? "",
    decisionRevision: body.decisionRevision ?? 0,
    snapshotVersion: body.snapshotVersion ?? 0,
    stopEpoch: body.stopEpoch ?? 0,
    outcome,
    eligibleCandidateIds: body.candidateIds,
    recommendedSupplierId: recommendedCandidateId,
    evidenceConflict: roundedConflict,
    advisory: {
      mode: "gemini",
      modelId: model,
      recommendedCandidateId,
      observations,
      sourceIds: body.evidenceIds ?? [],
      uncertainty,
      flagReview,
      buyerSummary,
      latencyMs,
      tokenUsage,
      fallbackReason: null,
      confidence,
      candidateProbabilities,
      severityScore: roundedSeverity,
    },
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/v1/health") {
      if (request.method !== "GET" && request.method !== "HEAD") {
        return jsonResponse({ ok: false, error: "method_not_allowed" }, 405);
      }
      return jsonResponse({
        ok: true,
        runtime: "cloudflare-worker",
        geminiDefaultConfigured: Boolean(env.GEMINI_API_KEY?.trim()),
      });
    }

    if (url.pathname === "/api/v1/gemini/decide") {
      return handleGeminiDecide(request, env);
    }

    return env.ASSETS.fetch(request);
  },
};
