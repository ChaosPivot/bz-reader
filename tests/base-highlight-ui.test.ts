import { describe, expect, it } from 'vitest';
import type { ReaderBook } from '../src/data/schema';
import { viewSidebar } from '../src/shell/render/sidebar';
import { toolbarHtml } from '../src/shell/text-toolbar';
import { nativeMarksOf } from '../src/shell/domain';
import { parseNativeHighlights } from '../src/data/base-highlight';
import { setBaseHighlights, getBaseHighlights, clearBaseHighlights, nativeHighlightBarHtml } from '../src/shell/base-highlights';

function baseBook(): ReaderBook {
  return {
    id: 'base-1',
    meta: { title: '笔记书', author: '作者' },
    fileRef: { vaultPath: 'Books/index.base', format: 'base' },
    reading: { position: { percent: 0, chapterTitle: 'one' }, stats: { totalReadTime: 0, lastReadTime: 0 }, sessions: [] },
    notes: {
      highlights: [
        {
          id: 'old-1',
          text: '旧 BookNotes 高亮',
          cfiRange: 'baseloc:old',
          chapterTitle: 'one',
          color: 'amber',
          createdAt: 1,
        },
      ],
      excerpts: [],
      bookmarks: [],
    },
    addedAt: 1,
    updatedAt: 1,
  };
}

describe('base 书原生高亮 · 侧栏与工具条（01 / 02 / 04）', () => {
  it('侧栏只显示原生 == 派生条目：纯文字、顺序、原生点击/删除、旧 BookNotes 隐藏且不计数', () => {
    const book = baseBook();
    const entries = [
      { ...parseNativeHighlights('前 ==第一段== 尾', 'Books/two.md')[0]!, chapterIndex: 0, chapterTitle: 'two' },
      { ...parseNativeHighlights('另一段 ==第二段== 尾', 'Books/one.md')[0]!, chapterIndex: 0, chapterTitle: 'one' },
    ];
    const html = viewSidebar({
      book,
      nativeHighlights: entries,
      tab: 'highlights',
      toc: [],
      aiLog: [],
      aiReady: false,
      aiProvider: '',
    } as never);
    expect(html).toContain('第一段');
    expect(html).toContain('第二段');
    expect(html).not.toContain('旧 BookNotes 高亮');
    expect(html).not.toContain('data-act="delmark"');
    expect(html).toContain('data-act="basehljump"');
    expect(html).toContain('data-act="basedel"');
    expect(html).toContain('data-path="Books/two.md"');
    expect(html).toContain('data-start="');
  });

  it('旧 BookNotes 行数不影响 base 计数；空态提示按 base 原生给', () => {
    const book = baseBook();
    const html = viewSidebar({
      book,
      nativeHighlights: [],
      tab: 'highlights',
      toc: [],
      aiLog: [],
      aiReady: false,
      aiProvider: '',
    } as never);
    expect(html).not.toContain('旧 BookNotes 高亮');
    expect(html).toContain('点击高亮按钮');
    expect(html).not.toMatch(/data-act="hljump"/);
  });

  it('nativeMarksOf 把源码高亮映射为可跳/可删行，纯文字来自解析结果', () => {
    const book = baseBook();
    const h = parseNativeHighlights('正文 **==粗体高亮==** 结束', 'Books/one.md')[0]!;
    const rows = nativeMarksOf(book, [{ ...h, chapterIndex: 0, chapterTitle: 'one' }]);
    expect(rows[0]).toMatchObject({
      text: '粗体高亮',
      native: true,
      chapterTitle: 'one',
      nativeTarget: { path: 'Books/one.md', sourceStart: h.sourceStart, sourceEnd: h.sourceEnd },
    });
    expect(rows[0]!.cfiRange).toContain('baseloc:');
  });

  it('划词条 base 模式复用插件色点：首颗默认高亮、后三颗 emoji 圆点；已有高亮内才出现取消高亮', () => {
    const colors = [
      { value: 'amber', css: '#e8b53a', label: '高亮' },
      { value: 'vermilion', css: '#e2571c', emoji: '🔴' },
      { value: 'green', css: '#4f9a63', emoji: '🟢' },
      { value: 'blue', css: '#4a83d0', emoji: '🔵' },
    ];
    const acts = {
      dot: 'selpen',
      highlight: 'selhl',
      idea: 'selidea',
      quote: 'selquote',
      ai: 'selai',
      bilink: 'selbilink',
      copy: 'selcopy',
    };
    const add = toolbarHtml({ marked: false, colors, baseHighlight: 'add', acts });
    expect(add).toContain('data-act="selpen"');
    expect(add).toContain('data-v="amber"');
    expect(add).toContain('data-v="vermilion"');
    expect(add).toContain('data-v="green"');
    expect(add).toContain('data-v="blue"');
    expect(add).toContain('🔴');
    expect(add).toContain('🟢');
    expect(add).toContain('🔵');
    expect(add).toContain('is-emoji');
    expect(add).not.toContain('data-act="selhl"');
    expect(add).not.toContain('取消高亮');
    expect(add).toContain('data-act="selidea"');
    expect(add).toContain('data-act="selcopy"');

    const remove = toolbarHtml({ marked: false, colors, baseHighlight: 'remove', acts });
    expect(remove).toContain('data-act="selpen"');
    expect(remove).toContain('data-act="selhl"');
    expect(remove).toContain('取消高亮');
    expect(remove).toContain('🔴');
  });

  it('正文原生高亮简化工具条只生成复制文字/删除高亮两颗按钮', () => {
    const html = nativeHighlightBarHtml({
      path: 'Books/one.md',
      sourceStart: 4,
      sourceEnd: 14,
      text: '渲染纯文字',
    });
    const acts = [...html.matchAll(/data-act="([^"]+)"/g)].map((m) => m[1]);
    expect(acts).toEqual(['basehlcopy', 'basehldel']);
    expect(html).toContain('复制文字');
    expect(html).toContain('删除高亮');
    expect(html).toContain('data-text="渲染纯文字"');
    expect(html).toContain('data-path="Books/one.md"');
    expect(html).toContain('data-start="4"');
    expect(html).toContain('data-end="14"');
    expect(html).not.toContain('selidea');
    expect(html).not.toContain('hlcolor');
  });

  it('按书缓存 base 派生列表；清空后为空', () => {
    const entries = parseNativeHighlights('==a== ==b==', 'Books/a.md');
    setBaseHighlights('b1', entries);
    expect(getBaseHighlights('b1')).toHaveLength(2);
    clearBaseHighlights('b1');
    expect(getBaseHighlights('b1')).toEqual([]);
  });
});
