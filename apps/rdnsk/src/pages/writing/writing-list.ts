import { el, type Router, type Scope } from "@stratum/core";
import { ESSAYS, essaysIn } from "../../data/essays";
import { TOPIC_LABEL, TOPICS, type Topic } from "../../data/topics";
import { formatEditorialDay } from "../../ui/primitives/date";

export function createWritingList(
  scope: Scope,
  router: Router,
  activeTopic: Topic | undefined,
): HTMLElement {
  const docs = essaysIn(activeTopic);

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
                formatEditorialDay(doc.date),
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
    ESSAYS.length > 0
      ? el(scope, "section", { class: "writing-shelf" }, topicsNav, rows)
      : null,
  );
}
