import type { Scope, Signal } from "@stratum/core";
import { type Frame, Frames } from "./frames";

// As telas de trabalho de empresa, todas com dado inventado. As imagens ficam em public/works/<obra>/private/, fora do
// git: só entram no site quando a empresa autorizar. O painel que já é público no README do perfil (cover.jpg) é a exceção.

const M4LABS: readonly Frame[] = [
  {
    src: "/works/m4labs/private/era0.jpg",
    // De outro desenvolvedor, de antes do Gui: entra só como ponto de partida, e o texto diz isso.
    label: "Before",
    alt: "The 2025 wireframe, by another developer: a side menu, the day's indicators and the next appointments",
  },
  {
    src: "/works/m4labs/private/era1.jpg",
    label: "May",
    alt: "The Next.js version: a mountain at night for the career level, with indicators and patient satisfaction beside it",
  },
  {
    src: "/works/m4labs/private/era2.jpg",
    label: "July",
    alt: "The SvelteKit version, in stone and bronze: the mountain in daylight takes the left third of the screen",
  },
  {
    src: "/works/m4labs/private/era3.jpg",
    label: "September",
    alt: "The React version: a grid of cards, with new patients in a radial chart",
  },
  {
    src: "/works/m4labs/private/era4.jpg",
    label: "October",
    alt: "The almost colorless version: the next appointment large on the left and the day on a ruler",
  },
  {
    src: "/works/m4labs/cover.jpg",
    label: "Now",
    alt: "The dashboard today, with fictional data: monthly billing as bars, the day on a clock face, career level on a mountain, and the patient list",
  },
  {
    src: "/works/m4labs/private/tino.jpg",
    label: "Tino",
    alt: "Tino, the back office: eleven areas as petals of a stained-glass wheel",
  },
];

export function M4LabsMonitor(
  scope: Scope,
  chapter: Signal<number>,
): HTMLElement {
  return Frames(scope, chapter, {
    frames: M4LABS,
    script: [5, [0, 1, 2, 3, 4, 5], 5, 6, 5],
    ratio: 1.7,
  });
}

const RODOAPP: readonly Frame[] = [
  {
    src: "/works/rodoapp/private/0.jpg",
    label: "Empty",
    alt: "The invoice form at the start: one card open, the other four locked",
  },
  {
    src: "/works/rodoapp/private/1.jpg",
    label: "Key",
    alt: "With the invoice key typed in, the supplier is found and the purchase order is still missing",
  },
  {
    src: "/works/rodoapp/private/2.jpg",
    label: "Order",
    alt: "With the purchase order chosen, two more cards unlock and two of the four items are matched",
  },
  {
    src: "/works/rodoapp/private/3.jpg",
    label: "Complete",
    alt: "All five cards complete, with the cost split and the payment terms filled in",
  },
];

export function RodoAppMonitor(
  scope: Scope,
  chapter: Signal<number>,
): HTMLElement {
  return Frames(scope, chapter, {
    frames: RODOAPP,
    script: [3, [0, 1, 2, 3], 2],
    ratio: 1600 / 940,
  });
}
