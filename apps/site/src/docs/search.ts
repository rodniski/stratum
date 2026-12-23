import { type Scope, signal } from "@stratum/core";
import { BASE, type Entry } from "./pages";

const LIMIT = 8;
const plain = (s: string) => s.toLowerCase();

/** Todas as palavras têm que aparecer. Título pesa mais que seção, e seção mais que texto. */
export function findEntries(entries: readonly Entry[], query: string): Entry[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return entries.filter((e) => !e.url.includes("#")).slice(0, LIMIT);
  const scored: { entry: Entry; score: number }[] = [];
  for (const entry of entries) {
    const heading = plain(entry.heading);
    const page = plain(entry.page);
    const text = plain(entry.text);
    let score = 0;
    for (const word of words) {
      const hit = (heading.startsWith(word) ? 12 : heading.includes(word) ? 8 : 0) + (page.includes(word) ? 3 : 0) + (text.includes(word) ? 1 : 0);
      if (hit === 0) {
        score = 0;
        break;
      }
      score += hit;
    }
    if (score > 0) scored.push({ entry, score });
  }
  return scored.toSorted((a, b) => b.score - a.score).slice(0, LIMIT).map((s) => s.entry);
}

export function createSearch(scope: Scope) {
  const hits = signal<Entry[]>([]);
  const active = signal(0);
  const state = signal<"loading" | "ready" | "failed">("loading");
  let entries: Entry[] | null = null;
  let dialog: HTMLDialogElement | null = null;
  let input: HTMLInputElement | null = null;

  const show = () => {
    hits.set(findEntries(entries ?? [], input?.value ?? ""));
    active.set(0);
  };

  // O índice só baixa quando alguém abre a busca.
  const load = async () => {
    if (entries) return;
    state.set("loading");
    try {
      const res = await fetch(`${BASE}docs-index.json`);
      if (!res.ok) throw new Error(String(res.status));
      entries = (await res.json()) as Entry[];
      state.set("ready");
      show();
    } catch {
      state.set("failed");
    }
  };

  const open = () => {
    if (!dialog || dialog.open) return;
    dialog.showModal();
    input?.select();
    void load();
  };

  scope.listen(window, "keydown", (e) => {
    const typing = e.target instanceof HTMLElement && e.target.closest("input, textarea");
    const shortcut = (e.key.toLowerCase() === "k" && (e.ctrlKey || e.metaKey)) || (e.key === "/" && !typing);
    if (!shortcut) return;
    e.preventDefault();
    if (dialog?.open) dialog.close();
    else open();
  });

  return {
    hits,
    active,
    state,
    open,
    bind: (node: HTMLDialogElement) => {
      dialog = node;
    },
    bindInput: (node: HTMLInputElement) => {
      input = node;
    },
    /** Clique no fundo fecha: o alvo só é o próprio dialog fora do conteúdo. */
    backdrop: (e: MouseEvent) => {
      if (e.target === dialog) dialog?.close();
    },
    close: () => dialog?.close(),
    type: show,
    keys: (e: KeyboardEvent) => {
      const count = hits.peek().length;
      if (count === 0) return;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        active.set((i) => (i + (e.key === "ArrowDown" ? 1 : count - 1)) % count);
        document.getElementById(`hit-${active.peek()}`)?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "Enter") {
        const url = hits.peek()[active.peek()]?.url;
        if (!url) return;
        e.preventDefault();
        dialog?.close();
        location.href = url;
      }
    },
  };
}
