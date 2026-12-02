/** Reuses an inbound X-Correlation-Id header if present, otherwise mints a new one. Framework-agnostic — works on any plain headers record. */
export function correlationIdFromHeaders(
  headers: Record<string, string | string[] | undefined>,
): string {
  const raw = headers['x-correlation-id'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value && value.length > 0 ? value : crypto.randomUUID();
}
