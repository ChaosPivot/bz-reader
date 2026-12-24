/* ============================================================
 * bz-reader · base 书目录解析（data/base-book.ts）
 *
 * 一个 .base 文件 = 一本书：取第一 view，把顶层 filters 与视图 filters
 * 同时求值，再按 sort / limit 得到有序的 Markdown 笔记章节列表。
 * 这里是纯逻辑：输入是 .base 文本 + vault 快照，输出章节或带阶段的错误，
 * 不碰 Obsidian。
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

export type BaseResolveStage =
  | 'parse'
  | 'structure'
  | 'filter'
  | 'formula'
  | 'sort';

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

class BasesEvalError extends Error {
  readonly stage: BaseResolveStage;
  readonly expression?: string;
  readonly property?: string;

  constructor(stage: BaseResolveStage, message: string, expression?: string, property?: string) {
    super(message);
    this.name = 'BasesEvalError';
    this.stage = stage;
    this.expression = expression;
    this.property = property;
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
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
    if (raw === null || raw === undefined) {
      throw new Error('filter "not" must be a filter or array');
    }
    if (typeof raw !== 'object' && typeof raw !== 'string') {
      throw new Error('filter "not" must be an array or filter');
    }
    const list = Array.isArray(raw) ? raw : [raw];
    if (!list.length) throw new Error('filter "not" must not be empty');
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

function msToIso(value: number | undefined): string | undefined {
  if (value === undefined || !Number.isFinite(value)) return undefined;
  return new Date(value).toISOString();
}

function normalizeValue(value: unknown): unknown {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value.toISOString();
  if (Array.isArray(value)) return value.map((item) => normalizeValue(item));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = normalizeValue(item);
    }
    return out;
  }
  return value;
}

function normalizeProperties(properties: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(properties)) {
    if (key === 'position') continue;
    out[key] = normalizeValue(value);
  }
  return out;
}

const ISO_DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
function parseDateValue(value: unknown): Date | null {
  if (value === undefined || value === null || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;
  if (ISO_DATE_ONLY.test(text)) {
    const d = new Date(`${text}T00:00:00.000Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(text);
  return Number.isNaN(d.getTime()) ? null : d;
}

function toIsoDateOrEmpty(value: unknown): string {
  const d = parseDateValue(value);
  return d ? d.toISOString() : '';
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isoWeek(date: Date): { year: number; week: number } {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { year: d.getUTCFullYear(), week };
}

function formatDate(value: string, pattern: string): string {
  const d = parseDateValue(value);
  if (!d) return value;
  const year = d.getUTCFullYear();
  const month = d.getUTCMonth() + 1;
  const day = d.getUTCDate();
  const hour = d.getUTCHours();
  const minute = d.getUTCMinutes();
  const second = d.getUTCSeconds();
  const week = isoWeek(d);
  let out = '';
  for (let i = 0; i < pattern.length; i += 1) {
    const ch = pattern[i]!;
    if (ch === '[') {
      const close = pattern.indexOf(']', i + 1);
      if (close >= 0) {
        out += pattern.slice(i + 1, close);
        i = close;
        continue;
      }
    }
    const rest = pattern.slice(i);
    if (rest.startsWith('yyyy')) {
      out += String(year).padStart(4, '0');
      i += 3;
    } else if (rest.startsWith('yy')) {
      out += String(year).slice(-2);
      i += 1;
    } else if (rest.startsWith('gggg')) {
      out += String(week.year).padStart(4, '0');
      i += 3;
    } else if (rest.startsWith('gg')) {
      out += String(week.year).slice(-2);
      i += 1;
    } else if (rest.startsWith('MM')) {
      out += pad2(month);
      i += 1;
    } else if (rest.startsWith('dd')) {
      out += pad2(day);
      i += 1;
    } else if (rest.startsWith('HH')) {
      out += pad2(hour);
      i += 1;
    } else if (rest.startsWith('mm')) {
      out += pad2(minute);
      i += 1;
    } else if (rest.startsWith('ss')) {
      out += pad2(second);
      i += 1;
    } else if (rest.startsWith('WW')) {
      out += pad2(week.week);
      i += 1;
    } else if (rest.startsWith('QQ')) {
      out += pad2(Math.floor((month - 1) / 3) + 1);
      i += 1;
    } else if (ch === 'M') {
      out += String(month);
    } else if (ch === 'd') {
      out += String(day);
    } else if (ch === 'H') {
      out += String(hour);
    } else if (ch === 'm') {
      out += String(minute);
    } else if (ch === 's') {
      out += String(second);
    } else if (ch === 'W') {
      out += String(week.week);
    } else if (ch === 'Q') {
      out += String(Math.floor((month - 1) / 3) + 1);
    } else {
      out += ch;
    }
  }
  return out;
}

function containsValue(receiver: unknown, needle: unknown): boolean {
  const target = String(needle);
  if (Array.isArray(receiver)) {
    return receiver.some((item) => String(item).includes(target));
  }
  return String(receiver).includes(target);
}

function containsAnyValue(receiver: unknown, needles: unknown[]): boolean {
  return needles.some((needle) => containsValue(receiver, needle));
}

function matchesPattern(receiver: unknown, pattern: unknown): boolean {
  const safeFlags = (flags: string): string => flags.replace(/[gy]/g, '');
  if (receiver instanceof RegExp) {
    try {
      return new RegExp(receiver.source, safeFlags(receiver.flags)).test(String(pattern ?? ''));
    } catch {
      return false;
    }
  }
  if (pattern instanceof RegExp) {
    try {
      return new RegExp(pattern.source, safeFlags(pattern.flags)).test(String(receiver ?? ''));
    } catch {
      return false;
    }
  }
  return String(receiver ?? '').includes(String(pattern ?? ''));
}

let prototypeHelpersInstalled = false;

function installPrototypeHelpers(): void {
  if (prototypeHelpersInstalled) return;
  prototypeHelpersInstalled = true;
  const define = (proto: object, key: string, value: (...args: never[]) => unknown): void => {
    if (hasOwn(proto, key)) return;
    try {
      Object.defineProperty(proto, key, { value, configurable: true, writable: true });
    } catch {
      /* ignore */
    }
  };
  define(String.prototype, '__bzrContains', function (this: string, needle: unknown) {
    return containsValue(this, needle);
  } as (...args: never[]) => unknown);
  define(Array.prototype, '__bzrContains', function (this: unknown[], needle: unknown) {
    return containsValue(this, needle);
  } as (...args: never[]) => unknown);
  define(String.prototype, '__bzrContainsAny', function (this: string, ...needles: unknown[]) {
    return containsAnyValue(this, needles);
  } as (...args: never[]) => unknown);
  define(Array.prototype, '__bzrContainsAny', function (this: unknown[], ...needles: unknown[]) {
    return containsAnyValue(this, needles);
  } as (...args: never[]) => unknown);
  define(String.prototype, '__bzrDateFormat', function (this: string, pattern: unknown) {
    return formatDate(this, String(pattern ?? ''));
  } as (...args: never[]) => unknown);
  define(RegExp.prototype, '__bzrMatches', function (this: RegExp, value: unknown) {
    return matchesPattern(this, value);
  } as (...args: never[]) => unknown);
  define(String.prototype, '__bzrMatches', function (this: string, pattern: unknown) {
    return matchesPattern(this, pattern);
  } as (...args: never[]) => unknown);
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
    ctime: msToIso(file.ctime),
    mtime: msToIso(file.mtime),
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

