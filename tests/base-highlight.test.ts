import { describe, expect, it } from 'vitest';
import {
  parseNativeHighlights,
  planBaseHighlightDelete,
  planBaseHighlightToggle,
  type BaseSelectionBlock,
} from '../src/data/base-highlight';

function blocks(...items: BaseSelectionBlock[]): BaseSelectionBlock[] {
  return items;
}
function sel(text: string, quote: string): BaseSelectionBlock {
  const start = text.indexOf(quote);
  if (start < 0) throw new Error(`quote not in block: ${quote}`);
  return { text, start, end: start + quote.length };
}

describe('parseNativeHighlights · 原生 == 解析', () => {
  it('解析段落/标题/列表/引用中的 ==，剥离行内格式得到纯文字与顺序', () => {
    const md = `# 标题 ==重点==\n\n段落 **粗==高亮==体** 与 [[笔记|别名==链==]]\n\n- 列表 ==项==\n> 引用 ==句==\n`;
    const hs = parseNativeHighlights(md, 'a.md');
    expect(hs.map((h) => h.text)).toEqual(['重点', '高亮', '项', '句']);
    expect(hs.map((h) => h.order)).toEqual([0, 1, 2, 3]);
    expect(hs.every((h) => h.path === 'a.md')).toBe(true);
    expect(hs[1]!.prefix).toContain('粗');
    expect(hs[1]!.suffix).toContain('体');
    for (const h of hs) {
      const inner = md.slice(h.sourceStart + 2, h.sourceEnd - 2);
      expect(md.slice(h.sourceStart, h.sourceStart + 2)).toBe('==');
      expect(md.slice(h.sourceEnd - 2, h.sourceEnd)).toBe('==');
      expect(inner.length).toBeGreaterThan(0);
    }
  });

  it('忽略 frontmatter、代码块、行内代码、表格、数学、HTML、嵌入与图片', () => {
    const md = `---\ntitle: ==front==\n---\n\n\`\`\`\n==code==\n\`\`\`\n\n| a | b |\n| --- | --- |\n| ==table== | x |\n\n$$\n==math==\n$$\n\n$==inline==$ \`==ic==\` <span>==html==</span> ![[==embed==]] ![==img==](x.png)\n\n正常 ==ok==\n`;
    const hs = parseNativeHighlights(md);
    expect(hs.map((h) => h.text)).toEqual(['ok']);
  });

  it('忽略多行数学块、续行 HTML 块与缩进代码块中的 ==', () => {
    const md = `$$x\n==math==\nz$$\n\n<div>\n==html==\n<span>inline</span>\n</div>\n\n    ==indented==\n\n==ok==\n`;
    expect(parseNativeHighlights(md).map((h) => h.text)).toEqual(['ok']);
  });

  it('实体解码后纯文字与 DOM 文本一致（&amp; / &#39; / &lt;）', () => {
    const md = `A &amp; ==B &lt; C&#39;== D`;
    const hs = parseNativeHighlights(md);
    expect(hs.map((h) => h.text)).toEqual(["B < C'"]);
    expect(hs[0]!.prefix).toBe('A & ');
  });

  it('多行引用块合并为一个可映射块，软换行可写回', () => {
    const md = '> 第一行\n> 第二行\n\n尾段';
    const blockText = '第一行\n第二行';
    const res = planBaseHighlightToggle(md, {
      blocks: blocks({ text: blockText, start: 0, end: blockText.length }),
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.markdown).toBe('> ==第一行\n> 第二行==\n\n尾段');
    expect(res.highlights.map((h) => h.text)).toEqual([blockText]);
  });

  it('转义、空高亮与未闭合标记安全忽略', () => {
    const md = `\\==escaped==\n\n== ==\n\n==好的==\n\n==未闭合\n`;
    const hs = parseNativeHighlights(md);
    expect(hs.map((h) => h.text)).toEqual(['好的']);
  });
});

describe('planBaseHighlightToggle · 单块映射与切换', () => {
  it('纯文本高亮并保留其余源文本/frontmatter/CRLF', () => {
    const md = '---\r\ntitle: A\r\n---\r\n\r\n前文不动的**粗体**，后面不动。';
    const block = '前文不动的粗体，后面不动。';
    const result = planBaseHighlightToggle(md, { path: 'a.md', blocks: blocks(sel(block, '粗体')) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.markdown).toBe('---\r\ntitle: A\r\n---\r\n\r\n前文不动的**==粗体==**，后面不动。');
    expect(result.highlights.map((h) => h.text)).toEqual(['粗体']);
    expect(result.removed).toBe(0);
    expect(result.added).toBe(1);
  });

  it('支持加粗/斜体/删除线/Markdown 链接显示文字的中间边界', () => {
    let md = '**加粗文字** 与 [链接文字](https://x) 与 ~~删除~~';
    let block = '加粗文字 与 链接文字 与 删除';
    let res = planBaseHighlightToggle(md, { blocks: blocks(sel(block, '粗文')) });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('**加==粗文==字** 与 [链接文字](https://x) 与 ~~删除~~');

    md = '**加粗文字** 与 [链接文字](https://x) 与 ~~删除~~';
    block = '加粗文字 与 链接文字 与 删除';
    res = planBaseHighlightToggle(md, { blocks: blocks(sel(block, '接文')) });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('**加粗文字** 与 [链==接文==字](https://x) 与 ~~删除~~');

    md = '**加粗文字** 与 [链接文字](https://x) 与 ~~删除~~';
    block = '加粗文字 与 链接文字 与 删除';
    res = planBaseHighlightToggle(md, { blocks: blocks(sel(block, '除')) });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('**加粗文字** 与 [链接文字](https://x) 与 ~~删==除==~~');
  });

  it('从普通文字跨到完整加粗/链接末尾时包在结构外侧，避免截断语法标记', () => {
    const md = '**加粗文字** 与 [链接文字](https://x) 与 ~~删除~~';
    const block = '加粗文字 与 链接文字 与 删除';
    let res = planBaseHighlightToggle(md, { blocks: blocks(sel(block, '加粗文字 与 链接文字')) });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('==**加粗文字** 与 [链接文字](https://x)== 与 ~~删除~~');
    res = planBaseHighlightToggle(md, { blocks: blocks(sel(block, '与 链接文字 与 删除')) });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('**加粗文字** ==与 [链接文字](https://x) 与 ~~删除~~==');
  });

  it('行内代码与 wikilink 仅完整选中时包在结构外侧，部分切入拒绝', () => {
    const md = '用 `code` 和 [[Note|别名]] 结束';
    const block = '用 code 和 别名 结束';
    const codeRes = planBaseHighlightToggle(md, { blocks: blocks(sel(block, 'code')) });
    expect(codeRes.ok).toBe(true);
    if (codeRes.ok) expect(codeRes.markdown).toBe('用 ==`code`== 和 [[Note|别名]] 结束');

    const wikiRes = planBaseHighlightToggle(md, { blocks: blocks(sel(block, '别名')) });
    expect(wikiRes.ok).toBe(true);
    if (wikiRes.ok) expect(wikiRes.markdown).toBe('用 `code` 和 ==[[Note|别名]]== 结束');

    const partialCode = planBaseHighlightToggle(md, { blocks: blocks(sel(block, 'od')) });
    expect(partialCode.ok).toBe(false);
    if (!partialCode.ok) expect(partialCode.error.code).toBe('partialAtomic');

    const partialWiki = planBaseHighlightToggle(md, { blocks: blocks(sel(block, '别')) });
    expect(partialWiki.ok).toBe(false);
    if (!partialWiki.ok) expect(partialWiki.error.code).toBe('partialAtomic');
  });

  it('引用块与列表项内容写回不破坏前缀标记', () => {
    let res = planBaseHighlightToggle('- 列表项文字', { blocks: blocks(sel('列表项文字', '项文')) });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('- 列表==项文==字');

    res = planBaseHighlightToggle('> 引用内容', { blocks: blocks(sel('引用内容', '用内')) });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('> 引==用内==容');

    res = planBaseHighlightToggle('# 标题文字', { blocks: blocks(sel('标题文字', '题文')) });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('# 标==题文==字');
  });

  it('紧贴已有高亮的选区并入旧高亮，不生成相邻 ====', () => {
    let res = planBaseHighlightToggle('==已高==新字', { blocks: blocks(sel('已高新字', '新字')) });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.markdown).toBe('==已高新字==');
      expect(res.markdown).not.toContain('====');
      expect(res.highlights.map((h) => h.text)).toEqual(['已高新字']);
    }
    res = planBaseHighlightToggle('前字==已高==', { blocks: blocks(sel('前字已高', '前字')) });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('==前字已高==');
  });

  it('切换：选区完整落在高亮内移除整段；否则先清相交再包选区', () => {
    const md = '前 ==已有高亮== 后';
    let res = planBaseHighlightToggle(md, { blocks: blocks(sel('前 已有高亮 后', '有高')) });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.markdown).toBe('前 已有高亮 后');
      expect(res.removed).toBe(1);
      expect(res.added).toBe(0);
    }

    // 部分重叠已有高亮：先去掉旧 == 再把选区整体包上
    res = planBaseHighlightToggle(md, { blocks: blocks(sel('前 已有高亮 后', '已有高亮 后')) });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('前 ==已有高亮 后==');
  });
});

