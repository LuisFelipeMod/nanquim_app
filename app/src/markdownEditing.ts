import { EditorSelection, EditorState, Prec, type Text } from "@codemirror/state";
import { drawSelection, EditorView, highlightActiveLineGutter, keymap, lineNumbers, placeholder, type KeyBinding, type Panel } from "@codemirror/view";
import { addCursorAbove, addCursorBelow, copyLineDown, copyLineUp, defaultKeymap,
  deleteLine, history, historyKeymap, indentWithTab, moveLineDown,
  moveLineUp, selectLine, simplifySelection } from "@codemirror/commands";
import { closeSearchPanel, findNext, findPrevious, getSearchQuery, openSearchPanel,
  SearchCursor, SearchQuery, search, searchPanelOpen, selectNextOccurrence, setSearchQuery } from "@codemirror/search";
import { searchOptions } from "./search";

function createFindPanel(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "file-search-bar";
  dom.setAttribute("role", "search");
  dom.setAttribute("aria-label", "Buscar nesta nota");
  const input = document.createElement("input");
  input.type = "search";
  input.placeholder = "Buscar nesta nota";
  input.setAttribute("aria-label", "Buscar nesta nota");
  input.setAttribute("main-field", "true");
  const status = document.createElement("span");
  status.className = "file-search-count";
  status.setAttribute("role", "status");
  const filters = document.createElement("div");
  filters.className = "search-options";

  function button(label: string, title: string, onClick: () => void) {
    const el = document.createElement("button");
    el.type = "button";
    el.textContent = label;
    el.title = title;
    el.setAttribute("aria-label", title);
    el.onclick = onClick;
    return el;
  }

  function change(key?: (typeof searchOptions)[number][0]) {
    const previous = getSearchQuery(view.state);
    const spec = { search: input.value, caseSensitive: previous.caseSensitive,
      wholeWord: previous.wholeWord, regexp: previous.regexp };
    if (key) spec[key] = !spec[key];
    const next = new SearchQuery(spec);
    if (next.eq(previous)) return;
    const selection = view.state.selection.main;
    const cursor = next.valid ? next.getCursor(view.state, selection.from).next() : null;
    const match = cursor && !cursor.done ? cursor.value
      : next.valid ? next.getCursor(view.state).next().value : undefined;
    view.dispatch({
      effects: match ? [setSearchQuery.of(next), EditorView.scrollIntoView(match.from)] : [setSearchQuery.of(next)],
      selection: match ? { anchor: match.from, head: match.to } : undefined,
    });
  }

  const toggles = searchOptions.map(([key, label, title]) => button(label, title, () => change(key)));
  filters.append(...toggles);
  const prev = button("↑", "Ocorrência anterior", () => { findPrevious(view); });
  const next = button("↓", "Próxima ocorrência", () => { findNext(view); });
  dom.append(input, filters, status, prev, next, button("×", "Fechar busca", () => {
    closeSearchPanel(view);
    view.focus();
  }));
  input.oninput = () => change();
  dom.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      closeSearchPanel(view);
      view.focus();
    } else if (event.key === "Enter" && event.target === input) {
      event.preventDefault();
      (event.shiftKey ? findPrevious : findNext)(view);
    }
  };

  let lastQuery: SearchQuery | undefined;
  let lastDoc: Text | undefined;
  let matches: { from: number; to: number }[] = [];
  const refresh = () => {
    const state = view.state;
    const query = getSearchQuery(state);
    if (input.value !== query.search) input.value = query.search;
    searchOptions.forEach(([key], index) => toggles[index].setAttribute("aria-pressed", String(query[key])));
    if (query !== lastQuery || state.doc !== lastDoc) {
      matches = [];
      if (query.valid) {
        const cursor = query.getCursor(state);
        for (let item = cursor.next(); !item.done; item = cursor.next()) matches.push(item.value);
      }
      lastQuery = query;
      lastDoc = state.doc;
    }
    const { from, to } = state.selection.main;
    const index = matches.findIndex((range) => range.from === from && range.to === to);
    status.textContent = !query.search ? "" : !query.valid ? "Expressão regular inválida"
      : !matches.length ? "Nenhum resultado" : index < 0 ? `${matches.length} ocorrências` : `${index + 1} de ${matches.length}`;
    prev.disabled = next.disabled = !matches.length;
  };
  refresh();
  return { dom, top: true, update: refresh };
}

