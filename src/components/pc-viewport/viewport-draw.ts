import type { GridGeometry } from '../../engine';
import { meanBand, visibleBounds } from './grid-geometry';
import type { CellRect } from './grid-geometry';
import { gridLines } from './viewport-math';
import type { Point, View } from './viewport-math';

/** One image of the viewport, placed in the world (the plane of the source, in source pixels). */
export interface DrawLayer {
  image: CanvasImageSource & { width: number; height: number };
  /** World position of the top-left corner of the image. */
  origin: Point;
  /** World size of one pixel of the image (source pixels per image pixel). */
  cell: number;
  /** Screen range (CSS pixels, from the left of the pane) the layer is drawn in; all of the pane by default. */
  clip?: { from: number; to: number };
  /** The grid lines, drawn over the image: each image pixel boundary when `cell` is the step. */
  grid?: { color: string; step: number; startX: number; startY: number };
  /**
   * The real cells of a multi-pass grid (in the world, the plane of the source), drawn instead of `grid`: the column and
   * row boundaries, or each cell's own rectangle for free cells. The columns and rows inserted to keep the ratio are tinted.
   */
  lattice?: { color: string; insertedColor: string; geometry: GridGeometry };
  /** An image pixel to outline (the one under the cursor). */
  highlight?: Point | null;
  /** A rectangle of the world to outline instead of `highlight` (the cell under the cursor on a multi-pass grid). */
  highlightRect?: CellRect | null;
  /** A same-size image drawn over the image, to dim the pixels outside a highlighted palette entry. */
  dim?: CanvasImageSource | null;
}

export interface DrawColors {
  checkerA: string;
  checkerB: string;
  highlight: string;
  highlightContrast: string;
  /** The veil over the pixels that are not the highlighted palette entry. */
  dim: string;
}

export interface DrawOptions {
  context: CanvasRenderingContext2D;
  /** Size of the pane in CSS pixels. */
  width: number;
  height: number;
  dpr: number;
  view: View;
  layers: readonly DrawLayer[];
  colors: DrawColors;
  /** Size of a square of the checkerboard behind the images, in CSS pixels. */
  checkerSize: number;
}

/** Below this screen step (CSS pixels) the grid is too dense to read and is not drawn. */
export const MIN_GRID_STEP = 5;

const patterns = new WeakMap<CanvasRenderingContext2D, { key: string; pattern: CanvasPattern }>();

function checkerPattern(context: CanvasRenderingContext2D, a: string, b: string, size: number): CanvasPattern | null {
  const key = `${a}|${b}|${size}`;
  const cached = patterns.get(context);
  if (cached?.key === key) return cached.pattern;
  const tile = document.createElement('canvas');
  tile.width = tile.height = size * 2;
  const tileContext = tile.getContext('2d');
  if (!tileContext) return null;
  tileContext.fillStyle = a;
  tileContext.fillRect(0, 0, size * 2, size * 2);
  tileContext.fillStyle = b;
  tileContext.fillRect(0, 0, size, size);
  tileContext.fillRect(size, size, size, size);
  const pattern = context.createPattern(tile, 'repeat');
  if (pattern) patterns.set(context, { key, pattern });
  return pattern;
}

/**
 * Draws the layers of a pane: a checkerboard behind each image, the image with nearest-neighbour sampling (crisp at any
 * zoom), its grid, and the outlined pixel. The canvas backing store is `width * dpr` by `height * dpr`; every edge is
 * snapped to device pixels.
 */
