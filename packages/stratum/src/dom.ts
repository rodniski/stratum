import { effect } from "./reactivity";
import type { Scope } from "./scope";

/**
 * Surgical Native DOM Runtime — Zero VDOM, Zero React.
 * Compiles `.smx` templates directly into direct DOM mutations owned by a Scope.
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

export function appendChild(scope: Scope, parent: Node, child: Child): void {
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
    let text: Text | null = null;
    // Anything that is not plain text lives between `start` and `anchor`, with a scope of its own.
    let branch: { scope: Scope; start: Comment } | null = null;

    effect(scope, () => {
      const value = (child as () => unknown)();

      // Fast path: primitive text update without replacing nodes
      if (text && (typeof value === "string" || typeof value === "number")) {
        const next = String(value);
        if (text.data !== next) {
          text.data = next;
          domMutationCount++;
        }
        return;
      }

      if (text) {
        text.remove();
        text = null;
        domMutationCount++;
      }
      if (branch) {
        branch.scope.dispose();
        while (branch.start.nextSibling && branch.start.nextSibling !== anchor) {
          branch.start.nextSibling.remove();
          domMutationCount++;
        }
        branch.start.remove();
        branch = null;
      }
      if (value === null || value === undefined || typeof value === "boolean") return;

      if (typeof value === "string" || typeof value === "number") {
        text = document.createTextNode(String(value));
        anchor.parentNode?.insertBefore(text, anchor);
        domMutationCount++;
        return;
      }

      branch = { scope: scope.child("branch"), start: document.createComment("branch") };
      const content = document.createDocumentFragment();
      content.appendChild(branch.start);
      appendChild(branch.scope, content, value as Child);
      anchor.parentNode?.insertBefore(content, anchor);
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
  appendChild(scope, container, out);
  scope.onCleanup(() => container.replaceChildren());
  return scope;
}
