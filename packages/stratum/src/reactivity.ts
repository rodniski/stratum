import type { Scope } from "./scope";

/**
 * Fine-grained signals + Rattle-inspired runtime contract assertions (`ensure`).
 * Zero Virtual DOM, zero component re-renders: each binding subscribes only to
 * the exact signals it reads.
 */

type Subscriber = () => void;

/** What is running now, and every signal it has read, so that disposing it also unsubscribes it. */
interface Observer {
  run: Subscriber;
  sources: Set<Set<Subscriber>>;
}

let activeObserver: Observer | null = null;
let batchDepth = 0;
const pendingQueue = new Set<Subscriber>();

export interface Signal<T> {
  (): T;
  get(): T;
  set(next: T | ((prev: T) => T)): void;
  peek(): T;
  subscribe(scope: Scope, fn: (value: T) => void): void;
}

export interface Computed<T> {
  (): T;
  get(): T;
  peek(): T;
}

export function signal<T>(initial: T): Signal<T> {
  let value = initial;
  const subs = new Set<Subscriber>();

  const read = (() => {
    if (activeObserver) {
      subs.add(activeObserver.run);
      activeObserver.sources.add(subs);
    }
    return value;
  }) as Signal<T>;

  read.get = read;
  read.peek = () => value;
  read.set = (next: T | ((prev: T) => T)) => {
    const resolved =
      typeof next === "function" ? (next as (prev: T) => T)(value) : next;
    if (Object.is(resolved, value)) return;
    value = resolved;
    if (batchDepth > 0) {
      for (const s of subs) pendingQueue.add(s);
    } else {
      for (const s of Array.from(subs)) s();
    }
  };
  read.subscribe = (scope: Scope, fn: (v: T) => void) => {
    const runner = () => fn(value);
    subs.add(runner);
    scope.onCleanup(() => subs.delete(runner));
  };

  return read;
}

export function batch(fn: () => void): void {
  batchDepth++;
  try {
    fn();
  } finally {
    batchDepth--;
    if (batchDepth === 0 && pendingQueue.size > 0) {
      const toRun = Array.from(pendingQueue);
      pendingQueue.clear();
      for (const s of toRun) s();
    }
  }
}

/** Run `fn` without subscribing the current effect to what it reads. */
export function untrack<T>(fn: () => T): T {
  const prev = activeObserver;
  activeObserver = null;
  try {
    return fn();
  } finally {
    activeObserver = prev;
  }
}

export function effect(scope: Scope, fn: () => void): void {
  let disposed = false;
  const unsubscribe = () => {
    for (const subs of observer.sources) subs.delete(observer.run);
    observer.sources.clear();
  };
  const observer: Observer = {
    sources: new Set(),
    run: () => {
      if (disposed || scope.disposed) return;
      // Subscriptions are rebuilt on every run: a branch not taken this time stops waking the effect.
      unsubscribe();
      const prev = activeObserver;
      activeObserver = observer;
      try {
        fn();
      } finally {
        activeObserver = prev;
      }
    },
  };
  scope.onCleanup(() => {
    disposed = true;
    unsubscribe();
  });
  observer.run();
}

export function computed<T>(scope: Scope, fn: () => T): Computed<T> {
  const internal = signal<T>(undefined as T);
  effect(scope, () => {
    internal.set(fn());
  });
  const read = (() => internal()) as Computed<T>;
  read.get = read;
  read.peek = internal.peek;
  return read;
}

/**
 * Rattle-inspired reactive contract verifier:
 * Continuously verifies an invariant whenever its dependencies change.
 */
export function ensure(
  scope: Scope,
  predicate: () => boolean,
  contractDescription: string,
): void {
  effect(scope, () => {
    if (!predicate()) {
      const msg = `[stratum:contract] Invariant violated: ${contractDescription}`;
      console.error(msg);
      throw new Error(msg);
    }
  });
}
