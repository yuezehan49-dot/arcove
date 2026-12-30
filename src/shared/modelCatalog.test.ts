import { describe, expect, it } from 'vitest';
import type { ModelOption } from './contracts';
import {
  CATALOG_UPDATED, CATALOG_VERSION, MODEL_CATALOG, apiEfforts, chatReasoningEffort, mergeModelCatalog, modelOptionFor, searchModels,
} from './modelCatalog';

const astra = 'gpt-6.3-astra';
const base: ModelOption = {
  id: 'base', model: 'base', isDefault: true, displayName: 'Base', description: '',
  defaultEffort: 'medium', efforts: ['low', 'medium', 'high'],
};

describe('Model catalog', () => {
  it('allows low, medium and high on exact GPT IDs and aliases only', () => {
    const gpt = MODEL_CATALOG.filter(({ series }) => series === 'GPT');
    expect(gpt.length).toBeGreaterThanOrEqual(23);
    for (const item of gpt) {
      for (const id of [item.id, item.openRouterId].filter((id): id is string => Boolean(id))) {
        for (const effort of ['low', 'medium', 'high']) expect(chatReasoningEffort(id, effort)).toBe(effort);
        expect(chatReasoningEffort(id, 'ultra')).toBeUndefined();
        expect(chatReasoningEffort(id, null)).toBeUndefined();
      }
    }
    for (const id of ['mimo-v2.6-pro', 'vendor/gpt-6.3-astra', 'gpt-6.3-astra:custom']) {
      expect(chatReasoningEffort(id, 'high')).toBeUndefined();
    }
  });

  it('uses the selected model for API effort choices even when the default belongs to another family', () => {
    const other = { ...base, ...apiEfforts('mimo-v2.6-pro') };
    expect(modelOptionFor(astra, [other], true, true)?.efforts).toEqual(['low', 'medium', 'high']);
    expect(modelOptionFor('mimo-v2.6-pro', [base], true, true)?.efforts).toEqual(['默认']);
  });

  it('has a dated version, complete entries and unique case-sensitive IDs', () => {
    expect(CATALOG_VERSION).toMatch(/^\d{4}\.\d{2}\.\d{2}\.\d+$/);
    expect(new Date(CATALOG_UPDATED).toISOString().slice(0, 10)).toBe(CATALOG_UPDATED);
    const ids = new Set<string>();
    for (const item of MODEL_CATALOG) {
      for (const field of [item.series, item.displayName, item.tier, item.source]) expect(field.trim()).toBeTruthy();
      for (const id of [item.id, item.openRouterId].filter((x): x is string => Boolean(x))) {
        expect(id).toMatch(/^\S{1,200}$/);
        expect(ids.has(id)).toBe(false);
        ids.add(id);
      }
      if (item.source === 'Ollama') expect(item.note).toContain('以供应商列表为准');
    }
    expect(JSON.stringify(MODEL_CATALOG)).not.toMatch(/noobi/i);
  });

  it('covers the model generations and self-hosted runtimes', () => {
    const ids = MODEL_CATALOG.map((item) => item.id);
    expect(ids).toEqual(expect.arrayContaining([
      'gpt-5.6-sol', 'gpt-6-astra', 'gpt-6.1-terra', 'gpt-6.2-sol', 'openai/gpt-6.2-astra-pro', astra,
      'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5', 'deepseek-v4.1-flash-1214',
      'qwen3.8-max', 'mimo-v2.6-pro', 'kimi-k2.7-code', 'kimi-k3.2-flash', 'glm-5.4', 'Qwen/Qwen3-8B', 'qwen3:8b',
    ]));
    expect(MODEL_CATALOG.some((item) => item.badge === '新')).toBe(true);
    expect(MODEL_CATALOG.some((item) => item.badge === '推荐')).toBe(true);
  });

  it('searches a series, name, ID, note and multi-word queries without changing the requested model', () => {
    const all = mergeModelCatalog([]);
    expect(searchModels(all, '6.3 Ultra').get('GPT')?.map((item) => item.id)).toEqual([astra]);
    expect(searchModels(all, ' ClAuDe   5.6 ').get('Claude')).toHaveLength(2);
    expect(searchModels(all, 'qwen3:8b').get('自托管')?.[0].id).toBe('qwen3:8b');
    expect(searchModels(all, 'not-in-this-catalog').size).toBe(0);
    expect(searchModels(all, '', true).size).toBe(0);
  });

  it('matches only exact live aliases, preserves provider-only IDs and avoids duplicates', () => {
    const routing = 'openai/' + astra;
    const choices = mergeModelCatalog([routing, routing, 'vendor/New:free', 'vendor/New:free']);
    const listed = searchModels(choices, '', true);
    expect(listed.get('GPT')?.[0].id).toBe(routing);
    expect(listed.get('其他模型')?.map((item) => item.id)).toEqual(['vendor/New:free']);
    expect(choices.some((item) => item.id === astra)).toBe(false);
    expect(choices.find((item) => item.id === 'glm-5.4')?.listed).toBe(false);
    const both = mergeModelCatalog([routing, astra]).filter((item) => item.listed);
    expect(both.map((item) => item.id).sort()).toEqual([astra, routing]);
  });

  it('keeps native capabilities and unlisted project IDs without guessing Ultra support', () => {
    const actual = { ...base, model: astra, efforts: ['medium', 'ultra'] };
    expect(modelOptionFor(astra, [actual])).toBe(actual);
    expect(modelOptionFor(astra, [base])?.efforts).not.toContain('ultra');
    expect(modelOptionFor('new/custom', [base], true)).toMatchObject({ model: 'new/custom', efforts: base.efforts });
    expect(modelOptionFor('new/custom', [])?.model).toBe('new/custom');
    expect(modelOptionFor('', [base])).toBe(base);
    expect(modelOptionFor('', [])).toBeNull();
  });
});
