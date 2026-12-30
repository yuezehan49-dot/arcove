import { randomUUID, webcrypto } from 'node:crypto';
import { chmod, lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import type { safeStorage } from 'electron';

import type { LlmModelList, LlmModelQuery, LlmProviderSetting, SaveLlmProviderInput } from '../shared/contracts.js';

type SecretStorage = Pick<typeof safeStorage, 'isEncryptionAvailable' | 'encryptString' | 'decryptString'>
  & Partial<Pick<typeof safeStorage, 'getSelectedStorageBackend'>>;
type StoredProvider = Omit<LlmProviderSetting, 'hasApiKey'> & { sealedApiKey: string | null };

const MAX_FILE_BYTES = 1024 * 1024;
const MAX_PROVIDERS = 64;
const ENVELOPE = 'electron-safe-storage:v1:';

// Only fixed, host-authored validation messages may cross the IPC boundary.
export class LlmProviderError extends Error {}

// Only the public wrapping key leaves the main process. The private key lives
// for this app session, independently of safeStorage's persistent encryption.
export class ProviderKeyChannel {
  #pair?: Promise<webcrypto.CryptoKeyPair>;

  async publicKey(): Promise<ArrayBuffer> {
    this.#pair ??= webcrypto.subtle.generateKey({
      name: 'RSA-OAEP', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256',
    }, false, ['wrapKey', 'unwrapKey']);
    return webcrypto.subtle.exportKey('spki', (await this.#pair).publicKey);
  }

  async open<T extends LlmModelQuery>(input: T & { keyEnvelope?: {
    wrapped: ArrayBuffer; iv: Uint8Array; ciphertext: ArrayBuffer;
  } }): Promise<T> {
    if (!input || input.apiKey !== undefined) throw new LlmProviderError('无效的密钥传输请求。');
    const { keyEnvelope, ...fields } = input;
    if (!keyEnvelope) return fields as T;
    try {
      if (!this.#pair) throw new Error();
      const { wrapped, iv, ciphertext } = keyEnvelope;
      const key = await webcrypto.subtle.unwrapKey('raw', wrapped, (await this.#pair).privateKey,
        'RSA-OAEP', 'AES-GCM', false, ['decrypt']);
      const additionalData = Buffer.from(JSON.stringify([input.id, input.baseUrl]));
      const bytes = await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData }, key, ciphertext);
      return { ...fields, apiKey: Buffer.from(bytes).toString('utf8') } as T;
    } catch {
      throw new LlmProviderError('无法读取本次输入的 API Key，请重新输入。');
    }
  }
}

export function normalizeLlmBaseUrl(input: unknown): string {
  const raw = requiredText(input, 2_048, 'Base URL');
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new LlmProviderError('请输入有效的 Base URL。');
  }
  if (!/^https?:\/\/[^/\\]/iu.test(raw) || /[\\?#\s]/u.test(raw) || url.username || url.password) {
    throw new LlmProviderError('Base URL 必须是完整地址，且不能包含凭据、查询参数或片段。');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new LlmProviderError('远程服务必须使用 HTTPS，HTTP 仅允许本机地址。');
  }
  return requiredText(url.href.replace(/\/+$/u, ''), 2_048, 'Base URL');
}

function requiredText(input: unknown, max: number, label: string): string {
  if (typeof input !== 'string' || !input.trim() || input.length > max || /[\x00-\x1f\x7f]/u.test(input)) {
    throw new LlmProviderError(`${label} 需要 1–${max} 个字符，不能包含控制字符。`);
  }
  return input.trim();
}

function parseFields(value: SaveLlmProviderInput) {
  if (!value || typeof value.enabled !== 'boolean') throw new LlmProviderError('无效的供应商配置。');
  return {
    name: requiredText(value.name, 500, '名称'),
    baseUrl: normalizeLlmBaseUrl(value.baseUrl),
    model: requiredText(value.model, 500, '模型名'),
    enabled: value.enabled,
  };
}

function validateApiKey(value: unknown): string {
  if (typeof value !== 'string' || !/^[\x21-\x7e]{1,16384}$/u.test(value)) {
    throw new LlmProviderError('API Key 无效，请检查长度、空格和换行。');
  }
  return value;
}

function parseDocument(raw: string): StoredProvider[] {
  const doc = JSON.parse(raw);
  if (doc.version !== 1 || !Array.isArray(doc.providers) || doc.providers.length > MAX_PROVIDERS) {
    throw new Error('Invalid provider document');
  }
  const ids = new Set<string>();
  let active = false;
  return doc.providers.map((item: StoredProvider) => {
    const { id, sealedApiKey, createdAt, updatedAt } = item;
    const fields = parseFields(item);
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/u.test(id) || ids.has(id)
      || (fields.enabled && active)
      || typeof createdAt !== 'string' || new Date(createdAt).toISOString() !== createdAt
      || typeof updatedAt !== 'string' || new Date(updatedAt).toISOString() !== updatedAt
      || (sealedApiKey !== null && (typeof sealedApiKey !== 'string' || !sealedApiKey.startsWith(ENVELOPE)))) {
      throw new Error('Invalid provider entry');
    }
    ids.add(id);
    active ||= fields.enabled;
    return { id, ...fields, createdAt, updatedAt, sealedApiKey };
  });
}

