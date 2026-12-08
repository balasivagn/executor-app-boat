import { StrictMode, useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { createAppClient, mutationReference, queryReference } from "apps/client";
import { useAppQuery } from "apps/react";
import type {
  createSandbox,
  deleteSandbox,
  extendSandbox,
  forkSandbox,
  getDashboard,
  getSandboxDetail,
  hostPort,
  listCommandHistory,
  listConversations,
  openDesktop,
  promptAgent,
  resumeSandbox,
  runCommand,
  saveSnapshot,
  stopSandbox,
} from "../index.js";
import {
  CommandHistoryResult,
  ConversationsResult,
  DashboardData,
  DeleteSandboxResult,
  DesktopLinkResult,
  HostPortResult,
  PromptAgentResult,
  RunCommandResult,
  SandboxDetailData,
  SandboxMutationResult,
  SaveSnapshotResult,
  type ActivityEntry,
  type CommandHistoryEntry,
  type ConversationEntry,
  type LimitsSummary,
  type SandboxSummary,
  type SavedSnapshotSummary,
} from "../schema.js";
import "./style.css";

// ---------------------------------------------------------------- Client, references and live queries

const client = createAppClient();

/** Drop `undefined` fields: apps/client rejects inputs containing undefined values. */
function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}

const dashboardRef = queryReference<typeof getDashboard>("getDashboard");
const detailRef = queryReference<typeof getSandboxDetail>("getSandboxDetail");
const commandHistoryRef = queryReference<typeof listCommandHistory>("listCommandHistory");
const conversationsRef = queryReference<typeof listConversations>("listConversations");

const ops = {
  createSandbox: mutationReference<typeof createSandbox>("createSandbox"),
  stopSandbox: mutationReference<typeof stopSandbox>("stopSandbox"),
  resumeSandbox: mutationReference<typeof resumeSandbox>("resumeSandbox"),
  forkSandbox: mutationReference<typeof forkSandbox>("forkSandbox"),
  extendSandbox: mutationReference<typeof extendSandbox>("extendSandbox"),
  deleteSandbox: mutationReference<typeof deleteSandbox>("deleteSandbox"),
  runCommand: mutationReference<typeof runCommand>("runCommand"),
  hostPort: mutationReference<typeof hostPort>("hostPort"),
  openDesktop: mutationReference<typeof openDesktop>("openDesktop"),
  promptAgent: mutationReference<typeof promptAgent>("promptAgent"),
  saveSnapshot: mutationReference<typeof saveSnapshot>("saveSnapshot"),
};

/** One shared live subscription for the whole page. */
const dashboardAtom = client.queryAtom(dashboardRef, {}, DashboardData);

// ---------------------------------------------------------------- Constants

const RUNNING_STATES = new Set(["ready", "idle", "running", "provisioning", "provisioned", "cloning"]);
const STOPPED_STATES = new Set(["archived", "archiving", "error"]);
/** States where the sandbox is up and accepts commands, desktop and stop. */
const LIVE_STATES = new Set(["ready", "idle", "running"]);
/** States a sandbox can be resumed or forked from. */
const RESUMABLE_STATES = new Set(["archived", "error"]);

const SIZES = [
  { value: "small", label: "Small", spec: "2 vCPU · 4 GB", price: "$0.018/h" },
  { value: "default", label: "Default", spec: "4 vCPU · 8 GB", price: "$0.036/h" },
  { value: "large", label: "Large", spec: "8 vCPU · 16 GB", price: "$0.072/h" },
  { value: "xlarge", label: "XLarge", spec: "16 vCPU · 32 GB", price: "$0.20/h" },
] as const;

const AUTO_STOP_PRESETS: ReadonlyArray<{ label: string; ttlSeconds: number | null }> = [
  { label: "1 hour", ttlSeconds: 3600 },
  { label: "4 hours", ttlSeconds: 14400 },
  { label: "24 hours", ttlSeconds: 86400 },
  { label: "No auto-stop", ttlSeconds: null },
];

const PROVIDERS = [
  { value: "", label: "Default agent" },
  { value: "codex", label: "Codex" },
  { value: "claude-code", label: "Claude Code" },
  { value: "pi", label: "Pi" },
  { value: "opencode", label: "OpenCode" },
  { value: "prime-agent", label: "Prime Agent" },
  { value: "kimi", label: "Kimi" },
  { value: "mistral", label: "Mistral" },
] as const;

const SNAPSHOT_NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

// ---------------------------------------------------------------- Shared class names

const btn =
  "inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-line bg-white px-3 text-[12.5px] font-medium text-ink shadow-[0_1px_0_rgba(20,20,15,0.03)] transition-colors hover:border-line-strong hover:bg-[#f4f4f0] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-harbor disabled:cursor-default disabled:opacity-45 disabled:hover:bg-white";
const btnSm =
  "inline-flex h-7 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-md border border-line bg-white px-2.5 text-[12px] font-medium text-ink transition-colors hover:border-line-strong hover:bg-[#f4f4f0] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-harbor disabled:cursor-default disabled:opacity-45 disabled:hover:bg-white";
const btnPrimary =
  "inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent bg-harbor px-3.5 text-[12.5px] font-medium text-white transition-colors hover:bg-harbor-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-harbor disabled:cursor-default disabled:opacity-50 disabled:hover:bg-harbor";
const btnDangerSm =
  "inline-flex h-7 cursor-pointer items-center justify-center gap-1 whitespace-nowrap rounded-md border border-[#ecd3cd] bg-white px-2.5 text-[12px] font-medium text-[#a2372a] transition-colors hover:bg-[#fbf1ee] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a2372a] disabled:cursor-default disabled:opacity-45";
const btnDanger =
  "inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-transparent bg-[#a2372a] px-3.5 text-[12.5px] font-medium text-white transition-colors hover:bg-[#8b2d22] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#a2372a] disabled:cursor-default disabled:opacity-50";
const input =
  "h-8 w-full min-w-0 rounded-md border border-line bg-white px-2.5 text-[13px] text-ink placeholder:text-faint focus-visible:border-harbor focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-[#bcd6e6] disabled:bg-[#f4f4f0]";
const label = "mb-1.5 block text-[11.5px] font-medium text-muted";
const card = "rounded-xl border border-line bg-white";

// ---------------------------------------------------------------- Helpers

type Act = <T>(key: string, run: () => Promise<T>, done?: (result: T) => string | undefined) => Promise<T | undefined>;

/** Mask credentials and token query params in any displayed text. */
function maskSecrets(raw: string): string {
  return raw
    .replace(/_token=[^&#\s"']+/gi, "_token=…")
    .replace(/\b(boat|box)_[A-Za-z0-9_-]{8,}/g, "$1_…")
    .replace(/\bBearer\s+[^\s"']+/gi, "Bearer …");
}

/** A short, safe message: first line only, tokens masked, never a stack trace. */
function errorMessage(error: unknown): string {
  let raw = "";
  if (error instanceof Error) raw = error.message;
  else if (typeof error === "string") raw = error;
  else if (typeof error === "object" && error !== null && "message" in error) {
    const message = (error as { message: unknown }).message;
    if (typeof message === "string") raw = message;
  }
  const first = maskSecrets(raw.split("\n")[0] ?? "").trim();
  if (!first) return "That action didn't complete. It may have been declined or Boat returned an error. Try again.";
  return first.length > 180 ? `${first.slice(0, 177)}…` : first;
}

/** Show where a link goes without showing the access token in its query string. */
function redactUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    return `${parsed.origin}${path}${parsed.search ? "?…" : ""}`;
  } catch {
    return "Private link";
  }
}

function newest<T extends { fetchedAt: number }>(a: T | undefined, b: T | undefined): T | undefined {
  if (!a) return b;
  if (!b) return a;
  return b.fetchedAt > a.fetchedAt ? b : a;
}

function computeExtendTtlSeconds(archiveAfter: string | undefined): number {
  if (!archiveAfter) return 3600;
  const deadline = Date.parse(archiveAfter);
  if (!Number.isFinite(deadline)) return 3600;
  const remainingSec = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
  return Math.min(2_592_000, remainingSec + 3600);
}

function toMs(value: string | number | undefined): number | undefined {
  if (value === undefined) return undefined;
  const ms = typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : undefined;
}

function untilText(iso: string | undefined, now: number): string | undefined {
  const at = toMs(iso);
  if (at === undefined) return undefined;
  const diff = at - now;
  if (diff <= 30_000) return "due now";
  const minutes = Math.round(diff / 60_000);
  if (minutes < 60) return `in ${Math.max(1, minutes)} min`;
  const hours = Math.floor(minutes / 60);
  if (hours >= 48) return `in ${Math.round(hours / 24)} d`;
  const rest = minutes % 60;
  return rest ? `in ${hours} h ${rest} min` : `in ${hours} h`;
}

function agoText(value: string | number | undefined, now: number): string {
  const at = toMs(value);
  if (at === undefined) return "—";
  const diff = Math.max(0, now - at);
  if (diff < 45_000) return "just now";
  const minutes = Math.round(diff / 60_000);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} h ago`;
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function dateText(value: string | number | undefined): string {
  const at = toMs(value);
  if (at === undefined) return "—";
  return new Date(at).toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function bytesText(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes)) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

function sizeText(sandbox: SandboxSummary): string {
  const shape =
    sandbox.vcpu !== undefined || sandbox.memoryGB !== undefined
      ? `${sandbox.vcpu ?? "?"}c / ${sandbox.memoryGB ?? "?"}GB`
      : undefined;
  return [sandbox.type, shape].filter(Boolean).join(" · ") || "—";
}

function autoStopText(sandbox: SandboxSummary, now: number): string {
  if (sandbox.state === "archived") return "Snapshot";
  if (STOPPED_STATES.has(sandbox.state) || !sandbox.archiveAfter) return "Off";
  return untilText(sandbox.archiveAfter, now) ?? "Off";
}

function titleCase(text: string): string {
  return text ? text.charAt(0).toUpperCase() + text.slice(1).replace(/[-_]/g, " ") : text;
}

function creditText(seconds: number): string {
  const hours = seconds / 3600;
  return hours >= 10 ? `${Math.round(hours)} h credit` : `${hours.toFixed(1)} h credit`;
}

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

// ---------------------------------------------------------------- Small components

function BoatMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} aria-hidden="true">
      <rect width="64" height="64" rx="14" fill="#0f3d5c" />
      <path d="M30 10v28H13z" fill="#fff" />
      <path d="M34 18v20h15z" fill="#7dd3fc" />
      <path d="M10 43h44l-8 10H18z" fill="#fbbf24" />
    </svg>
  );
}

function Spinner({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`${className} animate-spin`} aria-hidden="true" fill="none">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

const STATE_STYLES: Record<string, string> = {
  ready: "bg-[#e8f4ec] text-[#256a3e] before:bg-[#3a9a5c]",
  running: "bg-[#e8f4ec] text-[#256a3e] before:bg-[#3a9a5c]",
  idle: "bg-[#eef3f6] text-[#2f5872] before:bg-[#5b8fb0]",
  provisioning: "bg-[#fbf3e2] text-[#8a5a12] before:bg-[#d39a2c]",
  provisioned: "bg-[#fbf3e2] text-[#8a5a12] before:bg-[#d39a2c]",
  cloning: "bg-[#fbf3e2] text-[#8a5a12] before:bg-[#d39a2c]",
  archiving: "bg-[#fbf3e2] text-[#8a5a12] before:bg-[#d39a2c]",
  archived: "bg-[#f1f1ec] text-[#5e5e57] before:bg-[#a7a79e]",
  error: "bg-[#fbeceb] text-[#a2372a] before:bg-[#c9483a]",
};

function StatePill({ state }: { state: string }) {
  const tone = STATE_STYLES[state] ?? "bg-[#f1f1ec] text-[#5e5e57] before:bg-[#a7a79e]";
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[11.5px] font-medium before:h-1.5 before:w-1.5 before:rounded-full before:content-[''] ${tone}`}
    >
      {titleCase(state || "unknown")}
    </span>
  );
}

