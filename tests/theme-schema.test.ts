import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Platform } from 'obsidian';
import { installDomStub } from './helpers/dom-stub';
import { EMPTY_DATA, emptyNotes, emptyReading } from '../src/data/schema';
import { accentColor, buildChapterCSS } from '../src/engine/theme';
import { DEFAULT_PREFS, ACCENT_OPTIONS, normalizePrefs, type ReaderPrefs } from '../src/data/prefs';

describe('schema 空值工厂', () => {
  it('EMPTY_DATA 是独立对象', () => {
    expect(EMPTY_DATA.books).toEqual([]);
    expect(EMPTY_DATA.version).toBe(1);
  });

  it('emptyReading 每次返回新对象', () => {
    const a = emptyReading();
    const b = emptyReading();
    expect(a).not.toBe(b);
    a.position.percent = 0.5;
    expect(b.position.percent).toBe(0);
  });

  it('emptyNotes 三个容器都在', () => {
    const n = emptyNotes();
    expect(Array.isArray(n.highlights)).toBe(true);
    expect(Array.isArray(n.excerpts)).toBe(true);
    expect(Array.isArray(n.bookmarks)).toBe(true);
  });
});

let restore: () => void = () => undefined;
beforeAll(() => {
  restore = installDomStub();
});
afterAll(() => restore());

describe('accentColor', () => {
  it('每个配色都有值且区分明暗', () => {
    for (const opt of ACCENT_OPTIONS) {
      const light = accentColor(opt.value, false);
      const dark = accentColor(opt.value, true);
      expect(light).toMatch(/^#|rgb|hsl/);
      expect(dark).toMatch(/^#|rgb|hsl/);
    }
  });
});

describe('buildChapterCSS', () => {
  it('把字号、行高、页边距写进 CSS', () => {
    const prefs = normalizePrefs({ fontSize: 21, lineHeight: 2, margin: 40 });
    const css = buildChapterCSS(prefs);
    expect(css).toContain('21px');
    expect(css).toContain('2');
    expect(css).toContain('40px');
    expect(css).toContain('body');
  });

  it('滚动模式：上下留白回到写死值（桌面 28/40）', () => {
    const css = buildChapterCSS({ ...DEFAULT_PREFS, flow: 'scroll' });
    expect(css).toMatch(/padding-top:\s*28px/);
    expect(css).toMatch(/padding-bottom:\s*40px/);
  });

  it('分页模式：body 不再留上下 padding（每页留白交给分页器）', () => {
    /* 分页时 body 的 padding 只对章首页生效，章中页顶到边。
       两处都留就会在章首页叠成两倍。 */
    const css = buildChapterCSS({ ...DEFAULT_PREFS, flow: 'paged' });
    expect(css).toMatch(/padding-top:\s*0px/);
    expect(css).toMatch(/padding-bottom:\s*0px/);
  });

  /**
   * 分页器每页的 padding 是 `var(--_pad-top) ... var(--_pad-bottom)`。
   * 变量必须定义在**书页文档**里（宿主元素上的变量跨不进 iframe）。
   *
   * 2026-11-12：分页模式下顶部归零——章节名已经占掉一行，再叠 8/28 的
   * 页内留白，正文第一行离章节名二十几像素，用户说「上方空隙太大」。
   * 底部仍然保留呼吸边。
   */
  it('分页器每页留白：顶部归零、底部保留', () => {
    const css = buildChapterCSS(DEFAULT_PREFS);
    expect(css).toMatch(/--_pad-top:\s*0px/);
    expect(css).toMatch(/--_pad-bottom:\s*40px/);
  });

  it('段间距为 0 时不注入覆盖规则（沿用原文）', () => {
    const css = buildChapterCSS({ ...DEFAULT_PREFS, paragraphSpacing: 0 });
    expect(css).not.toContain('margin-bottom: 0.8em');
    expect(css).not.toMatch(/p \{[^}]*margin-bottom/);
  });

  it('段间距为正值时只覆盖正文段落 p 的上下间距，单位 em', () => {
    const css = buildChapterCSS({ ...DEFAULT_PREFS, paragraphSpacing: 0.8 });
    expect(css).toContain('p { margin-top: 0 !important; margin-bottom: 0.8em !important; }');
  });

  it('偏好里再带 marginY 也不影响（这一档已经撤了）', () => {
    const css = buildChapterCSS({ ...DEFAULT_PREFS, marginY: 120 } as unknown as ReaderPrefs);
    expect(css).toMatch(/--_pad-top:\s*0px/);
    expect(css).toMatch(/--_pad-bottom:\s*40px/);
  });

  /**
   * 手机上没开全屏时，宿主头栏 + 系统底栏已经占掉不少，
   * 书页里再留 18/48 就是三笔留白叠在一起（真机反馈：上下空太多）。
   * 顶部同样归零（章节名占了一行），底部收成 14。
   */
  it('手机：顶部归零、底部 14', () => {
    Platform.isMobile = true;
    Platform.isDesktop = false;
    try {
      const css = buildChapterCSS(DEFAULT_PREFS);
      expect(css).toMatch(/--_pad-top:\s*0px/);
      expect(css).toMatch(/--_pad-bottom:\s*14px/);
    } finally {
      Platform.isMobile = false;
      Platform.isDesktop = true;
    }
  });

  it('不同字号产出的 CSS 不同（避免缓存串味）', () => {
    const a = buildChapterCSS({ ...DEFAULT_PREFS, fontSize: 16 });
    const b = buildChapterCSS({ ...DEFAULT_PREFS, fontSize: 24 });
    expect(a).not.toBe(b);
  });

  it('竖排时写入 writing-mode', () => {
    const css = buildChapterCSS({ ...DEFAULT_PREFS, layout: 'vertical' });
    expect(css).toContain('vertical');
  });

  /**
   * 书页背景不是 body 画的：分页器把 body 背景抓走、设成 none，
   * 再在 shadow 的 #background 里按列重铺（paginator.js #replaceBackground）。
   * 它只认 `--theme-bg-color` 这一个变量——不写它，深色主题下书页永远是
   * 打开时那张白纸（真机反馈：深色模式阅读界面未跟随）。
   */
  it('把底色写进 --theme-bg-color（分页器的背景层读它）', () => {
    const css = buildChapterCSS(DEFAULT_PREFS);
    expect(css).toMatch(/--theme-bg-color:\s*#|--theme-bg-color:\s*rgb/);
  });

  it('深色主题：底色是深色，不是白纸', () => {
    document.body.classList.add('theme-dark');
    try {
      const css = buildChapterCSS(DEFAULT_PREFS);
      const m = css.match(/--theme-bg-color:\s*([^;]+)/);
      expect(m?.[1]?.trim()).toBeTruthy();
      expect(m?.[1]?.trim().toLowerCase()).not.toBe('#ffffff');
      expect(css).toContain('background: #1e1e1e !important');
    } finally {
      document.body.classList.remove('theme-dark');
    }
  });
});
