/* ============================================================
 * bz-reader · 设置页（shell/render/settings.ts）
 *
 * 从 Obsidian 原生设置面板搬进书架，成为第四个页签；插件已不再注册
 * 原生设置页，这里是唯一的设置入口。
 * 理由：这些选项全都服务于「怎么读」，用户调它们的时候正看着书，
 * 不该被拽到一个和阅读无关的系统面板里。
 *
 * 2026-11-17 全页重排：
 *   · 行数多的大组按用途切内部小分区（.bzs-sub），一组不再是一堵墙；
 *   · bz / 插件这类「接上什么能力」的项改用能力卡（.bzs-cap）：图标 +
 *     名称 + 状态 + 一句话 + 动作，装没装、开没开一眼可见；
 *   · 说明文字不再成段出现（用户定稿）：能进 placeholder 的进 placeholder，
 *     状态进徽章，教程收进卡片底部，只有「现在会出什么岔子」这类实时提示
 *     还留一行小字。
 *
 * 2026-12-02 折叠化（原型见 bz-private/settings-redesign 的 v4）：
 *   · 两列列流与顶部胶囊索引一起退场，改成**一列折叠组**；组头一行交代
 *     「图标 · 组名 · 当前值 · 项数 · 箭头」，收起时整页只剩十五行；
 *   · 关于条改成品牌头：铜底书页图标 + bz Reader + 版本 + 授权徽章 +
 *     五个出口（原先是「关于」两个字的标题 + 一串文字链接）；
 *   · 展开状态记在模块级 FOLD_OPEN：改任一设置都会整页 repaint，状态
 *     若挂在 DOM 上会被冲掉。
 *
 * 写入分两条线：
 *   prefs    → 版式与正文纸色（改完立刻重排版面）
 *   settings → 导出目录、AI 服务（改完不影响当前页面）
 * 两条都在 bz-reader.json 里，与书架同一份。
 *
 * 文案分两类，界线要守住：
 *   · **散装句子**走 `t()`（组标题、说明、按钮字）；
 *   · **成套选项**（字体档、强调色档、笔色、头栏图标）走各自的集中标签表
 *     （fontLabel / accentLabel / colorLabel / headerActionLabel）。
 *     成套的东西拆进八份语言包，漏翻一条不会让 tsc 报错——只会让某个语言的
 *     用户在某一个档位上看到中文。集中表用 `Record<Locale, string>` 锁八种齐。
 * ============================================================ */
import { t, isChineseUI, LOCALES, LOCALE_NAMES, type MsgKey } from '../../i18n';
import { ACCENT_OPTIONS, accentLabel, FONT_FAMILIES, fontLabel, FONT_SIZE_RANGE, LINE_HEIGHT_RANGE, PARAGRAPH_SPACING_RANGE, MARGIN_RANGE, TTS_CACHE_RANGE, TTS_RATE_RANGE, type ReaderPrefs } from '../../data/prefs';
import { PDF_DARK_DIM_RANGE } from '../../data/pdf-dark';
import { ttsEngineReady, type TtsEngine } from '../../core/tts-engine';
import { HIGHLIGHT_COLORS, colorLabel } from '../../data/notes';
import { exportDirOf, importDirOf, ocrEngineChoices, type ReaderSettings } from '../../data/settings';
import { PLACEHOLDERS, builtinTemplate, previewVars, renderExportItem } from '../../data/link-template';
import {
  AI_PROVIDER_REGISTRY,
  DEFAULT_AI_PROVIDER,
  getProviderDescriptor,
  resolveAiConfig,
  thinkingLevelsOf,
} from '../../data/ai-providers';
import { can, entitlement, tierText } from '../../data/entitlement';
import { currentQqGroupNumber } from '../../data/bzr-data';
import type { HomeInstallState } from '../../data/home-bridge';
import { revokedCheckedAt, revokedLastFailure } from '../../data/revoked';
import { dataDirOf } from '../../core/plugin-path';
import { isMobileShell } from '../../core/mobile';
import type { HotkeyRow } from '../../core/hotkeys';
import { headerActionSpec, isMobileHiddenAction, userFacingActionIds, type HeaderActionId } from '../../view/header-actions';
import { rangeFill } from '../range-fill';
import { esc, githubIcon, ico } from './html';
import { segHtml } from './seg';
import { SELECTION_ACTS, toolbarHtml, toolbarItemOf } from '../text-toolbar';
import type { ToolbarSlot } from '../../data/toolbar-prefs';

export interface SettingsView {
  prefs: ReaderPrefs;
  settings: ReaderSettings;
  /** 默认笔色（壳层存，不占用 prefs） */
  pen: string;
  /** 命令 → 当前键位（来自宿主，不是我们存的） */
  hotkeys: HotkeyRow[];
  /** 已激活时点了「重新激活」：临时允许编辑激活码（不落盘） */
  relicense?: boolean;
  /** 插件版本（manifest.json），「关于」条显示它 */
  version?: string;
  /**
   * bz 的现状（「插件」组画安装卡，「bz」组只在启用后出现）。
   *
   * `ok` 是旧调用方的兼容字段；2026-11-22 起以 `state` 为准。
   */
  bz?: {
    ok: boolean;
    version: string;
    model: string;
    entry: boolean;
    notes: boolean;
    state?: 'enabled' | 'disabled' | 'missing';
  };
  /**
   * bz Review 的安装状态（「插件」分组据此显示状态与安装引导）。
   * 三态：未安装 / 已安装未启用 / 已启用。`embed` = 装了且支持嵌入（v3+）：
   * 「插件」组的「书架内显示复习」开关只在此时显示。
   * 现探一次、不缓存：装完重进设置页就能看到新状态。
   */
  review?: { state: 'enabled' | 'disabled' | 'missing'; embed: boolean };
  /**
   * bz home 的安装状态（2026-12-14）：设置页「bz home」组据它画三态。
   * `version` 只在启用后显示；`island` = 支不支持「打开上岛设置」。
   */
  home?: { state: HomeInstallState; version: string; island: boolean };
  /** 当前这本书的离线音频（烤进书库的包）：null = 还没识别到 */
  offline?: { chapters: number; mb: number } | null;
  /**
   * 是不是手机形态（缺省 `isMobileShell()`——含桌面验收用的 force-mobile）。
   *
   * 手机上没有的几项（分栏、朗读、快捷键）直接不渲染：
   *   · 分栏——引擎竖屏规则写死单栏，给了选择也是白给；
   *   · 朗读——手机浏览器内核没有稳定的语音合成通道；
   *   · 快捷键——点一行打开的是桌面快捷键面板，手机没有这一页。
   * 参数留给测试直接钉两端，不必去模拟 Platform。
   *
   * 这里用 `isMobileShell` 而不是 `isMobileEnv`：桌面验收时只要按手机形态
   * 跑（force-mobile），看到的就该是手机上那套设置，否则「隐藏生没生效」
   * 只能在真机上看，一轮几分钟。
   */
  mobile?: boolean;
}

/**
 * 设置页要露出来的命令。
 *
 * `builtin` 是阅读页内置的单键（不经过宿主，阅读页聚焦时才生效）；
 * 用户没在宿主里另绑时显示它，绑了就显示绑的——两套都真实存在，
 * 藏起任何一套都会让人以为「这键不能改」。
 *
 * 存 key 不存 label：label 在 `shelf-page` 调 `readHotkeys` 时才求值，
 * 这样切语言后重绘设置页就能看到新名字，而不是等重启。
 */
export const KEY_COMMANDS: Array<{ id: string; key: MsgKey; builtin?: string }> = [
  { id: 'bz-reader:page-next', key: 'key.pageNext', builtin: '→' },
  { id: 'bz-reader:page-prev', key: 'key.pagePrev', builtin: '←' },
  { id: 'bz-reader:open', key: 'key.open', builtin: 'g' },
  { id: 'bz-reader:search', key: 'key.search', builtin: '⌘/Ctrl + F' },
  { id: 'bz-reader:sidebar', key: 'key.sidebar', builtin: 's' },
  { id: 'bz-reader:focus', key: 'key.focus', builtin: 'f' },
  { id: 'bz-reader:fullscreen', key: 'key.fullscreen' },
  { id: 'bz-reader:bookmark', key: 'key.bookmark', builtin: 'b' },
  { id: 'bz-reader:typography', key: 'key.typography', builtin: 't' },
  { id: 'bz-reader:bookmap', key: 'key.bookmap', builtin: 'm' },
  { id: 'bz-reader:tts', key: 'key.tts', builtin: 'r' },
  { id: 'bz-reader:continue', key: 'key.continue' },
  /* PDF 专用：都从命令面板注册，这里只是把它们摆进同一张键位表让人看得见 */
  { id: 'bz-reader:pdf-zoom-in', key: 'key.pdfZoomIn' },
  { id: 'bz-reader:pdf-zoom-out', key: 'key.pdfZoomOut' },
  { id: 'bz-reader:pdf-fit-width', key: 'key.pdfFitWidth' },
  { id: 'bz-reader:pdf-fit-page', key: 'key.pdfFitPage' },
  { id: 'bz-reader:pdf-rotate', key: 'key.pdfRotate' },
  { id: 'bz-reader:pdf-spread', key: 'key.pdfSpread' },
  { id: 'bz-reader:pdf-paged', key: 'key.pdfPaged' },
  { id: 'bz-reader:pdf-thumbs', key: 'key.pdfThumbs' },
  { id: 'bz-reader:pdf-copy-link', key: 'key.pdfCopyLink' },
  { id: 'bz-reader:pdf-export-page', key: 'key.pdfExportPage' },
  { id: 'bz-reader:pdf-back', key: 'key.pdfBack' },
  /* 扫描页识别与框选存图：以前漏列，用户在键位表里根本找不到这几条命令 */
  { id: 'bz-reader:pdf-ocr-page', key: 'key.pdfOcrPage' },
  { id: 'bz-reader:pdf-ocr-batch', key: 'key.pdfOcrBatch' },
  { id: 'bz-reader:pdf-ocr-stop', key: 'key.pdfOcrStop' },
  { id: 'bz-reader:pdf-ocr-clear', key: 'key.pdfOcrClear' },
  { id: 'bz-reader:pdf-region-card', key: 'key.pdfRegionCard' },
];

function seg(name: string, opts: Array<[string, string]>, cur: string, act = 'setpref', cls = 'bzs-seg'): string {
  return segHtml(
    opts.map(([v, k]) => ({ v, k })),
    cur,
    { act, name, cls },
  );
}

function range(
  k: string,
  label: string,
  val: number,
  min: number,
  max: number,
  step: number,
  fmt: (v: number) => string,
  /* 行尾补一颗动作（2026-11-14）：缓存滑杆后面的「清空」原本单独占一行，
     删掉那行说明以后只剩一个孤零零的按钮，索性收进滑杆这一行。 */
  extra = '',
): string {
  /* --fill 必须在渲染时就写：缺省 50% 会让「已填充」段和圆点对不上。
     `.bzs-range` 是移动端的手势层（见 shell/range-touch.ts）：原生滑块按下
     即跳值，手机上滚动时扫过滑轨就会误改，所以触摸由外面这层接管。 */
  return `<div class="bzs-setrow"><label>${label}</label>
    <span class="bzs-range"><input type="range" data-role="pref" data-k="${k}" min="${min}" max="${max}" step="${step}" value="${val}" style="--fill:${rangeFill(min, max, val)}"></span>
    <span class="val">${fmt(val)}</span>${extra}</div>`;
}

function toggle(k: string, on: boolean, label: string): string {
  return `<div class="bzs-setrow"><label>${label}</label><button class="bzs-switch${on ? ' on' : ''}" data-act="toggle" data-k="${k}"><span class="bzs-sr-only">${label}</span></button></div>`;
}

