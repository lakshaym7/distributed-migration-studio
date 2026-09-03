import { describe, expect, it, vi } from 'vitest';
import { SingleFlightGuard } from './single-flight.js';

describe('SingleFlightGuard', () => {
  it('runs the function and returns its result', async () => {
    const guard = new SingleFlightGuard<number>();
    const result = await guard.run(async () => 42);
    expect(result).toBe(42);
  });

  it('shares one in-flight call across concurrent run() calls', async () => {
    const guard = new SingleFlightGuard<number>();
    const fn = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return 1;
    });

    const [a, b] = await Promise.all([guard.run(fn), guard.run(fn)]);

    expect(a).toBe(1);
    expect(b).toBe(1);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('reports isRunning while in flight and false once settled', async () => {
    const guard = new SingleFlightGuard<number>();
    let resolveFn: (value: number) => void = () => {};
    const fn = () => new Promise<number>((resolve) => (resolveFn = resolve));

    expect(guard.isRunning).toBe(false);
    const promise = guard.run(fn);
    expect(guard.isRunning).toBe(true);

    resolveFn(1);
    await promise;
    expect(guard.isRunning).toBe(false);
  });

  it('starts a fresh call after the previous one has settled', async () => {
    const guard = new SingleFlightGuard<number>();
    const fn = vi.fn(async () => 1);

    await guard.run(fn);
    await guard.run(fn);

    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('allows a new call after the previous one rejected', async () => {
    const guard = new SingleFlightGuard<number>();

    await expect(
      guard.run(async () => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');

    expect(guard.isRunning).toBe(false);
    await expect(guard.run(async () => 7)).resolves.toBe(7);
  });
});
