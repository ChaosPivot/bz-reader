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
proto.setCssProps ??= function setCssProps(this: HTMLElement, p: Record<string, string>) {
  for (const [k, v] of Object.entries(p)) this.style.setProperty(k, v);
};
proto.createDiv ??= function createDiv(this: HTMLElement, o?: { cls?: string; text?: string }) {
  const el = document.createElement('div');
  if (o?.cls) el.className = o.cls;
  if (o?.text) el.textContent = o.text;
  this.appendChild(el);
  return el;
};
proto.createEl ??= function createEl(this: HTMLElement, tag: string, o?: { cls?: string; text?: string }) {
  const el = document.createElement(tag);
  if (o?.cls) el.className = o.cls;
  if (o?.text) el.textContent = o.text;
  this.appendChild(el);
  return el;
};

URL.createObjectURL = vi.fn(() => 'blob:page');
URL.revokeObjectURL = vi.fn();

const rect = (left: number, top: number, width: number, height: number): DOMRect =>
  ({
    left, top, width, height, right: left + width, bottom: top + height, x: left, y: top,
    toJSON: () => ({}),
  }) as DOMRect;

const archive = (n = 1) => ({
  count: n,
  pages: Array.from({ length: n }, (_, i) => `00${i + 1}.jpg`),
  groups: [{ label: '第一话', page: 0 }],
  blob: vi.fn(async () => new Blob(['x'])),
  text: vi.fn(async () => ''),
  cover: vi.fn(async () => null),
});

const make = (prefs: Record<string, unknown> = {}, n = 1) => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const hooks = {
    onRelocate: vi.fn(),
    onViewState: vi.fn(),
    onTurn: vi.fn(),
    onReady: vi.fn(),
    onSelect: vi.fn(),
    onAnnotTap: vi.fn(),
  };
  const view = new MangaView(
    container,
    archive(n) as never,
    { ...DEFAULT_MANGA_PREFS, ...prefs } as never,
    { mobile: true, desktopTurn: false } as never,
    hooks as never,
  );
  return { container, view, hooks };
};

/** jsdom 没有 PointerEvent：用 MouseEvent 补上 pointerType / pointerId */
function pointer(
  target: EventTarget,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  x: number,
  y: number,
  extra: { pointerType?: string; shiftKey?: boolean } = {},
): MouseEvent {
  const ev = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 0,
    shiftKey: extra.shiftKey === true,
  });
  Object.defineProperty(ev, 'pointerType', { value: extra.pointerType ?? 'touch' });
  Object.defineProperty(ev, 'pointerId', { value: 1 });
  target.dispatchEvent(ev);
  return ev;
}

const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 20));

beforeEach(() => {
  document.body.innerHTML = '';
  vi.mocked(URL.createObjectURL).mockClear();
  vi.mocked(URL.revokeObjectURL).mockClear();
});

