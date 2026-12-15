// @vitest-environment jsdom
import './helpers/globals-stub';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { closeJumpBar, openJumpBar } from '../src/view/jump-bar';

const proto = HTMLElement.prototype as unknown as {
  addClass?: (c: string) => void;
  removeClass?: (c: string) => void;
};
proto.addClass ??= function (this: HTMLElement, c: string) { this.classList.add(c); };
proto.removeClass ??= function (this: HTMLElement, c: string) { this.classList.remove(c); };

beforeEach(() => {
  document.body.innerHTML = '';
  closeJumpBar();
});

const deps = (over: Record<string, unknown> = {}) => {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const onJump = vi.fn();
  openJumpBar({ host, percent: 0.42, onJump, ...over } as never);
  return { host, onJump, root: host.querySelector<HTMLElement>('.bzs-jump')! };
};

describe('跳到百分比浮层', () => {
  it('初值、输入合法提交、重复打开替换', () => {
    const { host, onJump, root } = deps();
    const input = root.querySelector<HTMLInputElement>('.bzs-jump-in')!;
    expect(input.value).toBe('42');
    expect(root.getAttribute('role')).toBe('dialog');

    input.value = '99';
    root.querySelector<HTMLButtonElement>('.bzs-jump-x')!.click();
    expect(host.querySelector('.bzs-jump')).toBeNull();

    const second = deps();
    second.root.querySelector<HTMLButtonElement>('.bzs-btn')!.click();
    expect(second.onJump).toHaveBeenCalledWith(0.42);
    expect(second.host.querySelector('.bzs-jump')).toBeNull();
  });

  it('非法输入标红并聚焦，输入后清掉', () => {
    const { onJump, root } = deps();
    const input = root.querySelector<HTMLInputElement>('.bzs-jump-in')!;
    input.value = 'abc';
    root.querySelector<HTMLButtonElement>('.bzs-btn')!.click();
    expect(onJump).not.toHaveBeenCalled();
    expect(root.classList.contains('is-bad')).toBe(true);
    input.dispatchEvent(new Event('input'));
    expect(root.classList.contains('is-bad')).toBe(false);
  });

  it('回车提交、Esc 关闭、方向键不冒泡', () => {
    const { onJump, root } = deps();
    const input = root.querySelector<HTMLInputElement>('.bzs-jump-in')!;
    input.value = '50';
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    input.dispatchEvent(enter);
    expect(onJump).toHaveBeenCalledWith(0.5);

    const again = deps();
    const i2 = again.root.querySelector<HTMLInputElement>('.bzs-jump-in')!;
    i2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(again.host.querySelector('.bzs-jump')).toBeNull();

    const third = deps();
    const ev = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    const stop = vi.spyOn(ev, 'stopPropagation');
    third.root.querySelector<HTMLInputElement>('.bzs-jump-in')!.dispatchEvent(ev);
    expect(stop).toHaveBeenCalled();
  });

  it('点外部关闭；closeJumpBar 幂等', () => {
    const { host } = deps();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(host.querySelector('.bzs-jump')).toBeNull();
    closeJumpBar();
    closeJumpBar();
  });
});