/* ============================================================
 * 漫画模式 · 版面算术（engine/manga/layout.ts 的红灯测试）
 *
 * 全部是纯函数：这一层不碰 DOM / canvas / 图片文件，把「哪几张图组成
 * 一屏」「分格怎么切、按什么顺序读」「缩放到多大」都抽成算术，才能在
 * 没有 jsdom 的 node 测试里钉住真机上最容易错的那些边界。
 * ============================================================ */
import { describe, expect, it } from 'vitest';
import { resolveDirection } from '../src/engine/manga/settings';
import {
  buildScreens,
  clampPan,
  continuousCellSize,
  cropInsets,
  detectBands,
  detectPanels,
  effectiveFit,
  filterCss,
  fitScale,
  mangaLocator,
  mangaRectLocator,
  naturalCompare,
  panelOrder,
  parseMangaLocator,
  readingDirectionFromComicInfo,
  screenOfPage,
  sortPageNames,
  turnScreen,
  type MangaPage,
  type SpreadOptions,
} from '../src/engine/manga/layout';

const OPT: SpreadOptions = {
  direction: 'rtl',
  spread: false,
  splitWide: false,
  coverAlone: true,
  offset: 0,
  wideRatio: 1.4,
  webtoon: false,
};

const pages = (n: number, w = 800, h = 1200): MangaPage[] =>
  Array.from({ length: n }, (_, i) => ({ name: `p${String(i + 1).padStart(3, '0')}.jpg`, width: w, height: h }));

describe('页序：自然排序，不能让 p10 排在 p2 前面', () => {
  it('按数字段比较', () => {
    expect(naturalCompare('p2.jpg', 'p10.jpg')).toBeLessThan(0);
    expect(naturalCompare('p10.jpg', 'p2.jpg')).toBeGreaterThan(0);
    expect(naturalCompare('p2.jpg', 'p2.jpg')).toBe(0);
  });
  it('一整卷按数字排', () => {
    expect(sortPageNames(['p10.jpg', 'p2.jpg', 'p1.jpg', 'p20.jpg', 'p3.jpg'])).toEqual([
      'p1.jpg', 'p2.jpg', 'p3.jpg', 'p10.jpg', 'p20.jpg',
    ]);
  });
});

describe('组屏：单页 / 双页 / 封面单独 / 方向 / 错页校正', () => {
  it('单页：一图一屏，五页五屏', () => {
    expect(buildScreens(pages(5), OPT).map((s) => s.pages)).toEqual([[0], [1], [2], [3], [4]]);
  });
  it('双页：封面单独占一屏，之后 2-3、4-5 成对，不整体错开一页', () => {
    expect(buildScreens(pages(6), { ...OPT, spread: true }).map((s) => s.pages)).toEqual([
      [0], [1, 2], [3, 4], [5],
    ]);
  });
  it('右到左：阅读顺序不变，但显示顺序左右对调（右页在右）', () => {
    const rtl = buildScreens(pages(4), { ...OPT, spread: true })[1];
    const ltr = buildScreens(pages(4), { ...OPT, spread: true, direction: 'ltr' })[1];
    expect(rtl.pages).toEqual([1, 2]);
    expect(rtl.visual).toEqual([2, 1]);
    expect(ltr.visual).toEqual([1, 2]);
  });
  it('封面不单独时第一屏就是 0-1（美漫常见）', () => {
    expect(buildScreens(pages(4), { ...OPT, spread: true, coverAlone: false })[0].pages).toEqual([0, 1]);
  });
  it('错一页校正：移一格后配对回到 0-1、2-3、4-5', () => {
    expect(buildScreens(pages(6), { ...OPT, spread: true, offset: 1 }).map((s) => s.pages)).toEqual([
      [0, 1], [2, 3], [4, 5],
    ]);
  });
  it('条漫：一页一屏连续排，进度才能跟着滚动走', () => {
    /* 2026-11-24：全卷拼成一整屏时当前页取自屏的首个原图序号，永远是第 1 页，
       进度 / 书签 / 跳页全错。视觉上的「不留空隙」靠屏与屏没有间距，
       不靠合成一个屏。 */
    const s = buildScreens(pages(4), { ...OPT, webtoon: true });
    expect(s.map((x) => x.pages)).toEqual([[0], [1], [2], [3]]);
  });
  it('宽图拆半：两半仍锚在同一张原图上，右到左时右半先读', () => {
    const wide: MangaPage[] = [
      { name: 'a.jpg', width: 800, height: 1200 },
      { name: 'b.jpg', width: 2000, height: 1200 },
    ];
    const s = buildScreens(wide, { ...OPT, splitWide: true });
    expect(s.map((x) => x.pages)).toEqual([[0], [1], [1]]);
    expect(s.flatMap((x) => x.halves ?? [])).toEqual(['full', 'right', 'left']);
    expect(buildScreens(wide, { ...OPT, splitWide: true, direction: 'ltr' })[1].halves).toEqual(['left']);
  });
  it('空书不炸', () => {
    expect(buildScreens([], OPT)).toEqual([]);
  });

  /**
   * 2026-11-22 手机双页真机：左边一页按原图 1200px 撑爆视口，右边那页才是
   * 适配后的 390px。根因有两个，都出在「同一张宽图拆成两半、同屏显示」：
   *   · 视图按 `pages.indexOf(page)` 反查 half，重复页永远拿到第一个 →
   *     两格都按右半画；
   *   · cells 按 page 索引，后一格覆盖前一格 → 落单的格子没人写 style.width。
   * 所以屏里必须带一份「与视觉顺序一一对应的显示单元」，每格自己的 half
   * 自己带着走；同一屏出现两格同页时，必须是一左一右。
   */
  it('拆半同屏：每格自带 half，两格一左一右，视觉顺序与显示单元对齐', () => {
    const wide: MangaPage[] = [
      { name: 'a.jpg', width: 800, height: 1200 },
      { name: 'b.jpg', width: 2000, height: 1200 },
      { name: 'c.jpg', width: 800, height: 1200 },
      { name: 'd.jpg', width: 2000, height: 1200 },
    ];
    for (const direction of ['rtl', 'ltr'] as const) {
      for (const spread of [true, false]) {
        const screens = buildScreens(wide, { ...OPT, splitWide: true, spread, direction });
        for (const s of screens) {
          expect(s.units.length).toBe(s.visual.length);
          expect(s.units.map((u) => u.page)).toEqual(s.visual);
          const byPage = new Map<number, string[]>();
          for (const u of s.units) {
            const list = byPage.get(u.page) ?? [];
            list.push(u.half);
            byPage.set(u.page, list);
          }
          for (const halves of byPage.values()) {
            if (halves.length > 1) expect(new Set(halves).size).toBe(2);
          }
        }
      }
    }
  });
});

