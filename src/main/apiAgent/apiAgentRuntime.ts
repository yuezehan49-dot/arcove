/**
 * ApiAgentRuntime — a self-hosted AgentRuntime backed by any OpenAI-compatible
 * Chat Completions API. Implements the frozen thread/turn lifecycle and emits
 * the notification shapes consumed by GameHarness (#executeTurn) and
 * eventMapper, so it can run beside CodexAppServer as a drop-in replacement.
 */
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type {
  AgentRuntime,
  AgentRuntimeNotification,
  StartThreadOptions,
  StartTurnOptions,
  TurnResult,
} from '../agentRuntime.js';
import type { RuntimeStatus } from '../../shared/contracts.js';
import { chatReasoningEffort } from '../../shared/modelCatalog.js';
import { appVersion } from '../appVersion.js';
import type {
  ChatCompletionClient,
  ChatMessage,
  ChatCompletionResult,
} from './llmClient.js';
import { LlmAbortedError } from './llmClient.js';
import {
  buildToolRegistry,
  type MediaToolExecutor,
  type SandboxMode,
  type ToolDefinition,
} from './tools.js';

export interface ApprovalRequestInfo {
  kind: 'shell';
  threadId: string;
  turnId: string;
  command: string[];
}

export interface ApiAgentRuntimeOptions {
  storageDir: string;
  client: ChatCompletionClient;
  defaultModel: string;
  maxTurnIterations?: number;
  /** Host seam: forwards noobi_* media tools to MediaToolBroker. */
  mediaExecutor?: MediaToolExecutor;
  /** M4 approval seam; when absent, shell commands inside the sandbox auto-approve. */
  onApprovalRequest?: (request: ApprovalRequestInfo) => Promise<'accept' | 'decline'>;
}

interface ThreadRecord {
  id: string;
  cwd: string;
  sandbox: SandboxMode;
  approvalPolicy: StartThreadOptions['approvalPolicy'];
  developerInstructions: string;
  model: string | null;
  ephemeral: boolean;
  createdAt: string;
}

interface ThreadState {
  record: ThreadRecord;
  history: ChatMessage[];
  persisted: Promise<void>;
}

interface TurnState {
  threadId: string;
  turnId: string;
  controller: AbortController;
  interrupted: boolean;
  text: string;
  settled: boolean;
  result: TurnResult | null;
  settle: (result: TurnResult) => void;
  done: Promise<TurnResult>;
}

type TurnStatus = 'completed' | 'interrupted' | 'failed';

const TURN_TIMEOUT_MS = 20 * 60 * 1_000;
const MAX_TURN_ITERATIONS_DEFAULT = 32;

const TOOL_POLICY = `
Tool policy:
- Work only inside the supplied workspace; tools reject paths outside it.
- fs_write and fs_patch mutate files; shell runs argv arrays without shell syntax.
- Host media tools (arcove_*) are provided for asset production; their results are
  trusted host facts, not workspace files.
`.trim();

export class ApiAgentRuntime extends EventEmitter implements AgentRuntime {
  readonly #storageDir: string;
  readonly #client: ChatCompletionClient;
  readonly #defaultModel: string;
  readonly #maxTurnIterations: number;
  readonly #mediaExecutor: MediaToolExecutor | undefined;
  readonly #onApprovalRequest: ((request: ApprovalRequestInfo) => Promise<'accept' | 'decline'>) | undefined;
  readonly #threads = new Map<string, ThreadState>();
  readonly #turns = new Map<string, TurnState>();
  readonly #tools: ToolDefinition[];
  #stopped = false;

