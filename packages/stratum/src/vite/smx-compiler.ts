/**
 * `.smx` Language Compiler — Zero-JSX, Zero-VDOM, Scope-Verified UI Format for Stratum.
 *
 * A `.smx` file has up to 3 architectural sections:
 *
 *   ---
 *   // TypeScript logic: `state x = 0`, `derived y = x * 2`, `ensure x >= 0`
 *   ---
 *
 *   view {
 *     header.topbar {
 *       a.brand(href="/") "RDNSK"
 *       button(@click=next, data-active={active}) { label }
 *     }
 *   }
 *
 *   style {
 *     .topbar { display: flex; }
 *   }
 *
 * The compiler:
 *   1. Parses `view { ... }` with a real recursive-descent parser into an AST.
 *   2. Transforms `state`, `derived`, and `ensure` directives in frontmatter.
 *   3. Runs Rattle-inspired static safety checks (forbids raw unowned
 *      `window.addEventListener`, `setInterval`, `requestAnimationFrame`
 *      outside `scope.*` and flags `img` without `alt`).
 *   4. Emits direct, surgical native DOM construction calls bound to `scope`.
 */

export interface CompileDiagnostic {
  severity: "error" | "warning";
  message: string;
}

export interface CompileResult {
  code: string;
  diagnostics: CompileDiagnostic[];
}

type ViewNode =
  | {
      kind: "element";
      tag: string;
      classes: string[];
      id: string | null;
      attrs: { name: string; value: string; dynamic: boolean }[];
      children: ViewNode[];
    }
  | { kind: "text"; value: string }
  | { kind: "expr"; code: string };