describe('屏与页互查、翻屏', () => {
  const s = buildScreens(pages(6), { ...OPT, spread: true });
  it('拆半后的每一半都能查回自己所在的屏', () => {
    expect(screenOfPage(s, 0)).toBe(0);
    expect(screenOfPage(s, 1)).toBe(1);
    expect(screenOfPage(s, 2)).toBe(1);
    expect(screenOfPage(s, 5)).toBe(3);
  });
  it('翻屏按屏走，到头夹住不越界', () => {
    expect(turnScreen(0, 4, 1)).toBe(1);
    expect(turnScreen(3, 4, 1)).toBe(3);
    expect(turnScreen(0, 4, -1)).toBe(0);
    expect(turnScreen(2, 4, -1)).toBe(1);
  });
});

describe('分格：按白沟切、按阅读方向排、认不准退回整页', () => {
  const gap = (n: number) => Array.from({ length: n }, () => 1);
  const ink = (n: number) => Array.from({ length: n }, () => 0);
  it('连续白行切成带，短于最小间隔的噪点不算', () => {
    expect(detectBands([...ink(10), ...gap(4), ...ink(10)], 0.9, 3)).toEqual([[0, 10], [14, 24]]);
    expect(detectBands([...ink(10), 1, ...ink(10)], 0.9, 3)).toEqual([[0, 21]]);
  });
  it('两行两列：日漫从右上开始，美漫从左上开始', () => {
    const rects = [
      { x: 0, y: 0, w: 0.5, h: 0.5 }, { x: 0.5, y: 0, w: 0.5, h: 0.5 },
      { x: 0, y: 0.5, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
    ];
    expect(panelOrder(rects, 'rtl')).toEqual([1, 0, 3, 2]);
    expect(panelOrder(rects, 'ltr')).toEqual([0, 1, 2, 3]);
  });
  it('跨行的大格跟着它所在的行走，不按 x 硬排', () => {
    const rects = [
      { x: 0, y: 0, w: 1, h: 0.5 },
      { x: 0, y: 0.5, w: 0.5, h: 0.5 }, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 },
    ];
    expect(panelOrder(rects, 'rtl')).toEqual([0, 2, 1]);
  });
  it('整页几乎全白（没有白沟）时返回空数组，交给视图退回整页', () => {
    expect(detectPanels(gap(20), gap(20), 20, 20)).toEqual([]);
  });
  it('一条竖白沟把页面切成左右两格', () => {
    const out = detectPanels(ink(20), [...ink(8), ...gap(3), ...ink(9)], 20, 20);
    expect(out).toHaveLength(2);
    expect(out[0].x).toBeLessThan(out[1].x);
  });
  it('分格数离谱时认输，返回空', () => {
    const alt = Array.from({ length: 100 }, (_, i) => (i % 2 ? 1 : 0));
    expect(detectPanels(alt, alt, 100, 100)).toEqual([]);
  });
});

