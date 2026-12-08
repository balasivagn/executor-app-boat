import {
  array,
  boolean,
  defineApp,
  mutation,
  number,
  object,
  query,
  record,
  renameTools,
  router,
  string,
  withApprovals,
  type AccountOf,
  type MutationContext,
  type QueryContext,
  type Sql,
} from "apps";
import { liveOpenapiRouter } from "apps/openapi";
import { always } from "apps/operations/approval";
import {
  BoatApiError,
  VALID_SANDBOX_ID,
  VALID_SNAPSHOT_NAME,
  asRecord,
  asRecords,
  boatRequest,
  bool,
  compact,
  normalizeCommandHistory,
  normalizeConversation,
  normalizeLimits,
  normalizeSandbox,
  normalizeSavedSnapshot,
  num,
  readActivity,
  recordActivity,
  sandboxPath,
  scrubSecrets,
  str,
  type BoatClient,
  type NewActivity,
} from "./boat-client.js";
import { boatOpenapiOptions } from "./openapi.js";
import { boat } from "./provider.js";
import {
  ActivityEntry,
  CommandHistoryResult,
  ConversationsResult,
  DashboardData,
  DeleteSandboxResult,
  DesktopLinkResult,
  HostPortResult,
  LimitsSummary,
  ListSandboxesResult,
  PromptAgentResult,
  RunCommandResult,
  SandboxDetailData,
  SandboxMutationResult,
  SaveSnapshotResult,
} from "./schema.js";

const requirements = {
  user: { accounts: { boat } },
  icons: [
    {
      src: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCA2NCA2NCI+PHJlY3Qgd2lkdGg9IjY0IiBoZWlnaHQ9IjY0IiByeD0iMTQiIGZpbGw9IiMwZjNkNWMiLz48cGF0aCBkPSJNMzAgMTB2MjhIMTN6IiBmaWxsPSIjZmZmIi8+PHBhdGggZD0iTTM0IDE4djIwaDE1eiIgZmlsbD0iIzdkZDNmYyIvPjxwYXRoIGQ9Ik0xMCA0M2g0NGwtOCAxMEgxOHoiIGZpbGw9IiNmYmJmMjQiLz48L3N2Zz4K",
      mimeType: "image/svg+xml",
    },
  ],
} as const;

type Query = QueryContext<typeof requirements>;
type Mutation = MutationContext<typeof requirements>;

const client = (context: {
  readonly user: { readonly accounts: { readonly boat: AccountOf<typeof boat> } };
  readonly fetch: BoatClient["fetch"];
  readonly signal: AbortSignal;
}): BoatClient => ({
  token: context.user.accounts.boat.fields.token,
  fetch: context.fetch,
  signal: context.signal,
});

const sandboxId = () => string({ minLength: 1, title: "Sandbox ID" });

/** `noAutoStop` is sent to Boat as `ttlSeconds: null`. */
const ttl = (input: { ttlSeconds?: number | undefined; noAutoStop?: boolean | undefined }) =>
  input.noAutoStop ? null : input.ttlSeconds;

const idempotency = (key: string | undefined): Record<string, string> =>
  key ? { "Idempotency-Key": key } : {};

// ---------------------------------------------------------------- Reads

const PLAN_LIMITS_FORBIDDEN =
  "Plan limits require account.read permission (not included on sandbox-only keys).";

/** Fall back for an optional part of a screen; a cancelled call still fails. */
async function optional<T>(signal: AbortSignal, load: () => Promise<T>, fallback: (error: unknown) => T) {
  try {
    return await load();
  } catch (error) {
    if (signal.aborted) throw error;
    return fallback(error);
  }
}

const ALLOWED_SIZES = new Set(["small", "default", "large", "xlarge"]);
const ALLOWED_PROVIDERS = new Set([
  "codex",
  "claude-code",
  "claude",
  "pi",
  "opencode",
  "prime-agent",
  "prime",
  "kimi",
  "kimi-code",
  "mistral",
  "antigravity",
  "agy",
]);

const limitsUnavailable = (error: unknown): LimitsSummary => ({
  available: false,
  message:
    error instanceof BoatApiError && error.status === 403
      ? PLAN_LIMITS_FORBIDDEN
      : error instanceof BoatApiError
        ? `Plan limits could not be loaded (HTTP ${error.status}).`
        : "Plan limits could not be loaded.",
});

const loadLimits = async (api: BoatClient) => normalizeLimits(await boatRequest(api, "/limits"));

