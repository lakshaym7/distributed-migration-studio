import { describe, expect, it } from 'vitest';
import { correlationIdFromHeaders } from './correlation.js';

describe('correlationIdFromHeaders', () => {
  it('reuses an inbound x-correlation-id header', () => {
    expect(correlationIdFromHeaders({ 'x-correlation-id': 'abc-123' })).toBe('abc-123');
  });

  it('takes the first value when the header is an array', () => {
    expect(correlationIdFromHeaders({ 'x-correlation-id': ['first', 'second'] })).toBe('first');
  });

  it('mints a new UUID when the header is absent', () => {
    const id = correlationIdFromHeaders({});
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  });

  it('mints a new UUID when the header is an empty string', () => {
    const id = correlationIdFromHeaders({ 'x-correlation-id': '' });
    expect(id.length).toBeGreaterThan(0);
    expect(id).not.toBe('');
  });
});
