// @vitest-environment jsdom
import './helpers/globals-stub';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => {
  const stub = await import('./helpers/obsidian-stub');
  return {
    ...stub,
    normalizePath: (p: string) => p.replace(/\\/g, '/').replace(/\/+/g, '/'),
  };
});

const fake = vi.hoisted(() => ({
  docs: [] as Array<Record<string, unknown>>,
  views: [] as Array<Record<string, unknown>>,
  texts: ['', 'hello world', 'third page'] as string[],
  renderPng: null as null | (() => Promise<Blob | null>),
}));

vi.mock('../src/engine/pdf/document', () => ({
  PdfDocument: class {
    static async load() { return new (this as unknown as { new (): unknown })(); }
    numPages = 3;
    ocrPageCount = 0;
    async getToc() { return [{ label: 'Intro', href: 'pdf/1' }, { label: 'Deep', subitems: [{ label: 'Sub', href: 'pdf/2' }] }]; }
    async getMetadata() { return { title: 'PDF 标题', author: '作者', subject: '主题', creationDate: '2024' }; }
    async getPageLabels() { return ['i', '1', '2']; }
    async getText(p: number) { return fake.texts[p - 1] ?? ''; }
    async getTextLayout(p: number) { return { text: fake.texts[p - 1] ?? '', layerIndex: [0, 1, 2, 3] }; }
    async renderCover() { return new Blob(); }
    async renderPng() { return fake.renderPng ? fake.renderPng() : new Blob(['x']); }
    ocrOf() { return null; }
    setOcrPages() { /* noop */ }
    setOcrPage() { /* noop */ }
    async destroy() { /* noop */ }
  },
}));

vi.mock('../src/engine/pdf/view', () => ({
  PdfView: class {
    opts: Record<string, (...args: never[]) => unknown>;
    calls: string[] = [];
    rotation = 0;
    isSpread = false;
    isPaged = true;
    page = 1;
    canBack = false;
    pageKey = 'pdf:1';
    constructor(_doc: unknown, opts: Record<string, (...args: never[]) => unknown>) {
      this.opts = opts;
      fake.views.push(this as never);
    }
    async mount() { this.calls.push('mount'); }
    async start(c: string, f: number) { this.calls.push(`start:${c}:${f}`); }
    restoreView(v: unknown) { this.calls.push(`restore:${JSON.stringify(v)}`); }
    setPageLabels() { this.calls.push('labels'); }
    setBacklinks(h: unknown) { this.calls.push(`backlinks:${JSON.stringify(h)}`); }
    async next() { return true; }
    async prev() { return false; }
    goToPercent(f: number) { this.calls.push(`pct:${f}`); }
    goToLocator(l: string) { this.calls.push(`loc:${l}`); this.page = Number(l.split('/')[1]) || this.page; return true; }
    currentText() { return 'text'; }
    zoomIn() { this.calls.push('zoomIn'); }
    zoomOut() { this.calls.push('zoomOut'); }
    setFitMode(m: string) { this.calls.push(`fit:${m}`); }
    setRotation(d: number) { this.calls.push(`rotate:${d}`); }
    setSpread(s: boolean) { this.calls.push(`spread:${s}`); }
    setPaged(p: boolean, q?: boolean) { this.calls.push(`paged:${p}${q ? ':quiet' : ''}`); }
    applyZoomPref(m: string) { this.calls.push(`zoomPref:${m}`); }
    refreshLayoutPanel() { this.calls.push('refreshLayout'); }
    toggleLayoutPanel() { this.calls.push('layout'); }
    toggleThumbsPanel() { this.calls.push('thumbs'); }
    toggleCopyMenu() { this.calls.push('copyMenu'); }
    async exportCurrentPage() { this.calls.push('exportPage'); }
    currentViewOffset() { return { left: 1, top: 2, zoom: 1 }; }
    async back() { this.calls.push('back'); }
    setSearchQuery(q: string) { this.calls.push(`query:${q}`); }
    clearSearchHighlight() { this.calls.push('clearSearch'); }
    setAnnotations(a: unknown) { this.calls.push(`annot:${JSON.stringify(a)}`); }
    clearSelection() { this.calls.push('clearSelection'); }
    refreshTheme() { this.calls.push('theme'); }
    applyPrefs() { this.calls.push('applyPrefs'); }
    refreshPdfPrefs() { this.calls.push('pdfPrefs'); }
    async pulseAt(c: string) { this.calls.push(`pulse:${c}`); }
    setViewportWidth(w: number) { this.calls.push(`width:${w}`); }
    repaintOcrAll() { this.calls.push('ocrAll'); }
    repaintOcr(p: number) { this.calls.push(`ocr:${p}`); }
    async ocrImage() { return new Blob(); }
    destroy() { this.calls.push('destroy'); }
  },
}));

