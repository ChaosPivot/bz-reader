import { describe, expect, it } from 'vitest';
import { HEADER_IDS, normalizePrefs } from '../src/data/prefs';
import { userFacingActionIds } from '../src/view/header-actions';

/**
 * 阅读页图标的保存白名单（2026-12-12，QQ 群反馈）。
 *
 * 设置页列的是 `userFacingActionIds()`（SPEC 去掉剪藏四颗），保存侧却长期
 * 只有 2026-11-05 那十项。后来新增的六颗（页缩略图 / 复制链接 / 回到上一处 /
 * 导出本页为图片 / 识别扫描页 / 本页导读）写进偏好就被归一化丢掉，重绘仍是
 * 原态——用户看到的就是「开关点不动」。
 *
 * 这组测试钉两件事：白名单必须等于设置页实际列出的动作；未知 id 仍然丢掉。
 */
describe('头栏图标偏好 · 白名单与设置页同源', () => {
  it('设置页列出的每个动作都在保存名单里，顺序也一致', () => {
    expect([...HEADER_IDS]).toEqual(userFacingActionIds());
  });

  it('新六颗的显隐能存下来，不再被归一化吃掉', () => {
    const added = ['thumb', 'copy', 'history', 'export', 'ocr', 'guide'];
    expect(normalizePrefs({ headerHidden: added }).headerHidden).toEqual(added);
  });

  it('完整顺序原样保留', () => {
    const all = userFacingActionIds();
    expect(normalizePrefs({ headerOrder: all }).headerOrder).toEqual(all);
  });

  it('旧数据里的未知 id / 剪藏动作仍然丢掉', () => {
    expect(normalizePrefs({ headerHidden: ['nope', 'clipSave', 'copy'] }).headerHidden).toEqual(['copy']);
    expect(normalizePrefs({ headerOrder: ['clipNote', 'toc', 'ghost'] }).headerOrder).toEqual(['toc']);
  });
});
