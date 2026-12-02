import { rgbToHex } from './color';
import { DEFAULT_METRIC, nearestIndex, rgbDistSq, type ColorMetric } from './color-metric';
import { assignPixels, collectColors, kMeans, type WeightedColor } from './quantize';
import type { EngineOptions, HostColor, PaletteEdit, PaletteEntry, PaletteEntrySource, PaletteRef, Rgb } from './types';

/** One colour of a palette being resolved: a fixed or free centroid, maybe bound to an edit. */
export interface PaletteSlot {
  /** Stable id, or null for an anonymous cluster (named by `finalizePalette`). */
  id: string | null;
  /** Centroid: the colour cells are assigned by. */
  base: Rgb;
  fixed: boolean;
  source: PaletteEntrySource;
  edit: PaletteEdit | null;
  /** Deleted or merged into another slot: never in the output palette. */
  removed: boolean;
}

export interface ResolvedPalette {
  slots: PaletteSlot[];
  /** Slot index per cell after delete/merge remapping; -1 for transparent cells. */
  assignments: Int16Array;
  /** Ids of the edits bound to nothing in this run. */
  unmatchedEdits: string[];
}

const isFixedEdit = (e: PaletteEdit): boolean => (e.locked || e.added) && !e.deleted;

/**
 * Pick at most `n` candidates by usage: every colour votes (with its weight) for its nearest centroid among
 * `competitors` and `candidates`; candidates with no vote are never picked. Returns candidate positions
 * in candidate order.
 */
function selectByUsage(colors: readonly WeightedColor[], candidates: readonly Rgb[], competitors: readonly Rgb[], n: number, metric: ColorMetric): number[] {
  if (n <= 0 || candidates.length === 0) return [];
  const all = competitors.concat(candidates);
  const usage = new Float64Array(candidates.length);
  for (const c of colors) {
    const j = nearestIndex(metric, c.r, c.g, c.b, all) - competitors.length;
    if (j >= 0) usage[j] += c.weight;
  }
  return candidates
    .map((_, i) => i)
    .filter(i => usage[i] > 0)
    .sort((a, b) => usage[b] - usage[a] || a - b)
    .slice(0, n)
    .sort((a, b) => a - b);
}

/**
 * Build the palette slots for `options.palette`, quantise, bind the edits and apply deletions and merges.
 * `sampled` is the RGBA grid (alpha 0 or 255).
 */
