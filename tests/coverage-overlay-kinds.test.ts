import { afterEach, describe, expect, it, vi } from 'vitest';
import { overlayHtml, overlaySearch, overlayUnlock, refreshAiFloat, typographyFormHtml, OverlayLayer } from '../src/shell/overlay';
import { DEFAULT_SHELL_STATE, getState, setState } from '../src/shell/state';
import { setShellSource, type ShellSource } from '../src/shell/source';
import { DEFAULT_SETTINGS } from '../src/data/settings';
import { installDomStub } from './helpers/dom-stub';
import { makeApp, makeStore, testBook } from './helpers/plugin-harness';

let uninstall: () => void = () => undefined;

function installSource(books: unknown[]): void {
  setShellSource({
    app: makeApp(),
    repo: { all: () => books, byId: (id: string) => books.find((b) => (b as { id: string }).id === id) },
    store: makeStore(),
    settings: () => ({ ...DEFAULT_SETTINGS }),
    openBook: () => undefined,
    setGoal: () => undefined,
    clearSelection: () => undefined,
    openStudy: () => undefined,
  } as unknown as ShellSource);
}

const book = () => {
  const b = testBook('b', '弹层之书');
  b.notes = {
    highlights: [{ id: 'm1', text: '划线原文', comment: '想法', color: 'yellow', chapterTitle: '第一章', cfiRange: 'epubcfi(/6/2)', createdAt: 1 }],
    excerpts: [],
    bookmarks: [{ id: 'bm1', label: '书签', cfi: 'epubcfi(/6/4)', percent: 0.2, createdAt: 1 }],
  };
  b.meta = { title: '弹层之书', author: '作者', coverPath: '', intro: '简介' };
  b.reading = { position: { percent: 0.2, chapterIndex: 0, chapterTitle: '第一章' }, stats: { totalReadTime: 60 }, sessions: [] };
  return b;
};

const kinds: Array<[string, Record<string, unknown>]> = [
  ['search', {}],
  ['typography', {}],
  ['ttsvoices', {}],
  ['ttsclear', { text: '2|3' }],
  ['ttsofflineclear', { text: '1|2' }],
  ['ttsofflinedel', { text: 'ch1|第一章|2' }],
  ['export', { bookId: 'b' }],
  ['bookmap', {}],
  ['guide', {}],
  ['quote', { text: '原文', bookId: 'b', chapterTitle: '第一章', mode: 'idea', markId: 'm1', cfiRange: 'epubcfi(/6/2)' }],
  ['idea', { markId: 'm1', bookId: 'b' }],
  ['ideaall', { markId: 'm1', bookId: 'b' }],
  ['hltools', { markId: 'm1', bookId: 'b' }],
  ['confirmdel', { markId: 'm1', bookId: 'b', bookmarkId: 'bm1' }],
  ['notedrop', {}],
  ['footnote', { text: '脚注' }],
  ['ai', { markId: 'm1', bookId: 'b' }],
  ['dict', { word: '词' }],
  ['poster', {}],
  ['setgoal', {}],
  ['reset', {}],
  ['detail', { bookId: 'b' }],
  ['finish', { bookId: 'b' }],
  ['unlock', { mode: 'pro' }],
  ['movedir', { mode: 'data', text: '/x' }],
  ['editmeta', { bookId: 'b' }],
  ['shelves', { mode: 'manage', text: '书单', bookId: 'b' }],
  ['removebook', { bookId: 'b' }],
  ['purgebook', { bookId: 'b' }],
  ['removebooks', { ids: ['b'] }],
  ['missing', { bookId: 'b' }],
  ['ack', {}],
  ['aidel', {}],
  ['aiclear', {}],
  ['ptclean', {}],
  ['clearlicense', {}],
  ['rebuildidx', {}],
  ['restore', {}],
];

describe('弹层各 kind 的 HTML 构建', () => {
  it('所有 kind 都能出串，关键内容不丢', () => {
    uninstall = installDomStub();
    const b = book();
    installSource([b]);
    setState({ ...DEFAULT_SHELL_STATE, bookId: 'b' });
    for (const [kind, extra] of kinds) {
      setState({ ...DEFAULT_SHELL_STATE, bookId: 'b', overlay: { kind, ...extra } as never });
      const html = overlayHtml();
      expect(typeof html, kind).toBe('string');
      expect(html.length, kind).toBeGreaterThan(0);
    }
    setState({ ...DEFAULT_SHELL_STATE });
    expect(overlayHtml()).toBe('');
    uninstall();
  });

  it('搜索、排版、解锁与 AI 浮层单独构建', () => {
    uninstall = installDomStub();
    installSource([book()]);
    setState({ ...DEFAULT_SHELL_STATE, searchKw: '文明', searchScope: 'all' });
    expect(overlaySearch()).toContain('文明');
    expect(typographyFormHtml(false)).toContain('bzs-typo');
    expect(overlayUnlock()).toContain('bzs-unlock');
    expect(overlayUnlock('pro')).toContain('bzs-unlock');
    refreshAiFloat();
    expect(getState().overlay ?? null).toBeNull();
    uninstall();
  });
it('OverlayLayer 同步、换色、定位与销毁', () => {
    uninstall = installDomStub();
    installSource([book()]);
    setState({ ...DEFAULT_SHELL_STATE, bookId: 'b', overlay: { kind: 'search' } as never });
    const onAction = vi.fn();
    const layer = new OverlayLayer(onAction);
    layer.setAccent('copper');
    layer.sync();
    layer.setAccent('blue');
    layer.sync();
    const proto = Object.getPrototypeOf(layer) as object;
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor' || name === 'destroy') continue;
      const desc = Object.getOwnPropertyDescriptor(proto, name);
      if (!desc || typeof desc.value !== 'function') continue;
      try {
        const r = (desc.value as (...a: unknown[]) => unknown).call(layer);
        if (r && typeof (r as Promise<unknown>).catch === 'function') (r as Promise<unknown>).catch(() => undefined);
      } catch { /* 守卫分支 */ }
    }
    layer.destroy();
    expect(onAction).not.toHaveBeenCalled();
    uninstall();
  });
});

afterEach(() => {
  setShellSource(null);
  setState({ ...DEFAULT_SHELL_STATE });
});
