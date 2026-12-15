import { beforeEach, describe, expect, it, vi } from 'vitest';

const ho = vi.hoisted(() => ({
  state: { bookId: 'b1', searchRange: undefined as unknown },
  source: null as null | Record<string, ReturnType<typeof vi.fn>>,
  books: [{ id: 'b1', meta: { title: '书一' } }, { id: 'b2', meta: { title: '书二' } }] as Array<Record<string, unknown>>,
  runImpl: null as null | ((a: Record<string, (...x: never[]) => unknown>) => Promise<boolean>),
}));

vi.mock('../src/data/entitlement', () => ({ can: () => true }));
vi.mock('../src/data/pdf-link', () => ({ hitChapterLabel: (h: { page?: number }) => (h.page ? `第 ${h.page} 页` : '正文') }));
vi.mock('../src/shell/state', () => ({ getState: () => ho.state }));
vi.mock('../src/shell/source', () => ({ getShellSource: () => ho.source, liveBooks: () => ho.books }));
vi.mock('../src/ui/cross-search-scope', () => ({
  filterBooksByScope: (books: unknown[]) => books,
}));
vi.mock('../src/shell/domain', () => ({ shelvesOf: () => [] }));
vi.mock('../src/shell/search-body', () => ({
  planBodyBooks: (books: unknown[], scope: string) => (scope === 'book' ? books.slice(0, 1) : books),
  mergeBodyHits: (a: unknown[], b: unknown[]) => [...a, ...b],
  runBodySearch: (a: Record<string, (...x: never[]) => unknown>) => ho.runImpl!(a),
}));

import {
  kickBodySearch,
  rangeKey,
  refreshBodyHits,
  resetBodySearch,
  searchQueryKey,
  settleBodySearch,
  stopBodySearch,
} from '../src/shell/search-run';
import { RT } from '../src/shell/runtime';

const resetRt = () => {
  RT.body.seq = 0;
  RT.body.running = false;
  RT.body.stopped = false;
  RT.body.kw = '';
  RT.body.hits = [];
  RT.body.done = 0;
  RT.body.total = 0;
  RT.body.scanTitle = '';
  RT.body.noBook = false;
  RT.body.more = {};
  RT.body.failed = [];
  RT.body.listeners.clear();
};

beforeEach(() => {
  resetRt();
  ho.state = { bookId: 'b1', searchRange: undefined };
  ho.books = [{ id: 'b1', meta: { title: '书一' } }, { id: 'b2', meta: { title: '书二' } }];
  ho.source = null;
  ho.runImpl = async () => true;
  vi.useRealTimers();
});

describe('搜索轮次标识', () => {
  it('queryKey 与 rangeKey', () => {
    expect(searchQueryKey(' 词 ', 'book')).toContain('词');
    expect(searchQueryKey('x', 'all', 'semantic', { kind: 'all' })).toBe('x\u0001all\u0001semantic\u0001all');
    expect(searchQueryKey('x', 'book', 'literal', { kind: 'shelf', shelf: '技术' })).toContain('shelf:技术');
    expect(searchQueryKey('x', 'book', 'literal', { kind: 'books', ids: ['b', 'a'] })).toContain('books:a,b');
  });

  it('refresh / reset / stop', () => {
    const fn = vi.fn(() => { throw new Error('listener'); });
    RT.body.listeners.add(fn);
    RT.body.listeners.add(vi.fn());
    refreshBodyHits();
    expect(fn).toHaveBeenCalled();

    RT.body.kw = 'x';
    RT.body.hits = [{ cfi: '1', excerpt: 'x' }];
    RT.body.failed = [{ id: 'b', title: 'B' }];
    resetBodySearch();
    expect(RT.body.kw).toBe('');
    expect(RT.body.hits).toEqual([]);
    expect(RT.body.seq).toBe(1);

    stopBodySearch();
    expect(RT.body.seq).toBe(2);
    RT.body.running = true;
    stopBodySearch();
    expect(RT.body.stopped).toBe(true);
    expect(RT.body.running).toBe(false);
  });
});

