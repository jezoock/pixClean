import type { CleanupOptions } from './types';

/**
 * Upper bound on full passes of `applyPixelPerfect`. Every pass that changes something either removes a cell
 * from a line (L corners) or straightens a line (bumps), so real images settle in 2 or 3 passes; the cap only
 * guards against a pathological oscillation.
 */
export const PIXEL_PERFECT_MAX_PASSES = 16;

// Neighbour offsets in a fixed order (orthogonals first): this order is the vote's tie-break.
const ORTHO: readonly (readonly [number, number])[] = [
  [0, -1],
  [1, 0],
  [0, 1],
  [-1, 0],
];
const DIAG: readonly (readonly [number, number])[] = [
  [1, -1],
  [1, 1],
  [-1, 1],
  [-1, -1],
];

/** Read-only view of an index grid; out-of-bounds cells read as -2 (never equal to a real colour or to -1). */
class Grid {
  constructor(
    readonly cells: Int16Array,
    readonly width: number,
    readonly height: number,
  ) {}

  at(x: number, y: number): number {
    return x < 0 || y < 0 || x >= this.width || y >= this.height ? -2 : this.cells[y * this.width + x];
  }

  /** True when (x, y) has colour c and belongs to a 2x2 block of c (a fill, or a line 2 px thick or more). */
  inBlock(x: number, y: number, c: number): boolean {
    for (const [dx, dy] of DIAG) {
      if (this.at(x + dx, y) === c && this.at(x, y + dy) === c && this.at(x + dx, y + dy) === c) return true;
    }
    return false;
  }

  /** Number of 8-neighbours of (x, y) with colour c, not counting the listed cells. */
  neighbours(x: number, y: number, c: number, exclude: readonly (readonly [number, number])[] = []): number {
    let n = 0;
    for (const [dx, dy] of [...ORTHO, ...DIAG]) {
      const nx = x + dx;
      const ny = y + dy;
      if (this.at(nx, ny) !== c) continue;
      if (exclude.some(([ex, ey]) => ex === nx && ey === ny)) continue;
      n++;
    }
    return n;
  }
}

/**
 * Colour a removed cell takes: weighted vote of its 8-neighbours that are not the line colour `c`
 * (orthogonal neighbours weigh 2, diagonal ones 1; out-of-bounds and `skip` cells do not vote).
 * -1 (transparent) votes like a colour, so a corner sticking out into the transparent area becomes transparent.
 * Ties go to the first candidate in N, E, S, W, NE, SE, SW, NW order. No candidate: -1.
 */
function vote(g: Grid, x: number, y: number, c: number, skip: readonly [number, number] | null): number {
  const weights = new Map<number, number>();
  const order: number[] = [];
  const add = (dx: number, dy: number, w: number) => {
    if (skip && skip[0] === x + dx && skip[1] === y + dy) return;
    const v = g.at(x + dx, y + dy);
    if (v === -2 || v === c) return;
    if (!weights.has(v)) order.push(v);
    weights.set(v, (weights.get(v) ?? 0) + w);
  };
  for (const [dx, dy] of ORTHO) add(dx, dy, 2);
  for (const [dx, dy] of DIAG) add(dx, dy, 1);
  let best = -1;
  let bestWeight = 0;
  for (const v of order) {
    const w = weights.get(v)!;
    if (w > bestWeight) {
      best = v;
      bestWeight = w;
    }
  }
  return best;
}

/**
 * L rule: (x, y) is the corner of an L made of three cells of its colour along a 1-px line, and is removed.
 * See the module README ("Pixel-perfect cleanup") for the conditions; returns the replacement colour or null.
 */
