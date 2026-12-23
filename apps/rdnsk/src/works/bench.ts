import { effect, el, type Router, type Scope, signal } from "@stratum/core";
import { type WorkEntry, WORKS, workBySlug } from "../content/works";
import { WORK_OBJECTS } from "./objects";
import { createPaintReveal } from "./paint-reveal";
import { PLACE_IDS, PLACES } from "./places";

/**
 * Opus's "Bench" architecture ported to pure Stratum (zero React) with
 * Stratum's signature line-by-line & brush-stroke reveal (`createPaintReveal`).
 *
 * - Mounted once for all `/works` and `/works/<slug>` routes so the floating
 *   live object on the left NEVER unmounts when entering a work's case study.
 * - Hovering/focusing a work (or any product part under a hub) paints its
 *   real interactive object into the left atelier space stroke by stroke.
 * - Scrolling through `<h2>` headings on `/works/<slug>` drives `chapter` in
 *   real time so the live object responds to each section of the story.
 */

const LEAVE_MS = 320;

export function createWorksShell(scope: Scope, router: Router): HTMLElement {
  const slug = signal<string | null>(extractSlug(router.path.peek()));
  const picked = signal<string>(slug.peek() ?? WORKS[0]?.slug ?? "m4labs");
  const chapter = signal<number>(0);

  router.path.subscribe(scope, (pathname) => {
    if (!pathname.startsWith("/works")) return;
    const nextSlug = extractSlug(pathname);
    slug.set(nextSlug);
    chapter.set(0);
    if (nextSlug) {
      picked.set(nextSlug);
      window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
    }
  });

  // Half-light gradient veil: dims the right reading column while leaving the painted hall glowing behind the object
  const veil = el(scope, "div", { class: "works-veil", "aria-hidden": "true" });

  // Left persistent Bench stage (container-type: size so all 11 objects match Castalia's cqw/cqh sizing)
  const benchSlot = el(scope, "div", { class: "bench-slot" });
  const benchFrame = el(scope, "div", { class: "bench-frame" }, benchSlot);

  let activeWorkSlug: string | null = null;
  let activeObjScope: Scope | null = null;
  let activeObjNode: HTMLElement | null = null;
  const leaveTimers = new Set<number>();

  scope.onCleanup(() => {
    for (const id of leaveTimers) window.clearTimeout(id);
    leaveTimers.clear();
    activeObjScope?.dispose();
  });

  // Whenever the displayed work changes, dissolve the previous object and paint the new one stroke-by-stroke!
  effect(scope, () => {
    const targetSlug = slug() ?? picked();
    const work = workBySlug(targetSlug) ?? WORKS[0];
    if (!work || work.slug === activeWorkSlug) return;

    const prevNode = activeObjNode;
    const prevScope = activeObjScope;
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

    const childScope = scope.child(`work-obj-${work.slug}`);
    const factory = WORK_OBJECTS[work.object];
    const objEl = factory(childScope, chapter);
    const revealed = createPaintReveal(childScope, objEl);

    const wrapper = el(
      childScope,
      "div",
      { class: "bench-lifted" },
      revealed,
    );
    benchSlot.appendChild(wrapper);

    activeWorkSlug = work.slug;
    activeObjScope = childScope;
    activeObjNode = wrapper;
  });

  // Right column container: switches cleanly between `/works` index and `/works/<slug>` case study
  const rightHost = el(scope, "div", { class: "works-right-host" });
  let rightScope: Scope | null = null;

  scope.onCleanup(() => rightScope?.dispose());

  effect(scope, () => {
    const currentSlug = slug();
    rightScope?.dispose();
    rightHost.replaceChildren();

    const sub = scope.child(currentSlug ? `work-page-${currentSlug}` : "works-index");
    rightScope = sub;

    if (!currentSlug) {
      rightHost.appendChild(renderWorksIndex(sub, router, picked));
    } else {
      const work = workBySlug(currentSlug);
      if (work) {
        rightHost.appendChild(renderWorkPage(sub, router, work, chapter));
      } else {
        rightHost.appendChild(renderWorksIndex(sub, router, picked));
      }
    }
  });

  return el(
    scope,
    "div",
    { class: "works-shell" },
    veil,
    el(scope, "div", { class: "works-layout" }, benchFrame, rightHost),
  );
}

function extractSlug(pathname: string): string | null {
  const m = pathname.match(/^\/works\/([^/?#]+)/);
  return m?.[1] ? decodeURIComponent(m[1]) : null;
}

function renderWorksIndex(
  scope: Scope,
  router: Router,
  picked: ReturnType<typeof signal<string>>,
): HTMLElement {
  const titleBlock = el(
    scope,
    "div",
    { class: "works-corner-title" },
    el(scope, "p", { class: "scene-numeral" }, "I"),
    el(scope, "h1", { class: "scene-heading" }, "Designs"),
  );

  const groups = PLACE_IDS.map((placeId) => {
    const place = PLACES[placeId];
    const items = WORKS.filter((w) => w.place === placeId && !w.partOf);
    if (items.length === 0) return null;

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
      el(
        scope,
        "ul",
        { class: "works-list" },
        ...items.map((work) => {
          const onEnter = (e: Event) => {
            if ((e as PointerEvent).pointerType === "mouse") {
              picked.set(work.slug);
            }
          };
          const onFocus = () => picked.set(work.slug);
          const onClick = (e: Event) => {
            e.preventDefault();
            router.navigate(`/works/${work.slug}`, { transition: false });
          };

          const parts = WORKS.filter((w) => w.partOf === work.slug);
          const partsList =
            parts.length > 0
              ? el(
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
                          "@pointerenter": (e: Event) => {
                            if ((e as PointerEvent).pointerType === "mouse") {
                              picked.set(part.slug);
                            }
                          },
                          "@focus": () => picked.set(part.slug),
                          "@click": (e: Event) => {
                            e.preventDefault();
                            router.navigate(`/works/${part.slug}`, {
                              transition: false,
                            });
                          },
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
                )
              : null;

          return el(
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
                "@pointerenter": onEnter,
                "@focus": onFocus,
                "@click": onClick,
              },
              el(scope, "span", { class: "works-item-title" }, work.title),
              el(scope, "span", { class: "works-item-line" }, work.line),
            ),
            partsList,
          );
        }),
      ),
    );
  });

  const listCol = el(scope, "div", { class: "works-list-col ink-enter" }, ...groups);
  return el(scope, "main", { class: "works-index-main" }, titleBlock, listCol);
}

