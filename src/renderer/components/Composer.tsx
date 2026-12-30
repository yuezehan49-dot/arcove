import { ArrowUp, Play, Square, WandSparkles } from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';

import type {
  AppSettings,
  ModelOption,
  ProjectRecord,
} from '../../shared/contracts';
import { isReasoningEffort } from '../../shared/contracts';
import { modelOptionFor } from '../../shared/modelCatalog';
import { AssetRequirement } from './AssetRequirement';
import { ModelPicker } from './ModelPicker';

interface ComposerProps {
  project: ProjectRecord;
  models: readonly ModelOption[];
  modelSettings?: {
    providerId?: string;
    providerUpdatedAt?: string;
    defaultModel: string | null;
    onConfigure: () => void;
    onSave: (model: string | null, effort: string | null) => Promise<void>;
  };
  settings: AppSettings;
  imageGenerationAvailable: boolean;
  disabled?: boolean;
  onRun: (
    prompt: string,
    model: string | null,
    effort: string | null,
  ) => Promise<void>;
  onStop: () => Promise<void>;
}

export type ComposerActionMode = 'send' | 'stop' | 'resume';

interface QueuedRun {
  projectId: string;
  prompt: string;
  model: string | null;
  effort: string | null;
}

export function composerActionMode(
  running: boolean,
  prompt: string,
  resumable: boolean,
): ComposerActionMode {
  if (prompt.trim()) return 'send';
  if (running) return 'stop';
  return resumable ? 'resume' : 'send';
}

