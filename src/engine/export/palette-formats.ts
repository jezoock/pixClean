/** Palette file formats: GIMP .gpl, Lospec-style .hex and JASC-PAL .pal. Pure string in / string out. */
import type { Rgb } from '../types';

export interface PaletteWriteOptions {
  /** One optional name per colour (same order). */
  names?: readonly (string | undefined)[];
  /** Palette name (.gpl only). */
  name?: string;
}

export interface ParsedPalette {
  colors: Rgb[];
  /** Same length as `colors`; `undefined` when a colour has no name. */
  names: (string | undefined)[];
  /** Palette name, when the format has one and it was present. */
  name?: string;
}

export type PaletteFormat = 'gpl' | 'hex' | 'pal';

const byte = (v: number): number => (Number.isFinite(v) ? Math.max(0, Math.min(255, Math.round(v))) : 0);
const oneLine = (s: string): string => s.replace(/[\r\n]+/g, ' ').trim();
const hex2 = (v: number): string => byte(v).toString(16).padStart(2, '0');

function splitLines(text: string): string[] {
  return (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text).split(/\r\n|\r|\n/);
}

/** GIMP palette (.gpl). */
export function formatGpl(colors: readonly Rgb[], options: PaletteWriteOptions = {}): string {
  const lines = ['GIMP Palette', `Name: ${oneLine(options.name ?? 'Untitled') || 'Untitled'}`, 'Columns: 0', '#'];
  colors.forEach((c, i) => {
    const raw = options.names?.[i];
    const name = raw === undefined ? '' : oneLine(raw);
    const nums = c.map(v => String(byte(v)).padStart(3, ' ')).join(' ');
    lines.push(name ? `${nums}\t${name}` : nums);
  });
  return lines.join('\n') + '\n';
}

export function parseGpl(text: string): ParsedPalette {
  const lines = splitLines(text);
  let i = 0;
  while (i < lines.length && lines[i].trim() === '') i++;
  if (lines[i]?.trim() !== 'GIMP Palette') throw new Error('Not a GIMP palette: missing "GIMP Palette" header');
  const result: ParsedPalette = { colors: [], names: [] };
  for (i++; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === '' || line.startsWith('#')) continue;
    const meta = /^(Name|Columns)\s*:\s*(.*)$/i.exec(line);
    if (meta) {
      if (meta[1].toLowerCase() === 'name' && meta[2].trim()) result.name = meta[2].trim();
      continue;
    }
    const m = /^(\d+)\s+(\d+)\s+(\d+)(?:\s+(.*))?$/.exec(line);
    if (!m) continue;
    result.colors.push([byte(+m[1]), byte(+m[2]), byte(+m[3])]);
    result.names.push(m[4]?.trim() || undefined);
  }
  return result;
}

/** Lospec-style hex list: one `rrggbb` per line, lowercase, no `#`. */
export function formatHex(colors: readonly Rgb[]): string {
  return colors.map(c => c.map(hex2).join('')).join('\n') + (colors.length ? '\n' : '');
}

/** Accepts `rrggbb`, `#rrggbb`, `RRGGBB` and `rgb` shorthand; anything else (comments, junk) is skipped. */
export function parseHex(text: string): ParsedPalette {
  const result: ParsedPalette = { colors: [], names: [] };
  for (const raw of splitLines(text)) {
    const line = raw.trim();
    const m = /^#?([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(line);
    if (!m) continue;
    let h = m[1];
    if (h.length === 3) h = [...h].map(ch => ch + ch).join('');
    result.colors.push([parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]);
    result.names.push(undefined);
  }
  return result;
}

/** JASC-PAL (.pal), CRLF line endings as written by Paint Shop Pro. Names are not representable. */
export function formatJascPal(colors: readonly Rgb[]): string {
  return ['JASC-PAL', '0100', String(colors.length), ...colors.map(c => c.map(byte).join(' '))].join('\r\n') + '\r\n';
}

export function parseJascPal(text: string): ParsedPalette {
  const lines = splitLines(text)
    .map(l => l.trim())
    .filter(l => l !== '' && !l.startsWith('#') && !l.startsWith(';'));
  if (lines[0] !== 'JASC-PAL') throw new Error('Not a JASC palette: missing "JASC-PAL" header');
  if (lines[1] !== '0100') throw new Error(`Unsupported JASC-PAL version "${lines[1] ?? ''}"`);
  const count = Number.parseInt(lines[2] ?? '', 10);
  if (!Number.isInteger(count) || count < 0) throw new Error('Invalid JASC-PAL colour count');
  const result: ParsedPalette = { colors: [], names: [] };
  for (const line of lines.slice(3, 3 + count)) {
    const m = /^(\d+)\s+(\d+)\s+(\d+)/.exec(line);
    if (!m) throw new Error(`Invalid JASC-PAL colour line "${line}"`);
    result.colors.push([byte(+m[1]), byte(+m[2]), byte(+m[3])]);
    result.names.push(undefined);
  }
  return result;
}

export function formatPalette(format: PaletteFormat, colors: readonly Rgb[], options: PaletteWriteOptions = {}): string {
  return format === 'gpl' ? formatGpl(colors, options) : format === 'hex' ? formatHex(colors) : formatJascPal(colors);
}

export function parsePalette(format: PaletteFormat, text: string): ParsedPalette {
  return format === 'gpl' ? parseGpl(text) : format === 'hex' ? parseHex(text) : parseJascPal(text);
}
