/** PDF 双指捏合缩放：触点距离与目标比例 */
import { describe, it, expect } from 'vitest';
import { touchDistance, pinchTargetScale, PINCH_MIN_SCALE, PINCH_MAX_SCALE } from '../src/engine/pdf/touch-zoom';

describe('PDF 双指捏合', () => {
  it('两点距离按欧氏距离算', () => {
    expect(touchDistance([{ x: 0, y: 0 }, { x: 3, y: 4 }])).toBe(5);
    expect(touchDistance([{ x: 10, y: 10 }])).toBe(0);
  });

  it('双指张开按比例放大、捏合按比例缩小', () => {
    expect(pinchTargetScale(1, 100, 150)).toBeCloseTo(1.5);
    expect(pinchTargetScale(1.2, 100, 70)).toBeCloseTo(0.84);
    expect(pinchTargetScale(1, 0, 100)).toBe(1);
  });

  it('超出 0.2–8 倍时钳制', () => {
    expect(pinchTargetScale(1, 10, 100)).toBe(PINCH_MAX_SCALE);
    expect(pinchTargetScale(1, 1000, 1)).toBe(PINCH_MIN_SCALE);
  });
});