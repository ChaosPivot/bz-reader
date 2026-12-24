// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Component, MarkdownRenderer, type App } from 'obsidian';
import { BaseBookEngineHost } from '../src/engine/base/host';
import { DEFAULT_PREFS } from '../src/data/prefs';
import { baseHrefOf } from '../src/data/base-book';

function makeApp(
  files: Record<string, string>,
  props: Record<string, Record<string, unknown>> = {},
  cacheExtra: Record<string, { tags?: Array<{ tag: string }>; links?: Array<{ link: string }> }> = {},
): App {
  const adapter = {
    async read(path: string): Promise<string> {
      if (!(path in files)) throw new Error(`ENOENT ${path}`);
      return files[path]!;
    },
  };
  const list = Object.keys(files).map((path) => ({
    path,
    stat: { size: files[path]!.length, mtime: 1000, ctime: 1000 },
  }));
  const vault = {
    adapter,
    getFiles: () => list,
    getMarkdownFiles: () => list.filter((f) => f.path.endsWith('.md')),
    getAbstractFileByPath: (path: string) => list.find((f) => f.path === path) ?? null,
    read: async (file: { path: string }) => files[file.path] ?? '',
  };
  const metadataCache = {
    getFileCache: (file: { path: string }) => ({
      frontmatter: props[file.path] ?? {},
      ...(cacheExtra[file.path] ?? {}),
    }),
  };
  return { vault, metadataCache } as unknown as App;
}

const BASE_INDEX = `
filters:
  and:
    - file.inFolder("Books")
views:
  - type: table
    name: 待读
`;

function mountOpts(over: Record<string, unknown> = {}) {
  return {
    prefs: DEFAULT_PREFS,
    onReady: vi.fn(),
    ...over,
  };
}

let renderSpy: ReturnType<typeof vi.spyOn>;
let unloadSpy: ReturnType<typeof vi.spyOn>;
let container: HTMLElement;

/** PoC（iframe 隔离）后正文渲染进 iframe 文档：断言从这里取内容 */
function frameDoc(c: HTMLElement): Document {
  return c.querySelector('iframe')!.contentDocument!;
}

beforeEach(() => {
  container = document.createElement('div');
  /* iframe 只有连进文档才有浏览上下文（contentDocument 才可用） */
  document.body.appendChild(container);
  renderSpy = vi.spyOn(MarkdownRenderer, 'render');
  unloadSpy = vi.spyOn(Component.prototype, 'unload');
});

afterEach(() => {
  vi.restoreAllMocks();
  container.remove();
});

