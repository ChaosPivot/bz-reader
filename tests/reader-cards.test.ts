import { describe, expect, it } from 'vitest';
import {
  IDEA_BUBBLE_MAX_CHARS,
  aiCardHtml,
  footnoteCardHtml,
  ideaConfirmHtml,
  ideaFullHtml,
  ideaNeedsExpand,
  markBubbleHtml,
} from '../src/shell/reader-cards';

/**
 * S10 定稿的五张阅读浮卡。
 *
 * 共同口径（都是原型 showcase-read.html 上定下来的）：
 *   · 没有标题头、没有关闭按钮——点正文或 Esc 收起；
 *   · 只留真正要做的事，不放说明文字；
 *   · 卡片朝上长，叠在划词胶囊之上。
 */

describe('footnoteCardHtml · 脚注', () => {
  it('只有一个注文区，没有标题「脚注」', () => {
    const html = footnoteCardHtml('耽险：担着风险。');
    expect(html).toContain('bzs-fncard');
    expect(html).toContain('耽险：担着风险。');
    expect(html).not.toContain('脚注');
  });

  it('没有「跳到原文 / 关闭」这类按钮', () => {
    const html = footnoteCardHtml('注文');
    expect(html).not.toContain('<button');
    expect(html).not.toContain('跳到原文');
  });

  it('注文里的 HTML 被转义', () => {
    expect(footnoteCardHtml('<b>x</b>')).toContain('&lt;b&gt;');
  });
});

