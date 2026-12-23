/**
 * Parser of the `view { ... }` block, plus the split of a `.smx` file into its three sections.
 *
 * `packages/zed-stratum/grammar/src/scanner.c` repeats the lexical rules in this file for the editor.
 * Change one, change the other.
 */

export interface ViewAttribute {
  name: string;
  value: string;
  dynamic: boolean;
}

export type ViewNode =
  | {
      kind: "element";
      tag: string;
      classes: string[];
      id: string | null;
      attrs: ViewAttribute[];
      children: ViewNode[];
    }
  | { kind: "text"; value: string }
  | { kind: "expr"; code: string }
  | { kind: "for"; item: string; index: string | null; source: string; children: ViewNode[] };

/** A `{ expression }` still written with single braces. Offsets cover the braces. */
export interface SingleBrace {
  start: number;
  end: number;
  code: string;
}

export class ViewSyntaxError extends Error {
  constructor(
    message: string,
    readonly offset: number,
  ) {
    super(message);
    this.name = "ViewSyntaxError";
  }
}

const isQuote = (ch: string | undefined) => ch === '"' || ch === "'" || ch === "`";

/** Index just past the string that opens at `at`. */
function stringEnd(input: string, at: number): number {
  const quote = input[at];
  let i = at + 1;
  while (i < input.length && input[i] !== quote) i += input[i] === "\\" ? 2 : 1;
  return Math.min(i + 1, input.length);
}

/**
 * Index past a comment at `at`, or `at` itself. `//` only opens a comment after whitespace or a brace,
 * so a bare `url(https://...)` in CSS stays whole.
 */
function commentEnd(input: string, at: number): number {
  if (input[at] !== "/") return at;
  if (input[at + 1] === "*") {
    const close = input.indexOf("*/", at + 2);
    return close === -1 ? input.length : close + 2;
  }
  if (input[at + 1] === "/" && (at === 0 || /[\s{}]/.test(input[at - 1] ?? ""))) {
    const eol = input.indexOf("\n", at);
    return eol === -1 ? input.length : eol;
  }
  return at;
}

