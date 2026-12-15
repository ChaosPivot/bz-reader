// @vitest-environment jsdom
import './helpers/globals-stub';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/i18n', () => ({ t: (k: string) => k }));
vi.mock('../src/core/notice', () => ({ notify: vi.fn() }));
vi.mock('../src/core/esc-manager', () => ({
  escManager: {
    register: () => ({ unregister: vi.fn() }),
  },
}));
vi.mock('../src/view/image-viewer', () => ({
  wheelZoom: (z: number) => z + 0.5,
  zoomAtPointer: () => 0,
  freePan: () => 0,
  closeOnSwipe: (_dx: number, dy: number) => dy > 100,
  zoomLabel: (z: number) => `${Math.round(z * 100)}%`,
  viewerActions: (_s: unknown, o: { bzPlate: boolean }) => ['prev', 'next', 'copy', 'save', 'reset', 'close', ...(o.bzPlate ? ['plate'] : [])],
}));

import {
  ImageViewerOverlay,
  closeImageViewer,
  imageViewerOpen,
} from '../src/view/image-viewer-overlay';
import { notify } from '../src/core/notice';

const host = () => {
  const el = document.createElement('div');
  document.body.appendChild(el);
  return el;
};

const touches = (pts: Array<[number, number]>) => pts.map(([clientX, clientY]) => ({ clientX, clientY }));

function fireTouch(el: HTMLElement, type: string, pts: Array<[number, number]>, changed = pts) {
  const ev = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(ev, 'touches', { value: touches(pts) });
  Object.defineProperty(ev, 'changedTouches', { value: touches(changed) });
  el.dispatchEvent(ev);
}

beforeEach(() => {
  document.body.innerHTML = '';
  vi.mocked(notify).mockClear();
  closeImageViewer();
  delete (navigator as { clipboard?: unknown }).clipboard;
  delete (globalThis as { ClipboardItem?: unknown }).ClipboardItem;
});