function evaluateExpression(expr: string, scope: unknown): unknown {
  const compiled = compileExpression(expr);
  return compiled(scope);
}

function evalFilter(
  node: FilterNode,
  scope: unknown,
): { ok: true; value: unknown } | { ok: false; error: BaseResolveError } {
  if (node.kind === 'expr') {
    try {
      return { ok: true, value: evaluateExpression(node.expr, scope) };
    } catch (error) {
      if (error instanceof BasesEvalError) {
        return {
          ok: false,
          error: {
            stage: error.stage,
            message: error.message,
            expression: error.expression ?? node.expr,
            ...(error.property ? { property: error.property } : {}),
          },
        };
      }
      return { ok: false, error: { stage: 'filter', message: messageOf(error), expression: node.expr } };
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

interface CompiledExpr {
  (scope: unknown): unknown;
}

const compiledExprCache = new Map<string, CompiledExpr>();

function isIdentStart(ch: string): boolean {
  return /[A-Za-z_$\u0080-\uffff]/.test(ch);
}

function isIdentPart(ch: string): boolean {
  return /[A-Za-z0-9_$\u0080-\uffff]/.test(ch);
}

function isRegexStart(prev: string): boolean {
  return prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev);
}

/** 把 Bases 表达式改写成可执行的 JS：if → __if, this → __this, 日期字面量等 */
function rewriteExpression(expr: string): string {
  let out = '';
  let i = 0;
  let prev = '';
  const n = expr.length;
  while (i < n) {
    const ch = expr[i]!;
    if (ch === "'" || ch === '"' || ch === '`') {
      const start = i;
      i += 1;
      while (i < n) {
        const c = expr[i]!;
        if (c === '\\') {
          i += 2;
          continue;
        }
        if (c === ch) {
          i += 1;
          break;
        }
        i += 1;
      }
      out += expr.slice(start, i);
      prev = 'v';
      continue;
    }
    if (ch === '/' && srcAt(expr, i + 1) === '*') {
      const end = expr.indexOf('*/', i + 2);
      const stop = end < 0 ? n : end + 2;
      out += expr.slice(i, stop);
      i = stop;
      prev = ' ';
      continue;
    }
    if (ch === '/' && srcAt(expr, i + 1) === '/') {
      const end = expr.indexOf('\n', i + 2);
      const stop = end < 0 ? n : end;
      out += expr.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === '/' && isRegexStart(prev)) {
      const start = i;
      i += 1;
      let inClass = false;
      while (i < n) {
        const c = expr[i]!;
        if (c === '\\') {
          i += 2;
          continue;
        }
        if (c === '[') inClass = true;
        else if (c === ']') inClass = false;
        else if (c === '/' && !inClass) {
          i += 1;
          while (i < n && /[a-z]/i.test(expr[i]!)) i += 1;
          break;
        }
        i += 1;
      }
      out += expr.slice(start, i);
      prev = 'v';
      continue;
    }
    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < n && isIdentPart(expr[i]!)) i += 1;
      const ident = expr.slice(start, i);
      if (ident === 'if' && prev !== '.') {
        let j = i;
        while (j < n && /\s/.test(expr[j]!)) j += 1;
        out += expr[j] === '(' ? '__if' : ident;
      } else if (ident === 'this' && prev !== '.') {
        out += '__this';
      } else {
        out += ident;
      }
      prev = 'v';
      continue;
    }
    if (ch === '.' && isIdentStart(srcAt(expr, i + 1))) {
      let j = i + 1;
      while (j < n && isIdentPart(expr[j]!)) j += 1;
      const name = expr.slice(i + 1, j);
      if (name === 'containsAny') out += '.__bzrContainsAny';
      else if (name === 'contains') out += '.__bzrContains';
      else if (name === 'format') out += '.__bzrDateFormat';
      else if (name === 'matches') out += '.__bzrMatches';
      else out += `.${name}`;
      i = j;
      prev = 'v';
      continue;
    }
    out += ch;
    if (!/\s/.test(ch)) prev = ch;
    i += 1;
  }
  return out;
}

