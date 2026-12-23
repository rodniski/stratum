/**
 * Gera a documentação: `content/docs/*.md` vira `docs/<slug>/index.html`, já com a moldura em `.smx` montada num
 * DOM de servidor. O Vite pega esse HTML como entrada. Saem também o índice da busca e o `llms.txt`.
 *
 * Roda sozinho antes do Vite (ver `vite.config.ts`). Tudo que ele escreve está no `.gitignore`.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { plugin } from "bun";
import { Window } from "happy-dom";
import { Marked } from "marked";
import { compileSmx } from "../../../packages/stratum/src/vite/smx-compiler";
import { highlightSmx } from "../src/highlight";
import { BASE, type Entry, PAGES, pageUrl } from "../src/docs/pages";

const ROOT = resolve(import.meta.dir, "..");
const ORIGIN = "https://rodniski.github.io";

plugin({
  name: "smx",
  setup(build) {
    build.onLoad({ filter: /\.smx$/ }, ({ path }) => {
      const { code, diagnostics } = compileSmx(readFileSync(path, "utf8"), path);
      const first = diagnostics[0];
      if (first) throw new Error(`${path}:${first.line} ${first.message}`);
      return { contents: code, loader: "ts" };
    });
  },
});

const window = new Window({ url: ORIGIN + BASE });
Object.assign(globalThis, { document: window.document, Node: window.Node, Text: window.Text });

const { Scope } = await import("@stratum/core");
const { default: Shell } = await import("../src/docs/shell.smx");

const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const slugify = (s: string) => s.toLowerCase().replace(/<[^>]*>|&\w+;/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export interface Doc {
  slug: string;
  title: string;
  description: string;
  markdown: string;
}

export function readDocs(): Doc[] {
  return PAGES.map(({ slug, title }) => {
    const raw = readFileSync(join(ROOT, "content/docs", `${slug}.md`), "utf8").replaceAll("\r\n", "\n");
    const [, description, markdown] = raw.match(/^---\ndescription: (.+)\n---\n([\s\S]*)$/) ?? [];
    if (!description || !markdown) throw new Error(`content/docs/${slug}.md needs a description in the frontmatter`);
    return { slug, title, description, markdown: markdown.trim() };
  });
}

function toHtml(doc: Doc) {
  const headings: { id: string; text: string }[] = [];
  const marked = new Marked({
    renderer: {
      heading({ tokens, depth, text }) {
        const id = slugify(text);
        const inner = this.parser.parseInline(tokens);
        if (depth === 2) headings.push({ id, text: text.replaceAll("`", "") });
        return `<h${depth} id="${id}"><a class="anchor" href="#${id}">${inner}</a></h${depth}>\n`;
      },
      code({ text, lang = "" }) {
        const [name = "", live] = lang.split(" ");
        const body = name === "smx" || name === "ts" || name === "css" ? highlightSmx(text) : escape(text);
        const block = `<div class="code"><pre tabindex="0"><code>${body}</code></pre></div>`;
        return live === "live" ? `<div class="example" data-live>${block}</div>\n` : `${block}\n`;
      },
      table(token) {
        const row = (cells: typeof token.header, tag: string) =>
          `<tr>${cells.map((c) => `<${tag}>${this.parser.parseInline(c.tokens)}</${tag}>`).join("")}</tr>`;
        return `<div class="table"><table><thead>${row(token.header, "th")}</thead><tbody>${token.rows.map((r) => row(r, "td")).join("")}</tbody></table></div>\n`;
      },
    },
  });
  const html = marked.parse(doc.markdown, { async: false });
  return { headings, html: `<h1>${escape(doc.title)}</h1>\n<p class="docs-lede">${escape(doc.description)}</p>\n${html}` };
}

function toPage(doc: Doc): string {
  const { headings, html } = toHtml(doc);
  const article = document.createElement("article");
  article.innerHTML = html;
  const scope = new Scope(doc.slug);
  const root = document.createElement("div");
  root.append(...[Shell(scope, { slug: doc.slug, article, headings })].flat());
  // Os comentários são âncoras das ligações reativas; em HTML parado não servem pra nada.
  const body = root.innerHTML.replace(/<!--[\s\S]*?-->/g, "");
  scope.dispose();

  const title = doc.slug === "index" ? "Stratum docs" : `${doc.title} · Stratum`;
  const url = ORIGIN + pageUrl(doc.slug);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <meta name="theme-color" content="#15191c" />
    <title>${escape(title)}</title>
    <meta name="description" content="${escape(doc.description)}" />
    <link rel="canonical" href="${url}" />
    <meta property="og:title" content="${escape(title)}" />
    <meta property="og:description" content="${escape(doc.description)}" />
    <meta property="og:url" content="${url}" />
    <meta property="og:image" content="${ORIGIN}${BASE}og.png" />
    <meta name="twitter:card" content="summary_large_image" />
    <link rel="icon" type="image/svg+xml" href="/icon.svg" />
    <link rel="stylesheet" href="/src/docs/docs.css" />
  </head>
  <body class="docs-body">
    ${body}
    <script type="module" src="/src/docs/main.ts"></script>
  </body>
</html>
`;
}

/** Texto sem marcação, por seção. */
function toEntries(doc: Doc): Entry[] {
  const plain = (s: string) => s.replace(/```\w* ?\w*\n?|[`*|]|\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/\s+/g, " ").trim();
  // Um `## ` dentro de um bloco de código não é seção.
  const parts = doc.markdown.split(/\n(?=## )/);
  return parts.map((part, i) => {
    const heading = part.match(/^## (.+)/)?.[1];
    return {
      page: doc.title,
      heading: heading?.replaceAll("`", "") ?? doc.title,
      url: pageUrl(doc.slug) + (heading ? `#${slugify(heading)}` : ""),
      text: plain(i === 0 ? `${doc.description} ${part}` : part.replace(/^## .+\n/, "")),
    };
  });
}

if (import.meta.main) {
  const docs = readDocs();
  for (const doc of docs) {
    const dir = join(ROOT, "docs", doc.slug === "index" ? "" : doc.slug);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "index.html"), toPage(doc));
  }
  const pub = join(ROOT, "public");
  mkdirSync(pub, { recursive: true });
  writeFileSync(join(pub, "docs-index.json"), JSON.stringify(docs.flatMap(toEntries)));
  writeFileSync(
    join(pub, "llms.txt"),
    `# Stratum\n\n> A web framework in Zig and TypeScript, with no virtual DOM. Components are .smx files.\n\n- [All docs in one file](${ORIGIN}${BASE}llms-full.txt)\n\n## Docs\n\n${docs
      .map((d) => `- [${d.title}](${ORIGIN}${pageUrl(d.slug)}): ${d.description}`)
      .join("\n")}\n`,
  );
  writeFileSync(
    join(pub, "llms-full.txt"),
    docs.map((d) => `# ${d.title}\n\n${d.description}\n\n${d.markdown.replace(/^```smx live$/gm, "```smx")}`).join("\n\n"),
  );
  console.log(`[docs] ${docs.length} pages`);
}
