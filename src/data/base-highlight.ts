/* ============================================================
 * bz-reader · base 书原生高亮（data/base-highlight.ts）
 *
 * Markdown 原生 `==...==` 是 base 书高亮的唯一真相。本模块是纯逻辑：
 *   · 解析支持块里已有的 `==`，派生侧栏/引擎使用的高亮列表；
 *   · 根据渲染后选区（块文本 + 选区范围）规划最小源笔记编辑：
 *     支持常见行内格式映射、跨块拆分、整段取消/先清后包与原子拒绝。
 * 不碰 DOM、不碰 Obsidian API，也不读文件。
 * ============================================================ */

export type BaseHighlightColorName = 'amber' | 'vermilion' | 'green' | 'blue';

/**
 * base 书高亮色点 → 写进源笔记的 Obsidian 1.14 彩色高亮 emoji。
 * 第一个（amber）是默认高亮，不写 emoji（沿用主题默认高亮色）；
 * 其余三个对应原插件的朱红/松绿/黛蓝，用 Obsidian 原生 emoji 颜色标记。
 */
export const BASE_HIGHLIGHT_EMOJI: Record<BaseHighlightColorName, string> = {
  amber: '',
  vermilion: '🔴',
  green: '🟢',
  blue: '🔵',
};

/** Obsidian 1.14 六种颜色 emoji → 插件四色档位（兼容用户在 Obsidian 里手写的彩色高亮） */
export const OBSIDIAN_HIGHLIGHT_EMOJIS: Record<string, BaseHighlightColorName> = {
  '🔴': 'vermilion',
  '🟠': 'vermilion',
  '🟡': 'amber',
  '🟢': 'green',
  '🔵': 'blue',
  '🟣': 'blue',
};

/** data-highlight 属性名（Obsidian 原生渲染可能写 red/orange/...）→ 四色档位 */
export const OBSIDIAN_HIGHLIGHT_ATTRS: Record<string, BaseHighlightColorName> = {
  red: 'vermilion',
  orange: 'vermilion',
  yellow: 'amber',
  green: 'green',
  blue: 'blue',
  purple: 'blue',
  ...OBSIDIAN_HIGHLIGHT_EMOJIS,
};

export interface NativeHighlight {
  id: string;
  path: string;
  text: string;
  /** 彩色高亮的档位；默认高亮没有该字段（按 amber 处理） */
  color?: BaseHighlightColorName;
  sourceStart: number;
  sourceEnd: number;
  prefix: string;
  suffix: string;
  order: number;
}

export interface BaseNativeHighlightItem extends NativeHighlight {
  chapterIndex: number;
  chapterTitle: string;
}

export type BaseHighlightActionErrorCode = BaseHighlightErrorCode | 'stale' | 'writeFailed';

export interface BaseHighlightActionError {
  code: BaseHighlightActionErrorCode;
  detail?: string;
}

export type BaseHighlightActionResult = { ok: true } | { ok: false; error: BaseHighlightActionError };

export type BaseHighlightErrorCode =
  | 'unsupportedBlock'
  | 'unsupportedInline'
  | 'partialAtomic'
  | 'selectionNotFound'
  | 'ambiguousSelection'
  | 'emptySelection'
  | 'noChange';

export interface BaseHighlightError {
  code: BaseHighlightErrorCode;
  detail?: string;
}

export interface BaseSelectionBlock {
  /** 渲染后该块的可见文本（与引擎 DOM 的 block textContent 对应） */
  text: string;
  /** 选区在该块可见文本里的起止（UTF-16 偏移） */
  start: number;
  end: number;
  /** 同文本块的序号（0 起），用于重复文本时定位 */
  occurrence?: number;
  /** 引擎已判定 DOM 块本身不支持（代码块、表格、callout 标题等） */
  unsupported?: BaseHighlightErrorCode;
}

export interface BaseHighlightSelection {
  path?: string;
  blocks: readonly BaseSelectionBlock[];
}

export interface BaseHighlightPlanSuccess {
  ok: true;
  markdown: string;
  highlights: NativeHighlight[];
  removed: number;
  added: number;
}

export interface BaseHighlightPlanFailure {
  ok: false;
  error: BaseHighlightError;
}

export type BaseHighlightPlanResult = BaseHighlightPlanSuccess | BaseHighlightPlanFailure;

interface MappedChar {
  ch: string;
  srcStart: number;
  srcEnd: number;
}

type AtomicKind = 'code' | 'wikilink' | 'forbidden';

interface AtomicToken {
  kind: AtomicKind;
  charStart: number;
  charEnd: number;
  srcStart: number;
  srcEnd: number;
}

interface InlineMarker {
  pos: number;
  charIndex: number;
}

interface FormatSpan {
  charStart: number;
  charEnd: number;
  outerStart: number;
  outerEnd: number;
}

interface ParsedHighlight {
  sourceStart: number;
  sourceEnd: number;
  innerStart: number;
  innerEnd: number;
  charStart: number;
  charEnd: number;
  text: string;
  color?: BaseHighlightColorName;
  emoji?: string;
  block: ParsedBlock;
}

interface ParsedBlock {
  kind: string;
  supported: boolean;
  contentStart: number;
  contentEnd: number;
  text: string;
  chars: MappedChar[];
  tokens: AtomicToken[];
  spans: FormatSpan[];
  highlights: ParsedHighlight[];
}

