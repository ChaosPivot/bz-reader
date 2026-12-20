/* ============================================================
 * bz-reader · PDF 点按翻页闸门（engine/pdf/tap-turn.ts）
 *
 * PDF 正文上还有划词、框选、批注、反链、页内链接和双指手势。点按翻页
 * 只在「干净的一次短按」上生效：抑制窗口内、有选区、按下时已有选区、
 * 长按、拖动、多指/捏合，任一条命中都不翻。
 * ============================================================ */

export const PDF_TAP_MOVE_PX = 12;
export const PDF_TAP_LONG_PRESS_MS = 500;

export interface PdfTapGesture {
  startedAt: number;
  x: number;
  y: number;
  moved: boolean;
  multi: boolean;
  hadSelection: boolean;
}

export interface PdfTapCheck {
  now: number;
  clientX: number;
  clientY: number;
  suppressUntil: number;
  liveSelection: boolean;
}

export function pdfTapAllowed(gesture: PdfTapGesture | null, check: PdfTapCheck): boolean {
  if (check.now < check.suppressUntil) return false;
  if (check.liveSelection) return false;
  /* 程序化 click / 无障碍点击没有 pointerdown 记录：交给上层开关判断 */
  if (!gesture) return true;
  if (check.now - gesture.startedAt > PDF_TAP_LONG_PRESS_MS) return false;
  if (gesture.moved || gesture.multi || gesture.hadSelection) return false;
  if (Math.hypot(check.clientX - gesture.x, check.clientY - gesture.y) > PDF_TAP_MOVE_PX) return false;
  return true;
}