export function resolvePalette(sampled: Uint8ClampedArray, options: EngineOptions, metric: ColorMetric = DEFAULT_METRIC): ResolvedPalette {
  const { source, hostColors, limitHostColors, edits } = options.palette;
  const colors = collectColors(sampled);
  const editById = new Map(edits.map(e => [e.id, e]));
  const bound = new Set<string>();
  const slots: PaletteSlot[] = [];
  const usesHost = source === 'host' || source === 'seeded';
  const hostIds = new Set(usesHost ? hostColors.map(h => h.id) : []);

  const hostSlot = (h: HostColor, fixed: boolean): PaletteSlot => {
    const edit = editById.get(h.id) ?? null;
    if (edit) bound.add(edit.id);
    const locked = !!edit?.locked;
    return { id: h.id, base: locked && edit?.rgb ? edit.rgb : h.rgb, fixed: fixed || locked, source: 'host', edit, removed: false };
  };

  // Host colours the user did not delete. A deleted one simply takes no part: its cells go to the nearest remaining colour.
  const hostCandidates: HostColor[] = [];
  for (const h of usesHost ? hostColors : []) {
    const edit = editById.get(h.id);
    if (edit?.deleted && !edit.added) bound.add(edit.id);
    else hostCandidates.push(h);
  }

  // Locked and added colours that are not host colours: fixed centroids in every source.
  const editSlots: PaletteSlot[] = [];
  for (const e of edits) {
    if (hostIds.has(e.id)) continue;
    if (e.added && e.deleted) {
      bound.add(e.id);
      continue;
    }
    if (!isFixedEdit(e)) continue;
    bound.add(e.id);
    editSlots.push({ id: e.id, base: e.rgb ?? e.anchor, fixed: true, source: e.added ? 'added' : 'auto', edit: e, removed: false });
  }

  const pending = edits.filter(e => !bound.has(e.id) && !isFixedEdit(e) && !e.added);
  let result: { slots: PaletteSlot[]; assignments: Int16Array; bound: Set<string> };

  if (source === 'host') {
    let kept = hostCandidates;
    if (limitHostColors) {
      const locked = hostCandidates.filter(h => editById.get(h.id)?.locked);
      const others = hostCandidates.filter(h => !editById.get(h.id)?.locked);
      const competitors = editSlots.map(s => s.base).concat(locked.map(h => editById.get(h.id)?.rgb ?? h.rgb));
      const budget = options.maxColors - editSlots.length - locked.length;
      const picked = new Set(
        selectByUsage(
          colors,
          others.map(h => h.rgb),
          competitors,
          budget,
          metric,
        ).map(i => others[i].id),
      );
      kept = hostCandidates.filter(h => editById.get(h.id)?.locked || picked.has(h.id));
    }
    slots.push(...kept.map(h => hostSlot(h, true)));
    slots.push(...editSlots);
    result = bindAndAssign(sampled, slots, pending, bound, metric);
  } else {
    if (source === 'seeded') slots.push(...hostCandidates.filter(h => editById.get(h.id)?.locked).map(h => hostSlot(h, true)));
    slots.push(...editSlots);
    const fixedCount = slots.length;
    const free = Math.max(0, options.maxColors - fixedCount);
    const unlockedHosts = source === 'seeded' ? hostCandidates.filter(h => !editById.get(h.id)?.locked) : [];

    /** Quantise with the given edit seeds first, then host seeds (seeded source), then K-Means++. */
    const attempt = (editSeeds: { edit: PaletteEdit; rgb: Rgb }[]) => {
      const fixed = slots.slice(0, fixedCount);
      const hostBudget = free - editSeeds.length;
      const picked = selectByUsage(
        colors,
        unlockedHosts.map(h => h.rgb),
        fixed.map(s => s.base).concat(editSeeds.map(s => s.rgb)),
        hostBudget,
        metric,
      );
      const hostSeeds = picked.map(i => unlockedHosts[i]);
      const seeds = editSeeds.map(s => s.rgb).concat(hostSeeds.map(h => h.rgb));
      const centroids = kMeans(colors, free, { fixed: fixed.map(s => s.base), seeds, metric });
      const attemptBound = new Set(bound);
      const all = fixed.slice();
      for (let j = fixedCount; j < centroids.length; j++) {
        const k = j - fixedCount;
        const editSeed = editSeeds[k];
        const hostSeed = editSeed ? undefined : hostSeeds[k - editSeeds.length];
        if (editSeed) {
          all.push({ id: editSeed.edit.id, base: centroids[j], fixed: false, source: 'auto', edit: editSeed.edit, removed: false });
          attemptBound.add(editSeed.edit.id);
        } else if (hostSeed) {
          const edit = editById.get(hostSeed.id) ?? null;
          if (edit) attemptBound.add(edit.id);
          all.push({ id: hostSeed.id, base: centroids[j], fixed: false, source: 'host', edit, removed: false });
        } else {
          all.push({ id: null, base: centroids[j], fixed: false, source: 'auto', edit: null, removed: false });
        }
      }
      return bindAndAssign(
        sampled,
        all,
        pending.filter(e => !attemptBound.has(e.id)),
        attemptBound,
        metric,
      );
    };

    result = attempt([]);

    // An edited colour that is still in the image but lost its cluster (typically after maxColors went down) keeps a
    // slot: quantise again with the edited colours as seeds, so changing the colour count keeps them. Not needed
    // otherwise, so a plain recolour never changes the clustering.
    const recolours = pending.filter(e => e.rgb !== null && !e.deleted && e.mergeInto === null && !hostIds.has(e.id));
    const inImage = (e: PaletteEdit) => colors.some(c => metric.distSq(c.r, c.g, c.b, e.anchor[0], e.anchor[1], e.anchor[2]) <= metric.matchThresholdSq);
    if (recolours.some(e => !result.bound.has(e.id) && inImage(e))) {
      const first = result;
      const seeds = recolours
        .filter(e => first.bound.has(e.id) || inImage(e))
        .slice(0, free)
        .map(edit => ({ edit, rgb: first.slots.find(s => s.edit === edit)?.base ?? edit.anchor }));
      result = attempt(seeds);
    }
  }

  const { assignments } = result;
  slots.splice(0, slots.length, ...result.slots);
  bound.clear();
  result.bound.forEach(id => bound.add(id));

  remapRemoved(slots, assignments, sampled, metric);

  return { slots, assignments, unmatchedEdits: edits.filter(e => !bound.has(e.id)).map(e => e.id) };
}

