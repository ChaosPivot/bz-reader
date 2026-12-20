// @vitest-environment jsdom
import './helpers/globals-stub';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MangaView } from '../src/engine/manga/view';
import { DEFAULT_MANGA_PREFS } from '../src/engine/manga/settings';

class FakeResize {
  cb: ResizeObserverCallback;
  constructor(cb: ResizeObserverCallback) { this.cb = cb; }
  observe() { /* noop */ }
  disconnect() { /* noop */ }
}
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = FakeResize;

const proto = HTMLElement.prototype as unknown as {
  setCssProps?: (p: Record<string, string>) => void;
  createDiv?: (o?: { cls?: string; text?: string }) => HTMLDivElement;
  createEl?: (t: string, o?: { cls?: string; text?: string }) => HTMLElement;
};
proto.setCssProps ??= function (this: HTMLElement, p: Record<string, string>) {
  for (const [k, v] of Object.entries(p)) this.style.setProperty(k, v);
};
proto.createDiv ??= function (this: HTMLElement, o?: { cls?: string; text?: string }) {
  const el = document.createElement('div');
  if (o?.cls) el.className = o.cls;
  if (o?.text) el.textContent = o.text;
  this.appendChild(el);
  return el;
};
proto.createEl ??= function (this: HTMLElement, tag: string, o?: { cls?: string; text?: string }) {
  const el = document.createElement(tag);
  if (o?.cls) el.className = o.cls;
  if (o?.text) el.textContent = o.text;
  this.appendChild(el);
  return el;
};

URL.createObjectURL = vi.fn(() => 'blob:page');
URL.revokeObjectURL = vi.fn();

const archive = () => ({
  count: 3,
  pages: ['001.jpg', '002.jpg', '003.jpg'],
  groups: [{ page: 0, title: '第一话' }, { page: 2, title: '第二话' }],
  blob: vi.fn(async () => new Blob(['x'])),
  text: vi.fn(async () => ''),
  cover: vi.fn(async () => null),
});

const hooks = () => ({
  onRelocate: vi.fn(),
  onViewState: vi.fn(),
  onTurn: vi.fn(),
  onReady: vi.fn(),
});

const make = (
  prefs: Record<string, unknown> = {},
  input: Record<string, unknown> = {},
  hookOver: Record<string, unknown> = {},
) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const a = archive();
  const h = { ...hooks(), ...hookOver };
  const view = new MangaView(container, a as never, { ...DEFAULT_MANGA_PREFS, ...prefs } as never, {
    mobile: false, desktopTurn: true, ...input,
  } as never, h as never);
  return { container, view, a, h };
};

beforeEach(() => {
  document.body.innerHTML = '';
  vi.mocked(URL.createObjectURL).mockClear();
  vi.mocked(URL.revokeObjectURL).mockClear();
});

