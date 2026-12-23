import { describe, expect, test } from "bun:test";
import { NeuralField } from "./neural/mlp";
import { encodeSafetensors, parseSafetensors } from "./neural/safetensors";
import { computed, ensure, signal } from "./reactivity";
import { Scope, ScopeDisposedError } from "./scope";
import { compileSmx } from "./vite/smx-compiler";

describe("Stratum Scope Ownership", () => {
  test("disposes resources in strict LIFO order and blocks use-after-dispose", () => {
    const order: string[] = [];
    const root = new Scope("root");
    root.onCleanup(() => order.push("first"));
    root.own({ dispose: () => order.push("second") });
    const child = root.child("child");
    child.onCleanup(() => order.push("child"));

    root.dispose();
    expect(order).toEqual(["child", "second", "first"]);
    expect(root.disposed).toBe(true);
    expect(() => root.onCleanup(() => {})).toThrow(ScopeDisposedError);
  });
});

describe("Stratum Reactivity & Contracts", () => {
  test("signals, computed and ensure contracts work cleanly", () => {
    const scope = new Scope("test");
    const count = signal(2);
    const doubled = computed(scope, () => count() * 2);
    ensure(scope, () => count() >= 0, "count >= 0");

    expect(doubled()).toBe(4);
    count.set(5);
    expect(doubled()).toBe(10);
    expect(() => count.set(-1)).toThrow("Invariant violated: count >= 0");
    scope.dispose();
  });
});

describe("Stratum .smx Compiler", () => {
  test("compiles .smx view, state, derived, ensure and scoped style", () => {
    const source = `---
state count = 0
derived label = \`Stop \${count()}\`
ensure count() >= 0
---

view {
  section.hero {
    h1.title "RDNSK"
    span.badge {{ label() }}
  }
}

style {
  .title { color: gold; }
}
`;
    const res = compileSmx(source, "hero.smx");
    expect(res.diagnostics).toEqual([]);
    expect(res.code).toContain("const count = __signal(0);");
    expect(res.code).toContain("__computed(scope");
    expect(res.code).toContain("__ensure(scope");
    expect(res.code).toContain('__el(scope, "section"');
    expect(res.code).toContain('__el(scope, "h1"');
    expect(res.code).toContain("data-smx-");
  });

  test("compiles directives identically with CRLF line endings", () => {
    const lf = "---\nstate n = 0\nderived twice = n() * 2\nensure n() >= 0\n---\n\nview {\n  p { twice() }\n}\n";
    const code = compileSmx(lf, "n.smx").code;
    expect(code).toContain("const n = __signal(0);");
    expect(compileSmx(lf.replaceAll("\n", "\r\n"), "n.smx").code).toBe(code);
  });

  test("treats a name followed by a string or a brace as a child, whatever the tag", () => {
    const view = (inner: string) => compileSmx(`view { div { ${inner} } }`, "t.smx").code;
    expect(view('summary "More"')).toContain('__el(scope, "summary"');
    expect(view('video.clip { source(src="a") }')).toContain('__el(scope, "video"');
    expect(view('typeof "a"')).toContain('() => (typeof "a")');
    expect(view("label()")).toContain("() => (label())");
  });

  test("compiles mixed { node } expressions alongside sibling elements", () => {
    const src = `---
const canvas = document.createElement("canvas");
---
view {
  div.shell {
    {{ canvas }}
    div.overlay "ok"
  }
}`;
    const res = compileSmx(src, "shell.smx");
    expect(res.diagnostics).toEqual([]);
    expect(res.code).toContain("() => (canvas)");
    expect(res.code).toContain('"overlay"');
  });

  test("compiles PascalCase subcomponent composition and multi-line imports", () => {
    const src = `---
import {
  signal,
} from "@stratum/core";
import Topbar from "./topbar.smx";
const active = signal(true);
const go = () => {};
---
view {
  div.shell {
    Topbar(active=active, onNavigate=go, label="RDNSK")
  }
}`;
    const res = compileSmx(src, "app.smx");
    expect(res.diagnostics).toEqual([]);
    expect(res.code).toContain('import Topbar from "./topbar.smx";');
    expect(res.code).toContain('Topbar(scope, { "active": active, "onNavigate": go, "label": "RDNSK" })');
  });

  test("flags unowned window.addEventListener and requestAnimationFrame", () => {
    const bad = `---
window.addEventListener("resize", () => {})
requestAnimationFrame(() => {})
---
view { div "bad" }`;
    const res = compileSmx(bad, "bad.smx");
    expect(res.diagnostics.filter((d) => d.severity === "error").length).toBe(2);
  });
});

describe("Stratum Neural Field & SafeTensors", () => {
  test("encodes and parses .safetensors round-trip and trains loss down", () => {
    const nn = new NeuralField("spring");
    const bin = nn.exportSafetensors();
    const parsed = parseSafetensors(bin);
    expect(parsed.tensors.size).toBe(6);

    const nn2 = new NeuralField("cathedral");
    nn2.loadSafetensors(bin, "roundtrip.safetensors");
    const sample = [0.2, -0.3, 0.5, 0.1, 0.9, -0.1, 0.2, 0.0];
    expect(nn2.forward(sample)).toEqual(nn.forward(sample));

    const target: [number, number, number, number] = [0.6, -0.4, 0.2, 0.8];
    const loss0 = nn.trainStep(sample, target, 0.05);
    let lossLast = loss0;
    for (let i = 0; i < 40; i++) {
      lossLast = nn.trainStep(sample, target, 0.05);
    }
    expect(lossLast).toBeLessThan(loss0);
  });
});
