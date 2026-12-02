import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpClientError, httpRequest } from './http-client.js';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('httpRequest', () => {
  it('returns the parsed JSON body on success', async () => {
    globalThis.fetch = vi.fn(
      async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    ) as typeof fetch;

    const result = await httpRequest<{ ok: boolean }>({ baseUrl: 'http://x', path: '/y' });
    expect(result).toEqual({ ok: true });
  });

  it('sends the correlation id as a header', async () => {
    const fetchMock = vi.fn(
      async () => new Response('{}', { status: 200 }),
    ) as unknown as typeof fetch;
    globalThis.fetch = fetchMock;

    await httpRequest({ baseUrl: 'http://x', path: '/y', correlationId: 'corr-1' });

    const [, init] = (fetchMock as ReturnType<typeof vi.fn>).mock.calls[0] as [string, RequestInit];
    expect((init.headers as Record<string, string>)['x-correlation-id']).toBe('corr-1');
  });

  it('throws HttpClientError with code http_error on a non-2xx response, without retrying', async () => {
    const fetchMock = vi.fn(
      async () => new Response('server error', { status: 500 }),
    ) as unknown as typeof fetch;
    globalThis.fetch = fetchMock;

    await expect(httpRequest({ baseUrl: 'http://x', path: '/y' })).rejects.toMatchObject({
      code: 'http_error',
      status: 500,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('throws HttpClientError with code timeout when the request exceeds timeoutMs', async () => {
    globalThis.fetch = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('aborted', 'AbortError')),
          );
        }),
    ) as unknown as typeof fetch;

    await expect(
      httpRequest({ baseUrl: 'http://x', path: '/y', timeoutMs: 20 }),
    ).rejects.toMatchObject({
      code: 'timeout',
    });
  });

  it('throws HttpClientError with code network_error when fetch rejects for another reason', async () => {
    globalThis.fetch = vi.fn(async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;

    await expect(httpRequest({ baseUrl: 'http://x', path: '/y' })).rejects.toMatchObject({
      code: 'network_error',
    });
  });

  it('HttpClientError is a real Error subclass with a stable name', () => {
    const error = new HttpClientError('http_error', 'boom', 404);
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('HttpClientError');
    expect(error.status).toBe(404);
  });
});
