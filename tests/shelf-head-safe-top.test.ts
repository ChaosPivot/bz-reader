import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 问题1回归：iPhone 书架头栏顶部空白。
 *
 * 宿主移动端已按 `--safe-area-inset-top` 把视图推到刘海下方，插件流式头栏
 * 不能再叠一遍 `env(safe-area-inset-top)`——否则顶部安全区被算两遍，导航与
 * 「书库 / 笔记」标签行之间多出一截空白。这条用例锁住：书架移动头栏的
 * 顶部内边距不再读 env 顶部安全区。
 */
function stuheadBlock(): string {
  const css = readFileSync(join(process.cwd(), 'src/shell/styles/mobile.css'), 'utf8').replace(/\r\n?/g, '\n');
  const match = /\.bzs-shell\.is-mobile \.bzs-stuhead\s*\{([^}]*)\}/.exec(css);
  expect(match, '找到 .bzs-shell.is-mobile .bzs-stuhead 规则').not.toBeNull();
  return match![1]!;
}

describe('书架移动头栏顶部安全区', () => {
  it('不再叠加 env(safe-area-inset-top)：宿主已让位，插件不重复算顶部', () => {
    const block = stuheadBlock();
    expect(block).not.toContain('env(safe-area-inset-top');
  });
});
