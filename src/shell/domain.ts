/* ============================================================
 * bz-reader · 壳层领域查询（shell/domain.ts）
 *
 * 渲染层不该认识 ReaderBook 的嵌套形状（notes.highlights[i].chapterTitle…），
 * 更不该在模板里到处写 `?.`。这里把「一本书的标注」拍平成行，
 * 顺带补上跨书视图需要的书名、色值、章节名。
 *
 * 只读：不写 store，不改数据。写操作一律走 data/notes.ts 的纯函数。
 * ============================================================ */
import type { Bookmark, Highlight, KbLink, ReaderBook } from '../data/schema';
import type { BaseNativeHighlightItem } from '../data/base-highlight';
import { encodeBaseQuoteLocator } from '../data/base-locator';
import { HIGHLIGHT_COLORS, colorCss, colorLabel } from '../data/notes';
import { ideaTagMatches, parseIdeaTags, collectIdeaTags, type IdeaTagStat } from '../data/idea-tags';
import { compareMarkText, type MarkSort } from '../data/mark-order';
import { NO_SHELF } from '../data/shelves';
import { getState } from './state';

export interface MarkRow {
  id: string;
  bookId: string;
  bookTitle: string;
  bookAuthor: string;
  text: string;
  comment: string;
  /** 想法正文里解析出来的标签（`#父/子` 原样保留），笔记页据此出标签与筛选 */
  tags?: string[];
  /** 知识盒双链（名词 / 段落各最多一条）：卡片与侧栏据此出可点标签 */
  kb?: KbLink[];
  /** 颜色名（amber / vermilion / green / blue） */
  color: string;
  colorLabel: string;
  /** 该颜色的具体色值，直接给 CSS 变量 --c 用 */
  css: string;
  chapterTitle: string;
  chapterIndex: number;
  createdAt: number;
  cfiRange: string;
  /** base 书原生 == 派生条目（不是 BookNotes.highlights） */
  native?: boolean;
  nativeTarget?: { path: string; sourceStart: number; sourceEnd: number };
}

export interface BmkRow {
  id: string;
  bookId: string;
  bookTitle: string;
  label: string;
  chapterTitle: string;
  percent: number;
  createdAt: number;
  cfi: string;
}

const NO_CHAPTER = '未命名章节';

export function penLabel(color?: string): string {
  return colorLabel(color);
}

export function penCss(color?: string): string {
  return colorCss(color);
}

function displayTitle(book: ReaderBook): string {
  return book.meta.title || '未命名';
}

function displayAuthor(book: ReaderBook): string {
  return book.meta.author || '佚名';
}

export function markRow(book: ReaderBook, h: Highlight): MarkRow {
  return {
    id: h.id,
    bookId: book.id,
    bookTitle: displayTitle(book),
    bookAuthor: displayAuthor(book),
    text: h.text,
    comment: h.comment?.trim() || '',
    tags: parseIdeaTags(h.comment),
    kb: h.kb?.length ? h.kb : undefined,
    color: h.color || HIGHLIGHT_COLORS[0].value,
    colorLabel: penLabel(h.color),
    css: penCss(h.color),
    chapterTitle: h.chapterTitle?.trim() || NO_CHAPTER,
    chapterIndex: h.chapterIndex ?? 0,
    createdAt: h.createdAt || 0,
    cfiRange: h.cfiRange || '',
  };
}

/**
 * 一本书的标注，按章节再按章内先后排好。
 *
 * 章内那一步有两档（2026-11-26）：默认按添加时间（升级前的行为），
 * 用户切「按原文」时改按书里出现的位置——同章里先划后划不再打乱
 * 原文顺序。
 */
