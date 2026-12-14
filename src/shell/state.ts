/* ============================================================
 * bz-reader · 壳层状态（shell/state.ts）
 *
 * 原型是「一个全局 S 对象 + 全量重绘」，天然同步；插件是多 leaf
 * 并存（书架 / 阅读 / 侧栏 / 弹层各活一份），所以这里补两件事：
 *   1. 壳层自己的 UI 状态（当前页、筛选、主题、浮层）集中一份
 *   2. 变更广播：任何写入都 notify()，各视图订阅后各自重绘
 *
 * 与 ReaderStore 的分工：
 *   ReaderStore  = 业务数据（书、进度、标注、收藏、分组、目标），落盘 JSON
 *   ShellState   = 界面状态（你正看哪一页、筛了哪个架），落盘 localStorage
 *     —— 界面状态丢了不算数据丢失，不值得占用业务 JSON 的写盘预算
 * ============================================================ */

import { HIGHLIGHT_COLORS } from '../data/notes';
import { isAiSessionKind } from '../data/ai-session';
import { cleanShelfList } from '../data/shelves';
import type { CrossSearchScope } from '../ui/cross-search-scope';
import { bookSelectContext, leavesBookSelect } from './book-select';
import { getShellSource } from './source';
import { RT } from './runtime';

/* 壳层没有「皮肤」这个状态了：底色、文字、边框全部读宿主的 CSS 变量，
   强调色存在 ReaderPrefs.accent 里（那是阅读偏好，跟着书走）。 */

/**
 * 书架的各页。
 *
 * library / notes / ai / review 占页签位置；stats / settings / search / import
 * 是「子页」，从右上四颗图标进去。
 * 分成两类是因为页签栏一长就变成一排小字，扫不动。
 *
 * 2026-11-08 改：子页不再换一种头栏（原来换成「← 返回 + 标题」）。
 * 页签与四颗图标一直在，当前那颗亮着；再点一次就回 studyBack。
 *
 * 2026-11-16 加 `ai`：书架第三个页签「对话」，原型见 prototype/ai-history。
 * 2026-11-19 加 `review`：第四个页签「复习」，把 bz-review 主界面嵌进书架；
 *   仅当设置开关开且检测到支持嵌入的 Review 时才列出（见 render/study）。
 */
export type StudyPage = 'library' | 'notes' | 'ai' | 'review' | 'stats' | 'settings' | 'search' | 'import';

/** 占页签的四页（复习页是否可见另由开关与 Review 版本决定） */
export type StudyTab = 'library' | 'notes' | 'ai' | 'review';

/** 子页：进来前的页记在 studyBack，再点一次那颗图标回到那儿 */
export const STUDY_SUB_PAGES = ['stats', 'settings', 'search', 'import'] as const;

export function isStudyTab(page: StudyPage): page is StudyTab {
  return page === 'library' || page === 'notes' || page === 'ai' || page === 'review';
}

/**
 * 头栏某个入口被点之后该去哪一页。
 *
 * 页签页永远去自己那页（点当前那颗页签等于原地不动）。
 * 子页图标是开关：从别处点进来就去那一页，已经在这一页再点一下就回
 * `back`——就是进来之前停的那个页签页。它同时替代了原来的「← 返回」。
 */
export function nextStudyPage(current: StudyPage, clicked: StudyPage, back: StudyTab): StudyPage {
  return clicked === current && !isStudyTab(clicked) ? back : clicked;
}

/** 左侧栏五页签：书的坐标（书架是中心 tab，不在这里） */
export type SideTab = 'toc' | 'bookmarks' | 'highlights' | 'cites' | 'ai';

/**
 * 引用反链：哪篇笔记引了书里的哪里。
 *
 * PDF 按「页」分组（`page`），EPUB 按「章节」分组（`chapter` + `locator`）；
 * 一本书只会走其中一条，不会混。
 */
export interface CiteRow {
  sourcePath: string;
  /** 笔记里给这条链接写的别名（行标题用） */
  label?: string;
  /** 链接自带 `&color=` 时按这个色画点，没有就用默认色 */
  color?: string;
  /** PDF：1 基页码；EPUB 没有页码 */
  page?: number;
  /** EPUB：跳回原文的定位串（CFI） */
  locator?: string;
  /** EPUB：章节名（链接里的 `c=`） */
  chapter?: string;
  /** EPUB：章节内百分比 0..1（链接里的 `p=`） */
  pct?: number;
  /** EPUB：原文前若干字（链接里的 `t=`），别名缺失时当行标题 */
  text?: string;
}

export type LibView = 'grid' | 'list';
export type LibFilter = 'all' | 'reading' | 'done' | 'new' | 'fav' | 'archived';
export type LibSort = 'recent' | 'title' | 'progress';

/** 读盘白名单：值不在里面就退回默认，别把界面拖进一个画不出来的状态 */
const LIB_FILTER_VALUES: readonly LibFilter[] = ['all', 'reading', 'done', 'new', 'fav', 'archived'];
const LIB_SORT_VALUES: readonly LibSort[] = ['recent', 'title', 'progress'];