/**
 * Assign every cell to its nearest slot, then bind `pending` edits to anonymous, non-empty slots by nearest anchor
 * (greedy, global, within the threshold). Slots bound to an edit by provenance (seeds) but left empty lose it.
 */
function bindAndAssign(
  sampled: Uint8ClampedArray,
  input: readonly PaletteSlot[],
  pending: readonly PaletteEdit[],
  alreadyBound: ReadonlySet<string>,
  metric: ColorMetric,
): { slots: PaletteSlot[]; assignments: Int16Array; bound: Set<string> } {
  const slots = input.slice();
  const bound = new Set(alreadyBound);
  const assignments = assignPixels(
    sampled,
    slots.map(s => s.base),
    metric,
  );
  const used = new Int32Array(slots.length);
  for (const a of assignments) if (a >= 0) used[a]++;

  const candidates = pending.slice();
  slots.forEach((s, i) => {
    if (s.fixed || used[i] > 0 || s.source !== 'auto' || s.edit === null) return;
    bound.delete(s.edit.id);
    candidates.push(s.edit);
    slots[i] = { ...s, id: null, edit: null };
  });

  const pairs: { d: number; e: number; s: number }[] = [];
  candidates.forEach((e, ei) =>
    slots.forEach((s, si) => {
      if (s.id !== null || used[si] === 0) return;
      const d = rgbDistSq(metric, e.anchor, s.base);
      if (d <= metric.matchThresholdSq) pairs.push({ d, e: ei, s: si });
    }),
  );
  pairs.sort((a, b) => a.d - b.d || a.e - b.e || a.s - b.s);
  for (const { e, s } of pairs) {
    const edit = candidates[e];
    if (bound.has(edit.id) || slots[s].id !== null) continue;
    slots[s] = { ...slots[s], id: edit.id, edit };
    bound.add(edit.id);
  }
  return { slots, assignments, bound };
}

const NEAREST = -2;

/**
 * Where the cells of each slot go: itself, another slot (merge, followed through chains), or NEAREST (deleted).
 * A merge whose target is missing, or a cycle, leaves the slot as is.
 */
function slotTargets(slots: readonly PaletteSlot[]): Int32Array {
  const byId = new Map<string, number>();
  slots.forEach((s, i) => {
    if (s.id !== null) byId.set(s.id, i);
  });
  const targets = new Int32Array(slots.length);
  const follow = (start: number): number => {
    const seen = new Set([start]);
    for (let i = start; ;) {
      const edit = slots[i].edit;
      if (edit?.deleted) return NEAREST;
      const next = edit?.mergeInto != null ? byId.get(edit.mergeInto) : undefined;
      if (next === undefined) return i;
      if (seen.has(next)) return start; // cycle: the merge is ignored
      seen.add(next);
      i = next;
    }
  };
  slots.forEach((_, i) => {
    targets[i] = follow(i);
  });
  return targets;
}

function remapRemoved(slots: PaletteSlot[], assignments: Int16Array, sampled: Uint8ClampedArray, metric: ColorMetric): void {
  const targets = slotTargets(slots);
  const remaining = (j: number) => targets[j] === j;
  if (!slots.some((_, j) => remaining(j))) return; // nothing would be left: ignore deletions and merges
  slots.forEach((s, j) => {
    if (!remaining(j)) slots[j] = { ...s, removed: true };
  });
  const centroids = slots.map(s => s.base);
  for (let i = 0; i < assignments.length; i++) {
    const a = assignments[i];
    if (a < 0 || remaining(a)) continue;
    const t = targets[a];
    if (t !== NEAREST) {
      assignments[i] = t;
      continue;
    }
    const p = i * 4;
    assignments[i] = nearestIndex(metric, sampled[p], sampled[p + 1], sampled[p + 2], centroids, remaining);
  }
}

