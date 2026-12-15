import { beforeEach, describe, expect, it, vi } from 'vitest';

const ho = vi.hoisted(() => ({
  api: null as null | Record<string, unknown>,
  books: [] as Array<Record<string, unknown>>,
  source: null as null | { clearSelection: ReturnType<typeof vi.fn>; store: { touch: ReturnType<typeof vi.fn> } },
  cards: [] as Array<{ key: string; onAdded?: () => void }>,
  created: true,
  flow: null as null | Record<string, unknown>,
}));

vi.mock('../src/i18n', () => ({ t: (k: string) => k }));
vi.mock('../src/core/notice', () => ({ notify: vi.fn() }));
vi.mock('../src/data/review-bridge', () => ({
  findReviewApi: () => ho.api,
  markCardKey: (b: string, m: string) => `mark:${b}:${m}`,
  aiCardKey: (b: string, c: string, t: string) => `ai:${b}:${c}:${t}`,
}));
vi.mock('../src/shell/review-cards-ui', () => ({
  openCardsFlow: vi.fn((_app: unknown, cards: Array<{ key: string; onAdded?: () => void }>, opts?: { onAdded?: () => void }) => {
    ho.cards.push({ ...cards[0], onAdded: opts?.onAdded });
  }),
}));
vi.mock('../src/shell/review-require', () => ({ requireReviewFlow: () => ho.flow }));
vi.mock('../src/shell/source', () => ({
  liveBooks: () => ho.books,
  getShellSource: () => ho.source,
}));
vi.mock('../src/data/notes', () => ({
  DEFAULT_HIGHLIGHT_COLOR: '#ff0',
  ensureHighlight: vi.fn(() => ({ highlight: { id: 'new-id' }, created: ho.created })),
}));
vi.mock('../src/shell/state', () => ({ mutateState: (fn: () => void) => fn() }));
vi.mock('../src/shell/runtime', () => ({ emitNotesChanged: vi.fn() }));
vi.mock('../src/shell/review-marks', () => ({ setMarkReviewPlanned: vi.fn() }));

import {
  addMarkToReview,
  addSelectionToReview,
  openBookReviewAdd,
} from '../src/shell/review-add';
import { notify } from '../src/core/notice';
import { ensureHighlight } from '../src/data/notes';
import { emitNotesChanged } from '../src/shell/runtime';
import { setMarkReviewPlanned } from '../src/shell/review-marks';

const app = {} as never;
const book = (over: Record<string, unknown> = {}) => ({
  id: 'b1',
  meta: { title: '书' },
  notes: { highlights: [{ id: 'h1', text: '原文', chapterTitle: '第一章', comment: '想法' }] },
  ...over,
}) as never;

beforeEach(() => {
  ho.api = null;
  ho.books = [];
  ho.source = { clearSelection: vi.fn(), store: { touch: vi.fn() } };
  ho.cards = [];
  ho.created = true;
  ho.flow = null;
  vi.mocked(notify).mockClear();
  vi.mocked(ensureHighlight).mockClear();
  vi.mocked(emitNotesChanged).mockClear();
  vi.mocked(setMarkReviewPlanned).mockClear();
});

describe('加入复习入口', () => {
  it('书右键：缺参、未装 Review、正常打开', async () => {
    await openBookReviewAdd(undefined, book());
    await openBookReviewAdd(app, undefined);
    await openBookReviewAdd(app, book());
    expect(ho.cards).toHaveLength(0);

    const openReaderFlow = vi.fn();
    ho.flow = { openReaderFlow };
    await openBookReviewAdd(app, book());
    expect(openReaderFlow).toHaveBeenCalledWith({ bookId: 'b1' });
  });

  it('单条划线：找不到、已在计划、查询失败、正常制卡并回写', async () => {
    await addMarkToReview(undefined, book(), 'h1');
    await addMarkToReview(app, book(), 'missing');
    expect(notify).toHaveBeenCalledWith('notice.mark.notFound', 'error');

    ho.api = { statusOf: vi.fn(async () => [{ path: 'mark:b1:h1', planned: true }]) };
    await addMarkToReview(app, book(), 'h1');
    expect(notify).toHaveBeenCalledWith('review.alreadyPlanned', 'info');

    ho.api = { statusOf: vi.fn(async () => { throw new Error('bad'); }) };
    await addMarkToReview(app, book(), 'h1');
    expect(ho.cards).toHaveLength(1);
    ho.cards[0].onAdded?.();
    expect(setMarkReviewPlanned).toHaveBeenCalledWith('b1', 'h1');

    ho.api = {};
    await addMarkToReview(app, book(), 'h1');
    expect(ho.cards).toHaveLength(2);
  });

  it('划选：空文本/找不到书直接返回，已在计划提示', async () => {
    await addSelectionToReview(undefined, { text: 'x', bookId: 'b1' });
    await addSelectionToReview(app, null);
    await addSelectionToReview(app, { text: '  ', bookId: 'b1' });
    await addSelectionToReview(app, { text: 'x', bookId: 'b1' });
    expect(ho.cards).toHaveLength(0);

    ho.books = [book()];
    ho.api = { statusOf: vi.fn(async () => [{ path: 'ai:b1:第一章: x ', planned: true }]) };
    await addSelectionToReview(app, { text: ' x ', bookId: 'b1', chapterTitle: '第一章' });
    expect(notify).toHaveBeenCalledWith('review.alreadyPlanned', 'info');
  });

  it('划选：正常制卡，确认后补划线并清选区', async () => {
    ho.books = [book()];
    await addSelectionToReview(app, {
      text: ' 一段原文 ',
      bookId: 'b1',
      chapterTitle: '第一章',
      cfiRange: 'epubcfi(/1)',
      chapterIndex: 2,
    });
    expect(ho.cards).toHaveLength(1);
    expect(ho.cards[0].key).toBe('ai:b1:第一章: 一段原文 ');

    ho.cards[0].onAdded?.();
    expect(ensureHighlight).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      text: '一段原文',
      cfiRange: 'epubcfi(/1)',
      color: '#ff0',
    }));
    expect(setMarkReviewPlanned).toHaveBeenCalledWith('b1', 'new-id');
    expect(ho.source?.clearSelection).toHaveBeenCalled();
    expect(emitNotesChanged).toHaveBeenCalled();
    expect(ho.source?.store.touch).toHaveBeenCalled();
  });

  it('划选确认：复用已有划线不触发变更，无 cfi 不补', async () => {
    ho.books = [book()];
    ho.created = false;
    await addSelectionToReview(app, { text: 'x', bookId: 'b1', cfiRange: 'cfi' });
    ho.cards[0].onAdded?.();
    expect(emitNotesChanged).not.toHaveBeenCalled();
    expect(ho.source?.clearSelection).toHaveBeenCalled();

    ho.cards = [];
    await addSelectionToReview(app, { text: 'y', bookId: 'b1' });
    ho.cards[0].onAdded?.();
    expect(setMarkReviewPlanned).toHaveBeenCalledTimes(1);
  });
});