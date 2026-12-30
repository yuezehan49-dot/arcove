import { createServer, type Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LlmProviderSetting, RuntimeStatus } from '../shared/contracts.js';
import type { JsonValue } from './agentRuntime.js';
import { ModelProxyBootstrap } from './modelProxyBootstrap.js';

const secret = 'upstream-secret-not-an-sk-token';
const initialToken = process.env.NOOBI_LLM_PROXY_TOKEN;
const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
  if (initialToken === undefined) delete process.env.NOOBI_LLM_PROXY_TOKEN;
  else process.env.NOOBI_LLM_PROXY_TOKEN = initialToken;
});

function fixture() {
  const provider: LlmProviderSetting = {
    id: 'example', name: 'Example', baseUrl: 'https://example.test/v1', model: 'example-1',
    enabled: true, hasApiKey: true, createdAt: '', updatedAt: '',
  };
  const settings = {
    list: vi.fn(() => [provider]),
    requireApiKey: vi.fn((_id: string, _baseUrl: string) => secret),
  };
  const config = {
    model: null as JsonValue,
    model_provider: null as JsonValue,
    model_providers: {} as Record<string, JsonValue>,
  };
  const runtime = {
    readConfig: vi.fn(async () => structuredClone(config)),
    writeConfigValue: vi.fn(async (path: string, value: JsonValue) => {
      if (path === 'model_provider') config.model_provider = value;
      else if (path === 'model') config.model = value;
      else if (path === 'model_providers.noobi_api') {
        if (value === null) delete config.model_providers.noobi_api;
        else config.model_providers.noobi_api = value;
      } else throw new Error('Unexpected config write');
    }),
    refresh: vi.fn(async () => ({} as RuntimeStatus)),
    stop: vi.fn(async () => undefined),
    start: vi.fn(async () => ({} as RuntimeStatus)),
  };
  const bootstrap = new ModelProxyBootstrap(settings, runtime);
  cleanups.push(() => bootstrap.stop());
  async function start() {
    const status = await bootstrap.startFromSettings();
    if (status.state !== 'running') throw new Error('Expected a running proxy');
    return `http://127.0.0.1:${status.port}/v1`;
  }
  return { provider, settings, runtime, config, bootstrap, start };
}

async function upstream(server: Server) {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  cleanups.push(() => new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  }));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing test address');
  return `http://127.0.0.1:${address.port}/v1`;
}

function send(url: string, models = false, model = 'example-1') {
  const headers = { Authorization: `Bearer ${process.env.NOOBI_LLM_PROXY_TOKEN}` };
  if (models) return fetch(`${url}/models`, { headers });
  return fetch(`${url}/responses`, {
    method: 'POST', headers,
    body: JSON.stringify({ model, input: 'hi', stream: true }),
  });
}

