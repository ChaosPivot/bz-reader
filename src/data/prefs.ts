/* ============================================================
 * bz-reader · 阅读偏好（data/prefs.ts）
 *
 * 一份「怎么读」的偏好：不按书分（用户调字号不是为了这一本书调的），
 * 但按平台分两套（`prefsDesktop` / `prefsMobile`，见 pickPrefs）。
 * 存进 ReaderData，跟书架同一份 JSON。
 *
 * 所有取值都夹在范围内再落盘：滑块拖出来的值、手改坏的 JSON、
 * 旧版本留下的字段，一律经过 normalizePrefs 才进系统——
 * 少这一步的表现是「字号 400px，整页一个字」。
 * ============================================================ */

/* 字体与强调色的档名走集中表（见下方 FONT_LABELS / ACCENT_LABELS）：成套选项
   不进主语言包，`Record<Locale, string>` 保证八种语言都齐。 */
import { locale, type Locale } from '../i18n';
import type { PdfZoomMode } from '../engine/pdf/fit';
import { normalizePdfDark, normalizePdfDarkDim, type PdfDarkMode } from './pdf-dark';
import type { MangaPrefs } from '../engine/manga/settings';
import { DEFAULT_MANGA_PREFS, normalizeMangaPrefs } from '../engine/manga/settings';
import type { PdfLinkLabelMode } from './pdf-link';
import type { MarkSort } from './mark-order';
import type { DeepseekVoice } from '../core/tts-api';
import type { TtsEngine } from '../core/tts-engine';
import {
  defaultToolbarLayout,
  normalizeToolbarLayout,
  type ToolbarLayoutPrefs,
} from './toolbar-prefs';

/**
 * 书页配色：只有一档「跟随 Obsidian」。
 *
 * 以前给过纸/墨/羊皮/苔/夜五套自持色板，装进 Obsidian 后全是噪音——
 * 用户换主题、切明暗，唯独阅读区还压着一块暖色，像贴了张别的软件的截图。
 * 现在底色与正文色直接取宿主的 --background-primary / --text-normal，
 * 明暗跟着宿主走；想区分「书」和「笔记」，靠的应该是强调色与版式，不是底色。
 */
/** 强调色：默认跟随宿主 accent，其余几档是自持色（明暗各一档） */
export type AccentName = 'auto' | 'copper' | 'vermilion' | 'indigo' | 'moss' | 'ink' | 'plum' | 'celadon';
export type FontFamilyName = 'obsidian' | 'book' | 'serif' | 'sans';
export type TextAlign = 'left' | 'justify';
/** 竖排（writing-mode: vertical-rl）是东亚长文阅读的一等需求，不是装饰 */
export type LayoutMode = 'horizontal' | 'vertical';
export type ColumnCount = 1 | 2;
/** 脚注行为：上方浮窗先看一行注释，还是老实地跳到章末 */
export type FootnoteMode = 'popup' | 'jump';
/**
 * 翻页还是滚动。
 *
 * 分页是默认（书的感觉，也是移动端唯一顺手的模式）；
 * 滚动是桌面阅读的第一诉求——想往上回看两行，分页只能整页翻回去。
 */
export type FlowMode = 'paged' | 'scroll';

/**
 * 阅读页页码（2026-11-12 用户拍板「两种都做，默认关」）。
 *
 *   · off     —— 不显示（默认：老用户升级后正文上不多一块东西）
 *   · chapter —— 本章第几屏 / 本章共几屏 + 全书百分比
 *   · book    —— 按字数估算的全书第几页 / 共几页 + 全书百分比
 *
 * EPUB 没有固定页码，两种口径都只是近似；真数字是 `chapter`。
 */
export type PageLabelMode = 'off' | 'chapter' | 'book';

export const PAGE_LABEL_MODES: readonly PageLabelMode[] = ['off', 'chapter', 'book'];


/**
 * 划词工具条长什么样：文字 / 图标（2026-11-08）。
 *
 * 默认文字：老用户升级后界面不该变样。图标模式给窄屏省地方，
 * 一枚按钮从两三个字缩到一枚 16px 图标；认不出来时靠 title / aria 提示。
 */
export type ToolbarStyle = 'text' | 'icon';

/**
 * 本地音色名是自由的（服务叫什么就是什么），默认空串 = 用服务自己的默认
 * 音色——我们不知道用户装的是哪家服务，猜一个只会「音色不存在」。
 */
export const DEFAULT_LOCAL_VOICE = '';

