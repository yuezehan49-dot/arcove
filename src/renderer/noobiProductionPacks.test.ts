import { describe, expect, it } from 'vitest';

import { NOOBI_PACK_IDS } from '../shared/contracts';
import { noobiManifestSources } from './noobiAnimation';
import { noobiProductionPack } from './noobiProductionPacks';

describe('Arcove production packs', () => {
  it('ships a matching scene and complete animation manifest for every selectable pack', () => {
    for (const packId of NOOBI_PACK_IDS) {
      const pack = noobiProductionPack(packId);
      expect(pack.id).toBe(packId);
      expect(pack.sceneImage).toMatch(/^data:image\/svg\+xml/);
      expect(Object.keys(pack.spriteManifest.animations)).toHaveLength(16);
      expect(noobiManifestSources(pack.spriteManifest).length).toBeGreaterThanOrEqual(30);
      expect(pack.spriteManifest.canvas).toEqual({
        width: 252,
        height: 336,
        pivot: { x: 126, y: 320 },
      });
    }
  });

  it('gives each companion a distinct studio and uses local vector art throughout', () => {
    const packs = NOOBI_PACK_IDS.map(noobiProductionPack);
    const scenes = packs.map((pack) => pack.sceneImage);
    const portraits = packs.map((pack) => pack.spriteManifest.animations.idle.frames[0].src);
    expect(new Set(scenes).size).toBe(packs.length);
    expect(new Set(portraits).size).toBe(packs.length);
    for (const pack of packs) {
      for (const src of noobiManifestSources(pack.spriteManifest)) {
        expect(src).toMatch(/^data:image\/svg\+xml;charset=utf-8,%3Csvg/);
      }
    }
  });

  it('uses authored multi-keyframe clips for movement and every production action', () => {
    const manifest = noobiProductionPack('classic').spriteManifest;
    expect(manifest.animations.walk.frames).toHaveLength(4);
    expect(manifest.animations.work.frames).toHaveLength(4);
    expect(manifest.animations.paint.frames).toHaveLength(5);
    expect(manifest.animations.repair.frames).toHaveLength(5);
    expect(manifest.animations.coffee.frames).toHaveLength(4);
    expect(manifest.animations.stretch.frames).toHaveLength(3);
    expect(manifest.animations.type.frames).toHaveLength(4);
    expect(manifest.animations.inspect.frames).toHaveLength(3);
    expect(manifest.animations.sweep.frames).toHaveLength(4);
    expect(manifest.animations.celebrate.frames).toHaveLength(6);
    expect(manifest.animations.think.id).not.toBe(manifest.animations.idle.id);
    expect(manifest.animations.wait.id).not.toBe(manifest.animations.idle.id);
  });
});
