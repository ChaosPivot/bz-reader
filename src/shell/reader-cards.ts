/**
 * S10 定稿的五张阅读浮卡（纯函数，node 里可直接测）。
 *
 * 共同约定：
 *   · 都没有标题头、没有关闭按钮——点正文或按 Esc 收起；
 *   · 都不遮正文（是浮卡不是弹窗），卡片朝上长、叠在划词胶囊之上；
 *   · 只留真正要做的事，不重复选中的原文以外的元信息。
 *
 * 原型：`D:/Obsidian/.scratch-footnote/ui/showcase-read.html`（不进仓库）。
 * 尺寸与圆角按原型 1× 稿：脚注 470/12、书摘 480/12、AI 430/14、
 * 想法 470/12、确认条 470/10、划线气泡 430/10。
 */

import { t, type MsgKey } from '../i18n';
import {
  aiFloatMessages,
  type AiBubble,
  type AiFloatState,
  type AiFloatTask,
} from './ai-menu';
import { esc } from './render/html';
import { ideaTextHtml } from './render/idea-inline';
import { SEND_ICON } from './idea-sheet';
import { isMobileEnv } from '../core/mobile';
import { floatBoxStyle, type FloatBox } from './float-drag';

/**
 * 图钉（lucide `pin`，路径照抄）。
 *
 * 不用 host 的 setIcon：这颗按钮要按「定住 / 没定住」换长相，
 * 走 setIcon 就得在每次重画后再去改一次，直接写进模板更稳。
 */
