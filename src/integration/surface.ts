/* ============================================================
 * bz-reader · BSP v1 状态卡（src/integration/surface.ts）
 *
 * 读书的时候，岛应该知道：哪本书、第几章、读了多久、今天够不够。
 * 这个模块只做「推送」：把 ReaderView 给的一份快照收口成一张卡，
 * 发到 bz home 的 window['bz-home:surface']。动作从岛上回来时，
 * 再落回当前阅读视图的 surfaceAct()。
 *
 * 协议是冻结的：这里用的字段与 docs/bsp-v1.md 完全一致；
 * bz home 不在（没装 / 没开）时整段安静退出，绝不影响阅读。
 * ============================================================ */

import type { App } from 'obsidian';
import { onLocaleChange, t } from '../i18n';
import { VIEW_TYPE_READER } from '../view/reader-view';
import type { ReaderStore } from '../data/store';
import type { IslandPrefs } from '../data/settings';

const HOST_KEY = 'bz-home:surface';
const HOST_EVENT = 'bz-surface:host';
const PROVIDER_EVENT = 'bz-surface:provider';
const REVOKED_EVENT = 'bz-surface:revoked';
const PROVIDER_ID = 'bz-reader';
const PUSH_GAP_MS = 2_000;
const HEARTBEAT_MS = 20_000;
/** 连续阅读多久提醒起身（分钟） */
const REST_MINUTES = 45;

type CardStatus = 'live' | 'due' | 'done' | 'ambient';
type SettingsValue = boolean | string;

/**
 * 上岛设置：宿主只负责渲染，schema 与文案都归 reader。
 * 这里只声明**真的会生效**的项，关掉后卡上确实少东西。
 *
 * 每次握手现取文案（不是模块加载时冻结）：宿主按 reader 当前界面语言
 * 渲染这份 schema，切了语言重新握手就能跟着变。
 */
function islandSettings(): unknown {
  return {
    groups: [
      {
        id: 'moments',
        label: t('island.group.moments'),
        items: [
          { id: 'open', kind: 'switch', label: t('island.item.open.label'), sub: t('island.item.open.sub'), default: true },
          { id: 'resume', kind: 'switch', label: t('island.item.resume.label'), sub: t('island.item.resume.sub'), default: true },
        ],
      },
      {
        id: 'content',
        label: t('island.group.content'),
        items: [
          { id: 'title', kind: 'switch', label: t('island.item.title.label'), sub: t('island.item.title.sub'), default: true },
          { id: 'chapter', kind: 'switch', label: t('island.item.chapter.label'), sub: t('island.item.chapter.sub'), default: true },
          { id: 'progress', kind: 'switch', label: t('island.item.progress.label'), sub: t('island.item.progress.sub'), default: true },
          { id: 'today', kind: 'switch', label: t('island.item.today.label'), sub: t('island.item.today.sub'), default: true },
          { id: 'stats', kind: 'switch', label: t('island.item.stats.label'), sub: t('island.item.stats.sub'), default: false },
        ],
      },
      {
        id: 'actions',
        label: t('island.group.actions'),
        items: [
          { id: 'pause', kind: 'switch', label: t('island.item.pause.label'), sub: t('island.item.pause.sub'), default: true },
          { id: 'bookmark', kind: 'switch', label: t('island.item.bookmark.label'), sub: t('island.item.bookmark.sub'), default: true },
          { id: 'focus', kind: 'switch', label: t('island.item.focus.label'), sub: t('island.item.focus.sub'), default: false },
        ],
      },
      {
        id: 'looks',
        label: t('island.group.looks'),
        items: [
          { id: 'privacy', kind: 'switch', label: t('island.item.privacy.label'), sub: t('island.item.privacy.sub'), default: true },
        ],
      },
      {
        id: 'cards',
        label: t('island.group.cards'),
        items: [
          { id: 'todayCard', kind: 'switch', label: t('island.item.todayCard.label'), sub: t('island.item.todayCard.sub'), default: true },
          { id: 'cover', kind: 'switch', label: t('island.item.cover.label'), sub: t('island.item.cover.sub'), default: true },
          { id: 'books', kind: 'switch', label: t('island.item.books.label'), sub: t('island.item.books.sub'), default: true },
          { id: 'quote', kind: 'switch', label: t('island.item.quote.label'), sub: t('island.item.quote.sub'), default: true },
        ],
      },
      {
        id: 'live',
        label: t('island.group.live'),
        items: [
          { id: 'voice', kind: 'switch', label: t('island.item.voice.label'), sub: t('island.item.voice.sub'), default: true },
          { id: 'task', kind: 'switch', label: t('island.item.task.label'), sub: t('island.item.task.sub'), default: true },
          { id: 'ocr', kind: 'switch', label: t('island.item.ocr.label'), sub: t('island.item.ocr.sub'), default: true },
          { id: 'selection', kind: 'switch', label: t('island.item.selection.label'), sub: t('island.item.selection.sub'), default: true },
          { id: 'rest', kind: 'switch', label: t('island.item.rest.label'), sub: t('island.item.rest.sub'), default: false },
          { id: 'tonight', kind: 'switch', label: t('island.item.tonight.label'), sub: t('island.item.tonight.sub'), default: true },
        ],
      },
    ],
  };
}

/** BSP 的值 key（`group.item`）→ reader 自己的字段 */
const ISLAND_ITEM_FIELD: Record<string, keyof IslandPrefs> = {
  'moments.open': 'open',
  'moments.resume': 'resume',
  'content.title': 'title',
  'content.chapter': 'chapterName',
  'content.progress': 'progress',
  'content.today': 'today',
  'content.stats': 'stats',
  'actions.pause': 'pause',
  'actions.bookmark': 'bookmark',
  'actions.focus': 'focus',
  'looks.privacy': 'privacy',
  'cards.todayCard': 'todayCard',
  'cards.cover': 'cover',
  'cards.books': 'books',
  'cards.quote': 'quote',
  'live.voice': 'voice',
  'live.task': 'task',
  'live.ocr': 'ocr',
  'live.selection': 'selection',
  'live.rest': 'rest',
  'live.tonight': 'tonight',
};

