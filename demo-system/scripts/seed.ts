/**
 * Deterministic seed data for demo scenarios. Idempotent — safe to re-run
 * (upserts by SKU). Three products, each existing to make a specific
 * scenario possible:
 *   - SKU-001:    plenty of stock  -> the successful-order scenario.
 *   - SKU-LOW:    only 1 in stock  -> the insufficient-inventory scenario.
 *   - SKU-DECLINE: plenty of stock, but payment-service's documented
 *                  deterministic rule always declines any order containing
 *                  it -> the payment-failure scenario.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';
import { loadDemoServiceEnv } from '@dms/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, '../../.env') });

const PRODUCTS = [
  { sku: 'SKU-001', availableQuantity: 100, unitPriceCents: 1999 },
  { sku: 'SKU-LOW', availableQuantity: 1, unitPriceCents: 4999 },
  { sku: 'SKU-DECLINE', availableQuantity: 50, unitPriceCents: 2999 },
];

async function main(): Promise<void> {
  const env = loadDemoServiceEnv('inventory-service', 'INVENTORY_SERVICE', 4003);
  const client = new Client({
    host: env.db.host,
    port: env.db.port,
    database: env.db.database,
    user: env.db.user,
    password: env.db.password,
  });
  await client.connect();

  try {
    for (const product of PRODUCTS) {
      await client.query(
        `INSERT INTO products (sku, available_quantity, unit_price_cents)
         VALUES ($1, $2, $3)
         ON CONFLICT (sku) DO UPDATE
           SET available_quantity = EXCLUDED.available_quantity,
               unit_price_cents = EXCLUDED.unit_price_cents,
               updated_at = now()`,
        [product.sku, product.availableQuantity, product.unitPriceCents],
      );
      console.log(
        `  seeded ${product.sku} (qty=${product.availableQuantity}, price=${product.unitPriceCents}c)`,
      );
    }
  } finally {
    await client.end();
  }

  console.log('\ndemo:seed completed.');
}

main().catch((error: unknown) => {
  console.error('demo:seed FAILED');
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
