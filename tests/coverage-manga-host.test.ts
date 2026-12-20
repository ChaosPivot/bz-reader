// @vitest-environment jsdom
import './helpers/globals-stub';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('obsidian', async () => await import('./helpers/obsidian-stub'));

const fake = vi.hoisted(() => ({
  views: [] as Array<Record<string, unknown>>,
  archive: { count: 2, entries: [{ name: 'ComicInfo.xml' }, { name: '001.jpg' }], pages: ['001.jpg', '002.jpg'], groups: [], text: vi.fn(async () => '<ComicInfo><ReadingDirection>rtl</ReadingDirection></ComicInfo>') },
}));

vi.mock('../src/engine/manga/archive', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    ComicArchive: class {
      count = fake.archive.count;
      entries = fake.archive.entries;
      pages = fake.archive.pages;
      groups = fake.archive.groups;
      text = fake.archive.text;
      async cover() { return null; }
    },
  };
});

vi.mock('../src/engine/manga/view', () => ({
  MangaView: class {
    opts: Record<string, (...args: never[]) => void>;
    calls: string[] = [];
    constructor(_c: HTMLElement, _a: unknown, _p: unknown, _i: unknown, opts: Record<string, (...args: never[]) => void>) {
      this.opts = opts;
      fake.views.push(this as never);
    }
    setDirection(d: string) { this.calls.push(`dir:${d}`); }
    goToPage(p: number, panel: number) { this.calls.push(`page:${p}:${panel}`); }
    goToPercent(f: number) { this.calls.push(`pct:${f}`); }
    async turn(d: number) { this.calls.push(`turn:${d}`); return d > 0; }
    async destroy() { this.calls.push('destroy'); }
    applyPrefs(p: { desktopTapTurn?: boolean }) { this.calls.push(`prefs:${JSON.stringify(p)}`); }
    toggleLayoutPanel(a: unknown) { this.calls.push(`layout:${JSON.stringify(a)}`); }
    toggleThumbs() { this.calls.push('thumbs'); }
    refreshLayoutPanel() { this.calls.push('refreshLayout'); }
  },
}));

import { FolderArchive, MangaEngineHost, folderComicPages } from '../src/engine/manga/host';
import { DEFAULT_PREFS } from '../src/data/prefs';

const adapter = {
  exists: vi.fn(async () => true),
  list: vi.fn(async () => ({ files: ['comic/p10.jpg', 'comic/p2.jpg', 'comic/x.txt', 'comic/p1.PNG'], folders: [] })),
  readBinary: vi.fn(async () => new ArrayBuffer(4)),
};

const app = { vault: { adapter } } as never;

const mountOpts = (over: Record<string, unknown> = {}) => ({
  prefs: { ...DEFAULT_PREFS, desktopTapTurn: true },
  ...over,
});

beforeEach(() => {
  fake.views.length = 0;
  adapter.exists.mockReset();
  adapter.exists.mockResolvedValue(true);
  adapter.list.mockReset();
  adapter.list.mockResolvedValue({ files: ['comic/p10.jpg', 'comic/p2.jpg', 'comic/x.txt', 'comic/p1.PNG'], folders: [] });
  adapter.readBinary.mockClear();
});

