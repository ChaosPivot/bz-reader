/**
 * 手动关掉再开：起播位置接上次那一句（2026-12-14）。
 *
 * 用户报「语音一关，朗读就从开头重念」：记录其实写进了 settings，
 * 但 toggleTts 从来不读它。这里钉住「同页才接、换页退回页首」。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDomStub } from './helpers/dom-stub';
import { makeApp, makeReaderView, stubHost } from './helpers/plugin-harness';
import { setShellSource, type ShellSource } from '../src/shell/source';
import { DEFAULT_SETTINGS } from '../src/data/settings';
import { DEFAULT_PREFS } from '../src/data/prefs';
import type { TtsResumePoint } from '../src/core/tts-resume';

let uninstall: () => void = () => undefined;

beforeEach(() => {
  uninstall = installDomStub();
});

afterEach(() => {
  uninstall();
  setShellSource(null);
  vi.restoreAllMocks();
});

const point: TtsResumePoint = {
  bookId: 'b1',
  chapterTitle: '第三章',
  chapterIndex: 2,
  block: 1,
  at: 0,
  len: 9,
  text: '他推开门走了进去。',
  index: 36,
  total: 214,
  updatedAt: 1_700_000_000_000,
};

interface VoiceHooks {
  ttsResumePageKey: string | null;
  prefs: { ttsEngine: string };
  speakPage: (...args: unknown[]) => void;
  setState(state: unknown, result: { history: boolean }): Promise<void>;
  toggleTts(): void;
}

function makeView(
  pageKey: string,
  stoppedPageKey: string | null,
  engine = 'online',
): { view: VoiceHooks; spy: ReturnType<typeof vi.spyOn>; settings: { ttsResume: TtsResumePoint | null } } {
  const app = makeApp();
  const { view } = makeReaderView(app, 'b1');
  stubHost(view);
  const host = (view as unknown as { host: Record<string, unknown> }).host;
  host.pageKey = pageKey;
  host.currentChapterTitle = () => '第三章';
  host.currentChapterIndex = 2;
  host.currentChapterBlocks = () => [
    { tag: 'p', text: '第一章开头。', raw: '第一章开头。' },
    { tag: 'p', text: '他推开门走了进去。', raw: '他推开门走了进去。' },
  ];
  const settings = { ...DEFAULT_SETTINGS, ttsResume: point };
  setShellSource({
    app,
    repo: { all: () => [], byId: () => undefined },
    store: null,
    settings: () => settings,
    prefs: () => ({ ...DEFAULT_PREFS, ttsEngine: engine }),
  } as unknown as ShellSource);
  const hooks = view as unknown as VoiceHooks;
  hooks.ttsResumePageKey = stoppedPageKey;
  hooks.prefs = { ttsEngine: engine };
  const spy = vi.spyOn(hooks, 'speakPage').mockImplementation(() => undefined);
  return { view: hooks, spy, settings };
}

describe('手动停止后再点朗读', () => {
  it('同一页、同一章：把续听锚点交给 speakPage，从上次那句起播', () => {
    const { view, spy } = makeView('2:3/10', '2:3/10');
    view.toggleTts();
    expect(spy).toHaveBeenCalledWith(expect.any(Number), { block: 1, offset: 0 });
  });

  it('停止后翻到同一章另一页：退回页首，不拽回旧位置', () => {
    const { view, spy } = makeView('2:5/10', '2:3/10');
    view.toggleTts();
    expect(spy).toHaveBeenCalledWith(expect.any(Number), undefined);
  });

  it('系统语音没有逐句播放器：不套续听锚点', () => {
    const { view, spy } = makeView('2:3/10', '2:3/10', 'system');
    view.toggleTts();
    expect(spy).toHaveBeenCalledWith(expect.any(Number), undefined);
  });

  it('换一本书后，旧书的停止页不能带进新书', async () => {
    const { view, spy, settings } = makeView('2:3/10', '2:3/10');
    await view.setState({ bookId: 'b2' }, { history: false });
    /* 新书自己有一条旧记录，页码恰好也是 2:3/10；旧视图的停止页必须已作废 */
    settings.ttsResume = { ...point, bookId: 'b2' };
    view.toggleTts();
    expect(spy).toHaveBeenCalledWith(expect.any(Number), undefined);
  });
});