describe('BaseBookEngineHost · ReaderEngine 接缝', () => {
  it('打开 base 书：TOC 为扁平章节，首章渲染标题与剥离 frontmatter 后的正文，sourcePath 为笔记路径', async () => {
    const app = makeApp(
      {
        'Books/index.base': BASE_INDEX,
        'Books/one.md': '---\ntitle: Secret\n---\n# One\n\nHello one',
        'Books/two.md': 'Second body',
        'Other/skip.md': 'Skip me',
      },
      { 'Books/one.md': { title: 'Secret' } },
    );
    const host = new BaseBookEngineHost(app);
    const opts = mountOpts();

    await host.mount(container, 'Books/index.base', opts as never);
    await host.start();

    expect(renderSpy).toHaveBeenCalled();
    const firstCall = renderSpy.mock.calls[0] as unknown[];
    expect(firstCall[1]).toBe('# One\n\nHello one');
    expect(firstCall[3]).toBe('Books/one.md');

    expect(host.toc().map((x) => x.label)).toEqual(['one', 'two']);
    expect(host.toc().map((x) => x.href)).toEqual([baseHrefOf('Books/one.md'), baseHrefOf('Books/two.md')]);
    expect(host.currentChapterIndex).toBe(0);
    expect(host.currentChapterHref()).toBe(baseHrefOf('Books/one.md'));
    expect(host.currentText()).toContain('Hello one');
    expect(frameDoc(container).body.textContent).toContain('one');
    expect(frameDoc(container).body.textContent).not.toContain('Secret');
    expect(frameDoc(container).querySelector('.bzr-base-chapter-title')?.textContent).toBe('one');
    expect(opts.onReady).toHaveBeenCalledTimes(1);
  });

  it('解析/求值错误：显示明确错误且不展示目录，不向调用方抛错', async () => {
    const app = makeApp({
      'Books/index.base': 'filters:\n  and:\n    - missingHelper("x")\nviews:\n  - type: table\n',
      'Books/one.md': 'One',
    });
    const host = new BaseBookEngineHost(app);
    const opts = mountOpts();

    await host.mount(container, 'Books/index.base', opts as never);
    await host.start();

    expect(host.toc()).toEqual([]);
    expect(host.currentChapterIndex).toBe(0);
    expect(frameDoc(container).body.textContent).toContain('missingHelper("x")');
    expect(frameDoc(container).querySelector('.bzr-base-state.is-error')).toBeTruthy();
    expect(opts.onReady).toHaveBeenCalledTimes(1);
  });

  it('YAML 解析失败：显示错误状态而不是抛出', async () => {
    const app = makeApp({
      'Books/index.base': 'views: [\n',
      'Books/one.md': 'One',
    });
    const host = new BaseBookEngineHost(app);

    await host.mount(container, 'Books/index.base', mountOpts() as never);

    expect(host.toc()).toEqual([]);
    expect(frameDoc(container).querySelector('.bzr-base-state.is-error')).toBeTruthy();
    expect(frameDoc(container).body.textContent).not.toContain('One');
  });

  it('第一视图零匹配：显示空状态，目录为空', async () => {
    const app = makeApp({
      'Books/index.base': 'filters:\n  and:\n    - file.inFolder("Missing")\nviews:\n  - type: table\n',
      'Books/one.md': 'One',
    });
    const host = new BaseBookEngineHost(app);

    await host.mount(container, 'Books/index.base', mountOpts() as never);
    await host.start();

    expect(host.toc()).toEqual([]);
    expect(frameDoc(container).querySelector('.bzr-base-state.is-empty')).toBeTruthy();
    expect(frameDoc(container).body.textContent?.length).toBeGreaterThan(0);
  });

  it('读取 .base 文件失败：显示错误状态', async () => {
    const app = makeApp({ 'Books/one.md': 'One' });
    const host = new BaseBookEngineHost(app);

    await host.mount(container, 'Books/missing.base', mountOpts() as never);

    expect(frameDoc(container).querySelector('.bzr-base-state.is-error')).toBeTruthy();
  });

  it('destroy 清理当前 Markdown 组件与容器内容', async () => {
    const app = makeApp({
      'Books/index.base': BASE_INDEX,
      'Books/one.md': 'Body',
    });
    const host = new BaseBookEngineHost(app);
    await host.mount(container, 'Books/index.base', mountOpts() as never);

    await host.destroy();

    expect(unloadSpy).toHaveBeenCalled();
    expect(container.childElementCount).toBe(0);
  });
  it('snapshot 带上 metadataCache 的 tags/links：file.hasTag / file.hasLink 过滤可用', async () => {
    const app = makeApp(
      {
        'Books/index.base': 'filters:\n  and:\n    - file.hasTag("项目")\n    - file.hasLink("Goal")\nviews:\n  - type: table\n',
        'Books/a.md': 'A',
        'Books/b.md': 'B',
      },
      {},
      { 'Books/a.md': { tags: [{ tag: '#项目' }], links: [{ link: 'Goal' }] } },
    );
    const host = new BaseBookEngineHost(app);

    await host.mount(container, 'Books/index.base', mountOpts() as never);

    expect(host.toc().map((x) => x.label)).toEqual(['a']);
  });

  it('章节渲染失败：显示章节错误而不是目录解析失败，并卸载已加载组件', async () => {
    const app = makeApp({
      'Books/index.base': BASE_INDEX,
      'Books/one.md': 'Body',
    });
    renderSpy.mockRejectedValueOnce(new Error('render boom'));
    const host = new BaseBookEngineHost(app);

    await host.mount(container, 'Books/index.base', mountOpts() as never);

    expect(frameDoc(container).body.textContent).toContain('one');
    expect(frameDoc(container).body.textContent).toContain('render boom');
    expect(frameDoc(container).body.textContent).not.toContain('目录解析失败');
    expect(unloadSpy).toHaveBeenCalled();
  });

});
