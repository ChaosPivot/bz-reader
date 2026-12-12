/* ============================================================
 * bz-reader · 书架面板（shell/shelf-panel.ts）
 *
 * 「书架」是一个中心 ItemView，内部四页：书库 / 笔记 / 统计 / 设置。
 * 为什么是中心 tab 而不是侧栏：封面墙要宽，侧栏那 300px 只能放三列，
 * 书名被截成两行还认不出是哪本。侧栏留给「书的坐标」（目录/书签/划线/AI），
 * 两者各干各的事，不再互相将就。
 *
 * 渲染策略：全量 innerHTML + 事件委托（与其它视图一致），
 * 代价是重绘丢焦点，所以下面专门记焦点与滚动位置。
 * ============================================================ */
import { isCompactLibrary, isMobileShell } from '../core/mobile';
import { TAP_LONG_PRESS_MS, TAP_MENU_PRESSURE_MS, TAP_SLOP_PX } from '../core/tap';
import { closeStudyMoreMenu, dispatchAction, dispatchInput } from './actions';
import { registerPanelEsc, unregisterPanelEsc } from '../core/esc-manager';
import { getState, searchScopeOf, setState, setStateQuiet, subscribe, type StudyPage } from './state';
import { getShellSource, shellPrefs, shelfBooksFor, subscribeShellSource } from './source';
import { studyShell } from './render/study';
import { searchResultsHtml } from './render/search';
import { RT } from './runtime';
import { kickBodySearch } from './search-run';
import { noteSemanticInput } from './search-semantic';
import { buildShelfPage, reviewTabVisible, shelfRenderKey } from './shelf-page';
import { liveUpdateBanner, updateBannerHtml } from './update-banner';
import { findReviewApi } from '../data/review-bridge';
import { hydrateCovers } from './covers';
import { hydrateToolbarIcons } from './toolbar-icons';
import { hydrateToolbarDrag } from './toolbar-drag';
import { focusSelector, type FocusMemo } from './focus-memo';
import { bindRangeTouch } from './range-touch';
import { setHtml } from '../ui/dom';
import { applySettingsFocus, takeSettingsFocus } from './settings-focus';

export class ShelfPanel {
  private root: HTMLElement | null = null;
  private unsubscribe: (() => void) | null = null;
  private offSource: (() => void) | null = null;
  private scrollTop = 0;
  /** 长按菜单弹出后，抑制紧随其后的合成 click（P3-17） */
  private suppressClickUntil = 0;
  private focusMemo: FocusMemo | null = null;
  private painted = false;
  /** 上一次渲染的页；换页要重置滚动位置 */
  private lastPage: StudyPage | null = null;
  /** 导入页的拆卸函数：换页或离开时调用，别把监听留在 DOM 上 */
  private teardownImport: (() => void) | null = null;
  /** 复习页的拆卸函数：Review 的 embedInto 返回值，换页 / 离开时调用（幂等） */
  private teardownReview: (() => void) | null = null;
  /** 更新日志只在第一次画到书库页时问一次（判重与记账在插件侧） */
  private changelogAsked = false;
  /** 上一次用的筛选行形态；只在跨过阈值时重绘，避免 resize 抖动 */
  private compact: boolean | null = null;
  /** 正文命中到达时「只换命中列表」的回调；离开搜索页 / 销毁时摘掉 */
  private hitlistCb: (() => void) | null = null;
  /** 上一次重绘的内容指纹（D4）：一样就不画 */
  private lastKey = '';
  /** 移动端滑块的触摸接管（桌面返回空函数，见 shell/range-touch.ts） */
  private rangeTouchOff: (() => void) | null = null;
  /** 三点菜单的「点外面收起」监听（与 Review 的更多菜单同一口径） */
  private moreOutsideBound = false;
  /** 设置页拖动排序：正在拖的动作名（dragstart 记、drop / dragend 清） */
  private tbDragFrom = '';
  /** 页面挂载钩子的清理函数（长列表 observer）；重绘 / 销毁时先调用 */
  private pageCleanup: (() => void) | null = null;
  /** 书架 leaf 是否是当前活动页：多选时只有活着的书架才能收住宿主底栏 */
  private leafActive = false;

