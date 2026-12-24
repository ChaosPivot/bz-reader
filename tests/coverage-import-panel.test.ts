// @vitest-environment jsdom
import './helpers/dom-stub';

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/data/book-repo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/data/book-repo')>();
  return {
    ...actual,
    scanVault: vi.fn(() => [] as Array<{ path: string; format: string; size: number }>),
    formatOf: vi.fn((p: string) => (p.endsWith('.epub') ? 'epub' : null)),
    BOOK_FORMATS_LABEL: () => 'EPUB、PDF',
  };
});
const importer = vi.hoisted(() => ({
  pick: vi.fn(async () => null as Array<{ path: string; size: number; fingerprint?: string }> | null),
  folder: vi.fn(() => ''),
}));
vi.mock('../src/data/importer', () => ({
  pickAndImport: (...a: unknown[]) => importer.pick(...a),
  importFolderOf: (...a: unknown[]) => importer.folder(...a),
  localImportAllowed: (f: string) => f !== 'base',
}));
vi.mock('../src/data/settings', () => ({ importDirOf: () => 'Books' }));
const scan = vi.hoisted(() => ({
  backfill: vi.fn(async () => 1),
  fill: vi.fn(async () => undefined),
  fp: vi.fn(async () => 'fp' as string | null),
}));
vi.mock('../src/data/book-scan', () => ({
  backfillFingerprints: (...a: unknown[]) => scan.backfill(...a),
  fillBookMetas: (...a: unknown[]) => scan.fill(...a),
  readFingerprint: (...a: unknown[]) => scan.fp(...a),
}));
vi.mock('../src/shell/source', () => ({ shellSettings: () => ({}) }));
const notices = vi.hoisted(() => ({ list: [] as string[] }));
vi.mock('../src/core/notice', () => ({ notify: (m: string) => notices.list.push(m) }));

import { mountImport } from '../src/ui/import-panel';
import { scanVault } from '../src/data/book-repo';

const proto = HTMLElement.prototype as unknown as { setCssProps?: (p: Record<string, string>) => void };
proto.setCssProps ??= function (this: HTMLElement, p: Record<string, string>) {
  for (const [k, v] of Object.entries(p)) this.style.setProperty(k, v);
};

const found = (path: string) => ({ path, format: 'epub' as never, size: 2048 });

function repoOf(onShelf: string[] = []) {
  const books: Array<{ id: string; fileRef: { vaultPath: string }; archivedAt?: number }> = [];
  return {
    books,
    all: () => books,
    byPath: (p: string) => (onShelf.includes(p) ? { archivedAt: undefined } : null),
    ensure: vi.fn((path: string) => {
      const book = { id: path, fileRef: { vaultPath: path }, archivedAt: undefined };
      books.push(book);
      return { book, created: true, pathChanged: false, revived: false };
    }),
    relocate: vi.fn(),
  };
}

function mount(opts: { repo?: ReturnType<typeof repoOf>; onDone?: () => void; onExit?: () => void } = {}) {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const repo = opts.repo ?? repoOf();
  const store = { touch: vi.fn(), flush: vi.fn(async () => {}) };
  const teardown = mountImport(host, {
    app: { vault: { getAbstractFileByPath: () => null } } as never,
    repo: repo as never,
    store: store as never,
    formats: ['epub'] as never,
    onDone: opts.onDone,
    onExit: opts.onExit,
  });
  return { host, repo, store, teardown };
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  document.body.innerHTML = '';
  notices.list = [];
  importer.pick.mockReset().mockResolvedValue(null);
  scan.backfill.mockClear();
  scan.fill.mockClear();
  scan.fp.mockReset().mockResolvedValue('fp');
  vi.mocked(scanVault).mockReturnValue([]);
});

