import type { Sql, SqlReader } from "apps";
import { BOAT_API_BASE } from "./provider.js";
import type {
  ActivityEntry,
  CommandHistoryEntry,
  ConversationEntry,
  LimitsSummary,
  SandboxSummary,
  SavedSnapshotSummary,
} from "./schema.js";

// ---------------------------------------------------------------- HTTP

const SAFE_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  invalid_json: "The request payload was not valid JSON.",
  prompt_required: "A prompt is required.",
  provider_required: "An agent provider is required.",
  invalid_name: "That name is not valid.",
  no_changes: "No changes were requested.",
  invalid_path: "The file path is not valid.",
  invalid_timeout: "Timeout must be between 1 and 600 seconds.",
  invalid_env: "Environment variables were not accepted by Boat.",
  unknown_environment: "The requested environment does not exist.",
  trial_auto_stop_required: "Free-trial sandboxes require an auto-stop time of at most 2 hours.",
  fast_mode_not_supported: "Fast mode is not supported for this model.",
  ultrafast_not_supported: "Ultrafast mode is not supported for this model.",
  invalid_speed: "The requested speed tier is not valid.",
  invalid_query: "Invalid query parameters were sent.",
  unauthorized: "Boat rejected the API key. Reconnect your account in Executor.",
  billing_required: "Boat billing is required before starting sandboxes.",
  team_member_cap_reached: "Your organization member usage cap has been reached.",
  trial_machine_class_not_allowed: "This sandbox size requires a paid Boat plan.",
  org_suspended: "This Boat organization is currently suspended.",
  api_key_expired: "Your Boat API key has expired. Connect a new key in Executor.",
  api_key_action_forbidden: "Your Boat API key does not have permission for this action.",
  api_key_sandbox_forbidden: "Your Boat API key does not have access to this sandbox.",
  sandbox_bound: "This call cannot use an outside key from inside a restricted sandbox.",
  not_found: "The requested sandbox or resource was not found.",
  snapshot_not_found: "The requested snapshot was not found.",
  file_too_large: "The file exceeds Boat's 5 MiB inline limit.",
  account_not_ready: "Your Boat account is not ready yet.",
  provider_not_configured: "Configure this agent provider in Boat's Agents dashboard first.",
  sandbox_not_promptable: "This sandbox is not in a state that accepts prompts.",
  machine_not_running: "The sandbox is stopped. Resume it first.",
  sandbox_starting: "The sandbox is still starting. Retry in a few seconds.",
  sandbox_not_ready: "The sandbox is not ready for this operation.",
  sandbox_running_stop_first: "Stop the sandbox before changing its size or environment.",
  sandbox_resuming: "The sandbox is already resuming.",
  sandbox_stopping: "The sandbox is already stopping.",
  sandbox_securing: "The sandbox is applying its network policy.",
  snapshots_disabled: "Snapshots are disabled for this sandbox.",
  snapshot_data_expired: "This stopped sandbox's snapshot data has expired.",
  idempotency_in_progress: "A request with this idempotency key is still in progress. Retry shortly.",
  idempotency_key_reused: "This idempotency key was already used with a different request.",
  rate_limited: "Boat start rate limit reached. Wait a moment and retry.",
  limit_reached: "Active sandbox limit reached for your Boat plan.",
  member_limit_reached: "Your organization member limit was reached.",
  trial_compute_limit_reached: "Free-trial compute hours limit reached.",
  IP_RATE_LIMIT_EXCEEDED: "Boat API request rate limit exceeded. Wait a moment and retry.",
  sandbox_direct_failed: "The sandbox agent did not respond in time. Check state and retry.",
  no_ready_machine: "No machine of that size is immediately available. Retry shortly.",
  service_unavailable: "Boat is temporarily unavailable. Retry shortly.",
  browser_not_ready: "The sandbox browser is not ready yet.",
  ssh_host_key_unavailable: "SSH host key is not available yet.",
};

function safeStatusMessage(status: number): string {
  switch (status) {
    case 400:
      return "Boat rejected the request parameters (HTTP 400).";
    case 401:
      return "Boat rejected the API key. Reconnect your account in Executor (HTTP 401).";
    case 402:
      return "Boat billing is required for this action (HTTP 402).";
    case 403:
      return "Your Boat API key lacks permission for this action (HTTP 403).";
    case 404:
      return "The requested sandbox or resource was not found (HTTP 404).";
    case 409:
      return "The sandbox is in a conflicting state for this action (HTTP 409).";
    case 413:
      return "The payload or file is too large for this endpoint (HTTP 413).";
    case 429:
      return "Boat rate or plan limit reached. Wait a moment and retry (HTTP 429).";
    case 502:
    case 503:
      return `Boat is temporarily unavailable (HTTP ${status}). Retry shortly.`;
    default:
      return `Boat request failed with HTTP ${status}.`;
  }
}

function safeUpstreamError(value: unknown, fallback: string): string | undefined {
  if (value === undefined || value === null || value === "") return undefined;
  const record = asRecord(value);
  if (record) {
    const code = str(record.code);
    if (code && code in SAFE_ERROR_MESSAGES) return SAFE_ERROR_MESSAGES[code];
    if (code || str(record.message)) return fallback;
    return undefined;
  }
  if (typeof value === "string") return SAFE_ERROR_MESSAGES[value] ?? fallback;
  return fallback;
}

