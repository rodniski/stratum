/** A ordem de leitura. O texto de cada página fica em `content/docs/<slug>.md`; `index` é a primeira. */
export const PAGES = [
  { slug: "index", title: "Get started" },
  { slug: "smx", title: "The .smx file" },
  { slug: "signals", title: "Signals" },
  { slug: "scope", title: "Scope" },
  { slug: "components", title: "Components" },
  { slug: "router", title: "Router" },
  { slug: "kernel", title: "Kernel" },
  { slug: "limits", title: "Limits" },
] as const;

export type Page = (typeof PAGES)[number];
export const BASE = "/stratum/";
export const pageUrl = (slug: string) => `${BASE}docs/${slug === "index" ? "" : `${slug}/`}`;

/** Uma seção de uma página, como a busca a enxerga. */
export interface Entry {
  page: string;
  heading: string;
  url: string;
  text: string;
}
