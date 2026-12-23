import type { Scope } from "@stratum/core";

/**
 * Stratum Architectural Paint-Stroke Reveal:
 *
 * Reveals any live interactive work object as if it were drafted and painted
 * right onto the canvas in front of the viewer:
 *   1) Line-by-line hairline drafting strokes trace the outer silhouette & axes
 *      in warm antique gold (`stroke-dashoffset` staggered by stroke).
 *   2) Five overlapping organic dry-brush strokes (SVG mask with subtle bristle
 *      turbulence) sweep across the surface, painting the live interactive object
 *      into solid reality stroke by stroke.
 *   3) Once painted (~920ms), the mask and drafting overlay cleanly unmount so
 *      the live DOM/canvas object runs at 100% native sharpness with zero filter cost.
 */

const SVG_NS = "http://www.w3.org/2000/svg";
let revealUid = 0;

function svgEl<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number>,
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

export function createPaintReveal(
  scope: Scope,
  content: HTMLElement,
): HTMLElement {
  const host = document.createElement("div");
  host.className = "paint-reveal-host";

  const surface = document.createElement("div");
  surface.className = "paint-reveal-surface";
  surface.appendChild(content);
  host.appendChild(surface);

  const reduced =
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

  if (reduced) {
    return host;
  }

  const uid = `pr-${++revealUid}`;
  const filterId = `${uid}-bristle`;
  const maskId = `${uid}-mask`;

  // Hidden SVG defs holding the bristle turbulence filter + 5 animated dry-brush mask strokes
  const defsSvg = svgEl("svg", {
    class: "paint-reveal-defs",
    "aria-hidden": "true",
    width: 0,
    height: 0,
  });

  const defs = svgEl("defs", {});

  // Subtle organic bristle displacement on the mask stroke edges (gives genuine brush texture!)
  const filter = svgEl("filter", {
    id: filterId,
    x: "-15%",
    y: "-15%",
    width: "130%",
    height: "130%",
  });
  filter.appendChild(
    svgEl("feTurbulence", {
      type: "fractalNoise",
      baseFrequency: "0.032 0.14",
      numOctaves: 3,
      seed: (revealUid * 17) % 97,
      result: "noise",
    }),
  );
  filter.appendChild(
    svgEl("feDisplacementMap", {
      in: "SourceGraphic",
      in2: "noise",
      scale: 16,
      xChannelSelector: "R",
      yChannelSelector: "G",
    }),
  );
  defs.appendChild(filter);

  // objectBoundingBox mask in [0..1] x [0..1] (uses 100x100 viewBox via maskContentUnits)
  const mask = svgEl("mask", {
    id: maskId,
    maskUnits: "objectBoundingBox",
    maskContentUnits: "objectBoundingBox",
  });
  mask.appendChild(
    svgEl("rect", { x: 0, y: 0, width: 1, height: 1, fill: "black" }),
  );

  const brushGroup = svgEl("g", { filter: `url(#${filterId})` });

  // Five sweeping diagonal/horizontal oil-brush passes covering 100% of the bounding box
  const brushStrokes: { d: string; width: number; delayMs: number; durMs: number }[] = [
    { d: "M -0.15 0.14 Q 0.45 0.04 1.15 0.18", width: 0.34, delayMs: 80, durMs: 340 },
    { d: "M 1.15 0.38 Q 0.55 0.48 -0.15 0.34", width: 0.36, delayMs: 180, durMs: 350 },
    { d: "M -0.15 0.62 Q 0.48 0.52 1.15 0.66", width: 0.36, delayMs: 280, durMs: 360 },
    { d: "M 1.15 0.86 Q 0.52 0.94 -0.15 0.82", width: 0.38, delayMs: 380, durMs: 360 },
    // Final broad glaze pass ensuring 100% solid coverage across every corner
    { d: "M -0.15 0.50 L 1.15 0.50", width: 1.35, delayMs: 520, durMs: 280 },
  ];

  for (const st of brushStrokes) {
    const path = svgEl("path", {
      d: st.d,
      fill: "none",
      stroke: "white",
      "stroke-width": st.width,
      "stroke-linecap": "round",
      pathLength: 1,
    });
    path.style.strokeDasharray = "1.05";
    path.style.strokeDashoffset = "1.05";
    path.style.transition = `stroke-dashoffset ${st.durMs}ms cubic-bezier(0.22, 0.8, 0.25, 1) ${st.delayMs}ms`;
    brushGroup.appendChild(path);
  }

  mask.appendChild(brushGroup);
  defs.appendChild(mask);
  defsSvg.appendChild(defs);
  host.appendChild(defsSvg);

  // Visible architectural line-by-line drafting overlay (traces contour & hairlines, then fades out)
  const draftSvg = svgEl("svg", {
    class: "paint-reveal-draft",
    viewBox: "0 0 100 100",
    preserveAspectRatio: "none",
    "aria-hidden": "true",
  });

  const draftLines: { d: string; delayMs: number; durMs: number; opacity: number }[] = [
    // Top rule left -> right
    { d: "M 1 1 L 99 1", delayMs: 0, durMs: 240, opacity: 0.55 },
    // Left vertical axis top -> bottom
    { d: "M 1 1 L 1 99", delayMs: 55, durMs: 240, opacity: 0.45 },
    // Bottom rule left -> right
    { d: "M 1 99 L 99 99", delayMs: 110, durMs: 250, opacity: 0.5 },
    // Right vertical edge top -> bottom
    { d: "M 99 1 L 99 99", delayMs: 155, durMs: 240, opacity: 0.4 },
    // Subtle inner diagonal construction trace (classic drafting line)
    { d: "M 6 94 L 94 6", delayMs: 90, durMs: 320, opacity: 0.22 },
  ];

  for (const dl of draftLines) {
    const p = svgEl("path", {
      d: dl.d,
      fill: "none",
      stroke: "rgba(214, 174, 94, 0.85)",
      "stroke-width": 0.45,
      "vector-effect": "non-scaling-stroke",
      pathLength: 1,
    });
    p.style.opacity = String(dl.opacity);
    p.style.strokeDasharray = "1.02";
    p.style.strokeDashoffset = "1.02";
    p.style.transition = `stroke-dashoffset ${dl.durMs}ms cubic-bezier(0.2, 0.85, 0.3, 1) ${dl.delayMs}ms`;
    draftSvg.appendChild(p);
  }
  host.appendChild(draftSvg);

  // Apply SVG mask immediately before first paint
  surface.style.mask = `url(#${maskId})`;
  surface.style.webkitMask = `url(#${maskId})`;

  // Trigger transitions on next animation frame
  let raf2 = 0;
  const raf1 = requestAnimationFrame(() => {
    if (scope.disposed) return;
    raf2 = requestAnimationFrame(() => {
      if (scope.disposed) return;
      for (const child of Array.from(brushGroup.children)) {
        (child as SVGPathElement).style.strokeDashoffset = "0";
      }
      for (const child of Array.from(draftSvg.children)) {
        (child as SVGPathElement).style.strokeDashoffset = "0";
      }
    });
  });

  // Dissolve drafting lines cleanly as the painted surface solidifies
  const fadeTimer = window.setTimeout(() => {
    if (scope.disposed) return;
    draftSvg.classList.add("is-fading");
  }, 460);

  // Unmount mask & SVG overlays once the reveal finishes -> 100% native crispness
  const doneTimer = window.setTimeout(() => {
    if (scope.disposed) return;
    surface.style.mask = "";
    surface.style.webkitMask = "";
    draftSvg.remove();
    defsSvg.remove();
  }, 940);

  scope.onCleanup(() => {
    cancelAnimationFrame(raf1);
    cancelAnimationFrame(raf2);
    window.clearTimeout(fadeTimer);
    window.clearTimeout(doneTimer);
  });

  return host;
}
