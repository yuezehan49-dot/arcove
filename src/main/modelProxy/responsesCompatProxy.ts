/**
 * Local OpenAI Responses API → Chat Completions compatibility proxy.
 *
 * Codex 0.148.0 only speaks `wire_api = "responses"`, while domestic
 * OpenAI-compatible providers (DeepSeek/Qwen/Kimi/GLM) expose
 * `/v1/chat/completions`. This proxy presents a `/v1/responses` endpoint on
 * 127.0.0.1 and translates both directions so the existing CodexAppServer
 * provider config can drive those APIs.
 *
 * Assumed wire shapes (pragmatic subset; hedges noted inline):
 * - Client request: Responses API `input` items (`message`, `function_call`,
 *   `function_call_output`), flat or nested function tools, `instructions`.
 * - Upstream: Chat Completions with `stream: true` and SSE `data:` chunks
 *   (`choices[].delta.content` / `delta.tool_calls`, `finish_reason`, `usage`),
 *   terminated by `data: [DONE]`.
 * - Client stream: SSE `data:`-only JSON lines with a `type` field inside each
 *   payload (the tolerant form; `event:` lines are not required by parsers that
 *   key off `type`). Event set: `response.created`, `response.output_item.added`,
 *   `response.output_text.delta`, `response.function_call_arguments.delta`,
 *   `response.output_item.done`, `response.completed`, plus `error` on
 *   mid-stream failure.
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Socket } from 'node:net';
import { chatReasoningEffort } from '../../shared/modelCatalog.js';

import type {
  ChatCompletionChunk,
  ChatCompletionRequest,
  ChatMessage,
  ResponsesFunctionTool,
  ResponsesInputItem,
  ResponsesObject,
  ResponsesOutputItem,
  ResponsesRequest,
  ResponsesStreamEvent,
  ResponsesUsage,
} from './responsesWire.js';

const LOOPBACK_HOST = '127.0.0.1';
const MAX_REQUEST_BYTES = 32 * 1024 * 1024;
const UPSTREAM_TIMEOUT_MS = 600 * 1_000;

export interface ResponsesCompatProxyStartOptions {
  /** Private credential for the outer listener, distinct from the provider key. */
  localToken: string;
  /** Provider root that serves `/chat/completions`, e.g. `https://api.deepseek.com/v1`. */
  targetBaseUrl: string;
  /** Resolved per request; `null` means forward without an Authorization header. */
  getApiKey: () => Promise<string | null>;
  /** Forces the upstream model regardless of the client request. */
  model?: string | null;
  /** Fixed loopback port; omitted means an ephemeral port. */
  port?: number;
  /** Optional redacted diagnostics sink; never receives headers or prompts. */
  debug?: (message: string) => void;
}

export class ResponsesCompatProxy {
  #server: Server | null = null;
  #sockets = new Set<Socket>();
  #port = 0;
  #options: ResponsesCompatProxyStartOptions | null = null;

  get port(): number {
    return this.#port;
  }

  get url(): string {
    return `http://${LOOPBACK_HOST}:${this.#port}`;
  }

