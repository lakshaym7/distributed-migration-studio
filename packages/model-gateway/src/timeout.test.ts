import { describe, expect, it, vi } from 'vitest';
import { combineAbort } from './timeout.js';

describe('combineAbort', () => {
  it('does not abort before the timeout or a caller abort', () => {
    const combined = combineAbort(undefined, 1000);
    expect(combined.signal.aborted).toBe(false);
    expect(combined.reason()).toBeUndefined();
    combined.cleanup();
  });

  it('aborts with reason "timeout" once the timeout elapses', async () => {
    vi.useFakeTimers();
    const combined = combineAbort(undefined, 50);

    vi.advanceTimersByTime(50);
    expect(combined.signal.aborted).toBe(true);
    expect(combined.reason()).toBe('timeout');

    combined.cleanup();
    vi.useRealTimers();
  });

  it('aborts with reason "cancelled" when the caller signal fires first', () => {
    const controller = new AbortController();
    const combined = combineAbort(controller.signal, 10_000);

    controller.abort();

    expect(combined.signal.aborted).toBe(true);
    expect(combined.reason()).toBe('cancelled');
    combined.cleanup();
  });

  it('fails immediately with reason "cancelled" when the signal is already aborted', () => {
    const controller = new AbortController();
    controller.abort();

    const combined = combineAbort(controller.signal, 10_000);

    expect(combined.signal.aborted).toBe(true);
    expect(combined.reason()).toBe('cancelled');
    combined.cleanup();
  });

  it('whichever fires first wins — cancellation before timeout', () => {
    vi.useFakeTimers();
    const controller = new AbortController();
    const combined = combineAbort(controller.signal, 1000);

    controller.abort();
    vi.advanceTimersByTime(1000);

    expect(combined.reason()).toBe('cancelled');
    combined.cleanup();
    vi.useRealTimers();
  });

  it('cleanup() clears the timer so it never fires after cleanup', () => {
    vi.useFakeTimers();
    const combined = combineAbort(undefined, 50);
    combined.cleanup();

    vi.advanceTimersByTime(50);

    expect(combined.signal.aborted).toBe(false);
    vi.useRealTimers();
  });

  it('cleanup() removes the listener from the caller signal', () => {
    const controller = new AbortController();
    const combined = combineAbort(controller.signal, 10_000);
    combined.cleanup();

    // Aborting after cleanup must not affect the already-returned signal.
    controller.abort();
    expect(combined.signal.aborted).toBe(false);
  });
});
