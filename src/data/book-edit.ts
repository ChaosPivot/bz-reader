/* ============================================================
 * bz-reader · 书籍信息编辑（data/book-edit.ts）
 *
 * 用户在书籍详情里改书名 / 作者 / 简介、上传替换封面（2026-11-25）。
 *
 * 三件事都在这里定口径：
 *   1. 手改过的字段要打标记，打开书时引擎读到的元数据不再覆盖它们
 *      （titleEdited 早就存在，作者与简介这两个标记是这一版补的）；
 *   2. 「还原默认信息」把书名退回文件名、作者与简介退回第一次手改前存的
 *      原书那一份（originAuthor / originDescription），三个标记一起清掉；
 *   3. 封面来源分三种：自定义 / 原书封面 / 没有原封面（TXT 的占位色块）。
 *
 * 纯函数，不碰 DOM、不碰 IO——写盘与选图在 shell 层做。
 * ============================================================ */
import type { ReaderBook } from './schema';

export interface MetaEditInput {
  title: string;
  author: string;
  description: string;
}

export type CoverSource = 'custom' | 'builtin' | 'none';

/* 输入上限：粘贴一段几万字的简介会把数据文件撑大、详情与导出变慢。
   前端 maxlength 挡正常输入，纯函数里再截一次兜底（脚本 / 导入路径）。 */
export const META_TITLE_MAX = 200;
export const META_AUTHOR_MAX = 200;
export const META_DESC_MAX = 2000;

/** 按字符截断（Array.from 让 emoji / 合成字符不被切成半个） */
function clipText(value: string, max: number): string {
  const chars = Array.from(String(value ?? '').trim());
  return chars.length > max ? chars.slice(0, max).join('') : chars.join('');
}

/** 三个输入统一去空白 + 截断，写库前必过 */
export function clampMetaInput(input: MetaEditInput): MetaEditInput {
  return {
    title: clipText(input.title, META_TITLE_MAX),
    author: clipText(input.author, META_AUTHOR_MAX),
    description: clipText(input.description, META_DESC_MAX),
  };
}

/**
 * 从书文件路径推出默认书名：去掉目录与扩展名。
 * 剪藏本是虚拟书（vaultPath 为空），返回空串——调用方保留当前书名。
 */
export function titleFromPath(book: ReaderBook): string {
  const p = (book.fileRef.vaultPath || '').trim();
  if (!p) return '';
  const base = p.split('/').pop() ?? '';
  return base.replace(/\.[^.]+$/, '');
}

/**
 * 把用户填的三项写进书，并给每项打上「手改过」标记。
 *
 * - 书名留空不写（书架上不能出现无名书），返回 false 时调用方按原值处理；
 * - 作者 / 简介允许清空：清空也是用户的选择，标记照样打上，引擎不再填回来；
 * - 三项都没变时返回 false，调用方免去重绘与落盘。
 */
export function applyMetaEdit(book: ReaderBook, input: MetaEditInput): boolean {
  const { title, author, description } = clampMetaInput(input);
  let changed = false;

  if (title && book.meta.title !== title) {
    book.meta.title = title;
    book.meta.titleEdited = true;
    changed = true;
  }
  if ((book.meta.author ?? '') !== author) {
    /* 第一次改作者时先留一份「原书的作者」，「还原默认信息」要回到它 */
    if (book.meta.originAuthor === undefined) book.meta.originAuthor = book.meta.author ?? '';
    book.meta.author = author;
    book.meta.authorEdited = true;
    changed = true;
  }
  if ((book.meta.description ?? '') !== description) {
    if (book.meta.originDescription === undefined) {
      book.meta.originDescription = book.meta.description ?? '';
    }
    book.meta.description = description;
    book.meta.descriptionEdited = true;
    changed = true;
  }

  if (changed) book.updatedAt = Date.now();
  return changed;
}

/**
 * 还原原书的默认信息：书名退回文件名，作者与简介退回原书那一份，三个标记一起清掉。
 *
 * 作者 / 简介取 `originAuthor` / `originDescription`（第一次手改前存的快照）。
 * 没有快照（1.7.3 之前就改过的书）时退回老口径：留空、清标记，等下次打开
 * 这本书由引擎把读到的值写回来。剪藏本没有文件名，书名保持不动。
 */
export function restoreMetaDefaults(book: ReaderBook): void {
  const fromPath = titleFromPath(book);
  if (fromPath && book.meta.clipBook !== true) book.meta.title = fromPath;
  book.meta.author = book.meta.originAuthor ?? '';
  book.meta.description = book.meta.originDescription ?? '';
  delete book.meta.titleEdited;
  delete book.meta.authorEdited;
  delete book.meta.descriptionEdited;
  book.updatedAt = Date.now();
}

/** 封面是不是用户上传替换的那张（标记与路径都在才算） */
export function isCustomCover(book: ReaderBook): boolean {
  return book.meta.coverEdited === true && !!book.meta.coverPath;
}

/**
 * 当前封面来源：
 *   custom  —— 用户上传的图；
 *   builtin —— 从书里解出来的原封面（EPUB / PDF 等）；
 *   none    —— 没有原封面（TXT），显示占位色块。
 */
export function coverSourceOf(book: ReaderBook): CoverSource {
  if (isCustomCover(book)) return 'custom';
  if (book.fileRef.format === 'txt' || book.fileRef.format === 'base') return 'none';
  return 'builtin';
}

/**
 * 「还原默认信息」时填进弹层的草稿（2026-11-30 review R2/R3）。
 *
 * 草稿式还原：点「还原默认信息」只把这三个值填进输入框、不写数据；
 * 用户点「保存」才真正落盘，点「取消」则什么都没发生。
 */
export function restoreDraftOf(book: ReaderBook): MetaEditInput {
  const fromPath = titleFromPath(book);
  return {
    /* 剪藏本没有文件名：书名保持当前值（与 restoreMetaDefaults 同口径） */
    title: fromPath && book.meta.clipBook !== true ? fromPath : book.meta.title ?? '',
    /* 作者 / 简介回到第一次手改之前存的原书那一份；没有快照就留空 */
    author: book.meta.originAuthor ?? '',
    description: book.meta.originDescription ?? '',
  };
}

/**
 * 弹层里有没有还没保存的修改。
 *
 * `pendingRestore` 也算脏：用户点了「还原默认信息」但还没点保存，
 * 这时关掉弹层同样会丢掉他的操作。关闭前的二次确认靠它。
 */
export function isMetaDirty(book: ReaderBook, draft: MetaEditInput, pendingRestore = false): boolean {
  if (pendingRestore) return true;
  return (
    String(draft.title ?? '').trim() !== String(book.meta.title ?? '').trim() ||
    String(draft.author ?? '').trim() !== String(book.meta.author ?? '').trim() ||
    String(draft.description ?? '').trim() !== String(book.meta.description ?? '').trim()
  );
}

/**
 * 保存编辑信息（点「保存」时调用）。
 *
 * 待还原状态（`pendingRestore`）下先还原默认信息（清三个标记），再把输入框
 * 里的值按普通编辑写回：用户还原后又改了字，改的那项会重新打上「已自定义」；
 * 没再改就保持「默认信息」。
 */
export function commitMetaEdit(book: ReaderBook, input: MetaEditInput, pendingRestore = false): boolean {
  if (!pendingRestore) return applyMetaEdit(book, input);
  restoreMetaDefaults(book);
  applyMetaEdit(book, input);
  /* 还原本身（清标记 / 改书名）就是一次写盘，调用方必须落盘 */
  return true;
}
