import { describe, expect, it } from 'vitest';
import {
  decodeBasePosLocator,
  decodeBaseQuoteLocator,
  encodeBasePosLocator,
  encodeBaseQuoteLocator,
  locateQuote,
} from '../src/data/base-locator';

describe('base-locator · 纯定位串', () => {
  it('引用定位串编解码与非法输入', () => {
    const loc = { v: 1 as const, path: 'a.md', quote: '引用', prefix: '前', suffix: '后' };
    const encoded = encodeBaseQuoteLocator(loc);
    expect(decodeBaseQuoteLocator(encoded)).toEqual(loc);
    expect(decodeBaseQuoteLocator('bad')).toBeNull();
    expect(decodeBaseQuoteLocator('baseloc:%')).toBeNull();
    expect(decodeBaseQuoteLocator('baseloc:' + encodeURIComponent(JSON.stringify({ v: 2 })))).toBeNull();
  });

  it('按上下文选择引用出现位置；原文不存在返回 null', () => {
    const text = 'needle old needle omega';
    const found = locateQuote(text, {
      v: 1,
      path: 'a.md',
      quote: 'needle',
      prefix: 'old ',
      suffix: ' omega',
    });
    expect(found).toEqual({ start: 11, end: 17 });
    expect(
      locateQuote(text, { v: 1, path: 'a.md', quote: 'missing', prefix: '', suffix: '' }),
    ).toBeNull();
    expect(
      locateQuote(text, { v: 1, path: 'a.md', quote: '', prefix: '', suffix: '' }),
    ).toBeNull();
  });

  it('进度定位串编解码并夹紧比例', () => {
    const encoded = encodeBasePosLocator({ v: 1, path: '笔记/b.md', ratio: 2 });
    expect(decodeBasePosLocator(encoded)).toEqual({ v: 1, path: '笔记/b.md', ratio: 1 });
    expect(decodeBasePosLocator('basepos:not-json')).toBeNull();
    expect(decodeBasePosLocator(encodeURIComponent('x'))).toBeNull();
  });
});
