import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatchAction } from '../src/shell/actions';
import { DEFAULT_SHELL_STATE, getState, setState } from '../src/shell/state';
import { setShellSource, type ShellSource } from '../src/shell/source';
import { RT } from '../src/shell/runtime';
import { DEFAULT_SETTINGS } from '../src/data/settings';
import { FakeAdapter } from './helpers/fake-adapter';
import { makeApp, makeStore, testBook } from './helpers/plugin-harness';

/* 书摘「存笔记」要过 export 能力门；这里只测写什么，不测卖什么 */
vi.mock('../src/data/entitlement', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/entitlement')>();
  return { ...actual, can: () => true };
});

afterEach(() => {
  setShellSource(null);
  setState({ ...DEFAULT_SHELL_STATE });
  RT.body.hits = [];
  RT.body.running = false;
  RT.body.seq += 1;
});

function el(): HTMLElement {
  return { dataset: {} } as unknown as HTMLElement;
}

function installSource(opts: {
  app?: unknown;
  books?: unknown[];
  openBook?: (book: unknown, cfi?: string) => void;
  clearSelection?: () => void;
}): void {
  setShellSource({
    app: opts.app ?? makeApp(),
    repo: { all: () => opts.books ?? [] },
    store: makeStore(),
    settings: () => ({ ...DEFAULT_SETTINGS, exportDir: '书摘' }),
    openBook: opts.openBook ?? (() => undefined),
    setGoal: () => undefined,
    clearSelection: opts.clearSelection,
  } as unknown as ShellSource);
}

describe('彻底删除 · 归档书（fix/archive-purge）', () => {
  /* 归档书不在书架列表里，但它的详情 / 导出 / 彻底删除都从归档视图发起。
     弹层查书必须能看到归档记录，否则一打开就是「这本书已不在书库」。 */
  it('归档书能打开彻底删除弹层，不显示「这本书已不在书库」', async () => {
    const { overlayHtml } = await import('../src/shell/overlay');
    const archived = testBook('a', '旧版推理');
    archived.archivedAt = Date.now();
    installSource({ books: [archived] });
    setState({ ...DEFAULT_SHELL_STATE, overlay: { kind: 'purgebook', bookId: 'a' } });

    const html = overlayHtml();

    expect(html).toContain('永久删除');
    expect(html).toContain('旧版推理');
    expect(html).not.toContain('这本书已不在书库');
  });
});

describe('正文命中跳转（fix/search-body）', () => {
  it('按 data-book 找到那本书并带 cfi 打开，不再只认当前书', () => {
    const opened: Array<[string, string | undefined]> = [];
    installSource({
      books: [testBook('b1', '书一'), testBook('b2', '书二')],
      openBook: (book, cfi) => opened.push([(book as { id: string }).id, cfi]),
    });
    setState({ ...DEFAULT_SHELL_STATE, bookId: 'b1' });
    const hit = { dataset: { cfi: 'epubcfi(/6/4)', book: 'b2' } } as unknown as HTMLElement;

    dispatchAction('hittotext', hit);

    expect(opened).toEqual([['b2', 'epubcfi(/6/4)']]);
  });

  it('清空按钮把搜索词与正文现场一起收干净', () => {
    setState({ ...DEFAULT_SHELL_STATE, searchKw: '文明' });
    RT.body.hits = [{ bookId: 'b1', bookTitle: '书', cfi: 'c1', chapterLabel: '', excerpt: '文明' }];
    RT.body.running = true;

    dispatchAction('searchclear', el());

    expect(getState().searchKw).toBe('');
    expect(RT.body.hits).toEqual([]);
    expect(RT.body.running).toBe(false);
  });
});

describe('书摘卡「划线」（原存笔记，2026-12-14）', () => {
  it('点划线只落一条标注，不再写导出文件', () => {
    const book = testBook('b1', '书');
    const adapter = new FakeAdapter();
    installSource({ app: { vault: { adapter } }, books: [book] });
    setState({
      ...DEFAULT_SHELL_STATE,
      bookId: 'b1',
      overlay: { kind: 'quote', text: '当前引文', chapterTitle: '第二章', cfiRange: 'c1' },
    });

    dispatchAction('quotemark', el());

    const notes = (book as { notes: { highlights: Array<{ text: string; comment?: string }> } }).notes;
    expect(notes.highlights).toHaveLength(1);
    expect(notes.highlights[0].text).toBe('当前引文');
    expect(notes.highlights[0].comment).toBeUndefined();
    /* 旧的存笔记会把这条追加进「书摘/书.md」；改成划线后一个文件都不写 */
    expect(adapter.files.size).toBe(0);
  });

  it('落线后收掉正文选区，与划词条上的划线一致', () => {
    const book = testBook('b1', '书');
    const clearSelection = vi.fn();
    installSource({ books: [book], clearSelection });
    setState({
      ...DEFAULT_SHELL_STATE,
      bookId: 'b1',
      overlay: { kind: 'quote', text: '当前引文', chapterTitle: '第二章', cfiRange: 'c1' },
    });

    dispatchAction('quotemark', el());

    expect(clearSelection).toHaveBeenCalledTimes(1);
  });
});

describe('编辑书籍信息的返回目标（R17）', () => {
  it('从详情点编辑进来的，点「取消」回详情，不是掉回书架', () => {
    installSource({ books: [testBook('b1', '书')] });
    setState({
      ...DEFAULT_SHELL_STATE,
      overlay: { kind: 'editmeta', bookId: 'b1', back: { kind: 'detail', bookId: 'b1' } },
    });

    dispatchAction('close', el());

    expect(getState().overlay?.kind).toBe('detail');
  });

  it('书卡右键进编辑（没有返回目标）的，取消后直接关', () => {
    installSource({ books: [testBook('b1', '书')] });
    setState({ ...DEFAULT_SHELL_STATE, overlay: { kind: 'editmeta', bookId: 'b1' } });

    dispatchAction('close', el());

    expect(getState().overlay).toBeNull();
  });
});
