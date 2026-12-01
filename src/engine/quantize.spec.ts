import { describe, expect, it } from 'vitest';
import { quantizeKMeans } from './quantize';
import { makeBuffer, seededRandom, setPixel } from './test-helpers';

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
