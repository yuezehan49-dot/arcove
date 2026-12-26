import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ChatLlmClient,
  LlmApiError,
  LlmAuthError,
  LlmRateLimitError,
  LlmTimeoutError,
} from './llmClient.js';

interface MockUpstream {
  server: Server;
  port: number;
  requests: Array<{ authorization: string | undefined; body: Record<string, unknown> }>;
}

type Responder = (
  request: IncomingMessage,
  response: ServerResponse,
  seen: { authorization: string | undefined; body: Record<string, unknown> },
) => void | Promise<void>;

async function startUpstream(responders: Responder[]): Promise<MockUpstream> {
  const requests: MockUpstream['requests'] = [];
  let index = 0;
  const server = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        // Leave body empty for malformed payloads.
      }
      const seen = { authorization: request.headers.authorization, body };
      requests.push(seen);
      const responder = responders[Math.min(index, responders.length - 1)]!;
      index += 1;
      void responder(request, response, seen);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { server, port, requests };
}

async function stopUpstream(upstream: MockUpstream | null): Promise<void> {
  if (!upstream) return;
  await new Promise<void>((resolve) => upstream.server.close(() => resolve()));
}

function sseResponse(responder: (write: (chunk: string) => void) => void) {
  return (_request: IncomingMessage, response: ServerResponse): void => {
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    responder((chunk) => response.write(chunk));
    response.end();
  };
}

const simpleCompletion = {
  id: 'cmpl-1',
  choices: [{ index: 0, message: { role: 'assistant', content: 'hi' }, finish_reason: 'stop' }],
  usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
};