export function drawPane(options: DrawOptions): void {
  const { context, width, height, dpr, view, layers, colors, checkerSize } = options;
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, width * dpr, height * dpr);
  context.imageSmoothingEnabled = false;

  for (const layer of layers) {
    const from = Math.max(0, layer.clip?.from ?? 0);
    const to = Math.min(width, layer.clip?.to ?? width);
    if (to <= from) continue;

    const scale = view.zoom * layer.cell;
    const left = layer.origin.x * view.zoom + view.panX;
    const top = layer.origin.y * view.zoom + view.panY;
    const imageWidth = layer.image.width;
    const imageHeight = layer.image.height;

    // The visible part of the image, in image pixels (whole pixels, so that edges are exact).
    const firstX = Math.max(0, Math.floor((from - left) / scale));
    const lastX = Math.min(imageWidth, Math.ceil((to - left) / scale));
    const firstY = Math.max(0, Math.floor((0 - top) / scale));
    const lastY = Math.min(imageHeight, Math.ceil((height - top) / scale));
    if (lastX <= firstX || lastY <= firstY) continue;

    context.save();
    context.beginPath();
    context.rect(from * dpr, 0, (to - from) * dpr, height * dpr);
    context.clip();

    // Snap the destination rectangle to device pixels.
    const destLeft = Math.round((left + firstX * scale) * dpr);
    const destTop = Math.round((top + firstY * scale) * dpr);
    const destRight = Math.round((left + lastX * scale) * dpr);
    const destBottom = Math.round((top + lastY * scale) * dpr);

    // Checkerboard, anchored at the image corner.
    const pattern = checkerPattern(context, colors.checkerA, colors.checkerB, Math.max(2, Math.round(checkerSize * dpr)));
    if (pattern) {
      context.save();
      context.translate(Math.round(left * dpr), Math.round(top * dpr));
      context.fillStyle = pattern;
      context.fillRect(destLeft - Math.round(left * dpr), destTop - Math.round(top * dpr), destRight - destLeft, destBottom - destTop);
      context.restore();
    }

    context.drawImage(layer.image, firstX, firstY, lastX - firstX, lastY - firstY, destLeft, destTop, destRight - destLeft, destBottom - destTop);
    if (layer.dim) context.drawImage(layer.dim, firstX, firstY, lastX - firstX, lastY - firstY, destLeft, destTop, destRight - destLeft, destBottom - destTop);

    if (layer.lattice) drawLattice(context, layer.lattice, view, dpr, { from, to, height }, { destLeft, destTop, destRight, destBottom });
    else if (layer.grid) drawGrid(context, layer, view, dpr, { from, to, height }, { destLeft, destTop, destRight, destBottom });
    if (layer.highlightRect) drawOutline(context, rectToScreen(layer.highlightRect, view), dpr, colors);
    else if (layer.highlight) drawHighlight(context, layer, scale, left, top, dpr, colors);
    context.restore();
  }
}

function drawGrid(
  context: CanvasRenderingContext2D,
  layer: DrawLayer,
  view: View,
  dpr: number,
  pane: { from: number; to: number; height: number },
  box: { destLeft: number; destTop: number; destRight: number; destBottom: number },
): void {
  const { step, startX, startY, color } = layer.grid!;
  if (step * view.zoom < MIN_GRID_STEP) return;
  context.fillStyle = color;
  const thickness = Math.max(1, Math.round(dpr * 0.75));

  // Vertical lines (world x), within the image and the clip.
  const worldFrom = (Math.max(pane.from, box.destLeft / dpr) - view.panX) / view.zoom;
  const worldTo = (Math.min(pane.to, box.destRight / dpr) - view.panX) / view.zoom;
  for (const x of gridLines(startX, step, worldFrom, worldTo)) {
    const device = Math.round((x * view.zoom + view.panX) * dpr);
    context.fillRect(device, box.destTop, thickness, box.destBottom - box.destTop);
  }
  const worldTop = (Math.max(0, box.destTop / dpr) - view.panY) / view.zoom;
  const worldBottom = (Math.min(pane.height, box.destBottom / dpr) - view.panY) / view.zoom;
  for (const y of gridLines(startY, step, worldTop, worldBottom)) {
    const device = Math.round((y * view.zoom + view.panY) * dpr);
    context.fillRect(Math.max(box.destLeft, pane.from * dpr), device, Math.min(box.destRight, pane.to * dpr) - Math.max(box.destLeft, pane.from * dpr), thickness);
  }
}

/** A rectangle of the world on the screen (CSS pixels). */
function rectToScreen(rect: CellRect, view: View): CellRect {
  return { x0: rect.x0 * view.zoom + view.panX, y0: rect.y0 * view.zoom + view.panY, x1: rect.x1 * view.zoom + view.panX, y1: rect.y1 * view.zoom + view.panY };
}

/**
 * The cells of a multi-pass grid. Not drawn when its cells are, on average, too small on the screen to read (as a
 * uniform grid). Edges are snapped to device pixels.
 */
