/* ============================================================
 * bz-reader · 壳层动作分发（shell/actions.ts）
 *
 * 全壳层只有这一处写业务数据。视图只负责画，元素上挂 data-act 与
 * data-* 参数；这里按 act 分发，改完调用对应视图的重绘。
 *
 * 三条纪律：
 *   1. 标注、书签的增删改**一律走 data/notes.ts 的纯函数**——它同时维护
 *      highlights 与 excerpts 两份镜像，绕过去就会出现「侧栏有、导出没有」。
 *   2. 任何写数据之后都 commit()（store.touch），否则关掉 Obsidian 就丢。
 *   3. 失败要说人话（notify），不要静默——用户点一下没反应比报错更难受。
 * ============================================================ */
import { Menu } from 'obsidian';
import type { App } from 'obsidian';
import type { BookMeta, ReaderBook } from '../data/schema';
import { aiAsk, aiPostChat, chatText, postChat, FOLLOW_EVIDENCE_LIMIT } from '../data/ai';
import { applyAiSettingPath } from '../data/ai-setting-path';
import { fetchProviderModels } from '../core/ai-models';
import {
  DEFAULT_AI_PROVIDER,
  getProviderDescriptor,
  isNoAuthProvider,
  resolveAiConfig,
} from '../data/ai-providers';
import { aiProbe } from '../data/ai-probe';
import {
  DEFAULT_HIGHLIGHT_COLOR,
  addHighlight,
  colorCss,
  ensureHighlight,
  isHighlightColor,
  removeBookmark,
  removeHighlight,
  removeHighlights,
  setHighlightColor,
  setHighlightComment,
  setHighlightKb,
  toggleBookmark,
} from '../data/notes';
import { finishReadthrough, cancelFinishReadthrough } from '../data/reading-log';
import { ALL_BOOKS_SCOPE, filterBooksByScope, shelvesInBooks, type CrossSearchScope } from '../ui/cross-search-scope';
import { normalizePdfDark } from '../data/pdf-dark';
import { allMarks, filterMarks, shelfOf, shelvesOf } from './domain';
import { addShelf as addBookShelf, countInShelf, dropFromBook, renameInBook, toggleShelf } from '../data/book-shelves';
/* 编辑书籍信息（2026-11-25）：书名 / 作者 / 简介 / 封面上传与还原 */
import { commitMetaEdit, restoreDraftOf } from '../data/book-edit';
import { readMetaDraft } from './meta-draft';
import { prepareCoverImage } from './cover-edit';
import { removeCustomCover, writeCustomCover } from '../data/cover';
import { filterRows, toRow, toRows } from './adapt';
import { visiblePicked } from './book-select';
import { toggleAll, togglePick } from './note-select';
import { togglePicked } from './note-picker';
import { addMarkToReview, addSelectionToReview, openBookReviewAdd } from './review-add';
import { openReviewSettings } from './review-settings';
import { REVIEW_PLUGIN_ID, findReviewApi, markCardKey, reviewEmbedReady } from '../data/review-bridge';
import { HOME_PLUGIN_ID, openHomeIslandSettings } from '../data/home-bridge';
import { enableInstalledPlugin } from '../data/plugin-enable';
import { markReviewPlanned } from './review-marks';
import { openPluginMarket, watchPluginAppear } from '../core/plugin-market';
import { openExternalUrl } from '../core/links';
import { dismissUpdateBanner } from './update-banner';
import { notify } from '../core/notice';
import { synthesizeFor, ttsEngineReady, ttsVoiceFor, type TtsRoute } from '../core/tts-engine';
import { ttsDeployPrompt } from '../core/tts-deploy-prompt';
import { pdfOcrDeployPrompt } from '../core/pdf-ocr-deploy-prompt';
import { ocrProbe, probeImage } from './ocr-probe';
import { clearVoiceCache, currentVoiceOf, loadVoices, setVoiceOf } from './voice-store';
import { reconcileVoice } from '../core/tts-voices';
import { localRequester } from '../data/tts-request';
import { TtsCache } from '../data/tts-cache';
import { deletePack, packBytes, scanPacks } from '../data/offline-store';
import { vaultPackFS } from '../data/vault-pack-fs';
import {
  ALL_SHELF,
  NO_SHELF,
  cleanShelfList,
  cleanShelfName,
  dropShelf,
  moveShelf,
  orderShelves,
  renameShelf,
  shelfNameError,
  shelfOfName,
} from '../data/shelves';
import { hostLanguageCode, isChineseUI, isLocale, locale, resolveLocale, setLocale, t, type LanguagePref, type MsgKey } from '../i18n';
import { bookMenuItems, type BookMenuAction } from './book-menu';
import { openBookMenuPanel, type BookMenuShelfRow } from './book-menu-panel';
import { bookNeedsRelocate, scanVault } from '../data/book-repo';
import { readFingerprint } from '../data/book-scan';
import { fingerprintOf } from '../data/fingerprint';
import { importFolderOf, localImportAllowed, uniquePath } from '../data/importer';
import type { ShellSource } from './source';
import { flipSetting } from './settings-toggle';
import { scrollSettingsGroupTo } from './settings-scroll';
import { rangeFill } from './range-fill';
import { openHotkeySettings } from '../core/hotkeys';
import { pickFolder } from '../core/folder-pick';
import { REPO_URL, can, capLabel, type Cap } from '../data/entitlement';
import { currentBzrData, purchaseUrlFor } from '../data/bzr-data';
import { userFacingActionIds, isMobileHiddenAction, type HeaderActionId } from '../view/header-actions';
import { isBaseUnsupportedAction } from '../data/base-features';
import { moveHeaderAction, fillHeaderOrder } from './header-order';
import type { ReaderPrefs } from '../data/prefs';
import { TYPOGRAPHY_KEYS, type BookTypography, type TypographyKey } from '../data/book-layout';
import { defaultToolbarLayout, TOOLBAR_ACT_IDS, type ToolbarActId } from '../data/toolbar-prefs';
import { wikilinkOf, wikilinkOfMark } from '../data/wikilink';
import {
  copyTemplateText,
  isBuiltinTemplate,
  isCopyTemplate,
  previewVars,
  renderExportItem,
  templateVarsOf,
} from '../data/link-template';
import { isPdfLocator, pdfLocatorPage } from '../engine/pdf/locator';
import {
  appendBookNote,
  buildNotesBody,
  exportBookNotes,
  normalizeExportDir,
  safeName,
  type BookNoteRef,
} from '../data/export';
import {
  aiSessionById,
  aiSessions,
  archiveAiSession,
  sessionsMarkdown,
} from '../data/ai-session';
import { exportTargets } from './render/history';
import {
  archiveAiSessionAndSave,
  dropAiTurnByAskAndSave,
  dropLastAiTurnAndSave,
  makeAiSessionId,
  recordAiTurn,
  removeAiSessionAndSave,
  saveAiLog,
} from '../data/ai-log';
import { loadAiChat, newAiChat } from './ai-chat';
import { FOLD_OPEN } from './render/settings';
import { jumpTo, getToc } from '../view/toc-state';
import { LIB_FILTERS, LIB_SORTS } from './render/study';
import { copyQuoteCardImage } from './card-image';
import { markQuoteIn } from './quote-mark';
import type { OverlayKind, StudyPage } from './state';
import {
  bumpOverlayRev,
  cancelIdeaClose,
  closeOrBackTo,
  closeOverlay,
  getState,
  hydrateLibrary,
  mutateState,
  nextStudyPage,
  openOverlay,
  searchScopeOf,
  setGoal,
  setSearchScope,
  setState,
  setStateQuiet,
  toggleFav,
} from './state';
import { RT, emitNotesChanged, pushAi, resetAi } from './runtime';
import { kbSyncDrop, kbSyncEnsure, kbSyncSchedule, kbSyncWrite } from './kb-sync-io';
import {
  addAiContext,
  charCount,
  composeAiPrompt,
  type AiContextItem,
} from './ai-context';
import { aiPromptLabels } from './ai-labels';
import { CARD_MORE_STEP } from './search-hits';
import { kickBodySearch, refreshBodyHits, resetBodySearch, stopBodySearch } from './search-run';
import { currentSearchSurface, kickSemanticSearch, resetSemanticSearch } from './search-semantic';
import { BZ_PLUGIN_ID, bzClipbookUsed, bzEmbedder, bzNotesReady, openBzClipbook, openBzPreview, probeBz, openBzEntry, type BzEntryKind, type BzEmbedder } from '../data/bz-bridge';
import { isMobileEnv, isMobileShell } from '../core/mobile';
import { SHELF_TAP_ATTR, SHELF_TAP_BOOK_ATTR, bindShelfTap } from './shelf-tap';
import { AI_CHAT_TUTORIAL_URL, AI_TUTORIAL_URL, BZ_DOWNLOAD_MIRROR, BZ_DOWNLOAD_URL, BZ_INSTALL_TUTORIAL_URL, CLIP_TUTORIAL_URL, HOME_DOWNLOAD_MIRROR, HOME_DOWNLOAD_URL, HOME_TUTORIAL_URL, MANGA_TUTORIAL_URL, PDF_TUTORIAL_URL, REVIEW_DOWNLOAD_URL, REVIEW_DOWNLOAD_MIRROR, REVIEW_TUTORIAL_URL, TTS_TUTORIAL_URL, videoTutorialUrl, openDownloadWithFallback } from '../core/links';
import { portraitBlock, type PortraitBlockReason } from '../data/portrait-gate';
import { portraitBuilder, type PortraitBuildDeps } from '../data/portrait-build';
import { forgetPortrait, setPortrait } from './portrait-cache';
import { spoilerNote, spoilerScope } from '../data/spoiler';
import {
  AI_CONTEXT_LIMIT,
  AI_SOURCES_MAX,
  hitsToContext,
  mergeEvidence,
  sourcesOfBlocks,
  sourcesOfHits,
  type AiEvidence,
  type AiSource,
} from '../data/ai-evidence';
import { verifyQuotes } from '../data/ai-quote';
import {
  PORTRAIT_PICK_LIMIT,
  firstSentence,
  listPortraits,
  orphanPortraits,
  removePortrait,
  writePortrait,
  blocksEvidence,
  chapterDigests,
  compressEvidence,
  expandQuery,
  portraitState,
  readPortrait,
  type PortraitPlan,
} from '../data/portrait';
import { retrieveBlocks } from '../data/block-retrieval';
import { needsMap, wholeBookEvidence } from '../data/book-map';
import { readPortraitCached } from '../data/portrait-cache';
import { queryVecCache } from '../data/query-vec-cache';
import { chapterDigestOf, guideOf, withGuide } from '../data/chapter-guide';
import { enrichDoneKind, enrichNeeds, enrichSample, mergeMetaPatch, parseEnrichReply, pickEnrichShelf } from '../data/book-enrich';
import { kbSource } from '../data/kb-entry';
import { kbLinkOf } from '../data/kb-link';
import { endsSelection } from './selection-end';
import { autoMarks } from './auto-mark';
import { fromSidebarHit, shouldCollapseSidebar } from './sidebar-jump';
import { shelfLabel } from './shelf-label';
import { bookById, getShellSource, allBooks, liveBooks, shelfBooksFor, shellPrefs, shellSettings } from './source';
import { openSupportDialog } from './support-dialog';
import { openClipEmptyDialog } from './clip-empty-dialog';
import { debugSnapshot } from '../data/debug-log';
import { TAP_MENU_PRESSURE_MS } from '../core/tap';
import {
  aiCardAppend,
  aiCardArchiveMark,
  aiCardBegin,
  aiCardDone,
  aiCardDrop,
  aiCardDropTurn,
  aiCardFail,
  aiCardFollowAppend,
  aiCardFollowBegin,
  aiCardFollowDone,
  aiCardFollowFail,
  aiCardForget,
  aiCardGet,
  aiCardKey,
  followHistory,
} from './ai-card';
import { startAiStream } from './ai-stream';
import { refreshAiFloat } from './overlay';
import {
  aiArchiveTurns,
  aiFloatMessages,
  aiFloatTaskOf,
  aiMenuFallback,
  aiTranscript,
  clockOf,
} from './ai-menu';
import { aiConversationMarkdown, aiLogIdFor } from '../data/ai-save';
import { aiReady, aiReadyShared, importDirOf, exportDirOf } from '../data/settings';
import { rootSubdir } from '../core/plugin-path';
import { openAiGuide, openReaderAiSettings } from './ai-guide';
import { copyGroupId } from './group';
import { collectStats, dayKey } from '../data/stats';
import { statsModelOf, statsReportOf, type StatsView } from './render/stats';
import { downloadStatsPoster } from './stats-poster';
import { getStatsUi, setStatsUi, type StatsTab } from './stats-ui';
import { withSignal } from '../core/with-signal';

/** 当前上下文里的书：优先状态里记住的那本，否则取书库第一本 */
function currentBook(): ReaderBook | undefined {
  const id = getState().bookId;
  const books = liveBooks();
  return (id ? books.find((b) => b.id === id) : undefined) ?? books[0];
}

/**
 * 知识库同步这次要不要跑：开关 × 授权。三处调用（划线、删除、开书）共用
 * 这一条判据，免得漏掉一处就出现「关着开关还在写」。
 */
function kbSyncOn(): boolean {
  return shellSettings().kbSync !== false && can('kb');
}

/**
 * 标注变了：广播一次（书页就地重画）+ 安排知识库镜像。
 *
 * 同步是后台动作：5 秒防抖、写失败静默，不挡这一次操作，也不弹通知。
 * 开关关掉时只广播、不排任务；已经写出来的镜像不删。
 */
function afterNotesChanged(book?: ReaderBook): void {
  emitNotesChanged();
  const src = getShellSource();
  if (!src || !book || !kbSyncOn()) return;
  /* 传判据而不是当前值：5 秒后落笔前再问一次，期间关掉开关就不写了 */
  kbSyncSchedule(src.app, book, kbSyncOn);
}

function openBookById(id: string, cfi?: string): void {
  const src = getShellSource();
  const book = liveBooks().find((b) => b.id === id);
  if (!src || !book) return;
  /* 文件不在登记的路径上：不当成「打开失败」，直接进「重新定位」弹层。
     顺手把失联标记写上——书架下一次重绘就压暗封面，用户也能看见。
     剪藏本没有文件（vaultPath 是空串），这个检查对它恒为否：交给
     bookNeedsRelocate 统一让路，否则书架上点它只会弹「文件失联」。 */
  if (bookNeedsRelocate(book, (p) => !!src.app.vault.getAbstractFileByPath(p))) {
    book.fileRef.fileMissing = true;
    src.store.touch();
    openOverlay({ kind: 'missing', bookId: id });
    return;
  }
  setState({ bookId: id });
  /* 开书顺手补一次知识库镜像：第一次打开一本有划线的书、或者镜像落后于
     当前划线（恢复备份 / 跨设备同步过）都在这里补上；内容没变就不重写。 */
  if (kbSyncOn()) void kbSyncEnsure(src.app, book);
  src.openBook(book, cfi);
}

/**
 * 失联书的手动重连：选一个库外文件 → 算指纹 → 与记录比对 → 一致才写进库并重连。
 *
 * 有指纹的记录对不上就拒绝：宁可多一步提示，也不能把进度接错书。
 * 老记录没有指纹时按用户的选择接受，并把指纹补上（这一次之后就能自动找）。
 */
async function pickAndRelocate(src: ShellSource, book: ReaderBook): Promise<void> {
  if (!localImportAllowed(book.fileRef.format)) {
    notify(t('notice.missing.baseUnsupported'), 'info');
    return;
  }
  const picked = await new Promise<File | null>((resolve) => {
    const input = createEl('input');
    input.type = 'file';
    input.accept = `.${book.fileRef.format}`;
    input.setCssProps({ display: 'none' });
    document.body.appendChild(input);
    const done = (f: File | null): void => {
      input.remove();
      resolve(f);
    };
    input.addEventListener('change', () => done(input.files?.[0] ?? null));
    /* 点取消时 change 不触发：窗口重新聚焦兜底（与 pickAndImport 同一套路） */
    window.addEventListener(
      'focus',
      () => {
        window.setTimeout(() => {
          if (input.isConnected) done(null);
        }, 500);
      },
      { once: true },
    );
    input.click();
  });
  if (!picked) return;

  const buf = await picked.arrayBuffer();
  const fp = await fingerprintOf(new Uint8Array(buf));
  const known = book.fileRef.fingerprint;
  if (!fp) {
    notify(t('notice.missing.tooBig'));
    return;
  }
  if (known && known !== fp) {
    notify(t('notice.missing.wrong'));
    return;
  }

  const folder = importFolderOf(importDirOf(shellSettings()));
  if (folder && !(await src.app.vault.adapter.exists(folder).catch(() => false))) {
    await src.app.vault.adapter.mkdir(folder).catch(() => undefined);
  }
  const target = await uniquePath(src.app, folder, picked.name);
  await src.app.vault.adapter.writeBinary(target, buf);
  book.fileRef.fingerprint = fp;
  src.repo.relocate(book, target);
  src.store.touch();
  closeOverlay();
  repaint();
  notify(t('notice.missing.picked', { path: target }));
}

/** 统一的重绘出口：所有视图都订阅 state，改完自然会重画 */
function repaint(): void {
  mutateState(() => undefined);
}

/**
 * 重绘「编辑书籍信息」弹层，同时把输入框里的现值带进草稿。
 *
 * 上传/还原封面都会重绘整张弹层；不存草稿的话，用户刚改了一半的书名、
 * 作者、简介会被打回原值。草稿只在这次弹层里有效，保存/关闭即丢。
 * 输入时也会实时写草稿（见 overlay 的 input 委托），这里再抓一次是为了
 * 异步动作（封面处理完）拿到 DOM 上的最新值。
 */
function bumpEditMetaRev(): void {
  const o = getState().overlay;
  if (o?.kind !== 'editmeta') return;
  setState({ overlay: { ...o, draft: readMetaDraft(), rev: (o.rev ?? 0) + 1 } });
}

/**
 * 处理用户选中的封面图：压缩 → 落盘 → 写成自定义封面并立刻重绘。
 *
 * 独立成函数（不放 dispatchAction 里）：文件输入的 change 是异步的，
 * 用户选完可能已经把弹层关了，所以每次都按 id 重新取书，不闭包旧对象。
 */
export async function applyCoverFile(id: string, file: File): Promise<void> {
  const prepared = await prepareCoverImage(file);
  if (!prepared) {
    notify(t('notice.cover.unreadable'), 'error');
    return;
  }
  const src = getShellSource();
  /* 含归档记录（2026-11-30 review R6）：归档书也能从详情进编辑弹层，
     用 liveBooks 找不到会静默失败。 */
  const book = bookById(id);
  if (!src || !book) return;
  const path = await writeCustomCover(src.app, book, prepared.buf, prepared.ext);
  if (!path) {
    notify(t('notice.cover.failed'), 'error');
    return;
  }
  book.meta.coverEdited = true;
  book.meta.coverPath = path;
  book.updatedAt = Date.now();
  src.store.touch();
  bumpEditMetaRev();
  repaint();
  notify(t('notice.cover.saved'));
}

/**
 * 重绘之后把光标放回搜索框（点示例卡 / 最近在读之后少点一下）。
 *
 * 只在真正有搜索框的出口里找：弹窗开着找 `.bzs-scrim`，否则找 `.bzs-shell`。
 * 书架搜索页与弹窗都可能有 `[data-role="searchkw"]`，按 surface 取才不会
 * 聚焦到弹窗背后那个输入框。
 */
function focusSearchInput(surface: 'shelf' | 'book'): void {
  if (typeof document === 'undefined') return;
  window.setTimeout(() => {
    const root = document.querySelector<HTMLElement>(surface === 'book' ? '.bzs-scrim' : '.bzs-shell');
    const input = root?.querySelector<HTMLInputElement>('[data-role="searchkw"]');
    if (!input) return;
    input.focus();
    const len = input.value.length;
    input.setSelectionRange(len, len);
  }, 0);
}

function overlay(kind: OverlayKind, extra: Record<string, unknown> = {}): void {
  openOverlay({ kind, ...extra });
}

/**
 * 打开「编辑书籍信息」（2026-11-30 review R17）。
 *
 * 从「书籍详情」点进来的，把详情弹层记在 `back` 里：保存/取消后回详情，
 * 而不是直接掉回书架。从书卡右键进来的没有返回目标，关掉就回书架。
 */
function openEditMeta(id: string): void {
  const cur = getState().overlay;
  overlay('editmeta', { bookId: id, back: cur?.kind === 'detail' ? cur : undefined });
}

/** 划词 AI 菜单要问的那一段（划词与点划线只差 markId） */
interface AiMenuTarget {
  text: string;
  bookId?: string;
  chapterTitle?: string;
  markId?: string;
  anchor?: { left: number; top: number; width?: number; height?: number };
}

/**
 * 打开 AI 的五项菜单（工具条上方那一行）。
 *
 * 以前点 AI 直接解释；原型第 2 稿改成先摊开五项，选完再开浮框。
 * 菜单与浮框共用一个 `kind='ai'` 叠层，`menu` 标记是唯一区别——位置、
 * 工具条、锚点都不动，所以「点一项」只是原地换面板。
 *
 * 再点一次同一段的 AI = 收起这一行（与原型 toggleMenu 一致）。
 *
 * `toggle: false` 给鼠标悬停用：悬停只「确保打开」，同一段再进来原样留着。
 * 反之会出大事——菜单摊开之后工具条就在鼠标底下，进去一次就 toggle 一次，
 * 菜单自己开开关关。
 */
function openAiMenu(target: AiMenuTarget): void {
  const o = getState().overlay;
  const text = String(target.text ?? '');
  if (!text.trim()) {
    notify(t('notice.sel.empty'), 'error');
    return;
  }
  const markId = target.markId ?? '';
  const same = o?.kind === 'ai' && o.menu && o.text === text && (o.markId ?? '') === markId;
  if (same) {
    /* 再点一次 = 收起（2026-11-16 点击开合）。从划线进来的退回那条工具条，
       手不用重新找位置；从选区进来的没有工具条可退，整块关掉。 */
    const back = aiMenuFallback(o);
    if (back) openOverlay(back);
    else closeOverlay();
    return;
  }
  overlay('ai', {
    text,
    bookId: target.bookId || getState().bookId || '',
    chapterTitle: target.chapterTitle || '',
    markId: target.markId,
    mode: 'explain',
    menu: true,
    anchor: target.anchor,
  });
}

/** 当前朗读路由（阅读页与设置页共用同一份判定） */
function ttsRouteNow(): TtsRoute {
  const s = shellSettings();
  return { engine: shellPrefs().ttsEngine, online: s.ttsOnline, local: s.ttsLocal };
}

/**
 * 跳到设置页的朗读组并闪一下（2026-11-14）。
 *
 * 阅读页那颗齿轮以前弹右上角浮层，挡正文、也挡翻页；用户要求直接去设置页。
 * 设置页是异步挂上去的（换页签 + 重画），所以这里按帧重试找锚点，
 * 找不到就安静放弃——跳页本身已经发生了，没必要为「没闪一下」报错。
 */
function focusTtsSettings(tries = 20): void {
  const el = document.getElementById('bz-set-tts');
  if (!el) {
    if (tries > 0) window.setTimeout(() => focusTtsSettings(tries - 1), 120);
    return;
  }
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.remove('is-flash');
  void el.offsetWidth;
  el.classList.add('is-flash');
  window.setTimeout(() => el.classList.remove('is-flash'), 1400);
}

/**
 * 剪藏本刚被打开时查一次库：空的就提醒先去配源（2026-11-13）。
 *
 * 不挡开关：设置已经写下去、界面也已经重绘，这里只补一句「你现在打开的
 * 是一个空库」。查询失败、bz 太旧（没有这个门面）都不提醒——bzClipbookUsed
 * 在那几种情况下返回 true，宁可不提，也别对着有数据的库说它是空的。
 */
function promptClipEmpty(app: App): void {
  void (async () => {
    if (await bzClipbookUsed(app)) return;
    /* 查询期间用户又把它关掉了：这会儿弹出来像是自己冒出来的 */
    if (!shellSettings().clipBook) return;
    openClipEmptyDialog({
      settings: () => {
        if (!openBzClipbook(app)) notify(t('clip.empty.openFailed'), 'error');
      },
      tutorial: () => {
        /* 链接还没定（core/links 里是空串）：说一句，不去打开不相干的视频 */
        if (!CLIP_TUTORIAL_URL) {
          notify(t('notice.tut.pending'), 'info');
          return;
        }
        window.open(CLIP_TUTORIAL_URL, '_blank', 'noopener,noreferrer');
      },
    });
  })();
}

/* ─────────── 分类（2026-11-08） ───────────
 *
 * 「分类」以前只是书上的一个字符串：没有名单，于是不能改名、不能排序，
 * 空分类建完就消失。现在名单存在业务数据里（`data.shelves`），壳层
 * `state.shelfList` 是它的一份缓存。所有写操作都必须**两份一起改**：
 * 只改缓存 → 换设备就丢；只改数据 → 界面要等下次启动才认。
 */

/** 查重用的名字池：名单 + 书自带的分类（「全部」「未分类」是保留名，不算） */
function shelfNamePool(): string[] {
  return orderShelves(
    getState().shelfList,
    liveBooks().map((b) => shelfOf(b)),
  ).filter((n) => n !== ALL_SHELF && n !== NO_SHELF);
}

/** 改名单：缓存立刻生效，随后写业务数据 */
function saveShelfList(list: readonly string[]): void {
  const clean = cleanShelfList(list);
  setState({ shelfList: clean });
  getShellSource()?.setShelfList(clean);
}

/** 把书的归属从「某一类」换成「另一类」：主分类与完整数组都跟着改 */
function reshapeShelfCache(from: string, to: string): void {
  mutateState((s) => {
    for (const [id, list] of Object.entries(s.bookShelves)) {
      const next = renameInBook({ shelves: list }, from, to);
      s.bookShelves[id] = next;
      s.shelves[id] = next[0] ?? '';
    }
  });
}

/**
 * 当前书库这一屏能看见的书 id。
 *
 * 与书架页渲染同源：书架停在「已归档」时页面画的是归档书，这里也必须用
 * 归档书，否则全选 / 批量动作用的是一批屏幕里根本不存在的在架书，和当前
 * 显示的书交集为空——「已选」永远 0 本，看起来就是按钮无效。
 */
function visibleBookIds(): string[] {
  const app = getShellSource()?.app;
  if (!app) return [];
  const s = getState();
  return filterRows(toRows(app, shelfBooksFor(s.libFilter)), s).map((r) => r.id);
}

/** 批量动作真正要动的书：选中 ∩ 当前可见。 */
function selectedBookIds(): string[] {
  return visiblePicked(getState().libSel, visibleBookIds());
}

/** 批量动作入口：一本没选就提示，返回 null 让调用方直接收手。 */
function selectedBookIdsOrNotify(): string[] | null {
  const ids = selectedBookIds();
  if (ids.length) return ids;
  notify(t('shelf.batch.needPick'), 'info');
  return null;
}

/**
 * 切换一批书在某个分类下的归属（2026-11-18 多分类）。
 *
 * `name` 是分类条上显示的那一格（含「未分类」）。点一次加入、再点一次移出，
 * 一本书可以同时属于几个分类。「未分类」是清空所有归属——它是互斥的，
 * 不能跟别的分类并存。
 *
 * 回执只报结果，不带按钮：归类是低频动作，提示条上再挂一个白底「撤销」
 * 在手机通知里太抢眼，改错了再点一次那格就行（点两下撤销）。
 */
export function assignShelf(ids: string[], name: string): void {
  const src = getShellSource();
  if (!src || !ids.length) return;
  const want = shelfOfName(name);
  const hit: string[] = [];
  for (const id of ids) {
    const b = liveBooks().find((x) => x.id === id);
    if (!b) continue;
    hit.push(id);
    /* 「未分类」= 清空归属；其余分类按切换（已在就移出，未入就加入） */
    const next = want ? toggleShelf(b, want) : [];
    src.setBookShelves(id, next);
  }
  if (!hit.length) return;
  mutateState((s) => {
    for (const id of hit) {
      const list = s.bookShelves[id] ?? [];
      const next = want ? toggleShelf({ shelves: list }, want) : [];
      s.bookShelves[id] = next;
      s.shelves[id] = next[0] ?? '';
    }
  });
  const many = hit.length > 1;
  notify(
    want
      ? many
        ? t('shelves.assignedN', { n: hit.length, name: want })
        : t('shelves.assigned', { name: want })
      : many
        ? t('shelves.assignedNoneN', { n: hit.length })
        : t('shelves.assigned.none'),
  );
}

/** 名字不合法时给哪一句人话 */
const SHELF_ERR_KEY: Record<string, MsgKey> = {
  empty: 'shelves.err.empty',
  dup: 'shelves.err.dup',
  reserved: 'shelves.err.reserved',
};

/**
 * 菜单项标题：给「分类管理 / 新建分类…」挂一个触摸标记。
 *
 * 宿主画菜单项时只让我们改标题，标记只好藏在标题的 span 上；手指点在
 * 图标那一侧时，shelf-tap.ts 会回到同一个 `.menu-item` 里找它。
 * span 不带样式，视觉与原来看不出差别。
 */
function shelfTapTitle(text: string, kind: 'manage' | 'new', bookId?: string): DocumentFragment {
  /* 走 Obsidian 的全局助手（createFragment / createSpan）：上架 lint 要求，
     弹窗窗口里也能建出正确的节点，不依赖宿主 document。 */
  const frag = createFragment();
  const span = createSpan();
  span.setAttribute(SHELF_TAP_ATTR, kind);
  if (bookId) span.setAttribute(SHELF_TAP_BOOK_ATTR, bookId);
  span.textContent = text;
  frag.append(span);
  return frag;
}

/** 上一张分类菜单挂的触摸解绑：菜单关掉或下一次打开时先撤掉 */
let unbindShelfTap: (() => void) | null = null;
/** 手机上 touchend 刚开过弹层的时刻：宿主那次 click 若仍被派发，用它挡住重复打开 */
let shelfOpenedAt = 0;

/**
 * 「去市场下载」之后等装完的那个监听（2026-11-23）。
 *
 * 用户是在宿主的市场模态里装的，装完关掉模态就回到设置页；卡片是点按钮时
 * 画的，不会自己变。留着这一个句柄，重复点按钮先撤旧的，别叠出几条轮询。
 */
let reviewMarketWatch: (() => void) | null = null;
/** bz home 的市场监听：与 review 同一套，重复点先撤旧的 */
let homeMarketWatch: (() => void) | null = null;

/** 插件卸载 / 视图关闭时撤掉轮询：两分钟的空转定时器不该留在进程里 */
export function stopMarketWatch(): void {
  reviewMarketWatch?.();
  reviewMarketWatch = null;
  homeMarketWatch?.();
  homeMarketWatch = null;
}

/**
 * 书卡菜单「归入分类…」的下一层。
 *
 * 原生 `Menu` 没有二级菜单的 API（公开类型里没有 submenu），所以点这一条时
 * 在**同一处**再弹一张菜单：第一张收起、第二张在原地出现，读起来就是
 * 「进了下一层」，桌面上鼠标位置不变，手机上还是同一张底部面板。
 *
 * 手机上「分类管理 / 新建分类…」这一下由我们接管（2026-11-09，见 shelf-tap.ts）：
 * 宿主的 click 在 iOS 上既不算「用户亲手操作」（键盘不给），又会被我们提前
 * 叫起的键盘顶偏（click 落到别处、菜单项的 onClick 根本没跑）。所以改成在
 * touchend 里 preventDefault，自己关菜单、自己开弹层——同一手势栈里聚焦
 * 输入框，键盘才会跟上来。桌面的 onClick 原样保留。
 */
