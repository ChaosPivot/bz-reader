/* ============================================================
 * bz-reader · 数据形状（data/schema.ts）
 *
 * 这份 JSON 是**对外契约**：bz 书库直接读 `<数据目录>/bz-reader.json`。
 * 插件按自己的命名存（`fileRef` / `comment` / `createdAt`），bz 侧自己做适配；
 * 这里保证的是「字段齐全、语义稳定」，不是与 weave-data.json 逐字同构。
 *
 * 外部消费点（bz 侧当前读的，2026-11-04 核对）：
 *   meta.title / meta.author / meta.wordCount / meta.subjects / meta.coverPath
 *   fileRef.vaultPath            ← 不是 file.vaultPath（旧注释写错过）
 *   reading.position.percent     ← 0..1（bz 侧 epubProgress 会归一）
 *   reading.stats.totalReadTime / lastReadTime / completedTime
 *   reading.sessions[].start / .end / .durationSeconds
 *   notes.highlights[]           ← 想法正文在 `comment`（不是 commentText）、
 *                                  时间在 `createdAt`（不是 createdTime）
 *   notes.excerpts[]             ← 是 highlights 的**同 id 镜像**，不是独立「想法」集合；
 *                                  bz 的 thinks 计数应改读 highlights 里 comment 非空的条数
 *
 * 冗余字段（现在没有消费者，打开书时顺手存下，为以后准备）：
 *   schemaVersion / lastPosition / position.chapterHref /
 *   sessions[].chapterIndex / chapterTitle / meta 的完整书目（出版社、语言、简介、
 *   ISBN、出版日期、丛书、副标题、章节数）。
 *
 * 三个反推出来的细节（别改）：
 *   1. sessions[].start 缺失或 ≤0 会被 bz 整条丢弃，**不要补 0**
 *      （补了会落到 1970-01 的幽灵月，热力图能翻到、连续天数被孤点干扰）
 *   2. 报告的 `duration` 由 durationSeconds 派生，不单独存
 *   3. `type: 'completed'` 由「有起止且时长 > 0」派生，不必自己写
 * ============================================================ */

export type BookFormat = 'epub' | 'txt' | 'mobi' | 'azw3' | 'fb2' | 'cbz' | 'pdf' | 'base';

/**
 * 业务数据格式版本。
 *
 * 2026-11-06（schemaVersion 3）：`fileRef.fingerprint` 开始真的写入。
 * 外部消费者忽略未知键即可；老数据没有它，读侧不受影响。
 *
 * 2026-11-19（schemaVersion 4）：`sessions[]` 增加 turns / mode / device /
 * ttsSeconds（统计页强化）。**只加可选字段，不改结构**，老数据与 bz 侧都
 * 按「没有就是不知道」处理，所以只是推一版版本号给外部消费者看。
 *
 * `version` 是「这份 JSON 能不能读」的版本；`schemaVersion` 是给**外部消费者**
 * （bz 书库）判断字段代际用的。两者分开：以后只加字段不改结构时，只推
 * schemaVersion，读侧不用动。
 */
export const SCHEMA_VERSION = 4;

/**
 * 一次阅读会话的最短时长（毫秒）：短于它的不记。
 *
 * 误触、闪进闪出会把会话分布打散。会话计时（engine/activity.ts）与强杀恢复
 * （data/live-session.ts）必须用同一个值——以前两处各写一个 30，口径会分叉。
 */
export const MIN_SESSION_MS = 30_000;

