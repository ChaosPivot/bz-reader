/**
 * 划词工具条（S11 定稿）：**划词与点划线共用这一枚**。
 *
 * 定下来的三条：
 *   1. 桌面 A：色点 ｜ 想法 书摘 AI 双链 复制（已有划线时再加删除），全部摊开；
 *      手机 B：只留想法 / 书摘 / AI，其余收进「⋯」。
 *   2. 动作顺序固定：想法在最左（最常点），复制在删除前，删除永远最后、
 *      且是唯一的破坏性动作。
 *   3. 两端只差「放得下放不下」，不差按钮含义——所以按钮**在数据上只有一份**，
 *      划词与点划线只换 `data-act`（sel* / hl*），不换结构。
 *
 * 这里全是纯函数：HTML 由调用方塞进壳层，阅读视图与浮层各自负责定位。
 */

import { t, type MsgKey } from '../i18n';
import { HIGHLIGHT_COLORS, colorLabel } from '../data/notes';
import {
  MOBILE_BAR_COUNT,
  defaultToolbarLayout,
  type ToolbarActId,
  type ToolbarLayoutPrefs,
} from '../data/toolbar-prefs';
import { esc } from './render/html';

export interface ToolbarColor {
  value: string;
  css: string;
  /** base 书 Obsidian 彩色高亮：色点显示 emoji 圆点（不画 CSS 背景圆） */
  emoji?: string;
  /** 覆盖色点文案（默认走 colorLabel(value)） */
  label?: string;
}

/**
 * 工具条上的全部动作。
 *
 * 可自定义的那八颗在 `data/toolbar-prefs` 里（布局要按它归一化），
 * 这里把场景动作也算进同一个联合类型：`ocr` 只在 PDF 框选时出现、
 * `del` 只在已有划线时出现，两颗都不参与排序。
 */
export type ToolbarAct = ToolbarActId | 'ocr' | 'del' | 'highlight';

export interface ToolbarItem {
  act: ToolbarAct;
  /** 按钮字按当前界面语言现取（`t(key)`）——常量字符串切完语言不更新 */
  key: MsgKey;
  /**
   * 图标模式下用的宿主图标名（lucide / Obsidian 那一套）。
   *
   * 名字交给 `setIcon` 画，本文件不关心路径——这样主题换了描边、Obsidian 换了
   * 图标集，工具条都跟着走，不会出现「自绘的近似图形和旁边原生图标不是一个东西」。
   */
  icon: string;
  /** 破坏性动作：单独排在最后、用朱砂色 */
  danger?: boolean;
}

/**
 * 按钮的唯一真相。
 *
 * 顺序即定稿：想法 / 书摘 / AI / 双链 / 复制，删除另算（见 DELETE_ITEM）。
 * AI 只有两个字母——旁边就是「书摘」，四个字会把整排推宽。
 */
export const TOOLBAR_ITEMS: readonly ToolbarItem[] = [
  { act: 'idea', key: 'tool.idea', icon: 'lightbulb' },
  { act: 'quote', key: 'tool.quote', icon: 'quote' },
  /* 加入复习（2026-11-16）：紧跟「书摘」——两者都是「把这段留下来」，
     只是书摘留在库里、复习交给 bz Review 排期。 */
  { act: 'review', key: 'tool.review', icon: 'layers' },
  { act: 'ai', key: 'tool.ai', icon: 'sparkles' },
  { act: 'bilink', key: 'tool.bilink', icon: 'link-2' },
  { act: 'copy', key: 'tool.copy', icon: 'copy' },
];

/**
 * 「存为名词 / 存为段落」——只有 AI 知识库打开时才出现。
 *
 * 放在 AI 右边：它们是「把这段交给 AI 之前先存起来」的动作，比双链 / 复制
 * 更靠近 AI；两个四字按钮也是整排里最宽的一对，放中间比放两头更不容易
 * 把色点挤变形。
 */
export const KB_ITEMS: readonly ToolbarItem[] = [
  { act: 'term', key: 'tool.term', icon: 'book-type' },
  { act: 'passage', key: 'tool.passage', icon: 'align-left' },
];

/**
 * 整排按钮（顺序即最终顺序）。
 *
 * 知识盒两颗插在 AI 之后：它们都是「把这段文字加工成别的东西」，
 * 双链 / 复制这类「搬出去」的动作仍在右边。
 *
 * 2026-11-21：「复习」不再随装了没装隐藏——没装 / 没启用也照样出现，
 * 点了由入口层引导去设置页安装。工具条不再需要一个 `review` 开关。
 */
