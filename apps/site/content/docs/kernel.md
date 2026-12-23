---
description: Springs that run in Zig, compiled to 16 KB of WebAssembly.
---

The kernel is a small Zig program compiled to WebAssembly. It has 64 springs you can use to move things. It allocates no memory while running.

> The kernel also holds the camera of RDNSK, the first site built on Stratum. That part is specific to that site and is not documented here.

## Load it

`bun run build:kernel` compiles the kernel and writes `stratum-kernel.wasm` to the `public` folder of `apps/rdnsk` and `apps/site`. Copy it to the `public` folder of your app.

```ts
import { ZigKernel } from "@stratum/core";

const kernel = await ZigKernel.load("/stratum-kernel.wasm");
kernel.init(innerWidth, innerHeight);
```

Call `init` before you configure springs, because it resets them.

## Move something

A spring has a value and a target. Set the target, advance the kernel once per frame, then read the value.

```smx
---
import { signal, ZigKernel } from "@stratum/core";

const X = 0;
const box = document.createElement("div");
const kernel = signal<ZigKernel | null>(null);

ZigKernel.load("/stratum-kernel.wasm").then((zig) => {
  zig.init(innerWidth, innerHeight);
  zig.configSpring(X, 180, 12);
  kernel.set(zig);
});

scope.raf((dt) => {
  const zig = kernel.peek();
  if (!zig) return;
  zig.step(dt);
  box.style.transform = `translateX(${zig.getSpringValue(X)}px)`;
});
---

view {
  div {
    {{ box }}
    button(@click=() => kernel.peek()?.setSpringTarget(X, 200)) "Move"
  }
}
```

You can change the target at any time. The spring keeps its speed and heads for the new one.

## Spring methods

| Method | What it does |
| --- | --- |
| `configSpring(id, stiffness, damping)` | Sets how the spring behaves. `id` goes from 0 to 63 |
| `setSpringTarget(id, value)` | Sets where it is going |
| `getSpringValue(id)` | Reads where it is |
| `step(seconds)` | Advances every spring |
| `setReducedMotion(true)` | Makes springs jump to their target |

More stiffness makes it faster. More damping makes it bounce less. The defaults are 160 and 24.

Call `step` once per frame for the whole page, not once per component. Each call advances all the springs.

The kernel does not read the system setting for reduced motion. Pass it yourself:

```ts
const calm = matchMedia("(prefers-reduced-motion: reduce)");
kernel.setReducedMotion(calm.matches);
```

## Change the kernel

The source is in `kernel/src`. `spring.zig` has the spring and `main.zig` has the functions that JavaScript calls. After a change, run:

```bash
bun run test:kernel
bun run build:kernel
```
