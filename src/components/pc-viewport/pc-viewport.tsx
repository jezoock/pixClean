import { Component, Element, Event, Host, Method, Prop, State, Watch, forceUpdate, h } from '@stencil/core';
import type { EventEmitter } from '@stencil/core';
// The dot-stash components the viewport renders (see the note in pc-editor.tsx).
import 'dot-stash/components/ds-toggle.js';
import 'dot-stash/components/ds-toggle-group.js';
import 'dot-stash/components/ds-trigger.js';
import type { GridGeometry, GridParams, PixelBuffer, ProcessResult, Rgb } from '../../engine';
import { getTranslator, onLocalesChange } from '../../i18n';
import type { PcLocale, PcMessages, PcTranslator } from '../../i18n';
import { canvasToPixelBuffer, gridImageOf, pixelBufferToCanvas } from './pixel-buffer';
import { cellAt, cellRect, isIrregular, nearestCell, placeGridImage } from './grid-geometry';
import { drawPane } from './viewport-draw';
import type { DrawColors, DrawLayer } from './viewport-draw';
import {
  actualSizeView,
  clampPan,
  fitView,
  formatZoom,
  highlightClearMask,
  pairMetrics,
  panBy,
  pinchView,
  pixelAt,
  resolveGrid,
  screenToWorld,
  splitFromPointer,
  stepZoom,
  wheelZoomFactor,
  worldToScreen,
  zoomAt,
  zoomByAt,
} from './viewport-math';
import type { GridLike, Point, Size, View } from './viewport-math';

/** How the source and the result are shown. */
export type ViewMode = 'split' | 'side' | 'result' | 'source';

/** Which image a picked pixel belongs to. */
export type PickTarget = 'source' | 'result';

/** What `pcPickColor` carries. `x` and `y` are in pixels of the picked image: source pixels, or logical pixels of the result. */
export interface PickColorDetail {
  x: number;
  y: number;
  rgb: Rgb;
  /** 0 (transparent) to 255. */
  alpha: number;
  /** Index in the palette of the result; only for a pixel of the result that is not transparent. */
  paletteIndex?: number;
  /**
   * For a pixel of the source, when there is a result: the cell of the result it falls in (logical pixels), found on the
   * real grid (`result.grid`: `xs`/`ys`, or the rectangles of free cells, with a multi-pass grid). Absent outside the grid.
   */
  cell?: Point;
  target: PickTarget;
}

/** What `pcViewChange` carries. */
export interface ViewChangeDetail {
  mode: ViewMode;
  zoom: number;
  showGrid: boolean;
}

interface ModeEntry {
  value: ViewMode;
  needsResult: boolean;
}

const MODES: readonly ModeEntry[] = [
  { value: 'split', needsResult: true },
  { value: 'side', needsResult: true },
  { value: 'result', needsResult: true },
  { value: 'source', needsResult: false },
];

interface Pane {
  id: 'a' | 'b';
  layers: ('source' | 'result')[];
  captions: { layer: 'source' | 'result'; side: 'start' | 'end' }[];
}

interface Hover {
  target: PickTarget;
  x: number;
  y: number;
}

/** A pointer that moved less than this (CSS pixels) between press and release is a click, not a drag. */
const CLICK_SLOP = 4;
/** Fraction of the divider moved by an arrow key (and with Shift). */
const SPLIT_STEP = 0.02;
const SPLIT_STEP_LARGE = 0.1;
const KEY_PAN_STEP = 48;
const FIT_PADDING = 16;
const CHECKER_SIZE = 8;

type PanGesture = { kind: 'pan'; pointerId: number; startX: number; startY: number; startView: View; moved: boolean; button: number };
type PinchGesture = { kind: 'pinch'; startView: View; startMiddle: Point; startDistance: number };

/**
 * The view of the image: the source and the result of the engine, with a before/after divider, side by side, or alone.
 *
 * Both images live in one plane, the plane of the source: the result is drawn at the place of its grid (`grid`), one
 * logical pixel being `grid.pixelSize` source pixels wide, so the two always line up, and the zoom and the pan are shared
 * by every mode. With a multi-pass grid (`result.grid.kind` is `lines` or `cells`), each cell is drawn on its own source
 * span (`result.grid.xs`/`ys`, or its rectangle), the grid overlay shows those real cells (the columns and rows inserted to
 * keep the ratio tinted, `--pc-viewport-grid-inserted-color`), and the pointer is mapped to the cells through them. The canvases draw with nearest-neighbour sampling at the pixel density of the screen, so the pixels
 * stay crisp at any zoom.
 *
 * Interactions: the wheel and a pinch zoom around the cursor; a drag, a drag with Space held or the middle button pans;
 * a click picks the colour under the cursor (`pcPickColor`). With the keyboard (the image takes the focus): the arrow
 * keys move the pixel cursor, Shift and the arrow keys pan, Enter picks, `+`, `-`, `0` (fit) and `1` (100%) zoom.
 *
 * It renders in the light DOM like the rest of the editor. While it is connected it holds a `ResizeObserver` and, while
 * the pointer is over the image, `keydown` and `keyup` listeners on the document (to follow the Space key); every one is
 * released when it is disconnected.
 */
@Component({
  tag: 'pc-viewport',
  styleUrl: 'pc-viewport.scss',
  shadow: false,
})
export class PcViewport {
  @Element() host!: HTMLElement;

