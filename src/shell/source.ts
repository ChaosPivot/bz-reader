/* ============================================================
 * bz-reader · 壳层注入源（shell/source.ts）
 *
 * 书架视图、侧栏视图都不 import 插件类，也不 import 引擎：
 * 它们在 onload 时拿到这样一份「能力包」，回调由插件提供。
 *
 * 这样做的三个好处（都是踩过的坑）：
 *   1. 视图可以被 Obsidian 在任何时刻创建/销毁，拿不到插件实例也不会崩；
 *   2. 书架不依赖 ReaderView，阅读 tab 关掉之后书架照常工作；
 *   3. 只有一个注入口，将来换承载（比如再拆一个视图）不需要改一堆 import。
 * ============================================================ */
import type { App } from 'obsidian';
import type { BookRepo } from '../data/book-repo';
import type { ReaderBook } from '../data/schema';
import type { LinkTarget } from '../data/deeplink';
import type { ReaderPrefs } from '../data/prefs';
import { normalizePrefs } from '../data/prefs';
import type { BookTypography } from '../data/book-layout';
import { hasBookTypography, withBookLayout } from '../data/book-layout';
import { isMobileEnv } from '../core/mobile';
import type { ReaderSettings } from '../data/settings';
import { normalizeSettings } from '../data/settings';
import type { ReaderStore } from '../data/store';
import type { LibFilter, StudyPage } from './state';
import type { TextHit } from './text-search';
import type { AiShotCapture } from './ai-context';

