import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDomStub } from './helpers/dom-stub';
import { makeApp, makeReaderView, testBook } from './helpers/plugin-harness';
import { setState, DEFAULT_SHELL_STATE } from '../src/shell/state';
import type { ReaderView } from '../src/view/reader-view';

vi.mock('../src/data/entitlement', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/entitlement')>();
  return { ...actual, can: () => true };
});

let uninstall: () => void = () => undefined;

beforeEach(() => {
  uninstall = installDomStub();
  (window as unknown as { fetch: unknown }).fetch = async () => ({ text: async () => '', blob: async () => new Blob() });
  Object.assign(window as unknown as Record<string, unknown>, { setInterval, clearInterval });
  setState({ ...DEFAULT_SHELL_STATE });
});

afterEach(() => {
  uninstall();
  vi.restoreAllMocks();
});

const vOf = (view: ReaderView) => view as unknown as Record<string, unknown>;

describe('PDF 扫描页识别界面', () => {
  it('单页 / 批量 / 整本、控制条与菜单都能走', async () => {
    const app = makeApp();
    (app as unknown as { metadataCache: unknown }).metadataCache = { on: () => ({ unsubscribe: () => undefined }) };
    const book = testBook('b', '扫描之书');
    book.fileRef = { vaultPath: '书/b.pdf', format: 'pdf', size: 1 };
    const { view, api } = makeReaderView(app, 'b');
    (api.repo as unknown as { byId: () => unknown }).byId = () => book;
    const ocr = {
      getState: () => ({ running: false, failed: [2], done: 1, total: 3, current: 1 }),
      recognized: () => new Set([1]),
      recognize: vi.fn(async () => true),
      recognizeBatch: vi.fn(async () => true),
      runPage: vi.fn(async () => true),
      runPages: vi.fn(async () => true),
      retryFailed: vi.fn(async () => true),
      cancel: vi.fn(),
      load: vi.fn(async () => undefined),
      reset: vi.fn(),
    };
    vOf(view).ocr = ocr;
    const ui = {
      of: () => null,
      stats: () => ({ done: 1, total: 3 }),
      apply: () => undefined,
      applyPage: () => undefined,
      pageText: () => '',
    };
    const host = {
      destroy: async () => undefined, contentVertical: false, contentRtl: false, pageKey: '', isPdf: true, isManga: false,
      isScanned: true, ocrUi: ui,
      applyPrefs: () => undefined, restorePdfView: () => undefined, restoreMangaView: () => undefined,
      setViewportWidth: () => undefined, start: async () => undefined, toc: () => [], currentChapterHref: () => '',
      currentChapterTitle: () => '第1页', currentChapterIndex: 0, currentPageLabel: () => '1', currentPageTotal: () => 3,
      goToChapter: async () => true, goToCfi: async () => true, goToPercent: async () => true, goToHref: async () => true,
      startSection: async () => true, next: async () => true, prev: async () => true, pulseAt: async () => undefined,
      highlightQuery: () => undefined, setAnnotations: () => undefined, refreshTheme: () => undefined, clearSearch: () => undefined,
      clearSelection: () => undefined, currentText: () => '', exportChapters: () => [], search: async () => [],
      mount: async (_s: unknown, _p: string, opts: Record<string, (...a: never[]) => unknown>) => {
        (opts.onReady as (...a: unknown[]) => void)({}, { title: '扫描之书' });
      },
    };
    vOf(view).host = host;
    await view.onOpen();
    const v = vOf(view);
    (v.recognizePageAt as (...a: unknown[]) => void)(1, 'other');
    (v.recognizePageAt as (...a: unknown[]) => void)(1, 'b');
    (v.recognizePage as (...a: unknown[]) => void)(1);
    (v.doRecognizePage as (...a: unknown[]) => void)(2);
    (v.recognizeBatch as () => void)();
    (v.recognizeBook as () => void)();
    (v.retryOcrFailed as () => void)();
    (v.showOcrBar as (...a: unknown[]) => void)({ kind: 'page-failed', page: 2 }, '失败原因');
    (v.renderOcrBar as () => void)();
    expect((v.onOcrBarClick as (...a: unknown[]) => void)({ target: { closest: () => ({ dataset: { act: 'ocrclose' } }) }, preventDefault: () => undefined, stopPropagation: () => undefined })).toBeUndefined();
    (v.showOcrBar as (...a: unknown[]) => void)({ kind: 'batch', done: 1, total: 3, pages: 3, failed: [] });
    (v.onOcrBarClick as (...a: unknown[]) => void)({ target: { closest: () => ({ dataset: { act: 'ocrstop' } }) }, preventDefault: () => undefined, stopPropagation: () => undefined });
    expect(ocr.cancel).toHaveBeenCalled();
    (v.showOcrBar as (...a: unknown[]) => void)({ kind: 'page-failed', page: 2 });
    (v.onOcrBarClick as (...a: unknown[]) => void)({ target: { closest: () => ({ dataset: { act: 'ocrretry' } }) }, preventDefault: () => undefined, stopPropagation: () => undefined });
    (v.openOcrMenu as (...a: unknown[]) => void)();
    (v.hideOcrBar as () => void)();
    await new Promise((done) => setTimeout(done, 20));
    await view.onClose();
  });
});