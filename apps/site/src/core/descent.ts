import { type Scope, type Signal, ZigKernel } from "@stratum/core";
import { FRAGMENT, VERTEX } from "./core-shader";

/** Mola do kernel Zig que carrega a câmera. As outras ficam livres pra demonstração da página. */
export const CAMERA_SPRING = 0;
export const LAYERS = ["view", "signals", "scope", "kernel", "gpu"] as const;

interface Pose {
  x: number;
  radius: number;
  top: number;
  unit: number;
}

export interface Descent {
  canvas: HTMLCanvasElement;
  /** Destaca uma camada na primeira dobra; -1 solta. */
  highlight(layer: number): void;
  /** Liga o arrasto que gira o testemunho a um elemento. */
  spinWith(surface: HTMLElement): void;
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const smooth = (t: number) => t * t * (3 - 2 * t);

function createPainter(scope: Scope, canvas: HTMLCanvasElement) {
  const gl = canvas.getContext("webgl", { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) return null;
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    return shader;
  };
  const vs = compile(gl.VERTEX_SHADER, VERTEX);
  const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
  const program = gl.createProgram();
  if (!vs || !fs || !program) return null;
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.bindAttribLocation(program, 0, "a");
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);

  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  scope.onCleanup(() => gl.getExtension("WEBGL_lose_context")?.loseContext());

  const at = (name: string) => gl.getUniformLocation(program, name);
  const u = { res: at("res"), pose: at("pose"), rot: at("rot"), pick: at("pick"), dim: at("dim"), fade: at("fade") };

  return (pose: Pose, dpr: number, rot: number, pick: number, dim: number, fade: number) => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.uniform2f(u.res, canvas.width, canvas.height);
    gl.uniform4f(u.pose, pose.x * dpr, pose.radius * dpr, pose.top * dpr, pose.unit * dpr);
    gl.uniform1f(u.rot, rot);
    gl.uniform1f(u.pick, pick);
    gl.uniform1f(u.dim, dim);
    gl.uniform1f(u.fade, fade);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}

/**
 * A descida: o scroll vira profundidade (0 na primeira dobra, 1 a 5 em cada camada, 6 na saída), o kernel Zig
 * amortece esse número com uma mola, e o shader desenha o testemunho naquela altura.
 */