const sandboxList = (data: Record<string, unknown>) =>
  asRecords(data.sandboxes).map(normalizeSandbox);

// ---------------------------------------------------------------- Writes

function log(sql: Sql, accountId: string, entry: NewActivity): void {
  try {
    recordActivity(sql, accountId, entry);
  } catch {
    // Boat has already acted; failing here would invite a duplicate retry.
    console.error("Could not record Boat activity");
  }
}

/** Run a Boat write and record a fixed safe action summary, whether it succeeds or fails. */
async function logged<T>(
  context: Mutation,
  entry: Omit<NewActivity, "status">,
  run: () => Promise<T>,
  outcome: (result: T) => Partial<NewActivity> = () => ({}),
): Promise<T> {
  const accountId = context.user.accounts.boat.id;
  let result: T;
  try {
    result = await run();
  } catch (error) {
    const reason = error instanceof BoatApiError ? `HTTP ${error.status}` : "request error";
    log(context.sql, accountId, { ...entry, summary: `Failed (${reason}): ${entry.summary}`, status: "failed" });
    throw error;
  }
  log(context.sql, accountId, { ...entry, status: "ok", ...outcome(result) });
  return result;
}

/** The shape shared by create, stop, resume, fork and update responses. */
function sandboxResult(data: Record<string, unknown>, fallbackId?: string): SandboxMutationResult {
  const sandbox = asRecord(data.sandbox) ? normalizeSandbox(data.sandbox) : undefined;
  const rawMessage = str(data.message) ?? str(data.giftLimitNotice);
  return compact<SandboxMutationResult>({
    ok: true,
    status: str(data.status) ?? sandbox?.state,
    sandbox,
    sandboxId: sandbox?.id || str(data.id) || fallbackId,
    message: rawMessage ? scrubSecrets(rawMessage) : undefined,
  });
}

const validSandboxOutcome = (result: SandboxMutationResult): Partial<NewActivity> =>
  compact({
    sandboxId: result.sandboxId && VALID_SANDBOX_ID.test(result.sandboxId) ? result.sandboxId : undefined,
  });

export const getDashboard = query(
  {
    description: "Sandboxes, plan limits, saved snapshots and recent activity in one call.",
    input: object({}),
    output: DashboardData,
  },
  async (context: Query): Promise<DashboardData> => {
    const api = client(context);
    const [list, limits, snapshots] = await Promise.all([
      boatRequest(api, "/sandboxes", { query: { limit: 100 } }),
      optional(context.signal, () => loadLimits(api), limitsUnavailable),
      optional(
        context.signal,
        async () => {
          const data = await boatRequest(api, "/saved-snapshots", { query: { limit: 100 } });
          return { available: true, items: asRecords(data.snapshots).map(normalizeSavedSnapshot) };
        },
        () => ({ available: false, items: [] }),
      ),
    ]);
    return {
      sandboxes: sandboxList(list),
      limits,
      savedSnapshots: snapshots.items,
      snapshotsAvailable: snapshots.available,
      recentActivity: readActivity(context.sql, context.user.accounts.boat.id, { limit: 30 }),
      fetchedAt: Date.now(),
    };
  },
);

export const getSandboxDetail = query(
  {
    description: "One sandbox with its recent app activity.",
    input: object({ sandboxId: sandboxId() }),
    output: SandboxDetailData,
  },
  async (context: Query, input): Promise<SandboxDetailData> => {
    const info = await boatRequest(client(context), sandboxPath(input.sandboxId));
    return {
      sandbox: normalizeSandbox(info.sandbox),
      recentActivity: readActivity(context.sql, context.user.accounts.boat.id, {
        sandboxId: input.sandboxId,
        limit: 25,
      }),
      fetchedAt: Date.now(),
    };
  },
);

export const listCommandHistory = query(
  {
    description:
      "Read recent commands run in a sandbox. Command text may contain sensitive arguments; requires approval.",
    input: object({
      sandboxId: sandboxId(),
      limit: number({ description: "1 to 100, default 25" }).optional(),
    }),
    output: CommandHistoryResult,
    approval: always(),
  },
  async (context: Query, input): Promise<CommandHistoryResult> => {
    const limit =
      input.limit === undefined ? 25 : Math.min(100, Math.max(1, Math.trunc(input.limit) || 1));
    const data = await boatRequest(client(context), sandboxPath(input.sandboxId, "/command-history"), {
      query: { limit },
    });
    return { commands: asRecords(data.commands).map(normalizeCommandHistory) };
  },
);