const PIN_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>`;

/** 追问锁定行的小锁图标（lucide lock，路径照抄） */
const LOCK_ICON = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;

/** 浮框顶栏那枚类型标签：解释 / 翻译 / 总结 / 追问 */
const KIND_KEYS = {
  explain: 'ai.mode.explain',
  translate: 'ai.mode.translate',
  summarize: 'ai.menu.summarize',
  follow: 'ai.mode.follow',
} as const satisfies Record<AiFloatTask, MsgKey>;

/**
 * ① 脚注：左侧一枚「注」小印，其余全是注文。
 *
 * 不要标题「脚注」、也不要「跳到原文 / 关闭」：注就是正文的一句旁白，
 * 抬头和按钮把它变成了一份需要处理的文件。跨章脚注的回程入口在正文里。
 */
export function footnoteCardHtml(text: string): string {
  return `<div class="bzs-fncard"><div class="tx">${esc(text)}</div></div>`;
}

export interface AiCardInput extends AiFloatState {
  /** 地址、模型、密钥是否都配好了 */
  ready: boolean;
  /** 划选的原文：压成两行，浮框里也能确认问的是哪一句 */
  quote?: string;
  /** 书名与章节：顶栏那行「围城 · 第三章」 */
  bookTitle?: string;
  chapter?: string;
  /** 首条消息的时刻（HH:mm）；没有消息就不画 */
  at?: string;
  /** 归档时刻（HH:mm）；有值 = 底栏变「已归档」 */
  archivedAt?: string;
  /** 追问输入框里还没发出去的字：重画 / 关掉再开要原样回来 */
  draft?: string;
  /**
   * 追问是否已锁定（2026-11-23）：解释 / 翻译 / 摘要下放基础版后，浮框底部
   * 仍可接着追问，但追问是高级版。锁定时整条输入行换成「解锁」按钮——
   * 点它直接弹对比表并高亮 aiAsk，不摆一个能打字却发不出去的空壳。
   */
  followLocked?: boolean;
  /**
   * 定住了没有（2026-11-16）。
   *
   * 定住 = 头栏可以拖着走，点书页正文不关（那一下是继续读）。
   * 点界面其它地方照关，× 更是随时能关。
   * 手机上那颗图钉不出现：那边是带遮罩的整屏弹层，没有「挪开」的意义。
   */
  pinned?: boolean;
  /**
   * 拖到哪儿了（2026-11-16）。
   *
   * 有值就是「被拖出来的那张卡」：位置直接写进内联样式，卡片第一次画
   * 出来就落在这一处，不再事后挪（见 `float-drag.ts` 的 `floatBoxStyle`）。
   */
  pos?: FloatBox | null;
}

/**
 * 消息区：气泡 + 一个居中的时间戳。
 *
 * 单独导出是给「请求回来」那一路用的：不整框重画（输入框在浮框里，换掉
 * 会丢焦点），只把这一块 innerHTML 换掉。
 *
 * 我方铜色实底、右上角 3px；AI 浅灰底、左上角 3px —— 圆角在 CSS。
 * AI 的正文打 `data-ai-md`，注入后由 renderAiMarkdown 统一渲染。
 */
/** 来源行：能点开的开笔记 / 落回书里，点不开的只当说明（与侧栏同一套 act） */
function floatSourcesHtml(sources: readonly { title: string; path?: string; bookId?: string; note?: string; text?: string }[]): string {
  if (!sources.length) return '';
  const items = sources
    .map((s) => {
      const label = esc(s.title);
      const tip = esc(s.note || s.path || s.title);
      if (s.path) {
        return `<button type="button" class="bzs-aisrc-i" data-act="opensrc" data-path="${esc(s.path)}"><span class="bzs-sr-only">${tip}</span>${label}</button>`;
      }
      if (s.bookId) {
        return `<button type="button" class="bzs-aisrc-i" data-act="opensrcbook" data-book="${esc(s.bookId)}" data-chapter="${esc(s.title)}" data-text="${esc(s.text ?? '')}"><span class="bzs-sr-only">${tip}</span>${label}</button>`;
      }
      return `<span class="bzs-aisrc-i"><span class="bzs-sr-only">${tip}</span>${label}</span>`;
    })
    .join('');
  return `<div class="bzs-aisrc"><span class="lbl">${esc(t('side.ai.sources'))}</span>${items}</div>`;
}

export function aiMessagesHtml(input: AiFloatState & { at?: string }): string {
  const msgs = aiFloatMessages(input);
  if (!msgs.length) {
    return `<div class="bzs-af-empty">${esc(t('ai.float.empty'))}</div>`;
  }
  const bubble = (m: AiBubble): string => {
    const cls = m.role === 'me' ? 'bzs-pm is-me' : 'bzs-pm is-ai';
    if (m.pending) {
      return `<div class="${cls}"><div class="tx"><span class="bzs-typing"><i></i><i></i><i></i></span></div></div>`;
    }
    const bad = m.error ? ' is-bad' : '';
    const md = m.role === 'ai' && !m.error ? ' data-ai-md' : '';
    /* 来源挂在气泡里、跟着答案走：首问那份在正文气泡，追问那份在对应轮次 */
    const src = m.role === 'ai' && !m.error ? floatSourcesHtml(m.sources ?? []) : '';
    /* 删单轮：挂在每一轮追问的 AI 气泡上（含失败轮次——发错了同样要能删），
       首问不带 turn 下标，所以不会被误挂上。 */
    const drop =
      m.role === 'ai' && m.turn !== undefined
        ? `<button type="button" class="bzs-af-turbdrop" data-act="afdrop" data-i="${m.turn}"><span class="bzs-sr-only">${esc(t('ai.float.dropTurn'))}</span>${esc(t('ai.float.dropTurn'))}</button>`
        : '';
    return `<div class="${cls}${bad}"><div class="tx"${md}>${esc(m.text)}</div>${src}${drop}</div>`;
  };
  const time = input.at ? `<div class="bzs-af-time">${esc(input.at)}</div>` : '';
  return `${time}${msgs.map(bubble).join('')}`;
}

/**
 * ③ AI：工具条上方的锚定浮框（430×420），微信式对话。
 *
 * 结构照原型第 2 稿：
 *   顶栏（类型标签 + 书名章节 + ×，38px）
 *   引文（两行封顶，`--surface-2` 底）
 *   消息区（可滚，气泡 + 时间戳）
 *   输入行（textarea 34 起 + 32px 圆钮）
 *   底栏（复制 / 归档 / 未归档或已归档 HH:mm）
 *
 * 三档页签已经撤掉：选哪一档在工具条上方的菜单里一次点定，浮框里只剩
 * 这一场对话。底栏也不再是「存为笔记」——这段对话的去处是阅读笔记。
 */
export function aiCardHtml(input: AiCardInput): string {
  const mode = input.mode ?? 'explain';
  const meta = [input.bookTitle, input.chapter].filter(Boolean).join(' · ');
  /* 没配 AI（2026-12-05）：不再只丢一句「去设置里填」——输入框不见了、卡片
     空着，用户以为坏了。这里换成正中间一句短提示 + 一颗能点的出口，
     点了由 actions 收起卡片并落到设置页的 AI 组。 */
  const body = input.ready
    ? aiMessagesHtml(input)
    : `<div class="bzs-af-empty bzs-af-setup">
        <p class="bzs-af-setup-lead">${esc(t('ai.card.needSetup'))}</p>
        <button type="button" class="bzs-btn pri" data-act="aisetup">${esc(t('ai.card.setupGo'))}</button>
      </div>`;
  const quote = input.quote
    ? `<div class="bzs-af-quote">${esc(input.quote)}</div>`
    : '';
  /* 没配服务不摆输入行：点了也只会得到一句「还没配置」。
     2026-11-23：追问是高级版，锁定时整条换成「解锁」按钮——点它弹对比表
     并高亮 aiAsk；不摆一个能打字却发不出去的输入框。 */
  const askrow = input.ready
    ? input.followLocked
      ? `<button type="button" class="bzs-af-ask bzs-af-locked" data-act="unlock" data-mode="aiAsk">
          <span class="bzs-af-lockico" aria-hidden="true">${LOCK_ICON}</span>
          <span class="bzs-af-locktx">${esc(t('ai.follow.locked'))}<span class="bzs-af-locktx-extra">${esc(
            t('ai.follow.locked.extra'),
          )}</span></span>
          <span class="bzs-af-lockgo">${esc(t('settings.lic.compare'))}</span>
        </button>`
      : `<div class="bzs-af-ask">
      <textarea rows="1" data-role="aifollow" placeholder="${esc(t('ai.float.reply'))}"></textarea>
      <button type="button" class="bzs-af-send" data-act="aifollow" disabled><span class="bzs-sr-only">${esc(
        t('ai.float.send'),
      )}</span><span class="bzs-sr-only">${esc(t('ai.float.send'))}</span>${SEND_ICON}</button>
    </div>`
    : '';
  const archivedAt = input.archivedAt ?? '';
  const archived = !!archivedAt;
  const pinned = !!input.pinned;
  /* 拖出来的卡片：位置一次性写进模板，画出来就在最终坐标（见 floatBoxStyle） */
  const cls = `bzs-aifloat${pinned ? ' is-pinned' : ''}${input.pos ? ` is-floating${pinned ? ' is-kept' : ''}` : ''}`;
  const style = input.pos ? ` style="${floatBoxStyle(input.pos, pinned)}"` : '';
  /* 手机上不给图钉：那边是带遮罩的整屏弹层，拖动与「不关」都没有意义 */
  const pin = isMobileEnv()
    ? ''
    : `<button type="button" class="bzs-af-pin${pinned ? ' is-on' : ''}" data-act="aipin" aria-pressed="${
        pinned ? 'true' : 'false'
      }"><span class="bzs-sr-only">${esc(t(pinned ? 'ai.float.pinned' : 'ai.float.pin'))}</span>${PIN_ICON}</button>`;
  /* 没配服务时底栏的全是空动作：没有对话可复制 / 归档 / 清，留着只会让
     人多点一下再疑惑一次。整条收掉，窗口只剩提示与出口（2026-12-05）。 */
  const foot = input.ready
    ? `<div class="bzs-af-foot">
      <button type="button" class="bzs-af-btn" data-act="aifloatclear"><span class="bzs-sr-only">${esc(
        t('ai.float.clear'),
      )}</span><span class="bzs-tbi" data-icon="trash"></span></button>
      <button type="button" class="bzs-af-btn" data-act="aicopy"><span class="bzs-sr-only">${esc(
        t('ai.card.copy'),
      )}</span><span class="bzs-tbi" data-icon="copy"></span></button>
      <button type="button" class="bzs-af-btn" data-act="aifloatarchive"${
        archived ? ' disabled' : ''
      }><span class="bzs-sr-only">${esc(t(archived ? 'ai.float.archived' : 'ai.float.archive'))}</span><span class="bzs-tbi" data-icon="archive"></span></button>
      <span class="sp"></span>
      <span class="bzs-af-state" data-role="aistate">${esc(
        archived ? t('ai.float.archivedAt', { time: archivedAt }) : t('ai.float.unarchived'),
      )}</span>
    </div>`
    : '';
  return `<div class="${cls}"${style}>
    <div class="bzs-af-head">
      <span class="bzs-af-kind">${esc(t(KIND_KEYS[mode]))}</span>
      <span class="bzs-af-meta">${esc(meta)}</span>
      ${pin}
      <button type="button" class="bzs-af-x" data-act="close"><span class="bzs-sr-only">${esc(
        t('common.close'),
      )}</span>×</button>
    </div>
    ${quote}
    <div class="bzs-af-msgs" data-role="aimsgs">${body}</div>
    ${askrow}
    ${foot}
  </div>`;
}

