import { describe, expect, it } from 'vitest';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  actualSizeView,
  centerView,
  clampPan,
  clampZoom,
  fitView,
  formatZoom,
  gridLines,
  highlightClearMask,
  pairMetrics,
  panBy,
  pinchView,
  resolveGrid,
  pixelAt,
  screenToWorld,
  splitFromPointer,
  stepZoom,
  wheelZoomFactor,
  worldToScreen,
  zoomAt,
  zoomByAt,
} from './viewport-math';
import { getTranslator } from '../../i18n';

const fr = getTranslator('fr');
const en = getTranslator('en');

describe('screen and world', () => {
  it('converts both ways', () => {
    const view = { zoom: 4, panX: 10, panY: -20 };
    const screen = worldToScreen(view, { x: 3, y: 5 });
    expect(screen).toEqual({ x: 22, y: 0 });
    expect(screenToWorld(view, screen)).toEqual({ x: 3, y: 5 });
  });
});

describe('zoomAt', () => {
  it('keeps the world point under the cursor still', () => {
    const view = { zoom: 2, panX: 30, panY: 40 };
    const cursor = { x: 120, y: 90 };
    const before = screenToWorld(view, cursor);
    for (const zoom of [0.5, 1, 3.3, 17]) {
      const next = zoomAt(view, zoom, cursor);
      const after = screenToWorld(next, cursor);
      expect(after.x).toBeCloseTo(before.x, 9);
      expect(after.y).toBeCloseTo(before.y, 9);
      expect(next.zoom).toBe(zoom);
    }
  });

  it('is limited to the zoom range, and still anchored', () => {
    const view = { zoom: 1, panX: 0, panY: 0 };
    const cursor = { x: 50, y: 60 };
    const big = zoomAt(view, 1e9, cursor);
    expect(big.zoom).toBe(MAX_ZOOM);
    expect(screenToWorld(big, cursor).x).toBeCloseTo(50, 9);
    expect(zoomAt(view, 0, cursor).zoom).toBe(MIN_ZOOM);
  });

  it('zooms by a factor', () => {
    const next = zoomByAt({ zoom: 2, panX: 0, panY: 0 }, 1.5, { x: 0, y: 0 });
    expect(next.zoom).toBeCloseTo(3, 9);
  });
});

describe('clampZoom', () => {
  it('falls back to 1 for a value that is not a number', () => {
    expect(clampZoom(NaN)).toBe(1);
    expect(clampZoom(Infinity)).toBe(1);
  });
});

describe('fit and 100%', () => {
  const pane = { width: 800, height: 600 };

  it('fits the content in the pane, centred', () => {
    const view = fitView({ width: 100, height: 100 }, pane, 0);
    expect(view.zoom).toBe(6);
    expect(view.panX).toBe(100);
    expect(view.panY).toBe(0);
  });

  it('keeps the padding', () => {
    const view = fitView({ width: 100, height: 100 }, pane, 50);
    expect(view.zoom).toBe(5);
    expect(view.panY).toBe(50);
  });

  it('can reduce a large image', () => {
    const view = fitView({ width: 1600, height: 1200 }, pane, 0);
    expect(view.zoom).toBe(0.5);
  });

  it('copes with an empty pane or content', () => {
    expect(fitView({ width: 0, height: 0 }, pane).zoom).toBe(1);
    expect(fitView({ width: 10, height: 10 }, { width: 0, height: 0 }).zoom).toBe(1);
  });

  it('1:1 is really 100%, centred (not 200%)', () => {
    const view = actualSizeView({ width: 100, height: 50 }, pane);
    expect(view.zoom).toBe(1);
    expect(view.panX).toBe(350);
    expect(view.panY).toBe(275);
    expect(formatZoom(view.zoom, fr)).toBe('100 %');
  });

  it('centres at any zoom', () => {
    const view = centerView({ width: 10, height: 10 }, pane, 8);
    expect(worldToScreen(view, { x: 5, y: 5 })).toEqual({ x: 400, y: 300 });
  });
});

