import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentEvent } from '../../shared/contracts.js';
import { GameHarness, type GameHarnessThreadEvent } from '../gameHarness.js';
import { ApiAgentRuntime } from './apiAgentRuntime.js';
import type {
  CallOptions,
  ChatCompletionClient,
  ChatCompletionRequest,
  ChatCompletionResult,
  StreamDelta,
} from './llmClient.js';

interface ScriptedLlmStep {
  label: string;
  content?: string | null;
  toolCalls?: Array<{ name: string; arguments: Record<string, unknown> }>;
}

/**
 * Deterministic offline ChatCompletionClient that streams text deltas and
 * tool_calls identically to ChatLlmClient, recording every request sent by
 * ApiAgentRuntime across Planner, Implementer, Repair, and Reviewer turns.
 */
class ScriptedHarnessLlmClient implements ChatCompletionClient {
  readonly requests: ChatCompletionRequest[] = [];
  readonly #queue: ScriptedLlmStep[] = [];

  enqueue(...steps: ScriptedLlmStep[]): void {
    this.#queue.push(...steps);
  }

  get remainingSteps(): number {
    return this.#queue.length;
  }

  async createChatCompletion(request: ChatCompletionRequest): Promise<ChatCompletionResult> {
    return this.#next(request);
  }

  async createChatCompletionStream(
    request: ChatCompletionRequest,
    onDelta?: (delta: StreamDelta) => void,
    _options?: CallOptions,
  ): Promise<ChatCompletionResult> {
    return this.#next(request, onDelta);
  }

  async #next(
    request: ChatCompletionRequest,
    onDelta?: (delta: StreamDelta) => void,
  ): Promise<ChatCompletionResult> {
    this.requests.push(structuredClone(request));
    const step = this.#queue.shift();
    if (!step) {
      throw new Error(`ScriptedHarnessLlmClient exhausted after ${this.requests.length - 1} steps`);
    }
    const content = step.content ?? null;
    if (content) {
      // Emit in two chunks to exercise GameHarness delta -> completed handling.
      const midpoint = Math.max(1, Math.floor(content.length / 2));
      onDelta?.({ text: content.slice(0, midpoint) });
      if (midpoint < content.length) {
        onDelta?.({ text: content.slice(midpoint) });
      }
    }
    return {
      message: {
        role: 'assistant',
        content,
        toolCalls: (step.toolCalls ?? []).map((call, index) => ({
          id: `call_${this.requests.length}_${index}`,
          type: 'function' as const,
          function: {
            name: call.name,
            arguments: JSON.stringify(call.arguments),
          },
        })),
      },
      finishReason: step.toolCalls?.length ? 'tool_calls' : 'stop',
      raw: { step: step.label },
    };
  }
}

