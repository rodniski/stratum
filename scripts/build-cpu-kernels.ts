import { mkdirSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { findZig } from "./build-kernel";

/** Compiles the SIMD module of rdnsk-zig-cpu. The camera kernel and the depth warp are built by build-kernel.ts. */
const ROOT = resolve(import.meta.dir, "..");
const TARGETS = [
  ["splat_cpu.zig", "apps/rdnsk-zig-cpu/src/assets/splat-cpu.wasm"],
] as const;

const zig = findZig();
for (const [source, target] of TARGETS) {
  const out = join(ROOT, target);
  mkdirSync(dirname(out), { recursive: true });
  const proc = Bun.spawnSync(
    [
      zig,
      "build-exe",
      join(ROOT, "kernel", "src", source),
      "-target",
      "wasm32-freestanding",
      "-mcpu=baseline+simd128",
      "-O",
      "ReleaseFast",
      "-fstrip",
      "-fno-entry",
      "-rdynamic",
      `-femit-bin=${out}`,
    ],
    { cwd: join(ROOT, "kernel"), stdout: "inherit", stderr: "inherit" },
  );
  if (proc.exitCode !== 0) process.exit(proc.exitCode);
  console.log(`[stratum:zig] Built ${target} (${(statSync(out).size / 1024).toFixed(2)} KB, simd128)`);
}
