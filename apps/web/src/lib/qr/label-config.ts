/**
 * QR label layout configuration.
 * Shared between the client designer and server PDF generator — no framework imports.
 */

export interface LabelDimension {
  width: number; // mm
  height: number; // mm
}

export type TextAlign = "left" | "center" | "right";
export type TextVerticalAlign = "start" | "center" | "end";
export type TextPosition = "right" | "left" | "above" | "below";
export type LabelOrientation = "landscape" | "portrait";
export type LogoBackgroundStyle = "brand" | "circle" | "square";
export type TextLineSource = "custom" | "field";
export type TextCaseTransform = "none" | "upper" | "lower" | "title";
export type QrFrameShape = "square" | "circle";
export type QrDotStyle =
  | "square"
  | "dots"
  | "rounded"
  | "classy"
  | "classy-rounded"
  | "extra-rounded";
export type QrCornerSquareStyle =
  | "square"
  | "dot"
  | "extra-rounded"
  | "dots"
  | "rounded"
  | "classy"
  | "classy-rounded";
export type QrCornerDotStyle =
  | "dot"
  | "square"
  | "dots"
  | "rounded"
  | "classy"
  | "classy-rounded"
  | "extra-rounded";
export type EdgeLineStyle = "solid" | "dotted" | "dashed";

/**
 * A single printable line on the label.
 *
 * `source: "custom"` — the user types arbitrary text (customText), case is
 * exactly what they typed.
 * `source: "field"` — the line is bound to a data field supplied by the
 * caller (e.g. location name, location code, QR token, scan URL); the
 * caseTransform controls how that field's value is rendered, since the
 * underlying data may not already be in the desired case.
 */
export interface TextLineConfig {
  id: string;
  source: TextLineSource;
  customText: string;
  fieldKey: string;
  caseTransform: TextCaseTransform;
  /** Font size in PDF points */
  size: number;
  bold: boolean;
  align: TextAlign;
}

export interface QrStyleConfig {
  frameShape: QrFrameShape;
  dotStyle: QrDotStyle;
  cornerSquareStyle: QrCornerSquareStyle;
  cornerDotStyle: QrCornerDotStyle;
}

export interface EdgeGuideConfig {
  show: boolean;
  thickness: number;
  style: EdgeLineStyle;
  color: string;
  opacity: number;
}

export type LabelFooterSize = "small" | "medium" | "large";
/** QR position across the label: left/centre/right when portrait, top/centre/bottom when landscape. */
export type QrAlign = "start" | "center" | "end";

export interface LabelFooterConfig {
  show: boolean;
  /** Missing in layouts saved before it existed: "small". */
  size?: LabelFooterSize;
}

export type ZplPrintSpeed = 2 | 3 | 4 | 5;
export type ZplMediaType = "printer" | "transfer" | "direct";

/**
 * Thermal printer settings sent with ZPL labels. Large solid areas (the QR)
 * print unevenly at the printer's default high speed; slower speed and a
 * higher darkness give solid black. Ignored by the PDF output.
 */
export interface ZplPrintSettings {
  /** Print speed in inches per second (^PR). */
  speed: ZplPrintSpeed;
  /** Absolute darkness 0–30 (~SD), or null to keep the printer's setting. */
  darkness: number | null;
  /** Thermal transfer (ribbon) or direct thermal (^MT), or keep the printer's mode. */
  media: ZplMediaType;
  /**
   * How many labels go on one physical label, stacked top to bottom and cut
   * apart afterwards (e.g. 4 shelf labels on one 50×70 label). Each one gets
   * an equal strip with the QR beside its text. Missing in layouts saved
   * before it existed: 1.
   */
  perLabel?: number;
}

export const ZPL_MAX_PER_LABEL = 6;

export const DEFAULT_ZPL_PRINT: ZplPrintSettings = {
  speed: 2,
  darkness: null,
  media: "printer",
  perLabel: 1,
};

/** How many labels one physical ZPL label holds (1 for older layouts). */
export function zplPerLabel(config: Pick<LabelConfig, "zpl">): number {
  const value = Math.floor(config.zpl?.perLabel ?? 1);
  return Math.min(ZPL_MAX_PER_LABEL, Math.max(1, Number.isFinite(value) ? value : 1));
}

/** The label's ZPL print settings, filled in with defaults for older layouts. */
export function zplPrintSettings(config: Pick<LabelConfig, "zpl">): ZplPrintSettings {
  return { ...DEFAULT_ZPL_PRINT, ...config.zpl };
}