export const listConversations = query(
  {
    description:
      "Read recent agent conversations in a sandbox. Prompt previews may contain sensitive text; requires approval.",
    input: object({ sandboxId: sandboxId() }),
    output: ConversationsResult,
    approval: always(),
  },
  async (context: Query, input): Promise<ConversationsResult> => {
    const data = await boatRequest(client(context), sandboxPath(input.sandboxId, "/conversations"));
    return { conversations: asRecords(data.conversations).map(normalizeConversation) };
  },
);

export const listSandboxes = query(
  {
    description: "List sandboxes, filtered by state or name prefix, one page at a time.",
    input: object({
      state: string().optional(),
      namePrefix: string().optional(),
      cursor: string().optional(),
      limit: number().optional(),
    }),
    output: ListSandboxesResult,
  },
  async (context: Query, input): Promise<ListSandboxesResult> => {
    const data = await boatRequest(client(context), "/sandboxes", {
      query: {
        state: input.state,
        namePrefix: input.namePrefix,
        cursor: input.cursor,
        limit: input.limit,
      },
    });
    const page = asRecord(data.pageInfo);
    return compact<ListSandboxesResult>({
      sandboxes: sandboxList(data),
      hasMore: page?.hasMore === true,
      nextCursor: str(page?.nextCursor),
    });
  },
);

export const getLimits = query(
  { description: "Plan limits and current usage.", input: object({}), output: LimitsSummary },
  async (context: Query): Promise<LimitsSummary> => {
    try {
      return await loadLimits(client(context));
    } catch (error) {
      if (error instanceof BoatApiError && error.status === 403) return limitsUnavailable(error);
      throw error;
    }
  },
);

export const listActivity = query(
  {
    description: "Actions taken through this app with the selected account, newest first.",
    input: object({ sandboxId: string().optional(), limit: number().optional() }),
    output: array(ActivityEntry),
  },
  async (context: Query, input) =>
    readActivity(context.sql, context.user.accounts.boat.id, input),
);

export const createSandbox = mutation(
  {
    description: "Create a sandbox. It bills while running.",
    input: object({
      name: string().optional(),
      type: string({ description: "small, default, large or xlarge" }).optional(),
      ttlSeconds: number().optional(),
      noAutoStop: boolean().optional(),
      from: string({ description: "Saved snapshot to start from" }).optional(),
      environment: string().optional(),
      noEnv: boolean().optional(),
      idempotencyKey: string({
        minLength: 1,
        description: "Unique key (e.g. UUID) per distinct request; reuse when retrying.",
      }),
    }),
    output: SandboxMutationResult,
    approval: always(),
  },
  async (context: Mutation, input) => {
    const sizeLabel = input.type && ALLOWED_SIZES.has(input.type) ? ` ${input.type}` : "";
    return logged(
      context,
      { action: "create", summary: `Created${sizeLabel} sandbox` },
      async () =>
        sandboxResult(
          await boatRequest(client(context), "/sandboxes", {
            method: "POST",
            headers: idempotency(input.idempotencyKey),
            body: compact({
              name: input.name,
              type: input.type,
              ttlSeconds: ttl(input),
              from: input.from,
              environment: input.environment,
              noEnv: input.noEnv,
            }),
          }),
        ),
      validSandboxOutcome,
    );
  },
);

export const stopSandbox = mutation(
  {
    description: "Stop and archive a sandbox. It can be resumed later.",
    input: object({ sandboxId: sandboxId(), force: boolean().optional() }),
    output: SandboxMutationResult,
    approval: always(),
  },
  async (context: Mutation, input) =>
    logged(
      context,
      { action: "stop", summary: input.force ? "Force-stopped sandbox" : "Stopped sandbox", sandboxId: input.sandboxId },
      async () =>
        sandboxResult(
          await boatRequest(client(context), sandboxPath(input.sandboxId, "/stop"), {
            method: "POST",
            body: compact({ force: input.force }),
          }),
          input.sandboxId,
        ),
    ),
);

