import {
  ArrowUp,
  Blocks,
  Crosshair,
  Gauge,
  Swords,
  Layers3,
  ChevronDown,
  Compass,
  ArrowRight,
  Bot,
  FileText,
  Gamepad2,
  ImagePlus,
  KeyRound,
  LogIn,
  Menu,
  Moon,
  Paperclip,
  Settings,
  Sparkles,
  Square,
  Sun,
  X,
} from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type KeyboardEvent,
} from 'react';

import type {
  AppSettings,
  ModelOption,
  ProjectRecord,
  RuntimeStatus,
} from '../../shared/contracts';
import { formatRelative, PROJECT_STATUS_LABELS } from '../ui';
import { ModelPicker } from './ModelPicker';
import { modelOptionFor } from '../../shared/modelCatalog';
import { ProjectIconImage } from './ProjectIcon';
import { RotatingIdeaInput } from './RotatingIdeaInput';

const STARTER_ICONS = [Blocks, Crosshair, Gauge, Swords, Layers3, Compass];

const IDEA_STARTERS = [
  {
    label: '平台动作',
    prompt: '制作一个横版平台动作游戏，拥有流畅移动、冲刺、收集目标和可立即重玩的完整关卡。',
  },
  {
    label: '射击',
    prompt: '制作一个俯视角生存射击游戏，包含武器切换、敌人波次、受击反馈和完整胜负循环。',
  },
  {
    label: '竞速',
    prompt: '制作一个有漂移、计时、检查点和对手车辆的街机竞速游戏。',
  },
  {
    label: 'RPG',
    prompt: '制作一个小型动作 RPG，包含探索、战斗、装备成长、任务目标和 Boss 战。',
  },
  {
    label: '卡牌',
    prompt: '制作一个卡牌策略游戏，卡牌拥有独立素材、出牌动效、回合反馈和可完成的一局。',
  },
  {
    label: '3D 冒险',
    prompt: '制作一个第三人称 3D 冒险游戏，包含移动、镜头、交互、敌人和完整目标。',
  },
] as const;

const IMAGE_ACCEPT = '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp';
const FILE_ACCEPT = '.pdf,.md,.txt,.json,.csv,.wav,.mp3,.ogg,.glb';
const SUPPORTED_ATTACHMENT = /\.(?:png|jpe?g|webp|pdf|md|txt|json|csv|wav|mp3|ogg|glb)$/iu;
const MAX_HOME_ATTACHMENTS = 20;

export interface HomeLaunchInput {
  idea: string;
  model: string | null;
  effort: string | null;
  attachments: readonly File[];
}

interface HomeDashboardProps {
  runtime: RuntimeStatus;
  settings: AppSettings;
  projects: readonly ProjectRecord[];
  models: readonly ModelOption[];
  imageGenerationAvailable: boolean;
  busy: boolean;
  focusSignal: number;
  onLaunch: (input: HomeLaunchInput) => Promise<void>;
  onOpenProject: (project: ProjectRecord) => void;
  onOpenRail: () => void;
  showSetup?: boolean;
  onOpenSettings: (section?: 'account' | 'llm' | 'environment' | 'media') => void;
  onToggleTheme: () => void;
}

