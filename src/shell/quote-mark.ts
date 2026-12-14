/* ============================================================
 * bz-reader · 书摘卡「划线」（shell/quote-mark.ts）
 *
 * 2026-12-14（fb-20261214-qqf-01）：书摘卡的「存笔记」改成「划线」。
 * 以前它只往导出目录追加一段 Markdown，笔记页与页签数字都看不到——
 * 功能字面写着「笔记」，数据却不在笔记库里。现在接进划线体系：
 * 同位置已有线就复用，没有就用当前笔落一条。
 *
 * 纯数据函数：只改 `book.notes`，不碰 DOM / 存储；store 的 touch、
 * repaint 由调用方负责，这样判定可以直接测。
 * ============================================================ */
import { DEFAULT_HIGHLIGHT_COLOR, ensureHighlight, isHighlightColor } from '../data/notes';
import type { Highlight, ReaderBook } from '../data/schema';

export interface QuoteMarkSource {
  text: string;
  cfiRange?: string;
  chapterTitle?: string;
}

/** 书摘卡上要不要出现「划线」：已经划过的线不重复给，没有定位串的引文给不了 */
export function canMarkQuote(markId?: string, cfiRange?: string): boolean {
  return !markId && !!String(cfiRange ?? '').trim();
}

/**
 * 把书摘卡上这条引文接进划线体系。
 *
 * 三条边界：
 *   · 同位置已有线就复用（`ensureHighlight`），不改色、不叠第二条；
 *   · 没有定位串就不落线——造一条找不到原文的划线，笔记页点「返回原文」就废了；
 *   · **不写 comment**：写想法是另一颗按钮，划线不该长出「想法」，
 *     否则每日回顾会把它当想法挑出来。
 */
export function markQuoteIn(
  book: ReaderBook,
  src: QuoteMarkSource,
  pen: string,
): { highlight: Highlight; created: boolean } | null {
  const text = String(src.text ?? '').trim();
  const cfiRange = String(src.cfiRange ?? '').trim();
  if (!text || !cfiRange) return null;
  return ensureHighlight(book, {
    text,
    cfiRange,
    chapterTitle: src.chapterTitle,
    color: isHighlightColor(pen) ? pen : DEFAULT_HIGHLIGHT_COLOR,
  });
}
