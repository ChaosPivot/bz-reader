/* ============================================================
 * bz-reader · 阅读视图（view/reader-view.ts）
 *
 * 只做三件事：
 *   1. 把 foliate 引擎挂进画布（mount / destroy / 定位）
 *   2. 画原型那一套 chrome：悬浮工具条 + 底部进度条 + 划词色点条
 *   3. 把阅读进度与会话写回 store
 *
 * 2026-11-03 重做：**删掉全部旧界面**——旧的目录抽屉、搜索面板、排版面板、
 * 标注浮层（那套「文字工具框」）、移动端底栏与进度 sheet 全部移除。
 * 目录/书签/划线在左侧栏，搜索/排版/书摘/AI 在全局弹层层，划词条用壳层样式。
 * 这一版只有一条界面语言，不再有第二套。
 * ============================================================ */
import { ItemView, Menu, normalizePath, setIcon, type WorkspaceLeaf } from 'obsidian';
import { EngineHost, OpenCancelledError, type FootnoteInfo, type NativeHighlightTapInfo, type Rect, type RelocateInfo, type SelectionInfo } from '../engine/host';
import { createEngine, type ReaderEngine } from '../engine/reader-engine';
import { FONT_FAMILIES, normalizePrefs, pickPrefs, type ReaderPrefs } from '../data/prefs';
import { hasBookTypography, normalizePdfView, withBookLayout } from '../data/book-layout';
import {
  hasMangaLayoutOverride,
  mangaPositionOnly,
  normalizeMangaView,
  type MangaViewState,
} from '../engine/manga/settings';
import { recordPosition, type ReaderBook } from '../data/schema';
import type { LinkTarget } from '../data/deeplink';
import { parseWikilinkHref, wikilinkOf } from '../data/wikilink';
import { pdfColorFromName, pdfDisplayLabel, pdfSubpathOf } from '../data/pdf-link';
import { parsePdfLocator, pdfLocatorPage, pdfPageLocator, type PdfRectArea } from '../engine/pdf/locator';
import {
  HIGHLIGHT_COLORS,
  colorCss,
  highlightsOf,
  findHighlight,
  savedHighlight,
  toggleBookmark,
} from '../data/notes';
import { beginReadthrough } from '../data/reading-log';
import { ActivityTracker, attachChapter } from '../engine/activity';
import { createWakeLock, type WakeLockController } from '../core/wake-lock';
import { shouldPromptFinish } from '../engine/progress-fraction';
import { ClipOwnerRegistry } from './clip-owner';
import { askConfirm, type ConfirmAction, type ConfirmStat } from '../core/ui/confirm';
import { applyEngineMeta } from '../data/book-meta';
import { coverPathOf, ensureCoverFromFoliate } from '../data/cover';
import { speak, speakLang, type SpeakHandle } from '../core/speak';
import {
  billedChars,
  buildScript,
  estimateCost,
  startFromAnchor,
  startPointOf,
  ttsLangSupported,
  type PageAnchor,
  type ScriptKind,
  type ScriptSegment,
} from '../core/tts-script';
import { applySpeechHighlight, clearSpeechHighlight } from '../engine/speech-highlight';
import type { TtsErrorCode } from '../core/tts-api';
import {
  isFreeEngine,
  synthesizeFor,
  ttsCacheTag,
  ttsEngineReady,
  ttsMimeOf,
  ttsOnlineIsDeepseek,
  ttsVoiceFor,
  type TtsRoute,
} from '../core/tts-engine';
import { concatMp3, localServiceAlive, type LocalRequester } from '../core/tts-local';
import { prefetchPlan } from '../core/tts-prefetch';
import { TtsPlayer } from '../core/tts-player';
import { OfflinePlayer } from '../core/offline-player';
import { emptyBook, buildChapter, reorderChapters, upsertChapter, type ChapterSource } from '../core/offline-build';
import { matchChapter, type OfflineBook, type OfflineChapter } from '../core/offline-pack';
import {
  deletePack,
  findPack,
  packBytes,
  readChapter,
  readManifestState,
  writeChapter,
  writeManifest,
} from '../data/offline-store';
import { vaultPackFS } from '../data/vault-pack-fs';
import { concatWav } from '../core/wav';
import { TtsCache, cacheKey, cachePrefix, cachedSegmentCount } from '../data/tts-cache';
import { localRequester } from '../data/tts-request';
import { ttsBarHtml, ttsBarLift, ttsSourceLabel } from './tts-bar';
import { ocrBarAutoHide, ocrBarHtml, type OcrBarStage } from './ocr-bar';
import { ttsResumeHtml } from './tts-resume';
import { atChapterEnd, canResumeStart, resumeAnchorOf, resumeStartAnchor, sameChapter, type TtsResumePoint } from '../core/tts-resume';
import { ttsProgressHtml, type TtsTaskKind, type TtsTaskState } from './tts-progress';
import { notify, notifyNow, type NoticeHandle } from '../core/notice';
import { localeTag, t, type MsgKey } from '../i18n';
import { isMobileEnv, isMobileShell } from '../core/mobile';
import { envSummary, probeBlobIframe } from '../core/diagnose';
import { probeEnabled } from './debug-probe';
import { el, setHtml } from '../ui/dom';
import { closeJumpBar, openJumpBar } from './jump-bar';
import { pageLabelText, type PageLabelInput } from './page-label';
import { headTitleBox, headerTitleText, HEAD_TITLE_GAP } from './header-title';
import { chromeLabelMode } from './chrome-labels';
import { safeTopFor } from './safe-top';
import { setToc, clearToc, getToc, patchToc } from './toc-state';
import {
  availableActions,
  headerActionSpec,
  headerActionsFor,
  headerActive,
  isClipAction,
  type HeaderActionId,
} from './header-actions';
import { attachHeaderTooltip } from './header-tooltip';
import { planHeaderVisibility, roleOf } from './header-layout';
import { pdfActionRun, type PanelAnchor } from './pdf-actions';
import { faultHtml, loadingHtml, type FaultDiagLine } from './reader-fault';
import { formatOf } from '../data/book-repo';
import { onlyForRegion, SELECTION_ACTS, planToolbarHit, toggleMoreMenu, toolbarHtml } from '../shell/text-toolbar';
import { markReviewNextDate, markReviewPlanned, refreshBookReviewMarks, reviewDueState } from '../shell/review-marks';
import { hydrateToolbarIcons } from '../shell/toolbar-icons';
import { can } from '../data/entitlement';
import { bzEntryReady, openBzImageNote, probeBz } from '../data/bz-bridge';
import { findReviewApi } from '../data/review-bridge';
import { kbDoneOf } from '../data/kb-link';
import { VIEW_TYPE_TOC } from './side-view';
import { ImageViewerOverlay, closeImageViewer } from './image-viewer-overlay';

/* 注意：本类为了给 Obsidian 存 view 状态，重写了 getState()。
   所以在类内部直接写 getState() 拿到的是**视图自己的** {bookId}，
   不是壳层状态。壳层那套必须用下面这两个别名，否则会静默拿错对象
   （表现：主题不跟随、侧栏与排版面板以为没打开书）。 */
import {
  closeOverlay,
  dismissesOnSelect,
  getState as getShellState,
  opensTextPanel,
  setState as setShellState,
  setStateQuiet,
  subscribe,
  notify as notifyShell,
  type OverlayKind,
  type CiteRow,
} from '../shell/state';
import { openOverlay } from '../shell/state';
import { tapIntent } from './tap-intent';
import { debugEvent, setDebugMeta } from '../data/debug-log';
import { clearTitleToc, isTitleToc, markTitleToc } from './title-toc';
import { pagingKeyAction, type PagingDirection } from './paging-key';
import { tapDirection, type TapSide } from './tap-direction';
import { immersiveExitHint, updateImmersiveHolders } from './immersive';
import { chromeBottomOverlap } from './bottom-gap';
import { destroyQuietly } from '../core/safe-destroy';
import { anchoredPlacement } from '../shell/anchored-style';
import { RT, onNotesChanged } from '../shell/runtime';
import { addCheckin, checkinStats, dayKey } from '../shell/checkin';
import { toTextHits, type TextHit } from '../shell/text-search';
import { shouldNotifyRelocate } from './relocate-notify';
import { isClipBookRecord } from '../data/clip-book-entry';
import {
  clipSaveText,
  clipSummaryText,
  clipBookIsEmpty,
  currentClipVersion,
  loadClipBook,
  makeClipBookForApp,
  markClipChapterRead,
  openClipbookPanel,
  saveClipChapter,
  summarizeClipChapter,
  reportClipSeconds,
  type ClipBookSnapshot,
} from '../data/clip-book';
import type { ClipBookHandle, ClipChapter } from '../engine/clipbook';
import { ChapterClock } from '../data/clip-epub/chapter-clock';
import { ClipReportQueue } from '../data/clip-epub/report-queue';
import { addChapterSeconds, clipLanding, type ClipLanding } from '../data/clip-epub/sidecar';
import { carryMeasuredPages, clipStructureChanged, migrateClipKey, syncClipChapterMeta } from '../data/clip-epub/refresh';
import { DEFAULT_CLIP_SCOPE, type ClipScope } from '../data/clip-epub/scope';
import { getShellSource, shellPrefs, shellSettings } from '../shell/source';
import { OCR_BATCH, PdfOcrRunner, ocrRedoNeedsConfirm, ocrScopeStats, type OcrScopeStats, type PdfOcrHostLike } from '../shell/pdf-ocr';
import { pdfOcrEngineOf } from '../data/settings';
import { copyRegionCard } from '../shell/region-card';
import { collectPdfBacklinks, invalidatePdfBacklinks } from '../data/pdf-backlink';
import { epubBacklinkHits } from '../data/epub-backlink';
import { dispatchAction, requireCap, autoMarkCurrentSelection } from '../shell/actions';
import { clearBaseHighlights, nativeHighlightBarHtml, setBaseHighlights } from '../shell/base-highlights';
import { BASE_HIGHLIGHT_EMOJI, type BaseHighlightActionError, type BaseNativeHighlightItem } from '../data/base-highlight';
import { shouldAutoMarkOnSelect, shouldAutoMarkRegion, type AutoMarkGate } from '../shell/auto-mark';
import type { AiShotCapture } from '../shell/ai-context';

export const VIEW_TYPE_READER = 'bzr-reader-view';

/**
 * 命令面板可触发的阅读动作（plugin.ts 注册命令时用这个类型）。
 *
 * `pdf-*` 那一组只在 PDF 上有对应物：EPUB 上按下就是什么都不做，所以
 * 分派里统一用 `host.pdfUi?.` 取值，取不到就安静退出，不弹「不支持」——
 * 用户给一条命令绑了全局键，切到 EPUB 时最烦的就是每按一次弹一次提示。
 */
export type ReaderCommand =
  | 'next'
  | 'prev'
  | 'focus'
  | 'fullscreen'
  | 'bookmark'
  | 'typography'
  | 'bookmap'
  | 'guide'
  | 'tts'
  | 'help'
  | 'pdf-zoom-in'
  | 'pdf-zoom-out'
  | 'pdf-fit-width'
  | 'pdf-fit-page'
  | 'pdf-rotate'
  | 'pdf-spread'
  | 'pdf-paged'
  | 'pdf-thumbs'
  | 'pdf-copy-link'
  | 'pdf-export-page'
  | 'pdf-ocr-page'
  | 'pdf-ocr-batch'
  | 'pdf-ocr-stop'
  | 'pdf-ocr-clear'
  | 'pdf-region-card'
  | 'pdf-back';

/** 读完不再按进度阈值判：末页再翻一次才弹结束界面（2026-11-27 用户拍板） */

/**
 * 两份反链清单是不是同一份。
 *
 * 链接索引每动一下都会重算一次；不比对就每次整块重绘侧栏，
 * 正在滚动 / 悬停的列表会被打断。字段全对得上才认为没变。
 */
/**
 * 把 blob 解成可画的图（PDF 整页图裁切用）。
 *
 * 一张图读完就 revoke：截图是低频动作，但也不能把 blob URL 留在内存里。
 */
function blobToImage(blob: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('image load failed'));
    };
    img.src = url;
  });
}

/**
 * 框选区里的文字（EPUB 截图用）。
 *
 * 坐标口径是 iframe 内容坐标：元素矩形在整章布局里（分页器把一章排成
 * 很多列），不是当前屏的 0..632。逐字符测矩形，和朗读的取文口径一致；
 * 只跑一次、只用于给模型补一句「框里是什么」。
 */
function textInRect(doc: Document, rect: { left: number; top: number; right: number; bottom: number }): string {
  const body = doc.body;
  if (!body) return '';
  const walker = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
  const probe = doc.createRange();
  let out = '';
  let node = walker.nextNode();
  while (node) {
    const text = node as Text;
    /* 先量整块：框外那几段整块跳过，不然整章每个字都要一次 layout 读取 */
    const host = text.parentElement;
    const box = host?.getBoundingClientRect();
    if (
      box &&
      (box.right <= rect.left || box.left >= rect.right || box.bottom <= rect.top || box.top >= rect.bottom)
    ) {
      node = walker.nextNode();
      continue;
    }
    const data = text.data;
    for (let i = 0; i < data.length; i += 1) {
      probe.setStart(text, i);
      probe.setEnd(text, i + 1);
      const r = probe.getBoundingClientRect();
      if (r.right <= rect.left || r.left >= rect.right || r.bottom <= rect.top || r.top >= rect.bottom) {
        continue;
      }
      out += data[i];
    }
    node = walker.nextNode();
  }
  return out.replace(/\s+/g, ' ').trim();
}

/**
 * 给序列化的书页文档补一条位移：缩略图 iframe 只有一屏大，要把当前这一屏
 * 挪到视口里（分页模式横向、滚动模式纵向）。
 */
function shiftSnapshot(
  html: string,
  axis: 'x' | 'y' | null,
  amount: number,
  contentW = 0,
): string {
  const width = contentW > 0 ? `width:${Math.round(contentW)}px !important;` : '';
  const shift = axis && amount > 0 ? `transform:translate${axis}(-${Math.round(amount)}px) !important;` : '';
  if (!width && !shift) return html;
  const css = `<style>html{${width}${shift}}</style>`;
  return /<head[^>]*>/i.test(html) ? html.replace(/<head([^>]*)>/i, (m) => `${m}${css}`) : `${css}${html}`;
}

/** 两份反链清单是不是同一份（见上方注释） */
function sameCites(a: ReadonlyArray<CiteRow>, b: ReadonlyArray<CiteRow>): boolean {
  if (a.length !== b.length) return false;
  return a.every((x, i) => {
    const y = b[i];
    return (
      x.sourcePath === y.sourcePath &&
      (x.page ?? 0) === (y.page ?? 0) &&
      (x.label ?? '') === (y.label ?? '') &&
      (x.color ?? '') === (y.color ?? '') &&
      (x.locator ?? '') === (y.locator ?? '') &&
      (x.chapter ?? '') === (y.chapter ?? '') &&
      (x.text ?? '') === (y.text ?? '') &&
      (x.pct ?? -1) === (y.pct ?? -1)
    );
  });
}

/**
 * 所有处于沉浸态的阅读视图。
 *
 * body 上的 class 是全局的，视图是多实例的：两个 tab 各开一本书时，关掉 A
 * 不能把 B 的沉浸一起摘掉（A-27）。集合非空才保留 class，onClose 只释放
 * 自己这一份。
 */
const immersiveHolders = new Set<ReaderView>();

/** 阅读视图对外暴露给插件的能力（开书、开侧栏、拿 store） */
export interface ReaderHostApi {
  app: import('obsidian').App;
  store: import('../data/store').ReaderStore;
  repo: import('../data/book-repo').BookRepo;
  openShelf: () => void;
  openTocSidebar: (tab?: 'toc' | 'bookmarks' | 'highlights' | 'ai') => void;
  /** BSP v1：把读书状态推到 bz home 的灵动岛；没装 bz home 时为 null */
  surface?: import('../integration/surface').ReaderSurface | null;
}

/**
 * 剪藏本的「计时 + 轮询」主人：同一个 bookId 只允许一个。
 * 把 tab 拖到新窗口会开第二个视图，两边各记一遍时长、页码也各走各的。
 */
const clipOwners = new ClipOwnerRegistry<ReaderView>();

/**
 * 剪藏本阅读时长的上报窗口（2026-11-13）。
 *
 * 时间线：每 15 秒一拍攒进队列 → 最多等这么久批量发一次。60 秒的理由：
 * 剪藏本那边的流水是整分钟入账，窗口太短会让每次上报都凑不满 1 分钟
 * （零头留在账上，报告里看不见），太长则关书前长时间不落地、剪藏本列表
 * 一直显示 0 分钟。切章和关书另有立即补发，不依赖这个窗口。
 */
const CLIP_REPORT_WINDOW_MS = 60_000;

/** 控制条上显示的这一小段，认位置用，不抢正文的注意力 */
function snippetOf(text: string): string {
  const flat = String(text ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > 42 ? `${flat.slice(0, 42)}…` : flat;
}

/** 导出文件名：去掉路径分隔符与 Windows 不认的字符 */
function safeFileName(raw: string): string {
  const s = String(raw ?? '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return s || 'audio';
}

/** base 书划词色点：沿用插件四色与圆形色点样式，后三色显示 Obsidian emoji 圆点 */
function baseHighlightColors(): Array<{ value: string; css: string; emoji?: string; label?: string }> {
  return HIGHLIGHT_COLORS.map((c) => {
    const emoji = BASE_HIGHLIGHT_EMOJI[c.value];
    return {
      ...c,
      ...(emoji ? { emoji } : {}),
      ...(c.value === 'amber' ? { label: t('tool.highlight') } : {}),
    };
  });
}

export class ReaderView extends ItemView {
  private api: ReaderHostApi;
  private bookId = '';
  private pendingCfi = '';
  /**
   * 和 `pendingCfi` 二选一：直接跳到第几章第一页。
   *
   * 摘要改过正文之后旧 CFI 一定对不上（字符偏移会越界），重开这本书时
   * 只能按章节落，不能把那个 CFI 再喂给引擎。
   */
  private pendingSection = -1;
  /** 从跨书搜索跳过来时「要找的词」：挂好之后标在页面上，别让人自己找 */
  private pendingQuery = '';
  private book: ReaderBook | null = null;
  private mounted = false;
  private mounting = false;
  /** resize 监听只挂一次（重试时不重复挂，P3-18） */
  private resizeBound = false;
  private closed = false;
  /** 正文搜索的代号：换词、关书都会 +1，旧一轮的 await 回来一看就知道作废了 */
  private searchGen = 0;
  /**
   * 本次会话里用户是否真的翻过页（B14）。
   *
   * 打开一本书会先来一次「定位到上次读到的地方」的 relocate；那次不是
   * 「读到了这里」，而是「上次读到过这里」。把它当进度写下去，就会出现
   * 「在电脑上点开一本没读完的书 → 手机上的进度被盖回去」。
   */
  private userTurned = false;
  private teardown = (): void => undefined;

  private host: ReaderEngine;
  private tracker = new ActivityTracker();
  /** BSP：暂停后本次已读秒数（tracker 停表后 elapsedSeconds 还是最后值） */
  private surfacePausedSeconds = 0;
  private prefs: ReaderPrefs;
  /** 这本书最近一次算出的反链：切走页签再切回来要在侧栏里重放 */
  private cites: CiteRow[] = [];
  /** EPUB 反链的重算防抖计时器（链接索引变动是一阵一阵的） */
  private citesTimer: number | null = null;
  /** 点 PDF 自带批注时弹的那张小卡（一次只留一张） */
  private faCard: HTMLElement | null = null;

  private rootEl: HTMLElement | null = null;
  private stage: HTMLElement | null = null;
  private selbar: HTMLElement | null = null;
  private selbarHideTimer: number | null = null;
  private lastSurfaceSelAt = 0;
  private pagesEl: HTMLElement | null = null;
  /** 正在等框选结果时，Esc / 再点一次「截图」用它取消上一次 */
  private aiShotCancel: (() => void) | null = null;
  /** 沉浸模式左上角的章节名（非沉浸时是空串，CSS 按 :empty 收走） */
  private chapterEl: HTMLElement | null = null;
  /** 沉浸模式右下角的页码小字（关的时候是空串，CSS 按 :empty 收走） */
  private pageNoEl: HTMLElement | null = null;
  /** 桌面非沉浸：挂进宿主状态栏的页码（右下角会被状态栏挡住，2026-11-12 用户要求） */
  private statusPageEl: HTMLElement | null = null;
  /** 最近一次进度里的页码数字：设置里切口径时不用等下一次翻页就能重算 */
  private lastPageInfo: PageLabelInput | null = null;
  /** 挂进宿主头栏的动作（按 id 索引，重画时复用） */
  private headerEls = new Map<string, HTMLElement>();
  /** 手机上自绘的书名元素（宿主那个在窄屏会被挤成 0 宽） */
  private headTitleEl: HTMLElement | null = null;
  /** 沉浸：藏掉宿主上下两条栏 */
  private immersive = false;
  /** 真机诊断角标（临时） */
  private probeEl: HTMLElement | null = null;
  private tapCount = 0;
  private lastZone = '-';
  private lastPct = 0;
  /** 上次 notifyShell 的时间与百分比（翻页节流，见 view/relocate-notify.ts） */
  private lastNotifyAt = 0;
  private lastNotifiedPct = 0;
  private lastTurnAt = 0;
  private lastKeyBefore = '';
  private lastKeyAfter = '';

  /* ── 剪藏本（活书，2026-11-13） ─────────────────────────
   * 书架上那本固定入口没有文件：数据从 bz 剪藏本现拉，章节按需渲染。
   * 这里管三件事：清单快照、按章计时、以及「数据变了就换一本」。 */
  private clipSnap: ClipBookSnapshot | null = null;
  private clipHandle: ClipBookHandle | null = null;
  private clipVersion = '';
  private clipKey = '';
  private clipClock = new ChapterClock();
  /** 已回写「已读」的 key：同一次打开不重复调 bz */
  private clipReported = new Set<string>();
  /** 数据版本轮询（20s 一次；只在剪藏书里跑） */
  private clipWatch: number | null = null;
  private clipRefreshing = false;
  /** 「一篇都没有」只提示一次（数据被清空时别每 20 秒刷一条） */
  private clipEmptyNotified = false;
  /** 认领了哪本剪藏本（关书时按它释放计时权） */
  private clipOwnerId = '';
  /**
   * 待回写给剪藏本的秒数（切章时攒、窗口到了一次发走）。
   *
   * 不能每拍都写盘：15 秒一拍，读一小时就是两百多次读改写。也不能等关书
   * 才发——用户开着书去干别的，那一篇永远显示 0 分钟。
   */
  private clipReportQueue = new ClipReportQueue();
  /** 上报节流定时器（60 秒窗口；关书 / 切走时立刻补发并清掉） */
  private clipReportTimer: number | null = null;
  /**
   * 剪藏状态栏项（2026-11-13）：桌面左下角那行「来源 · 已读」。
   *
   * 以前是正文下方一条底条，左边写着来源/状态/本章时长，右边四个按钮。
   * 底条占一行，还要为宿主状态栏 / 移动导航条让位（桌面 35px、手机 84px）；
   * 那串状态又和章节副标题重复（副标题本来就有来源和日期）。
   * 现在动作进头栏 / ⋮，状态挪到状态栏，底条整个撤掉。
   */
  private statusClipEl: HTMLElement | null = null;
  /** 「存为剪藏」在途：头栏图标是 div，没有 disabled，用标志位防连点 */
  private clipSaving = false;
  /** 「生成摘要」在途：AI 要几秒，期间再点一次会重复烧 token */
  private clipSummarizing = false;
  /**
   * 「正在生成摘要」那条常驻通知的句柄。
   *
   * timeout 传 0（生成要十几秒，3 秒就消失像没点上），出结果或关 tab 时
   * 由这里收掉——绝不能留一条只能手动点的通知挂在屏幕上。
   */
  private clipSummaryNotice: NoticeHandle | null = null;
  /**
   * 下一轮剪藏本刷新**强制重建**。
   *
   * 摘要只改一章的内容，不改章节结构（key / 标题都没动），`clipStructureChanged`
   * 会判成「没变」而走就地同步——那样新段落根本不会重新渲染。摘要一旦成功就
   * 置这个位，让这一次刷新走换书路径（位置由 CFI 迁移保住）。
   */
  private forceClipRebuild = false;
  /**
   * 这本书是按哪个「汇总范围」建的（2026-11-14）。
   *
   * 设置里改了范围不会改 bz 的 dataVersion，轮询就看不到变化——所以轮询
   * 每次顺带比一次这个值，不一致就走重建路径，读者改完三秒内就看到新书。
   */
  private clipScope: ClipScope | null = null;
  /** 构建时注入（manifest 版本 + 时间戳），见 esbuild.config.mjs 的 __BZ_BUILD_TAG__ */
  private static readonly BUILD_TAG = __BZ_BUILD_TAG__;

  /* 并排对照：副卷自己一套引擎，主卷的进度与标注一概不受影响 */
  private parallelOn = false;
  private parallelId = '';
  private host2: ReaderEngine | null = null;
  /** 副卷正在开（mount + start 那一段）：这段时间拒绝第二次开启 */
  private parallelOpening = false;
  private stage2: HTMLElement | null = null;

  /* 朗读：DeepSeek 真人声走 ttsPlayer，系统语音走 voice；两条路共用一个开关。
     翻页即停，避免「翻过去了还在念上一页」 */
  private speaking = false;
  /**
   * 已经点了朗读、但播放器还没建好（2026-11-15）。
   *
   * 这段时间原来完全静默：取页块、匹配离线章、探活、切整章脚本，本地引擎还要
   * 弹一次「要不要先备整章」。用户看不到任何变化，就会再点一次——而第二次
   * 走的还是「开始」，两条链路叠着跑。现在它进「准备中」：浮条立刻出现、
   * 主按钮转圈，再点一下就是取消。
   */
  private ttsOpening = false;
  /** 每次开始 / 取消都 +1：准备中被取消时，飞在半路的启动流程见到号变了就收手 */
  private ttsOpenToken = 0;
  private voice: SpeakHandle | null = null;
  private ttsPlayer: TtsPlayer | null = null;
  private ttsBarEl: HTMLElement | null = null;
  /** 续听浮窗（2026-11-15）：和朗读条同一个位置，停下之后出现 */
  private ttsResumeEl: HTMLElement | null = null;
  /**
   * 停止那一刻的 pageKey（2026-12-14）。
   *
   * 只用于「手动停止 → 再点朗读」：同页才接上次那一句。用户翻走之后
   * 再点朗读，要的是从眼前这一页开始，不是被拽回旧位置。重开书 / 换视图
   * 后为 null，交给「继续听」浮窗那条老路。
   */
  private ttsResumePageKey: string | null = null;
  /** 轮到这一章时，离线包对不上正文、已经回退实时合成 */
  private ttsPackStale = false;
  /**
   * 正在念的那一句挂在哪份书页文档上（2026-11-14）。
   *
   * 高亮在 iframe 自己的 `CSS.highlights` 里注册，停止 / 换句时要落到
   * **同一份文档**去删——宿主那份注册表管不到书页。
   */
  private speechDoc: Document | null = null;
  /** 这一句有没有画上（跟随用它决定要不要翻页） */
  private speechShown = false;
  private ttsIndex = 0;
  /**
   * 这一轮朗读用的整章脚本（2026-11-15）。
   *
   * 停下时要把「念到哪一句」写成续听记录，得从脚本里取回那一句的块序号与
   * 块内偏移；播放器内部那份脚本不对外暴露，所以视图留一份引用。
   */
  private ttsSegments: readonly ScriptSegment[] = [];
  private ttsKind: ScriptKind = 'narration';
  private ttsSnippet = '';
  /** 「更多」展开中：浮条每次重画都按这个字段来，不读 DOM */

  /** 这一段音频是哪来的（按整章句序号记，重播同一句会覆盖，不重复计数） */
  private ttsSourceMap = new Map<number, 'cached' | 'live'>();
  /** 已经念到的段：预取会提前合成好几段，徽标只算「听过的」 */
  private ttsHeard = new Set<number>();
  /** 正在播的是离线包（整章都来自包，不再统计缓存/实时） */
  private ttsOffline = false;
  /** 程序自己在翻页（用来和「读者手动翻页」区分，别把手动翻页当成跟随失败） */
  private ttsRevealing = false;
  /** 读者最后一次手动翻页的时间：之后 8 秒内不抢页面 */
  private ttsManualTurnAt = 0;
  private ttsChars = 0;
  private ttsCost = 0;
  private ttsTotal = 0;
  /**
   * 这一轮合成的音频是什么格式（2026-11-14）。
   *
   * DeepSeek 只会给 wav，本地服务可能是 mp3 / opus。`<audio>` 靠 MIME 猜
   * 解码器，写错了有的平台直接不出声。每次合成回来就更新它，建 blob URL 时用。
   */
  private ttsMime = 'audio/wav';
  /** 每次开始朗读 +1：等 AI 标角色的那几秒里用户可能已经停了 */
  private ttsRun = 0;
  /** 正在预生成本章音频（再点一次取消） */
  private prefetching = false;
  /** 这一轮整章预生成的编号：停止时 +1，旧循环见到号对不上就收手。
   *  只翻 `prefetching` 一个布尔值的话，旧循环的 finally 会把新任务的开关
   *  一起关掉（停完立刻再点开始，新任务跑一半就没了） */
  private prefetchToken = 0;
  /** 正在整本预生成（浮层按钮按第二下 = 停） */
  private prefetchingBook = false;
  /** 同上，整本那一轮的编号 */
  private prefetchBookToken = 0;
  /** 正在导出本章（进度卡上的「停止」据此收手） */
  private exportingChapter = false;
  /** 导出的编号：连点两下不能变成两份并发合成 */
  private exportToken = 0;
  /**
   * 预生成进度卡（2026-11-14 取代原来的常驻通知）。
   *
   * 三种流程（整章 / 整本 / 导出本章）共用一张卡：阶段名、进度条、
   * 剩余量、卡住与失败提示都在这里；`ttsProgAt` 是「最后一次有进展」
   * 的时刻，卡住检测拿它跟现在比。
   */
  private ttsProgEl: HTMLElement | null = null;
  private ttsProgState: TtsTaskState | null = null;
  private ttsProgAt = 0;
  private ttsProgTick: number | null = null;
  private ttsProgHideTimer: number | null = null;
  private ttsProgPaintAt = 0;
  /** 失败后「重试」要重跑哪个动作 */
  private ttsProgRetry: (() => void) | null = null;

  /* 每日打卡：按 tracker 的已读秒数增量记账。
     以前只在关 tab 时 addCheckin 一次——开着 tab 读一整天，统计页永远 0。 */
  private checkinTimer: number | null = null;
  private lastCheckinElapsed = 0;

  private tapHandler: (
    zone: 'prev' | 'next',
    info?: {
      x: number;
      y: number;
      width: number;
      source: string;
      scrollLeft: number;
      within: number;
      screenX: number;
    },
  ) => void = () => undefined;

  private selection: SelectionInfo | null = null;
  private selectionAt = 0;
  /** PDF 划词自动复制的防抖定时器（拖动选区时只落最后一次） */
  private pdfCopyTimer: number | null = null;
  /**
   * 最近一次「选中自动划线」落线的时刻（2026-11-29）。
   *
   * 落线要重绘书页，重绘会把正文选区清掉、触发一次 onSelect(null)——
   * 那一下不是用户离开，工具条不能跟着收。这里记一个短窗口（900ms），
   * 窗口内的 null 直接忽略。
   */
  private autoMarkedAt = 0;
  private lastCfi = '';
  private lastPercent = 0;
  private lastChapterTitle = '';
  /** 上一拍的章节序号：剪藏书的 tocItem 可能拿不到标题，靠序号认换章 */
  private lastChapterIndex = -1;
  /** 上一次壳层浮层的种类：用来判断「刚打开文字面板」那一下（见 opensTextPanel） */
  private lastOverlayKind: OverlayKind | '' = '';
  private offShell: (() => void) | null = null;
  private offNotes: (() => void) | null = null;
  private lastTapAt = 0;

  /* 阅读时屏幕常亮（2026-11-24 通用化）：所有书共用一个控制器，开书时按
     prefs.keepAwake 申请，关书释放；切后台由浏览器自动放、回前台重申请。 */
  private readonly wakeLock: WakeLockController;

  /* 扫描页识别：编排在壳层（shell/pdf-ocr），引擎只负责出图与铺层 */
  private readonly ocr: PdfOcrRunner;
  /** 「这本是扫描件」只提醒一次，别每次开书都弹 */
  private scannedNoticed = false;
  /** 底部识别控制条（2026-11-15）：单页、一批、整本共用这一条 */
  private ocrBarEl: HTMLElement | null = null;
  /** 条子现在说的话；重画时只读它，不东取西拼 */
  private ocrBarStage: OcrBarStage | null = null;
  /** 失败原因（长文本），只进条子的 title */
  private ocrBarWhy = '';
  /** 单页完成自动收：只有这一种终态该自己走开 */
  private ocrBarTimer: number | null = null;
  /** 上一次单页识别没成的页：条子上「重试这一页」要用 */
  private ocrFailedPage = 0;

  constructor(leaf: WorkspaceLeaf, api: ReaderHostApi) {
    super(leaf);
    this.api = api;
    this.host = new EngineHost(api.app);
    this.wakeLock = createWakeLock(navigator);
    this.ocr = new PdfOcrRunner({
      app: api.app,
      book: () => this.book,
      host: () => this.ocrHost(),
      settings: () => shellSettings(),
      image: (page, maxWidth) => {
        const host = this.host;
        return host.ocrUi?.image(page, maxWidth) ?? Promise.resolve(null);
      },
      notify: (message, kind) => notify(message, kind === 'error' ? 'error' : kind === 'success' ? 'success' : 'info'),
      onProgress: (state) => {
        /* 批量 / 整本的进度与终态都走底部控制条。
           `last` 区分「跑完」和「被停」——只看 running=false 的话，
           用户点了停止也会被说成「认完 14 页」。 */
        if (state.running) {
          this.showOcrBar({ kind: 'running', page: state.page, done: state.done, total: state.total });
        } else if (state.last === 'stopped') {
          this.showOcrBar({ kind: 'stopped', pages: state.done, failed: state.failed }, state.error);
        } else if (state.last === 'done') {
          this.showOcrBar({ kind: 'batch', pages: state.done, failed: state.failed }, state.error);
        }
      },
    });
    /* 按平台取：桌面 prefsDesktop、手机 prefsMobile，新槽空着才回落旧的全局
       prefs。直接读 `store.get().prefs` 会永远拿到升级前那一份——手机上调好的
       字号行距都写在自己的槽里，重启后打开书版式就回到默认。 */
    this.prefs = pickPrefs(api.store.get(), isMobileEnv());
  }

  /**
   * 把 PDF 宿主的识别能力收成壳层要的形状。
   *
   * `ocrUi` 是 getter（每次现取），所以先取一次存进局部变量：不然下面每个
   * 回调都会再去拿一个新壳，切书之后指向的还是旧视图。
   */
  private ocrHost(): PdfOcrHostLike | null {
    const host = this.host;
    if (!host.isPdf) return null;
    const ui = host.ocrUi;
    if (!ui) return null;
    return {
      isScanned: host.isScanned === true,
      ocrOf: (page) => ui.of(page),
      ocrStats: () => ui.stats(),
      applyOcr: (pages) => ui.apply(pages),
      applyOcrPage: (page, ocr) => ui.applyPage(page, ocr),
      textOfPage: (page) => ui.pageText(page),
    };
  }

  /* ─────────────────── 扫描页识别 ─────────────────── */

  /**
   * 认指定的一页（命令 / 排版面板 / 划词条那颗「识别」都走这里）。
   *
   * `bookId` 给了就先核对：划词条可能还挂在另一本书上（切书后没重挂），
   * 认错书比不认更糟。
   */
  recognizePageAt(page: number, bookId?: string): void {
    if (bookId && this.book?.id !== bookId) return;
    this.recognizePage(page);
  }

  /* ── 底部识别控制条 ──
     单页、一批、整本共用一条（2026-11-15 用户要求，替掉右上角那行通知）：
     通知只能说一句，说不出「第几页 / 这批多少 / 还剩多少 / 能不能停」。 */

  /**
   * 亮出（或改字）底部那条。
   *
   * 单页完成会自己收：用户还要接着读，条子留着挡正文；
   * 失败 / 批量结束 / 手动停都留着——它们后面还有一步（重试 / 看结果）。
   */
  private showOcrBar(stage: OcrBarStage, why = ''): void {
    const root = this.rootEl;
    if (!root) return;
    if (!this.ocrBarEl) {
      this.ocrBarEl = el('div', 'bzr-ocrbar-wrap');
      this.ocrBarEl.addEventListener('click', (ev) => this.onOcrBarClick(ev));
      root.appendChild(this.ocrBarEl);
      /* 朗读条也在底部中间：两条同时出现时要错开，用根节点上的类做信号 */
      root.classList.add('has-ocrbar');
    }
    /* 底部禁区量一次：PDF 自带的缩放 / 页码条在右下，手机上还有宿主底栏。
       不写死数字——工具栏会换行、状态栏随插件图标数变高。
       变量写在根节点上（不是条子自己）：朗读条是它的兄弟，
       变量写在条子上兄弟读不到，只会拿到 fallback。 */
    root.style.setProperty('--bzr-ocr-bottom', `${this.ocrBarBottom()}px`);
    this.ocrBarStage = stage;
    this.ocrBarWhy = why;
    this.renderOcrBar();
    /* 条子高度也量一次：朗读条要按它往上让 */
    const h = Math.round(this.ocrBarEl.getBoundingClientRect().height || 0);
    root.style.setProperty('--bzr-ocr-h', `${h || 40}px`);
    if (this.ocrBarTimer !== null) {
      window.clearTimeout(this.ocrBarTimer);
      this.ocrBarTimer = null;
    }
    if (ocrBarAutoHide(stage)) {
      this.ocrBarTimer = window.setTimeout(() => this.hideOcrBar(), 3000);
    }
  }

  /**
   * 识别条距视口底边多少。
   *
   * 取两者较大：右下角状态栏（和朗读条同一套）+ PDF 自己的工具条上沿。
   * PDF 工具条在桌面是右下角一条，手机上会换行变高——一律量，不猜。
   */
  private ocrBarBottom(): number {
    const statusH = ttsBarLift(document.querySelector<HTMLElement>('.status-bar'));
    /* 只看当前阅读视图里的那条：多个标签页各有一本 PDF，取到别人的会量错 */
    const bar = this.rootEl?.querySelector<HTMLElement>('.bzr-pdf-toolbar') ?? null;
    const barRect = bar?.getBoundingClientRect();
    /* 沉浸模式整条隐藏（display:none）时别再把它当可见禁区 */
    const barTop = barRect && barRect.height > 0 ? Math.max(0, window.innerHeight - barRect.top) : 0;
    return Math.round(Math.max(14 + statusH, barTop + 8));
  }

  private renderOcrBar(): void {
    if (!this.ocrBarEl || !this.ocrBarStage) return;
    const stats = this.ocrHost()?.ocrStats();
    const html = ocrBarHtml({
      stage: this.ocrBarStage,
      recognized: stats?.done,
      totalPages: stats?.total,
      engine: pdfOcrEngineOf(shellSettings()),
      why: this.ocrBarWhy,
    });
    /* 走 DOMParser 而不是 innerHTML：目录审核的 no-inner-html 规则不许关 */
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    this.ocrBarEl.replaceChildren(...Array.from(parsed.body.childNodes));
    for (const slot of this.ocrBarEl.querySelectorAll<HTMLElement>('[data-icon]')) {
      setIcon(slot, slot.dataset.icon ?? '');
    }
  }

  private hideOcrBar(): void {
    if (this.ocrBarTimer !== null) {
      window.clearTimeout(this.ocrBarTimer);
      this.ocrBarTimer = null;
    }
    this.ocrBarEl?.remove();
    this.ocrBarEl = null;
    this.ocrBarStage = null;
    this.ocrBarWhy = '';
    this.rootEl?.classList.remove('has-ocrbar');
  }

  private onOcrBarClick(ev: MouseEvent): void {
    const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-act]');
    if (!target) return;
    /* 条子浮在正文上：不拦住会一路冒到翻页那一层 */
    ev.preventDefault();
    ev.stopPropagation();
    const act = target.dataset.act;
    const stage = this.ocrBarStage;
    if (act === 'ocrstop') {
      this.ocr.cancel();
    } else if (act === 'ocrclose') {
      this.hideOcrBar();
    } else if (act === 'ocrretry') {
      if (stage?.kind === 'page-failed') this.recognizePage(stage.page);
      else if (stage?.kind === 'batch') this.retryOcrFailed();
      else if (this.ocrFailedPage) this.recognizePage(this.ocrFailedPage);
    }
  }

  /** 条子上的「重试 N 页」：只重跑失败的那几页，不重扫整批 */
  private retryOcrFailed(): void {
    /* 重试也是按页计费的识别请求，不能绕开高级版门 */
    if (!requireCap('pdfOcr')) return;
    const failed = this.ocr.getState().failed;
    if (!failed.length) {
      notify(t('notice.pdf.ocrRetryNothing'), 'info');
      return;
    }
    void this.ocr.retryFailed().then((ran) => {
      if (!ran) notify(t('notice.pdf.ocrRetryNothing'), 'info');
    });
  }

  /** 认指定的一页（内部的实现）。入口散在六处，确认与能力位都收在这里 */
  private recognizePage(page = this.currentPageNumber()): void {
    if (!this.host.isPdf) {
      notify(t('notice.pdf.ocrOnly'), 'info');
      return;
    }
    /* 扫描页识别 2026-11-15 转正：按页计费，单独一道门。区域工具条那
       「识别」也走这里（onPdfOcr），所以只拦这一处就够。 */
    if (!requireCap('pdfOcr')) return;
    if (this.ocr.getState().running) {
      notify(t('notice.pdf.ocrBusy'), 'info');
      return;
    }
    const target = Math.max(1, Math.floor(Number(page) || 1));
    /* 这一页认过：再点就是覆盖 + 再发一次按页计费的请求，先问一句。
       没认过的页照旧点一下就认，不打扰。保持同步签名，六个调用点不用改。 */
    if (ocrRedoNeedsConfirm(this.ocr.recognized(), target)) {
      void this.askModalText(
        t('pdf.ocrRedo.title'),
        t('pdf.ocrRedo.body', { n: String(target) }),
        t('pdf.ocrRedo.ok'),
      ).then((ok) => {
        if (ok && !this.closed) this.doRecognizePage(target);
      });
      return;
    }
    this.doRecognizePage(target);
  }

  private doRecognizePage(target: number): void {
    /* 等确认的这几秒里可能又开了一批 */
    if (this.ocr.getState().running) {
      notify(t('notice.pdf.ocrBusy'), 'info');
      return;
    }
    this.showOcrBar({ kind: 'running', page: target, done: 0, total: 1 });
    void this.ocr.runPage(target).then((ok) => {
      if (!ok) {
        const why = this.ocr.getState().error;
        this.ocrFailedPage = target;
        this.showOcrBar({ kind: 'page-failed', page: target }, why);
        /* 条上只说「没认出来」：地址写错、密钥失效、CORS 被拦这些原因
           放不下，单独弹一条，否则用户只知道失败、不知道该改哪儿 */
        if (why) notify(t('notice.pdf.ocrFailed', { why }), 'error');
        return;
      }
      this.ocrFailedPage = 0;
      const ocr = this.ocrHost()?.ocrOf(target);
      const empty = !ocr || ocr.empty === true || (!ocr.lines.length && !String(ocr.text ?? '').trim());
      this.showOcrBar({ kind: 'page', page: target, layout: ocr?.layout === true, empty });
    });
  }

  /** 从当前页起认一批：读到哪儿认到哪儿，不默认整本烧钱 */
  private recognizeBatch(): void {
    void this.recognizeScope('batch');
  }

  /** 整本：把总页数当批次上限 */
  private recognizeBook(): void {
    void this.recognizeScope('book');
  }

  /**
   * 两个批量范围共用一张确认卡（2026-11-15 用户要求）。
   *
   * 先报账：这批覆盖哪几页、已有多少、新的多少。再给两颗按钮——
   * 「继续生成」只补新的，「重新生成」把整批重认（已有的覆盖、新的补上）。
   * 按页计费，两条路都要先问一句；单页识别保持点一下就重认，不弹卡。
   */
  private async recognizeScope(kind: 'batch' | 'book'): Promise<void> {
    if (!this.host.isPdf) {
      notify(t('notice.pdf.ocrOnly'), 'info');
      return;
    }
    /* 高级版门只在这一处：菜单、命令、弹窗上的两颗按钮都从这里分发 */
    if (!requireCap('pdfOcr')) return;
    if (this.ocr.getState().running) {
      notify(t('notice.pdf.ocrBusy'), 'info');
      return;
    }
    const total = this.ocrHost()?.ocrStats().total || 0;
    if (!total) {
      notify(t('notice.pdf.ocrNothing'), 'info');
      return;
    }
    const from = kind === 'batch' ? this.currentPageNumber() : 1;
    const limit = kind === 'batch' ? OCR_BATCH : total;
    const stats = ocrScopeStats(total, from, this.ocr.recognized(), limit);
    if (!stats.total) {
      notify(t('notice.pdf.ocrNothing'), 'info');
      return;
    }
    const choice = await this.askOcrScope(stats);
    if (choice === 'cancel') return;
    const redo = choice === 'redo';
    const pages = redo ? stats.redoPages : stats.continuePages;
    if (!pages.length) return;
    this.showOcrBar({ kind: 'running', page: pages[0], done: 0, total: pages.length });
    /* 把弹窗算好的页号原样交给引擎（不让它再往后补页）。引擎没排上队列时
       不会有进度回调：条子得自己收，不然永远停在「正在识别」 */
    void this.ocr.runPages(pages).then((ran) => {
      if (!ran) this.hideOcrBar();
    });
  }

  /** 识别这批文字：范围 / 已有 / 新页，两颗动作按钮按实际有没有意义显隐 */
  private async askOcrScope(stats: OcrScopeStats): Promise<'continue' | 'redo' | 'cancel'> {
    /* 有得补就把「继续生成」当主按钮：不覆盖、少花钱，误点的代价最小 */
    const primary: 'continue' | 'redo' = stats.canContinue ? 'continue' : 'redo';
    const actions: ConfirmAction[] = [{ role: 'cancel', label: t('notice.tts.confirmCancel') }];
    if (stats.canContinue) {
      actions.push({
        role: 'continue',
        label: t('pdf.ocrScope.scopeContinue'),
        kind: primary === 'continue' ? 'primary' : 'ghost',
      });
    }
    if (stats.canRedo) {
      actions.push({
        role: 'redo',
        label: t('pdf.ocrScope.scopeRedo'),
        kind: primary === 'redo' ? 'primary' : 'ghost',
      });
    }
    const pick = await askConfirm({
      kicker: t('pdf.ocrScope.kicker'),
      title: t('pdf.ocrScope.titlePages', { first: String(stats.first), last: String(stats.last) }),
      width: 520,
      stats: [
        { value: String(stats.total), label: t('pdf.ocrScope.statRange') },
        { value: String(stats.fresh), label: t('pdf.ocrScope.statFresh') },
        { value: String(stats.existing), label: t('pdf.ocrScope.statExisting') },
      ],
      notes: [t('pdf.ocrScope.fee')],
      callouts: stats.canRedo
        ? [{ text: t('pdf.ocrScope.redoWarn', { n: String(stats.existing) }) }]
        : [],
      actions,
    });
    return pick === 'continue' || pick === 'redo' ? pick : 'cancel';
  }

  /**
   * 头栏那颗「识别」：点开选范围（2026-11-15 用户要求）。
   *
   * 三种都带「跳过已认过的页」：重认花的是钱和时间，点错一次不该重跑一遍。
   */
  private openOcrMenu(ev?: MouseEvent): void {
    if (!this.host.isPdf) {
      notify(t('notice.pdf.ocrOnly'), 'info');
      return;
    }
    const page = this.currentPageNumber();
    const menu = new Menu();
    menu.addItem((item) =>
      item
        .setTitle(t('pdf.ocrScope.page', { n: String(page) }))
        .setIcon('scan')
        .onClick(() => this.recognizePage(page)),
    );
    menu.addItem((item) =>
      item
        .setTitle(t('pdf.ocrScope.next', { n: String(OCR_BATCH) }))
        .setIcon('scan-line')
        .onClick(() => this.recognizeBatch()),
    );
    menu.addItem((item) =>
      item
        .setTitle(t('pdf.ocrScope.book'))
        .setIcon('book-open')
        .onClick(() => this.recognizeBook()),
    );
    /* 上一批有页没认成：菜单里多一项「重试失败的 N 页」。
       只在这一项里露头，不往工具条上加按钮——识别失败是低频状态。 */
    const failed = this.ocr.getState().failed;
    if (failed.length) {
      menu.addItem((item) =>
        item
          .setTitle(t('pdf.ocrScope.retry', { n: String(failed.length) }))
          .setIcon('rotate-ccw')
          .onClick(() => this.retryOcrFailed()),
      );
    }
    if (ev) menu.showAtMouseEvent(ev);
    /* 命令面板 / 快捷键没有鼠标位置：贴右上角弹，和头栏那颗按钮同一侧 */
    else menu.showAtPosition({ x: window.innerWidth - 220, y: 64 });
  }

  /** 当前页号（PDF 的 pageKey 就是 `pdf:<页>`；取不到按 1） */
  private currentPageNumber(): number {
    const n = Number(String(this.host.pageKey ?? '').split(':')[1]);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 1;
  }

  /**
   * 命令：把当前框选的区域存成图片书摘（复制到剪贴板）。
   *
   * 为什么是命令、不是工具条按钮：区域工具条 2026-11-15 已按用户要求缩到
   * 「识别 / 想法 / 双链」三颗（加删除），再塞一颗就白缩了。命令能在
   * 「设置 · 快捷键」里绑一个顺手的键，也出现在命令面板。
   */
  copyRegionCardImage(): void {
    if (!this.host.isPdf) {
      notify(t('notice.pdf.ocrOnly'), 'info');
      return;
    }
    const target = parsePdfLocator(RT.sel?.cfiRange ?? '');
    const area = target?.rect;
    if (!target || !area) {
      notify(t('notice.pdf.regionCardNoRect'), 'info');
      return;
    }
    const ui = this.host.ocrUi;
    if (!ui) {
      notify(t('notice.pdf.ocrOnly'), 'info');
      return;
    }
    const quote = this.regionQuote(target.page, area);
    void ui
      .image(target.page, 1600)
      .then((shot) => {
        if (!shot) throw new Error(t('notice.pdf.ocrNoImage'));
        return copyRegionCard({
          image: shot.blob,
          rect: area,
          rotation: shot.rotation,
          quote,
          title: this.book?.meta.title,
          page: target.page,
        });
      })
      .then(() => notify(t('notice.pdf.regionCardCopied')))
      .catch((e: Error) => notify(e?.message || t('notice.card.copyFailed'), 'error'));
  }

  /** 区域里的识别文字：按行中心点落在框内取，拼成一段（没识别过就是空串） */
  private regionQuote(page: number, rect: PdfRectArea): string {
    const lines = this.host.ocrUi?.of(page)?.lines ?? [];
    const inside = lines.filter((line) => {
      const r = line.rect;
      if (!r) return false;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      return cx >= rect.left && cx <= rect.left + rect.width && cy >= rect.top && cy <= rect.top + rect.height;
    });
    return inside
      .map((line) => line.text)
      .join(' ')
      .trim();
  }

  /** 扫描件第一次开书时说明一句：不给提示，用户只会以为插件坏了 */
  private noticeScanned(): void {
    if (this.scannedNoticed) return;
    if (!this.host.isPdf || !this.host.isScanned) return;
    this.scannedNoticed = true;
    notify(t('notice.pdf.ocrScanned'), 'info');
  }

  getViewType(): string {
    return VIEW_TYPE_READER;
  }

  getDisplayText(): string {
    /* 书还没解析出来时留空，不写「阅读」：宿主会把它同时放进 tab 与头栏，
       而头栏左边已经有书名（或本来就不该多一个词）。 */
    return this.book?.meta.title || '';
  }

  getIcon(): string {
    return 'book-open';
  }

  get currentBookId(): string {
    return this.bookId;
  }

  getState(): Record<string, unknown> {
    return { bookId: this.bookId };
  }

  async setState(state: unknown, result: { history: boolean }): Promise<void> {
    const s = (state ?? {}) as { bookId?: string; cfi?: string; file?: string; subpath?: string; query?: string };
    const previousBookId = this.bookId;
    if (typeof s.bookId === 'string') this.bookId = s.bookId;
    else if (typeof s.file === 'string' && s.file) {
      /* 从 `[[书.epub]]` 点进来、或在文件浏览器里双击一本书：Obsidian 给的是
         文件路径，不是 bookId。不在书架上就当场登记——以前这里静默跳过，
         表现为「双击一本漫画，阅读页全白、连一句提示都没有」。
         登记只写书架记录、不动文件，和导入面板走同一个 ensure。 */
      const book = this.api.repo.byPath(s.file) ?? this.adoptFile(s.file);
      if (book) this.bookId = book.id;
    }
    /* 换书就作废「停止页」：同一页再点朗读不能接上一本的句子 */
    if (this.bookId !== previousBookId) this.ttsResumePageKey = null;
    /* 带子路径进来（Live Preview 里点双链）：能解出 CFI 就顺手定位一次，
       解不出就落回上次位置——总比从书开头读起强。 */
    if (typeof s.subpath === 'string' && s.subpath) {
      const parsed = parseWikilinkHref(`${s.file ?? ''}${s.subpath}`);
      if (parsed?.target.cfi) this.pendingCfi = parsed.target.cfi;
    }
    if (typeof s.cfi === 'string' && s.cfi) this.pendingCfi = s.cfi;
    if (typeof s.query === 'string' && s.query.trim()) this.pendingQuery = s.query.trim();
    await super.setState(state, result);
    await this.maybeMount();
  }

  /** 打开一个还没进书架的文件：按扩展名登记一条记录，文件留在原地 */
  private adoptFile(path: string): ReaderBook | undefined {
    const format = formatOf(path);
    if (!format) return undefined;
    const res = this.api.repo.ensure(path, format, 0);
    if (res.created) this.api.store.touch();
    return res.book;
  }

  /** 已经开着这本书时从外面（跨书搜索）再点一条结果：只补标词 */
  highlightQuery(query: string, locator?: string): void {
    const q = String(query ?? '').trim();
    if (!q) return;
    if (!this.mounted) this.pendingQuery = q;
    else this.host.highlightQuery?.(q, locator);
  }

  jumpTo(cfi: string): void {
    if (!cfi) return;
    /* 判 `mounted` 而不是 `book`（P1-13）：`book` 在 `await host.mount()` **之前**
       就被赋值了，那几秒里引擎的 `view` 还是 null，`goToCfi` 对 undefined
       也返回 'ok'——于是「点了书签什么都没发生，还当成功返回」。
       没挂好就把 CFI 记下来，mount 完由 start() 用 pendingCfi 定位。 */
    if (this.mounted) {
      /* 导航完成后再闪：pulseAt 要拿目标章节的覆盖层，章节还没挂好就闪不出来 */
      void this.host.goToCfi(cfi).then((ok) => {
        if (ok) void this.host.pulseAt(cfi);
      });
      this.tracker.touch();
      return;
    }
    this.pendingCfi = cfi;
    void this.maybeMount();
  }

  /**
   * 回到上一处。2026-11-10 起 EPUB 也有这条历史，两个引擎各存一份栈，
   * 视图层只认 `historyUi`（形状见 engine/reader-engine.ts）。
   *
   * 没有历史就安静退出：头栏那颗图标本身会压暗，但 ⋮ 菜单与快捷键还能点，
   * 点空不该弹提示。
   */
  private goBack(): void {
    this.host.historyUi?.back();
  }

  /**
   * 从笔记里的位置链接落回原文，返回是否真的定位到了。
   *
   * 三级降级，因为「同一本书换了个文件」是真实会发生的（重新下载、换排版版）：
   *   1. CFI 精确跳 —— 99% 走这条
   *   2. CFI 失效 → 全书搜链接里带的原文片段，落到第一个命中
   *   3. 再不行 → 按链接里的百分比落个大概位置
   * 全失败才返回 false，由调用方给一句「已停在上次的位置」。
   */
  async locateFromLink(t: LinkTarget): Promise<boolean> {
    /* 书还在解包时不要直接判 false（P1-13）：那会让深链跳转误报
       「没找到原句」，其实只是还没挂好。等一次 mount 再说。 */
    if (!this.mounted) await this.maybeMount();
    if (!this.mounted) return false;

    if (t.cfi) {
      /* goToCfi 现在会返回「是否真的完成」：以前它永不抛，这里的 catch 是死代码，
         CFI 失效时也报成功，后面的碎片搜索与百分比兜底永远不执行。 */
      const ok = await this.host.goToCfi(t.cfi);
      if (ok) {
        this.tracker.touch();
        /* 跳转是无声的：闪一下，用户才知道落到哪一句 */
        void this.host.pulseAt(t.cfi);
        return true;
      }
    }

    if (t.text) {
      try {
        const hits = await this.host.search(t.text);
        const cfi = hits.find((h) => !!h.cfi)?.cfi;
        if (cfi) {
          const ok = await this.host.goToCfi(cfi);
          if (ok) {
            this.tracker.touch();
            void this.host.pulseAt(cfi);
            return true;
          }
        }
      } catch {
        /* 搜不到，继续 */
      }
    }

    if (t.pct !== undefined) {
      await this.host.goToPercent(t.pct);
      return true;
    }
    return false;
  }

  async onOpen(): Promise<void> {
    this.buildShell();
    this.syncStatusPage();
    /* 常亮：切后台浏览器会自动释放，回前台重申请（见 core/wake-lock）。
       用 registerDomEvent，宿主卸载视图时自动摘监听，不用手写 teardown。 */
    this.registerDomEvent(document, 'visibilitychange', () => {
      const visible = document.visibilityState === 'visible';
      this.wakeLock.onVisibilityChange(visible);
      /* 切后台随时可能被系统回收（安卓最常见）：这一刻把进行中会话写下去并
         强制落盘，别等 60 秒心跳。下次打开由 data/live-session.ts 补回。 */
      if (!visible) {
        this.persistLive();
        /* 强制写：这一刻进程随时可能被系统回收，等 2 秒防抖就来不及了 */
        void this.api.store.flush(true).catch(() => undefined);
      }
    });
    if (this.prefs.keepAwake) void this.wakeLock.enable();
    await this.maybeMount();
  }

  async onClose(): Promise<void> {
    /* 关书放掉屏幕锁：不然 Obsidian 关了 tab 屏幕还亮着 */
    void this.wakeLock.disable();
    /* 跳转浮层挂在阅读器根节点上：根节点销毁后它也会没，但指针事件监听
       还挂在 window 上，必须显式收一次 */
    closeJumpBar();
    /* 图片查看器盖在本视图上，关 tab 必须一起收，别留个孤儿浮层 */
    closeImageViewer();
    /* 关掉 tab 还在跑的识别要停：它每页都要发一次请求，人已经走了 */
    this.ocr.cancel();
    this.hideOcrBar();
    /* 朗读也要收：先把「听到哪」写下来，再停播放器。关书是「这次先听到这」，
       不是「不想听了」，所以下次打开还给一条继续——但这一刻不再往正在
       销毁的视图里挂浮窗。 */
    if (this.speaking || this.ttsOpening || this.ttsPlayer || this.offlinePlayer) {
      this.stopTts();
    }
    this.teardown();
    /* 反链防抖计时器：关书之后到点还会跑，算出来的东西也没地方放 */
    if (this.citesTimer !== null) window.clearTimeout(this.citesTimer);
    this.citesTimer = null;
    this.toggleImmersive(false);
    /* 头栏元素是宿主的、会被复用：关书前先把「标题可点」那套属性摘掉，
       再把元素删掉（宿主随后会重建一块干净的）。 */
    if (this.headTitleEl) {
      clearTitleToc(this.headTitleEl, this.book?.meta.title || '');
      this.headTitleEl.remove();
    }
    this.headTitleEl = null;
    /* 状态栏里那两项也要收：它们挂在宿主元素上，不跟视图一起销毁
       （页码在右、剪藏状态在左） */
    this.statusPageEl?.remove();
    this.statusPageEl = null;
    this.statusClipEl?.remove();
    this.statusClipEl = null;
    /* 头栏标题从 2026-11-12 起是自绘的（见 mountTitleInHeader），宿主那一行
       我们只加过一个「藏起来」的类；它带 data-type 作用域，切视图自动失效。 */
    this.headerEls.forEach((node) => node.remove());
    this.headerEls.clear();
    this.teardown = () => undefined;
    this.offShell?.();
    this.offShell = null;
    /* 标注变更订阅也要解：以前只解了 offShell，每开一本书就多一个永不释放的
       监听，关书后 emitNotesChanged 还会打到已经 destroy 的 host 上。 */
    this.offNotes?.();
    this.offNotes = null;
    this.stopTts();
    /* 预生成进度卡带 5 秒一跳的计时器：视图没了它还在，必须收 */
    this.hideTtsProgress();
    /* 副卷收尾失败不能把 settle 卡住（A-29）：这一段会话的阅读时长与
       打卡只在 settle 里结算，early-return 等于把它们丢掉。 */
    await this.closeParallel().catch(() => undefined);
    await this.settle();
    this.contentEl.empty();
    /* 页码元素跟着 contentEl 一起没了：引用要清掉，免得下次开书
        renderChromeText 往一个已经摘下来的节点里写 */
    this.pageNoEl = null;
    this.lastPageInfo = null;
  }

  async forceClose(): Promise<void> {
    await this.settle();
  }

  /* ─────────────────── 骨架（原型 chrome） ─────────────────── */

  private buildShell(): void {
    if (this.stage) return;
    this.contentEl.addClass('bzr-view-content');
    this.contentEl.empty();

    const mobile = isMobileShell();
    const root = el('div', `bzs-shell bzs-reader${mobile ? ' is-mobile' : ''}`);
    root.tabIndex = -1;
    root.dataset.bzaccent = this.prefs.accent;

    /* 头/底两条自绘栏都撤了：动作挂进 Obsidian 原生头栏，进度看侧栏目录，
       省下来的纵向像素全部给正文。 */
    const stage = el('div', 'bzs-stage');
    const pages = el('div', 'bzs-rpages is-hosted');
    pages.append(stage);
    /* 沉浸模式的两角小字：左上章节名、右下页码。都是绝对定位的一行小字，
       不占正文高度；非沉浸或关掉时 textContent 为空，CSS 的 :empty 收走。
       点击穿透（pointer-events:none），底部那片仍然按「点正文 = 下一页」翻。 */
    const chapter = el('div', 'bzs-chapter');
    const pageNo = el('div', 'bzs-pageno');
    /* 点页码 → 跳到百分比（2026-11-27）。重排格式没有可靠页码，百分比是唯一
       能跨字号、跨设备对得上的位置；PDF / 漫画不走这里（页码浮条本来就能拖）。
       空文本时（页码关掉 / 滚动模式）CSS 的 :empty 把点击也让出去。 */
    pageNo.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.openJump();
    });
    /* 剪藏本不再有底条（2026-11-13）：四个动作进了宿主头栏 / ⋮，
       「来源 · 已读」进了左侧状态栏。以前这里是一条 flex 尾行，
       占掉一行高度，还要为宿主状态栏 / 移动导航条让位（桌面 35px、手机 84px）。 */
    root.append(pages, chapter, pageNo);
    this.contentEl.appendChild(root);

    this.rootEl = root;
    this.stage = stage;
    this.pagesEl = pages;
    this.chapterEl = chapter;
    this.pageNoEl = pageNo;

    /* 手机底栏浮在内容上：量一次它压住多少。第一次量时布局可能还没落定，
       再补一帧——量到 0 也不会多留白（见 syncBottomGap）。
       同一帧里再量一次安全区：首帧 rootEl 的 rect 还是 0，那时算出来的
       safe-top 会把状态栏叠两遍，正文顶上白白多一截。 */
    this.syncBottomGap();
    window.requestAnimationFrame(() => {
      this.syncBottomGap();
      this.applyChrome();
    });

    /* 点正文：移动端上下分区翻页；桌面端默认只收条子 / 关浮层，不翻页
       （设置里打开「点击翻页」才按左右分区翻）。两指同时按切换沉浸
       （判定在引擎侧）。翻页延后由 host 的队列保证，这里只管按区定方向。 */
    this.tapHandler = (zone, info) => {
      /* 这一下该干什么，全交给 tapIntent：划词条 > 浮层 > 翻页。
         iframe 里的点按不冒泡到宿主文档，document 级的收口收不到，
         所以「先收条子、再关浮层、最后才翻页」只能在这里兜住。 */
      const cur = getShellState().overlay;
      const intent = tapIntent({
        selbar: !!this.selbar,
        overlayKind: cur?.kind,
        /* 定住的卡点正文不关（2026-11-16）：那一碰是继续读，不是关闭请求 */
        pinned: !!cur?.pinned,
        mobile: isMobileShell(),
        /* 桌面点正文翻页默认关（2026-11-12），设置里打开才走下面的翻页分支 */
        desktopTurn: this.prefs.desktopTapTurn,
      });
      debugEvent('intent', { intent, zone, selbar: !!this.selbar });
      if (intent !== 'turn') {
        /* 条子与文本面板是一套：点正文一次收干净，别让面板留在空处 */
        if (intent === 'dismiss-selbar') {
          this.hideSelbar();
          if (getShellState().overlay) closeOverlay();
        }
        if (intent === 'dismiss-overlay') closeOverlay();
        this.renderProbe();
        return;
      }
      const now = Date.now();
      /* 滚动模式（P2-02）：滚轮/触控板已经在滚，点一下再跳一屏会很吓人。
         选字、点链接、关浮层仍然照常，只是不再把点击当翻页。
         PDF 与 EPUB 的翻页方式已经分开，这里取「当前这本书」的那一项；
         PDF 连续滚动时点按翻一屏，与它自己的「上下键翻页」一致。 */
      if (!this.host.isPdf && this.currentFlow() === 'scroll') {
        this.renderProbe();
        return;
      }
      this.tapCount += 1;
      this.lastZone = zone === 'prev' ? 'U' : 'D';
      /* 连点就连续翻：去重已经在引擎侧按手势做过，这里不再压时间窗 */
      this.lastTurnAt = now;
      /* 桌面只在设置里开了「点击翻页」时才走到这里（默认关，见 tapIntent）。
         桌面是横向分页，所以按**左右**分区；移动端仍按上下（AGENTS.md 的约定，
         手指在手机上上下点比左右点自然）。
         方向本身交给 tapDirection：竖排 / RTL 的左右反转只有那一份规则，
         键盘（pagingKeyAction）也走它。 */
      const dirCtx = { vertical: this.host.contentVertical, rtl: this.host.contentRtl };
      const dir: PagingDirection = isMobileShell()
        ? tapDirection(zone === 'prev' ? 'top' : 'bottom', dirCtx)
        : (() => {
            const box = this.stage?.getBoundingClientRect();
            /* info.screenX 是**屏幕**坐标，getBoundingClientRect 是**视口**坐标：
               直接比，在窗口不最大化时左右会判反（AGENTS.md 的坐标约定）。 */
            const winX = typeof window !== 'undefined' ? window.screenX || 0 : 0;
            const sx = (info?.screenX ?? 0) - winX;
            /* 拿不到布局就别改判：沿用引擎按上下算出来的方向 */
            if (!box || !box.width) return zone;
            const side: TapSide = sx < box.left + box.width / 2 ? 'left' : 'right';
            return tapDirection(side, dirCtx);
          })();
      this.lastKeyBefore = this.host.pageKey;
      this.lastKeyAfter = '';
      /* 只翻一次：turn() 和这里各发一次的话，一按就是两页 */
      const p = this.userNavigate(dir);
      void p.then(() => {
        this.lastKeyAfter = this.host.pageKey;
        this.tracker.touch();
        this.renderProbe();
      });
      this.renderProbe();
    };

    const onKey = (e: KeyboardEvent): void => this.handleKey(e);
    document.addEventListener('keydown', onKey, true);
    /* 底栏在键盘弹起 / 沉浸切换时会挪位置，跟着重量一次 */
    /* 底栏高度与头栏标题的对齐都吃窗口尺寸：一次 resize 里一起重量 */
    const gapSync = (): void => {
      this.syncBottomGap();
      this.syncHeaderTitle();
    };
    window.addEventListener('resize', gapSync);
    const vv = window.visualViewport;
    vv?.addEventListener('resize', gapSync);
    this.teardown = () => {
      document.removeEventListener('keydown', onKey, true);
      window.removeEventListener('resize', gapSync);
      vv?.removeEventListener('resize', gapSync);
    };

    /* 皮肤跟着壳层状态走：跟随宿主时宿主换主题，这里也重画。
       顺带在搜索浮层关掉时清掉书里的搜索高亮——`clearSearch()` 以前
       全仓没有调用方，搜过一次之后黄色高亮就永远留在正文里（P3-20）。 */
    const syncTheme = (): void => {
      this.applyChrome();
      this.syncSearchHighlight();
      this.noteTextPanel();
    };
    this.offShell = subscribe(syncTheme);
    this.offNotes = onNotesChanged(() => this.refreshAfterNotesChange());
    /* 笔记里新增 / 删掉一条指向本书的链接：EPUB 的引用页签要跟着变。
       PDF 由引擎自己监听（页面框也要重画），这里只接 EPUB 这一路。 */
    this.registerEvent(this.api.app.metadataCache.on('resolved', () => this.scheduleEpubCites()));
    /* 宿主换主题：壳层的强调色跟着换，书页的底色/字色也要重注入——
       只改 data-bzaccent 的话，深色模式下书页还是那张白纸。 */
    this.registerEvent(
      this.api.app.workspace.on('css-change', () => this.onCssChange()),
    );
    /* 宿主重建头栏 / 换 tab 时，书名与动作都会掉，得补一遍 */
    this.registerEvent(this.api.app.workspace.on('layout-change', () => this.mountHeader()));
    this.registerEvent(
      this.api.app.workspace.on('active-leaf-change', (leaf) => {
        if (leaf === this.leaf) this.mountHeader();
        /* 状态栏那份页码只给活动 tab 写：切走要把自己那一段清掉 */
        this.renderStatusPage();
      }),
    );

    this.mountHeader();
    this.syncToolState();
  }

  /* ─────────────────── 宿主头栏（书名 / 动作） ─────────────────── */

  /**
   * 书名与动作都挂在 Obsidian 原生头栏里，阅读区不再多一行。
   *
   * 手机：书名放左侧（自绘一个元素，因为宿主那个在窄屏被挤成 0 宽），
   *       右侧放 3 个动作 + 宿主自己的 ⋮（其余插件图标用 CSS 藏掉）。
   * 桌面：书名用宿主原生的，动作 5 个塞进 .view-actions。
   */
  private mountHeader(): void {
    const header = this.containerEl.querySelector<HTMLElement>('.view-header');
    if (!header) {
      this.renderProbe();
      return;
    }
    /* 先摆动作区，再量标题的位置：右边界是按动作区左缘算的 */
    this.ensureHeaderActions(header);
    this.mountTitleInHeader(header);
    this.renderProbe();
  }

  /**
   * 头栏标题：两端都自绘一个元素，宿主那一行收起来。
   *
   * 为什么不再改宿主的 `.view-header-title`：它有
   * `.is-focused .workspace-leaf.mod-active .view-header-title`（4 个类），
   * 窗口一聚焦就把颜色写回 --text-normal——失焦是灰的、点一下正文就变黑
   * （2026-11-12 用户反馈）；容器本身还是 flex 居中，左对齐得反着改。
   * 收掉宿主那一行、自己画一个，颜色、位置、点击语义就都在手里了。
   *
   * 内容是**当前章节名**（拿不到才退回书名）：书名在 tab、书架、侧栏都有，
   * 「现在读到哪」只有头栏这一处能一直看见。书还没解析出来时留空，
   * 不写「阅读」——那是宿主的兜底文案，在头栏里没有信息量。
   */
  private mountTitleInHeader(header: HTMLElement): void {
    const book = this.book;
    if (!book) return;
    /* 标记「标题已经由我们画了」：宿主原生的标题容器要收起来，否则两头都有。
       类挂在 leaf-content 上，且选择器带 data-type：切到别的视图后自动失效。 */
    header.closest('.workspace-leaf-content')?.classList.add('bzr-head-title-on');
    const desktop = !isMobileShell();
    if (!this.headTitleEl || !this.headTitleEl.isConnected) {
      const el0 = createDiv();
      el0.className = desktop ? 'bzr-head-title is-desktop' : 'bzr-head-title';
      const left = header.querySelector<HTMLElement>('.view-header-left');
      if (left) left.insertAdjacentElement('afterend', el0);
      else header.insertBefore(el0, header.firstElementChild);
      this.headTitleEl = el0;
    } else {
      /* 手机 / 桌面形态切换（含 force-mobile 验收）：类跟着换，样式才有归处 */
      this.headTitleEl.classList.toggle('is-desktop', desktop);
    }
    /* 桌面：章节名优先；手机：书名（2026-11-12 用户要求移动端别改） */
    const text = headerTitleText(
      book.meta.title,
      this.headerChapter(),
      desktop ? 'desktop' : 'mobile',
    );
    if (this.headTitleEl.textContent !== text) this.headTitleEl.textContent = text;
    /* 点头栏标题 = 打开左侧栏的目录页签（与头栏那颗目录图标同一条路） */
    this.bindTitleToToc(this.headTitleEl, text);
    if (desktop) this.placeHeadTitle(header);
  }

  /** 头栏那一行字的上游：最近一次定位到的章节，其次是用上次读到的那章 */
  private headerChapter(): string {
    if (this.lastChapterTitle.trim()) return this.lastChapterTitle;
    return this.book?.reading.position.chapterTitle ?? '';
  }

  /**
   * 桌面：把自绘标题钉在「正文左缘 → 动作区左边」这条带上（2026-11-12）。
   *
   * 量的是头栏、阅读区与两块按钮区，不是标题自己的 rect：
   * 标题的 margin / padding 以后再改，也不会把定位一圈圈带偏。
   * 头栏在沉浸时是 display:none，量出来全 0，交给退出沉浸那一拍再算。
   */
  private placeHeadTitle(header: HTMLElement): void {
    const el0 = this.headTitleEl;
    if (!el0) return;
    const headerBox = header.getBoundingClientRect();
    if (!headerBox.width) return;
    const rootBox = this.rootEl?.getBoundingClientRect();
    const leftRegion = header.querySelector<HTMLElement>('.view-header-left');
    const actions = header.querySelector<HTMLElement>('.view-actions');
    const box = headTitleBox({
      headerLeft: headerBox.left,
      headerWidth: headerBox.width,
      rootLeft: rootBox?.left ?? headerBox.left,
      contentLeft: this.host.contentLeftInset?.() ?? 0,
      leftRegionRight: leftRegion?.getBoundingClientRect().right ?? headerBox.left,
      actionsLeft: actions?.getBoundingClientRect().left ?? null,
      gap: HEAD_TITLE_GAP,
    });
    if (!box) return;
    el0.style.setProperty('--bzr-head-title-left', `${box.left}px`);
    el0.style.setProperty('--bzr-head-title-right', `${box.right}px`);
  }

  /** 章节变了 / 窗口变了 / 退出沉浸：重写头栏那一行字并重新定位 */
  private syncHeaderTitle(): void {
    const header = this.containerEl.querySelector<HTMLElement>('.view-header');
    if (!header) return;
    this.mountTitleInHeader(header);
  }

  /**
   * 书名可点：打开左侧栏并切到目录（2026-11-08）。
   *
   * 两端都绑，但只绑「本视图头栏里的那个元素」——宿主的 `.view-header-title`
   * 在别的视图里也有（文件视图里点它是另一回事），所以入口只从 mountHeader
   * 进来。用标记属性记一次：头栏会被宿主重建，元素换了才重绑；
   * 同一个元素上换书不重复叠监听。
   *
   * 键盘可达：Enter / Space 与点击同效，`role=button` 让读屏也能认出来。
   * 加与摘都在 view/title-toc.ts：onClose 要能把这套属性摘回去（宿主会
   * 复用同一块元素，留着会让别的视图看起来像按钮却点不动）。
   */
  private bindTitleToToc(el: HTMLElement | null, title: string): void {
    if (!el) return;
    const label = t('view.title.openToc');
    const bound = isTitleToc(el);
    markTitleToc(el, label, title ? `${title} · ${label}` : label);
    if (bound) return;
    const open = (): void => {
      /* 头栏元素会被宿主复用：这个 leaf 切到别的视图之后它还在，
         那时点标题不该再把阅读器的侧栏拽出来。 */
      const live = (this.leaf as unknown as { view?: unknown } | undefined)?.view;
      if (live && live !== this) return;
      this.api.openTocSidebar('toc');
    };
    el.addEventListener('click', (ev) => {
      ev.preventDefault();
      open();
    });
    el.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Enter' && ev.key !== ' ') return;
      ev.preventDefault();
      open();
    });
  }

  /**
   * 头栏动作。
   *
   * 手机 3 个（目录/搜索/书签），插在宿主 ⋮ 所在容器的开头，⋮ 保持在最右；
   * 其他插件（Commander 等）的图标由 CSS 在阅读时隐藏，关掉书自动恢复。
   * 桌面 5 个，走 .view-actions。
   *
   * 数量只看**真实承载**（isMobileEnv）：桌面验收时开 force-mobile 只是把
   * 布局按手机跑，不该连「放得下却折起来」也一起复制过去。
   */
  private ensureHeaderActions(header: HTMLElement): void {
    const mobile = isMobileEnv();
    const box =
      header.querySelector<HTMLElement>('.view-actions') ??
      header.querySelector<HTMLElement>('.nav-buttons-container') ??
      header;
    if (!box) return;

    /* 从数据源现读，不用 this.prefs：插件热重载或后台 tab 会错过 updatePrefs，
       视图里那份副本就停在旧配置，隐藏 / 排序看起来「没生效」。 */
    const prefs = pickPrefs(this.api.store.get(), mobile);

    /* PDF 的「排版」不是字号行距，而是旋转 / 单双页 / 翻页——点同一颗图标，
       换成贴按钮下沿的那张小卡（外观与 EPUB 的排版浮层一致）。漫画同理，
       换成它自己的缩放 / 适配 / 方向 / 翻页面板。
       `pdfActionRun` 收的是「现取」函数：按钮比引擎早建好，且复用时
       不重挂监听，闭包里存当时的 pdfUi 会让这几颗永远点不动。
       浮层贴按钮：点了哪颗就把它的矩形带过去，命令面板 / ⋮ 菜单没有坐标。 */
    const typography = (anchor?: PanelAnchor): void => {
      if (anchor) openOverlay({ kind: 'typography', anchor });
      else dispatchAction('typography', this.rootEl ?? document.body);
    };
    const pdfRun = pdfActionRun(
      () => this.host.pdfUi,
      typography,
      () => this.host.mangaUi,
    );
    /* 触发按钮的视口矩形；菜单 / 命令面板没有 currentTarget 时返回 null */
    const anchorOf = (ev?: MouseEvent): PanelAnchor => {
      const target = ev?.currentTarget ?? ev?.target;
      if (!(target instanceof HTMLElement)) return null;
      const box = target.getBoundingClientRect();
      return { left: box.left, top: box.top, width: box.width, height: box.height };
    };
    const run: Record<string, (ev?: MouseEvent) => void> = {
      toc: () => this.api.openTocSidebar('toc'),
      search: () => dispatchAction('search', this.rootEl ?? document.body),
      mark: () => this.toggleBookmark(),
      type: (ev) => pdfRun.type(anchorOf(ev)),
      thumb: () => pdfRun.thumb(),
      copy: (ev) => {
        const box = ev?.currentTarget instanceof HTMLElement ? ev.currentTarget.getBoundingClientRect() : null;
        pdfRun.copy(box ? { right: box.right, bottom: box.bottom } : null);
      },
      history: () => this.goBack(),
      export: () => pdfRun.export(),
      /* 扫描页识别（2026-11-15）：头栏一颗按钮，点开选三种范围 */
      ocr: (ev) => this.openOcrMenu(ev),
      para: () => void this.toggleParallel(),
      paraBook: (ev) => this.openParallelPicker(ev),
      tts: () => this.toggleTts(),
      bookmap: () => dispatchAction('bookmap', this.rootEl ?? document.body),
      guide: () => dispatchAction('guide', this.rootEl ?? document.body),
      immersive: () => this.toggleImmersive(),
      library: () => getShellSource()?.openStudy('library'),
      /* 剪藏本三颗（2026-11-13）：以前是正文底条上的按钮 */
      clipSave: () => this.onClipAction('clipSave'),
      clipNote: () => this.onClipAction('clipNote'),
      clipPanel: () => this.onClipAction('clipPanel'),
      clipSummary: () => this.onClipAction('clipSummary'),
      refresh: () => void this.reloadBaseBook(),
    };
    const spec = headerActionsFor(
      mobile,
      { order: prefs.headerOrder, hidden: prefs.headerHidden },
      this.host.isPdf,
      /* 颗数看真实设备（上面的 mobile），哪些动作存在看手机形态：
         桌面开 force-mobile 验收时，入口要和真机一致才验得出来。 */
      isMobileShell(),
      /* 剪藏本：四颗只在剪藏书里出现（手机不占那 3 个名额，走 ⋮） */
      !!this.clipSnap,
      /* 漫画：前三颗换成 排版 / 缩略图 / 书签；搜索、朗读这些不出现 */
      !!this.host.isManga,
      /* base 书：只留阅读器已实现入口，其余暂不支持 */
      !!this.host.isBase,
    ).map((id) => ({
      ...headerActionSpec(id),
      run: run[id],
    }));
    const ids = spec.map((s) => s.id);

    /* 收走不该露的按钮：按 DOM 查，不只按 headerEls——视图复用或热重载时，
       上一版挂的按钮还留在头栏里，而 Map 已经是新的（空的），按 Map 删不到。 */
    for (const el of Array.from(box.querySelectorAll<HTMLElement>('[data-bzr-action]'))) {
      const id = el.dataset.bzrAction || '';
      if (!ids.includes(id as HeaderActionId)) el.remove();
    }
    /* 上一版自建的 ⋮（只有 class、没有 data-bzr-action）也要收干净 */
    for (const el of Array.from(box.querySelectorAll<HTMLElement>('.bzr-more'))) el.remove();
    for (const id of [...this.headerEls.keys()]) {
      if (!ids.includes(id as HeaderActionId)) this.headerEls.delete(id);
    }

    for (const item of spec) {
      const found = box.querySelector<HTMLElement>(`[data-bzr-action="${item.id}"]`);
      if (found) {
        this.headerEls.set(item.id, found);
        continue;
      }
      const btn = createDiv();
      btn.className = 'clickable-icon view-action bzr-action';
      btn.dataset.bzrAction = item.id;
      /* 读屏名字仍走视觉隐藏文本（2026-11-17 的禁悬停气泡规则）；气泡由唯一入口
         单独挂，文案去键位、只覆盖白名单按钮，出现时机用 Obsidian 默认。 */
      btn.appendChild(Object.assign(createSpan(), { className: 'bzs-sr-only', textContent: item.label }));
      /* 手机上根本没有「悬停」：点一下按钮会先亮一下气泡，看着像多弹了层东西 */
      if (!isMobileShell()) attachHeaderTooltip(btn, item.id);
      btn.setAttribute('aria-label-position', 'top');
      setIcon(btn, item.icon);
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        item.run(ev);
      });
      this.headerEls.set(item.id, btn);
    }
    /* 「回到上一处」没有历史时压暗：一颗永远点不动的亮图标是误导。
       跳转历史由引擎回调（onHistoryChange）随时刷新，这里只管重挂后的初值。
       2026-11-10 起 EPUB 也有这条历史，所以不再读 pdfUi。 */
    this.headerEls.get('history')?.classList.toggle('is-off', !this.host.historyUi?.canBack());

    /* 收起的图标不另建菜单：宿主最右侧的 ⋮ 里本来就有这些项
       （见 onPaneMenu），再挂一颗自己的 ⋮ 只会变成两个入口。

       `prepend` 传的是**全部**按钮而不只是这次新建的：视图挂载早期按 EPUB
       建过一批按钮，PDF 引擎就绪后才补四颗，只 prepend 新建的会把它们顶到
       目录 / 搜索前面，和用户排的顺序正好相反。`prepend` 会移动已有节点，
       每次重挂都按 spec 排一遍是幂等的。 */
    const ordered = spec
      .map((s) => this.headerEls.get(s.id))
      .filter((el): el is HTMLElement => !!el);
    if (ordered.length) box.prepend(...ordered);
    this.trimHeaderActions(box, spec.length);
  }

  /**
   * 头栏右侧：我们的最多 3 颗 + 宿主的 ⋮，别人的图标一律收起来。
   *
   * 以前这段靠「最右那颗就是 ⋮」猜位置，真机上装了会往头栏塞图标的插件之后
   * 整套假设失效：别人有一颗排在 ⋮ 后面，真 ⋮ 就被当成别人藏掉、别人那颗被
   * 当成 ⋮ 留下；再加 styles.css 里那条 `:last-child { display:grid !important }`，
   * inline 的 display:none 压不过它，最右那颗谁也藏不掉。用户看到的正是
   * 「三个动作露了、别人的图标还在、⋮ 没了」。
   *
   * 现在按身份分类（见 view/header-layout.ts），不再按位置猜，也不再
   * 「先扣别人的名额再裁自己的」。
   */
  private trimHeaderActions(box: HTMLElement, maxOurs: number): void {
    /* box 可能是兜底选到的 .view-header 本体，那样扫下去会把宿主的
       侧栏切换 / 返回前进一起收掉。只在真正的动作容器里动手。 */
    const scope = box.closest('.view-actions, .nav-buttons-container')
      ? box
      : box.querySelector<HTMLElement>('.view-actions, .nav-buttons-container');
    if (!scope) return;

    const items = Array.from(scope.querySelectorAll<HTMLElement>('.clickable-icon'));
    if (!items.length) return;

    const roles = items.map((el) => roleOf(el));
    /* 一颗 ⋮ 都没认出来（图标名换过、或主题重画了 svg）时的兜底：
       · 别人只剩一颗 → 那它只能是 ⋮，留着；
       · 别人不止一颗 → 分不清哪颗是 ⋮，就一颗都不藏。宁可别人的图标
         多留两颗，也不能把 ⋮ 藏掉——阅读的全部分组动作都在它里面。 */
    let hideOthers = true;
    if (!roles.includes('more')) {
      const others = roles
        .map((role, i) => (role === 'other' ? i : -1))
        .filter((i) => i >= 0);
      if (others.length === 1) roles[others[0]] = 'more';
      else if (others.length > 1) hideOthers = false;
    }

    const show = planHeaderVisibility(roles, maxOurs, hideOthers);
    items.forEach((el, i) => {
      /* 显示/隐藏走 class（`body .view-header .clickable-icon.bzs-host-hidden`
         里带 !important）——主题和别的插件常给自己图标写 !important，
         inline 样式是那时唯一压得住的写法，但官方 lint 禁止直接写样式。 */
      if (show[i]) {
        el.removeClass('bzs-host-hidden');
        el.style.removeProperty('display');
      } else el.addClass('bzs-host-hidden');
    });

    /* scope 之外还有：有些插件不往 .view-actions 里塞，而是直接挂在
       .view-header 上或自己包一层容器。这里一并清掉，但跳过
       .view-header-nav-buttons——那里是宿主的侧栏切换 / 返回前进，
       藏了用户就回不去了。认不出 ⋮ 时（hideOthers=false）一颗都不动。 */
    if (!hideOthers) return;
    const header = scope.closest('.view-header');
    for (const el of Array.from(header?.querySelectorAll<HTMLElement>('.clickable-icon') ?? [])) {
      if (items.includes(el) || el.closest('.view-header-nav-buttons')) continue;
      if (roleOf(el) === 'other') el.addClass('bzs-host-hidden');
    }
  }

  /** 宿主换主题（`css-change`）：主卷与副卷是两份文档，都要重新注入变量 */
  private onCssChange(): void {
    this.applyChrome();
    this.host.refreshTheme();
    /* 副卷也要跟着换：只刷新主卷的话，并排右半边还是旧底色 */
    this.host2?.refreshTheme();
  }

  /** 真机角标（默认关闭，排查时 `localStorage['bz-reader:debug-probe']='1'`） */
  private renderProbe(): void {
    if (!isMobileShell() || !this.rootEl || !probeEnabled()) {
      /* 关掉后把已经挂上去的角标收走，不留一个空 div 在正文上 */
      if (this.probeEl) {
        this.probeEl.remove();
        this.probeEl = null;
      }
      return;
    }
    if (!this.probeEl) {
      const box = createDiv();
      box.className = 'bzr-probe';
      this.rootEl.appendChild(box);
      this.probeEl = box;
    }
    const header = this.containerEl.querySelector<HTMLElement>('.view-header');
    const title = header?.querySelector<HTMLElement>('.view-header-title');
    const acts = header?.querySelectorAll('.bzr-action').length ?? 0;
    /* pg = 页面里跑的 paginator 是不是打过「点按不吸附」补丁的那一版 */
    const pg = (window as unknown as { __bzrPaginatorGuard?: boolean }).__bzrPaginatorGuard;
    /* bd / tk / bl 是引擎侧的链路计数（见 EngineHost.probe）：
       bd 一直 0 = 手势监听没挂上；tk 不涨 = 事件没进来；bl 一直涨 = 被选区/链接/
       划线拦掉了。真机上分得清这三种，就不用再靠猜。 */
    const pr = this.host?.probe;
    this.probeEl.textContent =
      `bz ${ReaderView.BUILD_TAG} · pg${pg ? '✓' : '✗'} hdr${header ? '✓' : '✗'} ttl${title ? '✓' : '✗'} act${acts}` +
      ` · bd${pr?.binds ?? 0} tk${pr?.taps ?? 0} bl${pr?.blocked ?? 0}` +
      ` · tap${this.tapCount}${this.lastZone} ${this.lastKeyBefore || '-'}→${this.lastKeyAfter || '…'}` +
      ` ${Math.round(this.lastPct * 100)}%`;
  }

  /** 命令面板切完诊断角标后调一下：立刻反映，不用重开书 */
  refreshProbe(): void {
    this.renderProbe();
  }

  /** 沉浸：藏掉宿主的上头栏与下导航条，再按一次还原 */
  private toggleImmersive(force?: boolean, quiet = false): void {
    const wasImmersive = this.immersive;
    this.immersive = force ?? !this.immersive;
    /* 头栏一藏，退出方式就没人提示了，所以进入时说一句：桌面 ESC、手机
       两指轻按正文。所有入口（右上角图标 / ⋮ / 命令 / 快捷键 / 双指）都走
       这里，行为一致；退出与关书不弹，判据在沉浸式模块里。
       5 秒够读完一句话；notify 自带 800ms 同文案去重，连按不会糊屏。
       岛内动作 quiet=true：只回岛内联提示，不弹 Obsidian 通知。 */
    const hint = immersiveExitHint(isMobileEnv(), wasImmersive, this.immersive);
    if (hint && !quiet) {
      notify(
        t(hint === 'desktop' ? 'notice.immersive.exitDesktop' : 'notice.immersive.exitMobile'),
        'info',
        5000,
      );
    }
    /* 只释放自己这一份持有（A-27）：另一个阅读 tab 还沉浸时 class 必须留着 */
    const stillImmersive = updateImmersiveHolders(immersiveHolders, this, this.immersive);
    document.body.classList.toggle('bzr-immersive', stillImmersive);
    /* 两角小字（左上章节名 / 右下页码）只在沉浸时出现：切完立刻画，
       不等下一次翻页 */
    this.renderChromeText();
    /* 底栏藏起来了：再量一次「底栏压住多少」，全屏时那一段应该是 0。
       不重量的话，退出全屏会少一截、进入全屏会多一截。
       头栏同理：沉浸时它是 display:none，退出后要重新量一次才能贴正文左缘。 */
    window.requestAnimationFrame(() => {
      this.syncBottomGap();
      this.syncHeaderTitle();
    });
  }

  /**
   * 命令面板入口。
   *
   * 键盘上的每个动作都在 plugin 里注册成了一条命令（用户可以去 Obsidian
   * 「快捷键」里改键），命令最终落回这里——与按键走同一套实现，
   * 免得「按 f 有用、点命令没用」这种两套行为。
   */
  /**
   * 搜索浮层关掉时清书里的高亮（P3-20）。
   *
   * `host.clearSearch()` 以前全仓没有调用方：搜过一次之后，那些黄色高亮
   * 就永远留在正文里，翻到哪章都在，用户以为是自己画的线。
   */
  private searchOpen = false;

  private syncSearchHighlight(): void {
    const open = getShellState().overlay?.kind === 'search';
    if (this.searchOpen && !open) this.host.clearSearch();
    this.searchOpen = open;
  }

  /**
   * 想法 / 书摘 / AI 一开，就把书里的选区收掉。
   *
   * 手机上的选区不是一条色带那么安静：系统会一直挂着两端手柄和
   * 「复制 / 全选 / 网页搜索」菜单，而面板正好开在它们下面——
   * 手柄压在卡片角上，菜单直接盖住引文（截图见 S11 真机）。
   *
   * 只清书里的选区：面板自己的输入框、面板里选中的字都不受影响。
   * 桌面不清——鼠标选的字没有手柄也没有系统菜单，留着反而方便对照原文。
   */
  private noteTextPanel(): void {
    const next = getShellState().overlay?.kind;
    const opened = opensTextPanel(this.lastOverlayKind || undefined, next);
    this.lastOverlayKind = next ?? '';
    if (!opened || !isMobileShell()) return;
    this.host.clearSelection();
  }

  /**
   * 手机底栏压住正文时，给阅读区补一块同样高的留白。
   *
   * Obsidian 移动端的导航栏（`< > 🔍 + ☰`）是**浮在内容上**的：阅读区一直
   * 伸到屏幕最底，分页按容器高度排，排满的那一页最后一行就压在栏下。
   *
   * 量的是栏**自己的高度**。以前量「阅读区底边 − 栏顶边」，两个坐标不在
   * 同一个参照里，真机上动不动就量出一整截，底部凭空多出上百像素——
   * 用户的原话是「固定下边距还是太多了」。
   *
   * 量到 0 就把变量摘掉，绝不凭空调白——桌面端、栏被隐藏时都不该多一刀。
   */
  private syncBottomGap(): void {
    const root = this.rootEl;
    if (!root) return;
    /* 测试环境里 rAF 可能在 DOM 桩卸载之后才跑（真机不会） */
    if (typeof document === 'undefined') return;
    /* 手机导航栏与桌面状态栏都是 fixed，压在阅读区上。取两者中更靠上的
       那条顶边算重叠；两条都在时（iPad 带状态栏）也不会算两遍。 */
    const tops: number[] = [];
    for (const sel of ['.mobile-navbar', '.status-bar']) {
      const el = document.querySelector<HTMLElement>(sel);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      /* 沉浸/隐藏时高度是 0、或者元素根本不在视口里 → 不让位 */
      if (r.height <= 0 || r.top <= 0) continue;
      tops.push(r.top);
    }
    const barTop = tops.length ? Math.min(...tops) : null;
    const paneBottom = root.getBoundingClientRect().bottom;
    const gap = chromeBottomOverlap(paneBottom, barTop);
    if (gap > 0) root.style.setProperty('--bzr-bottom-gap', `${gap}px`);
    else root.style.removeProperty('--bzr-bottom-gap');
  }

  /** 这本书是不是 PDF：壳层据此决定来源按「章名」还是「页码」定位 */
  get isPdf(): boolean {
    return this.host.isPdf;
  }

  /**
   * 搜这一本的正文，返回带 CFI 的命中（新功能「书内搜索的命中定位」）。
   *
   * 以前 `host.search()` 只在深链兜底里用过，界面上没有入口：搜索浮层
   * 只能搜「已建索引」的书名/作者/标注，正文里的字搜不到。
   *
   * `chapterOnly`（2026-11-17）：只搜当前这一章。AI 依据跳转先用它
   * ——「先到章、再章内找」，目标章没有就不跳，避免落到别的章。
   */
  async searchText(
    kw: string,
    opts: { chapterOnly?: boolean; index?: number } = {},
  ): Promise<TextHit[]> {
    if (!this.mounted) await this.maybeMount();
    if (!this.mounted) return [];
    /* 每次搜索领一个号（B5）：全书搜索要逐章扫，几秒很正常。
       await 回来时书可能已经关了、或者用户又搜了一个词——
       把上一轮的结果画上去，轻则列表闪回旧词，重则往已销毁的视图里塞高亮。 */
    const gen = ++this.searchGen;
    const stale = (): boolean => gen !== this.searchGen || this.closed || !this.mounted;
    const hits = await this.host.search(kw, {
      shouldStop: stale,
      chapterOnly: opts.chapterOnly === true,
      index: opts.index,
    });
    if (stale()) return [];
    /* 归一放在纯函数里：命中可能带重复 CFI、空 CFI、{pre,match,post} 形状 */
    return toTextHits(hits);
  }

  /**
   * 当前这本书的翻页方式。
   *
   * PDF 与 EPUB 各存一项（2026-11-11）：以前共用一项，在 PDF 面板里切一次
   * 「连续」，读 EPUB 也跟着变。键盘、点按、排版面板统一问这里，别再各读各的。
   */
  private currentFlow(): 'paged' | 'scroll' {
    if (this.host.readingFlow) return this.host.readingFlow;
    return this.host.isPdf ? this.prefs.pdfFlow : this.prefs.flow;
  }

  /**
   * 键盘处理：主窗口 document 与正文 iframe 共用同一份规则。
   *
   * 2026-11-04 起**不再硬编码单字母**（P2-03）：`f/b/t/m/s/r/g` 全部交给
   * Obsidian 的快捷键系统（`addCommand` 里已注册「阅读：专注模式」等），
   * 用户能改、能关。以前同一个键被两条路径处理：把「专注模式」改到别的键，
   * 按 `f` 仍然生效；把别的命令绑到 `f`，沉浸会切两次——等于没反应。
   *
   * 留在硬编码里的只有翻页与 Esc：它们没有「改成别的键」的需求，
   * 而且 Obsidian 几乎不占用方向键 / 空格 / PageUp / PageDown。
   *
   * 带 Ctrl / Cmd / Alt 的一律放行：那些是宿主与系统的快捷键。
   */
  handleKey(e: KeyboardEvent): void {
    if (this.closed || !this.ownsKeyboard()) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') {
      if (this.immersive) this.toggleImmersive(false);
      this.host.cancelFrameSelect?.();
      this.hideSelbar();
      return;
    }
    /* 滚动模式（A-26）：Escape 之后就不再接管键盘——方向键 / 空格交给
       foliate 的滚动容器。以前这里照旧 preventDefault + 翻页，滚到一半
       按一下方向键就整页跳走。
       PDF 与 EPUB 的翻页方式已经分开，这里取「当前这本书」的那一项。 */
    const flow = this.currentFlow();
    if (flow === 'scroll') return;
    const dir = pagingKeyAction(e.key, {
      flow,
      contentVertical: this.host.contentVertical,
      contentRtl: this.host.contentRtl,
      /* PDF 是纵向的一叠纸：上下键就是翻页。EPUB 的分页器里没有对应动作 */
      verticalKeys: this.host.isPdf,
    });
    if (!dir) return;
    e.preventDefault();
    this.runCommand(dir);
  }

  runCommand(kind: ReaderCommand): void {
    /* PDF 那一组先分流：EPUB 上没有 pdfUi，绑了全局键也不该弹提示或报错。
       「回到上一处」单独拿出来——它已经不属于 PDF（2026-11-10 起 EPUB 也有），
       命令 id 保留 `pdf-back` 是为了不弄丢用户已经绑好的快捷键。 */
    if (kind === 'pdf-back') {
      this.goBack();
      return;
    }
    /* 扫描页识别不属于 pdfUi：它要出图、要落盘、要等网络，pdfUi 是「视图动作」。
       但这几条也不需要 pdfUi 在——扫描件上照样能点。
       非 PDF 上按这几条命令安静退出（命令面板里它们本来就不该出现），
       不再弹「只有 PDF 需要识别文字」。 */
    if (kind.startsWith('pdf-ocr-') && !this.host.isPdf) return;
    if (kind === 'pdf-ocr-page') {
      this.recognizePage();
      return;
    }
    if (kind === 'pdf-ocr-batch') {
      this.recognizeBatch();
      return;
    }
    if (kind === 'pdf-ocr-stop') {
      /* 没在跑就别动：cancel() 自己也会守一道，这里连状态都不去碰 */
      if (this.ocr.getState().running) this.ocr.cancel();
      return;
    }
    if (kind === 'pdf-ocr-clear') {
      if (!requireCap('pdfOcr')) return;
      /* 删的是整本书逐页付费认出来的成果：先问一句，别让一次误点全没了 */
      void this.askModalText(
        t('pdf.ocrClear.title'),
        t('pdf.ocrClear.body'),
        t('pdf.ocrClear.ok'),
      ).then((ok) => {
        if (ok && !this.closed) void this.ocr.clear();
      });
      return;
    }
    if (kind === 'pdf-region-card') {
      this.copyRegionCardImage();
      return;
    }
    if (kind.startsWith('pdf-')) {
      const pdf = this.host.pdfUi;
      if (!pdf) return;
      switch (kind) {
        case 'pdf-zoom-in': pdf.zoomIn(); break;
        case 'pdf-zoom-out': pdf.zoomOut(); break;
        case 'pdf-fit-width': pdf.fitWidth(); break;
        case 'pdf-fit-page': pdf.fitPage(); break;
        case 'pdf-rotate': pdf.rotate((pdf.rotation() + 90) % 360); break;
        case 'pdf-spread': pdf.setSpread(!pdf.spread()); break;
        /* 一屏一页 / 连续滚动是 PDF 自己的偏好：setPaged 里一并落盘 */
        case 'pdf-paged': pdf.setPaged(!pdf.paged()); break;
        case 'pdf-thumbs': pdf.toggleThumbs(); break;
        /* 命令面板也展开那四项菜单：以前这里只复制「页链接」一种，
           与头栏同名按钮点出来的东西不一样 */
        case 'pdf-copy-link': pdf.openCopyMenu(null); break;
        case 'pdf-export-page': pdf.exportPage(); break;
        default: break;
      }
      return;
    }
    switch (kind) {
      case 'next':
      case 'prev':
        void this.userNavigate(kind);
        break;
      case 'focus':
      case 'fullscreen':
        this.toggleImmersive();
        break;
      case 'bookmark':
        this.toggleBookmark();
        break;
      case 'tts':
        /* 手机端也放开朗读（2026-11-14 用户要求）：以前这里按平台拦一道，
           现在头栏、命令面板、这条兜底三处都能唤起。 */
        this.toggleTts();
        break;
      case 'typography': {
        /* PDF 的「排版」是旋转 / 单双页 / 翻页，不是字号行距（那些来自原文件）。
           内置键 t 与头栏那颗图标走同一个面板，别再弹「PDF 不可调」的提示。
           漫画同理：它有自己的缩放 / 适配 / 方向 / 翻页面板。 */
        if (this.host.isPdf) {
          this.host.pdfUi?.toggleLayout();
          break;
        }
        if (this.host.isManga) {
          this.host.mangaUi?.toggleLayout();
          break;
        }
        const host = this.rootEl;
        if (host) dispatchAction(kind, host);
        break;
      }
      case 'bookmap':
      case 'guide':
      case 'help': {
        const host = this.rootEl;
        if (host) dispatchAction(kind, host);
        break;
      }
      default:
        break;
    }
  }

  /** 开关类动作的「亮着」状态只有一处真相，别在各处手动加 class */
  private syncToolState(): void {
    const root = this.rootEl;
    const on = headerActive(this.book, this.lastCfi, this.parallelOn);
    this.headerEls.get('para')?.classList.toggle('is-active', on.para);
    /* 翻到已经签过的那一页，书签图标要亮：以前这段判断写了却没接到 DOM 上，
       图标永远是一副「这一页没签」的样子。 */
    this.headerEls.get('mark')?.classList.toggle('is-active', on.mark);
    root?.classList.toggle('is-parallel', this.parallelOn);
    /* 等音频时头栏那颗朗读图标转圈：用户点的就是它，静止的图标看起来像
       没点动。转圈期间再点一下就是取消（toggleTts 里 speaking 已经为 true） */
    const ttsEl = this.headerEls.get('tts');
    if (ttsEl) {
      const loading = (this.ttsPlayer ?? this.offlinePlayer)?.stateName === 'loading';
      ttsEl.classList.toggle('is-loading', loading);
      ttsEl.setAttribute('aria-busy', loading ? 'true' : 'false');
    }
  }

  /* ─────────────────── 更多菜单（手机专用） ─────────────────── */

  /**
   * 头栏放不下的动作挂进宿主自己的 ⋮ 菜单。
   *
   * `onPaneMenu` 是 View 的公开钩子：桌面是头栏最右那颗 ⋮，手机是底部动作
   * 面板（带安全区、返回键关闭）。这样不用自造弹层，也不会和宿主抢层级。
   */
  onPaneMenu(menu: Menu, source: string): void {
    super.onPaneMenu?.(menu, source);
    menu.addSeparator();
    /* 跳到百分比（2026-11-27）：手机上右下角页码默认不显示，⋮ 是唯一稳定的
       入口；PDF / 漫画不给——它们有真实页码，右下角浮条本来就能拖。 */
    if (!this.host.isPdf && !this.host.isManga) {
      menu.addItem((i) =>
        i
          .setTitle(t('menu.jump'))
          .setIcon('move-vertical')
          .onClick(() => this.openJump()),
      );
      menu.addSeparator();
    } else {
      /* 画框批注（2026-12-21）：手机没有 Shift，PDF / 漫画都从这里进画框模式 */
      menu.addItem((i) =>
        i
          .setTitle(t('menu.frame'))
          .setIcon('square-dashed')
          .onClick(() => this.startFrameSelect()),
      );
      menu.addSeparator();
    }
    /* 十项图标与这里一一对应，标签也只该有一份真源：头栏那颗图标的
       tooltip 是 `headerActionSpec().label`，菜单里如果另写一套中文字面量，
       就会出现「界面语言是德语、⋮ 里还是中文」——而这排菜单恰好是手机端
       唯一的入口（头栏图标只露 3 颗，其余全折在这里）。 */
    const other = this.parallelId ? this.api.repo.byId(this.parallelId) : null;
    const root = this.rootEl ?? document.body;
    const pdfRun = pdfActionRun(
      () => this.host.pdfUi,
      /* ⋮ 菜单没有能对齐的按钮：选完排版项浮层回到默认位置 */
      (anchor) => (anchor ? openOverlay({ kind: 'typography', anchor }) : dispatchAction('typography', root)),
      () => this.host.mangaUi,
    );
    /* 头栏与 ⋮ 共用同一张动作表。以前这里手写十项，加一颗图标要记得改两处，
       漏了就是「头栏有、⋮ 里没有」——手机端尤其致命，⋮ 是唯一入口。
       PDF 四颗只在 PDF 里出现；EPUB 上多四颗点不动的条目就是噪声。 */
    const run: Record<HeaderActionId, (evt?: MouseEvent) => void> = {
      toc: () => this.api.openTocSidebar('toc'),
      search: () => dispatchAction('search', root),
      mark: () => this.toggleBookmark(),
      type: () => pdfRun.type(null),
      thumb: () => pdfRun.thumb(),
      /* ⋮ 里没有稳定的按钮坐标，复制菜单退回工具条上沿那个老位置 */
      copy: () => pdfRun.copy(null),
      history: () => this.goBack(),
      export: () => pdfRun.export(),
      ocr: () => this.openOcrMenu(),
      para: () => void this.toggleParallel(),
      paraBook: (evt?: MouseEvent) => this.openParallelPicker(evt),
      tts: () => this.toggleTts(),
      bookmap: () => dispatchAction('bookmap', root),
      guide: () => dispatchAction('guide', root),
      immersive: () => this.toggleImmersive(),
      library: () => getShellSource()?.openStudy('library'),
      /* 剪藏本三颗（2026-11-13）：以前是正文底条上的按钮 */
      clipSave: () => this.onClipAction('clipSave'),
      clipNote: () => this.onClipAction('clipNote'),
      clipPanel: () => this.onClipAction('clipPanel'),
      clipSummary: () => this.onClipAction('clipSummary'),
      refresh: () => void this.reloadBaseBook(),
    };
    /* 三个会变的标题（并排 / 朗读 / 沉浸）说的是「点了会怎样」：
       开着的时候应该是「关闭 / 停止 / 退出」，不是图标名。
       手机上没有这三项（见 availableActions），dynamic 里留着也不影响。 */
    const dynamic: Partial<Record<HeaderActionId, string>> = {
      para: this.parallelOn ? t('menu.para.close') : undefined,
      paraBook: t('menu.compare.title', { title: other?.meta.title ?? t('menu.compare.none') }),
      tts: this.speaking ? t('menu.tts.stop') : undefined,
      immersive: this.immersive ? t('menu.immersive.exit') : undefined,
    };
    /* 头栏、这里、设置页的图标列表共用 availableActions：手机上 ⋮ 是主入口，
       这里漏一处就等于「头栏藏了、菜单里还在」。判据是手机形态而不是真实设备：
       桌面 force-mobile 验收时，菜单也要和真机一致。 */
    const clipCh = this.clipSnap ? this.currentClipChapter() : null;
    let clipSepDone = false;
    for (const id of availableActions(
      isMobileShell(),
      this.host.isPdf,
      !!this.clipSnap,
      !!this.host.isManga,
      !!this.host.isBase,
    )) {
      /* 剪藏三颗按「这一章能不能用」再筛一遍：底条时代它们按需显隐，
         搬进菜单后不筛的话「剪藏笔记」会在没有笔记的章节里常驻、
         「存为剪藏」在已剪藏的章节里还能点到（点了只会 alreadySaved）。 */
      if (id === 'clipSave' && (!clipCh || clipCh.state === 'saved')) continue;
      if (id === 'clipNote' && !clipCh?.notePath) continue;
      if (id === 'clipPanel' && !clipCh) continue;
      /* 剪藏三项自己一组，别和「返回书架」粘在一起 */
      if (isClipAction(id) && !clipSepDone) {
        menu.addSeparator();
        clipSepDone = true;
      }
      const spec = headerActionSpec(id);
      const action = run[id];
      menu.addItem((i) =>
        i
          .setTitle(dynamic[id] ?? spec.label)
          .setIcon(spec.icon)
          /* 二级菜单（选对照书）要落在手指/鼠标的位置上，坐标只有事件里有 */
          .onClick((evt) => action(evt instanceof MouseEvent ? evt : undefined)),
      );
    }
  }

  /** 二级菜单：选对照的另一本书。最多列 12 本，再多让用户先筛书架。 */
  private openParallelPicker(ev?: MouseEvent): void {
    const books = this.api.store
      .get()
      .books.filter((b) => b.id !== this.bookId && !(b.fileRef as { fileMissing?: boolean }).fileMissing);

    const menu = new Menu();
    if (!books.length) {
      menu.addItem((i) => i.setTitle(t('menu.compare.empty')).setDisabled(true));
    }
    for (const b of books.slice(0, 12)) {
      menu.addItem((i) =>
        i
          .setTitle(b.meta.title)
          .setChecked(b.id === this.parallelId)
          .onClick(() => {
            this.parallelId = b.id;
            // 已经开着并排就重开一次，否则只是记住选择、下次生效
            if (this.parallelOn) void this.closeParallel().then(() => this.toggleParallel());
          })
      );
    }
    /* 最多列 12 本：再多就让人先去筛书架，不在菜单里塞一块滚动区 */
    if (books.length > 12) {
      menu.addSeparator();
      menu.addItem((i) =>
        i.setTitle(t('menu.compare.more', { n: books.length - 12 })).setDisabled(true),
      );
    }
    /* 没有坐标时不能落在 (0,0)：手机上会被状态栏/刘海裁掉一半，
       看起来像「点了没反应」。退回阅读区右上方。 */
    const fallback = (): { x: number; y: number } => {
      const r = this.rootEl?.getBoundingClientRect();
      return { x: (r?.left ?? 0) + (r?.width ?? 320) - 24, y: (r?.top ?? 0) + 72 };
    };
    menu.showAtPosition(ev ? { x: ev.clientX, y: ev.clientY } : fallback());
  }

  /* ─────────────────── 并排对照 ─────────────────── */

  private async toggleParallel(): Promise<void> {
    // 关闭永远放行；开启 2026-11-22 起也放行（并排对照已下放基础版）
    if (this.parallelOn) {
      await this.closeParallel();
      return;
    }
    /* 对照卷：PDF 也能并排（每边各自一套引擎，互不认识对方的排版）。
       EPUB 那套 grid 两栏对 canvas 同样成立，不需要特判格式。 */
    /* 开一次要 mount + start 整本副卷，几百毫秒起。这段时间里再点一次
       （双击、头栏与命令面板同时来）会建出第二个副卷：第一个的 host2 被
       覆盖，iframe 与监听全漏，界面上还会并排出现两本书。 */
    if (this.parallelOpening) return;
    const book = this.book;
    const pages = this.pagesEl;
    if (!book || !pages) return;

    const others = this.api.store
      .get()
      .books.filter((b) => b.id !== book.id && !(b.fileRef as { fileMissing?: boolean }).fileMissing);
    if (!others.length) {
      notify(t('notice.compare.onlyOne'));
      return;
    }
    const other = others.find((b) => b.id === this.parallelId) ?? others[0];
    this.parallelId = other.id;
    this.fillParallelSelect(others, other.id);

    this.parallelOpening = true;
    const stage2 = el('div', 'bzs-stage bzs-stage-2');
    stage2.append(el('span', 'bzs-plabel', other.meta.title));
    const inner = el('div', 'bzs-stage-in');
    stage2.append(inner);
    pages.classList.add('is-parallel');
    pages.append(stage2);
    this.stage2 = stage2;

    const host2 = createEngine(other.fileRef.format, this.api.app);
    this.host2 = host2;
    try {
      await host2.mount(inner, other.fileRef.vaultPath, {
        prefs: this.prefs,
        onTap: (zone) => {
          /* 副卷与主栏同一条规矩：桌面点正文默认不翻页，只有设置里开了才翻。
             副卷只在桌面出现，所以这里不判手机。 */
          if (!this.prefs.desktopTapTurn) return;
          void (zone === 'prev' ? host2.prev() : host2.next());
        },
        onTurn: (dir) => {
          void (dir === 'prev' ? host2.prev() : host2.next());
        },
      });
      /* mount 只建视图，start 才真的装书——漏了这一步副栏是一块空白，
         看起来像「并排打开了但右边什么都没有」。副卷从它自己的进度起。 */
      await host2.start(other.reading.position.cfi || '', other.reading.position.percent || 0);
      this.parallelOn = true;
    } catch (e) {
      /* 副卷可能已经建了 iframe / 挂了监听，只是 start 失败。
         先销毁引擎再清引用与 DOM（A-28）——反过来清掉 DOM 之后，
         引擎里残留的 ResizeObserver 还会回调到一个已经不在文档里的节点。 */
      await destroyQuietly(host2);
      this.host2 = null;
      stage2.remove();
      this.stage2 = null;
      pages.classList.remove('is-parallel');
      notify(t('notice.compare.failed', { why: (e as Error).message }));
      return;
    } finally {
      this.parallelOpening = false;
    }
    this.syncToolState();
  }

  private fillParallelSelect(books: ReaderBook[], id: string): void {
    const sel = this.rootEl?.querySelector<HTMLSelectElement>('.bzs-rpara');
    if (!sel) return;
    sel.empty();
    for (const b of books) {
      const o = createEl('option');
      o.value = b.id;
      o.textContent = b.meta.title;
      if (b.id === id) o.selected = true;
      sel.appendChild(o);
    }
  }

  private async closeParallel(): Promise<void> {
    this.parallelOn = false;
    const host2 = this.host2;
    this.host2 = null;
    this.stage2?.remove();
    this.stage2 = null;
    this.pagesEl?.classList.remove('is-parallel');
    this.syncToolState();
    await destroyQuietly(host2);
  }

  /* ─────────────────── 朗读 ─────────────────── */

  /** 当前这一屏的正文纯文本（朗读与 AI 问答共用同一条取文口径） */
  pageText(): string {
    return this.host.currentText();
  }

  /* ─────────────────── 侧栏 AI 截图 ─────────────────── */

  /**
   * 在书页上盖一层遮罩，拖出一个矩形，松手生成缩略图（A 版「截图」）。
   *
   * 遮罩只负责取框：EPUB 交给 host 的整章快照，PDF 裁当前页画布。
   * Esc / 框太小都返回 null，调用方静默收场。
   */
  async captureAiShot(): Promise<AiShotCapture | null> {
    this.aiShotCancel?.();
    const pages = this.pagesEl;
    if (!pages || !this.stage) return null;
    const pageBox = pages.getBoundingClientRect();
    if (!(pageBox.width > 8) || !(pageBox.height > 8)) return null;

    const rect = await new Promise<{ x: number; y: number; w: number; h: number } | null>((resolve) => {
      const veil = el('div', 'bzs-ai-veil');
      veil.style.cssText = `position:fixed;left:${pageBox.left}px;top:${pageBox.top}px;width:${pageBox.width}px;height:${pageBox.height}px`;
      const rectEl = veil.createDiv({ cls: 'bzs-ai-shotrect' });
      rectEl.hidden = true;
      const szEl = rectEl.createSpan({ cls: 'sz' });
      veil.createDiv({ cls: 'hint', text: t('side.ai.ctx.shotHint') });
      document.body.appendChild(veil);
      let from: { x: number; y: number } | null = null;

      const onKey = (e: KeyboardEvent): void => {
        if (e.key === 'Escape') end(null);
      };
      const end = (out: { x: number; y: number; w: number; h: number } | null): void => {
        document.removeEventListener('keydown', onKey, true);
        veil.remove();
        this.aiShotCancel = null;
        resolve(out);
      };
      this.aiShotCancel = () => end(null);
      const pos = (e: PointerEvent): { x: number; y: number } => ({
        x: e.clientX - pageBox.left,
        y: e.clientY - pageBox.top,
      });
      veil.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        from = pos(e);
        if (!rectEl) return;
        rectEl.hidden = false;
        rectEl.style.cssText = `left:${from.x}px;top:${from.y}px;width:0;height:0`;
        /* 合成事件（自动化 / 触控板）没有真实 pointer：捕获失败不该把框选打断 */
        try {
          veil.setPointerCapture(e.pointerId);
        } catch {
          /* 没有活跃指针：拖拽事件仍会照常派发到 veil 上 */
        }
      });
      veil.addEventListener('pointermove', (e) => {
        if (!from || !rectEl) return;
        const p = pos(e);
        const w = Math.abs(p.x - from.x);
        const h = Math.abs(p.y - from.y);
        const x = Math.min(p.x, from.x);
        const y = Math.min(p.y, from.y);
        rectEl.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
        if (szEl) szEl.textContent = `${Math.round(w)} × ${Math.round(h)}`;
      });
      veil.addEventListener('pointerup', (e) => {
        if (!from) return;
        const p = pos(e);
        const w = Math.abs(p.x - from.x);
        const h = Math.abs(p.y - from.y);
        const x = Math.min(p.x, from.x);
        const y = Math.min(p.y, from.y);
        from = null;
        if (w < 24 || h < 16) {
          if (rectEl) rectEl.hidden = true;
          notify(t('side.ai.ctx.shotSmall'), 'info');
          return;
        }
        end({ x, y, w, h });
      });
      document.addEventListener('keydown', onKey, true);
    });

    if (!rect) return null;
    const sel = {
      left: pageBox.left + rect.x,
      top: pageBox.top + rect.y,
      width: rect.w,
      height: rect.h,
    };
    return this.host.isPdf ? await this.pdfShotAt(sel) : this.epubShotAt(sel);
  }

  /** PDF：优先裁当前页已经画好的 canvas；没有画布时退回整页位图 */
  private async pdfShotAt(sel: {
    left: number;
    top: number;
    width: number;
    height: number;
  }): Promise<AiShotCapture | null> {
    const hit = document.elementFromPoint(sel.left + sel.width / 2, sel.top + sel.height / 2);
    const pageEl = (hit as HTMLElement | null)?.closest<HTMLElement>('.bzr-pdf-page') ?? null;
    if (!pageEl) return null;
    const page = Number(pageEl.dataset.page) || 1;
    const box = pageEl.getBoundingClientRect();
    if (!(box.width > 0) || !(box.height > 0)) return null;
    const nx = Math.max(0, Math.min(1, (sel.left - box.left) / box.width));
    const ny = Math.max(0, Math.min(1, (sel.top - box.top) / box.height));
    const nw = Math.max(0.01, Math.min(1 - nx, sel.width / box.width));
    const nh = Math.max(0.01, Math.min(1 - ny, sel.height / box.height));
    const outW = Math.round(sel.width);
    const outH = Math.round(sel.height);

    const canvas = pageEl.querySelector<HTMLCanvasElement>('canvas.bzr-pdf-canvas');
    if (canvas && canvas.width > 0 && canvas.height > 0) {
      const thumb = this.cropCanvas(canvas, nx, ny, nw, nh);
      return thumb ? { thumb, w: outW, h: outH } : null;
    }

    const ui = this.host.ocrUi;
    if (!ui) return null;
    const shot = await ui.image(page, 1400);
    if (!shot) return null;
    try {
      const img = await blobToImage(shot.blob);
      const out = createEl('canvas');
      const scale = Math.min(1, 480 / Math.max(1, img.naturalWidth * nw));
      out.width = Math.max(1, Math.round(img.naturalWidth * nw * scale));
      out.height = Math.max(1, Math.round(img.naturalHeight * nh * scale));
      const ctx = out.getContext('2d');
      if (!ctx) return null;
      ctx.drawImage(
        img,
        nx * img.naturalWidth,
        ny * img.naturalHeight,
        nw * img.naturalWidth,
        nh * img.naturalHeight,
        0,
        0,
        out.width,
        out.height,
      );
      return { thumb: out.toDataURL('image/png'), w: outW, h: outH };
    } catch {
      return null;
    }
  }

  /** 从已渲染的 PDF 画布上裁一块；输出最长边限 480，缩略图不需要原分辨率 */
  private cropCanvas(
    canvas: HTMLCanvasElement,
    nx: number,
    ny: number,
    nw: number,
    nh: number,
  ): string | null {
    const sx = Math.round(nx * canvas.width);
    const sy = Math.round(ny * canvas.height);
    const sw = Math.max(1, Math.round(nw * canvas.width));
    const sh = Math.max(1, Math.round(nh * canvas.height));
    const scale = Math.min(1, 480 / Math.max(sw, sh));
    const out = createEl('canvas');
    out.width = Math.max(1, Math.round(sw * scale));
    out.height = Math.max(1, Math.round(sh * scale));
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    try {
      ctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, out.width, out.height);
      return out.toDataURL('image/png');
    } catch {
      /* 画布被宿主主题滤镜 / 跨域图污染时 toDataURL 会抛：退回 null，不炸整条链 */
      return null;
    }
  }

  /** EPUB：整章文档 + 当前屏位移做成 sandbox iframe 缩略图；同时取框内文字 */
  private epubShotAt(sel: {
    left: number;
    top: number;
    width: number;
    height: number;
  }): AiShotCapture | null {
    const src = this.host.aiShotSource?.();
    if (!src) return null;
    const fr = src.frame.getBoundingClientRect();
    const pr = this.pagesEl?.getBoundingClientRect();
    if (!pr) return null;
    const scrollFlow = this.prefs.flow === 'scroll';
    /* 内容坐标（整章布局）→ 当前屏的可见偏移。
       分页器把 iframe 横向平移、外面还套了一层居中容器，`renderer.start`
       不等于 iframe 内容的起点；直接用「这一屏的屏幕矩形 - iframe 矩形」
       才是可见页在内容里的位置。 */
    const shiftX = pr.left - fr.left;
    const shiftY = pr.top - fr.top;
    const contentLeft = sel.left - fr.left;
    const contentTop = sel.top - fr.top;
    const visibleX = sel.left - pr.left;
    const visibleY = sel.top - pr.top;
    const text = textInRect(src.doc, {
      left: contentLeft,
      top: contentTop,
      right: contentLeft + sel.width,
      bottom: contentTop + sel.height,
    });
    const html = shiftSnapshot(
      src.html,
      scrollFlow ? 'y' : 'x',
      scrollFlow ? shiftY : shiftX,
      scrollFlow ? 0 : src.contentW,
    );
    return {
      thumb: html,
      w: Math.round(sel.width),
      h: Math.round(sel.height),
      geom: {
        x: Math.max(0, visibleX),
        y: Math.max(0, visibleY),
        w: Math.round(sel.width),
        h: Math.round(sel.height),
        start: scrollFlow ? shiftY : shiftX,
        pageW: src.pageW,
        pageH: src.pageH,
        axis: scrollFlow ? 'y' : 'x',
      },
      text,
    };
  }

  /**
   * 逐章导出整本正文（建全书画像用）。
   *
   * 转一手 host：视图暴露给壳层的能力都走这一条，壳层不该知道 host 的存在。
   */
  /** 章名 → 章序号；找不到 -1（AI 依据跳转先算好章，再章内搜） */
  chapterIndexOf(title: string): number {
    return this.host.chapterIndexOf?.(title) ?? -1;
  }

  /** 按章名跳转（AI 来源点开用）；找不到就不动 */
  goToChapter(title: string): void {
    /* 点 AI 来源 = 用户要去那一章：停朗读、并且从现在起进度值得落盘（B14） */
    this.stopTts();
    this.userTurned = true;
    void this.host.goToChapter(title);
  }

  exportChapters(opts?: {
    onProgress?: (done: number, total: number, title: string) => void;
    shouldStop?: () => boolean;
  }): Promise<Array<{ title: string; text: string }>> {
    return this.host.exportChapters(opts ?? {});
  }

  /**
   * 手动再点朗读时从哪起播（2026-12-14）。
   *
   * 系统语音是整页念，没有逐句定位；其余引擎在「同书、同章、同页停下」
   * 时用续听锚点，任何一条不满足都返回 undefined，让 speakPage 走页首。
   */
  private resumeAnchorForPlay(): PageAnchor | undefined {
    if (!this.ttsEngineIsNetwork()) return undefined;
    const p = shellSettings().ttsResume;
    if (!p) return undefined;
    const chapter = {
      title: this.host.currentChapterTitle?.() ?? '',
      index: this.host.currentChapterIndex,
    };
    const ctx = {
      bookId: this.bookId,
      pageKey: this.host.pageKey,
      stoppedPageKey: this.ttsResumePageKey,
    };
    /* 先做便宜判断，不合条件就不必扫整章块 */
    if (!canResumeStart(p, chapter, ctx)) return undefined;
    const blocks = this.host.currentChapterBlocks?.() ?? [];
    return resumeStartAnchor(p, blocks, chapter, ctx) ?? undefined;
  }

  private handleNativeHighlights(entries: readonly BaseNativeHighlightItem[]): void {
    const id = this.book?.id;
    if (!id) return;
    setBaseHighlights(id, entries);
    notifyShell();
  }

  private handleNativeHighlightTap(info: NativeHighlightTapInfo): void {
    const root = this.rootEl;
    if (!root) return;
    this.hideSelbar();
    const bar = el('div', 'bzs-selbar is-native');
    setHtml(bar, nativeHighlightBarHtml(info));
    bar.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });
    bar.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const btn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-act]');
      if (!btn) return;
      const act = btn.dataset.act ?? '';
      dispatchAction(act, btn);
      this.hideSelbar();
    });
    root.appendChild(bar);
    const rootRect = root.getBoundingClientRect();
    const barRect = bar.getBoundingClientRect();
    const pos = anchoredPlacement(
      {
        left: info.anchor.left - rootRect.left,
        top: info.anchor.top - rootRect.top,
        width: info.anchor.width,
        height: info.anchor.height,
      },
      { width: barRect.width, height: barRect.height },
      { width: rootRect.width, height: rootRect.height },
      isMobileEnv() ? 'below' : 'above',
    );
    bar.style.left = `${pos.left}px`;
    bar.style.top = `${pos.top}px`;
    this.selbar = bar;
  }

  private notifyBaseHighlightError(error: BaseHighlightActionError): void {
    const map: Partial<Record<BaseHighlightActionError['code'], MsgKey>> = {
      unsupportedBlock: 'base.highlight.error.unsupportedBlock',
      unsupportedInline: 'base.highlight.error.unsupportedInline',
      partialAtomic: 'base.highlight.error.partialAtomic',
      selectionNotFound: 'base.highlight.error.selectionNotFound',
      ambiguousSelection: 'base.highlight.error.ambiguousSelection',
      emptySelection: 'base.highlight.error.emptySelection',
      noChange: 'base.highlight.error.noChange',
      stale: 'base.highlight.error.stale',
      writeFailed: 'base.highlight.error.writeFailed',
    };
    const key = map[error.code] ?? 'base.highlight.error.writeFailed';
    notify(t(key, { detail: error.detail ?? '' }), 'error');
  }

  /** base 书：当前是否正在读 base 书（供动作层分流色点） */
  isBaseReader(): boolean {
    return this.host.isBase === true;
  }

  /** base 书划词条的高亮/取消高亮（或按色点改色/新增；自动划线只新增默认色） */
  async toggleBaseHighlight(mode: 'toggle' | 'add' = 'toggle', color?: string): Promise<boolean> {
    if (!this.host.isBase || !this.host.toggleNativeHighlight) return false;
    const res = await this.host.toggleNativeHighlight(mode, color);
    if (!res.ok) {
      /* 点当前颜色本来就不该改源文：静默当作无操作，不弹「无需修改」错误 */
      if (color && res.error.code === 'noChange') return false;
      this.notifyBaseHighlightError(res.error);
      return false;
    }
    this.hideSelbar();
    this.host.clearSelection();
    return true;
  }

  /** base 书点击/侧栏删除指定原生高亮 */
  async deleteBaseHighlight(path: string, sourceStart: number, sourceEnd: number): Promise<boolean> {
    if (!this.host.isBase || !this.host.deleteNativeHighlight) return false;
    const res = await this.host.deleteNativeHighlight(path, sourceStart, sourceEnd);
    if (!res.ok) {
      this.notifyBaseHighlightError(res.error);
      return false;
    }
    this.hideSelbar();
    this.host.clearSelection();
    return true;
  }

  /** 顶栏刷新：只对 base 书；重解析后更新目录并保持当前笔记位置 */
  private async reloadBaseBook(): Promise<void> {
    if (!this.host.isBase || !this.host.reload) return;
    await this.host.reload();
    this.publishToc();
    this.syncToolState();
    this.publishSurface?.();
  }

  private toggleTts(): void {
    if (this.host.isBase) {
      notify(t('notice.base.unsupported'), 'info', 2200);
      return;
    }
    /* 「准备中」也算开着：再点一下是取消，不是又排一遍队（2026-11-15）。
       以前这里只看 speaking，而 speaking 要等播放器建好才为 true——中间
       那几秒里点第二下，走的还是「开始」，两条链路叠着跑，观感就是
       「要点两次才出来」。 */
    if (this.speaking || this.ttsOpening) {
      this.stopTts();
      return;
    }
    /* 朗读本体 2026-11-14 下放基础版：不联网、不花服务费的动作不设门禁。
       收费的只剩「整章 / 整本预生成」，见 prefetchChapter / prefetchBook。 */
    this.offlineTried.clear();
    this.ttsOpening = true;
    this.ttsPackStale = false;
    const token = ++this.ttsOpenToken;
    this.hideTtsResume();
    /* 点下去就出条：后面取页块、匹配离线章、探活都要时间，等它们跑完再画，
       中间那一段就是「点了没反应」。
       系统语音不走这条路：它同步就开口（<10ms），而它没有播放器、条子上
       的按钮一个都点不动——给一条死浮条比不给更糟。 */
    if (this.ttsEngineIsNetwork()) {
      this.showTtsBar();
      this.syncToolState();
    }
    this.speakPage(token, this.resumeAnchorForPlay());
  }

  /**
   * 这一页会不会走网络 / 本地服务（而不是系统语音）。
   *
   * 手机恒为真：手机 WebView 的系统语音不稳定，旧配置里存的 system 也会
   * 强行换成网络语音（见 speakPage）。两处判断必须是同一个口径。
   */
  private ttsEngineIsNetwork(): boolean {
    return this.prefs.ttsEngine !== 'system' || isMobileShell();
  }

  /** 准备结束（播放器建好 / 系统语音已开口）：收掉转圈，条子进入正常态 */
  private endOpening(): void {
    if (!this.ttsOpening) return;
    this.ttsOpening = false;
    this.syncToolState();
    this.publishSurface();
  }

  /**
   * 念当前这一页；按 `prefs.ttsFollow` 决定念完要不要自动翻页续读。
   *
   * 两条路：DeepSeek 真人声（默认）与系统语音。切段、音色、缓存都在
   * `speakPageAi` 里；系统语音原样保留，没配 Key 或用户手动切回时用。
   *
   * `token` 是这一轮「打开朗读」的编号：准备中被用户取消（stopTts 会 ++）
   * 之后，飞在半路的启动流程看到号变了就安静退出，不把播放器建起来。
   */
  private speakPage(token = this.ttsOpenToken, startAnchor?: PageAnchor | null): void {
    /* 先取一次「这一页的段落」：拼页文本、给离线起播定位都用它，别让
       currentBlocks() 为同一页扫三遍（一页八百字，逐字符比矩形） */
    const pageBlocks = this.host.currentBlocks?.() ?? [];
    /* 紧跟着取，不能晚：翻页 / 重排会重填它，晚一步就是上一页的锚点。
       「继续听」会指定一个锚点：那是脚本里的句位置，不是这一页的页首。 */
    const anchor = startAnchor === undefined ? (this.host.pageAnchor?.() ?? null) : startAnchor;
    const text = pageBlocks.map((b) => b.text).join(' ').trim() || this.host.currentText();
    if (!text) {
      /* PDF 上没有文字：多半是扫描页或整页插图，先说清下一步——只给一句
         「没有可朗读的文字」，用户不知道是识别还没做。
         判据不能只看 `isScanned`：混合书（封面是图、正文有字）整本判成
         非扫描件，但当前这一页照样没字。 */
      if (this.host.isPdf) notify(t('notice.pdf.ocrFirstForTts'));
      else notify(t('notice.tts.noText'));
      this.stopTts();
      return;
    }
    /* 手机恒走网络语音：手机 WebView 的 speechSynthesis 不稳定，旧配置里
       存的 system 在这里也不再照做。本地服务同理——手机连不上电脑上那个
       127.0.0.1，具体原因在 speakPageAi 里说。 */
    if (this.ttsEngineIsNetwork()) {
      /* 本地引擎 + 「先备整章」开着：没有音频就不实时合，先问要不要备。
         本地一句 3–8 秒，边合边念在真机上就是一直卡（2026-11-14 拍板）。 */
      if (this.localPackFirst()) {
        void this.speakLocalFirst(text, anchor, false, token);
        return;
      }
      /* 有离线包先播包：整章连着放，不联网、不跑模型——手机也能用 */
      if (this.offlinePack) {
        void this.speakOffline(text, pageBlocks, anchor, token).then((res) => {
          if (this.closed || token !== this.ttsOpenToken) return;
          if (res === 'ok') return;
          /* 有包但对不上正文：静默换成实时合成时，声音忽然换一把嗓子，
             用户会以为坏了。浮条上留一句「包已过期」，念完这一章才清。 */
          this.ttsPackStale = res === 'stale';
          this.renderTtsBar();
          void this.speakPageAi(text, pageBlocks, anchor, token);
        });
        return;
      }
      void this.speakPageAi(text, pageBlocks, anchor, token);
      return;
    }
    // 基础版包里 speak() 返回 null —— 那就是「这个环境没有朗读」
    const handle = speak(text, {
      rate: this.prefs.ttsRate,
      /* 书的语言优先（元数据是作者写的，比统计猜测可靠），其次界面语言，
         最后才按内容猜；细节见 core/speak.ts 的 speakLang */
      lang: speakLang(text, this.book?.meta.language, localeTag()),
      onEnd: () => this.onPageSpoken(),
    });
    if (!handle) {
      notify(t('notice.tts.unsupported'));
      this.stopTts();
      return;
    }
    this.voice = handle;
    this.speaking = true;
    /* 听书时长单列：与阅读计时并行，pause 在 haltTts 统一收 */
    this.tracker.ttsPlay();
    this.endOpening();
    this.syncToolState();
  }

  /**
   * 念完了（系统语音是一页，在线 AI 是整章）：跟随就往后翻续读，不跟随就停。
   *
   * 2026-11-14：在线 AI 改成章级脚本后，这里收到的是「整章念完」；翻一页
   * 正好落到下一章开头，`speakPage()` 会重新取那一章。
   */
  private onPageSpoken(): void {
    if (this.closed || !this.speaking) return;
    if (!this.prefs.ttsFollow) {
      /* 只念本页：这是「先听到这」不是「不想听了」，留一条继续 */
      this.stopTts({ resume: true });
      return;
    }
    /* 翻页本身会走导航队列，等它落定再取新页（否则拿到的还是上一页）。
       书末 next() 不前进：页码没变就停，不然会无限重念同一页。 */
    const before = this.host.pageKey;
    void this
      .advanceForTts()
      .then(() => {
        if (this.closed || !this.speaking) return;
        if (this.host.pageKey === before) {
          this.stopTts({ resume: true });
          return;
        }
        this.speakPage();
      })
      .catch(() => this.stopTts({ resume: true }));
  }

  /**
   * DeepSeek 朗读：整页一句一段，一把嗓子念到底。
   *
   * 不再按「旁白 / 对白」分声（2026-11-14 用户决定）：DeepSeek 只有两把
   * 嗓子，靠引号和模型猜角色都不准，换声反而像串台。音色、语速放在
   * 「朗读」设置组和正文里的朗读浮层。
   *
   * 不做自动退回系统语音（用户明确要求）：失败就停并说清原因。
   */
  /**
   * 当前该用哪个引擎。
   *
   * 手机不列本地（跑不了，也连不上电脑上的 127.0.0.1），但 prefs 跟着库走，
   * 桌面选过本地之后再在手机打开会读到它——这时说清原因，别悄悄换成云端
   * 花用户的钱。
   */
  private ttsRoute(): TtsRoute {
    const settings = shellSettings();
    return {
      engine: this.prefs.ttsEngine,
      online: settings.ttsOnline,
      local: settings.ttsLocal,
    };
  }

  /**
   * 本地服务的请求通道。
   *
   * 走 `requestUrl` 而不是 fetch：本地服务不会给 `app://obsidian.md` 放行
   * 跨域头，直接 fetch 会被浏览器拦下来，而 `requestUrl` 走宿主自己的网络栈。
   * 代价是没有 AbortSignal——请求发出去就收不回，只能「不等了」（见 tts-local）。
   */
  private localRequest(): LocalRequester {
    return localRequester();
  }

  private async speakPageAi(
    text: string,
    pageBlocks: Array<{ tag: string; text: string; raw: string }> = [],
    anchor: PageAnchor | null = null,
    token = this.ttsOpenToken,
  ): Promise<void> {
    const route = this.ttsRoute();
    if (!(await this.ttsStartable(route))) {
      this.stopTts();
      return;
    }
    /* 探活 / 匹配都用掉了时间：这期间用户可能已经点了取消，或者换了本书 */
    if (this.closed || token !== this.ttsOpenToken) return;
    const settings = shellSettings();
    /* 隐私提示只对云端讲：本地服务不出网 */
    if (route.engine !== 'local' && !settings.ttsAck) {
      notify(t('notice.tts.privacy'));
      getShellSource()?.setSettings({ ttsAck: true });
    }
    const lang = speakLang(text, this.book?.meta.language, localeTag());
    /* 语种只约束 DeepSeek 官方那两把嗓子：本地 / 兼容服务的音色取决于
       用户填的模型，我们不知道它能念什么，不该替它拦 */
    if (route.engine === 'online' && ttsOnlineIsDeepseek(route) && !ttsLangSupported(lang)) {
      notify(t('notice.tts.unsupportedLang'));
      this.stopTts();
      return;
    }
    /* 章级脚本（2026-11-14）：高亮跟随和自动翻页都要跨页，脚本必须比一页长。
       以前按页建脚本，翻页把脚本切断，跟随只能「念完这一页再翻」。
       PDF / TXT 取不到块结构时退回整页一段：至少还能念。 */
    const blocks = this.host.currentChapterBlocks?.() ?? [];
    const segments = buildScript(blocks.length ? blocks : [{ tag: 'p', text }]);
    if (!segments.length) {
      notify(t('notice.tts.noText'));
      this.stopTts();
      return;
    }
    /* 起播位置：先按页首锚点（块序号 + 块内偏移）对位；拿不到才退回
       「拿页首那句去整章里找」。文本那条路遇上跨页段落、短标题就会
       静默落到第 0 句——正是「站第 20 页点朗读，从章首念」的真身。 */
    let startAt = 0;
    const anchored = anchor && blocks.length ? startFromAnchor(segments, blocks, anchor) : null;
    if (anchored) {
      startAt = anchored.index;
    } else {
      const firstPage = buildScript(pageBlocks)[0];
      if (firstPage) {
        const hit = segments.findIndex((s) => s.text === firstPage.text && s.len === firstPage.len);
        if (hit >= 0) startAt = hit;
      }
    }
    /* 先停旧的：换页重念时不能两条音频叠在一起。
       这里**不能**走 stopTts：那会把刚拿到的 token 作废，自己把自己取消 */
    this.haltTts();
    const run = ++this.ttsRun;
    if (this.closed || run !== this.ttsRun) return;

    const voice = this.ttsVoice(route);
    this.ttsChars = segments.reduce((n, s) => n + billedChars(s.text), 0);
    /* 本地引擎不要钱：不记花费，也不累加那本「花了多少」的账 */
    const free = isFreeEngine(route.engine);
    this.ttsCost = free ? 0 : estimateCost(this.ttsChars);
    if (!free) this.addTtsSpend(this.ttsChars, this.ttsCost);
    this.ttsMime = ttsMimeOf(route);
    this.ttsTotal = segments.length;
    this.ttsSegments = segments;
    this.ttsOffline = false;
    this.ttsSourceMap.clear();
    this.ttsHeard.clear();
    this.ttsIndex = startAt;
    this.ttsKind = segments[startAt]?.kind ?? 'narration';
    this.ttsSnippet = snippetOf(segments[startAt]?.text ?? '');

    const cacheMB = this.prefs.ttsCacheMB;
    const cache = cacheMB > 0 ? new TtsCache() : null;
    const bookId = this.bookId;
    const player = new TtsPlayer(segments, () => voice, {
      synthesize: async (body, v, signal) => {
        const got = await synthesizeFor(route, body, v, signal, { request: this.localRequest() });
        /* 本地可能是 mp3、DeepSeek 一定是 wav：建 blob 时要按实际格式说 */
        this.ttsMime = got.mime;
        return got.buf;
      },
      makeUrl: (buf) => URL.createObjectURL(new Blob([buf], { type: this.ttsMime })),
      ...(cache
        ? {
            cache: {
              get: (k) => cache.get(k),
              put: (k, data) => cache.put(k, data, cacheMB * 1024 * 1024),
            },
            /* 引擎进键（`local:` 前缀）：云端老缓存保持原样继续命中 */
            cacheKey: (body, v) => cacheKey(bookId, ttsCacheTag(route, v), body),
          }
        : {}),
      onSegment: (index, seg) => {
        this.ttsIndex = index;
        this.ttsKind = seg.kind;
        this.ttsSnippet = snippetOf(seg.text);
        /* 真正念到了才算「听过」，徽标从这里起算 */
        this.ttsHeard.add(index);
        this.renderTtsBar();
        /* 念到屏外的句子就翻过去（在线 / 离线同一套跟随） */
        void this.followSpeech(seg, true);
      },
      /* 这段是缓存还是现合的：写在浮条左边，云端按字计费的用户最在意这个 */
      onSource: (index, src) => {
        if (this.ttsSourceMap.get(index) === src) return;
        this.ttsSourceMap.set(index, src);
        this.renderTtsBar();
      },
      /* 本地免费：整页都备，才追得上「点一下就一直念」；云端按字计费，
         备 3 段够盖一次网络往返，再多就是用户还没听先把钱花了 */
      bufferAhead: free ? Number.POSITIVE_INFINITY : 3,
      onEnd: () => this.onPageSpoken(),
      onError: (code, err) => this.onTtsError(code, err),
      onState: (st) => {
        /* 缓冲期（loading）不算听：统计里只记真的在出声的时长 */
        if (st === 'playing') this.tracker.ttsPlay();
        else this.tracker.ttsPause();
        this.renderTtsBar();
        /* 头栏那颗朗读图标也要跟着转圈：用户点的是它，不能只有浮条有反馈 */
        this.syncToolState();
      },
    });
    this.ttsPlayer = player;
    this.speaking = true;
    this.endOpening();
    this.syncToolState();
    this.showTtsBar();
    player.setRate(this.prefs.ttsRate);
    /* 从这一页第一句开始念，不是从章首 */
    player.start(startAt);
  }

  /**
   * 本地引擎是否走「先备好再念」。
   *
   * 手机连不上电脑上那个本地服务，这条路在手机上根本不成立，所以
   * 只对桌面 + 本地引擎 + 开关开着生效（开关见「设置 · 朗读」）。
   */
  private localPackFirst(): boolean {
    return this.prefs.ttsEngine === 'local' && this.prefs.ttsPackFirst !== false && !isMobileShell();
  }

  /**
   * 本地引擎的主路径：这一章有音频就念，没有就问要不要现在备。
   *
   * `tried` 用来防打转：备完之后如果还是对不上（正文又变了 / 生成失败），
   * 只提示、不再弹窗，否则用户会被同一张窗反复拦住。
   */
  private async speakLocalFirst(
    pageText: string,
    anchor: PageAnchor | null = null,
    tried = false,
    token = this.ttsOpenToken,
  ): Promise<void> {
    const res = await this.speakOffline(pageText, [], anchor, token);
    if (this.closed || token !== this.ttsOpenToken) return;
    if (res === 'ok') return;
    if (res === 'empty') {
      notify(t('notice.tts.noText'));
      this.stopTts();
      return;
    }
    /* 走到这儿就得靠服务现合了：它不在的话，「先预生成」什么也做不成，
       只会和「连不上」叠成两条自相矛盾的提示（真机 2026-11-14 截图）。
       有包能播的情况在上面就返回了，不受这一道影响。 */
    if (!(await this.ttsStartable(this.ttsRoute()))) {
      this.stopTts();
      return;
    }
    if (this.closed || token !== this.ttsOpenToken) return;
    if (tried) {
      notify(t('tts.pack.notReady'));
      this.stopTts();
      return;
    }
    if (res === 'stale') {
      /* 包过期：问一句重备，别再静默回落实时合成——那才是「点了没反应」 */
      const again = await this.askModalText(
        t('tts.pack.staleTitle'),
        t('tts.pack.staleBody'),
        t('tts.pack.rebuild'),
      );
      if (!again || this.closed) {
        this.stopTts();
        return;
      }
      if (token !== this.ttsOpenToken) return;
      await this.prefetchChapter(false);
      if (this.closed || token !== this.ttsOpenToken) return;
      /* 预生成跑完会自己开念（prefetchChapter 的 afterTick）：那时别再来一遍 */
      if (this.speaking) {
        this.endOpening();
        return;
      }
      void this.speakLocalFirst(pageText, anchor, true, token);
      return;
    }
    const pick = await this.askPackFirst();
    if (!pick || this.closed) {
      this.stopTts();
      return;
    }
    if (token !== this.ttsOpenToken) return;
    if (pick === 'book') await this.prefetchBook();
    else await this.prefetchChapter(false);
    if (this.closed || token !== this.ttsOpenToken) return;
    if (this.speaking) {
      this.endOpening();
      return;
    }
    void this.speakLocalFirst(pageText, anchor, true, token);
  }

  /** 「本地要先备好」的确认窗：整章 / 整本 / 取消 */
  private async askPackFirst(): Promise<'chapter' | 'book' | null> {
    const n = buildScript(this.host.currentChapterBlocks?.() ?? []).length;
    /* 本地 mp3 大约 64 kbps ≈ 8 KB/s，一句 5 秒上下：粗估个量级就够，
       目的是让用户知道这不是「几秒钟」的事 */
    const mb = Math.max(1, Math.round(n * 0.04));
    const minutes = Math.max(1, Math.round((n * 5) / 60));
    const pick = await askConfirm({
      kicker: t('tts.pack.kicker'),
      title: t('tts.pack.title'),
      lead: t('tts.pack.lead'),
      width: 520,
      stats: [
        { value: String(n), label: t('tts.pack.statSegments') },
        { value: String(mb), label: t('tts.pack.statSize') },
        { value: String(minutes), label: t('tts.pack.statMinutes') },
      ],
      notes: [t('tts.pack.note')],
      actions: [
        { role: 'cancel', label: t('notice.tts.confirmCancel') },
        { role: 'book', label: t('tts.pack.book') },
        { role: 'chapter', label: t('tts.pack.chapter'), kind: 'primary' },
      ],
    });
    return pick === 'chapter' || pick === 'book' ? pick : null;
  }

  /**
   * 有离线包就播包，没有就返回 'missing' 走原来的路。
   *
   * 离线包播的是**整章**，不是当前页：文件里本来就整章连着，切成页反而
   * 每页都要 seek 一次。所以这里的 `segments` 取整章，起点按「当前页第
   * 一句」在整章里的位置算。
   *
   * 不自动翻页：整章连续播，翻页交给用户；高亮只在当前页可见的句子上
   * 出现（`speechRectsChapter` 对屏幕外的句子返回空），翻过去会接着亮。
   */
  private async speakOffline(
    pageText: string,
    pageBlocks: Array<{ tag: string; text: string; raw: string }> = [],
    anchor: PageAnchor | null = null,
    token = this.ttsOpenToken,
  ): Promise<'ok' | 'missing' | 'stale' | 'empty'> {
    const pack = this.offlinePack;
    if (!pack) return 'missing';

    /* 取整章块：`speechRectsChapter(seg.blocks)` 靠它填的整章坐标表定位。
       注意顺序——`currentText()` 内部会重置页级坐标，所以页文本只能用
       调用方传进来的那一份。 */
    const chapterBlocks = this.host.currentChapterBlocks?.() ?? [];
    const segments = buildScript(chapterBlocks);
    if (!segments.length) return 'empty';

    /* 找章：以前只认章名相等，章名一有出入就静默回落到实时合成——本地
       一句要合 3–8 秒，用户看到的就是「点了朗读没反应」。现在章名 / 章序 /
       正文相似度三级兜底（见 offline-pack 的 matchChapter）。 */
    const match = matchChapter(pack.book, {
      title: this.host.currentChapterTitle?.() || '',
      index: this.host.currentChapterIndex,
      texts: segments.map((s) => s.text),
    });
    if (!match) return 'missing';
    /* 章名 / 章序对上了，但正文只有零星几句能对上：包过期（正文改过、或者
       包里那章其实是另一章）。门槛不能只是「> 0」——正文翻到别的章时，包里
       唯一那章也能凑出几句「他说。」这类通用短句，硬播就成了「声音在别人
       家的章首、高亮在当前页」（真机 2026-11-14）。 */
    if (match.matched < Math.max(2, Math.ceil(segments.length * 0.2))) return 'stale';
    const chapter = match.chapter;
    const align = match.align;

    /* 当前页第一句在整章里的位置：翻到第 5 页点朗读，就该从第 5 页开始。
       首选页首锚点（块序号 + 块内偏移）——文本匹配遇上跨页段落、短标题、
       残句就会静默落到第 0 句，真机表现「站在第 20 页点朗读，从章首念」。
       拿不到锚点才退回文本：先按「这一页第一句」的 text + len 找同一句，
       再退 `startPointOf` 的前缀匹配。 */
    const anchored = anchor && chapterBlocks.length ? startFromAnchor(segments, chapterBlocks, anchor) : null;
    const located = anchored ?? startPointOf(segments, pageText);
    let startAt = located.index;
    /* 句内跳过几个字：跨页段落只有后半截在屏幕上，从这里开始念而不是
       退回段首（真机反馈过「声音从整段开头念」） */
    let skip = located.skip;
    const firstPage = anchored ? undefined : buildScript(pageBlocks)[0];
    if (firstPage) {
      const hit = segments.findIndex((s) => s.text === firstPage.text && s.len === firstPage.len);
      if (hit >= 0) {
        startAt = hit;
        skip = 0;
      }
    }

    /* 起播这一句必须在清单里有音频，而且对位不能明显偏前。别硬播：
       `start()` 会往后找第一句有音频的，那可能是几十句之前的章首，于是
       「声音在章首、高亮在当前句，两边对不上」（真机 2026-11-14）。
       对位正常时 mark 序号 ≈ 正文序号（只差几句 -1），偏出两成就是包过期。 */
    const markStart = align[startAt];
    if (!(markStart >= 0)) return 'stale';
    if (markStart < startAt - Math.max(8, Math.round(startAt * 0.2))) return 'stale';

    /* 停旧的但不能作废自己的 token：这里走 haltTts，不是 stopTts */
    this.haltTts();
    this.ttsPackStale = false;
    this.ttsMime = this.ttsFormat() === 'wav' ? 'audio/wav' : 'audio/mpeg';
    this.ttsChars = 0;
    this.ttsCost = 0;
    /* 整章音频都来自离线包：浮条左边直接写「离线」，不统计缓存/实时 */
    this.ttsOffline = true;
    this.ttsSourceMap.clear();
    this.ttsTotal = segments.length;
    this.ttsSegments = segments;
    this.ttsIndex = startAt;
    this.ttsKind = segments[startAt].kind;
    this.ttsSnippet = snippetOf(segments[startAt].text);

    const fs = this.packFS();
    const player = new OfflinePlayer({
      marks: chapter.marks,
      align,
      loadAudio: async () => (await readChapter(fs, pack.title, chapter)) ?? new ArrayBuffer(0),
      makeAudio: (url) => new Audio(url),
      makeUrl: (buf) => URL.createObjectURL(new Blob([buf], { type: this.ttsMime })),
      onSentence: (index) => {
        const seg = segments[index];
        if (!seg) return;
        this.ttsIndex = index;
        this.ttsKind = seg.kind;
        this.ttsSnippet = snippetOf(seg.text);
        this.renderTtsBar();
        /* 跟随改成「先翻页、再画」（2026-11-14）：高亮挂在 Range 上跟文字
           走，翻完再画一定落在新页；反过来是先按旧页坐标画一帧再去纠正 */
        void this.followSpeech(seg, true);
      },
      onEnd: () => {
        /* 整章播完：包里还有下一章就接着念（2026-11-14 用户要求）。
           没有下一章才停——整本备好的人本来就指望一口气听下去 */
        void this.continueOffline();
      },
      onError: () => {
        notify(t('notice.tts.offlineBroken'));
        this.stopTts();
      },
      onState: (st) => {
        if (st === 'playing') this.tracker.ttsPlay();
        else this.tracker.ttsPause();
        this.renderTtsBar();
        this.syncToolState();
      },
    });
    this.offlinePlayer = player;
    this.offlineChapter = chapter;
    this.offlineSegments = segments;
    this.speaking = true;
    this.endOpening();
    this.syncToolState();
    this.showTtsBar();
    player.setRate(this.prefs.ttsRate);
    /* 句内偏移换算成毫秒：这一句的字数对应它自己的时长，按比例折。
       `align[startAt]` 为 -1（这句没有音频）时播放器会顺延到下一句，
       此时偏移必须归零，否则会跳到那一句的中段。 */
    const mark = align[startAt] >= 0 ? chapter.marks[align[startAt]] : undefined;
    const chars = segments[startAt]?.text.replace(/\s+/g, '').length ?? 0;
    const skipMs = mark && chars > 0 ? Math.round((mark.ms * skip) / chars) : 0;
    player.start(startAt, skipMs);
    return 'ok';
  }

  /**
   * 离线整章播完：包里还有下一章就翻过去接着念。
   *
   * 防打转：翻章失败（目录里没有这一章）时 `speakPage` 会重新进离线，
   * 又播到末尾再回来。所以同一个章名只尝试一次；试过的不再试，直接停。
   */
  private async continueOffline(): Promise<void> {
    const pack = this.offlinePack;
    const cur = this.offlineChapter;
    if (!pack || !cur || this.closed) {
      this.stopTts();
      return;
    }
    const at = pack.book.chapters.findIndex((c) => c.title === cur.title && c.file === cur.file);
    const next = at >= 0 ? pack.book.chapters[at + 1] : undefined;
    if (!next || this.offlineTried.has(next.title)) {
      this.stopTts();
      return;
    }
    this.offlineTried.add(next.title);
    this.stopTts();
    try {
      await this.host.goToChapter(next.title);
    } catch {
      /* 目录里找不到这一章：停在这里，别循环 */
      return;
    }
    if (this.closed) return;
    this.speakPage();
  }

  /** 朗读失败：按错误类型说人话，然后停（不回退系统语音） */
  private onTtsError(code: TtsErrorCode | 'audio', _error: unknown): void {
    notify(t(this.ttsErrorKey(code)));
    /* 单段被审核拒绝：播放器自己会跳过继续，这里只提示，不掐整页 */
    if (code === 'rejected') return;
    /* 失败是「打断了」不是「不想听了」：留一条继续，本地服务偶发超时
       重试一次就好，不该让用户重新找入口、再从这页第一句听起 */
    this.stopTts({ resume: true });
  }

  /* ── 朗读控制条 ── */

  private showTtsBar(): void {
    const root = this.rootEl;
    if (!root) return;
    if (!this.ttsBarEl) {
      this.ttsBarEl = el('div', 'bzr-ttsbar-wrap');
      this.ttsBarEl.addEventListener('click', (ev) => this.onTtsBarClick(ev));
      /* 横向滚动只发生在条子自己身上（不冒泡），所以用 capture 接。
         滚到最右就把右缘渐隐收掉——不然「还有内容」的暗示会一直骗人。 */
      this.ttsBarEl.addEventListener('scroll', () => this.syncTtsBarOverflow(), {
        passive: true,
        capture: true,
      });
      root.appendChild(this.ttsBarEl);
      /* 进度卡和朗读条共用底部这块地方：条子出现时卡片要往上让，
         用根节点上的类做信号，别让两处各算一套坐标 */
      root.classList.add('has-ttsbar');
    }
    /* 右下角状态栏压着条子右半边（真机截图：齿轮被它盖住），按它的实测
       高度把整条抬起来。每次显示都量：主题/缩放/插件图标数量都会变。 */
    this.ttsBarEl.style.setProperty(
      '--bzr-tts-lift',
      `${ttsBarLift(document.querySelector<HTMLElement>('.status-bar'))}px`,
    );
    this.renderTtsBar();
  }

  /**
   * 浮条左边那句话：听过的音频是离线、缓存还是现合的。
   *
   * 只算「已经念到」的段——预取会提前合成后面几段，把预取算进去就成了
   * 「还没听先报账」，云端用户会以为已经花了那么多。
   */
  private ttsSourceText(): string {
    if (this.ttsPackStale) return t('tts.src.stale');
    const counts = { cached: 0, live: 0, offline: this.ttsOffline ? 1 : 0 };
    for (const [index, src] of this.ttsSourceMap) {
      if (!this.ttsHeard.has(index)) continue;
      counts[src] += 1;
    }
    return ttsSourceLabel(counts);
  }

  /**
   * 条子上的进度：「37/214」。
   *
   * 准备中也给（那时 index 是「要念的第一句」），tts-bar 那边会把它换成
   * 「合成第 37 句」。系统语音没有整章脚本，总数为 0，整块不画。
   */
  private ttsProgressOf(): { index: number; total: number } | undefined {
    const total = this.ttsTotal;
    if (!(total > 0)) return undefined;
    return { index: Math.max(0, Math.min(total - 1, this.ttsIndex)), total };
  }

  private renderTtsBar(): void {
    if (!this.ttsBarEl) return;
    const state = this.ttsCtl?.stateName;
    const progress = this.ttsProgressOf();
    /* 播放中每念一句都重画这条，重画会把横向滚动位置弹回最左：用户正滑到
       右边点「导出」时被拽回开头，很恼人。存一下再放回去。 */
    const scrolled = this.ttsBarEl.querySelector<HTMLElement>('.bzr-ttsbar')?.scrollLeft ?? 0;
    /* 等音频时主按钮转圈（本地一句要合 3–8 秒，静止的暂停图标像「没点动」）。
       准备中（播放器还没建好）一样转圈：这时候点一下是取消。 */
    const html = ttsBarHtml({
      paused: state === 'paused',
      /* PDF 没有章结构：按章预生成和整章导出在这里不画（按钮点了没反应更糟） */
      pdf: this.host.isPdf,
      loading: state === 'loading' || this.ttsOpening,
      source: this.ttsSourceText(),
      /* 音色按钮给哪个引擎开弹窗：本地就本地，其它（含系统语音）按在线开 */
      voiceEngine: this.prefs.ttsEngine === 'local' ? 'local' : 'online',
      ...(progress ? { progress } : {}),
    });
    /* 走 DOMParser 而不是 innerHTML：目录审核的 no-inner-html 规则不许关，
       而这段片段本来就是 tts-bar 纯函数产出的固定模板（文案已转义）。 */
    const parsed = new DOMParser().parseFromString(html, 'text/html');
    this.ttsBarEl.replaceChildren(...Array.from(parsed.body.childNodes));
    /* 条子上只有图标：按 data-icon 交给 Obsidian 的图标集，
       不自己拼 SVG，也就不用跟着主题换颜色。 */
    for (const slot of this.ttsBarEl.querySelectorAll<HTMLElement>('[data-icon]')) {
      setIcon(slot, slot.dataset.icon ?? '');
    }
    const bar = this.ttsBarEl.querySelector<HTMLElement>('.bzr-ttsbar');
    if (bar && scrolled > 0) bar.scrollLeft = scrolled;
    this.syncTtsBarOverflow();
  }

  /** 条子右边还有没露出来的按钮：有就挂 is-more，右缘渐隐跟着出现 */
  private syncTtsBarOverflow(): void {
    const wrap = this.ttsBarEl;
    const bar = wrap?.querySelector<HTMLElement>('.bzr-ttsbar');
    if (!wrap || !bar) return;
    const more = bar.scrollWidth - bar.scrollLeft - bar.clientWidth > 2;
    wrap.classList.toggle('is-more', more);
  }

  private hideTtsBar(): void {
    this.ttsBarEl?.remove();
    this.ttsBarEl = null;
    if (!this.ttsResumeEl) this.rootEl?.classList.remove('has-ttsbar');
  }

  /* ── 续听浮窗（2026-11-15） ── */

  /**
   * 把「刚才听到哪」写进设置。
   *
   * 只在真的念到过的时候写：刚点开就取消，`ttsHeard` 还是空的，不该留下
   * 一条「上次听到第 1 句」。写在停止那一刻（不是每句），一句一次磁盘写
   * 不值得，掉电丢一句也无所谓。
   */
  private saveTtsResume(): TtsResumePoint | null {
    const bookId = this.bookId;
    if (!bookId || !this.ttsHeard.size) return null;
    const seg = this.ttsSegments[this.ttsIndex];
    if (!seg) return null;
    const point: TtsResumePoint = {
      bookId,
      chapterTitle: this.host.currentChapterTitle?.() ?? '',
      chapterIndex: this.host.currentChapterIndex,
      block: seg.blocks[0] ?? 0,
      at: seg.at,
      len: seg.len,
      text: seg.text,
      index: this.ttsIndex,
      total: this.ttsTotal,
      updatedAt: Date.now(),
    };
    getShellSource()?.setSettings({ ttsResume: point });
    this.ttsResumePageKey = this.host.pageKey;
    return point;
  }

  /**
   * 停下之后给一条「继续听」——三个条件都对才出现：
   * 这本书有记录、记录就是当前这一章、上次没停在这一章最后一句。
   *
   * 整章念完不该弹：那时「上次」就是末尾，点继续只会从头再念一遍。
   *
   * `point` 是刚写进去的那一条：设置层的落盘不保证同步可见，拿返回值更稳。
   */
  private maybeShowTtsResume(point?: TtsResumePoint | null): void {
    if (this.host.isBase) return;
    if (this.closed || this.speaking || this.ttsOpening) return;
    const p = point ?? shellSettings().ttsResume;
    if (!p || p.bookId !== this.bookId) return;
    const chapter = {
      title: this.host.currentChapterTitle?.() ?? '',
      index: this.host.currentChapterIndex,
    };
    if (!sameChapter(p, chapter)) return;
    if (atChapterEnd(p)) return;
    this.showTtsResume(p);
  }

  private showTtsResume(p: TtsResumePoint): void {
    const root = this.rootEl;
    if (!root) return;
    this.hideTtsResume();
    const wrap = el('div', 'bzr-ttsresume-wrap');
    wrap.addEventListener('click', (ev) => this.onTtsResumeClick(ev));
    setHtml(wrap, ttsResumeHtml(p));
    /* 和朗读条同一个底部抬升：刚在那条位置看见过条子，停下来的东西接着出现在
       原地，比在别处再冒一个浮层更容易被认出来 */
    wrap.style.setProperty(
      '--bzr-tts-lift',
      `${ttsBarLift(document.querySelector<HTMLElement>('.status-bar'))}px`,
    );
    root.appendChild(wrap);
    this.ttsResumeEl = wrap;
    /* 进度卡和它们共用底部：用同一个类做让位信号 */
    root.classList.add('has-ttsbar');
  }

  private hideTtsResume(): void {
    this.ttsResumeEl?.remove();
    this.ttsResumeEl = null;
    if (!this.ttsBarEl) this.rootEl?.classList.remove('has-ttsbar');
  }

  private onTtsResumeClick(ev: MouseEvent): void {
    const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-act]');
    if (!target) return;
    ev.preventDefault();
    ev.stopPropagation();
    const act = target.dataset.act;
    if (act === 'ttsresumeclose') {
      this.hideTtsResume();
      return;
    }
    if (act === 'ttsresume') {
      this.hideTtsResume();
      this.resumeTts();
    }
  }

  /**
   * 从记录的那一句接着念。
   *
   * 脚本要按整章重建，位置靠锚点对位；对不上（正文改过 / 章变了）就让
   * speakPage 自己退回这一页第一句——宁可少念一句，不可跳到别处。
   */
  private resumeTts(): void {
    if (this.host.isBase) {
      notify(t('notice.base.unsupported'), 'info', 2200);
      return;
    }
    if (this.speaking || this.ttsOpening) return;
    const p = shellSettings().ttsResume;
    if (!p || p.bookId !== this.bookId) return;
    this.offlineTried.clear();
    this.ttsOpening = true;
    this.ttsPackStale = false;
    const token = ++this.ttsOpenToken;
    this.showTtsBar();
    this.syncToolState();
    const blocks = this.host.currentChapterBlocks?.() ?? [];
    const chapter = {
      title: this.host.currentChapterTitle?.() ?? '',
      index: this.host.currentChapterIndex,
    };
    const anchor = resumeAnchorOf(p, blocks, chapter);
    this.speakPage(token, anchor);
  }

  /**
   * 章末按「下一段」：翻到下一章第一句接着念。
   *
   * 走目录而不是「翻一页」：章末可能停在页中间，翻一页还在本章，会从这一页
   * 第一句重念一遍——用户按的是「跳过」，不该听到重复的内容。
   */
  private async nextChapterSpeech(): Promise<void> {
    if (this.closed) return;
    const toc = this.host.toc?.() ?? [];
    const idx = this.host.currentChapterIndex;
    const next = idx >= 0 ? toc[idx + 1] : undefined;
    if (!next) {
      notify(t('notice.tts.chapterEnd'));
      return;
    }
    this.ttsOpening = true;
    const token = ++this.ttsOpenToken;
    this.haltTts();
    this.showTtsBar();
    this.syncToolState();
    try {
      await this.host.goToChapter(next.label);
    } catch {
      this.stopTts();
      return;
    }
    if (this.closed || token !== this.ttsOpenToken) return;
    this.speakPage(token);
  }

  /* ── 预生成进度卡 ── */

  /**
   * 卡住判定：多久没有新进展就算「可能卡住」。
   *
   * 本地模型单句实测 3–8 秒（长句十几秒），阈值必须大于一次正常的
   * 请求，否则每句话都闪一次警告。90 秒才升级成「建议停止」。
   */
  private static readonly STALL_SEC = 30;
  private static readonly STALL_LONG_SEC = 90;

  /** 开一张进度卡（同一种流程同一时间只该有一张：先收旧的） */
  private showTtsProgress(kind: TtsTaskKind, retry?: () => void): void {
    const root = this.rootEl;
    if (!root) return;
    this.hideTtsProgress();
    this.ttsProgRetry = retry ?? null;
    this.ttsProgState = { kind, stage: 'queue', done: 0, total: 0 };
    this.ttsProgAt = Date.now();
    const wrap = el('div', 'bzr-ttsprog-wrap');
    wrap.addEventListener('click', (ev) => this.onTtsProgressClick(ev));
    root.appendChild(wrap);
    this.ttsProgEl = wrap;
    this.renderTtsProgress(true);
    this.ttsProgTick = window.setInterval(() => this.pollTtsProgress(), 5000);
  }

  private renderTtsProgress(force = false): void {
    const wrap = this.ttsProgEl;
    const state = this.ttsProgState;
    if (!wrap || !state) return;
    /* 逐段刷新很密（缓存命中时一秒几十条）：节流到 200ms，终态直接画 */
    const now = Date.now();
    if (!force && now - this.ttsProgPaintAt < 200) return;
    this.ttsProgPaintAt = now;
    setHtml(wrap, ttsProgressHtml(state));
    for (const slot of wrap.querySelectorAll<HTMLElement>('[data-icon]')) {
      setIcon(slot, slot.dataset.icon ?? '');
    }
  }

  /** 更新进度。段数或阶段变了才算「有进展」，卡住检测以此为准 */
  private paintTtsProgress(patch: Partial<TtsTaskState>): void {
    const before = this.ttsProgState;
    if (!before) return;
    const moved =
      (patch.done ?? before.done) !== before.done || (patch.stage ?? before.stage) !== before.stage;
    this.ttsProgState = { ...before, ...patch, stalled: 0, longStall: false };
    if (moved) this.ttsProgAt = Date.now();
    this.renderTtsProgress();
  }

  /**
   * 收尾：切到终态并画出来。
   *
   * 完成与取消停 8 秒自动收（看一眼就够，不长期挡正文）；失败**不自动收**，
   * 留着让人看清原因、决定要不要重试。
   */
  private finishTtsProgress(
    stage: 'done' | 'cancelled' | 'failed',
    patch: Partial<TtsTaskState> = {},
  ): void {
    const before = this.ttsProgState;
    if (!before) return;
    this.stopTtsProgressTick();
    this.ttsProgState = { ...before, ...patch, stage, stalled: 0, longStall: false };
    this.renderTtsProgress(true);
    if (stage === 'failed') return;
    if (this.ttsProgHideTimer !== null) window.clearTimeout(this.ttsProgHideTimer);
    this.ttsProgHideTimer = window.setTimeout(() => this.hideTtsProgress(), 8000);
  }

  private hideTtsProgress(): void {
    this.stopTtsProgressTick();
    if (this.ttsProgHideTimer !== null) window.clearTimeout(this.ttsProgHideTimer);
    this.ttsProgHideTimer = null;
    this.ttsProgEl?.remove();
    this.ttsProgEl = null;
    this.ttsProgState = null;
    this.ttsProgRetry = null;
  }

  private stopTtsProgressTick(): void {
    if (this.ttsProgTick !== null) window.clearInterval(this.ttsProgTick);
    this.ttsProgTick = null;
  }

  /** 5 秒一跳：一直没进展就在卡片上加提示，有进展就自动恢复 */
  private pollTtsProgress(): void {
    const state = this.ttsProgState;
    if (!state || !this.ttsProgEl) return;
    if (state.stage === 'done' || state.stage === 'cancelled' || state.stage === 'failed') return;
    const stalled = Math.floor((Date.now() - this.ttsProgAt) / 1000);
    if (stalled < ReaderView.STALL_SEC) return;
    this.ttsProgState = {
      ...state,
      stalled,
      longStall: stalled >= ReaderView.STALL_LONG_SEC,
    };
    this.renderTtsProgress(true);
  }

  private onTtsProgressClick(ev: MouseEvent): void {
    const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-act]');
    if (!target) return;
    ev.preventDefault();
    ev.stopPropagation();
    const act = target.dataset.act;
    if (act === 'progclose') {
      this.hideTtsProgress();
      return;
    }
    if (act === 'progretry') {
      const again = this.ttsProgRetry;
      this.hideTtsProgress();
      again?.();
      return;
    }
    if (act === 'progstop') this.stopTtsTask();
  }

  /**
   * 同一时间只允许一个预生成任务：三张流程共用一张卡，两个任务同时跑
   * 会互相改同一份状态（进度数字忽大忽小、阶段闪回）。取消永远放行，
   * 所以这里只在「开始新任务」时挡。
   */
  private ttsTaskBusy(except: TtsTaskKind): boolean {
    const other =
      (this.prefetching && except !== 'chapter') ||
      (this.prefetchingBook && except !== 'book') ||
      (this.exportingChapter && except !== 'export');
    if (other) notify(t('notice.tts.busyTask'));
    return other;
  }

  /**
   * 卡片上的「停止」：放下这个任务的开关，循环在下一段边界收手。
   *
   * 卡片立刻切「已取消」是刻意的：当前这一句可能还要合 8 秒，等它
   * 回来再改状态，用户会以为按了没反应。循环随后退出时会再写一次
   * 终态，重复写是幂等的。
   */
  private stopTtsTask(): void {
    const kind = this.ttsProgState?.kind;
    /* 先换号再放开关：循环在下一个边界看到号变了就收手，它的 finally
       也不会再把新任务的状态关掉 */
    if (kind === 'chapter') {
      this.prefetchToken += 1;
      this.prefetching = false;
    } else if (kind === 'book') {
      this.prefetchBookToken += 1;
      this.prefetchingBook = false;
    } else if (kind === 'export') {
      this.exportToken += 1;
      this.exportingChapter = false;
    }
    this.finishTtsProgress('cancelled');
  }

  /**
   * 把「正在念的这一句」框出来（2026-11-14）。
   *
   * 用宿主上的绝对定位 div，不用 foliate 的 overlayer：分栏模式下后者的
   * 坐标系跟宿主对不上，框会画到侧栏外侧。矩形由引擎统一换算成宿主坐标。
   */
  /**
   * 把「正在念的这一句」高亮出来（2026-11-14 换的做法）。
   *
   * 不再算矩形、不再在宿主里画 div：拿到这一句的 Range 就注册进**书页
   * 文档自己的** CSS Custom Highlight，排版、翻页、缩放、双栏、竖排全交给
   * 浏览器。以前那条链要把 rect 乘 scale、减 span.x0、加 viewBox.left，
   * 翻页时任何一环没跟上就整体偏——真机表现正是「离线朗读的高亮偏几个字，
   * 实时朗读不偏」。
   *
   * 老内核没有这个 API 时退回 foliate 的覆盖层（仍在 iframe 内画 SVG）。
   */
  private paintSpeech(seg: ScriptSegment, chapter: boolean): void {
    this.clearSpeechMark();
    const anchor = { block: seg.blocks[0] ?? -1, at: seg.at, len: seg.len };
    if (anchor.block < 0) return;
    const range = chapter
      ? (this.host.speechRangeChapter?.(anchor) ?? null)
      : (this.host.speechRange?.(anchor) ?? null);
    if (!range) return;
    const doc = range.startContainer.ownerDocument;
    if (doc) {
      this.speechDoc = doc;
      if (applySpeechHighlight(doc, range)) {
        this.speechShown = true;
        return;
      }
    }
    /* 兜底：覆盖层也是按 Range 画的，只是要在翻页后 redraw */
    this.speechShown = chapter
      ? Boolean(this.host.drawSpeechOverlay?.(anchor, true) ?? false)
      : Boolean(this.host.drawSpeechOverlay?.(anchor) ?? false);
  }

  private clearSpeechMark(): void {
    if (this.speechDoc) clearSpeechHighlight(this.speechDoc);
    this.speechDoc = null;
    this.speechShown = false;
    /* 兜底那条路画的是覆盖层图形，一并不收会留在页上 */
    this.host.clearSpeechMark?.();
  }

  private onTtsBarClick(ev: MouseEvent): void {
    const target = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-act]');
    if (!target) return;
    /* 条子浮在正文上：不拦住会一路冒到翻页那一层 */
    ev.preventDefault();
    ev.stopPropagation();
    const act = target.dataset.act;
    /* 准备中还没有播放器：这时主按钮 / 停止都只做一件事——取消 */
    if (this.ttsOpening && (act === 'ttstoggle' || act === 'ttsstop')) {
      this.stopTts();
      return;
    }
    const p = this.ttsCtl;
    if (!p) return;
    if (act === 'ttstoggle') {
      /* 转圈时这颗按钮就是「别等了」：停止比一个点不动的暂停更符合直觉 */
      if (p.stateName === 'loading') this.stopTts();
      else if (p.stateName === 'paused') p.resume();
      else p.pause();
      this.renderTtsBar();
    } else if (act === 'ttsstop') {
      this.stopTts();
    } else if (act === 'ttsnext') {
      /* 章末那颗不是死按钮：接到下一章第一句（2026-11-15 用户要求）。
         听书的人不知道脚本边界在哪，按了没反应第一反应是「坏了」。
         用视图自己记的 ttsIndex：两种播放器对「第几句」的取法不一样。 */
      if (p.total > 0 && this.ttsIndex >= p.total - 1) void this.nextChapterSpeech();
      else p.next();
    } else if (act === 'ttsprev') {
      p.prev();
    } else if (act === 'ttsvoices') {
      /* 音色（2026-11-14 二轮）：开选择弹窗，列表按当前地址与模型拉 */
      dispatchAction('ttsvoices', target);
    } else if (act === 'ttsprefetch') {
      void this.prefetchChapter();
    } else if (act === 'ttsexport') {
      void this.exportSpeech();
    } else if (act === 'ttstune') {
      /* 不再弹右上角面板：直接去设置页的朗读组 */
      dispatchAction('ttstune', this.rootEl ?? document.body);
    }
  }

  /**
   * 起播前的统一体检：地址填了、本地服务也真活着。
   *
   * `ttsEngineReady` 只看「地址填了没」，服务没起来它照样说准备好了；真点
   * 下去就是进度卡闪一下 0%、再报连不上（真机 2026-11-14 截图）。所以本地
   * 多一步探活，把话说在起播之前。
   *
   * 云端不探活：有 key 就试，真出错时错误码说得比探活准（余额、限流、
   * 模型名不对，逐个都有自己的话）。探活失败只说「连不上」——服务没启动、
   * 端口写错、防火墙拦了，用户能做的都是同一件事。
   */
  private async ttsStartable(route: TtsRoute): Promise<boolean> {
    if (!ttsEngineReady(route)) {
      notify(
        t(
          route.engine === 'local'
            ? 'notice.tts.noLocal'
            : route.engine === 'online'
              ? 'notice.tts.noOnline'
              : 'notice.tts.noKey',
        ),
      );
      return false;
    }
    if (route.engine !== 'local') return true;
    if (await localServiceAlive({ baseUrl: route.local.url, request: this.localRequest() })) return true;
    notify(t('notice.tts.localDown'));
    return false;
  }

  /**
   * 当前该用哪把嗓子。
   *
   * 在线 · 官方：只有 stella / tide 两把，空值兜底成老默认 stella；
   * 在线 · 兼容：用户从服务列表里选的那个名字（空 = 服务默认）；
   * 本地：服务里那个名字；系统语音不走音色。
   *
   * 2026-11-14 分开存（`ttsVoiceOnline`）：在线换成别家之后，
   * 原来的 stella / tide 没有意义，不能再拿旧值去请求。
   */
  private ttsVoice(route: TtsRoute = this.ttsRoute()): string {
    return ttsVoiceFor(route, this.prefs);
  }

  /**
   * 错误码 → 人话。
   *
   * 朗读失败的通知和预生成进度卡上的失败原因共用这一处：两边各写一套
   * 迟早会走出「提示里说密钥不对、卡片里说未知错误」这种自相矛盾。
   */
  private ttsErrorKey(code: TtsErrorCode | 'audio' | undefined): MsgKey {
    const map: Partial<Record<TtsErrorCode | 'audio', MsgKey>> = {
      unauthorized: 'notice.tts.noKey',
      rejected: 'notice.tts.rejected',
      config: 'notice.tts.config',
      rate: 'notice.tts.rate',
      busy: 'notice.tts.busy',
      network: 'notice.tts.network',
    };
    const key: MsgKey = (code && map[code]) || 'notice.tts.failed';
    /* 本地服务的「连不上」几乎总是「服务没启动」，和云端断网不是一回事 */
    if (code === 'network' && this.prefs.ttsEngine === 'local') return 'notice.tts.networkLocal';
    return key;
  }

  /**
   * 当前引擎实际产出的音频格式。
   *
   * DeepSeek 只会给 wav，本地服务看设置；离线包的文件名与时长算法都按它
   * 决定，所以只在这里推一次，别各处再抄一份 if。
   */
  private ttsFormat(route: TtsRoute = this.ttsRoute()): string {
    const mime = ttsMimeOf(route);
    return mime === 'audio/wav' ? 'wav' : mime === 'audio/ogg' ? 'ogg' : 'mp3';
  }

  /** 预生成前的确认：字数是估的，读出来多久也一并算给人看 */
  private async askPrefetch(
    chars: number,
    someChars: number,
    free = false,
    segments = 0,
  ): Promise<'all' | 'some' | null> {
    const minutes = segments > 0 ? Math.max(1, Math.round((segments * 5) / 60)) : 0;
    const stats: ConfirmStat[] = [{ value: String(chars), label: t('notice.tts.statChars') }];
    if (segments > 0) stats.push({ value: String(segments), label: t('notice.tts.statSegments') });
    if (minutes > 0) stats.push({ value: String(minutes), label: t('notice.tts.statMinutes') });
    const pick = await askConfirm({
      kicker: t('notice.tts.kicker'),
      title: t('notice.tts.confirmTitle'),
      lead: t(free ? 'notice.tts.confirmPrefetchFree' : 'notice.tts.confirmPrefetch', {
        chars: String(chars),
      }),
      width: 520,
      stats,
      notes: [t(free ? 'notice.tts.confirmFeeFree' : 'notice.tts.confirmFee'), t('notice.tts.confirmNote')],
      actions: [
        { role: 'cancel', label: t('notice.tts.confirmCancel') },
        { role: 'some', label: t('notice.tts.confirmSome', { some: String(someChars) }), kind: 'ghost' },
        { role: 'all', label: t('notice.tts.confirmAll'), kind: 'primary' },
      ],
    });
    return pick === 'all' || pick === 'some' ? pick : null;
  }

  /**
   * 预生成整章音频（2026-11-13）。
   *
   * 逐段合成写缓存，翻页时直接命中，不再等 2–6 秒。代价是这一章的费用
   * 一次付清——超过 5 元先问一句，别让一次误点烧掉一整本书的钱。
   * 问的时候给「只做接下来 20 句」：一章两三万字，整章要好几块。
   * 再点一次按钮 = 取消（当前这段合完就停）。
   */
  /**
   * 这一章的脚本段里已经备好几段（缓存就是进度）。
   *
   * 只读一次元数据键表，不逐段查音频：两百段就是两百次事务，手机上足够
   * 让按钮点下去先卡一下。算不出来（没开缓存 / IndexedDB 不可用）就当 0，
   * 退回「从头备」——统计失败不该拦住预生成。
   */
  private async countCachedSegments(
    route: TtsRoute,
    voice: string,
    segments: readonly ScriptSegment[],
  ): Promise<number> {
    if (!(this.prefs.ttsCacheMB > 0) || !segments.length) return 0;
    try {
      const tag = ttsCacheTag(route, voice);
      const keys = await new TtsCache().keysWithPrefix(cachePrefix(this.bookId, tag));
      return cachedSegmentCount(
        keys,
        (text) => cacheKey(this.bookId, tag, text),
        segments.map((s) => s.text),
      );
    } catch {
      return 0;
    }
  }

  /** 「已备好一部分」的窗：继续 / 全部重做 / 取消 */
  private async askResume(
    cached: number,
    left: number,
    free: boolean,
    chars = 0,
  ): Promise<'continue' | 'rebuild' | null> {
    const total = cached + left;
    const restChars = total > 0 ? Math.round((chars * left) / total) : 0;
    const pick = await askConfirm({
      kicker: t('tts.prefetch.kicker'),
      title: t('tts.prefetch.resumeTitle'),
      lead: t(free ? 'tts.prefetch.resumeBodyFree' : 'tts.prefetch.resumeBody', {
        cached: String(cached),
        left: String(left),
      }),
      width: 520,
      progress: {
        ratio: total > 0 ? cached / total : 0,
        label: t('tts.prefetch.progress', {
          cached: String(cached),
          total: String(total),
          left: String(left),
        }),
      },
      options: [
        {
          title: t('tts.prefetch.optionContinue'),
          desc: t(free ? 'tts.prefetch.continueDescFree' : 'tts.prefetch.continueDesc', {
            left: String(left),
            chars: String(restChars),
          }),
          mark: restChars > 0 ? t('tts.prefetch.optionNoFee', { chars: String(restChars) }) : '',
          active: true,
        },
        {
          title: t('tts.prefetch.optionRebuild'),
          desc: t('tts.prefetch.rebuildDesc', { chars: String(chars) }),
          mark: chars > 0 ? t('tts.prefetch.optionFee', { chars: String(chars) }) : '',
        },
      ],
      actions: [
        { role: 'cancel', label: t('notice.tts.confirmCancel') },
        { role: 'rebuild', label: t('tts.prefetch.rebuild'), kind: 'ghost' },
        { role: 'continue', label: t('tts.prefetch.resumeGo', { left: String(left) }), kind: 'primary' },
      ],
    });
    return pick === 'continue' || pick === 'rebuild' ? pick : null;
  }

  private async prefetchChapter(confirmRebuild = true): Promise<void> {
    /* PDF 没有「章」结构，按章预生成拿不到脚本；朗读条上那颗已收起，
       这里再守一道，免得命令 / 快捷键绕过来还先弹一次收费确认。 */
    if (this.host.isPdf) {
      notify(t('notice.pdf.ttsNoChapter'), 'info');
      return;
    }
    if (this.prefetching) {
      this.prefetchToken += 1;
      this.prefetching = false;
      /* 朗读条上那颗按钮也是开关：按第二下同样要立刻给出「已取消」 */
      this.finishTtsProgress('cancelled');
      return;
    }
    /* 取消永远放行，只有「开始备好一整章」要高级版（2026-11-14 分级）。 */
    if (!requireCap('tts')) return;
    if (this.ttsTaskBusy('chapter')) return;
    const route = this.ttsRoute();
    if (!(await this.ttsStartable(route))) {
      this.stopTts();
      return;
    }
    let segments = buildScript(this.host.currentChapterBlocks?.() ?? []);
    if (!segments.length) {
      if (this.host.isPdf) notify(t('notice.pdf.ocrFirstForTts'));
      else notify(t('notice.tts.noText'));
      this.stopTts();
      return;
    }
    /* 续跑（2026-11-15 用户要求）：先数一数这章已经备好几段，再决定弹哪个窗。
       中断、关插件、换设备都会让缓存里留下的进度不一样，所以「继续」和
       「全部重做」必须让用户自己选——以前只有「有整章音频」时才问重备，
       跑到一半停下的那种直接从头重跑，看起来像进度全丢了。 */
    const free = isFreeEngine(route.engine);
    const voice = this.ttsVoice(route);
    let regen = false;
    /** 续跑窗已经把「继续 / 重做」和费用差异讲过，不要再叠第二个收费确认 */
    let costTold = false;
    const chars = segments.reduce((n, s) => n + billedChars(s.text), 0);
    if (confirmRebuild) {
      const cached = await this.countCachedSegments(route, voice, segments);
      if (this.closed) return;
      const plan = prefetchPlan(cached, segments.length);
      if (plan.mode === 'rebuild') {
        /* 整章都有：再点一次是「重备」。以前缓存全命中时一秒闪过、一个
           提示都没有，用户以为按钮坏了（2026-11-14）。确认了才逐句重跑。
           重备是整章重新计费，下面那道收费确认照样要过。 */
        const again = await this.askModalText(
          t('tts.pack.againTitle'),
          t('tts.pack.againBody'),
          t('tts.pack.againOk'),
        );
        if (!again || this.closed) return;
        regen = true;
      } else if (plan.mode === 'resume') {
        const picked = await this.askResume(plan.cached, plan.left, free, chars);
        if (!picked || this.closed) return;
        regen = picked === 'rebuild';
        costTold = true;
      }
    }
    /* 收费引擎**一律先问**（2026-11-14 用户要求）：在线按字计费，点一下
       可能就是几十块，别让人点完才发现。文案不写死金额——官方价格会变。
       本地免费，但整章要跑几分钟，超过 2 万字也值得先问一句。
       已经有进度的那种问过「继续 / 重做」了，不再叠第二个窗。 */
    if (!costTold && (!free || chars >= 20000)) {
      const someChars = segments.slice(0, 20).reduce((n, s) => n + s.text.length, 0);
      const picked = await this.askPrefetch(chars, someChars, free, segments.length);
      if (!picked) return;
      if (picked === 'some') segments = segments.slice(0, 20);
    }
    const task = ++this.prefetchToken;
    this.prefetching = true;
    /* 进度卡取代原来那条 4 秒通知：这一章要跑几分钟，通知连百分比都给不了 */
    this.showTtsProgress('chapter', () => void this.prefetchChapter());
    this.paintTtsProgress({ stage: 'synth', done: 0, total: segments.length });
    /* 用户点的是「朗读」、被请来先备音频：备完就该自己开口，别再让他点第二次。
       但这一轮要是已经被停了（甚至又开了新的一轮），这里一个字都不能动 */
    const afterTick = (): void => {
      if (task !== this.prefetchToken) return;
      if (!this.closed && !this.speaking) this.speakPage();
    };
    const cacheMB = this.prefs.ttsCacheMB;
    const cache = cacheMB > 0 ? new TtsCache() : null;
    /* voice 上面已经取过（续跑要按同一把嗓子数缓存键） */
    const tag = ttsCacheTag(route, voice);
    const total = segments.length;
    /** 处理过的段数（含跳过的）：进度条按它走，才会真的到 100% */
    let seen = 0;
    let spentChars = 0;
    let skipped = 0;
    /* 攒齐这一章的每段音频：预生成本来就一段不落，顺手就能拼成离线包，
       不用再合成一遍 */
    const parts: ArrayBuffer[] = [];
    const okTexts: string[] = [];
    try {
      for (const seg of segments) {
        if (this.closed) {
          this.hideTtsProgress();
          return;
        }
        /* 卡片上的「停止」已经把终态画出来了，这里只管退出 */
        if (task !== this.prefetchToken) return;
        const key = cacheKey(this.bookId, tag, seg.text);
        /* 重备时不读缓存：否则「重新生成」跟第一次一样秒完，用户白点 */
        let buf = cache && !regen ? await cache.get(key) : null;
        if (!buf) {
          try {
            buf = (await synthesizeFor(route, seg.text, voice, undefined, { request: this.localRequest() }))
              .buf;
          } catch (e) {
            /* 这一句念不出来（审核拒 / 本地模型没吐音频）：跳过它，别让
               整章预生成停在这里。时间轴里会缺这一句，播放时高亮跳过。 */
            const code = (e as { code?: string }).code;
            if (code === 'rejected' || code === 'http') {
              skipped += 1;
              seen += 1;
              this.paintTtsProgress({ done: seen, total });
              continue;
            }
            throw e;
          }
          if (cache) await cache.put(key, buf, cacheMB * 1024 * 1024);
          if (!free) spentChars += billedChars(seg.text);
        }
        parts.push(buf);
        okTexts.push(seg.text);
        seen++;
        this.paintTtsProgress({ done: seen, total });
      }
      if (skipped) notify(t('notice.tts.exportSkipped', { n: String(skipped) }), 'info', 6000);
      /* 只拼「每句都有音频」的那一版：texts 与 parts 一一对应，时间轴才对得上 */
      if (this.prefs.ttsOfflineSave && parts.length) {
        this.paintTtsProgress({ stage: 'pack', done: seen, total });
        try {
          const saved = await this.saveOfflineChapter({
            title: this.host.currentChapterTitle?.() || this.host.pageKey || 'chapter',
            texts: okTexts,
            parts,
            format: this.ttsFormat(route),
          });
          /* 停止可能就发生在写包这几百毫秒里：停了就别再改清单、别接着开念 */
          if (task !== this.prefetchToken) return;
          if (saved) notify(t('notice.tts.offlineSaved', { name: saved.file }));
        } catch {
          /* 存包失败不影响「已经合成好、缓存命中」，只说一句 */
          notify(t('notice.tts.offlineFailed'));
        }
      }
      if (task !== this.prefetchToken) return;
      this.finishTtsProgress('done', { done: seen, total });
      afterTick();
    } catch (e) {
      if (task !== this.prefetchToken) return;
      this.finishTtsProgress('failed', {
        reason: t(this.ttsErrorKey((e as { code?: TtsErrorCode }).code)),
      });
    } finally {
      /* 只关自己那一轮的开关：停完立刻再点开始，旧循环收尾不能把新任务关掉 */
      if (task === this.prefetchToken) this.prefetching = false;
      if (spentChars) this.addTtsSpend(spentChars, estimateCost(spentChars));
    }
  }

  /**
   * 逐段合成（缓存优先），返回**每一段的字节**、对应文本与格式，先不拼。
   *
   * 拆成「拿到每段」而不是「拿到一个文件」，是因为离线包需要逐段算时长
   * 才能写出时间轴；而导出当前页只要一个整文件。两边共用这一段合成逻辑，
   * 拼装各做各的。
   *
   * 单句合成失败就**跳过这一句**，不中断整章：本地模型偶尔对某些文本吐不出
   * 音频（CosyVoice 的 `no audio produced`），云端也会偶发 5xx。跳过的句子
   * 不进 texts/parts，时间轴里自然没有它，播放时 `alignMarks` 会给它 -1，
   * 高亮跳过它继续——比整章白跑一遍好得多。
   */
  private async renderParts(
    route: TtsRoute,
    segments: readonly ScriptSegment[],
    onProgress?: (done: number, total: number) => void,
    /** 返回 true 就收手（进度卡上的「停止」）：在段边界检查，不打断在途请求 */
    cancelled?: () => boolean,
  ): Promise<{ parts: ArrayBuffer[]; texts: string[]; format: string; skipped: number } | null> {
    const cacheMB = this.prefs.ttsCacheMB;
    const cache = cacheMB > 0 ? new TtsCache() : null;
    const voice = this.ttsVoice(route);
    const tag = ttsCacheTag(route, voice);
    const free = isFreeEngine(route.engine);
    const parts: ArrayBuffer[] = [];
    const texts: string[] = [];
    let spent = 0;
    let skipped = 0;
    for (let i = 0; i < segments.length; i++) {
      if (cancelled?.()) break;
      const seg = segments[i];
      const key = cacheKey(this.bookId, tag, seg.text);
      let buf = cache ? await cache.get(key) : null;
      if (!buf) {
        try {
          buf = (await synthesizeFor(route, seg.text, voice, undefined, { request: this.localRequest() })).buf;
        } catch (e) {
          /* 只有「这一句念不出来」才跳过；配置错 / 断网这类会让后面全错的，
             继续抛，让调用方说清楚 */
          const code = (e as { code?: string }).code;
          if (code !== 'http' && code !== 'rejected') throw e;
          console.warn('[bzr-tts] sentence skipped', code, seg.text.slice(0, 40), e);
          skipped += 1;
          onProgress?.(i + 1, segments.length);
          continue;
        }
        if (cache) await cache.put(key, buf, cacheMB * 1024 * 1024);
        if (!free) spent += billedChars(seg.text);
      }
      parts.push(buf);
      texts.push(seg.text);
      onProgress?.(i + 1, segments.length);
    }
    if (spent) this.addTtsSpend(spent, estimateCost(spent));
    const mime = ttsMimeOf(route);
    const format = mime === 'audio/wav' ? 'wav' : mime === 'audio/ogg' ? 'ogg' : 'mp3';
    return parts.length ? { parts, texts, format, skipped } : null;
  }

  /** 逐段合成 → 拼成一个文件。导出当前页用。 */
  private async renderAudio(
    route: TtsRoute,
    segments: readonly ScriptSegment[],
  ): Promise<{ data: ArrayBuffer; ext: string } | null> {
    const got = await this.renderParts(route, segments);
    if (!got) return null;
    if (got.format === 'wav') {
      const wav = concatWav(got.parts);
      return wav ? { data: wav, ext: 'wav' } : null;
    }
    if (got.format === 'mp3') {
      const mp3 = concatMp3(got.parts);
      return mp3 ? { data: mp3, ext: 'mp3' } : null;
    }
    return null;
  }

  /* ── 离线听书包 ── */

  /** 当前这本书的离线包（打开书时扫一次，导出后刷新） */
  private offlinePack: { title: string; book: OfflineBook } | null = null;
  /** 正在用离线包播的播放器 */
  private offlinePlayer: OfflinePlayer | null = null;
  /** 离线包里与播放器对应的一章 */
  private offlineChapter: OfflineChapter | null = null;
  /** 离线播放用的整章脚本：翻页后要按它重画当前句的高亮 */
  private offlineSegments: ScriptSegment[] | null = null;
  /** 本次朗读里「自动接下一章」已经试过的章名：防目录对不上时来回打转 */
  private readonly offlineTried = new Set<string>();

  private packFS(): ReturnType<typeof vaultPackFS> {
    return vaultPackFS(this.api.app);
  }

  /** 这本书在库里的目录名：与正文完全解耦，用户可以直接拷走 */
  private packTitle(): string {
    return this.book?.meta.title || this.bookId || 'book';
  }

  /**
   * 扫一遍离线包。打开书、导出之后各调一次。
   *
   * 只读清单，不读音频：一本几十 MB 的 mp3 不该在打开书的时候就读进内存。
   */
  private async refreshOfflinePack(): Promise<void> {
    try {
      const hit = await findPack(this.packFS(), { title: this.packTitle(), bookId: this.bookId });
      this.offlinePack = hit ? { title: hit.ref.title, book: hit.book } : null;
    } catch {
      this.offlinePack = null;
    }
  }

  /**
   * 当前这本书已有几章离线音频（浮层显示用）。
   *
   * 返回 null 表示「没有包」；空包（0 章）也当没有。
   */
  offlineAudioInfo(): { chapters: number; mb: number } | null {
    const pack = this.offlinePack;
    if (!pack?.book.chapters.length) return null;
    return {
      chapters: pack.book.chapters.length,
      /* 一章常常不到 1 MB：取整会显示成 0 */
      mb: Math.max(0.1, Math.round((packBytes(pack.book) / 1048576) * 10) / 10),
    };
  }

  /** 用户刚把包目录拷进库：重扫一次并说一句结果（浮层按钮用） */
  reloadOfflineAudio(): void {
    void this.refreshOfflinePack().then(() => {
      if (this.closed) return;
      const info = this.offlineAudioInfo();
      if (info) notify(t('notice.tts.offlinePackFound', { chapters: String(info.chapters) }));
      else notify(t('notice.tts.offlineNoPack'));
    });
  }



  /**
   * 删掉这本书的离线音频（只删 `bz-reader/offline/<书名>/`）。
   *
   * 删之前先停朗读：音频文件正被 <audio> 读着的话，删完那一句会立刻报错。
   */
  async deleteOfflineAudio(): Promise<void> {
    const pack = this.offlinePack;
    if (!pack) {
      notify(t('notice.tts.offlineNoPack'));
      return;
    }
    this.stopTts();
    try {
      await deletePack(this.packFS(), pack.title);
      this.offlinePack = null;
      notify(t('notice.tts.offlineDeleted'));
    } catch {
      notify(t('notice.tts.offlineFailed'));
    }
  }

  /**
   * 离线整章播放时，把当前句所在的页翻到眼前（2026-11-14）。
   *
   * 在线朗读是一页一页念的，翻页由「念完这页」触发；离线包是整章连着放，
   * 音频不会等人——念到下一屏时如果页面还停着，用户就只听声看不着字。
   *
   * 顺序是「先翻、再画」：这句不在眼前就先让分页器滚过去（`revealAnchor`
   * → `scrollToAnchor(range)`），落定之后再注册高亮。高亮挂在 Range 上跟
   * 文字走，翻完再画一定落在新页；反过来是先按旧页画一帧再纠正。
   *
   * 判「在不在眼前」只看 iframe 视口（`speechInView`）：分栏模式下
   * `getClientRects()` 就是当前栏的视口坐标，屏外那一栏是负数或大于宽度。
   * 以前把矩形搬回宿主跟阅读区比，四个换算量串成一条链，翻一页偏一次。
   */
  private async followSpeech(seg: ScriptSegment, chapter: boolean): Promise<void> {
    if (this.closed) return;
    /* 翻页 + 等落位是异步的：这中间用户可能已经停止（甚至换了书）。
       回来不复检的话，会替一次已经结束的朗读把高亮画回去、再跳一次页。 */
    const run = this.ttsRun;
    const anchor = { block: seg.blocks[0] ?? -1, at: seg.at, len: seg.len };
    if (anchor.block < 0) return;
    const follow = this.prefs.ttsFollow;
    /* 读者刚自己翻过页：八成是在往回看或查别处，8 秒内别把他拽回来 */
    const yielded = this.ttsManualTurnAt > 0 && Date.now() - this.ttsManualTurnAt < 8000;
    if (follow && !yielded && !(this.host.speechInView?.(anchor, chapter) ?? false)) {
      this.ttsRevealing = true;
      const moved = (await this.host.revealAnchor?.(anchor, chapter)) ?? false;
      this.ttsRevealing = false;
      /* 翻页是异步落定的：等一帧再画，拿到的才是新页 */
      if (moved) await new Promise((r) => window.setTimeout(r, 100));
      if (this.closed || run !== this.ttsRun || !this.speaking) return;
    }
    this.paintSpeech(seg, chapter);
  }

  /** 把一章写进离线包（音频 + 更新清单），返回写好的章或 null */
  private async saveOfflineChapter(
    source: ChapterSource,
    chapterOrder: readonly string[] = [],
  ): Promise<OfflineChapter | null> {
    const built = buildChapter(source);
    if (!built) return null;
    const fs = this.packFS();
    const title = this.packTitle();
    /* 每次都重读清单再合并：导出本章与整本预生成可能同时在跑，
       内存里那份可能已经旧了。
       **清单坏了不能当没有**：直接收编成空清单会把前面各章的记录清零，
       磁盘上的 mp3 从此没人认领。坏清单交给上层提示重导这一章。 */
    const found = await readManifestState(fs, title);
    if (found.state === 'broken') throw new Error('offline manifest is broken');
    const existing =
      (found.state === 'ok' ? found.book : null) ??
      emptyBook({
        title,
        bookId: this.bookId,
        engine: source.format,
        voice: this.ttsVoice(),
        format: source.format,
      });
    const upserted = upsertChapter(existing, built.chapter);
    /* 有章序就按书里的顺序重排；单章导出手上没有全书的章名，就追加 */
    const merged = chapterOrder.length ? reorderChapters(upserted, chapterOrder) : upserted;
    await writeChapter(fs, title, built.chapter, built.data);
    await writeManifest(fs, merged);
    this.offlinePack = { title, book: merged };
    return built.chapter;
  }


  /** 通用确认弹窗（Obsidian 原生样式，和书库一致） */
  private async askModalText(title: string, body: string, okText: string): Promise<boolean> {
    const pick = await askConfirm({
      title,
      lead: body,
      width: 480,
      actions: [
        { role: 'cancel', label: t('notice.tts.confirmCancel') },
        { role: 'ok', label: okText, kind: 'primary' },
      ],
    });
    return pick === 'ok';
  }

  /** 整本预生成是否在跑（浮层按钮据此换成「停止」） */
  get prefetchingBookActive(): boolean {
    return this.prefetchingBook;
  }

  /**
   * 整本预生成（2026-11-14，增强项）。
   *
   * 只对本地引擎开放：云端按字数计费，整本一笔就是几十块，不该被一个按钮
   * 误触。本地免费，跑多久都只是时间。
   *
   * 不存「做到哪了」的游标——缓存就是游标：下次再点，命中的段秒过，
   * 关掉插件重开也一样。这比维护一份会被写坏的进度文件可靠。
   */
  async prefetchBook(): Promise<void> {
    /* PDF 没有章列表，整本预生成同样拿不到脚本 */
    if (this.host.isPdf) {
      notify(t('notice.pdf.ttsNoChapter'), 'info');
      return;
    }
    if (this.prefetchingBook) {
      this.prefetchBookToken += 1;
      this.prefetchingBook = false;
      /* 卡片立刻切「已取消」：否则要等当前这句合完（本地好几秒）才变，
         用户以为按了没反应 */
      this.finishTtsProgress('cancelled');
      return;
    }
    /* 整本预生成（2026-11-14）：与整章分开挂门，弹层才能高亮对那一行
       ——用户点的是「整本」，被指到「整章」会以为点错了。取消永远放行。 */
    if (!requireCap('ttsBook')) return;
    if (this.ttsTaskBusy('book')) return;
    const route = this.ttsRoute();
    if (route.engine !== 'local') {
      notify(t('notice.tts.bookLocalOnly'));
      return;
    }
    if (!(await this.ttsStartable(route))) return;

    /* 阶段一「排队」：读全书正文 + 等确认，两个都可能耗几秒到几十秒 */
    this.showTtsProgress('book', () => void this.prefetchBook());
    let chapters: Array<{ title: string; text: string }> = [];
    try {
      chapters = await this.exportChapters();
    } catch {
      this.finishTtsProgress('failed', { reason: t('notice.tts.failed') });
      return;
    }
    const scripts = chapters.map((c) => buildScript([{ tag: 'p', text: c.text }])).filter((s) => s.length);
    if (!scripts.length) {
      this.hideTtsProgress();
      notify(t('notice.tts.noText'));
      return;
    }

    const total = scripts.reduce((n, s) => n + s.length, 0);
    const chars = scripts.reduce((n, s) => n + s.reduce((m, x) => m + billedChars(x.text), 0), 0);
    const ok = await this.askModalText(
      t('notice.tts.confirmBookTitle'),
      t('notice.tts.confirmBook', { chapters: String(scripts.length), chars: String(chars) }),
      t('tts.tune.prefetchBook'),
    );
    if (!ok) {
      this.hideTtsProgress();
      return;
    }

    const task = ++this.prefetchBookToken;
    this.prefetchingBook = true;
    const cacheMB = this.prefs.ttsCacheMB;
    const cache = cacheMB > 0 ? new TtsCache() : null;
    const voice = this.ttsVoice(route);
    const tag = ttsCacheTag(route, voice);
    /** 处理过的段数（含跳过的）：进度条按它走 */
    let seen = 0;
    const paint = (ci: number): void => {
      this.paintTtsProgress({
        stage: 'synth',
        done: seen,
        total,
        chapter: ci + 1,
        chapters: scripts.length,
      });
    };
    paint(0);
    const order = chapters.map((c) => c.title);
    let savedChapters = 0;
    let totalSkipped = 0;
    try {
      for (let ci = 0; ci < scripts.length; ci++) {
        if (this.closed) {
          this.hideTtsProgress();
          return;
        }
        /* 「停止」已经把终态画好了，这里只管退出 */
        if (task !== this.prefetchBookToken) return;
        paint(ci);
        /* 一章的每段音频攒在这里：合成完立刻拼成这一章的离线包，
           中途停下来也已经攒下前面几章 */
        const parts: ArrayBuffer[] = [];
        const okTexts: string[] = [];
        let skipped = 0;
        for (const seg of scripts[ci]) {
          if (task !== this.prefetchBookToken || this.closed) break;
          const key = cacheKey(this.bookId, tag, seg.text);
          let buf = cache ? await cache.get(key) : null;
          if (!buf) {
            try {
              buf = (await synthesizeFor(route, seg.text, voice, undefined, { request: this.localRequest() })).buf;
            } catch (e) {
              /* 这一句念不出来（审核拒 / 本地模型没吐音频）：跳过它，
                 时间轴里没有它，播放时高亮跳过；别让整本停下 */
              const code = (e as { code?: string }).code;
              if (code === 'rejected' || code === 'http') {
                skipped += 1;
                seen += 1;
                paint(ci);
                continue;
              }
              throw e;
            }
            if (cache) await cache.put(key, buf, cacheMB * 1024 * 1024);
          }
          parts.push(buf);
          okTexts.push(seg.text);
          seen++;
          /* 缓存命中的段几乎是瞬时的：每段都画，节流交给 paint 那一层 */
          paint(ci);
        }
        if (this.closed) {
          this.hideTtsProgress();
          return;
        }
        if (task !== this.prefetchBookToken) return;
        if (skipped) totalSkipped += skipped;
        if (this.prefs.ttsOfflineSave && parts.length) {
          /* 收尾：这一章的包在拼、在写，没有段数进度，但要说清在干什么 */
          this.paintTtsProgress({
            stage: 'pack',
            done: seen,
            total,
            chapter: ci + 1,
            chapters: scripts.length,
            packed: savedChapters,
          });
          try {
            const saved = await this.saveOfflineChapter(
              {
                title: chapters[ci].title,
                texts: okTexts,
                parts,
                format: this.ttsFormat(route),
              },
              order,
            );
            if (saved) savedChapters += 1;
          } catch {
            /* 存包失败不该让整本预生成停下：音频已经进了缓存，重听仍然命中 */
          }
        }
      }
      if (task !== this.prefetchBookToken) return;
      if (totalSkipped) notify(t('notice.tts.exportSkipped', { n: String(totalSkipped) }), 'info', 8000);
      this.finishTtsProgress('done', {
        done: seen,
        total,
        chapter: scripts.length,
        chapters: scripts.length,
        packed: savedChapters,
      });
    } catch (e) {
      if (task !== this.prefetchBookToken) return;
      this.finishTtsProgress('failed', {
        reason: t(this.ttsErrorKey((e as { code?: TtsErrorCode }).code)),
      });
    } finally {
      if (task === this.prefetchBookToken) this.prefetchingBook = false;
    }
  }

  /**
   * 导出当前页音频（2026-11-13）：逐段合成（缓存优先）→ 拼成一个文件 →
   * 写进 `bz-reader/audio/`。不写库根、不覆盖同名旧文件。
   */
  private async exportSpeech(): Promise<void> {
    /* 同 prefetchChapter：PDF 只有当前页，没有可导出的「整章」脚本 */
    if (this.host.isPdf) {
      notify(t('notice.pdf.ttsNoChapter'), 'info');
      return;
    }
    const route = this.ttsRoute();
    if (!(await this.ttsStartable(route))) return;
    const segments = buildScript(this.host.currentBlocks?.() ?? []);
    if (!segments.length) {
      notify(t('notice.tts.exportEmpty'));
      return;
    }
    let out: { data: ArrayBuffer; ext: string } | null = null;
    try {
      out = await this.renderAudio(route, segments);
    } catch {
      notify(t('notice.tts.failed'));
      return;
    }
    if (!out) {
      notify(t('notice.tts.exportEmpty'));
      return;
    }
    const dir = 'bz-reader/audio';
    const vault = this.api.app.vault;
    try {
      if (!(await vault.adapter.exists(dir))) await vault.createFolder(dir);
      const name = `${safeFileName(this.book?.meta.title ?? 'book')}-${safeFileName(this.host.pageKey || 'page')}.${out.ext}`;
      const path = `${dir}/${name}`;
      if (await vault.adapter.exists(path)) await vault.adapter.remove(path);
      await vault.createBinary(path, out.data);
      notify(t('notice.tts.exported', { name }));
    } catch (e) {
      notify(`${t('notice.tts.failed')}：${(e as Error)?.message || ''}`);
    }
  }

  /**
   * 导出整章音频（2026-11-14，2026-11-14 晚改成离线包）。
   *
   * 现在不再往 `bz-reader/audio/` 扔一个孤立 mp3，而是写进离线包：
   * `bz-reader/offline/<书名>/<章节>.mp3` + 更新 `manifest.json`。
   *
   * 为什么按章拆、不做整本一个大文件：整本 mp3 有 1–2 GB，一次性读进内存
   * 直接崩；一章几十 MB，写完就释放。手机上按章管理也比一个巨型文件好用。
   */
  async exportChapterAudio(): Promise<void> {
    /* 导出本章音频 2026-11-14 下放基础版：它花的是用户自己的 key 或自己的
       机器，我们这边没有成本；对照表里那一行也是两版都打勾，这里不能再拦，
       否则就是「表上说能用、点了弹购买」。 */
    /* 连点两下就是两份并发合成、写同一个文件，钱花两遍。
       第二下当「停」，和预生成那两颗按钮一致。 */
    if (this.exportingChapter) {
      this.exportToken += 1;
      this.exportingChapter = false;
      this.finishTtsProgress('cancelled');
      return;
    }
    if (this.ttsTaskBusy('export')) return;
    const route = this.ttsRoute();
    if (!(await this.ttsStartable(route))) return;
    const segments = buildScript(this.host.currentChapterBlocks?.() ?? []);
    if (!segments.length) {
      notify(t('notice.tts.exportEmpty'));
      return;
    }
    const chapterTitle = this.host.currentChapterTitle?.() || this.host.pageKey || 'chapter';
    /* 导出要独占语音服务：朗读还开着的话两边抢同一个模型，每句都慢一倍 */
    this.stopTts();
    /* 整章要合几十上百句，本地也要跑几分钟：进度卡替掉原来的常驻通知 */
    const task = ++this.exportToken;
    this.exportingChapter = true;
    this.showTtsProgress('export', () => void this.exportChapterAudio());
    this.paintTtsProgress({ stage: 'synth', done: 0, total: segments.length });
    let got: { parts: ArrayBuffer[]; texts: string[]; format: string; skipped: number } | null = null;
    try {
      got = await this.renderParts(
        route,
        segments,
        (done, total) => this.paintTtsProgress({ done, total }),
        () => task !== this.exportToken || this.closed,
      );
    } catch (e) {
      const err = e as { code?: string; status?: number; message?: string };
      console.error('[bzr-tts] export chapter failed', err);
      if (task !== this.exportToken) return;
      this.exportingChapter = false;
      this.finishTtsProgress('failed', {
        reason: `${t(this.ttsErrorKey(err.code as TtsErrorCode))}（${err.code ?? '?'} ${
          err.status ?? ''
        } ${String(err.message ?? '').slice(0, 120)}）`,
      });
      return;
    }
    const stopped = task !== this.exportToken || this.closed;
    if (task === this.exportToken) this.exportingChapter = false;
    if (this.closed) {
      this.hideTtsProgress();
      return;
    }
    if (stopped) {
      this.finishTtsProgress('cancelled');
      return;
    }
    if (!got) {
      this.hideTtsProgress();
      notify(t('notice.tts.exportEmpty'));
      return;
    }
    if (got.skipped) {
      /* 跳过的是「模型吐不出音频」的句子：时间轴里没有它们，播放时高亮会跳过。
         不用拦着不让导出，但要说清楚少了哪几句。 */
      notify(t('notice.tts.exportSkipped', { n: String(got.skipped) }), 'info', 6000);
    }
    this.paintTtsProgress({ stage: 'pack', done: got.texts.length, total: segments.length });
    try {
      const chapter = await this.saveOfflineChapter({
        title: chapterTitle,
        texts: got.texts,
        parts: got.parts,
        format: got.format,
      });
      if (!chapter) {
        /* 算不出时间轴（格式不支持 / 某段音频坏了）：宁可不给包，
           也不要给一个稳定偏的高亮 */
        const sizes = got.parts.map((b) => b.byteLength);
        const zero = sizes.filter((n) => !n).length;
        console.error('[bzr-tts] offline pack skipped', { format: got.format, parts: got.parts.length, zero, head: sizes.slice(0, 3) });
        this.finishTtsProgress('failed', {
          reason: `${t('notice.tts.offlineUnsupported')} [${got.format} ${got.parts.length} parts, empty ${zero}]`,
        });
        return;
      }
      this.finishTtsProgress('done', { done: got.texts.length, total: segments.length });
      notify(t('notice.tts.offlineSaved', { name: chapter.file }));
    } catch (e) {
      console.error('[bzr-tts] offline pack write failed', e);
      this.finishTtsProgress('failed', {
        reason: `${t('notice.tts.failed')}：${(e as Error)?.message || String(e)}`,
      });
    }
  }

  /** 本地估算累加；只记在这台机器上，不跟库同步 */
  private addTtsSpend(chars: number, cost: number): void {
    if (!chars) return;
    const stats = shellSettings().ttsStats;
    getShellSource()?.setSettings({
      ttsStats: {
        chars: stats.chars + chars,
        cost: Math.round((stats.cost + cost) * 1000) / 1000,
      },
    });
  }

  /**
   * **用户**发起的翻页：点按 / 键盘 / 拖拽 / 命令，全走这一条。
   *
   * 先停朗读再翻：以前只有点按这一路停了朗读，键盘翻页、命令翻页、拖拽翻页
   * 都不停——朗读还在念上一页，人已经在新页面上了，两句词同时对不上。
   *
   * 朗读自己的「念完一页自动续读」**不能**走这里（那会把朗读掐死），
   * 它走 `advanceForTts()`。
   */
  private async userNavigate(dir: PagingDirection): Promise<void> {
    /* 读者自己翻走 = 打断，不是不想听：留一条「继续听」，回来点一下接上
       （2026-11-15 用户要求）。关掉朗读图标才是不想听，那条不留。 */
    this.stopTts({ resume: true });
    /* 用户真的动了：从这一刻起，relocate 记下的位置才值得落盘（B14） */
    this.userTurned = true;
    debugEvent('nav', { dir });
    /* 引擎回「有没有真的移动」：false 就是到了全书首 / 尾（void = 判不出来，
       当已经移动）。末页再往后翻 → 弹结束界面（读完改成确认制，2026-11-27）。 */
    const ret = dir === 'prev' ? await this.host.prev() : await this.host.next();
    this.tracker.touch();
    /* 注意：`ret === false` 才是「翻不动了」；void 当已移动，不能弹 */
    if (
      this.book &&
      shouldPromptFinish({ dir, moved: ret !== false, live: this.book.meta.clipBook === true })
    ) {
      this.promptFinish();
    }
  }

  /**
   * 弹「读完了」结束界面。
   *
   * 首读与重读用同一张卡：首读要打分 + 读后感，重读只是给这一轮盖个结束时间
   * （已打过分时星星和读后感预填旧值）。已经开着就不重复开——站在末页连点
   * 两下不该叠出两个弹层。
   */
  private promptFinish(): void {
    const book = this.book;
    if (!book) return;
    if (getShellState().overlay?.kind === 'finish') return;
    setShellState({ overlay: { kind: 'finish', bookId: book.id } });
  }

  /** TTS 自动续读：不停朗读，只翻页。书末 next() 不前进由调用方判 */
  private async advanceForTts(): Promise<void> {
    /* 人在听书，翻页也是他的意图：这几页的进度要落盘 */
    this.userTurned = true;
    await this.host.next();
  }

  /**
   * 用户 / 翻页 / 失败发起的停止：作废在飞的那一轮，并留下「听到哪」。
   *
   * 三件事分开：
   *   · `ttsOpenToken` 一旦 +1，准备中被取消的启动流程会自己认得出来；
   *   · 位置只在**真的念到过**的时候写（ttsHeard 非空），刚点开就取消的
   *     不该留下一条「上次听到第 1 句」；
   *   · `resume` 决定要不要把「继续听」浮窗亮出来。**主动关掉的不亮**
   *     （用户就是不想听了），**被打断的亮**（翻页、失败、念完一页停下）——
   *     那才是「还想接着听，只是刚才分了个神」。
   */
  private stopTts(opts: { resume?: boolean } = {}): void {
    this.ttsOpenToken++;
    const saved = this.saveTtsResume();
    this.ttsOpening = false;
    /* 顺序要紧：haltTts 的守卫会看 ttsOpening，先置 false 它就把自己挡掉、
       条子收不干净（真机：停在封面点朗读，「这一页没有可朗读的文字」弹出来了，
       底下那条还在）。haltTts 之后补一次 hideTtsBar 兜底「准备中还没有播放器」
       的那一档。 */
    this.haltTts();
    this.hideTtsBar();
    if (opts.resume) this.maybeShowTtsResume(saved);
    else this.hideTtsResume();
  }

  /**
   * 只清播放器与界面，**不动 token**。
   *
   * 换一条朗读（`speakPageAi` / `speakOffline` 开头）要走这一条：走 stopTts
   * 会把刚拿到的 token 作废，自己把自己取消掉。
   */
  private haltTts(): void {
    this.ttsRun++;
    this.speaking = false;
    /* 所有停止路径都从这里过：听书计时的收尾也放这一处，别漏 */
    this.tracker.ttsPause();
    this.voice?.stop();
    this.voice = null;
    this.ttsPlayer?.stop();
    this.ttsPlayer = null;
    this.offlinePlayer?.stop();
    this.offlinePlayer = null;
    this.offlineChapter = null;
    this.offlineSegments = null;
    /* 两条高亮路径一起收：CSS Highlight 在书页文档里，覆盖层图形在宿主侧 */
    this.clearSpeechMark();
    /* 来源统计跟着这一次朗读走，下次重新开始。
       `ttsPackStale` 不在这里清：离线包对不上 → 回落实时合成那条路上，
       它刚被置上就要进 speakPageAi，而那边会调 haltTts——在这儿清掉就等于
       刚说完「包已过期」立刻又改口。它由 toggleTts 与 speakOffline 负责清。 */
    this.ttsOffline = false;
    this.ttsSourceMap.clear();
    this.ttsHeard.clear();
    /* 进度也归零：下一次点开时「准备中」不该显示上一轮的第 37/214 句 */
    this.ttsTotal = 0;
    this.ttsIndex = 0;
    this.hideTtsBar();
    this.syncToolState();
    /* 岛上的「正在朗读」要立刻灭：haltTts 是所有停止路径的汇合点 */
    this.publishSurface();
  }

  /**
   * 当前活跃的朗读控制。逐句播放器与整章离线播放器二选一。
   *
   * 两者都实现了暂停 / 继续 / 上下句 / 语速 / 状态，工具条只认这一个接口，
   * 不用在每个按钮里各写一遍「是哪种播放器」。
   */
  private get ttsCtl(): TtsPlayer | OfflinePlayer | null {
    return this.ttsPlayer ?? this.offlinePlayer;
  }

  /** 强调色 → data-bzaccent；底色、文字、边框全部来自 Obsidian 变量 */
  private applyChrome(): void {
    const root = this.rootEl;
    /* 页码与书名都要跟正文的页边距、字号走，但正文在 iframe 里，宿主侧读不到
       那些值：在 root 上写一份给页码，在 leaf-content 上再写一份给头栏书名
       （书名不在 .bzs-shell 里，继承不到 root 的变量）。只写变量，不碰 DOM 结构。
       leaf-content 那一份写在 root 判空之前：壳还没建出来的首帧也要有值，
       而 leaf-content 本身不会随重开书换掉，写一次就一直有效。 */
    const fontPx = `${this.prefs.fontSize}px`;
    /* 标题、章节名、页码的字体跟着正文字体走：正文在 iframe 里用
       FONT_FAMILIES 的 css，宿主侧照抄一份（book 档不覆盖，退回宿主正文字体）。 */
    const family = FONT_FAMILIES.find((f) => f.value === this.prefs.fontFamily)?.css || 'var(--font-text, inherit)';
    const safeTop = `${this.measureSafeTop()}px`;
    this.containerEl.style.setProperty('--bzr-font-size', fontPx);
    this.containerEl.style.setProperty('--bzr-font-family', family);
    this.containerEl.style.setProperty('--bzr-page-margin', `${this.prefs.margin}px`);
    this.containerEl.style.setProperty('--bzr-safe-top', safeTop);
    if (!root) return;
    if (root.dataset.bzaccent !== this.prefs.accent) root.dataset.bzaccent = this.prefs.accent;
    root.style.setProperty('--bzr-page-margin', `${this.prefs.margin}px`);
    root.style.setProperty('--bzr-font-size', fontPx);
    root.style.setProperty('--bzr-font-family', family);
    root.style.setProperty('--bzr-safe-top', safeTop);
    /* 头栏书名不在 .bzs-shell 里，拿不到壳层的 --copper：把算出来的强调色
       写到 leaf-content 上，标题 hover 与焦点环跟着设置里的强调色走
       （点标题是打开右侧栏目录，颜色得和「强调色」这项对得上）。
       读不到就退回 CSS 里的 --text-accent。 */
    try {
      const accent = getComputedStyle(root).getPropertyValue('--copper').trim();
      if (accent) this.containerEl.style.setProperty('--bzr-accent', accent);
    } catch {
      /* 宿主换主题的瞬间可能读不到：退回 CSS 回退值，不影响标题可用 */
    }
    /* 设置里切了页码口径 / 正文字体：拿最近一次的数字与章节名立刻重算 */
    this.renderChromeText();
    /* 正文字号 / 页边距 / 字体变了，正文左缘跟着变：头栏标题的对齐也要重量 */
    this.syncHeaderTitle();
  }

  /**
   * 状态栏还占着多少高度（px）——是「阅读区顶边之上」的那一段，不是屏幕顶。
   *
   * 手机沉浸时章节名写死 `top: 10px` 会压进系统状态栏。但 Obsidian 自己
   * 已经按 `--safe-area-inset-top` 把阅读区往下推过一截了（真机量到
   * `.bzs-reader` 的顶边就在 59px），再照变量整段叠一遍，正文顶上会白白
   * 多出 59px——用户说的「上方空隙太大」就是这个。
   *
   * 所以取「安全区 - 阅读区已经让掉的量」：宿主让够了就是 0，一点没让才补
   * 到 44（刘海屏实测的最小值）。`env()` 在 Obsidian 的 WebView 里恒为 0，
   * 只能读它自己维护的变量。
   */
  private measureSafeTop(): number {
    if (!isMobileEnv()) return 0;
    /* 原值直接交出去：下限、上限、负顶边都由 safeTopFor 一处裁，
       免得两层各自 Math.max 把异常值放大一次。 */
    let inset = NaN;
    try {
      inset = parseFloat(getComputedStyle(document.body).getPropertyValue('--safe-area-inset-top'));
    } catch {
      /* 读不到就留 NaN，交由 safeTopFor 按最小安全区兜底 */
    }
    const rootTop = this.rootEl?.getBoundingClientRect().top ?? 0;
    return safeTopFor(inset, rootTop);
  }

  /**
   * 桌面：页码挂进宿主状态栏的最后（2026-11-12 用户要求）。
   *
   * 阅读区右下角那条页码在桌面会被窗口底部的状态栏挡住；状态栏本来就常驻，
   * 挂进它里面比在正文上再垫高一层干净。沉浸模式下状态栏会被藏起来，
   * 那时页码回到阅读区右下角（见 chromeLabelMode）。
   *
   * 每个阅读 tab 各挂一个 item，但只有活动的那本写字，别的 tab 留空——
   * 否则切 tab 会看到两段页码并排。
   */
  private ensureStatusPage(): void {
    if (this.statusPageEl) return;
    const doc = (this.containerEl as HTMLElement | undefined)?.ownerDocument;
    if (!doc) return;
    const bar = doc.querySelector<HTMLElement>('.status-bar');
    if (!bar) return;
    /* 放最后：状态栏最右是宿主留给「常驻信息」的位置，别插到别人的插件项前面 */
    this.statusPageEl = bar.createDiv({ cls: 'status-bar-item bzr-status-page' });
    /* 状态栏里的页码也能点：桌面非沉浸时这是唯一的页码位置（2026-11-27） */
    this.statusPageEl.addEventListener('click', (ev) => {
      ev.preventDefault();
      this.openJump();
    });
  }

  /**
   * 打开「跳到百分比」浮层。
   *
   * 只给重排格式：PDF / 漫画有真实页码，右下角浮条本来就能拖到位。跳转本身
   * 走引擎的 goToPercent——分页与滚动两种排版都认。
   */
  private openJump(): void {
    const host = this.rootEl;
    if (!host || this.host.isPdf || this.host.isManga) return;
    openJumpBar({
      host,
      percent: this.lastPct,
      onJump: (f) => void this.host.goToPercent(f),
    });
  }

  /** 宿主状态栏现在可见吗（用户可能在设置里把它关掉） */
  private statusBarVisible(): boolean {
    /* 单测里的假视图没有 containerEl：当状态栏不存在，页码走正文那条路 */
    const doc = (this.containerEl as HTMLElement | undefined)?.ownerDocument;
    const bar = doc?.querySelector<HTMLElement>('.status-bar');
    if (!bar) return false;
    return getComputedStyle(bar).display !== 'none' && bar.getBoundingClientRect().height > 0;
  }

  /**
   * 页码去状态栏还是留正文（2026-11-12 用户要求）。
   *
   * 设置里关掉状态栏：把状态栏那一项摘掉，页码退回正文右下角；
   * 又打开：重新挂上。沉浸时状态栏是我们自己藏起来的，不能当成「用户关了」，
   * 这一拍直接跳过——否则每次全屏都会把那一项摘掉。
   */
  private syncStatusPage(): void {
    if (isMobileShell() || this.host.isPdf) {
      this.statusPageEl?.remove();
      this.statusPageEl = null;
      return;
    }
    if (this.immersive) return;
    if (!this.statusBarVisible()) {
      this.statusPageEl?.remove();
      this.statusPageEl = null;
      return;
    }
    this.ensureStatusPage();
  }

  /** 这个阅读 tab 是不是当前活动的那一个（页码只给活动 tab 写） */
  private isActiveLeaf(): boolean {
    const ws = this.api.app.workspace as unknown as {
      getMostRecentLeaf?: () => WorkspaceLeaf | null;
      activeLeaf?: WorkspaceLeaf | null;
    };
    return (ws.getMostRecentLeaf?.() ?? ws.activeLeaf ?? null) === this.leaf;
  }

  private renderStatusPage(): void {
    const node = this.statusPageEl;
    if (!node) return;
    const text =
      this.isActiveLeaf() && this.lastPageInfo
        ? pageLabelText(this.prefs.pageLabel, this.lastPageInfo)
        : '';
    if (node.textContent !== text) node.textContent = text;
  }

  /**
   * 沉浸模式的两角小字：左上章节名、右下页码。
   *
   * 只在沉浸时出现——非沉浸时头栏有书名、侧栏有进度，正文上再多两行就是噪音。
   * 两角字号、字体完全一致（同一份 CSS 规则），都按正文字号的比例缩放；
   * 左缘 / 右缘分别用引擎量出的正文边距对齐。
   *
   * PDF 不画：它右下角已经有页码浮条（`4 / 278` + 滑杆），再画一块就是两套。
   * 只改 textContent，不重建节点：翻页是热路径，每页重建一次 DOM 没必要。
   */
  private renderChromeText(): void {
    /* 2026-11-12 用户改的口径：非全屏时章节名只在头栏标题里（同色），左上角
       不再重复；全屏头栏藏起来，章节名回到左上角；页码非沉浸挂在状态栏里，
       沉浸（状态栏也藏起来）才回到右下角。口径本身在 view/chrome-labels.ts。 */
    /* 页码在状态栏还是在正文，取决于宿主状态栏还在不在：先对齐挂载再判断口径 */
    this.syncStatusPage();
    const mode = chromeLabelMode({
      immersive: this.immersive,
      mobileShell: isMobileShell(),
      pdf: !!this.host.isPdf,
      statusBar: !!this.statusPageEl,
    });
    const chapter = this.chapterEl;
    let chapterText = '';
    if (chapter) {
      chapterText = mode.chapter && this.prefs.chapterLabel ? this.lastChapterTitle.trim() : '';
      if (chapter.textContent !== chapterText) chapter.textContent = chapterText;
    }
    const node = this.pageNoEl;
    if (node) {
      const text =
        mode.page && this.lastPageInfo ? pageLabelText(this.prefs.pageLabel, this.lastPageInfo) : '';
      if (node.textContent !== text) node.textContent = text;
    }
    this.rootEl?.classList.toggle('is-immersive', this.immersive);
    /* 正文顶部要不要给章节名让位，只看它到底有没有字：关掉开关后
       不该白留一条 28px 的空带 */
    this.rootEl?.classList.toggle('has-chapter', chapterText.length > 0);
    /* 桌面非沉浸的页码在宿主状态栏里，跟两角小字同一个数字来源 */
    this.renderStatusPage();
  }

  /* ─────────────────── 划词条 ─────────────────── */

  /** 选区消失后延迟收起：点工具条会让 iframe 失焦、选区塌掉，立刻收会把点击吞掉 */
  private scheduleSelbarHide(): void {
    if (!this.selbar) return;
    /* 文本面板正开着（想法 / 书摘 / AI）时不收：面板里的那排按钮就贴在
       这条下面，条子一抽走，用户得重新划词才能再点一下书摘。
       收起交给「点正文」或关面板。 */
    const kind = getShellState().overlay?.kind;
    if (kind === 'idea' || kind === 'quote' || kind === 'ai') return;
    if (this.selbarHideTimer !== null) window.clearTimeout(this.selbarHideTimer);
    this.selbarHideTimer = window.setTimeout(() => {
      this.selbarHideTimer = null;
      this.hideSelbar();
    }, 320);
  }

  /**
   * PDF 划词自动复制：等手停下来 500ms 再写剪贴板。
   *
   * 拖动选区时 selectionchange 会连发十几次，每次都写就等于往剪贴板里灌
   * 中间态；只落最后一次才和用户「划完就粘」的直觉一致。
   */
  private schedulePdfLinkCopy(info: SelectionInfo): void {
    if (this.pdfCopyTimer !== null) window.clearTimeout(this.pdfCopyTimer);
    this.pdfCopyTimer = window.setTimeout(() => {
      this.pdfCopyTimer = null;
      const book = this.book;
      if (!book) return;
      const page = pdfLocatorPage(info.cfiRange) ?? 1;
      const link = wikilinkOf(book, {
        text: info.text,
        cfiRange: info.cfiRange,
        pdfSelection: info.pdfSelection,
        pdfRect: info.pdfRect,
        /* 别名跟着设置走：摘录档（默认）贴原文，页码档贴「第 12 页」——
           自动复制和手动点「复制」必须同一种写法，否则同一本书两种链接 */
        display: pdfDisplayLabel(shellPrefs().pdfLinkLabel, {
          title: book.meta.title,
          page,
          text: info.text,
        }),
      });
      if (!link) return;
      void navigator.clipboard?.writeText(link).catch(() => undefined);
    }, 500);
  }

  private hideSelbar(): void {
    if (this.selbarHideTimer !== null) {
      window.clearTimeout(this.selbarHideTimer);
      this.selbarHideTimer = null;
    }
    if (this.pdfCopyTimer !== null) {
      window.clearTimeout(this.pdfCopyTimer);
      this.pdfCopyTimer = null;
    }
    this.selbar?.remove();
    this.selbar = null;
    this.selection = null;
    RT.sel = null;
    RT.selMarkId = '';
  }

  /**
   * 收掉正文里的选区（划词条上「落袋」的动作用完就调）。
   *
   * 只动正文 iframe 里的选区：工具条、浮层、宿主窗口自己的输入框都不碰。
   * 清完浏览器会派发一次 selectionchange，`onSelect(null)` 会把条子收掉——
   * 这正是要的；这里先把条子自己收了，避免那 320ms 的延迟里还挂着。
   */
  clearSelection(): void {
    this.host.clearSelection();
    this.hideSelbar();
  }

  /** 菜单里的「画框批注」：进入画框模式，页面上拖出一块即可（手机也能用） */
  private startFrameSelect(): void {
    /* 收起还挂着的选区条子与待定框，进模式后页面上只剩要画的那一块 */
    this.clearSelection();
    const onT = this.host.toggleFrameSelect?.();
    if (onT) notify(t('notice.frame.hint'));
  }

  /** 选区 → 壳层载荷。划词条上的动作全靠它，必须先落这里再落标注 */
  private setSel(info: SelectionInfo): void {
    const book = this.book;
    if (!book) return;
    RT.sel = {
      /* 整段选区的矩形：想法 / 书摘贴的是「整段文字」，不是第一行——
         跨行时用第一行会把下面几行盖住；宽高也带上，贴边才贴得准。 */
      anchor: {
        left: info.bounds.left,
        top: info.bounds.top,
        width: info.bounds.width,
        height: info.bounds.height,
      },
      text: info.text,
      bookId: book.id,
      chapterTitle: info.chapterTitle || this.lastChapterTitle || book.reading.position.chapterTitle || '',
      cfiRange: info.cfiRange,
      pdfSelection: info.pdfSelection,
      pdfRect: info.pdfRect,
      region: info.region,
    };
  }

  /**
   * 选中自动划线（2026-11-29，QQ 群 fb-20261129-qqg-02）。
   *
   * 只认「松开鼠标」这一刻（引擎 pointerup 上报的 release）：拖动途中
   * 停一下不算，免得标出一条中间态的线。移动端整档不支持——选中之后
   * 还要拖两端手柄扩选，没有「松手」这个明确的终点。
   *
   * 落线后把条子切成「已划线」，色点变成「改这条的颜色」；用户不用再
   * 点一次色点，要换范围就重新拖选。
   */
  private autoMarkOnRelease(info: SelectionInfo): void {
    const isBase = this.host.isBase;
    if (isMobileShell() && !isBase) return;
    if (!shellPrefs().autoMark) return;
    const book = this.book;
    if (!book) return;
    const gate: AutoMarkGate = {
      enabled: true,
      mobile: isBase ? false : isMobileShell(),
      hasText: !!info.text.trim(),
      isRegion: !!info.region,
      alreadyMarked: this.host.isBase
        ? info.baseHighlightState === 'remove'
        : !!findHighlight(book, info.cfiRange),
      overlayOpen: !!getShellState().overlay,
    };
    const ok = gate.isRegion ? shouldAutoMarkRegion(gate) : shouldAutoMarkOnSelect(gate);
    if (!ok) return;
    if (isBase) {
      void this.toggleBaseHighlight('add');
      return;
    }
    const id = autoMarkCurrentSelection();
    if (!id) return;
    this.autoMarkedAt = Date.now();
    this.showSelbar(info, id);
    /* 选区退场，露出刚划好的那条线：不收的话系统蓝底会一直压在线上面，
       看起来像「只选中、没划线」。条子靠 autoMarkedAt 的短窗口留住。 */
    this.host.clearSelection();
  }

  /**
   * 划词条：与「点已有划线」时弹出的那一条是**同一枚胶囊**（`shell/text-toolbar.ts`）。
   * 这里只管「摆哪儿」与「点完干什么」：长什么样全在 toolbarHtml 里，
   * 动作名用 SELECTION_ACTS（sel*）——与点划线那套只差前缀，结构一模一样。
   *
   * `markId` 有值时说明这条线已经画上了（手机上选中即划）：色点变成
   * 「改这条的颜色」，当前色加圈，点完不收起条子，可以连着试几个色。
   */
  private showSelbar(info: SelectionInfo, markId?: string): void {
    const root = this.rootEl;
    if (!root) return;
    this.hideSelbar();
    this.setSel(info);
    if (!RT.sel) return;
    /* 划词顺手挂一张轻卡：岛展开时能看节选、复制走；8 秒内不重复发 */
    const selText = String(info.text || '').trim();
    if (selText.length >= 2 && Date.now() - this.lastSurfaceSelAt > 8_000) {
      this.lastSurfaceSelAt = Date.now();
      try {
        this.api.surface?.selection(selText, this.book?.reading.position.chapterTitle || '');
      } catch {
        /* 岛上不去不影响划词 */
      }
    }

    const live = markId || '';
    RT.selMarkId = live;
    const book = this.book;
    const marked = live && book ? findHighlight(book, live) : undefined;
    /* 划词时 `marked` 是空的（选中不落线），可这段字可能已经存过名词/段落：
       按 CFI 再找一次，那两颗才会写「查看名词 / 查看段落」。以前只看 marked，
       刚存完再选中同一段，按钮还写「存为名词」，点下去却打开了笔记。 */
    const saved = savedHighlight(book, marked, info.cfiRange);
    const isBase = this.host.isBase;
    /* 划词时色点也要亮出「当前用哪个色」：设置页那行和这里读的是同一份
       state.pen。以前只按 marked 判，划词时四个色点都不亮，用户看不出
       上次选的颜色还记着。点已有划线时仍按那条线的颜色亮；base 书选在
       已有彩色高亮内时按那条高亮的颜色亮。 */
    const baseColor =
      info.baseHighlightColor && HIGHLIGHT_COLORS.some((c) => c.value === info.baseHighlightColor)
        ? info.baseHighlightColor
        : undefined;
    const activeColor = isBase ? (baseColor ?? getShellState().pen) : (marked?.color ?? getShellState().pen);

    const bar = el('div', 'bzs-selbar');
    if (live) bar.classList.add('is-marked');
    /* 走 setHtml（DOMParser 惰性解析）：模板全由 toolbarHtml 生成，
       字符串里没有用户可控的 HTML。 */
    /* 知识库两颗：授权在、且 bz 的录入门面在，才出现（自动识别，没有开关）。
       没装 bz 时这两颗按钮按下去只会弹一句「还没装」——不如不出现。 */
    const kb = can('ai') && bzEntryReady(this.app);
    const reviewReady = !!findReviewApi(this.app);
    setHtml(
      bar,
      toolbarHtml({
        marked: isBase ? false : !!live,
        ...(isBase
          ? { baseHighlight: info.baseHighlightState === 'remove' ? 'remove' : 'add' }
          : {}),
        color: activeColor,
        colors: isBase ? baseHighlightColors() : HIGHLIGHT_COLORS,
        /* 手机只留用户设的颗数；桌面窄到放不下时，把知识库两颗收进「⋯」。
           2026-11-29：读用户自己那份布局（桌面 / 手机各存各的 prefs） */
        compact: isMobileShell(),
        layout: shellPrefs().toolbar,
        kb,
        narrow: (root.clientWidth || 0) < 520,
        acts: SELECTION_ACTS,
        /* 框选没有文字（2026-11-15 定稿）：只留「划线（色点）/ 想法 / 双链 / 识别」。
           矩形的颜色从色点改（点色点即划线，落盘走 `pdf/<页>/r=…` 定位串，渲染时
           直接画矩形）。书摘 / AI / 存为名词 / 存为段落都要原文，一颗都不出现。 */
        only: onlyForRegion(info.cfiRange),
        /* 存的这本划线已经存过名词 / 段落：那两颗显示成「查看名词 / 查看段落」 */
        kbDone: kbDoneOf(saved?.kb),
        /* 已经在计划里的划线：按钮按下次复习日期显示「去复习 / 已排期」 */
        reviewPlanned: reviewReady && !!live && markReviewPlanned(book?.id, live),
        reviewDue: reviewReady && !!live && markReviewPlanned(book?.id, live)
          ? reviewDueState(markReviewNextDate(book?.id, live)).due
          : null,
        reviewDays: reviewReady && !!live && markReviewPlanned(book?.id, live)
          ? reviewDueState(markReviewNextDate(book?.id, live)).days
          : null,
        /* 设置里的工具条样式：文字 / 图标（默认文字） */
        icon: shellPrefs().toolbarStyle === 'icon',
      }),
    );
    /* 图标是宿主画的（模板里只有 data-icon 空壳），插进页面后补一遍 */
    hydrateToolbarIcons(bar);

    /* 点工具条不能把系统的选区和手柄清掉：pointerdown 默认会让 iframe 失焦，
       选区一塌，后面所有动作都拿不到文本了。 */
    bar.addEventListener('pointerdown', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
    });

    /* 一颗监听管全部按钮。「⋯」只切一个类、不重画——重画会把手指底下的
       按钮整排换掉，点起来像在打地鼠。判定与浮层里那枚工具条共用
       planToolbarHit，免得一处记得开合、另一处又把它当动作发出去。 */
    bar.addEventListener('click', (ev) => {
      const btn = (ev.target as HTMLElement | null)?.closest<HTMLElement>('[data-act]');
      if (!btn || !bar.contains(btn)) return;
      const plan = planToolbarHit(btn.dataset.act);
      if (plan.kind === 'ignore') return;
      if (plan.kind === 'more') {
        /* .is-more 必须加在胶囊 .bzs-tb 上，不是外面那层定位壳 .bzs-selbar：
           CSS 是 `.bzs-tb.is-more .bzs-tb-more`，加错层菜单永远不会出现，
           看起来就是「点了一下，闪一下，打不开」。 */
        const open = toggleMoreMenu(btn.closest('.bzs-tb'), window.innerHeight);
        btn.setAttribute('aria-expanded', open ? 'true' : 'false');
        return;
      }
      const act = plan.act;
      /* 面板要浮在工具条正上方，而且工具条不能因为面板打开而跳走：
         把锚点从「整段选区」换成「这一条」的底边——面板底边贴着条子底边，
         面板里那枚工具条正好顶替条子的位置，看起来像条子没动过。 */
      if (RT.sel) {
        const r = bar.getBoundingClientRect();
        RT.sel = { ...RT.sel, anchor: { left: r.left, top: r.bottom + 4, width: r.width, height: 0 } };
      }
      dispatchAction(act, btn);
      /* 改色不收：手机上连着换两个色，比反复长按选字快得多 */
      if (act === SELECTION_ACTS.dot) {
        for (const dot of Array.from(bar.querySelectorAll<HTMLElement>('.bzs-pendot'))) {
          dot.classList.toggle('on', dot === btn);
        }
        return;
      }
      /* 其余动作：条子收起来，位置交给浮层里那枚同款工具条（同一个锚点），
         所以视觉上它只是「原地换了个人」，不会消失。
         选区载荷留一份给浮层里的工具条——它还要发 sel* 动作，
         而 hideSelbar 会把 RT.sel 清掉。 */
      const keepSel = RT.sel;
      const keepMark = RT.selMarkId;
      this.hideSelbar();
      RT.sel = keepSel;
      RT.selMarkId = keepMark;
    });

    root.appendChild(bar);

    /* 定位：移动端贴整段选区的下方，桌面端贴上方；左右夹在可视区内，
       那一侧放不下就翻到另一侧。坐标全部换成阅读区本地坐标——
       .bzs-reader 必须是定位祖先（reader.css），否则 absolute 的条子会
       相对 tab 栏定位，看起来就是「偏移特别远」。
       另外 CSS 里不能再有 translateY：以前它会在算好的 top 上再抬一整条，
       移动端想放下方、实际却浮在上方。 */
    const rootRect = root.getBoundingClientRect();
    const barRect = bar.getBoundingClientRect();
    const pos = anchoredPlacement(
      {
        left: info.bounds.left - rootRect.left,
        top: info.bounds.top - rootRect.top,
        width: info.bounds.width,
        height: info.bounds.height,
      },
      { width: barRect.width, height: barRect.height },
      { width: rootRect.width, height: rootRect.height },
      /* 桌面贴文字上方、手机贴下方；只看真实承载，不看 force-mobile 的验收开关 */
      isMobileEnv() ? 'below' : 'above',
    );
    bar.style.left = `${pos.left}px`;
    bar.style.top = `${pos.top}px`;
    this.selbar = bar;
  }

  /* ─────────────────── 装载书 ─────────────────── */

  /**
   * 这个视图现在该不该响应键盘（P1-12）。
   *
   * 以前只要活动 leaf 是目录侧栏，**每一个** ReaderView 都返回 true：A、B
   * 两个阅读 tab 都开着时，焦点在目录里按一次 → 两本书同时翻页，两边的进度
   * 和阅读时长一起被写脏；按 f 沉浸被切两次（等于没反应）。
   *
   * 现在目录侧栏归「最近激活的那一本」（`activeReaderId`），别的视图不接。
   */
  private ownsKeyboard(): boolean {
    const ws = this.api.app.workspace as unknown as {
      /* 新接口：最近激活的 leaf。社区目录的机器审查会把 activeLeaf 当弃用建议
         提出来，所以先问它；老版本没有这个方法就退回 activeLeaf——两者都是
         「最近激活的那个 leaf」，语义一致，getLeaf(false) 不能替代（没有活动
         leaf 时它会退回主 leaf）。 */
      getMostRecentLeaf?: () => WorkspaceLeaf | null;
      activeLeaf?: WorkspaceLeaf | null;
    };
    const active = (ws.getMostRecentLeaf?.() ?? ws.activeLeaf ?? null) as unknown as {
      view?: { getViewType?: () => string };
    } | null;
    if (!active) return false;
    if (active === (this.leaf as unknown as typeof active)) return true;
    if (active.view?.getViewType?.() !== VIEW_TYPE_TOC) return false;
    return getShellState().activeReaderId === this.bookId;
  }

  private syncTabTitle(): void {
    const leaf = this.leaf as unknown as { updateHeader?: () => void };
    leaf.updateHeader?.();
  }

  /**
   * 把目录快照交给目录视图。
   *
   * **只写快照，不碰工作区布局**：打开一本书不等于要开左栏。以前这里会顺手
   * `openTocSidebar('toc')`（连左栏一起展开），没点目录也会被拨过去；现在开书
   * 就是开书，目录要人自己点（头栏、命令、快捷键都还在）。侧栏没开着时
   * setToc 只是一次内存写入，没人订阅，自然什么都不发生。
   */
  private publishToc(): void {
    const book = this.book;
    if (!book) return;
    setToc({
      bookId: book.id,
      bookTitle: book.meta.title,
      items: this.tocItems(),
      activeLabel: book.reading.position.chapterTitle || '',
      /* 切回阅读页时 publishToc 会重放一次：href 取引擎里的当前值，
         不然这一瞬间目录会退回按 label 比对，同名章节又一起亮。 */
      activeHref: this.host.currentChapterHref(),
      jump: (href) => {
        /* 跟着朗读时点目录 = 我要去别处，先把朗读停掉：
           以前它继续念旧位置，翻过去的新页面一声不响。 */
        this.stopTts();
        this.userTurned = true;
        void this.host.goToHref(href);
        this.tracker.touch();
      },
    });
  }

  /**
   * 目录快照：剪藏本额外带「每组几篇 / 每篇读没读过」。
   *
   * 这些状态只存在 handle 里，foliate 的 book.toc 只有 label/href。以前目录
   * 行只有标题，读者看不出哪篇读过、每个源有多长（真机三组都提了）。
   */
  private tocItems(): import('../types/foliate').FoliateTOCItem[] {
    const items = this.host.toc();
    const handle = this.clipHandle;
    if (!handle) return items;
    return items.map((group) => {
      const kids = (group.subitems ?? []).map((sub) => {
        const ch = handle.byHref(sub.href);
        return ch ? { ...sub, state: ch.state } : { ...sub };
      });
      return { ...group, subitems: kids, count: kids.length };
    });
  }

  /**
   * 这本书被「重新激活」：从别的阅读 tab 切回来，或 openBook 又 reveal 了它。
   *
   * 两个 tab 各开一本书时，目录快照是全局一份（toc-state），谁最后 relocate
   * 谁说了算；切回来如果不重放，左栏会一直显示另一本书的章节。
   */
  activate(): void {
    const book = this.book;
    if (!book) return;
    /* activeReaderId 决定「焦点在目录侧栏时键盘归谁」（P1-12）。
       没有它，两本书会一起翻页。 */
    if (getShellState().bookId !== book.id || getShellState().activeReaderId !== book.id) {
      /* 后台那本的反链只在激活时才写进侧栏（见 publishPdfCites / publishEpubCites） */
      setShellState({ bookId: book.id, activeReaderId: book.id, cites: this.cites });
    }
    this.publishToc();
    /* 状态栏那份页码只给活动 tab 写：切回来要立刻显示自己这本的页 */
    this.renderStatusPage();
  }

  private async maybeMount(): Promise<void> {
    if (!this.stage) return;
    if (this.mounted || this.mounting || !this.bookId) return;
    const book = this.api.repo.byId(this.bookId);
    if (!book) {
      this.renderFault('这本书不在书架上', '它可能被移出书架了。回书架重新打开一次。');
      return;
    }
    const clipBook = isClipBookRecord(book);
    if (!clipBook && (book.fileRef as { fileMissing?: boolean }).fileMissing) {
      this.renderFault('找不到这本书的文件', `书架记录还在，但 ${book.fileRef.vaultPath} 已经不在了。`);
      return;
    }

    this.mounting = true;
    this.book = book;
    this.lastChapterIndex = -1;
    if (book.fileRef.format === 'base') {
      clearBaseHighlights(book.id);
      notifyShell();
    }
    /* 换书时先把上一本的剪藏 handle 收掉（两个 tab 各开一本时，
       旧 handle 里的 blob 与轮询不能跟着新书活着） */
    if (this.clipHandle) {
      this.stopClipWatch();
      this.clipHandle.destroy();
      this.clipHandle = null;
      this.clipSnap = null;
      this.clipKey = '';
      this.clipScope = null;
    }
    /* 剪藏本：没有文件可读，打开时现拉一份清单，造一本 foliate 认得的书。
       拉不到（bz 没装 / 没启用 / 剪藏本读不出来）就画错误页，别白屏。 */
    let virtualBook: { book: import('../types/foliate').FoliateBook; meta: import('../data/book-meta').EngineMeta } | undefined;
    if (clipBook) {
      try {
        /* 范围从设置里取：库里几百篇读过的文章不该每次打开都重排一遍 */
        const scope = getShellSource()?.settings().clipScope ?? DEFAULT_CLIP_SCOPE;
        const snap = await loadClipBook(this.api.app, scope);
        this.clipScope = scope;
        /* 一篇都收不到：0 章节的虚拟书交给 foliate 就是整屏纯白（不 relocate、
           不报错）。直接画错误页，和「bz 没启用」同一条降级路径。 */
        if (clipBookIsEmpty(snap)) {
          this.mounting = false;
          this.renderFault(t('clip.bookTitle'), t('clip.err.empty'));
          return;
        }
        const handle = makeClipBookForApp(this.api.app, snap, (index, size) => this.host.setSectionSize?.(index, size));
        this.clipSnap = snap;
        this.clipHandle = handle;
        this.clipVersion = snap.version;
        virtualBook = {
          book: handle.book,
          meta: { title: snap.title, author: t('clip.author'), wordCount: 0 },
        };
      } catch (e) {
        this.mounting = false;
        this.renderFault(t('clip.title'), (e as Error)?.message || t('bz.missing'));
        return;
      }
    }
    /* 三套引擎：PDF 一套、漫画一套、其余复用 EngineHost。
       判定按「引擎种类」而不是只看 isPdf——否则从 EPUB 切到 CBZ 会
       复用上一个 foliate 实例，漫画视图根本挂不上来。 */
    const wantKind = book.fileRef.format === 'pdf' ? 'pdf'
      : book.fileRef.format === 'cbz' ? 'manga'
        : book.fileRef.format === 'base' ? 'base' : 'book';
    const curKind = this.host.isPdf ? 'pdf'
      : this.host.isManga ? 'manga'
        : this.host.isBase ? 'base' : 'book';
    if (wantKind !== curKind) {
      await this.host.destroy();
      this.host = createEngine(book.fileRef.format, this.api.app);
    }
    /* 调试日志要能认出这会儿在读哪本：切书后 meta 跟着换，真机把日志
       发回来时才分得清「划词乱跳」发生在这本书还是上一本。 */
    setDebugMeta({ book: book.meta.title || book.id });
    /* 顺手扫一眼有没有离线音频：只读 manifest，几十字节，不拖慢打开 */
    void this.refreshOfflinePack();
    /* 阅读视图是「当前在读哪本」的唯一真相。
       壳层状态要跟着它走，否则侧栏与排版面板会一直以为没有打开的书
       （表现为侧栏一屏「没有打开的书」、方向预览卡写着「这本书」）。 */
    if (getShellState().bookId !== book.id) {
      /* 换书时先清掉上一本的反链：留着只会让侧栏把「上一本被引过」
         画到新书上。两份数据都等挂好之后再推。 */
      setShellState({ bookId: book.id, cites: [], pdfPage: 0 });
    }
    /* 同构造函数：重启后重开书，版式要读本平台那一份（见 data/prefs.ts 的 pickPrefs）。
       本书调过排版就叠加本书快照，没调过照旧用全局。 */
    this.prefs = withBookLayout(pickPrefs(this.api.store.get(), isMobileEnv()), book, isMobileEnv());
    this.applyChrome();
    /* 书名/动作挂在宿主头栏上（自绘那条已经撤了） */
    this.mountHeader();

    /* 手机上解一本大书要好几秒，这段时间是空的——先说清楚在干什么，
       别让人以为点错了（host.mount 建好视图时会把这个占位清掉） */
    this.renderLoading(book.meta.title);

    try {
      await this.host.mount(this.stage, book.fileRef.vaultPath, {
        prefs: this.prefs,
        virtualBook,
        onRelocate: (info) => this.saveRelocate(info),
        /* 导航超时/异常时给一句人话：以前 onStall 声明了却没人接，
           所有「点了没反应」都是静默的。 */
        onStall: (what) => notify(t('notice.load.stalled', { what }), 'info'),
        onTap: (zone, info) => this.tapHandler(zone, info),
        /* 点书里的图片放大（开关 prefs.imageZoom 默认关）。图版按钮只在
           bz 知识库连上时给——和划词那两颗同一判据。 */
        onImageTap: (info) => {
          if (!this.prefs.imageZoom) return;
          closeImageViewer();
          const bzPlate = can('ai') && bzEntryReady(this.api.app);
          new ImageViewerOverlay(this.containerEl, info.src, info.images, {
            onPlate: bzPlate ? (src) => void this.saveImageAsPlate(src) : undefined,
            onCopy: (src) => this.saveImageToVault(src),
          });
        },
        /* 两指同时轻按 = 沉浸/还原。手势判定在引擎侧（只有它拿得到 iframe
           里的触摸序列），这里只接结果。 */
        onTwoFingerTap: () => this.toggleImmersive(),
        /* 引擎侧手势 / 横向拖拽翻页：与点按、键盘同一条路 */
        onTurn: (dir) => {
          void this.userNavigate(dir);
        },
        /* 正文 iframe 里的键盘转出来（P2-04）。不接的话，点过正文之后
           方向键、空格、Escape 全部失灵，只能先点头栏把焦点抢回来。 */
        onKeyDown: (ev) => this.handleKey(ev),
        onSelect: (info, selOpts) => {
          if (!info) {
            /* 刚落线造成的那一次「选区塌掉」不算用户离开：条子要留着，
               不然用户刚看到线、条子 320ms 就没了（2026-11-29 自动划线） */
            if (Date.now() - this.autoMarkedAt < 900) {
              this.autoMarkedAt = 0;
              return;
            }
            // 选区塌了只收色点条；正在写想法时不受影响（弹层在 body 上）
            this.scheduleSelbarHide();
            return;
          }
          this.selection = info;
          this.selectionAt = Date.now();
          this.setSel(info);
          /* 开始新的划词 = 离开上一段交互：浮层（工具条 / 脚注）收掉，
             再把划词条贴到新选区下方。写想法不收——选一段原文再粘进想法
             是常见操作，收掉就等于把正在写的内容丢了。 */
          /* 定住的那张卡例外（2026-11-16）：它是「钉在屏幕上」的，重新选一段
             字不该把它顶掉——读的时候本来就会一路选着看。 */
          const ov = getShellState().overlay;
          if (!ov?.pinned && dismissesOnSelect(ov?.kind)) closeOverlay();
          /* 选中不立刻落笔：移动端要留着系统选区与两端手柄，让用户先把范围
             调准，再点颜色。以前「选中即划」会在长按结束的瞬间落一条，
             想改范围就只能撤销重来。 */
          this.showSelbar(info);
          /* 选中自动划线（桌面端，设置里默认关）：鼠标松手那一刻就落线，
             工具条同时切成「已划线」，色点可以直接改色 */
          if (selOpts?.release) this.autoMarkOnRelease(info);
          /* PDF 划词自动复制链接（设置里默认关）：拖动选区时 selectionchange
             会连发很多次，等手停下来再写剪贴板，否则一路都是中间态 */
          if (this.host.isPdf && shellPrefs().pdfAutoLink) this.schedulePdfLinkCopy(info);
        },
        onAnnotTap: (info) => this.openHighlight(info),
        onNativeHighlights: (entries) => this.handleNativeHighlights(entries),
        onNativeHighlightTap: (info) => this.handleNativeHighlightTap(info),
        /* PDF 视角（旋转 / 双页）按书记住：下次打开还在刚才那个角度 */
        onPdfViewState: (state) => this.savePdfView(state),
        /* PDF 反链：页面上的虚线框由引擎画，这份清单给侧栏「引用」页签 */
        onPdfBacklinks: (rows) => this.publishPdfCites(rows),
        /* 工具栏「复制」：页链接 / 视图链接 / 嵌入 / 本页标注都由壳层拼 */
        onPdfCopy: (kind, info) => this.copyPdfLink(kind, info),
        /* 点页面上的反链框 → 打开来源笔记 */
        onPdfBacklinkTap: (info) => this.openPdfSource(info),
        /* 点文件自带批注 → 就地弹卡 */
        onPdfFileAnnotTap: (info) => this.showFileAnnot(info),
        /* 排版面板里的「识别本页」（扫描件）：识别编排在壳层 */
        onPdfOcr: (page) => this.recognizePage(page),
        /* 跳转历史条数变了：头栏那颗「回到上一处」跟着亮 / 灰。三个引擎都报 */
        onHistoryChange: (count) =>
          this.headerEls.get('history')?.classList.toggle('is-off', count === 0),
        /* 漫画：按书还原视角，视角变了按书落盘（不进全局 prefs） */
        mangaView: book.mangaView,
        onMangaViewState: (state) => this.saveMangaView(state),
        /* 按书排版：本书已固化时面板显示「恢复设置页排版」，点了清掉覆盖 */
        hasBookLayout: () => this.hasBookLayout(),
        onResetBookLayout: () => this.resetBookLayout(),
        /* 脚注：默认在注释号上方开一小块浮窗，读完接着读。
           设置里选「跳到章末」就退回 foliate 的老行为——我们在同一条链路上
           自己调 goTo，保证两种模式只有一处判断。 */
        onFootnote: (info) => this.handleFootnote(info),
        onReady: (fb, m) => {
          /* 剪藏本：先把底条与计时挂上，再走书目/头栏那一套——后者任何一步
             出岔子都不该让底条消失（它只是阅读页的附属条）。 */
          if (clipBook) {
            this.armClipBook();
            this.rememberClipCounts();
          }
          /* 用户改过名就不再拿文件里的书名覆盖（见 data/book-meta.ts） */
          applyEngineMeta(book, m);
          /* 封面：复用刚解出来的 book 顺手落缓存并回填 coverPath。
             只读书、不开书架的用户也要有这条数据——外部读数据文件时，
             没有它就只能看到一片色块。剪藏本是虚拟书，没有封面可解。
             用户上传替换过封面（R4）时整条跳过：`coverPath` 在有
             `coverEdited` 时表示用户那张图，不能被原书封面缓存盖掉。 */
          const isBaseBook = book.fileRef.format === 'base';
          if (!clipBook && !isBaseBook && book.meta.coverEdited !== true) {
            void ensureCoverFromFoliate(this.api.app, book, fb).then(() => {
              if (book.meta.coverEdited === true) return;
              const path = coverPathOf(book.id);
              if (path && book.meta.coverPath !== path) {
                book.meta.coverPath = path;
                this.api.store.touch();
              }
            });
          }
          /* 先让宿主 updateHeader 把 tab 标题重建成它自己的样子，再写我们
             的章节名：反过来会被 getDisplayText() 的书名盖回去。 */
          this.syncTabTitle();
          this.mountHeader();
          this.publishToc();
          /* EPUB 的反链在挂载完成后再扫：解析 cfi 要这本书的路径，
             太早扫会拿到上一本的书单。PDF 由引擎自己推，这里直接返回。
             扫描结果有缓存（按书路径），开书时清一次，别拿上一次的旧账。 */
          invalidatePdfBacklinks();
          if (!clipBook && !isBaseBook) this.publishEpubCites();
          this.api.store.touch();
          notifyShell();
        },
      });
      /* 视角必须在这里还原（而不是 mount 之前）：旋转要重建页骨架、
         双页要重算适配比例，都得等视图挂好。顺序也不能反——先按书记忆的
         角度/排法摆好，再套全局的翻页/滚动偏好，否则全局偏好会顶着默认值
         先把「双页」冲掉。 */
      this.host.restorePdfView?.(book.pdfView);
      /* 上次在这本书里听到一半：底部给一条「继续听」（2026-11-15）。
         只在同一章才出现——跨章继续要跳章，那是另一件事，不混在这里做。
         放在 mount 之后：章节名与章序都要等引擎挂好才准。 */
      this.maybeShowTtsResume();
      /* 漫画同理：先按书还原方向 / 单双页 / 缩放，再套全局偏好 */
      this.host.restoreMangaView?.(book.mangaView);
      if (this.host.isPdf) {
        this.host.applyPrefs(this.prefs);
        /* 识别结果随书一起进来。顺序要在 start() 之前：晚一步的话，先渲染
           的那几页永远停在「拖动 = 框选」，用户得滚动一下才看见能划词。 */
        this.ocr.reset();
        /* 换书：上一本的条子（进度 / 失败页）不能留在新书上 */
        this.hideOcrBar();
        void this.ocr
          .load()
          .then(() => this.noticeScanned())
          .catch(() => undefined);
      } else if (this.host.isManga) {
        this.host.applyPrefs(this.prefs);
      }
      /* 点按分区要用「可见宽度」当分母：分页器的文档宽度比屏幕大一个量级 */
      this.host.setViewportWidth(
        (this.stage).clientWidth,
        (this.stage).getBoundingClientRect().left,
      );
      /* 重试一次就多挂一条 resize 监听（P3-18）：`registerEvent` 只在 onClose
         时统一摘，重试期间旧监听还在，于是每重试一次就多一次重复回调。 */
      if (!this.resizeBound) {
        this.resizeBound = true;
        this.registerEvent(
          this.api.app.workspace.on('resize', () => {
            const box = this.stage;
            if (box) this.host.setViewportWidth(box.clientWidth, box.getBoundingClientRect().left);
            /* 底栏/状态栏的高度与位置也跟着窗口变（移动端旋转、桌面改缩放） */
            this.syncBottomGap();
          }),
        );
      }
      const pending = this.pendingCfi;
      const pendingSection = this.pendingSection;
      this.pendingSection = -1;
      if (pendingSection >= 0 && this.host.startSection) {
        /* 正文改过（摘要）后重开：按章节落，旧 CFI 的字符偏移已经越界了 */
        await this.host.startSection(pendingSection);
      } else {
        await this.host.start(
          pending || book.reading.position.cfi,
          pending ? 0 : book.reading.position.percent || 0,
        );
      }
      this.pendingCfi = '';
      /* 从跨书搜索点过来：词也要标上。搜索本身是在临时引擎里跑的，
         这里不补一次，落到页面上的就只有一张没有记号的书页。 */
      const query = this.pendingQuery;
      this.pendingQuery = '';
      if (query) this.host.highlightQuery?.(query, pending);
      /* 书本来没开着、从划线 / 书签点过来的：落点同样要闪一下 */
      if (pending) void this.host.pulseAt(pending);
      /* 重读轮次（2026-11-27）：上一轮已读完就开新一轮，没读完继续算同一轮。
         先于 tracker.begin——它内部结算上一段会话时也可能写时间戳。 */
      beginReadthrough(book.reading);
      /* 重试挂载时上一段会话还没结算：begin() 会把它收掉并返回，
         这里必须写回书里，否则统计里凭空少一段（P3-22）。 */
      const carried = this.tracker.begin(book.reading.position.percent);
      if (carried) {
        book.reading.sessions.push({
          ...attachChapter(carried, book.reading.position),
          percent: book.reading.position.percent,
          ...this.sessionTag(),
        });
        book.reading.stats.totalReadTime += carried.durationSeconds;
        book.reading.stats.lastReadTime = Date.now();
        /* 上一段已经结算，旧草稿必须清掉：不清的话下一次心跳前崩溃，
           恢复会拿它再算一遍（统计页也会因此双计）。 */
        delete book.reading.live;
      }
      /* 打卡按增量记：新会话从 0 起算，每 60 秒（以及每次翻页）把差额写进当天 */
      this.lastCheckinElapsed = 0;
      this.startCheckinTimer();
      /* 普通 EPUB 的按章计时从「上次读到的那一章」起算 */
      if (!this.clipHandle) {
        const at = book.reading.position.chapterIndex;
        this.tracker.setChapterKey(typeof at === 'number' ? `ch:${at}` : '');
      }
      if (!book.reading.stats.startReadTime) book.reading.stats.startReadTime = Date.now();
      this.api.store.touch();
      this.refreshAnnotations();
      /* 划线工具有一颗「复习 / 已在复习」：开书时一趟问完这本书的所有划线，
         之后工具条同步渲染就有答案；查到变化时补一次，别等下次开书。 */
      void refreshBookReviewMarks(this.app, book).then((changed) => {
        if (changed && !this.closed) this.syncToolState();
      });
      this.mounted = true;
      this.publishSurface();
    } catch (e) {
      this.mounting = false;
      /* 关掉 tab 时才失败（大书解包要几秒）是正常操作，不该弹一条 6 秒红色
         「开书已取消」让人以为出故障（P2-14）。取消与真失败现在是两种
         错误类型：OpenCancelledError 静默，其余照常报。 */
      if (this.closed || e instanceof OpenCancelledError) return;
      const why = this.openFailureText((e as Error)?.message || '');
      this.renderFault(t('fault.openFailed'), why);
      notify(why, 'error');
      return;
    }
    this.mounting = false;
  }

  /**
   * 引擎抛上来的错误原文是英文（有些是 zip 解析器给的），直接摆给用户
   * 等于没提示。常见的两类转成人话，别的原样保留。
   */
  private openFailureText(raw: string): string {
    if (/not a zip archive/i.test(raw)) return t('manga.err.notZip');
    if (/no images in comic (archive|folder)/i.test(raw)) return t('manga.err.noImages');
    return raw || t('notice.open.unsupported');
  }

  /**
   * 失败态：标题说结论、第二行说原因、动作最多两个，自检信息收在下面。
   *
   * 环境自检那几行是给真机排查用的：手机上最常见的白屏是 iframe 加载不了
   * blob 地址，而那种失败连一条报错都没有。把结论写在这里，截图就能定位。
   */
  private renderFault(title: string, desc: string): void {
    const stage = this.stage;
    if (!stage) return;
    stage.empty();
    /* 打不开的书没有「第几页」：留着上一本的页码会像在报假数 */
    this.lastPageInfo = null;
    this.renderChromeText();
    const diag: FaultDiagLine[] = envSummary(this.host.loadPhase).map((line) => {
      const i = line.indexOf('：');
      return i > 0 ? { k: line.slice(0, i), v: line.slice(i + 1) } : { k: '信息', v: line };
    });
    diag.push({ k: 'iframe·blob', v: '探测中…' });
    const box = el('div', '');
    setHtml(
      box,
      faultHtml({
        icon: 'alert',
        title,
        desc,
        diag,
        actions: [
          { label: '重试', act: 'retry', primary: true },
          { label: '回书架', act: 'back' },
        ],
      }),
    );
    box.querySelector('[data-act="back"]')?.addEventListener('click', () => getShellSource()?.openStudy('library'));
    box.querySelector('[data-act="retry"]')?.addEventListener('click', () => {
      this.mounted = false;
      void this.maybeMount();
    });
    const probeRow = box.querySelector<HTMLElement>('[data-k="iframe·blob"]');
    void probeBlobIframe().then((r) => {
      if (probeRow) setHtml(probeRow, `<span class="k">iframe·blob</span>${r}`);
    });
    stage.appendChild(box);
  }

  /** 解包与渲染期间的占位：说明在忙，不是坏了（不编造百分比） */
  private renderLoading(title: string): void {
    const stage = this.stage;
    if (!stage) return;
    stage.empty();
    /* 换书时先把上一本的页码收走：新书还没定位，旧数字会骗人 */
    this.lastPageInfo = null;
    this.renderChromeText();
    const box = el('div', '');
    setHtml(box, loadingHtml(title));
    stage.appendChild(box);
  }

  /* ─────────────────── 进度与会话 ─────────────────── */

  /**
   * 把这本书的反链清单交给侧栏。
   *
   * 两本书各开一个 tab 时，只有当前在读的那本写——侧栏是「这本书」的坐标，
   * 后台那本的引用不该顶掉眼前这本。值没变就不写，省掉一次整页重绘。
   */
  /* ─────────────────── PDF：复制 / 反链 / 文件批注 ─────────────────── */

  /**
   * 工具栏「复制」的四种产出。
   *
   * 引擎只报「哪一页、什么视角」，链接怎么拼是壳层的事：书在库里的路径、
   * 别名档位只有这里知道。三条链接都走 PDF++ 兼容的 hash，粘进笔记后
   * Obsidian 原生 PDF 视图、PDF++ 和本插件都能打开——`bzr=` 是给我们的
   * 精确定位，别人忽略它也不影响跳页。
   */
  private copyPdfLink(
    kind: 'page' | 'view' | 'embed' | 'marks',
    info: { page: number; offset: { left: number; top: number; zoom: number } },
  ): void {
    const book = this.book;
    if (!book) return;
    const page = Math.max(1, Math.floor(Number(info.page) || 1));
    if (kind === 'marks') {
      this.copyPageMarks(book, page);
      return;
    }
    const label = pdfDisplayLabel(shellPrefs().pdfLinkLabel, { title: book.meta.title, page });
    const path = book.fileRef.vaultPath;
    /* 嵌入只带页码：Obsidian 原生视图会把多出来的参数当噪声，
       而嵌入本来就是「看这一页」，不需要页内偏移。 */
    if (kind === 'embed') {
      this.writeClipboard(`![[${path}#page=${page}]]`);
      return;
    }
    const offset =
      kind === 'view'
        ? {
            left: Math.round(info.offset.left) || null,
            top: Math.round(info.offset.top) || null,
            zoom: Number(info.offset.zoom) || null,
          }
        : undefined;
    const sub = pdfSubpathOf({ page, offset, locator: pdfPageLocator(page) });
    this.writeClipboard(`[[${path}#${sub}|${label}]]`);
  }

  /**
   * 本页标注 → 一段 callout。
   *
   * 不列成 `- [[长链接|原文]]`：粘进笔记是要读的，一串 hash 会把正文淹掉。
   * 想回到原文再点对应的划线；这里先保住「哪本书、哪一页、写了什么」。
   */
  private copyPageMarks(book: ReaderBook, page: number): void {
    const rows = highlightsOf(book).filter((h) => pdfLocatorPage(h.cfiRange ?? '') === page);
    if (!rows.length) {
      notify(t('pdf.copy.marksEmpty'), 'info');
      return;
    }
    const title = book.meta.title || t('pdf.label.untitled');
    const lines = [`> [!quote] ${t('pdf.label.titlePage', { title, n: String(page) })}`];
    for (const h of rows) {
      const text = String(h.text ?? '').replace(/\s+/g, ' ').trim();
      if (text) lines.push(`> ${text}`);
      const note = String(h.comment ?? '').replace(/\r?\n/g, '\n> ').trim();
      if (note) lines.push('>', `> **${t('side.ideaTag')}** ${note}`);
    }
    this.writeClipboard(lines.join('\n'));
  }

  /**
   * 复制图片降级：环境不支持 ClipboardItem 时，把图存进库里的 `_导出` 目录，
   * 再把 `![[路径]]` 写到剪贴板——用户粘到笔记里就是一张图，不静默失败。
   */
  private async saveImageToVault(src: string): Promise<boolean> {
    try {
      const resp = await window.fetch(src);
      const blob = await resp.blob();
      /* 目录名用英文，避免新增硬编码中文（门禁按字符串计，目录名也会被算） */
      const dir = '_export';
      const adapter = this.api.app.vault.adapter;
      if (!(await adapter.exists(dir))) await adapter.mkdir(dir).catch(() => undefined);
      const ext = (blob.type.split('/')[1] || 'png').replace(/[^a-z0-9]/gi, '') || 'png';
      const path = normalizePath(`${dir}/bz-image-${Date.now()}.${ext}`);
      await adapter.writeBinary(path, await blob.arrayBuffer());
      const link = `![[${path}]]`;
      const cp = navigator.clipboard;
      if (!cp) return false;
      await cp.writeText(link);
      return true;
    } catch {
      return false;
    }
  }

  /** 把放大的这张图送进 bz 的图版录入（AI 读图生成文献笔记） */
  private saveImageAsPlate(src: string): void {
    /* 图多半是书页内联的 data URL；blob: 地址要先转成 data URL，
       bz 那头只认 data URL（走它自己的图片校验与上限）。 */
    const send = (dataUrl: string): void => {
      const r = openBzImageNote(probeBz(this.api.app), dataUrl);
      if (!r.ok && r.message) notify(r.message, 'error');
    };
    if (src.startsWith('data:')) {
      send(src);
      return;
    }
    void window.fetch(src)
      .then((resp) => resp.blob())
      .then(
        (blob) =>
          new Promise<string>((resolve, reject) => {
            const fr = new FileReader();
            fr.onload = () => resolve(typeof fr.result === 'string' ? fr.result : '');
            fr.onerror = () => reject(new Error('read failed'));
            fr.readAsDataURL(blob);
          }),
      )
      .then(send)
      .catch(() => notify(t('image.plate.failed'), 'error'));
  }

  private writeClipboard(text: string): void {
    if (!text) return;
    const cp = navigator.clipboard;
    if (!cp) {
      notify(t('notice.copy.failed'), 'error');
      return;
    }
    void cp.writeText(text).then(
      () => notify(t('notice.copy.ok')),
      () => notify(t('notice.copy.failed'), 'error'),
    );
  }

  /**
   * 点页面上的反链框 → 打开写这条引用的笔记。
   *
   * 按住 Ctrl / ⌘ 开在新标签：跳出去看笔记是常事，把当前页顶掉就回不来了。
   */
  private openPdfSource(info: { sourcePath: string; event: MouseEvent }): void {
    const file = this.api.app.metadataCache.getFirstLinkpathDest(info.sourcePath, '');
    if (!file) {
      notify(t('pdf.backlink.gone'), 'error');
      return;
    }
    const mod = !!info.event?.metaKey || !!info.event?.ctrlKey;
    const leaf = mod ? this.api.app.workspace.getLeaf('tab') : this.api.app.workspace.getLeaf(false);
    void leaf.openFile(file);
  }

  /**
   * 点 PDF 文件里自带的批注 → 就地弹一小张卡。
   *
   * 不进浮层：批注是「这一句旁边有话说」，看一眼就该收，开全屏浮层等于
   * 把读者从这一页拽走。点别处 / 再点一下同一处都收起。
   */
  private showFileAnnot(info: { contents: string; author: string; anchor: Rect }): void {
    this.hideFileAnnot();
    const root = this.rootEl;
    if (!root) return;
    const card = createDiv();
    card.className = 'bzr-fa-card';
    const head = createDiv();
    head.className = 'bzr-fa-h';
    head.textContent = info.author ? t('pdf.fileannot.by', { name: info.author }) : t('pdf.fileannot.note');
    const body = createDiv();
    body.className = 'bzr-fa-b';
    body.textContent = info.contents || t('pdf.fileannot.empty');
    card.append(head, body);
    root.appendChild(card);
    const rootRect = root.getBoundingClientRect();
    const box = card.getBoundingClientRect();
    const pos = anchoredPlacement(
      {
        left: info.anchor.left - rootRect.left,
        top: info.anchor.top - rootRect.top,
        width: info.anchor.width,
        height: info.anchor.height,
      },
      { width: box.width, height: box.height },
      { width: rootRect.width, height: rootRect.height },
      isMobileEnv() ? 'below' : 'above',
    );
    card.style.left = `${pos.left}px`;
    card.style.top = `${pos.top}px`;
    this.faCard = card;
    /* 点卡片以外的地方收起。用捕获阶段，免得被正文的「点一下翻页」吞掉 */
    const off = (ev: MouseEvent): void => {
      if (card.contains(ev.target as Node)) return;
      document.removeEventListener('pointerdown', off, true);
      this.hideFileAnnot();
    };
    window.setTimeout(() => document.addEventListener('pointerdown', off, true), 0);
  }

  private hideFileAnnot(): void {
    this.faCard?.remove();
    this.faCard = null;
  }

  private publishPdfCites(rows: CiteRow[]): void {
    const book = this.book;
    if (!book) return;
    /* 引擎给的是 PDF++ 的颜色名（Yellow / Red…），侧栏要 CSS 颜色。
       在这里折一次，别让渲染层去认识 PDF++ 的色名表。 */
    const styled = rows.map((row) => {
      const named = pdfColorFromName(row.color);
      return named ? { ...row, color: colorCss(named) } : { page: row.page, sourcePath: row.sourcePath, label: row.label };
    });
    /* 先自己留一份：两本书各开一个 tab 时，后台那本只记不写，等切回来再补 */
    this.cites = styled;
    const cur = getShellState();
    /* 严格比对：库里同时开着两本书时，后挂载的那本不能把先开那本的引用
       顶掉——侧栏画的是「眼前这本」，不是「最后加载的那本」。 */
    if (cur.bookId !== book.id) return;
    if (!sameCites(cur.cites, styled)) setShellState({ cites: styled });
  }

  /**
   * EPUB 的反链：从链接索引里捞「谁引了这本书的哪一句」。
   *
   * EPUB 引擎不上报这份数据（PDF 那份同时用来在页面上画虚线框，
   * EPUB 没有页面框），所以视图自己按书的路径扫。扫描结果由
   * `collectPdfBacklinks` 缓存，链接索引一动就作废重算。
   */
  private publishEpubCites(): void {
    const book = this.book;
    if (!book || this.host.isPdf || this.host.isBase) return;
    const hits = epubBacklinkHits(
      collectPdfBacklinks(this.api.app, book.fileRef.vaultPath),
      book.fileRef.vaultPath,
    );
    const rows: CiteRow[] = hits.map((h) => ({
      sourcePath: h.sourcePath,
      label: h.label,
      locator: h.cfi,
      chapter: h.chapter,
      pct: h.pct,
      text: h.text,
    }));
    this.cites = rows;
    const cur = getShellState();
    if (cur.bookId !== book.id) return;
    if (!sameCites(cur.cites, rows)) setShellState({ cites: rows });
  }

  /**
   * 链接索引变动后重算 EPUB 反链（防抖）。
   *
   * `resolved` 一次保存能连发好几下；每一下都全库扫一遍（几万篇笔记的库）
   * 会把翻页卡出顿挫。等它安静下来再算。PDF 由引擎自己刷新，不掺和。
   */
  private scheduleEpubCites(): void {
    if (this.host.isPdf || this.host.isBase) return;
    if (this.citesTimer !== null) window.clearTimeout(this.citesTimer);
    this.citesTimer = window.setTimeout(() => {
      this.citesTimer = null;
      if (this.closed) return;
      /* 链接索引已经变了：作废扫描缓存再算，否则拿到的是上一次的清单 */
      invalidatePdfBacklinks();
      this.publishEpubCites();
    }, 250);
  }

  /**
   * 按书记住 PDF 的版面（旋转 / 双页 / 缩放档 / 翻页）。
   *
   * 只在值真的变了时落盘：`onPdfViewState` 在每次转角度、切排法时都会响，
   * 没变也写就是每点一下就 `touch()` 一次存储。
   * 第一次动任一项时四项整套写入（全局固化），之后本书独立于设置页默认。
   */
  private savePdfView(state: import('../engine/pdf/view').PdfViewState): void {
    const book = this.book;
    if (!book) return;
    const pv = normalizePdfView(state);
    if (!pv) return;
    const cur = book.pdfView;
    if (
      cur &&
      cur.rotation === pv.rotation &&
      cur.spread === pv.spread &&
      cur.zoom === pv.zoom &&
      cur.flow === pv.flow
    ) {
      return;
    }
    book.pdfView = pv;
    this.prefs = withBookLayout(pickPrefs(this.api.store.get(), isMobileEnv()), book, isMobileEnv());
    this.api.store.touch();
  }

  /** 漫画视角按书记住：只在真的变了时落盘，避免每翻一页都 touch 一次存储 */
  private saveMangaView(state: MangaViewState): void {
    const book = this.book;
    if (!book) return;
    const next = normalizeMangaView(state);
    if (!Object.keys(next).length) return;
    book.mangaView = { ...(book.mangaView ?? {}), ...next };
    this.api.store.touch();
  }

  /** 本书有没有固化过的排版覆盖（PDF / 漫画面板的恢复按钮据此显隐） */
  private hasBookLayout(): boolean {
    const book = this.book;
    if (!book) return false;
    if (this.host.isPdf) return !!book.pdfView;
    if (this.host.isManga) return hasMangaLayoutOverride(book.mangaView);
    return hasBookTypography(book, isMobileEnv());
  }

  /**
   * 面板点了「恢复设置页排版」：清掉本书覆盖（不动另一平台 / 阅读位置），
   * 再按设置页全局值重新应用当前视图。
   */
  private resetBookLayout(): void {
    const book = this.book;
    if (!book) return;
    const mobile = isMobileEnv();
    if (this.host.isPdf) {
      if (!book.pdfView) return;
      delete book.pdfView;
    } else if (this.host.isManga) {
      const cur = book.mangaView;
      if (!hasMangaLayoutOverride(cur)) return;
      /* 读到第几页 / 第几格不是排版，恢复后要继续停在那里 */
      const keep = mangaPositionOnly(cur);
      if (keep.page !== undefined || keep.panel !== undefined) book.mangaView = keep;
      else delete book.mangaView;
    } else {
      return;
    }
    this.api.store.touch();
    this.prefs = withBookLayout(pickPrefs(this.api.store.get(), mobile), book, mobile);
    this.host.resetBookLayout?.(this.prefs);
  }

  private saveRelocate(info: RelocateInfo): void {
    const book = this.book;
    if (!book) return;
    const chapterChanged =
      (typeof info.chapterIndex === 'number' && info.chapterIndex >= 0 && info.chapterIndex !== this.lastChapterIndex) ||
      (!!info.chapterTitle && info.chapterTitle !== this.lastChapterTitle);
    /* 位置写入统一走 schema.recordPosition：顺带把被顶掉的旧位置存进
       lastPosition（冗余字段，给未来的「返回上一处」用）。 */
    recordPosition(book.reading, {
      percent: info.percent,
      cfi: info.cfi,
      chapterIndex: info.chapterIndex,
      chapterTitle: info.chapterTitle,
      chapterHref: info.chapterHref,
    });
    this.lastPercent = info.percent;
    if (info.cfi) this.lastCfi = info.cfi;
    /* 高亮不用在这里重画：它挂在 Range 上跟文字走，翻页由浏览器跟着挪。
       但要记一笔「这次翻页是读者自己点的」——程序跟随翻的页不算，否则
       朗读会把自己刚翻的位置当成用户意图，跟着就不动了。 */
    if (!this.ttsRevealing) this.ttsManualTurnAt = Date.now();
    /* 「引用」页签的「只看本页」要知道眼前是第几页。翻一页就整页广播一次
       会把侧栏重绘得很勤，所以常态只静默写入；只有开关真的开着、人又正
       看着引用页签时，才广播一次让列表跟着翻。 */
    if (this.host.isPdf) {
      const page = pdfLocatorPage(info.cfi ?? '') ?? 0;
      const cur = getShellState();
      if (page > 0 && cur.bookId === book.id && cur.pdfPage !== page) {
        if (RT.citesOnlyPage && cur.sideTab === 'cites') setShellState({ pdfPage: page });
        else setStateQuiet({ pdfPage: page });
      }
    }
    if (info.chapterTitle) this.lastChapterTitle = info.chapterTitle;
    if (typeof info.chapterIndex === 'number') this.lastChapterIndex = info.chapterIndex;
    book.reading.stats.lastReadTime = Date.now();
    if (!book.reading.stats.startReadTime) book.reading.stats.startReadTime = Date.now();
    /* 读完判定不在这里做了（2026-11-27）：滑到最后一页只是「到末页」，
       不等于读完。要末页再往后翻一次、弹结束界面确认，见 userNavigate。 */
    /* 进度不再写 `book.updatedAt`（A-15）：跨设备合并按 updatedAt 取整本，
       翻一页就刷新它会让另一台设备刚写的标注整份丢掉。标注改的是
       `notesUpdatedAt`（data/notes.ts），两条时间线互不覆盖。 */
    /* href 是唯一能定位目录行的字段：label 会重复（每个部分下都有「-1-」），
       只传 label 会让同名章节一起亮。 */
    if (info.chapterTitle || info.chapterHref) {
      patchToc({ activeLabel: info.chapterTitle, activeHref: info.chapterHref });
    }
    this.lastPct = info.percent;
    /* 页码：数字先存下来（设置里切口径时不用等下一次翻页），再画右下角。
       引擎已经把本章 / 全书两种口径都整理好了（见 engine/page-info.ts）。 */
    this.lastPageInfo = {
      pageInChapter: info.pageInChapter,
      pagesInChapter: info.pagesInChapter,
      bookPage: info.bookPage,
      bookPages: info.bookPages,
    };
    /* 页码要贴着正文右缘：宽屏时正文区居中、分页器还有列间距，
       只按页边距算会偏到屏幕边上。引擎量出真实距离，这里写成变量。
       章节名在左上角，同一套算法取左边。 */
    const inset = this.host.contentRightInset?.() ?? 0;
    if (inset > 0) this.rootEl?.style.setProperty('--bzr-page-right', `${inset}px`);
    const leftInset = this.host.contentLeftInset?.() ?? 0;
    if (leftInset > 0) this.rootEl?.style.setProperty('--bzr-page-left', `${leftInset}px`);
    this.renderChromeText();
    /* 头栏标题是「现在读到哪」：换章才重写，同章翻页不碰 DOM（翻页是热路径） */
    if (chapterChanged) this.syncHeaderTitle();
    /* 剪藏本：换章就切计时目标、未读的顺手标已读（只在这本书里有 handle） */
    if (chapterChanged) this.onClipChapter(info.chapterHref || '', info.chapterIndex);
    /* 普通 EPUB：换章时把上一章的秒数结账（剪藏本有自己的 sink，跳过） */
    if (chapterChanged && !this.clipHandle) this.flushChapterSeconds(info.chapterIndex ?? -1);
    this.renderProbe();
    /* 每翻一页都可能换到「有书签 / 没书签」的页：图标亮不亮得跟着走 */
    this.syncToolState();
    this.tracker.touch(info.percent);
    /* 只有用户真的翻过页才落盘（B14）：初次定位写的是「上次读到哪」，
       不是这次的进度。落盘统一放在第一次翻页之后——那一次 relocate
       会把内存里这份（含定位结果）一起写下去，不会丢。
       朗读自动续读也算用户的意图（人按了朗读），走 userTurned。 */
    if (this.userTurned) {
      /* 翻页时顺手结算打卡：不靠 60 秒定时器等，翻得快也能实时涨 */
      this.flushCheckin();
      this.api.store.touch();
      this.publishSurface();
    }
    /* 每翻一页都广播会让侧栏与书架全量重建（书架是整面封面墙），手机上掉帧。
       换章/百分比变化且过节流窗口才通知；落盘仍然每次都做。 */
    const now = Date.now();
    if (
      shouldNotifyRelocate({
        now,
        lastAt: this.lastNotifyAt,
        lastPct: this.lastNotifiedPct,
        pct: info.percent,
        chapterChanged,
      })
    ) {
      this.lastNotifyAt = now;
      this.lastNotifiedPct = info.percent;
      notifyShell();
    }
  }

  /* ─────────────────── 标注 · 书签 ─────────────────── */

  /* 这里曾经有一个 `createHighlight()`：注释写着「由 shell/actions 调用」，
     实际上没有任何调用方——落笔走的是 actions 里的 `selpen` → `addHighlight`。
     留着一个永不执行的方法只会让人以为「选中即划」在这里实现（2026-11-04 删）。 */

  /** 点中已有划线：贴着这条线弹出文字工具框（章节/原文都不重复） */
  private openHighlight(info: { cfiRange: string; anchor: Rect }): void {
    const book = this.book;
    if (!book) return;
    const h = findHighlight(book, info.cfiRange);
    if (!h) return;
    this.hideSelbar();
    openOverlay({ kind: 'hltools', markId: h.id, bookId: book.id, anchor: info.anchor });
  }

  /**
   * 脚注。两条路，一处判断：
   *   popup（默认）→ 注释号上方开浮窗，附一个「跳到原文」
   *   jump         → 直接跳过去，就是 foliate 原来的行为
   * 抓不到正文（章节互链、结构太怪）时引擎自己退回跳转，不再回调 null；
   * 这里的 null 分支只作防御，别重复提示。
   */
  private handleFootnote(info: FootnoteInfo | null): void {
    if (!info) return;
    /* 脚注浮窗已并入基础版：不再按能力位拦截，只看用户偏好 */
    if (this.prefs.footnote === 'jump') {
      this.userTurned = true;
      void this.host.goToHref(info.href);
      return;
    }
    openOverlay({ kind: 'footnote', text: info.text, href: info.href, anchor: info.anchor });
  }

  private toggleBookmark(quiet = false): void {
    const book = this.book;
    if (!book) return;
    if (!this.lastCfi) {
      notify(t('notice.locate.notReady'), 'info');
      return;
    }
    const added = toggleBookmark(book, {
      cfi: this.lastCfi,
      percent: this.lastPercent,
      chapterTitle: this.lastChapterTitle,
    });
    this.api.store.touch();
    /* 图标立刻跟着亮 / 灭：不能等下一次 relocate，那一页可能翻很久 */
    this.syncToolState();
    /* 岛上的动作走内联回执，不再弹 Obsidian 通知（用户明确要求） */
    if (!quiet) notify(added ? t('notice.bookmark.toggledOn') : t('notice.bookmark.toggledOff'), 'info', 1600);
    notifyShell();
    this.publishSurface();
  }

  /** 书页上的划线全部交给引擎重画（引擎只重画当前章节） */
  private refreshAnnotations(): void {
    const book = this.book;
    if (!book) return;
    this.host.setAnnotations(
      highlightsOf(book)
        .filter((h) => !!h.cfiRange)
        .map((h) => ({
          cfiRange: h.cfiRange as string,
          color: colorCss(h.color),
          chapterIndex: h.chapterIndex,
          /* PDF 的标注重开书后要靠原文重新定位；EPUB 忽略这个字段 */
          text: h.text,
        })),
    );
  }

  /** 供 shell/actions 在标注增删后回调（删划线要立刻从书页上消失） */
  refreshAfterNotesChange(): void {
    this.refreshAnnotations();
    this.syncToolState();
  }

  /* ─────────────────── 剪藏本（活书） ───────────────────
   * 三个入口：进章（标已读 + 切计时）、数据变了（换一本并回原位）、
   * 底条（原文 / 存剪藏 / 剪藏笔记 / 剪藏本）。 */

  private armClipBook(): void {
    if (!this.clipSnap || !this.clipHandle) return;
    /* 同一本书只留一个计时器：后开的视图接管，前一个停表停轮询
       （否则同一章秒数被两边各加一遍，时长静默翻倍）。 */
    const bookId = this.book?.id ?? '';
    const prev = clipOwners.claim(bookId, this);
    this.clipOwnerId = bookId;
    prev?.yieldClipBook();
    this.clipClock = new ChapterClock();
    this.clipReported.clear();
    this.clipEmptyNotified = false;
    /* 上一任视图交接时已经把队列发空（yieldClipBook）；这里换新队列防止
       重试挂载时把上一轮的时长再报一次。 */
    this.clipReportQueue = new ClipReportQueue();
    if (this.clipReportTimer !== null) {
      window.clearTimeout(this.clipReportTimer);
      this.clipReportTimer = null;
    }
    this.tracker.setSink((sec) => this.clipClock.add(sec));
    /* 打开书时先认一遍当前章：首拍 relocate 不一定被算成「换章」
       （spine 0 与初始值相同时），底条不能等下一次翻页才出现。 */
    const ch = this.currentClipChapter();
    if (ch) {
      this.clipKey = ch.key;
      this.clipClock.setKey(ch.key);
    }
    /* 头栏四颗要在 snap 就绪后再挂一遍：建壳时剪藏书还没加载完，
       ensureHeaderActions 那一刻拿不到 clipSnap，不会带上这四颗。
       （ensureHeaderActions 幂等：已存在的按 data-bzr-action 复用。） */
    const header = this.containerEl.querySelector<HTMLElement>('.view-header');
    if (header) this.ensureHeaderActions(header);
    this.renderClipBar();
    this.startClipWatch();
  }

  /** 把「几篇 · 几个源」记进书里：书架封面与卡片不用打开书就能显示。 */
  private rememberClipCounts(): void {
    const snap = this.clipSnap;
    const book = this.book;
    if (!snap || !book) return;
    if (
      book.meta.clipArticleCount === snap.articleCount &&
      book.meta.clipSourceCount === snap.sourceCount
    ) {
      return;
    }
    book.meta.clipArticleCount = snap.articleCount;
    book.meta.clipSourceCount = snap.sourceCount;
    this.api.store.touch();
  }

  /** 另一个视图接管了这本书：停表、停轮询，正文照常显示 */
  private yieldClipBook(): void {
    this.stopClipWatch();
    this.flushClipSeconds();
    /* 交接前把攒的秒数发掉：新视图会重建队列，不发就丢了这一段 */
    void this.sendClipReport();
    this.tracker.setSink(null);
    this.clipClock = new ChapterClock();
  }

  /** 当前章：优先按 key，其次按引擎的脊柱序号 */
  private currentClipChapter(): ClipChapter | null {
    const handle = this.clipHandle;
    if (!handle) return null;
    if (this.clipKey) {
      const hit = handle.byKey(this.clipKey);
      if (hit) return hit;
    }
    const idx = this.host.currentChapterIndex;
    return idx >= 0 ? handle.chapters[idx] ?? null : null;
  }

  private startClipWatch(): void {
    this.stopClipWatch();
    this.clipWatch = window.setInterval(() => {
      void this.refreshIfChanged();
    }, 20_000);
  }

  private stopClipWatch(): void {
    if (this.clipWatch !== null) {
      window.clearInterval(this.clipWatch);
      this.clipWatch = null;
    }
  }

  /** 轮询数据版本：变了才重建，没变一个字节都不动 */
  private async refreshIfChanged(): Promise<void> {
    if (this.clipRefreshing || !this.clipSnap || this.closed) return;
    /* 范围改了不算 bz 的数据变化：这里先比一次，不一致直接重建（2026-11-14） */
    const scope = getShellSource()?.settings().clipScope ?? DEFAULT_CLIP_SCOPE;
    if (scope !== this.clipScope) {
      await this.refreshClipBook();
      return;
    }
    const v = await currentClipVersion(this.api.app).catch(() => null);
    if (!v || v === this.clipVersion) return;
    await this.refreshClipBook();
  }

  /**
   * 换一本新的剪藏书，并尽量回到原处。
   *
   * 位置迁移只换 CFI 的脊柱段（章节文件名按文章 key 稳定，章内部分继续有效）；
   * 同一篇文章被删了才退回百分比。
   *
   * `chapterStart`：正文本身改过（生成摘要在章首插了导语）。这时章内字符偏移
   * 全变了，旧 CFI 一个字都不能信——真机上 foliate 解析它会抛 setEnd 越界，
   * 整本书变成「这本书打不开」。直接落到这一篇第一页。
   */
  private async refreshClipBook(opts: { chapterStart?: boolean } = {}): Promise<void> {
    if (this.clipRefreshing || !this.clipHandle || this.closed) return;
    this.clipRefreshing = true;
    const oldHandle = this.clipHandle;
    const oldKey = this.clipKey || oldHandle.byHref(this.host.currentChapterHref())?.key || '';
    const oldChapter = oldKey ? oldHandle.byKey(oldKey) : null;
    const oldIndex = oldKey ? oldHandle.indexOf(oldKey) : -1;
    const oldCfi = this.lastCfi;
    const oldPct = this.lastPct;
    /* 失败时要知道「别拿这个 CFI 重开」：坏 CFI 会再炸一次，从错误页里出不来 */
    let landing: ClipLanding = { cfi: '', section: -1, fraction: oldPct };
    try {
      const scope = getShellSource()?.settings().clipScope ?? DEFAULT_CLIP_SCOPE;
      const snap = await loadClipBook(this.api.app, scope);
      /* 先把「这本书按哪个范围建的」记下来：范围不变但内容没变时走就地同步，
         若不记，下一轮轮询又会判成范围变了，整本书每几秒重建一次。 */
      this.clipScope = scope;
      /* 数据突然一篇都没有（订阅被清空 / 读盘失败）：不要把正在读的书换成
         一本 0 章节的书（那会整屏空白），保留旧书并提示一次。 */
      if (clipBookIsEmpty(snap)) {
        this.noteClipEmpty();
        return;
      }
      /* 只变了已读 / 已剪藏这类状态：就地改，不动排版。
         以前一律重建，标一篇已读就把整本书重排一遍，同一处页码能翻三倍。
         例外：刚生成的摘要改了正文内容，必须重排才能出现（forceClipRebuild）。 */
      if (!this.forceClipRebuild && this.clipSnap && !clipStructureChanged(this.clipSnap, snap)) {
        syncClipChapterMeta(oldHandle, snap);
        this.clipSnap = snap;
        this.clipVersion = snap.version;
        this.clipEmptyNotified = false;
        this.renderClipBar();
        this.publishToc();
        return;
      }
      const handle = makeClipBookForApp(this.api.app, snap, (index, size) =>
        this.host.setSectionSize?.(index, size),
      );
      /* 换书会清掉实测页数；把「同一位置还是同一篇」的那些带过去，
         否则总页数只能拿当前这一章反推（剪藏一篇后 441 → 622）。 */
      const measured = this.host.measuredPages?.() ?? new Map<number, number>();
      const oldKeys = oldHandle.chapters.map((c) => c.key);
      await this.host.reopen?.(handle.book);
      this.host.restoreMeasuredPages?.(
        carryMeasuredPages(
          oldKeys,
          handle.chapters.map((c) => c.key),
          measured,
        ),
      );
      /* 存为剪藏会把 key 从 url: 换成 clip:：按 URL 认回同一篇，别让位置
         漂到相邻一章（真机：停在 417 期，剪藏后跳到 418 期）。 */
      const newKey = migrateClipKey(handle, oldKey, oldChapter?.url ?? '');
      const newIndex = newKey ? handle.indexOf(newKey) : -1;
      landing = clipLanding({ oldCfi, oldIndex, newIndex, oldPct, chapterStart: opts.chapterStart });
      this.clipHandle = handle;
      this.clipSnap = snap;
      this.clipVersion = snap.version;
      this.clipKey = newKey;
      this.clipClock.setKey(newKey);
      this.clipEmptyNotified = false;
      if (landing.section >= 0 && this.host.startSection) {
        await this.host.startSection(landing.section);
      } else {
        await this.host.start(landing.cfi || undefined, landing.fraction);
      }
      oldHandle.destroy();
      this.rememberClipCounts();
      this.renderClipBar();
      this.publishToc();
    } catch {
      /* 热重建失败：`start()` 的清理可能已经把整个 host 视图拆成空壳
         （destroy()），在残壳上再 open 旧书就是「一屏空白」——真机：
         生成摘要后 410 页变 1235 页、正文全白，只能关掉重开。
         这里直接按「重新打开这本书」重来一次（和用户手动重开同一条路），
         位置由 pendingCfi / pendingSection 带回；重开时万一还失败，
         会落到错误页而不是白板。 */
      this.recoverClipBook(landing.cfi, landing.section);
    } finally {
      this.clipRefreshing = false;
      this.forceClipRebuild = false;
    }
  }

  /**
   * 热重建失败后的兜底：整页重开这本书。
   *
   * 不共用 refreshClipBook 的 reopen：start() 一旦超时会先 destroy() 掉
   * host 里的视图，那个 host 已经不能再用（destroyed=true），reopen 只会
   * 留下白屏。走 maybeMount 的完整路径——重新 loadClipBook + 新建视图，
   * 和用户手动关掉再打开一模一样；pendingCfi / pendingSection 把位置带回原处。
   *
   * **绝不把已经失败的 CFI 再喂回去**：能确认坏掉的 CFI 重开一次就是再炸一次，
   * 用户从错误页里出不来。有 section 就按章落（CFI 一律丢掉），没有才用书里
   * 记的位置——而 `host.start` 现在对解析不出来的 CFI 也有兜底（退到章首）。
   */
  private recoverClipBook(cfi: string, section = -1): void {
    this.stopClipWatch();
    try {
      this.clipHandle?.destroy();
    } catch {
      /* 旧书回收失败不拦重开 */
    }
    this.clipHandle = null;
    this.clipSnap = null;
    this.clipKey = '';
    this.clipVersion = '';
    this.forceClipRebuild = false;
    this.mounted = false;
    this.mounting = false;
    this.pendingSection = section;
    /* 按章落时 CFI 一律丢掉；没有章节可依才退回书里记的位置 */
    this.pendingCfi = section >= 0 ? '' : cfi;
    void this.maybeMount();
  }

  /** 剪藏本突然读不到文章：只提示一次，别每 20 秒刷一条 */
  private noteClipEmpty(): void {
    if (this.clipEmptyNotified) return;
    this.clipEmptyNotified = true;
    notify(t('clip.err.empty'), 'info');
  }

  /** 进章：切计时目标 + 未读的标已读（href 优先，拿不到按脊柱序号认） */
  private onClipChapter(href: string, index = -1): void {
    const handle = this.clipHandle;
    if (!handle) return;
    const ch = (href ? handle.byHref(href) : null) ?? (index >= 0 ? handle.chapters[index] : null);
    if (!ch) return;
    if (ch.key !== this.clipKey) {
      this.flushClipSeconds();
      this.clipKey = ch.key;
      this.clipClock.setKey(ch.key);
    }
    this.renderClipBar();
    if (ch.state === 'unread' && !this.clipReported.has(ch.key)) {
      this.clipReported.add(ch.key);
      void markClipChapterRead(this.api.app, ch.key).then((ok) => {
        if (ok) {
          ch.state = 'read';
          this.renderClipBar();
          /* 目录行也要立刻变成已读，别等下一轮 20 秒刷新 */
          this.publishToc();
        }
      });
    }
  }

  /** 把当前章还没结账的秒数写进书的数据（切章 / 关书时调）+ 攒进待上报队列 */
  private flushClipSeconds(): void {
    /* 先结算「上次整拍到现在」：只 take 整拍的话，停 20 秒切走只记 15 秒、
       停 5 秒切走记 0 秒（真机：连续 3 章各停 5 秒，只有前一章记到 15 秒）。 */
    this.tracker.settle();
    const tick = this.clipClock.take();
    if (!tick) return;
    const ch = this.clipHandle?.byKey(tick.key) ?? null;
    /* 剪藏本那边也要这份时长：同一笔秒数写两处——书里 chapterSeconds 给
       状态栏 / 断点续读，bz 那边 readSeconds 给剪藏本列表的「· 3 分钟」。 */
    this.queueClipReport(tick.key, tick.seconds, ch);
    if (!this.book) return;
    const reading = this.book.reading;
    reading.chapterSeconds = addChapterSeconds(reading.chapterSeconds || {}, tick.key, tick.seconds);
    this.api.store.touch();
  }

  /** 攒一段待回写的秒数，并保证有一个节流窗口在跑 */
  private queueClipReport(key: string, seconds: number, ch: ClipChapter | null): void {
    if (!key || seconds <= 0) return;
    this.clipReportQueue.add({
      key,
      seconds,
      title: ch?.title ?? '',
      src: ch?.sourceName ?? '',
    });
    if (this.clipReportTimer !== null) return;
    /* 60 秒窗口：一窗口一次批量上报，同篇在这段时间里翻进翻出会合并成一条 */
    this.clipReportTimer = window.setTimeout(() => {
      this.clipReportTimer = null;
      void this.sendClipReport();
    }, CLIP_REPORT_WINDOW_MS);
  }

  /**
   * 现在就发（关书 / 切走 / 窗口到点）。
   *
   * 发失败不重排：剪藏本那边最坏少记一批，书里的 chapterSeconds 已经是准的，
   * 下一次切章会带新的秒数。反过来（失败就塞回队列）会让长期写不进盘的机器
   * 无限攒内存，不值得。
   */
  private async sendClipReport(): Promise<void> {
    if (this.clipReportTimer !== null) {
      window.clearTimeout(this.clipReportTimer);
      this.clipReportTimer = null;
    }
    const batch = this.clipReportQueue.take();
    if (!batch.length) return;
    await reportClipSeconds(this.api.app, batch);
  }

  /**
   * 会话附带的「怎么读、在哪儿读」标记。
   *
   * 统计页的「模式 / 设备」分布靠它；老会话没有这两个字段，读侧按「不知道」
   * 处理，所以这里只在新建会话时写，不改历史数据。
   */
  private sessionTag(): { mode: 'paged' | 'scroll'; device: 'desktop' | 'mobile' } {
    const flow = this.book?.fileRef?.format === 'pdf' ? this.prefs.pdfFlow : this.prefs.flow;
    return {
      mode: flow === 'scroll' ? 'scroll' : 'paged',
      device: isMobileEnv() ? 'mobile' : 'desktop',
    };
  }

  /**
   * 普通 EPUB 的按章计时结账（剪藏本有自己的 sink，不走这里）。
   *
   * `nextIndex >= 0` 表示切到新章：先收上一章，再把表拨到新章；
   * `-1` 表示关书：只收不拨。
   */
  private flushChapterSeconds(nextIndex: number): void {
    if (this.clipHandle) return;
    const book = this.book;
    if (!book) {
      this.tracker.setChapterKey('');
      return;
    }
    this.tracker.settle();
    const tick = this.tracker.takeChapter();
    if (tick) {
      book.reading.chapterSeconds = addChapterSeconds(book.reading.chapterSeconds || {}, tick.key, tick.seconds);
      this.api.store.touch();
    }
    this.tracker.setChapterKey(nextIndex >= 0 ? `ch:${nextIndex}` : '');
  }

  private teardownClip(): void {
    this.stopClipWatch();
    this.flushClipSeconds();
    void this.sendClipReport();
    if (this.clipOwnerId) {
      clipOwners.release(this.clipOwnerId, this);
      this.clipOwnerId = '';
    }
    this.tracker.setSink(null);
    this.clipHandle?.destroy();
    this.clipHandle = null;
    this.clipSnap = null;
    this.clipKey = '';
    this.clipReported.clear();
    this.hideClipActions();
    this.renderStatusClip(null);
  }

  /**
   * 剪藏外壳：头栏四颗的可见性 / 保存态，以及左下角状态栏那一行。
   *
   * 2026-11-13 由底条迁来：动作进头栏（手机进 ⋮），状态进状态栏。
   * 时长不写进状态栏（每 15 秒跳一次太吵），只进 aria-label（悬停可见）。
   */
  private renderClipBar(): void {
    const ch = this.currentClipChapter();
    if (!ch) {
      this.hideClipActions();
      this.renderStatusClip(null);
      return;
    }
    if (!this.clipKey) this.clipKey = ch.key;
    const act = (id: 'clipSave' | 'clipNote' | 'clipPanel'): HTMLElement | undefined =>
      this.headerEls.get(id);
    const saveBtn = act('clipSave');
    if (saveBtn) {
      /* 已保存就不再给「存为剪藏」：留着只会被点成 alreadySaved */
      saveBtn.classList.toggle('is-hidden', ch.state === 'saved');
      saveBtn.classList.toggle('is-busy', this.clipSaving);
    }
    act('clipNote')?.classList.toggle('is-hidden', !ch.notePath);
    act('clipPanel')?.classList.remove('is-hidden');
    this.renderStatusClip(ch);
  }

  /** 离开剪藏书：三颗全部收起（普通 EPUB / PDF 里不该出现） */
  private hideClipActions(): void {
    for (const id of ['clipSave', 'clipNote', 'clipPanel'] as const) {
      this.headerEls.get(id)?.classList.add('is-hidden');
    }
  }

  /** 桌面左下角的状态栏项（只挂一次；视图销毁时在 onClose 摘掉） */
  private ensureStatusClip(): void {
    if (this.statusClipEl) return;
    const doc = (this.containerEl as HTMLElement | undefined)?.ownerDocument;
    if (!doc) return;
    const bar = doc.querySelector<HTMLElement>('.status-bar');
    if (!bar) return;
    const node = bar.createDiv({ cls: 'status-bar-item bzr-status-clip' });
    /* 左下角：左侧是宿主自己的库名 / 同步状态，插在它们前面 */
    bar.prepend(node);
    this.statusClipEl = node;
  }

  /**
   * 状态栏那行「来源 · 已读」。
   *
   * 只放这么短的一段：更长的串（这一章读了 N 分钟）会每 15 秒跳一次。
   * 手机没有状态栏、沉浸时状态栏是我们自己藏起来的，两种情况都不挂；
   * 多个阅读 tab 各挂一个，但只有活动的那本写字（与页码同款，免得并排两段）。
   */
  private renderStatusClip(ch: ClipChapter | null): void {
    const doc = (this.containerEl as HTMLElement | undefined)?.ownerDocument;
    const bar = doc?.querySelector<HTMLElement>('.status-bar');
    const usable =
      !isMobileShell() &&
      !!this.clipSnap &&
      !!bar &&
      !this.immersive &&
      getComputedStyle(bar).display !== 'none' &&
      bar.getBoundingClientRect().height > 0;
    if (!usable) {
      this.statusClipEl?.remove();
      this.statusClipEl = null;
      return;
    }
    this.ensureStatusClip();
    const node = this.statusClipEl;
    if (!node) return;
    if (!ch || !this.isActiveLeaf()) {
      if (node.textContent) node.textContent = '';
      node.removeAttribute('aria-label');
      node.classList.add('is-idle');
      return;
    }
    node.classList.remove('is-idle');
    const stateText =
      ch.state === 'saved' ? t('clip.state.saved') : ch.state === 'read' ? t('clip.state.read') : t('clip.state.unread');
    const text = [ch.sourceName, stateText].filter(Boolean).join(' · ');
    if (node.textContent !== text) node.textContent = text;
  }

  /** 头栏 / ⋮ 里那四颗被点中 */
  private onClipAction(id: HeaderActionId): void {
    const ch = this.currentClipChapter();
    if (!ch) return;
    if (id === 'clipNote') {
      if (ch.notePath) void this.api.app.workspace.openLinkText(ch.notePath, '', false);
      return;
    }
    if (id === 'clipPanel') {
      if (!openClipbookPanel(this.api.app)) notify(t('bz.missing'), 'error');
      return;
    }
    if (id === 'clipSave') {
      if (this.clipSaving || ch.state === 'saved') return;
      this.clipSaving = true;
      this.renderClipBar();
      void saveClipChapter(this.api.app, ch.key)
        .then((r) => {
          if (r.ok || r.code === 'alreadySaved') {
            ch.state = 'saved';
            /* 剪藏刚刚把笔记写出来：立刻把路径补上，「剪藏笔记」那颗图标
               就不用等下一轮 20 秒轮询才出现 */
            if (r.notePath) ch.notePath = r.notePath;
            notify(t('clip.save.done'), 'success');
          } else {
            notify(clipSaveText(r.code), 'error');
          }
          this.clipSaving = false;
          this.renderClipBar();
        })
        .catch(() => {
          this.clipSaving = false;
          this.renderClipBar();
        });
      return;
    }
    if (id === 'clipSummary') {
      if (this.clipSummarizing) return;
      /* 剪藏笔记的摘要来自它自己的 frontmatter（bz 剪藏本里维护）。
         门面只给「还没落地成笔记」的订阅文章生成摘要，这里先分流，
         别让用户点完收到「没有正文」——那会以为文章坏了。 */
      if (ch.notePath) {
        notifyNow(t('clip.summary.clipNote'), 'info');
        return;
      }
      /* 已经有摘要就不重复花一次 AI：内容没变，重算只会得到同一段话。
         想重算的入口在 bz 那边（对剪藏笔记「重新生成当前剪藏摘要」）。 */
      if (ch.summary) {
        notifyNow(t('clip.summary.exists'), 'info');
        return;
      }
      this.clipSummarizing = true;
      this.renderClipBar();
      /* 生成要十几秒：进度条常驻到出结果（默认 3 秒就消失，看着像没点上）。
         出结果时由这里亲手收掉——绝不能留一条只能手动点的通知挂着。 */
      this.dismissClipSummaryNotice();
      this.clipSummaryNotice = notify(t('clip.summary.running'), 'info', 0);
      void summarizeClipChapter(this.api.app, ch.key)
        .then((r) => {
          this.dismissClipSummaryNotice();
          if (r.ok && r.summary) {
            /* 先进内存：这一轮重建用新快照，用户在摘要还没落盘时翻页也能看到 */
            ch.summary = r.summary;
            /* 这颗按钮和通知的位置几乎重合：鼠标压着，宿主的倒计时永远不走。
               用 notifyNow 自己掐表，3 秒后无条件收掉。 */
            notifyNow(t('clip.summary.done'), 'success');
            /* 摘要改了正文内容（章首多一段导语），两个后果：
               1) 就地同步不会重渲染这一章 → 强制换一次书；
               2) 章内字符偏移全变，旧 CFI 一解析就越界 → 落到这一篇第一页。 */
            this.forceClipRebuild = true;
            void this.refreshClipBook({ chapterStart: true });
          } else {
            notifyNow(clipSummaryText(r.code), 'error');
          }
          this.clipSummarizing = false;
          this.renderClipBar();
        })
        .catch(() => {
          this.dismissClipSummaryNotice();
          this.clipSummarizing = false;
          this.renderClipBar();
        });
    }
  }

  /** 收掉「正在生成摘要」那条常驻通知（重复调用无害） */
  private dismissClipSummaryNotice(): void {
    try {
      this.clipSummaryNotice?.hide();
    } catch {
      /* 通知已经自己没了：不拦流程 */
    }
    this.clipSummaryNotice = null;
  }

  async settle(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    /* 在跑的那次全书搜索立刻作废：它对每一条命中都会回调界面 */
    this.searchGen += 1;
    /* 摘要进度条是常驻的：关 tab 时必须收掉，否则它会一直留在屏幕上 */
    this.dismissClipSummaryNotice();
    this.stopCheckinTimer();
    /* 两本书各开一个 tab 时，关掉 A 不该把 B 的目录一起清空——
       目录快照是全局一份，只认自己那本。 */
    if (this.book && getToc()?.bookId === this.book.id) clearToc();
    if (this.book?.fileRef?.format === 'base') {
      clearBaseHighlights(this.book.id);
      notifyShell();
    }
    this.hideSelbar();
    const book = this.book;
    if (book) {
      const session = this.tracker.end();
      /* 普通 EPUB：把最后一章的尾巴结掉（结算完 takeChapter 不会拿到 0） */
      if (!this.clipHandle) this.flushChapterSeconds(-1);
      /* 剪藏本：会话最后一拍已经进了章节时钟，这里结账并清池 */
      this.teardownClip();
      if (session) {
        book.reading.sessions.push({
          ...attachChapter(session, book.reading.position),
          percent: book.reading.position.percent,
          ...this.sessionTag(),
        });
        book.reading.stats.totalReadTime += session.durationSeconds;
        book.reading.stats.lastReadTime = Date.now();
      }
      /* 正式会话已经进 sessions，草稿必须清掉：留着它下次启动会再收一遍，
         统计里就会多算一份。 */
      delete book.reading.live;
      /* BSP：这本书的卡先撤掉；别的 tab 还开着别的书时，它会继续上岛 */
      this.api.surface?.clear(this.bookId || book.id);
      /* 打卡收尾：把本次会话里还没记进当天的那一段补上。
         口径是 tracker 的「活跃已读秒数」，与 sessions 统计同源——
         以前在这里按 session.durationSeconds 记一次，但 session 只在关 tab 时
         才产生，开着 tab 读一整天，checkins 永远是 0。 */
      const total = this.tracker.elapsedSeconds;
      const rest = total - this.lastCheckinElapsed;
      if (rest > 0) {
        addCheckin(this.api.store.get(), rest, Date.now());
        this.lastCheckinElapsed = total;
      }
      book.updatedAt = Date.now();
    }
    /* 强制写：这段会话是刚刚在内存里加的，没有经过 touch()；用普通 flush
       会因 `!dirty` 早退，最后一段阅读时长就永远落不了盘。 */
    await this.api.store.flush(true).catch(() => undefined);
    await this.host.destroy().catch(() => undefined);
  }

  /** 外部（书架 · 设置页）改排版：整份覆盖并立即重排 */
  updatePrefs(next: ReaderPrefs): void {
    const prev = this.prefs;
    /* 设置页给的是全局值；这本书调过排版就以书级快照为准 */
    this.prefs = withBookLayout(normalizePrefs(next), this.book, isMobileEnv());
    /* 设置页改常亮开关：立即生效，不用关书重开 */
    void (this.prefs.keepAwake ? this.wakeLock.enable() : this.wakeLock.disable());
    this.host.applyPrefs(this.prefs);
    /* 副卷是另一份引擎、另一份样式：只给主卷 push 的话，调字号/行距/主题
       时并排的右半边一直不动，看起来像「设置只对左半边生效」。 */
    this.host2?.applyPrefs(this.prefs);
    /* 设置页改「单页 / 双页」：值真的变了才动当前这本，并记进这本书。
       打开书时不走这里，所以全局默认不会冲掉每本书自己的记忆。 */
    if (this.host.isPdf && prev.pdfSpread !== this.prefs.pdfSpread) {
      this.host.pdfUi?.setSpread(this.prefs.pdfSpread);
    }
    this.api.store.touch();
    this.applyChrome();
    /* 头栏图标的顺序 / 显隐也是偏好：改完立刻重挂，不用等切 tab */
    this.mountHeader();
  }

  /* ─────────────────── 打卡结算 ─────────────────── */

  /** 把「自上次记账以来 tracker 新增的已读秒数」写进当天 */
  private flushCheckin(heartbeat = false): void {
    if (!this.tracker.isRunning) return;
    /* 同拍把进行中会话写进数据并落盘（2026-12-08）：强杀 / 后台回收后
       下次启动靠 data/live-session.ts 把这一段补回来。
       只在心跳这一拍写：翻页也会调到这里，每翻一页落一次盘会变成
       移动端每页一次 IO。 */
    if (heartbeat) {
      this.persistLive();
      this.publishSurface();
    }
    const elapsed = this.tracker.elapsedSeconds;
    const delta = elapsed - this.lastCheckinElapsed;
    if (delta < 30) return;
    addCheckin(this.api.store.get(), delta, Date.now());
    this.lastCheckinElapsed = elapsed;
  }

  /**
   * 把进行中的会话草稿写进数据（2026-12-08）。
   *
   * 以前时长只在关书时结算，强杀 / 安卓后台回收 / 崩溃就整段丢。
   * 这里每 60 秒（与打卡同一拍）写一份快照并 `touch()`——最多丢最后一分钟，
   * 剩下的下次启动由 data/live-session.ts 收成正式会话。
   */
  private persistLive(): void {
    const book = this.book;
    if (!book || !this.tracker.isRunning) return;
    const snap = this.tracker.snapshot(book.reading.position.percent);
    if (!snap || snap.seconds <= 0) return;
    const pos = book.reading.position;
    if (typeof pos.chapterIndex === 'number') snap.chapterIndex = pos.chapterIndex;
    if (pos.chapterTitle) snap.chapterTitle = pos.chapterTitle;
    book.reading.live = { ...snap, ...this.sessionTag() };
    /* 阅读中书架 / 统计的「最后阅读时间」也跟着走，不然要等关书才更新 */
    book.reading.stats.lastReadTime = Math.max(book.reading.stats.lastReadTime || 0, snap.lastActive);
    this.api.store.touch();
  }

  /* ─────────────────── BSP v1：灵动岛状态卡 ─────────────────── */

  /**
   * 把「现在读到哪」收成一份快照。岛只展示，不改数据。
   * `startedAt` 给岛自己走秒用——不必每秒发一条消息。
   */
  surfaceState(): import('../integration/surface').ReaderSurfaceState | null {
    const book = this.book;
    if (!book || !this.mounted || this.closed) return null;
    const data = this.api.store.get() as {
      checkins?: Record<string, number>;
      goal?: number;
    };
    const goal = data.goal || 18;
    const stats = checkinStats(data.checkins, goal);
    const pos = book.reading.position;
    const running = this.tracker.isRunning;
    const notes = book.notes;
    const highlights = Array.isArray(notes?.highlights) ? notes.highlights : [];
    const bookmarks = Array.isArray(notes?.bookmarks) ? notes.bookmarks : [];
    const lastQuote = [...highlights].sort((a, b) => b.createdAt - a.createdAt)[0];
    const tts = this.ttsProgressOf();
    const task = this.ttsProgState;
    const taskLive = task && (task.stage === 'queue' || task.stage === 'synth' || task.stage === 'pack');
    const ocrStage = this.ocrBarStage;
    const week: number[] = [];
    for (let i = 6; i >= 0; i -= 1) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      week.push(Math.floor((Number(data.checkins?.[dayKey(d)]) || 0) / 60));
    }
    const percent = typeof pos.percent === 'number' ? pos.percent : 0;
    return {
      bookId: book.id,
      title: book.meta.title || t('common.untitled'),
      author: book.meta.author || '',
      chapterTitle: pos.chapterTitle || '',
      percent,
      seconds: running ? this.tracker.elapsedSeconds : this.surfacePausedSeconds,
      startedAt: running ? this.tracker.startedAt : 0,
      running,
      speaking: this.speaking || this.ttsOpening,
      todayMinutes: stats.todayMinutes,
      goalMinutes: Number(data.goal) || 18,
      streak: stats.streak,
      coverPath: String(book.meta.coverPath || coverPathOf(book.id) || ''),
      weekMinutes: week,
      todayDone: stats.todayDone,
      leftMinutes: stats.leftMinutes,
      monthDays: stats.monthDays,
      bookmarkCount: bookmarks.length,
      highlightCount: highlights.length,
      ttsIndex: tts?.index,
      ttsTotal: tts?.total,
      ttsTask: taskLive && task
        ? {
            kind: task.kind,
            stage: task.stage,
            done: task.done,
            total: task.total,
            chapter: task.chapter,
            chapters: task.chapters,
            reason: task.reason,
          }
        : null,
      ocr: ocrStage?.kind === 'running' ? { done: ocrStage.done, total: ocrStage.total } : null,
      lastQuote: lastQuote
        ? { text: lastQuote.text, chapter: lastQuote.chapterTitle || '', at: lastQuote.createdAt }
        : null,
      ended: percent >= 0.999,
    };
  }

  private publishSurface(): void {
    const surface = this.api.surface;
    if (!surface) return;
    const state = this.surfaceState();
    if (state) surface.publish(state);
  }

  /**
   * 岛上的动作落回阅读视图。返回 false = 这一步在当前状态不成立，
   * 岛会在卡里显示一句内联提示，不弹 Obsidian 通知。
   */
  surfaceAct(action: string): boolean {
    if (this.closed) return false;
    switch (action) {
      case 'pause':
        if (this.speaking || this.ttsOpening || this.ttsPlayer || this.offlinePlayer) {
          this.stopTts();
          window.setTimeout(() => this.publishSurface(), 300);
        } else {
          this.pauseReading();
        }
        return true;
      case 'resume':
        this.resumeReading();
        return true;
      case 'bookmark':
        this.toggleBookmark(true);
        this.publishSurface();
        return true;
      case 'tts-prev':
      case 'tts-next': {
        const player = this.ttsPlayer;
        if (!player) return false;
        if (action === 'tts-prev') player.prev();
        else player.next();
        window.setTimeout(() => this.publishSurface(), 300);
        return true;
      }
      case 'focus':
        this.toggleImmersive(undefined, true);
        return true;
      default:
        return false;
    }
  }

  /** 暂停计时：把这一段结算成正式会话，关掉心跳；书还开着，随时能续 */
  private pauseReading(): void {
    const book = this.book;
    if (!book || !this.tracker.isRunning) return;
    this.flushCheckin(true);
    const session = this.tracker.end();
    if (session) {
      book.reading.sessions.push({
        ...attachChapter(session, book.reading.position),
        percent: book.reading.position.percent,
        ...this.sessionTag(),
      });
      book.reading.stats.totalReadTime += session.durationSeconds;
      book.reading.stats.lastReadTime = Date.now();
      this.surfacePausedSeconds = this.tracker.elapsedSeconds;
    }
    delete book.reading.live;
    this.stopCheckinTimer();
    this.api.store.touch();
    this.publishSurface();
  }

  /** 继续：新开一段会话，打卡从 0 起算（已记过的不会重算） */
  private resumeReading(): void {
    const book = this.book;
    if (!book || this.tracker.isRunning) return;
    this.tracker.begin(book.reading.position.percent);
    this.lastCheckinElapsed = 0;
    this.surfacePausedSeconds = 0;
    this.startCheckinTimer();
    this.api.store.touch();
    this.publishSurface();
  }

  /** 每 60 秒记一次：停在同一页读很久时，只靠翻页触发会漏记 */
  private startCheckinTimer(): void {
    this.stopCheckinTimer();
    this.checkinTimer = window.setInterval(() => this.flushCheckin(true), 60_000);
  }

  private stopCheckinTimer(): void {
    if (this.checkinTimer !== null) {
      window.clearInterval(this.checkinTimer);
      this.checkinTimer = null;
    }
  }

  private applyPrefs(patch: Partial<ReaderPrefs>): void {
    this.updatePrefs(normalizePrefs({ ...this.prefs, ...patch }));
  }

}