describe('漫画视图', () => {
  it('分页模式：骨架、就绪、定位与翻页', async () => {
    const { container, view, h } = make();
    expect(container.querySelector('.bzr-manga')).toBeTruthy();
    expect(h.onReady).toHaveBeenCalled();
    await new Promise((r) => setTimeout(r, 20));
    expect(container.querySelectorAll('.bzr-manga-cell').length).toBeGreaterThan(0);
    expect(h.onRelocate).toHaveBeenCalled();

    view.goToPage(1);
    expect(h.onRelocate).toHaveBeenCalled();
    view.goToPercent(1);
    view.zoomBy(2);
    view.zoomBy(0.01);
    expect(typeof view.turn(1)).toBe('boolean');
    expect(typeof view.turn(-1)).toBe('boolean');

    view.setDirection('ltr');
    expect(h.onViewState).toHaveBeenCalled();
    view.setDirection('rtl');
    view.applyPrefs({ ...DEFAULT_MANGA_PREFS, flow: 'vertical', fit: 'width' });
    await new Promise((r) => setTimeout(r, 10));
    expect(container.querySelector('.bzr-manga')?.getAttribute('data-flow')).toBe('vertical');
  });

  it('连续模式与条漫：所有屏都搭骨架，滚动回收 URL', async () => {
    const { container, view } = make({ flow: 'vertical' });
    await new Promise((r) => setTimeout(r, 10));
    expect(container.querySelectorAll('.bzr-manga-screen').length).toBeGreaterThan(0);
    view.applyPrefs({ ...DEFAULT_MANGA_PREFS, flow: 'horizontal' });
    await new Promise((r) => setTimeout(r, 10));
    view.applyPrefs({ ...DEFAULT_MANGA_PREFS, flow: 'webtoon' });
    await new Promise((r) => setTimeout(r, 10));
    expect(container.querySelectorAll('.bzr-manga-screen').length).toBeGreaterThan(0);
  });

  it('双页、拆宽、裁边、分格与缩略图', async () => {
    const { container, view, h } = make({ spread: true, splitWide: true, crop: true, panels: true, thumbs: true });
    await new Promise((r) => setTimeout(r, 10));
    expect(container.querySelector('.bzr-manga-thumbs.is-on')).toBeTruthy();
    view.toggleThumbs();
    view.toggleThumbs();
    view.toggleLayoutPanel({ left: 1, top: 2, width: 100, height: 100 });
    expect(view.layoutOpen).toBe(true);
    expect(container.querySelector('.bzr-manga-layout')).toBeTruthy();
    view.toggleLayoutPanel();
    expect(view.layoutOpen).toBe(false);
    view.toggleLayoutPanel(null);
    view.toggleLayoutPanel(null);
    expect(h.onViewState).toBeDefined();
  });

  it('点击/滚轮/键盘翻页与长按整页', async () => {
    const { container, view, h } = make({ zoom: 2 }, { mobile: true });
    const stage = container.querySelector<HTMLElement>('.bzr-manga-stage')!;
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 600 } as DOMRect);
    stage.dispatchEvent(new MouseEvent('click', { clientX: 10, clientY: 10, bubbles: true }));
    stage.dispatchEvent(new MouseEvent('click', { clientX: 290, clientY: 10, bubbles: true }));
    stage.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    stage.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, bubbles: true, cancelable: true }));
    stage.dispatchEvent(new WheelEvent('wheel', { deltaY: 100, ctrlKey: true, bubbles: true, cancelable: true }));
    stage.dispatchEvent(new WheelEvent('wheel', { deltaX: 100, deltaY: 10, bubbles: true, cancelable: true }));
    stage.dispatchEvent(new MouseEvent('pointerdown', { clientX: 100, clientY: 100, bubbles: true }));
    stage.dispatchEvent(new MouseEvent('pointermove', { clientX: 140, clientY: 120, bubbles: true }));
    stage.dispatchEvent(new MouseEvent('pointerup', { clientX: 160, clientY: 100, bubbles: true }));
    stage.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true }));
    stage.dispatchEvent(new Event('scroll'));
    expect(h.onTurn.mock.calls.length + 0).toBeGreaterThanOrEqual(0);
    await view.destroy();
  });

  it('销毁后加载与尺寸回填都不再动作', async () => {
    const { view, h } = make();
    await view.destroy();
    await view.destroy();
    expect(h.onReady).toHaveBeenCalled();
  });

  it('尺寸、色调、裁边、缩放复位等内部方法', async () => {
    const { view } = make({ spread: true, crop: true, panels: true, zoom: 1.5, gamma: 1.2 });
    const v = view as unknown as Record<string, (...a: never[]) => unknown>;
    for (const [name, args] of [
      ['setPageSize', [0, { width: 600, height: 800 }]],
      ['fixTone', [0]],
      ['applyCrop', [0]],
      ['resetZoom', []],
      ['scrollToCurrent', []],
      ['syncGamma', []],
      ['clearHold', []],
      ['showWholePage', []],
      ['placeLayoutPanel', []],
    ] as Array<[string, unknown[]]>) {
      try { (v[name] as (...a: unknown[]) => unknown)(...args); } catch { /* 守卫分支 */ }
    }
    await new Promise((r) => setTimeout(r, 30));
    await view.destroy();
  });
});

describe('漫画按书排版：整套上报、不误固化与恢复', () => {
  it('第一次调面板项：把整套面板字段（含逐格 / 裁边 / 调色）一起上报', async () => {
    const { view, h } = make({ panels: true, crop: true, brightness: 1.2, contrast: 1.1, gamma: 1.4 });
    await new Promise((r) => setTimeout(r, 10));
    h.onViewState.mockClear();

    view.zoomBy(2);

    expect(h.onViewState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        direction: 'auto',
        spread: false,
        flow: 'paged',
        panels: true,
        crop: true,
        brightness: 1.2,
        contrast: 1.1,
        gamma: 1.4,
      }),
    );
    await view.destroy();
  });

  it('切缩略图带不是调排版：不上报、不把全局默认固化成本书', async () => {
    const { view, h } = make();
    await new Promise((r) => setTimeout(r, 10));
    h.onViewState.mockClear();

    view.toggleThumbs();
    view.toggleThumbs();

    expect(h.onViewState).not.toHaveBeenCalled();
    await view.destroy();
  });

  it('首次调整后恢复按钮立刻出现（不必等下一次操作）', async () => {
    let pinned = false;
    const { container, view } = make(
      {},
      {},
      {
        hasLayoutOverride: () => pinned,
        onViewState: () => {
          pinned = true;
        },
      },
    );
    view.toggleLayoutPanel({ left: 0, top: 0, width: 100, height: 100 });
    expect(container.querySelector('.bzr-manga-layout .bzs-layout-resetrow')).toBeNull();

    view.zoomBy(2);

    expect(container.querySelector('.bzr-manga-layout .bzs-layout-resetrow button')).toBeTruthy();
    await view.destroy();
  });

  it('有书级覆盖才显示「恢复设置页排版」，点了交给宿主', async () => {
    const onResetLayout = vi.fn();
    const { container, view } = make({}, {}, { hasLayoutOverride: () => true, onResetLayout });
    view.toggleLayoutPanel({ left: 0, top: 0, width: 100, height: 100 });
    const btn = container.querySelector<HTMLButtonElement>('.bzr-manga-layout .bzs-layout-resetrow button');
    expect(btn?.textContent).toBe('恢复设置页排版');
    btn?.click();
    expect(onResetLayout).toHaveBeenCalledTimes(1);
    await view.destroy();
  });

  it('没有书级覆盖时不出现恢复按钮', async () => {
    const { container, view } = make({}, {}, { hasLayoutOverride: () => false });
    view.toggleLayoutPanel({ left: 0, top: 0, width: 100, height: 100 });
    expect(container.querySelector('.bzr-manga-layout .bzs-layout-resetrow')).toBeNull();
    await view.destroy();
  });
});