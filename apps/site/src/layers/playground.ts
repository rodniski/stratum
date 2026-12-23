import * as stratum from "@stratum/core";
import { Scope, signal } from "@stratum/core";
import { compileSmx } from "@stratum/core/compiler";
import { highlightSmx } from "../highlight";

const SAMPLE = `---
state depth = 0
derived label = depth() === 1 ? "layer" : "layers"
ensure depth() >= 0

const drill = () => depth.set((n) => n + 1);
---

view {
  div.core {
    button.drill(@click=drill) "Drill"
    p.depth { depth() + " " + label() }
  }
}`;

type Component = (scope: Scope, props?: Record<string, unknown>) => Node | Node[];

/** Troca os imports do módulo compilado pelo objeto `stratum` que a página já carregou. */
function evaluate(code: string): Component {
  const body = code
    .replace(/^import \{([^}]*)\} from "@stratum\/core";/gm, (_m, names: string) =>
      `const {${names.replaceAll(" as ", ": ")}} = stratum;`)
    .replace("export default function", "return function");
  if (/^\s*import\b/m.test(body)) throw new Error('Only "@stratum/core" can be imported in this editor.');
  return new Function("stratum", body)({ ...stratum, mountStyle: () => {} }) as Component;
}

/** O retorno sai em uma linha só; quebra por elemento pra dar pra ler. */
function layout(code: string): string {
  let depth = 0;
  return code.replace(/__el\(|\)(?=[,;)]|$)/g, (token) => {
    if (token === ")") return token;
    depth++;
    return depth === 1 ? token : `\n    ${token}`;
  });
}

export function createPlayground(scope: Scope) {
  const output = signal("");
  const message = signal("");
  const failed = signal(false);

  const highlight = document.createElement("pre");
  highlight.setAttribute("aria-hidden", "true");
  const input = document.createElement("textarea");
  input.id = "smx-source";
  input.spellcheck = false;
  input.autocapitalize = "none";
  input.setAttribute("autocomplete", "off");
  input.setAttribute("aria-label", "Edit the .smx source");
  input.value = SAMPLE;
  input.rows = SAMPLE.split("\n").length + 1;
  const stage = document.createElement("div");

  let running: Scope | null = null;

  const build = () => {
    highlight.innerHTML = `${highlightSmx(input.value)}\n`;
    try {
      const started = performance.now();
      const { code, diagnostics } = compileSmx(input.value, "core.smx");
      const elapsed = performance.now() - started;
      const problem = diagnostics.find((d) => d.severity === "error");
      if (problem) throw new Error(problem.message);

      // O componente novo monta antes de o velho sair: com erro, o último resultado bom continua na tela.
      const next = new Scope("playground", scope);
      try {
        const nodes = [evaluate(code)(next)].flat();
        running?.dispose();
        stage.replaceChildren(...nodes);
        running = next;
      } catch (err) {
        next.dispose();
        throw err;
      }
      output.set(layout(code));
      failed.set(false);
      message.set(`Compiled in ${elapsed < 0.1 ? "under 0.1" : elapsed.toFixed(1)} ms.`);
    } catch (err) {
      failed.set(true);
      message.set((err instanceof Error ? err.message : String(err)).replace(/^\[stratum:[^\]]*\]\s*/, ""));
    }
  };

  let timer = 0;
  scope.listen(input, "input", () => {
    highlight.innerHTML = `${highlightSmx(input.value)}\n`;
    clearTimeout(timer);
    timer = window.setTimeout(build, 180);
  });
  scope.listen(input, "scroll", () => {
    highlight.scrollLeft = input.scrollLeft;
    highlight.scrollTop = input.scrollTop;
  });
  scope.onCleanup(() => clearTimeout(timer));
  build();

  return { input, highlight, stage, output, message, failed };
}
