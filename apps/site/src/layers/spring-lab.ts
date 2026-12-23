import { type Scope, type Signal, signal, type ZigKernel } from "@stratum/core";

const X = 1;
const Y = 2;

/** Um disco preso a duas molas do kernel. Arrastar move o alvo; soltar devolve o alvo ao centro. */
export function createSpringLab(scope: Scope, kernel: Signal<ZigKernel | null>) {
  const stiffness = signal(180);
  const damping = signal(9);
  const micros = signal("");
  const kilobytes = signal("16");

  const field = document.createElement("div");
  field.className = "spring-field";
  field.innerHTML = '<i class="spring-home"></i>';
  const disc = document.createElement("button");
  disc.type = "button";
  disc.className = "spring-disc";
  disc.setAttribute("aria-label", "Pull the disc. Arrow keys push it.");
  field.append(disc);

  scope.onCleanup(() => kernel.peek()?.setSpringTarget(X, 0));
  kernel.subscribe(scope, (zig) => {
    if (zig) kilobytes.set((zig.telemetry.wasmBytes / 1024).toFixed(0));
  });

  let pointer = -1;
  let startX = 0;
  let startY = 0;
  let visible = false;
  let nextReport = 0;

  const aim = (x: number, y: number) => {
    const zig = kernel.peek();
    zig?.setSpringTarget(X, x);
    zig?.setSpringTarget(Y, y);
  };
  const bound = (v: number, size: number) => Math.max(-size / 2 + 36, Math.min(size / 2 - 36, v));

  scope.listen(disc, "pointerdown", (e) => {
    if (pointer !== -1) return;
    pointer = e.pointerId;
    startX = e.clientX;
    startY = e.clientY;
    disc.setPointerCapture(pointer);
  });
  scope.listen(disc, "pointermove", (e) => {
    if (e.pointerId !== pointer) return;
    aim(bound(e.clientX - startX, field.clientWidth), bound(e.clientY - startY, field.clientHeight));
  });
  const release = (e: PointerEvent) => {
    if (e.pointerId !== pointer) return;
    pointer = -1;
    aim(0, 0);
  };
  scope.listen(disc, "pointerup", release);
  scope.listen(disc, "pointercancel", release);

  const push: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  };
  scope.listen(disc, "keydown", (e) => {
    const way = push[e.key];
    if (!way) return;
    e.preventDefault();
    aim(bound(way[0] * 999, field.clientWidth), bound(way[1] * 999, field.clientHeight));
  });
  scope.listen(disc, "keyup", (e) => {
    if (push[e.key]) aim(0, 0);
  });
  scope.listen(disc, "blur", () => aim(0, 0));

  const observer = scope.own(
    new IntersectionObserver(([entry]) => {
      visible = entry?.isIntersecting ?? false;
    }),
  );
  observer.observe(field);

  // Quem dá o passo do kernel é a descida, uma vez por quadro. Aqui só se lê o resultado.
  scope.raf((_dt, now) => {
    const zig = kernel.peek();
    if (!zig || !visible) return;
    zig.configSpring(X, stiffness.peek(), damping.peek());
    zig.configSpring(Y, stiffness.peek(), damping.peek());
    disc.style.transform = `translate(${zig.getSpringValue(X).toFixed(2)}px, ${zig.getSpringValue(Y).toFixed(2)}px)`;
    if (now > nextReport) {
      nextReport = now + 500;
      micros.set(zig.telemetry.avgStepMicros.toFixed(1));
    }
  });

  return { field, stiffness, damping, micros, kilobytes };
}
