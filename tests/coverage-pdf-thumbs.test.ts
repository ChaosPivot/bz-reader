// @vitest-environment jsdom
import './helpers/globals-stub';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PdfThumbPanel } from '../src/engine/pdf/thumbs';

let observers: Array<{ cb: IntersectionObserverCallback; root: Element | null }> = [];

class FakeIO {
  cb: IntersectionObserverCallback;
  root: Element | null;
  observed: Element[] = [];
  constructor(cb: IntersectionObserverCallback, opts?: IntersectionObserverInit) {
    this.cb = cb;
    this.root = (opts?.root as Element) ?? null;
    observers.push({ cb, root: this.root });
  }
  observe(el: Element) { this.observed.push(el); }
  disconnect() { /* noop */ }
}

const doc = (over: Record<string, unknown> = {}) => ({
  numPages: 3,
  renderThumb: vi.fn(async () => new Blob(['x'])),
  ...over,
}) as never;

beforeEach(() => {
  observers = [];
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = FakeIO;
  URL.createObjectURL = vi.fn(() => 'blob:thumb');
  URL.revokeObjectURL = vi.fn();
  document.body.innerHTML = '';
});

describe('PDF 页缩略图面板', () => {
  it('打开：页墙、关闭、点选、拖拽', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const onPick = vi.fn();
    const onClose = vi.fn();
    const onDragPage = vi.fn();
    const panel = new PdfThumbPanel(doc(), { onPick, onClose, onDragPage, label: '页', closeLabel: '关闭' });

    panel.open(host);
    expect(panel.isOpen).toBe(true);
    expect(host.querySelectorAll('.bzr-pdf-thumb')).toHaveLength(3);
    expect(host.querySelector('.bzr-pdf-thumbs-head')?.textContent).toContain('页');
    expect(observers).toHaveLength(1);

    host.querySelector<HTMLButtonElement>('.bzr-pdf-thumbs-close')!.click();
    expect(onClose).toHaveBeenCalled();

    const second = host.querySelectorAll<HTMLButtonElement>('.bzr-pdf-thumb')[1];
    second.click();
    expect(onPick).toHaveBeenCalledWith(2);
    expect(panel.isOpen).toBe(false);

    panel.open(host);
    const cell = host.querySelector<HTMLButtonElement>('.bzr-pdf-thumb')!;
    expect(cell.draggable).toBe(true);
    cell.dispatchEvent(new Event('dragstart', { bubbles: true }));
    expect(onDragPage).toHaveBeenCalledWith(1, expect.any(Event));
  });

  it('懒加载：进入视口才画，重复进入不重画', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const d = doc({ renderThumb: vi.fn(async () => new Blob(['x'])) });
    const panel = new PdfThumbPanel(d, { onPick: vi.fn(), onClose: vi.fn(), label: '页', closeLabel: 'X' });
    panel.open(host);

    const cb = observers[0].cb;
    const cells = host.querySelectorAll<HTMLElement>('.bzr-pdf-thumb');
    cb([{ isIntersecting: false, target: cells[0] } as never], {} as never);
    expect((d as { renderThumb: ReturnType<typeof vi.fn> }).renderThumb).not.toHaveBeenCalled();

    cb([{ isIntersecting: true, target: cells[0] } as never], {} as never);
    await new Promise((r) => setTimeout(r, 0));
    expect((d as { renderThumb: ReturnType<typeof vi.fn> }).renderThumb).toHaveBeenCalledWith(1, 120);
    expect(cells[0].querySelector('img')?.getAttribute('src')).toBe('blob:thumb');

    cb([{ isIntersecting: true, target: cells[0] } as never], {} as never);
    await new Promise((r) => setTimeout(r, 0));
    expect((d as { renderThumb: ReturnType<typeof vi.fn> }).renderThumb).toHaveBeenCalledTimes(1);
  });

  it('当前页高亮与只在滚出可视区时滚动', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const panel = new PdfThumbPanel(doc(), { onPick: vi.fn(), onClose: vi.fn(), label: '页', closeLabel: 'X' });
    panel.open(host);
    const cell = host.querySelector<HTMLElement>('.bzr-pdf-thumb[data-page="2"]')!;
    const grid = cell.parentElement!;
    Object.defineProperty(cell, 'offsetTop', { value: 50 });
    Object.defineProperty(cell, 'offsetHeight', { value: 20 });
    Object.defineProperty(grid, 'clientHeight', { value: 100 });
    Object.defineProperty(grid, 'scrollTop', { value: 0, writable: true });

    panel.setCurrent(2);
    expect(cell.classList.contains('is-current')).toBe(true);
    expect(grid.scrollTop).toBe(0);

    panel.setCurrent(3);
    expect(cell.classList.contains('is-current')).toBe(false);
    panel.setCurrent(1);
    panel.setCurrent(1);
  });

  it('渲染失败 / 单元格消失 / 无观察器都安全；close 回收 URL', async () => {
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = undefined;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const d = doc({ renderThumb: vi.fn(async () => { throw new Error('bad'); }) });
    const panel = new PdfThumbPanel(d, { onPick: vi.fn(), onClose: vi.fn(), label: '页', closeLabel: 'X' });
    panel.open(host);
    expect(observers).toHaveLength(0);
    panel.close();
    expect(panel.isOpen).toBe(false);
    expect(URL.revokeObjectURL).not.toHaveBeenCalled();

    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = FakeIO;
    const okDoc = doc();
    const panel2 = new PdfThumbPanel(okDoc, { onPick: vi.fn(), onClose: vi.fn(), label: '页', closeLabel: 'X' });
    panel2.open(host);
    const cell = host.querySelector<HTMLElement>('.bzr-pdf-thumb[data-page="1"]')!;
    observers[0].cb([{ isIntersecting: true, target: cell } as never], {} as never);
    await new Promise((r) => setTimeout(r, 0));
    panel2.close();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:thumb');
  });
});