/** 浮层：同一时刻只开一个 */
export type OverlayKind =
  | 'search' | 'typography' | 'ttsvoices' | 'ttsclear' | 'ttsofflineclear' | 'ttsofflinedel' | 'export' | 'bookmap'
  | 'quote' | 'idea' | 'hltools' | 'ai' | 'dict' | 'poster'
  | 'setgoal' | 'reset' | 'detail' | 'unlock' | 'movedir' | 'finish' | 'footnote'
  | 'removebook' | 'removebooks' | 'confirmdel' | 'notedrop' | 'missing' | 'ack' | 'ptclean'
  /* 注销激活码（2026-12-01）：换码 / 退货 / 转手前要先清码，危险动作先问一句 */
  | 'clearlicense'
  /* 编辑书籍信息（2026-11-25）：书名 / 作者 / 简介 / 封面上传与还原。
     取代原来只改书名的「改名」弹层。 */
  | 'editmeta'
  /* 彻底删除（2026-11-18）：连书记录和所有数据一起删，输入书名确认防误触 */
  | 'purgebook'
  | 'rebuildidx'
  /* 删掉侧栏的一条对话（2026-11-16）：`text` 是会话 id。 */
  | 'aidel'
  /* 清空划词 AI 卡里这一段的对话（2026-11-16）：二次确认弹窗。
     字段照抄卡片，确认后原地开回那张卡（位置与定住都保住）。 */
  | 'aiclear'
  /* 想法全文（2026-11-09）：气泡只露一截，长想法点「展开全文」进这张
     只读弹窗。它不是浮层——带遮罩、居中，读完整篇再关。 */
  | 'ideaall'
  /* 分类管理（2026-11-08）：新建 / 改名 / 排序 / 删除一份「分类名单」。
     `mode` 在这张弹层里换的是内部形态（'' 名单 / 'rename' 改名 / 'del' 删除确认），
     `text` 是正在动的那一格分类名。 */
  | 'shelves'
  /* 从备份恢复：先问一句「当前数据不保留」（C12）。恢复是整份替换，
     不是合并——点错一次就再也回不来了，所以不能点了就执行。 */
  | 'restore'
  /* 本章导读（2026-11-11）：读中随手看一眼「这一章要带着什么读」。
     busy / error 是这张弹层自己的状态，不进 overlayKey（text 变了就会重画）。 */
  | 'guide';

/**
 * 哪些弹层算「浮层」：无遮罩、贴在文字旁。
 *
 * 阅读视图也读这一份：浮层开着时点正文 = 关浮层，不翻页。
 * 以前这个判断写在 overlay.ts 里（还漏掉了新加的工具条），
 * 导致点正文时浮层不关、页面先翻走了。
 */
const FLOAT_KINDS: readonly OverlayKind[] = [
  'typography',
  'hltools',
  'footnote',
  'idea',
  /* 书摘与 AI 是 S10 加的两张无遮罩浮卡。漏进这张表的后果是双向的：
     桌面点空白关不掉，手机点正文不关、还先翻了一页（阅读视图的
     tapHandler 也读这份判断）。 */
  'quote',
  'ai',
  /* 删除确认：桌面从工具条点出来是一条贴字的小条（点正文要能关掉它，
     不然卡片还在、正文先翻走了）。手机那边仍是遮罩弹窗，遮罩自己会吃掉
     点击，这里为真不影响它。 */
  'confirmdel',
];

export function isFloatOverlay(kind?: OverlayKind | null): boolean {
  return !!kind && FLOAT_KINDS.includes(kind);
}

/** 三张「文字面板」：想法 / 书摘 / AI。打开它们时正文不该还挂着选区。 */
const TEXT_PANEL_KINDS: readonly OverlayKind[] = ['idea', 'quote', 'ai'];

export function isTextPanel(kind?: OverlayKind | null): boolean {
  return !!kind && TEXT_PANEL_KINDS.includes(kind);
}

/**
 * 这一次状态变化是不是「刚打开一张文字面板」。
 *
 * 手机上的选区会一直挂着两端手柄和「复制 / 全选」菜单，面板正好开在它们
 * 下面：手柄压在卡片角上，菜单直接盖住引文。所以面板一开就清一次选区。
 *
 * 只在「打开」那一下清：面板之间互切（想法 → 书摘）时选区早没了，
 * 再清一次是空转；清得太勤也会把用户在面板里选中的字一起抹掉。
 */
export function opensTextPanel(prev?: OverlayKind | null, next?: OverlayKind | null): boolean {
  return isTextPanel(next) && !isTextPanel(prev);
}

/**
 * 点一下「别处」，算不算一次关闭请求。
 *
 * 写想法也算：输入框空着就直接关，有字就由 closeOverlay 先亮确认条。
 * 以前这里把 idea 排除掉，结果不是「保护输入」而是「根本关不掉」——
 * 关闭请求压根发不出去，ESC 之外没有任何出口，手机还变成点一下就翻页。
 */
export function dismissesOnTap(kind?: OverlayKind | null): boolean {
  return isFloatOverlay(kind);
}

/**
 * 开始一段新划词，算不算一次关闭请求。
 *
 * 写想法仍然例外：选一段正文粘进想法是常用操作，一选就收等于把正在
 * 写的字丢了。这里的「别处」不是一次点击，用户没有表达要离开。
 */
export function dismissesOnSelect(kind?: OverlayKind | null): boolean {
  return isFloatOverlay(kind) && kind !== 'idea';
}

