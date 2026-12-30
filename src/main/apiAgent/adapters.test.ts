import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApprovalRequest } from '../../shared/contracts.js';
import { ApprovalBroker } from '../approvalBroker.js';
import { AssetPlanStore } from '../assetPlanStore.js';
import { AssetStore } from '../assetStore.js';
import { MediaToolBroker } from '../mediaToolBroker.js';
import {
  APPROVAL_ADAPTER_TIMEOUT_MS,
  createApprovalHandler,
  createBridgedApprovalBroker,
  createBridgedMediaToolBroker,
  createMediaToolExecutor,
  createServerRequestBridge,
  type ApprovalBrokerLike,
} from './adapters.js';
import { buildToolRegistry } from './tools.js';

const tempDirs: string[] = [];

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe('ServerRequestBridge', () => {
  it('captures synthetic api-agent responses and forwards non-bridge IDs to fallback', async () => {
    const fallback = {
      respondToServerRequest: vi.fn(),
      rejectServerRequest: vi.fn(),
    };
    const bridge = createServerRequestBridge(fallback);

    const allocated = bridge.allocateRequest({ tag: 'unit' });
    expect(bridge.pendingCount).toBe(1);
    bridge.respondToServerRequest(allocated.requestId, { ok: true });
    await expect(allocated.promise).resolves.toEqual({ ok: true });
    expect(bridge.pendingCount).toBe(0);
    expect(fallback.respondToServerRequest).not.toHaveBeenCalled();

    bridge.respondToServerRequest(42, { codex: true });
    expect(fallback.respondToServerRequest).toHaveBeenCalledWith(42, { codex: true });

    bridge.rejectServerRequest('codex-req', -32601, 'unsupported');
    expect(fallback.rejectServerRequest).toHaveBeenCalledWith('codex-req', -32601, 'unsupported');
  });

  it('fails closed when an unbridged broker is passed without { bridge }', () => {
    const dummyResponder = {
      respondToServerRequest: vi.fn(),
      rejectServerRequest: vi.fn(),
    };
    const rawApproval = new ApprovalBroker(dummyResponder, () => null);
    expect(() => createApprovalHandler(rawApproval)).toThrow(/ServerRequestBridge/u);

    const rawMedia = new MediaToolBroker({
      server: dummyResponder,
      assetStore: new AssetStore(),
      resolveProject: async () => null,
    });
    expect(() => createMediaToolExecutor(rawMedia)).toThrow(/ServerRequestBridge/u);
  });
});

