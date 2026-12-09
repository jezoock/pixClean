/**
 * Pure geometry of the viewport (no DOM): zoom, pan, fit, picking and grid lines.
 *
 * The "world" is the plane of the source image, in source pixels. A point of the world appears on the screen (the pane,
 * in CSS pixels, from its top-left corner) at `world * zoom + pan`. A zoom of 1 is 100%: one source pixel is one CSS
 * pixel.
 */
import type { PcTranslator } from '../../i18n';

export interface View {
  /** Screen pixels per world pixel (1 is 100%). */
  zoom: number;
  /** Screen position of the world origin, in CSS pixels. */
  panX: number;
  panY: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 256;

/** The steps of the + and − buttons. */
export const ZOOM_STEPS: readonly number[] = [0.05, 0.1, 0.125, 0.25, 0.5, 1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128, 192, 256];

export function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}

export function worldToScreen(view: View, world: Point): Point {
  return { x: world.x * view.zoom + view.panX, y: world.y * view.zoom + view.panY };
}

export function screenToWorld(view: View, screen: Point): Point {
  return { x: (screen.x - view.panX) / view.zoom, y: (screen.y - view.panY) / view.zoom };
}

/** The view at another zoom that keeps the world point under `anchor` (a screen point) where it is. */
export function zoomAt(view: View, zoom: number, anchor: Point): View {
  const next = clampZoom(zoom);
  const world = screenToWorld(view, anchor);
  return { zoom: next, panX: anchor.x - world.x * next, panY: anchor.y - world.y * next };
}

/** The view zoomed by a factor around `anchor`. */
export function zoomByAt(view: View, factor: number, anchor: Point): View {
  return zoomAt(view, view.zoom * factor, anchor);
}

export function panBy(view: View, dx: number, dy: number): View {
  return { zoom: view.zoom, panX: view.panX + dx, panY: view.panY + dy };
}

/** The view that centres the content in the pane at a given zoom. */
export function centerView(content: Size, pane: Size, zoom: number): View {
  const next = clampZoom(zoom);
  return { zoom: next, panX: (pane.width - content.width * next) / 2, panY: (pane.height - content.height * next) / 2 };
}

/** The largest zoom at which the whole content fits in the pane (minus `padding` on each side), centred. */
export function fitView(content: Size, pane: Size, padding = 16): View {
  if (content.width <= 0 || content.height <= 0 || pane.width <= 0 || pane.height <= 0) return { zoom: 1, panX: 0, panY: 0 };
  const availableWidth = Math.max(1, pane.width - padding * 2);
  const availableHeight = Math.max(1, pane.height - padding * 2);
  const zoom = Math.min(availableWidth / content.width, availableHeight / content.height);
  return centerView(content, pane, zoom);
}

/** 100%: one source pixel per CSS pixel, centred. */
export function actualSizeView(content: Size, pane: Size): View {
  return centerView(content, pane, 1);
}

const EPSILON = 1e-6;

/** The next zoom step above (`direction` 1) or below (−1) the zoom, within the limits. */
export function stepZoom(zoom: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find(step => step > zoom * (1 + EPSILON)) ?? MAX_ZOOM;
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) {
    if (ZOOM_STEPS[i] < zoom * (1 - EPSILON)) return ZOOM_STEPS[i];
  }
  return MIN_ZOOM;
}

/** The zoom factor of a wheel event. A pinch on a trackpad arrives as a wheel event with `ctrlKey`: finer deltas. */
export function wheelZoomFactor(deltaY: number, deltaMode: number, ctrlKey: boolean): number {
  // deltaMode 1 is lines, 2 is pages: bring both to pixels.
  const pixels = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 100 : deltaY;
  const speed = ctrlKey ? 0.01 : 0.0015;
  // Bounded, so that one huge event does not jump to the limit.
  const clamped = Math.max(-240, Math.min(240, pixels));
  return Math.exp(-clamped * speed);
}

/** The view of a pinch: the zoom follows the distance of the two fingers, the content follows their middle. */
export function pinchView(start: View, startMiddle: Point, startDistance: number, middle: Point, distance: number): View {
  if (startDistance <= 0) return start;
  const zoom = clampZoom((start.zoom * distance) / startDistance);
  const world = screenToWorld(start, startMiddle);
  return { zoom, panX: middle.x - world.x * zoom, panY: middle.y - world.y * zoom };
}

