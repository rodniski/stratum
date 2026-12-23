import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const SRC_ROOT = resolve(import.meta.dir);

function walkFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walkFiles(full, acc);
    } else if (/\.(ts|smx|css)$/.test(entry) && !entry.endsWith(".test.ts")) {
      acc.push(full);
    }
  }
  return acc;
}

function extractRelativeImports(source: string): string[] {
  const out: string[] = [];
  const re = /(?:from\s+|import\s+)["'](\.[^"']+)["']/g;
  for (const m of source.matchAll(re)) {
    if (m[1]) out.push(m[1]);
  }
  return out;
}

function layerOf(absPath: string): {
  layer: string;
  sub: string | null;
} {
  const rel = relative(SRC_ROOT, absPath).replaceAll("\\", "/");
  const parts = rel.split("/");
  return { layer: parts[0] ?? "root", sub: parts[1] ?? null };
}

describe("RDNSK Architecture Boundaries (Logic vs UI)", () => {
  const files = walkFiles(SRC_ROOT);

  test("data/ is pure: never imports ui/, pages/, or engine/ and never accesses DOM", () => {
    const violations: string[] = [];
    for (const file of files) {
      const from = layerOf(file);
      if (from.layer !== "data") continue;
      const content = readFileSync(file, "utf8");
      if (/\b(document|window)\s*\./.test(content)) {
        violations.push(`${relative(SRC_ROOT, file)} accesses DOM/window directly`);
      }
      for (const spec of extractRelativeImports(content)) {
        const to = layerOf(resolve(dirname(file), spec));
        if (to.layer !== "data") {
          violations.push(`${relative(SRC_ROOT, file)} -> ${spec} (data imports ${to.layer})`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test("engine/ (Zig/WebGPU/MLP logic) never imports ui/ or pages/", () => {
    const violations: string[] = [];
    for (const file of files) {
      const from = layerOf(file);
      if (from.layer !== "engine") continue;
      const content = readFileSync(file, "utf8");
      for (const spec of extractRelativeImports(content)) {
        const to = layerOf(resolve(dirname(file), spec));
        if (to.layer === "ui" || to.layer === "pages") {
          violations.push(`${relative(SRC_ROOT, file)} -> ${spec}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test("ui/primitives/ never imports data/, engine/, or pages/", () => {
    const violations: string[] = [];
    for (const file of files) {
      const from = layerOf(file);
      if (from.layer !== "ui" || from.sub !== "primitives") continue;
      const content = readFileSync(file, "utf8");
      for (const spec of extractRelativeImports(content)) {
        const to = layerOf(resolve(dirname(file), spec));
        if (to.layer === "data" || to.layer === "engine" || to.layer === "pages") {
          violations.push(`${relative(SRC_ROOT, file)} -> ${spec}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test("pages/<route> never imports another page in pages/<other>", () => {
    const violations: string[] = [];
    for (const file of files) {
      const from = layerOf(file);
      if (from.layer !== "pages" || !from.sub) continue;
      const content = readFileSync(file, "utf8");
      for (const spec of extractRelativeImports(content)) {
        const to = layerOf(resolve(dirname(file), spec));
        if (to.layer === "pages" && to.sub !== from.sub) {
          violations.push(
            `${relative(SRC_ROOT, file)} -> ${spec} (page "${from.sub}" imports "${to.sub}")`,
          );
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