function openShelfMenu(
  bookIds: string[],
  pos: { x: number; y: number },
  /** 是不是从批量工具条进来的：只有这时「新建分类」才算整批 */
  batch = false,
): void {
  const books = liveBooks();
  const used = books.map((b) => shelvesOf(b));
  const names = orderShelves(
    getState().shelfList,
    used.flatMap((list) => (list.length ? list : [NO_SHELF])),
  ).filter((n) => n !== ALL_SHELF);
  const only = bookIds.length === 1 ? books.find((b) => b.id === bookIds[0]) : undefined;
  /* 多分类：当前书归入的几个类都打勾；每格都能点（点两下撤销） */
  const currentSet = only ? new Set(shelvesOf(only)) : new Set<string>();
  /* 从书卡「新建分类…」进来时把这本书带上：建完顺手归进去 */
  const newBookId = only?.id ?? bookIds[0];

  /* 手机上 touchend 已经开过一次：万一 preventDefault 没拦住宿主那次
     click，这里别再开第二遍（重画不算「打开」，但会抢一次焦点）。 */
  const openShelves = (extra: Record<string, unknown> = {}): void => {
    if (Date.now() < shelfOpenedAt) return;
    overlay('shelves', extra);
  };

  const menu = new Menu();
  for (const n of names) {
    /* 「未分类」是「数组为空」，不在归属里，得单独数（见 countInShelf） */
    const count = countInShelf(used, n, NO_SHELF);
    menu.addItem((i) => {
      /* 名字后面跟本数：挑分类时最想知道的是「这一类现在有几本」。
         系统格子（全部 / 未分类）走语言包，用户起的名字原样显示。 */
      const title = createFragment();
      title.append(shelfLabel(n));
      const num = createSpan();
      num.className = 'bzs-menu-count';
      num.textContent = String(count);
      title.append(num);
      i.setTitle(title);
      /* 多分类：已归入的打勾，但仍可点（点一下移出，点两下撤销） */
      if (n !== NO_SHELF && currentSet.has(n)) i.setChecked(true);
      i.onClick(() => assignShelf(bookIds, n));
    });
  }
  menu.addSeparator();
  menu.addItem((i) =>
    i
      .setTitle(shelfTapTitle(t('shelves.assign.new'), 'new', newBookId))
      .setIcon('folder')
      .onClick(() => openShelves({ mode: 'new', bookId: newBookId, batch })),
  );
  /* 分类管理（改名 / 排序 / 删除）不占头栏：从这层菜单进，和「新建分类…」
     挨着，都属于「整理分类名册」。2026-12-09 起分类条行首那颗文件夹圆钮
     也直接开这一页（data-act="shelves"），两处落到同一个弹层。 */
  menu.addItem((i) =>
    i
      .setTitle(shelfTapTitle(t('shelves.manage'), 'manage'))
      .setIcon('settings')
      .onClick(() => openShelves()),
  );
  menu.showAtPosition(pos);
  /* 只有真移动端才有触摸；桌面（含触屏 Windows）没有 touchend，照旧走
     onClick。手机上这一下由 touchend 接管：先收菜单再开弹层——菜单的
     z-index 比弹层高，留着会盖住卡片。 */
  unbindShelfTap?.();
  unbindShelfTap = isMobileEnv()
    ? bindShelfTap(document, (tap) => {
        menu.hide();
        shelfOpenedAt = Date.now() + TAP_MENU_PRESSURE_MS;
        if (tap.mode === 'new') overlay('shelves', { mode: 'new', bookId: tap.bookId });
        else overlay('shelves');
      })
    : null;
  menu.onHide(() => {
    unbindShelfTap?.();
    unbindShelfTap = null;
  });
}

/** 统计页动作要用的一份视图：和书架页同数据源，报告 / 周报才不会和页面对不上 */
function currentStatsView(): StatsView {
  const src = getShellSource();
  const all = src?.repo.all() ?? liveBooks();
  return {
    stats: collectStats(all),
    books: all,
    goal: getState().goal,
    checkins: src?.store.get().checkins,
    dailyGoalMinutes: src?.store.get().dailyGoalMinutes,
  };
}

/**
 * 追加一段进导出目录里这本书的笔记（AI「归档」与 AI 会话导出共用）。
 *
 * 2026-12-14：书摘卡的「存笔记」已改成划线，不再走这里——它写出去的
 * 内容在笔记页看不到，和功能名对不上（fb-20261214-qqf-01）。
 *
 * 2026-12-09：路径与认领规则统一收进 `data/export.ts` 的 `appendBookNote`。
 * 以前这里自己拼「目录 + 书名」，既不带书 ID、也不认已有文件：同一本书从
 * 「存笔记」先落一份裸标题文件，导出认不出它，就再生成 `书名 (2).md`；
 * 反过来先导出，之后每次导出又会把追加的内容整份冲掉。
 *
 * `doneKey` 只换成功那一句 toast：书摘是「已保存到…」，AI 归档要说
 * 「已归档到…」——同一件事在两条入口上该有各自的说法。
 */
async function appendToExport(
  app: App,
  book: ReaderBook | undefined,
  block: string,
  doneKey: MsgKey = 'notice.note.saved',
  chatId = '',
): Promise<string> {
  const ref: BookNoteRef = {
    id: book?.id ?? '',
    title: book?.meta.title || t('export.loose'),
    author: book?.meta.author,
  };
  try {
    const path = await appendBookNote(app, ref, shellSettings(), block, { chatId });
    notify(t(doneKey, { path }));
    return path;
  } catch (e) {
    notify(t('notice.note.saveFailed', { why: (e as Error).message }));
    return '';
  }
}

/**
 * AI 对话存档：落导出目录下的「AI 对话」，与书摘笔记分开放。
 *
 * 2026-11-17 起是**增量写**（`upsertAiLogBlock`）：同一场对话再点归档时
 * 原地换成最新那份，不再往文件末尾接一段一模一样的。老版本留下的重复段
 * 只要内容完全相同，也会在这一步合并掉。
 *
 * 2026-12-09：路径也不再自己拼，改走 `appendBookNote` 的 `dir` 覆盖——
 * 这个子目录里的笔记同样按书 ID 认领，两本同名书不会串一份、书改名也不会
 * 另起一份。旧文件（`# 书名` + ai-log 块）在第一次追加时自动换成新头部。
 */
async function appendAiLog(
  app: App,
  book: ReaderBook | undefined,
  block: string,
  chatId: string,
): Promise<void> {
  /* 库根（'/'）时仍落在数据根的 notes 下：AI 对话是插件自己的子目录，
     不该因为导出目录选了根目录就散到库根。 */
  const base = normalizeExportDir(exportDirOf(shellSettings())) || rootSubdir('notes');
  const folder = safeName(t('ai.log.dir'), t('common.untitled'));
  const dir = `${base}/${folder}`;
  const ref: BookNoteRef = {
    id: book?.id ?? '',
    title: book?.meta.title || t('export.loose'),
    author: book?.meta.author,
  };
  try {
    const path = await appendBookNote(app, ref, shellSettings(), block, { chatId, dir });
    notify(t('notice.ai.logSaved', { path }));
  } catch (e) {
    notify(t('notice.note.saveFailed', { why: (e as Error).message }));
  }
}

/* ─────────── 书签 / 标注 ─────────── */

function newBookmarkHere(book: ReaderBook): void {
  const src = getShellSource();
  if (!src) return;
  const percent = book.reading.position.percent || 0;
  const cfi = book.reading.position.cfi || '';
  if (!cfi) {
    notify(t('notice.bookmark.noCfi'), 'info');
    return;
  }
  const existing = (book.notes?.bookmarks ?? []).find((k) => k.cfi === cfi);
  if (existing) {
    notify(t('notice.bookmark.exists'), 'info');
    return;
  }
  toggleBookmark(book, {
    cfi,
    percent,
    chapterTitle: book.reading.position.chapterTitle,
    label: book.reading.position.chapterTitle,
  });
  src.store.touch();
  setState({ sideTab: 'bookmarks' });
  notify(t('notice.bookmark.added'));
}

/** 划词产生的一条标注（划词浮层与书摘卡共用） */
export function createMark(color: string, opts: { silent?: boolean } = {}): string | null {
  const sel = RT.sel;
  if (!sel) return null;
  const book = liveBooks().find((b) => b.id === sel.bookId);
  if (!book) return null;
  const safeColor = isHighlightColor(color) ? color : DEFAULT_HIGHLIGHT_COLOR;
  const h = addHighlight(book, {
    text: sel.text,
    cfiRange: sel.cfiRange,
    chapterTitle: sel.chapterTitle,
    color: safeColor,
  });
  getShellSource()?.store.touch();
  repaint();
  afterNotesChanged(book);
  // 选中即划这条路每选一次就弹一条提示会盖住正文，交给调用方决定
  if (!opts.silent) {
    notify(t('notice.mark.created', { color: isHighlightColor(color) ? colorLabel(color) : t('common.default') }));
  }
  return h.id;
}

/**
 * 给当前选区落一条线（同位置已有就复用），返回这条线的 id。
 *
 * 2026-11-10 起和「想法」共用同一条路：想法以前直接 createMark，同一段字
 * 先点过双链再点想法就会长出两条一模一样的线。
 */
function markSelection(allowRegion = false): string | null {
  const sel = RT.sel;
  const book = sel ? liveBooks().find((b) => b.id === sel.bookId) : undefined;
  if (!sel || !book) return null;
  /* 框选矩形没有字（2026-11-15）：只有「想法」能落线——矩形自带 `r=` 定位串，
     不需要原文；PDF 与漫画框选都走这条（pdfRect / region 有一个就算）。 */
  if (!sel.text.trim() && !(allowRegion && (sel.pdfRect || sel.region))) return null;
  const pen = getState().pen;
  const { highlight, created } = ensureHighlight(book, {
    text: sel.text,
    cfiRange: sel.cfiRange,
    chapterTitle: sel.chapterTitle,
    color: isHighlightColor(pen) ? pen : DEFAULT_HIGHLIGHT_COLOR,
  });
  if (created) {
    getShellSource()?.store.touch();
    repaint();
    afterNotesChanged(book);
  }
  return highlight.id;
}

/**
 * 选中自动划线（2026-11-29，QQ 群 fb-20261129-qqg-02）。
 *
 * 视图层在「选区停稳」之后调它（计时与判据在 shell/auto-mark.ts 和
 * reader-view 里），到这里只做一件事：静默落一条线。
 * 走的是和「双链 / 存为名词」同一条路（markSelection）——同位置已有线
 * 就复用，不叠第二条，也就不必先查一遍。
 */
export function autoMarkCurrentSelection(): string | null {
  /* allowRegion：PDF 框选（拖一块矩形）没有文字，靠 cfiRange 里的定位串
     落线；EPUB 的文字选区照旧按文字走，不受影响。 */
  return markSelection(true);
}

/**
 * 点完先给这段文字落一条线（双链 / 存为名词 / 存为段落共用）。
 *
 * 2026-11-10 起与「想法」同款：点下去就留痕，用户回原文找得到。这三颗以前
 * 都把结果放在别处——双链进剪贴板、知识盒等 bz 保存成功才补一条线——关上
 * 弹窗就什么也看不见。
 *
 * 三条边界：
 *   · 同位置已有线就复用（见 data/notes.ts 的 ensureHighlight），不叠第二条；
 *   · 复用不改色，也不重复播「已划线」——用户点的是双链 / 存名词；
 *   · 只认这三颗动作：复制不该留痕。
 */
function autoMarkSelection(act: string): string | null {
  return autoMarks(act) ? markSelection() : null;
}

/** 改一条已有标注的颜色（划词条上点色点，改的是刚落下的那条） */
function recolorMark(id: string, color: string): boolean {
  const sel = RT.sel;
  const book = liveBooks().find((b) => b.id === sel?.bookId) ?? currentBook();
  if (!book || !isHighlightColor(color)) return false;
  const ok = setHighlightColor(book, id, color);
  if (!ok) return false;
  getShellSource()?.store.touch();
  repaint();
  afterNotesChanged(book);
  notify(t('notice.mark.recolored', { color: colorLabel(color) }), 'info');
  return true;
}

function colorLabel(v: string): string {
  const map: Record<string, string> = { amber: '琥珀', vermilion: '朱红', green: '松绿', blue: '黛蓝' };
  return map[v] || '默认';
}

/**
 * 划词条 / 划线工具条上的「存为名词 / 存为段落」。
 *
 * 三条界线：
 *   · **先问 bz 在不在**（probeBz + openBzEntry），缺哪一半都只说一句人话；
 *   · **划线由动作层先落**（2026-11-10 反转）：划词条点「存为名词 / 段落」时
 *     actions 先调 autoMarkSelection 把线落下、把 markId 递进来，这里只负责
 *     把回写的链接挂到那条线上。bz 里取消也不撤线——用户点它就是要留着这段。
 *     不带 markId 的老路径仍按「写入成功再落线」兜底；
 *   · **输入框里那一段原文归 bz 管**，我们不复制一份到自己的数据里，
 *     只有回写的链接是这本书的。
 *
 * 2026-11-08 起：链接写进 `Highlight.kb`，**不再塞进想法**；同一个按钮
 * 在这一格已经有链接时改做「打开那篇笔记」（动作名不变，见 tool.termView）。
 */
function knowledgeEntry(kind: BzEntryKind, markId?: string, bookId?: string): void {
  const src = getShellSource();
  if (!src) return;
  const app: App = src.app;
  if (!requireCap('kb')) return;
  /* 自动识别（2026-11-07 起没有开关）：bz 缺失由下面的 openBzEntry 回一句
     「还没装 / 没启用 / 版本旧」，比这里再写一句笼统的话更指导下一步。
     工具条上的两颗按钮本身也按 bzEntryReady 出现，所以正常走不到失败分支。 */

  let book: ReaderBook | undefined;
  let text = '';
  let cfi = '';
  let chapter = '';
  let existing: ReturnType<typeof kbLinkOf> = undefined;
  if (markId) {
    book = findBookOfMark(markId, bookId);
    const h = book?.notes?.highlights.find((x) => x.id === markId);
    if (!book || !h) {
      notify(t('notice.mark.notFound'), 'error');
      return;
    }
    text = h.text || '';
    cfi = h.cfiRange || '';
    chapter = h.chapterTitle || '';
    existing = kbLinkOf(h.kb, kind);
  } else {
    const sel = RT.sel;
    book = sel ? liveBooks().find((b) => b.id === sel.bookId) : undefined;
    if (!sel || !book) {
      notify(t('notice.sel.empty'), 'error');
      return;
    }
    text = sel.text;
    cfi = sel.cfiRange;
    chapter = sel.chapterTitle || '';
    /* 划词路径上刚落笔的那条线也算：手机上选中即已划，按钮同样该变「看」 */
    const live = RT.selMarkId ? kbLinkOf(book.notes?.highlights.find((x) => x.id === RT.selMarkId)?.kb, kind) : undefined;
    existing = live;
  }

  /* 这一格已经有链接：按钮的字是「查看名词 / 查看段落」，点它是打开，不是再存一次 */
  if (existing) {
    openKbNote(existing.path);
    return;
  }

  const target = book;
  const shell = src;
  /* 第六个参数是 app：老版本 bz 的门面首参要 app，新门面用不上（见 bz-bridge 的 wantsApp） */
  const res = openBzEntry(probeBz(app), kind, text, kbSource(target.id, target.meta.title, { text, cfiRange: cfi, chapterTitle: chapter }), (notePath) => {
    /* bz 的写入成功回调：此刻笔记已经落盘，才轮到书里多一条划线 + 一格链接 */
    let id = markId ?? '';
    if (!id) {
      const h = addHighlight(target, {
        text,
        cfiRange: cfi,
        chapterTitle: chapter,
        color: DEFAULT_HIGHLIGHT_COLOR,
      });
      id = h.id;
    }
    if (setHighlightKb(target, id, { kind, path: notePath, at: Date.now() })) {
      shell.store.touch();
      repaint();
      afterNotesChanged(target);
    }
    notify(t(kind === 'term' ? 'notice.kb.term' : 'notice.kb.passage'));
  }, app);

  if (!res.ok) notify(res.message || t('notice.kb.failed', { message: '' }), 'error');
  else if (res.message) notify(res.message, 'info');
}

/**
 * 打开一枚知识盒链接：优先让 bz 开文献预览弹窗，老版本 bz 退回打开那篇笔记。
 *
 * 两条路都以「用户能看见那篇笔记」收尾——链接点下去没反应是最差的结局。
 */
function openKbNote(path: string): void {
  const src = getShellSource();
  const app = src?.app;
  const target = String(path ?? '').trim();
  if (!app || !target) return;
  if (openBzPreview(app, target)) return;
  void app.workspace
    .openLinkText(target, '', false, { active: true })
    .catch(() => notify(t('notice.kb.missing', { path: target }), 'error'));
}

/** 动作点完把正文里的选区收掉（见 shell/selection-end.ts 的判据） */
function finishSelection(act: string): void {  if (!endsSelection(act)) return;
  getShellSource()?.clearSelection?.();
}

/**
 * 本章导读（2026-11-11）。
 *
 * 有缓存直接显示；没有才发请求——用户点了命令才走到这里，符合
 * 「不自动调用 AI」的边界。生成成功写回画像的 `guides[章名]`，
 * 同一章下次不再花钱；写不回去（没有画像）时至少这一次能看到。
 */
async function openGuide(force = false): Promise<void> {
  const src = getShellSource();
  const book = currentBook();
  if (!src || !book) {
    notify(t('notice.needBook'), 'info');
    return;
  }
  /* 正在写就别再发一次（2026-11-11 上架 review）：连点「重新生成」会
     同时挂好几个请求，先回来的那份还会被后到的覆盖，白花几次调用。 */
  const cur = getState().overlay;
  if (cur?.kind === 'guide' && cur.busy) return;
  const chapter = String(book.reading.position.chapterTitle ?? '').trim();
  if (!chapter) {
    notify(t('notice.guide.noChapter'), 'info');
    return;
  }
  const app = src.app;
  const bookId = book.id;
  /* 同一个画面只认这一章：换章 / 关卡之后回来的结果一律丢掉 */
  const same = (): boolean =>
    getState().overlay?.kind === 'guide' && getState().overlay?.chapterTitle === chapter;

  setState({ overlay: { kind: 'guide', bookId, chapterTitle: chapter, text: '', busy: true } });
  const portrait = await readPortrait(app, bookId);
  if (!same()) return;

  const cached = guideOf(portrait, chapter);
  if (cached && !force) {
    setState({ overlay: { kind: 'guide', bookId, chapterTitle: chapter, text: cached } });
    return;
  }

  const settings = shellSettings();
  /* 先看内存缓存，再刷一次「借来的配置」：用户可能刚在 bz Review 里填完
     密钥，不现读一次这边最多要等 5 秒才认（aiReadyShared 就是为这个留的）。 */
  if (!aiReady(settings) && !(await aiReadyShared(settings, getShellSource()?.app))) {
    /* 不能只弹一句灰字：用户看完还是不知道去哪儿填。引导窗带「去设置」出口，
       点一下直接落到设置页的 AI 助手组（2026-11-19 用户口径）。 */
    openAiGuide();
    setState({ overlay: null });
    return;
  }

  try {
    const res = await aiAsk(settings, {
      task: 'guide',
      text: '',
      title: book.meta.title,
      chapter,
      context: chapterDigestOf(portrait, chapter),
    });
    if (!same()) return;
    if (portrait) {
      const next = withGuide(portrait, chapter, res.text);
      if (next !== portrait) await writePortrait(app, next);
    }
    setState({ overlay: { kind: 'guide', bookId, chapterTitle: chapter, text: res.text.trim() } });
  } catch (e) {
    if (!same()) return;
    setState({
      overlay: {
        kind: 'guide',
        bookId,
        chapterTitle: chapter,
        text: (e as Error)?.message || t('guide.fail'),
        error: true,
      },
    });
  }
}

/** 正在补的书（一本书一次）：连点不该发第二个请求，一次请求要跑十几秒 */
const enrichRunning = new Set<string>();

/**
 * 补全书籍信息（2026-11-11）。
 *
 * 用户点菜单才发请求：书名 + 作者 + 画像里的样本 → 简介 / 分类 / 语言。
 * 只写空白字段——用户改过的简介、已有的分类一律不动；模型没按约定格式
 * 回答时什么都不写，宁可这次白问，也不往详情页塞一段散文。
 *
 * 2026-11-11 真机反馈补三条：
 *   · 缺什么先算一遍，两项都齐就一个请求都不发（以前齐了也问，标签每次换
 *     个说法又能凑出「新增」，于是每点一次都弹成功）；
 *   · 点了立刻说一句「正在补全…」，模型要跑十几秒，中间不该是一片空白；
 *   · 同一本书在途时忽略后续点击。
 */
export async function enrichBookMeta(bookId: string): Promise<void> {
  const src = getShellSource();
  const book = src ? liveBooks().find((b) => b.id === bookId) : undefined;
  if (!src || !book) return;
  const settings = shellSettings();
  if (!aiReady(settings) && !(await aiReadyShared(settings, getShellSource()?.app))) {
    openAiGuide();
    return;
  }
  const need = enrichNeeds(book.meta);
  /* 「归类」也值一次请求：书挂在未分类（book.shelf 空）时，哪怕简介标签都齐，
     也要让模型顺手挑一个书架分类。判断只看 book.shelf 原值——不能用 shelfOf，
     它会回退到 meta.subjects，把有标签但挂在未分类的书误判成「已归类」。 */
  const needShelf = !String(book.shelf ?? '').trim();
  if (!need.description && !need.subjects && !needShelf) {
    notify(t('notice.enrich.none'), 'info');
    return;
  }
  if (enrichRunning.has(bookId)) return;
  enrichRunning.add(bookId);
  notify(t('notice.enrich.busy', { title: book.meta.title }), 'info');
  try {
    const portrait = await readPortrait(src.app, book.id);
    const shelfNames = shelfNamePool();
    const res = await aiAsk(settings, {
      task: 'enrich',
      text: '',
      title: book.meta.title,
      author: book.meta.author,
      context: enrichSample(portrait),
      shelfNames,
    });
    const parsed = parseEnrichReply(res.text);
    const next = mergeMetaPatch(book.meta, parsed);
    /* 模型给的归类名：优先复用现有分类，没有合适的就用新名字；保留名/空不写。
       已归类的书不碰——手写过的分类不许被 AI 覆盖。 */
    const wantShelf = needShelf ? pickEnrichShelf(parsed.shelf ?? '', shelfNames) : '';
    /* 一样都没落盘：模型这回啥也没给，说清楚，别谎报成功 */
    if (!Object.keys(next).length && !wantShelf) {
      notify(t('notice.enrich.none'), 'info');
      return;
    }

    if (Object.keys(next).length) {
      Object.assign(book.meta, next);
      book.updatedAt = Date.now();
    }
    if (wantShelf) {
      const nextShelves = addBookShelf(book, wantShelf);
      src.setBookShelves(book.id, nextShelves);
      mutateState((s) => {
        s.bookShelves[book.id] = nextShelves;
        s.shelves[book.id] = nextShelves[0] ?? '';
      });
      /* 新起的名字写进名册，下次重绘这一格还在 */
      if (!shelfNames.includes(wantShelf)) {
        saveShelfList([...getState().shelfList, wantShelf]);
      }
    }
    src.store.touch();
    repaint();
    notify(enrichDoneMessage(next, wantShelf));
  } catch {
    notify(t('notice.enrich.fail'), 'error');
  } finally {
    enrichRunning.delete(bookId);
  }
}

/**
 * 补全结果那句话：补了什么说什么，归入书架时也带上类名。
 *
 * 只补到语言那一行时以前报「已补上简介与分类」——书架详情不看 language，
 * 用户看着就是「提示说补了、其实没变」（2026-11-17 真机反馈）。
 */
function enrichDoneMessage(metaPatch: Partial<BookMeta>, shelf: string): string {
  const kind = enrichDoneKind(metaPatch);
  const what =
    kind === 'desc'
      ? t('notice.enrich.doneDesc')
      : kind === 'tags'
        ? t('notice.enrich.doneTags')
        : kind === 'lang'
          ? t('notice.enrich.onlyLang')
          : kind === 'both'
            ? t('notice.enrich.done')
            : '';
  const where = shelf ? t('notice.enrich.shelf', { name: shelf }) : '';
  if (!what) return where || t('notice.enrich.none');
  return where ? `${what}；${where}` : what;
}

/**
 * 手机上从侧栏跳转完，把抽屉收起来。
 *
 * 桌面侧栏常驻是正常形态；这本书没打开 / 这一跳没有落点时不收——
 * 用户还在原地找，收起来等于多按一次。
 */
function collapseSidebarAfterJump(fromSidebar: boolean, jumped: boolean): void {
  if (!shouldCollapseSidebar({ mobile: isMobileShell(), fromSidebar, jumped })) return;
  getShellSource()?.closeSidebar?.();
}

/* ─────────── 全书画像 ─────────── */

/**
 * 建画像需要的全部外部能力。
 *
 * 每次都现装配、现 rebind：设置里的 Key、bz 的嵌入模型都可能在两次打开
 * 之间换掉，把 deps 焊死在单例里就会拿着旧模型去算新向量。
 */
function portraitDeps(bookId: string): PortraitBuildDeps | null {
  const src = getShellSource();
  if (!src) return null;
  const settings = shellSettings();
  return {
    load: (bookId) => readPortrait(src.app, bookId),
    save: async (p) => {
      const ok = await writePortrait(src.app, p);
      if (ok) setPortrait(p.bookId, p);
      return ok;
    },
    extract: (onProgress, shouldStop) => src.exportChapters({ onProgress, shouldStop, bookId }),
    /* 向量由第二大脑算（2026-11-07 决策回摆）：模型名、维度都在 bz 那边，
       这里只把正文递过去。取不到门面就直说缺什么，不退回自建嵌入——
       两套模型算出来的向量不在一个空间，混用等于静默给错结果。 */
    embed: (texts, signal) => {
      const embedder = bzEmbedder(src.app);
      if (!embedder.ai) return Promise.reject(new Error(embedder.problem || t('side.ai.embedNotReady')));
      return embedder.ai.embedDocuments(texts, signal);
    },
    summarise: async (text, signal) => {
      const res = await aiAsk(settings, { task: 'summarize', text }, { signal });
      return { digest: firstSentence(res.text), summary: res.text.trim() };
    },
    overview: async (evidence, signal) => (await aiAsk(settings, { task: 'summarize', text: evidence }, { signal })).text.trim(),
    embedModel: () => bzEmbedder(src.app).model,
    chatModel: () => settings.ai.model || '',
  };
}

/**
 * 建索引被拦下时该高亮哪一行。
 *
 * 2026-11-09 起两种建法都高亮「AI 全书问答」：对照表不再单列「书籍本地化
 * 向量检索」，整本索引是全书问答的前置步骤；压缩方案本来就是拿要点去问
 * 整本书。`can()` 不按 cap 细分，这里只是选一行给用户看。
 */
function indexCap(): Cap {
  return 'ai';
}

/** 拦截原因 → 一句人话（书没开 / 手机端 / 没配嵌入或对话模型） */
function portraitBlockMessage(reason: PortraitBlockReason): string {
  if (reason === 'mobile') return t('pt.mobile');
  if (reason === 'noEmbed') return t('side.ai.embedNotReady');
  if (reason === 'noAi') return t('side.ai.notReady');
  return t('pt.needOpen');
}

/** 展开侧栏 AI 页签里的「选建法」，并把人送到那儿（建索引入口只有这一处） */
function revealIndexPanel(): void {
  RT.aiIndexOpen = true;
  getShellSource()?.openSidebar('ai');
  repaint();
}

/**
 * 开始建索引。返回「真的跑起来了没有」——侧栏据此决定要不要收起选建法那一块：
 * 被拦下时（书没开 / 手机端 / 服务没配 / 另一本正在建）已经把原因说给用户了，
 * 此时把选项收掉等于让他重新点一遍。
 *
 * 只从**空态**开跑（重建走「确认 → 删掉 → 回空态」那一圈，见 aiidxrebuildyes），
 * 所以这里不再带「清旧块重来」的开关。
 */
async function startPortrait(book: ReaderBook, plan: PortraitPlan): Promise<boolean> {
  const src = getShellSource();
  /* 能不能建，四条一起判（portrait-gate.ts）。其中「开的是另一本书」这条
     最隐蔽：画像的正文来自阅读视图，取错了会算出一整本错向量，界面却正常。 */
  const settings = shellSettings();
  const reason = portraitBlock({
    plan,
    mobile: isMobileEnv(),
    bookId: book.id,
    openBookId: src?.openBookId() ?? '',
    /* 向量方案要的是「bz 的嵌入能力」，不是本插件设置里的某个字段 */
    embedReady: !!bzEmbedder(src?.app).ai,
    aiReady: aiReady(settings),
  });
  if (reason) {
    notify(portraitBlockMessage(reason), 'info');
    return false;
  }
  const deps = portraitDeps(book.id);
  if (!deps) return false;
  RT.portraitPlan = plan;
  const b = portraitBuilder(deps);
  return b.start({ id: book.id, title: book.meta.title || t('common.untitled') }, plan, { rebuild: false });
}

/** 无主画像：先读清单，再问一句 */
async function cleanPortraits(): Promise<void> {
  const src = getShellSource();
  if (!src) return;
  const files = await listPortraits(src.app);
  const orphans = orphanPortraits(files, liveBooks());
  if (!orphans.length) {
    notify(t('pt.clean.empty'), 'info');
    return;
  }
  RT.ptOrphans = orphans;
  openOverlay({ kind: 'ptclean' });
}

/* ─────────── 导出 ─────────── */

/**
 * 能力不够就弹解锁层，够就放行。
 *
 * 不做成「一排灰按钮」：锁标点下去要能看见「你已经攒了多少、解锁能拿到
 * 什么」，只给一句「请购买」是把人推走。
 */
export function requireCap(cap: Cap): boolean {
  if (can(cap)) return true;
  openOverlay({ kind: 'unlock', mode: cap, text: capLabel(cap) });
  return false;
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    notify(t('notice.copy.ok'));
  } catch {
    notify(t('notice.copy.failed'), 'error');
  }
}

/**
 * 复制到剪贴板的 Markdown：与落盘版共用一份正文生成器。
 *
 * 以前这里另写了一套（标题变成「书名 · 摘录」、想法用 `**想法**：`、
 * 末尾再挂一条 `— [在原文中查看]`），同一本书导出的文件和复制的文字
 * 长得不一样，用户改哪份都别扭。
 */
function exportMarkdown(bookId?: string): string {
  const src = getShellSource();
  if (!src) return t('export.noData');
  const settings = shellSettings();
  const books = bookId ? liveBooks().filter((b) => b.id === bookId) : liveBooks();
  const parts = books
    .filter((b) => (b.notes?.highlights ?? []).length)
    .map((b) => buildNotesBody(b, settings));
  return parts.join('\n\n---\n\n') || t('export.noNotes');
}

/**
 * 导出一本书到「书摘/书名.md」。
 *
 * 两个入口共用：笔记页每本书头部的「导出这本」，和书卡右键的「导出这本书」。
 * 不弹预览、不复制剪贴板——一次点击就是落一份笔记。
 */
function exportBookFile(bookId: string): void {
  /* 归档书的右键菜单也有「导出这本书」：摘录存在本机，归档不影响导出 */
  const book = bookById(bookId);
  if (!book) {
    notify(t('notice.export.needBook'));
    return;
  }
  void (async () => {
    const src = getShellSource();
    if (!src) return;
    try {
      const res = await exportBookNotes(src.app, book, shellSettings());
      if (!res) {
        notify(t('notice.export.empty'));
        return;
      }
      closeOverlay();
      notify(t('notice.export.done', { n: res.highlights, path: res.path }));
    } catch (e) {
      notify(t('notice.export.failed', { why: (e as Error)?.message || t('common.unknownError') }), 'error');
    }
  })();
}

/**
 * 对话导出：确认之后追加进阅读笔记。
 *
 * 与「导出这本书」不同，这里**追加**而不是整份重写（确认层上写明了
 * 「已有的内容不动」）：对话是随时间长出来的。2026-12-09 起改走
 * `appendBookNote`：先按书 ID 认领这本书的笔记，再写进保留区——
 * 以前这里直接拼「导出目录 + 书名」裸写，文件不带书 ID，导出认不出，
 * 同一本书照样会多出一份。
 *
 * 导出完顺手标归档——原型的「导出即归档」就是这条。
 */
async function doAiExport(): Promise<void> {
  const pending = getState().aiExport;
  if (!pending) return;
  const app = getShellSource()?.app;
  if (!app) return;
  const settings = shellSettings();
  const picked = aiSessions().filter((s) => pending.ids.includes(s.id));
  if (!picked.length) {
    setState({ aiExport: null });
    notify(t('shelf.ai.notice.empty'), 'info');
    return;
  }
  try {
    let wrote = 0;
    const paths: string[] = [];
    /* 按书分组复用 `exportTargets`（与确认层同一份分组顺序，最近的在前面）；
       路径不用它算——真实落点由 `appendBookNote` 认领决定。 */
    for (const target of exportTargets(picked, exportDirOf(shellSettings()))) {
      const group = picked.filter((s) => s.bookId === target.bookId);
      const body = sessionsMarkdown(group);
      if (!body) continue;
      const known = liveBooks().find((b) => b.id === target.bookId);
      const path = await appendBookNote(
        app,
        {
          id: target.bookId,
          title: known?.meta.title || group[0]?.bookTitle || t('export.loose'),
          author: known?.meta.author,
        },
        settings,
        body,
      );
      if (path) paths.push(path);
      wrote += group.length;
    }
    if (!wrote) {
      setState({ aiExport: null });
      notify(t('shelf.ai.notice.empty'), 'info');
      return;
    }
    for (const s of picked) archiveAiSession(s.id);
    /* 导出即归档：一次写完，不为每条会话各写一遍文件 */
    await saveAiLog(app);
    setState({ aiExport: null });
    notify(
      t('shelf.ai.notice.exported', {
        n: wrote,
        path: paths.join('、'),
      }),
    );
  } catch (e) {
    notify(t('shelf.ai.notice.failed', { why: (e as Error)?.message || t('common.unknownError') }), 'error');
  }
}

