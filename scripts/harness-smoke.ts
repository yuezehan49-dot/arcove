import { execFile } from 'node:child_process';
import { mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import { CodexAppServer } from '../src/main/codexAppServer.js';
import { GameHarness, type GameHarnessRunOptions, type GameHarnessStateEvent } from '../src/main/gameHarness.js';
import { createWorkspaceTemplate } from '../src/main/workspaceTemplate.js';
import { SmokeChecks, smokePrompt } from './harness-smoke-checks.js';
import { prepareSmokeHome } from './smokeHome.js';

const keep = process.env.NOOBI_SMOKE_KEEP === '1';
const smokeHome = await prepareSmokeHome();
const runtime = new CodexAppServer({ codexHome: smokeHome.path });
const harness = new GameHarness(runtime);
const phases: string[] = [];
let workspace: string | undefined;
let evidenceDirectory: string | undefined;
let writerId: string | null = null;
let checks: SmokeChecks | undefined;

harness.on('state', (event: GameHarnessStateEvent) => {
  writerId = event.threadId;
  const value = `${event.state}:${event.phase ?? 'terminal'}`;
  if (phases.at(-1) !== value) {
    phases.push(value);
    console.log(value);
  }
});
runtime.on('serverRequest', (request: { id: string | number; method: string }) => {
  if (
    request.method === 'item/commandExecution/requestApproval' ||
    request.method === 'item/fileChange/requestApproval'
  ) {
    // The clean template already has Vite. No additional sandbox grants are needed.
    runtime.respondToServerRequest(request.id, { decision: 'decline' });
  } else if (request.method === 'item/permissions/requestApproval') {
    runtime.respondToServerRequest(request.id, { scope: 'turn', permissions: {} });
  } else if (request.method === 'item/tool/requestUserInput') {
    runtime.respondToServerRequest(request.id, { answers: {} });
  } else {
    runtime.respondToServerRequest(request.id, { action: 'decline', content: null });
  }
});

try {
  workspace = await realpath(await mkdtemp(join(tmpdir(), 'noobi-harness-smoke-')));
  console.log(`workspace=${workspace} keep=${keep ? '1' : '0'}`);
  evidenceDirectory = await mkdtemp(join(smokeHome.path, 'harness-evidence-'));
  const gates = new SmokeChecks(workspace, smokeHome.path, evidenceDirectory, console.log);
  checks = gates;
  runtime.on('notification', (notification) => gates.completed(notification, writerId));
  await createWorkspaceTemplate(workspace, {
    id: 'harness-smoke',
    name: 'Harness Smoke',
    idea: 'A temporary project used only to prove the Arcove host harness end to end.',
    createdAt: new Date().toISOString(),
    model: null,
    targetFrameRate: 60,
  });
  await gates.init();
  const status = await runtime.start();
  if (!status.account) throw new Error('Codex is not signed in.');
  if (!status.capabilities.imageGeneration) {
    throw new Error('The active Codex provider does not advertise image generation.');
  }
  const model = status.models.find((candidate) => candidate.isDefault) ?? status.models[0];
  if (!model) throw new Error('Codex App Server returned no usable models.');
  const imageGenerationSkillPath = await realpath(
    join(smokeHome.path, 'skills', '.system', 'imagegen', 'SKILL.md'),
  );
  if (!(await stat(imageGenerationSkillPath)).isFile()) {
    throw new Error('The imagegen system skill was not installed.');
  }

  // Install only from the host's pristine template. Never execute an agent-edited package on the host.
  await promisify(execFile)('npm', ['install', '--ignore-scripts', '--prefer-offline', '--no-audit', '--no-fund'], {
    cwd: workspace, timeout: 120_000,
  });

  const options: GameHarnessRunOptions = {
    projectId: 'harness-smoke',
    cwd: workspace,
    model: model.model,
    effort: model.efforts.includes('low') ? 'low' : model.defaultEffort,
    prompt: smokePrompt,
    imageGenerationSkill: { name: 'imagegen', path: imageGenerationSkillPath },
    refreshImageGenerationRequirement: () => gates.preflight(options),
  };
  const result = await harness.run(options);
  if (!result.threadId || result.implementation.status !== 'completed' || result.review.verdict !== 'pass') {
    throw new Error('Harness did not return a completed Implementer thread with a passing review.');
  }
  if (!phases.includes('running:planner') || !phases.includes('running:reviewer')) {
    throw new Error(`Harness skipped an expected role: ${phases.join(', ')}`);
  }
  console.log(await gates.verifyDelivery());

  console.log(`Arcove harness smoke passed: ${model.displayName}; review=${result.review.verdict}; repairs=${result.repairAttempts}; phases=${phases.join('>')}`);
} finally {
  await runtime.stop().catch(() => undefined);
  await checks?.settle().catch(() => undefined);
  try {
    await Promise.all([
      evidenceDirectory && rm(evidenceDirectory, { recursive: true, force: true }),
      workspace && !keep && rm(workspace, { recursive: true, force: true }),
    ]);
    if (workspace) console.log(`workspace ${keep ? 'retained' : 'removed'}: ${workspace}`);
  } finally {
    await smokeHome.cleanup();
  }
}