describe('漫画画框批注', () => {
  it('setAnnotations 画矩形、点开回调、清空后消失', async () => {
    const { container, view, hooks } = make();
    await settle();
    const cell = container.querySelector<HTMLElement>('.bzr-manga-cell')!;
    expect(cell.dataset.page).toBe('0');

    view.setAnnotations([
      { cfiRange: 'manga/0/r=0.1000,0.2000,0.3000,0.4000', color: 'rgb(255, 0, 0)' },
      /* 别的页 / 非矩形定位串：跳过，不画也不报错 */
      { cfiRange: 'manga/1/r=0.1000,0.2000,0.3000,0.4000', color: 'red' },
      { cfiRange: 'manga/0/2', color: 'red' },
      { cfiRange: 'manga/0' },
    ]);
    const marks = cell.querySelectorAll<HTMLElement>('.bzr-manga-annot');
    expect(marks.length).toBe(1);
    expect(marks[0].style.left).toBe('10%');
    expect(marks[0].style.top).toBe('20%');
    expect(marks[0].style.width).toBe('30%');
    expect(marks[0].style.height).toBe('40%');
    expect(marks[0].style.background).toContain('rgb(255, 0, 0)');

    marks[0].getBoundingClientRect = () => rect(4, 6, 20, 30);
    marks[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(hooks.onAnnotTap).toHaveBeenCalledTimes(1);
    expect(hooks.onAnnotTap.mock.calls[0][0]).toEqual({
      cfiRange: 'manga/0/r=0.1000,0.2000,0.3000,0.4000',
      anchor: { left: 4, top: 6, width: 20, height: 30 },
    });

    view.clearSelection();
    expect(hooks.onSelect).toHaveBeenCalledWith(null);
    view.setAnnotations([]);
    expect(cell.querySelectorAll('.bzr-manga-annot').length).toBe(0);
  });

  it('画框模式：触摸拖框上报定位串、画完自动退出；轻点页面退出；非模式触摸不接', async () => {
    const { container, view, hooks } = make();
    await settle();
    const cell = container.querySelector<HTMLElement>('.bzr-manga-cell')!;
    const stage = container.querySelector<HTMLElement>('.bzr-manga-stage')!;
    cell.getBoundingClientRect = () => rect(0, 0, 300, 400);

    /* 非画框模式：手指拖动不接框选 */
    pointer(cell, 'pointerdown', 30, 40);
    pointer(stage, 'pointerup', 30, 40);
    expect(hooks.onSelect).not.toHaveBeenCalled();
    expect(cell.querySelector('.bzr-manga-box')).toBeNull();

    expect(view.toggleFrameSelect()).toBe(true);
    expect(container.querySelector('.bzr-manga.is-frame-mode')).toBeTruthy();

    pointer(cell, 'pointerdown', 30, 40);
    pointer(stage, 'pointermove', 180, 240);
    const box = cell.querySelector<HTMLElement>('.bzr-manga-box')!;
    expect(box).toBeTruthy();
    box.getBoundingClientRect = () => rect(30, 40, 150, 200);
    pointer(stage, 'pointerup', 180, 240);

    expect(hooks.onSelect).toHaveBeenCalledTimes(1);
    const info = hooks.onSelect.mock.calls[0][0];
    expect(info).toMatchObject({
      text: '',
      cfiRange: 'manga/0/r=0.1000,0.1000,0.5000,0.5000',
      region: { page: 1, left: 0.1, top: 0.1, width: 0.5, height: 0.5 },
      chapterTitle: '第一话',
    });
    expect(hooks.onSelect.mock.calls[0][1]).toEqual({ release: true });
    /* 画完一块自动退出，预览框留着等落线 */
    expect(container.querySelector('.bzr-manga.is-frame-mode')).toBeNull();
    expect(box.classList.contains('is-pending')).toBe(true);
    expect(box.dataset.locator).toBe('manga/0/r=0.1000,0.1000,0.5000,0.5000');

    /* 落线后虚线预览退场，换成正式矩形 */
    view.setAnnotations([{ cfiRange: box.dataset.locator, color: 'rgb(0, 128, 255)' }]);
    expect(cell.querySelector('.bzr-manga-box')).toBeNull();
    expect(cell.querySelectorAll('.bzr-manga-annot').length).toBe(1);

    /* 画框模式里轻点页面 = 退出，不上报选区 */
    view.toggleFrameSelect();
    pointer(cell, 'pointerdown', 50, 50);
    pointer(stage, 'pointerup', 50, 50);
    expect(hooks.onSelect).toHaveBeenCalledTimes(1);
    expect(container.querySelector('.bzr-manga.is-frame-mode')).toBeNull();

    /* 点到页外空白也退出 */
    view.toggleFrameSelect();
    pointer(stage, 'pointerdown', 5, 5);
    expect(container.querySelector('.bzr-manga.is-frame-mode')).toBeNull();
  });

  it('桌面鼠标 Shift+拖也能框选（不需要先开画框模式）', async () => {
    const { container, view, hooks } = make();
    await settle();
    const cell = container.querySelector<HTMLElement>('.bzr-manga-cell')!;
    const stage = container.querySelector<HTMLElement>('.bzr-manga-stage')!;
    cell.getBoundingClientRect = () => rect(0, 0, 200, 400);

    pointer(cell, 'pointerdown', 20, 40, { pointerType: 'mouse', shiftKey: true });
    pointer(stage, 'pointermove', 120, 240, { pointerType: 'mouse' });
    const box = cell.querySelector<HTMLElement>('.bzr-manga-box')!;
    box.getBoundingClientRect = () => rect(20, 40, 100, 200);
    pointer(stage, 'pointerup', 120, 240, { pointerType: 'mouse' });

    expect(hooks.onSelect).toHaveBeenCalledTimes(1);
    expect(hooks.onSelect.mock.calls[0][0]).toMatchObject({
      cfiRange: 'manga/0/r=0.1000,0.1000,0.5000,0.5000',
    });
    expect(view.toggleFrameSelect()).toBe(true);
    view.cancelFrameSelect();
    expect(container.querySelector('.bzr-manga.is-frame-mode')).toBeNull();
  });

  it('宽页拆半：批注按左右半换算到整页，落笔定位也还原整页坐标', async () => {
    /* 双页合页且封面不单独：同一屏里同时摆右半、左半两格 */
    const { container, view, hooks } = make({ spread: true, coverAlone: false }, 1);
    await settle();
    const img = container.querySelector<HTMLImageElement>('.bzr-manga-img')!;
    Object.defineProperty(img, 'naturalWidth', { value: 2000, configurable: true });
    Object.defineProperty(img, 'naturalHeight', { value: 1000, configurable: true });
    img.dispatchEvent(new Event('load'));
    await settle();

    const right = container.querySelector<HTMLElement>('.bzr-manga-cell[data-half="right"]')!;
    const left = container.querySelector<HTMLElement>('.bzr-manga-cell[data-half="left"]')!;
    expect(right).toBeTruthy();
    expect(left).toBeTruthy();

    view.setAnnotations([
      { cfiRange: 'manga/0/r=0.6000,0.2000,0.2000,0.3000', color: '#f00' },
      { cfiRange: 'manga/0/r=0.1000,0.1000,0.2000,0.2000', color: '#0f0' },
    ]);
    const rm = right.querySelector<HTMLElement>('.bzr-manga-annot')!;
    expect(rm.style.left).toBe('20%');
    expect(rm.style.width).toBe('40%');
    expect(rm.style.top).toBe('20%');
    expect(rm.style.height).toBe('30%');
    const lm = left.querySelector<HTMLElement>('.bzr-manga-annot')!;
    expect(lm.style.left).toBe('20%');
    expect(lm.style.width).toBe('40%');

    /* 在右半格上框右半页的一块：定位串要写回整页比例（0.5 起算） */
    right.getBoundingClientRect = () => rect(0, 0, 200, 300);
    const stage = container.querySelector<HTMLElement>('.bzr-manga-stage')!;
    view.toggleFrameSelect();
    pointer(right, 'pointerdown', 50, 30);
    pointer(stage, 'pointermove', 150, 120);
    const box = right.querySelector<HTMLElement>('.bzr-manga-box')!;
    box.getBoundingClientRect = () => rect(50, 30, 100, 90);
    pointer(stage, 'pointerup', 150, 120);
    expect(hooks.onSelect).toHaveBeenCalledTimes(1);
    expect(hooks.onSelect.mock.calls[0][0].cfiRange).toBe('manga/0/r=0.6250,0.1000,0.2500,0.3000');
  });
});