---
description: The current path as a signal, links without a page load, and view transitions.
---

The router gives you the current path as a signal. You decide what to show for each one.

```smx
---
import { createRouter } from "@stratum/core";
import Home from "./home.smx";
import Works from "./works.smx";

const router = createRouter(scope);
router.interceptLinks();
---

view {
  div {
    nav {
      a(href="/") "Home"
      a(href="/works") "Works"
    }
    for page in router.path().startsWith("/works") ? ["works"] : ["home"] {
      main {
        for home in page === "home" ? [true] : [] {
          Home()
        }
        for works in page === "works" ? [true] : [] {
          Works()
        }
      }
    }
  }
}
```

The loop is what disposes the old page: when the list changes, the page that left is cleaned up with its scope.

## Read the address

| Signal | Value at `/works?kind=web` |
| --- | --- |
| `router.path()` | `"/works"` |
| `router.query()` | A `URLSearchParams`, so `router.query().get("kind")` is `"web"` |

Both follow the browser's back and forward buttons.

## Links

`router.interceptLinks()` turns clicks on links of your own site into navigation without a page load. It leaves alone links that:

- go to another site;
- have `target`, `download` or start with `#` or `mailto:`;
- are opened with a modifier key, such as Ctrl or ⌘.

Pass an element to limit it to that part of the page: `router.interceptLinks(menu)`.

## Navigate from code

```ts
router.navigate("/works");
router.navigate("/works?kind=web", { replace: true });
router.navigate("/works", { transition: false });
```

`replace` changes the current history entry instead of adding one.

By default, navigation runs inside a [view transition](https://developer.mozilla.org/docs/Web/API/View_Transition_API), so the old and new pages cross-fade. It is skipped if the browser does not support it, if the person prefers reduced motion, or if you pass `transition: false`.

## What it does not do

- There are no route patterns such as `/works/:id`. Split `router.path()` yourself.
- There is no base path. On a site served from a subfolder, the folder is part of `router.path()`.
- Navigating to the path you are already on does nothing, even if the `#hash` is different.
- Your server must return `index.html` for every path.
