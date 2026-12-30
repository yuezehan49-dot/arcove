/**
 * Minimal OpenAI-compatible Chat Completions client over global fetch.
 * No new dependencies: SSE streaming, tool_calls fragment accumulation,
 * bounded typed errors, timeout and small retry policy.
 * The API key only ever appears in the Authorization header.
 */

export interface ChatToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  reasoning_content?: string;
  tool_calls?: ChatToolCall[];
  tool_call_id?: string;
}

export interface ChatCompletionTool {
  type: 'function';
  function: { name: string; description: string; parameters: JsonValue };
}

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

export interface ChatCompletionRequest {
  model?: string;
  reasoning_effort?: string;
  messages: ChatMessage[];
  tools?: ChatCompletionTool[];
  temperature?: number;
}

export interface ChatCompletionUsage {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
}

export interface ChatCompletionResult {
  message: {
    role: 'assistant';
    content: string | null;
    reasoning_content?: string;
    toolCalls: ChatToolCall[];
  };
  finishReason: string | null;
  usage?: ChatCompletionUsage;
  raw: unknown;
}

export interface StreamDelta {
  text?: string;
}

export interface CallOptions {
  signal?: AbortSignal;
}

/** Narrow seam so the runtime can be tested with a scripted fake client. */
export interface ChatCompletionClient {
  createChatCompletion(request: ChatCompletionRequest, options?: CallOptions): Promise<ChatCompletionResult>;
  createChatCompletionStream(
    request: ChatCompletionRequest,
    onDelta?: (delta: StreamDelta) => void,
    options?: CallOptions,
  ): Promise<ChatCompletionResult>;
}

export class LlmError extends Error {
  readonly status: number | null;
  readonly retryable: boolean;

  constructor(message: string, options: { status?: number | null; retryable?: boolean } = {}) {
    super(message);
    this.name = new.target.name;
    this.status = options.status ?? null;
    this.retryable = options.retryable ?? false;
  }
}

export class LlmAuthError extends LlmError {}
export class LlmRateLimitError extends LlmError {}
export class LlmTimeoutError extends LlmError {}
/** Caller-side abort (turn interrupt); deliberately not retryable. */
export class LlmAbortedError extends LlmError {}
export class LlmApiError extends LlmError {}

export interface ChatLlmClientOptions {
  apiKey: string;
  /** Provider base URL, e.g. https://api.deepseek.com/v1 (chat/completions is appended). */
  baseUrl: string;
  defaultModel: string;
  timeoutMs?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  fetchImpl?: typeof fetch;
}

const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_BASE_DELAY_MS = 250;
const MAX_ERROR_BODY_CHARS = 600;

export class ChatLlmClient implements ChatCompletionClient {
  readonly #apiKey: string;
  readonly #url: string;
  readonly #defaultModel: string;
  readonly #timeoutMs: number;
  readonly #maxRetries: number;
  readonly #retryBaseDelayMs: number;
  readonly #fetch: typeof fetch;

  constructor(options: ChatLlmClientOptions) {
    if (!options.apiKey) throw new Error('ChatLlmClient requires an API key');
    if (!options.baseUrl) throw new Error('ChatLlmClient requires a base URL');
    this.#apiKey = options.apiKey;
    this.#url = chatCompletionsUrl(options.baseUrl);
    this.#defaultModel = options.defaultModel;
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.#maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.#retryBaseDelayMs = options.retryBaseDelayMs ?? DEFAULT_RETRY_BASE_DELAY_MS;
    this.#fetch = options.fetchImpl ?? globalThis.fetch;
  }

  async createChatCompletion(request: ChatCompletionRequest, options: CallOptions = {}): Promise<ChatCompletionResult> {
    return this.#withRetry(() => this.#requestOnce(request, options.signal, false));
  }

  async createChatCompletionStream(
    request: ChatCompletionRequest,
    onDelta?: (delta: StreamDelta) => void,
    options: CallOptions = {},
  ): Promise<ChatCompletionResult> {
    return this.#withRetry(() => this.#requestOnce(request, options.signal, true, onDelta));
  }

  async #withRetry<T>(operation: () => Promise<T>): Promise<T> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.#maxRetries; attempt += 1) {
      try {
        return await operation();
      } catch (error) {
        lastError = error;
        const retryable = error instanceof LlmError && error.retryable;
        if (!retryable || attempt === this.#maxRetries) throw error;
        await delay(this.#retryBaseDelayMs * 3 ** attempt);
      }
    }
    throw lastError instanceof Error ? lastError : new LlmError(String(lastError));
  }

