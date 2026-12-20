/** PDF 点按翻页闸门：划词、长按、拖动、多指、点击抑制窗口都要让路 */
import { describe, it, expect } from 'vitest';
import { pdfTapAllowed, type PdfTapGesture } from '../src/engine/pdf/tap-turn';

function gesture(over: Partial<PdfTapGesture> = {}): PdfTapGesture {
  return { startedAt: 1000, x: 100, y: 200, moved: false, multi: false, hadSelection: false, ...over };
}

const base = { now: 1100, clientX: 102, clientY: 201, suppressUntil: 0, liveSelection: false };

describe('PDF 点按翻页闸门', () => {
  it('普通短按可以翻页', () => {
    expect(pdfTapAllowed(gesture(), base)).toBe(true);
  });

  it('没有按下记录的程序化 click 也允许（交给上层开关判断）', () => {
    expect(pdfTapAllowed(null, base)).toBe(true);
  });

  it('抑制窗口内不翻', () => {
    expect(pdfTapAllowed(gesture(), { ...base, suppressUntil: 1200 })).toBe(false);
  });

  it('当前还有选区 / 按下时已有选区都不翻', () => {
    expect(pdfTapAllowed(gesture(), { ...base, liveSelection: true })).toBe(false);
    expect(pdfTapAllowed(gesture({ hadSelection: true }), base)).toBe(false);
  });

  it('长按超过 500ms 抬手不翻', () => {
    expect(pdfTapAllowed(gesture(), { ...base, now: 1600 })).toBe(false);
    expect(pdfTapAllowed(gesture(), { ...base, now: 1490 })).toBe(true);
  });

  it('移动超过 12px 不翻', () => {
    expect(pdfTapAllowed(gesture(), { ...base, clientX: 130 })).toBe(false);
    expect(pdfTapAllowed(gesture({ moved: true }), base)).toBe(false);
  });

  it('多指 / 捏合后不翻', () => {
    expect(pdfTapAllowed(gesture({ multi: true }), base)).toBe(false);
  });
});