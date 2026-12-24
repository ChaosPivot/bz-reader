import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * base 正文必须显式打开 user-select。
 *
 * Obsidian 的 body 是 user-select:none；EPUB 在 iframe 里不受影响，PDF 的
 * textLayer 专门开过这一条（styles.css 有注释），base 正文却渲染在主文档里
 * ——漏掉时的真机表现是「文字拖不出选区、划词条永远不弹」，而 jsdom 不执行
 * CSS，单测全绿也发现不了。这条断言就是把那次真机坑钉在门禁上。
 */
describe('base 正文选区样式', () => {
  it('.bzr-base-chapter-body 显式声明 user-select: text', () => {
    const css = readFileSync(
      fileURLToPath(new URL('../styles.css', import.meta.url)),
      'utf8',
    );
    const rules = [...css.matchAll(/\.bzs-shell \.bzr-base-chapter-body\{[^}]*\}/g)].map((m) => m[0]);
    expect(rules.length, 'styles.css 必须保留 .bzs-shell .bzr-base-chapter-body 规则').toBeGreaterThan(0);
    expect(
      rules.some((rule) => rule.includes('user-select: text') && rule.includes('-webkit-user-select: text')),
      '.bzr-base-chapter-body 至少一条规则要显式打开文字选择（Obsidian body 是 user-select:none）',
    ).toBe(true);
  });
});
