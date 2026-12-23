import { join, resolve } from "node:path";
import { findZig } from "./build-kernel";

const ROOT = resolve(import.meta.dir, "..");
const zig = findZig();

const files = [
  join(ROOT, "kernel", "src", "math.zig"),
  join(ROOT, "kernel", "src", "spring.zig"),
  join(ROOT, "kernel", "src", "main.zig"),
];

for (const file of files) {
  const proc = Bun.spawnSync([zig, "test", file], {
    cwd: join(ROOT, "kernel"),
    stdout: "inherit",
    stderr: "inherit",
  });
  if (proc.exitCode !== 0) {
    process.exit(proc.exitCode);
  }
}

console.log("[stratum:zig] All kernel unit tests passed.");
