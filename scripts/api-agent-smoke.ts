/**
 * Live API smoke test for Track B (`ApiAgentRuntime` + `ChatLlmClient` + `fs_write`).
 *
 * Required environment variables:
 *   NOOBI_SMOKE_BASE_URL  (e.g. https://api.deepseek.com/v1)
 *   NOOBI_SMOKE_API_KEY   (never printed to stdout/stderr)
 *   NOOBI_SMOKE_MODEL     (e.g. deepseek-chat)
 *
 * Optional environment variables:
 *   NOOBI_SMOKE_RUNS      (integer 1..10, default 1; set 3 for stability evaluation)
 *
 * Usage:
 *   npx tsx scripts/api-agent-smoke.ts
 */
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  buildApiAgentRuntime,
  resolveAgentThreadsDir,
} from '../src/main/apiAgent/runtimeBootstrap.js';

interface ObservedToolCall {
  tool: string;
  itemType: string;
  argsJsonValid: boolean;
  argKeys: string[];
  status: string;
  errorExcerpt?: string;
}

function sanitizeEndpoint(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return '(invalid-url)';
  }
}

function redactSecrets(text: string, secret: string): string {
  const withoutKey = secret ? text.split(secret).join('[redacted]') : text;
  return withoutKey
    .replace(/sk-[A-Za-z0-9_-]{8,}/gu, 'sk-[redacted]')
    .replace(/Bearer\s+[A-Za-z0-9._~-]+/giu, 'Bearer [redacted]');
}

const baseUrl = process.env.NOOBI_SMOKE_BASE_URL?.trim() ?? '';
const apiKey = process.env.NOOBI_SMOKE_API_KEY?.trim() ?? '';
const model = process.env.NOOBI_SMOKE_MODEL?.trim() ?? '';
const requestedRuns = Number.parseInt(process.env.NOOBI_SMOKE_RUNS ?? '1', 10);
const totalRuns = Number.isFinite(requestedRuns) ? Math.min(10, Math.max(1, requestedRuns)) : 1;

if (!baseUrl || !apiKey || !model) {
  const missing = [
    !baseUrl ? 'NOOBI_SMOKE_BASE_URL' : null,
    !apiKey ? 'NOOBI_SMOKE_API_KEY' : null,
    !model ? 'NOOBI_SMOKE_MODEL' : null,
  ].filter(Boolean);
  process.stderr.write(
    `${JSON.stringify({
      stage: 'preflight-env-missing',
      ok: false,
      missingEnv: missing,
      endpoint: baseUrl ? sanitizeEndpoint(baseUrl) : null,
      model: model || null,
    })}\n`
      + `[api-agent-smoke] Missing required environment variable(s): ${missing.join(', ')}\n`
      + 'Usage: NOOBI_SMOKE_BASE_URL=... NOOBI_SMOKE_API_KEY=... NOOBI_SMOKE_MODEL=... npx tsx scripts/api-agent-smoke.ts\n',
  );
  process.exit(1);
}

const safeEndpoint = sanitizeEndpoint(baseUrl);

