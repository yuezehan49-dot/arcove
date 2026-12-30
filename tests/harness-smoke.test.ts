import { createHash } from 'node:crypto';
import { copyFile, mkdir, mkdtemp, readFile, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SmokeChecks } from '../scripts/harness-smoke-checks.js';
import { CodexAppServer } from '../src/main/codexAppServer.js';
import { GameHarness, type GameHarnessRunOptions } from '../src/main/gameHarness.js';
import { createWorkspaceTemplate } from '../src/main/workspaceTemplate.js';

const temporary: string[] = [];
const image = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);
const asset = 'public/assets/images/exec-01.png';
const reference = 'const image = new Image(); image.src = "/assets/images/exec-01.png";';

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

async function fixture() {
  const temp = await mkdtemp(join(tmpdir(), 'arcove-smoke-test-'));
  temporary.push(temp);
  const root = join(temp, 'project');
  const home = join(temp, 'codex');
  const generated = join(home, 'generated_images', 'writer');
  await mkdir(generated, { recursive: true });
  const source = join(generated, 'exec-01.png');
  await writeFile(source, image);
  await createWorkspaceTemplate(root, {
    id: 'harness-smoke', name: 'Smoke', idea: 'Pickup', createdAt: new Date().toISOString(),
    model: null, targetFrameRate: 60,
  });
  const log: string[] = [];
  const checks = new SmokeChecks(root, home, join(temp, 'evidence'), (line) => log.push(line));
  await checks.init();
  function event(savedPath?: string, threadId = 'writer', status = 'completed') {
    checks.completed({
      method: 'item/completed',
      params: { threadId, item: { type: 'imageGeneration', status, savedPath, result: 'never log raw bytes' } },
    }, 'writer');
  }
  return { root, home, checks, log, event, source };
}

async function buildFixture(root: string, source: string) {
  await mkdir(join(root, 'dist/assets/images'), { recursive: true });
  await writeFile(join(root, 'dist/index.html'), '<canvas></canvas><script src="/assets/app.js"></script>');
  await writeFile(join(root, 'dist/assets/app.js'), reference);
  const built = join(root, 'dist/assets/images/exec-01.png');
  await copyFile(source, built);
  return built;
}

