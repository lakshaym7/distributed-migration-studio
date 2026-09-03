'use client';

import { useCallback, useEffect, useState } from 'react';
import { modelDiagnosticsResponseSchema, systemStatusResponseSchema } from '@dms/shared-types';
import type { ModelDiagnosticsResponse, ModelProviderStatus } from '@dms/shared-types';
import { getApiUrl } from '@/lib/api-url';

type ConfigState =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'success'; model: ModelProviderStatus | undefined };

type DiagnosticState =
  | { kind: 'idle' }
  | { kind: 'running' }
  | { kind: 'error'; message: string }
  | { kind: 'success'; data: ModelDiagnosticsResponse };

export function ModelDiagnosticsPanel() {
  const apiUrl = getApiUrl();
  const [config, setConfig] = useState<ConfigState>({ kind: 'loading' });
  const [diagnostic, setDiagnostic] = useState<DiagnosticState>({ kind: 'idle' });

  const fetchConfig = useCallback(
    async (signal?: AbortSignal) => {
      setConfig({ kind: 'loading' });
      try {
        const response = await fetch(`${apiUrl}/api/v1/system/status`, {
          signal,
          cache: 'no-store',
        });
        if (!response.ok) {
          setConfig({ kind: 'error', message: `API responded with HTTP ${response.status}.` });
          return;
        }
        const json: unknown = await response.json();
        const parsed = systemStatusResponseSchema.safeParse(json);
        if (!parsed.success) {
          setConfig({ kind: 'error', message: 'API returned an unexpected response shape.' });
          return;
        }
        setConfig({ kind: 'success', model: parsed.data.model });
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        setConfig({ kind: 'error', message: `Unable to reach the API at ${apiUrl}.` });
      }
    },
    [apiUrl],
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchConfig(controller.signal);
    return () => controller.abort();
  }, [fetchConfig]);

  // This diagnostic runs a real local generation and can legitimately take
  // a while on a small model — no client-side timeout is imposed here; the
  // server enforces MODEL_TIMEOUT_MS and single-flights concurrent clicks.
  const runDiagnostic = useCallback(async () => {
    setDiagnostic({ kind: 'running' });
    try {
      const response = await fetch(`${apiUrl}/api/v1/model/diagnostics`, { method: 'POST' });
      const json: unknown = await response.json();
      const parsed = modelDiagnosticsResponseSchema.safeParse(json);
      if (!parsed.success) {
        setDiagnostic({
          kind: 'error',
          message: 'API returned an unexpected diagnostic response.',
        });
        return;
      }
      if (parsed.data.ok) {
        setDiagnostic({ kind: 'success', data: parsed.data });
      } else {
        setDiagnostic({
          kind: 'error',
          message: parsed.data.error?.message ?? 'Diagnostic failed.',
        });
      }
    } catch {
      setDiagnostic({ kind: 'error', message: `Unable to reach the API at ${apiUrl}.` });
    }
  }, [apiUrl]);

  const isRunning = diagnostic.kind === 'running';

  return (
    <section className="card">
      <div className="card-header">
        <h2>Model Diagnostics</h2>
        <button
          className="refresh-button"
          onClick={() => void runDiagnostic()}
          disabled={isRunning}
        >
          {isRunning ? 'Running…' : 'Run diagnostic'}
        </button>
      </div>

      {config.kind === 'loading' && <p className="empty-state">Loading model configuration…</p>}
      {config.kind === 'error' && <p className="empty-state">{config.message}</p>}
      {config.kind === 'success' && config.model && (
        <div className="dependency-list">
          <ConfigRow label="Provider" value={config.model.provider} />
          <ConfigRow label="Model" value={config.model.model} />
          <ConfigRow label="Ollama reachable" value={config.model.reachable ? 'Yes' : 'No'} />
          <ConfigRow
            label="Model installed"
            value={
              config.model.modelInstalled === null
                ? 'Unknown'
                : config.model.modelInstalled
                  ? 'Yes'
                  : 'No'
            }
          />
        </div>
      )}
      {config.kind === 'success' && !config.model && (
        <p className="empty-state">No model configuration reported by the API.</p>
      )}

      <div className="diagnostic-result">
        {diagnostic.kind === 'idle' && <p className="empty-state">No diagnostic run yet.</p>}
        {diagnostic.kind === 'running' && <p className="empty-state">Running diagnostic…</p>}

        {diagnostic.kind === 'error' && (
          <div
            className="overall-banner"
            style={{ background: 'var(--color-unhealthy-bg)', color: 'var(--color-unhealthy)' }}
          >
            <span className="status-dot" style={{ background: 'var(--color-unhealthy)' }} />
            {diagnostic.message}
          </div>
        )}

        {diagnostic.kind === 'success' && (
          <div
            className="overall-banner"
            style={{ background: 'var(--color-healthy-bg)', color: 'var(--color-healthy)' }}
          >
            <span className="status-dot" style={{ background: 'var(--color-healthy)' }} />
            Diagnostic passed
            {diagnostic.data.latencyMs !== null
              ? ` — ${diagnostic.data.latencyMs.toFixed(0)} ms`
              : ''}
          </div>
        )}
      </div>
    </section>
  );
}

function ConfigRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="dependency-row">
      <span className="dependency-name">{label}</span>
      <span className="dependency-meta">{value}</span>
    </div>
  );
}