describe('导入页', () => {
  it('空库：空态、隐藏全选与折叠区，卸载清 DOM', () => {
    const { host, teardown, store } = mount();
    expect(host.querySelector('.bzr-imp-hint')?.textContent).toContain('没有找到');
    expect((host.querySelector<HTMLElement>('.bzr-imp-tools .bzr-link')!).style.display).toBe('none');
    expect((host.querySelector<HTMLElement>('.bzr-imp-shelf')!).style.display).toBe('none');
    teardown();
    expect(host.querySelector('.bzr-imp')).toBeNull();
    expect(store.flush).toHaveBeenCalled();
  });

  it('扫描出待加入与已在架：行、筛选、折叠、全选与勾选', () => {
    vi.mocked(scanVault).mockReturnValue([found('a.epub'), found('b.epub'), found('s.epub')]);
    const { host } = mount({ repo: repoOf(['s.epub']) });
    expect(host.querySelectorAll('.bzr-imp-list .bzr-imp-row')).toHaveLength(2);
    expect(host.querySelector('.bzr-imp-hint')?.textContent).toContain('共 3 本');

    const filter = host.querySelector<HTMLInputElement>('.bzr-imp-filter')!;
    filter.value = 's';
    filter.dispatchEvent(new Event('input'));
    expect(host.querySelector('.bzr-imp-list .bzr-imp-empty')).toBeTruthy();
    const shelf = host.querySelector<HTMLElement>('.bzr-imp-shelf')!;
    expect(shelf.classList.contains('is-open')).toBe(true);
    expect(shelf.querySelectorAll('.bzr-imp-row')).toHaveLength(1);
    shelf.querySelector<HTMLButtonElement>('.bzr-imp-shelfhead')!.click();
    expect(shelf.classList.contains('is-open')).toBe(false);

    filter.value = '';
    filter.dispatchEvent(new Event('input'));
    const all = host.querySelector<HTMLButtonElement>('.bzr-imp-tools .bzr-link')!;
    all.click();
    expect(host.querySelectorAll('.bzr-imp-list .bzr-cb.is-on')).toHaveLength(2);
    all.click();
    expect(host.querySelectorAll('.bzr-imp-list .bzr-cb.is-on')).toHaveLength(0);

    const cb = host.querySelector<HTMLInputElement>('.bzr-imp-list .bzr-cb-native')!;
    cb.checked = true;
    cb.dispatchEvent(new Event('change'));
    expect(host.querySelector('.bzr-imp-f .is-primary')?.textContent).toContain('1');
  });

  it('确认加入：成功、复活、跳过与失败', async () => {
    vi.mocked(scanVault).mockReturnValue([found('a.epub')]);
    const done = vi.fn();
    const exit = vi.fn();
    const repo = repoOf();
    repo.ensure.mockReturnValueOnce({ book: { fileRef: { vaultPath: 'a.epub' } }, created: true, pathChanged: false, revived: false });
    repo.ensure.mockReturnValueOnce({ book: { fileRef: { vaultPath: 'b.epub' } }, created: false, pathChanged: false, revived: true });
    repo.ensure.mockReturnValueOnce({ book: { fileRef: { vaultPath: 'c.epub' } }, created: false, pathChanged: false, revived: false });
    vi.mocked(scanVault).mockReturnValue([found('a.epub'), found('b.epub'), found('c.epub')]);
    const { host } = mount({ repo, onDone: done, onExit: exit });
    host.querySelector<HTMLButtonElement>('.bzr-imp-tools .bzr-link')!.click();
    host.querySelector<HTMLButtonElement>('.bzr-imp-f .is-primary')!.click();
    await flush();
    expect(done).toHaveBeenCalled();
    expect(exit).toHaveBeenCalled();
    expect(notices.list.join('|')).toContain('已加入');

    vi.mocked(scanVault).mockReturnValue([found('x.epub')]);
    const repo2 = repoOf();
    repo2.ensure.mockImplementationOnce(() => { throw new Error('坏了'); });
    const m2 = mount({ repo: repo2 });
    m2.host.querySelector<HTMLButtonElement>('.bzr-imp-tools .bzr-link')!.click();
    m2.host.querySelector<HTMLButtonElement>('.bzr-imp-f .is-primary')!.click();
    await flush();
    expect(notices.list.some((n) => n.includes('坏了'))).toBe(true);
  });

  it('本地文件导入：无结果、成功与异常', async () => {
    vi.mocked(scanVault).mockReturnValue([found('a.epub')]);
    let m = mount();
    m.host.querySelector<HTMLButtonElement>('.bzr-imp-local button')!.click();
    await flush();
    expect(importer.pick).toHaveBeenCalled();

    importer.pick.mockResolvedValueOnce([{ path: 'new.epub', size: 10, fingerprint: 'f' }]);
    m = mount();
    m.host.querySelector<HTMLButtonElement>('.bzr-imp-local button')!.click();
    await flush();
    expect(notices.list.join('|')).toContain('已导入');
    expect(m.repo.ensure).toHaveBeenCalled();

    importer.pick.mockRejectedValueOnce(new Error('写盘失败'));
    m = mount();
    m.host.querySelector<HTMLButtonElement>('.bzr-imp-local button')!.click();
    await flush();
    expect(notices.list.some((n) => n.includes('写盘失败'))).toBe(true);
  });
});