import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, normalizePrefs, type ReaderPrefs } from '../src/data/prefs';
import {
  TYPOGRAPHY_KEYS,
  applyBookTypography,
  freezeBookTypography,
  normalizeBookTypographyState,
  normalizePdfView,
  normalizeTypographyPatch,
  typographySnapshot,
  withBookLayout,
} from '../src/data/book-layout';

const globalPrefs = (patch: Partial<ReaderPrefs> = {}): ReaderPrefs =>
  normalizePrefs({
    fontSize: 18,
    lineHeight: 1.5,
    margin: 40,
    fontFamily: 'serif',
    align: 'left',
    layout: 'vertical',
    columns: 2,
    flow: 'scroll',
    accent: 'indigo',
    ttsRate: 1.4,
    pageLabel: 'chapter',
    pageAnimation: true,
    keepAwake: true,
    ...patch,
  });

const PDF_BOOK = { fileRef: { format: 'pdf' as const } };
const EPUB_BOOK = { fileRef: { format: 'epub' as const } };

describe('排版快照：只认阅读页排版面板的八项', () => {
  it('快照取八项，不带强调色、朗读、页码等其它偏好', () => {
    const snap = typographySnapshot(globalPrefs());
    expect(Object.keys(snap).sort()).toEqual([...TYPOGRAPHY_KEYS].sort());
    expect(snap).toEqual({
      fontSize: 18,
      lineHeight: 1.5,
      margin: 40,
      fontFamily: 'serif',
      align: 'left',
      layout: 'vertical',
      columns: 2,
      flow: 'scroll',
    });
    expect(Object.keys(snap)).not.toContain('accent');
    expect(Object.keys(snap)).not.toContain('ttsRate');
  });

  it('第一次调整：把当时整套全局值固化，再套上本次改动', () => {
    const snap = freezeBookTypography(globalPrefs(), { fontSize: 22 });
    expect(snap).toEqual({
      fontSize: 22,
      lineHeight: 1.5,
      margin: 40,
      fontFamily: 'serif',
      align: 'left',
      layout: 'vertical',
      columns: 2,
      flow: 'scroll',
    });
  });

  it('固化时也夹范围：越界的本次改动不会写进快照', () => {
    const snap = freezeBookTypography(globalPrefs(), { fontSize: 999, margin: -3, columns: 9 as never });
    expect(snap.fontSize).toBe(30);
    expect(snap.margin).toBe(8);
    expect(snap.columns).toBe(2);
  });
});

describe('应用书级排版覆盖', () => {
  it('书级快照盖住八项，其它偏好仍取全局', () => {
    const snapshot = freezeBookTypography(globalPrefs(), { fontSize: 22, align: 'justify' });
    const out = applyBookTypography(globalPrefs(), snapshot);
    expect(out.fontSize).toBe(22);
    expect(out.align).toBe('justify');
    expect(out.lineHeight).toBe(1.5);
    expect(out.accent).toBe('indigo');
    expect(out.ttsRate).toBe(1.4);
    expect(out.pageAnimation).toBe(true);
    expect(out.keepAwake).toBe(true);
  });

  it('没有快照时原样是全局', () => {
    const g = globalPrefs();
    const out = applyBookTypography(g, undefined);
    expect(out).toEqual(g);
    expect(out).not.toBe(g);
  });

  it('快照缺的项按全局补齐，坏的项忽略', () => {
    const out = applyBookTypography(globalPrefs(), {
      fontSize: 24,
      lineHeight: 'bad' as never,
      columns: 3 as never,
    });
    expect(out.fontSize).toBe(24);
    expect(out.lineHeight).toBe(1.5);
    expect(out.columns).toBe(2);
  });
});

describe('按平台存两份（桌面 / 手机互不影响）', () => {
  it('withBookLayout 桌面取 desktop、手机取 mobile', () => {
    const book = {
      fileRef: { format: 'epub' as const },
      typography: {
        desktop: freezeBookTypography(globalPrefs(), { fontSize: 24, flow: 'paged' }),
        mobile: freezeBookTypography(globalPrefs(), { fontSize: 15 }),
      },
    };
    const desktop = withBookLayout(globalPrefs(), book, false);
    const mobile = withBookLayout(globalPrefs(), book, true);
    expect(desktop.fontSize).toBe(24);
    expect(desktop.flow).toBe('paged');
    expect(mobile.fontSize).toBe(15);
    expect(mobile.flow).toBe('scroll');
  });

  it('只调过桌面，手机仍走全局', () => {
    const book = {
      fileRef: { format: 'txt' as const },
      typography: {
        desktop: freezeBookTypography(globalPrefs(), { fontSize: 24 }),
      },
    };
    const mobile = withBookLayout(globalPrefs(), book, true);
    expect(mobile.fontSize).toBe(18);
    expect(mobile.margin).toBe(40);
  });

  it('书没有排版快照时全局生效', () => {
    const g = globalPrefs();
    expect(withBookLayout(g, { fileRef: { format: 'epub' as const } }, false)).toEqual(g);
    expect(withBookLayout(g, null, true)).toEqual(g);
  });
});

