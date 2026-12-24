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

describe('resolveBaseBook · 完整过滤、公式、日期与排序（02/03）', () => {
  it('公式惰性求值：if / list.join.containsAny / split.replace 与日期比较', () => {
    const source = `
filters:
  and:
    - formula.已读 == "未读"
    - formula.参考类 != true
    - file.mtime > "2026-08-26"
formulas:
  来源: file.folder.split("/")[1].replace(/^[A-Za-z0-9]+-/, "")
  已读: if(所属项目, "已读", "未读")
  参考类: if(知识节点, list(知识节点).join(" ").containsAny("公文写作"), false)
views:
  - type: table
    name: 待整理
`;
    const snapshot = vault([
      file('200-文献笔记/2A0-手工录入/a.md', {}, { mtime: Date.UTC(2026, 8, 1) }),
      file('200-文献笔记/2A0-手工录入/b.md', { 所属项目: '[[项目]]' }, { mtime: Date.UTC(2026, 8, 2) }),
      file('200-文献笔记/2A0-手工录入/c.md', { 知识节点: ['[[公文写作]]'] }, { mtime: Date.UTC(2026, 8, 3) }),
      file('200-文献笔记/2B0-摘录/d.md', { 知识节点: '[[其他]]' }, { mtime: Date.UTC(2026, 8, 4) }),
      file('200-文献笔记/2A0-手工录入/e.md', {}, { mtime: Date.UTC(2026, 7, 1) }),
    ]);

    const result = resolveBaseBook({ source, basePath: '200-文献笔记/200-文献笔记.base', vault: snapshot });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.chapters.map((c) => c.path)).toEqual([
      '200-文献笔记/2A0-手工录入/a.md',
      '200-文献笔记/2B0-摘录/d.md',
    ]);
  });

  it('正则字面量的 matches() 可用（前后空白/中文日期规范化公式）', () => {
    const source = `
filters:
  and:
    - file.ext == "md"
formulas:
  辑录时间规范化: if(辑录时间 && /年/.matches(辑录时间.toString()), 辑录时间.toString().replace("[[", "").replace("]]", "").replace("年", "-").replace("月", "-").replace("日", " ").trim(), "")
  排序时间: if(辑录时间, if(formula.辑录时间规范化, if(/^\\d{4}-\\d{2}-\\d{2}$/.matches(formula.辑录时间规范化), date(formula.辑录时间规范化 + " 00:00:00"), if(/^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2}$/.matches(formula.辑录时间规范化), date(formula.辑录时间规范化 + ":00"), date(formula.辑录时间规范化))), date(辑录时间)), file.ctime)
views:
  - type: table
    name: 表格
    order:
      - formula.排序时间
`;
    const snapshot = vault([
      file('同步/a.md', { 辑录时间: '[[2025年03月07日]]' }, { ctime: 1000 }),
      file('同步/b.md', { 辑录时间: '2025年12月20日 08:30' }, { ctime: 1000 }),
      file('同步/c.md', { 辑录时间: '普通文本' }, { ctime: 1000 }),
      file('同步/d.md', {}, { ctime: 2000 }),
    ]);
    const result = resolveBaseBook({ source, basePath: '同步/index.base', vault: snapshot });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const paths = result.chapters.map((c) => c.path);
    expect(paths).toContain('同步/a.md');
    expect(paths).toContain('同步/b.md');
    expect(paths).toContain('同步/c.md');
    expect(paths).toContain('同步/d.md');
    expect(paths.indexOf('同步/a.md')).toBeLessThan(paths.indexOf('同步/b.md'));
  });

  it('date/today/number/format 与 this.file 可用', () => {
    const source = `
filters:
  and:
    - date(辑录时间).format("yyyy-MM-dd") == "2026-09-01"
    - today().format("yyyy-MM-dd") == "2026-12-20"
    - number(评分) == 12
    - this.file.basename == "1701-日程"
formulas:
  来源: file.basename
views:
  - type: table
    name: 清单
`;
    const snapshot = vault([file('Notes/item.md', { 辑录时间: '2026-09-01T09:00:00', 评分: '12' })]);

    const result = resolveBaseBook({ source, basePath: '1701-日程.base', vault: snapshot });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.chapters.map((c) => c.path)).toEqual(['Notes/item.md']);
  });

  it('未知公式或公式运行时错误返回 formula 阶段错误与属性名', () => {
    const source = `
filters:
  and:
    - formula.不存在 == 1
views:
  - type: table
`;
    const result = resolveBaseBook({ source, basePath: 'index.base', vault: vault([file('a.md')]) });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.stage).toBe('formula');
    expect(result.error.property).toBe('formula.不存在');
  });

  it('多键排序、升降序、limit 与稳定缺失值规则；布局配置被忽略', () => {
    const source = `
filters:
  and: []
views:
  - type: table
    name: 书架
    groupBy:
      property: formula.category
      direction: ASC
    order: [formula.title, file.name]
    columnSize: { file.name: 200 }
    markers: number
    sort:
      - property: 评分
        direction: DESC
      - property: file.name
        direction: ASC
    limit: 2
`;
    const snapshot = vault([
      file('b.md', { 评分: 2 }),
      file('a.md', { 评分: 2 }),
      file('c.md', { 评分: 5 }),
      file('d.md', {}),
    ]);
    const result = resolveBaseBook({ source, basePath: 'index.base', vault: snapshot });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.chapters.map((c) => c.path)).toEqual(['c.md', 'a.md']);
  });

  it('缺失值排在最后且不因方向翻转；相同值保持原顺序', () => {
    const source = (dir: 'ASC' | 'DESC') => `
views:
  - type: table
    sort:
      - property: 评分
        direction: ${dir}
`;
    const snapshot = vault([file('x.md', { 评分: 5 }), file('y.md', {}), file('z.md', { 评分: 1 }), file('w.md', { 评分: 1 })]);
    const asc = resolveBaseBook({ source: source('ASC'), basePath: 'index.base', vault: snapshot });
    expect(asc.ok && asc.chapters.map((c) => c.path)).toEqual(['w.md', 'z.md', 'x.md', 'y.md']);
    const desc = resolveBaseBook({ source: source('DESC'), basePath: 'index.base', vault: snapshot });
    expect(desc.ok && desc.chapters.map((c) => c.path)).toEqual(['x.md', 'w.md', 'z.md', 'y.md']);
  });

  it('接受 200-文献笔记.base 第一 view 的过滤、公式、多键排序与布局样例', () => {
    const source = `
filters:
  and:
    - file.folder.startsWith("200-文献笔记")
    - file.basename != "200-文献笔记"
    - not:
        - file.folder.startsWith("200-文献笔记/2D0-图书笔记")
formulas:
  来源: file.folder.split("/")[1].replace(/^[A-Za-z0-9]+-/, "")
  已读: if(所属项目, "已读", "未读")
  参考类: if(知识节点, list(知识节点).join(" ").containsAny("公文写作"), false)
views:
  - type: table
    name: 待整理
    filters:
      and:
        - formula.已读 == "未读"
        - formula.参考类 != true
        - file.mtime > "2026-08-26"
    order:
      - file.name
      - formula.来源
      - file.ctime
    sort:
      - property: file.ctime
        direction: DESC
      - property: file.name
        direction: DESC
      - property: formula.来源
        direction: DESC
      - property: 辑录时间
        direction: ASC
    columnSize:
      file.mtime: 147
      file.name: 825
`;
    const snapshot = vault([
      file('200-文献笔记/2B0-摘录/x.md', { 辑录时间: '2026-09-02' }, { ctime: 3000, mtime: Date.UTC(2026, 8, 10) }),
      file('200-文献笔记/2A0-手工录入/x.md', { 辑录时间: '2026-09-02' }, { ctime: 3000, mtime: Date.UTC(2026, 8, 1) }),
      file('200-文献笔记/2E0-手工录入/x.md', { 辑录时间: '2026-09-01' }, { ctime: 3000, mtime: Date.UTC(2026, 8, 2) }),
      file('200-文献笔记/2A0-手工录入/gamma.md', { 知识节点: ['[[公文写作]]'] }, { ctime: 3000, mtime: Date.UTC(2026, 8, 12) }),
      file('200-文献笔记/2A0-手工录入/delta.md', { 所属项目: '[[项目]]' }, { ctime: 4000, mtime: Date.UTC(2026, 8, 13) }),
      file('200-文献笔记/2D0-图书笔记/old.md', {}, { ctime: 5000, mtime: Date.UTC(2026, 8, 20) }),
      file('200-文献笔记/2A0-手工录入/old.md', {}, { ctime: 1000, mtime: Date.UTC(2026, 7, 1) }),
    ]);
    const result = resolveBaseBook({
      source,
      basePath: '200-文献笔记/200-文献笔记.base',
      vault: { ...snapshot, now: Date.UTC(2026, 11, 20) },
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // ctime 相同（3000）、file.name 相同（x.md）→ formula.来源 DESC 决定摘录在手工录入前；
    // 同为手工录入的两篇再由辑录时间 ASC 分先后。
    expect(result.chapters.map((c) => c.path)).toEqual([
      '200-文献笔记/2B0-摘录/x.md',
      '200-文献笔记/2E0-手工录入/x.md',
      '200-文献笔记/2A0-手工录入/x.md',
    ]);
  });

  it('not 为空或 null 返回 structure 错误', () => {
    for (const source of ['filters:\n  not: null\nviews:\n  - type: table\n', 'filters:\n  not: []\nviews:\n  - type: table\n']) {
      const result = resolveBaseBook({ source, basePath: 'index.base', vault: vault([file('a.md')]) });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.error.stage).toBe('structure');
    }
  });

  it('sort 结构非法返回 structure 错误', () => {
    const source = "views:\n  - type: table\n    sort: nope\n";
    const result = resolveBaseBook({ source, basePath: 'index.base', vault: vault([]) });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.stage).toBe('structure');
  });
});