describe('ApiAgentRuntime + GameHarness integration', () => {
  let workspace: string;
  let storageDir: string;
  let client: ScriptedHarnessLlmClient;

  beforeEach(async () => {
    workspace = await mkdtemp(join(tmpdir(), 'noobi-harness-apiagent-ws-'));
    storageDir = await mkdtemp(join(tmpdir(), 'noobi-harness-apiagent-store-'));
    client = new ScriptedHarnessLlmClient();
  });

  afterEach(async () => {
    await Promise.all([
      rm(workspace, { recursive: true, force: true }),
      rm(storageDir, { recursive: true, force: true }),
    ]);
  });

  it('drives a complete single-pass GameHarness run (Planner -> Implementer fs_write -> Reviewer pass)', async () => {
    const mediaExecutor = vi.fn(async (tool: string) => JSON.stringify({
      asset: {
        name: 'hero',
        kind: 'image',
        source: 'generated',
        relativePath: 'public/assets/images/hero.png',
        tool,
      },
    }));
    const onApprovalRequest = vi.fn(async () => 'accept' as const);

    const runtime = new ApiAgentRuntime({
      storageDir,
      client,
      defaultModel: 'mock-game-coder',
      mediaExecutor,
      onApprovalRequest,
    });

    client.enqueue(
      // 1. Planner (read-only): inspects workspace and outputs plan text.
      {
        label: 'planner-list',
        toolCalls: [{ name: 'fs_list', arguments: {} }],
      },
      {
        label: 'planner-plan',
        content: [
          '1. Generate hero sprite via arcove_image_generate.',
          '2. Write playable entry src/game.js and index.html.',
          '<animation_needs_assessment generation="not-needed" presentation="2d">Programmatic motion</animation_needs_assessment>',
        ].join('\n'),
      },
      // 2. Implementer (workspace-write): calls media tool + fs_write, then summarizes.
      {
        label: 'implementer-tools',
        toolCalls: [
          {
            name: 'arcove_image_generate',
            arguments: { name: 'hero', prompt: 'pixel platypus hero' },
          },
          {
            name: 'fs_write',
            arguments: {
              path: 'src/game.js',
              content: 'export const HERO_SPRITE = "public/assets/images/hero.png";\nexport function startGame() { return true; }\n',
            },
          },
        ],
      },
      {
        label: 'implementer-summary',
        content: 'Implemented src/game.js and integrated generated hero sprite.',
      },
      // 3. Reviewer (read-only): inspects written file and returns strict pass JSON.
      {
        label: 'reviewer-read',
        toolCalls: [{ name: 'fs_read', arguments: { path: 'src/game.js' } }],
      },
      {
        label: 'reviewer-verdict',
        content: JSON.stringify({
          verdict: 'pass',
          summary: 'Playable slice and generated hero reference verified.',
          findings: [],
        }),
      },
    );

    const harness = new GameHarness(runtime);
    const events: AgentEvent[] = [];
    const threads: GameHarnessThreadEvent[] = [];
    harness.on('event', (event: AgentEvent) => events.push(event));
    harness.on('thread', (thread: GameHarnessThreadEvent) => threads.push(thread));

    try {
      const result = await harness.run({
        projectId: 'proj-pass-1',
        cwd: workspace,
        prompt: 'Create a minimal 2D action game with a hero sprite.',
        imageGenerationRoute: 'configured-api',
        imageGenerationRequirement: {
          state: 'trusted-and-referenced',
          relativePath: 'public/assets/images/hero.png',
        },
      });

      expect(result.review.verdict).toBe('pass');
      expect(result.repairAttempts).toBe(0);
      expect(result.repaired).toBe(false);
      expect(client.remainingSteps).toBe(0);

      const methods = events.map((event) => event.method);
      expect(methods).toEqual([
        'harness/run/started',
        'harness/planner/started',
        'harness/planner/completed',
        'harness/implementer/started',
        'harness/implementer/completed',
        'harness/reviewer/started',
        'harness/reviewer/pass',
        'harness/run/delivery-verified',
      ]);

      const writtenGame = await readFile(join(workspace, 'src', 'game.js'), 'utf8');
      expect(writtenGame).toContain('HERO_SPRITE = "public/assets/images/hero.png"');
      expect(mediaExecutor).toHaveBeenCalledTimes(1);

      expect(threads.map((t) => ({ role: t.role, ephemeral: t.ephemeral }))).toEqual([
        { role: 'planner', ephemeral: true },
        { role: 'implementer', ephemeral: false },
        { role: 'reviewer', ephemeral: true },
      ]);

      // Durable Implementer thread JSONL must exist on disk for future resumeThread().
      const persistedRollout = await readFile(join(storageDir, `${result.threadId}.jsonl`), 'utf8');
      expect(persistedRollout).toContain('src/game.js');
    } finally {
      await runtime.stop();
    }
  });

  it('drives a bounded repair loop (Reviewer repair -> Implementer repair on same thread -> Reviewer pass)', async () => {
    const mediaExecutor = vi.fn(async () => '{"total":1,"assets":[]}');
    const approvedCommands: string[][] = [];
    const onApprovalRequest = vi.fn(async (req: { command: string[] }) => {
      approvedCommands.push(req.command);
      return 'accept' as const;
    });

    const runtime = new ApiAgentRuntime({
      storageDir,
      client,
      defaultModel: 'mock-game-coder',
      mediaExecutor,
      onApprovalRequest,
    });

    client.enqueue(
      // 1. Planner
      {
        label: 'planner-plan',
        content: 'Plan: create src/main.js with start and restart controls.',
      },
      // 2. Implementer (initial pass: forgets restartGame())
      {
        label: 'implementer-initial-write',
        toolCalls: [
          {
            name: 'fs_write',
            arguments: {
              path: 'src/main.js',
              content: 'export function startGame() { return "running"; }\n',
            },
          },
        ],
      },
      {
        label: 'implementer-initial-done',
        content: 'Wrote initial src/main.js.',
      },
      // 3. Reviewer (1st check: requests repair)
      {
        label: 'reviewer-first-repair',
        content: JSON.stringify({
          verdict: 'repair',
          summary: 'Missing restart control handler.',
          findings: ['Export restartGame() from src/main.js so the player can restart.'],
        }),
      },
      // 4. Implementer repair turn (1/3) on the SAME durable thread: patches file + runs node syntax check
      {
        label: 'implementer-repair-patch',
        toolCalls: [
          {
            name: 'fs_patch',
            arguments: {
              path: 'src/main.js',
              find: 'export function startGame() { return "running"; }',
              replace: 'export function startGame() { return "running"; }\nexport function restartGame() { return "restarted"; }',
            },
          },
          {
            name: 'shell',
            arguments: {
              command: [process.execPath, '-e', 'process.stdout.write("syntax-ok")'],
            },
          },
        ],
      },
      {
        label: 'implementer-repair-done',
        content: 'Added restartGame() to src/main.js and verified.',
      },
      // 5. Reviewer re-review: verifies disk file and returns pass
      {
        label: 'reviewer-reread',
        toolCalls: [{ name: 'fs_read', arguments: { path: 'src/main.js' } }],
      },
      {
        label: 'reviewer-second-pass',
        content: JSON.stringify({
          verdict: 'pass',
          summary: 'restartGame() is now present and verified.',
          findings: [],
        }),
      },
    );

    const harness = new GameHarness(runtime);
    const events: AgentEvent[] = [];
    harness.on('event', (event: AgentEvent) => events.push(event));

    try {
      const result = await harness.run({
        projectId: 'proj-repair-1',
        cwd: workspace,
        prompt: 'Build a game with start and restart.',
        imageGenerationRoute: 'configured-api',
        imageGenerationRequirement: {
          state: 'trusted-and-referenced',
          relativePath: 'public/assets/images/hero.png',
        },
      });

      expect(result.review.verdict).toBe('pass');
      expect(result.repairAttempts).toBe(1);
      expect(result.repaired).toBe(true);
      expect(result.repairs).toHaveLength(1);
      expect(result.repairs[0]!.threadId).toBe(result.threadId);
      expect(client.remainingSteps).toBe(0);

      const methods = events.map((event) => event.method);
      expect(methods).toEqual([
        'harness/run/started',
        'harness/planner/started',
        'harness/planner/completed',
        'harness/implementer/started',
        'harness/implementer/completed',
        'harness/reviewer/started',
        'harness/reviewer/repair',
        'harness/repair/attempt-started',
        'harness/repair/attempt-completed',
        'harness/reviewer/post-repair-pass',
        'harness/run/delivery-verified',
      ]);

      const finalCode = await readFile(join(workspace, 'src', 'main.js'), 'utf8');
      expect(finalCode).toContain('export function startGame()');
      expect(finalCode).toContain('export function restartGame()');
      expect(approvedCommands).toHaveLength(1);
    } finally {
      await runtime.stop();
    }
  });
});
