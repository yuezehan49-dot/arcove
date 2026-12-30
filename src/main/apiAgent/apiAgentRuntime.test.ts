import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AgentRuntimeNotification } from '../agentRuntime.js';
import {
  ApiAgentRuntime,
} from './apiAgentRuntime.js';
import type {
  CallOptions,
  ChatCompletionClient,
  ChatCompletionRequest,
  ChatCompletionResult,
  StreamDelta,
} from './llmClient.js';
import { LlmAbortedError } from './llmClient.js';

interface ScriptedStep {
  content?: string | null;
  reasoningContent?: string;
  toolCalls?: Array<{ name: string; arguments: Record<string, unknown> }>;
  /** When true, the call waits until the abort signal fires. */
  hang?: boolean;
}

class FakeLlmClient implements ChatCompletionClient {
  readonly requests: ChatCompletionRequest[] = [];
  readonly #steps: ScriptedStep[] = [];

  script(...steps: ScriptedStep[]): void {
    this.#steps.push(...steps);
  }

  async createChatCompletion(request: ChatCompletionRequest): Promise<ChatCompletionResult> {
    return this.#respond(request);
  }

  async createChatCompletionStream(
    request: ChatCompletionRequest,
    onDelta?: (delta: StreamDelta) => void,
    options: CallOptions = {},
  ): Promise<ChatCompletionResult> {
    return this.#respond(request, onDelta, options);
  }

