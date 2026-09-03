import { describe, expect, it } from 'vitest';
import { NdjsonParser, NdjsonParseError } from './ndjson.js';

describe('NdjsonParser', () => {
  it('parses a single complete line delivered in one chunk', () => {
    const parser = new NdjsonParser();
    const events = parser.push('{"a":1}\n');
    expect(events).toEqual([{ a: 1 }]);
  });

  it('parses multiple complete lines delivered in one chunk', () => {
    const parser = new NdjsonParser();
    const events = parser.push('{"a":1}\n{"a":2}\n{"a":3}\n');
    expect(events).toEqual([{ a: 1 }, { a: 2 }, { a: 3 }]);
  });

  it('buffers a line split across two chunks and emits it once complete', () => {
    const parser = new NdjsonParser();
    expect(parser.push('{"a":1')).toEqual([]);
    expect(parser.push(',"b":2}\n')).toEqual([{ a: 1, b: 2 }]);
  });

  it('buffers a line split across three chunks', () => {
    const parser = new NdjsonParser();
    expect(parser.push('{"a"')).toEqual([]);
    expect(parser.push(':1,"b"')).toEqual([]);
    expect(parser.push(':2}\n')).toEqual([{ a: 1, b: 2 }]);
  });

  it('handles a chunk boundary that lands exactly on a newline', () => {
    const parser = new NdjsonParser();
    expect(parser.push('{"a":1}\n')).toEqual([{ a: 1 }]);
    expect(parser.push('{"a":2}\n')).toEqual([{ a: 2 }]);
  });

  it('handles a chunk containing a complete line plus a trailing partial line', () => {
    const parser = new NdjsonParser();
    const events = parser.push('{"a":1}\n{"a":2');
    expect(events).toEqual([{ a: 1 }]);
    expect(parser.push('}\n')).toEqual([{ a: 2 }]);
  });

  it('skips blank lines', () => {
    const parser = new NdjsonParser();
    const events = parser.push('{"a":1}\n\n{"a":2}\n');
    expect(events).toEqual([{ a: 1 }, { a: 2 }]);
  });

  it('throws NdjsonParseError for a malformed line', () => {
    const parser = new NdjsonParser();
    expect(() => parser.push('{not json}\n')).toThrow(NdjsonParseError);
  });

  it('flush() returns a final complete line that never had a trailing newline', () => {
    const parser = new NdjsonParser();
    parser.push('{"a":1}\n{"a":2}');
    expect(parser.flush()).toEqual([{ a: 2 }]);
  });

  it('flush() returns nothing when the buffer is empty', () => {
    const parser = new NdjsonParser();
    parser.push('{"a":1}\n');
    expect(parser.flush()).toEqual([]);
  });
});
