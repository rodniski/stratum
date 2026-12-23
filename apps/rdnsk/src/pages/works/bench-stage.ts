import { effect, el, type Scope, type Signal } from "@stratum/core";
import { WORKS, workBySlug } from "../../data/works";
import { createPaintReveal } from "../../ui/primitives/paint-reveal";
import { WORK_DEMOS } from "./demos/registry";

const LEAVE_MS = 320;

export function createBenchStage(
  scope: Scope,
  activeSlug: () => string,
  chapter: Signal<number>,
): HTMLElement {
  const slot = el(scope, "div", { class: "bench-slot" });
  const frame = el(scope, "div", { class: "bench-frame" }, slot);

  let mountedSlug: string | null = null;
  let exhibitScope: Scope | null = null;
  let exhibitNode: HTMLElement | null = null;
  const leaveTimers = new Set<number>();

  scope.onCleanup(() => {
    for (const id of leaveTimers) window.clearTimeout(id);
    leaveTimers.clear();
    exhibitScope?.dispose();
  });

  effect(scope, () => {
    const work = workBySlug(activeSlug()) ?? WORKS[0];
    if (!work || work.slug === mountedSlug) return;

    const prevNode = exhibitNode;
    const prevScope = exhibitScope;
    if (prevNode && prevScope) {
      prevNode.setAttribute("inert", "");
      prevNode.classList.add("is-leaving");
      const timer = window.setTimeout(() => {
        leaveTimers.delete(timer);
        prevScope.dispose();
        prevNode.remove();
      }, LEAVE_MS);
      leaveTimers.add(timer);
    }

    const childScope = scope.child(`demo-${work.slug}`);
    const demo = WORK_DEMOS[work.object](childScope, chapter);
    const revealed = createPaintReveal(childScope, demo);
    const wrapper = el(childScope, "div", { class: "bench-lifted" }, revealed);
    slot.appendChild(wrapper);

    mountedSlug = work.slug;
    exhibitScope = childScope;
    exhibitNode = wrapper;
  });

  return frame;
}
