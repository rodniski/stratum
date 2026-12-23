export type ProseBlock =
  | { readonly kind: "p"; readonly html: string }
  | { readonly kind: "ul"; readonly items: readonly string[] };

export interface ProseSection {
  readonly heading?: string;
  readonly blocks: readonly ProseBlock[];
}