  /** @param host 挂载点，ItemView 传 contentEl */
  constructor(private host: HTMLElement) {}

  mount(): void {
    this.host.addClass('bzs-shell-wrap');
    this.root = this.host.createDiv({ cls: `bzs-shell${isMobileShell() ? ' is-mobile' : ''}` });
    this.bind();
    this.rangeTouchOff = bindRangeTouch(this.root);
    this.render();
    /* 首帧可能还没参与布局：clientWidth 为 0 时按摊开画了。
       下一帧量到真实宽度，该收就重画一次（手机上不能停在下拉之外的样子）。 */
    window.requestAnimationFrame(() => this.onResize());
    this.unsubscribe = subscribe(() => this.render());
    /* 视图可能比插件先活：Obsidian 恢复布局时插件还没注入数据源，
       那一次 render 是空跑，而状态订阅此后未必再被触发——书架就一直空着。
       数据源一到就得自己补画一次。 */
    this.offSource = subscribeShellSource(() => this.render());
  }

  /**
   * 这块有多宽就摆多少：书库筛选行摊开还是收成下拉，**只问宽度**。
   *
   * 以前按 `isMobileShell()` 判，桌面验收开着 force-mobile 时，1725×1152
   * 的窗口也被当成手机，整行收成四个下拉——「能放得下却收起来了」。
   */
  private wantCompact(): boolean {
    return isCompactLibrary(this.host.clientWidth);
  }

  /** 窗口 / 侧栏宽度变了：只有跨过 1000px 那道线才重画 */
  onResize(): void {
    if (this.wantCompact() !== this.compact) this.render();
  }

  destroy(): void {
    this.clearHostNavbar();
    this.leafActive = false;
    this.pageCleanup?.();
    this.pageCleanup = null;
    this.teardownSubPage();
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.offSource?.();
    this.offSource = null;
    if (this.moreOutsideBound) {
      document.removeEventListener('click', this.onDocClickCloseMore, true);
      this.moreOutsideBound = false;
    }
    unregisterPanelEsc('bzr-shelf-more-menu');
    closeStudyMoreMenu();
    this.rangeTouchOff?.();
    this.rangeTouchOff = null;
    if (this.hitlistCb) {
      RT.body.listeners.delete(this.hitlistCb);
      RT.semantic.listeners.delete(this.hitlistCb);
    }
    this.hitlistCb = null;
    /* 监听挂在 host 上（宿主 contentEl 活得比面板久），摘不掉也不能再管事：
       先摘掉自己那层 root，旧监听进来一律按「目标不在树里」丢弃（D3）。 */
    this.root?.remove();
    this.root = null;
    this.lastKey = '';
    this.host.empty();
  }

  /** 外部切页（命令面板 / 侧栏「换书」等）。改状态即可，订阅会触发重绘。 */
  setPage(page: StudyPage): void {
    setState({ studyPage: page });
  }

  private memoFocus(): void {
    const el = document.activeElement as HTMLElement | null;
    const role = el?.dataset?.role;
    if (!el || !role) {
      this.focusMemo = null;
      return;
    }
    const input = el as HTMLInputElement;
    this.focusMemo = {
      role,
      /* 设置页有四个 data-role="setting"，必须带上 data-k 才能找回同一个框；
         只按 role 会命中导出目录，AI 输入框就打不进第二个字。 */
      k: el.dataset.k,
      start: input.selectionStart ?? input.value.length,
      end: input.selectionEnd ?? input.value.length,
    };
  }

  private restoreFocus(): void {
    const memo = this.focusMemo;
    this.focusMemo = null;
    if (!memo) return;
    const el = this.root?.querySelector<HTMLInputElement>(focusSelector(memo.role, memo.k));
    if (!el) return;
    el.focus();
    try {
      el.setSelectionRange(memo.start, memo.end);
    } catch {
      /* range 型 input 不支持 setSelectionRange，忽略 */
    }
  }