export interface BookMeta {
  title: string;
  /**
   * 用户在书架上改过名。改过之后打开书时不再用文件里的书名回填，
   * 否则「改名 → 重开 → 变回旧名」（真机反馈第 4 条）。
   * bz 侧读到不认识的键会忽略，不影响数据同构。
   */
  titleEdited?: boolean;
  /**
   * 用户在「编辑书籍信息」里手改过作者 / 简介（2026-11-25）。
   *
   * 与 titleEdited 同一个用途：打开书时引擎读到的元数据不再覆盖这两项，
   * 否则「改完 → 重开 → 变回原书的」。
   */
  authorEdited?: boolean;
  descriptionEdited?: boolean;
  /**
   * 手改之前的那一份作者 / 简介（2026-12-01）。
   *
   * 「还原默认信息」要回到原书信息，但用户一改，meta.author 就被覆盖了，
   * 原值再也没地方可找（引擎只在打开书时才重新解析）。所以在**第一次改**
   * 这两项之前把它们存一份：还原时直接用这个快照，不用等下次开书。
   * 没有这个字段（1.7.3 之前改过的书）时按老口径处理，还原后留空，
   * 等下次打开书由引擎回填。
   */
  originAuthor?: string;
  originDescription?: string;
  /**
   * 封面是用户上传替换的（2026-11-25）。
   *
   * 为真时 `coverPath` 指向 `<数据目录>/covers/custom-<id>.<ext>`，书架与详情
   * 直接用它；点「还原原版封面」清掉这个标记，回到书里解出来的那张
   * （TXT 这类没有原封面的回到占位色块）。
   */
  coverEdited?: boolean;
  author?: string;
  publisher?: string;
  language?: string;
  /** 正文字数（epub 由章节文本估算；txt 直接数） */
  wordCount?: number;
  /** 分类（bz 侧 subjects 通道，缺省归「未分类」）；来自 EPUB 的 dc:subject */
  subjects?: string[];
  /**
   * 封面图的 vault 相对路径（`<数据目录>/covers/<id>-<size>.<ext>`）。
   *
   * 由 shell/covers.ts 在第一次解出封面时回填。以前这个字段声明了却没有
   * 写入点，外部读这份数据就只能看到一片色块。
   */
  coverPath?: string;
  description?: string;
  isbn?: string;
  /** EPUB 的 dc:identifier 原串（`urn:isbn:` / `urn:uuid:` 等） */
  identifier?: string;
  /** 出版日期（dc:date，原串，可能带时间与时区） */
  publishDate?: string;
  /** 丛书名（belongsTo.series.name） */
  series?: string;
  /** 丛书中的卷次（belongsTo.series.position，原串——EPUB 允许 "2.2.1"） */
  seriesIndex?: string;
  /** 副标题（dc:title 里 title-type=subtitle 的那条） */
  subtitle?: string;
  /** 章节数（EPUB 的 spine 篇数；漫画等固定版式可能不准） */
  chapterCount?: number;
  /**
   * 剪藏成书标记（2026-11-13）。
   *
   * 书架据此显示「剪藏成书」徽标；阅读页据此加载侧车（章 ↔ 文章对照）、
   * 做进章已读与每章时长。外部消费者读到不认识的键会忽略，不影响数据同构。
   */
  clipBook?: boolean;
  /** 生成时收进的订阅源数 / 文章数（徽标与详情用） */
  clipSourceCount?: number;
  clipArticleCount?: number;
}

export interface BookFileRef {
  /** 书文件在 vault 里的相对路径 */
  vaultPath: string;
  format: BookFormat;
  /** 文件大小（字节），导入去重与统计用 */
  size?: number;
  /**
   * 内容指纹（`v1-…`，算法见 data/fingerprint.ts）。
   *
   * 2026-11-06 起真的算了：导入/扫描登记前先算，**同一指纹只允许一条记录**。
   * 以前这里有个同名字段但全仓没有一个写入点（2026-11-04 删掉）；现在它
   * 就是「同一份文件只能进书架一次」的依据，所以重新加回来。
   *
   * 老记录没有这个值：下次扫描到文件时补算（大文件超过 64MB 不补，退回
   * 按路径去重）。
   */
  fingerprint?: string;
  /**
   * 文件已经不在登记的路径上（被删/被移走）。
   *
   * 2026-11-06 从「运行时 as 断言字段」转正：打开书之前先看它，别等引擎
   * 读文件抛错；书架据此画失联角标。
   */
  fileMissing?: boolean;
}

