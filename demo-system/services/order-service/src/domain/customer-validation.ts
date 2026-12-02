import { HttpClientError, httpRequest } from '@demo/shared';

export type CustomerValidation = 'valid' | 'not_found' | 'unavailable';

export interface ValidateCustomerOptions {
  userServiceBaseUrl: string;
  timeoutMs: number;
  correlationId: string;
}

/**
 * order-service's one synchronous inter-service call: confirms the
 * customer exists via user-service's REST API before accepting an order.
 * Bounded timeout, no retries (a POST-triggering caller retrying this on
 * every transient blip would just add load) — a timeout or network error
 * is reported as `'unavailable'`, distinct from a confirmed `'not_found'`,
 * so the caller can return a different, sanitized error for each.
 */
export async function validateCustomer(
  customerId: string,
  options: ValidateCustomerOptions,
): Promise<CustomerValidation> {
  try {
    await httpRequest({
      baseUrl: options.userServiceBaseUrl,
      path: `/v1/users?customerId=${encodeURIComponent(customerId)}`,
      correlationId: options.correlationId,
      timeoutMs: options.timeoutMs,
    });
    return 'valid';
  } catch (error) {
    if (error instanceof HttpClientError && error.status === 404) {
      return 'not_found';
    }
    return 'unavailable';
  }
}
