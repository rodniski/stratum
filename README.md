# Stratum

A zero-VDOM, WebGPU-native TypeScript + Zig Wasm web framework and graphics engine built as a real-world proof for **RDNSK**.

## Layers

1. **Zig Wasm Kernel (`kernel/`)** — `wasm32-freestanding` zero-allocation physics, camera rig, spring channels, 3D pointer raycast, and runtime invariant checks (`stratum_verify_invariants`), exposed zero-copy via a 256-byte `FrameUniforms` block.
2. **Stratum Core + `.smx` Compiler (`packages/stratum/`)** — Custom non-JSX `.smx` single-file component format (`--- script ---`, `view { ... }`, `style { ... }`), deterministic `Scope` ownership (`Symbol.dispose`, LIFO cleanup, build-time unowned resource checks), fine-grained signals + `ensure` contracts, and History + View Transitions routing.
3. **WebGPU Compute + Neural Field (`packages/stratum/src/gpu/`, `src/neural/`)** — Native 1.18M SOG v2 Gaussian Splatting (living oil-painting shader with gaze clarity) + 3,072 architectural dust motes in WGSL Compute Shaders driven by a real 3-layer MLP (`8 → 16 → 16 → 4`, SiLU + Tanh) evaluated per particle on the GPU, with native `.safetensors` / JSON weight import-export and live browser SGD training.
4. **RDNSK App (`apps/rdnsk/`)** — Built 100% on Stratum + `.smx` (zero React, zero Three.js, zero GSAP/Lenis), running on port `4000` for side-by-side comparison with Castalia on port `3000`.

## Commands

```bash
bun install
bun run test         # Zig kernel tests + Stratum core/.smx/neural tests
bun run typecheck    # TypeScript strict check
bun run dev          # Builds Zig Wasm kernel and starts RDNSK on http://localhost:4000
bun run build        # Production build (Wasm + Vite bundle)
```