export class BoatApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly requestId: string | undefined;
  readonly retryable: boolean;

  constructor(details: {
    status: number;
    code: string;
    message: string;
    requestId?: string | undefined;
    retryable?: boolean;
  }) {
    super(details.message);
    this.name = "BoatApiError";
    this.status = details.status;
    this.code = details.code;
    this.requestId = details.requestId;
    this.retryable = details.retryable ?? false;
  }
}

export interface BoatClient {
  readonly token: string;
  readonly fetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
  readonly signal: AbortSignal;
}

export interface BoatRequestOptions {
  readonly method?: "GET" | "POST" | "PATCH" | "DELETE";
  readonly query?: Readonly<Record<string, string | number | undefined>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: Readonly<Record<string, unknown>>;
}

/** One Boat API call. Throws `BoatApiError` with fixed allowlisted messages so upstream text never leaks secrets. */
export async function boatRequest(
  client: BoatClient,
  path: string,
  options: BoatRequestOptions = {},
): Promise<Record<string, unknown>> {
  const url = new URL(`${BOAT_API_BASE}${path}`);
  for (const [key, value] of Object.entries(options.query ?? {})) {
    if (value !== undefined && value !== "") url.searchParams.set(key, String(value));
  }

  const init: RequestInit = {
    method: options.method ?? "GET",
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers,
      Authorization: `Bearer ${client.token}`,
    },
    redirect: "manual",
    signal: client.signal,
  };
  if (options.body) init.body = JSON.stringify(options.body);

  const response = await client.fetch(url.toString(), init);
  if (response.status >= 300 && response.status < 400) {
    throw new BoatApiError({
      status: response.status,
      code: "unexpected_redirect",
      message: "Boat API returned an unexpected redirect.",
    });
  }
  const raw = await response.text();
  let data: Record<string, unknown> | undefined;
  try {
    data = asRecord(JSON.parse(raw));
  } catch {
    data = undefined;
  }

  if (!response.ok || data?.ok === false) {
    const error = asRecord(data?.error);
    const details = asRecord(error?.details);
    const rawCode = str(error?.code) ?? str(data?.code);
    const code = rawCode && rawCode in SAFE_ERROR_MESSAGES ? rawCode : "http_error";
    const safeMessage = SAFE_ERROR_MESSAGES[code] ?? safeStatusMessage(response.status);
    throw new BoatApiError({
      status: response.status,
      code,
      message: safeMessage,
      requestId: str(data?.requestId) ?? str(response.headers.get("x-request-id")),
      retryable: (details?.retryable ?? error?.retryable ?? data?.retryable) === true,
    });
  }
  if (!data) {
    throw new BoatApiError({
      status: response.status,
      code: "invalid_response",
      message: "Boat returned a response that is not a JSON object.",
    });
  }
  return data;
}

export const sandboxPath = (sandboxId: string, suffix = ""): string =>
  `/sandboxes/${encodeURIComponent(sandboxId)}${suffix}`;

// ---------------------------------------------------------------- Coercion

export function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

export function asRecords(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.map(asRecord).filter((item): item is Record<string, unknown> => item !== undefined);
}

