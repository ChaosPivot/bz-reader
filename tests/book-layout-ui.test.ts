import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDomStub } from './helpers/dom-stub';
import { makeApp, makePlugin, makeReaderView, stubHost, testBook } from './helpers/plugin-harness';
import { DEFAULT_PREFS, normalizePrefs } from '../src/data/prefs';
import { freezeBookTypography } from '../src/data/book-layout';
import { DEFAULT_SHELL_STATE, setState } from '../src/shell/state';
import { setShellSource, type ShellSource } from '../src/shell/source';
import { typographyFormHtml } from '../src/shell/overlay';
import { dispatchAction } from '../src/shell/actions';

let uninstall: () => void = () => undefined;

beforeEach(() => {
  uninstall = installDomStub();
});

afterEach(() => {
  uninstall();
  setShellSource(null);
  setState({ ...DEFAULT_SHELL_STATE });
  vi.restoreAllMocks();
});

function globalPrefs(patch: Record<string, unknown> = {}) {
  return normalizePrefs({
    ...DEFAULT_PREFS,
    fontSize: 18,
    lineHeight: 1.5,
    margin: 40,
    fontFamily: 'serif',
    align: 'left',
    layout: 'horizontal',
    columns: 2,
    flow: 'scroll',
    ...patch,
  });
}

function installSource(opts: {
  global?: ReturnType<typeof globalPrefs>;
  book?: Record<string, unknown>;
  openBookId?: string;
  setBookTypography?: ReturnType<typeof vi.fn>;
  resetBookTypography?: ReturnType<typeof vi.fn>;
  setPrefs?: ReturnType<typeof vi.fn>;
}) {
  const g = opts.global ?? globalPrefs();
  setShellSource({
    app: makeApp(),
    repo: {
      all: () => (opts.book ? [opts.book] : []),
      byId: (id: string) => (opts.book && (opts.book as { id?: string }).id === id ? opts.book : undefined),
    },
    store: { touch: vi.fn() },
    prefs: () => g,
    setPrefs: opts.setPrefs ?? vi.fn(),
    openBookId: () => opts.openBookId ?? '',
    openBook: () => undefined,
    setBookTypography: opts.setBookTypography,
    resetBookTypography: opts.resetBookTypography,
  } as unknown as ShellSource);
}

function bookWithTypo(mobileSlot = false) {
  const snap = freezeBookTypography(globalPrefs(), { fontSize: 22, flow: 'paged' });
  return {
    ...testBook('b1', '书'),
    typography: mobileSlot ? { mobile: snap } : { desktop: snap },
  };
}

describe('排版面板显示当前这本书的生效值', () => {
  it('本书有桌面快照：滑块显示书级值，且出现「恢复设置页排版」', () => {
    installSource({ book: bookWithTypo(), openBookId: 'b1' });
    const html = typographyFormHtml();
    expect(html).toMatch(/data-k="fontSize"[^>]*value="22"/);
    expect(html).toContain('data-act="resetbooklayout"');
    expect(html).toContain('恢复设置页排版');
  });

  it('没有书级快照：显示设置页全局值，不出现恢复按钮', () => {
    installSource({ book: testBook('b1', '书'), openBookId: 'b1' });
    const html = typographyFormHtml();
    expect(html).toMatch(/data-k="fontSize"[^>]*value="18"/);
    expect(html).not.toContain('data-act="resetbooklayout"');
  });

  it('没打开书时不出现恢复按钮', () => {
    installSource({ book: null, openBookId: '' });
    expect(typographyFormHtml()).not.toContain('data-act="resetbooklayout"');
  });

  it('手机书级快照只在手机平台显示；桌面仍用全局值', () => {
    installSource({ book: bookWithTypo(true), openBookId: 'b1' });
    const html = typographyFormHtml();
    expect(html).toMatch(/data-k="fontSize"[^>]*value="18"/);
    expect(html).not.toContain('data-act="resetbooklayout"');
  });
});

