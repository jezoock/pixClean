import type { EngineOptionsInput, GridDetectOptions, GridDetection, PixelBuffer, ProcessContext, ProcessResult } from '../engine';
import type { EngineRequest, EngineResponse } from './protocol';
import { runRequest } from './run';

/** The part of `Worker` the client uses; a fake implements it in tests. */
export interface WorkerLike {
  postMessage(message: EngineRequest, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: { data: EngineResponse }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export interface EngineClientOptions {
  /** Builds the worker. Use it to give your own worker (a host bundle, Tauri…). Wins over `workerUrl`. */
  createWorker?: () => WorkerLike;
  /** URL of the worker script (module). Default: `engine.worker.js` next to this module. */
  workerUrl?: string | URL;
  /** Never use a worker: run in the calling thread (same API, same results). */
  inThread?: boolean;
  /** Transfer the source buffer to the worker instead of copying it (the caller's buffer is detached). Default `false`. */
  transferSource?: boolean;
}

export interface RequestOptions {
  /** Aborts this request: its promise rejects with an `AbortError`. */
  signal?: AbortSignal;
}

export interface DebouncedRequestOptions extends RequestOptions {
  /** Milliseconds to wait for a newer call before sending. Default 150. */
  delay?: number;
}

export interface EngineClient {
  /** `autoDetectGrid` off the main thread. */
  detectGrid(source: PixelBuffer, options?: GridDetectOptions, request?: RequestOptions): Promise<GridDetection>;
  /** `processPixelArt` off the main thread. */
  process(source: PixelBuffer, options?: EngineOptionsInput, context?: ProcessContext, request?: RequestOptions): Promise<ProcessResult>;
  /** Like `process`, but a call waits `delay` ms and is dropped (rejected with an `AbortError`) by any newer call. */
  processDebounced(source: PixelBuffer, options?: EngineOptionsInput, context?: ProcessContext, request?: DebouncedRequestOptions): Promise<ProcessResult>;
  /** Where the work runs: `'worker'` or `'in-thread'` (the fallback). */
  readonly mode: 'worker' | 'in-thread';
  /** Rejects every pending request and releases the worker. The client can not be used afterwards. */
  terminate(): void;
}

export function createAbortError(message = 'The request was superseded or aborted'): Error {
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

interface Pending {
  id: number;
  channel: 'detect' | 'process';
  request: EngineRequest;
  resolve: (value: never) => void;
  reject: (error: Error) => void;
  cleanup: () => void;
}

function defaultWorker(url: string | URL | undefined): WorkerLike | null {
  if (typeof Worker === 'undefined') return null;
  try {
    return new Worker(url ?? new URL('./worker/engine.worker.js', import.meta.url), { type: 'module' }) as unknown as WorkerLike;
  } catch {
    return null;
  }
}

/**
 * Creates the client the UI uses to run the engine. Latest wins, per kind of request: a new `process` request supersedes
 * the pending `process` request (its promise rejects with an `AbortError`; see `isAbortError`); the same for `detectGrid`.
 * Without a usable Worker (tests, SSR, a host that forbids workers, a worker script that fails to load) the work runs
 * in-thread, with the same API.
 */
export function createEngineClient(options: EngineClientOptions = {}): EngineClient {
  let worker: WorkerLike | null = options.inThread ? null : options.createWorker ? options.createWorker() : defaultWorker(options.workerUrl);
  let terminated = false;
  let nextId = 1;
  const pending = new Map<number, Pending>();
  const latest: Record<'detect' | 'process', number | undefined> = { detect: undefined, process: undefined };
  let debounce: { timer: ReturnType<typeof setTimeout>; reject: (error: Error) => void } | undefined;

  const settle = (id: number): Pending | undefined => {
    const entry = pending.get(id);
    if (!entry) return undefined;
    pending.delete(id);
    entry.cleanup();
    if (latest[entry.channel] === id) latest[entry.channel] = undefined;
    return entry;
  };

  const onResponse = (response: EngineResponse): void => {
    const entry = settle(response.id);
    if (!entry) return; // superseded or aborted: the result is dropped
    if (response.ok) entry.resolve(response.result as never);
    else {
      const error = new Error(response.error.message);
      error.name = response.error.name;
      entry.reject(error);
    }
  };

  const fallbackToThread = (): void => {
    const current = worker;
    worker = null;
    current?.terminate();
    // Requests the worker never answered run here, in order.
    for (const entry of [...pending.values()]) queueMicrotask(() => pending.has(entry.id) && onResponse(runRequest(entry.request)));
  };

  const attach = (target: WorkerLike): void => {
    target.onmessage = event => onResponse(event.data);
    target.onerror = () => {
      if (worker === target) fallbackToThread();
    };
  };
  if (worker) attach(worker);

  const abortPending = (channel: 'detect' | 'process', error: Error): void => {
    const id = latest[channel];
    if (id !== undefined) settle(id)?.reject(error);
  };

  const send = <T>(channel: 'detect' | 'process', build: (id: number) => EngineRequest, signal: AbortSignal | undefined): Promise<T> => {
    if (terminated) return Promise.reject(createAbortError('The engine client is terminated'));
    if (signal?.aborted) return Promise.reject(createAbortError());
    abortPending(channel, createAbortError());
    const id = nextId++;
    const request = build(id);
    return new Promise<T>((resolve, reject) => {
      const onAbort = (): void => void settle(id)?.reject(createAbortError());
      signal?.addEventListener('abort', onAbort, { once: true });
      pending.set(id, { id, channel, request, resolve: resolve as (v: never) => void, reject, cleanup: () => signal?.removeEventListener('abort', onAbort) });
      latest[channel] = id;
      if (worker) {
        const transfer = options.transferSource ? [request.source.data.buffer] : [];
        try {
          worker.postMessage(request, transfer);
          return;
        } catch {
          fallbackToThread();
        }
      }
      // In-thread: asynchronous, so that a request made right after (a supersession) is seen before the work starts.
      queueMicrotask(() => pending.has(id) && onResponse(runRequest(request)));
    });
  };

  const client: EngineClient = {
    get mode() {
      return worker ? 'worker' : 'in-thread';
    },
    detectGrid: (source, gridOptions, request) => send<GridDetection>('detect', id => ({ id, type: 'detect', source, options: gridOptions }), request?.signal),
    process: (source, engineOptions, context, request) => send<ProcessResult>('process', id => ({ id, type: 'process', source, options: engineOptions, context }), request?.signal),
    processDebounced(source, engineOptions, context, request) {
      debounce?.reject(createAbortError());
      clearTimeout(debounce?.timer);
      debounce = undefined;
      if (request?.signal?.aborted) return Promise.reject(createAbortError());
      return new Promise<ProcessResult>((resolve, reject) => {
        const entry = {
          reject,
          timer: setTimeout(() => {
            debounce = undefined;
            request?.signal?.removeEventListener('abort', onAbort);
            client.process(source, engineOptions, context, request).then(resolve, reject);
          }, request?.delay ?? 150),
        };
        const onAbort = (): void => {
          clearTimeout(entry.timer);
          if (debounce === entry) debounce = undefined;
          reject(createAbortError());
        };
        request?.signal?.addEventListener('abort', onAbort, { once: true });
        debounce = entry;
      });
    },
    terminate() {
      if (terminated) return;
      terminated = true;
      const error = createAbortError('The engine client is terminated');
      if (debounce) {
        clearTimeout(debounce.timer);
        debounce.reject(error);
        debounce = undefined;
      }
      for (const id of [...pending.keys()]) settle(id)?.reject(error);
      worker?.terminate();
      worker = null;
    },
  };
  return client;
}
