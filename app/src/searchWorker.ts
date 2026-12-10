import type { Match, Query } from "./search";

export function createSearchWorker(signal: AbortSignal) {
  const worker = new Worker(new URL("./search.worker.ts", import.meta.url), { type: "module" });
  signal.addEventListener("abort", () => worker.terminate(), { once: true });

  // Calls are serialized by the caller, so only one chunk is in flight.
  return (texts: string[], query: Query, limit: number): Promise<Match[][]> =>
    new Promise((resolve, reject) => {
      if (signal.aborted) { reject(signal.reason); return; }
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        worker.onmessage = null;
        worker.onerror = null;
      };
      const abort = () => { cleanup(); reject(signal.reason); };
      const timer = setTimeout(() => {
        cleanup();
        worker.terminate();
        reject(new Error("A consulta excedeu o tempo de pesquisa. Refine o termo ou a expressão."));
      }, 5000);
      worker.onerror = () => { cleanup(); reject(new Error("Não foi possível executar a busca.")); };
      worker.onmessage = ({ data }: MessageEvent<{ matches?: Match[][]; error?: string }>) => {
        cleanup();
        if (data.matches) resolve(data.matches);
        else reject(new Error(data.error));
      };
      signal.addEventListener("abort", abort, { once: true });
      worker.postMessage({ texts, query, limit });
    });
}
