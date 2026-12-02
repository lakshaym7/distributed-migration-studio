/**
 * Minimal REST client for the one legitimate synchronous inter-service call
 * in this demo (order-service validating a customer against user-service).
 * Bounded timeout, sanitized typed errors, correlation-id propagation —
 * and deliberately no automatic retries. Retrying a non-idempotent POST
 * blindly is exactly the kind of thing this package should never do;
 * retries, where they make sense at all, are the caller's decision for
 * calls it knows are idempotent.
 */
export type HttpClientErrorCode = 'timeout' | 'network_error' | 'http_error';

export class HttpClientError extends Error {
  readonly code: HttpClientErrorCode;
  readonly status?: number;

  constructor(code: HttpClientErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'HttpClientError';
    this.code = code;
    this.status = status;
  }
}

export interface HttpRequestOptions {
  baseUrl: string;
  path: string;
  method?: string;
  body?: unknown;
  correlationId?: string;
  timeoutMs?: number;
}

export async function httpRequest<T>(options: HttpRequestOptions): Promise<T> {
  const timeoutMs = options.timeoutMs ?? 5000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();

  try {
    const response = await fetch(`${options.baseUrl}${options.path}`, {
      method: options.method ?? 'GET',
      headers: {
        'content-type': 'application/json',
        ...(options.correlationId ? { 'x-correlation-id': options.correlationId } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new HttpClientError(
        'http_error',
        `Request to ${options.path} failed with HTTP ${response.status}`,
        response.status,
      );
    }
    return (await response.json()) as T;
  } catch (error) {
    if (error instanceof HttpClientError) throw error;
    if (error instanceof Error && error.name === 'AbortError') {
      throw new HttpClientError(
        'timeout',
        `Request to ${options.path} timed out after ${timeoutMs}ms`,
      );
    }
    throw new HttpClientError('network_error', `Could not reach ${options.path}`);
  } finally {
    clearTimeout(timer);
  }
}
