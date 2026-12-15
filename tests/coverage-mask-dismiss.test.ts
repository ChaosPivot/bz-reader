// @vitest-environment jsdom
import './helpers/globals-stub';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { bindMaskDismiss } from '../src/core/mask-dismiss';

class FakeTouch extends Event {
  changedTouches: Array<{ clientX: number; clientY: number }>;
  touches: Array<{ clientX: number; clientY: number }>;
  constructor(type: string, x = 0, y = 0) {
    super(type, { bubbles: true });
    this.changedTouches = [{ clientX: x, clientY: y }];
    this.touches = this.changedTouches;
  }
}

const mouse = (type: string, x = 0, y = 0, button = 0) =>
  new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button });

beforeEach(() => {
  (globalThis as { TouchEvent?: unknown }).TouchEvent = FakeTouch;
  document.body.innerHTML = '';
});

describe('遮罩点击关闭', () => {
  it('按下与抬起都在遮罩空白才关闭', () => {
    const mask = document.createElement('div');
    const popup = document.createElement('button');
    mask.appendChild(popup);
    document.body.appendChild(mask);
    const close = vi.fn();
    bindMaskDismiss(mask, close);

    mask.dispatchEvent(mouse('mousedown'));
    mask.dispatchEvent(mouse('mouseup'));
    mask.dispatchEvent(mouse('click'));
    expect(close).toHaveBeenCalledTimes(1);

    popup.dispatchEvent(mouse('mousedown'));
    mask.dispatchEvent(mouse('click'));
    expect(close).toHaveBeenCalledTimes(1);

    mask.dispatchEvent(mouse('mousedown'));
    popup.dispatchEvent(mouse('mouseup'));
    mask.dispatchEvent(mouse('click'));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('拖动超过容差、右键、取消都不关', () => {
    const mask = document.createElement('div');
    document.body.appendChild(mask);
    const close = vi.fn();
    bindMaskDismiss(mask, close);

    mask.dispatchEvent(mouse('mousedown', 0, 0));
    mask.dispatchEvent(mouse('mousemove', 20, 0));
    mask.dispatchEvent(mouse('mouseup'));
    mask.dispatchEvent(mouse('click'));
    expect(close).not.toHaveBeenCalled();

    mask.dispatchEvent(mouse('mousedown', 0, 0, 2));
    mask.dispatchEvent(mouse('mouseup'));
    expect(close).not.toHaveBeenCalled();

    mask.dispatchEvent(mouse('mousedown', 1, 1));
    mask.dispatchEvent(new FakeTouch('touchcancel'));
    mask.dispatchEvent(mouse('click'));
    expect(close).not.toHaveBeenCalled();
  });

  it('没有按下记录时回退旧判法；触屏坐标也记录', () => {
    const mask = document.createElement('div');
    document.body.appendChild(mask);
    const close = vi.fn();
    bindMaskDismiss(mask, close);

    mask.dispatchEvent(mouse('click'));
    expect(close).toHaveBeenCalledTimes(1);

    mask.dispatchEvent(new FakeTouch('touchstart', 0, 0));
    mask.dispatchEvent(new FakeTouch('touchmove', 1, 1));
    mask.dispatchEvent(new FakeTouch('touchend', 1, 1));
    mask.dispatchEvent(mouse('click'));
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('重复绑定返回同一个解绑函数，解绑后不再响应', () => {
    const mask = document.createElement('div');
    document.body.appendChild(mask);
    const close = vi.fn();
    const off1 = bindMaskDismiss(mask, close);
    const off2 = bindMaskDismiss(mask, close);
    expect(off2).toBe(off1);
    off1();
    off2();
    mask.dispatchEvent(mouse('click'));
    expect(close).not.toHaveBeenCalled();
  });
});