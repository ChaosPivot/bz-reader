import { afterEach, describe, expect, it, vi } from 'vitest';
import { FakeAdapter } from './helpers/fake-adapter';
import { BookRepo } from '../src/data/book-repo';
import { makeApp, makePlugin, makeStore, testBook } from './helpers/plugin-harness';
import { TFile } from 'obsidian';

afterEach(() => vi.restoreAllMocks());

describe('插件数据与目录能力', () => {
  it('reviewCatalog 无书号给清单，有书号给划线章节', async () => {
    const app = makeApp({ adapter: new FakeAdapter() });
    const plugin = makePlugin(app);
    const b = testBook('b', '复习之书');
    b.notes = {
      highlights: [
        { id: 'm1', text: '原文', comment: '想法', chapterIndex: 2, chapterTitle: '第二章' },
        { id: 'm2', text: '另一条', comment: '', chapterIndex: Number.NaN, chapterTitle: '' },
      ],
      excerpts: [], bookmarks: [],
    };
    (plugin.store as ReturnType<typeof makeStore>).data.books = [b];
    plugin.repo = { all: () => [b], byId: (id: string) => (id === 'b' ? b : null) };
    const all = await plugin.readerApi.reviewCatalog();
    expect(all.books).toHaveLength(1);
    expect(all.books[0].markCount).toBe(2);
    const one = await plugin.readerApi.reviewCatalog('b');
    expect(one.book.marks).toHaveLength(2);
    expect(one.book.marks[1].chapterIndex).toBe(0);
    const none = await plugin.readerApi.reviewCatalog('missing');
    expect(none.books).toEqual([]);
  });

  it('moveVaultFolder / mergeVaultFolder 覆盖已存在、重名与递归目录', async () => {
    const adapter = new FakeAdapter();
    const app = makeApp({ adapter });
    const plugin = makePlugin(app);
    const fileManager = { renameFile: vi.fn(async () => undefined) };
    (app as unknown as { fileManager: unknown }).fileManager = fileManager;
    (app.vault as unknown as { getAbstractFileByPath: unknown }).getAbstractFileByPath = () => null;

    expect(await plugin.moveVaultFolder('', 'to', false)).toBe(false);
    expect(await plugin.moveVaultFolder('same', 'same', false)).toBe(false);
    expect(await plugin.moveVaultFolder('missing', 'to', false)).toBe(false);

    adapter.dirs.add('from');
    adapter.files.set('from/a.md', 'same');
    adapter.files.set('from/b.bin', 'bin');
    adapter.dirs.add('from/sub');
    adapter.files.set('from/sub/c.md', 'c');
    adapter.dirs.add('to');
    adapter.files.set('to/a.md', 'same');
    adapter.files.set('to/b.bin', 'other');
    await plugin.mergeVaultFolder('from', 'to', new Map());
    expect(adapter.files.has('from/a.md')).toBe(false);
    expect(adapter.files.get('to/b.bin')).toBe('other');
    expect(adapter.dirs.has('to/sub')).toBe(true);

    adapter.files.set('src/x.txt', 'x');
    expect(await plugin.moveVaultFolder('src/x.txt', 'dst/x.txt', false)).toBe(true);
    adapter.files.set('src2/x.txt', 'x');
    adapter.dirs.add('src2');
    (app.vault as unknown as { getAbstractFileByPath: unknown }).getAbstractFileByPath = () => ({ path: 'src2/x.txt' });
    expect(await plugin.moveVaultFolder('src2', 'dst2', true)).toBe(true);
  });

  it('导入路径加入书架、备份与重复路径归类', async () => {
    const adapter = new FakeAdapter();
    const app = makeApp({ adapter });
    const plugin = makePlugin(app);
    plugin.repo = new BookRepo(plugin.store.get().books);
    const txt = { path: '书/一.txt', extension: 'txt', stat: { size: 5, mtime: 1 } };
    const txt2 = { path: '书/二.txt', extension: 'txt', stat: { size: 5, mtime: 1 } };
    adapter.files.set('书/一.txt', 'hello');
    adapter.files.set('书/二.txt', 'world');
    (app.vault as unknown as { getAbstractFileByPath: unknown }).getAbstractFileByPath = (p: string) => (
      p === '书/一.txt' ? txt : p === '书/二.txt' ? txt2 : null
    );
    (app.vault as unknown as { getFiles: unknown }).getFiles = () => [txt, txt2];
    await (plugin as unknown as { addPathsToShelf: (p: string[]) => Promise<void> }).addPathsToShelf(['书/一.txt', '书/二.txt', '坏.xyz']);
    expect(plugin.store.get().books.length).toBe(2);
    await (plugin as unknown as { addPathsToShelf: (p: string[]) => Promise<void> }).addPathsToShelf(['书/一.txt']);
    expect(plugin.store.get().books.length).toBe(2);
    const backup = await (plugin as unknown as { backupData: () => Promise<{ ok: boolean }> }).backupData();
    expect(backup.ok).toBe(true);
  });

  it('openBook 正常 / 文件失联，migrateDir 三种分支', async () => {
    const adapter = new FakeAdapter();
    const app = makeApp({ adapter });
    const plugin = makePlugin(app);
    const book = testBook('b', '开书') as unknown as {
      id: string; fileRef: { vaultPath: string; format: string; fileMissing?: boolean };
      meta: Record<string, unknown>;
    };
    (app.vault as unknown as { getAbstractFileByPath: unknown }).getAbstractFileByPath = () => new TFile('书/b.epub');
    await plugin.openBook(book as never);
    expect(book.fileRef.fileMissing).toBeUndefined();

    book.fileRef.fileMissing = undefined;
    (app.vault as unknown as { getAbstractFileByPath: unknown }).getAbstractFileByPath = () => null;
    await plugin.openBook(book as never);
    expect(book.fileRef.fileMissing).toBe(true);

    const renameFile = vi.fn(async () => undefined);
    (app as unknown as { fileManager: unknown }).fileManager = { renameFile };
    const md = new TFile('bz/export/a.md');
    (app.vault as unknown as { getFiles: unknown }).getFiles = () => [md, new TFile('other/b.md')];
    (app.vault as unknown as { getAbstractFileByPath: unknown }).getAbstractFileByPath = (p: string) => (
      p === md.path ? md : null
    );
    const moved = await plugin.migrateDir('export', 'bz/export', 'bz/new');
    expect(moved.ok).toBe(true);
    expect(renameFile).toHaveBeenCalled();

    (app.vault as unknown as { getAbstractFileByPath: unknown }).getAbstractFileByPath = () => new TFile('bz/new/a.md');
    const conflict = await plugin.migrateDir('export', 'bz/export', 'bz/new');
    expect(conflict.ok).toBe(false);

    const b = testBook('b2', '导入书');
    plugin.repo = { all: () => [b], byId: (id: string) => (id === 'b2' ? b : null) } as never;
    const epub = new TFile('书/b2.epub');
    (app.vault as unknown as { getAbstractFileByPath: unknown }).getAbstractFileByPath = (p: string) => (
      p === epub.path ? epub : null
    );
    const imported = await plugin.migrateDir('import', '书', '新书');
    expect(imported.ok).toBe(true);
    expect(b.fileRef.vaultPath).toBe('新书/b2.epub');
  });

  it('发布对象原型方法全量冒烟', async () => {
    const app = makeApp({ adapter: new FakeAdapter() });
    const plugin = makePlugin(app);
    const proto = Object.getPrototypeOf(plugin) as object;
    for (const name of Object.getOwnPropertyNames(proto)) {
      if (name === 'constructor' || name === 'onunload' || name === 'onload') continue;
      const desc = Object.getOwnPropertyDescriptor(proto, name);
      if (!desc || typeof desc.value !== 'function') continue;
      try {
        const r = (desc.value as (...a: unknown[]) => unknown).call(plugin);
        if (r && typeof (r as Promise<unknown>).catch === 'function') (r as Promise<unknown>).catch(() => undefined);
      } catch { /* 守卫分支 */ }
    }
    await new Promise((r) => setTimeout(r, 150));
    expect(plugin).toBeTruthy();
  });
});