describe('ModelProxyBootstrap', () => {
  it('writes the loopback Responses provider and exposes only a non-secret account and status', async () => {
    const { start, provider, runtime, bootstrap } = fixture();
    const url = await start();
    expect(runtime.writeConfigValue.mock.calls).toEqual([
      ['model_providers.noobi_api', {
        name: provider.name, base_url: url, wire_api: 'responses', env_key: 'NOOBI_LLM_PROXY_TOKEN',
      }],
      ['model_provider', 'noobi_api'],
      ['model', provider.model],
    ]);
    expect(process.env.NOOBI_LLM_PROXY_TOKEN).toBeTruthy();
    expect(process.env.NOOBI_LLM_PROXY_TOKEN).not.toBe(secret);
    expect(bootstrap.status).toMatchObject({
      state: 'running', providerId: provider.id, baseUrl: provider.baseUrl, model: provider.model,
    });
    expect(bootstrap.account?.type).toBe('noobi_api');
    expect(JSON.stringify([bootstrap.status, bootstrap.account, runtime.writeConfigValue.mock.calls])).not.toContain(secret);
    expect((await fetch(`${url}/models`)).status).toBe(401);
    await bootstrap.stop();
    expect(bootstrap.status).toEqual({ state: 'stopped' });
    expect(bootstrap.account).toBeNull();
    await expect(send(url)).rejects.toThrow();
  });

  it('switches the provider default and restores the original Codex model on disable', async () => {
    const { start, provider, bootstrap, runtime, config } = fixture();
    config.model = 'previous-codex-model';
    const first = await start();
    expect(config.model).toBe(provider.model);
    provider.model = 'second';
    const second = await start();
    expect(bootstrap.status).toMatchObject({ model: 'second' });
    expect(config.model).toBe('second');
    expect(config.model_providers.noobi_api).toMatchObject({ base_url: second });
    if (first !== second) await expect(send(first)).rejects.toThrow();
    provider.enabled = false;
    await bootstrap.startFromSettings();
    expect(config.model).toBe('previous-codex-model');
    expect(runtime.writeConfigValue.mock.calls.slice(-2)).toEqual([
      ['model_provider', null], ['model_providers.noobi_api', null],
    ]);
    expect(bootstrap.account).toBeNull();
    expect(runtime.refresh).toHaveBeenCalledTimes(1);
    expect(runtime.stop).toHaveBeenCalledTimes(2);
    expect(runtime.start).toHaveBeenCalledTimes(2);
    expect(config.model_providers).toEqual({});
    await expect(send(second)).rejects.toThrow();
  });

  it('leaves an unrelated configuration intact and clears a stale selection after a crash', async () => {
    const { settings, config, bootstrap, runtime } = fixture();
    settings.list.mockReturnValue([]);
    config.model_provider = 'other';
    config.model_providers.other = { name: 'other' };
    await bootstrap.startFromSettings();
    expect(runtime.writeConfigValue).not.toHaveBeenCalled();
    config.model_provider = 'noobi_api';
    config.model = 'stale-provider-model';
    config.model_providers.noobi_api = {};
    await bootstrap.startFromSettings();
    expect(config).toEqual({ model: null, model_provider: null, model_providers: { other: { name: 'other' } } });
  });

  it('drops cached ChatGPT threads when enabling a provider after startup', async () => {
    const { provider, runtime, bootstrap, start } = fixture();
    provider.enabled = false;
    await bootstrap.startFromSettings();
    expect(runtime.stop).not.toHaveBeenCalled();
    provider.enabled = true;
    await start();
    expect(runtime.stop).toHaveBeenCalledOnce();
    expect(runtime.start).toHaveBeenCalledOnce();
    expect(runtime.stop.mock.invocationCallOrder[0]).toBeLessThan(runtime.start.mock.invocationCallOrder[0]!);
    expect(bootstrap.account?.type).toBe('noobi_api');
  });

  it('fails before activation on a missing or undecryptable key and suppresses arbitrary error text', async () => {
    const { settings, bootstrap, runtime } = fixture();
    settings.requireApiKey.mockReturnValueOnce('');
    await expect(bootstrap.startFromSettings()).rejects.toThrow(/API Key/);
    settings.requireApiKey.mockImplementationOnce(() => { throw new Error(secret); });
    await expect(bootstrap.startFromSettings()).rejects.toThrow(/API Key/);
    expect(runtime.writeConfigValue).not.toHaveBeenCalled();
    expect(bootstrap.status.state).toBe('error');
    expect(JSON.stringify(bootstrap.status)).not.toContain(secret);
    expect(bootstrap.account).toBeNull();
    await bootstrap.startFromSettings();
    expect(bootstrap.status.state).toBe('running');
  });

  it('forwards both the default and per-project model with rotated credentials and SSE', async () => {
    const { provider, settings, start } = fixture();
    const requests: Array<{ auth: string | undefined; model: string }> = [];
    provider.baseUrl = await upstream(createServer(async (req, res) => {
      let body = '';
      for await (const chunk of req) body += chunk;
      requests.push({ auth: req.headers.authorization, model: JSON.parse(body).model });
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end('data: {"choices":[{"delta":{"content":"OK"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
    }));
    const url = await start();
    const response = await send(url);
    expect(await response.text()).toContain('response.completed');
    settings.requireApiKey.mockReturnValue('rotated');
    expect(await (await send(url, false, 'vendor/new-model')).text()).toContain('OK');
    expect(requests).toEqual([
      { auth: `Bearer ${secret}`, model: provider.model },
      { auth: 'Bearer rotated', model: 'vendor/new-model' },
    ]);
    expect(settings.requireApiKey).toHaveBeenCalledWith(provider.id, provider.baseUrl);
  });

  it('rejects both endpoints locally if the keychain fails after startup', async () => {
    const { provider, start, settings } = fixture();
    let requests = 0;
    provider.baseUrl = await upstream(createServer((_req, res) => { requests++; res.end(); }));
    const url = await start();
    settings.requireApiKey.mockImplementation(() => { throw new Error(secret); });
    for (const models of [false, true]) {
      const response = await send(url, models);
      expect(response.status).toBe(503);
      const body = await response.text();
      expect(body).toContain('API Key');
      expect(body).not.toContain(secret);
    }
    expect(requests).toBe(0);
  });

  it('does not expose arbitrary credentials echoed in upstream error diagnostics', async () => {
    const { provider, start } = fixture();
    provider.baseUrl = await upstream(createServer((_req, res) => {
      res.writeHead(401);
      res.end(`invalid key: ${secret}`);
    }));
    const response = await send(await start());
    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain(secret);
  });

  it('rolls back a partial config write and recovers on the next save', async () => {
    const { runtime, config, bootstrap, start } = fixture();
    const apply = runtime.writeConfigValue.getMockImplementation()!;
    runtime.writeConfigValue.mockImplementationOnce(apply).mockRejectedValueOnce(new Error(secret));
    await expect(bootstrap.startFromSettings()).rejects.toThrow(/Codex/);
    expect(bootstrap.status.state).toBe('error');
    expect(JSON.stringify(bootstrap.status)).not.toContain(secret);
    expect(bootstrap.account).toBeNull();
    expect(config.model_providers).toEqual({});
    await start();
    expect(config.model_provider).toBe('noobi_api');
  });

  it('serializes concurrent restarts and shutdown', async () => {
    const { bootstrap, config } = fixture();
    await Promise.all([bootstrap.startFromSettings(), bootstrap.startFromSettings(), bootstrap.stop()]);
    expect(bootstrap.status).toEqual({ state: 'stopped' });
    expect(config).toEqual({ model: null, model_provider: null, model_providers: {} });
  });

  it('restores the catalog and removes the proxy if writing the provider model fails', async () => {
    const { runtime, config, bootstrap } = fixture();
    config.model = 'original';
    const apply = runtime.writeConfigValue.getMockImplementation()!;
    runtime.writeConfigValue.mockImplementationOnce(apply).mockImplementationOnce(apply)
      .mockRejectedValueOnce(new Error(secret));
    await expect(bootstrap.startFromSettings()).rejects.toThrow(/Codex/);
    expect(config).toEqual({ model: 'original', model_provider: null, model_providers: {} });
    expect(bootstrap.account).toBeNull();
    expect(JSON.stringify(bootstrap.status)).not.toContain(secret);
  });
});
