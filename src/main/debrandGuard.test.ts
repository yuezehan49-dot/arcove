import { EventEmitter } from 'node:events';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';

import type { AgentRuntime, StartThreadOptions, StartTurnOptions } from './agentRuntime.js';
import { buildToolRegistry } from './apiAgent/tools.js';
import { notificationToEvent } from './eventMapper.js';
import { GameHarness } from './gameHarness.js';
import { MEDIA_DYNAMIC_TOOLS } from './mediaToolBroker.js';
import { generateProceduralProjectIcon } from './projectIcon.js';
import { createWorkspaceTemplate, synchronizeWorkspaceHostPolicy } from './workspaceTemplate.js';
import {
  ARCOVE_TOOL_DISPLAY_LABELS,
  formatEventTitleForDisplay,
  formatToolDisplayLabel,
} from '../renderer/toolDisplayLabels.js';
import type { ProjectRecord } from '../shared/contracts.js';

const FORBIDDEN_BRAND = /noobi/iu;
const tempRoots: string[] = [];

/**
 * Explicit allowlist of non-rendered internal identifiers inside `src/renderer/**`.
 * Every entry here is an internal CSS selector, DOM anchor ID, CSS custom property,
 * or state discriminator key — never visible text rendered to the user.
 * Documented item-by-item in `docs/debrand-audit.md`.
 */
const ALLOWED_RENDERER_INTERNAL_LITERALS = new Set([
  'noobi',
  'noobi_api',
  'mini-noobi',
  'project-noobi-crew-editor',
  'noobi-character-step-title',
  '.noobi-crew-grid',
  '--noobi-pivot-x',
  '--noobi-pivot-y',
]);

afterEach(async () => {
  await Promise.all(tempRoots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function walkFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...await walkFiles(full));
    } else if (entry.isFile()) {
      files.push(full);
    }
  }
  return files;
}

class PromptAuditRuntime extends EventEmitter implements AgentRuntime {
  readonly threads: StartThreadOptions[] = [];
  readonly turns: StartTurnOptions[] = [];
  readonly #responses = [
    'Plan ready.',
    'Implemented game.',
    JSON.stringify({ verdict: 'repair', summary: 'Fix sprite.', findings: ['Add sprite.'] }),
    'Repaired sprite.',
    JSON.stringify({ verdict: 'pass', summary: 'All good.', findings: [] }),
  ];

  async startThread(options: StartThreadOptions): Promise<string> {
    this.threads.push(structuredClone(options));
    return `thread-${this.threads.length}`;
  }

  async resumeThread(threadId: string, options: StartThreadOptions): Promise<string> {
    this.threads.push(structuredClone(options));
    return threadId;
  }

  async startTurn(options: StartTurnOptions): Promise<string> {
    const idx = this.turns.length;
    const turnId = `turn-${idx + 1}`;
    const text = this.#responses[idx] ?? '';
    this.turns.push(structuredClone(options));
    queueMicrotask(() => {
      this.emit('notification', {
        method: 'item/completed',
        params: { threadId: options.threadId, turnId, item: { type: 'agentMessage', text } },
      });
      this.emit('notification', {
        method: 'turn/completed',
        params: { threadId: options.threadId, turnId, turn: { id: turnId, status: 'completed' } },
      });
    });
    return turnId;
  }

  async runTurn(options: StartTurnOptions) {
    const turnId = await this.startTurn(options);
    return { turnId, status: 'completed', text: 'OK', raw: null };
  }

  async interruptTurn(): Promise<void> {}
  async unsubscribeThread(): Promise<void> {}
  async stop(): Promise<void> {}
}

