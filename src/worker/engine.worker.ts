// The worker entry: `autoDetectGrid` / `processPixelArt` off the main thread. Bundled on its own (scripts/build-worker.mjs)
// to dist/worker/engine.worker.js; a host can also bundle it itself (see the README).
import type { EngineRequest } from './protocol';
import { runRequest, transferablesOf } from './run';

interface WorkerScope {
  onmessage: ((event: MessageEvent<EngineRequest>) => void) | null;
  postMessage(message: unknown, transfer: Transferable[]): void;
}
const scope = self as unknown as WorkerScope;

scope.onmessage = event => {
  const response = runRequest(event.data);
  scope.postMessage(response, transferablesOf(response));
};
