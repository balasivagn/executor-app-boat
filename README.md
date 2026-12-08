# Boat App for Executor

Manage [Boat](https://boat.dev) (`boat.dev`) cloud Ubuntu sandboxes directly from [Executor](https://executor.sh) — with curated lifecycle tools, the complete Boat OpenAPI v1 surface, approval gates on writes, and a live React dashboard.

## Features

- **18 curated tools** for everyday sandbox workflows:
  - **7 queries:** `getDashboard`, `getSandboxDetail`, `listSandboxes`, `listCommandHistory` (approval-gated), `listConversations` (approval-gated), `getLimits`, `listActivity`
  - **11 mutations (all approval-gated):** `createSandbox`, `stopSandbox`, `resumeSandbox`, `forkSandbox`, `extendSandbox`, `deleteSandbox`, `runCommand`, `hostPort`, `openDesktop`, `promptAgent`, `saveSnapshot`
- **Generated Boat Public API v1 (`api.boat.*`)** built at runtime via `liveOpenapiRouter` against `https://docs.boat.dev/openapi/boat-v1.yaml` (excludes unusable stream routes `eventsStream` and `attachCommand`; gates all writes and 20 sensitive reads including file reads, logs, command history, conversations, snapshot trees/downloads, secrets, and API keys).
- **Live React + Tailwind v4 dashboard (`ui/`)**:
  - Real-time sandbox list with filtering (`All` / `Running` / `Stopped`), search, and plan headroom status
  - Create & launch-from-snapshot flow with size selection (`small`, `default`, `large`, `xlarge`) and auto-stop presets
  - Sandbox inspector with command runner, port hoster (private token-gated or public), ephemeral desktop / noVNC links, coding agent prompter, and explicit click-to-load command history & agent conversations (with approval)
- **Built-in Agent Skill (`skills/boat/SKILL.md`)** documenting safe workflows, billing awareness, and idempotency keys.

## Install from Executor Community Registry

Install `@masalageek.executor.community/boat` in your Executor workspace (via Executor's catalog / `executor apps install` CLI or MCP `appManagement.copy`), then connect your personal Boat API key.

### Deploy from Source

1. Check your Executor host's `apps` package version:
   ```sh
   executor apps framework
   ```
   Ensure `"apps"` in `package.json` matches that exact version.
2. Create and deploy the app:
   ```sh
   executor apps create --name "Boat" --files .
   executor apps deploy --app <app-id> --files .
   ```

## Connecting Your Boat Account

Each user connects their own Boat API key (`user` scope) through Executor's secure connection link — never put keys in source code or chat.

Create a scoped `ci` preset key using the [Boat CLI](https://docs.boat.dev/quickstart):

```sh
boat api-key create executor --preset ci
```

> **Note on `ci` vs `admin` keys:** A `ci` key supports creating, running, stopping, resuming, forking, hosting ports, opening desktops, prompting agents, and deleting sandboxes created by that key. Plan limits (`GET /limits`) require `account.read`, and network policy updates (`PUT /sandboxes/{id}/network`) require an `admin` key — the dashboard and tools degrade gracefully when those scopes are absent.

## Security & Privacy Model

- **Scoped host binding:** `provider.ts` binds credentials strictly to `hosts: ["boat.dev"]` (`docs.boat.dev` is excluded from credential hosts). Both `provider.ts` and `boat-client.ts` send `redirect: "manual"` and reject unexpected redirects.
- **Approval gates:** All 11 curated mutations, `listCommandHistory`, `listConversations`, every generated OpenAPI mutation, and 20 sensitive generated reads (`readFile`, `listFiles`, `searchFiles`, `findInFiles`, `getSnapshotTree`, `getSnapshotFile`, `getSnapshotDownload`, `artifact`, `commandStatus`, `commandHistory`, `getCommand`, `commandLogs`, `processes`, `events`, `conversations`, `promptRunStatus`, `getCiJobLog`, `secrets`, `apiKeys`, `listCustomerKeyRewraps`) require `always()` approval. Unusable stream routes (`eventsStream`, `attachCommand`) are omitted from `api.boat.*`.
- **Secret-free activity log:** SQLite `activity_log` records are scoped per connected `account_id` and store only fixed action descriptions and validated sandbox IDs (`^bx_[...]{8}$`) — never sandbox names, shell commands, agent prompts, `env`, `stdin`, `desktopUrl` links, `?_token=` query strings, or raw upstream error bodies.
- **Safe error mapping:** Curated tools map Boat HTTP errors and sandbox/snapshot error fields to fixed allowlisted messages and scrub Boat tokens (`boat_`, `box_`, `Bearer`, `token=`, `_token=`) from displayed text. Generated `api.boat.*` tools surface Executor's OpenAPI adapter responses directly.
- **Idempotency & delete safety:** `createSandbox` and `forkSandbox` require a non-empty `idempotencyKey`, and `deleteSandbox` sends the required `X-Ascii-Confirm-Delete` confirmation header.

## Local Type-Checking

Install dependencies without generating a lockfile and run the strict TypeScript 7 check:

```sh
npm install --no-package-lock
npx -y -p typescript@7 tsc --ignoreConfig --noEmit --strict --skipLibCheck \
  --module nodenext --moduleResolution nodenext --target es2022 \
  --jsx react-jsx index.ts ui/main.tsx ui/assets.d.ts
```

## License

[MIT](./LICENSE)
