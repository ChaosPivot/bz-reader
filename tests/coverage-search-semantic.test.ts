import { beforeEach, describe, expect, it, vi } from 'vitest';

const ho = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  src: null as null | { app: unknown; settings: () => unknown },
  impl: null as null | (() => Promise<{ hits: unknown[]; problem: string | null; books: number }>),
}));

vi.mock('../src/i18n', () => ({ t: (k: string) => k }));
vi.mock('../src/shell/state', () => ({ getState: () => ho.state }));
vi.mock('../src/shell/source', () => ({ getShellSource: () => ho.src }));
vi.mock('../src/data/book-search', () => ({ semanticSearch: () => ho.impl!() }));

import {
  currentSearchSurface,
  kickSemanticSearch,
  noteSemanticInput,
  resetSemanticSearch,
  semanticScopeFor,
} from '../src/shell/search-semantic';
import { RT } from '../src/shell/runtime';

beforeEach(() => {
  ho.state = {};
  ho.src = null;
  ho.impl = async () => ({ hits: [{ cfi: '1' }], problem: null, books: 2 });
  RT.semantic.seq = 0;
  RT.semantic.kw = '';
  RT.semantic.scope = 'all';
  RT.semantic.bookId = '';
  RT.semantic.ran = false;
  RT.semantic.running = false;
  RT.semantic.hits = [];
  RT.semantic.problem = null;
  RT.semantic.books = 0;
  RT.semantic.listeners.clear();
});

describe('按意思搜', () => {
  it('入口范围与当前入口', () => {
    expect(semanticScopeFor('book')).toBe('book');
    expect(semanticScopeFor('shelf')).toBe('all');
    expect(currentSearchSurface()).toBe('shelf');
    ho.state = { overlay: { kind: 'search' } };
    expect(currentSearchSurface()).toBe('book');
  });

  it('reset / 输入变化', () => {
    const fn = vi.fn(() => { throw new Error('x'); });
    RT.semantic.listeners.add(fn);
    RT.semantic.listeners.add(vi.fn());
    RT.semantic.kw = 'x';
    resetSemanticSearch();
    expect(RT.semantic.kw).toBe('');
    expect(RT.semantic.seq).toBe(1);

    RT.semantic.kw = 'same';
    RT.semantic.running = false;
    noteSemanticInput('same');
    expect(RT.semantic.seq).toBe(1);

    noteSemanticInput('  new ');
    expect(RT.semantic.kw).toBe('new');
    expect(RT.semantic.seq).toBe(2);
    expect(RT.semantic.ran).toBe(false);
  });

  it('空词、书内无书、无源、重复请求都短路', () => {
    kickSemanticSearch('  ', 'shelf');
    expect(RT.semantic.ran).toBe(false);

    ho.state = {};
    kickSemanticSearch('q', 'book');
    expect(RT.semantic.ran).toBe(false);

    ho.state = { bookId: 'b1' };
    kickSemanticSearch('q', 'book');
    expect(RT.semantic.problem).toBe('search.semantic.embedFail');

    RT.semantic.running = true;
    RT.semantic.kw = 'q';
    RT.semantic.scope = 'book';
    const seq = RT.semantic.seq;
    kickSemanticSearch('q', 'book');
    expect(RT.semantic.seq).toBe(seq);
  });

  it('成功：标记运行、结果落地并通知', async () => {
    ho.state = { bookId: 'b1' };
    ho.src = { app: {}, settings: () => ({}) };
    const fn = vi.fn();
    RT.semantic.listeners.add(fn);
    kickSemanticSearch(' 你好 ', 'book');
    expect(RT.semantic.running).toBe(true);
    expect(RT.semantic.ran).toBe(true);
    expect(RT.semantic.bookId).toBe('b1');
    await new Promise((r) => setTimeout(r, 0));
    expect(RT.semantic.running).toBe(false);
    expect(RT.semantic.hits).toHaveLength(1);
    expect(RT.semantic.books).toBe(2);
    expect(fn).toHaveBeenCalled();
  });

  it('失败与过期结果', async () => {
    ho.state = { bookId: 'b1' };
    ho.src = { app: {}, settings: () => ({}) };
    ho.impl = async () => { throw new Error('bad'); };
    kickSemanticSearch('x', 'book');
    await new Promise((r) => setTimeout(r, 0));
    expect(RT.semantic.problem).toBe('search.semantic.embedFail');

    ho.state = {};
    ho.impl = async () => ({ hits: [], problem: null, books: 0 });
    kickSemanticSearch('all', 'shelf');
    const seq = RT.semantic.seq;
    RT.semantic.seq += 1;
    await new Promise((r) => setTimeout(r, 0));
    expect(RT.semantic.seq).toBe(seq + 1);
  });
});