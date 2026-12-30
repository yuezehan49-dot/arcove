import { randomUUID, webcrypto } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { projectModelFor, type ProjectRecord } from '../shared/contracts.js';
import { LlmProviderStore, normalizeLlmBaseUrl, ProviderKeyChannel } from './llmProviderStore.js';

let root: string;
let file: string;
const input = { name: 'Example', baseUrl: 'https://example.test/v1', model: 'chat', enabled: true };
const apiKey = 'test-credential-1234';

// Opaque handles let tests check that the plaintext never reaches JSON or error messages.
function keychain() {
  const secrets = new Map<string, string>();
  return {
    isEncryptionAvailable: vi.fn(() => true),
    encryptString: vi.fn((text: string) => {
      const handle = randomUUID();
      secrets.set(handle, text);
      return Buffer.from(handle);
    }),
    decryptString: vi.fn((bytes: Buffer) => {
      const value = secrets.get(bytes.toString());
      if (!value) throw new Error(apiKey);
      return value;
    }),
  };
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'noobi-llm-'));
  file = join(root, 'llm-provider.json');
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await rm(root, { recursive: true, force: true });
});

describe('Provider model discovery', () => {
  it('only opens encrypted IPC credentials for the requested destination', async () => {
    const channel = new ProviderKeyChannel();
    const publicKey = await webcrypto.subtle.importKey('spki', await channel.publicKey(),
      { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['wrapKey']);
    const key = await webcrypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
    const iv = webcrypto.getRandomValues(new Uint8Array(12));
    const additionalData = Buffer.from(JSON.stringify([undefined, input.baseUrl]));
    const wrapped = await webcrypto.subtle.wrapKey('raw', key, publicKey, 'RSA-OAEP');
    const ciphertext = await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData }, key, Buffer.from(apiKey));
    const message = { ...input, keyEnvelope: { wrapped, iv, ciphertext } };
    await expect(channel.open(message)).resolves.toEqual({ ...input, apiKey });
    await expect(channel.open({ ...message, baseUrl: 'https://other.test' })).rejects.toThrow(/重新输入/);
    await expect(channel.open({ ...input, apiKey })).rejects.toThrow(/无效/);
    await expect(channel.open(input)).resolves.toEqual(input);
  });

  it('tests an unsaved key without storing it, filtering duplicate, invalid or echoed IDs', async () => {
    const storage = keychain();
    const store = new LlmProviderStore(file, storage);
    await store.init();
    const request = vi.fn(async () => Response.json({
      data: [{ id: 'mimo-v2.6-pro' }, { id: ' mimo-v2.6-pro ' }, { id: 'new/fast' },
        { id: 'bad\nid' }, { id: 'echo-' + apiKey }, { id: 1 }, null],
      secret: apiKey,
    }));
    vi.stubGlobal('fetch', request);
    const result = await store.queryModels({ baseUrl: input.baseUrl + '/', apiKey });
    expect(request).toHaveBeenCalledWith(input.baseUrl + '/models', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer ' + apiKey }), redirect: 'error',
    }));
    expect(result).toEqual({ models: ['mimo-v2.6-pro', 'new/fast'], latencyMs: expect.any(Number) });
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(storage.encryptString).not.toHaveBeenCalled();
    expect(store.list()).toEqual([]);
  });

  it('uses a saved key only at its exact bound endpoint, even when testing before re-enabling', async () => {
    const store = new LlmProviderStore(file, keychain());
    await store.init();
    const { id } = await store.upsert({ ...input, apiKey, enabled: false });
    const request = vi.fn(async () => Response.json({ data: [] }));
    vi.stubGlobal('fetch', request);
    await expect(store.queryModels({ id, baseUrl: 'https://another.test/v1' })).rejects.toThrow(/重新输入/);
    await expect(store.queryModels({ id, baseUrl: '' })).rejects.toThrow(/Base URL/);
    await expect(store.queryModels({ baseUrl: input.baseUrl })).rejects.toThrow(/API Key/);
    expect(request).not.toHaveBeenCalled();
    expect((await store.queryModels({ id })).models).toEqual([]);
    expect(request).toHaveBeenCalledWith(input.baseUrl + '/models', expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer ' + apiKey }),
    }));
    expect(store.list()[0].enabled).toBe(false);
  });

  it('never exposes upstream errors, invalid JSON, oversized replies or transport diagnostics', async () => {
    const store = new LlmProviderStore(file, keychain());
    await store.init();
    const request = vi.fn()
      .mockResolvedValueOnce(new Response(apiKey, { status: 401 }))
      .mockResolvedValueOnce(new Response(apiKey))
      .mockResolvedValueOnce(Response.json({ error: apiKey }))
      .mockResolvedValueOnce(new Response(' '.repeat(4 * 1024 * 1024 + 1)))
      .mockRejectedValueOnce(new Error(apiKey));
    vi.stubGlobal('fetch', request);
    for (const reason of [/HTTP 401/, /无法读取/, /格式无效/, /4 MiB/, /无法读取/]) {
      const call = store.queryModels({ baseUrl: input.baseUrl, apiKey });
      await expect(call).rejects.toThrow(reason);
      await expect(call).rejects.not.toThrow(apiKey);
    }
  });

  it('accepts unlisted project IDs but never copies credentials into the project', async () => {
    const store = new LlmProviderStore(file, keychain());
    await store.init();
    const saved = await store.upsert({ ...input, apiKey });
    expect(store.validateProjectModel(saved, '  vendor/new:preview  ')).toBe('vendor/new:preview');
    expect(store.validateProjectModel(saved, '  ')).toBeNull();
    expect(store.validateProjectModel(saved, null)).toBeNull();
    expect(() => store.validateProjectModel(saved, 'model-' + apiKey)).toThrow(/API Key/);
    expect(() => store.validateProjectModel(saved, 'bad\nid')).toThrow(/模型名/);
  });

  it('validates account model overrides without requiring an API provider or a key', async () => {
    const store = new LlmProviderStore(file, keychain());
    await store.init();
    expect(store.validateProjectModel(undefined, '  gpt-6.3-astra  ')).toBe('gpt-6.3-astra');
    expect(store.validateProjectModel(undefined, '  ')).toBeNull();
    expect(store.validateProjectModel(undefined, null)).toBeNull();
    expect(() => store.validateProjectModel(undefined, 'bad\nid')).toThrow(/模型名/);
    expect(() => store.validateProjectModel(undefined, 'x'.repeat(501))).toThrow(/模型名/);
  });

  it('keeps legacy catalog selections and provider overrides separate across switches', () => {
    const legacy = { model: 'codex-default' } as ProjectRecord;
    const project = { ...legacy, model: 'new-model', modelProviderId: 'a' };
    expect(projectModelFor(legacy)).toBe('codex-default');
    expect(projectModelFor(legacy, 'a')).toBeNull();
    expect(projectModelFor(project, 'a')).toBe('new-model');
    expect(projectModelFor(project, 'b')).toBeNull();
    expect(projectModelFor(project)).toBeNull();
    expect(projectModelFor({ ...project, model: null }, 'a')).toBeNull();
  });
});

