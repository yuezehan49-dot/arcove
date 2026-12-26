import { randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LlmProviderStore, normalizeLlmBaseUrl } from './llmProviderStore.js';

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
  await rm(root, { recursive: true, force: true });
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
