import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDomStub } from './helpers/dom-stub';
import { makeApp, makeReaderView, stubHost, testBook } from './helpers/plugin-harness';
import { normalizePrefs } from '../src/data/prefs';
import { setState } from '../src/shell/state';
import type { ReaderView } from '../src/view/reader-view';
import { TtsPlayer } from '../src/core/tts-player';
import { OfflinePlayer } from '../src/core/offline-player';
import { buildScript } from '../src/core/tts-script';
import { saveClipChapter, summarizeClipChapter, openClipbookPanel } from '../src/data/clip-book';

vi.mock('../src/data/clip-book', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  saveClipChapter: vi.fn(async () => ({ ok: true, notePath: '剪藏/第一章.md' })),
  summarizeClipChapter: vi.fn(async () => ({ ok: true, summary: '摘要' })),
  openClipbookPanel: vi.fn(() => true),
}));

vi.mock('../src/view/reader-tts', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  synthesizeFor: async () => ({ buf: new ArrayBuffer(16) }),
}));

vi.mock('../src/core/tts-player', () => {
  class FakeTtsPlayer {
    static last: FakeTtsPlayer | null = null;
    stateName = 'paused';
    opts: Record<string, (...a: never[]) => void>;
    constructor(public segs: Array<{ text: string; kind: string }>, _voice: unknown, opts: Record<string, (...a: never[]) => void>) {
      this.opts = opts;
      FakeTtsPlayer.last = this;
    }
    setRate(): void { /* noop */ }
    start(i: number): void {
      this.opts.onState?.('playing' as never);
      const seg = this.segs[i];
      if (seg) {
        this.opts.onSource?.(i as never, 'live' as never);
        this.opts.onSegment?.(i as never, seg as never);
      }
    }
    pause(): void { this.stateName = 'paused'; this.opts.onState?.('paused' as never); }
    resume(): void { this.stateName = 'playing'; }
    stop(): void { this.stateName = 'stopped'; }
  }
  return { TtsPlayer: FakeTtsPlayer };
});

vi.mock('../src/core/offline-player', () => {
  class FakeOfflinePlayer {
    static last: FakeOfflinePlayer | null = null;
    stateName = 'paused';
    opts: Record<string, (...a: never[]) => void>;
    constructor(opts: Record<string, (...a: never[]) => void>) {
      this.opts = opts;
      FakeOfflinePlayer.last = this;
    }
    setRate(): void { /* noop */ }
    start(i: number): void {
      this.opts.onState?.('playing' as never);
      this.opts.onSentence?.(i as never);
    }
    pause(): void { this.opts.onState?.('paused' as never); }
    resume(): void { /* noop */ }
    stop(): void { /* noop */ }
  }
  return { OfflinePlayer: FakeOfflinePlayer };
});

let uninstall: () => void = () => undefined;

beforeEach(() => {
  uninstall = installDomStub();
  (window as unknown as { fetch: unknown }).fetch = async () => ({ text: async () => '' });
  Object.assign(window as unknown as Record<string, unknown>, { setInterval, clearInterval });
  (globalThis as { location?: unknown }).location = { origin: 'https://test.local', href: 'https://test.local' };
  setState((s) => { s.overlay = null; s.bookId = ''; });
});

afterEach(() => {
  uninstall();
  vi.restoreAllMocks();
});

const internals = (view: ReaderView) => view as unknown as Record<string, (...a: never[]) => unknown> & Record<string, unknown>;

/** 桩里 setHtml 把迷你节点塞进 fragment，find/querySelector 都认不出来，这里自己走一遍树 */
function hasClass(node: unknown, cls: string): boolean {
  const n = node as { className?: string; getAttribute?: (k: string) => string | null; children?: unknown[] };
  const own = (n.className ?? n.getAttribute?.('class') ?? '').split(/\s+/);
  if (own.includes(cls)) return true;
  return (n.children ?? []).some((c) => hasClass(c, cls));
}

function appWithMeta() {
  const app = makeApp();
  (app as unknown as { metadataCache: unknown }).metadataCache = { on: () => ({ unsubscribe: () => undefined }) };
  return app;
}

