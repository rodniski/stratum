---
description: The three parts of a component file, and every rule of the view syntax.
---

A `.smx` file has up to three parts, in this order: logic, `view` and `style`. Only `view` is needed to show something.

```smx
---
state open = false
---

view {
  p.note "Hello"
}

style {
  .note { color: tomato; }
}
```

## Logic

The part between the `---` lines is TypeScript. It runs once, when the component is created. Two names are already there:

- `scope` owns whatever the component starts. See [Scope](/stratum/docs/scope/).
- `props` holds what the parent passed. See [Components](/stratum/docs/components/).

Three extra words work at the start of a line: `state`, `derived` and `ensure`. See [Signals](/stratum/docs/signals/). Each one has to fit on a single line.

## Elements

Write the tag, then `#id` and `.class` with no spaces. Without a tag, you get a `div`.

```smx
view {
  h1.title "A title"
  section#intro.wide.dark "A section"
  .card "A div with a class"
}
```

Text goes in double or single quotes. To put elements inside another, use one pair of braces:

```smx
view {
  ul {
    li "First"
    li "Second"
  }
}
```

## Expressions

Two pairs of braces hold a JavaScript expression. It can be text, a number, a DOM node or a list of nodes. `null`, `undefined`, `true` and `false` show nothing.

```smx live
---
state metres = 12
---

view {
  div {
    p {{ metres() + " m" }}
    p {{ metres() > 20 ? "basalt" : "sediment" }}
    button(@click=() => metres.set((m) => m + 10)) "Drill"
  }
}
```

An expression that reads a signal runs again when that signal changes.

> Version 0.1 also accepts one pair of braces around an expression, as in `p { metres() }`. The build warns you, because that form will be removed.

## Attributes

Attributes go in parentheses, separated by commas.

```smx
view {
  input(type="text", disabled={saving()}, @input=onType)
}
```

| You write | What it does |
| --- | --- |
| `type="text"` | Sets fixed text |
| `disabled={saving()}` | Runs the expression, and again when a signal in it changes |
| `hidden` | Sets the attribute with no value |
| `@click=save` | Listens to an event. `on:click=save` is the same |
| `ref=setNode` | Calls the function with the DOM element |

An expression that gives `false`, `null` or `undefined` removes the attribute. `true` sets it with no value.

`class={...}` adds to the classes in the selector, so `p.note(class={kind()})` keeps `note`.

If an element has attributes, its content must start on the same line as the closing parenthesis. On the next line, it is a separate node.

## Loops

`for` repeats its content for each item. The second name is optional and is a function that gives the position.

```smx live
---
state layers = ["view", "signals", "scope"]

const add = () => layers.set((l) => [...l, "layer " + (l.length + 1)]);
const flip = () => layers.set((l) => [...l].reverse());
---

view {
  div {
    button(@click=add) "Add"
    button(@click=flip) "Reverse"
    ul {
      for layer, i in layers() {
        li {{ i() + 1 + ". " + layer }}
      }
    }
  }
}
```

Stratum matches rows by the item itself, with `Object.is`. An item that stays keeps its elements, even when it moves. An item that leaves has its scope disposed.

So to update an object in a list, replace it with a new one. Its row is then built again.

## Showing something conditionally

There is no `if` yet. For text, use an expression. For elements and components, loop over a list with one item or none:

```smx live
---
state open = false
---

view {
  div {
    button(@click=() => open.set((o) => !o)) "Toggle"
    for shown in open() ? [true] : [] {
      p "This paragraph is created and removed."
    }
  }
}
```

The content has its own scope, so its listeners go away with it.

## Style

Rules in `style` apply only to elements written in that file's `view`. They do not reach child components, or elements you create in the logic.

```smx live
view {
  p.stone "Only this paragraph is styled."
}

style {
  .stone { color: #f2c4cb; font-weight: 700; }
}
```

Use `:root` for rules that must stay global, such as variables. Media queries and keyframes work as usual.

## Comments

Use `//` in the logic and in the view. Use `/* */` in the style.
