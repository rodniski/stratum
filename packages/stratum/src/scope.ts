/**
 * Deterministic Ownership Scopes for Stratum.
 *
 * Inspired by Rust/Rattle ownership: every DOM listener, timer, rAF loop,
 * GPU buffer, shader pipeline or AbortController belongs to a Scope.
 * Disposing a Scope runs all cleanups strictly in LIFO order and marks
 * the scope dead so use-after-dispose bugs fail loudly instead of leaking.
 */

export type Cleanup = () => void;

export interface Ownable {
  dispose?(): void;
  destroy?(): void;
  abort?(): void;
  close?(): void;
  disconnect?(): void;
}

export class ScopeDisposedError extends Error {
  constructor(scopeName: string, action: string) {
    super(`[stratum:scope] Cannot ${action} on disposed scope "${scopeName}"`);
    this.name = "ScopeDisposedError";
  }
}

export class Scope {
  readonly name: string;
  private cleanups: Cleanup[] = [];
  private children = new Set<Scope>();
  private parent: Scope | null;
  private _disposed = false;
  private _paused = false;
  private pauseListeners = new Set<(paused: boolean) => void>();

  constructor(name = "anonymous", parent: Scope | null = null) {
    this.name = name;
    this.parent = parent;
    if (parent) {
      if (parent.disposed) {
        throw new ScopeDisposedError(parent.name, `create child scope "${name}"`);
      }
      parent.children.add(this);
    }
  }

  get disposed(): boolean {
    return this._disposed;
  }

  get paused(): boolean {
    return this._paused || (this.parent?.paused ?? false);
  }

  get resourceCount(): number {
    let count = this.cleanups.length;
    for (const child of this.children) count += child.resourceCount;
    return count;
  }

  private assertAlive(action: string): void {
    if (this._disposed) {
      throw new ScopeDisposedError(this.name, action);
    }
  }

  /** Create a child scope that automatically disposes with its parent. */
  child(name: string): Scope {
    this.assertAlive(`spawn child "${name}"`);
    return new Scope(`${this.name}/${name}`, this);
  }

  /** Register a cleanup callback owned by this scope (executed LIFO). */
  onCleanup(fn: Cleanup): Cleanup {
    this.assertAlive("register cleanup");
    this.cleanups.push(fn);
    return fn;
  }

  /** Take ownership of any disposable resource (WebGPU buffer, AbortController, etc.). */
  own<T extends Ownable>(resource: T, customDispose?: (r: T) => void): T {
    this.assertAlive("own resource");
    this.cleanups.push(() => {
      if (customDispose) {
        customDispose(resource);
      } else if (typeof resource.dispose === "function") {
        resource.dispose();
      } else if (typeof resource.destroy === "function") {
        resource.destroy();
      } else if (typeof resource.abort === "function") {
        resource.abort();
      } else if (typeof resource.close === "function") {
        resource.close();
      } else if (typeof resource.disconnect === "function") {
        resource.disconnect();
      }
    });
    return resource;
  }

  /** Attach an event listener owned by this scope. */
  listen<K extends keyof WindowEventMap>(
    target: Window,
    type: K,
    listener: (ev: WindowEventMap[K]) => void,
    options?: AddEventListenerOptions,
  ): void;
  listen<K extends keyof DocumentEventMap>(
    target: Document,
    type: K,
    listener: (ev: DocumentEventMap[K]) => void,
    options?: AddEventListenerOptions,
  ): void;
  listen<K extends keyof HTMLElementEventMap>(
    target: HTMLElement,
    type: K,
    listener: (ev: HTMLElementEventMap[K]) => void,
    options?: AddEventListenerOptions,
  ): void;
  listen(
    target: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: AddEventListenerOptions,
  ): void;
  listen(
    target: EventTarget,
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: AddEventListenerOptions,
  ): void {
    this.assertAlive(`listen("${type}")`);
    target.addEventListener(type, listener, options);
    this.cleanups.push(() => target.removeEventListener(type, listener, options));
  }

  /** Run a visibility-aware animation loop owned by this scope. */
  raf(tick: (dtSeconds: number, nowMs: number) => void): void {
    this.assertAlive("start raf loop");
    let frameId = 0;
    let last = performance.now();

    const loop = (now: number) => {
      if (this._disposed) return;
      frameId = requestAnimationFrame(loop);
      if (this.paused || (typeof document !== "undefined" && document.hidden)) {
        last = now;
        return;
      }
      const dt = Math.min(Math.max((now - last) / 1000, 0.0005), 0.05);
      last = now;
      tick(dt, now);
    };

    frameId = requestAnimationFrame(loop);
    this.cleanups.push(() => cancelAnimationFrame(frameId));
  }

  /** Create an AbortController automatically aborted on scope disposal. */
  abortController(): AbortController {
    return this.own(new AbortController());
  }

  setPaused(paused: boolean): void {
    if (this._paused === paused) return;
    this._paused = paused;
    for (const fn of this.pauseListeners) fn(this.paused);
  }

  onPauseChange(fn: (paused: boolean) => void): void {
    this.assertAlive("subscribe to pause state");
    this.pauseListeners.add(fn);
    this.cleanups.push(() => this.pauseListeners.delete(fn));
  }

  /** Dispose children and all owned resources in strict LIFO order. */
  dispose(): void {
    if (this._disposed) return;
    this._disposed = true;

    for (const child of Array.from(this.children).reverse()) {
      child.dispose();
    }
    this.children.clear();

    for (let i = this.cleanups.length - 1; i >= 0; i--) {
      const fn = this.cleanups[i];
      if (fn) {
        try {
          fn();
        } catch (err) {
          console.error(`[stratum:scope] cleanup error in "${this.name}":`, err);
        }
      }
    }
    this.cleanups.length = 0;
    this.pauseListeners.clear();
    this.parent?.children.delete(this);
    this.parent = null;
  }

  /** Explicit Resource Management (`using scope = new Scope("...")`). */
  [Symbol.dispose](): void {
    this.dispose();
  }
}
