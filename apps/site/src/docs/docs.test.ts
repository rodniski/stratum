import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { compileSmx } from "@stratum/core/compiler";
import { Window } from "happy-dom";
import { findEntries } from "./search";
import { PAGES, pageUrl } from "./pages";

// Documentação que mente quebra o build: todo exemplo compila sem aviso, os vivos montam, e nenhum link aponta pro nada.
const ROOT = resolve(import.meta.dir, "../..");
const read = (slug: string) => readFileSync(join(ROOT, "content/docs", `${slug}.md`), "utf8").replaceAll("\r\n", "\n");
const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const examples = PAGES.flatMap(({ slug }) =>
  Array.from(read(slug).matchAll(/^```(smx|ts)( live)?\n([\s\S]*?)^```$/gm), (m, i) => ({
    name: `${slug} #${i + 1}`,
    lang: m[1],
    live: Boolean(m[2]),
    code: m[3] ?? "",
  })),
);
const transpiler = new Bun.Transpiler({ loader: "ts" });

test("every page in the menu exists, and no page is left out of it", () => {
  const files = readdirSync(join(ROOT, "content/docs")).map((f) => f.replace(".md", ""));
  expect(files.toSorted()).toEqual(PAGES.map((p) => p.slug as string).toSorted());
});

describe("examples", () => {
  for (const { name, lang, code } of examples) {
    test(`${name} compiles`, () => {
      if (lang === "ts") return void transpiler.transformSync(code);
      const out = compileSmx(code, "example.smx");
      expect(out.diagnostics).toEqual([]);
      transpiler.transformSync(out.code);
    });
  }
});

describe("live examples", () => {
  const names = ["document", "window", "Node", "Text", "requestAnimationFrame", "cancelAnimationFrame"] as const;
  const saved = Object.fromEntries(names.map((n) => [n, Reflect.get(globalThis, n)]));
  beforeAll(() => {
    const window = new Window();
    Object.assign(globalThis, {
      document: window.document,
      window,
      Node: window.Node,
      Text: window.Text,
      requestAnimationFrame: () => 0,
      cancelAnimationFrame: () => {},
    });
  });
  afterAll(() => {
    Object.assign(globalThis, saved);
  });

  for (const { name, code } of examples.filter((e) => e.live)) {
    test(`${name} mounts`, async () => {
      const { evaluate } = await import("../playground/playground");
      const { mount, Scope } = await import("@stratum/core");
      const component = evaluate(compileSmx(code, "example.smx").code);
      const root = document.createElement("div");
      const scope = new Scope("example");
      mount(root, (s) => component(s), scope);
      expect(root.textContent?.trim()).not.toBe("");
      for (const button of root.querySelectorAll("button")) button.click();
      scope.dispose();
      expect(root.childNodes.length).toBe(0);
    });
  }
});

test("internal links and anchors point somewhere", () => {
  const anchors = new Map(
    PAGES.map(({ slug }) => [pageUrl(slug), Array.from(read(slug).matchAll(/^##+ (.+)$/gm), (m) => slugify(m[1] ?? ""))]),
  );
  for (const { slug } of PAGES) {
    for (const [, path = "", hash] of read(slug).matchAll(/\]\((\/stratum\/[^)#]*)(?:#([^)]+))?\)/g)) {
      if (path === "/stratum/") {
        if (hash) expect(existsSync(join(ROOT, "src/layers", `${hash}.smx`))).toBe(true);
        continue;
      }
      expect([slug, path, anchors.has(path)]).toEqual([slug, path, true]);
      if (hash) expect(anchors.get(path)).toContain(hash);
    }
  }
});

test("search ranks a heading above a mention, and needs every word", () => {
  const entry = (heading: string, text: string) => ({ page: "Docs", heading, url: `/${heading}`, text });
  const all = [entry("Links", "the router and its loops"), entry("Loops", "for item in list"), entry("Style", "css")];
  expect(findEntries(all, "loop").map((e) => e.heading)).toEqual(["Loops", "Links"]);
  expect(findEntries(all, "loop css")).toEqual([]);
});
