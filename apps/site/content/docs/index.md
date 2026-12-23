---
description: Run Stratum, write a component and mount it on a page.
---

Stratum is at version 0.1 and is not on npm yet. For now, you write your app inside a clone of the repository.

## Run the examples

You need [Bun](https://bun.sh) and [Zig](https://ziglang.org/download/) 0.17.

```bash
git clone https://github.com/rodniski/stratum
cd stratum
bun install
bun run site
```

That starts this site on `http://localhost:4100/stratum/`. Its source is in `apps/site`.

## Your first component

A component is a `.smx` file. It has logic between two `---` lines, then a `view`. This one is live, so edit it.

```smx live
---
state depth = 0

const drill = () => depth.set((n) => n + 10);
---

view {
  div {
    button(@click=drill) "Drill"
    p {{ depth() + " m deep" }}
  }
}
```

`state` declares a value that changes. `depth()` reads it, and `depth.set` changes it. When it changes, Stratum updates the text of that paragraph and nothing else.

## Create an app

Make a folder in `apps` with these five files. Bun treats every folder there as a package.

`apps/hello/package.json`

```json
{
  "name": "hello",
  "private": true,
  "type": "module",
  "dependencies": { "@stratum/core": "workspace:*" }
}
```

`apps/hello/vite.config.ts`

```ts
import { defineConfig } from "vite";
import { stratumPlugin } from "../../packages/stratum/src/vite/plugin";

export default defineConfig({ plugins: [stratumPlugin()] });
```

`apps/hello/index.html`

```html
<!doctype html>
<div id="root"></div>
<script type="module" src="/main.ts"></script>
```

`apps/hello/main.ts`

```ts
import { mount, Scope } from "@stratum/core";
import App from "./app.smx";

const root = document.getElementById("root");
if (root) mount(root, (scope) => App(scope), new Scope("hello"));
```

`apps/hello/app.smx`

```smx
view {
  h1 "Hello from Stratum"
}
```

Install and start it:

```bash
bun install
cd apps/hello
bunx vite
```

## Colors in your editor

The repository has an extension for [Zed](https://zed.dev). In Zed, run `zed: install dev extension` and choose `packages/zed-stratum`.

There is no extension for other editors yet.
