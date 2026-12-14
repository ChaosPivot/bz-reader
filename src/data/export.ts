/* ============================================================
 * bz-reader · 标注导出（data/export.ts）
 *
 * 一本书 → 一份 Markdown。导出的东西必须能当笔记直接用，而不是
 * 「数据 dump 到一个 .md 里」：
 *   · frontmatter 只留书名/作者/导出日/书摘标签/bookId，属性表不堆机器字段；
 *   · 按章节分组，组内按书中位置排——顺序乱了，读第二遍时对不上；
 *   · **每条摘录本身就是一条双链**，文字即链，点一下回到原文那一句；
 *   · 想法斜体一段压在引用下面，不写「想法：」前缀（每行都重复，像表单）。
 *
 * 三段导出（落盘 / 复制 / 弹层预览）共用 buildNotesBody：以前各写各的，
 * 同一本书在三个入口是三种样子。落盘比正文多了 frontmatter、一对插件标记
 * 和标记之后的保留区（`appendBookNote` 往那里追加）。
 *
 * 四条不做的事：
 *   1. **不覆盖别人的笔记**。同名文件若既没有本插件的标记、也不是旧版
 *      「书名 + 引文」那种结构，改名让开（`书名 (2).md`）。用户手写的
 *      读书笔记被一次导出冲掉是灾难。
 *   2. **导出整份重写，追加只进保留区**。划线增删改之后，追加会让同一段
 *      原文在文件里出现两遍，用户没法判断哪条是删掉的——所以导出永远重算
 *      标记之间的生成区；「存笔记 / AI 归档」只写结束标记之后的保留区。
 *      两条路互不覆盖，靠的就是这条界线。
 *   3. **不碰原文**。摘录里带 `>`、`#`、`*` 一律不转义（引用块里是安全的），
 *      但会把换行压平——多行摘录在 blockquote 里会断成两块，读起来像两条。
 *   4. **不在链接里塞全文**。别名是原文，`t=` 只带 20 字定位片段：
 *      两处都放全文，一条划线的链接会长到没法读。
 * ============================================================ */
import type { App } from 'obsidian';
import type { KbLink, ReaderBook } from './schema';
import type { ReaderSettings } from './settings';
import { exportDirOf } from './settings';
import { LEGACY_EXPORT_DIR } from '../core/plugin-path';
import { bookmarksOf, highlightsOf } from './notes';
import { kbLinkMarkdown } from './kb-link';
import { wikilinkOf, wikilinkTo } from './wikilink';
import { builtinTemplate, renderExportItem, templateVarsOf } from './link-template';
import { isPdfLocator, pdfLocatorPage } from '../engine/pdf/locator';
import { t } from '../i18n';
import { upsertAiLogBlock } from './ai-save';

/** 导出文件第一行。再次导出靠它判断「这份是不是我们写的」 */
const MARK = '<!-- bz-reader:export -->';

/**
 * 生成区结束标记（2026-12-09）。
 *
 * 一份笔记分两段：标记之间由插件整份重算（划线、书签、阅读记录），
 * 标记之后的「保留区」原样不动——书摘「存笔记」、AI 对话归档、
 * 用户自己写在末尾的批注都在那里。没有这条界线，导出一次就会把
 * 追加进去的内容静默冲掉（用户反馈 fb-20261209-bili-01）。
 */
const END_MARK = '<!-- /bz-reader:export -->';

/** 写笔记只需要这三样：书 ID 用来认文件，书名用来起名，作者写进头部 */
export interface BookNoteRef {
  id: string;
  title: string;
  author?: string;
}

/** 这本书的笔记落在哪、保留区里已有什么 */
export interface BookNoteTarget {
  /** vault 相对路径 */
  path: string;
  /** 结束标记之后的内容（用户手写 + 追加），导出时原样保留 */
  tail: string;
  exists: boolean;
}

