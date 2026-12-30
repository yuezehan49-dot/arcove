import type { ModelOption } from './contracts.js';

export const CATALOG_VERSION = '2026.12.30.1';
export const CATALOG_UPDATED = '2026-12-30';

export interface CatalogEntry {
  series: string;
  id: string;
  displayName: string;
  tier: string;
  source: 'AIHubMix' | 'OpenRouter' | 'Ollama';
  /** Use this exact alternative only when it occurs in the live list. */
  openRouterId?: string;
  badge?: '新' | '推荐';
  note?: string;
}

// One row per model. Source records where the primary ID was checked, not account access.
// See docs/model-catalog.md for the public endpoints and maintenance procedure.
export const MODEL_CATALOG: readonly CatalogEntry[] = [
  { series: 'GPT', id: 'gpt-6.3-astra', displayName: 'GPT-6.3 Astra', tier: '旗舰', source: 'AIHubMix', openRouterId: 'openai/gpt-6.3-astra', badge: '新', note: 'Ultra 是 Codex 推理档位，需账户和运行时支持。' },
  { series: 'GPT', id: 'gpt-6.2-astra', displayName: 'GPT-6.2 Astra', tier: '旗舰', source: 'AIHubMix', openRouterId: 'openai/gpt-6.2-astra' },
  { series: 'GPT', id: 'openai/gpt-6.2-astra-pro', displayName: 'GPT-6.2 Astra Pro', tier: 'Pro', source: 'OpenRouter' },
  { series: 'GPT', id: 'gpt-6.2-sol', displayName: 'GPT-6.2 Sol', tier: '通用', source: 'AIHubMix', openRouterId: 'openai/gpt-6.2-sol', badge: '推荐' },
  { series: 'GPT', id: 'openai/gpt-6.2-sol-pro', displayName: 'GPT-6.2 Sol Pro', tier: 'Pro', source: 'OpenRouter' },
  { series: 'GPT', id: 'openai/gpt-6.2-cyber', displayName: 'GPT-6.2 Cyber', tier: '专项', source: 'OpenRouter' },
  { series: 'GPT', id: 'gpt-6.1-sol', displayName: 'GPT-6.1 Sol', tier: '通用', source: 'AIHubMix', openRouterId: 'openai/gpt-6.1-sol' },
  { series: 'GPT', id: 'openai/gpt-6.1-sol-pro', displayName: 'GPT-6.1 Sol Pro', tier: 'Pro', source: 'OpenRouter' },
  { series: 'GPT', id: 'gpt-6.1-terra', displayName: 'GPT-6.1 Terra', tier: '高效', source: 'AIHubMix', openRouterId: 'openai/gpt-6.1-terra' },
  { series: 'GPT', id: 'openai/gpt-6.1-terra-pro', displayName: 'GPT-6.1 Terra Pro', tier: 'Pro', source: 'OpenRouter' },
  { series: 'GPT', id: 'gpt-6-astra', displayName: 'GPT-6 Astra', tier: '旗舰', source: 'AIHubMix', openRouterId: 'openai/gpt-6-astra' },
  { series: 'GPT', id: 'openai/gpt-6-astra-pro', displayName: 'GPT-6 Astra Pro', tier: 'Pro', source: 'OpenRouter' },
  { series: 'GPT', id: 'gpt-6-sol', displayName: 'GPT-6 Sol', tier: '通用', source: 'AIHubMix', openRouterId: 'openai/gpt-6-sol' },
  { series: 'GPT', id: 'openai/gpt-6-sol-pro', displayName: 'GPT-6 Sol Pro', tier: 'Pro', source: 'OpenRouter' },
  { series: 'GPT', id: 'gpt-6-luna', displayName: 'GPT-6 Luna', tier: '轻量', source: 'AIHubMix', openRouterId: 'openai/gpt-6-luna' },
  { series: 'GPT', id: 'openai/gpt-6-luna-pro', displayName: 'GPT-6 Luna Pro', tier: 'Pro', source: 'OpenRouter' },
  { series: 'GPT', id: 'gpt-5.6-sol', displayName: 'GPT-5.6 Sol', tier: '通用', source: 'AIHubMix', openRouterId: 'openai/gpt-5.6-sol' },
  { series: 'GPT', id: 'openai/gpt-5.6-sol-pro', displayName: 'GPT-5.6 Sol Pro', tier: 'Pro', source: 'OpenRouter' },
  { series: 'GPT', id: 'gpt-5.6-terra', displayName: 'GPT-5.6 Terra', tier: '高效', source: 'AIHubMix', openRouterId: 'openai/gpt-5.6-terra' },
  { series: 'GPT', id: 'openai/gpt-5.6-terra-pro', displayName: 'GPT-5.6 Terra Pro', tier: 'Pro', source: 'OpenRouter' },
  { series: 'GPT', id: 'gpt-5.6-luna', displayName: 'GPT-5.6 Luna', tier: '轻量', source: 'AIHubMix', openRouterId: 'openai/gpt-5.6-luna' },
  { series: 'GPT', id: 'openai/gpt-5.6-luna-pro', displayName: 'GPT-5.6 Luna Pro', tier: 'Pro', source: 'OpenRouter' },
  { series: 'GPT', id: 'openai/gpt-5.6-cyber', displayName: 'GPT-5.6 Cyber', tier: '专项', source: 'OpenRouter' },
  { series: 'Claude', id: 'claude-opus-5-6', displayName: 'Claude Opus 5.6', tier: '旗舰', source: 'AIHubMix', openRouterId: 'anthropic/claude-opus-5.6', badge: '新' },
  { series: 'Claude', id: 'claude-sonnet-5-6', displayName: 'Claude Sonnet 5.6', tier: '通用', source: 'AIHubMix', openRouterId: 'anthropic/claude-sonnet-5.6', badge: '新' },
  { series: 'Claude', id: 'claude-haiku-5-5', displayName: 'Claude Haiku 5.5', tier: '轻量', source: 'AIHubMix', openRouterId: 'anthropic/claude-haiku-5.5', badge: '推荐' },
  { series: 'Claude', id: 'claude-fable-5-2', displayName: 'Claude Fable 5.2', tier: '推理', source: 'AIHubMix', openRouterId: 'anthropic/claude-fable-5.2' },
  { series: 'Claude', id: 'claude-opus-5-5', displayName: 'Claude Opus 5.5', tier: '旗舰', source: 'AIHubMix', openRouterId: 'anthropic/claude-opus-5.5' },
  { series: 'Claude', id: 'claude-sonnet-5-5', displayName: 'Claude Sonnet 5.5', tier: '通用', source: 'AIHubMix', openRouterId: 'anthropic/claude-sonnet-5.5' },
  { series: 'Claude', id: 'claude-fable-5-1', displayName: 'Claude Fable 5.1', tier: '推理', source: 'AIHubMix', openRouterId: 'anthropic/claude-fable-5.1' },
  { series: 'Claude', id: 'claude-opus-5', displayName: 'Claude Opus 5', tier: '旗舰', source: 'AIHubMix', openRouterId: 'anthropic/claude-opus-5' },
  { series: 'Claude', id: 'claude-sonnet-5', displayName: 'Claude Sonnet 5', tier: '通用', source: 'AIHubMix', openRouterId: 'anthropic/claude-sonnet-5' },
  { series: 'Claude', id: 'claude-fable-5', displayName: 'Claude Fable 5', tier: '推理', source: 'AIHubMix', openRouterId: 'anthropic/claude-fable-5' },
  { series: 'Claude', id: 'anthropic/claude-mythos-5.2', displayName: 'Claude Mythos 5.2', tier: '专项', source: 'OpenRouter' },
  { series: 'Claude', id: 'anthropic/claude-mythos-5.1', displayName: 'Claude Mythos 5.1', tier: '专项', source: 'OpenRouter' },
  { series: 'Claude', id: 'anthropic/claude-mythos-5', displayName: 'Claude Mythos 5', tier: '专项', source: 'OpenRouter' },
  { series: 'DeepSeek', id: 'deepseek-v4.1-flash-1214', displayName: 'DeepSeek V4.1 Flash 1214', tier: '高效', source: 'AIHubMix', openRouterId: 'deepseek/deepseek-v4.1-flash-1214', badge: '新' },
  { series: 'DeepSeek', id: 'deepseek-v4.1-flash', displayName: 'DeepSeek V4.1 Flash', tier: '高效', source: 'AIHubMix', openRouterId: 'deepseek/deepseek-v4.1-flash', badge: '推荐' },
  { series: 'DeepSeek', id: 'deepseek-v4.1-flash-1017', displayName: 'DeepSeek V4.1 Flash 1017', tier: '高效', source: 'AIHubMix', openRouterId: 'deepseek/deepseek-v4.1-flash-1017' },
  { series: 'DeepSeek', id: 'deepseek-v4-pro', displayName: 'DeepSeek V4 Pro', tier: 'Pro', source: 'AIHubMix', openRouterId: 'deepseek/deepseek-v4-pro' },
  { series: 'DeepSeek', id: 'deepseek-v4-flash', displayName: 'DeepSeek V4 Flash', tier: '高效', source: 'AIHubMix', openRouterId: 'deepseek/deepseek-v4-flash' },
  { series: 'DeepSeek', id: 'deepseek-v4-pro-0813', displayName: 'DeepSeek V4 Pro 0813', tier: 'Pro', source: 'AIHubMix', openRouterId: 'deepseek/deepseek-v4-pro-0813' },
  { series: 'DeepSeek', id: 'deepseek-v4-flash-0731', displayName: 'DeepSeek V4 Flash 0731', tier: '高效', source: 'AIHubMix', openRouterId: 'deepseek/deepseek-v4-flash-0731' },
  { series: 'DeepSeek', id: 'deepseek-v4-flash-vision-exp', displayName: 'DeepSeek V4 Flash Vision Exp', tier: '视觉', source: 'AIHubMix', openRouterId: 'deepseek/deepseek-v4-flash-vision-exp' },
  { series: 'Qwen', id: 'qwen/qwen3.8-max-prime', displayName: 'Qwen3.8 Max Prime', tier: '旗舰', source: 'OpenRouter', badge: '新' },
  { series: 'Qwen', id: 'qwen3.8-max', displayName: 'Qwen3.8 Max', tier: '旗舰', source: 'AIHubMix', badge: '推荐' },
  { series: 'Qwen', id: 'qwen3.8-flash', displayName: 'Qwen3.8 Flash', tier: '高效', source: 'AIHubMix', openRouterId: 'qwen/qwen3.8-flash' },
  { series: 'Qwen', id: 'qwen3.8-omni-flash', displayName: 'Qwen3.8 Omni Flash', tier: '多模态', source: 'AIHubMix', openRouterId: 'qwen/qwen3.8-omni-flash' },
  { series: 'Qwen', id: 'qwen3.8-27b', displayName: 'Qwen3.8 27B', tier: '开放权重', source: 'AIHubMix', openRouterId: 'qwen/qwen3.8-27b' },
  { series: 'Qwen', id: 'qwen3.8-2.4t-a95b', displayName: 'Qwen3.8 2.4T A95B', tier: '开放权重', source: 'AIHubMix', openRouterId: 'qwen/qwen3.8-2.4t-a95b' },
  { series: 'Qwen', id: 'qwen3.7-max', displayName: 'Qwen3.7 Max', tier: '旗舰', source: 'AIHubMix', openRouterId: 'qwen/qwen3.7-max' },
  { series: 'Qwen', id: 'qwen3.7-plus', displayName: 'Qwen3.7 Plus', tier: '通用', source: 'AIHubMix', openRouterId: 'qwen/qwen3.7-plus' },
  { series: 'Qwen', id: 'qwen3.7-flash', displayName: 'Qwen3.7 Flash', tier: '高效', source: 'AIHubMix', openRouterId: 'qwen/qwen3.7-flash' },
  { series: 'Qwen', id: 'qwen3.6-plus', displayName: 'Qwen3.6 Plus', tier: '通用', source: 'AIHubMix', openRouterId: 'qwen/qwen3.6-plus' },
  { series: 'Qwen', id: 'qwen3.5-plus', displayName: 'Qwen3.5 Plus', tier: '通用', source: 'AIHubMix' },
  { series: 'Qwen', id: 'qwen/qwen3-coder-next', displayName: 'Qwen3 Coder Next', tier: '编程', source: 'OpenRouter' },
  { series: 'Qwen', id: 'qwen3-coder-flash', displayName: 'Qwen3 Coder Flash', tier: '编程', source: 'AIHubMix', openRouterId: 'qwen/qwen3-coder-flash' },
  { series: 'MiMo', id: 'mimo-v2.6-pro', displayName: 'MiMo V2.6 Pro', tier: 'Pro', source: 'AIHubMix', openRouterId: 'xiaomi/mimo-v2.6-pro', badge: '推荐' },
  { series: 'MiMo', id: 'mimo-v2.6-flash', displayName: 'MiMo V2.6 Flash', tier: '高效', source: 'AIHubMix', openRouterId: 'xiaomi/mimo-v2.6-flash' },
  { series: 'MiMo', id: 'mimo-v2.6-pro-ultraspeed', displayName: 'MiMo V2.6 Pro UltraSpeed', tier: 'Pro', source: 'AIHubMix', openRouterId: 'xiaomi/mimo-v2.6-pro-ultraspeed' },
  { series: 'MiMo', id: 'xiaomi/mimo-v2.6-flash-mopd', displayName: 'MiMo V2.6 Flash MOPD', tier: '高效', source: 'OpenRouter' },
  { series: 'Kimi', id: 'kimi-k3.2-flash', displayName: 'Kimi K3.2 Flash', tier: '高效', source: 'AIHubMix', openRouterId: 'moonshotai/kimi-k3.2-flash', badge: '新' },
  { series: 'Kimi', id: 'kimi-k3.1-pro', displayName: 'Kimi K3.1 Pro', tier: 'Pro', source: 'AIHubMix', openRouterId: 'moonshotai/kimi-k3.1-pro', badge: '推荐' },
  { series: 'Kimi', id: 'kimi-k3', displayName: 'Kimi K3', tier: '通用', source: 'AIHubMix', openRouterId: 'moonshotai/kimi-k3' },
  { series: 'Kimi', id: 'kimi-k2.7-code', displayName: 'Kimi K2.7 Code', tier: '编程', source: 'AIHubMix', openRouterId: 'moonshotai/kimi-k2.7-code' },
  { series: 'Kimi', id: 'kimi-k2.6', displayName: 'Kimi K2.6', tier: '通用', source: 'AIHubMix', openRouterId: 'moonshotai/kimi-k2.6' },
  { series: 'Kimi', id: 'kimi-k2.5', displayName: 'Kimi K2.5', tier: '通用', source: 'AIHubMix', openRouterId: 'moonshotai/kimi-k2.5' },
  { series: 'Kimi', id: 'kimi-k2-thinking', displayName: 'Kimi K2 Thinking', tier: '推理', source: 'AIHubMix' },
  { series: 'GLM', id: 'glm-5.4', displayName: 'GLM 5.4', tier: '旗舰', source: 'AIHubMix', openRouterId: 'z-ai/glm-5.4', badge: '新' },
  { series: 'GLM', id: 'glm-5.3-prime', displayName: 'GLM 5.3 Prime', tier: '旗舰', source: 'AIHubMix', openRouterId: 'z-ai/glm-5.3-prime' },
  { series: 'GLM', id: 'glm-5.3-flash', displayName: 'GLM 5.3 Flash', tier: '高效', source: 'AIHubMix', openRouterId: 'z-ai/glm-5.3-flash', badge: '推荐' },
  { series: 'GLM', id: 'glm-5.3-flashx', displayName: 'GLM 5.3 FlashX', tier: '高效', source: 'AIHubMix', openRouterId: 'z-ai/glm-5.3-flashx' },
  { series: 'GLM', id: 'glm-5.3', displayName: 'GLM 5.3', tier: '通用', source: 'AIHubMix', openRouterId: 'z-ai/glm-5.3' },
  { series: 'GLM', id: 'glm-5.2', displayName: 'GLM 5.2', tier: '通用', source: 'AIHubMix', openRouterId: 'z-ai/glm-5.2' },
  { series: 'GLM', id: 'glm-5.1', displayName: 'GLM 5.1', tier: '通用', source: 'AIHubMix', openRouterId: 'z-ai/glm-5.1' },
  { series: 'GLM', id: 'z-ai/glm-5', displayName: 'GLM 5', tier: '通用', source: 'OpenRouter' },
  { series: '自托管', id: 'Qwen/Qwen3-8B', displayName: 'Qwen3 8B', tier: 'vLLM', source: 'AIHubMix' },
  { series: '自托管', id: 'Qwen/Qwen3-14B', displayName: 'Qwen3 14B', tier: 'vLLM', source: 'AIHubMix' },
  { series: '自托管', id: 'Qwen/Qwen3-30B-A3B', displayName: 'Qwen3 30B A3B', tier: 'vLLM', source: 'AIHubMix' },
  { series: '自托管', id: 'deepseek-ai/DeepSeek-R1-Distill-Qwen-7B', displayName: 'DeepSeek R1 Distill Qwen 7B', tier: 'vLLM', source: 'AIHubMix' },
  { series: '自托管', id: 'qwen3:8b', displayName: 'Qwen3 8B', tier: 'Ollama', source: 'Ollama', note: '以供应商列表为准' },
  { series: '自托管', id: 'qwen3-coder:30b', displayName: 'Qwen3 Coder 30B', tier: 'Ollama', source: 'Ollama', note: '以供应商列表为准' },
  { series: '自托管', id: 'gpt-oss:20b', displayName: 'GPT-OSS 20B', tier: 'Ollama', source: 'Ollama', note: '以供应商列表为准' },
  { series: '自托管', id: 'llama3.2:3b', displayName: 'Llama 3.2 3B', tier: 'Ollama', source: 'Ollama', note: '以供应商列表为准' },
];

