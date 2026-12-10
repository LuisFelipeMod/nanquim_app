import type { Match, Query } from "../search";
import { searchOptions } from "../search";

export function SearchOptions({ query, onChange }: { query: Query; onChange: (query: Query) => void }) {
  return <div className="search-options">
    {searchOptions.map(([key, label, title]) => (
      <button key={key} type="button" title={title} aria-label={title}
        aria-pressed={query[key]} onClick={() => onChange({ ...query, [key]: !query[key] })}>
        {label}
      </button>
    ))}
  </div>;
}

export function SearchExcerpt({ match }: { match: Match }) {
  const found = match.found.length > 160 ? `${match.found.slice(0, 160)}…` : match.found;
  return <span className="search-excerpt">{match.before}<mark>{found || "∅"}</mark>{match.after}</span>;
}
