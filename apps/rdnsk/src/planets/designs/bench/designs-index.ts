import { el, type Router, type Scope, type Signal } from "@stratum/core";
import { PLACE_IDS, PLACES } from "../catalog/places";
import { type WorkEntry, WORKS } from "../catalog/works";

export function createDesignsIndex(
  scope: Scope,
  router: Router,
  picked: Signal<string>,
): HTMLElement {
  const titleBlock = el(
    scope,
    "div",
    { class: "works-corner-title" },
    el(scope, "p", { class: "scene-numeral" }, "I"),
    el(scope, "h1", { class: "scene-heading" }, "Designs"),
  );

  const openWork = (slug: string) => (e: Event) => {
    e.preventDefault();
    router.navigate(`/works/${slug}`, { transition: false });
  };

  const previewOnHover = (slug: string) => (e: Event) => {
    if ((e as PointerEvent).pointerType === "mouse") {
      picked.set(slug);
    }
  };

  const renderHubParts = (hubSlug: string): HTMLElement | null => {
    const parts = WORKS.filter((w) => w.partOf === hubSlug);
    if (parts.length === 0) return null;

    return el(
      scope,
      "ul",
      { class: "works-parts-list" },
      ...parts.map((part) =>
        el(
          scope,
          "li",
          null,
          el(
            scope,
            "a",
            {
              href: `/works/${part.slug}`,
              class: "works-part-link",
              "data-active": () => (picked() === part.slug ? "" : false),
              "@pointerenter": previewOnHover(part.slug),
              "@focus": () => picked.set(part.slug),
              "@click": openWork(part.slug),
            },
            el(scope, "span", { class: "works-part-title" }, part.title),
            part.audience
              ? el(
                  scope,
                  "span",
                  { class: "works-part-audience" },
                  `for ${part.audience}`,
                )
              : null,
          ),
        ),
      ),
    );
  };

  const renderWorkItem = (work: WorkEntry): HTMLElement =>
    el(
      scope,
      "li",
      null,
      el(
        scope,
        "a",
        {
          href: `/works/${work.slug}`,
          class: "works-item-link",
          "data-active": () => (picked() === work.slug ? "" : false),
          "@pointerenter": previewOnHover(work.slug),
          "@focus": () => picked.set(work.slug),
          "@click": openWork(work.slug),
        },
        el(scope, "span", { class: "works-item-title" }, work.title),
        el(scope, "span", { class: "works-item-line" }, work.line),
      ),
      renderHubParts(work.slug),
    );

  const groups = PLACE_IDS.map((placeId) => {
    const place = PLACES[placeId];
    const topLevel = WORKS.filter((w) => w.place === placeId && !w.partOf);
    if (topLevel.length === 0) return null;

    return el(
      scope,
      "section",
      { class: "works-place-group", "aria-label": place.name },
      el(
        scope,
        "div",
        { class: "works-place-head" },
        el(scope, "h2", { class: "works-place-name" }, place.name),
        el(scope, "p", { class: "works-place-note" }, place.note),
      ),
      el(scope, "ul", { class: "works-list" }, ...topLevel.map(renderWorkItem)),
    );
  });

  const listCol = el(scope, "div", { class: "works-list-col ink-enter" }, ...groups);
  return el(scope, "main", { class: "works-index-main" }, titleBlock, listCol);
}
