import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { LaunchTransition } from './LaunchTransition';

describe('LaunchTransition', () => {
  it('renders the branded New Game handoff with two walking frames', () => {
    const markup = renderToStaticMarkup(createElement(LaunchTransition, { phase: 'running' }));

    expect(markup).toContain('正在准备工作台');
    expect(markup).toContain('小弧正在整理你的游戏创意');
    expect(markup).toContain('launch-transition-runner');
    expect(markup.match(/<img/gu)).toHaveLength(2);
  });
});