export interface OverlayState {
  kind: OverlayKind;
  bookId?: string;
  markId?: string;
  /** 删除确认卡：删的是书签时用它（删划线走 markId） */
  bookmarkId?: string;
  text?: string;
  /** 引文出处用的章节名（真实数据里章节是字符串，不是页码） */
  chapterTitle?: string;
  /**
   * 引文在书里的定位串（只给书摘卡「划线」用）。
   *
   * 浮层开着时选区可能已经被清掉，光靠 RT.sel 补不回来；卡上这条线
   * 从打开那一刻就记着，点「划线」直接按它落。
   */
  cfiRange?: string;
  word?: string;
  mode?: string;
  /** 浮层锚点：文字工具框 / 想法编辑器贴着它弹，坐标是宿主视口坐标 */
  anchor?: { left: number; top: number; width?: number; height?: number };
  /** 书内链接（脚注浮窗的「跳到原文」用） */
  href?: string;
  /** 批量移出书架：点按钮那一刻算好的书 id，弹层与执行都认这一份 */
  ids?: string[];
  /**
   * 内容版本号。
   *
   * 同一个 kind、同样内容，但底层状态变了需要强制重画时 +1（P2-08）：
   * 激活成功后 `can()` 变 true，而 `kind` / `mode` 都没变，弹层本来不会刷新，
   * 用户只看到一条 toast，界面上还是「未激活」。
   */
  rev?: number;
  /** 本章导读正在生成（只给 kind='guide' 用）：画占位文案、把「重新生成」禁掉 */
  busy?: boolean;
  /** 本章导读生成失败（text 里是原因）：用错误色画，并给重试 */
  error?: boolean;
  /**
   * 编辑书籍信息的未保存草稿（只给 kind='editmeta' 用）。
   *
   * 上传/还原封面会触发整张弹层重绘；不把输入框里的现值带过来，
   * 用户刚改了一半的书名 / 作者 / 简介就会被冲掉。保存或关弹层即丢弃。
   * 输入时实时写入（不广播），这样任何一次重绘（包括点按钮引起的）
   * 都能回填最新值。
   */
  draft?: { title: string; author: string; description: string };
  /**
   * 「还原默认信息」已经点了、但还没保存（只给 kind='editmeta' 用）。
   *
   * 还原是草稿式的：点按钮只把默认值填进输入框，点「保存」才真正写数据，
   * 点「取消」什么都不发生。
   */
  pendingRestore?: boolean;
  /**
   * 关弹层前的「有未保存修改」提示已经亮过（只给 kind='editmeta' 用）。
   *
   * 点遮罩 / 按 Esc 第一次只亮提示不关，再点一次才丢弃关闭。
   */
  metaConfirm?: boolean;
  /**
   * 从哪个弹层进来的（只给 kind='editmeta' 用）：
   * 从「书籍详情」点编辑进来的，保存或取消后回详情，而不是掉回书架。
   */
  back?: OverlayState;
  /**
   * 划词 AI 的那一行五项菜单（只给 kind='ai' 用）。
   *
   * 菜单与浮框是同一个叠层、同一个位置的两态：`true` 时只画菜单行 +
   * 工具条，`false` 时换成 430×420 的浮框。放进 overlay 而不是单独一个
   * kind，是为了让「点一项 → 原地换浮框」不换外壳、不重新测锚点。
   */
  menu?: boolean;
  /**
   * 定住（只给 kind='ai' 的浮框用，2026-11-16）。
   *
   * 定住之后头栏可以拖着走，点**书页正文**不关——那一下是继续读，
   * 手一碰整张卡就没了等于没法边读边看。点界面其它地方（工具条、侧栏、
   * 页签）照关，× 也随时能关：以前只剩「点外面就关」一条路，
   * 定住又走到另一个极端——只有 × 能关，用户找不到出口。
   */
  pinned?: boolean;
}

/**
 * 弹层内容键。
 *
 * 只比 `kind` 是不够的：脚注浮窗换一条（text/href 变了）、划线卡换一条
 * （markId 变了）、排版面板换了书，都是同 kind 不同内容。调用方靠这个键
 * 判断「要不要重画」，否则第二次点开还是上一条的内容。
 */
export function overlayKey(o?: OverlayState | null): string {
  if (!o) return '';
  return [
    o.kind,
    o.bookId ?? '',
    o.markId ?? '',
    o.bookmarkId ?? '',
    o.mode ?? '',
    o.text ?? '',
    o.href ?? '',
    o.word ?? '',
    o.chapterTitle ?? '',
    o.cfiRange ?? '',
    o.ids?.join(',') ?? '',
    o.menu ? 'menu' : '',
    /* 定住只是同一张卡上多一个状态，但按钮长相要变，所以进渲染键 */
    o.pinned ? 'pin' : '',
    /* 「有未保存修改」提示条是同一张弹层里的可见变化，不进键就画不出来 */
    o.metaConfirm ? 'warn' : '',
    o.anchor ? `${o.anchor.left},${o.anchor.top}` : '',
    String(o.rev ?? 0),
  ].join('|');
}

