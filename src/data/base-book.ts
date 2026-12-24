/* ============================================================
 * bz-reader · base 书目录解析（data/base-book.ts）
 *
 * 一个 .base 文件 = 一本书：取第一 view，把顶层 filters 与视图 filters
 * 同时求值，得到有序的 Markdown 笔记章节列表。这里是纯逻辑：输入是
 * .base 文本 + vault 快照，输出章节或带阶段的错误，不碰 Obsidian。
 * ============================================================ */
import { parse } from 'yaml';
import { titleFromPath } from './book-repo';

export interface BaseVaultFile {
  path: string;
  size?: number;
  ctime?: number;
  mtime?: number;
  properties?: Record<string, unknown>;
  tags?: string[];
  links?: string[];
}

export interface BaseVaultSnapshot {
  files: readonly BaseVaultFile[];
  now?: number;
}

export interface BaseChapter {
  path: string;
  title: string;
}

export type BaseResolveStage = 'parse' | 'structure' | 'filter' | 'formula' | 'runtime';

export interface BaseResolveError {
  stage: BaseResolveStage;
  message: string;
  expression?: string;
  property?: string;
}

export type BaseResolveResult =
  | { ok: true; chapters: BaseChapter[] }
  | { ok: false; error: BaseResolveError };

export interface ResolveBaseInput {
  source: string;
  basePath: string;
  vault: BaseVaultSnapshot;
}

interface FilterExpr {
  kind: 'expr';
  expr: string;
}

interface FilterGroup {
  kind: 'and' | 'or' | 'not';
  items: FilterNode[];
}

type FilterNode = FilterExpr | FilterGroup;

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function normalizeFilter(node: unknown): FilterNode | null {
  if (node === undefined || node === null) return null;
  if (typeof node === 'string') {
    const expr = node.trim();
    if (!expr) throw new Error('empty filter expression');
    return { kind: 'expr', expr };
  }
  if (typeof node !== 'object' || Array.isArray(node)) {
    throw new Error('filter must be a string or object');
  }
  const obj = node as Record<string, unknown>;
  const keys = Object.keys(obj);
  if (keys.length !== 1) throw new Error('filter object must have exactly one operator');
  const key = keys[0]!;
  if (key !== 'and' && key !== 'or' && key !== 'not') {
    throw new Error(`unknown filter operator: ${key}`);
  }
  const raw = obj[key];
  if (key === 'not') {
    if (!Array.isArray(raw) && (raw === null || typeof raw !== 'object' && typeof raw !== 'string')) {
      throw new Error('filter "not" must be an array or filter');
    }
    const list = Array.isArray(raw) ? raw : [raw];
    const items: FilterNode[] = [];
    for (const item of list) {
      const child = normalizeFilter(item);
      if (child) items.push(child);
    }
    return { kind: 'not', items };
  }
  if (!Array.isArray(raw)) throw new Error(`filter "${key}" must be an array`);
  const items: FilterNode[] = [];
  for (const item of raw) {
    const child = normalizeFilter(item);
    if (child) items.push(child);
  }
  return { kind: key, items };
}

function splitPath(path: string): { folder: string; name: string; basename: string; ext: string } {
  const slash = path.lastIndexOf('/');
  const folder = slash >= 0 ? path.slice(0, slash) : '';
  const name = slash >= 0 ? path.slice(slash + 1) : path;
  const dot = name.lastIndexOf('.');
  const basename = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot + 1) : '';
  return { folder, name, basename, ext };
}

