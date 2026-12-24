import { describe, expect, it, vi } from 'vitest';
import type { App } from 'obsidian';
import {
  BASE_FORMATS,
  BOOK_FORMATS_LABEL,
  PRO_FORMATS,
  formatOf,
  BookRepo,
  makeBook,
  scanVault,
} from '../src/data/book-repo';
import { bookPathsFromTargets } from '../src/core/shelf-file-menu';
import { importDetailed, localImportAllowed, pickImportableFiles } from '../src/data/importer';
import { fillBookMeta, readBookMeta } from '../src/data/book-scan';
import { coverSourceOf } from '../src/data/book-edit';
import { coverUrl, ensureCoverFromFoliate } from '../src/data/cover';
import { createEngine } from '../src/engine/reader-engine';
import { BaseBookEngineHost } from '../src/engine/base/host';
import { FakeAdapter } from './helpers/fake-adapter';
import { makeApp, makePlugin } from './helpers/plugin-harness';

function appWithFiles(paths: Array<{ path: string; size?: number }>): App {
  return {
    vault: {
      getFiles: () =>
        paths.map((f) => ({
          path: f.path,
          stat: { size: f.size ?? 0, mtime: 1, ctime: 1 },
        })),
    },
  } as unknown as App;
}

describe('base 格式接入 · 识别与免费档', () => {
  it('formatOf 认得 .base，且大小写不敏感', () => {
    expect(formatOf('notes/index.base')).toBe('base');
    expect(formatOf('notes/INDEX.BASE')).toBe('base');
  });

  it('base 同时在免费格式与全部格式列表中，标签为 BASE', () => {
    expect(BASE_FORMATS).toContain('base');
    expect(PRO_FORMATS).toContain('base');
    expect(BOOK_FORMATS_LABEL(['base'])).toBe('BASE');
  });

  it('scanVault 在允许 base 时扫到 .base 文件', () => {
    const app = appWithFiles([
      { path: '笔记/index.base', size: 12 },
      { path: '书/a.epub', size: 5 },
    ]);
    expect(scanVault(app, BASE_FORMATS).map((f) => f.path)).toEqual(['笔记/index.base', '书/a.epub']);
    expect(scanVault(app, BASE_FORMATS).find((f) => f.path === '笔记/index.base')?.format).toBe('base');
  });

  it('右键书架菜单识别 .base 文件与包含它的文件夹', () => {
    const vault = ['笔记/index.base', '笔记/a.md', '其他/x.base'];
    expect(bookPathsFromTargets([{ path: '笔记/index.base', isFolder: false }], vault)).toEqual(['笔记/index.base']);
    expect(bookPathsFromTargets([{ path: '笔记', isFolder: true }], vault)).toEqual(['笔记/index.base']);
  });
});

describe('base 格式接入 · 本地导入排除 .base', () => {
  it('localImportAllowed 明确拒绝 base，其他格式放行', () => {
    expect(localImportAllowed('base')).toBe(false);
    expect(localImportAllowed('BASE')).toBe(true);
    expect(localImportAllowed('epub')).toBe(true);
    expect(localImportAllowed(null)).toBe(false);
  });

  it('本地文件筛选排除 .base，即使传入的格式列表包含 base', () => {
    const files = [new File(['x'], 'a.base'), new File(['x'], 'b.epub')];
    expect(pickImportableFiles(files, ['epub', 'base']).map((f) => f.name)).toEqual(['b.epub']);
  });

  it('importDetailed 不写盘 .base 文件', async () => {
    const adapter = new FakeAdapter();
    const app = { vault: { adapter, configDir: '.obsidian' } } as unknown as App;
    const results = await importDetailed(app, [new File(['views: []'], 'a.base')], ['epub', 'base'], 'Books');
    expect(results).toEqual([]);
    expect(adapter.files.size).toBe(0);
  });
});

describe('base 格式接入 · 元数据与封面跳过 foliate/PDF 读取', () => {
  it('readBookMeta / fillBookMeta 对 base 直接跳过，不读二进制', async () => {
    const adapter = new FakeAdapter();
    const app = { vault: { adapter, configDir: '.obsidian' } } as unknown as App;
    adapter.files.set('笔记/index.base', 'views: []');
    const readBinary = vi.spyOn(adapter, 'readBinary');

    expect(await readBookMeta(app, '笔记/index.base', 10)).toBeNull();
    const book = makeBook('笔记/index.base', 'base', 10);
    expect(await fillBookMeta(app, book)).toBe(false);
    expect(readBinary).not.toHaveBeenCalled();
  });

  it('base 书封面来源为 none，取封面直接返回 null 不读文件', async () => {
    const adapter = new FakeAdapter();
    const app = { vault: { adapter, configDir: '.obsidian' } } as unknown as App;
    adapter.files.set('笔记/index.base', 'views: []');
    const readBinary = vi.spyOn(adapter, 'readBinary');
    const book = makeBook('笔记/index.base', 'base', 10);
    const getCover = vi.fn(async () => new Blob(['x']));

    expect(coverSourceOf(book)).toBe('none');
    expect(await ensureCoverFromFoliate(app, book, { getCover })).toBeNull();
    expect(await coverUrl(app, book)).toBeNull();
    expect(getCover).not.toHaveBeenCalled();
    expect(readBinary).not.toHaveBeenCalled();
  });
});

describe('base 格式接入 · 引擎与插件', () => {

  it('右键加入书架路径能把 .base 登记为普通 base 书记录，书名为去扩展名的文件名', async () => {
    const adapter = new FakeAdapter();
    adapter.files.set('笔记/index.base', 'views:\n  - type: table\n');
    const app = makeApp({ adapter });
    (app.vault as unknown as { getAbstractFileByPath: unknown }).getAbstractFileByPath = (p: string) =>
      p === '笔记/index.base' ? { path: p, stat: { size: 24 } } : null;
    const plugin = makePlugin(app);
    plugin.repo = new BookRepo(plugin.store.get().books);
    await (plugin as unknown as { addPathsToShelf(paths: string[]): Promise<void> }).addPathsToShelf([
      '笔记/index.base',
    ]);
    const books = plugin.store.get().books as Array<{
      fileRef: { format: string; vaultPath: string };
      meta: { title: string };
    }>;
    expect(books).toHaveLength(1);
    expect(books[0]!.fileRef.format).toBe('base');
    expect(books[0]!.fileRef.vaultPath).toBe('笔记/index.base');
    expect(books[0]!.meta.title).toBe('index');
  });
  it('createEngine 为 base 返回专用引擎', () => {
    const app = makeApp();
    const engine = createEngine('base', app);
    expect(engine).toBeInstanceOf(BaseBookEngineHost);
    expect((engine as BaseBookEngineHost).isBase).toBe(true);
  });

  it('插件不把 .base 注册为 Obsidian 的默认打开扩展名', () => {
    const app = makeApp({ adapter: new FakeAdapter() });
    const plugin = makePlugin(app);
    const registerExtensions = vi.fn();
    plugin.registerExtensions = registerExtensions;
    (plugin as unknown as { registerBookFileExtensions(): void }).registerBookFileExtensions();
    const registered = registerExtensions.mock.calls.flatMap((c) => c[0] as string[]);
    expect(registered).not.toContain('base');
    expect(registered).toContain('epub');
    expect(registered).toContain('pdf');
  });
});