describe('图片放大查看器', () => {
  it('打开、按钮动作、复位、切换与关闭', () => {
    const el = host();
    const onPlate = vi.fn();
    const v = new ImageViewerOverlay(el, 'a.png', ['a.png', 'b.png'], { onPlate });
    expect(imageViewerOpen()).toBe(true);
    expect(el.querySelector('.bzr-imgview-label')?.textContent).toBe('100%  ·  1/2');
    expect(el.querySelectorAll('.bzr-imgview-btn')).toHaveLength(7);

    el.querySelector<HTMLButtonElement>('.is-next')!.click();
    expect(el.querySelector<HTMLImageElement>('.bzr-imgview-img')?.getAttribute('src')).toBe('b.png');
    el.querySelector<HTMLButtonElement>('.is-prev')!.click();
    el.querySelector<HTMLButtonElement>('.is-plate')!.click();
    expect(onPlate).toHaveBeenCalledWith('a.png');
    el.querySelector<HTMLButtonElement>('.is-close')!.click();
    expect(imageViewerOpen()).toBe(false);
    expect(el.querySelector('.bzr-imgview')).toBeNull();

    const v2 = new ImageViewerOverlay(el, 'a.png', [], {});
    expect(el.querySelector('.bzr-imgview-label')?.textContent).toContain('1/1');
    v2.close();
    v2.close();
  });

  it('滚轮缩放、鼠标拖拽、点空白关闭', () => {
    const el = host();
    const v = new ImageViewerOverlay(el, 'a.png', ['a.png']);
    const root = el.querySelector<HTMLElement>('.bzr-imgview')!;
    root.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100 }) as DOMRect;
    root.dispatchEvent(new WheelEvent('wheel', { deltaY: 10, cancelable: true }));
    expect(el.querySelector('.bzr-imgview-label')?.textContent).toContain('150%');

    const img = el.querySelector<HTMLImageElement>('.bzr-imgview-img')!;
    img.dispatchEvent(new MouseEvent('mousedown', { button: 0, clientX: 10, clientY: 10, cancelable: true }));
    window.dispatchEvent(new MouseEvent('mousemove', { clientX: 30, clientY: 40 }));
    window.dispatchEvent(new MouseEvent('mouseup'));

    root.click();
    expect(imageViewerOpen()).toBe(false);
    v.close();
  });

  it('触摸：捏合、放大后拖动、下滑关闭、左右翻图', () => {
    const el = host();
    const v = new ImageViewerOverlay(el, 'a.png', ['a.png', 'b.png']);
    const root = el.querySelector<HTMLElement>('.bzr-imgview')!;

    fireTouch(root, 'touchstart', [[0, 0], [30, 40]]);
    fireTouch(root, 'touchmove', [[0, 0], [60, 80]]);
    expect(el.querySelector('.bzr-imgview-label')?.textContent).toContain('200%');

    fireTouch(root, 'touchstart', [[10, 10]]);
    fireTouch(root, 'touchmove', [[20, 30]]);
    fireTouch(root, 'touchend', [[20, 30]]);

    const el2 = host();
    const v2 = new ImageViewerOverlay(el2, 'a.png', ['a.png', 'b.png']);
    const root2 = el2.querySelector<HTMLElement>('.bzr-imgview')!;
    fireTouch(root2, 'touchstart', [[10, 10]]);
    fireTouch(root2, 'touchend', [[10, 200]]);
    expect(imageViewerOpen()).toBe(false);

    const el3 = host();
    const v3 = new ImageViewerOverlay(el3, 'a.png', ['a.png', 'b.png']);
    const root3 = el3.querySelector<HTMLElement>('.bzr-imgview')!;
    fireTouch(root3, 'touchstart', [[150, 10]]);
    fireTouch(root3, 'touchend', [[10, 10]]);
    expect(el3.querySelector('.bzr-imgview-label')?.textContent).toContain('2/2');
    fireTouch(root3, 'touchstart', [[10, 10]]);
    fireTouch(root3, 'touchend', [[200, 10]]);

    fireTouch(root3, 'touchstart', [[1, 1], [2, 2]]);
    fireTouch(root3, 'touchend', [[1, 1]]);
    v.close();
    v2.close();
    v3.close();
  });

  it('复制：剪贴板缺失走降级，成功/失败都提示', async () => {
    const el = host();
    const onCopy = vi.fn(async () => true);
    new ImageViewerOverlay(el, 'a.png', ['a.png'], { onCopy }).close();
    const v = new ImageViewerOverlay(host(), 'a.png', ['a.png'], { onCopy });
    v['copy']('a.png');
    await Promise.resolve();
    await Promise.resolve();
    expect(onCopy).toHaveBeenCalledWith('a.png');
    expect(notify).toHaveBeenCalledWith('image.copy.link', 'info');

    onCopy.mockResolvedValueOnce(false);
    v['copy']('a.png');
    await Promise.resolve();
    await Promise.resolve();
    expect(notify).toHaveBeenCalledWith('image.copy.failed', 'error');

    const noCb = new ImageViewerOverlay(host(), 'a.png', ['a.png']);
    noCb['copy']('a.png');
    expect(notify).toHaveBeenCalledWith('image.copy.failed', 'error');
    noCb.close();
    v.close();
  });

  it('复制：有 ClipboardItem 时 fetch 写入，失败再降级', async () => {
    const el = host();
    const write = vi.fn(async () => undefined);
    (navigator as { clipboard?: unknown }).clipboard = { write };
    (globalThis as { ClipboardItem?: unknown }).ClipboardItem = class {
      constructor(public items: unknown) {}
    };
    (globalThis as { fetch?: unknown }).fetch = vi.fn(async () => ({ blob: async () => new Blob(['x'], { type: 'image/png' }) }));
    const onCopy = vi.fn(async () => false);
    const v = new ImageViewerOverlay(el, 'a.png', ['a.png'], { onCopy });
    v['copy']('a.png');
    await new Promise((r) => setTimeout(r, 10));
    expect(write).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('image.copied', 'info');

    (globalThis as { fetch?: unknown }).fetch = vi.fn(async () => { throw new Error('net'); });
    v['copy']('a.png');
    await new Promise((r) => setTimeout(r, 10));
    expect(onCopy).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('image.copy.failed', 'error');
    v.close();
  });

  it('保存会点下载链接，还原按钮文案', () => {
    const el = host();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    const v = new ImageViewerOverlay(el, 'a.png', ['a.png']);
    el.querySelector<HTMLButtonElement>('.is-save')!.click();
    expect(click).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith('image.saved', 'info');
    v.close();
    click.mockRestore();
  });
});