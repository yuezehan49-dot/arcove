import React from 'react';

import { companionFrame } from '../assets/arcove/companions';

const walkFrameA = companionFrame('classic', 'walk-a-a');
const walkFrameB = companionFrame('classic', 'walk-b-b');

export type LaunchTransitionPhase = 'running' | 'leaving';

interface LaunchTransitionProps {
  phase: LaunchTransitionPhase;
}

export function LaunchTransition({ phase }: LaunchTransitionProps) {
  return (
    <div
      className={`launch-transition is-${phase}`}
      role="status"
      aria-live="polite"
      aria-label="正在进入游戏制作工作台"
    >
      <div className="launch-transition-copy">
        <strong>正在准备工作台</strong>
        <span>小弧正在整理你的游戏创意</span>
      </div>
      <div className="launch-transition-track" aria-hidden="true">
        <span className="launch-transition-runner">
          <img src={walkFrameA} alt="" />
          <img src={walkFrameB} alt="" />
        </span>
      </div>
    </div>
  );
}