describe('自动裁白边：只裁四周整体留白，不碰页内白格', () => {
  it('上下左右各两格白边', () => {
    expect(cropInsets([1, 1, 0, 0, 0, 1, 1], [1, 1, 0, 0, 1, 1])).toEqual({
      top: 2, bottom: 2, left: 2, right: 2,
    });
  });
  it('没有白边时四边都是 0', () => {
    expect(cropInsets([0, 0, 0], [0, 0, 0])).toEqual({ top: 0, bottom: 0, left: 0, right: 0 });
  });
});

describe('缩放适配、平移边界、画质滤镜', () => {
  it('适应屏幕取较小的比例，铺满取较大', () => {
    expect(fitScale('screen', 1000, 2000, 500, 500)).toBeCloseTo(0.25);
    expect(fitScale('width', 1000, 2000, 500, 500)).toBeCloseTo(0.5);
    expect(fitScale('height', 1000, 2000, 500, 500)).toBeCloseTo(0.25);
    expect(fitScale('fill', 1000, 2000, 500, 500)).toBeCloseTo(0.5);
    expect(fitScale('original', 1000, 2000, 500, 500)).toBe(1);
  });
  it('智能适配：宽图按宽度，小图不放大糊掉', () => {
    expect(fitScale('smart', 2000, 500, 500, 500)).toBeCloseTo(0.25);
    expect(fitScale('smart', 400, 200, 500, 500)).toBeCloseTo(1);
  });
  it('平移夹在「图片放大后能露出的范围」里，不会拖出空白', () => {
    expect(clampPan(999, -999, 2, 1000, 1000, 500, 500)).toEqual({ x: 750, y: -750 });
    expect(clampPan(0, 0, 0.5, 1000, 1000, 500, 500)).toEqual({ x: 0, y: 0 });
  });
  it('滤镜带 gamma 时走 SVG 滤镜引用，不带时纯 CSS', () => {
    expect(filterCss(1.2, 1.1, 1)).toContain('brightness');
    expect(filterCss(1, 1, 1)).toBe('');
    expect(filterCss(1, 1, 1.2)).toContain('url(');
  });
});

describe('定位串：锚在原图序号上，拆页 / 分格都不改存档', () => {
  it('页与格往返', () => {
    expect(parseMangaLocator(mangaLocator(17, 3))).toEqual({ page: 17, panel: 3 });
    expect(parseMangaLocator(mangaLocator(0))).toEqual({ page: 0, panel: -1 });
  });
  it('不认别处的定位串，也不认负数', () => {
    expect(parseMangaLocator('pdf/3/1-2')).toBeNull();
    expect(parseMangaLocator('manga/-1')).toBeNull();
    expect(parseMangaLocator('manga/abc')).toBeNull();
  });
  it('画框矩形：manga/<页>/r= 往返，口径与 PDF 框选一致（四位小数）', () => {
    const loc = mangaRectLocator(5, { left: 0.1, top: 0.2, width: 0.3, height: 0.4 });
    expect(loc).toBe('manga/5/r=0.1000,0.2000,0.3000,0.4000');
    expect(parseMangaLocator(loc)).toEqual({
      page: 5,
      panel: -1,
      rect: { left: 0.1, top: 0.2, width: 0.3, height: 0.4 },
    });
  });
  it('画框矩形越界会被夹回页内；零宽 / 缺项 / 非数字一律不认', () => {
    const loc = mangaRectLocator(0, { left: 0.8, top: 0.9, width: 0.5, height: 0.5 });
    const parsed = parseMangaLocator(loc);
    expect(parsed?.rect?.left).toBeCloseTo(0.8);
    expect(parsed?.rect?.width).toBeCloseTo(0.2);
    expect(parsed?.rect?.height).toBeCloseTo(0.1);
    expect(parseMangaLocator('manga/3/r=0.1,0.1,0,0.2')).toBeNull();
    expect(parseMangaLocator('manga/3/r=0.1,0.2,0.3')).toBeNull();
    expect(parseMangaLocator('manga/3/r=a,b,c,d')).toBeNull();
    /* 兼容原来的分格定位串 */
    expect(parseMangaLocator('manga/3/2')).toEqual({ page: 3, panel: 2 });
  });
});