export interface ReadingPosition {
  /** 0..1 */
  percent: number;
  /** EPUB CFI（重新定位的唯一依据；txt 用字符偏移） */
  cfi?: string;
  charOffset?: number;
  chapterIndex?: number;
  chapterTitle?: string;
  /** 当前章节的目录 href（章节标题会重复，只有 href 能唯一定位——冗余给外部用） */
  chapterHref?: string;
}

export interface ReadingStats {
  /** 累计有效阅读秒数 */
  totalReadTime: number;
  /** 最后一次阅读时间（毫秒戳） */
  lastReadTime: number;
  /** 读完时间（到 99% 时落一次） */
  completedTime?: number;
  /** 第一次打开时间 */
  startReadTime?: number;
  /**
   * 读完时的打分（1..5）与一句话感受。
   *
   * 这是 bz 侧没有的扩展字段：bz 读到不认识的键会忽略，重写时可能丢，
   * 所以读完那一刻同时会写进导出的 Markdown frontmatter——
   * 数据可以丢，沉淀下来的文字不能丢。
   */
  rating?: number;
  review?: string;
}

/** 一次阅读会话。`start` 必须是可解析的毫秒戳，缺了就等于这条数据不存在。 */
export interface ReadingSession {
  start: number;
  end: number;
  durationSeconds: number;
  /** 会话结束时的进度（0..1），用于算「这次读了多少」 */
  percent?: number;
  /**
   * 会话结束时所在章节（冗余：现在没有消费方，以后按章分析/年度报告要用）。
   * 只在会话结算时那一瞬取快照，不随后续翻页变化。
   */
  chapterIndex?: number;
  chapterTitle?: string;
  /**
   * 会话内中断次数（2026-11-18）：离开超过 1 分钟再回来算一次。
   * 老会话没有这个字段，读侧当 0（一口气读完）处理。
   */
  interruptions?: number;
  /**
   * 会话内「有效交互」次数（2026-11-19）：翻页 / 滚动 / 点按，去掉 1.5 秒
   * 内的连击。统计页据此算「每次交互读多久」，也用来区分「一页看很久」和
   * 「一直在翻」。老会话没有这个字段，读侧当 0。
   */
  turns?: number;
  /** 阅读模式（2026-11-19）：翻页 / 滚动。老会话缺省，不计入模式分布 */
  mode?: 'paged' | 'scroll';
  /** 阅读设备（2026-11-19）：桌面 / 移动。老会话缺省，不计入设备分布 */
  device?: 'desktop' | 'mobile';
  /**
   * 会话内听书秒数（2026-11-19）：朗读播放的真实时长，是 durationSeconds
   * 的**子集**（边听边看时两边都算）。统计页单列「听」时长，不和「读」混。
   */
  ttsSeconds?: number;
}

/**
 * 进行中会话的草稿（2026-12-08）。
 *
 * 会话时长只在关书时才进 `sessions`；Obsidian 被强杀、手机后台被回收、
 * 进程崩溃时关书流程走不到，整段阅读就丢了。阅读中每 60 秒把这份快照
 * 写进数据并落盘，下次启动按它补一条正式会话（见 data/live-session.ts）。
 *
 * `seconds` 只写「已经算出来的有效秒数」——恢复时绝不按 `now - start`
 * 推算，否则离开、挂机的那段时间会被当成阅读。
 */
export interface LiveReading {
  /** 会话开始（毫秒戳） */
  start: number;
  /** 最后一次活动（翻页 / 滚动 / 点按）的时间 */
  lastActive: number;
  /** 已经累计的有效秒数（心跳时写入，不含闲置） */
  seconds: number;
  percent?: number;
  chapterIndex?: number;
  chapterTitle?: string;
  interruptions?: number;
  turns?: number;
  ttsSeconds?: number;
  mode?: 'paged' | 'scroll';
  device?: 'desktop' | 'mobile';
}

