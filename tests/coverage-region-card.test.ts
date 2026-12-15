// @vitest-environment jsdom
import './helpers/globals-stub';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clampQuoteLines,
  copyRegionCard,
  regionCropRect,
  regionShotSize,
  renderRegionCard,
} from '../src/shell/region-card';

const ctx = {
  font: '', fillStyle: '', strokeStyle: '', lineWidth: 0, textBaseline: '',
  scale: vi.fn(), fillRect: vi.fn(), drawImage: vi.fn(), strokeRect: vi.fn(), fillText: vi.fn(),
  measureText: (s: string) => ({ width: s.length * 10 }),
};

const OrigImage = globalThis.Image;
const origGet = HTMLCanvasElement.prototype.getContext;
const origBlob = HTMLCanvasElement.prototype.toBlob;

class FakeImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 100;
  naturalHeight = 200;
  set src(_v: string) { queueMicrotask(() => this.onload?.()); }
}

beforeEach(() => {
  (globalThis as { Image?: unknown }).Image = FakeImage;
  HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
  HTMLCanvasElement.prototype.toBlob = ((cb: (b: Blob | null) => void) => cb(new Blob(['x']))) as never;
  URL.createObjectURL = vi.fn(() => 'blob:x');
  URL.revokeObjectURL = vi.fn();
  document.body.innerHTML = '';
  document.body.style.setProperty('--background-primary', '#fff');
});

afterEach(() => {
  (globalThis as { Image?: unknown }).Image = OrigImage;
  HTMLCanvasElement.prototype.getContext = origGet;
  HTMLCanvasElement.prototype.toBlob = origBlob;
});

describe('区域书摘卡', () => {
  it('截图尺寸按宽/高取舍', () => {
    expect(regionShotSize(100, 50)).toEqual({ width: 672, height: 336 });
    expect(regionShotSize(100, 1000)).toEqual({ width: 52, height: 520 });
    expect(regionShotSize(0, 0)).toEqual({ width: 520, height: 520 });
    expect(regionShotSize(Number.NaN, Number.POSITIVE_INFINITY, 100, 100)).toEqual({ width: 100, height: 100 });
  });

  it('引文按宽度断行并截断加省略号', () => {
    const measure = (s: string) => s.length * 10;
    expect(clampQuoteLines('', 20, measure)).toEqual([]);
    expect(clampQuoteLines('  a   b ', 100, measure)).toEqual(['a b']);
    expect(clampQuoteLines('abcdefghij', 20, measure)).toEqual(['ab', 'cd', 'ef', 'gh…']);
    expect(clampQuoteLines('abcdef', 20, measure, 2)).toEqual(['ab', 'cd…']);
  });

  it('裁剪框跟随旋转（交给旋转函数）', () => {
    const rect = { left: 0, top: 0, width: 1, height: 1 };
    expect(regionCropRect(rect, 0)).toEqual(rect);
    expect(regionCropRect(rect, 90)).not.toEqual({ ...rect, left: 1 });
  });

  it('渲染：截图 + 引文 + 页码，返回 Blob', async () => {
    const blob = await renderRegionCard({
      image: new Blob(['x']),
      rect: { left: 0.1, top: 0.2, width: 0.5, height: 0.4 },
      rotation: 0,
      quote: '一段很长的引文'.repeat(10),
      title: '书名',
      page: 3.4,
    });
    expect(blob).toBeInstanceOf(Blob);
    expect(ctx.drawImage).toHaveBeenCalled();
    expect(ctx.fillText).toHaveBeenCalledWith(expect.stringContaining('P3'), 24, expect.any(Number));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x');
  });

  it('无引文、无书名也能画', async () => {
    expect(await renderRegionCard({
      image: new Blob(['x']),
      rect: { left: 0, top: 0, width: 1, height: 1 },
      rotation: 90,
      page: 0,
    })).toBeInstanceOf(Blob);
  });

  it('上下文缺失 / 图片加载失败 / 导出失败都抛错', async () => {
    HTMLCanvasElement.prototype.getContext = (() => null) as never;
    await expect(renderRegionCard({
      image: new Blob(['x']), rect: { left: 0, top: 0, width: 1, height: 1 }, rotation: 0, page: 1,
    })).rejects.toThrow('canvas unsupported');

    HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
    (globalThis as { Image?: unknown }).Image = class {
      onerror: (() => void) | null = null;
      naturalWidth = 100;
      naturalHeight = 100;
      set src(_v: string) { queueMicrotask(() => this.onerror?.()); }
    };
    await expect(renderRegionCard({
      image: new Blob(['x']), rect: { left: 0, top: 0, width: 1, height: 1 }, rotation: 0, page: 1,
    })).rejects.toThrow('image load failed');

    (globalThis as { Image?: unknown }).Image = FakeImage;
    HTMLCanvasElement.prototype.toBlob = ((cb: (b: Blob | null) => void) => cb(null)) as never;
    await expect(renderRegionCard({
      image: new Blob(['x']), rect: { left: 0, top: 0, width: 1, height: 1 }, rotation: 0, page: 1,
    })).rejects.toThrow('export failed');
  });

  it('复制：无剪贴板报不支持，有则写入', async () => {
    const input = { image: new Blob(['x']), rect: { left: 0, top: 0, width: 1, height: 1 }, rotation: 0, page: 1 };
    await expect(copyRegionCard(input)).rejects.toThrow('clipboard unsupported');

    const write = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { write }, configurable: true });
    (globalThis as { ClipboardItem?: unknown }).ClipboardItem = class { constructor(public items: unknown) {} };
    await copyRegionCard(input);
    expect(write).toHaveBeenCalled();
  });
});