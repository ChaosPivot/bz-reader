/* ============================================================
 * bz-reader · 漫画翻页手势（engine/manga/gesture.ts）
 *
 * 滚轮翻页与点按开关的判断抽成纯函数，DOM 事件只负责喂数据。
 * 与 EPUB/PDF 的宿主滚轮同一套单位折算和阈值手感，但漫画不用
 * iframe，事件挂在自己的舞台上，所以不共用宿主那份实现。
 * ============================================================ */

import type { FlowMode } from '../../data/prefs';
import { tapDirection } from '../../view/tap-direction';
import { TAP_ZONE_PREV_RATIO } from '../gesture-binding';
import type { MangaDirection } from './layout';
import type { MangaFlow } from './settings';

/**
 * 把滚轮位移折算成像素：deltaMode 1 = 行（Firefox 一格约 3 行 × 32px），
 * 2 = 页。竖向为主取竖向，横向为主取横向（触控板横滑也算翻页）。
 */
export function wheelPixels(deltaY: number, deltaX: number, deltaMode: number): number {
  const unit = deltaMode === 1 ? 32 : deltaMode === 2 ? 800 : 1;
  const dy = deltaY * unit;
  const dx = deltaX * unit;
  return Math.abs(dy) >= Math.abs(dx) ? dy : dx;
}

/**
 * 累计滚轮位移：够阈值才翻一页并清零，不够就留着等下一次。
 * 反向滚动会抵消累计，避免来回蹭两下突然翻页。
 */
export function wheelTurn(
  acc: number,
  delta: number,
  threshold: number,
): { acc: number; dir: 'prev' | 'next' | null } {
  const next = acc + delta;
  if (Math.abs(next) < threshold) return { acc: next, dir: null };
  return { acc: 0, dir: next > 0 ? 'next' : 'prev' };
}

/** 手机上点按永远翻；桌面端只看设置里的「点击翻页」开关（默认关）。 */
export function clickTurns(mobile: boolean, desktopTurn: boolean): boolean {
  return mobile || desktopTurn;
}

export type MangaTapRect = { left: number; top: number; width: number; height: number };

export interface MangaTapInput {
  clientX: number;
  clientY: number;
  rect: MangaTapRect;
  mobile: boolean;
  direction: MangaDirection;
  tapReverse?: boolean;
}

/**
 * 漫画点按翻页方向：与 EPUB / TXT 共用同一套分区与方向规则。
 *
 * 手机按上下（上 40% 上一页），桌面按左右整半区，中间不再失效；
 * RTL 书左右反转走 tapDirection，手动方向翻转作为最后一步。
 */
export function mangaTapDirection(input: MangaTapInput): 'prev' | 'next' | null {
  const { rect } = input;
  if (!(rect.width > 0) || !(rect.height > 0)) return null;
  const side = input.mobile
    ? (input.clientY - rect.top) / rect.height < TAP_ZONE_PREV_RATIO
      ? 'top'
      : 'bottom'
    : input.clientX - rect.left < rect.width / 2
      ? 'left'
      : 'right';
  let dir: 'prev' | 'next' = tapDirection(side, { vertical: false, rtl: input.direction === 'rtl' });
  if (input.tapReverse) dir = dir === 'prev' ? 'next' : 'prev';
  return dir;
}

/** 漫画排版流映射成视图层键盘翻页口径：一屏一页才接管，连续排版等同 scroll */
export function mangaReadingFlow(flow: MangaFlow): FlowMode {
  return flow === 'paged' ? 'paged' : 'scroll';
}

/** 刚翻过一页后的冷却：防止一次滚轮连发被记成好几页。 */
export function turnReady(now: number, lastAt: number, cooldown: number): boolean {
  return now - lastAt >= cooldown;
}
