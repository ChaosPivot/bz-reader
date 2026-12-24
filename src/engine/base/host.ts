/* ============================================================
 * bz-reader · base 书阅读引擎（engine/base/host.ts）
 *
 * 专用阅读引擎：把 .base 文件的第一视图解析成扁平章节列表，用 Obsidian
 * 原生 MarkdownRenderer 在阅读器 DOM 内渲染当前笔记。支持滚动翻页、
 * 目录/进度、书内链接、标注、书签定位、正文搜索、手动刷新与阅读排版。
 * ============================================================ */
import { Component, MarkdownRenderer, type App } from 'obsidian';
import {
  baseHrefOf,
  pathFromBaseHref,
  resolveBaseBook,
  stripFrontmatter,
  type BaseChapter,
  type BaseResolveError,
  type BaseVaultFile,
  type BaseVaultSnapshot,
} from '../../data/base-book';
import {
  decodeBasePosLocator,
  decodeBaseQuoteLocator,
  encodeBasePosLocator,
  encodeBaseQuoteLocator,
  locateQuote,
  makeQuoteLocator,
  type BaseQuoteLocator,
} from '../../data/base-locator';
import {
  OBSIDIAN_HIGHLIGHT_ATTRS,
  OBSIDIAN_HIGHLIGHT_EMOJIS,
  parseNativeHighlights,
  planBaseHighlightDelete,
  planBaseHighlightToggle,
  type BaseHighlightActionResult,
  type BaseHighlightError,
  type BaseHighlightPlanResult,
  type BaseNativeHighlightItem,
  type BaseSelectionBlock,
  type NativeHighlight,
} from '../../data/base-highlight';
import { accumulateEdgeTurn, scrollEdgeOf } from '../scroll-edge';
import type { EngineMeta } from '../../data/book-meta';
import { titleFromPath } from '../../data/book-repo';
import type { ReaderPrefs } from '../../data/prefs';
import type {
  HostAnnotation,
  MountOptions,
  NativeHighlightTapInfo,
  RelocateInfo,
  SearchHit,
  SelectionInfo,
} from '../host';
import type { ReaderEngine } from '../reader-engine';
import type { FoliateBook, FoliateTOCItem } from '../../types/foliate';
import { t, type MsgKey } from '../../i18n';

type MaybeVaultFile = {
  path: string;
  stat?: { size?: number; ctime?: number; mtime?: number };
};

type MaybeApp = {
  vault?: {
    adapter?: { read(path: string): Promise<string>; write?: (path: string, data: string) => Promise<void> };
    getFiles?: () => MaybeVaultFile[];
    getAbstractFileByPath?: (path: string) => unknown;
    process?: (file: unknown, fn: (data: string) => string) => Promise<string>;
  };
  metadataCache?: {
    getFileCache?: (file: unknown) => {
      frontmatter?: Record<string, unknown>;
      tags?: Array<{ tag: string }>;
      links?: Array<{ link: string }>;
      embeds?: Array<{ link: string }>;
      frontmatterLinks?: Array<{ link: string }>;
    } | null;
    getFirstLinkpathDest?: (linkpath: string, sourcePath: string) => { path: string } | null;
  };
  workspace?: {
    openLinkText?: (linktext: string, sourcePath: string, newLeaf: boolean) => Promise<void> | void;
  };
};

type FocusOptions = {
  ratio?: number;
  focusQuote?: BaseQuoteLocator;
  subpath?: string;
  emit?: boolean;
};

class PlanFailureError extends Error {
  readonly error: BaseHighlightError;
  constructor(error: BaseHighlightError) {
    super(error.code);
    this.error = error;
  }
}

class StaleSourceError extends Error {
  constructor() {
    super('stale');
  }
}

const FONT_FAMILIES: Record<ReaderPrefs['fontFamily'], string> = {
  obsidian: 'var(--font-text, var(--font-interface, sans-serif))',
  book: 'Georgia, "Times New Roman", "Songti SC", serif',
  serif: '"Songti SC", "Noto Serif CJK SC", Georgia, serif',
  sans: '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif',
};

/** 贴边切章后的过渡锁：避免触控板/滚轮残余惯性在短章上连跳多篇 */
export const BASE_EDGE_SWITCH_LOCK_MS = 450;

/** 选区映射认的块级元素：遍历与 occurrence 判定共用这一份 */
const BASE_BLOCK_SELECTOR =
  'p, h1, h2, h3, h4, h5, h6, li, pre, blockquote, table, td, th, .callout-title, .callout-content';

/** 叶子块的文本缓存：同一次渲染只全量读一遍，拖选防抖里反复复用 */
interface BaseLeafTexts {
  seq: number;
  body: HTMLElement;
  leafEls: HTMLElement[];
  texts: Map<HTMLElement, string>;
}

function firstTextNode(root: Node): Text | null {
  const walker = root.ownerDocument?.createTreeWalker(root, 4);
  if (!walker) return null;
  return walker.nextNode() as Text | null;
}