export const resumeSandbox = mutation(
  {
    description: "Resume a stopped sandbox. It bills while running.",
    input: object({
      sandboxId: sandboxId(),
      type: string().optional(),
      ttlSeconds: number().optional(),
      noAutoStop: boolean().optional(),
      failFast: boolean().optional(),
    }),
    output: SandboxMutationResult,
    approval: always(),
  },
  async (context: Mutation, input) => {
    const sizeNote = input.type && ALLOWED_SIZES.has(input.type) ? ` (${input.type})` : "";
    return logged(
      context,
      { action: "resume", summary: `Resumed sandbox${sizeNote}`, sandboxId: input.sandboxId },
      async () =>
        sandboxResult(
          await boatRequest(client(context), sandboxPath(input.sandboxId, "/resume"), {
            method: "POST",
            body: compact({ type: input.type, ttlSeconds: ttl(input), failFast: input.failFast }),
          }),
          input.sandboxId,
        ),
    );
  },
);

export const forkSandbox = mutation(
  {
    description: "Fork a sandbox into a new one. The fork bills while running.",
    input: object({
      sandboxId: sandboxId(),
      type: string().optional(),
      ttlSeconds: number().optional(),
      noAutoStop: boolean().optional(),
      idempotencyKey: string({
        minLength: 1,
        description: "Unique key (e.g. UUID) per distinct request; reuse when retrying.",
      }),
    }),
    output: SandboxMutationResult,
    approval: always(),
  },
  async (context: Mutation, input) =>
    logged(
      context,
      { action: "fork", summary: "Forked sandbox", sandboxId: input.sandboxId },
      async () =>
        sandboxResult(
          await boatRequest(client(context), sandboxPath(input.sandboxId, "/fork"), {
            method: "POST",
            headers: idempotency(input.idempotencyKey),
            body: compact({ type: input.type, ttlSeconds: ttl(input) }),
          }),
        ),
      (result) => ({
        summary:
          result.sandboxId && VALID_SANDBOX_ID.test(result.sandboxId)
            ? `Forked into ${result.sandboxId}`
            : "Forked sandbox",
      }),
    ),
);

export const extendSandbox = mutation(
  {
    description: "Change a sandbox's auto-stop time or name.",
    input: object({
      sandboxId: sandboxId(),
      ttlSeconds: number().optional(),
      noAutoStop: boolean().optional(),
      name: string().optional(),
    }),
    output: SandboxMutationResult,
    approval: always(),
  },
  async (context: Mutation, input) => {
    const body = compact({ ttlSeconds: ttl(input), name: input.name });
    if (Object.keys(body).length === 0) {
      throw new Error("Give ttlSeconds, noAutoStop or name to change.");
    }
    const changes = [
      input.noAutoStop
        ? "auto-stop off"
        : input.ttlSeconds === undefined
          ? undefined
          : `auto-stop ${Math.trunc(input.ttlSeconds)}s`,
      input.name === undefined ? undefined : "renamed",
    ].filter(Boolean);
    return logged(
      context,
      { action: "extend", summary: `Updated sandbox (${changes.join(", ")})`, sandboxId: input.sandboxId },
      async () =>
        sandboxResult(
          await boatRequest(client(context), sandboxPath(input.sandboxId), { method: "PATCH", body }),
          input.sandboxId,
        ),
    );
  },
);

export const deleteSandbox = mutation(
  {
    description: "Permanently delete a sandbox and its stored data. This cannot be undone.",
    input: object({ sandboxId: sandboxId() }),
    output: DeleteSandboxResult,
    approval: always(),
  },
  async (context: Mutation, input) =>
    logged(
      context,
      { action: "delete", summary: "Requested permanent deletion", sandboxId: input.sandboxId },
      async () => {
        const data = await boatRequest(client(context), sandboxPath(input.sandboxId), {
          method: "DELETE",
          headers: { "X-Ascii-Confirm-Delete": input.sandboxId },
        });
        const operation = asRecord(data.operation);
        const rawMessage = str(data.message);
        return compact<DeleteSandboxResult>({
          ok: true,
          sandboxId: input.sandboxId,
          operationId: str(operation?.id),
          status: str(operation?.status),
          message: rawMessage ? scrubSecrets(rawMessage) : undefined,
        });
      },
    ),
);

