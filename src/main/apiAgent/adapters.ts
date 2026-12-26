/**
 * Host adapters bridging Noobi.ai's existing JSON-RPC-oriented brokers
 * (`MediaToolBroker` and `ApprovalBroker`) to `ApiAgentRuntime`'s direct
 * function seams (`MediaToolExecutor` and `onApprovalRequest`) without
 * modifying either host broker.
 */
import { randomUUID } from 'node:crypto';
import type {
  AgentServerRequest,
  AgentServerRequestResponder,
  JsonValue,
} from '../agentRuntime.js';
import { ApprovalBroker } from '../approvalBroker.js';
import type { JsonRpcServerRequest } from '../jsonRpcPeer.js';
import {
  MediaToolBroker,
  type MediaToolBrokerOptions,
} from '../mediaToolBroker.js';
import type { ApprovalDecision, ApprovalRequest } from '../../shared/contracts.js';
import type { ApprovalRequestInfo } from './apiAgentRuntime.js';
import type { MediaToolContext, MediaToolExecutor } from './tools.js';

export const APPROVAL_ADAPTER_TIMEOUT_MS = 2 * 60 * 1_000;
export const MEDIA_TOOL_ADAPTER_TIMEOUT_MS = 5 * 60 * 1_000;

const BRIDGE_ID_PREFIX = 'api-agent-bridge:';
const VALID_APPROVAL_DECISIONS = new Set<ApprovalDecision>([
  'accept',
  'acceptForSession',
  'decline',
  'cancel',
]);

interface PendingBridgeRequest {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout | null;
}

/**
 * Multiplexing `AgentServerRequestResponder` that captures synthetic
 * `api-agent-bridge:*` responses in-process while forwarding all other request
 * IDs to an optional fallback responder (e.g. `CodexAppServer`).
 *
 * This allows a single `MediaToolBroker` or `ApprovalBroker` instance in
 * `main.ts` to serve both `CodexAppServer` and `ApiAgentRuntime`.
 */
export interface ServerRequestBridge extends AgentServerRequestResponder {
  readonly pendingCount: number;
  allocateRequest(options?: {
    tag?: string;
    timeoutMs?: number;
    onTimeout?: (requestId: string) => void;
  }): {
    requestId: string;
    promise: Promise<unknown>;
    cancel: () => void;
  };
}

const BROKER_BRIDGES = new WeakMap<object, ServerRequestBridge>();

export function attachServerRequestBridge<T extends object>(
  broker: T,
  bridge: ServerRequestBridge,
): T {
  BROKER_BRIDGES.set(broker, bridge);
  return broker;
}

export function getAttachedServerRequestBridge(broker: object): ServerRequestBridge | undefined {
  return BROKER_BRIDGES.get(broker);
}

export function createServerRequestBridge(
  fallback?: Partial<AgentServerRequestResponder>,
): ServerRequestBridge {
  const pending = new Map<string, PendingBridgeRequest>();
  const settledBridgeIds = new Set<string>();

  const trackSettledId = (id: string): void => {
    settledBridgeIds.add(id);
    if (settledBridgeIds.size > 2_048) {
      const oldest = settledBridgeIds.values().next().value;
      if (oldest !== undefined) settledBridgeIds.delete(oldest);
    }
  };

  const take = (id: string): PendingBridgeRequest | null => {
    const entry = pending.get(id);
    if (!entry) return null;
    if (entry.timer) clearTimeout(entry.timer);
    pending.delete(id);
    trackSettledId(id);
    return entry;
  };

  return {
    get pendingCount(): number {
      return pending.size;
    },

    respondToServerRequest(requestId: string | number, result: unknown): void {
      if (typeof requestId === 'string' && requestId.startsWith(BRIDGE_ID_PREFIX)) {
        const entry = take(requestId);
        if (entry) entry.resolve(result);
        return;
      }
      if (!fallback?.respondToServerRequest) {
        throw new Error(`No fallback server responder configured for request ${String(requestId)}`);
      }
      fallback.respondToServerRequest(requestId, result);
    },

    rejectServerRequest(requestId: string | number, code: number, message: string): void {
      if (typeof requestId === 'string' && requestId.startsWith(BRIDGE_ID_PREFIX)) {
        const entry = take(requestId);
        if (entry) {
          entry.reject(new Error(`Host rejected request (${code}): ${message}`));
        }
        return;
      }
      if (!fallback?.rejectServerRequest) {
        throw new Error(`No fallback server error responder configured for request ${String(requestId)}`);
      }
      fallback.rejectServerRequest(requestId, code, message);
    },

    allocateRequest(options = {}) {
      const tag = options.tag ?? 'req';
      const requestId = `${BRIDGE_ID_PREFIX}${tag}:${randomUUID()}`;
      let cancel = (): void => {
        take(requestId);
      };
      const promise = new Promise<unknown>((resolve, reject) => {
        let timer: NodeJS.Timeout | null = null;
        if (options.timeoutMs !== undefined) {
          const boundedMs = Math.max(1, Math.trunc(options.timeoutMs));
          timer = setTimeout(() => {
            const entry = take(requestId);
            if (!entry) return;
            try {
              options.onTimeout?.(requestId);
            } finally {
              entry.reject(new Error(`Host request ${tag} timed out after ${boundedMs}ms`));
            }
          }, boundedMs);
          timer.unref();
        }
        pending.set(requestId, { resolve, reject, timer });
        cancel = (): void => {
          take(requestId);
        };
      });
      return { requestId, promise, cancel };
    },
  };
}

