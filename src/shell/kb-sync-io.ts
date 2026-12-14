/* ============================================================
 * bz-reader · 划线想法的知识库同步落盘（shell/kb-sync-io.ts）
 *
 * data/kb-sync.ts 只算「这篇笔记长什么样」；这里管五件事：
 *   1. **防抖**：划线是一次一次点的，每点一下重写整篇 + 重嵌整篇太浪费。
 *      攒 5 秒再写一次，按书分开计时（A 书的改动不该等 B 书）。
 *   2. **复查开关**：5 秒里用户完全可能把开关关掉，落笔前再问一次，
 *      不然「关了还在写」就成了用户抓得到的 bug。
 *   3. **原子写**：先写 .tmp 再改名，与导出同一套路——半截文件会被 bz 的
 *      索引当成正文切进去。
 *   4. **同名书不互相覆盖**：主路径已被另一本书占用时（frontmatter 的
 *      bookId 对不上），改用带 id 短码的备用路径。
 *   5. **清空即删**：这本书的划线想法都删光时，把镜像文件也删掉；
 *      留着会让索引里一直能搜到已经删掉的句子。
 *
 * 写失败一律静默：知识库同步是后台补强，不该因为一次 IO 失败在阅读时弹错
 * （与「失败要说人话」的取舍：这里说了一句也没人要看，下次划线 / 开书会再写）。
 * ============================================================ */
import type { App } from 'obsidian';
import { ensureDir } from '../data/export';
import { buildKbNote, KB_SYNC_DIR, kbNotePath, kbNotePathAlt, kbSyncDirOf } from '../data/kb-sync';
import { LEGACY_KB_DIR } from '../core/plugin-path';
import type { ReaderBook } from '../data/schema';

/** 攒多久写一次：太短会在快速划几句时连写，太长会让人以为「没同步」 */
export const KB_SYNC_DEBOUNCE_MS = 5000;

const pending = new Map<string, ReaderBook>();
const timers = new Map<string, number>();

type AppLike = App | null | undefined;

/** 主路径被别的书占着就换备用路径（读不到 / 没 bookId 都当自己的） */
async function targetPathOf(app: App, book: ReaderBook): Promise<string> {
  const dir = kbSyncDirOf();
  const primary = kbNotePath(book, dir);
  try {
    const adapter = app.vault?.adapter;
    if (!adapter) return primary;
    if (!(await adapter.exists(primary))) {
      /* 旧布局归并（2026-12-14）：镜像还在 `bz-reader/kb`、数据根已经
         改到别处时，先把它搬过来再写——否则 bz 会同时看见新旧两份。 */
      if (dir !== LEGACY_KB_DIR) {
        for (const legacy of [kbNotePath(book, LEGACY_KB_DIR), kbNotePathAlt(book, LEGACY_KB_DIR)]) {
          if (!(await adapter.exists(legacy).catch(() => false))) continue;
          /* 同名不同书：旧镜像可能是另一本书的（《活着》两本），不能搬过来
             再覆盖，留着让那本书自己认领。 */
          try {
            const head = String(await adapter.read(legacy)).slice(0, 600);
            const owner = /^bookId:\s*"([^"]*)"/m.exec(head);
            if (owner && owner[1] && owner[1] !== book.id) continue;
          } catch {
            /* 读不到就按自己的搬，至少不丢 */
          }
          await ensureDir(app, dir);
          await adapter.rename(legacy, primary).catch(() => undefined);
          break;
        }
      }
      return primary;
    }
    const text = String(await adapter.read(primary)).slice(0, 600);
    const match = /^bookId:\s*"([^"]*)"/m.exec(text);
    if (!match || !match[1] || match[1] === book.id) return primary;
    return kbNotePathAlt(book, dir);
  } catch {
    return primary;
  }
}

/** 安排一次同步：同一本书的多次改动合并成一次 */
export function kbSyncSchedule(
  app: AppLike,
  book: ReaderBook | null | undefined,
  isEnabled?: () => boolean,
): void {
  if (!app || !book) return;
  pending.set(book.id, book);
  const old = timers.get(book.id);
  if (old !== undefined) window.clearTimeout(old);
  const timer = window.setTimeout(() => {
    timers.delete(book.id);
    const target = pending.get(book.id);
    pending.delete(book.id);
    /* 落笔前复查：5 秒里可能已经关掉开关 / 退出高级版 */
    if (isEnabled && !isEnabled()) return;
    if (target) void kbSyncWrite(app, target);
  }, KB_SYNC_DEBOUNCE_MS);
  timers.set(book.id, timer);
}

/** 立刻写一次（打开开关 / 划完第一句后手动补） */
export async function kbSyncWrite(app: AppLike, book: ReaderBook | null | undefined): Promise<boolean> {
  if (!app || !book) return false;
  const adapter = app?.vault?.adapter;
  if (!adapter) return false;
  try {
    const note = buildKbNote(book);
    if (!note) {
      /* 划线想法都清空了：镜像跟着走，索引里不该还留着已删的句子 */
      await kbSyncDrop(app, book);
      return false;
    }
    await ensureDir(app, kbSyncDirOf());
    const path = await targetPathOf(app, book);
    const tmp = `${path}.tmp`;
    try {
      await adapter.write(tmp, note.text);
      await adapter.rename(tmp, path);
    } catch {
      /* rename 不覆盖目标的平台（部分移动端）：退回就地写 */
      await adapter.write(path, note.text);
      await adapter.remove(tmp).catch(() => undefined);
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * 开书时补一次：镜像不存在、或内容与当前划线对不上（恢复备份、跨设备同步过）
 * 才重写。内容一样就不动——重写会让 bz 的索引白重嵌一遍。
 */
export async function kbSyncEnsure(app: AppLike, book: ReaderBook | null | undefined): Promise<boolean> {
  if (!app || !book) return false;
  const adapter = app.vault?.adapter;
  if (!adapter) return false;
  const note = buildKbNote(book);
  if (!note) return false;
  try {
    const path = await targetPathOf(app, book);
    if (await adapter.exists(path)) {
      const current = await adapter.read(path);
      if (current === note.text) return false;
    }
  } catch {
    /* 读不到就当没有，走一次写 */
  }
  return kbSyncWrite(app, book);
}

/** 删镜像（真删书时用）：当前目录、备用名与旧版固定目录都清 */
export async function kbSyncDrop(app: AppLike, book: ReaderBook | null | undefined): Promise<void> {
  if (!app || !book) return;
  const adapter = app?.vault?.adapter;
  if (!adapter) return;
  const dir = kbSyncDirOf();
  const paths = [kbNotePath(book, dir), kbNotePathAlt(book, dir)];
  if (dir !== KB_SYNC_DIR) paths.push(kbNotePath(book, KB_SYNC_DIR), kbNotePathAlt(book, KB_SYNC_DIR));
  for (const path of paths) {
    try {
      if (await adapter.exists(path)) await adapter.remove(path);
    } catch {
      /* 删不掉就留着：下次同步会再走一遍覆盖 / 删除 */
    }
  }
}
