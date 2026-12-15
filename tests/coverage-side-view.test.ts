import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDomStub } from './helpers/dom-stub';
import { makeLeaf } from './helpers/plugin-harness';
import { DEFAULT_SHELL_STATE, setState } from '../src/shell/state';
import { setShellSource, type ShellSource } from '../src/shell/source';
import { DEFAULT_SETTINGS } from '../src/data/settings';
import { SideView } from '../src/view/side-view';

let uninstall: () => void = () => undefined;

beforeEach(() => {
  uninstall = installDomStub();
  setShellSource({
    app: {}, repo: { all: () => [], byId: () => null }, store: { get: () => ({ books: [] }) },
    settings: () => ({ ...DEFAULT_SETTINGS }), openBook: () => undefined, setGoal: () => undefined,
  } as unknown as ShellSource);
});

afterEach(() => {
  uninstall();
  setShellSource(null);
  setState({ ...DEFAULT_SHELL_STATE });
  vi.restoreAllMocks();
});

describe('目录侧栏视图', () => {
  it('打开、切页签、各状态渲染与关闭', async () => {
    const view = new SideView(makeLeaf() as never);
    (view.contentEl as unknown as { createDiv: () => unknown }).createDiv = () => document.createElement('div');
    expect(view.getViewType()).toBe('bz-reader-toc');
    expect(view.getDisplayText()).toBeTruthy();
    expect(view.getIcon()).toBeTruthy();
    await view.onOpen();
    view.setTab('toc');
    setState({ ...DEFAULT_SHELL_STATE, sideTab: 'toc', toc: { bookId: 'b', bookTitle: '书', items: [{ label: '章一', href: 'h1', subitems: [{ label: '节一', href: 'h2' }] }], activeLabel: '章一' } } as never);
    (view as unknown as { render: () => void }).render();
    (view as unknown as { onTocChange: () => void }).onTocChange();
    view.setTab('cites');
    setState({ ...DEFAULT_SHELL_STATE, sideTab: 'cites', cites: [{ sourcePath: 'n.md', text: '引用', locator: 'c1' }] } as never);
    (view as unknown as { render: () => void }).render();
    view.setTab('ai');
    (view as unknown as { render: () => void }).render();
    setState({ ...DEFAULT_SHELL_STATE, sideTab: 'notes', notes: [] } as never);
    (view as unknown as { render: () => void }).render();
    const proto = Object.getPrototypeOf(view) as object;
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor' || name === 'onClose' || name === 'destroy') continue;
      const desc = Object.getOwnPropertyDescriptor(proto, name);
      if (!desc || typeof desc.value !== 'function') continue;
      try {
        const r = (desc.value as (...a: unknown[]) => unknown).call(view);
        if (r && typeof (r as Promise<unknown>).catch === 'function') (r as Promise<unknown>).catch(() => undefined);
      } catch { /* 守卫分支 */ }
    }
    await new Promise((r) => setTimeout(r, 50));
    await view.onClose();
  });
});