export function createDescent(scope: Scope, kernel: Signal<ZigKernel | null>): Descent {
  const canvas = document.createElement("canvas");
  canvas.className = "core-canvas";
  canvas.setAttribute("aria-hidden", "true");
  let paint = createPainter(scope, canvas);
  if (!paint) canvas.hidden = true;
  // `no-core` tira do CSS o que só existia pra mostrar o núcleo: a janela entre as camadas e a superfície de arrasto.
  document.documentElement.classList.toggle("no-core", !paint);
  scope.onCleanup(() => document.documentElement.classList.remove("no-core"));

  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  let width = 0;
  let height = 0;
  let dpr = 1;
  let marks: number[] = [];
  let depth = 0;
  let spin = 0;
  let spinVelocity = 0;
  let dragging = false;
  let pick = 0;
  let dim = 0;
  let wantDim = 0;
  let drawn = "";

  // Roda em todo resize e quando o body muda de altura. O buffer só é realocado quando o tamanho muda, porque atribuir
  // width ou height limpa o quadro e o núcleo piscaria. O quadro é sempre redesenhado: a pose depende do tamanho em px
  // CSS e do DPR, e o zoom do navegador muda os dois sem mudar o buffer. As marcas também: as seções mudam de lugar.
  const measure = () => {
    width = document.documentElement.clientWidth;
    // `lvh` do CSS: a barra do navegador no celular não pode redimensionar o canvas no meio do scroll.
    height = canvas.clientHeight || innerHeight;
    dpr = Math.min(devicePixelRatio || 1, 1.5);
    const w = Math.round(width * dpr);
    const h = Math.round(height * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    drawn = "";
    const narrow = width <= 860;
    marks = [0];
    for (const id of LAYERS) {
      const box = document.getElementById(id)?.getBoundingClientRect();
      if (!box) return;
      const top = box.top + scrollY;
      // No celular a camada aparece na janela acima do texto; no desktop, ao lado dele.
      marks.push(narrow ? top + height * 0.2 - height * 0.32 : top + box.height / 2 - height / 2);
    }
    marks.push((marks[5] ?? 0) + height);
  };

  const readDepth = (): number => {
    const y = scrollY;
    for (let i = 1; i < marks.length; i++) {
      const from = marks[i - 1] ?? 0;
      const to = marks[i] ?? 0;
      if (y < to) return i - 1 + clamp((y - from) / Math.max(1, to - from), 0, 1);
    }
    return marks.length - 1;
  };

  const poseAt = (d: number): Pose => {
    const narrow = width <= 860;
    const heroRadius = narrow ? Math.min(width * 0.34, 170) : clamp(width * 0.125, 115, 185);
    const hero: Pose = narrow
      ? { x: width / 2, radius: heroRadius, top: height * 0.6, unit: heroRadius * 0.92 }
      : { x: width - Math.max(56, (width - 1360) / 2 + 56) - heroRadius, radius: heroRadius, top: -heroRadius * 0.35, unit: (height * 0.92 + heroRadius * 0.42) / 5 };
    const radius = narrow ? width * 0.47 : Math.min(width * 0.27, height * 0.52);
    const unit = Math.max(radius * 0.92, height * (narrow ? 0.24 : 0.5));
    const centre = height * (narrow ? 0.32 : 0.5);
    const layer = Math.max(0, d - 1);
    const stage: Pose = {
      x: narrow ? width / 2 : width - radius * 0.92,
      radius,
      top: centre - (layer + 0.5) * unit - radius * 0.1,
      unit,
    };
    const t = smooth(clamp(d, 0, 1));
    return {
      x: lerp(hero.x, stage.x, t),
      radius: lerp(hero.radius, stage.radius, t),
      top: lerp(hero.top, stage.top, t),
      unit: lerp(hero.unit, stage.unit, t),
    };
  };

  // O celular pode derrubar o contexto com a aba em segundo plano. preventDefault pede a volta; ao voltar, o programa é
  // refeito e o próximo quadro redesenha.
  scope.listen(canvas, "webglcontextlost", (e) => e.preventDefault());
  scope.listen(canvas, "webglcontextrestored", () => {
    paint = createPainter(scope, canvas);
    canvas.hidden = !paint;
    drawn = "";
    document.documentElement.classList.toggle("no-core", !paint);
  });

  scope.listen(window, "resize", measure);
  const observer = scope.own(new ResizeObserver(measure));
  observer.observe(document.body);

  scope.raf((dt) => {
    const zig = kernel.peek();
    const target = calm.matches ? Math.round(readDepth()) : readDepth();
    if (zig) {
      zig.setReducedMotion(calm.matches);
      zig.setSpringTarget(CAMERA_SPRING, target);
      zig.step(dt);
      depth = zig.getSpringValue(CAMERA_SPRING);
    } else {
      depth = target;
    }

    if (!dragging) {
      spin += spinVelocity * dt;
      spinVelocity *= Math.exp(-dt * 2.6);
      if (Math.abs(spinVelocity) < 0.003) spinVelocity = 0;
    }
    dim += (wantDim - dim) * (calm.matches ? 1 : Math.min(1, dt * 11));
    if (Math.abs(wantDim - dim) < 0.004) dim = wantDim;

    // Broca: descer gira. Parado, nada muda e nada é redesenhado.
    const rot = 0.55 + spin + (calm.matches ? 0 : depth * 0.8);
    const fade = clamp(6 - depth, 0, 1);
    const key = `${depth.toFixed(4)}|${rot.toFixed(4)}|${dim.toFixed(3)}|${pick}`;
    if (!paint || key === drawn) return;
    drawn = key;
    paint(poseAt(depth), dpr, rot, pick, dim * clamp(1 - depth * 2, 0, 1), fade);
  });

  return {
    canvas,
    highlight(layer) {
      if (layer >= 0) pick = layer;
      wantDim = layer >= 0 ? 1 : 0;
    },
    spinWith(surface) {
      let pointer = -1;
      let lastX = 0;
      let lastTime = 0;
      scope.listen(surface, "pointerdown", (e) => {
        if (dragging) return;
        dragging = true;
        pointer = e.pointerId;
        lastX = e.clientX;
        lastTime = e.timeStamp;
        spinVelocity = 0;
        surface.setPointerCapture(pointer);
      });
      scope.listen(surface, "pointermove", (e) => {
        if (!dragging || e.pointerId !== pointer) return;
        const delta = -(e.clientX - lastX) / poseAt(0).radius;
        spin += delta;
        spinVelocity = clamp((delta * 1000) / Math.max(1, e.timeStamp - lastTime), -6, 6);
        lastX = e.clientX;
        lastTime = e.timeStamp;
      });
      const release = (e: PointerEvent) => {
        if (e.pointerId !== pointer) return;
        if (e.timeStamp - lastTime > 80) spinVelocity = 0;
        dragging = false;
        pointer = -1;
      };
      scope.listen(surface, "pointerup", release);
      scope.listen(surface, "pointercancel", release);
    },
  };
}
