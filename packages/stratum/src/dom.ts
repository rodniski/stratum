import { effect } from "./reactivity";
import type { Scope } from "./scope";

/**
 * Surgical Native DOM Runtime — Zero VDOM, Zero React.
 * Compiles `.rdnk` templates directly into direct DOM mutations owned by a Scope.
 */

export type Child =
  | Node
  | string
  | number
  | boolean
  | null
  | undefined
  | (() => unknown)
  | Child[];

export interface ElementProps {
  class?: string | (() => string);
  id?: string;
  [key: string]: unknown;
}

let domMutationCount = 0;

export function getDomMutationCount(): number {
  return domMutationCount;
}

export function resetDomMutationCount(): void {
  domMutationCount = 0;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  scope: Scope,
  tag: K,
  props?: ElementProps | null,
  ...children: Child[]
): HTMLElementTagNameMap[K];
export function el(
  scope: Scope,
  tag: string,
  props?: ElementProps | null,
  ...children: Child[]
): HTMLElement;
export function el(
  scope: Scope,
  tag: string,
  props?: ElementProps | null,
  ...children: Child[]
): HTMLElement {
  const node = document.createElement(tag);
  domMutationCount++;

  if (props) {
    for (const [key, val] of Object.entries(props)) {
      if (val === undefined || val === null) continue;

      if (key.startsWith("on:") || key.startsWith("@")) {
        const eventName = key.startsWith("on:") ? key.slice(3) : key.slice(1);
        if (typeof val === "function") {
          scope.listen(node, eventName, val as EventListener);
        }
        continue;
      }

      if (key === "ref" && typeof val === "function") {
        (val as (el: HTMLElement) => void)(node);
        continue;
      }

      if (key === "class") {
        if (typeof val === "function") {
          effect(scope, () => {
            node.className = String((val as () => unknown)() ?? "");
            domMutationCount++;
          });
        } else {
          node.className = String(val);
        }
        continue;
      }

      if (key === "style" && typeof val === "object") {
        for (const [prop, styleVal] of Object.entries(
          val as Record<string, unknown>,
        )) {
          if (typeof styleVal === "function") {
            effect(scope, () => {
              node.style.setProperty(prop, String((styleVal as () => unknown)()));
              domMutationCount++;
            });
          } else if (styleVal !== undefined && styleVal !== null) {
            node.style.setProperty(prop, String(styleVal));
          }
        }
        continue;
      }

      if (typeof val === "function") {
        effect(scope, () => {
          applyAttr(node, key, (val as () => unknown)());
        });
      } else {
        applyAttr(node, key, val);
      }
    }
  }

  for (const child of children) {
    appendChild(scope, node, child);
  }

  return node;
}

function applyAttr(node: HTMLElement, key: string, value: unknown): void {
  domMutationCount++;
  if (value === false || value === null || value === undefined) {
    node.removeAttribute(key);
    if (key in node && typeof (node as unknown as Record<string, unknown>)[key] === "boolean") {
      (node as unknown as Record<string, unknown>)[key] = false;
    }
    return;
  }
  if (value === true) {
    node.setAttribute(key, "");
    if (key in node && typeof (node as unknown as Record<string, unknown>)[key] === "boolean") {
      (node as unknown as Record<string, unknown>)[key] = true;
    }
    return;
  }
  if (key === "value" && "value" in node) {
    (node as HTMLInputElement).value = String(value);
  }
  node.setAttribute(key, String(value));
}

function appendChild(scope: Scope, parent: Node, child: Child): void {
  if (child === null || child === undefined || typeof child === "boolean") return;

  if (Array.isArray(child)) {
    for (const c of child) appendChild(scope, parent, c);
    return;
  }

  if (child instanceof Node) {
    parent.appendChild(child);
    domMutationCount++;
    return;
  }

  if (typeof child === "function") {
    const anchor = document.createComment("s");
    parent.appendChild(anchor);
    let currentNodes: Node[] = [];
    let branchScope: Scope | null = null;

    effect(scope, () => {
      const value = (child as () => unknown)();

      // Fast path: primitive text update without replacing nodes
      if (
        (typeof value === "string" || typeof value === "number") &&
        currentNodes.length === 1 &&
        currentNodes[0] instanceof Text
      ) {
        const nextText = String(value);
        if (currentNodes[0].data !== nextText) {
          currentNodes[0].data = nextText;
          domMutationCount++;
        }
        return;
      }

      // Tear down previous dynamic branch cleanly
      if (branchScope) {
        branchScope.dispose();
        branchScope = null;
      }
      for (const n of currentNodes) {
        n.parentNode?.removeChild(n);
        domMutationCount++;
      }
      currentNodes = [];

      if (value === null || value === undefined || typeof value === "boolean") {
        return;
      }

      if (value instanceof Node) {
        anchor.parentNode?.insertBefore(value, anchor);
        currentNodes = [value];
        domMutationCount++;
        return;
      }

      if (Array.isArray(value)) {
        const frag = document.createDocumentFragment();
        const added: Node[] = [];
        for (const item of value) {
          if (item instanceof Node) {
            frag.appendChild(item);
            added.push(item);
          } else if (item !== null && item !== undefined && typeof item !== "boolean") {
            const t = document.createTextNode(String(item));
            frag.appendChild(t);
            added.push(t);
          }
        }
        anchor.parentNode?.insertBefore(frag, anchor);
        currentNodes = added;
        domMutationCount += added.length;
        return;
      }

      const textNode = document.createTextNode(String(value));
      anchor.parentNode?.insertBefore(textNode, anchor);
      currentNodes = [textNode];
      domMutationCount++;
    });
    return;
  }

  const textNode = document.createTextNode(String(child));
  parent.appendChild(textNode);
  domMutationCount++;
}

/** Inject a scoped stylesheet owned by the component scope. */
export function mountStyle(scope: Scope, id: string, css: string): void {
  if (typeof document === "undefined") return;
  const existing = document.getElementById(id);
  if (existing) return;
  const style = document.createElement("style");
  style.id = id;
  style.textContent = css;
  document.head.appendChild(style);
  scope.onCleanup(() => style.remove());
}

/** Mount a Stratum root component into a container and return its owning Scope. */
export function mount(
  container: HTMLElement,
  factory: (scope: Scope) => Node | Node[],
  scope: Scope,
): Scope {
  container.replaceChildren();
  const out = factory(scope);
  if (Array.isArray(out)) {
    for (const node of out) container.appendChild(node);
  } else {
    container.appendChild(out);
  }
  scope.onCleanup(() => container.replaceChildren());
  return scope;
}
