import {
  Boxes,
  Cable,
  CheckCircle2,
  ChevronDown,
  Cpu,
  ExternalLink,
  FileCode2,
  FileText,
  FolderOpen,
  KeyRound,
  Network,
  LogIn,
  LogOut,
  Monitor,
  Palette,
  RefreshCw,
  Save,
  Settings2,
  SlidersHorizontal,
  SquareTerminal,
  SunMoon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';

import type {
  AppSettings,
  LoginStartResult,
  ProjectRecord,
  RuntimeStatus,
} from '../../shared/contracts';
import {
  DEFAULT_NOOBI_CREW,
  DEFAULT_NOOBI_PACK_ID,
  DEFAULT_NOOBI_SCENE_ID,
  DEFAULT_NOOBI_SOLO_SCENE_ID,
  DEFAULT_NOOBI_STAGE_MODE,
  isAgentRuntimeKind,
} from '../../shared/contracts';
import { runtimeLabel, toMessage } from '../ui';
import { modelOptionFor } from '../../shared/modelCatalog';
import { Modal } from './Modal';
import { EnvironmentSettings } from './EnvironmentSettings';
import { LlmProviderSettings, ModelFields, ProjectModelSettings } from './LlmProviderSettings.js';
import { NoobiCrewPicker } from './NoobiCrewPicker';
import { NoobiPackPicker } from './NoobiPackPicker';
import { NoobiScenePicker, NoobiSoloScenePicker } from './NoobiScenePicker';
import {
  McpSettings,
  MediaApiSettings,
  PromptSettings,
  SkillsSettings,
  useExtensionSettings,
} from './SettingsExtensions';

export type SettingsSection = 'account' | 'agent' | 'llm' | 'environment' | 'media' | 'defaults' | 'noobi' | 'skills' | 'mcp' | 'prompts' | 'appearance';

export function apiProviderIssue(provider: RuntimeStatus['apiProvider']): string | null {
  if (!provider?.hasApiKey) return '请先在 LLM Provider 中配置并启用供应商。';
  if (provider.model.length > 200) return 'API 内核的模型名称不能超过 200 个字符。';
  return null;
}

interface SettingsModalProps {
  value: AppSettings;
  project?: ProjectRecord;
  runtime: RuntimeStatus;
  initialSection?: SettingsSection;
  onClose: () => void;
  onSaved: (settings: AppSettings) => void;
  onRuntime: (runtime: RuntimeStatus) => void;
}

const PRIMARY_SECTIONS = [
  { id: 'llm', label: 'LLM Provider', detail: 'API Key 与模型', icon: Network },
  { id: 'agent', label: 'Agent 内核', detail: 'Codex 或自研 API', icon: SquareTerminal },
  { id: 'media', label: '媒体 API', detail: '图像、音频、3D', icon: Boxes },
  { id: 'account', label: 'Codex 账户', detail: '登录与运行时', icon: KeyRound },
  { id: 'noobi', label: '弧岛伙伴', detail: '伙伴形象与场景', icon: Palette },
  { id: 'appearance', label: '外观', detail: '深色与浅色', icon: SunMoon },
  { id: 'defaults', label: '项目默认值', detail: '目录、模型、推理', icon: Settings2 },
] as const;

const ADVANCED_SECTIONS = [
  { id: 'environment', label: '环境管理', detail: 'Node、Codex、Godot', icon: Cpu },
  { id: 'skills', label: 'Skills', detail: 'Agent 专业能力', icon: FileCode2 },
  { id: 'mcp', label: 'MCP Servers', detail: '工具与数据连接', icon: Cable },
  { id: 'prompts', label: '提示词', detail: '分角色模板', icon: FileText },
] as const;

const ADVANCED_SECTION_IDS = new Set<SettingsSection>(
  ADVANCED_SECTIONS.map((item) => item.id),
);

export function SettingsModal({
  value,
  project,
  runtime,
  initialSection = 'account',
  onClose,
  onSaved,
  onRuntime,
}: SettingsModalProps) {
  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [advancedOpen, setAdvancedOpen] = useState<boolean>(() => ADVANCED_SECTION_IDS.has(initialSection));
  const advancedGroup = useRef<HTMLDivElement>(null);
  const [crewDrawerOpen, setCrewDrawerOpen] = useState<boolean>(
    () => (value.defaultNoobiStageMode ?? DEFAULT_NOOBI_STAGE_MODE) === 'crew',
  );
  const [draft, setDraft] = useState(value);
  const savedRuntime = project?.agentRuntime ?? value.defaultAgentRuntime;
  const [choice, setChoice] = useState(savedRuntime);
  const provider = runtime.apiProvider;
  const issue = choice === 'api' ? apiProviderIssue(provider) : null;
  const running = project?.status === 'running';
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [login, setLogin] = useState<LoginStartResult | null>(null);
  const [promptDirty, setPromptDirty] = useState(false);
  const [promptBusy, setPromptBusy] = useState(false);
  const extensions = useExtensionSettings(setMessage);

  useEffect(() => setDraft(value), [value]);
  useEffect(() => setChoice(savedRuntime), [project?.id, savedRuntime]);
  useEffect(() => {
    if (advancedOpen) advancedGroup.current?.scrollIntoView({ block: 'nearest' });
  }, [advancedOpen]);

  const selectedModel = useMemo(
    () => modelOptionFor(draft.defaultModel ?? '', runtime.models),
    [draft.defaultModel, runtime.models],
  );
  const efforts = selectedModel?.efforts.length
    ? selectedModel.efforts
    : ['minimal', 'low', 'medium', 'high', 'xhigh'];
  const noobiStageMode = draft.defaultNoobiStageMode ?? DEFAULT_NOOBI_STAGE_MODE;

  async function refreshRuntime() {
    setBusy(true);
    setMessage('');
    try {
      onRuntime(await window.noobi.refreshRuntime());
      setMessage('运行时状态已刷新。');
    } catch (error) {
      setMessage(toMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function startLogin() {
    setBusy(true);
    setMessage('');
    try {
      const result = await window.noobi.startLogin();
      setLogin(result);
      setMessage('请在官方页面完成 Codex 登录。');
    } catch (error) {
      setMessage(toMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    setBusy(true);
    setMessage('');
    try {
      onRuntime(await window.noobi.logout());
      setLogin(null);
      setMessage('已退出 Codex 账户。');
    } catch (error) {
      setMessage(toMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function chooseDirectory() {
    const directory = await window.noobi.chooseDirectory();
    if (directory) setDraft((current) => ({ ...current, defaultWorkspace: directory }));
  }

  async function saveRuntime() {
    setBusy(true);
    setMessage('');
    try {
      if (project) {
        await window.noobi.saveProjectAgentRuntime(project.id, choice);
        setMessage('已切换当前项目的内核，下次制作将开启新会话。');
      } else {
        onSaved(await window.noobi.saveSettings({ defaultAgentRuntime: choice }));
        setMessage('已保存新项目的默认内核。');
      }
    } catch (error) {
      setMessage(toMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setMessage('');
    try {
      const saved = await window.noobi.saveSettings(draft);
      setDraft(saved);
      onSaved(saved);
      setMessage('设置已保存。');
    } catch (error) {
      setMessage(toMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function confirmPromptDiscard(): boolean {
    return !promptDirty || window.confirm('提示词有未保存更改。离开此页面会放弃这些更改，是否继续？');
  }

  function closeSettings() {
    if (promptBusy || !confirmPromptDiscard()) return;
    setPromptDirty(false);
    onClose();
  }

  function selectSection(next: SettingsSection) {
    if (next === section || promptBusy || !confirmPromptDiscard()) return;
    if (ADVANCED_SECTION_IDS.has(next)) setAdvancedOpen(true);
    setPromptDirty(false);
    setSection(next);
    setMessage('');
  }

  return (
    <Modal
      eyebrow="ARCOVE  /  SETTINGS"
      title="设置"
      description="配置 Agent 运行时、媒体服务、扩展能力和制作规范。"
      className="settings-modal"
      onClose={busy || promptBusy ? undefined : closeSettings}
      footer={
        <>
          <span className="settings-feedback" role="status">{message}</span>
          {section === 'agent' ? (
            <button
              className="primary-button"
              type="button"
              disabled={busy || running || Boolean(issue) || choice === savedRuntime}
              onClick={() => void saveRuntime()}
            >
              <Save size={15} /> {busy ? '保存中…' : '保存内核'}
            </button>
          ) : null}
          {section === 'defaults' || section === 'noobi' || section === 'appearance' ? (
            <button className="primary-button" type="button" disabled={busy} onClick={() => void save()}>
              <Save size={15} /> {busy ? '保存中…' : '保存设置'}
            </button>
          ) : null}
        </>
      }
    >
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="设置分类">
          <div className="settings-nav-group">
            <span className="settings-nav-group-label">常用配置</span>
            {PRIMARY_SECTIONS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  type="button"
                  key={item.id}
                  className={section === item.id ? 'is-active' : ''}
                  aria-current={section === item.id ? 'page' : undefined}
                  disabled={promptBusy}
                  onClick={() => selectSection(item.id)}
                >
                  <Icon size={15} />
                  <span>
                    <strong>{item.label}</strong>
                    <small>{item.detail}</small>
                  </span>
                </button>
              );
            })}
          </div>

          <div className={`settings-nav-drawer${advancedOpen ? ' is-open' : ''}`} ref={advancedGroup}>
            <button
              type="button"
              className={`settings-drawer-toggle${ADVANCED_SECTION_IDS.has(section) ? ' has-active' : ''}`}
              aria-expanded={advancedOpen}
              onClick={() => setAdvancedOpen((current) => !current)}
            >
              <SlidersHorizontal size={14} />
              <span>高级与扩展</span>
              <ChevronDown size={14} className={advancedOpen ? 'is-open' : ''} />
            </button>
            {advancedOpen ? (
              <div className="settings-drawer-items">
                {ADVANCED_SECTIONS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      type="button"
                      key={item.id}
                      className={section === item.id ? 'is-active' : ''}
                      aria-current={section === item.id ? 'page' : undefined}
                      disabled={promptBusy}
                      onClick={() => selectSection(item.id)}
                    >
                      <Icon size={15} />
                      <span>
                        <strong>{item.label}</strong>
                        <small>{item.detail}</small>
                      </span>
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        </nav>

        <div className="settings-page">
          {section === 'llm' ? <LlmProviderSettings onMessage={setMessage} /> : null}

          {section === 'agent' ? (
            <section>
              <SettingsHeading
                eyebrow={project ? 'CURRENT PROJECT' : 'NEW PROJECTS'}
                title={project ? `当前项目 · ${project.name}` : '新项目默认内核'}
                description={project
                  ? '切换后保留项目文件，下次制作将开启新会话。其他项目不受影响。'
                  : '只影响此后创建的项目。打开已有项目后，可在此单独切换内核。'}
              />
              <div className="settings-form">
                <label>
                  <span>Agent 内核</span>
                  <select
                    value={choice}
                    disabled={busy || running}
                    onChange={({ target }) => {
                      if (isAgentRuntimeKind(target.value)) setChoice(target.value);
                      setMessage('');
                    }}
                  >
                    <option value="codex">Codex App Server</option>
                    <option value="api">自研 API 内核</option>
                  </select>
                </label>
                <div className="account-card">
                  <div className="account-icon"><Network size={20} /></div>
                  <div className="account-copy">
                    <span>{choice === 'api' ? 'API 直连' : 'CODEX APP SERVER'}</span>
                    <strong>{provider?.name ?? (choice === 'api' ? '未启用供应商' : 'ChatGPT 账户')}</strong>
                    <small>{issue ?? provider?.model ?? '使用 Codex 登录和模型设置'}</small>
                  </div>
                  <button className="secondary-button compact" type="button" onClick={() => selectSection('llm')}>
                    配置供应商
                  </button>
                </div>
                {project && (provider || choice === 'codex') && choice === savedRuntime ? (
                  <ProjectModelSettings key={`${project.id}:${runtime.apiProviderId}:${savedRuntime}`}
                    project={project} providerId={runtime.apiProviderId}
                    accountIds={provider ? undefined : runtime.models.map((item) => item.model)}
                    fallback={provider?.model ?? value.defaultModel ?? 'Codex'}
                    disabled={busy || running} onMessage={setMessage} />
                ) : null}
                {project && choice !== savedRuntime ? <p>切换内核将清空当前会话和项目模型选择。</p> : null}
                {choice === 'api' && !runtime.capabilities.externalImageGeneration ? (
                  <button className="secondary-button" type="button" onClick={() => selectSection('media')}>
                    开始制作前，请在媒体 API 中启用图像服务
                  </button>
                ) : null}
                {running ? <p>请在当前任务结束后切换内核。</p> : null}
              </div>
            </section>
          ) : null}

          {section === 'account' ? (
            <AccountSettings
              runtime={runtime}
              login={login}
              busy={busy}
              onRefresh={() => void refreshRuntime()}
              onLogin={() => void startLogin()}
              onLogout={() => void logout()}
            />
          ) : null}

          {section === 'environment' ? <EnvironmentSettings onMessage={setMessage} /> : null}

          {section === 'media' ? <MediaApiSettings controller={extensions} /> : null}

          {section === 'defaults' ? (
            <section>
              <SettingsHeading
                eyebrow="PROJECT DEFAULTS"
                title="新项目默认值"
                description="模型和推理强度用于 Codex。自研 API 内核使用已启用的 LLM Provider 中指定的模型。"
              />
              <div className="settings-form">
                <label>
                  <span>默认工作区</span>
                  <div className="path-control">
                    <input
                      value={draft.defaultWorkspace}
                      onChange={(event) => setDraft((current) => ({ ...current, defaultWorkspace: event.target.value }))}
                    />
                    <button type="button" onClick={() => void chooseDirectory()}>
                      <FolderOpen size={14} /> 选择
                    </button>
                  </div>
                </label>
                {provider ? (
                  <label>
                    <span>默认模型</span>
                    <input readOnly value={provider.model} title="在 LLM Provider 中修改默认模型" />
                  </label>
                ) : (
                  <div className="mcp-editor-grid" style={{ padding: 0 }}>
                    <ModelFields accountIds={runtime.models.map((item) => item.model)}
                      value={draft.defaultModel ?? ''} disabled={busy}
                      onChange={(id) => setDraft((current) => ({
                        ...current,
                        defaultModel: id || null,
                        defaultEffort: modelOptionFor(id, runtime.models)?.defaultEffort ?? current.defaultEffort,
                      }))} />
                  </div>
                )}
                <label>
                  <span>默认推理强度</span>
                  <select
                    value={draft.defaultEffort}
                    onChange={(event) => setDraft((current) => ({ ...current, defaultEffort: event.target.value }))}
                  >
                    {efforts.map((effort) => (
                      <option value={effort} key={effort}>{effort.toUpperCase()}</option>
                    ))}
                  </select>
                </label>
              </div>
            </section>
          ) : null}

          {section === 'noobi' ? (
            <section>
              <SettingsHeading
                eyebrow="ARCOVE WORKSHOP"
                title="选择默认搭档与工作场景"
                description="可以独立搭配伙伴和场景，也可以在下方组建多人团队。"
              />

              <section
                className={`noobi-mode-panel noobi-solo-panel${noobiStageMode === 'solo' ? ' is-active' : ''}`}
                aria-label="默认单人搭档与工作室"
              >
                <header className="noobi-mode-panel-heading">
                  <div>
                    <small>SOLO / DEFAULT</small>
                    <strong>一位搭档，一个工作室</strong>
                    <p>角色和场景分别选择，可以自由组合；选择任一项都会把单人模式设为默认。</p>
                  </div>
                  <span className="noobi-mode-state">
                    {noobiStageMode === 'solo' ? '当前默认' : '点击选项启用'}
                  </span>
                </header>

                <section className="noobi-setup-step" aria-labelledby="noobi-character-step-title">
                  <header className="noobi-setup-step-heading">
                    <span aria-hidden="true">01</span>
                    <div>
                      <small>SOLO PARTNER</small>
                      <strong id="noobi-character-step-title">先选择一位默认角色</strong>
                      <p>伙伴会出现在预览中，跟随制作进度切换动作。</p>
                    </div>
                  </header>
                  <NoobiPackPicker
                    value={draft.defaultNoobiPackId ?? DEFAULT_NOOBI_PACK_ID}
                    mode="global"
                    presentation="character"
                    busy={busy}
                    onChange={(defaultNoobiPackId) => {
                      if (!defaultNoobiPackId) return;
                      setDraft((current) => ({
                        ...current,
                        defaultNoobiPackId,
                        defaultNoobiStageMode: 'solo',
                      }));
                    }}
                  />
                </section>

                <NoobiSoloScenePicker
                  value={draft.defaultNoobiSoloSceneId ?? DEFAULT_NOOBI_SOLO_SCENE_ID}
                  busy={busy}
                  onChange={(defaultNoobiSoloSceneId) => {
                    setDraft((current) => ({
                      ...current,
                      defaultNoobiSoloSceneId,
                      defaultNoobiStageMode: 'solo',
                    }));
                  }}
                />
              </section>

              <section
                className={`noobi-mode-panel noobi-multiplayer-panel${noobiStageMode === 'crew' ? ' is-active' : ''}`}
                aria-label="多人协作与多人场景"
              >
                <header className="noobi-mode-panel-heading">
                  <div>
                    <small>MULTIPLAYER / OPTIONAL</small>
                    <strong>多人协作编队{noobiStageMode === 'crew' ? ' · 当前默认' : ''}</strong>
                    <p>配置 2–4 位伙伴岗位并选择多人舞台，即可在预览中观察团队分工。</p>
                  </div>
                  <button
                    type="button"
                    className="noobi-drawer-trigger"
                    aria-expanded={crewDrawerOpen}
                    aria-controls="crew-settings"
                    onClick={() => setCrewDrawerOpen((current) => !current)}
                  >
                    <span>{crewDrawerOpen ? '收起编队' : '展开编队'}</span>
                    <ChevronDown size={14} className={crewDrawerOpen ? 'is-open' : ''} />
                  </button>
                </header>

                <div id="crew-settings" className="noobi-drawer-content" hidden={!crewDrawerOpen}>
                  <NoobiCrewPicker
                    value={draft.defaultNoobiCrew ?? DEFAULT_NOOBI_CREW}
                    busy={busy}
                    onChange={(defaultNoobiCrew) => {
                      setDraft((current) => ({ ...current, defaultNoobiCrew }));
                    }}
                  />
                  <NoobiScenePicker
                    value={noobiStageMode === 'crew'
                      ? draft.defaultNoobiSceneId ?? DEFAULT_NOOBI_SCENE_ID
                      : null}
                    busy={busy}
                    onChange={(defaultNoobiSceneId) => {
                      setCrewDrawerOpen(true);
                      setDraft((current) => ({
                        ...current,
                        defaultNoobiSceneId,
                        defaultNoobiStageMode: 'crew',
                      }));
                    }}
                  />
                  <p className="noobi-pack-settings-note">
                    选择多人舞台即可启用编队。共创空间站显示你的编队，星河巡航由固定的四位伙伴出演。
                  </p>
                </div>
              </section>
            </section>
          ) : null}

          {section === 'skills' ? <SkillsSettings controller={extensions} /> : null}

          {section === 'mcp' ? <McpSettings controller={extensions} /> : null}

          {section === 'prompts' ? (
            <PromptSettings
              controller={extensions}
              onDirtyChange={setPromptDirty}
              onBusyChange={setPromptBusy}
            />
          ) : null}

          {section === 'appearance' ? (
            <section>
              <SettingsHeading
                eyebrow="APPEARANCE"
                title="界面主题"
                description="选择弧岛工作室的明暗外观。"
              />
              <div className="theme-choices" role="radiogroup" aria-label="界面主题">
                {(['dark', 'light'] as const).map((theme) => (
                  <button
                    type="button"
                    role="radio"
                    aria-checked={draft.theme === theme}
                    className={draft.theme === theme ? 'is-active' : ''}
                    key={theme}
                    onClick={() => setDraft((current) => ({ ...current, theme }))}
                  >
                    <span className={`theme-swatch theme-${theme}`} aria-hidden="true">
                      <i /><i /><i />
                    </span>
                    <span>
                      <strong>{theme === 'dark' ? '深色' : '浅色'}</strong>
                      <small>{theme === 'dark' ? '适合长时间制作' : '适合明亮工作环境'}</small>
                    </span>
                    {draft.theme === theme ? <CheckCircle2 size={16} /> : null}
                  </button>
                ))}
              </div>
              <div className="font-credit">
                <strong>弧岛 Arcove · 字体与许可</strong>
                <p>标题使用 Avenir Next，正文使用系统界面字体，中文优先使用苹方或微软雅黑。代码使用 Menlo 或 Consolas。</p>
                <p>仅调用设备已安装的字体，缺失时回退到系统字体。许可由相应系统和字体厂商提供，应用不分发字体文件。</p>
              </div>
            </section>
          ) : null}
        </div>
      </div>
    </Modal>
  );
}

function AccountSettings({
  runtime,
  login,
  busy,
  onRefresh,
  onLogin,
  onLogout,
}: {
  runtime: RuntimeStatus;
  login: LoginStartResult | null;
  busy: boolean;
  onRefresh: () => void;
  onLogin: () => void;
  onLogout: () => void;
}) {
  if (runtime.account?.type === 'noobi_api' && 'model' in runtime.account && typeof runtime.account.model === 'string') {
    return (
      <section>
        <SettingsHeading
          eyebrow="CODEX APP SERVER"
          title="正在使用自定义模型"
          description="当前使用 LLM Provider 的 API Key。停用供应商后可继续使用 ChatGPT 账户。"
          action={
            <button type="button" className="secondary-button compact" disabled={busy} onClick={onRefresh}>
              <RefreshCw size={13} /> 刷新
            </button>
          }
        />
        <div className="account-card">
          <div className="account-icon"><Network size={20} /></div>
          <div className="account-copy">
            <span>LLM PROVIDER</span>
            <strong>{runtime.account.model}</strong>
            <small>{runtime.version}</small>
          </div>
        </div>
      </section>
    );
  }
  return (
    <section>
      <SettingsHeading
        eyebrow="CODEX APP SERVER"
        title="运行时与账户"
        description="弧岛通过官方 App Server 使用 Codex；认证在系统浏览器中完成。"
        action={
          <button className="secondary-button compact" type="button" disabled={busy} onClick={onRefresh}>
            <RefreshCw size={13} className={busy ? 'spin' : ''} /> 刷新
          </button>
        }
      />

      <div className={`runtime-card state-${runtime.state}`}>
        <div className="runtime-card-heading">
          <span className={`runtime-dot state-${runtime.state}`} />
          <div>
            <strong>{runtimeLabel(runtime)}</strong>
            <small>{runtime.version ?? 'VERSION UNKNOWN'}</small>
          </div>
        </div>
        {runtime.error ? <p className="runtime-error">{runtime.error}</p> : null}
        <dl>
          <div><dt>Binary</dt><dd>{runtime.binaryPath ?? '尚未定位'}</dd></div>
          <div><dt>Codex Home</dt><dd>{runtime.codexHome ?? '尚未启动'}</dd></div>
          <div><dt>Models</dt><dd>{runtime.models.length}</dd></div>
          <div><dt>Image route</dt><dd>{runtime.capabilities.externalImageGeneration ? '外部 API 优先' : runtime.capabilities.imageGeneration ? 'Codex ImageGen' : '当前不可用'}</dd></div>
          <div><dt>Media tools</dt><dd>{runtime.state === 'ready' ? '素材库 / 音效已接入' : '等待运行时'}</dd></div>
        </dl>
      </div>

      <div className="account-card">
        <div className="account-icon"><SquareTerminal size={20} /></div>
        <div className="account-copy">
          <span>CHATGPT / CODEX ACCOUNT</span>
          <strong>{runtime.account?.email ?? '尚未登录'}</strong>
          <small>{runtime.account?.planType ?? runtime.account?.type ?? '使用 ChatGPT 账号授权 Codex'}</small>
        </div>
        {runtime.account ? (
          <button className="secondary-button compact" type="button" disabled={busy} onClick={onLogout}>
            <LogOut size={13} /> 退出
          </button>
        ) : (
          <button className="primary-button compact" type="button" disabled={busy} onClick={onLogin}>
            <LogIn size={13} /> 登录
          </button>
        )}
      </div>

      {login ? (
        <div className="login-instructions">
          <Monitor size={17} />
          <div>
            <strong>在官方页面完成登录</strong>
            {login.userCode ? <code>{login.userCode}</code> : null}
            {login.verificationUrl || login.authUrl ? (
              <a href={login.verificationUrl ?? login.authUrl} target="_blank" rel="noreferrer">
                打开验证页面 <ExternalLink size={12} />
              </a>
            ) : (
              <span>系统浏览器已打开，请在那里完成授权。</span>
            )}
          </div>
        </div>
      ) : null}
    </section>
  );
}

function SettingsHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <header className="settings-page-heading">
      <div>
        <span>{eyebrow}</span>
        <h3>{title}</h3>
        <p>{description}</p>
      </div>
      {action}
    </header>
  );
}
