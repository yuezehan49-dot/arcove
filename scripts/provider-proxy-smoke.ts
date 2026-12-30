/**
 * Run with NOOBI_SMOKE_BASE_URL, NOOBI_SMOKE_API_KEY and NOOBI_SMOKE_MODEL.
 * Optionally set NOOBI_SMOKE_PROJECT_MODEL to override the default for this thread.
 * Use a fresh Codex home and empty workspace. Never log provider replies or errors.
 */
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { CodexAppServer } from '../src/main/codexAppServer.js';
import { normalizeLlmBaseUrl } from '../src/main/llmProviderStore.js';
import { ModelProxyBootstrap } from '../src/main/modelProxyBootstrap.js';

const apiKey = process.env.NOOBI_SMOKE_API_KEY;
delete process.env.NOOBI_SMOKE_API_KEY; // Do not pass the real credential to the Codex child.
const model = process.env.NOOBI_SMOKE_MODEL?.trim();
const projectModel = process.env.NOOBI_SMOKE_PROJECT_MODEL?.trim() || model;
const base = process.env.NOOBI_SMOKE_BASE_URL?.trim();
if (!base || !apiKey || !model) {
  throw new Error('Set NOOBI_SMOKE_BASE_URL, NOOBI_SMOKE_API_KEY and NOOBI_SMOKE_MODEL before running this smoke.');
}
const baseUrl = normalizeLlmBaseUrl(base);
const root = await mkdtemp(join(tmpdir(), 'noobi-provider-proxy-'));
const home = join(root, 'codex');
const cwd = join(root, 'workspace');
const runtime = new CodexAppServer({ codexHome: home });
const now = new Date().toISOString();
const provider = {
  id: 'smoke', name: 'Noobi smoke', baseUrl, model, enabled: true,
  hasApiKey: true, createdAt: now, updatedAt: now,
};
const proxy = new ModelProxyBootstrap({
  list: () => [provider],
  requireApiKey: () => apiKey,
}, runtime);

let stage = 'proxy startup';
try {
  await mkdir(cwd);
  const status = await proxy.startFromSettings();
  if (status.state !== 'running') throw new Error();
  stage = 'provider configuration';
  const toml = await readFile(join(home, 'config.toml'), 'utf8');
  const config = await runtime.readConfig();
  if (toml.includes(apiKey) || config.model_provider !== 'noobi_api' || config.model !== model) throw new Error();
  process.stdout.write(`${runtime.status.version} provider=noobi_api port=${status.port}\n`);
  stage = 'ephemeral thread';
  const threadId = await runtime.startThread({
    cwd, model: projectModel, ephemeral: true, sandbox: 'read-only', approvalPolicy: 'never',
  });
  stage = 'turn completion';
  const turn = await runtime.runTurn({ threadId, model: projectModel, prompt: 'reply only OK', timeoutMs: 90_000 });
  if (turn.status !== 'completed') throw new Error();
  stage = 'streamed OK reply';
  if (turn.text.trim() !== 'OK') throw new Error();
  process.stdout.write('provider-proxy smoke passed: completed, reply OK\n');
} catch {
  process.stderr.write(`provider-proxy smoke failed during ${stage}.\n`);
  process.exitCode = 1;
} finally {
  try {
    await proxy.stop();
    const config = await runtime.readConfig();
    if (config.model_provider === 'noobi_api' || Object.hasOwn(config.model_providers ?? {}, 'noobi_api')) {
      throw new Error();
    }
  } catch {
    process.stderr.write('provider-proxy smoke failed during configuration cleanup.\n');
    process.exitCode = 1;
  }
  await runtime.stop();
  await rm(root, { recursive: true, force: true });
}
