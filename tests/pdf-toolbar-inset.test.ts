/** PDF 底部缩放/页码浮条：按阅读区底边与可见底栏的实际重叠算抬升量 */
import { describe, it, expect } from 'vitest';
import { pdfToolbarBottom } from '../src/engine/pdf/toolbar-inset';

describe('PDF 浮条底部偏移', () => {
  it('无底栏时只留小间距', () => {
    expect(pdfToolbarBottom(844, [], 8)).toBe(8);
  });

  it('阅读区已停在导航上方时不重复叠加导航高度', () => {
    /* 旧布局：PDF 根底边 = 导航顶边 760，两者不重叠 */
    expect(pdfToolbarBottom(760, [{ top: 760, bottom: 812 }], 8)).toBe(8);
  });

  it('悬浮导航压在阅读区上时只让出可见导航高度加小间距', () => {
    /* 新悬浮导航：阅读区铺到 873，可见导航顶边 822 */
    expect(pdfToolbarBottom(873, [{ top: 822, bottom: 874 }], 8)).toBe(59);
  });

  it('忽略画在顶部的状态栏，只认下半区底栏', () => {
    expect(
      pdfToolbarBottom(
        873,
        [
          { top: 8, bottom: 32 },
          { top: 822, bottom: 874 },
        ],
        8,
      ),
    ).toBe(59);
  });

  it('隐藏（高度为 0）的栏不参与计算', () => {
    expect(pdfToolbarBottom(873, [{ top: 0, bottom: 0 }], 8)).toBe(8);
  });
});