export interface ShellSource {
  app: App;
  repo: BookRepo;
  store: ReaderStore;
  /**
   * 逐章导出整本正文（建全书画像用）。
   *
   * 从阅读视图走而不是自己解析文件：分页、编码、TXT 切章这些规则都已经在
   * 引擎里了，另写一份迟早和正文对不上。没有打开的书时返回空数组。
   */
  exportChapters: (opts?: {
    onProgress?: (done: number, total: number, title: string) => void;
    shouldStop?: () => boolean;
    /** 要读的是哪一本：和当前打开的书对不上时返回空（绝不拿另一本书的正文顶上） */
    bookId?: string;
  }) => Promise<Array<{ title: string; text: string }>>;
  /** 阅读视图里现在开着的那本书（没开书时是空串） */
  openBookId: () => string;
  /**
   * 整本预生成朗读音频（2026-11-14）。
   *
   * 只有本地引擎会真的跑；云端会回一句「整本只对本地开放」，别让一次
   * 误触烧掉一本书的钱。进行中再调一次 = 停。
   */
  prefetchBookAudio?: () => void;
  /** 把当前章导成一个音频文件（浮层按钮用） */
  exportChapterAudio?: () => void;
  /** 整本预生成是否正在跑：浮层按钮据此把「预生成整本」换成「停止预生成」 */
  isPrefetchingBook?: () => boolean;
  /**
   * 当前这本书已导出的离线音频（2026-11-14）。
   *
   * 没开书 / 没有包时返回 null。浮层用它说一句「这本书有几章可以直接离线听」，
   * 也顺带让用户知道「拷进来的包认到了没有」。
   */
  offlineAudioInfo?: () => { chapters: number; mb: number } | null;
  /** 重新扫一遍库里的离线包（用户刚把目录拷进来时点一下） */
  reloadOfflineAudio?: () => void;
  /** 删掉当前这本书的离线音频（只删这本书的目录） */
  deleteOfflineAudio?: () => void;
  /**
   * 打开一本书（带 cfi 落到那一页）；已有同书 tab 就复用。
   * `query` = 从搜索结果点过来时正在搜的词：落到页面上要标出来。
   */
  openBook: (book: ReaderBook, cfi?: string, query?: string) => void;
  /**
   * 按定位打开书里某一处：CFI → 原文片段 → 章节百分比逐级降级。
   *
   * 侧栏「引用」行用它：EPUB 的老链接可能只有原文片段没有 CFI，
   * 走 `openBook` 只能带 CFI，那条链接就会落在「哪儿也没去」。
   */
  openTarget?: (target: LinkTarget) => void;
  /**
   * 打开一本书并用一段原文定位（语义命中没有 CFI，只能拿片段开头在书内搜）。
   * 与命令面板的「按意思搜」走同一条路，别在壳层里再抄一遍定位逻辑。
   */
  jumpIntoBook: (book: ReaderBook, snippet: string, chapter?: string) => void;
  /** 在当前打开的书里按章名跳转（AI 来源点开用）；找不到就不动 */
  goToChapter: (title: string) => void;
  /** 打开导入页（整页，S1 定稿） */
  openImport: () => void;
  /**
   * 把导入页挂进给定容器，返回拆卸函数。
   *
   * 导入是命令式的（扫描 / 勾选 / 写盘都有内部状态），做成纯 HTML
   * 要么把状态全搬进 ShellState，要么每次重绘丢一次勾选。挂载更省事，
   * 也让「导入」这套逻辑只存在一份。
   */
  mountImport: (host: HTMLElement) => () => void;
  /** 打开书架 tab（单例），可指定页。移动端是全屏弹窗 */
  openStudy: (page?: StudyPage) => void;
  /** 关掉书架。移动端是关闭全屏弹窗；桌面没有「关书架」这回事，实现为空 */
  closeStudy: () => void;
  /** 打开左侧栏并切到某页签 */
  openSidebar: (tab?: 'toc' | 'bookmarks' | 'highlights' | 'ai') => void;
  /**
   * 收掉左侧栏（手机上是从侧栏跳转之后自动收抽屉；桌面侧栏常驻，不调）。
   *
   * 按目录 leaf **实际所在的那一栏**收：侧栏可以被拖到右边，
   * 只收左边在那种情况下等于没反应。
   */
  closeSidebar: () => void;
  /**
   * 收掉正文里的选区（含系统手柄 / 菜单）。
   *
   * 划词条上「划线 / 双链 / 复制 / 存为名词 / 存为段落」点完就调——
   * 动作已经落袋，选区继续亮着只会挡住正文。没有打开的书时是空操作。
   */
  clearSelection: () => void;
  /** 从笔记库重扫一遍书 */
  syncVault: () => void;
  /** base 书：当前活动阅读视图是不是 base 书 */
  isBaseReader?: () => boolean;
  /** base 书：切换/添加当前选区对应的原生 == 高亮（可带色名改色）；返回是否成功 */
  toggleBaseHighlight?: (mode?: 'toggle' | 'add', color?: string) => Promise<boolean>;
  /** base 书：删除指定源文件位置的原生 == 高亮 */
  deleteBaseHighlight?: (path: string, sourceStart: number, sourceEnd: number) => Promise<boolean>;
  /**
   * 升级后第一次画到书库页时调一次：该弹更新日志就弹。
   *
   * 由书架在渲染时触发（而不是 openStudy），是因为工作区恢复时视图会自己
   * mount、不经过任何打开入口。判重与记账在插件侧，重复调用是幂等的。
   */
  maybeShowChangelog: () => Promise<boolean>;
  maybeShowAnnouncement: () => Promise<void>;
  /** 手动打开更新日志（关于条里的「更新日志」）：随时回看，不改「已看过」记录 */
  openChangelog: () => void;
  /** 插件版本（关于条显示，来自 manifest.json） */
  version: () => string;
  /** 当前排版偏好（引擎侧持有，改它要经过 setPrefs） */
  prefs: () => ReaderPrefs;
  /** 改排版偏好：立即重排当前打开的书（设置页写全局） */
  setPrefs: (patch: Partial<ReaderPrefs>) => void;
  /**
   * 改当前这本书的排版快照（阅读页排版面板专属；设置页不走这里）。
   * 第一次写入把当时全局整套值固化，之后只改这本书。
   */
  setBookTypography?: (bookId: string, patch: Partial<BookTypography>) => void;
  /** 清掉这本书当前平台的排版快照，回到设置页全局 */
  resetBookTypography?: (bookId: string) => void;
  /** 插件设置（导出、AI） */
  settings: () => ReaderSettings;
  setSettings: (patch: Partial<ReaderSettings>) => void;
  /**
   * 当前这一屏的正文纯文本。
   *
   * 给 AI 问答当上下文用：整本书塞不进 token，而且用户问的通常是
   * 「刚读到的这段」。没开书 / 还没分页时返回空串，调用方要处理。
   */
  currentText: () => string;
  /**
   * 侧栏 AI 上下文「截图」：在书页上盖一层框选遮罩，松手返回快照。
   *
   * 取消 / 没开书返回 null。阅读视图负责画遮罩与取快照，壳层只把结果
   * 变成一枚 chip——两边不互相 import。
   */
  captureAiShot?: () => Promise<AiShotCapture | null>;
  /**
   * 扫描页识别：认当前打开这本的某一页。
   *
   * 从划词条那颗「识别」进来（框选之后才有）。`bookId` 用来挡掉「划词条
   * 还挂在另一本书上」的情况——认错书比不认更糟。
   */
  recognizePage: (page: number, bookId?: string) => void;
  /**
   * 激活码：验签 → 写 entitlement（data.json）→ 重绘。
   * 书架设置页与解锁弹层都必须走它，否则会出现「显示已激活、功能锁死」。
   */
  activate: (code: string) => Promise<{ ok: boolean; message: string }>;
  /**
   * 注销激活码（退回基础版）。返回清之前有没有码。
   * 与 activate 一样由插件层接口注入——清码要同时落 data.json 与 localStorage 镜像。
   */
  clearLicense?: () => boolean;
  /**
   * 手动核对停用名单（设置页「核对」按钮）。
   *
   * 跳过 24 小时节流，立刻拉一次：封的封、解封的解。返回 'skipped' 表示
   * 这次没发请求（没有码），调用方按「没得核对」处理。
   */
  recheck?: () => Promise<'hit' | 'clear' | 'unknown' | 'skipped'>;
  /** 收藏 / 取消收藏。写进业务数据（book.favorite），换设备跟着走 */
  setFavorite: (id: string, on: boolean) => void;
  /**
   * 改一本书的分类归属。`name` 为空串 = 退回「未分类」。
   * 写进业务数据（book.shelf），换设备跟着走。
   */
  setShelf: (id: string, name: string) => void;
  /**
   * 写一本书的完整分类归属（2026-11-18 多分类）。空数组 = 未分类。
   * 主分类（shelf）由实现取第一格同步写入。
   */
  setBookShelves: (id: string, names: string[]) => void;
  /**
   * 写分类名单（顺序即书架上的顺序）。
   *
   * 名单不能从书上反推——空分类在书上什么痕迹都没有，反推的下场就是
   * 刚建完的那个分类下一次重绘消失。
   */
  setShelfList: (list: string[]) => void;
  /** 改年度目标（本）。写进业务数据（data.goal） */
  setGoal: (n: number) => void;
  /** 改每日打卡目标（分钟）。写进业务数据（data.dailyGoalMinutes） */
  setDailyGoal: (minutes: number) => void;
  /**
   * 搜当前这一本的正文，返回带 CFI 的命中（新功能「书内搜索的命中定位」）。
   * 没有打开的书时返回空数组。
   */
  searchText: (kw: string) => Promise<TextHit[]>;
  /**
   * 对任意一本书扫正文（不必先打开它）：临时开引擎、扫完即拆。
   *
   * 「本书 / 全库」里的正文搜索用它。当前已经在阅读视图里打开的书优先走
   * `searchText`——引擎已经加载好，不必重新解一遍。
   */
  searchBookBody: (book: ReaderBook, kw: string, shouldStop?: () => boolean) => Promise<TextHit[]>;
  /** 当前有没有打开着的阅读视图（正文搜索前先问一句，别让用户搜了个寂寞） */
  hasOpenReader: () => boolean;
  /**
   * 一键备份：把业务数据写成一份 JSON 放进数据目录。
   * **不含激活码与 AI Key**（见 data/backup.ts 的文件头）。
   */
  backup: () => Promise<{ ok: boolean; message: string }>;
  /** 从备份文件恢复：合并而不是替换，按 updatedAt 取新的那一份 */
  restore: () => Promise<{ ok: boolean; message: string }>;
  /** 当前数据目录（vault 相对路径，默认 `bz-reader/storage`） */
  dataDir: () => string;
  /**
   * 迁移数据目录。内部顺序是「落盘 → 复制 → 校验 → 切指针 → 重新加载 → 删旧」，
   * 任何一步失败都保持原目录不动。调用前必须先让用户确认过。
   */
  migrateDataDir: (dir: string) => Promise<{ ok: boolean; message: string }>;
  /**
   * 迁移三个位置之一。export / import 走 Obsidian 的 `fileManager.renameFile`：
   * 库内链接会被宿主一起改写，不会因为我们搬了文件就断。data 走
   * `migrateDataDir` 那条「复制 → 校验 → 切指针 → 删旧」。调用前必须让用户确认过。
   */
  migrateDir: (
    kind: 'export' | 'import' | 'data',
    from: string,
    to: string,
  ) => Promise<{ ok: boolean; message: string }>;
}

