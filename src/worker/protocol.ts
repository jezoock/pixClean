// The messages exchanged between the EngineClient and the worker entry. Plain structured-clonable data only.
import type { EngineOptionsInput, GridDetectOptions, GridDetection, PixelBuffer, ProcessContext, ProcessResult } from '../engine';

export type EngineRequest =
  | { id: number; type: 'detect'; source: PixelBuffer; options?: GridDetectOptions }
  | { id: number; type: 'process'; source: PixelBuffer; options?: EngineOptionsInput; context?: ProcessContext };

export type EngineResponse =
  | { id: number; ok: true; type: 'detect'; result: GridDetection }
  | { id: number; ok: true; type: 'process'; result: ProcessResult }
  | { id: number; ok: false; error: { name: string; message: string } };
