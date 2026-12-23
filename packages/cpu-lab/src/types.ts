import type { Scope, Signal, ZigKernel } from "@stratum/core";

/** A control on the [N] panel: a slider bound to a signal. */
export interface LabControl {
  label: string;
  min: number;
  max: number;
  step: number;
  value: Signal<number>;
  format(value: number): string;
}

/** What the panel shows. The renderer updates it; the shell reads it a few times per second. */
export interface LabStats {
  /** Internal resolution, before CSS stretches it. */
  width: number;
  height: number;
  /** Splats or pixels drawn in the last frame, already written. */
  active: string;
  /** Cost of drawing the last frame (moving average), in ms. */
  frameMs: number;
  /** Where that time went. */
  frameMsOf: string;
  /** From the start of loading to the first image, in ms. */
  bootMs: number;
  /** Frames drawn so far. A still camera and still water do not redraw. */
  drawn: number;
  /** What the person needs to know: why a fallback is in use, browser limits. */
  note: string;
}

export interface LabRenderer {
  readonly stats: LabStats;
  readonly controls: readonly LabControl[];
  resize(width: number, height: number): void;
  /** Called on every page frame, after the kernel. Decides by itself whether it needs to draw. */
  frame(): void;
}

export interface LabContext {
  scope: Scope;
  canvas: HTMLCanvasElement;
  kernel: ZigKernel;
  /** The site's paint dose: 0 is the photo, 0.95 is the default, 1.6 is the maximum. */
  painterly: Signal<number>;
  reducedMotion: boolean;
}

export interface LabStrategy {
  name: string;
  summary: string;
  create(context: LabContext): Promise<LabRenderer>;
}