/**
 * ④ 想法的二次确认：写了一半按 Esc / 点外面时才出现。
 *
 * 「丢弃」是危险动作，放右边且不描边强调；「继续写」用灰字，
 * 和卡片里唯一的主按钮（发送）拉开层级——这一条永远不该是主路径。
 */
export function ideaConfirmHtml(): string {
  return `<div class="bzs-idea-confirm">
    <span class="tx">还有没保存的内容，要丢弃吗？</span><span class="sp"></span>
    <button class="ghost" data-act="ideakeep">继续写</button>
    <button data-act="ideadiscard">丢弃</button>
  </div>`;
}

/**
 * ⑤ 点中已有划线时先出的想法气泡。
 *
 * 只显示想法本身：原文就在屏幕上那段高亮里，再抄一遍是纯噪音。
 * 气泡在上、换色胶囊在下（见 text-toolbar.ts）。
 *
 * 知识盒**不进这张气泡**（2026-12-01 作者定）：存过名词 / 段落的那条划线，
 * 查看入口只在文字工具条与侧栏划线列表；气泡里放一行「查看名词」会让人
 * 以为名词被写进了想法。想法为空时这张卡根本不画（调用方按 comment 判断）。
 *
 * 2026-11-09 起版式照脚注卡走：左侧一枚「想」字小印（CSS 的 ::before，
 * 与「注」同一套），正文单独一块可滚区。500 / 1000 字的想法只在气泡里
 * 露一截，底部给「展开全文」——整篇读进 overlayIdeaAll 的只读弹窗。
 */

