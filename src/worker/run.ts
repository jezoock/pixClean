// Runs one request with the engine. Shared by the worker entry and the in-thread fallback, so both behave the same.
import { autoDetectGrid, processPixelArt } from '../engine';
import type { EngineRequest, EngineResponse } from './protocol';

export function runRequest(request: EngineRequest): EngineResponse {
  try {
    if (request.type === 'detect') return { id: request.id, ok: true, type: 'detect', result: autoDetectGrid(request.source, request.options) };
    return { id: request.id, ok: true, type: 'process', result: processPixelArt(request.source, request.options, request.context) };
  } catch (error) {
    const e = error instanceof Error ? error : new Error(String(error));
    return { id: request.id, ok: false, error: { name: e.name, message: e.message } };
  }
}

/** The buffers of a response that can be transferred (moved, not copied) to the other thread. */
export function transferablesOf(response: EngineResponse): ArrayBuffer[] {
  if (!response.ok || response.type !== 'process') return [];
  const { image, indices, grid } = response.result;
  // `grid.cells` (free cells of the multi-pass grid) is an Int32Array, null otherwise.
  const buffers = [image.data.buffer, indices.buffer, grid?.cells?.buffer];
  return buffers.filter((b, i): b is ArrayBuffer => b instanceof ArrayBuffer && buffers.indexOf(b) === i);
}