export interface ModelChoice extends Pick<CatalogEntry, 'series' | 'id' | 'displayName' | 'tier' | 'note' | 'badge'> {
  listed: boolean;
  alternateId?: string;
}

export function mergeModelCatalog(ids: readonly string[]): ModelChoice[] {
  const remaining = new Set(ids);
  const choices = MODEL_CATALOG.map<ModelChoice>(({ id, openRouterId, ...meta }) => {
    const routed = !remaining.has(id) && openRouterId && remaining.has(openRouterId);
    const selected = routed ? openRouterId : id;
    return { ...meta, id: selected, listed: remaining.delete(selected), alternateId: routed ? id : openRouterId };
  });
  for (const id of remaining) {
    choices.push({ id, displayName: id, tier: '', series: '其他模型', listed: true });
  }
  return choices;
}

export function searchModels(choices: readonly ModelChoice[], query: string, listedOnly = false) {
  const terms = query.toLowerCase().trim().split(/\s+/u);
  const groups = new Map<string, ModelChoice[]>();
  for (const item of choices) {
    if (listedOnly && !item.listed) continue;
    const text = [item.series, item.displayName, item.id, item.alternateId, item.tier, item.badge, item.note]
      .join(' ').toLowerCase();
    if (!terms.every((term) => text.includes(term))) continue;
    const group = groups.get(item.series) ?? [];
    group.push(item);
    groups.set(item.series, group);
  }
  return groups;
}

