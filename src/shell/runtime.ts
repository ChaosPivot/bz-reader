/* ============================================================
 * bz-reader · 壳层运行时状态（shell/runtime.ts）
 *
 * 这些是「关掉就该忘掉」的东西：搜索关键词、AI 对话、当前选区、
 * 朗读开关、弹层里的临时选项。它们**不落盘**——下次打开还停在上次的
 * 搜索结果里，不是记忆，是脏状态。
 *
 * 与 state.ts 的分界：state 是用户偏好（落 localStorage），
 * runtime 是一次会话里的临时量（内存）。
 * ============================================================ */
import type { AiSource } from '../data/ai-evidence';
import type { PortraitPlan } from '../data/portrait';
import type { SemanticHit } from '../data/book-search';
import type { BodyHit } from './search-body';
import type { AiContextItem } from './ai-context';

export interface SelectionPayload {
  /** 整段选区在宿主坐标系里的矩形：想法 / 书摘贴着它弹，而不是跑到屏幕中间 */
  anchor?: { left: number; top: number; width?: number; height?: number };
  text: string;
  bookId: string;
  chapterTitle: string;
  /** 用于生成 CFI 的原始字符串（划词时由阅读视图注入） */
  cfiRange: string;
  /**
   * PDF 专有：复制成 PDF++ 兼容链接时用的定位。
   * 文字块下标给 `selection=`，框选矩形（pt）给 `rect=`——别的格式用不上。
   */
  pdfSelection?: { beginIndex: number; beginOffset: number; endIndex: number; endOffset: number };
  pdfRect?: { left: number; top: number; width: number; height: number };
  /** 框选矩形（PDF / 漫画）：没有原文的区域标注也能靠它落线 */
  region?: { page: number; left: number; top: number; width: number; height: number };
}

export interface AiLogItem {
  me: boolean;
  tag: string;
  text: string;
  /** 这一条答完之后附的来源（知识库笔记能点开，全书的只有章节名） */
  sources?: AiSource[];
  /**
   * 引文校验的告警（2026-11-16）。
   *
   * 答案里带引号的句子回原文核过，核不上的条数在这里。空 = 全部对得上，
   * 或者答案里根本没引原文——两种情况都不该给用户加一行警示。
   */
  warn?: string;
  /**
   * 用户这一问带上的上下文快照（A 版气泡里也要显示那几枚 chip）。
   *
   * 只在 `me === true` 时有值；存的是插入时的快照，不是在提问里拼好的整段。
   */
  ctx?: AiContextItem[];
  /**
   * 这一条正在流式补字（2026-11-16）。
   *
   * 只用来画「还在写」的标记与那颗光标：字是在 DOM 上直接改的，
   * 不走整栏重绘——一秒几十帧重画侧栏会卡，也会把输入框里的草稿打断。
   * 收尾时置回 false 再重绘一次，Markdown 由那一次统一渲染。
   */
  live?: boolean;
}