describe('排版面板的动作写书、设置页的动作写全局', () => {
  it('阅读页排版面板：改字号写这本书，不碰全局', () => {
    const setBookTypography = vi.fn();
    const setPrefs = vi.fn();
    installSource({ book: testBook('b1', '书'), openBookId: 'b1', setBookTypography, setPrefs });
    setState({ ...DEFAULT_SHELL_STATE, overlay: { kind: 'typography' } });
    const el = { dataset: { k: 'fontSize', v: '24' } } as unknown as HTMLElement;

    dispatchAction('setpref', el);

    expect(setBookTypography).toHaveBeenCalledWith('b1', { fontSize: 24 });
    expect(setPrefs).not.toHaveBeenCalled();
  });

  it('没有打开书时，排版面板的改动仍落到全局（不静默丢弃）', () => {
    const setBookTypography = vi.fn();
    const setPrefs = vi.fn();
    installSource({ book: null, openBookId: '', setBookTypography, setPrefs });
    setState({ ...DEFAULT_SHELL_STATE, overlay: { kind: 'typography' } });
    const el = { dataset: { k: 'fontSize', v: '24' } } as unknown as HTMLElement;

    dispatchAction('setpref', el);

    expect(setPrefs).toHaveBeenCalledWith({ fontSize: 24 });
    expect(setBookTypography).not.toHaveBeenCalled();
  });

  it('设置页的版式控件不是排版浮层：写全局', () => {
    const setBookTypography = vi.fn();
    const setPrefs = vi.fn();
    installSource({ book: testBook('b1', '书'), openBookId: 'b1', setBookTypography, setPrefs });
    setState({ ...DEFAULT_SHELL_STATE, overlay: null });
    const el = { dataset: { k: 'fontSize', v: '24' } } as unknown as HTMLElement;

    dispatchAction('setpref', el);

    expect(setPrefs).toHaveBeenCalledWith({ fontSize: 24 });
    expect(setBookTypography).not.toHaveBeenCalled();
  });

  it('设置页的其它缩放/开关动作（pdfZoom 等）仍写全局', () => {
    const setBookTypography = vi.fn();
    const setPrefs = vi.fn();
    installSource({ book: testBook('b1', '书'), openBookId: 'b1', setBookTypography, setPrefs });
    setState({ ...DEFAULT_SHELL_STATE, overlay: { kind: 'typography' } });
    const el = { dataset: { k: 'pdfZoom', v: 'page' } } as unknown as HTMLElement;

    dispatchAction('setpref', el);

    expect(setPrefs).toHaveBeenCalledWith({ pdfZoom: 'page' });
    expect(setBookTypography).not.toHaveBeenCalled();
  });

  it('排版面板的字体 / 对齐 / 方向 / 栏数 / 翻页同样写书', () => {
    const setBookTypography = vi.fn();
    const setPrefs = vi.fn();
    installSource({ book: testBook('b1', '书'), openBookId: 'b1', setBookTypography, setPrefs });
    setState({ ...DEFAULT_SHELL_STATE, overlay: { kind: 'typography' } });
    const cases: Array<[string, string, Record<string, unknown>]> = [
      ['fontFamily', 'sans', { fontFamily: 'sans' }],
      ['align', 'left', { align: 'left' }],
      ['layout', 'horizontal', { layout: 'horizontal' }],
      ['columns', '2', { columns: 2 }],
      ['flow', 'scroll', { flow: 'scroll' }],
      ['lineHeight', '1.8', { lineHeight: 1.8 }],
      ['margin', '48', { margin: 48 }],
    ];
    for (const [k, v, patch] of cases) {
      setBookTypography.mockClear();
      dispatchAction('setpref', { dataset: { k, v } } as unknown as HTMLElement);
      expect(setBookTypography).toHaveBeenCalledWith('b1', patch);
    }
    expect(setPrefs).not.toHaveBeenCalled();
  });

  it('恢复按钮：清掉本书覆盖', () => {
    const reset = vi.fn();
    installSource({ book: bookWithTypo(), openBookId: 'b1', resetBookTypography: reset });
    setState({ ...DEFAULT_SHELL_STATE, overlay: { kind: 'typography' } });

    dispatchAction('resetbooklayout', { dataset: {} } as unknown as HTMLElement);

    expect(reset).toHaveBeenCalledWith('b1');
  });
});

