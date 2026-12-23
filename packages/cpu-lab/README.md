# CPU lab

Three copies of `apps/rdnsk` that draw the stone hall on a PC without a GPU. The depth warp won, and it is now what Stratum
itself shows when there is no GPU: `packages/stratum/src/cpu/depth-warp.ts`. Open `apps/rdnsk` with `?cpu` to see it on any PC.

 They share the interface, the camera kernel
and this package, and differ only in the renderer. The original app is untouched and keeps running on port `4000`.

| App | Port | How it draws |
| --- | --- | --- |
| `apps/rdnsk-warp` | 4001 | The WebGPU splats on a software adapter, with an adaptive splat budget and render scale |
| `apps/rdnsk-zig-cpu` | 4002 | 80k merged splats projected, sorted and blended by `kernel/src/splat_cpu.zig` (simd128, 0 to 8 workers) |
| `apps/rdnsk-depth-cpu` | 4003 | The painted photo moved in depth by `kernel/src/depth_warp.zig`, with a second layer behind every edge |

Press `N` in any of them for the frame rate, the cost per frame, the internal resolution and the live controls.

```bash
bun run dev:warp        # 4001
bun run dev:zig-cpu     # 4002
bun run dev:depth-cpu   # 4003
bun run build:cpu       # all three
bun run build:cpu-assets [lod] [depth]   # only when spring.sog changes
```

Chrome does not offer a software WebGPU adapter by default: `forceFallbackAdapter` returns `null`, and `rdnsk-warp` then
runs its LOD on the GPU and says so in the drawer. To run it on the CPU, start Chrome with
`--use-webgpu-adapter=swiftshader --enable-unsafe-webgpu`.

## Measured on 2026-12-22, before the soft edges

Chromium 153 headless at 1440×900 on a Ryzen 7 5700G, with the camera always moving. Other apps were using the PC, so read
the numbers as a floor. The CPU runs use `--disable-gpu`, and "4 threads" and "2 threads" pin the browser to 2 cores and
1 core. "Cores" is the CPU time of every browser process per second. SSIM compares each pose with the original on the GPU.

| | Poster (today's fallback) | WARP LOD | Zig splat | Depth-Warp |
| --- | --- | --- | --- | --- |
| Images per second, 16 threads | static | 2 to 3 | 53 | 60 |
| Images per second, 4 threads | static | not measured | 33 | 60 |
| Images per second, 2 threads | static | not measured | 15 | 59 |
| Cores used, still / moving (16 threads) | 0.8 / 0.8 | 12.5 / 13.7 | 1.1 / 3.6 | 0.7 / 1.7 |
| Internal resolution it settled on | none | 360×225 | 452×283 | 604×378 |
| SSIM in the four poses | does not follow the camera | 0.20 to 0.30 | 0.62 to 0.64 | 0.63 to 0.85 |

The untouched app forced onto the software adapter used 13 cores and presented no frame in 5 seconds.

## The depth warp after the soft edges

The table above is from the first version, whose outlines were torn. The current one splits the painting offline in two
layers, `spring-front.jpg` with the real transparency of every brushstroke (`spring-matte.bin`) and `spring-behind.jpg`, and
composites them. It costs more per frame. When the camera stops, the picture is redrawn once up to two sizes larger.

Measured with the PC locked and Windows holding the processor at 2.4 of its 3.8 GHz, camera always moving, 452×283: 13 to
16 ms per frame, 42 to 47 images per second with 16 or 4 threads and 36 with 2. Not measured again at full clock.

## What is worth knowing

- `spring.sog` came from SHARP: 768 × 768 × 2 splats, one layer for the photo and one for what is behind it. The LOD merges
  neighbors instead of picking the largest ones, and the depth copy uses the second layer to fill what an edge uncovers.
- The depth map is seen from the photo's camera (the origin), not from pose 0, which sits 5 cm behind it with a 1.04 zoom.
- In Zig, `@min` and `@max` on vectors become scalar `fminf`/`fmaxf` calls in Wasm. Using `@select` made the pixel loop
  about 3 times faster.
- Workers keep their own Wasm memory and return finished bands, so nothing here needs `SharedArrayBuffer` or COOP/COEP.
- The neural dust is off in the three copies.