  async #respond(
    request: ChatCompletionRequest,
    onDelta?: (delta: StreamDelta) => void,
    options: CallOptions = {},
  ): Promise<ChatCompletionResult> {
    this.requests.push(structuredClone(request));
    const step = this.#steps.shift();
    if (!step) throw new Error('FakeLlmClient ran out of scripted steps');
    if (step.hang) {
      return new Promise<ChatCompletionResult>((_resolve, reject) => {
        const signal = options.signal;
        const onAbort = (): void => reject(new LlmAbortedError('aborted'));
        if (signal?.aborted) onAbort();
        else signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
    const content = step.content ?? null;
    if (content) onDelta?.({ text: content });
    return {
      message: {
        role: 'assistant',
        content,
        ...(step.reasoningContent !== undefined ? { reasoning_content: step.reasoningContent } : {}),
        toolCalls: (step.toolCalls ?? []).map((call, index) => ({
          id: `call_${index}`,
          type: 'function',
          function: { name: call.name, arguments: JSON.stringify(call.arguments) },
        })),
      },
      finishReason: step.toolCalls?.length ? 'tool_calls' : 'stop',
      raw: { fake: true },
    };
  }
}

function collectNotifications(runtime: ApiAgentRuntime): AgentRuntimeNotification[] {
  const collected: AgentRuntimeNotification[] = [];
  runtime.on('notification', (notification) => collected.push(notification));
  return collected;
}

describe('ApiAgentRuntime', () => {
  let workspace: string;
  let storageDir: string;
  let client: FakeLlmClient;

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'noobi-api-agent-workspace-'));
    storageDir = await mkdtemp(join(tmpdir(), 'noobi-api-agent-storage-'));
    client = new FakeLlmClient();
  });

  afterEach(async () => {
    await Promise.all([
      rm(workspace, { recursive: true, force: true }),
      rm(storageDir, { recursive: true, force: true }),
    ]);
  });

  function createRuntime(): ApiAgentRuntime {
    return new ApiAgentRuntime({
      storageDir,
      client,
      defaultModel: 'test-model',
    });
  }

  it('keeps GPT effort through tool calls and omits it when the next turn changes model family', async () => {
    const runtime = createRuntime();
    client.script(
      { toolCalls: [{ name: 'fs_list', arguments: { path: '.' } }] },
      { content: 'Done' }, { content: 'OK' },
    );
    const threadId = await runtime.startThread({ cwd: workspace });
    await runtime.runTurn({ threadId, model: 'gpt-6.3-astra', effort: 'high', prompt: 'List files' });
    await runtime.runTurn({ threadId, model: 'mimo-v2.6-pro', effort: 'medium', prompt: 'Hello' });
    expect(client.requests.map(req => req.reasoning_effort)).toEqual(['high', 'high', undefined]);
    expect(client.requests[2]).not.toHaveProperty('reasoning_effort');
  });

  it('runs a simple text turn with the harness notification sequence', async () => {
    const runtime = createRuntime();
    const notifications = collectNotifications(runtime);
    client.script({ content: 'Hello world' });

    const threadId = await runtime.startThread({ cwd: workspace, developerInstructions: 'Be brief.' });
    const result = await runtime.runTurn({ threadId, prompt: 'Say hello' });

    expect(result.status).toBe('completed');
    expect(result.text).toBe('Hello world');

    const methods = notifications.map((entry) => entry.method);
    expect(methods[0]).toBe('turn/started');
    expect(methods).toContain('item/agentMessage/delta');
    expect(methods[methods.length - 1]).toBe('turn/completed');

    const delta = notifications.find((entry) => entry.method === 'item/agentMessage/delta');
    expect((delta?.params as Record<string, unknown>).delta).toBe('Hello world');
    expect((delta?.params as Record<string, unknown>).threadId).toBe(threadId);

    const completed = notifications.find((entry) => {
      if (entry.method !== 'item/completed') return false;
      const item = (entry.params as Record<string, unknown>).item as Record<string, unknown>;
      return item.type === 'agentMessage';
    });
    const completedItem = (completed?.params as Record<string, unknown>).item as Record<string, unknown>;
    expect(completedItem.text).toBe('Hello world');

    const turnCompleted = notifications.find((entry) => entry.method === 'turn/completed');
    const turn = (turnCompleted?.params as Record<string, unknown>).turn as Record<string, unknown>;
    expect(turn.status).toBe('completed');
  });

  it('executes fs_write tool calls and emits file-change items', async () => {
    const runtime = createRuntime();
    const notifications = collectNotifications(runtime);
    client.script(
      {
        toolCalls: [
          { name: 'fs_write', arguments: { path: 'src/foo.txt', content: 'hi' } },
        ],
      },
      { content: 'Written the file' },
    );

    const threadId = await runtime.startThread({ cwd: workspace });
    const result = await runtime.runTurn({ threadId, prompt: 'Create src/foo.txt with hi' });

    expect(result.status).toBe('completed');
    expect(result.text).toBe('Written the file');
    await expect(readFile(join(workspace, 'src', 'foo.txt'), 'utf8')).resolves.toBe('hi');

    const started = notifications.find((entry) => {
      if (entry.method !== 'item/started') return false;
      const item = (entry.params as Record<string, unknown>).item as Record<string, unknown>;
      return item.type === 'fileChange';
    });
    expect(started).toBeDefined();
    const item = (started?.params as Record<string, unknown>).item as Record<string, unknown>;
    expect((item.changes as Array<{ path: string }>)[0]!.path).toBe('src/foo.txt');

    // The tool result must be sent back as a tool message.
    const secondRequest = client.requests[1]!;
    const toolMessage = secondRequest.messages.find((entry) => entry.role === 'tool');
    expect(toolMessage?.content).toContain('Wrote');
  });

  it('persists history and resumeThread continues with prior context', async () => {
    const runtime = createRuntime();
    client.script({ content: 'First answer' });
    const threadId = await runtime.startThread({ cwd: workspace });
    await runtime.runTurn({ threadId, prompt: 'First question' });
    await runtime.stop();

    const resumedClient = new FakeLlmClient();
    resumedClient.script({ content: 'Second answer' });
    const resumed = new ApiAgentRuntime({
      storageDir,
      client: resumedClient,
      defaultModel: 'test-model',
    });
    await resumed.resumeThread(threadId, { cwd: workspace });
    const result = await resumed.runTurn({ threadId, prompt: 'Second question' });

    expect(result.text).toBe('Second answer');
    const messages = resumedClient.requests[0]!.messages;
    expect(messages.some((entry) => entry.role === 'user' && entry.content === 'First question')).toBe(true);
    expect(messages.some((entry) => entry.role === 'assistant' && entry.content === 'First answer')).toBe(true);
    expect(messages.some((entry) => entry.role === 'user' && entry.content === 'Second question')).toBe(true);
  });

  it('interruptTurn settles an in-flight turn as interrupted', async () => {
    const runtime = createRuntime();
    const notifications = collectNotifications(runtime);
    client.script({ hang: true });

    const threadId = await runtime.startThread({ cwd: workspace });
    const turnId = await runtime.startTurn({ threadId, prompt: 'Hang forever' });

    const terminal = new Promise<{ status: string }>((resolve, reject) => {
      const listener = (notification: AgentRuntimeNotification): void => {
        if (notification.method !== 'turn/completed') return;
        const params = notification.params as Record<string, unknown>;
        const turn = params.turn as Record<string, unknown>;
        if (turn.id !== turnId) return;
        runtime.removeListener('notification', listener);
        resolve({ status: String(turn.status) });
      };
      runtime.on('notification', listener);
      setTimeout(() => reject(new Error('turn never completed')), 5_000).unref();
    });

    // Let the loop reach the hanging LLM call, then interrupt.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await runtime.interruptTurn(threadId, turnId);

    await expect(terminal).resolves.toEqual({ status: 'interrupted' });
    expect(notifications.some((entry) => entry.method === 'turn/completed')).toBe(true);
  });

  it('interruptTurn for an unknown turn settles cleanly', async () => {
    const runtime = createRuntime();
    await expect(runtime.interruptTurn('missing-thread', 'missing-turn')).resolves.toBeUndefined();
  });

  it('read-only sandbox blocks fs_write and reports the denial to the model', async () => {
    const runtime = createRuntime();
    client.script(
      {
        toolCalls: [
          { name: 'fs_write', arguments: { path: 'blocked.txt', content: 'nope' } },
        ],
      },
      { content: 'Understood' },
    );

    const threadId = await runtime.startThread({ cwd: workspace, sandbox: 'read-only' });
    const result = await runtime.runTurn({ threadId, prompt: 'Write blocked.txt' });

    expect(result.status).toBe('completed');
    await expect(readFile(join(workspace, 'blocked.txt'), 'utf8')).rejects.toThrow();
    const secondRequest = client.requests[1]!;
    const toolMessage = secondRequest.messages.find((entry) => entry.role === 'tool');
    expect(toolMessage?.content).toContain("sandbox 'read-only' denies");
  });

  it('preserves assistant reasoning_content across tool-call loop requests', async () => {
    const runtime = createRuntime();
    client.script(
      {
        reasoningContent: 'Need to write smoke.txt before answering.',
        toolCalls: [
          { name: 'fs_write', arguments: { path: 'smoke.txt', content: 'API_AGENT_OK' } },
        ],
      },
      {
        reasoningContent: 'File written, now reply DONE.',
        content: 'DONE',
      },
    );

    const threadId = await runtime.startThread({ cwd: workspace });
    const result = await runtime.runTurn({ threadId, prompt: 'Write smoke.txt' });

    expect(result.status).toBe('completed');
    expect(result.text).toBe('DONE');

    const secondRequest = client.requests[1]!;
    const echoedAssistant = secondRequest.messages.find(
      (entry) => entry.role === 'assistant' && Array.isArray(entry.tool_calls),
    );
    expect(echoedAssistant).toBeDefined();
    expect(echoedAssistant?.reasoning_content).toBe('Need to write smoke.txt before answering.');
  });
});