export interface LabelConfig {
  dimension: LabelDimension;
  orientation: LabelOrientation;
  /** Overlay the Ambra logo in the QR centre */
  includeLogo: boolean;
  /** White clearance shape rendered behind the centre logo */
  logoBackgroundStyle: LogoBackgroundStyle;
  /** QR image fraction of the controlling content axis (height in landscape, width in portrait). */
  qrHeightRatio: number;
  qrStyle: QrStyleConfig;
  showBorder: boolean;
  outerPaddingMm: number;
  innerPaddingMm: number;
  textPosition: TextPosition;
  textVerticalAlign: TextVerticalAlign;
  textLines: TextLineConfig[];
  edgeGuides: EdgeGuideConfig;
  footer: LabelFooterConfig;
  /** Missing in layouts saved before it existed: "center". */
  qrAlign?: QrAlign;
  /** ZPL only; missing in layouts saved before it existed. */
  zpl?: ZplPrintSettings;
}

export interface GridSpec {
  cols: number;
  rows: number;
  perPage: number;
}

export const A4_W_MM = 210;
export const A4_H_MM = 297;
export const GRID_MARGIN_MM = 5;
export const MAX_TEXT_LINES = 8;

/**
 * Canonical field keys callers can bind a text line to. Every LabelDesigner
 * caller maps its own data onto these keys when building export items
 * (e.g. QR codes use their `.label` for "primary"; locations use their
 * `.name`). Keeps DEFAULT_LABEL_CONFIG meaningful across all label contexts.
 */
export const PRIMARY_FIELD_KEY = "primary";
export const SECONDARY_FIELD_KEY = "secondary";
export const TOKEN_FIELD_KEY = "token";
export const SCAN_URL_FIELD_KEY = "scanUrl";

export function applyCaseTransform(text: string, transform: TextCaseTransform): string {
  switch (transform) {
    case "upper":
      return text.toUpperCase();
    case "lower":
      return text.toLowerCase();
    case "title":
      return text.replace(/\w\S*/g, (word) => word[0].toUpperCase() + word.slice(1).toLowerCase());
    default:
      return text;
  }
}

function makeTextLine(
  partial: Partial<TextLineConfig> & Pick<TextLineConfig, "id">
): TextLineConfig {
  return {
    source: "custom",
    customText: "",
    fieldKey: "",
    caseTransform: "none",
    size: 6,
    bold: false,
    align: "left",
    ...partial,
  };
}

export function createTextLine(
  overrides: Partial<Omit<TextLineConfig, "id">> = {}
): TextLineConfig {
  return makeTextLine({ id: crypto.randomUUID(), ...overrides });
}

export interface LabelPreset {
  label: string;
  dim: LabelDimension;
}

export const LABEL_PRESETS: readonly LabelPreset[] = [
  { label: "30×20", dim: { width: 30, height: 20 } },
  { label: "50×30", dim: { width: 50, height: 30 } },
  { label: "70×40", dim: { width: 70, height: 40 } },
  { label: "100×60", dim: { width: 100, height: 60 } },
];

export function getEffectiveLabelDimension(config: LabelConfig): LabelDimension {
  return config.dimension;
}

export function computeGrid(dim: LabelDimension): GridSpec {
  const usableW = A4_W_MM - GRID_MARGIN_MM * 2;
  const usableH = A4_H_MM - GRID_MARGIN_MM * 2;
  const cols = Math.max(1, Math.floor(usableW / dim.width));
  const rows = Math.max(1, Math.floor(usableH / dim.height));
  return { cols, rows, perPage: cols * rows };
}

export const DEFAULT_LABEL_CONFIG: LabelConfig = {
  dimension: { width: 50, height: 30 },
  orientation: "landscape",
  includeLogo: true,
  logoBackgroundStyle: "brand",
  qrHeightRatio: 1,
  qrStyle: {
    frameShape: "square",
    dotStyle: "rounded",
    cornerSquareStyle: "extra-rounded",
    cornerDotStyle: "dot",
  },
  showBorder: true,
  outerPaddingMm: 1.5,
  innerPaddingMm: 1.5,
  textPosition: "right",
  textVerticalAlign: "center",
  textLines: [
    makeTextLine({
      id: "default-primary",
      source: "field",
      fieldKey: PRIMARY_FIELD_KEY,
      size: 7,
      bold: true,
    }),
    makeTextLine({
      id: "default-secondary",
      source: "field",
      fieldKey: SECONDARY_FIELD_KEY,
      size: 6,
    }),
  ],
  edgeGuides: {
    show: true,
    thickness: 0.5,
    style: "dashed",
    color: "#94a3b8",
    opacity: 0.9,
  },
  footer: {
    show: true,
  },
};

export function getAllowedTextPositions(
  orientation: LabelOrientation
): readonly [TextPosition, TextPosition] {
  return orientation === "portrait" ? ["above", "below"] : ["right", "left"];
}
