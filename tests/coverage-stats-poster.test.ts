// @vitest-environment jsdom
import './helpers/globals-stub';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { drawStatsPoster, downloadStatsPoster } from '../src/shell/stats-poster';
import type { RichStats } from '../src/data/stats-rich';

const noop = () => undefined;
const ctx = {
  scale: noop, fillRect: noop, fillText: noop, beginPath: noop, moveTo: noop, lineTo: noop,
  stroke: noop, setLineDash: noop, createLinearGradient: () => ({ addColorStop: noop }),
};

const stat = (over: Record<string, unknown> = {}) => ({
  range: 'month',
  now: Date.now(),
  todayK: '2026-12-14',
  first: Date.now() - 5 * 86400000,
  days: { '2026-12-14': 120 },
  hour: [10, 20, 30, 40],
  books: [
    { id: 'b1', title: '好书', author: 'A', percent: 20, eff: 100, wall: 120, n: 1, nAll: 2, first: 0, last: 0, idleDays: null, perPct: null, finishDays: null, status: 'reading' },
    { id: 'b2', title: '没读', author: 'B', percent: 0, eff: 0, wall: 0, n: 0, nAll: 0, first: 0, last: 0, idleDays: null, perPct: null, finishDays: null, status: 'new' },
  ],
  total: 3600,
  today: 120,
  activeDays: 3,
  sessionCount: 5,
  streak: 2,
  peakKey: '2026-12-14',
  peakSec: 120,
  bestHour: 1,
  bestHourSec: 60,
  idleCount: 1,
  dailyGoal: 30,
  totalWords: 12000,
  speed: 320,
  achv: [{ got: true }, { got: false }],
  ...over,
}) as unknown as RichStats;

const origGet = HTMLCanvasElement.prototype.getContext;
const origUrl = HTMLCanvasElement.prototype.toDataURL;

beforeEach(() => {
  HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
  HTMLCanvasElement.prototype.toDataURL = (() => 'data:image/png;base64,AAA') as never;
  document.body.className = '';
});

afterEach(() => {
  HTMLCanvasElement.prototype.getContext = origGet;
  HTMLCanvasElement.prototype.toDataURL = origUrl;
});

describe('统计周报海报', () => {
  it('亮色与暗色都能画出 data URL', () => {
    expect(drawStatsPoster(stat())).toBe('data:image/png;base64,AAA');
    document.body.classList.add('theme-dark');
    expect(drawStatsPoster(stat({ speed: 0, achv: [] }))).toBe('data:image/png;base64,AAA');
  });

  it('拿不到 2D 上下文时返回空串，也不下载', () => {
    HTMLCanvasElement.prototype.getContext = (() => null) as never;
    expect(drawStatsPoster(stat())).toBe('');
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    downloadStatsPoster(stat());
    expect(click).not.toHaveBeenCalled();
    click.mockRestore();
  });

  it('下载会挂一个带日期的链接并点一下', () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    downloadStatsPoster(stat());
    expect(click).toHaveBeenCalledTimes(1);
    expect(document.body.querySelector('a')).toBeNull();
    click.mockRestore();
  });
});