describe('createMediaToolExecutor', () => {
  it('adapts real MediaToolBroker calls (asset synthesis + listing) end-to-end', async () => {
    const workspace = await makeTempDir('noobi-adapter-media-ws-');
    const storageDir = await makeTempDir('noobi-adapter-media-plans-');
    const assetStore = new AssetStore();
    const assetPlanStore = new AssetPlanStore(join(storageDir, 'asset-plans.json'));
    await assetPlanStore.init();

    const broker = createBridgedMediaToolBroker({
      assetStore,
      assetPlanStore,
      resolveProject: async (threadId) => (
        threadId === 'thread-impl' ? { id: 'proj-1', root: workspace } : null
      ),
    });
    const executor = createMediaToolExecutor(broker);

    const synthOutput = await executor(
      'arcove_audio_synthesize',
      { name: 'coin_pickup', preset: 'pickup', durationSeconds: 0.2, seed: 7 },
      { threadId: 'thread-impl', turnId: 'turn-1', cwd: workspace },
    );
    const synthParsed = JSON.parse(synthOutput) as {
      asset: { name: string; kind: string; relativePath: string };
    };
    expect(synthParsed.asset).toMatchObject({
      name: 'coin_pickup',
      kind: 'audio',
      relativePath: 'public/assets/audio/coin_pickup.wav',
    });

    const listOutput = await executor(
      'arcove_asset_list',
      { kind: 'audio' },
      { threadId: 'thread-impl', turnId: 'turn-1', cwd: workspace },
    );
    const listParsed = JSON.parse(listOutput) as { total: number; assets: Array<{ name: string }> };
    expect(listParsed.total).toBe(1);
    expect(listParsed.assets[0]!.name).toBe('coin_pickup');
  });

  it('fails closed when MediaToolBroker returns success=false or rejects an unknown project/tool', async () => {
    const workspace = await makeTempDir('noobi-adapter-media-fail-');
    const broker = createBridgedMediaToolBroker({
      assetStore: new AssetStore(),
      resolveProject: async (threadId) => (
        threadId === 'thread-ok' ? { id: 'proj-1', root: workspace } : null
      ),
    });
    const executor = createMediaToolExecutor(broker);

    // Unattached thread -> broker responds success=false -> adapter throws Error
    await expect(
      executor('arcove_asset_list', {}, { threadId: 'thread-unknown', turnId: 'turn-1', cwd: workspace }),
    ).rejects.toThrow(/not attached to an active Arcove project/u);

    // Invalid tool arguments -> broker responds success=false -> adapter throws Error
    await expect(
      executor(
        'arcove_asset_register',
        { relativePath: '../outside.png' },
        { threadId: 'thread-ok', turnId: 'turn-1', cwd: workspace },
      ),
    ).rejects.toThrow(/inside public\/assets/u);

    // Verify tools.ts turns adapter rejection into `Error: ...` for the model
    const listTool = buildToolRegistry().find((tool) => tool.name === 'arcove_asset_list')!;
    const toolResult = await listTool.execute('{}', {
      cwd: workspace,
      sandbox: 'workspace-write',
      threadId: 'thread-unknown',
      turnId: 'turn-1',
      mediaExecutor: executor,
    });
    expect(toolResult).toMatch(/^Error: .*not attached/u);
  });

  it('fails closed when broker.handle throws, returns false, or times out', async () => {
    const bridge = createServerRequestBridge();
    const refusingBroker = { handle: () => false };
    const refusingExec = createMediaToolExecutor(refusingBroker, { bridge });
    await expect(
      refusingExec('arcove_asset_list', {}, { threadId: 't1', turnId: 'u1', cwd: '/tmp' }),
    ).rejects.toThrow(/refused/u);

    const throwingBroker = {
      handle: () => {
        throw new Error('broker exploded');
      },
    };
    const throwingExec = createMediaToolExecutor(throwingBroker, { bridge });
    await expect(
      throwingExec('arcove_asset_list', {}, { threadId: 't1', turnId: 'u1', cwd: '/tmp' }),
    ).rejects.toThrow('broker exploded');

    const hangingBroker = { handle: () => true };
    const hangingExec = createMediaToolExecutor(hangingBroker, { bridge, timeoutMs: 25 });
    await expect(
      hangingExec('arcove_asset_list', {}, { threadId: 't1', turnId: 'u1', cwd: '/tmp' }),
    ).rejects.toThrow(/timed out/u);
    expect(bridge.pendingCount).toBe(0);
  });
});

