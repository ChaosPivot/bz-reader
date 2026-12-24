/* ============================================================
 * bz-reader · 阅读引擎接口（engine/reader-engine.ts）
 *
 * 阅读视图只认这一份接口：EPUB/TXT/CBZ 由 foliate 的 EngineHost 实现，
 * PDF 由 PdfEngineHost 实现。两者的「章节」语义不同（PDF 是页），但对
 * 视图层暴露同一组动作：翻页、跳转、搜索、标注、朗读取文。
 *
 * 这样做的理由：ReaderView 有 40 多处 `this.host.xxx`，把类型收成接口
 * 之后只需在创建处按格式选实现，业务分支能少一半。
 * ============================================================ */

import type { App } from 'obsidian';
import type { BookFormat } from '../data/schema';
import type { BaseHighlightActionResult, BaseNativeHighlightItem } from '../data/base-highlight';
import type { ReaderPrefs } from '../data/prefs';
import type { FoliateTOCItem } from '../types/foliate';
import type { HostAnnotation, MountOptions, SearchHit } from './host';
import type { OcrPage } from './pdf/ocr';
import { EngineHost } from './host';
import type { Anchor } from '../core/tts-anchor';
import { PdfEngineHost } from './pdf/host';
import { MangaEngineHost } from './manga/host';
import { BaseBookEngineHost } from './base/host';

/**
 * 跳转历史（「回到上一处」）。
 *
 * 2026-11-10 起两个引擎都有这条栈：PDF 本来就有（点目录 / 链接之前记一手），
 * EPUB 这次补上同一条。视图层只认这两个方法，不关心栈存在哪。
 *
 * 和 `pdfUi` 同一条约定：**现取，不缓存**——换书后旧对象作废。
 */
export interface HistoryUi {
  /** 回到上一处；没有历史时什么都不做 */
  back(): void;
  /** 有没有可退回的位置（头栏那颗图标据此决定亮不亮） */
  canBack(): boolean;
}

/**
 * PDF 独有的那套动作（头栏四颗图标里的三颗 + 排版面板 + 几条快捷键）。
 *
 * 不塞进 `ReaderEngine` 是因为 EPUB 上这些根本没有对应物：塞进去就得让
 * `EngineHost` 写十几个空实现，读代码的人分不清「没实现」和「故意不实现」。
 * 视图层按 `host.pdfUi?.` 取，没有就是这本不支持。
 *
 * 「回到上一处」曾经在这张表里，现在挪到 `HistoryUi`：EPUB 也要用。
 */
export interface PdfUi {
  rotation(): number;
  spread(): boolean;
  paged(): boolean;
  zoomIn(): void;
  zoomOut(): void;
  fitWidth(): void;
  fitPage(): void;
  /** 转到指定角度（0 / 90 / 180 / 270） */
  rotate(deg: number): void;
  setSpread(on: boolean): void;
  setPaged(on: boolean): void;
  /**
   * 头栏「排版」：缩放 / 旋转 / 单双页 / 翻页四行。
   *
   * `anchor` 是那颗按钮的视口矩形（`getBoundingClientRect()`），给了就把
   * 面板贴着它弹；命令面板 / 快捷键 / ⋮ 菜单没有坐标，传 null 回 CSS 兜底位。
   */
  toggleLayout(anchor?: { left: number; top: number; width: number; height: number } | null): void;
  toggleThumbs(): void;
  /** 复制菜单；`anchor` 给了就贴着那颗按钮摆 */
  openCopyMenu(anchor?: { right: number; bottom: number } | null): void;
  exportPage(): void;
  /** 直接产出一条链接（快捷键用，不弹菜单） */
  copyLink(kind: 'page' | 'view' | 'embed' | 'marks'): void;
}

/**
 * 漫画独有的那套动作（2026-11-22 二轮）。
 *
 * 和 `PdfUi` 同一个理由单独成接口：EPUB 上没有「页图」「适配档」这些东西。
 * 约定也一样：**现取，不缓存**——换书后旧对象作废。
 *
 * 第一版把这些控件做成画面里的悬浮工具条，作者否掉了：排版要像 PDF / EPUB
 * 那样收进头栏「排版」图标弹出的面板，缩略图收进头栏那颗图标。所以这里
 * 只剩两个入口，不再有 `zoomIn` / `goToPage` 之类给工具条用的方法。
 */