export function toolbarItems(kb?: boolean): ToolbarItem[] {
  let items = [...TOOLBAR_ITEMS];
  if (kb) {
    const at = items.findIndex((i) => i.act === 'ai');
    items = [...items.slice(0, at + 1), ...KB_ITEMS, ...items.slice(at + 1)];
  }
  return items;
}

export const DELETE_ITEM: ToolbarItem = { act: 'del', key: 'tool.del', icon: 'trash-2', danger: true };

/**
 * 扫描页框选时的「识别」。
 *
 * 不出现在普通划词条里：有文字层的页能直接划词，这一颗只会让用户以为
 * 要「转换」什么。只在 PDF 框选（`only: ['ocr', ...]`）时插到最左——
 * 那一刻用户想做的第一件事就是「让这块能选」。
 *
 * 点下去认**整页**，不是框里那一块：只有整页都有文字层，之后才能在页面上
 * 任意划线；只认一块的话，出了这块就又不能选了。
 */
export const OCR_ITEM: ToolbarItem = { act: 'ocr', key: 'tool.ocr', icon: 'scan' };

/**
 * 框选矩形（没有原文的标注）的工具条只留这几颗。
 *
 * 未保存的框选：识别 / 想法 / 双链；保存之后再点开，`marked` 会自动补一颗
 * 删除。书摘 / AI / 存为名词 / 存为段落 / 复制都要原文，框里没有，一颗都
 * 不出现——露出来就是「点了没反应」。
 *
 * 只按定位串里的 `/r=` 判断，普通划词与普通划线一个字不动；EPUB 上根本
 * 不会出现这个形状。
 */
export const REGION_ACTS: readonly ToolbarAct[] = ['ocr', 'idea', 'bilink'];

/**
 * 漫画画框（2026-12-21）：没有文字层可识别，去掉「识别」，只留想法 / 双链，
 * 保存后同样自动补一颗删除。
 */
export const MANGA_REGION_ACTS: readonly ToolbarAct[] = ['idea', 'bilink'];

/** 定位串里带 `/r=` 的是框选矩形（`pdf/<页>/r=…`、`manga/<页>/r=…`），不是文字划线 */
export function isRegionLocator(cfiRange?: string | null): boolean {
  return !!cfiRange && cfiRange.includes('/r=');
}

/**
 * 工具条的 `only`：区域框收窄，其余返回 undefined（显示全部）。
 * 识别只在 PDF 框选出现——漫画是图片页，没有 OCR 这条路。
 */
export function onlyForRegion(cfiRange?: string | null): readonly ToolbarAct[] | undefined {
  if (!isRegionLocator(cfiRange)) return undefined;
  return String(cfiRange).startsWith('pdf/') ? REGION_ACTS : MANGA_REGION_ACTS;
}

/**
 * 已存过知识盒的那两颗：文案换成「查看名词 / 查看段落」。
 *
 * 动作名不变——同一个 data-act 由动作表自己判断「存过就打开、没存过就录入」；
 * 这里只负责把字换掉，所以旧 DOM、旧点击路径都不用重学。
 */
const KB_VIEW_KEYS: Partial<Record<ToolbarAct, MsgKey>> = {
  term: 'tool.termView',
  passage: 'tool.passageView',
};

export interface ToolbarLayoutInput {
  /** 已有划线：多一颗删除 */
  marked: boolean;
  /** 手机：按手机那份布局排，条上固定露三颗，其余进「⋯」 */
  compact?: boolean;
  /** AI 知识库开着：多出「存为名词 / 存为段落」两颗 */
  kb?: boolean;
  /**
   * 已废弃（2026-11-21）：「复习」改成常显，装没装都不再影响排布。
   * 字段保留只为老调用点不报错；新代码不要再传。
   */
  review?: boolean;
  /**
   * 窄窗口：放不下时，把知识库那两颗收进「⋯」。
   *
   * 不按平台硬分：桌面窄到 400px 时按钮同样会挤成一团，
   * 而手机横屏反而放得下。判据是「宽度够不够」，不是「是不是手机」。
   */
  narrow?: boolean;
  /**
   * 只保留这几颗动作：PDF 框选没有文字，书摘 / AI / 名词 / 段落无从下手，
   * 只留「识别 / 想法 / 双链」；保存后的「删除」由 marked 单独追加。
   */
  only?: readonly ToolbarAct[];
  /**
   * 当前设备那一套自定义布局（2026-11-29）。
   *
   * 不传 = 该设备的老默认（桌面全摊开、手机三颗），老调用点不用改；
   * 桌面与手机各存一份，这里只认调用方递进来的那一份，不自己判断形状。
   */
  layout?: ToolbarLayoutPrefs;
}

