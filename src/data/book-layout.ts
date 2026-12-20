/* ============================================================
 * bz-reader · 按书排版（data/book-layout.ts）
 *
 * 阅读页排版面板调过的那本书独立于设置页全局排版：
 *   · 第一次调整时把当时整套全局值固化成本书快照，再套上改动；
 *   · 没快照的书继续走设置页全局（桌面 / 手机各一份）；
 *   · 恢复 = 清掉本书快照，回到全局。
 *
 * 这里只有纯函数与类型，不 import store / plugin：打开书、壳层面板、
 * 数据清洗都调同一份规则，不会出现「面板看的是这一份、渲染用另一份」。
 * ============================================================ */
import {
  DEFAULT_PREFS,
  FONT_FAMILIES,
  FONT_SIZE_RANGE,
  LINE_HEIGHT_RANGE,
  MARGIN_RANGE,
  normalizePrefs,
  type ColumnCount,
  type FlowMode,
  type FontFamilyName,
  type LayoutMode,
  type ReaderPrefs,
  type TextAlign,
} from './prefs';
import type { PdfZoomMode } from '../engine/pdf/fit';

/** 阅读页排版面板里的八项；设置页其它偏好不按书分 */
export const TYPOGRAPHY_KEYS = [
  'fontSize',
  'lineHeight',
  'margin',
  'fontFamily',
  'align',
  'layout',
  'columns',
  'flow',
] as const;

export type TypographyKey = (typeof TYPOGRAPHY_KEYS)[number];

/** 一本书的整套排版值（固化后的快照） */
export type BookTypography = Pick<ReaderPrefs, TypographyKey>;

/** 磁盘上/内存里允许缺项（旧数据、手改、只写一部分的脏数据） */
export type TypographyOverride = Partial<BookTypography>;

/** 按平台各存一份：桌面调的不影响手机上开同一本书 */
export interface BookTypographyState {
  desktop?: TypographyOverride;
  mobile?: TypographyOverride;
}

/** 本书 PDF 版面快照（旧数据只有 rotation / spread） */
export interface PdfBookView {
  rotation: number;
  spread: boolean;
  zoom?: PdfZoomMode;
  flow?: FlowMode;
}