export interface Highlight {
  id: string;
  /** 选中文本 */
  text: string;
  /** EPUB CFI 范围 */
  cfiRange?: string;
  chapterIndex?: number;
  chapterTitle?: string;
  color?: string;
  /** 想法 / 批注正文 */
  comment?: string;
  /**
   * 知识盒双链（2026-11-08）。
   *
   * 以前存为名词 / 段落之后，链接被追加进 `comment`——用户一改想法就可能把它
   * 删掉，界面上也只是 `[[…]]` 一串纯文本，点不动。现在单独放这里：名词一格、
   * 段落一格，与想法互不打扰。bz 侧读到不认识的键会忽略，不影响数据同构。
   */
  kb?: KbLink[];
  createdAt: number;
  updatedAt?: number;
}

/** 划线 → 知识盒笔记的一条链接（名词 / 段落各最多一条） */
export interface KbLink {
  kind: 'term' | 'passage';
  /** 笔记在 vault 里的相对路径（正斜杠；不保证带 .md） */
  path: string;
  /** 写入时间（毫秒戳）：同一格再存时用它判断新旧 */
  at: number;
}

/** 摘录（与 highlight 同源，bz 侧 thinks 计数读的是这个数组） */
export interface Excerpt {
  id: string;
  text: string;
  cfiRange?: string;
  comment?: string;
  createdAt: number;
}

export interface Bookmark {
  id: string;
  cfi?: string;
  percent: number;
  chapterTitle?: string;
  label?: string;
  createdAt: number;
}

export interface BookNotes {
  highlights: Highlight[];
  excerpts: Excerpt[];
  bookmarks: Bookmark[];
}

/** 位置快照（上一次位置）。`savedAt` 是它被顶掉的时间，不是位置本身的时间 */
export interface PositionSnapshot extends ReadingPosition {
  savedAt?: number;
}

export interface ReadingBlock {
  position: ReadingPosition;
  /**
   * 上一次位置（冗余）。
   *
   * `position` 是「现在读到哪」，这里存「上一次读到哪」——给未来的「返回上一处」
   * 与阅读轨迹用。没有消费者时它只是多一个对象，不影响读侧（bz 忽略未知键）。
   */
  lastPosition?: PositionSnapshot;
  stats: ReadingStats;
  sessions: ReadingSession[];
  /**
   * 重读轮次（2026-11-27）：每一轮从哪天开始、哪天读完。
   *
   * `stats.startReadTime` / `completedTime` 只有一对单值，重读一次就把上一次
   * 覆盖掉。用户要看「这本书我读过几遍、每次什么时候读完」，就得单独攒一张表。
   * 由 data/reading-log.ts 维护：打开书开一轮、确认读完盖结束时间。
   * 老数据没有这个字段，第一次打开时按上面两个单值补一条历史。
   * bz 侧读到不认识的键会忽略，不影响数据同构。
   */
  readthroughs?: { start: number; end?: number }[];
  /**
   * 剪藏本：每章累计阅读秒数（键 = 文章 key，2026-11-13）。
   *
   * 键用文章标识而不是章节序号：剪藏本会随数据增删，序号会变，标识不会。
   * 普通 EPUB 没有这一段（读到不认识的键会忽略）。
   */
  chapterSeconds?: Record<string, number>;
  /**
   * 进行中的会话草稿（2026-12-08）：每 60 秒落盘一次，强杀后启动时收尾。
   * 正式会话进了 `sessions` 之后必须清掉，否则统计会双计。
   */
  live?: LiveReading;
}

