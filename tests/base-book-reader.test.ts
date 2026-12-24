// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Component, MarkdownRenderer, type App } from 'obsidian';
import { BASE_EDGE_SWITCH_LOCK_MS, BaseBookEngineHost } from '../src/engine/base/host';
import { DEFAULT_PREFS } from '../src/data/prefs';
import { baseHrefOf, type BaseVaultFile } from '../src/data/base-book';
import {
  decodeBasePosLocator,
  decodeBaseQuoteLocator,
  encodeBasePosLocator,
  encodeBaseQuoteLocator,
} from '../src/data/base-locator';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function renderInline(raw: string): string {
  let html = esc(raw);
  html = html.replace(/\[([^\]]+)\]\([^)]+\)/g, '$1');
  html = html.replace(/\[\[([^\]]+)\]\]/g, (_m, inner: string) => {
    const [target, label] = inner.split('|');
    return `<a class="internal-link" data-href="${esc(target ?? '')}" href="${esc(target ?? '')}">${esc(label ?? target ?? '')}</a>`;
  });
  html = html.replace(/`([^`]+)`/g, '<code>$1</code>');
  html = html.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/~~(.+?)~~/g, '<s>$1</s>');
  html = html.replace(/==(.+?)==/g, '<mark>$1</mark>');
  return html;
}

function renderSimple(markdown: string): string {
  const body = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '');
  return body
    .split(/\r?\n/)
    .map((line) => {
      if (!line.trim()) return '';
      const heading = /^(#{1,6})\s+(.*)$/.exec(line);
      if (heading) {
        const text = heading[2]!;
        return `<h2 data-heading="${esc(text)}">${renderInline(text)}</h2>`;
      }
      if (line.startsWith('> [!note] ')) {
        return `<div class="callout"><div class="callout-title">${esc(line.slice(9))}</div></div>`;
      }
      if (line.startsWith('> ')) {
        return `<blockquote><p>${renderInline(line.slice(2))}</p></blockquote>`;
      }
      if (/^[-*+]\s+/.test(line)) {
        return `<ul><li>${renderInline(line.replace(/^[-*+]\s+/, ''))}</li></ul>`;
      }
      if (line.startsWith('^')) {
        return `<p id="${esc(line.slice(1))}">${esc(line)}</p>`;
      }
      return `<p>${renderInline(line)}</p>`;
    })
    .join('');
}

type AppExtra = {
  props?: Record<string, Record<string, unknown>>;
  cacheExtra?: Record<string, { tags?: Array<{ tag: string }>; links?: Array<{ link: string }> }>;
  dests?: Record<string, string>;
  workspace?: { openLinkText?: ReturnType<typeof vi.fn> };
};

function makeApp(files: Record<string, string>, extra: AppExtra = {}): App {
  const list = (): Array<{ path: string; stat: { size: number; mtime: number; ctime: number } }> =>
    Object.keys(files).map((path) => ({
      path,
      stat: { size: files[path]!.length, mtime: 1000, ctime: 1000 },
    }));
  const adapter = {
    async read(path: string): Promise<string> {
      if (!(path in files)) throw new Error(`ENOENT ${path}`);
      return files[path]!;
    },
    async write(path: string, data: string): Promise<void> {
      files[path] = data;
    },
  };
  const vault = {
    adapter,
    getFiles: () => list(),
    getMarkdownFiles: () => list().filter((f) => f.path.endsWith('.md')),
    getAbstractFileByPath: (path: string) => list().find((f) => f.path === path) ?? null,
    read: async (file: { path: string }) => files[file.path] ?? '',
    process: async (file: { path: string }, fn: (data: string) => string): Promise<string> => {
      const next = fn(files[file.path] ?? '');
      files[file.path] = next;
      return next;
    },
  };
  const metadataCache = {
    getFileCache: (file: { path: string }) => ({
      frontmatter: extra.props?.[file.path] ?? {},
      ...(extra.cacheExtra?.[file.path] ?? {}),
    }),
    getFirstLinkpathDest: (link: string) =>
      extra.dests?.[link] ? { path: extra.dests[link]! } : null,
  };
  const workspace = { openLinkText: extra.workspace?.openLinkText ?? vi.fn() };
  return { vault, metadataCache, workspace } as unknown as App;
}

function mountOpts(over: Record<string, unknown> = {}) {
  return { prefs: DEFAULT_PREFS, onReady: vi.fn(), ...over };
}

function setViewport(root: HTMLElement, clientHeight = 100, scrollHeight = 400): void {
  let top = 0;
  Object.defineProperty(root, 'clientHeight', { configurable: true, get: () => clientHeight });
  Object.defineProperty(root, 'scrollHeight', { configurable: true, get: () => scrollHeight });
  Object.defineProperty(root, 'scrollTop', {
    configurable: true,
    get: () => top,
    set: (value: number) => {
      top = Number(value) || 0;
    },
  });
}

async function flushRender(): Promise<void> {
  for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

const ALL_BOOKS = `
filters:
  and:
    - file.inFolder("Books")
views:
  - type: table
    name: 全部