export interface MangaUi {
  /**
   * 排版面板：缩放 / 适配 / 逐格 / 裁边 / 调色 / 方向 / 单双页 / 翻页。
   *
   * `anchor` 是那颗头栏图标的视口矩形，给了就贴着它弹；命令面板 / 快捷键
   * / ⋮ 菜单没有坐标，传 null 回 CSS 兜底位。
   */
  toggleLayout(anchor?: { left: number; top: number; width: number; height: number } | null): void;
  /** 页缩略图带开关（默认关，开了才占底部一条） */
  toggleThumbs(): void;
}

/**
 * PDF 扫描页识别（OCR）的能力面。EPUB/TXT/CBZ 没有——它们天生有文字层。
 *
 * 和 `PdfUi` 同一条约定：**现取，不缓存**。壳层的识别编排只认这个形状，
 * 不 import PDF 引擎类。
 */
export interface PdfOcrUi {
  /** 这一页已识别出来的结果（没有就是 null） */
  of(page: number): OcrPage | null;
  /** 已认页数 / 总页数（界面写「已认 12 / 278 页」） */
  stats(): { done: number; total: number };
  /** 灌整本（开书时一次）：已经渲染的页会立刻换层 */
  apply(pages: Record<string, OcrPage> | null): void;
  /** 单页结果落地：替换这一页的文字层 */
  applyPage(page: number, ocr: OcrPage | null): void;
  /** 页文本（识别优先）：判断「这页有没有字」的最终口径 */
  pageText(page: number): Promise<string>;
  /** 一页渲染成位图（识别用），带出图时的显示角度与像素宽高 */
  image(
    page: number,
    maxWidth: number,
  ): Promise<{ blob: Blob; rotation: number; width: number; height: number } | null>;
}

/** 侧栏 AI 截图用的当前章快照（EPUB 专属；PDF 走画布裁切） */
export interface AiShotSource {
  /** 当前章节的 iframe 文档：取选中文字、克隆整章 HTML 都靠它 */
  doc: Document;
  /** iframe 元素本身：量它在宿主里的位置（分页器会把它横向平移） */
  frame: HTMLIFrameElement;
  /** 一屏的 CSS 宽 / 高（不是整章宽） */
  pageW: number;
  pageH: number;
  /** 整章排版宽（分页器把一章排成很多列；缩略图要把 html 撑到这么宽再左移） */
  contentW: number;
  /** 序列化后的整章文档：写进 sandbox iframe 当缩略图 */
  html: string;
}

export interface ReaderEngine {
  /** PDF 走另一套渲染；视图层据此隐藏排版面板、改页码文案 */
  readonly isPdf: boolean;
  /** 漫画走第三套渲染（图片页，没有文字层） */
  readonly isManga?: boolean;
  /** base 书走专用 Markdown 渲染引擎 */
  readonly isBase?: boolean;
  /**
   * 引擎自己的翻页方式（漫画有独立于全局 prefs.flow 的排版流）。
   * 不提供时视图层退回 PDF / EPUB 各自的偏好。
   */
  readonly readingFlow?: 'paged' | 'scroll';
  /**
   * PDF 是不是纯扫描件（首页没有文字层）。
   * 宿主拿它决定要不要先提醒一句「划词和搜索取不到文字」。
   */
  readonly isScanned?: boolean;
  readonly contentVertical: boolean;
  readonly contentRtl: boolean;
  readonly pageKey: string;
  readonly loadPhase: string;
  /** 诊断角标用的链路计数（EPUB 才真正累加；PDF 全 0） */
  readonly probe: { binds: number; taps: number; blocked: number };

