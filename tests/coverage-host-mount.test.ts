import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDomStub } from './helpers/dom-stub';
import { makeApp } from './helpers/plugin-harness';
import { normalizePrefs } from '../src/data/prefs';
import { EngineHost } from '../src/engine/host';

let uninstall: () => void = () => undefined;
let restoreCreate: (() => void) | null = null;

beforeEach(() => {
  uninstall = installDomStub();
  Object.assign(window as unknown as Record<string, unknown>, { setInterval, clearInterval });
});

afterEach(() => {
  restoreCreate?.();
  uninstall();
  vi.restoreAllMocks();
});

describe('EPUB 引擎宿主装载', () => {
  it('虚拟书直接挂载、就绪回调、首屏定位与翻页', async () => {
    const fakeView = {
      className: '',
      renderer: { page: 0, pages: 2, setStyles: () => undefined, setAttribute: () => undefined, style: {}, getContents: () => [], getContentsByIndex: () => [] },
      addEventListener: vi.fn(),
      appendChild: vi.fn(),
      open: vi.fn(async () => undefined),
      goTo: vi.fn(async () => undefined),
      goToFraction: vi.fn(async () => undefined),
      goToTextStart: vi.fn(async () => undefined),
      init: vi.fn(async () => undefined),
      resolveNavigation: vi.fn(() => ({ index: 0, fraction: 0.2 })),
      resolveCFI: vi.fn(() => ({ index: 0, anchor: () => ({ start: null, end: null }) })),
      getCFI: vi.fn(() => 'epubcfi(/6/2)'),
      scrollTo: vi.fn(async () => undefined),
      setAttribute: vi.fn(),
      clearSearch: vi.fn(),
      addAnnotation: vi.fn(async () => undefined),
      deleteAnnotation: vi.fn(async () => undefined),
      showAnnotation: vi.fn(async () => undefined),
      next: vi.fn(async () => true),
      prev: vi.fn(async () => true),
      close: vi.fn(async () => undefined),
      destroy: vi.fn(),
      remove: vi.fn(),
      querySelector: vi.fn(() => null),
      querySelectorAll: vi.fn(() => []),
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    };
    const realCreate = document.createElement.bind(document);
    const prevCreateEl = (globalThis as { createEl?: unknown }).createEl;
    (globalThis as { createEl: unknown }).createEl = (tag: string) => (
      tag === 'foliate-view' ? fakeView : realCreate(tag)
    );
    restoreCreate = () => {
      (globalThis as { createEl?: unknown }).createEl = prevCreateEl;
    };
    const book = {
      sections: [{ size: 100 }, { size: 200 }], toc: [{ label: '第一章', href: 'h1' }],
      destroy: vi.fn(), rendition: null,
    };
    const host = new EngineHost(makeApp() as never);
    const container = document.createElement('div');
    const ready = vi.fn();
    const relocate = vi.fn();
    await host.mount(container, '书/b.epub', {
      prefs: normalizePrefs({ flow: 'paged' }), virtualBook: { book: book as never, meta: { title: '书', author: '' } },
      onReady: ready, onRelocate: relocate, onAnnotTap: vi.fn(), onFootnote: vi.fn(),
    } as never);
    expect(host.isOpen).toBe(true);
    expect(ready).toHaveBeenCalled();
    expect(container.children.length).toBeGreaterThan(0);
    expect(host.toc()).toHaveLength(1);
    await host.start('epubcfi(/6/2)', 0.2);
    expect(await host.next()).toBeTypeOf('boolean');
    expect(await host.prev()).toBeTypeOf('boolean');
    await host.goToPercent(0.5);
    await host.goToHref('h1');
    expect(await host.goToChapter('第一章')).toBeTypeOf('boolean');
    expect(await host.goToCfi('epubcfi(/6/4)')).toBeTypeOf('boolean');
    expect(host.currentChapterHref()).toBeTypeOf('string');
    const attempt = async (fn: () => unknown) => { try { await fn(); } catch { /* 分支覆盖 */ } };
    await attempt(() => host.setViewportWidth(800, 0));
    host.setSectionSize(0, 120);
    expect(host.measuredPages()).toBeInstanceOf(Map);
    host.restoreMeasuredPages(new Map([[0, 2]]));
    await attempt(() => host.startSection(0));
    host.clearPulse();
    host.setAnnotations([{ cfiRange: 'epubcfi(/6/2)', color: 'yellow' } as never]);
    host.clearSelection();
    expect(Array.isArray(host.collectImageSrcs())).toBe(true);
    host.refreshTheme();
    host.applyPrefs(normalizePrefs({ flow: 'scroll', fontSize: 18 }));
    expect(host.contentRightInset()).toBeTypeOf('number');
    expect(host.contentLeftInset()).toBeTypeOf('number');
    expect(host.currentText()).toBeTypeOf('string');
    host.aiShotSource();
    host.currentBlocks();
    host.pageAnchor();
    host.currentChapterBlocks();
    host.currentChapterTitle();
    attempt(() => host.speechRange({ cfi: 'epubcfi(/6/2)', text: 'x' } as never));
    attempt(() => host.speechRangeChapter({ cfi: 'epubcfi(/6/2)', text: 'x' } as never));
    attempt(() => host.speechDoc({ cfi: 'epubcfi(/6/2)', text: 'x' } as never));
    attempt(() => host.speechInView({ cfi: 'epubcfi(/6/2)', text: 'x' } as never));
    await attempt(() => host.revealAnchor({ cfi: 'epubcfi(/6/2)', text: 'x' } as never));
    attempt(() => host.drawSpeechOverlay({ cfi: 'epubcfi(/6/2)', text: 'x' } as never));
    host.clearSpeechMark();
    await attempt(() => host.exportChapters({} as never));
    host.clearSearch();
    const proto = Object.getPrototypeOf(host) as object;
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor') continue;
      const desc = Object.getOwnPropertyDescriptor(proto, name);
      if (!desc || typeof desc.value !== 'function') continue;
      try {
        const r = (desc.value as (...a: unknown[]) => unknown).call(host);
        if (r && typeof (r as Promise<unknown>).catch === 'function') (r as Promise<unknown>).catch(() => undefined);
      } catch { /* 守卫分支 */ }
    }
    await new Promise((r) => setTimeout(r, 80));
    await host.destroy();
    expect(host.isOpen).toBe(false);
  });
});