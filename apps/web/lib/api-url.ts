/**
 * Resolves the API base URL from NEXT_PUBLIC_API_URL, which Next.js inlines
 * into the client bundle at build time. Never hardcode a production URL —
 * this is the only place that should be read.
 */
export function getApiUrl(): string {
  return process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
}