/* ─────────── 详情弹层需要的数据 ─────────── */
export function detailOf(id: string): ReaderBook | undefined {
  return liveBooks().find((b) => b.id === id);
}

/* ─────────── 主分发 ─────────── */

export interface ActionEnv {
  /** 某视图自己的重绘（弹层变化时用得上） */
  repaint?: () => void;
}

/**
 * 动作的附加信息。
 *
 * 2026-11-16 起没有「悬停触发」这一说了：工具条上的 AI 回到点击开合，
 * 这里暂时不需要字段，保留类型是为了下一次加选项时不改所有调用点。
 */
export type DispatchOpts = Record<string, never>;

/** 试听用：播一段音频，播完（或失败）就 resolve，不把 Promise 挂在那里 */
function playWav(buf: ArrayBuffer, mime = 'audio/wav'): Promise<void> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(new Blob([buf], { type: mime }));
    const audio = new Audio(url);
    let settled = false;
    const done = (): void => {
      if (settled) return;
      settled = true;
      URL.revokeObjectURL(url);
      resolve();
    };
    audio.onended = done;
    audio.onerror = done;
    void audio.play().catch(done);
  });
}

/**
 * 收起书架上所有打开的三点菜单（幂等）。
 * 与 Review 的 closeMoreMenu 同一口径：重绘 / 切页 / ESC / 点外部统一走这里，
 * 菜单节点被重绘换掉后 is-open 的残留也一并复位。
 */
export function closeStudyMoreMenu(): void {
  if (typeof document === 'undefined') return;
  document.querySelectorAll<HTMLElement>('.bzs-more-menu:not([hidden])').forEach((m) => {
    m.hidden = true;
  });
  document.querySelectorAll<HTMLElement>('.bzs-more-btn.is-open').forEach((b) => b.removeClass('is-open'));
}

function isActiveBaseBook(): boolean {
  try {
    /* 只有阅读视图正处于活动状态才按 base 门控；设置、统计等 study 页
       不因后台恰有一本 base 书打开而误伤全局入口。 */
    if (typeof document !== 'undefined' && !document.querySelector('.workspace-leaf.mod-active .bzr-reader')) {
      return false;
    }
    const source = getShellSource();
    const id = source?.openBookId?.() || getState().bookId;
    const active = liveBooks().find((book) => book.id === id);
    return active?.fileRef?.format === 'base';
  } catch {
    return false;
  }
}

