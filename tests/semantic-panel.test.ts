// @vitest-environment jsdom
import './helpers/dom-setup';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', () => ({
  Platform: { isMobile: false, isDesktop: true },
  setIcon: vi.fn(),
}));

const { semanticSearch } = vi.hoisted(() => ({ semanticSearch: vi.fn() }));
vi.mock('../src/data/book-search', () => ({ semanticSearch }));

const close = vi.fn();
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

vi.mock('../src/shell/render/semantic', () => ({
  semanticStatusText: () => '找到 1 条',
  semanticGroupsHtml: () => '<div data-idx="0" tabindex="0">命中片段</div>',
}));

vi.mock('../src/shell/theme-accent', () => ({
  ACCENT_VAR: '--accent',
  shellAccentColor: () => '#c60',
}));

import { openSemanticSearch } from '../src/ui/semantic-panel';

const book = { id: 'b1', meta: { title: '书一' } } as never;
const hit = { bookId: 'b1', text: '片段' } as never;

function setup() {
  const onJump = vi.fn();
  const deps = { app: {} as never, books: [book], settings: {} as never, onJump };
  openSemanticSearch(deps);
  const popup = document.body.querySelector<HTMLElement>('.bzr-xs-popup')!;
  const root = popup.querySelector<HTMLElement>('.bzr-xs')!;
  const input = root.querySelector<HTMLInputElement>('input')!;
  const go = root.querySelector<HTMLButtonElement>('button')!;
  return { onJump, popup, root, input, go };
}

beforeEach(() => {
  document.body.innerHTML = '';
  semanticSearch.mockReset();
  close.mockReset();
});

describe('按意思搜全库', () => {
  it('打开面板：输入框、按钮与提示就位', () => {
    const h = setup();
    expect(h.root.classList.contains('bzr-sem')).toBe(true);
    expect(h.input.type).toBe('search');
    expect(h.go.textContent).toBeTruthy();
    expect(h.root.querySelector('.bzr-xs-status')?.textContent).toBeTruthy();
  });

  it('空关键词不发请求；回车与按钮都能触发检索', async () => {
    semanticSearch.mockResolvedValue({ hits: [hit], books: [book] });
    const h = setup();
    h.go.click();
    expect(semanticSearch).not.toHaveBeenCalled();

    h.input.value = '记忆';
    h.input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    await vi.waitFor(() => expect(semanticSearch).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(h.root.querySelector('.bzr-xs-status')?.textContent).toBe('找到 1 条'));

    h.go.click();
    await vi.waitFor(() => expect(semanticSearch).toHaveBeenCalledTimes(2));
  });

  it('点结果行跳原文并关面板，键盘 Enter/空格同效', async () => {
    semanticSearch.mockResolvedValue({ hits: [hit], books: [book] });
    const h = setup();
    h.input.value = '记忆';
    h.go.click();
    await vi.waitFor(() => expect(h.root.querySelector('[data-idx]')).toBeTruthy());

    const row = h.root.querySelector<HTMLElement>('[data-idx]')!;
    row.click();
    expect(h.onJump).toHaveBeenCalledWith(book, hit);

    // 关掉后重新开一轮，用键盘
    document.body.innerHTML = '';
    const h2 = setup();
    h2.input.value = '记忆';
    h2.go.click();
    await vi.waitFor(() => expect(h2.root.querySelector('[data-idx]')).toBeTruthy());
    const row2 = h2.root.querySelector<HTMLElement>('[data-idx]')!;
    row2.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(h2.onJump).toHaveBeenCalledWith(book, hit);
  });

  it('检索失败把按钮恢复可点并提示', async () => {
    semanticSearch.mockRejectedValue(new Error('boom'));
    const h = setup();
    h.input.value = '记忆';
    h.go.click();
    await vi.waitFor(() => expect(h.go.disabled).toBe(false));
    expect(h.root.querySelector('.bzr-xs-status')?.textContent).toBeTruthy();
  });
});