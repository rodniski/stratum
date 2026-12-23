/**
 * Adjusts quality by the time of the last 15 frames, the way Interlock does with motion.
 *
 * Looks at the median, so one isolated hitch drops nothing. It goes down fast and up slowly: if a level already failed, it only tries again
 * after a pause, so the image does not jump between two resolutions. The first frames do not count: V8
 * starts the Wasm unoptimized, and those frames read too high.
 */
export interface Governor {
  /** Reports the cost of one frame. Returns the new level if it changed, or null. */
  push(ms: number): number | null;
  readonly level: number;
  reset(level: number): void;
}

const WINDOW = 15;
const WARMUP = 40;

export function createGovernor(options: {
  levels: number;
  start: number;
  /** Above this, go down one level. */
  slowMs: number;
  /** Below this, try going up. */
  fastMs: number;
  now?: () => number;
}): Governor {
  const { levels, slowMs, fastMs, now = () => performance.now() } = options;
  let level = options.start;
  let samples: number[] = [];
  let seen = 0;
  let ceiling = levels - 1;
  let retryAt = 0;

  return {
    get level() {
      return level;
    },
    reset(next) {
      level = Math.min(Math.max(next, 0), levels - 1);
      samples = [];
      ceiling = levels - 1;
    },
    push(ms) {
      // A frame 4 times over budget needs no warm-up and no 15 frames to prove it.
      const hopeless = ms > slowMs * 4;
      if (seen++ < WARMUP && !hopeless) return null;
      samples.push(ms);
      if (samples.length < (hopeless ? 4 : WINDOW)) return null;
      const median = samples.sort((a, b) => a - b)[samples.length >> 1] ?? ms;
      samples = [];
      if (now() > retryAt) ceiling = levels - 1;
      if (median > slowMs && level > 0) {
        ceiling = level - 1;
        retryAt = now() + 20_000;
        // Far over budget, go down two levels at once.
        level = Math.max(0, level - (median > slowMs * 2 ? 2 : 1));
        return level;
      }
      if (median < fastMs && level < ceiling) {
        level++;
        return level;
      }
      return null;
    },
  };
}