describe('LlmProviderStore', () => {
  it('keeps only a sealed key on disk, reopens it, rotates it and deletes it with its provider', async () => {
    const storage = keychain();
    const store = new LlmProviderStore(file, storage);
    await store.init();
    expect(store.list()).toEqual([]);
    const saved = await store.upsert({ ...input, apiKey });
    expect(saved).toMatchObject({ ...input, hasApiKey: true });
    expect(saved).not.toHaveProperty('apiKey');
    expect(saved).not.toHaveProperty('sealedApiKey');
    const raw = await readFile(file, 'utf8');
    expect(raw).not.toContain(apiKey);
    expect(raw).toContain('electron-safe-storage:v1:');
    if (process.platform !== 'win32') expect((await lstat(file)).mode & 0o777).toBe(0o600);

    const reopened = new LlmProviderStore(file, storage);
    storage.decryptString.mockClear();
    await reopened.init();
    expect(reopened.list()).toEqual([saved]);
    expect(storage.decryptString).not.toHaveBeenCalled();
    expect(reopened.requireApiKey(saved.id, input.baseUrl)).toBe(apiKey);
    const edited = await reopened.upsert({ ...input, id: saved.id, model: 'next', apiKey: '' });
    expect(edited.createdAt).toBe(saved.createdAt);
    expect(reopened.requireApiKey(saved.id, input.baseUrl)).toBe(apiKey);
    const replacement = randomUUID();
    await reopened.upsert({ ...input, id: saved.id, apiKey: replacement });
    expect(reopened.requireApiKey(saved.id, input.baseUrl)).toBe(replacement);
    expect(JSON.stringify(reopened.list())).not.toContain(replacement);
    expect(await readFile(file, 'utf8')).not.toContain(JSON.parse(raw).providers[0].sealedApiKey);
    await reopened.remove(saved.id);
    expect(() => reopened.requireApiKey(saved.id, input.baseUrl)).toThrow();
    expect(JSON.parse(await readFile(file, 'utf8')).providers).toEqual([]);
  });

  it('serializes writes and permits only one enabled provider', async () => {
    const store = new LlmProviderStore(file, keychain());
    await store.init();
    const [a, b] = await Promise.all([
      store.upsert({ ...input, apiKey }),
      store.upsert({ ...input, name: 'B', apiKey: 'second-key' }),
    ]);
    expect(store.list().map((item) => item.enabled)).toEqual([false, true]);
    expect(() => store.requireApiKey(a.id, input.baseUrl)).toThrow();
    await store.upsert({ ...input, id: b.id, enabled: false });
    expect(store.list().some((item) => item.enabled)).toBe(false);
    await store.upsert({ ...input, id: a.id });
    expect(store.requireApiKey(a.id, input.baseUrl)).toBe(apiKey);
    await expect(store.upsert({ ...input, id: 'unknown' })).rejects.toThrow();
  });

  it('allows disabled drafts but fails closed when enabling without credentials', async () => {
    const store = new LlmProviderStore(file, keychain());
    await store.init();
    const draft = await store.upsert({ ...input, enabled: false });
    expect(draft.hasApiKey).toBe(false);
    await expect(store.upsert({ ...input, id: draft.id })).rejects.toThrow(/API Key/);
    expect(store.list()).toEqual([draft]);
  });

  it('prevents copying a retained key into a public field during an edit', async () => {
    const store = new LlmProviderStore(file, keychain());
    await store.init();
    const saved = await store.upsert({ ...input, apiKey });
    await expect(store.upsert({ ...input, id: saved.id, name: apiKey })).rejects.toThrow(/请勿/);
    expect(store.list()).toEqual([saved]);
    expect(await readFile(file, 'utf8')).not.toContain(apiKey);
  });

  it('rejects credential reuse after an endpoint change, including a tampered file', async () => {
    const storage = keychain();
    const store = new LlmProviderStore(file, storage);
    await store.init();
    const { id } = await store.upsert({ ...input, apiKey });
    const baseUrl = 'https://other.test/v1';
    await expect(store.upsert({ ...input, id, baseUrl })).rejects.toThrow(/重新输入/);
    expect(() => store.requireApiKey(id, baseUrl)).toThrow();
    const doc = JSON.parse(await readFile(file, 'utf8'));
    doc.providers[0].baseUrl = baseUrl;
    await writeFile(file, JSON.stringify(doc));
    const reopened = new LlmProviderStore(file, storage);
    await reopened.init();
    expect(() => reopened.requireApiKey(id, baseUrl)).toThrow(/解密/);
    await reopened.upsert({ ...input, id, baseUrl, apiKey: 'new-key' });
    expect(reopened.requireApiKey(id, baseUrl)).toBe('new-key');
  });

  it('refuses insecure storage and suppresses errors from encryption and decryption', async () => {
    const storage = keychain();
    const store = new LlmProviderStore(file, storage);
    await store.init();
    storage.isEncryptionAvailable.mockReturnValueOnce(false);
    await expect(store.upsert({ ...input, apiKey })).rejects.toThrow(/无法加密/);
    storage.encryptString.mockImplementationOnce(() => { throw new Error(apiKey); });
    await expect(store.upsert({ ...input, apiKey })).rejects.not.toThrow(apiKey);
    expect(store.list()).toEqual([]);
    const saved = await store.upsert({ ...input, apiKey });
    storage.decryptString.mockImplementation(() => { throw new Error(apiKey); });
    expect(() => store.requireApiKey(saved.id, input.baseUrl)).toThrow(/^无法解密 API Key，请检查系统钥匙串或重新输入。$/u);
    await store.upsert({ ...input, id: saved.id, enabled: false });
    await store.remove(saved.id);
  });

  it('keeps memory unchanged on a failed atomic rename', async () => {
    const store = new LlmProviderStore(file, keychain());
    await store.init();
    await mkdir(file);
    await expect(store.upsert({ ...input, apiKey })).rejects.toThrow(/无法写入/);
    expect(store.list()).toEqual([]);
  });

  it('rejects malformed documents and symlinks without echoing their contents', async () => {
    const store = new LlmProviderStore(file, keychain());
    await writeFile(file, apiKey);
    await expect(store.init()).rejects.toThrow(/^无法读取 LLM 供应商配置，请检查文件或权限。$/);
    await rm(file);
    await symlink(join(root, 'other'), file);
    await expect(store.init()).rejects.toThrow(/无法读取/);
    expect(() => store.list()).toThrow();
  });

  it('validates required strings, header characters, lengths and accidental key copies', async () => {
    const store = new LlmProviderStore(file, keychain());
    await store.init();
    for (const patch of [
      { name: '' }, { name: apiKey }, { model: '   ' }, { model: 'm'.repeat(501) },
      { apiKey: 'key\r\nvalue' }, { apiKey: 'x'.repeat(16_385) }, { baseUrl: 'https://example.test/' + apiKey },
    ]) {
      await expect(store.upsert({ ...input, apiKey, ...patch })).rejects.toThrow();
    }
    expect(store.list()).toEqual([]);
  });

  it('normalizes HTTPS and loopback addresses', () => {
    expect(normalizeLlmBaseUrl(' https://EXAMPLE.test/v1/// ')).toBe(input.baseUrl);
    for (const host of ['localhost', '127.0.0.1', '[::1]']) {
      expect(normalizeLlmBaseUrl(`http://${host}:8080/`)).toBe(`http://${host}:8080`);
    }
  });

  it.each([
    'http://remote.test', 'http://localhost.example.test', 'file:///etc/hosts', 'not a URL',
    'https://user:pass@example.test', 'https://example.test/?key=abc', 'https://example.test/#frag',
    'https://example.test/' + 'x'.repeat(2048),
  ])('rejects unsafe or invalid URL %#', (url) => {
    expect(() => normalizeLlmBaseUrl(url)).toThrow();
  });
});
