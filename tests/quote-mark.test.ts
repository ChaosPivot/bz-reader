import { describe, expect, it } from 'vitest';
import { makeBook } from '../src/data/book-repo';
import { markQuoteIn } from '../src/shell/quote-mark';

/** 裸对象模拟一本书：notes 三个数组齐 */
function book() {
  const b = makeBook('书/测试.epub', 'epub');
  b.notes = { highlights: [], excerpts: [], bookmarks: [] };
  return b;
}

describe('书摘卡「划线」：存笔记改成接进划线体系', () => {
  it('没有划线时落一条，颜色跟当前笔，镜像摘录同步', () => {
    const b = book();
    const r = markQuoteIn(b, { text: '小时候，总有人牵着你的手', cfiRange: 'epubcfi(/6/4)' }, 'blue');
    expect(r?.created).toBe(true);
    expect(b.notes.highlights).toHaveLength(1);
    expect(b.notes.excerpts).toHaveLength(1);
    expect(b.notes.highlights[0].text).toBe('小时候，总有人牵着你的手');
    expect(b.notes.highlights[0].color).toBe('blue');
  });

  it('不写想法：comment 留空，每日回顾不该把它当想法', () => {
    const b = book();
    modquote(b);
    expect(b.notes.highlights[0].comment).toBeUndefined();
  });

  it('同位置已有划线就复用，不叠第二条，也不改原来的颜色', () => {
    const b = book();
    markQuoteIn(b, { text: '同一段', cfiRange: 'cfi-1' }, 'amber');
    const again = markQuoteIn(b, { text: '同一段', cfiRange: 'cfi-1' }, 'blue');
    expect(again?.created).toBe(false);
    expect(b.notes.highlights).toHaveLength(1);
    expect(b.notes.highlights[0].color).toBe('amber');
  });

  it('没有定位串就不落线（不能造一条找不到原文的划线）', () => {
    const b = book();
    expect(markQuoteIn(b, { text: '无定位的引文', cfiRange: '' }, 'amber')).toBeNull();
    expect(b.notes.highlights).toHaveLength(0);
  });

  it('空引文不落线', () => {
    const b = book();
    expect(markQuoteIn(b, { text: '   ', cfiRange: 'cfi-1' }, 'amber')).toBeNull();
    expect(b.notes.highlights).toHaveLength(0);
  });
});

/** 第二条断言只关心 comment，单独包一层，失败信息指向明确 */
function modquote(b: ReturnType<typeof book>) {
  markQuoteIn(b, { text: '引文', cfiRange: 'cfi-x' }, 'amber');
}