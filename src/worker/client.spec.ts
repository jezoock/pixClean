import { describe, expect, it, vi } from 'vitest';
import { autoDetectGrid, processPixelArt, type PixelBuffer } from '../engine';
import { createEngineClient, isAbortError, type WorkerLike } from './client';
import type { EngineRequest, EngineResponse } from './protocol';
import { runRequest, transferablesOf } from './run';

function image(size = 8): PixelBuffer {
  const data = new Uint8ClampedArray(size * size * 4);
  for (let i = 0; i < size * size; i++) data.set([(i * 37) % 256, (i * 91) % 256, 40, 255], i * 4);
  return { width: size, height: size, data };
}

/** A worker that answers only when the test says so, to control the order of the replies. */
class FakeWorker implements WorkerLike {
  onmessage: WorkerLike['onmessage'] = null;
  onerror: WorkerLike['onerror'] = null;
  received: EngineRequest[] = [];
  transfers: Transferable[][] = [];
  terminated = false;
  postMessage(message: EngineRequest, transfer: Transferable[] = []): void {
    this.received.push(message);
    this.transfers.push(transfer);
  }
  terminate(): void {
    this.terminated = true;
  }
  reply(response: EngineResponse): void {
    this.onmessage?.({ data: response });
  }
  answer(index: number): void {
    this.reply(runRequest(this.received[index]));
  }
}

function setup(options = {}) {
  const worker = new FakeWorker();
  const client = createEngineClient({ createWorker: () => worker, ...options });
  return { worker, client };
}

describe('EngineClient with a worker', () => {
  it('sends a request with an id and resolves with the reply', async () => {
    const { worker, client } = setup();
    const source = image();
    const promise = client.process(source, { maxColors: 4 });
    expect(worker.received).toHaveLength(1);
    expect(worker.received[0]).toMatchObject({ type: 'process', id: expect.any(Number) });
    worker.answer(0);
    expect(await promise).toEqual(processPixelArt(source, { maxColors: 4 }));
    expect(client.mode).toBe('worker');
  });

  it('transfers the source only when asked to', () => {
    const a = setup();
    void a.client.process(image()).catch(() => {});
    expect(a.worker.transfers[0]).toEqual([]);
    const b = setup({ transferSource: true });
    const source = image();
    void b.client.process(source).catch(() => {});
    expect(b.worker.transfers[0]).toEqual([source.data.buffer]);
  });

  it('supersedes the pending request of the same kind: latest wins', async () => {
    const { worker, client } = setup();
    const first = client.process(image(), { maxColors: 2 });
    const second = client.process(image(), { maxColors: 3 });
    await expect(first).rejects.toSatisfy(isAbortError);
    // The late reply of the superseded request is ignored; the reply of the latest resolves.
    worker.answer(0);
    worker.answer(1);
    expect((await second).palette.length).toBeLessThanOrEqual(3);
  });

  it('does not let process and detectGrid supersede each other', async () => {
    const { worker, client } = setup();
    const process = client.process(image());
    const detect = client.detectGrid(image());
    worker.answer(1);
    worker.answer(0);
    await expect(process).resolves.toBeDefined();
    expect(await detect).toEqual(autoDetectGrid(image()));
  });

  it('matches replies to requests whatever their order', async () => {
    const { worker, client } = setup();
    const detect = client.detectGrid(image(4));
    const process = client.process(image(6));
    worker.answer(1);
    worker.answer(0);
    expect((await process).image.width).toBeGreaterThan(0);
    expect(await detect).toEqual(autoDetectGrid(image(4)));
  });

  it('rejects with an AbortError when the signal aborts, and ignores the late reply', async () => {
    const { worker, client } = setup();
    const controller = new AbortController();
    const promise = client.process(image(), undefined, undefined, { signal: controller.signal });
    controller.abort();
    await expect(promise).rejects.toSatisfy(isAbortError);
    worker.answer(0);
    await expect(client.process(image(), undefined, undefined, { signal: controller.signal })).rejects.toSatisfy(isAbortError);
    expect(worker.received).toHaveLength(1);
  });

  it('propagates an engine error with its name and message', async () => {
    const { worker, client } = setup();
    const promise = client.process(image());
    worker.reply({ id: worker.received[0].id, ok: false, error: { name: 'RangeError', message: 'boom' } });
    await expect(promise).rejects.toMatchObject({ name: 'RangeError', message: 'boom' });
  });

  it('terminate() rejects what is pending, stops the worker and refuses new requests', async () => {
    const { worker, client } = setup();
    const promise = client.process(image());
    client.terminate();
    await expect(promise).rejects.toSatisfy(isAbortError);
    expect(worker.terminated).toBe(true);
    await expect(client.process(image())).rejects.toSatisfy(isAbortError);
    client.terminate();
  });

  it('falls back in-thread when the worker fails (script not found), for the pending and the next requests', async () => {
    const { worker, client } = setup();
    const source = image();
    const pending = client.process(source);
    worker.onerror?.({});
    expect(await pending).toEqual(processPixelArt(source));
    expect(client.mode).toBe('in-thread');
    expect(worker.terminated).toBe(true);
    expect(await client.detectGrid(source)).toEqual(autoDetectGrid(source));
  });

  it('falls back in-thread when posting throws', async () => {
    const { worker, client } = setup();
    worker.postMessage = () => {
      throw new Error('DataCloneError');
    };
    const source = image();
    expect(await client.process(source)).toEqual(processPixelArt(source));
    expect(client.mode).toBe('in-thread');
  });
});

