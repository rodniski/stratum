// Cor de `.smx` pra página, por regex: basta pros exemplos daqui. A de verdade é a gramática de packages/zed-stratum.
const TOKEN =
  /(\/\/[^\n]*|^---$)|("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\b(state|derived|ensure|view|style|for|in|const|import|from|return)\b(?!-)|((?:@|on:)[\w-]+)|([.#][a-zA-Z][\w-]*(?=[\s({.#]))/gm;

const escape = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function highlightSmx(source: string): string {
  let out = "";
  let last = 0;
  for (const m of source.matchAll(TOKEN)) {
    const kind = m[1] ? "d" : m[2] ? "s" : m[5] ? "c" : "k";
    out += `${escape(source.slice(last, m.index))}<span class="${kind}">${escape(m[0])}</span>`;
    last = m.index + m[0].length;
  }
  return out + escape(source.slice(last));
}