/**
 * 浮层「要不要重画」的键。
 *
 * 比 overlayKey 多一笔**同一弹层内部的可见状态**：写想法的确认条。
 * 它不是换一种弹层，只是同一张卡片下面多一行字——只比 overlayKey 的话
 * 订阅方认为「内容没变」直接跳过，确认条就永远不出现；而状态里其实已经
 * 置了「已确认」，下一下点击就把用户写了一半的字丢掉。
 */
export function overlayRenderKey(s: {
  overlay: OverlayState | null;
  ideaConfirm: boolean;
  searchMode?: 'literal' | 'semantic';
  searchFloatScope?: 'book' | 'all';
}): string {
  const base = overlayKey(s.overlay);
  if (!base) return '';
  /* 搜索浮层里「字面 / 按意思」与范围都是同一张弹层里的可见状态：不进这个键，
     切方式 / 切范围时 sync 会认为内容没变，界面停在旧结果或旧 chip 上。 */
  const mode =
    s.overlay?.kind === 'search'
      ? `|${s.searchMode ?? 'literal'}|${s.searchFloatScope ?? 'book'}`
      : '';
  return s.overlay?.kind === 'idea' && s.ideaConfirm ? `${base}|confirm${mode}` : `${base}${mode}`;
}

export interface ShellState {
  /* 承载 */
  studyPage: StudyPage;
  /** 子页的返回目标：进搜索/导入/统计/设置之前停在哪一页 */
  studyBack: StudyTab;
  /* 书库 */
  libView: LibView;
  libFilter: LibFilter;
  libSort: LibSort;
  libShelf: string;
  libKw: string;
  /** 窄屏书库：搜索框展开成整行（桌面恒展开，不看这个） */
  libSearchOpen: boolean;
  /** 书库是否处于批量选择模式（不落盘：重开插件不该还挂着一批选中的书） */
  libSelect: boolean;
  /** 已勾选的书 id；批量动作只认当前可见的那批，见 book-select.ts */
  libSel: string[];
  /* 搜索（书架整页与阅读页浮层共用一份词，范围各记一份） */
  searchKw: string;
  /**
   * 书架搜索页的范围：「本书 / 全库」两档（2026-11-08 起正文已并入这两档）。
   *
   * 2026-11-16 改版后**默认全库**：书架是找书的地方，默认只搜当前这本书
   * 等于把「书架搜索」缩成「当前书搜索」。阅读页弹窗另有一份
   * `searchFloatScope`，默认本书——两边各记各的，互不覆盖。
   */
  searchScope: 'book' | 'all';
  /**
   * 阅读页搜索弹窗的范围，默认本书。
   *
   * 与 `searchScope` 分开存：在书里搜过一次全库，回到书架不该被带着走；
   * 反过来也一样。打开弹窗时不强写，沿用用户上一次在弹窗里的选择。
   */
  searchFloatScope: 'book' | 'all';
  /**
   * 书架搜索的范围（2026-11-27）：全部 / 某个分类 / 指定几本。
   *
   * 与 `searchScope` 不是一回事：那个是「本书 / 全库」两档，决定要不要扫正文；
   * 这个是在「全库」里再收窄——用户经常知道自己要找的书在哪个分类里。
   * 落盘：上次选的分类下次还在，不用每次重选。
   */
  searchRange: CrossSearchScope;
  /** 范围 · 「选择要搜的书」的勾选列表是否展开（不落盘：一次性的挑选动作） */
  searchRangePick: boolean;
  /**
   * 搜索方式：字面 / 按意思（2026-11-11）。
   *
   * 两种方式并列，不是替换：切到按意思不会改动搜索词与范围，切回来还能接着搜。
   * 不落盘——下次打开停在「按意思」却没有词，会让人以为搜索坏了。
   */
  searchMode: 'literal' | 'semantic';
  /* 笔记 */
  noteFilter: string;
  noteKw: string;
  reviewIdx: number;
  /** 笔记页是否处于批量选择模式 */
  noteSelect: boolean;
  /** 已选中的标注 id（不落盘：退出插件后不该还留着上次的选择） */
  noteSel: string[];
  /**
   * 笔记页的书名范围（2026-12-07，fb-20261127-qqg-01）：全部 / 某个分类 /
   * 指定几本。与搜索框是「与」的关系——先圈书，再在圈里搜想法与划线。
   * 落盘：上次圈的那几本下次打开还在，不用每次重选。
   */
  noteRange: CrossSearchScope;
  /** 范围 · 「选择要搜的书」的勾选列表是否展开（不落盘：一次性的挑选动作） */
  noteRangePick: boolean;
  /**
   * 笔记页的标签筛选（2026-12-07，fb-20261127-qqg-06）：空 = 不筛。
   * 不落盘：标签是一次检索动作，下次打开回到「全部」。
   */
  noteTag: string;
  /** 标签云是否展开（不落盘） */
  noteTagOpen: boolean;
  /* 对话（书架第三页） */
  /** 类型筛选：all / explain / translate / summarize / follow / book */
  aiKind: string;
  /** 搜索词（不落盘，同笔记页） */
  aiKw: string;
  /** 排法：按书 / 按时间 */
  aiGroup: 'book' | 'time';
  /** 展开的会话 id（不落盘：内存里的会话重开就没了，存 id 没有意义） */
  aiOpen: string[];
  /**
   * 导出确认层：null = 没开。
   *
   * 原型里它是盖住整页的一次确认（列出会写进哪几篇笔记），
   * 所以标题与 id 名单一起存进状态，重绘后不会丢。
   */
  aiExport: { title: string; ids: string[] } | null;
  /** 年度目标（本）。真实数据里没有「目标」，它只影响统计页那圈铜线 */
  goal: number;
  /* 阅读上下文 */
  sideTab: SideTab;
  /**
   * 当前这本书的引用反链（笔记里引用了哪几页 / 哪几句）。
   *
   * 由阅读视图在开书后写入，侧栏「引用」页签读它；换书时清空。
   * 不放 localStorage：引用关系随时会变，存旧值只会画出不存在的引用。
   */
  cites: CiteRow[];
  /**
   * 当前 PDF 停在第几页（0 = 不是 PDF / 还没定位）。
   *
   * 只给「引用」页签的「只看本页」用：反链按页分组，翻到第 40 页时
   * 前面几十组都是路过的噪声。不落盘，读别的书就清掉。
   */
  pdfPage: number;
  bookId: string | null;
  /**
   * 最近激活的阅读视图（用 bookId 标识）。
   *
   * 焦点落在目录侧栏时，键盘该归哪本书（P1-12）。以前 `ownsKeyboard()` 只要
   * 看到活动 leaf 是目录就返回 true，于是两个阅读 tab 各翻各的——一次方向键
   * 两本书一起走，进度和阅读时长都被写脏。
   */
  activeReaderId: string | null;
  /** 默认笔色（划词时第一个动作、想法编辑器用） */
  pen: string;
  /* 浮层 */
  overlay: OverlayState | null;
  /** 写想法里「有未保存内容」：关闭前要二次确认 */
  ideaDirty: boolean;
  /** 二次确认那一条正在显示（再按一次关闭才真的关） */
  ideaConfirm: boolean;
  /**
   * 正在写、还没保存的想法正文（null = 没动过输入框，显示书里存的那条）。
   *
   * 必须存一份：亮确认条 / 点「继续写」都会重绘浮层，输入框是重建的，
   * 只从已保存的标注里取值的话，用户打了一半的字会在这一刻被抹掉。
   */
  ideaDraft: string | null;
  /**
   * 授权组是否处于「重新激活」替换态：已激活的人要换码时临时打开输入框。
   * 不落盘——重开插件就回到只读，避免一直挂着可编辑的授权框。
   */
  relicense: boolean;
  /* 真实数据里没有、但书库需要 */
  favIds: string[];
  /** 书号 → 主分类（兼容旧代码；恒等于 bookShelves[id][0]） */
  shelves: Record<string, string>;
  /** 书号 → 完整分类归属（2026-11-18 多分类） */
  bookShelves: Record<string, string[]>;
  /**
   * 用户自建的分类名单（顺序即书架上的顺序）。
   *
   * 真相在业务数据 `data.shelves`，这里只是一份渲染用的缓存——
   * 与 `shelves`（书号 → 分类名）不是一回事：那份是「书归哪类」，
   * 这份是「一共有哪些类、谁在前谁在后」。空分类靠它才留得住。
   */
  shelfList: string[];
}