interface LineInfo {
  start: number;
  end: number;
  text: string;
}

function isSpace(ch: string | undefined): boolean {
  return !!ch && /\s/.test(ch);
}

function isWordChar(ch: string | undefined): boolean {
  return !!ch && /[A-Za-z0-9_]/.test(ch);
}

function splitLines(source: string): LineInfo[] {
  const lines: LineInfo[] = [];
  let start = 0;
  for (let i = 0; i <= source.length; i += 1) {
    if (i === source.length || source[i] === '\n') {
      let end = i;
      if (end > start && source[end - 1] === '\r') end -= 1;
      lines.push({ start, end, text: source.slice(start, end) });
      start = i + 1;
    }
  }
  return lines;
}

function findClosingBackticks(text: string, from: number, run: number): number {
  let i = from;
  while (i < text.length) {
    if (text[i] === '`') {
      let j = i;
      while (j < text.length && text[j] === '`') j += 1;
      if (j - i === run) return i;
      i = j;
      continue;
    }
    i += 1;
  }
  return -1;
}

function findClosingEmphasis(text: string, marker: string, from: number): number {
  let i = from;
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2;
      continue;
    }
    if (text.startsWith(marker, i)) {
      const before = text[i - 1];
      const after = text[i + marker.length];
      if (before && !isSpace(before)) {
        if (marker.startsWith('_') && isWordChar(after)) {
          i += marker.length;
          continue;
        }
        return i;
      }
    }
    i += 1;
  }
  return -1;
}

function parseLinkDestination(text: string, from: number): number {
  let i = from;
  let depth = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      if (depth === 0) return i;
      depth -= 1;
    }
    i += 1;
  }
  return -1;
}

function pushAtomic(
  out: { chars: MappedChar[]; tokens: AtomicToken[] },
  kind: AtomicKind,
  display: string,
  sourceStart: number,
  sourceEnd: number,
): void {
  const charStart = out.chars.length;
  for (let i = 0; i < display.length; i += 1) {
    out.chars.push({
      ch: display[i]!,
      srcStart: sourceStart,
      srcEnd: sourceEnd,
    });
  }
  const charEnd = out.chars.length;
  out.tokens.push({
    kind,
    charStart,
    charEnd,
    srcStart: sourceStart,
    srcEnd: sourceEnd,
  });
}

function wikilinkDisplay(raw: string): string {
  const pipe = raw.indexOf('|');
  if (pipe >= 0) return raw.slice(pipe + 1);
  const noMd = raw.replace(/\.md$/i, '');
  return noMd.replace(/#/g, ' > ');
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: '\u00a0',
  copy: '©',
  reg: '®',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  laquo: '«',
  raquo: '»',
  times: '×',
  divide: '÷',
  middot: '·',
};

function decodeEntityAt(text: string, index: number): { value: string; length: number } | null {
  if (text[index] !== '&') return null;
  const m = /^&(?:#x([0-9a-fA-F]+)|#(\d+)|([A-Za-z][A-Za-z0-9]+));/.exec(text.slice(index));
  if (!m) return null;
  const raw = m[0];
  if (m[1]) {
    const code = Number.parseInt(m[1], 16);
    if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
      try {
        return { value: String.fromCodePoint(code), length: raw.length };
      } catch {
        return null;
      }
    }
    return null;
  }
  if (m[2]) {
    const code = Number.parseInt(m[2], 10);
    if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
      try {
        return { value: String.fromCodePoint(code), length: raw.length };
      } catch {
        return null;
      }
    }
    return null;
  }
  const named = NAMED_ENTITIES[m[3]!];
  return named ? { value: named, length: raw.length } : null;
}

