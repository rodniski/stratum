import { el, type Scope, type Signal } from "@stratum/core";

export function AnvilPlate(
  scope: Scope,
  chapter: Signal<number>,
): HTMLElement {
  return el(
    scope,
    "div",
    { class: "work-anvil" },
    el(scope, "img", {
      src: "/works/anvil/plate.jpg",
      alt: "Anvil's first plate: an engraving of an anvil in white lines on blueprint paper",
      width: 1088,
      height: 1312,
      class: "work-anvil-img",
      style: {
        transform: () => `scale(${chapter() === 1 ? 1.9 : 1})`,
      },
    }),
  );
}
