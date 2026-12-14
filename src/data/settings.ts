/* ============================================================
 * bz-reader · 插件设置（data/settings.ts）
 *
 * 与 prefs 分开：prefs 是「读的时候怎么显示」，改一次立刻见效、跟书无关；
 * settings 是「插件怎么工作」，属于配置而不是操作，改完不必马上重排版面。
 *
 * 落点也不一样（2026-11-04 改）：
 *   settings → `.obsidian/plugins/bz-reader/data.json`（设备本地配置）
 *   prefs    → `bz-reader/storage/bz-reader.json`（跟着库走，换设备还想保持手感）
 *
 * 为什么 AI Key 不进业务 JSON：用户会把 `bz-reader/storage/bz-reader.json` 发给
 * 别人看划线，顺手把自己的 API Key 一起发出去就不妙了。
 *
 * 所有取值同样过 normalizeSettings：手改坏的 JSON、旧版本留下的字段、
 * 空字符串，一律夹回可用范围——一个地址少个 https:// 的代价是
 * 「AI 按钮点了没反应」，而用户不会想到去看设置。
 *
 * 2026-11-19：AI 配置从「地址 / 模型 / 密钥」三件套扩成服务商注册表
 * （18 家 + per-provider 覆盖表）。老三件套原样落到「自定义」通道的
 * baseUrl / apiKey / model 三个槽位，2026-11-11 那版分服务商结构的
 * keys / models 搬进 apiKeys / modelOverrides 表——升级后一个值都不丢。
 * ============================================================ */

import { isLocale, type LanguagePref } from '../i18n';
import { isBuiltinTemplate, isCopyTemplate, type CopyTemplateId, type ExportTemplateId } from './link-template';
import { normalizeFormat } from '../core/tts-local';
import type { LocalTtsSettings, OnlineTtsSettings } from '../core/tts-engine';
import { normalizeTtsResume, type TtsResumePoint } from '../core/tts-resume';
import { DEFAULT_CLIP_SCOPE, normalizeClipScope, type ClipScope } from './clip-epub/scope';
import { LEGACY_EXPORT_DIR, LEGACY_IMPORT_DIR, rootSubdir } from '../core/plugin-path';
import type { App } from 'obsidian';
import {
  AI_PROVIDER_REGISTRY,
  DEFAULT_AI_PROVIDER,
  aiReadyOf,
} from './ai-providers';
import { ensureSharedAi, sharedAi } from './ai-share';

export interface AiSettings {
  /** 当前服务商（注册表 id）。2026-11-19 从「不提供服务商选择」回摆为注册表驱动 */
  provider: string;
  /** 自定义通道的接口根地址，不带结尾斜杠。旧三件套原样保留在这里（零迁移） */
  baseUrl: string;
  /** 自定义通道密钥（旧三件套的 apiKey 槽位） */
  apiKey: string;
  /** 自定义通道模型名（旧三件套的 model 槽位） */
  model: string;
  /** 各服务商密钥（键 = 注册表 id；custom 读上面的 apiKey） */
  apiKeys: Record<string, string>;
  /** 自定义通道的请求协议：openai / anthropic */
  customProtocol: string;
  /** 自定义通道的附加请求头（一行一个 `Header: value`；2026-11-22 加，给需要
   *  会话头 / 网关签名的 OpenAI 兼容端点用，例如 OpenCode Go 的 x-opencode-session） */
  customHeaders: string;
  /** 每服务商模型覆盖（键 = 注册表 id） */
  modelOverrides: Record<string, string>;
  /** 每服务商最大输出 token 覆盖（键 = 注册表 id） */
  maxTokensOverrides: Record<string, number>;
  /** 每服务商思考档位（键 = 注册表 id） */
  thinkingOverrides: Record<string, string>;
  /*
   * 这里**故意没有**嵌入模型。
   *
   * 2026-11-07 决策回摆：向量这一层归第二大脑（bz），模型名与嵌入都由它提供
   * （data/bz-bridge 的 bzEmbedder）。以前这里有一条 embedModel，用户填得和
   * bz 不一致时两边向量不在一个空间，检索会静默给错结果——界面一切正常，
   * 答案离谱。留一条能填错的字段就是留一个静默错误源。
   */
}

/** 扫描页识别的通道（见 ReaderSettings.pdfOcr） */
export type PdfOcrEngine = 'deepseek' | 'http';

