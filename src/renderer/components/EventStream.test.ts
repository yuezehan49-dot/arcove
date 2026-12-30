import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import type { AgentEvent, ProjectRecord } from '../../shared/contracts';
import { EventStream } from './EventStream';
import { formatEventTitleForDisplay } from '../toolDisplayLabels';

const baseProject = {
  id: 'proj-clean-ui',
  name: 'Signal Garden',
  pinned: false,
  idea: '操控信号采集器收集五个能量节点。',
  root: '/tmp/signal-garden',
  createdAt: '2026-12-30T00:00:00.000Z',
  updatedAt: '2026-12-30T00:00:00.000Z',
  status: 'draft',
  stage: 'brief',
  engine: 'web',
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
} as ProjectRecord;

const sampleToolEvent: AgentEvent = {
  id: 'evt-1',
  projectId: 'proj-clean-ui',
  timestamp: '2026-12-30T00:01:00.000Z',
  stage: 'assets',
  kind: 'tool',
  title: '素材工具 arcove_image_generate',
  message: '已生成主角精灵图 public/assets/images/hero.png',
  method: 'item/completed',
};

describe('EventStream clean mode & collapsible brief drawer', () => {
  it('keeps one separator for current and historical tool titles', () => {
    for (const title of ['素材工具 arcove_image_generate', '素材工具 · 生成图片', '素材工具  ·  arcove_image_generate']) {
      expect(formatEventTitleForDisplay(title)).toBe('素材工具 · 生成图片');
    }
    expect(formatEventTitleForDisplay('工具 · fs_read')).toBe('工具 · 读取文件');
    expect(formatEventTitleForDisplay('生成图片')).toBe('生成图片');
  });

  it('collapses a long message only in compact mode and keeps the full text accessible', () => {
    const message = '完成素材准备。'.repeat(36);
    const render = (compact: boolean) => renderToStaticMarkup(
      createElement(EventStream, { project: baseProject, events: [{ ...sampleToolEvent, message }], compact }),
    );
    expect(render(true)).toContain('class="event-expand" type="button" aria-expanded="false"');
    expect(render(true)).toContain(message);
    expect(render(false)).not.toContain('class="event-expand"');
  });

  it('keeps the creative brief drawer open for a fresh draft with no events', () => {
    const markup = renderToStaticMarkup(
      createElement(EventStream, { project: baseProject, events: [] }),
    );
    expect(markup).toContain('brief-card is-open');
    expect(markup).toContain('aria-expanded="true"');
    expect(markup).toContain('操控信号采集器收集五个能量节点。');
  });

  it('auto-collapses the creative brief drawer and hides raw RPC method codes in compact mode', () => {
    const markup = renderToStaticMarkup(
      createElement(EventStream, {
        project: { ...baseProject, status: 'running', stage: 'assets' },
        events: [sampleToolEvent],
        compact: true,
      }),
    );
    expect(markup).toContain('is-compact-stream');
    expect(markup).toContain('brief-card is-collapsed');
    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain('素材工具 · 生成图片');
    expect(markup).not.toContain('<code>item/completed</code>');
  });

  it('reveals raw RPC method codes when switched to detailed mode', () => {
    const markup = renderToStaticMarkup(
      createElement(EventStream, {
        project: { ...baseProject, status: 'running', stage: 'assets' },
        events: [sampleToolEvent],
        compact: false,
      }),
    );
    expect(markup).not.toContain('is-compact-stream');
    expect(markup).toContain('<code>item/completed</code>');
  });
});
