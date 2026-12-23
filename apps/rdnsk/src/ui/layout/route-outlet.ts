import { effect, type Router, type Scope } from "@stratum/core";
import { type RouteSection, sectionForPath } from "../../engine/stops";

export type PageFactory = (scope: Scope, router: Router) => HTMLElement | null;

export function createRouteOutlet(
  scope: Scope,
  router: Router,
  routes: Record<RouteSection, PageFactory>,
): HTMLElement {
  const host = document.createElement("div");
  host.className = "route-outlet";

  let activeSection: RouteSection | null = null;
  let activeScope: Scope | null = null;

  scope.onCleanup(() => {
    activeScope?.dispose();
    activeScope = null;
  });

  effect(scope, () => {
    const nextSection = sectionForPath(router.path());
    if (nextSection === activeSection) return;

    activeScope?.dispose();
    activeScope = null;
    host.replaceChildren();
    activeSection = nextSection;

    if (!nextSection) return;

    const childScope = scope.child(`route-${nextSection}`);
    const node = routes[nextSection](childScope, router);
    if (node) {
      host.appendChild(node);
      activeScope = childScope;
    } else {
      childScope.dispose();
    }
  });

  return host;
}
