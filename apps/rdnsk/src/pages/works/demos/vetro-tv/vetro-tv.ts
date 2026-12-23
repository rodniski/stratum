import { effect, el, type Scope, type Signal, signal } from "@stratum/core";
import { Iris, PILL, RINGS, TV } from "./physics";

// O launcher do Vetro funcionando na página, no lugar da capa: a TV mostra uma pintura do modo galeria e a íris abre
// por cima. As setas andam como no controle, Enter escolhe, Esc fecha, H é o botão Home; no toque, o dedo vai direto
// no logo. Escolher Gallery troca a pintura; escolher um app fecha a íris, como na TV.
//
// O interruptor redesenha a mesma abertura na cadência da primeira versão (9 fps) ou na de hoje (58). Os quadros são
// escritos direto no DOM, só com transform, opacidade e cor; o borrão é uma foto já borrada que aparece por cima.

const DIR = "/works/vetro";
const PAINTINGS = [
  { file: "grand-canal", label: "The Grand Canal, Venice, by Canaletto" },
  { file: "san-marco", label: "Piazza San Marco, by Canaletto" },
  {
    file: "orion",
    label: "Blind Orion Searching for the Rising Sun, by Nicolas Poussin",
  },
] as const;
const RATES = [9, 58] as const;
type Rate = (typeof RATES)[number];

const FLAT = RINGS.flatMap((ring, r) =>
  ring.apps.map((app, i) => ({ app, r, i, logo: ring.logo })),
);
const HIT = 112;

function createKey(scope: Scope, label: string): HTMLElement {
  return el(scope, "kbd", { class: "work-iris-key" }, label);
}

// As pinturas empilhadas; a atual por cima, em fade. A escala corta a borda da moldura que veio na foto do Met.
function createPaintingStack(
  scope: Scope,
  shown: Signal<number>,
  loaded: Signal<number>,
  suffix: "" | "-blur",
  extraClass = "",
): HTMLElement {
  const container = el(scope, "div", {
    class: extraClass ? `work-iris-layer ${extraClass}` : "work-iris-layer",
    ...(suffix === "-blur" ? { "data-iris": "blur" } : {}),
  });

  let mountedCount = 0;

  effect(scope, () => {
    const targetCount = Math.min(loaded(), PAINTINGS.length);
    for (let i = mountedCount; i < targetCount; i++) {
      const p = PAINTINGS[i];
      if (!p) continue;
      const img = el(scope, "img", {
        src: `${DIR}/${p.file}${suffix}.jpg`,
        alt: () => (suffix === "" && i === shown() ? p.label : ""),
        class: () =>
          i === shown() ? "work-iris-painting" : "work-iris-painting is-hidden",
      });
      container.appendChild(img);
    }
    mountedCount = targetCount;
  });

  return container;
}

