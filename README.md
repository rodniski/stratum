<p align="center">
  <a href="https://rodniski.github.io/stratum/">
    <picture>
      <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/hero.png">
      <img src="docs/assets/hero.webp" alt="Stratum. Everything has an owner. A drilled rock core turns and descends through five layers." width="100%">
    </picture>
  </a>
</p>

Stratum is a web framework in Zig and TypeScript, with no virtual DOM. Every listener, animation frame and GPU buffer belongs to a `Scope`, and leaves with it.

**[See it running](https://rodniski.github.io/stratum/)** or **[read the docs](https://rodniski.github.io/stratum/docs/)**. The home page is written in Stratum: you can edit a component there, pull a Zig spring and train a small neural network.

> Version 0.1. It is not on npm yet, and the syntax can still change.

## A component

A `.smx` file has three parts: logic, view and style.

```ts
---
state depth = 0
derived label = depth() === 1 ? "layer" : "layers"
ensure depth() >= 0

const drill = () => depth.set((n) => n + 1);
---

view {
  div.core {
    button.drill(@click=drill) "Drill"
    p.depth {{ depth() + " " + label() }}
  }
}

style {
  .core { display: flex; gap: 1rem; }
}
```

The compiler turns each element into one DOM call. When `depth` changes, only that paragraph's text is updated. `ensure` throws if its condition stops being true.

## Everything has an owner

<p align="center">
  <img src="docs/assets/scope.svg" alt="Three resources enter a scope. dispose() removes them in reverse order." width="100%">
</p>

- `scope.listen`, `scope.raf`, `scope.own` and `scope.child` register what the scope must clean up.
- `dispose()` cleans children first, then its own resources, last in first out.
- A disposed scope throws if you try to use it again.
- In a `.smx` file, `window.addEventListener`, `document.addEventListener` and `requestAnimationFrame` are build errors. `setInterval` is a warning.

## Five layers

| Layer | What it does | Where |
| --- | --- | --- |
| view | Compiles `.smx` to DOM calls, with keyed loops | [`vite/smx-compiler.ts`](packages/stratum/src/vite/smx-compiler.ts) |
| signals | Updates only the bindings that read a changed value | [`reactivity.ts`](packages/stratum/src/reactivity.ts) |
| scope | Owns and cleans up resources | [`scope.ts`](packages/stratum/src/scope.ts) |
| kernel | Springs and camera in 16 KB of Zig-built WebAssembly, with no allocator | [`kernel/`](kernel/src) |
| gpu | Gaussian splats and particles in WebGPU | [`gpu/`](packages/stratum/src/gpu) |

TypeScript reads the kernel's 256-byte frame directly from WebAssembly memory, without copying it.

<p align="center">
  <img src="docs/assets/field.webp" alt="A field of dust reorganizes into a swirl while its neural network trains." width="528">
</p>

Here, each grain runs a 484-parameter network in a WebGPU compute shader. The recording shows it learning a swirl in the browser.

## Run it

You need [Bun](https://bun.sh) and [Zig](https://ziglang.org/download/) 0.17.

```bash
git clone https://github.com/rodniski/stratum
cd stratum
bun install
bun run site        # this site, on http://localhost:4100/stratum/
```

| Command | What it does |
| --- | --- |
| `bun run dev` | Runs RDNSK, a portfolio built on Stratum, on port 4000 |
| `bun run test` | Runs the Zig kernel tests, then the framework's |
| `bun run typecheck` | Checks types |
| `bun run site:build` | Builds this site into `apps/site/dist` |

WebGPU is needed for the splats in RDNSK. Without a GPU, the hall is drawn on the CPU by a Zig depth warp (try `?cpu`). The site falls back to JavaScript without it.

## Zed

[`packages/zed-stratum`](packages/zed-stratum) colors `.smx` files in [Zed](https://zed.dev). It has a Tree-sitter grammar, a theme and a file icon. Run `zed: install dev extension` and choose that folder.
