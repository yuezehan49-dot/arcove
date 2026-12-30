import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';

import { ResponsesCompatProxy } from './responsesCompatProxy.js';
import type { ChatCompletionRequest } from './responsesWire.js';

interface UpstreamCapture {
  headers: Record<string, string | string[] | undefined>;
  body: ChatCompletionRequest;
}

interface Upstream {
  baseUrl: string;
  captures: UpstreamCapture[];
  close(): Promise<void>;
}

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

async function startUpstream(
  respond: (response: ServerResponse, capture: UpstreamCapture) => void,
): Promise<Upstream> {
  const captures: UpstreamCapture[] = [];
  const server: Server = createServer((request, response) => {
    if (request.method !== 'POST') {
      response.writeHead(404, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: { message: 'not found' } }));
      return;
    }
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      const capture: UpstreamCapture = {
        headers: request.headers,
        body: JSON.parse(Buffer.concat(chunks).toString('utf8')) as ChatCompletionRequest,
      };
      captures.push(capture);
      respond(response, capture);
    });
  });
  await new Promise<void>((resolve) => server.listen({ host: '127.0.0.1', port: 0 }, resolve));
  const port = (server.address() as AddressInfo).port;
  const upstream: Upstream = {
    baseUrl: `http://127.0.0.1:${port}/v1`,
    captures,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeIdleConnections();
      }),
  };
  cleanups.push(upstream.close);
  return upstream;
}

function sseBody(chunks: Array<Record<string, unknown> | '[DONE]'>): string {
  return chunks
    .map((chunk) => `data: ${chunk === '[DONE]' ? chunk : JSON.stringify(chunk)}\n\n`)
    .join('');
}

function writeSse(response: ServerResponse, chunks: Array<Record<string, unknown> | '[DONE]'>): void {
  response.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
  });
  response.end(sseBody(chunks));
}

async function collectSse(response: globalThis.Response): Promise<Array<Record<string, unknown>>> {
  const text = await response.text();
  return text
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => JSON.parse(line.slice('data:'.length).trim()) as Record<string, unknown>);
}

const API_KEY = 'sk-test-secret-key-1234567890';

const LOCAL_TOKEN = 'translator-test-token';
const AUTH = { Authorization: `Bearer ${LOCAL_TOKEN}` };

async function startProxy(upstream: Upstream, modelOverride: string | null = null): Promise<ResponsesCompatProxy> {
  const proxy = new ResponsesCompatProxy();
  await proxy.start({
    localToken: LOCAL_TOKEN,
    targetBaseUrl: upstream.baseUrl,
    getApiKey: async () => API_KEY,
    model: modelOverride,
  });
  cleanups.push(() => proxy.stop());
  return proxy;
}