  /** Redacts the configured key plus generic credential shapes from any text. */
  #redact(value: string): string {
    return sanitizeText(value.split(this.#apiKey).join('[redacted]'));
  }

  async #requestOnce(
    request: ChatCompletionRequest,
    callerSignal: AbortSignal | undefined,
    stream: boolean,
    onDelta?: (delta: StreamDelta) => void,
  ): Promise<ChatCompletionResult> {
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(new Error('timeout')), this.#timeoutMs);
    timer.unref();
    const signal = callerSignal
      ? AbortSignal.any([callerSignal, timeoutController.signal])
      : timeoutController.signal;

    let response: Response;
    try {
      response = await this.#fetch(this.#url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${this.#apiKey}`,
        },
        body: JSON.stringify({
          model: request.model ?? this.#defaultModel,
          ...(request.reasoning_effort ? { reasoning_effort: request.reasoning_effort } : {}),
          messages: request.messages,
          ...(request.tools?.length ? { tools: request.tools } : {}),
          ...(request.temperature === undefined ? {} : { temperature: request.temperature }),
          ...(stream ? { stream: true } : {}),
        }),
        signal,
      });
    } catch (error) {
      if (callerSignal?.aborted) throw new LlmAbortedError('LLM request aborted by caller');
      if (timeoutController.signal.aborted) {
        throw new LlmTimeoutError(`LLM request timed out after ${this.#timeoutMs}ms`);
      }
      throw new LlmApiError(
        `LLM request failed: ${this.#redact(asError(error).message)}`,
        { retryable: true },
      );
    } finally {
      clearTimeout(timer);
    }

    if (!response.ok) {
      throw await httpError(response, this.#apiKey);
    }

    if (!stream) {
      const payload = await response.json();
      return normalizeCompletion(payload);
    }
    return consumeEventStream(response, onDelta);
  }
}

function chatCompletionsUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/u, '');
  return /\/chat\/completions$/u.test(trimmed) ? trimmed : `${trimmed}/chat/completions`;
}

async function httpError(response: Response, apiKey: string): Promise<LlmError> {
  const body = await response.text().catch(() => '');
  const excerpt = sanitizeText(body.split(apiKey).join('[redacted]')).slice(0, MAX_ERROR_BODY_CHARS);
  const message = `LLM API error ${response.status}: ${excerpt || response.statusText}`;
  if (response.status === 401 || response.status === 403) {
    return new LlmAuthError(message, { status: response.status });
  }
  if (response.status === 429) {
    return new LlmRateLimitError(message, { status: response.status, retryable: true });
  }
  return new LlmApiError(message, {
    status: response.status,
    retryable: response.status >= 500,
  });
}