describe('ComicInfo.xml 的 Manga 字段决定方向', () => {
  it('YesAndRightToLeft 是日漫右到左', () => {
    expect(readingDirectionFromComicInfo('<ComicInfo><Manga>YesAndRightToLeft</Manga></ComicInfo>')).toBe('rtl');
  });
  it('Yes / No 按左到右，缺失返回 null 交给默认值', () => {
    expect(readingDirectionFromComicInfo('<ComicInfo><Manga>Yes</Manga></ComicInfo>')).toBe('ltr');
    expect(readingDirectionFromComicInfo('<ComicInfo><Manga>No</Manga></ComicInfo>')).toBe('ltr');
    expect(readingDirectionFromComicInfo('<ComicInfo/>')).toBeNull();
    expect(readingDirectionFromComicInfo('')).toBeNull();
  });
});

describe('长条图与方向优先级（2026-11-22 真机回归）', () => {
  it('整话一张的竖长图在 smart 下改按宽度，不再压成一条线', () => {
    /* 700×50000 的条漫：按高度装进视口只剩 9px 宽，肉眼就是一条线 */
    expect(effectiveFit('smart', 700, 50000)).toBe('width');
    expect(fitScale('width', 700, 50000, 680, 681)).toBeCloseTo(680 / 700, 4);
  });

  it('普通单页与宽图保持 smart，不误伤', () => {
    expect(effectiveFit('smart', 1200, 1660)).toBe('smart');
    expect(effectiveFit('smart', 2400, 1660)).toBe('smart');
    /* 用户明确指定的档位一律不改 */
    expect(effectiveFit('screen', 700, 50000)).toBe('screen');
    expect(effectiveFit('original', 700, 50000)).toBe('original');
  });

  it('ComicInfo 的方向只在「跟随文件」时生效，用户手选优先', () => {
    expect(resolveDirection('auto', 'ltr')).toBe('ltr');
    expect(resolveDirection('auto', null)).toBe('rtl');
    /* 用户把方向定成右到左：文件写左到左也不改 */
    expect(resolveDirection('rtl', 'ltr')).toBe('rtl');
    expect(resolveDirection('ltr', 'rtl')).toBe('ltr');
  });
});

describe('连续模式的适配与缩放（三种连续排版不再写死尺寸）', () => {
  const vw = 1200;
  const vh = 800;
  const img = { w: 800, h: 1200 };

  it('默认 smart：连续向下 / 条漫按宽度铺，连续横向按高度铺，zoom=1 与旧表现一致', () => {
    const v = continuousCellSize('smart', img.w, img.h, vw, vh, 'vertical', 1);
    expect(v.w).toBeCloseTo(vw, 4);
    expect(v.h).toBeCloseTo(1800, 4);
    const h = continuousCellSize('smart', img.w, img.h, vw, vh, 'horizontal', 1);
    expect(h.h).toBeCloseTo(vh, 4);
    expect(h.w).toBeCloseTo((img.w / img.h) * vh, 4);
    const s = continuousCellSize('smart', img.w, img.h, vw, vh, 'webtoon', 1);
    expect(s.w).toBeCloseTo(vw, 4);
    expect(s.h).toBeCloseTo(1800, 4);
  });

  it('用户选的适配档位真的生效：screen 整张装进视口、original 原尺寸', () => {
    const s = continuousCellSize('screen', img.w, img.h, vw, vh, 'vertical', 1);
    expect(s.w).toBeCloseTo((img.w / img.h) * vh, 4);
    expect(s.h).toBeCloseTo(vh, 4);
    const o = continuousCellSize('original', img.w, img.h, vw, vh, 'vertical', 1);
    expect(o).toEqual({ w: img.w, h: img.h });
  });

  it('缩放倍数真实改变布局尺寸：放大两倍、缩小一半', () => {
    const big = continuousCellSize('smart', img.w, img.h, vw, vh, 'vertical', 2);
    expect(big.w).toBeCloseTo(2400, 4);
    expect(big.h).toBeCloseTo(3600, 4);
    const small = continuousCellSize('smart', img.w, img.h, vw, vh, 'vertical', 0.5);
    expect(small.w).toBeCloseTo(600, 4);
    expect(small.h).toBeCloseTo(900, 4);
  });

  it('超长条图 smart 仍按宽度铺，不会被压成一条线', () => {
    const s = continuousCellSize('smart', 700, 50000, vw, vh, 'webtoon', 1);
    expect(s.w).toBeCloseTo(vw, 4);
    expect(s.h).toBeCloseTo((50000 / 700) * vw, 2);
  });

  it('尺寸未知、缩放倍数坏掉时兜底，不产出 0 或 NaN', () => {
    const z = continuousCellSize('smart', 0, 0, vw, vh, 'vertical', Number.NaN);
    expect(Number.isFinite(z.w)).toBe(true);
    expect(Number.isFinite(z.h)).toBe(true);
    expect(z.w).toBeGreaterThan(0);
    expect(z.h).toBeGreaterThan(0);
  });
});