describe('插件 · 按书排版快照的固化与恢复', () => {
  it('第一次调整：把当前全局整套值固化，再套上本次改动', () => {
    const app = makeApp();
    const plugin = makePlugin(app);
    const book = testBook('b1', '书');
    plugin.store.data.books = [book];
    plugin.store.data.prefsDesktop = globalPrefs();

    plugin.setBookTypography('b1', { fontSize: 24 });

    const snapshot = book.typography.desktop;
    expect(snapshot.fontSize).toBe(24);
    expect(snapshot.lineHeight).toBe(1.5);
    expect(snapshot.margin).toBe(40);
    expect(snapshot.fontFamily).toBe('serif');
    expect(snapshot.flow).toBe('scroll');
    expect(plugin.store.touch).toHaveBeenCalled();
  });

  it('之后再调只改这本书；设置页改全局不再影响它', () => {
    const app = makeApp();
    const plugin = makePlugin(app);
    const book = testBook('b1', '书');
    plugin.store.data.books = [book];
    plugin.store.data.prefsDesktop = globalPrefs();

    plugin.setBookTypography('b1', { fontSize: 24 });
    plugin.setBookTypography('b1', { margin: 60 });
    expect(book.typography.desktop.fontSize).toBe(24);
    expect(book.typography.desktop.margin).toBe(60);
    expect(book.typography.desktop.lineHeight).toBe(1.5);

    plugin.setPrefs({ fontSize: 30, lineHeight: 1.9 });
    expect(book.typography.desktop.fontSize).toBe(24);
    expect(book.typography.desktop.lineHeight).toBe(1.5);
    expect(plugin.currentPrefs().fontSize).toBe(30);
  });

  it('恢复：只清当前平台那一槽，回到全局；另一平台还在', () => {
    const app = makeApp();
    const plugin = makePlugin(app);
    const mobileSnap = freezeBookTypography(globalPrefs(), { fontSize: 15 });
    const book = { ...testBook('b1', '书'), typography: { mobile: mobileSnap } };
    plugin.store.data.books = [book];
    plugin.store.data.prefsDesktop = globalPrefs();

    plugin.setBookTypography('b1', { fontSize: 24 });
    expect(book.typography.desktop.fontSize).toBe(24);
    expect(book.typography.mobile.fontSize).toBe(15);

    plugin.resetBookTypography('b1');
    expect(book.typography.desktop).toBeUndefined();
    expect(book.typography.mobile.fontSize).toBe(15);

    plugin.resetBookTypography('b1');
    expect(book.typography).toEqual({ mobile: mobileSnap });
  });

  it('写书快照会通知已打开的阅读视图重算（updatePrefs 收到全局值）', () => {
    const app = makeApp();
    const plugin = makePlugin(app);
    const book = testBook('b1', '书');
    plugin.store.data.books = [book];
    plugin.store.data.prefsDesktop = globalPrefs();
    const { view } = makeReaderView(app);
    const update = vi.spyOn(view, 'updatePrefs').mockImplementation(() => undefined);
    app.workspace.getLeavesOfType = () => [{ view }] as never;

    plugin.setBookTypography('b1', { fontSize: 24 });

    expect(update).toHaveBeenCalledTimes(1);
    expect((update.mock.calls[0][0] as { fontSize: number }).fontSize).toBe(18);
  });

  it('不存在的书 / 空改动不写盘', () => {
    const app = makeApp();
    const plugin = makePlugin(app);
    plugin.setBookTypography('nope', { fontSize: 24 });
    expect(plugin.store.touch).not.toHaveBeenCalled();

    const book = testBook('b1', '书');
    plugin.store.data.books = [book];
    plugin.setBookTypography('b1', {} as never);
    expect(book.typography).toBeUndefined();
    expect(plugin.store.touch).not.toHaveBeenCalled();
  });
});