describe('数据归一化：坏 JSON 不污染', () => {
  it('normalizeTypographyPatch 只收认识的键，夹范围并按步长取整', () => {
    const patch = normalizeTypographyPatch({
      fontSize: 30.6,
      lineHeight: 9,
      margin: 4,
      fontFamily: 'comic',
      align: 'center',
      layout: 'diagonal',
      columns: 2,
      flow: 'nope',
      ttsRate: 2,
    });
    expect(patch).toEqual({ fontSize: 30, lineHeight: 2.4, margin: 8, columns: 2 });
  });

  it('行距按 0.05 存，枚举只认白名单', () => {
    expect(normalizeTypographyPatch({ lineHeight: 1.65 }).lineHeight).toBe(1.65);
    expect(normalizeTypographyPatch({ fontFamily: 'sans' }).fontFamily).toBe('sans');
    expect(normalizeTypographyPatch({ align: 'left' }).align).toBe('left');
    expect(normalizeTypographyPatch({ layout: 'horizontal' }).layout).toBe('horizontal');
    expect(normalizeTypographyPatch({ flow: 'paged' }).flow).toBe('paged');
    expect(normalizeTypographyPatch({ columns: 1 }).columns).toBe(1);
  });

  it('没有任何合法项时返回空对象', () => {
    expect(normalizeTypographyPatch(null)).toEqual({});
    expect(normalizeTypographyPatch({ accent: 'moss' })).toEqual({});
  });

  it('normalizeBookTypographyState 只留两槽，至少有一项才保留', () => {
    expect(normalizeBookTypographyState(null)).toBeUndefined();
    expect(normalizeBookTypographyState({ desktop: { accent: 'moss' } })).toBeUndefined();
    const state = normalizeBookTypographyState({
      desktop: { fontSize: 999, lineHeight: 'bad' },
      mobile: { flow: 'scroll' },
      other: { fontSize: 20 },
    });
    expect(state).toEqual({
      desktop: { fontSize: 30 },
      mobile: { flow: 'scroll' },
    });
  });
});

describe('PDF 书级版面覆盖', () => {
  it('旧 pdfView（只有旋转 / 单双页）：单双页按书，缩放与翻页仍跟全局', () => {
    const g = globalPrefs({ pdfSpread: false, pdfZoom: 'auto', pdfFlow: 'scroll' });
    const out = withBookLayout(g, { ...PDF_BOOK, pdfView: { rotation: 90, spread: true } }, false);
    expect(out.pdfSpread).toBe(true);
    expect(out.pdfZoom).toBe('auto');
    expect(out.pdfFlow).toBe('scroll');
  });

  it('固化后的 pdfView：四项都按书，全局怎么改都不影响', () => {
    const g = globalPrefs({ pdfSpread: false, pdfZoom: 'width', pdfFlow: 'scroll' });
    const book = {
      ...PDF_BOOK,
      pdfView: { rotation: 90, spread: true, zoom: 'page' as const, flow: 'paged' as const },
    };
    const out = withBookLayout(g, book, false);
    expect(out.pdfSpread).toBe(true);
    expect(out.pdfZoom).toBe('page');
    expect(out.pdfFlow).toBe('paged');
    expect(out.fontSize).toBe(18);
  });

  it('没有 pdfView 的 PDF 书走全局默认', () => {
    const g = globalPrefs({ pdfSpread: true, pdfZoom: 'page', pdfFlow: 'paged' });
    const out = withBookLayout(g, { ...PDF_BOOK }, false);
    expect(out.pdfSpread).toBe(true);
    expect(out.pdfZoom).toBe('page');
    expect(out.pdfFlow).toBe('paged');
  });

  it('非 PDF 书忽略 pdfView 字段', () => {
    const g = globalPrefs({ pdfSpread: false });
    const out = withBookLayout(
      g,
      { ...EPUB_BOOK, pdfView: { rotation: 90, spread: true } },
      false,
    );
    expect(out.pdfSpread).toBe(false);
  });

  it('normalizePdfView 规整角度与枚举', () => {
    expect(normalizePdfView({ rotation: 100, spread: true, zoom: 'page', flow: 'paged' })).toEqual({
      rotation: 90,
      spread: true,
      zoom: 'page',
      flow: 'paged',
    });
    expect(normalizePdfView({ rotation: -90, spread: false, zoom: 'nope', flow: 'nope' })).toEqual({
      rotation: 270,
      spread: false,
    });
    expect(normalizePdfView(null)).toBeUndefined();
  });
});

describe('默认值没被测试污染', () => {
  it('DEFAULT_PREFS 的排版项仍是出厂值', () => {
    expect(DEFAULT_PREFS.fontSize).toBe(26);
    expect(DEFAULT_PREFS.flow).toBe('paged');
  });
});
