import { Scope, signal } from "@stratum/core";

export type Kind = "listen" | "raf" | "abort";

const LIMIT = 4;
const STAGGER_MS = 160;
const LEAVE_MS = 260;
const CALLS: Record<Kind, string> = {
  listen: 'listen(window, "pointermove")',
  raf: "raf(tick)",
  abort: "abortController()",
};

/**
 * O `Scope` do framework, com as entranhas à mostra. A ordem de saída não é encenada: cada recurso registra uma
 * limpeza, e a pilha anima na sequência em que o próprio `dispose()` as chamou.
 */
export function createScopeLab(owner: Scope) {
  const status = signal("");
  const failed = signal(false);
  const dead = signal(false);
  const stack = document.createElement("ol");
  stack.className = "stack";
  stack.setAttribute("aria-label", "Resources in the scope, oldest first");

  let demo = new Scope("demo", owner);
  let count = 0;
  let cleaned: HTMLLIElement[] = [];
  const timers = new Set<number>();
  owner.onCleanup(() => timers.forEach(clearTimeout));

  const later = (fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timers.delete(id);
      fn();
    }, ms);
    timers.add(id);
  };
  const say = (text: string, error = false) => {
    failed.set(error);
    status.set(text);
  };

  const own = (kind: Kind) => {
    if (timers.size > 0) return;
    if (!demo.disposed && count === LIMIT) return say("Four is the limit of this demo. Dispose the scope.");

    const row = document.createElement("li");
    row.dataset.kind = kind;
    const value = document.createElement("span");
    try {
      let n = 0;
      if (kind === "listen") {
        demo.listen(window, "pointermove", () => {
          value.textContent = `${++n} events`;
        });
        value.textContent = "0 events";
      } else if (kind === "raf") {
        demo.raf(() => {
          value.textContent = `${++n} frames`;
        });
        value.textContent = "0 frames";
      } else {
        demo.abortController();
        value.textContent = "live";
      }
      demo.onCleanup(() => cleaned.push(row));
    } catch (err) {
      return say(err instanceof Error ? err.message : String(err), true);
    }
    const call = document.createElement("span");
    call.textContent = CALLS[kind];
    row.append(call, value);
    stack.append(row);
    count++;
    say(count === 1 ? "1 live resource" : `${count} live resources`);
  };

  const fill = () => {
    demo = new Scope("demo", owner);
    count = 0;
    dead.set(false);
    stack.innerHTML = '<li class="floor"><span>new Scope("demo")</span></li>';
    for (const kind of ["abort", "raf", "listen"] as const) own(kind);
  };

  const toggle = () => {
    if (timers.size > 0) return;
    if (demo.disposed) return fill();
    cleaned = [];
    demo.dispose();
    say("Cleaning from the top down.");
    cleaned.forEach((row, i) => {
      later(() => row.classList.add("out"), i * STAGGER_MS);
      later(() => row.remove(), i * STAGGER_MS + LEAVE_MS);
    });
    later(() => {
      dead.set(true);
      say("0 live resources. Try to register another one.");
    }, cleaned.length * STAGGER_MS + LEAVE_MS);
  };

  fill();
  return { stack, status, failed, dead, own, toggle };
}
