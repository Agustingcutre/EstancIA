import * as ort from 'onnxruntime-web/wasm';
import { decode, toInput, type Detection, type Tile } from '@estancia/vision';

/** Un hilo del conteo: recibe recortes y devuelve los animales que ve. No guarda ni envía nada. */
export type WorkerJob =
  | { kind: 'load'; url: string; input: number; index: number; threshold: number }
  | { kind: 'look'; image: ImageBitmap; tile: Tile; frame: { width: number; height: number } };
export type WorkerReply = { found: Detection[] } | { problem: string };

ort.env.wasm.numThreads = 1;
ort.env.wasm.wasmPaths = '/vision/';
let session: ort.InferenceSession;
let setup: Extract<WorkerJob, { kind: 'load' }>;

async function work(job: WorkerJob): Promise<WorkerReply> {
  if (job.kind === 'load') {
    setup = job;
    session = await ort.InferenceSession.create(job.url, { executionProviders: ['wasm'] });
    return { found: [] };
  }
  const n = setup.input;
  const canvas = new OffscreenCanvas(n, n).getContext('2d', { willReadFrequently: true })!;
  canvas.drawImage(job.image, 0, 0, n, n);
  job.image.close();
  const input = new ort.Tensor('float32', toInput(canvas.getImageData(0, 0, n, n).data, n), [
    1,
    3,
    n,
    n,
  ]);
  const out = await session.run({ input });
  return {
    found: decode(
      out.dets!.data as Float32Array,
      out.labels!.data as Float32Array,
      job.tile,
      setup,
      job.frame,
    ),
  };
}
onmessage = (e: MessageEvent<WorkerJob>) =>
  void work(e.data).then(
    (reply) => postMessage(reply),
    (error: unknown) => postMessage({ problem: String(error) } satisfies WorkerReply),
  );