export interface ReaderPrefs {
  fontSize: number;
  lineHeight: number;
  /** 段间距（em）。0 = 沿用原文，不覆盖每本书/主题自带的段落间距 */
  paragraphSpacing: number;
  /** 左右页边距：一行有多宽 */
  margin: number;
  fontFamily: FontFamilyName;
  align: TextAlign;
  /* 这里曾经有 theme：五套皮肤撤掉之后它只剩 'auto' 一个值，
     normalizePrefs 也只会写 'auto'。留着它就等于留一个永远是假的开关。 */
  /** 强调色：章题短线、壳层选中态与滑杆都用它 */
  accent: AccentName;
  /** 排版方向。竖排只影响书页内容，界面照旧横排 */
  layout: LayoutMode;
  /**
   * 墨水屏模式（2026-12-09，高级版）。
   *
   * 不是第五套皮肤：界面仍跟随宿主明暗，只是把颜色压成纯黑纯白、
   * 关掉全部动效/阴影/模糊，并把封面与插图转灰。目标只有一个——
   * 让墨水屏少残影、少全屏刷新，黑字更实。
   */
  eink: boolean;
  /** 分页栏数。竖排时引擎强制单栏（竖排双栏的扫描顺序没人看得懂） */
  columns: ColumnCount;
  /**
   * 点注释号：上方浮窗或直接跳到章末。
   * 默认 **popup**：浮窗已并入基础版（2026-11-03），不再是付费项。
   */
  footnote: FootnoteMode;
  /**
   * 朗读语速（0.6–2）。1 是系统默认。
   *
   * 以前写死 `rate = 1`：读技术书嫌快、读小说嫌慢，用户没有任何办法。
   */
  ttsRate: number;
  /**
   * 朗读跟随阅读位置。
   *
   * 开（默认）：念完这一页自动翻下一页接着念；手动翻页 / 点正文时停下。
   * 关：只念当前页，念完就结束。
   */
  ttsFollow: boolean;
  /**
   * 朗读引擎（2026-11-13）：在线 / 本地 / 系统语音。
   *
   * 默认在线：这是这版功能的主路径；没配地址或密钥时界面会直接
   * 把人带到设置页，而不是悄悄退回系统声音（用户明确要求不回退）。
   * 2026-11-14 起「在线」不再是 DeepSeek 专属，老值 `deepseek` 归一成它。
   */
  ttsEngine: TtsEngine;
  /** 单音色模式用的声音（DeepSeek 的两把嗓子，多角色模式也用它） */
  ttsVoice: DeepseekVoice;
  /**
   * 本地引擎的音色名（2026-11-14）。
   *
   * 服务叫什么就填什么：`zf_xiaobei`、`af_heart`、`0`…没有固定集合，
   * 所以是自由的字符串。空 = 用服务自己的默认音色。
   */
  ttsVoiceLocal: string;
  /**
   * 在线引擎的音色名（2026-11-14）。
   *
   * 音色是模型给的：换模型 / 换地址时设置页会把它清空，逼着重新选一次，
   * 免得拿旧模型的名字去请求。空 = 用服务默认（本地兼容服务常见）。
   */
  ttsVoiceOnline: string;
  /** 旁白 / 对话两把嗓子（多角色模式）：已下线（2026-11-15 清死配置）。
   *  设置页早就不画这几项，播放器也固定一把嗓子——留着只会让人以为
   *  功能还在，接线接错。老数据里的值由 normalizePrefs 的白名单丢弃。 */
  ttsCacheMB: number;
  /**
   * 预生成时顺手写离线包（2026-11-14，默认开）。
   *
   * 离线包 = `bz-reader/offline/<书名>/` 下的「每章一个 mp3 + 一份时间轴」，
   * 拷到手机 / 别的库就能不联网、不跑模型直接听，且逐句高亮照常。
   * 关掉就只填 IndexedDB 缓存（只在本机有效，换设备听不到）。
   */
  ttsOfflineSave: boolean;
  /**
   * 本地引擎：先备好整章音频再朗读（2026-11-14，默认开）。
   *
   * 开：点朗读时这一章没有音频，就弹窗问要不要现在备（整章 / 整本）。
   * 关：回到「边合边念」——本地一句 3–8 秒，会一直卡，只留给调试和
   * 想边听边等的人。
   */
  ttsPackFirst: boolean;
  /** 翻页 / 滚动（见 FlowMode） */
  flow: FlowMode;
  /** 阅读页右下角的页码口径：关 / 本章 / 全书（见 PageLabelMode） */
  pageLabel: PageLabelMode;
  /**
   * 阅读页左上角的章节名。
   *
   * 2026-11-12：和页码分开成两个开关——有人只想看页码、不想被章节名分心。
   * 默认开：页码已经默认「全书」，两角配成一对才像一本书的页眉页脚。
   */
  chapterLabel: boolean;
  /**
   * 桌面端点正文翻页（2026-11-12）。
   *
   * 默认**关**：桌面正文的第一用途是选字、点链接、落焦点，点一下就把整页
   * 卷走，比「点了没反应」更恼人。触屏笔记本想用手指点，自己在设置里开。
   * 手机端不读这一项——那里点按就是唯一的翻页手势。
   */
  desktopTapTurn: boolean;
  /**
   * 翻页动画（2026-12-01）。
   *
   * 关掉后左右滑动、点击翻页、松手吸附都直接到位，不播放翻页过程；
   * 按住拖动仍跟手（touchmove 直接 scrollBy，不经过动画通道）。
   * 默认**关**：老用户升级前后观感一致，要动画的人自己开。
   */
  pageAnimation: boolean;
  /**
   * 点书里的图片放大查看（2026-11-17）。默认**关**：点图放大是主动需求，
   * 默认开会和「点图翻页 / 点链接」抢手势。要看图自己开。
   */
  imageZoom: boolean;
  /**
   * 选中文字就自动划线（2026-11-29，QQ 群 fb-20261129-qqg-02）。
   *
   * 默认**关**：选中在阅读器里还兼着复制、查词、问 AI，自动落线会打断
   * 这些事；要的人自己在设置里打开。打开后不是「一选中就落」——选区
   * 停稳才落，移动端要留给拖两端手柄扩选的时间（见 shell/auto-mark.ts）。
   */
  autoMark: boolean;
  /**
   * 侧栏「划线」列表怎么排（2026-11-26）。
   *
   * 默认 `time` 按添加时间——等于升级前的行为，老用户看不出变化；
   * `text` 按书中原文位置，同章里跟着书里出现的先后走。群友反馈
   * 后者才不乱，但直接改默认会让老用户不习惯，所以给成设置项。
   */
  markSort: MarkSort;
  /** 划词工具条：文字 / 图标（见 ToolbarStyle） */
  toolbarStyle: ToolbarStyle;
  /**
   * 划词工具条的顺序、三态与手机颗数（2026-11-29）。
   *
   * 存在 ReaderPrefs 里，天然跟着 `prefsDesktop` / `prefsMobile` 两槽分开放：
   * 桌面设置页只改桌面这份、手机只改手机这份，互不影响。旧数据没有这一项，
   * 归一化给全套默认——升级后外观与以前逐字一致。
   */
  toolbar: ToolbarLayoutPrefs;
  /**
   * 阅读页右上角图标的顺序与隐藏项（隐藏的收进 ⋮）。
   * 空数组 = 用默认顺序；只认设置页列出的那组 id（见 HEADER_IDS）。
   */
  headerOrder: string[];
  headerHidden: string[];
  /**
   * PDF 划完词自动把链接复制到剪贴板。
   *
   * 默认**关**：剪贴板是用户自己的东西，正打着字时被悄悄换掉很恼人；
   * 需要的人自己开。
   */
  pdfAutoLink: boolean;
  /**
   * 复制 PDF 链接时别名写什么（原文 / 页码 / 书名 + 页码 / 📖）。
   *
   * 默认「原文」——和以前一模一样，老用户看不出变化；写笔记时想更像引用
   * 就切「书名 + 页码」。
   */
  pdfLinkLabel: PdfLinkLabelMode;
  /**
   * PDF 暗色模式（2026-12-07，fb-20261128-qqc-01）。
   *
   * 默认 `auto`：宿主开深色时 PDF 页面反色变暗，浅色主题下保持原样。
   * 「跟随主题」比「默认开」稳：浅色用户升级后看不出变化，深色用户第一
   * 眼就舒服（那正是这条反馈的场景）。想看原色可以手动关。
   */
  pdfDark: PdfDarkMode;
  /**
   * PDF 暗色的明暗程度（30–100，默认 100 = 标准暗色）。
   *
   * 反色后仍觉得刺眼的人往下拖；30 是「还能看清字」的下限，再暗就该关开关。
   */
  pdfDarkDim: number;
  /**
   * PDF 自己的翻页方式：连续滚动还是一屏一页。
   *
   * 与 EPUB 的 `flow` **分开**（2026-11-11）：两者共用一个开关时，
   * 在 PDF 排版面板里切一次「连续」，读 EPUB 也跟着变，反过来也一样。
   * 默认 **连续滚动**：PDF 多是论文、图表、扫描件，来回对照比从头读到尾多。
   */
  pdfFlow: FlowMode;
  /**
   * PDF 的单页 / 双页排法。
   *
   * 和 EPUB 的 `columns`（单栏 / 双栏）互不相干：前者是「一屏并排两页扫描」，
   * 后者是「正文分成两栏」。默认单页。
   */
  pdfSpread: boolean;
  /** 开书时的缩放档（自动 / 适合宽度 / 适合页面 / 实际大小） */
  pdfZoom: PdfZoomMode;
  /**
   * 显示 PDF 文件里自带的标注（别的软件画的）。
   *
   * 默认**开**：那是文件内容的一部分，藏起来用户会以为对方没标过。
   */
  pdfAnnots: boolean;
  /**
   * 页面上画「这一页被笔记引过」的反链高亮。
   *
   * 默认**关**（2026-11-11）：反链框是插件自己叠上去的一层，绝大多数 PDF
   * 没有引用时它就是纯噪音；需要的人自己去设置里开。老数据里开着的不动。
   */
  pdfBacklinks: boolean;
  /** 导出本页为图片时的倍率（1×/2×/3×）。默认 2× —— 1× 放大了糊 */
  pdfExportScale: number;
  /**
   * 阅读时屏幕常亮（2026-11-24 通用化）。从 manga 偏好抽到顶层，所有书共用。
   * 老数据里若只有 manga.keepAwake=true，归一化时搬到顶层——升级不能把用户
   * 开过的功能悄悄关掉。设备偏好，落在 prefs 与书无关。
   */
  keepAwake: boolean;
  /** 漫画阅读偏好（整份归一化，见 engine/manga/settings.ts） */
  manga: MangaPrefs;
}