export const RT = {
  /**
   * 正文搜索的现场（fix/search-body）。
   *
   * 「本书 / 全库」现在同时搜正文：快结果（书名/作者/章节名/标注）是同步算的，
   * 正文命中要逐本解包、异步到达——没有这一份现场，进度、停止和「新词来了
   * 旧结果还能落地」都没有地方记。
   */
  body: {
    /** 轮次号：每次换词 / 切范围 / 停止都 +1，旧一轮的异步结果按它对不上就丢 */
    seq: 0,
    /** 是否正在扫（含防抖等待） */
    running: false,
    /** 这一轮是被用户点「停止」结束的（与「搜完了」区分） */
    stopped: false,
    /** 这一轮搜的词 */
    kw: '',
    hits: [] as BodyHit[],
    done: 0,
    total: 0,
    /**
     * 这一轮正在读哪一本（进度块第三行）。
     *
     * 书名由 `kickBodySearch` 先填第一本、`onProgress` 每翻完一本换成下一本；
     * 章节名暂时拿不到（引擎一次返回整本命中），进度行只写书名。
     */
    scanTitle: '',
    /** 本书范围但没有当前书：界面提示先打开一本 */
    noBook: false,
    /**
     * 每组「显示更多」累计点出来的额外条数。
     *
     * 键是「词 + 书号」：换个词就是另一轮，旧值天然用不上，不必单独清。
     */
    more: {} as Record<string, number>,
    /** 这一轮没能搜成的书（失联 / 打不开）：结果里单列一行，不能静默跳过 */
    failed: [] as Array<{ id: string; title: string }>,
    /**
     * 正文命中到达时，只替换命中列表（不整页重绘）。
     * 由当前显示的搜索宿主（书架整页 / 阅读页浮层）注册；两个宿主同时
     * 存在时各自收自己的，不互相覆盖。
     */
    listeners: new Set<() => void>(),
  },
  /**
   * 按意思搜的现场（2026-11-11）。
   *
   * 与 `body` 并列，不是同一轮搜索：那边逐本扫字面、边到边追加；这边一次
   * 嵌入请求，结果按书收口。两套结果各自记现场，切回字面搜索时字面结果
   * 还在，不会互相清空。
   */
  semantic: {
    /** 轮次号：换词 / 换模式 / 重开都 +1，旧请求回来对不上就丢 */
    seq: 0,
    /** 这一轮检索的词（空串 = 还没搜） */
    kw: '',
    /** 这一轮搜的范围：书内入口只搜当前书，书架入口搜全库 */
    scope: 'all' as 'book' | 'all',
    /** 书内入口发起时记下的书号；书架入口为空串。换书后旧结果不能再挂上来 */
    bookId: '',
    /** 是否已经真正跑过一轮（区分「没按回车」与「跑完 0 条」） */
    ran: false,
    running: false,
    hits: [] as SemanticHit[],
    /** 不能搜的原因（没建画像 / 没激活 / 嵌入服务挂了）；null = 正常 */
    problem: null as string | null,
    /** 参与检索的书本数 */
    books: 0,
    /**
     * 结果到达时只替换命中列表，不整页重绘。
     * 书架整页与阅读页浮层各自注册自己的，跟 `body.listeners` 同一套路。
     */
    listeners: new Set<() => void>(),
  },
  /** 书摘卡上次用的版式（关闭弹层后仍记得，下次打开还是这一版） */
  cardTpl: 'classic' as string,
  /** 正在跑的 AI 请求（「取消请求」按钮用）；空表示没有在请求 */
  aiAbort: null as AbortController | null,
  /**
   * 拖出来的 AI 卡位置（2026-11-16）。
   *
   * 视口坐标 + 拖下去那一刻的宽度；高度不锁（内容多少自己撑，超出就滚）。
   * 只活在「这一次打开」里，关掉就清。**不能放进 state**：`overlayKey`
   * 带着锚点，坐标一进状态，每移动一次就整棵 DOM 重画，输入框的焦点与
   * 打了一半的话全跟着没。
   */
  aiFloatPos: null as { left: number; top: number; width: number } | null,
  /**
   * 侧栏问答当前归属的书（C4）。
   *
   * 提问要跑好几步（读画像 → 检索 → 等模型），中途用户完全可能换一本书。
   * 结果回来时先对一下这个标记：不是同一本就直接丢——把 A 书的答案写进
   * B 书的侧栏，比慢一点糟得多。
   */
  aiBookId: '',
  /**
   * 侧栏「问这本书」在途的请求。
   *
   * 与 `aiAbort` 分开：那张划词卡片和侧栏问答可能同时存在，共用一个
   * controller 会让「关掉卡片」顺手掐掉侧栏正在跑的提问（花的是另一笔钱）。
   */
  askAbort: null as AbortController | null,
  /**
   * 正在搬运的目录种类（C2）。
   *
   * 迁移要写一批文件，跑起来按秒算。弹层会在开跑前先收掉，但动作本身
   * 还能被别的入口派发（命令、脚本、连点）；有它在，第二次直接提示而不是
   * 把同一批文件搬两遍。
   */
  migrating: '' as '' | 'export' | 'import' | 'data',
  /**
   * 侧栏 AI 页签的问答记录。
   *
   * **只有侧栏那条路写这里**（全书问答）。工具栏划词问的是另一件事——
   * 一小段、不要书的依据、花的是另一次钱——它记在 shell/ai-card 那本册子里。
   * 以前两边共用一份，侧栏会凭空多出一条没有提问的答案。
   */
  aiLog: [] as AiLogItem[],
  /**
   * 正在等 AI 跑到哪一步（2026-11-16）。
   *
   * 侧栏以前在这段时间是一片空白：发出问题后界面只剩用户那句，检索加生成
   * 最慢二十几秒，看起来像没点动。`evidence` = 检索依据，`model` = 生成回答。
   */
  aiStage: '' as '' | 'evidence' | 'model',
  /** 侧栏当前这条对话的会话 id（落盘记录里的 id）；空 = 还没开始新一轮 */
  aiChatId: '',
  /** 侧栏对话现在属于哪本书：换书要换对话，同书切页签不能重读 */
  aiChatBook: '',
  /** 会话历史面板开着没有 */
  aiHistOpen: false,
  /**
   * 等用户确认「会把什么发给 AI」的那一次提问。
   *
   * 说明弹窗是状态驱动的（没有 await 的对话框），用户点「知道了」之后要
   * 原样重发这条提问——不存下来就等于让他白打一遍字。
   */
  ackPending: null as { q: string } | null,
  /**
   * 侧栏 AI 输入框里正在打的字。
   *
   * 侧栏是整页重建（setHtml），输入框的值不存在任何地方的画，重绘一次
   * 就丢一次。「没建索引 → 提示完让你去建」这条路上刚好要重绘一次，
   * 不存草稿等于让用户白打一遍。
   */
  aiDraft: '',
  /**
   * 输入条里还没发出去的上下文（A 版：划线 / 正文 / 截图 / 笔记）。
   *
   * 侧栏是整页重建，chip 与正文一样必须存在内存里；发出去之后清空。
   * 与 aiLog 分开：这些是「这一问的附件」，不是对话记录。
   */
  aiCtx: [] as AiContextItem[],
  /** 笔记选择器开着没有（点「笔记」展开；重绘后要还开着） */
  aiNoteOpen: false,
  /** 笔记选择器里的搜索词：重绘不该把用户刚打的字清掉 */
  aiNoteKw: '',
  /** 浮层里勾选的路径：点「插入对话」才真正附上，关掉浮层就作废 */
  aiNotePicked: [] as string[],
  /** 打开浮层时从全库取一次的清单（关掉就丢，下次重取） */
  aiNoteAll: [] as Array<{ title: string; path: string; desc: string }>,
  /** 画像方案：记住上次选的（两种方案差别很大，用户通常固定用同一种） */
  portraitPlan: 'vector' as PortraitPlan,
  /**
   * 侧栏 AI 页签：用户点了「建立索引」，正在选建法。
   *
   * 这一步以前是弹窗，现在就地展开——所以「展没展开」得有个地方记：
   * 选完方案开始跑、或者点取消，都要把它收回去。
   */
  aiIndexOpen: false,
  /** 待确认清理的无主画像（书号，给人看的清单在弹层里） */
  ptOrphans: [] as string[],
  /** 当前划词 */
  sel: null as SelectionPayload | null,
  /**
   * 「引用」页签只看当前页。
   *
   * 一次会话里记住：边读边看引用的人会连着翻好几页，每翻一页都要
   * 重新点一次开关就是折磨。不落盘——下次开书默认还是看全书的引用。
   */
  citesOnlyPage: false,
  /**
   * 手机上「选中即划」刚落下的那条标注 id。
   *
   * 有它，划词条里的色点就是「改这条的颜色」而不是「再划一条」，
   * 点想法/书摘也复用同一条——否则一次划词能在书里叠三四条线。
   */
  selMarkId: '',
  /** 朗读开关（真实 TTS 由阅读视图实现，这里只是界面态） */
  tts: false,
  /** 词典 / 翻译的查询词 */
  dictWord: '',
  /**
   * 设置页里「数据目录」输入框的草稿。
   * 不直接落盘——换目录要迁移整份数据，必须先弹二次确认；
   * 边打字边改指针会让人输到一半就发现书库空了。
   */
  dataDirDraft: '',
  /**
   * 侧栏目录里被折叠起来的父章节 href。
   *
   * 按 href 记而不是 label：目录里的标题会重名（每个部分下都有「-1-」），
   * 用 label 折叠一个会连带折掉同名的那几支。不落盘——重新打开书时
   * 回到「全部展开」，用户不必记着自己上次折了哪一支。
   */
  tocCollapsed: new Set<string>(),
};