async function runSingleSmoke(runIndex: number): Promise<number> {
  const root = await mkdtemp(join(tmpdir(), 'noobi-api-agent-smoke-'));
  const workspace = join(root, 'workspace');
  const storageDir = resolveAgentThreadsDir(join(root, 'userData'));
  await mkdir(workspace, { recursive: true });

  const runtime = buildApiAgentRuntime({
    storageDir,
    provider: { baseUrl, apiKey, model },
  });

  const observedTools: ObservedToolCall[] = [];
  const runtimeErrors: string[] = [];

  runtime.on('notification', (notification) => {
    const params = notification.params as Record<string, unknown> | undefined;
    if (notification.method === 'error' && typeof params?.message === 'string') {
      runtimeErrors.push(redactSecrets(params.message, apiKey).slice(0, 300));
    }
    if (notification.method === 'item/completed') {
      const item = params?.item as Record<string, unknown> | undefined;
      if (typeof item?.tool === 'string') {
        const rawArgs = item.arguments;
        const argsObject = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)
          ? (rawArgs as Record<string, unknown>)
          : null;
        const resultText = typeof item.result === 'string'
          ? item.result
          : typeof item.output === 'string'
            ? item.output
            : '';
        observedTools.push({
          tool: item.tool,
          itemType: String(item.type ?? 'unknown'),
          argsJsonValid: argsObject !== null,
          argKeys: argsObject ? Object.keys(argsObject).sort() : [],
          status: String(item.status ?? (resultText.startsWith('Error:') ? 'failed' : 'completed')),
          ...(resultText.startsWith('Error:')
            ? { errorExcerpt: redactSecrets(resultText, apiKey).slice(0, 200) }
            : {}),
        });
      }
    }
  });

  const startedAt = Date.now();
  try {
    process.stdout.write(
      `[api-agent-smoke] Run ${runIndex}/${totalRuns} starting: model=${model} endpoint=${safeEndpoint}\n`,
    );
    const threadId = await runtime.startThread({
      cwd: workspace,
      sandbox: 'workspace-write',
      approvalPolicy: 'never',
      developerInstructions: 'Follow instructions exactly. Use provided tools to edit workspace files.',
    });

    const result = await runtime.runTurn({
      threadId,
      prompt: 'Call the fs_write tool to create "smoke.txt" with exact content "API_AGENT_OK" (no trailing newline), and then reply with "DONE".',
      timeoutMs: 120_000,
    });
    const durationMs = Date.now() - startedAt;

    process.stdout.write(
      `[api-agent-smoke] Run ${runIndex}/${totalRuns} finished in ${durationMs}ms: status=${result.status} tools=${JSON.stringify(observedTools)} reply=${JSON.stringify(redactSecrets(result.text.trim(), apiKey).slice(0, 120))}\n`,
    );

    if (result.status !== 'completed') {
      throw new Error(
        `stage=turn-non-completed status=${result.status} errors=${JSON.stringify(runtimeErrors)} tools=${JSON.stringify(observedTools)}`,
      );
    }

    const content = await readFile(join(workspace, 'smoke.txt'), 'utf8').catch(() => null);
    if (content === null) {
      const failureStage = observedTools.length === 0
        ? 'no-tool-call-emitted'
        : observedTools.some((t) => t.tool !== 'fs_write')
          ? 'tool-name-mismatch'
          : observedTools.some((t) => !t.argsJsonValid)
            ? 'invalid-tool-args-json'
            : 'file-not-created';
      throw new Error(`stage=${failureStage} tools=${JSON.stringify(observedTools)}`);
    }
    if (content.trim() !== 'API_AGENT_OK') {
      throw new Error(
        `stage=file-content-mismatch expected="API_AGENT_OK" actual=${JSON.stringify(redactSecrets(content, apiKey).slice(0, 80))}`,
      );
    }

    return durationMs;
  } catch (error) {
    const durationMs = Date.now() - startedAt;
    const message = redactSecrets((error as Error).message, apiKey);
    process.stderr.write(
      `${JSON.stringify({
        run: runIndex,
        ok: false,
        durationMs,
        endpoint: safeEndpoint,
        model,
        observedTools,
        runtimeErrors,
        failure: message,
      })}\n`,
    );
    throw new Error(message);
  } finally {
    await runtime.stop();
    await rm(root, { recursive: true, force: true });
  }
}

const durations: number[] = [];
for (let i = 1; i <= totalRuns; i += 1) {
  durations.push(await runSingleSmoke(i));
}
const avgMs = Math.round(durations.reduce((sum, d) => sum + d, 0) / durations.length);
process.stdout.write(
  `[api-agent-smoke] PASS (${durations.length}/${totalRuns} runs, avg=${avgMs}ms, durations=${JSON.stringify(durations)}): smoke.txt verified with API_AGENT_OK\n`,
);