export const DEFAULT_PREFS: ReaderPrefs = {
  fontSize: 26,
  /* 1.7 是 2026-11-11 定下的口径：26px 字配 1.7 行高，一行二十来字，
     手机上刚好一屏一段；再松就只剩半屏正文。步长 0.05，1.7 落在档位上。 */
  lineHeight: 1.7,
  /* 0 = 沿用原文：升级后不改变每本书/主题原来的段落间距 */
  paragraphSpacing: 0,
  /* 左右边距取下限 8：手机窄屏把宽度全让给正文，桌面也按同一份默认走。 */
  margin: 8,
  fontFamily: 'book',
  align: 'justify',
  accent: 'copper',
  layout: 'horizontal',
  /* 墨水屏默认关：普通屏幕上纯黑白 + 零动效只会显得简陋 */
  eink: false,
  columns: 1,
  footnote: 'popup',
  ttsRate: 1,
  ttsFollow: true,
  ttsEngine: 'online',
  ttsVoice: 'stella',
  ttsVoiceLocal: DEFAULT_LOCAL_VOICE,
  /* 空 = 服务默认；DeepSeek 官方两把嗓子由引擎层兜底成 stella */
  ttsVoiceOnline: '',
  ttsCacheMB: 300,
  ttsOfflineSave: true,
  ttsPackFirst: true,
  flow: 'paged',
  pageLabel: 'book',
  chapterLabel: true,
  desktopTapTurn: false,
  /* 翻页动画默认关：升级前后翻页观感一致，要动画的人自己开 */
  pageAnimation: false,
  imageZoom: false,
  /* 选中自动划线默认关：老库升级后「选中只出工具条」的行为不变 */
  autoMark: false,
  markSort: 'time',
  toolbarStyle: 'text',
  toolbar: defaultToolbarLayout(),
  headerOrder: [],
  headerHidden: [],
  pdfAutoLink: false,
  pdfLinkLabel: 'text',
  /* PDF 暗色：跟随主题、标准亮度。见 ReaderPrefs 里的注释 */
  pdfDark: 'auto',
  pdfDarkDim: 100,
  pdfFlow: 'scroll',
  pdfSpread: false,
  pdfZoom: 'auto',
  pdfAnnots: true,
  pdfBacklinks: false,
  pdfExportScale: 2,
  keepAwake: false,
  manga: DEFAULT_MANGA_PREFS,
};