const LS_KEY = 'bzs-shell-v1';

export const DEFAULT_SHELL_STATE: ShellState = {
  studyPage: 'library',
  studyBack: 'library',
  libView: 'grid',
  libFilter: 'all',
  libSort: 'recent',
  libShelf: '全部',
  libKw: '',
  libSearchOpen: false,
  libSelect: false,
  libSel: [],
  searchKw: '',
  searchScope: 'all',
  searchFloatScope: 'book',
  searchRange: { kind: 'all' },
  searchRangePick: false,
  searchMode: 'literal',
  noteFilter: 'all',
  noteKw: '',
  reviewIdx: 0,
  noteSelect: false,
  noteSel: [],
  noteRange: { kind: 'all' },
  noteRangePick: false,
  noteTag: '',
  noteTagOpen: false,
  aiKind: 'all',
  aiKw: '',
  aiGroup: 'book',
  aiOpen: [],
  aiExport: null,
  goal: 20,
  sideTab: 'toc',
  cites: [],
  pdfPage: 0,
  bookId: null,
  activeReaderId: null,
  pen: 'amber',
  overlay: null,
  ideaDirty: false,
  ideaConfirm: false,
  ideaDraft: null,
  relicense: false,
  favIds: [],
  shelves: {},
  bookShelves: {},
  shelfList: [],
};

let state: ShellState = { ...DEFAULT_SHELL_STATE };
const listeners = new Set<() => void>();

/**
 * 落盘的范围只认三种合法形状，认不出给 null（调用方保持默认「全部」）。
 *
 * 书架搜索与笔记页各存一份同样的结构，解析规则写一遍，别两边各判一次。
 */
function readScope(raw: unknown): CrossSearchScope | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as { kind?: unknown; shelf?: unknown; ids?: unknown };
  if (r.kind === 'shelf' && typeof r.shelf === 'string') return { kind: 'shelf', shelf: r.shelf };
  if (r.kind === 'books' && Array.isArray(r.ids)) {
    return { kind: 'books', ids: r.ids.filter((x): x is string => typeof x === 'string') };
  }
  return null;
}