function srcAt(text: string, index: number): string {
  return index < text.length ? text[index]! : '';
}

function scanQuoted(text: string, start: number): number {
  const quote = text[start]!;
  let i = start + 1;
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2;
      continue;
    }
    if (text[i] === quote) return i + 1;
    i += 1;
  }
  return text.length;
}

function scanRegexLiteral(text: string, start: number): number {
  let i = start + 1;
  let inClass = false;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '\\') {
      i += 2;
      continue;
    }
    if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) {
      i += 1;
      while (i < text.length && /[a-z]/i.test(text[i]!)) i += 1;
      return i;
    }
    i += 1;
  }
  return text.length;
}

function splitIfArgs(text: string): string[] | null {
  const args: string[] = [];
  let start = 0;
  let depth = 0;
  let prev = '';
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "'" || ch === '"' || ch === '`') {
      i = scanQuoted(text, i);
      prev = 'v';
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      i = end < 0 ? text.length : end + 2;
      prev = ' ';
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      const end = text.indexOf('\n', i + 2);
      i = end < 0 ? text.length : end;
      continue;
    }
    if (ch === '/' && isRegexStart(prev)) {
      i = scanRegexLiteral(text, i);
      prev = 'v';
      continue;
    }
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
    else if (ch === ',' && depth === 0) {
      args.push(text.slice(start, i));
      start = i + 1;
      prev = ',';
      i += 1;
      continue;
    }
    if (!/\s/.test(ch)) prev = ch;
    i += 1;
  }
  args.push(text.slice(start));
  return args;
}