export function dispatchAction(
  act: string,
  el: HTMLElement,
  _env: ActionEnv = {},
  opts: DispatchOpts = {},
): void {
  const d = el.dataset;
  /**
   * 重绘出口（P2-07）。
   *
   * 所有视图（书架、侧栏、弹层）都订阅了壳层状态，`repaint()` 一次广播就够了。
   * 以前这里还叠一个 `env.repaint?.()`：点一次卡片，`repaint()` 广播一次、
   * `env.repaint()` 又直接 `render()` 一次——同一帧里整页 `innerHTML` 重建
   * 两遍（还带 `toRows + allMarks + 封面回填`）。
   *
   * `env.repaint` 参数保留在类型里，只给「不订阅广播的局部重画」用；
   * 目前没有这种调用方。
   */
  const rerender = (): void => repaint();

  /* base 书尚未实现的入口：不静默无反应，统一给出明确的「暂不支持」回执。 */
  if (isBaseUnsupportedAction(act) && isActiveBaseBook()) {
    notify(t('notice.base.unsupported'), 'info', 2200);
    return;
  }

  switch (act) {
    /* ── 手机三点菜单：一次只开一个，菜单项本身走下面的 study 分支 ── */
    case 'more': {
      const menu = el.parentElement?.querySelector<HTMLElement>('.bzs-more-menu');
      if (!menu) break;
      const willOpen = menu.hidden;
      closeStudyMoreMenu();
      if (willOpen) {
        menu.hidden = false;
        el.addClass('is-open');
      }
      break;
    }
    /* ── 承载 ── */
    case 'study': {
      /* 进页的统一规则（返回目标、搜索范围）在 plugin.openStudy 里，
         这里只把页码递过去——四个入口（页签、图标、命令、协议）共用一套。
         2026-11-08：头栏只有一个形态，四颗图标也当页签用——点已亮的那颗
         回进来之前的页签页（nextStudyPage），所以不再有 studyback。 */
      const clicked = (d.p as StudyPage) || 'library';
      /* 对话页是高级版（2026-11-16）：页签在 render 里按权限隐藏，这里再拦
         一次——data-p 是 DOM 属性，不是权限。 */
      if (clicked === 'ai' && !requireCap('aiLog')) break;
      /* 复习页签：开关没开、或 Review 装了但不支持嵌入（< v3）时拦住。
         页签在 render 里已按同一判据隐藏，这里再拦一次——data-p 是 DOM
         属性，命令面板 / 协议能直接递一个 review 进来。 */
      if (clicked === 'review') {
        const app = getShellSource()?.app;
        if (!shellSettings().embedReview || !reviewEmbedReady(app ? findReviewApi(app) : null)) break;
      }
      const st = getState();
      getShellSource()?.openStudy(nextStudyPage(st.studyPage, clicked, st.studyBack));
      break;
    }
    case 'gostudy':
      getShellSource()?.openStudy();
      break;
    case 'closestudy':
      /* 手机上书架是全屏弹窗，需要一个明确的「关」。桌面没有这颗按钮 */
      getShellSource()?.closeStudy();
      break;
    case 'hotkey': {
      /* 点设置页的那一行：跳到宿主的快捷键设置并搜这条命令。
         名字从宿主里取，改过一次命令名也不会指错。 */
      const app = getShellSource()?.app;
      const id = d.k || '';
      const reg = (app as unknown as { commands?: { commands?: Record<string, { name?: string }> } } | undefined)
        ?.commands?.commands;
      openHotkeySettings(app, reg?.[id]?.name || id);
      break;
    }
    case 'sbtab':
      /* 入口平权：AI 与引用页签基础版也看得见，点了弹高级版对照页，不切过去。
         以前整枚页签都不渲染，用户连「有 AI」都不知道。
         引用页签有自己的能力位（2026-11-12）：它列的是笔记里的反链，与
         「划线存成双链」是两件事，被拦时弹层要点亮用户刚点的那一行。 */
      if (d.tab === 'ai' && !requireCap('ai')) break;
      if (d.tab === 'cites' && !requireCap('cites')) break;
      if (d.tab === 'ai' && isActiveBaseBook()) {
        notify(t('notice.base.unsupported'), 'info', 2200);
        break;
      }
      if (d.tab) setState({ sideTab: d.tab as never });
      break;
    case 'swap':
      getShellSource()?.openStudy('library');
      break;

    /* ── 弹层开关 ── */
    case 'close':
      /* 从详情进编辑的关掉后回详情（R17）；其余弹层照旧 */
      closeOrBackTo(getState().overlay);
      break;
    case 'search':
      overlay('search');
      break;
    case 'import':
      getShellSource()?.openImport();
      break;
    case 'typography':
      overlay('typography');
      break;
    /* 排版浮层里「恢复设置页排版」：清掉本书当前平台的快照，回到全局 */
    case 'resetbooklayout': {
      const src = getShellSource();
      const id = src?.openBookId?.() || '';
      if (id) src?.resetBookTypography?.(id);
      bumpOverlayRev();
      break;
    }
    /* 朗读设置（2026-11-14 二轮）：不再在正文右上角弹面板（挡字、挡翻页），
       直接去设置页的朗读组。底条那颗齿轮走的就是这里。 */
    case 'ttstune':
      getShellSource()?.openStudy('settings');
      focusTtsSettings();
      break;
    case 'bookmap':
      /* 2026-11-21：全书鸟瞰下放基础版，不再设门。 */
      overlay('bookmap');
      break;
    /* 本章导读（2026-11-11）：命令与「重新生成」都走同一个函数 */
    case 'guide':
      if (!requireCap('aiChat')) break;
      void openGuide();
      break;
    case 'guidetry':
      if (!requireCap('aiChat')) break;
      void openGuide(true);
      break;
    case 'poster':
      /* 周报和书摘图片以前共用 card；书摘下放基础版后，周报自己立一道门禁 */
      if (!requireCap('poster')) break;
      overlay('poster');
      break;
    case 'setgoal':
      overlay('setgoal');
      break;
    case 'setdailygoal': {
      if (!requireCap('stats')) break;
      const n = Number(d.v);
      if (Number.isFinite(n)) {
        getShellSource()?.setDailyGoal(n);
        /* setDailyGoal 只写盘 + toast，不广播；统计页的 chips 和数字
           要等下一次重绘才会变。这里补一次，点完立刻看到高亮。 */
        repaint();
      }
      break;
    }
    /* ── 统计页：范围 / 口径 / 重算预演 / 报告出口 ──
       重算只在 stats-ui 的内存里生效，checkins 一行都不写回 store。 */
    case 'statsrange': {
      /* 五个档位：全量 / 今天 / 近 7 天 / 近 30 天 / 近一年。
         未知值回落全量（手改 DOM 或旧按钮残留都不该让页面空白）。 */
      const r = d.v === 'today' || d.v === 'week' || d.v === 'month' || d.v === 'year' ? d.v : 'all';
      setStatsUi({ range: r, preview: false });
      rerender();
      break;
    }
    case 'statstab':
      setStatsUi({ tab: (d.v || 'overview') as StatsTab });
      rerender();
      break;
    case 'statsday':
      /* 再点同一天就收起（热力格只当开关用，不做多选） */
      setStatsUi({ day: getStatsUi().day === d.v ? '' : d.v });
      rerender();
      break;
    case 'statsaudit':
      setStatsUi({ audit: d.v === 'wall' ? 'wall' : 'checkin', preview: false });
      rerender();
      break;
    case 'statsrecalc':
      setStatsUi({ preview: true });
      rerender();
      break;
    case 'statscancel':
      setStatsUi({ preview: false });
      rerender();
      break;
    case 'statsapply':
      setStatsUi({ recalced: true, preview: false });
      rerender();
      break;
    case 'statsrestore':
      setStatsUi({ recalced: false, preview: false });
      rerender();
      break;
    case 'statscopy': {
      if (!requireCap('stats')) break;
      void copyText(statsReportOf(currentStatsView(), getStatsUi()));
      const label = el.textContent;
      el.textContent = t('notice.copy.ok');
      window.setTimeout(() => { el.textContent = label; }, 1500);
      break;
    }
    case 'statsposter':
      if (!requireCap('stats')) break;
      downloadStatsPoster(statsModelOf(currentStatsView(), getStatsUi()));
      break;

    /* 设置页「调试日志」那一行：开关只负责抓，抓到的这份 JSON 从这里
       复制走（真机没法翻数据目录，只能靠粘贴板带出来）。 */
    case 'debugcopy': {
      const snap = debugSnapshot();
      void copyText(JSON.stringify(snap, null, 2));
      break;
    }

    case 'reset':
      overlay('reset');
      break;
    case 'export':
      /* 导出整本摘录 2026-11-22 下放基础版：弹层照开，只是不再设门。 */
      overlay('export', d.id ? { bookId: d.id } : {});
      break;

    /* ── 书库 ── */
    case 'detail':
      if (d.id) overlay('detail', { bookId: d.id });
      break;

    /* ── 关于条 ──
       五个出口都是「离开设置页去别处」：不写数据、不改偏好，所以这里
       一不 commit()、二不重绘，只把用户送到目的地。 */
    case 'aboutgithub':
      window.open(REPO_URL, '_blank', 'noopener,noreferrer');
      break;
    case 'aboutvideo':
      /* 关于条看推荐向那期，侧栏 AI 页签看 AI 知识库那期：两条各指各的，
         别为了少一个常量又合并回去（tests/about-actions.test.ts 守着）。
         2026-12-01 起地址按界面语言分：简体中文 B 站，其余 YouTube 合集。 */
      window.open(videoTutorialUrl(locale()), '_blank', 'noopener,noreferrer');
      break;
    case 'copygroup':
      void copyGroupId();
      break;
    /* 支持作者（2026-11-10）：上排第五个出口。打赏与激活码是两条线——
       基础版用户也能在这里支持作者，所以这里不设 requireCap 门禁。 */
    case 'support':
      openSupportDialog();
      break;
    /* 关于条里的「更新日志」：回看任意一版，不动「已看过」记录。
       自动弹只有升级后那一次，没有常驻入口就再也找不回来。 */
    case 'changelog':
      getShellSource()?.openChangelog();
      break;

    /* ── 书卡右键菜单 ──
       书卡上原来钉着「阅读 / 收藏 / 标为读完」三颗按钮，每张卡都被
       这三颗占掉一行，封面墙反而看不清书。改成右键（手机长按）菜单，
       顺带把「改名」「移除书库」这两个真正需要入口的动作放进去。 */
    case 'bookmenu': {
      const id = d.id || '';
      /* 归档书不在 liveBooks 里：菜单要能对它们打开（恢复回书架）。 */
      const book = bookById(id);
      if (!book) break;
      const src = getShellSource();
      const runAction = (act: BookMenuAction): void => {
        if (act === 'open') {
          if (book.fileRef.fileMissing) return;
          openBookById(id);
          return;
        }
        if (act === 'relocate') { overlay('missing', { bookId: id }); return; }
        if (act === 'detail') { overlay('detail', { bookId: id }); return; }
        /* 加入复习：选范围 → 三选一制卡 → 交给 bz Review */
        if (act === 'review') { void openBookReviewAdd(getShellSource()?.app, book); return; }
        /* 补全信息（2026-11-11）：用户点了才发请求，只填空白字段。
           2026-11-26 作者定稿下放基础版：不再过 aiChat 那道门，改用
           用户自己的 Key；AI 未配置时 enrichBookMeta 自己提示。 */
        if (act === 'enrich') { void enrichBookMeta(id); return; }
        /* 导出整本摘录 2026-11-22 下放基础版：不再弹对照表。 */
        if (act === 'export') { exportBookFile(id); return; }
        if (act === 'fav') {
          const on = toggleFav(id);
          notify(on ? t('notice.fav.on') : t('notice.fav.off'));
          rerender();
          return;
        }
        if (act === 'done') { toggleDone(id); return; }
        if (act === 'editmeta') { openEditMeta(id); return; }
        /* 分类由桌面浮层自己接管；手机端在下面单独开下一页。 */
        if (act === 'shelf') return;
        if (act === 'remove') { overlay('removebook', { bookId: id }); return; }
        /* 归档书走这一条：跳过「移出书架」，直接进彻底删除确认框 */
        if (act === 'purge') { overlay('purgebook', { bookId: id }); return; }
        /* 归档书恢复回书架：数据全在，清掉归档标记即可，进度划线原样接回 */
        if (act === 'restore') {
          const s = getShellSource();
          if (!s || !s.repo.restore(book)) return;
          s.store.touch();
          hydrateLibrary(s.repo.all(), getState().goal, getState().shelfList);
          setState({ libFilter: 'all' });
          rerender();
          notify(t('notice.book.revived', { n: 1 }));
        }
      };

      const archived = typeof book.archivedAt === 'number';
      const done = !!book.reading.stats.completedTime || (book.reading.position.percent || 0) >= 0.99;
      const items = bookMenuItems({
        done,
        fav: getState().favIds.includes(id),
        missing: book.fileRef.fileMissing === true,
        archived,
      });

      /* 桌面走自绘浮层；手机端不换皮，继续用宿主原生 Menu。 */
      if (!isMobileShell() && src?.app) {
        const app = src.app;
        const shelfRows = (): BookMenuShelfRow[] => {
          const books = liveBooks();
          const used = books.map((b) => shelvesOf(b));
          const names = orderShelves(
            getState().shelfList,
            used.flatMap((list) => (list.length ? list : [NO_SHELF])),
          ).filter((n) => n !== ALL_SHELF);
          const current = new Set(shelvesOf(bookById(id) ?? book));
          return names.map((name) => ({
            name,
            count: countInShelf(used, name, NO_SHELF),
            checked: name === NO_SHELF ? current.size === 0 : current.has(name),
            inbox: name === NO_SHELF,
          }));
        };
        openBookMenuPanel({
          anchor: { x: Number(d.x) || 0, y: Number(d.y) || 0 },
          trigger: el,
          getModel: () => {
            const fresh = bookById(id) ?? book;
            return {
              row: toRow(app, fresh),
              items: bookMenuItems({
                done:
                  !!fresh.reading.stats.completedTime ||
                  (fresh.reading.position.percent || 0) >= 0.99,
                fav: getState().favIds.includes(id),
                missing: fresh.fileRef.fileMissing === true,
                archived: typeof fresh.archivedAt === 'number',
              }),
              shelves: shelfRows(),
            };
          },
          onAction: runAction,
          onAssignShelf: (name) => {
            assignShelf([id], name);
            rerender();
          },
          onCreateShelf: (name) => {
            const err = shelfNameError(name, shelfNamePool());
            if (err) return t(SHELF_ERR_KEY[err]);
            const clean = cleanShelfName(name);
            saveShelfList([...getState().shelfList, clean]);
            assignShelf([id], clean);
            rerender();
            return null;
          },
          onManageShelf: () => overlay('shelves'),
        });
        break;
      }

      const menu = new Menu();
      for (const it of items) {
        if (it.sepBefore) menu.addSeparator();
        menu.addItem((i) => {
          i.setTitle(it.title).setIcon(it.icon);
          /* 文件丢了就禁用「阅读」，其余照旧：书还在，用户要知道点不动的原因 */
          if (it.disabled) i.setDisabled(true);
          if (it.act === 'shelf')
            i.onClick(() =>
              openShelfMenu([id], { x: Number(d.x) || 0, y: Number(d.y) || 0 }),
            );
          else i.onClick(() => runAction(it.act));
        });
      }
      menu.showAtPosition({ x: Number(d.x) || 0, y: Number(d.y) || 0 });
      /* 原生 Menu 不给「染红一个条目」的 API：弹出之后按顺序把危险项
         标出来。菜单是宿主 DOM（不在 .bzs-shell 里），样式见 common.css
         的 .bzs-menu-danger。`dom` 没进类型声明，运行时才有。 */
      const menuDom = (menu as unknown as { dom?: HTMLElement }).dom;
      const rows = menuDom?.querySelectorAll<HTMLElement>('.menu-item');
      if (rows?.length) {
        const dangerIdx = items.map((i) => !!i.danger);
        rows.forEach((row: HTMLElement, i: number) => {
          if (dangerIdx[i]) row.classList.add('bzs-menu-danger');
        });
      }
      break;
    }
    case 'editmeta':
      if (d.id) openEditMeta(d.id);
      break;
    case 'metasave': {
      /* 含归档记录（R6）：归档书从详情也能进编辑，liveBooks 会找不到 */
      const book = bookById(d.id || '');
      if (!book) break;
      const o = getState().overlay;
      const pending = o?.kind === 'editmeta' && o.pendingRestore === true;
      /* 待还原时先记下「默认值长什么样」，保存后据此判断是纯还原还是又改了字 */
      const before = pending ? restoreDraftOf(book) : null;
      const input = readMetaDraft();
      const title = input.title.trim();
      if (!title) {
        notify(t('notice.editmeta.empty'), 'error');
        break;
      }
      const changed = commitMetaEdit(book, input, pending);
      if (changed) {
        book.updatedAt = Date.now();
        getShellSource()?.store.touch();
      }
      const norm = (s: string): string => String(s ?? '').trim();
      const pureRestore =
        before !== null &&
        norm(input.title) === norm(before.title) &&
        norm(input.author) === norm(before.author) &&
        norm(input.description) === norm(before.description);
      /* 从详情进编辑的保存后回详情（R17） */
      closeOrBackTo(o);
      rerender();
      if (pureRestore) notify(t('notice.editmeta.restored'));
      else notify(changed ? t('notice.editmeta.saved') : t('notice.editmeta.unchanged'));
      break;
    }
    case 'metarestore': {
      /* 草稿式还原（2026-11-30 review R2/R3）：点按钮只把默认值填进输入框，
         点「保存」才真正写数据；点「取消」什么都不发生。以前点了就写数据 +
         落盘，用户点取消也回不去。不动封面（封面有自己的「还原原版封面」）。 */
      const book = bookById(d.id || '');
      const o = getState().overlay;
      if (!book || o?.kind !== 'editmeta') break;
      setState({
        overlay: {
          ...o,
          draft: restoreDraftOf(book),
          pendingRestore: true,
          metaConfirm: false,
          rev: (o.rev ?? 0) + 1,
        },
      });
      notify(t('editmeta.restore.pending'), 'info');
      break;
    }
    case 'coverpick': {
      /* 点常驻的文件输入；选完由弹层绑定好的 change 处理（见 overlay 的
         bindCoverInput），桌面和手机都走系统自己的选图面板（手机是相册）。 */
      const input = document.querySelector<HTMLInputElement>('[data-role="coverfile"]');
      if (!input) break;
      input.value = '';
      input.click();
      break;
    }
    case 'coverclear': {
      /* 还原原版封面：删掉上传的图、清标记与路径，回到书里解出来的那张
         （TXT 这类没有原封面的回到占位色块）。 */
      const id = d.id || '';
      if (!id) break;
      void (async () => {
        const src = getShellSource();
        /* 含归档记录（R6） */
        const book = bookById(id);
        if (!src || !book) return;
        await removeCustomCover(src.app, book);
        delete book.meta.coverEdited;
        delete book.meta.coverPath;
        book.updatedAt = Date.now();
        src.store.touch();
        bumpEditMetaRev();
        rerender();
        notify(t('notice.cover.restored'));
      })();
      break;
    }
    case 'removebook':
      if (d.id) overlay('removebook', { bookId: d.id });
      break;
    case 'purgebook':
      if (d.id) overlay('purgebook', { bookId: d.id });
      break;
    case 'purgedel': {
      /* 彻底删除（2026-11-18）：连记录带数据一起删，输入书名确认防误触。
         不碰书籍源文件、不碰已导出的书摘笔记；笔记里的双链会因此断掉。
         2026-11-25：查找范围扩到含归档记录——归档书的菜单入口就是这一条，
         只在 liveBooks 里找会让确认后静默不删。 */
      const id = d.id || '';
      const src = getShellSource();
      const book = bookById(id);
      if (!src || !book) break;
      /* 输入框只在确认弹层里找：全库同名 input 不止一个（改名、搜索都用
         data-role），document 上取会抓到别人家的框。 */
      const box = el.closest('.bzs-modal') ?? document;
      const typed = (box.querySelector<HTMLInputElement>('[data-role="purge"]')?.value ?? '').trim();
      if (typed !== (book.meta.title || t('common.untitled'))) {
        notify(t('notice.purge.mismatch'), 'error');
        break;
      }
      /* 上传的封面图也一起清掉（2026-11-30 review R13）：记录都删了，
         covers/ 里再留一张图只是占空间和隐私残留。 */
      void removeCustomCover(src.app, book).catch(() => undefined);
      src.repo.remove(id);
      src.store.touch();
      /* 书真删了，知识库镜像跟着删：索引里不该还留着这本书的划线 */
      void kbSyncDrop(src.app, book);
      /* 三份缓存同步清掉，否则已删的书还留在收藏/分类索引里 */
      hydrateLibrary(liveBooks(), getState().goal, getState().shelfList);
      if (getState().bookId === id) setState({ bookId: null });
      closeOverlay();
      rerender();
      notify(t('notice.purge.done', { title: book.meta.title || t('common.untitled') }));
      break;
    }
    case 'removebookdo': {
      const id = d.id || '';
      const src = getShellSource();
      const book = liveBooks().find((b) => b.id === id);
      if (!src || !book) break;
      /* 移出书架 = 归档：记录与数据一条不删，重新导入同一份文件会复活。
         真删（连数据一起）只留给设置页的清理入口。 */
      src.repo.archive(book);
      src.store.touch();
      if (getState().bookId === id) setState({ bookId: null });
      closeOverlay();
      rerender();
      notify(t('notice.book.archived', { title: book.meta.title || t('common.untitled') }));
      break;
    }
    case 'archivebook': {
      /* 失联弹层里的「移出书架」：与上面的 removebookdo 走同一条归档 */
      const id = d.id || '';
      const src = getShellSource();
      const book = liveBooks().find((b) => b.id === id);
      if (!src || !book) break;
      src.repo.archive(book);
      src.store.touch();
      closeOverlay();
      rerender();
      notify(t('notice.book.archived', { title: book.meta.title || t('common.untitled') }));
      break;
    }
    case 'relocateauto': {
      /* 失联书：在库里按内容指纹找同一份文件，找到就把记录挪过去 */
      const id = d.id || '';
      const src = getShellSource();
      const book = liveBooks().find((b) => b.id === id);
      if (!src || !book) break;
      void (async () => {
        const fp = book.fileRef.fingerprint;
        if (!fp) {
          notify(t('notice.missing.noFingerprint'));
          return;
        }
        const files = scanVault(src.app, [book.fileRef.format]);
        for (const f of files) {
          const owner = src.repo.byPath(f.path);
          if (owner && owner.id !== book.id) continue; // 已属于另一条记录，别抢
          const cand = await readFingerprint(src.app, f.path, f.size);
          if (cand !== fp) continue;
          src.repo.relocate(book, f.path);
          src.store.touch();
          closeOverlay();
          rerender();
          notify(t('notice.missing.found', { path: f.path }));
          return;
        }
        notify(t('notice.missing.notFound'));
      })();
      break;
    }
    case 'relocatepick': {
      /* 失联书：用户从库外选文件。先算指纹校验，对得上才写进库里再重连 */
      const id = d.id || '';
      const src = getShellSource();
      const book = liveBooks().find((b) => b.id === id);
      if (!src || !book) break;
      void pickAndRelocate(src, book);
      break;
    }
    case 'openbook':
      // 书籍详情是个弹层：点了「开始阅读」就该把它收掉，
      // 否则书在底下打开、详情盖在上面，看着像没反应
      closeOverlay();
      if (d.id) openBookById(d.id);
      break;
    case 'missing':
      /* 详情页里失联书的主按钮：直接进「重新定位」 */
      if (d.id) overlay('missing', { bookId: d.id });
      break;
    case 'fav':
      if (d.id) {
        const on = toggleFav(d.id);
        notify(on ? t('notice.fav.on') : t('notice.fav.off'));
      }
      break;
    case 'done':
      toggleDone(d.id);
      break;
    /* ── 书库批量选择 ──
       勾选、全选、批量归类、批量移出共用同一份选中集合；执行时只认
       「选中 ∩ 当前可见」，换过筛选 / 分类 / 搜索词也不会误伤别的书。
       选完不清空：同一批书常常要连着归一次类、再移出书架。 */
    case 'libsel':
      mutateState((s) => {
        s.libSelect = !s.libSelect;
        s.libSel = [];
      });
      break;
    case 'libselpick':
      if (d.id) {
        mutateState((s) => {
          s.libSel = togglePick(s.libSel, d.id as string);
        });
      }
      break;
    case 'libselall':
      mutateState((s) => {
        s.libSel = toggleAll(s.libSel, visibleBookIds());
      });
      break;
    case 'libselclass': {
      const ids = selectedBookIdsOrNotify();
      if (!ids) break;
      /* 从工具条点进来没有右键坐标：菜单贴着这颗按钮的下沿弹 */
      const box = el.getBoundingClientRect();
      openShelfMenu(ids, { x: box.left, y: box.bottom + 4 }, true);
      break;
    }
    /* 归档页的批量恢复（2026-12-12）：归档书不在在架集合里，不能走「移出」；
       恢复到书架和单本菜单同一条路，清归档标记，进度 / 划线原样接回。 */
    case 'libselrestore': {
      const ids = selectedBookIdsOrNotify();
      if (!ids) break;
      const src = getShellSource();
      if (!src) break;
      let n = 0;
      for (const id of ids) {
        const book = allBooks().find((b) => b.id === id);
        if (!book || typeof book.archivedAt !== 'number') continue;
        if (src.repo.restore(book)) n += 1;
      }
      if (!n) break;
      src.store.touch();
      hydrateLibrary(src.repo.all(), getState().goal, getState().shelfList);
      mutateState((s) => {
        s.libFilter = 'all';
        s.libSelect = false;
        s.libSel = [];
      });
      notify(t('notice.book.revived', { n }));
      break;
    }
    case 'libselremove': {
      const ids = selectedBookIdsOrNotify();
      if (!ids) break;
      overlay('removebooks', { ids });
      break;
    }
    case 'removebooksdo': {
      /* 从确认框进来认弹层带着的那份 ids（按钮上写的是这个本数）；
         别的入口没有弹层就现场算一次。 */
      const ids = getState().overlay?.ids ?? selectedBookIds();
      const src = getShellSource();
      if (!src || !ids.length) break;
      /* 移出书架 = 归档：记录与数据一条不删，重新导入同一份文件会复活。
         循环里跳过已经不在架上的书，最后按真正归档的本数回报。 */
      let n = 0;
      for (const id of ids) {
        const book = liveBooks().find((b) => b.id === id);
        if (!book) continue;
        src.repo.archive(book);
        n += 1;
      }
      if (!n) break;
      src.store.touch();
      /* 正打开的书也在这一批里：别让阅读页还挂着一本地位已变的书 */
      if (ids.includes(getState().bookId ?? '')) setState({ bookId: null });
      mutateState((s) => {
        s.libSelect = false;
        s.libSel = [];
      });
      closeOverlay();
      notify(t('notice.book.archivedN', { n }));
      break;
    }
    case 'libfilter':
      if (d.v) setState({ libFilter: d.v as never });
      break;
    /* 桌面端排序是三颗平铺的 chip（窄屏走 libsortmenu） */
    case 'libsort':
      if (d.v) setState({ libSort: d.v as never });
      break;
    case 'libview':
      if (d.v) setState({ libView: d.v as never });
      break;
    /* 窄屏书库：搜索框按需展开。展开后把光标放进输入井——
       点这一下的全部目的就是打字，还要再点一次输入框就白做了。 */
    case 'libsearchtoggle': {
      const open = !getState().libSearchOpen;
      setState({ libSearchOpen: open });
      if (open) {
        window.setTimeout(() => {
          document.querySelector<HTMLInputElement>('[data-role="libkw"]')?.focus();
        }, 0);
      }
      break;
    }
    case 'libfiltermenu': {
      const box = el.getBoundingClientRect();
      const menu = new Menu();
      for (const [value, key] of LIB_FILTERS) {
        menu.addItem((item) =>
          item
            .setTitle(t(key))
            .setChecked(getState().libFilter === value)
            .onClick(() => setState({ libFilter: value })),
        );
      }
      menu.showAtPosition({ x: box.left, y: box.bottom + 4 });
      break;
    }
    case 'libsortmenu': {
      /* 窄屏排序：一颗 chip + 宿主自己的菜单——跟主题走，手机上还是原生的
         底部动作面板。桌面已经平铺成三颗 chip，不走这里。 */
      const box = el.getBoundingClientRect();
      const menu = new Menu();
      for (const [value, key] of LIB_SORTS) {
        menu.addItem((item) =>
          item
            .setTitle(t(key))
            .setChecked(getState().libSort === value)
            .onClick(() => setState({ libSort: value })),
        );
      }
      menu.showAtPosition({ x: box.left, y: box.bottom + 4 });
      break;
    }
    case 'shelf':
      if (d.v) setState({ libShelf: d.v });
      break;

    /* ── 分类管理 ──
       入口在书卡菜单「归入分类…」的下一层（新建 / 管理两条）。所有动作改的
       都是那份名单，与「书归哪一类」是两件事：改名会把这一类的书一起改过去，
       删除则把书退回「未分类」（书、进度、划线一条不动）。 */
    /* 改名 / 删除确认里的「取消」：三态共用一层弹层，回名单就是重开一次 */
    case 'shelves':
      overlay('shelves');
      break;
    case 'shelfcreate': {
      const input = document.querySelector<HTMLInputElement>('[data-role="shelfnew"]');
      const raw = input?.value ?? '';
      const err = shelfNameError(raw, shelfNamePool());
      if (err) {
        notify(t(SHELF_ERR_KEY[err]), 'error');
        break;
      }
      const name = cleanShelfName(raw);
      saveShelfList([...getState().shelfList, name]);
      const bookId = d.id || '';
      /* 只有从**批量工具条**的「新建分类…」进来，建好才把整批放进去；
         多选状态下从某本书的菜单点进来，仍只归那一本（菜单是对着它弹的）。 */
      const picked = d.batch ? selectedBookIds() : [];
      const ids = picked.length ? picked : bookId ? [bookId] : [];
      if (ids.length) {
        closeOverlay();
        assignShelf(ids, name);
      } else {
        bumpOverlayRev();
      }
      break;
    }
    case 'shelfrename':
      if (d.name) overlay('shelves', { mode: 'rename', text: d.name });
      break;
    case 'shelfrenamesave': {
      const from = d.name || '';
      const input = document.querySelector<HTMLInputElement>('[data-role="shelfrename"]');
      const err = shelfNameError(input?.value ?? '', shelfNamePool().filter((x) => x !== from));
      if (err) {
        notify(t(SHELF_ERR_KEY[err]), 'error');
        break;
      }
      const src = getShellSource();
      if (!src) break;
      const to = cleanShelfName(input?.value ?? '');
      /* 书自带分类的书（归属字段是空的）也要跟着走：改名之后它们才第一次
         真正「有归属」，否则会退回 EPUB 里的旧分类名，看起来像没改成。
         遍历全量书（含已移出书架的）：归档书的归属字段留着旧名字，
         下次启动重建索引时那一格又会冒回分类条。 */
      for (const b of allBooks()) {
        const list = renameInBook(b, from, to);
        if (list.length) src.setBookShelves(b.id, list);
        else if (shelfOf(b) === from) src.setBookShelves(b.id, [to]);
      }
      reshapeShelfCache(from, to);
      saveShelfList(renameShelf(getState().shelfList, from, to));
      /* 正筛着这一类时改名：筛选值还指着旧名字，画面会立刻空掉 */
      if (getState().libShelf === from) setState({ libShelf: to });
      overlay('shelves');
      notify(t('shelves.renamed', { name: to }));
      break;
    }
    case 'shelfdel':
      if (d.name) overlay('shelves', { mode: 'del', text: d.name });
      break;
    case 'shelfdeldo': {
      const name = d.name || '';
      const src = getShellSource();
      if (!src || !name) break;
      /* 删除 = 书退回「未分类」，不是连书一起删。归属字段清空，
         下次打开会退回 EPUB 自带的分类名——那句「回到未分类」说的就是这个。
         同样遍历全量书：跳过归档书的话，旧分类名会随下次重建索引复活。 */
      for (const b of allBooks()) {
        if (shelvesOf(b).includes(name)) src.setBookShelves(b.id, dropFromBook(b, name));
      }
      reshapeShelfCache(name, '');
      saveShelfList(dropShelf(getState().shelfList, name));
      if (getState().libShelf === name) setState({ libShelf: ALL_SHELF });
      overlay('shelves');
      notify(t('shelves.deleted', { name }));
      break;
    }
    case 'shelfmove': {
      const dir = d.v === 'down' ? 'down' : 'up';
      saveShelfList(moveShelf(getState().shelfList, d.name || '', dir));
      bumpOverlayRev();
      break;
    }

    /* ── 笔记 ── */
    case 'notefilter':
      if (d.v) setState({ noteFilter: d.v });
      break;
    /* 标签筛选（2026-12-07，fb-20261127-qqg-06）：点卡片上的标签或标签云里
       的一枚，只留带它的标注；再点同一枚取消。父级匹配在过滤函数里。 */
    case 'notetag':
      if (d.v === undefined) break;
      setState({ noteTag: getState().noteTag === d.v ? '' : d.v });
      break;
    case 'notetagmenu':
      setState({ noteTagOpen: !getState().noteTagOpen });
      break;
    /* 书名范围（2026-12-07，fb-20261127-qqg-01）：与书架搜索同一套菜单，
       只是改的是笔记页那份状态。 */
    case 'noterange':
      openScopeMenu(el, getState().noteRange, applyNoteRange, () => {
        setState({ noteRangePick: !getState().noteRangePick });
        repaint();
      });
      break;
    case 'noterangepick': {
      const id = d.id || '';
      if (!id) break;
      const cur = getState().noteRange;
      const picked = new Set(cur.kind === 'books' ? cur.ids : []);
      if (picked.has(id)) picked.delete(id);
      else picked.add(id);
      applyNoteRange(picked.size ? { kind: 'books', ids: [...picked] } : ALL_BOOKS_SCOPE);
      break;
    }
    case 'reviewnext':
      mutateState((s) => {
        s.reviewIdx += 1;
      });
      break;
    case 'jumpmark':
      jumpMark(d.id, d.book);
      break;
    /* ── 标注多选 / 批量操作 ── */
    case 'notesel':
      mutateState((s) => {
        s.noteSelect = !s.noteSelect;
        s.noteSel = [];
      });
      break;
    case 'notepick':
      if (d.id) {
        mutateState((s) => {
          s.noteSel = togglePick(s.noteSel, d.id as string);
        });
      }
      break;
    case 'noteall': {
      const st = getState();
      /* 全选只认「眼前这一屏」：范围、标签、颜色、关键词四道条件一起算，
         否则会把看不见的标注也圈进来（与 2026-11-25 的 note-select 同一口径） */
      const scoped = filterBooksByScope(liveBooks(), st.noteRange, shelvesOf);
      const shown = filterMarks(allMarks(scoped), st.noteFilter, st.noteKw, st.noteTag).map((m) => m.id);
      mutateState((s) => {
        s.noteSel = toggleAll(s.noteSel, shown);
      });
      break;
    }
    case 'notedrop':
      if (!getState().noteSel.length) {
        notify(t('notice.select.pick'), 'info');
        break;
      }
      overlay('notedrop');
      break;
    case 'notedropdo':
      dropSelectedMarks();
      break;

    /* ── 对话（书架第三页） ──
       筛选与排法只改界面状态；归档 / 删除落回 data/ai-session 的内存列表；
       导出先弹确认层（原型同款），确认后把 Markdown 追加进阅读笔记。 */
    case 'aifilter':
      if (d.v) setState({ aiKind: d.v });
      break;
    case 'aigroup':
      if (d.v === 'book' || d.v === 'time') setState({ aiGroup: d.v });
      break;
    case 'aiexpand': {
      const id = d.id || '';
      if (!id) break;
      mutateState((s) => {
        s.aiOpen = s.aiOpen.includes(id) ? s.aiOpen.filter((x) => x !== id) : [...s.aiOpen, id];
      });
      break;
    }
    case 'aiclearkw':
      setState({ aiKw: '' });
      break;
    case 'aiarchive': {
      /* 对话留档是高级版（2026-11-16）：归档、删除、导出都挂 aiLog，
         不是只挂侧栏那一个「存档这段对话」。 */
      if (!requireCap('aiLog')) break;
      const s = aiSessionById(d.id || '');
      if (!s) {
        notify(t('shelf.ai.notice.deleted'), 'error');
        break;
      }
      if (s.archivedAt) break;
      /* 先改内存再排队写盘：写盘失败时界面仍然是对的（data/ai-log 内只 warn） */
      void archiveAiSessionAndSave(getShellSource()?.app, s.id);
      /* 归档只改 ai-sessions.json 的标记，不写笔记；说「已归档到某条路径」
         是假成功（2026-11-16 修）。导出到笔记是另一颗按钮的事。 */
      notify(t('shelf.ai.archived'));
      repaint();
      break;
    }
    case 'aidelete': {
      if (!requireCap('aiLog')) break;
      const id = d.id || '';
      if (!aiSessionById(id)) break;
      void removeAiSessionAndSave(getShellSource()?.app, id);
      mutateState((s) => {
        s.aiOpen = s.aiOpen.filter((x) => x !== id);
      });
      notify(t('shelf.ai.notice.deleted'));
      break;
    }
    case 'aiexportall': {
      if (!requireCap('aiLog')) break;
      const list = aiSessions();
      if (!list.length) {
        notify(t('shelf.ai.notice.empty'), 'info');
        break;
      }
      setState({ aiExport: { title: t('shelf.ai.confirm.all'), ids: list.map((s) => s.id) } });
      break;
    }
    case 'aiexportbook': {
      if (!requireCap('aiLog')) break;
      const list = aiSessions().filter((s) => s.bookId === (d.id || ''));
      if (!list.length) break;
      setState({
        aiExport: {
          title: t('shelf.ai.confirm.book', { title: list[0].bookTitle }),
          ids: list.map((s) => s.id),
        },
      });
      break;
    }
    case 'aicancel':
      if (getState().aiExport) setState({ aiExport: null });
      break;
    case 'aiexportok':
      if (!requireCap('aiLog')) break;
      void doAiExport();
      break;
    /* ── 读完仪式 ──
       星星只改 class 不重绘：重绘会把用户刚输入的一句话清掉 */
    case 'rate': {
      const v = Number(d.v) || 0;
      const box = el.closest('.bzs-stars');
      if (!box) break;
      [...box.querySelectorAll('.bzs-star')].forEach((st, i) => st.classList.toggle('on', i < v));
      break;
    }
    case 'finishsave': {
      const id = d.id || getState().bookId;
      const book = id ? liveBooks().find((b) => b.id === id) : undefined;
      const box = el.closest('.bzs-modal');
      closeOverlay();
      if (!book) break;
      const stars = box ? box.querySelectorAll('.bzs-star.on').length : 0;
      const ta = box?.querySelector('textarea');
      book.reading.stats.rating = stars || undefined;
      book.reading.stats.review = (ta as HTMLTextAreaElement | null)?.value.trim() || undefined;
      /* 读完时间在这一刻才落（2026-11-27 确认制）：翻到末页不算，用户点
         「保存」才算。重读时 completedTime 保留第一次读完的时间——那是
         「第一次读完」的纪念；每一轮各自的起止在 readthroughs 里。 */
      if (!book.reading.stats.completedTime) book.reading.stats.completedTime = Date.now();
      finishReadthrough(book.reading);
      book.updatedAt = Date.now();
      getShellSource()?.store.touch();
      notify(stars ? t('notice.rating.stars', { stars }) : t('notice.rating.done'));
      break;
    }
    /* 跳过 = 这一轮没读完：不写读完时间、不闭合轮次。下次翻到末页再问。 */
    case 'finishskip':
      closeOverlay();
      break;

    case 'copymd':
      /* 导出整本摘录 2026-11-22 下放基础版，不再设门。 */
      void copyText(exportMarkdown(d.book || undefined));
      break;
    /**
     * 一次点击导出：直接写到「书摘/书名.md」，不弹预览。
     *
     * 弹层留给「想换个格式 / 先看一眼」的场景；最常见的动作是
     * 「把这本的划线收进笔记库」，中间隔一个预览就是多一次点击。
     */
    case 'exportfile': {
      const id = d.id || d.book || getState().bookId;
      if (id) exportBookFile(id);
      else notify(t('notice.export.needBook'));
      break;
    }
    case 'copytext':
      if (d.text) void copyText(d.text);
      break;

    /* 位置链接：单条复制免费——一次只能拿一条不构成「搬家」，
       但每粘进笔记一次，都是一次广告。 */
    case 'copylink': {
      // 双向链接是高级能力：基础版点它给对照表，不悄悄降级成另一段文字
      if (!requireCap('bilink')) break;
      const b = liveBooks().find((x) => x.id === (d.book || getState().bookId));
      const h = b?.notes?.highlights?.find((x) => x.id === d.id);
      if (!b || !h) {
        notify(t('notice.mark.notFound'), 'error');
        break;
      }
      /* 复制模板与整本导出是同一套四档：产出整段 Markdown（可多行 / callout），
         其中 {双链} 就是能点回原文的 wikilink。配置独立存 copyTemplate。 */
      const s = shellSettings();
      const page = h.cfiRange && isPdfLocator(h.cfiRange) ? pdfLocatorPage(h.cfiRange) ?? undefined : undefined;
      const vars = templateVarsOf({
        book: b,
        chapter: h.chapterTitle || '',
        quote: h.text,
        link: wikilinkOfMark(b, h),
        createdAt: h.createdAt,
        page,
      });
      void copyText(renderExportItem(copyTemplateText(s.copyTemplate, s.copyTemplateCustom), vars));
      /* 与「复制」同一条规矩：拿到东西就把浮层收掉 */
      closeOverlay();
      break;
    }

    /* ── 授权 ── */
    case 'unlock':
      overlay('unlock', { mode: d.mode || '' });
      break;
    /* 一颗「去购买」按界面语言分流：简体中文跳国内店，其余语言跳海外店。
       地址读远程名单：作者在远程换渠道后，用户联网拉到新数据就跳新店。 */
    case 'buy':
      window.open(purchaseUrlFor(isChineseUI(), currentBzrData()), '_blank');
      break;
    /* 老兼容：界面不再渲染这颗按钮，留着给命中旧 DOM 的调用兜底。 */
    case 'buy-intl':
      window.open(purchaseUrlFor(false, currentBzrData()), '_blank');
      break;
    case 'openvid':
      /* 对照表行尾的「看视频」：地址是渲染时从 core/links 写进 data-url 的，
         只允许 http(s)——别让 DOM 属性变成任意协议的执行口。 */
      if (d.url && /^https?:\/\//i.test(d.url)) window.open(d.url, '_blank');
      break;
    /* 注销（2026-12-01）：换码 / 退货 / 转手都要先把旧码拿掉。危险动作先过
       一张确认卡，确认后走插件层清码（localStorage 镜像一起清），提示后
       重绘回基础版——和「查看功能对照 / 去购买」同在授权组里。 */
    case 'clearlicense':
      openOverlay({ kind: 'clearlicense' });
      break;
    case 'clearlicensedo': {
      const src = getShellSource();
      if (!src?.clearLicense) break;
      /* 没码就没什么可清：关掉确认层说一句，别让按钮点了没反应、卡留在屏幕上。
         这与「失败要说人话」同一条纪律——无码不是错误，但静默是。 */
      if (!src.clearLicense()) {
        closeOverlay();
        notify(t('notice.license.noCode'), 'info');
        break;
      }
      closeOverlay();
      rerender();
      notify(t('notice.license.cleared'));
      break;
    }
    case 'relicense':
      /* 已激活的人换码（试用 → 正式版）：直接放开输入框，原码留着方便替换 */
      setState({ relicense: true });
      rerender();
      window.setTimeout(() => {
        const box = document.querySelector<HTMLInputElement>('[data-role="license"]');
        box?.focus();
        box?.select();
      }, 0);
      break;
    case 'recheck': {
      /* 手动核对停用名单（2026-11-22）：自动核对每天只跑一次，用户想立刻
         看到封 / 解封结果就点这里。提示与重绘都在插件侧做完，这里只管叫它。 */
      const src = getShellSource();
      if (!src?.recheck) break;
      void src.recheck().then(() => rerender());
      break;
    }
    case 'trialupdate':
      /* 试用码不适用于当前版本（2026-11-22）：去发布页下新版。
         换成匹配版本后码会自动恢复，不需要重新要。 */
      window.open(`${REPO_URL}/releases/latest`, '_blank', 'noopener,noreferrer');
      break;
    case 'activate': {
      /* 取当前弹层里的那个输入框：设置页也有一枚 data-role="license"，
         全局 querySelector 会先命中它，于是从解锁层粘贴的码永远读不到。 */
      const inLayer = el.closest<HTMLElement>('.bzs-modal, .bzs-float');
      const box =
        inLayer?.querySelector<HTMLInputElement>('[data-role="license"]') ??
        document.querySelector<HTMLInputElement>('[data-role="license"]');
      const code = (box?.value || '').trim();
      const src = getShellSource();
      /* 一次激活要联网核对（停用名单最长 8 秒 + 最新版 3 秒），期间连点会
         开出两轮请求、两次写码。按钮禁用兜住，无论成败都在 finally 放开。 */
      const btn = el.closest<HTMLButtonElement>('button');
      if (btn?.disabled) break;
      if (btn) btn.disabled = true;
      void (async () => {
        try {
          if (!src) return;
          const res = await src.activate(code);
          if (!res.ok) {
            // 不重绘：重绘会把用户刚粘进去的那一长串码清掉，重来一遍很烦
            notify(res.message, 'error');
            return;
          }
          notify(res.message);
          /* 换码成功：退出「重新激活」态，授权组回到只读凭证 */
          setState({ relicense: false });
          /* 激活成功后强制重画一次弹层（P2-08）：`kind` / `mode` 都没变，
             `overlayKey` 不变，弹层本来完全不动——用户只看到一条 toast，
             界面上还是「未激活」。rev +1 让 key 变化，触发 sync()。 */
          const o = getState().overlay;
          if (o) setState({ overlay: { ...o, rev: (o.rev ?? 0) + 1 } });
          else rerender();
        } finally {
          if (btn) btn.disabled = false;
        }
      })();
      break;
    }

    /* ── 数据目录 ── */
    case 'pickimportdir': {
      /* 只挑不输；选到不同目录才问「要不要把已有文件搬过去」 */
      const src = getShellSource();
      if (!src) break;
      const cur = importDirOf(shellSettings());
      void pickFolder(src.app, cur).then((picked) => {
        if (picked === null || picked === cur) return;
        overlay('movedir', { mode: 'import', text: JSON.stringify({ from: cur, to: picked }) });
      });
      break;
    }
    case 'pickexportdir': {
      /* 导出目录同理：手打路径错了不报错，笔记会写进别处 */
      const src = getShellSource();
      if (!src) break;
      const cur = exportDirOf(shellSettings());
      void pickFolder(src.app, cur).then((picked) => {
        if (picked === null || picked === cur) return;
        if (picked === '/') {
          notify(t('notice.dir.exportRoot'), 'error');
          return;
        }
        overlay('movedir', { mode: 'export', text: JSON.stringify({ from: cur, to: picked }) });
      });
      break;
    }
    case 'pickdatadir': {
      const src = getShellSource();
      if (!src) break;
      const cur = src.dataDir();
      void pickFolder(src.app, cur).then((picked) => {
        if (picked === null || picked === cur) return;
        if (picked === '/') {
          notify(t('notice.dir.dataRoot'), 'error');
          return;
        }
        overlay('movedir', { mode: 'data', text: JSON.stringify({ from: cur, to: picked }) });
      });
      break;
    }
    case 'dodirmove': {
      /* 二次确认后的唯一执行点：三种目录都从这里搬 */
      const src = getShellSource();
      if (!src) break;
      const o = getState().overlay;
      const kind = o?.mode === 'export' || o?.mode === 'import' || o?.mode === 'data' ? o.mode : null;
      if (!kind) break;
      /* 一次只能搬一种目录（C2）：迁移按秒算，动作还可能被命令 / 脚本派发。
         再点一次不该把同一批文件搬第二遍。 */
      if (RT.migrating) {
        notify(t('notice.migrate.busy'), 'info');
        break;
      }
      let from = '';
      let to = '';
      try {
        const p = JSON.parse(o?.text || '{}') as { from?: string; to?: string };
        from = p.from || '';
        to = p.to || '';
      } catch {
        break;
      }
      if (!to) break;
      RT.migrating = kind;
      /* 先把弹层收掉：迁移一旦开跑按钮就不该还在可点状态 */
      closeOverlay();
      notify(t('notice.migrate.running'));
      void (async () => {
        try {
          const res = await src.migrateDir(kind, from, to);
          notify(res.message, res.ok ? 'info' : 'error');
          if (res.ok && kind === 'data') RT.dataDirDraft = '';
        } catch (e) {
          /* 迁移自己会兜底回滚，但异常不能被吞成「一直在迁移」 */
          notify(t('notice.migrate.failed', { why: (e as Error)?.message || t('common.unknownError') }), 'error');
        } finally {
          RT.migrating = '';
          rerender();
        }
      })();
      break;
    }
    /* ── 备份 / 恢复（新功能） ── */
    case 'backup': {
      /* 成功/失败的提示都由插件层发（它知道具体路径），这里不再重复一条 */
      const src = getShellSource();
      if (!src) break;
      void src.backup();
      break;
    }
    case 'restore': {
      /* 恢复是**整份替换**（C12）：点一下就把当前数据换掉，没有回头路。
         所以这里只开一张确认层，真正执行在 restoredo。 */
      overlay('restore');
      break;
    }
    case 'restoredo': {
      const src = getShellSource();
      if (!src) break;
      /* 先收层再读文件：文件选择器是阻塞式的一步，弹层留在后面会挡住宿主窗口 */
      closeOverlay();
      void src.restore();
      break;
    }

    /* ── 统计 ── */
    case 'goal': {
      const v = Number(d.v);
      if (Number.isFinite(v) && v > 0) setGoal(Math.round(v));
      break;
    }

    /* ── 设置 ── */
    case 'setpref':
      setPref(d.k, d.v);
      break;
    /* 划词工具条（2026-11-29，QQ 群反馈）：顺序 / 三态 / 手机颗数。
       写的是当前平台那一份 prefs——桌面与手机本来就在两个槽里，天然独立。 */
    case 'tbslot': {
      const src = getShellSource();
      if (!src || !d.k) break;
      const act = d.k as ToolbarActId;
      if (!TOOLBAR_ACT_IDS.includes(act)) break;
      const slot: 'bar' | 'more' | 'off' = d.v === 'more' ? 'more' : d.v === 'off' ? 'off' : 'bar';
      const cur = shellPrefs().toolbar;
      const slots = { ...cur.slots };
      if (slot === 'bar') delete slots[act];
      else slots[act] = slot;
      src.setPrefs({ toolbar: { ...cur, slots } });
      repaint();
      break;
    }
    case 'tbmove': {
      const src = getShellSource();
      if (!src || !d.k) break;
      const cur = shellPrefs().toolbar;
      const i = cur.order.indexOf(d.k as ToolbarActId);
      const dir = Number(d.v) === 1 ? 1 : -1;
      const j = i + dir;
      if (i < 0 || j < 0 || j >= cur.order.length) break;
      const order = [...cur.order];
      const a = order[i];
      const b = order[j];
      if (!a || !b) break;
      order[i] = b;
      order[j] = a;
      src.setPrefs({ toolbar: { ...cur, order } });
      repaint();
      break;
    }
    case 'tbdrag': {
      /* 拖拽落点：from 插到 to 原来的位置，中间的人顺延 */
      const src = getShellSource();
      if (!src || !d.k || !d.v) break;
      const from = d.k as ToolbarActId;
      const to = d.v as ToolbarActId;
      const cur = shellPrefs().toolbar;
      const i = cur.order.indexOf(from);
      const j = cur.order.indexOf(to);
      if (i < 0 || j < 0 || i === j) break;
      const order = [...cur.order];
      order.splice(i, 1);
      order.splice(j, 0, from);
      src.setPrefs({ toolbar: { ...cur, order } });
      repaint();
      break;
    }
    case 'tbreset': {
      const src = getShellSource();
      if (!src) break;
      /* 只重置当前这一份：另一台设备那份在它自己的 prefs 槽里，碰不到 */
      src.setPrefs({ toolbar: defaultToolbarLayout() });
      repaint();
      break;
    }
    case 'setpen':
      if (d.v) setState({ pen: d.v });
      break;
    /**
     * 界面语言：写进 settings 并立刻切换。
     *
     * 命令名切不了——Obsidian 的 addCommand 只在插件加载时求值一次，
     * 所以设置页那行说明写了「命令名需重启」。界面本身不该等重启：
     * 一个点了没反应的开关比没有这个开关更糟。
     */
    case 'setlang': {
      const src = getShellSource();
      if (!src) break;
      /* 八种语言一个都不能丢：data-v 是 DOM 上的字符串，只放行 zh/en 会把
         日德法西葡葡全部打回 auto，用户选了等于没选。 */
      const next: LanguagePref = isLocale(d.v) ? d.v : 'auto';
      src.setSettings({ language: next });
      const changed = setLocale(resolveLocale(next, hostLanguageCode()));
      /* 重绘放在通知之前：选中态要跟着动，哪怕语言本身没变
         （auto → en，而宿主本来就是英文时 setLocale 返回 false）。 */
      repaint();
      if (changed) notify(t('notice.language.changed'));
      break;
    }
    /**
     * 双链导出模板：选内置档 / 自定义。写 settings + 重绘——模板一换，
     * 自定义框的显隐和下面的预览都要跟着变。渲染层按 tplId 读同一份设置。
     */
    case 'setlinktpl': {
      const src = getShellSource();
      if (!src || !isBuiltinTemplate(d.v)) break;
      src.setSettings({ exportTemplate: d.v });
      repaint();
      break;
    }
    /**
     * 复制划线模板：四档独立配置，与导出的 setlinktpl 同一套交互。
     */
    case 'setcopytpl': {
      const src = getShellSource();
      if (!src || !isCopyTemplate(d.v)) break;
      src.setSettings({ copyTemplate: d.v });
      repaint();
      break;
    }
    /**
     * 变量按钮：把 `{书名}` 这类占位符插到目标输入框的光标处。
     * 纯 DOM 操作，不落盘——真正的值在输入框 change 时由 dispatchInput 收口。
     */
    case 'insertvar': {
      const target = d.target ? document.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        `[data-k="${d.target}"]`,
      ) : null;
      if (!target || !d.v) break;
      const at = target.selectionStart ?? target.value.length;
      const end = target.selectionEnd ?? at;
      target.value = target.value.slice(0, at) + d.v + target.value.slice(end);
      target.focus();
      target.selectionStart = target.selectionEnd = at + d.v.length;
      /* 程序改 value 不会触发 change：不补这一下，预览停在旧样子、
         值也没落盘，离开设置页就白拼了。走统一收口，与用户手输同一条路径。 */
      dispatchInput(target);
      break;
    }
    case 'setocr': {
      /* 扫描页识别的通道：只切开关不重认，用户上一批认过的结果照旧可用 */
      const src = getShellSource();
      if (!src) break;
      if (d.k === 'pdfOcrEngine') {
        const cur = shellSettings().pdfOcr;
        src.setSettings({ pdfOcr: { ...cur, engine: d.v === 'http' ? 'http' : 'deepseek' } });
        repaint();
      }
      break;
    }
    case 'headertoggle': {
      /* 图标显隐：隐藏的进 ⋮（不是彻底消失） */
      const src = getShellSource();
      if (!src) break;
      const id = d.k || '';
      if (!id) break;
      const p = shellPrefs();
      const hidden = p.headerHidden.includes(id);
      src.setPrefs({
        headerHidden: hidden ? p.headerHidden.filter((x) => x !== id) : [...p.headerHidden, id],
        headerOrder: fillHeaderOrder(p.headerOrder, userFacingActionIds()),
      });
      rerender();
      break;
    }
    case 'headermove': {
      /* 图标排序：跟这台设备上**看得见**的相邻一位交换。顺序一旦动过就整份落盘，
         不再回退默认。

         跳过看不见的（2026-11-11）：手机上并排 / 对照书籍 / 朗读不列在设置页里，
         但顺序偏好仍留着它们的位置，切回电脑要原位复现。按完整顺序换相邻一位的话，
         用户点「下移」可能换掉的是屏幕里根本不存在的项——画面毫无变化，看起来像
         按钮坏了。判据与设置页那三处共用同一份「手机形态 + 不提供的动作」。 */
      const src = getShellSource();
      if (!src) break;
      const id = d.k || '';
      const dir = Number(d.v) || 0;
      if (dir !== 1 && dir !== -1) break;
      const p = shellPrefs();
      const base = fillHeaderOrder(p.headerOrder, userFacingActionIds());
      const mobile = isMobileShell();
      const next = moveHeaderAction(base, id, dir, (x) => !(mobile && isMobileHiddenAction(x as HeaderActionId)));
      if (!next) break;
      src.setPrefs({ headerOrder: next });
      rerender();
      break;
    }
    case 'toggle': {
      const src = getShellSource();
      if (!src) break;
      /* 知识库两颗开关是高级版能力（对应对照表的 AI / 知识库两行）：
         基础版点了先弹解锁层、不落盘——否则「设置显示已开、实际没生效」，
         用户对不上。渲染层那边也把这两颗画成灰的。 */
      if (d.k === 'aiKbShare' && !requireCap('ai')) break;
      if (d.k === 'kbSync' && !requireCap('kb')) break;
      const patch = flipSetting(shellSettings(), d.k ?? '');
      if (!patch) break;
      /* 关掉「书架内显示复习」且正停在复习页：先退回书库再落盘。
         顺序要紧——否则 setSettings 触发的那次重绘会先画出「开关已关、
         却仍停在复习页」的中间态，Review 侧也可能被通知挂载。 */
      if (d.k === 'embedReview' && patch.embedReview === false && getState().studyPage === 'review') {
        setState({ studyPage: 'library' });
      }
      /* 剪藏成书 2026-11-22 下放基础版：开关不再需要能力位，直接落盘。
         以前未解锁时点开关只弹解锁层、不落盘，免得「设置显示已开、书架
         却没有书」；现在两版都能开，这条中间态不存在了。 */
      src.setSettings(patch);
      /* 必须自己重绘：setSettings 只落盘 + notifyShell，设置页那块的 DOM
         不会因为状态变了就重建，开关会停在旧位置（用户报的「点了不实时显示」）。 */
      repaint();
      /* 剪藏本由关到开：库里还空着就提醒一句（走异步，不压开关的响应） */
      if (d.k === 'clipBook' && patch.clipBook === true) promptClipEmpty(src.app);
      /* 知识库同步由关到开：当前这本书立刻补一篇，别等下一次划线 */
      if (d.k === 'kbSync' && patch.kbSync === true && can('kb')) {
        const book = currentBook();
        if (book) void kbSyncWrite(src.app, book);
      }
      break;
    }

    case 'setscope': {
      /* 剪藏成书汇总范围（2026-11-14）：全部 / 未读 / 今日+未读。
         改完只重绘设置页；正在读的剪藏本由阅读页轮询发现范围变了、自己重建。 */
      const src = getShellSource();
      if (!src) break;
      if (d.k !== 'clipScope') break;
      const next = d.v;
      if (next !== 'all' && next !== 'unread' && next !== 'todayUnread') break;
      src.setSettings({ clipScope: next });
      repaint();
      break;
    }

    case 'preftoggle': {
      /* 阅读偏好（prefs）上的开关：章节名、桌面点击翻页。按按钮当前状态翻转：
         拿 el 的 class 比读一遍 prefs 更省事，也不会和还没落盘的值打架。 */
      const src = getShellSource();
      if (!src) break;
      if (d.k === 'chapterLabel') src.setPrefs({ chapterLabel: !el.classList.contains('on') });
      /* 桌面点正文翻页（2026-11-12）：默认关，要用的人自己打开 */
      if (d.k === 'desktopTapTurn') src.setPrefs({ desktopTapTurn: !el.classList.contains('on') });
      /* 翻页动画（2026-12-01）：默认关；关掉后翻页直接到位，按住拖动仍跟手 */
      if (d.k === 'pageAnimation') src.setPrefs({ pageAnimation: !el.classList.contains('on') });
      /* 点书里的图片放大查看（2026-11-17）：默认关，要用的人自己开 */
      if (d.k === 'imageZoom') src.setPrefs({ imageZoom: !el.classList.contains('on') });
      /* 选中自动划线（2026-11-29，QQ 群）：默认关，开了才在选区停稳后落线 */
      if (d.k === 'autoMark') src.setPrefs({ autoMark: !el.classList.contains('on') });
      /* 阅读时屏幕常亮（2026-11-24）：所有书共用，默认关 */
      if (d.k === 'keepAwake') src.setPrefs({ keepAwake: !el.classList.contains('on') });
      /* 墨水屏模式（2026-12-09，高级版）：开的时候先过能力位。
         没解锁就弹解锁层、开关不翻；关永远允许（降级后也要能关掉）。 */
      if (d.k === 'eink') {
        const turningOn = !el.classList.contains('on');
        if (turningOn && !requireCap('eink')) break;
        src.setPrefs({ eink: turningOn });
      }
      /* 预生成时顺手写离线包（2026-11-14）：默认开，关掉就只填本机缓存 */
      if (d.k === 'ttsOfflineSave') src.setPrefs({ ttsOfflineSave: !el.classList.contains('on') });
      repaint();
      break;
    }

    /* 试听（2026-11-13）：不用开书，合成一句就够判断音色合不合口味。
       2026-11-14：跟着当前引擎走——本地服务也能试听，不用先配在线服务。 */
    case 'ttstest': {
      const route = ttsRouteNow();
      if (!ttsEngineReady(route)) {
        notify(
          t(route.engine === 'local' ? 'notice.tts.noLocal' : route.engine === 'online' ? 'notice.tts.noOnline' : 'notice.tts.noKey'),
        );
        break;
      }
      const out = el.closest('.bzs-setgrp')?.querySelector<HTMLElement>('[data-role="ttstest-out"]');
      const zh = locale() === 'zh' || locale() === 'zh-TW';
      const voice = ttsVoiceFor(route, shellPrefs());
      const plan = [{ text: zh ? '这是朗读试听。' : 'This is a reading preview.', voice }];
      if (out) out.textContent = t('notice.tts.testing');
      void (async () => {
        try {
          for (const item of plan) {
            const got = await synthesizeFor(route, item.text, item.voice, undefined, {
              request: localRequester(),
            });
            await playWav(got.buf, got.mime);
          }
          if (out) out.textContent = '';
        } catch (e) {
          if (out) out.textContent = '';
          notify(`${t('notice.tts.failed')}：${(e as Error)?.message || ''}`);
        }
      })();
      break;
    }
    /* 整本预生成 / 导出本章（2026-11-14）：真正的活干在阅读视图里，这里只转发 */
    case 'ttsprefetchbook':
      closeOverlay();
      getShellSource()?.prefetchBookAudio?.();
      break;
    case 'ttsexportchapter':
      closeOverlay();
      getShellSource()?.exportChapterAudio?.();
      break;
    /* 用户刚把离线包目录拷进库：重扫一遍，不重开书也能认到 */
    case 'ttsofflinereload':
      closeOverlay();
      getShellSource()?.reloadOfflineAudio?.();
      break;
    /* 删掉当前这本书的离线音频（和整库清理分开） */
    case 'ttsofflinedel': {
      const info = getShellSource()?.offlineAudioInfo?.() ?? null;
      if (!info) break;
      const book = bookById(getState().bookId ?? '') ?? liveBooks()[0];
      overlay('ttsofflinedel', {
        text: `${book?.meta.title ?? ''}|${info.chapters}|${info.mb}`,
      });
      break;
    }
    case 'ttsofflinedeldo':
      closeOverlay();
      getShellSource()?.deleteOfflineAudio?.();
      break;
    /* 朗读方式（2026-11-14 二轮）：三张卡里选一张，只展开那张的字段 */
    case 'ttsengine': {
      const v = d.v;
      if (v !== 'online' && v !== 'local' && v !== 'system') break;
      getShellSource()?.setPrefs({ ttsEngine: v });
      repaint();
      break;
    }
    /* 音色选择弹窗（2026-11-14 二轮）：点开就拉列表，按「地址 + 模型」缓存。
       音色属于模型，换模型后这里读到的是另一份列表。 */
    case 'ttsvoices': {
      const engine = d.v === 'online' ? 'online' : 'local';
      overlay('ttsvoices', { mode: engine });
      void loadVoices(engine).then((entry) => {
        const o = getState().overlay;
        if (o?.kind !== 'ttsvoices' || o.mode !== engine) return;
        /* 列表回来了：原来选的音色要是这个模型没有，就退回服务默认，
           别拿一个不存在的名字去请求（只会得到 400）。 */
        const cur = currentVoiceOf(engine);
        const fixed = reconcileVoice(entry.list, cur);
        if (fixed !== cur) setVoiceOf(engine, fixed);
        setState({ overlay: { ...o, word: fixed } });
      });
      break;
    }
    /* 自部署提示词（2026-11-14）：只复制，界面上不显示全文。
       带上库的真实路径，AI 才能直接改 data.json 把参数填回来。 */
    case 'ttscopyprompt': {
      let vaultPath = '';
      let configDir = '';
      try {
        /* 手机上是 MemoryAdapter，没有 getBasePath；拿不到就让提示词留占位。
           配置目录名也一起带上：用户可能把它改过，写死 .obsidian 会指错文件。 */
        const src = getShellSource();
        const adapter = src?.app.vault.adapter as { getBasePath?: () => string } | undefined;
        vaultPath = adapter?.getBasePath?.() ?? '';
        configDir = src?.app.vault.configDir ?? '';
      } catch {
        vaultPath = '';
        configDir = '';
      }
      void copyText(ttsDeployPrompt({ vaultPath, configDir }));
      break;
    }
    /* 扫描页识别的自部署（2026-11-15）：同一套「复制给 AI 的任务书」。
       有库路径才能让 AI 直接改 data.json，拿不到就留占位。 */
    case 'ocrcopyprompt': {
      let vaultPath = '';
      let configDir = '';
      try {
        const src = getShellSource();
        const adapter = src?.app.vault.adapter as { getBasePath?: () => string } | undefined;
        vaultPath = adapter?.getBasePath?.() ?? '';
        configDir = src?.app.vault.configDir ?? '';
      } catch {
        vaultPath = '';
        configDir = '';
      }
      void copyText(pdfOcrDeployPrompt({ vaultPath, configDir }));
      break;
    }
    /* 本地服务的「连接」：点一下就知道地址对不对、有几个音色 */
    case 'ttsprobe': {
      const out = el.closest('.bzs-setgrp')?.querySelector<HTMLElement>('[data-role="probe-out"]');
      if (out) out.textContent = t('notice.tts.testing');
      void loadVoices('local', true).then((entry) => {
        if (!out) return;
        out.textContent = entry.list.length
          ? t('settings.ttsLocal.voicesOk', { n: String(entry.list.length) })
          : t('settings.ttsLocal.voicesFail');
      });
      break;
    }
    /* 识别通道的「测试连接」（2026-11-15）：发一张内置小图，确认地址、
       密钥与返回格式都对得上，不用先去认一页才试出来。 */
    case 'ocrtest': {
      /* 测试发的是真实识别请求（按页计费），和正式识别同一道门 */
      if (!requireCap('pdfOcr')) break;
      const out = el.closest('.bzs-setgrp')?.querySelector<HTMLElement>('[data-role="ocrprobe-out"]');
      if (out) {
        out.textContent = t('settings.pdfOcrProbe.testing');
        out.setCssProps({ color: '' });
      }
      void ocrProbe(shellSettings(), async () => probeImage()).then((r) => {
        if (!out) return;
        out.textContent = r.message;
        out.setCssProps({
          color: r.level === 'ok' ? 'var(--text-success)' : r.level === 'text' ? 'var(--text-warning)' : 'var(--text-error)',
        });
      });
      break;
    }
    /* AI 连接测试（2026-11-17）：只探问答。真实请求、按所选服务计费——
       所以放在按钮背后，不自动跑。嵌入那条 2026-11-17 连行带请求一起删了，
       设置页不再有「检索」那一行。 */
    case 'aiprobe': {
      if (!requireCap('ai')) break;
      const grp = el.closest('.bzs-setgrp');
      const outChat = grp?.querySelector<HTMLElement>('[data-role="aiprobe-chat"]');
      const s = shellSettings();
      if (outChat) outChat.textContent = t('settings.aiProbe.testing');
      void aiProbe(
        {
          chatReady: aiReady(s),
          chat: async () => {
            const raw = await aiPostChat(s, [{ role: 'user', content: '只回一个字：好' }]);
            return chatText(raw);
          },
        },
        {
          testing: t('settings.aiProbe.testing'),
          ok: (n) => t('settings.aiProbe.chatOk', { n }),
          empty: t('settings.aiProbe.chatEmpty'),
          notReady: t('settings.aiProbe.notReady'),
          failed: t('settings.aiProbe.failed'),
        },
      ).then((r) => {
        if (!outChat) return;
        outChat.textContent = r.message;
        outChat.setCssProps({
          color:
            r.level === 'ok'
              ? 'var(--text-success)'
              : r.level === 'skip'
                ? 'var(--text-warning)'
                : 'var(--text-error)',
        });
      });
      break;
    }
    /* 每家密钥行的「测试」（2026-11-19 移植）：按该行所属服务商解析配置，
       不受当前下拉选中影响。状态长在按钮上——转圈 / 绿✓ / 红✕，不弹通知。 */
    case 'aiprovtest': {
      if (!requireCap('ai')) break;
      const pid = String(el.dataset.k || '');
      const btn = el as HTMLButtonElement;
      const s = shellSettings();
      const c = resolveAiConfig(s.ai, pid);
      const ready = !!c.endpoint && !!c.model && (!!c.apiKey || isNoAuthProvider(c.id));
      btn.disabled = true;
      btn.textContent = t('settings.ai.testing');
      void aiProbe(
        {
          chatReady: ready,
          chat: async () => {
            const raw = await postChat(
              {
                baseUrl: c.endpoint,
                apiKey: c.apiKey,
                model: c.model,
                protocol: c.protocol,
                thinkingBody: c.thinkingBody,
                maxTokens: Math.min(c.maxTokens, 512),
                extraHeaders: c.extraHeaders,
              },
              [{ role: 'user', content: '只回一个字：好' }],
              { timeoutMs: 15000 },
            );
            return chatText(raw);
          },
        },
        {
          testing: t('settings.ai.testing'),
          ok: () => t('settings.ai.testOk'),
          empty: t('settings.aiProbe.chatEmpty'),
          notReady: t('settings.aiProbe.notReady'),
          failed: t('settings.aiProbe.failed'),
        },
      ).then((r) => {
        const ok = r.level === 'ok';
        /* 符号 + 文字一起给，可读名字就是文字本身；不挂 title / aria-label（悬停气泡） */
        btn.textContent = ok ? `✓ ${t('settings.ai.testOk')}` : `✕ ${t('settings.ai.testFail')}`;
        btn.className = `bzs-btn sm${ok ? ' is-ok' : ' is-fail'}`;
        window.setTimeout(() => {
          btn.textContent = t('settings.ai.test');
          btn.className = 'bzs-btn sm';
          btn.disabled = false;
        }, 2500);
      });
      break;
    }

    /* 模型名的「获取模型名」（2026-11-19 移植）：按当前服务商拉 /models
       （Ollama 读 /api/tags），成功后就地列一个可搜索的选择器，点选即回填。 */
    case 'aifetchmodels': {
      if (!requireCap('ai')) break;
      const btn = el as HTMLButtonElement;
      const row = btn.closest<HTMLElement>('.bzs-setrow');
      const pid = String(shellSettings().ai.provider || DEFAULT_AI_PROVIDER);
      const desc = getProviderDescriptor(pid);
      btn.disabled = true;
      btn.textContent = t('settings.ai.fetching');
      void fetchProviderModels(pid, shellSettings().ai)
        .then((models) => {
          if (shellSettings().ai.provider !== pid) {
            notify(t('settings.ai.providerSwitched'));
            return;
          }
          if (!models.length) {
            notify(t('settings.ai.modelsEmpty'));
            return;
          }
          if (!row || typeof row.after !== 'function') return;
          row.parentElement?.querySelector('.bzs-modelpick')?.remove();
          const box = createDiv({ cls: 'bzs-modelpick' });
          box.createDiv({
            cls: 'bzs-modelpick-h',
            text: `${t('settings.ai.pickModel')} · ${t(desc.labelKey)}`,
          });
          const q = box.createEl('input', {
            cls: 'bzs-modelpick-q',
            attr: { type: 'search', placeholder: t('settings.ai.modelSearch') },
          });
          const list = box.createDiv({ cls: 'bzs-modelpick-list' });
          for (const m of models.slice(0, 300)) {
            const item = list.createEl('button', {
              cls: 'bzs-modelpick-i',
              text: m.id,
              attr: { type: 'button', 'data-id': m.id },
            });
            item.addEventListener('click', () => {
              const k = pid === 'custom' ? 'ai.model' : `ai.modelOverrides.${pid}`;
              const next = applyAiSettingPath(shellSettings().ai, k, m.id);
              if (next) getShellSource()?.setSettings({ ai: next });
              box.remove();
              notify(t('settings.ai.modelPicked', { id: m.id }));
              repaint();
            });
          }
          q.addEventListener('input', () => {
            const kw = q.value.trim().toLowerCase();
            for (const raw of Array.from(list.children)) {
              const item = raw as HTMLElement;
              item.style.display = (item.dataset.id || '').toLowerCase().includes(kw) ? '' : 'none';
            }
          });
          row.after(box);
        })
        .catch((e: unknown) => notify(e instanceof Error ? e.message : String(e), 'error'))
        .finally(() => {
          btn.disabled = false;
          btn.textContent = t('settings.ai.fetchModels');
        });
      break;
    }

    case 'ttsvoicesretry': {
      const o = getState().overlay;
      if (o?.kind !== 'ttsvoices') break;
      const engine = o.mode === 'online' ? 'online' : 'local';
      void loadVoices(engine, true).then(() => {
        const still = getState().overlay;
        if (still?.kind === 'ttsvoices') setState({ overlay: { ...still, rev: (still.rev ?? 0) + 1 } });
      });
      break;
    }
    case 'ttsvoicepick': {
      const o = getState().overlay;
      if (o?.kind !== 'ttsvoices' || !d.v) break;
      setState({ overlay: { ...o, word: d.v } });
      break;
    }
    /* 列表里逐个试听：用这一行的音色合一句，不用先保存 */
    case 'ttsvoicelisten': {
      const route = ttsRouteNow();
      if (!ttsEngineReady(route) || !d.v) break;
      notify(t('notice.tts.testing'));
      void (async () => {
        try {
          const got = await synthesizeFor(route, t('settings.ttsVoice.sample'), d.v ?? '', undefined, {
            request: localRequester(),
          });
          await playWav(got.buf, got.mime);
        } catch (e) {
          notify(`${t('notice.tts.failed')}：${(e as Error)?.message || ''}`);
        }
      })();
      break;
    }
    case 'ttsvoicesok': {
      const o = getState().overlay;
      if (o?.kind !== 'ttsvoices') break;
      const engine = o.mode === 'online' ? 'online' : 'local';
      /* 没选中又没有已保存的值 = 用服务默认（空串），这是合法状态 */
      setVoiceOf(engine, o.word ?? currentVoiceOf(engine));
      closeOverlay();
      repaint();
      break;
    }
    case 'ttscacheclear':
      /* 先问一句再清（与书库「移出书架」同一副弹窗）。本地引擎不要钱，
         文案不能说「重新计费」——那会把看过价格的人吓退。 */
      void new TtsCache()
        .stats()
        .then((st) =>
          overlay('ttsclear', {
            text: `${st.count}|${Math.round(st.bytes / 1048576)}|${shellPrefs().ttsEngine === 'local' ? '1' : '0'}`,
          }),
        );
      break;
    case 'ttscachecleardo':
      void new TtsCache().clear().then(() => {
        closeOverlay();
        notify(t('notice.tts.cacheCleared'));
      });
      break;
    /* 清理离线音频（2026-11-14）：整目录删。与清缓存同一副弹窗，
       但说的是「库里的文件」而不是「本机缓存」，别把两件事混成一件。 */
    case 'ttsofflineclear': {
      const app = getShellSource()?.app;
      if (!app) break;
      void scanPacks(vaultPackFS(app)).then((packs) => {
        if (!packs.length) {
          notify(t('notice.tts.offlineNone'));
          return;
        }
        const bytes = packs.reduce((n, p) => n + packBytes(p.book), 0);
        /* 一本书常常不到 1 MB：取整会显示成「约 0 MB」，让人以为没占地方 */
        overlay('ttsofflineclear', {
          text: `${packs.length}|${Math.max(0.1, Math.round((bytes / 1048576) * 10) / 10)}`,
        });
      });
      break;
    }
    case 'ttsofflinecleardo': {
      const app = getShellSource()?.app;
      if (!app) break;
      void (async () => {
        const fs = vaultPackFS(app);
        const packs = await scanPacks(fs);
        for (const p of packs) await deletePack(fs, p.book.title);
        closeOverlay();
        notify(t('notice.tts.offlineCleared'));
      })();
      break;
    }

    /* ── 侧栏：目录 / 书签 / 划线 ── */
    case 'jumpch': {
      /* 先判来源再跳转：jumpTo 会触发侧栏重绘，el 那时已脱离 DOM，
         fromSidebarHit 的 closest 就判不出来了（真机复现的「跳得动却不收」）。 */
      const fromSide = fromSidebarHit(el);
      if (d.href) {
        closeOverlay();
        collapseSidebarAfterJump(fromSide, jumpTo(d.href));
        break;
      }
      /* 全书鸟瞰只拿得到章节名（S-05）：在目录快照里按名字找一条 href。
         以前那一行有手型光标和 hover 铜底，点下去整块是死的。 */
      const label = (d.label || '').trim();
      const hit = label
        ? getToc()?.items?.find(
            (it) => (it.label || '').trim() === label || (it.label || '').includes(label),
          )
        : undefined;
      if (hit?.href) {
        closeOverlay();
        collapseSidebarAfterJump(fromSide, jumpTo(hit.href));
      } else {
        notify(t('notice.toc.missingChapter'), 'info');
      }
      break;
    }
    case 'toctoggle': {
      /* 目录折叠：只记 href（label 会重名），点一下切换，重绘由 state 广播带走 */
      const href = d.href;
      if (!href) break;
      if (RT.tocCollapsed.has(href)) RT.tocCollapsed.delete(href);
      else RT.tocCollapsed.add(href);
      repaint();
      break;
    }
    case 'jumpbmk': {
      const book = currentBook();
      const k = (book?.notes?.bookmarks ?? []).find((x) => x.id === d.id);
      if (book && k) {
        const fromSide = fromSidebarHit(el);
        closeOverlay();
        getShellSource()?.openBook(book, k.cfi || undefined);
        /* 文件丢了时 openBook 打不开：没有落点就不收侧栏，用户还要接着找书 */
        collapseSidebarAfterJump(fromSide, !book.fileRef.fileMissing);
      }
      break;
    }
    case 'delbmk':
      /* 和删除划线同一套：先出一张确认卡。
         原来走「再点一次」——侧栏里连点两下和「一次没点准又补一下」
         几乎分不出来，而删除不可撤销。 */
      if (!d.id) break;
      overlay('confirmdel', { bookmarkId: d.id, bookId: d.book || getState().bookId || '' });
      break;
    case 'delbmkdo': {
      /* 按 `data-book` 找（C8）：弹层是从某本书的侧栏打开的，那时用户可能已经
         切到另一本；拿 currentBook() 去删会删错书。 */
      const book = bookOfBookmark(d.id, d.book);
      if (!book || !d.id || !removeBookmark(book, d.id)) {
        notify(t('notice.bookmark.gone'), 'info');
        break;
      }
      getShellSource()?.store.touch();
      repaint();
      closeOverlay();
      break;
    }
    case 'delmark': {
      /* 删除不可撤销：先开一张确认卡，把要删的那段摊开写清楚。
         以前是「再点一次才删」（toast 提示），侧栏里连点两下和「一次没点准
         又补一下」几乎分不出来。 */
      if (!d.id) break;
      overlay('confirmdel', { markId: d.id, bookId: d.book || getState().bookId || '' });
      break;
    }
    case 'delmarkdo':
      /* 删成功才收层（C8）：失败时卡片留着，用户还能再点一次或先去看一眼 */
      if (deleteMark(d.id, d.book)) closeOverlay();
      break;

    /* ── 标注弹层内的动作 ── */
    case 'hlcolor':
      changeMarkColor(d.id, d.v, d.book);
      break;
    case 'hljump': {
      const fromSide = fromSidebarHit(el);
      collapseSidebarAfterJump(fromSide, jumpToMark(d.id, d.book));
      break;
    }
    case 'basehljump': {
      const fromSide = fromSidebarHit(el);
      const book = liveBooks().find((b) => b.id === d.book) ?? liveBooks().find((b) => b.id === getState().bookId);
      if (!book) {
        collapseSidebarAfterJump(fromSide, false);
        break;
      }
      closeOverlay();
      setState({ bookId: book.id });
      getShellSource()?.openBook(book, d.cfi || undefined);
      collapseSidebarAfterJump(fromSide, true);
      break;
    }
    case 'basehlcopy': {
      if (d.text) void copyText(d.text);
      break;
    }
    case 'basedel':
    case 'basehldel': {
      const src = getShellSource();
      if (!d.path || !src?.deleteBaseHighlight) {
        notify(t('notice.mark.gone'), 'info');
        break;
      }
      void src.deleteBaseHighlight(d.path, Number(d.start) || 0, Number(d.end) || 0);
      break;
    }
    case 'hlidea':
      // 浮窗要贴着原来那条划线展开，锚点沿用标注卡的位置
      overlay('idea', { markId: d.id, bookId: d.book || getState().bookId || '', anchor: getState().overlay?.anchor });
      break;
    case 'ideaexpand':
      /* 气泡里只露一截，整篇进一张只读弹窗。不带锚点：全文居中读，
         不再贴着那条划线——关掉后回到阅读页，位置由用户自己找回来。 */
      if (d.id) overlay('ideaall', { markId: d.id, bookId: d.book || getState().bookId || '' });
      break;
    case 'hlquote':
      quoteFromMark(d.id, d.book);
      break;
    /* 工具条「复习」：没加入就制卡；已加入则跳去 Review 的那张卡，绝不重复加入 */
    case 'hlreview': {
      const book = findBookOfMark(d.id, d.book);
      const markId = d.id;
      if (!book || !markId) {
        notify(t('notice.mark.notFound'), 'error');
        break;
      }
      if (markReviewPlanned(book.id, markId)) {
        /* 跳去 Review 前先关掉文字工具框（2026-11-20）：这条浮层贴着划线弹出，
           跳走后那条线已不在眼前，留一张悬空工具框像撕不掉的便签。与 hlcopy /
           hlocr 同一口径——动作带用户离开这条线，浮层就该收。 */
        closeOverlay();
        const app = getShellSource()?.app;
        const api = app ? findReviewApi(app) : null;
        if (api?.focusCard) {
          void api.focusCard(markCardKey(book.id, markId)).catch(() => notify(t('review.needPlugin'), 'info'));
        } else {
          /* 缓存说「已在复习」、门面却没了（会话里禁用 / 加载失败）：
             别只弹一句，直接送去设置页插件组。 */
          notify(t('review.notEnabled'), 'info');
          openReviewSettings();
        }
        break;
      }
      void addMarkToReview(getShellSource()?.app, book, d.id);
      break;
    }
    case 'hlai': {
      /* 点划线也能问 AI：以前这条工具条上根本没有 AI 这一颗，
         想解释划线原文只能先划一遍再点。与 selai 同一个面板，只是带上了 markId。
         2026-11-22：解释 / 翻译 / 摘要下放基础版，这里不再设门。 */
      const book = findBookOfMark(d.id, d.book);
      const h = book?.notes?.highlights.find((x) => x.id === d.id);
      if (!book || !h) {
        notify(t('notice.mark.notFound'), 'error');
        break;
      }
      openAiMenu({
        text: h.text,
        markId: h.id,
        bookId: book.id,
        chapterTitle: h.chapterTitle || book.reading.position.chapterTitle || '',
        /* 锚点沿用工具条正贴着的那条划线，AI 卡才不会掉到屏幕角 */
        anchor: getState().overlay?.anchor,
      });
      break;
    }
    case 'hlcopy': {
      /* 复制划线原文：文字已经存在数据里，不重复塞进 DOM 的 data-text */
      const book = findBookOfMark(d.id, d.book);
      const h = book?.notes?.highlights.find((x) => x.id === d.id);
      if (!book || !h) {
        notify(t('notice.mark.notFound'), 'error');
        break;
      }
      void copyText(h.text);
      /* 复制完把浮层收掉：用户要的是这段字，不是继续停在这条线上。
         不 force：想法里可能还有没保存的字，那是另一码事（会先问一句）。 */
      closeOverlay();
      break;
    }
    case 'hlocr': {
      /* 点开已划好的框选再点「识别」：认的是**这一页**，不是框里那块。
         框里没有原文，页码只能从 `pdf/<页>/r=…` 定位串里取。 */
      const book = findBookOfMark(d.id, d.book);
      const h = book?.notes?.highlights.find((x) => x.id === d.id);
      const page = h?.cfiRange ? pdfLocatorPage(h.cfiRange) : null;
      if (!book || !page) {
        notify(t('notice.locate.notReady'), 'info');
        break;
      }
      getShellSource()?.recognizePage(page, book.id);
      /* 认完这一页会重画文字层，浮层留着只会贴着已经变了的页面 */
      closeOverlay();
      break;
    }
    case 'hldel':
      /* 正文工具条的「删除」以前直接删（连想法一起），无确认无撤销；
         侧栏删同一条却要先过确认卡（P2-09）。统一走确认。
         带上工具条正贴着的锚点：桌面据此把确认条摆到工具条上方，
         而不是再压一张遮罩弹窗。 */
      if (d.id)
        overlay('confirmdel', {
          markId: d.id,
          bookId: d.book || getState().bookId || '',
          anchor: getState().overlay?.anchor,
        });
      break;
    case 'ideasave':
      saveIdea(d.id, d.book);
      break;
    /* ── 划词浮层 ── */
    case 'selhl': {
      void getShellSource()?.toggleBaseHighlight?.('toggle');
      break;
    }
    case 'selpen': {
      /* 选过的色就是下次的默认色（2026-11-10）：state.pen 落 localStorage，
         重开 Obsidian 还是这个色。以前只有设置页的「默认笔色」能改它，
         在划词条上点色点只影响这一条，下次又回到琥珀。 */
      const color = d.v && isHighlightColor(d.v) ? d.v : getState().pen;
      if (color !== getState().pen) setState({ pen: color });
      const src = getShellSource();
      /* base 书：色点直接走原生 == 写回（默认色写纯 ==，彩色写 Obsidian emoji 前缀） */
      if (src?.isBaseReader?.()) {
        void src.toggleBaseHighlight?.('add', color);
        finishSelection('selpen');
        break;
      }
      // 手机上选中即已划上一条，色点只改它的颜色；桌面上是「选色才落笔」
      const reuse = RT.selMarkId;
      if (reuse && recolorMark(reuse, color)) break;
      const id = createMark(color);
      if (id) RT.selMarkId = id;
      /* 落笔即结束：选区收掉，手机上的系统手柄与菜单一起退场 */
      finishSelection('selpen');
      break;
    }
    case 'selidea': {
      /* 和这三颗走同一条落线路（markSelection）：同位置已有线就复用，
         不叠第二条；手机上刚点色点落的那条（RT.selMarkId）直接接手。 */
      const id = RT.selMarkId || markSelection(true);
      if (id) {
        RT.selMarkId = id;
        overlay('idea', { markId: id, bookId: RT.sel?.bookId || '', anchor: RT.sel?.anchor });
      }
      break;
    }
    case 'selquote':
      // 字段名必须是 chapterTitle：OverlayState 上没有 chapter，
      // 传过去会被丢掉，书摘卡就只能退回 RT.sel，某些路径下章节名是空的
      if (RT.sel)
        overlay('quote', {
          text: RT.sel.text,
          bookId: RT.sel.bookId,
          chapterTitle: RT.sel.chapterTitle,
          /* 定位串跟着卡片一起存：浮层开着时选区可能被别处清掉，
             点「划线」还得靠它落线（2026-12-14） */
          cfiRange: RT.sel.cfiRange,
          /* 书摘是贴选区的浮卡（不是居中弹窗），锚点必须带上 */
          anchor: RT.sel.anchor,
        });
      break;
    /* 工具条「复习」（划了一段还没保存）：直接把这段文字加进复习。
       不先落一条划线——用户点的是「去复习」，不是「在书里标一笔」。 */
    case 'selreview':
      if (RT.sel) void addSelectionToReview(getShellSource()?.app, RT.sel);
      break;
    case 'cardtpl': {
      /* 书摘卡换版式：写进 overlay.mode，overlayKey 已经把它算进去了，
         所以下一次 sync 会重画；内容（text/bookId/chapterTitle）原样带过去。
         同时记进 RT.cardTpl，关掉弹层再打开还是这一版。 */
      const o = getState().overlay;
      if (!o || o.kind !== 'quote' || !d.v) break;
      RT.cardTpl = d.v;
      openOverlay({ ...o, mode: d.v });
      break;
    }
    case 'seldict':
      if (RT.sel) overlay('dict', { word: RT.sel.text.slice(0, 8) });
      break;
    case 'selai':
      /* 不再直接解释：先在工具条上方摊开五项（原型第 2 稿）。
         2026-11-16 起只有点击一条路（悬停开合已撤）：点一下开，再点一下关。
         2026-11-22：解释 / 翻译 / 摘要下放基础版，菜单照开；追问那一项
         自己设门（见 aimenupick 与 aifollow）。 */
      if (!RT.sel) break;
      openAiMenu({
        text: RT.sel.text,
        bookId: RT.sel.bookId,
        chapterTitle: RT.sel.chapterTitle,
        anchor: RT.sel.anchor,
      });
      break;
    /* 两颗知识库按钮和 AI 问答同一道门：按钮在授权掉了之后不再渲染，
       但动作本身也该拦——data-act 是 DOM 属性，不是权限。
       用 kb 这个 cap：解锁弹层才能滚到「AI 知识盒」那一行（2026-11-14
       行名按 bz 的文案统一，能力位不变）。 */
    case 'selterm': {
      if (!requireCap('kb')) break;
      /* 先落线：用户点它 = 这段我要留着。bz 里取消也不撤，回原文找得到。 */
      const id = autoMarkSelection('selterm');
      knowledgeEntry('term', id ?? undefined);
      /* 录入界面已经打开 / 已有链接已转交出去：这段字用完了，收选区 */
      finishSelection('selterm');
      break;
    }
    case 'selpassage': {
      if (!requireCap('kb')) break;
      const id = autoMarkSelection('selpassage');
      knowledgeEntry('passage', id ?? undefined);
      finishSelection('selpassage');
      break;
    }
    case 'hlterm':
      if (!requireCap('kb')) break;
      knowledgeEntry('term', d.id, d.book);
      break;
    case 'hlpassage':
      if (!requireCap('kb')) break;
      knowledgeEntry('passage', d.id, d.book);
      break;
    case 'selocr': {
      /* 扫描页框选后的那颗「识别」。
         认整页而不是框里那一块：只有整页都有文字层，之后才能在页面上随便划；
         只认一块的话，出了这块又选不中了。 */
      const sel = RT.sel;
      const page = sel ? pdfLocatorPage(sel.cfiRange) : null;
      if (!sel || !page) {
        notify(t('notice.locate.notReady'), 'info');
        break;
      }
      getShellSource()?.recognizePage(page, sel.bookId);
      finishSelection('selocr');
      break;
    }
    case 'selbilink': {
      /* 还没落下标注，只能拿选区 + 当前章名拼双向链接；
         与笔记页的「双向链接」按钮同源（data/wikilink.ts 的 wikilinkOf）。
         复制之前先把这段字标出来（autoMarkSelection）：链接只进剪贴板，
         书里不留痕的话，用户回头找不到这段是在哪儿。 */
      if (!requireCap('bilink')) break;
      const sel = RT.sel;
      const book = sel ? liveBooks().find((b) => b.id === sel.bookId) : undefined;
      if (!sel || !book) {
        notify(t('notice.sel.empty'), 'error');
        break;
      }
      autoMarkSelection('selbilink');
      /* 与「复制划线」同一套模板配置，产出原样多行 Markdown。 */
      const s = shellSettings();
      const page = sel.cfiRange && isPdfLocator(sel.cfiRange) ? pdfLocatorPage(sel.cfiRange) ?? undefined : undefined;
      const link = wikilinkOf(book, {
        text: sel.text,
        cfiRange: sel.cfiRange,
        chapterTitle: sel.chapterTitle,
        pdfSelection: sel.pdfSelection,
        pdfRect: sel.pdfRect,
      });
      const vars = templateVarsOf({
        book,
        chapter: sel.chapterTitle || '',
        quote: sel.text,
        link,
        createdAt: 0,
        page,
      });
      void copyText(renderExportItem(copyTemplateText(s.copyTemplate, s.copyTemplateCustom), vars));
      finishSelection('selbilink');
      break;
    }
    case 'selcopy':
      if (RT.sel) void copyText(RT.sel.text);
      finishSelection('selcopy');
      break;
    /* 知识盒出口（气泡 / 侧栏最下面的「查看名词 / 查看段落」，以及笔记卡上的标签）：
       打开对应那篇笔记——优先 bz 的文献预览窗，老版本退回打开笔记 */
    case 'kbopen':
      if (d.path) openKbNote(d.path);
      break;

    /* ── AI ── */
    case 'aiask':
      if (!requireCap('ai')) break;
      void askAi(el);
      break;
    /* 等待时停下来（2026-11-17）：以前只有换书才会 abort，用户只能干等
       或者切走——切走会把这一问整条打断。停下后已流出的半截保留。 */
    case 'aistop': {
      RT.askAbort?.abort();
      RT.aiAbort?.abort();
      break;
    }
    /* 重答最后一轮（2026-11-17）：模型抽风时不用把问题重打一遍。
       界面与落盘一起回退——历史里不该出现同一问连着两答。 */
    case 'airetry': {
      if (!requireCap('ai')) break;
      const last = RT.aiLog[RT.aiLog.length - 1];
      const ask = RT.aiLog[RT.aiLog.length - 2];
      if (!last || last.me || !ask?.me || !ask.text.trim()) break;
      RT.aiLog = RT.aiLog.slice(0, -2);
      RT.aiCtx = [];
      RT.aiDraft = '';
      if (RT.aiChatId) void dropLastAiTurnAndSave(getShellSource()?.app, RT.aiChatId);
      repaint();
      void askAi(null, ask.text);
      break;
    }
    /* 浮框删单轮（2026-11-17）：追问发错了只删那一对，不清整张卡。
       账本与落盘一起删，下次点回这条线不会把删掉的轮次又带回来。 */
    case 'afdrop': {
      const o = getState().overlay;
      if (!o || o.kind !== 'ai' || o.menu) break;
      const i = Number(d.i);
      const mode = aiFloatTaskOf(o.mode);
      const key = aiCardKey('ai', mode, o.text || RT.sel?.text || '', o.markId ?? '');
      const entry = aiCardGet(key);
      const turn = entry?.turns?.[i];
      if (!turn) break;
      aiCardDropTurn(key, i);
      /* 落盘按划线找回这条会话，按问句删那一对；找不到就算了——
         浮框内存已经对了，不能因为落盘没找着就卡住用户。 */
      const app = getShellSource()?.app;
      const bookId = o.bookId || getState().bookId;
      const found = aiSessions().find(
        (s) =>
          s.bookId === bookId &&
          s.kind === mode &&
          s.turns.some((t) => t.me && String(t.text ?? '').trim() === turn.q.trim()),
      );
      if (found) void dropAiTurnByAskAndSave(app, found.id, turn.q);
      refreshAiFloat();
      break;
    }
    /* 输入条里的上下文（A 版）：四类插入 + 删除 + 笔记选择器 */
    case 'aictxdel': {
      const i = Number(d.i);
      if (!Number.isInteger(i) || i < 0 || i >= RT.aiCtx.length) break;
      RT.aiCtx = RT.aiCtx.filter((_, idx) => idx !== i);
      repaint();
      focusAiInput();
      break;
    }
    case 'aictxbody': {
      const text = cleanBodyText(getShellSource()?.currentText() ?? '');
      if (!text) {
        notify(t('side.ai.ctx.bodyEmpty'), 'info');
        break;
      }
      RT.aiCtx = addAiContext(RT.aiCtx, {
        kind: 'body',
        text,
        chars: charCount(text),
        meta: currentBook()?.reading.position.chapterTitle || '',
      });
      repaint();
      focusAiInput();
      break;
    }
    case 'aictxnote':
      RT.aiNoteOpen = !RT.aiNoteOpen;
      RT.aiNoteKw = '';
      repaint();
      break;
    case 'aictxnotepick': {
      /* 正常点击由侧栏本地吃掉，这里只当键盘/外部派发的兜底 */
      const path = String(d.path ?? '').trim();
      if (!path) break;
      RT.aiNotePicked = togglePicked(RT.aiNotePicked, path);
      repaint();
      break;
    }
    case 'aictxnoteconfirm': {
      if (!RT.aiNotePicked.length) break;
      for (const path of RT.aiNotePicked) {
        const row = RT.aiNoteAll.find((n) => n.path === path);
        if (!row) continue;
        RT.aiCtx = addAiContext(RT.aiCtx, {
          kind: 'note',
          text: row.title || path.split('/').pop()?.replace(/\.md$/i, '') || path,
          path,
          meta: path,
        });
      }
      RT.aiNoteOpen = false;
      RT.aiNoteKw = '';
      RT.aiNotePicked = [];
      RT.aiNoteAll = [];
      repaint();
      focusAiInput();
      break;
    }
    case 'aictxshot': {
      const src = getShellSource();
      if (!src?.captureAiShot) {
        notify(t('side.ai.ctx.shotPdf'), 'info');
        break;
      }
      const shotBook = currentBook()?.id || '';
      RT.aiNoteOpen = false;
      RT.aiNoteKw = '';
      RT.aiNotePicked = [];
      RT.aiNoteAll = [];
      repaint();
      void src
        .captureAiShot()
        .then((shot) => {
          if (!shot) return;
          /* 框选期间换了书：这一块不属于新书，丢掉（C4 同一条理由） */
          if ((currentBook()?.id || '') !== shotBook) return;
          RT.aiCtx = addAiContext(RT.aiCtx, {
            kind: 'shot',
            thumb: shot.thumb,
            meta: `${shot.w} × ${shot.h}`,
            shot: shot.geom,
            text: shot.text,
          });
          repaint();
          focusAiInput();
        })
        .catch(() => notify(t('side.ai.ctx.shotFail'), 'info'));
      break;
    }
    case 'opensrc': {
      const src = getShellSource();
      const path = d.path || '';
      if (!src || !path) break;
      const file = src.app.vault.getFileByPath(path);
      if (!file) {
        notify(t('notice.note.missing', { path }), 'error');
        break;
      }
      void src.app.workspace.getLeaf(false).openFile(file);
      break;
    }
    case 'citejump': {
      /* 侧栏「引用」：点一行跳回书里那一处。书没开着就一并打开。
         PDF 带 `pdf/页码` 直接落页；EPUB 带 cfi + 原文 + 章节走三级降级
         （CFI 失效还能按原文搜、按百分比落），只传 cfi 会「点了没反应」。 */
      const book = currentBook();
      if (!book) break;
      const page = Number(d.page) || 0;
      const cfi = String(d.cfi ?? '').trim();
      const text = String(d.text ?? '').trim();
      if (page < 1 && !cfi && !text) break;
      const fromSide = fromSidebarHit(el);
      closeOverlay();
      if (page >= 1) {
        getShellSource()?.openBook(book, `pdf/${page}`);
      } else {
        const pct = Number(d.pct);
        getShellSource()?.openTarget?.({
          bookId: book.id,
          cfi: cfi || undefined,
          text: text || undefined,
          chapter: d.chapter || undefined,
          pct: Number.isFinite(pct) ? pct : undefined,
        });
      }
      /* 书文件丢了 = 没落点：留着侧栏，别让用户以为跳成功了 */
      collapseSidebarAfterJump(fromSide, !book.fileRef.fileMissing);
      break;
    }
    case 'citeonly': {
      /* 「只看本页」：反链按页分组，厚书翻到中间时要滚很久才看见眼前这页。
         打开后按当前页过滤，页内没有引用就明说「本页还没被引用」，
         不退回全书——不然开关看起来毫无作用。 */
      RT.citesOnlyPage = !RT.citesOnlyPage;
      rerender();
      break;
    }
    case 'citeopen': {
      const src = getShellSource();
      const path = d.path || '';
      if (!src || !path) break;
      const file = src.app.vault.getFileByPath(path);
      if (!file) {
        notify(t('notice.note.missing', { path }), 'error');
        break;
      }
      void src.app.workspace.getLeaf(false).openFile(file);
      break;
    }
    case 'opensrcbook': {
      const book = liveBooks().find((b) => b.id === d.book);
      const src = getShellSource();
      if (!book || !src) break;
      const chapter = (d.chapter || '').trim();
      const snippet = (d.text || '').trim();
      /* 先判来源再跳（同 jumpch）：jumpIntoBook 会重绘侧栏，el 那时已脱离 DOM */
      const fromSide = fromSidebarHit(el);
      /* 章名一路带下去（2026-11-16）：以前只给片段，跳转就变成「整本书里
         第一次出现这一句」，同一句对白在别的章出现时会落到错的地方。
         没有片段的老来源只带章名，jumpIntoBook 也会落到那一章开头。 */
      src.jumpIntoBook(book, snippet, chapter);
      collapseSidebarAfterJump(fromSide, !book.fileRef.fileMissing);
      break;
    }
    case 'ptopen': {
      if (!requireCap(indexCap())) break;
      const book = liveBooks().find((b) => b.id === (d.id || d.book || getState().bookId));
      if (!book) {
        notify(t('notice.needBook'), 'info');
        break;
      }
      /* 2026-11-07 起建索引只在侧栏 AI 页签里做：详情页这颗按钮负责把
         「建立索引」那一块展开，不再弹「全书问答准备」的弹窗。 */
      revealIndexPanel();
      break;
    }

    /* ── 侧栏 AI 页签：建索引就地展开，不弹窗 ── */
    case 'aiidx': {
      if (!requireCap(indexCap())) break;
      revealIndexPanel();
      break;
    }
    case 'aiidxclose':
      RT.aiIndexOpen = false;
      repaint();
      break;
    case 'aiplan':
      if (d.v === 'vector' || d.v === 'compress') {
        RT.portraitPlan = d.v;
        repaint();
      }
      break;
    case 'aistart': {
      if (!requireCap(indexCap())) break;
      const book = currentBook();
      if (!book) {
        notify(t('notice.needBook'), 'info');
        break;
      }
      /* 跑起来了才收起「选建法」：被拦下时保留原样，用户能改选另一种方案。
         读画像失败时 startPortrait 会 reject（它的 deps.load 在 try 之外），
         不接住就是一条未处理拒绝 + 界面永远停在「正在建立」。 */
      void startPortrait(book, RT.portraitPlan)
        .catch(() => false)
        .then((ok) => {
          if (ok) RT.aiIndexOpen = false;
          repaint();
        });
      break;
    }
    case 'aiidxstop':
      portraitBuilder().cancel();
      repaint();
      break;
    case 'aiidxrebuild': {
      /* 重建 = 删掉现有索引再整本重来，中途停不下、也算不回去：
         先弹一句问清楚，别让「看一下这颗是干什么的」直接变成一次重算。 */
      if (!requireCap(indexCap())) break;
      const book = currentBook();
      if (!book) {
        notify(t('notice.needBook'), 'info');
        break;
      }
      openOverlay({ kind: 'rebuildidx', bookId: book.id });
      break;
    }
    case 'aiidxrebuildyes': {
      /* 删索引、清缓存、清问答都是「高级能力」这条线上的动作：按钮不渲染
         不等于动作不存在（C11），入口自己再判一次。 */
      if (!requireCap(indexCap())) break;
      /* 删完回到「还没建索引」的空态：建法是每次现选的，不替用户沿用上一次。
         缓存要一起清——只删文件不清缓存，侧栏还按「建好了」画。 */
      const src = getShellSource();
      const bookId = getState().overlay?.bookId || currentBook()?.id || '';
      if (!src || !bookId) break;
      void (async () => {
        const ok = await removePortrait(src.app, bookId);
        /* 删不掉就说一句并把层留着（C3）：以前无论成败都收层 + 清缓存，
           界面说「可以重建了」，磁盘上的旧索引其实还在。 */
        if (!ok) {
          notify(t('notice.portrait.removeFailed'), 'error');
          return;
        }
        forgetPortrait(bookId);
        /* 索引没了，挂在上面的问答依据也没了：留着那串答案只会让人以为还能追问 */
        resetAi();
        RT.aiIndexOpen = false;
        closeOverlay();
        repaint();
        notify(t('pt.rebuild.cleared'), 'info');
      })();
      break;
    }
    case 'aitutorial':
      /* 没装 bz 的人最需要它：从这儿知道索引是怎么建的。看的是讲索引
         的那期，不是关于条上的推荐向视频。 */
      window.open(AI_TUTORIAL_URL, '_blank', 'noopener,noreferrer');
      break;
    case 'bztut':
      /* bz 卡的教程：同一支视频的第 2P（第 1P 是推荐向总览） */
      window.open(BZ_INSTALL_TUTORIAL_URL, '_blank', 'noopener,noreferrer');
      break;
    case 'bzjump': {
      /* 没装 bz 时点功能卡（2026-11-22 原型）：滚回本组顶部的安装卡。
         下载与功能并组之后不用再跳去别的组，用户视线不离开「bz」。
         滚动走设置页统一出口（2026-12-09）：以前用 scrollIntoView，
         会连外层壳层一起滚，整页被顶上去、下面留白。 */
      const page = el.closest('.bzs-set-page');
      const grp = page?.querySelector<HTMLElement>('#bz-set-bz');
      if (grp) scrollSettingsGroupTo(grp);
      notify(t('settings.bz.needInstall'), 'info');
      break;
    }
    case 'bzgithub': {
      /* 去 GitHub 下载 bz（2026-11-23）：本插件不再代下代装，只负责开门。
         GitHub 主线路、码云备份由 openDownloadWithFallback 探测后选，国内
         直连常失败，两条都摆给用户只会让人犹豫点哪颗。 */
      void openDownloadWithFallback(BZ_DOWNLOAD_URL, BZ_DOWNLOAD_MIRROR);
      break;
    }
    case 'bzenable': {
      /* 已经装好、只是没启用：只让宿主加载并写进启用名单，不碰磁盘。
         启用要重试 500ms 一轮，连点会并发两次、弹两条提示。 */
      const src = getShellSource();
      if (!src?.app) break;
      const btn = el.closest<HTMLButtonElement>('button');
      if (btn?.disabled) break;
      if (btn) btn.disabled = true;
      void enableInstalledPlugin(src.app, BZ_PLUGIN_ID).then((ok) => {
        if (ok) {
          notify(t('settings.plugin.bz.enabledDone'));
          rerender();
        } else notify(t('settings.plugin.bz.enableFailed'), 'error');
      }).finally(() => {
        if (btn) btn.disabled = false;
      });
      break;
    }
    case 'cliptut':
      /* 剪藏本的教程还没定（core/links 里是空串）。空着就说一句，
         不去打开一条不相干的视频——指错比没有更糟。 */
      if (!CLIP_TUTORIAL_URL) {
        notify(t('notice.tut.pending'), 'info');
        break;
      }
      window.open(CLIP_TUTORIAL_URL, '_blank', 'noopener,noreferrer');
      break;
    case 'ttstut':
      /* 朗读组的「看教程」：讲三种引擎怎么配、预生成怎么用、离线包怎么拷。
         与对照表「朗读」行的那颗是同一支视频。 */
      window.open(TTS_TUTORIAL_URL, '_blank', 'noopener,noreferrer');
      break;
    case 'mangatut':
      /* 漫画组教程（2026-11-26）：作者新发的一期，讲 CBZ 打开、右到左、
         跨页拆合与逐格。与对照表「漫画」段的标题共用同一条。 */
      window.open(MANGA_TUTORIAL_URL, '_blank', 'noopener,noreferrer');
      break;
    case 'reviewtut':
      /* bz Review 教程：占位期只说一句，不打开不相干的视频。 */
      if (!REVIEW_TUTORIAL_URL) {
        notify(t('notice.tut.pending'), 'info');
        break;
      }
      window.open(REVIEW_TUTORIAL_URL, '_blank', 'noopener,noreferrer');
      break;
    case 'pdftut':
      /* PDF 组教程（2026-11-17）：地址还没定，空串就说一句。 */
      if (!PDF_TUTORIAL_URL) {
        notify(t('notice.tut.pending'), 'info');
        break;
      }
      window.open(PDF_TUTORIAL_URL, '_blank', 'noopener,noreferrer');
      break;
    case 'aichattut':
      /* AI 助手组教程（2026-11-17）：讲自己的地址 / 模型 / 密钥怎么填，
         不是侧栏那条讲索引怎么建的视频。 */
      if (!AI_CHAT_TUTORIAL_URL) {
        notify(t('notice.tut.pending'), 'info');
        break;
      }
      window.open(AI_CHAT_TUTORIAL_URL, '_blank', 'noopener,noreferrer');
      break;
    case 'setfold': {
      /* 折叠组（2026-12-02）：只切这一块的 class，不整页重绘。
         重绘会重建整页 DOM，刚展开的那组立刻又收回去；FOLD_OPEN 记的是
         「重绘之后还要不要再展开」，点开这一下本身靠 class 就地完成。 */
      const card = el.closest<HTMLElement>('.bzs-setgrp');
      const key = d.k || '';
      if (!card || !key) break;
      const open = !card.classList.contains('is-open');
      card.classList.toggle('is-open', open);
      card.querySelector('.bzs-foldhead')?.setAttribute('aria-expanded', String(open));
      if (open) FOLD_OPEN.add(key);
      else FOLD_OPEN.delete(key);
      break;
    }
    /* ── 更新提示条的三颗按钮（2026-11-26）──
       与设置页「bz review」卡走同一个出口：市场负责装，GitHub 是搜不到时的
       备胎，忽略只记本地状态。这里没有第四种「自动更新」——插件不碰自己的
       文件（移动端 / 受管环境 / 社区市场里都是雷）。 */
    case 'updstore': {
      const src = getShellSource();
      if (!src?.app) break;
      /* 搜索词用清单里的显示名（bz Reader）：市场按名字搜，按 id 搜不到 */
      openPluginMarket(src.app, 'bz Reader');
      break;
    }
    case 'updgithub': {
      openExternalUrl(`${REPO_URL}/releases/latest`);
      break;
    }
    case 'updignore': {
      dismissUpdateBanner();
      rerender();
      break;
    }
    case 'reviewmarket': {
      /* 去市场下载 bz review（2026-11-23）：它在官方插件市场里，本插件只
         负责把人送到搜索框，装与启用都归宿主。用户是在宿主的模态里装的，
         装完关掉模态回到设置页——卡片不会自己变，所以挂一个便宜的轮询，
         认到 bz-review 就重绘一次，两分钟没等到就放弃。 */
      const src = getShellSource();
      if (!src?.app) break;
      openPluginMarket(src.app, 'bz review');
      reviewMarketWatch?.();
      reviewMarketWatch = watchPluginAppear(src.app, REVIEW_PLUGIN_ID, () => {
        reviewMarketWatch = null;
        rerender();
      });
      break;
    }
    case 'reviewenable': {
      /* 已经装好、只是没启用：只让宿主加载并写进启用名单，不碰磁盘 */
      const src = getShellSource();
      if (!src?.app) break;
      const btn = el.closest<HTMLButtonElement>('button');
      if (btn?.disabled) break;
      if (btn) btn.disabled = true;
      void enableInstalledPlugin(src.app, REVIEW_PLUGIN_ID).then((ok) => {
        if (ok) {
          notify(t('settings.plugin.review.enabledDone'));
          rerender();
        } else notify(t('settings.plugin.review.enableFailed'), 'error');
      }).finally(() => {
        if (btn) btn.disabled = false;
      });
      break;
    }
    case 'reviewgithub':
      /* 市场里搜不到时的手动兜底：打开 release 页，用户自己下三件套 */
      void openDownloadWithFallback(REVIEW_DOWNLOAD_URL, REVIEW_DOWNLOAD_MIRROR);
      break;
    case 'homemarket': {
      /* 去市场下载 bz home（2026-12-14）：与 bz review 同一套出口，
         装完关掉市场模态回到设置页，认到 bz-home 就重绘一次。 */
      const src = getShellSource();
      if (!src?.app) break;
      openPluginMarket(src.app, 'bz home');
      homeMarketWatch?.();
      homeMarketWatch = watchPluginAppear(src.app, HOME_PLUGIN_ID, () => {
        homeMarketWatch = null;
        rerender();
      });
      break;
    }
    case 'homeenable': {
      /* 已经装好、只是没启用：只让宿主加载并写进启用名单，不碰磁盘 */
      const src = getShellSource();
      if (!src?.app) break;
      const btn = el.closest<HTMLButtonElement>('button');
      if (btn?.disabled) break;
      if (btn) btn.disabled = true;
      void enableInstalledPlugin(src.app, HOME_PLUGIN_ID).then((ok) => {
        if (ok) {
          notify(t('settings.plugin.home.enabledDone'));
          rerender();
        } else notify(t('settings.plugin.home.enableFailed'), 'error');
      }).finally(() => {
        if (btn) btn.disabled = false;
      });
      break;
    }
    case 'homegithub':
      /* 市场里搜不到时的手动兜底：打开 release 页 */
      void openDownloadWithFallback(HOME_DOWNLOAD_URL, HOME_DOWNLOAD_MIRROR);
      break;
    case 'hometut':
      /* 教程与 bz home 自己的关于页共用同一支 B 站视频 */
      openExternalUrl(HOME_TUTORIAL_URL);
      break;
    case 'homeisland': {
      /* 直通 bz home 的灵动岛设置；面板没开时由桥接层先叫起来。
         老版本没有这个出口时不画按钮，真走到这里也只说一句人话，不抛错。 */
      const src = getShellSource();
      if (!src?.app) break;
      const failed = (): void => {
        notify(t('settings.home.island.failed'), 'error');
      };
      if (!openHomeIslandSettings(src.app, failed)) failed();
      break;
    }
    case 'homejump': {
      /* 没装 / 没启用时点功能卡：滚回本组顶部的状态卡（与 bzjump 同一套） */
      const page = el.closest('.bzs-set-page');
      const grp = page?.querySelector<HTMLElement>('#bz-set-home');
      if (grp) scrollSettingsGroupTo(grp);
      notify(t('settings.home.needInstall'), 'info');
      break;
    }
    case 'ptpause':
      portraitBuilder().pause();
      break;
    case 'ptresume':
      if (!requireCap(indexCap())) break;
      void portraitBuilder().resume();
      break;
    case 'ptretry':
      if (!requireCap(indexCap())) break;
      void portraitBuilder().retryFailed();
      break;
    case 'ptclean':
      void cleanPortraits();
      break;
    case 'ptcleanyes': {
      const src = getShellSource();
      if (!src) break;
      const ids = RT.ptOrphans;
      RT.ptOrphans = [];
      void (async () => {
        let n = 0;
        for (const id of ids) {
          if (await removePortrait(src.app, id)) {
            forgetPortrait(id);
            n += 1;
          }
        }
        notify(t('pt.clean.done', { n }));
        closeOverlay();
        repaint();
      })();
      break;
    }
    case 'ackok': {
      /* 说明看完了：记住，并把刚才那条提问原样发出去。
         这一步就是「要问 AI」：授权在这期间掉了就开解锁层，别把 ack 记成
         已确认又白跑一次请求（C11）。 */
      if (!requireCap('ai')) break;
      const src = getShellSource();
      src?.setSettings({ aiAck: true });
      const pending = RT.ackPending;
      RT.ackPending = null;
      closeOverlay();
      if (pending) void askAi(null, pending.q);
      break;
    }

    /* ── 搜索 ── */
    case 'searchfill': {
      /* 空态示例卡 / 最近在读：点一下就把示例词填进搜索框并立刻搜。
         切回字面搜索：示例词都是原文，按意思搜它没有意义。 */
      const kw = String(d.kw ?? '').trim();
      if (!kw) break;
      const surface = currentSearchSurface();
      setState({ searchKw: kw, searchMode: 'literal' });
      resetSemanticSearch();
      kickBodySearch(kw, searchScopeOf(surface));
      repaint();
      focusSearchInput(surface);
      break;
    }
    case 'searchmode': {
      const next = d.v === 'semantic' ? 'semantic' : 'literal';
      if (next === getState().searchMode) break;
      /* 语义搜索是高级版能力：被拦时弹对照表并高亮「语义搜索」那一行 */
      if (next === 'semantic' && !requireCap('semantic')) break;
      const surface = currentSearchSurface();
      setState({ searchMode: next });
      if (next === 'semantic') {
        /* 切到按意思：字面正文扫描停掉（本地开销），语义结果从干净的一轮开始 */
        stopBodySearch();
        resetSemanticSearch();
        if (getState().searchKw.trim()) kickSemanticSearch(getState().searchKw, surface);
      } else {
        resetSemanticSearch();
        /* 切回字面：词与范围都还在，照原样重开一轮正文搜索 */
        kickBodySearch(getState().searchKw, searchScopeOf(surface));
      }
      break;
    }
    case 'semrun':
      if (getState().searchMode !== 'semantic') break;
      if (!requireCap('semantic')) break;
      kickSemanticSearch(getState().searchKw, currentSearchSurface());
      break;
    case 'semhittotext': {
      /* 语义命中没有 CFI：打开那本书，再用这一段开头在书内搜一次定位。
         这段逻辑在插件侧（jumpIntoBook），这里只负责把书与片段交过去。 */
      const hit = RT.semantic.hits[Number(d.idx)];
      if (!hit) break;
      /* 归档书也能点开：画像还在，结果就不该是一条死行 */
      const book = allBooks().find((b) => b.id === (d.book || hit.bookId));
      if (!book || book.id !== hit.bookId) break;
      closeOverlay();
      getShellSource()?.jumpIntoBook(book, hit.chunk);
      break;
    }
    case 'searchscope': {
      // 本书搜索免费，跨书搜索属于高级版；切换时拦，不要在结果里悄悄少几本
      if (getState().searchMode === 'semantic') break;
      if (d.v === 'all' && !requireCap('crossSearch')) break;
      if (d.v !== 'book' && d.v !== 'all') break;
      /* 书架页没有当前书时，「本书」给一句明确提示，而不是静默空结果 */
      if (d.v === 'book' && !getState().bookId) {
        notify(t('notice.search.needBook'), 'info');
        break;
      }
      /* 两个出口各记各的范围：书架全库、阅读页弹窗本书，互不覆盖 */
      setSearchScope(currentSearchSurface(), d.v);
      kickBodySearch(getState().searchKw, d.v);
      repaint();
      break;
    }
    case 'searchstop':
      stopBodySearch();
      bumpOverlayRev();
      repaint();
      break;
    /* ── 搜索范围（2026-11-27）──
       全库范围里再收窄：某个分类 / 指定几本。只作用于书架整页搜索。 */
    case 'searchrange':
      openScopeMenu(el, getState().searchRange, applySearchRange, () => {
        setState({ searchRangePick: !getState().searchRangePick });
        repaint();
      });
      break;
    /* 勾一本书：立即生效（不必再点确定），列表保持展开方便连勾 */
    case 'searchrangepick': {
      const id = d.id || '';
      if (!id) break;
      const cur = getState().searchRange;
      const picked = new Set(cur.kind === 'books' ? cur.ids : []);
      if (picked.has(id)) picked.delete(id);
      else picked.add(id);
      applySearchRange(picked.size ? { kind: 'books', ids: [...picked] } : ALL_BOOKS_SCOPE);
      break;
    }
    case 'searchmore': {
      /* 展开一组：只重画命中列表，搜索框与光标不动 */
      const kw = getState().searchKw.trim();
      const bookId = d.book || '';
      if (!kw || !bookId) break;
      const key = `${kw}\u0001${bookId}`;
      RT.body.more[key] = (RT.body.more[key] ?? 0) + CARD_MORE_STEP;
      refreshBodyHits();
      break;
    }
    case 'searchclear':
      setState({ searchKw: '' });
      resetBodySearch();
      if (getState().searchMode === 'semantic') resetSemanticSearch();
      repaint();
      break;
    case 'hittotext': {
      /* 点一条正文命中：跳到那本书的那一页。`openBook` 带 cfi 时会走 `jumpTo`，
         书已经开着就直接定位，没开就开一个新的 tab。
         以前只按当前书找，全库搜索点别的书的结果会没反应。 */
      const cfi = d.cfi || '';
      const book = liveBooks().find((b) => b.id === (d.book || getState().bookId));
      if (!cfi || !book) break;
      closeOverlay();
      /* 带上搜索词：跳过去之后整页字里得能看见自己在找什么 */
      getShellSource()?.openBook(book, cfi, getState().searchKw);
      break;
    }

    /* ── 重置界面状态（不动书与笔记） ── */
    case 'resetui':
      resetUiState();
      closeOverlay();
      notify(t('notice.ui.reset'));
      break;

    /* ── AI 菜单：选一项 → 原地换成浮框 / 交给侧栏 ── */
    case 'aimenupick': {
      const o = getState().overlay;
      if (!o || o.kind !== 'ai' || !o.menu) break;
      const task = d.task || '';
      if (task === 'book') {
        /* 插入到全书问答：原文与出处直接挂进侧栏输入条的上下文，
           由 attachAiContext 负责切到 AI 页签、开侧栏、聚焦输入框。
           以前只往 RT.aiPendingInsert 里塞一条就完事，侧栏那边没人取。 */
        const text = (o.text || '').trim();
        if (!text) {
          notify(t('notice.sel.empty'), 'error');
          break;
        }
        const book = liveBooks().find((b) => b.id === (o.bookId || getState().bookId));
        closeOverlay();
        attachAiContext(
          'quote',
          text,
          [book?.meta.title, o.chapterTitle].filter(Boolean).join(' · '),
        );
        notify(t('notice.ai.inserted'));
        break;
      }
      if (task !== 'explain' && task !== 'translate' && task !== 'summarize' && task !== 'follow') break;
      /* 2026-11-22：解释 / 翻译 / 摘要是基础版，追问是高级版。
         点「追问」就拦——不让他先打开输入框、打完字才说不能发。 */
      if (task === 'follow' && !requireCap('aiAsk')) break;
      /* 落线的时机按「这一下有没有问东西」分开（2026-11-16 作者定）：
         · 解释 / 翻译 / 总结：点下去就是要这段的结果，立刻落线，和「想法」
           同一条路；失败 / 取消也不撤线——用户点下去就是要留这段。
         · 追问：点它只是打开输入框，还没问任何东西，这时候一条线也不该
           冒出来；等第一句真的发出去才落（见 followAi）。
         两种都把正文的选中收掉：蓝底一直挂着，看着像卡住了。
         从划线工具条进来的已经带了 markId，直接复用，不叠第二条线。 */
      const wantsMark = task === 'explain' || task === 'translate' || task === 'summarize';
      const markId = wantsMark ? o.markId || markSelection() || '' : (o.markId ?? '');
      /* clearSelection 会连 RT.sel 一起清掉（hideSelbar），而追问要等发送时
         才拿它补线、记录里也还要 cfi —— 先留一份再放回去。 */
      const keepSel = RT.sel;
      getShellSource()?.clearSelection?.();
      RT.sel = keepSel;
      if (markId) RT.selMarkId = markId;
      /* 点完菜单立刻收起：这一行原地换成浮框（同一个 kind、同一个锚点，
         所以工具条不跳、位置不动）。重画会顺手把首问发出去。 */
      setState({
        overlay: { ...o, menu: false, mode: task, markId, rev: (o.rev ?? 0) + 1 },
      });
      break;
    }
    /* 定住（2026-11-16）：定住之后点空白 / 点正文都不关，只有右上角那颗 ×
       能关，头栏还能拖着走。再点一次就是解锁。 */
    case 'aipin': {
      const o = getState().overlay;
      if (!o || o.kind !== 'ai' || o.menu) break;
      /* 解锁 = 回到原文旁边（2026-11-16）：拖出来的位置只属于「定住」这一档，
         留着它会让一张没定住的卡飘在半空——既不能再拖，点一下又要关，
         看着像卡住了。 */
      if (o.pinned) {
        RT.aiFloatPos = null;
      } else {
        /* 定住那一刻把卡片就地收成自己的窗口（2026-11-16）：
           浮层里那一列不再画工具条，卡片的位置只能靠自己这次量到的
           视口坐标撑住，否则一失去浮层它就跳回原文旁边、还挡着正文。
           取「这一张卡」的容器，不是任一张卡：浮层里还可能有别的卡。 */
        const card = el.closest?.<HTMLElement>('.bzs-aifloat');
        const r = card?.getBoundingClientRect();
        if (card && r && r.width > 0) {
          RT.aiFloatPos = { left: r.left, top: r.top, width: r.width };
        }
      }
      openOverlay({ ...o, pinned: !o.pinned });
      break;
    }
    /* 左下角垃圾桶：先弹二次确认（2026-11-16）。把卡片字段原样带进确认层，
       取消 / 确认之后都能开回那张卡——拖出来的位置与定住状态都还在。
       清的是「这一段的对话」：划线与笔记不碰，落盘记录一起删，所以关掉
       再点回来也不会把刚清掉的内容读回来。 */
    case 'aifloatclear': {
      const o = getState().overlay;
      if (!o || o.kind !== 'ai' || o.menu) break;
      openOverlay({
        kind: 'aiclear',
        text: o.text,
        mode: o.mode,
        markId: o.markId,
        bookId: o.bookId,
        chapterTitle: o.chapterTitle,
        pinned: o.pinned,
        anchor: o.anchor,
      });
      break;
    }
    case 'aifloatclearcancel': {
      const o = getState().overlay;
      if (!o || o.kind !== 'aiclear') {
        closeOverlay();
        break;
      }
      openOverlay({
        kind: 'ai',
        text: o.text,
        mode: o.mode,
        markId: o.markId,
        bookId: o.bookId,
        chapterTitle: o.chapterTitle,
        pinned: o.pinned,
        anchor: o.anchor,
      });
      break;
    }
    case 'aifloatclearyes': {
      const o = getState().overlay;
      if (!o || o.kind !== 'aiclear') break;
      const mode = aiFloatTaskOf(o.mode);
      const text = String(o.text ?? '');
      const key = aiCardKey('ai', mode, text, o.markId ?? '');
      /* 先抹内存再开回卡片：开卡时会按 markId 去恢复，晚一步刚清掉的
         对话又会被读回来。removeAiSessionAndSave 是「同步删内存 + 异步
         写文件」，文件由它自己的队列串行写，不会几轮互相覆盖。 */
      aiCardForget(key);
      for (const s of aiSessions()) {
        /* 有划线就按「这条线 + 这一档」认；没有线的（理论上还没发过消息）
           再按书名 + 原文首句兜一下，绝不把别的对话一起清掉。 */
        const hit = o.markId
          ? s.markId === o.markId && s.kind === mode
          : !s.markId &&
            s.kind === mode &&
            s.bookId === (o.bookId ?? '') &&
            s.turns.some((turn) => turn.text === text);
        if (hit) void removeAiSessionAndSave(getShellSource()?.app, s.id);
      }
      openOverlay({
        kind: 'ai',
        text: o.text,
        mode: o.mode,
        markId: o.markId,
        bookId: o.bookId,
        chapterTitle: o.chapterTitle,
        pinned: o.pinned,
        anchor: o.anchor,
      });
      notify(t('notice.ai.cleared'));
      break;
    }
    case 'aicopy': {
      /* 复制这一整段对话（问 + 答 + 追问），不是只复制最后一条答案 */
      const o = getState().overlay;
      if (!o || o.kind !== 'ai' || o.menu) break;
      const mode = aiFloatTaskOf(o.mode);
      const entry = aiCardGet(aiCardKey('ai', mode, o.text || RT.sel?.text || '', o.markId ?? ''));
      const text = aiTranscript(
        aiFloatMessages({
          mode,
          ask: entry?.ask,
          answer: entry?.text,
          error: entry?.status === 'error' ? entry.text : '',
          turns: entry?.turns,
        }),
      );
      if (text) void copyText(text);
      break;
    }
    /* 追问：空面板的第一问与后续轮次共用这一个动作 */
    case 'aifollow': {
      /* 2026-11-22：追问是高级版。菜单里点「追问」已经拦过一道，这里再拦
         一道——解释 / 翻译 / 摘要的浮框底下也能接着问，那是第二个入口。
         先拦再读输入框：拦下时输入的文字还留在框里，解锁回来不用重打。 */
      if (!requireCap('aiAsk')) break;
      const card = el.closest('.bzs-aifloat');
      const input = card?.querySelector<HTMLTextAreaElement>('[data-role="aifollow"]');
      void followAi(input?.value ?? '');
      break;
    }
    /* 归档：把这段对话整理成 Markdown，追加到这本书的阅读笔记。
       不叫 aiarchive：那是书架「对话」页按会话 id 归档的动作，同名会被它先匹配。 */
    case 'aifloatarchive':
      if (!requireCap('aiLog')) break;
      void archiveAiFloat();
      break;
    /* 没配 AI 时卡片与侧栏里的「去配置 AI」（2026-12-05）：
       先把挡在设置页前面的浮层收掉，再落到设置页的 AI 助手组。
       手机上从侧栏点的，还要把抽屉收起来——不收的话设置页被盖住一半，
       看起来像「点了没反应」。入口只有这一条，卡上与侧栏共用。 */
    case 'aisetup': {
      const fromSide = fromSidebarHit(el);
      closeOverlay();
      collapseSidebarAfterJump(fromSide, true);
      openReaderAiSettings();
      break;
    }
    /* 存档这段对话（2026-11-11）：侧栏的多轮问答落成一篇笔记。
       与「存为笔记」不同——那是卡上一条答案，这里是整场对话，关掉侧栏
       之后还能回去看当时问过什么、依据是哪几章。
       2026-11-16：改挂 aiLog——对照表把「对话留档并导出至笔记」单独写成
       一行之后，点它被拦时弹层要亮的是那一行，不是「AI 伴读」。 */
    case 'aisavelog': {
      if (!requireCap('aiLog')) break;
      const app = getShellSource()?.app;
      if (!app) break;
      if (!RT.aiLog.length) {
        notify(t('notice.ai.logEmpty'), 'info');
        break;
      }
      const book = currentBook();
      const block = aiConversationMarkdown({
        bookTitle: book?.meta.title,
        day: dayKey(Date.now()),
        chatId: RT.aiChatId,
        turns: RT.aiLog.map((m) => ({ me: m.me, text: m.text, sources: m.sources })),
      });
      if (!block) break;
      void appendAiLog(app, book, block, RT.aiChatId);
      break;
    }
    /* 复制这条对话（2026-11-16）：与划词浮框的「复制」共用 aiTranscript，
       不再各拼一遍「你 / AI：文本」——两处标签与空行规则漂过一次。 */
    case 'aicopychat': {
      const text = aiTranscript(
        RT.aiLog.map((m) => ({ role: m.me ? ('me' as const) : ('ai' as const), text: m.text })),
      );
      if (!text) {
        notify(t('notice.ai.logEmpty'), 'info');
        break;
      }
      void copyText(text);
      break;
    }
    case 'aicopyone': {
      const m = RT.aiLog[Number(d.i)];
      if (!m?.text?.trim()) break;
      void copyText(m.text);
      break;
    }
    /* 新建：清空这一页，下一问另起一条会话。旧对话还在历史里 */
    case 'ainew':
      newAiChat(getState().bookId || '');
      repaint();
      break;
    case 'aihist':
      RT.aiHistOpen = !RT.aiHistOpen;
      repaint();
      break;
    case 'aihistpick':
      if (!loadAiChat(d.id || '')) break;
      repaint();
      break;
    /* 清除 / 删一条：都先问一遍，删掉的东西找不回来 */
    case 'aiclear':
    case 'aihistdel': {
      const id = d.id || RT.aiChatId;
      if (!id) {
        newAiChat(getState().bookId || '');
        repaint();
        break;
      }
      openOverlay({ kind: 'aidel', text: id });
      break;
    }
    case 'aidelyes': {
      const id = getState().overlay?.text || '';
      if (!id) break;
      const app = getShellSource()?.app;
      void removeAiSessionAndSave(app, id);
      if (RT.aiChatId === id) {
        RT.aiLog = [];
        RT.aiChatId = '';
      }
      RT.aiHistOpen = false;
      closeOverlay();
      notify(t('notice.ai.cleared'));
      repaint();
      break;
    }

    /* ── 书摘卡：划线 ──
       2026-12-14（fb-20261214-qqf-01）：以前这里是「存笔记」，只把卡上这条
       引文追加进导出目录的 Markdown，笔记页与页签数字都看不到——功能写着
       「笔记」，数据却不在笔记库里。现在改成接进划线体系：同位置已有线就
       复用，没有就用当前笔落一条，卡片上的字直接变成一条划线。 */
    case 'quotemark': {
      const overlayState = getState().overlay;
      const book =
        liveBooks().find(
          (b) => b.id === (overlayState?.bookId || RT.sel?.bookId || getState().bookId),
        ) ?? currentBook();
      const text = (overlayState?.text || RT.sel?.text || '').trim();
      if (!book || !text) {
        if (!text) notify(t('notice.quote.empty'), 'info');
        break;
      }
      const res = markQuoteIn(
        book,
        {
          text,
          cfiRange: overlayState?.cfiRange || RT.sel?.cfiRange,
          chapterTitle: overlayState?.chapterTitle || RT.sel?.chapterTitle,
        },
        getState().pen,
      );
      /* 没有定位串：卡上本来就不该出现这颗按钮，真点到了也不造无主划线 */
      if (!res) break;
      /* 线已落袋，正文选区跟着收掉——与划词条上的「划线」同一套收尾 */
      finishSelection('quotemark');
      if (res.created) {
        getShellSource()?.store.touch();
        repaint();
        afterNotesChanged(book);
        notify(
          t('notice.mark.created', {
            color: colorLabel(res.highlight.color ?? DEFAULT_HIGHLIGHT_COLOR),
          }),
        );
      }
      closeOverlay();
      break;
    }

    /* 书摘卡转图片：canvas 手绘，直接写剪贴板。
       2026-11-10 下放基础版，不设门禁——两版出的是同一张图，都带
       bz reader 徽章。按钮与动作都不查授权，免得表里两栏打勾却弹付费窗。 */
    case 'quotecopyimg': {
      const text = getState().overlay?.text || RT.sel?.text || '';
      if (!text) break;
      const book = currentBook();
      void copyQuoteCardImage({
        text,
        title: book?.meta.title,
        author: book?.meta.author,
        chapter: getState().overlay?.chapterTitle || RT.sel?.chapterTitle,
        /* 出图跟着展示窗里选的那一版：四个模板预览各不相同，
           图片也必须各自成版，否则「换了模板复制出来还是第一张」。 */
        template: RT.cardTpl,
      })
        .then(() => notify(t('notice.card.copied')))
        .catch((e: Error) => notify(e.message || t('notice.card.copyFailed'), 'error'));
      break;
    }

    /* ── 写想法：关闭前的二次确认 ── */
    case 'ideakeep':
      cancelIdeaClose();
      break;
    case 'ideadiscard':
      closeOverlay();
      break;

    /* ── 其它 ── */
    case 'addbookmark': {
      const book = currentBook();
      if (book) newBookmarkHere(book);
      break;
    }
    case 'noop':
    default:
      break;
  }
}