export interface ReaderBook {
  /** 稳定 id：文件指纹或 vaultPath 的哈希 */
  id: string;
  meta: BookMeta;
  fileRef: BookFileRef;
  reading: ReadingBlock;
  notes: BookNotes;
  addedAt: number;
  updatedAt: number;
  /**
   * 标注（划线 / 想法 / 书签）最后一次变更的时间。
   *
   * 与 `updatedAt` 分两条时间线（A-15）：翻页只动阅读进度，不该刷新
   * `updatedAt`；否则两台设备（一台在读、一台在写想法）合并时，整本按
   * `updatedAt` 二选一，刚写的标注会被另一次翻页盖掉。
   * `mergeData` 对 notes 取这个值大的那份，其余字段仍按 `updatedAt`。
   * 旧数据没有这个字段时按 0 处理（见 data/store.ts 的 mergeData）。
   * bz 侧读到不认识的键会忽略，不影响数据同构。
   */
  notesUpdatedAt?: number;
  /**
   * 收藏（书架上那颗星）。
   *
   * 2026-11-04 从 localStorage 搬进业务数据：以前换台电脑，书在、进度在、
   * 划线在，收藏星标没了——README 承诺的「跟着走」只兑现了一半。
   * bz 侧读到不认识的键会忽略，不影响数据同构。
   */
  favorite?: boolean;
  /**
   * 书架分组名（用户自己起的中文书架名）。
   *
   * 与 `meta.subjects` 分开：那是 EPUB 自带的英文分类，只当默认值。
   * 以前分组也存在 localStorage，换设备后整排书退回「未分类」。
   */
  shelf?: string;
  /**
   * 完整分类归属（2026-11-18）：一本书可以同时归到几个分类，不用标签系统。
   *
   * `shelf` 保留为「主分类」= shelves[0]，供只读 shelfOf 的旧代码与统计用；
   * 写入时两份一起更新（见 data/book-shelves.ts）。空数组 = 未分类。
   */
  shelves?: string[];
  /**
   * 移出书架的时间（软删除）。有值 = 不在书架上显示，但**数据一条不删**：
   * 进度、划线、书签、想法、阅读会话都还在，重新导入同一份文件时清掉这个
   * 字段就复活。
   *
   * 2026-11-06 起「移除书库」不再真的删记录：以前一个确认框就把几百条
   * 划线和阅读历史一起删了，用户以为只是从架子上拿下来。
   */
  archivedAt?: number;
  /**
   * PDF 的视角：旋转角度 + 双页并排，**每本书各记一份**。
   *
   * 扫描件 A 要横过来看、正文书 B 不用；塞进全局 prefs 就变成「转一本，
   * 全库都横过来」。和一键还原一起，是「下次打开还在刚才那个视角」的底座。
   * bz 侧读到不认识的键会忽略，不影响数据同构。
   */
  pdfView?: {
    rotation: number;
    spread: boolean;
    /** 本书固化后的缩放档 / 翻页（缺省 = 跟设置页全局） */
    zoom?: 'auto' | 'width' | 'page' | 'actual';
    flow?: 'paged' | 'scroll';
  };
  /**
   * 漫画按书记住的视角：方向、单双页、缩放、读到第几页第几格。
   * 与 pdfView 同理——调一本漫画不该让全库都改成右到左。
   */
  mangaView?: import('../engine/manga/settings').MangaViewState;
  /**
   * 本书的排版快照（2026-12-20 按书排版）：阅读页排版面板第一次调整时把
   * 当时整套全局值固化进当前平台槽；没快照的槽继续走设置页全局。
   * 桌面 / 手机各存一份，互不覆盖。
   */
  typography?: import('./book-layout').BookTypographyState;
}

