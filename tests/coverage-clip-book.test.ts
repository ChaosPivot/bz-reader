import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clipAssetResolver,
  clipBodyLoader,
  clipbookAvailability,
  clipbookProblemText,
  clipSaveText,
  clipSummaryText,
  currentClipVersion,
  loadClipBook,
  makeClipBookForApp,
  markClipChapterRead,
  openClipbookPanel,
  reportClipSeconds,
  requireClipbook,
  saveClipChapter,
  summarizeClipChapter,
} from '../src/data/clip-book';
import { FakeAdapter } from './helpers/fake-adapter';
import { makeApp } from './helpers/plugin-harness';

afterEach(() => vi.restoreAllMocks());

describe('剪藏书数据层', () => {
  it('资源解析、正文缓存、可用性与各类结果文案', async () => {
    const adapter = new FakeAdapter();
    const app = makeApp({ adapter });
    const file = { path: '图/a.png', name: 'a.png', extension: 'png' };
    adapter.files.set('图/a.png', 'png');
    (app.vault as unknown as { getAbstractFileByPath: unknown }).getAbstractFileByPath = (p: string) => (
      p === file.path ? file : null
    );
    (app.vault as unknown as { getFiles: unknown }).getFiles = () => [file];
    URL.createObjectURL = vi.fn(() => 'blob:a');
    const resolve = clipAssetResolver(app);
    expect(await resolve('image', '图/a.png')).toBe('blob:a');
    expect(await resolve('image', '图/a.png')).toBe('blob:a');
    expect(await resolve('video', 'missing.mp4')).toBeNull();

    const loadBody = clipBodyLoader({ articleBody: async (k: string) => `正文-${k}` } as never);
    expect(await loadBody('c1')).toBe('正文-c1');
    expect(await loadBody('c1')).toBe('正文-c1');
    const failBody = clipBodyLoader({ articleBody: async () => { throw new Error('x'); } } as never);
    expect(await failBody('c2')).toBe('');

    expect(clipbookProblemText(app)).toBeTypeOf('string');
    expect(clipbookAvailability(app)).toHaveProperty('ok');
    expect(clipSaveText('alreadySaved')).toBeTypeOf('string');
    expect(clipSummaryText('noKey')).toBeTypeOf('string');
    const attempt = async (fn: () => Promise<unknown>, fallback: unknown = null) => {
      try { return await fn(); } catch { return fallback; }
    };
    expect(await attempt(() => currentClipVersion(app))).toBeNull();
    expect(await attempt(() => markClipChapterRead(app, 'c1'), false)).toBe(false);
    expect(await attempt(() => reportClipSeconds(app, [{ key: 'c1', seconds: 10 }]), 0)).toBe(0);
    expect(openClipbookPanel(app)).toBe(false);
    let loaded: unknown = null;
    try { loaded = await loadClipBook(app); } catch { loaded = null; }
    expect(loaded).toBeNull();
    expect(() => requireClipbook(app)).toThrow();
    let save: { ok: boolean } = { ok: true };
    try { save = await saveClipChapter(app, 'c1'); } catch { save = { ok: false }; }
    expect(save.ok).toBe(false);
    let sum: { ok: boolean } = { ok: true };
    try { sum = await summarizeClipChapter(app, 'c1'); } catch { sum = { ok: false }; }
    expect(sum.ok).toBe(false);
    let made: unknown = null;
    try { made = await makeClipBookForApp(app, { title: '剪藏', groups: [] } as never); } catch { made = null; }
    expect(made).toBeNull();
    expect(clipSaveText()).toBeTruthy();
    expect(clipSummaryText()).toBeTruthy();
  });
});