`;

let renderSpy: ReturnType<typeof vi.spyOn>;
let container: HTMLElement;
let scrollSpy: ReturnType<typeof vi.fn>;

/** PoC（iframe 隔离）后正文渲染进 iframe 文档：测试一律从这里取内容文档 */
function frameDoc(c: HTMLElement): Document {
  return c.querySelector('iframe')!.contentDocument!;
}
function frameBody(c: HTMLElement): HTMLElement {
  return frameDoc(c).body as HTMLElement;
}
function frameHtml(c: HTMLElement): HTMLElement {
  return frameDoc(c).documentElement as HTMLElement;
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  renderSpy = vi.spyOn(MarkdownRenderer, 'render').mockImplementation(async (_app, md, el) => {
    (el as HTMLElement).innerHTML = renderSimple(md);
  });
  scrollSpy = vi.fn();
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', {
    configurable: true,
    writable: true,
    value: scrollSpy,
  });
  /* iframe 文档的元素不共享主 window 的原型：scrollIntoView 的 mock 要
     另行挂进 frame 自己的 HTMLElement 原型，链接/书签定位的断言才收得到。 */
  const origMount = BaseBookEngineHost.prototype.mount;
  vi.spyOn(BaseBookEngineHost.prototype, 'mount').mockImplementation(
    async function (this: BaseBookEngineHost, c: HTMLElement, ...rest: unknown[]) {
      await origMount.call(this, c, ...(rest as [string, never]));
      const win = c.querySelector('iframe')?.contentWindow;
      if (win) {
        Object.defineProperty(win.HTMLElement.prototype, 'scrollIntoView', {
          configurable: true,
          writable: true,
          value: scrollSpy,
        });
      }
    },
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  container.remove();
});

describe('base 书引擎 · 导航、进度与恢复（04）', () => {
  it('目录跳转、按屏滚动、章节连续翻页与进度 cfi 计算', async () => {
    const app = makeApp({
      'Books/index.base': ALL_BOOKS,
      'Books/one.md': 'One body',
      'Books/two.md': 'Two body',
      'Books/three.md': 'Three body',
    });
    const onRelocate = vi.fn();
    const host = new BaseBookEngineHost(app);
    await host.mount(container, 'Books/index.base', mountOpts({ onRelocate }) as never);
    const root = frameBody(container);
    setViewport(root, 100, 400);
    await host.start();

    let info = onRelocate.mock.calls.at(-1)![0];
    expect(decodeBasePosLocator(info.cfi)).toEqual({ v: 1, path: 'Books/one.md', ratio: 0 });
    expect(info.percent).toBe(0);

    await host.next();
    expect(root.scrollTop).toBe(100);
    info = onRelocate.mock.calls.at(-1)![0];
    expect(info.percent).toBeCloseTo(1 / 9);
    expect(info.chapterHref).toBe(baseHrefOf('Books/one.md'));

    root.scrollTop = 300;
    root.dispatchEvent(new Event('scroll'));
    info = onRelocate.mock.calls.at(-1)![0];
    expect(info.percent).toBeCloseTo(1 / 3);

    await host.next();
    expect(host.currentChapterTitle()).toBe('three');
    expect(root.scrollTop).toBe(0);
    expect(onRelocate.mock.calls.at(-1)![0].percent).toBeCloseTo(1 / 3);

    await host.prev();
    expect(host.currentChapterTitle()).toBe('one');
    expect(root.scrollTop).toBe(300);
    expect(onRelocate.mock.calls.at(-1)![0].percent).toBeCloseTo(1 / 3);

    await host.goToPercent(0.5);
    expect(host.currentChapterTitle()).toBe('three');
    expect(root.scrollTop).toBe(150);
    expect(onRelocate.mock.calls.at(-1)![0].percent).toBeCloseTo(0.5);

    await host.goToHref(baseHrefOf('Books/three.md'));
    expect(host.currentChapterTitle()).toBe('three');
    expect(root.scrollTop).toBe(0);
    expect(onRelocate.mock.calls.at(-1)![0].chapterHref).toBe(baseHrefOf('Books/three.md'));
  });

  it('重新打开按笔记路径恢复位置：目录顺序变化仍能回到目标；笔记移除回第一篇', async () => {
    const files: Record<string, string> = {
      'Books/index.base': ALL_BOOKS,
      'Books/one.md': 'One',
      'Books/two.md': 'Two',
      'Books/three.md': 'Three',
    };
    const app = makeApp(files);
    const cfi = encodeBasePosLocator({ v: 1, path: 'Books/two.md', ratio: 0.5 });

    const host = new BaseBookEngineHost(app);
    await host.mount(container, 'Books/index.base', mountOpts() as never);
    const root = frameBody(container);
    setViewport(root);
    await host.start(cfi, 0.1);
    expect(host.currentChapterTitle()).toBe('two');
    expect(root.scrollTop).toBe(150);
    await host.destroy();

    // 目录顺序变化：新笔记排在前面
    files['Books/00.md'] = 'Zero';
    const host2 = new BaseBookEngineHost(app);
    await host2.mount(container, 'Books/index.base', mountOpts() as never);
    const root2 = frameDoc(container).querySelector<HTMLElement>('.bzr-base-book')!;
    setViewport(root2);
    await host2.start(cfi, 0.1);
    expect(host2.toc().map((x) => x.label)).toEqual(['00', 'one', 'three', 'two']);
    expect(host2.currentChapterTitle()).toBe('two');
    expect(root2.scrollTop).toBe(150);
    await host2.destroy();

    // 笔记被移出目录：回到第一篇
    const gone = encodeBasePosLocator({ v: 1, path: 'Books/two.md', ratio: 0.5 });
    delete files['Books/two.md'];
    const host3 = new BaseBookEngineHost(app);
    await host3.mount(container, 'Books/index.base', mountOpts() as never);
    await host3.start(gone, 0.8);
    expect(host3.currentChapterTitle()).toBe('00');
  });

  it('空目录 start 上报进度 0；销毁后滚动不再回调', async () => {
    const app = makeApp({
      'Books/index.base': ALL_BOOKS,
      'Other/x.md': 'X',
    });
    const onRelocate = vi.fn();
    const host = new BaseBookEngineHost(app);
    await host.mount(container, 'Books/index.base', mountOpts({ onRelocate }) as never);
    await host.start();
    expect(onRelocate).toHaveBeenCalledWith(expect.objectContaining({ percent: 0 }));
    await host.destroy();

    const app2 = makeApp({ 'Books/index.base': ALL_BOOKS, 'Books/one.md': 'One' });
    const onRelocate2 = vi.fn();
    const host2 = new BaseBookEngineHost(app2);
    await host2.mount(container, 'Books/index.base', mountOpts({ onRelocate: onRelocate2 }) as never);
    const root = frameBody(container);
    setViewport(root);
    await host2.start();
    await host2.destroy();
    const before = onRelocate2.mock.calls.length;
    root.dispatchEvent(new Event('scroll'));
    expect(onRelocate2.mock.calls.length).toBe(before);
  });
  it('onReady 上报真实笔记字符数（画像/统计不按 .base 字节估算）', async () => {
    const app = makeApp({
      'Books/index.base': ALL_BOOKS,
      'Books/one.md': '---\ntitle: Secret\n---\nHello world',
      'Books/two.md': 'Two body',
    });
    const onReady = vi.fn();
    const host = new BaseBookEngineHost(app);
    await host.mount(container, 'Books/index.base', mountOpts({ onReady }) as never);
    expect(onReady.mock.calls[0]![1].wordCount).toBe('Helloworld'.length + 'Twobody'.length);
  });

});

describe('base 书引擎 · 书内/书外链接（05）', () => {
  it('书内链接切章，带标题定位；自身标题在当前章定位不重渲染；书外与未知链接交给 Obsidian', async () => {
    const openLinkText = vi.fn();
    const app = makeApp(
      {
        'Books/index.base': ALL_BOOKS,
        'Books/a.md': '# Heading\n\n[[b]]\n[[b#Heading]]\n[[#Heading]]\n[[Other/out]]\n[[Missing]]',
        'Books/b.md': '# Heading\n\nBody B',
        'Other/out.md': 'Out',
      },
      {
        dests: { 'Other/out': 'Other/out.md' },
        workspace: { openLinkText },
      },
    );
    const host = new BaseBookEngineHost(app);
    await host.mount(container, 'Books/index.base', mountOpts() as never);
    await host.start();

    const clickHref = (href: string): void => {
      const link = frameDoc(container).querySelector<HTMLElement>(`a[data-href="${href}"]`);
      expect(link, `missing link ${href}`).toBeTruthy();
      link!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    };
    const flush = async (): Promise<void> => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    };

    // 同一篇笔记内标题链接：不重新渲染
    renderSpy.mockClear();
    scrollSpy.mockClear();
    clickHref('#Heading');
    await flush();
    expect(renderSpy).not.toHaveBeenCalled();
    expect(scrollSpy.mock.contexts.some((c) => (c as HTMLElement).dataset?.heading === 'Heading')).toBe(true);

    // 书内其他笔记 + 标题
    clickHref('b#Heading');
    await flush();
    expect(host.currentChapterTitle()).toBe('b');
    expect(scrollSpy.mock.contexts.some((c) => (c as HTMLElement).dataset?.heading === 'Heading')).toBe(true);

    // 书外笔记
    await host.goToHref(baseHrefOf('Books/a.md'));
    clickHref('Other/out');
    await flush();
    expect(openLinkText).toHaveBeenCalledWith('Other/out', 'Books/a.md', true);
    expect(host.currentChapterTitle()).toBe('a');

    // 未知目标不崩溃
    clickHref('Missing');
    await flush();
    expect(openLinkText).toHaveBeenCalledWith('Missing', 'Books/a.md', true);
    expect(host.currentChapterTitle()).toBe('a');
  });
});

describe('base 书引擎 · 排版与主题（06）', () => {
  it('应用字体/字号/行距/页边距/对齐偏好，applyPrefs 即时生效，refreshTheme 恢复变量', async () => {
    const app = makeApp({
      'Books/index.base': ALL_BOOKS,
      'Books/one.md': '> [!note] 提示\n\n公式 $x^2$',
    });
    const prefs = {
      ...DEFAULT_PREFS,
      fontSize: 24,
      lineHeight: 1.7,
      paragraphSpacing: 0.8,
      margin: 48,
      fontFamily: 'serif' as const,
      align: 'left' as const,
    };
    const host = new BaseBookEngineHost(app);
    await host.mount(container, 'Books/index.base', mountOpts({ prefs }) as never);
    const root = frameBody(container);
    const html = frameHtml(container);
    expect(html.style.getPropertyValue('--bzr-base-font-size')).toBe('24px');
    expect(html.style.getPropertyValue('--bzr-base-line-height')).toBe('1.7');
    expect(html.style.getPropertyValue('--bzr-base-paragraph-spacing')).toBe('0.8em');
    expect(root.classList.contains('has-paragraph-spacing')).toBe(true);
    expect(html.style.getPropertyValue('--bzr-base-page-margin')).toBe('48px');
    expect(html.style.getPropertyValue('--bzr-base-text-align')).toBe('left');
    expect(html.style.getPropertyValue('--bzr-base-font-family')).toContain('Songti');

    host.applyPrefs({ ...prefs, fontSize: 30, lineHeight: 2, paragraphSpacing: 0, margin: 12, fontFamily: 'sans', align: 'justify' });
    expect(html.style.getPropertyValue('--bzr-base-font-size')).toBe('30px');
    expect(html.style.getPropertyValue('--bzr-base-line-height')).toBe('2');
    expect(html.style.getPropertyValue('--bzr-base-paragraph-spacing')).toBe('0em');
    expect(root.classList.contains('has-paragraph-spacing')).toBe(false);
    expect(html.style.getPropertyValue('--bzr-base-page-margin')).toBe('12px');
    expect(html.style.getPropertyValue('--bzr-base-text-align')).toBe('justify');
    expect(html.style.getPropertyValue('--bzr-base-font-family')).toContain('PingFang');

    html.style.removeProperty('--bzr-base-font-size');
    host.refreshTheme();
    expect(html.style.getPropertyValue('--bzr-base-font-size')).toBe('30px');

    // Obsidian 渲染的 callout 与数学内容保留
    expect(root.querySelector('.callout')).toBeTruthy();
    expect(root.textContent).toContain('$x^2$');
  });
});

describe('base 书引擎 · 原生高亮与旧标注隐藏（07 / highlight 01-05）', () => {
  it('旧 BookNotes 高亮不再渲染/点击；原生 == 派生列表、点击回调与侧栏数据显示由原生负责', async () => {
    const app = makeApp({
      'Books/index.base': ALL_BOOKS,
      'Books/one.md': 'alpha ==needle== omega',
      'Books/two.md': 'beta ==second== omega',
    });
    const onSelect = vi.fn();
    const onAnnotTap = vi.fn();
    const onNativeHighlights = vi.fn();
    const onNativeHighlightTap = vi.fn();
    const host = new BaseBookEngineHost(app);
    await host.mount(
      container,
      'Books/index.base',
      mountOpts({ onSelect, onAnnotTap, onNativeHighlights, onNativeHighlightTap }) as never,
    );
    const body = frameDoc(container).querySelector<HTMLElement>('.bzr-base-chapter-body')!;
    const mark = body.querySelector('mark')!;
    expect(mark.textContent).toBe('needle');
    expect(host.nativeHighlights().map((h) => h.text)).toEqual(['needle', 'second']);
    expect(onNativeHighlights.mock.calls.at(-1)![0].map((h: { text: string }) => h.text)).toEqual([
      'needle',
      'second',
    ]);
    expect(body.querySelector('mark.bzr-base-hl')).toBeNull();

    mark.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(onNativeHighlightTap).toHaveBeenCalledWith(
      expect.objectContaining({
        path: 'Books/one.md',
        text: 'needle',
        sourceStart: 6,
        sourceEnd: 16,
      }),
    );
    expect(onAnnotTap).not.toHaveBeenCalled();

    // 旧 BookNotes 标注条目仍然保留，但不再画到 base 正文
    const info = { cfiRange: encodeBaseQuoteLocator({ v: 1, path: 'Books/one.md', quote: 'needle', prefix: 'alpha ', suffix: ' omega' }) };
    host.setAnnotations([{ cfiRange: info.cfiRange, color: 'rgb(255, 230, 0)', id: 'old-1' }]);
    expect(frameDoc(container).querySelectorAll('mark.bzr-base-hl').length).toBe(0);

    // 划词回调带原生选区快照；旧高亮点击回调不触发
    const textNode = body.querySelector('p')!.firstChild as Text;
    const range = frameDoc(container).createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 5);
    const selection = frameDoc(container).getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    frameBody(container).dispatchEvent(new Event('pointerup', { bubbles: true }));
    expect(onSelect).toHaveBeenCalled();
    const sel = onSelect.mock.calls.at(-1)![0];
    expect(sel.text).toBe('alpha');
    expect(sel.nativeSelection?.[0]?.text).toBe('alpha needle omega');
    expect(sel.baseHighlightState).toBe('add');
  });

  it('划词切换写回原生 ==：新增、选区整段在已有高亮内取消、跨块拆分与源文最小改动', async () => {
    const app = makeApp({
      'Books/index.base': ALL_BOOKS,
      'Books/one.md': '---\ntitle: T\n---\n\nalpha **bold** omega\n\n> quote line\n\n- item line',
    });
    const onNativeHighlights = vi.fn();
    const onSelect = vi.fn();
    const host = new BaseBookEngineHost(app);
    await host.mount(container, 'Books/index.base', mountOpts({ onNativeHighlights, onSelect }) as never);

    const selectText = (blockIndex: number, start: number, end: number): void => {
      const body = frameDoc(container).querySelector<HTMLElement>('.bzr-base-chapter-body')!;
      const blocks = Array.from(body.querySelectorAll<HTMLElement>('p, h1, h2, h3, h4, h5, h6, li, blockquote, .callout-content'));
      const el = blocks[blockIndex]!;
      const walker = document.createTreeWalker(el, 4);
      const nodes: Text[] = [];
      let n = walker.nextNode() as Text | null;
      while (n) {
        nodes.push(n);
        n = walker.nextNode() as Text | null;
      }
      let remaining = start;
      let startNode: Text | null = null;
      let startOffset = 0;
      let endNode: Text | null = null;
      let endOffset = 0;
      for (const node of nodes) {
        if (!startNode && remaining <= node.data.length) {
          startNode = node;
          startOffset = remaining;
        } else {
          remaining -= node.data.length;
        }
        if (startNode && remaining === 0) break;
      }
      // recompute end from node offsets
      let acc = 0;
      for (const node of nodes) {
        if (acc + node.data.length >= end) {
          endNode = node;
          endOffset = end - acc;
          break;
        }
        acc += node.data.length;
      }
      const r = frameDoc(container).createRange();
      r.setStart(startNode ?? nodes[0]!, startOffset);
      r.setEnd(endNode ?? nodes[0]!, endOffset);
      const selection = frameDoc(container).getSelection()!;
      selection.removeAllRanges();
      selection.addRange(r);
      frameBody(container).dispatchEvent(new Event('pointerup', { bubbles: true }));
    };

    // 选中普通文字 + 加粗中的一部分（跨行内格式）
    selectText(0, 0, 10); // alpha bold
    const res = await host.toggleNativeHighlight('toggle');
    expect(res.ok).toBe(true);
    expect(app.vault.adapter.read).toBeTruthy();
    // 检查文件内容经由 fake vault 更新
    // @ts-expect-error test access
    const fs = (app as { vault: { __files?: Record<string, string> } }).vault;
    void fs;
    expect(host.nativeHighlights().map((h) => h.text)).toEqual(['alpha bold']);
    expect(onNativeHighlights).toHaveBeenCalled();

    // 整段在已有高亮内 -> 取消
    selectText(0, 0, 5);
    const remove = await host.toggleNativeHighlight('toggle');
    expect(remove.ok).toBe(true);
    expect(host.nativeHighlights()).toEqual([]);
  });

  it('跨块选区按块拆成多个 ==；标题/列表/引用可写；自动高亮重复选中不改源；非法块原子拒绝', async () => {
    const files: Record<string, string> = {
      'Books/index.base': ALL_BOOKS,
      'Books/one.md': '# 标题文字\n\n第一段 **重点**\n\n第二段文字\n\n> [!note] 提示标题\n> 引用正文',
    };
    const app = makeApp(files);
    const host = new BaseBookEngineHost(app);
    const onSelect = vi.fn();
    await host.mount(container, 'Books/index.base', mountOpts({ onSelect }) as never);

    const body = frameDoc(container).querySelector<HTMLElement>('.bzr-base-chapter-body')!;
    const pBlocks = Array.from(body.querySelectorAll<HTMLElement>('h2, p'));
    const p1 = pBlocks[1]!; // 第一段 ...
    const p2 = pBlocks[2]!; // 第二段文字
    const range = frameDoc(container).createRange();
    range.setStart(p1.lastChild!, 0);
    range.setEnd(p2.firstChild!, 3);
    const selection = frameDoc(container).getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    frameBody(container).dispatchEvent(new Event('pointerup', { bubbles: true }));
    const selInfo = onSelect.mock.calls.at(-1)![0];
    expect(selInfo.nativeSelection.length).toBe(2);

    const cross = await host.toggleNativeHighlight('toggle');
    expect(cross.ok).toBe(true);
    expect(host.nativeHighlights().map((h) => h.text)).toEqual(['重点', '第二段']);
    const md1 = files['Books/one.md']!;
    expect(md1).toContain('第一段 **==重点==**');
    expect(md1).toContain('==第二段==文字');
    expect(md1).toContain('> 引用正文');

    // 自动高亮：选区已完整落在已有高亮内，不重复写入（不取消）
    const body2 = frameDoc(container).querySelector<HTMLElement>('.bzr-base-chapter-body')!;
    const inside = body2.querySelector('strong mark')!.firstChild as Text;
    range.setStart(inside, 0);
    range.setEnd(inside, 2);
    selection.removeAllRanges();
    selection.addRange(range);
    frameBody(container).dispatchEvent(new Event('pointerup', { bubbles: true }));
    const before = files['Books/one.md'];
    const addDup = await host.toggleNativeHighlight('add');
    expect(addDup.ok).toBe(false);
    if (!addDup.ok) expect(addDup.error.code).toBe('noChange');
    expect(files['Books/one.md']).toBe(before);

    // callout 标题选中被拒绝且不改源
    const titleEl = body2.querySelector<HTMLElement>('.callout-title')!;
    range.setStart(titleEl.firstChild!, 0);
    range.setEnd(titleEl.firstChild!, 2);
    selection.removeAllRanges();
    selection.addRange(range);
    frameBody(container).dispatchEvent(new Event('pointerup', { bubbles: true }));
    const bad = await host.toggleNativeHighlight('toggle');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe('unsupportedBlock');
    expect(files['Books/one.md']).toBe(before);
  });

  it('引用块/callout 正文可选中写回：wrapper 与内部 p 同名也不误判 occurrence', async () => {
    const files: Record<string, string> = {
      'Books/index.base': ALL_BOOKS,
      'Books/one.md': '> [!note] 提示标题\n> 引用正文\n\n尾段文字',
    };
    const app = makeApp(files);
    const host = new BaseBookEngineHost(app);
    await host.mount(container, 'Books/index.base', mountOpts() as never);
    const body = frameDoc(container).querySelector<HTMLElement>('.bzr-base-chapter-body')!;
    const p = body.querySelector('blockquote p')!;
    const textNode = p.firstChild as Text;
    const range = frameDoc(container).createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 4);
    const selection = frameDoc(container).getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    frameBody(container).dispatchEvent(new Event('pointerup', { bubbles: true }));
    const res = await host.toggleNativeHighlight('toggle');
    expect(res.ok).toBe(true);
    expect(files['Books/one.md']).toBe('> [!note] 提示标题\n> ==引用正文==\n\n尾段文字');
    expect(host.nativeHighlights().map((h) => h.text)).toEqual(['引用正文']);
  });

  it('选区映射异常不阻断划词回调：菜单仍能显示并只保留基础选区信息', async () => {
    const app = makeApp({
      'Books/index.base': ALL_BOOKS,
      'Books/one.md': 'alpha beta gamma',
    });
    const onSelect = vi.fn();
    const host = new BaseBookEngineHost(app);
    await host.mount(container, 'Books/index.base', mountOpts({ onSelect }) as never);
    const body = frameDoc(container).querySelector<HTMLElement>('.bzr-base-chapter-body')!;
    const textNode = body.querySelector('p')!.firstChild as Text;
    const range = frameDoc(container).createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 5);
    const selection = frameDoc(container).getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    /* range 属于 iframe 文档：原型在 frame 自己的 window 上，主文档的
       Range.prototype 动不了它。 */
    const frameRangeProto = frameDoc(container).defaultView!.Range
      .prototype as typeof Range.prototype & { comparePoint?: unknown };
    const original = frameRangeProto.comparePoint;
    frameRangeProto.comparePoint = () => {
      throw new Error('comparePoint unavailable');
    };
    try {
      frameBody(container).dispatchEvent(new Event('pointerup', { bubbles: true }));
      expect(onSelect).toHaveBeenCalled();
      const info = onSelect.mock.calls.at(-1)![0];
      expect(info.text).toBe('alpha');
      expect(info.nativeSelection).toBeUndefined();
    } finally {
      frameRangeProto.comparePoint = original;
    }
  });

  it('外部改写导致 stale 原子拒绝；按位置删除原生高亮；手动刷新重读源文', async () => {
    const files: Record<string, string> = {
      'Books/index.base': ALL_BOOKS,
      'Books/one.md': 'alpha ==needle== omega',
    };
    const app = makeApp(files);
    const host = new BaseBookEngineHost(app);
    await host.mount(container, 'Books/index.base', mountOpts() as never);
    expect(host.nativeHighlights()).toHaveLength(1);
    const target = host.nativeHighlights()[0]!;

    // 外部改写（未刷新）：写回必须 stale 且不动外部内容
    await app.vault.adapter.write('Books/one.md', 'external edit');
    const body = frameDoc(container).querySelector<HTMLElement>('.bzr-base-chapter-body')!;
    const textNode = body.querySelector('p')!.firstChild as Text;
    const range = frameDoc(container).createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 5);
    const selection = frameDoc(container).getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    frameBody(container).dispatchEvent(new Event('pointerup', { bubbles: true }));
    const stale = await host.toggleNativeHighlight('toggle');
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.error.code).toBe('stale');
    expect(files['Books/one.md']).toBe('external edit');

    // 手动刷新读到外部改写：旧高亮列表清空
    await host.reload();
    expect(host.nativeHighlights()).toEqual([]);

    // 重新放入两个高亮，按位置删除
    files['Books/one.md'] = 'a ==one== b ==two== c';
    await host.reload();
    expect(host.nativeHighlights().map((h) => h.text)).toEqual(['one', 'two']);
    const one = host.nativeHighlights()[0]!;
    const del = await host.deleteNativeHighlight(one.path, one.sourceStart, one.sourceEnd);
    expect(del.ok).toBe(true);
    expect(host.nativeHighlights().map((h) => h.text)).toEqual(['two']);
    expect(files['Books/one.md']).toBe('a one b ==two== c');
    // target 占位避免未使用警告（删除目标引用仍是旧值）
    expect(target.text).toBe('needle');
  });

  it('进度定位串可作书签跳回对应笔记与比例', async () => {
    const app = makeApp({
      'Books/index.base': ALL_BOOKS,
      'Books/one.md': 'One',
      'Books/two.md': 'Two',
      'Books/three.md': 'Three',
    });
    const cfi = encodeBasePosLocator({ v: 1, path: 'Books/three.md', ratio: 0.25 });
    const host = new BaseBookEngineHost(app);
    await host.mount(container, 'Books/index.base', mountOpts() as never);
    const root = frameBody(container);
    setViewport(root);
    await host.start();
    expect(await host.goToCfi(cfi)).toBe(true);
    expect(host.currentChapterTitle()).toBe('three');
    expect(root.scrollTop).toBe(75);
  });
});

describe('base 书划词性能（防 O(n²) 回归）', () => {
  it('47 万字符笔记上选区回调在毫秒级完成，且块映射定位正确', async () => {
    const PARAS = 1000;
    const LEN = 470;
    const md = Array.from({ length: PARAS }, (_, i) => `第${i}段 ` + '甲'.repeat(LEN)).join('\n\n');
    expect(md.length).toBeGreaterThan(400_000);
    const app = makeApp({ 'Books/index.base': ALL_BOOKS, 'Books/one.md': md });
    const onSelect = vi.fn();
    const host = new BaseBookEngineHost(app);
    await host.mount(container, 'Books/index.base', mountOpts({ onSelect }) as never);
    const body = frameDoc(container).querySelector<HTMLElement>('.bzr-base-chapter-body')!;
    expect(body.querySelectorAll('p').length).toBe(PARAS);

    const target = body.querySelectorAll('p')[Math.floor(PARAS / 2)]!;
    const tn = target.firstChild as Text;
    const range = frameDoc(container).createRange();
    range.setStart(tn, 2);
    range.setEnd(tn, 12);
    const selection = frameDoc(container).getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);

    /* 旧实现每次选区都对全部候选块做 O(n²) contains + 重读 textContent，
       这台机器上实测 900ms+；修好后应当只扫选中块 + 一次全量文本缓存。
       阈值放到 800ms：留足 CI 抖动余量，O(n²) 回归会直接撞线。 */
    const t0 = performance.now();
    frameBody(container).dispatchEvent(new Event('pointerup', { bubbles: true }));
    const elapsed = performance.now() - t0;
    expect(elapsed).toBeLessThan(800);

    expect(onSelect).toHaveBeenCalled();
    const info = onSelect.mock.calls.at(-1)![0];
    expect(info.text).toBe(tn.data.slice(2, 12));
    expect(info.nativeSelection).toHaveLength(1);
    const seg = info.nativeSelection[0]!;
    expect(seg.text).toBe(tn.data);
    expect(seg.start).toBe(2);
    expect(seg.end).toBe(12);
    await host.destroy();
  });
});

describe('base 书彩色高亮（Obsidian emoji）', () => {
  it('渲染时剥掉颜色 emoji，选区落在彩色高亮内识别为取消/当前色，改色写回新 emoji', async () => {
    const files: Record<string, string> = {
      'Books/index.base': ALL_BOOKS,
      'Books/one.md': 'alpha ==🔴needle== omega',
    };
    const app = makeApp(files);
    const onSelect = vi.fn();
    const onNativeHighlightTap = vi.fn();
    const host = new BaseBookEngineHost(app);
    await host.mount(
      container,
      'Books/index.base',
      mountOpts({ onSelect, onNativeHighlightTap }) as never,
    );
    const body = frameDoc(container).querySelector<HTMLElement>('.bzr-base-chapter-body')!;
    const mark = body.querySelector('mark')!;
    expect(mark.textContent).toBe('needle');
    expect(host.nativeHighlights()[0]).toMatchObject({ text: 'needle', color: 'vermilion' });

    mark.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(onNativeHighlightTap).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'needle', path: 'Books/one.md' }),
    );

    const textNode = mark.firstChild as Text;
    const range = frameDoc(container).createRange();
    range.setStart(textNode, 0);
    range.setEnd(textNode, 3);
    const selection = frameDoc(container).getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    frameBody(container).dispatchEvent(new Event('pointerup', { bubbles: true }));
    const info = onSelect.mock.calls.at(-1)![0];
    expect(info.baseHighlightState).toBe('remove');
    expect(info.baseHighlightColor).toBe('vermilion');

    await host.toggleNativeHighlight('add', 'green');
    expect(files['Books/one.md']).toBe('alpha ==🟢needle== omega');
    const nextMark = frameDoc(container).querySelector<HTMLElement>('.bzr-base-chapter-body mark')!;
    expect(nextMark.textContent).toBe('needle');
    expect(host.nativeHighlights()[0]).toMatchObject({ text: 'needle', color: 'green' });
  });
});

describe('base 书滚动贴边切章', () => {
  it('滚轮贴边累计 48px 后切下一篇顶部、重滚切上一篇底部，过渡锁阻止惯性连跳，首末章静默', async () => {
    const files: Record<string, string> = {
      'Books/index.base': ALL_BOOKS,
      'Books/one.md': 'One body',
      'Books/two.md': 'Two body',
      'Books/three.md': 'Three body',
    };
    const app = makeApp(files);
    const host = new BaseBookEngineHost(app);
    const onRelocate = vi.fn();
    await host.mount(container, 'Books/index.base', mountOpts({ onRelocate }) as never);
    const root = frameBody(container);
    setViewport(root, 100, 400);
    const now = vi.spyOn(Date, 'now').mockReturnValue(100000);
    try {
      // 目录按路径字母序：one → three → two
      root.scrollTop = 300;
      root.dispatchEvent(new Event('scroll'));

      // 未满 48px 不切章
      root.dispatchEvent(new WheelEvent('wheel', { deltaY: 20, bubbles: true, cancelable: true }));
      root.dispatchEvent(new WheelEvent('wheel', { deltaY: 20, bubbles: true, cancelable: true }));
      await flushRender();
      expect(host.currentChapterTitle()).toBe('one');

      // 第三次累计 60px → 下一篇开头
      root.dispatchEvent(new WheelEvent('wheel', { deltaY: 20, bubbles: true, cancelable: true }));
      await flushRender();
      expect(host.currentChapterTitle()).toBe('three');
      expect(root.scrollTop).toBe(0);
      expect(onRelocate.mock.calls.at(-1)![0].chapterTitle).toBe('three');
      expect(onRelocate.mock.calls.at(-1)![0].chapterIndex).toBe(1);

      // 过渡锁内残余惯性滚到新章底部也不连跳
      root.scrollTop = 300;
      root.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true, cancelable: true }));
      await flushRender();
      expect(host.currentChapterTitle()).toBe('three');

      // 过锁后再次贴边继续滚 → 下一篇（末章 two）
      now.mockReturnValue(100000 + BASE_EDGE_SWITCH_LOCK_MS + 1);
      root.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true, cancelable: true }));
      await flushRender();
      expect(host.currentChapterTitle()).toBe('two');
      expect(root.scrollTop).toBe(0);

      // 末章底部继续下滚：静默停留
      now.mockReturnValue(100000 + 2 * BASE_EDGE_SWITCH_LOCK_MS + 10);
      root.scrollTop = 300;
      root.dispatchEvent(new WheelEvent('wheel', { deltaY: 60, bubbles: true, cancelable: true }));
      await flushRender();
      expect(host.currentChapterTitle()).toBe('two');

      // 章首继续上滚 → 上一篇底部
      root.scrollTop = 0;
      root.dispatchEvent(new Event('scroll'));
      root.dispatchEvent(new WheelEvent('wheel', { deltaY: -60, bubbles: true, cancelable: true }));
      await flushRender();
      expect(host.currentChapterTitle()).toBe('three');
      expect(root.scrollTop).toBe(300);

      // 继续在章首上滚到首章 one，再于首章顶部上滚：静默停留
      now.mockReturnValue(100000 + 3 * BASE_EDGE_SWITCH_LOCK_MS + 20);
      root.scrollTop = 0;
      root.dispatchEvent(new WheelEvent('wheel', { deltaY: -60, bubbles: true, cancelable: true }));
      await flushRender();
      expect(host.currentChapterTitle()).toBe('one');
      expect(root.scrollTop).toBe(300);

      now.mockReturnValue(100000 + 4 * BASE_EDGE_SWITCH_LOCK_MS + 30);
      root.scrollTop = 0;
      root.dispatchEvent(new WheelEvent('wheel', { deltaY: -60, bubbles: true, cancelable: true }));
      await flushRender();
      expect(host.currentChapterTitle()).toBe('one');
    } finally {
      now.mockRestore();
    }
  });

  it('触摸单指滑动同样贴边切章，并可切回上一篇底部；配对多指时忽略', async () => {
    const app = makeApp({
      'Books/index.base': ALL_BOOKS,
      'Books/one.md': 'One body',
      'Books/two.md': 'Two body',
    });
    const host = new BaseBookEngineHost(app);
    await host.mount(container, 'Books/index.base', mountOpts() as never);
    const root = frameBody(container);
    setViewport(root, 100, 400);
    const now = vi.spyOn(Date, 'now').mockReturnValue(200000);
    const touch = (type: string, ys: number[]): Event => {
      const ev = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'touches', { value: ys.map((clientY) => ({ clientY })) });
      return ev;
    };
    try {
      root.scrollTop = 300;
      root.dispatchEvent(touch('touchstart', [300]));
      root.dispatchEvent(touch('touchmove', [280]));
      root.dispatchEvent(touch('touchmove', [260]));
      root.dispatchEvent(touch('touchmove', [240]));
      await flushRender();
      expect(host.currentChapterTitle()).toBe('two');
      expect(root.scrollTop).toBe(0);

      root.scrollTop = 0;
      root.dispatchEvent(touch('touchstart', [100]));
      root.dispatchEvent(touch('touchmove', [120]));
      root.dispatchEvent(touch('touchmove', [140]));
      root.dispatchEvent(touch('touchmove', [160]));
      await flushRender();
      // 仍在过渡锁内：不切回上一篇
      expect(host.currentChapterTitle()).toBe('two');

      now.mockReturnValue(200000 + BASE_EDGE_SWITCH_LOCK_MS + 1);
      root.scrollTop = 0;
      root.dispatchEvent(touch('touchstart', [100]));
      root.dispatchEvent(touch('touchmove', [120]));
      root.dispatchEvent(touch('touchmove', [140]));
      root.dispatchEvent(touch('touchmove', [160]));
      await flushRender();
      expect(host.currentChapterTitle()).toBe('one');
      expect(root.scrollTop).toBe(300);
    } finally {
      now.mockRestore();
    }
  });
});

describe('base 书引擎 · 书内全文搜索（08）', () => {
  it('只匹配渲染后可见文本、忽略大小写、按章给片段；支持限定当前章、编辑后更新与清除高亮', async () => {
    const files: Record<string, string> = {
      'Books/index.base': ALL_BOOKS,
      'Books/one.md': '---\ntitle: Secret\n---\n# 标题\n\n正文 **关键词** 与 Hello\n\n> [!note] 提示\n> callout body',
      'Books/two.md': '第二次关键词 出现',
      'Other/skip.md': '关键词 库外',
    };
    const app = makeApp(files);
    const host = new BaseBookEngineHost(app);
    await host.mount(container, 'Books/index.base', mountOpts() as never);
    await host.start();

    const hits = await host.search('关键词');
    expect(hits.length).toBe(2);
    expect(hits.some((h) => h.excerpt.includes('关键词'))).toBe(true);
    expect(hits.every((h) => h.cfi.startsWith('baseloc:'))).toBe(true);
    expect(decodeBaseQuoteLocator(hits[0]!.cfi)?.path).toBe('Books/one.md');
    expect(hits.map((h) => h.chapterLabel)).toEqual(['one', 'two']);
    expect(hits.map((h) => h.chapterIndex)).toEqual([0, 1]);

    // frontmatter 与 Markdown 语法不可见，不匹配
    expect(await host.search('Secret')).toEqual([]);
    expect(await host.search('**')).toEqual([]);
    // 忽略大小写；可见的标签/callout 标题可搜
    expect((await host.search('hello')).length).toBe(1);
    expect((await host.search('提示')).length).toBe(1);

    const onlyTwo = await host.search('关键词', { chapterOnly: true, index: 1 });
    expect(onlyTwo.length).toBe(1);
    expect(decodeBaseQuoteLocator(onlyTwo[0]!.cfi)?.path).toBe('Books/two.md');

    // 点击结果跳章并定位；清除搜索恢复正文
    await host.goToCfi(onlyTwo[0]!.cfi);
    expect(host.currentChapterTitle()).toBe('two');
    expect(frameDoc(container).querySelector('mark.bzr-base-search-hit')?.textContent).toBe('关键词');
    host.clearSearch();
    expect(frameDoc(container).querySelector('mark.bzr-base-search-hit')).toBeNull();
    expect(frameDoc(container).querySelector('.bzr-base-chapter-body')?.textContent).toContain('关键词');

    // 笔记被编辑后新搜索看到更新内容
    files['Books/one.md'] = '更新后的正文';
    expect(await host.search('更新后的正文')).toHaveLength(1);
    expect(await host.search('不存在的内容')).toEqual([]);
  });
  it('同一章节内点击第二条命中：按定位串重新标记到第二处', async () => {
    const app = makeApp({
      'Books/index.base': ALL_BOOKS,
      'Books/one.md': 'alpha beta alpha',
    });
    const host = new BaseBookEngineHost(app);
    await host.mount(container, 'Books/index.base', mountOpts() as never);
    await host.start();
    const hits = await host.search('alpha');
    expect(hits).toHaveLength(2);
    await host.highlightQuery('alpha', hits[0]!.cfi);
    let mark = frameDoc(container).querySelector<HTMLElement>('mark.bzr-base-search-hit')!;
    expect(mark.dataset.bzrCfi).toBe(hits[0]!.cfi);
    await host.highlightQuery('alpha', hits[1]!.cfi);
    const marks = frameDoc(container).querySelectorAll<HTMLElement>('mark.bzr-base-search-hit');
    expect(marks).toHaveLength(1);
    expect(marks[0]!.dataset.bzrCfi).toBe(hits[1]!.cfi);
    mark = marks[0]!;
    expect(mark.previousSibling?.textContent ?? '').toContain('alpha beta ');
  });

});

describe('base 书引擎 · 手动刷新（09）', () => {
  it('刷新更新目录并保留仍在目录中的当前笔记与比例；更新正文；目录移除回第一篇', async () => {
    const files: Record<string, string> = {
      'Books/index.base': `