/**
 * 扫描页识别的独立配置（2026-11-15）。
 *
 * 和 `ttsOnline` 一样从 AI 组独立出来：识别按页计费、走的是 OCR 专用接口，
 * 与「AI 问答」未必同一个账号或代理。地址默认 DeepSeek 官方，密钥单独填；
 * 老用户升级时由 normalizeSettings 从 AI 组搬一份，之后两边互不影响。
 */
export interface PdfOcrSettings {
  /** `deepseek` = DeepSeek 看图（行级坐标）；`http` = 自建 OCR 服务 */
  engine: PdfOcrEngine;
  /** DeepSeek 看图的接口根地址（默认官方；拼 `/chat/completions`） */
  baseUrl: string;
  /** DeepSeek 看图的密钥（独立于 AI 组，运行期不借用 ai.apiKey） */
  apiKey: string;
  /** 看图模型名（默认 deepseek-flash，必须是能读图片的多模态模型） */
  model: string;
  /** 自建服务的地址（`http://127.0.0.1:1224/api/ocr` 这种） */
  url: string;
}

export interface ReaderSettings {
  /** 书摘导出目录（vault 相对路径，默认 `bz-reader/notes`） */
  exportDir: string;
  /** 导出时带上想法 */
  exportComments: boolean;
  /**
   * 双链模板（2026-11-23）：两套完全相同的四档配置，设备本地偏好，不跟库走。
   *   exportTemplate / exportTemplateCustom：整本导出；
   *   copyTemplate / copyTemplateCustom：复制划线到剪贴板。
   * 两边都支持多行 Markdown / callout，只有配置分开；老 aliasTemplate 迁到复制自定义。
   */
  exportTemplate: ExportTemplateId;
  exportTemplateCustom: string;
  copyTemplate: CopyTemplateId;
  copyTemplateCustom: string;
  /** 本地文件导入时写进哪个文件夹（vault 相对路径，默认 `bz-reader/books`；'/' = 库根目录） */
  importDir: string;
  /**
   * 界面语言：`auto` 跟随 Obsidian，`zh` / `en` 由用户在设置页手动指定。
   *
   * 放 settings（设备本地）而不是 prefs（跟库走）：语言是这台机器的偏好，
   * 换设备该用那台机器的设置，不该被同步过来的库改掉。
   */
  language: LanguagePref;
  ai: AiSettings;
  /**
   * 本地语音服务（2026-11-14）。
   *
   * 和 `ai` 一样是「服务配置」，放 settings 不放 prefs：它跟着这台机器走，
   * 换台电脑该连那台机器的 127.0.0.1。音色不在这里——那是听感，跟书走，
   * 在 prefs.ttsVoiceLocal。
   */
  ttsLocal: LocalTtsSettings;
  /**
   * 在线语音服务（2026-11-14 从 AI 组独立出来）。
   *
   * 以前朗读借 `ai.baseUrl` 与 `ai.apiKey`，等于把「朗读用哪家」绑死在
   * 「AI 问答用哪家」上。现在自带地址 / 模型 / 密钥：两件事的账号未必
   * 相同，地址也可能是不同的代理。空地址 = 用 DeepSeek 官方默认。
   */
  ttsOnline: OnlineTtsSettings;
  /**
   * 扫描页识别（2026-11-15 从 AI 组独立）。
   *
   * 以前 `vision` 借 AI 的多模态模型、`http` 借一个自建地址，两条都挂在
   * 别的配置上。现在自带地址 / 密钥 / 通道：识别按页计费，账号未必与
   * AI 问答相同，运行时也不该再读 `ai.apiKey`。
   */
  pdfOcr: PdfOcrSettings;
  /*
   * 这里**故意没有**「连接至 BZ AI 知识库」开关。
   *
   * 2026-11-07 改成自动识别：检测到 bz（能力齐全）就连，检测不到就只用这本书。
   * 留一个开关等于让用户选「要不要让两个库连起来」，而这件事他自己判断不了
   * （连上有什么好处、会多发什么出去，比多一个勾选复杂得多）。
   * 判断在 data/bz-bridge 的 bzEntryReady / bzNotesReady，逐项降级。
   */
  /**
   * 「会把什么发给 AI」那份说明是否已经确认过。
   *
   * 记在这台机器上（settings 不跟库同步）：换台电脑第一次用知识库时
   * 再讲一遍是应该的，那个人没看过。
   */
  aiAck: boolean;
  /**
   * 共享 AI 配置（2026-11-19）：自己没配 AI 时，借用 bz Review 里填好的那一份。
   *
   * 默认**开**：两个插件用的是同一批服务商，用户多半只在一边填过；再让他在
   * 两边各填一遍密钥，纯属重复劳动。开着只是「允许借」，借来的配置只活在
   * 内存里，不写回本插件、也不改 Review 的设置。关掉即各用各的。
   */
  aiShare: boolean;
  /**
   * 全书问答是否把 bz 知识库的笔记并进依据（2026-11-30，默认开）。
   *
   * 以前是自动识别、没有开关；加开关是因为「我的划线想法会不会被拿去答」
   * 和「要不要连那个库」是两件事，用户想能分别关掉。关掉只影响这一次
   * 提问的依据，不动 bz 的任何数据。
   */
  aiKbShare: boolean;
  /**
   * 划线/想法是否同步进 bz 知识库（2026-11-30，默认开）。
   *
   * 打开时每本书的划线想法会写成一篇文章放进 `bz-reader/kb/`，由 bz 的
   * 索引切块向量化，以后在 bz 里能搜到、全书问答也能检索到。关掉只是
   * 停止后续同步，已经写出来的笔记不删（那是用户库里的文件）。
   */
  kbSync: boolean;
  /**
   * 「朗读会把正文发给语音服务」那条说明是否已经提示过。
   *
   * 与 aiAck 分开：AI 问答与朗读是两条独立的出网路径，用户可能只开其中
   * 一条。记在这台机器上（settings 不跟库同步），换台电脑再讲一遍。
   */
  ttsAck: boolean;
  /**
   * 朗读花掉的估算（2026-11-13）：计费字符与元。
   *
   * 只是**本地估算**，不是账单：按刊例价与送出的文本累加，缓存命中的
   * 也算进去了（宁可高估）。存在 settings（本机），不跟库同步。
   */
  ttsStats: { chars: number; cost: number };
  /**
   * 上次朗读停在哪（2026-11-15）：哪本书、哪一章、第几句。
   *
   * 只留最近一条，不做「每本书一份」：这是「刚才听到哪」的临时位置，不是
   * 阅读进度——真正的进度在 book.reading 里，一直都有。落在 settings 意味着
   * 不跨设备：手机在听、电脑在看书，两边各记各的才对。
   *
   * 记录只在「停下来」那一刻写（停止 / 翻页打断 / 关闭阅读页），不在每句写：
   * 一句一次 disk write 不值得，掉电丢一句也无所谓。
   */
  ttsResume: TtsResumePoint | null;
  /**
   * 调试日志：把触摸、选区、翻页、跳转写进数据目录的 `debug.json`。
   *
   * 只在排查「划词时页面乱跳」这类真机问题时要打开。默认关，关着时
   * 一个字节都不写（判断在 data/debug-log）。正式包里也留着——用户
   * 遇到问题时能自己开一次抓现场，比让他连着电脑看控制台现实。
   */
  debugLog: boolean;
  /**
   * 剪藏本（2026-11-13）：书架里多一本固定入口的「剪藏成书」，内容实时读 bz
   * 剪藏本——不是快照、不生成文件。
   *
   * 默认**关**：这是要用户主动开的功能，不像知识盒那样检测到 bz 就自动连——
   * 书架突然多出一本不是自己放进去的书，比「没有这本书」更让人困惑。
   *
   * 开关只在检测到 bz 时出现（render/settings.ts 的 bz 组），
   * 但**值照常存**：拆了 bz 再装回来，用户上次的选择还在。关掉只是把它从书架
   * 移开，进度与每章时长留在数据里，再开还在。
   */
  clipBook: boolean;
  /**
   * 书架内显示复习页签（2026-11-19）：把 bz-review 主界面嵌进书架。
   *
   * 默认**关**，且开关只在检测到支持嵌入的 Review（v3+）时才出现在设置页。
   * 值照常存：拆了 Review 再装回来，上次的选择还在；关掉时若正停在复习页，
   * 会自动退回书库（见 actions 的 toggle 分支）。
   */
  embedReview: boolean;
  /**
   * 剧透门（2026-11-16）：全书问答只答到当前阅读位置。
   *
   * 默认**关**。开着的时候，「问全书」只拿到读到的那部分，问到后面的事
   * 一律答「还没读到」。小说读者需要它（整本可查等于把结局摊在桌上），
   * 非虚构读者反过来需要整本（前后章节互相印证），而后者才是问答的主力。
   *
   * 截断点按章算，见 data/spoiler：章名对不上就**不截**——宁可多答，
   * 也不能因为目录与画像的名字不一致而一个字都搜不到。
   */
  aiSpoiler: boolean;
  /**
   * 剪藏成书的「汇总范围」（2026-11-14）：这本书收哪些文章。
   *
   * 三档：全部 / 未读 / 今日+未读，默认**未读**——这是一本「活书」，
   * 每天打开都该是还没读的部分，把读过的几百篇一起塞进来只会让人找不到
   * 今天要读的那几篇。口径见 data/clip-epub/scope.ts（saved 算没读过）。
   */
  clipScope: ClipScope;
  /**
   * 灵动岛（BSP 状态卡）的上岛偏好。
   *
   * 这一组**只属于 reader 自己**：bz home 只按 hello 里声明的 schema 渲染设置页，
   * 值回调回来由这里的 store 落盘。以前这些开关存在 bz home 的 data.json 里，
   * 宿主靠中文正则裁卡；现在谁的业务谁负责，宿主不认识「今日」「连续」这些字。
   */
  island: IslandPrefs;
  /*
   * 这里**故意没有** license。
   *
   * 2026-11-04 之前它同时写进 localStorage 和这份设置，但没有任何读取方，
   * 而 clearLicense() 只清前者——于是设置页输入框里还显示着激活码、状态行
   * 还写着「已激活」，can() 却是 false。授权只有一个真相：
   * data/entitlement.ts 的 Ent.license（存 data.json）。
   */
}

