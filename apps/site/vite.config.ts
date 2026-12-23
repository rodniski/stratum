import { resolve } from "node:path";
import { defineConfig } from "vite";
import { stratumPlugin } from "../../packages/stratum/src/vite/plugin";

const core = resolve(__dirname, "../../packages/stratum/src");

export default defineConfig({
  // O GitHub Pages serve o projeto em /stratum/.
  base: "/stratum/",
  plugins: [stratumPlugin({ strictContracts: true })],
  resolve: {
    alias: [
      { find: "@stratum/core/compiler", replacement: resolve(core, "vite/smx-compiler.ts") },
      { find: "@stratum/core", replacement: resolve(core, "index.ts") },
    ],
  },
  build: { target: "esnext" },
});
