import { type Signal, signal } from "./reactivity";
import type { Scope } from "./scope";

export interface Router {
  readonly path: Signal<string>;
  readonly query: Signal<URLSearchParams>;
  navigate(to: string, opts?: { replace?: boolean; transition?: boolean }): void;
  interceptLinks(root?: Document | HTMLElement): void;
}

/**
 * Lightweight History + View Transitions router.
 * Never unmounts the WebGPU stage: route changes update reactive signals and
 * let the Zig kernel smoothly glide the camera to the destination stop.
 */
export function createRouter(scope: Scope): Router {
  const path = signal(
    typeof window !== "undefined" ? window.location.pathname : "/",
  );
  const query = signal(
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search)
      : new URLSearchParams(),
  );

  const syncFromLocation = () => {
    path.set(window.location.pathname);
    query.set(new URLSearchParams(window.location.search));
  };

  if (typeof window !== "undefined") {
    scope.listen(window, "popstate", () => {
      syncFromLocation();
    });
  }

  const commit = (url: URL, replace: boolean) => {
    if (replace) {
      window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    } else {
      window.history.pushState(null, "", url.pathname + url.search + url.hash);
    }
    path.set(url.pathname);
    query.set(new URLSearchParams(url.search));
  };

  const navigate: Router["navigate"] = (to, opts) => {
    if (typeof window === "undefined") return;
    const url = new URL(to, window.location.origin);
    if (
      url.pathname === window.location.pathname &&
      url.search === window.location.search
    ) {
      return;
    }

    const replace = opts?.replace ?? false;
    const useTransition = opts?.transition ?? true;
    const doc = document as Document & {
      startViewTransition?: (cb: () => void) => { finished: Promise<void> };
    };
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    if (useTransition && !reduced && typeof doc.startViewTransition === "function") {
      doc.startViewTransition(() => commit(url, replace));
    } else {
      commit(url, replace);
    }
  };

  const interceptLinks: Router["interceptLinks"] = (root = document) => {
    scope.listen(root, "click", (ev) => {
      const e = ev as MouseEvent;
      if (
        e.defaultPrevented ||
        e.button !== 0 ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey
      ) {
        return;
      }
      const anchor = (e.target as HTMLElement | null)?.closest?.("a[href]") as
        | HTMLAnchorElement
        | null;
      if (!anchor) return;
      if (anchor.target && anchor.target !== "_self") return;
      if (anchor.hasAttribute("download")) return;
      const href = anchor.getAttribute("href");
      if (!href || href.startsWith("#") || href.startsWith("mailto:")) return;
      const url = new URL(anchor.href, window.location.origin);
      if (url.origin !== window.location.origin) return;

      e.preventDefault();
      navigate(url.pathname + url.search + url.hash);
    });
  };

  return { path, query, navigate, interceptLinks };
}
