// @vitest-environment jsdom
import './helpers/globals-stub';

import { beforeEach, describe, expect, it, vi } from 'vitest';

const ho = vi.hoisted(() => ({ mobile: true }));
vi.mock('../src/core/mobile', () => ({ isMobileShell: () => ho.mobile }));
vi.mock('../src/shell/range-gesture', () => ({
  decideRangeGesture: (dx: number, dy: number) => (Math.abs(dy) > 10 ? 'scroll' : Math.abs(dx) > 10 ? 'drag' : 'pending'),
  rangeValueFromDrag: (start: number, dx: number) => start + dx,
  rangeValueFromPoint: (x: number, left: number, width: number, min: number, max: number) =>
    width <= 0 ? null : Math.min(max, Math.max(min, Math.round(((x - left) / width) * (max - min) + min))),
}));

import { bindRangeTouch } from '../src/shell/range-touch';

const pe = (type: string, x: number, y: number, over: Record<string, unknown> = {}) => {
  const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
  Object.defineProperty(e, 'isPrimary', { value: over.isPrimary ?? true, configurable: true });
  Object.defineProperty(e, 'pointerId', { value: over.pointerId ?? 1, configurable: true });
  return e;
};

function setup() {
  const root = document.createElement('div');
  const wrap = document.createElement('div');
  wrap.className = 'bzs-range';
  const input = document.createElement('input');
  input.type = 'range';
  input.min = '0';
  input.max = '100';
  input.step = '1';
  input.value = '20';
  wrap.appendChild(input);
  root.appendChild(wrap);
  document.body.appendChild(root);
  input.getBoundingClientRect = () => ({ left: 10, width: 100, top: 0, height: 10 }) as DOMRect;
  const inputSpy = vi.fn();
  const changeSpy = vi.fn();
  input.addEventListener('input', inputSpy);
  input.addEventListener('change', changeSpy);
  return { root, wrap, input, inputSpy, changeSpy };
}

beforeEach(() => {
  ho.mobile = true;
  document.body.innerHTML = '';
});

describe('移动端滑杆触摸接管', () => {
  it('桌面端不接管', () => {
    ho.mobile = false;
    const { root, input, inputSpy } = setup();
    const off = bindRangeTouch(root);
    input.dispatchEvent(pe('pointerdown', 10, 0));
    window.dispatchEvent(pe('pointerup', 60, 0));
    expect(inputSpy).not.toHaveBeenCalled();
    off();
  });

  it('拖动：死区不动，横向后按位移改值，松手才 change', () => {
    const { root, input, inputSpy, changeSpy } = setup();
    const off = bindRangeTouch(root);
    input.dispatchEvent(pe('pointerdown', 10, 0));
    window.dispatchEvent(pe('pointermove', 15, 2));
    expect(inputSpy).not.toHaveBeenCalled();

    window.dispatchEvent(pe('pointermove', 30, 0));
    expect(input.value).toBe('20');
    window.dispatchEvent(pe('pointermove', 50, 0));
    expect(input.value).toBe('40');
    expect(inputSpy).toHaveBeenCalledTimes(1);
    expect(changeSpy).not.toHaveBeenCalled();

    window.dispatchEvent(pe('pointerup', 50, 0));
    expect(changeSpy).toHaveBeenCalledTimes(1);
    off();
  });

  it('纵向滑动放弃、原地抬起按触点跳值', () => {
    const { root, input, inputSpy, changeSpy } = setup();
    const off = bindRangeTouch(root);

    input.dispatchEvent(pe('pointerdown', 10, 0));
    window.dispatchEvent(pe('pointermove', 12, 30));
    window.dispatchEvent(pe('pointerup', 12, 30));
    expect(inputSpy).not.toHaveBeenCalled();

    input.dispatchEvent(pe('pointerdown', 10, 0));
    window.dispatchEvent(pe('pointerup', 60, 0));
    expect(input.value).toBe('50');
    expect(changeSpy).toHaveBeenCalledTimes(1);

    input.value = '50';
    input.dispatchEvent(pe('pointerdown', 10, 0));
    window.dispatchEvent(pe('pointerup', 60, 0));
    expect(changeSpy).toHaveBeenCalledTimes(1);

    window.dispatchEvent(pe('pointercancel', 0, 0));
    off();
  });

  it('非主指针、非滑杆、禁用、pointerId 不符都忽略', () => {
    const { root, input, inputSpy } = setup();
    const off = bindRangeTouch(root);
    input.dispatchEvent(pe('pointerdown', 10, 0, { isPrimary: false }));
    root.dispatchEvent(pe('pointerdown', 10, 0));
    input.disabled = true;
    input.dispatchEvent(pe('pointerdown', 10, 0));
    input.disabled = false;
    input.dispatchEvent(pe('pointerdown', 10, 0));
    window.dispatchEvent(pe('pointermove', 50, 0, { pointerId: 2 }));
    window.dispatchEvent(pe('pointerup', 50, 0, { pointerId: 2 }));
    expect(inputSpy).not.toHaveBeenCalled();

    window.dispatchEvent(pe('pointerup', 50, 0));
    expect(input.value).toBe('40');
    expect(inputSpy).toHaveBeenCalledTimes(1);
    off();
  });
});