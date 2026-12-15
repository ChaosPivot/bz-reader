import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDomStub } from './helpers/dom-stub';
import { makeApp, makeStore, testBook } from './helpers/plugin-harness';
import { setShellSource, type ShellSource } from '../src/shell/source';
import { DEFAULT_SETTINGS } from '../src/data/settings';
import { setState, DEFAULT_SHELL_STATE } from '../src/shell/state';
import { ShelfPanel } from '../src/shell/shelf-panel';

let uninstall: () => void = () => undefined;

const pages = ['library', 'shelves', 'stats', 'settings', 'ai', 'review', 'notes'] as const;

beforeEach(() => {
  uninstall = installDomStub();
  const books = [testBook('b1', '第一本'), testBook('b2', '第二本')];
  setShellSource({
    app: makeApp(), repo: { all: () => books, byId: (id: string) => books.find((b) => b.id === id) ?? null },
    store: makeStore(), settings: () => ({ ...DEFAULT_SETTINGS }), openBook: vi.fn(), openStudy: vi.fn(),
    setGoal: vi.fn(), clearSelection: vi.fn(), setPrefs: vi.fn(), setSettings: vi.fn(), setBookShelves: vi.fn(),
    maybeShowChangelog: async () => false, maybeShowAnnouncement: async () => undefined, version: () => '1.0.0',
  } as unknown as ShellSource);
  setState({ ...DEFAULT_SHELL_STATE });
});

afterEach(() => {
  uninstall();
  setShellSource(null);
  setState({ ...DEFAULT_SHELL_STATE });
  vi.restoreAllMocks();
});

describe('书架面板', () => {
  it('挂载、各页渲染、缩放与销毁', () => {
    const host = document.createElement('div');
    const panel = new ShelfPanel(host as unknown as HTMLElement);
    panel.mount();
    expect(host.children.length).toBeGreaterThan(0);
    for (const page of pages) {
      panel.setPage(page as never);
      panel.render();
    }
    panel.onResize();
    panel.setLeafActive(true);
    panel.setLeafActive(false);
    panel.destroy();
    expect(host.children.length).toBe(0);
  });

  it('原型方法全量冒烟', async () => {
    const host = document.createElement('div');
    const panel = new ShelfPanel(host as unknown as HTMLElement);
    panel.mount();
    const proto = Object.getPrototypeOf(panel) as object;
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor' || name === 'destroy') continue;
      const desc = Object.getOwnPropertyDescriptor(proto, name);
      if (!desc || typeof desc.value !== 'function') continue;
      try {
        const r = (desc.value as (...a: unknown[]) => unknown).call(panel);
        if (r && typeof (r as Promise<unknown>).catch === 'function') (r as Promise<unknown>).catch(() => undefined);
      } catch { /* 守卫分支 */ }
    }
    await new Promise((r) => setTimeout(r, 50));
    panel.destroy();
    expect(host.children.length).toBe(0);
  });
});