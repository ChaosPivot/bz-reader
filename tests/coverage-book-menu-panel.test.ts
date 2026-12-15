// @vitest-environment jsdom
import './helpers/globals-stub';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-stub'));

import { closeBookMenuPanel, openBookMenuPanel } from '../src/shell/book-menu-panel';
import type { BookRow } from '../src/shell/adapt';

if (!window.requestAnimationFrame) {
  window.requestAnimationFrame = ((cb: FrameRequestCallback) => window.setTimeout(() => cb(0), 0)) as never;
}

const row = (over: Partial<BookRow> = {}): BookRow => ({
  id: 'b1',
  title: '一本好书',
  author: '作者',
  percent: 42,
  status: 'reading',
  fav: false,
  minutes: 12,
  lastText: '今天',
  lastTs: 1,
  shelf: '未分类',
  shelves: [],
  format: 'epub',
  coverUrl: null,
  bg: '#eee',
  fg: '#333',
  glyph: '书',
  chapterTitle: '',
  noteCount: 0,
  missing: false,
  clip: false,
  archived: false,
  ...over,
});

const items = [
  { act: 'open', title: '打开', icon: 'book-open' },
  { act: 'fav', title: '收藏', icon: 'star' },
  { act: 'done', title: '读完', icon: 'check' },
  { act: 'shelf', title: '分类', icon: 'folder' },
  { act: 'enrich', title: '补全', icon: 'sparkles' },
  { act: 'remove', title: '移出', icon: 'trash', danger: true },
] as never[];

function open(over: Partial<BookRow> = {}, opts: { trigger?: HTMLElement; creationError?: string | null; shelves?: unknown[] } = {}) {
  const trigger = opts.trigger ?? document.createElement('button');
  document.body.appendChild(trigger);
  const onAction = vi.fn();
  const onAssignShelf = vi.fn();
  const onCreateShelf = vi.fn(() => opts.creationError ?? null);
  const onManageShelf = vi.fn();
  const shelves = opts.shelves ?? [
    { name: '未分类', count: 2, checked: false, inbox: true },
    { name: '技术', count: 3, checked: true, inbox: false },
  ];
  openBookMenuPanel({
    anchor: { x: 10, y: 10 },
    trigger,
    getModel: () => ({ row: row(over), items, shelves: shelves as never }),
    onAction,
    onAssignShelf,
    onCreateShelf,
    onManageShelf,
  });
  return {
    root: document.querySelector<HTMLElement>('.bzs-bookmenu')!,
    trigger,
    onAction,
    onAssignShelf,
    onCreateShelf,
    onManageShelf,
  };
}

const byAct = (root: HTMLElement, act: string): HTMLButtonElement =>
  root.querySelector<HTMLButtonElement>(`[data-bm-act="${act}"]`)!;

beforeEach(() => {
  document.body.innerHTML = '';
  closeBookMenuPanel(false);
});