export function Composer({
  project,
  models,
  modelSettings,
  settings,
  imageGenerationAvailable,
  disabled = false,
  onRun,
  onStop,
}: ComposerProps) {
  const [prompt, setPrompt] = useState('');
  const [savingModel, setSavingModel] = useState(false);
  const providerId = modelSettings?.providerId;
  const defaultModel = modelSettings?.defaultModel ?? settings.defaultModel;
  const model = project.model ?? defaultModel ?? '';
  const directApi = project.agentRuntime === 'api';
  const activeModel = useMemo(
    () => modelOptionFor(model, models, Boolean(providerId), directApi),
    [model, models, providerId, directApi],
  );
  const requestedEffort = project.modelEffort ?? settings.defaultEffort;
  const effort = activeModel?.efforts.includes(requestedEffort) ? requestedEffort : activeModel?.defaultEffort;
  const [queuedRun, setQueuedRun] = useState<QueuedRun | null>(null);
  const queuedRunRef = useRef(false);
  const running = project.status === 'running';
  const sendDisabled = disabled || savingModel || !activeModel;
  const resumable = Boolean(project.threadId) || project.status === 'stopped';
  const actionMode = composerActionMode(running, prompt, resumable);

  useEffect(() => {
    setPrompt('');
    setQueuedRun(null);
    queuedRunRef.current = false;
  }, [project.id]);

  async function saveSelection(id: string | null, level: string | null) {
    if (!modelSettings || running || savingModel) return;
    const next = modelOptionFor(id ?? defaultModel ?? '', models, Boolean(providerId), directApi);
    const nextEffort = isReasoningEffort(level) && next?.efforts.includes(level) ? level : null;
    if (id === project.model && nextEffort === (project.modelEffort ?? null)) return;
    setSavingModel(true);
    try {
      await modelSettings.onSave(id, nextEffort);
    } finally {
      setSavingModel(false);
    }
  }

  useEffect(() => {
    if (running || disabled || !queuedRun || queuedRunRef.current) return;
    if (queuedRun.projectId !== project.id) {
      setQueuedRun(null);
      return;
    }
    const nextRun = queuedRun;
    queuedRunRef.current = true;
    void onRun(nextRun.prompt, nextRun.model, nextRun.effort)
      .then(() => {
        setQueuedRun((current) => (current === nextRun ? null : current));
      })
      .catch(() => {
        setPrompt((current) => current || nextRun.prompt);
        setQueuedRun((current) => (current === nextRun ? null : current));
      })
      .finally(() => {
        queuedRunRef.current = false;
      });
  }, [disabled, onRun, project.id, queuedRun, running]);

  async function submit() {
    if (sendDisabled) return;
    if (running) {
      const nextPrompt = prompt.trim();
      if (!nextPrompt) return;
      setQueuedRun((current) => ({
        projectId: project.id,
        prompt: current?.projectId === project.id
          ? `${current.prompt}\n\n${nextPrompt}`
          : nextPrompt,
        model: activeModel?.model ?? null,
        effort: effort || null,
      }));
      setPrompt('');
      return;
    }
    const nextPrompt = prompt.trim()
      || (project.status === 'draft' ? project.idea : '继续完成并验证当前游戏。');
    await onRun(nextPrompt, activeModel?.model ?? null, effort || null);
    setPrompt('');
  }

  return (
    <section
      className={`composer${running ? ' is-running' : ''}`}
      aria-label={resumable ? '继续制作' : '开始制作'}
    >
      <div className="composer-body">
        <div className="composer-context">
          <span>
            <WandSparkles size={13} />
            {resumable ? '继续制作' : '开始制作'}
          </span>
          <span title={project.threadId ?? undefined}>
            {running
              ? (queuedRun ? '下一条要求已排队' : '正在制作，可先输入下一条要求')
              : (project.threadId
                  ? `THREAD ${project.threadId.slice(0, 8).toUpperCase()}`
                  : 'NEW THREAD')}
          </span>
        </div>
        <textarea
          value={prompt}
          rows={2}
          disabled={disabled}
          aria-label="给 Agent 的制作指令"
          placeholder={
            resumable
              ? '例如：降低敌人速度，补充受击反馈，然后重新构建验证…'
              : '描述你希望制作的游戏，或直接使用项目创意启动…'
          }
          onChange={(event) => {
            setPrompt(event.target.value);
          }}
          onKeyDown={(event) => {
            if (
              (event.metaKey || event.ctrlKey) &&
              event.key === 'Enter' &&
              !disabled
            ) {
              event.preventDefault();
              void submit();
            }
          }}
        />
        <div className="composer-toolbar">
          <AssetRequirement variant="chip" imageGenerationAvailable={imageGenerationAvailable} />
          <div className="composer-controls">
            <ModelPicker
              key={`${project.agentRuntime}:${providerId}:${modelSettings?.providerUpdatedAt}`}
              compact
              models={models}
              providerId={providerId}
              value={activeModel?.model ?? ''}
              effort={effort ?? ''}
              defaultModel={defaultModel}
              defaultEffort={settings.defaultEffort}
              hasOverride={Boolean(project.model || project.modelEffort)}
              directApi={directApi}
              maxLength={directApi ? 200 : 500}
              disabled={running || !modelSettings || (directApi && !providerId)}
              saving={savingModel}
              onChange={(id) => void saveSelection(id, project.modelEffort ?? null)}
              onEffortChange={(level) => void saveSelection(project.model, level)}
              onReset={() => void saveSelection(null, null)}
              onConfigure={() => modelSettings?.onConfigure()}
            />
            {actionMode === 'stop' ? (
              <button
                className="composer-action is-stop"
                type="button"
                aria-label="暂停当前制作"
                title="暂停当前制作"
                onClick={() => {
                  if (queuedRun?.projectId === project.id) {
                    setPrompt((current) => current || queuedRun.prompt);
                  }
                  setQueuedRun(null);
                  void onStop();
                }}
              >
                <Square size={11} fill="currentColor" />
              </button>
            ) : actionMode === 'resume' ? (
              <button
                className="composer-action is-resume"
                type="button"
                aria-label="继续制作"
                title="继续制作"
                disabled={sendDisabled}
                onClick={() => void submit()}
              >
                <Play size={13} fill="currentColor" />
              </button>
            ) : (
              <button
                className="composer-action is-send"
                type="button"
                aria-label="发送制作要求"
                title="发送制作要求（⌘/Ctrl + Enter）"
                disabled={sendDisabled}
                onClick={() => void submit()}
              >
                <ArrowUp size={17} strokeWidth={2.4} />
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