describe('offline harness smoke gates', () => {
  it('waits for ingestion before review, returns the exact path and re-checks bytes after edits', async () => {
    const { checks, source, event, root, log } = await fixture();
    event(source);
    await expect(checks.requirement()).resolves.toEqual({ state: 'trusted-reference-required', relativePaths: [asset] });
    const manifest = JSON.parse(await readFile(join(root, 'public/assets/asset-pack.json'), 'utf8'));
    expect(manifest.assets).toMatchObject([{
      relativePath: asset, sha256: createHash('sha256').update(image).digest('hex'), provider: 'codex-imagegen',
    }]);
    await writeFile(join(root, 'src/main.js'), reference);
    await expect(checks.requirement()).resolves.toEqual({ state: 'trusted-and-referenced', relativePath: asset });
    await writeFile(join(root, asset), Buffer.concat([image, Buffer.from('changed')]));
    await expect(checks.requirement()).resolves.toEqual({ state: 'fresh-generation-required' });
    expect(log.join(' ')).not.toContain(source);
    expect(log.join(' ')).not.toContain('never log raw bytes');
  });

  it('does not trust an image event from another thread, a failed item or a public copy alone', async () => {
    const { root, checks, source, event } = await fixture();
    await mkdir(join(root, 'public/assets/images'), { recursive: true });
    await copyFile(source, join(root, asset));
    await writeFile(join(root, 'src/main.js'), reference);
    event(source, 'reviewer');
    event(source, 'writer', 'failed');
    await expect(checks.requirement()).resolves.toEqual({ state: 'fresh-generation-required' });
    await expect(checks.verifyDelivery()).rejects.toThrow('missing-attestation');
  });

  it('accepts a missing savedPath only with a byte-matched managed output of the same name', async () => {
    const { root, checks, source, event } = await fixture();
    await mkdir(join(root, 'public/assets/images'), { recursive: true });
    await writeFile(join(root, asset), Buffer.concat([image, Buffer.from('different')]));
    await writeFile(join(root, 'src/main.js'), reference);
    event();
    await expect(checks.requirement()).resolves.toEqual({ state: 'fresh-generation-required' });
    await copyFile(source, join(root, asset));
    await expect(checks.requirement()).resolves.toEqual({ state: 'trusted-and-referenced', relativePath: asset });
  });

  it('rejects a generated_images symlink escaping the managed home before copying it', async () => {
    const { home, root, checks, event } = await fixture();
    const link = join(home, 'generated_images/unsafe.png');
    await symlink(join(root, 'index.html'), link);
    event(link);
    await expect(checks.requirement()).rejects.toThrow('Unmanaged ImageGen output');
  });

  it('permits pending captures only with a current build, matching image and valid playtest manifest', async () => {
    const { root, checks, event, source } = await fixture();
    event(source);
    await writeFile(join(root, 'src/main.js'), reference);
    await expect(checks.verifyDelivery()).rejects.toThrow('missing-dist');
    const built = await buildFixture(root, source);
    await writeFile(join(root, 'harness-smoke.txt'), 'NOOBI_GAME_HARNESS_OK\n');
    const options: Pick<GameHarnessRunOptions, 'promptAdditions' | 'validateHostDelivery'> = {};
    await checks.preflight(options);
    expect(options.promptAdditions?.repair).toContain('21 bytes');
    await expect(options.validateHostDelivery?.(new AbortController().signal)).resolves.toMatchObject({ ok: false });
    await writeFile(join(root, 'harness-smoke.txt'), 'NOOBI_GAME_HARNESS_OK');
    await checks.preflight(options);
    expect(options.validateHostDelivery).toBeUndefined();
    expect(options.promptAdditions?.reviewer).toContain('host-playtest=pending');
    await expect(checks.verifyDelivery()).resolves.toContain('host-playtest=pending');
    await writeFile(built, 'different');
    await expect(checks.verifyDelivery()).rejects.toThrow('Built image differs');
    await copyFile(source, built);
    await writeFile(join(root, '.arcove/playtest.json'), '{}');
    await expect(checks.verifyDelivery()).rejects.toThrow(/playtest/i);
    await checks.preflight(options);
    expect(options.promptAdditions?.repair).toContain('CLI preflight failed');
    const future = new Date(Date.now() + 60_000);
    await utimes(join(root, 'src/main.js'), future, future);
    await expect(checks.verifyDelivery()).rejects.toThrow('stale-dist');
  });

  it('forces repair of a reserved journey ID even when the reviewer passes on the first turn', async () => {
    const { root, checks, source, event } = await fixture();
    event(source);
    await checks.settle();
    await writeFile(join(root, 'src/main.js'), reference);
    await writeFile(join(root, 'harness-smoke.txt'), 'NOOBI_GAME_HARNESS_OK');
    await buildFixture(root, source);
    const path = join(root, '.arcove/playtest.json');
    const original = await readFile(path, 'utf8');
    const invalid = JSON.parse(original);
    invalid.journey[0].id = 'launch';
    await writeFile(path, JSON.stringify(invalid));

    const runtime = new CodexAppServer();
    const threads = ['planner', 'writer', 'reviewer'];
    vi.spyOn(runtime, 'startThread').mockImplementation(async () => threads.shift()!);
    vi.spyOn(runtime, 'unsubscribeThread').mockResolvedValue();
    const turns: string[] = [];
    vi.spyOn(runtime, 'startTurn').mockImplementation(async ({ threadId, prompt }) => {
      const turnId = String(turns.push(threadId));
      if (turnId === '4') {
        expect(prompt).toContain('CLI preflight failed');
        expect(prompt).toContain('journey[0].id');
        await writeFile(path, original);
      }
      const text = threadId === 'reviewer'
        ? JSON.stringify({ verdict: 'pass', summary: 'Reviewed.', findings: [] }) : 'Done.';
      queueMicrotask(() => {
        runtime.emit('notification', { method: 'item/completed', params: { threadId, turnId, item: { type: 'agentMessage', text } } });
        runtime.emit('notification', { method: 'turn/completed', params: { threadId, turnId, turn: { id: turnId, status: 'completed' } } });
      });
      return turnId;
    });
    const options: GameHarnessRunOptions = {
      projectId: 'harness-smoke', cwd: root, prompt: 'Check the game.',
      imageGenerationSkill: { name: 'imagegen', path: join(root, 'SKILL.md') },
      refreshImageGenerationRequirement: () => checks.preflight(options),
    };
    const result = await new GameHarness(runtime).run(options);
    expect(turns).toEqual(['planner', 'writer', 'reviewer', 'writer', 'reviewer']);
    expect(result.repairAttempts).toBe(1);
    await expect(checks.verifyDelivery()).resolves.toContain('host-playtest=pending');
  });
});