export function str(value: unknown): string | undefined {
  if (typeof value === "string") return value === "" ? undefined : value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

export function num(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function bool(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

/** Drop `undefined` keys so results are plain JSON. */
export function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}

// ---------------------------------------------------------------- Normalizers
// Each one copies named fields only, so secrets such as `desktopUrl` never pass through.

function normalizeLabels(value: unknown): Record<string, string> | undefined {
  const labels = asRecord(value);
  if (!labels) return undefined;
  return Object.fromEntries(
    Object.entries(labels).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
  );
}

function safeStr(value: unknown): string | undefined {
  const s = str(value);
  return s ? scrubSecrets(s) : undefined;
}

export function normalizeSandbox(value: unknown): SandboxSummary {
  const raw = asRecord(value) ?? {};
  const id = str(raw.id) ?? "";
  return compact<SandboxSummary>({
    id,
    name: safeStr(raw.name) ?? id,
    state: str(raw.state) ?? "unknown",
    desktopAvailable: raw.desktopAvailable === true,
    snapshotAvailable: raw.snapshotAvailable === true,
    type: str(raw.type),
    vcpu: num(raw.vcpu),
    memoryGB: num(raw.memoryGB),
    health: str(raw.health),
    healthReason: safeStr(raw.healthReason),
    hydrated: bool(raw.hydrated),
    environment: safeStr(raw.environment),
    archiveAfter: str(raw.archiveAfter),
    ttlSeconds: num(raw.ttlSeconds),
    createdAt: str(raw.createdAt),
    stoppedAt: str(raw.stoppedAt),
    ip: str(raw.ip),
    sshEndpoint: str(raw.sshEndpoint),
    subdomain: str(raw.subdomain),
    error: safeUpstreamError(raw.error, "Boat reported a sandbox error."),
    labels: normalizeLabels(raw.labels),
  });
}

export function normalizeLimits(value: unknown): LimitsSummary {
  const raw = asRecord(value) ?? {};
  return compact<LimitsSummary>({
    available: true,
    message: safeStr(raw.startBlockedReason) ?? safeStr(raw.blockedReason),
    activeSandboxes: num(raw.activeSandboxes),
    maxActiveSandboxes: num(raw.maxActiveSandboxes),
    canStart: bool(raw.canStart),
    billingStatus: str(raw.billingStatus),
    accessTier: str(raw.accessTier),
    maxCreationRequestsPerMinute: num(raw.maxCreationRequestsPerMinute),
    maxCreationRequestsPerDay: num(raw.maxCreationRequestsPerDay),
    creditBalanceSeconds: num(raw.creditBalanceSeconds),
  });
}

export function normalizeSavedSnapshot(value: unknown): SavedSnapshotSummary {
  const raw = asRecord(value) ?? {};
  return compact<SavedSnapshotSummary>({
    name: str(raw.name) ?? "",
    status: str(raw.status) ?? "unknown",
    sourceSandboxId: str(raw.sourceSandboxId),
    type: str(raw.type),
    sizeBytes: num(raw.sizeBytes),
    createdAt: str(raw.createdAt),
    error: safeUpstreamError(raw.error, "Boat reported a snapshot failure."),
  });
}

export function normalizeCommandHistory(value: unknown): CommandHistoryEntry {
  const raw = asRecord(value) ?? {};
  return compact<CommandHistoryEntry>({
    commandId: str(raw.commandId) ?? "",
    command: safeStr(raw.command) ?? "",
    status: str(raw.status) ?? "unknown",
    cwd: str(raw.cwd),
    mode: str(raw.mode),
    exitCode: num(raw.exitCode),
    startedAt: str(raw.startedAt),
    finishedAt: str(raw.finishedAt),
  });
}

export function normalizeConversation(value: unknown): ConversationEntry {
  const raw = asRecord(value) ?? {};
  return compact<ConversationEntry>({
    id: str(raw.id) ?? "",
    lastHarness: str(raw.lastHarness),
    lastModel: str(raw.lastModel),
    lastPromptPreview: safeStr(raw.lastPromptPreview),
    running: bool(raw.running),
    prompts: num(raw.prompts),
    lastPromptAt: str(raw.lastPromptAt),
  });
}

// ---------------------------------------------------------------- Redaction

export const VALID_SANDBOX_ID = /^bx_[23456789abcdefghjkmnpqrstuvwxyz]{8}$/;
export const VALID_SNAPSHOT_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** Scrub tokens from free-form text displayed in read responses. */
export function scrubSecrets(text: string): string {
  return text
    .replace(/(?<![A-Za-z0-9])(_?)token=[^&#\s"']+/gi, "$1token=[redacted]")
    .replace(/\b(boat|box)_[A-Za-z0-9_-]{8,}/g, "$1_[redacted]")
    .replace(/\bBearer\s+[^\s"']+/gi, "Bearer [redacted]");
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

// ---------------------------------------------------------------- Activity log
// Activity rows only retain fixed action descriptions and validated sandbox IDs.
// User-supplied names, commands, prompts, URLs, and raw error strings are never stored.

export interface NewActivity {
  readonly action: string;
  readonly summary: string;
  readonly status: string;
  readonly sandboxId?: string | undefined;
}

export function recordActivity(sql: Sql, accountId: string, entry: NewActivity): void {
  const safeSandboxId = entry.sandboxId && VALID_SANDBOX_ID.test(entry.sandboxId) ? entry.sandboxId : null;
  sql.exec(
    "INSERT INTO activity_log (id, account_id, sandbox_id, sandbox_name, action, summary, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, CAST(? AS INTEGER))",
    crypto.randomUUID(),
    accountId,
    safeSandboxId,
    null,
    entry.action,
    truncate(scrubSecrets(entry.summary), 180),
    entry.status,
    Date.now(),
  );
}

export function readActivity(
  sql: SqlReader,
  accountId: string,
  opts: { sandboxId?: string | undefined; limit?: number | undefined } = {},
): ActivityEntry[] {
  const limit = Math.min(100, Math.max(1, Math.trunc(opts.limit ?? 30) || 1));
  const bySandbox = opts.sandboxId !== undefined;
  const rows = sql
    .exec(
      `SELECT id, sandbox_id, action, summary, status, created_at FROM activity_log WHERE account_id = ?${
        bySandbox ? " AND sandbox_id = ?" : ""
      } ORDER BY created_at DESC LIMIT CAST(? AS INTEGER)`,
      ...(bySandbox ? [accountId, opts.sandboxId as string, limit] : [accountId, limit]),
    )
    .toArray();
  return rows.map((row) =>
    compact<ActivityEntry>({
      id: String(row.id),
      action: String(row.action),
      summary: String(row.summary),
      status: String(row.status),
      createdAt: Number(row.created_at),
      sandboxId: str(row.sandbox_id),
    }),
  );
}
