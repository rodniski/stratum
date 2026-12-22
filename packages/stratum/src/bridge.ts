/**
 * Zero-Copy Zig Wasm Bridge.
 *
 * Reads the 256-byte `FrameUniforms` struct directly out of Zig's
 * `WebAssembly.Memory` with zero serialization and zero per-frame allocations.
 * Automatically re-attaches the TypedArray view if `memory.grow()` detaches
 * the underlying ArrayBuffer.
 */

export const DIRTY_CAMERA = 1 << 0;
export const DIRTY_DOM = 1 << 1;
export const DIRTY_STOP = 1 << 2;
export const DIRTY_SPRINGS = 1 << 3;

export const FRAME_BYTES = 256;
export const FRAME_FLOATS = 64;

interface ZigKernelExports {
  memory: WebAssembly.Memory;
  stratum_init(width: number, height: number): void;
  stratum_set_mode(mode: number): void;
  stratum_resize(width: number, height: number): void;
  stratum_set_pointer(ndcX: number, ndcY: number): void;
  stratum_set_scroll(progress: number): void;
  stratum_set_stop(stopIndex: number, immediate: number): void;
  stratum_set_reduced_motion(enabled: number): void;
  stratum_step(dtSeconds: number): number;
  stratum_frame_ptr(): number;
  stratum_frame_len_bytes(): number;
  stratum_spring_config(id: number, stiffness: number, damping: number): void;
  stratum_spring_target(id: number, target: number): void;
  stratum_spring_value(id: number): number;
  stratum_verify_invariants(): number;
}

export interface KernelTelemetry {
  wasmBytes: number;
  lastStepMicros: number;
  avgStepMicros: number;
  invariantsOk: boolean;
}

export class ZigKernel {
  private exports: ZigKernelExports;
  private framePtr: number;
  private frameView: Float32Array;
  private frameBytesView: Uint8Array;
  private cachedBuffer: ArrayBuffer;
  private stepSamples = 0;
  private stepTotalMicros = 0;
  readonly telemetry: KernelTelemetry;

  private constructor(exports: ZigKernelExports, wasmBytes: number) {
    this.exports = exports;
    this.framePtr = exports.stratum_frame_ptr();
    const len = exports.stratum_frame_len_bytes();
    if (len !== FRAME_BYTES) {
      throw new Error(
        `[stratum:bridge] ABI mismatch: expected ${FRAME_BYTES}B FrameUniforms, got ${len}B`,
      );
    }
    this.cachedBuffer = exports.memory.buffer;
    this.frameView = new Float32Array(this.cachedBuffer, this.framePtr, FRAME_FLOATS);
    this.frameBytesView = new Uint8Array(this.cachedBuffer, this.framePtr, FRAME_BYTES);
    this.telemetry = {
      wasmBytes,
      lastStepMicros: 0,
      avgStepMicros: 0,
      invariantsOk: true,
    };
  }

  static async load(url = "/stratum-kernel.wasm"): Promise<ZigKernel> {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`[stratum:bridge] Failed to fetch ${url} (${res.status})`);
    }
    const bytes = await res.arrayBuffer();
    const { instance } = await WebAssembly.instantiate(bytes, {});
    const exports = instance.exports as unknown as ZigKernelExports;
    return new ZigKernel(exports, bytes.byteLength);
  }

  private ensureViews(): void {
    if (this.cachedBuffer !== this.exports.memory.buffer) {
      this.cachedBuffer = this.exports.memory.buffer;
      this.frameView = new Float32Array(this.cachedBuffer, this.framePtr, FRAME_FLOATS);
      this.frameBytesView = new Uint8Array(this.cachedBuffer, this.framePtr, FRAME_BYTES);
    }
  }

  init(width: number, height: number): void {
    this.exports.stratum_init(width, height);
  }

  setMode(mode: "splat" | "procedural"): void {
    this.exports.stratum_set_mode(mode === "procedural" ? 1 : 0);
  }

  resize(width: number, height: number): void {
    this.exports.stratum_resize(width, height);
  }

  setPointer(ndcX: number, ndcY: number): void {
    this.exports.stratum_set_pointer(ndcX, ndcY);
  }

  setScroll(progress: number): void {
    this.exports.stratum_set_scroll(progress);
  }

  setStop(stopIndex: number, immediate = false): void {
    this.exports.stratum_set_stop(stopIndex, immediate ? 1 : 0);
  }

  setReducedMotion(enabled: boolean): void {
    this.exports.stratum_set_reduced_motion(enabled ? 1 : 0);
  }

  step(dtSeconds: number): number {
    const t0 = performance.now();
    const dirty = this.exports.stratum_step(dtSeconds);
    const micros = (performance.now() - t0) * 1000;
    this.stepSamples++;
    this.stepTotalMicros += micros;
    this.telemetry.lastStepMicros = micros;
    this.telemetry.avgStepMicros = this.stepTotalMicros / this.stepSamples;
    this.telemetry.invariantsOk = this.exports.stratum_verify_invariants() === 1;
    this.ensureViews();
    return dirty;
  }

  /** Zero-copy Float32 view directly into Zig linear memory (64 floats). */
  get frame(): Float32Array {
    this.ensureViews();
    return this.frameView;
  }

  /** Zero-copy byte view for direct `GPUQueue.writeBuffer` upload. */
  get frameBytes(): Uint8Array<ArrayBuffer> {
    this.ensureViews();
    return this.frameBytesView as Uint8Array<ArrayBuffer>;
  }

  /** Read DOM sync slice computed by Zig (offsets 56..63). */
  get domParallaxX(): number {
    return this.frame[56] ?? 0;
  }

  get domParallaxY(): number {
    return this.frame[57] ?? 0;
  }

  get energy(): number {
    return this.frame[58] ?? 0;
  }

  get activeStop(): number {
    return Math.round(this.frame[60] ?? 0);
  }

  configSpring(id: number, stiffness: number, damping: number): void {
    this.exports.stratum_spring_config(id, stiffness, damping);
  }

  setSpringTarget(id: number, target: number): void {
    this.exports.stratum_spring_target(id, target);
  }

  getSpringValue(id: number): number {
    return this.exports.stratum_spring_value(id);
  }

  verifyInvariants(): boolean {
    return this.exports.stratum_verify_invariants() === 1;
  }
}