/** 阅读偏好（prefs）上的开关：和上面 shell 设置那类 toggle 分开走 */
function prefToggle(k: string, on: boolean, label: string): string {
  return `<div class="bzs-setrow"><label>${label}</label><button class="bzs-switch${on ? ' on' : ''}" data-act="preftoggle" data-k="${k}"><span class="bzs-sr-only">${label}</span></button></div>`;
}

/**
 * 折叠组的图标（2026-12-02）：每组头前一枚内置描边图标，形状对应「这组
 * 管什么」，与原型 v4 定的分配一致。全部取自 html.ts 的 ico()，不引外部
 * 图标集——插件在离线环境里也要画得出来。
 */
const FOLD_ICON: Record<string, Parameters<typeof ico>[0]> = {
  ui: 'theme',
  layout: 'read',
  look: 'sparkle',
  eink: 'eink',
  marks: 'pen',
  data: 'folder',
  pdf: 'note',
  manga: 'grid',
  tts: 'cloud',
  ai: 'ai',
  bz: 'shelf',
  review: 'review',
  home: 'home',
  lic: 'seal',
  header: 'list',
  keys: 'board',
};

/**
 * 展开着的组（2026-12-02）。
 *
 * 折叠状态放在模块级 Set 里，不放 prefs：它只是「这次浏览看到哪」的
 * 临时状态，不该落盘（换台设备不该继承另一半的翻阅位置）。放模块级的
 * 理由：改任一设置都会 repaint() 整页重绘，状态若挂在 DOM 上会被一起
 * 冲掉——用户刚点开一组、改个开关，整页又全收起来了。
 *
 * **默认全收起**：设置项多，一屏先看 15 个组名比先看一堵墙好。
 */
export const FOLD_OPEN = new Set<string>();

/**
 * 一张设置卡（组 → 折叠组，2026-12-02）。
 *
 * `id` 是折叠组的落点，固定 `bz-set-<id>`；`tut` 给了就在组头右侧挂一颗
 * 「看教程」（PDF / 朗读 / AI / 漫画四组，以及 bz / bz review / bz home
 * 三个插件组）。`summary` 是收起时也看得见的
 * 当前值（版式写「书宋 · 26px · 1.7」），组一收起，整页仍读得出各组的现状。
 *
 * 标题保持纯文本：别把按钮塞进 <h3>，按 `<h3>` 认组的地方（分组断言、
 * 窄屏摊平顺序）会把按钮字一起读成组名。
 *
 * 锁着的组（`attr` 带 data-act="unlock"）**也折叠**：先展开看清里面有什么，
 * 再决定买不买——这正是「设置项多、先看组名」想要的读法。点组体空白处仍
 * 冒泡到组 div 的 unlock 弹层；组头自己有 setfold，closest 优先命中它。
 */