export interface ToolbarLayout {
  /** 直接摆在胶囊上的按钮 */
  visible: ToolbarItem[];
  /** 收进「⋯」里的按钮（为空表示不需要 ⋯） */
  overflow: ToolbarItem[];
}

/**
 * 八颗可自定义按钮里的一颗。
 *
 * 知识盒两颗只在 bz 就绪、`kb` 为真时出现；顺序表里它们的位置照样保留，
 * 换一台装了 bz 的机器不会发现顺序变了。
 */
export function toolbarItemOf(act: ToolbarActId, kb: boolean): ToolbarItem | null {
  if ((act === 'term' || act === 'passage') && !kb) return null;
  return TOOLBAR_ITEMS.find((i) => i.act === act) ?? KB_ITEMS.find((i) => i.act === act) ?? null;
}

/**
 * 两端各自的排布（2026-11-29 起由用户那份布局决定）。
 *
 * 顺序与三态读 `layout`；手机端固定露前三颗（`MOBILE_BAR_COUNT`），不提供
 * 颗数设置——手机宽度只够三颗，放宽只会挤成一团。没传布局就退回老默认，
 * 行为与自定义上线前逐字一致。三件事不参与自定义：
 *   · 色点固定最左（划线的核心交互，移走就不知道怎么划线了）；
 *   · 删除固定最后（破坏性动作只有一个位置，肌肉记忆才不会点错）；
 *   · 识别固定最左（只在一刻出现，排它没有意义）。
 */
export function toolbarLayout(input: ToolbarLayoutInput): ToolbarLayout {
  const marked = !!input.marked;
  const layout = input.layout ?? defaultToolbarLayout();

  /* 按用户顺序取按钮：知识盒没开时那两颗直接不出现，但顺序里仍留着位置 */
  const ordered: ToolbarItem[] = [];
  for (const act of layout.order) {
    const item = toolbarItemOf(act, !!input.kb);
    if (item) ordered.push(item);
  }

  const visible: ToolbarItem[] = [];
  const overflow: ToolbarItem[] = [];
  /* 窄窗里知识盒两颗按「⋯」处理：顺序仍跟用户排，只是不占胶囊 */
  const narrowKb = input.narrow && !input.compact ? new Set<string>(KB_ITEMS.map((i) => i.act)) : null;
  const limit = input.compact ? MOBILE_BAR_COUNT : Number.POSITIVE_INFINITY;
  let onBar = 0;

  /* 扫描页框选：识别固定最左，也占一个「条上」名额 */
  if (input.only?.includes('ocr')) {
    visible.push(OCR_ITEM);
    onBar++;
  }

  for (const item of ordered) {
    /* `only` 过一遍：不在这几颗里的动作连按钮都不出现，免得点了没反应 */
    if (input.only && !input.only.includes(item.act)) continue;
    const slot = layout.slots[item.act as ToolbarActId] ?? 'bar';
    /* 手机没有「⋯」这一档：旧数据残留的 more 按「条上」排，前 3 颗之外自动进菜单 */
    const effective = input.compact && slot === 'more' ? 'bar' : slot;
    if (effective === 'off') continue;
    if (effective === 'more' || narrowKb?.has(item.act) || onBar >= limit) {
      overflow.push(item);
      continue;
    }
    visible.push(item);
    onBar++;
  }

  /* 删除不参与自定义，也永远最后：手机进「⋯」，桌面留在胶囊末尾 */
  if (marked) {
    if (input.compact) overflow.push(DELETE_ITEM);
    else visible.push(DELETE_ITEM);
  }
  return { visible, overflow };
}

/**
 * 同一颗按钮在两种上下文里要发不同的动作：
 * 「想法」在划词时是 selidea（先落一条线再开输入框），点划线时是 hlidea。
 * 结构不换，只换名字——这就是「同一条」的落点。
 */
export interface ToolbarActs {
  dot: string;
  /** base 书原生高亮切换 */
  highlight?: string;
  /** 扫描页框选时的「识别本页」 */
  ocr?: string;
  idea?: string;
  quote?: string;
  /** 加入复习（划词时先落一条划线再加；点划线时直接加那一条） */
  review?: string;
  ai?: string;
  term?: string;
  passage?: string;
  bilink?: string;
  copy?: string;
  del?: string;
}

