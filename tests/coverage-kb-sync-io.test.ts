import { beforeEach, describe, expect, it, vi } from 'vitest';

const ho = vi.hoisted(() => ({
  dir: 'KB',
  note: null as null | { text: string },
}));

vi.mock('../src/data/export', () => ({ ensureDir: vi.fn(async () => undefined) }));
vi.mock('../src/core/plugin-path', () => ({ LEGACY_KB_DIR: 'LEGACY' }));
vi.mock('../src/data/kb-sync', () => ({
  KB_SYNC_DIR: 'KB',
  kbSyncDirOf: () => ho.dir,
  buildKbNote: (book: { id: string }) => (book.id === 'empty' ? null : (ho.note ?? { text: `NOTE:${book.id}` })),
  kbNotePath: (book: { id: string }, dir: string) => `${dir}/${book.id}.md`,
  kbNotePathAlt: (book: { id: string }, dir: string) => `${dir}/${book.id}-alt.md`,
}));

import {
  KB_SYNC_DEBOUNCE_MS,
  kbSyncDrop,
  kbSyncEnsure,
  kbSyncSchedule,
  kbSyncWrite,
} from '../src/shell/kb-sync-io';
import { ensureDir } from '../src/data/export';

const files = new Map<string, string>();

const adapter = {
  exists: vi.fn(async (p: string) => files.has(p)),
  read: vi.fn(async (p: string) => files.get(p) ?? ''),
  write: vi.fn(async (p: string, t: string) => { files.set(p, t); }),
  rename: vi.fn(async (a: string, b: string) => { files.set(b, files.get(a)!); files.delete(a); }),
  remove: vi.fn(async (p: string) => { files.delete(p); }),
};

const app = { vault: { adapter } } as never;
const book = (id = 'b1') => ({ id }) as never;

beforeEach(() => {
  files.clear();
  ho.dir = 'KB';
  ho.note = null;
  for (const k of ['exists', 'read', 'write', 'rename', 'remove'] as const) adapter[k].mockClear();
  vi.mocked(ensureDir).mockClear();
  vi.useRealTimers();
});

describe('知识库镜像同步', () => {
  it('入参缺失直接跳过', async () => {
    expect(await kbSyncWrite(null, book())).toBe(false);
    expect(await kbSyncWrite(app, null)).toBe(false);
    expect(await kbSyncWrite({} as never, book())).toBe(false);
    expect(await kbSyncEnsure(null, book())).toBe(false);
    expect(await kbSyncEnsure(app, null)).toBe(false);
    expect(await kbSyncEnsure({} as never, book())).toBe(false);
    await kbSyncDrop(null, book());
    await kbSyncDrop({} as never, book());
    kbSyncSchedule(null, book());
    kbSyncSchedule(app, null);
  });

  it('防抖按书合并，落笔前复查开关', async () => {
    vi.useFakeTimers();
    const enabled = vi.fn(() => true);
    kbSyncSchedule(app, book('b1'), enabled);
    kbSyncSchedule(app, book('b1'), enabled);
    await vi.advanceTimersByTimeAsync(KB_SYNC_DEBOUNCE_MS);
    expect(adapter.write).toHaveBeenCalledTimes(1);
    expect(enabled).toHaveBeenCalled();

    const off = vi.fn(() => false);
    kbSyncSchedule(app, book('b2'), off);
    await vi.advanceTimersByTimeAsync(KB_SYNC_DEBOUNCE_MS);
    expect(adapter.write).toHaveBeenCalledTimes(1);
  });

  it('写入：临时文件 + 改名；改名失败退回就地写', async () => {
    expect(await kbSyncWrite(app, book())).toBe(true);
    expect(ensureDir).toHaveBeenCalledWith(app, 'KB');
    expect(files.get('KB/b1.md')).toBe('NOTE:b1');
    expect(files.has('KB/b1.md.tmp')).toBe(false);

    adapter.rename.mockRejectedValueOnce(new Error('no rename'));
    expect(await kbSyncWrite(app, book('b2'))).toBe(true);
    expect(files.get('KB/b2.md')).toBe('NOTE:b2');

    adapter.write.mockRejectedValueOnce(new Error('disk')).mockRejectedValueOnce(new Error('disk'));
    expect(await kbSyncWrite(app, book('b3'))).toBe(false);
  });

  it('内容为空时删镜像', async () => {
    files.set('KB/empty.md', 'x');
    expect(await kbSyncWrite(app, book('empty'))).toBe(false);
    expect(files.has('KB/empty.md')).toBe(false);
  });

  it('主路径被别的书占用时换备用名', async () => {
    files.set('KB/b1.md', '---\nbookId: "other"\n---');
    expect(await kbSyncWrite(app, book('b1'))).toBe(true);
    expect(files.has('KB/b1-alt.md')).toBe(true);

    files.set('KB/b2.md', 'no frontmatter');
    expect(await kbSyncWrite(app, book('b2'))).toBe(true);
    expect(files.has('KB/b2.md')).toBe(true);

    files.set('KB/b3.md', '---\nbookId: "b3"\n---');
    expect(await kbSyncWrite(app, book('b3'))).toBe(true);
  });

  it('旧目录归并：别的书的旧镜像不搬，自己的搬过来', async () => {
    ho.dir = 'NEW';
    files.set('LEGACY/b1.md', '---\nbookId: "other"\n---');
    files.set('LEGACY/b1-alt.md', '---\nbookId: "b1"\n---');
    expect(await kbSyncWrite(app, book('b1'))).toBe(true);
    expect(files.has('NEW/b1.md')).toBe(true);
    expect(files.has('LEGACY/b1-alt.md')).toBe(false);

    files.clear();
    files.set('LEGACY/b2.md', '');
    expect(await kbSyncWrite(app, book('b2'))).toBe(true);
    expect(files.has('NEW/b2.md')).toBe(true);

    files.clear();
    adapter.read.mockRejectedValueOnce(new Error('read'));
    expect(await kbSyncWrite(app, book('b3'))).toBe(true);
  });

  it('开书补写：内容一样不写，不一样或读失败就写', async () => {
    files.set('KB/b1.md', 'NOTE:b1');
    expect(await kbSyncEnsure(app, book('b1'))).toBe(false);
    files.set('KB/b1.md', 'old');
    expect(await kbSyncEnsure(app, book('b1'))).toBe(true);

    files.clear();
    adapter.read.mockRejectedValueOnce(new Error('bad'));
    adapter.exists.mockRejectedValueOnce(new Error('bad'));
    expect(await kbSyncEnsure(app, book('b2'))).toBe(true);

    ho.note = null;
    expect(await kbSyncEnsure(app, { id: 'empty' } as never)).toBe(false);
  });

  it('删镜像覆盖当前、备用与旧固定目录；删失败忽略', async () => {
    ho.dir = 'NEW';
    files.set('NEW/b1.md', 'a');
    files.set('NEW/b1-alt.md', 'b');
    files.set('KB/b1.md', 'c');
    files.set('KB/b1-alt.md', 'd');
    adapter.remove.mockRejectedValueOnce(new Error('locked'));
    await kbSyncDrop(app, book('b1'));
    expect(files.has('KB/b1-alt.md')).toBe(false);

    ho.dir = 'KB';
    await kbSyncDrop(app, book('b2'));
  });
});