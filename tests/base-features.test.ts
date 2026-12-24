import { describe, expect, it } from 'vitest';
import {
  baseSupportsFeature,
  isBaseHiddenAction,
  isBaseOnlyAction,
  isBaseUnsupportedAction,
} from '../src/data/base-features';
import {
  availableActions,
  headerActionsFor,
  userFacingActionIds,
} from '../src/view/header-actions';

describe('base 书功能门控（10）', () => {
  it('纯能力表：base 不支持 TTS/AI/导出/统计', () => {
    expect(baseSupportsFeature('tts')).toBe(false);
    expect(baseSupportsFeature('ai')).toBe(false);
    expect(baseSupportsFeature('export')).toBe(false);
    expect(baseSupportsFeature('stats')).toBe(false);
    expect(isBaseUnsupportedAction('ttstoggle')).toBe(true);
    expect(isBaseUnsupportedAction('aiask')).toBe(true);
    expect(isBaseUnsupportedAction('exportfile')).toBe(true);
    expect(isBaseUnsupportedAction('statsrange')).toBe(true);
    expect(isBaseUnsupportedAction('selai')).toBe(true);
    expect(isBaseUnsupportedAction('hlai')).toBe(true);
    expect(isBaseUnsupportedAction('toc')).toBe(false);
    expect(isBaseUnsupportedAction('search')).toBe(false);
    expect(isBaseUnsupportedAction('refresh')).toBe(false);
    expect(isBaseOnlyAction('refresh')).toBe(true);
    expect(isBaseHiddenAction('tts')).toBe(true);
  });

  it('头栏动作：base 只保留已实现入口与刷新，其余格式不变', () => {
    const base = availableActions(false, false, false, false, true);
    expect(base).toContain('toc');
    expect(base).toContain('search');
    expect(base).toContain('mark');
    expect(base).toContain('type');
    expect(base).toContain('immersive');
    expect(base).toContain('library');
    expect(base).toContain('refresh');
    expect(base).not.toContain('tts');
    expect(base).not.toContain('export');
    expect(base).not.toContain('bookmap');
    expect(base).not.toContain('guide');
    expect(base).not.toContain('history');
    expect(base).not.toContain('para');
    expect(base).not.toContain('paraBook');

    const epub = availableActions(false, false, false, false, false);
    expect(epub).toContain('tts');
    expect(epub).toContain('history');
    expect(epub).toContain('para');
    expect(epub).toContain('paraBook');
    expect(epub).not.toContain('refresh');

    const shown = headerActionsFor(false, { order: [], hidden: [] }, false, false, false, false, true);
    expect(shown).toContain('refresh');
    expect(shown).not.toContain('tts');
    expect(userFacingActionIds()).not.toContain('refresh');
  });
});

import { viewSidebar } from '../src/shell/render/sidebar';

describe('base 书侧栏入口（10）', () => {
  it('base 书隐藏 AI 页签，其他书籍仍保留', () => {
    const common = {
      tab: 'toc',
      toc: [],
      aiLog: [],
      aiReady: false,
      aiProvider: '',
    };
    const base = viewSidebar({
      ...common,
      book: { id: 'b1', meta: { title: 'base 书' }, fileRef: { format: 'base' }, notes: {} },
    } as never);
    expect(base).not.toContain('data-tab="ai"');
    expect(base).toContain('data-tab="toc"');
    expect(base).toContain('data-tab="highlights"');

    const epub = viewSidebar({
      ...common,
      book: { id: 'b2', meta: { title: 'epub 书' }, fileRef: { format: 'epub' }, notes: {} },
    } as never);
    expect(epub).toContain('data-tab="ai"');
  });
});
