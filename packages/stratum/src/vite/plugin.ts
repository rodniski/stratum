import { type Plugin, transformWithEsbuild } from "vite";
import { compileRdnk } from "./rdnk-compiler";

export interface StratumPluginOptions {
  /** Treat Rattle-inspired ownership lint errors as hard build failures (default true). */
  strictContracts?: boolean;
}

/**
 * Vite plugin for Stratum:
 *   - Compiles `.rdnk` single-file components directly into zero-VDOM JavaScript
 *   - Supports full TypeScript syntax inside `.rdnk` frontmatter via esbuild
 *   - Supports `.wgsl` shader imports as raw strings
 *   - Enforces ownership/accessibility contracts at transform time
 */
export function stratumPlugin(options: StratumPluginOptions = {}): Plugin {
  const strict = options.strictContracts ?? true;

  return {
    name: "vite-plugin-stratum",
    enforce: "pre",

    async transform(code, id) {
      const cleanId = id.split("?")[0] ?? id;

      if (cleanId.endsWith(".wgsl")) {
        return {
          code: `export default ${JSON.stringify(code)};`,
          map: null,
        };
      }

      if (!cleanId.endsWith(".rdnk")) return null;

      const result = compileRdnk(code, cleanId);
      for (const diag of result.diagnostics) {
        if (diag.severity === "error") {
          if (strict) {
            this.error(`[stratum:.rdnk] ${cleanId}: ${diag.message}`);
          } else {
            this.warn(`[stratum:.rdnk] ${cleanId}: ${diag.message}`);
          }
        } else {
          this.warn(`[stratum:.rdnk] ${cleanId}: ${diag.message}`);
        }
      }

      const js = await transformWithEsbuild(result.code, `${cleanId}.ts`, {
        loader: "ts",
        target: "esnext",
      });

      return {
        code: js.code,
        map: js.map,
      };
    },
  };
}