/* ─────────── 导航与重置 ─────────── */

/**
 * 只清界面状态：书、进度、标注、AI 配置一律不动。
 *
 * 2026-11-04 补（A-23）：收藏 / 分组 / 目标在业务数据里各有一份真相。
 * 以前只把 `favIds` / `shelves` 清空、把 `goal` 写成 20——界面看起来「重置了」，
 * 但书里的 `favorite` / `shelf` 还在，重启 `hydrateLibrary()` 一灌就全回来；
 * 目标也只改了内存，下次启动又从业务数据读回旧值。
 *
 * 现在的顺序：
 *   1. 清掉旧版 localStorage 快照（只在 upgrade 时有用，保留原行为）；
 *   2. 把 20 写进业务数据（setGoal）；
 *   3. 界面状态静默重置，再从业务数据回灌收藏 / 分组 / 目标，
 *      由 hydrateLibrary 统一落盘 + 广播一次。
 */
export function resetUiState(): void {
  const keep = { bookId: getState().bookId };
  try {
    window.localStorage.removeItem('bzs-shell-v1');
  } catch {
    /* 存不下就算了 */
  }
  getShellSource()?.setGoal(20);
  setStateQuiet({
    studyPage: 'library',
    libView: 'grid',
    libFilter: 'all',
    libSort: 'recent',
    libShelf: '全部',
    libKw: '',
    noteFilter: 'all',
    noteKw: '',
    reviewIdx: 0,
    goal: 20,
    pen: DEFAULT_HIGHLIGHT_COLOR,
    sideTab: 'toc',
    bookId: keep.bookId,
  });
  /* favIds / shelves 不在这里清空：hydrateLibrary 会用书里的 favorite / shelf
     重建（书是真相，清界面不该连业务数据一起清）。 */
  hydrateLibrary(liveBooks(), getState().goal);
}

