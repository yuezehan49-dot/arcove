/**
 * Route-A feasibility probe: can the App Server config layer accept a custom
 * OpenAI-compatible model provider (`model_providers.*` + `model_provider`)
 * through `config/value/write`, the same surface used for `mcp_servers.*`?
 *
 * Runs against a throwaway CODEX_HOME and never touches the user's runtime.
 * Usage: npx tsx scripts/provider-config-smoke.ts
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { CodexAppServer } from '../src/main/codexAppServer.js';

const home = await mkdtemp(join(tmpdir(), 'noobi-provider-config-smoke-'));
const runtime = new CodexAppServer({ codexHome: home });

try {
  const status = await runtime.start();
  process.stdout.write(
    `runtime ready: version=${status.version ?? 'unknown'} account=${status.account?.email ?? '(none)'}\n`,
  );

  await runtime.writeConfigValue('model_providers.noobi_test', {
    name: 'Noobi Test Provider',
    base_url: 'https://api.deepseek.com/v1',
    wire_api: 'responses',
    env_key: 'NOOBI_TEST_API_KEY',
  });
  process.stdout.write('write model_providers.noobi_test: OK\n');

  await runtime.writeConfigValue('model_provider', 'noobi_test');
  process.stdout.write('write model_provider: OK\n');

  const config = await runtime.readConfig();
  process.stdout.write(`config.model_provider = ${JSON.stringify(config.model_provider)}\n`);
  process.stdout.write(
    `config.model_providers = ${JSON.stringify(config.model_providers, null, 2)}\n`,
  );

  const toml = await readFile(join(home, 'config.toml'), 'utf8').catch(() => '(no config.toml)');
  process.stdout.write(`--- ${join(home, 'config.toml')} ---\n${toml}\n`);

  try {
    const models = await runtime.listModels();
    process.stdout.write(
      `model/list after provider switch: ${models.length} models${models.length ? ` (first: ${models[0]!.id})` : ''}\n`,
    );
  } catch (error) {
    process.stdout.write(`model/list after provider switch failed: ${(error as Error).message}\n`);
  }

  process.stdout.write('provider-config smoke finished\n');
} finally {
  await runtime.stop();
  await rm(home, { recursive: true, force: true });
}
