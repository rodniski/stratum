import { resolve } from "node:path";
import { defineConfig, type UserConfig } from "vite";
import { stratumPlugin } from "../stratum/src/vite/plugin";

const ROOT = resolve(__dirname, "..", "..");

/**
 * Config for the three copies. `public/` is the one in apps/rdnsk, so the scene, the videos and the local works/ screens come
 * from there with no copy. What belongs to only one copy is imported with `?url` and ends up in that copy's bundle.
 */
export function labConfig(port: number): UserConfig {
  return defineConfig({
    plugins: [stratumPlugin({ strictContracts: true })],
    publicDir: resolve(ROOT, "apps/rdnsk/public"),
    resolve: {
      alias: {
        "@stratum/core/": `${resolve(ROOT, "packages/stratum/src")}/`,
        "@stratum/core": resolve(ROOT, "packages/stratum/src/index.ts"),
        "@stratum/gpu": resolve(ROOT, "packages/stratum/src/gpu/engine.ts"),
        "@stratum/cpu-lab": resolve(ROOT, "packages/cpu-lab/src/index.ts"),
        "@rdnsk/": `${resolve(ROOT, "apps/rdnsk/src")}/`,
      },
    },
    server: { port, strictPort: true, fs: { allow: [ROOT] } },
    preview: { port, strictPort: true },
    worker: { format: "es" },
    build: { target: "esnext", assetsInlineLimit: 0 },
  });
}