  /** The image to clean, as the engine reads it. */
  @Prop() source?: PixelBuffer;

  /** What the engine made of `source`. Without it, only the source is shown. */
  @Prop() result?: ProcessResult;

  /**
   * The cell grid of the result in the plane of the source: source pixels per logical pixel and the phase. It places the
   * result over the source and draws the grid overlay. Without it, the result is stretched over the whole source.
   */
  @Prop() grid?: GridParams;

  /** How the images are shown: `split` (a divider, source on the left, result on the right), `side` (side by side, synchronized), `result` or `source`. */
  @Prop({ mutable: true, reflect: true }) mode: ViewMode = 'split';

  /** Draws the cell grid over the source and the output pixels over the result. */
  @Prop({ mutable: true, reflect: true }) showGrid: boolean = false;

  /**
   * Index in `result.palette` of a colour to highlight: the pixels of the result that use it stay as they are and the
   * others are dimmed (`--pc-viewport-dim-color`). `null` or none: no highlight. Only the result is dimmed.
   */
  @Prop() highlightIndex?: number | null;

  /** The language of the view: `'auto'` (the languages of the browser), `'fr'`, `'en'` or a registered one. The editor sets it. */
  @Prop() locale: PcLocale = 'auto';

  /** Messages over those of the language (see `PcMessages`). The editor sets it. */
  @Prop() messages?: PcMessages;

  /** The colour of the pixel the user clicked (or picked with Enter). */
  @Event() pcPickColor!: EventEmitter<PickColorDetail>;

  /** The user changed the mode, the zoom or the grid. */
  @Event() pcViewChange!: EventEmitter<ViewChangeDetail>;

  @State() view: View = { zoom: 1, panX: 0, panY: 0 };
  @State() paneSize: Size = { width: 0, height: 0 };
  @State() split: number = 0.5;
  @State() hover: Hover | null = null;
  @State() panning: boolean = false;
  @State() spaceHeld: boolean = false;
  /** The hover comes from the keyboard: the status line is then announced. */
  @State() keyboardCursor: boolean = false;

  private sourceCanvas?: HTMLCanvasElement;
  private resultCanvas?: HTMLCanvasElement;
  private readonly paneElements = new Map<string, HTMLElement>();
  private readonly canvases = new Map<string, HTMLCanvasElement>();
  private resizeObserver?: ResizeObserver;
  private autoFit = true;
  private pendingFit = true;
  private readonly pointers = new Map<number, Point>();
  private gesture: PanGesture | PinchGesture | null = null;
  private pointerInside = false;
  private splitDrag: { pointerId: number } | null = null;
  private stopLocales?: () => void;

