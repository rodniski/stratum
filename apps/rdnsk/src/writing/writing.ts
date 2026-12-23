import "../works/works.css";
import { effect, el, type Router, type Scope, signal } from "@stratum/core";
import {
  type EssayEntry,
  isTopic,
  TOPIC_LABEL,
  TOPICS,
  type Topic,
  WRITING,
  writingBySlug,
  writingIn,
} from "../content/writing";
import { DatabasesDemo } from "../works/databases";
import { createPaintReveal } from "../works/paint-reveal";

/**
 * II · Writing — Pure-Stratum editorial shelf & essay reader.
 * Supports `?topic=` filtering and embeds interactive demonstrations (like
 * the 32 → 4 → 0 Databases diagram) directly inside the essay.
 */
export function createWritingShell(scope: Scope, router: Router): HTMLElement {
  const host = el(scope, "div", { class: "writing-shell" });
  const veil = el(scope, "div", { class: "writing-veil", "aria-hidden": "true" });
  const contentHost = el(scope, "div", { class: "writing-content-host" });

  host.append(veil, contentHost);

  let pageScope: Scope | null = null;
  scope.onCleanup(() => pageScope?.dispose());

  effect(scope, () => {
    const pathname = router.path();
    const params = router.query();
    if (!pathname.startsWith("/writing")) return;

    pageScope?.dispose();
    contentHost.replaceChildren();

    const slug = extractSlug(pathname);
    const sub = scope.child(slug ? `essay-${slug}` : "writing-index");
    pageScope = sub;

    if (!slug) {
      const rawTopic = params.get("topic");
      const activeTopic = isTopic(rawTopic) ? rawTopic : undefined;
      contentHost.appendChild(renderWritingIndex(sub, router, activeTopic));
    } else {
      const doc = writingBySlug(slug);
      if (doc) {
        window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
        contentHost.appendChild(renderEssayPage(sub, router, doc));
      } else {
        contentHost.appendChild(renderWritingIndex(sub, router, undefined));
      }
    }
  });

  return host;
}

function extractSlug(pathname: string): string | null {
  const m = pathname.match(/^\/writing\/([^/?#]+)/);
  return m?.[1] ? decodeURIComponent(m[1]) : null;
}

function formatDay(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return iso;
  const date = new Date(Date.UTC(y, m - 1, d));
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function renderWritingIndex(
  scope: Scope,
  router: Router,
  activeTopic: Topic | undefined,
): HTMLElement {
  const docs = writingIn(activeTopic);

  const navTopic = (topic?: Topic) => (e: Event) => {
    e.preventDefault();
    router.navigate(topic ? `/writing?topic=${topic}` : "/writing", {
      transition: false,
    });
  };

  const topicsNav = el(
    scope,
    "nav",
    { class: "writing-topics", "aria-label": "Topics" },
    el(
      scope,
      "a",
      {
        href: "/writing",
        class: "writing-topic-link",
        "data-active": activeTopic === undefined ? "" : false,
        "aria-current": activeTopic === undefined ? "page" : undefined,
        "@click": navTopic(undefined),
      },
      "All",
    ),
    ...TOPICS.map((t) =>
      el(
        scope,
        "a",
        {
          href: `/writing?topic=${t}`,
          class: "writing-topic-link",
          "data-active": activeTopic === t ? "" : false,
          "aria-current": activeTopic === t ? "page" : undefined,
          "@click": navTopic(t),
        },
        TOPIC_LABEL[t],
      ),
    ),
  );

  const rows =
    docs.length > 0
      ? el(
          scope,
          "ol",
          { class: "writing-list" },
          ...docs.map((doc) =>
            el(
              scope,
              "li",
              { class: "writing-row" },
              el(
                scope,
                "time",
                { class: "writing-row-date", dateTime: doc.date },
                formatDay(doc.date),
              ),
              el(
                scope,
                "div",
                { class: "writing-row-body" },
                el(
                  scope,
                  "h2",
                  { class: "writing-row-title" },
                  el(
                    scope,
                    "a",
                    {
                      href: `/writing/${doc.slug}`,
                      class: "writing-row-link",
                      "@click": (e: Event) => {
                        e.preventDefault();
                        router.navigate(`/writing/${doc.slug}`, {
                          transition: false,
                        });
                      },
                    },
                    doc.title,
                  ),
                ),
                el(scope, "p", { class: "writing-row-summary" }, doc.summary),
              ),
              el(
                scope,
                "p",
                { class: "writing-row-topic" },
                TOPIC_LABEL[doc.topic],
              ),
            ),
          ),
        )
      : null;

  return el(
    scope,
    "main",
    { class: "writing-index-main ink-enter" },
    el(
      scope,
      "header",
      { class: "writing-head" },
      el(scope, "p", { class: "scene-numeral" }, "II"),
      el(scope, "h1", { class: "scene-heading" }, "Writing"),
    ),
    WRITING.length > 0 ? el(scope, "section", { class: "writing-shelf" }, topicsNav, rows) : null,
  );
}

function renderEssayPage(
  scope: Scope,
  router: Router,
  doc: EssayEntry,
): HTMLElement {
  const older = WRITING[WRITING.indexOf(doc) + 1];
  const chapter = signal<number>(0);

  const backLink = el(
    scope,
    "a",
    {
      href: "/writing",
      class: "work-back-link",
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

  const proseHost = el(scope, "div", { class: "writing-prose" });
  const headingNodes: HTMLElement[] = [];

  for (const section of doc.sections) {
    if (section.heading) {
      const h2 = el(scope, "h2", { class: "writing-h2" }, section.heading);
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
            class: "work-next-link",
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
            formatDay(doc.date),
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
