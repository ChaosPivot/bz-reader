/* ============================================================
 * bz-reader · PDF 双指捏合（engine/pdf/touch-zoom.ts）
 *
 * 触点距离与目标缩放比例抽成纯函数：PdfView 只负责收 touch 事件、
 * 预览 transform 和松手提交正式缩放。上下限与按钮缩放保持 0.2–8 倍。
 * ============================================================ */

export const PINCH_MIN_SCALE = 0.2;
export const PINCH_MAX_SCALE = 8;

export interface TouchPoint {
  x: number;
  y: number;
}

/** 两指触点距离；不足两点返回 0 */
export function touchDistance(touches: ReadonlyArray<TouchPoint>): number {
  const a = touches[0];
  const b = touches[1];
  if (!a || !b) return 0;
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** 起始缩放 × (当前距离 / 起始距离)，钳到 0.2–8；距离无效时返回起始缩放 */
export function pinchTargetScale(startScale: number, startDistance: number, distance: number): number {
  if (!(startDistance > 0) || !(distance > 0)) return startScale;
  const next = startScale * (distance / startDistance);
  if (!Number.isFinite(next)) return startScale;
  return Math.min(PINCH_MAX_SCALE, Math.max(PINCH_MIN_SCALE, next));
}