/** 宿主回调设置时的入口；写盘与重发卡由插件负责 */
export interface IslandPrefsBridge {
  read: () => IslandPrefs;
  write: (patch: Partial<IslandPrefs>) => void;
}

interface Action {
  id: string;
  label: string;
  icon?: string;
  style?: 'primary' | 'plain' | 'danger';
}

type Block =
  | { type: 'title'; text: string; sub?: string }
  | { type: 'progress'; value: number; label?: string }
  | { type: 'timer'; mode: 'up' | 'down'; since?: number; seconds?: number; running?: boolean; label?: string }
  | { type: 'rows'; items: Array<{ k: string; v: string; mono?: boolean; meta?: string; cover?: string }> }
  | { type: 'badge'; text: string; tone?: 'ok' | 'warn' | 'info' }
  | { type: 'text'; text: string; dim?: boolean }
  | { type: 'series'; values: number[]; label?: string; caption?: string }
  | { type: 'image'; url: string; text?: string; alt?: string; ratio?: number; fit?: 'cover' | 'contain' };

interface Card {
  key: string;
  status: CardStatus;
  importance?: number;
  since: number;
  ttl?: number;
  sticky?: boolean;
  accent?: string;
  privacy?: boolean;
  layout?: 'reader' | 'focus' | 'metric' | 'brief' | 'list' | 'form'
    | 'voice' | 'pulse' | 'alert' | 'agenda' | 'rail' | 'queue' | 'capture' | 'review';
  surfaces?: string[];
  blocks: Block[];
  actions?: Action[];
  compact?: {
    title?: string;
    sub?: string;
    tail?: 'pct' | 'ring' | 'bar' | 'dots' | 'check' | 'arrow' | 'alert';
    value?: string;
  };
}

interface HostApi {
  v: number;
  hello(provider: {
    id: string; name: string; version: string; homepage?: string;
    scopes: string[]; icon?: string; accent?: string;
    sub?: string;
    settings?: unknown;
    settingsValues?: Record<string, SettingsValue>;
  }, handlers?: {
    act?: (action: string, payload?: unknown) => { ok: boolean; message?: string } | Promise<{ ok: boolean; message?: string }>;
    config?: (key: string, value: SettingsValue) => { ok: boolean; message?: string } | Promise<{ ok: boolean; message?: string }>;
  }): { ok: boolean; caps?: unknown; message?: string };
  post(message: unknown): void;
  leave(providerId: string, reason?: string): void;
}

export interface ReaderSurfaceState {
  bookId: string;
  title: string;
  author: string;
  chapterTitle: string;
  percent: number;
  /** 本次会话已读秒数 */
  seconds: number;
  /** 本次会话起点（毫秒戳）；岛自己每秒走，不用心跳 */
  startedAt: number;
  running: boolean;
  speaking: boolean;
  todayMinutes: number;
  goalMinutes: number;
  streak: number;
  /** 书封：vault 相对路径；PDF 取当前页缩略图（coverPath 为空时用 pageImage） */
  coverPath?: string;
  pageImage?: string;
  pageLabel?: string;
  /** 最近 7 天分钟数（今天在最后） */
  weekMinutes?: number[];
  todayDone?: boolean;
  leftMinutes?: number;
  monthDays?: number;
  bookmarkCount?: number;
  highlightCount?: number;
  /** 听书进度：第几段 / 共几段 */
  ttsIndex?: number;
  ttsTotal?: number;
  ttsTask?: { kind: string; stage: string; done: number; total: number; chapter?: number; chapters?: number; reason?: string } | null;
  ocr?: { done: number; total: number } | null;
  /** 最近一条高亮（金句卡） */
  lastQuote?: { text: string; chapter?: string; at?: number } | null;
  /** 已读到末尾（读完一本） */
  ended?: boolean;
}

interface StoredState extends ReaderSurfaceState {
  updatedAt: number;
}

/** 阅读视图上岛的最小接口：client 不 import 整个 ReaderView，避免循环依赖 */
interface SurfaceView {
  surfaceAct?: (action: string) => boolean;
  surfaceState?: () => ReaderSurfaceState | null;
}

export class ReaderSurface {
  private app: App;
  private store: ReaderStore;
  private version: string;
  private prefs: IslandPrefsBridge;
  private host: HostApi | null = null;
  private states = new Map<string, StoredState>();
  private seq = 0;
  private timer = 0;
  private lastPushAt = 0;
  private lastCardKey = '';
  private lastRunKey = '';
  private ambientPosted = false;
  private lastHadState = false;
  private finishedFor = '';
  private selectionText = '';
  private selectionChapter = '';
  private restPosted = false;
  private listening = false;
  private helloedHost: HostApi | null = null;
  private disposed = false;
  private boundHost: ((e: Event) => void) | null = null;
  private boundProvider: ((e: Event) => void) | null = null;
  private boundRevoked: ((e: Event) => void) | null = null;
  /** 用户撤销授权：停心跳，等宿主重新广播 provider 再恢复 */
  private revoked = false;
  /** 语言变化订阅：切语言要把 schema 文案重新声明一遍 */
  private offLocale: (() => void) | null = null;

  constructor(app: App, store: ReaderStore, version: string, prefs: IslandPrefsBridge) {
    this.app = app;
    this.store = store;
    this.version = version;
    this.prefs = prefs;
  }

  start(): void {
    this.connect();
    /* 界面语言变了：schema 文案要按新语言重新声明，卡上的文案也跟着重发 */
    this.offLocale = onLocaleChange(() => this.refreshSchema());
    /* 心跳只续租：卡里的计时器是 since + host 自己走，20 秒一次足够 */
    this.startHeartbeat();
    /* 开 Obsidian 就先把「继续读」挂上去：岛不用等用户开书才有内容 */
    window.setTimeout(() => this.flush(true), 1200);
  }