/**
 * Keeps the content from being lost: at least `keep` CSS pixels of it stay inside the pane, on each axis.
 */
export function clampPan(view: View, content: Size, pane: Size, keep = 48): View {
  const width = content.width * view.zoom;
  const height = content.height * view.zoom;
  const keepX = Math.min(keep, width, pane.width);
  const keepY = Math.min(keep, height, pane.height);
  return {
    zoom: view.zoom,
    panX: Math.min(pane.width - keepX, Math.max(keepX - width, view.panX)),
    panY: Math.min(pane.height - keepY, Math.max(keepY - height, view.panY)),
  };
}

/** The cell of an image under a world point (`origin` and `cell` give the image place in the world), or `null` outside. */
export function pixelAt(world: Point, origin: Point, cell: number, columns: number, rows: number): Point | null {
  if (!(cell > 0)) return null;
  const x = Math.floor((world.x - origin.x) / cell);
  const y = Math.floor((world.y - origin.y) / cell);
  if (x < 0 || y < 0 || x >= columns || y >= rows) return null;
  return { x, y };
}

/**
 * The positions of the grid lines `start + k * step` (k an integer) in `[from, to]`, in order. Returns an empty list
 * when there would be more than `limit` lines (a grid too dense to read).
 */
export function gridLines(start: number, step: number, from: number, to: number, limit = 4000): number[] {
  if (!(step > 0) || !(to >= from)) return [];
  const first = Math.ceil((from - start) / step);
  const last = Math.floor((to - start) / step);
  if (last - first + 1 > limit) return [];
  const lines: number[] = [];
  for (let k = first; k <= last; k++) lines.push(start + k * step);
  return lines;
}

/** Moves the divider of the split view, as a fraction of the pane width kept in [0, 1]. */
export function splitFromPointer(pointerX: number, paneWidth: number): number {
  if (!(paneWidth > 0)) return 0.5;
  return Math.min(1, Math.max(0, pointerX / paneWidth));
}

/** The distance and the middle of two points. */
export function pairMetrics(a: Point, b: Point): { distance: number; middle: Point } {
  return { distance: Math.hypot(b.x - a.x, b.y - a.y), middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
}

/** A zoom as a percentage label in the language of `tr` (`100 %`, `12,5 %` in French; `12.5%` in English). */
export function formatZoom(zoom: number, tr: PcTranslator): string {
  const percent = zoom * 100;
  // No thousands separator: `6400 %` reads better than `6 400 %` in a narrow label.
  const value = tr.number(percent >= 100 ? Math.round(percent) : Math.round(percent * 10) / 10, { maximumFractionDigits: 1, useGrouping: false });
  return tr.t('format.percent', { value });
}

/** A grid of source pixels per logical pixel and a phase, as the engine detects it. */
export interface GridLike {
  pixelSize: number;
  offsetX: number;
  offsetY: number;
}

/**
 * Where the result sits in the source plane. The grid of the engine when there is a valid one; otherwise the result is
 * stretched over the whole source (one logical pixel is `source / result` source pixels), so that it still lines up.
 */
export function resolveGrid(grid: GridLike | undefined, source: Size, resultColumns: number): GridLike {
  if (grid && grid.pixelSize > 0 && Number.isFinite(grid.pixelSize) && Number.isFinite(grid.offsetX) && Number.isFinite(grid.offsetY)) return grid;
  return { pixelSize: resultColumns > 0 ? source.width / resultColumns : 1, offsetX: 0, offsetY: 0 };
}

/**
 * The pixels a highlight of one palette entry leaves as they are, as an RGBA mask for `destination-out`: opaque (alpha 255)
 * where the pixel uses the entry, or is transparent (-1; there is nothing to dim there), transparent elsewhere.
 */
export function highlightClearMask(indices: ArrayLike<number>, index: number): Uint8ClampedArray {
  const mask = new Uint8ClampedArray(indices.length * 4);
  for (let i = 0; i < indices.length; i++) if (indices[i] === index || indices[i] < 0) mask[i * 4 + 3] = 255;
  return mask;
}