/** Bases 的 if(...) 必须惰性求值：改写成三元表达式，避免未选中的分支提前抛错。 */
function rewriteIfExpressions(expr: string): string {
  let out = '';
  let i = 0;
  let prev = '';
  const n = expr.length;
  while (i < n) {
    const ch = expr[i]!;
    if (ch === "'" || ch === '"' || ch === '`') {
      const end = scanQuoted(expr, i);
      out += expr.slice(i, end);
      i = end;
      prev = 'v';
      continue;
    }
    if (ch === '/' && expr[i + 1] === '*') {
      const end = expr.indexOf('*/', i + 2);
      const stop = end < 0 ? n : end + 2;
      out += expr.slice(i, stop);
      i = stop;
      prev = ' ';
      continue;
    }
    if (ch === '/' && expr[i + 1] === '/') {
      const end = expr.indexOf('\n', i + 2);
      const stop = end < 0 ? n : end;
      out += expr.slice(i, stop);
      i = stop;
      continue;
    }
    if (ch === '/' && isRegexStart(prev)) {
      const end = scanRegexLiteral(expr, i);
      out += expr.slice(i, end);
      i = end;
      prev = 'v';
      continue;
    }
    if (isIdentStart(ch)) {
      const start = i;
      i += 1;
      while (i < n && isIdentPart(expr[i]!)) i += 1;
      const ident = expr.slice(start, i);
      if (ident === 'if' && prev !== '.') {
        let j = i;
        while (j < n && /\s/.test(expr[j]!)) j += 1;
        if (expr[j] === '(') {
          const open = j;
          let depth = 1;
          j += 1;
          let innerPrev = '(';
          while (j < n && depth > 0) {
            const c = expr[j]!;
            if (c === "'" || c === '"' || c === '`') {
              j = scanQuoted(expr, j);
              innerPrev = 'v';
              continue;
            }
            if (c === '/' && expr[j + 1] === '*') {
              const end = expr.indexOf('*/', j + 2);
              j = end < 0 ? n : end + 2;
              continue;
            }
            if (c === '/' && expr[j + 1] === '/') {
              const end = expr.indexOf('\n', j + 2);
              j = end < 0 ? n : end;
              continue;
            }
            if (c === '/' && isRegexStart(innerPrev)) {
              j = scanRegexLiteral(expr, j);
              innerPrev = 'v';
              continue;
            }
            if (c === '(') depth += 1;
            else if (c === ')') {
              depth -= 1;
              if (depth === 0) break;
            }
            if (!/\s/.test(c)) innerPrev = c;
            j += 1;
          }
          if (depth === 0) {
            const content = expr.slice(open + 1, j);
            const args = splitIfArgs(content);
            if (args && (args.length === 2 || args.length === 3)) {
              const cond = rewriteIfExpressions(args[0]!);
              const whenTrue = rewriteIfExpressions(args[1]!);
              const whenFalse = args[2] !== undefined ? rewriteIfExpressions(args[2]) : 'undefined';
              out += `((${cond}) ? (${whenTrue}) : (${whenFalse}))`;
              i = j + 1;
              prev = 'v';
              continue;
            }
          }
        }
      }
      out += ident;
      prev = 'v';
      continue;
    }
    out += ch;
    if (!/\s/.test(ch)) prev = ch;
    i += 1;
  }
  return out;
}