export function pushAi(
  me: boolean,
  tag: string,
  text: string,
  sources?: AiSource[],
  ctx?: AiContextItem[],
  warn?: string,
): void {
  RT.aiLog.push({
    me,
    tag,
    text,
    sources: sources?.length ? sources : undefined,
    ctx: me && ctx?.length ? ctx : undefined,
    warn: !me && warn ? warn : undefined,
  });
  // 只留最近 20 条：侧栏气泡不是聊天记录，不需要无限长
  if (RT.aiLog.length > 20) RT.aiLog = RT.aiLog.slice(-20);
}

export function resetAi(): void {
  RT.aiLog = [];
}

/* ─────────── 标注变更广播 ───────────
 *
 * 书页上的划线是引擎按 CFI 画的，壳层重绘（书架、侧栏）碰不到它。
 * 以前改色 / 写想法 / 删划线之后，书页要关掉重开才更新——因为没人
 * 通知阅读视图「数据变了」。这里放一个极小的订阅：阅读视图在开书时
 * 挂上，改标注的每个动作广播一次，视图就地重画当前章节。
 */
const noteListeners = new Set<() => void>();

export function onNotesChanged(fn: () => void): () => void {
  noteListeners.add(fn);
  return () => noteListeners.delete(fn);
}

export function emitNotesChanged(): void {
  for (const fn of [...noteListeners]) {
    try {
      fn();
    } catch {
      /* 单个订阅者出错不连累其余 */
    }
  }
}