const isLinux = /Linux/.test(navigator.platform);

// Select every non-overlapping occurrence of the main selection, including
// when Ctrl+D already added cursors.
function selectAllOccurrences(view: EditorView) {
  const { state } = view;
  const selection = state.selection.main.empty ? state.wordAt(state.selection.main.head) : state.selection.main;
  if (!selection) return false;
  const { from, to } = selection;
  const text = state.doc.sliceString(from, to);
  const ranges = [];
  const before = new SearchCursor(state.doc, text, 0, from);
  while (!before.next().done) ranges.push(EditorSelection.range(before.value.from, before.value.to));
  const main = ranges.length;
  ranges.push(EditorSelection.range(from, to));
  const after = new SearchCursor(state.doc, text, to);
  while (!after.next().done) ranges.push(EditorSelection.range(after.value.from, after.value.to));
  view.dispatch({ selection: EditorSelection.create(ranges, main) });
  return true;
}

const bindings: KeyBinding[] = [
  { key: "Mod-d", run: selectNextOccurrence, preventDefault: true },
  { key: "Mod-Shift-l", run: selectAllOccurrences, preventDefault: true },
  { key: "Mod-l", run: selectLine },
  { key: "Mod-f", run: openSearchPanel },
  { key: "Escape", run: (view) => searchPanelOpen(view.state) ? closeSearchPanel(view) : simplifySelection(view) },
  { key: "Alt-ArrowUp", run: moveLineUp, preventDefault: true },
  { key: "Alt-ArrowDown", run: moveLineDown, preventDefault: true },
  { key: isLinux ? "Ctrl-Shift-Alt-ArrowUp" : "Shift-Alt-ArrowUp", run: copyLineUp, preventDefault: true },
  { key: isLinux ? "Ctrl-Shift-Alt-ArrowDown" : "Shift-Alt-ArrowDown", run: copyLineDown, preventDefault: true },
  { key: isLinux ? "Shift-Alt-ArrowUp" : "Mod-Alt-ArrowUp", run: addCursorAbove },
  { key: isLinux ? "Shift-Alt-ArrowDown" : "Mod-Alt-ArrowDown", run: addCursorBelow },
  { key: "Mod-Shift-k", run: deleteLine },
  indentWithTab,
];

const overriddenArrowCommands = [copyLineUp, copyLineDown, addCursorAbove, addCursorBelow];
const editingKeymap = defaultKeymap.filter(({ run }) => !overriddenArrowCommands.some((command) => command === run));

export function createMarkdownEditor(parent: HTMLElement, text: string, onChange: (text: string) => void) {
  // Keep the file's CRLF convention while CodeMirror uses one position per newline.
  const crlf = text.includes("\r\n");
  const doc = text.replace(/\r\n?/g, "\n");
  return new EditorView({
    parent,
    state: EditorState.create({
      doc,
      selection: { anchor: doc.length },
      extensions: [
        EditorState.allowMultipleSelections.of(true), EditorState.tabSize.of(2),
        EditorView.lineWrapping, EditorView.clickAddsSelectionRange.of((event) => event.altKey),
        lineNumbers(), highlightActiveLineGutter(),
        drawSelection(), history(), search({ top: true, createPanel: createFindPanel }),
        Prec.high(keymap.of(bindings)),
        keymap.of([...historyKeymap, ...editingKeymap]),
        placeholder("# Escreva em Markdown…"),
        EditorView.contentAttributes.of({ spellcheck: "false", "aria-label": "Editor Markdown" }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const next = update.state.doc.toString();
            onChange(crlf ? next.replace(/\n/g, "\r\n") : next);
          }
        }),
      ],
    }),
  });
}