export const runCommand = mutation(
  {
    description: "Run a shell command in a sandbox. Set detached for long-running processes.",
    input: object({
      sandboxId: sandboxId(),
      command: string({ minLength: 1 }),
      cwd: string().optional(),
      timeoutSeconds: number({ description: "1 to 600" }).optional(),
      detached: boolean().optional(),
      user: string().optional(),
      env: record(string()).optional(),
      stdin: string().optional(),
    }),
    output: RunCommandResult,
    approval: always(),
  },
  async (context: Mutation, input) => {
    // `env` and `stdin` often carry secrets; command text is never persisted to activity_log either.
    return logged(
      context,
      {
        action: "command",
        summary: input.detached ? "Start detached command" : "Run shell command",
        sandboxId: input.sandboxId,
      },
      async () => {
        const data = await boatRequest(client(context), sandboxPath(input.sandboxId, "/commands"), {
          method: "POST",
          body: compact({
            command: input.command,
            cwd: input.cwd,
            timeoutSeconds: input.timeoutSeconds,
            detached: input.detached,
            user: input.user,
            env: input.env,
            stdin: input.stdin,
            stream: false,
          }),
        });
        return compact<RunCommandResult>({
          ok: true,
          commandId: str(data.commandId),
          processId: str(data.processId),
          pid: num(data.pid),
          detached: input.detached === true || data.type === "command.started",
          success: bool(data.success),
          exitCode: num(data.exitCode),
          timedOut: bool(data.timedOut),
          stdout: typeof data.stdout === "string" ? data.stdout : undefined,
          stderr: typeof data.stderr === "string" ? data.stderr : undefined,
          stdoutTruncated: bool(data.stdoutTruncated),
          stderrTruncated: bool(data.stderrTruncated),
          cwd: str(data.cwd),
          startedAt: str(data.startedAt),
          finishedAt: str(data.finishedAt),
        });
      },
      (result) =>
        result.detached
          ? { summary: "Started detached command", status: "started" }
          : result.timedOut
            ? { summary: "Command timed out", status: "timeout" }
            : result.exitCode !== undefined
              ? {
                  summary: `Command exited ${Math.trunc(result.exitCode)}`,
                  status: result.success === false ? "failed" : "ok",
                }
              : { summary: "Command finished", status: result.success === false ? "failed" : "ok" },
    );
  },
);

export const hostPort = mutation(
  {
    description:
      "Expose a sandbox port on an HTTPS URL. A protected URL contains an access token: treat it as a secret.",
    input: object({
      sandboxId: sandboxId(),
      port: number(),
      isPublic: boolean({ description: "Anyone with the URL can open it. Defaults to false." }).optional(),
      localhost: boolean().optional(),
      title: string().optional(),
    }),
    output: HostPortResult,
    approval: always(),
  },
  async (context: Mutation, input) => {
    const visibility = input.isPublic ? "public" : "private";
    const portNum = Math.trunc(input.port);
    return logged(
      context,
      { action: "host", summary: `Expose port ${portNum} (${visibility})`, sandboxId: input.sandboxId },
      async (): Promise<HostPortResult> => {
        const data = await boatRequest(client(context), sandboxPath(input.sandboxId, "/host"), {
          method: "POST",
          body: compact({
            port: input.port,
            public: input.isPublic ?? false,
            localhost: input.localhost ?? false,
            title: input.title || undefined,
          }),
        });
        const url = str(data.url);
        if (!url) throw new Error("Boat did not return a URL for the hosted port.");
        const isProtected = bool(data.isProtected) ?? !input.isPublic;
        return {
          ok: true,
          port: num(data.port) ?? input.port,
          url,
          isProtected,
          access: str(data.access) ?? (isProtected ? "private" : "public"),
          localhost: bool(data.localhost) ?? input.localhost ?? false,
        };
      },
      (result) => ({ summary: `Exposed port ${Math.trunc(result.port)} (${visibility})` }),
    );
  },
);

export const openDesktop = mutation(
  {
    description:
      "Get the desktop stream URL for a sandbox. The URL is a secret: open it, never log or repeat it.",
    input: object({
      sandboxId: sandboxId(),
      vnc: boolean().optional(),
      theme: string().optional(),
      publicAccess: boolean().optional(),
    }),
    output: DesktopLinkResult,
    approval: always(),
  },
  async (context: Mutation, input) =>
    logged(
      context,
      { action: "desktop", summary: "Requested desktop stream link", sandboxId: input.sandboxId },
      async () => {
        const data = await boatRequest(client(context), sandboxPath(input.sandboxId, "/desktop"), {
          method: "POST",
          query: { vnc: input.vnc ? 1 : undefined, theme: input.theme },
          body: compact({ publicAccess: input.publicAccess }),
        });
        const rawMessage = str(data.message);
        return compact<DesktopLinkResult>({
          ok: true,
          desktopUrl: str(data.desktopUrl),
          ip: str(data.ip),
          mode: str(data.mode),
          provisioning: data.provisioning === true,
          message: rawMessage ? scrubSecrets(rawMessage) : undefined,
        });
      },
    ),
);