vi.mock('../src/engine/pdf/ocr', () => ({
  scanSamplePages: () => [1, 2, 3],
  looksScanned: (texts: string[]) => texts.every((x) => !x.trim()),
  OcrPage: class {},
}));

vi.mock('../src/data/pdf-backlink', () => ({
  collectPdfBacklinks: () => [{ page: 1, sourcePath: 'note.md', label: '引用', color: 'yellow' }],
  pdfBacklinkHits: () => [{ page: 1, sourcePath: 'note.md', label: '引用', color: 'yellow' }],
  invalidatePdfBacklinks: vi.fn(),
}));

vi.mock('../src/data/entitlement', () => ({ can: () => true }));
vi.mock('../src/core/notice', () => ({ notify: vi.fn() }));

import { PdfEngineHost } from '../src/engine/pdf/host';
import { notify } from '../src/core/notice';
import { DEFAULT_PREFS } from '../src/data/prefs';

const adapter = {
  readBinary: vi.fn(async () => new ArrayBuffer(8)),
  exists: vi.fn(async () => false),
  mkdir: vi.fn(async () => undefined),
  writeBinary: vi.fn(async () => undefined),
};

const app = {
  vault: { adapter },
  metadataCache: { on: vi.fn(() => ({ ref: 1 })), offref: vi.fn() },
} as never;

const opts = (over: Record<string, unknown> = {}) => ({
  prefs: DEFAULT_PREFS,
  onReady: vi.fn(),
  onRelocate: vi.fn(),
  onSelect: vi.fn(),
  onAnnotTap: vi.fn(),
  onTwoFingerTap: vi.fn(),
  onStall: vi.fn(),
  onPdfViewState: vi.fn(),
  onPdfCopy: vi.fn(),
  onPdfBacklinkTap: vi.fn(),
  onPdfFileAnnotTap: vi.fn(),
  onPdfOcr: vi.fn(),
  onHistoryChange: vi.fn(),
  onPdfBacklinks: vi.fn(),
  ...over,
});

async function mounted(prefsOver: Record<string, unknown> = {}) {
  fake.docs.push({});
  const host = new PdfEngineHost(app);
  const o = opts({ prefs: { ...DEFAULT_PREFS, ...prefsOver } });
  await host.mount(document.createElement('div'), 'notes/book.pdf', o as never);
  const view = fake.views[fake.views.length - 1] as unknown as {
    calls: string[];
    opts: Record<string, (...args: never[]) => unknown>;
  };
  return { host, o, view };
}

beforeEach(() => {
  fake.docs.length = 0;
  fake.views.length = 0;
  fake.renderPng = null;
  adapter.exists.mockClear();
  adapter.writeBinary.mockClear();
  adapter.mkdir.mockClear();
  vi.mocked(notify).mockClear();
});