/**
 * 气泡里最多露出来的字数。
 *
 * 超过这个数就多一枚「展开全文」。它是「要不要给出口」的判据，不是截断：
 * 正文仍然整段在 DOM 里，只是外层限高、可滚。200 字是两端都接近
 * 「要滚了」的位置（桌面约 11 行、手机约 9 行）。
 */
export const IDEA_BUBBLE_MAX_CHARS = 200;

export function ideaNeedsExpand(comment: string): boolean {
  return comment.trim().length > IDEA_BUBBLE_MAX_CHARS;
}

export interface MarkBubbleOpts {
  /** 这条标注的 id / 书 id：长想法点「展开全文」时要用 */
  markId?: string;
  bookId?: string;
}

/**
 * 想法气泡：**只放用户自己写的那段字**（2026-12-01）。
 *
 * 知识盒的「查看名词 / 查看段落」曾经塞在这张气泡的最下面；气泡带「想」印章，
 * 用户看到就以为「存名词把内容写进了想法」。现在它是气泡外面独立的一行，
 * 由 overlay 的 hltools 那一列摆位——想法和知识盒彻底分开。
 */
export function markBubbleHtml(comment: string, opts: MarkBubbleOpts = {}): string {
  /* 标签跟正文一起排（2026-12-09）：气泡里写过的 `#标签` 同样长成行内小标签，
     不是硬拆一排胶囊。没有标签时这里就是原来的纯文本。 */
  const idea = ideaTextHtml(comment);
  /* 没有想法就没有这张卡：调用方已经按 comment 判断过，这里再守一道，
     免得有人直接调它拿到一张只有「想」印章的空壳。 */
  if (!comment.trim()) return '';
  /* 没有 markId 就不给出口：按钮点下去不知道该开哪一条 */
  const long = ideaNeedsExpand(comment) && !!opts.markId;
  const body = `<div class="scroll"><div class="tx">${idea}</div></div>`;
  const foot = long
    ? `<div class="foot"><button type="button" class="bzs-idea-more" data-act="ideaexpand" data-id="${esc(
        opts.markId ?? '',
      )}" data-book="${esc(opts.bookId ?? '')}">${esc(t('idea.expand'))}</button></div>`
    : '';
  return `<div class="bzs-mark-bubble${long ? ' is-long' : ''}">${body}${foot}</div>`;
}