function compileExpression(expr: string): CompiledExpr {
  const rewritten = rewriteExpression(rewriteIfExpressions(expr));
  const cached = compiledExprCache.get(rewritten);
  if (cached) return cached;
  /* 已确认的安全取舍：.base 表达式用 new Function 在插件上下文求值（见 docs/adr/0001）。 */
  const fn = new Function('__scope', `with (__scope) { return (${rewritten}); }`) as CompiledExpr;
  compiledExprCache.set(rewritten, fn);
  return fn;
}

function makeWithScope(target: Record<string, unknown>): unknown {
  return new Proxy(target, {
    has(_t, key): boolean {
      return typeof key === 'string';
    },
    get(t, key): unknown {
      if (key === Symbol.unscopables) return undefined;
      if (typeof key !== 'string') return undefined;
      return Object.prototype.hasOwnProperty.call(t, key) ? t[key] : undefined;
    },
  });
}

interface EvalContext {
  properties: Record<string, unknown>;
  target: Record<string, unknown>;
  scope: unknown;
}

function makeEvalContext(
  file: BaseVaultFile,
  basePath: string,
  vault: BaseVaultSnapshot,
  formulas: Record<string, string>,
): EvalContext {
  const baseFile =
    vault.files.find((f) => f.path === basePath) ?? { path: basePath, properties: {} };
  const properties = normalizeProperties(file.properties ?? {});
  const baseProperties = normalizeProperties(baseFile.properties ?? {});
  const nowMs = Number.isFinite(vault.now) ? (vault.now as number) : Date.now();
  const target: Record<string, unknown> = {
    ...properties,
    note: properties,
    formula: undefined,
    file: makeFileContext(file),
    __this: { file: makeFileContext({ ...baseFile, properties: baseProperties }) },
    this: { file: makeFileContext({ ...baseFile, properties: baseProperties }) },
    __if(condition: unknown, whenTrue: unknown, whenFalse: unknown): unknown {
      return condition ? whenTrue : whenFalse;
    },
    list(value: unknown): unknown[] {
      if (value === undefined || value === null) return [];
      return Array.isArray(value) ? value : [value];
    },
    date(value: unknown): string {
      return toIsoDateOrEmpty(value);
    },
    now(): string {
      return new Date(nowMs).toISOString();
    },
    today(): string {
      return `${new Date(nowMs).toISOString().slice(0, 10)}T00:00:00.000Z`;
    },
    number(value: unknown): number {
      if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
      if (typeof value === 'boolean') return value ? 1 : 0;
      if (value === null || value === undefined || value === '') return 0;
      const n = Number(value);
      return Number.isFinite(n) ? n : 0;
    },
    __date(value: unknown): string {
      return toIsoDateOrEmpty(value);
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
  let scope!: unknown;
  const formulaCache = new Map<string, unknown>();
  const evaluating = new Set<string>();
  const formulaProxy = new Proxy(Object.create(null) as Record<string, unknown>, {
    get(_t, prop): unknown {
      if (typeof prop !== 'string') return undefined;
      if (!hasOwn(formulas, prop)) {
        throw new BasesEvalError('formula', `unknown formula: ${prop}`, undefined, `formula.${prop}`);
      }
      if (formulaCache.has(prop)) return formulaCache.get(prop);
      if (evaluating.has(prop)) {
        throw new BasesEvalError(
          'formula',
          `circular formula: ${prop}`,
          formulas[prop],
          `formula.${prop}`,
        );
      }
      evaluating.add(prop);
      try {
        const expr = formulas[prop]!;
        let value: unknown;
        try {
          value = evaluateExpression(expr, scope);
        } catch (error) {
          if (error instanceof BasesEvalError) throw error;
          throw new BasesEvalError(
            'formula',
            `formula.${prop}: ${messageOf(error)}`,
            expr,
            `formula.${prop}`,
          );
        }
        formulaCache.set(prop, value);
        return value;
      } finally {
        evaluating.delete(prop);
      }
    },
  });
  target.formula = formulaProxy;
  scope = makeWithScope(target);
  return { properties, target, scope };
}

function readSortValue(ctx: EvalContext, property: string): unknown {
  if (property.startsWith('file.')) {
    return (ctx.target.file as Record<string, unknown>)[property.slice('file.'.length)];
  }
  if (property.startsWith('formula.')) {
    const formula = ctx.target.formula as Record<string, unknown>;
    return formula[property.slice('formula.'.length)];
  }
  if (property.startsWith('note.')) {
    return ctx.properties[property.slice('note.'.length)];
  }
  if (hasOwn(ctx.properties, property)) return ctx.properties[property];
  return undefined;
}

function compareNonNull(a: unknown, b: unknown): number {
  if (typeof a === 'number' && typeof b === 'number') {
    return a === b ? 0 : a < b ? -1 : 1;
  }
  if (typeof a === 'boolean' && typeof b === 'boolean') {
    return Number(a) - Number(b);
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    const sa = Array.isArray(a) ? a.map(String).join(' ') : String(a);
    const sb = Array.isArray(b) ? b.map(String).join(' ') : String(b);
    return sa === sb ? 0 : sa < sb ? -1 : 1;
  }
  if (typeof a === 'string' && typeof b === 'string') {
    return a === b ? 0 : a < b ? -1 : 1;
  }
  if (typeof a === 'number' && typeof b === 'string' && b.trim() !== '' && !Number.isNaN(Number(b))) {
    const nb = Number(b);
    return a === nb ? 0 : a < nb ? -1 : 1;
  }
  if (typeof a === 'string' && typeof b === 'number' && a.trim() !== '' && !Number.isNaN(Number(a))) {
    const na = Number(a);
    return na === b ? 0 : na < b ? -1 : 1;
  }
  const sa = String(a);
  const sb = String(b);
  return sa === sb ? 0 : sa < sb ? -1 : 1;
}

function isMissing(value: unknown): boolean {
  return value === undefined || value === null;
}

interface SortSpec {
  property: string;
  direction: 'ASC' | 'DESC';
}

function parseSort(view: Record<string, unknown>): SortSpec[] {
  if (view.sort === undefined) return [];
  if (!Array.isArray(view.sort)) throw new Error('view.sort must be an array');
  const specs: SortSpec[] = [];
  for (const item of view.sort) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('sort item must be a mapping');
    }
    const rec = item as Record<string, unknown>;
    if (typeof rec.property !== 'string' || !rec.property.trim()) {
      throw new Error('sort item.property must be a non-empty string');
    }
    const rawDir = rec.direction === undefined ? 'ASC' : String(rec.direction).toUpperCase();
    if (rawDir !== 'ASC' && rawDir !== 'DESC') {
      throw new Error(`unsupported sort direction: ${String(rec.direction)}`);
    }
    specs.push({ property: rec.property, direction: rawDir });
  }
  return specs;
}