  /** 让宿主按当前语言重收一份 schema；没连上就等下次握手 */
  private refreshSchema(): void {
    if (this.disposed || !this.host) return;
    this.helloedHost = null;
    this.hello();
  }

  private startHeartbeat(): void {
    if (this.timer || this.disposed) return;
    this.timer = window.setInterval(() => this.flush(true), HEARTBEAT_MS);
  }

  stop(): void {
    this.disposed = true;
    this.offLocale?.();
    this.offLocale = null;
    if (this.timer) window.clearInterval(this.timer);
    this.timer = 0;
    if (this.listening && this.boundHost) {
      document.removeEventListener(HOST_EVENT, this.boundHost);
    }
    if (this.boundProvider) document.removeEventListener(PROVIDER_EVENT, this.boundProvider);
    if (this.boundRevoked) document.removeEventListener(REVOKED_EVENT, this.boundRevoked);
    this.listening = false;
    try {
      this.host?.leave(PROVIDER_ID, 'reader unloaded');
    } catch {
      /* 宿主已经走了 */
    }
    this.host = null;
  }

  /* ---------------- 连接 ---------------- */

  private connect(): void {
    const host = (window as unknown as Record<string, unknown>)[HOST_KEY] as HostApi | undefined;
    if (host && host.v === 1) {
      this.host = host;
      this.hello();
    }
    /* 即使当前有宿主也要订阅：bz home 重载后全局对象会换人，旧引用不能一直用 */
    if (this.listening) return;
    this.listening = true;
    this.boundHost = (e: Event): void => {
      const detail = (e as CustomEvent).detail as HostApi | undefined;
      if (!detail || detail.v !== 1) return;
      if (detail === this.host) return;
      this.host = detail;
      this.hello();
    };
    document.addEventListener(HOST_EVENT, this.boundHost);

    /* 重新授权：宿主会再广播一次 provider 信息，收到就把心跳和推送恢复 */
    this.boundProvider = (e: Event): void => {
      const detail = (e as CustomEvent).detail as { id?: string } | undefined;
      if (!detail || detail.id !== PROVIDER_ID || !this.revoked) return;
      this.revoked = false;
      this.startHeartbeat();
      this.flush(true, true);
    };
    document.addEventListener(PROVIDER_EVENT, this.boundProvider);

    /* 撤销授权：停心跳，别再空推被丢（协议 v1 的单向通知） */
    this.boundRevoked = (e: Event): void => {
      const detail = (e as CustomEvent).detail as { id?: string } | undefined;
      if (!detail || detail.id !== PROVIDER_ID) return;
      this.revoked = true;
      if (this.timer) window.clearInterval(this.timer);
      this.timer = 0;
      this.ambientPosted = false;
      this.lastHadState = false;
    };
    document.addEventListener(REVOKED_EVENT, this.boundRevoked);
  }

  private hello(): void {
    const host = this.host;
    if (!host) return;
    if (this.helloedHost === host) {
      /* 同一任宿主重复广播：不重发 hello，避免 registry 重建 handler 时卡闪 */
      this.flush(true);
      return;
    }
    try {
      const reply = host.hello({
        id: PROVIDER_ID,
        name: 'bz Reader',
        version: this.version,
        homepage: 'https://github.com/yeshimei',
        scopes: ['read'],
        icon: 'book-open',
        accent: '#C9A46B',
        sub: t('island.hello.sub'),
        settings: islandSettings(),
        settingsValues: this.valuesOf(),
      }, {
        act: (action) => this.act(action),
        config: (key, value) => this.applyConfig(key, value),
      });
      if (reply.ok) this.helloedHost = host;
      if (reply.ok) this.flush(true);
    } catch {
      this.host = null;
    }
  }

  /** 把 schema 的 key 映射成当前值；宿主据此回显复选框 */
  private valuesOf(): Record<string, SettingsValue> {
    const prefs = this.prefs.read();
    const out: Record<string, SettingsValue> = {};
    for (const [key, field] of Object.entries(ISLAND_ITEM_FIELD)) {
      out[key] = prefs[field];
    }
    return out;
  }

  /**
   * 宿主把用户在设置页改的值交回来：落盘 + 立即重发卡。
   * 失败时返回 ok:false，宿主会回滚界面并在脚注里显示这句话。
   */
  private applyConfig(key: string, value: SettingsValue): { ok: boolean; message?: string } {
    const field = ISLAND_ITEM_FIELD[key];
    if (!field) return { ok: false, message: t('island.err.unknown') };
    if (typeof value !== 'boolean') return { ok: false, message: t('island.err.switch') };
    this.prefs.write({ [field]: value });
    this.pushSettings();
    this.flush(true, true);
    return { ok: true };
  }

  /** 设置变更后回推一次值，宿主的复选框和真实状态保持一致 */
  private pushSettings(): void {
    if (!this.host) return;
    this.seq += 1;
    try {
      this.host.post({
        v: 1,
        kind: 'event',
        id: `${PROVIDER_ID}-settings-${this.seq}`,
        from: PROVIDER_ID,
        name: 'settings',
        data: { values: this.valuesOf() },
      });
    } catch {
      this.host = null;
    }
  }

  /* ---------------- 推送 ---------------- */

  /** 阅读视图每次状态变化调这里；同一个 bookId 覆盖旧快照 */
  publish(state: ReaderSurfaceState | null): void {
    if (this.disposed) return;
    if (!state) return;
    const runKey = `${state.bookId}:${state.running ? 1 : 0}:${state.speaking ? 1 : 0}`;
    const force = runKey !== this.lastRunKey;
    this.lastRunKey = runKey;
    if (state.percent < 1) this.finishedFor = '';
    if (!state.running) this.restPosted = false;
    this.states.set(state.bookId, { ...state, updatedAt: Date.now() });
    this.flush(false, force);
  }

