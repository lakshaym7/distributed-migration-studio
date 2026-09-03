import type { LivenessResponse } from '@dms/shared-types';

/** Liveness never checks dependencies — it only confirms the process itself is running. */
export function getLiveness(startedAt: number): LivenessResponse {
  return { status: 'ok', uptimeSeconds: Math.round((Date.now() - startedAt) / 1000) };
}
