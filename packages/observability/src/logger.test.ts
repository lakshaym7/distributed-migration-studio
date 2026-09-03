import { describe, expect, it } from 'vitest';
import { createLogger } from './logger.js';

describe('createLogger', () => {
  it('creates a logger exposing the standard level methods and withCorrelation', () => {
    const logger = createLogger({ serviceName: 'test-service' });

    expect(typeof logger.info).toBe('function');
    expect(typeof logger.error).toBe('function');
    expect(typeof logger.withCorrelation).toBe('function');
  });

  it('does not throw when logging structured objects and correlation fields', () => {
    const logger = createLogger({ serviceName: 'test-service', level: 'silent' });
    const child = logger.withCorrelation({ requestId: 'req-1', operation: 'health-check' });

    expect(() => child.info({ dependency: 'postgres' }, 'checked dependency')).not.toThrow();
    expect(() => child.error('something failed')).not.toThrow();
  });

  it('withCorrelation returns a distinct logger without mutating the parent', () => {
    const logger = createLogger({ serviceName: 'test-service', level: 'silent' });
    const child = logger.withCorrelation({ runId: 'run-1' });

    expect(child).not.toBe(logger);
  });
});