  private memoScroll(): void {
    const body = this.root?.querySelector<HTMLElement>('.bzs-stubody');
    if (body) this.scrollTop = body.scrollTop;
  }

  /**
   * 多选胶囊的落位（2026-12-09）。
   *
   * 旧工具条长在 `.bzs-stubody` 里，跟着正文滚、窄屏还会换行——截图里的
   * 「已选 / 全选 / 归入分类 / 移出书架」被挤成两行正是这个原因。
   * 现在把它 append 到 `.bzs-studio`：绝对定位浮在底部，滚动时不动。
   * 同时给壳层挂 `.is-selecting`，让正文多留一条底，最后一行不被盖住。
   */
  private syncSelectChrome(root: HTMLElement | null = this.root): void {
    const studio = root?.querySelector<HTMLElement>('.bzs-studio') ?? null;
    const bar = studio?.querySelector<HTMLElement>('.bzs-libselbar') ?? null;
    if (studio && bar) {
      if (bar.parentElement !== studio) studio.appendChild(bar);
      studio.addClass('is-selecting');
    } else {
      studio?.removeClass('is-selecting');
    }
    this.syncHostNavbar();
  }

  /**
   * 手机端多选时收掉宿主底部导航（`.mobile-navbar`），把那条位置让给胶囊；
   * 退出多选或书架不再是活动页立即还原。只在手机端加类，桌面不受影响。
   */
  private syncHostNavbar(): void {
    const mobile = this.root?.classList.contains('is-mobile') ?? false;
    const selecting = mobile && this.leafActive && !!this.root?.querySelector('.bzs-libselbar');
    if (typeof document === 'undefined') return;
    document.body.classList.toggle('bzs-libselect', selecting);
  }

  /** 摘掉宿主底栏的让位类；插件卸载 / 面板销毁都走这里，单独兜底。 */
  private clearHostNavbar(): void {
    if (typeof document === 'undefined') return;
    document.body.classList.remove('bzs-libselect');
  }

  /** 书架 leaf 切走 / 切回：切走时不能继续占着宿主底栏 */
  setLeafActive(active: boolean): void {
    this.leafActive = active;
    this.syncHostNavbar();
  }