/** 读盘。坏值一律忽略，只合并认识的字段，避免旧版本残留把界面拖死。 */
export function loadShellState(): ShellState {
  try {
    const raw = window.localStorage.getItem(LS_KEY);
    if (raw) {
      const d = JSON.parse(raw) as Partial<ShellState>;
      /* 只恢复页签页：子页是「进来干一件事」的，重开 Obsidian 还停在
         导入页会让人以为插件坏了。 */
      /* 复习页一并恢复：它是页签不是子页；开关/Review 是否还在由打开时的
         拦截负责（见 actions 的 study 分支），关开关会自动退回书库。 */
      if (
        d.studyPage === 'library' ||
        d.studyPage === 'notes' ||
        d.studyPage === 'ai' ||
        d.studyPage === 'review'
      ) {
        state.studyPage = d.studyPage;
      }
      if (d.libView === 'grid' || d.libView === 'list') state.libView = d.libView;
      /* 三个枚举按白名单收（C12）：以前 `if (d.libFilter)` 认任何真值，
         旧版本 / 手改过的 localStorage 里留一个 `libSort: "xxx"` 进来，
         书架排序与筛选按钮全都不亮，看起来像「筛选功能坏了」。 */
      if (LIB_FILTER_VALUES.includes(d.libFilter as LibFilter)) state.libFilter = d.libFilter as LibFilter;
      if (LIB_SORT_VALUES.includes(d.libSort as LibSort)) state.libSort = d.libSort as LibSort;
      if (typeof d.libShelf === 'string') state.libShelf = d.libShelf;
      if (d.sideTab && ['toc', 'bookmarks', 'highlights', 'cites', 'ai'].includes(d.sideTab)) state.sideTab = d.sideTab;
      /* 对话页的两个枚举同样是白名单收：认不出的值会让「全部 / 按书」都不亮，
         看起来像筛选与排法按钮一起坏了。 */
      if (d.aiKind === 'all' || isAiSessionKind(d.aiKind)) state.aiKind = d.aiKind;
      if (d.aiGroup === 'book' || d.aiGroup === 'time') state.aiGroup = d.aiGroup;
      if (typeof d.goal === 'number' && d.goal > 0) state.goal = Math.min(200, Math.round(d.goal));
      /* 笔色同理：认不出的色名会让「选中即划」用一条画不出来的颜色 */
      if ((HIGHLIGHT_COLORS.map((c) => c.value) as string[]).includes(String(d.pen))) {
        state.pen = String(d.pen);
      }
      if (typeof d.bookId === 'string' || d.bookId === null) state.bookId = d.bookId ?? null;
      if (typeof d.activeReaderId === 'string' || d.activeReaderId === null) {
        state.activeReaderId = d.activeReaderId ?? null;
      }
      if (Array.isArray(d.favIds)) state.favIds = d.favIds.filter((x) => typeof x === 'string');
      if (d.shelves && typeof d.shelves === 'object') state.shelves = d.shelves;
      /* 搜索范围：只认三种合法形状，分类名与书 id 都必须是字符串；
         认不出就退回「全部」——比带着一个不存在的分类搜空气好 */
      if (d.searchRange && typeof d.searchRange === 'object') {
        const r = readScope(d.searchRange);
        if (r) state.searchRange = r;
      }
      /* 笔记页的书名范围同样落盘（2026-12-07）：上次圈的那几本下次打开还在 */
      if (d.noteRange && typeof d.noteRange === 'object') {
        const r = readScope(d.noteRange);
        if (r) state.noteRange = r;
      }
      /* 分类名单是业务数据的缓存：这里读到的只是一份离线快照，
         启动后 hydrateLibrary 会用 data.shelves 覆盖它。 */
      if (Array.isArray(d.shelfList)) state.shelfList = cleanShelfList(d.shelfList.map(String));
    }
  } catch {
    /* 读失败就用默认值，不打扰用户 */
  }
  return state;
}

export function getState(): ShellState {
  return state;
}

/**
 * 某个搜索出口用的范围（2026-11-17 起固定，不再随用户切换）。
 *
 * 两个入口各只有一件该干的事：
 *   · 书架整页 → 全库（这是「找一本书 / 找库里某句话」的地方）；
 *   · 阅读页弹窗 → 当前这一本（人在书里，切全库是另一种心思）。
 *
 * `state.searchScope` / `searchFloatScope` 仍然留着：它们是旧状态的落盘字段，
 * 读回来不报错；但判据只认这里，残留值不影响搜索范围——真机上就出现过
 * 「弹窗里还按上次的全库扫」，正文结果挂在书内入口下面。
 */
export function searchScopeOf(surface: 'shelf' | 'book'): 'book' | 'all' {
  return surface === 'book' ? 'book' : 'all';
}

/**
 * 写某一处的搜索范围。
 *
 * 界面已经不给切换了；保留这个写口是给旧状态迁移与测试用的，
 * 写进去也不会改变 `searchScopeOf` 的结论。
 */
export function setSearchScope(surface: 'shelf' | 'book', scope: 'book' | 'all'): void {
  setState(surface === 'book' ? { searchFloatScope: scope } : { searchScope: scope });
}

