import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DynamicToolFunctionSpec } from '../agentRuntime.js';
import { MEDIA_DYNAMIC_TOOLS } from '../mediaToolBroker.js';
import {
  buildToolRegistry,
  resolveInsideRoot,
  truncateToolOutput,
  TOOL_OUTPUT_LIMIT_BYTES,
  type ToolExecutionContext,
} from './tools.js';

function toolByName(name: string) {
  const tool = buildToolRegistry().find((candidate) => candidate.name === name);
  if (!tool) throw new Error(`Missing tool ${name}`);
  return tool;
}

describe('apiAgent tools', () => {
  let root: string;
  let outside: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'noobi-tools-root-'));
    outside = await mkdtemp(join(tmpdir(), 'noobi-tools-outside-'));
  });

  afterEach(async () => {
    await Promise.all([
      rm(root, { recursive: true, force: true }),
      rm(outside, { recursive: true, force: true }),
    ]);
  });

  function context(overrides: Partial<ToolExecutionContext> = {}): ToolExecutionContext {
    return {
      cwd: root,
      sandbox: 'workspace-write',
      threadId: 'thread-1',
      turnId: 'turn-1',
      ...overrides,
    };
  }

  describe('path confinement', () => {
    it('rejects parent escapes and absolute paths', async () => {
      await expect(resolveInsideRoot(root, '../escape.txt')).rejects.toThrow(/escapes/u);
      await expect(resolveInsideRoot(root, 'a/../../escape.txt')).rejects.toThrow(/escapes/u);
      await expect(resolveInsideRoot(root, '/etc/passwd')).rejects.toThrow(/relative/u);
      await expect(resolveInsideRoot(root, '')).rejects.toThrow(/relative/u);
    });

    it('rejects symlink components that leave the workspace', async () => {
      await mkdir(join(outside, 'secret-dir'), { recursive: true });
      await writeFile(join(outside, 'secret-dir', 'secret.txt'), 'top secret');
      await symlink(join(outside, 'secret-dir'), join(root, 'link'));
      await expect(resolveInsideRoot(root, 'link/secret.txt')).rejects.toThrow();
      const result = await toolByName('fs_read')
        .execute(JSON.stringify({ path: 'link/secret.txt' }), context());
      expect(result).toContain('Error:');
      expect(result).not.toContain('top secret');
    });

    it('allows writing new nested files inside the workspace', async () => {
      const result = await toolByName('fs_write').execute(
        JSON.stringify({ path: 'src/deep/new.txt', content: 'ok' }),
        context(),
      );
      expect(result).toContain('Wrote');
    });
  });

  describe('output truncation', () => {
    it('truncates oversized tool output with a marker', () => {
      const big = 'x'.repeat(TOOL_OUTPUT_LIMIT_BYTES + 100);
      const truncated = truncateToolOutput(big);
      expect(truncated.length).toBeLessThan(big.length);
      expect(truncated.endsWith('…[output truncated]')).toBe(true);
    });

    it('bounds fs_read results', async () => {
      await writeFile(join(root, 'big.txt'), 'y'.repeat(TOOL_OUTPUT_LIMIT_BYTES + 64));
      const result = await toolByName('fs_read').execute(
        JSON.stringify({ path: 'big.txt' }),
        context(),
      );
      expect(result.endsWith('…[output truncated]')).toBe(true);
    });
  });

  describe('shell argv policy', () => {
    it('rejects arguments containing shell metacharacters', async () => {
      for (const bad of ['a;b', 'a|b', 'a&&b', '$(whoami)', 'a>b', 'a`b', 'a\nb']) {
        const result = await toolByName('shell').execute(
          JSON.stringify({ command: ['node', '-e', bad] }),
          context(),
        );
        expect(result).toContain('metacharacters');
      }
    });

    it('rejects non-array commands', async () => {
      const result = await toolByName('shell').execute(
        JSON.stringify({ command: 'node -e 1' }),
        context(),
      );
      expect(result).toContain('argv array');
    });

    it('runs clean argv commands with execFile semantics', async () => {
      const result = await toolByName('shell').execute(
        JSON.stringify({ command: [process.execPath, '-e', 'process.stdout.write("ok")'] }),
        context(),
      );
      expect(result).toContain('Command exited with code 0');
      expect(result).toContain('ok');
    });

    it('consults the approval hook and declines without approval', async () => {
      const result = await toolByName('shell').execute(
        JSON.stringify({ command: [process.execPath, '-e', '1'] }),
        context({ approveShell: async () => false }),
      );
      expect(result).toContain('declined');
    });
  });

  describe('sandbox and media seam', () => {
    it('denies mutations in read-only sandbox', async () => {
      const write = await toolByName('fs_write').execute(
        JSON.stringify({ path: 'x.txt', content: 'y' }),
        context({ sandbox: 'read-only' }),
      );
      expect(write).toContain("sandbox 'read-only' denies");
      const shell = await toolByName('shell').execute(
        JSON.stringify({ command: [process.execPath, '-e', '1'] }),
        context({ sandbox: 'read-only' }),
      );
      expect(shell).toContain("sandbox 'read-only' denies");
    });

    it('forwards media tools to the injected executor', async () => {
      const calls: string[] = [];
      const result = await toolByName('arcove_image_generate').execute(
        JSON.stringify({ prompt: 'a sprite' }),
        context({
          mediaExecutor: async (tool, args) => {
            calls.push(`${tool}:${JSON.stringify(args)}`);
            return 'public/assets/sprite.png';
          },
        }),
      );
      expect(result).toBe('public/assets/sprite.png');
      expect(calls).toEqual(['arcove_image_generate:{"prompt":"a sprite"}']);
    });

    it('reports a clear error when no media executor is configured', async () => {
      const result = await toolByName('arcove_asset_list').execute('{}', context());
      expect(result).toContain('not configured');
    });

    it('registers all 7 MEDIA_DYNAMIC_TOOLS with matching descriptions and non-empty inputSchemas', async () => {
      const registry = buildToolRegistry();
      const mediaTools = registry.filter((tool) => tool.name.startsWith('arcove_'));
      const expectedSpecs = MEDIA_DYNAMIC_TOOLS.filter(
        (spec): spec is DynamicToolFunctionSpec => spec.type === 'function',
      );

      expect(mediaTools).toHaveLength(7);
      expect(mediaTools.map((tool) => tool.name)).toEqual(expectedSpecs.map((spec) => spec.name));
      expect(mediaTools.map((tool) => tool.name)).toContain('arcove_asset_plan');

      for (const expected of expectedSpecs) {
        const registered = mediaTools.find((tool) => tool.name === expected.name)!;
        expect(registered.description).toBe(expected.description);
        expect(registered.inputSchema).toEqual(expected.inputSchema);
        const schemaRecord = registered.inputSchema as Record<string, unknown>;
        const properties = schemaRecord.properties as Record<string, unknown>;
        expect(Object.keys(properties).length).toBeGreaterThan(0);
      }

      const planResult = await toolByName('arcove_asset_plan').execute(
        JSON.stringify({ name: 'hero', kind: 'image', prompt: 'pixel hero' }),
        context({
          mediaExecutor: async (tool, args) => JSON.stringify({ tool, planId: `plan_${String(args.name)}` }),
        }),
      );
      expect(JSON.parse(planResult)).toEqual({
        tool: 'arcove_asset_plan',
        planId: 'plan_hero',
      });
    });
  });
});