function drawLattice(
  context: CanvasRenderingContext2D,
  lattice: NonNullable<DrawLayer['lattice']>,
  view: View,
  dpr: number,
  pane: { from: number; to: number; height: number },
  box: { destLeft: number; destTop: number; destRight: number; destBottom: number },
): void {
  const { geometry, color, insertedColor } = lattice;
  const { xs, ys } = geometry;
  if (Math.min(meanBand(xs), meanBand(ys)) * view.zoom < MIN_GRID_STEP) return;
  const thickness = Math.max(1, Math.round(dpr * 0.75));
  const deviceX = (x: number) => Math.round((x * view.zoom + view.panX) * dpr);
  const deviceY = (y: number) => Math.round((y * view.zoom + view.panY) * dpr);
  const left = Math.max(box.destLeft, Math.round(pane.from * dpr));
  const right = Math.min(box.destRight, Math.round(pane.to * dpr));
  const top = Math.max(0, box.destTop);
  const bottom = Math.min(Math.round(pane.height * dpr), box.destBottom);
  if (right <= left || bottom <= top) return;
  // The visible part, in world coordinates.
  const worldLeft = (left / dpr - view.panX) / view.zoom;
  const worldRight = (right / dpr - view.panX) / view.zoom;
  const worldTop = (top / dpr - view.panY) / view.zoom;
  const worldBottom = (bottom / dpr - view.panY) / view.zoom;

  // The inserted columns and rows (copies of their neighbour), tinted under the lines.
  context.fillStyle = insertedColor;
  for (const gx of geometry.insertedColumns) {
    const x0 = Math.max(left, deviceX(xs[gx]));
    const x1 = Math.min(right, deviceX(xs[gx + 1]));
    if (x1 > x0) context.fillRect(x0, top, x1 - x0, bottom - top);
  }
  for (const gy of geometry.insertedRows) {
    const y0 = Math.max(top, deviceY(ys[gy]));
    const y1 = Math.min(bottom, deviceY(ys[gy + 1]));
    if (y1 > y0) context.fillRect(left, y0, right - left, y1 - y0);
  }

  context.fillStyle = color;
  const { cells } = geometry;
  if (!cells) {
    for (const x of visibleBounds(xs, worldLeft, worldRight)) context.fillRect(deviceX(x), top, thickness, bottom - top);
    for (const y of visibleBounds(ys, worldTop, worldBottom)) context.fillRect(left, deviceY(y), right - left, thickness);
    return;
  }
  // Free cells: the outline of each visible rectangle (neighbours may overlap or leave a gap).
  context.save();
  context.beginPath();
  context.rect(left, top, right - left, bottom - top);
  context.clip();
  for (let i = 0; i + 3 < cells.length; i += 4) {
    const x0 = cells[i];
    const y0 = cells[i + 1];
    const x1 = cells[i + 2];
    const y1 = cells[i + 3];
    if (x1 <= x0 || y1 <= y0 || x1 < worldLeft || x0 > worldRight || y1 < worldTop || y0 > worldBottom) continue;
    const dx0 = deviceX(x0);
    const dy0 = deviceY(y0);
    const dx1 = deviceX(x1);
    const dy1 = deviceY(y1);
    context.fillRect(dx0, dy0, dx1 - dx0, thickness);
    context.fillRect(dx0, dy0, thickness, dy1 - dy0);
    // The right and bottom edges sit just inside the cell, so that two neighbours that touch draw two visible lines.
    context.fillRect(dx0, dy1 - thickness, dx1 - dx0, thickness);
    context.fillRect(dx1 - thickness, dy0, thickness, dy1 - dy0);
  }
  context.restore();
}

function drawHighlight(context: CanvasRenderingContext2D, layer: DrawLayer, scale: number, left: number, top: number, dpr: number, colors: DrawColors): void {
  const cell = layer.highlight!;
  drawOutline(context, { x0: left + cell.x * scale, y0: top + cell.y * scale, x1: left + (cell.x + 1) * scale, y1: top + (cell.y + 1) * scale }, dpr, colors);
}

/** Outlines a rectangle of the screen (CSS pixels). */
function drawOutline(context: CanvasRenderingContext2D, rect: CellRect, dpr: number, colors: DrawColors): void {
  const x = Math.round(rect.x0 * dpr);
  const y = Math.round(rect.y0 * dpr);
  const w = Math.max(1, Math.round(rect.x1 * dpr) - x);
  const h = Math.max(1, Math.round(rect.y1 * dpr) - y);
  const line = Math.max(1, Math.round(dpr));
  // A dark line outside and a light one inside: visible on any colour.
  context.lineWidth = line;
  context.strokeStyle = colors.highlightContrast;
  context.strokeRect(x - line / 2, y - line / 2, w + line, h + line);
  context.strokeStyle = colors.highlight;
  context.strokeRect(x + line / 2, y + line / 2, w - line, h - line);
}