export interface BridgedMediaToolBrokerOptions extends Omit<MediaToolBrokerOptions, 'server'> {
  bridge?: ServerRequestBridge;
  fallbackServer?: Pick<AgentServerRequestResponder, 'respondToServerRequest'>;
}

/**
 * Constructs a `MediaToolBroker` wired to a `ServerRequestBridge` so it can be
 * passed directly to `createMediaToolExecutor(broker)`.
 */
export function createBridgedMediaToolBroker(
  options: BridgedMediaToolBrokerOptions,
): MediaToolBroker {
  const { bridge: providedBridge, fallbackServer, ...brokerOptions } = options;
  const bridge = providedBridge ?? createServerRequestBridge(fallbackServer);
  const broker = new MediaToolBroker({
    ...brokerOptions,
    server: bridge,
  });
  return attachServerRequestBridge(broker, bridge);
}

export interface BridgedApprovalBrokerOptions {
  bridge?: ServerRequestBridge;
  fallbackServer?: AgentServerRequestResponder;
}

/**
 * Constructs an `ApprovalBroker` wired to a `ServerRequestBridge` so it can be
 * passed directly to `createApprovalHandler(broker)`.
 */
export function createBridgedApprovalBroker(
  projectForThread: (threadId: string) => string | null,
  options: BridgedApprovalBrokerOptions = {},
): ApprovalBroker {
  const bridge = options.bridge ?? createServerRequestBridge(options.fallbackServer);
  const broker = new ApprovalBroker(bridge, projectForThread);
  return attachServerRequestBridge(broker, bridge);
}

export type MediaToolBrokerLike = Pick<MediaToolBroker, 'handle'>;

export interface CreateMediaToolExecutorOptions {
  bridge?: ServerRequestBridge;
  timeoutMs?: number;
}

/**
 * Adapts `MediaToolBroker.handle` (`item/tool/call` + `respondToServerRequest`)
 * into `ApiAgentRuntime`'s `MediaToolExecutor = (tool, args, ctx) => Promise<string>`.
 *
 * Fail-closed semantics:
 * - Missing bridge, invalid arguments, unhandled tool calls, malformed broker
 *   payloads, `success: false` responses, and timeouts all reject with an Error
 *   (which `tools.ts` surfaces to the LLM as `Error: ...` and marks the
 *   `dynamicToolCall` item as failed).
 */
export function createMediaToolExecutor(
  broker: MediaToolBrokerLike,
  options: CreateMediaToolExecutorOptions = {},
): MediaToolExecutor {
  if (!broker || typeof broker.handle !== 'function') {
    throw new Error('createMediaToolExecutor requires a MediaToolBroker with handle()');
  }
  const bridge = options.bridge ?? getAttachedServerRequestBridge(broker);
  if (!bridge) {
    throw new Error(
      'MediaToolBroker is not attached to a ServerRequestBridge; construct it with createBridgedMediaToolBroker() or pass { bridge }',
    );
  }
  const timeoutMs = options.timeoutMs ?? MEDIA_TOOL_ADAPTER_TIMEOUT_MS;

  return async (
    tool: string,
    args: Record<string, JsonValue>,
    context: MediaToolContext,
  ): Promise<string> => {
    if (typeof tool !== 'string' || !tool.trim()) {
      throw new Error('Media tool name must be a non-empty string');
    }
    if (!args || typeof args !== 'object' || Array.isArray(args)) {
      throw new Error('Media tool arguments must be a JSON object');
    }
    if (!context || typeof context.threadId !== 'string' || !context.threadId.trim()) {
      throw new Error('Media tool context requires a non-empty threadId');
    }
    if (typeof context.turnId !== 'string' || !context.turnId.trim()) {
      throw new Error('Media tool context requires a non-empty turnId');
    }

    const allocated = bridge.allocateRequest({ tag: 'media-tool', timeoutMs });
    const request: JsonRpcServerRequest = {
      id: allocated.requestId,
      method: 'item/tool/call',
      params: {
        threadId: context.threadId,
        turnId: context.turnId,
        callId: randomUUID(),
        namespace: null,
        tool,
        arguments: args,
      },
    };

    let accepted = false;
    try {
      accepted = broker.handle(request);
    } catch (error) {
      allocated.cancel();
      throw asError(error);
    }
    if (!accepted) {
      allocated.cancel();
      throw new Error(`MediaToolBroker refused dynamic tool call for ${tool}`);
    }

    const rawResponse = await allocated.promise;
    return parseDynamicToolResponse(rawResponse);
  };
}