  async start(options: ResponsesCompatProxyStartOptions): Promise<void> {
    if (this.#server) throw new Error('ResponsesCompatProxy is already running');
    if (!options.localToken?.trim()) throw new Error('Missing local proxy token');
    const target = normalizeTargetBaseUrl(options.targetBaseUrl);
    this.#options = { ...options, targetBaseUrl: target };
    const server = createServer(
      { maxHeaderSize: 16 * 1024, requestTimeout: 0, headersTimeout: 10_000 },
      (request, response) => {
        void this.#handleRequest(request, response).catch((error: unknown) => {
          options.debug?.(`proxy request failed: ${asError(error).message}`);
          if (!response.headersSent) sendJsonError(response, 500, 'proxy_error', 'Proxy request failed');
          else response.end();
        });
      },
    );
    server.keepAliveTimeout = 5_000;
    server.on('connection', (socket) => {
      this.#sockets.add(socket);
      socket.on('close', () => this.#sockets.delete(socket));
    });
    server.on('clientError', (_error, socket) => {
      if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
    });
    this.#server = server;
    await new Promise<void>((resolve, reject) => {
      const onError = (error: Error): void => {
        server.off('listening', onListening);
        this.#server = null;
        reject(error);
      };
      const onListening = (): void => {
        server.off('error', onError);
        resolve();
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen({ host: LOOPBACK_HOST, port: options.port ?? 0, exclusive: true });
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Proxy has no TCP address');
    this.#port = address.port;
  }

  async stop(): Promise<void> {
    const server = this.#server;
    this.#server = null;
    this.#options = null;
    this.#port = 0;
    for (const socket of this.#sockets) socket.destroy();
    this.#sockets.clear();
    if (!server?.listening) return;
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
      server.closeIdleConnections();
    });
  }

  async #handleRequest(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const options = this.#options;
    if (!options) {
      sendJsonError(response, 503, 'server_error', 'Proxy is not running');
      return;
    }
    if (request.headers.authorization !== `Bearer ${options.localToken}`) {
      sendJsonError(response, 401, 'authentication_error', 'Invalid local proxy token');
      return;
    }
    const url = new URL(request.url ?? '/', `http://${LOOPBACK_HOST}`);
    const path = url.pathname.replace(/\/+$/u, '') || '/';
    const isResponsesPath = request.method === 'POST' && (path === '/v1/responses' || path === '/responses');
    const isModelsPath = request.method === 'GET' && (path === '/v1/models' || path === '/models');

    if (isModelsPath) {
      await this.#handleModels(response, options);
      return;
    }
    if (!isResponsesPath) {
      sendJsonError(response, 404, 'invalid_request_error', `Unsupported endpoint: ${request.method ?? 'GET'} ${path}`);
      return;
    }

    let body: unknown;
    try {
      body = JSON.parse(await readBody(request, MAX_REQUEST_BYTES));
    } catch {
      sendJsonError(response, 400, 'invalid_request_error', 'Request body is not valid JSON');
      return;
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      sendJsonError(response, 400, 'invalid_request_error', 'Request body must be a JSON object');
      return;
    }
    const responsesRequest = body as ResponsesRequest;
    const chatRequest = translateRequest(responsesRequest, options.model ?? null);
    if (!chatRequest) {
      sendJsonError(response, 400, 'invalid_request_error', 'A model is required (request.model or proxy override)');
      return;
    }

    const apiKey = await options.getApiKey();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), UPSTREAM_TIMEOUT_MS);
    timer.unref();
    let upstream: globalThis.Response;
    try {
      const fetchImpl = globalThis.fetch;
      upstream = await fetchImpl(`${options.targetBaseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'text/event-stream',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify(chatRequest),
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      options.debug?.(`upstream unreachable: ${asError(error).name}`);
      sendJsonError(response, 502, 'server_error', 'Upstream chat completions endpoint is unreachable');
      return;
    }

    if (!upstream.ok) {
      clearTimeout(timer);
      const detail = sanitizeErrorDetail(await upstream.text().catch(() => ''));
      options.debug?.(`upstream error status=${upstream.status}`);
      sendJsonError(
        response,
        upstream.status,
        'server_error',
        detail || `Upstream chat completions returned HTTP ${upstream.status}`,
      );
      return;
    }

    try {
      if (responsesRequest.stream === false) {
        const finalResponse = await consumeUpstreamStream(upstream, () => {}, controller.signal);
        clearTimeout(timer);
        sendJson(response, 200, finalResponse);
        return;
      }

      response.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      const sendEvent = (event: ResponsesStreamEvent | { type: 'error'; error: { message: string; type: string } }): void => {
        if (!response.writableEnded) response.write(`data: ${JSON.stringify(event)}\n\n`);
      };
      const finalResponse = await consumeUpstreamStream(upstream, sendEvent, controller.signal);
      clearTimeout(timer);
      // response.completed is emitted by the consumer; nothing further to write.
      void finalResponse;
      if (!response.writableEnded) response.end();
    } catch (error) {
      clearTimeout(timer);
      const message = asError(error).name === 'AbortError'
        ? 'Upstream chat completions timed out'
        : 'Upstream stream ended unexpectedly';
      options.debug?.(`stream failure: ${message}`);
      if (!response.headersSent) {
        sendJsonError(response, 502, 'server_error', message);
      } else if (!response.writableEnded) {
        response.write(`data: ${JSON.stringify({
          type: 'error',
          error: { message, type: 'server_error' },
        })}\n\n`);
        response.end();
      }
    }
  }

  async #handleModels(response: ServerResponse, options: ResponsesCompatProxyStartOptions): Promise<void> {
    const apiKey = await options.getApiKey().catch(() => null);
    try {
      const upstream = await globalThis.fetch(`${options.targetBaseUrl}/models`, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
      });
      if (upstream.ok) {
        const body = await upstream.text();
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        response.end(body);
        return;
      }
    } catch {
      // fall through to synthesis
    }
    const model = options.model ?? 'default';
    sendJson(response, 200, {
      object: 'list',
      data: [{ id: model, object: 'model', owned_by: 'noobi-compat-proxy' }],
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Request translation                                                        */
/* -------------------------------------------------------------------------- */

function translateRequest(
  request: ResponsesRequest,
  modelOverride: string | null,
): ChatCompletionRequest | null {
  const model = modelOverride ?? (typeof request.model === 'string' && request.model ? request.model : null);
  if (!model) return null;
  const messages = buildChatMessages(request.instructions, request.input);
  const tools = buildChatTools(request.tools);
  const chat: ChatCompletionRequest = {
    model,
    messages,
    stream: true,
  };
  const effort = chatReasoningEffort(model, request.reasoning?.effort);
  if (effort) chat.reasoning_effort = effort;
  if (typeof request.temperature === 'number') chat.temperature = request.temperature;
  if (typeof request.top_p === 'number') chat.top_p = request.top_p;
  if (typeof request.max_output_tokens === 'number') chat.max_tokens = request.max_output_tokens;
  if (tools && tools.length > 0) {
    chat.tools = tools;
    chat.tool_choice = translateToolChoice(request.tool_choice);
  }
  return chat;
}

function buildChatMessages(
  instructions: unknown,
  input: unknown,
): ChatMessage[] {
  const messages: ChatMessage[] = [];
  if (typeof instructions === 'string' && instructions) {
    messages.push({ role: 'system', content: instructions });
  }
  if (typeof input === 'string') {
    if (input) messages.push({ role: 'user', content: input });
    return messages;
  }
  if (!Array.isArray(input)) return messages;

  for (const raw of input) {
    const item = raw as ResponsesInputItem & Record<string, unknown>;
    if (item.type === 'function_call') {
      const callId = readString(item.call_id) ?? `call_${randomUUID()}`;
      const name = readString(item.name);
      if (!name) continue;
      const toolCall = {
        id: callId,
        type: 'function' as const,
        function: { name, arguments: readString(item.arguments) ?? '' },
      };
      const last = messages[messages.length - 1];
      // Consecutive function_call items form one assistant turn with N tool calls.
      if (last?.role === 'assistant' && last.tool_calls) last.tool_calls.push(toolCall);
      else messages.push({ role: 'assistant', content: null, tool_calls: [toolCall] });
      continue;
    }
    if (item.type === 'function_call_output') {
      messages.push({
        role: 'tool',
        tool_call_id: readString(item.call_id) ?? `call_${randomUUID()}`,
        content: readString(item.output) ?? '',
      });
      continue;
    }
    // Message items (typed or role-only) and unknown typed items with a role.
    const role = readString(item.role);
    if (role === 'user' || role === 'assistant' || role === 'system' || role === 'developer') {
      const text = extractText(item.content);
      if (text !== null) {
        messages.push({ role: role === 'developer' ? 'system' : role, content: text });
      }
    }
    // Unknown item types without a usable role are dropped: Codex's echo of
    // unknown items must not corrupt the chat transcript.
  }
  return messages;
}

function extractText(content: unknown): string | null {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  for (const part of content) {
    const text = readString((part as { text?: unknown } | null)?.text);
    if (text !== null) parts.push(text);
  }
  return parts.join('');
}

function buildChatTools(
  tools: unknown,
): ChatCompletionRequest['tools'] {
  if (!Array.isArray(tools)) return undefined;
  const result: NonNullable<ChatCompletionRequest['tools']> = [];
  for (const raw of tools) {
    const tool = raw as ResponsesFunctionTool;
    const nested = tool?.function;
    const name = readString(nested?.name) ?? readString(tool?.name);
    if (!name) continue;
    result.push({
      type: 'function',
      function: {
        name,
        description: readString(nested?.description) ?? readString(tool?.description) ?? undefined,
        parameters: (nested?.parameters ?? tool?.parameters) as Record<string, unknown> | undefined,
      },
    });
  }
  return result.length > 0 ? result : undefined;
}

function translateToolChoice(toolChoice: unknown): unknown {
  if (typeof toolChoice === 'string') return toolChoice;
  if (toolChoice && typeof toolChoice === 'object') {
    const record = toolChoice as Record<string, unknown>;
    const name = readString(record.name) ?? readString((record.function as Record<string, unknown> | undefined)?.name);
    const type = readString(record.type);
    if (name && (type === 'function' || type === 'tool' || !type)) {
      return { type: 'function', function: { name } };
    }
  }
  return 'auto';
}

/* -------------------------------------------------------------------------- */
/* Stream translation                                                         */
/* -------------------------------------------------------------------------- */

type SendEvent = (
  event: ResponsesStreamEvent | { type: 'error'; error: { message: string; type: string } },
) => void;

interface AccumulatedToolCall {
  id: string;
  name: string;
  arguments: string;
}

async function consumeUpstreamStream(
  upstream: globalThis.Response,
  sendEvent: SendEvent,
  signal: AbortSignal,
): Promise<ResponsesObject> {
  const responseId = `resp_${randomUUID()}`;
  const model = 'unknown';
  const outputItems: ResponsesOutputItem[] = [];
  let messageText = '';
  let messageOpen = false;
  let messageIndex = -1;
  const toolCalls = new Map<number, AccumulatedToolCall>();
  const toolOrder: number[] = [];
  let usage: ResponsesUsage | undefined;
  let finishReason: string | null = null;
  let upstreamModel = model;

  const openMessageItem = (): void => {
    if (messageOpen) return;
    messageOpen = true;
    messageIndex = outputItems.length;
    const item: ResponsesOutputItem = {
      type: 'message',
      id: `msg_${randomUUID()}`,
      status: 'in_progress',
      role: 'assistant',
      content: [],
    };
    outputItems.push(item);
    sendEvent({ type: 'response.output_item.added', output_index: messageIndex, item: { ...item } });
  };

  const openToolItem = (index: number, call: AccumulatedToolCall): void => {
    const item: ResponsesOutputItem = {
      type: 'function_call',
      id: `fc_${randomUUID()}`,
      status: 'in_progress',
      call_id: call.id,
      name: call.name,
      arguments: '',
    };
    const outputIndex = outputItems.length;
    outputItems.push(item);
    (call as AccumulatedToolCall & { outputIndex?: number }).outputIndex = outputIndex;
    sendEvent({ type: 'response.output_item.added', output_index: outputIndex, item: { ...item } });
    void index;
  };

  sendEvent({
    type: 'response.created',
    response: {
      id: responseId,
      object: 'response',
      status: 'in_progress',
      model,
      output: [],
    },
  });

  const onChunk = (chunk: ChatCompletionChunk): void => {
    if (chunk.model) upstreamModel = chunk.model;
    if (chunk.usage) {
      usage = {
        input_tokens: chunk.usage.prompt_tokens ?? 0,
        output_tokens: chunk.usage.completion_tokens ?? 0,
        total_tokens: chunk.usage.total_tokens ?? 0,
      };
    }
    for (const choice of chunk.choices ?? []) {
      if (choice.finish_reason) finishReason = choice.finish_reason;
      const delta = choice.delta;
      if (!delta) continue;
      if (typeof delta.content === 'string' && delta.content) {
        openMessageItem();
        messageText += delta.content;
        sendEvent({
          type: 'response.output_text.delta',
          item_id: (outputItems[messageIndex] as { id: string }).id,
          output_index: messageIndex,
          content_index: 0,
          delta: delta.content,
        });
      }
      for (const toolDelta of delta.tool_calls ?? []) {
        const key = toolDelta.index ?? 0;
        let call = toolCalls.get(key);
        if (!call) {
          call = {
            id: readString(toolDelta.id) ?? `call_${randomUUID()}`,
            name: readString(toolDelta.function?.name) ?? '',
            arguments: '',
          };
          toolCalls.set(key, call);
          toolOrder.push(key);
          openToolItem(key, call);
        } else {
          const id = readString(toolDelta.id);
          if (id && call.id.startsWith('call_')) call.id = id;
          const name = readString(toolDelta.function?.name);
          if (name) call.name = name;
        }
        const fragment = readString(toolDelta.function?.arguments) ?? '';
        if (fragment) {
          call.arguments += fragment;
          const outputIndex = (call as AccumulatedToolCall & { outputIndex?: number }).outputIndex ?? 0;
          sendEvent({
            type: 'response.function_call_arguments.delta',
            item_id: (outputItems[outputIndex] as { id: string }).id,
            output_index: outputIndex,
            delta: fragment,
          });
        }
      }
    }
  };

  await pumpChatSse(upstream, onChunk, signal);

  // Finalize items in stream order.
  if (messageOpen) {
    const item = outputItems[messageIndex] as Extract<ResponsesOutputItem, { type: 'message' }>;
    item.status = 'completed';
    item.content = [{ type: 'output_text', text: messageText, annotations: [] }];
    sendEvent({ type: 'response.output_item.done', output_index: messageIndex, item: { ...item, content: [...item.content] } });
  }
  for (const key of toolOrder) {
    const call = toolCalls.get(key)!;
    const outputIndex = (call as AccumulatedToolCall & { outputIndex?: number }).outputIndex ?? 0;
    const item = outputItems[outputIndex] as Extract<ResponsesOutputItem, { type: 'function_call' }>;
    item.status = 'completed';
    item.arguments = call.arguments;
    if (!item.name && call.name) item.name = call.name;
    sendEvent({ type: 'response.output_item.done', output_index: outputIndex, item: { ...item } });
  }

  const status: ResponsesObject['status'] = finishReason === 'length' ? 'incomplete' : 'completed';
  const finalResponse: ResponsesObject = {
    id: responseId,
    object: 'response',
    status,
    model: upstreamModel,
    output: outputItems,
  };
  if (usage) finalResponse.usage = usage;
  sendEvent({ type: 'response.completed', response: finalResponse });
  return finalResponse;
}

async function pumpChatSse(
  upstream: globalThis.Response,
  onChunk: (chunk: ChatCompletionChunk) => void,
  signal: AbortSignal,
): Promise<void> {
  const body = upstream.body;
  if (!body) {
    const text = await upstream.text();
    // Tolerate a non-SSE JSON response from upstreams that ignore stream:true.
    const parsed = JSON.parse(text) as ChatCompletionChunk;
    onChunk(parsed);
    return;
  }
  const decoder = new TextDecoder();
  let buffer = '';
  const reader = body.getReader();
  try {
    while (true) {
      if (signal.aborted) throw abortError();
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let newlineIndex = buffer.indexOf('\n');
      while (newlineIndex >= 0) {
        const line = buffer.slice(0, newlineIndex).replace(/\r$/u, '');
        buffer = buffer.slice(newlineIndex + 1);
        const payload = readSseDataLine(line);
        if (payload !== null && payload !== '[DONE]') {
          try {
            onChunk(JSON.parse(payload) as ChatCompletionChunk);
          } catch {
            // Skip malformed upstream chunks rather than killing the stream.
          }
        }
        newlineIndex = buffer.indexOf('\n');
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function readSseDataLine(line: string): string | null {
  if (!line.startsWith('data:')) return null;
  return line.slice('data:'.length).trim();
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function normalizeTargetBaseUrl(value: string): string {
  const trimmed = value.trim().replace(/\/+$/u, '');
  if (!/^https?:\/\/[^/]+/u.test(trimmed)) throw new Error('targetBaseUrl must be an absolute http(s) URL');
  return trimmed;
}

async function readBody(request: IncomingMessage, limit: number): Promise<string> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of request) {
    const buffer = chunk as Buffer;
    total += buffer.length;
    if (total > limit) throw new Error('Request body exceeds the proxy limit');
    chunks.push(buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload),
  });
  response.end(payload);
}

function sendJsonError(response: ServerResponse, status: number, code: string, message: string): void {
  sendJson(response, status, {
    error: {
      message: sanitizeErrorDetail(message),
      type: code === 'invalid_request_error' ? 'invalid_request_error' : 'server_error',
      code,
      param: null,
    },
  });
}

/** Strips anything key-shaped from upstream diagnostics before they leave the proxy. */
function sanitizeErrorDetail(value: string): string {
  return value
    .replace(/sk-[A-Za-z0-9_-]{8,}/gu, 'sk-[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._~-]+/giu, 'Bearer [redacted]')
    .slice(0, 2_000);
}

function readString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}

function abortError(): Error {
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}
