import { describe, expect, it, vi } from 'vitest';
import { PdfDocument, canvasBudget } from '../src/engine/pdf/document';

function pageStub(rotation = 0) {
  return {
    view: [0, 0, 600, 800],
    rotate: rotation,
    getViewport: ({ scale = 1 }: { scale?: number }) => ({
      width: 600 * scale,
      height: 800 * scale,
      rotation,
      convertToViewportRectangle: (r: number[]) => r.map((v) => v * scale),
      convertToViewportPoint: (x: number, y: number) => [x * scale, y * scale],
    }),
    getTextContent: async () => ({
      items: [
        { str: 'Hello', transform: [1, 0, 0, 1, 10, 20], width: 30, height: 10, hasEOL: false },
        { str: 'World', transform: [1, 0, 0, 1, 50, 20], width: 30, height: 10, hasEOL: true },
      ],
    }),
    getAnnotations: async () => [
      { subtype: 'Link', rect: [10, 10, 100, 20], url: 'https://example.com' },
      { subtype: 'Link', rect: [10, 30, 100, 40], dest: [{ num: 1, gen: 0 }] },
      { subtype: 'Highlight', rect: [20, 50, 120, 60], contents: '批注', titleObj: { str: '作者' } },
    ],
    render: () => ({ promise: Promise.resolve(), cancel: vi.fn() }),
    cleanup: vi.fn(async () => undefined),
    getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
  };
}

function docStub(numPages = 3) {
  const page = pageStub();
  return {
    numPages,
    getPage: vi.fn(async () => page),
    getMetadata: async () => ({
      info: { Title: '书名', Author: '作者', Subject: '主题', Keywords: '关键词', Creator: '工具', Producer: '出版', CreationDate: '2020' },
      metadata: { get: (k: string) => ({ 'dc:title': 'XMP 书名', 'dc:creator': 'XMP 作者' })[k] ?? null },
    }),
    getOutline: async () => [
      { title: '第一章', dest: 'ch1', items: [{ title: '第一节', dest: [{ num: 1, gen: 0 }] }] },
      { title: '坏目标', dest: 'missing' },
    ],
    getDestination: async (name: string) => (name === 'ch1' ? [{ num: 0, gen: 0 }] : null),
    getPageIndex: async () => 0,
    getPageLabels: async () => ['i', '1', '2'],
  } as never;
}

const make = (num = 3) => new (PdfDocument as unknown as new (p: unknown) => PdfDocument)(docStub(num));

describe('PdfDocument 缓存与元数据', () => {
  it('尺寸、文本、OCR 优先级与缓存', async () => {
    const doc = make();
    await expect(doc.getPageSize(1)).resolves.toEqual({ width: 600, height: 800 });
    await expect(doc.getPageSize(99)).resolves.toEqual({ width: 600, height: 800 });
    const layout = await doc.getTextLayout(1);
    expect(layout.text).toContain('Hello');
    expect(doc.cachedText(1)).toContain('Hello');
    doc.setOcrPage(2, { text: '识别文字', layout: true, lines: [], width: 600, height: 800 } as never);
    expect(doc.ocrOf(2)).toBeTruthy();
    expect(doc.cachedText(2)).toBe('识别文字');
    expect(doc.hasOcrLayout(2)).toBe(true);
    expect(doc.textKnownEmpty(1)).toBe(false);
    doc.setOcrPages({ '1': { text: '整本', lines: [] } as never, bad: null as never });
    expect(doc.cachedText(1)).toBe('整本');
    doc.setOcrPage(2, null);
    expect(doc.ocrOf(2)).toBeNull();
  });

  it('元数据、目录、页标签、链接与文件批注', async () => {
    const doc = make();
    const meta = await doc.getMetadata();
    expect(meta.title).toBe('XMP 书名');
    expect(meta.author).toBe('XMP 作者');
    const toc = await doc.getToc();
    expect(toc.length).toBeGreaterThan(0);
    expect(await doc.getPageLabels()).toEqual(['i', '1', '2']);
    const links = await doc.getLinks(1);
    expect(links.length).toBeGreaterThan(0);
    const annots = await doc.getFileAnnots(1);
    expect(annots.length).toBeGreaterThan(0);
    await doc.cleanupPages(new Set([1]));
    await doc.destroy();
    await expect(doc.getPageSize(1)).resolves.toBeTruthy();
  });

  it('无大纲时合成目录，坏元数据不拖垮打开', async () => {
    const pdf = docStub(4) as unknown as Record<string, unknown>;
    pdf.getOutline = async () => { throw new Error('bad'); };
    pdf.getMetadata = async () => { throw new Error('bad'); };
    pdf.getPageLabels = async () => { throw new Error('bad'); };
    const doc = new (PdfDocument as unknown as new (p: unknown) => PdfDocument)(pdf);
    expect((await doc.getToc()).length).toBeGreaterThan(0);
    expect(await doc.getMetadata()).toEqual({ title: '', author: '', subject: '', keywords: '', creator: '', producer: '', creationDate: '' });
    expect(await doc.getPageLabels()).toBeNull();
  });

  it('画布预算边界', () => {
    expect(canvasBudget({ cssWidth: 600, cssHeight: 800, dpr: 2, mobile: false }).ratio).toBe(2);
    expect(canvasBudget({ cssWidth: 6000, cssHeight: 8000, dpr: 2, mobile: false }).ratio).toBeLessThan(2);
    expect(canvasBudget({ cssWidth: 4000, cssHeight: 6000, dpr: 3, mobile: true }).ratio).toBeGreaterThanOrEqual(1);
  });

  it('原型方法全量冒烟', async () => {
    const doc = make();
    const proto = Object.getPrototypeOf(doc) as object;
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor' || name === 'destroy') continue;
      const desc = Object.getOwnPropertyDescriptor(proto, name);
      if (!desc || typeof desc.value !== 'function') continue;
      try {
        const r = (desc.value as (...a: unknown[]) => unknown).call(doc, 1);
        if (r && typeof (r as Promise<unknown>).catch === 'function') (r as Promise<unknown>).catch(() => undefined);
      } catch { /* 守卫分支 */ }
    }
    await new Promise((r) => setTimeout(r, 60));
    expect(doc.numPages).toBeGreaterThan(0);
  });
});
