/* global __BZ_DEV__ -- 构建期 define，声明在 types/globals.d.ts；eslint 的 no-undef 读不到 .d.ts */

/* ============================================================
 * bz-reader · 插件主体（src/plugin.ts）
 *
 * 一个工厂而不是一个类：**只有一个包**（完整功能版），能力是否可用由
 * 激活码在运行期决定（`can()` → `entitlement().unlocked`）。没有 base/pro
 * 两个入口——`entry/` 下只有一个 `pro.ts`，`dist/base` 是历史产物。
 * （2026-11-04 修：这里原来写着「基础版与高级版共用这一份逻辑，区别只在
 * 构建时进哪个入口」，双包早在 2026-11-03 就撤了。）
 *
 * 两个承载（2026-11-03 改）：
 *   书架 = **原生侧栏第一页**，内含 书库 / 笔记 / 统计 / 设置；
 *          目录 / 书签 / 划线 / AI 是同一排的后四个页签
 *   阅读 = 中心 ItemView，正文 + 悬浮工具条 + 进度条
 * 书架不再占一个中心 tab，也不再另开一个手机全屏弹窗——桌面与移动端
 * 都走 Obsidian 自己的侧栏（移动端就是那个抽屉），一套壳子两处复用。
 *
 * 快捷键：键盘上能做的动作全部注册成命令，用户可以去 Obsidian 的
 * 「快捷键」里改键；壳层设置页只负责把它们读出来显示、点一下跳过去。
 * ============================================================ */
import { Plugin, TFile, type WorkspaceLeaf } from 'obsidian';
import { hostLanguageCode, resolveLocale, setLocale, t } from './i18n';
import { syncClipBookEntry } from './data/clip-book-entry';
import { COMMANDS } from './plugin-commands';
import { setApp } from './core/app';
import { setPluginRelDir, dataDirOf, dataRootOf, rootOfDataDir, rootSubdir, remapPathByMoves, debugLogPath, debugOpenPath, normalizeDataDir, setDataDir, DEFAULT_DATA_DIR, DEFAULT_ROOT, LEGACY_EXPORT_DIR, LEGACY_IMPORT_DIR, LEGACY_KB_DIR, LEGACY_OFFLINE_DIR, PLUGIN_ID } from './core/plugin-path';
import { debugEnabled, flushDebugLog, installDebugHook, startDebugLog, stopDebugLog } from './data/debug-log';
import { isMobileEnv, isMobileShell } from './core/mobile';
import { closeAllModals } from './core/ui/modal';
import { notify } from './core/notice';
import { BookRepo, BASE_FORMATS, PRO_FORMATS, formatOf, planRelocations, scanVault } from './data/book-repo';
import { backfillFingerprints, fillBookMetas, readFingerprint, needsFingerprintRecheck, upgradeFingerprints } from './data/book-scan';
import { registerShelfFileMenu } from './ui/shelf-file-menu';
import { ReaderStore, verifyCopiedJson } from './data/store';
import { recoverLiveSessions } from './data/live-session';
import { backupFileName, buildBackup, parseBackup, replaceWithBackup } from './data/backup';
import { pickJsonFile } from './core/file-pick';
import { copyTree, dirHasFiles, findDataDirs, removeTree } from './data/migrate';
import { remapCoverPathsAfterMove } from './data/cover-name';
import { planMove } from './core/move-plan';
import { collectDataDirCandidates, pickDataDir } from './core/data-dir-pick';
import { normalizePrefs, pickPrefs, type ReaderPrefs } from './data/prefs';
import {
  freezeBookTypography,
  normalizeTypographyPatch,
  typographySlot,
  type BookTypography,
} from './data/book-layout';
import { normalizeSettings, exportDirOf, importDirOf, type ReaderSettings } from './data/settings';
import type { BookFormat, ReaderBook } from './data/schema';
import { makeBook } from './engine/foliate';
import type { FoliateBook } from './types/foliate';
import { ReaderView, VIEW_TYPE_READER, type ReaderHostApi } from './view/reader-view';
import { ReaderSurface } from './integration/surface';
import { SideView, VIEW_TYPE_TOC, type SideTab } from './view/side-view';
import { pickActiveReader } from './view/active-reader';
import { isDeferredViewOf } from './view/leaf-reuse';
import { setShelfSource, setShelfProActions, notifyShelf } from './view/shelf-state';
import { mountImport } from './ui/import-panel';
import { releaseCovers } from './data/cover';
import { activateLicense as applyLicense, can, clearLicense, clearRevokedMark, entitlement, noteRevoked, recordActivity, revalidateLicense, setEntBackend, setLatestVersion, setPluginVersion, setProBuild, unlockModeFor } from './data/entitlement';
import { refreshRevoked, revokedLastFailure, setRevokedBackend } from './data/revoked';
import { BUDGET_MS, probeSources } from './data/remote-source';
import { applyEinkMode, einkActive } from './shell/eink';
import { refreshPatrons } from './data/patrons';
import { currentAnnouncement, refreshBzrData } from './data/bzr-data';
import { forceBaseTier, initDevTier } from './core/dev-tier';
import { normalizePluginData, type PluginDataFile } from './data/plugin-data';
import { PROTOCOL, parseProtocolParams, type LinkTarget } from './data/deeplink';
import { installBlobSrcdocPatches, uninstallBlobSrcdocPatches } from './engine/blob-srcdoc';
import { disposeCrossSearchStage, searchAcrossBooks } from './engine/cross-search';
import { openCrossSearch } from './ui/cross-search-panel';
import { openSemanticSearch as openSemanticPanel } from './ui/semantic-panel';
import { installAiMarkdown, uninstallAiMarkdown } from './shell/ai-md';
import { loadAiLog } from './data/ai-log';

/* 壳层 */
import { StudyView, VIEW_TYPE_STUDY } from './shell/study-view';
import { OverlayLayer } from './shell/overlay';
import { attachAiContext, dispatchAction, requireCap, stopMarketWatch } from './shell/actions';
import { closeBookMenuPanel } from './shell/book-menu-panel';
import { findCollapsibleAncestor } from './shell/drawer-collapse';
import { clampDailyGoal } from './shell/checkin';
import {
  DEFAULT_SHELL_STATE,
  getState,
  hydrateLibrary,
  isStudyTab,
  loadShellState,
  notify as notifyShell,
  overlayRenderKey,
  setState,
  subscribe,
  type ShellState,
  type StudyPage,
} from './shell/state';
import { BzReaderSettingTab } from './shell/settings-tab';
import { createBookAi, type BookAiApi } from './data/book-ai';
import { findReviewApi, reviewEmbedReady } from './data/review-bridge';
import { setShellSource, shellPrefs } from './shell/source';
import { RT } from './shell/runtime';
import { resetBodySearch } from './shell/search-run';
import { jumpKey, pickChapterHit, type TextHit } from './shell/text-search';
import { portraitBuilder } from './data/portrait-build';
import { hrefCandidates, interceptableClick, wrapOpenLinkText } from './shell/link-postprocessor';
import { CHANGELOG_RELEASES, pickReleaseFor, planChangelog, releaseEntryCount } from './shell/changelog';
import { openChangelogNote } from './shell/changelog-note';
import { openAnnouncementDialog } from './shell/announcement-dialog';
import { ensureLatestVersion } from './data/plugin-update';

export interface PluginConfig {
  /** 高级版构建为 true。基础版为 false，且高级模块根本不在包里。 */
  pro: boolean;
}

/**
 * 把 leaf 挪到所在侧栏的第一格。
 *
 * Obsidian 没有公开的重排 API——新 leaf 一律追加到左栏底部，于是「打开书
 * 就切目录」会变成「目录在文件树、搜索、书签下面，得往下滑才看得见」。
 * 这里用内部的 removeChild / insertChild，两个方法都在运行时存在但不在
 * d.ts 里；**整个函数包在 try 里**：内部一变就放弃置顶，绝不能让
 * 「打开目录」这件事本身失败。
 */
function moveLeafToTop(leaf: WorkspaceLeaf): void {
  try {
    const parent = leaf.parent as unknown as {
      children?: WorkspaceLeaf[];
      removeChild?: (l: WorkspaceLeaf, resize?: boolean) => void;
      insertChild?: (i: number, l: WorkspaceLeaf, resize?: boolean) => void;
    } | null;
    if (!parent) return;
    if (typeof parent.removeChild !== 'function' || typeof parent.insertChild !== 'function') return;
    if (parent.children && parent.children[0] === leaf) return; // 已经在最上面
    parent.removeChild(leaf, false);
    parent.insertChild(0, leaf, false);
  } catch {
    /* 内部 API 变了就维持原顺序：位置是锦上添花，开不了侧栏才是 bug */
  }
}

