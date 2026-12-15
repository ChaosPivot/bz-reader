import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyCoverFile, assignShelf, autoMarkCurrentSelection, createMark, detailOf, dispatchAction, enrichBookMeta,
} from '../src/shell/actions';
import { RT } from '../src/shell/runtime';
import { DEFAULT_SHELL_STATE, setState } from '../src/shell/state';
import { setShellSource, type ShellSource } from '../src/shell/source';
import { DEFAULT_SETTINGS } from '../src/data/settings';
import { installDomStub } from './helpers/dom-stub';
import { FakeAdapter } from './helpers/fake-adapter';
import { makeApp, makeStore, testBook } from './helpers/plugin-harness';

let uninstall: () => void = () => undefined;
let adapter: FakeAdapter;

function setup(): { book: Record<string, unknown>; store: ReturnType<typeof makeStore> } {
  uninstall = installDomStub();
  adapter = new FakeAdapter();
  adapter.dirs.add('书摘');
  const app = makeApp({ adapter });
  (app as unknown as { metadataCache: unknown }).metadataCache = { on: () => ({ unsubscribe: () => undefined }), getFirstLinkpathDest: () => null };
  (app as unknown as { fileManager: unknown }).fileManager = { renameFile: vi.fn(async () => undefined), processFrontMatter: vi.fn() };
  const book = testBook('b', '流程之书');
  book.meta = { title: '流程之书', author: '作者', coverPath: '' };
  const reading = book.reading as Record<string, unknown>;
  reading.position = { percent: 0.2, chapterIndex: 0, chapterTitle: '第一章', cfi: 'epubcfi(/6/2)' };
  reading.stats = { totalReadTime: 1, lastReadTime: 1 };
  reading.sessions = [];
  book.notes = { highlights: [], excerpts: [], bookmarks: [] };
  const store = makeStore();
  store.data.books = [book];
  setShellSource({
    app, repo: { all: () => [book], byId: () => book, byPath: () => book }, store,
    settings: () => ({ ...DEFAULT_SETTINGS, exportDir: '书摘' }), openBook: vi.fn(), openStudy: vi.fn(),
    setGoal: vi.fn(), clearSelection: vi.fn(), setPrefs: vi.fn(), setSettings: vi.fn(), setBookShelves: vi.fn(),
  } as unknown as ShellSource);
  setState({ ...DEFAULT_SHELL_STATE, bookId: 'b' });
  return { book, store };
}

beforeEach(() => {
  setup();
});

afterEach(() => {
  uninstall();
  setShellSource(null);
  setState({ ...DEFAULT_SHELL_STATE });
  RT.sel = null;
  vi.restoreAllMocks();
});

describe('动作层的业务流', () => {
  it('划线、自动划线、书单分配与详情查询', () => {
    RT.sel = {
      text: '选中原文', bookId: 'b', cfiRange: 'epubcfi(/6/2!/4)', chapterTitle: '第一章',
      anchor: { left: 0, top: 0, width: 10, height: 10 },
    };
    expect(createMark('yellow')).toBeTruthy();
    expect(autoMarkCurrentSelection()).toBeTruthy();
    assignShelf(['b'], '新书单');
    expect(detailOf('b')).toBeTruthy();
    expect(detailOf('none')).toBeUndefined();
    dispatchAction('noop', { dataset: {} } as unknown as HTMLElement);
  });

  it('封面替换与书目补全失败也不炸', async () => {
    const file = new File([new Uint8Array([1, 2, 3])], 'cover.png', { type: 'image/png' });
    await expect(applyCoverFile('b', file)).resolves.toBeUndefined();
    await expect(applyCoverFile('missing', file)).resolves.toBeUndefined();
    await enrichBookMeta('b');
    await enrichBookMeta('missing');
  });
});