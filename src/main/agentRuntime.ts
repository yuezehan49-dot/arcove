import type { RuntimeStatus } from '../shared/contracts.js';

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export interface DynamicToolFunctionSpec {
  type: 'function';
  name: string;
  description: string;
  inputSchema: JsonValue;
  deferLoading?: boolean;
}

export interface DynamicToolNamespaceSpec {
  type: 'namespace';
  name: string;
  description: string;
  tools: DynamicToolFunctionSpec[];
}

export type DynamicToolSpec = DynamicToolFunctionSpec | DynamicToolNamespaceSpec;

export interface StartThreadOptions {
  cwd: string;
  model?: string | null;
  sandbox?: 'read-only' | 'workspace-write' | 'danger-full-access';
  approvalPolicy?: 'untrusted' | 'on-request' | 'never';
  developerInstructions?: string;
  ephemeral?: boolean;
  dynamicTools?: DynamicToolSpec[];
}

export interface StartTurnOptions {
  threadId: string;
  prompt: string;
  cwd?: string;
  model?: string | null;
  effort?: string | null;
  approvalPolicy?: 'untrusted' | 'on-request' | 'never';
  skills?: Array<{ name: string; path: string }>;
  /** Host-side completion deadline; never sent to the runtime. */
  timeoutMs?: number;
}

export interface TurnResult {
  turnId: string;
  status: string;
  text: string;
  raw: unknown;
}

/** Wire-format-agnostic turn/thread notification surface consumed by the harness. */
export interface AgentRuntimeNotification {
  method: string;
  params?: unknown;
}

/** A runtime-initiated request that must be answered by the host (approvals, tool input). */
export interface AgentServerRequest {
  id: string | number;
  method: string;
  params?: unknown;
}

/** Host-side answers for runtime-initiated requests. */
export interface AgentServerRequestResponder {
  respondToServerRequest(requestId: string | number, result: unknown): void;
  rejectServerRequest(requestId: string | number, code: number, message: string): void;
}

/**
 * The single seam between product orchestration (GameHarness, advisors, media
 * tools) and an agent runtime. `CodexAppServer` is one implementation; a future
 * API-backed runtime must honor the same thread/turn lifecycle and emit the
 * same `'notification'` / `'status'` events.
 */
export interface AgentRuntime {
  startThread(options: StartThreadOptions): Promise<string>;
  resumeThread(threadId: string, options: StartThreadOptions): Promise<string>;
  startTurn(options: StartTurnOptions): Promise<string>;
  /** Runs a turn to completion and resolves with its final summary. */
  runTurn(options: StartTurnOptions): Promise<TurnResult>;
  /** Requests interruption; callers still wait for the turn's terminal state. */
  interruptTurn(threadId: string, turnId: string): Promise<void>;
  unsubscribeThread(threadId: string): Promise<void>;
  stop(): Promise<void>;
  on(event: 'notification', listener: (notification: AgentRuntimeNotification) => void): this;
  on(event: 'status', listener: (status: RuntimeStatus) => void): this;
  removeListener(event: 'notification', listener: (notification: AgentRuntimeNotification) => void): this;
  removeListener(event: 'status', listener: (status: RuntimeStatus) => void): this;
}