  mount(container: HTMLElement, vaultPath: string, opts: MountOptions): Promise<void>;
  /**
   * 换掉当前书的内容（剪藏本实时刷新）：剪藏本没有文件、内容会随数据变，
   * 换完由调用方 `start()` 回原位。PDF 引擎不实现。
   */
  reopen?(book: import('../types/foliate').FoliateBook): Promise<void>;
  /**
   * 某一章的正文长度变准了（剪藏本渲染完一章时回填）。
   * 整本书的页数估算是按章字节数算的，缺了这一步就只能拿 1200 兜底。
   */
  setSectionSize?(index: number, size: number): void;
  /** 实测页数快照 / 恢复（剪藏本重建后总页数不要从当前这一章反推） */
  measuredPages?(): Map<number, number>;
  restoreMeasuredPages?(pages: ReadonlyMap<number, number>): void;
  start(cfi?: string, fraction?: number): Promise<void>;
  /**
   * 直接跳到第 index 章第一页（不经过 CFI）。
   *
   * 剪藏本生成摘要后正文变了，旧 CFI 的字符偏移会越界，重开这本书时
   * 只能按章节落。PDF 引擎不实现。
   */
  startSection?(index: number): Promise<void>;
  /**
   * 翻到下一页 / 上一页。
   *
   * 返回 false = **明确翻不动了**（全书最后一页 / 第一页），读完确认制靠这个
   * 信号弹结束界面（2026-11-27）。返回 void = 这个引擎判不出来（PDF 的连续
   * 滚动模式滚到底没有事件），调用方当「已移动」处理，不弹。
   */
  next(): Promise<boolean | void>;
  prev(): Promise<boolean | void>;
  goToPercent(fraction: number): Promise<void>;
  goToCfi(cfi: string): Promise<boolean>;
  goToHref(href: string): Promise<void>;
  goToChapter(title: string): Promise<boolean>;
  toc(): FoliateTOCItem[];
  currentChapterHref(): string;
  /** 当前章节序号（0 起）；剪藏本用它认「这是哪一篇」 */
  readonly currentChapterIndex: number;
  currentText(): string;
  /**
   * 侧栏 AI「截图」用的当前章快照（EPUB 专属）。
   *
   * 壳层不能直接摸 foliate 的 closed shadow DOM，所以由引擎把 iframe
   * 与几何量交出来；PDF 不实现（它用画布裁切）。
   */
  aiShotSource?(): AiShotSource | null;
  /**
   * 当前屏幕上的段落（朗读切「旁白 / 对白」用）。
   *
   * 与 `currentText()` 的分工：那个给 AI 看，压平即可；这个要保段落边界，
   * 否则整页只有一个声音。PDF 没有块结构，不实现。
   */
  currentBlocks?(): Array<{ tag: string; text: string; raw: string }>;
  /** 当前章的全部段落（预生成整章音频用） */
  currentChapterBlocks?(): Array<{ tag: string; text: string; raw: string }>;
  /**
   * 屏幕第一个字在整章正文里的位置（朗读起播定位用，2026-11-14）。
   *
   * 在 `currentBlocks()` 那一趟里顺手数出来，所以必须先取段落再读它；
   * 拿不到（PDF、纯文本退路）返回 null，调用方退回文本匹配。
   */
  pageAnchor?(): { block: number; offset: number } | null;
  /** 当前章标题（预生成 / 导出音频命名用） */
  currentChapterTitle?(): string;
  /**
   * 句子锚点 → 这一句的 Range（页级，逐句朗读用）。不实现就不高亮。
   *
   * 2026-11-14 起不再返回「宿主坐标里的矩形」：高亮在 iframe 内注册
   * CSS Custom Highlight，坐标交给浏览器排版，视图层不画框。
   */
  speechRange?(anchor: Anchor): Range | null;
  /**
   * 同上，但按**整章块序号**定位（离线包朗读用）。
   *
   * 和 `speechRange` 必须是两份坐标表：页级那份会被任何一次「取当前页
   * 文字」重置，拿它配整章序号就是整体偏移。
   */
  speechRangeChapter?(anchor: Anchor): Range | null;
  /** 这一句落在哪个书页文档里（高亮要在它自己的 realm 里注册） */
  speechDoc?(anchor: Anchor, chapter?: boolean): Document | null;
  /**
   * 这一句在不在眼前（跟随用）。
   *
   * 只在 iframe 视口内比，不搬宿主坐标——分栏模式下 `getClientRects()`
   * 是当前栏的视口坐标，屏外那一栏是负数或大于宽度。
   */
  speechInView?(anchor: Anchor, chapter?: boolean): boolean;
  /**
   * 把某一句滚到眼前（离线整章播放跟随用）。
   *
   * 交给分页器按 Range 算页码（foliate-js 的 tts.js 同一套做法）。
   * 返回 false 表示拿不到位置，调用方别再重试。
   */
  revealAnchor?(anchor: Anchor, chapter?: boolean): Promise<boolean>;
  /** 兜底高亮：老内核没有 CSS Custom Highlight 时用（覆盖层） */
  drawSpeechOverlay?(anchor: Anchor, chapter?: boolean): boolean;
  clearSpeechMark?(): void;
  exportChapters(opts?: {
    onProgress?: (done: number, total: number, title: string) => void;
    shouldStop?: () => boolean;
  }): Promise<Array<{ title: string; text: string }>>;
  search(
    kw: string,
    opts?: {
      shouldStop?: () => boolean;
      /** 只搜当前这一章（AI 依据「先到章、再章内找」用；PDF 忽略） */
      chapterOnly?: boolean;
      /** 指定章序号（与 chapterOnly 一起用，避免依赖「当前章」的刷新时序） */
      index?: number;
    },
  ): Promise<SearchHit[]>;
  /** 章名 → 章序号（AI 依据跳转要在目标章里搜，先算好序号）；找不到 -1 */
  chapterIndexOf?(title: string): number;
  clearSearch(): void;
  /** base 书手动刷新：重新解析 .base 并重渲染当前笔记 */
  reload?(): Promise<void>;
  /** base 书当前目录内所有笔记派生的原生 == 高亮（按目录章节 + 源码顺序） */
  nativeHighlights?(): readonly BaseNativeHighlightItem[];
  /** base 书：切换/添加当前选区对应的原生高亮（可带色名改色；直接改写源笔记） */
  toggleNativeHighlight?(mode?: 'toggle' | 'add', color?: string): Promise<BaseHighlightActionResult>;
  /** base 书：按源文件位置删除一个原生高亮 */
  deleteNativeHighlight?(
    path: string,
    sourceStart: number,
    sourceEnd: number,
  ): Promise<BaseHighlightActionResult>;
  /**
   * 只把词标在页面上，不再扫一遍。
   *
   * 从跨书搜索点一条结果跳过来时用：那一次搜索是在临时的离屏引擎里跑的，
   * 落到手上的书这里什么都没标，用户跳到那一页还得自己找那个词。
   * 只有 PDF 实现（EPUB 走 foliate 自己的 search）。
   * `locator` 是「点中的那一处」：同一页多处命中时，标出来的第一处要是它。
   */
  highlightQuery?(kw: string, locator?: string): void;
  setAnnotations(list: HostAnnotation[]): void;
  clearSelection(): void;
  /**
   * PDF / 漫画：进入或退出「画框」模式，返回切换之后是否处于模式中。
   *
   * 桌面有 Shift+拖动，手机没有 Shift、拖动又要留给滚动/翻页，
   * 所以手机上靠菜单显式进入：进入后拖一块就画完并自动退出，轻点页面也退出。
   */
  toggleFrameSelect?(): boolean;
  /** PDF / 漫画：退出画框模式（Esc 等）；不在模式中时是空操作 */
  cancelFrameSelect?(): void;
  refreshTheme(): void;
  applyPrefs(prefs: ReaderPrefs): void;
  pulseAt(cfi: string): Promise<void>;
  setViewportWidth(width: number, left?: number): void;
  /**
   * 正文右缘距阅读区右边的距离（px）。沉浸模式右下角的页码贴着这条线走。
   * 只有 EPUB/TXT/CBZ 实现；PDF 没有页码小字，不实现。
   */
  contentRightInset?(): number;
  /** 正文左缘距阅读区左边的距离（px）。沉浸模式左上角的章节名贴着这条线 */
  contentLeftInset?(): number;
  /** PDF 专用：还原上次的旋转角与双页排法。别的引擎不实现 */
  restorePdfView?(state: { rotation?: number; spread?: boolean } | null | undefined): void;
  /** 漫画专用：还原方向 / 单双页 / 缩放等按书记住的视角 */
  restoreMangaView?(state: import('./manga/settings').MangaViewState | null | undefined): void;
  /** PDF / 漫画专用：清掉本书排版覆盖后，按设置页全局值重新应用视图 */
  resetBookLayout?(prefs: ReaderPrefs): void;
  /** PDF 专用动作集；EPUB/TXT/CBZ 没有 */
  readonly pdfUi?: PdfUi;
  /** 漫画专用动作集（排版面板 + 缩略图）；别的引擎没有 */
  readonly mangaUi?: MangaUi;
  /** PDF 专用：扫描页识别。别的引擎没有 */
  readonly ocrUi?: PdfOcrUi;
  /** 跳转历史。两个引擎都实现（EPUB 2026-11-10 补上） */
  readonly historyUi?: HistoryUi;
  destroy(): Promise<void>;
}

/**
 * 按格式造引擎。
 *
 * pdf.js 本身是懒加载的（见 engine/pdf/pdfjs.ts）：这里的静态 import 只把
 * PDF 宿主的薄壳带进来，EPUB 用户不会付 800KB 的解析钱。
 */
export function createEngine(format: BookFormat, app: App): ReaderEngine {
  if (format === 'pdf') return new PdfEngineHost(app);
  if (format === 'cbz') return new MangaEngineHost(app);
  if (format === 'base') return new BaseBookEngineHost(app);
  return new EngineHost(app);
}
