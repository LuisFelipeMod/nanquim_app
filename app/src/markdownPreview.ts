import DOMPurify from "dompurify";
import { Marked, type Token, type Tokens } from "marked";

const escapedFence = /^([ \t]*)\\`\\`\\`mermaid\\[ \t]*$/i;
const escapedClose = /^[ \t]*\\`\\`\\`\\?[ \t]*$/;

export function normalizeMermaidPaste(markdown: string) {
  const lines = markdown.split(/\r?\n/);
  let previousEnd = -1;
  for (let from = 0; from < lines.length; from++) {
    const opener = escapedFence.exec(lines[from]);
    if (!opener) continue;
    let end = from + 1;
    while (end < lines.length && !escapedClose.test(lines[end]) && !escapedFence.test(lines[end])) end++;
    if (end === lines.length || !escapedClose.test(lines[end])) continue;
    if (previousEnd !== -1) {
      for (let index = previousEnd + 1; index < from; index++) {
        if (/^[ \t]*\\[ \t]*$/.test(lines[index])) lines[index] = "";
        else lines[index] = lines[index].replace(/^\\(#{1,6} .*?)\\[ \t]*$/, "$1");
      }
    }
    lines[from] = `${opener[1]}\`\`\`mermaid`;
    lines[end] = `${opener[1]}\`\`\``;
    for (let index = from + 1; index < end; index++) {
      lines[index] = lines[index].replace(/\\[ \t]*$/, "");
    }
    for (let index = end + 1; /^[ \t]*\\[ \t]*$/.test(lines[index] ?? ""); index++) lines[index] = "";
    previousEnd = end;
    from = end;
  }
  return lines.join("\n");
}

function normalizeSource(source: string) {
  return source.replace(/(^[ \t]*)(?:&#x20;)+/gm, (match, indent: string) =>
    indent + match.slice(indent.length).replace(/&#x20;/g, " "))
    .replace(/(https?)\\:\/\//gi, "$1://");
}

type Diagram = { id: string; source: string };

function locateTasks(tokens: Token[], markdown: string, normalized: string) {
  const lines = markdown.split("\n");
  const offsets = [0];
  for (let i = 0; i < lines.length; i++) offsets.push(offsets[i] + lines[i].length + 1);
  const positions = new WeakMap<Tokens.Checkbox, number>();

  // Marked strips quote prefixes and list indentation from child tokens,
  // but keeps their line order. Find the marker on the original source line.
  function walk(children: Token[], source: string, firstLine: number) {
    let cursor = 0;
    let line = firstLine;
    for (const token of children) {
      if (token.type === "checkbox") continue;
      const start = source.indexOf(token.raw, cursor);
      if (start < 0) continue;
      for (; cursor < start; cursor++) if (source[cursor] === "\n") line++;

      if (token.type === "blockquote") {
        const quote = token as Tokens.Blockquote;
        walk(quote.tokens, quote.text, line);
      } else if (token.type === "list") {
        walk((token as Tokens.List).items, token.raw, line);
      } else if (token.type === "list_item") {
        const item = token as Tokens.ListItem;
        const checkbox = item.tokens[0];
        const marker = /^[\t ]*(?:[-+*]|\d+[.)])[\t ]+(\[[ xX]\])/.exec(item.raw);
        if (checkbox?.type === "checkbox" && marker) {
          const first = item.raw.split("\n", 1)[0];
          const original = lines[line]?.trimEnd();
          if (original?.endsWith(first.trimEnd())) {
            const column = original.length - first.trimEnd().length + marker[0].length - 2;
            positions.set(checkbox as Tokens.Checkbox, offsets[line] + column);
          }
        }
        walk(item.tokens, item.text, line);
      }

      const end = start + token.raw.length;
      for (; cursor < end; cursor++) if (source[cursor] === "\n") line++;
    }
  }
  walk(tokens, normalized, 0);
  return positions;
}

export function prepareMarkdownPreview(markdown: string) {
  const source = markdown.replace(/\r\n?/g, "\n");
  const diagrams: Diagram[] = [];
  const tasks = new Map<string, number>();
  const taskPrefix = crypto.randomUUID();
  let positions: WeakMap<Tokens.Checkbox, number>;
  const parser = new Marked({ gfm: true, breaks: true }, {
    renderer: {
      checkbox(token) {
        const position = positions.get(token);
        if (position === undefined) return false;
        const id = `${taskPrefix}-${tasks.size}`;
        tasks.set(id, position);
        return `<input type="checkbox" data-markdown-task="${id}" aria-label="Tarefa Markdown"${token.checked ? " checked" : ""}> `;
      },
      code({ lang, text }) {
        if (lang?.trim().toLowerCase() !== "mermaid") return false;
        const id = `mermaid-${crypto.randomUUID()}`;
        diagrams.push({ id, source: normalizeSource(text) });
        const code = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
        return `<div class="markdown-diagram" data-diagram="${id}"><pre><code>${code}</code></pre></div>`;
      },
    },
  });
  const normalized = normalizeMermaidPaste(source);
  const tokens = parser.lexer(normalized);
  // Mermaid normalization keeps line count but may change earlier line lengths.
  positions = locateTasks(tokens, source, normalized);
  const html = parser.parser(tokens);
  return { html: DOMPurify.sanitize(html, { ADD_ATTR: ["target"] }), diagrams, source, tasks };
}

let mermaidPromise: Promise<typeof import("mermaid").default> | undefined;

function loadMermaid() {
  return (mermaidPromise ??= import("mermaid").then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false, securityLevel: "strict", htmlLabels: false,
      suppressErrorRendering: true,
      secure: ["secure", "securityLevel", "startOnLoad", "htmlLabels", "suppressErrorRendering", "maxTextSize", "maxEdges"],
    });
    return mermaid;
  }).catch((error) => {
    mermaidPromise = undefined;
    throw error;
  }));
}

export async function renderPreviewDiagrams(html: string, diagrams: Diagram[], signal: AbortSignal) {
  if (!diagrams.length) return html;
  const template = document.createElement("template");
  template.innerHTML = html;
  for (const [index, { id, source }] of diagrams.entries()) {
    signal.throwIfAborted();
    const block = template.content.querySelector(`[data-diagram="${id}"]`);
    if (!block) continue;
    try {
      const mermaid = await loadMermaid();
      signal.throwIfAborted();
      const { svg } = await mermaid.render(id, source);
      signal.throwIfAborted();
      const safe = DOMPurify.sanitize(svg, {
        USE_PROFILES: { svg: true, svgFilters: true },
        FORBID_TAGS: ["a", "foreignObject", "image"],
      });
      const diagram = new DOMParser().parseFromString(safe, "image/svg+xml").documentElement;
      if (diagram.localName !== "svg") throw new Error("SVG inválido");
      const [, , width, height] = (diagram.getAttribute("viewBox") ?? "").split(/[ ,]+/).map(Number);
      if (width > 0 && height > 0) {
        diagram.setAttribute("width", String(width));
        diagram.setAttribute("height", String(height));
      }
      const image = document.createElement("img");
      // The image document contains Mermaid's CSS and cannot run scripts.
      image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(diagram))}`;
      if (width > 0 && height > 0) image.width = Math.ceil(width);
      image.alt = `Diagrama Mermaid ${index + 1}`;
      block.replaceChildren(image);
    } catch {
      signal.throwIfAborted();
      const error = document.createElement("p");
      error.className = "markdown-diagram-error";
      error.textContent = "Não foi possível renderizar este diagrama Mermaid.";
      block.prepend(error);
    }
  }
  return template.innerHTML;
}