  render(): void {
    const root = this.root;
    if (!root || !getShellSource()) return;

    const state = getState();

    /* 复习页签可能因为关开关 / Review 被禁用或卸载而消失：还停在复习页时
       自动退回书库，别把用户留在一个没入口、没内容的空页上。 */
    if (state.studyPage === 'review' && !reviewTabVisible()) {
      setState({ studyPage: 'library' });
      return;
    }

    /* 导入页不参与重绘：扫描结果、勾选、筛选框内容都活在它自己的 DOM 里，
       业务数据一变（store.touch）就整页重建会把勾了一半的清单清空。
       真正的离开（换页）由 lastPage 判断。 */
    if (state.studyPage === 'import' && this.lastPage === 'import' && this.teardownImport) return;

    /* 第一次画到书库页：问一句要不要弹更新日志。
       放在这里而不是 openStudy，是因为工作区恢复时视图会自己 mount、
       不经过任何打开入口——那条路也得能弹。 */
    if (state.studyPage === 'library' && !this.changelogAsked) {
      this.changelogAsked = true;
      const src = getShellSource();
      if (src) {
        void src.maybeShowChangelog().then((shown) => {
          if (!shown) void src.maybeShowAnnouncement();
        });
      }
    }

    /* 「已归档」筛选看归档书，其余筛选看在架书；与全选 / 批量动作共用一份判断。 */
    const books = shelfBooksFor(state.libFilter);
    const compact = this.wantCompact();
    this.compact = compact;

    /* 内容指纹一样就不重画（D4）：状态每写一次都广播，浮层开关、侧栏页签、
       阅读器翻页都会走到这里，而画面一个字都不会变。
       更新提示条的有无也算指纹：点「忽略这一版」后 notified 变了，
       不把它算进来就会按旧指纹跳过重绘，条子一直挂着。 */
    const banner = liveUpdateBanner();
    const notice = banner ? updateBannerHtml(banner.current, banner.latest) : '';
    const baseKey = shelfRenderKey(state, books, compact);
    const key = baseKey ? `${baseKey}\u0001${notice ? '1' : '0'}` : '';
    if (key && key === this.lastKey) return;
    this.lastKey = key;

    /* 只有同一页内重绘才恢复滚动；换页要回到顶部。
       以前只判 `painted`（永不复位），从书库滚到一半切设置页会停在中间。 */
    const pageChanged = this.lastPage !== state.studyPage;
    this.memoScroll();
    this.memoFocus();

    const page = buildShelfPage(state, books, compact);
    const { body, counts, layer, reviewTab } = page;

    root.dataset.bzaccent = shellPrefs().accent;
    /* reviewTab 是第 5 个参数：页签是否列出由 shelf-page 现探算好，
       studyShell 保持纯函数（只认参数，不读设置、不探插件）。
       第 6 个是更新提示条，没有更新时是空串——壳层不自己判断。 */
    this.pageCleanup?.();
    this.pageCleanup = null;
    setHtml(root, studyShell(state.studyPage, body, counts, layer, reviewTab, notice));
    this.pageCleanup = page.afterMount?.(root) ?? null;
    /* 多选胶囊要从滚动正文里挪到壳层底部（见 syncSelectChrome）；
       必须在下面恢复 scrollTop 之前挪好，否则刚画完的一帧会多出一截底。 */
    this.syncSelectChrome(root);

    const scroller = root.querySelector<HTMLElement>('.bzs-stubody');
    if (scroller) {
      if (!pageChanged && this.scrollTop > 0) scroller.scrollTop = this.scrollTop;
      else scroller.scrollTop = 0;
    }
    this.lastPage = state.studyPage;
    this.painted = true;
    this.mountSubPage(state.studyPage);
    this.restoreFocus();
    this.bindHitlist(state.studyPage);
    /* 设置页「阅读页图标」每行标题前那枚图标是空壳，挂上之后补画：
       纯字符串渲染画不出宿主图标（见 toolbar-icons.ts）。「划词工具条」预览
       里还带 data-tip，图标模式下要挂同样的悬停气泡，所以走带气泡那个入口。 */
    hydrateToolbarIcons(root);
    /* 设置页「划词工具条」的预览按钮：补 draggable 与 data-k，拖动排序才认得出
       动作名（纯字符串渲染画不出来，见 shell/toolbar-drag.ts） */
    hydrateToolbarDrag(root);
    // 封面是异步的：先出的是色块，真封面到了就地换图（不重绘，否则滚动位置会跳）
    hydrateCovers(getShellSource()?.app, books, root);
    /* 「加入复习」没装时把用户送到设置页的「bz review」组：滚过去并闪一下。
       放在整页挂好之后——提前查 DOM 只会查到空。 */
    if (state.studyPage === 'settings') {
      const focus = takeSettingsFocus();
      if (focus) applySettingsFocus(focus);
    }
  }

  /**
   * 正文搜索是异步的：命中到达时只替换 `[data-role="hitlist"]`，
   * 不整页重绘——整页重绘会把正在打字的输入框换掉。
   */
  private bindHitlist(page: StudyPage): void {
    if (this.hitlistCb) {
      RT.body.listeners.delete(this.hitlistCb);
      RT.semantic.listeners.delete(this.hitlistCb);
    }
    this.hitlistCb = null;
    if (page !== 'search') return;
    this.hitlistCb = () => {
      const root = this.root;
      if (!root) return;
      const list = root.querySelector<HTMLElement>('[data-role="hitlist"]');
      if (list) setHtml(list, searchResultsHtml(getState().searchKw, searchScopeOf('shelf'), 'shelf'));
    };
    RT.body.listeners.add(this.hitlistCb);
    RT.semantic.listeners.add(this.hitlistCb);
  }

