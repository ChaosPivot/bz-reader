/**
 * base 书原生高亮派生列表（shell/base-highlights.ts）
 *
 * 阅读视图从 base 引擎接到当前目录笔记里的 `==...==` 派生条目后写入这里；
 * 侧栏按当前 bookId 读取，只展示当前 base 目录命中的笔记。
 */
import type { BaseNativeHighlightItem } from '../data/base-highlight';
import { t } from '../i18n';
import { esc } from './render/html';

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

export interface NativeHighlightBarTarget {
  path: string;
  sourceStart: number;
  sourceEnd: number;
  text: string;
}

/** 点击正文原生高亮后的简化工具条：只保留复制文字/删除高亮两颗。 */
export function nativeHighlightBarHtml(target: NativeHighlightBarTarget): string {
  return `<div class="bzs-tb" role="toolbar"><button type="button" class="bzs-sbtn" data-act="basehlcopy" data-text="${esc(
    target.text,
  )}">${esc(t('base.highlight.copy'))}</button><button type="button" class="bzs-sbtn danger" data-act="basehldel" data-path="${esc(
    target.path,
  )}" data-start="${target.sourceStart}" data-end="${target.sourceEnd}">${esc(t('base.highlight.delete'))}</button></div>`;
}