const PDF_ZOOMS: readonly PdfZoomMode[] = ['auto', 'width', 'page', 'actual'];

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function finite(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/** 只认白名单里的键；越界夹回、非法枚举丢弃 */
export function normalizeTypographyPatch(raw: unknown): TypographyOverride {
  if (!isObj(raw)) return {};
  const out: TypographyOverride = {};
  const fontSize = finite(raw.fontSize);
  if (fontSize !== undefined) out.fontSize = Math.round(clamp(fontSize, FONT_SIZE_RANGE.min, FONT_SIZE_RANGE.max));
  const lineHeight = finite(raw.lineHeight);
  if (lineHeight !== undefined) {
    const lo = LINE_HEIGHT_RANGE.min;
    const hi = LINE_HEIGHT_RANGE.max;
    out.lineHeight = Math.round(clamp(lineHeight, lo, hi) * 20) / 20;
  }
  const margin = finite(raw.margin);
  if (margin !== undefined) out.margin = Math.round(clamp(margin, MARGIN_RANGE.min, MARGIN_RANGE.max));
  if (FONT_FAMILIES.some((f) => f.value === raw.fontFamily)) out.fontFamily = raw.fontFamily as FontFamilyName;
  if (raw.align === 'left' || raw.align === 'justify') out.align = raw.align as TextAlign;
  if (raw.layout === 'horizontal' || raw.layout === 'vertical') out.layout = raw.layout as LayoutMode;
  if (raw.columns === 1 || raw.columns === 2) out.columns = raw.columns as ColumnCount;
  if (raw.flow === 'paged' || raw.flow === 'scroll') out.flow = raw.flow as FlowMode;
  return out;
}

/** 当前全局排版 → 整套快照（八项全有） */
export function typographySnapshot(prefs: ReaderPrefs): BookTypography {
  return {
    fontSize: prefs.fontSize,
    lineHeight: prefs.lineHeight,
    margin: prefs.margin,
    fontFamily: prefs.fontFamily,
    align: prefs.align,
    layout: prefs.layout,
    columns: prefs.columns,
    flow: prefs.flow,
  };
}

/**
 * 第一次调整：以当时全局整套值为底，套上本次改动并夹范围。
 * 之后这本书就是独立快照，设置页再改全局不会影响它。
 */
export function freezeBookTypography(prefs: ReaderPrefs, patch: TypographyOverride): BookTypography {
  const next = normalizePrefs({ ...prefs, ...normalizeTypographyPatch(patch) });
  return typographySnapshot(next);
}

/** 有快照就用快照覆盖八项，其余偏好照旧取全局；没快照原样返回一份副本 */
export function applyBookTypography(
  prefs: ReaderPrefs,
  override: unknown,
): ReaderPrefs {
  const clean = normalizeTypographyPatch(override);
  if (!Object.keys(clean).length) return { ...prefs };
  return { ...prefs, ...clean };
}

/** 忽略空槽：任何合法项都没有的槽位不保留，避免白占一个「有覆盖」标记 */
export function normalizeBookTypographyState(raw: unknown): BookTypographyState | undefined {
  if (!isObj(raw)) return undefined;
  const out: BookTypographyState = {};
  for (const slot of ['desktop', 'mobile'] as const) {
    const clean = normalizeTypographyPatch(raw[slot]);
    if (Object.keys(clean).length) out[slot] = clean;
  }
  return out.desktop || out.mobile ? out : undefined;
}

/** 当前平台槽名：和应用取全局偏好的口径一致（isMobileEnv） */
export function typographySlot(mobile: boolean): 'desktop' | 'mobile' {
  return mobile ? 'mobile' : 'desktop';
}

/** 这本书在当前平台有没有已固化的排版 */
export function hasBookTypography(
  book: { typography?: unknown } | null | undefined,
  mobile: boolean,
): boolean {
  if (!book?.typography || !isObj(book.typography)) return false;
  const slot = book.typography[typographySlot(mobile)];
  return !!slot && Object.keys(normalizeTypographyPatch(slot)).length > 0;
}

/** 旧/新 pdfView 归一：角度按 90 取整，未知档位丢掉 */
export function normalizePdfView(raw: unknown): PdfBookView | undefined {
  if (!isObj(raw)) return undefined;
  const r = finite(raw.rotation) ?? 0;
  const rotation = (((Math.round(r / 90) * 90) % 360) + 360) % 360;
  const out: PdfBookView = { rotation, spread: raw.spread === true };
  if (PDF_ZOOMS.includes(raw.zoom as PdfZoomMode)) out.zoom = raw.zoom as PdfZoomMode;
  if (raw.flow === 'paged' || raw.flow === 'scroll') out.flow = raw.flow;
  return out;
}

/** 一本书能参与「按书排版」的最小形状（避免和 schema 互相 import） */
export interface BookLayoutTarget {
  fileRef?: { format?: string };
  typography?: unknown;
  pdfView?: unknown;
}

/**
 * 渲染/面板用的「这本书实际生效的偏好」：
 *   · EPUB/TXT/剪藏本：当前平台的书级排版快照盖住全局八项；
 *   · PDF：pdfView 里固化的单双页 / 缩放档 / 翻页盖住全局（旋转由视图本身读）；
 *   · 其它字段（朗读、强调色、页码、常亮…）全部照旧取全局。
 */
export function withBookLayout(
  prefs: ReaderPrefs,
  book: BookLayoutTarget | null | undefined,
  mobile: boolean,
): ReaderPrefs {
  let out = prefs;
  if (book?.typography && isObj(book.typography)) {
    const slot = book.typography[typographySlot(mobile)];
    if (slot) out = applyBookTypography(out, slot);
  }
  if (book?.fileRef?.format === 'pdf' && book.pdfView) {
    const pv = normalizePdfView(book.pdfView);
    if (pv) {
      out = { ...out, pdfSpread: pv.spread };
      if (pv.zoom) out = { ...out, pdfZoom: pv.zoom };
      if (pv.flow) out = { ...out, pdfFlow: pv.flow };
    }
  }
  return out;
}

/** 默认值只在这里引用一次，防测试/调用顺序改动默认值后漂移 */
export const DEFAULT_BOOK_TYPOGRAPHY: BookTypography = typographySnapshot(DEFAULT_PREFS);