export interface ReaderData {
  version: 1;
  /**
   * 外部消费者（bz 书库）判断字段代际用。读侧不校验它——
   * 旧文件没有这个键时按 `SCHEMA_VERSION` 补上（见 store.ts）。
   */
  schemaVersion: typeof SCHEMA_VERSION;
  books: ReaderBook[];
  /** 全局阅读偏好（字号/行距/主题），缺省见 data/prefs.ts */
  prefs?: unknown;
  /**
   * 桌面端与移动端各一套偏好，互不覆盖。
   *
   * 老的单一 `prefs` 保留为迁移源：新平台槽为空时先读它，
   * 第一次改设置才写自己的槽。字体/行距在手机上合适的值，
   * 到桌面往往要另调一遍——共用一份只会两边都不舒服。
   */
  prefsDesktop?: unknown;
  prefsMobile?: unknown;
  /**
   * 年度阅读目标（本）。
   *
   * 以前只活在 localStorage 里，换设备就回到 20 本。现在跟着业务数据走，
   * 统计页那圈铜线和「还差几本」才不会自相矛盾。
   */
  goal?: number;
  /**
   * 数据目录的镜像（vault 相对路径）。
   *
   * 真相在 `data.json`（它不会被清浏览器缓存干掉）；这里镜像一份是为了
   * 「把库整个拷到另一台电脑、但没带 .obsidian」时还能看出原来放在哪。
   */
  dataDir?: string;
  /**
   * 每日打卡：`YYYY-MM-DD`（本地时区）→ 当天有效阅读秒数。
   *
   * 新功能「阅读目标真正可打卡」：以前 `goal` 只是统计页那圈铜线的一个数字，
   * 不记录、不提醒、不结算——用户设了 30 本，年底看到「已读 8 本」而已。
   * 现在每次阅读会话结束都会把秒数记进当天，连续打卡与本月格子都由它算。
   */
  checkins?: Record<string, number>;
  /** 每日阅读目标（分钟）。打卡判据：当天秒数 ≥ 它 × 60 */
  dailyGoalMinutes?: number;
  /**
   * 用户自建的分类名单，**顺序即书架上的顺序**（2026-11-08）。
   *
   * 书上的 `book.shelf` 只是「这本书归哪一类」，回答不了「一共建过哪些类」——
   * 空分类在书上没有任何痕迹。以前分类条从书反推，所以刚建好的空分类下一次
   * 重绘就没了，改名、排序也无从谈起。名单解决的就是这件事。
   *
   * 「全部」「未分类」是两个保留名，不进名单（见 data/shelves.ts）。
   * bz 侧读到不认识的键会忽略，不影响数据同构。
   */
  shelves?: string[];
}

export const EMPTY_DATA: ReaderData = { version: 1, schemaVersion: SCHEMA_VERSION, books: [] };

export function emptyReading(): ReadingBlock {
  return {
    position: { percent: 0 },
    stats: { totalReadTime: 0, lastReadTime: 0 },
    sessions: [],
  };
}

export function emptyNotes(): BookNotes {
  return { highlights: [], excerpts: [], bookmarks: [] };
}

/**
 * 记录一个新位置：原地改 `position`，并把**被顶掉的那一个**存进 `lastPosition`。
 *
 * 只在 CFI 真的变了时写 lastPosition——翻页回调一秒能来好几次，
 * 同一页反复上报不该把「上一次位置」刷成同一个地方。
 * 章节字段只在本次读到值时更新：定位事件没带章节（TXT、解析失败）时
 * 不要把已知的章节名清空。
 */
export function recordPosition(
  reading: ReadingBlock,
  next: { percent: number; cfi?: string; chapterIndex?: number; chapterTitle?: string; chapterHref?: string },
  now = Date.now(),
): void {
  const prev = reading.position;
  if (next.cfi && prev.cfi && next.cfi !== prev.cfi) {
    reading.lastPosition = { ...prev, savedAt: now };
  }
  prev.percent = next.percent;
  if (next.cfi) prev.cfi = next.cfi;
  if (typeof next.chapterIndex === 'number') prev.chapterIndex = next.chapterIndex;
  if (next.chapterTitle) prev.chapterTitle = next.chapterTitle;
  if (next.chapterHref) prev.chapterHref = next.chapterHref;
}
