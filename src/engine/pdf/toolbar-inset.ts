/* ============================================================
 * bz-reader · PDF 浮条底部让位（engine/pdf/toolbar-inset.ts）
 *
 * 以前浮条直接加 `--bzr-bottom-gap`，那是按阅读视图根节点量的导航高度。
 * 但 PDF 自己的根节点底边在旧布局里已经停在导航上方，再叠一次导航高度
 * 就被顶到屏幕中间，还压住识别提示条；新悬浮导航又确实压在阅读区上。
 * 这里只按「PDF 根节点底边和可见底栏顶边到底重叠多少」算，重叠 0 就
 * 只留一小段间距，两种布局都不会多抬。
 * ============================================================ */

export interface BottomBarRect {
  top: number;
  bottom: number;
  height?: number;
}

/** 底部浮条与可见底栏之间留的间距（px） */
export const TOOLBAR_GAP = 8;

/**
 * 浮条距 PDF 根节点底边多少 px。
 *
 * 只认位于下半区的栏（顶部状态栏之类的直接忽略），隐藏的栏（高度 0）不算。
 */
export function pdfToolbarBottom(
  viewBottom: number,
  bars: ReadonlyArray<BottomBarRect>,
  gap = TOOLBAR_GAP,
): number {
  let overlap = 0;
  for (const bar of bars) {
    const height = bar.height ?? bar.bottom - bar.top;
    if (!(height > 0)) continue;
    if (!Number.isFinite(bar.top) || !Number.isFinite(viewBottom)) continue;
    if (bar.top < viewBottom / 2) continue;
    overlap = Math.max(overlap, Math.max(0, viewBottom - bar.top));
  }
  return Math.round(overlap + gap);
}