// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', () => ({
  Platform: { isMobile: false, isDesktop: true },
  setIcon: vi.fn(),
}));

const { searchAcrossBooks } = vi.hoisted(() => ({ searchAcrossBooks: vi.fn() }));
vi.mock('../src/engine/cross-search', () => ({ searchAcrossBooks }));
vi.mock('../src/data/prefs', () => ({ pickPrefs: () => ({}) }));
vi.mock('../src/core/ui/modal', () => ({
  uiModal: (opts: { content: HTMLElement; onClose?: () => void }) => {
    const popup = document.createElement('div');
    popup.className = 'bzr-xs-popup';
    popup.appendChild(opts.content);
    document.body.appendChild(popup);
    return {
      popup,
      close: () => {
        opts.onClose?.();
        popup.remove();
      },
    };
  },
}));

import { openCrossSearch } from '../src/ui/cross-search-panel';

const book = { id: 'b1', meta: { title: '书一' } } as never;

type SearchOpts = {
  books: Array<{ meta: { title: string } }>;
  shouldStop: () => boolean;
  onHits: (book: never, hits: Array<{ cfi: string; excerpt: string; chapterLabel?: string }>) => void;
  onBookFail: (book: never) => void;
  onBookDone: () => void;
};

function setup(books = [book]) {
  const onJump = vi.fn();
  openCrossSearch({
    app: {} as never,
    store: { get: () => ({}) } as never,
    books: books as never,
    onJump,
  });
  const root = document.body.querySelector<HTMLElement>('.bzr-xs')!;
  const input = root.querySelector<HTMLInputElement>('input')!;
  const buttons = root.querySelectorAll<HTMLButtonElement>('button');
  return { root, input, go: buttons[0]!, stop: buttons[1]!, onJump };
}

function runSearch(h: ReturnType<typeof setup>, impl: (opts: SearchOpts) => void): SearchOpts {
  let captured: SearchOpts | null = null;
  searchAcrossBooks.mockImplementationOnce(async (opts: SearchOpts) => {
    captured = opts;
    impl(opts);
  });
  h.input.value = '记忆';
  h.go.click();
  return captured!;
}

beforeEach(() => {
  document.body.innerHTML = '';
  searchAcrossBooks.mockReset();
});

describe('跨书全文搜索', () => {
  it('空词不搜；回车开搜并切换忙态', async () => {
    const h = setup();
    h.go.click();
    expect(searchAcrossBooks).not.toHaveBeenCalled();

    const opts = runSearch(h, () => undefined);
    expect(opts).toBeTruthy();
    expect(h.go.disabled).toBe(true);
    expect(h.stop.style.display).toBe('');
    await vi.waitFor(() => expect(h.go.disabled).toBe(false));
  });

  it('命中按书分组，点行带 query 跳转并关窗', async () => {
    const h = setup();
    runSearch(h, (opts) => {
      opts.onHits(book as never, [
        { cfi: 'cfi-1', excerpt: '一段原文', chapterLabel: '第一章' },
        { cfi: 'cfi-2', excerpt: '' },
      ]);
      opts.onBookDone();
    });
    await vi.waitFor(() => expect(h.root.querySelectorAll('.bzr-xs-hit')).toHaveLength(2));
    expect(h.root.querySelector('.bzr-xs-group-t')?.textContent).toBe('书一');
    expect(h.root.textContent).toContain('第一章');
    expect(h.root.textContent).toContain('（无摘录）');

    h.root.querySelector<HTMLElement>('.bzr-xs-hit')!.click();
    expect(h.onJump).toHaveBeenCalledWith(book, 'cfi-1', '记忆');
    expect(document.body.querySelector('.bzr-xs-popup')).toBeNull();
  });

  it('打不开的书单独置顶，统计跳过数量', async () => {
    const h = setup();
    runSearch(h, (opts) => {
      opts.onBookFail(book as never);
      opts.onBookDone();
    });
    await vi.waitFor(() => expect(h.go.disabled).toBe(false));
    expect(h.root.querySelector('.bzr-xs-group-t')?.textContent).toBe('打不开的书');
    expect(h.root.textContent).toContain('已跳过');
  });

  it('超过 20 条提示未列出；停止按钮收尾为「已停止」', async () => {
    const h = setup();
    runSearch(h, (opts) => {
      const list = Array.from({ length: 22 }, (_, i) => ({ cfi: `c${i}`, excerpt: `片段${i}` }));
      opts.onHits(book as never, list);
      opts.onBookDone();
    });
    await vi.waitFor(() => expect(h.root.querySelectorAll('.bzr-xs-hit')).toHaveLength(20));
    expect(h.root.textContent).toContain('还有 2 处未列出');

    // 第二轮点停止：搜索挂起，点停止后再放行
    let shouldStop: (() => boolean) | null = null;
    let finish: (() => void) | null = null;
    searchAcrossBooks.mockImplementationOnce(async (opts: SearchOpts) => {
      shouldStop = opts.shouldStop;
      await new Promise<void>((resolve) => { finish = resolve; });
    });
    h.input.value = '再搜';
    h.go.click();
    await vi.waitFor(() => expect(shouldStop).not.toBeNull());
    h.stop.click();
    expect(shouldStop!()).toBe(true);
    finish!();
    await vi.waitFor(() => expect(h.root.querySelector('.bzr-xs-status')?.textContent).toContain('已停止'));
  });

  it('无命中 / 空书架给出不同文案', async () => {
    const h = setup();
    runSearch(h, (opts) => opts.onBookDone());
    await vi.waitFor(() => expect(h.root.querySelector('.bzr-xs-status')?.textContent).toContain('没有匹配'));

    document.body.innerHTML = '';
    const empty = setup([]);
    runSearch(empty, () => undefined);
    await vi.waitFor(() => expect(empty.root.querySelector('.bzr-xs-status')?.textContent).toBe('书架是空的'));
  });
});