  private get tr(): PcTranslator {
    return getTranslator(this.locale, this.messages);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Lifecycle

  connectedCallback() {
    // A language registered or changed in the browser: the messages may have changed.
    this.stopLocales = onLocalesChange(() => forceUpdate(this));
    if (typeof ResizeObserver !== 'undefined' && !this.resizeObserver) {
      this.resizeObserver = new ResizeObserver(() => this.measure());
      this.resizeObserver.observe(this.host);
    }
  }

  disconnectedCallback() {
    this.stopLocales?.();
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
    this.removeKeyListeners();
    this.pointers.clear();
    this.gesture = null;
    this.splitDrag = null;
    this.pointerInside = false;
  }

  componentWillLoad() {
    this.rebuildSource();
    this.rebuildResult();
  }

  componentDidLoad() {
    this.measure();
  }

  componentDidRender() {
    // The size of the pane depends on the mode (two panes side by side are half as wide): measure again after a render.
    this.measure();
    this.draw();
  }

  @Watch('source')
  onSourceChange() {
    this.rebuildSource();
    // A multi-pass result is drawn at the size of the source.
    this.rebuildResult();
    this.hover = null;
    // A new image is shown whole.
    this.autoFit = true;
    this.pendingFit = true;
  }

  @Watch('result')
  onResultChange() {
    this.rebuildResult();
    this.hover = null;
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Public methods

  /** Fits the whole image in the view, centred. */
  @Method()
  async fit() {
    this.fitToPane();
    this.notifyViewChange();
  }

  /** Shows the image at 100%: one source pixel per CSS pixel, centred. */
  @Method()
  async actualSize() {
    this.showActualSize();
    this.notifyViewChange();
  }

  /** Zooms in by one step, around the centre of the view. */
  @Method()
  async zoomIn() {
    this.zoomStep(1);
  }

  /** Zooms out by one step, around the centre of the view. */
  @Method()
  async zoomOut() {
    this.zoomStep(-1);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Derived state

  private get effectiveMode(): ViewMode {
    if (!this.result) return 'source';
    return this.mode;
  }

  private get content(): Size {
    return { width: this.source?.width ?? 0, height: this.source?.height ?? 0 };
  }

  /** The real cells of a multi-pass result in the plane of the source, or null for a uniform grid (see `resultGrid`). */
  private get geometry(): GridGeometry | null {
    const grid = this.result?.grid;
    return isIrregular(grid) ? grid : null;
  }

  /** The grid of the result in the plane of the source. */
  private get resultGrid(): GridLike {
    return resolveGrid(this.grid, this.content, this.result?.gridWidth ?? 0);
  }

  private get panes(): Pane[] {
    switch (this.effectiveMode) {
      case 'split':
        return [
          {
            id: 'a',
            layers: ['source', 'result'],
            captions: [
              { layer: 'source', side: 'start' },
              { layer: 'result', side: 'end' },
            ],
          },
        ];
      case 'side':
        return [
          { id: 'a', layers: ['source'], captions: [{ layer: 'source', side: 'start' }] },
          { id: 'b', layers: ['result'], captions: [{ layer: 'result', side: 'start' }] },
        ];
      case 'result':
        return [{ id: 'a', layers: ['result'], captions: [] }];
      default:
        return [{ id: 'a', layers: ['source'], captions: [] }];
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Images

  private rebuildSource() {
    this.sourceCanvas = this.source ? pixelBufferToCanvas(this.source) : undefined;
  }

  private rebuildResult() {
    const { result, source } = this;
    const geometry = this.geometry;
    if (!result) this.resultCanvas = undefined;
    // A multi-pass result: every cell painted on its own source span, at the size of the source (one world pixel each).
    else if (geometry && source) this.resultCanvas = pixelBufferToCanvas(placeGridImage(gridImageOf(result), geometry, source.width, source.height));
    else this.resultCanvas = pixelBufferToCanvas(gridImageOf(result));
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Size and view

  /** Reads the size of the first pane. The view follows: refitted while it is "fit", otherwise kept around its centre. */
  private measure() {
    const pane = this.panes[0] && this.paneElements.get(this.panes[0].id);
    if (!pane || !this.host.isConnected) return;
    const size = { width: pane.clientWidth, height: pane.clientHeight };
    if (size.width === 0 || size.height === 0) return;
    const previous = this.paneSize;
    const changed = size.width !== previous.width || size.height !== previous.height;
    if (changed) this.paneSize = size;
    if (!this.source) return;
    if (this.pendingFit || (changed && this.autoFit)) {
      this.pendingFit = false;
      this.view = fitView(this.content, size, FIT_PADDING);
    } else if (changed && previous.width > 0) {
      this.view = panBy(this.view, (size.width - previous.width) / 2, (size.height - previous.height) / 2);
    }
  }

  private fitToPane() {
    this.autoFit = true;
    this.view = fitView(this.content, this.paneSize, FIT_PADDING);
  }

  private showActualSize() {
    this.autoFit = false;
    this.view = actualSizeView(this.content, this.paneSize);
  }

  private zoomStep(direction: 1 | -1) {
    const anchor = { x: this.paneSize.width / 2, y: this.paneSize.height / 2 };
    this.applyView(zoomAt(this.view, stepZoom(this.view.zoom, direction), anchor));
  }

  /** A change of the view made by the user: the view is no longer "fit"; the content stays reachable. */
  private applyView(next: View) {
    this.autoFit = false;
    const clamped = clampPan(next, this.content, this.paneSize);
    const zoomChanged = clamped.zoom !== this.view.zoom;
    this.view = clamped;
    if (zoomChanged) this.notifyViewChange();
  }

  private notifyViewChange() {
    this.pcViewChange.emit({ mode: this.mode, zoom: this.view.zoom, showGrid: this.showGrid });
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Drawing

  private draw() {
    if (!this.source || !this.sourceCanvas) return;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const grid = this.resultGrid;
    const geometry = this.geometry;
    const colors = this.readColors();
    const showGrid = this.showGrid;
    const gridColors = this.readGridColors();
    const lattice = (color: string) => (showGrid && geometry ? { color, insertedColor: gridColors.inserted, geometry } : undefined);

    for (const pane of this.panes) {
      const canvas = this.canvases.get(pane.id);
      const element = this.paneElements.get(pane.id);
      if (!canvas || !element) continue;
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (width === 0 || height === 0) continue;
      const deviceWidth = Math.round(width * dpr);
      const deviceHeight = Math.round(height * dpr);
      if (canvas.width !== deviceWidth) canvas.width = deviceWidth;
      if (canvas.height !== deviceHeight) canvas.height = deviceHeight;
      const context = canvas.getContext('2d');
      if (!context) continue;

      const splitX = this.splitX(width);
      const layers: DrawLayer[] = [];
      for (const name of pane.layers) {
        const clip = pane.layers.length === 2 ? (name === 'source' ? { from: 0, to: splitX } : { from: splitX, to: width }) : undefined;
        const highlight = this.hover?.target === name ? { x: this.hover.x, y: this.hover.y } : null;
        if (name === 'source' && this.sourceCanvas) {
          layers.push({
            image: this.sourceCanvas,
            origin: { x: 0, y: 0 },
            cell: 1,
            clip,
            highlight,
            lattice: lattice(gridColors.source),
            grid: showGrid && this.grid ? { color: gridColors.source, step: this.grid.pixelSize, startX: this.grid.offsetX, startY: this.grid.offsetY } : undefined,
          });
        } else if (name === 'result' && this.resultCanvas && geometry) {
          // At the size of the source: one image pixel per world pixel, the cell under the cursor outlined on its real span.
          layers.push({
            image: this.resultCanvas,
            origin: { x: 0, y: 0 },
            cell: 1,
            clip,
            highlightRect: highlight && cellRect(geometry, highlight.x, highlight.y),
            dim: this.dimMask(colors.dim),
            lattice: lattice(gridColors.result),
          });
        } else if (name === 'result' && this.resultCanvas) {
          layers.push({
            image: this.resultCanvas,
            origin: { x: grid.offsetX, y: grid.offsetY },
            cell: grid.pixelSize,
            clip,
            highlight,
            dim: this.dimMask(colors.dim),
            grid: showGrid ? { color: gridColors.result, step: grid.pixelSize, startX: grid.offsetX, startY: grid.offsetY } : undefined,
          });
        }
      }
      drawPane({ context, width, height, dpr, view: this.view, layers, colors, checkerSize: CHECKER_SIZE });
    }
  }

  private splitX(paneWidth: number): number {
    return Math.round(this.split * paneWidth);
  }

  /** A colour from a custom property of the theme, checked with the canvas (an invalid value gives the fallback). */
  private readColor(context: CanvasRenderingContext2D, style: CSSStyleDeclaration, name: string, fallback: string): string {
    const value = style.getPropertyValue(name).trim();
    if (!value) return fallback;
    context.fillStyle = '#000';
    context.fillStyle = value;
    const first = context.fillStyle;
    context.fillStyle = '#fff';
    context.fillStyle = value;
    return first === context.fillStyle ? String(first) : fallback;
  }

  private scratchContext?: CanvasRenderingContext2D;

  private colorContext(): CanvasRenderingContext2D | null {
    if (!this.scratchContext) this.scratchContext = document.createElement('canvas').getContext('2d') ?? undefined;
    return this.scratchContext ?? null;
  }

  private readColors(): DrawColors {
    const fallback: DrawColors = { checkerA: '#2a2e3d', checkerB: '#1b1f2c', highlight: '#ffffff', highlightContrast: '#000000', dim: 'rgba(11, 11, 15, 0.72)' };
    const context = this.colorContext();
    if (!context) return fallback;
    const style = getComputedStyle(this.host);
    return {
      checkerA: this.readColor(context, style, '--pc-viewport-checker-a', fallback.checkerA),
      checkerB: this.readColor(context, style, '--pc-viewport-checker-b', fallback.checkerB),
      highlight: this.readColor(context, style, '--pc-viewport-cursor-color', fallback.highlight),
      highlightContrast: this.readColor(context, style, '--pc-viewport-cursor-contrast-color', fallback.highlightContrast),
      dim: this.readColor(context, style, '--pc-viewport-dim-color', fallback.dim),
    };
  }

  private dimCache?: { result: ProcessResult; index: number; color: string; canvas: HTMLCanvasElement };

  /**
   * The veil of the highlight, at the resolution of the result: `color` everywhere but on the pixels of the highlighted
   * palette entry (and on the transparent ones). Rebuilt only when the result, the entry or the colour changes.
   */
  private dimMask(color: string): HTMLCanvasElement | null {
    const { result } = this;
    const index = this.highlightIndex;
    if (!result || index === null || index === undefined) return null;
    if (this.dimCache?.result === result && this.dimCache.index === index && this.dimCache.color === color) return this.dimCache.canvas;
    const canvas = document.createElement('canvas');
    canvas.width = result.gridWidth;
    canvas.height = result.gridHeight;
    const context = canvas.getContext('2d');
    if (!context) return null;
    context.fillStyle = color;
    context.fillRect(0, 0, canvas.width, canvas.height);
    // Punch out the pixels to keep as they are.
    const clear = document.createElement('canvas');
    clear.width = canvas.width;
    clear.height = canvas.height;
    clear.getContext('2d')?.putImageData(new ImageData(highlightClearMask(result.indices, index) as Uint8ClampedArray<ArrayBuffer>, canvas.width, canvas.height), 0, 0);
    context.globalCompositeOperation = 'destination-out';
    context.drawImage(clear, 0, 0);
    // A multi-pass result is drawn at the size of the source: so is its veil.
    const geometry = this.geometry;
    const placed = geometry && this.source ? pixelBufferToCanvas(placeGridImage(canvasToPixelBuffer(canvas), geometry, this.source.width, this.source.height)) : canvas;
    this.dimCache = { result, index, color, canvas: placed };
    return placed;
  }

  private readGridColors(): { source: string; result: string; inserted: string } {
    const context = this.colorContext();
    const fallback = { source: 'rgba(56, 189, 248, 0.7)', result: 'rgba(255, 255, 255, 0.35)', inserted: 'rgba(251, 191, 36, 0.3)' };
    if (!context) return fallback;
    const style = getComputedStyle(this.host);
    return {
      source: this.readColor(context, style, '--pc-viewport-grid-source-color', fallback.source),
      result: this.readColor(context, style, '--pc-viewport-grid-result-color', fallback.result),
      inserted: this.readColor(context, style, '--pc-viewport-grid-inserted-color', fallback.inserted),
    };
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Picking

  /** Which image a pointer position of a pane points at. */
  private targetAt(paneId: string, localX: number, paneWidth: number): PickTarget | null {
    switch (this.effectiveMode) {
      case 'split':
        return localX < this.splitX(paneWidth) ? 'source' : 'result';
      case 'side':
        return paneId === 'a' ? 'source' : 'result';
      case 'result':
        return 'result';
      default:
        return 'source';
    }
  }

  private hoverAt(paneId: string, element: HTMLElement, clientX: number, clientY: number): Hover | null {
    if (!this.source) return null;
    const rect = element.getBoundingClientRect();
    const local = { x: clientX - rect.left, y: clientY - rect.top };
    const target = this.targetAt(paneId, local.x, rect.width);
    if (!target) return null;
    const world = screenToWorld(this.view, local);
    if (target === 'source') {
      const cell = pixelAt(world, { x: 0, y: 0 }, 1, this.source.width, this.source.height);
      return cell && { target, ...cell };
    }
    const cell = this.cellUnder(world);
    return cell && { target, ...cell };
  }

  /** The cell of the result under a point of the source plane: on the real cells of a multi-pass grid (binary search), else on the uniform grid. */
  private cellUnder(world: Point): Point | null {
    if (!this.result) return null;
    const geometry = this.geometry;
    if (geometry) return cellAt(geometry, world);
    const grid = this.resultGrid;
    return pixelAt(world, { x: grid.offsetX, y: grid.offsetY }, grid.pixelSize, this.result.gridWidth, this.result.gridHeight);
  }

  /** The colour of a pixel, as `pcPickColor` carries it. */
  private readPixel(hover: Hover): PickColorDetail | null {
    if (hover.target === 'source') {
      const { source } = this;
      if (!source) return null;
      const i = (hover.y * source.width + hover.x) * 4;
      const detail: PickColorDetail = { x: hover.x, y: hover.y, rgb: [source.data[i], source.data[i + 1], source.data[i + 2]], alpha: source.data[i + 3], target: 'source' };
      // The cell this source pixel was sampled into (its centre, on the real grid).
      const cell = this.cellUnder({ x: hover.x + 0.5, y: hover.y + 0.5 });
      if (cell) detail.cell = cell;
      return detail;
    }
    const { result } = this;
    if (!result) return null;
    const index = hover.y * result.gridWidth + hover.x;
    const i = index * 4;
    const image = gridImageOf(result);
    const alpha = image.data[i + 3];
    const detail: PickColorDetail = { x: hover.x, y: hover.y, rgb: [image.data[i], image.data[i + 1], image.data[i + 2]], alpha, target: 'result' };
    const paletteIndex = result.indices[index];
    if (paletteIndex >= 0 && alpha > 0) detail.paletteIndex = paletteIndex;
    return detail;
  }

  private pick(hover: Hover | null) {
    const detail = hover && this.readPixel(hover);
    if (detail) this.pcPickColor.emit(detail);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Pointer: pan, pinch, pick, wheel

  private localPoint(element: HTMLElement, event: { clientX: number; clientY: number }): Point {
    const rect = element.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  private readonly onPointerDown = (event: PointerEvent, pane: Pane) => {
    const element = this.paneElements.get(pane.id);
    if (!element || !this.source) return;
    if (event.pointerType === 'mouse' && event.button !== 0 && event.button !== 1) return;
    // The middle button would start the autoscroll of the browser.
    if (event.button === 1) event.preventDefault();
    element.focus({ preventScroll: true });
    try {
      element.setPointerCapture(event.pointerId);
    } catch {
      // The pointer is already gone: nothing to follow.
    }
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    this.keyboardCursor = false;
    if (this.pointers.size === 2) {
      const [a, b] = [...this.pointers.values()];
      const metrics = pairMetrics(this.toLocal(element, a), this.toLocal(element, b));
      this.gesture = { kind: 'pinch', startView: this.view, startMiddle: metrics.middle, startDistance: metrics.distance };
      this.panning = true;
    } else if (this.pointers.size === 1) {
      this.gesture = { kind: 'pan', pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, startView: this.view, moved: false, button: event.button };
    }
  };

  private toLocal(element: HTMLElement, point: Point): Point {
    return this.localPoint(element, { clientX: point.x, clientY: point.y });
  }

  private readonly onPointerMove = (event: PointerEvent, pane: Pane) => {
    const element = this.paneElements.get(pane.id);
    if (!element || !this.source) return;
    if (this.pointers.has(event.pointerId)) this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    const gesture = this.gesture;

    if (gesture?.kind === 'pinch' && this.pointers.size >= 2) {
      const [a, b] = [...this.pointers.values()];
      const metrics = pairMetrics(this.toLocal(element, a), this.toLocal(element, b));
      this.applyView(pinchView(gesture.startView, gesture.startMiddle, gesture.startDistance, metrics.middle, metrics.distance));
      return;
    }
    if (gesture?.kind === 'pan' && gesture.pointerId === event.pointerId) {
      const dx = event.clientX - gesture.startX;
      const dy = event.clientY - gesture.startY;
      if (!gesture.moved && Math.hypot(dx, dy) > CLICK_SLOP) {
        gesture.moved = true;
        this.panning = true;
      }
      if (gesture.moved) this.applyView(panBy(gesture.startView, dx, dy));
      return;
    }
    this.keyboardCursor = false;
    this.setHover(this.hoverAt(pane.id, element, event.clientX, event.clientY));
  };

  private readonly onPointerUp = (event: PointerEvent, pane: Pane) => {
    const element = this.paneElements.get(pane.id);
    if (element?.hasPointerCapture?.(event.pointerId)) element.releasePointerCapture(event.pointerId);
    const gesture = this.gesture;
    this.pointers.delete(event.pointerId);
    if (gesture?.kind === 'pinch') {
      if (this.pointers.size < 2) {
        this.gesture = null;
        this.panning = false;
      }
      return;
    }
    if (gesture?.kind === 'pan' && gesture.pointerId === event.pointerId) {
      this.gesture = null;
      this.panning = false;
      // A press and a release in the same place pick the colour (not when Space or the middle button was for panning).
      if (event.type === 'pointerup' && !gesture.moved && gesture.button === 0 && !this.spaceHeld && element) {
        this.pick(this.hoverAt(pane.id, element, event.clientX, event.clientY));
      }
    }
  };

  private readonly onPointerLeave = () => {
    if (!this.gesture) this.setHover(null);
  };

  private setHover(hover: Hover | null) {
    const current = this.hover;
    if (current === hover) return;
    if (current && hover && current.target === hover.target && current.x === hover.x && current.y === hover.y) return;
    this.hover = hover;
  }

  private readonly onWheel = (event: WheelEvent, pane: Pane) => {
    const element = this.paneElements.get(pane.id);
    if (!element || !this.source) return;
    event.preventDefault();
    const factor = wheelZoomFactor(event.deltaY, event.deltaMode, event.ctrlKey);
    this.applyView(zoomByAt(this.view, factor, this.localPoint(element, event)));
  };

  // ---------------------------------------------------------------------------------------------------------------
  // The divider

  private readonly onSplitPointerDown = (event: PointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget as HTMLElement;
    handle.focus({ preventScroll: true });
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      return;
    }
    this.splitDrag = { pointerId: event.pointerId };
    this.panning = false;
  };

  private readonly onSplitPointerMove = (event: PointerEvent) => {
    if (this.splitDrag?.pointerId !== event.pointerId) return;
    const pane = this.paneElements.get('a');
    if (!pane) return;
    const rect = pane.getBoundingClientRect();
    this.split = splitFromPointer(event.clientX - rect.left, rect.width);
  };

  private readonly onSplitPointerUp = (event: PointerEvent) => {
    if (this.splitDrag?.pointerId !== event.pointerId) return;
    const handle = event.currentTarget as HTMLElement;
    if (handle.hasPointerCapture?.(event.pointerId)) handle.releasePointerCapture(event.pointerId);
    this.splitDrag = null;
  };

  private readonly onSplitKeyDown = (event: KeyboardEvent) => {
    const step = event.shiftKey ? SPLIT_STEP_LARGE : SPLIT_STEP;
    let next: number | null = null;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = this.split - step;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = this.split + step;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = 1;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    this.split = Math.min(1, Math.max(0, next));
  };

  // ---------------------------------------------------------------------------------------------------------------
  // Keyboard

  private readonly onSpaceKey = (event: KeyboardEvent) => {
    if (event.code !== 'Space') return;
    if (event.type === 'keyup') {
      this.spaceHeld = false;
      return;
    }
    // A control that has the focus keeps its own Space (a button, a toggle, a field).
    const target = event.target as HTMLElement | null;
    if (target && target !== document.body && target.closest('button, input, select, textarea, [role="button"], [role="slider"], [contenteditable], ds-toggle, ds-trigger')) return;
    event.preventDefault();
    this.spaceHeld = true;
  };

  private addKeyListeners() {
    document.addEventListener('keydown', this.onSpaceKey);
    document.addEventListener('keyup', this.onSpaceKey);
  }

  private removeKeyListeners() {
    document.removeEventListener('keydown', this.onSpaceKey);
    document.removeEventListener('keyup', this.onSpaceKey);
    this.spaceHeld = false;
  }

  private readonly onStagePointerEnter = () => {
    if (this.pointerInside) return;
    this.pointerInside = true;
    this.addKeyListeners();
  };

  private readonly onStagePointerLeave = () => {
    if (!this.pointerInside) return;
    this.pointerInside = false;
    this.removeKeyListeners();
  };

  private defaultTarget(): PickTarget {
    const mode = this.effectiveMode;
    return mode === 'result' ? 'result' : 'source';
  }

  private readonly onStageKeyDown = (event: KeyboardEvent) => {
    if (!this.source || event.altKey || event.ctrlKey || event.metaKey) return;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const arrow = arrows[event.key];
    if (arrow) {
      event.preventDefault();
      if (event.shiftKey) this.applyView(panBy(this.view, -arrow[0] * KEY_PAN_STEP, -arrow[1] * KEY_PAN_STEP));
      else this.moveCursor(arrow[0], arrow[1]);
      return;
    }
    switch (event.key) {
      case '+':
      case '=':
        event.preventDefault();
        this.zoomStep(1);
        break;
      case '-':
      case '_':
        event.preventDefault();
        this.zoomStep(-1);
        break;
      case '0':
        event.preventDefault();
        this.fitToPane();
        this.notifyViewChange();
        break;
      case '1':
        event.preventDefault();
        this.showActualSize();
        this.notifyViewChange();
        break;
      case 'Enter':
        if (this.hover) {
          event.preventDefault();
          this.pick(this.hover);
        }
        break;
      default:
    }
  };

  /** Moves the pixel cursor of the keyboard by whole pixels of the image it is on, and scrolls it into view. */
  private moveCursor(dx: number, dy: number) {
    const { source, result } = this;
    if (!source) return;
    const current = this.hover ?? this.centerHover();
    if (!current) return;
    const columns = current.target === 'source' ? source.width : (result?.gridWidth ?? 0);
    const rows = current.target === 'source' ? source.height : (result?.gridHeight ?? 0);
    const next: Hover = {
      target: current.target,
      x: Math.min(columns - 1, Math.max(0, current.x + (this.hover ? dx : 0))),
      y: Math.min(rows - 1, Math.max(0, current.y + (this.hover ? dy : 0))),
    };
    this.keyboardCursor = true;
    this.setHover(next);
    this.scrollIntoView(next);
  }

  /** The pixel at the centre of the pane, where the keyboard cursor starts. */
  private centerHover(): Hover | null {
    const target = this.defaultTarget();
    const world = screenToWorld(this.view, { x: this.paneSize.width / 2, y: this.paneSize.height / 2 });
    if (target === 'source' && this.source) {
      return { target, x: Math.min(this.source.width - 1, Math.max(0, Math.floor(world.x))), y: Math.min(this.source.height - 1, Math.max(0, Math.floor(world.y))) };
    }
    if (target === 'result' && this.result) {
      const geometry = this.geometry;
      if (geometry) {
        const cell = nearestCell(geometry, world);
        return cell && { target, ...cell };
      }
      const grid = this.resultGrid;
      return {
        target,
        x: Math.min(this.result.gridWidth - 1, Math.max(0, Math.floor((world.x - grid.offsetX) / grid.pixelSize))),
        y: Math.min(this.result.gridHeight - 1, Math.max(0, Math.floor((world.y - grid.offsetY) / grid.pixelSize))),
      };
    }
    return null;
  }

  private scrollIntoView(hover: Hover) {
    const geometry = hover.target === 'result' ? this.geometry : null;
    const grid = hover.target === 'source' ? { pixelSize: 1, offsetX: 0, offsetY: 0 } : this.resultGrid;
    const rect = geometry && cellRect(geometry, hover.x, hover.y);
    const world = rect
      ? { x: (rect.x0 + rect.x1) / 2, y: (rect.y0 + rect.y1) / 2 }
      : { x: grid.offsetX + (hover.x + 0.5) * grid.pixelSize, y: grid.offsetY + (hover.y + 0.5) * grid.pixelSize };
    const center = worldToScreen(this.view, world);
    const margin = 24;
    const { width, height } = this.paneSize;
    if (center.x < margin || center.x > width - margin || center.y < margin || center.y > height - margin) {
      this.applyView(panBy(this.view, width / 2 - center.x, height / 2 - center.y));
    }
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Toolbar

  private readonly onModeChange = (event: CustomEvent<{ value: unknown }>) => {
    const value = Array.isArray(event.detail?.value) ? event.detail.value[0] : event.detail?.value;
    if (value === 'split' || value === 'side' || value === 'result' || value === 'source') {
      if (value !== this.mode) {
        this.mode = value;
        this.notifyViewChange();
      }
    }
  };

  // `toggle` is also a native event type (ToggleEvent): the event of ds-toggle is read as a CustomEvent.
  private readonly onGridToggle = (event: Event) => {
    this.showGrid = !!(event as CustomEvent<{ checked?: boolean }>).detail?.checked;
    this.notifyViewChange();
  };

  // ---------------------------------------------------------------------------------------------------------------
  // Rendering

  private renderStatus() {
    const { hover } = this;
    const pixel = hover && this.readPixel(hover);
    const { tr } = this;
    let text = tr.t('viewport.hoverHint');
    let swatch: string | undefined;
    if (pixel) {
      const [r, g, b] = pixel.rgb;
      const hex = `#${[r, g, b].map(value => value.toString(16).padStart(2, '0')).join('')}`;
      // Coordinates and channels are not formatted as numbers of the language (no thousands separator).
      const where = tr.t(pixel.target === 'source' ? 'viewport.readout.source' : 'viewport.readout.result', { x: String(pixel.x), y: String(pixel.y) });
      const parts = [where];
      if (pixel.cell) parts.push(tr.t('viewport.readout.cell', { x: String(pixel.cell.x), y: String(pixel.cell.y) }));
      parts.push(hex.toUpperCase(), `rgb(${r}, ${g}, ${b})`);
      if (pixel.alpha === 0) parts.push(tr.t('viewport.readout.transparent'));
      else if (pixel.alpha !== 255) parts.push(tr.t('viewport.readout.alpha', { value: String(pixel.alpha) }));
      if (pixel.paletteIndex !== undefined) parts.push(tr.t('viewport.readout.palette', { index: String(pixel.paletteIndex + 1) }));
      text = parts.join(' · ');
      swatch = pixel.alpha === 0 ? undefined : `rgb(${r} ${g} ${b})`;
    }
    return (
      <div class="pc-viewport__status" aria-live={this.keyboardCursor ? 'polite' : 'off'}>
        <span class="pc-viewport__swatch" style={swatch ? { backgroundColor: swatch } : undefined} data-empty={swatch ? undefined : ''} aria-hidden="true"></span>
        <span class="pc-viewport__readout">{text}</span>
      </div>
    );
  }

  render() {
    const mode = this.effectiveMode;
    const hasResult = !!this.result;
    const canShowGrid = !!(this.source && (this.grid || this.result));
    const panes = this.source ? this.panes : [];
    const splitPercent = Math.round(this.split * 100);
    const { tr } = this;
    const zoomLabel = formatZoom(this.view.zoom, tr);

    return (
      <Host class={{ 'pc-viewport': true, 'is-empty': !this.source }}>
        <div class="pc-viewport__toolbar" role="group" aria-label={tr.t('viewport.controls')}>
          <ds-toggle-group class="pc-viewport__modes" type="icon" label={tr.t('viewport.display')} onToggleValueChange={this.onModeChange}>
            {MODES.map(entry => (
              <ds-toggle key={entry.value} type="icon" value={entry.value} checked={mode === entry.value} disabled={!this.source || (entry.needsResult && !hasResult)}>
                {tr.t(`viewport.mode.${entry.value}`)}
              </ds-toggle>
            ))}
          </ds-toggle-group>

          <div class="pc-viewport__zoom" role="group" aria-label={tr.t('viewport.zoom')}>
            <ds-trigger type="button" mods="stl-3,sm" label={tr.t('viewport.zoomOut')} disabled={!this.source} onClick={() => this.source && this.zoomStep(-1)}>
              −
            </ds-trigger>
            <output class="pc-viewport__zoom-value" aria-label={tr.t('viewport.zoomLevel', { value: zoomLabel })}>
              {this.source ? zoomLabel : '—'}
            </output>
            <ds-trigger type="button" mods="stl-3,sm" label={tr.t('viewport.zoomIn')} disabled={!this.source} onClick={() => this.source && this.zoomStep(1)}>
              +
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="stl-3,sm"
              label={tr.t('viewport.fitLabel')}
              disabled={!this.source}
              onClick={() => {
                if (!this.source) return;
                this.fitToPane();
                this.notifyViewChange();
              }}
            >
              {tr.t('viewport.fit')}
            </ds-trigger>
            <ds-trigger
              type="button"
              mods="stl-3,sm"
              label={tr.t('viewport.actualSizeLabel')}
              disabled={!this.source}
              onClick={() => {
                if (!this.source) return;
                this.showActualSize();
                this.notifyViewChange();
              }}
            >
              1:1
            </ds-trigger>
          </div>

          <ds-toggle class="pc-viewport__grid-toggle" type="icon" checked={this.showGrid} disabled={!canShowGrid} onToggle={this.onGridToggle}>
            {tr.t('viewport.grid')}
          </ds-toggle>
        </div>

        <div
          class={{ 'pc-viewport__stage': true, 'is-panning': this.panning || this.spaceHeld, 'is-pan-ready': this.spaceHeld, 'is-side': mode === 'side' }}
          tabindex={this.source ? 0 : undefined}
          role="group"
          aria-label={tr.t('viewport.stage')}
          onPointerEnter={this.onStagePointerEnter}
          onPointerLeave={() => {
            this.onStagePointerLeave();
            this.onPointerLeave();
          }}
          onKeyDown={this.onStageKeyDown}
          onBlur={() => {
            this.spaceHeld = false;
          }}
        >
          {!this.source && <p class="pc-viewport__empty">{tr.t('viewport.empty')}</p>}
          {panes.map(pane => (
            <div
              key={pane.id}
              class="pc-viewport__pane"
              ref={element => {
                if (element) this.paneElements.set(pane.id, element);
                else this.paneElements.delete(pane.id);
              }}
              tabindex="-1"
              onPointerDown={(event: PointerEvent) => this.onPointerDown(event, pane)}
              onPointerMove={(event: PointerEvent) => this.onPointerMove(event, pane)}
              onPointerUp={(event: PointerEvent) => this.onPointerUp(event, pane)}
              onPointerCancel={(event: PointerEvent) => this.onPointerUp(event, pane)}
              onWheel={(event: WheelEvent) => this.onWheel(event, pane)}
              onContextMenu={(event: Event) => this.gesture && event.preventDefault()}
            >
              <canvas
                class="pc-viewport__canvas"
                role="img"
                aria-label={pane.layers.length === 2 ? tr.t('viewport.canvas.split') : tr.t(`viewport.caption.${pane.layers[0]}`)}
                ref={element => {
                  if (element) this.canvases.set(pane.id, element);
                  else this.canvases.delete(pane.id);
                }}
              ></canvas>
              {pane.captions.map(caption => (
                <span key={caption.layer} class={`pc-viewport__caption --${caption.side}`} aria-hidden="true">
                  {tr.t(`viewport.caption.${caption.layer}`)}
                </span>
              ))}
              {pane.layers.length === 2 && (
                <div
                  class="pc-viewport__divider"
                  style={{ left: `${this.split * 100}%` }}
                  role="slider"
                  tabindex="0"
                  aria-label={tr.t('viewport.divider')}
                  aria-orientation="horizontal"
                  aria-valuemin="0"
                  aria-valuemax="100"
                  aria-valuenow={String(splitPercent)}
                  aria-valuetext={tr.t('viewport.dividerValue', {
                    source: tr.t('format.percent', { value: splitPercent }),
                    result: tr.t('format.percent', { value: 100 - splitPercent }),
                  })}
                  onPointerDown={this.onSplitPointerDown}
                  onPointerMove={this.onSplitPointerMove}
                  onPointerUp={this.onSplitPointerUp}
                  onPointerCancel={this.onSplitPointerUp}
                  onKeyDown={this.onSplitKeyDown}
                >
                  <span class="pc-viewport__divider-grip" aria-hidden="true"></span>
                </div>
              )}
            </div>
          ))}
        </div>

        {this.renderStatus()}
      </Host>
    );
  }
}