async function consumeEventStream(
  response: Response,
  onDelta?: (delta: StreamDelta) => void,
): Promise<ChatCompletionResult> {
  const body = response.body;
  if (!body) throw new LlmApiError('LLM stream response had no body');
  const decoder = new TextDecoder();
  const toolCalls = new Map<number, { id: string; name: string; arguments: string }>();
  let content = '';
  let reasoningContent = '';
  let hasReasoningContent = false;
  let finishReason: string | null = null;
  let usage: ChatCompletionUsage | undefined;
  let rawLast: unknown = null;
  let buffer = '';

  const processLine = (rawLine: string): void => {
    const trimmed = rawLine.replace(/\r$/u, '').trim();
    if (!trimmed.startsWith('data:')) return;
    const data = trimmed.slice('data:'.length).trim();
    if (!data || data === '[DONE]') return;
    let payload: unknown;
    try {
      payload = JSON.parse(data);
    } catch {
      return;
    }
    rawLast = payload;
    const record = asRecord(payload);
    const choice = asRecord(asArray(record?.choices)[0]);
    const delta = asRecord(choice?.delta);
    const reasoningDelta = readString(delta?.reasoning_content);
    if (reasoningDelta !== null) {
      hasReasoningContent = true;
      reasoningContent += reasoningDelta;
    }
    const text = readString(delta?.content);
    if (text) {
      content += text;
      onDelta?.({ text });
    }
    for (const fragment of asArray(delta?.tool_calls)) {
      const entry = asRecord(fragment);
      const index = typeof entry?.index === 'number' ? entry.index : 0;
      const current = toolCalls.get(index) ?? { id: '', name: '', arguments: '' };
      const id = readString(entry?.id);
      if (id) current.id = id;
      const fn = asRecord(entry?.function);
      const name = readString(fn?.name);
      if (name) current.name = mergeStreamedToolName(current.name, name);
      const args = readString(fn?.arguments);
      if (args) current.arguments += args;
      toolCalls.set(index, current);
    }
    const reason = readString(choice?.finish_reason);
    if (reason) finishReason = reason;
    const usageRecord = asRecord(record?.usage);
    if (usageRecord) {
      usage = {
        promptTokens: readNumber(usageRecord.prompt_tokens),
        completionTokens: readNumber(usageRecord.completion_tokens),
        totalTokens: readNumber(usageRecord.total_tokens),
      };
    }
  };

  const reader = body.getReader();
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    let newlineIndex = buffer.indexOf('\n');
    while (newlineIndex >= 0) {
      const line = buffer.slice(0, newlineIndex);
      buffer = buffer.slice(newlineIndex + 1);
      newlineIndex = buffer.indexOf('\n');
      processLine(line);
    }
  }
  buffer += decoder.decode();
  if (buffer.length > 0) {
    for (const tailLine of buffer.split('\n')) {
      processLine(tailLine);
    }
    buffer = '';
  }

  const calls: ChatToolCall[] = [...toolCalls.entries()]
    .sort((left, right) => left[0] - right[0])
    .map(([index, call]) => ({
      id: call.id || `call_${index}`,
      type: 'function' as const,
      function: { name: call.name, arguments: call.arguments },
    }))
    .filter((call) => call.function.name.length > 0);

  return {
    message: {
      role: 'assistant',
      content: content || null,
      ...(hasReasoningContent ? { reasoning_content: reasoningContent } : {}),
      toolCalls: calls,
    },
    finishReason,
    usage,
    raw: rawLast,
  };
}

function normalizeCompletion(payload: unknown): ChatCompletionResult {
  const record = asRecord(payload);
  const choice = asRecord(asArray(record?.choices)[0]);
  const message = asRecord(choice?.message);
  const content = readString(message?.content);
  const reasoningContent = readString(message?.reasoning_content);
  const calls: ChatToolCall[] = asArray(message?.tool_calls).flatMap((entry) => {
    const call = asRecord(entry);
    const fn = asRecord(call?.function);
    const name = readString(fn?.name);
    if (!name) return [];
    const rawArguments = fn?.arguments;
    const argumentsText = typeof rawArguments === 'string'
      ? rawArguments
      : rawArguments === undefined || rawArguments === null
        ? '{}'
        : safeJson(rawArguments);
    return [{
      id: readString(call?.id) ?? `call_${calls.length}`,
      type: 'function' as const,
      function: { name, arguments: argumentsText },
    }];
  });
  const usageRecord = asRecord(record?.usage);
  return {
    message: {
      role: 'assistant',
      content: content || null,
      ...(reasoningContent !== null ? { reasoning_content: reasoningContent } : {}),
      toolCalls: calls,
    },
    finishReason: readString(choice?.finish_reason),
    usage: usageRecord
      ? {
        promptTokens: readNumber(usageRecord.prompt_tokens),
        completionTokens: readNumber(usageRecord.completion_tokens),
        totalTokens: readNumber(usageRecord.total_tokens),
      }
      : undefined,
    raw: payload,
  };
}

/**
 * Accumulates streamed `tool_calls[].function.name` safely across both standard
 * OpenAI fragment streams (`"fs_"` + `"write"`) and gateways that repeat or
 * cumulatively expand the tool name on every parameter delta chunk.
 */
function mergeStreamedToolName(current: string, incoming: string): string {
  if (!current) return incoming;
  if (current === incoming) return current;
  if (incoming.startsWith(current)) return incoming;
  return current + incoming;
}

/** Never leak credentials that an upstream might echo back in an error body. */
function sanitizeText(value: string): string {
  return value
    .replace(/sk-[A-Za-z0-9_-]{8,}/gu, 'sk-[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._~-]+/giu, 'Bearer [redacted]');
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return '{}';
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    timer.unref();
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function readString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function readNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asError(value: unknown): Error {
  return value instanceof Error ? value : new Error(String(value));
}
