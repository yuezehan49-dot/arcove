import { randomUUID } from 'node:crypto';
import { createServer, request, type Server } from 'node:http';
import { pipeline } from 'node:stream/promises';

import type { LlmProviderSetting, ModelProxyStatus, RuntimeAccount } from '../shared/contracts.js';
import type { CodexAppServer } from './codexAppServer.js';
import { LlmProviderError, type LlmProviderStore } from './llmProviderStore.js';
import { ResponsesCompatProxy } from './modelProxy/responsesCompatProxy.js';

const PROVIDER = 'noobi_api';
const PROVIDER_PATH = `model_providers.${PROVIDER}`;
const ENV_KEY = 'NOOBI_LLM_PROXY_TOKEN';
type Settings = Pick<LlmProviderStore, 'list' | 'requireApiKey'>;
type Runtime = Pick<CodexAppServer, 'readConfig' | 'writeConfigValue' | 'refresh' | 'stop' | 'start'>;

export class ModelProxyBootstrap {
  readonly #settings: Settings;
  readonly #runtime: Runtime;
  readonly #proxy = new ResponsesCompatProxy();
  readonly #token = randomUUID();
  #listener?: Server;
  #status: ModelProxyStatus = { state: 'stopped' };
  #initialized = false;
  #previousModel: string | null = null;
  #tail = Promise.resolve();

  constructor(settings: Settings, runtime: Runtime) {
    this.#settings = settings;
    this.#runtime = runtime;
    // Codex inherits its environment only at spawn. This local token has no upstream privileges.
    process.env[ENV_KEY] = this.#token;
  }

  get status(): ModelProxyStatus {
    return { ...this.#status };
  }

  /** The app's run gate accepts a RuntimeAccount. Never sign in or change persisted Codex auth. */
  get account(): (RuntimeAccount & { model: string }) | null {
    return this.#status.state === 'running'
      ? { type: 'noobi_api', email: null, planType: null, model: this.#status.model }
      : null;
  }

  startFromSettings(): Promise<ModelProxyStatus> {
    return this.#exclusive(async () => {
      const previous = this.#status.state;
      try {
        const provider = this.#settings.list().find((entry) => entry.enabled);
        await this.#close();
        if (!provider) {
          if (await this.#clearConfig() || previous !== 'stopped') await this.#reloadRuntime();
          return this.status;
        }
        this.#key(provider);
        const config = await this.#runtime.readConfig();
        if (config.model_provider !== PROVIDER) {
          this.#previousModel = typeof config.model === 'string' ? config.model : null;
        }
        const port = await this.#listen(provider);
        await this.#runtime.writeConfigValue(PROVIDER_PATH, {
          name: provider.name,
          base_url: `http://127.0.0.1:${port}/v1`,
          wire_api: 'responses',
          env_key: ENV_KEY,
        });
        await this.#runtime.writeConfigValue('model_provider', PROVIDER);
        await this.#runtime.writeConfigValue('model', provider.model);
        this.#status = { state: 'running', port, providerId: provider.id, baseUrl: provider.baseUrl, model: provider.model };
        await this.#reloadRuntime();
        return this.status;
      } catch (error) {
        await this.#close();
        const message = error instanceof LlmProviderError
          ? error.message
          : '无法应用模型代理配置，请检查 Codex 运行时后重新保存。';
        this.#status = { state: 'error', message };
        await this.#clearConfig().catch(() => undefined);
        await this.#runtime.refresh().catch(() => undefined);
        throw new LlmProviderError(message);
      } finally {
        this.#initialized = true;
      }
    });
  }

  async #reloadRuntime(): Promise<void> {
    // Codex 0.148 caches the previous provider URL for resumed threads, even
    // after config/value/write and refresh. Recycle the child on live switches.
    if (this.#initialized) {
      await this.#runtime.stop();
      await this.#runtime.start();
    } else {
      await this.#runtime.refresh();
    }
  }

  async stop(): Promise<void> {
    await this.#exclusive(async () => {
      if (this.#status.state === 'stopped') return;
      await this.#close();
      if (await this.#clearConfig()) await this.#runtime.refresh();
    });
  }

  async #clearConfig(): Promise<boolean> {
    const config = await this.#runtime.readConfig();
    const selected = config.model_provider === PROVIDER;
    if (selected) {
      await this.#runtime.writeConfigValue('model', this.#previousModel);
      await this.#runtime.writeConfigValue('model_provider', null);
      this.#previousModel = null;
    }
    const providers = config.model_providers;
    if (providers && typeof providers === 'object' && Object.hasOwn(providers, PROVIDER)) {
      await this.#runtime.writeConfigValue(PROVIDER_PATH, null);
    }
    return selected;
  }

  #key(provider: LlmProviderSetting): string {
    try {
      const key = this.#settings.requireApiKey(provider.id, provider.baseUrl);
      if (key) return key;
    } catch (error) {
      if (error instanceof LlmProviderError) throw error;
    }
    throw new LlmProviderError('API Key 缺失或无法解密，请重新输入。');
  }

  async #listen(provider: LlmProviderSetting): Promise<number> {
    // Private to this listener pair. Never put the translator token in the child environment.
    const localToken = randomUUID();
    await this.#proxy.start({
      localToken,
      targetBaseUrl: provider.baseUrl,
      // Codex uses the configured default unless a project sends its own ID.
      // A translator-level override would silently discard that selection.
      // Resolve synchronously before returning a Promise. The frozen /models handler
      // otherwise converts a rejected Promise to an unauthenticated upstream call.
      getApiKey: () => Promise.resolve(this.#key(provider)),
    });
    // The translator can relay arbitrary upstream error bodies. Keep them out of
    // Codex diagnostics, and require the local token on the configured endpoint.
    const server = createServer((req, res) => {
      const fail = (status: number, message: string) => {
        if (res.headersSent) return res.destroy();
        res.writeHead(status, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message, type: 'server_error' } }));
      };
      if (req.headers.authorization !== `Bearer ${this.#token}`) return fail(401, 'Invalid local proxy token');
      if (!(req.method === 'POST' && req.url === '/v1/responses')
        && !(req.method === 'GET' && req.url === '/v1/models')) return fail(404, 'Unsupported endpoint');
      try {
        this.#key(provider);
        const upstream = request(this.#proxy.url + req.url, {
          method: req.method,
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${localToken}` },
        }, (response) => {
          const code = response.statusCode ?? 502;
          if (code !== 200) {
            response.resume();
            fail(code, `模型请求失败 (HTTP ${code})，请检查 API Key、模型名和服务地址。`);
            return;
          }
          res.writeHead(200, { 'Content-Type': response.headers['content-type'] ?? 'application/json' });
          void pipeline(response, res).catch(() => res.destroy());
        });
        res.on('close', () => upstream.destroy());
        upstream.on('error', () => fail(502, '模型代理连接已中断。'));
        req.pipe(upstream);
      } catch {
        fail(503, 'API Key 缺失或无法解密，请重新输入。');
      }
    });
    this.#listener = server;
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing proxy port');
    return address.port;
  }

  async #close(): Promise<void> {
    this.#status = { state: 'stopped' };
    const server = this.#listener;
    this.#listener = undefined;
    if (server?.listening) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    }
    await this.#proxy.stop();
  }

  #exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.#tail.then(operation);
    this.#tail = pending.then(() => undefined, () => undefined);
    return pending;
  }
}