/**
 * 灵动岛偏好：字段名就是 BSP schema 里 `group.item` 的 item id。
 * 只提供**真的会生效**的项——关掉后卡上确实少东西，不开空头支票。
 */
export interface IslandPrefs {
  /** 出现时机 */
  open: boolean;
  resume: boolean;
  /** 卡片内容 */
  title: boolean;
  progress: boolean;
  today: boolean;
  chapterName: boolean;
  stats: boolean;
  /** 岛内动作 */
  pause: boolean;
  bookmark: boolean;
  focus: boolean;
  /** 隐私：失焦打码 */
  privacy: boolean;
  /** 阅读卡：书封 / PDF 页缩略图、今日目标、本周、多书、金句、听书、预生成、扫描、选词、久读、今晚 */
  cover: boolean;
  todayCard: boolean;
  books: boolean;
  quote: boolean;
  rest: boolean;
  tonight: boolean;
  voice: boolean;
  task: boolean;
  ocr: boolean;
  selection: boolean;
  /** 阅读卡动作：一键切墨水屏 */
  eink: boolean;
}

export const DEFAULT_ISLAND_PREFS: IslandPrefs = {
  open: true,
  resume: true,
  title: true,
  progress: true,
  today: true,
  chapterName: true,
  /* 连续天数属于长期数据，默认不上岛，和原型第一版一致 */
  stats: false,
  pause: true,
  bookmark: true,
  focus: false,
  privacy: true,
  cover: true,
  todayCard: true,
  books: true,
  quote: true,
  /* 久读提醒是打扰型，默认关；打开后按 45 分钟提醒 */
  rest: false,
  tonight: true,
  voice: true,
  task: true,
  ocr: true,
  selection: true,
  eink: false,
};