function highlightMarkOf(node: Node, body: HTMLElement): HTMLElement | null {
  const el = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement;
  const mark = el?.closest<HTMLElement>('mark') ?? null;
  if (!mark || !body.contains(mark)) return null;
  if (mark.classList.contains('bzr-base-search-hit') || mark.classList.contains('bzr-base-hl')) return null;
  return mark;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function errorKey(stage: BaseResolveError['stage']): MsgKey {
  if (stage === 'parse') return 'base.error.parse';
  if (stage === 'structure') return 'base.error.structure';
  if (stage === 'filter' || stage === 'formula') return 'base.error.filter';
  return 'base.error.generic';
}

function rectOfEl(el: Element): { left: number; top: number; width: number; height: number } {
  const rect = typeof (el as HTMLElement).getBoundingClientRect === 'function'
    ? (el as HTMLElement).getBoundingClientRect()
    : { left: 0, top: 0, width: 0, height: 0 };
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

function unwrap(el: HTMLElement): void {
  const parent = el.parentNode;
  if (!parent) return;
  while (el.firstChild) parent.insertBefore(el.firstChild, el);
  parent.removeChild(el);
}

export class BaseBookEngineHost implements ReaderEngine {
  readonly isPdf = false;
  readonly isBase = true;
  readonly contentVertical = false;
  readonly contentRtl = false;
  readonly probe = { binds: 0, taps: 0, blocked: 0 };

  private readonly app: App;
  private container: HTMLElement | null = null;
  private rootEl: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  /* PoC（iframe 隔离）：正文渲染进同源 iframe，绕开系统/ROM 的文本选区菜单。
     frameDoc 是 iframe 的文档——滚动、选区、点击、划词全在那里，主文档薄壳
     （.bzr-base-bookhost）只负责尺寸与背景。 */
  private frameEl: HTMLIFrameElement | null = null;
  private frameDoc: Document | null = null;
  private component: Component | null = null;
  private opts: MountOptions | null = null;
  private prefs: ReaderPrefs | null = null;
  private chapters: BaseChapter[] = [];
  private hrefs: string[] = [];
  private index = 0;
  private phase = 'idle';
  private renderSeq = 0;
  private destroyed = false;
  private suppressScroll = false;
  private selectionTimer: ReturnType<typeof setTimeout> | null = null;
  private sourceByPath = new Map<string, string>();
  private nativeByPath = new Map<string, NativeHighlight[]>();
  private pendingNativeSelection: BaseSelectionBlock[] | undefined;
  private edgeAcc = 0;
  private edgeSide: 'top' | 'bottom' | null = null;
  private edgeLockUntil = 0;
  private edgeSwitching = false;
  private lastTouchY: number | null = null;
  private leafTextsCache: BaseLeafTexts | null = null;

  constructor(app: App) {
    this.app = app;
  }

  get loadPhase(): string {
    return this.phase;
  }

  get pageKey(): string {
    const chapter = this.chapters[this.index];
    return chapter ? `base:${chapter.path}` : `base:${this.index}`;
  }

  get currentChapterIndex(): number {
    return this.chapters.length ? this.index : 0;
  }

  private snapshotVault(): BaseVaultSnapshot {
    const app = this.app as unknown as MaybeApp;
    const files: BaseVaultFile[] = [];
    for (const file of app.vault?.getFiles?.() ?? []) {
      const cache = app.metadataCache?.getFileCache?.(file);
      const properties: Record<string, unknown> = { ...(cache?.frontmatter ?? {}) };
      delete properties.position;
      const tags = (cache?.tags ?? [])
        .map((tag) => tag.tag)
        .filter((tag): tag is string => typeof tag === 'string');
      const links = [...(cache?.links ?? []), ...(cache?.embeds ?? []), ...(cache?.frontmatterLinks ?? [])]
        .map((link) => link.link)
        .filter((link): link is string => typeof link === 'string');
      files.push({
        path: file.path,
        size: file.stat?.size ?? 0,
        ctime: file.stat?.ctime,
        mtime: file.stat?.mtime,
        properties,
        tags,
        links,
      });
    }
    return { files, now: Date.now() };
  }

  private makeEl(doc: Document, tag: string, cls: string): HTMLElement {
    const node = doc.createElement(tag);
    node.className = cls;
    return node;
  }

  private clearComponent(): void {
    const component = this.component;
    this.component = null;
    if (!component) return;
    try {
      component.unload();
    } catch {
      /* component teardown must not block switching chapters */
    }
  }

  private renderState(kind: 'error' | 'empty', title: string, detail: string): void {
    const doc = this.frameDoc;
    const host = doc?.body ?? null;
    if (!doc || !host) return;
    host.replaceChildren();
    this.bodyEl = null;
    const box = this.makeEl(doc, 'div', `bzr-base-state is-${kind}`);
    const head = this.makeEl(doc, 'div', 'bzr-base-state-title');
    head.textContent = title;
    const desc = this.makeEl(doc, 'div', 'bzr-base-state-desc');
    desc.textContent = detail;
    box.append(head, desc);
    host.appendChild(box);
  }

  private renderResolveError(error: BaseResolveError): void {
    const detail = [
      error.property ? `${error.property}:` : '',
      error.message,
      error.expression && error.expression !== error.message ? `[${error.expression}]` : '',
    ]
      .filter(Boolean)
      .join(' ');
    this.renderState('error', t('base.error.title'), t(errorKey(error.stage), { detail }));
  }

  private renderEmpty(): void {
    this.renderState('empty', t('base.empty.title'), t('base.empty.desc'));
  }

  private makeBookLike(vaultPath: string): { book: FoliateBook; meta: EngineMeta } {
    const title = titleFromPath(vaultPath);
    const meta: EngineMeta = {
      title,
      chapterCount: this.chapters.length,
      wordCount: this.wordCount,
    };
    const book = {
      metadata: { title },
      sections: [],
      toc: this.toc(),
    } as unknown as FoliateBook;
    return { book, meta };
  }

  private notifyReady(vaultPath: string): void {
    const { book, meta } = this.makeBookLike(vaultPath);
    this.opts?.onReady?.(book, meta);
  }

  private frameView(): EventTarget | null {
    return this.frameDoc?.defaultView ?? this.frameDoc ?? null;
  }

  private attachRootListeners(): void {
    const doc = this.frameDoc;
    const scroller = this.scrollEl();
    if (!doc || !scroller) return;
    /* 滚动监听挂在滚动元素本身：文档级 scroll 只在 viewport 滚动时派发到
       document，body 作为滚动容器时事件 target 是 body 且不冒泡。 */
    scroller.addEventListener('scroll', this.onRootScroll);
    doc.addEventListener('click', this.onRootClick);
    doc.addEventListener('wheel', this.onRootWheel, { passive: false });
    doc.addEventListener('touchstart', this.onRootTouchStart, { passive: true });
    doc.addEventListener('touchmove', this.onRootTouchMove, { passive: false });
    /* 捕获阶段挂在 iframe 窗口上：与主文档时代的口径一致——冒泡可能被截断，
       选区松手仍要能收到。 */
    const target = this.frameView();
    if (target) {
      target.addEventListener('mouseup', this.onRootMouseUp, true);
      target.addEventListener('pointerup', this.onRootMouseUp, true);
      target.addEventListener('touchend', this.onRootMouseUp, true);
      target.addEventListener('keyup', this.onRootKeyUp, true);
      target.addEventListener('selectionchange', this.onSelectionChange, true);
    }
  }

  private detachRootListeners(): void {
    const doc = this.frameDoc;
    const scroller = this.scrollEl();
    if (doc && scroller) {
      scroller.removeEventListener('scroll', this.onRootScroll);
      doc.removeEventListener('click', this.onRootClick);
      doc.removeEventListener('wheel', this.onRootWheel);
      doc.removeEventListener('touchstart', this.onRootTouchStart);
      doc.removeEventListener('touchmove', this.onRootTouchMove);
    }
    const target = this.frameView();
    if (target) {
      target.removeEventListener('mouseup', this.onRootMouseUp, true);
      target.removeEventListener('pointerup', this.onRootMouseUp, true);
      target.removeEventListener('touchend', this.onRootMouseUp, true);
      target.removeEventListener('keyup', this.onRootKeyUp, true);
      target.removeEventListener('selectionchange', this.onSelectionChange, true);
    }
    if (this.selectionTimer !== null) {
      clearTimeout(this.selectionTimer);
      this.selectionTimer = null;
    }
  }

  /** iframe 内的滚动元素：bzr-base-book 规则挂在 body 上（html 挂 bzs-shell） */
  private scrollEl(): HTMLElement | null {
    return this.frameDoc?.body ?? null;
  }

  private frameOffset(): { left: number; top: number } {
    const rect = this.frameEl?.getBoundingClientRect?.();
    if (!rect) return { left: 0, top: 0 };
    return { left: rect.left, top: rect.top };
  }

  /** iframe 内元素的矩形 → 主文档视口坐标（划词条/点击锚点定位用） */
  private viewportRect(rect: { left: number; top: number; width: number; height: number }): { left: number; top: number; width: number; height: number } {
    const off = this.frameOffset();
    return { left: rect.left + off.left, top: rect.top + off.top, width: rect.width, height: rect.height };
  }

  /**
   * iframe 的样式底盘：克隆主文档样式表 + 镜像主题/布局类。
   * iframe 不继承主文档任何 CSS；.bzs-shell .bzr-base-book 那组规则靠
   * html 挂 bzs-shell、body 挂 bzr-base-book（后代关系）在克隆样式里命中。
   */
  private syncFrameChrome(doc: Document): void {
    const head = doc.head ?? doc.documentElement;
    if (!head) return;
    if (!head.querySelector('style[data-bzr-base-reset]')) {
      const reset = doc.createElement('style');
      reset.setAttribute('data-bzr-base-reset', '');
      reset.textContent = 'html{height:100%}html,body{margin:0;padding:0}body{background:transparent}';
      head.appendChild(reset);
    }
    if (!head.querySelector('[data-bzr-base-clone]')) {
      for (const node of Array.from(document.head.querySelectorAll('link[rel="stylesheet"], style'))) {
        try {
          const clone = node.cloneNode(true) as HTMLElement;
          clone.setAttribute('data-bzr-base-clone', '');
          head.appendChild(clone);
        } catch {
          /* 单个样式表克隆失败不阻塞阅读 */
        }
      }
    }
    doc.documentElement.className = 'bzs-shell';
    const theme = document.body?.className ?? '';
    doc.body.className = `${theme} bzr-base-book`.trim();
  }

  private ensureFrame(root: HTMLElement): void {
    if (this.frameEl?.isConnected && this.frameDoc) return;
    const frame = root.ownerDocument.createElement('iframe');
    frame.className = 'bzr-base-frame';
    root.appendChild(frame);
    /* about:blank 同源 iframe：contentDocument 同步可用，不加 sandbox
       （sandbox 会让它变成 opaque origin，主文档就碰不到里面了） */
    const doc = frame.contentDocument;
    this.frameEl = frame;
    this.frameDoc = doc;
    if (doc) this.syncFrameChrome(doc);
  }

  private readonly onRootScroll = (): void => {
    if (this.suppressScroll || this.destroyed) return;
    this.emitRelocate();
  };

  /**
   * 贴边后继续滚：滚到底继续向下切下一篇（顶部），在顶部继续向上切上一篇（底部）。
   * 复用 scroll-edge 的 48px 阈值；base 书始终开启，不受普通阅读“翻页方式”设置影响。
   * 返回 true 表示这次事件已被贴边逻辑接管（调用方应阻止原生 overscroll/惯性）。
   */
  private scrollEdgeTurn(delta: number): boolean {
    if (this.destroyed || !delta) return false;
    const root = this.scrollEl();
    if (!root) return false;
    const start = Number(root.scrollTop) || 0;
    const height = Number(root.clientHeight) || 0;
    const viewSize = Number(root.scrollHeight) || 0;
    if (height <= 0 || viewSize <= 0) return false;
    const edge = scrollEdgeOf({ start, end: start + height, viewSize });
    const res = accumulateEdgeTurn({ acc: this.edgeAcc, side: this.edgeSide }, delta, edge);
    this.edgeAcc = res.state.acc;
    this.edgeSide = res.state.side;
    const outward =
      edge === 'both' ||
      (edge === 'bottom' && delta > 0) ||
      (edge === 'top' && delta < 0);
    if (!outward) return false;
    if (!res.turn) return true;
    if (this.edgeSwitching || Date.now() < this.edgeLockUntil) return true;
    if (res.turn === 'next' && this.index >= this.chapters.length - 1) return true;
    if (res.turn === 'prev' && this.index <= 0) return true;
    const target = res.turn === 'next' ? this.index + 1 : this.index - 1;
    this.edgeSwitching = true;
    void this.renderChapter(target, { ratio: res.turn === 'prev' ? 1 : 0 }).finally(() => {
      this.edgeSwitching = false;
      if (!this.destroyed) this.edgeLockUntil = Date.now() + BASE_EDGE_SWITCH_LOCK_MS;
    });
    return true;
  }

  private readonly onRootWheel = (ev: WheelEvent): void => {
    if (this.destroyed) return;
    if (ev.ctrlKey || ev.metaKey) return;
    const unit = ev.deltaMode === 1 ? 32 : ev.deltaMode === 2 ? 800 : 1;
    const dy = ev.deltaY * unit;
    const dx = ev.deltaX * unit;
    const main = Math.abs(dy) >= Math.abs(dx) ? dy : dx;
    if (!main) return;
    if (this.scrollEdgeTurn(main) && ev.cancelable) ev.preventDefault();
  };

  private readonly onRootTouchStart = (ev: TouchEvent): void => {
    if (this.destroyed) return;
    this.edgeAcc = 0;
    this.edgeSide = null;
    this.lastTouchY = ev.touches.length === 1 ? (ev.touches[0]?.clientY ?? null) : null;
  };

  private readonly onRootTouchMove = (ev: TouchEvent): void => {
    if (this.destroyed) return;
    if (ev.touches.length !== 1) {
      this.lastTouchY = null;
      return;
    }
    const root = this.rootEl;
    const sel = root?.ownerDocument.getSelection?.();
    if (root && sel && !sel.isCollapsed && sel.anchorNode && root.contains(sel.anchorNode)) {
      return;
    }
    const touch = ev.touches[0];
    if (!touch) return;
    if (this.lastTouchY === null) {
      this.lastTouchY = touch.clientY;
      return;
    }
    const delta = this.lastTouchY - touch.clientY;
    this.lastTouchY = touch.clientY;
    if (Math.abs(delta) < 1) return;
    if (this.scrollEdgeTurn(delta) && ev.cancelable) ev.preventDefault();
  };

  private readonly onRootMouseUp = (): void => {
    this.emitSelection(true);
  };

  private readonly onRootKeyUp = (): void => {
    this.emitSelection(true);
  };

  private readonly onSelectionChange = (): void => {
    if (this.destroyed) return;
    if (this.selectionTimer !== null) clearTimeout(this.selectionTimer);
    this.selectionTimer = setTimeout(() => {
      this.selectionTimer = null;
      if (!this.destroyed) this.emitSelection(false);
    }, 140);
  };

  private readonly onRootClick = (event: Event): void => {
    const root = this.rootEl;
    const body = this.bodyEl;
    if (!root || !body) return;
    const target = event.target as HTMLElement | null;
    if (!target || typeof target.closest !== 'function') return;
    const anyMark = target.closest<HTMLElement>('mark');
    if (anyMark && body.contains(anyMark)) {
      if (anyMark.classList.contains('bzr-base-search-hit')) {
        event.preventDefault();
        return;
      }
      if (!anyMark.classList.contains('bzr-base-hl') && this.tapNativeHighlight(anyMark)) {
        event.preventDefault();
        return;
      }
    }
    const hl = target.closest<HTMLElement>('mark.bzr-base-hl');
    if (hl && body.contains(hl)) {
      event.preventDefault();
      const cfiRange = hl.dataset.bzrCfi ?? '';
      if (cfiRange) {
        this.opts?.onAnnotTap?.({ cfiRange, anchor: rectOfEl(hl) });
      }
      return;
    }
    const anchor = target.closest<HTMLAnchorElement>('a');
    if (!anchor || !body.contains(anchor)) return;
    const href = anchor.dataset.href || anchor.getAttribute('data-href') || anchor.getAttribute('href') || '';
    if (!href) return;
    if (/^(?:https?:|mailto:|tel:|obsidian:)/i.test(href) || anchor.target === '_blank') return;
    event.preventDefault();
    event.stopPropagation();
    void this.handleInternalLink(href);
  };

  private applyReadingStyle(): void {
    const prefs = this.prefs;
    const doc = this.frameDoc;
    if (!prefs) return;
    if (doc) this.syncFrameChrome(doc);
    /* 变量挂在 iframe 的 html 上（body 与内容继承）；主文档薄壳拿不到 iframe 内部 */
    const root = doc?.documentElement ?? this.rootEl;
    if (!root) return;
    root.style.setProperty('--bzr-base-font-size', `${prefs.fontSize}px`);
    root.style.setProperty('--bzr-base-line-height', String(prefs.lineHeight));
    const paragraphSpacing = Number(prefs.paragraphSpacing) || 0;
    root.style.setProperty('--bzr-base-paragraph-spacing', `${paragraphSpacing}em`);
    doc?.body.classList.toggle('has-paragraph-spacing', paragraphSpacing > 0);
    root.style.setProperty('--bzr-base-page-margin', `${prefs.margin}px`);
    root.style.setProperty('--bzr-base-text-align', prefs.align);
    root.style.setProperty('--bzr-base-font-family', FONT_FAMILIES[prefs.fontFamily] ?? FONT_FAMILIES.obsidian);
    root.style.setProperty('--bzr-base-bg', 'var(--bzr-surface-1, var(--background-primary))');
    root.style.setProperty('--bzr-base-fg', 'var(--bzr-text-1, var(--text-normal))');
    doc?.body.classList.toggle('is-eink', prefs.eink === true);
  }

  async mount(container: HTMLElement, vaultPath: string, opts: MountOptions): Promise<void> {
    await this.destroy();
    this.destroyed = false;
    this.container = container;
    this.opts = opts;
    this.prefs = opts.prefs;
    this.lastBasePath = vaultPath;
    this.phase = 'loading';
    container.replaceChildren();
    const root = this.makeEl(container.ownerDocument, 'div', 'bzr-base-bookhost');
    container.appendChild(root);
    this.rootEl = root;
    this.ensureFrame(root);
    this.attachRootListeners();
    this.applyReadingStyle();

    let source: string;
    try {
      source = await this.app.vault.adapter.read(vaultPath);
    } catch (error) {
      if (this.destroyed) return;
      this.phase = 'error';
      this.renderState('error', t('base.error.title'), t('base.error.generic', { detail: errorMessage(error) }));
      this.notifyReady(vaultPath);
      return;
    }
    if (this.destroyed) return;

    const result = resolveBaseBook({
      source,
      basePath: vaultPath,
      vault: this.snapshotVault(),
    });
    if (!result.ok) {
      this.chapters = [];
      this.hrefs = [];
      this.index = 0;
      this.phase = 'error';
      this.renderResolveError(result.error);
      this.notifyNativeHighlights();
      this.notifyReady(vaultPath);
      return;
    }

    this.chapters = result.chapters;
    this.hrefs = this.chapters.map((chapter) => baseHrefOf(chapter.path));
    this.index = 0;
    if (!this.chapters.length) {
      this.phase = 'empty';
      this.renderEmpty();
      this.notifyNativeHighlights();
      this.notifyReady(vaultPath);
      return;
    }

    await this.refreshNoteData();
    if (this.destroyed) return;
    await this.renderChapter(0, { emit: false });
    if (this.destroyed) return;
    this.notifyReady(vaultPath);
  }

  /** 读取目录内笔记的源文、字数与原生高亮；不重新解析 .base。 */
  private async refreshNoteData(): Promise<void> {
    let total = 0;
    this.sourceByPath.clear();
    this.nativeByPath.clear();
    for (const chapter of this.chapters) {
      if (this.destroyed) return;
      try {
        const md = await this.app.vault.adapter.read(chapter.path);
        this.sourceByPath.set(chapter.path, md);
        this.nativeByPath.set(chapter.path, parseNativeHighlights(md, chapter.path));
        total += stripFrontmatter(md).replace(/\s+/g, '').length;
      } catch {
        /* missing note handled when rendering; skip in count/highlights */
      }
    }
    this.wordCount = total;
    this.notifyNativeHighlights();
  }

  private updateNoteCache(path: string, markdown: string): void {
    this.sourceByPath.set(path, markdown);
    this.nativeByPath.set(path, parseNativeHighlights(markdown, path));
    let total = 0;
    for (const md of this.sourceByPath.values()) {
      total += stripFrontmatter(md).replace(/\s+/g, '').length;
    }
    this.wordCount = total;
  }

  nativeHighlights(): readonly BaseNativeHighlightItem[] {
    const out: BaseNativeHighlightItem[] = [];
    this.chapters.forEach((chapter, chapterIndex) => {
      const list = this.nativeByPath.get(chapter.path) ?? [];
      for (const h of list) {
        out.push({ ...h, chapterIndex, chapterTitle: chapter.title });
      }
    });
    return out;
  }

  private notifyNativeHighlights(): void {
    this.opts?.onNativeHighlights?.(this.nativeHighlights());
  }

  private async renderChapter(index: number, focus: FocusOptions = {}): Promise<void> {
    const chapter = this.chapters[index];
    const doc = this.frameDoc;
    const host = doc?.body ?? null;
    if (!chapter || !doc || !host) return;
    this.index = index;
    this.edgeAcc = 0;
    this.edgeSide = null;
    this.edgeLockUntil = 0;
    const seq = ++this.renderSeq;
    this.clearComponent();
    host.replaceChildren();
    const title = this.makeEl(doc, 'h1', 'bzr-base-chapter-title');
    title.textContent = chapter.title;
    const body = this.makeEl(doc, 'div', 'bzr-base-chapter-body');
    host.append(title, body);
    this.bodyEl = body;

    let markdown: string;
    try {
      markdown = this.sourceByPath.get(chapter.path) ?? (await this.app.vault.adapter.read(chapter.path));
      if (!this.sourceByPath.has(chapter.path)) {
        this.sourceByPath.set(chapter.path, markdown);
        this.nativeByPath.set(chapter.path, parseNativeHighlights(markdown, chapter.path));
      }
    } catch (error) {
      if (seq !== this.renderSeq || this.destroyed) return;
      this.clearComponent();
      this.phase = 'error';
      this.renderState(
        'error',
        t('base.error.title'),
        t('base.error.chapter', { title: chapter.title, detail: errorMessage(error) }),
      );
      return;
    }
    if (seq !== this.renderSeq || this.destroyed) return;

    const component = new Component();
    component.load();
    this.component = component;
    /* 离屏渲染：Obsidian 的 DOM 扩展（createDiv/addClass 等）只挂在主 window
       的原型上，iframe 元素上没有；MarkdownRenderer 必须在主文档里跑。
       渲染层挂在文档内（公式与宽度测量依赖布局）但移出视口，渲染完把成品
       节点搬进 iframe（appendChild 跨文档自动 adopt，不触发脚本）。 */
    const stage = document.createElement('div');
    stage.className = 'bzr-base-render-stage';
    document.body.appendChild(stage);
    let rendered = true;
    try {
      await MarkdownRenderer.render(this.app, stripFrontmatter(markdown), stage, chapter.path, component);
    } catch (error) {
      rendered = false;
      if (seq !== this.renderSeq || this.destroyed) return;
      this.clearComponent();
      this.phase = 'error';
      this.renderState(
        'error',
        t('base.error.title'),
        t('base.error.chapter', { title: chapter.title, detail: errorMessage(error) }),
      );
    } finally {
      stage.remove();
    }
    if (!rendered || seq !== this.renderSeq || this.destroyed) return;
    while (stage.firstChild) body.appendChild(stage.firstChild);
    this.normalizeHighlightMarks(body);
    this.phase = 'ready';
    this.applyScrollRatio(focus.ratio ?? 0);
    if (focus.focusQuote) {
      this.markQuote(focus.focusQuote, 'bzr-base-search-hit');
    } else if (focus.subpath) {
      this.scrollToSubpath(focus.subpath);
    }
    if (focus.emit !== false) this.emitRelocate();
  }

  private maxScroll(): number {
    const el = this.scrollEl();
    if (!el) return 0;
    return Math.max(0, (el.scrollHeight || 0) - (el.clientHeight || 0));
  }

  private chapterRatio(): number {
    const el = this.scrollEl();
    if (!el) return 0;
    const max = this.maxScroll();
    if (max <= 0) return 0;
    return clamp01((el.scrollTop || 0) / max);
  }

  private applyScrollRatio(ratio: number): void {
    const el = this.scrollEl();
    if (!el) return;
    const max = this.maxScroll();
    this.suppressScroll = true;
    try {
      el.scrollTop = Math.round(max * clamp01(ratio));
    } finally {
      this.suppressScroll = false;
    }
  }

  private emitRelocate(): void {
    if (!this.chapters.length) {
      this.opts?.onRelocate?.({
        percent: 0,
        cfi: '',
        chapterIndex: 0,
        chapterTitle: '',
        chapterHref: '',
        sectionCurrent: 0,
        sectionTotal: 0,
        pageInChapter: 0,
        pagesInChapter: 0,
        bookPage: 0,
        bookPages: 0,
        remainingSeconds: 0,
      });
      return;
    }
    const chapter = this.chapters[this.index];
    if (!chapter) return;
    const ratio = this.chapterRatio();
    const percent = this.chapters.length ? (this.index + ratio) / this.chapters.length : 0;
    const locator = encodeBasePosLocator({ v: 1, path: chapter.path, ratio });
    const info: RelocateInfo = {
      percent: clamp01(percent),
      cfi: locator,
      chapterIndex: this.index,
      chapterTitle: chapter.title,
      chapterHref: this.hrefs[this.index] ?? baseHrefOf(chapter.path),
      sectionCurrent: this.index,
      sectionTotal: this.chapters.length,
      pageInChapter: 0,
      pagesInChapter: 0,
      bookPage: 0,
      bookPages: 0,
      remainingSeconds: 0,
    };
    this.opts?.onRelocate?.(info);
  }

  async start(cfi?: string, fraction = 0): Promise<void> {
    if (!this.chapters.length) {
      this.emitRelocate();
      return;
    }
    if (cfi) {
      const ok = await this.goToCfi(cfi);
      if (ok) return;
      if (decodeBasePosLocator(cfi) || decodeBaseQuoteLocator(cfi) || pathFromBaseHref(cfi)) {
        if (this.index !== 0 || !this.bodyEl) {
          await this.renderChapter(0, { ratio: 0 });
        } else {
          this.applyScrollRatio(0);
          this.emitRelocate();
        }
        return;
      }
    }
    const pct = clamp01(fraction);
    if (pct > 0) {
      const pos = Math.min(this.chapters.length, pct * this.chapters.length);
      const target = Math.min(this.chapters.length - 1, Math.floor(pos));
      const ratio = clamp01(pos - target);
      if (target !== this.index || !this.bodyEl) {
        await this.renderChapter(target, { ratio });
      } else {
        this.applyScrollRatio(ratio);
        this.emitRelocate();
      }
      return;
    }
    this.applyScrollRatio(0);
    this.emitRelocate();
  }

  private scrollViewport(direction: 1 | -1): number | null {
    const el = this.scrollEl();
    if (!el) return null;
    const height = el.clientHeight || 0;
    if (height <= 0) return null;
    const max = this.maxScroll();
    if (direction > 0) {
      if (max <= 0 || el.scrollTop >= max - 1) return null;
      const next = Math.min(max, el.scrollTop + Math.max(1, height));
      el.scrollTop = next;
      this.emitRelocate();
      return next;
    }
    if (max <= 0 || el.scrollTop <= 1) return null;
    const next = Math.max(0, el.scrollTop - Math.max(1, height));
    el.scrollTop = next;
    this.emitRelocate();
    return next;
  }

  async next(): Promise<boolean> {
    if (!this.chapters.length) return false;
    const root = this.scrollEl();
    if (root && (root.clientHeight || 0) > 0) {
      if (this.scrollViewport(1) !== null) return true;
    }
    if (this.index < this.chapters.length - 1) {
      await this.renderChapter(this.index + 1);
      return true;
    }
    return false;
  }

  async prev(): Promise<boolean> {
    if (!this.chapters.length) return false;
    const root = this.scrollEl();
    if (root && (root.clientHeight || 0) > 0) {
      if (this.scrollViewport(-1) !== null) return true;
    }
    if (this.index > 0) {
      await this.renderChapter(this.index - 1, { ratio: 1 });
      return true;
    }
    return false;
  }

  async goToPercent(fraction: number): Promise<void> {
    if (!this.chapters.length) return;
    const pct = clamp01(fraction);
    if (pct >= 1) {
      await this.renderChapter(this.chapters.length - 1, { ratio: 1 });
      return;
    }
    const pos = pct * this.chapters.length;
    const target = Math.min(this.chapters.length - 1, Math.floor(pos));
    const ratio = clamp01(pos - target);
    if (target === this.index && this.bodyEl) {
      this.applyScrollRatio(ratio);
      this.emitRelocate();
    } else {
      await this.renderChapter(target, { ratio });
    }
  }

  async goToCfi(cfi: string): Promise<boolean> {
    if (!cfi) return false;
    const quote = decodeBaseQuoteLocator(cfi);
    if (quote) {
      const idx = this.chapters.findIndex((chapter) => chapter.path === quote.path);
      if (idx < 0) return false;
      if (idx === this.index && this.bodyEl) {
        if (this.markQuote(quote, 'bzr-base-search-hit')) {
          this.emitRelocate();
        }
        return true;
      }
      await this.renderChapter(idx, { focusQuote: quote });
      return true;
    }
    const pos = decodeBasePosLocator(cfi);
    if (pos) {
      const idx = this.chapters.findIndex((chapter) => chapter.path === pos.path);
      if (idx < 0) return false;
      if (idx === this.index && this.bodyEl) {
        this.applyScrollRatio(pos.ratio);
        this.emitRelocate();
      } else {
        await this.renderChapter(idx, { ratio: pos.ratio });
      }
      return true;
    }
    const basePath = pathFromBaseHref(cfi);
    if (basePath) {
      const idx = this.chapters.findIndex((chapter) => chapter.path === basePath);
      if (idx < 0) return false;
      if (idx === this.index && this.bodyEl) {
        this.applyScrollRatio(0);
        this.emitRelocate();
      } else {
        await this.renderChapter(idx, { ratio: 0 });
      }
      return true;
    }
    return false;
  }

  async goToHref(href: string): Promise<void> {
    const path = pathFromBaseHref(href);
    if (path) {
      await this.goToCfi(href);
      return;
    }
    const idx = this.chapters.findIndex((chapter) => chapter.path === href || chapter.title === href);
    if (idx >= 0) await this.renderChapter(idx, { ratio: 0 });
  }

  async goToChapter(title: string): Promise<boolean> {
    const index = this.chapters.findIndex((chapter) => chapter.title === title);
    if (index < 0) return false;
    if (index === this.index && this.bodyEl) {
      this.applyScrollRatio(0);
      this.emitRelocate();
    } else {
      await this.renderChapter(index, { ratio: 0 });
    }
    return true;
  }

  async reload(): Promise<void> {
    const vaultPath = this.lastBasePath;
    if (!vaultPath || !this.rootEl) return;
    const savedPath = this.chapters[this.index]?.path;
    const savedRatio = this.chapterRatio();
    let source: string;
    try {
      source = await this.app.vault.adapter.read(vaultPath);
    } catch (error) {
      this.clearComponent();
      this.chapters = [];
      this.hrefs = [];
      this.index = 0;
      this.phase = 'error';
      this.renderState('error', t('base.error.title'), t('base.error.generic', { detail: errorMessage(error) }));
      this.notifyNativeHighlights();
      return;
    }
    const result = resolveBaseBook({
      source,
      basePath: vaultPath,
      vault: this.snapshotVault(),
    });
    if (!result.ok) {
      this.clearComponent();
      this.chapters = [];
      this.hrefs = [];
      this.index = 0;
      this.phase = 'error';
      this.renderResolveError(result.error);
      this.notifyNativeHighlights();
      return;
    }
    this.chapters = result.chapters;
    this.hrefs = this.chapters.map((chapter) => baseHrefOf(chapter.path));
    if (!this.chapters.length) {
      this.clearComponent();
      this.index = 0;
      this.phase = 'empty';
      this.renderEmpty();
      this.notifyNativeHighlights();
      return;
    }
    await this.refreshNoteData();
    if (this.destroyed) return;
    const idx = savedPath ? this.chapters.findIndex((chapter) => chapter.path === savedPath) : -1;
    await this.renderChapter(idx >= 0 ? idx : 0, { ratio: idx >= 0 ? savedRatio : 0 });
  }

  private lastBasePath = '';
  private wordCount = 0;

  toc(): FoliateTOCItem[] {
    return this.chapters.map((chapter, index) => ({
      label: chapter.title,
      href: this.hrefs[index] ?? baseHrefOf(chapter.path),
    }));
  }

  currentChapterHref(): string {
    return this.hrefs[this.index] ?? '';
  }

  currentText(): string {
    return this.frameDoc?.body?.textContent?.trim() ?? this.rootEl?.textContent?.trim() ?? '';
  }

  currentChapterTitle(): string {
    return this.chapters[this.index]?.title ?? '';
  }

  chapterIndexOf(title: string): number {
    return this.chapters.findIndex((chapter) => chapter.title === title);
  }

  async exportChapters(): Promise<Array<{ title: string; text: string }>> {
    return [];
  }

  private async renderedVisibleText(path: string): Promise<string | null> {
    const doc = this.rootEl?.ownerDocument;
    if (!doc) return null;
    let markdown: string;
    try {
      markdown = await this.app.vault.adapter.read(path);
    } catch {
      return null;
    }
    const holder = doc.createElement('div');
    const component = new Component();
    component.load();
    try {
      await MarkdownRenderer.render(this.app, stripFrontmatter(markdown), holder, path, component);
    } catch {
      component.unload();
      return null;
    }
    component.unload();
    return holder.textContent ?? '';
  }

  async search(
    kw: string,
    opts?: { shouldStop?: () => boolean; chapterOnly?: boolean; index?: number },
  ): Promise<SearchHit[]> {
    const needle = kw.trim().toLowerCase();
    if (!needle) return [];
    const indices = opts?.chapterOnly
      ? [opts.index ?? this.index]
      : this.chapters.map((_, i) => i);
    const hits: SearchHit[] = [];
    for (const idx of indices) {
      if (opts?.shouldStop?.()) return hits;
      const chapter = this.chapters[idx];
      if (!chapter) continue;
      const text = await this.renderedVisibleText(chapter.path);
      if (!text) continue;
      if (opts?.shouldStop?.()) return hits;
      const lower = text.toLowerCase();
      let from = 0;
      let perChapter = 0;
      while (perChapter < 20 && hits.length < 100) {
        if (opts?.shouldStop?.()) return hits;
        const pos = lower.indexOf(needle, from);
        if (pos < 0) break;
        const end = pos + needle.length;
        const quote = text.slice(pos, end);
        const locator = makeQuoteLocator(chapter.path, text, pos, end, quote);
        const pre = text.slice(Math.max(0, pos - 24), pos).replace(/\s+/g, ' ');
        const post = text.slice(end, end + 24).replace(/\s+/g, ' ');
        hits.push({
          cfi: encodeBaseQuoteLocator(locator),
          excerpt: `${pre}${quote}${post}`,
          chapterLabel: chapter.title,
          chapterIndex: idx,
        });
        from = end;
        perChapter += 1;
      }
    }
    return hits;
  }

  clearSearch(): void {
    const body = this.bodyEl;
    if (body) {
      for (const mark of Array.from(body.querySelectorAll<HTMLElement>('mark.bzr-base-search-hit'))) {
        unwrap(mark);
      }
      body.normalize();
    }
  }

  private textNodeOffsets(): Array<{ node: Text; start: number; end: number }> {
    const body = this.bodyEl;
    if (!body) return [];
    const doc = body.ownerDocument;
    const walker = doc.createTreeWalker(body, 4);
    const out: Array<{ node: Text; start: number; end: number }> = [];
    let pos = 0;
    let current = walker.nextNode();
    while (current) {
      const node = current as Text;
      const len = node.data.length;
      out.push({ node, start: pos, end: pos + len });
      pos += len;
      current = walker.nextNode();
    }
    return out;
  }

  private wrapTextRange(
    start: number,
    end: number,
    className: string,
    cfi?: string,
    color?: string,
  ): HTMLElement[] {
    const body = this.bodyEl;
    if (!body || end <= start) return [];
    const doc = body.ownerDocument;
    const nodes = this.textNodeOffsets();
    const hits = nodes.filter((item) => item.end > start && item.start < end);
    const marks: HTMLElement[] = [];
    for (let i = hits.length - 1; i >= 0; i -= 1) {
      const item = hits[i]!;
      const s = Math.max(0, start - item.start);
      const e = Math.min(item.node.data.length, end - item.start);
      if (e <= s) continue;
      const range = doc.createRange();
      range.setStart(item.node, s);
      range.setEnd(item.node, e);
      const mark = doc.createElement('mark');
      mark.className = className;
      if (cfi) mark.dataset.bzrCfi = cfi;
      if (color) mark.style.backgroundColor = color;
      try {
        range.surroundContents(mark);
      } catch {
        continue;
      }
      marks.push(mark);
    }
    return marks.reverse();
  }

  private scrollToEl(el: Element): void {
    try {
      (el as HTMLElement).scrollIntoView?.({ block: 'center', inline: 'nearest' });
    } catch {
      /* jsdom / older clients */
    }
  }

  private scrollToSubpath(subpath: string): boolean {
    const body = this.bodyEl;
    if (!body || !subpath) return false;
    const needle = subpath.trim();
    if (!needle) return false;
    let target: Element | null = null;
    if (needle.startsWith('^')) {
      const id = needle.slice(1);
      for (const el of Array.from(body.querySelectorAll<HTMLElement>('[id], [data-block-id]'))) {
        if (el.id === needle || el.id === id || el.dataset.blockId === id) {
          target = el;
          break;
        }
      }
    } else {
      for (const el of Array.from(body.querySelectorAll<HTMLElement>('[data-heading], h1, h2, h3, h4, h5, h6'))) {
        const heading = el.dataset.heading ?? el.textContent ?? '';
        if (heading.trim() === needle || heading.trim().toLowerCase() === needle.toLowerCase()) {
          target = el;
          break;
        }
      }
    }
    if (!target) return false;
    this.scrollToEl(target);
    return true;
  }

  private markQuote(locator: BaseQuoteLocator, className: string): boolean {
    const body = this.bodyEl;
    if (!body) return false;
    const chapter = this.chapters[this.index];
    if (!chapter || chapter.path !== locator.path) return false;
    const text = body.textContent ?? '';
    const found = locateQuote(text, locator);
    if (!found) return false;
    const marks = this.wrapTextRange(found.start, found.end, className, encodeBaseQuoteLocator(locator));
    if (!marks.length) return false;
    this.scrollToEl(marks[0]!);
    return true;
  }

  setAnnotations(_list: HostAnnotation[]): void {
    /* base 书高亮以源笔记原生 == 为唯一真相；旧 BookNotes 高亮不再叠加渲染 */
  }

  clearSelection(): void {
    const sel = this.frameDoc?.getSelection?.() ?? this.rootEl?.ownerDocument.getSelection?.();
    sel?.removeAllRanges?.();
  }

  /**
   * Obsidian 1.14 彩色高亮的颜色 emoji 是语法标记：原生阅读视图不显示它，
   * 但不同版本/主题的 DOM 可能仍把它留在文本节点里。这里统一剥掉起始颜色
   * emoji，并记下色名，保证 DOM 可见文字与源码解析（侧栏、选区映射）一致。
   */
  private normalizeHighlightMarks(body: HTMLElement): void {
    for (const mark of Array.from(body.querySelectorAll<HTMLElement>('mark'))) {
      if (mark.classList.contains('bzr-base-search-hit') || mark.classList.contains('bzr-base-hl')) continue;
      let color = OBSIDIAN_HIGHLIGHT_ATTRS[(mark.getAttribute('data-highlight') ?? '').toLowerCase()];
      const first = firstTextNode(mark);
      if (first) {
        const emoji = Object.keys(OBSIDIAN_HIGHLIGHT_EMOJIS).find((e) => first.data.startsWith(e));
        if (emoji) {
          color = OBSIDIAN_HIGHLIGHT_EMOJIS[emoji];
          first.data = first.data.slice(emoji.length);
        }
      }
      if (color) mark.dataset.bzrColor = color;
    }
  }

  private highlightColorOfMark(mark: HTMLElement): string | undefined {
    const stored = mark.dataset.bzrColor;
    if (stored) return OBSIDIAN_HIGHLIGHT_ATTRS[stored] ?? stored;
    const attr = OBSIDIAN_HIGHLIGHT_ATTRS[(mark.getAttribute('data-highlight') ?? '').toLowerCase()];
    /* 落在已有高亮内但读不出颜色时按默认高亮（amber）亮第一颗色点 */
    return attr ?? 'amber';
  }

  private tapNativeHighlight(mark: HTMLElement): boolean {
    const body = this.bodyEl;
    const chapter = this.chapters[this.index];
    if (!body || !chapter) return false;
    const entries = this.nativeByPath.get(chapter.path) ?? [];
    if (!entries.length) return false;
    if (mark.closest('pre, table, td, th, .callout-title, .internal-embed, .math, .math-block, mjx-container')) {
      return false;
    }
    const marks = Array.from(body.querySelectorAll<HTMLElement>('mark')).filter(
      (m) =>
        !m.classList.contains('bzr-base-search-hit') &&
        !m.classList.contains('bzr-base-hl') &&
        !m.closest('pre, table, td, th, .callout-title, .internal-embed, .math, .math-block, mjx-container'),
    );
    const domIndex = marks.indexOf(mark);
    const markText = mark.textContent ?? '';
    let hit = domIndex >= 0 ? entries[domIndex] : undefined;
    if (!hit || hit.text !== markText) {
      const matching = entries.filter((h) => h.text === markText);
      if (matching.length === 1) hit = matching[0];
      else if (matching.length > 1) {
        const sameMarks = marks.filter((m) => (m.textContent ?? '') === markText);
        const occurrence = sameMarks.indexOf(mark);
        hit = occurrence >= 0 ? matching[occurrence] : undefined;
      } else {
        hit = undefined;
      }
    }
    if (!hit) return false;
    const info: NativeHighlightTapInfo = {
      path: chapter.path,
      sourceStart: hit.sourceStart,
      sourceEnd: hit.sourceEnd,
      text: hit.text,
      anchor: this.viewportRect(rectOfEl(mark)),
    };
    this.opts?.onNativeHighlightTap?.(info);
    return true;
  }

  private async processSource(path: string, fn: (data: string) => string): Promise<string> {
    const app = this.app as unknown as MaybeApp;
    if (typeof app.vault?.process === 'function') {
      const file = app.vault.getAbstractFileByPath?.(path) ?? { path };
      return app.vault.process(file, fn);
    }
    if (typeof app.vault?.adapter?.write !== 'function') {
      throw new Error('vault write is unavailable');
    }
    const before = await this.app.vault.adapter.read(path);
    const after = fn(before);
    await app.vault.adapter.write(path, after);
    return after;
  }

  private async afterSourceEdit(path: string): Promise<void> {
    const ratio = this.chapterRatio();
    const current = this.chapters[this.index];
    this.clearSelection();
    this.pendingNativeSelection = undefined;
    if (current?.path === path && this.bodyEl) {
      await this.renderChapter(this.index, { ratio });
    }
    this.notifyNativeHighlights();
  }

  private async applyHighlightPlan(
    path: string,
    build: (markdown: string) => BaseHighlightPlanResult,
  ): Promise<BaseHighlightActionResult> {
    const previous = this.sourceByPath.get(path);
    if (previous === undefined) return { ok: false, error: { code: 'stale' } };
    try {
      const next = await this.processSource(path, (data) => {
        if (data !== previous) throw new StaleSourceError();
        const plan = build(data);
        if (!plan.ok) throw new PlanFailureError(plan.error);
        return plan.markdown;
      });
      this.updateNoteCache(path, next);
      await this.afterSourceEdit(path);
      return { ok: true };
    } catch (error) {
      if (error instanceof PlanFailureError) return { ok: false, error: error.error };
      if (error instanceof StaleSourceError) return { ok: false, error: { code: 'stale' } };
      return { ok: false, error: { code: 'writeFailed', detail: errorMessage(error) } };
    }
  }

  async toggleNativeHighlight(
    mode: 'toggle' | 'add' = 'toggle',
    color?: string,
  ): Promise<BaseHighlightActionResult> {
    const chapter = this.chapters[this.index];
    if (!chapter) return { ok: false, error: { code: 'selectionNotFound' } };
    const blocks = this.pendingNativeSelection;
    if (!blocks || !blocks.length) return { ok: false, error: { code: 'emptySelection' } };
    const path = chapter.path;
    return this.applyHighlightPlan(path, (data) =>
      planBaseHighlightToggle(data, { path, blocks }, mode, color),
    );
  }

  async deleteNativeHighlight(
    path: string,
    sourceStart: number,
    sourceEnd: number,
  ): Promise<BaseHighlightActionResult> {
    return this.applyHighlightPlan(path, (data) =>
      planBaseHighlightDelete(data, path, { sourceStart, sourceEnd }),
    );
  }

  private collectSelectionBlocks(range: Range): BaseSelectionBlock[] | undefined {
    const body = this.bodyEl;
    if (!body) return undefined;
    const doc = body.ownerDocument;
    /* 块级判定的唯一入口：不支持的结构在这里给出拒绝原因，写回时整次取消。 */
    const findBlock = (
      node: Node,
    ): { el: HTMLElement; unsupported?: BaseSelectionBlock['unsupported'] } | null => {
      const parent = node.parentElement;
      if (!parent) return null;
      const blocked = parent.closest<HTMLElement>('pre, table, td, th, .callout-title');
      if (blocked && body.contains(blocked)) {
        return { el: blocked, unsupported: 'unsupportedBlock' };
      }
      const math = parent.closest<HTMLElement>('.math, .math-block, mjx-container');
      if (math && body.contains(math)) {
        const blockLevel =
          math.classList.contains('math-block') ||
          math.tagName === 'DIV' ||
          math.getAttribute('display') === 'block' ||
          math.getAttribute('display') === 'true';
        return { el: math, unsupported: blockLevel ? 'unsupportedBlock' : 'unsupportedInline' };
      }
      const embed = parent.closest<HTMLElement>('.internal-embed');
      if (embed && body.contains(embed)) {
        return { el: embed, unsupported: 'unsupportedInline' };
      }
      let cur: Node | null = node.parentNode;
      while (cur && cur !== body) {
        if (cur.nodeType === 1) {
          const el = cur as HTMLElement;
          const tag = el.tagName;
          if (
            tag === 'P' ||
            tag === 'H1' ||
            tag === 'H2' ||
            tag === 'H3' ||
            tag === 'H4' ||
            tag === 'H5' ||
            tag === 'H6' ||
            tag === 'LI' ||
            tag === 'BLOCKQUOTE' ||
            el.classList.contains('callout-content')
          ) {
            return { el };
          }
        }
        cur = cur.parentNode;
      }
      return null;
    };

    /* 遍历范围收窄：整段选区落在同一个块里（最常见划词）只扫这一个块；
       跨块时用公共祖先限定；拿不到才退回整个正文。47 万字符的笔记全量
       遍历是纯白跑——选中的只是一两个块。 */
    const startBlock = findBlock(range.startContainer);
    const endBlock = findBlock(range.endContainer);
    let scope: Node = body;
    if (startBlock && endBlock && startBlock.el === endBlock.el) {
      scope = startBlock.el;
    } else {
      const anc = range.commonAncestorContainer;
      const ancEl = anc.nodeType === 1 ? (anc as HTMLElement) : anc.parentElement;
      if (
        ancEl &&
        ancEl !== body &&
        body.contains(ancEl) &&
        ancEl.contains(range.startContainer) &&
        ancEl.contains(range.endContainer)
      ) {
        scope = ancEl;
      }
    }

    interface NodePick {
      node: Text;
      from: number;
      to: number;
    }
    const groups = new Map<
      HTMLElement,
      { unsupported?: BaseSelectionBlock['unsupported']; picks: NodePick[] }
    >();
    /* 块内偏移换算推迟到收集完之后，每个块只建一次文本偏移映射。
       旧实现在遍历里给每个命中的文本节点重建整块映射，长块的选区
       拖一下就白算几十遍。 */
    const walker = doc.createTreeWalker(scope, 4);
    let node = walker.nextNode() as Text | null;
    while (node) {
      if (range.intersectsNode?.(node)) {
        const startCmp = range.comparePoint(node, 0);
        const endCmp = range.comparePoint(node, node.data.length);
        if (!(startCmp > 0 || endCmp < 0)) {
          const found = findBlock(node);
          if (found) {
            const from =
              node === range.startContainer && startCmp < 0 ? range.startOffset : 0;
            const to =
              node === range.endContainer && endCmp > 0 ? range.endOffset : node.data.length;
            if (to > from) {
              const entry = groups.get(found.el) ?? { picks: [] };
              entry.picks.push({ node, from, to });
              if (found.unsupported) entry.unsupported = found.unsupported;
              groups.set(found.el, entry);
            }
          }
        }
      }
      node = walker.nextNode() as Text | null;
    }
    if (!groups.size) return undefined;

    const out: BaseSelectionBlock[] = [];
    const leaf = this.leafTextsOf(body);
    for (const [el, info] of groups) {
      const textWalker = doc.createTreeWalker(el, 4);
      const starts = new Map<Text, number>();
      let total = 0;
      let childText = textWalker.nextNode() as Text | null;
      while (childText) {
        starts.set(childText, total);
        total += childText.data.length;
        childText = textWalker.nextNode() as Text | null;
      }
      let start = Number.POSITIVE_INFINITY;
      let end = Number.NEGATIVE_INFINITY;
      for (const pick of info.picks) {
        const nodeStart = starts.get(pick.node) ?? 0;
        start = Math.min(start, nodeStart + pick.from);
        end = Math.max(end, nodeStart + pick.to);
      }
      if (!(end > start)) continue;
      const text = el.textContent ?? '';
      const cachedText = leaf.texts.get(el);
      const blockText = cachedText === undefined ? text : cachedText;
      const same = leaf.leafEls.filter(
        (candidate) => (leaf.texts.get(candidate) ?? '') === blockText,
      );
      out.push({
        text: blockText,
        start,
        end,
        occurrence: Math.max(0, same.indexOf(el)),
        ...(info.unsupported ? { unsupported: info.unsupported } : {}),
      });
    }
    return out.length ? out : undefined;
  }

  /**
   * 正文里所有叶子块的文本。occurrence 用来区分「渲染出多个同文本块」
   * （单行引用的 blockquote 与内部 p 同文、重复段落等）。
   *
   * 成本必须压住：这段在划词防抖（140ms）里反复跑。旧实现是 O(n²) 的
   * contains + 每次比较重读 textContent——47 万字符的笔记上一次选区
   * 就要把正文重拼上百万次，真机上拖两下就把主线程冻住。
   * 现在：文档序栈扫描（一次 contains/块）区分 wrapper 与叶子，
   * 每个叶子只读一次 textContent，并按（渲染序号，正文节点）缓存。
   */
  private leafTextsOf(body: HTMLElement): BaseLeafTexts {
    const cached = this.leafTextsCache;
    if (cached && cached.seq === this.renderSeq && cached.body === body) return cached;
    const blockEls = Array.from(body.querySelectorAll<HTMLElement>(BASE_BLOCK_SELECTOR));
    const leafSet = new Set<HTMLElement>();
    const open: HTMLElement[] = [];
    for (const el of blockEls) {
      while (open.length && !open[open.length - 1]!.contains(el)) open.pop();
      if (open.length) leafSet.delete(open[open.length - 1]!);
      open.push(el);
      leafSet.add(el);
    }
    const leafEls = blockEls.filter((el) => leafSet.has(el));
    const texts = new Map<HTMLElement, string>();
    for (const el of leafEls) texts.set(el, el.textContent ?? '');
    const entry: BaseLeafTexts = { seq: this.renderSeq, body, leafEls, texts };
    this.leafTextsCache = entry;
    return entry;
  }

  private emitSelection(release: boolean): void {
    const body = this.bodyEl;
    const chapter = this.chapters[this.index];
    const doc = this.frameDoc;
    if (!doc || !body || !chapter) return;
    const sel = doc.getSelection?.();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) {
      if (release) this.opts?.onSelect?.(null, { release });
      return;
    }
    const range = sel.getRangeAt(0);
    if (!body.contains(range.commonAncestorContainer)) {
      if (release) this.opts?.onSelect?.(null, { release });
      return;
    }
    const text = range.toString();
    if (!text.trim()) {
      if (release) this.opts?.onSelect?.(null, { release });
      return;
    }
    const bodyText = body.textContent ?? '';
    const pre = doc.createRange();
    pre.selectNodeContents(body);
    try {
      pre.setEnd(range.startContainer, range.startOffset);
    } catch {
      if (release) this.opts?.onSelect?.(null, { release });
      return;
    }
    const start = pre.toString().length;
    const upto = doc.createRange();
    upto.selectNodeContents(body);
    try {
      upto.setEnd(range.endContainer, range.endOffset);
    } catch {
      if (release) this.opts?.onSelect?.(null, { release });
      return;
    }
    const end = upto.toString().length;
    const quote = bodyText.slice(start, end);
    const locator = makeQuoteLocator(chapter.path, bodyText, start, end, quote);
    const rect =
      typeof range.getBoundingClientRect === 'function'
        ? range.getBoundingClientRect()
        : { left: 0, top: 0, width: 0, height: 0 };
    /* iframe 内的矩形是 iframe 视口坐标：加上 iframe 自身偏移换算成主文档
       视口坐标，划词条定位（reader-view 按 rootRect 扣减）才贴得住。 */
    const anchor = this.viewportRect(rect);
    let nativeSelection: BaseSelectionBlock[] | undefined;
    try {
      nativeSelection = this.collectSelectionBlocks(range);
    } catch {
      nativeSelection = undefined;
    }
    this.pendingNativeSelection = nativeSelection;
    let baseHighlightState: 'add' | 'remove' = 'add';
    let baseHighlightColor: string | undefined;
    if (nativeSelection) {
      const startMark = highlightMarkOf(range.startContainer, body);
      const endMark = highlightMarkOf(range.endContainer, body);
      if (startMark && startMark === endMark) {
        baseHighlightState = 'remove';
        baseHighlightColor = this.highlightColorOfMark(startMark);
      }
    }
    const info: SelectionInfo = {
      text: quote,
      cfiRange: encodeBaseQuoteLocator(locator),
      chapterIndex: this.index,
      anchor,
      bounds: anchor,
      ...(nativeSelection
        ? {
            nativeSelection,
            baseHighlightState,
            ...(baseHighlightColor ? { baseHighlightColor } : {}),
          }
        : {}),
    };
    this.opts?.onSelect?.(info, { release });
  }

  async highlightQuery(kw: string, locator?: string): Promise<void> {
    if (locator) {
      const quote = decodeBaseQuoteLocator(locator);
      if (quote) {
        if (quote.path === this.chapters[this.index]?.path) {
          const existing = this.bodyEl?.querySelector<HTMLElement>('mark.bzr-base-search-hit');
          if (existing?.dataset.bzrCfi === locator) return;
        }
        this.clearSearch();
        await this.goToCfi(locator);
        return;
      }
    }
    const needle = kw.trim().toLowerCase();
    if (!needle) return;
    this.clearSearch();
    const body = this.bodyEl;
    if (!body) return;
    const text = body.textContent ?? '';
    const idx = text.toLowerCase().indexOf(needle);
    if (idx < 0) return;
    const quote = text.slice(idx, idx + kw.length);
    const locatorObj = makeQuoteLocator(
      this.chapters[this.index]?.path ?? '',
      text,
      idx,
      idx + quote.length,
      quote,
    );
    this.markQuote(locatorObj, 'bzr-base-search-hit');
  }

  private async handleInternalLink(href: string): Promise<void> {
    const chapter = this.chapters[this.index];
    if (!chapter) return;
    let raw = href;
    try {
      raw = decodeURIComponent(href);
    } catch {
      /* keep raw */
    }
    const hash = raw.indexOf('#');
    const target = hash >= 0 ? raw.slice(0, hash) : raw;
    const subpath = hash >= 0 ? raw.slice(hash + 1) : '';
    const sourcePath = chapter.path;
    let targetPath = '';
    if (!target) {
      targetPath = sourcePath;
    } else {
      const dest = this.app.metadataCache?.getFirstLinkpathDest?.(target, sourcePath);
      if (dest?.path) targetPath = dest.path;
      if (!targetPath) {
        const direct = this.chapters.find(
          (item) =>
            item.path === target ||
            item.path === `${target}.md` ||
            item.title === target ||
            item.path.replace(/\.md$/i, '').split('/').pop() === target,
        );
        if (direct) targetPath = direct.path;
      }
    }
    if (!targetPath) {
      await this.app.workspace?.openLinkText?.(raw, sourcePath, true);
      return;
    }
    const idx = this.chapters.findIndex((item) => item.path === targetPath);
    if (idx >= 0) {
      if (idx === this.index && this.bodyEl) {
        if (subpath) this.scrollToSubpath(subpath);
        this.emitRelocate();
      } else {
        await this.renderChapter(idx, { subpath: subpath || undefined });
      }
      return;
    }
    await this.app.workspace?.openLinkText?.(raw, sourcePath, true);
  }

  async pulseAt(cfi: string): Promise<void> {
    if (!cfi) return;
    const quote = decodeBaseQuoteLocator(cfi);
    if (quote) {
      const idx = this.chapters.findIndex((chapter) => chapter.path === quote.path);
      if (idx < 0) return;
      if (idx !== this.index || !this.bodyEl) {
        await this.renderChapter(idx, { focusQuote: quote });
        return;
      }
      this.markQuote(quote, 'bzr-base-search-hit');
      return;
    }
    await this.goToCfi(cfi);
  }

  refreshTheme(): void {
    this.applyReadingStyle();
  }

  applyPrefs(prefs: ReaderPrefs): void {
    this.prefs = prefs;
    this.applyReadingStyle();
  }

  setViewportWidth(_width: number, _left = 0): void {
    /* container CSS handles responsive width */
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    this.renderSeq += 1;
    this.clearComponent();
    this.detachRootListeners();
    const container = this.container;
    if (container) container.replaceChildren();
    this.container = null;
    this.rootEl = null;
    this.bodyEl = null;
    this.frameEl = null;
    this.frameDoc = null;
    this.opts = null;
    this.prefs = null;
    this.chapters = [];
    this.hrefs = [];
    this.index = 0;
    this.phase = 'idle';
    this.lastBasePath = '';
    this.wordCount = 0;
    this.sourceByPath.clear();
    this.nativeByPath.clear();
    this.pendingNativeSelection = undefined;
    this.edgeAcc = 0;
    this.edgeSide = null;
    this.edgeLockUntil = 0;
    this.edgeSwitching = false;
    this.lastTouchY = null;
    this.leafTextsCache = null;
  }
}
