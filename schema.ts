// Shared by the server and the browser UI: import only from "apps".
import { array, boolean, number, object, record, string, type Infer } from "apps";

export const SandboxSummary = object({
  id: string(),
  name: string(),
  state: string(),
  desktopAvailable: boolean(),
  snapshotAvailable: boolean(),
  type: string().optional(),
  vcpu: number().optional(),
  memoryGB: number().optional(),
  health: string().optional(),
  healthReason: string().optional(),
  hydrated: boolean().optional(),
  environment: string().optional(),
  archiveAfter: string().optional(),
  ttlSeconds: number().optional(),
  createdAt: string().optional(),
  stoppedAt: string().optional(),
  ip: string().optional(),
  sshEndpoint: string().optional(),
  subdomain: string().optional(),
  error: string().optional(),
  labels: record(string()).optional(),
});
export type SandboxSummary = Infer<typeof SandboxSummary>;

export const LimitsSummary = object({
  available: boolean(),
  message: string().optional(),
  activeSandboxes: number().optional(),
  maxActiveSandboxes: number().optional(),
  canStart: boolean().optional(),
  billingStatus: string().optional(),
  accessTier: string().optional(),
  maxCreationRequestsPerMinute: number().optional(),
  maxCreationRequestsPerDay: number().optional(),
  creditBalanceSeconds: number().optional(),
});
export type LimitsSummary = Infer<typeof LimitsSummary>;

export const SavedSnapshotSummary = object({
  name: string(),
  status: string(),
  sourceSandboxId: string().optional(),
  type: string().optional(),
  sizeBytes: number().optional(),
  createdAt: string().optional(),
  error: string().optional(),
});
export type SavedSnapshotSummary = Infer<typeof SavedSnapshotSummary>;

export const CommandHistoryEntry = object({
  commandId: string(),
  command: string(),
  status: string(),
  cwd: string().optional(),
  mode: string().optional(),
  exitCode: number().optional(),
  startedAt: string().optional(),
  finishedAt: string().optional(),
});
export type CommandHistoryEntry = Infer<typeof CommandHistoryEntry>;

export const ConversationEntry = object({
  id: string(),
  lastHarness: string().optional(),
  lastModel: string().optional(),
  lastPromptPreview: string().optional(),
  running: boolean().optional(),
  prompts: number().optional(),
  lastPromptAt: string().optional(),
});
export type ConversationEntry = Infer<typeof ConversationEntry>;

export const ActivityEntry = object({
  id: string(),
  action: string(),
  summary: string(),
  status: string(),
  createdAt: number(),
  sandboxId: string().optional(),
  sandboxName: string().optional(),
});
export type ActivityEntry = Infer<typeof ActivityEntry>;

export const DashboardData = object({
  sandboxes: array(SandboxSummary),
  limits: LimitsSummary,
  savedSnapshots: array(SavedSnapshotSummary),
  snapshotsAvailable: boolean(),
  recentActivity: array(ActivityEntry),
  fetchedAt: number(),
});
export type DashboardData = Infer<typeof DashboardData>;

export const SandboxDetailData = object({
  sandbox: SandboxSummary,
  recentActivity: array(ActivityEntry),
  fetchedAt: number(),
});
export type SandboxDetailData = Infer<typeof SandboxDetailData>;

export const CommandHistoryResult = object({
  commands: array(CommandHistoryEntry),
});
export type CommandHistoryResult = Infer<typeof CommandHistoryResult>;

export const ConversationsResult = object({
  conversations: array(ConversationEntry),
});
export type ConversationsResult = Infer<typeof ConversationsResult>;

export const ListSandboxesResult = object({
  sandboxes: array(SandboxSummary),
  hasMore: boolean(),
  nextCursor: string().optional(),
});
export type ListSandboxesResult = Infer<typeof ListSandboxesResult>;

export const SandboxMutationResult = object({
  ok: boolean(),
  status: string().optional(),
  sandbox: SandboxSummary.optional(),
  sandboxId: string().optional(),
  message: string().optional(),
});
export type SandboxMutationResult = Infer<typeof SandboxMutationResult>;

export const DeleteSandboxResult = object({
  ok: boolean(),
  sandboxId: string(),
  operationId: string().optional(),
  status: string().optional(),
  message: string().optional(),
});
export type DeleteSandboxResult = Infer<typeof DeleteSandboxResult>;

export const RunCommandResult = object({
  ok: boolean(),
  commandId: string().optional(),
  processId: string().optional(),
  pid: number().optional(),
  detached: boolean(),
  success: boolean().optional(),
  exitCode: number().optional(),
  timedOut: boolean().optional(),
  stdout: string().optional(),
  stderr: string().optional(),
  stdoutTruncated: boolean().optional(),
  stderrTruncated: boolean().optional(),
  cwd: string().optional(),
  startedAt: string().optional(),
  finishedAt: string().optional(),
});
export type RunCommandResult = Infer<typeof RunCommandResult>;

export const HostPortResult = object({
  ok: boolean(),
  port: number(),
  url: string(),
  isProtected: boolean(),
  access: string(),
  localhost: boolean(),
});
export type HostPortResult = Infer<typeof HostPortResult>;

export const DesktopLinkResult = object({
  ok: boolean(),
  desktopUrl: string().optional(),
  ip: string().optional(),
  mode: string().optional(),
  provisioning: boolean(),
  message: string().optional(),
});
export type DesktopLinkResult = Infer<typeof DesktopLinkResult>;

export const PromptAgentResult = object({
  ok: boolean(),
  promptId: string().optional(),
  conversationId: string().optional(),
  status: string(),
  provider: string().optional(),
  model: string().optional(),
});
export type PromptAgentResult = Infer<typeof PromptAgentResult>;

export const SaveSnapshotResult = object({
  ok: boolean(),
  status: string(),
  snapshot: SavedSnapshotSummary,
});
export type SaveSnapshotResult = Infer<typeof SaveSnapshotResult>;