export function normalizeIslandPrefs(raw: unknown): IslandPrefs {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const on = (key: keyof IslandPrefs): boolean =>
    typeof s[key] === 'boolean' ? (s[key] as boolean) : DEFAULT_ISLAND_PREFS[key];
  return {
    open: on('open'),
    resume: on('resume'),
    title: on('title'),
    progress: on('progress'),
    today: on('today'),
    chapterName: on('chapterName'),
    stats: on('stats'),
    pause: on('pause'),
    bookmark: on('bookmark'),
    focus: on('focus'),
    privacy: on('privacy'),
    cover: on('cover'),
    todayCard: on('todayCard'),
    books: on('books'),
    quote: on('quote'),
    rest: on('rest'),
    tonight: on('tonight'),
    voice: on('voice'),
    task: on('task'),
    ocr: on('ocr'),
    selection: on('selection'),
    eink: on('eink'),
  };
}

export const DEFAULT_SETTINGS: ReaderSettings = {
  /* 三个目录都在库根的 `bz-reader/` 下，各占一个子目录（见 core/plugin-path.ts）。
     `notes` 是唯一要被用户当笔记编辑的：导出后它就归用户的笔记系统管了。 */
  exportDir: 'bz-reader/notes',
  exportComments: true,
  exportTemplate: 'simple',
  exportTemplateCustom: '',
  copyTemplate: 'simple',
  copyTemplateCustom: '',
  importDir: 'bz-reader/books',
  language: 'auto',
  ai: {
    provider: DEFAULT_AI_PROVIDER,
    baseUrl: '',
    apiKey: '',
    model: '',
    apiKeys: {},
    customProtocol: 'openai',
    customHeaders: '',
    modelOverrides: {},
    maxTokensOverrides: {},
    thinkingOverrides: {},
  },
  /* 地址预填好：装机最常见的两种服务各给一条，用户照着改比从空框开始容易
     （2026-11-14 用户要求）。格式默认 mp3：本地一章 wav 要 290 MB，
     mp3 只要 48 MB，「预下载整章」这件事只有 mp3 才成立。 */
  ttsLocal: {
    url: 'http://127.0.0.1:8880',
    model: '',
    apiKey: '',
    format: 'mp3',
  },
  /* 预填 DeepSeek 官方地址；密钥默认空：老用户升级时由 normalizeSettings
     从 AI 组搬一份过来。 */
  ttsOnline: {
    url: 'https://api.deepseek.com',
    model: '',
    apiKey: '',
    format: 'mp3',
  },
  pdfOcr: {
    engine: 'deepseek',
    baseUrl: 'https://api.deepseek.com',
    apiKey: '',
    model: 'deepseek-flash',
    url: '',
  },
  aiAck: false,
  /* 默认共享：新手往往只在一边填过 AI，另一边不该让他再填一遍 */
  aiShare: true,
  /* 两颗知识库开关默认开：装了 bz 的人就是想连，没装的人开了也没副作用 */
  aiKbShare: true,
  kbSync: true,
  ttsAck: false,
  ttsStats: { chars: 0, cost: 0 },
  ttsResume: null,
  debugLog: false,
  aiSpoiler: false,
  clipBook: false,
  embedReview: false,
  clipScope: DEFAULT_CLIP_SCOPE,
  island: { ...DEFAULT_ISLAND_PREFS },
};

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