export function marksOf(book: ReaderBook, sort: MarkSort = 'time'): MarkRow[] {
  const list = book.notes?.highlights ?? [];
  return [...list]
    .sort((a, b) => {
      const ca = a.chapterIndex ?? 0;
      const cb = b.chapterIndex ?? 0;
      if (ca !== cb) return ca - cb;
      if (sort === 'text') return compareMarkText(a, b);
      return (a.createdAt || 0) - (b.createdAt || 0);
    })
    .map((h) => markRow(book, h));
}

/** base 书原生 == 高亮行：每个 == 段一条，按目录章节 + 源码位置顺序，不读旧 BookNotes。 */
export function nativeMarksOf(
  book: ReaderBook,
  entries: readonly BaseNativeHighlightItem[],
): MarkRow[] {
  const defaultColor = HIGHLIGHT_COLORS[0]!.value;
  return entries.map((h) => {
    const color = h.color ?? defaultColor;
    return {
      id: `${h.path}:${h.sourceStart}:${h.sourceEnd}`,
      bookId: book.id,
      bookTitle: displayTitle(book),
      bookAuthor: displayAuthor(book),
      text: h.text,
      comment: '',
      color,
      colorLabel: penLabel(color),
      css: penCss(color),
      chapterTitle: h.chapterTitle?.trim() || NO_CHAPTER,
      chapterIndex: h.chapterIndex ?? 0,
      createdAt: h.order,
      cfiRange: encodeBaseQuoteLocator({
        v: 1,
        path: h.path,
        quote: h.text,
        prefix: h.prefix,
        suffix: h.suffix,
      }),
      native: true,
      nativeTarget: { path: h.path, sourceStart: h.sourceStart, sourceEnd: h.sourceEnd },
    };
  });
}

