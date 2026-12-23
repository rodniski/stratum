import "./databases-demo.css";
import { effect, el, type Scope, type Signal, signal } from "@stratum/core";

// Os 32 bancos virando 4 e depois nenhum, no lugar da capa. Cada quadrado é um banco, na fileira do ambiente dele. Os
// três momentos são botões: no segundo, cada fileira se junta em um banco (dois, no desenvolvimento); no terceiro, eles
// somem e aparece pra onde foi cada tipo de dado. Os números e as datas são da ficha aios/obra/fim-do-banco.md.

const ENVIRONMENTS = [
  { name: "Production", before: 8, after: 1 },
  { name: "Staging", before: 10, after: 1 },
  { name: "Development", before: 14, after: 2 },
] as const;

const MOMENTS = [
  { count: 32, date: "September 23" },
  { count: 4, date: "September 30" },
  { count: 0, date: "October 8" },
] as const;

const HOMES = [
  ["Sign-in, careers and clinical decisions", "the hospital system"],
  ["Audit trail", "the cloud log, with a copy in storage"],
  ["Consultation drafts", "the browser, for up to 24 hours"],
  ["Notifications", "a managed service"],
  ["Dashboards", "memory, with a file to restart from"],
] as const;

// Em que momento o desenho está em cada trecho do texto.
const BY_CHAPTER = [0, 1, 2, 2, 2] as const;

export function DatabasesDemo(
  scope: Scope,
  chapter: Signal<number>,
): HTMLElement {
  const moment = signal<number>(BY_CHAPTER[chapter.peek()] ?? 2);

  effect(scope, () => {
    moment.set(BY_CHAPTER[chapter()] ?? 2);
  });

  const momentsList = el(
    scope,
    "ol",
    { class: "work-db-moments" },
    ...MOMENTS.map((m, i) =>
      el(
        scope,
        "li",
        null,
        el(
          scope,
          "button",
          {
            type: "button",
            "aria-pressed": () => (i === moment() ? "true" : "false"),
            class: "work-db-moment-btn",
            "on:click": () => moment.set(i),
          },
          el(scope, "span", { class: "work-db-count" }, String(m.count)),
          el(scope, "span", { class: "work-db-date" }, m.date),
        ),
      ),
    ),
  );

  const envsGrid = el(
    scope,
    "div",
    {
      "aria-hidden": () => (moment() === 2 ? "true" : "false"),
      class: () =>
        moment() === 2 ? "work-db-envs is-hidden" : "work-db-envs",
    },
    ...ENVIRONMENTS.map((env) =>
      el(
        scope,
        "div",
        null,
        el(
          scope,
          "p",
          { class: "work-db-env-label" },
          () => `${env.name}, ${moment() === 0 ? env.before : env.after}`,
        ),
        el(
          scope,
          "div",
          { class: "work-db-track" },
          ...Array.from({ length: env.before }, (_, i) => {
            // Cada banco vai pro que sobrou: os primeiros pro primeiro, o resto pro segundo.
            const home = env.after === 1 || i < env.before / 2 ? 0 : 1;
            const stays =
              i === 0 || (env.after === 2 && i === env.before - 1);
            return el(scope, "span", {
              class: () =>
                moment() > 0 && !stays
                  ? "work-db-square is-gone"
                  : "work-db-square",
              style: {
                transform: () => {
                  const at = moment() === 0 ? i : home;
                  return `translateX(calc(${at} * var(--db-step)))`;
                },
                "transition-delay": `${i * 14}ms`,
              },
            });
          }),
        ),
      ),
    ),
  );

  const homesList = el(
    scope,
    "dl",
    {
      "aria-hidden": () => (moment() !== 2 ? "true" : "false"),
      class: () =>
        moment() === 2 ? "work-db-homes is-visible" : "work-db-homes",
    },
    ...HOMES.map(([what, where]) =>
      el(
        scope,
        "div",
        { class: "work-db-home-row" },
        el(scope, "dt", { class: "work-db-home-what" }, what),
        el(
          scope,
          "dd",
          { class: "work-db-home-where" },
          el(scope, "span", { "aria-hidden": "true", class: "work-db-arrow" }, "→ "),
          where,
        ),
      ),
    ),
  );

  return el(
    scope,
    "figure",
    { class: "work-databases" },
    momentsList,
    el(scope, "div", { class: "work-db-stage" }, envsGrid, homesList),
  );
}