/**
 * 实际导出目录（2026-12-14）。
 *
 * 存的仍是用户可见的目录字符串：`bz-reader/notes` 是旧默认值，视为
 * 「跟随数据根」；用户手选过别的目录就按他的来（那是明确选择）。
 * 数据根由 core/plugin-path 的 dataRootOf() 算：默认 `bz-reader`，
 * 数据目录改到 `BZ数据` 后这里自动变成 `BZ数据/notes`。
 */
export function exportDirOf(s: ReaderSettings): string {
  const raw = String(s.exportDir ?? '').trim();
  if (!raw || raw === LEGACY_EXPORT_DIR) return rootSubdir('notes');
  return raw;
}

/** 实际书籍导入目录：旧默认 `bz-reader/books` 视为跟随数据根 */
export function importDirOf(s: ReaderSettings): string {
  const raw = String(s.importDir ?? '').trim();
  if (!raw || raw === LEGACY_IMPORT_DIR) return rootSubdir('books');
  return raw;
}

/**
 * 去掉目录首尾斜杠，避免拼出 `//书摘//书.md` 这种路径；'/' 保留为库根目录。
 *
 * 与 core/plugin-path.ts 的 normalizeDataDir 同口径：按段过滤 `..` / `.` /
 * 点开头的隐藏目录。exportDir 是自由文本框，不拦的话 `../x` 会把笔记写到
 * 数据目录之外（随库同步来的 bz-reader.json 也能触发）。
 */
function cleanDir(v: string, fallback = DEFAULT_SETTINGS.exportDir): string {
  const s = v.replace(/\\/g, '/').trim();
  if (s === '/') return '/';
  const segs = s
    .split('/')
    .map((x) => x.trim())
    .filter((x) => !!x && x !== '.' && x !== '..' && !x.startsWith('.'));
  return segs.join('/') || fallback;
}

function cleanUrl(v: string): string {
  const s = v.trim().replace(/\/+$/, '');
  if (!s) return '';
  return /^https?:\/\//i.test(s) ? s : `https://${s}`;
}

const AI_PROVIDER_IDS = new Set(AI_PROVIDER_REGISTRY.map((p) => p.id));

/** 字符串映射：只收非空字符串值，去掉首尾空白 */
function stringMap(raw: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v === 'string' && v.trim()) out[k] = v.trim();
  }
  return out;
}

/** 数字映射：只收正数（0 / 负数 / 非数都不是有效覆盖） */
function numberMap(raw: unknown): Record<string, number> {
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof v !== 'number' && typeof v !== 'string') continue;
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) out[k] = n;
  }
  return out;
}

