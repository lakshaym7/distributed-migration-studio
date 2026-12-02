import { describe, expect, it } from 'vitest';
import { loadDemoServiceEnv } from './demo.js';
import { ConfigValidationError } from './errors.js';

const validEnv = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  ORDER_SERVICE_PORT: '4002',
  ORDER_SERVICE_DB_NAME: 'demo_orders',
  ORDER_SERVICE_DB_USER: 'demo_orders_app',
  ORDER_SERVICE_DB_PASSWORD: 'secret',
};

describe('loadDemoServiceEnv', () => {
  it('parses a valid environment into a normalized, prefix-free shape', () => {
    const env = loadDemoServiceEnv('order-service', 'ORDER_SERVICE', 4002, validEnv);

    expect(env.port).toBe(4002);
    expect(env.db).toEqual({
      host: 'localhost',
      port: 5433,
      database: 'demo_orders',
      user: 'demo_orders_app',
      password: 'secret',
    });
    expect(env.natsUrl).toBe('nats://localhost:4222');
    expect(env.healthCheckTimeoutMs).toBe(2000);
  });

  it('applies the given default port when the prefixed port var is absent', () => {
    const { ORDER_SERVICE_PORT: _omit, ...withoutPort } = validEnv;
    const env = loadDemoServiceEnv('order-service', 'ORDER_SERVICE', 4002, withoutPort);
    expect(env.port).toBe(4002);
  });

  it('throws a ConfigValidationError naming the missing required field', () => {
    const { ORDER_SERVICE_DB_PASSWORD: _omit, ...withoutPassword } = validEnv;

    expect(() =>
      loadDemoServiceEnv('order-service', 'ORDER_SERVICE', 4002, withoutPassword),
    ).toThrow(ConfigValidationError);
    try {
      loadDemoServiceEnv('order-service', 'ORDER_SERVICE', 4002, withoutPassword);
      expect.unreachable();
    } catch (error) {
      expect((error as ConfigValidationError).message).toContain('ORDER_SERVICE_DB_PASSWORD');
    }
  });

  it('keeps two different services isolated by prefix', () => {
    const combined = {
      ...validEnv,
      INVENTORY_SERVICE_PORT: '4003',
      INVENTORY_SERVICE_DB_NAME: 'demo_inventory',
      INVENTORY_SERVICE_DB_USER: 'demo_inventory_app',
      INVENTORY_SERVICE_DB_PASSWORD: 'other-secret',
    };

    const order = loadDemoServiceEnv('order-service', 'ORDER_SERVICE', 4002, combined);
    const inventory = loadDemoServiceEnv('inventory-service', 'INVENTORY_SERVICE', 4003, combined);

    expect(order.db.database).toBe('demo_orders');
    expect(inventory.db.database).toBe('demo_inventory');
    expect(order.port).not.toBe(inventory.port);
  });
});