describe('stepZoom', () => {
  it('goes to the next step above and below', () => {
    expect(stepZoom(1, 1)).toBe(2);
    expect(stepZoom(1, -1)).toBe(0.5);
    expect(stepZoom(1.5, 1)).toBe(2);
    expect(stepZoom(1.5, -1)).toBe(1);
  });

  it('stays within the limits', () => {
    expect(stepZoom(MAX_ZOOM, 1)).toBe(MAX_ZOOM);
    expect(stepZoom(MIN_ZOOM, -1)).toBe(MIN_ZOOM);
  });

  it('does not stick on a step reached with rounding noise', () => {
    expect(stepZoom(2 * (1 + 1e-9), -1)).toBe(1);
    expect(stepZoom(2 * (1 - 1e-9), 1)).toBe(3);
  });
});

describe('wheelZoomFactor', () => {
  it('zooms in when scrolling up, out when scrolling down', () => {
    expect(wheelZoomFactor(-100, 0, false)).toBeGreaterThan(1);
    expect(wheelZoomFactor(100, 0, false)).toBeLessThan(1);
    expect(wheelZoomFactor(0, 0, false)).toBe(1);
  });

  it('is symmetric', () => {
    expect(wheelZoomFactor(-60, 0, false) * wheelZoomFactor(60, 0, false)).toBeCloseTo(1, 12);
  });

  it('is finer for a pinch (ctrlKey) per pixel, and bounded for huge deltas', () => {
    expect(wheelZoomFactor(-5, 0, true)).toBeGreaterThan(wheelZoomFactor(-5, 0, false));
    expect(wheelZoomFactor(-1e6, 0, false)).toBe(wheelZoomFactor(-240, 0, false));
  });

  it('reads lines and pages', () => {
    expect(wheelZoomFactor(-3, 1, false)).toBeCloseTo(wheelZoomFactor(-48, 0, false), 12);
    expect(wheelZoomFactor(-1, 2, false)).toBeCloseTo(wheelZoomFactor(-100, 0, false), 12);
  });
});

describe('pinchView', () => {
  const start = { zoom: 2, panX: 10, panY: 20 };

  it('scales with the distance of the fingers', () => {
    const middle = { x: 100, y: 100 };
    expect(pinchView(start, middle, 50, middle, 100).zoom).toBe(4);
    expect(pinchView(start, middle, 50, middle, 25).zoom).toBe(1);
  });

  it('keeps the world point under the middle of the fingers, and follows it', () => {
    const startMiddle = { x: 100, y: 100 };
    const middle = { x: 140, y: 80 };
    const world = screenToWorld(start, startMiddle);
    const next = pinchView(start, startMiddle, 50, middle, 75);
    const screen = worldToScreen(next, world);
    expect(screen.x).toBeCloseTo(140, 9);
    expect(screen.y).toBeCloseTo(80, 9);
  });

  it('ignores a pinch that starts at a distance of 0', () => {
    expect(pinchView(start, { x: 0, y: 0 }, 0, { x: 5, y: 5 }, 10)).toBe(start);
  });
});

describe('pairMetrics', () => {
  it('gives the distance and the middle', () => {
    expect(pairMetrics({ x: 0, y: 0 }, { x: 6, y: 8 })).toEqual({ distance: 10, middle: { x: 3, y: 4 } });
  });
});

describe('clampPan', () => {
  const content = { width: 100, height: 100 };
  const pane = { width: 400, height: 300 };

  it('leaves a visible view alone', () => {
    const view = { zoom: 1, panX: 100, panY: 100 };
    expect(clampPan(view, content, pane)).toEqual(view);
  });

  it('keeps a part of the content on screen', () => {
    const lost = clampPan({ zoom: 1, panX: 5000, panY: -5000 }, content, pane, 48);
    expect(lost.panX).toBe(400 - 48);
    expect(lost.panY).toBe(48 - 100);
  });

  it('keeps all of a content that is smaller than the margin', () => {
    const tiny = clampPan({ zoom: 1, panX: 900, panY: 0 }, { width: 10, height: 10 }, pane, 48);
    expect(tiny.panX).toBe(390);
  });
});