const gptIds = new Set(MODEL_CATALOG.filter(({ series }) => series === 'GPT')
  .flatMap(({ id, openRouterId }) => openRouterId ? [id, openRouterId] : [id]));
const chatEfforts = ['low', 'medium', 'high'];

/** Only send the common Chat Completions levels for exact GPT catalog IDs. */
export function chatReasoningEffort(id: string, effort: unknown): string | undefined {
  return gptIds.has(id) && typeof effort === 'string' && chatEfforts.includes(effort) ? effort : undefined;
}

export function apiEfforts(id: string) {
  return gptIds.has(id)
    ? { defaultEffort: 'medium', efforts: [...chatEfforts] }
    : { defaultEffort: '默认', efforts: ['默认'] };
}

/** Keep the user's exact ID, even when Codex doesn't know it. Never infer Ultra support. */
export function modelOptionFor(id: string, models: readonly ModelOption[], provider = false, directApi = false): ModelOption | null {
  const known = models.find((item) => item.model === id);
  if (known) return known;
  if (!id) return models.find((item) => item.isDefault) ?? models[0] ?? null;
  const defaults = provider ? models[0] : undefined;
  const levels = directApi ? apiEfforts(id) : defaults;
  return {
    id, model: id, displayName: id,
    description: defaults?.description ?? '需账户可用',
    isDefault: false,
    defaultEffort: levels?.defaultEffort ?? 'medium',
    efforts: levels?.efforts ?? ['medium'],
  };
}
