// @vitest-environment jsdom
import './helpers/globals-stub';

import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/i18n', () => ({
  t: (k: string, p?: Record<string, unknown>) => (p ? `${k}:${JSON.stringify(p)}` : k),
  onLocaleChange: (fn: () => void) => { localeCb = fn; return () => { localeCb = null; }; },
}));
vi.mock('../src/view/reader-view', () => ({ VIEW_TYPE_READER: 'bz-reader-view' }));

let localeCb: (() => void) | null = null;

import { ReaderSurface } from '../src/integration/surface';
import { ZH } from '../src/i18n/zh';

const DEFAULT_ISLAND = {
  open: true, resume: true, title: true, chapterName: true, progress: true, today: true,
  stats: false, pause: true, bookmark: true, focus: true, privacy: false, todayCard: true,
  cover: true, books: true, quote: true, voice: true, task: true, ocr: true,
  selection: true, rest: true, tonight: true,
};

const host = () => ({
  v: 1,
  hello: vi.fn(() => ({ ok: true })),
  post: vi.fn(),
  leave: vi.fn(),
});

const baseState = (over: Record<string, unknown> = {}) => ({
  bookId: 'b1',
  title: '书一',
  author: '作者',
  chapterTitle: '第一章',
  percent: 0.5,
  seconds: 3000,
  startedAt: Date.now() - 300000,
  running: true,
  speaking: true,
  todayMinutes: 20,
  goalMinutes: 30,
  streak: 4,
  coverPath: 'covers/b1.png',
  pageImage: 'data:image/png;base64,x',
  weekMinutes: [1, 2, 3, 4, 5, 6, 7],
  todayDone: false,
  leftMinutes: 10,
  monthDays: 12,
  bookmarkCount: 2,
  highlightCount: 3,
  ttsIndex: 0,
  ttsTotal: 5,
  ttsTask: { kind: 'tts', stage: 'synth', done: 2, total: 10, chapter: 1, chapters: 3 },
  ocr: { done: 2, total: 10 },
  lastQuote: { text: '金句', chapter: '第一章', at: Date.now() },
  ended: false,
  ...over,
});

function makeSurface(over: { prefs?: Record<string, unknown>; store?: unknown; app?: unknown } = {}) {
  const app = over.app ?? {
    vault: { adapter: { getResourcePath: (p: string) => `app://x/${p}` } },
    workspace: { getLeavesOfType: vi.fn(() => []), getMostRecentLeaf: vi.fn(() => null) },
    commands: { executeCommandById: vi.fn(() => true) },
  };
  const store = over.store ?? { get: () => ({ books: [] }) };
  const prefs = { ...DEFAULT_ISLAND, ...(over.prefs ?? {}) };
  const surface = new ReaderSurface(app as never, store as never, '1.0.0', {
    read: () => prefs as never,
    write: (patch) => Object.assign(prefs, patch),
  });
  return { surface, app, prefs };
}

beforeEach(() => {
  vi.useFakeTimers();
  document.body.innerHTML = '';
  delete (window as { 'bz-home:surface'?: unknown })['bz-home:surface'];
  localeCb = null;
});

afterEach(() => {
  vi.useRealTimers();
});

