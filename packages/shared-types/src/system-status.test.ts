import { describe, expect, it } from 'vitest';
import {
  deriveSystemHealthState,
  systemStatusResponseSchema,
  type DependencyStatus,
} from './system-status.js';

function dep(overrides: Partial<DependencyStatus>): DependencyStatus {
  return { name: 'postgres', status: 'healthy', latencyMs: 5, ...overrides };
}

describe('systemStatusResponseSchema', () => {
  it('accepts a well-formed response', () => {
    const result = systemStatusResponseSchema.safeParse({
      status: 'healthy',
      checkedAt: new Date().toISOString(),
      dependencies: [
        { name: 'postgres', status: 'healthy', latencyMs: 4.2 },
        { name: 'redis', status: 'healthy', latencyMs: 1, message: 'PONG' },
        { name: 'nats', status: 'unavailable', latencyMs: null },
      ],
    });

    expect(result.success).toBe(true);
  });

  it('rejects an unknown dependency name', () => {
    const result = systemStatusResponseSchema.safeParse({
      status: 'healthy',
      checkedAt: new Date().toISOString(),
      dependencies: [{ name: 'mongo', status: 'healthy', latencyMs: 1 }],
    });

    expect(result.success).toBe(false);
  });

  it('rejects a negative latency', () => {
    const result = systemStatusResponseSchema.safeParse({
      status: 'healthy',
      checkedAt: new Date().toISOString(),
      dependencies: [{ name: 'postgres', status: 'healthy', latencyMs: -1 }],
    });

    expect(result.success).toBe(false);
  });

  it('rejects a non-ISO checkedAt', () => {
    const result = systemStatusResponseSchema.safeParse({
      status: 'healthy',
      checkedAt: 'not-a-date',
      dependencies: [],
    });

    expect(result.success).toBe(false);
  });
});

describe('deriveSystemHealthState', () => {
  it('returns healthy when every dependency is healthy', () => {
    expect(deriveSystemHealthState([dep({ status: 'healthy' }), dep({ status: 'healthy' })])).toBe(
      'healthy',
    );
  });

  it('returns unhealthy when every dependency is unhealthy or unavailable', () => {
    expect(
      deriveSystemHealthState([dep({ status: 'unhealthy' }), dep({ status: 'unavailable' })]),
    ).toBe('unhealthy');
  });

  it('returns degraded when dependencies are mixed', () => {
    expect(
      deriveSystemHealthState([dep({ status: 'healthy' }), dep({ status: 'unhealthy' })]),
    ).toBe('degraded');
  });

  it('returns unhealthy for an empty dependency list', () => {
    expect(deriveSystemHealthState([])).toBe('unhealthy');
  });
});
