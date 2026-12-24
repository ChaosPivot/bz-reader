import { describe, expect, it } from 'vitest';
import { resolveBaseBook, stripFrontmatter, type BaseVaultFile, type BaseVaultSnapshot } from '../src/data/base-book';

function file(path: string, properties: Record<string, unknown> = {}, extra: Partial<BaseVaultFile> = {}): BaseVaultFile {
  return { path, properties, ...extra };
}

function vault(files: BaseVaultFile[], now = Date.UTC(2026, 11, 20)): BaseVaultSnapshot {
  return { files, now };
}

describe('resolveBaseBook · 第一视图目录解析', () => {
  it('应用顶层过滤与第一视图过滤（AND），只保留 vault 内 Markdown 笔记，标题取文件名', () => {
    const source = `
filters:
  and:
    - file.inFolder("Books")
    - file.ext != "base"
views:
  - type: table
    name: 待读
    filters:
      and:
        - 状态 != "已读"
        - 字数 >= 100
  - type: table
    name: 第二视图
    filters:
      and:
        - 状态 == "已读"
`;
    const snapshot = vault([
      file('Books/z.md', { 状态: '未读', 字数: 300 }),
      file('Books/a.md', { 状态: '未读', 字数: 200 }),
      file('Books/b.md', { 状态: '已读', 字数: 300 }),
      file('Books/c.md', { 状态: '未读', 字数: 50 }),
      file('Other/d.md', { 状态: '未读', 字数: 500 }),
      file('Books/raw.txt', { 状态: '未读', 字数: 500 }),
      file('Books/e.base', { 状态: '未读', 字数: 500 }),
    ]);

    const result = resolveBaseBook({ source, basePath: 'Books/index.base', vault: snapshot });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.chapters).toEqual([
      { path: 'Books/a.md', title: 'a' },
      { path: 'Books/z.md', title: 'z' },
    ]);
  });

  it('and / or / not 与文件属性、笔记属性比较都能求值', () => {
    const source = `
filters:
  and:
    - file.folder.startsWith("Notes")
    - not:
        - 状态 == "已读"
    - or:
        - 类型 == "书"
        - 类型 == "文"
views:
  - type: list
    name: 清单
`;
    const snapshot = vault([
      file('Notes/a.md', { 状态: '未读', 类型: '书' }),
      file('Notes/b.md', { 状态: '已读', 类型: '书' }),
      file('Notes/c.md', { 状态: '未读', 类型: '图' }),
      file('Notes/sub/d.md', { 状态: '未读', 类型: '文' }),
    ]);

    const result = resolveBaseBook({ source, basePath: 'Notes/index.base', vault: snapshot });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.chapters.map((c) => c.path)).toEqual(['Notes/a.md', 'Notes/sub/d.md']);
  });

  it('缺失的笔记属性按未定义处理，不抛错', () => {
    const source = `
filters:
  and:
    - 状态 == "未读"
views:
  - type: table
    name: 待读
`;
    const snapshot = vault([file('a.md'), file('b.md', { 状态: '未读' })]);

    const result = resolveBaseBook({ source, basePath: 'index.base', vault: snapshot });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.chapters.map((c) => c.path)).toEqual(['b.md']);
  });

  it('匹配结果为空时返回成功和空目录', () => {
    const source = `
filters:
  and:
    - file.folder == "Missing"
views:
  - type: table
    name: 空
`;
    const result = resolveBaseBook({ source, basePath: 'index.base', vault: vault([file('a.md')]) });

    expect(result).toEqual({ ok: true, chapters: [] });
  });

  it('YAML 解析失败返回 parse 阶段错误', () => {
    const result = resolveBaseBook({
      source: 'views: [\n  - type: table\n',
      basePath: 'index.base',
      vault: vault([]),
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.stage).toBe('parse');
    expect(result.error.message.length).toBeGreaterThan(0);
  });

  it('没有 views 或 views 无效返回 structure 阶段错误', () => {
    for (const source of ['filters:\n  and: []\n', 'views: []\n', 'views: bad\n']) {
      const result = resolveBaseBook({ source, basePath: 'index.base', vault: vault([]) });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.error.stage).toBe('structure');
      expect(result.error.message.length).toBeGreaterThan(0);
    }
  });

  it('过滤表达式求值失败返回 filter 阶段错误并指出出错表达式', () => {
    const source = `
filters:
  and:
    - missingHelper("x")
views:
  - type: table
    name: 待读
`;
    const result = resolveBaseBook({ source, basePath: 'index.base', vault: vault([file('a.md')]) });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.stage).toBe('filter');
    expect(result.error.expression).toBe('missingHelper("x")');
    expect(result.error.message.length).toBeGreaterThan(0);
  });

  it('过滤节点结构非法返回 structure 阶段错误', () => {
    const source = `
filters:
  and: nope
views:
  - type: table
    name: 待读
`;
    const result = resolveBaseBook({ source, basePath: 'index.base', vault: vault([file('a.md')]) });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.stage).toBe('structure');
  });

  it('file.inFolder 匹配文件夹本身及其子目录，不误伤同名前缀目录', () => {
    const source = `
filters:
  and:
    - file.inFolder("Books")
views:
  - type: table
    name: 待读
`;
    const snapshot = vault([
      file('Books/a.md'),
      file('Books/sub/b.md'),
      file('Books2/c.md'),
      file('Other/d.md'),
    ]);
    const result = resolveBaseBook({ source, basePath: 'index.base', vault: snapshot });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.chapters.map((c) => c.path)).toEqual(['Books/a.md', 'Books/sub/b.md']);
  });
});


describe('stripFrontmatter', () => {
  it('剥离普通 frontmatter 与空 frontmatter，不误伤正文里的分隔线', () => {
    expect(stripFrontmatter('---\ntitle: x\n---\nBody')).toBe('Body');
    expect(stripFrontmatter('---\n---\nBody')).toBe('Body');
    expect(stripFrontmatter('Body\n---\nMore')).toBe('Body\n---\nMore');
  });
});