export const SELECTION_ACTS = {
  dot: 'selpen',
  highlight: 'selhl',
  ocr: 'selocr',
  idea: 'selidea',
  quote: 'selquote',
  review: 'selreview',
  ai: 'selai',
  term: 'selterm',
  passage: 'selpassage',
  bilink: 'selbilink',
  copy: 'selcopy',
} as const satisfies ToolbarActs;

export const MARK_ACTS: ToolbarActs = {
  dot: 'hlcolor',
  /* 已划好的框选上也要能「识别本页」：点开那块矩形，第一件事通常还是让这页有点字 */
  ocr: 'hlocr',
  idea: 'hlidea',
  quote: 'hlquote',
  review: 'hlreview',
  ai: 'hlai',
  term: 'hlterm',
  passage: 'hlpassage',
  bilink: 'copylink',
  copy: 'hlcopy',
  del: 'hldel',
};

/**
 * 「⋯」按钮的 data-act。
 *
 * 它是这条工具条上唯一**不是业务动作**的按钮：点它只开合自己的菜单，
 * 不进动作表。以前浮层里这枚按钮没有单独分支，点下去被当成一次普通动作
 * 派发、派发完再整块重画——菜单刚画出来就被新 DOM 换掉，
 * 手机上看起来就是「闪一下，打不开」。
 */
export const MORE_ACT = 'more';

/** 一次点击工具条的处置：开合菜单 / 交给动作表 / 什么都没点中 */
export type ToolbarHitPlan = { kind: 'more' } | { kind: 'act'; act: string } | { kind: 'ignore' };

/**
 * 工具条上的点击该干什么——**必须在派发之前判定**。
 *
 * 两处（阅读视图里的划词条、浮层里的工具条）共用这一个判断，
 * 免得一处记得开合、另一处又把「⋯」当动作发出去。
 */
export function planToolbarHit(act?: string | null): ToolbarHitPlan {
  const a = (act ?? '').trim();
  if (!a) return { kind: 'ignore' };
  if (a === MORE_ACT) return { kind: 'more' };
  return { kind: 'act', act: a };
}

/** 菜单与胶囊之间的间隙（CSS 里 top: calc(100% + 6px) 的那个 6） */
export const MORE_MENU_GAP = 6;

/**
 * 菜单往哪边弹。
 *
 * 手机上工具条常常已经贴着屏幕底（贴选区下方），再往下弹就出屏了——
 * 用户看到的是「点了没反应」。所以打开时量一次：下方放不下就翻到上方。
 */
export function moreMenuOpensUp(barBottom: number, menuHeight: number, viewportHeight: number): boolean {
  return barBottom + MORE_MENU_GAP + menuHeight > viewportHeight;
}

/**
 * 开合「⋯」菜单：就地切类、**不重画**（重画会把手指底下的按钮换掉）。
 *
 * 打开时顺手量一下可用空间，放不下就加 `is-more-up` 让它向上弹；
 * 收起时把这个类一起摘掉，免得下次打开还记着上一次的方向。
 * 返回开合之后的状态。
 */
export function toggleMoreMenu(bar: HTMLElement | null, viewportHeight: number): boolean {
  if (!bar) return false;
  const open = bar.classList.toggle('is-more');
  if (!open) {
    bar.classList.remove('is-more-up');
    return false;
  }
  const menu = bar.querySelector<HTMLElement>('.bzs-tb-more');
  /* 菜单刚被打开，同一帧里能量到它的高度（display 已经从 none 换成 flex） */
  const menuHeight = menu?.getBoundingClientRect().height ?? 0;
  const bottom = bar.getBoundingClientRect().bottom;
  bar.classList.toggle('is-more-up', moreMenuOpensUp(bottom, menuHeight, viewportHeight));
  return true;
}