/* ─────────── 具体业务 ─────────── */

function toggleDone(id?: string): void {
  if (!id) return;
  const book = liveBooks().find((b) => b.id === id);
  const src = getShellSource();
  if (!book || !src) return;
  /* 读完与否只看 `completedTime`，**一行 percent 都不碰**（P2-06）。
     以前「标为读完」把 percent 写成 1、「取消读完」写成 0.95：一本只读了
     37% 的书被标读完再取消，打开就从 95% 处开始——用户会以为书被翻乱了。
     进度与读完是两件事：末页再翻弹结束界面（2026-11-27 确认制）只写时间，
     这里也一样。 */
  if (book.reading.stats.completedTime) {
    book.reading.stats.completedTime = undefined;
    /* 重读时间线同步退回「在读」：只撤最后一轮，历史轮次不动 */
    cancelFinishReadthrough(book.reading);
    notify(t('notice.status.reading'));
  } else {
    book.reading.stats.completedTime = Date.now();
    finishReadthrough(book.reading);
    notify(t('notice.status.done'));
  }
  book.updatedAt = Date.now();
  src.store.touch();
  repaint();
}

/**
 * 应用书架搜索的范围（2026-11-27）。
 *
 * 范围变了要重开一轮正文搜索——词没变也得重搜，因为书的集合变了。
 * 词是空的就只更新按钮文案，不必空扫。
 */