describe('ChatLlmClient', () => {
  let upstream: MockUpstream | null = null;

  afterEach(async () => {
    await stopUpstream(upstream);
    upstream = null;
  });

  function client(port: number, overrides: Partial<ConstructorParameters<typeof ChatLlmClient>[0]> = {}) {
    return new ChatLlmClient({
      apiKey: 'test-secret-key-123',
      baseUrl: `http://127.0.0.1:${port}/v1`,
      defaultModel: 'test-model',
      maxRetries: 0,
      retryBaseDelayMs: 1,
      timeoutMs: 5_000,
      ...overrides,
    });
  }

  it('performs a non-streaming completion and sends the bearer key', async () => {
    upstream = await startUpstream([
      (_request, response) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(simpleCompletion));
      },
    ]);
    const result = await client(upstream.port).createChatCompletion({
      messages: [{ role: 'user', content: 'hello' }],
    });
    expect(result.message.content).toBe('hi');
    expect(result.usage?.totalTokens).toBe(4);
    expect(upstream.requests[0]!.authorization).toBe('Bearer test-secret-key-123');
    expect(upstream.requests[0]!.body.model).toBe('test-model');
  });

  it('accumulates tool_calls fragments across SSE chunks', async () => {
    upstream = await startUpstream([
      sseResponse((write) => {
        write('data: {"choices":[{"index":0,"delta":{"role":"assistant","content":"thinking "}}]}\n\n');
        write('data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_a","function":{"name":"fs_","arguments":""}}]}}]}\n\n');
        write('data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"name":"write","arguments":"{\\"pa"}}]}}]}\n\n');
        write('data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"th\\":\\"a\\"}"}}]}}]}\n\n');
        write('data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"id":"call_b","function":{"name":"shell","arguments":"{}"}}]}}]}\n\n');
        write('data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n');
        write('data: [DONE]\n\n');
      }),
    ]);
    const deltas: string[] = [];
    const result = await client(upstream.port).createChatCompletionStream(
      { messages: [{ role: 'user', content: 'go' }] },
      (delta) => {
        if (delta.text) deltas.push(delta.text);
      },
    );
    expect(deltas.join('')).toBe('thinking ');
    expect(result.finishReason).toBe('tool_calls');
    expect(result.message.toolCalls).toHaveLength(2);
    expect(result.message.toolCalls[0]).toEqual({
      id: 'call_a',
      type: 'function',
      function: { name: 'fs_write', arguments: '{"path":"a"}' },
    });
    expect(result.message.toolCalls[1]!.function.name).toBe('shell');
  });

  it('maps HTTP errors to typed errors and never leaks the key', async () => {
    upstream = await startUpstream([
      (_request, response) => {
        response.writeHead(401, { 'content-type': 'application/json' });
        response.end(JSON.stringify({
          error: { message: 'bad key test-secret-key-123 Bearer test-secret-key-123' },
        }));
      },
    ]);
    const error = await client(upstream.port)
      .createChatCompletion({ messages: [{ role: 'user', content: 'x' }] })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LlmAuthError);
    expect((error as Error).message).not.toContain('test-secret-key-123');
    expect((error as Error).message).toContain('[redacted]');
  });

  it('maps 429 to LlmRateLimitError after retries and 500 to retryable LlmApiError', async () => {
    upstream = await startUpstream([
      (_request, response) => {
        response.writeHead(429);
        response.end('slow down');
      },
    ]);
    const rateLimited = await client(upstream.port, { maxRetries: 2 })
      .createChatCompletion({ messages: [{ role: 'user', content: 'x' }] })
      .catch((caught: unknown) => caught);
    expect(rateLimited).toBeInstanceOf(LlmRateLimitError);
    expect(upstream.requests.length).toBe(3);

    await stopUpstream(upstream);
    upstream = await startUpstream([
      (_request, response) => {
        response.writeHead(500);
        response.end('boom');
      },
      (_request, response) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify(simpleCompletion));
      },
    ]);
    const recovered = await client(upstream.port, { maxRetries: 1 })
      .createChatCompletion({ messages: [{ role: 'user', content: 'x' }] });
    expect(recovered.message.content).toBe('hi');
  });

  it('times out slow upstreams with LlmTimeoutError', async () => {
    upstream = await startUpstream([
      () => {
        // Never respond; the client timeout must fire first.
      },
    ]);
    const error = await client(upstream.port, { timeoutMs: 50 })
      .createChatCompletion({ messages: [{ role: 'user', content: 'x' }] })
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(LlmTimeoutError);
  });

  it('deduplicates repeated or cumulatively expanded function.name across SSE chunks', async () => {
    upstream = await startUpstream([
      sseResponse((write) => {
        // Call 0: gateway repeats the full function.name on every parameter chunk.
        write('data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_rep","function":{"name":"fs_write","arguments":"{\\"path\\":\\"a.txt\\","}}]}}]}\n\n');
        write('data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"name":"fs_write","arguments":"\\"content\\":\\"ok\\"}"}}]}}]}\n\n');
        // Call 1: gateway sends cumulative prefix expansion ("noobi_" -> "noobi_asset_plan").
        write('data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"id":"call_pref","function":{"name":"noobi_","arguments":"{}"}}]}}]}\n\n');
        write('data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"function":{"name":"noobi_asset_plan","arguments":""}}]},"finish_reason":"tool_calls"}]}\n\n');
        write('data: [DONE]\n\n');
      }),
    ]);
    const result = await client(upstream.port).createChatCompletionStream({
      messages: [{ role: 'user', content: 'write and plan' }],
    });
    expect(result.message.toolCalls).toEqual([
      {
        id: 'call_rep',
        type: 'function',
        function: { name: 'fs_write', arguments: '{"path":"a.txt","content":"ok"}' },
      },
      {
        id: 'call_pref',
        type: 'function',
        function: { name: 'noobi_asset_plan', arguments: '{}' },
      },
    ]);
  });

  it('flushes trailing SSE data line when upstream closes without a final newline', async () => {
    upstream = await startUpstream([
      sseResponse((write) => {
        write('data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_tail","function":{"name":"fs_","arguments":"{\\"path\\":"}}]}}]}\n');
        // Deliberately omit trailing \n on the final frame.
        write('data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"name":"read","arguments":"\\"README.md\\"}"}}]},"finish_reason":"tool_calls"}]}');
      }),
    ]);
    const result = await client(upstream.port).createChatCompletionStream({
      messages: [{ role: 'user', content: 'read file' }],
    });
    expect(result.finishReason).toBe('tool_calls');
    expect(result.message.toolCalls).toEqual([
      {
        id: 'call_tail',
        type: 'function',
        function: { name: 'fs_read', arguments: '{"path":"README.md"}' },
      },
    ]);
  });

  it('captures reasoning_content in both streaming SSE and non-streaming completions', async () => {
    upstream = await startUpstream([
      sseResponse((write) => {
        write('data: {"choices":[{"index":0,"delta":{"reasoning_content":"First check "}}]}\n\n');
        write('data: {"choices":[{"index":0,"delta":{"reasoning_content":"workspace.","tool_calls":[{"index":0,"id":"c1","function":{"name":"fs_list","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}\n\n');
        write('data: [DONE]\n\n');
      }),
      (_request, response) => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({
          id: 'cmpl-r2',
          choices: [{
            index: 0,
            message: {
              role: 'assistant',
              reasoning_content: 'Non-stream thought.',
              content: 'All done',
            },
            finish_reason: 'stop',
          }],
        }));
      },
    ]);

    const streamed = await client(upstream.port).createChatCompletionStream({
      messages: [{ role: 'user', content: 'list' }],
    });
    expect(streamed.message.reasoning_content).toBe('First check workspace.');
    expect(streamed.message.toolCalls[0]!.function.name).toBe('fs_list');

    const nonStreamed = await client(upstream.port).createChatCompletion({
      messages: [{ role: 'user', content: 'finish' }],
    });
    expect(nonStreamed.message.reasoning_content).toBe('Non-stream thought.');
    expect(nonStreamed.message.content).toBe('All done');
  });
});
