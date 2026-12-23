---
description: Pass values to a component, put content inside it and mount it from TypeScript.
---

Import a `.smx` file and write its name with a capital letter. A component is a function that runs once and returns DOM nodes.

```smx
---
import Layer from "./layer.smx";
---

view {
  main {
    Layer(name="scope", depth=3)
  }
}
```

## Props

The child reads what it received from `props`. Give it a type at the top:

```smx
---
interface LayerProps {
  name: string;
  depth: number;
}

const { name, depth } = props as unknown as LayerProps;
---

view {
  p {{ depth + ". " + name }}
}
```

The compiler does not check props between files, so a wrong name gives `undefined`.

## Props that change

Components run once, so a plain value stays as it was. To pass something that changes, pass a function. You can do it in two ways:

| Parent writes | Child receives |
| --- | --- |
| `Layer(depth=depth)` | The signal itself |
| `Layer(active={index() === 2})` | A function that runs the expression |
| `Layer(name="scope")` | The text |

In the first two cases, the child calls it:

```smx
---
const { depth, active } = props;
---

view {
  p(data-active={active()}) {{ depth() }}
}
```

In braces, an expression that contains `(` becomes a function. Without one, it is passed as a value.

## Children

Content in braces after a component arrives as `props.children`. Place it with an expression:

```smx
---
import Card from "./card.smx";
state n = 1
---

view {
  Card(title="Depth") {
    p {{ n() + " m" }}
    button(@click=() => n.set((v) => v + 1)) "Drill"
  }
}
```

`card.smx`:

```smx
---
const { title, children } = props;
---

view {
  section.card {
    h2 {{ title }}
    {{ children }}
  }
}
```

The children belong to the parent's scope and are created before the card. Place them once: a DOM node cannot be in two places.

## From TypeScript

A component takes a scope and props, and returns a node or a list of nodes. `mount` puts it on the page:

```ts
import { mount, Scope } from "@stratum/core";
import Layer from "./layer.smx";

const scope = new Scope("app");
mount(document.body, (s) => Layer(s, { name: "view", depth: 1 }), scope);

scope.dispose(); // removes it and cleans up
```

`mount` clears the container first.

You can also build elements without `.smx`. This is what the compiler generates:

```ts
import { el } from "@stratum/core";

const button = el(scope, "button", { class: "drill", "@click": drill }, "Drill");
```

For TypeScript to accept `.smx` imports, declare them once in a `.d.ts` file:

```ts
declare module "*.smx" {
  import type { Scope } from "@stratum/core";
  const component: (scope: Scope, props?: Record<string, unknown>) => Node | Node[];
  export default component;
}
```
