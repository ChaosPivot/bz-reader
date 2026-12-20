import { describe, expect, it } from 'vitest';
import { sanitizeDataDetailed } from '../src/data/store';
import { hasMangaLayoutOverride, normalizeMangaView } from '../src/engine/manga/settings';

function rawBook(extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id: 'b1',
    meta: { title: '书' },
    fileRef: { vaultPath: '书.epub', format: 'epub', size: 1 },
    reading: {
      position: { percent: 0 },
      stats: { totalReadTime: 0, lastReadTime: 0 },
      sessions: [],
    },
    notes: { highlights: [], excerpts: [], bookmarks: [] },
    addedAt: 1,
    updatedAt: 1,
    ...extra,
  };
}

function rebuild(extra: Record<string, unknown>): Record<string, unknown> {
  const r = sanitizeDataDetailed({ version: 1, schemaVersion: 4, books: [rawBook(extra)] });
  expect(r).toBeTruthy();
  expect(r?.data.books).toHaveLength(1);
  return r?.data.books[0] as unknown as Record<string, unknown>;
}

describe('读盘重建 · 按书排版快照不能丢', () => {
  it('typography 桌面 / 手机两槽都保留，坏值夹回范围，其它键丢掉', () => {
    const book = rebuild({
      typography: {
        desktop: { fontSize: 999, fontFamily: 'serif', accent: 'moss' },
        mobile: { fontSize: 16, flow: 'scroll' },
      },
    });
    expect(book.typography).toEqual({
      desktop: { fontSize: 30, fontFamily: 'serif' },
      mobile: { fontSize: 16, flow: 'scroll' },
    });
  });

  it('typography 没有合法项时不留空壳', () => {
    const book = rebuild({ typography: { desktop: { accent: 'moss' }, mobile: 3 } });
    expect(book.typography).toBeUndefined();
  });

  it('pdfView：新增的缩放档 / 翻页一起保留；旧的两项也照旧', () => {
    const book = rebuild({
      pdfView: { rotation: 450, spread: true, zoom: 'page', flow: 'paged', junk: 1 },
    });
    expect(book.pdfView).toEqual({ rotation: 90, spread: true, zoom: 'page', flow: 'paged' });

    const old = rebuild({ pdfView: { rotation: 0, spread: false } });
    expect(old.pdfView).toEqual({ rotation: 0, spread: false });
  });

  it('mangaView 整份保留（含逐格 / 裁边 / 调色与位置），坏值规整', () => {
    const book = rebuild({
      mangaView: {
        direction: 'ltr',
        spread: true,
        flow: 'webtoon',
        fit: 'width',
        zoom: 2,
        offset: 1,
        page: 3,
        panel: -1,
        panels: true,
        crop: true,
        brightness: 1.2,
        contrast: 1.1,
        gamma: 1.5,
        extra: 'x',
      },
    });
    expect(book.mangaView).toEqual({
      direction: 'ltr',
      spread: true,
      flow: 'webtoon',
      fit: 'width',
      zoom: 2,
      offset: 1,
      page: 3,
      panel: -1,
      panels: true,
      crop: true,
      brightness: 1.2,
      contrast: 1.1,
      gamma: 1.5,
    });
  });

  it('mangaView 坏值夹范围 / 枚举非法丢掉', () => {
    const book = rebuild({
      mangaView: { direction: 'sideways', spread: true, zoom: 99, gamma: -5, page: -10 },
    });
    expect(book.mangaView).toEqual({ spread: true, zoom: 8, gamma: 0.3, page: 0 });
  });
});

describe('漫画按书排版：哪些字段算覆盖', () => {
  it('新增面板字段一起归一化', () => {
    expect(
      normalizeMangaView({ panels: true, crop: false, brightness: 1.4, contrast: 0.9, gamma: 1.3 }),
    ).toEqual({ panels: true, crop: false, brightness: 1.4, contrast: 0.9, gamma: 1.3 });
  });

  it('只有阅读位置不算排版覆盖；排版字段任意一个就算', () => {
    expect(hasMangaLayoutOverride({ page: 4, panel: 1 })).toBe(false);
    expect(hasMangaLayoutOverride(undefined)).toBe(false);
    expect(hasMangaLayoutOverride({ page: 4, panels: true })).toBe(true);
    expect(hasMangaLayoutOverride({ direction: 'ltr' })).toBe(true);
    expect(hasMangaLayoutOverride({ brightness: 1.2 })).toBe(true);
  });
});
