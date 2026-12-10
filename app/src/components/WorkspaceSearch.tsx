import { useEffect, useRef, useState } from "react";
import { fileIcon, flattenFiles, type TreeNode } from "../types";
import { pdfTextPages } from "../pdfText";
import { createSearchWorker } from "../searchWorker";
import { compileQuery, drawingText, emptyQuery, markdownTargets,
  type DrawingText, type Match, type Query, type SearchResult, type SearchTarget } from "../search";
import { SearchExcerpt, SearchOptions } from "./SearchControls";

const MAX_RESULTS = 1000;

type Props = {
  tree: TreeNode[];
  workspace: string | undefined;
  focusRequest: number;
  revision: number;
  readOpen: (path: string) => string | DrawingText[] | undefined;
  onSelect: (result: SearchResult) => void;
  onClose: () => void;
};

type Group = { path: string; hits: SearchResult[] };
type SearchState = { groups: Group[]; count: number; errorCount: number; running: boolean; error?: string };
const initial: SearchState = { groups: [], count: 0, errorCount: 0, running: false };

export function WorkspaceSearch({ tree, workspace, focusRequest, revision, readOpen, onSelect, onClose }: Props) {
  const [query, setQuery] = useState<Query>(emptyQuery);
  const [state, setState] = useState(initial);
  const input = useRef<HTMLInputElement>(null);
  const groups = useRef<HTMLDivElement>(null);
  const previousSearch = useRef<{ workspace: string; query: Query }>(undefined);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [focusRequest]);

  useEffect(() => {
    if (!query.text || !workspace) {
      setState(initial);
      previousSearch.current = undefined;
      return;
    }
    try { compileQuery(query); } catch {
      setState({ ...initial, error: "Expressão regular inválida." });
      return;
    }
    const keepResults = previousSearch.current?.workspace === workspace && previousSearch.current.query === query;
    previousSearch.current = { workspace, query };
    setState((previous) => ({ ...(keepResults ? previous : initial), error: undefined, running: true }));
    const controller = new AbortController();
    const { signal } = controller;
    const timer = setTimeout(() => { void run(workspace); }, 180);

    async function run(root: string) {
      const next: SearchState = { ...initial, groups: [], running: true };
      try {
        const search = createSearchWorker(signal);
        for (const { path } of flattenFiles(tree)) {
          signal.throwIfAborted();
          if (next.count >= MAX_RESULTS) break;
          const open = readOpen(path);
          let content: string | DrawingText[];
          try {
            content = open ?? await window.api.readSearchFile(root, path);
            if (path.endsWith(".excalidraw") && typeof content === "string") {
              const parsed = JSON.parse(content);
              content = drawingText(Array.isArray(parsed.elements) ? parsed.elements : []);
            }
          } catch {
            if (signal.aborted) return;
            next.errorCount += 1;
            continue;
          }
          signal.throwIfAborted();
          const hits: SearchResult[] = [];
          const add = (matches: Match[], target: SearchTarget | SearchTarget[]) => {
            for (const [index, match] of matches.entries()) {
              hits.push({ path, match, target: Array.isArray(target) ? target[index] : target, query });
            }
          };
          const remaining = MAX_RESULTS - next.count;
          if (typeof content !== "string") {
            const texts = content.map((element) => element.text);
            const results = await search(texts, query, remaining);
            results.forEach((matches, index) => add(matches, { kind: "excalidraw", elementId: content[index].id }));
          } else if (path.endsWith(".pdf")) {
            // A damaged or encrypted PDF must not discard matches from the other files.
            const pages = pdfTextPages(content, signal);
            try {
              while (hits.length < remaining) {
                const page = await pages.next().catch(() => {
                  next.errorCount += 1;
                  return null;
                });
                if (!page || page.done) break;
                const [matches] = await search([page.value.text], query, remaining - hits.length);
                add(matches, { kind: "pdf", page: page.value.page });
              }
            } finally {
              await pages.return();
            }
          } else {
            const text = content.replace(/\r\n?/g, "\n");
            const [matches] = await search([text], query, remaining);
            add(matches, markdownTargets(text, matches));
          }
          if (hits.length) {
            next.groups.push({ path, hits });
            next.count += hits.length;
            if (!signal.aborted && !keepResults) setState({ ...next, groups: [...next.groups] });
          }
        }
      } catch (error) {
        next.error = error instanceof Error ? error.message : String(error);
      } finally {
        if (!signal.aborted) setState({ ...next, running: false });
        controller.abort();
      }
    }
    return () => { clearTimeout(timer); controller.abort(); };
  }, [query, tree, workspace, revision, readOpen]);

  return <aside className="sidebar workspace-search" aria-label="Buscar nos arquivos" onKeyDown={(event) => {
    if (event.key === "Escape") { event.stopPropagation(); onClose(); }
  }}>
    <div className="sidebar-header">Buscar nos arquivos
      <button className="icon-btn" title="Voltar aos arquivos" aria-label="Voltar aos arquivos" onClick={onClose}>×</button>
    </div>
    <div className="workspace-search-field">
      <input ref={input} type="search" aria-label="Texto a buscar nos arquivos" placeholder="Buscar nos arquivos"
        value={query.text} onChange={(event) => setQuery({ ...query, text: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "Enter") {
            event.preventDefault();
            groups.current?.querySelector<HTMLElement>("button")?.focus();
          }
        }} />
      <SearchOptions query={query} onChange={setQuery} />
    </div>
    <div className="search-status" role="status">
      {state.running && <div>Buscando…</div>}
      {state.error && <div>{state.error}</div>}
      {state.count > 0 && <div>{state.count} ocorrências em {state.groups.length} arquivos</div>}
      {state.count >= MAX_RESULTS && <div>Limite de 1.000 resultados atingido.</div>}
      {state.errorCount > 0 && <div>Falha na leitura de {state.errorCount} arquivo(s).</div>}
      {query.text && !state.running && !state.count && !state.error && <div>Nenhum resultado.</div>}
    </div>
    <div className="workspace-results" ref={groups}>
      {state.groups.map(({ path, hits }) => <details key={path} open>
        <summary title={path}>{fileIcon(path)} {path} ({hits.length})</summary>
        {hits.map((hit, index) => <button key={index} type="button" title={hit.match.found} onClick={() => onSelect(hit)}>
          {hit.target.kind === "markdown" && <span className="search-location">{hit.target.line}</span>}
          {hit.target.kind === "pdf" && <span className="search-location">Pág. {hit.target.page}</span>}
          <SearchExcerpt match={hit.match} />
        </button>)}
      </details>)}
    </div>
  </aside>;
}