export interface ToolbarHtmlInput extends ToolbarLayoutInput {
  /** base 书原生高亮：隐藏色点，显示一颗高亮/取消高亮按钮 */
  baseHighlight?: 'add' | 'remove';
  /** 当前笔色（已有划线时给色点加圈） */
  color?: string;
  colors?: readonly ToolbarColor[];
  /** 当前打开的面板：对应的按钮亮起 */
  active?: string | null;
  acts?: ToolbarActs;
  /** 额外挂在每颗按钮上的 data-*（点划线要带 data-id / data-book） */
  attrs?: string;
  /** 图标模式：只画图标，文案进视觉隐藏文本（挂载层再按 data-tip 挂气泡） */
  icon?: boolean;
  /**
   * 这条划线已经存进知识盒的格子：对应按钮从「存为名词」变「查看名词」。
   *
   * 只影响文案，`data-act` 不变——动作表自己会判断「存过就打开」。
   */
  kbDone?: Partial<Record<'term' | 'passage', boolean>>;
  /**
   * 这条划线已经在复习计划里：按钮按到期状态显示「去复习 / 已排期」。
   * data-act 仍是同一个，但动作层会分流——已加入的跳去 Review，不再重复加入。
   */
  reviewPlanned?: boolean;
  /** 下次复习状态：逾期 / 今天 / 未来，由 Review 的 nextReviewDate 算出来 */
  reviewDue?: 'overdue' | 'today' | 'future' | null;
  /** 距下次复习的天数（逾期取正数，今天为 0） */
  reviewDays?: number | null;
}

/* 转义只有一份：render/html.ts 的 esc（D8）。这里原先自己抄了一份，
   两份一旦分叉，注入就落在少转义的那一份上。 */

/* 颜色名不再随配置走：`colorLabel()` 按当前界面语言取，语言切了重画就是新的，
   所以这里只需要色值本身（与 data/notes 的 HIGHLIGHT_COLORS 同源）。 */
const DEFAULT_COLORS: readonly ToolbarColor[] = HIGHLIGHT_COLORS;

/**
 * 整枚工具条（不含定位外壳）。
 *
 * ```html
 * <div class="bzs-tb">
 *   ● ● ● ● ｜ 想法 书摘 AI [⋯] ｜ 删除
 * </div>
 * ```
 *
 * 「⋯」菜单常驻在 DOM 里、默认收起：点开只是给胶囊加一个 `is-more`，
 * 不重新渲染——重画会把正在按住的手指下面的按钮换掉。
 */
