import { companionFrame } from '../assets/arcove/companions';

export const NOOBI_TRANSITION_SCENES = [
  companionFrame('classic', 'celebrate-a'),
  companionFrame('mosslight', 'play-a'),
  companionFrame('starforge', 'repair-a'),
  companionFrame('twilight', 'inspect-b'),
  companionFrame('hellokitty', 'coffee-a'),
  companionFrame('classic', 'type-b'),
  companionFrame('starforge', 'carry-b'),
  companionFrame('mosslight', 'stretch-b'),
  companionFrame('hellokitty', 'paint-a'),
] as const;

export const NOOBI_TRANSITION_SCENE_COUNT = NOOBI_TRANSITION_SCENES.length;

export function noobiTransitionSceneIndex(runId: number): number {
  if (!Number.isFinite(runId) || runId <= 1) return 0;
  return (Math.floor(runId) - 1) % NOOBI_TRANSITION_SCENE_COUNT;
}

export function noobiTransitionSceneForRun(runId: number): string {
  return NOOBI_TRANSITION_SCENES[noobiTransitionSceneIndex(runId)];
}