function scanInline(
  text: string,
  offset: number,
  out: { chars: MappedChar[]; tokens: AtomicToken[]; markers: InlineMarker[]; spans: FormatSpan[] },
): void {
  const n = text.length;
  let i = 0;
  while (i < n) {
    const ch = text[i]!;
    if (ch === '\\' && i + 1 < n) {
      const next = text[i + 1]!;
      if (/[\\`*_{}\[\]()#+\-.!>~=|]/.test(next)) {
        out.chars.push({ ch: next, srcStart: offset + i, srcEnd: offset + i + 2 });
        i += 2;
        continue;
      }
    }

    if (ch === '`') {
      let run = 1;
      while (text[i + run] === '`') run += 1;
      const close = findClosingBackticks(text, i + run, run);
      if (close >= 0) {
        let inner = text.slice(i + run, close);
        if (inner.length >= 2 && inner.startsWith(' ') && inner.endsWith(' ') && inner.trim()) {
          inner = inner.slice(1, -1);
        }
        pushAtomic(out, 'code', inner, offset + i, offset + close + run);
        i = close + run;
        continue;
      }
    }

    if (text.startsWith('![[', i)) {
      const close = text.indexOf(']]', i + 3);
      if (close >= 0) {
        pushAtomic(out, 'forbidden', '', offset + i, offset + close + 2);
        i = close + 2;
        continue;
      }
    }

    if (text.startsWith('![', i)) {
      const closeBracket = text.indexOf(']', i + 2);
      if (closeBracket >= 0 && text[closeBracket + 1] === '(') {
        const closeParen = parseLinkDestination(text, closeBracket + 2);
        if (closeParen >= 0) {
          pushAtomic(out, 'forbidden', '', offset + i, offset + closeParen + 1);
          i = closeParen + 1;
          continue;
        }
      }
    }

    if (text.startsWith('[[', i)) {
      const close = text.indexOf(']]', i + 2);
      if (close >= 0) {
        const raw = text.slice(i + 2, close);
        pushAtomic(out, 'wikilink', wikilinkDisplay(raw), offset + i, offset + close + 2);
        i = close + 2;
        continue;
      }
    }

    if (ch === '[') {
      const closeBracket = text.indexOf(']', i + 1);
      if (closeBracket >= 0 && text[closeBracket + 1] === '(') {
        const closeParen = parseLinkDestination(text, closeBracket + 2);
        if (closeParen >= 0) {
          const charStart = out.chars.length;
          scanInline(text.slice(i + 1, closeBracket), offset + i + 1, out);
          const charEnd = out.chars.length;
          if (charEnd > charStart) {
            out.spans.push({
              charStart,
              charEnd,
              outerStart: offset + i,
              outerEnd: offset + closeParen + 1,
            });
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    if (text.startsWith('$$', i)) {
      const close = text.indexOf('$$', i + 2);
      if (close >= 0) {
        pushAtomic(out, 'forbidden', '', offset + i, offset + close + 2);
        i = close + 2;
        continue;
      }
    }

    if (ch === '$' && i + 1 < n && text[i + 1] !== '$' && !isSpace(text[i + 1])) {
      let close = -1;
      for (let j = i + 1; j < n; j += 1) {
        if (text[j] === '\\') {
          j += 1;
          continue;
        }
        if (text[j] === '$' && !isSpace(text[j - 1])) {
          close = j;
          break;
        }
      }
      if (close > i + 1) {
        pushAtomic(out, 'forbidden', '', offset + i, offset + close + 1);
        i = close + 1;
        continue;
      }
    }

    if (ch === '<') {
      const comment = text.startsWith('<!--', i);
      const close = comment ? text.indexOf('-->', i + 4) : text.indexOf('>', i + 1);
      if (close >= 0) {
        const probe = text.slice(i, close + (comment ? 3 : 1));
        const isTag = comment || /^<\/?[A-Za-z][^<>]*>$/.test(probe);
        if (isTag) {
          let end = close + (comment ? 3 : 1);
          if (!comment) {
            const openTag = /^<([A-Za-z][\w:-]*)([^<>]*)>$/.exec(probe);
            const closing = /^<\//.test(probe);
            if (openTag && !closing && !/\/\s*$/.test(openTag[2] ?? '')) {
              const name = openTag[1]!;
              const voidTags = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'source', 'area', 'base', 'col', 'embed', 'param', 'track', 'wbr']);
              if (!voidTags.has(name.toLowerCase())) {
                const re = new RegExp(`</${name}\\s*>`, 'i');
                const m = re.exec(text.slice(end));
                if (m) end += m.index + m[0].length;
              }
            }
          }
          pushAtomic(out, 'forbidden', '', offset + i, offset + end);
          i = end;
          continue;
        }
      }
    }

    if (text.startsWith('==', i)) {
      out.markers.push({ pos: offset + i, charIndex: out.chars.length });
      i += 2;
      continue;
    }

    const emphasis = (() => {
      if (text.startsWith('***', i)) return '***';
      if (text.startsWith('___', i)) return '___';
      if (text.startsWith('**', i)) return '**';
      if (text.startsWith('__', i)) return '__';
      if (text.startsWith('~~', i)) return '~~';
      if (ch === '*' || ch === '_') return ch;
      return null;
    })();
    if (emphasis) {
      const after = text[i + emphasis.length];
      const before = text[i - 1];
      const skipUnderscore = emphasis.startsWith('_') && isWordChar(before);
      if (!isSpace(after) && after && !skipUnderscore) {
        const close = findClosingEmphasis(text, emphasis, i + emphasis.length);
        if (close > i + emphasis.length) {
          const charStart = out.chars.length;
          scanInline(text.slice(i + emphasis.length, close), offset + i + emphasis.length, out);
          const charEnd = out.chars.length;
          if (charEnd > charStart) {
            out.spans.push({
              charStart,
              charEnd,
              outerStart: offset + i,
              outerEnd: offset + close + emphasis.length,
            });
          }
          i = close + emphasis.length;
          continue;
        }
      }
    }

    const entity = ch === '&' ? decodeEntityAt(text, i) : null;
    if (entity) {
      for (const decoded of entity.value) {
        out.chars.push({
          ch: decoded,
          srcStart: offset + i,
          srcEnd: offset + i + entity.length,
        });
      }
      i += entity.length;
      continue;
    }

    out.chars.push({ ch, srcStart: offset + i, srcEnd: offset + i + 1 });
    i += 1;
  }
}

function makeBlock(
  kind: string,
  supported: boolean,
  contentStart: number,
  contentEnd: number,
  lines: Array<{ text: string; start: number; end: number }>,
): ParsedBlock {
  const chars: MappedChar[] = [];
  const tokens: AtomicToken[] = [];
  const markers: InlineMarker[] = [];
  const spans: FormatSpan[] = [];
  const out = { chars, tokens, markers, spans };
  if (supported) {
    for (let idx = 0; idx < lines.length; idx += 1) {
      const line = lines[idx]!;
      if (idx > 0) {
        const prev = lines[idx - 1]!;
        // 多行段落里的软换行：源范围覆盖行尾到下一行起点（可能含 \r\n）
        chars.push({ ch: '\n', srcStart: prev.end, srcEnd: line.start });
      }
      scanInline(line.text, line.start, out);
    }
  } else {
    for (let idx = 0; idx < lines.length; idx += 1) {
      if (idx > 0) chars.push({ ch: '\n', srcStart: lines[idx]!.start, srcEnd: lines[idx]!.start });
      for (let j = 0; j < lines[idx]!.text.length; j += 1) {
        chars.push({ ch: lines[idx]!.text[j]!, srcStart: lines[idx]!.start + j, srcEnd: lines[idx]!.start + j + 1 });
      }
    }
  }
  const block: ParsedBlock = {
    kind,
    supported,
    contentStart,
    contentEnd,
    text: chars.map((c) => c.ch).join(''),
    chars,
    tokens,
    spans,
    highlights: [],
  };
  const markersList = markers.slice().sort((a, b) => a.pos - b.pos);
  for (let m = 0; m + 1 < markersList.length; m += 2) {
    const open = markersList[m]!;
    const close = markersList[m + 1]!;
    if (close.pos <= open.pos) continue;
    const text = chars.slice(open.charIndex, close.charIndex).map((c) => c.ch).join('');
    if (!text.trim()) continue;
    block.highlights.push({
      sourceStart: open.pos,
      sourceEnd: close.pos + 2,
      innerStart: open.pos + 2,
      innerEnd: close.pos,
      charStart: open.charIndex,
      charEnd: close.charIndex,
      text,
      block,
    });
  }

  /* Obsidian 1.14 彩色高亮把颜色 emoji 紧跟在起始 == 后（==🔴文字==）。
     emoji 是语法标记、不是可见文字：从 block.chars 中拿掉，并同步修正
     块内偏移、行内 token/span 与高亮范围；innerStart 推进到 emoji 之后，
     这样删除/改色时切掉起始 == 会把 emoji 一并去掉，不会把 emoji 留在正文。 */
  const stripColorMarker = (h: ParsedHighlight): void => {
    const raw = block.chars.slice(h.charStart, h.charEnd).map((c) => c.ch).join('');
    const emoji = Object.keys(OBSIDIAN_HIGHLIGHT_EMOJIS).find((e) => raw.startsWith(e));
    if (!emoji) return;
    const at = h.charStart;
    const len = emoji.length;
    const removed = block.chars.slice(at, at + len);
    if (removed.length !== len) return;
    const emojiEndSource = removed[removed.length - 1]!.srcEnd;
    block.chars.splice(at, len);
    h.charEnd -= len;
    h.innerStart = emojiEndSource;
    h.color = OBSIDIAN_HIGHLIGHT_EMOJIS[emoji];
    h.emoji = emoji;
    const shift = (v: number): number => (v >= at + len ? v - len : v > at ? at : v);
    for (const token of block.tokens) {
      token.charStart = shift(token.charStart);
      token.charEnd = shift(token.charEnd);
    }
    for (const span of block.spans) {
      span.charStart = shift(span.charStart);
      span.charEnd = shift(span.charEnd);
    }
    for (const other of block.highlights) {
      if (other === h) continue;
      other.charStart = shift(other.charStart);
      other.charEnd = shift(other.charEnd);
    }
  };
  for (const h of block.highlights) stripColorMarker(h);
  for (const h of block.highlights) {
    h.text = block.chars.slice(h.charStart, h.charEnd).map((c) => c.ch).join('');
  }
  block.text = block.chars.map((c) => c.ch).join('');
  block.highlights = block.highlights.filter((h) => h.text.trim().length > 0);
  return block;
}

function isFence(line: string): { fence: string; char: string } | null {
  const m = /^(\s{0,3})(`{3,}|~{3,})(.*)$/.exec(line);
  if (!m) return null;
  const fence = m[2]!;
  if (fence[0] === '`' && m[3]!.includes('`')) return null;
  return { fence, char: fence[0]! };
}

function isTableStart(lines: LineInfo[], idx: number): boolean {
  const cur = lines[idx];
  const next = lines[idx + 1];
  if (!cur || !next) return false;
  if (!cur.text.includes('|')) return false;
  return /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(next.text);
}

function isSpecialBlockStart(lines: LineInfo[], idx: number): boolean {
  const text = lines[idx]!.text;
  if (!text.trim()) return true;
  if (isFence(text)) return true;
  if (/^(?: {4}|\t)/.test(text)) return true;
  if (/^\s{0,3}\$\$/.test(text)) return true;
  if (/^\s{0,3}#{1,6}\s+/.test(text)) return true;
  if (/^\s{0,3}(?:[-*+]|\d+[.)])\s+/.test(text)) return true;
  if (/^\s{0,3}>/.test(text)) return true;
  if (/^\s{0,3}<(?:\!--|\/?[A-Za-z][\w:-]*)/.test(text)) return true;
  if (isTableStart(lines, idx)) return true;
  return false;
}

function stripQuotePrefix(line: string): { contentStart: number; content: string } | null {
  const m = /^(\s{0,3}>\s?)(.*)$/.exec(line);
  if (!m) return null;
  return { contentStart: m[1]!.length, content: m[2]! };
}

function parseBlocks(source: string): ParsedBlock[] {
  const lines = splitLines(source);
  const blocks: ParsedBlock[] = [];
  let i = 0;

  // 跳过开头的 YAML frontmatter（仅文件级）
  if (lines.length && lines[0]!.text.trim() === '---') {
    for (let j = 1; j < lines.length; j += 1) {
      const t = lines[j]!.text.trim();
      if (t === '---' || t === '...') {
        i = j + 1;
        break;
      }
    }
  }

  while (i < lines.length) {
    const line = lines[i]!;
    const text = line.text;
    if (!text.trim()) {
      i += 1;
      continue;
    }

    if (/^(?: {4}|\t)/.test(text)) {
      const codeLines: Array<LineInfo> = [];
      let j = i;
      while (j < lines.length && /^(?: {4}|\t)/.test(lines[j]!.text)) {
        const ln = lines[j]!;
        codeLines.push({ start: ln.start, end: ln.end, text: ln.text });
        j += 1;
      }
      const start = codeLines[0]!.start;
      const end = codeLines[codeLines.length - 1]!.end;
      blocks.push(makeBlock('code', false, start, end, codeLines));
      i = j;
      continue;
    }

    const fence = isFence(text);
    if (fence) {
      const codeLines: Array<LineInfo> = [];
      let j = i + 1;
      while (j < lines.length) {
        const t = lines[j]!.text.trim();
        if (t.startsWith(fence.fence) && new RegExp(`^\\s*${fence.char === '`' ? '`' : '~'}{${fence.fence.length},}\\s*$`).test(t)) {
          break;
        }
        codeLines.push({ start: lines[j]!.start, end: lines[j]!.start + lines[j]!.text.length, text: lines[j]!.text });
        j += 1;
      }
      const start = codeLines[0]?.start ?? line.end;
      const end = codeLines[codeLines.length - 1]?.end ?? line.end;
      blocks.push(makeBlock('code', false, start, end, codeLines));
      i = j < lines.length ? j + 1 : lines.length;
      continue;
    }

    if (/^\s{0,3}\$\$/.test(text)) {
      const openAt = text.indexOf('$$');
      const afterOpen = text.slice(openAt + 2);
      const mathLines: Array<LineInfo> = [{ start: line.start, end: line.end, text }];
      let j = i + 1;
      if (!afterOpen.includes('$$')) {
        while (j < lines.length) {
          const ln = lines[j]!;
          mathLines.push({ start: ln.start, end: ln.end, text: ln.text });
          j += 1;
          if (ln.text.includes('$$')) break;
        }
      }
      const start = mathLines[0]!.start;
      const end = mathLines[mathLines.length - 1]!.end;
      blocks.push(makeBlock('math', false, start, end, mathLines));
      i = j;
      continue;
    }

    if (isTableStart(lines, i)) {
      const tableLines: Array<LineInfo> = [];
      let j = i;
      while (j < lines.length && lines[j]!.text.includes('|') && lines[j]!.text.trim()) {
        tableLines.push({ start: lines[j]!.start, end: lines[j]!.end, text: lines[j]!.text });
        j += 1;
      }
      const start = tableLines[0]!.start;
      const end = tableLines[tableLines.length - 1]!.end;
      blocks.push(makeBlock('table', false, start, end, tableLines));
      i = j;
      continue;
    }

    if (/^\s{0,3}<(?:\!--|\/?[A-Za-z][\w:-]*)/.test(text)) {
      const htmlLines: Array<LineInfo> = [];
      let j = i;
      while (j < lines.length && lines[j]!.text.trim()) {
        const ln = lines[j]!;
        htmlLines.push({ start: ln.start, end: ln.end, text: ln.text });
        j += 1;
      }
      const start = htmlLines[0]!.start;
      const end = htmlLines[htmlLines.length - 1]!.end;
      blocks.push(makeBlock('html', false, start, end, htmlLines));
      i = j;
      continue;
    }

    const heading = /^(\s{0,3}#{1,6}\s+)(.*?)(?:\s+#+\s*)?$/.exec(text);
    if (heading) {
      const prefixLen = heading[1]!.length;
      const content = heading[2] ?? '';
      blocks.push(
        makeBlock(
          'heading',
          true,
          line.start + prefixLen,
          line.start + prefixLen + content.length,
          [{ start: line.start + prefixLen, end: line.start + prefixLen + content.length, text: content }],
        ),
      );
      i += 1;
      continue;
    }

    const list = /^(\s{0,3}(?:[-*+]|\d+[.)])\s+)(\[[ xX]\]\s+)?(.*)$/.exec(text);
    if (list) {
      const prefixLen = list[1]!.length + (list[2]?.length ?? 0);
      const content = list[3] ?? '';
      blocks.push(
        makeBlock(
          'list-item',
          true,
          line.start + prefixLen,
          line.start + prefixLen + content.length,
          [{ start: line.start + prefixLen, end: line.start + prefixLen + content.length, text: content }],
        ),
      );
      i += 1;
      continue;
    }

    const quote = stripQuotePrefix(text);
    if (quote) {
      const contentStart = line.start + quote.contentStart;
      const content = quote.content;
      const isCalloutTitle = /^\[![^\]]+\][+-]?(?:\s.*)?$/.test(content);
      if (isCalloutTitle) {
        blocks.push(
          makeBlock(
            'callout-title',
            false,
            contentStart,
            contentStart + content.length,
            [{ start: contentStart, end: contentStart + content.length, text: content }],
          ),
        );
        i += 1;
        continue;
      }
      if (!content.trim()) {
        i += 1;
        continue;
      }
      const quoteLines: Array<LineInfo> = [];
      let j = i;
      while (j < lines.length) {
        const nextQuote = stripQuotePrefix(lines[j]!.text);
        if (!nextQuote || !nextQuote.content.trim()) break;
        if (/^\[![^\]]+\][+-]?(?:\s.*)?$/.test(nextQuote.content)) break;
        const startAt = lines[j]!.start + nextQuote.contentStart;
        quoteLines.push({
          start: startAt,
          end: startAt + nextQuote.content.length,
          text: nextQuote.content,
        });
        j += 1;
      }
      const start = quoteLines[0]!.start;
      const end = quoteLines[quoteLines.length - 1]!.end;
      blocks.push(makeBlock('blockquote', true, start, end, quoteLines));
      i = j;
      continue;
    }

    // 段落：连续普通行
    const paraLines: Array<{ start: number; end: number; text: string }> = [];
    let j = i;
    while (j < lines.length) {
      if (!lines[j]!.text.trim()) break;
      if (isSpecialBlockStart(lines, j)) break;
      paraLines.push({ start: lines[j]!.start, end: lines[j]!.end, text: lines[j]!.text });
      j += 1;
    }
    if (!paraLines.length) {
      // 无法识别为任何块：整行按不支持处理，避免死循环
      blocks.push(
        makeBlock('html', false, line.start, line.end, [{ start: line.start, end: line.end, text }]),
      );
      i += 1;
      continue;
    }
    const contentStart = paraLines[0]!.start;
    const contentEnd = paraLines[paraLines.length - 1]!.end;
    blocks.push(makeBlock('paragraph', true, contentStart, contentEnd, paraLines));
    i = j;
  }

  return blocks;
}

export function parseNativeHighlights(markdown: string, path = ''): NativeHighlight[] {
  const blocks = parseBlocks(markdown);
  const out: NativeHighlight[] = [];
  let order = 0;
  for (const block of blocks) {
    if (!block.supported) continue;
    for (const h of block.highlights) {
      const before = block.chars.slice(Math.max(0, h.charStart - 30), h.charStart).map((c) => c.ch).join('');
      const after = block.chars.slice(h.charEnd, h.charEnd + 30).map((c) => c.ch).join('');
      out.push({
        id: `${path}:${h.sourceStart}:${h.sourceEnd}`,
        path,
        text: h.text,
        ...(h.color ? { color: h.color } : {}),
        sourceStart: h.sourceStart,
        sourceEnd: h.sourceEnd,
        prefix: before,
        suffix: after,
        order,
      });
      order += 1;
    }
  }
  return out;
}

function fail(code: BaseHighlightErrorCode, detail?: string): BaseHighlightPlanFailure {
  return { ok: false, error: { code, ...(detail ? { detail } : {}) } };
}

function commonSuffix(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n += 1;
  return n;
}

function commonPrefix(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n += 1;
  return n;
}

function findQuoteInBlock(
  block: ParsedBlock,
  quote: string,
  prefix: string,
  suffix: string,
): { start: number; end: number; score: number } | null {
  if (!quote) return null;
  let from = 0;
  let best: { start: number; end: number; score: number } | null = null;
  while (from <= block.text.length) {
    const idx = block.text.indexOf(quote, from);
    if (idx < 0) break;
    const end = idx + quote.length;
    const before = block.text.slice(Math.max(0, idx - prefix.length), idx);
    const after = block.text.slice(end, end + suffix.length);
    const score = commonSuffix(before, prefix) + commonPrefix(after, suffix);
    if (!best || score > best.score) {
      best = { start: idx, end, score };
    }
    from = idx + Math.max(1, quote.length);
  }
  return best;
}

interface MatchedSegment {
  block: ParsedBlock;
  start: number;
  end: number;
  srcStart: number;
  srcEnd: number;
  emoji?: string;
}

function findBlockForSegment(
  blocks: ParsedBlock[],
  segment: BaseSelectionBlock,
): { block: ParsedBlock; start: number; end: number } | BaseHighlightPlanFailure {
  const exact = blocks.filter((b) => b.text === segment.text);
  if (exact.length) {
    const idx = segment.occurrence ?? 0;
    if (idx < 0 || idx >= exact.length) return fail('selectionNotFound', 'block occurrence out of range');
    return { block: exact[idx]!, start: segment.start, end: segment.end };
  }
  const quote = segment.text.slice(segment.start, segment.end);
  if (!quote) return fail('emptySelection');
  const prefix = segment.text.slice(Math.max(0, segment.start - 30), segment.start);
  const suffix = segment.text.slice(segment.end, segment.end + 30);
  const scored: Array<{ block: ParsedBlock; start: number; end: number; score: number }> = [];
  for (const block of blocks) {
    const found = findQuoteInBlock(block, quote, prefix, suffix);
    if (found) scored.push({ block, ...found });
  }
  if (!scored.length) return fail('selectionNotFound');
  scored.sort((a, b) => b.score - a.score);
  if (scored.length > 1 && scored[0]!.score === scored[1]!.score) {
    return fail('ambiguousSelection');
  }
  const chosen = scored[0]!;
  return { block: chosen.block, start: chosen.start, end: chosen.end };
}

function validateSelection(block: ParsedBlock, start: number, end: number): BaseHighlightPlanFailure | null {
  if (start < 0 || end > block.chars.length || start >= end) return fail('selectionNotFound');
  for (const token of block.tokens) {
    const intersects = token.charEnd > start && token.charStart < end;
    if (!intersects) continue;
    if (token.kind === 'forbidden') return fail('unsupportedInline');
    if (start > token.charStart || end < token.charEnd) return fail('partialAtomic');
  }
  return null;
}

function applyBlockEdit(
  content: string,
  contentOffset: number,
  cuts: Array<{ start: number; end: number }>,
  inserts: Array<{ start: number; end: number; emoji?: string }>,
): string {
  const relCuts = cuts
    .map((c) => ({ start: c.start - contentOffset, end: c.end - contentOffset }))
    .filter((c) => c.start >= 0 && c.end <= content.length && c.end > c.start)
    .sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: Array<{ start: number; end: number }> = [];
  for (const cut of relCuts) {
    const last = merged[merged.length - 1];
    if (last && cut.start <= last.end) last.end = Math.max(last.end, cut.end);
    else merged.push({ ...cut });
  }
  const mapPos = (pos: number): number => {
    let shift = 0;
    for (const cut of merged) {
      if (cut.end <= pos) shift += cut.end - cut.start;
      else if (cut.start < pos && pos < cut.end) shift += pos - cut.start;
    }
    return pos - shift;
  };
  let stripped = '';
  let cursor = 0;
  for (const cut of merged) {
    stripped += content.slice(cursor, cut.start);
    cursor = cut.end;
  }
  stripped += content.slice(cursor);

  const points = new Map<number, string>();
  for (const ins of inserts) {
    const s = mapPos(ins.start - contentOffset);
    const e = mapPos(ins.end - contentOffset);
    if (e <= s) continue;
    points.set(s, (points.get(s) ?? '') + '==' + (ins.emoji ?? ''));
    points.set(e, '=='.concat(points.get(e) ?? ''));
  }
  const sorted = [...points.entries()].sort((a, b) => a[0] - b[0]);
  let out = '';
  let at = 0;
  for (const [pos, marker] of sorted) {
    if (pos < at || pos > stripped.length) continue;
    out += stripped.slice(at, pos);
    out += marker;
    at = pos;
  }
  out += stripped.slice(at);
  return out;
}

function resolveSegmentSource(
  block: ParsedBlock,
  start: number,
  end: number,
): { srcStart: number; srcEnd: number } | BaseHighlightPlanFailure {
  const invalid = validateSelection(block, start, end);
  if (invalid) return invalid;
  const chars = block.chars.slice(start, end);
  if (!chars.length) return fail('selectionNotFound');
  let srcStart = chars[0]!.srcStart;
  let srcEnd = chars[chars.length - 1]!.srcEnd;
  for (const span of block.spans) {
    if (start === span.charStart && end > span.charEnd) {
      srcStart = Math.min(srcStart, span.outerStart);
    }
    if (end === span.charEnd && start < span.charStart) {
      srcEnd = Math.max(srcEnd, span.outerEnd);
    }
  }
  if (srcStart >= srcEnd) return fail('selectionNotFound');
  for (const token of block.tokens) {
    if (token.kind === 'forbidden' && token.srcEnd > srcStart && token.srcStart < srcEnd) {
      return fail('unsupportedInline');
    }
  }
  return { srcStart, srcEnd };
}

export function planBaseHighlightToggle(
  markdown: string,
  selection: BaseHighlightSelection,
  mode: 'toggle' | 'add' = 'toggle',
  color?: string,
): BaseHighlightPlanResult {
  const blocks = parseBlocks(markdown);
  const path = selection.path ?? '';
  const hasColor = color !== undefined;
  const colorName: BaseHighlightColorName =
    color && color in BASE_HIGHLIGHT_EMOJI ? (color as BaseHighlightColorName) : 'amber';
  const emoji = BASE_HIGHLIGHT_EMOJI[colorName];
  const matched: MatchedSegment[] = [];

  for (const segment of selection.blocks) {
    if (segment.unsupported) return fail(segment.unsupported);
    const selectedText = segment.text.slice(segment.start, segment.end);
    if (!selectedText.trim()) continue;
    const found = findBlockForSegment(blocks, segment);
    if ('ok' in found) return found;
    if (!found.block.supported) return fail('unsupportedBlock', found.block.kind);
    const range = resolveSegmentSource(found.block, found.start, found.end);
    if ('ok' in range) return range;
    matched.push({
      block: found.block,
      start: found.start,
      end: found.end,
      srcStart: range.srcStart,
      srcEnd: range.srcEnd,
    });
  }

  if (!matched.length) return fail('emptySelection');

  const removedSet = new Set<ParsedHighlight>();
  const additions: MatchedSegment[] = [];

  if (matched.length === 1) {
    const only = matched[0]!;
    const containing = only.block.highlights.find(
      (h) => h.charStart <= only.start && only.end <= h.charEnd,
    );
    if (containing) {
      if (hasColor) {
        /* 点色点：完整落在已有高亮里时改整段高亮的颜色（不是只改选区），
           颜色没变就当作无变化。 */
        const existingColor = containing.color ?? 'amber';
        if (existingColor === colorName) return fail('noChange');
        removedSet.add(containing);
        const range = resolveSegmentSource(only.block, containing.charStart, containing.charEnd);
        if ('ok' in range) return range;
        additions.push({
          block: only.block,
          start: containing.charStart,
          end: containing.charEnd,
          srcStart: range.srcStart,
          srcEnd: range.srcEnd,
          ...(emoji ? { emoji } : {}),
        });
      } else {
        if (mode === 'add') return fail('noChange');
        removedSet.add(containing);
      }
    } else {
      for (const h of only.block.highlights) {
        if (h.charStart < only.end && h.charEnd > only.start) removedSet.add(h);
      }
      additions.push({ ...only, ...(emoji ? { emoji } : {}) });
    }
  } else {
    for (const seg of matched) {
      for (const h of seg.block.highlights) {
        if (h.charStart < seg.end && h.charEnd > seg.start) removedSet.add(h);
      }
      additions.push({ ...seg, ...(emoji ? { emoji } : {}) });
    }
  }

  // 避免选区紧贴已有高亮时生成相邻 `====`：把紧邻的旧高亮一起并入本次包装。
  for (const seg of additions) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const h of seg.block.highlights) {
        if (removedSet.has(h)) continue;
        if (h.charEnd !== seg.start && h.charStart !== seg.end) continue;
        const nextStart = Math.min(seg.start, h.charStart);
        const nextEnd = Math.max(seg.end, h.charEnd);
        const range = resolveSegmentSource(seg.block, nextStart, nextEnd);
        if ('ok' in range) return range;
        seg.start = nextStart;
        seg.end = nextEnd;
        seg.srcStart = range.srcStart;
        seg.srcEnd = range.srcEnd;
        removedSet.add(h);
        changed = true;
      }
    }
  }

  if (!removedSet.size && !additions.length) return fail('noChange');

  const offsets = new Map<
    ParsedBlock,
    { cuts: Array<{ start: number; end: number }>; inserts: Array<{ start: number; end: number; emoji?: string }> }
  >();
  for (const h of removedSet) {
    const entry = offsets.get(h.block) ?? { cuts: [], inserts: [] };
    entry.cuts.push({ start: h.sourceStart, end: h.innerStart });
    entry.cuts.push({ start: h.innerEnd, end: h.sourceEnd });
    offsets.set(h.block, entry);
  }
  for (const seg of additions) {
    const entry = offsets.get(seg.block) ?? { cuts: [], inserts: [] };
    entry.inserts.push({ start: seg.srcStart, end: seg.srcEnd, ...(seg.emoji ? { emoji: seg.emoji } : {}) });
    offsets.set(seg.block, entry);
  }

  const replacements: Array<{ start: number; end: number; content: string }> = [];
  for (const [block, edits] of offsets) {
    if (!block.supported) return fail('unsupportedBlock', block.kind);
    const content = markdown.slice(block.contentStart, block.contentEnd);
    const next = applyBlockEdit(content, block.contentStart, edits.cuts, edits.inserts);
    if (next === content && !edits.inserts.length && !edits.cuts.length) continue;
    replacements.push({ start: block.contentStart, end: block.contentEnd, content: next });
  }
  replacements.sort((a, b) => b.start - a.start);
  let nextMarkdown = markdown;
  for (const rep of replacements) {
    nextMarkdown = nextMarkdown.slice(0, rep.start) + rep.content + nextMarkdown.slice(rep.end);
  }
  if (nextMarkdown === markdown) return fail('noChange');
  return {
    ok: true,
    markdown: nextMarkdown,
    highlights: parseNativeHighlights(nextMarkdown, path),
    removed: removedSet.size,
    added: additions.length,
  };
}


export function planBaseHighlightDelete(
  markdown: string,
  path: string,
  target: { sourceStart: number; sourceEnd: number },
): BaseHighlightPlanResult {
  const blocks = parseBlocks(markdown);
  const existing = parseNativeHighlights(markdown, path).find(
    (h) => h.sourceStart === target.sourceStart && h.sourceEnd === target.sourceEnd,
  );
  if (!existing) return fail('selectionNotFound', 'highlight not found');
  let block: ParsedBlock | undefined;
  let parsed: ParsedHighlight | undefined;
  for (const b of blocks) {
    if (!b.supported || b.contentStart > existing.sourceStart || existing.sourceEnd > b.contentEnd) continue;
    const found = b.highlights.find(
      (h) => h.sourceStart === existing.sourceStart && h.sourceEnd === existing.sourceEnd,
    );
    if (!found) continue;
    block = b;
    parsed = found;
    break;
  }
  if (!block || !parsed) return fail('selectionNotFound', 'highlight block not found');
  const content = markdown.slice(block.contentStart, block.contentEnd);
  const next = applyBlockEdit(
    content,
    block.contentStart,
    [
      { start: existing.sourceStart, end: parsed.innerStart },
      { start: parsed.innerEnd, end: existing.sourceEnd },
    ],
    [],
  );
  const nextMarkdown =
    markdown.slice(0, block.contentStart) + next + markdown.slice(block.contentEnd);
  if (nextMarkdown === markdown) return fail('noChange');
  return {
    ok: true,
    markdown: nextMarkdown,
    highlights: parseNativeHighlights(nextMarkdown, path),
    removed: 1,
    added: 0,
  };
}