/**
 * AI 设置收口（含三次结构变更的搬家，铁律：用户填过的值一个都不丢）。
 *
 * 判据是「有没有 provider 字段」：
 *   · 没有 = 旧版三件套（baseUrl / apiKey / model），填过就落到「自定义」通道，
 *     三个值原样保留；
 *   · 有 = 注册表结构，2026-11-11 那版的 keys / models 并进新的 override 表
 *     （新表优先），custom 的旧值回到三件套槽位。非法 id 回落缺省服务商，
 *     但已填的密钥不动。
 */
function normalizeAi(raw: unknown): AiSettings {
  const ai = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const oldProvider = str(ai.provider).trim();
  const hadProvider = !!oldProvider;
  const provider = hadProvider && AI_PROVIDER_IDS.has(oldProvider) ? oldProvider : DEFAULT_AI_PROVIDER;

  const legacyKeys = stringMap(ai.keys);
  const legacyModels = stringMap(ai.models);
  const apiKeys = { ...legacyKeys, ...stringMap(ai.apiKeys) };
  const modelOverrides = { ...legacyModels, ...stringMap(ai.modelOverrides) };

  let apiKey = str(ai.apiKey).trim();
  let model = str(ai.model).trim();
  if (hadProvider) {
    apiKey = legacyKeys.custom || apiKey;
    model = legacyModels.custom || model;
  }
  const baseUrl = cleanUrl(str(ai.baseUrl));
  const finalProvider = !hadProvider && (baseUrl || apiKey || model) ? 'custom' : provider;

  return {
    provider: finalProvider,
    baseUrl,
    apiKey,
    model,
    apiKeys,
    customProtocol: str(ai.customProtocol).toLowerCase() === 'anthropic' ? 'anthropic' : 'openai',
    customHeaders: str(ai.customHeaders),
    modelOverrides,
    maxTokensOverrides: numberMap(ai.maxTokensOverrides),
    thinkingOverrides: stringMap(ai.thinkingOverrides),
  };
}

/**
 * 本地服务地址。
 *
 * 和 `cleanUrl` 分开：那边是云端 API，少个协议就补 https；本地服务默认
 * 是明文 http（127.0.0.1:8880 / 192.168.1.9:8080），补 https 只会连不上。
 * 已经写了协议的照原样，不替人改。
 */
function cleanLocalUrl(v: string): string {
  const s = v.trim().replace(/\/+$/, '');
  if (!s) return '';
  return /^https?:\/\//i.test(s) ? s : `http://${s}`;
}

function normalizeTtsLocal(raw: unknown): LocalTtsSettings {
  /* 整份配置都没有（全新安装）= 用预填的地址；用户自己清空则保持空 */
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SETTINGS.ttsLocal };
  const o = raw as Record<string, unknown>;
  return {
    url: cleanLocalUrl(str(o.url)),
    model: str(o.model).trim(),
    apiKey: str(o.apiKey).trim(),
    format: normalizeFormat(o.format),
  };
}

/**
 * 在线语音设置（2026-11-14）。
 *
 * 地址按云端口径补 https（用户的在线服务基本都是域名，不是本机回环）；
 * 例外是内网网关写的 192.168.x.x —— 那种补 https 会连不上，所以和本地
 * 一样：没写协议时，本机 / 内网地址补 http，其余补 https。
 *
 * `fallback` 只在**这份配置根本不存在**时用（老版本升级）：把 AI 组当时的
 * 地址与密钥搬一份过来，否则升级后点朗读直接变「未配置」——这是事故。
 * 用户之后主动清空地址不会再次被搬回来（对象存在就不搬）。
 */
function normalizeTtsOnline(raw: unknown, fallback: AiSettings): OnlineTtsSettings {
  if (!raw || typeof raw !== 'object') {
    return {
      /* AI 组填过就沿用它，没填过就预填官方地址，别留一个空框 */
      url: cleanServiceUrl(fallback.baseUrl) || DEFAULT_SETTINGS.ttsOnline.url,
      model: '',
      apiKey: fallback.apiKey,
      format: 'mp3',
    };
  }
  const o = raw as Record<string, unknown>;
  return {
    url: cleanServiceUrl(str(o.url)),
    model: str(o.model).trim(),
    apiKey: str(o.apiKey).trim(),
    format: normalizeFormat(o.format),
  };
}