export const FONT_SIZE_RANGE = { min: 14, max: 30, step: 1 } as const;
/* 步长 0.05:默认 1.7 落在档位上，也留出 1.65 这类中间档；step 0.1 会抹掉它们 */
export const LINE_HEIGHT_RANGE = { min: 1.4, max: 2.4, step: 0.05 } as const;
/* 0 = 沿用原文；正值覆盖为指定段间距（em） */
export const PARAGRAPH_SPACING_RANGE = { min: 0, max: 2, step: 0.1 } as const;
export const MARGIN_RANGE = { min: 8, max: 120, step: 4 } as const;
export const TTS_RATE_RANGE = { min: 0.6, max: 2, step: 0.1 } as const;
export const TTS_CACHE_RANGE = { min: 0, max: 2000, step: 50 } as const;

/**
 * 朗读引擎（2026-11-14 加本地）：DeepSeek 的真人声、本机跑的 TTS 服务、
 * 或系统自带语音。
 *
 * 类型定义在 core/tts-engine：判断「用哪个引擎」的那一层在 core，
 * 这里只是存偏好，不该反向定义它。
 */
export type { TtsEngine };

/** 本地音色名是自由的（服务叫什么就是什么），默认值给一个常见的英文女声 */
function voiceOf(raw: unknown, fallback: DeepseekVoice): DeepseekVoice {
  return raw === 'stella' || raw === 'tide' ? raw : fallback;
}

