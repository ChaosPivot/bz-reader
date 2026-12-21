import { describe, expect, it } from 'vitest';
import type { ReaderBook } from '../src/data/schema';
import { t } from '../src/i18n';
import {
  headerActionIds,
  headerActionSpec,
  headerActionsFor,
  headerActive,
  headerOverflowFor,
  availableActions,
  isPdfAction,
  userFacingActionIds,
} from '../src/view/header-actions';

/**
 * 头栏动作。两条真机反馈：
 *   · 桌面端右侧明明放得下，却只露出 3 颗，其余折进 ⋮；
 *   · 翻到已经加过书签的页面，书签图标不亮——看不出「这一页签过了」。
 */
describe('剪藏本三颗（2026-11-13：底条改头栏 / ⋮；原文入口收进正文脚注）', () => {
  it('桌面剪藏本：三颗都进头栏，且排在普通动作之后', () => {
    const ids = headerActionsFor(false, null, false, false, true);
    expect(ids).toEqual(
      expect.arrayContaining(['clipSave', 'clipNote', 'clipPanel']),
    );
    /* 「原文」已从动作里去掉：正文末尾的脚注仍保留原链接，不占一颗图标 */
    expect(ids).not.toContain('clipSource');
    /* 别插到「目录 / 版式 / 搜索」前面——那三颗是任何一本书手机端的前三位 */
    expect(ids.slice(0, 3)).toEqual(['toc', 'type', 'search']);
    expect(ids.indexOf('clipSave')).toBeGreaterThan(ids.indexOf('library'));
  });

  it('手机剪藏本：三颗不进头栏（那 3 个名额留给目录/版式/搜索），只走 ⋮', () => {
    const shown = headerActionsFor(true, null, false, true, true);
    expect(shown).toEqual(['toc', 'type', 'search']);
    const overflow = headerOverflowFor(true, null, false, true, true);
    expect(overflow).toEqual(
      expect.arrayContaining(['clipSave', 'clipNote', 'clipPanel']),
    );
    expect(overflow).not.toContain('clipSource');
  });

  it('不是剪藏本时三颗根本不提供（普通 EPUB / PDF 头栏不受影响）', () => {
    expect(availableActions(false, false, false)).not.toContain('clipSave');
    expect(headerActionsFor(false, null, false, false, false)).toEqual(
      headerActionIds(false),
    );
    expect(headerOverflowFor(false, null, false, false, false)).not.toContain('clipSource');
    const pdf = availableActions(false, true, false);
    expect(pdf).not.toContain('clipPanel');
  });

  /* 扫描页识别（2026-11-15）：从命令面板搬到头栏那颗按钮，点开选范围。
     只有 PDF 有这一颗——EPUB 没有「页图」可认。 */
  it('头栏「识别」只在 PDF 出现，并且是可排序的用户动作', () => {
    expect(availableActions(false, true, false)).toContain('ocr');
    expect(availableActions(false, false, false)).not.toContain('ocr');
    expect(isPdfAction('ocr')).toBe(true);
    expect(userFacingActionIds()).toContain('ocr');
  });

  it('剪藏三颗的标签走语言包，不另写一套中文字面量', () => {
    for (const id of ['clipSave', 'clipNote', 'clipPanel'] as const) {
      const spec = headerActionSpec(id);
      expect(spec.label.length).toBeGreaterThan(0);
      expect(spec.label).not.toMatch(/^\{|^clip\./);
      expect(spec.icon).toBeTruthy();
    }
    expect(headerActionSpec('clipPanel').label).toBe(t('clip.action.openClipbook'));
  });

  it('「生成摘要」第四颗：桌面进头栏、排在三颗之后（它改内容，不是离开这一章）', () => {
    const ids = headerActionsFor(false, null, false, false, true);
    expect(ids).toContain('clipSummary');
    expect(ids.indexOf('clipSummary')).toBeGreaterThan(ids.indexOf('clipPanel'));
    /* 普通书里不能冒出这颗：它只对剪藏本有意义 */
    expect(headerActionsFor(false, null, false, false, false)).not.toContain('clipSummary');
    expect(availableActions(false, false, false)).not.toContain('clipSummary');
  });

  it('手机上「生成摘要」也只走 ⋮，不占那 3 个名额', () => {
    expect(headerActionsFor(true, null, false, true, true)).toEqual(['toc', 'type', 'search']);
    expect(headerOverflowFor(true, null, false, true, true)).toContain('clipSummary');
  });

  it('设置页不给用户排序这五颗（它们只在剪藏本里出现）', () => {
    expect(userFacingActionIds()).not.toContain('clipSummary');
  });
});

describe('headerActionIds', () => {
  it('移动端 3 颗（横向像素最贵）：目录 / 版式 / 搜索', () => {
    expect(headerActionIds(true)).toEqual(['toc', 'type', 'search']);
  });

  it('桌面端默认十二颗（菜单里的功能都能摆出来，由用户自己收）', () => {
    expect(headerActionIds(false)).toEqual([
      'toc',
      'type',
      'search',
      'mark',
      'history',
      'para',
      'paraBook',
      'tts',
      'bookmap',
      'guide',
      'immersive',
      'library',
    ]);
  });

  it('两端的顺序一致：目录 → 版式 → 搜索 永远在最前', () => {
    expect(headerActionIds(false).slice(0, 3)).toEqual(headerActionIds(true));
  });
});

describe('移动端默认前三颗：目录 / 版式 / 搜索（漫画：目录 / 版式 / 缩略图）', () => {
  it('EPUB / TXT：默认前三颗是 目录 / 版式 / 搜索', () => {
    expect(headerActionsFor(true, null)).toEqual(['toc', 'type', 'search']);
    expect(headerActionIds(true)).toEqual(['toc', 'type', 'search']);
  });

  it('PDF：默认前三颗同样是 目录 / 版式 / 搜索，识别收进 ⋮', () => {
    const shown = headerActionsFor(true, null, true);
    expect(shown).toEqual(['toc', 'type', 'search']);
    expect(headerOverflowFor(true, null, true)).toContain('ocr');
    expect(shown).not.toContain('ocr');
  });

  it('漫画：默认前三颗是 目录 / 版式 / 缩略图，搜索仍不出现', () => {
    const shown = headerActionsFor(true, null, false, true, false, true);
    expect(shown).toEqual(['toc', 'type', 'thumb']);
    expect(headerOverflowFor(true, null, false, true, false, true)).not.toContain('search');
    expect(availableActions(false, false, false, true)).not.toContain('search');
  });

  it('剪藏本：前三颗仍是 目录 / 版式 / 搜索，剪藏动作只走 ⋮', () => {
    expect(headerActionsFor(true, null, false, true, true)).toEqual(['toc', 'type', 'search']);
  });

  it('用户自己排过顺序时仍以用户顺序优先', () => {
    const c = cfg(['mark', 'history']);
    expect(headerActionsFor(true, c)).toEqual(['mark', 'history', 'toc']);
  });
});

function book(): ReaderBook {
  return {
    id: 'b1',
    meta: { title: '红楼梦' },
    fileRef: { vaultPath: 'Books/a.epub', format: 'epub' },
    reading: { position: { percent: 0.1 }, stats: { totalReadTime: 0, lastReadTime: 0 }, sessions: [] },
    notes: {
      highlights: [],
      excerpts: [],
      bookmarks: [{ id: 'k1', cfi: 'cfi-1', percent: 10, chapterTitle: '第一回', label: '第一回', createdAt: 1 }],
    },
    addedAt: 1,
    updatedAt: 1,
  };
}

describe('本章导读入口', () => {
  it('头栏里有一枚「本章导读」：图标走 Obsidian 图标集，标签读八语言包', () => {
    const spec = headerActionSpec('guide');
    expect(spec.icon).toBe('book-open');
    expect(spec.label).toBe(t('guide.title'));
    expect(headerActionIds(false)).toContain('guide');
  });

  it('手机上它跟其它功能一样进 ⋮，不占前三颗的名额', () => {
    expect(headerActionIds(true)).not.toContain('guide');
    expect(headerOverflowFor(true, null)).toContain('guide');
  });
});

describe('headerActive', () => {
  it('这一页有书签 → 书签图标点亮', () => {
    expect(headerActive(book(), 'cfi-1', false).mark).toBe(true);
  });

  it('这一页没有书签 → 不亮', () => {
    expect(headerActive(book(), 'cfi-2', false).mark).toBe(false);
  });

  it('定位还没出来（cfi 为空）时不亮，避免每页都亮一下', () => {
    expect(headerActive(book(), '', false).mark).toBe(false);
  });

  it('没有书时不亮', () => {
    expect(headerActive(null, 'cfi-1', false).mark).toBe(false);
  });

  it('并排对照的开关态照旧透出', () => {
    expect(headerActive(book(), 'cfi-1', true).para).toBe(true);
  });
});

const cfg = (order: string[] = [], hidden: string[] = []) => ({ order, hidden });

/**
 * 用户可以把图标排序、把不用的收起来。移动端最多露 3 颗——
 * 收起来的（显式隐藏 + 被名额挤出的）都进 ⋮。
 */
describe('headerActionsFor：排序、隐藏与移动端上限', () => {
  it('桌面十二颗、移动三颗（与默认一致）', () => {
    expect(headerActionsFor(false, cfg())).toEqual([
      'toc',
      'type',
      'search',
      'mark',
      'history',
      'para',
      'paraBook',
      'tts',
      'bookmap',
      'guide',
      'immersive',
      'library',
    ]);
    expect(headerActionsFor(true, cfg())).toEqual(['toc', 'type', 'search']);
  });

  it('自定义顺序生效，未列出的按默认顺序补在后面', () => {
    expect(headerActionsFor(false, cfg(['para', 'mark']))).toEqual([
      'para',
      'mark',
      'toc',
      'type',
      'search',
      'history',
      'paraBook',
      'tts',
      'bookmap',
      'guide',
      'immersive',
      'library',
    ]);
  });

  it('隐藏的不显示，但进 ⋮', () => {
    const c = cfg([], ['type']);
    expect(headerActionsFor(false, c)).not.toContain('type');
    expect(headerOverflowFor(false, c)).toContain('type');
  });

  it('移动端第四颗起进 ⋮（并排 / 对照书籍不进；朗读 2026-11-13 起保留）', () => {
    /* 手机上并排与对照书籍不出现，⋮ 里也不留——留一条点了没反应的条目
       比没有更糟。朗读换成音频播放后手机可用，不再收。 */
    expect(headerOverflowFor(true, cfg())).toEqual([
      'mark',
      'history',
      'tts',
      'bookmap',
      'guide',
      'immersive',
      'library',
    ]);
  });

  it('不认识的 id 被忽略', () => {
    expect(headerActionsFor(false, cfg(['bogus', 'toc']))).toEqual([
      'toc',
      'type',
      'search',
      'mark',
      'history',
      'para',
      'paraBook',
      'tts',
      'bookmap',
      'guide',
      'immersive',
      'library',
    ]);
  });
});

/**
 * PDF 专属的三颗（2026-11-10）。
 *
 * 页缩略图 / 复制链接 / 导出页图 以前全挤在 PDF 右下角那条工具条里，
 * 翻页工具和「拿走内容」的动作混在一排。它们现在和目录、搜索一样挂在头栏，
 * 但**只对 PDF 出现**——EPUB 上多三颗点不动的图标就是噪声。
 *
 * 「回到上一处」不在这三颗里：2026-11-10 起 EPUB 也有同一条跳转历史，
 * 两边共用一颗按钮。
 */
/**
 * 漫画（2026-11-22 二轮）：排版进面板、缩略图复用头栏，其余收进 ⋮。
 *
 * 第一版把缩放 / 翻页 / 阅读方式做成画面里的悬浮工具条，被作者否掉。
 * 现在的分工和 PDF 一致：排版只在头栏那颗「排版」图标里，缩略图一颗。
 * 2026-12-21 起手机前三颗统一走默认顺序（目录 / 版式 / 缩略图）；搜索仍隐藏。
 */
describe('漫画头栏', () => {
  it('缩略图对漫画也开放，导出 / 复制 / 识别仍只属于 PDF', () => {
    expect(availableActions(false, false, false, true)).toContain('thumb');
    const manga = availableActions(false, false, false, true);
    expect(manga).not.toContain('export');
    expect(manga).not.toContain('copy');
    expect(manga).not.toContain('ocr');
  });

  it('CBZ 没有文字层：搜索 / 朗读 / 导读 / 全书鸟瞰不进头栏也不进 ⋮', () => {
    const manga = availableActions(false, false, false, true);
    for (const id of ['search', 'tts', 'guide', 'bookmap'] as const) {
      expect(manga).not.toContain(id);
    }
  });

  it('手机上漫画的前三颗是 目录 / 版式 / 缩略图（搜索隐藏后顺位落到缩略图）', () => {
    expect(headerActionsFor(true, null, false, true, false, true)).toEqual(['toc', 'type', 'thumb']);
  });

  it('桌面上也按同一份默认顺序：目录 / 版式 / 缩略图在最前', () => {
    const ids = headerActionsFor(false, null, false, false, false, true);
    expect(ids.slice(0, 3)).toEqual(['toc', 'type', 'thumb']);
    expect(ids).not.toContain('search');
  });

  it('EPUB / PDF 的前三颗与其它书一致', () => {
    expect(availableActions(false, false, false, false)).not.toContain('thumb');
    expect(headerActionsFor(true, null, false, true)).toEqual(['toc', 'type', 'search']);
    expect(headerActionsFor(false, null, true).slice(0, 4)).toEqual(['toc', 'type', 'search', 'thumb']);
  });
});

describe('PDF 专属动作', () => {
  it('EPUB 里只出现「回到上一处」，其余三颗一颗都不出现', () => {
    const ids = headerActionsFor(false, null);
    expect(ids).toContain('history');
    expect(ids).not.toContain('thumb');
    expect(ids).not.toContain('copy');
    expect(ids).not.toContain('export');
    expect(ids).toEqual(headerActionIds(false));
  });

  it('PDF 里四颗都在，且在 目录 / 版式 / 搜索 之后', () => {
    const ids = headerActionsFor(false, null, true);
    expect(ids.slice(0, 8)).toEqual([
      'toc',
      'type',
      'search',
      'thumb',
      'mark',
      'copy',
      'history',
      'export',
    ]);
  });

  it('手机上仍然只露 3 颗，其余进 ⋮', () => {
    const shown = headerActionsFor(true, null, true);
    expect(shown).toHaveLength(3);
    const overflow = headerOverflowFor(true, null, true);
    expect(overflow).toContain('thumb');
    expect(overflow).toContain('export');
  });

  it('用户把它们收起来之后，PDF 里也不再露', () => {
    const cfg = { order: [], hidden: ['thumb', 'export'] };
    const ids = headerActionsFor(false, cfg, true);
    expect(ids).not.toContain('thumb');
    expect(ids).not.toContain('export');
    expect(headerOverflowFor(false, cfg, true)).toEqual(['thumb', 'export']);
  });
});
