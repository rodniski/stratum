import { mount, Scope } from "@stratum/core";
import Playground from "../playground/playground.smx";
import { createSearch } from "./search";
import Search from "./search.smx";

// A página já chegou pronta em HTML. Aqui só entra o que precisa de JavaScript: busca, exemplos, copiar e índice.
const docs = new Scope("docs");

const search = createSearch(docs);
const layer = document.createElement("div");
document.body.append(layer);
mount(layer, (scope) => Search(scope, { search }), docs.child("search"));
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-search]")) {
  button.hidden = false;
  docs.listen(button, "click", search.open);
}

document.querySelectorAll<HTMLElement>("[data-live]").forEach((host, i) => {
  const source = host.querySelector("code")?.textContent?.trimEnd() ?? "";
  mount(host, (scope) => Playground(scope, { source, name: `example-${i + 1}` }), docs.child("example"));
});

// Os exemplos cresceram ao montar, então a seção do endereço saiu do lugar.
if (location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: "instant" });

for (const block of document.querySelectorAll<HTMLElement>(".code:not([data-live] *)")) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "code-copy";
  button.textContent = "Copy";
  let timer = 0;
  docs.listen(button, "click", async () => {
    const code = block.querySelector("code");
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code.textContent ?? "");
      button.textContent = "Copied";
      clearTimeout(timer);
      timer = window.setTimeout(() => {
        button.textContent = "Copy";
      }, 1400);
    } catch {
      getSelection()?.selectAllChildren(code);
    }
  });
  block.append(button);
}

// Marca no índice a última seção que passou do topo.
const links = new Map(
  Array.from(document.querySelectorAll<HTMLAnchorElement>(".docs-toc a"), (a) => [a.hash.slice(1), a] as const),
);
const sections = Array.from(document.querySelectorAll<HTMLElement>("article h2[id]"));
let queued = false;
const track = () => {
  queued = false;
  const atEnd = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
  const current = atEnd ? sections.at(-1) : sections.findLast((h) => h.getBoundingClientRect().top < 140);
  for (const [id, link] of links) {
    if (id === current?.id) link.setAttribute("aria-current", "true");
    else link.removeAttribute("aria-current");
  }
};
docs.listen(window, "scroll", () => {
  if (queued) return;
  queued = true;
  requestAnimationFrame(track);
}, { passive: true });
track();