/**
 * 字体选项：值 → 注入 iframe 的 font-family。
 * obsidian 档宿主侧用 --font-text；书页在 iframe 里读不到宿主变量，
 * 由 engine/theme.ts 的 hostFontFamily() 把当前字体栈读出来写死进去。
 * book = 不覆盖，跟随书自带。
 */
export const FONT_FAMILIES: Array<{ value: FontFamilyName; css: string }> = [
  { value: 'obsidian', css: 'var(--font-text, inherit)' },
  { value: 'book', css: '' },
  { value: 'serif', css: '"Songti SC", "SimSun", "Noto Serif CJK SC", serif' },
  { value: 'sans', css: '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif' },
];

/**
 * 强调色档位。
 *
 * 默认档不写死颜色，读宿主的 --interactive-accent——换 Obsidian 主题时
 * 阅读器的章题短线、首字、选中态跟着变，不会出现「紫主题配铜线」。
 * 自持的几档都给明暗两色：同一支朱砂在白底和炭底上不是一个明度。
 */
export const ACCENT_OPTIONS: Array<{ value: AccentName; css: string; dark: string }> = [
  { value: 'auto', css: '', dark: '' },
  { value: 'copper', css: '#9a7434', dark: '#c8a464' },
  { value: 'vermilion', css: '#b0452f', dark: '#d9705a' },
  { value: 'indigo', css: '#3f5b8f', dark: '#8aa7d6' },
  { value: 'moss', css: '#4c6b52', dark: '#93b79a' },
  { value: 'ink', css: '#2f3338', dark: '#c9d0d8' },
  { value: 'plum', css: '#8a3a4a', dark: '#d98a99' },
  { value: 'celadon', css: '#3f7474', dark: '#8fc6c6' },
];

/**
 * 字体档名与强调色档名走**集中表**，不进主语言包。
 *
 * 与颜色名同一个理由：成套的选项拆进八种语言后，「某个包漏翻一项」不会
 * 让 tsc 报错（key 还在），只会让德语用户在某一个档位上看到中文。
 * `Record<Locale, string>` 把「八种齐」变成类型约束。
 *
 * 宋体/黑体这类**中文字体名**对西文用户无意义，所以那边译成 Serif / Sans；
 * 日语仍用明朝体／ゴシック体（人家的书写习惯）。
 */
const FONT_LABELS: Record<FontFamilyName, Record<Locale, string>> = {
  obsidian: {
    zh: '原生',
    'zh-TW': '原生',
    en: 'Native',
    ja: '標準',
    de: 'Nativ',
    fr: 'Natif',
    es: 'Nativo',
    pt: 'Nativo',
  },
  book: {
    zh: '原书',
    'zh-TW': '原書',
    en: 'Book',
    ja: '書籍',
    de: 'Buch',
    fr: 'Livre',
    es: 'Libro',
    pt: 'Livro',
  },
  serif: { zh: '宋体', 'zh-TW': '宋體', en: 'Serif', ja: '明朝体', de: 'Serif', fr: 'Serif', es: 'Serif', pt: 'Serif' },
  sans: { zh: '黑体', 'zh-TW': '黑體', en: 'Sans', ja: 'ゴシック体', de: 'Sans', fr: 'Sans', es: 'Sans', pt: 'Sans' },
};

