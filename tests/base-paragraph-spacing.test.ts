import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * base 书段间距：只有用户把滑杆调到正值（根节点带 has-paragraph-spacing）
 * 才覆盖正文 p 的外边距；0 不给规则，保持每本书/主题原有段落间距。
 */
describe('base 段间距样式', () => {
  it('按 has-paragraph-spacing 开关只覆盖正文 p，变量随偏好写入', () => {
    const css = readFileSync(
      fileURLToPath(new URL('../src/shell/styles/reader.css', import.meta.url)),
      'utf8',
    );
    const rule =
      /\.bzr-base-book\.has-paragraph-spacing \.bzr-base-chapter-body p\s*\{([^}]*)\}/.exec(css)?.[1] ?? '';
    expect(rule).toContain('margin-top: 0');
    expect(rule).toContain('margin-bottom: var(--bzr-base-paragraph-spacing');
    expect(css).not.toMatch(/(^|\})\s*\.bzr-base-chapter-body p\s*\{[^}]*margin-bottom/m);
  });
});