  /** 子页里需要真实 DOM 的那几个（导入、复习）挂进来 */
  private mountSubPage(page: StudyPage): void {
    /* render 每次 setHtml 都整页覆盖：旧 popup / 监听先拆再挂。
       Review 侧 mountInto 是幂等「挪动不重建」，重复挂不会长出第二份 UI。 */
    this.teardownSubPage();
    if (page === 'import') {
      const host = this.root?.querySelector<HTMLElement>('[data-role="importhost"]');
      const src = getShellSource();
      if (!host || !src) return;
      this.teardownImport = src.mountImport(host);
      return;
    }
    if (page === 'review') {
      const host = this.root?.querySelector<HTMLElement>('[data-role="reviewhost"]');
      const acts = this.root?.querySelector<HTMLElement>('[data-role="reviewacts"]');
      const app = getShellSource()?.app;
      const api = app ? findReviewApi(app) : null;
      if (!host || !acts || typeof api?.embedInto !== 'function') return;
      /* onClose 走统一状态出口：Review 里点关闭就回书库。
         cleanup 存成字段，离开复习页 / 销毁面板时调用（幂等）。 */
      this.teardownReview = api.embedInto(host, acts, () => setState({ studyPage: 'library' }));
    }
  }

  private teardownSubPage(): void {
    this.teardownImport?.();
    this.teardownImport = null;
    this.teardownReview?.();
    this.teardownReview = null;
  }

  /**
   * 事件是不是落在本面板之外。
   *
   * 订阅可以退订，`host` 上的委托监听退不掉（宿主 contentEl 活得比面板久，
   * 又没存监听句柄）。面板销毁后如果同一块 contentEl 上又挂了一个书架，
   * 旧监听会跟着新点击跑一遍——同一个动作派发两次，开书弹两层。
   * 判据用「目标在不在自己这层 root 里」：销毁后 root 为空，一律丢弃（D3）。
   */
  private outside(target: EventTarget | null): boolean {
    const root = this.root;
    if (!root || !target) return true;
    try {
      /* Review 面板以嵌入模式挂在本壳层里（.bzs-review-host），它自己的
         data-act 会冒泡到这里的委托：那类点击归 Review 自己处理，否则在
         Review 设置页点一次「更新日志」，Reader 也会跟着弹自己的日志。 */
      if ((target as HTMLElement).closest?.('.bzs-review-host, .bzrv-panel-frame')) return true;
      return !root.contains(target as Node);
    } catch {
      return true;
    }
  }

  /** 点三点菜单以外的任何地方都收起；按钮与菜单自身交给 more 分支处理 */
  private onDocClickCloseMore = (e: MouseEvent): void => {
    const t = e.target;
    if (t instanceof Element && (t.closest('.bzs-more-menu') || t.closest('.bzs-more-btn'))) return;
    closeStudyMoreMenu();
  };