/** Index of the `}` that closes a block whose content starts at `from`, or -1. */
function closingBrace(input: string, from: number): number {
  let depth = 1;
  let i = from;
  while (i < input.length) {
    const ch = input[i];
    if (isQuote(ch)) {
      i = stringEnd(input, i);
      continue;
    }
    const past = commentEnd(input, i);
    if (past !== i) {
      i = past;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return i;
    i++;
  }
  return -1;
}

export interface Sections {
  script: string;
  view: string;
  style: string;
  /** Where each section's text starts in the source, to turn offsets into lines. */
  scriptStart: number;
  viewStart: number;
}

/** Extract `--- ... ---` frontmatter and the `view { ... }` and `style { ... }` blocks. */
export function splitSections(source: string): Sections {
  const out: Sections = { script: "", view: "", style: "", scriptStart: 0, viewStart: 0 };
  const trimmed = (from: number, to: number) => {
    const raw = source.slice(from, to);
    return { text: raw.trim(), start: from + (raw.length - raw.trimStart().length) };
  };

  let i = source.length - source.trimStart().length;
  if (source.startsWith("---", i)) {
    const close = source.indexOf("\n---", i + 3);
    if (close !== -1) {
      const script = trimmed(i + 3, close);
      out.script = script.text;
      out.scriptStart = script.start;
      i = close + 4;
    }
  }

  while (i < source.length) {
    const past = commentEnd(source, i);
    if (past !== i) {
      i = past;
      continue;
    }
    const block = /(view|style)\s*\{/y;
    block.lastIndex = i;
    const match = block.exec(source);
    if (!match || /[\w-]/.test(source[i - 1] ?? "")) {
      i++;
      continue;
    }
    const from = i + match[0].length;
    const close = closingBrace(source, from);
    if (close === -1) throw new ViewSyntaxError(`This ${match[1]} block is never closed`, i);
    const body = trimmed(from, close);
    if (match[1] === "view") {
      out.view = body.text;
      out.viewStart = body.start;
    } else {
      out.style = body.text;
    }
    i = close + 1;
  }
  return out;
}

const HTML_TAGS = new Set([
  "div", "span", "p", "a", "h1", "h2", "h3", "h4", "h5", "h6",
  "header", "footer", "main", "nav", "section", "article", "aside",
  "ul", "ol", "li", "button", "input", "label", "form", "canvas",
  "img", "figure", "figcaption", "code", "pre", "strong", "em", "small",
  "time", "hr", "br", "dl", "dt", "dd", "table", "tr", "td", "th",
]);

/**
 * Does `{ ... }` after an element hold children, or an expression in the old single-brace form?
 * Goes away with that form: from then on, a single brace is always children.
 */
function looksLikeChildBlock(inner: string): boolean {
  const trimmed = inner.trim();
  if (!trimmed) return true;
  // Child expression, multi-line text, PascalCase component, loop, or class/id shorthand `.foo` / `#id`
  if (
    trimmed.startsWith("{") ||
    ((trimmed.startsWith('"') || trimmed.startsWith("'")) && trimmed.includes("\n")) ||
    trimmed.startsWith(".") ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("//") ||
    /^[A-Z][a-zA-Z0-9]*\s*(\(|\{|$)/.test(trimmed) ||
    /^for\s+[a-zA-Z_$]/.test(trimmed)
  ) {
    return true;
  }
  // Empty parentheses are a call: a signal named `label` must not turn into a <label>.
  if (/^[a-z][a-z0-9-]*(\.[a-zA-Z0-9_-]+|#[a-zA-Z0-9_-]+|\s*\((?!\s*\))|\s*\{|\s*["'])/.test(trimmed)) {
    if (HTML_TAGS.has(trimmed.match(/^[a-z][a-z0-9-]*/)?.[0] ?? "")) return true;
  }
  // `summary "text"` and `video.clip { ... }` can never be JS, so any tag name works here, known or not.
  return /^(?!(?:typeof|void|await)\b)[a-z][a-z0-9-]*(?:[.#][a-zA-Z0-9_-]+)*\s*["'{]/.test(trimmed);
}

/** Recursive-descent parser for the content of `view { ... }`. */
export function parseView(input: string, onSingleBrace?: (found: SingleBrace) => void): ViewNode[] {
  let pos = 0;
  const peek = () => input[pos] ?? "";
  const fail = (message: string, at = pos): never => {
    throw new ViewSyntaxError(message, at);
  };

  const skipWs = () => {
    while (pos < input.length) {
      if (/\s/.test(peek())) pos++;
      else if (peek() === "/" && input[pos + 1] === "/") {
        while (pos < input.length && peek() !== "\n") pos++;
      } else break;
    }
  };

  const readString = (): string => {
    const start = pos;
    const end = stringEnd(input, pos);
    if (end - start < 2 || input[end - 1] !== input[start]) fail("This text is never closed", start);
    pos = end;
    return input
      .slice(start + 1, end - 1)
      .replace(/\\([\s\S])/g, (_m, ch: string) => (ch === "n" ? "\n" : ch === "t" ? "\t" : ch));
  };

  /** Read `{ ... }` from the opening brace and return what is inside. */
  const readBraces = (): string => {
    const start = pos;
    const close = closingBrace(input, pos + 1);
    if (close === -1) fail("This { is never closed", start);
    pos = close + 1;
    return input.slice(start + 1, close).trim();
  };

  const readExpression = (): ViewNode => {
    const start = pos;
    if (input[pos + 1] !== "{") {
      const code = readBraces();
      onSingleBrace?.({ start, end: pos, code });
      return { kind: "expr", code };
    }
    const close = closingBrace(input, pos + 2);
    if (close === -1 || input[close + 1] !== "}") fail("This {{ needs a closing }}", start);
    pos = close + 2;
    const code = input.slice(start + 2, close).trim();
    if (!code) fail("This {{ }} is empty", start);
    return { kind: "expr", code };
  };

  const parseAttrList = (): ViewAttribute[] => {
    const attrs: ViewAttribute[] = [];
    const start = pos++;
    while (true) {
      skipWs();
      if (pos >= input.length) fail("This ( is never closed", start);
      if (peek() === ")") {
        pos++;
        return attrs;
      }
      const nameStart = pos;
      while (/[a-zA-Z0-9_:@.-]/.test(peek())) pos++;
      const name = input.slice(nameStart, pos);
      if (!name) fail(`Expected an attribute name, found "${peek()}"`);
      skipWs();

      if (peek() !== "=") {
        attrs.push({ name, value: "true", dynamic: false });
      } else {
        pos++;
        skipWs();
        if (peek() === '"' || peek() === "'") {
          attrs.push({ name, value: JSON.stringify(readString()), dynamic: false });
        } else if (peek() === "{") {
          attrs.push({ name, value: readBraces(), dynamic: true });
        } else {
          // Bare identifier / expression up to ',' or ')'
          const valueStart = pos;
          let parens = 0;
          while (pos < input.length) {
            const ch = peek();
            if (ch === "(") parens++;
            else if (ch === ")" && parens-- === 0) break;
            else if (ch === "," && parens === 0) break;
            pos++;
          }
          const isEvent = name.startsWith("@") || name.startsWith("on:") || name === "ref";
          attrs.push({ name, value: input.slice(valueStart, pos).trim(), dynamic: !isEvent });
        }
      }
      skipWs();
      if (peek() === ",") pos++;
    }
  };

  /** `{ children }`, from the opening brace. */
  const readBlock = (): ViewNode[] => {
    const start = pos;
    const close = closingBrace(input, pos + 1);
    if (close === -1) fail("This { is never closed", start);
    pos++;
    const children = parseNodes(close);
    pos = close + 1;
    return children;
  };

  /** `for item, i in list() { ... }`. The list ends at the first `{` outside parentheses, brackets and text. */
  const readFor = (head: RegExpExecArray): ViewNode => {
    const start = pos;
    pos += head[0].length;
    const from = pos;
    let nesting = 0;
    while (pos < input.length) {
      const ch = peek();
      if (isQuote(ch)) {
        pos = stringEnd(input, pos);
        continue;
      }
      if (ch === "(" || ch === "[") nesting++;
      else if (ch === ")" || ch === "]") nesting--;
      else if (ch === "{" && nesting === 0) break;
      else if (ch === "{") {
        readBraces();
        continue;
      }
      pos++;
    }
    const source = input.slice(from, pos).trim();
    if (!source || peek() !== "{") fail("Write a loop as: for item in list() { ... }", start);
    return { kind: "for", item: head[1] ?? "", index: head[2] ?? null, source, children: readBlock() };
  };

  const parseNode = (): ViewNode => {
    const ch = peek();
    if (ch === '"' || ch === "'") return { kind: "text", value: readString() };
    if (ch === "{") return readExpression();

    const loop = /for\s+([a-zA-Z_$][\w$]*)(?:\s*,\s*([a-zA-Z_$][\w$]*))?\s+in\b\s*/y;
    loop.lastIndex = pos;
    const head = loop.exec(input);
    if (head) return readFor(head);

    // Element selector: `tag#id.class1.class2` or `.class` (defaults to div)
    let tag = "div";
    let id: string | null = null;
    const classes: string[] = [];
    if (/[a-zA-Z]/.test(ch)) {
      const start = pos;
      while (/[a-zA-Z0-9-]/.test(peek())) pos++;
      tag = input.slice(start, pos);
    } else if (ch !== "." && ch !== "#") {
      fail(`Unexpected "${ch}" in the view`);
    }
    while (peek() === "." || peek() === "#") {
      const sigil = input[pos++];
      const start = pos;
      while (/[a-zA-Z0-9_-]/.test(peek())) pos++;
      const name = input.slice(start, pos);
      if (!name) fail(`Expected a name after "${sigil}"`);
      if (sigil === "#") id = name;
      else classes.push(name);
    }

    skipWs();
    const attrs = peek() === "(" ? parseAttrList() : [];
    const children: ViewNode[] = [];

    // After attributes, the body has to start on the same line.
    while (peek() === " " || peek() === "\t") pos++;
    if (peek() === '"' || peek() === "'") {
      children.push({ kind: "text", value: readString() });
    } else if (peek() === "{") {
      const close = closingBrace(input, pos + 1);
      const isBlock = input[pos + 1] !== "{" && looksLikeChildBlock(input.slice(pos + 1, close === -1 ? undefined : close));
      if (isBlock) children.push(...readBlock());
      else children.push(readExpression());
    }
    return { kind: "element", tag, classes, id, attrs, children };
  };

  function parseNodes(end: number): ViewNode[] {
    const nodes: ViewNode[] = [];
    skipWs();
    while (pos < end) {
      nodes.push(parseNode());
      skipWs();
    }
    return nodes;
  }

  return parseNodes(input.length);
}