  /** 关书：把这个 bookId 的卡撤掉；其它还开着的书继续 */
  clear(bookId: string): void {
    if (!bookId) return;
    this.states.delete(bookId);
    /* 还有别的书开着：整家清掉再由 flush 重发当前那本，避免关掉的书留卡 */
    if (this.states.size > 0) {
      try {
        this.host?.leave(PROVIDER_ID, 'book closed');
      } catch {
        this.host = null;
      }
    }
    this.flush(false, true);
  }

  private flush(heartbeat: boolean, force = false): void {
    if (this.disposed || this.revoked) return;
    if (!this.host) {
      this.connect();
      if (!this.host) return;
    }
    const now = Date.now();
    if (!heartbeat && !force && now - this.lastPushAt < PUSH_GAP_MS) return;
    const prefs = this.prefs.read();
    const picked = this.pickState();
    /* 「打开一本书时」关掉 → 阅读卡不上岛；「继续上次阅读」关掉 → 也不挂环境卡 */
    const state = picked && prefs.open ? picked : null;
    /* 关掉最后一本书：先把活卡撤干净，再挂「继续读」，不然两张会同时留在岛上 */
    if (!state && this.lastHadState) {
      this.lastHadState = false;
      try {
        this.host.leave(PROVIDER_ID, 'reading closed');
      } catch {
        this.host = null;
        return;
      }
    }
    if (state) this.lastHadState = true;
    /* 开书后先把上一轮的「继续《…》」撤掉，别让同一本占两张卡 */
    if (state && this.ambientPosted) {
      this.ambientPosted = false;
      try {
        this.host.leave(PROVIDER_ID, 'reading started');
      } catch {
        this.host = null;
        return;
      }
    }

    const cards: Card[] = [];
    if (state) {
      if (state.ended) {
        if (this.finishedFor !== state.bookId) {
          this.finishedFor = state.bookId;
          cards.push(this.finishedCard(state, now));
        }
      } else {
        cards.push(this.cardFor(state, now));
      }
    } else {
      const ambient = prefs.resume ? this.ambientCard(now) : null;
      if (ambient) cards.push(ambient);
    }
    if (picked) {
      /* 进行中的任务与提醒排在「日常」前面：它们只在一小段时间里有意义 */
      const task = prefs.task ? this.taskCard(picked, now) : null;
      if (task) cards.push(task);
      const ocr = prefs.ocr ? this.ocrCard(picked, now) : null;
      if (ocr) cards.push(ocr);
      if (prefs.rest && picked.running && picked.seconds >= REST_MINUTES * 60) {
        cards.push(this.restCard(picked, now));
      }
      if (prefs.todayCard) {
        cards.push(this.todayCard(picked, now));
        if (picked.weekMinutes?.length) cards.push(this.weekCard(picked, now));
      }
      const quote = prefs.quote ? this.quoteCard(picked, now) : null;
      if (quote) cards.push(quote);
    }
    if (prefs.books && this.states.size > 1) cards.push(this.booksCard(now));
    if (prefs.tonight && (!picked || picked.todayMinutes === 0)) {
      const night = this.tonightCard(now);
      if (night) cards.push(night);
    }

    if (!cards.length) {
      /* 没有可展示的卡：让 host 把自家旧卡全撤掉，别留一张过期的书卡 */
      try {
        this.host.leave(PROVIDER_ID, 'nothing to show');
      } catch {
        this.host = null;
      }
      this.lastCardKey = '';
      this.ambientPosted = false;
      return;
    }
    this.lastPushAt = now;
    this.lastCardKey = cards[0].key;
    this.ambientPosted = !state;
    /* 每个 provider 最多 3 张：先发阅读卡，再按上面排好的优先级续两张 */
    for (const card of cards.slice(0, 3)) this.sendCard(card);
  }

  private sendCard(card: Card): void {
    const host = this.host;
    if (!host) return;
    this.seq += 1;
    try {
      host.post({
        v: 1,
        kind: 'card',
        id: `${PROVIDER_ID}-${this.seq}`,
        from: PROVIDER_ID,
        seq: this.seq,
        card,
      });
    } catch {
      this.host = null;
    }
  }

  /** 用户划词：只发一张轻卡，不抢正在读的阅读卡 */
  selection(text: string, chapter = ''): void {
    if (this.disposed || this.revoked) return;
    if (!this.prefs.read().selection) return;
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (clean.length < 2) return;
    if (!this.host) {
      this.connect();
      if (!this.host) return;
    }
    this.selectionText = clean.slice(0, 160);
    this.selectionChapter = chapter;
    this.sendCard({
      key: 'selection',
      status: 'ambient',
      importance: 690,
      since: Date.now(),
      ttl: 120_000,
      accent: '#C9A46B',
      privacy: this.prefs.read().privacy,
      layout: 'list',
      surfaces: ['island'],
      blocks: [
        { type: 'title', text: t('island.selection.title'), sub: chapter ? t('island.selection.sub', { chapter }) : '' },
        { type: 'text', text: this.selectionText },
      ],
      actions: [
        { id: 'explain', label: t('island.selection.explain'), style: 'primary' },
        { id: 'translate', label: t('island.selection.translate') },
        { id: 'summary', label: t('island.selection.summary') },
      ],
      compact: {
        title: this.selectionText.slice(0, 12),
        sub: t('island.selection.title'),
        tail: 'dots',
      },
    });
  }

  private pickState(): StoredState | null {
    let latest: StoredState | null = null;
    for (const state of this.states.values()) {
      if (!latest || state.updatedAt > latest.updatedAt) latest = state;
    }
    return latest;
  }

  /* ---------------- 卡片 ---------------- */

