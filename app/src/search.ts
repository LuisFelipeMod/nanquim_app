export type Query = {
  text: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regexp: boolean;
};

export const emptyQuery: Query = {
  text: "", caseSensitive: false, wholeWord: false, regexp: false,
};

export const searchOptions = [
  ["caseSensitive", "Aa", "Diferenciar maiúsculas e minúsculas"],
  ["wholeWord", "ab", "Palavra inteira"],
  ["regexp", ".*", "Expressão regular"],
] as const;

export type Match = {
  from: number;
  to: number;
  before: string;
  found: string;
  after: string;
};

export type SearchTarget =
  | { kind: "markdown"; line: number; column: number; length: number; found: string }
  | { kind: "excalidraw"; elementId: string }
  | { kind: "pdf"; page: number };

export type SearchResult = {
  path: string;
  target: SearchTarget;
  match: Match;
  query: Query;
};

export function compileQuery(query: Query): RegExp {
  const source = query.regexp ? query.text : query.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(source, query.caseSensitive ? "gmu" : "gimu");
}

const wordAtEnd = /[\p{L}\p{N}\p{M}_]$/u;
const wordAtStart = /^[\p{L}\p{N}\p{M}_]/u;

export function findMatches(text: string, query: Query, limit: number): Match[] {
  if (!query.text || limit <= 0) return [];
  const pattern = compileQuery(query);
  const matches: Match[] = [];
  for (const match of text.matchAll(pattern)) {
    const from = match.index;
    const found = match[0];
    const to = from + found.length;
    if (query.wholeWord && (
      wordAtEnd.test(text.slice(Math.max(0, from - 2), from)) ||
      wordAtStart.test(text.slice(to, to + 2))
    )) continue;
    const start = text.lastIndexOf("\n", from - 1) + 1;
    const newline = text.indexOf("\n", to);
    const end = newline === -1 ? text.length : newline;
    const left = Math.max(start, from - 48);
    const right = Math.min(end, to + 64);
    matches.push({
      from, to, found,
      before: (left > start ? "…" : "") + text.slice(left, from),
      after: text.slice(to, right) + (right < end ? "…" : ""),
    });
    if (matches.length === limit) break;
  }
  return matches;
}

export function markdownTargets(text: string, matches: Match[]): SearchTarget[] {
  let line = 1;
  let start = 0;
  let next = text.indexOf("\n");
  return matches.map((match) => {
    while (next !== -1 && next < match.from) {
      line += 1;
      start = next + 1;
      next = text.indexOf("\n", start);
    }
    return { kind: "markdown", line, column: match.from - start + 1,
      length: match.to - match.from, found: match.found };
  });
}

export type DrawingText = { id: string; text: string };

export function drawingText(elements: readonly unknown[]): DrawingText[] {
  return elements.flatMap((value) => {
    if (!value || typeof value !== "object") return [];
    const { id, type, isDeleted, originalText, text, name } = value as Record<string, unknown>;
    if (typeof id !== "string" || isDeleted) return [];
    const label = type === "text" ? originalText ?? text
      : type === "frame" || type === "magicframe" ? name : undefined;
    return typeof label === "string" ? [{ id, text: label }] : [];
  });
}
