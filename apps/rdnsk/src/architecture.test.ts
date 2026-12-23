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

function layerOf(absPath: string): { layer: string; planet: string | null } {
  const rel = relative(SRC_ROOT, absPath).replaceAll("\\", "/");
  const parts = rel.split("/");
  if (parts[0] === "planets" && parts[1]) {
    return { layer: "planet", planet: parts[1] };
  }
  return { layer: parts[0] ?? "root", planet: null };
}

describe("RDNSK Planetary Architecture Boundaries (m4core rules)", () => {
  const files = walkFiles(SRC_ROOT);

  test("planet never imports another planet", () => {
    const violations: string[] = [];
    for (const file of files) {
      const from = layerOf(file);
      if (from.layer !== "planet" || !from.planet) continue;
      const content = readFileSync(file, "utf8");
      for (const spec of extractRelativeImports(content)) {
        const target = resolve(dirname(file), spec);
        const to = layerOf(target);
        if (to.layer === "planet" && to.planet !== from.planet) {
          violations.push(
            `${relative(SRC_ROOT, file)} -> ${spec} (planet "${from.planet}" imports "${to.planet}")`,
          );
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test("base never imports shell or any planet", () => {
    const violations: string[] = [];
    for (const file of files) {
      const from = layerOf(file);
      if (from.layer !== "base") continue;
      const content = readFileSync(file, "utf8");
      for (const spec of extractRelativeImports(content)) {
        const target = resolve(dirname(file), spec);
        const to = layerOf(target);
        if (to.layer === "shell" || to.layer === "planet") {
          violations.push(`${relative(SRC_ROOT, file)} -> ${spec}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  test("planets never import shell", () => {
    const violations: string[] = [];
    for (const file of files) {
      const from = layerOf(file);
      if (from.layer !== "planet") continue;
      const content = readFileSync(file, "utf8");
      for (const spec of extractRelativeImports(content)) {
        const target = resolve(dirname(file), spec);
        const to = layerOf(target);
        if (to.layer === "shell") {
          violations.push(`${relative(SRC_ROOT, file)} -> ${spec}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });
});
