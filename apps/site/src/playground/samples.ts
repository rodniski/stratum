// Fica fora do `.smx` porque o compilador reescreve toda linha que começa com `state`, até dentro de um texto.
export const CORE_SAMPLE = `---
state depth = 0
derived label = depth() === 1 ? "layer" : "layers"
ensure depth() >= 0

const drill = () => depth.set((n) => n + 1);
---

view {
  div.core {
    button.drill(@click=drill) "Drill"
    p.depth {{ depth() + " " + label() }}
  }
}`;