describe('BSP 状态卡', () => {
  it('握手、发布全量状态、选择与动作', async () => {
    const h = host();
    (window as { 'bz-home:surface'?: unknown })['bz-home:surface'] = h;
    const { surface } = makeSurface();
    surface.start();
    expect(h.hello).toHaveBeenCalled();
    const handlers = h.hello.mock.calls[0][1] as { act: (a: string) => { ok: boolean }; config: (k: string, v: unknown) => { ok: boolean } };

    surface.publish(baseState() as never);
    expect(h.post).toHaveBeenCalled();
    const cards = h.post.mock.calls.map((c) => c[0] as { card?: { key: string } }).filter((x) => x.card).map((x) => x.card!.key);
    expect(cards).toContain('reading:b1');
    expect(cards).toContain('tts-task');
    expect(cards).toContain('ocr');

    surface.publish(baseState({ bookId: 'b2', title: '书二', running: false, speaking: false, percent: 0.2 }) as never);
    expect(h.post).toHaveBeenCalled();

    surface.selection('  一段 选中的文字  ', '第一章');
    expect(h.post.mock.calls.some((c) => (c[0] as { card?: { key: string } }).card?.key === 'selection')).toBe(true);
    /* 章节名本身已带「第…章」：副标题不能再套一层模板，真机 2026-12-17 显示成「第 第一章 章」 */
    const selCard = h.post.mock.calls
      .map((c) => (c[0] as { card?: { key: string; blocks?: Array<{ type: string; sub?: string }> } }).card)
      .filter((card): card is { key: string; blocks?: Array<{ type: string; sub?: string }> } => card?.key === 'selection')
      .pop();
    expect(selCard?.blocks?.[0]?.sub).toBe('island.selection.sub:{"chapter":"第一章"}');
    /* 中文模板直接显示章节名：章节标题本身已是「第一章」，再套「第 {chapter} 章」就成了「第 第一章 章」 */
    expect(ZH['island.selection.sub'].replace('{chapter}', '第一章')).toBe('第一章');
    expect(handlers.act('copy-selection').ok).toBe(true);
    expect(handlers.act('continue').ok).toBe(true);
    expect(handlers.config('content.title', false).ok).toBe(true);
    expect(handlers.config('nope', true).ok).toBe(false);
    expect(handlers.config('content.title', 'x').ok).toBe(false);

    localeCb?.();
    expect(h.hello.mock.calls.length).toBeGreaterThan(1);
    surface.stop();
    expect(h.leave).toHaveBeenCalled();
  });

  it('上岛设置项 id 全部符合 BSP 规范，今日目标卡能单独关掉', () => {
    const h = host();
    (window as { 'bz-home:surface'?: unknown })['bz-home:surface'] = h;
    const { surface } = makeSurface();
    surface.start();
    const provider = h.hello.mock.calls[0][0] as {
      settings?: { groups?: Array<{ id: string; items: Array<{ id: string }> }> };
    };
    const ids = (provider.settings?.groups ?? []).flatMap((g) => g.items.map((it) => `${g.id}.${it.id}`));
    /* 宿主 SETTINGS_ID_RE 只收小写：大写 id（如 cards.todayCard）会被整项丢掉，开关就不在界面上 */
    expect(ids.filter((k) => !/^[a-z0-9_-]+\.[a-z0-9][a-z0-9_-]{0,31}$/.test(k))).toEqual([]);
    expect(ids).toContain('cards.todaycard');
    const handlers = h.hello.mock.calls[0][1] as { config: (k: string, v: unknown) => { ok: boolean } };
    expect(handlers.config('cards.todaycard', false).ok).toBe(true);
    surface.stop();
  });

  it('读完、关闭书、无内容与撤销授权', async () => {
    const h = host();
    (window as { 'bz-home:surface'?: unknown })['bz-home:surface'] = h;
    const { surface } = makeSurface();
    surface.start();
    surface.publish({ ...baseState(), percent: 1, ended: true, speaking: false, ttsTotal: 0, ttsTask: null, ocr: null, lastQuote: null } as never);
    expect(h.post.mock.calls.some((c) => (c[0] as { card?: { key: string } }).card?.key === 'finished')).toBe(true);

    surface.clear('b1');
    expect(h.leave).toHaveBeenCalled();

    surface.publish(null);
    document.dispatchEvent(new CustomEvent('bz-surface:revoked', { detail: { id: 'bz-reader' } }));
    surface.publish(baseState() as never);
    document.dispatchEvent(new CustomEvent('bz-surface:provider', { detail: { id: 'bz-reader' } }));
    expect(surface.isConnected()).toBe(true);
  });

  it('环境卡：继续读、今晚读什么、关掉开关后无卡', async () => {
    const store = {
      get: () => ({
        books: [
          { id: 'b1', meta: { title: '旧书' }, reading: { position: { percent: 0.4, chapterTitle: '第二章' }, stats: { lastReadTime: Date.now() - 86400000 } } },
          { id: 'b2', meta: { title: '更旧' }, reading: { position: { percent: 0.6 }, stats: { lastReadTime: Date.now() - 2 * 86400000 } } },
          { id: 'b3', meta: { title: '读完' }, reading: { position: { percent: 1 }, stats: { lastReadTime: Date.now() } } },
        ],
      }),
    };
    const h = host();
    (window as { 'bz-home:surface'?: unknown })['bz-home:surface'] = h;
    vi.setSystemTime(new Date(2026, 11, 14, 21, 0));
    const { surface } = makeSurface({ store });
    surface.start();
    await vi.advanceTimersByTimeAsync(1300);
    const keys = h.post.mock.calls.map((c) => (c[0] as { card?: { key: string } }).card?.key);
    expect(keys).toContain('continue');
    expect(keys).toContain('tonight');

    const h2 = host();
    (window as { 'bz-home:surface'?: unknown })['bz-home:surface'] = h2;
    const off = makeSurface({ store, prefs: { resume: false, tonight: false } });
    off.surface.start();
    await vi.advanceTimersByTimeAsync(1300);
    expect(h2.post).not.toHaveBeenCalled();
    off.surface.stop();
    surface.stop();
  });

  it('无宿主、宿主抛错与没有活动视图都安静退出', async () => {
    const { surface } = makeSurface();
    surface.start();
    surface.publish(baseState() as never);
    expect(surface.isConnected()).toBe(false);

    const bad = host();
    bad.hello.mockImplementation(() => { throw new Error('boom'); });
    (window as { 'bz-home:surface'?: unknown })['bz-home:surface'] = bad;
    const second = makeSurface();
    second.surface.start();
    expect(second.surface.isConnected()).toBe(false);

    const h3 = host();
    h3.post.mockImplementation(() => { throw new Error('post'); });
    (window as { 'bz-home:surface'?: unknown })['bz-home:surface'] = h3;
    const third = makeSurface();
    third.surface.start();
    third.surface.publish(baseState() as never);
    third.surface.stop();

    const h4 = host();
    (window as { 'bz-home:surface'?: unknown })['bz-home:surface'] = h4;
    const fourth = makeSurface();
    fourth.surface.start();
    const hs = (h4.hello.mock.calls[0][1] as { act: (a: string) => { ok: boolean } });
    expect(hs.act('pause').ok).toBe(false);
    fourth.surface.stop();
  });
});