describe('pixelAt', () => {
  it('finds the cell under a point of the world', () => {
    expect(pixelAt({ x: 11, y: 5 }, { x: 3, y: 2 }, 4, 10, 10)).toEqual({ x: 2, y: 0 });
    expect(pixelAt({ x: 3, y: 2 }, { x: 3, y: 2 }, 4, 10, 10)).toEqual({ x: 0, y: 0 });
  });

  it('is null outside the image, including just before the origin', () => {
    expect(pixelAt({ x: 2.9, y: 2 }, { x: 3, y: 2 }, 4, 10, 10)).toBeNull();
    expect(pixelAt({ x: 43, y: 2 }, { x: 3, y: 2 }, 4, 10, 10)).toBeNull();
    expect(pixelAt({ x: 42.9, y: 41.9 }, { x: 3, y: 2 }, 4, 10, 10)).toEqual({ x: 9, y: 9 });
  });

  it('is null for a cell size that is not positive', () => {
    expect(pixelAt({ x: 1, y: 1 }, { x: 0, y: 0 }, 0, 2, 2)).toBeNull();
  });

  it('handles fractional cells', () => {
    expect(pixelAt({ x: 7.4, y: 0 }, { x: 0, y: 0 }, 2.5, 10, 1)).toEqual({ x: 2, y: 0 });
  });
});

describe('gridLines', () => {
  it('lists the lines in range, phase included', () => {
    expect(gridLines(3, 8, 0, 30)).toEqual([3, 11, 19, 27]);
    expect(gridLines(3, 8, 3, 11)).toEqual([3, 11]);
  });

  it('works with a start after the range', () => {
    expect(gridLines(30, 10, 0, 25)).toEqual([0, 10, 20]);
  });

  it('is empty for a grid that is too dense, or a bad step', () => {
    expect(gridLines(0, 0.001, 0, 100)).toEqual([]);
    expect(gridLines(0, 0, 0, 100)).toEqual([]);
    expect(gridLines(0, 1, 10, 5)).toEqual([]);
  });
});

describe('splitFromPointer', () => {
  it('is a fraction of the width, kept in [0, 1]', () => {
    expect(splitFromPointer(150, 600)).toBe(0.25);
    expect(splitFromPointer(-20, 600)).toBe(0);
    expect(splitFromPointer(900, 600)).toBe(1);
    expect(splitFromPointer(10, 0)).toBe(0.5);
  });
});

describe('panBy and formatZoom', () => {
  it('moves the content, not the zoom', () => {
    expect(panBy({ zoom: 3, panX: 1, panY: 2 }, 10, -5)).toEqual({ zoom: 3, panX: 11, panY: -3 });
  });

  it('formats a percentage in French', () => {
    expect(formatZoom(1, fr)).toBe('100 %');
    expect(formatZoom(0.125, fr)).toBe('12,5 %');
    expect(formatZoom(8, fr)).toBe('800 %');
    expect(formatZoom(0.125, en)).toBe('12.5%');
    expect(formatZoom(12.5, en)).toBe('1250%');
  });
});

describe('resolveGrid', () => {
  it('keeps a valid grid', () => {
    const grid = { pixelSize: 8, offsetX: 3, offsetY: 2 };
    expect(resolveGrid(grid, { width: 240, height: 240 }, 28)).toBe(grid);
  });

  it('stretches the result over the source without a (valid) grid', () => {
    expect(resolveGrid(undefined, { width: 240, height: 100 }, 30)).toEqual({ pixelSize: 8, offsetX: 0, offsetY: 0 });
    expect(resolveGrid({ pixelSize: 0, offsetX: 0, offsetY: 0 }, { width: 240, height: 100 }, 30).pixelSize).toBe(8);
    expect(resolveGrid({ pixelSize: NaN, offsetX: 0, offsetY: 0 }, { width: 10, height: 10 }, 0).pixelSize).toBe(1);
  });
});

describe('highlightClearMask', () => {
  it('clears (alpha 255) the pixels of the highlighted entry and the transparent ones, and keeps the veil elsewhere', () => {
    const mask = highlightClearMask(Int16Array.from([0, 1, -1, 2, 1]), 1);
    expect(Array.from(mask.filter((_, i) => i % 4 === 3))).toEqual([0, 255, 255, 0, 255]);
    expect(Array.from(mask.filter((_, i) => i % 4 !== 3)).every(v => v === 0)).toBe(true);
    expect(mask).toHaveLength(20);
  });
});