describe('阅读视图：合并书级快照', () => {
  function viewWithBook(
    book: Record<string, unknown>,
    extraHost: Record<string, unknown> = {},
    storeData: Record<string, unknown> = {},
  ) {
    const app = makeApp();
    const { view } = makeReaderView(app, '', storeData);
    stubHost(view);
    (view as unknown as { book: unknown }).book = book;
    const applyPrefs = vi.fn();
    const host = (view as unknown as { host: Record<string, unknown> }).host;
    host.applyPrefs = applyPrefs;
    Object.assign(host, extraHost);
    return { view, applyPrefs };
  }

  it('有书级快照：updatePrefs 收到全局值，实际生效的仍是书级值', () => {
    const snap = freezeBookTypography(globalPrefs(), { fontSize: 22, lineHeight: 1.8 });
    const book = { ...testBook('b1', '书'), typography: { desktop: snap } };
    const { view, applyPrefs } = viewWithBook(book);

    view.updatePrefs(globalPrefs({ fontSize: 16, margin: 20 }));

    const prefs = (view as unknown as { prefs: { fontSize: number; lineHeight: number; margin: number } }).prefs;
    expect(prefs.fontSize).toBe(22);
    expect(prefs.lineHeight).toBe(1.8);
    /* 整套已固化：全局把页边距改成 20 也不影响这本书 */
    expect(prefs.margin).toBe(40);
    expect(applyPrefs).toHaveBeenCalledTimes(1);
    expect((applyPrefs.mock.calls[0][0] as { fontSize: number }).fontSize).toBe(22);
  });

  it('没快照的书跟着全局变', () => {
    const { view } = viewWithBook(testBook('b1', '书'));
    view.updatePrefs(globalPrefs({ fontSize: 16 }));
    expect((view as unknown as { prefs: { fontSize: number } }).prefs.fontSize).toBe(16);
  });

  it('PDF 书：书级固化的单双页 / 缩放 / 翻页盖住全局', () => {
    const book = {
      ...testBook('b1', '书.pdf'),
      fileRef: { vaultPath: '书.pdf', format: 'pdf', size: 1 },
      pdfView: { rotation: 90, spread: true, zoom: 'page' as const, flow: 'paged' as const },
    };
    const setSpread = vi.fn();
    const { view, applyPrefs } = viewWithBook(book, {
      isPdf: true,
      pdfUi: { setSpread },
    });

    /* 先把当前生效值同步一次（首次从默认值对齐会推给视图，属正常），
       再模拟设置页改全局：书级快照已固化，不该再动这本 PDF 的单双页 */
    view.updatePrefs(globalPrefs({ pdfSpread: false, pdfZoom: 'width', pdfFlow: 'scroll' }));
    setSpread.mockClear();

    view.updatePrefs(globalPrefs({ pdfSpread: false, pdfZoom: 'width', pdfFlow: 'scroll', fontSize: 20 }));

    const prefs = (view as unknown as { prefs: { pdfSpread: boolean; pdfZoom: string; pdfFlow: string } }).prefs;
    expect(prefs.pdfSpread).toBe(true);
    expect(prefs.pdfZoom).toBe('page');
    expect(prefs.pdfFlow).toBe('paged');
    expect(setSpread).not.toHaveBeenCalled();
  });

  it('阅读视图的恢复：PDF 删快照、按全局重新应用', () => {
    const book = {
      ...testBook('b1', '书.pdf'),
      fileRef: { vaultPath: '书.pdf', format: 'pdf', size: 1 },
      pdfView: { rotation: 90, spread: true, zoom: 'page' as const, flow: 'paged' as const },
    };
    const resetBookLayout = vi.fn();
    const { view } = viewWithBook(
      book,
      { isPdf: true, resetBookLayout },
      { prefsDesktop: globalPrefs({ pdfSpread: false, pdfZoom: 'width', pdfFlow: 'scroll' }) },
    );
    expect((view as unknown as { book: { pdfView?: unknown } }).book.pdfView).toBeTruthy();

    (view as unknown as { resetBookLayout(): void }).resetBookLayout();

    expect((view as unknown as { book: { pdfView?: unknown } }).book.pdfView).toBeUndefined();
    expect(resetBookLayout).toHaveBeenCalledTimes(1);
    const passed = resetBookLayout.mock.calls[0][0] as { pdfSpread: boolean; pdfFlow: string; pdfZoom: string };
    expect(passed.pdfSpread).toBe(false);
    expect(passed.pdfFlow).toBe('scroll');
    expect(passed.pdfZoom).toBe('width');
  });

  it('阅读视图的恢复：漫画只清排版字段，保留读到第几页 / 第几格', () => {
    const book = {
      ...testBook('b1', '书.cbz'),
      fileRef: { vaultPath: '书.cbz', format: 'cbz', size: 1 },
      mangaView: {
        direction: 'ltr',
        spread: true,
        fit: 'width' as const,
        zoom: 2,
        panels: true,
        brightness: 1.2,
        page: 7,
        panel: 2,
      },
    };
    const resetBookLayout = vi.fn();
    const { view } = viewWithBook(book, { isManga: true, resetBookLayout });

    (view as unknown as { resetBookLayout(): void }).resetBookLayout();

    const mv = (view as unknown as { book: { mangaView?: Record<string, unknown> } }).book.mangaView;
    expect(mv).toEqual({ page: 7, panel: 2 });
    expect(resetBookLayout).toHaveBeenCalledTimes(1);
  });
});