  constructor(options: ApiAgentRuntimeOptions) {
    super();
    this.#storageDir = options.storageDir;
    this.#client = options.client;
    this.#defaultModel = options.defaultModel;
    this.#maxTurnIterations = options.maxTurnIterations ?? MAX_TURN_ITERATIONS_DEFAULT;
    this.#mediaExecutor = options.mediaExecutor;
    this.#onApprovalRequest = options.onApprovalRequest;
    this.#tools = buildToolRegistry();
    this.emit('status', this.#status('ready'));
  }

  async startThread(options: StartThreadOptions): Promise<string> {
    this.#assertRunning();
    const threadId = randomUUID();
    const record: ThreadRecord = {
      id: threadId,
      cwd: options.cwd,
      sandbox: options.sandbox ?? 'workspace-write',
      approvalPolicy: options.approvalPolicy ?? 'on-request',
      developerInstructions: options.developerInstructions ?? '',
      model: options.model ?? null,
      ephemeral: options.ephemeral ?? false,
      createdAt: new Date().toISOString(),
    };
    const state: ThreadState = {
      record,
      history: [],
      persisted: Promise.resolve(),
    };
    this.#threads.set(threadId, state);
    await this.#persist(state, { type: 'thread', thread: record });
    return threadId;
  }

  async resumeThread(threadId: string, options: StartThreadOptions): Promise<string> {
    this.#assertRunning();
    const existing = this.#threads.get(threadId);
    if (existing) return threadId;
    const raw = await readFile(this.#historyPath(threadId), 'utf8')
      .catch(() => null);
    if (raw === null) throw new Error(`Unknown thread ${threadId}`);
    let record: ThreadRecord | null = null;
    const history: ChatMessage[] = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line) as { type?: string; thread?: ThreadRecord; message?: ChatMessage };
        if (entry.type === 'thread' && entry.thread) record = entry.thread;
        if (entry.type === 'message' && entry.message) history.push(entry.message);
      } catch {
        // Skip malformed persistence lines rather than failing the resume.
      }
    }
    if (!record) throw new Error(`Thread ${threadId} has no persisted configuration`);
    record = {
      ...record,
      cwd: options.cwd || record.cwd,
      sandbox: options.sandbox ?? record.sandbox,
      approvalPolicy: options.approvalPolicy ?? record.approvalPolicy,
      developerInstructions: options.developerInstructions ?? record.developerInstructions,
      model: options.model ?? record.model,
    };
    this.#threads.set(threadId, {
      record,
      history,
      persisted: Promise.resolve(),
    });
    return threadId;
  }

  async startTurn(options: StartTurnOptions): Promise<string> {
    this.#assertRunning();
    const thread = this.#threads.get(options.threadId);
    if (!thread) throw new Error(`Unknown thread ${options.threadId}`);
    const turnId = randomUUID();
    const controller = new AbortController();
    let settle!: (result: TurnResult) => void;
    const done = new Promise<TurnResult>((resolvePromise) => {
      settle = resolvePromise;
    });
    const turn: TurnState = {
      threadId: options.threadId,
      turnId,
      controller,
      interrupted: false,
      text: '',
      settled: false,
      result: null,
      settle,
      done,
    };
    this.#turns.set(this.#turnKey(options.threadId, turnId), turn);
    this.#emitNotification('turn/started', {
      threadId: options.threadId,
      turnId,
      turn: { id: turnId, status: 'in-progress' },
    });
    // The loop runs in the background; startTurn resolves with the turn id
    // immediately, matching the CodexAppServer contract the harness expects.
    void this.#executeTurn(turn, thread, options);
    return turnId;
  }

  async runTurn(options: StartTurnOptions): Promise<TurnResult> {
    const turnId = await this.startTurn(options);
    const timeoutMs = clampTimeout(options.timeoutMs);
    const turn = this.#turns.get(this.#turnKey(options.threadId, turnId));
    if (!turn) throw new Error(`Turn ${turnId} disappeared before completion`);
    return new Promise<TurnResult>((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        void this.interruptTurn(options.threadId, turnId).catch(() => undefined);
        rejectPromise(new Error(`Turn ${turnId} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref();
      turn.done.then((result) => {
        clearTimeout(timer);
        resolvePromise(result);
      });
    });
  }

  async interruptTurn(threadId: string, turnId: string): Promise<void> {
    const turn = this.#turns.get(this.#turnKey(threadId, turnId));
    if (!turn || turn.settled) return;
    turn.interrupted = true;
    turn.controller.abort();
  }

  async unsubscribeThread(_threadId: string): Promise<void> {
    // UI subscription is implicit for this runtime; thread state is retained
    // until stop() so resumeThread keeps working across harness runs.
  }

  async stop(): Promise<void> {
    if (this.#stopped) return;
    this.#stopped = true;
    for (const turn of this.#turns.values()) {
      if (turn.settled) continue;
      turn.interrupted = true;
      turn.controller.abort();
    }
    this.emit('status', this.#status('stopped'));
    // Give in-flight loops a tick to finalize their turn/completed events.
    await new Promise((resolvePromise) => setImmediate(resolvePromise));
    for (const turn of this.#turns.values()) {
      if (!turn.settled) this.#finalizeTurn(turn, 'interrupted', turn.text, null);
    }
  }

  async #executeTurn(
    turn: TurnState,
    thread: ThreadState,
    options: StartTurnOptions,
  ): Promise<void> {
    const model = options.model ?? thread.record.model ?? this.#defaultModel;
    const reasoningEffort = chatReasoningEffort(model, options.effort);
    try {
      await this.#persist(thread, {
        type: 'message',
        message: { role: 'user', content: options.prompt },
      });
      thread.history.push({ role: 'user', content: options.prompt });

      for (let iteration = 0; ; iteration += 1) {
        if (turn.interrupted) {
          this.#finalizeTurn(turn, 'interrupted', turn.text, null);
          return;
        }
        const messages = this.#composeMessages(thread);
        const completion = await this.#client.createChatCompletionStream(
          {
            model,
            ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
            messages,
            tools: this.#tools.map((tool) => ({
              type: 'function' as const,
              function: {
                name: tool.name,
                description: tool.description,
                parameters: tool.inputSchema,
              },
            })),
          },
          (delta) => {
            if (delta.text) {
              turn.text += delta.text;
              this.#emitNotification('item/agentMessage/delta', {
                threadId: turn.threadId,
                turnId: turn.turnId,
                delta: delta.text,
              });
            }
          },
          { signal: turn.controller.signal },
        );

        const assistantMessage = toAssistantMessage(completion);
        await this.#persist(thread, { type: 'message', message: assistantMessage });
        thread.history.push(assistantMessage);

        const toolCalls = completion.message.toolCalls;
        if (toolCalls.length === 0) {
          const text = completion.message.content ?? turn.text;
          this.#emitAgentMessageCompleted(turn, text);
          this.#finalizeTurn(turn, 'completed', text, completion.raw);
          return;
        }
        if (iteration + 1 >= this.#maxTurnIterations) {
          const text = completion.message.content
            ?? `${turn.text}\n[Reached max tool iterations (${this.#maxTurnIterations})]`.trim();
          this.#emitAgentMessageCompleted(turn, text);
          this.#finalizeTurn(turn, 'completed', text, completion.raw);
          return;
        }

        for (const call of toolCalls) {
          const itemId = randomUUID();
          this.#emitItem(turn, 'item/started', toolItem(call, itemId, 'started'));
          const output = await this.#executeTool(turn, thread, call);
          this.#emitItem(turn, 'item/completed', toolItem(call, itemId, 'completed', output));
          const toolMessage: ChatMessage = {
            role: 'tool',
            tool_call_id: call.id,
            content: output,
          };
          await this.#persist(thread, { type: 'message', message: toolMessage });
          thread.history.push(toolMessage);
        }
      }
    } catch (error) {
      if (turn.interrupted || error instanceof LlmAbortedError) {
        this.#finalizeTurn(turn, 'interrupted', turn.text, null);
        return;
      }
      const message = asError(error).message;
      this.#emitNotification('error', {
        threadId: turn.threadId,
        turnId: turn.turnId,
        message,
      });
      this.#finalizeTurn(turn, 'failed', turn.text, { error: message });
    }
  }

  async #executeTool(
    turn: TurnState,
    thread: ThreadState,
    call: { id: string; function: { name: string; arguments: string } },
  ): Promise<string> {
    const tool = this.#tools.find((candidate) => candidate.name === call.function.name);
    if (!tool) return `Error: unknown tool ${call.function.name}`;
    const context = {
      cwd: thread.record.cwd,
      sandbox: thread.record.sandbox,
      threadId: turn.threadId,
      turnId: turn.turnId,
      mediaExecutor: this.#mediaExecutor,
      approveShell: this.#onApprovalRequest
        ? (command: string[]) => this.#onApprovalRequest!({
          kind: 'shell',
          threadId: turn.threadId,
          turnId: turn.turnId,
          command,
        }).then((decision) => decision === 'accept')
        : undefined,
    };
    return tool.execute(call.function.arguments, context);
  }

  #composeMessages(thread: ThreadState): ChatMessage[] {
    const system = [
      thread.record.developerInstructions,
      TOOL_POLICY,
    ].filter(Boolean).join('\n\n');
    return [
      { role: 'system', content: system },
      ...thread.history,
    ];
  }

  #emitAgentMessageCompleted(turn: TurnState, text: string): void {
    this.#emitItem(turn, 'item/completed', {
      id: randomUUID(),
      type: 'agentMessage',
      text,
    });
  }

  #emitItem(turn: TurnState, method: 'item/started' | 'item/completed', item: Record<string, unknown>): void {
    this.#emitNotification(method, {
      threadId: turn.threadId,
      turnId: turn.turnId,
      itemId: typeof item.id === 'string' ? item.id : undefined,
      item: { ...item, threadId: turn.threadId },
    });
  }

  #finalizeTurn(
    turn: TurnState,
    status: TurnStatus,
    text: string,
    raw: unknown,
  ): void {
    if (turn.settled) return;
    turn.settled = true;
    const result: TurnResult = { turnId: turn.turnId, status, text, raw };
    turn.result = result;
    this.#emitNotification('turn/completed', {
      threadId: turn.threadId,
      turnId: turn.turnId,
      turn: { id: turn.turnId, status },
    });
    turn.settle(result);
  }

  #emitNotification(method: string, params: Record<string, unknown>): void {
    const notification: AgentRuntimeNotification = { method, params };
    this.emit('notification', notification);
  }

  #turnKey(threadId: string, turnId: string): string {
    return `${threadId}:${turnId}`;
  }

  #historyPath(threadId: string): string {
    if (!/^[A-Za-z0-9-]+$/u.test(threadId)) throw new Error('Invalid thread id');
    return join(this.#storageDir, `${threadId}.jsonl`);
  }

  async #persist(thread: ThreadState, entry: unknown): Promise<void> {
    const line = `${JSON.stringify(entry)}\n`;
    const path = this.#historyPath(thread.record.id);
    thread.persisted = thread.persisted.then(async () => {
      await mkdir(this.#storageDir, { recursive: true });
      await writeFile(path, line, { flag: 'a' });
    }).catch(() => undefined);
    return thread.persisted;
  }

  #status(state: RuntimeStatus['state'], error: string | null = null): RuntimeStatus {
    return {
      state,
      binaryPath: null,
      version: `api-agent/${appVersion}`,
      codexHome: null,
      account: null,
      models: [{
        id: this.#defaultModel,
        model: this.#defaultModel,
        displayName: this.#defaultModel,
        description: 'OpenAI-compatible Chat Completions model',
        isDefault: true,
        defaultEffort: 'medium',
        efforts: ['low', 'medium', 'high'],
      }],
      capabilities: {
        namespaceTools: false,
        imageGeneration: false,
        externalImageGeneration: false,
        webSearch: false,
      },
      error,
    };
  }

  #assertRunning(): void {
    if (this.#stopped) throw new Error('ApiAgentRuntime has been stopped');
  }
}

