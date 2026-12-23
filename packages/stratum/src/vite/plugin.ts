import { type Plugin, transformWithEsbuild } from "vite";
import { compileSmx } from "./smx-compiler";

export interface StratumPluginOptions {
  /** Treat Rattle-inspired ownership lint errors as hard build failures (default true). */
  strictContracts?: boolean;
}

/**
 * Vite plugin for Stratum:
 *   - Compiles `.smx` single-file components directly into zero-VDOM JavaScript
 *   - Supports full TypeScript syntax inside `.smx` frontmatter via esbuild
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

      if (!cleanId.endsWith(".smx")) return null;

      const result = compileSmx(code, cleanId);
      for (const { severity, line, message } of result.diagnostics) {
        const text = `[stratum:.smx] ${cleanId}${line ? `:${line}` : ""}: ${message}`;
        // Sem código gerado não há o que servir, então erro de sintaxe para o build mesmo fora do modo estrito.
        if (severity === "error" && (strict || !result.code)) this.error(text);
        else this.warn(text);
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
