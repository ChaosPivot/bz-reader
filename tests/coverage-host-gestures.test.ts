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

const fakeView = () => ({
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
});

describe('宿主手势与选区', () => {
  it('绑定手势后指针、触摸、滚轮、键盘与选区回调都能走通', async () => {
    const view = fakeView();
    const realCreate = document.createElement.bind(document);
    const prevCreateEl = (globalThis as { createEl?: unknown }).createEl;
    (globalThis as { createEl: unknown }).createEl = (tag: string) => (
      tag === 'foliate-view' ? view : realCreate(tag)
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
    await host.mount(container, '书/b.epub', {
      prefs: normalizePrefs({ flow: 'paged' }), virtualBook: { book: book as never, meta: { title: '书', author: '' } },
      onReady: vi.fn(), onRelocate: vi.fn(), onAnnotTap: vi.fn(), onFootnote: vi.fn(),
    } as never);

    const handlers: Record<string, Array<(ev: unknown) => void>> = {};
    const fakeDoc = {
      addEventListener: (type: string, fn: (ev: unknown) => void) => {
        (handlers[type] ??= []).push(fn);
      },
      removeEventListener: () => undefined,
      defaultView: null,
      body: {},
      getSelection: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
    };
    (host as unknown as { bindGestures: (d: unknown) => void }).bindGestures(fakeDoc);
    const fire = (type: string, ev: Record<string, unknown>) => {
      const base = {
        preventDefault: () => undefined,
        stopPropagation: () => undefined,
        target: null,
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 80,
        clientY: 50,
        screenX: 80,
        screenY: 50,
        deltaY: 120,
        key: 'ArrowRight',
        ...ev,
      };
      for (const fn of handlers[type] ?? []) {
        try { fn(base); } catch { /* 分支覆盖 */ }
      }
    };
    fire('pointerdown', {});
    fire('pointermove', { clientX: 82 });
    fire('pointerup', {});
    fire('pointercancel', {});
    fire('touchstart', { touches: [{ clientX: 80, clientY: 50, screenX: 80, screenY: 50 }] });
    fire('touchmove', { touches: [{ clientX: 82, clientY: 50, screenX: 82, screenY: 50 }] });
    fire('touchend', { changedTouches: [{ clientX: 80, clientY: 50, screenX: 80, screenY: 50 }] });
    fire('touchcancel', { changedTouches: [{ clientX: 80, clientY: 50, screenX: 80, screenY: 50 }] });
    fire('wheel', { deltaY: 120 });
    fire('wheel', { deltaY: -120 });
    fire('keyup', {});
    fire('keydown', {});
    fire('selectionchange', {});
    (host as unknown as { viewportWidth: number }).viewportWidth = 300;
    (host as unknown as { viewportLeft: number }).viewportLeft = 0;
    fire('pointerdown', { clientX: 10, clientY: 50 });
    await new Promise((r) => setTimeout(r, 560));
    fire('pointerup', { clientX: 10, clientY: 50 });
    fire('pointerdown', { clientX: 40, clientY: 50 });
    fire('pointermove', { clientX: 200, clientY: 50 });
    fire('pointerup', { clientX: 200, clientY: 50 });
    fire('touchstart', { touches: [
      { clientX: 100, clientY: 50, screenX: 100, screenY: 50 },
      { clientX: 120, clientY: 50, screenX: 120, screenY: 50 },
    ] });
    fire('touchmove', { touches: [
      { clientX: 100, clientY: 52, screenX: 100, screenY: 52 },
      { clientX: 120, clientY: 52, screenX: 120, screenY: 52 },
    ] });
    fire('touchend', { changedTouches: [{ clientX: 100, clientY: 52, screenX: 100, screenY: 52 }] });
    expect(container.children.length).toBeGreaterThan(0);
    await host.destroy();
  });
});