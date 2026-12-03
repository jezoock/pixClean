// A host built by Vite that runs the engine in a worker two ways: with the default worker of the package (resolved by
// Vite from the `new URL(…, import.meta.url)` in the client) and with its own worker URL (`pixelclean/worker?url`).
import { createEngineClient } from 'pixelclean';
import workerUrl from 'pixelclean/worker?url';

const size = 16;
const data = new Uint8ClampedArray(size * size * 4);
for (let i = 0; i < size * size; i++) data.set([i % 2 ? 200 : 20, 60, 90, 255], i * 4);
const source = { width: size, height: size, data };

async function run(client) {
  const result = await client.process({ ...source, data: data.slice() }, { maxColors: 4 });
  const grid = await client.detectGrid({ ...source, data: data.slice() });
  const summary = { mode: client.mode, gridWidth: result.gridWidth, colors: result.palette.length, confidence: typeof grid.confidence };
  client.terminate();
  return summary;
}

window.workerResults = Promise.all([run(createEngineClient()), run(createEngineClient({ workerUrl }))]);
