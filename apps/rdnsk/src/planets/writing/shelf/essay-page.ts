import { el, type Router, type Scope, signal } from "@stratum/core";
import { formatEditorialDay } from "../../../base/dates";
import { createPaintReveal } from "../../../base/paint-reveal";
import { renderProse } from "../../../base/prose";
import { ESSAYS, type EssayEntry } from "../catalog/essays";
import { TOPIC_LABEL } from "../catalog/topics";
import { DatabasesDemo } from "../demos/databases";

export function createEssayPage(
  scope: Scope,
  router: Router,
  doc: EssayEntry,
): HTMLElement {
  const older = ESSAYS[ESSAYS.indexOf(doc) + 1];
  const chapter = signal<number>(0);

  const backLink = el(
    scope,
    "a",
    {
      href: "/writing",
      class: "back-link",
      "@click": (e: Event) => {
        e.preventDefault();
        router.navigate("/writing", { transition: false });
      },
    },
    el(scope, "span", { "aria-hidden": "true" }, "← "),
    "Writing",
  );

  const demoBlock =
    doc.demo === "databases"
      ? el(
          scope,
          "div",
          { class: "writing-demo-wrap" },
          createPaintReveal(scope, DatabasesDemo(scope, chapter)),
        )
      : null;

  const { root: proseHost } = renderProse(scope, doc.sections, {
    containerClass: "writing-prose",
    headingClass: "writing-h2",
    onInternalLink: (href) => router.navigate(href, { transition: false }),
  });

  const footer = older
    ? el(
        scope,
        "footer",
        { class: "writing-next-foot" },
        el(
          scope,
          "a",
          {
            href: `/writing/${older.slug}`,
            class: "next-link",
            "@click": (e: Event) => {
              e.preventDefault();
              router.navigate(`/writing/${older.slug}`, { transition: false });
            },
          },
          older.title,
          el(scope, "span", { "aria-hidden": "true" }, " →"),
        ),
      )
    : null;

  return el(
    scope,
    "main",
    { class: "writing-article-main ink-enter" },
    backLink,
    el(
      scope,
      "article",
      { class: "writing-article" },
      el(
        scope,
        "header",
        { class: "writing-article-head" },
        el(
          scope,
          "p",
          { class: "writing-article-meta" },
          el(scope, "span", null, TOPIC_LABEL[doc.topic]),
          el(
            scope,
            "time",
            { class: "writing-row-date", dateTime: doc.date },
            formatEditorialDay(doc.date),
          ),
        ),
        el(scope, "h1", { class: "writing-article-title" }, doc.title),
        el(scope, "p", { class: "writing-article-summary" }, doc.summary),
      ),
      demoBlock,
      proseHost,
    ),
    footer,
  );
}
