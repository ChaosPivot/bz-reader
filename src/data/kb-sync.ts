/* ============================================================
 * bz-reader · 划线想法的知识库镜像（data/kb-sync.ts）
 *
 * 一本书 → 一篇 Markdown，落在 `bz-reader/kb/` 下，由 bz 的
 * 第二大脑索引（bz 侧把该目录纳入默认检索范围）切块、向量化。
 *
 * 三条口径：
 *   1. **只收划线与想法**：书签、阅读记录不进——它们不是知识，是位置。
 *   2. **一条划线一块**：段与段之间空行，bz 的切块按空行分段，一条划线
 *      正好一块；想法并进它那一条（同一段），否则「这句话说的其实是职业」
 *      会被切走，检索到想法却不知道它批的是哪句话。
 *   3. **整篇重写**：划线会改、会删，增量对账没有意义；每次重写整篇，
 *      索引侧按文件 mtime 增量重嵌（bz 的 refresh 就是这个口径）。
 *
 * 本文件只做纯计算（不碰 App / 网络）：落盘与防抖在 shell 层。
 * ============================================================ */
import { formatDay, oneLine, safeName, yamlStr } from './export';
import { highlightsOf } from './notes';
import { LEGACY_KB_DIR, rootSubdir } from '../core/plugin-path';
import type { ReaderBook } from './schema';

/** 旧版固定目录：2026-12-14 起镜像跟随数据根，这里只作兼容与兜底 */
export const KB_SYNC_DIR = LEGACY_KB_DIR;

/** 知识库镜像目录：`<数据根>/kb`，默认仍是 `bz-reader/kb` */
export function kbSyncDirOf(): string {
  return rootSubdir('kb');
}

export interface KbNote {
  /** vault 相对路径 */
  path: string;
  text: string;
}

/** 镜像文件的落点：书名做文件名，非法字符收干净 */
export function kbNotePath(book: ReaderBook, dir = kbSyncDirOf()): string {
  const title = String(book.meta?.title ?? '').trim() || '未命名';
  return `${dir}/${safeName(title)}.md`;
}

/** 同名书的备用落点：书名后跟 bookId 短码，两本《活着》不会互相覆盖 */
export function kbNotePathAlt(book: ReaderBook, dir = kbSyncDirOf()): string {
  const title = String(book.meta?.title ?? '').trim() || '未命名';
  const id = String(book.id ?? '').slice(0, 6) || 'x';
  return `${dir}/${safeName(`${title} (${id})`)}.md`;
}

interface Item {
  text: string;
  comment: string;
  chapter: string;
  /** 章序：没有 chapterIndex 的老数据排到最后 */
  chapterOrder: number;
  createdAt: number;
}

/** 按章分组，章内按划线先后——读的顺序就是检索时想要的顺序 */
function grouped(items: Item[]): Array<{ title: string; items: Item[] }> {
  const map = new Map<string, { title: string; order: number; items: Item[] }>();
  for (const it of items) {
    const key = `${it.chapterOrder}\u0000${it.chapter}`;
    let g = map.get(key);
    if (!g) {
      g = { title: it.chapter || '未标注章节', order: it.chapterOrder, items: [] };
      map.set(key, g);
    }
    g.items.push(it);
  }
  const out = [...map.values()].sort((a, b) => a.order - b.order);
  for (const g of out) g.items.sort((a, b) => a.createdAt - b.createdAt);
  return out;
}

/**
 * 一本书 → 一篇镜像笔记。一条划线一条想法都没有时返回 null：
 * 不生成只有标题的空笔记，索引里也不该多一个空文件。
 */
export function buildKbNote(book: ReaderBook, now = Date.now()): KbNote | null {
  const items: Item[] = [];
  for (const h of highlightsOf(book)) {
    const text = oneLine(String(h.text ?? ''));
    const comment = oneLine(String(h.comment ?? ''));
    if (!text && !comment) continue;
    items.push({
      text,
      comment,
      chapter: String(h.chapterTitle ?? '').trim(),
      chapterOrder: typeof h.chapterIndex === 'number' ? h.chapterIndex : Number.MAX_SAFE_INTEGER,
      createdAt: Number(h.createdAt) || 0,
    });
  }
  if (!items.length) return null;

  const title = String(book.meta?.title ?? '').trim() || '未命名';
  const author = String(book.meta?.author ?? '').trim();
  const head: string[] = ['---', `title: ${yamlStr(title)}`];
  if (author) head.push(`author: ${yamlStr(author)}`);
  head.push(`bookId: ${yamlStr(book.id)}`);
  head.push('type: excerpt');
  head.push(`exported: ${formatDay(now)}`);
  head.push('---');

  const body: string[] = ['', `# ${title}`, ''];
  /* 读到几成写一行：它不是知识，是让检索到这段时知道「当时读到哪」的上下文
     （方案里的「阅读记录跟着这篇笔记一起走」）。 */
  const percent = Math.round((Number(book.reading?.position?.percent) || 0) * 100);
  if (percent > 0) body.push(`读到 ${percent}%`, '');
  for (const g of grouped(items)) {
    body.push(`## ${oneLine(g.title)}`, '');
    for (const it of g.items) {
      if (it.text) body.push(`> ${it.text}`);
      if (it.comment) body.push(`> 想法：${it.comment}`);
      body.push('');
    }
  }
  return { path: kbNotePath(book), text: `${head.join('\n')}\n${body.join('\n')}` };
}
