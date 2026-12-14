import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/data/clipbook-bridge', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/clipbook-bridge')>();
  return {
    ...actual,
    probeClipbook: vi.fn(),
    clipbookProblem: vi.fn(),
  };
});

import {
  clipSaveText,
  clipSummaryText,
  clipbookAvailability,
  currentClipVersion,
  requireClipbook,
  saveClipChapter,
  summarizeClipChapter,
  ClipBookError,
} from '../src/data/clip-book';
import {
  probeClipbook,
  clipbookProblem,
  type ClipbookFacade,
  type ClipbookProbe,
} from '../src/data/clipbook-bridge';

const probeMock = vi.mocked(probeClipbook);
const problemMock = vi.mocked(clipbookProblem);

function facade(patch: Partial<ClipbookFacade> = {}): ClipbookFacade {
  return {
    version: 1,
    sources: async () => [],
    articles: async () => [],
    articleBody: async () => '',
    markRead: async () => 0,
    saveArticle: async () => ({ ok: true }),
    isReady: () => ({ ok: true }),
    dataVersion: async () => 'v1',
    ...patch,
  };
}

function probe(patch: Partial<ClipbookProbe> = {}): ClipbookProbe {
  return { status: 'ok', version: '1.0.0', facade: facade(), ...patch };
}

beforeEach(() => {
  probeMock.mockReset();
  problemMock.mockReset();
  probeMock.mockReturnValue(probe());
  problemMock.mockReturnValue(null);
});

describe('剪藏本可用性', () => {
  it('requireClipbook 无门面时抛出带原因的错误', () => {
    probeMock.mockReturnValue(probe({ facade: null, status: 'missing' }));
    problemMock.mockReturnValue('没装 bz');
    expect(() => requireClipbook({} as never)).toThrow(ClipBookError);
    expect(() => requireClipbook({} as never)).toThrow('没装 bz');

    problemMock.mockReturnValue(null);
    expect(() => requireClipbook({} as never)).toThrow(/1\.0\.0/);
  });

  it('availability 汇总 problem 与门面状态', () => {
    expect(clipbookAvailability({} as never)).toEqual({ ok: true, problem: null });

    probeMock.mockReturnValue(probe({ facade: null, status: 'outdated', version: '0.9' }));
    problemMock.mockReturnValue('版本太旧');
    expect(clipbookAvailability({} as never)).toEqual({ ok: false, problem: '版本太旧' });

    problemMock.mockReturnValue(null);
    expect(clipbookAvailability({} as never)).toEqual({
      ok: false,
      problem: expect.stringContaining('0.9'),
    });
  });
});

describe('存剪藏 / 读版本 / 摘要', () => {
  it('saveClipChapter 无门面、成功、失败与抛错', async () => {
    probeMock.mockReturnValue(probe({ facade: null }));
    await expect(saveClipChapter({} as never, 'k')).resolves.toEqual({ ok: false, code: 'noBridge' });

    probeMock.mockReturnValue(
      probe({ facade: facade({ saveArticle: async () => ({ ok: true, notePath: 'n.md' }) }) })
    );
    await expect(saveClipChapter({} as never, 'k')).resolves.toEqual({ ok: true, notePath: 'n.md' });

    probeMock.mockReturnValue(
      probe({ facade: facade({ saveArticle: async () => ({ ok: false, code: 'noFolder' }) }) })
    );
    await expect(saveClipChapter({} as never, 'k')).resolves.toEqual({ ok: false, code: 'noFolder' });

    probeMock.mockReturnValue(
      probe({
        facade: facade({
          saveArticle: async () => {
            throw new Error('boom');
          },
        }),
      })
    );
    await expect(saveClipChapter({} as never, 'k')).resolves.toEqual({ ok: false, code: 'boom' });
  });

  it('currentClipVersion 成功、无门面、读失败', async () => {
    await expect(currentClipVersion({} as never)).resolves.toBe('v1');

    probeMock.mockReturnValue(probe({ facade: null }));
    await expect(currentClipVersion({} as never)).resolves.toBeNull();

    probeMock.mockReturnValue(
      probe({
        facade: facade({
          dataVersion: async () => {
            throw new Error('boom');
          },
        }),
      })
    );
    await expect(currentClipVersion({} as never)).resolves.toBeNull();
  });

  it('summarizeClipChapter 各分支', async () => {
    probeMock.mockReturnValue(probe({ facade: null }));
    await expect(summarizeClipChapter({} as never, 'k')).resolves.toEqual({
      ok: false,
      code: 'noBridge',
    });

    probeMock.mockReturnValue(probe({ facade: facade() }));
    await expect(summarizeClipChapter({} as never, 'k')).resolves.toEqual({
      ok: false,
      code: 'noBridge',
    });

    probeMock.mockReturnValue(
      probe({ facade: facade({ summarizeArticle: async () => ({ ok: true, summary: '摘要' }) }) })
    );
    await expect(summarizeClipChapter({} as never, 'k')).resolves.toEqual({
      ok: true,
      summary: '摘要',
    });

    probeMock.mockReturnValue(
      probe({ facade: facade({ summarizeArticle: async () => ({ ok: false, code: 'aiFailed' }) }) })
    );
    await expect(summarizeClipChapter({} as never, 'k')).resolves.toEqual({
      ok: false,
      code: 'aiFailed',
    });

    probeMock.mockReturnValue(
      probe({
        facade: facade({
          summarizeArticle: async () => {
            throw new Error('boom');
          },
        }),
      })
    );
    await expect(summarizeClipChapter({} as never, 'k')).resolves.toEqual({
      ok: false,
      code: 'unknown',
    });
  });
});

describe('结果码翻译', () => {
  it('clipSaveText 覆盖已知码与兜底', () => {
    for (const code of ['bilibili', 'noFolder', 'alreadySaved', 'noBridge']) {
      expect(clipSaveText(code)).toBeTypeOf('string');
    }
    expect(clipSaveText()).toContain('没存上');
    expect(clipSaveText('weird')).toContain('weird');
  });

  it('clipSummaryText 覆盖已知码与兜底', () => {
    for (const code of ['notFound', 'clipNote', 'aiFailed', 'writeFailed', 'noBridge']) {
      expect(clipSummaryText(code)).toBeTypeOf('string');
    }
    expect(clipSummaryText()).toContain('没存上');
    expect(clipSummaryText('weird')).toContain('weird');
  });
});
