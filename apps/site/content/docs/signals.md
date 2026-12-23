---
description: Values that change, values computed from them, and conditions that must stay true.
---

A signal is a value that knows who reads it. When it changes, only its readers run again. The component does not.

## state

`state` declares a signal. Call it to read, and use `set` to change it.

```smx live
---
state count = 0
---

view {
  div {
    p {{ count() }}
    button(@click=() => count.set(count.peek() + 1)) "Add one"
    button(@click=() => count.set(0)) "Reset"
  }
}
```

| Call | What it does |
| --- | --- |
| `count()` | Reads the value and subscribes the reader |
| `count.peek()` | Reads without subscribing |
| `count.set(5)` | Changes the value |
| `count.set((n) => n + 1)` | Changes it based on the current value |

Setting the same value does nothing. The comparison is `Object.is`, so changing an array or object in place is not noticed. Set a new one:

```ts
items.set((list) => [...list, item]);
```

To add a type, write it after the name: `state name: string | null = null`.

## derived

`derived` computes a value from signals and updates when they change. You read it like a signal, but it has no `set`.

```smx live
---
state width = 4
derived area = width() * width()
---

view {
  div {
    p {{ width() + " × " + width() + " = " + area() }}
    button(@click=() => width.set((w) => w + 1)) "Wider"
  }
}
```

## ensure

`ensure` states a condition that must stay true. Stratum checks it at the start and each time a signal in it changes. If it fails, it throws an error that quotes the condition.

```smx live
---
state stock = 2
ensure stock() >= 0
state error = ""

const sell = () => {
  try {
    stock.set((n) => n - 1);
  } catch (e) {
    error.set(e.message);
  }
};
---

view {
  div {
    p {{ stock() + " left" }}
    button(@click=sell) "Sell"
    p {{ error() }}
  }
}
```

The value has already changed when the error is thrown. `ensure` finds mistakes in your code; it does not undo them or validate user input.

## effect

`effect` runs a function now, and again when a signal it read changes. It takes the scope that owns it.

```smx
---
import { effect } from "@stratum/core";

state title = "Stratum"
effect(scope, () => {
  document.title = title();
});
---
```

You rarely need it for the page itself, because expressions in the view already update. Use it for things outside the view, such as the title or storage.

## batch and untrack

Each `set` updates its readers right away. `batch` waits until the end, so a reader of several signals runs once:

```ts
import { batch } from "@stratum/core";

batch(() => {
  x.set(10);
  y.set(20);
});
```

`untrack` reads signals inside an effect without subscribing to them:

```ts
import { effect, untrack } from "@stratum/core";

effect(scope, () => {
  save(draft(), untrack(() => settings()));
});
```

## Outside a component

`state` and `derived` only exist in `.smx` files. In a `.ts` file, use the functions they compile to:

```ts
import { computed, signal } from "@stratum/core";

const count = signal(0);
const double = computed(scope, () => count() * 2);
```

`computed` and `effect` need a scope, because they must stop at some point. `signal` does not.
