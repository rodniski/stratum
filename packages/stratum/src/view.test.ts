import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { mount } from "./dom";
import * as stratum from "./index";
import { effect, signal } from "./reactivity";
import { Scope } from "./scope";
import { compileSmx } from "./vite/smx-compiler";

const ok = (view: string) => {
  const { code, diagnostics } = compileSmx(`view { ${view} }`, "t.smx");
  expect(diagnostics).toEqual([]);
  return code;
};

describe(".smx expressions", () => {
  test("two braces are always an expression, even when it looks like a tag or an object", () => {
    expect(ok("p {{ label() }}")).toContain("() => (label())");
    expect(ok('p {{ span ("x") }}')).toContain('() => (span ("x"))');
    expect(ok("p {{ pick({ a: 1 }) }}")).toContain("() => (pick({ a: 1 }))");
    expect(ok("div { {{ canvas }} b \"x\" }")).toContain("() => (canvas), __el(");
  });

  test("one brace still works for an expression, with a warning on the right line", () => {
    const { code, diagnostics } = compileSmx("---\nstate n = 0\n---\n\nview {\n  p { n() }\n}", "t.smx");
    expect(code).toContain("() => (n())");
    expect(diagnostics).toMatchObject([{ severity: "warning", line: 6 }]);
    expect(diagnostics[0]?.message).toContain("{{ n() }}");
  });

  test("quotes and braces inside comments do not count", () => {
    const code = ok('// don\'t stop }\n p "a" // it\'s fine {\n p "b"');
    expect(code).toContain('"a"');
    expect(code).toContain('"b"');
    const css = compileSmx("view { p }\nstyle {\n  /* don't } */\n  .a { background: url(https://x.dev/a.png); }\n}", "t.smx");
    expect(css.code).toContain("url(https://x.dev/a.png)");
  });

  test("syntax errors name the line instead of throwing", () => {
    const at = (view: string) => compileSmx(`---\nconst a = 1;\n---\nview {\n${view}\n}`, "t.smx").diagnostics;
    expect(at('  div {\n    p(class="x"\n  }')).toMatchObject([{ severity: "error", line: 7 }]);
    expect(at("  p {{ a }")).toMatchObject([{ severity: "error" }]);
    expect(at("  for x in { p }")).toMatchObject([{ severity: "error", line: 5 }]);
  });
});

test("a comment with a colon does not break the selector after it", () => {
  const { code } = compileSmx("view { p.a }\nstyle {\n  /* note: one, two */\n  .a { color: red; }\n}", "t.smx");
  expect(code).toMatch(/\.a\[data-smx-[a-z0-9]+\] \{ color: red/);
});

describe(".smx in the DOM", () => {
  const saved = { document: globalThis.document, Node: globalThis.Node, Text: globalThis.Text };
  beforeAll(() => {
    const window = new Window();
    Object.assign(globalThis, { document: window.document, Node: window.Node, Text: window.Text });
  });
  afterAll(() => {
    Object.assign(globalThis, saved);
  });

  /** Compile and mount a real component, with `env` in reach of its frontmatter. */
  const render = (source: string, env: Record<string, unknown>) => {
    const { code, diagnostics } = compileSmx(source, "loop.smx");
    expect(diagnostics).toEqual([]);
    const body = code
      .replace(/^import \{([^}]*)\} from "@stratum\/core";/m, (_m, names: string) => `const {${names.replaceAll(" as ", ": ")}} = stratum;`)
      .replace("export default function", "return function");
    const component = new Function("stratum", ...Object.keys(env), body)(stratum, ...Object.values(env));
    const scope = new Scope("test");
    const root = document.createElement("div");
    mount(root, (s) => component(s), scope);
    return { root, scope };
  };

  test("keeps the DOM of items that stay, moves it, and disposes the rows that leave", () => {
    const a = { name: "a" };
    const b = { name: "b" };
    const c = { name: "c" };
    const items = signal([a, b, c]);
    const gone: string[] = [];
    const own = (scope: Scope, name: string) => {
      scope.onCleanup(() => gone.push(name));
      return name;
    };
    const { root, scope } = render(
      "view { ul { for item, i in items() { li { {{ i() }} \":\" {{ own(scope, item.name) }} } } } }",
      { items, own },
    );
    const text = () => Array.from(root.querySelectorAll("li"), (li) => li.textContent);
    expect(text()).toEqual(["0:a", "1:b", "2:c"]);

    const [first, , third] = Array.from(root.querySelectorAll("li"));
    items.set([c, a]);
    expect(text()).toEqual(["0:c", "1:a"]);
    const now = Array.from(root.querySelectorAll("li"));
    expect(now[0] === third && now[1] === first).toBe(true);
    expect(gone).toEqual(["b"]);

    items.set([a, a]);
    expect(text()).toEqual(["0:a", "1:a"]);
    scope.dispose();
    expect(gone.toSorted()).toEqual(["a", "a", "b", "c"]);
  });

  test("children with expressions stay reactive, and a branch that goes away is disposed", () => {
    const n = signal(1);
    const open = signal(true);
    let disposed = 0;
    const Box = (scope: Scope, props: Record<string, unknown>) => {
      scope.onCleanup(() => disposed++);
      return stratum.el(scope, "section", null, () => props.children);
    };
    const { root } = render(
      'view { div { for on in open() ? [true] : [] { Box { b "n=" {{ n() }} } } i "end" } }',
      { n, open, Box },
    );
    expect(root.textContent).toBe("n=1end");
    n.set(2);
    expect(root.textContent).toBe("n=2end");
    open.set(false);
    expect(root.textContent).toBe("end");
    expect(disposed).toBe(1);
  });

  test("a signal read inside a row does not rebuild the list, and nested loops work", () => {
    const groups = [{ tags: ["x", "y"] }, { tags: [] }];
    const suffix = signal("!");
    let reads = 0;
    const list = () => {
      reads++;
      return groups;
    };
    const { root } = render("view { div { for g in list() { for t in g.tags { b {{ t + suffix() }} } } } }", { list, suffix });
    expect(root.textContent).toBe("x!y!");
    suffix.set("?");
    expect(root.textContent).toBe("x?y?");
    expect(reads).toBe(1);
  });
});

test("an effect stops listening to signals it no longer reads", () => {
  const scope = new Scope("test");
  const on = signal(true);
  const value = signal(0);
  let runs = 0;
  effect(scope, () => {
    runs++;
    if (on()) value();
  });
  on.set(false);
  value.set(1);
  expect(runs).toBe(2);
});