function parseLimit(view: Record<string, unknown>): number | null {
  if (view.limit === undefined) return null;
  if (typeof view.limit !== 'number' || !Number.isFinite(view.limit) || view.limit < 0) {
    throw new Error('view.limit must be a non-negative number');
  }
  return Math.floor(view.limit);
}

function isMarkdownPath(path: string): boolean {
  return path.toLowerCase().endsWith('.md');
}

export function resolveBaseBook(input: ResolveBaseInput): BaseResolveResult {
  installPrototypeHelpers();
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
  let sortSpecs: SortSpec[];
  let limit: number | null;
  let formulas: Record<string, string> = {};
  try {
    topFilter = normalizeFilter(root.filters);
    viewFilter = normalizeFilter(view.filters);
    sortSpecs = parseSort(view);
    limit = parseLimit(view);
    if (root.formulas !== undefined) {
      if (!root.formulas || typeof root.formulas !== 'object' || Array.isArray(root.formulas)) {
        throw new Error('formulas must be a mapping');
      }
      const rawFormulas = root.formulas as Record<string, unknown>;
      const parsed: Record<string, string> = {};
      for (const [name, value] of Object.entries(rawFormulas)) {
        if (typeof value !== 'string') throw new Error(`formula "${name}" must be a string`);
        parsed[name] = value;
      }
      formulas = parsed;
    }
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

  const evalContexts = new Map<string, EvalContext>();
  const matched: Array<{ file: BaseVaultFile; ctx: EvalContext; order: number }> = [];
  for (const file of markdownFiles) {
    const ctx = makeEvalContext(file, input.basePath, input.vault, formulas);
    evalContexts.set(file.path, ctx);
    if (topFilter) {
      const res = evalFilter(topFilter, ctx.scope);
      if (!res.ok) return res;
      if (!res.value) continue;
    }
    if (viewFilter) {
      const res = evalFilter(viewFilter, ctx.scope);
      if (!res.ok) return res;
      if (!res.value) continue;
    }
    matched.push({ file, ctx, order: matched.length });
  }

  const decorated: Array<{ path: string; keys: unknown[]; order: number }> = [];
  for (const entry of matched) {
    const keys: unknown[] = [];
    for (const spec of sortSpecs) {
      try {
        keys.push(readSortValue(entry.ctx, spec.property));
      } catch (error) {
        if (error instanceof BasesEvalError) {
          return {
            ok: false,
            error: {
              stage: error.stage,
              message: error.message,
              ...(error.expression ? { expression: error.expression } : {}),
              ...(error.property ? { property: error.property } : {}),
            },
          };
        }
        return {
          ok: false,
          error: {
            stage: 'sort',
            message: messageOf(error),
            property: spec.property,
          },
        };
      }
    }
    decorated.push({ path: entry.file.path, keys, order: entry.order });
  }

  if (sortSpecs.length) {
    decorated.sort((a, b) => {
      for (let i = 0; i < sortSpecs.length; i += 1) {
        const spec = sortSpecs[i]!;
        const av = a.keys[i];
        const bv = b.keys[i];
        const aMissing = isMissing(av);
        const bMissing = isMissing(bv);
        if (aMissing || bMissing) {
          if (aMissing && bMissing) continue;
          return aMissing ? 1 : -1;
        }
        let cmp = compareNonNull(av, bv);
        if (spec.direction === 'DESC') cmp = -cmp;
        if (cmp !== 0) return cmp;
      }
      return a.order - b.order;
    });
  }

  const limited = limit === null ? decorated : decorated.slice(0, limit);
  return {
    ok: true,
    chapters: limited.map((entry) => ({
      path: entry.path,
      title: titleFromPath(entry.path),
    })),
  };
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