describe('kickBodySearch', () => {
  it('空词、无源、本书无书、全库无目标都只通知', () => {
    const fn = vi.fn();
    RT.body.listeners.add(fn);
    kickBodySearch('  ', 'book');
    expect(fn).toHaveBeenCalled();
    expect(RT.body.kw).toBe('');

    kickBodySearch('x', 'book');
    expect(fn).toHaveBeenCalledTimes(2);

    ho.source = {};
    kickBodySearch('x', 'book');
    expect(RT.body.noBook).toBe(false);

    ho.state.bookId = '';
    kickBodySearch('x', 'book');
    expect(RT.body.noBook).toBe(true);

    ho.books = [];
    ho.state.bookId = 'b1';
    kickBodySearch('x', 'all');
    expect(RT.body.running).toBe(false);
  });

  it('有目标：先标记 running，防抖后跑完收口', async () => {
    ho.source = {
      openBookId: vi.fn(() => 'b1'),
      hasOpenReader: vi.fn(() => true),
      searchText: vi.fn(async () => [{ cfi: 'pdf/1', excerpt: '命中', page: 1 }]),
      searchBookBody: vi.fn(async () => [{ cfi: 'c2', excerpt: '第二本' }]),
    };
    let captured: Record<string, (...x: never[]) => unknown> | null = null;
    ho.runImpl = async (a) => {
      captured = a;
      await (a.searchOne as unknown as (b: unknown, s: () => boolean) => Promise<unknown[]>)({ id: 'b1', title: '书一' }, () => false);
      (a.onHits as unknown as (b: unknown, h: unknown[]) => void)({ id: 'b1' }, [{ cfi: 'pdf/1', excerpt: '命中', chapterLabel: '第 1 页' }]);
      (a.onFail as unknown as (b: { id: string; title: string }) => void)({ id: 'b2', title: '书二' });
      (a.onFail as unknown as (b: { id: string; title: string }) => void)({ id: 'b2', title: '书二' });
      (a.onProgress as unknown as (d: number, t: number) => void)(1, 2);
      (a.onProgress as unknown as (d: number, t: number) => void)(2, 2);
      return true;
    };
    const fn = vi.fn();
    RT.body.listeners.add(fn);
    vi.useFakeTimers();
    kickBodySearch(' 命中 ', 'all');
    expect(RT.body.running).toBe(true);
    expect(RT.body.total).toBe(2);
    expect(RT.body.kw).toBe('命中');
    expect(fn).toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(320);
    expect(captured).not.toBeNull();
    expect(ho.source.searchText).toHaveBeenCalledWith('命中');
    expect(RT.body.hits).toHaveLength(1);
    expect(RT.body.failed).toHaveLength(1);
    expect(RT.body.done).toBe(2);
    expect(RT.body.running).toBe(false);
    expect(RT.body.stopped).toBe(false);

    settleBodySearch(false);
    expect(RT.body.stopped).toBe(true);
  });

  it('失联书与未打开书走 searchBookBody；旧轮次结果丢弃', async () => {
    ho.source = {
      openBookId: vi.fn(() => 'other'),
      hasOpenReader: vi.fn(() => false),
      searchText: vi.fn(),
      searchBookBody: vi.fn(async () => [{ cfi: 'c', excerpt: 'x' }]),
    };
    ho.books = [{ id: 'b1', meta: { title: '书一' } }];
    ho.runImpl = async (a) => {
      const searchOne = a.searchOne as unknown as (b: unknown, s: () => boolean) => Promise<unknown[]>;
      await searchOne({ id: 'gone', title: '没了' }, () => false);
      await searchOne({ id: 'b1', title: '书一' }, () => false);
      RT.body.seq += 1;
      (a.onHits as unknown as (b: unknown, h: unknown[]) => void)({}, [{ cfi: 'x', excerpt: 'y' }]);
      (a.onProgress as unknown as (d: number) => void)(1, 1);
      (a.onFail as unknown as (b: { id: string; title: string }) => void)({ id: 'x', title: 'X' });
      return true;
    };
    vi.useFakeTimers();
    kickBodySearch('x', 'book');
    const before = RT.body.seq;
    await vi.advanceTimersByTimeAsync(320);
    expect(ho.source.searchBookBody).toHaveBeenCalled();
    expect(RT.body.failed.some((f) => f.id === 'gone')).toBe(true);
    expect(RT.body.hits).toEqual([]);
    expect(RT.body.seq).toBe(before + 1);
  });

  it('run 时源已消失直接返回', async () => {
    ho.source = {
      openBookId: vi.fn(() => 'b1'),
      hasOpenReader: vi.fn(() => false),
      searchText: vi.fn(),
      searchBookBody: vi.fn(async () => []),
    };
    ho.runImpl = async () => false;
    vi.useFakeTimers();
    kickBodySearch('x', 'book');
    ho.source = null;
    await vi.advanceTimersByTimeAsync(320);
    expect(RT.body.running).toBe(true);
  });
});