import { describe, expect, it, vi } from 'vitest';
import { measureCheck } from './measure-check.js';

describe('measureCheck', () => {
  it('returns healthy with a measured latency when the probe resolves', async () => {
    const result = await measureCheck(
      'postgres',
      1000,
      async () => {
        await new Promise((resolve) => setTimeout(resolve, 5));
      },
      () => {},
    );

    expect(result.status).toBe('healthy');
    expect(result.latencyMs).not.toBeNull();
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
  });

  it('returns unhealthy with a sanitized message when the probe rejects, passing the raw error to onError', async () => {
    const onError = vi.fn();
    const rawError = new Error('password authentication failed for user "app" at 10.0.0.5:5432');

    const result = await measureCheck(
      'postgres',
      1000,
      async () => {
        throw rawError;
      },
      onError,
    );

    expect(result.status).toBe('unhealthy');
    expect(result.message).toBe('Health check failed');
    expect(result.message).not.toContain('10.0.0.5');
    expect(onError).toHaveBeenCalledWith(rawError);
  });

  it('returns unavailable with null latency when the probe exceeds the timeout', async () => {
    const result = await measureCheck(
      'nats',
      20,
      () => new Promise(() => {}), // never resolves
      () => {},
    );

    expect(result.status).toBe('unavailable');
    expect(result.latencyMs).toBeNull();
    expect(result.message).toBe('Health check timed out');
  });

  it('never throws, even when the probe throws synchronously', async () => {
    await expect(
      measureCheck(
        'redis',
        1000,
        () => {
          throw new Error('sync failure');
        },
        () => {},
      ),
    ).resolves.toMatchObject({ status: 'unhealthy' });
  });
});
