/* ============================================================
 * bz-reader · base 书阅读引擎（engine/base/host.ts）
 *
 * 专用阅读引擎：把 .base 文件的第一视图解析成扁平章节列表，用 Obsidian
 * 原生 MarkdownRenderer 在阅读器 DOM 内渲染当前笔记。v1 只做连续滚动；
 * 章节导航、进度、标注、搜索等能力由后续切片接入。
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
import type { EngineMeta } from '../../data/book-meta';
import { titleFromPath } from '../../data/book-repo';
import type { ReaderPrefs } from '../../data/prefs';
import type { HostAnnotation, MountOptions, SearchHit } from '../host';
import type { ReaderEngine } from '../reader-engine';
import type { FoliateBook, FoliateTOCItem } from '../../types/foliate';
import { t, type MsgKey } from '../../i18n';

type MaybeVaultFile = {
  path: string;
  stat?: { size?: number; ctime?: number; mtime?: number };
};

type MaybeApp = {
  vault?: {
    adapter?: { read(path: string): Promise<string> };
    getFiles?: () => MaybeVaultFile[];
  };
  metadataCache?: {
    getFileCache?: (file: unknown) => {
      frontmatter?: Record<string, unknown>;
      tags?: Array<{ tag: string }>;
      links?: Array<{ link: string }>;
      embeds?: Array<{ link: string }>;
      frontmatterLinks?: Array<{ link: string }>;
    } | null;
  };
};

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
  private component: Component | null = null;
  private opts: MountOptions | null = null;
  private chapters: BaseChapter[] = [];
  private hrefs: string[] = [];
  private index = 0;
  private phase = 'idle';
  private renderSeq = 0;
  private destroyed = false;

  constructor(app: App) {
    this.app = app;
  }

  get loadPhase(): string {
    return this.phase;
  }

  get pageKey(): string {
    return `base:${this.index}`;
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
    const root = this.rootEl;
    if (!root) return;
    const doc = root.ownerDocument;
    root.replaceChildren();
    const box = this.makeEl(doc, 'div', `bzr-base-state is-${kind}`);
    const head = this.makeEl(doc, 'div', 'bzr-base-state-title');
    head.textContent = title;
    const desc = this.makeEl(doc, 'div', 'bzr-base-state-desc');
    desc.textContent = detail;
    box.append(head, desc);
    root.appendChild(box);
  }

  private renderResolveError(error: BaseResolveError): void {
    const detail = error.expression
      ? `${error.message} [${error.expression}]`
      : error.message;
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
      wordCount: 0,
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

  async mount(container: HTMLElement, vaultPath: string, opts: MountOptions): Promise<void> {
    await this.destroy();
    this.destroyed = false;
    this.container = container;
    this.opts = opts;
    this.phase = 'loading';
    container.replaceChildren();
    const root = this.makeEl(container.ownerDocument, 'div', 'bzr-base-book');
    container.appendChild(root);
    this.rootEl = root;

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
      this.notifyReady(vaultPath);
      return;
    }

    this.chapters = result.chapters;
    this.hrefs = this.chapters.map((chapter) => baseHrefOf(chapter.path));
    this.index = 0;
    if (!this.chapters.length) {
      this.phase = 'empty';
      this.renderEmpty();
      this.notifyReady(vaultPath);
      return;
    }

    await this.renderChapter(0);
    if (this.destroyed) return;
    this.notifyReady(vaultPath);
  }

  private async renderChapter(index: number): Promise<void> {
    const chapter = this.chapters[index];
    const root = this.rootEl;
    if (!chapter || !root) return;
    this.index = index;
    const seq = ++this.renderSeq;
    this.clearComponent();
    root.replaceChildren();
    const doc = root.ownerDocument;
    const title = this.makeEl(doc, 'h1', 'bzr-base-chapter-title');
    title.textContent = chapter.title;
    const body = this.makeEl(doc, 'div', 'bzr-base-chapter-body');
    root.append(title, body);
    this.bodyEl = body;

    let markdown: string;
    try {
      markdown = await this.app.vault.adapter.read(chapter.path);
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
    try {
      await MarkdownRenderer.render(this.app, stripFrontmatter(markdown), body, chapter.path, component);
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
    this.phase = 'ready';
  }

  async start(cfi?: string, fraction = 0): Promise<void> {
    if (!this.chapters.length) return;
    if (cfi) {
      const ok = await this.goToCfi(cfi);
      if (ok) return;
    }
    const pct = clamp01(fraction);
    if (pct > 0) {
      const target = Math.min(this.chapters.length - 1, Math.max(0, Math.floor(pct * this.chapters.length)));
      if (target !== this.index || !this.bodyEl) await this.renderChapter(target);
    }
  }

  private scrollPage(direction: 1 | -1): void {
    const root = this.rootEl;
    if (!root) return;
    const height = root.clientHeight || 1;
    const top = root.scrollTop + direction * height * 0.9;
    if (typeof root.scrollTo === 'function') root.scrollTo({ top });
    else root.scrollTop = top;
  }

  async next(): Promise<boolean | void> {
    this.scrollPage(1);
  }

  async prev(): Promise<boolean | void> {
    this.scrollPage(-1);
  }

  async goToPercent(fraction: number): Promise<void> {
    if (!this.chapters.length) return;
    const target = Math.min(
      this.chapters.length - 1,
      Math.max(0, Math.floor(clamp01(fraction) * this.chapters.length)),
    );
    if (target !== this.index || !this.bodyEl) await this.renderChapter(target);
  }

  async goToCfi(cfi: string): Promise<boolean> {
    if (!cfi) return false;
    const path = pathFromBaseHref(cfi) ?? (this.chapters.some((c) => c.path === cfi) ? cfi : null);
    if (!path) return false;
    const index = this.chapters.findIndex((c) => c.path === path);
    if (index < 0) return false;
    await this.renderChapter(index);
    return true;
  }

  async goToHref(href: string): Promise<void> {
    await this.goToCfi(href);
  }

  async goToChapter(title: string): Promise<boolean> {
    const index = this.chapters.findIndex((c) => c.title === title);
    if (index < 0) return false;
    await this.renderChapter(index);
    return true;
  }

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
    return this.rootEl?.textContent?.trim() ?? '';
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

  async search(): Promise<SearchHit[]> {
    return [];
  }

  clearSearch(): void {
    /* search lands in a later slice */
  }

  setAnnotations(_list: HostAnnotation[]): void {
    /* annotations land in a later slice */
  }

  clearSelection(): void {
    /* selection lands in a later slice */
  }

  refreshTheme(): void {
    /* reading style lands in a later slice */
  }

  applyPrefs(_prefs: ReaderPrefs): void {
    /* reading style lands in a later slice */
  }

  async pulseAt(_cfi: string): Promise<void> {
    /* pulse lands with navigation */
  }

  setViewportWidth(_width: number, _left = 0): void {
    /* container CSS handles responsive width */
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    this.renderSeq += 1;
    this.clearComponent();
    const container = this.container;
    if (container) container.replaceChildren();
    this.container = null;
    this.rootEl = null;
    this.bodyEl = null;
    this.opts = null;
    this.chapters = [];
    this.hrefs = [];
    this.index = 0;
    this.phase = 'idle';
  }
}