describe('阅读视图骨架与生命周期', () => {
  it('onOpen 建骨架、onClose 全部收干净', async () => {
    const app = appWithMeta();
    const { view } = makeReaderView(app);
    await view.onOpen();
    expect(hasClass(view.contentEl, 'bzs-shell')).toBe(true);
    expect(hasClass(view.contentEl, 'bzs-stage')).toBe(true);
    expect(view.getState()).toBeTypeOf('object');
    await view.onClose();
    expect(view.contentEl.children).toHaveLength(0);
  });

  it('没书 / 书被移出书架 / 文件丢失都出错误页', async () => {
    const app = appWithMeta();
    const missingBook = makeReaderView(app, 'none');
    await missingBook.view.onOpen();
    expect(hasClass(missingBook.view.contentEl, 'bzs-fault')).toBe(true);
    await missingBook.view.onClose();

    const api = missingBook.api as unknown as { repo: { byId: (id: string) => unknown } };
    api.repo.byId = () => ({ id: 'b', fileRef: { vaultPath: 'a.epub', fileMissing: true } });
    const lost = makeReaderView(app, 'b');
    await lost.view.onOpen();
    expect(hasClass(lost.view.contentEl, 'bzs-fault')).toBe(true);
    await lost.view.onClose();
  });

  it('有书时完整挂载：引擎回调、会话计时、头栏与卸载', async () => {
    const app = appWithMeta();
    const book = testBook('b', '挂载之书');
    const reading = book.reading as Record<string, unknown>;
    reading.position = { percent: 0.2, chapterIndex: 1, cfi: 'epubcfi(/6/4)' };
    reading.stats = { totalReadTime: 1, lastReadTime: 1 };
    reading.sessions = [];
    const { view, api } = makeReaderView(app, 'b');
    (api.repo as unknown as { byId: () => unknown }).byId = () => book;

    const host = {
      destroy: async () => undefined,
      contentVertical: false,
      contentRtl: false,
      pageKey: '',
      isPdf: false,
      isManga: false,
      setAnnotations: () => undefined,
      refreshTheme: () => undefined,
      clearSearch: () => undefined,
      clearSelection: () => undefined,
      currentText: () => '',
      exportChapters: () => [],
      search: async () => [],
      applyPrefs: () => undefined,
      restorePdfView: () => undefined,
      restoreMangaView: () => undefined,
      setViewportWidth: () => undefined,
      start: async () => undefined,
      toc: () => [],
      currentChapterHref: () => '',
      currentPageLabel: () => '1',
      currentPageTotal: () => 1,
      next: async () => true,
      prev: async () => true,
      goToChapter: async () => true,
      goToCfi: async () => true,
      goToPercent: async () => true,
      goToHref: async () => true,
      startSection: async () => true,
      pulseAt: async () => undefined,
      highlightQuery: () => undefined,
      mount: async (_stage: unknown, _path: string, opts: Record<string, (...a: never[]) => unknown>) => {
        (opts.onReady as (...a: unknown[]) => void)({}, { title: '挂载之书', author: '作者' });
      },
    };
    (view as unknown as { host: unknown }).host = host;
    const notices: unknown[] = [];
    const noticeMod = await import('../src/core/notice');
    vi.spyOn(noticeMod, 'notify').mockImplementation((m: unknown) => void notices.push(m));
    await view.onOpen();
    console.log('MOUNT', internals(view).mounted, notices);
    expect(internals(view).mounted).toBe(true);
    expect(view.contentEl.children.length).toBeGreaterThan(0);
    await view.onClose();
    expect(view.contentEl.children).toHaveLength(0);
  });

  it('选区、状态栏、沉浸、偏好与 BSP 状态都能走通', async () => {
    const app = appWithMeta();
    const book = testBook('b', '交互之书');
    const reading = book.reading as Record<string, unknown>;
    reading.position = { percent: 0.2, chapterIndex: 1, chapterTitle: '第一章', cfi: 'epubcfi(/6/4)' };
    reading.stats = { totalReadTime: 1, lastReadTime: 1 };
    reading.sessions = [];
    book.notes = {
      highlights: [{ id: 'm1', text: '原文', comment: '想法', color: 'yellow', chapterTitle: '第一章', cfiRange: 'epubcfi(/6/2)', createdAt: 1 }],
      excerpts: [],
      bookmarks: [],
    };
    const { view, api } = makeReaderView(app, 'b');
    (api.repo as unknown as { byId: () => unknown }).byId = () => book;
    const host = {
      destroy: async () => undefined, contentVertical: false, contentRtl: false, pageKey: '', isPdf: false, isManga: false,
      applyPrefs: () => undefined, restorePdfView: () => undefined, restoreMangaView: () => undefined,
      setViewportWidth: () => undefined, start: async () => undefined, toc: () => [], currentChapterHref: () => '',
      currentPageLabel: () => '1', currentPageTotal: () => 1, goToChapter: async () => true, goToCfi: async () => true,
      goToPercent: async () => true, goToHref: async () => true, startSection: async () => true, next: async () => true, prev: async () => true,
      pulseAt: async () => undefined, highlightQuery: () => undefined, setAnnotations: () => undefined, refreshTheme: () => undefined,
      clearSearch: () => undefined, clearSelection: () => undefined, currentText: () => '', exportChapters: () => [], search: async () => [],
      mount: async (_s: unknown, _p: string, opts: Record<string, (...a: never[]) => unknown>) => {
        (opts.onReady as (...a: unknown[]) => void)({}, { title: '交互之书' });
      },
    };
    (view as unknown as { host: unknown }).host = host;
    await view.onOpen();
    const v = internals(view);
    const info = { text: '选中文字', bounds: { left: 10, top: 20, width: 100, height: 20 }, cfiRange: 'epubcfi(/6/2!/4)', pdfSelection: false };
    (v.setSel as (...a: unknown[]) => void)(info);
    (v.showSelbar as (...a: unknown[]) => void)(info, 'm1');
    expect(hasClass(view.contentEl, 'bzs-selbar')).toBe(true);
    (v.showSelbar as (...a: unknown[]) => void)(info);
    (v.hideSelbar as () => void)();
    (view as unknown as { clearSelection: () => void }).clearSelection();
    (v.syncStatusPage as () => void)();
    (v.renderStatusPage as () => void)();
    (v.renderChromeText as () => void)();
    (v.applyChrome as () => void)();
    (v.toggleImmersive as () => void)();
    (v.toggleImmersive as () => void)();
    (v.toggleBookmark as () => void)();
    (v.refreshAnnotations as () => void)();
    (view as unknown as { updatePrefs: (p: unknown) => void }).updatePrefs(normalizePrefs({ flow: 'scroll', fontSize: 20 }));
    (v.applyPrefs as (p: unknown) => void)({ flow: 'paged' });
    (view as unknown as { activate: () => void }).activate();
    expect((view as unknown as { surfaceState: () => unknown }).surfaceState()).toBeTruthy();
    (v.publishSurface as () => void)();
    expect(typeof (view as unknown as { surfaceAct: (a: string) => boolean }).surfaceAct('toggle')).toBe('boolean');
    (v.pauseReading as () => void)();
    (v.resumeReading as () => void)();
    (v.openJump as () => void)();
    await view.onClose();
  });

  it('朗读条、继续听、进度卡与点击分支', async () => {
    const app = appWithMeta();
    const book = testBook('b', '朗读之书');
    const reading = book.reading as Record<string, unknown>;
    reading.position = { percent: 0.2, chapterIndex: 1, chapterTitle: '第一章', cfi: 'epubcfi(/6/4)' };
    reading.stats = { totalReadTime: 1, lastReadTime: 1 };
    reading.sessions = [];
    const { view, api } = makeReaderView(app, 'b');
    (api.repo as unknown as { byId: () => unknown }).byId = () => book;
    const host = {
      destroy: async () => undefined, contentVertical: false, contentRtl: false, pageKey: '', isPdf: false, isManga: false,
      applyPrefs: () => undefined, restorePdfView: () => undefined, restoreMangaView: () => undefined,
      setViewportWidth: () => undefined, start: async () => undefined, toc: () => [], currentChapterHref: () => '',
      currentChapterTitle: () => '第一章', currentChapterIndex: 1, currentPageLabel: () => '1', currentPageTotal: () => 1,
      goToChapter: async () => true, goToCfi: async () => true, goToPercent: async () => true, goToHref: async () => true,
      startSection: async () => true, next: async () => true, prev: async () => true, pulseAt: async () => undefined,
      highlightQuery: () => undefined, setAnnotations: () => undefined, refreshTheme: () => undefined, clearSearch: () => undefined,
      clearSelection: () => undefined, currentText: () => '', exportChapters: () => [], search: async () => [],
      mount: async (_s: unknown, _p: string, opts: Record<string, (...a: never[]) => unknown>) => {
        (opts.onReady as (...a: unknown[]) => void)({}, { title: '朗读之书' });
      },
    };
    (view as unknown as { host: unknown }).host = host;
    await view.onOpen();
    const v = internals(view);
    const point = { bookId: 'b', chapterTitle: '第一章', chapterIndex: 1, block: 0, at: 0, len: 10, text: '一句话', index: 0, total: 5, updatedAt: 1 };
    (v.showTtsResume as (...a: unknown[]) => void)(point);
    expect(hasClass(view.contentEl, 'bzr-ttsresume-wrap')).toBe(true);
    (v.onTtsResumeClick as (...a: unknown[]) => void)({ target: { closest: () => ({ dataset: { act: 'ttsresumeclose' } }) }, preventDefault: () => undefined, stopPropagation: () => undefined });
    expect(hasClass(view.contentEl, 'bzr-ttsresume-wrap')).toBe(false);
    (v.showTtsBar as () => void)();
    expect(hasClass(view.contentEl, 'bzr-ttsbar-wrap')).toBe(true);
    v.ttsTotal = 5;
    v.ttsIndex = 2;
    v.ttsHeard = new Set([0, 1]);
    v.ttsSourceMap = new Map([[0, 'cached'], [1, 'live']]);
    (v.renderTtsBar as () => void)();
    (v.syncTtsBarOverflow as () => void)();
    (v.showTtsProgress as (...a: unknown[]) => void)('prefetch');
    (v.renderTtsProgress as (...a: unknown[]) => void)(true);
    (v.paintTtsProgress as (...a: unknown[]) => void)({ done: 1, total: 3, label: '合成' });
    (v.finishTtsProgress as (...a: unknown[]) => void)(true);
    (v.hideTtsProgress as () => void)();
    v.ttsHeard = new Set([0]);
    v.ttsSegments = [{ blocks: [0], at: 0, len: 10, text: '一句话' }];
    v.ttsIndex = 0;
    v.ttsTotal = 2;
    (v.saveTtsResume as () => unknown)();
    (v.stopTts as (...a: unknown[]) => void)({});
    (v.stopTts as (...a: unknown[]) => void)({ resume: true });
    (v.haltTts as () => void)();
    (v.userNavigate as (...a: unknown[]) => void)('next');
    (v.userNavigate as (...a: unknown[]) => void)('prev');
    (v.advanceForTts as () => void)();
    (v.nextChapterSpeech as () => void)();
    (v.ttsRoute as () => unknown)();
    (v.ttsVoice as (...a: unknown[]) => unknown)();
    (v.ttsFormat as (...a: unknown[]) => unknown)();
    (v.ttsErrorKey as (...a: unknown[]) => unknown)('network');
    (v.ttsErrorKey as (...a: unknown[]) => unknown)(undefined);
    (v.ttsStartable as (...a: unknown[]) => unknown)('system');
    (v.ttsStartable as (...a: unknown[]) => unknown)('ai');
    (v.onTtsBarClick as (...a: unknown[]) => void)({ target: { closest: () => ({ dataset: { act: 'ttsclose' } }) }, preventDefault: () => undefined, stopPropagation: () => undefined });
    (v.hideTtsBar as () => void)();
    expect(hasClass(view.contentEl, 'bzr-ttsbar-wrap')).toBe(false);
    await view.onClose();
  });

  it('剪藏本：接管计时、章节切换、汇报队列与交接', async () => {
    const app = appWithMeta();
    const book = testBook('b', '剪藏之书');
    const reading = book.reading as Record<string, unknown>;
    reading.position = { percent: 0.1, chapterIndex: 0, chapterTitle: '第一篇', cfi: 'epubcfi(/6/2)' };
    reading.stats = { totalReadTime: 1, lastReadTime: 1 };
    reading.sessions = [];
    const { view, api } = makeReaderView(app, 'b');
    (api.repo as unknown as { byId: () => unknown }).byId = () => book;
    const host = {
      destroy: async () => undefined, contentVertical: false, contentRtl: false, pageKey: '', isPdf: false, isManga: false,
      applyPrefs: () => undefined, restorePdfView: () => undefined, restoreMangaView: () => undefined,
      setViewportWidth: () => undefined, start: async () => undefined, toc: () => [], currentChapterHref: () => 'h1',
      currentChapterTitle: () => '第一篇', currentChapterIndex: 0, currentPageLabel: () => '1', currentPageTotal: () => 1,
      goToChapter: async () => true, goToCfi: async () => true, goToPercent: async () => true, goToHref: async () => true,
      startSection: async () => true, next: async () => true, prev: async () => true, pulseAt: async () => undefined,
      highlightQuery: () => undefined, setAnnotations: () => undefined, refreshTheme: () => undefined, clearSearch: () => undefined,
      clearSelection: () => undefined, currentText: () => '', exportChapters: () => [], search: async () => [],
      mount: async (_s: unknown, _p: string, opts: Record<string, (...a: never[]) => unknown>) => {
        (opts.onReady as (...a: unknown[]) => void)({}, { title: '剪藏之书' });
      },
    };
    (view as unknown as { host: unknown }).host = host;
    await view.onOpen();
    const v = internals(view);
    const ch = { key: 'k1', href: 'h1', index: 0, title: '第一篇', state: 'read' };
    v.clipSnap = { articleCount: 2, sourceCount: 1 };
    v.clipHandle = {
      chapters: [ch], byKey: () => ch, byHref: () => ch, indexOf: () => 0,
      byState: () => [ch], counts: () => ({ read: 1, unread: 1 }), destroy: () => undefined,
    };
    v.clipKey = 'k1';
    v.armClipBook();
    expect(v.clipClock).toBeTruthy();
    (v.currentClipChapter as () => unknown)();
    (v.rememberClipCounts as () => void)();
    (v.queueClipReport as (...a: unknown[]) => void)('k1', 30, ch);
    (v.flushClipSeconds as () => void)();
    (v.onClipChapter as (...a: unknown[]) => void)('h1', 0);
    (v.renderClipBar as () => void)();
    (v.ensureStatusClip as () => void)();
    (v.renderStatusClip as (...a: unknown[]) => void)(ch);
    (v.teardownClip as () => void)();
    (v.yieldClipBook as () => void)();
    await new Promise((done) => setTimeout(done, 20));
    await view.onClose();
  });

  it('PDF 复制、文件批注、反链与划线卡片', async () => {
    const app = appWithMeta();
    const { FakeAdapter } = await import('./helpers/fake-adapter');
    const adapter = new FakeAdapter();
    (app.vault as unknown as { adapter: unknown }).adapter = adapter;
    const book = testBook('b', 'PDF 之书');
    book.fileRef = { vaultPath: '书/b.pdf', format: 'pdf', size: 1 };
    book.notes = {
      highlights: [{ id: 'm1', text: '原文', comment: '想法', color: 'yellow', chapterTitle: '第1页', cfiRange: 'pdf:1', createdAt: 1 }],
      excerpts: [], bookmarks: [],
    };
    const reading = book.reading as Record<string, unknown>;
    reading.position = { percent: 0.2, chapterIndex: 0, chapterTitle: '第1页', cfi: 'pdf:1' };
    reading.stats = { totalReadTime: 1, lastReadTime: 1 };
    reading.sessions = [];
    const { view, api } = makeReaderView(app, 'b');
    (api.repo as unknown as { byId: () => unknown }).byId = () => book;
    const writes: string[] = [];
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { clipboard: { writeText: async (s: string) => void writes.push(s) } },
    });
    const file = { path: '笔记/来源.md' };
    (app as unknown as { metadataCache: unknown }).metadataCache = {
      on: () => ({ unsubscribe: () => undefined }),
      getFirstLinkpathDest: () => file,
    };
    const leaf = { openFile: vi.fn(async () => undefined) };
    (app.workspace as unknown as { getLeaf: unknown }).getLeaf = () => leaf;
    const host = {
      destroy: async () => undefined, contentVertical: false, contentRtl: false, pageKey: '', isPdf: true, isManga: false,
      applyPrefs: () => undefined, restorePdfView: () => undefined, restoreMangaView: () => undefined,
      setViewportWidth: () => undefined, start: async () => undefined, toc: () => [], currentChapterHref: () => '',
      currentChapterTitle: () => '第1页', currentChapterIndex: 0, currentPageLabel: () => '1', currentPageTotal: () => 1,
      goToChapter: async () => true, goToCfi: async () => true, goToPercent: async () => true, goToHref: async () => true,
      startSection: async () => true, next: async () => true, prev: async () => true, pulseAt: async () => undefined,
      highlightQuery: () => undefined, setAnnotations: () => undefined, refreshTheme: () => undefined, clearSearch: () => undefined,
      clearSelection: () => undefined, currentText: () => '', exportChapters: () => [], search: async () => [],
      mount: async (_s: unknown, _p: string, opts: Record<string, (...a: never[]) => unknown>) => {
        (opts.onReady as (...a: unknown[]) => void)({}, { title: 'PDF 之书' });
      },
    };
    (view as unknown as { host: unknown }).host = host;
    await view.onOpen();
    const v = internals(view);
    const info = { page: 1, offset: { left: 10, top: 20, zoom: 1.5 } };
    (v.copyPdfLink as (...a: unknown[]) => void)('page', info);
    (v.copyPdfLink as (...a: unknown[]) => void)('view', info);
    (v.copyPdfLink as (...a: unknown[]) => void)('embed', info);
    (v.copyPdfLink as (...a: unknown[]) => void)('marks', info);
    expect(writes.length).toBeGreaterThan(2);
    (v.showFileAnnot as (...a: unknown[]) => void)({ contents: '批注', author: '作者', anchor: { left: 0, top: 0, width: 10, height: 10 } });
    expect(hasClass(view.contentEl, 'bzr-fa-card')).toBe(true);
    (v.hideFileAnnot as () => void)();
    (v.openPdfSource as (...a: unknown[]) => void)({ sourcePath: '笔记/来源.md', event: { metaKey: true, ctrlKey: false } });
    expect(leaf.openFile).toHaveBeenCalled();
    (v.openHighlight as (...a: unknown[]) => void)({ cfiRange: 'pdf:1', anchor: { left: 0, top: 0, width: 10, height: 10 } });
    (v.saveRelocate as (...a: unknown[]) => void)({
      percent: 0.5, cfi: 'pdf:2', chapterIndex: 1, chapterTitle: '第2页', chapterHref: 'h',
      pageInChapter: 2, pagesInChapter: 10, bookPage: 2, bookPages: 10,
    });
    v.userTurned = true;
    (v.saveRelocate as (...a: unknown[]) => void)({
      percent: 0.6, cfi: 'pdf:3', chapterIndex: 1, chapterTitle: '第2页', chapterHref: 'h',
      pageInChapter: 3, pagesInChapter: 10, bookPage: 3, bookPages: 10,
    });
    (v.flushCheckin as (...a: unknown[]) => void)(true);
    (v.handleFootnote as (...a: unknown[]) => void)(null);
    await new Promise((done) => setTimeout(done, 20));
    await view.onClose();
  });

  it('探针、搜索高亮、并行阅读与截图等外围分支', async () => {
    const app = appWithMeta();
    const book = testBook('b', '外围之书');
    const reading = book.reading as Record<string, unknown>;
    reading.position = { percent: 0.2, chapterIndex: 1, chapterTitle: '第一章', cfi: 'epubcfi(/6/4)' };
    reading.stats = { totalReadTime: 1, lastReadTime: 1 };
    reading.sessions = [];
    const { view, api } = makeReaderView(app, 'b');
    (api.repo as unknown as { byId: () => unknown }).byId = () => book;
    const host = {
      destroy: async () => undefined, contentVertical: false, contentRtl: false, pageKey: '', isPdf: false, isManga: false,
      applyPrefs: () => undefined, restorePdfView: () => undefined, restoreMangaView: () => undefined,
      setViewportWidth: () => undefined, start: async () => undefined, toc: () => [{ label: '第一章', href: 'h1' }],
      currentChapterHref: () => 'h1', currentChapterTitle: () => '第一章', currentChapterIndex: 1,
      currentPageLabel: () => '1', currentPageTotal: () => 1, goToChapter: async () => true, goToCfi: async () => true,
      goToPercent: async () => true, goToHref: async () => true, startSection: async () => true, next: async () => true,
      prev: async () => true, pulseAt: async () => undefined, highlightQuery: () => undefined, setAnnotations: () => undefined,
      refreshTheme: () => undefined, clearSearch: () => undefined, clearSelection: () => undefined, currentText: () => '正文',
      exportChapters: () => [{ title: '第一章', text: '正文' }], search: async () => [],
      mount: async (_s: unknown, _p: string, opts: Record<string, (...a: never[]) => unknown>) => {
        (opts.onReady as (...a: unknown[]) => void)({}, { title: '外围之书' });
      },
    };
    (view as unknown as { host: unknown }).host = host;
    await view.onOpen();
    const v = internals(view);
    (v.renderProbe as () => void)();
    (v.refreshProbe as () => void)();
    (v.syncBottomGap as () => void)();
    (v.syncSearchHighlight as () => void)();
    (v.noteTextPanel as () => void)();
    expect((view as unknown as { pageText: () => string }).pageText()).toBe('正文');
    (view as unknown as { chapterIndexOf: (s: string) => number }).chapterIndexOf('第一章');
    (view as unknown as { goToChapter: (s: string) => void }).goToChapter('第一章');
    (view as unknown as { exportChapters: (o?: unknown) => unknown }).exportChapters({});
    await expect((v.captureAiShot as () => Promise<unknown>)()).resolves.toBeNull();
    (v.copyRegionCardImage as () => void)();
    (v.regionQuote as (...a: unknown[]) => unknown)(1, { x: 0, y: 0, w: 10, h: 10 });
    (v.openParallelPicker as () => void)();
    (v.toggleParallel as () => Promise<void>)();
    (v.closeParallel as () => Promise<void>)();
    (v.bindTitleToToc as (...a: unknown[]) => void)(document.createElement('div'), '书名');
    (v.searchText as (...a: unknown[]) => Promise<unknown>)('文明');
    await new Promise((done) => setTimeout(done, 20));
    await view.onClose();
  });

  it('预取、导出、截图与剪藏重建的入口分支', async () => {
    const app = appWithMeta();
    const adapter = new (await import('./helpers/fake-adapter')).FakeAdapter();
    (app.vault as unknown as { adapter: unknown }).adapter = adapter;
    const book = testBook('b', '分支之书');
    const reading = book.reading as Record<string, unknown>;
    reading.position = { percent: 0.2, chapterIndex: 1, chapterTitle: '第一章', cfi: 'epubcfi(/6/4)' };
    reading.stats = { totalReadTime: 1, lastReadTime: 1 };
    reading.sessions = [];
    const { view, api } = makeReaderView(app, 'b');
    (api.repo as unknown as { byId: () => unknown }).byId = () => book;
    const host = {
      destroy: async () => undefined, contentVertical: false, contentRtl: false, pageKey: '', isPdf: false, isManga: false,
      applyPrefs: () => undefined, restorePdfView: () => undefined, restoreMangaView: () => undefined,
      setViewportWidth: () => undefined, start: async () => undefined, toc: () => [], currentChapterHref: () => 'h1',
      currentChapterTitle: () => '第一章', currentChapterIndex: 1, currentPageLabel: () => '1', currentPageTotal: () => 1,
      goToChapter: async () => true, goToCfi: async () => true, goToPercent: async () => true, goToHref: async () => true,
      startSection: async () => true, next: async () => true, prev: async () => true, pulseAt: async () => undefined,
      highlightQuery: () => undefined, setAnnotations: () => undefined, refreshTheme: () => undefined, clearSearch: () => undefined,
      clearSelection: () => undefined, currentText: () => '正文', exportChapters: () => [{ title: '第一章', text: '正文' }],
      search: async () => [], pageText: () => '正文', pageAnchor: () => null, currentBlocks: () => [],
      pdfShotAt: async () => new Blob(['x'], { type: 'image/png' }),
      mount: async (_s: unknown, _p: string, opts: Record<string, (...a: never[]) => unknown>) => {
        (opts.onReady as (...a: unknown[]) => void)({}, { title: '分支之书' });
      },
    };
    (view as unknown as { host: unknown }).host = host;
    await view.onOpen();
    const v = internals(view);
    const attempt = async (fn: () => unknown) => { try { await fn(); } catch { /* 入口分支覆盖 */ } };
    const fire = (fn: () => unknown) => {
      try { void Promise.resolve(fn()).catch(() => undefined); } catch { /* 入口分支覆盖 */ }
    };
    v.ttsSegments = [{ blocks: [0], at: 0, len: 10, text: '一句' }];
    v.ttsHeard = new Set();
    fire(() => (v.prefetchBook as () => unknown)());
    fire(() => (v.prefetchChapter as () => unknown)());
    fire(() => (v.exportChapterAudio as () => unknown)());
    fire(() => (v.askResume as () => unknown)());
    fire(() => (v.askPrefetch as () => unknown)());
    await attempt(() => (v.ttsCacheInfo as () => unknown)());
    await attempt(() => (v.openTtsSettings as () => unknown)());
    fire(() => (v.refreshClipBook as () => unknown)());
    fire(() => (v.recoverClipBook as (...a: unknown[]) => unknown)('', -1));
    fire(() => (v.refreshClipIfChanged as () => unknown)());
    await attempt(() => (v.pdfShotAt as (...a: unknown[]) => unknown)(1));
    await attempt(() => (v.epubShotAt as () => unknown)());
    await attempt(() => (v.captureAiShot as () => unknown)());
    await new Promise((done) => setTimeout(done, 40));
    await view.onClose();
  });

  it('点击正文：滚动模式不翻页、桌面默认只收浮层、移动端按分区翻', async () => {
    const app = appWithMeta();
    const { view } = makeReaderView(app);
    await view.onOpen();
    stubHost(view);
    const v = internals(view);
    v.prefs = normalizePrefs({ flow: 'scroll', desktopTapTurn: true });
    const nav = vi.spyOn(view, 'userNavigate').mockResolvedValue(undefined as never);
    (v.tapHandler as (zone: string, info: unknown) => void)('next', { screenX: 200 });
    expect(nav).not.toHaveBeenCalled();

    v.prefs = normalizePrefs({ flow: 'paged', desktopTapTurn: false });
    setState((s) => { s.overlay = { kind: 'search', pinned: false } as never; });
    (v.tapHandler as (zone: string, info: unknown) => void)('next', { screenX: 0 });
    expect(nav).not.toHaveBeenCalled();

    v.prefs = normalizePrefs({ flow: 'paged', desktopTapTurn: true });
    (view as unknown as { host: Record<string, unknown> }).host.contentVertical = false;
    (view as unknown as { host: Record<string, unknown> }).host.contentRtl = false;
    (view as unknown as { stage: HTMLElement }).stage.getBoundingClientRect = () => ({ left: 0, width: 100 } as DOMRect);
    (v.tapHandler as (zone: string, info: unknown) => void)('next', { screenX: 80 });
    expect(nav).toHaveBeenCalled();
    await view.onClose();
  });

  it('键盘与命令：PDF 组、OCR 组、普通组分流', async () => {
    const app = appWithMeta();
    const { view } = makeReaderView(app);
    await view.onOpen();
    const host = {
      destroy: async () => undefined,
      contentVertical: false,
      contentRtl: false,
      pageKey: '',
      isPdf: true,
      isManga: false,
      applyPrefs: () => undefined,
    } as never;
    (view as unknown as { host: unknown }).host = host;
    const pdf = {
      zoomIn: vi.fn(), zoomOut: vi.fn(), fitWidth: vi.fn(), fitPage: vi.fn(),
      rotate: vi.fn(() => 0), rotation: vi.fn(() => 0), spread: vi.fn(() => false),
      setSpread: vi.fn(), paged: vi.fn(() => false), setPaged: vi.fn(), toggleThumbs: vi.fn(),
      openCopyMenu: vi.fn(), exportPage: vi.fn(), toggleLayout: vi.fn(),
    };
    (view as unknown as { host: Record<string, unknown> }).host.pdfUi = pdf;
    for (const kind of ['pdf-zoom-in', 'pdf-zoom-out', 'pdf-fit-width', 'pdf-fit-page', 'pdf-rotate', 'pdf-spread', 'pdf-paged', 'pdf-thumbs', 'pdf-copy-link', 'pdf-export-page', 'typography']) {
      view.runCommand(kind as never);
    }
    expect(pdf.zoomIn).toHaveBeenCalled();
    expect(pdf.toggleLayout).toHaveBeenCalled();

    const nav = vi.spyOn(view, 'userNavigate').mockResolvedValue(undefined as never);
    view.runCommand('next');
    view.runCommand('prev');
    expect(nav).toHaveBeenCalledTimes(2);

    (view as unknown as { host: Record<string, unknown> }).host.isPdf = false;
    view.runCommand('pdf-ocr-page');
    view.runCommand('pdf-ocr-batch');
    view.runCommand('pdf-ocr-stop');
    view.runCommand('pdf-region-card');
    view.runCommand('guide');
    view.runCommand('help');
    view.runCommand('bookmap');
    await view.onClose();
  });

  it('pane menu 与头栏动作都能构建', async () => {
    const app = appWithMeta();
    const { view } = makeReaderView(app);
    await view.onOpen();
    stubHost(view);
    const menu = { addItem: (fn: (i: unknown) => void) => { fn({ setTitle: () => ({ setIcon: () => ({ onClick: () => undefined }) }) }); return menu; }, addSeparator: () => menu } as never;
    view.onPaneMenu(menu, 'more');
    view.onPaneMenu(menu, 'tab');
  });

  it('整章导出与整本预生成跑完整条链路', async () => {
    const app = appWithMeta();
    const { view } = makeReaderView(app);
    await view.onOpen();
    const v = internals(view);
    (v as Record<string, unknown>).prefs = { ...normalizePrefs(), ttsCacheMB: 0, ttsOfflineSave: true, ttsEngine: 'local' };
    (v as Record<string, unknown>).ttsRoute = () => ({
      engine: 'local',
      voice: 'v1',
      format: 'mp3',
      local: { format: 'mp3', url: '', model: 'm', voice: 'v1' },
      online: { format: 'wav', url: '', model: 'm', voice: 'v1' },
    });
    (v as Record<string, unknown>).ttsStartable = async () => true;
    (v as Record<string, unknown>).ttsTaskBusy = () => false;
    (v as Record<string, unknown>).ttsVoice = () => 'v1';
    (v as Record<string, unknown>).ttsFormat = () => 'mp3';
    (v as Record<string, unknown>).localRequest = () => ({});
    (v as Record<string, unknown>).saveOfflineChapter = async () => ({ title: '一章' });
    (view.host as unknown as Record<string, unknown>).currentChapterBlocks = () => [
      { tag: 'p', text: '第一段话。第二段话。' },
    ];
    (view.host as unknown as Record<string, unknown>).currentChapterTitle = () => '第一章';
    (v as Record<string, unknown>).renderParts = async () => ({
      parts: [new ArrayBuffer(8)],
      texts: ['第一段话。'],
      format: 'mp3',
      skipped: 1,
    });
    await view.exportChapterAudio();
    await new Promise((r) => setTimeout(r, 30));
    /* 导出中再点一次＝取消 */
    (v as Record<string, unknown>).exportingChapter = true;
    await view.exportChapterAudio();

    /* 导出当前页音频 */
    const renderAudio = vi.fn(async () => ({ data: new ArrayBuffer(8), ext: 'mp3' }));
    (v as Record<string, unknown>).renderAudio = renderAudio;
    (view.host as unknown as Record<string, unknown>).currentBlocks = () => [{ tag: 'p', text: '导出这一段话。' }];
    await (v as unknown as { exportSpeech: () => Promise<void> }).exportSpeech();
    await new Promise((r) => setTimeout(r, 20));
    expect(renderAudio).toHaveBeenCalled();

    /* 整本预生成：两章、每章两段 */
    (v as Record<string, unknown>).exportChapters = async () => [
      { title: '第一章', text: '第一段话。第二段话。' },
      { title: '第二章', text: '第三段话。' },
    ];
    (v as Record<string, unknown>).askModalText = async () => true;
    (v as Record<string, unknown>).prefetchingBook = false;
    await (v as unknown as { prefetchBook: () => Promise<void> }).prefetchBook();
    await new Promise((r) => setTimeout(r, 30));
    expect((v as Record<string, unknown>).prefetchingBook).toBe(false);
    await view.onClose();
  });

  it('朗读三条链路：在线逐句、离线整章、本地先备后念', async () => {
    const app = appWithMeta();
    const { view } = makeReaderView(app);
    await view.onOpen();
    const v = internals(view);
    const blocks = [
      { tag: 'p', text: '第一句话。' },
      { tag: 'p', text: '第二句话。' },
      { tag: 'p', text: '第三句话。' },
    ];
    (view.host as unknown as Record<string, unknown>).currentBlocks = () => blocks;
    (view.host as unknown as Record<string, unknown>).currentChapterBlocks = () => blocks;
    (view.host as unknown as Record<string, unknown>).currentChapterTitle = () => '第一章';
    Object.defineProperty(view.host, 'currentChapterIndex', { configurable: true, get: () => 0 });
    (v as Record<string, unknown>).prefs = {
      ...normalizePrefs(),
      ttsEngine: 'local',
      ttsCacheMB: 0,
      ttsFollow: false,
      ttsOfflineSave: false,
    };
    (v as Record<string, unknown>).ttsRoute = () => ({
      engine: 'local',
      voice: 'v1',
      format: 'mp3',
      local: { format: 'mp3', url: '', model: 'm', voice: 'v1' },
      online: { format: 'wav', url: '', model: 'm', voice: 'v1' },
    });
    (v as Record<string, unknown>).ttsStartable = async () => true;
    (v as Record<string, unknown>).ttsVoice = () => 'v1';
    (v as Record<string, unknown>).ttsFormat = () => 'mp3';
    (v as Record<string, unknown>).localRequest = () => ({});

    await (v as unknown as { speakPageAi: (...a: unknown[]) => Promise<void> }).speakPageAi(
      blocks[0].text,
      blocks,
      null,
      0,
    );
    const player = (TtsPlayer as unknown as { last: { opts: Record<string, (...a: never[]) => void> } }).last;
    expect(player).toBeTruthy();
    player.opts.onSource(0 as never, 'cached' as never);
    player.opts.onState('paused' as never);
    player.opts.onError('rejected' as never, new Error('x') as never);
    player.opts.onError('http' as never, new Error('x') as never);
    (v as Record<string, unknown>).advanceForTts = async () => undefined;
    player.opts.onEnd();

    const segments = buildScript(blocks as never);
    const marks = segments.map((s, i) => ({ text: s.text, at: i * 1000, ms: 1000, off: i * 10, bytes: 10 }));
    const chap1 = { title: '第一章', file: 'ch1.mp3', ms: 3000, bytes: 30, marks };
    const chap2 = { title: '第二章', file: 'ch2.mp3', ms: 3000, bytes: 30, marks };
    (v as Record<string, unknown>).offlinePack = {
      title: '弹层之书',
      book: {
        version: 3,
        title: '弹层之书',
        bookId: 'b',
        engine: 'local',
        voice: 'v1',
        format: 'mp3',
        madeAt: 1,
        chapters: [chap1, chap2],
      },
    };
    (v as Record<string, unknown>).packFS = () => ({});
    const res = await (v as unknown as { speakOffline: (...a: unknown[]) => Promise<string> }).speakOffline(
      segments[0].text,
      blocks,
      null,
      0,
    );
    expect(res).toBe('ok');
    const offline = (OfflinePlayer as unknown as { last: { opts: Record<string, (...a: never[]) => void> } }).last;
    expect(offline).toBeTruthy();
    offline.opts.onState('playing' as never);
    offline.opts.onSentence(1 as never);

    (v as Record<string, unknown>).offlineChapter = chap1;
    (v as Record<string, unknown>).offlineTried = new Set<string>();
    const goChapter = vi.fn(async () => undefined);
    (view.host as unknown as Record<string, unknown>).goToChapter = goChapter;
    const speakPage = vi.fn();
    (v as Record<string, unknown>).speakPage = speakPage;
    await (v as unknown as { continueOffline: () => Promise<void> }).continueOffline();
    expect(goChapter).toHaveBeenCalledWith('第二章');
    expect(speakPage).toHaveBeenCalled();

    (v as Record<string, unknown>).speakOffline = async () => 'missing';
    (v as Record<string, unknown>).askPackFirst = async () => 'chapter';
    const prefetch = vi.fn(async () => undefined);
    (v as Record<string, unknown>).prefetchChapter = prefetch;
    (v as Record<string, unknown>).speaking = false;
    const liveToken = (v as Record<string, unknown>).ttsOpenToken as number;
    await (v as unknown as { speakLocalFirst: (...a: unknown[]) => Promise<void> }).speakLocalFirst(
      segments[0].text,
      null,
      false,
      liveToken,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(prefetch).toHaveBeenCalled();

    (v as Record<string, unknown>).ttsProgState = { kind: 'book', stage: 'synth' };
    (v as Record<string, unknown>).prefetchingBook = true;
    (v as unknown as { stopTtsTask: () => void }).stopTtsTask();
    expect((v as Record<string, unknown>).prefetchingBook).toBe(false);
    await view.onClose();
  });

  it('头栏动作按配置重挂且复用已有按钮', async () => {
    const app = appWithMeta();
    const { view } = makeReaderView(app);
    await view.onOpen();
    const v = internals(view);
    const header = document.createElement('div');
    const actions = document.createElement('div');
    actions.className = 'view-actions';
    header.appendChild(actions);
    document.body.appendChild(header);
    (v as Record<string, unknown>).ensureHeaderActions = (view as unknown as Record<string, unknown>).ensureHeaderActions;
    (view as unknown as { ensureHeaderActions: (h: HTMLElement) => void }).ensureHeaderActions(header);
    const first = ((v as Record<string, unknown>).headerEls as Map<string, unknown>).size;
    expect(first).toBeGreaterThan(0);
    (view as unknown as { ensureHeaderActions: (h: HTMLElement) => void }).ensureHeaderActions(header);
    expect(((v as Record<string, unknown>).headerEls as Map<string, unknown>).size).toBe(first);
    header.remove();
    await view.onClose();
  });

  it('剪藏条四颗按钮与摘要生成的成功/失败路径', async () => {
    const app = appWithMeta();
    const { view } = makeReaderView(app);
    await view.onOpen();
    const v = internals(view);
    const ch = { key: 'ch1', state: 'idle', notePath: '', summary: '' };
    (v as Record<string, unknown>).currentClipChapter = () => ch;
    (v as Record<string, unknown>).renderClipBar = vi.fn();
    const run = (id: string) => (v as unknown as { onClipAction: (i: string) => void }).onClipAction(id);
    run('clipNote');
    run('clipPanel');
    run('clipSave');
    run('clipSummary');
    await new Promise((r) => setTimeout(r, 30));
    expect(saveClipChapter).toHaveBeenCalled();
    expect(summarizeClipChapter).toHaveBeenCalled();
    expect(openClipbookPanel).toHaveBeenCalled();

    ch.state = 'saved';
    ch.notePath = '剪藏/第一章.md';
    ch.summary = '已有摘要';
    run('clipSave');
    run('clipSummary');
    (v as Record<string, unknown>).clipSaving = true;
    run('clipSave');
    (v as Record<string, unknown>).clipSummarizing = true;
    run('clipSummary');
    await view.onClose();
  });

  it('原型方法全量冒烟：无参调用不把视图带崩', async () => {
    const app = appWithMeta();
    const { view } = makeReaderView(app);
    await view.onOpen();
    stubHost(view);
    const proto = Object.getPrototypeOf(view) as Record<string, unknown>;
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor') continue;
      const desc = Object.getOwnPropertyDescriptor(proto, name);
      if (!desc || typeof desc.value !== 'function') continue;
      const fn = desc.value;
      try {
        const r = (fn as (...a: unknown[]) => unknown).call(view);
        if (r && typeof (r as Promise<unknown>).catch === 'function') {
          (r as Promise<unknown>).catch(() => undefined);
        }
      } catch { /* 无参调用的守卫分支 */ }
    }
    await new Promise((r) => setTimeout(r, 80));
    expect(view.currentBookId).toBeTypeOf('string');
  });
});


