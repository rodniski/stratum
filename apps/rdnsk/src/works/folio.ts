import { effect, el, type Scope, type Signal, signal } from "@stratum/core";

// O Fólio funcionando na página, no lugar da capa: um Kindle com as capturas reais da tela dele (1264×1680, tiradas do
// aparelho). Os botões desenhados na tela respondem como no Kindle: a carta V abre a estante, a carta B abre a trilha,
// as setas voltam, e tocar no descanso acorda onde estava. A lista ao lado leva direto a cada tela. A troca imita o
// papel eletrônico: a tela inverte, apaga e volta (`eink-refresh`, works.css); com movimento reduzido, troca seca.

const SCREENS = [
  {
    id: "deck",
    label: "The deck",
    alt: "Fólio's home screen: six engraved Art Deco cards, one per shelf, from Philosophy to Adventure and Mystery.",
  },
  {
    id: "shelf",
    label: "A shelf",
    alt: "The Science and Technology shelf: a row of book spines, the count of read, reading and queued books, and three cards below.",
  },
  {
    id: "tower",
    label: "A study track",
    alt: "The AI study track drawn as a five-floor tower, with a daily streak counter and the current book at the bottom.",
  },
  {
    id: "sleep",
    label: "Asleep",
    alt: "The sleep screen: a half sun whose rays show reading progress, at 37 percent.",
  },
] as const;

type ScreenId = (typeof SCREENS)[number]["id"];

// Onde ficam os botões de cada tela, em % dela: esquerda, topo, largura, altura.
type Spot = {
  to: ScreenId;
  label: string;
  box: readonly [number, number, number, number];
};

const SPOTS: Record<Exclude<ScreenId, "sleep">, readonly Spot[]> = {
  deck: [
    {
      to: "shelf",
      label: "Open card V, Science and Technology",
      box: [36, 54.5, 28.5, 40],
    },
  ],
  shelf: [
    { to: "deck", label: "Back to the deck", box: [4, 0.6, 22, 7.4] },
    {
      to: "tower",
      label: "Open card B, Artificial Intelligence",
      box: [36, 54.5, 28.5, 40],
    },
  ],
  tower: [{ to: "shelf", label: "Back to the shelf", box: [4, 0.6, 38, 7.4] }],
};

// Que tela o aparelho mostra em cada trecho do texto.
const BY_CHAPTER: readonly ScreenId[] = ["deck", "tower", "sleep", "shelf"];

export function FolioDemo(scope: Scope, chapter: Signal<number>): HTMLElement {
  const initialScreen: ScreenId = BY_CHAPTER[chapter.peek()] ?? "deck";
  const id = signal<ScreenId>(initialScreen);
  const turns = signal(0);
  let awake: ScreenId = initialScreen === "sleep" ? "deck" : initialScreen;

  const show = (next: ScreenId) => {
    const current = id.peek();
    if (next === current) return;
    if (current !== "sleep") awake = current;
    id.set(next);
    turns.set((n) => n + 1);
  };

  let told = chapter.peek();
  effect(scope, () => {
    const ch = chapter();
    if (told === ch) return;
    told = ch;
    const current = id.peek();
    if (current !== "sleep") awake = current;
    id.set(BY_CHAPTER[ch] ?? "deck");
    turns.set((n) => n + 1);
  });

  const refreshHost = el(scope, "div", {
    "aria-hidden": "true",
    class: "work-folio-refresh",
  });

  effect(scope, () => {
    const count = turns();
    refreshHost.replaceChildren();
    if (count > 0) {
      const flash = document.createElement("div");
      flash.setAttribute("aria-hidden", "true");
      flash.className = "work-folio-refresh eink-refresh";
      refreshHost.appendChild(flash);
    }
  });

  const spotsHost = el(scope, "div", { class: "work-folio-spots" });
  let spotsScope: Scope | null = null;
  scope.onCleanup(() => {
    spotsScope?.dispose();
    spotsScope = null;
  });

  effect(scope, () => {
    const current = id();
    spotsScope?.dispose();
    spotsScope = scope.child("folio-spots");
    const activeScope = spotsScope;
    const spots: readonly Spot[] =
      current === "sleep"
        ? [{ to: awake, label: "Wake up", box: [0, 0, 100, 100] }]
        : SPOTS[current];

    spotsHost.replaceChildren(
      ...spots.map(({ to, label, box: [left, top, width, height] }) =>
        el(activeScope, "button", {
          type: "button",
          "aria-label": label,
          class: "work-folio-spot",
          style: {
            left: `${left}%`,
            top: `${top}%`,
            width: `${width}%`,
            height: `${height}%`,
          },
          "on:click": () => show(to),
        }),
      ),
    );
  });

  const screen = el(
    scope,
    "div",
    { class: "work-folio-screen" },
    // As quatro ficam montadas: a troca é instantânea, como no aparelho, sem esperar download.
    ...SCREENS.map((s) =>
      el(scope, "img", {
        src: `/works/folio/${s.id}.png`,
        alt: () => (s.id === id() ? s.alt : ""),
        width: 1264,
        height: 1680,
        class: () =>
          s.id === id() ? "work-folio-img" : "work-folio-img is-hidden",
      }),
    ),
    refreshHost,
    spotsHost,
  );

  const caption = el(
    scope,
    "figcaption",
    null,
    el(
      scope,
      "ul",
      { class: "work-folio-tabs" },
      ...SCREENS.map((s) =>
        el(
          scope,
          "li",
          null,
          el(
            scope,
            "button",
            {
              type: "button",
              "aria-pressed": () => (s.id === id() ? "true" : "false"),
              class: "work-caption-btn",
              "on:click": () => show(s.id),
            },
            s.label,
          ),
        ),
      ),
    ),
  );

  return el(
    scope,
    "figure",
    { class: "work-folio" },
    el(scope, "div", { class: "work-folio-bezel" }, screen),
    caption,
  );
}