function summary({ sealedApiKey, ...fields }: StoredProvider): LlmProviderSetting {
  return { ...fields, hasApiKey: Boolean(sealedApiKey) };
}

// Query the gateway directly. The compatibility proxy can synthesize a list on
// failure, which would make a failed authentication look like a successful test.
async function fetchModels(baseUrl: string, key: string): Promise<LlmModelList> {
  const start = performance.now();
  const signal = AbortSignal.timeout(10_000);
  try {
    const response = await fetch(`${baseUrl}/models`, {
      headers: { Authorization: `Bearer ${key}`, Accept: 'application/json' },
      redirect: 'error',
      signal,
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new LlmProviderError(`模型列表请求失败 (HTTP ${response.status})，请检查地址、API Key 和访问权限。`);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new LlmProviderError('供应商未返回模型列表。');
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 4 * 1024 * 1024) {
        await reader.cancel();
        throw new LlmProviderError('模型列表超过 4 MiB，请手动输入模型名。');
      }
      chunks.push(value);
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))?.data;
    if (!Array.isArray(data)) throw new LlmProviderError('供应商返回的模型列表格式无效。');
    const ids = new Set<string>();
    for (const entry of data) {
      const id = typeof entry?.id === 'string' ? entry.id.trim() : '';
      if (id && id.length <= 500 && !/[\x00-\x1f\x7f]/u.test(id) && !id.includes(key)) ids.add(id);
    }
    return { models: [...ids], latencyMs: Math.round(performance.now() - start) };
  } catch (error) {
    if (error instanceof LlmProviderError) throw error;
    if (signal.aborted) throw new LlmProviderError('获取模型列表超时，请检查服务地址和网络。');
    throw new LlmProviderError('无法读取模型列表，请检查服务地址和网络，或手动输入模型名。');
  }
}

export class LlmProviderStore {
  readonly #file: string;
  readonly #storage: SecretStorage;
  #providers: StoredProvider[] | undefined;
  #tail = Promise.resolve();

  constructor(file: string, storage: SecretStorage) {
    if (!isAbsolute(file)) throw new Error('LLM provider storage path must be absolute');
    this.#file = file;
    this.#storage = storage;
  }

