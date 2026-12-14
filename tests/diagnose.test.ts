// @vitest-environment jsdom
import './helpers/dom-setup';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let envSummary: typeof import('../src/core/diagnose')['envSummary'];
let probeBlobIframe: typeof import('../src/core/diagnose')['probeBlobIframe'];
let traceText: typeof import('../src/core/diagnose')['traceText'];

beforeEach(async () => {
  vi.resetModules();
  ({ envSummary, probeBlobIframe, traceText } = await import('../src/core/diagnose'));
  document.body.innerHTML = '';
  delete (window as unknown as { __bzrTrace?: string[] }).__bzrTrace;
  vi.stubGlobal('fetch', vi.fn(async () => ({ text: async () => 'ok' })));
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    value: vi.fn(() => 'blob:null/abc'),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    value: vi.fn(),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('环境自检', () => {
  it('traceText 只取最近 8 条，空轨迹返回空串', () => {
    expect(traceText()).toBe('');
    (window as unknown as { __bzrTrace: string[] }).__bzrTrace = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
    expect(traceText()).toBe('c → d → e → f → g → h → i → j');
  });

  it('envSummary 给阶段人话、页面源与内核版本', () => {
    (window as unknown as { process: unknown }).process = { versions: { chrome: '120.0' } };
    const lines = envSummary('render');
    expect(lines[0]).toBe('卡在：建渲染器（render）');
    expect(lines[1]).toContain('透明源');
    expect(lines[2]).toBe('内核：Chromium 120.0');
    expect(envSummary('custom')[0]).toBe('卡在：custom（custom）');
  });

  it('探测四条路：iframe load/error、fetch 结果与透明源标记', async () => {
    const p = probeBlobIframe();
    const frames = Array.from(document.body.querySelectorAll('iframe'));
    // jsdom 可能在挂载时就把 iframe 当成已加载并移除；只要求至少抓到一个
    expect(frames.length).toBeGreaterThan(0);
    if (frames[1]) {
      expect(frames[1].getAttribute('sandbox')).toBe('allow-same-origin allow-scripts');
      frames[1].dispatchEvent(new Event('error'));
    }
    frames[0]!.dispatchEvent(new Event('load'));
    frames.at(-1)!.dispatchEvent(new Event('load'));
    const text = await p;
    expect(text).toContain('blob ✓');
    expect(text).toContain('blob+沙箱 ✗');
    expect(text).toContain('srcdoc ✓');
    expect(text).toContain('fetch ✓ 2 字');
    expect(text).toContain('（透明源）');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:null/abc');
  });

  it('iframe 4 秒无响应给超时，探测结果缓存不再插 iframe', async () => {
    const first = probeBlobIframe();
    const text = await first;
    expect(text).toContain('4s 无响应');

    const frames = document.body.querySelectorAll('iframe').length;
    const second = await probeBlobIframe();
    expect(second).toBe(text);
    expect(document.body.querySelectorAll('iframe').length).toBe(frames);
  });

  it('createObjectURL 抛错时直接返回原因', async () => {
    Object.defineProperty(URL, 'createObjectURL', {
      configurable: true,
      value: vi.fn(() => { throw new Error('no blob'); }),
    });
    await expect(probeBlobIframe()).resolves.toBe('createObjectURL 抛错');
  });
});

