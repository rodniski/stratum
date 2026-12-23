import { el, type Router, type Scope, type Signal } from "@stratum/core";
import { PLACES } from "../../data/places";
import { type WorkEntry, WORKS, workBySlug } from "../../data/works";
import { renderProse } from "../../ui/primitives/prose";

export function createWorkDetail(
  scope: Scope,
  router: Router,
  work: WorkEntry,
  chapter: Signal<number>,
): HTMLElement {
  const hub = work.partOf ? workBySlug(work.partOf) : undefined;
  const next = WORKS[(WORKS.indexOf(work) + 1) % WORKS.length];

  const backHref = hub ? `/works/${hub.slug}` : "/works";
  const backLabel = hub ? hub.title : "Designs";

  const goNoTransition = (href: string) => (e: Event) => {
    e.preventDefault();
    router.navigate(href, { transition: false });
  };

  const backLink = el(
    scope,
    "a",
    { href: backHref, class: "back-link", "@click": goNoTransition(backHref) },
    el(scope, "span", { "aria-hidden": "true" }, "← "),
    backLabel,
  );

  const facts: HTMLElement[] = [];
  const addFact = (label: string, value: string | HTMLElement) => {
    facts.push(
      el(scope, "dt", { class: "fact-label" }, label),
      el(scope, "dd", { class: "fact-val" }, value),
    );
  };

  if (work.audience) addFact("For", work.audience);
  addFact("Where", PLACES[work.place].name);
  addFact("Year", String(work.year));
  addFact("Role", work.role);
  if (work.stack.length > 0) addFact("Stack", work.stack.join(", "));

  if (work.link) {
    let host = work.link;
    try {
      host = new URL(work.link).host;
    } catch {
      // keep raw URL
    }
    addFact(
      "Code",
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
    );
  }

  const { root: proseHost, headings } = renderProse(scope, work.sections, {
    containerClass: "work-prose",
    headingClass: "work-chapter-h2",
    onInternalLink: (href) => router.navigate(href, { transition: false }),
  });

  const measureChapter = () => {
    const line = window.innerHeight * (window.innerWidth < 1024 ? 0.8 : 0.62);
    let passed = 0;
    for (const h of headings) {
      if (h.getBoundingClientRect().top < line) passed++;
    }
    chapter.set(passed);
  };

  scope.listen(window, "scroll", measureChapter, { passive: true });
  scope.listen(window, "resize", measureChapter, { passive: true });
  const initRaf = requestAnimationFrame(measureChapter);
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
              class: "next-link",
              "@click": goNoTransition(`/works/${next.slug}`),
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
