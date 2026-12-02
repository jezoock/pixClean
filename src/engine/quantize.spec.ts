import { describe, expect, it } from 'vitest';
import { collectColors, kMeans, quantizeKMeans, type WeightedColor } from './quantize';
import { makeBuffer, seededRandom, setPixel } from './test-helpers';
import type { Rgb } from './types';

describe('quantizeKMeans', () => {
  it('returns an empty palette and -1 assignments for a fully transparent image', () => {
    const buf = makeBuffer(3, 3);
    const { centroids, assignments } = quantizeKMeans(buf.data, 4);
    expect(centroids).toEqual([]);
    expect(Array.from(assignments)).toEqual(new Array(9).fill(-1));
  });

  it('recovers well-separated colours exactly and maps transparent pixels to -1', () => {
    const buf = makeBuffer(4, 1);
    setPixel(buf, 0, 0, [255, 0, 0, 255]);
    setPixel(buf, 1, 0, [0, 255, 0, 255]);
    setPixel(buf, 2, 0, [255, 0, 0, 255]);
    // pixel 3 stays transparent
    const { centroids, assignments } = quantizeKMeans(buf.data, 2);
    expect(centroids).toHaveLength(2);
    expect(assignments[3]).toBe(-1);
    expect(assignments[0]).toBe(assignments[2]);
    expect(assignments[0]).not.toBe(assignments[1]);
    expect(centroids[assignments[0]]).toEqual([255, 0, 0]);
    expect(centroids[assignments[1]]).toEqual([0, 255, 0]);
  });

  it('never returns more centroids than unique colours or than k', () => {
    const buf = makeBuffer(2, 1, [9, 9, 9, 255]);
    setPixel(buf, 1, 0, [200, 10, 10, 255]);
    expect(quantizeKMeans(buf.data, 16).centroids).toHaveLength(2);
    expect(quantizeKMeans(buf.data, 1).centroids).toHaveLength(1);
  });

  it('seeds the first centroid with the most frequent colour', () => {
    const buf = makeBuffer(5, 1, [10, 20, 30, 255]);
    setPixel(buf, 4, 0, [250, 250, 250, 255]);
    // k=1: single cluster centred on the weighted mean, rounded
    const { centroids } = quantizeKMeans(buf.data, 1);
    expect(centroids).toEqual([[Math.round((4 * 10 + 250) / 5), Math.round((4 * 20 + 250) / 5), Math.round((4 * 30 + 250) / 5)]]);
  });

  it('is deterministic and does not mutate its input', () => {
    const rand = seededRandom(42);
    const buf = makeBuffer(16, 16);
    for (let i = 0; i < 256; i++) buf.data.set([Math.floor(rand() * 256), Math.floor(rand() * 256), Math.floor(rand() * 256), 255], i * 4);
    const before = buf.data.slice();
    const a = quantizeKMeans(buf.data, 6);
    const b = quantizeKMeans(buf.data.slice(), 6);
    expect(b.centroids).toEqual(a.centroids);
    expect(Array.from(b.assignments)).toEqual(Array.from(a.assignments));
    expect(buf.data).toEqual(before);
  });

  it('gives the same result regardless of pixel order (weights, not scan order, drive the seeding)', () => {
    const colours: [number, number, number][] = [
      [250, 10, 10],
      [10, 250, 10],
      [10, 10, 250],
    ];
    const make = (order: number[]) => {
      const buf = makeBuffer(order.length, 1);
      order.forEach((c, i) => buf.data.set([...colours[c], 255], i * 4));
      return buf;
    };
    // counts: colour0 x3, colour1 x2, colour2 x1 (all distinct weights)
    const a = quantizeKMeans(make([0, 0, 0, 1, 1, 2]).data, 3).centroids;
    const b = quantizeKMeans(make([2, 1, 0, 1, 0, 0]).data, 3).centroids;
    expect(b).toEqual(a);
  });

  it('keeps assignments within [-1, k)', () => {
    const rand = seededRandom(7);
    const buf = makeBuffer(10, 10);
    for (let i = 0; i < 100; i++) buf.data.set([Math.floor(rand() * 256), Math.floor(rand() * 256), Math.floor(rand() * 256), rand() < 0.2 ? 0 : 255], i * 4);
    const { centroids, assignments } = quantizeKMeans(buf.data, 5);
    for (const a of assignments) {
      expect(a).toBeGreaterThanOrEqual(-1);
      expect(a).toBeLessThan(centroids.length);
    }
  });
});

describe('kMeans with fixed centroids and seeds', () => {
  const colours = (list: [number, number, number, number][]): WeightedColor[] => list.map(([r, g, b, weight]) => ({ r, g, b, weight }));
  const COLOURS = colours([
    [250, 10, 10, 5],
    [240, 20, 20, 5],
    [10, 250, 10, 4],
    [10, 10, 250, 3],
  ]);

  it('returns [...fixed, ...free]: fixed centroids never move, free ones do', () => {
    const fixed: Rgb[] = [[255, 0, 0]];
    const centroids = kMeans(COLOURS, 2, { fixed });
    expect(centroids).toHaveLength(3);
    expect(centroids[0]).toEqual([255, 0, 0]);
    // the two reds go to the fixed centroid, so the free ones are green and blue
    expect(centroids.slice(1).sort()).toEqual([
      [10, 10, 250],
      [10, 250, 10],
    ]);
  });

  it('starts free centroids from the seeds, then fills with K-Means++', () => {
    const centroids = kMeans(COLOURS, 3, { seeds: [[0, 0, 200]] });
    expect(centroids[0]).toEqual([10, 10, 250]); // the seed moved to its cluster's mean
    expect(centroids).toHaveLength(3);
  });

  it('uses at most k seeds and returns only the fixed centroids when k is 0 or there is no colour', () => {
    expect(
      kMeans(COLOURS, 1, {
        seeds: [
          [1, 1, 1],
          [2, 2, 2],
        ],
      }),
    ).toHaveLength(1);
    expect(kMeans(COLOURS, 0, { fixed: [[1, 2, 3]] })).toEqual([[1, 2, 3]]);
    expect(kMeans([], 4, { fixed: [[1, 2, 3]] })).toEqual([[1, 2, 3]]);
  });

  it('stops adding centroids when every colour already sits on one', () => {
    expect(kMeans(COLOURS, 10, { fixed: [[250, 10, 10]] })).toHaveLength(4);
  });

  it('collectColors counts unique opaque colours by descending weight', () => {
    const buf = makeBuffer(4, 1, [1, 2, 3, 255]);
    setPixel(buf, 0, 0, [9, 9, 9, 255]);
    setPixel(buf, 1, 0, [0, 0, 0, 0]);
    expect(collectColors(buf.data)).toEqual([
      { r: 1, g: 2, b: 3, weight: 2 },
      { r: 9, g: 9, b: 9, weight: 1 },
    ]);
  });

  it('quantizeKMeans indexes [...fixed, ...free] in its assignments', () => {
    const buf = makeBuffer(2, 1, [250, 10, 10, 255]);
    setPixel(buf, 1, 0, [10, 250, 10, 255]);
    const { centroids, assignments } = quantizeKMeans(buf.data, 1, { fixed: [[255, 0, 0]] });
    expect(centroids).toEqual([
      [255, 0, 0],
      [10, 250, 10],
    ]);
    expect(Array.from(assignments)).toEqual([0, 1]);
  });
});