function applySearchRange(next: CrossSearchScope): void {
  setState({ searchRange: next });
  const kw = getState().searchKw.trim();
  if (kw && getState().searchMode === 'literal') kickBodySearch(kw, 'all');
  repaint();
}

/**
 * 笔记页的书名范围（2026-12-07）。
 *
 * 与书架搜索不同，这里不重跑正文搜索：笔记页的列表本来就是全库标注现算的，
 * 换个范围直接重绘就够。换范围顺手取消标签筛选——标签云只汇总新范围，
 * 旧标签可能根本不在里面，留着会让列表莫名其妙为空。
 */
function applyNoteRange(next: CrossSearchScope): void {
  setState({ noteRange: next, noteTag: '' });
  repaint();
}

/**
 * 范围菜单（全部 / 分类 / 指定几本）。书架搜索与笔记页各一份状态，
 * 菜单形状与文案完全一样，收在这里只写一遍。
 */
function openScopeMenu(
  anchor: HTMLElement,
  scope: CrossSearchScope,
  apply: (next: CrossSearchScope) => void,
  togglePick: () => void,
): void {
  const books = liveBooks();
  const menu = new Menu();
  menu.addItem((i) =>
    i
      .setTitle(t('search.range.all', { n: books.length }))
      .setChecked(scope.kind === 'all')
      .onClick(() => apply(ALL_BOOKS_SCOPE)),
  );
  for (const s of shelvesInBooks(books, shelvesOf)) {
    menu.addItem((i) =>
      i
        .setTitle(s)
        .setChecked(scope.kind === 'shelf' && scope.shelf === s)
        .onClick(() => apply({ kind: 'shelf', shelf: s })),
    );
  }
  menu.addSeparator();
  menu.addItem((i) => i.setTitle(t('search.range.pick')).setChecked(scope.kind === 'books').onClick(togglePick));
  const box = anchor.getBoundingClientRect();
  menu.showAtPosition({ x: box.left, y: box.bottom + 4 });
}

/**
 * 改排版偏好。
 *
 * `silent`（P1-09）：滑块拖动途中只写值、不重绘。以前 `input` 事件里直接
 * 调这个函数，结尾的 `repaint()` 会把整页 `<input type=range>` 重建掉——
 * 拖到一半手指还按着，拖动会话就断了，只能一格一格点。`change` / 松手时
 * 才补一次重绘。
 */
/** 漫画全局默认的布尔项：白名单之外一律不认，免得手改 data-k 写坏 prefs */
function withMangaBool(cur: ReaderPrefs['manga'], field: string, on: boolean): ReaderPrefs['manga'] | null {
  switch (field) {
    case 'spread': return { ...cur, spread: on };
    case 'splitWide': return { ...cur, splitWide: on };
    case 'coverAlone': return { ...cur, coverAlone: on };
    case 'panels': return { ...cur, panels: on };
    case 'crop': return { ...cur, crop: on };
    case 'thumbs': return { ...cur, thumbs: on };
    case 'tapReverse': return { ...cur, tapReverse: on };
    default: return null;
  }
}

/** 阅读页排版浮层里调的八项 → 写当前这本书；设置页同名控件仍写全局 */
function bookTypographyTarget(k: string): string | null {
  if (getState().overlay?.kind !== 'typography') return null;
  if (!(TYPOGRAPHY_KEYS as readonly string[]).includes(k)) return null;
  return getShellSource()?.openBookId?.() || null;
}

/** 排版面板的字符串值 → 书级补丁（与 setPref 全局分支同一口径） */
function bookTypographyPatch(k: TypographyKey, v: string): Partial<BookTypography> {
  switch (k) {
    case 'fontSize': return { fontSize: Number(v) };
    case 'lineHeight': return { lineHeight: Number(v) };
    case 'margin': return { margin: Number(v) };
    case 'fontFamily': return { fontFamily: v as BookTypography['fontFamily'] };
    case 'align': return { align: v === 'left' ? 'left' : 'justify' };
    case 'layout': return { layout: v === 'vertical' ? 'vertical' : 'horizontal' };
    case 'columns': return { columns: v === '2' ? 2 : 1 };
    case 'flow': return { flow: v === 'scroll' ? 'scroll' : 'paged' };
  }
}

function setPref(k: string | undefined, v: string | undefined, opts: { silent?: boolean } = {}): void {
  const src = getShellSource();
  if (!src || !k || v === undefined) return;
  /* 阅读页排版浮层：改当前这本书；第一次由插件固化整套全局值，之后只改书级快照。
     设置页没有 typography 浮层，走的仍是下面的全局分支。 */
  const bookId = bookTypographyTarget(k);
  if (bookId) {
    /* 竖排是高级能力；「改回横排」永远放行——与全局分支同一道门 */
    if (k === 'layout' && v === 'vertical' && !requireCap('vertical')) {
      if (!opts.silent) repaint();
      return;
    }
    src.setBookTypography?.(bookId, bookTypographyPatch(k as TypographyKey, v));
    /* 书级快照变了，浮层里「恢复设置页排版」按钮要立刻出现 / 选中态要换；
       浮层同步按 overlay key 判重，不推一下 rev 就不会重画 */
    if (!opts.silent) bumpOverlayRev();
    return;
  }
  /* 漫画全局默认（2026-11-15）：三个枚举档加一组开关统一收口到 prefs.manga。
     窗口外的值一律回默认，与 normalizeMangaPrefs 同一口径。 */
  if (k.startsWith('manga.')) {
    const field = k.slice('manga.'.length);
    const cur = shellPrefs().manga;
    let next: ReaderPrefs['manga'] | null;
    if (field === 'direction') next = { ...cur, direction: v === 'rtl' || v === 'ltr' ? v : 'auto' };
    else if (field === 'flow') next = { ...cur, flow: v === 'vertical' || v === 'horizontal' || v === 'webtoon' ? v : 'paged' };
    else if (field === 'fit') next = {
      ...cur,
      fit: v === 'screen' || v === 'width' || v === 'height' || v === 'fill' || v === 'original' ? v : 'smart',
    };
    else next = withMangaBool(cur, field, v !== '0');
    if (next) src.setPrefs({ manga: next });
    if (!opts.silent) repaint();
    return;
  }
  switch (k) {
    case 'fontSize':
      src.setPrefs({ fontSize: Number(v) });
      break;
    case 'lineHeight':
      src.setPrefs({ lineHeight: Number(v) });
      break;
    case 'paragraphSpacing':
      src.setPrefs({ paragraphSpacing: Number(v) });
      break;
    case 'margin':
      src.setPrefs({ margin: Number(v) });
      break;
    case 'ttsRate':
      src.setPrefs({ ttsRate: Number(v) });
      break;
    case 'ttsFollow':
      src.setPrefs({ ttsFollow: v !== '0' });
      break;
    /* 本地引擎：先备好整章再朗读（2026-11-14）。关掉回到边合边念 */
    case 'ttsPackFirst':
      src.setPrefs({ ttsPackFirst: v !== '0' });
      break;
    /* 朗读引擎与音色（2026-11-13）：一套老数据里没有这些 key，
       normalizePrefs 已给默认值；这里只负责把界面选的值收口。 */
    case 'ttsEngine':
      src.setPrefs({ ttsEngine: v === 'system' ? 'system' : v === 'local' ? 'local' : 'online' });
      break;
    /* 本地服务的输出格式（2026-11-14）：mp3 体积小一个数量级，整章才装得下 */
    case 'ttsLocalFormat': {
      const fmt = v === 'wav' ? 'wav' : v === 'opus' ? 'opus' : 'mp3';
      src.setSettings({ ttsLocal: { ...shellSettings().ttsLocal, format: fmt } });
      break;
    }
      break;
    case 'ttsVoice':
      src.setPrefs({ ttsVoice: v === 'tide' ? 'tide' : 'stella' });
      break;
    case 'ttsCacheMB':
      src.setPrefs({ ttsCacheMB: Number(v) });
      break;
    case 'flow':
      src.setPrefs({ flow: v === 'scroll' ? 'scroll' : 'paged' });
      break;
    case 'pageLabel':
      /* 阅读页页码三档：关 / 本章 / 全书。窗口外的值回「关」——默认就是关，
         手改过的 data-v 不该把正文上多画一块东西 */
      src.setPrefs({ pageLabel: v === 'chapter' || v === 'book' ? v : 'off' });
      break;
    case 'pdfFlow':
      /* PDF 自己的翻页方式（2026-11-11）：和 EPUB 的 flow 分开，改它不牵动 EPUB */
      src.setPrefs({ pdfFlow: v === 'paged' ? 'paged' : 'scroll' });
      break;
    case 'pdfSpread':
      /* PDF 的单页 / 双页：和 EPUB 的栏数无关 */
      src.setPrefs({ pdfSpread: v === 'spread' });
      break;
    case 'pdfDark':
      /* PDF 暗色三档（2026-12-07）：值归一与 data 层同一口径，
         不在这里另写一遍判断 */
      src.setPrefs({ pdfDark: normalizePdfDark(v) });
      break;
    case 'pdfDarkDim':
      /* 明暗程度：夹取交给 normalizePrefs（30–100），这里只转数 */
      src.setPrefs({ pdfDarkDim: Number(v) });
      break;
    case 'fontFamily':
      src.setPrefs({ fontFamily: v as ReaderPrefs['fontFamily'] });
      break;
    case 'align':
      src.setPrefs({ align: v === 'left' ? 'left' : 'justify' });
      break;
    case 'layout':
      // 竖排是高级能力；但「改回横排」永远放行——不能把人锁在付费排版里
      if (v === 'vertical' && !requireCap('vertical')) break;
      src.setPrefs({ layout: v === 'vertical' ? 'vertical' : 'horizontal' });
      break;
    case 'columns':
      // 分栏已下放基础版（2026-11-05）：单栏/双栏随便选，不再要激活码
      src.setPrefs({ columns: v === '2' ? 2 : 1 });
      break;
    case 'footnote':
      // 浮窗预览已并入基础版（2026-11-03）：两种方式随便选，不再有门槛
      src.setPrefs({ footnote: v === 'jump' ? 'jump' : 'popup' });
      break;
    case 'accent':
      src.setPrefs({ accent: v as ReaderPrefs['accent'] });
      break;
    case 'markSort':
      /* 划线列表按时间 / 按原文（2026-11-26）：窗口外的值回「按时间」，
         与 normalizePrefs 同一口径。setPref 末尾统一重绘，侧栏立刻换序。 */
      src.setPrefs({ markSort: v === 'text' ? 'text' : 'time' });
      break;
    case 'toolbarStyle':
      /* 工具条文字 / 图标：跟库走的阅读偏好，改完立刻重绘（正开着的浮层也会换） */
      src.setPrefs({ toolbarStyle: v === 'icon' ? 'icon' : 'text' });
      break;
    case 'pdfAutoLink':
      /* PDF 划完词自动复制链接：默认关，用户自己开 */
      src.setPrefs({ pdfAutoLink: v !== '0' });
      break;
    case 'pdfLinkLabel':
      /* 链接别名四档：原文 / 页码 / 书名+页码 / 📖。窗口外的值一律回「原文」，
         别让一个手改过的 data-v 把别名变成空串 */
      src.setPrefs({
        pdfLinkLabel:
          v === 'page' || v === 'titlePage' || v === 'emoji' ? v : 'text',
      });
      break;
    case 'pdfZoom':
      /* 开书缩放四档：窗口外的值回「自动」，与 normalizePrefs 同一口径 */
      src.setPrefs({
        pdfZoom: v === 'width' || v === 'page' || v === 'actual' ? v : 'auto',
      });
      break;
    case 'pdfAnnots':
      /* 两个「画不画」的开关：改完 applyPrefs 会立刻重画已渲染的页 */
      src.setPrefs({ pdfAnnots: v !== '0' });
      break;
    case 'pdfBacklinks':
      src.setPrefs({ pdfBacklinks: v !== '0' });
      break;
    case 'pdfExportScale':
      /* 导出倍率 1~3：手写 data-v 也不该让渲染出一张几十 MB 的图 */
      src.setPrefs({ pdfExportScale: Math.min(3, Math.max(1, Number(v) || 2)) });
      break;
    default:
      break;
  }
  if (!opts.silent) repaint();
}

function findBookOfMark(markId?: string, bookId?: string): ReaderBook | undefined {
  if (!markId) return undefined;
  if (bookId) return liveBooks().find((b) => b.id === bookId);
  return liveBooks().find((b) => (b.notes?.highlights ?? []).some((h) => h.id === markId));
}

/**
 * 书签属于哪本书：优先 `data-book`，没有就按 id 全库找。
 *
 * 不给 bookId 又不全库找的话，侧栏那枚 × 只能删「当前打开的书」——
 * 用户在两个 tab 之间切过之后，删的就是另一本里同名（id 相同）的那枚。
 */
function bookOfBookmark(bookmarkId?: string, bookId?: string): ReaderBook | undefined {
  if (!bookmarkId) return undefined;
  const books = liveBooks();
  if (bookId) {
    const hit = books.find((b) => b.id === bookId);
    return hit?.notes?.bookmarks?.some((k) => k.id === bookmarkId) ? hit : undefined;
  }
  return books.find((b) => (b.notes?.bookmarks ?? []).some((k) => k.id === bookmarkId));
}

/** 删一条划线；成功返回 true（调用方据此决定收不收确认卡） */
function deleteMark(markId?: string, bookId?: string): boolean {
  const book = findBookOfMark(markId, bookId);
  /* 找不到就给一句人话（P3-27）：侧栏里那条标注已经被删掉/被同步覆盖时，
     点「删除」以前是什么都不发生，用户会以为按钮坏了。 */
  if (!book || !markId) {
    notify(t('notice.mark.gone'), 'info');
    return false;
  }
  if (!removeHighlight(book, markId)) {
    notify(t('notice.mark.gone'), 'info');
    return false;
  }
  getShellSource()?.store.touch();
  repaint();
  afterNotesChanged(book);
  notify(t('notice.mark.deleted'));
  return true;
}

/**
 * 批量删除选中的标注（标注多选）。
 *
 * 按书分组一次删完：逐条调 `removeHighlight` 会在 500 条时做 500 次
 * splice，还要 500 次重绘。删完退出选择模式——用户已经处理完这批了。
 */
function dropSelectedMarks(): void {
  const sel = new Set(getState().noteSel);
  if (!sel.size) {
    closeOverlay();
    return;
  }
  let removed = 0;
  const touched: ReaderBook[] = [];
  for (const b of liveBooks()) {
    const n = removeHighlights(b, sel);
    if (n > 0) {
      removed += n;
      touched.push(b);
    }
  }
  if (removed > 0) getShellSource()?.store.touch();
  closeOverlay();
  mutateState((s) => {
    s.noteSelect = false;
    s.noteSel = [];
  });
  emitNotesChanged();
  /* 跨书多选时每本都要同步：只同步当前那本，其余几本的镜像会一直留着已删的句子 */
  const src = getShellSource();
  if (src && kbSyncOn()) {
    for (const b of touched) kbSyncSchedule(src.app, b, kbSyncOn);
  }
  notify(removed > 0 ? t('notice.mark.deletedN', { n: removed }) : t('notice.mark.goneAll'), 'info');
}

function changeMarkColor(markId?: string, color?: string, bookId?: string): void {
  const book = findBookOfMark(markId, bookId);
  if (!book || !markId || !color || !isHighlightColor(color)) return;
  if (setHighlightColor(book, markId, color)) {
    getShellSource()?.store.touch();
    repaint();
    afterNotesChanged(book);
    notify(t('notice.mark.recolored', { color: colorLabel(color) }));
  }
}

/** 跳到一条划线；返回是否真的发出去了（侧栏据此决定收不收抽屉） */
function jumpToMark(markId?: string, bookId?: string): boolean {
  const book = findBookOfMark(markId, bookId);
  const h = book?.notes?.highlights.find((x) => x.id === markId);
  if (!book || !h) {
    notify(t('notice.mark.gone'), 'info');
    return false;
  }
  closeOverlay();
  setState({ bookId: book.id });
  getShellSource()?.openBook(book, h.cfiRange);
  return true;
}

/** jumpmark 的 id 是标注 id，不是书签 id */
function jumpMark(markId?: string, bookId?: string): boolean {
  return jumpToMark(markId, bookId);
}

function quoteFromMark(markId?: string, bookId?: string): void {
  const book = findBookOfMark(markId, bookId);
  const h = book?.notes?.highlights.find((x) => x.id === markId);
  if (!book || !h) {
    notify(t('notice.mark.gone'), 'info');
    return;
  }
  overlay('quote', {
    text: h.text,
    bookId: book.id,
    chapterTitle: h.chapterTitle,
    markId: h.id,
    /* 从工具条点进来时工具条正贴着那条划线：锚点沿用，书摘卡才不会掉到屏幕角。
       划词那条路径靠自己传 RT.sel.anchor，两条入口都得带。 */
    anchor: getState().overlay?.anchor,
  });
}

function saveIdea(markId?: string, bookId?: string): void {
  const book = findBookOfMark(markId, bookId);
  if (!book || !markId) return;
  const ta = document.querySelector<HTMLTextAreaElement>('[data-role="idea"]');
  const text = ta?.value.trim() ?? '';
  if (setHighlightComment(book, markId, text)) {
    getShellSource()?.store.touch();
    /* force：用户已经点了发送键，这一条就是他要的结果，不该再问「要丢弃吗」 */
    closeOverlay({ force: true });
    repaint();
    afterNotesChanged(book);
    notify(text ? t('notice.idea.saved') : t('notice.idea.cleared'));
  }
}

/* ─────────── 侧栏 AI 页签：问这本书 ─────────── */

/** 当前这一屏的正文：保留段落，只收掉多余空白（喂给模型前统一口径） */
function cleanBodyText(raw: string): string {
  return String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t\u00a0]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** 插入上下文之后把焦点还给输入框：不打字就得不到下一句 */
function focusAiInput(): void {
  window.setTimeout(() => {
    document
      .querySelector<HTMLTextAreaElement>('.bzs-ai-composer [data-role="aiask"]')
      ?.focus({ preventScroll: true });
  }, 0);
}

/**
 * 外部接入口：把一段字挂到「AI 全书问答」的输入条上（P2，2026-11-16）。
 *
 * 工具条以后接「插入到 AI 全书问答」时只需要调这一个函数；本轮不加按钮。
 * 侧栏不在 AI 页签时会切过去，切完再重绘，chip 立刻可见。
 */
export function attachAiContext(
  kind: 'quote' | 'body' | 'note',
  text: string,
  meta?: string,
): void {
  const clean = cleanBodyText(text);
  if (!clean) return;
  RT.aiCtx = addAiContext(RT.aiCtx, {
    kind,
    text: clean,
    meta: meta?.trim() || undefined,
    chars: kind === 'body' ? charCount(clean) : undefined,
  });
  setState({ sideTab: 'ai' });
  getShellSource()?.openSidebar?.('ai');
  repaint();
  focusAiInput();
}


/**
 * 取证阶段的预算（毫秒）。
 *
 * 建索引 / 算查询向量 / 检索笔记都可能卡在远端：没有上限时，一次提问
 * 可以一直转圈，用户既看不出在等什么，也没有取消的地方。
 */
const EVIDENCE_TIMEOUT_MS = 20_000;

/**
 * 查一次查询向量：先看缓存，没命中才真算（2026-11-17）。
 *
 * 同一句话问两遍、措辞微调后重问，都不该再走一次嵌入——本地服务要几百
 * 毫秒，云端按字计费。缓存键带模型名，换了嵌入模型旧向量不会串用。
 */
async function queryVector(embedder: BzEmbedder, text: string, signal?: AbortSignal): Promise<number[]> {
  const hit = queryVecCache.get(embedder.model, text);
  if (hit) return hit;
  if (!embedder.ai) throw new Error(embedder.problem || t('side.ai.embedNotReady'));
  const vec = await embedder.ai.embedQuery(text, signal);
  if (vec?.length) queryVecCache.set(embedder.model, text, vec);
  return vec;
}

/**
 * 这本书自己的依据：从全书画像里取最相关的几块。
 *
 * 画像的三种状态（没建 / 建到一半 / 换了嵌入模型）在 askAi 里已经拦过，
 * 走到这里还取不到内容只剩两种可能：这本书里确实没有和问题相关的段落，
 * 或者所有命中都低于阈值——两种都该让上层说「没找到」，不是硬答。
 *
 * `chapter` 只用来扩展很短的问题（见 expandQuery），不改变检索范围。
 */
