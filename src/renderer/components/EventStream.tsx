import {
  AlertTriangle,
  Bot,
  Brain,
  ChevronDown,
  CircleDot,
  FileCode2,
  FileText,
  ListChecks,
  ShieldCheck,
  Terminal,
  UserRound,
} from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';

import type { AgentEvent, ProjectRecord } from '../../shared/contracts';
import { formatEventTitleForDisplay } from '../toolDisplayLabels';
import { EVENT_KIND_LABELS } from '../ui';

interface EventStreamProps {
  project: ProjectRecord;
  events: readonly AgentEvent[];
  compact?: boolean;
}

const EVENT_ICONS = {
  user: UserRound,
  lifecycle: CircleDot,
  assistant: Bot,
  thought: Brain,
  tool: Terminal,
  file: FileCode2,
  plan: ListChecks,
  approval: ShieldCheck,
  error: AlertTriangle,
} as const;

export function EventStream({ project, events, compact = true }: EventStreamProps) {
  const streamRef = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const [briefOpen, setBriefOpen] = useState<boolean | null>(null);
  const isBriefExpanded = briefOpen ?? (events.length === 0 && project.status === 'draft');

  useEffect(() => {
    setBriefOpen(null);
  }, [project.id]);

  useEffect(() => {
    const stream = streamRef.current;
    if (!stream) return;
    const frame = requestAnimationFrame(() => {
      stream.scrollTop = stream.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [events.length, events.at(-1)?.message, project.id]);

  return (
    <div className={`event-stream${compact ? ' is-compact-stream' : ''}`} ref={streamRef} aria-live="polite">
      <article className={`brief-card${isBriefExpanded ? ' is-open' : ' is-collapsed'}`}>
        <button
          className="brief-drawer-trigger"
          type="button"
          aria-expanded={isBriefExpanded}
          onClick={() => setBriefOpen(!isBriefExpanded)}
        >
          <span className="brief-drawer-badge">
            <FileText size={13} />
            创意简报
          </span>
          <span className="brief-drawer-summary">{project.idea}</span>
          <ChevronDown size={14} className={isBriefExpanded ? 'is-open' : ''} />
        </button>
        {isBriefExpanded ? (
          <div className="brief-drawer-body">
            <p>{project.idea}</p>
            <footer>
              <span title={project.root}>{project.root.split(/[/\\]/u).at(-1)}</span>
              <time dateTime={project.createdAt}>
                {new Date(project.createdAt).toLocaleString('zh-CN')}
              </time>
            </footer>
          </div>
        ) : null}
      </article>

      {events.length === 0 ? (
        <div className="stream-empty">
          <CircleDot size={20} />
          <strong>{project.status === 'draft' ? 'Agent 等待启动' : '等待新的制作事件'}</strong>
          <p>
            {project.status === 'draft'
              ? '启动后，这里会按阶段归纳计划、工具调用与验证进展。'
              : '在下方输入调整想法，制作进展会实时同步到这里。'}
          </p>
        </div>
      ) : null}

      <div className="event-list">
        {events.map((event) => {
          const Icon = EVENT_ICONS[event.kind];
          const collapseThreshold = compact ? 180 : 520;
          const isLong = event.message.length > collapseThreshold || (compact && event.message.split('\n').length > 4);
          const isExpanded = expanded[event.id] === true;
          return (
            <article
              className={`event-row event-${event.kind} ${event.isDelta ? 'is-streaming' : ''}`}
              key={event.id}
            >
              <div className="event-rail" aria-hidden="true">
                <span>
                  <Icon size={13} />
                </span>
              </div>
              <div className="event-card">
                <header>
                  <div>
                    <span className="event-kind">
                      {EVENT_KIND_LABELS[event.kind]}
                    </span>
                    <strong>{formatEventTitleForDisplay(event.title)}</strong>
                  </div>
                  <time dateTime={event.timestamp}>
                    {new Date(event.timestamp).toLocaleTimeString('zh-CN', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                      hour12: false,
                    })}
                  </time>
                </header>
                {!compact && event.method ? <code>{event.method}</code> : null}
                <pre className={isLong && !isExpanded ? 'is-collapsed' : ''}>
                  {event.message}
                </pre>
                {isLong ? (
                  <button
                    className="event-expand"
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() =>
                      setExpanded((current) => ({
                        ...current,
                        [event.id]: !isExpanded,
                      }))
                    }
                  >
                    <ChevronDown
                      size={13}
                      className={isExpanded ? 'is-open' : ''}
                    />
                    {isExpanded ? '收起详情' : '展开详情'}
                  </button>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>

      {project.status === 'running' ? (
        <div className="live-indicator">
          <span className="pulse" />
          正在制作
        </div>
      ) : null}
    </div>
  );
}