describe('Arcove debrand anti-regression gate', () => {
  it('finds zero user-visible /noobi/i literals across all src/renderer TS/TSX/HTML files', async () => {
    const rendererRoot = resolve('src/renderer');
    const allFiles = await walkFiles(rendererRoot);
    const violations: string[] = [];

    const indexHtml = await readFile(join(rendererRoot, 'index.html'), 'utf8');
    if (FORBIDDEN_BRAND.test(indexHtml)) {
      violations.push('src/renderer/index.html contains forbidden legacy brand text');
    }

    for (const file of allFiles) {
      if (file.endsWith('.test.ts') || file.endsWith('.test.tsx')) continue;
      if (!file.endsWith('.ts') && !file.endsWith('.tsx')) continue;

      const sourceText = await readFile(file, 'utf8');
      const sourceFile = ts.createSourceFile(
        file,
        sourceText,
        ts.ScriptTarget.Latest,
        true,
        file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
      );

      const visit = (node: ts.Node): void => {
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
        if (ts.isJsxAttribute(node)) {
          const attrName = node.name.getText(sourceFile);
          // Internal CSS class selectors and data-noobi-* DOM hooks are never rendered as text.
          if (attrName === 'className' || attrName.startsWith('data-noobi')) return;
        }
        if (
          ts.isJsxText(node)
          || ts.isStringLiteral(node)
          || ts.isNoSubstitutionTemplateLiteral(node)
          || ts.isTemplateHead(node)
          || ts.isTemplateMiddle(node)
          || ts.isTemplateTail(node)
        ) {
          const value = node.text.trim();
          if (value && FORBIDDEN_BRAND.test(value) && !ALLOWED_RENDERER_INTERNAL_LITERALS.has(value)) {
            const pos = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
            violations.push(`${relative(process.cwd(), file)}:${pos.line + 1} -> ${JSON.stringify(value)}`);
          }
        }
        ts.forEachChild(node, visit);
      };

      visit(sourceFile);
    }

    expect(violations).toEqual([]);
  });

  it('generates Web and Godot workspace templates and icons with zero /noobi/i in paths or file contents', async () => {
    for (const engine of ['web', 'godot'] as const) {
      const workspace = await mkdtemp(join(tmpdir(), `arcove-debrand-${engine}-`));
      tempRoots.push(workspace);

      await createWorkspaceTemplate(workspace, {
        id: `proj-${engine}`,
        name: 'Starlight Harbor',
        idea: '探索星环岛屿并收集潮汐灯火。',
        createdAt: '2026-12-30T00:00:00.000Z',
        model: null,
        targetFrameRate: 60,
        engine,
      });
      await synchronizeWorkspaceHostPolicy(workspace, {
        id: `proj-${engine}`,
        targetFrameRate: 60,
      });

      const icon = await generateProceduralProjectIcon({
        id: `proj-${engine}`,
        name: 'Starlight Harbor',
        pinned: false,
        idea: '探索星环岛屿',
        root: workspace,
        createdAt: '2026-12-30T00:00:00.000Z',
        updatedAt: '2026-12-30T00:00:00.000Z',
        status: 'draft',
        stage: 'brief',
        engine,
        agentRuntime: 'codex',
        targetFrameRate: 60,
        noobiPackOverrideId: null,
        noobiCrewOverride: null,
        model: null,
        threadId: null,
        toolsetVersion: 9,
        activeTurnId: null,
        lastError: null,
        icon: null,
      } as ProjectRecord);
      expect(icon.path).toBe('.arcove/icon.png');

      const generatedFiles = await walkFiles(workspace);
      const violations: string[] = [];
      for (const file of generatedFiles) {
        const rel = relative(workspace, file).replaceAll('\\', '/');
        if (FORBIDDEN_BRAND.test(rel)) {
          violations.push(`path:${engine}:${rel}`);
        }
        if (!rel.endsWith('.png')) {
          const content = await readFile(file, 'utf8');
          if (FORBIDDEN_BRAND.test(content)) {
            violations.push(`content:${engine}:${rel}`);
          }
        }
      }
      expect(violations).toEqual([]);
    }
  });

  it('keeps tool protocol definitions, display mappings, event titles, and Harness prompts free of /noobi/i', async () => {
    expect(JSON.stringify(MEDIA_DYNAMIC_TOOLS)).not.toMatch(FORBIDDEN_BRAND);
    expect(MEDIA_DYNAMIC_TOOLS.map((tool) => tool.name)).toEqual([
      'arcove_asset_list',
      'arcove_asset_plan',
      'arcove_asset_register',
      'arcove_audio_synthesize',
      'arcove_image_generate',
      'arcove_audio_generate',
      'arcove_model3d_generate',
    ]);

    const apiTools = buildToolRegistry();
    expect(JSON.stringify(apiTools)).not.toMatch(FORBIDDEN_BRAND);

    expect(JSON.stringify(ARCOVE_TOOL_DISPLAY_LABELS)).not.toMatch(FORBIDDEN_BRAND);
    for (const tool of MEDIA_DYNAMIC_TOOLS) {
      const label = formatToolDisplayLabel(tool.name);
      expect(label).not.toMatch(FORBIDDEN_BRAND);
      expect(label).not.toContain('arcove_');

      const mappedEvent = notificationToEvent(
        {
          method: 'item/completed',
          params: {
            threadId: 't1',
            turnId: 'u1',
            item: { id: 'i1', type: 'dynamicToolCall', tool: tool.name, status: 'completed', success: true },
          },
        },
        { projectId: 'p1', role: 'implementer' },
        'assets',
      );
      expect(mappedEvent?.title).not.toMatch(FORBIDDEN_BRAND);
      expect(mappedEvent?.title).not.toContain('arcove_');
    }

    // Even historical persisted event titles are translated to clean Chinese labels.
    expect(formatEventTitleForDisplay('实现 Agent · 素材工具 arcove_image_generate'))
      .toBe('实现 Agent · 素材工具 生成图片');

    const auditRuntime = new PromptAuditRuntime();
    const harness = new GameHarness(auditRuntime);
    await harness.run({
      projectId: 'proj-audit',
      cwd: '/tmp/proj-audit',
      prompt: 'Make a card game.',
      imageGenerationRoute: 'configured-api',
    });

    for (const thread of auditRuntime.threads) {
      expect(thread.developerInstructions ?? '').not.toMatch(FORBIDDEN_BRAND);
    }
    for (const turn of auditRuntime.turns) {
      expect(turn.prompt).not.toMatch(FORBIDDEN_BRAND);
    }
  });
});
