import { Check, ChevronRight, Download, Search } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';

import type { LlmModelList } from '../../shared/contracts';
import { mergeModelCatalog, searchModels } from '../../shared/modelCatalog';
import { toMessage } from '../ui';

export function useProviderModels(providerId?: string, baseUrl?: string) {
  const [list, setList] = useState<LlmModelList | null>(null);
  const [pending, setPending] = useState<'list' | 'test' | null>(null);
  const [error, setError] = useState('');

  async function query(action: 'list' | 'test', form?: HTMLFormElement | null) {
    if (pending) return;
    setPending(action);
    setError('');
    try {
      const apiKey = form ? String(new FormData(form).get('apiKey') ?? '').trim() : '';
      setList(await window.noobi.queryLlmModels({ id: providerId, baseUrl, ...(apiKey ? { apiKey } : {}) }));
    } catch (reason) {
      setList(null);
      setError(toMessage(reason));
    } finally {
      setPending(null);
    }
  }
  return { list, pending, error, query };
}

type ProviderModels = ReturnType<typeof useProviderModels>;

export function ModelAvailability({ state, value }: { state: ProviderModels; value: string }) {
  const { error, list, pending } = state;
  if (error) return <div role="alert" className="runtime-error">{error}</div>;
  if (!list || pending) return null;
  const missing = value && !list.models.includes(value);
  return (
    <div role="status" className={`arcove-availability-banner${missing ? ' is-warning' : ''}`}>
      <span>
        已连通 · {list.latencyMs} ms · {list.models.length} 个模型
        {value && !missing ? ' · 当前模型在列表中' : ''}
      </span>
      {missing ? <small>该供应商可能不提供此模型，请确认。</small> : null}
    </div>
  );
}

type PanelProps = {
  value: string;
  onChange: (id: string) => void;
  /** Defined only for a Codex account, including the signed-out catalog preview. */
  accountIds?: readonly string[];
  state: ProviderModels;
  maxLength?: number;
  disabled?: boolean;
  home?: boolean;
  onConfigure?: () => void;
};

export function ModelCatalogPanel({
  value, onChange, accountIds, state, maxLength = 500, disabled, home, onConfigure,
}: PanelProps) {
  const [search, setSearch] = useState('');
  const [custom, setCustom] = useState('');
  const [filter, setFilter] = useState<'all' | 'listed' | 'custom'>('all');
  const results = useRef<HTMLDivElement>(null);
  const choices = useMemo(() => mergeModelCatalog(accountIds ?? state.list?.models ?? []), [accountIds, state.list]);
  const groups = useMemo(() => searchModels(choices, search, filter === 'listed'), [choices, filter, search]);
  const count = accountIds?.length ?? state.list?.models.length;
  const onlyGroup = groups.size === 1 ? groups.values().next().value : undefined;
  const note = filter === 'custom' ? undefined
    : search.trim() ? (onlyGroup?.length === 1 ? onlyGroup[0].note : undefined)
    : choices.find((item) => item.id === value)?.note;
  const canSubmit = Boolean(custom.trim()) && !disabled && custom.length <= maxLength;
  const source = accountIds ? '账户目录' : '供应商';
  return (
    <div className="arcove-catalog-panel">
      <div className="arcove-catalog-header">
        <div className="arcove-catalog-tabs" role="group" aria-label="模型筛选">
          {(['all', 'listed', 'custom'] as const).map((tab) => (
            <button key={tab} type="button" aria-pressed={filter === tab} disabled={disabled}
              className={filter === tab ? 'is-active' : ''}
              onClick={(event) => {
                setFilter(tab);
                if (tab === 'listed' && !accountIds && !state.list) void state.query('list', event.currentTarget.form);
              }}>
              {tab === 'all' ? '全部模型' : tab === 'listed' ? `${source}${count === undefined ? '' : ' ' + count}` : '自定义输入'}
            </button>
          ))}
        </div>
        {home ? (
          <button className="secondary-button compact arcove-catalog-fetch" type="button"
            disabled={disabled || Boolean(state.pending)}
            onClick={() => accountIds ? onConfigure?.() : void state.query('list')}>
            <Download size={13} />{accountIds ? '配置供应商' : state.pending ? '获取中…' : '获取供应商模型'}
          </button>
        ) : null}
      </div>
      {filter === 'custom' ? (
        <div className="arcove-catalog-custom">
          <input aria-label="自定义模型 ID" autoFocus className="arcove-catalog-input" disabled={disabled} spellCheck={false}
            maxLength={maxLength} placeholder="输入模型 ID，例如 gpt-6.3-astra" value={custom}
            onChange={(event) => setCustom(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (canSubmit) onChange(custom.trim());
            }} />
          <button type="button" className="primary-button compact" disabled={!canSubmit}
            onClick={() => onChange(custom.trim())}>使用此 ID</button>
        </div>
      ) : (
        <>
          <div className="arcove-catalog-search">
            <Search size={14} />
            <input aria-label="搜索模型" type="search" autoFocus={home} disabled={disabled} spellCheck={false}
              className="arcove-catalog-input" placeholder="搜索系列、模型名称或 ID"
              value={search} onChange={(event) => setSearch(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.preventDefault();
                if (event.key === 'ArrowDown') {
                  event.preventDefault();
                  event.stopPropagation();
                  results.current?.querySelector<HTMLButtonElement>('button:enabled')?.focus();
                }
              }} />
          </div>
          <div ref={results} key={filter + search} role="listbox" aria-label="可选模型"
            className={`arcove-catalog-list${home ? ' is-popover' : ''}`}>
            {Array.from(groups, ([series, group]) => (
              <div key={series} role="group" aria-label={series} className="arcove-catalog-group">
                <div className="arcove-catalog-series">
                  <strong>{series}</strong>
                  <span>{group.length}</span>
                </div>
                <div className="home-model-options arcove-catalog-options">
                  {group.map((item) => {
                    const selected = item.id === value;
                    const unavailable = item.id.length > maxLength;
                    const label = accountIds ? (item.listed ? '账户目录' : '需账户可用')
                      : item.listed ? '已列出' : state.list ? '未列出' : item.tier;
                    return (
                      <button key={item.id} type="button" role="option" aria-selected={selected}
                        className={`arcove-catalog-option${selected ? ' is-selected' : ''}`} disabled={disabled || unavailable}
                        title={unavailable ? `此内核的模型 ID 不能超过 ${maxLength} 个字符` : item.note ?? item.id}
                        onClick={() => onChange(item.id)}>
                        <span className="arcove-catalog-option-main">
                          <span className="arcove-catalog-option-copy">
                            <strong>{item.displayName}</strong>
                            {item.id !== item.displayName ? <small>{item.id}</small> : null}
                          </span>
                          {item.badge ? <em className="arcove-catalog-badge">{item.badge}</em> : null}
                          <small className={`arcove-catalog-tier${item.listed ? ' is-listed' : ''}`}>{label}</small>
                        </span>
                        <i aria-hidden="true">{selected ? <Check size={15} /> : <ChevronRight size={14} />}</i>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            {!groups.size ? (
              <p role="status" className="arcove-catalog-empty">
                {state.pending ? '正在获取模型…' : '未找到模型，可切换到自定义输入。'}
              </p>
            ) : null}
          </div>
        </>
      )}
      {note ? <small className="arcove-catalog-note">{note}</small> : null}
      {home ? <ModelAvailability state={state} value={value} /> : null}
    </div>
  );
}