/** Greedy global nearest matching of `items` to `refs` within the threshold. Returns, per item, a ref position or -1. */
function matchByColor(items: readonly Rgb[], refs: readonly Rgb[], metric: ColorMetric): Int32Array {
  const out = new Int32Array(items.length).fill(-1);
  const pairs: { d: number; i: number; r: number }[] = [];
  items.forEach((c, i) =>
    refs.forEach((rc, r) => {
      const d = rgbDistSq(metric, c, rc);
      if (d <= metric.matchThresholdSq) pairs.push({ d, i, r });
    }),
  );
  pairs.sort((a, b) => a.d - b.d || a.i - b.i || a.r - b.r);
  const refUsed = new Uint8Array(refs.length);
  for (const { i, r } of pairs) {
    if (out[i] >= 0 || refUsed[r]) continue;
    out[i] = r;
    refUsed[r] = 1;
  }
  return out;
}

function isRgb(v: unknown): v is Rgb {
  return Array.isArray(v) && v.length >= 3 && v.slice(0, 3).every(c => typeof c === 'number' && Number.isFinite(c));
}

/**
 * Turn resolved slots and the final cell indices (after despeckle) into the output palette:
 * counts, order (descending count), ids for anonymous clusters, override colours and palette indices.
 */
export function finalizePalette(
  slots: readonly PaletteSlot[],
  slotIndices: Int16Array,
  options: EngineOptions,
  previousPalette: readonly PaletteRef[] | undefined,
  metric: ColorMetric = DEFAULT_METRIC,
): { palette: PaletteEntry[]; indices: Int16Array } {
  const counts = new Int32Array(slots.length);
  for (const a of slotIndices) if (a >= 0) counts[a]++;

  const order = slots
    .map((_, i) => i)
    .filter(i => !slots[i].removed && (counts[i] > 0 || slots[i].edit?.locked || slots[i].source === 'added'))
    .sort((a, b) => counts[b] - counts[a] || a - b);

  // Ids: carried over from the previous palette (by colour), else fresh `c<n>`, never reusing a known id.
  const ids = order.map(i => slots[i].id);
  const previous = (Array.isArray(previousPalette) ? previousPalette : []).filter((p): p is PaletteRef => !!p && typeof p.id === 'string' && p.id !== '' && isRgb(p.rgb));
  const reserved = new Set<string>([...slots.flatMap(s => (s.id === null ? [] : [s.id])), ...options.palette.edits.map(e => e.id), ...options.palette.hostColors.map(h => h.id)]);
  const anonymous = order.map((_, k) => k).filter(k => ids[k] === null);
  const candidates = previous.filter(p => !reserved.has(p.id));
  const matched = matchByColor(
    anonymous.map(k => slots[order[k]].base),
    candidates.map(p => (isRgb(p.baseRgb) ? p.baseRgb : p.rgb)),
    metric,
  );
  anonymous.forEach((k, m) => {
    if (matched[m] >= 0) ids[k] = candidates[matched[m]].id;
  });
  for (const p of previous) reserved.add(p.id);
  let next = 1;
  for (let k = 0; k < ids.length; k++) {
    if (ids[k] !== null) continue;
    while (reserved.has(`c${next}`)) next++;
    ids[k] = `c${next}`;
    reserved.add(ids[k]!);
  }

  const legacy = new Map(options.palette.legacyOverrides.map(o => [o.index, o.rgb]));
  const palette: PaletteEntry[] = order.map((i, index) => {
    const s = slots[i];
    const override = s.edit?.rgb ?? (s.edit?.locked ? null : (legacy.get(index) ?? null));
    const rgb: Rgb = override ? [override[0], override[1], override[2]] : [s.base[0], s.base[1], s.base[2]];
    return {
      index,
      id: ids[index]!,
      rgb,
      hex: rgbToHex(rgb[0], rgb[1], rgb[2]),
      count: counts[i],
      baseRgb: [s.base[0], s.base[1], s.base[2]],
      source: s.source,
      locked: s.fixed && !!s.edit?.locked,
      edited: override !== null,
    };
  });

  const remap = new Int16Array(slots.length).fill(-1);
  order.forEach((slot, index) => {
    remap[slot] = index;
  });
  const indices = new Int16Array(slotIndices.length);
  for (let i = 0; i < slotIndices.length; i++) indices[i] = slotIndices[i] < 0 ? -1 : remap[slotIndices[i]];

  return { palette, indices };
}
