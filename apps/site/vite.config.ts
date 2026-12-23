import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { stratumPlugin } from "../../packages/stratum/src/vite/plugin";
import { PAGES } from "./src/docs/pages";

const core = resolve(__dirname, "../../packages/stratum/src");

function renderDocs(): boolean {
  const { status } = spawnSync("bun scripts/render-docs.ts", { cwd: __dirname, stdio: "inherit", shell: true });
  return status === 0;
}

/** Em desenvolvimento, salvar um `.md` ou a moldura refaz as páginas e recarrega. */
function docsPlugin(): Plugin {
  return {
    name: "stratum-docs",
    configureServer(server) {
      const sources = [resolve(__dirname, "content"), resolve(__dirname, "src/docs/shell.smx")];
      server.watcher.add(sources);
      server.watcher.on("change", (file) => {
        if (sources.some((s) => resolve(file).startsWith(s)) && renderDocs()) server.ws.send({ type: "full-reload" });
      });
    },
  };
}

export default defineConfig(({ isPreview }) => {
  if (!isPreview && !renderDocs()) throw new Error("The docs did not render.");
  return {
    // O GitHub Pages serve o projeto em /stratum/.
    base: "/stratum/",
    appType: "mpa",
    plugins: [stratumPlugin({ strictContracts: true }), docsPlugin()],
    resolve: {
      alias: [
        { find: "@stratum/core/compiler", replacement: resolve(core, "vite/smx-compiler.ts") },
        { find: "@stratum/core", replacement: resolve(core, "index.ts") },
      ],
    },
    build: {
      target: "esnext",
      rollupOptions: {
        input: [
          resolve(__dirname, "index.html"),
          ...PAGES.map((p) => resolve(__dirname, "docs", p.slug === "index" ? "" : p.slug, "index.html")),
        ],
      },
    },
  };
});