export function toolbarHtml(input: ToolbarHtmlInput): string {
  const colors = input.colors ?? DEFAULT_COLORS;
  const acts = input.acts ?? SELECTION_ACTS;
  const attrs = input.attrs ? ` ${input.attrs.trim()}` : '';
  const { visible, overflow } = toolbarLayout(input);
  const active = input.active ?? '';
  const actOf = (k: string): string => (acts as unknown as Record<string, string>)[k] ?? '';
  /* 气泡的取数属性：只在图标模式出现（文字模式按钮上已经有字，不挂）。
     模板只写数据、不碰宿主接口——挂载后由 toolbar-icons 统一交给 setTooltip。 */
  const tipAttr = (label: string): string => (input.icon ? ` data-tip="${esc(label)}"` : '');

  const dots = colors
    .map((c) => {
      const label = c.label ?? colorLabel(c.value);
      const emoji = c.emoji ? `<span class="bzs-pendot-e" aria-hidden="true">${esc(c.emoji)}</span>` : '';
      const style = c.emoji ? '' : ` style="background:${esc(c.css)}"`;
      return `<button type="button" class="bzs-pendot${c.emoji ? ' is-emoji' : ''}${
        c.value === input.color ? ' on' : ''
      }" data-act="${esc(acts.dot)}" data-v="${esc(c.value)}"${attrs}${tipAttr(label)}${style}><span class="bzs-sr-only">${esc(
        label,
      )}</span>${emoji}</button>`;
    })
    .join('');

  const labelOf = (item: ToolbarItem): string => {
    if (item.act === 'review' && input.reviewPlanned) {
      if (input.reviewDue === 'overdue') return t('tool.reviewOverdue');
      if (input.reviewDue === 'today') return t('tool.reviewGo');
      const days = input.reviewDays;
      return days && days > 0
        ? `${t('tool.reviewScheduled')} ${t('tool.reviewDays', { n: String(days) })}`
        : t('tool.reviewScheduled');
    }
    const viewKey = KB_VIEW_KEYS[item.act];
    return t(viewKey && input.kbDone?.[item.act as 'term' | 'passage'] ? viewKey : item.key);
  };

  /**
   * 这一格（名词 / 段落）是不是已经存进知识盒了。
   *
   * 类名、菜单项两处都靠它判断；判据写在一个地方，就不会出现「工具条微亮
   * 了、⋯ 菜单里没亮」这种半截状态。
   */
  const kbDoneOf = (item: ToolbarItem): boolean =>
    item.act === 'term' || item.act === 'passage' ? !!input.kbDone?.[item.act] : false;

  const baseBtn = (): string => {
    const mode = input.baseHighlight === 'remove' ? 'remove' : 'add';
    const label = t(mode === 'remove' ? 'tool.unhighlight' : 'tool.highlight');
    const icon = 'highlighter';
    const act = esc(actOf('highlight'));
    if (input.icon) {
      return `<button type="button" class="bzs-sbtn pri${mode === 'remove' ? ' on' : ''}" data-act="${act}"${attrs}${tipAttr(
        label,
      )}><span class="bzs-sr-only">${esc(label)}</span><span class="bzs-tbi" data-icon="${icon}"></span></button>`;
    }
    return `<button type="button" class="bzs-sbtn pri${mode === 'remove' ? ' on' : ''}" data-act="${act}"${attrs}>${esc(label)}</button>`;
  };

  const btn = (item: ToolbarItem): string => {
    /* 图标模式 + 这一格已经存过：按钮只剩一枚图标，光换 sr-only 文案
       界面上看不出来。给它加一点铜色微亮（2026-11-30），扫一眼就知道
       这里能「查看」。文字模式本身已经写着「查看名词」，再亮会花。 */
    const cls = [
      'bzs-sbtn',
      item.act === 'idea' ? 'pri' : '',
      item.act === 'review' && input.reviewPlanned ? 'is-planned' : '',
      item.act === 'review' && input.reviewDue === 'overdue' ? 'is-overdue' : '',
      item.danger ? 'danger' : '',
      active === item.act ? 'on' : '',
      input.icon && kbDoneOf(item) ? 'is-kb-done' : '',
    ]
      .filter(Boolean)
      .join(' ');
    const label = labelOf(item);
    const icon = item.act === 'review' && input.reviewPlanned ? 'calendar-check' : item.icon;
    if (input.icon) {
      return `<button type="button" class="${cls}" data-act="${esc(actOf(item.act))}"${attrs}${tipAttr(
        label,
      )}><span class="bzs-sr-only">${esc(label)}</span><span class="bzs-tbi" data-icon="${esc(icon)}"></span></button>`;
    }
    return `<button type="button" class="${cls}" data-act="${esc(actOf(item.act))}"${attrs}>${esc(label)}</button>`;
  };

  /* base 书：复用插件的色点选择模式。色点非空时用色点选高亮颜色，
     第一个默认色点写纯 ==...==，其余用 Obsidian 彩色 emoji；完整落在
     已有高亮内时额外给一颗「取消高亮」（色点用于改色）。老调用方若仍
     传 colors=[] 则退回单颗高亮按钮。 */
  const parts =
    input.baseHighlight && colors.length
      ? [
          dots,
          input.baseHighlight === 'remove' ? baseBtn() : '',
          '<span class="div"></span>',
          visible.map(btn).join(''),
        ].filter(Boolean)
      : input.baseHighlight
        ? [baseBtn(), '<span class="div"></span>', visible.map(btn).join('')]
        : [dots, '<span class="div"></span>', visible.map(btn).join('')];
  if (overflow.length) {
    const more = input.icon
      ? `<span class="bzs-tbi" data-icon="more-horizontal"></span>`
      : '⋯';
    parts.push(
      `<button type="button" class="bzs-sbtn more" data-act="${MORE_ACT}"${tipAttr(
        t('tool.more'),
      )} aria-haspopup="menu" aria-expanded="false"><span class="bzs-sr-only">${t('tool.more')}</span>${more}</button>`,
      `<div class="bzs-tb-more" role="menu">${overflow
        .map(
          /* 菜单项保持文字：菜单里空间够，图标反而要多想一下 */
          (item) => {
            /* 存过的名词 / 段落进了「⋯」也要看得出来（2026-11-30）：
               手机默认只露三颗，这两颗常在这张菜单里；微亮落在文字上。
               和工具条本体同一条规矩：**只有图标模式**才亮——文字模式
               按钮上已经写着「查看名词」，不需要再加铜色（作者 2026-11-30）。 */
            const kbDoneItem = input.icon && kbDoneOf(item);
            return `<button type="button" class="bzs-tb-mi${item.danger ? ' danger' : ''}${
              kbDoneItem ? ' is-kb-done' : ''
            }" data-act="${esc(actOf(item.act))}"${attrs}>${esc(labelOf(item))}</button>`;
          },
        )
        .join('')}</div>`,
    );
  }
  return `<div class="bzs-tb${input.icon ? ' is-icon' : ''}" role="toolbar"><span class="bzs-sr-only">${t('tool.aria')}</span>${parts.join(
    '',
  )}</div>`;
}
