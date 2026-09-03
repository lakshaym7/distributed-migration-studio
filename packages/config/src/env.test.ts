import { describe, expect, it } from 'vitest';
import { loadApiEnv, loadWebEnv, loadWorkerEnv } from './env.js';
import { ConfigValidationError } from './errors.js';

const validBaseEnv = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'info',
  POSTGRES_HOST: 'localhost',
  POSTGRES_PORT: '5433',
  POSTGRES_DB: 'migration_studio',
  POSTGRES_USER: 'migration_studio',
  POSTGRES_PASSWORD: 'secret',
  REDIS_HOST: 'localhost',
  REDIS_PORT: '6379',
  NATS_URL: 'nats://localhost:4222',
};

describe('loadApiEnv', () => {
  it('parses a fully valid environment and coerces numeric fields', () => {
    const env = loadApiEnv({
      ...validBaseEnv,
      API_HOST: '0.0.0.0',
      API_PORT: '4000',
      HEALTH_CHECK_TIMEOUT_MS: '1500',
    });

    expect(env.API_PORT).toBe(4000);
    expect(env.POSTGRES_PORT).toBe(5433);
    expect(env.HEALTH_CHECK_TIMEOUT_MS).toBe(1500);
    expect(typeof env.API_PORT).toBe('number');
  });

  it('applies documented defaults when optional fields are omitted', () => {
    const env = loadApiEnv(validBaseEnv);

    expect(env.API_HOST).toBe('0.0.0.0');
    expect(env.API_PORT).toBe(4000);
    expect(env.HEALTH_CHECK_TIMEOUT_MS).toBe(2000);
  });

  it('throws a ConfigValidationError with a readable message when a required field is missing', () => {
    const { POSTGRES_PASSWORD: _omit, ...envWithoutPassword } = validBaseEnv;

    expect(() => loadApiEnv(envWithoutPassword)).toThrow(ConfigValidationError);

    try {
      loadApiEnv(envWithoutPassword);
      expect.unreachable('loadApiEnv should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ConfigValidationError);
      expect((error as ConfigValidationError).message).toContain('POSTGRES_PASSWORD');
    }
  });

  it('rejects an out-of-range port', () => {
    expect(() => loadApiEnv({ ...validBaseEnv, API_PORT: '99999' })).toThrow(ConfigValidationError);
  });
});

describe('loadWorkerEnv', () => {
  it('parses a valid worker environment', () => {
    const env = loadWorkerEnv(validBaseEnv);
    expect(env.NATS_URL).toBe('nats://localhost:4222');
  });

  it('rejects a malformed NATS_URL', () => {
    expect(() => loadWorkerEnv({ ...validBaseEnv, NATS_URL: 'not-a-url' })).toThrow(
      ConfigValidationError,
    );
  });
});

describe('loadWebEnv', () => {
  it('applies the default API URL when not set', () => {
    const env = loadWebEnv({ NODE_ENV: 'test' });
    expect(env.NEXT_PUBLIC_API_URL).toBe('http://localhost:4000');
  });

  it('accepts an overridden API URL', () => {
    const env = loadWebEnv({ NODE_ENV: 'test', NEXT_PUBLIC_API_URL: 'https://api.example.com' });
    expect(env.NEXT_PUBLIC_API_URL).toBe('https://api.example.com');
  });
});