export type ApprovalBrokerLike = Pick<
  ApprovalBroker,
  'handle' | 'resolveFromServer' | 'listenerCount' | 'on' | 'removeListener'
>;

export interface CreateApprovalHandlerOptions {
  bridge?: ServerRequestBridge;
  /** Defaults to 120_000 ms (2 minutes), matching ApprovalBroker's timeout policy. */
  timeoutMs?: number;
  /**
   * Optional additional UI availability predicate (e.g. checking that the
   * Electron window is alive). Combined with `broker.listenerCount('approval') > 0`.
   */
  hasUiConsumer?: () => boolean;
}

export type ApprovalHandler = (request: ApprovalRequestInfo) => Promise<'accept' | 'decline'>;

/**
 * Adapts `ApiAgentRuntime`'s `onApprovalRequest` hook to `ApprovalBroker`'s
 * modal workflow:
 * - Declines immediately when no UI `'approval'` consumer is attached.
 * - Emits a command `ApprovalRequest` via `ApprovalBroker.handle`, waits for
 *   `resolve()`, and declines after the 2-minute timeout (or `invalidateAll`).
 * - Fail-closed: broker exceptions, rejected server requests, and malformed
 *   broker responses are never swallowed.
 */
export function createApprovalHandler(
  broker: ApprovalBrokerLike,
  options: CreateApprovalHandlerOptions = {},
): ApprovalHandler {
  if (
    !broker
    || typeof broker.handle !== 'function'
    || typeof broker.resolveFromServer !== 'function'
    || typeof broker.listenerCount !== 'function'
    || typeof broker.on !== 'function'
    || typeof broker.removeListener !== 'function'
  ) {
    throw new Error('createApprovalHandler requires an ApprovalBroker instance');
  }
  const bridge = options.bridge ?? getAttachedServerRequestBridge(broker);
  if (!bridge) {
    throw new Error(
      'ApprovalBroker is not attached to a ServerRequestBridge; construct it with createBridgedApprovalBroker() or pass { bridge }',
    );
  }
  const timeoutMs = options.timeoutMs ?? APPROVAL_ADAPTER_TIMEOUT_MS;

  return async (request: ApprovalRequestInfo): Promise<'accept' | 'decline'> => {
    validateApprovalRequestInfo(request);

    const hasListener = broker.listenerCount('approval') > 0;
    const hasConsumer = hasListener && (options.hasUiConsumer ? Boolean(options.hasUiConsumer()) : true);
    if (!hasConsumer) {
      return 'decline';
    }

    const sanitizedArgv = request.command.map((entry) => redactCredentials(entry));
    const commandSummary = formatShellCommand(sanitizedArgv);
    const allocated = bridge.allocateRequest({ tag: 'approval' });

    let capturedToken: string | null = null;
    const captureApproval = (emitted: unknown): void => {
      const record = asRecord(emitted);
      if (typeof record?.token === 'string') {
        capturedToken = record.token;
      }
    };

    const serverRequest: AgentServerRequest = {
      id: allocated.requestId,
      method: 'item/commandExecution/requestApproval',
      params: {
        threadId: request.threadId,
        turnId: request.turnId,
        command: commandSummary,
        argv: sanitizedArgv,
        availableDecisions: ['accept', 'decline'],
      } satisfies Record<string, unknown>,
    };

    return new Promise<'accept' | 'decline'>((resolve, reject) => {
      let settled = false;
      let timer: NodeJS.Timeout | null = null;

      const onClosed = (closedToken: unknown): void => {
        if (settled) return;
        if (capturedToken && closedToken === capturedToken) {
          // Wait a microtask in case `closed` was emitted from `finally` right
          // after `respondToServerRequest` already queued resolution; if not
          // yet settled (e.g. `invalidateAll()`), fail closed as `'decline'`.
          queueMicrotask(() => {
            if (!settled) settleResolve('decline', false);
          });
        }
      };

      const cleanup = (closeBrokerPending: boolean): void => {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        broker.removeListener('closed', onClosed);
        allocated.cancel();
        if (closeBrokerPending) {
          try {
            broker.resolveFromServer(allocated.requestId);
          } catch {
            // Best-effort cleanup when canceling from adapter timeout.
          }
        }
      };

      const settleResolve = (decision: 'accept' | 'decline', closeBrokerPending: boolean): void => {
        if (settled) return;
        settled = true;
        cleanup(closeBrokerPending);
        resolve(decision);
      };

      const settleReject = (error: Error, closeBrokerPending: boolean): void => {
        if (settled) return;
        settled = true;
        cleanup(closeBrokerPending);
        reject(error);
      };

      broker.on('closed', onClosed);

      allocated.promise.then(
        (rawResponse) => {
          if (settled) return;
          try {
            const decision = parseApprovalDecision(rawResponse);
            settleResolve(decision, false);
          } catch (error) {
            settleReject(asError(error), false);
          }
        },
        (error) => {
          settleReject(asError(error), true);
        },
      );

      broker.on('approval', captureApproval as (approval: ApprovalRequest) => void);
      try {
        broker.handle(serverRequest);
      } catch (error) {
        broker.removeListener('approval', captureApproval as (approval: ApprovalRequest) => void);
        settleReject(asError(error), true);
        return;
      }
      broker.removeListener('approval', captureApproval as (approval: ApprovalRequest) => void);

      if (!capturedToken && !settled) {
        settleReject(new Error('ApprovalBroker did not issue an approval token for command request'), true);
        return;
      }

      if (!settled) {
        // Schedule after `broker.handle()` so `ApprovalBroker`'s own 2-minute
        // `#expire` timer fires first by default (preserving its `'expired'`
        // telemetry event), while still guaranteeing fail-closed deadline
        // enforcement for custom `timeoutMs` or custom `ApprovalBrokerLike` mocks.
        const boundedTimeoutMs = Math.max(1, Math.trunc(timeoutMs));
        timer = setTimeout(() => {
          settleResolve('decline', true);
        }, boundedTimeoutMs);
        timer.unref();
      }
    });
  };
}