  private bind(): void {
    const el = this.host;
    /* 与 Review 的更多菜单同款：菜单开着时 ESC 只收菜单，不关整页/弹层。
       这一层后注册，ESC 管理器从后往前判，优先级高于外层壳层。 */
    registerPanelEsc('bzr-shelf-more-menu', () => !!document.querySelector('.bzs-more-menu:not([hidden])'), () => {
      closeStudyMoreMenu();
    });
    if (!this.moreOutsideBound) {
      this.moreOutsideBound = true;
      document.addEventListener('click', this.onDocClickCloseMore, true);
    }
    el.addEventListener('click', (e) => {
      /* 长按菜单之后浏览器还会补发一次 click（P3-17）：不拦的话，
         菜单刚弹出来，紧接着又打开了「书籍详情」弹层把它盖住。 */
      if (Date.now() < this.suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (this.outside(e.target)) return;
      const target = e.target as HTMLElement;
      if (target.closest('.bzs-scrim') === target) return; // 遮罩点击由 overlay 层处理
      const hit = target.closest<HTMLElement>('[data-act]');
      if (!hit) return;
      e.preventDefault();
      dispatchAction(hit.dataset.act || '', hit, { repaint: () => this.render() });
    });

    /* 设置页「划词工具条」的拖动排序（2026-11-29）。
       预览条与清单行共用一套委托：行上带 data-k，预览按钮由 hydrateToolbarDrag
       补上 data-k 与 draggable。手机端没有 draggable，这里永远收不到 dragstart。 */
    el.addEventListener('dragstart', (e) => {
      if (this.outside(e.target)) return;
      const node = e.target instanceof HTMLElement ? e.target : null;
      const row = node?.closest<HTMLElement>('[data-k][draggable="true"]');
      if (!row) return;
      this.tbDragFrom = row.dataset.k ?? '';
      row.addClass('is-dragging');
      if (e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'move';
        /* 某些 Electron 版本不塞数据就不给 drop，塞一个占位即可 */
        e.dataTransfer.setData('text/plain', this.tbDragFrom);
      }
    });
    el.addEventListener('dragover', (e) => {
      if (!this.tbDragFrom || this.outside(e.target)) return;
      const node = e.target instanceof HTMLElement ? e.target : null;
      const row = node?.closest<HTMLElement>('[data-k]');
      if (!row || row.dataset.k === this.tbDragFrom) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    });
    el.addEventListener('drop', (e) => {
      const from = this.tbDragFrom;
      this.tbDragFrom = '';
      if (!from || this.outside(e.target)) return;
      const node = e.target instanceof HTMLElement ? e.target : null;
      const to = node?.closest<HTMLElement>('[data-k]')?.dataset.k;
      if (!to || to === from) return;
      e.preventDefault();
      /* 复用 dispatchAction 的 data-* 口径：造一个带 k / v 的临时节点 */
      const tmp = createEl('button');
      tmp.dataset.k = from;
      tmp.dataset.v = to;
      dispatchAction('tbdrag', tmp, { repaint: () => this.render() });
    });
    el.addEventListener('dragend', () => {
      this.tbDragFrom = '';
      this.root?.findAll('.is-dragging').forEach((n) => n.removeClass('is-dragging'));
    });

    /* 键盘可达性（S-02）：书卡与列表行都有 role=button + tabindex=0，
       但以前只有 click 委托——Tab 得过去、按 Enter/Space 毫无反应。 */
    el.addEventListener('keydown', (e) => {
      /* 回车即搜：按意思搜只在回车时发请求（输入法组字中的回车不算）；
         字面搜索虽然边打边出，回车也立刻收口一次正文扫描。 */
      const target = e.target as HTMLElement;
      if (target?.dataset?.role === 'searchkw' && e.key === 'Enter' && !e.isComposing) {
        e.preventDefault();
        if (getState().searchMode === 'semantic') {
          dispatchAction('semrun', target, { repaint: () => this.render() });
        } else {
          kickBodySearch(getState().searchKw, searchScopeOf('shelf'));
        }
        return;
      }
      if (e.key !== 'Enter' && e.key !== ' ') return;
      if (this.outside(e.target)) return;
      const t = e.target as HTMLElement;
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable) return;
      const hit = t.closest<HTMLElement>('[data-act]');
      if (!hit) return;
      e.preventDefault();
      dispatchAction(hit.dataset.act || '', hit, { repaint: () => this.render() });
    });

    /* 书卡菜单：桌面右键、手机长按。
       长按用全站同一套指针计时（core/tap 的 TAP_LONG_PRESS_MS），手指一动
       就取消——否则用户想划动书库时会被菜单打断。两端都走同一个 bookmenu
       动作，不写两套逻辑。 */
    let menuAt = 0;
    const openMenu = (card: HTMLElement, x: number, y: number): void => {
      menuAt = Date.now();
      card.dataset.x = String(Math.round(x));
      card.dataset.y = String(Math.round(y));
      dispatchAction('bookmenu', card, { repaint: () => this.render() });
    };
    const cardOf = (t: EventTarget | null): HTMLElement | null =>
      this.outside(t) || !(t instanceof HTMLElement) ? null : t.closest<HTMLElement>('[data-bookmenu]');

    el.addEventListener('contextmenu', (e) => {
      /* 多选期间不弹单本菜单：里面那项「移出书架」只动一本，和批量状态
         混在一起容易点错；提前 return 也免得菜单没开却压住了下一次 click。 */
      if (getState().libSelect) return;
      if (this.outside(e.target)) return;
      const card = cardOf(e.target);
      if (!card) return;
      e.preventDefault();
      if (Date.now() - menuAt < 400) return; // 长按已经开过
      this.suppressClickUntil = Date.now() + TAP_MENU_PRESSURE_MS;
      openMenu(card, e.clientX, e.clientY);
    });

    let pressTimer: number | null = null;
    let pressCard: HTMLElement | null = null;
    let pressX = 0;
    let pressY = 0;
    const cancelPress = (): void => {
      if (pressTimer !== null) {
        window.clearTimeout(pressTimer);
        pressTimer = null;
      }
      pressCard = null;
    };
    el.addEventListener('pointerdown', (e) => {
      /* 多选期间长按不再出单本菜单：手指按住卡片时计时器若还开着，
         到点会压住随后的 click，勾一下看起来像没反应。 */
      if (getState().libSelect) return;
      if (!isMobileShell()) return;
      const card = cardOf(e.target);
      if (!card) return;
      pressCard = card;
      pressX = e.clientX;
      pressY = e.clientY;
      if (pressTimer !== null) window.clearTimeout(pressTimer);
      pressTimer = window.setTimeout(() => {
        pressTimer = null;
        const target = pressCard;
        pressCard = null;
        /* 安卓长按会先发一次 contextmenu，菜单已经开过了；计时器到点
           再开一次就是「长按弹两层抽屉」。先去重，再压合成 click。 */
        if (Date.now() - menuAt < 400) return;
        // 菜单弹出后浏览器还会补一次 click，先压住（P3-17）
        this.suppressClickUntil = Date.now() + TAP_MENU_PRESSURE_MS;
        if (target) openMenu(target, pressX, pressY);
      }, TAP_LONG_PRESS_MS);
    });
    el.addEventListener('pointermove', (e) => {
      if (!pressCard) return;
      if (Math.abs(e.clientX - pressX) > TAP_SLOP_PX || Math.abs(e.clientY - pressY) > TAP_SLOP_PX) {
        cancelPress();
      }
    });
    el.addEventListener('pointerup', cancelPress);
    el.addEventListener('pointercancel', cancelPress);

    const onEdit = (e: Event): void => {
      if (this.outside(e.target)) return;
      const t = e.target as HTMLElement;
      const role = t?.dataset?.role;
      if (!role) return;
      /* 搜索框就地换命中列表：整页重绘会把输入框换掉，手指还在打就被打断。
         搜索页与浮层用的是同一个词（ShellState.searchKw）。 */
      if (role === 'searchkw') {
        const v = (t as HTMLInputElement).value;
        setStateQuiet({ searchKw: v });
        /* 清空 × 只在有词时出现。这里不能整页重绘（会丢输入焦点），
           就地切 hidden——与浮层同一套处理。 */
        const clear = this.root?.querySelector<HTMLElement>('.bzs-desk-clear');
        if (clear) clear.hidden = !v.trim();
        /* 按意思搜不边打边搜：一次嵌入要钱，只清旧结果、等回车 */
        if (getState().searchMode === 'semantic') {
          noteSemanticInput(v);
          return;
        }
        const list = this.root?.querySelector<HTMLElement>('[data-role="hitlist"]');
        if (list) setHtml(list, searchResultsHtml(v, searchScopeOf('shelf'), 'shelf'));
        /* 快结果已经画上了，正文命中随后异步追加（防抖在 search-run 里） */
        kickBodySearch(v, searchScopeOf('shelf'));
        return;
      }
      dispatchInput(t as HTMLInputElement, e);
    };
    el.addEventListener('input', onEdit);
    el.addEventListener('change', onEdit);
    /* 输入法上屏后补一次：input 期间 isComposing 为真会被跳过（P1-10） */
    el.addEventListener('compositionend', onEdit);
    el.addEventListener('scroll', () => this.memoScroll(), true);
  }
}
