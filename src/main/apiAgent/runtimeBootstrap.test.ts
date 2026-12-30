import { createServer, type Server } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AGENT_THREADS_DIRNAME,
  buildApiAgentRuntime,
  resolveAgentThreadsDir,
} from './runtimeBootstrap.js';

const tempDirs: string[] = [];
let mockServer: Server | null = null;

afterEach(async () => {
  if (mockServer) {
    const server = mockServer;
    mockServer = null;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('runtimeBootstrap', () => {
  it('resolves the userData/agent-threads storage convention', () => {
    expect(resolveAgentThreadsDir('/Users/test/userData')).toBe(
      join('/Users/test/userData', AGENT_THREADS_DIRNAME),
    );
    expect(() => resolveAgentThreadsDir('')).toThrow(/userDataDir/u);
  });

  it('validates provider fields fail-closed and never leaks apiKey in error messages', () => {
    const secretKey = 'sk-ultra-secret-token-999999';

    expect(() => buildApiAgentRuntime({
      storageDir: '',
      provider: { baseUrl: 'https://api.example.com/v1', apiKey: secretKey, model: 'm1' },
    })).toThrow(/storageDir/u);

    expect(() => buildApiAgentRuntime({
      storageDir: '/tmp/agent-threads',
      provider: { baseUrl: 'http://api.remote-insecure.com/v1', apiKey: secretKey, model: 'm1' },
    })).toThrow(/HTTPS/u);

    let urlCredError = '';
    try {
      buildApiAgentRuntime({
        storageDir: '/tmp/agent-threads',
        provider: {
          baseUrl: `https://user:${secretKey}@api.example.com/v1`,
          apiKey: secretKey,
          model: 'm1',
        },
      });
    } catch (error) {
      urlCredError = (error as Error).message;
    }
    expect(urlCredError).toMatch(/credentials/u);
    expect(urlCredError).not.toContain(secretKey);

    expect(() => buildApiAgentRuntime({
      storageDir: '/tmp/agent-threads',
      provider: { baseUrl: 'https://api.example.com/v1', apiKey: '   ', model: 'm1' },
    })).toThrow(/apiKey/u);

    expect(() => buildApiAgentRuntime({
      storageDir: '/tmp/agent-threads',
      provider: { baseUrl: 'https://api.example.com/v1', apiKey: secretKey, model: '' },
    })).toThrow(/provider\.model/u);
  });

  it('constructs a working ApiAgentRuntime wired to ChatLlmClient, mediaExecutor, approval, and persistence', async () => {
    const userData = await makeTempDir('noobi-bootstrap-userdata-');
    const workspace = await makeTempDir('noobi-bootstrap-ws-');
    const storageDir = resolveAgentThreadsDir(userData);

    const seenModels: string[] = [];
    const seenAuth: Array<string | undefined> = [];
    let callCount = 0;

    mockServer = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { model: string };
        seenModels.push(body.model);
        seenAuth.push(req.headers.authorization);
        callCount += 1;

        res.writeHead(200, { 'content-type': 'text/event-stream' });
        if (callCount === 1) {
          res.write(
            'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"arcove_asset_list","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}\n\n',
          );
        } else {
          res.write(
            'data: {"choices":[{"index":0,"delta":{"content":"BOOTSTRAP_OK"},"finish_reason":"stop"}]}\n\n',
          );
        }
        res.write('data: [DONE]\n\n');
        res.end();
      });
    });
    await new Promise<void>((resolve) => mockServer!.listen(0, '127.0.0.1', resolve));
    const port = (mockServer.address() as { port: number }).port;

    const mediaExecutor = vi.fn(async () => '{"total":0,"assets":[]}');
    const onApprovalRequest = vi.fn(async () => 'accept' as const);

    const runtime = buildApiAgentRuntime({
      storageDir,
      provider: {
        baseUrl: `http://127.0.0.1:${port}/v1/`,
        apiKey: 'sk-test-bootstrap-key-1234',
        model: 'deepseek-chat',
      },
      defaultModel: 'deepseek-reasoner',
      mediaExecutor,
      onApprovalRequest,
    });

    try {
      const threadId = await runtime.startThread({ cwd: workspace });
      const result = await runtime.runTurn({ threadId, prompt: 'Check assets' });

      expect(result.status).toBe('completed');
      expect(result.text).toBe('BOOTSTRAP_OK');
      expect(seenAuth).toEqual(['Bearer sk-test-bootstrap-key-1234', 'Bearer sk-test-bootstrap-key-1234']);
      expect(seenModels).toEqual(['deepseek-reasoner', 'deepseek-reasoner']);
      expect(mediaExecutor).toHaveBeenCalledTimes(1);
      expect(mediaExecutor).toHaveBeenCalledWith(
        'arcove_asset_list',
        {},
        expect.objectContaining({ threadId, cwd: workspace }),
      );

      const persisted = await readFile(join(storageDir, `${threadId}.jsonl`), 'utf8');
      expect(persisted).toContain('"type":"thread"');
      expect(persisted).toContain('BOOTSTRAP_OK');
    } finally {
      await runtime.stop();
    }
  });
});
