/**
 * Incremental newline-delimited JSON parser. Network chunks never align
 * with NDJSON record boundaries — a single `fetch` body chunk may contain
 * zero, one, or several complete lines, plus a trailing partial line that
 * only completes on the next chunk. This class owns that buffering so
 * `OllamaProvider` never has to think about it.
 */
export class NdjsonParser {
  private buffer = '';

  /** Feed one chunk of decoded text; returns every complete JSON object it now contains, in order. */
  push(chunk: string): unknown[] {
    this.buffer += chunk;
    const lines = this.buffer.split('\n');
    // The last element is either '' (buffer ended exactly on a newline) or
    // a partial line — either way it is not yet a complete record.
    this.buffer = lines.pop() ?? '';

    const results: unknown[] = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.length === 0) continue;
      results.push(this.parseLine(trimmed));
    }
    return results;
  }

  /** Call once the stream has ended; returns a parsed final object if a complete, unterminated line remains. */
  flush(): unknown[] {
    const trimmed = this.buffer.trim();
    this.buffer = '';
    if (trimmed.length === 0) return [];
    return [this.parseLine(trimmed)];
  }

  private parseLine(line: string): unknown {
    try {
      return JSON.parse(line);
    } catch (cause) {
      throw new NdjsonParseError(line, cause);
    }
  }
}

export class NdjsonParseError extends Error {
  readonly line: string;

  constructor(line: string, cause: unknown) {
    // Truncate defensively: an NDJSON line here is model output, not a secret,
    // but there is no reason to put an unbounded blob into an error message.
    const preview = line.length > 200 ? `${line.slice(0, 200)}…` : line;
    super(`Malformed NDJSON line: ${preview}`, { cause });
    this.name = 'NdjsonParseError';
    this.line = line;
  }
}