export function HomeDashboard({
  runtime,
  settings,
  projects,
  models,
  imageGenerationAvailable,
  busy,
  focusSignal,
  onLaunch,
  onOpenProject,
  onOpenRail,
  onOpenSettings,
  showSetup,
  onToggleTheme,
}: HomeDashboardProps) {
  const [idea, setIdea] = useState('');
  const [attachments, setAttachments] = useState<File[]>([]);
  const [attachmentNotice, setAttachmentNotice] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [showAllProjects, setShowAllProjects] = useState(false);
  const ideaInputRef = useRef<HTMLTextAreaElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dragDepth = useRef(0);
  const defaultModel = runtime.apiProvider?.model ?? settings.defaultModel ?? '';
  const directApi = settings.defaultAgentRuntime === 'api';
  const source = runtime.apiProviderId ? `${settings.defaultAgentRuntime}:${runtime.apiProviderId}:${runtime.apiProviderUpdatedAt ?? ''}` : '';
  const [selection, setSelection] = useState({ source, id: '' });
  const model = selection.source === source ? selection.id : '';
  const [effort, setEffort] = useState(settings.defaultEffort);
  const activeModel = useMemo(
    () => modelOptionFor(model || defaultModel, models, Boolean(source), directApi),
    [defaultModel, model, models, source, directApi],
  );
  const accountName = accountDisplayName(runtime);
  const runtimeReady = runtime.state === 'ready' && Boolean(runtime.account);
  const launchReady = runtimeReady && imageGenerationAvailable && idea.trim().length > 0 && !busy;

  useEffect(() => {
    if (focusSignal === 0) return;
    ideaInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    ideaInputRef.current?.focus({ preventScroll: true });
  }, [focusSignal]);

  useEffect(() => {
    if (!activeModel) return;
    if (!activeModel.efforts.includes(effort)) {
      setEffort(
        activeModel.efforts.includes(settings.defaultEffort)
          ? settings.defaultEffort
          : activeModel.defaultEffort,
      );
    }
  }, [activeModel, effort, settings.defaultEffort]);

  async function submit() {
    if (!launchReady) return;
    await onLaunch({
      idea: idea.trim(),
      model: runtime.apiProvider ? model || null : activeModel?.model ?? null,
      effort: effort || null,
      attachments,
    });
  }

  function addAttachments(files: readonly File[]) {
    if (busy || files.length === 0) return;
    const supported = files.filter((file) => SUPPORTED_ATTACHMENT.test(file.name));
    const unsupportedCount = files.length - supported.length;
    const known = new Set(attachments.map(attachmentKey));
    const added: File[] = [];
    for (const file of supported) {
      if (attachments.length + added.length >= MAX_HOME_ATTACHMENTS) break;
      const key = attachmentKey(file);
      if (known.has(key)) continue;
      known.add(key);
      added.push(file);
    }
    if (added.length > 0) setAttachments((current) => [...current, ...added]);
    const messages = [
      added.length > 0 ? `已添加 ${added.length} 个附件` : '',
      unsupportedCount > 0 ? `忽略 ${unsupportedCount} 个不支持的文件` : '',
      attachments.length + supported.length > MAX_HOME_ATTACHMENTS ? `最多 ${MAX_HOME_ATTACHMENTS} 个` : '',
    ].filter(Boolean);
    setAttachmentNotice(messages.join('；'));
  }

  function removeAttachment(file: File) {
    const key = attachmentKey(file);
    setAttachments((current) => current.filter((item) => attachmentKey(item) !== key));
    setAttachmentNotice('');
  }

  function handleDragEnter(event: DragEvent<HTMLDivElement>) {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragActive(true);
  }

  function handleDragLeave(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragActive(false);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    dragDepth.current = 0;
    setDragActive(false);
    addAttachments(Array.from(event.dataTransfer.files));
  }

  function handlePromptKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && launchReady) {
      event.preventDefault();
      void submit();
    }
  }

  return (
    <section className="home-dashboard">
      <header className="home-toolbar">
        <button
          className="home-mobile-menu"
          type="button"
          aria-label="打开导航"
          onClick={onOpenRail}
        >
          <Menu size={18} />
        </button>
        <div className="home-toolbar-actions">
          <button type="button" aria-label="切换主题" title="切换主题" onClick={onToggleTheme}>
            {settings.theme === 'dark' ? <Sun size={17} /> : <Moon size={17} />}
          </button>
          <button type="button" aria-label="设置" title="设置" onClick={() => onOpenSettings()}>
            <Settings size={17} />
          </button>
        </div>
      </header>

      <div className="home-scroll">
        <section className="home-hero" aria-labelledby="home-title">
          <div className="home-hero-content">
            <div className="arcove-intro">
              <div>
                <button
                  type="button"
                  className={`home-loop-status ${runtimeReady && imageGenerationAvailable ? 'is-ready' : 'is-attention'}`}
                  onClick={() => onOpenSettings(runtimeReady && !imageGenerationAvailable ? 'media' : undefined)}
                >
                  <i /> {runtimeReady ? imageGenerationAvailable ? '工作室已就绪' : '配置图像服务' : '设置制作内核'} <ArrowRight size={13} />
                </button>
                <h1 id="home-title">今天想做什么<span>游戏？</span></h1>
                <p>{accountName === '创作者' ? '' : `${accountName}，`}写下玩法，或附上参考图。弧岛会帮你搭建、试玩和迭代。</p>
              </div>
              <div className="arcove-horizon" aria-hidden="true" />
            </div>

            {showSetup ? (
              <div className="home-setup-strip" role="group" aria-label="选择接入方式">
                <span className="home-setup-label">首次连接：</span>
                <button type="button" onClick={() => onOpenSettings('llm')}>
                  <KeyRound size={15} />
                  <strong>配置 API Key</strong>
                  <small>双内核通用</small>
                  <ArrowRight size={13} />
                </button>
                <button type="button" onClick={() => onOpenSettings('account')}>
                  <LogIn size={15} />
                  <strong>登录 ChatGPT</strong>
                  <small>Codex 账户</small>
                  <ArrowRight size={13} />
                </button>
              </div>
            ) : null}

            <div
              className={`home-prompt-card${dragActive ? ' is-dragging' : ''}`}
              onDragEnter={handleDragEnter}
              onDragOver={(event) => {
                if (!event.dataTransfer.types.includes('Files')) return;
                event.preventDefault();
                event.dataTransfer.dropEffect = 'copy';
              }}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
            >
              <input
                ref={imageInputRef}
                className="sr-only"
                type="file"
                accept={IMAGE_ACCEPT}
                multiple
                tabIndex={-1}
                onChange={(event) => {
                  addAttachments(Array.from(event.target.files ?? []));
                  event.target.value = '';
                }}
              />
              <input
                ref={fileInputRef}
                className="sr-only"
                type="file"
                accept={FILE_ACCEPT}
                multiple
                tabIndex={-1}
                onChange={(event) => {
                  addAttachments(Array.from(event.target.files ?? []));
                  event.target.value = '';
                }}
              />
              <RotatingIdeaInput
                ref={ideaInputRef}
                value={idea}
                busy={busy}
                onChange={(event) => setIdea(event.target.value)}
                onKeyDown={handlePromptKeyDown}
              />
              {attachments.length > 0 ? (
                <div className="home-attachment-list" aria-label="已添加的参考附件">
                  {attachments.map((file) => (
                    <div className="home-attachment" key={attachmentKey(file)}>
                      <AttachmentPreview file={file} />
                      <span>
                        <strong title={file.name}>{file.name}</strong>
                        <small>{formatFileSize(file.size)}</small>
                      </span>
                      <button
                        type="button"
                        aria-label={`移除 ${file.name}`}
                        disabled={busy}
                        onClick={() => removeAttachment(file)}
                      >
                        <X size={13} />
                      </button>
                    </div>
                  ))}
                </div>
              ) : null}
              {attachmentNotice ? <div className="home-attachment-notice" role="status">{attachmentNotice}</div> : null}
              <div className="home-prompt-controls">
                <div className="home-attachment-actions">
                  <button type="button" disabled={busy} onClick={() => imageInputRef.current?.click()}>
                    <ImagePlus size={15} /> 图片
                  </button>
                  <button type="button" disabled={busy} onClick={() => fileInputRef.current?.click()}>
                    <Paperclip size={15} /> 文件
                  </button>
                </div>
                <ModelPicker
                  key={source}
                  models={models}
                  value={activeModel?.model ?? ''}
                  effort={effort}
                  previewCatalog={showSetup && !model}
                  providerId={runtime.apiProviderId}
                  directApi={directApi}
                  maxLength={directApi ? 200 : 500}
                  onConfigure={() => onOpenSettings('llm')}
                  defaultModel={defaultModel}
                  defaultEffort={settings.defaultEffort}
                  disabled={busy}
                  onChange={(id) => setSelection({ source, id: id === defaultModel ? '' : id })}
                  onEffortChange={setEffort}
                  onReset={() => { setSelection({ source, id: '' }); setEffort(settings.defaultEffort); }}
                />
                <span className="home-prompt-spacer" aria-hidden="true" />
                <span className="home-engine-advisor" title="Agent 会根据玩法、维度、动画和物理需求自动选择 Web 或 Godot">
                  <Bot size={15} /> 自动选择引擎
                </span>
                <button
                  className="home-create-button"
                  type="button"
                  aria-label={busy ? '正在创建游戏' : '发送游戏创意'}
                  disabled={!launchReady}
                  title={!runtimeReady
                    ? '请先完成制作内核设置'
                    : !imageGenerationAvailable
                      ? '请先配置图像服务或修复 Codex ImageGen'
                      : idea.trim() ? '创建项目并启动 Agent' : '先描述游戏创意'}
                  onClick={() => void submit()}
                >
                  {busy
                    ? <Square size={12} fill="currentColor" />
                    : <ArrowUp size={20} strokeWidth={2.2} />}
                </button>
              </div>
              {dragActive ? (
                <div className="home-attachment-drop" role="status">
                  <Paperclip size={22} />
                  <strong>松开即可添加到游戏需求</strong>
                  <span>支持图片、PDF、文本、音频和 GLB</span>
                </div>
              ) : null}
            </div>

            <div className="home-idea-starters" aria-label="游戏创意快捷选项">
              <span className="home-starters-label"><Sparkles size={13} aria-hidden="true" /> 灵感示例</span>
              {IDEA_STARTERS.map((starter, index) => {
                const Icon = STARTER_ICONS[index];
                return (
                  <button key={starter.label} type="button" onClick={() => setIdea(starter.prompt)}>
                    <Icon size={14} aria-hidden="true" /> {starter.label}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <section className="home-projects" aria-labelledby="recent-projects-title">
          <header>
            <div className="home-projects-heading">
              <h2 id="recent-projects-title">最近的游戏</h2>
              {projects.length > 0 ? <span className="home-projects-count">{projects.length}</span> : null}
            </div>
            <div className="home-projects-actions">
              {projects.length > 4 ? (
                <button
                  type="button"
                  className="home-projects-drawer-btn"
                  aria-expanded={showAllProjects}
                  onClick={() => setShowAllProjects((current) => !current)}
                >
                  {showAllProjects ? '收起列表' : `展开全部 (${projects.length})`}
                  <ChevronDown size={13} className={showAllProjects ? 'is-open' : ''} />
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setIdea('');
                  ideaInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                  ideaInputRef.current?.focus({ preventScroll: true });
                }}
              >
                新建游戏 <ArrowRight size={14} />
              </button>
            </div>
          </header>
          {projects.length > 0 ? (
            <div className="home-project-grid">
              {(showAllProjects ? projects : projects.slice(0, 4)).map((project, index) => (
                <button key={project.id} type="button" onClick={() => onOpenProject(project)}>
                  <span className={`home-project-art art-${index % 4}`}>
                    {project.icon ? (
                      <ProjectIconImage project={project} className="project-icon-img" />
                    ) : (
                      <Gamepad2 size={20} />
                    )}
                    <i className={`status-dot status-${project.status}`} />
                  </span>
                  <span className="home-project-copy">
                    <strong>{project.name}</strong>
                    <small>{project.engine === 'godot' ? 'GODOT 4' : 'WEB'} · {PROJECT_STATUS_LABELS[project.status]} · <time dateTime={project.updatedAt}>{formatRelative(project.updatedAt)}</time></small>
                  </span>
                  <ArrowRight size={15} />
                </button>
              ))}
            </div>
          ) : (
            <div className="home-project-empty">
              <Sparkles size={17} />
              <div>
                <strong>第一个游戏会出现在这里</strong>
                <span>在上方写下一句玩法创意，弧岛会自动创建本地工程并启动制作。</span>
              </div>
            </div>
          )}
        </section>
      </div>
    </section>
  );
}

function AttachmentPreview({ file }: { file: File }) {
  const [url, setUrl] = useState('');
  const image = /^image\//iu.test(file.type) || /\.(?:png|jpe?g|webp)$/iu.test(file.name);

  useEffect(() => {
    if (!image) {
      setUrl('');
      return undefined;
    }
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    return () => URL.revokeObjectURL(objectUrl);
  }, [file, image]);

  return url ? <img src={url} alt="" /> : <span><FileText size={15} /></span>;
}

function attachmentKey(file: File): string {
  return `${file.name}\u0000${file.size}\u0000${file.lastModified}`;
}

function formatFileSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.ceil(size / 1024)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function accountDisplayName(runtime: RuntimeStatus): string {
  const email = runtime.account?.email?.trim();
  if (!email) return '创作者';
  const local = email.split('@')[0]?.trim();
  return local || '创作者';
}