describe('书卡菜单浮层', () => {
  it('主菜单：封面/状态/提示/危险项，收藏与打开', async () => {
    const { root, onAction } = open({ fav: true, shelves: ['技术', '小说'] });
    expect(root.querySelector('.bzs-bm-title')?.textContent).toBe('一本好书');
    expect(root.querySelector('.bzs-bm-sub')?.textContent).toContain('42%');
    expect(byAct(root, 'fav').querySelector('.bzs-bm-hint')).toBeTruthy();
    expect(byAct(root, 'shelf').querySelector('.bzs-bm-hint')?.textContent).toContain('+1');
    expect(byAct(root, 'remove').classList.contains('is-danger')).toBe(true);

    byAct(root, 'fav').click();
    expect(onAction).toHaveBeenCalledWith('fav');
    expect(document.querySelector('.bzs-bookmenu')).toBeTruthy();
    byAct(root, 'open').click();
    expect(onAction).toHaveBeenCalledWith('open');
    expect(document.querySelector('.bzs-bookmenu')).toBeNull();
  });

  it('封面图、归档/缺失/读完状态与禁用项', () => {
    const { root } = open({ coverUrl: 'cover.png', archived: true });
    expect(root.querySelector('.bzs-bm-cover img')?.getAttribute('src')).toBe('cover.png');
    expect(root.querySelector('.bzs-bm-head')?.classList.contains('is-archived')).toBe(true);

    document.body.innerHTML = '';
    const missing = open({ missing: true }).root;
    expect(missing.querySelector('.bzs-bm-head')?.classList.contains('is-missing')).toBe(true);

    document.body.innerHTML = '';
    const done = open({ status: 'done' }).root;
    expect(done.querySelector('.bzs-bm-head')?.classList.contains('is-done')).toBe(true);
    expect(byAct(done, 'done').querySelector('.bzs-bm-hint')).toBeTruthy();
  });

  it('分类层：进入、选择、返回、管理', () => {
    const { root, onAssignShelf, onManageShelf } = open();
    byAct(root, 'shelf').click();
    expect(root.querySelectorAll('[data-bm-cat]')).toHaveLength(2);
    root.querySelector<HTMLButtonElement>('[data-bm-cat="技术"]')!.click();
    expect(onAssignShelf).toHaveBeenCalledWith('技术');
    root.querySelector<HTMLButtonElement>('.bzs-bm-back')!.click();
    expect(byAct(root, 'open')).toBeTruthy();

    byAct(root, 'shelf').click();
    root.querySelector<HTMLButtonElement>('[data-bm-act="manage-shelf"]')!.click();
    expect(onManageShelf).toHaveBeenCalled();
    expect(document.querySelector('.bzs-bookmenu')).toBeNull();
  });

  it('新建分类：错误提示、输入清错、成功与取消', () => {
    const { root, onCreateShelf } = open({}, { creationError: '重名了' });
    byAct(root, 'shelf').click();
    root.querySelector<HTMLButtonElement>('[data-bm-act="new-shelf"]')!.click();
    const input = root.querySelector<HTMLInputElement>('.bzs-bm-input')!;
    input.value = '新分类';
    root.querySelector<HTMLFormElement>('.bzs-bm-new')!.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(onCreateShelf).toHaveBeenCalledWith('新分类');
    expect(root.querySelector('.bzs-bm-error')?.textContent).toBe('重名了');
    input.dispatchEvent(new Event('input'));
    expect(root.querySelector('.bzs-bm-error')).toBeNull();

    input.value = '另一个';
    const nextInput = root.querySelector<HTMLInputElement>('.bzs-bm-input')!;
    nextInput.value = '另一个';
    onCreateShelf.mockReturnValueOnce(null);
    root.querySelector<HTMLFormElement>('.bzs-bm-new')!.dispatchEvent(new Event('submit', { cancelable: true }));
    expect(onCreateShelf).toHaveBeenLastCalledWith('另一个');
    expect(root.querySelector('.bzs-bm-new')).toBeNull();

    root.querySelector<HTMLButtonElement>('[data-bm-act="new-shelf"]')!.click();
    root.querySelector<HTMLButtonElement>('.bzs-bm-cancel')!.click();
    expect(root.querySelector('.bzs-bm-new')).toBeNull();
  });

  it('键盘：方向键、Home/End、左右、Esc 与 Tab', async () => {
    const { root, trigger } = open();
    await new Promise((r) => setTimeout(r, 5));
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    const first = root.querySelector<HTMLButtonElement>('button:not(:disabled)')!;
    first.focus();
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    first.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));

    const shelfBtn = byAct(root, 'shelf');
    shelfBtn.focus();
    shelfBtn.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    expect(root.querySelector('[data-bm-cat]')).toBeTruthy();
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    expect(byAct(root, 'open')).toBeTruthy();

    byAct(root, 'shelf').click();
    root.querySelector<HTMLButtonElement>('[data-bm-act="new-shelf"]')!.click();
    const input = root.querySelector<HTMLInputElement>('.bzs-bm-input')!;
    input.focus();
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(root.querySelector('.bzs-bm-new')).toBeNull();
    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

    root.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true }));
    expect(document.querySelector('.bzs-bookmenu')).toBeNull();
  });

  it('点外、滚动外、窗口缩放都会关闭；内部滚动只同步滑轨', () => {
    let m = open();
    m.root.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    document.body.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    expect(document.querySelector('.bzs-bookmenu')).toBeNull();

    m = open();
    m.root.querySelector<HTMLElement>('.bzs-bm-body')!.dispatchEvent(new Event('scroll', { bubbles: true }));
    expect(document.querySelector('.bzs-bookmenu')).toBeTruthy();
    document.body.dispatchEvent(new Event('scroll', { bubbles: true }));
    expect(document.querySelector('.bzs-bookmenu')).toBeNull();

    m = open();
    window.dispatchEvent(new Event('resize'));
    expect(document.querySelector('.bzs-bookmenu')).toBeNull();
  });
});