describe('createApprovalHandler', () => {
  it('declines immediately when there is no UI consumer listening on approval', async () => {
    const broker = createBridgedApprovalBroker(() => 'project-1');
    const handler = createApprovalHandler(broker);

    const decision = await handler({
      kind: 'shell',
      threadId: 'thread-1',
      turnId: 'turn-1',
      command: ['npm', 'test'],
    });
    expect(decision).toBe('decline');
  });

  it('declines immediately when hasUiConsumer() reports false even if a listener exists', async () => {
    const broker = createBridgedApprovalBroker(() => 'project-1');
    const seen: ApprovalRequest[] = [];
    broker.on('approval', (approval: ApprovalRequest) => seen.push(approval));
    const handler = createApprovalHandler(broker, { hasUiConsumer: () => false });

    const decision = await handler({
      kind: 'shell',
      threadId: 'thread-1',
      turnId: 'turn-1',
      command: ['npm', 'test'],
    });
    expect(decision).toBe('decline');
    expect(seen).toHaveLength(0);
  });

  it('emits an ApprovalRequest matching ApprovalBroker modal shape, redacts secrets, and resolves accept/decline', async () => {
    const broker = createBridgedApprovalBroker((threadId) => (
      threadId === 'thread-1' ? 'project-99' : null
    ));
    const received: ApprovalRequest[] = [];
    broker.on('approval', (approval: ApprovalRequest) => {
      received.push(approval);
    });
    const handler = createApprovalHandler(broker);

    const pendingAccept = handler({
      kind: 'shell',
      threadId: 'thread-1',
      turnId: 'turn-1',
      command: ['node', '-e', 'console.log("sk-secretkey123456")'],
    });

    expect(received).toHaveLength(1);
    const first = received[0]!;
    expect(first).toMatchObject({
      projectId: 'project-99',
      kind: 'command',
      method: 'item/commandExecution/requestApproval',
      title: '允许执行命令？',
    });
    expect(first.summary).not.toContain('sk-secretkey123456');
    expect(JSON.stringify(first.details)).not.toContain('sk-secretkey123456');
    expect(first.summary).toContain('sk-[redacted]');

    broker.resolve(first.token, 'accept');
    await expect(pendingAccept).resolves.toBe('accept');

    const pendingDecline = handler({
      kind: 'shell',
      threadId: 'thread-1',
      turnId: 'turn-2',
      command: ['npm', 'run', 'build'],
    });
    expect(received).toHaveLength(2);
    broker.resolve(received[1]!.token, 'decline');
    await expect(pendingDecline).resolves.toBe('decline');
  });

  it('declines after the 2-minute ApprovalBroker timeout policy', async () => {
    vi.useFakeTimers();
    const broker = createBridgedApprovalBroker(() => 'project-1');
    const expiredTokens: string[] = [];
    broker.on('approval', () => {
      // UI listener present, user never clicks
    });
    broker.on('expired', (approval: ApprovalRequest) => {
      expiredTokens.push(approval.token);
    });

    const handler = createApprovalHandler(broker);
    const decisionPromise = handler({
      kind: 'shell',
      threadId: 'thread-1',
      turnId: 'turn-1',
      command: ['npm', 'test'],
    });

    await vi.advanceTimersByTimeAsync(APPROVAL_ADAPTER_TIMEOUT_MS);
    await expect(decisionPromise).resolves.toBe('decline');
    expect(expiredTokens).toHaveLength(1);
  });

  it('declines cleanly when ApprovalBroker.invalidateAll() closes pending prompts', async () => {
    const broker = createBridgedApprovalBroker(() => 'project-1');
    broker.on('approval', () => {
      // UI listener present
    });
    const handler = createApprovalHandler(broker);

    const pending = handler({
      kind: 'shell',
      threadId: 'thread-1',
      turnId: 'turn-1',
      command: ['npm', 'test'],
    });

    broker.invalidateAll();
    await expect(pending).resolves.toBe('decline');
  });

  it('fails closed without swallowing broker exceptions or malformed payloads', async () => {
    const bridge = createServerRequestBridge();
    const emitter = new EventEmitter();
    const throwingBroker: ApprovalBrokerLike = {
      handle: () => {
        throw new Error('approval broker crashed');
      },
      resolveFromServer: vi.fn(),
      listenerCount: (event) => emitter.listenerCount(event),
      on: (event, listener) => {
        emitter.on(event, listener);
        return throwingBroker as unknown as ApprovalBroker;
      },
      removeListener: (event, listener) => {
        emitter.removeListener(event, listener);
        return throwingBroker as unknown as ApprovalBroker;
      },
    };
    emitter.on('approval', () => {});
    const handler = createApprovalHandler(throwingBroker, { bridge });

    await expect(
      handler({
        kind: 'shell',
        threadId: 'thread-1',
        turnId: 'turn-1',
        command: ['npm', 'test'],
      }),
    ).rejects.toThrow('approval broker crashed');
    expect(bridge.pendingCount).toBe(0);
  });
});