function grp(
  id: string,
  title: string,
  body: string,
  opts: { tut?: string; wide?: boolean; cls?: string; attr?: string; summary?: string } = {},
): string {
  const rows = (body.match(/class="bzs-setrow|class="bzs-cap[ "]/g) ?? []).length;
  const open = FOLD_OPEN.has(id);
  const cls = ['bzs-setgrp', 'bzs-fold', open ? 'is-open' : '', opts.wide ? 'wide' : '', opts.cls || '']
    .filter(Boolean)
    .join(' ');
  const sum = opts.summary || '';
  return `<div class="${cls}" id="bz-set-${id}"${opts.attr || ''}>
    <div class="bzs-foldhead" role="button" tabindex="0" data-act="setfold" data-k="${id}" aria-expanded="${open}">
      <span class="bzs-foldico">${ico(FOLD_ICON[id] ?? 'gear')}</span>
      <div class="bzs-foldtx"><h3>${title}</h3>${sum ? `<span class="bzs-foldsum">${esc(sum)}</span>` : ''}</div>
      ${opts.tut || ''}
      <span class="bzs-foldnum">${rows}</span>
      <span class="bzs-foldchev">${ico('chevron')}</span>
    </div>
    <div class="bzs-foldbody"><div class="bzs-foldinner"><div class="bzs-foldpad">${body}</div></div></div>
  </div>`;
}

/**
 * 组内分区（2026-11-17）。
 *
 * 只在 6 行以上的组里用：行数少时分区本身就是噪音。一块浅底小面板 +
 * 一枚铜色小横杠的标题，把「这一堆在讲什么」直接写出来。
 * `cls` 给 PDF 的锁定态用（`is-locked` 只包住要解锁的两块）。
 */
/**
 * 组内的一块。
 *
 * 2026-12-02：分区小标题（「文字」「页面」这类 11px 旁注）去掉——用户说
 * 「只去掉小标题」，别的都别动。标题不画也不再挂 aria-label（插件生成的
 * DOM 一律不挂悬停气泡属性，见 AGENTS），块与块之间只靠 10px 空隙分开。
 */
function sub(_title: string, body: string, cls = '', attr = ''): string {
  return `<div class="bzs-sub${cls ? ` ${cls}` : ''}"${attr}>${body}</div>`;
}

/**
 * 设置页顶部那条「关于」（2026-12-02 改成品牌头）。
 *
 * 左边一枚铜底书页图标（不是「bz」两个字母：页面上已经写着 bz Reader，
 * 字母方块是第三遍重复），右接品牌名与版本号；再右是授权徽章；最右是
 * 五个出口。
 *
 * 版本号与授权徽章紧跟品牌名：「我这是哪一版」「我买没买」是同一类
 * 问题，不该让人先翻到页尾的授权组再回来。五个出口都是「离开设置页去
 * 别处」的入口，不是设置项——这也是它横跨整栏的理由：它是整页的题头，
 * 不是列表里的又一个方框。
 *
 * `<h3>关于</h3>` 保留但视觉隐藏：读屏与按 h3 认组的断言都还要它，
 * 屏幕上则由品牌名承担标题的角色。
 */
function aboutBar(version: string, paid: boolean, patron: boolean, name?: string): string {
  const ver = version ? `v${esc(version)}` : t('settings.about.version');
  /* 授权徽章只有一枚（2026-11-10）：普通码写「高级版」，赞助人码换成
     「赞助人」，报过 nickname 就写昵称。两枚同款铜印胶囊、只换文字——
     并排两枚会让人以为「高级版」和「赞助人」是两档不同权益，而事实是
     赞助人本来就包含高级版。
     昵称来自我们签的码，照样转义——签名保证来源，不保证字符安全。 */
  const paidLabel = patron ? (name ? esc(name) : t('settings.about.patron')) : t('settings.about.paid');
  const label = paid ? paidLabel : t('settings.about.base');
  /* 读屏读「赞助人 · 面包」：只念名字等于没说身份。身份说明改用视觉隐藏文本，
     不挂 aria-label / title——那两个会变悬停气泡。基础版不挂——没买的人不该被打上身份。 */
  const hint = patron ? t('settings.about.patron') : t('settings.about.paid');
  const seal = paid ? ico('seal', 'bzs-badge-seal') : '';
  const sr = paid ? `<span class="bzs-sr-only">${hint}</span>` : '';
  /* 文字单独包一层：徽章是 inline-flex，直接塞文本节点时 overflow /
     text-overflow 都管不到它——长昵称会顶出胶囊（2026-12-02 真机）。 */
  /* 视频教程每种语言都给（2026-12-01）：地址由 videoTutorialUrl() 按语言挑，
     简体中文 B 站、繁体中文走中文合集、其余语言走英文合集。QQ 群仍是中文
     生态专属，非简体中文连它前面那个分隔点一起收掉。 */
  const badge = `<span class="bzs-about-badge${paid ? '' : ' is-base'}${paid && patron ? ' is-patron' : ''}">${seal}${sr}<span class="bzs-about-badgetx">${label}</span></span>`;
  return `<div class="bzs-setgrp wide bzs-about">
      <h3>${t('settings.about')}</h3>
      <span class="bzs-about-logo">${ico('read')}</span>
      <span class="bzs-about-t"><b>bz Reader</b><span class="bzs-about-ver">${ver}</span></span>
      ${badge}
      <span class="sp"></span>
      <span class="bzs-about-links">
      <button class="bzs-about-link" data-act="aboutgithub"><span class="bzs-sr-only">${t('settings.about.repo')}</span>
        ${githubIcon(15)}<b>GitHub</b>
      </button>
      <span class="dot"></span>
      <button class="bzs-about-link" data-act="aboutvideo"><span class="bzs-sr-only">${t('settings.about.videoTip')}</span>
        ${ico('video')}<b>${t('settings.about.video')}</b>
      </button>
      <span class="dot"></span>
      ${isChineseUI() ? `<button class="bzs-about-link" data-act="copygroup"><span class="bzs-sr-only">${t('settings.about.groupTip')}</span>
        ${ico('group')}<b>${t('settings.about.group')}</b><i>${esc(currentQqGroupNumber())}</i>
      </button>
      <span class="dot"></span>` : ''}
      <button class="bzs-about-link" data-act="support"><span class="bzs-sr-only">${t('settings.about.supportTip')}</span>
        ${ico('heart')}<b>${t('settings.about.support')}</b>
      </button>
      <span class="dot"></span>
      <button class="bzs-about-link" data-act="changelog"><span class="bzs-sr-only">${t('settings.about.changelogTip')}</span>
        ${ico('history')}<b>${t('settings.about.changelog')}</b>
      </button>
      </span>
    </div>`;
}

/** 核对时刻：本地时区的「YYYY-MM-DD HH:mm」，不显示秒 */
function checkedAtText(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function viewSettings(v: SettingsView): string {
  const p = v.prefs;
  const s = v.settings;
  const mobile = v.mobile ?? isMobileShell();
  /* 授权结论页头（关于条）与页尾（授权组）都要用，取一次 */
  const ent = entitlement();
  const paid = ent.tier === 'paid';

  /* 教程链接：组标题右侧与能力卡底部共用同一颗（铜色小字 + 播放图标）。
     2026-11-14 提到朗读组之前——朗读组在页面上出现得更早，定义留在后面
     会「使用前未声明」。 */
  const tutBtn = (act: string, key: MsgKey): string =>
    isChineseUI()
      ? `<button class="bzs-bztut" data-act="${act}">${ico('video')}<span>${t(key)}</span></button>`
      : '';

  /* 界面语言：放最前，因为它是「其他设置长什么样」的前提。
     auto = 跟随 Obsidian；手动选了之后不再看宿主——用户特意选中文，
     换台英文 Obsidian 不该把界面翻回去。

     九档（auto + 八种）在单行里放不下：2026-11-17 起标签独占一行、
     选择器吃满整宽（.bzs-setrow.is-stack），窄列也不会把一个字挤成两行。
     语言名一律用**自称**（Deutsch / 日本語），这几条不走 t()：只会德语的
     人在中文界面里也得找得到 "Deutsch"。

     组内没有说明行：2026-11-05 去掉，选择器本身就是全部交互。 */
  const languageOpts: Array<[string, string]> = [
    ['auto', t('settings.language.auto')],
    ...LOCALES.map((l) => [l, LOCALE_NAMES[l]] as [string, string]),
  ];
  const languageGrp = grp(
    'ui',
    t('settings.grp.ui'),
    `<div class="bzs-setrow is-stack"><label>${t('settings.language')}</label><div class="bzs-seg bzs-seg-wrap">${languageOpts
      .map(
        (o) =>
          `<button class="${String(s.language) === o[0] ? 'on' : ''}" data-act="setlang" data-k="language" data-v="${o[0]}">${o[1]}</button>`,
      )
      .join('')}</div></div>`,
    { summary: s.language === 'auto' ? t('settings.language.auto') : LOCALE_NAMES[s.language] },
  );

  /* 版式分两块：文字（字号 / 行高 / 边距 / 对齐）与页面（方向 / 分栏 / 翻页）。
     八行摊成一堵墙的时候，找「分栏」得从头扫到尾。 */
  const layoutGrp = grp(
    'layout',
    t('settings.grp.layout'),
    sub(
      t('settings.sub.text'),
      `<div class="bzs-setrow"><label>${t('settings.font')}</label>${seg(
        'fontFamily',
        FONT_FAMILIES.map((f) => [f.value, fontLabel(f.value)] as [string, string]),
        p.fontFamily,
        'setpref',
        /* 四档在手机窄栏里会被 flex 挤成「3 + 1」（最后档独占一整行）：
           改两列网格，2×2 排。见 study.css 的 .bzs-seg-2。 */
        'bzs-seg bzs-seg-wrap bzs-seg-2',
      )}</div>
      ${range('fontSize', t('settings.fontSize'), p.fontSize, FONT_SIZE_RANGE.min, FONT_SIZE_RANGE.max, FONT_SIZE_RANGE.step, (x) => `${x}px`)}
      ${range('lineHeight', t('settings.lineHeight'), p.lineHeight, LINE_HEIGHT_RANGE.min, LINE_HEIGHT_RANGE.max, LINE_HEIGHT_RANGE.step, (x) => x.toFixed(1))}
      ${range('paragraphSpacing', t('settings.paragraphSpacing'), p.paragraphSpacing, PARAGRAPH_SPACING_RANGE.min, PARAGRAPH_SPACING_RANGE.max, PARAGRAPH_SPACING_RANGE.step, (x) => (x > 0 ? `${x.toFixed(1)}em` : t('settings.paragraphSpacing.follow')))}
      ${range('margin', t('settings.margin'), p.margin, MARGIN_RANGE.min, MARGIN_RANGE.max, MARGIN_RANGE.step, (x) => `${x}px`)}
      <div class="bzs-setrow"><label>${t('settings.align')}</label>${seg(
        'align',
        [
          ['justify', t('settings.align.justify')],
          ['left', t('settings.align.left')],
        ],
        p.align,
      )}</div>`,
    ) +
      sub(
        t('settings.sub.page'),
        `<div class="bzs-setrow"><label>${t('settings.direction')}</label>${seg(
          'layout',
          [
            ['horizontal', t('settings.direction.h')],
            ['vertical', t('settings.direction.v')],
          ],
          p.layout,
        )}</div>
      ${
        /* 手机竖屏恒为单栏（引擎的容器方向规则写死 1），这一行给了也白给 */
        mobile
          ? ''
          : `<div class="bzs-setrow"><label>${t('settings.columns')}</label>${seg(
              'columns',
              [
                ['1', t('settings.columns.1')],
                ['2', t('settings.columns.2')],
              ],
              String(p.columns),
            )}</div>`
      }
      ${
        /* 桌面点正文翻页：默认关（正文点下去是选字 / 点链接，不是翻页）。
           只有桌面有这一项——手机那儿点按就是唯一的翻页手势，没有开关可关。 */
        mobile ? '' : prefToggle('desktopTapTurn', p.desktopTapTurn === true, t('settings.desktopTapTurn'))
      }
      ${prefToggle('pageAnimation', p.pageAnimation === true, t('settings.pageAnimation'))}
      ${prefToggle('imageZoom', p.imageZoom === true, t('settings.imageZoom'))}
      ${prefToggle('keepAwake', p.keepAwake === true, t('settings.keepAwake'))}`,
      ),
    { summary: `${fontLabel(p.fontFamily)} · ${p.fontSize}px · ${p.lineHeight.toFixed(1)}` },
  );

  /* 外观只剩强调色一项：底色与文字跟随 Obsidian，不再有皮肤可挑。
     第一档是「跟随 Obsidian」，用户换主题或切明暗时它自己跟着变。
     八档同样独占一行（见 .bzs-setrow.is-stack）。 */
  const accentBtns = ACCENT_OPTIONS.map(
    (a) =>
      `<button class="${p.accent === a.value ? 'on' : ''}" data-act="setpref" data-k="accent" data-v="${a.value}"><span class="dot" style="background:${
        a.css || 'var(--interactive-accent)'
      }"></span>${accentLabel(a.value)}</button>`,
  ).join('');
  /* 工具条样式：文字 / 图标。默认文字（老用户升级后外观不变）；
     图标模式下按钮只剩一枚宿主图标，窄屏能省出一截。 */
  const toolbarStyleBtns = seg(
    'toolbarStyle',
    [
      ['text', t('settings.toolbarStyle.text')],
      ['icon', t('settings.toolbarStyle.icon')],
    ],
    p.toolbarStyle,
  );
  /* 阅读页页码：关（默认）/ 本章 / 全书。正文上一行小字，不占高度；
     默认关是老用户的界面不该变，想要的人自己开。 */
  const pageLabelBtns = seg(
    'pageLabel',
    [
      ['off', t('settings.pageLabel.off')],
      ['chapter', t('settings.pageLabel.chapter')],
      ['book', t('settings.pageLabel.book')],
    ],
    p.pageLabel,
  );

  /**
   * 划词工具条（2026-11-29，QQ 群反馈）：用户自己排顺序、决定每颗去哪儿。
   *
   * 预览直接用生产环境的 `toolbarHtml`——设置里长什么样，书里就长什么样。
   * 桌面三态：条上 / ⋯（收进菜单）/ 关闭；手机两态：条上 / 关闭——手机固定
   * 只露前三颗，「⋯」这一档不存在，两态和上下箭头就能排在同一行。
   * 桌面拖动排序，手机只用箭头（长按拖动会跟设置页滚动打架）。
   */
  const tb = p.toolbar;
  const tbRows = tb.order
    .map((act, i) => {
      const item = toolbarItemOf(act, true);
      if (!item) return '';
      const slot: ToolbarSlot = tb.slots[act] ?? 'bar';
      /* 手机端没有「⋯」：旧数据里残留的 more 按「条上」显示（布局层也按条上排） */
      const onBar = mobile ? slot !== 'off' : slot === 'bar';
      const moreBtn = mobile
        ? ''
        : `<button class="${slot === 'more' ? 'on' : ''}" data-act="tbslot" data-k="${act}" data-v="more">${t('settings.toolbar.slot.more')}</button>`;
      return `<div class="bzs-tbrow" data-k="${act}"${mobile ? '' : ' draggable="true"'}>
        ${mobile ? '' : '<span class="bzs-tbhandle" data-icon="grip-vertical" aria-hidden="true"></span>'}
        <span class="bzs-hicon" data-icon="${esc(item.icon)}"></span>
        <span class="bzs-tbname">${esc(t(item.key))}</span>
        <div class="bzs-seg bzs-tbseg${mobile ? ' is-two' : ''}">
          <button class="${onBar ? 'on' : ''}" data-act="tbslot" data-k="${act}" data-v="bar">${t('settings.toolbar.slot.bar')}</button>
          ${moreBtn}
          <button class="${slot === 'off' ? 'on' : ''}" data-act="tbslot" data-k="${act}" data-v="off">${t('settings.toolbar.slot.off')}</button>
        </div>
        <button class="bzs-btn sm bzs-tbmove" data-act="tbmove" data-k="${act}" data-v="-1" ${i === 0 ? 'disabled' : ''}><span class="bzs-sr-only">${t('settings.toolbar.up')}</span>↑</button>
        <button class="bzs-btn sm bzs-tbmove" data-act="tbmove" data-k="${act}" data-v="1" ${i === tb.order.length - 1 ? 'disabled' : ''}><span class="bzs-sr-only">${t('settings.toolbar.down')}</span>↓</button>
      </div>`;
    })
    .join('');
  const tbBlock = sub(
    t('settings.toolbar.title'),
    `<div class="bzs-tbprev" data-role="tbprev">${toolbarHtml({
      marked: false,
      compact: mobile,
      kb: true,
      layout: tb,
      acts: SELECTION_ACTS,
      icon: p.toolbarStyle === 'icon',
    })}</div>
      <div class="bzs-tbrows">${tbRows}</div>
      <div class="bzs-tbreset"><button class="bzs-btn sm" data-act="tbreset">${t('settings.toolbar.reset')}</button></div>`,
  );

  const lookGrp = grp(
    'look',
    t('settings.grp.look'),
    /* 墨水屏模式已独立成组（2026-12-09）。它打开后强调色不再生效
       （书页与壳层都按到墨色），所以本组仍先收起那一行，免得留一个
       「选了没反应」的假开关；关掉即恢复。 */
    `${p.eink === true ? '' : `<div class="bzs-setrow is-stack"><label>${t('settings.accent')}</label><div class="bzs-seg bzs-seg-wrap">${accentBtns}</div></div>`}
      <div class="bzs-setrow"><label>${t('settings.toolbarStyle')}</label>${toolbarStyleBtns}</div>
      ${tbBlock}
      <div class="bzs-setrow"><label>${t('settings.pageLabel')}</label>${pageLabelBtns}</div>
      ${prefToggle('chapterLabel', p.chapterLabel !== false, t('settings.chapterLabel'))}
      <div class="bzs-setrow"><label>${t('settings.footnote')}</label>${seg(
        'footnote',
        // 浮窗已并入基础版：两个选项都是真实可用的
        [
          ['popup', t('settings.footnote.popup')],
          ['jump', t('settings.footnote.jump')],
        ],
        p.footnote,
      )}</div>`,
    { summary: p.eink === true ? '' : accentLabel(p.accent) },
  );

  /* 墨水屏单独成组（2026-12-09）：它是整套渲染约束，不是强调色旁边的
     又一颗附属开关。组里只放开关和一句边界说明，收起时摘要报开 / 关。 */
  const einkGrp = grp(
    'eink',
    t('settings.grp.eink'),
    `${prefToggle('eink', p.eink === true, t('settings.eink'))}
      <div class="bzs-mini" style="margin-top:2px">${t('settings.eink.hint')}</div>`,
    { summary: p.eink === true ? t('settings.eink.on') : t('settings.eink.off') },
  );

  /* 标注组只剩能动手的三项：画笔、导出目录、带想法。「摘录链接」那一行没有
     任何控件，讲的双链能力在复制书摘时本来就有，2026-11-05 整行去掉。
     笔色五档走 bzs-seg-wrap：与语言、强调色同一套格子下限，窄窗不会叠字。
     2026-11-17：说明行去掉（用户定稿），色点本身就是「上次用的那个」。 */
  /* 双链模板（2026-11-23）：导出与复制各一套四档，档位、标签、变量、预览
     全部相同——都是多行 Markdown / callout；只有配置与 action 分开。
     预览用固定示例数据，不随时间变；切换档位 / 输入正文时局部刷新。 */
  const templateBlock = (kind: 'export' | 'copy'): string => {
    const isExport = kind === 'export';
    const id: string = isExport ? s.exportTemplate ?? 'simple' : s.copyTemplate ?? 'simple';
    const custom = isExport ? s.exportTemplateCustom : s.copyTemplateCustom;
    const act = isExport ? 'setlinktpl' : 'setcopytpl';
    const key = isExport ? 'exportTemplateCustom' : 'copyTemplateCustom';
    /* 四档与文案完全复用导出那套，复制侧不再另设单行别名档 */
    const opts: readonly (readonly [string, string])[] = [
      ['simple', t('settings.linkTpl.simple')],
      ['quote', t('settings.linkTpl.quote')],
      ['detail', t('settings.linkTpl.detail')],
      ['custom', t('settings.linkTpl.custom')],
    ];
    const tplText = isExport
      ? (s.exportTemplate === 'custom' ? s.exportTemplateCustom : builtinTemplate(s.exportTemplate ?? 'simple'))
      : (s.copyTemplate === 'custom' ? s.copyTemplateCustom : builtinTemplate(s.copyTemplate ?? 'simple'));
    const previewText = renderExportItem(tplText, previewVars());
    const vars = PLACEHOLDERS;
    return `
      <div class="bzs-setrow is-stack"><label>${t(isExport ? 'settings.linkTpl' : 'settings.copyTpl')}</label>
        <div class="hint">${t(isExport ? 'settings.linkTpl.hint' : 'settings.copyTpl.hint')}</div>
        <div class="bzs-seg bzs-seg-wrap">
          ${opts.map(([oid, olabel]) => `<button class="${id === oid ? 'on' : ''}" data-act="${act}" data-v="${oid}">${olabel}</button>`).join('')}
        </div>
      </div>
      <div class="bzs-setrow is-stack" ${isExport ? 'data-linktpl-custom' : 'data-copytpl-custom'}${id === 'custom' ? '' : ' hidden'}>
        <textarea class="bzs-tpl-custom" data-role="setting" data-k="${key}" rows="4" placeholder="${t(isExport ? 'settings.linkTpl.custom.ph' : 'settings.copyTpl.custom.ph')}">${esc(custom)}</textarea>
        <div class="hint">${t(isExport ? 'settings.linkTpl.vars' : 'settings.copyTpl.vars')}</div>
        <div class="bzs-tpl-vars">${vars.map(
          (p) => `<button type="button" data-act="insertvar" data-target="${key}" data-v="${p}">${p}</button>`,
        ).join('')}</div>
      </div>
      <div class="bzs-setrow is-stack"><label>${t(isExport ? 'settings.linkTpl.preview' : 'settings.copyTpl.preview')}</label>
        <pre class="bzs-tpl-preview" ${isExport ? 'data-linktpl-preview' : 'data-copytpl-preview'}>${esc(previewText)}</pre>
      </div>`;
  };
  const tplBlock = templateBlock('export') + templateBlock('copy');

  const marksGrp = grp(
    'marks',
    t('settings.grp.marks'),
    `<div class="bzs-setrow"><label>${t('settings.pen')}</label><div class="bzs-seg bzs-seg-wrap">${HIGHLIGHT_COLORS.map(
      (c) =>
        `<button class="${v.pen === c.value ? 'on' : ''}" data-act="setpen" data-v="${c.value}"><span class="dot" style="background:${c.css}"></span>${colorLabel(c.value)}</button>`,
    ).join('')}</div></div>
      ${
        /* 选中自动划线（2026-11-29）：只在桌面端给这一行——移动端选中之后
           还要拖两端手柄扩选，没有「松手」这个终点，一落线就把扩选打断 */
        mobile ? '' : prefToggle('autoMark', p.autoMark === true, t('settings.autoMark'))
      }
      <div class="bzs-setrow"><label>${t('settings.markSort')}</label>${seg(
        'markSort',
        [
          ['time', t('settings.markSort.time')],
          ['text', t('settings.markSort.text')],
        ],
        p.markSort,
      )}</div>
      <div class="bzs-setrow"><label>${t('settings.exportDir')}</label>
        <button class="bzs-pickdir" data-act="pickexportdir"><span class="bzs-sr-only">${t('settings.pickFromList')}</span>
          <span>${esc(exportDirOf(s))}/</span>${ico('folder') || ''}<i>${t('settings.pick')}</i>
        </button></div>
      ${toggle('exportComments', s.exportComments, t('settings.exportComments'))}
      ${tplBlock}`,
    { summary: colorLabel(v.pen) },
  );

  /* 数据组分三块：目录 / 备份与恢复 / 排查。
     目录一律只给选择器，不给输入框：vault 路径有口径（分隔符、首尾斜杠、
     大小写），手打死角很多，错了还不报错——文件会写进别处。
     备份说明紧跟在备份按钮下面（它说的是备份，不该挂在调试开关的脚下）；
     调试那一项只留一句「只在排查问题时打开」。 */
  const dir = dataDirOf();
  const importDir = importDirOf(s);
  const dataGrp = grp(
    'data',
    t('settings.grp.data'),
    sub(
      t('settings.sub.dirs'),
      `<div class="bzs-setrow"><label>${t('settings.importDir')}</label>
        <button class="bzs-pickdir" data-act="pickimportdir"><span class="bzs-sr-only">${t('settings.pickFolder')}</span>
          <span>${esc(importDir)}/</span>${ico('folder') || ''}<i>${t('settings.pick')}</i>
        </button></div>
      <div class="bzs-setrow"><label>${t('settings.dataDir')}</label>
        <button class="bzs-pickdir" data-act="pickdatadir"><span class="bzs-sr-only">${t('settings.pickFromList')}</span>
          <span>${esc(dir)}/</span>${ico('folder') || ''}<i>${t('settings.pick')}</i>
        </button></div>`,
    ) +
      sub(
        t('settings.backupRestore'),
        `<div class="bzs-setrow"><label>${t('settings.backupRestore')}</label>
          <button class="bzs-btn sm" data-act="backup"><span class="bzs-sr-only">${t('settings.backup.tip')}</span>${t('settings.backup')}</button>
          <button class="bzs-btn sm" data-act="restore"><span class="bzs-sr-only">${t('settings.restore.tip')}</span>${t('settings.restore')}</button></div>
        <div class="bzs-mini bzs-subnote">${t('settings.data.hint')}</div>`,
      ) +
      sub(
        t('settings.sub.debug'),
        `${toggle('debugLog', s.debugLog, t('settings.debugLog'))}
        <div class="bzs-mini bzs-subnote">${t('settings.debugLog.hint')}
          <button class="bzs-btn sm" data-act="debugcopy">${t('settings.debugLog.copy')}</button>
        </div>`,
      ),
    { summary: exportDirOf(s).replace(/\/+$/, '').split('/').pop() || '/' },
  );

  /* PDF 单独一组：翻页 / 单双页 / 缩放 / 批注 / 反链 / 导出倍率 / 自动复制 /
     链接别名，2026-11-17 起扫描页识别也并进来（它是 PDF 的一个子话题）。
     PDF 整本都属高级版：锁定只包住「阅读」与「导出与链接」两块，**扫描页
     识别照旧可点**——它本来就不在付费门里，整卡上锁会把它一起关掉。
     2026-11-10：PDF 在对照表里单独成段，锁标指向那一小段（cap 'pdf'），
     不再借用「更多格式」那一行。 */
  const pdfUnlocked = can('pdf');
  const pdfLock = pdfUnlocked ? '' : 'is-locked';
  const pdfLockAttr = pdfUnlocked ? '' : ' data-act="unlock" data-mode="pdf"';
  const pdfLockSr = pdfUnlocked ? '' : `<span class="bzs-sr-only">${t('settings.locked')}</span>`;
  /* 本组三套分段控件一律带 bzs-seg-wrap，并按档数挂 pdf4 / pdf3：
     手机上设置卡片只有 ~300px，flex 平分会把四档挤成「3 个一行 + 最后一个
     被拉成整条」；桌面右列 ~340px 时 auto-fit 也只算得出 3 列，四档会变 3+1。
     列数统一交给 study.css（桌面 4/3）与 mobile.css（窄屏 2/3）。
     链接别名只列三档（📖 档收起来了，见下方 seg），挂 pdf3。 */
  const exportScaleBtns = seg(
    'pdfExportScale',
    [1, 2, 3].map((n) => [String(n), `${n}×`] as [string, string]),
    String(p.pdfExportScale),
    'setpref',
    'bzs-seg bzs-seg-wrap bzs-seg-pdf3',
  );
  const pdfGrp = grp(
    'pdf',
    t('settings.grp.pdf'),
    sub(
      t('settings.sub.pdfRead'),
      `${pdfLockSr}<div class="bzs-setrow is-segrow"><label>${t('pdf.layout.flow')}</label>${seg(
        'pdfFlow',
        [
          ['scroll', t('pdf.layout.scroll')],
          ['paged', t('pdf.layout.paged')],
        ],
        p.pdfFlow,
      )}</div>
      <div class="bzs-setrow is-segrow"><label>${t('pdf.layout.pages')}</label>${seg(
        'pdfSpread',
        [
          ['single', t('pdf.layout.single')],
          ['spread', t('pdf.layout.spread')],
        ],
        p.pdfSpread ? 'spread' : 'single',
      )}</div>
      <div class="bzs-setrow is-segrow"><label>${t('settings.pdfZoom')}</label>${seg(
        'pdfZoom',
        [
          ['auto', t('settings.pdfZoom.auto')],
          ['width', t('settings.pdfZoom.width')],
          ['page', t('settings.pdfZoom.page')],
          ['actual', t('settings.pdfZoom.actual')],
        ],
        p.pdfZoom,
        'setpref',
        'bzs-seg bzs-seg-wrap bzs-seg-pdf4',
      )}</div>
      <div class="bzs-setrow"><label>${t('settings.pdfAnnots')}</label><button class="bzs-switch${
        p.pdfAnnots ? ' on' : ''
      }" data-act="setpref" data-k="pdfAnnots" data-v="${p.pdfAnnots ? '0' : '1'}"><span class="bzs-sr-only">${t(
        'settings.pdfAnnots',
      )}</span></button></div>
      <div class="bzs-setrow"><label>${t('settings.pdfBacklinks')}</label><button class="bzs-switch${
        p.pdfBacklinks ? ' on' : ''
      }" data-act="setpref" data-k="pdfBacklinks" data-v="${p.pdfBacklinks ? '0' : '1'}"><span class="bzs-sr-only">${t(
        'settings.pdfBacklinks',
      )}</span></button></div>
      <div class="bzs-setrow is-segrow"><label>${t('settings.pdfDark')}</label>${seg(
        'pdfDark',
        [
          ['auto', t('settings.pdfDark.auto')],
          ['on', t('settings.pdfDark.on')],
          ['off', t('settings.pdfDark.off')],
        ],
        p.pdfDark,
        'setpref',
        'bzs-seg bzs-seg-wrap bzs-seg-pdf3',
      )}</div>
      ${range(
        'pdfDarkDim',
        t('settings.pdfDarkDim'),
        p.pdfDarkDim,
        PDF_DARK_DIM_RANGE.min,
        PDF_DARK_DIM_RANGE.max,
        PDF_DARK_DIM_RANGE.step,
        (x) => `${x}%`,
      )}`,
      pdfLock,
      pdfLockAttr,
    ) +
      sub(
        t('settings.sub.pdfExport'),
        `${pdfLockSr}<div class="bzs-setrow is-segrow"><label>${t('settings.pdfExportScale')}</label>${exportScaleBtns}</div>
      <div class="bzs-setrow"><label>${t('settings.pdfAutoLink')}</label><button class="bzs-switch${
        p.pdfAutoLink ? ' on' : ''
      }" data-act="setpref" data-k="pdfAutoLink" data-v="${p.pdfAutoLink ? '0' : '1'}"><span class="bzs-sr-only">${t(
        'settings.pdfAutoLink',
      )}</span></button></div>
      <div class="bzs-setrow is-segrow"><label>${t('settings.pdfLinkLabel')}</label>${seg(
        'pdfLinkLabel',
        /* 只列三档：📖（emoji）档从面板收起（2026-11-10），面板更干净；
           prefs / 链接渲染仍认 'emoji'，已选该档的老数据照旧生效。 */
        [
          ['text', t('settings.pdfLinkLabel.text')],
          ['page', t('settings.pdfLinkLabel.page')],
          ['titlePage', t('settings.pdfLinkLabel.titlePage')],
        ],
        p.pdfLinkLabel,
        'setpref',
        'bzs-seg bzs-seg-wrap bzs-seg-pdf3',
      )}</div>`,
        pdfLock,
        pdfLockAttr,
      ) +
      sub(
        t('settings.grp.pdfOcr'),
        `<div class="bzs-setrow is-segrow"><label>${t('settings.pdfOcrEngine')}</label>${seg(
          'pdfOcrEngine',
          /* 手机上不列要连电脑 127.0.0.1 的外部 OCR 服务：连不上，列了只会
             让人填一个永远不通的地址（本地 TTS 早就是这个口径） */
          ocrEngineChoices(mobile).map(
            (id): [string, string] => [
              id,
              t(id === 'http' ? 'settings.pdfOcrEngine.http' : 'settings.pdfOcrEngine.deepseek'),
            ],
          ),
          /* 显示用户点的那个，而不是「实际生效」的那个：选了外部服务却没填
             地址就弹回 DeepSeek，点上去像没反应（2026-11-15 用户指出）。
             回退只留在运行期，这里如实显示选择，下面用一句提示说清。 */
          s.pdfOcr.engine,
          'setocr',
          'bzs-seg bzs-seg-pdf2',
        )}</div>
      ${
        /* 回退不是装饰而是实时状态：只留一行小字，别占一整行设置。 */
        s.pdfOcr.engine === 'http' && !s.pdfOcr.url.trim()
          ? `<div class="bzs-mini bzs-warn">${t('settings.pdfOcrFallback')}</div>`
          : ''
      }
      ${
        s.pdfOcr.engine === 'http'
          ? `<div class="bzs-setrow"><label>${t('settings.pdfOcrUrl')}</label><input data-role="setting" data-k="pdfOcr.url" placeholder="http://127.0.0.1:1224/api/ocr" value="${esc(
              s.pdfOcr.url,
            )}" style="flex:1" spellcheck="false"></div>
      <div class="bzs-setrow"><label>${t('settings.pdfOcrDeploy')}</label>
        <button class="bzs-btn sm" data-act="ocrcopyprompt">${t('settings.pdfOcrDeploy.copy')}</button>
      </div>`
          : `<div class="bzs-setrow"><label>${t('settings.pdfOcrBaseUrl')}</label><input data-role="setting" data-k="pdfOcr.baseUrl" placeholder="https://api.deepseek.com" value="${esc(
              s.pdfOcr.baseUrl,
            )}" style="flex:1" spellcheck="false"></div>
      <div class="bzs-setrow"><label>${t('settings.pdfOcrModel')}</label><input data-role="setting" data-k="pdfOcr.model" placeholder="deepseek-flash" value="${esc(
              s.pdfOcr.model,
            )}" style="flex:1" spellcheck="false"></div>
      <div class="bzs-setrow"><label>${t('settings.pdfOcrKey')}</label><input type="password" data-role="setting" data-k="pdfOcr.apiKey" value="${esc(
              s.pdfOcr.apiKey,
            )}" style="flex:1" spellcheck="false"></div>`
      }
      <div class="bzs-setrow"><label>${t('settings.pdfOcrProbe')}</label>
        <button class="bzs-btn sm" data-act="ocrtest">${t('settings.pdfOcrProbe.run')}</button>
        <span class="bzs-mini" data-role="ocrprobe-out" style="margin-left:8px"></span>
      </div>`,
      ),
    { tut: tutBtn('pdftut', 'settings.bz.tut'), cls: 'bzs-setgrp-pdf', summary: p.pdfFlow === 'paged' ? t('pdf.layout.paged') : t('pdf.layout.scroll') },
  );

  /* 漫画（2026-11-15 转正）：这里是全局默认，正在读的那本可以单独覆盖，
     覆盖值存在 ReaderBook.mangaView。基础版整组灰掉、点一下弹对照表并高亮
     漫画那一行，与 PDF / AI 同口径。 */
  const mangaUnlocked = can('manga');
  const mp = p.manga;
  const mangaLock = mangaUnlocked ? '' : 'is-locked';
  const mangaLockAttr = mangaUnlocked ? '' : ' data-act="unlock" data-mode="manga"';
  const mangaLockSr = mangaUnlocked ? '' : `<span class="bzs-sr-only">${t('settings.locked')}</span>`;
  const mangaSwitch = (field: string, on: boolean, key: MsgKey): string =>
    `<div class="bzs-setrow"><label>${t(key)}</label><button class="bzs-switch${
      on ? ' on' : ''
    }" data-act="setpref" data-k="manga.${field}" data-v="${on ? '0' : '1'}"><span class="bzs-sr-only">${t(
      key,
    )}</span></button></div>`;
  /* 教程按钮只在中文界面出现；没有按钮时别留一个空的组头容器，
     与 grp() 的处理保持一致。 */
  const mangaTut = tutBtn('mangatut', 'settings.bz.tut');
  const mangaFlowText =
    mp.flow === 'paged'
      ? t('settings.manga.flow.paged')
      : mp.flow === 'vertical'
        ? t('settings.manga.flow.vertical')
        : mp.flow === 'horizontal'
          ? t('settings.manga.flow.horizontal')
          : t('settings.manga.flow.webtoon');
  const manga = grp(
    'manga',
    t('settings.grp.manga'),
    `${mangaLockSr}
      <div class="bzs-setrow is-segrow"><label>${t('settings.manga.direction')}</label>${seg(
        'manga.direction',
        [
          ['auto', t('settings.manga.direction.auto')],
          ['rtl', t('settings.manga.direction.rtl')],
          ['ltr', t('settings.manga.direction.ltr')],
        ],
        mp.direction,
        'setpref',
        'bzs-seg bzs-seg-wrap',
      )}</div>
      <div class="bzs-setrow is-segrow"><label>${t('settings.manga.flow')}</label>${seg(
        'manga.flow',
        [
          ['paged', t('settings.manga.flow.paged')],
          ['vertical', t('settings.manga.flow.vertical')],
          ['horizontal', t('settings.manga.flow.horizontal')],
          ['webtoon', t('settings.manga.flow.webtoon')],
        ],
        mp.flow,
        'setpref',
        'bzs-seg bzs-seg-wrap',
      )}</div>
      <div class="bzs-setrow is-segrow"><label>${t('settings.manga.fit')}</label>${seg(
        'manga.fit',
        [
          ['smart', t('settings.manga.fit.smart')],
          ['screen', t('settings.manga.fit.screen')],
          ['width', t('settings.manga.fit.width')],
          ['height', t('settings.manga.fit.height')],
          ['fill', t('settings.manga.fit.fill')],
          ['original', t('settings.manga.fit.original')],
        ],
        mp.fit,
        'setpref',
        'bzs-seg bzs-seg-wrap',
      )}</div>
      ${mangaSwitch('spread', mp.spread, 'settings.manga.spread')}
      ${mangaSwitch('splitWide', mp.splitWide, 'settings.manga.splitWide')}
      ${mangaSwitch('coverAlone', mp.coverAlone, 'settings.manga.coverAlone')}
      ${mangaSwitch('panels', mp.panels, 'settings.manga.panels')}
      ${mangaSwitch('crop', mp.crop, 'settings.manga.crop')}
      ${mangaSwitch('thumbs', mp.thumbs, 'settings.manga.thumbs')}
      ${mangaSwitch('tapReverse', mp.tapReverse, 'settings.manga.tapReverse')}
      <div class="bzs-mini" style="margin-top:2px">${t('settings.manga.hint')}</div>`,
    { tut: mangaTut, cls: mangaLock, attr: mangaLockAttr, summary: mangaFlowText },
  );

  /* 阅读页右上角图标：可排序、可收起。收起的进 ⋮；移动端最多露 3 颗。
     手机上不提供的那几项（并排 / 对照书籍 / 朗读）不列出来——
     列出来的话，用户能把它们拖进前三颗，头栏就多一颗点不动的按钮。
     PDF 那几颗照旧列出：它们在桌面 PDF 里还有用。
     2026-11-17：16 行改双列收纳（.bzs-icrows），整组高度砍半。 */
  const listed = userFacingActionIds().filter((id) => !(mobile && isMobileHiddenAction(id)));
  const headerOrder: string[] = (p.headerOrder.length ? p.headerOrder : userFacingActionIds().slice())
    .filter((id) => listed.includes(id as HeaderActionId));
  /* 用户顺序里没有的（新加的动作、或刚从手机切回桌面）按默认顺序补在后面 */
  for (const id of listed) if (!headerOrder.includes(id)) headerOrder.push(id);
  const headerRows = headerOrder
    .map((id, i) => {
      const spec = headerActionSpec(id as HeaderActionId);
      const hidden = p.headerHidden.includes(id);
      /* 标题前补一枚与头栏同款的图标：阅读页右上角只画图标、不写字，
         这里按名字找的人得靠形状把两处对上。图标先留空壳，页面挂上之后
         由 hydrateIcons 交给宿主的 setIcon 画（本插件不自绘近似图形）。 */
      return `<div class="bzs-icrow">
        <label><span class="bzs-hicon" data-icon="${esc(spec.icon)}"></span>${esc(spec.label)}</label>
        <button class="bzs-btn sm" data-act="headermove" data-k="${id}" data-v="-1" ${i === 0 ? 'disabled' : ''}>↑</button>
        <button class="bzs-btn sm" data-act="headermove" data-k="${id}" data-v="1" ${
          i === headerOrder.length - 1 ? 'disabled' : ''
        }>↓</button>
        <button class="bzs-switch${hidden ? '' : ' on'}" data-act="headertoggle" data-k="${id}"><span class="bzs-sr-only">${esc(
          spec.label,
        )}</span></button>
      </div>`;
    })
    .join('');
  const headerGrp = grp(
    'header',
    t('settings.grp.header'),
    `<div class="bzs-mini bzs-subnote">${t('settings.header.hint')}</div>
      <div class="bzs-icrows">${headerRows}</div>`,
    {
      wide: true,
      cls: 'bzs-setgrp-header',
      summary: t('settings.fold.items', { n: String(listed.length) }),
    },
  );

  /* 朗读（2026-11-14 二轮重做）：三张引擎卡，选中哪张只展开那张的字段。
     以前三档 seg 把所有字段堆在一起，换引擎要在一屏里找哪几行属于自己；
     现在「用哪个」和「怎么配」分成两步，一眼能看出当前在哪台引擎上。
     2026-11-17：连接 / 播放 / 缓存与离线切成三块小面板，不再是一堵墙；
     去掉「整本预生成」那一行（浮条上已经有那颗按钮，这里是第二个入口）。 */
  const ttsState = (id: TtsEngine): boolean =>
    ttsEngineReady({ engine: id, online: s.ttsOnline, local: s.ttsLocal });
  /* 卡上只留「名字 + 状态」：说明文字塞进三张小卡会把字挤成一片
     （2026-11-14 真机截图），要解释的挪到选中引擎下面一行，且只说一句。 */
  const engCard = (
    id: TtsEngine,
    icon: string,
    name: string,
    desc: string,
    state: string,
    ok: boolean,
  ): string => `<button class="bzs-engcard${p.ttsEngine === id ? ' on' : ''}" data-act="ttsengine" data-v="${id}"><span class="bzs-sr-only">${esc(desc)}</span>
      <span class="bzs-engicon">${ico(icon)}</span>
      <span class="bzs-engtx"><b>${name}</b></span>
      <span class="bzs-engst${ok ? ' ok' : ''}"><span class="dot"></span>${state}</span>
    </button>`;
  /* DeepSeek 的两把嗓子有中文名；其它服务的音色名就是服务里的 id，原样显示 */
  const voiceName = (v: string): string =>
    v === 'stella'
      ? t('settings.ttsVoice.stella')
      : v === 'tide'
        ? t('settings.ttsVoice.tide')
        : v || t('settings.ttsVoice.default');
  const voicePick = (engine: 'local' | 'online'): string => {
    const cur = engine === 'local' ? p.ttsVoiceLocal : p.ttsVoiceOnline;
    /* 「音色属于模型」这句进 title：它只在换完模型之后才用得上，常驻一行
       等于每屏都在讲一句大多数人当次不看的话（2026-11-14 版面瘦身）。 */
    return `<div class="bzs-setrow"><label>${t('settings.ttsVoice')}</label>
      <button class="bzs-voicepick" data-act="ttsvoices" data-v="${engine}"><span class="bzs-sr-only">${esc(
        t('settings.ttsVoice.modelHint'),
      )}</span>
        <span class="who">${esc(voiceName(cur))}</span>
        <span class="code">${esc(cur)}</span>
        ${ico('chevron-right')}
      </button></div>`;
  };
  const ttsGrp = grp(
    'tts',
    t('settings.grp.tts'),
    `<div class="bzs-engines">
        ${engCard(
          'online',
          'cloud',
          t('settings.ttsEngine.online'),
          t('settings.ttsEngine.onlineDesc'),
          t(ttsState('online') ? 'settings.ttsEngine.ready' : 'settings.ttsEngine.notReady'),
          ttsState('online'),
        )}
        ${engCard(
          'local',
          'server',
          t('settings.ttsEngine.local'),
          t('settings.ttsEngine.localDesc'),
          t(ttsState('local') ? 'settings.ttsEngine.ready' : 'settings.ttsEngine.notReady'),
          ttsState('local'),
        )}
        ${engCard(
          'system',
          'monitor',
          t('settings.ttsEngine.system'),
          t('settings.ttsEngine.systemDesc'),
          t('settings.ttsEngine.ready'),
          true,
        )}
      </div>
      ${isMobileShell() ? `<div class="bzs-mini bzs-subnote">${t('settings.ttsEngine.mobileHint')}</div>` : ''}
      ${
        p.ttsEngine === 'system'
          ? ''
          : sub(
              t('settings.ttsSub.conn'),
              `${
                p.ttsEngine === 'online'
                  ? `<div class="bzs-setrow"><label>${t('settings.ttsOnline.url')}</label>
        <input data-role="setting" data-k="ttsOnline.url" value="${esc(s.ttsOnline.url)}" style="flex:1"></div>
      ${s.ttsOnline.url ? '' : `<div class="bzs-mini bzs-subnote">${t('settings.ttsOnline.urlHint')}</div>`}
      <div class="bzs-setrow"><label>${t('settings.ttsOnline.model')}</label>
        <input data-role="setting" data-k="ttsOnline.model" value="${esc(s.ttsOnline.model)}" style="flex:1"></div>
      <div class="bzs-setrow"><label>${t('settings.ttsOnline.key')}</label>
        <input type="password" data-role="setting" data-k="ttsOnline.apiKey" value="${esc(s.ttsOnline.apiKey)}" style="flex:1"></div>
      ${voicePick('online')}`
                  : `<div class="bzs-setrow"><label>${t('settings.ttsLocal.url')}</label>
        <input data-role="setting" data-k="ttsLocal.url" value="${esc(s.ttsLocal.url)}" style="flex:1">
        <button class="bzs-btn sm" data-act="ttsprobe">${t('settings.ttsProbe')}</button></div>
      <div class="bzs-mini bzs-subnote" data-role="probe-out">${s.ttsLocal.url ? '' : t('settings.ttsLocal.urlHint')}</div>
      <div class="bzs-setrow"><label>${t('settings.ttsLocal.model')}</label>
        <input data-role="setting" data-k="ttsLocal.model" value="${esc(s.ttsLocal.model)}" style="flex:1"></div>
      <div class="bzs-setrow"><label>${t('settings.ttsLocal.key')}</label>
        <input type="password" data-role="setting" data-k="ttsLocal.apiKey" value="${esc(s.ttsLocal.apiKey)}" style="flex:1"></div>
      <div class="bzs-setrow"><label>${t('settings.ttsLocal.format')}</label>${seg(
        'ttsLocalFormat',
        [
          ['mp3', 'MP3'],
          ['wav', 'WAV'],
          ['opus', 'Opus'],
        ],
        s.ttsLocal.format,
      )}</div>
      ${voicePick('local')}
      <div class="bzs-setrow"><label>${t('settings.ttsDeploy')}</label>
        <button class="bzs-btn sm" data-act="ttscopyprompt">${t('settings.ttsDeploy.copy')}</button>
      </div>`
              }`,
            )
      }
      ${p.ttsEngine === 'system' ? `<div class="bzs-mini bzs-subnote">${t('settings.ttsEngine.systemHint')}</div>` : ''}
      ${sub(
        t('settings.ttsSub.play'),
        `<div class="bzs-setrow"><label>${t('settings.ttsTest')}</label>
        <button class="bzs-btn sm pri" data-act="ttstest">${t('settings.ttsTestNow')}</button>
        <span class="bzs-mini" data-role="ttstest-out"></span>
        <span class="bzs-mini" style="margin:0 0 0 auto">${
          p.ttsEngine === 'online' ? t('settings.ttsSpent', { chars: String(s.ttsStats.chars) }) : ''
        }</span>
      </div>
      ${range('ttsRate', t('settings.ttsRate'), p.ttsRate, TTS_RATE_RANGE.min, TTS_RATE_RANGE.max, TTS_RATE_RANGE.step, (x) => `${x.toFixed(1)}×`)}
      <div class="bzs-setrow"><label>${t('settings.ttsFollow')}</label>${seg(
        'ttsFollow',
        [
          ['1', t('settings.ttsFollow.on')],
          ['0', t('settings.ttsFollow.off')],
        ],
        p.ttsFollow ? '1' : '0',
      )}</div>`,
      )}
      ${sub(
          t('settings.ttsCache.title'),
          `${range(
            'ttsCacheMB',
            t('settings.ttsCache'),
            p.ttsCacheMB,
            TTS_CACHE_RANGE.min,
            TTS_CACHE_RANGE.max,
            TTS_CACHE_RANGE.step,
            (x) => `${x} MB`,
            `<button class="bzs-btn sm" data-act="ttscacheclear">${t('settings.ttsCache.clear')}</button>`,
          )}
        ${prefToggle('ttsOfflineSave', p.ttsOfflineSave, t('settings.ttsOffline.save'))}
        <div class="bzs-setrow"><label>${t('settings.ttsOffline.title')}</label>
          <span class="bzs-mini" style="margin:0;flex:1">${
            v.offline
              ? t('settings.ttsOffline.state', { chapters: String(v.offline.chapters), mb: String(v.offline.mb) })
              : t('settings.ttsOffline.none')
          }</span>
          <button class="bzs-btn sm" data-act="ttsofflinereload">${t('settings.ttsOffline.reload')}</button>
          ${v.offline ? `<button class="bzs-btn sm" data-act="ttsofflinedel">${t('settings.ttsOffline.clear')}</button>` : ''}
        </div>
        ${prefToggle('ttsPackFirst', p.ttsPackFirst, t('settings.ttsPackFirst'))}`,
      )}`,
    {
      tut: tutBtn('ttstut', 'settings.bz.tut'),
      summary: `${
        p.ttsEngine === 'online'
          ? t('settings.ttsEngine.online')
          : p.ttsEngine === 'local'
            ? t('settings.ttsEngine.local')
            : t('settings.ttsEngine.system')
      } · ${p.ttsRate.toFixed(1)}×`,
    },
  );

  /* AI 组（2026-11-23）：解释 / 翻译 / 摘要下放基础版后，用户必须能填自己的
     密钥才能用这三项——所以整组配置区向基础版开放，不再整组灰掉弹对照表。
     密钥配置本身不花钱；高级的部分（全书问答 / 追问 / 伴读 / 知识库）仍在
     各自入口按能力位拦截。2026-11-19：从 bz 主仓移植 18 家服务商注册表；
     接入 / 模型配置 / 问答三块分区，密钥与覆盖值按服务商分存互不污染。 */
  const aiReadonly = '';
  const aiDisabled = '';
  /* 「连上了」= bz 在且有嵌入模型。bz 装着但没选模型，索引照样建不了，
     对用户来说就是没连上——所以门禁看 model，不看 bz 在不在。 */
  const kbLinked = !!v.bz?.model;
  const pid = s.ai.provider || DEFAULT_AI_PROVIDER;
  const desc = getProviderDescriptor(pid);
  const eff = resolveAiConfig(s.ai);
  const custom = pid === 'custom';
  const keyK = custom ? 'ai.apiKey' : `ai.apiKeys.${pid}`;
  const modelK = custom ? 'ai.model' : `ai.modelOverrides.${pid}`;
  const keyValue = custom ? s.ai.apiKey : s.ai.apiKeys?.[pid] || '';
  const modelValue = custom ? s.ai.model : s.ai.modelOverrides?.[pid] || '';
  const levels = thinkingLevelsOf(pid);
  const thinkingValue = s.ai.thinkingOverrides?.[pid] || 'auto';
  const aiGrp = grp(
    'ai',
    t('settings.grp.ai'),
      sub(
        t('settings.ttsSub.conn'),
        `<div class="bzs-setrow"><label>${t('settings.ai.provider')}</label>
          <select data-role="setting" data-k="ai.provider" style="flex:1"${aiDisabled}>
            ${AI_PROVIDER_REGISTRY.map((p) => `<option value="${p.id}"${p.id === pid ? ' selected' : ''}>${esc(t(p.labelKey))}</option>`).join('')}
          </select></div>
      ${
        custom
          ? `<div class="bzs-setrow"><label>${t('settings.ai.customEndpoint')}</label>
               <input data-role="setting" data-k="ai.baseUrl" placeholder="https://api.example.com/v1" value="${esc(
                 s.ai.baseUrl,
               )}" style="flex:1"${aiReadonly}></div>
             <div class="bzs-setrow"><label>${t('settings.ai.customProtocol')}</label>
               <select data-role="setting" data-k="ai.customProtocol" style="flex:1"${aiDisabled}>
                 <option value="openai"${s.ai.customProtocol !== 'anthropic' ? ' selected' : ''}>${t(
                   'settings.ai.customProtocol.openai',
                 )}</option>
                 <option value="anthropic"${s.ai.customProtocol === 'anthropic' ? ' selected' : ''}>${t(
                   'settings.ai.customProtocol.anthropic',
                 )}</option>
               </select></div>
             <div class="bzs-setrow"><label>${t('settings.ai.customHeaders')}</label>
               <textarea data-role="setting" data-k="ai.customHeaders" rows="2" placeholder="${t(
                 'settings.ai.customHeadersPh',
               )}" style="flex:1;resize:vertical"${aiReadonly}>${esc(s.ai.customHeaders)}</textarea></div>
             <div class="bzs-mini">${esc(t('settings.ai.customHeadersDesc'))}</div>`
          : ''
      }
      <div class="bzs-setrow"><label>${esc(t(desc.apiKeyLabelKey))}</label>
        <input type="password" data-role="setting" data-k="${keyK}" placeholder="${t(
          'settings.ai.key.ph',
        )}" value="${esc(keyValue)}" style="flex:1"${aiReadonly}>
        <button class="bzs-btn sm" data-act="aiprovtest" data-k="${pid}"${aiDisabled}>${t('settings.ai.test')}</button></div>
      ${desc.apiKeyDescKey ? `<div class="bzs-mini">${esc(t(desc.apiKeyDescKey))}</div>` : ''}`,
      ) +
      sub(
        t('settings.ai.modelGroup'),
        `<div class="bzs-setrow"><label>${t('settings.ai.modelName')}</label>
          <input data-role="setting" data-k="${modelK}" placeholder="${esc(
            desc.model || t('settings.ai.model.ph'),
          )}" value="${esc(modelValue)}" style="flex:1"${aiReadonly}>
          <button class="bzs-btn sm" data-act="aifetchmodels"${aiDisabled}>${t('settings.ai.fetchModels')}</button></div>
        <div class="bzs-setrow"><label>${t('settings.ai.maxTokens')}</label>
          <input type="number" min="0" data-role="setting" data-k="ai.maxTokensOverrides.${pid}" placeholder="${String(
            eff.maxTokens,
          )}" value="${esc(String(s.ai.maxTokensOverrides?.[pid] ?? ''))}" style="flex:1"${aiReadonly}></div>
        ${
          levels.length
            ? `<div class="bzs-setrow"><label>${t('settings.ai.thinking')}</label>
                 <select data-role="setting" data-k="ai.thinkingOverrides.${pid}" style="flex:1"${aiDisabled}>
                   ${levels
                     .map(
                       (l) =>
                         `<option value="${l.value}"${l.value === thinkingValue ? ' selected' : ''}>${esc(t(l.labelKey))}</option>`,
                     )
                     .join('')}
                 </select></div>`
            : ''
        }`,
      ) +
      /* 共享 AI 配置（2026-11-19）：两个插件共用一套密钥，用户只在一边填过时
         不该逼他在另一边再抄一遍。借来的配置只活在内存里，不写回本插件。 */
      sub(
        t('settings.ai.share'),
        `${toggle('aiShare', s.aiShare !== false, t('settings.ai.share'))}
        <div class="bzs-mini">${esc(t('settings.ai.shareDesc'))}</div>`,
      ) +
      sub(
        t('settings.sub.aiChat'),
        `${toggle('aiSpoiler', s.aiSpoiler === true, t('settings.ai.spoiler'))}
         <div class="bzs-setrow"><label>${t('settings.sub.aiChat')}</label>
           <span class="bzs-mini" style="flex:1" data-role="aiprobe-chat"></span>
           <button class="bzs-btn sm" data-act="aiprobe">${t('settings.aiProbe.run')}</button>
         </div>`,
      ),
    {
      tut: tutBtn('aichattut', 'settings.bz.tut'),
      /* 2026-11-23：配置区向基础版开放，不再整组灰掉弹对照表。 */
      cls: '',
      attr: '',
      summary: t(desc.labelKey),
    },
  );

  /* 能力卡（2026-11-17）：原来是一行标签 + 一段灰字，状态和说明挤在同一行
     里（真机上「还没装 bz review…」会顶出卡片）。现在每项一张卡：图标 +
     名称 + 状态徽章 + 一句话 + 动作，装没装、开没开、下一步点哪里都在
     同一块里。
     · 剪藏本——要人主动打开，所以是开关。
     · AI 知识盒——检测到 bz 就自动连（data/bz-bridge 逐项降级），没有
       「关掉」这个动作，所以永远只报连没连上，不给开关。
     两项各有自己的教程：剪藏本讲成书，知识盒讲索引怎么建，共一颗就会指错。

     **2026-11-22 原型：下载与功能并进同一个组。** bz 的状态卡（安装 /
     启用 / 已启用 + 版本）在本组最上面，剪藏本与 AI 知识库紧跟其后——
     用户想用哪一项、还差什么，在同一屏里就能看到。没装 bz 时功能卡灰着，
     点一下滚回本组顶部的安装卡并提示一句。 */
  const bzGrpState: 'enabled' | 'disabled' | 'missing' =
    v.bz?.state ?? (v.bz?.ok ? 'enabled' : 'missing');
  const bzOk = bzGrpState === 'enabled';
  /* 剪藏成书 2026-11-22 下放基础版：不再有「解锁后才有」这一档。
     开关永远可点，范围内三选永远画出来——选了不生效才是骗人。 */
  const clipOn = s.clipBook === true;
  const chip = (txt: string, on = false): string =>
    `<span class="bzs-capchip${on ? ' is-on' : ''}"><i></i>${txt}</span>`;
  const clipScopeSeg = `<div class="bzs-capfield"><span>${t('settings.bz.clip.scope')}</span>${seg(
    'clipScope',
    [
      ['all', t('settings.bz.clip.scope.all')],
      ['unread', t('settings.bz.clip.scope.unread')],
      ['todayUnread', t('settings.bz.clip.scope.today')],
    ],
    s.clipScope,
    'setscope',
  )}</div>`;
  /* 未装 bz 时开关不画：摆一颗点不动的开关只会让人以为「我点坏了」；
     整张卡可点，点了滚回本组顶部的安装卡。 */
  const clipSwitch = !bzOk
    ? ''
    : `<button class="bzs-switch${clipOn ? ' on' : ''}" data-act="toggle" data-k="clipBook"><span class="bzs-sr-only">${t(
        'settings.bz.clip',
      )}</span></button>`;
  const clipCard = `<div class="bzs-cap${clipOn ? ' is-on' : ''}"${bzOk ? '' : ' data-act="bzjump"'}>
      <span class="bzs-capico${bzOk ? '' : ' is-muted'}">${ico('shelf')}</span>
      <div class="bzs-capmain">
        <div class="bzs-cap-t"><b>${t('settings.bz.clip')}</b>${
          !bzOk ? '' : clipOn ? chip(t('settings.cap.on'), true) : ''
        }</div>
        <p>${t('settings.bz.clip.hint')}</p>
        ${clipScopeSeg}
        <div class="bzs-capfoot">${tutBtn('cliptut', 'settings.bz.tut')}</div>
      </div>
      ${clipSwitch}
    </div>`;
  /* 知识库两颗开关（2026-11-30）：以前这里是「自动连、没有开关」，用户问
     「我的划线想法会不会被拿去答」时没法关。现在拆成两颗：
       · 全书问答要不要带知识库笔记（只影响这一次提问的依据）；
       · 划线与想法要不要同步进知识库（写不写那批镜像文件）。
     没装 bz 时不画：摆一颗点不动的开关只会让人以为点坏了。 */
  const kbShareOn = s.aiKbShare !== false;
  const kbSyncOn = s.kbSync !== false;
  /* 基础版：开关画出来但点不动（灰着），点了也不会弹层——设置页本来就有
     「解锁」那一块，这里再弹一次只会打断人看说明。 */
  const kbSwitch = (k: string, on: boolean, label: string, enabled: boolean): string =>
    `<div class="bzs-capfield"><span>${label}</span><button class="bzs-switch${on ? ' on' : ''}"${
      enabled ? '' : ' disabled'
    } data-act="toggle" data-k="${k}"><span class="bzs-sr-only">${label}</span></button></div>`;
  const kbCard = `<div class="bzs-cap${kbLinked ? ' is-on' : ''}"${bzOk ? '' : ' data-act="bzjump"'}>
      <span class="bzs-capico${kbLinked ? '' : ' is-muted'}">${ico('ai')}</span>
      <div class="bzs-capmain">
        <div class="bzs-cap-t"><b>${t('settings.bz.kb')}</b>${chip(
          kbLinked ? t('settings.ai.kb.on') : t('settings.ai.kb.off'),
          kbLinked,
        )}</div>
        <p>${t('settings.ai.kb.hint')}</p>
        ${bzOk ? kbSwitch('aiKbShare', kbShareOn, t('settings.bz.kb.share'), can('ai')) : ''}
        ${bzOk ? kbSwitch('kbSync', kbSyncOn, t('settings.bz.kb.sync'), can('kb')) : ''}
        ${bzOk && !(can('ai') && can('kb')) ? `<div class="bzs-capnote">${t('settings.bz.kb.locked')}</div>` : ''}
        <div class="bzs-capfoot">${tutBtn('aitutorial', 'settings.bz.tut')}</div>
      </div>
    </div>`;

  /* 「bz」组 = 状态卡（下载 / 启用 / 已启用）+ 两张功能卡。
     功能卡在没装 bz 时灰着、整卡可点：点一下滚回本组顶部，那里就是
     「去 GitHub 下载」——不再把下载入口甩到另一个组里。 */
  const bzBadge = bzOk
    ? chip(t('settings.plugin.bz.enabled'), true)
    : bzGrpState === 'disabled'
      ? chip(t('settings.plugin.bz.disabled'))
      : chip(t('settings.cap.missing'));
  const bzNote =
    bzGrpState === 'missing'
      ? `<div class="bzs-capnote">${t('settings.plugin.bz.missing')}</div>`
      : bzGrpState === 'disabled'
        ? `<div class="bzs-capnote">${t('settings.plugin.bz.disabledHint')}</div>`
        : '';
  const bzAction = bzOk
    ? ''
    : bzGrpState === 'disabled'
      ? `<button class="bzs-btn sm pri" data-act="bzenable">${t('settings.plugin.bz.enable')}</button>`
      : `<button class="bzs-btn sm pri" data-act="bzgithub">${t('settings.plugin.bz.download')}</button>`;
  /* 装好之后把版本号摆出来：用户能一眼对上「我这是不是最新」。
     只在已启用时画——没装时没有版本号可报，装完重绘就有了。 */
  const bzVersionTag =
    bzOk && v.bz?.version ? `<span class="bzs-tag">v${esc(v.bz.version)}</span>` : '';
  const bzCard = `<div class="bzs-cap${bzOk ? ' is-on' : ''}">
      <span class="bzs-capico${bzOk ? '' : ' is-muted'}">${ico('read')}</span>
      <div class="bzs-capmain">
        <div class="bzs-cap-t"><b>bz</b>${bzBadge}</div>
        <p>${t('settings.plugin.bz.desc')}</p>
        <div class="bzs-captags"><span class="bzs-tag">${t('settings.plugin.tag.box')}</span><span class="bzs-tag">${t(
          'settings.plugin.tag.brain',
        )}</span>${bzVersionTag}</div>
        ${bzAction ? `<div class="bzs-capfoot">${bzAction}</div>` : ''}
      </div>
    </div>`;

  const reviewState: 'enabled' | 'disabled' | 'missing' = v.review?.state ?? 'missing';
  const reviewOk = reviewState === 'enabled';
  const reviewBadge = reviewOk
    ? chip(t('settings.plugin.review.enabled'), true)
    : reviewState === 'disabled'
      ? chip(t('settings.plugin.review.disabled'))
      : chip(t('settings.cap.missing'));
  const reviewNote =
    reviewState === 'missing'
      ? `<div class="bzs-capnote">${t('settings.plugin.review.missing')}</div>`
      : reviewState === 'disabled'
        ? `<div class="bzs-capnote">${t('settings.plugin.review.disabledHint')}</div>`
        : '';
  /* 未装时两颗：市场是主路（它在官方目录里），GitHub 留给市场里搜不到的人
     （2026-11-23：本插件不再代下代装，见 AGENTS.md 的目录政策一节）。 */
  const reviewAction = reviewOk
    ? ''
    : reviewState === 'disabled'
      ? `<button class="bzs-btn sm pri" data-act="reviewenable">${t('settings.plugin.review.enable')}</button>`
      : `<button class="bzs-btn sm pri" data-act="reviewmarket">${t('settings.plugin.review.market')}</button>` +
        `<button class="bzs-btn sm" data-act="reviewgithub">${t('settings.plugin.review.github')}</button>`;
  const reviewCard = `<div class="bzs-cap${reviewOk ? ' is-on' : ''}">
      <span class="bzs-capico${reviewOk ? '' : ' is-muted'}">${ico('listchecks')}</span>
      <div class="bzs-capmain">
        <div class="bzs-cap-t"><b>bz review</b>${reviewBadge}</div>
        <p>${t('settings.plugin.review.desc')}</p>
        <div class="bzs-captags"><span class="bzs-tag">${t('settings.plugin.tag.cards')}</span><span class="bzs-tag">${t(
          'settings.plugin.tag.srs',
        )}</span><span class="bzs-tag">${t('settings.plugin.tag.less')}</span></div>
        ${reviewAction ? `<div class="bzs-capfoot">${reviewAction}</div>` : ''}
      </div>
    </div>`;
  /* 内嵌复习做成能力卡（2026-11-22）：和 bz 组的剪藏本同一套边框卡，
     不再是一行裸设置。只在 Review 已启用且支持嵌入（v3+）时才画。 */
  const embedOn = reviewOk && v.review?.embed === true && s.embedReview === true;
  const embedCard =
    reviewOk && v.review?.embed
      ? `<div class="bzs-cap${embedOn ? ' is-on' : ''}">
      <span class="bzs-capico">${ico('review')}</span>
      <div class="bzs-capmain">
        <div class="bzs-cap-t"><b>${t('settings.embedReview')}</b>${embedOn ? chip(t('settings.cap.on'), true) : ''}</div>
        <p>${t('settings.embedReview.hint')}</p>
      </div>
      <button class="bzs-switch${embedOn ? ' on' : ''}" data-act="toggle" data-k="embedReview"><span class="bzs-sr-only">${t(
        'settings.embedReview',
      )}</span></button>
    </div>`
      : '';
  /* 三个组各自「状态卡 + 功能」：
     · 「bz」组 = bz 状态卡 + 剪藏本 + AI 知识库；
     · 「bz review」组 = bz review 状态卡 + 书架内显示复习；
     · 「bz home」组 = bz home 状态卡 + 灵动岛。
     下载入口就在功能旁边，不再有单独的「插件」组。 */
  const bzGrp = grp('bz', t('settings.grp.bz'), `${bzCard}${bzNote}${clipCard}${kbCard}`, {
    tut: tutBtn('bztut', 'settings.plugin.bz.tut'),
    summary: bzOk
      ? t('settings.plugin.bz.enabled')
      : bzGrpState === 'disabled'
        ? t('settings.plugin.bz.disabled')
        : t('settings.cap.missing'),
  });
  const reviewGrp = grp(
    'review',
    t('settings.grp.review'),
    `${reviewCard}${reviewNote}${embedCard}`,
    {
      tut: tutBtn('reviewtut', 'settings.plugin.review.tut'),
      summary: reviewOk
        ? t('settings.plugin.review.enabled')
        : reviewState === 'disabled'
          ? t('settings.plugin.review.disabled')
          : t('settings.cap.missing'),
    },
  );

  /* 「bz home」组（2026-12-14）：排在 bz review 下面。
     状态卡负责装 / 启用；「灵动岛」功能卡讲能干什么，并直通上岛设置。
     没启用时功能卡灰着、整卡可点回本组顶部（与 bz 组的剪藏本同一套）。 */
  const homeState: HomeInstallState = v.home?.state ?? 'missing';
  const homeOn = homeState === 'enabled';
  const homeVersion = homeOn ? v.home?.version || '' : '';
  const homeBadge = homeOn
    ? chip(t('settings.plugin.home.enabled'), true)
    : homeState === 'disabled'
      ? chip(t('settings.plugin.home.disabled'))
      : chip(t('settings.cap.missing'));
  const homeAction = homeOn
    ? ''
    : homeState === 'disabled'
      ? `<button class="bzs-btn sm pri" data-act="homeenable">${t('settings.plugin.home.enable')}</button>`
      : `<button class="bzs-btn sm pri" data-act="homemarket">${t('settings.plugin.home.market')}</button>` +
        `<button class="bzs-btn sm" data-act="homegithub">${t('settings.plugin.home.github')}</button>`;
  const homeVersionTag = homeVersion ? `<span class="bzs-tag">v${esc(homeVersion)}</span>` : '';
  const homeCard = `<div class="bzs-cap${homeOn ? ' is-on' : ''}">
      <span class="bzs-capico${homeOn ? '' : ' is-muted'}">${ico('home')}</span>
      <div class="bzs-capmain">
        <div class="bzs-cap-t"><b>bz home</b>${homeBadge}</div>
        <p>${t('settings.plugin.home.desc')}</p>
        <div class="bzs-captags"><span class="bzs-tag">${t('settings.plugin.tag.island')}</span><span class="bzs-tag">${t(
          'settings.plugin.tag.statuscard',
        )}</span><span class="bzs-tag">${t('settings.plugin.tag.reading')}</span>${homeVersionTag}</div>
        ${homeAction ? `<div class="bzs-capfoot">${homeAction}</div>` : ''}
      </div>
    </div>`;
  const islandReady = homeOn && v.home?.island === true;
  const islandCard = `<div class="bzs-cap${homeOn ? ' is-on' : ''}"${homeOn ? '' : ' data-act="homejump"'}>
      <span class="bzs-capico${homeOn ? '' : ' is-muted'}">${ico('monitor')}</span>
      <div class="bzs-capmain">
        <div class="bzs-cap-t"><b>${t('settings.home.island')}</b></div>
        <p>${t('settings.home.island.hint')}</p>
        ${
          islandReady
            ? `<div class="bzs-capfoot"><button class="bzs-btn sm pri" data-act="homeisland">${t('settings.home.island.open')}</button></div>`
            : ''
        }
      </div>
    </div>`;
  const homeGrp = grp('home', t('settings.grp.home'), `${homeCard}${islandCard}`, {
    tut: tutBtn('hometut', 'settings.plugin.home.tut'),
    summary: homeOn
      ? t('settings.plugin.home.enabled')
      : homeState === 'disabled'
        ? t('settings.plugin.home.disabled')
        : t('settings.cap.missing'),
  });

  /* 激活之后这组变成「凭证」：码只读，日常不让人误改。
     但**必须留一个换码入口**——先用群里的 7 天试用，再买正式版，
     如果输入框只读又没有按钮，就变成「买了却填不进去」。
     点「重新激活」进入一次性的替换态（relicense），取消即回只读。 */
  const editingLicense = paid && !!v.relicense;
  /* 赞助人码在状态行也画一枚小铜印（2026-11-10）：这一句本来只有文字，
     和关于条的身份标记呼应不上。普通码不加，免得人人都有印。 */
  /* 上次核对（2026-11-28）：封 / 解封不是立刻可见，用户需要知道最后一次
     成功拉到名单是什么时候；失败时把「本机没网」和「源不可达」分开写。 */
  const lastCheckFailure = revokedLastFailure();
  const checkFailText =
    lastCheckFailure === 'offline'
      ? t('settings.lic.fail.offline')
      : lastCheckFailure === 'source'
        ? t('settings.lic.fail.source')
        : '';
  const checkedAt = revokedCheckedAt();
  const checkTimeText = checkedAt
    ? t('settings.lic.checkedAt', { time: checkedAtText(checkedAt) })
    : t('settings.lic.checkedNever');
  /* 「核对」按钮（2026-11-22）：自动核对每天只跑一次，想立刻看到封 / 解封
     结果就点它。没有码时不显示——没东西可核对。失败时让位给下面那枚「重试」，
     两枚按钮不做同一件事的重复入口。 */
  const recheckBtn =
    ent.license && !checkFailText
      ? `<button class="bzs-btn sm" data-act="recheck">${t('settings.lic.recheck')}</button>`
      : '';
  /* 试用码不适用于当前版本（2026-11-22）：状态行已经说明了原因，
     这里给下一步。不再新做一个「检查更新」接口——直接打开 Releases 页。 */
  const trialVerBtn = ent.trialBlock === 'outdated'
    ? `<button class="bzs-btn sm" data-act="trialupdate">${t('settings.lic.update')}</button>`
    : '';
  const licStatus = `${
    paid && ent.patron
      ? `<span class="bzs-mini bzs-licstat" style="flex:1">${ico('seal', 'bzs-lic-seal')}${esc(tierText(ent))}</span>`
      : `<span class="bzs-mini" style="flex:1">${esc(tierText(ent))}</span>`
  }${trialVerBtn}${recheckBtn}`;
  const checkRow = ent.license
    ? `<div class="bzs-setrow"><label>${t('settings.lic.lastCheck')}</label>
        <span class="bzs-mini" style="flex:1">${esc(checkTimeText)}${
          checkFailText ? ` · ${esc(checkFailText)}` : ''
        }</span>${
          checkFailText
            ? `<button class="bzs-btn sm" data-act="recheck">${t('settings.lic.retry')}</button>`
            : ''
        }</div>`
    : '';
  const licGrp = grp(
    'lic',
    t('settings.grp.lic'),
    `<div class="bzs-setrow"><label>${t('settings.lic.status')}</label>${licStatus}</div>
      ${checkRow}
      <div class="bzs-setrow"><label>${t('settings.lic.code')}</label>
        <input data-role="license" placeholder="BZR2.… 或 BZR1.…" value="${esc(ent.license)}" spellcheck="false" style="flex:1"${
          paid && !editingLicense ? ' readonly' : ''
        }>
        ${
          paid && !editingLicense
            ? `<button class="bzs-btn sm" data-act="relicense">${t('settings.lic.relicense')}</button>`
            : `<button class="bzs-btn sm pri" data-act="activate">${t('settings.lic.activate')}</button>`
        }${
          /* 注销与激活 / 重新激活并列，不是互斥态：有码就能清，换码 / 退货 /
             转手都要先把旧码拿掉，否则用户只能去手改 data.json。 */
          ent.license
            ? `<button class="bzs-btn sm" data-act="clearlicense">${t('settings.lic.clear')}</button>`
            : ''
        }</div>
      ${
        paid
          ? ''
          : `<div class="bzs-setrow bzs-setrow-licpro"><label>${t('settings.lic.paid')}</label>
        <span class="bzs-mini bzs-licpro-desc">${t('settings.lic.benefits')}</span>
        <span class="bzs-licpro-acts">
        <button class="bzs-btn sm" data-act="unlock">${t('settings.lic.compare')}</button>
        <button class="bzs-btn sm pri" data-act="buy">${t('unlock.buy')}</button></span></div>`
      }`,
    { summary: tierText(ent) },
  );

  /* 快捷键不是我们自己的一张表，而是宿主里那些命令的当前绑定：
     点一行 → 打开 Obsidian 的快捷键设置并搜这条命令，改完回来这里就是新的。 */
  const keyRows = v.hotkeys
    .map((k) => {
      const bound = k.keys.length ? k.keys.join(' / ') : k.builtin || t('settings.key.unset');
      return `<button class="bzs-keyrow" data-act="hotkey" data-k="${esc(k.id)}"><span class="bzs-sr-only">${t('settings.key.tip')}</span>
        <span>${esc(k.label)}</span><kbd class="${k.keys.length ? '' : 'soft'}">${esc(bound)}</kbd>
      </button>`;
    })
    .join('');

  /* 手机没有物理键盘、也没有那一页设置，整组收起。 */
  const keysGrp = mobile
    ? ''
    : grp('keys', t('settings.grp.keys'), `<div class="bzs-keys">${keyRows}</div>`, {
        wide: true,
        summary: t('settings.fold.items', { n: String(v.hotkeys.length) }),
      });

  /* 单列折叠（2026-12-02）：原来是「两条列流 + 顶部胶囊索引」——15 个组
     各占一屏，索引条自己又长得像第二排页签。现在改成一列折叠组：组头一行
     交代「叫什么、现在是什么值、有几项」，点开才铺内容；组与组之间只隔
     8px，一屏能扫完所有组名。
     顺序沿用原型 v4：本机怎么显示 → 读什么格式 → 接什么服务 → 页尾杂项。 */
  const folds = `${languageGrp}${layoutGrp}${lookGrp}${einkGrp}${marksGrp}${dataGrp}${pdfGrp}${manga}${ttsGrp}${aiGrp}${bzGrp}${reviewGrp}${homeGrp}${licGrp}${headerGrp}${keysGrp}`;

  return `<div class="bzs-set-page">${aboutBar(v.version || '', paid, ent.patron, ent.name)}<div class="bzs-set-folds">${folds}</div></div>`;
}