function makeFileContext(file: BaseVaultFile): Record<string, unknown> {
  const parts = splitPath(file.path);
  const tags = (file.tags ?? []).map((t) => String(t).replace(/^#/, ''));
  const links = file.links ?? [];
  return {
    path: file.path,
    name: parts.name,
    basename: parts.basename,
    folder: parts.folder,
    ext: parts.ext,
    size: file.size ?? 0,
    ctime: new Date(Number.isFinite(file.ctime) ? (file.ctime as number) : 0),
    mtime: new Date(Number.isFinite(file.mtime) ? (file.mtime as number) : 0),
    tags,
    links,
    inFolder(folder: string): boolean {
      const target = String(folder ?? '').replace(/^\/+|\/+$/g, '');
      if (!target) return true;
      return parts.folder === target || parts.folder.startsWith(`${target}/`);
    },
    hasTag(tag: string): boolean {
      const target = String(tag ?? '').replace(/^#/, '');
      return tags.includes(target);
    },
    hasLink(target: string): boolean {
      const wanted = String(target ?? '');
      return links.some((link) => link === wanted || link === `${wanted}.md`);
    },
  };
}

function makeScope(
  file: BaseVaultFile,
  basePath: string,
  vault: BaseVaultSnapshot,
): Record<string, unknown> {
  const baseFile =
    vault.files.find((f) => f.path === basePath) ?? { path: basePath, properties: {} };
  const properties = file.properties ?? {};
  const scope: Record<string, unknown> = {
    ...properties,
    note: properties,
    file: makeFileContext(file),
    formula: new Proxy(
      {},
      {
        get(_target, prop) {
          if (prop === Symbol.unscopables) return undefined;
          throw new Error(`formula not supported in this filter: ${String(prop)}`);
        },
      },
    ),
    this: { file: makeFileContext(baseFile) },
    list(value: unknown): unknown[] {
      if (value === undefined || value === null) return [];
      return Array.isArray(value) ? value : [value];
    },
    Math,
    Date,
    Number,
    String,
    Boolean,
    Array,
    Object,
    JSON,
    parseInt,
    parseFloat,
    isNaN,
    encodeURIComponent,
    decodeURIComponent,
    NaN,
    Infinity,
    undefined,
  };
  return scope;
}

function makeWithScope(scope: Record<string, unknown>): unknown {
  return new Proxy(scope, {
    has(_target, key): boolean {
      return typeof key === 'string';
    },
    get(target, key): unknown {
      if (key === Symbol.unscopables) return undefined;
      if (typeof key !== 'string') return undefined;
      return Object.prototype.hasOwnProperty.call(target, key) ? target[key] : undefined;
    },
  });
}

interface CompiledExpr {
  (scope: unknown): unknown;
}

const compiledExprCache = new Map<string, CompiledExpr>();

function compileExpression(expr: string): CompiledExpr {
  const cached = compiledExprCache.get(expr);
  if (cached) return cached;
  /* new Function is the agreed evaluation mechanism for .base expressions. */
  const fn = new Function('__scope', `with (__scope) { return (${expr}); }`) as CompiledExpr;
  compiledExprCache.set(expr, fn);
  return fn;
}

type EvalOutcome = { ok: true; value: unknown } | { ok: false; error: BaseResolveError };

function evalFilter(node: FilterNode, scope: Record<string, unknown>): EvalOutcome {
  if (node.kind === 'expr') {
    try {
      const fn = compileExpression(node.expr);
      return { ok: true, value: fn(makeWithScope(scope)) };
    } catch (error) {
      return {
        ok: false,
        error: { stage: 'filter', message: messageOf(error), expression: node.expr },
      };
    }
  }
  if (node.kind === 'and') {
    for (const item of node.items) {
      const res = evalFilter(item, scope);
      if (!res.ok) return res;
      if (!res.value) return { ok: true, value: false };
    }
    return { ok: true, value: true };
  }
  if (node.kind === 'or') {
    for (const item of node.items) {
      const res = evalFilter(item, scope);
      if (!res.ok) return res;
      if (res.value) return { ok: true, value: true };
    }
    return { ok: true, value: false };
  }
  for (const item of node.items) {
    const res = evalFilter(item, scope);
    if (!res.ok) return res;
    if (res.value) return { ok: true, value: false };
  }
  return { ok: true, value: true };
}

function isMarkdownPath(path: string): boolean {
  return path.toLowerCase().endsWith('.md');
}

export function resolveBaseBook(input: ResolveBaseInput): BaseResolveResult {
  let doc: unknown;
  try {
    doc = parse(input.source);
  } catch (error) {
    return {
      ok: false,
      error: { stage: 'parse', message: messageOf(error) },
    };
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) {
    return {
      ok: false,
      error: { stage: 'structure', message: 'base file must be a YAML mapping' },
    };
  }
  const root = doc as Record<string, unknown>;
  const views = root.views;
  if (!Array.isArray(views) || views.length === 0) {
    return {
      ok: false,
      error: { stage: 'structure', message: 'base file has no views' },
    };
  }
  const firstView = views[0];
  if (!firstView || typeof firstView !== 'object' || Array.isArray(firstView)) {
    return {
      ok: false,
      error: { stage: 'structure', message: 'first view must be a mapping' },
    };
  }
  const view = firstView as Record<string, unknown>;
  let topFilter: FilterNode | null;
  let viewFilter: FilterNode | null;
  try {
    topFilter = normalizeFilter(root.filters);
    viewFilter = normalizeFilter(view.filters);
  } catch (error) {
    return {
      ok: false,
      error: { stage: 'structure', message: messageOf(error) },
    };
  }

  const markdownFiles = input.vault.files
    .filter((file) => isMarkdownPath(file.path))
    .slice()
    .sort((a, b) => a.path.localeCompare(b.path));
  const chapters: BaseChapter[] = [];
  for (const file of markdownFiles) {
    const scope = makeScope(file, input.basePath, input.vault);
    if (topFilter) {
      const res = evalFilter(topFilter, scope);
      if (!res.ok) return res;
      if (!res.value) continue;
    }
    if (viewFilter) {
      const res = evalFilter(viewFilter, scope);
      if (!res.ok) return res;
      if (!res.value) continue;
    }
    chapters.push({ path: file.path, title: titleFromPath(file.path) });
  }
  return { ok: true, chapters };
}

/** 去掉 Markdown 笔记开头的 YAML frontmatter（属性不进入阅读正文）。 */
export function stripFrontmatter(markdown: string): string {
  let text = markdown;
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const match = /^---[ \t]*\r?\n(?:[\s\S]*?\r?\n)?(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/.exec(text);
  return match ? text.slice(match[0].length) : text;
}

const BASE_HREF_PREFIX = 'base/';

export function baseHrefOf(path: string): string {
  return `${BASE_HREF_PREFIX}${encodeURIComponent(path)}`;
}

export function pathFromBaseHref(href: string): string | null {
  if (!href.startsWith(BASE_HREF_PREFIX)) return null;
  try {
    return decodeURIComponent(href.slice(BASE_HREF_PREFIX.length));
  } catch {
    return null;
  }
}
