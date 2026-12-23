import { effect, el, type Scope, type Signal, signal } from "@stratum/core";

// Um monitor com várias telas reais do mesmo sistema. O trecho do texto escolhe a tela; um trecho também pode pedir uma
// sequência, e aí o monitor passa por elas uma a uma e para na última. Os rótulos embaixo levam direto a cada tela. A
// tela nova só entra quando já desceu, pra não piscar vazia.

export type Frame = { src: string; label: string; alt: string };

export interface FramesProps {
  frames: readonly Frame[];
  /** Pra cada trecho do texto, a tela ou a sequência de telas (índices de `frames`). Além do fim, vale o último. */
  script: readonly (number | readonly number[])[];
  /** Largura sobre altura das telas. */
  ratio: number;
}

const STEP_MS = 1500;

export function Frames(
  scope: Scope,
  chapter: Signal<number>,
  { frames, script, ratio }: FramesProps,
): HTMLElement {
  const cueAt = (ch: number) =>
    script[Math.min(Math.max(ch, 0), script.length - 1)] ?? 0;

  const initialCue = cueAt(chapter.peek());
  const initialIndex =
    typeof initialCue === "number" ? initialCue : (initialCue[0] ?? 0);

  const wanted = signal<number>(initialIndex);
  const shown = signal<number>(initialIndex);
  const arrived = signal<ReadonlySet<number>>(new Set());

  const markArrived = (index: number) => {
    const prev = arrived.peek();
    if (prev.has(index)) return;
    const next = new Set(prev);
    next.add(index);
    arrived.set(next);
  };

  // A pessoa escolheu uma tela à mão: a sequência em curso para.
  let timer: ReturnType<typeof setInterval> | undefined;
  const stopSequence = () => {
    if (timer !== undefined) {
      clearInterval(timer);
      timer = undefined;
    }
  };
  scope.onCleanup(stopSequence);

  effect(scope, () => {
    const cue = cueAt(chapter());
    stopSequence();
    if (typeof cue === "number") {
      wanted.set(cue);
      return;
    }
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let i = still ? cue.length - 1 : 0;
    wanted.set(cue[i] ?? 0);
    if (still) return;
    timer = setInterval(() => {
      if (scope.disposed) {
        stopSequence();
        return;
      }
      i++;
      if (i >= cue.length) stopSequence();
      else wanted.set(cue[i] ?? 0);
    }, STEP_MS);
  });

  effect(scope, () => {
    const target = wanted();
    if (arrived().has(target)) {
      shown.set(target);
    }
  });

  const screen = el(
    scope,
    "div",
    {
      class: "work-frames-screen",
      style: {
        "aspect-ratio": String(ratio),
      },
    },
    ...frames.map((frame, i) =>
      el(scope, "img", {
        src: frame.src,
        alt: () => (i === shown() ? frame.alt : ""),
        class: () =>
          i === shown() ? "work-frames-img" : "work-frames-img is-hidden",
        "on:load": () => markArrived(i),
        ref: (node: HTMLElement) => {
          const img = node as HTMLImageElement;
          // Já estava no cache antes da montagem: o `load` pode não disparar de novo.
          if (img.complete && img.naturalWidth > 0) {
            markArrived(i);
          }
        },
      }),
    ),
  );

  const caption = el(
    scope,
    "figcaption",
    null,
    el(
      scope,
      "ul",
      { class: "work-frames-tabs" },
      ...frames.map((frame, i) =>
        el(
          scope,
          "li",
          null,
          el(
            scope,
            "button",
            {
              type: "button",
              "aria-pressed": () => (i === shown() ? "true" : "false"),
              class: "work-caption-btn",
              "on:click": () => {
                stopSequence();
                wanted.set(i);
              },
            },
            frame.label,
          ),
        ),
      ),
    ),
  );

  return el(
    scope,
    "figure",
    {
      class: "work-frames",
      style: {
        width: `min(100%, 100cqw, calc((100cqh - 3rem) * ${ratio}))`,
      },
    },
    screen,
    caption,
  );
}