const ACTIVITY_STYLES: Record<string, string> = {
  ok: "bg-[#e8f4ec] text-[#256a3e]",
  failed: "bg-[#fbeceb] text-[#a2372a]",
  started: "bg-[#eaf3f9] text-[#2f5872]",
  timeout: "bg-[#fbf3e2] text-[#8a5a12]",
};

function StatusTag({ status }: { status: string }) {
  const tone = ACTIVITY_STYLES[status] ?? "bg-[#f1f1ec] text-[#5e5e57]";
  return <span className={`rounded px-1.5 py-px text-[10.5px] font-semibold uppercase tracking-wide ${tone}`}>{status}</span>;
}

function Badge({ tone, children, title }: { tone: "warn" | "neutral" | "info"; children: ReactNode; title?: string }) {
  const tones = {
    warn: "border-[#f0dcb0] bg-[#fdf6e6] text-[#835410]",
    neutral: "border-line bg-[#f5f5f1] text-muted",
    info: "border-[#cfe2ee] bg-[#eff6fb] text-[#2f5872]",
  } as const;
  return (
    <span title={title} className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${tones[tone]}`}>
      {children}
    </span>
  );
}

function CopyButton({ value, text = "Copy" }: { value: string; text?: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);
  return (
    <button
      type="button"
      className={btnSm}
      onClick={async (event) => {
        event.stopPropagation();
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? "Copied" : text}
    </button>
  );
}

function Modal({
  title,
  onClose,
  canClose = true,
  children,
  width = "max-w-[560px]",
}: {
  title: string;
  onClose: () => void;
  canClose?: boolean;
  children: ReactNode;
  width?: string;
}) {
  const titleId = useId();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && canClose) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, canClose]);
  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-[rgba(24,28,26,0.32)] px-4 py-10 backdrop-blur-[2px] sm:py-16"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && canClose) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`w-full ${width} rounded-2xl border border-line bg-white shadow-[0_24px_60px_-20px_rgba(15,30,40,0.35)]`}
      >
        <div className="flex items-center justify-between border-b border-line px-5 py-4">
          <h2 id={titleId} className="m-0 text-[15px] font-semibold tracking-[-0.01em]">
            {title}
          </h2>
          <button type="button" className={btnSm} onClick={onClose} disabled={!canClose} aria-label="Close">
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Fact({ name, children, mono }: { name: string; children: ReactNode; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium uppercase tracking-[0.06em] text-faint">{name}</dt>
      <dd className={`m-0 mt-0.5 truncate text-[13px] text-ink ${mono ? "font-mono text-[12px]" : ""}`}>{children}</dd>
    </div>
  );
}

function SectionTitle({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-3">
      <h3 className="m-0 text-[12px] font-semibold uppercase tracking-[0.08em] text-muted">{children}</h3>
      {aside}
    </div>
  );
}

// ---------------------------------------------------------------- App

type View = "sandboxes" | "snapshots";
type Filter = "all" | "running" | "stopped";
type DesktopState = { sandboxId: string; result: DesktopLinkResult; vnc: boolean };
type DeleteTarget = { id: string; name: string };
type PendingDeletion = { operationId?: string; acceptedAt: number };

function App() {
  const live = useAppQuery(dashboardAtom);
  const now = useNow(30_000);

  // Explicit refresh: a one-off read that shows instantly, alongside the live subscription.
  const [manual, setManual] = useState<DashboardData>();
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string>();
  const refreshSeqRef = useRef(0);
  const data = newest(live.data, manual);

  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const [alert, setAlert] = useState<string>();
  const [notice, setNotice] = useState<string>();

  const [view, setView] = useState<View>("sandboxes");
  const [filter, setFilter] = useState<Filter>("all");
  const [search, setSearch] = useState("");

  // undefined: pick the first sandbox automatically; null: the person closed the inspector.
  const [selection, setSelection] = useState<string | null | undefined>(undefined);
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  // Deletion is asynchronous on Boat: track accepted deletions per sandbox until Boat removes them.
  const [deletingIds, setDeletingIds] = useState<Readonly<Record<string, PendingDeletion>>>({});
  const forkKeysRef = useRef(new Map<string, string>());

  // Desktop links are secrets: React state only, cleared when the selection changes.
  const [desktop, setDesktop] = useState<DesktopState>();
  const [createPreset, setCreatePreset] = useState<{ from?: string }>();
  const [deleting, setDeleting] = useState<DeleteTarget>();
  const [deleteError, setDeleteError] = useState<string>();

  const isBusy = useCallback((key: string) => busy.has(key), [busy]);

  const act: Act = useCallback(async (key, run, done) => {
    setBusy((current) => new Set(current).add(key));
    setAlert(undefined);
    try {
      const result = await run();
      const message = done?.(result);
      if (message) setNotice(maskSecrets(message));
      return result;
    } catch (error) {
      setAlert(errorMessage(error));
      return undefined;
    } finally {
      setBusy((current) => {
        const next = new Set(current);
        next.delete(key);
        return next;
      });
    }
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(undefined), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!data) return;
    setDeletingIds((current) => {
      const entries = Object.entries(current);
      if (entries.length === 0) return current;
      const present = new Set(data.sandboxes.map((s) => s.id));
      let changed = false;
      const next: Record<string, PendingDeletion> = {};
      for (const [id, info] of entries) {
        if (!present.has(id) && data.fetchedAt > info.acceptedAt) {
          changed = true;
        } else {
          next[id] = info;
        }
      }
      return changed ? next : current;
    });
  }, [data]);

  useEffect(() => {
    if (!data || selection !== undefined) return;
    const first = data.sandboxes.find((s) => !(s.id in deletingIds));
    if (first) setSelection(first.id);
  }, [data, selection, deletingIds]);

  const select = useCallback((id: string | null | undefined) => {
    if (id !== selectionRef.current) setDesktop(undefined);
    setSelection(id);
  }, []);

  const refresh = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    setRefreshing(true);
    try {
      const next = await client.query(dashboardRef, {}, DashboardData);
      if (seq !== refreshSeqRef.current) return;
      setManual(next);
      setRefreshError(undefined);
    } catch (error) {
      if (seq !== refreshSeqRef.current) return;
      setRefreshError(errorMessage(error));
    } finally {
      if (seq === refreshSeqRef.current) setRefreshing(false);
    }
  }, []);

  // ------------------------------------------------ Lifecycle actions shared by the table and inspector

  const requestDesktop = useCallback(
    async (sandboxId: string, vnc: boolean) => {
      const result = await act(
        `desktop:${sandboxId}`,
        () => client.mutate(ops.openDesktop, defined({ sandboxId, vnc: vnc || undefined }), DesktopLinkResult),
        (r) => (r.provisioning ? undefined : r.desktopUrl ? "Desktop link ready" : r.message),
      );
      if (result && selectionRef.current === sandboxId) setDesktop({ sandboxId, result, vnc });
    },
    [act],
  );

  const stop = useCallback(
    (sandbox: { id: string; name: string }) =>
      act(
        `stop:${sandbox.id}`,
        () => client.mutate(ops.stopSandbox, { sandboxId: sandbox.id }, SandboxMutationResult),
        (r) => r.message ?? `Stopping ${sandbox.name || sandbox.id}`,
      ),
    [act],
  );

  const resume = useCallback(
    (sandbox: { id: string; name: string }, type?: string) =>
      act(
        `resume:${sandbox.id}`,
        () => client.mutate(ops.resumeSandbox, defined({ sandboxId: sandbox.id, type: type || undefined }), SandboxMutationResult),
        (r) => r.message ?? `Resuming ${sandbox.name || sandbox.id}${type ? ` as ${type}` : ""}`,
      ),
    [act],
  );

  const fork = useCallback(
    async (sandbox: { id: string; name: string }) => {
      const idempotencyKey = forkKeysRef.current.get(sandbox.id) ?? crypto.randomUUID();
      forkKeysRef.current.set(sandbox.id, idempotencyKey);
      const result = await act(
        `fork:${sandbox.id}`,
        () => client.mutate(ops.forkSandbox, { sandboxId: sandbox.id, idempotencyKey }, SandboxMutationResult),
        (r) => r.message ?? `Forked into ${r.sandbox?.name ?? r.sandboxId ?? "a new sandbox"}`,
      );
      if (result) {
        forkKeysRef.current.delete(sandbox.id);
        if (result.sandboxId) select(result.sandboxId);
      }
    },
    [act, select],
  );

  const extend = useCallback(
    (sandboxId: string, change: { ttlSeconds?: number; noAutoStop?: boolean }) =>
      act(
        change.noAutoStop ? `noautostop:${sandboxId}` : `extend:${sandboxId}`,
        () => client.mutate(ops.extendSandbox, defined({ sandboxId, ...change }), SandboxMutationResult),
        () => (change.noAutoStop ? "Auto-stop turned off" : "Auto-stop extended by 1 hour"),
      ),
    [act],
  );

  const confirmDelete = useCallback(
    async (target: DeleteTarget) => {
      const key = `delete:${target.id}`;
      setBusy((current) => new Set(current).add(key));
      setDeleteError(undefined);
      try {
        const result = await client.mutate(ops.deleteSandbox, { sandboxId: target.id }, DeleteSandboxResult);
        setDeletingIds((current) => ({
          ...current,
          [target.id]: { operationId: result.operationId, acceptedAt: Date.now() },
        }));
        setDeleting(undefined);
        setDeleteError(undefined);
        setNotice(maskSecrets(result.message ?? `Deleting ${target.name || target.id}`));
        if (selectionRef.current === target.id) select(undefined);
      } catch (error) {
        setDeleteError(errorMessage(error));
      } finally {
        setBusy((current) => {
          const next = new Set(current);
          next.delete(key);
          return next;
        });
      }
    },
    [select],
  );

  // ------------------------------------------------ Derived data

  const sandboxes = data?.sandboxes ?? [];
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return sandboxes.filter((s) => {
      if (filter === "running" && !RUNNING_STATES.has(s.state)) return false;
      if (filter === "stopped" && !STOPPED_STATES.has(s.state)) return false;
      if (!term) return true;
      return [s.name, s.id, s.environment ?? ""].some((field) => field.toLowerCase().includes(term));
    });
  }, [sandboxes, filter, search]);

  const counts = useMemo(
    () => ({
      all: sandboxes.length,
      running: sandboxes.filter((s) => RUNNING_STATES.has(s.state)).length,
      stopped: sandboxes.filter((s) => STOPPED_STATES.has(s.state)).length,
    }),
    [sandboxes],
  );

  const selectedSummary = selection ? sandboxes.find((s) => s.id === selection) : undefined;
  const connection = live.error ? "Disconnected" : !live.data && live.pending ? "Connecting…" : "Live";
  const loadError = !data ? (live.error ?? refreshError) : undefined;

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <Header
        connection={connection}
        limits={data?.limits}
        refreshing={refreshing}
        fetchedAt={data?.fetchedAt}
        now={now}
        onRefresh={refresh}
        onCreate={() => setCreatePreset({})}
        canCreate={!!data}
      />

      <main className="mx-auto w-full max-w-[1320px] px-4 pb-16 sm:px-6 lg:px-8">
        {(alert || (refreshError && data)) && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-3 rounded-lg border border-[#ecd3cd] bg-[#fdf4f2] px-4 py-3 text-[13px] text-[#7d2b21]"
          >
            <span aria-hidden="true" className="mt-px font-semibold">
              !
            </span>
            <p className="m-0 flex-1 leading-relaxed">{alert ?? `Couldn't refresh: ${refreshError}`}</p>
            <button
              type="button"
              className="cursor-pointer rounded px-1 text-[#7d2b21] opacity-70 hover:opacity-100"
              aria-label="Dismiss"
              onClick={() => {
                setAlert(undefined);
                setRefreshError(undefined);
              }}
            >
              ✕
            </button>
          </div>
        )}
        {notice && (
          <div
            role="status"
            className="mt-5 flex items-center gap-3 rounded-lg border border-[#cfe2d6] bg-[#f1f8f3] px-4 py-2.5 text-[13px] text-[#245a37]"
          >
            <span aria-hidden="true">✓</span>
            <p className="m-0 flex-1">{notice}</p>
            <button type="button" className="cursor-pointer opacity-60 hover:opacity-100" aria-label="Dismiss" onClick={() => setNotice(undefined)}>
              ✕
            </button>
          </div>
        )}

        {loadError ? (
          <NotConnected onRetry={refresh} retrying={refreshing} />
        ) : !data ? (
          <LoadingState />
        ) : (
          <>
            <div className="mt-7 flex flex-wrap items-end justify-between gap-3 border-b border-line">
              <nav className="-mb-px flex gap-5" aria-label="Views">
                <TabButton active={view === "sandboxes"} onClick={() => setView("sandboxes")}>
                  Sandboxes <Count>{sandboxes.length}</Count>
                </TabButton>
                <TabButton active={view === "snapshots"} onClick={() => setView("snapshots")}>
                  Saved Snapshots{" "}
                  {data.snapshotsAvailable ? <Count>{data.savedSnapshots.length}</Count> : <Count muted>unavailable</Count>}
                </TabButton>
              </nav>
            </div>

            {view === "sandboxes" ? (
              <div className="mt-5 grid gap-6 lg:grid-cols-[minmax(0,1fr)_440px] xl:grid-cols-[minmax(0,1fr)_480px]">
                <section aria-label="Sandboxes" className="min-w-0">
                  <div className="mb-3 flex flex-wrap items-center gap-2">
                    <div className="flex rounded-lg border border-line bg-white p-0.5" role="group" aria-label="Filter by state">
                      {(["all", "running", "stopped"] as const).map((value) => (
                        <button
                          key={value}
                          type="button"
                          aria-pressed={filter === value}
                          onClick={() => setFilter(value)}
                          className={`cursor-pointer rounded-md px-3 py-1 text-[12.5px] font-medium transition-colors ${
                            filter === value ? "bg-harbor text-white" : "text-muted hover:text-ink"
                          }`}
                        >
                          {titleCase(value)} <span className="opacity-70">{counts[value]}</span>
                        </button>
                      ))}
                    </div>
                    <label className="relative ml-auto w-full sm:w-64">
                      <span className="sr-only">Search sandboxes</span>
                      <span aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[13px] text-faint">
                        ⌕
                      </span>
                      <input
                        className={`${input} pl-7`}
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                        placeholder="Search name, ID or environment"
                      />
                    </label>
                  </div>

                  <SandboxTable
                    sandboxes={visible}
                    total={sandboxes.length}
                    selectedId={selection ?? undefined}
                    deletingIds={deletingIds}
                    now={now}
                    isBusy={isBusy}
                    onSelect={(id) => select(id)}
                    onCreate={() => setCreatePreset({})}
                    onDesktop={(s) => {
                      select(s.id);
                      void requestDesktop(s.id, false);
                    }}
                    onStop={(s) => void stop(s)}
                    onResume={(s) => void resume(s)}
                    onFork={(s) => void fork(s)}
                    onDelete={(s) => {
                      select(s.id);
                      setDeleteError(undefined);
                      setDeleting({ id: s.id, name: s.name });
                    }}
                  />
                </section>

                <aside className="min-w-0 lg:sticky lg:top-4 lg:self-start">
                  {selection ? (
                    <Inspector
                      key={selection}
                      sandboxId={selection}
                      summary={selectedSummary}
                      dashboardFetchedAt={data.fetchedAt}
                      deletingPending={Boolean(deletingIds[selection])}
                      now={now}
                      act={act}
                      isBusy={isBusy}
                      desktop={desktop?.sandboxId === selection ? desktop : undefined}
                      onDesktop={(vnc) => void requestDesktop(selection, vnc)}
                      onDismissDesktop={() => setDesktop(undefined)}
                      onStop={(s) => void stop(s)}
                      onResume={(s, type) => void resume(s, type)}
                      onFork={(s) => void fork(s)}
                      onExtend={(change) => void extend(selection, change)}
                      onDelete={(s) => {
                        setDeleteError(undefined);
                        setDeleting(s);
                      }}
                      onClose={() => select(null)}
                      onNotice={(msg) => setNotice(maskSecrets(msg))}
                    />
                  ) : (
                    <ActivityPanel title="Recent activity" entries={data.recentActivity} now={now} />
                  )}
                </aside>
              </div>
            ) : (
              <SnapshotsView
                available={data.snapshotsAvailable}
                snapshots={data.savedSnapshots}
                now={now}
                onLaunch={(snapshot) => setCreatePreset({ from: snapshot.name })}
              />
            )}
          </>
        )}
      </main>

      {createPreset && data && (
        <CreateSandboxModal
          from={createPreset.from}
          snapshots={data.savedSnapshots.filter((s) => s.status === "ready")}
          onClose={() => setCreatePreset(undefined)}
          onCreated={(result) => {
            setCreatePreset(undefined);
            setNotice(maskSecrets(result.message ?? `Creating ${result.sandbox?.name ?? result.sandboxId ?? "sandbox"}`));
            if (result.sandboxId) select(result.sandboxId);
          }}
        />
      )}

      {deleting && (
        <DeleteConfirmModal
          target={deleting}
          busy={isBusy(`delete:${deleting.id}`)}
          error={deleteError}
          onCancel={() => {
            setDeleteError(undefined);
            setDeleting(undefined);
          }}
          onConfirm={() => void confirmDelete(deleting)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------- Header

function Header({
  connection,
  limits,
  refreshing,
  fetchedAt,
  now,
  onRefresh,
  onCreate,
  canCreate,
}: {
  connection: "Live" | "Connecting…" | "Disconnected";
  limits: LimitsSummary | undefined;
  refreshing: boolean;
  fetchedAt: number | undefined;
  now: number;
  onRefresh: () => void;
  onCreate: () => void;
  canCreate: boolean;
}) {
  const dot =
    connection === "Live" ? "bg-[#3a9a5c]" : connection === "Connecting…" ? "bg-[#d39a2c] animate-pulse" : "bg-[#c9483a]";
  return (
    <header className="border-b border-line bg-[rgba(250,250,248,0.92)] backdrop-blur">
      <div className="mx-auto flex w-full max-w-[1320px] flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3.5 sm:px-6 lg:px-8">
        <div className="flex items-center gap-2.5">
          <BoatMark className="h-8 w-8 shrink-0" />
          <div className="leading-tight">
            <h1 className="m-0 text-[15px] font-semibold tracking-[-0.015em]">Boat Sandboxes</h1>
            <span className="flex items-center gap-1.5 text-[11.5px] text-muted" aria-live="polite">
              <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden="true" />
              {connection}
              {fetchedAt !== undefined && connection === "Live" && <span className="text-faint">· updated {agoText(fetchedAt, now)}</span>}
            </span>
          </div>
        </div>

        <div className="order-3 w-full sm:order-none sm:ml-4 sm:w-auto">
          {limits ? (
            limits.available ? (
              <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-full border border-line bg-white px-3 py-1 text-[12px] text-muted">
                <span>
                  <strong className="font-semibold text-ink">
                    {limits.activeSandboxes ?? "–"} / {limits.maxActiveSandboxes ?? "–"}
                  </strong>{" "}
                  running
                </span>
                {(limits.maxCreationRequestsPerMinute !== undefined || limits.maxCreationRequestsPerDay !== undefined) && (
                  <span className="text-faint">·</span>
                )}
                {limits.maxCreationRequestsPerMinute !== undefined && <span>{limits.maxCreationRequestsPerMinute} / min</span>}
                {limits.maxCreationRequestsPerDay !== undefined && <span>· {limits.maxCreationRequestsPerDay} / day</span>}
                {limits.creditBalanceSeconds !== undefined && (
                  <>
                    <span className="text-faint">·</span>
                    <span>{creditText(limits.creditBalanceSeconds)}</span>
                  </>
                )}
                {limits.canStart === false && <Badge tone="warn">Can't start new</Badge>}
              </span>
            ) : (
              <span title={limits.message ? maskSecrets(limits.message) : undefined} className="inline-flex cursor-help">
                <Badge tone="neutral">Scoped key · plan limits hidden</Badge>
              </span>
            )
          ) : null}
        </div>

        <div className="ml-auto flex items-center gap-2">
          <button type="button" className={btn} onClick={onRefresh} disabled={refreshing} aria-busy={refreshing}>
            {refreshing ? <Spinner /> : <span aria-hidden="true">↻</span>}
            {refreshing ? "Refreshing…" : "Refresh"}
          </button>
          <button type="button" className={btnPrimary} onClick={onCreate} disabled={!canCreate}>
            <span aria-hidden="true">+</span> New Sandbox
          </button>
        </div>
      </div>
    </header>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`flex cursor-pointer items-center gap-1.5 border-b-2 pb-2.5 text-[13.5px] font-medium transition-colors ${
        active ? "border-harbor text-ink" : "border-transparent text-muted hover:text-ink"
      }`}
    >
      {children}
    </button>
  );
}

function Count({ children, muted }: { children: ReactNode; muted?: boolean }) {
  return (
    <span
      className={`rounded-full px-1.5 py-px text-[11px] font-medium ${muted ? "bg-[#f1f1ec] text-faint italic" : "bg-[#ecece6] text-muted"}`}
    >
      {children}
    </span>
  );
}

function NotConnected({ onRetry, retrying }: { onRetry: () => void; retrying: boolean }) {
  return (
    <div className={`${card} mx-auto mt-16 max-w-[520px] px-8 py-10 text-center`}>
      <BoatMark className="mx-auto h-10 w-10 opacity-90" />
      <h2 className="mb-2 mt-5 text-[16px] font-semibold tracking-[-0.01em]">Couldn't load your Boat sandboxes</h2>
      <p className="m-0 text-[13.5px] leading-relaxed text-muted">
        Check that your Boat account is connected in Executor's Accounts tab, then try again.
      </p>
      <button type="button" className={`${btnPrimary} mt-6`} onClick={onRetry} disabled={retrying}>
        {retrying && <Spinner />} {retrying ? "Retrying…" : "Retry"}
      </button>
    </div>
  );
}

function LoadingState() {
  return (
    <div className="mt-8 space-y-3" aria-busy="true" aria-label="Loading sandboxes">
      <div className="h-6 w-56 animate-pulse rounded bg-[#ecece6]" />
      <div className={`${card} space-y-0 overflow-hidden`}>
        {[0, 1, 2, 3].map((row) => (
          <div key={row} className="flex items-center gap-4 border-b border-line px-4 py-4 last:border-b-0">
            <div className="h-4 w-40 animate-pulse rounded bg-[#efefea]" />
            <div className="h-4 w-16 animate-pulse rounded-full bg-[#efefea]" />
            <div className="ml-auto h-4 w-24 animate-pulse rounded bg-[#efefea]" />
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Sandbox table

function SandboxTable({
  sandboxes,
  total,
  selectedId,
  deletingIds,
  now,
  isBusy,
  onSelect,
  onCreate,
  onDesktop,
  onStop,
  onResume,
  onFork,
  onDelete,
}: {
  sandboxes: readonly SandboxSummary[];
  total: number;
  selectedId: string | undefined;
  deletingIds: Readonly<Record<string, PendingDeletion>>;
  now: number;
  isBusy: (key: string) => boolean;
  onSelect: (id: string) => void;
  onCreate: () => void;
  onDesktop: (sandbox: SandboxSummary) => void;
  onStop: (sandbox: SandboxSummary) => void;
  onResume: (sandbox: SandboxSummary) => void;
  onFork: (sandbox: SandboxSummary) => void;
  onDelete: (sandbox: SandboxSummary) => void;
}) {
  if (total === 0) {
    return (
      <div className={`${card} px-6 py-14 text-center`}>
        <BoatMark className="mx-auto h-9 w-9 opacity-80" />
        <h3 className="mb-1.5 mt-4 text-[14px] font-semibold">No sandboxes yet</h3>
        <p className="m-0 text-[13px] text-muted">Start one to run commands, open a desktop or prompt an agent.</p>
        <button type="button" className={`${btnPrimary} mt-5`} onClick={onCreate}>
          + New Sandbox
        </button>
      </div>
    );
  }
  if (sandboxes.length === 0) {
    return (
      <div className={`${card} px-6 py-12 text-center text-[13px] text-muted`}>No sandboxes match this filter or search.</div>
    );
  }
  const stop = (event: { stopPropagation: () => void }) => event.stopPropagation();
  return (
    <div className={`${card} overflow-x-auto`}>
      <table className="w-full min-w-[720px] border-collapse text-left text-[13px]">
        <thead>
          <tr className="border-b border-line text-[11px] uppercase tracking-[0.07em] text-faint">
            <th className="px-4 py-2.5 font-medium">Sandbox</th>
            <th className="px-3 py-2.5 font-medium">State</th>
            <th className="px-3 py-2.5 font-medium">Size</th>
            <th className="px-3 py-2.5 font-medium">Auto-stop</th>
            <th className="px-4 py-2.5 text-right font-medium">Actions</th>
          </tr>
        </thead>
        <tbody>
          {sandboxes.map((s) => {
            const selected = s.id === selectedId;
            const deletingPending = Boolean(deletingIds[s.id]);
            const liveState = !deletingPending && LIVE_STATES.has(s.state);
            const resumable = !deletingPending && RESUMABLE_STATES.has(s.state);
            return (
              <tr
                key={s.id}
                tabIndex={0}
                aria-selected={selected}
                onClick={() => onSelect(s.id)}
                onKeyDown={(event) => {
                  if (event.target !== event.currentTarget) return;
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelect(s.id);
                  }
                }}
                className={`cursor-pointer border-b border-line align-middle transition-colors last:border-b-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-harbor ${
                  selected ? "bg-[#f1f6f9] shadow-[inset_3px_0_0_#0f3d5c]" : "hover:bg-[#f7f7f3]"
                }`}
              >
                <td className="max-w-[300px] px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-medium text-ink">{s.name || "Untitled"}</span>
                    {s.health === "degraded" && (
                      <span title={s.healthReason ? maskSecrets(s.healthReason) : "Health is degraded"}>
                        <Badge tone="warn">⚠ Degraded</Badge>
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex items-center gap-2">
                    <code className="truncate text-[11.5px] text-muted">{s.id}</code>
                    {s.environment && (
                      <span className="shrink-0 rounded border border-line bg-[#f5f5f1] px-1.5 text-[10.5px] text-muted">{s.environment}</span>
                    )}
                  </div>
                </td>
                <td className="px-3 py-3">
                  {deletingPending ? <Badge tone="warn">Deleting…</Badge> : <StatePill state={s.state} />}
                </td>
                <td className="whitespace-nowrap px-3 py-3 text-muted">{sizeText(s)}</td>
                <td className="whitespace-nowrap px-3 py-3 text-muted">{autoStopText(s, now)}</td>
                <td className="px-4 py-3" onClick={stop}>
                  <div className="flex justify-end gap-1.5">
                    {liveState && (
                      <>
                        <button type="button" className={btnSm} disabled={isBusy(`desktop:${s.id}`)} onClick={() => onDesktop(s)}>
                          {isBusy(`desktop:${s.id}`) ? <Spinner className="h-3 w-3" /> : null}Desktop
                        </button>
                        <button type="button" className={btnSm} disabled={isBusy(`stop:${s.id}`)} onClick={() => onStop(s)}>
                          {isBusy(`stop:${s.id}`) ? <Spinner className="h-3 w-3" /> : null}Stop
                        </button>
                      </>
                    )}
                    {resumable && (
                      <>
                        <button type="button" className={btnSm} disabled={isBusy(`resume:${s.id}`)} onClick={() => onResume(s)}>
                          {isBusy(`resume:${s.id}`) ? <Spinner className="h-3 w-3" /> : null}Resume
                        </button>
                        <button type="button" className={btnSm} disabled={isBusy(`fork:${s.id}`)} onClick={() => onFork(s)}>
                          {isBusy(`fork:${s.id}`) ? <Spinner className="h-3 w-3" /> : null}Fork
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      className={btnDangerSm}
                      disabled={deletingPending || isBusy(`delete:${s.id}`)}
                      onClick={() => onDelete(s)}
                    >
                      {deletingPending ? "Deleting…" : "Delete"}
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- Saved snapshots

function SnapshotsView({
  available,
  snapshots,
  now,
  onLaunch,
}: {
  available: boolean;
  snapshots: readonly SavedSnapshotSummary[];
  now: number;
  onLaunch: (snapshot: SavedSnapshotSummary) => void;
}) {
  if (!available) {
    return (
      <div className={`${card} mt-5 px-6 py-12 text-center`}>
        <h3 className="mb-1.5 mt-0 text-[14px] font-semibold">Saved snapshots are unavailable</h3>
        <p className="m-0 text-[13px] text-muted">This Boat key can't list saved snapshots. Sandboxes still work as usual.</p>
      </div>
    );
  }
  if (snapshots.length === 0) {
    return (
      <div className={`${card} mt-5 px-6 py-12 text-center`}>
        <h3 className="mb-1.5 mt-0 text-[14px] font-semibold">No saved snapshots</h3>
        <p className="m-0 text-[13px] text-muted">Save a running sandbox from its inspector to start new sandboxes from it later.</p>
      </div>
    );
  }
  return (
    <div className={`${card} mt-5 overflow-x-auto`}>
      <table className="w-full min-w-[680px] border-collapse text-left text-[13px]">
        <thead>
          <tr className="border-b border-line text-[11px] uppercase tracking-[0.07em] text-faint">
            <th className="px-4 py-2.5 font-medium">Snapshot</th>
            <th className="px-3 py-2.5 font-medium">Status</th>
            <th className="px-3 py-2.5 font-medium">Source</th>
            <th className="px-3 py-2.5 font-medium">Size</th>
            <th className="px-3 py-2.5 font-medium">Created</th>
            <th className="px-4 py-2.5 text-right font-medium" />
          </tr>
        </thead>
        <tbody>
          {snapshots.map((snapshot) => (
            <tr key={snapshot.name} className="border-b border-line last:border-b-0">
              <td className="px-4 py-3">
                <div className="font-mono text-[12.5px] font-medium text-ink">{snapshot.name}</div>
                {snapshot.type && <div className="mt-0.5 text-[11.5px] text-muted">{snapshot.type}</div>}
                {snapshot.error && <div className="mt-0.5 text-[11.5px] text-[#a2372a]">{maskSecrets(snapshot.error)}</div>}
              </td>
              <td className="px-3 py-3">
                <StatePill state={snapshot.status === "ready" ? "ready" : snapshot.status === "failed" ? "error" : snapshot.status} />
              </td>
              <td className="px-3 py-3">
                <code className="text-[11.5px] text-muted">{snapshot.sourceSandboxId ?? "—"}</code>
              </td>
              <td className="whitespace-nowrap px-3 py-3 text-muted">{bytesText(snapshot.sizeBytes)}</td>
              <td className="whitespace-nowrap px-3 py-3 text-muted" title={dateText(snapshot.createdAt)}>
                {agoText(snapshot.createdAt, now)}
              </td>
              <td className="px-4 py-3 text-right">
                <button
                  type="button"
                  className={btnSm}
                  disabled={snapshot.status !== "ready"}
                  title={snapshot.status === "ready" ? undefined : "Available once the snapshot is ready"}
                  onClick={() => onLaunch(snapshot)}
                >
                  Launch sandbox
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- Create sandbox

function CreateSandboxModal({
  from: initialFrom,
  snapshots,
  onClose,
  onCreated,
}: {
  from: string | undefined;
  snapshots: readonly SavedSnapshotSummary[];
  onClose: () => void;
  onCreated: (result: SandboxMutationResult) => void;
}) {
  const [name, setName] = useState("");
  const [size, setSize] = useState<(typeof SIZES)[number]["value"]>("default");
  const [autoStop, setAutoStop] = useState<number | null>(3600);
  const [from, setFrom] = useState(initialFrom ?? "");
  const [environment, setEnvironment] = useState("");
  // Reuse the same idempotency key only when retrying the identical payload.
  const retryKeyRef = useRef<{ payload: string; key: string } | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string>();
  const ids = useId();

  const knownSnapshot = !from || snapshots.some((s) => s.name === from);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFailure(undefined);
    const body = defined({
      name: name.trim() || undefined,
      type: size,
      ttlSeconds: autoStop ?? undefined,
      noAutoStop: autoStop === null ? true : undefined,
      from: from || undefined,
      environment: environment.trim() || undefined,
    });
    const serialized = JSON.stringify(body);
    const idempotencyKey =
      retryKeyRef.current?.payload === serialized ? retryKeyRef.current.key : crypto.randomUUID();
    retryKeyRef.current = { payload: serialized, key: idempotencyKey };
    try {
      const result = await client.mutate(
        ops.createSandbox,
        { ...body, idempotencyKey },
        SandboxMutationResult,
      );
      retryKeyRef.current = null;
      onCreated(result);
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={from ? "Launch sandbox from snapshot" : "New sandbox"} onClose={onClose} canClose={!saving}>
      <form onSubmit={submit}>
        <div className="space-y-5 px-5 py-5">
          <div>
            <label className={label} htmlFor={`${ids}-name`}>
              Name <span className="font-normal text-faint">(optional)</span>
            </label>
            <input
              id={`${ids}-name`}
              className={input}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="my-sandbox"
              autoComplete="off"
              disabled={saving}
              autoFocus
            />
          </div>

          <fieldset className="m-0 border-0 p-0" disabled={saving}>
            <legend className={label}>Size</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {SIZES.map((option) => (
                <label
                  key={option.value}
                  className={`cursor-pointer rounded-lg border px-3 py-2.5 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-harbor ${
                    size === option.value ? "border-harbor bg-[#f1f6f9] shadow-[inset_0_0_0_1px_#0f3d5c]" : "border-line hover:border-line-strong"
                  }`}
                >
                  <input
                    type="radio"
                    name={`${ids}-size`}
                    value={option.value}
                    checked={size === option.value}
                    onChange={() => setSize(option.value)}
                    disabled={saving}
                    className="sr-only"
                  />
                  <span className="block text-[13px] font-semibold">{option.label}</span>
                  <span className="mt-0.5 block text-[11.5px] text-muted">{option.spec}</span>
                  <span className="mt-1 block font-mono text-[11px] text-harbor">{option.price}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset className="m-0 border-0 p-0" disabled={saving}>
            <legend className={label}>Auto-stop</legend>
            <div className="flex flex-wrap gap-1.5">
              {AUTO_STOP_PRESETS.map((preset) => (
                <label
                  key={preset.label}
                  className={`cursor-pointer rounded-full border px-3 py-1 text-[12.5px] font-medium transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-harbor ${
                    autoStop === preset.ttlSeconds ? "border-harbor bg-harbor text-white" : "border-line text-muted hover:text-ink"
                  }`}
                >
                  <input
                    type="radio"
                    name={`${ids}-ttl`}
                    checked={autoStop === preset.ttlSeconds}
                    onChange={() => setAutoStop(preset.ttlSeconds)}
                    disabled={saving}
                    className="sr-only"
                  />
                  {preset.label}
                </label>
              ))}
            </div>
            {autoStop === null && (
              <p className="mb-0 mt-2 text-[12px] text-[#835410]">It bills until you stop it.</p>
            )}
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className={label} htmlFor={`${ids}-from`}>
                Start from snapshot
              </label>
              <select id={`${ids}-from`} className={input} value={from} onChange={(e) => setFrom(e.target.value)} disabled={saving}>
                <option value="">Fresh sandbox</option>
                {!knownSnapshot && <option value={from}>{from}</option>}
                {snapshots.map((snapshot) => (
                  <option key={snapshot.name} value={snapshot.name}>
                    {snapshot.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className={label} htmlFor={`${ids}-env`}>
                Environment <span className="font-normal text-faint">(optional)</span>
              </label>
              <input
                id={`${ids}-env`}
                className={input}
                value={environment}
                onChange={(e) => setEnvironment(e.target.value)}
                placeholder="base"
                autoComplete="off"
                disabled={saving}
              />
            </div>
          </div>

          {failure && (
            <p role="alert" className="m-0 rounded-md border border-[#ecd3cd] bg-[#fdf4f2] px-3 py-2 text-[12.5px] text-[#7d2b21]">
              {failure}
            </p>
          )}
        </div>
        <div className="flex items-center justify-between gap-3 rounded-b-2xl border-t border-line bg-[#fbfbf9] px-5 py-3.5">
          <span className="text-[11.5px] text-faint">Bills while running · you'll be asked to approve</span>
          <div className="flex gap-2">
            <button type="button" className={btn} onClick={onClose} disabled={saving}>
              Cancel
            </button>
            <button type="submit" className={btnPrimary} disabled={saving}>
              {saving && <Spinner />}
              {saving ? "Creating…" : "Create sandbox"}
            </button>
          </div>
        </div>
      </form>
    </Modal>
  );
}

function DeleteConfirmModal({
  target,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  target: DeleteTarget;
  busy: boolean;
  error: string | undefined;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal title="Delete sandbox permanently?" onClose={onCancel} canClose={!busy} width="max-w-[460px]">
      <div className="space-y-3 px-5 py-5 text-[13px] leading-relaxed text-muted">
        <p className="m-0">
          <strong className="text-ink">{target.name || "This sandbox"}</strong> and everything stored in it will be deleted. This
          can't be undone.
        </p>
        <div className="rounded-md border border-line bg-[#f7f7f3] px-3 py-2">
          <span className="block text-[11px] uppercase tracking-[0.06em] text-faint">Sandbox ID</span>
          <code className="break-all text-[12.5px] text-ink">{target.id}</code>
        </div>
        {error && (
          <p role="alert" className="m-0 rounded-md border border-[#ecd3cd] bg-[#fdf4f2] px-3 py-2 text-[12.5px] text-[#7d2b21]">
            {error}
          </p>
        )}
      </div>
      <div className="flex justify-end gap-2 rounded-b-2xl border-t border-line bg-[#fbfbf9] px-5 py-3.5">
        <button type="button" className={btn} onClick={onCancel} disabled={busy} autoFocus>
          Cancel
        </button>
        <button type="button" className={btnDanger} onClick={onConfirm} disabled={busy}>
          {busy && <Spinner />}
          <span className="max-w-[240px] truncate">{busy ? "Deleting…" : `Confirm delete ${target.id}`}</span>
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- Inspector

type InspectorTab = "command" | "port" | "agent" | "activity";

function Inspector({
  sandboxId,
  summary,
  dashboardFetchedAt,
  deletingPending,
  now,
  act,
  isBusy,
  desktop,
  onDesktop,
  onDismissDesktop,
  onStop,
  onResume,
  onFork,
  onExtend,
  onDelete,
  onClose,
  onNotice,
}: {
  sandboxId: string;
  summary: SandboxSummary | undefined;
  dashboardFetchedAt: number;
  deletingPending: boolean;
  now: number;
  act: Act;
  isBusy: (key: string) => boolean;
  desktop: DesktopState | undefined;
  onDesktop: (vnc: boolean) => void;
  onDismissDesktop: () => void;
  onStop: (sandbox: { id: string; name: string }) => void;
  onResume: (sandbox: { id: string; name: string }, type?: string) => void;
  onFork: (sandbox: { id: string; name: string }) => void;
  onExtend: (change: { ttlSeconds?: number; noAutoStop?: boolean }) => void;
  onDelete: (sandbox: DeleteTarget) => void;
  onClose: () => void;
  onNotice: (message: string) => void;
}) {
  const selectedSandboxId = sandboxId;
  const detailAtom = useMemo(
    () => client.queryAtom(detailRef, { sandboxId: selectedSandboxId }, SandboxDetailData),
    [selectedSandboxId],
  );
  const liveDetail = useAppQuery(detailAtom);
  const [manualDetail, setManualDetail] = useState<SandboxDetailData>();
  const [reloading, setReloading] = useState(false);
  const [reloadError, setReloadError] = useState<string>();
  const reloadSeqRef = useRef(0);
  const detail = newest(liveDetail.data, manualDetail);

  const reload = async () => {
    const seq = ++reloadSeqRef.current;
    setReloading(true);
    try {
      const next = await client.query(detailRef, { sandboxId: selectedSandboxId }, SandboxDetailData);
      if (seq !== reloadSeqRef.current) return;
      setManualDetail(next);
      setReloadError(undefined);
    } catch (error) {
      if (seq !== reloadSeqRef.current) return;
      setReloadError(errorMessage(error));
    } finally {
      if (seq === reloadSeqRef.current) setReloading(false);
    }
  };

  // Use the single fresher authoritative sandbox record so cleared fields (e.g. archiveAfter) stay cleared.
  const sandbox =
    detail && detail.fetchedAt >= dashboardFetchedAt ? detail.sandbox : (summary ?? detail?.sandbox);

  const [tab, setTab] = useState<InspectorTab>("command");
  const [vnc, setVnc] = useState(false);
  const [resumeType, setResumeType] = useState("");
  const [snapshotOpen, setSnapshotOpen] = useState(false);

  if (!sandbox) {
    return (
      <div className={`${card} p-5`}>
        {liveDetail.error || reloadError ? (
          <div className="text-center">
            <p className="m-0 text-[13px] text-muted">Couldn't load this sandbox. It may have been deleted.</p>
            {reloadError && <p className="mb-0 mt-1.5 text-[12px] text-[#a2372a]">{reloadError}</p>}
            <div className="mt-4 flex justify-center gap-2">
              <button type="button" className={btnSm} onClick={reload} disabled={reloading}>
                Try again
              </button>
              <button type="button" className={btnSm} onClick={onClose}>
                Close
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2 text-[13px] text-muted">
            <Spinner /> Loading sandbox…
          </div>
        )}
      </div>
    );
  }

  const target = { id: sandbox.id, name: sandbox.name };
  const liveState = !deletingPending && LIVE_STATES.has(sandbox.state);
  const resumable = !deletingPending && RESUMABLE_STATES.has(sandbox.state);
  const stopped = STOPPED_STATES.has(sandbox.state);
  const autoStop = autoStopText(sandbox, now);

  return (
    <div className={`${card} overflow-hidden`}>
      {/* Overview */}
      <div className="border-b border-line px-5 pb-4 pt-4">
        <div className="flex items-start gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="m-0 truncate text-[16px] font-semibold tracking-[-0.015em]">{sandbox.name || "Untitled sandbox"}</h2>
              {deletingPending ? <Badge tone="warn">Deleting…</Badge> : <StatePill state={sandbox.state} />}
              {sandbox.health === "degraded" && (
                <span title={sandbox.healthReason ? maskSecrets(sandbox.healthReason) : "Health is degraded"}>
                  <Badge tone="warn">⚠ Degraded</Badge>
                </span>
              )}
            </div>
            <div className="mt-1 flex items-center gap-1.5">
              <code className="truncate text-[11.5px] text-muted">{sandbox.id}</code>
              <CopyButton value={sandbox.id} text="Copy ID" />
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button type="button" className={btnSm} onClick={reload} disabled={reloading} aria-label="Refresh sandbox" title="Refresh sandbox">
              {reloading ? <Spinner className="h-3 w-3" /> : "↻"}
            </button>
            <button type="button" className={btnSm} onClick={onClose} aria-label="Close inspector" title="Close">
              ✕
            </button>
          </div>
        </div>

        {reloadError && (
          <p role="alert" className="mb-0 mt-2 text-[12px] text-[#a2372a]">
            Refresh failed: {reloadError}
          </p>
        )}

        {sandbox.error && (
          <p className="mb-0 mt-3 rounded-md border border-[#ecd3cd] bg-[#fdf4f2] px-3 py-2 text-[12.5px] text-[#7d2b21]">
            {maskSecrets(sandbox.error)}
          </p>
        )}

        <dl className="m-0 mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
          <Fact name="IP" mono>
            {sandbox.ip ?? "—"}
          </Fact>
          <Fact name="SSH" mono>
            <span title={sandbox.sshEndpoint}>{sandbox.sshEndpoint ?? "—"}</span>
          </Fact>
          <Fact name="Auto-stop">
            <span title={sandbox.archiveAfter ? dateText(sandbox.archiveAfter) : undefined}>{autoStop}</span>
          </Fact>
          <Fact name="Size">{sizeText(sandbox)}</Fact>
          <Fact name="Hydrated">{sandbox.hydrated === undefined ? "—" : sandbox.hydrated ? "Yes" : "Not yet"}</Fact>
          <Fact name="Environment">{sandbox.environment ?? "—"}</Fact>
        </dl>
      </div>

      {/* Lifecycle bar */}
      <div className="space-y-3 border-b border-line bg-[#fbfbf9] px-5 py-3.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {liveState && (
            <>
              <button
                type="button"
                className={btnSm}
                disabled={isBusy(`extend:${sandbox.id}`)}
                onClick={() => onExtend({ ttlSeconds: computeExtendTtlSeconds(sandbox.archiveAfter) })}
              >
                {isBusy(`extend:${sandbox.id}`) && <Spinner className="h-3 w-3" />}
                {sandbox.archiveAfter ? "+1h auto-stop" : "Set 1h auto-stop"}
              </button>
              <button
                type="button"
                className={btnSm}
                disabled={isBusy(`noautostop:${sandbox.id}`) || !sandbox.archiveAfter}
                title={sandbox.archiveAfter ? "Keep running until stopped" : "Auto-stop is already off"}
                onClick={() => onExtend({ noAutoStop: true })}
              >
                {isBusy(`noautostop:${sandbox.id}`) && <Spinner className="h-3 w-3" />}Auto-stop off
              </button>
              <span className="mx-0.5 h-5 w-px bg-line" aria-hidden="true" />
              <button type="button" className={btnSm} disabled={isBusy(`desktop:${sandbox.id}`)} onClick={() => onDesktop(vnc)}>
                {isBusy(`desktop:${sandbox.id}`) && <Spinner className="h-3 w-3" />}Open Desktop
              </button>
              <label className="flex cursor-pointer items-center gap-1 text-[11.5px] text-muted">
                <input type="checkbox" checked={vnc} onChange={(e) => setVnc(e.target.checked)} className="accent-harbor" />
                noVNC
              </label>
              <span className="mx-0.5 h-5 w-px bg-line" aria-hidden="true" />
              <button type="button" className={btnSm} aria-expanded={snapshotOpen} onClick={() => setSnapshotOpen((open) => !open)}>
                Save Snapshot
              </button>
              <button type="button" className={btnSm} disabled={isBusy(`stop:${sandbox.id}`)} onClick={() => onStop(target)}>
                {isBusy(`stop:${sandbox.id}`) && <Spinner className="h-3 w-3" />}Stop
              </button>
            </>
          )}
          {resumable && (
            <>
              <button type="button" className={btnSm} disabled={isBusy(`resume:${sandbox.id}`)} onClick={() => onResume(target, resumeType || undefined)}>
                {isBusy(`resume:${sandbox.id}`) && <Spinner className="h-3 w-3" />}Resume
              </button>
              <label className="sr-only" htmlFor={`resume-size-${sandbox.id}`}>
                Size on resume
              </label>
              <select
                id={`resume-size-${sandbox.id}`}
                className="h-7 rounded-md border border-line bg-white px-1.5 text-[12px] text-ink"
                value={resumeType}
                onChange={(e) => setResumeType(e.target.value)}
              >
                <option value="">Keep size</option>
                {SIZES.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label} · {option.spec}
                  </option>
                ))}
              </select>
            </>
          )}
          {!deletingPending && !liveState && !resumable && (
            <span className="flex items-center gap-1.5 text-[12px] text-muted">
              <Spinner className="h-3 w-3" /> {titleCase(sandbox.state)}…
            </span>
          )}
          {deletingPending && (
            <span className="flex items-center gap-1.5 text-[12px] text-[#835410]">
              <Spinner className="h-3 w-3" /> Permanent deletion accepted…
            </span>
          )}
          <button type="button" className={btnSm} disabled={deletingPending || isBusy(`fork:${sandbox.id}`)} onClick={() => onFork(target)}>
            {isBusy(`fork:${sandbox.id}`) && <Spinner className="h-3 w-3" />}Fork
          </button>
          <button
            type="button"
            className={`${btnDangerSm} ml-auto`}
            disabled={deletingPending || isBusy(`delete:${sandbox.id}`)}
            onClick={() => onDelete(target)}
          >
            {deletingPending ? "Deleting…" : "Delete"}
          </button>
        </div>

        {snapshotOpen && liveState && (
          <SaveSnapshotForm
            sandboxId={sandbox.id}
            act={act}
            busy={isBusy(`snapshot:${sandbox.id}`)}
            onDone={(name) => {
              setSnapshotOpen(false);
              onNotice(`Saving snapshot ${name}. It appears under Saved Snapshots when ready.`);
            }}
            onCancel={() => setSnapshotOpen(false)}
          />
        )}

        {desktop && <DesktopCard state={desktop} busy={isBusy(`desktop:${sandbox.id}`)} onRetry={() => onDesktop(desktop.vnc)} onDismiss={onDismissDesktop} />}
      </div>

      {/* Sub-tabs */}
      <div className="flex gap-4 border-b border-line px-5" role="tablist" aria-label="Sandbox tools">
        {(
          [
            ["command", "Command"],
            ["port", "Expose port"],
            ["agent", "Agent"],
            ["activity", "Activity"],
          ] as const
        ).map(([value, text]) => (
          <button
            key={value}
            type="button"
            role="tab"
            aria-selected={tab === value}
            onClick={() => setTab(value)}
            className={`-mb-px cursor-pointer border-b-2 py-2.5 text-[12.5px] font-medium transition-colors ${
              tab === value ? "border-harbor text-ink" : "border-transparent text-muted hover:text-ink"
            }`}
          >
            {text}
          </button>
        ))}
      </div>

      <div className="px-5 py-4" role="tabpanel">
        {liveDetail.error && !detail && (
          <p className="mb-3 mt-0 text-[12px] text-[#835410]">Details couldn't load; history may be incomplete.</p>
        )}
        {(tab === "command" || tab === "port" || tab === "agent") && !liveState && (
          <p className="mb-3 mt-0 rounded-md border border-line bg-[#f7f7f3] px-3 py-2 text-[12px] text-muted">
            {deletingPending
              ? "Actions are locked while deletion is in progress."
              : stopped
                ? "Resume this sandbox to use these tools."
                : "Available once the sandbox is ready."}
          </p>
        )}
        {/* Tools stay mounted so their inputs and last result survive tab switches. */}
        <div hidden={tab !== "command"}>
          <CommandRunner sandboxId={sandbox.id} act={act} busy={isBusy(`command:${sandbox.id}`)} disabled={!liveState} />
        </div>
        <div hidden={tab !== "port"}>
          <PortExposer sandboxId={sandbox.id} act={act} busy={isBusy(`port:${sandbox.id}`)} disabled={!liveState} />
        </div>
        <div hidden={tab !== "agent"}>
          <AgentPrompt
            sandboxId={sandbox.id}
            act={act}
            busy={isBusy(`prompt:${sandbox.id}`)}
            disabled={!liveState}
            now={now}
          />
        </div>
        <div hidden={tab !== "activity"}>
          <SandboxHistory
            sandboxId={sandbox.id}
            activity={detail?.recentActivity ?? []}
            now={now}
            loading={!detail && !liveDetail.error}
          />
        </div>
      </div>
    </div>
  );
}

function SaveSnapshotForm({
  sandboxId,
  act,
  busy,
  onDone,
  onCancel,
}: {
  sandboxId: string;
  act: Act;
  busy: boolean;
  onDone: (name: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const valid = SNAPSHOT_NAME.test(name);
  return (
    <form
      className="rounded-lg border border-line bg-white p-3"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!valid || busy) return;
        const result = await act(`snapshot:${sandboxId}`, () =>
          client.mutate(ops.saveSnapshot, { sandboxId, name }, SaveSnapshotResult),
        );
        if (result) onDone(result.snapshot.name || name);
      }}
    >
      <label className={label} htmlFor={`snapshot-${sandboxId}`}>
        Snapshot name
      </label>
      <div className="flex gap-2">
        <input
          id={`snapshot-${sandboxId}`}
          className={`${input} font-mono text-[12.5px]`}
          value={name}
          onChange={(e) => setName(e.target.value.toLowerCase())}
          placeholder="my-snapshot"
          autoComplete="off"
          autoFocus
          aria-invalid={name.length > 0 && !valid}
        />
        <button type="submit" className={btnPrimary} disabled={!valid || busy}>
          {busy && <Spinner />}Save
        </button>
        <button type="button" className={btn} onClick={onCancel}>
          Cancel
        </button>
      </div>
      <p className={`mb-0 mt-1.5 text-[11.5px] ${name.length > 0 && !valid ? "text-[#a2372a]" : "text-faint"}`}>
        Lowercase letters, numbers and dashes; starts with a letter or number; up to 63 characters.
      </p>
    </form>
  );
}

function DesktopCard({
  state,
  busy,
  onRetry,
  onDismiss,
}: {
  state: DesktopState;
  busy: boolean;
  onRetry: () => void;
  onDismiss: () => void;
}) {
  const { result } = state;
  if (result.provisioning || !result.desktopUrl) {
    return (
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-[#f0dcb0] bg-[#fdf8ec] px-3 py-2.5 text-[12.5px] text-[#704a10]">
        <span className="flex-1">
          {result.message
            ? maskSecrets(result.message)
            : result.provisioning
              ? "The desktop is still starting. Try again in a few seconds."
              : "Boat didn't return a desktop link."}
        </span>
        <button type="button" className={btnSm} onClick={onRetry} disabled={busy}>
          {busy && <Spinner className="h-3 w-3" />}Retry Desktop URL
        </button>
        <button type="button" className="cursor-pointer opacity-60 hover:opacity-100" aria-label="Dismiss" onClick={onDismiss}>
          ✕
        </button>
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-line bg-white px-3 py-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12.5px] font-medium">Desktop {state.vnc ? "(noVNC)" : ""}</span>
        <Badge tone="warn" title="Anyone with this link can view and control the desktop">
          🔒 Private link · don't share
        </Badge>
        <button type="button" className="ml-auto cursor-pointer text-[12px] text-faint hover:text-ink" aria-label="Dismiss" onClick={onDismiss}>
          ✕
        </button>
      </div>
      <div className="mt-2 flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded border border-line bg-[#f7f7f3] px-2 py-1 text-[11.5px] text-muted">
          {redactUrl(result.desktopUrl)}
        </code>
        <a className={btnPrimary.replace("h-8", "h-7")} href={result.desktopUrl} target="_blank" rel="noopener noreferrer">
          Open ↗
        </a>
        <CopyButton value={result.desktopUrl} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- Inspector tools

function CommandRunner({ sandboxId, act, busy, disabled }: { sandboxId: string; act: Act; busy: boolean; disabled: boolean }) {
  const [command, setCommand] = useState("");
  const [cwd, setCwd] = useState("");
  const [timeout, setTimeoutValue] = useState("30");
  const [detached, setDetached] = useState(false);
  const [result, setResult] = useState<{ command: string; output: RunCommandResult }>();
  const ids = useId();

  const run = async (event: FormEvent) => {
    event.preventDefault();
    const text = command.trim();
    if (!text || busy || disabled) return;
    const seconds = Math.min(600, Math.max(1, Math.round(Number(timeout) || 30)));
    const output = await act(`command:${sandboxId}`, () =>
      client.mutate(
        ops.runCommand,
        defined({
          sandboxId,
          command: text,
          cwd: cwd.trim() || undefined,
          timeoutSeconds: detached ? undefined : seconds,
          detached: detached || undefined,
        }),
        RunCommandResult,
      ),
    );
    if (output) setResult({ command: text, output });
  };

  return (
    <div className="space-y-3">
      <form onSubmit={run} className="space-y-3">
        <div>
          <label className={label} htmlFor={`${ids}-cmd`}>
            Command
          </label>
          <div className="flex gap-2">
            <div className="relative min-w-0 flex-1">
              <span aria-hidden="true" className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 font-mono text-[12px] text-faint">
                $
              </span>
              <input
                id={`${ids}-cmd`}
                className={`${input} pl-6 font-mono text-[12.5px]`}
                value={command}
                onChange={(e) => setCommand(e.target.value)}
                placeholder="ls -la"
                autoComplete="off"
                spellCheck={false}
                disabled={disabled}
              />
            </div>
            <button type="submit" className={btnPrimary} disabled={disabled || busy || !command.trim()}>
              {busy && <Spinner />}
              {busy ? "Running…" : "Run"}
            </button>
          </div>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_96px] items-end gap-2">
          <div>
            <label className={label} htmlFor={`${ids}-cwd`}>
              Working directory <span className="font-normal text-faint">(optional)</span>
            </label>
            <input
              id={`${ids}-cwd`}
              className={`${input} font-mono text-[12.5px]`}
              value={cwd}
              onChange={(e) => setCwd(e.target.value)}
              placeholder="/home/user"
              autoComplete="off"
              spellCheck={false}
              disabled={disabled}
            />
          </div>
          <div>
            <label className={label} htmlFor={`${ids}-timeout`}>
              Timeout (s)
            </label>
            <input
              id={`${ids}-timeout`}
              type="number"
              min={1}
              max={600}
              className={input}
              value={timeout}
              onChange={(e) => setTimeoutValue(e.target.value)}
              disabled={disabled || detached}
            />
          </div>
        </div>
        <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-muted">
          <input type="checkbox" checked={detached} onChange={(e) => setDetached(e.target.checked)} disabled={disabled} className="accent-harbor" />
          Run detached <span className="text-faint">(long-running process; returns at once)</span>
        </label>
      </form>

      {result && <TerminalOutput command={result.command} output={result.output} onClear={() => setResult(undefined)} />}
    </div>
  );
}

function TerminalOutput({ command, output, onClear }: { command: string; output: RunCommandResult; onClear: () => void }) {
  const status = output.detached
    ? { text: `detached${output.pid !== undefined ? ` · pid ${output.pid}` : ""}`, tone: "bg-[#1f3a4d] text-[#a9d8f5]" }
    : output.timedOut
      ? { text: "timed out", tone: "bg-[#4a3a14] text-[#f6d58a]" }
      : output.exitCode === 0 || output.success === true
        ? { text: `exit ${output.exitCode ?? 0}`, tone: "bg-[#1d3b29] text-[#9fe0b4]" }
        : { text: `exit ${output.exitCode ?? "?"}`, tone: "bg-[#4a1f1a] text-[#f4a99f]" };
  return (
    <div className="overflow-hidden rounded-lg border border-[#22282d] bg-terminal text-[#e6e6df]">
      <div className="flex items-center gap-2 border-b border-[#22282d] px-3 py-2">
        <span className={`rounded px-1.5 py-px font-mono text-[10.5px] font-semibold ${status.tone}`}>{status.text}</span>
        {output.pid !== undefined && !output.detached && <span className="font-mono text-[10.5px] text-[#8b949b]">pid {output.pid}</span>}
        {output.cwd && <span className="truncate font-mono text-[10.5px] text-[#8b949b]">{output.cwd}</span>}
        <button type="button" onClick={onClear} className="ml-auto cursor-pointer text-[11px] text-[#8b949b] hover:text-white">
          Clear
        </button>
      </div>
      <pre className="m-0 max-h-[340px] overflow-auto whitespace-pre-wrap break-words px-3 py-2.5 font-mono text-[12px] leading-[1.55]">
        <span className="text-[#7dd3fc]">$ </span>
        <span className="text-white">{command}</span>
        {"\n"}
        {output.stdout ? output.stdout : null}
        {output.stderr ? <span className="text-[#f4a99f]">{output.stderr}</span> : null}
        {!output.stdout && !output.stderr && (
          <span className="text-[#6b747b]">{output.detached ? "Started in the background." : "(no output)"}</span>
        )}
      </pre>
      {(output.stdoutTruncated || output.stderrTruncated) && (
        <div className="border-t border-[#22282d] px-3 py-1.5 text-[11px] text-[#f6d58a]">
          Output was truncated{output.stdoutTruncated && output.stderrTruncated ? "" : output.stdoutTruncated ? " (stdout)" : " (stderr)"}.
        </div>
      )}
    </div>
  );
}

function PortExposer({ sandboxId, act, busy, disabled }: { sandboxId: string; act: Act; busy: boolean; disabled: boolean }) {
  const [port, setPort] = useState("3000");
  const [title, setTitle] = useState("");
  const [isPublic, setIsPublic] = useState(false);
  const [localhost, setLocalhost] = useState(false);
  // Hosted URLs can carry an access token: React state only, gone when the inspector unmounts.
  const [result, setResult] = useState<HostPortResult>();
  const ids = useId();
  const portNumber = Number(port);
  const validPort = Number.isInteger(portNumber) && portNumber >= 1 && portNumber <= 65535;

  return (
    <div className="space-y-3">
      <form
        className="space-y-3"
        onSubmit={async (event) => {
          event.preventDefault();
          if (!validPort || busy || disabled) return;
          const hosted = await act(`port:${sandboxId}`, () =>
            client.mutate(
              ops.hostPort,
              defined({ sandboxId, port: portNumber, isPublic, localhost: localhost || undefined, title: title.trim() || undefined }),
              HostPortResult,
            ),
          );
          if (hosted) setResult(hosted);
        }}
      >
        <div className="grid grid-cols-[110px_minmax(0,1fr)] gap-2">
          <div>
            <label className={label} htmlFor={`${ids}-port`}>
              Port
            </label>
            <input
              id={`${ids}-port`}
              type="number"
              min={1}
              max={65535}
              className={`${input} font-mono`}
              value={port}
              onChange={(e) => setPort(e.target.value)}
              disabled={disabled}
            />
          </div>
          <div>
            <label className={label} htmlFor={`${ids}-title`}>
              Title <span className="font-normal text-faint">(optional)</span>
            </label>
            <input
              id={`${ids}-title`}
              className={input}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Dev server"
              autoComplete="off"
              disabled={disabled}
            />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex rounded-lg border border-line bg-white p-0.5" role="group" aria-label="Access">
            {[
              { value: false, text: "Private (token-gated)" },
              { value: true, text: "Public" },
            ].map((option) => (
              <button
                key={option.text}
                type="button"
                aria-pressed={isPublic === option.value}
                disabled={disabled}
                onClick={() => setIsPublic(option.value)}
                className={`cursor-pointer rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors disabled:cursor-default ${
                  isPublic === option.value ? "bg-harbor text-white" : "text-muted hover:text-ink"
                }`}
              >
                {option.text}
              </button>
            ))}
          </div>
          <label className="flex cursor-pointer items-center gap-1.5 text-[12.5px] text-muted">
            <input type="checkbox" checked={localhost} onChange={(e) => setLocalhost(e.target.checked)} disabled={disabled} className="accent-harbor" />
            Localhost relay
          </label>
          <button type="submit" className={`${btnPrimary} ml-auto`} disabled={disabled || busy || !validPort}>
            {busy && <Spinner />}Expose Port
          </button>
        </div>
        {isPublic && <p className="m-0 text-[12px] text-[#835410]">Anyone with the URL will be able to open it.</p>}
      </form>

      {result && (
        <div className="rounded-lg border border-line bg-white px-3 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12.5px] font-medium">Port {result.port}</span>
            {result.isProtected ? (
              <Badge tone="warn" title="This URL contains an access token">
                🔒 Contains access token · treat as a secret
              </Badge>
            ) : (
              <Badge tone="info">Public</Badge>
            )}
            {result.localhost && <Badge tone="neutral">localhost relay</Badge>}
            <button type="button" className="ml-auto cursor-pointer text-[12px] text-faint hover:text-ink" aria-label="Dismiss" onClick={() => setResult(undefined)}>
              ✕
            </button>
          </div>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded border border-line bg-[#f7f7f3] px-2 py-1 text-[11.5px] text-ink">
              {result.isProtected ? redactUrl(result.url) : result.url}
            </code>
            <CopyButton value={result.url} />
            <a className={btnSm} href={result.url} target="_blank" rel="noopener noreferrer">
              Open ↗
            </a>
          </div>
        </div>
      )}
    </div>
  );
}

function AgentPrompt({
  sandboxId,
  act,
  busy,
  disabled,
  now,
}: {
  sandboxId: string;
  act: Act;
  busy: boolean;
  disabled: boolean;
  now: number;
}) {
  const [prompt, setPrompt] = useState("");
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  const [result, setResult] = useState<PromptAgentResult>();
  const [conversations, setConversations] = useState<readonly ConversationEntry[]>();
  const [convLoading, setConvLoading] = useState(false);
  const [convError, setConvError] = useState<string>();
  const convSeq = useRef(0);
  const ids = useId();

  useEffect(() => {
    convSeq.current += 1;
    setConversations(undefined);
    setConvLoading(false);
    setConvError(undefined);
    return () => {
      convSeq.current += 1;
    };
  }, [sandboxId]);

  const loadConversations = async () => {
    const mine = ++convSeq.current;
    setConvLoading(true);
    setConvError(undefined);
    try {
      const data = await client.query(conversationsRef, { sandboxId }, ConversationsResult);
      if (mine !== convSeq.current) return;
      setConversations(data.conversations);
    } catch (error) {
      if (mine === convSeq.current) setConvError(errorMessage(error));
    } finally {
      if (mine === convSeq.current) setConvLoading(false);
    }
  };

  return (
    <div className="space-y-4">
      <form
        className="space-y-3"
        onSubmit={async (event) => {
          event.preventDefault();
          const text = prompt.trim();
          if (!text || busy || disabled) return;
          const queued = await act(`prompt:${sandboxId}`, () =>
            client.mutate(
              ops.promptAgent,
              defined({ sandboxId, prompt: text, provider: provider || undefined, model: model.trim() || undefined }),
              PromptAgentResult,
            ),
          );
          if (queued) {
            setResult(queued);
            setPrompt("");
          }
        }}
      >
        <div>
          <label className={label} htmlFor={`${ids}-prompt`}>
            Prompt
          </label>
          <textarea
            id={`${ids}-prompt`}
            className={`${input} h-auto min-h-[96px] resize-y py-2 leading-relaxed`}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Clone the repo, install dependencies and run the tests."
            disabled={disabled}
          />
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label className={label} htmlFor={`${ids}-provider`}>
              Agent
            </label>
            <select id={`${ids}-provider`} className={input} value={provider} onChange={(e) => setProvider(e.target.value)} disabled={disabled}>
              {PROVIDERS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className={label} htmlFor={`${ids}-model`}>
              Model <span className="font-normal text-faint">(optional)</span>
            </label>
            <input
              id={`${ids}-model`}
              className={input}
              value={model}
              onChange={(e) => setModel(e.target.value)}
              placeholder="Agent default"
              autoComplete="off"
              disabled={disabled}
            />
          </div>
        </div>
        <div className="flex justify-end">
          <button type="submit" className={btnPrimary} disabled={disabled || busy || !prompt.trim()}>
            {busy && <Spinner />}
            {busy ? "Sending…" : "Send Prompt"}
          </button>
        </div>
      </form>

      {result && (
        <div className="rounded-lg border border-[#cfe2d6] bg-[#f4faf6] px-3 py-2.5 text-[12.5px]">
          <div className="flex items-center gap-2">
            <StatusTag status={result.status === "queued" ? "started" : result.status} />
            <span className="font-medium text-ink">
              Prompt {result.status}
              {result.provider ? ` to ${result.provider}` : ""}
              {result.model ? ` · ${result.model}` : ""}
            </span>
            <button type="button" className="ml-auto cursor-pointer text-faint hover:text-ink" aria-label="Dismiss" onClick={() => setResult(undefined)}>
              ✕
            </button>
          </div>
          <dl className="m-0 mt-2 grid grid-cols-2 gap-2">
            <Fact name="Prompt ID" mono>
              {result.promptId ?? "—"}
            </Fact>
            <Fact name="Conversation" mono>
              {result.conversationId ?? "—"}
            </Fact>
          </dl>
        </div>
      )}

      <div>
        <SectionTitle
          aside={
            <div className="flex items-center gap-1.5">
              {conversations !== undefined && (
                <button
                  type="button"
                  className={btnSm}
                  onClick={() => {
                    convSeq.current += 1;
                    setConvLoading(false);
                    setConversations(undefined);
                    setConvError(undefined);
                  }}
                >
                  Hide
                </button>
              )}
              <button type="button" className={btnSm} disabled={convLoading} onClick={() => void loadConversations()}>
                {convLoading && <Spinner className="h-3 w-3" />}
                {conversations === undefined ? "Load conversations" : "Refresh"}
              </button>
            </div>
          }
        >
          Conversations
        </SectionTitle>
        {convError && (
          <p className="mb-2 mt-0 rounded-md border border-[#ecd3cd] bg-[#fbf1ee] px-3 py-2 text-[12px] text-[#a2372a]">
            {convError}
          </p>
        )}
        {conversations === undefined && !convError ? (
          <p className="m-0 rounded-md border border-[#ebdcb9] bg-[#fdfaf2] px-3 py-2 text-[12px] text-[#7a5210]">
            Not loaded automatically because conversation previews can contain sensitive prompts. Loading asks for approval.
          </p>
        ) : conversations === undefined ? null : conversations.length === 0 ? (
          <p className="m-0 text-[12.5px] text-faint">No agent conversations yet.</p>
        ) : (
          <ul className="m-0 list-none divide-y divide-line rounded-lg border border-line p-0">
            {conversations.map((conversation) => (
              <li key={conversation.id} className="px-3 py-2.5">
                <div className="flex items-center gap-2 text-[12px]">
                  {conversation.running && (
                    <span className="flex items-center gap-1 text-[#256a3e]">
                      <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#3a9a5c]" aria-hidden="true" /> running
                    </span>
                  )}
                  <span className="font-medium text-ink">{conversation.lastHarness ?? "agent"}</span>
                  {conversation.lastModel && <span className="text-muted">· {conversation.lastModel}</span>}
                  <span className="ml-auto whitespace-nowrap text-faint">
                    {conversation.prompts !== undefined && `${conversation.prompts} prompt${conversation.prompts === 1 ? "" : "s"} · `}
                    {agoText(conversation.lastPromptAt, now)}
                  </span>
                </div>
                {conversation.lastPromptPreview && (
                  <p className="m-0 mt-1 line-clamp-2 text-[12.5px] text-muted">{conversation.lastPromptPreview}</p>
                )}
                <code className="mt-1 block truncate text-[10.5px] text-faint">{conversation.id}</code>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function SandboxHistory({
  sandboxId,
  activity,
  now,
  loading,
}: {
  sandboxId: string;
  activity: readonly ActivityEntry[];
  now: number;
  loading: boolean;
}) {
  const [commands, setCommands] = useState<readonly CommandHistoryEntry[]>();
  const [cmdLoading, setCmdLoading] = useState(false);
  const [cmdError, setCmdError] = useState<string>();
  const cmdSeq = useRef(0);

  useEffect(() => {
    cmdSeq.current += 1;
    setCommands(undefined);
    setCmdLoading(false);
    setCmdError(undefined);
    return () => {
      cmdSeq.current += 1;
    };
  }, [sandboxId]);

  const loadHistory = async () => {
    const mine = ++cmdSeq.current;
    setCmdLoading(true);
    setCmdError(undefined);
    try {
      const data = await client.query(commandHistoryRef, { sandboxId, limit: 25 }, CommandHistoryResult);
      if (mine !== cmdSeq.current) return;
      setCommands(data.commands);
    } catch (error) {
      if (mine === cmdSeq.current) setCmdError(errorMessage(error));
    } finally {
      if (mine === cmdSeq.current) setCmdLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 text-[12.5px] text-muted">
        <Spinner /> Loading history…
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <div>
        <SectionTitle
          aside={
            <div className="flex items-center gap-1.5">
              {commands !== undefined && (
                <button
                  type="button"
                  className={btnSm}
                  onClick={() => {
                    cmdSeq.current += 1;
                    setCmdLoading(false);
                    setCommands(undefined);
                    setCmdError(undefined);
                  }}
                >
                  Hide
                </button>
              )}
              <button type="button" className={btnSm} disabled={cmdLoading} onClick={() => void loadHistory()}>
                {cmdLoading && <Spinner className="h-3 w-3" />}
                {commands === undefined ? "Load command history" : "Refresh"}
              </button>
            </div>
          }
        >
          Command history
        </SectionTitle>
        {cmdError && (
          <p className="mb-2 mt-0 rounded-md border border-[#ecd3cd] bg-[#fbf1ee] px-3 py-2 text-[12px] text-[#a2372a]">
            {cmdError}
          </p>
        )}
        {commands === undefined && !cmdError ? (
          <p className="m-0 rounded-md border border-[#ebdcb9] bg-[#fdfaf2] px-3 py-2 text-[12px] text-[#7a5210]">
            Not loaded automatically because command text can hold sensitive arguments. Loading asks for approval.
          </p>
        ) : commands === undefined ? null : commands.length === 0 ? (
          <p className="m-0 text-[12.5px] text-faint">No commands have run in this sandbox yet.</p>
        ) : (
          <ul className="m-0 list-none divide-y divide-line rounded-lg border border-line p-0">
            {commands.map((entry) => (
              <li key={entry.commandId} className="flex items-center gap-2.5 px-3 py-2">
                <StatusTag
                  status={
                    entry.exitCode === undefined
                      ? entry.status === "running"
                        ? "started"
                        : entry.status
                      : entry.exitCode === 0
                        ? "ok"
                        : "failed"
                  }
                />
                <code className="min-w-0 flex-1 truncate text-[12px] text-ink" title={entry.command}>
                  {entry.command}
                </code>
                {entry.exitCode !== undefined && <span className="font-mono text-[11px] text-muted">exit {entry.exitCode}</span>}
                <span className="whitespace-nowrap text-[11px] text-faint">{agoText(entry.startedAt, now)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ActivityList title="App activity" aside="from Executor" entries={activity} now={now} />
    </div>
  );
}

function ActivityList({
  title,
  aside,
  entries,
  now,
  showSandbox,
}: {
  title: string;
  aside?: string;
  entries: readonly ActivityEntry[];
  now: number;
  showSandbox?: boolean;
}) {
  return (
    <div>
      <SectionTitle aside={aside ? <span className="text-[11px] text-faint">{aside}</span> : undefined}>{title}</SectionTitle>
      {entries.length === 0 ? (
        <p className="m-0 text-[12.5px] text-faint">Nothing recorded yet.</p>
      ) : (
        <ul className="m-0 list-none divide-y divide-line rounded-lg border border-line p-0">
          {entries.map((entry) => (
            <li key={entry.id} className="flex items-start gap-2.5 px-3 py-2">
              <span className="mt-px">
                <StatusTag status={entry.status} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="m-0 truncate text-[12.5px] text-ink" title={entry.summary}>
                  {entry.summary}
                </p>
                <p className="m-0 mt-0.5 text-[11px] text-faint">
                  {titleCase(entry.action)}
                  {showSandbox && (entry.sandboxName || entry.sandboxId) ? ` · ${entry.sandboxName ?? entry.sandboxId}` : ""}
                </p>
              </div>
              <span className="whitespace-nowrap text-[11px] text-faint" title={dateText(entry.createdAt)}>
                {agoText(entry.createdAt, now)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ActivityPanel({ title, entries, now }: { title: string; entries: readonly ActivityEntry[]; now: number }) {
  return (
    <div className={`${card} p-5`}>
      <p className="mb-4 mt-0 text-[12.5px] text-muted">Select a sandbox to inspect it. Here's what this app did recently.</p>
      <ActivityList title={title} aside="from Executor" entries={entries} now={now} showSandbox />
    </div>
  );
}

// ---------------------------------------------------------------- Mount

const root = document.getElementById("root");
if (root === null) throw new Error("Missing app root");
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