function renderWorkPage(
  scope: Scope,
  router: Router,
  work: WorkEntry,
  chapter: ReturnType<typeof signal<number>>,
): HTMLElement {
  const hub = work.partOf ? workBySlug(work.partOf) : undefined;
  const idx = WORKS.indexOf(work);
  const next = WORKS[(idx + 1) % WORKS.length];

  const backHref = hub ? `/works/${hub.slug}` : "/works";
  const backLabel = hub ? hub.title : "Designs";

  const backLink = el(
    scope,
    "a",
    {
      href: backHref,
      class: "work-back-link",
      "@click": (e: Event) => {
        e.preventDefault();
        router.navigate(backHref, { transition: false });
      },
    },
    el(scope, "span", { "aria-hidden": "true" }, "← "),
    backLabel,
  );

  const facts: HTMLElement[] = [];

  if (work.audience) {
    facts.push(
      el(scope, "dt", { class: "fact-label" }, "For"),
      el(scope, "dd", { class: "fact-val" }, work.audience),
    );
  }

  facts.push(
    el(scope, "dt", { class: "fact-label" }, "Where"),
    el(scope, "dd", { class: "fact-val" }, PLACES[work.place].name),
    el(scope, "dt", { class: "fact-label" }, "Year"),
    el(scope, "dd", { class: "fact-val" }, String(work.year)),
    el(scope, "dt", { class: "fact-label" }, "Role"),
    el(scope, "dd", { class: "fact-val" }, work.role),
  );

  if (work.stack.length > 0) {
    facts.push(
      el(scope, "dt", { class: "fact-label" }, "Stack"),
      el(scope, "dd", { class: "fact-val" }, work.stack.join(", ")),
    );
  }

  if (work.link) {
    let host = work.link;
    try {
      host = new URL(work.link).host;
    } catch {
      // keep raw link
    }
    facts.push(
      el(scope, "dt", { class: "fact-label" }, "Code"),
      el(
        scope,
        "dd",
        { class: "fact-val" },
        el(
          scope,
          "a",
          {
            href: work.link,
            target: "_blank",
            rel: "noreferrer",
            class: "fact-ext-link",
          },
          host,
        ),
      ),
    );
  }

  const proseHost = el(scope, "div", { class: "work-prose" });
  const headingNodes: HTMLElement[] = [];

  // Keep PaintReveal smooth when clicking internal `/works/...` links inside hub prose
  scope.listen(proseHost, "click", (ev) => {
    const e = ev as MouseEvent;
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) {
      return;
    }
    const anchor = (e.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (href?.startsWith("/works/")) {
      e.preventDefault();
      router.navigate(href, { transition: false });
    }
  });

  for (const section of work.sections) {
    if (section.heading) {
      const h2 = el(scope, "h2", { class: "work-chapter-h2" }, section.heading);
      headingNodes.push(h2);
      proseHost.appendChild(h2);
    }
    for (const block of section.blocks) {
      if (block.kind === "p") {
        const p = document.createElement("p");
        p.className = "work-prose-p";
        p.innerHTML = block.html;
        proseHost.appendChild(p);
      } else if (block.kind === "ul") {
        const ul = el(
          scope,
          "ul",
          { class: "work-prose-ul" },
          ...block.items.map((item) => {
            const li = document.createElement("li");
            li.innerHTML = item;
            return li;
          }),
        );
        proseHost.appendChild(ul);
      }
    }
  }

  // Track active reading chapter via scroll + resize (owned by this page scope!)
  const measure = () => {
    const line = window.innerHeight * (window.innerWidth < 1024 ? 0.8 : 0.62);
    let passed = 0;
    for (const h of headingNodes) {
      if (h.getBoundingClientRect().top < line) passed++;
    }
    chapter.set(passed);
  };
  scope.listen(window, "scroll", measure, { passive: true });
  scope.listen(window, "resize", measure, { passive: true });
  const initRaf = requestAnimationFrame(measure);
  scope.onCleanup(() => cancelAnimationFrame(initRaf));

  const footer =
    next && next !== work
      ? el(
          scope,
          "footer",
          { class: "work-next-foot" },
          el(
            scope,
            "a",
            {
              href: `/works/${next.slug}`,
              class: "work-next-link",
              "@click": (e: Event) => {
                e.preventDefault();
                router.navigate(`/works/${next.slug}`, { transition: false });
              },
            },
            next.title,
            el(scope, "span", { "aria-hidden": "true" }, " →"),
          ),
        )
      : null;

  return el(
    scope,
    "main",
    { class: "work-page-main ink-enter" },
    backLink,
    el(scope, "h1", { class: "work-page-title" }, work.title),
    el(scope, "p", { class: "work-page-line" }, work.line),
    el(scope, "dl", { class: "work-facts" }, ...facts),
    proseHost,
    footer,
  );
}
