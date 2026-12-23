import { appendChild, type Child } from "./dom";
import { effect, signal, type Signal, untrack } from "./reactivity";
import type { Scope } from "./scope";

interface Row {
  scope: Scope;
  index: Signal<number>;
  start: Comment;
  end: Comment;
}

/** Move a row, markers and everything between them, to just before `ref`. */
function place(row: Row, ref: Node): void {
  const parent = ref.parentNode;
  let node: Node | null = row.start;
  while (parent && node) {
    const next: Node | null = node === row.end ? null : node.nextSibling;
    parent.insertBefore(node, ref);
    node = next;
  }
}

function remove(row: Row): void {
  row.scope.dispose();
  let node: Node | null = row.start;
  while (node) {
    const next: Node | null = node === row.end ? null : node.nextSibling;
    node.parentNode?.removeChild(node);
    node = next;
  }
}

/**
 * Runtime of `for item, i in list() { ... }`.
 *
 * Rows are matched by the item itself (`Object.is`). An item that stays keeps its DOM and its Scope, even if it
 * moves. An item that leaves has its Scope disposed. That is why each row can own listeners and frames.
 */
export function each<T>(
  scope: Scope,
  list: () => Iterable<T> | null | undefined,
  render: (scope: Scope, item: T, index: () => number) => Child[],
): Node {
  const out = document.createDocumentFragment();
  const anchor = document.createComment("for");
  out.appendChild(anchor);
  let rows = new Map<T, Row[]>();

  effect(scope, () => {
    const items = Array.from(list() ?? []);
    // Rows have effects of their own; what they read must not re-run the list.
    untrack(() => {
      const previous = rows;
      rows = new Map();
      const order: (Row | T)[] = [];
      const kept = new Set<Row>();
      for (const item of items) {
        const row = previous.get(item)?.shift();
        if (row) kept.add(row);
        order.push(row ?? item);
      }
      for (const stale of Array.from(previous.values()).flat().reverse()) remove(stale);

      let ref: Node = anchor;
      for (let i = items.length - 1; i >= 0; i--) {
        const item = items[i] as T;
        const found = order[i] as Row;
        let row: Row;
        if (kept.has(found)) {
          row = found;
          row.index.set(i);
          if (row.end.nextSibling !== ref) place(row, ref);
        } else {
          const own = scope.child("row");
          row = {
            scope: own,
            index: signal(i),
            start: document.createComment("row"),
            end: document.createComment("/row"),
          };
          const content = document.createDocumentFragment();
          content.appendChild(row.start);
          for (const child of render(own, item, row.index)) appendChild(own, content, child);
          content.appendChild(row.end);
          ref.parentNode?.insertBefore(content, ref);
        }
        const same = rows.get(item);
        if (same) same.unshift(row);
        else rows.set(item, [row]);
        ref = row.start;
      }
    });
  });
  return out;
}
