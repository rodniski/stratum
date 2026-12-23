import { effect, type Router, type Scope } from "@stratum/core";
import { type PlanetId, planetForPath } from "./stops";

export type PlanetFactory = (scope: Scope, router: Router) => HTMLElement | null;

export function createPlanetOutlet(
  scope: Scope,
  router: Router,
  planets: Record<PlanetId, PlanetFactory>,
): HTMLElement {
  const host = document.createElement("div");
  host.className = "planet-outlet";

  let activePlanet: PlanetId | null = null;
  let activeScope: Scope | null = null;

  scope.onCleanup(() => {
    activeScope?.dispose();
    activeScope = null;
  });

  effect(scope, () => {
    const nextPlanet = planetForPath(router.path());
    if (nextPlanet === activePlanet) return;

    activeScope?.dispose();
    activeScope = null;
    host.replaceChildren();
    activePlanet = nextPlanet;

    if (!nextPlanet) return;

    const childScope = scope.child(`planet-${nextPlanet}`);
    const node = planets[nextPlanet](childScope, router);
    if (node) {
      host.appendChild(node);
      activeScope = childScope;
    } else {
      childScope.dispose();
    }
  });

  return host;
}