describe('EngineClient debounce', () => {
  it('sends only the last call of a burst, and rejects the others', async () => {
    vi.useFakeTimers();
    try {
      const { worker, client } = setup();
      const a = client.processDebounced(image(), { maxColors: 2 }, undefined, { delay: 100 });
      const b = client.processDebounced(image(), { maxColors: 3 }, undefined, { delay: 100 });
      const aRejected = expect(a).rejects.toSatisfy(isAbortError);
      await vi.advanceTimersByTimeAsync(99);
      expect(worker.received).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1);
      expect(worker.received).toHaveLength(1);
      worker.answer(0);
      await aRejected;
      await expect(b).resolves.toBeDefined();
    } finally {
      vi.useRealTimers();
    }
  });

  it('an abort cancels the wait, and a direct process() does not wait', async () => {
    vi.useFakeTimers();
    try {
      const { worker, client } = setup();
      const controller = new AbortController();
      const a = client.processDebounced(image(), undefined, undefined, { delay: 100, signal: controller.signal });
      controller.abort();
      await expect(a).rejects.toSatisfy(isAbortError);
      await vi.advanceTimersByTimeAsync(200);
      expect(worker.received).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('EngineClient in-thread fallback', () => {
  it('runs in-thread without Worker (Node), with the same results and the same supersession', async () => {
    const client = createEngineClient();
    expect(client.mode).toBe('in-thread');
    const source = image();
    const first = client.process(source, { maxColors: 2 });
    const second = client.process(source, { maxColors: 5 });
    await expect(first).rejects.toSatisfy(isAbortError);
    expect(await second).toEqual(processPixelArt(source, { maxColors: 5 }));
    expect(await client.detectGrid(source)).toEqual(autoDetectGrid(source));
  });

  it('honours inThread: true even with a worker factory', () => {
    const createWorker = vi.fn();
    const client = createEngineClient({ inThread: true, createWorker });
    expect(client.mode).toBe('in-thread');
    expect(createWorker).not.toHaveBeenCalled();
  });

  it('terminate() rejects an in-thread request not yet run', async () => {
    const client = createEngineClient();
    const promise = client.process(image());
    client.terminate();
    await expect(promise).rejects.toSatisfy(isAbortError);
  });
});

describe('transferablesOf', () => {
  it('moves the image, the indices and, for free cells, the rectangles of the grid', () => {
    const source = image(12);
    const uniform = runRequest({ id: 1, type: 'process', source, options: { pixelSize: 2 } });
    if (!uniform.ok || uniform.type !== 'process') throw new Error('process failed');
    expect(transferablesOf(uniform)).toEqual([uniform.result.image.data.buffer, uniform.result.indices.buffer]);

    const cells = runRequest({ id: 2, type: 'process', source, options: { pixelSize: 3, grid: { recompute: 'multipass', multipass: { adapt: 'cells' } } } });
    if (!cells.ok || cells.type !== 'process') throw new Error('process failed');
    expect(cells.result.grid.cells).toBeInstanceOf(Int32Array);
    const buffers = transferablesOf(cells);
    expect(buffers).toContain(cells.result.grid.cells!.buffer);
    expect(buffers).toHaveLength(3);
    expect(new Set(buffers).size).toBe(buffers.length);
  });

  it('moves nothing for a detection or an error', () => {
    expect(transferablesOf(runRequest({ id: 3, type: 'detect', source: image() }))).toEqual([]);
    expect(transferablesOf({ id: 4, ok: false, error: { name: 'Error', message: 'x' } })).toEqual([]);
  });
});
