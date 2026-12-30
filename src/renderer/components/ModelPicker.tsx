import { Check, ChevronDown, RotateCcw, Zap } from 'lucide-react';
import React, { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';

import type { ModelOption } from '../../shared/contracts';
import { modelOptionFor } from '../../shared/modelCatalog';
import { ModelCatalogPanel, useProviderModels } from './ModelCatalogPanel';

interface ModelPickerProps {
  models: readonly ModelOption[];
  value: string;
  effort: string;
  defaultModel?: string | null;
  defaultEffort?: string | null;
  hasOverride?: boolean;
  compact?: boolean;
  saving?: boolean;
  previewCatalog?: boolean;
  providerId?: string;
  directApi?: boolean;
  maxLength?: number;
  disabled?: boolean;
  onConfigure: () => void;
  onChange: (model: string) => void;
  onEffortChange: (effort: string) => void;
  onReset: () => void;
}

const EFFORT_LABELS: Readonly<Record<string, string>> = {
  minimal: '极低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高', ultra: 'Ultra',
};

export function effortDisplayLabel(effort: string): string {
  return EFFORT_LABELS[effort] ?? effort.toUpperCase();
}

export function ModelPicker({
  models, value, effort, defaultModel, defaultEffort, previewCatalog, providerId,
  maxLength, disabled, compact, saving, hasOverride, directApi, onConfigure, onChange, onEffortChange, onReset,
}: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState<'model' | 'effort'>('model');
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const state = useProviderModels(providerId);
  const active = modelOptionFor(value, models, Boolean(providerId), directApi);
  const fallback = modelOptionFor(defaultModel ?? '', models, Boolean(providerId), directApi);
  const efforts = active?.efforts ?? [];
  const currentEffort = efforts.includes(effort) ? effort : active?.defaultEffort;
  const resetEffort = defaultEffort && fallback?.efforts.includes(defaultEffort) ? defaultEffort : fallback?.defaultEffort;
  const atDefault = !hasOverride && active?.model === fallback?.model && currentEffort === resetEffort;

  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  // Anchor outside the scrollable prompt so a long catalog stays inside the viewport.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = trigger.current?.getBoundingClientRect();
      const panel = menu.current;
      if (!rect || !panel) return;
      const left = Math.min(rect.left, window.innerWidth - panel.offsetWidth - 12);
      const top = rect.top > window.innerHeight / 2
        ? rect.top - panel.offsetHeight - 10
        : Math.min(rect.bottom + 10, window.innerHeight - panel.offsetHeight - 12);
      panel.style.left = `${Math.max(12, left)}px`;
      panel.style.top = `${Math.max(12, top)}px`;
    };
    const outside = (event: Event) => {
      const target = event.target as Node;
      if (!menu.current?.contains(target) && !trigger.current?.contains(target)) setOpen(false);
    };
    place();
    const observer = new ResizeObserver(place);
    observer.observe(menu.current!);
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
    };
  }, [open]);

  function close() {
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  function handleKeys(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.target instanceof HTMLInputElement || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const buttons = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('button:enabled') ?? []);
    if (!buttons.length) return;
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1
      : (index + (event.key === 'ArrowUp' ? -1 : 1) + buttons.length) % buttons.length;
    buttons[next]?.focus();
  }

  const toggle = () => {
    setSection('model');
    setOpen(!open);
  };

  return (
    <div className="home-model-picker">
      <button ref={trigger} className="home-model-trigger" type="button" disabled={disabled || saving}
        style={compact ? { maxWidth: '100%', minHeight: 32, padding: '0 8px', gap: 4, borderRadius: 'var(--radius-control)' } : undefined}
        aria-label="切换模型与推理强度" aria-haspopup="dialog" aria-expanded={open}
        title={previewCatalog ? '查看模型目录' : active?.model ?? '查看模型'} onClick={toggle}
        onKeyDown={(event) => {
          if (['ArrowUp', 'ArrowDown'].includes(event.key)) { event.preventDefault(); toggle(); }
        }}>
        {compact ? null : <Zap size={14} />}
        <strong>{previewCatalog ? '查看模型' : active?.displayName ?? '查看模型'}</strong>
        {!previewCatalog && currentEffort ? <em>{effortDisplayLabel(currentEffort)}</em> : null}
        <ChevronDown className={open ? 'is-open' : ''} size={13} />
      </button>

      {open ? createPortal(
        <div ref={menu} className="home-model-menu" role="dialog" aria-label="模型与推理设置" onKeyDown={handleKeys}
          style={{ position: 'fixed', bottom: 'auto', width: 'min(476px, 100vw - 24px)', maxHeight: 'calc(100vh - 24px)',
            padding: 14, gap: 10, zIndex: 100, background: 'var(--panel)', overscrollBehavior: 'contain' }}>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr auto', gap: 6 }}>
            <button className={`home-model-row ${section === 'model' ? 'is-open' : ''}`} type="button"
              aria-pressed={section === 'model'} onClick={() => setSection('model')}>
              <span>模型</span><small title={value}>{previewCatalog ? '目录' : value}</small>
            </button>
            <button className={`home-model-row ${section === 'effort' ? 'is-open' : ''}`} type="button"
              aria-pressed={section === 'effort'} disabled={!efforts.length || saving} onClick={() => setSection('effort')}>
              <span>推理强度</span><small>{currentEffort ? effortDisplayLabel(currentEffort) : '—'}</small>
            </button>
            <button className="icon-button" type="button" disabled={atDefault || saving} aria-label="重置为默认设置" style={{ borderRadius: 'var(--radius-control)' }}
              title="恢复默认模型与推理强度" onClick={() => {
                onReset();
                close();
              }}><RotateCcw size={15} /></button>
          </div>
          {section === 'model' ? (
            <ModelCatalogPanel home state={state} value={value} maxLength={maxLength} disabled={saving}
              accountIds={providerId ? undefined : models.map((item) => item.model)}
              onConfigure={() => { close(); onConfigure(); }}
              onChange={(id) => {
                onChange(id);
                if (!state.list || state.list.models.includes(id)) close();
              }} />
          ) : (
            <div className="home-model-options" role="listbox" aria-label="选择推理强度">
              {efforts.map((item) => (
                <button key={item} className={item === currentEffort ? 'is-selected' : ''} type="button"
                  role="option" aria-selected={item === currentEffort} onClick={() => { onEffortChange(item); close(); }}>
                  <span><strong>{effortDisplayLabel(item)}</strong><small>{item.toUpperCase()}</small></span>
                  {item === currentEffort ? <Check size={15} /> : null}
                </button>
              ))}
            </div>
          )}
        </div>, document.body,
      ) : null}
    </div>
  );
}
