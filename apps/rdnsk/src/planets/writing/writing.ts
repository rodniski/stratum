import "./writing.css";
import { effect, el, type Router, type Scope } from "@stratum/core";
import { essayBySlug } from "./catalog/essays";
import { isTopic } from "./catalog/topics";
import { createEssayPage } from "./shelf/essay-page";
import { createWritingIndex } from "./shelf/writing-index";

function extractEssaySlug(pathname: string): string | null {
  const m = pathname.match(/^\/writing\/([^/?#]+)/);
  return m?.[1] ? decodeURIComponent(m[1]) : null;
}

export function createWritingPlanet(scope: Scope, router: Router): HTMLElement {
  const veil = el(scope, "div", { class: "writing-veil", "aria-hidden": "true" });
  const contentHost = el(scope, "div", { class: "writing-content-host" });
  const root = el(scope, "div", { class: "writing-shell" }, veil, contentHost);

  let pageScope: Scope | null = null;
  scope.onCleanup(() => pageScope?.dispose());

  effect(scope, () => {
    const pathname = router.path();
    const params = router.query();
    if (!pathname.startsWith("/writing")) return;

    pageScope?.dispose();
    contentHost.replaceChildren();

    const slug = extractEssaySlug(pathname);
    const sub = scope.child(slug ? `essay-${slug}` : "writing-index");
    pageScope = sub;

    const doc = slug ? essayBySlug(slug) : undefined;
    if (doc) {
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
      contentHost.appendChild(createEssayPage(sub, router, doc));
    } else {
      const rawTopic = params.get("topic");
      const activeTopic = isTopic(rawTopic) ? rawTopic : undefined;
      contentHost.appendChild(createWritingIndex(sub, router, activeTopic));
    }
  });

  return root;
}