let source: ShellSource | null = null;
const listeners = new Set<() => void>();

/** 注入（传 null 卸载：插件禁用后视图还活着时不至于拿到半个能力包） */
export function setShellSource(next: ShellSource | null): void {
  source = next;
  emit();
}

export function getShellSource(): ShellSource | null {
  return source;
}

export function subscribeShellSource(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function emit(): void {
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch {
      /* 单个订阅者出错不连累其余 */
    }
  }
}

/* ─────────── 便捷读取（找不到源时给安全默认值） ─────────── */

export function shellPrefs(): ReaderPrefs {
  /* 走注入的 prefs()：它会按当前平台选 prefsDesktop / prefsMobile。
     直接读 store.get().prefs 会永远拿到迁移前那一份。
     注入半份能力包（测试 / 卸载途中）时按默认值处理，不让一次渲染崩掉。 */
  if (source && typeof source.prefs === 'function') return source.prefs();
  return normalizePrefs(undefined);
}

/** 当前打开的那本书（按壳层登记的 openBookId 找；没开书 / 找不到返回 undefined） */
export function shellOpenBook(): ReaderBook | undefined {
  const id = source?.openBookId?.() || '';
  if (!id) return undefined;
  return source?.repo.byId(id);
}

/**
 * 阅读页实际生效的偏好：全局偏好叠上当前那本书的排版快照。
 * 设置页显示 / 写入的仍是 shellPrefs()（全局），排版浮层读的是这一份。
 */