export function createPlugin(cfg: PluginConfig) {
  return class BzReaderPlugin extends Plugin implements ReaderHostApi {
    store!: ReaderStore;
    repo!: BookRepo;
    /** BSP v1：把读书状态推给 bz home 的灵动岛；没装 bz home 时也能构造，只是连不上 */
    surface: ReaderSurface | null = null;
    /**
     * 给 bz 的书籍出口（ADR 对侧：data/bz-bridge.ts 是 bz 借给我们）。
     *
     * 自动识别（2026-11-07 起没有开关）：授权在、bz 的检索门面在，就返回内容。
     * 第二大脑据此显示书籍统计、在提问时把书的块并进依据；缺一样就是空实现，
     * bz 那边看到的是「没有书」，与没装这个插件表现一致。
     */
    bookAi!: BookAiApi;
    /**
     * 插件配置（`data.json`）。设置、授权、数据目录指针都在这里。
     *
     * 内存里始终有一份完整对象：`entitlement()` 是同步的，等不了 await；
     * 真正的落盘走 `persistCfg()` 防抖，卸载时 `flushCfg()` 强制写。
     */
    private cfg: PluginDataFile = normalizePluginData(null);
    private cfgTimer: number | null = null;
    /**
     * 启动时 data.json 本来就不存在 = 真新装。
     *
     * 只有「文件不存在」算新装；文件在、只是没有更新日志记录，是**老库**
     * （这个功能上线之前就在用），要当作升级弹一次。两者在 planChangelog
     * 里走向不同分支，所以必须在 onload 读盘的那一刻记下来。
     */
    private freshInstall = false;
    /** 更新日志的判定与弹窗只放一个进来（进书库可能同时触发两处） */
    private changelogBusy = false;
    /** 正在打开的书的 id：双击书卡 / 连点结果时防重复开（P1-14） */
    private opening = new Set<string>();
    /** 已进入卸载：重试之类的延时任务醒来后据此止损 */
    private closed = false;
    private overlay: OverlayLayer | null = null;
    private offShell: (() => void) | null = null;
    /** Review 读正文用的 EPUB 实例缓存（最多两本，最近用的那本不会被挤掉） */
    private reviewBooks = new Map<string, Promise<FoliateBook | null>>();

    /**
     * 给 bz Review 用的反向门面（2026-11-20）：让 Review 的「打开复习」命令
     * 借道 Reader 的复习页签，而不是再开一张带左侧栏的原生页。
     *
     * 与 Review 暴露给 Reader 的 reviewApi 对称：挂在插件实例上，Review 用
     * `app.plugins.plugins['bz-reader'].readerApi` 探测，拿不到就按「老版本
     * Reader」回退到自己的原生页，不会抛错。判定与 Reader 自己画复习页签用
     * 的是同一套（embedReview 开关 + reviewEmbedReady），不会出现「页签没开
     * 却让命令跳过去」的自相矛盾。
     */
    readonly readerApi = {
      /** Reader 是否把复习设成了书架内嵌页（且 Review 支持嵌入） */
      reviewEmbedded: (): boolean =>
        this.cfg.settings.embedReview === true && reviewEmbedReady(findReviewApi(this.app)),
      /** 亮出 Reader 书架并切到复习页签（命令借道时用） */
      openReviewTab: (): void => this.openStudy('review'),
      /**
       * 契约 v6（2026-11-21）：复习的一切逻辑搬到 Review 后，Reader 只剩
       * 两个「内容供货」接口。这里只列事实——有哪些书、每本书有哪些划线、
       * 章节目录长什么样；要不要复习、怎么挑、出几道，全由 Review 决定。
       *
       * 不带 bookId：书清单（书库里有、没归档的书 + 划线条数）。
       * 带 bookId：那本书的划线 + 章节目录（划线的章节归属以 Reader 记的为准）。
       */
      reviewCatalog: async (bookId?: string) => {
        const id = String(bookId ?? '').trim();
        if (!id) {
          return {
            books: this.repo.all()
              .filter((b) => !b.archivedAt)
              .map((b) => ({
                id: b.id,
                title: b.meta.title || '',
                author: b.meta.author || '',
                markCount: (b.notes?.highlights ?? []).length,
              })),
          };
        }
        const book = this.repo.byId(id);
        if (!book) return { books: [] };
        return {
          books: [],
          book: {
            id: book.id,
            title: book.meta.title || '',
            author: book.meta.author || '',
            marks: (book.notes?.highlights ?? []).map((h) => ({
              id: h.id,
              chapterIndex: Number.isFinite(h.chapterIndex) ? Number(h.chapterIndex) : 0,
              chapterTitle: String(h.chapterTitle || ''),
              text: String(h.text || ''),
              comment: String(h.comment || ''),
            })),
            chapters: await this.reviewChaptersOf(book),
          },
        };
      },
      /**
       * 读某一章正文（0 起的 section 下标）。读到空串 = 书打不开 / 章节不存在，
       * Review 那边会按「这一章读不到」处理，不在这里抛错。
       */
      reviewChapterText: async (bookId: string, index: number): Promise<string> => {
        const book = this.repo.byId(String(bookId ?? '').trim());
        if (!book) return '';
        const fb = await this.reviewFoliateOf(book);
        const sec = fb?.sections?.[Math.round(Number(index))];
        if (!sec?.createDocument) return '';
        try {
          const doc = await sec.createDocument();
          const text = String(doc?.body?.textContent ?? '')
            .replace(/\r/g, '')
            .replace(/\n{3,}/g, '\n\n')
            .trim();
          sec.unload?.();
          return text;
        } catch {
          return '';
        }
      },
    };

    /* ───────────── Review 供货：EPUB 解析 ───────────── */

    /** 解析一本书的 EPUB；同一本书复用实例（Review 会连读多章，反复解压很贵） */
    private reviewFoliateOf(book: ReaderBook): Promise<FoliateBook | null> {
      const hit = this.reviewBooks.get(book.id);
      if (hit) {
        /* 命中挪到队尾：两本上限按「最近用过」淘汰，正在读的这本不能被挤掉 */
        this.reviewBooks.delete(book.id);
        this.reviewBooks.set(book.id, hit);
        return hit;
      }
      const p = (async (): Promise<FoliateBook | null> => {
        const path = book.fileRef?.vaultPath;
        if (!path) return null;
        try {
          const buf = await this.app.vault.adapter.readBinary(path);
          const name = path.split('/').pop() || 'book.epub';
          return await makeBook(new File([buf], name));
        } catch {
          return null;
        }
      })();
      this.reviewBooks.set(book.id, p);
      /* 打不开的书不留在缓存里：下次可能文件已经补回来 */
      void p.then((fb) => {
        if (!fb && this.reviewBooks.get(book.id) === p) this.reviewBooks.delete(book.id);
      });
      while (this.reviewBooks.size > 2) {
        /* 取最早那本；Array.from 保证推断是 string[]，[0] 是 string | undefined */
        const oldest = Array.from(this.reviewBooks.keys())[0];
        if (oldest === undefined) break;
        this.reviewBooks.delete(oldest);
      }
      return p;
    }

    /** 章节目录：section 顺序为准，标题从目录反查（与阅读时左栏用的是同一套口径） */
    private async reviewChaptersOf(book: ReaderBook): Promise<Array<{ index: number; title: string }>> {
      const fb = await this.reviewFoliateOf(book);
      if (!fb) return [];
      const sections = fb.sections ?? [];
      const toc = fb.toc ?? [];
      const byIndex = new Map<number, string>();
      const walk = (items: typeof toc): void => {
        for (const it of items) {
          const href = String(it.href || '');
          let index = -1;
          try {
            const r = fb.resolveHref?.(href);
            if (r && Number.isFinite(r.index)) index = r.index;
          } catch {
            index = -1;
          }
          if (index >= 0 && !byIndex.has(index) && String(it.label || '').trim()) {
            byIndex.set(index, String(it.label).trim());
          }
          if (it.subitems?.length) walk(it.subitems);
        }
      };
      walk(toc);
      return sections.map((_, i) => ({ index: i, title: byIndex.get(i) || `第 ${i + 1} 章` }));
    }

    private formats(): BookFormat[] {
      // 入口平权：导入列表始终列出全部格式。打开未解锁的 mobi / azw3 时
      // openBook 会弹高级版对照页，而不是让那本书在库里根本不出现。
      return PRO_FORMATS;
    }

    /**
     * 测试库专用：真正退回基础版（2026-11-12 修）。
     *
     * 以前只压界面判定、把码留在 data.json 里，于是重新填高级版码也永远
     * 停在基础版——覆盖没人解。现在清掉激活码本身：基础版就是基础版，
     * 设置页 / 解锁层重新输入合法码立刻回到高级版。没有「切高级版」命令，
     * 开发构建里不留绕过付费的入口。发布构建没有这个命令。
     */
    private devForceBase(): void {
      const dropped = forceBaseTier();
      notify(t(dropped ? 'notice.dev.tier.free' : 'notice.dev.tier.already'));
      /* 清码是立刻生效的（内存 cache 已改），但落盘走防抖；这里直接写一次，
         免得刚切完就重载插件、码又从上一次存档里冒出来。 */
      if (dropped) void this.flushCfg();
      notifyShell();
    }

    /**
     * 外部接入口：把一段字挂到侧栏「AI 全书问答」的输入条上。
     *
     * 工具条 / 别的脚本调它即可，不必知道 chip 与输入条长什么样。
     * 侧栏不在 AI 页签时会自动切过去。
     */
    attachAiContext(kind: 'quote' | 'body' | 'note', text: string, meta?: string): void {
      attachAiContext(kind, text, meta);
    }

    /**
     * 跑一条已注册的命令（注册表见 plugin-commands.ts）。
     *
     * 阅读器类命令先要有一个活动阅读视图；没有就提示「先打开一本书」，
     * 而不是静默什么都不做——命令面板里点了没反应是最难排查的一种。
     */
    runCommandById(id: string): void {
      const cmd = COMMANDS.find((c) => c.id === id);
      if (!cmd) return;
      if (cmd.reader) {
        const view = this.activeReader();
        if (!view) {
          notify(t('notice.needBook'), 'info');
          return;
        }
        view.runCommand(cmd.reader);
        return;
      }
      switch (id) {
        case 'open':
          this.openStudy();
          break;
        case 'continue':
          void this.continueReading();
          break;
        case 'import':
          this.openImportPanel();
          break;
        case 'notes':
          this.openStudy('notes');
          break;
        case 'stats':
          this.openStudy('stats');
          break;
        case 'prefs':
          this.openStudy('settings');
          break;
        case 'search':
          this.openSearch();
          break;
        /* 按意思搜全库（2026-11-10）：命令面板入口，不是阅读动作 */
        case 'semantic':
          this.openSemanticSearchPanel();
          break;
        case 'sidebar':
          this.openTocSidebar('toc');
          break;
        default:
          break;
      }
    }

    async onload(): Promise<void> {
      setApp(this.app);
      setPluginRelDir(this.manifest.dir);
      /* AI 正文的 Markdown 渲染器（2026-11-11）：握住 app 与组件，渲染出来的
         链接、图片才能跟着插件一起释放。必须在任何一处 AI 输出之前装好。 */
      installAiMarkdown(this.app, this);

      /* 配置先读：设置、授权、数据目录全在 data.json 里，而且 store 要知道
         数据目录在哪才能 load()。顺序反了就会「设置读到了、书架是空的」。
         读盘结果先留一份原始值：`null` 才是真新装（更新日志据此只记账不弹）。 */
      const raw: unknown = await this.loadData().catch(() => null);
      this.freshInstall = raw === null;
      this.cfg = normalizePluginData(raw);
      /* 界面语言紧跟配置定：手动偏好优先，没选过就跟随宿主。
         必须赶在 addCommand 之前——命令名在注册那一刻求值，晚了就永远是
         上一个语言。getLanguage() 拿不到时 resolveLocale 退回中文，不报错。 */
      setLocale(resolveLocale(this.cfg.settings.language, hostLanguageCode()));
      setEntBackend({
        read: () => this.cfg.entitlement,
        write: (raw) => {
          this.cfg.entitlement = raw;
          this.persistCfg();
        },
      });
      /* 停用标记也落正式数据：只清 localStorage 不该让「已判死」消失 */
      setRevokedBackend({
        read: () => this.cfg.revoked,
        write: (raw) => {
          this.cfg.revoked = raw;
          this.persistCfg();
        },
      });
      /* 仅开发构建（测试库）：退回基础版。发布包里整块被摇掉，dev-tier 不进包。 */
      if (__BZ_DEV__) {
        initDevTier({ dropLicense: clearLicense });
      }
      setDataDir(this.cfg.dataDir);
      /* 指针可能是空的（清过缓存 / 只拷了书没带 .obsidian）：扫一遍库根找回来，
         否则下面 load() 会另建一份空库，用户以为书全丢了。 */
      await this.resolveDataDir();

      /* 调试日志：先装 vendor 用的全局钩子（首次开书前就位），再按配置起停。
         默认关；关着时 debugEvent 自己就是空操作，钩子常驻没有代价。 */
      installDebugHook();
      this.applyDebugLog();

      /* 移动端保命补丁：宿主 CSP 挡 blob 帧，章节必须以 srcdoc 落地。
         必须早于任何一次开书（拦 URL.createObjectURL 与 iframe.src）。 */
      installBlobSrcdocPatches();
      // 构建期能力 + 插件版本（试用码按它判版本）+ 记一次活跃日
      setProBuild(cfg.pro);
      setPluginVersion(String(this.manifest?.version || ''));
      recordActivity();
      /* 启动即真验一次码：同步判定只能拆 payload，验签得在这里做。
         必须 await：`can()` 在首帧就会被问，而 `verify: pending` 一律不放行——
         不等它，付费用户会先看到一帧「未解锁」再闪回来。等完再往下，
         首帧就是正确状态。
         只对「码本身是假的」清码；过期保留、环境异常也不放行（见 revalidateLicense）。 */
      try {
        /* 环境抖动不该让付费用户整场会话掉档（1.0.0 修）：
           WebCrypto 偶发抛错 / 系统刚唤醒时 crypto.subtle 还没就绪，验签会
           报 env-error。以前一次失败就定死到下次启动，用户开着 App 突然变
           基础版，还查不出原因。这里退避重试三次——判定口径一点没放宽
           （失败仍然不放行），只是不让「一次抖动」等于「这次会话废了」。 */
        let r = await revalidateLicense();
        for (let i = 0; i < 3 && r.reason === 'env-error'; i += 1) {
          await new Promise((done) => window.setTimeout(done, [800, 2400, 6000][i] ?? 6000));
          if (this.closed) return;
          r = await revalidateLicense();
        }
        /* 首帧在 await 之后才画，不需要为 changed 补重绘。但环境异常要明说：
           验签跑不了时这一版按「未激活」处理，付费用户只看到「未激活」会
           以为码失效了。 */
        if (r.reason === 'env-error') notify(t('notice.license.checkFailed'), 'error');
      } catch (e) {
        /* 读存储 / 验签链上任何一步抛，都不能把 onload 带崩：插件起不来，
           书写不了。降级成「校验异常」，用户至少能进界面看到提示。 */
        console.warn('[bz-reader] license revalidate failed on startup:', e);
        notify(t('notice.license.checkFailed'), 'error');
      }
      /* 停用名单（2026-11-22）：每次打开 Obsidian 后台拉一次，命中就把
         高级功能关掉。**不 await**——两个源都挂时最多等 4 秒，不能拖慢启动
         首帧。已经命中过的用户首帧就是基础版（`entitlement()` 同步读本地
         标记），不会出现「先给用几秒再收回」。
         拉不到 = 放行：离线用户不该被这道门卡住，见 data/revoked 文件头。 */
      this.watchRevoked();
      /* 检查更新（2026-11-22）：默认自动查，24 小时最多一次，有新版弹一次。
         不 await——网络慢时不能拖住首帧。 */
      void this.checkUpdateInBackground();
      /* 三源探活（2026-11-29）：GitHub / 反代 / 码云各打一次，结果缓存
         十分钟，后面的取数先跳过不通的那条。不 await。 */
      void probeSources();
      /* 支持者与在线配置（2026-11-29）：**只有成功拉到才缓存 24 小时**，
         失败不写时间戳，所以上次没拉到的用户下次启动会自动再试。不 await。 */
      void refreshPatrons();
      void refreshBzrData();
      /* 试用到期提醒（2026-11-22）：剩 1 天时提一次，按到期时间记账，
         换一枚新试用码会重新提示。没解锁（过期 / 版本不符）不提示——
         那时设置页的状态行已经把话说清楚了。 */
      this.warnTrialRemaining();
      loadShellState();

      this.store = new ReaderStore(this.app);
      await this.store.load();
      /* 强杀恢复（2026-12-08）：上次没走完关书流程的会话草稿，这里补成正式
         会话。正常关书时草稿已经在 settle() 里清掉、这里什么都不做。 */
      {
        const recovered = recoverLiveSessions(this.store.get());
        if (recovered.restored > 0 || recovered.cleaned > 0) this.store.touch();
      }
      this.repo = new BookRepo(this.store.get().books);
      /* BSP v1：先连上 bz home（如果它在），再开视图；连不上就安静等着。
         上岛偏好存在 reader 自己的 settings.island，宿主只渲染不落盘。 */
      this.surface = new ReaderSurface(this.app, this.store, this.manifest.version, {
        read: () => this.cfg.settings.island,
        write: (patch) => {
          this.cfg.settings.island = { ...this.cfg.settings.island, ...patch };
          this.persistCfg();
        },
      });
      this.surface.start();
      /* 书架「对话」页的真实记录（2026-11-16）：读 <数据目录>/ai-sessions.json，
         灌进 data/ai-session 的内存列表。文件不存在 / 读坏都降级成空列表，
         不能让一份聊天记录把书架带崩——它只是回看用的附加数据。 */
      await loadAiLog(this.app);
      /* 剪藏本（2026-11-13）：设置开关决定书架里那本固定入口在不在。
         开过又关掉的，记录只是归档，进度与每章时长都还在。 */
      this.syncClipBookEntry();
      this.bookAi = createBookAi({ app: this.app });
      /* 老版本把 AI 配置和激活码写进业务 JSON；搬到 data.json 之后把残留清掉，
         否则用户把 bz-reader.json 发给别人时会顺手把自己的 Key 也发出去。 */
      this.adoptLegacySettings();
      /* 老版本把收藏 / 分组 / 目标存在 localStorage；搬进业务数据一次 */
      this.adoptLegacyLibrary();
      /* 旧布局归并（2026-12-14）：默认根只清数据目录里的残留；
         自定义根还要把散在 `bz-reader/notes|books|kb|offline` 的内容收进来。 */
      await this.syncRootLayout().catch(() => undefined);

      this.registerView(VIEW_TYPE_READER, (leaf) => new ReaderView(leaf, this));
      this.registerView(VIEW_TYPE_TOC, (leaf) => new SideView(leaf));
      this.registerView(VIEW_TYPE_STUDY, (leaf) => new StudyView(leaf));

      /* 让 vault 里的书文件能被阅读视图打开：否则 `[[书.epub]]` 点下去
         Obsidian 只会说「无法打开此文件」。被别的插件（或 Obsidian 自己的
         .txt）占走的格式会抛错，跳过即可——那个格式在阅读视图里仍由下面的
         post-processor 接管，只是 Live Preview 里点不到。 */
      this.registerBookFileExtensions();

      this.injectShellSource();

      // 弹层层：全局一个，挂 body，跟着壳层状态重画
      this.overlay = new OverlayLayer((act, el, opts) => {
        dispatchAction(act, el, { repaint: () => notifyShell() }, opts);
      });
      this.offShell = this.registerShellSync();

      // 侧栏书库注入（移动端的全屏书架弹窗仍走这一套）
      setShelfSource({
        app: this.app,
        repo: this.repo,
        store: this.store,
        openBook: (book, cfi, query) => void this.openBook(book, cfi, query),
        openImport: () => this.openImportPanel(),
        syncVault: () => void this.syncShelf(),
      });
      setShelfProActions({
        openStats: () => {
          /* 统计页只有一套了（书架的 stats 子页）：原来那个二级弹窗是独立 DOM，
             和统计页各算各的。收编之后，未解锁的人进去看到的就是基础版锁态，
             锁态上的「高级版」按钮照样能打开解锁层。 */
          this.openStudy('stats');
        },
        openCrossSearch: () => {
          if (__BZ_READER_PRO__ && can('crossSearch')) {
            openCrossSearch({
              app: this.app,
              store: this.store,
              books: this.repo.all().filter((b) => !(b.fileRef as { fileMissing?: boolean }).fileMissing),
              onJump: (book, cfi, query) => void this.openBook(book, cfi, query),
            });
          } else {
            setState({ overlay: { kind: 'unlock', mode: 'crossSearch' } });
          }
        },
      });

      /* 不注册 Obsidian 原生设置页：设置只有一处——书架 · 设置。
         两处能改同一个值就会「在这边改了、那边还显示旧的」。 */

      /* 位置链接：笔记里的 obsidian://bz-reader?book=…&cfi=… 从这里落回原文 */
      this.registerObsidianProtocolHandler(PROTOCOL, (params) => {
        void this.openFromTarget(parseProtocolParams(params));
      });

      /* 双链：`[[书.epub#bzr-cfi=…|划线文字]]` 的子路径 Obsidian 不认，
         点下去只会打开书、落到上次的位置；更糟的是它会把 .epub 打开在
         当前 leaf 上，笔记被换走就回不来了。

         三层保险，哪一层先到都算数（500ms 内只认第一次）：
           1. window 捕获 —— 最早，先于 Obsidian 自己挂在 document 上的处理；
           2. document 捕获（click + pointerdown）—— 有些视图里 click 不触发；
           3. markdown post-processor —— 阅读视图里最贴链接本身的一层。 */
      let lastHit = 0;
      let diagnosed = false;
      const takeOver = (target: LinkTarget, e: Event): void => {
        const now = Date.now();
        if (now - lastHit < 500) return;
        lastHit = now;
        e.preventDefault();
        e.stopImmediatePropagation();
        void this.openFromTarget(target);
      };
      const onLinkClick = (e: MouseEvent | PointerEvent): void => {
        const target = interceptableClick(e.target as Element | null, (p) => this.repo.byPath(p));
        if (!target) {
          /* 诊断：点的是书文件的双链却没认出来——把真实 href 显示一次。
             各版本对 data-href 的写法有过出入，格式猜错时靠这条定位。 */
          const link = (e.target as Element | null)?.closest?.('[data-href], a[href]') ?? null;
          const href = link ? (hrefCandidates(link)[0] ?? '') : '';
          if (!diagnosed && /\.(epub|mobi|azw3|fb2|cbz)(#|%23)/i.test(href)) {
            diagnosed = true;
            notify(t('notice.debug.link', { type: e.type, href: href.slice(0, 90) }), 'info');
          }
          return;
        }
        takeOver(target, e);
      };
      this.registerDomEvent(window, 'click', onLinkClick, true);
      this.registerDomEvent(document, 'pointerdown', onLinkClick, true);
      this.registerDomEvent(document, 'click', onLinkClick, true);
      this.registerMarkdownPostProcessor((el) => {
        el.querySelectorAll('a').forEach((link) => {
          const target = interceptableClick(link, (p) => this.repo.byPath(p));
          if (!target) return;
          /* post-processor 会对同一块反复跑，绑过就别再绑 */
          if (link.getAttribute('data-bzr-bound') === target.bookId) return;
          link.setAttribute('data-bzr-bound', target.bookId);
          link.addEventListener('click', (e) => takeOver(target, e), true);
        });
      });

      /* 编辑模式（Live Preview）的链接是 CM6 的 `<span class="cm-underline">`：
         既没有 `<a>` 也没有 `data-href`，上面三层 DOM 捕获全都抓不到——这就是
         「阅读模式正常、编辑模式却把书打开、还换走了当前笔记」的原因。

         Obsidian 点击链接时统一走 `workspace.openLinkText`，参数里是完整
         linktext（含 `#bzr-cfi=…`）。包一层：是自家双链就接管，不是就原样
         交回去。阅读模式的 `<a>` 点击最终也走这里，顺带成了第四层保险。 */
      const ws = this.app.workspace;
      /* 存原始方法引用只为 onunload 时原样还回去，不调用它——绑定 this 反而
         会在还回去之后留下一个绑死的副本。 */
      // eslint-disable-next-line @typescript-eslint/unbound-method -- 只用于还原，不调用
      const originalOpenLinkText = ws.openLinkText;
      ws.openLinkText = wrapOpenLinkText(originalOpenLinkText.bind(ws), {
        bookByPath: (p) => this.repo.byPath(p),
        openTarget: (t) => void this.openFromTarget(t),
      });
      this.register(() => {
        ws.openLinkText = originalOpenLinkText;
      });

      this.addRibbonIcon('library', t('ribbon.shelf'), () => this.openStudy());

      /* 原生设置页只留一个门牌（shell/settings-tab.ts）：用户在「设置 → 第三方插件」
         里也能找到本插件。真正的设置全在书架设置页，这层不重复一份。 */
      this.addSettingTab(new BzReaderSettingTab(this.app, this));

      /* ── 命令 ──
       * 键盘上能做的动作这里都注册一份：用户在 Obsidian 的「快捷键」里
       * 改成自己顺手的键，壳层设置页只负责把绑定读回来显示（点一下跳过去改）。
       * 注册表在 plugin-commands.ts：id 是稳定契约，名字走 t() 随语言变。
       * 手机上不提供的（见 mobileDisabled）干脆不注册：留着也会在命令面板
       * 里露一条点了没反应的条目。判据用手机形态：桌面 force-mobile 验收时
       * 命令面板也要和真机一致。 */
      const phone = isMobileShell();
      for (const cmd of COMMANDS) {
        if (phone && cmd.mobileDisabled) continue;
        this.addCommand({
          id: cmd.id,
          name: t(cmd.key),
          callback: () => this.runCommandById(cmd.id),
        });
      }
      /* 测试库专用：只留「切换为基础版」一条（只有开发构建有，见 esbuild 的
         __BZ_DEV__）。没有「切高级版」命令：开发构建也不该留绕过付费的入口；
         要回高级版就重新填一枚真码，激活入口本来就通。 */
      if (__BZ_DEV__) {
        this.addCommand({
          id: 'bzr-dev-tier-free',
          name: '开发：切换为基础版',
          callback: () => this.devForceBase(),
        });
      }

      /* 两个 tab 各开一本书时，切 tab 目录要跟着换：阅读视图不会自己重发
         relocate，这里在 leaf 激活时让它把目录快照重放一遍。 */
      this.registerEvent(
        this.app.workspace.on('active-leaf-change', (leaf) => {
          const view = leaf?.view;
          if (view instanceof ReaderView) view.activate();
        }),
      );

      /* 书文件改名/移动/删除：书架跟着变，不用等用户点开才报错。
         rename 事件直接给新旧路径，比事后「同大小猜」可靠得多。 */
      this.registerEvent(
        this.app.vault.on('rename', (file, oldPath) => {
          const book = this.repo.byPath(oldPath);
          if (!book) return;
          this.repo.relocate(book, file.path);
          this.store.touch();
          notifyShelf();
          notifyShell();
        }),
      );
      this.registerEvent(
        this.app.vault.on('delete', (file) => {
          const book = this.repo.byPath(file.path);
          if (!book) return;
          /* 剪藏本是虚拟书：文件系统事件与它无关（路径为空串） */
          if (book.meta.clipBook) return;
          book.fileRef.fileMissing = true;
          book.updatedAt = Date.now();
          this.store.touch();
          notifyShelf();
          notifyShell();
        }),
      );
      /* 新建文件先不自动收录（改了用户的书架构成会吓人）；导入页负责登记 */

      /* 文件浏览器右键：库里的书直接加入 / 移除书架，不用先开导入页。
         移除会弹原生确认框（原生样式跟右键菜单一套，数据只归档不删）。 */
      this.register(
        registerShelfFileMenu({
          app: this.app,
          vaultPaths: () => this.app.vault.getFiles().map((f) => f.path),
          onShelf: (path) => {
            const b = this.repo.byPath(path);
            return !!b && typeof b.archivedAt !== 'number';
          },
          addPaths: (paths) => this.addPathsToShelf(paths),
          removePaths: (paths) => this.removePathsFromShelf(paths),
        }),
      );

      this.app.workspace.onLayoutReady(() => {
        /* 启动那一次核对：插件停用期间被删/被移走的书，书架要能看见 */
        this.maybeReconcile();
        /* v1→v2 指纹后台升级：启动就逐本重算全书 SHA-256，不挡界面。
           失败保留旧值，下次启动/同步/导入面板再试。 */
        void this.upgradeFingerprintsInBackground();
        void this.autoOpenIfRequested();
      });
    }

    /**
     * 宿主调的卸载钩子。**必须是同步返回**（Plugin 的签名是 `void`），
     * 真正的收尾在 `shutdown()` 里——那里要 await 写盘，不能塞进这个签名。
     */
    onunload(): void {
      /* 收尾是异步的（要等写盘），但宿主不 await 它：接住拒绝，
         别让一次写盘失败变成控制台里的一条未处理拒绝。 */
      void this.shutdown().catch((e: unknown) => {
        console.warn('[bz-reader] shutdown failed:', e);
      });
    }

    /**
     * 卸载收尾（可 await，测试与「禁用插件」路径都走它）。
     *
     * 整段放在 try/finally：视图收尾、弹层销毁任一步抛错，后面的全局
     * 资源（封面 objectURL、iframe 补丁、日志监听、store、data.json）也
     * 必须归还——否则禁用插件后它们还挂在这个进程里。
     */
    async shutdown(): Promise<void> {
      try {
        closeAllModals();
        closeBookMenuPanel(false);
        /* 书库多选时给宿主加的类要先摘掉：视图收尾若没走到 destroy，
           禁用插件后手机底栏会一直不回来（2026-12-09）。 */
        if (typeof document !== 'undefined') document.body.classList.remove('bzs-libselect');
        /* 还在跑的长任务先掐掉：AI 请求与建画像都持有 AbortController 和定时器，
           插件卸载后它们仍会 resolve 回来，然后对着已经销毁的 DOM 写进度。
           以前只关视图，任务照跑——禁用插件后网络面板里还有请求在走。 */
        RT.aiAbort?.abort();
        portraitBuilder().cancel();
        stopMarketWatch();
        this.offShell?.();
        this.overlay?.destroy();
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_READER)) {
          try {
            /* 必须是 instanceof：`getLeavesOfType` 在工作区恢复期间可能给出
               还没实例化的 DeferredView，强转后调 forceClose 会抛在 undefined 上。 */
            const v = leaf.view;
            if (v instanceof ReaderView) await v.forceClose();
          } finally {
            /* 视图类随插件卸载一起失效，留在工作区里就是一个「插件不再活动」的空壳；
               下次加载时 Obsidian 还会尝试 load() 它，然后抛在 titleEl 上。
               所以卸载时把这些 leaf 收掉，重新加载后由用户（或自动打开）重新开。 */
            leaf.detach();
          }
        }
      } finally {
        /* 墨水屏是 body 级类名：插件卸了还留着，宿主会跟着一起变黑白 */
        applyEinkMode(false);
        releaseCovers(); // 封面 objectURL 不释放会一直占着内存里的整张图
        /* 两个全局函数（createObjectURL / iframe.src）是我们改的，要还回去，
           否则禁用插件后它们还在收别的插件造的 Blob（P2-13） */
        uninstallBlobSrcdocPatches();
        /* AI 正文渲染器握着 app 与组件：插件禁用后必须还回去 */
        uninstallAiMarkdown();
        /* 壳层的数据源必须断：它握着 store / repo / app，不断的话禁用插件后
           任何一次误触（残留的按钮、还没销毁的监听）都能继续改数据。 */
        setShellSource(null);
        /* 跨书搜索的离屏舞台常驻 body（整轮复用）：卸载时摘掉，
           否则正在扫的那本书走不到 finally，body 上会留一个空节点。 */
        disposeCrossSearchStage();
        /* 书架就是中心 tab 里的一个视图（VIEW_TYPE_STUDY），跟阅读视图一样是用户
           自己打开的——插件重载不该替他关掉。Obsidian 在插件停用时自己会把这些
           leaf 换成占位，我们 detach 只会让人丢掉布局。 */
        /* store.destroy() 里是一次 flush：不 await 的话，宿主紧接着就可能把插件
           目录卸掉，最后一段进度白写。Obsidian 不 await onunload，但同步地等到
           IO 排进队列总比丢一个 promise 强。 */
        /* BSP：先把岛上的书卡撤掉，再断 store——卡里的动作回调握着视图 */
        this.surface?.stop();
        this.surface = null;
        await this.store?.destroy();
        /* 调试日志：最后落一次盘再关，别把最后几百毫秒的事件丢掉 */
        flushDebugLog();
        stopDebugLog();
        /* 配置（含激活码）最后写一次：刚激活就禁用插件的场景不能丢码 */
        await this.flushCfg();
      }
    }

    /** 配置防抖落盘。改设置、激活、换数据目录都走它。 */
    private persistCfg(): void {
      if (this.cfgTimer !== null) return;
      this.cfgTimer = window.setTimeout(() => {
        this.cfgTimer = null;
        void this.saveData(this.cfg).catch((e) => {
          console.warn('[bz-reader] 配置保存失败：', (e as Error)?.message || e);
        });
      }, 300);
    }

    /** 立即落盘（卸载 / 换目录前调） */
    private flushCfg(): Promise<void> {
      if (this.cfgTimer !== null) {
        window.clearTimeout(this.cfgTimer);
        this.cfgTimer = null;
      }
      return this.saveData(this.cfg).catch(() => undefined);
    }

    /**
     * 命令面板要「对当前这本书下手」。
     *
     * 顺序（A-25）：活动视图 → `activeReaderId` 对应的书 → 第一个真视图。
     * 以前只看 `activeLeaf`：焦点在目录侧栏时它永远是目录视图，于是落到
     * 「第一个阅读 leaf」，两个 tab 时命令总打错书。
     */
    private activeReader(): ReaderView | null {
      const ws = this.app.workspace;
      const active = ws.getActiveViewOfType?.(ReaderView) ?? null;
      return pickActiveReader(
        active,
        ws.getLeavesOfType(VIEW_TYPE_READER),
        getState().activeReaderId,
        (v): v is ReaderView => v instanceof ReaderView,
      );
    }

    /* ── 壳层接线 ── */

    private injectShellSource(): void {
      /* 墨水屏模式是 body 级的一层渲染约束（含更新日志 / 支持作者这些
         挂在 body 上的弹窗），必须在任何壳层挂载之前先落到 body 上。 */
      applyEinkMode(einkActive(this.currentPrefs()));
      setShellSource({
        app: this.app,
        repo: this.repo,
        store: this.store,
        openBook: (book, cfi, query) => void this.openBook(book, cfi, query),
        /* 章名必须一起传：2026-11-16 加了这个参数，适配层漏接，壳层传了
           也到不了 jumpIntoBook——依据永远按「全书第一条」跳。 */
        jumpIntoBook: (book, snippet, chapter) => void this.jumpIntoBook(book, snippet, chapter),
        openTarget: (target) => void this.openFromTarget(target),
        openImport: () => this.openImportPanel(),
        mountImport: (host) => this.mountImportPage(host),
        openStudy: (page) => this.openStudy(page),
        closeStudy: () => this.app.workspace.leftSplit?.collapse?.(),
        openSidebar: (tab) => this.openTocSidebar(tab),
        closeSidebar: () => this.closeTocSidebar(),
        clearSelection: () => this.activeReader()?.clearSelection(),
        syncVault: () => void this.syncShelf(),
        maybeShowChangelog: () => this.maybeShowChangelog(),
        maybeShowAnnouncement: () => this.maybeShowAnnouncement(),
        openChangelog: () => this.openChangelog(),
        version: () => String(this.manifest?.version || ''),
        prefs: () => this.currentPrefs(),
        setPrefs: (patch) => this.setPrefs(patch),
        setBookTypography: (bookId, patch) => this.setBookTypography(bookId, patch),
        resetBookTypography: (bookId) => this.resetBookTypography(bookId),
        settings: () => this.cfg.settings,
        setSettings: (patch) => this.setSettings(patch),
        currentText: () => this.activeReader()?.pageText() ?? '',
        captureAiShot: () => this.activeReader()?.captureAiShot() ?? Promise.resolve(null),
        prefetchBookAudio: () => void this.activeReader()?.prefetchBook(),
        exportChapterAudio: () => void this.activeReader()?.exportChapterAudio(),
        isPrefetchingBook: () => this.activeReader()?.prefetchingBookActive ?? false,
        offlineAudioInfo: () => this.activeReader()?.offlineAudioInfo() ?? null,
        reloadOfflineAudio: () => void this.activeReader()?.reloadOfflineAudio(),
        deleteOfflineAudio: () => void this.activeReader()?.deleteOfflineAudio(),
        recognizePage: (page, bookId) => this.activeReader()?.recognizePageAt(page, bookId),
        isBaseReader: () => this.activeReader()?.isBaseReader() ?? false,
        toggleBaseHighlight: (mode, color) =>
          this.activeReader()?.toggleBaseHighlight(mode, color) ?? Promise.resolve(false),
        deleteBaseHighlight: (path, sourceStart, sourceEnd) =>
          this.activeReader()?.deleteBaseHighlight(path, sourceStart, sourceEnd) ?? Promise.resolve(false),
        exportChapters: async (opts) => {
          const view = this.activeReader();
          /* 建画像要的是「这本书」的正文：视图里开着另一本时宁可返回空，
             也不能把正在读的那本的正文当成它去算向量（结果全错且看不出来）。 */
          if (!view || (opts?.bookId && view.currentBookId !== opts.bookId)) return [];
          return view.exportChapters(opts);
        },
        openBookId: () => this.activeReader()?.currentBookId ?? '',
        goToChapter: (title) => this.activeReader()?.goToChapter(title),
        activate: (code) => this.activateLicense(code),
        clearLicense: () => {
          const had = clearLicense();
          if (had) {
            void this.flushCfg();
            /* 降级后墨水屏必须立刻落回普通渲染（存着的开关还在） */
            applyEinkMode(einkActive(this.currentPrefs()));
          }
          notifyShell();
          return had;
        },
        recheck: () => this.recheckRevoked(),
        dataDir: () => dataDirOf(),
        migrateDataDir: (dir) => this.migrateDataDir(dir),
        migrateDir: (kind, from, to) => this.migrateDir(kind, from, to),
        setFavorite: (id, on) => this.patchBook(id, (b) => {
          if (on) b.favorite = true;
          else delete b.favorite;
        }),
        setShelf: (id, name) => this.patchBook(id, (b) => {
          /* 空串要写下去，不能 delete：删掉字段等于「从没表过态」，
             shelfOf() 会退回 EPUB 自带的分类名——用户点了「移出分类」，
             书却还挂在原来那一类下面。 */
          b.shelf = name;
        }),
        setBookShelves: (id, names) => this.patchBook(id, (b) => {
          /* 多分类：写完整归属数组，主分类取第一格并同步回 shelf。
             空数组要落盘（= 明确未分类），不能 delete 退回 subjects。 */
          const list = [...names];
          b.shelves = list;
          b.shelf = list[0] ?? '';
        }),
        setShelfList: (list) => {
          this.store.get().shelves = [...list];
          this.store.touch();
        },
        setGoal: (n) => {
          this.store.get().goal = n;
          this.store.touch();
        },
        setDailyGoal: (minutes) => {
          const n = clampDailyGoal(minutes);
          this.store.get().dailyGoalMinutes = n;
          this.store.touch();
          notify(t('notice.goal.set', { n }));
        },
        searchText: async (kw) => {
          const view = this.activeReader();
          return view ? view.searchText(kw) : [];
        },
        searchBookBody: async (book, kw, shouldStop) => {
          /* 对一本（可能没打开的）书扫正文：临时开引擎、扫完即拆。
             全库搜索逐本来，每本几秒很正常。 */
          const prefs = pickPrefs(this.store.get(), isMobileEnv());
          const hits: TextHit[] = [];
          await searchAcrossBooks({
            app: this.app,
            books: [book],
            prefs,
            query: kw,
            shouldStop,
            onHits: (_b, list) => {
              for (const h of list) {
                hits.push({ cfi: h.cfi, excerpt: h.excerpt, chapterLabel: h.chapterLabel, chapterIndex: 0 });
              }
            },
          });
          return hits;
        },
        hasOpenReader: () => !!this.activeReader(),
        backup: () => this.backupData(),
        restore: () => this.restoreData(),
      });
    }

    /**
     * 一键备份：把业务数据写成一份 JSON 放进数据目录。
     *
     * 先 `flush(true)` 再序列化：内存里可能还有刚翻的一页没落盘，
     * 备份出来的却是「上一秒的书架」，用户拿它恢复就少一页进度。
     */
    private async backupData(): Promise<{ ok: boolean; message: string }> {
      const dir = dataDirOf();
      const path = `${dir}/${backupFileName()}`;
      try {
        await this.store.flush(true);
        await this.app.vault.adapter.write(path, buildBackup(this.store.get()));
        notify(t('notice.backup.done', { path }));
        return { ok: true, message: path };
      } catch (e) {
        const why = t('notice.backup.failed', { why: (e as Error)?.message || t('common.unknownError') });
        notify(why, 'error');
        return { ok: false, message: why };
      }
    }

    /**
     * 从备份恢复：**整份替换**（2026-11-08 用户拍板）。
     *
     * 以前这里是「按 id 合并、updatedAt 大的赢」。合并的问题不是实现难，
     * 是结果说不清：恢复完到底有几本、进度是哪一份，用户预期不了。现在就是
     * 「回到备份那一刻」，当前数据不保留——壳层（`restoredo`）在调它之前
     * 必须先弹一次确认，文案写明这一点。
     *
     * `dataDir` 保留本机值（见 `replaceWithBackup`）：备份可能来自另一台机器，
     * 那个路径在这里不存在。
     */
    private async restoreData(): Promise<{ ok: boolean; message: string }> {
      const picked = await pickJsonFile();
      if (!picked) return { ok: false, message: t('notice.restore.noPick') };
      let text = '';
      try {
        text = await picked.text();
      } catch (e) {
        const why = t('notice.restore.unreadable', { why: (e as Error)?.message || t('common.unknownError') });
        notify(why, 'error');
        return { ok: false, message: why };
      }
      const parsed = parseBackup(text);
      if (!parsed.ok) {
        notify(parsed.message, 'error');
        return { ok: false, message: parsed.message };
      }
      /* 原位替换，不换对象也不换 books 数组：BookRepo 与壳层快照拿的都是
         `store.get()` / `books` 这两个引用，换掉它们等于让半个插件继续看着
         恢复前的书架（新导入的书落不了盘、删掉的书重启又回来）。 */
      const current = this.store.get();
      const next = replaceWithBackup(current, parsed.data);
      const books = this.repo.all();
      books.length = 0;
      books.push(...next.books);
      for (const key of Object.keys(current)) {
        if (key === 'books') continue;
        delete (current as unknown as Record<string, unknown>)[key];
      }
      Object.assign(current, next, { books });

      this.store.touch();
      await this.store.flush(true);
      hydrateLibrary(books, current.goal, current.shelves);
      notifyShell();
      const extra = parsed.dropped ? t('notice.restore.dropped', { n: parsed.dropped }) : '';
      const msg = t('notice.restore.done', { n: books.length }) + extra;
      notify(msg);
      return { ok: true, message: msg };
    }

    /**
     * 改一本书上的某个字段：顺手更新 updatedAt 并排一次落盘。
     *
     * `updatedAt` 不能漏：P0-01 的外部修改合并是按它取新的那一份，
     * 少了这一行，用户在电脑上点的收藏会被同步来的旧记录覆盖回去。
     */
    private patchBook(id: string, fn: (b: ReaderBook) => void): void {
      const b = this.repo.byId(id);
      if (!b) return;
      fn(b);
      b.updatedAt = Date.now();
      this.store.touch();
    }

    /** 把老版本塞在业务 JSON 里的 settings 搬进 data.json，然后删掉残留 */
    private adoptLegacySettings(): void {
      const legacy = (this.store.get() as { settings?: unknown }).settings;
      if (!legacy || typeof legacy !== 'object') return;
      const old = normalizeSettings(legacy);
      /* data.json 里已经有值就不覆盖（用户可能在新版本里改过）。
         AI 设置是地址 / 密钥 / 模型三件套：三样全空才算「没配过」，此时整份
         用业务 JSON 里的老配置；只要有一处填过，就整份以 data.json 为准——
         不逐字段拼，省得把旧地址拼进新密钥那一组里。 */
      const aiNow = this.cfg.settings.ai;
      const aiEmpty = !aiNow.baseUrl && !aiNow.apiKey && !aiNow.model;
      this.cfg.settings = normalizeSettings({
        ...old,
        ...this.cfg.settings,
        ai: aiEmpty ? old.ai : aiNow,
      });
      delete (this.store.get() as { settings?: unknown }).settings;
      this.store.touch();
      void this.flushCfg();
    }

    /**
     * 老版本的收藏 / 分组 / 目标只在 localStorage 里。升级后搬进业务数据一次，
     * 之后就以业务数据为准（换设备、同步都跟着走）。
     *
     * 判据是「业务数据里一条都没有」：只要有一条，说明这台机器已经在用新
     * 存储，不能拿 localStorage 里的旧快照把它覆盖回去。
     */
    private adoptLegacyLibrary(): void {
      const st = getState();
      const books = this.repo.all();
      const data = this.store.get();
      let touched = false;
      if (st.favIds.length && !books.some((b) => b.favorite)) {
        for (const id of st.favIds) {
          const b = this.repo.byId(id);
          if (b) {
            b.favorite = true;
            touched = true;
          }
        }
      }
      if (Object.keys(st.shelves).length && !books.some((b) => b.shelf)) {
        for (const [id, name] of Object.entries(st.shelves)) {
          const b = this.repo.byId(id);
          if (b && name) {
            b.shelf = name;
            touched = true;
          }
        }
      }
      if (data.goal === undefined && st.goal !== DEFAULT_SHELL_STATE.goal) {
        data.goal = st.goal;
        touched = true;
      }
      if (touched) this.store.touch();
      data.dataDir = dataDirOf();
      hydrateLibrary(books, data.goal, data.shelves);
    }

    /**
     * 换数据目录：落盘 → 复制 → **真解析校验** → 切指针 → 重新加载 → 删旧。
     *
     * 顺序不能改：先落盘是因为 debounce 里可能还有没写的页码；先复制后删
     * 是因为用户几百条划线只有一份。
     *
     * 2026-11-04 补的三条（都是「复制完就删旧目录」这条路上的坑）：
     *   - 校验不是 `exists()`：副本恰好是半截 JSON 时，exists 为真、load()
     *     把它隔离成坏文件、然后旧目录被删——用户得到「迁移成功」和一个空书架。
     *     现在真的 JSON.parse + 条数比对。
     *   - 拒绝迁到自己的父级/子级：A→A/B 会把 B 复制进自己，删 A 时连 B 一起没。
     *   - 整段 try/catch：任一步 reject 都把指针指回原目录并给人话，调用方
     *     不会再看到「正在迁移…」之后一片安静。
     */
    /**
     * 迁移导出目录 / 书籍导入位置 / 数据目录。
     *
     * export 与 import 都走宿主自己的 `fileManager.renameFile`：它会按用户的
     * 偏好同步改写库内链接，不会因为插件搬了文件就把双链搬断。data 不是库内
     * 可链接内容（JSON + 封面），继续走 `migrateDataDir` 的复制与校验。
     *
     * 先算完整清单再动手；目标有同名文件就整体拒绝，中途失败把已搬的搬回去。
     */
    async migrateDir(
      kind: 'export' | 'import' | 'data',
      from: string,
      to: string,
    ): Promise<{ ok: boolean; message: string }> {
      if (kind === 'data') return this.migrateDataDir(to);

      const vault = this.app.vault;
      const files: TFile[] = [];
      if (kind === 'export') {
        for (const f of vault.getFiles()) {
          if (f.extension === 'md' && f.path.startsWith(`${from}/`)) files.push(f);
        }
      } else {
        for (const b of this.repo.all()) {
          const f = vault.getAbstractFileByPath(b.fileRef.vaultPath);
          if (f instanceof TFile) files.push(f);
        }
      }

      const plan = planMove(files.map((f) => f.path), from, to);
      if (!plan.ok) return { ok: false, message: plan.reason || '无法迁移' };

      for (const m of plan.moves) {
        if (vault.getAbstractFileByPath(m.to)) {
          return { ok: false, message: `「${m.to}」已经存在，请先处理同名文件再迁移` };
        }
      }

      const moved: Array<{ from: string; to: string }> = [];
      try {
        for (const m of plan.moves) {
          const file = vault.getAbstractFileByPath(m.from);
          if (!file) continue;
          await this.app.fileManager.renameFile(file, m.to);
          moved.push(m);
        }
      } catch (e) {
        for (const m of [...moved].reverse()) {
          const back = vault.getAbstractFileByPath(m.to);
          if (back) await this.app.fileManager.renameFile(back, m.from).catch(() => undefined);
        }
        return { ok: false, message: `迁移失败：${(e as Error)?.message || '未知错误'}，已回滚` };
      }

      if (kind === 'export') {
        this.setSettings({ exportDir: to });
      } else {
        const map = new Map(moved.map((m) => [m.from, m.to]));
        for (const book of this.repo.all()) {
          const next = map.get(book.fileRef.vaultPath);
          if (next) book.fileRef.vaultPath = next;
        }
        this.setSettings({ importDir: to });
        this.store.touch();
      }

      return {
        ok: true,
        message: plan.moves.length
          ? `已迁移 ${moved.length} 个文件到「${to}」`
          : `已切换到「${to}」（没有文件需要搬）`,
      };
    }

    async migrateDataDir(dir: string): Promise<{ ok: boolean; message: string }> {
      const from = dataDirOf();
      const to = normalizeDataDir(dir);
      if (to === from) return { ok: false, message: '新目录和当前目录相同' };
      if (to.startsWith(`${from}/`) || from.startsWith(`${to}/`)) {
        return { ok: false, message: '不能迁到当前目录的上级或下级文件夹' };
      }

      try {
        const srcHasData = await this.app.vault.adapter.exists(`${from}/bz-reader.json`).catch(() => false);
        const beforeBooks = this.store.get().books.length;
        await this.store.flush();
        /* 目标目录必须先空着：A→B 成功后再 B→A（A 可能残留或被云同步回填）时，
           直接合会拿另一份库的 bz-reader.json 覆盖这一份。 */
        if (await dirHasFiles(this.app, to)) {
          return { ok: false, message: `「${to}」里已经有文件，为避免覆盖请先清空或换一个目录` };
        }

        const res = await copyTree(this.app, from, to);
        if (res.failed.length) {
          /* 半份副本必须清掉（A-22）：下一次迁移会先看目标目录是否为空，
             残留的 bz-reader.json 会让它永远被「这里已经有文件」挡住。 */
          await removeTree(this.app, to);
          return { ok: false, message: `有 ${res.failed.length} 个文件没复制成功，已留在原目录` };
        }

        /* 复制出来的 JSON 必须能真的解析，且书数不能少。
           少了就说明复制被截断——这时绝不能往下走去删旧目录。 */
        if (srcHasData) {
          const check = await this.verifyCopy(`${to}/bz-reader.json`, beforeBooks);
          if (!check.ok) {
            await removeTree(this.app, to); // 半截副本留着只会挡住下次重试
            return { ok: false, message: check.message };
          }
        }

        setDataDir(to);
        this.store.get().dataDir = to;
        const fresh = await this.store.load();
        // repo 持有的是 books 数组引用，就地换内容，外面拿到的引用仍然有效
        const books = this.repo.all();
        books.length = 0;
        books.push(...fresh.books);
        /* 让 store 也用**同一个**数组（P3-07）：`load()` 换掉了 this.data，
           `store.get().books` 已经是新数组，而 repo 还指着旧数组。不接上这一句，
           之后 repo 里新导入的书永远落不了盘，移除的书重启又回来。 */
        this.store.get().books = books;
        hydrateLibrary(books, fresh.goal, fresh.shelves);

        /* 封面缓存写在旧数据目录的 `covers/` 里，迁移完那些 `meta.coverPath`
           全是死路径：书架自己还能重解，外部（bz 书库）拿它当图片读就是一片
           空白，而且会一直空白下去。释放内存里的 objectURL 并清掉路径，
           让下一次取封面在新目录重新落一份。
           用户上传的自定义封面文件跟着 covers/ 一起搬过去了：路径改到新
           目录，不能连它一起清掉（2026-11-30 review R5）。 */
        releaseCovers();
        remapCoverPathsAfterMove(books, to);
        this.store.touch();

        /* 数据目录自己就是根时，books/ 跟着整棵目录被复制过来了；
           记录还指向旧前缀，这里一并改到新目录。 */
        this.remapBookPaths(`${from}/books`, `${to}/books`);

        /* 根变了：books/notes/kb/offline 要跟着落到新根的同一层。
           数据目录是 `<根>/storage` 时，这几类不在数据目录里，而是它的兄弟目录。 */
        const oldRoot = rootOfDataDir(from);
        const newRoot = rootOfDataDir(to);
        const adapter = this.app.vault.adapter;
        for (const sub of ['books', 'notes', 'kb', 'offline']) {
          const dst = `${newRoot}/${sub}`;
          if (await adapter.exists(dst).catch(() => false)) continue;
          for (const src of [`${to}/${sub}`, `${from}/${sub}`, `${oldRoot}/${sub}`]) {
            if (src === dst) continue;
            if (!(await adapter.exists(src).catch(() => false))) continue;
            const moved = await this.moveVaultFolder(src, dst, sub === 'books' || sub === 'notes');
            if (moved) {
              if (sub === 'books') this.remapBookPaths(src, dst);
              break;
            }
          }
        }
        /* 设置里指向旧根的路径跟着改；用户手选的无关目录不动 */
        const remapDir = (p: string): string => {
          const v = String(p || '');
          if (v === oldRoot) return newRoot;
          return v.startsWith(`${oldRoot}/`) ? `${newRoot}${v.slice(oldRoot.length)}` : v;
        };
        const dirPatch: Partial<ReaderSettings> = {};
        const nextExport = remapDir(this.cfg.settings.exportDir);
        const nextImport = remapDir(this.cfg.settings.importDir);
        if (nextExport !== this.cfg.settings.exportDir) dirPatch.exportDir = nextExport;
        if (nextImport !== this.cfg.settings.importDir) dirPatch.importDir = nextImport;
        if (Object.keys(dirPatch).length) this.setSettings(dirPatch);

        /* 剩下的旧固定目录（notes / kb / offline）也收进新根 */
        await this.syncRootLayout().catch(() => undefined);

        const removed = await removeTree(this.app, from);
        this.cfg.dataDir = to;
        void this.flushCfg();
        /* 通知 bz：镜像目录跟着数据根换了，重新解析后再补索引 */
        try {
          this.app.workspace.trigger('bz-reader:data-dir-changed');
        } catch {
          /* 事件总线不在也不影响迁移 */
        }
        notifyShell();
        const moved = `已迁移 ${res.files} 个文件到「${to}」`;
        return { ok: true, message: removed ? moved : `${moved}（旧目录清理失败，可手动删除「${from}」）` };
      } catch (e) {
        // 指针已经切走的话要指回来，否则下次启动读的是空目录
        setDataDir(from);
        this.cfg.dataDir = from;
        void this.flushCfg();
        return { ok: false, message: `迁移失败：${(e as Error)?.message || '未知错误'}，数据仍在原目录` };
      }
    }

    /** 把书籍记录里落在旧目录下的路径改到新目录（只改前缀，文件名不动） */
    private remapBookPaths(from: string, to: string): void {
      const src = String(from || '').replace(/\/+$/, '');
      if (!src || src === to) return;
      const prefix = `${src}/`;
      let changed = false;
      for (const book of this.repo.all()) {
        const path = String(book.fileRef.vaultPath || '');
        if (path === src || path.startsWith(prefix)) {
          book.fileRef.vaultPath = `${to}${path.slice(src.length)}`;
          changed = true;
        }
      }
      if (changed) this.store.touch();
    }

    /** 并目录后按「源文件 → 实际落点」精确改书籍路径，避免同名书串记录 */
    private remapBookPathsByMap(moves: Map<string, string>): void {
      if (!moves.size) return;
      let changed = false;
      for (const book of this.repo.all()) {
        const path = String(book.fileRef.vaultPath || '');
        const dest = remapPathByMoves(path, moves);
        if (dest !== path) {
          book.fileRef.vaultPath = dest;
          changed = true;
        }
      }
      if (changed) this.store.touch();
    }

    /** 搬库内目录：优先让 Obsidian 自己改（会同步改双链），失败再走原生改名 */
    private async moveVaultFolder(from: string, to: string, keepLinks: boolean): Promise<boolean> {
      const adapter = this.app.vault.adapter;
      if (!from || !to || from === to) return false;
      if (!(await adapter.exists(from).catch(() => false))) return false;
      if (await adapter.exists(to).catch(() => false)) return false;
      const parent = to.split('/').slice(0, -1).join('/');
      if (parent) await adapter.mkdir(parent).catch(() => undefined);
      if (keepLinks) {
        const folder = this.app.vault.getAbstractFileByPath(from);
        if (folder) {
          try {
            await this.app.fileManager.renameFile(folder, to);
            return true;
          } catch {
            /* 落到下面的原生改名 */
          }
        }
      }
      try {
        await adapter.rename(from, to);
        return true;
      } catch {
        const folder = this.app.vault.getAbstractFileByPath(from);
        if (!folder) return false;
        try {
          await this.app.fileManager.renameFile(folder, to);
          return true;
        } catch {
          return false;
        }
      }
    }

    /**
     * 目标目录已存在时的并目录：只搬目标里没有的文件，重名一律让目标那份留下。
     * 传入 moves 时记录「源路径 → 实际落点」，供书籍记录精确改路径；不能再按
     * 目录前缀重映射——同名异内容的书会被改名成 `(old)`，前缀映射会让记录
     * 指向目标目录里另一本书。
     */
    private async mergeVaultFolder(from: string, to: string, moves?: Map<string, string>): Promise<void> {
      const adapter = this.app.vault.adapter;
      let listed: { files: string[]; folders: string[] };
      try {
        listed = await adapter.list(from);
      } catch {
        return;
      }
      for (const file of listed.files ?? []) {
        const name = file.split('/').pop();
        if (!name) continue;
        const dest = `${to}/${name}`;
        if (await adapter.exists(dest).catch(() => false)) {
          /* 同名文件：笔记内容完全一样就是同一份，删掉旧的；内容不同（或
             是书这种二进制）就搬进目标目录并加「(old)」，至少不再分散在
             两个目录里，也不吞掉任何一边。 */
          try {
            let same = false;
            if (name.toLowerCase().endsWith('.md')) {
              const [a, b] = await Promise.all([adapter.read(file), adapter.read(dest)]);
              same = a === b;
            }
            if (same) {
              await adapter.remove(file);
              moves?.set(file, dest);
            } else {
              const dot = name.lastIndexOf('.');
              const stem = dot > 0 ? name.slice(0, dot) : name;
              const ext = dot > 0 ? name.slice(dot) : '';
              for (let n = 1; n <= 10; n += 1) {
                const alt = `${to}/${stem} (old${n === 1 ? '' : ` ${n}`})${ext}`;
                if (await adapter.exists(alt).catch(() => false)) continue;
                const af = this.app.vault.getAbstractFileByPath(file);
                if (af) await this.app.fileManager.renameFile(af, alt);
                else await adapter.rename(file, alt);
                moves?.set(file, alt);
                break;
              }
            }
          } catch {
            /* 读不了 / 搬不动就留着 */
          }
          continue;
        }
        try {
          const af = this.app.vault.getAbstractFileByPath(file);
          if (af) await this.app.fileManager.renameFile(af, dest);
          else await adapter.rename(file, dest);
          moves?.set(file, dest);
        } catch {
          /* 单个文件搬不动不影响其余文件，下次启动再试 */
        }
      }
      for (const folder of listed.folders ?? []) {
        const name = folder.split('/').pop();
        if (!name) continue;
        const dest = `${to}/${name}`;
        await adapter.mkdir(dest).catch(() => undefined);
        await this.mergeVaultFolder(folder, dest, moves);
      }
    }

    /**
     * 旧布局归并（2026-12-14）。
     *
     * 目标形态：数据目录就是唯一根——
     *   <根>/storage（或用户自定义目录本身）、books/、notes/、kb/、offline/
     * 默认根 `bz-reader` 时路径与老版本一字不差，只会清掉数据目录里
     * 多出来的 books/notes（老版本切换目录时留下的）。用户把数据目录改到
     * 别处（`BZ数据`）时，还留在 `bz-reader/` 下的旧目录一并收进去。
     *
     * 三条保守规则：
     *   1. 目标目录已有内容时逐个文件并入：同名同内容删旧，异内容改名 `(old)` 保留；
     *   2. notes / books 走 fileManager.renameFile，库内双链跟着改；
     *   3. 搬 books 后同步重映射书籍记录的 vaultPath（Obsidian 不管插件 JSON）。
     * 失败不抛：下次启动还会再试，用户也不会因为一次改名失败打不开书架。
     */
    private async syncRootLayout(): Promise<void> {
      const root = dataRootOf();
      if (!root) return;

      const pairs: Array<{ from: string; to: string; kind: 'notes' | 'books' | 'kb' | 'offline' }> = [];
      const effExport = exportDirOf(this.cfg.settings);
      const effImport = importDirOf(this.cfg.settings);
      /* 数据目录是 `<根>/storage` 时，里面若残留 books/notes/kb/offline
         （从自定义根切回来、或老版本迁移留下的），挪到根的旁边。
         目标正好就是用户手选的目录时（from === to）循环里会跳过，不会误动。 */
      const dataDir = dataDirOf();
      if (dataDir.endsWith('/storage')) {
        const target = {
          notes: effExport,
          books: effImport,
          kb: rootSubdir('kb'),
          offline: rootSubdir('offline'),
        } as const;
        for (const sub of ['notes', 'books', 'kb', 'offline'] as const) {
          pairs.push({ from: `${dataDir}/${sub}`, to: target[sub], kind: sub });
        }
      }
      /* 旧固定目录里的东西一律并到「现在实际在用的目录」：
         notes 跟导出目录、books 跟导入目录，kb/offline 跟数据根。
         用户把导出目录手选到 `BZ数据/书摘` 时，旧 `bz-reader/notes`
         也该并进那里，而不是又造一个 `BZ数据/notes`。 */
      if (effExport !== LEGACY_EXPORT_DIR) {
        pairs.push({ from: LEGACY_EXPORT_DIR, to: effExport, kind: 'notes' });
      }
      if (effImport !== LEGACY_IMPORT_DIR) {
        pairs.push({ from: LEGACY_IMPORT_DIR, to: effImport, kind: 'books' });
      }
      pairs.push({ from: LEGACY_KB_DIR, to: rootSubdir('kb'), kind: 'kb' });
      pairs.push({ from: LEGACY_OFFLINE_DIR, to: rootSubdir('offline'), kind: 'offline' });

      for (const p of pairs) {
        if (p.from === p.to) continue;
        const hasFrom = await this.app.vault.adapter.exists(p.from).catch(() => false);
        if (!hasFrom) continue;
        const moved = await this.moveVaultFolder(p.from, p.to, p.kind === 'notes' || p.kind === 'books');
        if (moved && p.kind === 'books') this.remapBookPaths(p.from, p.to);
        /* 目标目录已经在了：不整目录改名，改成逐个文件并进去。
           典型场景就是用户报的这份——自定义目录里已经导出过一本，
           旧 `bz-reader/notes` 里还有别的书的笔记。 */
        if (!moved && (await this.app.vault.adapter.exists(p.to).catch(() => false))) {
          const moves = p.kind === 'books' ? new Map<string, string>() : undefined;
          await this.mergeVaultFolder(p.from, p.to, moves);
          if (moves) this.remapBookPathsByMap(moves);
        }
        /* 合并完只剩空壳就把旧目录删掉——用户看到库根还挂着一个空
           `bz-reader/notes`，仍会以为东西还在两个地方。 */
        const left = await this.app.vault.adapter.list(p.from).catch(() => null);
        if (left && !(left.files ?? []).length && !(left.folders ?? []).length) {
          await this.app.vault.adapter.rmdir(p.from, false).catch(() => undefined);
        }
      }

      /* 设置里仍是旧默认值的，改成跟随新根；用户手选过的目录不动 */
      const patch: Partial<ReaderSettings> = {};
      if (this.cfg.settings.exportDir === LEGACY_EXPORT_DIR) patch.exportDir = rootSubdir('notes');
      if (this.cfg.settings.importDir === LEGACY_IMPORT_DIR) patch.importDir = rootSubdir('books');
      if (Object.keys(patch).length) this.setSettings(patch);

      /* 自定义根时，库根那个 `bz-reader/` 如果被搬空了，连空文件夹一起删——
         用户看到的「根目录 BZ 自建文件夹」才算真的消失。默认根不能删。 */
      if (root !== DEFAULT_ROOT) {
        const leftover = await this.app.vault.adapter.list(DEFAULT_ROOT).catch(() => null);
        if (leftover && !(leftover.files ?? []).length && !(leftover.folders ?? []).length) {
          await this.app.vault.adapter.rmdir(DEFAULT_ROOT, false).catch(() => undefined);
        }
      }
    }

    /** 校验复制出来的数据文件：能解析、且书数不少于迁移前 */
    private async verifyCopy(path: string, minBooks: number): Promise<{ ok: boolean; message: string }> {
      const text = await this.app.vault.adapter.read(path).catch(() => null);
      return verifyCopiedJson(text, minBooks);
    }

    /**
     * 数据目录找回来（P1-07）。
     *
     * localStorage 被清、删插件目录重装、或只把数据目录拷到新电脑时，
     * 指针会回落到默认的 `bz-reader/storage/`。它要是空的，插件就会另建
     * 一份空库——用户看起来是「书还在，进度和划线全没了」，其实旧文件就在
     * 隔壁目录。
     *
     * 只在当前是**默认目录**时才猜：用户显式设过别的目录，说明他知道自己
     * 在干什么，扫出来的东西不一定是他要的。
     */
    private async resolveDataDir(): Promise<void> {
      if (dataDirOf() !== DEFAULT_DATA_DIR) return;
      const adapter = this.app.vault.adapter;
      if (await adapter.exists(`${DEFAULT_DATA_DIR}/bz-reader.json`).catch(() => false)) return;
      const found = (await findDataDirs(this.app)).filter((d) => d && d !== DEFAULT_DATA_DIR);
      if (!found.length) return; // 全新用户，正常
      /* 多候选不能盲选（A-30）：数组顺序由 `list('/')` 决定，挑错就等于
         把指针写到一个空库上。按书数 → 数据文件 mtime 比较；仍并列就
         让用户去设置里选，绝不写指针。 */
      const candidates = await collectDataDirCandidates(this.app, found);
      const pick = pickDataDir(candidates);
      if (pick.ambiguous) {
        notify(t('notice.dataDir.multiple'), 'info');
        return;
      }
      if (!pick.dir) return;
      setDataDir(pick.dir);
      this.cfg.dataDir = pick.dir;
      void this.flushCfg();
      notify(t('notice.dataDir.found', { dir: pick.dir }), 'info');
    }

    /** 壳层状态一变，弹层层与主题就跟着走 */
    private registerShellSync(): () => void {
      let last = '';
      const sync = (): void => {
        const s = getState();
        // 内容键含 text/href/anchor：同 kind 换一条内容（第二次点脚注）也要重画；
        // 含写想法的确认条：那是同一张卡里的可见变化，漏了它确认条不会出现
        const key = overlayRenderKey(s);
        // 强调色不进 key：改档只换 CSS 变量，不需要重画弹层内容
        this.overlay?.setAccent(shellPrefs().accent);
        if (key !== last) {
          last = key;
          this.overlay?.sync();
        }
      };
      sync();
      return subscribe(sync);
    }

    /**
     * 改排版偏好：写进 store，并让所有已打开的阅读视图立刻重排。
     * 书架设置页与阅读页的排版面板最终都落到这一个入口。
     *
     * `notifyShell()` 放 finally（A-11）：写盘/重排哪一步抛错，界面也得
     * 广播一次——否则设置页滑块停在旧位置，用户以为没改成功。
     */
    /** 当前平台的偏好：桌面与移动各一套槽，互不覆盖 */
    currentPrefs(): ReaderPrefs {
      return pickPrefs(this.store.get(), isMobileEnv());
    }

    /** 把全局偏好推给所有已打开的阅读视图：各自再叠上自己的书级快照重排 */
    private broadcastPrefs(global: ReaderPrefs): void {
      for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_READER)) {
        /* 必须是 instanceof：DeferredView 上没有 updatePrefs，强转会抛
           「is not a function」并中断整轮循环（后面的视图收不到新排版）。 */
        const view = leaf.view;
        if (view instanceof ReaderView) view.updatePrefs(global);
      }
    }

    setPrefs(patch: Partial<ReaderPrefs>): void {
      try {
        const next = normalizePrefs({ ...this.currentPrefs(), ...patch });
        const data = this.store.get();
        if (isMobileEnv()) data.prefsMobile = next;
        else data.prefsDesktop = next;
        this.store.touch();
        applyEinkMode(einkActive(next));
        this.broadcastPrefs(next);
      } finally {
        notifyShell();
      }
    }

    /**
     * 阅读页排版面板改的排版：只写当前这本书（2026-12-20 按书排版）。
     *
     * 第一次调整时把当前平台的整套全局值固化成本书快照，再套本次改动；
     * 之后设置页改全局不会影响这本书。设置页自己走 setPrefs（全局）。
     */
    setBookTypography(bookId: string, patch: Partial<BookTypography>): void {
      try {
        const book = this.repo?.byId?.(bookId);
        if (!book) return;
        const clean = normalizeTypographyPatch(patch);
        if (!Object.keys(clean).length) return;
        const slot = typographySlot(isMobileEnv());
        const cur = book.typography?.[slot];
        const next = freezeBookTypography(this.currentPrefs(), { ...(cur ?? {}), ...clean });
        /* 值没变不落盘：滑块拖到同档、重复点按钮不产生多余 IO */
        if (cur && JSON.stringify(cur) === JSON.stringify(next)) return;
        book.typography = { ...(book.typography ?? {}), [slot]: next };
        this.store.touch();
        this.broadcastPrefs(this.currentPrefs());
      } finally {
        notifyShell();
      }
    }

    /** 清掉这本书当前平台的排版快照，回到设置页全局；另一平台那份不动 */
    resetBookTypography(bookId: string): void {
      try {
        const book = this.repo?.byId?.(bookId);
        if (!book?.typography) return;
        const slot = typographySlot(isMobileEnv());
        if (!book.typography[slot]) return;
        const next = { ...book.typography };
        delete next[slot];
        if (next.desktop || next.mobile) book.typography = next;
        else delete book.typography;
        this.store.touch();
        this.broadcastPrefs(this.currentPrefs());
      } finally {
        notifyShell();
      }
    }

    setSettings(patch: Partial<ReaderSettings>): void {
      this.cfg.settings = normalizeSettings({ ...this.cfg.settings, ...patch });
      this.persistCfg();
      this.applyDebugLog();
      if ('clipBook' in patch) this.syncClipBookEntry();
      notifyShell();
    }

    /** 剪藏本开关 → 书架入口。幂等，只有真的变了才落盘与重绘。 */
    private syncClipBookEntry(): void {
      if (!this.repo || !this.store) return;
      /* 2026-11-22 剪藏成书下放基础版：开关是开的就上架，不再看授权。
         以前「授权与开关同时成立」是为了不摆一本点不开的书；现在两版都
         点得开，这个兜底也就不需要了。 */
      const on = this.cfg.settings?.clipBook === true;
      const r = syncClipBookEntry(this.repo.all(), on, t('clip.bookTitle'));
      if (!r.changed) return;
      this.store.touch();
      notifyShelf();
      notifyShell();
    }

    /* ── 调试日志（data/debug-log） ──
     * 设置页「数据」组里那个开关。打开后写 `<数据目录>/debug.json`，
     * 关闭即删。排查「划词时页面乱跳」这类真机问题用，默认关。 */

    private applyDebugLog(): void {
      if (this.cfg.settings.debugLog) {
        if (debugEnabled()) return;
        startDebugLog(
          (text) => {
            void this.writeDebugFile(text);
          },
          {
            app: `bz-reader ${this.manifest?.version || ''}`.trim(),
            platform: isMobileEnv() ? 'mobile' : 'desktop',
          },
        );
        return;
      }
      if (debugEnabled()) {
        stopDebugLog();
        void this.removeDebugFile();
      }
    }

    private debugFilePath(): string {
      return debugLogPath();
    }

    private async writeDebugFile(text: string): Promise<void> {
      const adapter = this.app.vault.adapter;
      try {
        const dir = dataDirOf();
        if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
        await adapter.write(this.debugFilePath(), text);
      } catch {
        /* 只吞：调试设施绝不能影响阅读 */
      }
    }

    private async removeDebugFile(): Promise<void> {
      try {
        await this.app.vault.adapter.remove(this.debugFilePath());
      } catch {
        /* 文件本来就不在：正常 */
      }
    }

    /* ── 更新日志 ──
     * 升级后「第一次打开书库」弹一版；判定全在 shell/changelog 的
     * planChangelog（新装只记账、同版跳过、降级记账），这里只管顺序。 */

    /**
     * 该弹就弹（由书架在第一次画到书库页时调用）。
     *
     * **先记账、写成功才弹**：弹了却没记住，就变成每次进书库都弹一次，
     * 用户会以为插件坏了。写不进去时把内存里的记录回滚，下次启动再试。
     */
    async maybeShowChangelog(): Promise<boolean> {
      const plan = planChangelog({
        current: String(this.manifest?.version || ''),
        seen: String(this.cfg.changelogSeenVersion || ''),
        freshInstall: this.freshInstall,
      });
      if (plan.action === 'skip' || this.changelogBusy) return false;
      if (plan.action === 'record') {
        await this.markChangelogSeen(plan.version);
        return false;
      }

      this.changelogBusy = true;
      try {
        const release = pickReleaseFor(CHANGELOG_RELEASES, plan.version);
        if (!release || releaseEntryCount(release) === 0) {
          /* 发版时忘了往内置日志里插这一版：不弹空窗，但把记录推上去——
             否则每次进书库都要白算一遍。 */
          console.warn(`[bz-reader] 更新日志里没有 v${plan.version} 这一版（发版时漏加了？），本次不弹`);
          await this.markChangelogSeen(plan.version);
          return false;
        }
        if (!(await this.markChangelogSeen(plan.version))) return false;
        openChangelogNote(CHANGELOG_RELEASES, plan.version);
        return true;
      } finally {
        this.changelogBusy = false;
      }
    }

    /**
     * 公告：与更新日志同一份在线数据，按 id 只弹一次；过截止日不弹。
     * 与更新日志同一次进书库时先让日志弹完，公告顺延到下次。
     */
    async maybeShowAnnouncement(): Promise<void> {
      const announcement = currentAnnouncement();
      if (!announcement) return;
      if (announcement.id === String(this.cfg.announcementSeenId || '')) return;
      const prev = this.cfg.announcementSeenId;
      this.cfg.announcementSeenId = announcement.id;
      if (this.cfgTimer !== null) {
        window.clearTimeout(this.cfgTimer);
        this.cfgTimer = null;
      }
      try {
        await this.saveData(this.cfg);
      } catch (e) {
        this.cfg.announcementSeenId = prev;
        console.warn('[bz-reader] announcement seen-id save failed:', (e as Error)?.message || e);
        return;
      }
      openAnnouncementDialog(announcement);
    }

    /**
     * 关于条里的「更新日志」：随时回看任意一版，不碰「已看过」记录。
     *
     * 和上面的 maybeShowChangelog 分开：那条路会记账（同一版只弹一次），
     * 这条路是用户主动点的，看完还得能再点开。
     */
    openChangelog(): void {
      openChangelogNote(CHANGELOG_RELEASES, String(this.manifest?.version || ''));
    }

    /** 记下「这一版已经给过了」并立即落盘；返回是否写成功 */
    private async markChangelogSeen(version: string): Promise<boolean> {
      const prev = this.cfg.changelogSeenVersion;
      this.cfg.changelogSeenVersion = version;
      /* 先把防抖定时器摘掉：它到点会用同一份 cfg 再写一次，白写一盘 */
      if (this.cfgTimer !== null) {
        window.clearTimeout(this.cfgTimer);
        this.cfgTimer = null;
      }
      try {
        await this.saveData(this.cfg);
        return true;
      } catch (e) {
        this.cfg.changelogSeenVersion = prev; // 没写进去 = 没记过，下次还能重试
        console.warn('[bz-reader] 更新日志记录落盘失败：', (e as Error)?.message || e);
        return false;
      }
    }

    /**
     * 激活码的唯一入口（书架设置页 / 壳层解锁层共用）。
     *
     * 顺序：验签 → 通过才写 entitlement（can() 的真相）→ 落盘 data.json。
     * 2026-11-04 起**不再**同步一份进业务 JSON：那份从来没人读，
     * 却让「设置页显示已激活、can() 为 false」这个 bug 活了很久。
     */
    async activateLicense(code: string): Promise<{ ok: boolean; message: string }> {
      const res = await applyLicense(code);
      if (res.ok) {
        await this.flushCfg();
        /* 激活成功后立刻让存着的墨水屏开关生效，不用重开书架 */
        applyEinkMode(einkActive(this.currentPrefs()));
        notifyShell();
      }
      return res;
    }

    /**
     * 检查线上有没有新版本（2026-11-22；2026-11-26 改成提示条）。
     *
     * 三条口径：默认自动查（没有开关）、24 小时最多一次、每个新版本只提示一次。
     * 失败静默：离线 / 被墙 / 清单坏了，一个字都不说，下次启动再试。
     *
     * 延迟 4 秒再查：不跟首帧、更新日志、停用名单抢网络和注意力。
     *
     * 这里**不弹任何东西**：拿到版本、同步给授权判定、重绘一次就结束。
     * 书架渲染时按本地状态自己决定要不要画提示条（shell/update-banner），
     * 用户正在读书时不会被打断；回到书架才看见。
     */
    private async checkUpdateInBackground(): Promise<void> {
      /* 不再看 24 小时节流：`ensureLatestVersion` 自己会决定要不要请求，
         拿到版本后由 `notified` 保证「每个新版本只提示一次」。这里若再加一道
         `shouldCheck`，试用码用户启动时那次 refresh 刚写热缓存，更新提示会
         被误判成「刚查过」而永远不出现。 */
      await new Promise<void>((done) => window.setTimeout(done, 4_000));
      if (this.closed) return;
      /* 与试用码判定共用同一次请求（24 小时内复用缓存）。后台这条路要给足
         预算：三条源依次试，GitHub 直连不通时只有 45 秒档才轮到反代与码云；
         判定路径那 3 秒是「别让用户等」，这里才是「一定要拿到」。 */
      const latest = await ensureLatestVersion(Date.now(), BUDGET_MS);
      if (!latest) return;
      /* 启动早期网络未必就绪，revalidateLicense 那次可能没拿到；这里拿到后
         同步给授权判定，并重绘一次让「需要联网」的试用状态及时恢复。 */
      setLatestVersion(latest);
      /* 试用码的状态行可能从「需要联网」变成「已激活」，书架也可能要长出
         更新提示条：重绘一次，用户不用关掉页面再打开。 */
      notifyShell();
    }

    /**
     * 试用到期前一天的提醒（2026-11-22，作者点单的第 2 条增强）。
     *
     * 只在「还剩 1 天、真的解锁着」时提示一次；按到期时间记账，换一枚新
     * 试用码会重新提示（新 exp ≠ 旧 exp）。不弹窗，只出几秒通知。
     *
     * 存不下（隐私模式 / quota）就每次启动都提示：宁可多提示一次，
     * 也别让用户第二天突然被锁还不知道为什么。
     */
    private warnTrialRemaining(): void {
      const v = entitlement();
      if (!v.trial || !v.unlocked || v.trialDaysLeft > 1) return;
      const key = 'bz-reader:trial-warned';
      try {
        if (window.localStorage.getItem(key) === String(v.exp)) return;
        window.localStorage.setItem(key, String(v.exp));
      } catch {
        /* 存不下不算错：本次仍提示 */
      }
      notify(t('notice.trial.warn', { days: Math.max(1, v.trialDaysLeft) }), 'info');
    }

    /**
     * 停用名单的后台看守（2026-11-22）。
     *
     * **只在启动时查一次**，而且 24 小时内不重复（节流在 data/revoked 里，
     * 靠本地记下的 `checkedAt`）。反复启停、切库、插件重载都不会把两个
     * CDN 当接口刷。
     *
     * 命中只做两件事：把「这枚码已停用」的人话提示出来（不弹窗、不打断
     * 阅读），并让界面重绘（书架、设置页、解锁层立刻变成基础版）。码本身
     * 不删——解封后下次启动自动恢复。
     *
     * 想立刻生效走设置页的「核对」按钮（`recheckRevoked`），那条路 force。
     */
    private watchRevoked(): void {
      const code = entitlement().license;
      if (!code) return;
      void refreshRevoked(code)
        .then((verdict) => {
          if (this.closed) return;
          /* 命中 / 解封都记一笔给 bz 的探针：它读的是 data.json，读不到内存。
             判定本身仍走 data/revoked 的本地标记，这里只是留痕。 */
          if (verdict === 'hit') noteRevoked();
          else if (verdict === 'clear') clearRevokedMark();
          if (verdict !== 'hit') return;
          const id = entitlement().licenseId ?? '';
          notify(t('notice.license.revoked', { id }), 'error');
          notifyShell();
        })
        .catch(() => {
          /* 拉名单失败什么都不说：离线用户不该被打扰 */
        });
    }

    /**
     * 设置页「核对」按钮：跳过 24 小时，立刻拉一次。
     *
     * 三种结果各给人话：命中（停用）、没有（正常，可能顺带把之前误判的解封了）、
     * 拉不到（网络）。不管哪种都重绘——用户点它就是为了看到新状态。
     */
    async recheckRevoked(): Promise<'hit' | 'clear' | 'unknown' | 'skipped'> {
      const code = entitlement().license;
      if (!code) return 'unknown';
      const verdict = await refreshRevoked(code, { force: true });
      if (verdict === 'hit') {
        noteRevoked();
        const id = entitlement().licenseId ?? '';
        notify(t('notice.license.revoked', { id }), 'error');
      } else if (verdict === 'clear') {
        clearRevokedMark();
        notify(t('notice.license.rechecked'));
      } else {
        notify(
          t(
            revokedLastFailure() === 'offline'
              ? 'notice.license.recheckOffline'
              : 'notice.license.recheckSource',
          ),
          'error',
        );
      }
      notifyShell();
      return verdict;
    }

    /* ── 承载入口 ── */

    /**
     * 打开书架（中心 tab，单例）：已经有书架 tab 就切页并 reveal。
     *
     * 桌面与移动端同一条路：手机上的中心 tab 就是这个 tab。
     * 以前移动端另开一个全屏 Modal，等于同一页 UI 维护两种开法，
     * 而且从书架点进书之后还得再收一层弹窗。
     */
    openStudy(page: StudyPage = 'library'): void {
      /* 进书架先核对一次「文件还在不在」：只查已登记路径，不扫全库。
         不做这一步，外面删了文件，书架要到用户点开才报错。 */
      if (page === 'library') this.maybeReconcile();
      /* 进页规则只写一处，四个入口共用：
           · 页签页 → 返回目标指向自己
           · 子页   → 返回目标停在上一个页签页
           · 搜索   → 清空上次的词（范围已固定：书架全库、书内弹窗本书） */
      const cur = getState().studyPage;
      const patch: Partial<ShellState> = { studyPage: page };
      if (isStudyTab(page)) patch.studyBack = page;
      else if (isStudyTab(cur)) patch.studyBack = cur;
      if (page === 'search') {
        patch.searchKw = '';
        patch.searchScope = 'all';
        /* 上一轮的正文结果与在跑的扫描都属于上一个词，进页先收干净 */
        resetBodySearch();
      }
      setState(patch);
      const ws = this.app.workspace;
      const opened = ws.getLeavesOfType(VIEW_TYPE_STUDY)[0];
      if (opened && opened.view instanceof StudyView) {
        opened.view.setPage(page);
        void ws.revealLeaf(opened);
        return;
      }
      /* DeferredView（工作区恢复 / 插件重载后的占位）不是 StudyView 实例，
         但 getViewType 认得出类型。以前直接 detach，等于把用户上次打开的书架
         tab 静默关掉；现在就地 setViewState 让它实例化，再 reveal（A-11）。 */
      if (opened && isDeferredViewOf(opened.view, VIEW_TYPE_STUDY)) {
        void opened.setViewState({ type: VIEW_TYPE_STUDY, active: true }).then(() => {
          const view = opened.view;
          if (view instanceof StudyView) view.setPage(page);
          void ws.revealLeaf(opened);
        });
        return;
      }
      if (opened) opened.detach(); // 旧类实例（热重载后残留）直接换掉
      const leaf = ws.getLeaf('tab');
      void leaf.setViewState({ type: VIEW_TYPE_STUDY, active: true }).then(() => ws.revealLeaf(leaf));
    }

    /** 书架入口（ribbon / 协议 / 命令都走它） */
    openShelf(): void {
      this.openStudy('library');
    }

    openSearch(): void {
      setState({ overlay: { kind: 'search' } });
    }

    /**
     * 按意思搜全库（2026-11-10）。
     *
     * 与跨书全文搜索并列：那边逐本扫字面，这边一次嵌入 + 画像余弦。
     * 结果面板上点一条 → 打开那本书 → 用这一段开头在书内再搜一次定位。
     */
    openSemanticSearchPanel(): void {
      if (!requireCap('semantic')) return;
      openSemanticPanel({
        app: this.app,
        books: this.repo.all().filter((b) => !(b.fileRef as { fileMissing?: boolean }).fileMissing),
        settings: this.cfg.settings,
        onJump: (book, hit) => void this.jumpIntoBook(book, hit.chunk),
      });
    }

    /**
     * 打开书并用一段字定位。
     *
     * 语义命中里没有 CFI（画像只存章节与原文），只能拿这一段的开头在书内
     * 再搜一次——定位交给已有的全文搜索，不另造一套坐标。
     *
     * 2026-11-17 真机（依据仍跳错）：改成**先到章、再章内找**。
     * 来源的原文取自块开头，切块有 overlap 时那一段可能是上一章尾巴；
     * 全书搜索按章名挑不中时，以前会退回「全书第一条」——点附录跳到
     * 第九章的注释就是这么来的。现在目标章搜不到就停在章首，章永远是对的。
     * PDF 没有「章名」这一层（来源写的是「第 N 页」），仍走原来的全书搜索。
     */
    async jumpIntoBook(book: ReaderBook, snippet: string, chapter = ''): Promise<void> {
      await this.openBook(book);
      /* 按书号直接找那个视图：刚 openBook 完 activeLeaf 可能还是旧的，
         走 activeReader 会拿到另一本书、然后静默什么都不做。 */
      const view =
        this.app.workspace
          .getLeavesOfType(VIEW_TYPE_READER)
          .map((l) => l.view)
          .find(
            (v): v is ReaderView => v instanceof ReaderView && v.currentBookId === book.id,
          ) ?? null;
      if (!view) return;
      const kw = jumpKey(snippet);
      const name = chapter.trim();
      if (!kw) {
        /* 只有章名（老来源）：落到那一章开头，至少还在那一章 */
        if (name) view.goToChapter(name);
        return;
      }

      /* EPUB：直接在目标章里搜（显式给章序号）。
         不先跳章再搜——跳完 `chapterIndex` 往往还没刷新，章内搜会搜回
         上一章（真机：点附录落到第九章的注释）。章名找不到（老记录 /
         目录改名）才走下面的全书兜底。 */
      if (name && !view.isPdf) {
        const index = view.chapterIndexOf(name);
        if (index >= 0) {
          let hit: TextHit | undefined;
          try {
            hit = (await view.searchText(kw, { chapterOnly: true, index }))[0];
            /* 长词搜不到：多半是原文里断行 / 标点与书里不同，缩到前半句再试一次 */
            if (!hit && Array.from(kw).length > 12) {
              const half = Array.from(kw).slice(0, Math.ceil(Array.from(kw).length / 2)).join('');
              hit = (await view.searchText(half, { chapterOnly: true, index }))[0];
            }
          } catch {
            hit = undefined;
          }
          if (hit?.cfi) {
            view.jumpTo(hit.cfi);
            return;
          }
          /* 本章里没这句：落到章首，章至少是对的 */
          view.goToChapter(name);
          notify(t('notice.jump.chapterOnly'));
          return;
        }
      }

      /* PDF 没有「章名」：来源写的是「第 N 页」，不能拿它去配章节标签，
         所以给它一个空章名——pickChapterHit 会退回第一条（原来的行为，
         再用定位串落到那一页）。EPUB 维持「目标章没有就不跳」。 */
      const pickName = view.isPdf ? '' : name;
      let hit: TextHit | undefined;
      try {
        hit = pickChapterHit(await view.searchText(kw), pickName);
      } catch {
        hit = undefined;
      }
      /* 长词搜不到：多半是原文里断行 / 标点与书里不同，缩到前半句再试一次 */
      if (!hit && Array.from(kw).length > 12) {
        const half = Array.from(kw).slice(0, Math.ceil(Array.from(kw).length / 2)).join('');
        try {
          hit = pickChapterHit(await view.searchText(half), pickName);
        } catch {
          hit = undefined;
        }
      }
      if (hit?.cfi) {
        view.jumpTo(hit.cfi);
        return;
      }
      /* 找不到：说一句，别静默停在原页（用户会以为「点了依据没反应」） */
      if (name) view.goToChapter(name);
      notify(t('notice.jump.notFound'));
    }

    openTocSidebar(tab?: SideTab): void {
      const ws = this.app.workspace;
      const opened = ws.getLeavesOfType(VIEW_TYPE_TOC)[0];
      if (opened && opened.view instanceof SideView) {
        if (tab) opened.view.setTab(tab);
        /* 只 expand 是「把侧栏拉开」，但拉开的可能是文件树那一页，甚至这个
           leaf 被拖到了右侧栏。revealLeaf 会展开它所在的分栏并把它激活。 */
        void ws.revealLeaf(opened);
        ws.leftSplit?.expand?.();
        return;
      }
      /* 同 openStudy：DeferredView 认类型就复用，不要 detach 重建（A-11） */
      if (opened && isDeferredViewOf(opened.view, VIEW_TYPE_TOC)) {
        void opened.setViewState({ type: VIEW_TYPE_TOC, active: true }).then(() => {
          if (tab && opened.view instanceof SideView) opened.view.setTab(tab);
          void ws.revealLeaf(opened);
        });
        ws.leftSplit?.expand?.();
        return;
      }
      if (opened) opened.detach();
      const leaf = ws.getLeftLeaf(true);
      if (!leaf) return;
      void leaf.setViewState({ type: VIEW_TYPE_TOC, active: true }).then(() => {
        if (tab && leaf.view instanceof SideView) leaf.view.setTab(tab);
        moveLeafToTop(leaf);
      });
      ws.leftSplit?.expand?.();
    }

    /**
     * 收掉目录侧栏（手机上从侧栏跳转完之后自动收抽屉）。
     *
     * 从 leaf 自己的 parent 链找到它所在的可收容器直接收——移动端是
     * WorkspaceMobileDrawer，桌面是 WorkspaceSidedock，两者都有
     * `collapsed` + `collapse()`。这样天然知道 leaf 在哪一侧，不再靠
     * `closest('.mod-right-split')` 猜左右：那套猜测在移动端抽屉 DOM 上
     * 不可靠，正是「点目录跳得动、侧栏却关不掉」的根因（真机复现）。
     * 找不到容器时回退到 left/rightSplit 兜底。
     *
     * 桌面通常不会被调（侧栏常驻是正常形态），但走同一套逻辑也正确。
     */
    closeTocSidebar(): void {
      const ws = this.app.workspace;
      const leaf = ws.getLeavesOfType(VIEW_TYPE_TOC)[0];
      const panel = findCollapsibleAncestor(leaf);
      if (panel) {
        panel.collapse();
        return;
      }
      /* 兜底：parent 链异常时仍按老办法收一次，别让抽屉留在那 */
      const el = (leaf?.view as unknown as { containerEl?: HTMLElement } | undefined)?.containerEl;
      const onRight = !!el?.closest?.('.mod-right-split');
      if (onRight) ws.rightSplit?.collapse?.();
      else ws.leftSplit?.collapse?.();
    }

    async openBook(book: ReaderBook, cfi?: string, query?: string): Promise<void> {
      /* 漫画模式 2026-11-15 从「探索中」转正：CBZ 除了「更多格式」那道门，
         还必须过自己的 manga 能力位。只靠 fullFormats 会把整套漫画阅读器
         白送给基础版（2026-11-13 剪藏成书就是这么漏的）。放在格式门之前，
         被拦时弹层高亮的是用户刚点开的「漫画模式」那一行。 */
      if (book.fileRef.format === 'cbz' && !requireCap('manga')) return;
      // 多格式属于高级能力：升级前导入的 mobi / azw3 也要拦住，
      // 否则「书架里能点开」就等于绕过付费门。
      // PDF 2026-11-10 起在对照表里单独成段，所以点开 PDF 要把视线引到那一段，
      // 不再落到「更多格式」那一行（用户点的是 PDF，弹层不该指着一行说 Kindle）。
      if (!BASE_FORMATS.includes(book.fileRef.format) && !can('fullFormats')) {
        setState({
          overlay: { kind: 'unlock', mode: unlockModeFor(book.fileRef.format), text: book.fileRef.format },
        });
        return;
      }
      /* 剪藏成书 2026-11-22 下放基础版：老版本建的书、切回基础版之后
         留着的那本书，现在都能照常打开，不再走解锁弹层。 */
      /* 文件不在了：不进阅读视图、不抛底层错误，直接开「重新定位」弹层。
         顺手把失联标记写上，书架下一次重绘就压暗封面、显示角标。
         剪藏本是虚拟书（没有文件），不走这条。 */
      if (!book.meta.clipBook && !this.app.vault.getAbstractFileByPath(book.fileRef.vaultPath)) {
        book.fileRef.fileMissing = true;
        book.updatedAt = Date.now();
        this.store.touch();
        setState({ overlay: { kind: 'missing', bookId: book.id } });
        return;
      }
      /* 双击书卡 / 连点搜索结果会开两次（P1-14）：EPUB 被解析两遍（手机上内存
         直接翻倍），两个视图往同一份 book 对象写进度和 sessions——进度来回跳、
         阅读时长重复计。按 bookId 去重，第二次直接忽略。 */
      if (this.opening.has(book.id)) return;
      this.opening.add(book.id);
      try {
        setState({ bookId: book.id });
        const ws = this.app.workspace;
        const all = ws.getLeavesOfType(VIEW_TYPE_READER);
        const opened = all.find(
          (l) => l.view instanceof ReaderView && l.view.currentBookId === book.id,
        );
        if (opened) {
          if (cfi) void (opened.view as ReaderView).jumpTo(cfi);
          /* 同一本书开着时再点一条跨书搜索结果：词也要重新标上 */
          if (query) (opened.view as ReaderView).highlightQuery(query, cfi);
          await ws.revealLeaf(opened);
          // 书已经有 tab 在：阅读视图不会重发 relocate，目录得手动切过来
          (opened.view as ReaderView).activate();
          return;
        }
        /* 工作区里可能留着一个还没绑定书目的阅读 leaf（上次会话 / 插件重载留下的空壳）。
           这种空壳不能直接复用：对「同类型」的 leaf 再 setViewState，Obsidian 会
           认为类型没变而不再把 state 交给视图，结果就是开着 tab 却什么也没挂上。
           干脆把它收掉，下面开一个新的。
           **必须判 instanceof**：以前用 `as ReaderView` 强转后直接读
           `currentBookId`，后台延迟视图（DeferredView）根本没有这个字段，
           falsy 就被 detach——用户上次会话恢复出来的阅读 tab 就这么静默关掉了。 */
        for (const l of all) {
          if (l.view instanceof ReaderView && !l.view.currentBookId) l.detach();
        }
        const leaf = ws.getLeaf('tab');
        await leaf.setViewState({
          type: VIEW_TYPE_READER,
          active: true,
          state: { bookId: book.id, ...(cfi ? { cfi } : {}), ...(query ? { query } : {}) },
        });
        await ws.revealLeaf(leaf);
      } finally {
        this.opening.delete(book.id);
      }
    }

    /**
     * 从位置链接跳到原文。
     * 开书交给 openBook，定位交给阅读视图的三级降级（CFI → 原文片段 → 百分比）。
     *
     * 2026-11-22：导出整本摘录下放基础版，但「从双链点回原书」仍是高级版
     * （bilink）。只拦**带定位**的链接——纯书名链接是「打开这本书」，阅读
     * 本身免费；带 CFI / 原文片段 / 百分比的才是在跳回具体那一句。
     * 被拦时先把书架叫出来：弹层画在书架里，用户可能正从笔记里点过来。
     */
    async openFromTarget(target: LinkTarget | null): Promise<void> {
      if (!target) return;
      const located = Boolean(target.cfi || target.text) || target.pct !== undefined;
      if (located && !can('bilink')) {
        this.openStudy('library');
        setState({ overlay: { kind: 'unlock', mode: 'bilink' } });
        return;
      }
      const book = this.repo.byId(target.bookId) ?? this.repo.all().find((b) => b.id === target.bookId);
      if (!book) {
        notify(t('notice.link.bookMissing'));
        return;
      }
      setState({ bookId: book.id });
      await this.openBook(book);
      const leaf = this.app.workspace
        .getLeavesOfType(VIEW_TYPE_READER)
        .find((l) => (l.view as ReaderView).currentBookId === book.id);
      if (!leaf) return;
      const ok = await (leaf.view as ReaderView).locateFromLink(target);
      if (!ok) notify(t('notice.link.cfiMiss'), 'info');
    }

    /* ── 内部 ── */

    /**
     * 把书文件扩展名绑到阅读视图。
     *
     * 不绑的话，笔记里 `[[书.epub]]` 点下去 Obsidian 只会说「无法打开此文件」。
     *
     * **`.txt` 故意不绑**：Obsidian 原生就把它当纯文本笔记编辑，抢过来会让用户
     * 所有 txt 笔记一打开就变阅读器。txt 书的双链在阅读视图里照样由
     * post-processor 接管，只是 Live Preview 里点不到。
     *
     * 其余扩展名逐个 try：也可能被别的阅读器插件先注册，抢占时
     * `registerExtensions` 会抛，跳过一个不影响其余。
     */
    private registerBookFileExtensions(): void {
      for (const fmt of PRO_FORMATS) {
        /* .txt 原生是纯文本笔记；.base 原生是 Obsidian Bases 界面。抢注哪一个都会
           让用户失去原来的打开方式：base 书只通过「加入书架」/导入面板扫描入库。 */
        if (fmt === 'txt' || fmt === 'base') continue;
        try {
          this.registerExtensions([fmt], VIEW_TYPE_READER);
        } catch {
          /* 已被占用：这个格式走 obsidian:// 那条路 */
        }
      }
    }

    private async continueReading(): Promise<void> {
      const recent = this.repo.recent(1)[0];
      if (!recent) {
        notify(t('notice.noReadBook'), 'info');
        this.openStudy('library');
        return;
      }
      await this.openBook(recent);
    }

    /** 导入也是一整页（S1 定稿）：旧 modal 与浮层里那套已经合并掉了 */
    private openImportPanel(): void {
      this.openStudy('import');
    }

    /** 书架页把导入页挂进来；返回的拆卸函数由 ShelfPanel 在换页时调用 */
    private mountImportPage(host: HTMLElement): () => void {
      return mountImport(host, {
        app: this.app,
        repo: this.repo,
        store: this.store,
        formats: this.formats(),
        onDone: () => {
          notifyShelf();
          notifyShell();
        },
        onExit: () => this.openStudy('library'),
      });
    }

    /** 上次核对「文件还在不在」的时间：打开书架时最多每 30 秒查一次 */
    private reconciledAt = 0;

    /**
     * 轻量核对：只看已登记路径还在不在，不扫全库、不算指纹。
     *
     * rename/delete 事件能把大多数变化实时告诉书架；这里兜底的是插件停用
     * 期间、或 Obsidian 外部改动（同步盘直接删文件）漏掉的事件。
     */
    private maybeReconcile(): void {
      const now = Date.now();
      if (now - this.reconciledAt < 30_000) return;
      this.reconciledAt = now;
      let changed = false;
      for (const b of this.repo.all()) {
        if (b.archivedAt) continue;
        /* 虚拟书没有文件路径，按文件存在性判会永远「失联」 */
        if (b.meta.clipBook) {
          if (b.fileRef.fileMissing) {
            b.fileRef.fileMissing = false;
            changed = true;
          }
          continue;
        }
        const ok = !!this.app.vault.getAbstractFileByPath(b.fileRef.vaultPath);
        if (b.fileRef.fileMissing === !ok) continue;
        b.fileRef.fileMissing = !ok;
        changed = true;
      }
      if (!changed) return;
      this.store.touch();
      notifyShelf();
      notifyShell();
    }

    /**
     * v1→v2 指纹后台升级（2026-11-21）：逐本重算全书 SHA-256，成功才替换，
     * 失败保留旧值下次再试。一次升级完统一写盘，不每本写。启动、手动同步、
     * 打开导入面板三处都会调，幂等——已是 v2 的书不会再算。
     */
    private async upgradeFingerprintsInBackground(): Promise<void> {
      try {
        const upgraded = await upgradeFingerprints(this.app, this.repo.all());
        if (upgraded) {
          this.store.touch();
          notifyShelf();
        }
      } catch (e) {
        /* 升级是后台增强，失败绝不能挡启动/同步。 */
        console.warn('[bz-reader] fingerprint upgrade failed:', e);
      }
    }

    /**
     * 文件右键菜单选中的路径 → 登记进书架。
     *
     * 与导入页同一条路：先补老记录的指纹（不然查重对升级前的数据无效），
     * 逐本算指纹查重、确认后补书目，落盘再广播。归档书在这里复活（进度划线
     * 接回），同内容的副本只留一条记录。
     */
    private async addPathsToShelf(paths: string[]): Promise<void> {
      await backfillFingerprints(this.app, this.repo.all());
      const created: ReaderBook[] = [];
      let revived = 0;
      let skipped = 0;
      try {
        for (const path of paths) {
          const fmt = formatOf(path);
          if (!fmt) continue;
          const file = this.app.vault.getAbstractFileByPath(path);
          const size = file ? (file as { stat?: { size?: number } }).stat?.size ?? 0 : 0;
          const fp = await readFingerprint(this.app, path, size);
          const res = this.repo.ensure(path, fmt, size, fp ?? undefined);
          if (res.pathChanged && !this.app.vault.getAbstractFileByPath(res.book.fileRef.vaultPath)) {
            this.repo.relocate(res.book, path);
          }
          if (res.created) created.push(res.book);
          else if (res.revived) revived += 1;
          else skipped += 1;
        }
        await fillBookMetas(this.app, created);
        this.store.touch();
        await this.store.flush();
      } catch (e) {
        notify(t('notice.import.failed', { why: (e as Error)?.message || t('common.unknownError') }), 'error');
        return;
      }
      notifyShelf();
      notifyShell();
      if (created.length) notify(t('notice.import.done', { n: created.length }), 'success');
      if (revived) notify(t('notice.book.revived', { n: revived }), 'success');
      if (skipped) notify(t('notice.import.skipped', { n: skipped }), 'info');
    }

    /** 文件右键菜单选中的路径 → 移出书架（归档，数据全留，重新加入可复活） */
    private removePathsFromShelf(paths: string[]): void {
      const books: ReaderBook[] = [];
      for (const path of paths) {
        const b = this.repo.byPath(path);
        if (b && typeof b.archivedAt !== 'number') books.push(b);
      }
      if (!books.length) return;
      for (const b of books) this.repo.archive(b);
      this.store.touch();
      notifyShelf();
      notifyShell();
      notify(t('notice.book.archivedN', { n: books.length }));
    }

    private async syncShelf(): Promise<void> {
      /* v1→v2 指纹升级：与下面的「补新书」分开——只读已有记录，不改书架结构 */
      await this.upgradeFingerprintsInBackground();
      /* 扫描用「这个包能认的全部格式」，而不是「当前已解锁的格式」。
         否则一旦没解锁，mobi 书会直接从书架上消失——用户会以为书被插件删了。
         真正的门控放在 openBook：看得见、点得开提示，比凭空少几本书好得多。 */
      const files = scanVault(this.app, PRO_FORMATS);
      /* 先认「改名/移动」：同格式、同字节数、当前路径已消失的旧记录，就地换路径。
         不做这一步的话，改个文件名就等于换了一本书——进度、划线、深链全留在
         那条被标成 fileMissing 的幽灵记录上。
         只处理**没有指纹、也没归档**的记录：有指纹的交给下面的指纹匹配，
         免得「同大小猜路径」把它认到另一本书上；归档的不自动回架。 */
      for (const move of planRelocations(
        this.repo.all().filter((b) => !b.fileRef.fingerprint && !b.archivedAt),
        files,
      )) {
        this.repo.relocate(move.book, move.to);
      }
      const existing = new Set(files.map((f) => f.path));
      const fresh: ReaderBook[] = [];
      for (const f of files) {
        const fmt = formatOf(f.path) as BookFormat;
        const known = this.repo.byPath(f.path);
        /* 归档书不因为「文件还在」就自己回架：回架只能由用户导入/加入触发 */
        if (known?.archivedAt) continue;
        /* 有指纹且文件大小没变：不用再读文件。大小变了说明用户把这本书换成
           了新版本，必须重算指纹——ensure() 会归档旧书、新书另起，进度不串。 */
        if (known && !needsFingerprintRecheck(known.fileRef, f.size)) continue;
        /* v2 全书指纹，无大小上限；读失败才退回按路径去重 */
        const fp = await readFingerprint(this.app, f.path, f.size);
        const { book, created, pathChanged } = this.repo.ensure(f.path, fmt, f.size, fp ?? undefined);
        /* 指纹命中的是另一条路径上的旧记录（文件改名/移动后重新扫到）：把记录挪过来。
           旧路径还在时不动——同一内容的另一份副本不应该让记录每次扫描来回跳。 */
        if (
          pathChanged &&
          !this.app.vault.getAbstractFileByPath(book.fileRef.vaultPath)
        ) {
          this.repo.relocate(book, f.path);
        }
        if (created) fresh.push(book);
      }
      this.repo.markMissing(existing);
      this.store.touch();
      /* 重扫之后收藏/分组要从书里重新灌一遍：同步来的新书可能带 favorite，
         只靠启动那一次 hydrate 会让它到下次重启才显示星标。 */
      hydrateLibrary(this.repo.all(), this.store.get().goal, this.store.get().shelves);
      notifyShell();
      /* 新登记的书（拖进库里的那种）当场读一遍内嵌书目：和导入页同一条路。
         异步做，大书解 zip 不能挡住启动；写完再广播一次，书架自己换成真作者。 */
      if (fresh.length) {
        void fillBookMetas(this.app, fresh).then((n) => {
          if (!n) return;
          this.store.touch();
          void this.store.flush().catch(() => undefined);
          notifyShell();
        });
      }
    }

    private async autoOpenIfRequested(): Promise<void> {
      /* 调试入口：往 <数据目录>/debug-open.json 写一份，启动时读一次就删。
         读一次就删是有意的——误留一份在盘上，每次启动都会替用户开书，而他
         会以为插件坏了，还找不到是谁干的。
         1.0.0：先删再解析。原来解析失败会走 catch 把文件留在盘上，于是一份
         内容坏掉的文件会**每次启动都重试一遍**，控制台里什么都没有；现在坏
         文件同样只影响这一次，并在控制台留一行痕迹。 */
      const path = debugOpenPath(this.app);
      try {
        if (!(await this.app.vault.adapter.exists(path))) return;
        const text = await this.app.vault.adapter.read(path);
        await this.app.vault.adapter.remove(path);
        const raw = JSON.parse(text) as { command?: string; bookId?: string };
        console.warn('[bz-reader] debug-open 收到指令：', raw.command ?? '(空)');
        if (raw.command === 'open') this.openStudy();
        else if (raw.command === 'continue') await this.continueReading();
        else if (raw.command === 'book' && raw.bookId) {
          const book = this.repo.byId(raw.bookId);
          if (book) await this.openBook(book);
        }
      } catch (e) {
        /* 调试入口失败不影响正常启动，但留一行：否则「文件写了没反应」无从查起 */
        console.warn('[bz-reader] debug-open 执行失败（文件已清掉）：', e);
        try {
          await this.app.vault.adapter.remove(path);
        } catch {
          /* 已经删掉 / 从来没建过 */
        }
      }
    }
  };
}

/** shell/state 的订阅（单独包一层，避免与 core/notice 的 notify 混淆） */
export { PLUGIN_ID };