/**
 * 书库多选只在这一屏有效：筛选、分类、搜索词、排序、视图或换页一变，
 * 眼前就不是同一批书了，选择必须作废。
 *
 * 收口在三个写状态的出口，而不是逐个切换按钮里调：窄屏下拉、命令面板、
 * 输入框改词走的都不是同一条路，漏一个就会留着「已选 3 本」对着另一批书。
 */
function clearStaleBookSelect(before: ReturnType<typeof bookSelectContext>): void {
  if (state.libSelect && leavesBookSelect(before, bookSelectContext(state))) {
    state.libSelect = false;
    state.libSel = [];
  }
}

/** 就地改状态并广播。改完不广播 = 界面不动，这里统一收口。 */
export function setState(patch: Partial<ShellState>): void {
  const bookChanged = 'bookId' in patch && patch.bookId !== state.bookId;
  const before = bookSelectContext(state);
  Object.assign(state, patch);
  clearStaleBookSelect(before);
  /* 换了书：上一本的问答记录与在途请求都属于上一本（C4）。
     不清的话，A 书的答案会挂在 B 书的侧栏里；请求回来还会往新界面里写。 */
  if (bookChanged) {
    RT.aiAbort?.abort();
    RT.aiAbort = null;
    RT.askAbort?.abort();
    RT.askAbort = null;
    RT.aiBookId = '';
    RT.aiLog = [];
    /* 上下文属于上一本书：一句划线、一屏正文都带不过来 */
    RT.aiCtx = [];
    RT.aiNoteOpen = false;
    RT.aiNoteKw = '';
  }
  persist();
  notify();
}

/**
 * 写状态但不广播。
 *
 * 只给「用户正在打字」这类场景用：搜索框每敲一个字都整页重绘的话，
 * 输入框会被换掉、光标丢、中文输入法还会被打断。值本身是真的写进
 * 状态的，下一个真正的广播（切页、点按钮）会带着它一起生效。
 */
export function setStateQuiet(patch: Partial<ShellState>): void {
  const before = bookSelectContext(state);
  Object.assign(state, patch);
  clearStaleBookSelect(before);
}

/**
 * 只落盘、不广播（A-24）。
 *
 * `setStateQuiet` 写的输入（搜索词）不会自己触发 persist；关闭浮层时用它补
 * 一次正常持久化，避免「关掉浮层再重开插件，搜索词丢了」，又不额外重绘一次。
 */
export function persistShellState(): void {
  persist();
}

/** 读当前状态 → 改 → 写回。适合「先读旧值再改」的场景（筛选切换、收藏） */
export function mutateState(fn: (s: ShellState) => void): void {
  const before = bookSelectContext(state);
  fn(state);
  clearStaleBookSelect(before);
  persist();
  notify();
}

function persist(): void {
  try {
    const { overlay, libKw, noteKw, noteTag, noteTagOpen, noteSelect, noteSel, noteRangePick, libSelect, libSel, searchKw, searchMode, searchRangePick, ideaDraft, pdfPage, aiKw, aiOpen, aiExport, ...rest } = state;
    // 浮层与输入框内容不落盘：下次打开还停在上次的弹窗上很怪
    window.localStorage.setItem(LS_KEY, JSON.stringify(rest));
  } catch {
    /* 存不下就算了，界面状态不值得报错 */
  }
}

export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** 广播：壳层状态变了、或业务数据变了，都从这里走 */
export function notify(): void {
  for (const fn of listeners) {
    try {
      fn();
    } catch (e) {
      console.warn('[bz-reader] 视图重绘失败：', e);
    }
  }
}

/* ── 浮层 ── */
export function openOverlay(o: OverlayState): void {
  mutateState((s) => {
    s.overlay = o;
    s.ideaDirty = false;
    s.ideaConfirm = false;
    s.ideaDraft = null;
  });
}

/**
 * 强制重画当前浮层（A-09）。
 *
 * `overlayKey` 已经包含 `rev`，所以内容没变、但底层数据变了（正文搜索刚
 * 返回命中）时，把 rev +1 就能让订阅方认为「弹层内容变了」并调 `sync()`。
 * 直接在 dispatchAction 里 `setState({ overlay: {...} })` 同效，但那一刻
 * 可能没有弹层，这里统一判空。
 */
export function bumpOverlayRev(): void {
  const o = state.overlay;
  if (!o) return;
  setState({ overlay: { ...o, rev: (o.rev ?? 0) + 1 } });
}

/**
 * 关浮层。
 *
 * 写想法要先问一句：里可能有没保存的字。第一次关闭只把确认条亮出来，
 * 再关一次才真的丢。用「已经确认过」当判据而不是再弹一个模态——输入
 * 内容全程都在，看得见。
 *
 * `force` 给「保存」用：用户点了发送键，意思就是要这条，不该再问。
 */
export function closeOverlay(opts?: { force?: boolean }): void {
  const o = state.overlay;
  if (!opts?.force && o?.kind === 'idea' && state.ideaDirty && !state.ideaConfirm) {
    mutateState((s) => {
      s.ideaConfirm = true;
    });
    return;
  }
  /* 关掉 AI 浮卡 = 不要这个答案了。请求是流式的、按 token 计费；
     只清界面不掐请求，它会在后台跑完——用户以为取消了，钱照扣。 */
  if (o?.kind === 'ai') {
    RT.aiAbort?.abort();
    RT.aiAbort = null;
    /* 拖出来的位置只属于「这一次打开」：关掉就忘，下次还从文字旁边长出来 */
    RT.aiFloatPos = null;
  }
  mutateState((s) => {
    s.overlay = null;
    s.ideaDirty = false;
    s.ideaConfirm = false;
    s.ideaDraft = null;
  });
}

