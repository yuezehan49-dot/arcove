# ApiAgentRuntime (Track B skeleton)

Self-hosted `AgentRuntime` implementation backed by any OpenAI-compatible
Chat Completions API (DeepSeek/Qwen/Kimi/GLM/vLLM/…). It implements the frozen
contract in `src/main/agentRuntime.ts` so it can run beside `CodexAppServer`
and later replace it without touching `GameHarness`.

## Pieces

- `llmClient.ts` — fetch-based Chat Completions client: streaming SSE with
  `tool_calls` fragment accumulation, typed errors (`LlmAuthError`,
  `LlmRateLimitError`, `LlmTimeoutError`, `LlmApiError`, plus `LlmAbortedError`
  for caller aborts), bounded sanitized error excerpts (keys never logged),
  timeout + retry (max 2, backoff) for 429/5xx.
- `tools.ts` — first-class tools: `fs_read`, `fs_write`, `fs_list`,
  `fs_patch` (exact single-match find/replace), `shell` (argv array only,
  `execFile` semantics, metacharacter rejection, 60s default timeout), and the
  seven `arcove_*` media tools forwarded to a host `MediaToolExecutor`.
  All paths are confined to the thread cwd: absolute paths, `..` escapes and
  symlink escapes fail closed. Tool output is bounded to 32 KiB.
- `apiAgentRuntime.ts` — thread/turn lifecycle, JSONL history persistence
  (`<storageDir>/<threadId>.jsonl`), the agent loop (max 32 tool iterations),
  interrupts, and harness-compatible notifications.

## Notification contract (consumed by `GameHarness#executeTurn` / `eventMapper`)

| method | params |
| --- | --- |
| `turn/started` | `{threadId, turnId, turn:{id, status:'in-progress'}}` |
| `item/agentMessage/delta` | `{threadId, turnId, delta}` |
| `item/started` / `item/completed` | `{threadId, turnId, itemId, item:{id, type, …}}` |
| `turn/completed` | `{threadId, turnId, turn:{id, status}}` (`completed` / `interrupted` / `failed`) |
| `error` | `{threadId, turnId, message}` on loop failure (then `turn/completed` `failed`) |

Item types per tool: `shell` → `commandExecution`; `fs_write`/`fs_patch` →
`fileChange`; `arcove_*` → `dynamicToolCall`; `fs_read`/`fs_list` → `mcpToolCall`
(the closest shape `eventMapper` understands for generic read tools — the one
documented deviation). Final assistant text arrives as `item/completed` with
`item.type === 'agentMessage'` and `item.text`.

## Documented seams (intentionally not implemented yet)

- **Context compaction** — history is passed in full; add summarization or
  windowing before long Implementer runs exceed model context.
- **Approvals** — `onApprovalRequest` is consulted for `shell` only; wire it to
  `ApprovalBroker` for `fs_write`/`fs_patch` and richer request payloads in M4.
- **dynamicTools** — thread options record them but the registry is fixed;
  the host's `MediaToolBroker` supplies `arcove_*` via `mediaExecutor`.
- **skills** are accepted on `StartTurnOptions` and ignored. For GPT IDs in the
  built-in catalog the runtime forwards low, medium or high effort as
  `reasoning_effort`. Other models retain the provider's default.
- **Rollout fidelity** — one JSONL line per message; no item-level transcripts.
- **Env policy** — `shell` inherits `process.env`; add an allowlist when wiring
  provider keys into the same Main process.

## Wiring in Main (later)

```ts
const runtime = new ApiAgentRuntime({
  storageDir: join(app.getPath('userData'), 'agent-threads'),
  client: new ChatLlmClient({ apiKey, baseUrl, defaultModel }),
  defaultModel,
  mediaExecutor: (tool, args, ctx) => mediaToolBroker.execute(tool, args, ctx),
  onApprovalRequest: (req) => approvalBroker.request(req),
});
```

Tests: `apiAgentRuntime.test.ts` (scripted fake client), `llmClient.test.ts`
(mock HTTP upstream), `tools.test.ts` (confinement, truncation, argv policy).

## Host integration seams (Task B)

- `adapters.ts` — bridges existing JSON-RPC-oriented host brokers without
  modifying `mediaToolBroker.ts` or `approvalBroker.ts`:
  - `createServerRequestBridge(fallback?)` multiplexes `AgentServerRequestResponder`:
    synthetic `api-agent-bridge:*` IDs resolve in-process, while any other IDs
    forward to `fallback` (e.g. `CodexAppServer`), enabling a single host broker
    instance in `main.ts` to serve both runtimes simultaneously.
  - `createBridgedMediaToolBroker(...)` + `createMediaToolExecutor(broker, { bridge? })`
    adapt `MediaToolBroker.handle` (`item/tool/call`) into `MediaToolExecutor`,
    failing closed on unbridged brokers, unhandled requests, malformed payloads,
    `success: false` responses, and timeouts.
  - `createBridgedApprovalBroker(...)` + `createApprovalHandler(broker, { bridge?, hasUiConsumer? })`
    adapt `onApprovalRequest` into `ApprovalBroker` command modal requests with
    credential redaction, immediate decline when no UI consumer is attached,
    2-minute timeout parity (`APPROVAL_ADAPTER_TIMEOUT_MS`), and `invalidateAll()`
    handling.
- `runtimeBootstrap.ts` — `buildApiAgentRuntime({ storageDir, provider, mediaExecutor, onApprovalRequest, defaultModel? })`
  and `resolveAgentThreadsDir(userData)` (`<userData>/agent-threads`), enforcing
  HTTPS for remote providers (plain HTTP restricted to loopback by default) and
  never echoing API keys in validation errors.
- `harnessIntegration.test.ts` — offline scripted `ChatCompletionClient`
  integration tests driving the real `GameHarness` through both single-pass
  `pass` and bounded `repair` (`repairAttempts === 1`) workflows.
- `scripts/api-agent-smoke.ts` — live API tool-calling smoke script driven by
  `NOOBI_SMOKE_BASE_URL`, `NOOBI_SMOKE_API_KEY`, and `NOOBI_SMOKE_MODEL`.