/**
 * 只读全文：一张能滚的完整想法（「展开全文」弹窗的正文）。
 *
 * 气泡里的高度是有限的；要通读、要抄，得有一块不打折的地方。
 * 保留换行——想法里的分行是用户自己排的。
 */
export function ideaFullHtml(comment: string): string {
  return `<div class="bzs-idea-full">${ideaTextHtml(comment)}</div>`;
}

export interface BookmarkDeleteInput {
  id: string;
  bookId: string;
  /** 书签名（用户自己写的或章节名兜底） */
  label: string;
  /** 目录名，可能为空 */
  chapter?: string;
  bookTitle?: string;
}

/**
 * ⑥ 删除书签的确认卡。
 *
 * 和删除划线同一套：把要删的东西摊开写清楚，而不是「再点一次」。
 * 划线那版的正文是原文摘录；书签没有原文，能拿出来的是
 * 「书名 · 目录名」和它自己的名字。
 */
export function bookmarkDeleteHtml(input: BookmarkDeleteInput): { body: string; foot: string } {
  const where = [input.bookTitle, input.chapter].filter((s) => !!s && s.trim()).join(' · ');
  const body = `<div class="bzs-qcard"><div class="q">${esc(input.label)}</div>
      ${where ? `<div class="loc">${esc(where)}</div>` : ''}</div>
    <div class="bzs-mini" style="margin-top:12px;line-height:1.9">这枚书签会删掉，不能撤销。划线与想法不受影响。</div>`;
  const foot = `<span class="sp"></span><button class="bzs-btn" data-act="close">取消</button>
     <button class="bzs-btn danger" data-act="delbmkdo" data-id="${esc(input.id)}" data-book="${esc(
       input.bookId,
     )}">删除</button>`;
  return { body, foot };
}

export interface MarkDeleteBarInput {
  id: string;
  bookId: string;
  /** 这条划线是否带着想法：有才提「想法会一起删掉」 */
  hasIdea?: boolean;
}

/**
 * ⑦ 删除划线的确认条（桌面工具条）。
 *
 * 一行字 + 两颗按钮，不是一张卡：它贴在工具条上方，和想法 / 书摘同一列，
 * 高度一多就把工具条挤走。删除不可撤销，所以不提供「不再提示」。
 */
export function markDeleteBarHtml(input: MarkDeleteBarInput): string {
  const tx = input.hasIdea ? '删除这条划线？想法会一起删掉。' : '删除这条划线？';
  return `<div class="bzs-del-bar">
    <span class="tx">${tx}</span><span class="sp"></span>
    <button class="ghost" data-act="close">取消</button>
    <button class="danger" data-act="delmarkdo" data-id="${esc(input.id)}" data-book="${esc(input.bookId)}">删除</button>
  </div>`;
}
