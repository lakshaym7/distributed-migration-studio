/**
 * Implements the timeout/cancellation contract documented on `ModelProvider`
 * once, so every provider shares identical, tested behavior instead of
 * reimplementing it.
 */
export type AbortReason = 'timeout' | 'cancelled';

export interface CombinedAbort {
  /** Pass this to `fetch`/any abort-aware API. */
  signal: AbortSignal;
  /** Which side caused the abort, once it has happened; undefined otherwise. */
  reason: () => AbortReason | undefined;
  /** Clears the internal timer and removes the listener on the caller's signal. Always call this, success or failure. */
  cleanup: () => void;
}

/**
 * Combines a caller-supplied `AbortSignal` with an internally-owned timeout
 * into a single signal. Whichever fires first wins and is reported by
 * `reason()`. If `userSignal` is already aborted, the combined signal is
 * synchronously aborted with reason `'cancelled'` before this function
 * returns — callers should check `signal.aborted` before doing any I/O.
 */
export function combineAbort(
  userSignal: AbortSignal | undefined,
  timeoutMs: number,
): CombinedAbort {
  const controller = new AbortController();
  let reason: AbortReason | undefined;

  const abort = (why: AbortReason): void => {
    if (controller.signal.aborted) return;
    reason = why;
    controller.abort();
  };

  if (userSignal?.aborted) {
    abort('cancelled');
  }

  const onUserAbort = (): void => abort('cancelled');
  userSignal?.addEventListener('abort', onUserAbort);

  const timer = setTimeout(() => abort('timeout'), timeoutMs);
  timer.unref?.();

  const cleanup = (): void => {
    clearTimeout(timer);
    userSignal?.removeEventListener('abort', onUserAbort);
  };

  return { signal: controller.signal, reason: () => reason, cleanup };
}
