import { normalizeOptions } from './options';
import type { EngineOptions, EngineOptionsInput, PaletteEdit, PaletteEntry, ProcessResult, Rgb } from './types';

/**
 * Pure helpers that record palette edits in the options. Each takes options (normalised first) and an
 * entry of the result computed from those options, and returns new normalised options: the input is not
 * mutated. Run `processPixelArt` again with the returned options to see the edit applied.
 */

/** What the helpers need from a result's palette entry. */
export type PaletteEntryRef = Pick<PaletteEntry, 'id' | 'baseRgb'>;

function withEdits(options: EngineOptionsInput, update: (edits: PaletteEdit[]) => PaletteEdit[]): EngineOptions {
  const o = normalizeOptions(options);
  return normalizeOptions({ ...o, palette: { ...o.palette, edits: update(o.palette.edits.map(e => ({ ...e }))) } });
}

/** The entry's edit, created if needed (identity only), with its anchor moved to the entry's current colour. */
function upsert(edits: PaletteEdit[], entry: PaletteEntryRef, change: (e: PaletteEdit) => void): PaletteEdit[] {
  let edit = edits.find(e => e.id === entry.id);
  if (!edit) {
    edit = { id: entry.id, anchor: [...entry.baseRgb], rgb: null, locked: false, deleted: false, mergeInto: null, added: false };
    edits.push(edit);
  } else if (!edit.added && !edit.locked) {
    edit.anchor = [...entry.baseRgb];
  }
  change(edit);
  return edits;
}

/** Replace the output colour of an entry (null restores the computed colour). A locked entry moves to the new colour. */
export function setPaletteColor(options: EngineOptionsInput, entry: PaletteEntryRef, rgb: Rgb | null): EngineOptions {
  return withEdits(options, edits =>
    upsert(edits, entry, e => {
      if (e.added && rgb) e.anchor = [...rgb];
      e.rgb = rgb && !e.added ? [...rgb] : null;
    }),
  );
}

/** Lock (fixed centroid at its current output colour, kept across recomputes) or unlock an entry. */
export function lockPaletteColor(options: EngineOptionsInput, entry: PaletteEntryRef, locked = true): EngineOptions {
  return withEdits(options, edits =>
    upsert(edits, entry, e => {
      e.locked = locked;
      if (locked) {
        e.deleted = false;
        e.mergeInto = null;
      }
    }),
  );
}

/** Delete an entry: its cells go to their nearest remaining entry. An added colour is simply removed. */
export function deletePaletteColor(options: EngineOptionsInput, entry: PaletteEntryRef): EngineOptions {
  return withEdits(options, edits => {
    const existing = edits.find(e => e.id === entry.id);
    if (existing?.added) return edits.filter(e => e !== existing);
    return upsert(edits, entry, e => {
      e.deleted = true;
      e.locked = false;
      e.mergeInto = null;
    });
  });
}

/** Merge `from` into `into`: the cells of `from` take `into`. `into` gets an identity edit so that it can be found again. */
export function mergePaletteColors(options: EngineOptionsInput, from: PaletteEntryRef, into: PaletteEntryRef): EngineOptions {
  if (from.id === into.id) return normalizeOptions(options);
  return withEdits(options, edits => {
    upsert(edits, into, () => {});
    return upsert(edits, from, e => {
      e.mergeInto = into.id;
      e.deleted = false;
      e.locked = false;
    });
  });
}

/** Add a user colour (a fixed centroid, counted in `maxColors`). Returns the new options and the new entry's id. */
export function addPaletteColor(options: EngineOptionsInput, rgb: Rgb): { options: EngineOptions; id: string } {
  const o = normalizeOptions(options);
  const taken = new Set([...o.palette.edits.map(e => e.id), ...o.palette.hostColors.map(h => h.id)]);
  let n = 1;
  while (taken.has(`u${n}`)) n++;
  const id = `u${n}`;
  const edit: PaletteEdit = { id, anchor: [...rgb], rgb: null, locked: false, deleted: false, mergeInto: null, added: true };
  return { options: withEdits(o, edits => [...edits, edit]), id };
}

/** Forget every edit of an entry: it becomes a plain computed (or host) colour again. */
export function resetPaletteColor(options: EngineOptionsInput, id: string): EngineOptions {
  return withEdits(options, edits => edits.filter(e => e.id !== id));
}

/**
 * Convert the rank-based overrides migrated from v1 into anchored edits, using a result computed from these
 * options (so ranks still point where v1 pointed). Entries that already have an override keep it.
 */
export function anchorLegacyOverrides(options: EngineOptionsInput, result: Pick<ProcessResult, 'palette'>): EngineOptions {
  const o = normalizeOptions(options);
  let next = o;
  for (const { index, rgb } of o.palette.legacyOverrides) {
    const entry = result.palette[index];
    if (!entry || next.palette.edits.some(e => e.id === entry.id && e.rgb !== null)) continue;
    next = setPaletteColor(next, entry, rgb);
  }
  return normalizeOptions({ ...next, palette: { ...next.palette, legacyOverrides: [] } });
}
