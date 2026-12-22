import { resolve } from "node:path";
import { defineConfig } from "vite";
import { stratumPlugin } from "../../packages/stratum/src/vite/plugin";

export default defineConfig({
  plugins: [stratumPlugin({ strictContracts: true })],
  resolve: {
    alias: {
      "@stratum/core": resolve(__dirname, "../../packages/stratum/src/index.ts"),
      "@stratum/gpu": resolve(__dirname, "../../packages/stratum/src/gpu/engine.ts"),
    },
  },
  server: {
    port: 4000,
  },
  build: {
    target: "esnext",
  },
});