const ACCENT_LABELS: Record<AccentName, Record<Locale, string>> = {
  /* 第一档跟着宿主的强调色走。文字点名 Obsidian：写「原生」看不出跟谁有关，
     写「跟随 Obsidian」与界面语言那一档同一套说法。 */
  auto: {
    zh: '跟随 Obsidian',
    'zh-TW': '跟隨 Obsidian',
    en: 'Follow Obsidian',
    ja: 'Obsidian に合わせる',
    de: 'Obsidian folgen',
    fr: 'Suivre Obsidian',
    es: 'Seguir Obsidian',
    pt: 'Seguir Obsidian',
  },
  copper: { zh: '铜金', 'zh-TW': '銅金', en: 'Copper', ja: '銅金', de: 'Kupfer', fr: 'Cuivre', es: 'Cobre', pt: 'Cobre' },
  vermilion: {
    zh: '朱砂',
    'zh-TW': '朱砂',
    en: 'Vermilion',
    ja: '朱砂',
    de: 'Zinnober',
    fr: 'Vermillon',
    es: 'Bermellón',
    pt: 'Vermelhão',
  },
  indigo: { zh: '黛蓝', 'zh-TW': '黛藍', en: 'Indigo', ja: '黛藍', de: 'Indigo', fr: 'Indigo', es: 'Índigo', pt: 'Anil' },
  moss: { zh: '苔青', 'zh-TW': '苔青', en: 'Moss', ja: '苔青', de: 'Moos', fr: 'Mousse', es: 'Musgo', pt: 'Musgo' },
  ink: { zh: '墨色', 'zh-TW': '墨色', en: 'Ink', ja: '墨色', de: 'Tusche', fr: 'Encre', es: 'Tinta', pt: 'Tinta' },
  plum: { zh: '绛紫', 'zh-TW': '絳紫', en: 'Plum', ja: '紅紫', de: 'Pflaume', fr: 'Prune', es: 'Ciruela', pt: 'Ameixa' },
  celadon: {
    zh: '天青',
    'zh-TW': '天青',
    en: 'Celadon',
    ja: '天青',
    de: 'Seladon',
    fr: 'Céladon',
    es: 'Celadón',
    pt: 'Celadão',
  },
};

/** 字体档名 → 当前界面语言的说法 */
export function fontLabel(value: FontFamilyName): string {
  return FONT_LABELS[value]?.[locale()] ?? FONT_LABELS[value]?.zh ?? String(value);
}

/** 强调色档名 → 当前界面语言的说法 */
export function accentLabel(value: AccentName): string {
  return ACCENT_LABELS[value]?.[locale()] ?? ACCENT_LABELS[value]?.zh ?? String(value);
}

/**
 * 旧书页主题名 → 'auto'。
 *
 * 这些值还躺在用户的 bz-reader.json 里。以前是「不认识就跳默认」，
 * 现在默认就是 auto，所以只需要认出来别当成脏数据。留着这张表，
 * 是为了将来再加档时不用重蹈覆辙。
 */
export const LEGACY_THEMES: ReadonlySet<string> = new Set([
  'paper', 'ink', 'parchment', 'moss', 'night', 'light', 'sepia', 'green', 'dark',
]);

/**
 * 按平台取偏好：桌面 `prefsDesktop`、移动 `prefsMobile`。
 *
 * 老数据只有一份全局 `prefs`——第一次读任一平台时先拿它当初始值，
 * 之后各写各的槽。这样升级不会突然把用户调好的字号清零。
 *
 * 「上下边距」撤档后老数据里可能还留着 marginY，normalizePrefs 会丢掉它。
 */
export function pickPrefs(data: unknown, mobile: boolean): ReaderPrefs {
  const d = (data ?? {}) as Record<string, unknown>;
  return normalizePrefs(d[mobile ? 'prefsMobile' : 'prefsDesktop'] ?? d.prefs ?? undefined);
}

function clamp(n: unknown, min: number, max: number, fallback: number): number {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : fallback;
  return Math.min(max, Math.max(min, v));
}

/**
 * 头栏图标 id 白名单（与 view/header-actions.ts 的 SPEC 对齐，这里不 import 视图层）。
 *
 * 2026-12-12 补齐 `userFacingActionIds()` 的全部 16 项：2026-11-05 之后新增的
 * 页缩略图 / 复制链接 / 回到上一处 / 导出本页为图片 / 识别扫描页 / 本页导读
 * 一直没进来，设置页里这几行的开关和上下移写进去就被归一化丢掉，看起来点不动。
 * `tests/header-prefs.test.ts` 钉住「这份名单 = 设置页实际列出的动作」，再加动作
 * 时测试会先红，不会再漂移。
 */
