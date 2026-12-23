import { effect, el, type Scope, type Signal } from "@stratum/core";
import type { LabControl } from "./types";

/** The panel sliders. The list arrives after boot, and the .smx has no loop, so it is built here. */
export function LabControls(scope: Scope, controls: Signal<readonly LabControl[]>): HTMLElement {
  const box = el(scope, "div", { class: "lab-controls" });
  let rows: Scope | null = null;
  effect(scope, () => {
    const list = controls();
    rows?.dispose();
    const child = scope.child("controls");
    rows = child;
    box.replaceChildren(
      ...list.map((c) =>
        el(
          child,
          "label",
          { class: "slider-row" },
          el(child, "span", null, () => `${c.label}: ${c.format(c.value())}`),
          el(child, "input", {
            type: "range",
            min: String(c.min),
            max: String(c.max),
            step: String(c.step),
            value: () => c.value(),
            "@input": (e: Event) => c.value.set(Number((e.target as HTMLInputElement).value)),
          }),
        ),
      ),
    );
  });
  return box;
}
