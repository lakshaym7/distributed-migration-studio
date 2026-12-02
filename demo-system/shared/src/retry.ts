export interface RetryOptions {
  attempts?: number;
  initialDelayMs?: number;
  maxDelayMs?: number;
  onAttemptFailed?: (error: unknown, attempt: number, attempts: number) => void;
}

/**
 * Retries `fn` with bounded exponential backoff — used for the *initial*
 * connection to a required dependency at startup (never for ordinary
 * request handling, which must not retry blindly). Throws the last error
 * once `attempts` is exhausted.
 */
export async function connectWithRetry<T>(
  fn: () => Promise<T>,
  options: RetryOptions = {},
): Promise<T> {
  const attempts = options.attempts ?? 5;
  const initialDelayMs = options.initialDelayMs ?? 250;
  const maxDelayMs = options.maxDelayMs ?? 5000;

  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      options.onAttemptFailed?.(error, attempt, attempts);
      if (attempt === attempts) break;
      const delay = Math.min(initialDelayMs * 2 ** (attempt - 1), maxDelayMs);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
  throw lastError;
}
