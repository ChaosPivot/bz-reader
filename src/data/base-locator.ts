/* ============================================================
 * bz-reader · base 书定位串（data/base-locator.ts）
 *
 * base 书的标注/搜索用「笔记路径 + 引用文字 + 前后上下文」定位，
 * 进度/书签用「笔记路径 + 笔记内比例」。这里只做编解码与查找，纯函数。
 * ============================================================ */

export interface BaseQuoteLocator {
  v: 1;
  path: string;
  quote: string;
  prefix: string;
  suffix: string;
}

export interface BasePosLocator {
  v: 1;
  path: string;
  ratio: number;
}

const QUOTE_PREFIX = 'baseloc:';
const POS_PREFIX = 'basepos:';

function safeDecode(value: string): unknown {
  try {
    return JSON.parse(decodeURIComponent(value));
  } catch {
    return null;
  }
}

export function encodeBaseQuoteLocator(locator: BaseQuoteLocator): string {
  return `${QUOTE_PREFIX}${encodeURIComponent(JSON.stringify(locator))}`;
}

export function decodeBaseQuoteLocator(value: string): BaseQuoteLocator | null {
  if (!value.startsWith(QUOTE_PREFIX)) return null;
  const raw = safeDecode(value.slice(QUOTE_PREFIX.length));
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (
    rec.v !== 1 ||
    typeof rec.path !== 'string' ||
    typeof rec.quote !== 'string' ||
    typeof rec.prefix !== 'string' ||
    typeof rec.suffix !== 'string'
  ) {
    return null;
  }
  return {
    v: 1,
    path: rec.path,
    quote: rec.quote,
    prefix: rec.prefix,
    suffix: rec.suffix,
  };
}

export function encodeBasePosLocator(locator: BasePosLocator): string {
  return `${POS_PREFIX}${encodeURIComponent(JSON.stringify(locator))}`;
}

export function decodeBasePosLocator(value: string): BasePosLocator | null {
  if (!value.startsWith(POS_PREFIX)) return null;
  const raw = safeDecode(value.slice(POS_PREFIX.length));
  if (!raw || typeof raw !== 'object') return null;
  const rec = raw as Record<string, unknown>;
  if (rec.v !== 1 || typeof rec.path !== 'string' || typeof rec.ratio !== 'number') return null;
  if (!Number.isFinite(rec.ratio)) return null;
  return { v: 1, path: rec.path, ratio: Math.min(1, Math.max(0, rec.ratio)) };
}

function commonSuffix(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n += 1;
  return n;
}

function commonPrefix(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1;
  return n;
}

/** 在正文文本的 [start,end) 处生成带 ±30 字上下文的引用定位。 */
export function makeQuoteLocator(
  path: string,
  text: string,
  start: number,
  end: number,
  quote = text.slice(start, end),
): BaseQuoteLocator {
  return {
    v: 1,
    path,
    quote,
    prefix: text.slice(Math.max(0, start - 30), start),
    suffix: text.slice(end, end + 30),
  };
}

/** 在正文里按文字+上下文重新定位引用；找不到返回 null。 */
export function locateQuote(
  text: string,
  locator: BaseQuoteLocator,
): { start: number; end: number } | null {
  if (!locator.quote) return null;
  let from = 0;
  let best: { start: number; end: number } | null = null;
  let bestScore = -1;
  while (from <= text.length) {
    const index = text.indexOf(locator.quote, from);
    if (index < 0) break;
    const end = index + locator.quote.length;
    const before = text.slice(Math.max(0, index - locator.prefix.length), index);
    const after = text.slice(end, end + locator.suffix.length);
    const score = commonSuffix(before, locator.prefix) + commonPrefix(after, locator.suffix);
    if (score > bestScore) {
      bestScore = score;
      best = { start: index, end };
    }
    from = index + Math.max(1, locator.quote.length);
  }
  return best;
}
