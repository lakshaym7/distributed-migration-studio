import { describe, expect, it, vi } from 'vitest';
import { createLogger } from '@dms/observability';
import { createShutdownHandler } from '../shutdown.js';

function silentLogger() {
  return createLogger({ serviceName: 'worker-test', level: 'silent' });
}

describe('createShutdownHandler', () => {
  it('closes every resource and exits with code 0', async () => {
    const closeA = vi.fn().mockResolvedValue(undefined);
    const closeB = vi.fn().mockResolvedValue(undefined);
    const exit = vi.fn();

    const shutdown = createShutdownHandler(
      [
        { name: 'a', close: closeA },
        { name: 'b', close: closeB },
      ],
      silentLogger(),
      exit,
    );

    await shutdown('SIGTERM');

    expect(closeA).toHaveBeenCalledTimes(1);
    expect(closeB).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('still closes and exits when one resource fails to close', async () => {
    const closeA = vi.fn().mockRejectedValue(new Error('close failed'));
    const closeB = vi.fn().mockResolvedValue(undefined);
    const exit = vi.fn();

    const shutdown = createShutdownHandler(
      [
        { name: 'a', close: closeA },
        { name: 'b', close: closeB },
      ],
      silentLogger(),
      exit,
    );

    await expect(shutdown('SIGINT')).resolves.toBeUndefined();
    expect(closeB).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('is idempotent — a second concurrent call is a no-op', async () => {
    let resolveClose: () => void = () => {};
    const close = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveClose = resolve;
        }),
    );
    const exit = vi.fn();

    const shutdown = createShutdownHandler([{ name: 'a', close }], silentLogger(), exit);

    const first = shutdown('SIGTERM');
    const second = shutdown('SIGINT');

    resolveClose();
    await Promise.all([first, second]);

    expect(close).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });
});
