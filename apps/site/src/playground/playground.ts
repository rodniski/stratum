import * as stratum from "@stratum/core";
import { Scope, signal } from "@stratum/core";
import { compileSmx } from "@stratum/core/compiler";
import { highlightSmx } from "../highlight";

type Component = (scope: Scope, props?: Record<string, unknown>) => Node | Node[];

/** Cada montagem tem o seu `<style>`: a nova entra antes de a velha sair, e as duas têm o mesmo id. */
function mountStyle(scope: Scope, _id: string, css: string): void {
  const style = document.createElement("style");
  style.textContent = css;
  document.head.append(style);
  scope.onCleanup(() => style.remove());
}

/** Troca os imports do módulo compilado pelo objeto `stratum` que a página já carregou. */
export function evaluate(code: string): Component {
  const body = code
    .replace(/^import \{([^}]*)\} from "@stratum\/core";/gm, (_m, names: string) =>
      `const {${names.replaceAll(" as ", ": ")}} = stratum;`)
    .replace("export default function", "return function");
  if (/^\s*import\b/m.test(body)) throw new Error('Only "@stratum/core" can be imported in this editor.');
  return new Function("stratum", body)({ ...stratum, mountStyle }) as Component;
}

/** O retorno sai em uma linha só; quebra por chamada pra dar pra ler. */
const layout = (code: string) => {
  let calls = 0;
  return code.replace(/__(?:el|each)\(/g, (token) => (calls++ === 0 ? token : `\n    ${token}`));
};

export function createPlayground(scope: Scope, source: string, name: string) {
  const output = signal("");
  const message = signal("");
  const failed = signal(false);

  const highlight = document.createElement("pre");
  highlight.setAttribute("aria-hidden", "true");
  const input = document.createElement("textarea");
  input.id = `source-${name}`;
  input.spellcheck = false;
  input.autocapitalize = "none";
  input.setAttribute("autocomplete", "off");
  // Sem isso o iOS corrige palavras e troca aspas retas por curvas, e o código deixa de compilar.
  input.setAttribute("autocorrect", "off");
  input.setAttribute("aria-label", "Edit the .smx source");
  input.value = source;
  input.rows = source.split("\n").length + 1;
  const stage = document.createElement("div");

  let running: Scope | null = null;

  const build = () => {
    try {
      const started = performance.now();
      const { code, diagnostics } = compileSmx(input.value, `${name}.smx`);
      const elapsed = performance.now() - started;
      const problem = diagnostics.find((d) => d.severity === "error");
      if (problem) throw new Error(`Line ${problem.line}: ${problem.message}`);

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
      const warning = diagnostics[0];
      message.set(
        warning ? `Line ${warning.line}: ${warning.message}` : `Compiled in ${elapsed < 0.1 ? "under 0.1" : elapsed.toFixed(1)} ms.`,
      );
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
  highlight.innerHTML = `${highlightSmx(source)}\n`;
  build();

  return { input, highlight, stage, output, message, failed };
}