async function bookEvidenceOf(
  q: string,
  app: App | null | undefined,
  book: ReaderBook,
  chapter?: string,
  signal?: AbortSignal,
  /** 上一轮的问题：时序追问（「后来呢」）靠它补回对象 */
  prior?: string,
): Promise<AiEvidence | null> {
  /* 走缓存：向量画像里存着全书原文，大书每次提问都 parse 一遍是白等 */
  const raw = await readPortraitCached(app, book.id);
  const embedder = bzEmbedder(app);
  if (!raw || portraitState(raw, embedder.model) !== 'ready') return null;

  /* 剧透门（2026-11-16）：读到哪答到哪。截断点按章算（见 data/spoiler），
     章名对不上就不截——宁可整本可查，也不能因为 nav 的名字和画像对不上
     而把用户要查的东西整本藏起来。默认关，开关在设置的 AI 组里。 */
  const scope = shellSettings().aiSpoiler
    ? spoilerScope(raw, book.reading?.position?.chapterTitle)
    : null;
  const portrait = scope?.portrait ?? raw;
  const note = scope ? `${spoilerNote(scope)}
` : '';
  /* 每个 return 都过这一道：漏一个，那一类问题就绕过剧透门 */
  const scoped = (e: AiEvidence | null): AiEvidence | null =>
    e && note ? { ...e, context: `${note}${e.context}` } : e;

  if (portrait.plan === 'vector') {
    /* 结构型问题（全书讲什么 / 第九章写了什么 / 立场怎么变）先试地图：
       它只用画像里的章名与原文，**不需要嵌入服务**。以前先算查询向量，
       嵌入没配好、服务挂了，这类问题就跟着整条失败——而「这本书讲了什么」
       恰恰是最不需要向量的那一类。挑中章 / 铺满全书时直接返回，一次
       模型外的请求都不发；只拿到目录时再往下走去补检索。 */
    const structural = needsMap(q);
    const mapped = structural ? wholeBookEvidence(portrait, q) : null;
    if (mapped && mapped.kind !== 'catalog') return scoped(mapped);

    /* 普通问题要算查询向量，而且必须用 bz 的模型算：书的向量就是它算的，
       换个模型算查询向量，距离再近也没有意义。 */
    let blocks: AiEvidence | null = null;
    try {
      if (!embedder.ai) throw new Error(embedder.problem || t('side.ai.embedNotReady'));
      const vec = await queryVector(embedder, expandQuery(q, chapter, prior), signal);
      /* 两路并行：向量管「意思像不像」，字面管「这个词在不在」。
         以前只有向量，问船名 / 年份 / 外国人名时，真正写着答案的那块
         经常排在第 7 名之后；字面通道正是为这一类问题加的。
         章首补偿与六块预算都在 retrieveBlocks 里收口，这里不再自己排。 */
      const picks = retrieveBlocks(portrait, q, vec, { limit: PORTRAIT_PICK_LIMIT });
      if (picks.length) {
        blocks = {
          context: blocksEvidence(portrait, picks),
          /* 传 overlap：块开头是上一块结尾的复述，跳转要跳过它再取原文 */
          sources: sourcesOfBlocks(
            portrait.bookId,
            picks.map((p) => ({ chapter: p.block.chapter, index: p.index, text: p.block.text })),
            5,
            portrait.overlap ?? 0,
          ),
        };
      }
    } catch (e) {
      /* 结构型问题不因为嵌入不可用而整条失败：目录版仍然答得出结构 */
      if (!structural) throw e;
    }

    /* 一章都没挑中：目录照给（结构是真的），细节用刚取到的检索结果补 */
    if (structural) {
      const whole = wholeBookEvidence(portrait, q, { fallback: blocks ?? undefined });
      if (whole) return scoped(whole);
    }
    return scoped(blocks);
  }

  /* 压缩方案不用发任何请求：依据就是建画像时存下的要点 */
  const context = compressEvidence(portrait);
  if (!context.trim()) return null;
  return scoped({
    context,
    sources: chapterDigests(portrait)
      .slice(0, 5)
      .map((d) => ({ title: d.chapter, bookId: portrait.bookId, note: d.line })),
  });
}

/**
 * 共享：bz 知识库的笔记（可选的一层补充）。
 *
 * 自动识别（2026-11-07 起没有开关）：bz 不在、索引没建好、检索报错——一律
 * 返回 null，**不拦这次提问**。笔记是补充，书才是本体；因为补充没取到就
 * 不让人问书，是本末倒置。
 */
async function sharedEvidenceOf(
  q: string,
  app: App | null | undefined,
  signal?: AbortSignal,
): Promise<AiEvidence | null> {
  /* 开关关掉就只用这本书：这是「我的笔记会不会被拿去答」的那个开关 */
  if (shellSettings().aiKbShare === false) return null;
  if (!can('ai') || !bzNotesReady(app)) return null;
  const probe = probeBz(app);
  if (!probe.ai) return null;
  try {
    /* 门面没有 signal 参数：用 withSignal 包一层，掐断时不再等它（C5） */
    const hits = await withSignal(probe.ai.searchNotes(q, AI_SOURCES_MAX), signal);
    if (!hits.length) return null;
    const context = hitsToContext(hits, Math.floor(AI_CONTEXT_LIMIT / 2));
    return context ? { context, sources: sourcesOfHits(hits) } : null;
  } catch {
    /* 检索挂了不该把「书也问不了」一起拖下水；用户要的是答案，不是两条报错 */
    return null;
  }
}

/**
 * 问这本书。
 *
 * 与划线的 AI 解释是两条链路：这里带全书检索到的依据、带最近几轮问答，
 * 走 ask 任务。原来复用 explain 的 prompt 且不传依据，问「讲了什么」
 * 会被当成一段要解释的名词。
 *
 * 2026-11-07 改：不再有「当前这一屏 / 知识库 / 全书」三档。每次提问都以
 * 全书为依据（向量检索最相关的几块，或压缩方案的全书要点），共享开关
 * 打开时再把笔记并进来。第一次用之前必须先建画像——没建就先把准备页
 * 弹出来，建完原样重发这一句。
 */
async function askAi(el: HTMLElement | null, preset?: string): Promise<void> {
  const scopeEl = el?.closest('.bzs-aichat, .bzs-ai-composer') ?? null;
  const input =
    scopeEl?.querySelector<HTMLTextAreaElement>('[data-role="aiask"]') ?? null;
  const typed = (preset ?? input?.value ?? '').trim();
  /* 上下文也算「有内容」：只插了正文 / 划线没打字时，发送键是亮的 */
  const ctxItems: AiContextItem[] = RT.aiCtx.slice();
  if (!typed && !ctxItems.length) return;
  const q = typed || t('side.ai.ctx.only');
  const src = getShellSource();
  if (!src) return;
  const settings = shellSettings();
  const book = currentBook();
  if (!book) {
    notify(t('notice.needBook'), 'info');
    return;
  }
  /* 这一问归属哪本书（C4）：整条链路要跑好几步，中途完全可能换书 */
  const bookId = book.id;
  RT.aiBookId = bookId;
  const sameBook = (): boolean => RT.aiBookId === bookId;

  /* 第一次用：先说清楚会把什么发出去。确认之后原样重发这条提问 */
  if (!settings.aiAck) {
    RT.ackPending = { q };
    RT.aiDraft = typed;
    if (input) input.value = typed;
    openOverlay({ kind: 'ack' });
    return;
  }

  /* 依据还没建：把侧栏切到「选建法」那一块，问题留在输入框里。
     这里不弹窗（2026-11-07 定稿）：建索引的位置就是侧栏 AI 页签，
     弹窗只是把同一件事又说一遍。 */
  const portrait = await readPortrait(src.app, book.id);
  if (!sameBook()) return;
  if (portraitState(portrait, bzEmbedder(src.app).model) !== 'ready') {
    /* 草稿要落在 RT 里：下面这次 repaint 会把输入框整个换掉，只写 element
       的 value 等于没写。 */
    RT.aiDraft = typed;
    if (input) input.value = typed;
    RT.aiIndexOpen = true;
    notify(t('side.ai.book.none'), 'info');
    repaint();
    return;
  }

  /* 先把自己这条提问放进日志（界面立刻有反馈），再取历史时要把它排除——
     buildMessages 会把 text 作为最后一条 user 追加。 */
  const history = RT.aiLog.map((m) => ({ role: m.me ? ('user' as const) : ('assistant' as const), content: m.text }));
  /* 上下文拼进这一问；气泡仍显示用户原话（或「只带了上下文」） */
  const userPrompt = ctxItems.length
    ? composeAiPrompt(ctxItems, typed, aiPromptLabels())
    : undefined;
  pushAi(true, '我', q, undefined, ctxItems);
  RT.aiCtx = [];
  RT.aiDraft = '';
  RT.aiNoteOpen = false;
  RT.aiNoteKw = '';
  RT.aiNotePicked = [];
  RT.aiNoteAll = [];
  if (input) input.value = '';
  /* 等待态（2026-11-16）：先亮「检索依据…」。这一段最慢二十几秒，
     以前侧栏只有用户那条消息，看着像没点动。 */
  RT.aiStage = 'evidence';
  repaint();

  /* 取证阶段自己带预算（C5）：向量检索 / 笔记检索不归 aiAsk 的超时管，
     服务端不吐字时界面会一直转圈。20 秒一到就掐；后面那次对话共用同一个
     signal，换书时由 setState 掐它。 */
  const ctrl = new AbortController();
  let timedOut = false;
  RT.askAbort = ctrl;
  const timer = window.setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, EVIDENCE_TIMEOUT_MS);

  let evidence: AiEvidence | null = null;
  /* 上一轮问句：时序追问（「后来呢」「结局」）没有主语，检索时靠它把对象补回来。
     取侧栏里最后一条「我」的消息——刚刚推出的这条还没进 aiLog。 */
  const priorAsk = [...RT.aiLog].reverse().find((m) => m.me)?.text ?? '';
  try {
    evidence = mergeEvidence(
      await bookEvidenceOf(q, src.app, book, book.reading.position.chapterTitle, ctrl.signal, priorAsk),
      await sharedEvidenceOf(q, src.app, ctrl.signal),
    );
  } catch (e) {
    /* 取证就失败了：这一问到此为止，别把 controller 留在 RT 里装成「还在跑」 */
    if (RT.askAbort === ctrl) RT.askAbort = null;
    if (!sameBook()) return;
    RT.aiStage = '';
    const why = timedOut
      ? t('notice.ai.evidenceTimeout')
      : t('notice.kb.failed', { message: (e as Error)?.message || t('common.unknownError') });
    pushAi(false, 'AI', why, []);
    repaint();
    return;
  } finally {
    window.clearTimeout(timer);
  }
  if (!sameBook()) return;
  if (!evidence) {
    if (RT.askAbort === ctrl) RT.askAbort = null;
    RT.aiStage = '';
    pushAi(false, 'AI', t('side.ai.book.noHit'), []);
    repaint();
    return;
  }
  /* 依据到手，接下来等模型：阶段字样换一次，让人知道还在动 */
  RT.aiStage = 'model';
  repaint();

  /* 流式（2026-11-16）：本地 14B 答一问 77 秒，这 77 秒侧栏原来是一片空白。
     现在第一个字一到就把等待气泡换成回答气泡，之后只在那一行 DOM 上补字——
     整栏重绘一秒几十次会卡，也会把输入框里的草稿打断。收尾时重绘一次，
     Markdown 与来源都由那一次统一渲染。 */
  const liveBox: { item: (typeof RT.aiLog)[number] | null } = { item: null };
  let flush = 0;
  const paintLive = (): void => {
    flush = 0;
    const item = liveBox.item;
    if (!item) return;
    const el = document.querySelector<HTMLElement>(
      '.bzs-shell.is-side .bzs-aibubble.ai.is-live .txt[data-ai-md]',
    );
    if (!el) return;
    el.textContent = item.text;
    const box = document.querySelector<HTMLElement>('.bzs-shell.is-side .bzs-sbbody');
    if (box) box.scrollTop = box.scrollHeight;
  };
  const onDelta = (piece: string): void => {
    const cur = liveBox.item;
    if (!cur) {
      RT.aiStage = '';
      pushAi(false, `AI · ${settings.ai.model || '模型'}`, piece);
      const fresh = RT.aiLog[RT.aiLog.length - 1] ?? null;
      if (fresh) fresh.live = true;
      liveBox.item = fresh;
      repaint();
      return;
    }
    cur.text += piece;
    if (!flush) flush = window.setTimeout(paintLive, 80);
  };

  try {
    const res = await aiAsk(
      settings,
      {
        task: 'ask',
        text: q,
        title: book.meta.title,
        chapter: book.reading.position.chapterTitle,
        context: evidence.context,
        history,
        userPrompt,
      },
      { signal: ctrl.signal, onDelta },
    );
    /* 答案回来时已经换书：这份答案不属于当前这本，丢掉（C4） */
    if (!sameBook()) return;
    if (flush) {
      window.clearTimeout(flush);
      flush = 0;
    }
    /* 引文校验（2026-11-16）：答案里带引号的句子回**这次真正发出去的依据**
       里核一遍。核不上说明模型改了字或凭记忆编了一句，这时候宁可在气泡下面
       加一行告警，也不要让用户以为那真是书里的话。 */
    const quote = verifyQuotes(res.text, evidence.context);
    const warn = quote.bad ? t('side.ai.quoteWarn', { n: String(quote.bad) }) : undefined;
    const live = liveBox.item;
    if (live) {
      /* 以整条为准：流里拼出来的那段只用于过程显示 */
      live.text = res.text;
      live.live = false;
      live.sources = evidence.sources.length ? evidence.sources : undefined;
      live.warn = warn;
    } else {
      /* 一个字都没流出来（有的服务端不回流）：照旧一次性落一条 */
      pushAi(false, `AI · ${settings.ai.model || '模型'}`, res.text, evidence.sources, undefined, warn);
    }
    /* 落盘：同一条对话里的多轮问答按会话 id 追加（2026-11-16）。
       以前每一问都是一条独立记录，侧栏也就没东西可「读回来」。
       2026-11-17 起来源一起落：切回旧对话，来源行照常可点。 */
    if (!RT.aiChatId) RT.aiChatId = makeAiSessionId();
    void recordAiTurn(src.app, {
      bookId: book.id,
      bookTitle: book.meta.title,
      author: book.meta.author,
      kind: 'book',
      group: RT.aiChatId,
      sessionId: RT.aiChatId,
      ask: q,
      answer: res.text,
      sources: evidence.sources,
    });
  } catch (e) {
    if (!sameBook()) return;
    if (flush) {
      window.clearTimeout(flush);
      flush = 0;
    }
    const why = (e as Error).message || '请求失败';
    const live = liveBox.item;
    const partial = String(live?.text ?? '').trim();
    if (live) {
      /* 已经流出一半：保留收到的那部分，把失败原因接在后面。
         把半条答案抹掉换成一句报错，等于用户白等了半分钟。 */
      live.text = `${live.text}\n\n（${why}）`;
      live.live = false;
    } else {
      pushAi(false, 'AI', why);
    }
    /* 半截也落一条（2026-11-17）：屏幕上留着半条答案，记录里却没有这一轮，
       下次进来就凭空消失。标 truncated，回看时知道它没说完。 */
    if (partial) {
      if (!RT.aiChatId) RT.aiChatId = makeAiSessionId();
      void recordAiTurn(src.app, {
        bookId: book.id,
        bookTitle: book.meta.title,
        author: book.meta.author,
        kind: 'book',
        group: RT.aiChatId,
        sessionId: RT.aiChatId,
        ask: q,
        answer: partial,
        sources: live?.sources,
        truncated: true,
      });
    }
  } finally {
    if (RT.askAbort === ctrl) RT.askAbort = null;
    RT.aiStage = '';
  }
  repaint();
}

/* ─────────── 划词浮框：追问与归档（2026-11-16 改版） ─────────── */

/**
 * 一次只跑一条追问。
 *
 * 这一问已经在账本的轮次里（`pending`），这个变量只负责防重入——
 * 连点两下不该扣两次费。
 */
let aiFollowBusy = false;

/** 发出即清空：这句已经进账本了，留在框里会像没发出去 */
function clearAiInput(): void {
  const box = document.querySelector<HTMLTextAreaElement>('[data-role="aifollow"]');
  if (!box) return;
  box.value = '';
  box.setCssProps({ height: '' });
  const send = box.closest('.bzs-af-ask')?.querySelector<HTMLButtonElement>('.bzs-af-send');
  if (send) send.disabled = true;
}

/**
 * 追问时顺手取几条同书段落。
 *
 * 追问原来只带读者眼前那一段。问「他后来为什么变了」「这个说法和前文矛盾吗」
 * 这类问题，答案往往在别处，模型看不到就只能猜。这里用「划线原文 + 这一问」
 * 当查询，取三块（1200 字封顶）当补充。
 *
 * 任何一步失败都返回空串：追问的主依据是眼前这一段，补不到也不该拦这一问。
 */
async function followEvidenceOf(
  q: string,
  quote: string,
  signal?: AbortSignal,
): Promise<{ context: string; sources: AiSource[] }> {
  const empty = { context: '', sources: [] as AiSource[] };
  const src = getShellSource();
  const book = currentBook();
  if (!src || !book) return empty;
  try {
    const raw = await readPortraitCached(src.app, book.id);
    const embedder = bzEmbedder(src.app);
    /* 只有向量画像有原文块；压缩画像的要点不适合当「同书段落」 */
    if (!raw || raw.plan !== 'vector') return empty;
    if (portraitState(raw, embedder.model) !== 'ready' || !embedder.ai) return empty;
    /* 剧透门同样管到这里（2026-11-16）：追问的补充段落如果不受约束，
       读小说的人从追问里一样能问出后面的事——门只挡正门等于没挡。 */
    const portrait = shellSettings().aiSpoiler
      ? spoilerScope(raw, book.reading?.position?.chapterTitle)?.portrait ?? raw
      : raw;
    /* 划线的原话要带上：只拿「他后来为什么变了」算向量，「他」没有指代对象。
       问题本身先过 expandQuery——「后来呢」「结局」这类短问光靠划线原文
       补不出时态，补上当前章名至少把检索圈在正在读的这一章。 */
    const query = `${quote.slice(0, 120)} ${expandQuery(
      q,
      book.reading?.position?.chapterTitle,
    )}`.trim();
    const vec = await queryVector(embedder, query, signal);
    const picks = retrieveBlocks(portrait, query, vec, { limit: 3 });
    if (!picks.length) return empty;
    return {
      context: blocksEvidence(portrait, picks, FOLLOW_EVIDENCE_LIMIT),
      /* 来源也带回来（2026-11-17）：浮框追问的出处照样能点回书里。
         传 overlap：块开头那一段是上一块结尾的复述，跳转要跳过它。 */
      sources: sourcesOfBlocks(
        portrait.bookId,
        picks.map((p) => ({ chapter: p.block.chapter, index: p.index, text: p.block.text })),
        5,
        portrait.overlap ?? 0,
      ),
    };
  } catch {
    return empty;
  }
}

/**
 * 追问：围绕浮框里那段原文继续问。
 *
 * 两条路：
 *   · 追问面板的第一问（还没有首答）——问题本身就是首问，答案落进正文；
 *   · 已经有首答——按轮次追加，历史里带着首问 + 首答 + 之前几轮。
 *
 * 不带全书依据，也不带侧栏的问答记录——这是「问这一小段」，
 * 与「问整本书」是两条链路。
 */
async function followAi(question: string): Promise<void> {
  const q = String(question ?? '').trim();
  if (!q) return;
  const o = getState().overlay;
  if (!o || o.kind !== 'ai' || o.menu) return;
  const s = shellSettings();
  if (!aiReady(s)) return;
  const text = o.text || RT.sel?.text || '';
  const mode = aiFloatTaskOf(o.mode);
  let markId = o.markId ?? '';
  let key = aiCardKey('ai', mode, text, markId);
  const entry = aiCardGet(key);
  if (aiFollowBusy) return;

  /* 已经答出第一条才谈得上「追问」。失败 / 等待中的首问不算答案：
     解释 / 翻译 / 总结这时不发；追问面板则把这一问当成新的首问。 */
  const answered = !!entry && entry.status === 'done' && !!String(entry.text ?? '').trim();
  const first = mode === 'follow' && !answered;
  if (!first && !answered) return;

  /* 追问这一档的线落在这里（2026-11-16 作者定）：点「追问」本身不划线，
     真有一句话要发出去才留痕，空着点发送什么都不发生（上面已 return）。
     落线的同时收掉正文选区——和点「解释」时一样，蓝底不该一直挂着。
     失败也不撤线：它代表「我问过这段」，正好给人一个位置重试。 */
  if (first && !markId) {
    const keepSel = RT.sel;
    markId = markSelection() || '';
    if (markId) {
      getShellSource()?.clearSelection?.();
      RT.sel = keepSel;
      RT.selMarkId = markId;
      /* 键里带 markId：线一落，这张卡的记账键就换了，后面的轮次都认新的 */
      setState({ overlay: { ...o, markId } });
      key = aiCardKey('ai', mode, text, markId);
    }
  }

  aiFollowBusy = true;
  if (first) aiCardBegin(key, q, clockOf());
  else aiCardFollowBegin(key, q);
  clearAiInput();
  refreshAiFloat();
  const ctrl = new AbortController();
  RT.aiAbort = ctrl;
  /* 流式（2026-11-16）：本地 14B 答一问 77 秒、云端也要几秒，这段空窗里
     浮框只有一个等待动画。第一个字到了就把等待气泡换成文字，之后按 80ms
     节流补字（见 shell/ai-stream：浮框的消息区是整块 innerHTML 换的，
     markdown 渲染又是异步的，所以流式期间不挂 data-ai-md）。 */
  const stream = startAiStream((piece) =>
    first ? aiCardAppend(key, piece) : aiCardFollowAppend(key, q, piece),
  );
  try {
    /* 先补前后文（2026-11-16）：追问要能回答「后来呢」「和前文矛盾吗」，
       只给眼前这一屏，模型只能猜。取不到就空串，不拦这一问。 */
    const evidence = await followEvidenceOf(q, text, ctrl.signal);
    const res = await aiAsk(
      s,
      first
        ? { task: 'follow', text: q, context: text, evidence: evidence.context }
        : {
            task: 'follow',
            text: q,
            context: text,
            evidence: evidence.context,
            /* 首问也要带上：只给答案，模型不知道用户当初问的是什么 */
            history: followHistory(entry!.text, entry!.turns, entry!.ask),
          },
      { signal: ctrl.signal, onDelta: stream.onDelta },
    );
    stream.stop();
    if (first) aiCardDone(key, res.text, evidence.sources);
    else aiCardFollowDone(key, q, res.text, evidence.sources);
    /* 同一张卡的追问按 key 归进同一条会话：先问「解释一下」再追问「那笼子呢」，
       书架里看到的是一段完整对话，而不是两条各缺一半的记录。 */
    const book = liveBooks().find((b) => b.id === (o.bookId || getState().bookId)) ?? currentBook();
    void recordAiTurn(getShellSource()?.app, {
      bookId: book?.id || o.bookId || getState().bookId || '',
      bookTitle: book?.meta.title ?? '',
      author: book?.meta.author,
      kind: mode,
      quote: text,
      group: key,
      markId,
      cfi: RT.sel?.cfiRange,
      ask: q,
      answer: res.text,
      sources: evidence.sources,
    });
  } catch (e) {
    stream.stop();
    const why = (e as Error)?.message || t('common.unknownError');
    /* 已经流出一半：保留收到的那部分，把原因接在后面——抹掉半条答案
       等于用户白等半分钟（与侧栏同一口径）。 */
    const half = stream.text();
    const keep = half.trim()
      ? (a: string) => (first ? aiCardDone(key, a) : aiCardFollowDone(key, q, a))
      : null;
    if (!ctrl.signal.aborted) {
      if (keep) keep(`${half}\n\n（${why}）`);
      else if (first) aiCardFail(key, why);
      else aiCardFollowFail(key, q, why);
    } else if (first && !keep) {
      /* 被掐掉的首问、一个字都没等到：不留一条「已取消」的假对话。
         已经流出字的就不算假对话，保留半截让人接着问。 */
      aiCardDrop(key);
    }
  } finally {
    if (RT.aiAbort === ctrl) RT.aiAbort = null;
    aiFollowBusy = false;
    refreshAiFloat();
  }
}

/**
 * 归档：把浮框里这段对话整理成 Markdown，追加到这本书的阅读笔记。
 *
 * 与旧的「存为笔记」不同——那是卡上一条答案，这里是整场对话：问过什么、
 * 答了什么、追问了几轮都在。失败时 appendToExport 已经报过错误，
 * 这里不翻成「已归档」。
 */
async function archiveAiFloat(): Promise<void> {
  const o = getState().overlay;
  if (!o || o.kind !== 'ai' || o.menu) return;
  const text = o.text || RT.sel?.text || '';
  const mode = aiFloatTaskOf(o.mode);
  const key = aiCardKey('ai', mode, text, o.markId ?? '');
  const entry = aiCardGet(key);
  /* 没有对话 / 已经归档过：按钮这时本来就是灰的，兜一层防连点 */
  if (!entry || entry.archivedAt) return;
  const turns = aiArchiveTurns(mode, entry);
  if (!turns.length) {
    notify(t('notice.ai.logEmpty'), 'info');
    return;
  }
  const app = getShellSource()?.app;
  if (!app) return;
  const book = liveBooks().find((b) => b.id === (o.bookId || getState().bookId)) ?? currentBook();
  /* 同一张卡一个稳定编号：关掉浮框、重启插件之后，从卡键重算还是它，
     归档就认得回文件里那一份，不会把整场对话再写一遍（fb-20261128-qqc-02）。 */
  const chatId = aiLogIdFor(key);
  const block = aiConversationMarkdown({
    bookTitle: book?.meta.title,
    day: dayKey(Date.now()),
    chatId,
    turns,
  });
  if (!block) {
    notify(t('notice.ai.logEmpty'), 'info');
    return;
  }
  const path = await appendToExport(app, book, block, 'notice.ai.archived', chatId);
  if (!path) return;
  aiCardArchiveMark(key, clockOf());
  refreshAiFloat();
}

/* ─────────── 输入与快捷键 ─────────── */

/** 自定义模板输入时局部刷新预览，不重绘整页（否则光标/软键盘会被打断） */
function updateTplPreview(template: string, kind: 'export' | 'copy'): void {
  const box = document.querySelector<HTMLElement>(
    kind === 'export' ? '[data-linktpl-preview]' : '[data-copytpl-preview]',
  );
  if (!box) return;
  box.textContent = renderExportItem(template, previewVars());
}

export function dispatchInput(
  target: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  ev?: Event,
): void {
  /* 中文输入法：拼音还没上屏就把 DOM 重建掉，候选框消失、刚打的字丢了（P1-10）。
     `core/ui/modal.ts` 早就判了 isComposing，壳层这一层一直没判。
     `compositionend` 之后浏览器会再补一次 input，那条会正常走到下面。 */
  if ((ev as InputEvent | undefined)?.isComposing) return;
  const role = target.dataset.role;
  const k = target.dataset.k;
  const value = target.value;
  /**
   * 拖动中（input）只写值、不重绘；松手（change）才收口（P1-09）。
   *
   * 以前拖字号滑块，拖到一半 `<input type=range>` 被整页重建换掉，
   * 拖动会话直接中断，只能一格一格点。
   */
  const dragging = ev?.type === 'input';

  if (role === 'libkw') {
    mutateState((s) => {
      s.libKw = value;
    });
    /* 焦点由 ShelfPanel 的 focusMemo 按 role+k 还回去（含光标位置）；这里再
       调一次 restoreFocus 会把光标推到行尾，在中间插字就跳走。 */
    return;
  }
  if (role === 'notekw') {
    mutateState((s) => {
      s.noteKw = value;
    });
    return;
  }
  if (role === 'aikw') {
    mutateState((s) => {
      s.aiKw = value;
    });
    return;
  }
  if (role === 'libsort') {
    setState({ libSort: value as never });
    return;
  }
  if (role === 'pref' && k) {
    setPref(k, value, { silent: dragging });
    /* 滑块的数值标签就地更新，避免整页重绘时手指还在拖。
       往上找整行再取 `.val`：滑块外面包了一层手势层（shell/range-touch.ts），
       `parentElement` 已经不是放数值的那一格了。 */
    const label = target.closest('.bzs-setrow')?.querySelector('.val');
    if (label) label.textContent = labelFor(k, value);
    // 铜金填充跟着走（纯 CSS 画不出「填充到当前值」）
    const min = Number(target.getAttribute('min') ?? 0);
    const max = Number(target.getAttribute('max') ?? 100);
    const now = Number(value);
    if (Number.isFinite(min) && Number.isFinite(max) && max > min && Number.isFinite(now)) {
      target.style.setProperty('--fill', rangeFill(min, max, now));
    }
    return;
  }
  if (role === 'setting' && k) {
    /* 输入期间（input）一个字节都不落盘：以前每敲一个字就 setSettings，
       移动端软键盘会在同步 IO 的间隙收起，表现成「打一个字就失焦」。
       松手（change）或输入法上屏（compositionend）才收口。
       必须放在所有 setSettings 分支之前——否则双链模板输入框逐字落盘，
       软键盘照样收起、光标照样跳走。 */
    if (dragging) {
      /* 双链模板：输入途中只更新预览（不落盘、不重绘），落盘留到 change。 */
      if (k === 'exportTemplateCustom') updateTplPreview(value, 'export');
      if (k === 'copyTemplateCustom') updateTplPreview(value, 'copy');
      return;
    }
    const src = getShellSource();
    if (!src) return;
    /* 双链模板：两套自定义正文，松手才落盘，避免软键盘逐字收起。 */
    if (k === 'exportTemplateCustom' || k === 'copyTemplateCustom') {
      if (k === 'exportTemplateCustom') {
        if (value === String(shellSettings().exportTemplateCustom ?? '')) return;
        src.setSettings({ exportTemplateCustom: value });
        updateTplPreview(value, 'export');
      } else {
        if (value === String(shellSettings().copyTemplateCustom ?? '')) return;
        src.setSettings({ copyTemplateCustom: value });
        updateTplPreview(value, 'copy');
      }
      return;
    }
    /* AI 组（注册表移植后）：custom 的旧三件套 + 各家按 id 分表的覆盖值。
       切服务商 / 协议会改变这一组显示哪些行，落盘后要重绘。 */
    if (k.startsWith('ai.')) {
      const next = applyAiSettingPath(shellSettings().ai, k, value);
      if (!next) return;
      src.setSettings({ ai: next });
      if (k === 'ai.provider' || k === 'ai.customProtocol') repaint();
      return;
    }
    if (
      k === 'pdfOcr.url' ||
      k === 'pdfOcr.baseUrl' ||
      k === 'pdfOcr.apiKey' ||
      k === 'pdfOcr.model'
    ) {
      const group = 'pdfOcr';
      const field = k.slice(group.length + 1) as 'url' | 'baseUrl' | 'apiKey' | 'model';
      const cur = shellSettings().pdfOcr;
      if (value === String(cur[field] ?? '')) return;
      src.setSettings({ pdfOcr: { ...cur, [field]: value } });
      return;
    }
    if (k.startsWith('ttsLocal.') || k.startsWith('ttsOnline.')) {
      const group = k.startsWith('ttsLocal.') ? 'ttsLocal' : 'ttsOnline';
      const field = k.slice(group.length + 1) as 'url' | 'model' | 'apiKey';
      const cur = shellSettings()[group];
      if (value === String(cur[field] ?? '')) return;
      if (group === 'ttsLocal') src.setSettings({ ttsLocal: { ...cur, [field]: value } });
      else src.setSettings({ ttsOnline: { ...cur, [field]: value } });
      /* 地址或模型变了：音色是跟着它们来的（用户 2026-11-14 指出），
         旧的音色名对新服务/新模型没有意义，退回服务默认让用户重选。 */
      if (field === 'url' || field === 'model') {
        if (group === 'ttsLocal') src.setPrefs({ ttsVoiceLocal: '' });
        else src.setPrefs({ ttsVoiceOnline: '' });
        clearVoiceCache();
      }
      repaint();
    }
    return;
  }
  /* 自由文本的阅读偏好（2026-11-14：本地音色名，服务叫什么就是什么） */
  if (role === 'preftext' && k) {
    if (dragging) return;
    if (k === 'ttsVoiceLocal') getShellSource()?.setPrefs({ ttsVoiceLocal: value.trim() });
    return;
  }
  /* 音色弹窗里的手填：只在服务不提供音色列表时才出现 */
  if (role === 'ttsvoicemanual' && k) {
    if (dragging) return;
    setVoiceOf(k === 'ttsVoiceLocal' ? 'local' : 'online', value.trim());
    return;
  }
  if (role === 'goal') {
    setGoal(Math.max(1, Number(value) || 1), { silent: dragging });
    const label = document.getElementById('bzs-goalval');
    if (label) label.textContent = t('stats.goal.value', { n: value });
    return;
  }
  if (role === 'searchkw') {
    setState({ searchKw: value });
    return;
  }
  /* 输入框的字只留在内存里：任何一次重绘（进度广播、切页签）都不该
     把用户打了一半的问题抹掉。不广播，省得每次按键都重绘。 */
  if (role === 'aiask') {
    RT.aiDraft = value;
    return;
  }
  /* 笔记选择器的搜索词：只留在内存里，重绘后输入框还能回填 */
  if (role === 'ainotesearch') {
    RT.aiNoteKw = value;
    return;
  }
}

export function labelFor(k: string, v: string): string {
  const n = Number(v);
  switch (k) {
    case 'fontSize':
      return `${n}px`;
    case 'lineHeight':
      return n.toFixed(1);
    case 'paragraphSpacing':
      return n > 0 ? `${n.toFixed(1)}em` : t('settings.paragraphSpacing.follow');
    case 'margin':
      return `${n}px`;
    case 'ttsRate':
      return `${n.toFixed(1)}×`;
    default:
      return v;
  }
}

/** 弹层里换笔色的默认值：书摘卡上的「四支笔」用得到 */
export function penCssOf(name: string): string {
  return colorCss(name);
}