export interface ExportResult {
  /** vault 相对路径 */
  path: string;
  highlights: number;
  bookmarks: number;
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function ymd(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function stamp(ts: number): string {
  const d = new Date(ts);
  return `${ymd(ts)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 秒数 → 「1 小时 2 分」/「62 分」/「45 秒」；0 返回空串 */
export function durationText(seconds: number): string {
  const s = Math.max(0, Math.round(seconds || 0));
  if (!s) return '';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (h && m) return `${h} 小时 ${m} 分`;
  if (h) return `${h} 小时`;
  if (m) return `${m} 分`;
  return `${s} 秒`;
}

/**
 * 阅读记录块（2026-11-18）。
 *
 * 把 read 追踪数据写进导出的 Markdown，让书摘在换库/迁移时把「什么时候读的、
 * 读了多久、每章花多久」一起带走。只写真实存在的数据：首读/末读/累计时长/
 * 会话数/每章时长/各次会话。一条数据都没有就返回空串（不写空小节）。
 */
export function buildReadingRecord(book: ReaderBook): string {
  const st = book.reading.stats;
  const sessions = book.reading.sessions ?? [];
  const chapterSeconds = book.reading.chapterSeconds;
  const lines: string[] = [];

  if (st.startReadTime) lines.push(`- 首次打开：${ymd(st.startReadTime)}`);
  if (st.lastReadTime) lines.push(`- 最近阅读：${ymd(st.lastReadTime)}`);
  const total = durationText(st.totalReadTime);
  if (total) lines.push(`- 累计时长：${total}`);
  if (st.completedTime) lines.push(`- 读完：${ymd(st.completedTime)}`);
  if (sessions.length) lines.push(`- 阅读会话：${sessions.length} 次`);

  if (chapterSeconds && Object.keys(chapterSeconds).length) {
    lines.push('- 每章时长：');
    for (const [name, sec] of Object.entries(chapterSeconds)) {
      const dur = durationText(sec);
      if (dur) lines.push(`  - ${oneLine(name)}：${dur}`);
    }
  }

  if (sessions.length) {
    lines.push('- 会话明细：');
    sessions.forEach((s, i) => {
      const dur = durationText(s.durationSeconds);
      const pct = typeof s.percent === 'number' ? ` · 读到 ${Math.round(s.percent * 100)}%` : '';
      const chapter = s.chapterTitle ? ` · ${oneLine(s.chapterTitle)}` : '';
      const interrupt = s.interruptions ? ` · 中断 ${s.interruptions} 次` : '';
      lines.push(`  - ${i + 1}. ${stamp(s.start)}${chapter}${pct}${interrupt} · ${dur || '—'}`);
    });
  }

  if (!lines.length) return '';
  return ['## 阅读记录', '', ...lines, ''].join('\n');
}

/**
 * YAML 双引号值。
 *
 * 换行必须压平：dc:title / dc:creator 来自导入的 EPUB（外部文件，不可信），
 * `title: "x"\n恶意键: 1` 能截断引号串、注入 frontmatter，甚至用 `---` 提前
 * 结束整个头部。书名里的换行本来也没有保留意义。
 */
export function yamlStr(v: string): string {
  const one = String(v ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n+/g, ' ');
  return `"${one.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

/** Windows 上「有名字也不能用」的那些：带扩展名一样被系统挡住 */
const WIN_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/**
 * 文件名里不能出现的字符。斜杠留着会变成目录，必须换掉。
 *
 * 另外三件事，都是「文件在 vault 里建不出来 / 建到别处」的真实故障：
 *   · Windows 保留名（`CON` / `NUL` / `COM1`…）：`CON.md` 在 Windows 上写不进去，
 *     导出直接抛错，用户只看到「导出失败」；
 *   · 控制字符：换行会把文件名断成两截，`\u0000` 让整个 write 抛；
 *   · 结尾的点和空格：Windows 会静默吃掉，`书.` 和 `书` 变成同一个文件。
 *
 * 首尾的点也一并去掉：`..` / `.hidden` 不想让导出悄悄写出隐藏文件。
 *
 * 导出给 shell 复用（`appendToExport` 追加导出到同一个目录），两处规则必须
 * 一模一样——否则同一本书在两个入口下会落成两个文件名，用户看到两份笔记。
 */
export function safeName(name: string, fallback = '未命名'): string {
  const s = Array.from(String(name ?? ''))
    /* 控制字符逐个换空格，不写成正则：`no-control-regex` 会拦它，
       而这里本来也不需要正则（字符集只有 32 个码位）。 */
    .map((ch) => (ch.codePointAt(0)! < 0x20 ? ' ' : ch))
    .join('')
    .replace(/[\\/:*?"<>|]/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+|[.\s]+$/g, '')
    .slice(0, 80)
    .replace(/^[.\s]+|[.\s]+$/g, '');
  if (!s) return fallback;
  return WIN_RESERVED.test(s) ? `_${s}` : s;
}


/** 多行摘录压成一行：引用块里换行会被当成两段 */
export function oneLine(text: string): string {
  let s = text.replace(/[ \t]*\n[ \t]*/g, ' ').replace(/[ \t]{2,}/g, ' ').trim();
  // 中文之间的换行不该变成空格：`她转过身， 没有回头` 读起来像多打了个空格。
  // 只在两侧都是全角字符时吃掉这个空格，英文单词之间照旧保留。
  s = s.replace(/([\u3000-\u303f\u4e00-\u9fff\uff00-\uffef])\s+(?=[\u3000-\u303f\u4e00-\u9fff\uff00-\uffef])/g, '$1');
  return s;
}

interface Group {
  key: string;
  title: string;
  order: number;
  items: Array<{ text: string; comment?: string; kb?: KbLink[]; createdAt: number; cfi?: string; color?: string }>;
}

/**
 * 想法的 Markdown 形态。
 *
 * 大多数想法是纯文字，用斜体让它比摘录轻一档；但想法里**本来就写了**
 * `*` / `_` / 反引号的（用户自己在强调、写代码），再包一层斜体会把
 * 他的格式弄乱，这种原样输出。
 */
function ideaLine(comment: string): string {
  const one = oneLine(comment);
  return /[*_`]/.test(one) ? one : `*${one}*`;
}

/**
 * 一本书的正文（不含 frontmatter）。
 *
 * 落盘、复制到剪贴板、弹层预览都调这一个函数：同一本书不管从哪个入口
 * 出去，排版和双链都得一模一样。
 */
export function buildNotesBody(book: ReaderBook, settings: ReaderSettings): string {
  /* 模板只算一次：custom 读用户字符串，其余读内置。默认 simple 保持老路径
     （无 createdAt 时不写时间行），老用户升级后导出一个字节都不变。 */
  const tplId = settings.exportTemplate ?? 'simple';
  const tplText = tplId === 'custom' ? settings.exportTemplateCustom : builtinTemplate(tplId);
  const useTemplate = tplId !== 'simple';
  const highlights = highlightsOf(book);
  const bookmarks = bookmarksOf(book);
  const percent = Math.round((book.reading.position.percent || 0) * 100);
  const author = book.meta.author?.trim() || '';

  const lines: string[] = [];
  lines.push(`# ${oneLine(book.meta.title)}`);
  lines.push('');

  /* 元信息是一行正文，不再走 frontmatter：属性表每多一行，打开笔记第一眼
     就多一块机器字段。读到几成、几条，这一行看得更直接。 */
  const sub = [oneLine(author || ''), `读到 ${percent}%`, `${highlights.length} 条划线`, bookmarks.length ? `${bookmarks.length} 个书签` : '']
    .filter(Boolean)
    .join(' · ');
  lines.push(sub);
  lines.push('');

  /* 按章分组：章号相同归一组；没有章号的（老数据、TXT）统一落到最后 */
  const groups = new Map<string, Group>();
  for (const h of highlights) {
    const title = (h.chapterTitle || '').trim() || '未标注章节';
    const index = typeof h.chapterIndex === 'number' ? h.chapterIndex : Number.MAX_SAFE_INTEGER;
    const key = `${index}\u0000${title}`;
    let g = groups.get(key);
    if (!g) {
      g = { key, title, order: index, items: [] };
      groups.set(key, g);
    }
    g.items.push({
      text: oneLine(h.text),
      comment: h.comment?.trim(),
      kb: h.kb,
      createdAt: h.createdAt,
      cfi: h.cfiRange,
      color: h.color,
    });
  }

  const ordered = [...groups.values()].sort((a, b) => a.order - b.order);
  for (const g of ordered) {
    g.items.sort((a, b) => a.createdAt - b.createdAt);
  }

  for (const g of ordered) {
    if (!g.items.length) continue;
    /* 章标题可能带换行（EPUB 里标题常被拆成两行），直接插进 `## ` 会把
       下面那半句变成正文段落（P3-08）。压成一行再进标题。 */
    lines.push(`## ${oneLine(g.title)}`);
    lines.push('');
    g.items.forEach((it) => {
      /* 摘录自己就是双链，别名用原文：点文字跳回原文那一句。
         EPUB 走 `bzr-cfi=…`，PDF 走 `page=…&bzr=…`，都由 wikilink 那层拼。 */
      const link = wikilinkOf(book, {
        text: it.text,
        cfiRange: it.cfi,
        chapterTitle: g.title,
        color: it.color,
      });
      if (useTemplate) {
        /* 新模板：把这一条的全部变量交给纯函数渲染，PDF 有页码就带上，
           EPUB 没有页码就退回章节名（见 templateVarsOf，不编假页码）。 */
        const page = it.cfi && isPdfLocator(it.cfi) ? pdfLocatorPage(it.cfi) ?? undefined : undefined;
        const vars = templateVarsOf({
          book,
          chapter: g.title,
          quote: it.text,
          link: link || it.text,
          createdAt: it.createdAt,
          page,
        });
        lines.push(renderExportItem(tplText, vars));
      } else {
        /* 默认路径原样保留：摘录双链一行 + 有时间才写时间行。 */
        lines.push(`> ${link || it.text}`);
        if (it.createdAt) {
          lines.push(`> ↳ ${stamp(it.createdAt)}`);
        }
      }
      if (settings.exportComments && it.comment) {
        lines.push('');
        lines.push(ideaLine(it.comment));
      }
      /* 知识盒链接单独一行：它不算想法（导出时不受「带想法」开关影响——
         没有这一行，导出到库里的笔记就看不出这段存过名词 / 段落了）。 */
      for (const kb of it.kb ?? []) {
        const kbText = kbLinkMarkdown(kb.path);
        if (!kbText) continue;
        lines.push('');
        lines.push(`${t(kb.kind === 'term' ? 'export.kb.term' : 'export.kb.passage')}：${kbText}`);
      }
      lines.push('');
    });
  }

  if (bookmarks.length) {
    lines.push('## 书签');
    lines.push('');
    const sorted = [...bookmarks].sort((a, b) => (a.percent || 0) - (b.percent || 0));
    for (const b of sorted) {
      const p = `${Math.round((b.percent || 0) * 100)}%`;
      // 书签标签同理：带换行会把一条列表拆成两条（P3-08）
      const label = b.label ? oneLine(b.label) : '';
      const where = b.chapterTitle ? oneLine(b.chapterTitle) : '';
      /* 书签也带双链：按 CFI + 百分比跳回那一段。别名优先用章节名，没有
         章节名（老数据）就用百分比——总之别名不能空，空着 wikilinkTo 会把
         整条链接丢掉。没有章节名时也不再重复写一遍 `**34%**`。 */
      const alias = where || p;
      const link = wikilinkTo(book, { cfi: b.cfi, pct: b.percent, chapter: b.chapterTitle?.trim() || undefined }, alias) || alias;
      const parts = [where ? `**${p}**` : '', link, label].filter(Boolean);
      lines.push(`- ${parts.join(' · ')}`);
    }
    lines.push('');
  }

  if (!highlights.length && !bookmarks.length) {
    lines.push('_这本书还没有划线或书签。_');
    lines.push('');
  }

  /* 阅读记录放最后：前面的摘录/书签才是主体，追踪数据是附注。 */
  const record = buildReadingRecord(book);
  if (record) lines.push(record);

  return lines.join('\n');
}

/**
 * frontmatter：书名 / 作者 / 导出日 / 书摘标签 / 书 ID。
 *
 * bookId 是「同名书认领自己那份导出」的唯一依据（A-16）：两本都叫《活着》
 * 时，只按书名找文件会让后导出的那本覆盖前一本。放最后一行：机器字段，
 * 人看笔记时先看到书名和作者。
 *
 * 导出与「存笔记」新建文件共用这一份头部，两边写出来的字段一个字不差。
 */
function noteFrontmatter(ref: BookNoteRef, now: number): string[] {
  const author = String(ref.author ?? '').trim();
  const head: string[] = ['---', `title: ${yamlStr(ref.title)}`];
  if (author) head.push(`author: ${yamlStr(author)}`);
  head.push(`exported: ${ymd(now)}`, 'tags:', '  - 书摘', `bookId: ${yamlStr(ref.id)}`, '---');
  return head;
}

/**
 * 一份笔记的「头 + 生成区 + 结束标记」。`body` 为空时就是新建文件用的空壳。
 *
 * 导出与「存笔记」新建文件共用这一份拼装：标记的位置、空行数量两边一致，
 * 不会一边写三个换行、另一边写两个。
 */
function noteHeadOf(ref: BookNoteRef, body: string, now = Date.now()): string {
  const head = noteFrontmatter(ref, now);
  head.push(MARK);
  return `${head.join('\n')}\n${body ? `\n${body}\n` : ''}${END_MARK}\n`;
}

export function buildNotesMarkdown(book: ReaderBook, settings: ReaderSettings, now = Date.now()): string {
  const ref: BookNoteRef = { id: book.id, title: book.meta.title, author: book.meta.author };
  /* 结束标记收在正文末尾：之后的保留区（存笔记 / AI 归档 / 用户批注）
     下次导出原样保留。 */
  return noteHeadOf(ref, buildNotesBody(book, settings), now);
}

/** 取 frontmatter 段；没有头部就是空串（正文里恰好以 bookId: 开头的行不算） */
function frontmatterOf(text: string): string {
  if (!text.startsWith('---')) return '';
  const end = text.indexOf('\n---', 3);
  return end < 0 ? '' : text.slice(0, end);
}

/** 从已有导出里读回 bookId；没有就是空串（旧版导出、别人的笔记） */
function bookIdOf(text: string): string {
  const m = /^bookId:\s*(.+)$/m.exec(frontmatterOf(text));
  if (!m) return '';
  let v = m[1].trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    v = v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  } else if (v.length >= 2 && v.startsWith("'") && v.endsWith("'")) {
    v = v.slice(1, -1).replace(/''/g, "'");
  }
  return v;
}

/**
 * 导出目录规范化（2026-12-09）：`''` 与 `'/'` 都是库根。
 *
 * 以前导出与「存笔记」各洗各的：`'/'` 在导出处是库根、在存笔记处被换回
 * 默认目录；`a/../b` 在导出处原样拼进路径、在存笔记处被洗成 `b`。同一本书
 * 两个入口落到两个地方，用户看到两份笔记。现在只有这一份规则。
 *
 * 与 `data/settings.ts` 的 `cleanDir` 同口径：`. / .. /` 点开头的段一律丢掉，
 * 目录只能落在库里。
 */
export function normalizeExportDir(raw: string): string {
  const s = String(raw ?? '')
    .replace(/\\/g, '/')
    .trim();
  if (!s || s === '/') return '';
  const segs = s
    .split('/')
    .map((x) => x.trim())
    .filter((x) => !!x && x !== '.' && x !== '..' && !x.startsWith('.'));
  return segs.join('/');
}

/**
 * 按结束标记切成「生成区 / 保留区」两段；行尾统一成 LF。
 *
 * 正文里恰好出现同样一行也不怕：认的是**最后一个**结束标记——生成区由
 * 我们写，保留区在后面，只有用户把标记原样打进正文才会被误认，代价也只是
 * 那一段被当成保留区留着。
 */
function splitManaged(text: string): { head: string; tail: string } {
  const doc = String(text ?? '').replace(/\r\n?/g, '\n');
  const at = doc.lastIndexOf(END_MARK);
  if (at < 0) return { head: doc, tail: '' };
  return {
    head: doc.slice(0, at + END_MARK.length),
    tail: doc
      .slice(at + END_MARK.length)
      .replace(/^\n+/, '')
      .trimEnd(),
  };
}

/** 保留区的内容（导出时原样搬回去） */
function tailOf(text: string): string {
  return splitManaged(text).tail;
}

/**
 * 旧版落盘文件（2026-12-09 迁移）。
 *
 * 升级前有三条路写笔记，全都不带 bookId：
 *   · 书摘「存笔记」：`# 书名` + 若干 `「引文」/— 出处` 块；
 *   · AI 浮框「归档」：`# 书名` + AI 对话块（含 ai-log 标记）；
 *   · AI 会话「导出」：只有 AI 对话块，连标题都没有。
 * 导出认不出它们，于是让位成 `书名 (2).md`——用户报的两份文件就是这么来的。
 *
 * 认领条件写得很窄：要么第一行是本书的 `# 标题`，要么内容带本插件的
 * ai-log 标记。完全空白的文件**不让位也不要**：没有归属证据，可能是用户
 * 自己建的空占位。
 */
function isLegacyNote(text: string, title: string): boolean {
  const doc = String(text ?? '').replace(/\r\n?/g, '\n');
  if (!doc.trim()) return false;
  if (doc.trimStart().startsWith('---')) return false;
  /* AI 落盘块自带插件标记，标题在不在都能认 */
  if (doc.includes('<!-- bz-reader:ai-log')) return true;
  const lines = doc.split('\n');
  const head = (lines[0] ?? '').trim();
  if (!head.startsWith('# ') || !head.includes(title.trim())) return false;
  const rest = doc.slice(doc.indexOf(head) + head.length).trim();
  if (!rest) return true;
  return /^「[\s\S]*?」$/m.test(rest) && /^— .+$/m.test(rest);
}

/** 旧版存笔记文件的正文（去掉第一行标题，标题由新模板重新写） */
function legacyTailOf(text: string): string {
  const lines = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  if ((lines[0] ?? '').trim().startsWith('# ')) lines.shift();
  return lines.join('\n').trim();
}

type Claim = 'own' | 'legacy' | 'foreign';

function claimOf(text: string, ref: BookNoteRef): Claim {
  if (text.includes(MARK)) {
    const id = bookIdOf(text);
    /* 旧版导出没有 bookId：认。有 bookId 但不是这本（同名书）的：让开，
       否则《活着》两本会互相覆盖对方的导出。 */
    return !id || id === ref.id ? 'own' : 'foreign';
  }
  return isLegacyNote(text, ref.title) ? 'legacy' : 'foreign';
}

/** 进程内认领缓存：按 adapter 隔离（换库 / 换实例不会串），文件被动过再重找 */
const notePathCache = new WeakMap<object, Map<string, string>>();

function cacheFor(adapter: object): Map<string, string> {
  let m = notePathCache.get(adapter);
  if (!m) {
    m = new Map();
    notePathCache.set(adapter, m);
  }
  return m;
}

/**
 * 按书 ID 扫目录（改名 / 换目录之后按名字找不到时用一次）。
 *
 * 只在候选名全部落空时才走。优先问 `metadataCache`（内存里的 frontmatter，
 * 不读盘）；拿不到缓存（刚启动 / 测试桩）才逐个读文件，最多读 800 个——
 * 再大的库宁可多出一份 `(2)`，也不让一次存笔记卡上几秒。
 */
async function scanOwn(app: App, dir: string, bookId: string): Promise<string | null> {
  const adapter = app.vault.adapter;

  /* 1) metadataCache：Obsidian 已经解析过的 frontmatter，零 IO */
  try {
    const inDir = (app.vault.getMarkdownFiles?.() ?? []).filter((f) =>
      dir ? f.path.startsWith(`${dir}/`) : !f.path.includes('/'),
    );
    for (const file of inDir) {
      const fm = app.metadataCache?.getFileCache?.(file)?.frontmatter;
      if (fm && String(fm.bookId ?? '') === bookId) return file.path;
    }
  } catch {
    /* 测试桩 / 刚启动：没有 vault 或 metadataCache，走下面读文件 */
  }

  /* 2) 读文件兜底 */
  let files: string[] = [];
  try {
    const listed = await adapter.list(dir);
    files = listed.files.filter((f) => f.toLowerCase().endsWith('.md'));
  } catch {
    return null;
  }
  if (!files.length || files.length > 800) return null;
  for (const path of files) {
    let text = '';
    try {
      text = await adapter.read(path);
    } catch {
      continue;
    }
    if (text.includes(MARK) && bookIdOf(text) === bookId) return path;
  }
  return null;
}

/**
 * 这本书的笔记文件在哪（2026-12-09）。
 *
 * 所有写笔记的入口——导出、书摘「存笔记」、AI 浮框归档、AI 会话导出——
 * 都必须先问这一个函数，不再各自拼路径。
 *
 * 认领顺序：
 *   1. `<书名>.md`、`<书名> (2).md` … 里带插件标记且书 ID 对得上的；
 *   2. 候选名全落空时扫目录，按 bookId 找回被改过名的旧文件；
 *   3. 都没有才给一个新路径。旧版存笔记那种「书名 + 引文」文件也认领，
 *      内容原样搬进保留区——用户报的升级后两份就是这么消掉的。
 *
 * `dirOverride` 给「AI 对话」子目录用：那边同样按书 ID 认领，同名书不会串。
 */
export async function resolveBookNote(
  app: App,
  ref: BookNoteRef,
  settings: ReaderSettings,
  dirOverride?: string,
): Promise<BookNoteTarget> {
  const dir = normalizeExportDir(dirOverride ?? exportDirOf(settings));
  const adapter = app.vault.adapter;
  const base = safeName(ref.title, t('common.untitled'));
  const cache = cacheFor(adapter);
  const key = `${dir}\u0000${ref.id}`;

  const describe = async (path: string): Promise<BookNoteTarget | null> => {
    let text = '';
    try {
      text = await adapter.read(path);
    } catch {
      return null;
    }
    const claim = claimOf(text, ref);
    if (claim === 'foreign') return null;
    return {
      path,
      tail: claim === 'legacy' ? legacyTailOf(text) : tailOf(text),
      exists: true,
    };
  };

  /* 缓存命中：上一次已经认过这份文件。存在性再确认一次，用户手动删了就重找。 */
  const cached = cache.get(key);
  if (cached) {
    const hit = await describe(cached);
    if (hit) return hit;
    cache.delete(key);
  }

  let firstFree = '';
  for (let n = 1; n <= 50; n += 1) {
    const path = joinPath(dir, n === 1 ? `${base}.md` : `${base} (${n}).md`);
    if (!(await adapter.exists(path))) {
      if (!firstFree) firstFree = path;
      continue;
    }
    const hit = await describe(path);
    if (hit) {
      cache.set(key, hit.path);
      return hit;
    }
  }

  /* 名字全落空不等于「这本书没有笔记」：书名改过、文件被挪过都可能。 */
  if (ref.id) {
    const found = await scanOwn(app, dir, ref.id);
    if (found) {
      const hit = await describe(found);
      if (hit) {
        cache.set(key, hit.path);
        return hit;
      }
    }
  }

  /* 旧布局归并（2026-12-14）：导出目录已经跟数据根走了，但旧
     `bz-reader/notes` 里还留着这本书的笔记。找到就搬进当前目录——
     不搬就会在用户眼里变成「导出一次生成两份同名笔记」。
     只在主导出目录认领；AI 对话子目录（dirOverride）不碰。 */
  if (ref.id && !dirOverride) {
    const adopted = await adoptLegacyNote(app, ref, dir, firstFree);
    if (adopted) {
      const hit = await describe(adopted);
      if (hit) {
        cache.set(key, hit.path);
        return hit;
      }
    }
  }

  const path = firstFree || joinPath(dir, `${base} (${Date.now()}).md`);
  cache.set(key, path);
  return { path, tail: '', exists: false };
}

/** 旧版固定导出目录：只读认领用，不再往这里写新笔记 */
const LEGACY_NOTE_DIRS = [LEGACY_EXPORT_DIR];

/**
 * 把旧导出目录里的同一本书搬进当前目录（2026-12-14）。
 *
 * 按 bookId 认，不按文件名：用户改过书名、手动挪过文件都还能找回来。
 * 目标重名时先试原名，再让位到 `书名 (2).md`；认领失败不报错，走新建。
 */
async function adoptLegacyNote(
  app: App,
  ref: BookNoteRef,
  dir: string,
  preferred: string,
): Promise<string> {
  const adapter = app.vault.adapter;
  for (const legacy of LEGACY_NOTE_DIRS) {
    if (!legacy || legacy === dir) continue;
    if (!(await adapter.exists(legacy).catch(() => false))) continue;
    const found = await scanOwn(app, legacy, ref.id);
    if (!found) continue;

    const name = found.split('/').pop() || `${safeName(ref.title, t('common.untitled'))}.md`;
    const stem = name.replace(/\.md$/i, '');
    let dest = joinPath(dir, name);
    if (await adapter.exists(dest).catch(() => false)) {
      dest = preferred && !(await adapter.exists(preferred).catch(() => false)) ? preferred : '';
      if (!dest) {
        for (let n = 2; n <= 50; n += 1) {
          const candidate = joinPath(dir, `${stem} (${n}).md`);
          if (!(await adapter.exists(candidate).catch(() => false))) {
            dest = candidate;
            break;
          }
        }
      }
      if (!dest) continue;
    }

    await ensureDir(app, dir);
    try {
      const file = app.vault.getAbstractFileByPath?.(found);
      if (file && app.fileManager?.renameFile) {
        await app.fileManager.renameFile(file, dest);
      } else {
        await adapter.rename(found, dest);
      }
      return dest;
    } catch {
      /* 搬不动就交给新路径，至少不会再写第二份到旧目录 */
    }
  }
  return '';
}

/** 空目录 = 库根。直接拼 `${dir}/${name}` 会得到 `/书.md`（绝对路径），写不进去 */
function joinPath(dir: string, name: string): string {
  return dir ? `${dir}/${name}` : name;
}

/** 最终路径是否老老实实落在导出目录里（书名已被 safeName 洗过，这里是门闩） */
function insideDir(path: string, dir: string): boolean {
  if (path.split('/').includes('..')) return false;
  return dir ? path.startsWith(`${dir}/`) : !path.includes('/');
}

/** 逐段建目录（已存在的段跳过；并发建目录时 mkdir 抛 already exists 也吞掉） */
export async function ensureDir(app: App, dir: string): Promise<void> {
  const adapter = app.vault.adapter;
  const parts = dir.split('/').filter(Boolean);
  let acc = '';
  for (const part of parts) {
    acc = acc ? `${acc}/${part}` : part;
    if (!(await adapter.exists(acc))) {
      try {
        await adapter.mkdir(acc);
      } catch {
        /* 并发建目录时可能already exists，忽略 */
      }
    }
  }
}

/**
 * 导出并落盘。调用方负责提示结果（这里不弹通知，保持数据层不碰 UI）。
 * 没有划线也没有书签时返回 null——不生成一份只有标题的空笔记。
 */
export async function exportBookNotes(
  app: App,
  book: ReaderBook,
  settings: ReaderSettings,
  now = Date.now(),
): Promise<ExportResult | null> {
  const highlights = highlightsOf(book);
  const bookmarks = bookmarksOf(book);
  if (!highlights.length && !bookmarks.length) return null;

  const dir = normalizeExportDir(exportDirOf(settings));
  const ref: BookNoteRef = { id: book.id, title: book.meta.title, author: book.meta.author };
  const target = await resolveBookNote(app, ref, settings);
  if (!insideDir(target.path, dir)) throw new Error(`bad export path: ${target.path}`);
  await ensureDir(app, dir);
  const head = buildNotesMarkdown(book, settings, now);
  /* 保留区原样跟着走：书摘「存笔记」、AI 归档、用户手写批注都在结束标记之后。
     重写只覆盖生成区，所以追加进去的内容不会在导出时消失。 */
  const tail = target.tail.trim();
  const text = tail ? `${head}\n${tail}\n` : head;
  /* 原子写（P3-19）：直接 `adapter.write` 是「打开正本、截断、写入」，
     中途崩溃/盘满就留半截 Markdown。先写 .tmp 再改名，要么旧要么新。
     rename 不覆盖目标的平台（部分移动端）退回就地写。 */
  const tmp = `${target.path}.tmp`;
  try {
    await app.vault.adapter.write(tmp, text);
    await app.vault.adapter.rename(tmp, target.path);
  } catch {
    await app.vault.adapter.write(target.path, text);
    await app.vault.adapter.remove(tmp).catch(() => undefined);
  }
  return { path: target.path, highlights: highlights.length, bookmarks: bookmarks.length };
}

/**
 * 追加一段进这本书的笔记（书摘「存笔记」/ AI 浮框归档 / AI 会话导出共用）。
 *
 * 三条规矩：
 *   1. 文件先过 `resolveBookNote`——同一本书永远不会因为入口不同而多出一份；
 *   2. 新建时写完整头部（书 ID + 开始/结束标记），从第一天起就认得回来；
 *   3. 内容一律写进结束标记之后的保留区，导出整份重算时不会被冲掉。
 *
 * `chatId` 只管 AI 对话：同一场对话再归档时原地替换，不往后接第二份。
 *
 * `dir` 给「AI 对话」子目录用（默认就是设置里的导出目录）；换成别的目录
 * 时认领规则一模一样——同名书照样按书 ID 分开。
 */
export async function appendBookNote(
  app: App,
  ref: BookNoteRef,
  settings: ReaderSettings,
  block: string,
  opts: { chatId?: string; dir?: string } = {},
): Promise<string> {
  const chunk = String(block ?? '').trim();
  if (!chunk) return '';
  const dir = normalizeExportDir(opts.dir ?? exportDirOf(settings));
  const target = await resolveBookNote(app, ref, settings, dir);
  if (!insideDir(target.path, dir)) throw new Error(`bad export path: ${target.path}`);
  await ensureDir(app, dir);

  let current = '';
  if (target.exists) {
    try {
      current = await app.vault.adapter.read(target.path);
    } catch {
      current = '';
    }
  }

  let next: string;
  if (!current.trim()) {
    /* 新文件 / 空壳：写完整头部，内容直接落在保留区 */
    next = `${noteHeadOf(ref, '')}\n${chunk}\n`;
  } else if (current.includes(END_MARK)) {
    const { head, tail } = splitManaged(current);
    const merged = opts.chatId
      ? upsertAiLogBlock(tail, chunk, opts.chatId)
      : tail
        ? `${tail}\n\n${chunk}`
        : chunk;
    next = `${head}\n\n${merged}\n`;
  } else if (current.includes(MARK)) {
    /* 旧版导出：整份都是生成区。补上结束标记，把这次追加放到标记之后，
       下次导出只重算标记之前的部分。 */
    next = `${current.trimEnd()}\n${END_MARK}\n\n${chunk}\n`;
  } else {
    /* 旧版落盘（存笔记 / AI 归档）：换成带书 ID 的新头部，旧内容去掉标题后
       进保留区——不丢内容，也从此能被导出认领。同一场 AI 对话再归档时
       仍然原地替换，不在旧内容后面再叠一份。 */
    const legacy = legacyTailOf(current);
    const merged = opts.chatId
      ? upsertAiLogBlock(legacy, chunk, opts.chatId)
      : [legacy, chunk].filter(Boolean).join('\n\n');
    next = `${noteHeadOf(ref, '')}\n${merged}\n`;
  }

  await app.vault.adapter.write(target.path, next);
  return target.path;
}

/** 导出的文件最后一行写了什么，测试与「已导出」提示都要用 */
export function exportStampOf(markdown: string): string {
  const m = markdown.match(/^exported: (.+)$/m);
  return m ? m[1].trim() : '';
}

export { MARK as EXPORT_MARK, END_MARK as EXPORT_END_MARK, stamp as formatExportStamp, ymd as formatDay };