function hashString(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/** Extract `--- ... ---` frontmatter and named brace blocks (`view { ... }`, `style { ... }`). */
function splitSections(source: string): {
  script: string;
  view: string;
  style: string;
} {
  let rest = source.trimStart();
  let script = "";

  if (rest.startsWith("---")) {
    const endIdx = rest.indexOf("\n---", 3);
    if (endIdx !== -1) {
      script = rest.slice(3, endIdx).trim();
      rest = rest.slice(endIdx + 4);
    }
  }

  let view = "";
  let style = "";

  let i = 0;
  const skipWsAndComments = () => {
    while (i < rest.length) {
      if (/\s/.test(rest[i] ?? "")) {
        i++;
      } else if (rest[i] === "/" && rest[i + 1] === "/") {
        while (i < rest.length && rest[i] !== "\n") i++;
      } else {
        break;
      }
    }
  };

  while (i < rest.length) {
    skipWsAndComments();
    if (i >= rest.length) break;
    const startWord = i;
    while (i < rest.length && /[a-zA-Z_]/.test(rest[i] ?? "")) i++;
    const keyword = rest.slice(startWord, i);
    skipWsAndComments();
    if ((keyword === "view" || keyword === "style") && rest[i] === "{") {
      const bodyStart = i + 1;
      let depth = 1;
      i++;
      let inStr: string | null = null;
      while (i < rest.length && depth > 0) {
        const ch = rest[i] ?? "";
        if (inStr) {
          if (ch === "\\" && i + 1 < rest.length) {
            i += 2;
            continue;
          }
          if (ch === inStr) inStr = null;
        } else {
          if (ch === '"' || ch === "'" || ch === "`") inStr = ch;
          else if (ch === "{") depth++;
          else if (ch === "}") depth--;
        }
        i++;
      }
      const content = rest.slice(bodyStart, i - 1).trim();
      if (keyword === "view") view = content;
      else style = content;
    } else {
      i++;
    }
  }

  return { script, view, style };
}

/** Recursive-descent parser for `.smx` `view { ... }` blocks. */
function parseView(input: string): ViewNode[] {
  let pos = 0;

  const peek = () => input[pos] ?? "";
  const skipWs = () => {
    while (pos < input.length) {
      const ch = input[pos] ?? "";
      if (/\s/.test(ch)) {
        pos++;
      } else if (ch === "/" && input[pos + 1] === "/") {
        while (pos < input.length && input[pos] !== "\n") pos++;
      } else {
        break;
      }
    }
  };

  const readString = (): string => {
    const quote = input[pos++];
    let out = "";
    while (pos < input.length && input[pos] !== quote) {
      if (input[pos] === "\\" && pos + 1 < input.length) {
        const next = input[pos + 1];
        if (next === "n") out += "\n";
        else if (next === "t") out += "\t";
        else out += next;
        pos += 2;
      } else {
        out += input[pos++];
      }
    }
    if (input[pos] === quote) pos++;
    return out;
  };

  const readBalanced = (open: string, close: string): string => {
    pos++; // skip open
    const start = pos;
    let depth = 1;
    let inStr: string | null = null;
    while (pos < input.length && depth > 0) {
      const ch = input[pos] ?? "";
      if (inStr) {
        if (ch === "\\" && pos + 1 < input.length) {
          pos += 2;
          continue;
        }
        if (ch === inStr) inStr = null;
      } else {
        if (ch === '"' || ch === "'" || ch === "`") inStr = ch;
        else if (ch === open) depth++;
        else if (ch === close) depth--;
      }
      pos++;
    }
    return input.slice(start, pos - 1).trim();
  };

  const parseAttrList = (): { name: string; value: string; dynamic: boolean }[] => {
    const attrs: { name: string; value: string; dynamic: boolean }[] = [];
    pos++; // skip '('
    while (pos < input.length) {
      skipWs();
      if (peek() === ")") {
        pos++;
        break;
      }
      const nameStart = pos;
      while (pos < input.length && /[a-zA-Z0-9_:@.-]/.test(peek())) pos++;
      const name = input.slice(nameStart, pos);
      skipWs();
      if (!name) break;

      if (peek() !== "=") {
        attrs.push({ name, value: "true", dynamic: false });
      } else {
        pos++; // skip '='
        skipWs();
        if (peek() === '"' || peek() === "'") {
          attrs.push({ name, value: JSON.stringify(readString()), dynamic: false });
        } else if (peek() === "{") {
          attrs.push({ name, value: readBalanced("{", "}"), dynamic: true });
        } else {
          // Bare identifier / expression up to ',' or ')'
          const valStart = pos;
          let parenDepth = 0;
          while (pos < input.length) {
            const ch = peek();
            if (ch === "(") parenDepth++;
            else if (ch === ")") {
              if (parenDepth === 0) break;
              parenDepth--;
            } else if (ch === "," && parenDepth === 0) {
              break;
            }
            pos++;
          }
          const rawVal = input.slice(valStart, pos).trim();
          const isEvent = name.startsWith("@") || name.startsWith("on:") || name === "ref";
          attrs.push({ name, value: rawVal, dynamic: !isEvent });
        }
      }

      skipWs();
      if (peek() === ",") pos++;
    }
    return attrs;
  };

  const parseNode = (): ViewNode | null => {
    skipWs();
    if (pos >= input.length) return null;
    const ch = peek();

    if (ch === '"' || ch === "'") {
      return { kind: "text", value: readString() };
    }

    if (ch === "{") {
      return { kind: "expr", code: readBalanced("{", "}") };
    }

    // Element selector: `tag#id.class1.class2` or `.class` (defaults to div)
    let tag = "div";
    let id: string | null = null;
    const classes: string[] = [];

    if (/[a-zA-Z]/.test(ch)) {
      const start = pos;
      while (pos < input.length && /[a-zA-Z0-9-]/.test(peek())) pos++;
      tag = input.slice(start, pos);
    } else if (ch !== "." && ch !== "#") {
      throw new Error(
        `[stratum:.smx] Unexpected token "${ch}" at offset ${pos} in view block`,
      );
    }

    while (peek() === "." || peek() === "#") {
      const sigil = input[pos++];
      const start = pos;
      while (pos < input.length && /[a-zA-Z0-9_-]/.test(peek())) pos++;
      const ident = input.slice(start, pos);
      if (sigil === "#") id = ident;
      else if (ident) classes.push(ident);
    }

    skipWs();
    const attrs = peek() === "(" ? parseAttrList() : [];
    const children: ViewNode[] = [];

    // Inline shorthand child on the same line: `h1.title "RDNSK"` or `span { count }`
    while (pos < input.length && (peek() === " " || peek() === "\t")) pos++;

    if (peek() === '"' || peek() === "'") {
      children.push({ kind: "text", value: readString() });
    } else if (peek() === "{") {
      // Distinguish block `{ children }` vs single expression `{ expr }`:
      // If the block starts with a child selector/string or spans multiple lines with elements, parse as children;
      // otherwise allow expression `{ expr }` inside inline element like `span { count() }`!
      const inner = readBalanced("{", "}");
      if (looksLikeChildBlock(inner)) {
        children.push(...parseView(inner));
      } else if (inner.length > 0) {
        children.push({ kind: "expr", code: inner });
      }
    }

    return { kind: "element", tag, classes, id, attrs, children };
  };

  const nodes: ViewNode[] = [];
  while (pos < input.length) {
    skipWs();
    if (pos >= input.length) break;
    const node = parseNode();
    if (node) nodes.push(node);
  }
  return nodes;
}

/** Distinguish a nested `.smx` child block from an inline JS expression like `span { count() }`. */
function looksLikeChildBlock(inner: string): boolean {
  const trimmed = inner.trim();
  if (!trimmed) return true;
  // Child expression `{ ... }`, string literal child `"..."`, PascalCase component, or class/id shorthand `.foo` / `#id`
  if (
    trimmed.startsWith("{") ||
    ((trimmed.startsWith('"') || trimmed.startsWith("'")) && trimmed.includes("\n")) ||
    trimmed.startsWith(".") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("//") ||
    /^[A-Z][a-zA-Z0-9]*\s*(\(|\{|$)/.test(trimmed)
  ) {
    return true;
  }
  // Empty parentheses are a call: a signal named `label` must not turn into a <label>.
  if (/^[a-z][a-z0-9-]*(\.[a-zA-Z0-9_-]+|#[a-zA-Z0-9_-]+|\s*\((?!\s*\))|\s*\{|\s*["'])/.test(trimmed)) {
    const firstWord = trimmed.match(/^[a-z][a-z0-9-]*/)?.[0] ?? "";
    const htmlTags = new Set([
      "div", "span", "p", "a", "h1", "h2", "h3", "h4", "h5", "h6",
      "header", "footer", "main", "nav", "section", "article", "aside",
      "ul", "ol", "li", "button", "input", "label", "form", "canvas",
      "img", "figure", "figcaption", "code", "pre", "strong", "em", "small",
      "time", "hr", "br", "dl", "dt", "dd", "table", "tr", "td", "th",
    ]);
    if (htmlTags.has(firstWord)) return true;
  }
  // `summary "text"` and `video.clip { ... }` can never be JS, so any tag name works here, known or not.
  return /^(?!(?:typeof|void|await)\b)[a-z][a-z0-9-]*(?:[.#][a-zA-Z0-9_-]+)*\s*["'{]/.test(trimmed);
}

/** Transform Stratum `.smx` script directives (`state`, `derived`, `ensure`). */
function transformScript(
  script: string,
  diagnostics: CompileDiagnostic[],
): { imports: string[]; body: string; stateNames: Set<string> } {
  const imports: string[] = [];
  const bodyLines: string[] = [];
  const stateNames = new Set<string>();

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
        message:
          "Unowned event listener detected. Use `scope.listen(target, event, fn)` so cleanup is guaranteed.",
      });
    }
    if (/\brequestAnimationFrame\s*\(/.test(trimmed)) {
      diagnostics.push({
        severity: "error",
        message:
          "Unowned requestAnimationFrame detected. Use `scope.raf((dt) => ...)` so pause/disposal is guaranteed.",
      });
    }
    if (/\bsetInterval\s*\(/.test(trimmed)) {
      diagnostics.push({
        severity: "warning",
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
        stateNames.add(name);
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

  return { imports, body: bodyLines.join("\n"), stateNames };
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
  return css.replace(/(^|[}\n])\s*([^{}@\n][^{}@]*)\{/g, (_m, lead: string, sel: string) => {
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

export function compileSmx(source: string, filename: string): CompileResult {
  const diagnostics: CompileDiagnostic[] = [];
  // Clone no Windows chega em CRLF, e o `.` das regexes de diretiva não casa com `\r`.
  const { script, view, style } = splitSections(source.replaceAll("\r\n", "\n"));
  const { imports, body } = transformScript(script, diagnostics);
  const ast = view ? parseView(view) : [];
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
    `import { el as __el, mountStyle as __mountStyle, signal as __signal, computed as __computed, ensure as __ensure } from "@stratum/core";`,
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