describe('planBaseHighlightToggle · 跨块、拒绝与原子性', () => {
  it('跨块选区按块拆分，空白段忽略，侧栏顺序按块/源位置', () => {
    const md = '第一段文字\n\n第二段文字\n\n第三段文字';
    const result = planBaseHighlightToggle(md, {
      path: 'a.md',
      blocks: blocks(sel('第一段文字', '一段'), { text: '   ', start: 0, end: 3 }, sel('第三段文字', '三段')),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.markdown).toBe('第==一段==文字\n\n第二段文字\n\n第==三段==文字');
    expect(result.highlights.map((h) => h.text)).toEqual(['一段', '三段']);
    expect(result.added).toBe(2);
  });

  it('跨块中任一不支持块/行内结构则整次原子失败且不改源文', () => {
    const md = '第一段\n\n\`\`\`\ncode\n\`\`\`\n';
    const badBlock = planBaseHighlightToggle(md, {
      blocks: blocks(
        sel('第一段', '第一'),
        { text: 'code', start: 0, end: 4, unsupported: 'unsupportedBlock' },
      ),
    });
    expect(badBlock.ok).toBe(false);
    if (!badBlock.ok) expect(badBlock.error.code).toBe('unsupportedBlock');

    const md2 = '文字 ![[embed]] 文字\n\n下一段';
    const badEmbed = planBaseHighlightToggle(md2, {
      blocks: blocks(sel('文字  文字', '文字  文字'), sel('下一段', '下一')),
    });
    expect(badEmbed.ok).toBe(false);
    if (!badEmbed.ok) expect(badEmbed.error.code).toBe('unsupportedInline');
  });

  it('行内图片/HTML/数学/嵌入拒绝；不支持块通过源映射拒绝', () => {
    const cases = [
      ['文字 ![alt](x.png) 文字', '文字  文字'],
      ['文字 <span>x</span> 文字', '文字 x 文字'],
      ['文字 $x$ 文字', '文字  文字'],
    ];
    for (const [md, block] of cases) {
      const r = planBaseHighlightToggle(md, { blocks: blocks({ text: block, start: 0, end: block.length }) });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(['unsupportedInline', 'selectionNotFound']).toContain(r.error.code);
    }
    const table = planBaseHighlightToggle('| a | b |\n| --- | --- |\n| c | d |', {
      blocks: blocks({ text: 'a', start: 0, end: 1, unsupported: 'unsupportedBlock' }),
    });
    expect(table.ok).toBe(false);
  });

  it('非精确块匹配时用上下文分数消歧，而不是一律报歧义', () => {
    const md = 'first alpha beta\n\nsecond alpha gamma';
    const res = planBaseHighlightToggle(md, {
      blocks: blocks({ text: 'xx alpha beta', start: 3, end: 8 }),
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.markdown).toBe('first ==alpha== beta\n\nsecond alpha gamma');
  });

  it('空选区返回 emptySelection；已定位但无可变化返回错误', () => {
    const empty = planBaseHighlightToggle('abc', { blocks: blocks({ text: 'abc', start: 0, end: 0 }) });
    expect(empty.ok).toBe(false);
    if (!empty.ok) expect(empty.error.code).toBe('emptySelection');
  });
});

describe('Obsidian 1.14 彩色高亮（base）', () => {
  it('解析彩色 emoji：文本去掉 emoji、保留色名，删除时连 emoji 一起移除', () => {
    const md = '前 ==🔴红色== 后';
    const hs = parseNativeHighlights(md, 'a.md');
    expect(hs).toHaveLength(1);
    expect(hs[0]).toMatchObject({ text: '红色', color: 'vermilion' });
    expect(hs[0]!.prefix).toBe('前 ');
    expect(hs[0]!.suffix).toBe(' 后');
    expect(md.slice(hs[0]!.sourceStart, hs[0]!.sourceStart + 2)).toBe('==');
    const res = planBaseHighlightDelete(md, 'a.md', {
      sourceStart: hs[0]!.sourceStart,
      sourceEnd: hs[0]!.sourceEnd,
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('前 红色 后');
  });

  it('识别 Obsidian 六种颜色 emoji，未识别的 emoji 保留为普通文字', () => {
    const md = '==🔴a== ==🟠b== ==🟡c== ==🟢d== ==🔵e== ==🟣f== ==🍎g==';
    const hs = parseNativeHighlights(md);
    expect(hs.map((h) => h.text)).toEqual(['a', 'b', 'c', 'd', 'e', 'f', '🍎g']);
    expect(hs.map((h) => h.color)).toEqual([
      'vermilion',
      'vermilion',
      'amber',
      'green',
      'blue',
      'blue',
      undefined,
    ]);
  });

  it('默认色写纯 ==，彩色色点写 Obsidian emoji 前缀；跨块每段都带颜色', () => {
    const md = '第一段文字\n\n第二段文字';
    let res = planBaseHighlightToggle(
      md,
      { blocks: blocks(sel('第一段文字', '第一段')) },
      'add',
      'amber',
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('==第一段==文字\n\n第二段文字');

    res = planBaseHighlightToggle(
      md,
      { blocks: blocks(sel('第一段文字', '第一段')) },
      'add',
      'vermilion',
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('==🔴第一段==文字\n\n第二段文字');

    res = planBaseHighlightToggle(
      md,
      {
        blocks: blocks(
          sel('第一段文字', '第一'),
          sel('第二段文字', '第二'),
        ),
      },
      'add',
      'green',
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('==🟢第一==段文字\n\n==🟢第二==段文字');
  });

  it('已有高亮内点色点改整段颜色；同色无变化；默认色点去掉 emoji', () => {
    const md = '前 ==文字== 后';
    const block = '前 文字 后';
    let res = planBaseHighlightToggle(
      md,
      { blocks: blocks(sel(block, '文字')) },
      'add',
      'vermilion',
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('前 ==🔴文字== 后');

    const colored = '前 ==🔴文字== 后';
    res = planBaseHighlightToggle(
      colored,
      { blocks: blocks(sel(block, '文字')) },
      'add',
      'green',
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('前 ==🟢文字== 后');

    res = planBaseHighlightToggle(
      colored,
      { blocks: blocks(sel(block, '文字')) },
      'add',
      'vermilion',
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe('noChange');

    res = planBaseHighlightToggle(
      colored,
      { blocks: blocks(sel(block, '文字')) },
      'add',
      'amber',
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('前 ==文字== 后');
  });

  it('彩色 emoji 与行内格式组合时保留格式并可改色/删除', () => {
    const hs = parseNativeHighlights('==🔴**粗体**==', 'a.md');
    expect(hs[0]).toMatchObject({ text: '粗体', color: 'vermilion' });
    const block = '粗体';
    let res = planBaseHighlightToggle(
      '==🔴**粗体**==',
      { blocks: blocks(sel(block, '粗体')) },
      'add',
      'green',
    );
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('**==🟢粗体==**');
    res = planBaseHighlightDelete('==🔴**粗体**==', 'a.md', {
      sourceStart: hs[0]!.sourceStart,
      sourceEnd: hs[0]!.sourceEnd,
    });
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('**粗体**');
  });

  it('彩色高亮内选中子段取消高亮会移除整段并清掉 emoji，不把 emoji 留在正文', () => {
    const md = '前 ==🔴红色文字== 后';
    const block = '前 红色文字 后';
    const res = planBaseHighlightToggle(md, { blocks: blocks(sel(block, '红色')) }, 'toggle');
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.markdown).toBe('前 红色文字 后');
  });
});