function parseDynamicToolResponse(raw: unknown): string {
  const record = asRecord(raw);
  if (!record || typeof record.success !== 'boolean' || !Array.isArray(record.contentItems)) {
    throw new Error('Invalid dynamic tool response from MediaToolBroker');
  }
  const firstItem = asRecord(record.contentItems[0]);
  if (!firstItem || firstItem.type !== 'inputText' || typeof firstItem.text !== 'string') {
    throw new Error('MediaToolBroker response is missing inputText content');
  }
  const text = firstItem.text;
  if (!record.success) {
    throw new Error(extractBrokerErrorMessage(text));
  }
  return text;
}

function extractBrokerErrorMessage(text: string): string {
  try {
    const parsed = asRecord(JSON.parse(text));
    if (typeof parsed?.error === 'string' && parsed.error.trim().length > 0) {
      return parsed.error.trim();
    }
  } catch {
    // Non-JSON payload; fall back to raw bounded text.
  }
  return text.trim() || 'Media tool execution failed';
}

function parseApprovalDecision(raw: unknown): 'accept' | 'decline' {
  const record = asRecord(raw);
  const decision = record?.decision;
  if (typeof decision !== 'string' || !VALID_APPROVAL_DECISIONS.has(decision as ApprovalDecision)) {
    throw new Error('Invalid approval decision payload from ApprovalBroker');
  }
  return decision === 'accept' || decision === 'acceptForSession' ? 'accept' : 'decline';
}

function validateApprovalRequestInfo(request: ApprovalRequestInfo): void {
  if (!request || typeof request !== 'object') {
    throw new Error('Approval request must be an object');
  }
  if (request.kind !== 'shell') {
    throw new Error(`Unsupported approval request kind: ${String((request as { kind?: unknown }).kind)}`);
  }
  if (typeof request.threadId !== 'string' || !request.threadId.trim()) {
    throw new Error('Approval request requires a non-empty threadId');
  }
  if (typeof request.turnId !== 'string' || !request.turnId.trim()) {
    throw new Error('Approval request requires a non-empty turnId');
  }
  if (
    !Array.isArray(request.command)
    || request.command.length === 0
    || request.command.some((entry) => typeof entry !== 'string' || entry.length === 0)
  ) {
    throw new Error('Approval request requires a non-empty string argv command');
  }
}

function formatShellCommand(argv: readonly string[]): string {
  return argv
    .map((part) => (/[\s"'\\]/u.test(part) ? JSON.stringify(part) : part))
    .join(' ');
}

function redactCredentials(value: string): string {
  return value
    .replace(/sk-[A-Za-z0-9_-]{8,}/gu, 'sk-[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._~-]+/giu, 'Bearer [redacted]');
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
