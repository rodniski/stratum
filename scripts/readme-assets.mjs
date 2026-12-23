// Grava as imagens do README a partir do site rodando, então elas nunca mostram algo que o código não faz.
//
//   bun run site                        (em outro terminal)
//   bunx playwright install chromium
//   bun add --no-save playwright && node scripts/readme-assets.mjs
//
// Sai em docs/assets: hero.webp (animado), hero.png (parado), field.webp. E o og.png do site.
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import sharp from "sharp";

const root = resolve(import.meta.dirname, "..");
const { chromium } = createRequire(process.env.PLAYWRIGHT_FROM ?? import.meta.url)("playwright");
const out = resolve(root, "docs/assets");
const site = "http://localhost:4100/stratum/";
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  args: ["--use-angle=d3d11", "--enable-gpu", "--enable-unsafe-webgpu", "--ignore-gpu-blocklist", "--use-webgpu-adapter=swiftshader"],
});

const animate = (frames, delay, quality) =>
  sharp(frames, { join: { animated: true } }).webp({ quality, effort: 5, loop: 0, delay: frames.map(() => delay) });

/** Um cartaz com o testemunho à direita. `draw(t)` desenha qualquer instante do laço, de 0 a 1. */
async function poster(width, height) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.goto(site);
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(async ([w, h]) => {
    const { VERTEX, FRAGMENT } = await import("/stratum/src/core/core-shader.ts");
    const mark = document.querySelector(".mark svg").outerHTML;
    const style = document.createElement("style");
    style.textContent = `
      .poster { position: fixed; inset: 0; z-index: 99; background: #15191c; }
      .poster canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
      .poster .copy { position: absolute; left: 5.5%; bottom: 13%; }
      .poster .brand { position: absolute; left: 5.5%; top: 12%; display: flex; gap: .7rem; align-items: center; }
      .poster .brand svg { width: 2.1rem; color: #e5738a; } .poster .word { font-size: 1.6rem; }
      .poster h1 { font-size: ${w * 0.052}px; } .poster p { font-size: ${w * 0.0172}px; color: #a5b0b6; margin-top: 1.1rem; }
      .poster .tilt, .poster .cap { animation: none !important; }`;
    document.head.append(style);
    const poster = document.createElement("div");
    poster.className = "poster";
    poster.innerHTML = `<canvas></canvas><div class="brand">${mark}<span class="word">Stratum</span></div>
      <div class="copy"><h1><span>Everything</span><span>has an owner.</span></h1>
      <p>A web framework in Zig and TypeScript, with no virtual DOM.</p></div>`;
    document.body.append(poster);
    const canvas = poster.querySelector("canvas");
    canvas.width = w;
    canvas.height = h;
    const gl = canvas.getContext("webgl", { premultipliedAlpha: true, preserveDrawingBuffer: true });
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(program, "a");
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    const at = (name) => gl.getUniformLocation(program, name);
    window.draw = (t) => {
      // Desce e volta enquanto dá uma volta inteira: o último quadro encaixa no primeiro.
      const radius = w * 0.17;
      const unit = radius * 0.92;
      const depth = 0.5 - 0.5 * Math.cos(t * Math.PI * 2);
      const top = h * 0.2 - depth * (unit * 5 + radius * 0.3 - h * 0.62);
      gl.uniform2f(at("res"), w, h);
      gl.uniform4f(at("pose"), w * 0.79, radius, top, unit);
      gl.uniform1f(at("rot"), 0.55 + t * Math.PI * 2);
      gl.uniform1f(at("pick"), 0);
      gl.uniform1f(at("dim"), 0);
      gl.uniform1f(at("fade"), 1);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
  }, [width, height]);
  return { page, shot: async (t) => { await page.evaluate((v) => window.draw(v), t); return page.screenshot(); } };
}

const FRAMES = 140;
const hero = await poster(1200, 520);
const frames = [];
for (let i = 0; i < FRAMES; i++) frames.push(await hero.shot(i / FRAMES));
await sharp(frames[0]).png({ palette: true, quality: 90 }).toFile(resolve(out, "hero.png"));
await animate(frames, 60, 62).toFile(resolve(out, "hero.webp"));
await hero.page.close();

const og = await poster(1200, 630);
await sharp(await og.shot(0.12)).png({ palette: true, quality: 92 }).toFile(resolve(root, "apps/site/public/og.png"));
await og.page.close();

// O campo neural antes, durante e depois do treino.
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto(site);
const field = page.locator(".field-canvas");
await field.evaluate((node) => node.scrollIntoView({ block: "center", behavior: "instant" }));
await page.waitForTimeout(2500);
const training = [];
for (let i = 0; i < 52; i++) {
  if (i === 10) await page.click("text=Train a swirl");
  training.push(await sharp(await field.screenshot()).resize(528, 330, { fit: "fill" }).png().toBuffer());
}
await animate(training, 110, 34).toFile(resolve(out, "field.webp"));
await browser.close();