  async init(): Promise<void> {
    await this.#exclusive(async () => {
      await mkdir(dirname(this.#file), { recursive: true, mode: 0o700 });
      try {
        const stat = await lstat(this.#file);
        if (!stat.isFile() || stat.size > MAX_FILE_BYTES) throw new Error('Invalid storage');
        this.#providers = parseDocument(await readFile(this.#file, 'utf8'));
        await chmod(this.#file, 0o600);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          throw new LlmProviderError('无法读取 LLM 供应商配置，请检查文件或权限。');
        }
        this.#providers = [];
      }
    });
  }

  list(): LlmProviderSetting[] {
    return this.#current().map(summary);
  }

  async queryModels(input: LlmModelQuery): Promise<LlmModelList> {
    const saved = this.#current().find((entry) => entry.id === input?.id);
    const baseUrl = normalizeLlmBaseUrl(input?.baseUrl === undefined ? saved?.baseUrl : input.baseUrl);
    if (input.apiKey !== undefined && input.apiKey !== '') {
      const key = validateApiKey(input.apiKey);
      if (baseUrl.includes(key)) throw new LlmProviderError('请勿在地址中填写 API Key。');
      return fetchModels(baseUrl, key);
    }
    if (!saved?.sealedApiKey) throw new LlmProviderError('请先填写 API Key。');
    if (baseUrl !== saved.baseUrl) throw new LlmProviderError('更换 Base URL 时请重新输入 API Key。');
    return fetchModels(baseUrl, this.#open(saved));
  }

  validateProjectModel(provider: LlmProviderSetting | undefined, value: unknown): string | null {
    if (value === null || (typeof value === 'string' && !value.trim())) return null;
    const model = requiredText(value, 500, '模型名');
    if (provider && model.includes(this.requireApiKey(provider.id, provider.baseUrl))) {
      throw new LlmProviderError('请勿在模型名中填写 API Key。');
    }
    return model;
  }

  async upsert(input: SaveLlmProviderInput): Promise<LlmProviderSetting> {
    return this.#exclusive(async () => {
      const fields = parseFields(input);
      const providers = this.#current();
      const existing = providers.find((item) => item.id === input.id);
      if (input.id !== undefined && !existing) throw new LlmProviderError('找不到该供应商。');
      if (!existing && providers.length >= MAX_PROVIDERS) throw new LlmProviderError('最多配置 64 个供应商。');
      const id = existing?.id ?? randomUUID();
      const now = new Date().toISOString();
      const { baseUrl } = fields;
      let sealedApiKey = existing?.sealedApiKey ?? null;
      const apiKey = input.apiKey === undefined || input.apiKey === '' ? null : validateApiKey(input.apiKey);
      if (apiKey) {
        try {
          this.#requireEncryption();
          const bytes = this.#storage.encryptString(JSON.stringify({ id, baseUrl, apiKey }));
          if (!bytes.length) throw new Error();
          sealedApiKey = ENVELOPE + bytes.toString('base64');
        } catch {
          throw new LlmProviderError('无法加密 API Key，请检查系统钥匙串。');
        }
      } else if (sealedApiKey && existing?.baseUrl !== baseUrl) {
        throw new LlmProviderError('更换 Base URL 时请重新输入 API Key。');
      }
      const next = { id, ...fields, sealedApiKey, createdAt: existing?.createdAt ?? now, updatedAt: now };
      // Disabling or deleting must remain possible even with a locked keychain.
      const renamed = existing && (existing.name !== fields.name || existing.model !== fields.model);
      const key = next.enabled || (!apiKey && sealedApiKey && renamed) ? this.#open(next) : apiKey;
      if (key && [fields.name, fields.model, baseUrl].some((text) => text.includes(key))) {
        throw new LlmProviderError('请勿在名称、模型名或地址中填写 API Key。');
      }
      const updated = providers.map((item) => {
        if (item.id === id) return next;
        return next.enabled && item.enabled ? { ...item, enabled: false, updatedAt: now } : item;
      });
      if (!existing) updated.push(next);
      await this.#commit(updated);
      return summary(next);
    });
  }

  async remove(id: string): Promise<void> {
    await this.#exclusive(async () => {
      const providers = this.#current();
      const remaining = providers.filter((item) => item.id !== id);
      if (remaining.length === providers.length) throw new LlmProviderError('找不到该供应商。');
      await this.#commit(remaining);
    });
  }

  /** Only the main-process proxy may resolve a key, and only for its original destination. */
  requireApiKey(id: string, baseUrl: string): string {
    const item = this.#current().find((entry) => entry.id === id && entry.enabled && entry.baseUrl === baseUrl);
    if (!item) throw new LlmProviderError('供应商已停用或地址已变更。');
    return this.#open(item);
  }

  #open(item: StoredProvider): string {
    if (!item.sealedApiKey) throw new LlmProviderError('启用供应商需要 API Key。');
    try {
      this.#requireEncryption();
      const encoded = item.sealedApiKey.slice(ENVELOPE.length);
      const bytes = Buffer.from(encoded, 'base64');
      if (!bytes.length || bytes.toString('base64') !== encoded) throw new Error();
      const payload = JSON.parse(this.#storage.decryptString(bytes));
      if (payload.id !== item.id || payload.baseUrl !== item.baseUrl) throw new Error();
      return validateApiKey(payload.apiKey);
    } catch {
      throw new LlmProviderError('无法解密 API Key，请检查系统钥匙串或重新输入。');
    }
  }

  #requireEncryption(): void {
    if (!this.#storage.isEncryptionAvailable()
      || (process.platform === 'linux' && this.#storage.getSelectedStorageBackend?.() === 'basic_text')) {
      throw new Error('Secure storage unavailable');
    }
  }

  #current(): StoredProvider[] {
    if (!this.#providers) throw new LlmProviderError('LLM 供应商存储不可用。');
    return this.#providers;
  }

  async #commit(providers: StoredProvider[]): Promise<void> {
    const data = `${JSON.stringify({ version: 1, providers }, null, 2)}\n`;
    if (Buffer.byteLength(data) > MAX_FILE_BYTES) throw new LlmProviderError('供应商配置超出 1 MiB 限制。');
    const temporary = `${this.#file}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, data, { flag: 'wx', mode: 0o600 });
      await rename(temporary, this.#file);
      this.#providers = providers;
    } catch {
      await rm(temporary, { force: true }).catch(() => undefined);
      throw new LlmProviderError('无法写入 LLM 供应商配置。');
    }
  }

  #exclusive<T>(operation: () => Promise<T>): Promise<T> {
    const pending = this.#tail.then(operation);
    this.#tail = pending.then(() => undefined, () => undefined);
    return pending;
  }
}
