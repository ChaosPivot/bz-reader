import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatchAction } from '../src/shell/actions';
import { DEFAULT_SHELL_STATE, setState } from '../src/shell/state';
import { setShellSource, type ShellSource } from '../src/shell/source';
import { setLocale } from '../src/i18n';

const notices = vi.hoisted(() => [] as string[]);
vi.mock('../src/core/notice', () => ({
  notify: (text: string) => void notices.push(text),
}));

afterEach(() => {
  setShellSource(null);
  setState({ ...DEFAULT_SHELL_STATE });
  setLocale('zh');
  notices.length = 0;
  vi.unstubAllGlobals();
});

function el(dataset: Record<string, string>): HTMLElement {
  return { dataset } as unknown as HTMLElement;
}

describe('base 书原生高亮动作接线（04 / 05）', () => {
  it('basehlcopy 只复制渲染后纯文字', async () => {
    const writes: string[] = [];
    vi.stubGlobal('navigator', {
      clipboard: { writeText: async (text: string) => void writes.push(text) },
    });
    dispatchAction('basehlcopy', el({ text: '纯文字内容' }));
    await Promise.resolve();
    await Promise.resolve();
    expect(writes).toEqual(['纯文字内容']);
  });

  it('basehldel 与 basedel 都走源文件位置删除（简化工具条与侧栏共用）', async () => {
    const deleteBaseHighlight = vi.fn(async () => true);
    setShellSource({ deleteBaseHighlight } as unknown as ShellSource);
    dispatchAction('basehldel', el({ path: 'Books/a.md', start: '6', end: '16' }));
    expect(deleteBaseHighlight).toHaveBeenLastCalledWith('Books/a.md', 6, 16);
    dispatchAction('basedel', el({ path: 'Books/b.md', start: '2', end: '8' }));
    expect(deleteBaseHighlight).toHaveBeenLastCalledWith('Books/b.md', 2, 8);
  });

  it('缺路径或删除能力时给出标记已不存在的可见提示', () => {
    setShellSource({} as unknown as ShellSource);
    dispatchAction('basedel', el({}));
    expect(notices.length).toBe(1);
  });
});
