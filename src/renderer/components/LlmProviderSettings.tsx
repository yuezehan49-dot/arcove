import { Check, Network, Pencil, Plus, Save, Trash2 } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';

import type { LlmProviderSetting, LlmProviderSnapshot, SaveLlmProviderInput } from '../../shared/contracts.js';
import { toMessage } from '../ui.js';

function draftFor({ id, name, model, baseUrl, enabled }: LlmProviderSetting): SaveLlmProviderInput {
  return { id, name, model, baseUrl, enabled };
}

export function LlmProviderSettings({ onMessage }: { onMessage: (message: string) => void }) {
  const [snapshot, setSnapshot] = useState<LlmProviderSnapshot | null>(null);
  const [draft, setDraft] = useState<SaveLlmProviderInput | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState('');
  const providers = snapshot?.providers ?? [];
  const selected = providers.find((entry) => entry.id === draft?.id);
  const proxy = snapshot?.proxy;
  const running = proxy?.state === 'running';

  useEffect(() => {
    let cancelled = false;
    window.noobi.listLlmProviders().then(
      (result) => { if (!cancelled) setSnapshot(result); },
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
          <h3>LLM Provider</h3>
          <p>启用后，所有制作阶段都使用此处指定的模型。一次只能启用一家供应商，全部停用后恢复 ChatGPT 登录。</p>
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
      {proxy ? (
        <div className={`runtime-card state-${running ? 'ready' : proxy.state}`} role="status">
          <div className="runtime-card-heading">
            <span className={`runtime-dot state-${running ? 'ready' : proxy.state}`} />
            <div>
              <strong>{running ? `本地代理运行中 · 127.0.0.1:${proxy.port}`
                : proxy.state === 'error' ? '本地代理启动失败' : '本地代理已停用'}</strong>
              <small>{running ? '仅表示本地代理已启动，服务鉴权将在首次请求时验证。' : 'CODEX APP SERVER'}</small>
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
            <span className="draft-badge">API Key {selected?.hasApiKey ? '已设置' : '未设置'}</span>
          </header>
          <div className="mcp-editor-grid">
            <label>
              <span>名称</span>
              <input autoFocus required maxLength={500} placeholder="例如 DeepSeek" value={draft.name}
                onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
            </label>
            <label>
              <span>模型名</span>
              <input required maxLength={500} spellCheck={false} placeholder="例如 deepseek-chat" value={draft.model}
                onChange={(event) => setDraft({ ...draft, model: event.target.value })} />
            </label>
            <label className="mcp-target">
              <span>Base URL</span>
              <input type="url" required maxLength={2048} spellCheck={false} placeholder="https://api.example.com/v1"
                value={draft.baseUrl} onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })} />
              <small>填写服务根地址，系统会追加 /chat/completions。仅本机地址支持 HTTP。</small>
            </label>
            <label className="mcp-target">
              <span>API Key</span>
              <input type="password" name="apiKey" autoComplete="new-password" maxLength={16384} spellCheck={false}
                required={draft.enabled && !selected?.hasApiKey}
                placeholder={selected?.hasApiKey ? '留空保留原密钥，更换地址时请重新输入' : '启用时必填'} />
              <small>密钥由系统加密保存在这台设备上。输入新密钥会覆盖旧密钥。</small>
            </label>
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