export const promptAgent = mutation(
  {
    description: "Send a prompt to a coding agent inside a sandbox. Returns once the prompt is queued.",
    input: object({
      sandboxId: sandboxId(),
      prompt: string({ minLength: 1 }),
      provider: string({ description: "For example codex, claude-code, pi or opencode" }).optional(),
      model: string().optional(),
      reasoningEffort: string().optional(),
      fast: boolean().optional(),
      speed: string({ description: "standard, fast or ultrafast" }).optional(),
      newConversation: boolean().optional(),
      conversationId: string().optional(),
    }),
    output: PromptAgentResult,
    approval: always(),
  },
  async (context: Mutation, input) => {
    const safeProvider =
      input.provider && ALLOWED_PROVIDERS.has(input.provider) ? input.provider : "default agent";
    return logged(
      context,
      { action: "prompt", summary: `Queued prompt (${safeProvider})`, sandboxId: input.sandboxId },
      async () => {
        const data = await boatRequest(client(context), sandboxPath(input.sandboxId, "/prompt"), {
          method: "POST",
          body: compact({
            prompt: input.prompt,
            provider: input.provider,
            model: input.model,
            reasoningEffort: input.reasoningEffort,
            fast: input.fast,
            speed: input.speed,
            new: input.newConversation,
            conversationId: input.conversationId,
          }),
        });
        return compact<PromptAgentResult>({
          ok: true,
          promptId: str(data.promptId) ?? str(data.id),
          conversationId: str(data.conversationId),
          status: str(data.status) ?? "queued",
          provider: str(data.provider),
          model: str(data.model),
        });
      },
    );
  },
);

export const saveSnapshot = mutation(
  {
    description: "Save a sandbox as a named snapshot that new sandboxes can start from.",
    input: object({ sandboxId: sandboxId(), name: string({ minLength: 1 }) }),
    output: SaveSnapshotResult,
    approval: always(),
  },
  async (context: Mutation, input) => {
    const snapSummary = VALID_SNAPSHOT_NAME.test(input.name)
      ? `Saved snapshot ${input.name}`
      : "Saved snapshot";
    return logged(
      context,
      { action: "snapshot", summary: snapSummary, sandboxId: input.sandboxId },
      async (): Promise<SaveSnapshotResult> => {
        const data = await boatRequest(client(context), "/saved-snapshots", {
          method: "POST",
          body: { sandboxId: input.sandboxId, name: input.name },
        });
        return {
          ok: true,
          status: str(data.status) ?? "saving",
          snapshot: normalizeSavedSnapshot(data.snapshot),
        };
      },
    );
  },
);

const UNUSABLE_STREAM_TOOLS = new Set(["eventsStream", "attachCommand"]);

const SENSITIVE_OPENAPI_READS = new Set([
  "readFile",
  "listFiles",
  "searchFiles",
  "findInFiles",
  "getSnapshotTree",
  "getSnapshotFile",
  "getSnapshotDownload",
  "artifact",
  "commandStatus",
  "commandHistory",
  "getCommand",
  "commandLogs",
  "processes",
  "events",
  "conversations",
  "promptRunStatus",
  "getCiJobLog",
  "secrets",
  "apiKeys",
  "listCustomerKeyRewraps",
]);

export default defineApp(requirements, async ({ user, cache, fetch, signal }) => ({
  tools: router({
    getDashboard,
    getSandboxDetail,
    listSandboxes,
    listCommandHistory,
    listConversations,
    getLimits,
    listActivity,
    createSandbox,
    stopSandbox,
    resumeSandbox,
    forkSandbox,
    extendSandbox,
    deleteSandbox,
    runCommand,
    hostPort,
    openDesktop,
    promptAgent,
    saveSnapshot,
    // Every other Boat endpoint, generated from Boat's own API definition.
    api: withApprovals(
      renameTools(
        liveOpenapiRouter({
          ...boatOpenapiOptions,
          cache,
          fetch,
          signal,
          account: user?.accounts.boat,
        }),
        (name) => (UNUSABLE_STREAM_TOOLS.has(name.split(".").pop() ?? "") ? undefined : name),
      ),
      (tool, name) =>
        tool.kind === "mutation" || SENSITIVE_OPENAPI_READS.has(name.split(".").pop() ?? "")
          ? always()
          : undefined,
    ),
  }),
}));
