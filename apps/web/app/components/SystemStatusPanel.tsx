'use client';

import { useCallback, useEffect, useState } from 'react';
import { systemStatusResponseSchema } from '@dms/shared-types';
import type { DependencyStatus, SystemStatusResponse } from '@dms/shared-types';
import { getApiUrl } from '@/lib/api-url';

type PanelState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'success'; data: SystemStatusResponse };

const STATUS_LABEL: Record<DependencyStatus['status'], string> = {
  healthy: 'Healthy',
  unhealthy: 'Unhealthy',
  unavailable: 'Unavailable',
};

const OVERALL_LABEL: Record<SystemStatusResponse['status'], string> = {
  healthy: 'All systems operational',
  degraded: 'Degraded — some dependencies are unhealthy',
  unhealthy: 'Unhealthy — dependencies are unreachable',
};

export function SystemStatusPanel() {
  const [state, setState] = useState<PanelState>({ kind: 'loading' });
  const apiUrl = getApiUrl();

  const fetchStatus = useCallback(
    async (signal?: AbortSignal) => {
      setState({ kind: 'loading' });
      try {
        const response = await fetch(`${apiUrl}/api/v1/system/status`, {
          signal,
          cache: 'no-store',
        });

        if (!response.ok) {
          setState({ kind: 'error', message: `API responded with HTTP ${response.status}.` });
          return;
        }

        const json: unknown = await response.json();
        const parsed = systemStatusResponseSchema.safeParse(json);
        if (!parsed.success) {
          setState({ kind: 'error', message: 'API returned an unexpected response shape.' });
          return;
        }

        setState({ kind: 'success', data: parsed.data });
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setState({ kind: 'error', message: `Unable to reach the API at ${apiUrl}.` });
      }
    },
    [apiUrl],
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchStatus(controller.signal);
    return () => controller.abort();
  }, [fetchStatus]);

  const isLoading = state.kind === 'loading';

  return (
    <section className="card">
      <div className="card-header">
        <h2>System Status</h2>
        <button className="refresh-button" onClick={() => void fetchStatus()} disabled={isLoading}>
          {isLoading ? 'Checking…' : 'Refresh'}
        </button>
      </div>

      {state.kind === 'loading' && <p className="empty-state">Checking dependency health…</p>}

      {state.kind === 'error' && (
        <div
          className="overall-banner"
          style={{ background: 'var(--color-unhealthy-bg)', color: 'var(--color-unhealthy)' }}
        >
          <span className="status-dot" style={{ background: 'var(--color-unhealthy)' }} />
          {state.message}
        </div>
      )}

      {state.kind === 'success' && (
        <>
          <OverallBanner status={state.data.status} />
          <div className="dependency-list">
            {state.data.dependencies.map((dependency) => (
              <DependencyRow key={dependency.name} dependency={dependency} />
            ))}
          </div>
          <p className="checked-at">
            Last checked: {new Date(state.data.checkedAt).toLocaleString()}
          </p>
        </>
      )}
    </section>
  );
}

function OverallBanner({ status }: { status: SystemStatusResponse['status'] }) {
  const colorVar =
    status === 'healthy'
      ? '--color-healthy'
      : status === 'degraded'
        ? '--color-unavailable'
        : '--color-unhealthy';
  const bgVar =
    status === 'healthy'
      ? '--color-healthy-bg'
      : status === 'degraded'
        ? '--color-degraded-bg'
        : '--color-unhealthy-bg';

  return (
    <div
      className="overall-banner"
      style={{ background: `var(${bgVar})`, color: `var(${colorVar})` }}
    >
      <span className="status-dot" style={{ background: `var(${colorVar})` }} />
      {OVERALL_LABEL[status]}
    </div>
  );
}

function DependencyRow({ dependency }: { dependency: DependencyStatus }) {
  const colorVar =
    dependency.status === 'healthy'
      ? '--color-healthy'
      : dependency.status === 'unhealthy'
        ? '--color-unhealthy'
        : '--color-unavailable';
  const bgVar =
    dependency.status === 'healthy'
      ? '--color-healthy-bg'
      : dependency.status === 'unhealthy'
        ? '--color-unhealthy-bg'
        : '--color-unavailable-bg';

  return (
    <div className="dependency-row">
      <span className="dependency-name">{dependency.name}</span>
      <div className="dependency-meta">
        {dependency.latencyMs !== null && <span>{dependency.latencyMs.toFixed(1)} ms</span>}
        <span
          className="status-badge"
          style={{ background: `var(${bgVar})`, color: `var(${colorVar})` }}
        >
          {STATUS_LABEL[dependency.status]}
        </span>
      </div>
    </div>
  );
}
