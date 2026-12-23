import { type DrawCall, openSplatWasm, type SplatWasm } from "./splat-wasm";

/** A helper with its own copy of the Wasm. Receives the camera and returns its finished band, transferring the buffer. */
export type ToWorker =
  | { type: "open"; module: WebAssembly.Module; first: Uint32Array }
  | { type: "splats"; fields: Float32Array; count: number }
  | { type: "water"; rgba: Uint32Array | null }
  | { type: "draw"; id: number; frame: Float32Array; call: DrawCall; buffer: ArrayBuffer };
export type FromWorker = { id: number; ms: number; seen: number; buffer: ArrayBuffer };

const port = self as unknown as {
  postMessage(message: FromWorker, transfer: Transferable[]): void;
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null;
};
let wasm: SplatWasm | null = null;

port.onmessage = ({ data }) => {
  if (data.type === "open") {
    wasm = openSplatWasm(data.module);
    wasm.waterFirst(data.first);
  } else if (data.type === "splats") {
    wasm?.load(data.fields, data.count);
  } else if (data.type === "water") {
    wasm?.water(data.rgba);
  } else if (wasm) {
    const { call } = data;
    const started = performance.now();
    const seen = wasm.draw(data.frame, call);
    const length = call.width * (call.y1 - call.y0);
    const buffer = data.buffer.byteLength === length * 4 ? data.buffer : new ArrayBuffer(length * 4);
    new Uint8ClampedArray(buffer).set(wasm.pixels(call.y0 * call.width, length));
    port.postMessage({ id: data.id, ms: performance.now() - started, seen, buffer }, [buffer]);
  }
};