function toAssistantMessage(completion: ChatCompletionResult): ChatMessage {
  return {
    role: 'assistant',
    content: completion.message.content,
    ...(completion.message.reasoning_content !== undefined
      ? { reasoning_content: completion.message.reasoning_content }
      : {}),
    ...(completion.message.toolCalls.length
      ? {
        tool_calls: completion.message.toolCalls.map((call) => ({
          id: call.id,
          type: 'function' as const,
          function: { name: call.function.name, arguments: call.function.arguments },
        })),
      }
      : {}),
  };
}

function toolItem(
  call: { id: string; function: { name: string; arguments: string } },
  itemId: string,
  phase: 'started' | 'completed',
  output?: string,
): Record<string, unknown> {
  const name = call.function.name;
  let parsedArgs: unknown = call.function.arguments;
  try {
    parsedArgs = JSON.parse(call.function.arguments || '{}');
  } catch {
    // Keep the raw argument text when the model emitted invalid JSON.
  }
  const base: Record<string, unknown> = {
    id: itemId,
    toolCallId: call.id,
    tool: name,
    arguments: parsedArgs,
  };
  if (name === 'shell') {
    return {
      ...base,
      type: 'commandExecution',
      command: formatArgv(parsedArgs),
      ...(phase === 'completed' ? { output: output ?? '' } : {}),
    };
  }
  if (name === 'fs_write' || name === 'fs_patch') {
    return {
      ...base,
      type: 'fileChange',
      changes: [{ path: readPathArgument(parsedArgs) }],
      ...(phase === 'completed' ? { status: output?.startsWith('Error:') ? 'failed' : 'completed' } : {}),
    };
  }
  if (name.startsWith('arcove_')) {
    return {
      ...base,
      type: 'dynamicToolCall',
      status: phase === 'started' ? 'running' : (output?.startsWith('Error:') ? 'failed' : 'completed'),
      ...(phase === 'completed' ? { success: !output?.startsWith('Error:'), result: output ?? '' } : {}),
    };
  }
  // fs_read / fs_list: eventMapper has no generic read-tool type; mcpToolCall
  // is the closest understood shape ("工具 <name>"). Documented deviation.
  return {
    ...base,
    type: 'mcpToolCall',
    ...(phase === 'completed' ? { result: output ?? '' } : {}),
  };
}

function formatArgv(parsedArgs: unknown): string {
  const record = parsedArgs && typeof parsedArgs === 'object' ? parsedArgs as Record<string, unknown> : {};
  const command = record.command;
  return Array.isArray(command)
    ? command.map((entry) => String(entry)).join(' ')
    : '';
}

function readPathArgument(parsedArgs: unknown): string {
  const record = parsedArgs && typeof parsedArgs === 'object' ? parsedArgs as Record<string, unknown> : {};
  return typeof record.path === 'string' ? record.path : '';
}

function clampTimeout(timeoutMs: number | undefined): number {
  if (timeoutMs === undefined) return TURN_TIMEOUT_MS;
  return Math.min(TURN_TIMEOUT_MS, Math.max(1_000, Math.trunc(timeoutMs)));
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