describe('PDF 宿主', () => {
  it('挂载：元数据、目录、反链、页标签与就绪回调', async () => {
    const { host, o, view } = await mounted();
    expect(host.loadPhase).toBe('ready');
    expect(host.pageKey).toBe('pdf:1');
    expect((o.onReady as ReturnType<typeof vi.fn>).mock.calls[0][1]).toMatchObject({ title: 'PDF 标题', author: '作者', chapterCount: 3 });
    expect((o.onPdfBacklinks as ReturnType<typeof vi.fn>).mock.calls[0][0]).toHaveLength(1);
    expect(view.calls).toContain('labels');
    expect(host.isScanned).toBe(false);

    const start = view.opts.onRelocate as unknown as (i: unknown) => void;
    start({ page: 2, percent: 20 });
    expect(o.onRelocate).toHaveBeenCalled();

    (view.opts.onSelect as unknown as (i: unknown, s: unknown) => void)({ text: 'x' }, { release: true });
    expect(o.onSelect).toHaveBeenCalled();
    (view.opts.onAnnotTap as unknown as (i: unknown) => void)({ locator: 'pdf/1', anchor: { left: 1 } });
    expect(o.onAnnotTap).toHaveBeenCalledWith({ cfiRange: 'pdf/1', anchor: { left: 1 } });
    (view.opts.onTwoFingerTap as () => void)();
    (view.opts.onStall as (w: string) => void)('render');
    (view.opts.onViewState as (s: unknown) => void)({ page: 2 });
    (view.opts.onCopy as (k: string) => void)('text');
    (view.opts.onBacklinkTap as (i: unknown) => void)({ page: 1 });
    (view.opts.onFileAnnotTap as (i: unknown) => void)({ page: 1 });
    (view.opts.onOcr as (p: number) => void)(1);
    (view.opts.onHistoryChange as (n: number) => void)(2);
    expect(o.onPdfCopy).toHaveBeenCalled();
    expect(o.onPdfOcr).toHaveBeenCalledWith(1);
    expect(o.onHistoryChange).toHaveBeenCalledWith(2);

    const prefs = (view.opts.pdfPrefs as () => Record<string, unknown>)();
    expect(prefs).toMatchObject({ zoom: 'auto', annots: true, backlinks: false, dark: 'auto', dim: 100 });
    const link = (view.opts.linkForPage as (p: number) => string)(2);
    expect(link).toContain('notes/book.pdf#page=2');
  });

  it('翻页动画开关传给 PDF 视图，墨水屏强制关', async () => {
    const on = await mounted({ pageAnimation: true });
    expect((on.view.opts.pdfPrefs as () => Record<string, unknown>)()).toMatchObject({ pageAnimation: true });
    const off = await mounted({ pageAnimation: false });
    expect((off.view.opts.pdfPrefs as () => Record<string, unknown>)()).toMatchObject({ pageAnimation: false });
    const eink = await mounted({ pageAnimation: true, eink: true });
    expect((eink.view.opts.pdfPrefs as () => Record<string, unknown>)()).toMatchObject({ pageAnimation: false });
  });

  it('pdfUi / historyUi / ocrUi 全量转发', async () => {
    const { host, view } = await mounted();
    const ui = host.pdfUi!;
    expect(ui.rotation()).toBe(0);
    expect(ui.spread()).toBe(false);
    expect(ui.paged()).toBe(true);
    ui.zoomIn(); ui.zoomOut(); ui.fitWidth(); ui.fitPage(); ui.rotate(90); ui.setSpread(true);
    ui.setPaged(false); ui.toggleLayout(); ui.toggleThumbs(); ui.openCopyMenu(); ui.exportPage(); ui.copyLink('text');
    expect(view.calls.join('|')).toContain('paged:false');
    expect(view.calls).toContain('copyMenu');
    expect(view.calls).toContain('exportPage');

    expect(host.historyUi!.canBack()).toBe(false);
    host.historyUi!.back();

    const ocr = host.ocrUi!;
    expect(ocr.of(1)).toBeNull();
    expect(ocr.stats()).toEqual({ done: 0, total: 3 });
    ocr.apply({ 1: { text: 'x' } as never });
    ocr.applyPage(1, null);
    expect(await ocr.pageText(1)).toBe('');
    expect(await ocr.image(1, 100)).toBeInstanceOf(Blob);

    host.applyOcr({ 1: { text: 'x' } as never });
    host.applyOcrPage(1, { text: 'y' } as never);
    expect(host.ocrStats()).toEqual({ done: 0, total: 3 });
    expect(await host.textOfPage(2)).toBe('hello world');
  });

  it('跳转、搜索、大纲、导出与偏好', async () => {
    const { host, o, view } = await mounted();
    await host.start('pdf/2', 0.5);
    expect(host.currentChapterHref()).toBe('pdf/1');
    expect(host.currentChapterIndex).toBe(0);
    expect(host.currentText()).toBe('text');
    expect(await host.goToCfi('pdf/2')).toBe(true);
    expect(await host.goToCfi('bad')).toBe(true);
    await host.goToHref('pdf/2');
    expect(await host.goToChapter('Sub')).toBe(true);
    expect(await host.goToChapter('Missing')).toBe(false);
    expect(await host.next()).toBe(true);
    expect(await host.prev()).toBe(false);
    await host.goToPercent(0.4);
    expect(host.toc()).toHaveLength(2);
    host.highlightQuery('  ', 'pdf/1');
    host.highlightQuery('hello', 'pdf/1/0-2');
    host.setAnnotations([{ cfiRange: 'pdf/1', color: 'yellow', text: 'x' }]);
    host.clearSelection();
    host.clearSearch();
    host.refreshTheme();
    host.clearPulse();
    await host.pulseAt('pdf/1');
    host.setViewportWidth(500);
    host.applyPrefs({ ...DEFAULT_PREFS, pdfFlow: 'scroll', pdfAnnots: false });
    expect(view.opts.hasBookLayout).toBeDefined();

    const hits = await host.search('hello');
    expect(hits.length).toBeGreaterThan(0);
    await host.exportChapters({ onProgress: vi.fn(), shouldStop: () => false });
    expect(await host.exportChapters({ shouldStop: () => true })).toEqual([]);

    fake.renderPng = async () => null;
    await (view.opts.onExportPage as unknown as (p: number) => Promise<void>)(1);
    expect(notify).toHaveBeenCalled();

    fake.renderPng = async () => new Blob(['x']);
    adapter.exists.mockResolvedValueOnce(false);
    await (view.opts.onExportPage as unknown as (p: number) => Promise<void>)(2);
    expect(adapter.writeBinary).toHaveBeenCalled();
    expect(notify).toHaveBeenCalledWith(expect.stringContaining('_导出'), 'success');

    adapter.writeBinary.mockRejectedValueOnce(new Error('write'));
    await (view.opts.onExportPage as unknown as (p: number) => Promise<void>)(3);
  });

  it('视图回调抛错也不影响外壳；销毁清掉监听', async () => {
    const { host } = await mounted();
    vi.mocked(app.metadataCache.on as never).mockImplementationOnce(() => { throw new Error('register'); });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    await host.destroy();
    expect(host.loadPhase).toBe('idle');
    expect(host.pdfUi).toBeUndefined();
    expect(host.ocrUi).toBeUndefined();
    expect(host.historyUi).toBeUndefined();
    expect(host.toc()).toEqual([]);
    expect(await host.next()).toBeUndefined();
    await host.start();
    expect(await host.search('x')).toEqual([]);
    expect(await host.exportChapters()).toEqual([]);
    warn.mockRestore();
  });

  it('载入后立刻销毁会取消打开', async () => {
    let release!: (b: ArrayBuffer) => void;
    adapter.readBinary.mockReturnValueOnce(new Promise((r) => { release = r; }));
    const host = new PdfEngineHost(app);
    const pending = host.mount(document.createElement('div'), 'x.pdf', opts() as never);
    await new Promise((r) => setTimeout(r, 0));
    await host.destroy();
    release(new ArrayBuffer(8));
    await expect(pending).rejects.toThrow();
  });

  it('按书排版恢复：回 0° 与全局单双页 / 缩放 / 翻页，并重画面板', async () => {
    const { host, view } = await mounted();
    view.calls.length = 0;
    host.resetBookLayout({ ...DEFAULT_PREFS, pdfSpread: true, pdfZoom: 'page', pdfFlow: 'paged' });
    expect(view.calls).toContain('restore:{"rotation":0,"spread":true}');
    expect(view.calls).toContain('zoomPref:page');
    expect(view.calls).toContain('paged:true:quiet');
    expect(view.calls).toContain('refreshLayout');
  });

  it('applyPrefs 套全局翻页是 quiet：不触发按书快照', async () => {
    const { host, view } = await mounted();
    view.calls.length = 0;
    host.applyPrefs({ ...DEFAULT_PREFS, pdfFlow: 'paged' });
    expect(view.calls).toContain('paged:true:quiet');
  });

  it('重开时书级明确缩放档要在双页排法之后补回来；auto 不补', async () => {
    const { host, view } = await mounted();
    view.calls.length = 0;
    host.restorePdfView({ rotation: 0, spread: true, zoom: 'page' });
    expect(view.calls).toContain('restore:{"rotation":0,"spread":true}');
    expect(view.calls).toContain('zoomPref:page');

    view.calls.length = 0;
    host.restorePdfView({ rotation: 0, spread: true, zoom: 'auto' });
    expect(view.calls).not.toContain('zoomPref:auto');
  });
});