export function IrisDemo(scope: Scope, chapter: Signal<number>): HTMLElement {
  const rate = signal<Rate>(58);
  const open = signal(false);
  const focused = signal("");
  const painting = signal(0);
  // Só baixa a próxima pintura quando a pessoa chega no anel do Gallery.
  const loaded = signal(1);
  // A pintura pedida só entra quando chegou; até lá, fica a de antes.
  const shown = signal(0);

  let control: ReturnType<typeof mountIris> | null = null;

  const choose = () => {
    const picked = control?.choose();
    if (picked === "frame") {
      painting.set((p) => (p + 1) % PAINTINGS.length);
    }
  };

  const screen = el(
    scope,
    "div",
    {
      class: "work-iris-screen",
      style: {
        width: `${TV.width}px`,
        height: `${TV.height}px`,
      },
    },
    el(
      scope,
      "div",
      { "data-iris": "rings", class: "work-iris-rings" },
      ...RINGS.map((ring) =>
        el(scope, "div", {
          class: "work-iris-ring",
          style: {
            width: `${ring.radius * 2}px`,
            height: `${ring.radius * 2}px`,
            left: `${TV.width - ring.radius}px`,
            top: `${TV.height - ring.radius}px`,
          },
        }),
      ),
    ),
    el(scope, "div", {
      "data-iris": "pill",
      class: "work-iris-pill",
      style: {
        width: `${PILL}px`,
        height: `${PILL}px`,
      },
    }),
    ...FLAT.map(({ app, r, i, logo }) =>
      el(
        scope,
        "button",
        {
          type: "button",
          tabindex: "-1",
          "data-iris": "app",
          "aria-label": app.name,
          class: "work-iris-app",
          style: {
            width: `${HIT}px`,
            height: `${HIT}px`,
          },
          "on:click": () => {
            stage.focus({ preventScroll: true });
            if (!control?.act((iris) => iris.select(r, i))) {
              choose();
            }
          },
        },
        el(scope, "span", {
          class: "work-iris-logo",
          style: {
            width: `${logo}px`,
            height: `${logo}px`,
            mask: `url(${DIR}/${app.id}.png) center / contain no-repeat`,
            "-webkit-mask": `url(${DIR}/${app.id}.png) center / contain no-repeat`,
          },
        }),
      ),
    ),
  );

  const readout = el(
    scope,
    "div",
    {
      "aria-hidden": "true",
      class: "work-iris-readout",
    },
    el(scope, "p", { class: "work-iris-kicker" }),
    el(scope, "p", { class: "work-iris-title" }),
    el(
      scope,
      "ul",
      { class: "work-iris-rail" },
      ...RINGS.map((ring) => el(scope, "li", null, ring.name)),
    ),
  );

  const onKeyDown = (e: KeyboardEvent) => {
    if (!control || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "h" || e.key === "H") control.toggle();
    else if (!open.peek()) {
      if (e.key !== "Enter") return;
      control.toggle();
    } else if (e.key === "ArrowUp") control.act((iris) => iris.moveItem(1));
    else if (e.key === "ArrowDown") control.act((iris) => iris.moveItem(-1));
    else if (e.key === "ArrowLeft") control.act((iris) => iris.moveRing(-1));
    else if (e.key === "ArrowRight") control.act((iris) => iris.moveRing(1));
    else if (e.key === "Enter") choose();
    else if (e.key === "Escape") control.toggle();
    else return;
    e.preventDefault();
  };

  const stage = el(
    scope,
    "div",
    {
      role: "group",
      "aria-label":
        "Vetro launcher, working copy. Arrow keys move, Enter selects, Escape closes, H is Home.",
      tabindex: "0",
      class: "work-iris-stage",
      "on:keydown": onKeyDown,
    },
    createPaintingStack(scope, shown, loaded, ""),
    createPaintingStack(scope, shown, loaded, "-blur", "work-iris-blur"),
    el(scope, "div", {
      "data-iris": "veil",
      class: "work-iris-layer work-iris-veil",
    }),
    el(scope, "button", {
      type: "button",
      tabindex: "-1",
      "aria-label": "Open the launcher",
      class: "work-iris-opener",
      style: {
        display: () => (open() ? "none" : "block"),
      },
      "on:click": () => control?.toggle(),
    }),
    screen,
    readout,
    el(
      scope,
      "p",
      { class: "work-sr-only", "aria-live": "polite" },
      () => focused() || PAINTINGS[shown()]?.label || "",
    ),
  );

  control = mountIris(stage, screen, readout, (iris) => {
    open.set(iris.open);
    focused.set(iris.open ? iris.app.name : "");
    if (iris.ring === 2) loaded.set(PAINTINGS.length);
  });
  scope.onCleanup(control.destroy);

  // Pré-carrega a próxima pintura antes de mostrar.
  let decodeToken = 0;
  scope.onCleanup(() => {
    decodeToken++;
  });
  effect(scope, () => {
    const target = painting();
    const token = ++decodeToken;
    const entry = PAINTINGS[target];
    if (!entry) return;
    const next = new Image();
    next.src = `${DIR}/${entry.file}.jpg`;
    next.decode().then(
      () => {
        if (!scope.disposed && token === decodeToken) {
          shown.set(target);
        }
      },
      () => {},
    );
  });

  // O texto ao lado comanda a TV: nos arcos, o launcher aberto; em "9 to 58", a mesma abertura nas duas cadências, uma
  // depois da outra; no modo galeria, só a pintura.
  let told = chapter.peek();
  let smoothTimer: ReturnType<typeof setTimeout> | undefined;
  scope.onCleanup(() => {
    if (smoothTimer !== undefined) clearTimeout(smoothTimer);
  });

  effect(scope, () => {
    const ch = chapter();
    if (smoothTimer !== undefined) {
      clearTimeout(smoothTimer);
      smoothTimer = undefined;
    }
    if (!control || told === ch) return;
    told = ch;
    // As pinturas descem um trecho antes de aparecer, senão a TV ficaria preta esperando.
    loaded.set(PAINTINGS.length);
    if (ch === 1) {
      rate.set(9);
      control.replay(9);
      smoothTimer = setTimeout(() => {
        if (scope.disposed) return;
        rate.set(58);
        control?.replay(58);
      }, 1700);
      return;
    }
    painting.set(ch === 2 ? 1 : 0);
    control.set(ch !== 2);
  });

  const caption = el(
    scope,
    "figcaption",
    { class: "work-iris-caption" },
    el(
      scope,
      "div",
      { class: "work-iris-controls" },
      el(
        scope,
        "button",
        {
          type: "button",
          class: "work-iris-btn",
          "aria-pressed": () => (open() ? "true" : "false"),
          "on:click": () => {
            control?.toggle();
            stage.focus({ preventScroll: true });
          },
        },
        "Home ",
        createKey(scope, "H"),
      ),
      el(
        scope,
        "p",
        { class: "work-iris-hint" },
        createKey(scope, "←"),
        createKey(scope, "→"),
        el(scope, "span", { class: "work-iris-hint-gap" }, "rings"),
        createKey(scope, "↑"),
        createKey(scope, "↓"),
        el(scope, "span", null, "apps"),
      ),
    ),
    el(
      scope,
      "fieldset",
      { class: "work-iris-rates" },
      el(scope, "legend", { class: "work-sr-only" }, "Replay the opening at"),
      ...RATES.map((fps) =>
        el(
          scope,
          "button",
          {
            type: "button",
            "aria-pressed": () => (rate() === fps ? "true" : "false"),
            class: "work-iris-btn work-iris-rate-btn",
            "on:click": () => {
              rate.set(fps);
              control?.replay(fps);
              stage.focus({ preventScroll: true });
            },
          },
          `${fps} fps`,
        ),
      ),
    ),
  );

  return el(scope, "figure", { class: "work-iris" }, stage, caption);
}

