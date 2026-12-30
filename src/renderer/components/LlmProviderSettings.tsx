import { Check, Network, Pencil, Plus, Save, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import type { LlmProviderSetting, LlmProviderSnapshot, ProjectRecord, SaveLlmProviderInput } from '../../shared/contracts.js';
import { projectModelFor } from '../../shared/contracts.js';
import { toMessage } from '../ui.js';
import { ModelAvailability, ModelCatalogPanel, useProviderModels } from './ModelCatalogPanel';

function draftFor({ id, name, model, baseUrl, enabled }: LlmProviderSetting): SaveLlmProviderInput {
  return { id, name, model, baseUrl, enabled };
}

export function ModelFields({ providerId, baseUrl, value, onChange, fallback, disabled, maxLength = 500, accountIds }: {
  providerId?: string;
  baseUrl?: string;
  value: string;
  onChange: (value: string) => void;
  fallback?: string;
  disabled: boolean;
  maxLength?: number;
  accountIds?: readonly string[];
}) {
  const state = useProviderModels(providerId, baseUrl);
  const [expanded, setExpanded] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const model = value.trim() || fallback || '';
  useEffect(() => {
    if (expanded) panel.current?.scrollIntoView({ block: 'nearest' });
  }, [expanded]);

  return (
    <>
      <label>
        <span>{fallback ? '项目模型' : '默认模型'}</span>
        <input name="model" required={!fallback && !accountIds} maxLength={maxLength} spellCheck={false} disabled={disabled}
          placeholder={fallback ? '跟随默认 · ' + fallback : '例如 gpt-6.3-astra'} value={value}
          onChange={(event) => onChange(event.target.value)} />
        <small>{accountIds ? '需账户可用，留空跟随默认模型。'
          : fallback ? '留空跟随供应商默认模型 · ' + fallback : '可手动输入模型 ID，也可从目录选择。'}</small>
      </label>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
        <button type="button" className="secondary-button compact" disabled={disabled} aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}>{expanded ? '收起目录' : '模型目录'}</button>
        {!accountIds ? (
          <>
            <button type="button" className="secondary-button compact" disabled={disabled || Boolean(state.pending)}
              onClick={(event) => { setExpanded(true); void state.query('list', event.currentTarget.form); }}>
              {state.pending === 'list' ? '获取中…' : '获取供应商模型'}
            </button>
            <button type="button" className="secondary-button compact" disabled={disabled || Boolean(state.pending)}
              onClick={(event) => void state.query('test', event.currentTarget.form)}>
              {state.pending === 'test' ? '测试中…' : '测试连通'}
            </button>
          </>
        ) : null}
      </div>
      <div className="mcp-target" ref={panel} hidden={!expanded && !state.list && !state.error}>
        <ModelAvailability state={state} value={model} />
        {state.list ? <small>仅检查模型列表，实际调用权限以生成结果为准。</small> : null}
        {expanded ? (
          <ModelCatalogPanel state={state} value={model} disabled={disabled} maxLength={maxLength}
            accountIds={accountIds} onChange={(id) => { onChange(id); setExpanded(false); }} />
        ) : null}
      </div>
    </>
  );
}

export function ProjectModelSettings({ project, providerId, fallback, disabled, onMessage, accountIds }: {
  project: ProjectRecord;
  providerId?: string;
  fallback: string;
  disabled: boolean;
  onMessage: (message: string) => void;
  accountIds?: readonly string[];
}) {
  const saved = projectModelFor(project, providerId) ?? '';
  const [value, setValue] = useState(saved);
  const [saving, setSaving] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving || disabled) return;
    setSaving(true);
    onMessage('');
    try {
      const result = await window.noobi.saveProjectModel(project.id, providerId ?? null, value.trim() || null);
      setValue(result.model ?? '');
      onMessage(result.model ? '项目模型已保存，下次制作生效。' : '项目已跟随默认模型。');
    } catch (reason) {
      onMessage(toMessage(reason));
    } finally {
      setSaving(false);
    }
  }
  return (
    <form className="mcp-editor" onSubmit={save}>
      <div className="mcp-editor-grid">
        <ModelFields providerId={providerId} accountIds={accountIds} fallback={fallback} value={value} onChange={setValue}
          maxLength={project.agentRuntime === 'api' ? 200 : 500} disabled={disabled || saving} />
      </div>
      <footer>
        <button type="button" className="secondary-button compact" disabled={disabled || saving || !value}
          onClick={() => setValue('')}>跟随默认</button>
        <button type="submit" className="primary-button compact" disabled={disabled || saving || value.trim() === saved}>
          <Save size={13} /> 保存项目模型
        </button>
      </footer>
    </form>
  );
}

