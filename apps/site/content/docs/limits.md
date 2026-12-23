---
description: What Stratum 0.1 does not do yet, so you can decide before you start.
---

Stratum runs two sites today: this one and a portfolio called RDNSK. These are the limits we know about.

## Not there yet

- **npm package.** You work inside a clone of the repository.
- **Server rendering.** Components need a DOM. These docs are rendered to HTML at build time with a simulated one, by a script in `apps/site`. The framework has no feature for it.
- **`if` in the view.** Use an [expression or a loop](/stratum/docs/smx/#showing-something-conditionally).
- **SVG elements in the view.** Elements are created as HTML, so `svg` and `path` do not draw. Create them in the logic, with `innerHTML` or `createElementNS`, and place the node.
- **Hot reload of components.** Saving a `.smx` file reloads the page.
- **Type checking in `.smx` files.** Vite removes the types without checking them. Put logic you want checked in a `.ts` file.
- **Editor support outside Zed.**

## Rules that can surprise you

- `state`, `derived` and `ensure` must fit on one line. For more, call a function you declare above it.
- A line that starts with one of those words is rewritten even inside a multi-line string.
- Scoped styles split selectors at commas, so `:is(a, b)` does not work. Write the selectors separately.
- A changed object in a loop gets a new row. If the row has a text field, it loses focus.

## The GPU layer

`packages/stratum/src/gpu` draws Gaussian splats and particles in WebGPU. It was written for the scene in RDNSK, with its images, camera and shaders. There is no general API yet, so it is not documented.

`NeuralField`, the small network used in the particle demo on the [home page](/stratum/#gpu), is exported from `@stratum/core` and works on its own.

## Stability

The version is 0.1, so anything can change. A form that is going away gives a build warning first, with the line and the replacement. One pair of braces around an expression is the first case.

Found something else? [Open an issue](https://github.com/rodniski/stratum/issues).
