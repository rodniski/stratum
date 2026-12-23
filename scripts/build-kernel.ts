import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const KERNEL_ENTRY = join(ROOT, "kernel", "src", "main.zig");
const OUT_DIR = join(ROOT, "apps", "rdnsk", "public");
const OUT_WASM = join(OUT_DIR, "stratum-kernel.wasm");
// O site do framework roda o mesmo kernel.
const SITE_DIR = join(ROOT, "apps", "site", "public");

export function findZig(): string {
  const fromPath = Bun.which("zig");
  if (fromPath) return fromPath;

  const localAppData = process.env.LOCALAPPDATA;
  if (localAppData) {
    const wingetBase = join(localAppData, "Microsoft", "WinGet", "Packages");
    if (existsSync(wingetBase)) {
      const glob = new Bun.Glob("zig.zig_*/**/zig.exe");
      for (const hit of glob.scanSync({ cwd: wingetBase, absolute: true })) {
        return hit;
      }
    }
    const links = join(localAppData, "Microsoft", "WinGet", "Links", "zig.exe");
    if (existsSync(links)) return links;
  }
  throw new Error(
    "Zig executable not found in PATH or WinGet packages. Install Zig or restart your terminal.",
  );
}

if (import.meta.main) {
  const zig = findZig();
  mkdirSync(OUT_DIR, { recursive: true });
  const t0 = performance.now();

  const proc = Bun.spawnSync(
    [
      zig,
      "build-exe",
      KERNEL_ENTRY,
      "-target",
      "wasm32-freestanding",
      "-O",
      "ReleaseSmall",
      "-fno-entry",
      "-rdynamic",
      `-femit-bin=${OUT_WASM}`,
    ],
    {
      cwd: join(ROOT, "kernel"),
      stdout: "inherit",
      stderr: "inherit",
    },
  );

  if (proc.exitCode !== 0) {
    process.exit(proc.exitCode);
  }

  mkdirSync(SITE_DIR, { recursive: true });
  copyFileSync(OUT_WASM, join(SITE_DIR, "stratum-kernel.wasm"));

  const sizeBytes = statSync(OUT_WASM).size;
  const elapsed = (performance.now() - t0).toFixed(0);
  console.log(
    `[stratum:zig] Built ${OUT_WASM} (${(sizeBytes / 1024).toFixed(2)} KB) in ${elapsed} ms`,
  );

  // The CPU fallback of the hall (packages/stratum/src/cpu/depth-warp.ts), with SIMD.
  const warp = join(OUT_DIR, "depth-warp.wasm");
  const built = Bun.spawnSync(
    [
      zig,
      "build-exe",
      join(ROOT, "kernel", "src", "depth_warp.zig"),
      "-target",
      "wasm32-freestanding",
      "-mcpu=baseline+simd128",
      "-O",
      "ReleaseFast",
      "-fstrip",
      "-fno-entry",
      "-rdynamic",
      `-femit-bin=${warp}`,
    ],
    { cwd: join(ROOT, "kernel"), stdout: "inherit", stderr: "inherit" },
  );
  if (built.exitCode !== 0) process.exit(built.exitCode);
  console.log(`[stratum:zig] Built ${warp} (${(statSync(warp).size / 1024).toFixed(2)} KB, simd128)`);
}
