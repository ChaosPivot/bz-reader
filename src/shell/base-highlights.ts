/**
 * base 书原生高亮派生列表（shell/base-highlights.ts）
 *
 * 阅读视图从 base 引擎接到当前目录笔记里的 `==...==` 派生条目后写入这里；
 * 侧栏按当前 bookId 读取，只展示当前 base 目录命中的笔记。
 */
import type { BaseNativeHighlightItem } from '../data/base-highlight';

const entries = new Map<string, readonly BaseNativeHighlightItem[]>();

export function setBaseHighlights(bookId: string, list: readonly BaseNativeHighlightItem[]): void {
  if (!bookId) return;
  entries.set(bookId, list.slice());
}

export function getBaseHighlights(bookId: string): readonly BaseNativeHighlightItem[] {
  if (!bookId) return [];
  return entries.get(bookId) ?? [];
}

export function clearBaseHighlights(bookId: string): void {
  entries.delete(bookId);
}