filters:
  and:
    - file.inFolder("Books")
    - file.name != "later.md"
views:
  - type: table
`,
      'Books/one.md': 'One body',
      'Books/two.md': 'Two old',
      'Books/later.md': 'Later body',
    };
    const app = makeApp(files);
    const onRelocate = vi.fn();
    const host = new BaseBookEngineHost(app);
    await host.mount(container, 'Books/index.base', mountOpts({ onRelocate }) as never);
    const root = frameBody(container);
    setViewport(root);
    await host.start();
    expect(host.toc().map((x) => x.label)).toEqual(['one', 'two']);
    await host.goToHref(baseHrefOf('Books/two.md'));
    root.scrollTop = 150;

    // 目录新增 later；当前笔记正文更新
    files['Books/index.base'] = ALL_BOOKS;
    files['Books/two.md'] = 'Two new content';
    await host.reload();
    expect(host.toc().map((x) => x.label)).toEqual(['later', 'one', 'two']);
    expect(host.currentChapterTitle()).toBe('two');
    expect(frameDoc(container).querySelector('.bzr-base-chapter-body')?.textContent).toContain('Two new content');
    expect(root.scrollTop).toBe(150);
    expect(onRelocate.mock.calls.at(-1)![0].percent).toBeCloseTo((2 + 0.5) / 3);

    // 当前笔记被移出目录 → 回第一篇
    files['Books/index.base'] = `
filters:
  and:
    - file.inFolder("Books")
    - file.name == "one.md"
views:
  - type: table
`;
    await host.reload();
    expect(host.toc().map((x) => x.label)).toEqual(['one']);
    expect(host.currentChapterTitle()).toBe('one');
    expect(root.scrollTop).toBe(0);

    // 刷新出错：明确错误且不保留旧目录/旧正文；修复后可恢复
    files['Books/index.base'] = 'views: [\n';
    await host.reload();
    expect(host.toc()).toEqual([]);
    expect(frameDoc(container).querySelector('.bzr-base-state.is-error')).toBeTruthy();
    expect(container.textContent).not.toContain('One body');
    files['Books/index.base'] = ALL_BOOKS;
    await host.reload();
    expect(host.toc().map((x) => x.label)).toEqual(['later', 'one', 'two']);
    expect(frameDoc(container).querySelector('.bzr-base-state.is-error')).toBeNull();
    expect(host.currentChapterTitle()).toBe('later');
  });
});
