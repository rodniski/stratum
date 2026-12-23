import { el, type Scope } from "@stratum/core";

export type ProseBlock =
  | { readonly kind: "p"; readonly html: string }
  | { readonly kind: "ul"; readonly items: readonly string[] };

export interface ProseSection {
  readonly heading?: string;
  readonly blocks: readonly ProseBlock[];
}

export interface RenderedProse {
  readonly root: HTMLElement;
  readonly headings: readonly HTMLElement[];
}

export function renderProse(
  scope: Scope,
  sections: readonly ProseSection[],
  options: {
    containerClass: string;
    headingClass: string;
    onInternalLink?: (href: string) => void;
  },
): RenderedProse {
  const root = el(scope, "div", { class: options.containerClass });
  const headings: HTMLElement[] = [];

  if (options.onInternalLink) {
    const navigate = options.onInternalLink;
    scope.listen(root, "click", (ev) => {
      const e = ev as MouseEvent;
      if (
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      ) {
        return;
      }
      const anchor = (e.target as HTMLElement | null)?.closest?.(
        "a[href]",
      ) as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute("href");
      if (href?.startsWith("/")) {
        e.preventDefault();
        navigate(href);
      }
    });
  }

  for (const section of sections) {
    if (section.heading) {
      const h2 = el(scope, "h2", { class: options.headingClass }, section.heading);
      headings.push(h2);
      root.appendChild(h2);
    }
    for (const block of section.blocks) {
      if (block.kind === "p") {
        const p = document.createElement("p");
        p.className = "prose-p";
        p.innerHTML = block.html;
        root.appendChild(p);
      } else if (block.kind === "ul") {
        const ul = el(
          scope,
          "ul",
          { class: "prose-ul" },
          ...block.items.map((item) => {
            const li = document.createElement("li");
            li.innerHTML = item;
            return li;
          }),
        );
        root.appendChild(ul);
      }
    }
  }

  return { root, headings };
}
