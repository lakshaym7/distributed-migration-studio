import type { ModelProviderStatus } from '@dms/shared-types';
import type { ModelGateway } from '@dms/model-gateway';

/**
 * Reports model-provider readiness for the system-status response. Never
 * throws — a failed availability check becomes `status: 'unavailable'`,
 * mirroring how `apps/api/src/dependencies/*` handle Postgres/Redis/NATS.
 */
export async function getModelStatus(
  gateway: ModelGateway,
  configuredProvider: string,
  configuredModel: string,
): Promise<ModelProviderStatus> {
  try {
    const availability = await gateway.checkAvailability();
    return {
      provider: configuredProvider,
      model: configuredModel,
      reachable: availability.reachable,
      modelInstalled: availability.modelInstalled ?? null,
      status: availability.available
        ? 'healthy'
        : availability.reachable
          ? 'unhealthy'
          : 'unavailable',
      latencyMs: availability.latencyMs,
      message: availability.message,
    };
  } catch {
    return {
      provider: configuredProvider,
      model: configuredModel,
      reachable: false,
      modelInstalled: null,
      status: 'unavailable',
      latencyMs: null,
      message: 'Model availability check failed',
    };
  }
}