  private cardFor(state: StoredState, now: number): Card {
    const prefs = this.prefs.read();
    const pct = Math.max(0, Math.min(1, state.percent || 0));
    const chapter = state.chapterTitle.trim();
    const percent = Math.round(pct * 100);
    const blocks: Block[] = [];
    /* 封面放最前：宿主会拿它当卡头图标，正文不会再画一遍 */
    const cover = this.coverUrlOf(state);
    if (cover) {
      blocks.push({ type: 'image', url: cover, text: state.title, alt: state.title, ratio: 0.72 });
    }
    if (prefs.title) {
      const status = state.running ? t('island.card.reading') : t('island.card.paused');
      blocks.push({
        type: 'title',
        text: state.title || t('common.untitled'),
        sub: state.author ? `${state.author} · ${status}` : status,
      });
    }
    if (prefs.progress) {
      blocks.push({ type: 'progress', value: pct });
    }
    if (state.speaking && state.ttsTotal) {
      blocks.push({
        type: 'timer',
        mode: 'up',
        since: state.running ? state.startedAt : undefined,
        seconds: state.seconds,
        running: state.running,
      });
    }
    const rows: Array<{ k: string; v: string; meta?: string }> = [];
    if (state.speaking && state.ttsTotal) {
      rows.push({
        k: t('island.card.tts'),
        v: t('island.card.ttsSeg', { n: Math.min((state.ttsIndex ?? 0) + 1, state.ttsTotal), total: state.ttsTotal }),
        meta: `${state.leftMinutes ?? 0} ${t('island.unit.minutes')}`,
      });
    } else {
      if (prefs.today) {
        rows.push({
          k: t('island.card.today'),
          v: `${state.todayMinutes} / ${state.goalMinutes}`,
          meta: t('island.card.todayMeta'),
        });
      }
      if (prefs.chapterName) {
        rows.push({ k: t('island.card.chapter'), v: chapter || t('island.card.noChapter'), meta: `${percent}%` });
      }
    }
    if (rows.length) blocks.push({ type: 'rows', items: rows });

    const actions: Action[] = [];
    if (state.speaking && state.ttsTotal) {
      actions.push({ id: 'tts-prev', label: t('island.action.prev'), icon: 'chev-left' });
      actions.push({ id: 'pause', label: t('island.action.pause'), icon: 'pause', style: 'primary' });
      actions.push({ id: 'tts-next', label: t('island.action.next'), icon: 'chev-right' });
    } else {
      if (state.running) {
        actions.push({ id: 'pause', label: t('island.action.pause'), icon: 'pause', style: 'primary' });
      } else {
        actions.push({ id: 'resume', label: t('island.action.resume'), icon: 'play', style: 'primary' });
      }
      if (prefs.bookmark) actions.push({ id: 'bookmark', label: t('island.action.bookmark'), icon: 'bookmark' });
      if (prefs.focus) actions.push({ id: 'focus', label: t('island.action.focus'), icon: 'maximize' });
    }

    const status = state.running ? t('island.card.reading') : t('island.card.paused');
    return {
      key: `reading:${state.bookId}`,
      status: 'live',
      importance: state.running ? 940 : 880,
      since: state.running && state.startedAt ? state.startedAt : now,
      /* 0 = 不按 ttl 过期：活卡靠 20 秒心跳续租，关书时由 clear() 撤销 */
      ttl: 0,
      accent: '#C9A46B',
      privacy: prefs.privacy,
      layout: state.speaking ? 'voice' : 'reader',
      surfaces: ['island'],
      blocks,
      actions,
      compact: {
        title: state.title || t('common.untitled'),
        sub: state.speaking && state.ttsTotal
          ? t('island.card.ttsSeg', { n: Math.min((state.ttsIndex ?? 0) + 1, state.ttsTotal), total: state.ttsTotal })
          : `${status} · ${state.todayMinutes} / ${state.goalMinutes}`,
        tail: 'pct',
        value: `${percent}%`,
      },
    };
  }