describe('漫画宿主与文件夹卷', () => {
  it('文件夹卷：排序、按需读取、封面与失败兜底', async () => {
    const pages = await folderComicPages(app, 'comic');
    expect(pages).toEqual(['p1.PNG', 'p2.jpg', 'p10.jpg']);

    const arc = new FolderArchive(app, 'comic/', pages);
    expect(arc.count).toBe(3);
    expect(await arc.text('x')).toBe('');
    const blob = await arc.blob('p2.jpg');
    expect(blob?.type).toContain('image');
    expect(await arc.blob('missing.jpg')).toBeNull();
    adapter.readBinary.mockRejectedValueOnce(new Error('boom'));
    expect(await arc.blob('p2.jpg')).toBeNull();
    expect(await arc.cover()).not.toBeNull();

    adapter.list.mockRejectedValueOnce(new Error('no dir'));
    expect(await folderComicPages(app, 'comic')).toEqual([]);
  });

  it('文件夹挂载：自然序、就绪、定位、状态与历史', async () => {
    const host = new MangaEngineHost(app);
    const onReady = vi.fn();
    const onRelocate = vi.fn();
    const onMangaViewState = vi.fn();
    const onHistoryChange = vi.fn();
    const container = document.createElement('div');
    container.textContent = '加载中';
    await host.mount(container, 'comic', mountOpts({
      mangaView: { page: 1, panel: 0 },
      onReady,
      onRelocate,
      onMangaViewState,
      onHistoryChange,
    }) as never);

    const view = fake.views[0] as unknown as { calls: string[]; opts: Record<string, (x: never) => void> };
    expect(container.textContent).toBe('');
    expect(view.calls).toContain('page:1:0');
    expect(host.loadPhase).toBe('render');
    expect(host.pageKey).toBe('manga:1');
    expect(host.contentRtl).toBe(true);

    const archive = { cover: async () => null };
    (view.opts.onReady as () => void)();
    expect(onReady).toHaveBeenCalled();
    expect(host.loadPhase).toBe('ready');

    (view.opts.onRelocate as (i: unknown) => void)({
      page: 1, percent: 50, cfi: 'manga/1', chapterIndex: 1, chapterTitle: '第二页', screen: 0, screens: 2, total: 3,
    });
    expect(onRelocate).toHaveBeenCalledWith(expect.objectContaining({ bookPage: 2, bookPages: 3, remainingSeconds: 0 }));
    expect(host.pageKey).toBe('manga:2');

    (view.opts.onViewState as (s: unknown) => void)({ spread: true });
    expect(onMangaViewState).toHaveBeenCalledWith({ spread: true });

    (view.opts.onTurn as (d: 'next') => void)('next');
    expect(host.contentRtl).toBe(true);
    expect(await host.next()).toBe(true);
    expect(await host.prev()).toBe(false);

    expect(await host.goToCfi('bad')).toBe(false);
    expect(await host.goToCfi('manga/1/0')).toBe(true);
    expect(onHistoryChange).toHaveBeenCalled();
    expect(host.historyUi.canBack()).toBe(true);

    expect(host.toc().length).toBe(3);
    expect(host.currentChapterHref()).toBe('manga/1');
    expect(host.currentText()).toBe('');
    expect(await host.search()).toEqual([]);
    expect(await host.exportChapters()).toEqual([]);

    host.mangaUi?.toggleLayout({ left: 1, top: 2, width: 3, height: 4 });
    host.mangaUi?.toggleThumbs();
    expect(view.calls.join('|')).toContain('layout:');
    expect(view.calls).toContain('thumbs');

    await host.start('manga/2/1', 0.3);
    expect(view.calls.join('|')).toContain('page:2:1');
    await host.start(undefined, 0.5);
    expect(view.calls.join('|')).toContain('pct:0.5');

    host.applyPrefs({ ...DEFAULT_PREFS, desktopTapTurn: false, manga: { ...DEFAULT_PREFS.manga, direction: 'ltr' } });
    expect(host.contentRtl).toBe(false);
    host.restoreMangaView(null);
    host.restoreMangaView({ page: 2, spread: true });
    await host.pulseAt('manga/0');
    host.setViewportWidth(100, 0);

    host.historyUi.back();
    expect(onHistoryChange).toHaveBeenCalled();

    await host.destroy();
    expect(view.calls).toContain('destroy');
    expect(host.loadPhase).toBe('idle');
    expect(host.mangaUi).toBeUndefined();
  });

  it('压缩包挂载：读 ComicInfo 方向，空包报错', async () => {
    adapter.exists.mockResolvedValue(false);
    const host = new MangaEngineHost(app);
    await host.mount(document.createElement('div'), 'book.cbz', mountOpts() as never);
    expect(fake.archive.text).toHaveBeenCalledWith('ComicInfo.xml');
    expect(host.loadPhase).toBe('render');
    expect(host.toc().length).toBe(2);

    fake.archive.count = 0;
    await expect(host.mount(document.createElement('div'), 'empty.cbz', mountOpts() as never)).rejects.toThrow('no images');
    fake.archive.count = 2;

    await host.destroy();
    expect(host.loadPhase).toBe('idle');
  });

  it('空文件夹与 list 失败都拒绝挂载', async () => {
    adapter.list.mockResolvedValueOnce({ files: ['comic/a.txt'], folders: [] });
    adapter.list.mockResolvedValueOnce({ files: ['comic/a.txt'], folders: [] });
    await expect(new MangaEngineHost(app).mount(document.createElement('div'), 'comic', mountOpts() as never))
      .rejects.toThrow('no images in comic folder');

    adapter.exists.mockResolvedValueOnce(true);
    adapter.list.mockRejectedValue(new Error('x'));
    adapter.readBinary.mockRejectedValueOnce(new Error('x'));
    await expect(new MangaEngineHost(app).mount(document.createElement('div'), 'comic', mountOpts() as never))
      .rejects.toThrow('x');
  });

  it('按书排版：恢复回调传到视图，resetBookLayout 清排版只留位置并重套全局', async () => {
    const host = new MangaEngineHost(app);
    const onResetBookLayout = vi.fn();
    await host.mount(document.createElement('div'), 'comic', mountOpts({
      hasBookLayout: () => true,
      onResetBookLayout,
      mangaView: { direction: 'ltr', spread: true, panels: true, page: 1, panel: 0 },
    }) as never);
    const view = fake.views[0] as unknown as {
      calls: string[];
      opts: { hasLayoutOverride?: () => boolean; onResetLayout?: () => void };
    };
    expect(view.opts.hasLayoutOverride?.()).toBe(true);
    view.opts.onResetLayout?.();
    expect(onResetBookLayout).toHaveBeenCalledTimes(1);

    view.calls.length = 0;
    host.resetBookLayout(DEFAULT_PREFS as never);
    /* 全局默认是 auto，ComicInfo 里写着 rtl → 回到 rtl；书级 ltr 不再生效 */
    expect(view.calls).toContain('dir:rtl');
    expect(view.calls).toContain('refreshLayout');
    const prefsCall = view.calls.filter((c) => c.startsWith('prefs:')).at(-1) ?? '';
    expect(prefsCall).not.toContain('"direction":"ltr"');
    expect(prefsCall).not.toContain('"panels":true');
  });
});