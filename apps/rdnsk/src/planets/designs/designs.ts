import "./designs.css";
import { effect, el, type Router, type Scope, signal } from "@stratum/core";
import { createBenchStage } from "./bench/bench-stage";
import { createDesignsIndex } from "./bench/designs-index";
import { createWorkDetail } from "./bench/work-detail";
import { WORKS, workBySlug } from "./catalog/works";

function extractWorkSlug(pathname: string): string | null {
  const m = pathname.match(/^\/works\/([^/?#]+)/);
  return m?.[1] ? decodeURIComponent(m[1]) : null;
}

export function createDesignsPlanet(scope: Scope, router: Router): HTMLElement {
  const slug = signal<string | null>(extractWorkSlug(router.path.peek()));
  const picked = signal<string>(slug.peek() ?? WORKS[0]?.slug ?? "m4labs");
  const chapter = signal<number>(0);

  router.path.subscribe(scope, (pathname) => {
    if (!pathname.startsWith("/works")) return;
    const nextSlug = extractWorkSlug(pathname);
    slug.set(nextSlug);
    chapter.set(0);
    if (nextSlug) {
      picked.set(nextSlug);
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    }
  });

  const veil = el(scope, "div", { class: "works-veil", "aria-hidden": "true" });
  const benchFrame = createBenchStage(scope, () => slug() ?? picked(), chapter);
  const rightHost = el(scope, "div", { class: "works-right-host" });

  let rightScope: Scope | null = null;
  scope.onCleanup(() => rightScope?.dispose());

  effect(scope, () => {
    const currentSlug = slug();
    rightScope?.dispose();
    rightHost.replaceChildren();

    const sub = scope.child(currentSlug ? `work-${currentSlug}` : "works-index");
    rightScope = sub;

    const work = currentSlug ? workBySlug(currentSlug) : undefined;
    rightHost.appendChild(
      work
        ? createWorkDetail(sub, router, work, chapter)
        : createDesignsIndex(sub, router, picked),
    );
  });

  return el(
    scope,
    "div",
    { class: "works-shell" },
    veil,
    el(scope, "div", { class: "works-layout" }, benchFrame, rightHost),
  );
}