  /** 书封 / PDF 页缩略图 → 宿主能读的地址；路径不存在或取不到就回退图标 */
  private coverUrlOf(state: StoredState): string | null {
    if (!this.prefs.read().cover) return null;
    const src = String(state.coverPath || state.pageImage || '').trim();
    if (!src) return null;
    if (/^data:image\//i.test(src) || /^https?:\/\//i.test(src)) return src;
    if (/^app:\/\//i.test(src)) return src;
    try {
      const path = src.replace(/^app:\/\/[^/]+\//, '');
      return this.app.vault.adapter.getResourcePath(path) || null;
    } catch {
      return null;
    }
  }

  /** 没开书：把最近一本挂成 ambient，岛收起时有一行「继续《…》」 */
  private ambientCard(now: number): Card | null {
    const prefs = this.prefs.read();
    if (!prefs.resume) return null;
    const data = this.store.get() as {
      books?: Array<{
        id: string;
        meta?: { title?: string; author?: string };
        reading?: {
          position?: { percent?: number; chapterTitle?: string };
          stats?: { lastReadTime?: number };
        };
      }>;
    };
    const books = Array.isArray(data.books) ? data.books : [];
    let best: (typeof books)[number] | null = null;
    let bestAt = 0;
    for (const book of books) {
      const reading = book.reading;
      const pct = Number(reading?.position?.percent) || 0;
      const at = Number(reading?.stats?.lastReadTime) || 0;
      if (pct <= 0 || pct >= 1 || !at) continue;
      if (at > bestAt) {
        bestAt = at;
        best = book;
      }
    }
    if (!best || !bestAt) return null;
    const pct = Math.max(0, Math.min(1, Number(best.reading?.position?.percent) || 0));
    const chapter = String(best.reading?.position?.chapterTitle || '').trim();
    const blocks: Block[] = [];
    if (prefs.title) {
      blocks.push({
        type: 'title',
        text: t('island.ambient.continue', { title: best.meta?.title || t('island.ambient.prevBook') }),
        sub: prefs.chapterName && chapter ? chapter : t('island.ambient.sub'),
      });
    }
    if (prefs.progress) {
      blocks.push({ type: 'progress', value: pct, label: t('island.card.progress') });
      blocks.push({ type: 'text', text: t('island.ambient.lastAt', { pct: Math.round(pct * 100) }), dim: true });
    }
    return {
      key: 'continue',
      status: 'ambient',
      importance: 430,
      since: bestAt,
      ttl: 0,
      accent: '#C9A46B',
      privacy: prefs.privacy,
      layout: 'brief',
      surfaces: ['island'],
      blocks,
      actions: [{ id: 'continue', label: t('island.action.resume'), icon: 'play', style: 'primary' }],
    };
  }

  /* ---------------- 第二梯队：阅读时同时能看到的卡 ---------------- */

  /** 今日目标：一眼看到「今天够了没有」 */
  private todayCard(state: StoredState, now: number): Card {
    const pct = state.goalMinutes > 0 ? Math.min(1, state.todayMinutes / state.goalMinutes) : 0;
    const done = state.todayMinutes >= state.goalMinutes;
    const left = Math.max(0, state.leftMinutes ?? state.goalMinutes - state.todayMinutes);
    const d = new Date(now);
    const date = t('island.today.dateShort', { month: d.getMonth() + 1, day: d.getDate() });
    const rows: Array<{ k: string; v: string; meta?: string }> = [
      { k: String(state.todayMinutes), v: t('island.card.todayUnit', { goal: state.goalMinutes }) },
      { k: done ? t('island.today.allDone') : t('island.today.onlyLeft', { min: left }), v: '' },
      { k: t('island.today.streak'), v: t('island.card.days', { n: state.streak }), meta: t('island.today.monthDaysCount', { n: state.monthDays ?? 0 }) },
    ];
    return {
      key: 'today',
      status: done ? 'done' : 'live',
      importance: 840,
      since: now,
      ttl: 0,
      accent: '#C9A46B',
      privacy: this.prefs.read().privacy,
      layout: 'metric',
      surfaces: ['island'],
      blocks: [
        { type: 'title', text: t('island.today.goalTitle'), sub: t('island.today.dateSub', { date, n: state.streak }) },
        { type: 'progress', value: pct },
        { type: 'text', text: done ? t('island.today.allDone') : t('island.today.left', { min: left }) },
        { type: 'rows', items: rows },
      ],
      actions: [
        { id: 'focus', label: t('island.today.focus'), icon: 'maximize', style: 'primary' },
        { id: 'continue', label: t('island.action.open'), icon: 'play' },
      ],
      compact: {
        title: t('island.card.minutes', { min: state.todayMinutes, goal: state.goalMinutes }),
        sub: done ? t('island.today.done') : t('island.today.left', { min: left }),
        tail: 'ring',
        value: `${Math.round(pct * 100)}`,
      },
    };
  }

  /** 本周阅读：独立一张，7 根柱 + 总分钟 */
  private weekCard(state: StoredState, now: number): Card {
    const week = state.weekMinutes ?? [];
    const total = week.reduce((sum, n) => sum + n, 0);
    const avg = Math.round(total / Math.max(1, week.filter((n) => n > 0).length || week.length || 1));
    const end = new Date(now);
    const start = new Date(now - 6 * 86_400_000);
    const range = `${start.getMonth() + 1}.${start.getDate()}–${end.getMonth() + 1}.${end.getDate()}`;
    return {
      key: 'week',
      status: 'ambient',
      importance: 820,
      since: now,
      ttl: 0,
      accent: '#C9A46B',
      privacy: this.prefs.read().privacy,
      layout: 'metric',
      surfaces: ['island'],
      blocks: [
        { type: 'title', text: t('island.week.title'), sub: `${range} · ${t('island.week.sub', { min: avg })}` },
        { type: 'series', values: week, label: t('island.week.title'), caption: '' },
      ],
      actions: [
        { id: 'stats', label: t('island.today.stats'), style: 'primary' },
        { id: 'share', label: t('island.week.share'), icon: 'share' },
      ],
      compact: {
        title: t('island.week.titleValue', { min: total }),
        sub: t('island.week.sub', { min: avg }),
        tail: 'bar',
        value: `${Math.round((week[week.length - 1] || 0) / Math.max(1, Math.max(...week)) * 100)}`,
      },
    };
  }

  /** 多书群岛：同时开着的书各占一行，点一下就切过去 */
  private booksCard(now: number): Card {
    const list = [...this.states.values()]
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, 3)
      .map((s) => ({
        k: s.title || t('common.untitled'),
        v: `${Math.round((s.percent || 0) * 100)}%`,
        meta: s.running ? t('island.books.reading') : `${s.todayMinutes} ${t('island.unit.minutes')}`,
        cover: this.coverUrlOf(s) ?? undefined,
      }));
    return {
      key: 'books',
      status: 'ambient',
      importance: 520,
      since: now,
      ttl: 0,
      accent: '#C9A46B',
      privacy: this.prefs.read().privacy,
      layout: 'list',
      surfaces: ['island'],
      blocks: [
        { type: 'title', text: t('island.books.title', { n: list.length }), sub: t('island.books.sub') },
        { type: 'rows', items: list },
      ],
      actions: [{ id: 'continue', label: t('island.action.resume'), icon: 'play', style: 'primary' }],
      compact: {
        title: t('island.books.title', { n: list.length }),
        sub: list.map((s) => s.k).join(' · '),
        tail: 'dots',
      },
    };
  }

  /** 整本预生成：排队 / 合成 / 收尾，按段数走 */
  private taskCard(state: StoredState, now: number): Card | null {
    const task = state.ttsTask;
    if (!task) return null;
    const total = Number(task.total) || 0;
    const done = Number(task.done) || 0;
    const pct = total > 0 ? Math.min(1, done / total) : 0;
    const chapter = task.chapter && task.chapters ? t('island.task.chapter', { n: task.chapter, total: task.chapters }) : '';
    const stage = task.stage === 'queue'
      ? t('island.task.stage.queue')
      : task.stage === 'pack'
        ? t('island.task.stage.pack')
        : task.stage === 'done'
          ? t('island.task.stage.done')
          : task.stage === 'failed'
            ? t('island.task.stage.failed')
            : t('island.task.stage.synth');
    const left = Math.max(0, total - done);
    const eta = Math.max(1, Math.round(left * 4 / 60));
    return {
      key: 'tts-task',
      status: 'live',
      importance: 905,
      since: now,
      ttl: 0,
      accent: '#C9A46B',
      privacy: this.prefs.read().privacy,
      layout: 'pulse',
      surfaces: ['island'],
      blocks: [
        { type: 'title', text: t('island.task.title'), sub: chapter || stage },
        { type: 'progress', value: pct },
        { type: 'text', text: t('island.task.pct', { pct: Math.round(pct * 100) }) },
        {
          type: 'rows',
          items: [
            { k: t('island.task.done'), v: `${done} / ${total || '?'} ${t('island.task.seg')}`, meta: `${Math.round(pct * 100)}%` },
            { k: t('island.task.left'), v: `${left} ${t('island.task.seg')}`, meta: t('island.card.eta', { min: eta }) },
          ],
        },
      ],
      actions: [
        { id: 'pause', label: t('island.task.pause'), icon: 'pause', style: 'primary' },
        { id: 'continue', label: t('island.task.background'), icon: 'chev-right' },
      ],
      compact: {
        title: t('island.task.compact', { pct: Math.round(pct * 100) }),
        sub: chapter || stage,
        tail: 'pct',
        value: `${Math.round(pct * 100)}%`,
      },
    };
  }

  /** 扫描识别：这批认到第几页 */
  private ocrCard(state: StoredState, now: number): Card | null {
    const ocr = state.ocr;
    if (!ocr) return null;
    const pct = ocr.total > 0 ? Math.min(1, ocr.done / ocr.total) : 0;
    const blocks: Block[] = [];
    const shot = String(state.pageImage || '').trim();
    if (shot) blocks.push({ type: 'image', url: shot, text: state.title, alt: state.title, ratio: 0.72 });
    blocks.push(
      { type: 'title', text: t('island.ocr.title'), sub: `${state.title} · ${state.pageLabel || ''}` },
      { type: 'progress', value: pct },
      { type: 'text', text: `${ocr.done} / ${ocr.total}` },
      {
        type: 'rows',
        items: [
          { k: t('island.card.ocrPage', { n: ocr.done }), v: state.pageLabel || '', meta: `${Math.round(pct * 100)}%` },
          { k: t('island.card.remainPages', { n: Math.max(0, ocr.total - ocr.done) }), v: t('island.ocr.hint') },
        ],
      },
    );
    return {
      key: 'ocr',
      status: 'live',
      importance: 890,
      since: now,
      ttl: 0,
      accent: '#C9A46B',
      privacy: this.prefs.read().privacy,
      layout: 'capture',
      surfaces: ['island'],
      blocks,
      actions: [
        { id: 'pause', label: t('island.ocr.stop'), icon: 'x', style: 'primary' },
        { id: 'continue', label: t('island.ocr.watch'), icon: 'chev-right' },
      ],
      compact: {
        title: t('island.ocr.compact', { done: ocr.done, total: ocr.total }),
        sub: state.title,
        tail: 'pct',
        value: `${Math.round(pct * 100)}%`,
      },
    };
  }

  /** 金句卡：最近一条高亮，岛上一眼能看，也能复制走 */
  private quoteCard(state: StoredState, now: number): Card | null {
    const quote = state.lastQuote;
    if (!quote) return null;
    /* 只捞刚存的：三个月前那条不该每次开书都上岛 */
    if (quote.at && now - quote.at > 30 * 60_000) return null;
    this.selectionText = quote.text.slice(0, 160);
    this.selectionChapter = quote.chapter || '';
    return {
      key: 'quote',
      status: 'done',
      importance: 865,
      since: now,
      ttl: 600_000,
      accent: '#C9A46B',
      privacy: this.prefs.read().privacy,
      layout: 'brief',
      surfaces: ['island'],
      blocks: [
        { type: 'title', text: t('island.quote.title'), sub: quote.chapter ? `${state.title} · ${quote.chapter}` : state.title },
        { type: 'text', text: quote.text.slice(0, 160) },
      ],
      actions: [
        { id: 'save-card', label: t('island.quote.save'), icon: 'image', style: 'primary' },
        { id: 'copy-selection', label: t('island.selection.copy'), icon: 'copy' },
      ],
      compact: {
        title: t('island.quote.title'),
        sub: quote.chapter ? `${state.title} · ${quote.chapter}` : state.title,
        tail: 'pct',
        value: '+1',
      },
    };
  }

  /** 久读提醒：连续 45 分钟给一次，不按 ttl 反复弹 */
  private restCard(state: StoredState, now: number): Card {
    if (this.restPosted) return this.todayCard(state, now);
    this.restPosted = true;
    return {
      key: 'rest',
      status: 'due',
      importance: 920,
      since: now,
      ttl: 300_000,
      accent: '#C9A46B',
      privacy: this.prefs.read().privacy,
      layout: 'alert',
      surfaces: ['island'],
      blocks: [
        { type: 'title', text: t('island.rest.title', { min: Math.round(state.seconds / 60) }), sub: t('island.rest.sub') },
        { type: 'text', text: t('island.rest.title', { min: Math.round(state.seconds / 60) }) },
        {
          type: 'rows',
          items: [
            { k: t('island.rest.session'), v: t('island.minutes', { min: Math.round(state.seconds / 60) }), meta: t('island.rest.minutes', { min: REST_MINUTES }) },
            { k: t('island.finished.today'), v: t('island.card.minutes', { min: state.todayMinutes, goal: state.goalMinutes }) },
          ],
        },
      ],
      actions: [
        { id: 'pause', label: t('island.rest.five'), style: 'primary' },
        { id: 'resume', label: t('island.rest.ten') },
      ],
      compact: {
        title: t('island.rest.compact', { min: Math.round(state.seconds / 60) }),
        sub: t('island.rest.compactSub'),
        tail: 'alert',
        value: '!',
      },
    };
  }

  /** 读完一本：done 卡留在岛上一段时间，接下一本 */
  private finishedCard(state: StoredState, now: number): Card {
    this.ambientPosted = false;
    return {
      key: 'finished',
      status: 'done',
      importance: 950,
      since: now,
      ttl: 1_800_000,
      accent: '#C9A46B',
      privacy: this.prefs.read().privacy,
      layout: 'review',
      surfaces: ['island'],
      blocks: [
        { type: 'title', text: t('island.finished.title'), sub: `${state.title} · ${t('island.finished.round')}` },
        {
          type: 'rows',
          items: [
            { k: t('island.finished.session'), v: t('island.minutes', { min: Math.round(state.seconds / 60) }), meta: `${Math.round((state.percent || 0) * 100)}%` },
            { k: t('island.finished.today'), v: t('island.minutes', { min: state.todayMinutes }), meta: t('island.card.days', { n: state.streak }) },
          ],
        },
      ],
      actions: [
        { id: 'save-card', label: t('island.finished.card'), icon: 'image', style: 'primary' },
        { id: 'continue', label: t('island.finished.next'), icon: 'play' },
      ],
      compact: {
        title: t('island.finished.title'),
        sub: state.title,
        tail: 'check',
      },
    };
  }

  /** 今晚读什么：20:30 之后、今天还没读，拿三本最近的在读来挑 */
  private tonightCard(now: number): Card | null {
    const hour = new Date(now).getHours();
    /* 20:30 之后算「今晚」；凌晨 0–3 点也算（还没睡的那一段） */
    if (!(hour >= 20 || hour < 3)) return null;
    const data = this.store.get() as {
      books?: Array<{
        id: string;
        meta?: { title?: string };
        reading?: { position?: { percent?: number; chapterTitle?: string }; stats?: { lastReadTime?: number } };
      }>;
    };
    const books = (Array.isArray(data.books) ? data.books : [])
      .filter((b) => {
        const pct = Number(b.reading?.position?.percent) || 0;
        return pct > 0 && pct < 1 && Number(b.reading?.stats?.lastReadTime) > 0;
      })
      .sort((a, b) => Number(b.reading?.stats?.lastReadTime) - Number(a.reading?.stats?.lastReadTime))
      .slice(0, 3);
    if (!books.length) return null;
    return {
      key: 'tonight',
      status: 'due',
      importance: 870,
      since: now,
      ttl: 0,
      accent: '#C9A46B',
      privacy: this.prefs.read().privacy,
      layout: 'agenda',
      surfaces: ['island'],
      blocks: [
        { type: 'title', text: t('island.tonight.title'), sub: t('island.tonight.sub') },
        {
          type: 'rows',
          items: books.map((b) => {
            const at = Number(b.reading?.stats?.lastReadTime) || 0;
            const days = at ? Math.floor((now - at) / 86_400_000) : 99;
            const when = days <= 0 ? t('island.tonight.today') : days === 1 ? t('island.tonight.yesterday') : t('island.tonight.daysAgo', { n: days });
            const chapter = String(b.reading?.position?.chapterTitle || '').trim();
            const liveState = this.states.get(b.id);
            return {
              k: b.meta?.title || t('common.untitled'),
              v: `${Math.round((Number(b.reading?.position?.percent) || 0) * 100)}%`,
              meta: chapter ? `${chapter} · ${when}` : when,
              cover: liveState ? this.coverUrlOf(liveState) ?? undefined : undefined,
            };
          }),
        },
      ],
      actions: [
        { id: 'continue', label: t('island.tonight.open'), icon: 'play', style: 'primary' },
      ],
      compact: {
        title: t('island.tonight.title'),
        sub: t('island.tonight.compactSub', { n: books.length }),
        tail: 'arrow',
      },
    };
  }

  /* ---------------- 动作 ---------------- */

  private act(action: string): { ok: boolean; message?: string } {
    if (action === 'copy-selection') {
      if (!this.selectionText) return { ok: false, message: t('island.err.noSelection') };
      try {
        void navigator.clipboard?.writeText(this.selectionText);
      } catch {
        return { ok: false, message: t('island.err.failed') };
      }
      return { ok: true };
    }
    if (action === 'continue' || action === 'open') {
      const ok = this.runCommand('bz-reader:continue');
      return ok ? { ok: true } : { ok: false, message: t('island.err.noContinue') };
    }
    const view = this.activeView();
    if (!view?.surfaceAct) return { ok: false, message: t('island.err.noBook') };
    const ok = view.surfaceAct(action);
    /* 动作可能改了 running / speaking；从视图再取一次快照，避免 2 秒节流把
       「暂停」后的「继续读」吞掉（2026-12-11 真机复现）。 */
    if (ok && view.surfaceState) {
      const state = view.surfaceState();
      if (state) this.publish(state);
    }
    return ok ? { ok: true } : { ok: false, message: t('island.err.failed') };
  }

  private activeView(): SurfaceView | null {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_READER);
    if (!leaves.length) return null;
    const active = this.app.workspace.activeLeaf;
    const preferred = active && leaves.includes(active) ? active : leaves[0];
    const view = preferred.view as SurfaceView;
    if (view?.surfaceAct) return view;
    for (const leaf of leaves) {
      const v = leaf.view as unknown as SurfaceView;
      if (v?.surfaceAct) return v;
    }
    return null;
  }

  private runCommand(id: string): boolean {
    try {
      const commands = (this.app as unknown as {
        commands?: { executeCommandById?: (id: string) => unknown };
      }).commands;
      return commands?.executeCommandById?.(id) !== false;
    } catch {
      return false;
    }
  }

  /** 给设置页 / 调试用：现在有没有连上 bz home */
  isConnected(): boolean {
    return !!this.host;
  }
}
