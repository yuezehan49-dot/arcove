import { Check, ChevronDown, Sparkles } from 'lucide-react';
import React, { type KeyboardEvent } from 'react';

import type { NoobiPackId } from '../../shared/contracts';
import { companionFrame } from '../assets/arcove/companions';
import { studios } from '../assets/arcove/scenes';

export interface NoobiPackOption {
  id: NoobiPackId;
  name: string;
  eyebrow: string;
  description: string;
  avatarLabel: string;
  avatarDescription: string;
  sceneDescription: string;
  sceneImage: string;
  avatarImage: string;
}

export const NOOBI_PACK_OPTIONS: readonly NoobiPackOption[] = [
  {
    id: 'classic',
    name: '潮汐灯塔',
    eyebrow: 'TIDAL BEACON',
    description: '小弧 · 潮汐灯塔',
    avatarLabel: '小弧',
    avatarDescription: '戴着薄荷色光环，喜欢把复杂的玩法拆成小步骤。',
    sceneDescription: '在浪花与灯塔之间，搭建第一款游戏。',
    sceneImage: studios.classic,
    avatarImage: companionFrame('classic', 'idle-a'),
  },
  {
    id: 'mosslight',
    name: '林间平台',
    eyebrow: 'FERN DECK',
    description: '芽芽 · 林间平台',
    avatarLabel: '芽芽',
    avatarDescription: '头顶两片嫩叶，喜欢探索地图里的隐藏路线。',
    sceneDescription: '薄雾和远山围绕的林间工作平台。',
    sceneImage: studios.mosslight,
    avatarImage: companionFrame('mosslight', 'idle-a'),
  },
  {
    id: 'starforge',
    name: '深空天台',
    eyebrow: 'ORBIT LAB',
    description: '逐光 · 深空天台',
    avatarLabel: '逐光',
    avatarDescription: '一对接收天线，随时准备调试新机关。',
    sceneDescription: '在行星光环下调试游戏机制。',
    sceneImage: studios.starforge,
    avatarImage: companionFrame('starforge', 'idle-a'),
  },
  {
    id: 'twilight',
    name: '月牙湾',
    eyebrow: 'MOON COVE',
    description: '望舒 · 月牙湾',
    avatarLabel: '望舒',
    avatarDescription: '戴着一弯新月，喜欢推敲剧情与谜题。',
    sceneDescription: '在紫色的月光下编排世界与故事。',
    sceneImage: studios.twilight,
    avatarImage: companionFrame('twilight', 'idle-a'),
  },
  {
    id: 'hellokitty',
    name: '彩虹浮港',
    eyebrow: 'PRISM PORT',
    description: '泡芙 · 彩虹浮港',
    avatarLabel: '泡芙',
    avatarDescription: '桃色双环陪着你，擅长捕捉有趣的细节。',
    sceneDescription: '云层升起彩虹，浮港染上蜜桃色。',
    sceneImage: studios.hellokitty,
    avatarImage: companionFrame('hellokitty', 'idle-a'),
  },
] as const;

export function noobiPackGridColumnCount(container: HTMLElement | null): number {
  if (!container) return 1;
  const tracks = getComputedStyle(container).gridTemplateColumns
    .split(/\s+/)
    .filter((track) => track && track !== 'none');
  return Math.max(1, tracks.length);
}

export function noobiPackLabel(id: NoobiPackId): string {
  return NOOBI_PACK_OPTIONS.find((option) => option.id === id)?.name ?? '潮汐灯塔';
}

interface NoobiPackPickerProps {
  value: NoobiPackId | null;
  globalValue?: NoobiPackId;
  mode: 'global' | 'project';
  variant?: 'cards' | 'compact';
  presentation?: 'bundle' | 'character';
  disabled?: boolean;
  busy?: boolean;
  onChange: (value: NoobiPackId | null) => void;
}