/** 在线服务地址：本机 / 内网补 http，公网域名补 https */
function cleanServiceUrl(v: string): string {
  const s = v.trim().replace(/\/+$/, '');
  if (!s) return '';
  if (/^https?:\/\//i.test(s)) return s;
  const local = /^(localhost|127\.|0\.0\.0\.0|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(s);
  return `${local ? 'http' : 'https'}://${s}`;
}

/**
 * 扫描页识别配置（2026-11-15）。
 *
 * 老版本只有两个扁平字段：`pdfOcrEngine`（`vision` / `http`）与 `pdfOcrUrl`。
 * 升级时按「对象在不在」判断要不要搬：
 *   · 老值 `http` 且填过地址 → 继续走自建服务；
 *   · 老值 `vision`（或 http 但没地址）→ 改成 DeepSeek 官方 OCR，密钥从
 *     AI 组抄一份——不抄的话升级后点识别直接「未配置」，用户以为坏了。
 * 抄只发生一次：`pdfOcr` 对象存在之后，清空密钥不会再被搬回来。
 */
function normalizePdfOcr(raw: unknown, ai: AiSettings, legacy: Record<string, unknown>): PdfOcrSettings {
  if (!raw || typeof raw !== 'object') {
    const oldHttp = str(legacy.pdfOcrEngine) === 'http';
    const oldUrl = cleanUrl(str(legacy.pdfOcrUrl));
    return {
      engine: oldHttp && oldUrl ? 'http' : 'deepseek',
      baseUrl: DEFAULT_SETTINGS.pdfOcr.baseUrl,
      apiKey: ai.apiKey,
      /* 模型跟着 AI 组抄一份：那边本来就是能看图的 deepseek-flash 时最省事；
         抄不到就退回默认，用户仍可在设置里改 */
      model: ai.model || DEFAULT_SETTINGS.pdfOcr.model,
      url: oldUrl,
    };
  }
  const o = raw as Record<string, unknown>;
  return {
    engine: o.engine === 'http' ? 'http' : 'deepseek',
    /* 清空等于「用默认官方地址」：留空串会让接口拼出一个没有主机的地址 */
    baseUrl: cleanUrl(str(o.baseUrl)) || DEFAULT_SETTINGS.pdfOcr.baseUrl,
    apiKey: str(o.apiKey).trim(),
    model: str(o.model).trim() || DEFAULT_SETTINGS.pdfOcr.model,
    url: cleanUrl(str(o.url)),
  };
}

export function normalizeSettings(raw: unknown): ReaderSettings {
  const s = (raw ?? {}) as Partial<ReaderSettings> & { aliasTemplate?: unknown };
  const ai = normalizeAi(s.ai);
  /* 老版本把复制别名存在一个字段里——那只是 wikilink 的显示文字，本身不带
     {双链}。现在复制档是完整 Markdown 模板，直接拿老别名当模板会复制出纯文本，
     所以迁到自定义档时补上双链那一行，老别名降为紧随其后的说明，双链不丢。 */
  const legacyAlias = str(s.aliasTemplate, '').trim();
  /* 自定义模板**不能 trim**：嵌在列表项下的 callout 靠行首缩进才成立，
     首尾空行也是模板的一部分。只截长度兜住脏 JSON。 */
  const templateOf = (v: unknown, fallback = ''): string =>
    (typeof v === 'string' ? v.slice(0, 4000) : fallback);
  const copyTemplateCustom = templateOf(
    s.copyTemplateCustom,
    legacyAlias ? `> {双链}\n> ↳ ${legacyAlias}` : '',
  );
  return {
    exportDir: cleanDir(str(s.exportDir, DEFAULT_SETTINGS.exportDir)),
    exportComments: s.exportComments !== false,
    exportTemplate: isBuiltinTemplate(s.exportTemplate) ? s.exportTemplate : DEFAULT_SETTINGS.exportTemplate,
    exportTemplateCustom: templateOf(s.exportTemplateCustom),
    /* 有老别名就必须走自定义档——否则默认的 simple 会把刚补好双链的模板吞掉 */
    copyTemplate: legacyAlias
      ? 'custom'
      : (isCopyTemplate(s.copyTemplate) ? s.copyTemplate : DEFAULT_SETTINGS.copyTemplate),
    copyTemplateCustom,
    importDir: cleanDir(str(s.importDir, DEFAULT_SETTINGS.importDir), DEFAULT_SETTINGS.importDir),
    /* 只认八种语言 + auto：手改坏的 JSON、旧版本没有这个字段、写了别的语言，
       都退回 auto——宁可跟随宿主，也不要钉死一个用户没选过的语言。 */
    language: isLocale(s.language) ? s.language : 'auto',
    ai,
    ttsLocal: normalizeTtsLocal(s.ttsLocal),
    ttsOnline: normalizeTtsOnline(s.ttsOnline, ai),
    pdfOcr: normalizePdfOcr(s.pdfOcr, ai, s),
    aiAck: s.aiAck === true,
    /* 缺省开：老版本没有这个字段，升级后按「允许共享」处理——只在对方
       确实配好时才会生效，不会凭空多出一次网络请求 */
    aiShare: s.aiShare !== false,
    ttsAck: s.ttsAck === true,
    ttsStats: {
      chars: Math.max(0, Math.round(Number(s.ttsStats?.chars) || 0)),
      cost: Math.max(0, Number(s.ttsStats?.cost) || 0),
    },
    /* 续听位置可能来自旧版本（没有这个字段）或被手改坏：校验不过就当没有，
       不拿半条记录去跳页 */
    ttsResume: normalizeTtsResume(s.ttsResume),
    debugLog: s.debugLog === true,
    aiSpoiler: s.aiSpoiler === true,
    /* 缺字段（旧版本没有它）= 关：剪藏成书要人主动开，不能靠缺省值替人选 */
    clipBook: s.clipBook === true,
    /* 缺字段 / 手改坏的值一律当关：和 clipBook 同口径，嵌入复习也要人主动开 */
    embedReview: s.embedReview === true,
    /* 缺字段（1.3.1 之前没有）= 未读：这是用户定的默认值，不是「没选」 */
    clipScope: normalizeClipScope(s.clipScope),
    island: normalizeIslandPrefs(s.island),
    /* 两颗知识库开关缺字段（老版本没有）= 开：升级后行为与之前一致 */
    aiKbShare: s.aiKbShare !== false,
    kbSync: s.kbSync !== false,
  };
}

/**
 * 识别通道的最终判定。
 *
 * `http` 但没填地址时退回 DeepSeek 官方：用户切了通道却忘了填地址，
 * 跑起来直接报「还没填 OCR 服务地址」比静默不认更糟。这里只做「能不能
 * 选它」的判断，真正的错误留给识别那一步说。
 */
export function pdfOcrEngineOf(s: ReaderSettings): PdfOcrEngine {
  if (s.pdfOcr.engine === 'http' && s.pdfOcr.url) return 'http';
  return 'deepseek';
}

/**
 * 设置页能列哪些识别通道（2026-11-15）。
 *
 * 手机上不列「外部 OCR 服务」：它要连电脑上那个 127.0.0.1，手机连不上，
 * 列出来只会让人填一个永远不通的地址。本地 TTS 早就是这个口径。
 * 只管「列不列」，运行期仍由 pdfOcrEngineOf 决定实际用哪一档。
 */
export function ocrEngineChoices(mobile: boolean): PdfOcrEngine[] {
  return mobile ? ['deepseek'] : ['deepseek', 'http'];
}

/** 识别通道配好了没有：DeepSeek 要地址 + 密钥 + 模型，自建服务要地址 */
export function pdfOcrReady(s: ReaderSettings): boolean {
  if (pdfOcrEngineOf(s) === 'http') return true;
  return !!s.pdfOcr.baseUrl && !!s.pdfOcr.apiKey && !!s.pdfOcr.model;
}

/**
 * AI 是否可用了：自己配好了，或者（开着共享时）另一边配好了。
 *
 * 本地服务（Ollama / LM Studio）免鉴权，空密钥放行；其余缺一样都不点亮按钮。
 * 这里读的是内存缓存，入口要现读请用 aiReadyShared——否则用户刚在 Review
 * 里填完密钥，这边最多要等 5 秒才认。
 */
export function aiReady(s: ReaderSettings): boolean {
  if (aiReadyOf(s.ai)) return true;
  return s.aiShare !== false && aiReadyOf(sharedAi());
}

/** AI 就绪（异步版）：先刷一次「借来的配置」再判，入口处用它 */
export async function aiReadyShared(s: ReaderSettings, app?: App | null): Promise<boolean> {
  if (aiReadyOf(s.ai)) return true;
  if (s.aiShare === false) return false;
  return aiReadyOf(await ensureSharedAi(app));
}

/* 建索引要不要「嵌入配好了」这个判断？不用了：嵌入由第二大脑提供，
   能不能借到看 data/bz-bridge 的 bzEmbedder（它连 bz 在不在一起答）。
   设置里已经没有嵌入模型这一项，再留一个 embedReady() 只会让人以为这里还有。 */
