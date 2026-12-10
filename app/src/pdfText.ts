import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export function loadPdf(base64: string) {
  const binary = atob(base64);
  const data = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
  return pdfjs.getDocument({ data, isEvalSupported: false });
}

export async function* pdfTextPages(base64: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const task = loadPdf(base64);
  let destroyed: Promise<void> | undefined;
  const destroy = () => (destroyed ??= task.destroy());
  const abort = () => { void destroy().catch(() => {}); };
  signal.addEventListener("abort", abort, { once: true });
  try {
    const doc = await task.promise;
    for (let page = 1; page <= doc.numPages; page++) {
      signal.throwIfAborted();
      const pdfPage = await doc.getPage(page);
      const content = await pdfPage.getTextContent();
      const text = content.items.map((item) => "str" in item
        ? item.str + (item.hasEOL ? "\n" : "") : "").join("");
      pdfPage.cleanup();
      yield { page, text };
    }
  } finally {
    signal.removeEventListener("abort", abort);
    await destroy();
  }
}