// Liga o motor ao DOM: escala a tela da TV pro tamanho do palco, desenha na cadência escolhida e para o relógio
// quando nada se mexe. Abre sozinho uma vez, quando metade do palco entra na janela.
function mountIris(
  stage: HTMLElement,
  screen: HTMLElement,
  readout: HTMLElement,
  onChange: (iris: Iris) => void,
) {
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
  const iris = new Iris(reduced.matches);
  const one = (name: string) => {
    const node = stage.querySelector<HTMLElement>(`[data-iris="${name}"]`);
    if (!node) throw new Error(`iris: falta a camada ${name}`);
    return node;
  };
  const blur = one("blur");
  const veil = one("veil");
  const rings = one("rings");
  const pill = one("pill");
  const apps = [...stage.querySelectorAll<HTMLElement>('[data-iris="app"]')];
  const [kicker, title, rail] = [...readout.children] as HTMLElement[];

  let currentRate: Rate = 58;
  let raf = 0;
  let last = 0;
  let due = 0;

  const draw = () => {
    blur.style.opacity = String(iris.blur);
    // Na TV o véu é 0,38; aqui a pintura atrás é clara, e o texto pede mais.
    veil.style.opacity = String(iris.veil * 0.58);
    rings.style.opacity = String(iris.veil);
    pill.style.opacity = String(iris.ringPresence(iris.ring));
    pill.style.transform = `translate(${iris.pill.x - PILL / 2}px, ${iris.pill.y - PILL / 2}px)`;
    pill.style.backgroundColor = iris.app.color;
    FLAT.forEach(({ app, r, i }, n) => {
      const node = apps[n];
      if (!node) return;
      const at = iris.item(r, i);
      // Um pouco mais forte que na TV: aqui ela tem um palmo, e o logo apagado sumiria.
      node.style.opacity = String(Math.min(1, (at?.alpha ?? 0) * 1.35));
      node.style.pointerEvents = at && iris.open ? "auto" : "none";
      if (!at) return;
      node.style.transform = `translate(${at.x - HIT / 2}px, ${at.y - HIT / 2}px)`;
      if (app.darkInk && node.firstElementChild instanceof HTMLElement) {
        node.firstElementChild.style.backgroundColor = `color-mix(in srgb, #0b0a10 ${at.ink * 100}%, white)`;
      }
    });
    if (!kicker || !title || !rail) return;
    const part = (node: HTMLElement, p: number, dx: number, dy: number) => {
      node.style.transform = `translate(${-(1 - p) * dx}px, ${iris.open ? (1 - p) * dy : 0}px)`;
      node.style.opacity = String(p);
    };
    const t = iris.titleProgress;
    kicker.textContent = RINGS[iris.ring]?.name ?? "";
    kicker.style.color = `color-mix(in srgb, white 26%, ${iris.app.color})`;
    title.textContent = iris.app.name;
    part(kicker, iris.readout(0), 44, 18);
    part(title, iris.readout(1), 48, 22);
    title.style.translate = `0 ${(1 - t) * 18}px`;
    title.style.opacity = String(iris.readout(1) * (0.15 + 0.85 * t));
    part(rail, iris.readout(2), 36, 24);
    [...rail.children].forEach((li, r) => {
      if (li instanceof HTMLElement) {
        li.style.opacity = String(0.4 + 0.6 * iris.ringWeight(r));
      }
    });
  };

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    if (now < due) return;
    due = Math.max(due + 1000 / currentRate, now);
    const moving = iris.tick((now - last) / 1000);
    last = now;
    draw();
    if (!moving) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  };

  const wake = () => {
    onChange(iris);
    if (raf) return;
    last = performance.now();
    due = last;
    raf = requestAnimationFrame(frame);
  };

  const fit = () => {
    // Num palco estreito, a letra para de encolher antes da íris, pra continuar legível.
    const s = stage.clientWidth / TV.width;
    const text = Math.max(s, 0.36);
    screen.style.transform = `scale(${s})`;
    readout.style.transform = `translate(${84 * s}px, ${-60 * s}px) scale(${text})`;
  };

  const resize = new ResizeObserver(fit);
  resize.observe(stage);

  const seen = new IntersectionObserver(
    ([entry]) => {
      if (!entry?.isIntersecting) return;
      seen.disconnect();
      iris.show();
      wake();
    },
    { threshold: 0.5 },
  );
  seen.observe(stage);

  const onMotion = () => {
    iris.instant = reduced.matches;
  };
  reduced.addEventListener("change", onMotion);

  return {
    /** Mexe no motor e acorda o relógio; devolve o que a ação devolveu. */
    act(fn: (instance: Iris) => boolean) {
      const moved = fn(iris);
      if (moved) wake();
      return moved;
    },
    toggle() {
      seen.disconnect();
      if (iris.open) iris.hide();
      else iris.show();
      wake();
    },
    set(shouldOpen: boolean) {
      seen.disconnect();
      if (shouldOpen) iris.show();
      else iris.hide();
      wake();
    },
    choose() {
      const { id } = iris.app;
      iris.hide();
      wake();
      return id;
    },
    replay(next: Rate) {
      seen.disconnect();
      currentRate = next;
      iris.vanish();
      iris.show();
      wake();
    },
    destroy() {
      cancelAnimationFrame(raf);
      resize.disconnect();
      seen.disconnect();
      reduced.removeEventListener("change", onMotion);
    },
  };
}