describe('aiCardHtml · 划词 AI 浮框', () => {
  it('顶栏、引文、消息区与底栏都在；不再有三档页签', () => {
    const html = aiCardHtml({
      ready: true,
      mode: 'explain',
      quote: '「须眉」指男子。',
      bookTitle: '红楼梦',
      chapter: '第一回',
      ask: '解释这一段',
      answer: '「须眉」指男子。',
    });
    expect(html).toContain('bzs-af-head');
    expect(html).toContain('bzs-af-quote');
    expect(html).toContain('data-role="aimsgs"');
    expect(html).toContain('data-ai-md');
    expect(html).toContain('复制');
    expect(html).toContain('归档');
    expect(html).not.toContain('data-act="aimode"');
    expect(html).not.toContain('data-act="airetry"');
  });

  it('没配服务时给一句短提示与「去配置 AI」出口，而不是空着等', () => {
    const html = aiCardHtml({ ready: false, mode: 'explain' });
    expect(html).toContain('还没有配置 AI 服务');
    expect(html).toContain('data-act="aisetup"');
    expect(html).toContain('去配置 AI');
    /* 没配好时不摆输入框和底栏动作：打了发不出去、点了没反应，都像坏了 */
    expect(html).not.toContain('data-role="aifollow"');
    expect(html).not.toContain('data-act="aicopy"');
    expect(html).not.toContain('data-act="aifloatarchive"');
  });

  it('配好之后是正常对话窗：有输入框，没有「去配置 AI」', () => {
    const html = aiCardHtml({ ready: true, mode: 'follow' });
    expect(html).toContain('data-role="aifollow"');
    expect(html).not.toContain('data-act="aisetup"');
  });

  it('来源挂在答案气泡里可点回原文，追问那一对带删轮按钮（2026-11-17）', () => {
    const html = aiCardHtml({
      ready: true,
      mode: 'follow',
      ask: '解释这一段',
      answer: '首答',
      sources: [{ title: '第一章', bookId: 'b1', text: '红海早过了' }],
      turns: [
        { q: '后来呢', a: '追问答', sources: [{ title: '第二章', bookId: 'b1' }] },
      ],
    });
    /* 首答与追问各自有可点的来源按钮 */
    expect(html).toContain('data-act="opensrcbook"');
    expect(html.match(/data-act="opensrcbook"/g)).toHaveLength(2);
    /* 删轮按钮只在追问那一对上，下标 0 */
    expect(html).toContain('data-act="afdrop"');
    expect(html).toContain('data-i="0"');
  });

  it('没有来源时不画来源行，首答不带删轮按钮', () => {
    const html = aiCardHtml({ ready: true, mode: 'explain', ask: '解释', answer: '答' });
    expect(html).not.toContain('data-act="opensrcbook"');
    expect(html).not.toContain('data-act="afdrop"');
  });

  it('结果是用户内容，必须转义', () => {
    expect(
      aiCardHtml({ ready: true, mode: 'explain', ask: '解释这一段', answer: '<img>' }),
    ).toContain('&lt;img&gt;');
  });

  /* 2026-11-16 真机反馈：拖到新位置之后再点卡片，卡片会先弹回原文旁边再
     弹回来。根子是位置「事后补」——先按原文旁边画出来、下一拍再挪走。
     位置改到模板里之后，第一次画出来就必须在最终坐标上。 */
  it('定住并且拖过：位置写在模板里，画出来就在那一处', () => {
    const html = aiCardHtml({
      ready: true,
      mode: 'follow',
      quote: '原文',
      pinned: true,
      pos: { left: 180, top: 96, width: 430 },
    });
    expect(html).toContain('is-floating');
    expect(html).toContain('position:fixed');
    expect(html).toContain('left:180px');
    expect(html).toContain('top:96px');
    expect(html).toMatch(/width:min\(430px/);
  });

  /* 没定住时算出来的位置只是初值，画出来就还给外层浮层：文字工具条一关，
     卡片得跟着走。固定定位会让它留在半空——作者截图里就是这两张皮分家。 */
  it('没定住：即使算了落点也不固定到视口', () => {
    const html = aiCardHtml({
      ready: true,
      mode: 'follow',
      quote: '原文',
      pos: { left: 180, top: 96, width: 430 },
    });
    expect(html).not.toContain('position:fixed');
    expect(html).not.toContain('is-kept');
  });

  it('没拖过就不带固定定位：卡片还贴在原文旁边', () => {
    const html = aiCardHtml({ ready: true, mode: 'follow', quote: '原文' });
    expect(html).not.toContain('is-floating');
    expect(html).not.toContain('position:fixed');
  });
});

describe('ideaConfirmHtml · 想法的二次确认', () => {
  it('问一句，两个出口', () => {
    const html = ideaConfirmHtml();
    expect(html).toContain('还有没保存的内容，要丢弃吗？');
    expect(html).toContain('继续写');
    expect(html).toContain('丢弃');
    expect(html.match(/<button/g)?.length).toBe(2);
  });

  it('继续写在丢弃左边（先给退路）', () => {
    const html = ideaConfirmHtml();
    expect(html.indexOf('data-act="ideakeep"')).toBeLessThan(html.indexOf('data-act="ideadiscard"'));
  });

  it('丢弃走 ideadiscard，继续写走 ideakeep', () => {
    const html = ideaConfirmHtml();
    expect(html).toContain('data-act="ideakeep"');
    expect(html).toContain('data-act="ideadiscard"');
  });
});

describe('markBubbleHtml · 划线气泡', () => {
  it('想法原样显示，带自己的类名', () => {
    const html = markBubbleHtml('「裙钗」是全书的入口');
    expect(html).toContain('bzs-mark-bubble');
    expect(html).toContain('「裙钗」是全书的入口');
  });

  it('想法里的 HTML 被转义', () => {
    expect(markBubbleHtml('<b>x</b>')).toContain('&lt;b&gt;');
  });

  it('想法里的 #标签 也长成行内小标签（2026-12-09）', () => {
    const html = markBubbleHtml('这里有 #重点 一句', { markId: 'm1' });
    expect(html).toContain('class="bzs-itag"');
    expect(html).toContain('data-v="重点"');
    expect(html).toContain('这里有');
  });

  /* 想法放在一个单独的滚动区里：超长时滚的是这一段，不是整张浮层 */
  it('想法正文有自己的滚动区', () => {
    expect(markBubbleHtml('想法')).toContain('class="tx"');
  });
});

/**
 * 长想法：气泡里只露一截，底部给一个「展开全文」的出口。
 *
 * 500 / 1000 字的想法在气泡里滚，工具条不能被顶出屏幕；
 * 但滚到底也只是「看完这一截」，要整篇读得点开那张只读弹窗。
 */
describe('markBubbleHtml · 长想法与展开全文', () => {
  it('短想法不出现「展开全文」', () => {
    const html = markBubbleHtml('一句话', { markId: 'm1', bookId: 'b1' });
    expect(html).not.toContain('ideaexpand');
    expect(html).not.toContain('is-long');
  });

  it('超过上限的想法带一枚「展开全文」，并记住是哪条标注', () => {
    const long = '长'.repeat(IDEA_BUBBLE_MAX_CHARS + 1);
    const html = markBubbleHtml(long, { markId: 'm1', bookId: 'b1' });

    expect(html).toContain('is-long');
    expect(html).toContain('data-act="ideaexpand"');
    expect(html).toContain('data-id="m1"');
    expect(html).toContain('data-book="b1"');
    expect(html).toContain('展开全文');
  });

  it('不知道是哪条标注时不出展开（点了也没处可去）', () => {
    const long = '长'.repeat(IDEA_BUBBLE_MAX_CHARS + 1);
    expect(markBubbleHtml(long)).not.toContain('ideaexpand');
  });

  it('判断只看字数，两端共用同一条线', () => {
    expect(ideaNeedsExpand('短'.repeat(IDEA_BUBBLE_MAX_CHARS))).toBe(false);
    expect(ideaNeedsExpand('长'.repeat(IDEA_BUBBLE_MAX_CHARS + 1))).toBe(true);
    expect(ideaNeedsExpand('   ')).toBe(false);
  });
});

describe('ideaFullHtml · 只读全文', () => {
  it('原文原样显示，保留换行，HTML 被转义', () => {
    const html = ideaFullHtml('第一行\n第二行 <b>x</b>');
    expect(html).toContain('bzs-idea-full');
    expect(html).toContain('&lt;b&gt;');
    expect(html).toContain('第一行\n第二行');
  });
});

/**
 * 想法气泡只装想法（2026-12-01 作者定）。
 *
 * 上一版把知识盒的「查看名词 / 查看段落」塞在气泡最下面；气泡带「想」印章，
 * 用户看到就以为「存名词把内容写进了想法」。现在按钮是气泡外面单独的一行
 * （见 text-panel-stack 的用例），气泡里永远只有用户自己写的字。
 */
describe('markBubbleHtml · 气泡只放想法', () => {
  it('想法里有字就渲染这段字，不出现知识盒入口', () => {
    const html = markBubbleHtml('只写想法', { markId: 'm1' });
    expect(html).toContain('只写想法');
    expect(html).not.toContain('kbopen');
    expect(html).not.toContain('查看名词');
  });

  it('长想法仍给「展开全文」出口', () => {
    const long = '很长的想法。'.repeat(40);
    const html = markBubbleHtml(long, { markId: 'm1' });
    expect(html).toContain('bzs-idea-more');
    expect(html).toContain('ideaexpand');
  });

  it('空想法 / 纯空白：不画卡（调用方按 comment 判断，这里也守住）', () => {
    expect(markBubbleHtml('')).toBe('');
    expect(markBubbleHtml('   ')).toBe('');
    expect(markBubbleHtml('')).not.toContain('bzs-mark-bubble');
  });
});