function lCorner(g: Grid, x: number, y: number, c: number): number | null {
  // Exactly two orthogonal neighbours of colour c, one horizontal and one vertical.
  let hx = 0;
  let vy = 0;
  let count = 0;
  for (const [dx, dy] of ORTHO) {
    if (g.at(x + dx, y + dy) !== c) continue;
    count++;
    if (dx !== 0) {
      if (hx !== 0) return null; // W and E: a straight line, not a corner
      hx = dx;
    } else {
      if (vy !== 0) return null;
      vy = dy;
    }
  }
  if (count !== 2 || hx === 0 || vy === 0) return null;
  // Inner diagonal set = 2x2 block (fill or thick line); outer diagonal set = removing (x, y) would cut it off.
  if (g.at(x + hx, y + vy) === c || g.at(x - hx, y - vy) === c) return null;
  const h: [number, number] = [x + hx, y];
  const v: [number, number] = [x, y + vy];
  // Both arms must be thin line cells too (not the edge of a fill).
  if (g.inBlock(h[0], h[1], c) || g.inBlock(v[0], v[1], c)) return null;
  // It is a stair step, not a deliberate right angle: at least one arm is a single cell (the line does not go
  // on straight past it) and the line turns there (that arm cell has another neighbour of colour c).
  const self: [number, number] = [x, y];
  const shortTurning = (arm: [number, number], dx: number, dy: number, other: [number, number]) =>
    g.at(arm[0] + dx, arm[1] + dy) !== c && g.neighbours(arm[0], arm[1], c, [self, other]) > 0;
  if (!shortTurning(h, hx, 0, v) && !shortTurning(v, 0, vy, h)) return null;
  return vote(g, x, y, c, null);
}

/**
 * Bump rule: (x, y) is a single cell sticking out of a straight 1-px line (`.X.` above `X.X` with the line going on
 * straight for at least two cells on each side). It moves back into the line. Returns the cell that takes colour c
 * and the colour (x, y) takes, or null.
 */
function bump(g: Grid, x: number, y: number, c: number): { fill: [number, number]; color: number } | null {
  // Only the two line cells may touch the bump.
  if (g.neighbours(x, y, c) !== 2) return null;
  for (const [nx, ny] of ORTHO) {
    const tx = ny; // tangent, perpendicular to the normal (nx, ny)
    const ty = nx;
    const gx = x + nx; // the gap in the line
    const gy = y + ny;
    if (g.at(gx, gy) !== -2 && g.at(gx, gy) !== c) {
      const straight = g.at(gx - tx, gy - ty) === c && g.at(gx + tx, gy + ty) === c && g.at(gx - 2 * tx, gy - 2 * ty) === c && g.at(gx + 2 * tx, gy + 2 * ty) === c;
      if (!straight) continue;
      if (g.inBlock(gx - tx, gy - ty, c) || g.inBlock(gx + tx, gy + ty, c)) continue;
      // Filling the gap must not thicken the line on the other side.
      if (g.at(gx + nx - tx, gy + ny - ty) === c || g.at(gx + nx, gy + ny) === c || g.at(gx + nx + tx, gy + ny + ty) === c) continue;
      return { fill: [gx, gy], color: vote(g, x, y, c, [gx, gy]) };
    }
  }
  return null;
}

/**
 * Pixel-perfect outline cleanup on a quantised index grid (-1 = transparent, otherwise a palette/slot index).
 * Removes doubled corners of 1-px lines (L rule) and straightens single-cell bumps on straight 1-px lines (bump
 * rule); fills, lines 2 px thick or more, right angles and isolated cells are left alone. Each pass scans the grid
 * in raster order and applies changes in place (so two corners of the same step are never both removed), the L rule
 * over the whole grid first, then the bump rule. Passes repeat until nothing changes, at most
 * `PIXEL_PERFECT_MAX_PASSES` times, so the output is a fixed point: running it again changes nothing.
 * Pure and deterministic: returns a new array, `indices` is not mutated.
 */
export function applyPixelPerfect(indices: Int16Array, width: number, height: number): Int16Array {
  const out = new Int16Array(indices);
  const g = new Grid(out, width, height);
  for (let pass = 0; pass < PIXEL_PERFECT_MAX_PASSES; pass++) {
    let changed = false;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const c = out[y * width + x];
        if (c < 0) continue;
        const color = lCorner(g, x, y, c);
        if (color === null) continue;
        out[y * width + x] = color;
        changed = true;
      }
    }
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const c = out[y * width + x];
        if (c < 0) continue;
        const fix = bump(g, x, y, c);
        if (fix === null) continue;
        out[fix.fill[1] * width + fix.fill[0]] = c;
        out[y * width + x] = fix.color;
        changed = true;
      }
    }
    if (!changed) break;
  }
  return out;
}

/** Run the enabled cleanup rules on an index grid (the input itself when none is enabled). */
export function applyCleanup(indices: Int16Array, width: number, height: number, options: CleanupOptions): Int16Array {
  return options.pixelPerfect ? applyPixelPerfect(indices, width, height) : indices;
}