/** 全库标注，时间倒序（笔记页默认的「最近写过」） */
export function allMarks(books: ReaderBook[]): MarkRow[] {
  const out: MarkRow[] = [];
  for (const b of books) {
    for (const h of b.notes?.highlights ?? []) out.push(markRow(b, h));
  }
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

/**
 * 跨书想法标签统计（2026-12-07，fb-20261127-qqg-06）。
 *
 * 渲染层不该自己伸进 `notes.highlights[i].comment` 的嵌套形状——笔记页与
 * 想法输入框的补全都用这一份，标签口径只有一处。
 */
export function ideaTagStats(books: readonly ReaderBook[]): IdeaTagStat[] {
  return collectIdeaTags(books.flatMap((b) => (b.notes?.highlights ?? []).map((h) => h.comment)));
}

export function bmkRow(book: ReaderBook, k: Bookmark): BmkRow {
  return {
    id: k.id,
    bookId: book.id,
    bookTitle: book.meta.title || '未命名',
    label: k.label?.trim() || k.chapterTitle?.trim() || '书签',
    chapterTitle: k.chapterTitle?.trim() || NO_CHAPTER,
    percent: Math.round((k.percent || 0) * 100),
    createdAt: k.createdAt || 0,
    cfi: k.cfi || '',
  };
}

/** 一本书的书签：按书中先后（与侧栏时间线一致） */
export function bmksOf(book: ReaderBook): BmkRow[] {
  return [...(book.notes?.bookmarks ?? [])]
    .sort((a, b) => (a.percent || 0) - (b.percent || 0))
    .map((k) => bmkRow(book, k));
}

export function allBmks(books: ReaderBook[]): BmkRow[] {
  const out: BmkRow[] = [];
  for (const b of books) for (const k of b.notes?.bookmarks ?? []) out.push(bmkRow(b, k));
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

/* ─────────── 分组与筛选 ─────────── */

export interface BookGroup<T> {
  bookId: string;
  bookTitle: string;
  items: T[];
}

/** 按书分组，保持输入顺序（调用方已经按想要的优先级排过） */
export function groupByBook<T extends { bookId: string; bookTitle: string }>(rows: T[]): Array<BookGroup<T>> {
  const order: string[] = [];
  const at = new Map<string, BookGroup<T>>();
  for (const r of rows) {
    let g = at.get(r.bookId);
    if (!g) {
      g = { bookId: r.bookId, bookTitle: r.bookTitle, items: [] };
      at.set(r.bookId, g);
      order.push(r.bookId);
    }
    g.items.push(r);
  }
  return order.map((id) => at.get(id)!);
}

/** 按章分组，用于侧栏划线页 */
export function groupByChapter(rows: MarkRow[]): Array<{ title: string; items: MarkRow[] }> {
  const order: string[] = [];
  const at = new Map<string, MarkRow[]>();
  for (const m of rows) {
    if (!at.has(m.chapterTitle)) {
      at.set(m.chapterTitle, []);
      order.push(m.chapterTitle);
    }
    at.get(m.chapterTitle)!.push(m);
  }
  return order.map((t) => ({ title: t, items: at.get(t)! }));
}

/**
 * 笔记页的筛选。`filter` 的取值：
 *   all      全部
 *   comment  有想法
 *   amber/vermilion/green/blue  按笔色
 *
 * `tag` 是第四道条件（2026-12-07，fb-20261127-qqg-06）：非空时只留想法里
 * 带这个标签的标注，父标签连带所有子标签。四个条件之间都是「与」。
 */
export function filterMarks(rows: MarkRow[], filter: string, kw: string, tag = ''): MarkRow[] {
  const q = kw.trim().toLowerCase();
  return rows.filter((m) => {
    if (filter === 'comment' && !m.comment) return false;
    if (filter !== 'all' && filter !== 'comment' && m.color !== filter) return false;
    if (tag && !ideaTagMatches(m.tags, tag)) return false;
    if (!q) return true;
    return (m.text + m.comment + m.bookTitle).toLowerCase().includes(q);
  });
}

/* ─────────── 统计口径 ─────────── */

/** 今日阅读秒数（本地时区）——热力图与 KPI 用同一份口径 */
export function fmtMinutes(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)} 秒`;
  const m = Math.round(seconds / 60);
  if (m < 60) return `${m} 分钟`;
  const h = m / 60;
  return h >= 10 ? `${Math.round(h)} 小时` : `${h.toFixed(1)} 小时`;
}

/** 相对时间：今天 / 昨天 / 10月26日 */
export function fmtWhen(ts: number, now = Date.now()): string {
  if (!ts) return '—';
  const d = new Date(ts);
  const n = new Date(now);
  if (d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate()) return '今天';
  const y = new Date(now - 86_400_000);
  if (d.getFullYear() === y.getFullYear() && d.getMonth() === y.getMonth() && d.getDate() === y.getDate()) return '昨天';
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/**
 * 书架集合：只认用户在 bz Reader 里手动指定的分类（业务数据里的 `book.shelf`，
 * 经 hydrateLibrary 进壳层）（2026-11-18 用户拍板）。
 *
 * 不再回退 EPUB 自带的 subjects——那是书自带题材，不是用户的选择。回退会让
 * 「改/删分类」连带改到只是题材同名的书（明明没归过类，却被改名 / 清空）。
 * 没指定就是「未分类」；空串也是「未分类」（用户明确移出过分类）。
 */
export function shelfOf(book: ReaderBook): string {
  const own = getState().shelves[book.id];
  /* 有这条索引就以它为准，哪怕是空串——空串是「用户明确归到未分类」。 */
  return own !== undefined ? own || NO_SHELF : NO_SHELF;
}

/**
 * 一本书的完整分类归属（2026-11-18 多分类）。
 *
 * 优先读业务数据缓存里的完整数组；hydrateLibrary 之前（缓存未建）回退到
 * 主分类。只认手动指定，同样不回退书自带的 subjects（2026-11-18 拍板）。
 * 返回空数组表示「未分类」。
 */
export function shelvesOf(book: ReaderBook): string[] {
  const full = getState().bookShelves[book.id];
  if (full !== undefined) return full;
  const own = getState().shelves[book.id];
  return own !== undefined && own ? [own] : [];
}
