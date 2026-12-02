/**
 * Deterministic, documented decline rule — this is a simulation, never a
 * real payment provider. Any order containing the SKU `SKU-DECLINE`
 * deterministically declines; everything else deterministically
 * authorizes. See demo-system/README.md for the full rationale (no random
 * failures in ordinary tests/scenarios).
 */
export const DECLINE_TRIGGER_SKU = 'SKU-DECLINE';

export interface ReservedItem {
  sku: string;
}

export type AuthorizationDecision = { status: 'AUTHORIZED' } | { status: 'DECLINED' };

export function decideAuthorization(reservations: ReservedItem[]): AuthorizationDecision {
  const declined = reservations.some((item) => item.sku === DECLINE_TRIGGER_SKU);
  return declined ? { status: 'DECLINED' } : { status: 'AUTHORIZED' };
}