/**
 * 关编辑书籍信息弹层时的出口（2026-11-30 review R17）。
 *
 * 从「书籍详情」点进来的回详情；其余直接关。保存、取消/×、遮罩/Esc
 * 三个入口都走这一条，别各写一份。
 */
export function closeOrBackTo(o?: OverlayState | null): void {
  if (o?.kind === 'editmeta' && o.back) openOverlay(o.back);
  else closeOverlay();
}

/** 想法里的字变了：只有真的打了字才算「未保存」 */
export function markIdeaDirty(dirty: boolean): void {
  if (state.ideaDirty === dirty) return;
  state.ideaDirty = dirty;
}

/**
 * 记下正在打的字，不广播。
 *
 * 用 setStateQuiet：每敲一个字都重绘的话输入框会被换掉、光标丢、
 * 中文输入法还会被打断。真正需要它的是之后那次重绘（亮确认条）。
 */
export function setIdeaDraft(value: string): void {
  state.ideaDraft = value;
}

/** 「继续写」：收掉确认条，输入框原样留着 */
export function cancelIdeaClose(): void {
  mutateState((s) => {
    s.ideaConfirm = false;
  });
}

/* ── 收藏 / 分组 / 目标 ──
 * 2026-11-04 起这三样的**真相在业务数据**（book.favorite / book.shelf /
 * data.goal），ShellState 里这几个字段退化成界面缓存：
 *   - 启动 / 重扫后用 hydrateLibrary() 从书里灌回来；
 *   - 用户操作时先改缓存（界面立刻响应），再写业务数据（换设备才跟得走）。
 *
 * 为什么不能只留一份：只放 localStorage → 换设备全丢（P2-01）；
 * 只放 store → 每次渲染都要扫一遍 books 建索引，而渲染在翻页路径上。
 */
export function isFav(id: string): boolean {
  return state.favIds.includes(id);
}

export function toggleFav(id: string): boolean {
  const on = !isFav(id);
  mutateState((s) => {
    s.favIds = on ? [...s.favIds, id] : s.favIds.filter((x) => x !== id);
  });
  getShellSource()?.setFavorite(id, on);
  return on;
}

/**
 * 改年度目标。
 *
 * `silent`（P1-09）：拖动目标滑块时只写值、不广播。广播会让统计页整块重绘，
 * 手指还按在 `<input type=range>` 上就被换掉了，拖动中断。
 */
export function setGoal(books: number, opts: { silent?: boolean } = {}): void {
  const n = Math.min(200, Math.max(1, Math.round(books)));
  if (opts.silent) {
    state.goal = n;
    getShellSource()?.setGoal(n);
    return;
  }
  mutateState((s) => {
    s.goal = n;
  });
  getShellSource()?.setGoal(n);
}

/**
 * 从业务数据把收藏 / 分组 / 目标灌回界面缓存。
 *
 * 调用点：onload、syncVault 之后、迁移数据目录之后、一键恢复之后。
 * 不调用的话，同步进来的 `favorite: true` 在界面上永远不显示星标。
 */
/**
 * 把「可能是任意值」的分类字段收成字符串数组。
 *
 * 业务数据来自磁盘上的 JSON，类型上写着 `readonly string[]` 也不代表真跑不偏；
 * 这里逐个检查，遇到不是数组就返回 undefined，交给调用点回退单值 shelf。
 */
function stringListOf(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const out: string[] = [];
  for (const item of value as unknown[]) if (typeof item === 'string') out.push(item);
  return out;
}

export function hydrateLibrary(
  books: ReadonlyArray<{ id: string; favorite?: boolean; shelf?: string; shelves?: readonly string[] }>,
  goal?: number,
  shelfList?: readonly string[],
): void {
  state.favIds = books.filter((b) => b.favorite === true).map((b) => b.id);
  const shelves: Record<string, string> = {};
  const bookShelves: Record<string, string[]> = {};
  /* 空串也要进索引：它代表「明确未分类」，与「压根没归属」不是一回事
     （见 domain.shelfOf）。 */
  for (const b of books) {
    if (typeof b.shelf === 'string') shelves[b.id] = b.shelf;
    /* 多分类：有 shelves 就用它（含空数组=明确未分类），否则回退单值 shelf。
       两者都没有时不写条目——让 shelvesOf 走 subjects 兜底，与 shelfOf 一致。 */
    const many = stringListOf(b.shelves);
    if (many !== undefined) bookShelves[b.id] = many;
    else if (typeof b.shelf === 'string') bookShelves[b.id] = b.shelf ? [b.shelf] : [];
  }
  state.shelves = shelves;
  state.bookShelves = bookShelves;
  /* 分类名单只在传了值时才覆盖：有不少调用点只关心收藏与目标，
     传 undefined 意味着「名单没变」，不是「名单清空」。 */
  if (shelfList) state.shelfList = cleanShelfList(shelfList);
  if (typeof goal === 'number' && goal > 0) state.goal = Math.min(200, Math.round(goal));
  persist();
  notify();
}