describe('responses compat proxy', () => {
  it('maps Responses effort to Chat Completions only for matching GPT models', async () => {
    const upstream = await startUpstream((response) => writeSse(response, [
      { choices: [{ index: 0, delta: { content: 'OK' }, finish_reason: 'stop' }] }, '[DONE]',
    ]));
    const proxy = await startProxy(upstream);
    for (const model of ['openai/gpt-6.2-astra-pro', 'mimo-v2.6-pro']) {
      const response = await fetch(`${proxy.url}/v1/responses`, {
        method: 'POST',
        headers: { ...AUTH, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, input: 'Hello', reasoning: { effort: 'low' } }),
      });
      expect(response.status).toBe(200);
      await response.text();
    }
    expect(upstream.captures[0].body.reasoning_effort).toBe('low');
    expect(upstream.captures[1].body).not.toHaveProperty('reasoning_effort');
  });

  it('rejects missing and invalid translator tokens before reading credentials or contacting upstream', async () => {
    const upstream = await startUpstream((response) => response.end());
    const proxy = new ResponsesCompatProxy();
    let reads = 0;
    await proxy.start({
      targetBaseUrl: upstream.baseUrl,
      localToken: LOCAL_TOKEN,
      getApiKey: async () => { reads += 1; return API_KEY; },
    });
    cleanups.push(() => proxy.stop());
    for (const path of ['/v1/responses', '/responses', '/v1/models', '/models']) {
      for (const headers of [{}, { Authorization: 'Bearer incorrect' }]) {
        const response = await fetch(proxy.url + path, {
          headers,
          ...(path.endsWith('/responses') ? { method: 'POST', body: '{"model":"test","input":"hello"}' } : {}),
        });
        expect(response.status).toBe(401);
        expect(await response.text()).not.toContain(LOCAL_TOKEN);
      }
    }
    expect(reads).toBe(0);
    expect(upstream.captures).toHaveLength(0);
  });

  it('translates a text-only turn into Responses SSE events with final output text', async () => {
    const upstream = await startUpstream((response) => {
      writeSse(response, [
        { id: 'chunk-1', model: 'deepseek-chat', choices: [{ index: 0, delta: { role: 'assistant', content: 'Hel' } }] },
        { id: 'chunk-1', model: 'deepseek-chat', choices: [{ index: 0, delta: { content: 'lo' } }] },
        {
          id: 'chunk-1',
          model: 'deepseek-chat',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          usage: { prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 },
        },
        '[DONE]',
      ]);
    });
    const proxy = await startProxy(upstream);

    const response = await fetch(`${proxy.url}/v1/responses`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'deepseek-chat',
        instructions: 'You are terse.',
        input: [{ type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Say hi' }] }],
      }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toContain('text/event-stream');
    const events = await collectSse(response);

    expect(events.map((event) => event.type)).toEqual([
      'response.created',
      'response.output_item.added',
      'response.output_text.delta',
      'response.output_text.delta',
      'response.output_item.done',
      'response.completed',
    ]);
    const completed = events.at(-1)! as { response: { status: string; model: string; output: Array<{ type: string; content?: Array<{ text: string }> }>; usage?: { input_tokens: number } } };
    expect(completed.response.status).toBe('completed');
    expect(completed.response.model).toBe('deepseek-chat');
    expect(completed.response.output[0]!.content![0]!.text).toBe('Hello');
    expect(completed.response.usage?.input_tokens).toBe(3);

    const capture = upstream.captures[0]!;
    expect(capture.headers.authorization).toBe(`Bearer ${API_KEY}`);
    expect(capture.body.stream).toBe(true);
    expect(capture.body.messages).toEqual([
      { role: 'system', content: 'You are terse.' },
      { role: 'user', content: 'Say hi' },
    ]);
    expect(capture.body.model).toBe('deepseek-chat');
  });

  it('round-trips streaming tool calls into function_call items and arguments deltas', async () => {
    const upstream = await startUpstream((response) => {
      writeSse(response, [
        {
          id: 'chunk-2',
          choices: [{
            index: 0,
            delta: {
              role: 'assistant',
              tool_calls: [{ index: 0, id: 'call_abc', type: 'function', function: { name: 'fs_write', arguments: '' } }],
            },
          }],
        },
        { id: 'chunk-2', choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: '{"path"' } }] } }] },
        { id: 'chunk-2', choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: ':"a.txt"}' } }] } }] },
        { id: 'chunk-2', choices: [{ index: 0, delta: {}, finish_reason: 'tool_calls' }] },
        '[DONE]',
      ]);
    });
    const proxy = await startProxy(upstream);

    const response = await fetch(`${proxy.url}/responses`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'deepseek-chat',
        input: 'Write a file',
        tools: [{ type: 'function', name: 'fs_write', description: 'Write', parameters: { type: 'object' } }],
      }),
    });
    const events = await collectSse(response);
    const types = events.map((event) => event.type);
    expect(types).toContain('response.output_item.added');
    expect(types).toContain('response.function_call_arguments.delta');
    expect(types).toContain('response.completed');

    const added = events.filter((event) => event.type === 'response.output_item.added');
    expect(added).toHaveLength(1);
    expect((added[0] as { item: { type: string; name: string; call_id: string } }).item.type).toBe('function_call');
    expect((added[0] as { item: { name: string } }).item.name).toBe('fs_write');
    expect((added[0] as { item: { call_id: string } }).item.call_id).toBe('call_abc');

    const deltas = events.filter((event) => event.type === 'response.function_call_arguments.delta') as Array<{ delta: string }>;
    expect(deltas.map((event) => event.delta).join('')).toBe('{"path":"a.txt"}');

    const completed = events.at(-1)! as { response: { output: Array<{ type: string; arguments?: string; name?: string }> } };
    expect(completed.response.output[0]!.type).toBe('function_call');
    expect(completed.response.output[0]!.arguments).toBe('{"path":"a.txt"}');

    // Tool declaration translation: flat Responses tool → chat tools envelope.
    const capture = upstream.captures[0]!;
    expect(capture.body.tools).toEqual([
      { type: 'function', function: { name: 'fs_write', description: 'Write', parameters: { type: 'object' } } },
    ]);
  });

  it('translates function_call and function_call_output history into tool messages', async () => {
    const upstream = await startUpstream((response) => {
      writeSse(response, [
        { id: 'chunk-3', choices: [{ index: 0, delta: { content: 'done' } }] },
        { id: 'chunk-3', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
        '[DONE]',
      ]);
    });
    const proxy = await startProxy(upstream);

    const response = await fetch(`${proxy.url}/v1/responses`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'deepseek-chat',
        input: [
          { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Write a.txt' }] },
          { type: 'function_call', call_id: 'call_1', name: 'fs_write', arguments: '{"path":"a.txt"}' },
          { type: 'function_call_output', call_id: 'call_1', output: 'wrote a.txt' },
        ],
      }),
    });
    expect(response.status).toBe(200);
    await collectSse(response);

    expect(upstream.captures[0]!.body.messages).toEqual([
      { role: 'user', content: 'Write a.txt' },
      {
        role: 'assistant',
        content: null,
        tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'fs_write', arguments: '{"path":"a.txt"}' } }],
      },
      { role: 'tool', tool_call_id: 'call_1', content: 'wrote a.txt' },
    ]);
  });

  it('propagates upstream error statuses without leaking the API key', async () => {
    for (const status of [401, 500]) {
      const upstream = await startUpstream((response) => {
        response.writeHead(status, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ error: { message: `upstream refused ${API_KEY}` } }));
      });
      const proxy = await startProxy(upstream);
      const response = await fetch(`${proxy.url}/v1/responses`, {
        method: 'POST',
        headers: { ...AUTH, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'deepseek-chat', input: 'hi' }),
      });
      expect(response.status).toBe(status);
      const body = await response.json() as { error: { message: string; type: string } };
      expect(body.error.message).not.toContain(API_KEY);
      expect(body.error.message).toContain('[redacted]');
      expect(body.error.type).toBe('server_error');
      await proxy.stop();
    }
  });

  it('honors the model override and synthesizes a models list when upstream is absent', async () => {
    const upstream = await startUpstream((response) => {
      writeSse(response, [
        { id: 'chunk-5', choices: [{ index: 0, delta: { content: 'ok' } }] },
        '[DONE]',
      ]);
    });
    const proxy = await startProxy(upstream, 'forced-model');

    const response = await fetch(`${proxy.url}/v1/responses`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: 'client-model', input: 'hi', stream: false }),
    });
    // stream:false still surfaces the final response object as JSON.
    expect(response.headers.get('content-type')).toContain('application/json');
    const body = await response.json() as { status: string; output: Array<{ content?: Array<{ text: string }> }> };
    expect(body.status).toBe('completed');
    expect(body.output[0]!.content![0]!.text).toBe('ok');
    expect(upstream.captures[0]!.body.model).toBe('forced-model');

    const modelsResponse = await fetch(`${proxy.url}/v1/models`, { headers: AUTH });
    expect(modelsResponse.status).toBe(200);
    const models = await modelsResponse.json() as { data: Array<{ id: string }> };
    expect(models.data[0]!.id).toBe('forced-model');
  });

  it('requires a model and rejects unknown endpoints and malformed JSON', async () => {
    const upstream = await startUpstream((response) => {
      writeSse(response, ['[DONE]']);
    });
    const proxy = await startProxy(upstream);

    const missingModel = await fetch(`${proxy.url}/v1/responses`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: 'hi' }),
    });
    expect(missingModel.status).toBe(400);

    const badJson = await fetch(`${proxy.url}/v1/responses`, {
      method: 'POST',
      headers: { ...AUTH, 'Content-Type': 'application/json' },
      body: '{oops',
    });
    expect(badJson.status).toBe(400);

    const missing = await fetch(`${proxy.url}/v1/chat/completions`, { headers: AUTH, method: 'POST', body: '{}' });
    expect(missing.status).toBe(404);
  });

  it('exposes url/port getters and cleans up on stop', async () => {
    const upstream = await startUpstream((response) => {
      writeSse(response, ['[DONE]']);
    });
    const proxy = await startProxy(upstream);
    expect(proxy.port).toBeGreaterThan(0);
    expect(proxy.url).toBe(`http://127.0.0.1:${proxy.port}`);

    await proxy.stop();
    await expect(fetch(`${proxy.url}/v1/responses`, { method: 'POST', body: '{}' })).rejects.toThrow();
  });
});