export function NoobiPackPicker({
  value,
  globalValue = 'classic',
  mode,
  variant = 'cards',
  presentation = 'bundle',
  disabled = false,
  busy = false,
  onChange,
}: NoobiPackPickerProps) {
  const resolvedValue = value ?? globalValue;
  const resolvedOption = NOOBI_PACK_OPTIONS.find((option) => option.id === resolvedValue)
    ?? NOOBI_PACK_OPTIONS[0];

  if (variant === 'compact') {
    return (
      <label
        className={`noobi-pack-compact is-${resolvedValue}${value === null ? ' is-inherited' : ''}`}
        title={disabled ? 'Agent 运行期间不能切换制作场景' : '选择这个项目的弧岛形象与制作场景'}
      >
        <span
          className="noobi-pack-compact-swatch"
          aria-hidden="true"
          style={{ backgroundImage: `url(${resolvedOption.sceneImage})` }}
        >
          <img src={resolvedOption.avatarImage} alt="" draggable={false} />
        </span>
        <span className="noobi-pack-compact-copy" aria-hidden="true">
          <small>{mode === 'global' ? '默认场景' : value === null ? '跟随全局' : '项目场景'}</small>
          <strong>{busy ? '保存中…' : noobiPackLabel(resolvedValue)}</strong>
        </span>
        <select
          aria-label="项目弧岛形象与制作场景"
          value={value ?? 'inherit'}
          disabled={disabled || busy}
          onChange={(event) => {
            const nextValue = event.target.value;
            onChange(nextValue === 'inherit' ? null : nextValue as NoobiPackId);
          }}
        >
          {mode === 'project' ? (
            <option value="inherit">跟随全局（当前：{noobiPackLabel(globalValue)}）</option>
          ) : null}
          {NOOBI_PACK_OPTIONS.map((option) => (
            <option key={option.id} value={option.id}>{option.name} · {option.avatarLabel}</option>
          ))}
        </select>
        <ChevronDown size={12} aria-hidden="true" />
      </label>
    );
  }

  const options: Array<NoobiPackOption & { inherited?: boolean }> = mode === 'project'
    ? [{
        ...NOOBI_PACK_OPTIONS.find((option) => option.id === globalValue)!,
        id: globalValue,
        name: `跟随全局 · ${noobiPackLabel(globalValue)}`,
        eyebrow: 'FOLLOW GLOBAL',
        description: '项目会自动使用设置中的全局默认主题包。',
        inherited: true,
      }, ...NOOBI_PACK_OPTIONS]
    : [...NOOBI_PACK_OPTIONS];

  function selectAt(index: number) {
    const option = options[index];
    if (!option) return;
    onChange(option.inherited ? null : option.id);
  }

  function handleArrowKey(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const container = event.currentTarget.parentElement;
    const columnCount = noobiPackGridColumnCount(container);
    let nextIndex = index;
    if (event.key === 'Home') nextIndex = 0;
    if (event.key === 'End') nextIndex = options.length - 1;
    if (event.key === 'ArrowLeft') nextIndex = (index - 1 + options.length) % options.length;
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % options.length;
    if (event.key === 'ArrowUp') nextIndex = Math.max(0, index - columnCount);
    if (event.key === 'ArrowDown') nextIndex = Math.min(options.length - 1, index + columnCount);
    const nextButton = container?.querySelector<HTMLButtonElement>(`button[data-pack-index="${nextIndex}"]`);
    nextButton?.focus();
    selectAt(nextIndex);
  }

  return (
    <div
      className={`noobi-pack-picker mode-${mode} presentation-${presentation}`}
      role="radiogroup"
      aria-label={presentation === 'character'
        ? '选择默认弧岛角色'
        : mode === 'global' ? '默认弧岛形象与制作场景' : '项目弧岛形象与制作场景'}
      aria-busy={busy}
    >
      {options.map((option, index) => {
        const selected = option.inherited ? value === null : value === option.id;
        return (
          <button
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={presentation === 'character'
              ? `${option.avatarLabel}：${option.avatarDescription}`
              : `${option.name}：${option.description}`}
            data-pack-kind={presentation}
            data-pack-index={index}
            className={`noobi-pack-card pack-${option.id}${selected ? ' is-selected' : ''}${option.inherited ? ' is-inherited' : ''}`}
            key={option.inherited ? 'inherit' : option.id}
            disabled={disabled || busy}
            tabIndex={selected || (!options.some((item) => item.inherited ? value === null : value === item.id) && index === 0) ? 0 : -1}
            onKeyDown={(event) => handleArrowKey(event, index)}
            onClick={() => selectAt(index)}
          >
            <span
              className={`noobi-pack-preview${presentation === 'character' ? ' noobi-character-preview' : ''}`}
              aria-hidden="true"
            >
              {presentation === 'bundle' ? (
                <img
                  className="noobi-pack-scene-image"
                  src={option.sceneImage}
                  alt=""
                  draggable={false}
                />
              ) : null}
              <img
                className={`noobi-pack-avatar-image${presentation === 'character' ? ' noobi-character-avatar-image' : ''}`}
                src={option.avatarImage}
                alt=""
                draggable={false}
              />
              {option.inherited ? <Sparkles className="noobi-pack-follow-icon" size={17} /> : null}
            </span>
            <span className="noobi-pack-card-copy">
              <small>{presentation === 'character' ? `PARTNER 0${index + 1}` : option.eyebrow}</small>
              <strong>{presentation === 'character' ? option.avatarLabel : option.name}</strong>
              <span>{presentation === 'character' ? option.avatarDescription : option.description}</span>
            </span>
            <span className="noobi-pack-check" aria-hidden="true"><Check size={13} /></span>
          </button>
        );
      })}
    </div>
  );
}
