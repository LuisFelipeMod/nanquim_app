import { useEffect, useRef, useState } from "react";
import { pdfTextPages } from "../pdfText";
import { compileQuery, emptyQuery, type Match, type SearchResult } from "../search";
import { createSearchWorker } from "../searchWorker";
import { SearchExcerpt, SearchOptions } from "./SearchControls";

type Props = {
  base64: string;
  focusRequest?: number;
  reveal?: SearchResult;
  onPage: (page: number) => void;
  onClose: () => void;
  onSearchAnnotations: () => void;
};

export function PdfFind({ base64, focusRequest, reveal, onPage, onClose, onSearchAnnotations }: Props) {
  const [query, setQuery] = useState(reveal?.query ?? emptyQuery);
  const [pages, setPages] = useState<{ page: number; text: string }[] | null>(null);
  const [hits, setHits] = useState<{ page: number; match: Match }[]>([]);
  const [current, setCurrent] = useState(0);
  const [pdfError, setPdfError] = useState("");
  const [searchError, setSearchError] = useState("");
  const [running, setRunning] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const pending = useRef(reveal);

  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [focusRequest]);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function read() {
      const result = [];
      try {
        for await (const page of pdfTextPages(base64, signal)) result.push(page);
        if (!signal.aborted) setPages(result);
      } catch {
        if (!signal.aborted) setPdfError("Não foi possível extrair o texto do PDF.");
      }
    }
    void read();
    return () => controller.abort();
  }, [base64]);

  useEffect(() => {
    if (!reveal) return;
    pending.current = reveal;
    setQuery(reveal.query);
  }, [reveal]);

  useEffect(() => {
    setHits([]);
    setSearchError("");
    if (!pages || !query.text) { setRunning(false); return; }
    try { compileQuery(query); } catch {
      setRunning(false);
      setSearchError("Expressão regular inválida.");
      return;
    }

    const controller = new AbortController();
    setRunning(true);
    const timer = setTimeout(async () => {
      try {
        const search = createSearchWorker(controller.signal);
        const results = await search(pages.map(({ text }) => text), query, 1000);
        const next = results.flatMap((matches, index) => matches.map((match) => ({ page: pages[index].page, match })));
        const target = pending.current;
        const page = target?.target.kind === "pdf" ? target.target.page : undefined;
        const wanted = page === undefined ? 0 : next.findIndex((hit) => hit.page === page && hit.match.from === target?.match.from);
        const index = Math.max(0, wanted);
        pending.current = undefined;
        setHits(next);
        setCurrent(index);
        if (next[index] && (page === undefined || wanted >= 0)) onPage(next[index].page);
      } catch (error) {
        if (!controller.signal.aborted) setSearchError(error instanceof Error ? error.message : String(error));
      } finally {
        if (!controller.signal.aborted) setRunning(false);
        controller.abort();
      }
    }, 160);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [pages, query, reveal, onPage]);

  const move = (delta: number) => {
    if (!hits.length) return;
    const next = (current + delta + hits.length) % hits.length;
    setCurrent(next);
    onPage(hits[next].page);
  };
  const hit = hits[current];
  return <div className="pdf-find" role="search" aria-label="Buscar neste PDF" onKeyDown={(event) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") { event.stopPropagation(); onClose(); }
    if (event.key === "Enter" && event.target === input.current) { event.preventDefault(); move(event.shiftKey ? -1 : 1); }
  }}>
    <div className="file-search-bar">
      <input ref={input} type="search" aria-label="Buscar neste PDF" placeholder="Buscar neste PDF"
        value={query.text} onChange={(event) => { pending.current = undefined; setQuery({ ...query, text: event.target.value }); }} />
      <SearchOptions query={query} onChange={setQuery} />
      <span className="file-search-count" role="status">
        {pdfError || searchError || (!pages ? "Extraindo texto…" : running ? "Buscando…"
          : hit ? `${current + 1} de ${hits.length}${hits.length === 1000 ? "+" : ""}`
            : pages.every((page) => !page.text.trim()) ? "PDF sem texto selecionável" : query.text ? "Nenhum resultado" : "")}
      </span>
      <button aria-label="Ocorrência anterior" title="Ocorrência anterior" disabled={!hit} onClick={() => move(-1)}>↑</button>
      <button aria-label="Próxima ocorrência" title="Próxima ocorrência" disabled={!hit} onClick={() => move(1)}>↓</button>
      <button onClick={onSearchAnnotations}>Buscar anotações</button>
      <button aria-label="Fechar busca" title="Fechar busca" onClick={onClose}>×</button>
    </div>
    {hit && <div className="pdf-search-excerpt"><span className="search-location">Pág. {hit.page}</span><SearchExcerpt match={hit.match} /></div>}
  </div>;
}
