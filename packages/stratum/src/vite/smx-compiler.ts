/**
 * `.smx` compiler. A file has up to three sections:
 *
 *   ---
 *   // TypeScript, plus `state x = 0`, `derived y = x() * 2` and `ensure x() >= 0`
 *   ---
 *
 *   view {
 *     header.topbar {
 *       a.brand(href="/") "RDNSK"
 *       button(@click=next, data-active={active()}) {{ label() }}
 *     }
 *     for item, i in items() {
 *       p {{ item.name }}
 *     }
 *   }
 *
 *   style {
 *     .topbar { display: flex; }
 *   }
 *
 * Steps: split and parse (`view-parser.ts`), rewrite the directives, check ownership (no `addEventListener`,
 * `requestAnimationFrame` or `setInterval` outside a scope) and emit one DOM call per element.
 */
import { parseView, splitSections, type ViewNode, ViewSyntaxError } from "./view-parser";

export interface CompileDiagnostic {
  severity: "error" | "warning";
  message: string;
  /** 1-based line in the `.smx` source. */
  line?: number;
}

export interface CompileResult {
  code: string;
  diagnostics: CompileDiagnostic[];
}

function hashString(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/** Transform Stratum `.smx` script directives (`state`, `derived`, `ensure`). */
function transformScript(
  script: string,
  diagnostics: CompileDiagnostic[],
  firstLine: number,
): { imports: string[]; body: string } {
  const imports: string[] = [];
  const bodyLines: string[] = [];

  const lines = script.split("\n");
  for (let idx = 0; idx < lines.length; idx++) {
    const rawLine = lines[idx] ?? "";
    const trimmed = rawLine.trim();

    if (trimmed.startsWith("import ")) {
      let stmt = rawLine;
      while (
        !stmt.includes(" from ") &&
        !/^import\s+["']/.test(stmt.trim()) &&
        idx + 1 < lines.length
      ) {
        idx++;
        stmt += `\n${lines[idx] ?? ""}`;
      }
      imports.push(stmt);
      continue;
    }

    // Rattle-inspired static ownership lint
    if (/\b(window|document)\.addEventListener\s*\(/.test(trimmed)) {
      diagnostics.push({
        severity: "error",
        line: firstLine + idx,
        message:
          "Unowned event listener detected. Use `scope.listen(target, event, fn)` so cleanup is guaranteed.",
      });
    }
    if (/\brequestAnimationFrame\s*\(/.test(trimmed)) {
      diagnostics.push({
        severity: "error",
        line: firstLine + idx,
        message:
          "Unowned requestAnimationFrame detected. Use `scope.raf((dt) => ...)` so pause/disposal is guaranteed.",
      });
    }
    if (/\bsetInterval\s*\(/.test(trimmed)) {
      diagnostics.push({
        severity: "warning",
        line: firstLine + idx,
        message:
          "Raw `setInterval` detected — register cleanup via `scope.onCleanup(() => clearInterval(id))`.",
      });
    }

    // `state count = 0` -> `const count = signal(0);`
    const stateMatch = rawLine.match(
      /^(\s*)state\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*(?::\s*([^=]+))?=\s*(.+)$/,
    );
    if (stateMatch) {
      const [, indent, name, typeAnn, init] = stateMatch;
      if (name && init) {
        const generic = typeAnn ? `<${typeAnn.trim()}>` : "";
        bodyLines.push(`${indent}const ${name} = __signal${generic}(${init});`);
        continue;
      }
    }

    // `derived label = count() * 2` -> `const label = __computed(scope, () => count() * 2);`
    const derivedMatch = rawLine.match(
      /^(\s*)derived\s+([a-zA-Z_$][a-zA-Z0-9_$]*)\s*=\s*(.+)$/,
    );
    if (derivedMatch) {
      const [, indent, name, expr] = derivedMatch;
      if (name && expr) {
        bodyLines.push(`${indent}const ${name} = __computed(scope, () => (${expr}));`);
        continue;
      }
    }

    // `ensure active >= 0` -> `__ensure(scope, () => (active >= 0), "active >= 0");`
    const ensureMatch = rawLine.match(/^(\s*)ensure\s+(.+)$/);
    if (ensureMatch) {
      const [, indent, expr] = ensureMatch;
      if (expr) {
        bodyLines.push(
          `${indent}__ensure(scope, () => Boolean(${expr}), ${JSON.stringify(expr.trim())});`,
        );
        continue;
      }
    }

    bodyLines.push(rawLine);
  }

  return { imports, body: bodyLines.join("\n") };
}

function emitViewNode(
  node: ViewNode,
  scopeAttr: string | null,
  diagnostics: CompileDiagnostic[],
): string {
  if (node.kind === "text") {
    return JSON.stringify(node.value);
  }
  if (node.kind === "expr") {
    return `() => (${node.code})`;
  }
  if (node.kind === "for") {
    const children = node.children.map((c) => emitViewNode(c, scopeAttr, diagnostics)).join(", ");
    return `__each(scope, () => (${node.source}), (scope, ${node.item}, ${node.index ?? "__i"}) => [${children}])`;
  }

  // PascalCase component composition: `Topbar(path=currentPath, active={isHome()})`
  if (/^[A-Z]/.test(node.tag)) {
    const compProps: string[] = [];
    for (const attr of node.attrs) {
      const key = JSON.stringify(attr.name);
      if (attr.dynamic && attr.value.includes("(")) {
        compProps.push(`${key}: () => (${attr.value})`);
      } else {
        compProps.push(`${key}: ${attr.value}`);
      }
    }
    if (node.children.length > 0) {
      const childrenCode = node.children
        .map((c) => emitViewNode(c, scopeAttr, diagnostics))
        .join(", ");
      compProps.push(`children: [${childrenCode}]`);
    }
    const arg = compProps.length > 0 ? `{ ${compProps.join(", ")} }` : "{}";
    return `${node.tag}(scope, ${arg})`;
  }

  if (node.tag === "img" && !node.attrs.some((a) => a.name === "alt")) {
    diagnostics.push({
      severity: "warning",
      message: "Accessibility contract: <img> element is missing an `alt` attribute.",
    });
  }

  const propEntries: string[] = [];
  if (node.id) {
    propEntries.push(`id: ${JSON.stringify(node.id)}`);
  }

  const classAttr = node.attrs.find((a) => a.name === "class");
  if (node.classes.length > 0 && classAttr) {
    const base = JSON.stringify(node.classes.join(" "));
    if (classAttr.dynamic) {
      propEntries.push(`class: () => ${base} + " " + (${classAttr.value})`);
    } else {
      propEntries.push(`class: ${base} + " " + ${classAttr.value}`);
    }
  } else if (node.classes.length > 0) {
    propEntries.push(`class: ${JSON.stringify(node.classes.join(" "))}`);
  } else if (classAttr) {
    propEntries.push(
      classAttr.dynamic
        ? `class: () => (${classAttr.value})`
        : `class: ${classAttr.value}`,
    );
  }

  if (scopeAttr) {
    propEntries.push(`${JSON.stringify(scopeAttr)}: ""`);
  }

  for (const attr of node.attrs) {
    if (attr.name === "class") continue;
    const key = JSON.stringify(attr.name);
    if (attr.dynamic) {
      propEntries.push(`${key}: () => (${attr.value})`);
    } else {
      propEntries.push(`${key}: ${attr.value}`);
    }
  }

  const propsCode = propEntries.length > 0 ? `{ ${propEntries.join(", ")} }` : "null";
  const childrenCode = node.children
    .map((c) => emitViewNode(c, scopeAttr, diagnostics))
    .join(", ");

  return childrenCode
    ? `__el(scope, ${JSON.stringify(node.tag)}, ${propsCode}, ${childrenCode})`
    : `__el(scope, ${JSON.stringify(node.tag)}, ${propsCode})`;
}

/** Scope CSS selectors to `[data-smx-<hash>]` so component styles never leak. */
function scopeCss(css: string, scopeAttr: string): string {
  // Comments go first: a `:` or a comma inside one would be read as part of the selector.
  return css.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[}\n])\s*([^{}@\n][^{}@]*)\{/g, (_m, lead: string, sel: string) => {
    const scoped = sel
      .split(",")
      .map((part) => {
        const p = part.trim();
        if (!p || p.startsWith(":root") || p.startsWith("from") || p.startsWith("to") || /^\d+%$/.test(p)) {
          return p;
        }
        if (p.includes(":")) {
          const idx = p.indexOf(":");
          return `${p.slice(0, idx)}[${scopeAttr}]${p.slice(idx)}`;
        }
        return `${p}[${scopeAttr}]`;
      })
      .join(", ");
    return `${lead}${scoped} {`;
  });
}

export function compileSmx(input: string, filename: string): CompileResult {
  const diagnostics: CompileDiagnostic[] = [];
  // Clone no Windows chega em CRLF, e o `.` das regexes de diretiva não casa com `\r`.
  const source = input.replaceAll("\r\n", "\n");
  const lineAt = (offset: number) => source.slice(0, offset).split("\n").length;

  let sections: ReturnType<typeof splitSections>;
  let ast: ViewNode[] = [];
  let base = 0;
  try {
    sections = splitSections(source);
    base = sections.viewStart;
    ast = parseView(sections.view, ({ start, code }) => {
      const shown = code.length > 40 ? `${code.slice(0, 40)}…` : code;
      diagnostics.push({
        severity: "warning",
        line: lineAt(base + start),
        message: `Write this expression with two braces: {{ ${shown} }}. The single-brace form will be removed.`,
      });
    });
  } catch (err) {
    if (!(err instanceof ViewSyntaxError)) throw err;
    diagnostics.push({ severity: "error", line: lineAt(base + err.offset), message: `${err.message}.` });
    return { code: "", diagnostics };
  }
  const { script, style } = sections;
  const { imports, body } = transformScript(script, diagnostics, lineAt(sections.scriptStart));
  const hash = hashString(filename);
  const scopeAttr = style ? `data-smx-${hash}` : null;
  const scopedCss = style && scopeAttr ? scopeCss(style, scopeAttr) : "";

  const emittedNodes = ast.map((n) => emitViewNode(n, scopeAttr, diagnostics));
  const returnExpr =
    emittedNodes.length === 0
      ? "document.createDocumentFragment()"
      : emittedNodes.length === 1
        ? emittedNodes[0]
        : `[${emittedNodes.join(", ")}]`;

  const code = [
    `import { el as __el, each as __each, mountStyle as __mountStyle, signal as __signal, computed as __computed, ensure as __ensure } from "@stratum/core";`,
    ...imports,
    "",
    scopedCss ? `const __STYLE = ${JSON.stringify(scopedCss)};` : "",
    `export default function SmxComponent(scope, props = {}) {`,
    scopedCss ? `  __mountStyle(scope, ${JSON.stringify(`smx-style-${hash}`)}, __STYLE);` : "",
    body,
    `  return ${returnExpr};`,
    `}`,
  ]
    .filter(Boolean)
    .join("\n");

  return { code, diagnostics };
}
