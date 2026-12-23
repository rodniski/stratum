---
description: Who owns each listener, frame and buffer, and when it is cleaned up.
---

A `Scope` owns resources. When it is disposed, everything it owns is cleaned up. Every component receives one, already named `scope`.

## Register a resource

```smx live
---
state x = 0
state seconds = 0

scope.listen(window, "pointermove", (e) => x.set(Math.round(e.clientX)));
scope.raf((dt) => seconds.set((s) => s + dt));
---

view {
  div {
    p {{ "Pointer at " + x() }}
    p {{ seconds().toFixed(1) + " s" }}
  }
}
```

There is no cleanup code here, and none is missing. When this component leaves the page, both stop.

| Method | What it owns |
| --- | --- |
| `listen(target, type, fn, options)` | An event listener |
| `raf((dt, now) => ...)` | An animation loop. `dt` is in seconds. It rests while the tab is hidden |
| `abortController()` | An `AbortController`, aborted at the end |
| `own(resource)` | Anything with `dispose`, `destroy`, `abort`, `close` or `disconnect` |
| `own(resource, fn)` | Anything else, cleaned by your function |
| `onCleanup(fn)` | A function to run at the end |
| `child(name)` | Another scope, disposed with this one |

`own` returns the resource, so you can create and register it in one line:

```ts
const observer = scope.own(new ResizeObserver(measure));
const socket = scope.own(new WebSocket(url));
const { signal } = scope.abortController();
fetch("/api/layers", { signal });
```

## Cleanup order

`dispose()` cleans children first, then the scope's own resources, last in first out. If one cleanup fails, the error is logged and the others still run.

```ts
import { Scope } from "@stratum/core";

const demo = new Scope("demo");
demo.onCleanup(() => console.log("first in"));
demo.onCleanup(() => console.log("last in"));

demo.dispose();
// last in
// first in
```

A disposed scope cannot be used again. Trying to register something throws `ScopeDisposedError`, with the name of the scope.

## Build errors

In the logic of a `.smx` file, the compiler refuses resources with no owner:

| You wrote | Result | Use |
| --- | --- | --- |
| `window.addEventListener` or `document.addEventListener` | Error | `scope.listen` |
| `requestAnimationFrame` | Error | `scope.raf` |
| `setInterval` | Warning | `scope.onCleanup` with `clearInterval` |

The check reads your code line by line. It does not follow imports, so a listener added in a `.ts` file is not caught.

To turn errors into warnings, pass `stratumPlugin({ strictContracts: false })` in your Vite config.

## Pause

`scope.setPaused(true)` stops the animation loops of a scope and of its children without disposing them. `scope.onPauseChange(fn)` tells you when that scope is paused or resumed.