export const HEADER_IDS = [
  'toc',
  'type',
  'search',
  'thumb',
  'mark',
  'copy',
  'history',
  'export',
  'ocr',
  'para',
  'paraBook',
  'tts',
  'bookmap',
  'guide',
  'immersive',
  'library',
] as const;

function headerIds(v: unknown): string[] {
  const list = Array.isArray(v) ? v : [];
  const out: string[] = [];
  for (const item of list) {
    const id = String(item);
    if ((HEADER_IDS as readonly string[]).includes(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

export function normalizePrefs(raw: unknown): ReaderPrefs {
  const p = (raw ?? {}) as Partial<ReaderPrefs>;
  // 旧主题值（纸/墨/羊皮/苔/夜）不再辨认，统一并进 auto——见 LEGACY_THEMES
  const accent = ACCENT_OPTIONS.some((a) => a.value === p.accent) ? (p.accent as AccentName) : DEFAULT_PREFS.accent;
  const family = FONT_FAMILIES.some((f) => f.value === p.fontFamily)
    ? (p.fontFamily as FontFamilyName)
    : DEFAULT_PREFS.fontFamily;
  return {
    fontSize: Math.round(clamp(p.fontSize, FONT_SIZE_RANGE.min, FONT_SIZE_RANGE.max, DEFAULT_PREFS.fontSize)),
    /* 按 0.05 取整：滑块步长与默认值都是这档，按 0.1 存会丢掉 1.65 这类中间档 */
    lineHeight:
      Math.round(clamp(p.lineHeight, LINE_HEIGHT_RANGE.min, LINE_HEIGHT_RANGE.max, DEFAULT_PREFS.lineHeight) * 20) / 20,
    paragraphSpacing:
      Math.round(
        clamp(
          p.paragraphSpacing,
          PARAGRAPH_SPACING_RANGE.min,
          PARAGRAPH_SPACING_RANGE.max,
          DEFAULT_PREFS.paragraphSpacing,
        ) * 10,
      ) / 10,
    margin: Math.round(clamp(p.margin, MARGIN_RANGE.min, MARGIN_RANGE.max, DEFAULT_PREFS.margin)),
    fontFamily: family,
    align: p.align === 'left' ? 'left' : 'justify',
    accent,
    layout: p.layout === 'vertical' ? 'vertical' : 'horizontal',
    /* 墨水屏：只认显式 true——新默认是关，老数据里没有这一项也是关 */
    eink: p.eink === true,
    columns: p.columns === 2 ? 2 : 1,
    footnote: p.footnote === 'jump' ? 'jump' : 'popup',
    ttsRate: Math.round(clamp(p.ttsRate, TTS_RATE_RANGE.min, TTS_RATE_RANGE.max, DEFAULT_PREFS.ttsRate) * 10) / 10,
    ttsFollow: p.ttsFollow !== false,
    /* 旧值 `deepseek`（1.3.x）归一成 `online`：引擎改名不能让设置丢 */
    ttsEngine:
      p.ttsEngine === 'system' ? 'system' : p.ttsEngine === 'local' ? 'local' : 'online',
    ttsVoice: voiceOf(p.ttsVoice, DEFAULT_PREFS.ttsVoice),
    ttsVoiceLocal: typeof p.ttsVoiceLocal === 'string' ? p.ttsVoiceLocal.trim() : DEFAULT_PREFS.ttsVoiceLocal,
    /* 老数据没有这一项：沿用 DeepSeek 模式里选过的那把嗓子，别默默换声；
       全新安装（连 ttsVoice 都没有）就留空，由引擎层兜底成 stella */
    ttsVoiceOnline:
      typeof p.ttsVoiceOnline === 'string'
        ? p.ttsVoiceOnline.trim()
        : p.ttsVoice === 'tide'
          ? 'tide'
          : p.ttsVoice === 'stella'
            ? 'stella'
            : '',
    ttsCacheMB: Math.round(clamp(p.ttsCacheMB, TTS_CACHE_RANGE.min, TTS_CACHE_RANGE.max, DEFAULT_PREFS.ttsCacheMB)),
    /* 离线包默认开：老数据里没有这一项 → 开（这是听书的主路径） */
    ttsOfflineSave: p.ttsOfflineSave !== false,
  ttsPackFirst: p.ttsPackFirst !== false,
    flow: p.flow === 'scroll' ? 'scroll' : 'paged',
    /* 页码：只认三档白名单；老数据没有这一项时落回默认（全书） */
    pageLabel: PAGE_LABEL_MODES.includes(p.pageLabel as PageLabelMode)
      ? (p.pageLabel as PageLabelMode)
      : DEFAULT_PREFS.pageLabel,
    /* 章节名：老数据没有这一项 → 开（和页码配成一对） */
    chapterLabel: p.chapterLabel !== false,
    /* 桌面点按翻页：只认显式 true——新默认是关，老数据里没有这一项自然也是关 */
    desktopTapTurn: p.desktopTapTurn === true,
    /* 翻页动画：只认显式 true——新默认是关，老数据里没有这一项也是关 */
    pageAnimation: p.pageAnimation === true,
    imageZoom: p.imageZoom === true,
    /* 选中自动划线：只认显式 true——新默认是关，老数据里没有这一项也是关 */
    autoMark: p.autoMark === true,
    /* 划线排序：只认 text，其余（含老数据没有这一项）按时间 */
    markSort: p.markSort === 'text' ? 'text' : 'time',
    toolbarStyle: p.toolbarStyle === 'icon' ? 'icon' : 'text',
    /* 工具条布局：脏值、旧数据、手改坏的 JSON 一律在这里收口 */
    toolbar: normalizeToolbarLayout(p.toolbar),
    headerOrder: headerIds(p.headerOrder),
    headerHidden: headerIds(p.headerHidden),
    pdfAutoLink: p.pdfAutoLink === true,
    pdfLinkLabel: p.pdfLinkLabel === 'page' || p.pdfLinkLabel === 'titlePage' || p.pdfLinkLabel === 'emoji'
      ? p.pdfLinkLabel
      : 'text',
    pdfDark: normalizePdfDark(p.pdfDark),
    pdfDarkDim: normalizePdfDarkDim(p.pdfDarkDim),
    pdfFlow: pdfFlowOf(p),
    pdfSpread: p.pdfSpread === true,
    pdfZoom: p.pdfZoom === 'width' || p.pdfZoom === 'page' || p.pdfZoom === 'actual' ? p.pdfZoom : 'auto',
    /* 文件批注只认显式 false：藏起别人的标注是有代价的，宁可多显示；
       反链只认显式 true：新默认是关，老数据里开着的照旧开（不覆盖）。 */
    pdfAnnots: p.pdfAnnots !== false,
    pdfBacklinks: p.pdfBacklinks === true,
    /* 常亮：顶层显式值优先；老数据没有顶层值时从 manga 搬过来（白名单 true）。
       manga.keepAwake 是历史落点，只在这里读一次，不再进 manga 偏好。 */
    keepAwake:
      typeof p.keepAwake === 'boolean'
        ? p.keepAwake
        : (p.manga as { keepAwake?: unknown } | undefined)?.keepAwake === true,
    pdfExportScale: exportScaleOf(p.pdfExportScale),
    /* 整份走自己的归一化：老数据没有这一项时拿到全套默认值，
       手改坏的漫画配置不会把渲染层带成 NaN */
    manga: normalizeMangaPrefs(p.manga),
  };
}

/**
 * PDF 的翻页方式：显式值优先；**老数据没有 PDF 专属项时继承原来的翻页值**，
 * 这样升级不会把人从「一屏一页」突然拽到连续滚动；全新数据才拿到连续。
 */
function pdfFlowOf(p: Partial<ReaderPrefs>): FlowMode {
  if (p.pdfFlow === 'paged' || p.pdfFlow === 'scroll') return p.pdfFlow;
  if (p.flow === 'paged' || p.flow === 'scroll') return p.flow;
  return DEFAULT_PREFS.pdfFlow;
}

/** 导出倍率：有限数就夹到 1～3，非数（老数据 / 脏值）落回默认 2 */
function exportScaleOf(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(3, Math.max(1, Math.round(n))) : DEFAULT_PREFS.pdfExportScale;
}

/**
 * 授权门控后的排版偏好：竖排仍是高级能力，没解锁就按横排渲染。
 *
 * 双栏**不再参与门控**（2026-11-05 下放基础版）：分栏是版式的基础诉求，
 * 单栏/双栏在手机上都能用，没必要锁。`vertical` 这个能力名留着不动——
 * 改能力 id 会让已发出的激活码里那份 capability 清单对不上。
 *
 * 只改「实际生效的值」，不动用户存下来的偏好——到期降级后重新激活，
 * 原来的竖排会自动回来，不用再设一次。
 *
 * 墨水屏模式（2026-12-09）同属高级版：到期后落回普通渲染，设置里的
 * 开关与偏好原样保留，续费后自动恢复。
 */
export function gatedPrefs(p: ReaderPrefs, unlocked: boolean): ReaderPrefs {
  return unlocked ? p : { ...p, layout: 'horizontal', eink: false };
}
