import { describe, expect, it } from 'vitest';
import { adler32, crc32 } from './checksum';

const ascii = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0));

describe('checksums', () => {
  it('crc32 known vectors', () => {
    expect(crc32(new Uint8Array(0))).toBe(0);
    expect(crc32(ascii('123456789'))).toBe(0xcbf43926);
    expect(crc32(ascii('IEND'))).toBe(0xae426082);
    expect(crc32(ascii('The quick brown fox jumps over the lazy dog'))).toBe(0x414fa339);
  });

  it('crc32 can be continued', () => {
    expect(crc32(ascii('6789'), crc32(ascii('12345')))).toBe(0xcbf43926);
  });

  it('adler32 known vectors', () => {
    expect(adler32(new Uint8Array(0))).toBe(1);
    expect(adler32(ascii('Wikipedia'))).toBe(0x11e60398);
  });
});
