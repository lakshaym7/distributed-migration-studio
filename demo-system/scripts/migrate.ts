/**
 * Idempotent, re-runnable database setup for the demo system:
 *   1. As the platform's existing admin Postgres role (from .env,
 *      POSTGRES_USER/PASSWORD — the same one apps/api uses), create each
 *      demo service's least-privilege role and database if they don't
 *      already exist. Never touches an existing role/database.
 *   2. Connects to each service's own database as that service's own role
 *      (never as admin beyond step 1) and applies that service's numbered
 *      SQL migrations in order, tracked in a per-database
 *      `schema_migrations` table, skipping ones already applied.
 *
 * Safe to run against a fresh environment or a repeatedly against one
 * that's already set up — this is intentionally NOT docker-compose's
 * postgres init-script mechanism (that only ever runs once, on a brand
 * new data volume; the platform's postgres container from Milestone 1 is
 * long-lived and already initialized).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadDotenv } from 'dotenv';
import { Client } from 'pg';
import { postgresEnvSchema } from '@dms/config';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, '../../.env') });

const admin = postgresEnvSchema.parse(process.env);

interface DemoServiceDbSpec {
  name: string;
  envPrefix: string;
  migrationsDir: string;
}

const SERVICES: DemoServiceDbSpec[] = [
  { name: 'user-service', envPrefix: 'USER_SERVICE', migrationsDir: 'user-service' },
  { name: 'order-service', envPrefix: 'ORDER_SERVICE', migrationsDir: 'order-service' },
  { name: 'inventory-service', envPrefix: 'INVENTORY_SERVICE', migrationsDir: 'inventory-service' },
  { name: 'payment-service', envPrefix: 'PAYMENT_SERVICE', migrationsDir: 'payment-service' },
  {
    name: 'notification-service',
    envPrefix: 'NOTIFICATION_SERVICE',
    migrationsDir: 'notification-service',
  },
];

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable "${name}" — see .env.example.`);
  }
  return value;
}

function credsFor(spec: DemoServiceDbSpec): { dbName: string; dbUser: string; dbPassword: string } {
  return {
    dbName: requiredEnv(`${spec.envPrefix}_DB_NAME`),
    dbUser: requiredEnv(`${spec.envPrefix}_DB_USER`),
    dbPassword: requiredEnv(`${spec.envPrefix}_DB_PASSWORD`),
  };
}

async function ensureRoleAndDatabase(spec: DemoServiceDbSpec): Promise<void> {
  const creds = credsFor(spec);
  const adminClient = new Client({
    host: admin.POSTGRES_HOST,
    port: admin.POSTGRES_PORT,
    user: admin.POSTGRES_USER,
    password: admin.POSTGRES_PASSWORD,
    database: 'postgres',
  });
  await adminClient.connect();
  try {
    const roleExists = await adminClient.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [
      creds.dbUser,
    ]);
    if (roleExists.rowCount === 0) {
      // Role/db names come only from server-side env config, never request
      // input, so string-building the identifier here is safe.
      await adminClient.query(
        `CREATE ROLE "${creds.dbUser}" LOGIN PASSWORD '${creds.dbPassword.replace(/'/g, "''")}'`,
      );
      console.log(`  created role "${creds.dbUser}"`);
    } else {
      console.log(`  role "${creds.dbUser}" already exists`);
    }

    const dbExists = await adminClient.query('SELECT 1 FROM pg_database WHERE datname = $1', [
      creds.dbName,
    ]);
    if (dbExists.rowCount === 0) {
      await adminClient.query(`CREATE DATABASE "${creds.dbName}" OWNER "${creds.dbUser}"`);
      console.log(`  created database "${creds.dbName}" (owner "${creds.dbUser}")`);
    } else {
      console.log(`  database "${creds.dbName}" already exists`);
    }
  } finally {
    await adminClient.end();
  }
}

async function applyMigrations(spec: DemoServiceDbSpec): Promise<void> {
  const creds = credsFor(spec);
  const client = new Client({
    host: admin.POSTGRES_HOST,
    port: admin.POSTGRES_PORT,
    user: creds.dbUser,
    password: creds.dbPassword,
    database: creds.dbName,
  });
  await client.connect();
  try {
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         filename TEXT PRIMARY KEY,
         applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
       )`,
    );

    const migrationsPath = path.resolve(__dirname, '../database', spec.migrationsDir);
    const files = fs
      .readdirSync(migrationsPath)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    const applied = await client.query<{ filename: string }>(
      'SELECT filename FROM schema_migrations',
    );
    const appliedSet = new Set(applied.rows.map((r) => r.filename));

    for (const file of files) {
      if (appliedSet.has(file)) {
        console.log(`  ${file}: already applied`);
        continue;
      }
      const sql = fs.readFileSync(path.join(migrationsPath, file), 'utf-8');
      await client.query('BEGIN');
      try {
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
        console.log(`  ${file}: applied`);
      } catch (error) {
        await client.query('ROLLBACK');
        throw new Error(`Migration ${spec.name}/${file} failed: ${(error as Error).message}`);
      }
    }
  } finally {
    await client.end();
  }
}

async function main(): Promise<void> {
  console.log('Ensuring roles and databases...');
  for (const spec of SERVICES) {
    console.log(`${spec.name}:`);
    await ensureRoleAndDatabase(spec);
  }

  console.log('\nApplying migrations...');
  for (const spec of SERVICES) {
    console.log(`${spec.name}:`);
    await applyMigrations(spec);
  }

  console.log('\ndemo:migrate completed.');
}

main().catch((error: unknown) => {
  console.error('demo:migrate FAILED');
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
