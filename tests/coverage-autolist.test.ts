// @vitest-environment jsdom
import './helpers/globals-stub';

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AutoList } from '../src/ui/autolist';

if (!window.requestAnimationFrame) {
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0)) as never;
  window.cancelAnimationFrame = ((id: number) => window.clearTimeout(id)) as never;
}

let observed: Array<{ cb: IntersectionObserverCallback; el: Element }> = [];

class FakeIO {
  cb: IntersectionObserverCallback;
  constructor(cb: IntersectionObserverCallback) { this.cb = cb; }
  observe(el: Element) { observed.push({ cb: this.cb, el }); }
  disconnect() { /* noop */ }
}

beforeEach(() => {
  observed = [];
  (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = FakeIO;
  document.body.innerHTML = '';
});

function setup(over: Record<string, unknown> = {}) {
  const host = document.createElement('div');
  const sentinel = document.createElement('div');
  host.appendChild(sentinel);
  document.body.appendChild(host);
  const render = vi.fn();
  const onProgress = vi.fn();
  const list = new AutoList<number>({
    host,
    sentinel,
    items: [1, 2, 3, 4, 5],
    start: 0,
    batch: 2,
    root: host,
    render,
    onProgress,
    loadingText: '加载中',
    doneText: '到底了',
    ...over,
  } as never);
  return { host, sentinel, render, onProgress, list };
}

describe('AutoList 自动加载', () => {
  it('首批不满：哨兵进视口加载，到底收尾', () => {
    const { sentinel, render, onProgress, list } = setup();
    expect(sentinel.classList.contains('bzs-auto-sentinel')).toBe(true);
    expect(sentinel.textContent).toBe('加载中');

    observed[0].cb([{ isIntersecting: true } as never], {} as never);
    expect(render).toHaveBeenCalledWith([1, 2], 0);
    expect(list.count).toBe(2);
    expect(onProgress).toHaveBeenCalledWith(2, 5);

    list.loadMore();
    list.loadMore();
    expect(render).toHaveBeenLastCalledWith([5], 4);
    expect(sentinel.classList.contains('is-done')).toBe(true);
    expect(sentinel.textContent).toBe('到底了');
    expect(onProgress).toHaveBeenLastCalledWith(5, 5);
  });

  it('start 已到底直接收尾；reset 可重新打开', () => {
    const { sentinel, render, list } = setup({ start: 99 });
    expect(list.count).toBe(5);
    expect(sentinel.classList.contains('is-done')).toBe(true);

    list.reset([1, 2, 3], 0);
    expect(sentinel.classList.contains('is-done')).toBe(false);
    expect(sentinel.textContent).toBe('加载中');
    list.loadMore();
    expect(render).toHaveBeenCalledWith([1, 2], 0);

    list.reset([1], 1);
    expect(sentinel.classList.contains('is-done')).toBe(true);
  });

  it('rAF 检查：隐藏容器不加载，可见才追加', async () => {
    const { sentinel, render, list } = setup();
    sentinel.getBoundingClientRect = () => ({ width: 0, height: 0, top: 0, bottom: 0 }) as DOMRect;
    await new Promise((r) => setTimeout(r, 30));
    expect(render).not.toHaveBeenCalled();

    sentinel.getBoundingClientRect = () => ({ width: 10, height: 10, top: 0, bottom: 10 }) as DOMRect;
    list.loadMore();
    await new Promise((r) => setTimeout(r, 30));
    expect(render).toHaveBeenCalled();
  });

  it('render 抛错收尾；destroy 后不再加载', () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { sentinel, render, list } = setup({ render: () => { throw new Error('bad'); } });
    list.loadMore();
    expect(sentinel.classList.contains('is-done')).toBe(true);
    expect(err).toHaveBeenCalled();

    const second = setup();
    second.list.destroy();
    second.list.loadMore();
    second.list.reset([1, 2]);
    expect(second.render).not.toHaveBeenCalled();
    err.mockRestore();
  });

  it('没有 IntersectionObserver 时只靠 rAF', () => {
    (globalThis as { IntersectionObserver?: unknown }).IntersectionObserver = undefined;
    const { list } = setup();
    expect(observed).toHaveLength(0);
    list.loadMore();
    expect(list.count).toBe(2);
  });
});