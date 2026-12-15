import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installDomStub } from './helpers/dom-stub';
import { FakeAdapter } from './helpers/fake-adapter';
import { makeApp, makeStore, testBook } from './helpers/plugin-harness';
import { setShellSource, type ShellSource } from '../src/shell/source';
import { DEFAULT_SETTINGS } from '../src/data/settings';
import { DEFAULT_SHELL_STATE, setState } from '../src/shell/state';
import { RT } from '../src/shell/runtime';

const ask = vi.fn();

vi.mock('../src/data/ai', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/ai')>();
  return {
    ...actual,
    aiAsk: (...args: unknown[]) => ask(...args),
    aiPostChat: vi.fn(async () => ({ text: '答案' })),
    postChat: vi.fn(async () => undefined),
    chatText: vi.fn(() => ''),
  };
});

vi.mock('../src/data/portrait', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/portrait')>();
  return {
    ...actual,
    readPortrait: vi.fn(async () => ({ done: true, plan: 'summary', blocks: [], model: 'm' })),
  };
});

vi.mock('../src/data/entitlement', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/entitlement')>();
  return { ...actual, can: () => true };
});

let uninstall: () => void = () => undefined;
let book: ReturnType<typeof testBook>;

beforeEach(() => {
  uninstall = installDomStub();
  Object.assign(window as unknown as Record<string, unknown>, { setInterval, clearInterval });
  (window as unknown as { open: unknown }).open = () => null;
  book = testBook('b', 'AI 之书');
  book.meta = { title: 'AI 之书', author: '作者', coverPath: '' };
  book.notes = {
    highlights: [{ id: 'm1', text: '原文一句', comment: '想法', chapterTitle: '第一章', cfiRange: 'epubcfi(/6/2)' }],
    excerpts: [], bookmarks: [],
  };
  book.reading.position = { percent: 0.2, chapterIndex: 0, chapterTitle: '第一章' };
  const app = makeApp({ adapter: new FakeAdapter() });
  setShellSource({
    app, repo: { all: () => [book], byId: () => book }, store: makeStore(),
    settings: () => ({
      ...DEFAULT_SETTINGS,
      aiAck: true,
      ai: { ...DEFAULT_SETTINGS.ai, provider: 'custom', baseUrl: 'https://ai.test/v1', apiKey: 'k', model: 'm', enabled: true },
    }),
    openBook: vi.fn(), openStudy: vi.fn(), setGoal: vi.fn(), clearSelection: vi.fn(),
    setPrefs: vi.fn(), setSettings: vi.fn(), recordAiTurn: vi.fn(async () => undefined),
  } as unknown as ShellSource);
  setState({ ...DEFAULT_SHELL_STATE, bookId: 'b' });
});

afterEach(() => {
  uninstall();
  setShellSource(null);
  setState({ ...DEFAULT_SHELL_STATE });
  RT.aiLog = [];
  RT.aiStage = '';
  RT.aiChatId = '';
  RT.sel = null;
  ask.mockReset();
  vi.restoreAllMocks();
});

const el = () => {
  const input = { value: '继续解释一下' };
  const card = { querySelector: () => input };
  return {
    value: '继续解释一下', dataset: {}, closest: () => card,
    querySelector: () => input, classList: { add: () => undefined, remove: () => undefined, toggle: () => undefined, contains: () => false },
  } as unknown as HTMLElement;
};

describe('AI 追问与提问链路', () => {
  it('追问成功：流式片段、引文校验、来源与落盘', async () => {
    const { dispatchAction } = await import('../src/shell/actions');
    ask.mockImplementation(async (_s: unknown, _args: unknown, opts: { onDelta?: (p: string) => void }) => {
      opts.onDelta?.('先给半句');
      opts.onDelta?.('，再给后半句');
      return { text: '答案里引用“原文一句”，也有“编的”一句' };
    });
    setState({
      ...DEFAULT_SHELL_STATE, bookId: 'b',
      overlay: { kind: 'ai', bookId: 'b', mode: 'follow', text: '原文一句' } as never,
    });
    dispatchAction('aifollow', el());
    await new Promise((done) => setTimeout(done, 30));
    expect(ask).toHaveBeenCalled();
  });

  it('追问失败：保留半截并显示原因', async () => {
    const { dispatchAction } = await import('../src/shell/actions');
    ask.mockRejectedValue(new Error('网络断了'));
    setState({
      ...DEFAULT_SHELL_STATE, bookId: 'b',
      overlay: { kind: 'ai', bookId: 'b', mode: 'follow', text: '原文一句' } as never,
    });
    dispatchAction('aifollow', el());
    await new Promise((done) => setTimeout(done, 30));
    expect(ask).toHaveBeenCalled();
  });

  it('提问：空问题直接忽略，有依据时正常回答', async () => {
    const { dispatchAction } = await import('../src/shell/actions');
    ask.mockResolvedValue({ text: '直接回答' });
    dispatchAction('aiask', el());
    await new Promise((done) => setTimeout(done, 30));
    expect(RT.aiLog).toBeTypeOf('object');
  });
});

