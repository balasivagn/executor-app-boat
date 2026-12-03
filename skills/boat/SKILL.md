---
name: boat
description: Run Boat (boat.dev) cloud sandboxes - create, stop, resume, fork, run commands, host ports, open the desktop, prompt coding agents, save snapshots, and reach the rest of the Boat API.
---

# Boat

Use the curated root tools first. Use `api.boat.*` for everything else.

## Rules

- **Desktop and hosted URLs are secrets.** Never log, echo, store or paste a `desktopUrl` or any URL
  containing `?_token=`. Hand it to the person who asked, or open it, and nothing more. `api.boat.*`
  responses are raw Boat data and can contain `desktopUrl` too.
- **Running sandboxes bill.** Stop (`stopSandbox`) or delete (`deleteSandbox`) a sandbox when the work
  is finished. `noAutoStop: true` keeps it running until someone stops it.
- **Retry safely.** Pass `idempotencyKey` to `createSandbox` and `forkSandbox`, and reuse the same
  key when retrying, so a retry does not create a second sandbox.
- **Deletion is permanent.** `deleteSandbox` removes the sandbox's stored data.
- **Commands are not retried.** A failed `runCommand` may still have run. Check before sending it again.
- All 11 curated mutations (including `openDesktop`) ask for approval before running.

## Curated tools

| Tool | Does |
|---|---|
| `getDashboard` | Sandboxes (up to 100), plan limits, saved snapshots, recent activity |
| `getSandboxDetail` | One sandbox, its command history, agent conversations, activity |
| `listSandboxes` | Filter by `state` or `namePrefix`; page with `cursor` and `limit` |
| `getLimits` | Plan limits and usage |
| `listActivity` | Actions taken through this app, optionally for one `sandboxId` |
| `createSandbox` | `name`, `type`, `ttlSeconds` or `noAutoStop`, `from`, `environment`, `noEnv`, required `idempotencyKey` |
| `stopSandbox` | Stop and archive; `force` optional |
| `resumeSandbox` | Resume; `type`, `ttlSeconds` or `noAutoStop`, `failFast` |
| `forkSandbox` | Copy into a new sandbox; required `idempotencyKey` |
| `extendSandbox` | Change `ttlSeconds`, `noAutoStop` or `name` |
| `deleteSandbox` | Permanently delete |
| `runCommand` | Shell command; `cwd`, `timeoutSeconds` (1-600), `detached`, `user`, `env`, `stdin` |
| `hostPort` | HTTPS URL for a port; protected unless `isPublic` |
| `openDesktop` | Desktop stream URL; if `provisioning` is true, wait and call again |
| `promptAgent` | Queue a prompt for a coding agent; `newConversation` or `conversationId` |
| `saveSnapshot` | Save a sandbox as a named snapshot |

The activity log stores only fixed action summaries and validated sandbox IDs (never names, commands, prompts, URLs, `env`, `stdin`, or raw upstream error text). Still prefer `env` and `stdin` over inline shell arguments for secrets.

## Other operations: `api.boat.*`

Generated from Boat's OpenAPI spec (verified via `openapiToolNames`). Reads run directly; writes ask for approval. You can also discover every tool under `api` dynamically with `search` or inspect schemas with `describe` before calling.

- **Files:** `readFile`, `writeFile`, `deleteFile`, `listFiles`, `getFileInfo`, `searchFiles`,
  `findInFiles`, `replaceInFiles`, `createFolder`, `moveFile`, `setFilePermissions`,
  `createUploadUrl`, `createDownloadUrl`, `artifact`
- **Commands and processes:** `commandStatus` (poll a detached command), `stopCommand`,
  `getCommand`, `commandLogs`, `processes`
- **Agent runs:** `promptRunStatus`, `events`, `steer`, `interrupt`
- **Sandbox extras:** `recover`, `share`, `unshare`, `getStop`, `usage`
- **Snapshots:** `listSnapshots`, `listSandboxSnapshots`, `getLatestSandboxSnapshot`,
  `getSnapshotTree`, `getSnapshotFile`, `getSnapshotDownload`, `deleteSnapshot`,
  `deleteSandboxSnapshots`
- **Saved snapshots:** `getSavedSnapshot`, `deleteSavedSnapshot`, `listSnapshotShares`,
  `createSnapshotShare`, `revokeSnapshotShare`
- **Environments:** `environments`, `createEnvironment`, `updateEnvironment`, `deleteEnvironment`,
  `upgradeEnvironment`, `setEnvironmentVar`, `deleteEnvironmentVar`, `setEnvironmentSecretFile`,
  `deleteEnvironmentSecretFile`, `addEnvironmentRepo`, `deleteEnvironmentRepo`
- **Secrets and repos:** `secrets`, `updateSecrets`, `repos`, `selectRepo`
- **SSH:** `sshKey` (adds access for one sandbox)
- **Network:** `getNetworkPolicy`, `setNetworkPolicy`, `getCallerAddress`
- **AI credential profiles:** `listCredentialProfiles`, `createCredentialProfile`,
  `updateCredentialProfile`, `deleteCredentialProfile`, `setCredentialProfileKey`,
  `deleteCredentialProfileKey`, `listCredentialAccounts`, `addCredentialAccount`,
  `switchCredentialAccount`, `deleteCredentialAccount`, `setCredentialProfileCustomApi`,
  `deleteCredentialProfileCustomApi`
- **AI usage:** `getAiUsage`, `getSandboxAiUsage`, `setSandboxAiAccess`, `getAiProxy`, `updateAiProxy`
- **Deletion operations:** `getDeletionOperation` (follow `deleteSandbox` with its `operationId`)
- **Account:** `me`, `limits`, `apiKeys`, `createScopedApiKey`, `rotateApiKey`, `revokeApiKey`,
  `apiKeyUsage`, `listOrganizations`, `updateOrganization`, `setActiveOrganization`,
  `getDataRetention`, `updateDataRetention`
- **Webhooks and telemetry:** `listWebhooks`, `createWebhook`, `getWebhook`, `updateWebhook`,
  `deleteWebhook`, `rotateWebhookSigningSecret`, `getTelemetry`, `setTelemetry`, `deleteTelemetry`
- **CI:** `getCiOverview`, `getCiJob`, `getCiJobLog`, `connectCiGithub`, `setCiPublicRepos`

Each name is used as `api.boat.<name>`, for example `api.boat.listFiles`. `eventsStream` and
`attachCommand` are live streams and do not suit a single tool call; use `events` and
`commandStatus`.

## Key limits: `ci` or `admin`

The recommended `ci` preset gives sandbox control without account administration. Expect a 403
(`api_key_action_forbidden`) on account-level operations:

- `GET /limits` needs `account.read`. `getDashboard` and `getLimits` then return `available: false`.
- `PUT /sandboxes/{id}/network` (`api.boat.setNetworkPolicy`) needs `network.write`, which only
  `admin` holds.
- Managing API keys needs an `admin` key or a dashboard session.

Do not ask for an `admin` key unless the task needs one of these.
