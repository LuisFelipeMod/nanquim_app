import { findMatches, type Query } from "./search";

self.onmessage = ({ data }: MessageEvent<{ texts: string[]; query: Query; limit: number }>) => {
  try {
    let remaining = data.limit;
    const matches = data.texts.map((text) => {
      const result = findMatches(text, data.query, remaining);
      remaining -= result.length;
      return result;
    });
    self.postMessage({ matches });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