export function LlmProviderSettings({ onMessage }: { onMessage: (message: string) => void }) {
  const [snapshot, setSnapshot] = useState<LlmProviderSnapshot | null>(null);
  const [draft, setDraft] = useState<SaveLlmProviderInput | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [keyRevision, setKeyRevision] = useState(0);
  const providers = snapshot?.providers ?? [];
  const selected = providers.find((entry) => entry.id === draft?.id);
  const proxy = snapshot?.proxy;
  const running = proxy?.state === 'running';

  useEffect(() => {
    let cancelled = false;
    window.noobi.listLlmProviders().then(
      (result) => {
        if (cancelled) return;
        setSnapshot(result);
        if (!result.providers.length) setDraft({ name: '', model: '', baseUrl: '', enabled: true });
      },
      (error) => { if (!cancelled) setLoadError(toMessage(error)); },
    );
    return () => { cancelled = true; };
  }, []);

  function edit(value: SaveLlmProviderInput | null) {
    onMessage('');
    setDraft(value);
    setRemoving(null);
  }

  async function update(operation: () => Promise<LlmProviderSnapshot>, success: string) {
    setBusy(true);
    onMessage('');
    try {
      const result = await operation();
      setSnapshot(result);
      setDraft(null);
      setRemoving(null);
      onMessage(result.proxy.state === 'error' ? '配置已保存，代理未能启动。' : success);
    } catch (error) {
      onMessage(toMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || busy) return;
    const apiKey = String(new FormData(event.currentTarget).get('apiKey') ?? '').trim();
    const input = apiKey ? { ...draft, apiKey } : draft;
    void update(() => window.noobi.saveLlmProvider(input), '模型供应商已保存。');
  }

  return (
    <section>
      <header className="settings-page-heading">
        <div>
          <span>OPENAI COMPATIBLE</span>
          <h3>LLM Provider · API Key</h3>
          <p>Codex 和自研 API 内核共用一份配置。项目可单独选择模型，停用全部供应商后恢复 ChatGPT 登录。</p>
        </div>
        <button
          type="button" className="primary-button compact" disabled={!snapshot || busy || Boolean(draft)}
          onClick={() => edit({ name: '', model: '', baseUrl: '', enabled: !providers.some((item) => item.enabled) })}
        >
          <Plus size={13} /> 新增供应商
        </button>
      </header>

      {loadError ? <p role="alert" className="runtime-error">{loadError}</p> : null}
      {!snapshot && !loadError ? <p role="status">正在读取配置…</p> : null}
      {proxy && !draft ? (
        <div className={`runtime-card state-${running ? 'ready' : proxy.state}`} role="status">
          <div className="runtime-card-heading">
            <span className={`runtime-dot state-${running ? 'ready' : proxy.state}`} />
            <div>
              <strong>{running ? `本地代理运行中 · 127.0.0.1:${proxy.port}`
                : proxy.state === 'error' ? '本地代理启动失败' : '本地代理已停用'}</strong>
              <small>{running ? '在供应商编辑页可测试连通并查看模型列表。' : 'CODEX APP SERVER'}</small>
            </div>
          </div>
          {proxy.state === 'error' ? <p className="runtime-error">{proxy.message}</p> : null}
          {running ? (
            <dl style={{ gridTemplateColumns: 'minmax(0, 2fr) minmax(0, 1fr)' }}>
              <div><dt>Base URL</dt><dd title={proxy.baseUrl}>{proxy.baseUrl}</dd></div>
              <div><dt>当前模型</dt><dd title={proxy.model}>{proxy.model}</dd></div>
            </dl>
          ) : null}
        </div>
      ) : null}

      {draft ? (
        <form className="mcp-editor" onSubmit={submit}>
          <header>
            <div><span>CHAT COMPLETIONS</span><strong>{selected ? '编辑供应商' : '新增供应商'}</strong></div>
            <span className="draft-badge">API Key {selected?.hasApiKey ? '已保存' : '未保存'}</span>
          </header>
          <div className="mcp-editor-grid">
            <label>
              <span>名称</span>
              <input autoFocus required maxLength={500} placeholder="例如 DeepSeek" value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            </label>
            <label>
              <span>Base URL</span>
              <input type="url" required maxLength={2048} spellCheck={false} placeholder="https://api.example.com/v1"
                value={draft.baseUrl} onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })} />
              <small>填写服务根地址，系统会追加 /chat/completions。仅本机地址支持 HTTP。</small>
            </label>
            <label className="mcp-target">
              <span>API Key</span>
              <input type="password" name="apiKey" autoComplete="new-password" maxLength={16384} spellCheck={false}
                onChange={() => setKeyRevision((current) => current + 1)}
                required={draft.enabled && !selected?.hasApiKey}
                placeholder={selected?.hasApiKey ? '留空保留原密钥，更换地址时请重新输入' : '启用时必填'} />
              <small>密钥由系统加密保存在这台设备上。输入新密钥会覆盖旧密钥。</small>
            </label>
            <ModelFields key={`${draft.baseUrl}:${keyRevision}`} providerId={draft.id} baseUrl={draft.baseUrl}
              value={draft.model} disabled={busy} onChange={(model) => setDraft({ ...draft, model })} />
          </div>
          <footer>
            <label className="switch-control">
              <input type="checkbox" checked={draft.enabled} onChange={(event) => setDraft({ ...draft, enabled: event.target.checked })} />
              <span aria-hidden="true" /><strong>启用供应商</strong>
            </label>
            <div>
              <button type="button" className="secondary-button compact" disabled={busy} onClick={() => edit(null)}>取消</button>
              <button type="submit" className="primary-button compact" disabled={busy}>
                <Save size={13} /> {busy ? '保存中…' : '保存供应商'}
              </button>
            </div>
          </footer>
        </form>
      ) : null}

      <div className="mcp-list">
        {providers.map((item) => (
          <article className="mcp-row" key={item.id}>
            <span className={`mcp-status status-${running && proxy.providerId === item.id ? 'connected' : item.enabled ? 'error' : 'stopped'}`} />
            <div>
              <span>API Key {item.hasApiKey ? '已设置' : '未设置'}</span>
              <strong style={{ overflowWrap: 'anywhere' }}>{item.name} · {item.model}</strong>
              <code title={item.baseUrl}>{item.baseUrl}</code>
            </div>
            <label className="switch-control compact-switch">
              <input type="checkbox" checked={item.enabled} disabled={busy || Boolean(draft)} aria-label={`启用 ${item.name}`}
                onChange={() => {
                  const input = { ...draftFor(item), enabled: !item.enabled };
                  if (input.enabled && !item.hasApiKey) edit(input);
                  else void update(() => window.noobi.saveLlmProvider(input), input.enabled ? '供应商已启用。' : '供应商已停用。');
                }} />
              <span aria-hidden="true" />
            </label>
            <div className="row-actions">
              <button className="icon-button compact" type="button" title="编辑" aria-label={`编辑 ${item.name}`}
                disabled={busy || Boolean(draft)} onClick={() => edit(draftFor(item))}><Pencil size={14} /></button>
              <button className={`icon-button compact ${removing === item.id ? 'confirm-remove' : ''}`} type="button"
                title={removing === item.id ? '再次点击删除供应商及密钥' : '删除'}
                aria-label={`${removing === item.id ? '确认删除' : '删除'} ${item.name}`}
                disabled={busy || Boolean(draft)} onBlur={() => setRemoving(null)}
                onClick={() => {
                  if (removing === item.id) void update(() => window.noobi.removeLlmProvider(item.id), '已删除供应商及密钥。');
                  else setRemoving(item.id);
                }}>
                {removing === item.id ? <Check size={14} /> : <Trash2 size={14} />}
              </button>
            </div>
          </article>
        ))}
        {snapshot && !providers.length && !draft ? (
          <div className="empty-extension-state">
            <Network size={20} /><strong>尚未添加模型供应商</strong>
            <span>使用支持 Chat Completions 和流式响应的服务。</span>
          </div>
        ) : null}
      </div>
    </section>
  );
}