export function shellReadingPrefs(): ReaderPrefs {
  const base = shellPrefs();
  const book = shellOpenBook();
  return book ? withBookLayout(base, book, isMobileEnv()) : base;
}

/** 当前打开的书在本平台有没有固化的排版（面板据此显示「恢复设置页排版」） */
export function shellBookHasTypography(): boolean {
  return hasBookTypography(shellOpenBook(), isMobileEnv());
}

export function shellSettings(): ReaderSettings {
  // 设置现在住在 data.json，由插件持有；store 里那份是老版本的残留
  return source?.settings() ?? normalizeSettings(null);
}

export function allBooks(): ReaderBook[] {
  return source?.repo.all() ?? [];
}

/**
 * 书架上的书：归档（移出书架）的不算，**失联的算**。
 *
 * 失联书留在架子上、封面压暗带角标，点它进「重新定位」——这才是用户
 * 能处理的状态。以前这里把失联的过滤掉，用户以为书被插件删了。
 */
export function liveBooks(): ReaderBook[] {
  return allBooks().filter((b) => !b.archivedAt);
}

/**
 * 归档书：换版本后的旧书与「移出书架」的书都留在这里，数据一点没丢。
 * 书架「已归档」筛选读它，用户能看见旧版划线摘录，也能一键恢复回书架。
 */
export function archivedBooks(): ReaderBook[] {
  return allBooks().filter((b) => typeof b.archivedAt === 'number');
}

/**
 * 书架当前筛选该读哪一批书：「已归档」读归档书，其余读在架书。
 *
 * 页面渲染与全选 / 批量动作必须走同一份。以前两处各写一遍判断，2026-12-12
 * 就漂成了「页面画归档书、全选算在架书」——已选永远是 0 本。
 */
export function shelfBooksFor(filter: LibFilter): ReaderBook[] {
  return filter === 'archived' ? archivedBooks() : liveBooks();
}

export function bookById(id: string): ReaderBook | undefined {
  return source?.repo.byId(id);
}

/** 任何写入之后：落盘 + 通知所有壳层视图重绘 */
export function commit(): void {
  source?.store.touch();
}
