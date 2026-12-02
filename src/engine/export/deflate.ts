/**
 * Minimal real DEFLATE compressor: greedy LZ77 (hash chains, 32 KiB window)
 * emitted as a single fixed-Huffman block (RFC 1951 §3.2.6), wrapped in zlib (RFC 1950).
 */
import { adler32 } from './checksum';

const WINDOW = 32768;
const MIN_MATCH = 3;
const MAX_MATCH = 258;
const MAX_CHAIN = 48;
const HASH_BITS = 15;

const LEN_BASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEN_EXTRA = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DIST_BASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DIST_EXTRA = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];

/** length (3..258) -> index into LEN_BASE */
const LEN_INDEX = new Uint8Array(MAX_MATCH + 1);
for (let i = 0, l = MIN_MATCH; i < LEN_BASE.length; i++) {
  const top = i === LEN_BASE.length - 1 ? MAX_MATCH : LEN_BASE[i + 1] - 1;
  for (; l <= top; l++) LEN_INDEX[l] = i;
}

function distIndex(dist: number): number {
  let lo = 0;
  let hi = DIST_BASE.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (DIST_BASE[mid] <= dist) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

class BitWriter {
  private buf = new Uint8Array(1024);
  private len = 0;
  private bits = 0;
  private nbits = 0;

  /** Write `n` (<= 16) bits, least-significant first. */
  put(value: number, n: number): void {
    this.bits |= value << this.nbits;
    this.nbits += n;
    while (this.nbits >= 8) {
      this.byte(this.bits & 0xff);
      this.bits >>>= 8;
      this.nbits -= 8;
    }
  }

  /** Write a Huffman code (most-significant bit first). */
  code(code: number, n: number): void {
    let rev = 0;
    for (let i = 0; i < n; i++) rev |= ((code >> i) & 1) << (n - 1 - i);
    this.put(rev, n);
  }

  /** Fixed-Huffman literal/length symbol. */
  symbol(s: number): void {
    if (s < 144) this.code(0x30 + s, 8);
    else if (s < 256) this.code(0x190 + (s - 144), 9);
    else if (s < 280) this.code(s - 256, 7);
    else this.code(0xc0 + (s - 280), 8);
  }

  finish(): Uint8Array {
    if (this.nbits > 0) this.byte(this.bits & 0xff);
    this.bits = 0;
    this.nbits = 0;
    return this.buf.subarray(0, this.len);
  }

  private byte(b: number): void {
    if (this.len === this.buf.length) {
      const bigger = new Uint8Array(this.buf.length * 2);
      bigger.set(this.buf);
      this.buf = bigger;
    }
    this.buf[this.len++] = b;
  }
}

/** Raw DEFLATE stream (one final fixed-Huffman block). */
export function deflateRaw(data: Uint8Array): Uint8Array {
  const out = new BitWriter();
  out.put(1, 1); // BFINAL
  out.put(1, 2); // BTYPE = 01 (fixed Huffman)

  const n = data.length;
  const head = new Int32Array(1 << HASH_BITS).fill(-1);
  const prev = new Int32Array(WINDOW).fill(-1);
  const hash = (i: number) => Math.imul((data[i] << 10) ^ (data[i + 1] << 5) ^ data[i + 2], 2654435761) >>> (32 - HASH_BITS);
  const insert = (i: number) => {
    if (i + MIN_MATCH > n) return;
    const h = hash(i);
    prev[i & (WINDOW - 1)] = head[h];
    head[h] = i;
  };

  let i = 0;
  while (i < n) {
    let bestLen = 0;
    let bestDist = 0;
    if (i + MIN_MATCH <= n) {
      const maxLen = Math.min(MAX_MATCH, n - i);
      let cand = head[hash(i)];
      for (let chain = 0; cand >= 0 && i - cand <= WINDOW && chain < MAX_CHAIN; chain++) {
        let l = 0;
        while (l < maxLen && data[cand + l] === data[i + l]) l++;
        if (l > bestLen) {
          bestLen = l;
          bestDist = i - cand;
          if (l === maxLen) break;
        }
        const next = prev[cand & (WINDOW - 1)];
        if (next >= cand) break; // stale slot overwritten by a newer position
        cand = next;
      }
    }
    if (bestLen >= MIN_MATCH) {
      const li = LEN_INDEX[bestLen];
      out.symbol(257 + li);
      if (LEN_EXTRA[li]) out.put(bestLen - LEN_BASE[li], LEN_EXTRA[li]);
      const di = distIndex(bestDist);
      out.code(di, 5);
      if (DIST_EXTRA[di]) out.put(bestDist - DIST_BASE[di], DIST_EXTRA[di]);
      for (let k = 0; k < bestLen; k++) insert(i + k);
      i += bestLen;
    } else {
      out.symbol(data[i]);
      insert(i);
      i++;
    }
  }
  out.symbol(256); // end of block
  return out.finish();
}

/** zlib stream (RFC 1950) around `deflateRaw`. */
export function zlibCompress(data: Uint8Array): Uint8Array {
  const body = deflateRaw(data);
  const out = new Uint8Array(body.length + 6);
  out[0] = 0x78;
  out[1] = 0x9c;
  out.set(body, 2);
  const a = adler32(data);
  out[out.length - 4] = a >>> 24;
  out[out.length - 3] = (a >>> 16) & 0xff;
  out[out.length - 2] = (a >>> 8) & 0xff;
  out[out.length - 1] = a & 0xff;
  return out;
}
